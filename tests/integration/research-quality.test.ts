import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { findForbiddenStrategyLineageFields } from "../../packages/core/research-lineage";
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

test("RESEARCH-01P HTTP: enforces auth/tenant/query validation, scores corroborated HIGH vs MEDIUM/LOW/INSUFFICIENT rows, and scrubs sensitive tokens", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Quality HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Quality HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/quality-assessment`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "category=INVALID",
    "confidenceTier=PLATINUM",
    "observedFrom=2026-02-30",
    "observedFrom=2026-12-15&observedTo=2026-12-01",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 45 * 86400000);

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Corroborated Finding 1 by @user_one",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Summary 1.",
      insight: {
        kind: "INDUSTRY",
        topic: "Answer Engine Citations",
        observedPattern: "AI answer carousels highlight cited guides",
        businessRelevance: "High organic visibility impact",
        proposedOpportunity: "Track citations weekly.",
        counterSignals: ["Direct nav queries remain flat"],
        assumptions: "Two independent publications.",
      },
      sourceUrl:
        "https://source1.example.org/profile/@demo_user?token=secret123",
      sourceLabel: "Publication One (contact@private.org)",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Corroborated Finding 2",
      category: "INDUSTRY" as const,
      temporalScope: "EMERGING" as const,
      summary: "Summary 2.",
      insight: {
        kind: "INDUSTRY",
        topic: "Answer Engine Citations",
        observedPattern: "SERP studies show higher citation retention",
        businessRelevance: "Guides content brief format",
        proposedOpportunity: "Compare across cohorts.",
        counterSignals: ["Early study scope"],
        assumptions: "Two independent publications.",
      },
      sourceUrl: "https://source2.example.org/study",
      sourceLabel: "Publication Two",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Single-Source Uncorroborated Competitor Note",
      category: "COMPETITOR" as const,
      temporalScope: "CURRENT" as const,
      summary: "Single source.",
      insight: {
        kind: "COMPETITOR",
        subject: "Comp X",
        contentTheme: "Weekly tutorials",
        format: "YouTube video",
        positioning: "Hands-on walkthroughs",
        opportunity: "Add transparent source links",
        differentiation: "Minimal citations on Comp X",
        assumptions: "Single manual crawl.",
      },
      sourceUrl: "https://comp.example.org/post",
      sourceLabel: "Comp Blog",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: analystA.id,
      reviewNote: "Accepted.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Stale Archived Observation",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Old search trend.",
      sourceUrl: "https://search.example.org/old",
      sourceLabel: "Old Report",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: oldObs,
      reviewedBy: analystA.id,
      reviewNote: "Old.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Missing Provenance Observation",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "No source URL or observation date.",
      sourceUrl: null,
      sourceLabel: null,
      observedAt: null,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    // Cross-tenant isolation check: must never appear in orgA
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_ORG_SECRET_FINDING",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Secret foreign summary.",
      sourceUrl: "https://secret.example.org/org-b",
      sourceLabel: "Secret Org B",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  // OWNER, ANALYST, CLIENT read access allowed
  const [resOwner, resAnalyst, resClient] = await Promise.all([
    ownerA.call(endpointA),
    analystA.call(endpointA),
    clientA.call(endpointA),
  ]);
  assert.equal(resOwner.status, 200);
  assert.equal(resAnalyst.status, 200);
  assert.equal(resClient.status, 200);

  const body = resOwner.body as any;
  assert.equal(body.readOnly, true);
  assert.equal(body.summary.totalEvaluated, 5);
  assert.equal(body.summary.highConfidenceCount, 2);
  assert.equal(body.summary.mediumConfidenceCount, 1);
  assert.equal(body.summary.lowConfidenceCount, 1);
  assert.equal(body.summary.insufficientConfidenceCount, 1);
  assert.equal(body.summary.multiSourceCorroboratedTopicsCount, 1);

  const rawText = JSON.stringify(body);
  assert.equal(rawText.includes("FOREIGN_ORG_SECRET_FINDING"), false);
  assert.equal(rawText.includes("secret123"), false);
  assert.equal(rawText.includes("@user_one"), false);
  assert.equal(rawText.includes("contact@private.org"), false);
  assert.equal(rawText.includes("@demo_user"), false);
  assert.deepEqual(findForbiddenStrategyLineageFields(body), []);

  // Filtered by confidenceTier=HIGH
  const highOnlyRes = await ownerA.call(`${endpointA}?confidenceTier=HIGH`);
  assert.equal(highOnlyRes.status, 200);
  const highOnly = highOnlyRes.body as any;
  assert.equal(highOnly.items.length, 2);
  assert.ok(highOnly.items.every((i: any) => i.confidenceTier === "HIGH"));
});
