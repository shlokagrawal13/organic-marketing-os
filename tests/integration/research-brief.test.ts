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

test("RESEARCH-01R HTTP: filters brief candidates, enforces role & tenant isolation, rejects stale/unreviewed/foreign/drifted sources on assembly, and scrubs PII", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Brief HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Brief HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const candEndpoint = `/workspaces/${orgA.id}/research/brief-candidates`;
  const assembleEndpoint = `/workspaces/${orgA.id}/research/brief-assemble`;

  assert.equal((await fetch(`${base}${candEndpoint}`)).status, 401);
  assert.equal((await ownerB.call(candEndpoint)).status, 404);
  assert.equal(
    (await ownerA.call(`${candEndpoint}?observedFrom=2026-02-30`)).status,
    400,
  );

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 45 * 86400000);

  const eligibleRec = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Eligible Brief Evidence by @mod_one",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Structured citations increase buyer sharing rates.",
      insight: {
        kind: "INDUSTRY",
        topic: "Citation clarity",
        observedPattern: "Readers verify primary links before forwarding",
        businessRelevance: "Drives enterprise referrals",
        proposedOpportunity: "Add citation ledger box to every guide.",
        counterSignals: ["Short social posts need concise links"],
        assumptions: "Manually verified across buyer interviews.",
      },
      sourceUrl:
        "https://brief.example.org/profile/@demo_user?token=secret&email=demo@example.org",
      sourceLabel: "Editorial Study (@host_contact)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: new Date(),
      reviewedBy: analystA.id,
      reviewNote: "Verified.",
    },
  });

  const unreviewedRec = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Unreviewed Brief Record",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Not accepted yet.",
      sourceUrl: "https://brief.example.org/pending",
      sourceLabel: "Pending Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
    },
  });

  const staleRec = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Stale Brief Record",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Too old.",
      sourceUrl: "https://brief.example.org/old",
      sourceLabel: "Old Study",
      observedAt: oldObs,
      collectedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: oldObs,
      reviewedBy: analystA.id,
      reviewNote: "Old.",
    },
  });

  const foreignRec = await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_BRIEF_SECRET",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Cross-tenant.",
      sourceUrl: "https://foreign.example.org/item",
      sourceLabel: "Foreign",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: new Date(),
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
  });

  const candRes = await ownerA.call(candEndpoint);
  assert.equal(candRes.status, 200);
  const candBody = candRes.body as any;
  assert.equal(candBody.viewerUserId, ownerA.id);
  assert.equal(candBody.eligibleCandidates.length, 1);
  assert.equal(candBody.eligibleCandidates[0].id, eligibleRec.id);
  assert.equal(candBody.excludedRecords.length, 2);

  // CLIENT cannot assemble briefs -> 403; outsider -> 404
  assert.equal(
    (
      await clientA.call(assembleEndpoint, "POST", {
        topic: "Blocked",
        format: "ARTICLE",
        selectedSourceIds: [eligibleRec.id],
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await ownerB.call(assembleEndpoint, "POST", {
        topic: "Cross tenant",
        format: "ARTICLE",
        selectedSourceIds: [eligibleRec.id],
      })
    ).status,
    404,
  );

  // Selecting unreviewed, stale, foreign, or mismatched expectedRevision must fail 400
  for (const badBody of [
    {
      topic: "Bad unreviewed",
      format: "ARTICLE",
      selectedSourceIds: [unreviewedRec.id],
    },
    {
      topic: "Bad stale",
      format: "ARTICLE",
      selectedSourceIds: [staleRec.id],
    },
    {
      topic: "Bad foreign",
      format: "ARTICLE",
      selectedSourceIds: [foreignRec.id],
    },
    {
      topic: "Bad drift",
      format: "ARTICLE",
      selectedSourceIds: [eligibleRec.id],
      expectedRevisions: { [eligibleRec.id]: 1 },
    },
  ]) {
    const rej = await ownerA.call(assembleEndpoint, "POST", badBody);
    assert.equal(rej.status, 400, badBody.topic);
  }

  // ANALYST valid assembly succeeds cleanly
  const okRes = await analystA.call(assembleEndpoint, "POST", {
    topic: "Trust Brief for @private_lead",
    format: "ARTICLE",
    targetAudience: "B2B Editors",
    goal: "Explain provenance footers",
    market: "US",
    language: "English",
    selectedSourceIds: [eligibleRec.id],
    expectedRevisions: { [eligibleRec.id]: 2 },
  });
  assert.equal(okRes.status, 201);
  const assembled = okRes.body as any;
  assert.equal(assembled.citations.length, 1);
  assert.equal(assembled.citations[0].revision, 2);
  assert.ok(assembled.markdown.includes("Verified Citations"));

  const serialized = JSON.stringify({ candBody, assembled });
  assert.equal(serialized.includes("FOREIGN_BRIEF_SECRET"), false);
  assert.equal(serialized.includes("@mod_one"), false);
  assert.equal(serialized.includes("@host_contact"), false);
  assert.equal(serialized.includes("@demo_user"), false);
  assert.equal(serialized.includes("@private_lead"), false);
  assert.equal(serialized.includes("demo@example.org"), false);
  assert.equal(serialized.includes("token=secret"), false);
  assert.deepEqual(findForbiddenStrategyLineageFields(assembled), []);
});
