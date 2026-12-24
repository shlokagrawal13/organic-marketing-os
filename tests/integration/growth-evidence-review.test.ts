import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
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

test("GROWTH M1 HTTP: internal-sources/search enforces tenant isolation, literal wildcard matching, keyset pagination beyond 25/100, and nested mismatch rejection", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Growth M1 HTTP Alpha" },
  });
  const orgB = await db.organization.create({
    data: { name: "Growth M1 HTTP Beta" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  const analyst = await actor(orgA.id, "ANALYST");
  const client = await actor(orgA.id, "CLIENT");
  const outsider = await actor(orgB.id, "OWNER");
  createdUserIds.push(owner.id, analyst.id, client.id, outsider.id);

  const searchPath = `/workspaces/${orgA.id}/growth/internal-sources/search`;
  assert.equal((await fetch(`${base}${searchPath}?kind=content`)).status, 401);
  assert.equal((await client.call(`${searchPath}?kind=content`)).status, 403);
  assert.equal((await outsider.call(`${searchPath}?kind=content`)).status, 404);
  assert.equal((await analyst.call(`${searchPath}?kind=invalid`)).status, 400);
  assert.equal(
    (await analyst.call(`${searchPath}?kind=content&take=101`)).status,
    400,
  );

  const tiedTime = new Date("2026-12-05T10:00:00.000Z");
  const oldestTarget = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      title: "Older Archive 100%_Literal\\Clip",
      platform: "YouTube",
      format: "Short",
      createdBy: owner.id,
      updatedAt: new Date(tiedTime.getTime() - 100_000),
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      title: "Older Archive 100XXLiteralYClip",
      platform: "YouTube",
      format: "Short",
      createdBy: owner.id,
      updatedAt: new Date(tiedTime.getTime() - 90_000),
    },
  });
  const foreignContent = await db.contentItem.create({
    data: {
      organizationId: orgB.id,
      title: "Foreign Beta 100%_Literal\\Clip",
      platform: "YouTube",
      format: "Short",
      createdBy: outsider.id,
      updatedAt: new Date(tiedTime.getTime() + 900_000),
    },
  });

  // Seed 28 newer content items (total 30 in orgA) and 25 confirmed publications + 1 nested mismatch
  const newerIds: string[] = [];
  for (let i = 0; i < 28; i += 1) {
    const item = await db.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: `Newer Alpha Clip ${String(i).padStart(2, "0")}`,
        platform: "Instagram",
        format: "Reel",
        createdBy: owner.id,
        updatedAt: new Date(tiedTime.getTime() + (i < 5 ? 0 : i * 1000)),
      },
    });
    newerIds.push(item.id);
  }

  const connA = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-m1-http-${randomUUID().slice(0, 8)}`,
      accountLabel: "M1 HTTP YT",
      scopes: ["youtube.upload"],
      accessTokenCiphertext: "fixture-only",
    },
  });

  const foreignIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgB.id,
      contentId: foreignContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "m1-http-mismatch-intent",
      createdBy: outsider.id,
    },
  });
  const mismatchedAttempt = await db.publicationAttempt.create({
    data: {
      organizationId: orgA.id,
      intentId: foreignIntent.id,
      connectionId: connA.id,
      contentId: foreignContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "m1-http-mismatch-attempt",
      status: "CONFIRMED",
      completedAt: new Date(tiedTime.getTime() + 900_000),
    },
  });

  const oldestIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: oldestTarget.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "m1-http-oldest-intent",
      createdBy: owner.id,
    },
  });
  const oldestAttempt = await db.publicationAttempt.create({
    data: {
      organizationId: orgA.id,
      intentId: oldestIntent.id,
      connectionId: connA.id,
      contentId: oldestTarget.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "m1-http-oldest-attempt",
      status: "CONFIRMED",
      completedAt: new Date(tiedTime.getTime() - 100_000),
    },
  });

  for (let i = 0; i < 25; i += 1) {
    const intent = await db.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: newerIds[i],
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: `m1-http-ok-intent-${i}`,
        createdBy: owner.id,
      },
    });
    await db.publicationAttempt.create({
      data: {
        organizationId: orgA.id,
        intentId: intent.id,
        connectionId: connA.id,
        contentId: newerIds[i],
        contentRevision: 1,
        requestKey: randomUUID(),
        requestHash: `m1-http-ok-att-${i}`,
        status: "CONFIRMED",
        completedAt: new Date(tiedTime.getTime() + i * 1000),
      },
    });
  }

  // Initial legacy endpoint still returns 25 eligible records without nested mismatch eating a slot
  const legacyRes = await analyst.call(
    `/workspaces/${orgA.id}/growth/internal-sources`,
  );
  assert.equal(legacyRes.status, 200);
  assert.equal(legacyRes.body.confirmedPublications.length, 25);
  assert.equal(
    legacyRes.body.confirmedPublications.some(
      (p: any) => p.ref === `publication_attempt:${mismatchedAttempt.id}`,
    ),
    false,
  );

  // Search endpoint reaches past 25 to find oldestAttempt on page 2
  const p1 = await analyst.call(
    `${searchPath}?kind=publication_attempt&take=25`,
  );
  assert.equal(p1.status, 200);
  assert.equal(p1.body.items.length, 25);
  assert.equal(p1.body.hasMore, true);
  assert.ok(p1.body.nextCursor);
  assert.deepEqual(findForbiddenGrowthFields(p1.body), []);

  const p2 = await analyst.call(
    `${searchPath}?kind=publication_attempt&take=25&cursor=${encodeURIComponent(p1.body.nextCursor)}`,
  );
  assert.equal(p2.status, 200);
  assert.equal(p2.body.items.length, 1);
  assert.equal(p2.body.hasMore, false);
  assert.equal(p2.body.items[0].ref, `publication_attempt:${oldestAttempt.id}`);

  // Literal wildcard search matches only the exact literal item, never wildcard sibling or foreign org
  const lit = await analyst.call(
    `${searchPath}?kind=content&q=${encodeURIComponent("100%_Literal\\Clip")}`,
  );
  assert.equal(lit.status, 200);
  assert.equal(lit.body.items.length, 1);
  assert.equal(lit.body.items[0].ref, `content:${oldestTarget.id}`);

  // Invalid / cross-kind / foreign cursor returns 400
  assert.equal(
    (
      await analyst.call(
        `${searchPath}?kind=render_job&cursor=${encodeURIComponent(p1.body.nextCursor)}`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await outsider.call(
        `/workspaces/${orgB.id}/growth/internal-sources/search?kind=publication_attempt&cursor=${encodeURIComponent(p1.body.nextCursor)}`,
      )
    ).status,
    400,
  );

  // Create experiment, link older source (>25), verify persisted link and reject nested mismatch + cross-arm reuse
  const exp = await owner.call(
    `/workspaces/${orgA.id}/growth/experiments`,
    "POST",
    {
      title: "M1 Older Source Linkage Test",
      type: "HOOK_AB",
      hypothesis: "Older verified source links cleanly.",
      objective: "Verify observation persistence beyond 25 sources.",
      primaryMetric: "hookHoldRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "",
      variants: [
        {
          key: "ctrl",
          label: "Control",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "chall",
          label: "Challenger",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    },
  );
  assert.equal(exp.status, 201);
  const expPath = `/workspaces/${orgA.id}/growth/experiments/${exp.body.id}`;
  await owner.call(`${expPath}/transition`, "POST", {
    expectedRevision: 1,
    nextStatus: "ACTIVE",
    note: "Activate M1 HTTP test",
  });

  // Nested mismatch rejected (404)
  assert.equal(
    (
      await analyst.call(`${expPath}/observations`, "POST", {
        variantId: exp.body.variants[0].id,
        metricKey: "hookHoldRate",
        provenance: "VERIFIED_INTERNAL",
        numerator: 50,
        denominator: 100,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        observedAt: "2026-12-15T00:00:00.000Z",
        sourceLabel: "Nested mismatch",
        sourceRef: `publication_attempt:${mismatchedAttempt.id}`,
      })
    ).status,
    404,
  );

  // Valid older >25 confirmed publication accepted; verified stays false while sourceIdentityVerified is true
  const obs = await analyst.call(`${expPath}/observations`, "POST", {
    variantId: exp.body.variants[0].id,
    metricKey: "hookHoldRate",
    provenance: "VERIFIED_INTERNAL",
    numerator: 45,
    denominator: 100,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Older confirmed publication",
    sourceRef: `publication_attempt:${oldestAttempt.id}`,
  });
  assert.equal(obs.status, 201);
  assert.equal(obs.body.sourceIdentityVerified, true);
  assert.equal(obs.body.verified, false);
  assert.equal(obs.body.sourceRef, `publication_attempt:${oldestAttempt.id}`);

  // Cross-arm reuse rejected (409)
  assert.equal(
    (
      await analyst.call(`${expPath}/observations`, "POST", {
        variantId: exp.body.variants[1].id,
        metricKey: "hookHoldRate",
        provenance: "VERIFIED_INTERNAL",
        numerator: 60,
        denominator: 100,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        observedAt: "2026-12-15T00:00:00.000Z",
        sourceLabel: "Cross-arm attempt",
        sourceRef: `publication_attempt:${oldestAttempt.id}`,
      })
    ).status,
    409,
  );
});

test("GROWTH M2 HTTP: experiment audit history pages >100 events deterministically in UTC, strips private detail/actorId, enforces filters/roles/isolation, and stays read-only", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Growth M2 HTTP Alpha" },
  });
  const orgB = await db.organization.create({
    data: { name: "Growth M2 HTTP Beta" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  const analyst = await actor(orgA.id, "ANALYST");
  const client = await actor(orgA.id, "CLIENT");
  const outsider = await actor(orgB.id, "OWNER");
  createdUserIds.push(owner.id, analyst.id, client.id, outsider.id);

  const exp = await owner.call(
    `/workspaces/${orgA.id}/growth/experiments`,
    "POST",
    {
      title: "M2 History HTTP Exp",
      type: "DURATION",
      hypothesis: "Audit pagination returns every event safely.",
      objective: "Verify UTC boundaries and privacy sanitization.",
      primaryMetric: "completionRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "",
      variants: [
        {
          key: "d30",
          label: "30s",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "d45",
          label: "45s",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    },
  );
  assert.equal(exp.status, 201);
  const histPath = `/workspaces/${orgA.id}/growth/experiments/${exp.body.id}/history`;

  assert.equal((await fetch(`${base}${histPath}`)).status, 401);
  assert.equal((await client.call(histPath)).status, 403);
  assert.equal((await outsider.call(histPath)).status, 404);
  assert.equal(
    (
      await analyst.call(
        `${histPath}?from=2026-12-15T00:00:00.000Z&to=2026-12-10T00:00:00.000Z`,
      )
    ).status,
    400,
  );

  const baseTime = new Date("2026-12-10T10:00:00.000Z");
  await db.auditLog.createMany({
    data: Array.from({ length: 104 }, (_, i) => ({
      organizationId: orgA.id,
      actorId: owner.id,
      entityId: exp.body.id,
      action:
        i % 2 === 0
          ? "growth.experiment.status_changed"
          : "growth.experiment.updated",
      detail: {
        revision: i + 2,
        fromStatus: "DRAFT",
        toStatus: "ACTIVE",
        note: "PRIVATE_HTTP_AUDIT_NOTE",
      },
      createdAt: i < 8 ? baseTime : new Date(baseTime.getTime() + i * 60_000),
    })),
  });

  const beforeCount = await db.auditLog.count({
    where: { organizationId: orgA.id, entityId: exp.body.id },
  });
  assert.equal(beforeCount, 105);

  const seen = new Set<string>();
  let cursor: string | null = null;
  let firstCursor: string | null = null;
  do {
    const qs = `?take=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await analyst.call(`${histPath}${qs}`);
    assert.equal(res.status, 200);
    assert.equal(
      JSON.stringify(res.body).includes("PRIVATE_HTTP_AUDIT_NOTE"),
      false,
    );
    assert.deepEqual(findForbiddenGrowthFields(res.body), []);
    for (const item of res.body.items) {
      assert.equal("actorId" in item, false);
      assert.equal("detail" in item, false);
      assert.equal(seen.has(item.id), false);
      seen.add(item.id);
    }
    if (!firstCursor && res.body.nextCursor) firstCursor = res.body.nextCursor;
    cursor = res.body.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 105);
  assert.equal(
    await db.auditLog.count({
      where: { organizationId: orgA.id, entityId: exp.body.id },
    }),
    beforeCount,
  );

  // Filter action + UTC range
  const filtered = await analyst.call(
    `${histPath}?action=growth.experiment.status_changed&from=${encodeURIComponent(
      baseTime.toISOString(),
    )}&to=${encodeURIComponent(new Date(baseTime.getTime() + 10 * 60_000).toISOString())}`,
  );
  assert.equal(filtered.status, 200);
  assert.ok(filtered.body.items.length > 0);
  assert.equal(
    filtered.body.items.every(
      (i: any) => i.action === "growth.experiment.status_changed",
    ),
    true,
  );

  // Wrong filter cursor returns 400
  assert.equal(
    (
      await analyst.call(
        `${histPath}?action=growth.experiment.status_changed&cursor=${encodeURIComponent(firstCursor!)}`,
      )
    ).status,
    400,
  );
});

test("GROWTH M3 HTTP: recommendation evidence review enforces roles/isolation, discloses missing IDs and post-decision changes, keeps BrandBrain/AuditLog immutable, and handles 409 review conflicts", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Growth M3 HTTP Alpha" },
  });
  const orgB = await db.organization.create({
    data: { name: "Growth M3 HTTP Beta" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  const admin = await actor(orgA.id, "ADMIN");
  const analyst = await actor(orgA.id, "ANALYST");
  const client = await actor(orgA.id, "CLIENT");
  const outsider = await actor(orgB.id, "OWNER");
  createdUserIds.push(owner.id, admin.id, analyst.id, client.id, outsider.id);

  const exp = await owner.call(
    `/workspaces/${orgA.id}/growth/experiments`,
    "POST",
    {
      title: "M3 HTTP Evidence Exp",
      type: "FORMAT",
      hypothesis: "Story beats baseline.",
      objective: "Verify read-only recommendation evidence trace.",
      primaryMetric: "saveRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "",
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
    },
  );
  const expPath = `/workspaces/${orgA.id}/growth/experiments/${exp.body.id}`;
  await owner.call(`${expPath}/transition`, "POST", {
    expectedRevision: 1,
    nextStatus: "ACTIVE",
    note: "Start M3 HTTP test",
  });

  const obs1 = await analyst.call(`${expPath}/observations`, "POST", {
    variantId: exp.body.variants[0].id,
    metricKey: "saveRate",
    provenance: "MANUAL",
    numerator: 15,
    denominator: 40,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Manual Story snapshot",
  });
  const rec = await analyst.call(`${expPath}/recommendations`, "POST", {
    title: "Test story format playbook",
    summary: "Small manual sample only.",
    target: "BRAND_BRAIN_CHANGE",
    proposedRule: "Hold Brand Brain unchanged pending larger sample.",
    evidenceSummary: "Linked manual 15/40 observation.",
    linkedObservationIds: [obs1.body.id],
  });
  assert.equal(rec.status, 201);

  // Concurrent review race -> exactly one succeeds (201) and one conflicts (409)
  const [r1, r2] = await Promise.all([
    owner.call(`${expPath}/recommendations/${rec.body.id}/review`, "POST", {
      expectedRevision: 1,
      decision: "ACCEPTED",
      decisionNote: "Owner review approval for separate queue.",
      confirmBrandChange: true,
    }),
    admin.call(`${expPath}/recommendations/${rec.body.id}/review`, "POST", {
      expectedRevision: 1,
      decision: "REJECTED",
      decisionNote: "Admin competing review.",
      confirmBrandChange: false,
    }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);

  // Add another observation after decision so dataChangedSinceReview becomes true
  await new Promise((r) => setTimeout(r, 20));
  await analyst.call(`${expPath}/observations`, "POST", {
    variantId: exp.body.variants[1].id,
    metricKey: "saveRate",
    provenance: "MANUAL",
    numerator: 22,
    denominator: 50,
    windowStart: "2026-12-01T00:00:00.000Z",
    windowEnd: "2026-12-15T00:00:00.000Z",
    observedAt: "2026-12-15T00:00:00.000Z",
    sourceLabel: "Post-decision challenger entry",
  });

  const evidencePath = `${expPath}/recommendations/${rec.body.id}/evidence`;
  assert.equal((await fetch(`${base}${evidencePath}`)).status, 401);
  assert.equal((await client.call(evidencePath)).status, 403);
  assert.equal((await outsider.call(evidencePath)).status, 404);

  const auditBefore = await db.auditLog.count({
    where: { organizationId: orgA.id, entityId: exp.body.id },
  });
  const ev = await analyst.call(evidencePath);
  assert.equal(ev.status, 200);
  assert.equal(ev.body.relationshipType, "EXPERIMENT_AND_OBSERVATION_ID_LINKS");
  assert.equal(ev.body.dataChangedSinceReview, true);
  assert.equal(ev.body.observationsAddedAfterDecisionCount, 1);
  assert.equal(ev.body.decision.appliedToBrandBrain, false);
  assert.equal(ev.body.decision.appliedToPromptsOrPublishing, false);
  assert.equal(ev.body.comparison.winnerVariantId, null);
  assert.equal("decidedBy" in ev.body.decision, false);
  assert.deepEqual(findForbiddenGrowthFields(ev.body), []);
  assert.equal(
    await db.auditLog.count({
      where: { organizationId: orgA.id, entityId: exp.body.id },
    }),
    auditBefore,
  );
});
