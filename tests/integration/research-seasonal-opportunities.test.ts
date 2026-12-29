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
  return new Date(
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
}

function calDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

test("seasonal opportunities HTTP: enforces tenant isolation, validates params, separates verified vs needs review, and scrubs private fields", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Seasonal Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Seasonal Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/seasonal-opportunities`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "unknown=1",
    "pageSize=0",
    "pageSize=51",
    "verifiedPage=0",
    "reviewPage=0",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const recentObs = utcDaysAgo(3);
  const staleObs = utcDaysAgo(35);
  const activeStart = calDate(utcDaysAgo(-2));
  const activeEnd = calDate(utcDaysAgo(-8));
  const elapsedStart = calDate(utcDaysAgo(10));
  const elapsedEnd = calDate(utcDaysAgo(5));

  await db.researchRecord.createMany({
    data: [
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 2,
        title: "India Festival Opportunity",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Seasonal planning note with demo@example.org.",
        insight: {
          kind: "SEASONAL",
          eventName: "Spring Harvest Week",
          eventType: "FESTIVAL",
          dateStatus: "DECLARED",
          startDate: activeStart,
          endDate: activeEnd,
          timeZone: "Asia/Kolkata",
          culturalContext: "Community celebration context.",
          businessRelevance: "Seasonal buyer guide.",
          proposedOpportunity: "Share educational checklist.",
          assumptions: "No demand forecast implied.",
        },
        sourceUrl:
          "https://example.org/profile/@private_season/guide?token=PRIVATE_TOKEN_999&email=demo@example.org",
        sourceLabel: "Festival Guide @private_handle",
        observedAt: recentObs,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs,
        reviewedBy: analystA.id,
        reviewNote: "PRIVATE_REVIEW_NOTE_DO_NOT_EXPOSE",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 1,
        title: "Unspecified Market Seasonal Note",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "No market recorded on this note.",
        insight: {
          kind: "SEASONAL",
          eventName: "Back to School",
          eventType: "SEASONAL_DEMAND",
          dateStatus: "UNKNOWN",
          startDate: "",
          endDate: "",
          timeZone: "",
          culturalContext: "Region varies by academic calendar.",
          businessRelevance: "Verify market before scheduling.",
          proposedOpportunity: "Confirm local calendar first.",
          assumptions: "Dates intentionally unknown.",
        },
        sourceUrl: "https://example.org/school-note",
        sourceLabel: "Academic Note",
        observedAt: recentObs,
        market: "",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs,
        reviewedBy: analystA.id,
        reviewNote: "PRIVATE_REVIEW_NOTE_2",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 1,
        title: "Rejected Seasonal Note",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Rejected content.",
        sourceUrl: "https://example.org/rejected",
        sourceLabel: "Rejected Source",
        observedAt: recentObs,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "REJECTED",
        reviewedAt: recentObs,
        reviewedBy: analystA.id,
        reviewNote: "REJECTED_PRIVATE_NOTE",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 1,
        title: "Stale Seasonal Note",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Older than 30 days.",
        sourceUrl: "https://example.org/stale",
        sourceLabel: "Stale Source",
        observedAt: staleObs,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs,
        reviewedBy: analystA.id,
        reviewNote: "STALE_PRIVATE_NOTE",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 1,
        title: "Elapsed Event Window Note",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Declared event already ended.",
        insight: {
          kind: "SEASONAL",
          eventName: "Ended Event",
          eventType: "HOLIDAY",
          dateStatus: "DECLARED",
          startDate: elapsedStart,
          endDate: elapsedEnd,
          timeZone: "UTC",
          culturalContext: "Ended.",
          businessRelevance: "None.",
          proposedOpportunity: "None.",
          assumptions: "Elapsed window.",
        },
        sourceUrl: "https://example.org/ended",
        sourceLabel: "Ended Source",
        observedAt: recentObs,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs,
        reviewedBy: analystA.id,
        reviewNote: "ENDED_PRIVATE_NOTE",
      },
      {
        organizationId: orgA.id,
        createdBy: ownerA.id,
        revision: 1,
        title: "Literal Wildcard Market %_ Note",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Should match literal %_ filter only.",
        sourceUrl: "https://example.org/wildcard",
        sourceLabel: "Wildcard Source",
        observedAt: recentObs,
        market: "100%_test",
        language: "English",
        authorizedSource: true,
        reviewStatus: "UNREVIEWED",
      },
      {
        organizationId: orgB.id,
        createdBy: ownerB.id,
        revision: 1,
        title: "Foreign Tenant Secret Season",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Must never leak across orgs.",
        sourceUrl: "https://example.org/foreign",
        sourceLabel: "Foreign Source",
        observedAt: recentObs,
        market: "India",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: recentObs,
        reviewedBy: ownerB.id,
        reviewNote: "FOREIGN_PRIVATE_NOTE",
      },
    ],
  });

  // Read access matches existing ResearchController GET endpoints for all workspace roles
  for (const user of [ownerA, analystA, clientA]) {
    const res = await user.call(`${endpointA}?market=India&language=English`);
    assert.equal(res.status, 200);
    const body = res.body;
    assert.equal(body.organizationId, orgA.id);
    assert.equal(body.verified.total, 1);
    assert.equal(body.verified.items[0].title, "India Festival Opportunity");
    assert.equal(body.verified.items[0].marketMatch, "EXACT");
    assert.equal(body.needsReview.total, 1);
    assert.equal(
      body.needsReview.items[0].title,
      "Unspecified Market Seasonal Note",
    );
    assert.equal(body.needsReview.items[0].marketMatch, "UNSPECIFIED_MARKET");
    assert.equal(body.excludedCounts.rejected, 1);
    assert.equal(body.excludedCounts.expiredOrStale, 1);
    assert.equal(body.excludedCounts.elapsedEventWindow, 1);

    const raw = JSON.stringify(body);
    for (const secret of [
      "PRIVATE_REVIEW_NOTE_DO_NOT_EXPOSE",
      "PRIVATE_REVIEW_NOTE_2",
      "PRIVATE_TOKEN_999",
      "demo@example.org",
      "@private_handle",
      "@private_season",
      "Foreign Tenant Secret Season",
      "Rejected Seasonal Note",
      "Stale Seasonal Note",
      "Elapsed Event Window Note",
      ownerA.id,
      analystA.id,
    ]) {
      assert.ok(!raw.includes(secret), `Response leaked ${secret}`);
    }
  }

  // Wildcard literal market filter must NOT match India
  const wildcardRes = await ownerA.call(
    `${endpointA}?market=${encodeURIComponent("100%_test")}`,
  );
  assert.equal(wildcardRes.status, 200);
  const wildcardBody = wildcardRes.body;
  assert.equal(wildcardBody.verified.total, 0);
  assert.ok(
    wildcardBody.needsReview.items.some(
      (i: { title: string }) => i.title === "Literal Wildcard Market %_ Note",
    ),
  );
  assert.ok(
    !wildcardBody.verified.items.some(
      (i: { title: string }) => i.title === "India Festival Opportunity",
    ),
  );
});
