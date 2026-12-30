import "../support/isolated";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { GeneratedMediaController } from "../../dist/apps/api/src/generated-media.js";
import { grantCredits } from "../../packages/core/credits";
import { actor, db } from "../support/http";

after(() => db.$disconnect());
async function fixture(t: TestContext, cancelOnReady = false) {
  const env = { BILLING_MODE: "credits", MEDIA_IMAGE_PLANS: "starter" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }

  const { id: organizationId } = await db.organization.create({
    data: { name: "Isolated media plan change" },
  });
  const owner = await actor(organizationId);
  const req = { organizationId, userId: owner.id };
  await db.billingSubscription.create({
    data: {
      organizationId,
      planId: "starter",
      provider: "fixture",
      status: "ACTIVE",
    },
  });
  await db.$transaction((tx) =>
    grantCredits(
      tx,
      organizationId,
      20,
      randomUUID(),
      "Synthetic plan test grant",
      owner.id,
    ),
  );
  const change = (status: string) =>
    db.billingSubscription.update({
      where: { organizationId },
      data: { status },
    });
  let readinessChecks = 0;
  const store = {
    ready: async () => {
      if (++readinessChecks === 1 && cancelOnReady) await change("CANCELED");
    },
  };
  const controller = new GeneratedMediaController(db, store, {});
  const input = {
    requestKey: randomUUID(),
    maxCredits: 2,
    request: {
      kind: "image",
      model: "fixture-image",
      prompt: "Synthetic image",
      rightsConfirmed: true,
      rightsNote: "Isolated synthetic fixture",
      maxCostUsd: 0.1,
    },
  };
  const counts = async () =>
    Promise.all([
      db.mediaGeneration.count({ where: { organizationId } }),
      db.creditReservation.count({ where: { organizationId } }),
      db.auditLog.count({
        where: { organizationId, action: "media_generation.queued" },
      }),
    ]);
  return {
    organizationId,
    req,
    controller,
    input,
    counts,
    change,
    checks: () => readinessChecks,
  };
}
test("media reservation uses the plan after storage readiness and replays existing requests without charging again", async (t) => {
  const { organizationId, req, controller, input, counts, change, checks } =
    await fixture(t, true);
  await assert.rejects(
    () => controller.create(req, input),
    /unavailable for this workspace plan/,
  );
  assert.equal(checks(), 1);
  assert.deepEqual(await counts(), [0, 0, 0]);
  await change("TRIALING");
  const job = await controller.create(req, input);
  assert.equal(job.quotedCredits, 2);
  assert.deepEqual(await counts(), [1, 1, 1]);
  await change("CANCELED");
  assert.equal((await controller.create(req, input)).id, job.id);
  assert.equal(checks(), 2);
  assert.deepEqual(await counts(), [1, 1, 1]);
  const queued = await db.auditLog.findFirstOrThrow({
    where: { organizationId, action: "media_generation.queued" },
  });
  assert.equal((queued.detail as { plan: string }).plan, "starter");
});

test("media limits count all four active states and all requests in the rolling day, without double charging replays", async (t) => {
  const { organizationId, req, controller, input, counts } = await fixture(t);
  const seed = (
    state: "QUEUED" | "SUBMITTING" | "PENDING" | "OUTPUT_READY" | "FAILED",
  ) => ({
    id: randomUUID(),
    organizationId,
    actorId: req.userId,
    requestKey: randomUUID(),
    requestHash: randomUUID(),
    request: {},
    configuration: {},
    quotedCostUsd: 0.1,
    quotedCredits: 0,
    state,
    nextAttemptAt: new Date(Date.now() + 3600000),
    heartbeatAt: new Date(),
    runToken: randomUUID(),
  });
  const queued = seed("QUEUED");
  const active = [
    queued,
    seed("SUBMITTING"),
    seed("PENDING"),
    seed("OUTPUT_READY"),
  ];
  t.after(async () => {
    await db.mediaGeneration.deleteMany({
      where: { organizationId, id: { in: active.map((job) => job.id) } },
    });
  });
  await db.mediaGeneration.createMany({ data: active });
  const submit = () => controller.create(req, input);
  await assert.rejects(submit, { status: 429 });
  assert.deepEqual(await counts(), [4, 0, 0]);
  await db.mediaGeneration.update({
    where: { id: queued.id },
    data: { state: "CANCELED", runToken: null, heartbeatAt: null },
  });
  const failed = Array.from({ length: 16 }, () => ({
    ...seed("FAILED"),
    runToken: null,
    heartbeatAt: null,
  }));
  await db.mediaGeneration.createMany({ data: failed });
  await assert.rejects(submit, { status: 429 });
  assert.deepEqual(await counts(), [20, 0, 0]);
  await db.mediaGeneration.update({
    where: { id: failed[0].id },
    data: { createdAt: new Date(Date.now() - 25 * 3600000) },
  });
  const accepted = await submit();
  assert.equal((await submit()).id, accepted.id);
  await assert.rejects(
    () => controller.create(req, { ...input, requestKey: randomUUID() }),
    { status: 429 },
  );
  assert.deepEqual(await counts(), [21, 1, 1]);
});
