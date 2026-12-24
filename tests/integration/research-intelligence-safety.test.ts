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

test("competitor comparison, search planner, and audience community Q&A bind authorized organizationId, preserve tenant isolation, and omit restricted fields", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "RI Safety HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "RI Safety HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Alpha Rival Safety Record",
      category: "COMPETITOR" as const,
      temporalScope: "CURRENT" as const,
      summary: "Recorded competitor pricing page summary.",
      insight: {
        kind: "COMPETITOR",
        subject: "Alpha Rival",
        contentTheme: "Pricing clarity",
        format: "Guide",
        positioning: "Transparent pricing table.",
        opportunity: "Highlight usage guardrails for rival@private.org.",
        differentiation: "Explain approval audit trail.",
        assumptions: "Manual observation only.",
      },
      sourceUrl:
        "https://comp.example.org/pricing/@private_rival?token=secret&topic=cost",
      sourceLabel: "Comp Pricing",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 3,
      title: "Alpha Search Safety Record",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Onboarding query summary.",
      insight: {
        kind: "SEARCH",
        query: "workspace evidence checklist @query_owner",
        intent: "INFORMATIONAL",
        keywords: ["evidence checklist"],
        questions: ["How are stale records isolated?"],
        answerAngle: "Explain 30-day freshness and reviewer checks.",
        assumptions: "Manual observation only.",
      },
      sourceUrl:
        "https://search.example.org/checklist/@private_planner?token=secret&topic=guide",
      sourceLabel: "Search Guide @planner_editor",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 4,
      title: "Alpha Community Safety Record",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Community question from @private_member qa@private.org.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Support forum",
        signal: "QUESTION",
        topic: "Export audits",
        observation: "How do teams verify exports safely?",
        proposedResponse: "Document export validation steps cleanly.",
        assumptions: "Forum notes.",
      },
      sourceUrl:
        "https://community.example.org/profile/@demo_user?token=secret&topic=faq",
      sourceLabel: "Community Forum (@host_user)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_RI_MARKER_COMP",
      category: "COMPETITOR" as const,
      temporalScope: "CURRENT" as const,
      summary: "Org B only.",
      sourceUrl: "https://foreign.example.org/comp",
      sourceLabel: "Foreign Comp",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_RI_MARKER_SEARCH",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Org B only.",
      sourceUrl: "https://foreign.example.org/search",
      sourceLabel: "Foreign Search",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_RI_MARKER_AUD",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Org B only.",
      sourceUrl: "https://foreign.example.org/aud",
      sourceLabel: "Foreign Aud",
      observedAt: recentObs,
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

  const compEndpoint = `/workspaces/${orgA.id}/research/competitor-comparison`;
  const plannerEndpoint = `/workspaces/${orgA.id}/research/search-planner`;
  const qaEndpoint = `/workspaces/${orgA.id}/research/audience-community-qa`;

  for (const ep of [compEndpoint, plannerEndpoint, qaEndpoint]) {
    assert.equal((await fetch(`${base}${ep}`)).status, 401, `401 ${ep}`);
    assert.equal((await ownerB.call(ep)).status, 404, `404 ${ep}`);
  }

  const [compRes, plannerRes, qaRes] = await Promise.all([
    clientA.call(`${compEndpoint}?market=US`),
    analystA.call(`${plannerEndpoint}?market=US`),
    clientA.call(`${qaEndpoint}?market=US`),
  ]);

  assert.equal(compRes.status, 200);
  assert.equal(plannerRes.status, 200);
  assert.equal(qaRes.status, 200);

  const compBody = compRes.body as Record<string, unknown>;
  const plannerBody = plannerRes.body as Record<string, unknown>;
  const qaBody = qaRes.body as Record<string, unknown>;

  assert.equal(compBody.organizationId, orgA.id);
  assert.equal(compBody.readOnly, true);
  assert.equal(plannerBody.organizationId, orgA.id);
  assert.equal(plannerBody.readOnly, true);
  assert.equal(plannerBody.viewerUserId, analystA.id);
  assert.equal(qaBody.organizationId, orgA.id);
  assert.equal(qaBody.readOnly, true);

  assert.deepEqual(findForbiddenStrategyLineageFields(compBody), []);
  assert.deepEqual(findForbiddenStrategyLineageFields(plannerBody), []);
  assert.deepEqual(findForbiddenStrategyLineageFields(qaBody), []);

  assert.match(JSON.stringify(compBody), /topic=cost/);
  assert.match(JSON.stringify(plannerBody), /topic=guide/);
  const combined = JSON.stringify({ compBody, plannerBody, qaBody });
  for (const forbidden of [
    "FOREIGN_RI_MARKER_COMP",
    "FOREIGN_RI_MARKER_SEARCH",
    "FOREIGN_RI_MARKER_AUD",
    "@private_rival",
    "@private_planner",
    "@planner_editor",
    "@query_owner",
    "rival@private.org",
    "@private_member",
    "qa@private.org",
    "@demo_user",
    "@host_user",
    "token=secret",
  ]) {
    assert.equal(combined.includes(forbidden), false, `no ${forbidden}`);
  }
});
