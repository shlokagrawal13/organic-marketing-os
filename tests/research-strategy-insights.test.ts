import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildStrategyInsightsReport,
  researchStrategyInsightsQuerySchema,
} from "../packages/core/research-strategy-insights";

function makeInsightRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Baseline insight",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Structured insight summary.",
    insight: {
      kind: "INDUSTRY",
      topic: "Answer box citations",
      observedPattern: "Structured source links improve retention",
      businessRelevance: "Higher trust",
      proposedOpportunity: "Standardize source footers on articles.",
      counterSignals: ["Takes longer to author per post"],
      assumptions: "Manual editorial observation.",
    },
    sourceUrl: "https://one.example.org/report",
    sourceLabel: "Source One",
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

test("researchStrategyInsightsQuerySchema validates strict params and calendar dates", () => {
  assert.ok(researchStrategyInsightsQuerySchema.safeParse({}).success);
  assert.equal(
    researchStrategyInsightsQuerySchema.safeParse({ extra: "1" }).success,
    false,
  );
  assert.equal(
    researchStrategyInsightsQuerySchema.safeParse({
      observedFrom: "2026-12-20",
      observedTo: "2026-12-01",
    }).success,
    false,
  );
});

test("buildStrategyInsightsReport synthesizes 6-category readiness, market coverage, paired counter-signals, objections, and scrubs PII", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const rows: EvaluableResearchRow[] = [
    makeInsightRow({
      id: "ind-1",
      title: "Corroborated Industry Signal by @analyst",
      sourceUrl: "https://a.example.org/post/@demo_user?token=secret",
      sourceLabel: "Pub A (qa@private.org)",
    }),
    makeInsightRow({
      id: "ind-2",
      sourceUrl: "https://b.example.org/study",
      sourceLabel: "Pub B",
    }),
    makeInsightRow({
      id: "comm-obj",
      category: "COMMUNITY",
      market: "UK",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Community forum",
        signal: "OBJECTION",
        topic: "Verification latency",
        observation: "Why does manual review add one day?",
        proposedResponse: "Publish turnaround SLA expectation cleanly.",
        assumptions: "Two thread summaries.",
      },
      sourceUrl: "https://forum.example.org/thread",
      sourceLabel: "User Forum",
    }),
    makeInsightRow({
      id: "unrev-search",
      category: "SEARCH",
      reviewStatus: "UNREVIEWED",
    }),
  ];

  const report = buildStrategyInsightsReport({
    filters: {
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 4,
    totalSqlMatches: 4,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows,
  });

  assert.equal(report.readOnly, true);
  assert.equal(report.summary.activeEligibleRecords, 3);
  assert.equal(report.summary.coveredCategoriesCount, 2);
  assert.equal(report.summary.corroboratedCategoriesCount, 1);
  assert.equal(report.summary.missingCategoriesCount, 4);

  const indRow = report.categoryComparison.find(
    (c) => c.category === "INDUSTRY",
  )!;
  assert.equal(indRow.readiness, "READY_CORROBORATED");
  assert.equal(indRow.distinctManualSources, 2);

  const searchRow = report.categoryComparison.find(
    (c) => c.category === "SEARCH",
  )!;
  assert.equal(searchRow.readiness, "GAP_NO_ACTIVE_EVIDENCE");
  assert.equal(searchRow.excludedOrUnreviewedCount, 1);

  assert.equal(report.marketComparison.length, 2);
  assert.ok(
    report.gapsAndObjections.some((g) => g.includes("Audience objection")),
  );
  assert.ok(report.gapsAndObjections.some((g) => g.includes("SEARCH")));

  const topInsight = report.actionableInsights[0]!;
  assert.equal(topInsight.priority, "HIGH");
  assert.ok(
    topInsight.counterSignalsAndAssumptions.some((c) =>
      c.includes("Takes longer to author per post"),
    ),
  );

  const raw = JSON.stringify(report);
  assert.equal(raw.includes("@analyst"), false);
  assert.equal(raw.includes("@demo_user"), false);
  assert.equal(raw.includes("token=secret"), false);
  assert.equal(raw.includes("qa@private.org"), false);
  assert.equal(raw.includes("22222222-2222-4222-8222-222222222222"), false);
});
