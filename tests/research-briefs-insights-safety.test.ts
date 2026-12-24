import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_BRIEF_CANDIDATE_FILTERS,
  buildAssembledContentBrief,
  buildBriefCandidatesResponse,
} from "../packages/core/research-brief";
import { createInitialBriefDraftState } from "../packages/core/research-brief-storage";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  EMPTY_STRATEGY_INSIGHTS_FILTERS,
  buildStrategyInsightsReport,
} from "../packages/core/research-strategy-insights";
import {
  briefDraftFingerprint,
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  getBriefInsightsErrorMessage,
  isAccessLossStatus,
  parseAndValidateAssembledBrief,
  parseAndValidateBriefCandidates,
  parseAndValidateStrategyInsights,
} from "../apps/web/app/research-briefs-insights-helpers";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "99999999-9999-4999-8999-999999999999";
const REC_1 = "22222222-2222-4222-8222-222222222222";
const REC_2 = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-24T12:00:00.000Z");

function makeRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  return {
    organizationId: ORG_A,
    revision: 2,
    title: "Verified Brief & Insight Source",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Buyers validate primary citations before sharing.",
    insight: {
      kind: "INDUSTRY",
      topic: "Citation trust",
      observedPattern: "Readers inspect primary links first",
      businessRelevance: "Higher trust",
      proposedOpportunity: "Add verified revision footers.",
      counterSignals: ["Short clips need concise attribution"],
      assumptions: "Qualitative pattern.",
    },
    sourceUrl: "https://one.example.org/research-guide",
    sourceLabel: "Primary Guide",
    observedAt: new Date("2026-12-22T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: NOW,
    updatedAt: NOW,
    reviewStatus: "ACCEPTED",
    reviewedAt: NOW,
    reviewedBy: "44444444-4444-4444-8444-444444444444",
    reviewNote: "Verified.",
    ...overrides,
  };
}

test("error messages, access loss statuses, workspace extraction, applied filter summary, and draft fingerprint", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_A}`), ORG_A);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/bad/path"), null);
  assert.equal(isAccessLossStatus(401), true);
  assert.equal(isAccessLossStatus(403), true);
  assert.equal(isAccessLossStatus(404), true);
  assert.equal(isAccessLossStatus(400), false);
  assert.equal(isAccessLossStatus(500), false);

  assert.equal(
    getBriefInsightsErrorMessage("brief_assemble", 400).includes(
      "no longer eligible",
    ),
    true,
  );
  assert.equal(
    getBriefInsightsErrorMessage("brief_assemble", 500).includes(
      "Could not assemble",
    ),
    true,
  );
  assert.equal(
    getBriefInsightsErrorMessage("brief_candidates", 403).includes(
      "do not have access",
    ),
    true,
  );
  assert.equal(
    getBriefInsightsErrorMessage("strategy_insights", 404).includes(
      "no longer available",
    ),
    true,
  );

  assert.equal(formatAppliedFiltersSummary({}), "None (all workspace records)");
  assert.equal(
    formatAppliedFiltersSummary({
      category: "INDUSTRY",
      market: "UK",
      q: "trust",
      observedFrom: "2026-12-01",
    }),
    "Category: INDUSTRY · Keyword: trust · Market: UK · Observed: 2026-12-01 to any",
  );

  const d1 = {
    ...createInitialBriefDraftState(),
    topic: " Alpha ",
    selectedSourceIds: [REC_1],
  };
  const d2 = {
    ...createInitialBriefDraftState(),
    topic: "Alpha",
    selectedSourceIds: [REC_1],
  };
  const d3 = {
    ...createInitialBriefDraftState(),
    topic: "Beta",
    selectedSourceIds: [REC_1],
  };
  assert.equal(briefDraftFingerprint(d1), briefDraftFingerprint(d2));
  assert.notEqual(briefDraftFingerprint(d1), briefDraftFingerprint(d3));
});

test("parseAndValidateBriefCandidates accepts valid response and rejects wrong org, filter mismatch, duplicates, unsafe URLs, and bad coverage", () => {
  const base = buildBriefCandidatesResponse({
    viewerUserId: "user-1",
    filters: {
      category: null,
      market: "US",
      language: null,
      observedFrom: null,
      observedTo: null,
      q: null,
    },
    now: NOW,
    totalWorkspaceRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [
      makeRow({ id: REC_1 }),
      makeRow({ id: REC_2, reviewStatus: "UNREVIEWED" }),
    ],
  });
  const filters = { ...EMPTY_BRIEF_CANDIDATE_FILTERS, market: "US" };
  const valid = { organizationId: ORG_A, ...base };

  const parsed = parseAndValidateBriefCandidates(valid, ORG_A, filters);
  assert.equal(parsed.organizationId, ORG_A);
  assert.equal(parsed.eligibleCandidates.length, 1);
  assert.equal(parsed.excludedRecords.length, 1);

  // Wrong org
  assert.throws(() => parseAndValidateBriefCandidates(valid, ORG_B, filters));
  // Changed filter
  assert.throws(() =>
    parseAndValidateBriefCandidates(
      { ...valid, filters: { ...valid.filters, market: "UK" } },
      ORG_A,
      filters,
    ),
  );
  // Duplicate ID across eligible and excluded
  assert.throws(() =>
    parseAndValidateBriefCandidates(
      {
        ...valid,
        excludedRecords: [{ ...valid.excludedRecords[0]!, id: REC_1 }],
      },
      ORG_A,
      filters,
    ),
  );
  // Unsafe URL in eligible candidate
  assert.throws(() =>
    parseAndValidateBriefCandidates(
      {
        ...valid,
        eligibleCandidates: [
          {
            ...valid.eligibleCandidates[0]!,
            sourceUrl: "javascript:alert(1)",
          },
        ],
      },
      ORG_A,
      filters,
    ),
  );
  // Credentialed URL
  assert.throws(() =>
    parseAndValidateBriefCandidates(
      {
        ...valid,
        eligibleCandidates: [
          {
            ...valid.eligibleCandidates[0]!,
            sourceUrl: "https://user:pass@example.org/report",
          },
        ],
      },
      ORG_A,
      filters,
    ),
  );
  // Query parameter token scrubbed safely
  const withToken = parseAndValidateBriefCandidates(
    {
      ...valid,
      eligibleCandidates: [
        {
          ...valid.eligibleCandidates[0]!,
          sourceUrl: "https://one.example.org/guide?token=secret123",
        },
      ],
    },
    ORG_A,
    filters,
  );
  assert.equal(
    withToken.eligibleCandidates[0]!.sourceUrl?.includes("secret123"),
    false,
  );
  // Truncated mismatch
  assert.throws(() =>
    parseAndValidateBriefCandidates(
      {
        ...valid,
        coverage: { ...valid.coverage, scanWindowTruncated: true },
      },
      ORG_A,
      filters,
    ),
  );
});

test("parseAndValidateAssembledBrief validates org, format, source set, expected revisions, talking points, and missing categories", () => {
  const row = makeRow({ id: REC_1, revision: 3 });
  const assembled = buildAssembledContentBrief({
    input: {
      topic: "Trust Brief",
      format: "NEWSLETTER",
      targetAudience: "Editors",
      goal: "Standardize citations",
      market: "US",
      language: "English",
      keyAngle: "Cite verified versions",
      callToAction: "Audit citations",
      selectedSourceIds: [REC_1],
      expectedRevisions: { [REC_1]: 3 },
    },
    selectedRows: [row],
    now: NOW,
  });
  const payload = { organizationId: ORG_A, ...assembled };
  const submitted = {
    topic: "Trust Brief",
    format: "NEWSLETTER" as const,
    targetAudience: "Editors",
    goal: "Standardize citations",
    market: "US",
    language: "English",
    keyAngle: "Cite verified versions",
    callToAction: "Audit citations",

    selectedSourceIds: [REC_1],
    expectedRevisions: { [REC_1]: 3 },
  };

  const parsed = parseAndValidateAssembledBrief(payload, ORG_A, submitted);
  assert.equal(parsed.organizationId, ORG_A);
  assert.equal(parsed.citations[0]!.revision, 3);
  assert.equal(parsed.markdown, assembled.markdown);
  assert.equal(
    parseAndValidateAssembledBrief(
      { ...payload, markdown: "Unrelated private text" },
      ORG_A,
      submitted,
    ).markdown,
    assembled.markdown,
  );
  for (const key of [
    "topic",
    "goal",
    "callToAction",
    "market",
    "language",
    "keyAngle",
    "targetAudience",
  ]) {
    assert.throws(() =>
      parseAndValidateAssembledBrief(
        { ...payload, [key]: "Other draft" },
        ORG_A,
        submitted,
      ),
    );
  }

  // Wrong org
  assert.throws(() =>
    parseAndValidateAssembledBrief(payload, ORG_B, submitted),
  );
  // Wrong format
  assert.throws(() =>
    parseAndValidateAssembledBrief(payload, ORG_A, {
      ...submitted,
      format: "ARTICLE",
    }),
  );
  // Drifted revision
  assert.throws(() =>
    parseAndValidateAssembledBrief(payload, ORG_A, {
      ...submitted,
      expectedRevisions: { [REC_1]: 2 },
    }),
  );
  // Foreign/unexpected source ID
  assert.throws(() =>
    parseAndValidateAssembledBrief(payload, ORG_A, {
      ...submitted,
      selectedSourceIds: [REC_2],
    }),
  );
  // Overlapping missingCoverageCategories
  assert.throws(() =>
    parseAndValidateAssembledBrief(
      {
        ...payload,
        missingCoverageCategories: [
          "INDUSTRY",
          ...payload.missingCoverageCategories,
        ],
      },
      ORG_A,
      submitted,
    ),
  );
  // Unsafe URL in citation
  assert.throws(() =>
    parseAndValidateAssembledBrief(
      {
        ...payload,
        citations: [
          {
            ...payload.citations[0]!,
            sourceUrl: "http://insecure.example.org",
          },
        ],
      },
      ORG_A,
      submitted,
    ),
  );
});

test("parseAndValidateStrategyInsights validates org, applied filters, empty state, matrix sums, duplicates, and safe links", () => {
  const emptyRaw = buildStrategyInsightsReport({
    filters: {
      market: "JP",
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now: NOW,
    totalWorkspaceRecords: 0,
    totalSqlMatches: 0,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [],
  });
  const jpFilters = { ...EMPTY_STRATEGY_INSIGHTS_FILTERS, market: "JP" };
  const parsedEmpty = parseAndValidateStrategyInsights(
    { organizationId: ORG_A, ...emptyRaw },
    ORG_A,
    jpFilters,
  );
  assert.equal(parsedEmpty.summary.activeEligibleRecords, 0);
  assert.equal(parsedEmpty.marketComparison.length, 0);

  const report = buildStrategyInsightsReport({
    filters: {
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now: NOW,
    totalWorkspaceRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [
      makeRow({ id: REC_1 }),
      makeRow({ id: REC_2, reviewStatus: "UNREVIEWED" }),
    ],
  });
  const valid = { organizationId: ORG_A, ...report };
  const parsed = parseAndValidateStrategyInsights(
    valid,
    ORG_A,
    EMPTY_STRATEGY_INSIGHTS_FILTERS,
  );
  assert.equal(parsed.summary.activeEligibleRecords, 1);
  assert.equal(parsed.actionableInsights.length, 1);

  // Wrong org
  assert.throws(() =>
    parseAndValidateStrategyInsights(
      valid,
      ORG_B,
      EMPTY_STRATEGY_INSIGHTS_FILTERS,
    ),
  );
  // Filter mismatch
  assert.throws(() =>
    parseAndValidateStrategyInsights(valid, ORG_A, jpFilters),
  );
  // Broken summary sum
  assert.throws(() =>
    parseAndValidateStrategyInsights(
      {
        ...valid,
        summary: { ...valid.summary, activeEligibleRecords: 2 },
      },
      ORG_A,
      EMPTY_STRATEGY_INSIGHTS_FILTERS,
    ),
  );
  // Duplicate actionable insight ID
  assert.throws(() =>
    parseAndValidateStrategyInsights(
      {
        ...valid,
        summary: { ...valid.summary, actionableInsightsCount: 2 },
        actionableInsights: [
          valid.actionableInsights[0]!,
          valid.actionableInsights[0]!,
        ],
      },
      ORG_A,
      EMPTY_STRATEGY_INSIGHTS_FILTERS,
    ),
  );
  // Unsafe sourceUrl
  assert.throws(() =>
    parseAndValidateStrategyInsights(
      {
        ...valid,
        actionableInsights: [
          {
            ...valid.actionableInsights[0]!,
            supportingSources: [
              {
                ...valid.actionableInsights[0]!.supportingSources[0]!,
                sourceUrl: "javascript:alert(1)",
              },
            ],
          },
        ],
      },
      ORG_A,
      EMPTY_STRATEGY_INSIGHTS_FILTERS,
    ),
  );
});
