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

test("RESEARCH-01S HTTP: builds cross-category/market readiness matrix, prioritizes insights with counter-signals, isolates tenants, and scrubs PII", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Strategy Insights HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Strategy Insights HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, clientA.id, ownerB.id);

  const endpoint = `/workspaces/${orgA.id}/research/strategy-insights`;
  assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
  assert.equal((await ownerB.call(endpoint)).status, 404);
  assert.equal(
    (await ownerA.call(`${endpoint}?observedFrom=2026-02-30`)).status,
    400,
  );

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Corroborated Insight A by @internal",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Verified pattern A.",
      insight: {
        kind: "INDUSTRY",
        topic: "Verification Badges",
        observedPattern: "Cited checklists outperform unlinked claims",
        businessRelevance: "Higher saves",
        proposedOpportunity: "Add verification badge section to templates.",
        counterSignals: ["Takes extra review pass"],
        assumptions: "Two independent reports.",
      },
      sourceUrl: "https://one.example.org/profile/@demo_user?token=abc",
      sourceLabel: "Source One (qa@private.org)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Corroborated Insight B",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Verified pattern B.",
      insight: {
        kind: "INDUSTRY",
        topic: "Verification Badges",
        observedPattern: "Benchmark audits lift completion rate",
        businessRelevance: "Supports authority positioning",
        proposedOpportunity: "Pair claims with revision links.",
        counterSignals: ["Minimal impact on casual skimmers"],
        assumptions: "Two independent reports.",
      },
      sourceUrl: "https://two.example.org/study",
      sourceLabel: "Source Two",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "UK Community Objection",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Buyers ask about turnaround time.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "User community",
        signal: "OBJECTION",
        topic: "Review delay",
        observation: "Why wait 24 hours for verification?",
        proposedResponse: "Explain SLA commitments clearly.",
        assumptions: "Forum notes.",
      },
      sourceUrl: "https://forum.example.org/uk",
      sourceLabel: "UK Thread",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "UK",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_INSIGHTS_SECRET",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Foreign secret.",
      sourceUrl: "https://foreign.example.org/secret",
      sourceLabel: "Foreign",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  const [resOwner, resClient] = await Promise.all([
    ownerA.call(endpoint),
    clientA.call(endpoint),
  ]);
  assert.equal(resOwner.status, 200);
  assert.equal(resClient.status, 200);

  const body = resOwner.body as any;
  assert.equal(body.readOnly, true);
  assert.equal(body.summary.activeEligibleRecords, 3);
  assert.equal(body.summary.corroboratedCategoriesCount, 1);
  assert.equal(body.actionableInsights[0].priority, "HIGH");
  assert.ok(
    body.gapsAndObjections.some((g: string) =>
      g.includes("Audience objection"),
    ),
  );

  const raw = JSON.stringify(body);
  assert.equal(raw.includes("FOREIGN_INSIGHTS_SECRET"), false);
  assert.equal(raw.includes("@internal"), false);
  assert.equal(raw.includes("@demo_user"), false);
  assert.equal(raw.includes("token=abc"), false);
  assert.equal(raw.includes("qa@private.org"), false);
  assert.deepEqual(findForbiddenStrategyLineageFields(body), []);
});
