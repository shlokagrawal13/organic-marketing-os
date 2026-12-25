import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

function utcDaysAgo(days: number, hour = 12): Date {
  const now = new Date();
  const stamp = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - days,
      hour,
      0,
      0,
      0,
    ),
  );
  return stamp;
}

function calDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

test("RESEARCH-01L HTTP: validates params/tenant isolation, separates missing baseline from zero delta, counts distinct sources, isolates unreviewed/rejected/historical/stale/seasonalElapsed", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Trend Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Trend Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/trend-review`;

  // Auth & tenant isolation & validation
  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "baselineFrom=2026-12-01",
    "currentTo=2026-12-10",
    "baselineFrom=2026-02-30&baselineTo=2026-03-01",
    "baselineFrom=2026-12-15&baselineTo=2026-12-01",
    "currentFrom=2026-12-15&currentTo=2026-12-01",
    "category=SEARCH",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const baseFrom = calDate(utcDaysAgo(27));
  const baseTo = calDate(utcDaysAgo(14));
  const currFrom = calDate(utcDaysAgo(13));
  const currTo = calDate(utcDaysAgo(0));

  const recentObs1 = utcDaysAgo(4);
  const recentObs2 = utcDaysAgo(2);
  const baseObs = utcDaysAgo(18);
  const activeSeasonEnd = calDate(utcDaysAgo(-5));
  const elapsedSeasonEnd = calDate(utcDaysAgo(3));
  const elapsedSeasonStart = calDate(utcDaysAgo(6));

  // Comparable Current Industry records sharing one normalized source URL
  await db.researchRecord.createMany({
    data: [
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Industry Pricing Note 1",
        category: "INDUSTRY",
        temporalScope: "EMERGING",
        summary: "Transparent SLA tiers documented.",
        insight: {
          kind: "INDUSTRY",
          topic: "Transparent pricing",
          observedPattern: "Published onboarding hours.",
          businessRelevance: "Reduces sales friction.",
          proposedOpportunity: "Document setup turnaround.",
          counterSignals: ["Limited to SMB plans."],
          assumptions: "Manual review note.",
        },
        sourceUrl:
          "https://example.org/pricing-study?token=PRIVATE_TREND_TOKEN#section-1",
        sourceLabel: "Pricing Study @private_editor",
        observedAt: recentObs1,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs1,
        reviewedBy: ownerA.id,
        reviewNote: "Verified primary docs.",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Industry Pricing Note 2",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Follow-up excerpt from same study.",
        insight: {
          kind: "INDUSTRY",
          topic: "Transparent pricing",
          observedPattern: "Consistent SLA disclosure.",
          businessRelevance: "Reinforces trust.",
          proposedOpportunity: "Publish checklist.",
          counterSignals: ["Self-reported data."],
          assumptions: "Same underlying study.",
        },
        sourceUrl: "https://EXAMPLE.ORG/pricing-study#section-2",
        sourceLabel: "Pricing Study",
        observedAt: recentObs2,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs2,
        reviewedBy: ownerA.id,
        reviewNote: "Second excerpt from same source.",
      },
      // Active Seasonal comparable in Baseline window (1 distinct source)
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Winter Rollout Campaign Window",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Active winter planning window.",
        insight: {
          kind: "SEASONAL",
          eventName: "Winter Planning Cycle",
          eventType: "BUSINESS_EVENT",
          dateStatus: "DECLARED",
          startDate: calDate(utcDaysAgo(20)),
          endDate: activeSeasonEnd,
          timeZone: "UTC",
          culturalContext: "B2B annual planning period.",
          businessRelevance: "Decision timelines open.",
          proposedOpportunity: "Share readiness checklist.",
          assumptions: "Workspace schedule context.",
        },
        sourceUrl: "https://example.org/seasonal-cal",
        sourceLabel: "Seasonal Calendar",
        observedAt: baseObs,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: baseObs,
        reviewedBy: ownerA.id,
        reviewNote: "Verified window.",
      },
      // Elapsed Seasonal record in Current window -> isolated as expired
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Elapsed Trade Expo",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Event already finished three days ago.",
        insight: {
          kind: "SEASONAL",
          eventName: "Elapsed Expo",
          eventType: "INDUSTRY_EVENT",
          dateStatus: "DECLARED",
          startDate: elapsedSeasonStart,
          endDate: elapsedSeasonEnd,
          timeZone: "UTC",
          culturalContext: "Annual conference.",
          businessRelevance: "Recap only.",
          proposedOpportunity: "Archive after event.",
          assumptions: "End date elapsed.",
        },
        sourceUrl: "https://example.org/elapsed-expo",
        sourceLabel: "Expo Guide",
        observedAt: recentObs1,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs1,
        reviewedBy: ownerA.id,
        reviewNote: "Accepted while live.",
      },
      // Historical accepted & Unreviewed records in Baseline -> must be isolated
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Historical Benchmark Note",
        category: "INDUSTRY",
        temporalScope: "HISTORICAL",
        summary: "Background archive context only.",
        sourceUrl: "https://example.org/archive",
        sourceLabel: "Archive",
        observedAt: baseObs,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: baseObs,
        reviewedBy: ownerA.id,
        reviewNote: "Historical reference only.",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Unreviewed Draft Observation",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Still waiting for reviewer sign-off.",
        sourceUrl: "https://example.org/draft-note",
        sourceLabel: "Draft Note",
        observedAt: baseObs,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "UNREVIEWED",
      },
      // Rejected India record -> isolated & filtered cleanly by market
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Rejected India Note",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Rejected unsupported claim.",
        sourceUrl: "https://example.org/rejected",
        sourceLabel: "Rejected Src",
        observedAt: recentObs1,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "REJECTED",
        reviewedAt: recentObs1,
        reviewedBy: ownerA.id,
        reviewNote: "Insufficient primary source.",
      },
      // Undated record
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        title: "Undated Industry Note",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Observed date missing.",
        sourceUrl: "https://example.org/undated",
        sourceLabel: "Undated Src",
        observedAt: null,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "UNREVIEWED",
      },
      // Foreign tenant noise that must NEVER leak into Org A
      {
        organizationId: orgB.id,
        createdBy: ownerB.id,
        title: "Foreign Tenant Secret Trend",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Org B confidential note.",
        sourceUrl: "https://example.org/org-b",
        sourceLabel: "Org B Source",
        observedAt: recentObs1,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs1,
        reviewedBy: ownerB.id,
        reviewNote: "Org B only.",
      },
    ],
  });

  // 1. Combined Industry + Seasonal across comparable US market windows (Client & Analyst can read)
  const usQs = `baselineFrom=${baseFrom}&baselineTo=${baseTo}&currentFrom=${currFrom}&currentTo=${currTo}&market=us`;
  const clientRes = await clientA.call(`${endpointA}?${usQs}`);
  assert.equal(clientRes.status, 200);
  const combined = clientRes.body as Record<string, any>;
  assert.ok(
    !JSON.stringify(combined).includes("PRIVATE_TREND_TOKEN"),
    "Private URL parameters leaked into trend results",
  );
  assert.ok(!JSON.stringify(combined).includes("private_editor"));
  assert.equal(combined.organizationId, orgA.id);

  assert.equal(combined.baseline.comparableCount, 1);
  assert.equal(combined.baseline.distinctSourceCount, 1);
  assert.equal(combined.current.comparableCount, 2);
  assert.equal(combined.current.distinctSourceCount, 1); // deduped across #section-1 / #section-2
  assert.equal(combined.current.analystEmergingTaggedCount, 1);
  assert.equal(combined.comparison.comparisonState, "COMPARABLE");
  assert.equal(combined.comparison.observationDelta, 1);
  assert.equal(combined.comparison.distinctSourceDelta, 0);
  assert.equal(combined.baseline.isolatedCounts.historical, 1);
  assert.equal(combined.baseline.isolatedCounts.unreviewedOrRejected, 1);
  assert.equal(combined.current.isolatedCounts.expired, 1);
  assert.equal(combined.coverage.missingObservedAtCount, 1);
  assert.equal(
    JSON.stringify(combined).includes("Foreign Tenant Secret Trend"),
    false,
  );

  // 2. Category=INDUSTRY on US market has 0 comparable baseline & 2 comparable current -> MISSING_BASELINE (delta MUST be null, NOT 0)
  const industryRes = await analystA.call(
    `${endpointA}?${usQs}&category=INDUSTRY`,
  );
  assert.equal(industryRes.status, 200);
  const industryOnly = industryRes.body as Record<string, any>;
  assert.equal(industryOnly.baseline.comparableCount, 0);
  assert.equal(industryOnly.current.comparableCount, 2);
  assert.equal(industryOnly.comparison.comparisonState, "MISSING_BASELINE");
  assert.equal(industryOnly.comparison.observationDelta, null);

  // 3. Stale >30 day window isolation check
  const oldFrom = calDate(utcDaysAgo(48));
  const oldTo = calDate(utcDaysAgo(35));
  await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "35-day Stale Industry Observation",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Observed over 30 days ago.",
      sourceUrl: "https://example.org/old-industry",
      sourceLabel: "Old Study",
      observedAt: utcDaysAgo(40),
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: utcDaysAgo(40),
      reviewedBy: ownerA.id,
      reviewNote: "Originally verified 40 days ago.",
    },
  });
  const staleCheckRes = await ownerA.call(
    `${endpointA}?baselineFrom=${oldFrom}&baselineTo=${oldTo}&currentFrom=${currFrom}&currentTo=${currTo}&category=INDUSTRY&market=US`,
  );
  assert.equal(staleCheckRes.status, 200);
  const staleBody = staleCheckRes.body as Record<string, any>;
  assert.equal(staleBody.baseline.comparableCount, 0);
  assert.equal(staleBody.baseline.isolatedCounts.stale, 1);
  assert.equal(staleBody.comparison.comparisonState, "MISSING_BASELINE");
  assert.equal(staleBody.comparison.observationDelta, null);

  // 4. Explicit sample-limit disclosure when workspace exceeds scan limit (1,005 records inside window)
  const bulkObserved = utcDaysAgo(6);
  await db.researchRecord.createMany({
    data: Array.from({ length: 1005 }, (_, idx) => ({
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: `Bulk Sample Cap Note ${String(idx).padStart(4, "0")}`,
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Bulk item to verify scan cap disclosure.",
      sourceUrl: "https://example.org/bulk-sample",
      sourceLabel: "Bulk Sample Source",
      observedAt: bulkObserved,
      market: "BulkMarket",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: bulkObserved,
      reviewedBy: ownerA.id,
      reviewNote: "Sample limit test.",
    })),
  });
  const capRes = await ownerA.call(
    `${endpointA}?${usQs.replace("market=us", "market=BulkMarket")}`,
  );
  assert.equal(capRes.status, 200);
  const capBody = capRes.body as Record<string, any>;
  assert.equal(capBody.coverage.scanWindowTruncated, true);
  assert.equal(capBody.coverage.scannedCount, 1000);
  assert.equal(capBody.coverage.totalInWindowsCount, 1005);
  assert.match(capBody.coverage.scopeLabel, /Sample limited to 1000 of 1005/i);
});
