import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db, draft } from "../support/http";
import {
  captureResearchSnapshot,
  resolveResearchContext,
  type ResearchCandidate,
} from "../../packages/core/research-context";
import { reviewAgentOutput } from "../../packages/core/agents";
import { findForbiddenStrategyLineageFields } from "../../packages/core/research-lineage";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("RESEARCH-01J HTTP: tenant/role isolation, strict query validation, live stale/edit/reject drift detection, and read-only safety", async () => {
  const org = await db.organization.create({
    data: { name: "Lineage HTTP Alpha" },
  });
  const otherOrg = await db.organization.create({
    data: { name: "Lineage HTTP Beta" },
  });
  orgIds.push(org.id, otherOrg.id);

  const [owner, creator, analyst, outsider] = await Promise.all([
    actor(org.id, "OWNER"),
    actor(org.id, "CREATOR"),
    actor(org.id, "ANALYST"),
    actor(otherOrg.id, "OWNER"),
  ]);
  userIds.push(owner.id, creator.id, analyst.id, outsider.id);

  const endpoint = `/workspaces/${org.id}/research/strategy-lineage`;

  // Unauthenticated & cross-tenant rejection
  assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
  assert.equal((await outsider.call(endpoint)).status, 404);

  // Strict query validation -> 400
  for (const qs of [
    "agentState=COMPLETED",
    "staleOnly=yes",
    "take=0",
    "take=51",
    "cursor=not-a-uuid",
    "unknown=1",
  ]) {
    const res = await owner.call(`${endpoint}?${qs}`);
    assert.equal(res.status, 400, `Expected 400 for ?${qs}, got ${res.status}`);
  }
  assert.equal((await owner.call(`${endpoint}/not-a-uuid`)).status, 400);

  // Create and accept real workspace research observations via ResearchController HTTP API
  const observedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const baseResearchPayload = {
    title: "Audience Integration Feedback",
    category: "AUDIENCE",
    temporalScope: "CURRENT",
    summary:
      "Customers repeatedly ask for concise onboarding videos before live launch.",
    sourceUrl: "https://example.org/audience-feedback-http",
    sourceLabel: "HTTP Audience Panel",
    observedAt,
    market: "Global",
    language: "English",
    authorizedSource: true,
    insight: null,
  };
  const createdRec1 = await owner.call(
    `/workspaces/${org.id}/research`,
    "POST",
    baseResearchPayload,
  );
  assert.equal(createdRec1.status, 201);
  const acceptedRec1 = await owner.call(
    `/workspaces/${org.id}/research/${createdRec1.body.id}/review`,
    "POST",
    {
      expectedRevision: 1,
      decision: "ACCEPTED",
      note: "HTTP fixture approved source",
      sourcesReviewed: true,
    },
  );
  assert.equal(acceptedRec1.status, 201);

  const createdRec2 = await owner.call(
    `/workspaces/${org.id}/research`,
    "POST",
    {
      ...baseResearchPayload,
      title: "Industry Counter-Signal Source",
      category: "INDUSTRY",
      summary:
        "Operators highlight manual approval checkpoints before public scheduling.",
      sourceUrl: "https://example.org/industry-checkpoints",
    },
  );
  assert.equal(createdRec2.status, 201);
  const acceptedRec2 = await owner.call(
    `/workspaces/${org.id}/research/${createdRec2.body.id}/review`,
    "POST",
    {
      expectedRevision: 1,
      decision: "ACCEPTED",
      note: "HTTP fixture second source",
      sourcesReviewed: true,
    },
  );
  assert.equal(acceptedRec2.status, 201);

  // Create cross-tenant record to assert isolation
  const outsiderRec = await outsider.call(
    `/workspaces/${otherOrg.id}/research`,
    "POST",
    {
      ...baseResearchPayload,
      title: "Outsider Confidential Note",
      summary: "OUTSIDER_CONFIDENTIAL_SUMMARY_TEXT",
    },
  );
  assert.equal(outsiderRec.status, 201);

  const dbRows = await db.researchRecord.findMany({
    where: {
      organizationId: org.id,
      id: { in: [createdRec1.body.id, createdRec2.body.id] },
    },
  });
  const now = new Date();
  const snapshot = captureResearchSnapshot(
    org.id,
    dbRows as unknown as ResearchCandidate[],
    now,
  );
  const frozenResearch = resolveResearchContext(
    snapshot,
    org.id,
    dbRows as unknown as ResearchCandidate[],
    now,
  );
  assert.equal(frozenResearch.status, "AVAILABLE");
  assert.equal(frozenResearch.evidence.length, 2);

  const strategyOutput = {
    title: "HTTP Strategy With Verified Citations",
    goal: "Guide launch teams with clear checklists",
    audience: "Operators",
    positioning: "Verification first",
    pillars: [{ name: "Checklists", purpose: "Reduce onboarding friction" }],
    ideas: [
      {
        title: "Launch Readiness",
        hook: "Avoid rushed launches.",
        platform: "YouTube",
        format: "Video",
        purpose: "Checklist explainer",
        cta: "Try the review guide.",
      },
    ],
    assumptions: ["Manual team notes only; no live traffic metrics claimed."],
    cadence: "Two walkthroughs per week",
    experiments: ["Compare checklist intros"],
    recommendations: [
      {
        id: "rec-http-1",
        recommendation:
          "Publish concise onboarding videos anchored in approved workflows.",
        basis: "RESEARCH",
        sourceRefs: [
          {
            sourceId: createdRec1.body.id,
            revision: acceptedRec1.body.revision,
            quote: "concise onboarding videos before live launch",
          },
          {
            sourceId: createdRec2.body.id,
            revision: acceptedRec2.body.revision,
            quote: "manual approval checkpoints before public scheduling",
          },
        ],
        assumption: "Assumes video walkthroughs complement documentation.",
      },
      {
        id: "rec-http-assumption",
        recommendation: "Pilot weekly Q&A summaries next quarter.",
        basis: "ASSUMPTION",
        sourceRefs: [],
        assumption: "No Q1 demand evidence collected yet.",
      },
    ],
  };

  const finalReview = reviewAgentOutput(
    "strategy",
    strategyOutput,
    frozenResearch,
    org.id,
  );
  assert.equal(finalReview.passed, true);

  const strategyJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      runToken: "SECRET_HTTP_RUN_TOKEN",
      input: { prompt: "Strategy HTTP test" },
      output: strategyOutput,
      brandContext: {
        revision: 1,
        profile: { secret: "HTTP_PRIVATE_PROFILE" },
        creativeDna: { secret: "HTTP_PRIVATE_DNA" },
        approvedContent: [{ ...draft, body: "HTTP_RAW_CONTENT_BODY" }],
        researchSnapshot: snapshot,
      },
      completedAt: now,
      agentRun: {
        create: {
          organizationId: org.id,
          graphVersion: "0.8.0",
          task: "strategy",
          frozenContext: { brand: { revision: 1, research: frozenResearch } },
          state: "APPROVED",
          finalReview: {
            ...finalReview,
            sourceApprovalRevalidatedAt: now.toISOString(),
          },
          reviewedBy: owner.id,
          reviewedAt: now,
        },
      },
    },
  });

  // Non-strategy content job & cross-tenant strategy job must both 404
  const contentJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "content",
      status: "SUCCEEDED",
      input: { prompt: "Non-strategy job" },
    },
  });
  const betaJob = await db.aIJob.create({
    data: {
      organizationId: otherOrg.id,
      actorId: outsider.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      input: { prompt: "Beta strategy job" },
    },
  });

  assert.equal((await owner.call(`${endpoint}/${contentJob.id}`)).status, 404);
  assert.equal((await owner.call(`${endpoint}/${betaJob.id}`)).status, 404);
  assert.equal(
    (await outsider.call(`${endpoint}/${strategyJob.id}`)).status,
    404,
  );

  // Read-only access across workspace roles (OWNER, CREATOR, ANALYST) while sources are CURRENT
  for (const member of [owner, creator, analyst]) {
    const listRes = await member.call(endpoint);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.readOnly, true);
    assert.equal(listRes.body.summary.currentContextJobs, 1);
    assert.equal(
      listRes.body.items[0].staleSummary.liveContextState,
      "CURRENT",
    );
    assert.deepEqual(findForbiddenStrategyLineageFields(listRes.body), []);

    const detailRes = await member.call(`${endpoint}/${strategyJob.id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.organizationId, org.id);
    assert.equal(detailRes.body.staleSummary.currentSourceCount, 2);
    assert.equal(
      detailRes.body.recommendations[0].liveLineageStatus,
      "CURRENT_VERIFIED_REFS",
    );
    assert.equal(
      detailRes.body.recommendations[1].liveLineageStatus,
      "ASSUMPTION_NO_SOURCES",
    );
    assert.deepEqual(findForbiddenStrategyLineageFields(detailRes.body), []);
    const serialized = JSON.stringify(detailRes.body);
    assert.equal(serialized.includes("SECRET_HTTP_RUN_TOKEN"), false);
    assert.equal(serialized.includes("HTTP_RAW_CONTENT_BODY"), false);
    assert.equal(
      serialized.includes("OUTSIDER_CONFIDENTIAL_SUMMARY_TEXT"),
      false,
    );
  }

  // Edit source 1 via real HTTP API -> revision increments & acceptance clears; reject source 2 -> withdrawn
  const edited = await owner.call(
    `/workspaces/${org.id}/research/${createdRec1.body.id}`,
    "PUT",
    {
      ...baseResearchPayload,
      expectedRevision: acceptedRec1.body.revision,
      summary: "HTTP_REVISED_SUMMARY_MUST_NOT_LEAK_INTO_LINEAGE",
    },
  );
  assert.equal(edited.status, 200);

  const rejected = await owner.call(
    `/workspaces/${org.id}/research/${createdRec2.body.id}/review`,
    "POST",
    {
      expectedRevision: acceptedRec2.body.revision,
      decision: "REJECTED",
      note: "Withdrawn in HTTP test",
      sourcesReviewed: true,
    },
  );
  assert.equal(rejected.status, 201);

  const auditCountBeforeReads = await db.auditLog.count({
    where: { organizationId: org.id },
  });

  const driftedDetail = await owner.call(`${endpoint}/${strategyJob.id}`);
  assert.equal(driftedDetail.status, 200);
  assert.equal(driftedDetail.body.agentRunState, "APPROVED");
  assert.equal(
    driftedDetail.body.staleSummary.pointInTimeApprovalPreserved,
    true,
  );
  assert.equal(
    driftedDetail.body.staleSummary.liveContextState,
    "HAS_STALE_OR_CHANGED_SOURCES",
  );
  assert.equal(driftedDetail.body.staleSummary.revisedCount, 1);
  assert.equal(driftedDetail.body.staleSummary.rejectedOrUnreviewedCount, 1);
  assert.equal(
    driftedDetail.body.staleSummary.hasStaleOrChangedCitedSources,
    true,
  );
  assert.equal(
    driftedDetail.body.recommendations[0].liveLineageStatus,
    "STALE_OR_DRIFTED_REFS",
  );
  assert.equal(
    JSON.stringify(driftedDetail.body).includes(
      "HTTP_REVISED_SUMMARY_MUST_NOT_LEAK_INTO_LINEAGE",
    ),
    false,
  );

  // staleOnly=true filter, missing cursor, and write verb rejection + AuditLog immutability
  const staleList = await owner.call(`${endpoint}?staleOnly=true`);
  assert.equal(staleList.status, 200);
  assert.equal(staleList.body.items.length, 1);

  const emptyCursor = await owner.call(`${endpoint}?cursor=${randomUUID()}`);
  assert.equal(emptyCursor.status, 200);
  assert.deepEqual(emptyCursor.body.items, []);
  assert.equal(emptyCursor.body.nextCursor, null);

  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    assert.equal((await owner.call(endpoint, method, {})).status, 404);
  }
  assert.equal((await owner.call(endpoint, "PUT", {})).status, 400);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
    assert.equal(
      (await owner.call(`${endpoint}/${strategyJob.id}`, method, {})).status,
      404,
    );
  }
  const auditCountAfterReads = await db.auditLog.count({
    where: { organizationId: org.id },
  });
  assert.equal(auditCountAfterReads, auditCountBeforeReads);
});
