import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_RESEARCH_EXPLORER_TAKE,
  EMPTY_RESEARCH_EXPLORER_FILTERS,
  MAX_RESEARCH_EXPLORER_TAKE,
  buildExplorerScopeKey,
  buildResearchExplorerQueryString,
  evaluateResearchRecordView,
  hasActiveExplorerFilters,
  isValidCalendarDateString,
  researchExplorerQuerySchema,
  validateExplorerDateRange,
} from "../packages/core/research-explorer";

describe("RESEARCH-01K Research Explorer Contracts", () => {
  test("validates strict explorer query parameters and calendar dates", () => {
    const defaults = researchExplorerQuerySchema.parse({});
    assert.equal(defaults.take, DEFAULT_RESEARCH_EXPLORER_TAKE);
    assert.equal(defaults.category, undefined);
    assert.equal(defaults.cursor, undefined);

    const blankInputs = researchExplorerQuerySchema.parse({
      category: "",
      reviewStatus: "",
      freshness: "",
      market: "   ",
      language: "",
      observedFrom: "",
      observedTo: "",
      cursor: "",
      take: String(MAX_RESEARCH_EXPLORER_TAKE),
    });
    assert.equal(blankInputs.take, MAX_RESEARCH_EXPLORER_TAKE);
    assert.equal(blankInputs.category, undefined);
    assert.equal(blankInputs.market, undefined);

    const valid = researchExplorerQuerySchema.parse({
      category: "INDUSTRY",
      reviewStatus: "ACCEPTED",
      freshness: "CURRENT",
      market: "India",
      language: "Hindi",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
      cursor: "11111111-1111-4111-8111-111111111111",
      take: "20",
    });
    assert.equal(valid.observedFrom, "2026-12-01");
    assert.equal(valid.observedTo, "2026-12-16");
    assert.equal(valid.take, 20);

    assert.equal(isValidCalendarDateString("2024-02-29"), true);
    assert.equal(isValidCalendarDateString("2026-02-29"), false);
    assert.equal(isValidCalendarDateString("0000-01-01"), false);

    for (const invalid of [
      { take: "0" },
      { take: String(MAX_RESEARCH_EXPLORER_TAKE + 1) },
      { cursor: "not-a-uuid" },
      { category: "UNKNOWN" },
      { reviewStatus: "APPROVED" },
      { freshness: "EXPIRED" },
      { observedFrom: "2026-02-30" },
      { observedFrom: "2026-12-15", observedTo: "2026-12-01" },
      { organizationId: "11111111-1111-4111-8111-111111111111" },
    ]) {
      assert.throws(
        () => researchExplorerQuerySchema.parse(invalid),
        `Expected invalid query failure for ${JSON.stringify(invalid)}`,
      );
    }
  });

  test("builds explorer query strings, scope keys, and client date validations", () => {
    assert.equal(
      validateExplorerDateRange("2026-12-10", "2026-12-05"),
      "Observed from date must be on or before the end date.",
    );
    assert.equal(validateExplorerDateRange("2026-12-05", "2026-12-10"), "");

    assert.equal(
      hasActiveExplorerFilters(EMPTY_RESEARCH_EXPLORER_FILTERS),
      false,
    );
    assert.equal(
      hasActiveExplorerFilters({
        ...EMPTY_RESEARCH_EXPLORER_FILTERS,
        market: " India ",
      }),
      true,
    );

    const qs = buildResearchExplorerQueryString(
      {
        category: "SEARCH",
        reviewStatus: "ACCEPTED",
        freshness: "CURRENT",
        market: " India ",
        language: " English ",
        observedFrom: "2026-12-01",
        observedTo: "2026-12-15",
      },
      { cursor: "22222222-2222-4222-8222-222222222222", take: 25 },
    );
    assert.match(qs, /category=SEARCH/);
    assert.match(qs, /reviewStatus=ACCEPTED/);
    assert.match(qs, /freshness=CURRENT/);
    assert.match(qs, /market=India/);
    assert.match(qs, /language=English/);
    assert.match(qs, /observedFrom=2026-12-01/);
    assert.match(qs, /observedTo=2026-12-15/);
    assert.match(qs, /cursor=22222222-2222-4222-8222-222222222222/);
    assert.match(qs, /take=25/);

    assert.notEqual(
      buildExplorerScopeKey("/workspaces/a", EMPTY_RESEARCH_EXPLORER_FILTERS),
      buildExplorerScopeKey("/workspaces/b", EMPTY_RESEARCH_EXPLORER_FILTERS),
    );
  });

  test("evaluateResearchRecordView projects runtime freshness, seasonal expiry, and corrupt insights fail-closed", () => {
    const now = new Date("2026-12-16T12:00:00.000Z");
    const baseRow = {
      id: "11111111-1111-4111-8111-111111111111",
      organizationId: "22222222-2222-4222-8222-222222222222",
      revision: 2,
      title: "Trend item",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Observed trend summary",
      insight: null,
      sourceUrl: "https://example.org/trend",
      sourceLabel: "Example Report",
      observedAt: new Date("2026-12-10T12:00:00.000Z"),
      market: "India",
      language: "English",
      authorizedSource: true,
      provenance: "MANUAL",
      collectedAt: new Date("2026-12-10T12:05:00.000Z"),
      updatedAt: new Date("2026-12-10T12:10:00.000Z"),
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: new Date("2026-12-10T12:10:00.000Z"),
      reviewedBy: "33333333-3333-4333-8333-333333333333",
      reviewNote: "Reviewed",
    };

    const currentView = evaluateResearchRecordView(baseRow, now);
    assert.equal(currentView.freshness, "CURRENT");
    assert.equal(currentView.eligibleForStrategy, true);
    assert.equal(currentView.insightIssue, null);

    const corruptInsight = evaluateResearchRecordView(
      { ...baseRow, insight: { kind: "INDUSTRY", unexpected: 123 } },
      now,
    );
    assert.equal(corruptInsight.eligibleForStrategy, false);
    assert.ok(corruptInsight.insightIssue);
    assert.deepEqual(corruptInsight.insight, {
      kind: "INDUSTRY",
      unexpected: 123,
    });

    const elapsedSeasonal = evaluateResearchRecordView(
      {
        ...baseRow,
        category: "SEASONAL",
        insight: {
          kind: "SEASONAL",
          eventName: "Ended Festival",
          eventType: "FESTIVAL",
          dateStatus: "DECLARED",
          startDate: "2026-12-01",
          endDate: "2026-12-10",
          timeZone: "UTC",
          culturalContext: "Context",
          businessRelevance: "Relevance",
          proposedOpportunity: "Opportunity",
          assumptions: "Assumptions",
        },
      },
      now,
    );
    assert.equal(elapsedSeasonal.freshness, "STALE");
    assert.equal(elapsedSeasonal.eligibleForStrategy, false);
  });
});
