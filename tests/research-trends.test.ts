import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildTrendReviewReport,
  defaultTrendComparisonWindows,
  researchTrendQuerySchema,
} from "../packages/core/research-trends";

function makeTrendRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Trend observation",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Measured pricing tier update in documentation.",
    insight: {
      kind: "INDUSTRY",
      topic: "Documentation clarity",
      observedPattern: "Published transparent setup timeline.",
      businessRelevance: "Helps buyers evaluate onboarding time.",
      proposedOpportunity: "Add transparent rollout timeline to FAQ.",
      counterSignals: ["Older docs lacked pricing context."],
      assumptions: "Manual summary only.",
    },
    sourceUrl: "https://example.org/report",
    sourceLabel: "Example Report",
    observedAt: new Date("2026-12-10T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: "22222222-2222-4222-8222-222222222222",
    reviewNote: "Checked source and date.",
    ...overrides,
  };
}

test("researchTrendQuerySchema validates strict calendar dates and paired windows", () => {
  assert.ok(researchTrendQuerySchema.safeParse({}).success);
  assert.ok(
    researchTrendQuerySchema.safeParse({
      baselineFrom: "2026-11-19",
      baselineTo: "2026-12-02",
      currentFrom: "2026-12-03",
      currentTo: "2026-12-16",
      category: "SEASONAL",
    }).success,
  );
  for (const invalid of [
    { baselineFrom: "2026-12-01" },
    { currentTo: "2026-12-16" },
    { baselineFrom: "2026-02-30", baselineTo: "2026-03-01" },
    { baselineFrom: "2026-12-10", baselineTo: "2026-12-01" },
    { currentFrom: "2026-12-15", currentTo: "2026-12-10" },
    { category: "COMPETITOR" },
    { extra: "unexpected" },
  ]) {
    assert.equal(researchTrendQuerySchema.safeParse(invalid).success, false);
  }
});

test("buildTrendReviewReport distinguishes missing baseline/current from exact zero delta and enforces seasonalWindowElapsed + bucket isolation", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const windows = defaultTrendComparisonWindows(now);
  assert.deepEqual(windows, {
    baselineFrom: "2026-11-19",
    baselineTo: "2026-12-02",
    currentFrom: "2026-12-03",
    currentTo: "2026-12-16",
  });

  // Two comparable current rows sharing canonical source URL (#section stripped), 0 comparable baseline rows
  const missingBaselineReport = buildTrendReviewReport({
    windows,
    category: null,
    market: null,
    language: null,
    now,
    totalWorkspaceRecords: 8,
    totalMatchingFilterRecords: 8,
    totalInWindowsCount: 7,
    outsideWindowsCount: 0,
    missingObservedAtCount: 1,
    scanWindowTruncated: false,
    windowRows: [
      makeTrendRow({
        id: "r-curr-1",
        temporalScope: "EMERGING",
        observedAt: new Date("2026-12-10T10:00:00.000Z"),
        sourceUrl: "https://EXAMPLE.ORG/report#one",
      }),
      makeTrendRow({
        id: "r-curr-2",
        observedAt: new Date("2026-12-12T10:00:00.000Z"),
        sourceUrl: "https://example.org/report#two",
      }),
      // Baseline non-comparable isolated rows MUST NOT turn MISSING_BASELINE into 0:
      makeTrendRow({
        id: "r-base-unreviewed",
        observedAt: new Date("2026-11-25T10:00:00.000Z"),
        reviewStatus: "UNREVIEWED",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      }),
      makeTrendRow({
        id: "r-base-historical",
        observedAt: new Date("2026-11-26T10:00:00.000Z"),
        temporalScope: "HISTORICAL",
      }),
      makeTrendRow({
        id: "r-curr-seasonal-elapsed",
        category: "SEASONAL",
        observedAt: new Date("2026-12-14T10:00:00.000Z"),
        insight: {
          kind: "SEASONAL",
          eventName: "Early December Expo",
          eventType: "INDUSTRY_EVENT",
          dateStatus: "DECLARED",
          startDate: "2026-12-05",
          endDate: "2026-12-10",
          timeZone: "UTC",
          culturalContext: "Annual trade expo context.",
          businessRelevance: "Timing check.",
          proposedOpportunity: "Recap notes.",
          assumptions: "Manual seasonal note.",
        },
      }),
      makeTrendRow({
        id: "r-base-stale-url",
        observedAt: new Date("2026-11-22T10:00:00.000Z"),
        sourceUrl: "http://insecure.example.org/bad",
      }),
      makeTrendRow({
        id: "r-curr-rejected",
        observedAt: new Date("2026-12-13T10:00:00.000Z"),
        reviewStatus: "REJECTED",
      }),
    ],
    missingObservedAtRows: [
      makeTrendRow({
        id: "r-no-date",
        observedAt: null,
        reviewStatus: "UNREVIEWED",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      }),
    ],
  });

  assert.equal(missingBaselineReport.baseline.comparableCount, 0);
  assert.equal(missingBaselineReport.current.comparableCount, 2);
  assert.equal(missingBaselineReport.current.distinctSourceCount, 1);
  assert.equal(missingBaselineReport.current.analystEmergingTaggedCount, 1);
  assert.equal(
    missingBaselineReport.comparison.comparisonState,
    "MISSING_BASELINE",
  );
  assert.equal(missingBaselineReport.comparison.observationDelta, null);
  assert.equal(missingBaselineReport.comparison.distinctSourceDelta, null);
  assert.equal(
    missingBaselineReport.baseline.isolatedCounts.unreviewedOrRejected,
    1,
  );
  assert.equal(missingBaselineReport.baseline.isolatedCounts.historical, 1);
  assert.equal(missingBaselineReport.baseline.isolatedCounts.stale, 1);
  assert.equal(missingBaselineReport.current.isolatedCounts.expired, 1);
  assert.equal(
    missingBaselineReport.current.isolatedCounts.unreviewedOrRejected,
    1,
  );
  assert.equal(
    missingBaselineReport.current.isolatedItems.expired[0]
      ?.seasonalWindowElapsed,
    true,
  );
  assert.equal(missingBaselineReport.missingObservedAtItems.length, 1);
  assert.match(
    missingBaselineReport.interpretationBoundary,
    /does not measure search demand/i,
  );

  // Now verify exact comparable 0 delta (1 comparable baseline vs 1 comparable current) + sample limit disclosure
  const zeroDeltaReport = buildTrendReviewReport({
    windows,
    category: "INDUSTRY",
    market: "US",
    language: "English",
    now,
    totalWorkspaceRecords: 1200,
    totalMatchingFilterRecords: 1150,
    totalInWindowsCount: 1050,
    outsideWindowsCount: 100,
    missingObservedAtCount: 0,
    scanLimit: 1000,
    scanWindowTruncated: true,
    windowRows: [
      makeTrendRow({
        id: "z-base-1",
        observedAt: new Date("2026-11-25T10:00:00.000Z"),
        sourceUrl: "https://example.org/base-src",
      }),
      makeTrendRow({
        id: "z-curr-1",
        observedAt: new Date("2026-12-10T10:00:00.000Z"),
        sourceUrl: "https://example.org/curr-src",
      }),
    ],
    missingObservedAtRows: [],
  });

  assert.equal(zeroDeltaReport.comparison.comparisonState, "COMPARABLE");
  assert.equal(zeroDeltaReport.comparison.observationDelta, 0);
  assert.equal(zeroDeltaReport.comparison.distinctSourceDelta, 0);
  assert.equal(zeroDeltaReport.coverage.scanWindowTruncated, true);
  assert.match(zeroDeltaReport.coverage.scopeLabel, /Sample limited to/i);
});
