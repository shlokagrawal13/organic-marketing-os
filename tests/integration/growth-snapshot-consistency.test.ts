import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { GrowthService } from "../../dist/apps/api/src/growth.js";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { findForbiddenGrowthFields } from "../../packages/core/growth";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

function createStrictRepeatableReadSpy() {
  let txCount = 0;
  let outerModelCalls = 0;
  const isolations: Array<string | undefined> = [];

  const spy = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (fn: unknown, opts?: { isolationLevel?: string }) => {
          txCount += 1;
          isolations.push(opts?.isolationLevel);
          assert.equal(
            opts?.isolationLevel,
            "RepeatableRead",
            "Growth read methods must use RepeatableRead isolation",
          );
          return (target.$transaction as any)(fn, opts);
        };
      }
      if (
        prop === "growthExperiment" ||
        prop === "growthObservation" ||
        prop === "growthRecommendation" ||
        prop === "auditLog" ||
        prop === "publicationAttempt" ||
        prop === "renderJob" ||
        prop === "contentItem" ||
        prop === "$queryRaw"
      ) {
        outerModelCalls += 1;
        throw new Error(
          `Unexpected non-transactional DB call on Growth read: ${String(prop)}`,
        );
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return {
    spy,
    stats: () => ({ txCount, outerModelCalls, isolations }),
  };
}

test("GROWTH snapshot consistency: every multi-query read executes inside one RepeatableRead transaction and preserves existing contracts", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: `Growth Snapshot Alpha ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `Growth Snapshot Beta ${randomUUID().slice(0, 6)}` },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const ownerB = await actor(orgB.id, "OWNER");
  createdUserIds.push(ownerA.id, ownerB.id);

  const basePathA = `/workspaces/${orgA.id}/growth`;
  const basePathB = `/workspaces/${orgB.id}/growth`;
  const start = new Date("2026-11-01T00:00:00.000Z");
  const end = new Date("2026-11-10T00:00:00.000Z");

  const createRes = await ownerA.call(`${basePathA}/experiments`, "POST", {
    title: "Hook snapshot check",
    type: "HOOK_AB",
    hypothesis: "Question hooks improve click rate vs statement hooks.",
    objective: "Evaluate CTR lift cleanly.",
    primaryMetric: "ctr",
    metricKind: "RATIO",
    secondaryMetrics: ["watch_completion_rate"],
    platform: "YouTube",
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    minimumSamplePerVariant: 50,
    confidenceLevel: 0.95,
    minimumLiftAbsolute: 0.02,
    variants: [
      { key: "control", label: "Control hook", isControl: true, summary: "" },
      {
        key: "variant_b",
        label: "Question hook",
        isControl: false,
        summary: "",
      },
    ],
  });
  assert.equal(createRes.status, 201);
  const exp = createRes.body;
  const control = exp.variants.find((v: any) => v.isControl);
  const variantB = exp.variants.find((v: any) => !v.isControl);

  const activateRes = await ownerA.call(
    `${basePathA}/experiments/${exp.id}/transition`,
    "POST",
    { nextStatus: "ACTIVE", expectedRevision: exp.revision },
  );
  assert.equal(activateRes.status, 201);

  const obsRes = await ownerA.call(
    `${basePathA}/experiments/${exp.id}/observations`,
    "POST",
    {
      variantId: control.id,
      metricKey: "ctr",
      provenance: "MANUAL",
      numerator: 12,
      denominator: 100,
      windowStart: "2026-11-01T00:00:00.000Z",
      windowEnd: "2026-11-05T00:00:00.000Z",
      observedAt: "2026-11-06T00:00:00.000Z",
      sourceLabel: "Manual snapshot check",
      idempotencyKey: `snap-ctrl-${randomUUID()}`,
      isPartial: true,
    },
  );
  assert.equal(obsRes.status, 201);

  const obsBRes = await ownerA.call(
    `${basePathA}/experiments/${exp.id}/observations`,
    "POST",
    {
      variantId: variantB.id,
      metricKey: "ctr",
      provenance: "MANUAL",
      numerator: 18,
      denominator: 100,
      windowStart: "2026-11-01T00:00:00.000Z",
      windowEnd: "2026-11-05T00:00:00.000Z",
      observedAt: "2026-11-06T00:00:00.000Z",
      sourceLabel: "Manual snapshot check B",
      idempotencyKey: `snap-varb-${randomUUID()}`,
      isPartial: true,
    },
  );
  assert.equal(obsBRes.status, 201);

  const recRes = await ownerA.call(
    `${basePathA}/experiments/${exp.id}/recommendations`,
    "POST",
    {
      title: "Keep testing question hooks",
      summary: "Preliminary descriptive difference observed.",
      target: "BRAND_BRAIN_CHANGE",
      proposedRule: "Run a full verified test window before changing rules.",
      evidenceSummary: "Both variants recorded unverified manual counts.",
      linkedObservationIds: [obsRes.body.id, obsBRes.body.id],
    },
  );
  assert.equal(recRes.status, 201);
  const rec = recRes.body;

  // Verify every multi-query read method runs solely inside one RepeatableRead transaction
  const { spy, stats } = createStrictRepeatableReadSpy();
  const service = new GrowthService(spy as any);

  const list = await service.listExperiments(orgA.id, { take: 10 });
  assert.equal(list.items.length, 1);

  const detail = await service.getExperiment(orgA.id, exp.id);
  assert.equal(detail.experiment.id, exp.id);
  assert.ok(detail.history.length >= 2);

  const history = await service.listExperimentHistory(orgA.id, exp.id, {
    take: 25,
  });
  assert.ok(history.items.length >= 2);

  const sources = await service.listInternalSources(orgA.id);
  assert.ok(Array.isArray(sources.confirmedPublications));

  const search = await service.searchInternalSources(orgA.id, {
    kind: "content",
    take: 25,
  });
  assert.ok(Array.isArray(search.items));

  const obsList = await service.listObservations(orgA.id, exp.id, { take: 25 });
  assert.equal(obsList.items.length, 2);
  assert.equal(obsList.summary.totalCount, 2);
  assert.equal(obsList.summary.verifiedInternalCount, 0);

  const comparison = await service.getComparison(orgA.id, exp.id, {});
  assert.equal(comparison.comparison.winnerVariantId, null);

  const recList = await service.listRecommendations(orgA.id, exp.id, {
    take: 25,
  });
  assert.equal(recList.items.length, 1);
  assert.equal(recList.items[0].linkedObservations.length, 2);

  const evidence = await service.getRecommendationEvidence(
    orgA.id,
    exp.id,
    rec.id,
  );
  assert.equal(evidence.linkedObservations.length, 2);
  assert.equal(evidence.missingObservationIds.length, 0);
  assert.equal(evidence.dataChangedSinceReview, false);
  assert.equal(evidence.decision.appliedToBrandBrain, false);
  assert.equal(evidence.decision.appliedToPromptsOrPublishing, false);
  assert.deepEqual(findForbiddenGrowthFields(evidence), []);

  const finalStats = stats();
  assert.equal(finalStats.outerModelCalls, 0);
  assert.equal(finalStats.txCount, 9);
  assert.ok(finalStats.isolations.every((lvl) => lvl === "RepeatableRead"));

  // Preserve existing cursor status contracts across tenants
  assert.equal(
    (await ownerB.call(`${basePathB}/experiments?cursor=${exp.id}`)).status,
    404,
  );
  assert.equal(
    (
      await ownerB.call(
        `${basePathB}/experiments/${exp.id}/history?cursor=invalid`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await ownerA.call(
        `${basePathA}/experiments/${exp.id}/history?cursor=invalid`,
      )
    ).status,
    400,
  );
});
