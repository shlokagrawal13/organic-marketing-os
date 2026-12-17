import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  assessResearchQualityRows,
  researchQualityQuerySchema,
} from "../packages/core/research-quality";

function makeQualityRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Search shift observation",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Structured observation backed by explicit manual citation.",
    insight: {
      kind: "INDUSTRY",
      topic: "AI search attribution",
      observedPattern: "Zero-click SERP answer boxes shift traffic",
      businessRelevance: "Direct impact on organic attribution",
      proposedOpportunity: "Track cited brand mentions in answers.",
      counterSignals: ["Direct brand queries still convert steadily"],
      assumptions: "Manual review across two quarterly reports.",
    },
    sourceUrl: "https://reports.example.org/ai-search-q4",
    sourceLabel: "Search Benchmark Q4",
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
    reviewNote: "Verified publication.",
    ...overrides,
  };
}

test("researchQualityQuerySchema enforces strict enums, Gregorian calendar dates, and no unknown params", () => {
  assert.ok(researchQualityQuerySchema.safeParse({}).success);
  assert.ok(
    researchQualityQuerySchema.safeParse({
      category: "INDUSTRY",
      confidenceTier: "HIGH",
      market: "US",
      language: "English",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
    }).success,
  );
  for (const invalid of [
    { category: "UNKNOWN" },
    { confidenceTier: "GOLD" },
    { observedFrom: "2026-02-30" },
    { observedFrom: "2026-12-15", observedTo: "2026-12-01" },
    { extra: "forbidden" },
  ]) {
    assert.equal(researchQualityQuerySchema.safeParse(invalid).success, false);
  }
});

test("assessResearchQualityRows separates HIGH corroborated evidence from single-source, stale, and missing-provenance rows while scrubbing PII", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const rows: EvaluableResearchRow[] = [
    // Corroborated pair on topic "AI search attribution" from 2 distinct sources -> HIGH
    makeQualityRow({
      id: "high-1",
      revision: 2,
      title: "Q4 Report by @analyst_one (lead@private.org)",
      sourceUrl: "https://one.example.org/post/@demo_user?token=secret",
      sourceLabel: "Source One",
    }),
    makeQualityRow({
      id: "high-2",
      sourceUrl: "https://two.example.org/report?utm_source=test",
      sourceLabel: "Source Two",
      temporalScope: "EMERGING",
    }),
    // Single-source only -> capped at MEDIUM despite valid recent fields
    makeQualityRow({
      id: "medium-single",
      insight: {
        kind: "INDUSTRY",
        topic: "Unique isolated topic",
        observedPattern: "Single creator case study",
        businessRelevance: "Early signal only",
        proposedOpportunity: "Monitor before scaling.",
        counterSignals: ["Small sample size"],
        assumptions: "Single manual source only.",
      },
      sourceUrl: "https://three.example.org/note",
      sourceLabel: "Source Three",
    }),
    // Duplicate source on same topic does NOT qualify as multi-source corroboration
    makeQualityRow({
      id: "medium-dup-src-1",
      category: "AUDIENCE",
      insight: {
        kind: "AUDIENCE",
        segment: "Enterprise Buyers",
        observedNeed: "Procurement documentation",
        interests: ["SOC2"],
        questions: ["Lead time?"],
        painPoints: ["Long legal cycles"],
        proposedResponse: "Publish trust hub.",
        assumptions: "Interview notes.",
      },
      sourceUrl: "https://same.example.org/post",
      sourceLabel: "Same Blog",
    }),
    makeQualityRow({
      id: "medium-dup-src-2",
      category: "AUDIENCE",
      insight: {
        kind: "AUDIENCE",
        segment: "Enterprise Buyers",
        observedNeed: "Procurement documentation",
        interests: ["SOC2"],
        questions: ["Audit log?"],
        painPoints: ["Manual forms"],
        proposedResponse: "Share template.",
        assumptions: "Interview notes.",
      },
      sourceUrl: "https://same.example.org/post",
      sourceLabel: "Same Blog",
    }),
    // Stale (>30 days) -> LOW
    makeQualityRow({
      id: "low-stale",
      observedAt: new Date("2026-10-01T00:00:00.000Z"),
      sourceUrl: "https://stale.example.org/old",
      sourceLabel: "Old Study",
    }),
    // Missing provenance / unauthorized -> INSUFFICIENT
    makeQualityRow({
      id: "insuff-1",
      authorizedSource: false,
      sourceUrl: "",
      sourceLabel: "",
      observedAt: null,
    }),
  ];

  const report = assessResearchQualityRows({
    filters: {
      category: null,
      confidenceTier: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 9,
    totalSqlMatches: 9,
    scanLimit: 7,
    scanWindowTruncated: true,
    rows,
  });

  assert.equal(report.readOnly, true);
  assert.equal(report.summary.totalEvaluated, 7);
  assert.equal(report.summary.highConfidenceCount, 2);
  assert.equal(report.summary.mediumConfidenceCount, 3);
  assert.equal(report.summary.lowConfidenceCount, 1);
  assert.equal(report.summary.insufficientConfidenceCount, 1);
  assert.equal(report.summary.multiSourceCorroboratedTopicsCount, 1);
  assert.equal(report.coverage.scanWindowTruncated, true);

  const high1 = report.items.find((i) => i.id === "high-1")!;
  assert.equal(high1.confidenceTier, "HIGH");
  assert.equal(high1.qualityScore, 100);
  assert.equal(high1.distinctCorroboratingSources, 2);
  assert.equal(high1.title.includes("@analyst_one"), false);
  assert.equal(high1.title.includes("lead@private.org"), false);
  assert.equal(high1.sourceUrl?.includes("@demo_user"), false);
  assert.equal(high1.sourceUrl?.includes("token=secret"), false);
  assert.equal("reviewedBy" in high1, false);

  const high2 = report.items.find((i) => i.id === "high-2")!;
  assert.ok(
    high2.warnings.some((w) => w.includes("EMERGING scope")),
    "EMERGING scope must carry caution warning",
  );

  const mediumDup = report.items.find((i) => i.id === "medium-dup-src-1")!;
  assert.equal(mediumDup.distinctCorroboratingSources, 1);
  assert.equal(mediumDup.confidenceTier, "MEDIUM");

  const lowStale = report.items.find((i) => i.id === "low-stale")!;
  assert.equal(lowStale.confidenceTier, "LOW");
  assert.equal(lowStale.eligibleForStrategy, false);

  const insuff = report.items.find((i) => i.id === "insuff-1")!;
  assert.equal(insuff.confidenceTier, "INSUFFICIENT");
  assert.ok(insuff.missingCriteria.length >= 3);

  // Check confidenceTier filtering preserves summary totals while filtering items
  const onlyHigh = assessResearchQualityRows({
    filters: {
      category: null,
      confidenceTier: "HIGH",
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 7,
    totalSqlMatches: 7,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows,
  });
  assert.equal(onlyHigh.items.length, 2);
  assert.ok(onlyHigh.items.every((item) => item.confidenceTier === "HIGH"));
});

test("corroboration preserves full multilingual topics across distinct sources", () => {
  const pair = (left: string, right: string, incomplete = false) => {
    const rows = [left, right].map((topic, index) => {
      const row = makeQualityRow({
        id: String(index),
        sourceLabel: incomplete && index === 1 ? null : "Report",
        sourceUrl: "https://source" + index + ".example.org/report",
      });
      return { ...row, insight: { ...(row.insight as object), topic } };
    });
    return assessResearchQualityRows({
      filters: {
        category: null,
        confidenceTier: null,
        market: null,
        language: null,
        observedFrom: null,
        observedTo: null,
      },
      now: new Date("2026-12-16T12:00:00.000Z"),
      totalWorkspaceRecords: 2,
      totalSqlMatches: 2,
      scanLimit: 100,
      scanWindowTruncated: false,
      rows,
    });
  };
  const market = "\u092c\u093e\u091c\u093e\u0930";
  const education = "\u0936\u093f\u0915\u094d\u0937\u093e";
  const incomplete = pair(market, market, true);
  assert.equal(incomplete.summary.multiSourceCorroboratedTopicsCount, 0);
  assert.equal(incomplete.summary.highConfidenceCount, 0);
  const prefix = "x".repeat(70);
  for (const [left, right] of [
    ["AI " + market, "AI " + education],
    [prefix + " alpha", prefix + " beta"],
    ["C++ adoption", "C# adoption"],
  ]) {
    const report = pair(left, right);
    assert.equal(report.summary.highConfidenceCount, 0);
    assert.equal(report.summary.multiSourceCorroboratedTopicsCount, 0);
    assert.equal(report.items.length, 2);
    for (const item of report.items)
      assert.equal(item.distinctCorroboratingSources, 1);
  }
  for (const [left, right] of [
    [market, market],
    ["CAF\u00c9 trends", "cafe\u0301   trends"],
  ]) {
    const report = pair(left, right);
    assert.equal(report.summary.highConfidenceCount, 2);
    assert.equal(report.summary.multiSourceCorroboratedTopicsCount, 1);
  }
});
