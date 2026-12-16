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

test("RESEARCH-01N HTTP: organizes reviewed SEARCH queries by intent, links stored FAQs & checklists, isolates unreviewed/historical/stale records, and enforces tenant isolation", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Search Planner Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Search Planner Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/search-planner`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "intent=BAD_INTENT",
    "observedFrom=2026-02-30",
    "observedFrom=2026-12-15&observedTo=2026-12-01",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 40 * 86400000);

  const rows = [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Workflow Migration Search Evidence",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Questions documented from customer onboarding feedback.",
      insight: {
        kind: "SEARCH",
        query: "workspace content calendar checklist",
        intent: "INFORMATIONAL",
        keywords: ["content calendar", "approval checklist"],
        questions: [
          "How do teams verify approval readiness?",
          "Can historical evidence be reused?",
        ],
        answerAngle: "Walk through manual review states and 30-day freshness.",
        assumptions: "Collected from onboarding docs feedback.",
      },
      sourceUrl: "https://example.org/search-a",
      sourceLabel: "Onboarding FAQ",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified query notes.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Commercial Comparison Search Evidence",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Commercial evaluation criteria from public questions.",
      insight: {
        kind: "SEARCH",
        query: "multi tenant marketing workspace",
        intent: "COMMERCIAL",
        keywords: ["tenant isolation", "role permissions"],
        questions: ["How are tenant boundaries enforced?"],
        answerAngle: "Detail workspace scoping and role review controls.",
        assumptions: "Public Q&A digest.",
      },
      sourceUrl: "https://example.org/search-b",
      sourceLabel: "Buyer Guide",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified guide.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Accepted Unstructured Search Record",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Legacy plain summary without structured SEARCH fields.",
      sourceUrl: "https://example.org/legacy-search",
      sourceLabel: "Legacy Search",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Legacy item.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Unreviewed Search Draft",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Awaiting reviewer check.",
      sourceUrl: "https://example.org/unrev-search",
      sourceLabel: "Pending Src",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Historical Search Archive",
      category: "SEARCH" as const,
      temporalScope: "HISTORICAL" as const,
      summary: "Past campaign archive.",
      sourceUrl: "https://example.org/hist-search",
      sourceLabel: "Archive",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Historical reference.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Stale 40-day Search Observation",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Past 30-day freshness window.",
      sourceUrl: "https://example.org/stale-search",
      sourceLabel: "Old Study",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: oldObs,
      reviewedBy: ownerA.id,
      reviewNote: "Old review.",
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "Foreign Tenant Secret Search",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Must not appear in Org A.",
      sourceUrl: "https://example.org/org-b-search",
      sourceLabel: "Org B",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerB.id,
      reviewNote: "Org B only.",
    },
  ];
  for (const data of rows) {
    await db.researchRecord.create({ data });
  }

  const res = await clientA.call(`${endpointA}?market=us`);
  assert.equal(res.status, 200);
  const body = res.body as Record<string, any>;

  assert.equal(body.summary.reviewedSearchObservationCount, 3);
  assert.equal(body.summary.structuredObservationCount, 2);
  assert.equal(body.summary.unstructuredAcceptedCount, 1);
  assert.equal(body.summary.distinctQueryGroupCount, 2);
  assert.equal(body.summary.faqOpportunityCount, 3);
  assert.equal(body.summary.isolatedCount, 3);
  assert.equal(
    JSON.stringify(body).includes("Foreign Tenant Secret Search"),
    false,
  );

  // Intent filter + server-verified authenticated viewerUserId binding
  const infoRes = await analystA.call(`${endpointA}?intent=INFORMATIONAL`);
  assert.equal(infoRes.status, 200);
  const infoBody = infoRes.body as Record<string, any>;
  assert.equal(body.viewerUserId, clientA.id);
  assert.equal(infoBody.viewerUserId, analystA.id);
  assert.equal(infoBody.summary.distinctQueryGroupCount, 1);
  assert.equal(
    infoBody.queryGroups[0].queryLabel,
    "workspace content calendar checklist",
  );
});
