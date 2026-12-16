import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildAssembledContentBrief,
  buildBriefCandidatesResponse,
  researchBriefAssembleSchema,
  researchBriefCandidatesQuerySchema,
} from "../packages/core/research-brief";
import {
  briefDraftStorageKeyForScope,
  createInitialBriefDraftState,
  parseBriefDraftEnvelopeForScope,
  readBriefDraftFromStorage,
  writeBriefDraftToStorage,
  type MinimalStorageLike,
} from "../packages/core/research-brief-storage";

function makeMemoryStorage(): MinimalStorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>();
  return {
    data,
    getItem(k) {
      return data.get(k) ?? null;
    },
    setItem(k, v) {
      data.set(k, v);
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}

function makeBriefRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 1,
    title: "Citation Verified Finding",
    category: "INDUSTRY",
    temporalScope: "CURRENT",
    summary: "Buyers audit source revisions before sharing guides.",
    insight: {
      kind: "INDUSTRY",
      topic: "Source verification",
      observedPattern: "Buyers check dates before forwarding reports",
      businessRelevance: "Trust differentiates editorial teams",
      proposedOpportunity: "Add transparent revision footers in briefs.",
      counterSignals: ["Small startups skip formal legal audits"],
      assumptions: "Qualitative interview pattern.",
    },
    sourceUrl: "https://one.example.org/report",
    sourceLabel: "Industry Digest",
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

test("researchBriefCandidatesQuerySchema and researchBriefAssembleSchema enforce strict constraints", () => {
  assert.ok(researchBriefCandidatesQuerySchema.safeParse({}).success);
  assert.equal(
    researchBriefCandidatesQuerySchema.safeParse({ extra: "bad" }).success,
    false,
  );
  assert.equal(
    researchBriefCandidatesQuerySchema.safeParse({
      observedFrom: "2026-12-15",
      observedTo: "2026-12-01",
    }).success,
    false,
  );

  const validUuid = "11111111-1111-4111-8111-111111111111";
  assert.ok(
    researchBriefAssembleSchema.safeParse({
      topic: "Zero-click search brief",
      format: "ARTICLE",
      selectedSourceIds: [validUuid],
    }).success,
  );
  assert.equal(
    researchBriefAssembleSchema.safeParse({
      topic: "Dup",
      format: "ARTICLE",
      selectedSourceIds: [validUuid, validUuid],
    }).success,
    false,
  );
  assert.equal(
    researchBriefAssembleSchema.safeParse({
      topic: "",
      format: "ARTICLE",
      selectedSourceIds: [validUuid],
    }).success,
    false,
  );
});

test("brief draft v2 storage isolates drafts strictly by (workspaceId, userId) and scrubs PII", () => {
  const storage = makeMemoryStorage();
  const baseA = "/workspaces/ws-alpha";
  const baseB = "/workspaces/ws-beta";
  const userA = "user-alpha";
  const userB = "user-beta";
  const srcId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  const written = writeBriefDraftToStorage(storage, baseA, userA, {
    ...createInitialBriefDraftState(),
    topic: "Topic by @private_user (lead@private.org)",
    format: "VIDEO",
    selectedSourceIds: [srcId],
  });
  assert.equal(written, true);

  // User A in workspace A gets scrubbed saved draft
  const loadedA = readBriefDraftFromStorage(storage, baseA, userA);
  assert.equal(loadedA.format, "VIDEO");
  assert.deepEqual(loadedA.selectedSourceIds, [srcId]);
  assert.equal(loadedA.topic.includes("@private_user"), false);
  assert.equal(loadedA.topic.includes("lead@private.org"), false);

  // Different user in same workspace stays completely empty
  const loadedB = readBriefDraftFromStorage(storage, baseA, userB);
  assert.equal(loadedB.topic, "");
  assert.deepEqual(loadedB.selectedSourceIds, []);

  // Same user in different workspace stays isolated
  const loadedOtherWs = readBriefDraftFromStorage(storage, baseB, userA);
  assert.equal(loadedOtherWs.topic, "");

  // Corrupted or tampered v1 / mismatched envelope is ignored
  const keyA = briefDraftStorageKeyForScope(baseA, userA)!;
  const tampered = parseBriefDraftEnvelopeForScope(
    JSON.stringify({
      version: 1,
      workspaceId: "ws-alpha",
      userId: userA,
      draft: { topic: "Legacy", format: "VIDEO", selectedSourceIds: [srcId] },
    }),
    baseA,
    userA,
  );
  assert.equal(tampered, null);
  assert.equal(
    parseBriefDraftEnvelopeForScope(storage.getItem(keyA), baseB, userA),
    null,
  );
});

test("buildBriefCandidatesResponse and buildAssembledContentBrief isolate ineligible rows, preserve citations & counter-signals, and scrub PII", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const eligible = makeBriefRow({
    id: "11111111-1111-4111-8111-111111111111",
    revision: 3,
    title: "Eligible Brief Source by @mod_user",
    sourceUrl: "https://safe.example.org/profile/@demo_user?token=abc",
    temporalScope: "EMERGING",
  });
  const unreviewed = makeBriefRow({
    id: "22222222-2222-4222-8222-222222222222",
    reviewStatus: "UNREVIEWED",
  });
  const stale = makeBriefRow({
    id: "33333333-3333-4333-8333-333333333333",
    observedAt: new Date("2026-10-01T00:00:00.000Z"),
  });

  const candidates = buildBriefCandidatesResponse({
    viewerUserId: "viewer-1",
    filters: {
      category: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
      q: null,
    },
    now,
    totalWorkspaceRecords: 3,
    totalSqlMatches: 3,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [eligible, unreviewed, stale],
  });

  assert.equal(candidates.eligibleCandidates.length, 1);
  assert.equal(candidates.excludedRecords.length, 2);
  assert.equal(
    candidates.eligibleCandidates[0]!.sourceUrl?.includes("@demo_user"),
    false,
  );
  assert.equal(
    candidates.eligibleCandidates[0]!.sourceUrl?.includes("token=abc"),
    false,
  );

  const brief = buildAssembledContentBrief({
    input: {
      topic: "Audit Guide for @internal_lead",
      format: "NEWSLETTER",
      targetAudience: "Ops Leads",
      goal: "Standardize source checks",
      market: "US",
      language: "English",
      keyAngle: "Verify citations before launch",
      callToAction: "Run audit checklist",
      selectedSourceIds: [eligible.id],
    },
    selectedRows: [eligible],
    now,
  });

  assert.equal(brief.talkingPoints.length, 1);
  assert.equal(brief.citations.length, 1);
  assert.equal(brief.citations[0]!.revision, 3);
  assert.equal(brief.topic.includes("@internal_lead"), false);
  assert.ok(brief.missingCoverageCategories.includes("AUDIENCE"));
  assert.ok(
    brief.counterSignalsAndAssumptions.some((c) =>
      c.includes("Small startups skip formal legal audits"),
    ),
  );
  assert.ok(brief.markdown.includes("Verified Citations"));
});
