import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildSearchPlannerReport,
  researchSearchPlannerQuerySchema,
} from "../packages/core/research-search-planner";
import {
  EMPTY_SEARCH_PLANNER_DRAFT,
  loadSavedPlannerStateFromStorage,
  plannerScopeKey,
  plannerStorageKeyForScope,
  removePlannerDraftFromStorage,
  savePlannerDraftToStorage,
  type PlannerStorageLike,
} from "../packages/core/research-planner-storage";

function makeSearchRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Search query observation",
    category: "SEARCH",
    temporalScope: "CURRENT",
    summary: "Buyer comparison query documented from public docs FAQ.",
    insight: {
      kind: "SEARCH",
      query: "organic content workflow pricing",
      intent: "COMMERCIAL",
      keywords: ["content workflow", "pricing tiers"],
      questions: [
        "How are team seats billed?",
        "What does the starter tier include?",
      ],
      answerAngle: "Explain transparent seat limits and plan gates up front.",
      assumptions: "Manual observation of recurring support inquiries.",
    },
    sourceUrl: "https://example.org/search-notes",
    sourceLabel: "Search Notes",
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
    reviewNote: "Verified query evidence.",
    ...overrides,
  };
}

test("researchSearchPlannerQuerySchema enforces valid intent enums and calendar bounds", () => {
  assert.ok(researchSearchPlannerQuerySchema.safeParse({}).success);
  assert.ok(
    researchSearchPlannerQuerySchema.safeParse({
      intent: "INFORMATIONAL",
      query: "workflow",
      observedFrom: "2026-12-01",
      observedTo: "2026-12-16",
    }).success,
  );
  for (const invalid of [
    { intent: "UNKNOWN_INTENT" },
    { observedFrom: "2026-02-30" },
    { observedFrom: "2026-12-15", observedTo: "2026-12-01" },
    { extra: "field" },
  ]) {
    assert.equal(
      researchSearchPlannerQuerySchema.safeParse(invalid).success,
      false,
    );
  }
});

test("buildSearchPlannerReport builds query/intent groups, FAQ links, checklist from stored fields, and isolates unreviewed/historical/stale records without fabricating volume or rankings", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");

  const report = buildSearchPlannerReport({
    filters: {
      intent: null,
      query: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: 6,
    totalSearchRecords: 6,
    totalSqlMatches: 6,
    scanWindowTruncated: false,
    rows: [
      makeSearchRow({ id: "s-1" }),
      makeSearchRow({
        id: "s-2",
        title: "Unstructured Accepted Search",
        insight: null,
      }),
      makeSearchRow({
        id: "s-unrev",
        reviewStatus: "UNREVIEWED",
        reviewedAt: null,
        reviewedBy: null,
        reviewNote: null,
      }),
      makeSearchRow({
        id: "s-hist",
        temporalScope: "HISTORICAL",
      }),
      makeSearchRow({
        id: "s-stale",
        observedAt: new Date("2026-11-01T10:00:00.000Z"),
      }),
    ],
  });

  assert.equal(report.summary.reviewedSearchObservationCount, 2);
  assert.equal(report.summary.structuredObservationCount, 1);
  assert.equal(report.summary.unstructuredAcceptedCount, 1);
  assert.equal(report.summary.distinctQueryGroupCount, 1);
  assert.equal(report.summary.faqOpportunityCount, 2);
  assert.equal(report.summary.isolatedCount, 3);
  assert.equal(report.queryGroups[0]?.keywords.length, 2);
  assert.equal(report.queryGroups[0]?.coverageChecklist.length, 5);
  assert.match(report.interpretationBoundary, /No live keyword search volume/i);
});

test("search planner draft storage isolates drafts by workspace + user, rejects mismatches/unscoped identity, and never auto-assigns legacy v1 drafts", () => {
  const store = new Map<string, string>();
  const storage: PlannerStorageLike = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };

  const baseA = "/workspaces/11111111-1111-4111-8111-111111111111";
  const baseB = "/workspaces/22222222-2222-4222-8222-222222222222";
  const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  // Pre-existing legacy unscoped v1 draft must NEVER be read or assigned to any user
  store.set(
    "mos.research.searchPlannerDraft.v1.11111111-1111-4111-8111-111111111111",
    JSON.stringify({
      saved: { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "LEGACY V1 TITLE" },
      savedAt: "2026-12-01T00:00:00.000Z",
    }),
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userA, storage).draft.seoTitle,
    "",
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userB, storage).draft.seoTitle,
    "",
  );

  // Unauthenticated or invalid workspace paths fail closed
  assert.equal(plannerScopeKey(baseA, null), null);
  assert.equal(plannerStorageKeyForScope(baseA, ""), null);
  assert.equal(
    savePlannerDraftToStorage(
      baseA,
      null,
      { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "Denied" },
      "2026-12-16T00:00:00.000Z",
      storage,
    ),
    false,
  );

  // Same workspace, different users + cross-workspace isolation
  assert.equal(
    savePlannerDraftToStorage(
      baseA,
      userA,
      { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "OrgA UserA Title" },
      "2026-12-16T10:00:00.000Z",
      storage,
    ),
    true,
  );
  assert.equal(
    savePlannerDraftToStorage(
      baseA,
      userB,
      { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "OrgA UserB Title" },
      "2026-12-16T10:05:00.000Z",
      storage,
    ),
    true,
  );
  assert.equal(
    savePlannerDraftToStorage(
      baseB,
      userA,
      { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "OrgB UserA Title" },
      "2026-12-16T10:10:00.000Z",
      storage,
    ),
    true,
  );

  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userA, storage).draft.seoTitle,
    "OrgA UserA Title",
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userB, storage).draft.seoTitle,
    "OrgA UserB Title",
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseB, userA, storage).draft.seoTitle,
    "OrgB UserA Title",
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseB, userB, storage).draft.seoTitle,
    "",
  );

  // Tampered metadata (mismatched userId or workspaceId or wrong version) fails closed
  const keyA = plannerStorageKeyForScope(baseA, userA)!;
  store.set(
    keyA,
    JSON.stringify({
      version: 2,
      workspaceId: "11111111-1111-4111-8111-111111111111",
      userId: userB,
      saved: { ...EMPTY_SEARCH_PLANNER_DRAFT, seoTitle: "Spoofed owner" },
      savedAt: "2026-12-16T10:00:00.000Z",
    }),
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userA, storage).draft.seoTitle,
    "",
  );

  // Removing (orgA, userB) preserves (orgB, userA) and leaves unrelated scopes untouched
  removePlannerDraftFromStorage(baseA, userB, storage);
  assert.equal(
    loadSavedPlannerStateFromStorage(baseA, userB, storage).draft.seoTitle,
    "",
  );
  assert.equal(
    loadSavedPlannerStateFromStorage(baseB, userA, storage).draft.seoTitle,
    "OrgB UserA Title",
  );
});
