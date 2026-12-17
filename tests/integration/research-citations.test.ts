import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  captureResearchSnapshot,
  resolveResearchContext,
  type ResearchCandidate,
} from "../../packages/core/research-context";
import { findForbiddenStrategyLineageFields } from "../../packages/core/research-lineage";
import { reviewAgentOutput } from "../../packages/core/agents";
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

test("RESEARCH-01Q HTTP: verifies citations, flags domain over-reliance, links live strategy drift, isolates tenants, and scrubs sensitive URLs", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Citations HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Citations HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/citations`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "status=NON_EXISTENT",
    "observedFrom=2026-02-29",
    "observedFrom=2026-12-16&observedTo=2026-12-01",
    "extra=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);
  const oldObs = new Date(now.getTime() - 45 * 86400000);

  const citedRec = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 1,
      title: "Verified Cited Record by @internal_handle",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary:
        "Enterprise buyers request signed provenance ledgers before campaign kickoff.",
      sourceUrl:
        "https://alpha.example.org/profile/@demo_user?token=secret&email=demo@example.org",
      sourceLabel: "Alpha Provenance Thread (@host_mod)",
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

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Uncited Eligible Alpha Record",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Short technical guides earn higher save rates.",
      sourceUrl: "https://alpha.example.org/guide-2",
      sourceLabel: "Alpha Guide 2",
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
      title: "Alpha Unreviewed Record",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Pending review.",
      sourceUrl: "https://alpha.example.org/pending",
      sourceLabel: "Alpha Pending",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Beta Stale Record",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Old data.",
      sourceUrl: "https://beta.example.org/stale",
      sourceLabel: "Beta Old",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: oldObs,
      reviewedBy: analystA.id,
      reviewNote: "Old.",
    },
    // Cross-tenant record must not leak
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "ORG_B_SECRET_CITATION",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Foreign tenant.",
      sourceUrl: "https://foreign.example.org/secret",
      sourceLabel: "Foreign Source",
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

  // Create a strategy AIJob + AIAgentRun referencing citedRec at r1
  const snapshot = captureResearchSnapshot(
    orgA.id,
    [citedRec as unknown as ResearchCandidate],
    now,
  );
  const frozenResearch = resolveResearchContext(
    snapshot,
    orgA.id,
    [citedRec as unknown as ResearchCandidate],
    now,
  );
  assert.equal(frozenResearch.status, "AVAILABLE");

  const strategyOutput = {
    title: "Citations Test Strategy",
    goal: "Audit citation traceability",
    audience: "Buyers",
    positioning: "Traceable proof",
    pillars: [{ name: "Provenance", purpose: "Establish trust" }],
    ideas: [
      {
        title: "Signed Ledgers",
        hook: "Show your proof.",
        platform: "YouTube",
        format: "Video",
        purpose: "Explain signed provenance ledgers",
        cta: "Read docs.",
      },
    ],
    assumptions: ["Manual observation summary."],
    cadence: "Weekly",
    experiments: ["Compare citations"],
    recommendations: [
      {
        id: "rec-provenance-1",
        basis: "RESEARCH" as const,
        recommendation:
          "Highlight signed provenance ledgers in onboarding guides.",
        assumption: "",
        sourceRefs: [
          {
            sourceId: citedRec.id,
            revision: 1,
            quote: "Enterprise buyers request signed provenance ledgers",
          },
        ],
      },
    ],
  };
  const finalReview = reviewAgentOutput(
    "strategy",
    strategyOutput,
    frozenResearch,
    orgA.id,
  );
  assert.equal(finalReview.passed, true);

  await db.aIJob.create({
    data: {
      id: randomUUID(),
      organizationId: orgA.id,
      actorId: ownerA.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      runToken: "SECRET_HTTP_RUN_TOKEN",
      input: { prompt: "Citations HTTP test" },
      brandContext: {
        revision: 1,
        profile: { secret: "HTTP_PRIVATE_PROFILE" },
        researchSnapshot: snapshot,
      } as unknown as object,
      output: strategyOutput as unknown as object,
      completedAt: now,
      agentRun: {
        create: {
          organizationId: orgA.id,
          task: "strategy",
          state: "APPROVED",
          graphVersion: "0.8.0",
          frozenContext: {
            brand: { revision: 1, research: frozenResearch },
          } as unknown as object,
          finalReview: {
            ...finalReview,
            sourceApprovalRevalidatedAt: now.toISOString(),
          } as unknown as object,
          reviewedBy: ownerA.id,
          reviewedAt: now,
        },
      },
    },
  });

  // Check initial alignment
  const resAligned = await ownerA.call(endpointA);
  assert.equal(resAligned.status, 200);
  const bodyAligned = resAligned.body as any;
  assert.equal(bodyAligned.readOnly, true);
  assert.equal(bodyAligned.summary.verifiedActiveCount, 2);
  assert.equal(bodyAligned.summary.uncitedEligibleCount, 1);
  assert.equal(bodyAligned.summary.strategyCitedRecordsCount, 1);
  assert.equal(bodyAligned.summary.driftedStrategyJobsCount, 0);

  const alphaDomain = bodyAligned.domainIndex.find(
    (d: any) => d.domain === "alpha.example.org",
  );
  assert.equal(alphaDomain.concentrationPercent, 75);
  assert.equal(alphaDomain.overRelianceWarning, true);

  // Confirm privacy scrubbing and absence of foreign tenant or restricted fields
  const serialized = JSON.stringify(bodyAligned);
  assert.equal(serialized.includes("ORG_B_SECRET_CITATION"), false);
  assert.equal(serialized.includes("@demo_user"), false);
  assert.equal(serialized.includes("@internal_handle"), false);
  assert.equal(serialized.includes("@host_mod"), false);
  assert.equal(serialized.includes("demo@example.org"), false);
  assert.equal(serialized.includes("token=secret"), false);
  assert.deepEqual(findForbiddenStrategyLineageFields(bodyAligned), []);

  // Now bump citedRec to revision 2 -> strategy job must flag live drift while preserving point-in-time approval!
  await db.researchRecord.update({
    where: { id: citedRec.id },
    data: { revision: 2, summary: "Updated summary after strategy run." },
  });

  const resDrifted = await ownerA.call(endpointA);
  assert.equal(resDrifted.status, 200);
  const bodyDrifted = resDrifted.body as any;
  assert.equal(bodyDrifted.summary.driftedStrategyJobsCount, 1);
  assert.equal(bodyDrifted.lineageJobs[0].staleOrDriftedCount, 1);
  assert.equal(
    bodyDrifted.lineageJobs[0].staleSummary.pointInTimeApprovalPreserved,
    true,
  );
});
