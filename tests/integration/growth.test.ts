import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { findForbiddenGrowthFields } from "../../packages/core/growth";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

function experimentPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: "Synthetic HTTP Hook A/B Experiment",
    type: "HOOK_AB",
    hypothesis:
      "Question hooks outperform declarative hooks in first 3 seconds.",
    objective: "Measure hook hold stability across paired short-form cuts.",
    primaryMetric: "hookHoldRate",
    metricKind: "RATIO",
    secondaryMetrics: ["saveRate"],
    platform: "Instagram",
    campaignId: null,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    minimumSamplePerVariant: 100,
    confidenceLevel: 0.95,
    minimumLiftAbsolute: 0.02,
    notes: "Synthetic HTTP integration fixture.",
    variants: [
      {
        key: "hook_a",
        label: "Hook A (Control)",
        isControl: true,
        summary: "Baseline hook",
        configuration: { hookStyle: "statement" },
        contentId: null,
      },
      {
        key: "hook_b",
        label: "Hook B (Challenger)",
        isControl: false,
        summary: "Question hook",
        configuration: { hookStyle: "question" },
        contentId: null,
      },
    ],
    ...overrides,
  };
}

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

test("GROWTH-01A: growth HTTP API enforces tenant isolation, roles, lifecycle transitions, pagination, and optimistic concurrency", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Growth HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Growth HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const admin = await actor(orgAlpha.id, "ADMIN");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const client = await actor(orgAlpha.id, "CLIENT");
  const outsider = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    editor.id,
    creator.id,
    analyst.id,
    client.id,
    outsider.id,
  );

  const alphaCampaign = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "Alpha Growth Campaign",
      goal: "Engagement",
      audience: "Operators",
    },
  });
  const betaCampaign = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "Beta Foreign Campaign",
      goal: "Engagement",
      audience: "Founders",
    },
  });

  const alphaPath = `/workspaces/${orgAlpha.id}/growth/experiments`;
  const betaPath = `/workspaces/${orgBeta.id}/growth/experiments`;

  // Unauthenticated, missing CSRF header, CLIENT, and cross-tenant guards
  assert.equal((await fetch(`${base}${alphaPath}`)).status, 401);
  assert.equal(
    (
      await fetch(`${base}${alphaPath}`, {
        method: "POST",
        headers: {
          cookie: owner.headers.cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(experimentPayload()),
      })
    ).status,
    403,
  );
  assert.equal((await client.call(alphaPath)).status, 403);
  assert.equal(
    (await client.call(alphaPath, "POST", experimentPayload())).status,
    403,
  );
  assert.equal((await outsider.call(alphaPath)).status, 404);

  // Foreign campaign reference rejected cleanly
  assert.equal(
    (
      await owner.call(
        alphaPath,
        "POST",
        experimentPayload({ campaignId: betaCampaign.id }),
      )
    ).status,
    404,
  );

  // ANALYST reads (200) but cannot create/edit/transition (403)
  assert.equal((await analyst.call(alphaPath)).status, 200);
  assert.equal(
    (await analyst.call(alphaPath, "POST", experimentPayload())).status,
    403,
  );

  // CREATOR creates DRAFT experiment (201) but cannot activate (403)
  const created = await creator.call(
    alphaPath,
    "POST",
    experimentPayload({ campaignId: alphaCampaign.id }),
  );
  assert.equal(created.status, 201);
  assert.equal(created.body.status, "DRAFT");
  assert.equal(created.body.revision, 1);
  assert.deepEqual(findForbiddenGrowthFields(created.body), []);

  const expPath = `${alphaPath}/${created.body.id}`;
  assert.equal((await outsider.call(expPath)).status, 404);
  assert.equal(
    (
      await outsider.call(expPath + "/transition", "POST", {
        expectedRevision: 1,
        nextStatus: "ACTIVE",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await creator.call(expPath + "/transition", "POST", {
        expectedRevision: 1,
        nextStatus: "ACTIVE",
      })
    ).status,
    403,
  );

  // EDITOR transitions DRAFT -> ACTIVE
  const activated = await editor.call(expPath + "/transition", "POST", {
    expectedRevision: 1,
    nextStatus: "ACTIVE",
    note: "Ready for active tracking",
  });
  assert.equal(activated.status, 201);
  assert.equal(activated.body.status, "ACTIVE");
  assert.equal(activated.body.revision, 2);

  // Stale revision fails with 409 Conflict
  assert.equal(
    (
      await admin.call(
        expPath,
        "PUT",
        experimentPayload({
          expectedRevision: 1,
          campaignId: alphaCampaign.id,
        }),
      )
    ).status,
    409,
  );

  // Pagination & cross-tenant cursor rejection
  const second = await owner.call(
    alphaPath,
    "POST",
    experimentPayload({
      title: "Second Format Experiment",
      type: "FORMAT",
      primaryMetric: "saveRate",
      secondaryMetrics: [],
      variants: [
        {
          key: "story",
          label: "Story",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "edu",
          label: "Education",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    }),
  );
  assert.equal(second.status, 201);

  const page1 = await analyst.call(`${alphaPath}?take=1`);
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 1);
  assert.equal(page1.body.hasMore, true);
  assert.ok(page1.body.nextCursor);

  const page2 = await analyst.call(
    `${alphaPath}?take=1&cursor=${page1.body.nextCursor}`,
  );
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 1);
  assert.notEqual(page1.body.items[0].id, page2.body.items[0].id);

  assert.equal(
    (await outsider.call(`${betaPath}?cursor=${page1.body.nextCursor}`)).status,
    404,
  );

  // Unknown UUID returns 404; invalid ID returns 400
  assert.equal((await owner.call(`${alphaPath}/${randomUUID()}`)).status, 404);
  assert.equal((await owner.call(`${alphaPath}/not-a-uuid`)).status, 400);

  // Detail includes audit history
  const detail = await owner.call(expPath);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.history.length >= 2, true);
  assert.deepEqual(findForbiddenGrowthFields(detail.body), []);

  // GROWTH-01C: internal sources, observation creation, provenance & duplicate guards
  const controlVariantId = detail.body.experiment.variants[0].id;
  const challengerVariantId = detail.body.experiment.variants[1].id;
  const alphaContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Verified Internal Content Item A",
      platform: "Instagram",
      format: "Reel",
      createdBy: owner.id,
    },
  });
  const alphaContentB = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Verified Internal Content Item B",
      platform: "Instagram",
      format: "Reel",
      createdBy: owner.id,
    },
  });

  const sourcesRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/growth/internal-sources`,
  );
  assert.equal(sourcesRes.status, 200);
  assert.ok(
    sourcesRes.body.contentItems.some(
      (c: any) => c.ref === `content:${alphaContent.id}`,
    ),
  );

  // Reject EXTERNAL_SYNC attempt & incomplete Dec 2 snapshot claiming Dec 15 window end
  const externalRejected = await analyst.call(
    `${expPath}/observations`,
    "POST",
    {
      variantId: controlVariantId,
      metricKey: "hookHoldRate",
      provenance: "EXTERNAL_SYNC",
      numerator: 50,
      denominator: 100,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: "2026-12-15T00:00:00.000Z",
      sourceLabel: "External stub",
    },
  );
  assert.equal(externalRejected.status, 400);

  const prematureEndRejected = await analyst.call(
    `${expPath}/observations`,
    "POST",
    {
      variantId: controlVariantId,
      metricKey: "hookHoldRate",
      provenance: "VERIFIED_INTERNAL",
      numerator: 40,
      denominator: 100,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: "2026-12-02T00:00:00.000Z",
      sourceLabel: "Incomplete Dec 2 claim",
      sourceRef: `content:${alphaContent.id}`,
    },
  );
  assert.equal(prematureEndRejected.status, 400);

  // Record source-linked observation for control (source identity validated, entered counts unverified)
  const obs1 = await analyst.call(`${expPath}/observations`, "POST", {
    variantId: controlVariantId,
    metricKey: "hookHoldRate",
    provenance: "VERIFIED_INTERNAL",
    numerator: 40,
    denominator: 100,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Internal content baseline",
    sourceRef: `content:${alphaContent.id}`,
    idempotencyKey: "http-obs-1",
  });
  assert.equal(obs1.status, 201);
  assert.equal(obs1.body.verified, false);
  assert.equal(obs1.body.sourceIdentityVerified, true);
  assert.equal(obs1.body.value, 0.4);

  // Mutable sourceLabel change or overlapping duplicate fails with 409 Conflict
  assert.equal(
    (
      await analyst.call(`${expPath}/observations`, "POST", {
        variantId: controlVariantId,
        metricKey: "hookHoldRate",
        provenance: "VERIFIED_INTERNAL",
        numerator: 40,
        denominator: 100,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        observedAt: "2026-12-15T00:00:00.000Z",
        sourceLabel: "Mutated duplicate label",
        sourceRef: `content:${alphaContent.id}`,
      })
    ).status,
    409,
  );

  // Cross-arm reuse of the exact same content record fails with 409 Conflict
  assert.equal(
    (
      await analyst.call(`${expPath}/observations`, "POST", {
        variantId: challengerVariantId,
        metricKey: "hookHoldRate",
        provenance: "VERIFIED_INTERNAL",
        numerator: 75,
        denominator: 100,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        observedAt: "2026-12-15T00:00:00.000Z",
        sourceLabel: "Cross-arm reuse blocked",
        sourceRef: `content:${alphaContent.id}`,
      })
    ).status,
    409,
  );

  // Duplicate idempotencyKey blocked (409) and CLIENT blocked (403)
  assert.equal(
    (
      await analyst.call(`${expPath}/observations`, "POST", {
        variantId: challengerVariantId,
        metricKey: "hookHoldRate",
        provenance: "MANUAL",
        numerator: 55,
        denominator: 100,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        observedAt: "2026-12-15T00:00:00.000Z",
        sourceLabel: "Retry check",
        idempotencyKey: "http-obs-1",
      })
    ).status,
    409,
  );
  assert.equal((await client.call(`${expPath}/observations`)).status, 403);
  assert.equal((await outsider.call(`${expPath}/observations`)).status, 404);

  const obsList = await owner.call(`${expPath}/observations`);
  assert.equal(obsList.status, 200);
  assert.equal(obsList.body.summary.verifiedInternalCount, 0);
  assert.equal(obsList.body.summary.sourceLinkedUnverifiedCount, 1);
  assert.equal(obsList.body.summary.missingPrimaryVariants.length, 1);
  assert.deepEqual(findForbiddenGrowthFields(obsList.body), []);

  // GROWTH-01D: comparison stays descriptive without declaring winners or significance flags for entered counts
  const partialComp = await analyst.call(`${expPath}/comparison`);
  assert.equal(partialComp.status, 200);
  assert.equal(
    partialComp.body.comparison.conclusionStatus,
    "MISSING_VARIANT_DATA",
  );
  assert.equal(partialComp.body.comparison.winnerVariantId, null);

  const challengerObs = await analyst.call(`${expPath}/observations`, "POST", {
    variantId: challengerVariantId,
    metricKey: "hookHoldRate",
    provenance: "VERIFIED_INTERNAL",
    numerator: 75,
    denominator: 100,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Challenger entered against distinct variant record",
    sourceRef: `content:${alphaContentB.id}`,
  });
  assert.equal(challengerObs.status, 201);
  assert.equal(challengerObs.body.verified, false);

  // Also simulate historical verified:true DB rows to confirm comparison & lists still keep them descriptive/unverified
  await db.growthObservation.updateMany({
    where: {
      organizationId: orgAlpha.id,
      experimentId: expPath.split("/").pop()!,
    },
    data: { verified: true },
  });

  const descriptiveComp = await owner.call(`${expPath}/comparison`);
  assert.equal(descriptiveComp.status, 200);
  assert.equal(
    descriptiveComp.body.comparison.conclusionStatus,
    "UNVERIFIED_PROVENANCE",
  );
  assert.equal(descriptiveComp.body.comparison.winnerVariantId, null);
  assert.equal(
    descriptiveComp.body.comparison.variants.every(
      (v: any) =>
        v.statisticallySignificantVsControl === false &&
        v.zScore === null &&
        v.pValue === null,
    ),
    true,
  );
  assert.equal((await client.call(`${expPath}/comparison`)).status, 403);
  assert.equal((await outsider.call(`${expPath}/comparison`)).status, 404);
  assert.equal(
    (await owner.call(`${expPath}/comparison?metricKey=unknownMetric`)).status,
    400,
  );
  assert.deepEqual(findForbiddenGrowthFields(descriptiveComp.body), []);

  // GROWTH-01E: governed recommendations, explicit Brand confirmation & BrandBrain isolation
  const brandBefore = await db.brandBrain.create({
    data: {
      organizationId: orgAlpha.id,
      revision: 1,
      profile: { tone: "Baseline Brand" },
      creativeDna: { layout: "Static" },
    },
  });

  const proposed = await analyst.call(`${expPath}/recommendations`, "POST", {
    title: "Adopt question hooks in Brand Brain",
    summary: "Question hooks held +35pp over baseline.",
    target: "BRAND_BRAIN_CHANGE",
    proposedRule: "Lead YouTube Shorts with a direct viewer question.",
    evidenceSummary: "Verified 40/100 vs 75/100 observation evidence.",
    linkedObservationIds: [obs1.body.id, challengerObs.body.id],
  });
  assert.equal(proposed.status, 201);
  assert.equal(proposed.body.requiresBrandApproval, true);
  assert.equal(proposed.body.appliedToBrandBrain, false);

  const reviewPath = `${expPath}/recommendations/${proposed.body.id}/review`;
  assert.equal(
    (
      await creator.call(reviewPath, "POST", {
        expectedRevision: 1,
        decision: "ACCEPTED",
        decisionNote: "Creator forbidden",
        confirmBrandChange: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await owner.call(reviewPath, "POST", {
        expectedRevision: 1,
        decision: "ACCEPTED",
        decisionNote: "Unconfirmed Brand Change",
        confirmBrandChange: false,
      })
    ).status,
    400,
  );

  const alertsPath =
    "/workspaces/" + orgAlpha.id + "/notifications?category=ANALYTICS";
  assert.equal((await analyst.call(alertsPath)).body.total, 0);
  const approved = await owner.call(reviewPath, "POST", {
    expectedRevision: 1,
    decision: "ACCEPTED",
    decisionNote: "Approved for separate brand review queue.",
    confirmBrandChange: true,
  });
  assert.equal(approved.status, 201);
  assert.equal(approved.body.status, "ACCEPTED");
  assert.equal(approved.body.brandChangeApproved, true);
  assert.equal(approved.body.revision, 2);
  const alerts = await analyst.call(alertsPath);
  assert.equal(alerts.status, 200);
  assert.equal(alerts.body.total, 1);
  const alert = alerts.body.items[0];
  assert.equal(alert.userId, analyst.id);
  assert.equal(alert.type, "GROWTH_RECOMMENDATION_ACCEPTED");
  assert.equal(alert.entityId, proposed.body.id);
  assert.equal(alert.link, "/workspaces/" + orgAlpha.id + "/growth");
  assert.deepEqual(alert.data, { revision: 2 });
  assert.doesNotMatch(
    JSON.stringify(alert),
    /Question hooks|40\/100|separate brand review|YouTube Shorts/i,
  );
  assert.equal((await creator.call(alertsPath)).body.total, 0);
  assert.equal((await outsider.call(alertsPath)).status, 404);
  assert.equal((await client.call(alertsPath)).status, 403);
  assert.equal(
    (
      await owner.call(reviewPath, "POST", {
        expectedRevision: 1,
        decision: "ACCEPTED",
        decisionNote: "Stale acceptance",
        confirmBrandChange: true,
      })
    ).status,
    409,
  );
  assert.equal((await analyst.call(alertsPath)).body.total, 1);

  // Reject missing overrideValue on OVERRIDDEN
  assert.equal(
    (
      await owner.call(reviewPath, "POST", {
        expectedRevision: 2,
        decision: "OVERRIDDEN",
        decisionNote: "Missing override text",
        confirmBrandChange: true,
      })
    ).status,
    400,
  );

  // Check BrandBrain row remained untouched
  const brandAfter = await db.brandBrain.findUnique({
    where: { organizationId: orgAlpha.id },
  });
  assert.equal(brandAfter?.revision, brandBefore.revision);
  assert.deepEqual(brandAfter?.profile, brandBefore.profile);

  // Check tenant isolation & secret hygiene on listRecommendations
  assert.equal((await client.call(`${expPath}/recommendations`)).status, 403);
  assert.equal((await outsider.call(`${expPath}/recommendations`)).status, 404);
  const recList = await owner.call(`${expPath}/recommendations`);
  assert.equal(recList.status, 200);
  assert.equal(recList.body.items.length, 1);
  assert.deepEqual(findForbiddenGrowthFields(recList.body), []);

  // GROWTH-01F: secret rejection, concurrent HTTP race handling, all comparison types & zero-baseline
  assert.equal(
    (
      await owner.call(
        alphaPath,
        "POST",
        experimentPayload({
          notes: "Should fail secret pattern Bearer abcdefghijklmnop",
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await owner.call(
        alphaPath,
        "POST",
        experimentPayload({
          variants: [
            {
              key: "a",
              label: "Control",
              isControl: true,
              summary: "",
              configuration: { api_key: "dummy" },
              contentId: null,
            },
            {
              key: "b",
              label: "Challenger",
              isControl: false,
              summary: "",
              configuration: {},
              contentId: null,
            },
          ],
        }),
      )
    ).status,
    400,
  );

  for (const extraType of [
    "DURATION",
    "THUMBNAIL",
    "CTA",
    "VISUAL_STYLE",
  ] as const) {
    const typedCreated = await creator.call(
      alphaPath,
      "POST",
      experimentPayload({
        title: `All-type HTTP check ${extraType}`,
        type: extraType,
        secondaryMetrics: [],
      }),
    );
    assert.equal(typedCreated.status, 201, extraType);
  }

  // Zero-baseline HTTP experiment
  const zeroExp = await owner.call(
    alphaPath,
    "POST",
    experimentPayload({
      title: "Zero Baseline HTTP Check",
      type: "CTA",
      secondaryMetrics: [],
    }),
  );
  assert.equal(zeroExp.status, 201);
  await editor.call(`${alphaPath}/${zeroExp.body.id}/transition`, "POST", {
    expectedRevision: 1,
    nextStatus: "ACTIVE",
  });
  await analyst.call(`${alphaPath}/${zeroExp.body.id}/observations`, "POST", {
    variantId: zeroExp.body.variants[0].id,
    metricKey: "hookHoldRate",
    provenance: "VERIFIED_INTERNAL",
    numerator: 0,
    denominator: 150,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Zero control window",
    sourceRef: `content:${alphaContent.id}`,
  });
  await analyst.call(`${alphaPath}/${zeroExp.body.id}/observations`, "POST", {
    variantId: zeroExp.body.variants[1].id,
    metricKey: "hookHoldRate",
    provenance: "VERIFIED_INTERNAL",
    numerator: 24,
    denominator: 150,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Positive challenger window",
    sourceRef: `content:${alphaContentB.id}`,
  });
  const zeroComp = await analyst.call(
    `${alphaPath}/${zeroExp.body.id}/comparison`,
  );
  assert.equal(zeroComp.status, 200);
  assert.equal(
    zeroComp.body.comparison.conclusionStatus,
    "UNVERIFIED_PROVENANCE",
  );
  assert.equal(zeroComp.body.comparison.winnerVariantId, null);
  assert.equal(
    zeroComp.body.comparison.variants[1].baselineState,
    "ZERO_BASELINE",
  );
  assert.equal(zeroComp.body.comparison.variants[1].percentDelta, null);
  assert.equal(
    zeroComp.body.comparison.variants[1].statisticallySignificantVsControl,
    false,
  );

  // Concurrent HTTP revision edits -> 1 succeeds (200), 1 conflicts (409)
  const raceA = owner.call(
    `${alphaPath}/${zeroExp.body.id}`,
    "PUT",
    experimentPayload({
      expectedRevision: 2,
      title: "HTTP Race Edit A",
      type: "CTA",
      secondaryMetrics: [],
    }),
  );
  const raceB = admin.call(
    `${alphaPath}/${zeroExp.body.id}`,
    "PUT",
    experimentPayload({
      expectedRevision: 2,
      title: "HTTP Race Edit B",
      type: "CTA",
      secondaryMetrics: [],
    }),
  );
  const [raceResA, raceResB] = await Promise.all([raceA, raceB]);
  const statuses = [raceResA.status, raceResB.status].sort();
  assert.deepEqual(statuses, [200, 409]);
});
