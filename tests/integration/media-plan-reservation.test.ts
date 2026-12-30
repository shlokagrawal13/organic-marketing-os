import "../support/isolated";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { GeneratedMediaController } from "../../dist/apps/api/src/generated-media.js";
import { grantCredits } from "../../packages/core/credits";
import { actor, db } from "../support/http";

test("media reservation uses the plan after storage readiness and replays existing requests without charging again", async (t) => {
  const env = { BILLING_MODE: "credits", MEDIA_IMAGE_PLANS: "starter" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  t.after(() => db.$disconnect());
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
      if (++readinessChecks === 1) await change("CANCELED");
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
  await assert.rejects(
    () => controller.create(req, input),
    /unavailable for this workspace plan/,
  );
  assert.equal(readinessChecks, 1);
  assert.deepEqual(await counts(), [0, 0, 0]);
  await change("TRIALING");
  const job = await controller.create(req, input);
  assert.equal(job.quotedCredits, 2);
  assert.deepEqual(await counts(), [1, 1, 1]);
  await change("CANCELED");
  assert.equal((await controller.create(req, input)).id, job.id);
  assert.equal(readinessChecks, 2);
  assert.deepEqual(await counts(), [1, 1, 1]);
  const queued = await db.auditLog.findFirstOrThrow({
    where: { organizationId, action: "media_generation.queued" },
  });
  assert.equal((queued.detail as { plan: string }).plan, "starter");
});
