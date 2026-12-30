import "../support/isolated";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import {
  recoverMediaGenerations,
  retainPrivateMediaOutputForReview,
  processMediaGeneration,
} from "../../packages/core/media-generation-runtime";
import type { ObjectStore } from "../../packages/core/object-store";

after(async () => {
  await db.$disconnect();
});

test("uncertain media outcomes notify the requester once without exposing provider or storage data", async () => {
  const org = await db.organization.create({
    data: { name: "Media interruption fixture" },
  });
  const users: string[] = [];
  try {
    const owner = await actor(org.id, "EDITOR");
    users.push(owner.id);
    const peer = await actor(org.id, "EDITOR");
    users.push(peer.id);
    const organizationId = org.id;
    const seed = () => ({
      organizationId,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      request: { prompt: "PRIVATE_PROMPT" },
      configuration: {},
      quotedCostUsd: 0.1,
      quotedCredits: 1,
      providerJobId: "PRIVATE_PROVIDER_" + randomUUID(),
      providerRequestId: "PRIVATE_REQUEST",
      runToken: randomUUID(),
      heartbeatAt: new Date(),
      startedAt: new Date(),
      nextAttemptAt: new Date(Date.now() + 3600000),
    });
    const retained = await db.mediaGeneration.create({
      data: { ...seed(), state: "SUBMITTING" },
    });
    const key =
      organizationId + "/generated/" + retained.id + "/PRIVATE_OBJECT";
    const retain = (token: string) =>
      retainPrivateMediaOutputForReview(
        db,
        retained,
        token,
        key,
        "PRIVATE_SECRET",
      );
    assert.equal(await retain(randomUUID()), false);
    assert.equal(await db.notification.count({ where: { organizationId } }), 0);
    assert.equal(await retain(retained.runToken!), true);
    assert.equal(await retain(retained.runToken!), false);
    const interrupted = await db.mediaGeneration.create({
      data: { ...seed(), state: "SUBMITTING", heartbeatAt: new Date(0) },
    });
    await recoverMediaGenerations(db);
    await recoverMediaGenerations(db);
    const expired = await db.mediaGeneration.create({
      data: {
        ...seed(),
        state: "PENDING",
        startedAt: new Date(0),
        heartbeatAt: null,
        runToken: null,
      },
    });
    const noStorage = new Proxy({} as ObjectStore, {
      get() {
        throw Error("unexpected storage access");
      },
    });
    // A worker can renew the same token after our first read but before
    // the recovery transaction obtains its workspace lock.
    for (const state of ["PENDING", "OUTPUT_READY"] as const) {
      const active = await db.mediaGeneration.create({
        data: {
          ...seed(),
          state,
          startedAt: new Date(0),
          heartbeatAt: new Date(0),
        },
      });
      const renewedAt = new Date();
      const racing = db.$extends({
        query: {
          mediaGeneration: {
            async findUnique({ args, query }) {
              const observed = await query(args);
              if (args.where.id === active.id) {
                await db.mediaGeneration.update({
                  where: { id: active.id },
                  data: { heartbeatAt: renewedAt },
                });
              }
              return observed;
            },
          },
        },
      });
      await processMediaGeneration(
        racing as unknown as typeof db,
        noStorage,
        active.id,
      );
      const saved = await db.mediaGeneration.findUniqueOrThrow({
        where: { id: active.id },
      });
      assert.equal(saved.state, state);
      assert.equal(saved.runToken, active.runToken);
      assert.deepEqual(saved.heartbeatAt, renewedAt);
      assert.equal(saved.completedAt, null);
      assert.equal(
        await db.auditLog.count({
          where: { organizationId, entityId: active.id },
        }),
        0,
      );
    }
    await processMediaGeneration(db, noStorage, expired.id);
    await processMediaGeneration(db, noStorage, expired.id);
    const path = "/workspaces/" + organizationId + "/notifications";
    const response = await owner.call(path);
    assert.equal(response.status, 200);
    assert.equal(response.body.unreadCount, 3);
    assert.equal(response.body.items.length, 3);
    for (const job of [retained, interrupted, expired]) {
      const saved = await db.mediaGeneration.findUniqueOrThrow({
        where: { id: job.id },
      });
      assert.equal(saved.state, "UNKNOWN");
      assert.equal(saved.actualCostUsd, null);
      assert.equal(saved.runToken, null);
      const notice = response.body.items.find(
        (n: { entityId: string }) => n.entityId === job.id,
      );
      assert.equal(notice.eventKey, "ai:" + job.id + ":unknown");
      assert.equal(notice.userId, owner.id);
      assert.equal(notice.type, "MEDIA_GENERATION_UNKNOWN");
      assert.equal(notice.category, "AI");
      assert.equal(notice.link, "/workspaces/" + org.id + "/media");
      assert.match(notice.body, /before starting another request/);
      assert.deepEqual(notice.data, { jobId: job.id, status: "UNKNOWN" });
      assert.doesNotMatch(JSON.stringify(notice), /PRIVATE_|generated\//);
      if (job.runToken)
        assert.ok(!JSON.stringify(notice).includes(job.runToken));
    }
    const hidden = await peer.call(path);
    assert.equal(hidden.status, 200);
    assert.deepEqual(hidden.body.items, []);
  } finally {
    await db.organization.delete({ where: { id: org.id } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
});
