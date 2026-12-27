import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { failWorkerJob } from "../../apps/api/src/worker-failure";
import { PlatformSupportService } from "../../dist/apps/api/src/platform-support";

after(async () => {
  await db.$disconnect();
});

for (const kind of ["ai", "render"] as const) {
  test(
    kind +
      " failure audits only the winning transaction and supplies terminal evidence",
    async () => {
      const org = await db.organization.create({
        data: { name: "Failure audit fixture" },
      });
      try {
        const actorId = randomUUID(),
          organizationId = org.id;
        const content = await db.contentItem.create({
          data: {
            organizationId,
            createdBy: actorId,
            title: "Fixture",
            platform: "YouTube",
            format: "Video",
          },
        });
        const runToken = randomUUID(),
          error = "private failure " + randomUUID();
        const data = {
          organizationId,
          actorId,
          runToken,
          requestKey: randomUUID(),
          status: "RUNNING" as const,
          heartbeatAt: new Date(),
          startedAt: new Date(),
        };
        const job =
          kind === "ai"
            ? await db.aIJob.create({
                data: { ...data, task: "content", input: {} },
              })
            : await db.renderJob.create({
                data: {
                  ...data,
                  contentId: content.id,
                  contentRevision: 1,
                  requestHash: randomUUID(),
                  snapshot: {},
                  options: {},
                  totalScenes: 1,
                },
              });
        const action = kind + ".failed";
        const where = { organizationId, entityId: job.id, action };
        await assert.rejects(
          db.$transaction(async (tx) => {
            assert.equal(
              (await failWorkerJob(tx, kind, job, { runToken }, error)).count,
              1,
            );
            assert.equal(await tx.auditLog.count({ where }), 1);
            throw new Error("rollback fixture");
          }),
          /rollback fixture/,
        );
        assert.equal(await db.auditLog.count({ where }), 0);
        await db.$transaction(async (tx) => {
          assert.equal(
            (
              await failWorkerJob(
                tx,
                kind,
                { ...job, organizationId: randomUUID() },
                { runToken },
                error,
              )
            ).count,
            0,
          );
          assert.equal(
            (
              await failWorkerJob(
                tx,
                kind,
                job,
                { runToken: randomUUID() },
                error,
              )
            ).count,
            0,
          );
          assert.equal(
            (
              await failWorkerJob(
                tx,
                kind,
                job,
                { runToken, cutoff: new Date(Date.now() - 60000) },
                error,
              )
            ).count,
            0,
          );
          assert.equal(
            (await failWorkerJob(tx, kind, job, { runToken }, error)).count,
            1,
          );
          assert.equal(
            (await failWorkerJob(tx, kind, job, { runToken }, error)).count,
            0,
          );
        });
        assert.deepEqual(
          await db.auditLog.findMany({
            where,
            select: { actorId: true, detail: true },
          }),
          [{ actorId, detail: { source: "worker" } }],
        );
        const trace = await new PlatformSupportService(db as any).getJobTrace({
          organizationId,
          jobId: job.id,
          kind: kind === "ai" ? "ai" : "renders",
        });
        assert.equal(
          trace.auditTrail.items.filter((i) => i.action === action).length,
          1,
        );
        assert.equal(
          trace.correlation.gaps.some(
            (g) => g.code === "missing_terminal_audit",
          ),
          false,
        );
        assert.equal(JSON.stringify(trace).includes(error), false);
        // Keep the simulated stale job invisible to concurrent dispatchers until it is terminal.
        await db.$transaction(async (tx) => {
          const old = {
            ...data,
            requestKey: randomUUID(),
            heartbeatAt: null,
            startedAt: new Date(0),
            runToken: null,
          };
          const interrupted =
            kind === "ai"
              ? await tx.aIJob.create({
                  data: { ...old, task: "content", input: {} },
                })
              : await tx.renderJob.create({
                  data: {
                    ...old,
                    contentId: content.id,
                    contentRevision: 1,
                    requestHash: randomUUID(),
                    snapshot: {},
                    options: {},
                    totalScenes: 1,
                  },
                });
          const claim = {
            runToken: null,
            cutoff: new Date(Date.now() - 60000),
          };
          assert.equal(
            (await failWorkerJob(tx, kind, interrupted, claim, error)).count,
            1,
          );
          assert.equal(
            (await failWorkerJob(tx, kind, interrupted, claim, error)).count,
            0,
          );
          assert.deepEqual(
            await tx.auditLog.findMany({
              where: { ...where, entityId: interrupted.id },
              select: { detail: true },
            }),
            [{ detail: { source: "stale_heartbeat" } }],
          );
        });
      } finally {
        await db.organization.delete({ where: { id: org.id } });
      }
    },
  );
}

test("interrupted render creates one private notification only on committed recovery", async () => {
  const org = await db.organization.create({
    data: { name: "Interrupted render fixture" },
  });
  const organizationId = org.id;
  const users: string[] = [];
  try {
    const member = async (scope: string | null) => {
      const a = await actor(scope, "EDITOR");
      users.push(a.id);
      return a;
    };
    const owner = await member(organizationId),
      peer = await member(organizationId),
      outsider = await member(null);
    const content = await db.contentItem.create({
      data: {
        organizationId,
        createdBy: owner.id,
        title: "PRIVATE_TITLE",
        platform: "YouTube",
        format: "Video",
      },
    });
    const id = randomUUID(),
      runToken = randomUUID(),
      claim = { runToken, cutoff: new Date(Date.now() - 60000) };
    const eventKey = "render:" + id + ":FAILED";
    const recover = (rollback: boolean) =>
      db.$transaction(async (tx) => {
        const job = await tx.renderJob.create({
          data: {
            id,
            organizationId,
            actorId: owner.id,
            runToken,
            status: "RUNNING",
            heartbeatAt: new Date(0),
            startedAt: new Date(0),
            contentId: content.id,
            contentRevision: 1,
            requestHash: randomUUID(),
            requestKey: randomUUID(),
            snapshot: {},
            options: {},
            totalScenes: 1,
          },
        });
        const fail = (token: string) =>
          failWorkerJob(
            tx,
            "render",
            job,
            { ...claim, runToken: token },
            "PRIVATE_ERROR",
          );
        assert.equal((await fail(randomUUID())).count, 0);
        assert.equal(
          await tx.notification.count({ where: { organizationId } }),
          0,
        );
        assert.equal((await fail(runToken)).count, 1);
        assert.equal((await fail(runToken)).count, 0);
        assert.equal(
          await tx.notification.count({ where: { organizationId, eventKey } }),
          1,
        );
        if (rollback) throw Error("rollback interruption");
      });
    await assert.rejects(recover(true), /rollback interruption/);
    assert.equal(await db.notification.count({ where: { organizationId } }), 0);
    await recover(false);
    const path = "/workspaces/" + organizationId + "/notifications";
    const result = await owner.call(path);
    assert.equal(result.status, 200);
    assert.equal(result.body.unreadCount, 1);
    assert.equal(result.body.items.length, 1);
    const [notice] = result.body.items;
    assert.equal(notice.userId, owner.id);
    assert.equal(notice.type, "RENDER_FAILED");
    assert.equal(notice.category, "RENDER");
    assert.equal(notice.entityId, id);
    assert.equal(
      notice.link,
      "/workspaces/" + organizationId + "/renders/" + id,
    );
    assert.match(notice.body, /worker was interrupted/);
    assert.doesNotMatch(JSON.stringify(notice), /PRIVATE_TITLE|PRIVATE_ERROR/);
    assert.ok(!JSON.stringify(notice).includes(runToken));
    const hidden = await peer.call(path);
    assert.equal(hidden.status, 200);
    assert.deepEqual(hidden.body.items, []);
    assert.equal((await outsider.call(path)).status, 404);
  } finally {
    await db.organization.delete({ where: { id: organizationId } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
});
