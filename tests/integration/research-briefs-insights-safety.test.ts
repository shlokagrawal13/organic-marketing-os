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

test("briefs and strategy insights interactive responses bind authorized organizationId, preserve export formats, and isolate tenants", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Briefs Insights Safety Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Briefs Insights Safety Org B" },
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

  const eligible = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Safety Bound Evidence",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Verified pattern for brief and insights workspace binding.",
      insight: {
        kind: "INDUSTRY",
        topic: "Workspace binding",
        observedPattern: "Teams verify scope before citing records",
        businessRelevance: "Prevents cross-tenant confusion",
        proposedOpportunity: "Surface workspace-checked citations cleanly.",
        counterSignals: ["Requires extra verification step"],
        assumptions: "Manual observation only.",
      },
      sourceUrl: "https://safety.example.org/evidence",
      sourceLabel: "Safety Source",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
  });

  await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      revision: 1,
      title: "FOREIGN_TENANT_MARKER_BI",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Must never appear in Org A.",
      sourceUrl: "https://foreign.example.org/evidence",
      sourceLabel: "Foreign Source",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
  });

  const candEndpoint = `/workspaces/${orgA.id}/research/brief-candidates`;
  const assembleEndpoint = `/workspaces/${orgA.id}/research/brief-assemble`;
  const insightsEndpoint = `/workspaces/${orgA.id}/research/strategy-insights`;
  const exportEndpoint = `/workspaces/${orgA.id}/research/report/export`;

  // Unauthenticated & cross-tenant denials
  assert.equal((await fetch(`${base}${candEndpoint}`)).status, 401);
  assert.equal((await fetch(`${base}${insightsEndpoint}`)).status, 401);
  assert.equal((await ownerB.call(candEndpoint)).status, 404);
  assert.equal((await ownerB.call(insightsEndpoint)).status, 404);
  assert.equal(
    (
      await ownerB.call(assembleEndpoint, "POST", {
        topic: "Cross-tenant attempt",
        format: "ARTICLE",
        selectedSourceIds: [eligible.id],
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await clientA.call(assembleEndpoint, "POST", {
        topic: "Client blocked",
        format: "ARTICLE",
        selectedSourceIds: [eligible.id],
      })
    ).status,
    403,
  );

  // Authorized success with exact organizationId binding
  const candRes = await ownerA.call(`${candEndpoint}?market=US`);
  assert.equal(candRes.status, 200);
  const candBody = candRes.body as Record<string, unknown>;
  assert.equal(candBody.organizationId, orgA.id);
  assert.equal(candBody.readOnly, true);
  assert.equal(candBody.viewerUserId, ownerA.id);
  assert.deepEqual(findForbiddenStrategyLineageFields(candBody), []);
  assert.equal(
    JSON.stringify(candBody).includes("FOREIGN_TENANT_MARKER_BI"),
    false,
  );

  const assembleRes = await analystA.call(assembleEndpoint, "POST", {
    topic: "Bound Brief Topic",
    format: "NEWSLETTER",
    market: "US",
    language: "English",
    selectedSourceIds: [eligible.id],
    expectedRevisions: { [eligible.id]: 2 },
  });
  assert.equal(assembleRes.status, 201);
  const assembleBody = assembleRes.body as Record<string, unknown>;
  assert.equal(assembleBody.organizationId, orgA.id);
  assert.equal(assembleBody.readOnly, true);
  assert.deepEqual(findForbiddenStrategyLineageFields(assembleBody), []);

  const [insightsOwnerRes, insightsClientRes] = await Promise.all([
    ownerA.call(`${insightsEndpoint}?market=US`),
    clientA.call(`${insightsEndpoint}?market=US`),
  ]);
  assert.equal(insightsOwnerRes.status, 200);
  assert.equal(insightsClientRes.status, 200);
  const insightsBody = insightsOwnerRes.body as Record<string, unknown>;
  assert.equal(insightsBody.organizationId, orgA.id);
  assert.equal(insightsBody.readOnly, true);
  assert.deepEqual(findForbiddenStrategyLineageFields(insightsBody), []);
  assert.equal(
    JSON.stringify(insightsBody).includes("FOREIGN_TENANT_MARKER_BI"),
    false,
  );

  // Report file exports must stay stable without injecting organizationId
  for (const format of ["json", "csv", "markdown"] as const) {
    const res = await fetch(`${base}${exportEndpoint}?format=${format}`, {
      headers: ownerA.headers,
    });
    assert.equal(res.status, 200, `export ${format}`);
    const text = await res.text();
    assert.equal(text.includes(orgA.id), false, `export ${format} omits orgId`);
    assert.equal(
      text.includes("FOREIGN_TENANT_MARKER_BI"),
      false,
      `export ${format} tenant isolated`,
    );
  }
});
