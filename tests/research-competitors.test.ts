import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildCompetitorComparisonReport,
  researchCompetitorQuerySchema,
} from "../packages/core/research-competitors";

function makeCompetitorRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Competitor comparison item",
    category: "COMPETITOR",
    temporalScope: "CURRENT",
    summary: "Observed pricing FAQ page with public setup durations.",
    insight: {
      kind: "COMPETITOR",
      subject: "Acme Rival",
      contentTheme: "Onboarding clarity",
      format: "Interactive checklist",
      positioning: "Promises 48-hour setup.",
      opportunity: "Highlight verified rollout timelines.",
      differentiation:
        "Publish audit-backed milestones instead of broad estimates.",
      assumptions: "Analyst review of public docs page.",
    },
    sourceUrl: "https://example.org/acme-docs",
    sourceLabel: "Acme Docs",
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
    reviewNote: "Verified public documentation link.",
    ...overrides,
  };
}

test("researchCompetitorQuerySchema validates strict parameters and calendar bounds", () => {
  assert.ok(researchCompetitorQuerySchema.safeParse({}).success);
  assert.ok(
    researchCompetitorQuerySchema.safeParse({
      subject: "Acme",
      theme: "Onboarding",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
    }).success,
  );
  for (const invalid of [
    { observedFrom: "2026-02-30" },
    { observedFrom: "2026-12-15", observedTo: "2026-12-01" },
    { extra: "nope" },
  ]) {
    assert.equal(
      researchCompetitorQuerySchema.safeParse(invalid).success,
      false,
    );
  }
});

test("buildCompetitorComparisonReport separates facts vs interpretation, surfaces explicit missing fields, and isolates unreviewed/unauthorized/historical/stale entries", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const report = buildCompetitorComparisonReport({
    filters: {
      subject: null,
      theme: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 8,
    totalCompetitorRecords: 8,
    totalSqlMatches: 8,
    scanWindowTruncated: false,
    rows: [
      makeCompetitorRow({ id: "c-acme" }),
      makeCompetitorRow({
        id: "c-beta",
        title: "Beta Rival Checklist",
        insight: {
          kind: "COMPETITOR",
          subject: "Beta Rival",
          contentTheme: "Onboarding clarity",
          format: "PDF guide",
          positioning: "Static downloadable brochure.",
          opportunity: "Interactive workspace walkthrough.",
          differentiation: "Embed live role previews in docs.",
          assumptions: "Manual page inspection.",
        },
        sourceUrl: "https://example.org/beta-docs",
        sourceLabel: "Beta Docs",
      }),
      // Accepted comparable record WITHOUT structured insight -> explicitly missing fields
      makeCompetitorRow({
        id: "c-legacy-null",
        title: "Legacy Competitor Record",
        insight: null,
      }),
      // Unauthorized accepted record -> isolated cleanly
      makeCompetitorRow({
        id: "c-unauth",
        authorizedSource: false,
      }),
      // Unreviewed & Rejected -> isolated
      makeCompetitorRow({
        id: "c-unrev",
        reviewStatus: "UNREVIEWED",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      }),
      makeCompetitorRow({
        id: "c-hist",
        temporalScope: "HISTORICAL",
      }),
      makeCompetitorRow({
        id: "c-stale",
        observedAt: new Date("2026-11-01T10:00:00.000Z"),
      }),
    ],
  });

  assert.equal(report.summary.comparableObservationCount, 3);
  assert.equal(report.summary.subjectCount, 3);
  assert.equal(report.summary.comparableRecordsWithMissingFields, 1);
  assert.equal(report.summary.isolatedCount, 4);
  assert.equal(report.isolated.unauthorizedOrIncomplete.length, 1);
  assert.equal(report.isolated.unreviewedOrRejected.length, 1);
  assert.equal(report.isolated.historical.length, 1);
  assert.equal(report.isolated.staleOrExpired.length, 1);

  const onboardingTheme = report.themeMatrix.find(
    (t) => t.themeLabel === "Onboarding clarity",
  );
  assert.ok(onboardingTheme);
  assert.equal(onboardingTheme.subjects.length, 2);

  const legacyCol = report.subjects.find((s) =>
    s.subjectLabel.includes("Missing subject"),
  );
  assert.ok(legacyCol);
  assert.ok(legacyCol.observations[0]!.missingFields.length > 0);
  assert.match(report.interpretationBoundary, /never invented/i);
});
