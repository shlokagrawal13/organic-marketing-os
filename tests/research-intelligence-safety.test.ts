import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_AUDIENCE_COMMUNITY_FILTERS,
  buildAudienceCommunityReport,
} from "../packages/core/research-audience-community";
import {
  EMPTY_COMPETITOR_FILTERS,
  buildCompetitorComparisonReport,
} from "../packages/core/research-competitors";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  EMPTY_SEARCH_PLANNER_FILTERS,
  buildSearchPlannerReport,
} from "../packages/core/research-search-planner";
import {
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  getResearchIntelligenceErrorMessage,
  isAccessLossStatus,
  parseAndValidateAudienceCommunity,
  parseAndValidateCompetitorComparison,
  parseAndValidateSearchPlanner,
} from "../apps/web/app/research-intelligence-safety-helpers";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "99999999-9999-4999-8999-999999999999";
const NOW = new Date("2026-12-24T12:00:00.000Z");

function makeRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  return {
    organizationId: ORG_A,
    revision: 2,
    title: "Verified Record",
    category: "COMPETITOR",
    temporalScope: "CURRENT",
    summary: "Observed pattern by @private_user qa@private.org.",
    insight: {
      kind: "COMPETITOR",
      subject: "Rival Alpha",
      contentTheme: "Pricing clarity",
      format: "Table",
      positioning: "Flat pricing.",
      opportunity: "Highlight usage guardrails.",
      differentiation: "Explain revision audit trail.",
      assumptions: "Manual observation only.",
    },
    sourceUrl: "https://example.org/profile/@handle_one?token=secret&topic=ok",
    sourceLabel: "Source (@mod_one)",
    observedAt: new Date("2026-12-22T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: NOW,
    updatedAt: NOW,
    reviewStatus: "ACCEPTED",
    reviewedAt: NOW,
    reviewedBy: "22222222-2222-4222-8222-222222222222",
    reviewNote: "Verified.",
    ...overrides,
  };
}

test("helpers classify access loss statuses, extract workspace ID, and format fixed safe errors/filters", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_A}`), ORG_A);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/a/b"), null);
  assert.equal(isAccessLossStatus(401), true);
  assert.equal(isAccessLossStatus(403), true);
  assert.equal(isAccessLossStatus(404), true);
  assert.equal(isAccessLossStatus(500), false);
  assert.equal(
    getResearchIntelligenceErrorMessage("competitors", 403).includes(
      "do not have access",
    ),
    true,
  );
  assert.equal(
    getResearchIntelligenceErrorMessage("search_planner", 404).includes(
      "no longer available",
    ),
    true,
  );
  assert.equal(
    getResearchIntelligenceErrorMessage("audience_community", 503).includes(
      "Could not load audience & community Q&A",
    ),
    true,
  );
  assert.equal(formatAppliedFiltersSummary({}), "None (all workspace records)");
  assert.equal(
    formatAppliedFiltersSummary({ subject: "Rival", market: "UK" }),
    "Subject: Rival · Market: UK",
  );
});

test("parseAndValidateCompetitorComparison validates org, filters, invariants, scrubs PII/URLs, and rejects unsafe or duplicate payloads", () => {
  const raw = buildCompetitorComparisonReport({
    filters: {
      subject: null,
      theme: null,
      market: "US",
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now: NOW,
    totalWorkspaceRecords: 2,
    totalCompetitorRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [
      makeRow({ id: "c1" }),
      makeRow({ id: "c2", reviewStatus: "UNREVIEWED" }),
    ],
  });
  const filters = { ...EMPTY_COMPETITOR_FILTERS, market: "US" };
  const valid = { organizationId: ORG_A, ...raw };

  assert.doesNotMatch(
    JSON.stringify(raw),
    /@private_user|qa@private\.org|@handle_one|@mod_one|token=secret|@user_q|@query_owner/i,
  );
  // Simulate an older server so the browser redaction is tested independently.
  const legacy = structuredClone(valid);
  Object.assign(legacy.subjects[0]!.observations[0]!.facts, {
    summary: "@private_user qa@private.org",
    sourceUrl: "https://example.org/profile/@handle_one?token=secret&topic=ok",
    sourceKey: "url:https://example.org/profile/@handle_one?token=secret",
    sourceLabel: "@mod_one",
  });
  const parsed = parseAndValidateCompetitorComparison(legacy, ORG_A, filters);
  assert.equal(parsed.organizationId, ORG_A);
  assert.equal(parsed.subjects[0]!.observations.length, 1);
  const serialized = JSON.stringify(parsed);
  assert.equal(serialized.includes("@private_user"), false);
  assert.equal(serialized.includes("qa@private.org"), false);
  assert.equal(serialized.includes("@handle_one"), false);
  assert.equal(serialized.includes("@mod_one"), false);
  assert.equal(serialized.includes("token=secret"), false);
  assert.equal(
    parsed.subjects[0]!.observations[0]!.facts.sourceUrl,
    "https://example.org/profile/redacted-handle?topic=ok",
  );

  // Wrong org, changed filter, broken summary sum, duplicate isolated ID, unsafe URL
  assert.throws(() =>
    parseAndValidateCompetitorComparison(valid, ORG_B, filters),
  );
  assert.throws(() =>
    parseAndValidateCompetitorComparison(
      { ...valid, filters: { ...valid.filters, market: "UK" } },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateCompetitorComparison(
      {
        ...valid,
        summary: { ...valid.summary, comparableObservationCount: 2 },
      },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateCompetitorComparison(
      {
        ...valid,
        isolated: {
          ...valid.isolated,
          unreviewedOrRejected: [
            { ...valid.isolated.unreviewedOrRejected[0]!, id: "c1" },
          ],
        },
      },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateCompetitorComparison(
      {
        ...valid,
        subjects: [
          {
            ...valid.subjects[0]!,
            observations: [
              {
                ...valid.subjects[0]!.observations[0]!,
                facts: {
                  ...valid.subjects[0]!.observations[0]!.facts,
                  sourceUrl: "javascript:alert(1)",
                },
              },
            ],
          },
        ],
      },
      ORG_A,
      filters,
    ),
  );
});

test("parseAndValidateSearchPlanner validates org, filters, intents, viewerUserId, scrubs URLs/PII, and rejects unsafe or inconsistent payloads", () => {
  const raw = buildSearchPlannerReport({
    filters: {
      intent: null,
      query: null,
      market: "US",
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now: NOW,
    totalWorkspaceRecords: 2,
    totalSearchRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    viewerUserId: "viewer-1",
    rows: [
      makeRow({
        id: "s1",
        category: "SEARCH",
        insight: {
          kind: "SEARCH",
          query: "audit checklist @query_owner",
          intent: "INFORMATIONAL",
          keywords: ["audit"],
          questions: ["How to verify @user_q?"],
          answerAngle: "Explain checks cleanly.",
          assumptions: "Manual note.",
        },
      }),
      makeRow({
        id: "s2",
        category: "SEARCH",
        insight: null,
      }),
    ],
  });
  const filters = { ...EMPTY_SEARCH_PLANNER_FILTERS, market: "US" };
  const valid = { organizationId: ORG_A, ...raw };

  assert.doesNotMatch(
    JSON.stringify(raw),
    /@private_user|qa@private\.org|@handle_one|@mod_one|token=secret|@user_q|@query_owner/i,
  );
  const legacy = structuredClone(valid);
  legacy.queryGroups[0]!.groupKey =
    "INFORMATIONAL::audit checklist @query_owner";
  legacy.queryGroups[0]!.questions = ["How to verify @user_q?"];
  legacy.queryGroups[0]!.evidenceItems[0]!.sourceUrl =
    "https://example.org/checklist?token=secret";
  const parsed = parseAndValidateSearchPlanner(legacy, ORG_A, filters);
  assert.doesNotMatch(JSON.stringify(parsed), /@query_owner/);
  assert.equal(parsed.organizationId, ORG_A);
  assert.equal(parsed.viewerUserId, "viewer-1");
  assert.equal(parsed.queryGroups.length, 1);
  assert.equal(parsed.unstructuredAccepted.length, 1);
  assert.equal(JSON.stringify(parsed).includes("@user_q"), false);
  assert.equal(JSON.stringify(parsed).includes("token=secret"), false);

  assert.throws(() => parseAndValidateSearchPlanner(valid, ORG_B, filters));
  assert.throws(() =>
    parseAndValidateSearchPlanner(
      { ...valid, filters: { ...valid.filters, intent: "COMMERCIAL" } },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateSearchPlanner(
      {
        ...valid,
        faqOpportunities: [
          {
            ...valid.faqOpportunities[0]!,
            sourceUrl: "http://bad.example.org",
          },
        ],
      },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateSearchPlanner(
      {
        ...valid,
        summary: { ...valid.summary, faqOpportunityCount: 9 },
      },
      ORG_A,
      filters,
    ),
  );
});

test("parseAndValidateAudienceCommunity enforces org, filters, uniquePeopleCount null invariant, category filtering, and safe links", () => {
  const raw = buildAudienceCommunityReport({
    filters: {
      category: "COMMUNITY",
      signal: null,
      topic: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now: NOW,
    totalWorkspaceRecords: 1,
    totalCategoryRecords: 1,
    totalSqlMatches: 1,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [
      makeRow({
        id: "a1",
        category: "COMMUNITY",
        insight: {
          kind: "COMMUNITY",
          channelContext: "Forum",
          signal: "QUESTION",
          topic: "Exports",
          observation: "How do exports scrub PII?",
          proposedResponse: "Use redaction helpers.",
          assumptions: "Forum notes.",
        },
      }),
    ],
  });
  const filters = {
    ...EMPTY_AUDIENCE_COMMUNITY_FILTERS,
    category: "COMMUNITY" as const,
  };
  const valid = { organizationId: ORG_A, ...raw };

  const parsed = parseAndValidateAudienceCommunity(valid, ORG_A, filters);
  assert.equal(parsed.organizationId, ORG_A);
  assert.equal(parsed.summary.uniquePeopleCount, null);
  assert.equal(parsed.summary.peopleCountStatus, "NOT_MEASURED");

  assert.throws(() => parseAndValidateAudienceCommunity(valid, ORG_B, filters));
  assert.throws(() =>
    parseAndValidateAudienceCommunity(
      {
        ...valid,
        summary: { ...valid.summary, uniquePeopleCount: 3 },
      },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateAudienceCommunity(
      {
        ...valid,
        summary: { ...valid.summary, peopleCountStatus: "ESTIMATED" },
      },
      ORG_A,
      filters,
    ),
  );
  assert.throws(() =>
    parseAndValidateAudienceCommunity(
      {
        ...valid,
        recurringQuestions: [
          {
            ...valid.recurringQuestions[0]!,
            evidenceRefs: [
              {
                ...valid.recurringQuestions[0]!.evidenceRefs[0]!,
                sourceUrl: "https://user:pass@example.org/p",
              },
            ],
          },
        ],
      },
      ORG_A,
      filters,
    ),
  );
});
