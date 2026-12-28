import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { NotFoundException } from "@nestjs/common";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  DEFAULT_STRATEGY_LINEAGE_TAKE,
  MAX_STRATEGY_LINEAGE_TAKE,
  buildStrategyLineageRecord,
  classifyLiveResearchSource,
  extractStrategyResearchState,
  findForbiddenStrategyLineageFields,
  strategyLineageQuerySchema,
} from "../packages/core/research-lineage";
import {
  captureResearchSnapshot,
  researchContextVersion,
  resolveResearchContext,
  type ResearchCandidate,
} from "../packages/core/research-context";
import { reviewAgentOutput } from "../packages/core/agents";
import {
  getWorkspaceStrategyJobLineage,
  queryWorkspaceStrategyLineage,
} from "../apps/api/src/research-lineage";

describe("RESEARCH-01J Strategy Recommendation Lineage & Stale Context - Unit & DB Contracts", () => {
  test("query schema validates strict parameters, agentState enum, strict booleans, cursor UUIDs, and take bounds", () => {
    const empty = strategyLineageQuerySchema.parse({});
    assert.equal(empty.take, DEFAULT_STRATEGY_LINEAGE_TAKE);
    assert.equal(empty.agentState, undefined);
    assert.equal(empty.staleOnly, undefined);
    assert.equal(empty.cursor, undefined);

    const valid = strategyLineageQuerySchema.parse({
      agentState: "APPROVED",
      staleOnly: "true",
      cursor: "00000000-0000-4000-8000-000000000001",
      take: String(MAX_STRATEGY_LINEAGE_TAKE),
    });
    assert.equal(valid.agentState, "APPROVED");
    assert.equal(valid.staleOnly, true);
    assert.equal(valid.take, MAX_STRATEGY_LINEAGE_TAKE);

    const invalidInputs = [
      { agentState: "COMPLETED" },
      { staleOnly: "yes" },
      { staleOnly: "1" },
      { cursor: "not-a-uuid" },
      { take: "0" },
      { take: "-1" },
      { take: String(MAX_STRATEGY_LINEAGE_TAKE + 1) },
      { take: "1.5" },
      { organizationId: "00000000-0000-4000-8000-000000000001" },
      { extra: "unexpected" },
    ];
    for (const candidate of invalidInputs) {
      assert.equal(
        strategyLineageQuerySchema.safeParse(candidate).success,
        false,
        `Expected invalid query rejected: ${JSON.stringify(candidate)}`,
      );
    }
  });

  test("extractStrategyResearchState, classifyLiveResearchSource, and buildStrategyLineageRecord distinguish current, stale, seasonal, revised, withdrawn, historical, legacy, tampered, and assumption states", (t) => {
    const orgId = randomUUID();
    const otherOrgId = randomUUID();
    const t0 = new Date("2026-12-01T10:00:00.000Z");

    const baseRow: ResearchCandidate = {
      id: randomUUID(),
      organizationId: orgId,
      revision: 2,
      title: "Q4 Developer Survey",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary:
        "Developers asked for concise API troubleshooting runbooks before rollout.",
      sourceUrl: "https://example.org/dev-survey-2026",
      sourceLabel: "Developer Community Study",
      observedAt: new Date("2026-11-28T10:00:00.000Z"),
      collectedAt: new Date("2026-11-29T10:00:00.000Z"),
      reviewedAt: new Date("2026-11-30T10:00:00.000Z"),
      market: "Global",
      language: "English",
      provenance: "MANUAL",
      reviewStatus: "ACCEPTED",
      authorizedSource: true,
      insight: null,
    };

    const seasonalRow: ResearchCandidate = {
      id: randomUUID(),
      organizationId: orgId,
      revision: 1,
      title: "December Holiday Launch Window",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary:
        "Holiday onboarding surges happen during the declared first-week promotion window.",
      sourceUrl: "https://example.org/seasonal-window",
      sourceLabel: "Seasonal Desk Research",
      observedAt: new Date("2026-11-29T10:00:00.000Z"),
      collectedAt: new Date("2026-11-29T11:00:00.000Z"),
      reviewedAt: new Date("2026-11-30T10:00:00.000Z"),
      market: "US",
      language: "English",
      provenance: "MANUAL",
      reviewStatus: "ACCEPTED",
      authorizedSource: true,
      insight: {
        kind: "SEASONAL",
        eventName: "Early December Promotion",
        eventType: "PROMOTION",
        dateStatus: "DECLARED",
        startDate: "2026-12-01",
        endDate: "2026-12-05",
        timeZone: "UTC",
        culturalContext: "Early-month buyer planning window.",
        businessRelevance: "Onboarding traffic concentrates early in month.",
        proposedOpportunity: "Publish quickstart checklists before Dec 5.",
        assumptions: "Window dates must be re-verified next quarter.",
      },
    };

    const snapshot = captureResearchSnapshot(orgId, [baseRow, seasonalRow], t0);
    const research = resolveResearchContext(
      snapshot,
      orgId,
      [baseRow, seasonalRow],
      t0,
    );
    assert.equal(research.status, "AVAILABLE");
    assert.equal(research.evidence.length, 2);

    const strategyOutput = {
      title: "Q4 Developer Onboarding Strategy",
      goal: "Help developers adopt templates safely",
      audience: "Backend and fullstack engineers",
      positioning: "Transparent runbooks grounded in reviewed notes",
      pillars: [{ name: "Runbooks", purpose: "Actionable guidance" }],
      ideas: [
        {
          title: "Runbook Video Series",
          hook: "Fix your rollout blockers cleanly.",
          platform: "YouTube",
          format: "Video",
          purpose: "Educational series",
          cta: "Read the checklist.",
        },
      ],
      assumptions: ["Audience need remains unmeasured at scale."],
      cadence: "Two walkthroughs per week",
      experiments: ["Compare troubleshooting checklist hooks"],
      recommendations: [
        {
          id: "rec-research",
          recommendation:
            "Focus first videos on concise API troubleshooting runbooks.",
          basis: "RESEARCH" as const,
          sourceRefs: [
            {
              sourceId: baseRow.id,
              revision: baseRow.revision,
              quote: "concise API troubleshooting runbooks",
            },
          ],
          assumption: "Manual survey excerpt only.",
        },
        {
          id: "rec-seasonal",
          recommendation: "Run early-December quickstart checklist emails.",
          basis: "RESEARCH" as const,
          sourceRefs: [
            {
              sourceId: seasonalRow.id,
              revision: seasonalRow.revision,
              quote: "declared first-week promotion window",
            },
          ],
          assumption: "Depends on declared December 1-5 UTC window.",
        },
        {
          id: "rec-assumption",
          recommendation: "Test interactive checklist format in January.",
          basis: "ASSUMPTION" as const,
          sourceRefs: [],
          assumption:
            "No Q1 usage data exists; validate through a bounded pilot.",
        },
      ],
    };

    // Review at capture time, then exercise expiration independently of the host clock.
    t.mock.timers.enable({ apis: ["Date"], now: t0.getTime() });
    const finalReview = reviewAgentOutput(
      "strategy",
      strategyOutput,
      research,
      orgId,
    );
    assert.equal(finalReview.passed, true);
    const expiry = Math.min(
      ...snapshot.evidence.map((row) => Date.parse(row.expiresAt)),
    );
    t.mock.timers.setTime(expiry - 1);
    assert.equal(
      reviewAgentOutput("strategy", strategyOutput, research, orgId).passed,
      true,
    );
    t.mock.timers.setTime(expiry);
    const expired = reviewAgentOutput(
      "strategy",
      strategyOutput,
      research,
      orgId,
    );
    assert.equal(expired.passed, false);
    assert.ok(
      expired.citationReview?.recommendations.some((row) =>
        row.issues.includes("EXPIRED_SOURCE"),
      ),
    );
    t.mock.timers.reset();

    const baseBuildInput = {
      organizationId: orgId,
      jobId: randomUUID(),
      jobStatus: "SUCCEEDED",
      createdAt: t0,
      completedAt: t0,
      brandContext: {
        revision: 1,
        profile: { secretInternalBrandNote: "PRIVATE_BRAND" },
        creativeDna: { tone: "SECRET_DNA" },
        approvedContent: [{ body: "RAW_APPROVED_COPY" }],
        researchSnapshot: snapshot,
      },
      output: strategyOutput,
      agentRun: {
        id: randomUUID(),
        state: "APPROVED" as const,
        graphVersion: "0.8.0",
        frozenContext: { brand: { revision: 1, research } },
        finalReview: {
          ...finalReview,
          sourceApprovalRevalidatedAt: t0.toISOString(),
        },
        reviewedAt: t0,
      },
    };

    // 1. Fresh check at t0 -> all sources CURRENT
    const liveAtT0 = new Map([
      [baseRow.id, baseRow],
      [seasonalRow.id, seasonalRow],
    ]);
    const freshRecord = buildStrategyLineageRecord(
      { ...baseBuildInput, liveRowsById: liveAtT0 },
      t0,
    );
    assert.equal(freshRecord.staleSummary.liveContextState, "CURRENT");
    assert.equal(freshRecord.staleSummary.hasStaleOrChangedSources, false);
    assert.equal(freshRecord.staleSummary.hasStaleOrChangedCitedSources, false);
    assert.equal(freshRecord.staleSummary.currentSourceCount, 2);
    assert.equal(
      freshRecord.recommendations[0]!.liveLineageStatus,
      "CURRENT_VERIFIED_REFS",
    );
    assert.equal(
      freshRecord.recommendations[2]!.liveLineageStatus,
      "ASSUMPTION_NO_SOURCES",
    );
    assert.deepEqual(findForbiddenStrategyLineageFields(freshRecord), []);

    // 2. Seasonal window elapsed (Dec 6 UTC) -> seasonal source flagged STALE_EXPIRED without mutating historical approval
    const afterSeasonalEnd = new Date("2026-12-06T00:00:01.000Z");
    const seasonalExpiredRecord = buildStrategyLineageRecord(
      { ...baseBuildInput, liveRowsById: liveAtT0 },
      afterSeasonalEnd,
    );
    assert.equal(
      seasonalExpiredRecord.staleSummary.liveContextState,
      "HAS_STALE_OR_CHANGED_SOURCES",
    );
    assert.equal(seasonalExpiredRecord.staleSummary.staleExpiredCount, 1);
    assert.equal(
      seasonalExpiredRecord.staleSummary.pointInTimeApprovalPreserved,
      true,
    );
    const seasonalSourceStatus = seasonalExpiredRecord.capturedSources.find(
      (s) => s.sourceId === seasonalRow.id,
    );
    assert.equal(seasonalSourceStatus?.liveStatus, "STALE_EXPIRED");
    assert.equal(
      seasonalExpiredRecord.recommendations[1]!.liveLineageStatus,
      "STALE_OR_DRIFTED_REFS",
    );

    // 3. Observation >= 30 days old -> STALE_EXPIRED
    const past30Days = new Date("2026-12-29T10:00:01.000Z");
    const baseStaleStatus = classifyLiveResearchSource(
      snapshot.evidence[0]!,
      baseRow,
      orgId,
      past30Days,
    );
    assert.equal(baseStaleStatus.liveStatus, "STALE_EXPIRED");
    assert.equal(baseStaleStatus.isLiveCurrent, false);

    // 4. Edited source (revised copy must NOT replace captured text), Rejected, Historical, Missing
    assert.equal(
      classifyLiveResearchSource(
        snapshot.evidence[0]!,
        {
          ...baseRow,
          revision: 3,
          reviewStatus: "UNREVIEWED",
          summary: "NEW_SECRET_SUMMARY",
        },
        orgId,
        t0,
      ).liveStatus,
      "REVISED_SINCE_CAPTURE",
    );
    assert.equal(
      classifyLiveResearchSource(
        snapshot.evidence[0]!,
        { ...baseRow, revision: 3, reviewStatus: "REJECTED" },
        orgId,
        t0,
      ).liveStatus,
      "WITHDRAWN_OR_UNAUTHORIZED",
    );
    assert.equal(
      classifyLiveResearchSource(
        snapshot.evidence[0]!,
        { ...baseRow, temporalScope: "HISTORICAL" },
        orgId,
        t0,
      ).liveStatus,
      "HISTORICAL_SCOPE",
    );
    assert.equal(
      classifyLiveResearchSource(snapshot.evidence[0]!, undefined, orgId, t0)
        .liveStatus,
      "MISSING_OR_DELETED",
    );

    // 5. Foreign / tampered frozen context fails closed to INVALID_SNAPSHOT
    const tamperedExtract = extractStrategyResearchState(
      {
        organizationId: orgId,
        brandContext: null,
        frozenContext: {
          brand: {
            research: {
              ...research,
              evidence: [
                { ...snapshot.evidence[0]!, summary: "TAMPERED_SUMMARY" },
              ],
            },
          },
        },
      },
      t0,
    );
    assert.equal(tamperedExtract.contextStatus, "INVALID_SNAPSHOT");
    assert.equal(tamperedExtract.evidence.length, 0);

    // Cross-tenant record rejected fail-closed
    const foreignExtract = extractStrategyResearchState(
      {
        organizationId: otherOrgId,
        brandContext: { researchSnapshot: snapshot },
        frozenContext: null,
      },
      t0,
    );
    assert.equal(foreignExtract.contextStatus, "INVALID_SNAPSHOT");

    // 6. Legacy job preserves LEGACY_NOT_CAPTURED without inventing sources
    const legacyExtract = extractStrategyResearchState(
      {
        organizationId: orgId,
        brandContext: { revision: 1, profile: {}, creativeDna: {} },
        frozenContext: {
          brand: {
            research: {
              version: researchContextVersion,
              capturedAt: null,
              checkedAt: t0.toISOString(),
              status: "MISSING",
              reason: "LEGACY_NOT_CAPTURED",
              selection: null,
              coverage: null,
              evidence: [],
              excluded: [],
              policy: "",
            },
          },
        },
      },
      t0,
    );
    assert.equal(legacyExtract.contextStatus, "LEGACY_NOT_CAPTURED");
  });

  describe("PGlite workspace strategy lineage queries and tenant isolation", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;

    before(async () => {
      pg = await PGlite.create();
      for (const migration of applicationMigrations(
        fileURLToPath(new URL("..", import.meta.url)),
      )) {
        await pg.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db: pg,
        host: "127.0.0.1",
        port: 0,
      });
      await socketServer.start();
      const rawUrl = socketServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      prisma = new PrismaClient({
        datasources: { db: { url: connUrl } },
      });
      await prisma.$connect();
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("evaluates live revision/rejection/age drift, filters staleOnly/agentState, paginates safely, isolates tenants, and redacts sensitive blobs", async (t) => {
      const t0 = new Date("2026-12-02T10:00:00.000Z");

      const owner = await prisma.user.create({
        data: {
          name: "Research Lineage Owner",
          email: "lineage-unit-owner@example.test",
          passwordHash: "scrypt:lineage:owner",
          verifiedAt: t0,
        },
      });
      const orgA = await prisma.organization.create({
        data: { name: "Lineage Alpha" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Lineage Beta" },
      });

      const src1 = await prisma.researchRecord.create({
        data: {
          organizationId: orgA.id,
          createdBy: owner.id,
          title: "Search Demand Questions",
          category: "SEARCH",
          temporalScope: "CURRENT",
          summary:
            "Operators repeatedly search for step-by-step migration verification checklists.",
          sourceUrl: "https://example.org/search-questions",
          sourceLabel: "Search Desk Log",
          observedAt: new Date("2026-12-01T09:00:00.000Z"),
          collectedAt: new Date("2026-12-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-12-01T12:00:00.000Z"),
          reviewedBy: owner.id,
          reviewStatus: "ACCEPTED",
          reviewNote: "Reviewed for fixture",
          market: "India",
          language: "English",
          provenance: "MANUAL",
          authorizedSource: true,
        },
      });

      const betaSource = await prisma.researchRecord.create({
        data: {
          organizationId: orgB.id,
          createdBy: owner.id,
          title: "Beta Private Research",
          category: "AUDIENCE",
          temporalScope: "CURRENT",
          summary: "BETA_SECRET_RESEARCH_TEXT",
          sourceUrl: "https://example.org/beta",
          sourceLabel: "Beta Source",
          observedAt: new Date("2026-12-01T09:00:00.000Z"),
          collectedAt: new Date("2026-12-01T10:00:00.000Z"),
          reviewedAt: new Date("2026-12-01T12:00:00.000Z"),
          reviewedBy: owner.id,
          reviewStatus: "ACCEPTED",
          reviewNote: "Beta only",
          market: "US",
          language: "English",
          provenance: "MANUAL",
          authorizedSource: true,
        },
      });

      const snapshotA = captureResearchSnapshot(
        orgA.id,
        [src1 as unknown as ResearchCandidate],
        t0,
      );
      const contextA = resolveResearchContext(
        snapshotA,
        orgA.id,
        [src1 as unknown as ResearchCandidate],
        t0,
      );

      const outputA = {
        title: "Migration Checklist Strategy",
        goal: "Build trust with verification guides",
        audience: "Technical operators",
        positioning: "Explicit checks",
        pillars: [{ name: "Verification", purpose: "Concrete playbooks" }],
        ideas: [
          {
            title: "Checklist Breakdown",
            hook: "Verify migrations cleanly.",
            platform: "YouTube",
            format: "Video",
            purpose: "Walkthrough",
            cta: "Inspect the runbook.",
          },
        ],
        assumptions: ["Manual search log sample only."],
        cadence: "Two walkthroughs per week",
        experiments: ["Compare checklist formats"],
        recommendations: [
          {
            id: "rec-search-1",
            recommendation:
              "Create onboarding runbooks around step-by-step migration verification checklists.",
            basis: "RESEARCH",
            sourceRefs: [
              {
                sourceId: src1.id,
                revision: src1.revision,
                quote: "step-by-step migration verification checklists",
              },
            ],
            assumption: "Sampled from recent search questions.",
          },
        ],
      };

      t.mock.timers.enable({ apis: ["Date"], now: t0.getTime() });
      const reviewA = reviewAgentOutput("strategy", outputA, contextA, orgA.id);
      t.mock.timers.reset();
      assert.equal(reviewA.passed, true);

      const strategyJob1 = await prisma.aIJob.create({
        data: {
          organizationId: orgA.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "strategy",
          status: "SUCCEEDED",
          runToken: "SECRET_RUN_TOKEN_SHOULD_NOT_LEAK",
          input: { prompt: "Strategy prompt 1" },
          output: outputA,
          brandContext: {
            revision: 1,
            profile: { name: "Alpha Brand" },
            creativeDna: { secretDna: "HIDDEN_DNA" },
            approvedContent: [{ body: "HIDDEN_APPROVED_CONTENT" }],
            researchSnapshot: snapshotA,
          },
          createdAt: new Date("2026-12-02T10:05:00.000Z"),
          completedAt: new Date("2026-12-02T10:06:00.000Z"),
          agentRun: {
            create: {
              organizationId: orgA.id,
              graphVersion: "0.8.0",
              task: "strategy",
              frozenContext: { brand: { revision: 1, research: contextA } },
              state: "APPROVED",
              finalReview: {
                ...reviewA,
                sourceApprovalRevalidatedAt: t0.toISOString(),
              },
              reviewedBy: owner.id,
              reviewedAt: t0,
            },
          },
        },
      });

      // Second strategy job (legacy assumption-only, awaiting review)
      const legacyOutput = {
        ...outputA,
        recommendations: [
          {
            id: "rec-legacy",
            recommendation: "Run an exploratory customer interview sprint.",
            basis: "ASSUMPTION",
            sourceRefs: [],
            assumption: "Legacy job had no captured research snapshot.",
          },
        ],
      };
      const strategyJob2 = await prisma.aIJob.create({
        data: {
          organizationId: orgA.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "strategy",
          status: "SUCCEEDED",
          input: { prompt: "Legacy strategy prompt" },
          output: legacyOutput,
          brandContext: {
            revision: 1,
            profile: { name: "Alpha Brand" },
            creativeDna: {},
          },
          createdAt: new Date("2026-12-02T09:00:00.000Z"),
          completedAt: new Date("2026-12-02T09:05:00.000Z"),
          agentRun: {
            create: {
              organizationId: orgA.id,
              graphVersion: "0.8.0",
              task: "strategy",
              frozenContext: { brand: { revision: 1 } },
              state: "AWAITING_REVIEW",
              finalReview: reviewAgentOutput(
                "strategy",
                legacyOutput,
                null,
                orgA.id,
              ),
            },
          },
        },
      });

      // Non-strategy content job + Beta strategy job must be isolated
      const contentJob = await prisma.aIJob.create({
        data: {
          organizationId: orgA.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "content",
          status: "SUCCEEDED",
          input: { prompt: "Content prompt" },
        },
      });
      const snapshotB = captureResearchSnapshot(
        orgB.id,
        [betaSource as unknown as ResearchCandidate],
        t0,
      );
      const betaJob = await prisma.aIJob.create({
        data: {
          organizationId: orgB.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "strategy",
          status: "SUCCEEDED",
          input: { prompt: "Beta prompt" },
          brandContext: { researchSnapshot: snapshotB },
        },
      });

      // Fresh overview check at t0
      const freshList = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        {},
        t0,
      );
      assert.equal(freshList.readOnly, true);
      assert.equal(freshList.summary.evaluatedJobs, 2);
      assert.equal(freshList.summary.currentContextJobs, 1);
      assert.equal(freshList.summary.noEvidenceOrLegacyJobs, 1);
      assert.equal(freshList.summary.staleOrChangedJobs, 0);
      assert.equal(freshList.items.length, 2);
      assert.deepEqual(findForbiddenStrategyLineageFields(freshList), []);
      const freshJson = JSON.stringify(freshList);
      assert.equal(
        freshJson.includes("SECRET_RUN_TOKEN_SHOULD_NOT_LEAK"),
        false,
      );
      assert.equal(freshJson.includes("BETA_SECRET_RESEARCH_TEXT"), false);
      assert.equal(freshJson.includes("HIDDEN_DNA"), false);

      // Edit src1 after approval -> live drift detected without mutating historical approval or leaking new text
      await prisma.researchRecord.update({
        where: { id: src1.id },
        data: {
          revision: 2,
          reviewStatus: "UNREVIEWED",
          reviewedAt: null,
          reviewedBy: null,
          reviewNote: null,
          summary: "EDITED_UNAPPROVED_TEXT_DO_NOT_LEAK",
        },
      });

      const driftedDetail = await getWorkspaceStrategyJobLineage(
        prisma as any,
        orgA.id,
        strategyJob1.id,
        t0,
      );
      assert.equal(driftedDetail.agentRunState, "APPROVED");
      assert.equal(
        driftedDetail.staleSummary.pointInTimeApprovalPreserved,
        true,
      );
      assert.equal(
        driftedDetail.staleSummary.liveContextState,
        "HAS_STALE_OR_CHANGED_SOURCES",
      );
      assert.equal(driftedDetail.staleSummary.revisedCount, 1);
      assert.equal(
        driftedDetail.staleSummary.hasStaleOrChangedCitedSources,
        true,
      );
      assert.equal(
        driftedDetail.capturedSources[0]!.liveStatus,
        "REVISED_SINCE_CAPTURE",
      );
      assert.equal(driftedDetail.capturedSources[0]!.liveRevision, 2);
      assert.equal(
        driftedDetail.recommendations[0]!.liveLineageStatus,
        "STALE_OR_DRIFTED_REFS",
      );
      assert.equal(
        JSON.stringify(driftedDetail).includes(
          "EDITED_UNAPPROVED_TEXT_DO_NOT_LEAK",
        ),
        false,
      );

      // Filters & pagination
      const staleOnly = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { staleOnly: "true", agentState: "APPROVED" },
        t0,
      );
      assert.equal(staleOnly.items.length, 1);
      assert.equal(staleOnly.items[0]!.jobId, strategyJob1.id);

      const page1 = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { take: 1 },
        t0,
      );
      assert.equal(page1.items.length, 1);
      assert.equal(page1.hasMore, true);
      assert.equal(page1.nextCursor, strategyJob1.id);

      const page2 = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { take: 1, cursor: page1.nextCursor! },
        t0,
      );
      assert.equal(page2.items.length, 1);
      assert.equal(page2.items[0]!.jobId, strategyJob2.id);
      assert.equal(page2.nextCursor, null);

      // A bounded stale-only scan must keep a cursor when its first 100
      // strategy jobs are current/legacy but an older stale job remains.
      await prisma.aIJob.createMany({
        data: Array.from({ length: 101 }, (_, index) => ({
          organizationId: orgA.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "strategy",
          status: "SUCCEEDED",
          input: { prompt: `Uncaptured strategy ${index}` },
          createdAt: new Date("2026-12-03T10:00:00.000Z"),
        })),
      });
      const emptyStaleScan = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { staleOnly: "true", take: 1 },
        new Date("2026-12-04T10:00:00.000Z"),
      );
      assert.equal(emptyStaleScan.items.length, 0);
      assert.equal(emptyStaleScan.hasMore, true);
      assert.ok(emptyStaleScan.nextCursor);
      const olderStalePage = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { staleOnly: "true", take: 1, cursor: emptyStaleScan.nextCursor! },
        new Date("2026-12-04T10:00:00.000Z"),
      );
      assert.deepEqual(
        olderStalePage.items.map((item) => item.jobId),
        [strategyJob1.id],
      );

      // Missing/cross-tenant cursor safely returns empty items
      const foreignCursor = await queryWorkspaceStrategyLineage(
        prisma as any,
        orgA.id,
        { cursor: betaJob.id },
        t0,
      );
      assert.deepEqual(foreignCursor.items, []);
      assert.equal(foreignCursor.nextCursor, null);

      // Non-strategy job and cross-tenant job detail both fail with 404 NotFoundException
      await assert.rejects(
        () =>
          getWorkspaceStrategyJobLineage(
            prisma as any,
            orgA.id,
            contentJob.id,
            t0,
          ),
        NotFoundException,
      );
      await assert.rejects(
        () =>
          getWorkspaceStrategyJobLineage(
            prisma as any,
            orgA.id,
            betaJob.id,
            t0,
          ),
        NotFoundException,
      );
    });
  });
});
