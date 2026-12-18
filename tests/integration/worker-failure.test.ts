import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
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
