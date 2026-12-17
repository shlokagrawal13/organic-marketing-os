import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildWorkspaceCitationReport,
  researchCitationsQuerySchema,
  type LinkedStrategyJobCitationRef,
  type StrategyLineageSummaryView,
} from "../packages/core/research-citations";

function makeCitationRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Citation evidence item",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Source summary.",
    insight: null,
    sourceUrl: "https://alpha.example.org/research-note",
    sourceLabel: "Alpha Report",
    observedAt: new Date("2026-12-12T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: "22222222-2222-4222-8222-222222222222",
    reviewNote: "Verified.",
    ...overrides,
  };
}

test("researchCitationsQuerySchema validates strict status, calendar dates, and extra fields", () => {
  assert.ok(researchCitationsQuerySchema.safeParse({}).success);
  assert.ok(
    researchCitationsQuerySchema.safeParse({
      status: "VERIFIED_ACTIVE",
      domain: "example.org",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
    }).success,
  );
  for (const invalid of [
    { status: "BAD_STATUS" },
    { observedFrom: "2026-02-29" },
    { observedFrom: "2026-12-16", observedTo: "2026-12-01" },
    { extra: "unexpected" },
  ]) {
    assert.equal(
      researchCitationsQuerySchema.safeParse(invalid).success,
      false,
    );
  }
});

test("buildWorkspaceCitationReport classifies health, detects >40% domain over-reliance, links strategy jobs, and scrubs sensitive URLs/PII", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const rows: EvaluableResearchRow[] = [
    makeCitationRow({
      id: "cit-active-cited",
      title: "Verified Cited By @private_author",
      sourceUrl:
        "https://alpha.example.org/profile/@demo_user?token=dummy&email=demo@example.org",
      sourceLabel: "Alpha Guide (@mod_contact)",
    }),
    makeCitationRow({
      id: "cit-active-uncited",
      sourceUrl: "https://alpha.example.org/post-2",
      sourceLabel: "Alpha Post 2",
    }),
    makeCitationRow({
      id: "cit-review",
      reviewStatus: "UNREVIEWED",
      sourceUrl: "https://alpha.example.org/draft",
      sourceLabel: "Alpha Draft",
    }),
    makeCitationRow({
      id: "cit-stale",
      observedAt: new Date("2026-10-15T00:00:00.000Z"),
      sourceUrl: "https://beta.example.org/old",
      sourceLabel: "Beta Old",
    }),
    makeCitationRow({
      id: "cit-missing",
      authorizedSource: false,
      sourceUrl: "",
      sourceLabel: "",
    }),
  ];

  const sourceJobRefsByRecordId = new Map<
    string,
    LinkedStrategyJobCitationRef[]
  >([
    [
      "cit-active-cited",
      [
        {
          jobId: "job-1",
          jobStatus: "SUCCEEDED",
          agentState: "APPROVED",
          capturedRevision: 1,
          capturedStatus: "LIVE_CURRENT",
          recommendationIds: ["rec-1"],
        },
      ],
    ],
  ]);

  const lineageJobs: StrategyLineageSummaryView[] = [
    {
      jobId: "job-1",
      jobStatus: "SUCCEEDED",
      agentRunId: "run-1",
      agentRunState: "APPROVED",
      graphVersion: "1",
      reviewedAt: now.toISOString(),
      capturedAt: now.toISOString(),
      createdAt: now.toISOString(),
      completedAt: now.toISOString(),
      selection: {
        categories: ["INDUSTRY"],
        market: "US",
        language: "English",
      },
      staleSummary: {
        contextStatus: "AVAILABLE",
        liveContextState: "HAS_STALE_OR_CHANGED_SOURCES",
        hasStaleOrChangedSources: true,
        hasStaleOrChangedCitedSources: true,
        capturedSourceCount: 2,
        citedSourceCount: 1,
        currentSourceCount: 1,
        staleExpiredCount: 1,
        revisedCount: 0,
        rejectedOrUnreviewedCount: 0,
        missingSourceCount: 0,
        workerExcludedCount: 0,
        recommendationCount: 1,
        researchBackedCount: 1,
        assumptionBackedCount: 0,
        blockedRecommendationCount: 0,
        driftedRecommendationCount: 1,
        pointInTimeApprovalPreserved: true,
      },
      capturedSourceCount: 2,
      staleOrDriftedCount: 1,
    },
  ];

  const report = buildWorkspaceCitationReport({
    filters: {
      category: null,
      status: null,
      domain: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 5,
    totalSqlMatches: 5,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows,
    sourceJobRefsByRecordId,
    lineageJobs,
  });

  assert.equal(report.readOnly, true);
  assert.equal(report.summary.verifiedActiveCount, 2);
  assert.equal(report.summary.needsReviewCount, 1);
  assert.equal(report.summary.driftedOrStaleCount, 1);
  assert.equal(report.summary.missingCitationCount, 1);
  assert.equal(report.summary.strategyCitedRecordsCount, 1);
  assert.equal(report.summary.uncitedEligibleCount, 1);
  assert.equal(report.summary.driftedStrategyJobsCount, 1);

  const alphaDomain = report.domainIndex.find(
    (d) => d.domain === "alpha.example.org",
  )!;
  assert.equal(alphaDomain.totalRecords, 3);
  assert.equal(alphaDomain.concentrationPercent, 75);
  assert.equal(alphaDomain.overRelianceWarning, true);

  const betaDomain = report.domainIndex.find(
    (d) => d.domain === "beta.example.org",
  )!;
  assert.equal(betaDomain.concentrationPercent, 25);
  assert.equal(betaDomain.overRelianceWarning, false);

  const activeCited = report.citations.find(
    (c) => c.id === "cit-active-cited",
  )!;
  assert.equal(activeCited.citationStatus, "VERIFIED_ACTIVE");
  assert.equal(activeCited.strategyReferenceCount, 1);
  assert.equal(activeCited.title.includes("@private_author"), false);
  assert.equal(activeCited.sourceLabel?.includes("@mod_contact"), false);
  assert.equal(activeCited.sourceUrl?.includes("@demo_user"), false);
  assert.equal(activeCited.sourceUrl?.includes("token=dummy"), false);
  assert.equal(activeCited.sourceUrl?.includes("demo@example.org"), false);
  assert.equal("reviewedBy" in activeCited, false);

  // Domain + status filtering
  const filteredBeta = buildWorkspaceCitationReport({
    filters: {
      category: null,
      status: "DRIFTED_OR_STALE",
      domain: "beta.example.org",
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 5,
    totalSqlMatches: 5,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows,
    sourceJobRefsByRecordId,
    lineageJobs,
  });
  assert.equal(filteredBeta.citations.length, 1);
  assert.equal(filteredBeta.citations[0]!.id, "cit-stale");
});
