import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildWorkspaceCitationReport,
  EMPTY_RESEARCH_CITATIONS_FILTERS,
  type StrategyLineageSummaryView,
} from "../packages/core/research-citations";
import {
  assessResearchQualityRows,
  EMPTY_RESEARCH_QUALITY_FILTERS,
} from "../packages/core/research-quality";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  extractWorkspaceIdFromBase,
  getResearchReportErrorMessage,
  isReportAccessLossStatus,
  parseAndValidateCitationsReport,
  parseAndValidateLineageDetail,
  parseAndValidateQualityReport,
} from "../apps/web/app/research-report-safety-helpers";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_JOB_ID = "88888888-8888-4888-8888-888888888888";

function makeRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-24T10:00:00.000Z");
  return {
    organizationId: ORG_ID,
    revision: 1,
    title: "日本語 & हिन्दी evidence",
    category: "AUDIENCE",
    temporalScope: "CURRENT",
    summary: "Synthetic manual observation.",
    insight: null,
    sourceUrl: "https://alpha.example.org/evidence",
    sourceLabel: "Alpha Report",
    observedAt: new Date("2026-12-22T10:00:00.000Z"),
    market: "India",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: "33333333-3333-4333-8333-333333333333",
    reviewNote: "Verified.",
    ...overrides,
  };
}

function makeLineageSummary(now: Date): StrategyLineageSummaryView {
  return {
    jobId: JOB_ID,
    jobStatus: "SUCCEEDED",
    agentRunId: "run-1",
    agentRunState: "APPROVED",
    graphVersion: "0.8.0",
    reviewedAt: now.toISOString(),
    capturedAt: now.toISOString(),
    createdAt: now.toISOString(),
    completedAt: now.toISOString(),
    selection: {
      categories: ["AUDIENCE"],
      market: "India",
      language: "English",
    },
    staleSummary: {
      contextStatus: "AVAILABLE",
      liveContextState: "CURRENT",
      hasStaleOrChangedSources: false,
      hasStaleOrChangedCitedSources: false,
      capturedSourceCount: 1,
      citedSourceCount: 1,
      currentSourceCount: 1,
      staleExpiredCount: 0,
      revisedCount: 0,
      rejectedOrUnreviewedCount: 0,
      missingSourceCount: 0,
      workerExcludedCount: 0,
      recommendationCount: 1,
      researchBackedCount: 1,
      assumptionBackedCount: 0,
      blockedRecommendationCount: 0,
      driftedRecommendationCount: 0,
      pointInTimeApprovalPreserved: true,
    },
    capturedSourceCount: 1,
    staleOrDriftedCount: 0,
  };
}

test("workspace extraction, access-loss status, and sanitized error wording distinguish lineage 404 from workspace denial", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}`), ORG_ID);
  assert.equal(
    extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}/research`),
    null,
  );
  assert.equal(extractWorkspaceIdFromBase("/workspaces/../bad"), null);

  assert.equal(isReportAccessLossStatus(401), true);
  assert.equal(isReportAccessLossStatus(403), true);
  assert.equal(isReportAccessLossStatus(404), true);
  assert.equal(isReportAccessLossStatus(503), false);

  assert.match(
    getResearchReportErrorMessage("citations", 401),
    /Session expired/i,
  );
  assert.match(
    getResearchReportErrorMessage("citations", 403),
    /citations report/i,
  );
  assert.match(
    getResearchReportErrorMessage("quality", 403),
    /quality assessment/i,
  );
  assert.match(
    getResearchReportErrorMessage("lineage", 404),
    /lineage detail is no longer available/i,
  );
  assert.match(
    getResearchReportErrorMessage("citations", 404),
    /citations report is no longer available/i,
  );
  assert.match(
    getResearchReportErrorMessage("quality", 500),
    /Could not load quality assessment/i,
  );
});

test("parseAndValidateCitationsReport validates workspace identity, filters, bounds, URLs, and legitimate empty/truncated results", () => {
  const now = new Date("2026-12-24T10:00:00.000Z");
  const baseReport = {
    organizationId: ORG_ID,
    ...buildWorkspaceCitationReport({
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
      totalWorkspaceRecords: 2,
      totalSqlMatches: 2,
      scanLimit: 1,
      scanWindowTruncated: true,
      rows: [
        makeRow({
          id: "c1",
          title: "Safe row @hidden_handle",
          sourceUrl:
            "https://alpha.example.org/profile/@demo_user?token=secret",
        }),
      ],
      sourceJobRefsByRecordId: new Map(),
      lineageJobs: [makeLineageSummary(now)],
    }),
  };

  const ok = parseAndValidateCitationsReport(
    baseReport,
    ORG_ID,
    EMPTY_RESEARCH_CITATIONS_FILTERS,
  );
  assert.equal(ok.organizationId, ORG_ID);
  assert.equal(ok.coverage.scanWindowTruncated, true);
  assert.equal(ok.citations[0]?.title.includes("@hidden_handle"), false);
  assert.equal(ok.citations[0]?.sourceUrl?.includes("@demo_user"), false);
  assert.equal(ok.citations[0]?.sourceUrl?.includes("token=secret"), false);

  // Legitimate empty report preserves zeros
  const emptyReport = {
    organizationId: ORG_ID,
    ...buildWorkspaceCitationReport({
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
      totalWorkspaceRecords: 0,
      totalSqlMatches: 0,
      scanLimit: 100,
      scanWindowTruncated: false,
      rows: [],
      sourceJobRefsByRecordId: new Map(),
      lineageJobs: [],
    }),
  };
  const okEmpty = parseAndValidateCitationsReport(
    emptyReport,
    ORG_ID,
    EMPTY_RESEARCH_CITATIONS_FILTERS,
  );
  assert.equal(okEmpty.summary.totalRecords, 0);
  assert.equal(okEmpty.citations.length, 0);

  // Invalid cases must fail closed
  const badCases: unknown[] = [
    null,
    { ...baseReport, organizationId: undefined },
    { ...baseReport, organizationId: OTHER_ORG_ID },
    { ...baseReport, readOnly: false },
    { ...baseReport, filters: { ...baseReport.filters, domain: "other.org" } },
    { ...baseReport, citations: "not-an-array" },
    { ...baseReport, domainIndex: null },
    { ...baseReport, lineageJobs: {} },
    {
      ...baseReport,
      summary: { ...baseReport.summary, verifiedActiveCount: 99 },
    },
    {
      ...baseReport,
      coverage: { ...baseReport.coverage, scanLimit: 999999 },
    },
    {
      ...baseReport,
      citations: [
        { ...baseReport.citations[0], sourceUrl: "javascript:alert(1)" },
      ],
    },
    {
      ...baseReport,
      citations: [
        {
          ...baseReport.citations[0],
          sourceUrl: "https://user:pass@alpha.org/x",
        },
      ],
    },
    {
      ...baseReport,
      citations: [{ ...baseReport.citations[0], observedDate: "2026-02-30" }],
    },
    {
      ...baseReport,
      citations: [{ ...baseReport.citations[0], strategyReferenceCount: 5 }],
    },
  ];
  for (const bad of badCases) {
    assert.throws(() =>
      parseAndValidateCitationsReport(
        bad,
        ORG_ID,
        EMPTY_RESEARCH_CITATIONS_FILTERS,
      ),
    );
  }
});

test("parseAndValidateQualityReport validates workspace identity, filters, score breakdowns, categories, URLs, and legitimate empty results", () => {
  const now = new Date("2026-12-24T10:00:00.000Z");
  const baseReport = {
    organizationId: ORG_ID,
    ...assessResearchQualityRows({
      filters: {
        category: null,
        confidenceTier: "MEDIUM",
        market: null,
        language: null,
        observedFrom: null,
        observedTo: null,
      },
      now,
      totalWorkspaceRecords: 1,
      totalSqlMatches: 1,
      scanLimit: 100,
      scanWindowTruncated: false,
      rows: [makeRow({ id: "q1" })],
    }),
  };

  const ok = parseAndValidateQualityReport(baseReport, ORG_ID, {
    ...EMPTY_RESEARCH_QUALITY_FILTERS,
    confidenceTier: "MEDIUM",
  });
  assert.equal(ok.organizationId, ORG_ID);
  assert.equal(ok.items.length, 1);

  // Legitimate empty report keeps averageQualityScore = null
  const emptyReport = {
    organizationId: ORG_ID,
    ...assessResearchQualityRows({
      filters: {
        category: null,
        confidenceTier: null,
        market: null,
        language: null,
        observedFrom: null,
        observedTo: null,
      },
      now,
      totalWorkspaceRecords: 0,
      totalSqlMatches: 0,
      scanLimit: 100,
      scanWindowTruncated: false,
      rows: [],
    }),
  };
  const okEmpty = parseAndValidateQualityReport(
    emptyReport,
    ORG_ID,
    EMPTY_RESEARCH_QUALITY_FILTERS,
  );
  assert.equal(okEmpty.summary.averageQualityScore, null);
  assert.equal(okEmpty.items.length, 0);

  const badCases: unknown[] = [
    { ...baseReport, organizationId: undefined },
    { ...baseReport, organizationId: OTHER_ORG_ID },
    { ...baseReport, readOnly: false },
    {
      ...baseReport,
      filters: { ...baseReport.filters, confidenceTier: "HIGH" },
    },
    { ...baseReport, items: "bad" },
    { ...baseReport, byCategory: baseReport.byCategory.slice(0, 2) },
    {
      ...baseReport,
      summary: { ...baseReport.summary, averageQualityScore: 101 },
    },
    {
      ...baseReport,
      items: [{ ...baseReport.items[0], qualityScore: 99 }],
    },
    {
      ...baseReport,
      items: [{ ...baseReport.items[0], confidenceTier: "HIGH" }],
    },
    {
      ...baseReport,
      items: [
        { ...baseReport.items[0], sourceUrl: "http://alpha.example.org/x" },
      ],
    },
    {
      ...baseReport,
      items: [
        {
          ...baseReport.items[0],
          breakdown: {
            ...baseReport.items[0]!.breakdown,
            reviewAcceptedScore: 30,
          },
        },
      ],
    },
  ];
  for (const bad of badCases) {
    assert.throws(() =>
      parseAndValidateQualityReport(bad, ORG_ID, {
        ...EMPTY_RESEARCH_QUALITY_FILTERS,
        confidenceTier: "MEDIUM",
      }),
    );
  }
});

test("parseAndValidateLineageDetail enforces jobId, optional organizationId match, readOnly, safe URLs, and scrubs personal details", () => {
  const now = new Date("2026-12-24T10:00:00.000Z");
  const baseDetail = {
    readOnly: true,
    notice: "Lineage notice.",
    jobId: JOB_ID,
    jobStatus: "SUCCEEDED",
    agentRunId: "run-1",
    agentRunState: "APPROVED",
    graphVersion: "0.8.0",
    reviewedAt: now.toISOString(),
    sourceApprovalRevalidatedAt: now.toISOString(),
    capturedAt: now.toISOString(),
    checkedAt: now.toISOString(),
    selection: {
      categories: ["AUDIENCE"],
      market: "India",
      language: "English",
    },
    staleSummary: makeLineageSummary(now).staleSummary,
    capturedSources: [
      {
        sourceId: "src-1",
        capturedRevision: 1,
        title: "Captured @private_user",
        category: "AUDIENCE",
        temporalScope: "CURRENT",
        sourceLabel: "Source (@mod)",
        sourceUrl: "https://alpha.example.org/profile/@demo?token=secret",
        excludedAtExecution: false,
        executionExclusionReason: null,
        liveStatus: "CURRENT",
        isLiveCurrent: true,
        liveRevision: 1,
        liveReason: "Still current.",
      },
    ],
    recommendations: [
      {
        id: "rec-1",
        recommendationSummary: "Use proof (@author)",
        basis: "RESEARCH",
        assumption: "",
        historicalCitationStatus: "MATCHED_REFERENCES",
        snapshotCheckStatus: "MATCHED_REFERENCES",
        issues: [],
        liveLineageStatus: "CURRENT_VERIFIED_REFS",
        references: [
          {
            sourceId: "src-1",
            citedRevision: 1,
            capturedRevision: 1,
            revisionMatched: true,
            excerptMatched: true,
            quotedExcerpt: "Clear quote.",
            sourceLabel: "Source",
            sourceUrl: "https://alpha.example.org/post?email=a@example.org",
            excludedAtExecution: false,
            liveStatus: "CURRENT",
            isLiveCurrent: true,
          },
        ],
      },
    ],
    createdAt: now.toISOString(),
    completedAt: now.toISOString(),
  };

  // Current backend shape (no organizationId yet) validates jobId & scrubs tokens
  const okNoOrg = parseAndValidateLineageDetail(baseDetail, ORG_ID, JOB_ID);
  assert.equal(okNoOrg.organizationId, null);
  assert.equal(
    okNoOrg.capturedSources[0]?.title.includes("@private_user"),
    false,
  );
  assert.equal(
    okNoOrg.capturedSources[0]?.sourceUrl?.includes("token=secret"),
    false,
  );
  assert.equal(
    okNoOrg.recommendations[0]?.references[0]?.sourceUrl?.includes(
      "a@example.org",
    ),
    false,
  );

  // Matching organizationId passes
  const okWithOrg = parseAndValidateLineageDetail(
    { ...baseDetail, organizationId: ORG_ID },
    ORG_ID,
    JOB_ID,
  );
  assert.equal(okWithOrg.organizationId, ORG_ID);

  // Mismatched org, mismatched job, non-readOnly, unsafe URL, duplicate IDs fail closed
  for (const bad of [
    { ...baseDetail, organizationId: OTHER_ORG_ID },
    { ...baseDetail, jobId: OTHER_JOB_ID },
    { ...baseDetail, readOnly: false },
    {
      ...baseDetail,
      capturedSources: [
        { ...baseDetail.capturedSources[0], sourceUrl: "javascript:alert(1)" },
      ],
    },
    {
      ...baseDetail,
      capturedSources: [
        baseDetail.capturedSources[0],
        baseDetail.capturedSources[0],
      ],
    },
    {
      ...baseDetail,
      recommendations: [
        baseDetail.recommendations[0],
        baseDetail.recommendations[0],
      ],
    },
  ]) {
    assert.throws(() => parseAndValidateLineageDetail(bad, ORG_ID, JOB_ID));
  }
});
