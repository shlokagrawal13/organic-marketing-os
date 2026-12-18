import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  isValidCalendarDate,
  statusesForSearchKind,
  utcDayEndExclusive,
  utcDayStart,
} from "../packages/core/workspace-search";
import {
  workspaceSearchQuery,
  workspaceSearchSql,
} from "../apps/api/src/search-query";
import { parseSearchPage } from "../apps/web/app/search-page";
import {
  findForbiddenAssetLineageFields,
  parseAssetSearchLineage,
  searchAssetCapabilitiesSchema,
} from "../packages/core/asset-search-lineage";

test("calendar date helpers validate real UTC dates and boundaries", () => {
  assert.equal(isValidCalendarDate("2024-02-29"), true);
  assert.equal(isValidCalendarDate("2026-02-28"), true);
  assert.equal(isValidCalendarDate("2026-02-29"), false);
  assert.equal(isValidCalendarDate("2026-02-30"), false);
  assert.equal(isValidCalendarDate("2026-13-01"), false);
  assert.equal(isValidCalendarDate("2026-1-01"), false);
  assert.equal(
    utcDayStart("2026-12-10").toISOString(),
    "2026-12-10T00:00:00.000Z",
  );
  assert.equal(
    utcDayEndExclusive("2026-12-10").toISOString(),
    "2026-12-11T00:00:00.000Z",
  );
  assert.deepEqual(statusesForSearchKind("campaign"), []);
  assert.deepEqual(statusesForSearchKind("asset"), []);
  assert.ok(statusesForSearchKind("content").includes("APPROVED"));
  assert.ok(statusesForSearchKind("publication").includes("INVALIDATED"));
  assert.ok(statusesForSearchKind("research").includes("ACCEPTED"));
});

test("workspaceSearchQuery enforces date order, domain-specific statuses, asset media types, and sort options", () => {
  const valid = workspaceSearchQuery.parse({
    q: "launch",
    kind: "content",
    from: "2026-12-01",
    to: "2026-12-15",
    status: "APPROVED",
    sort: "newest",
  });
  assert.equal(valid.sort, "newest");
  assert.equal(
    workspaceSearchQuery.parse({
      q: "launch",
      kind: "asset",
      assetKind: "VIDEO",
    }).assetKind,
    "VIDEO",
  );
  assert.equal(workspaceSearchQuery.parse({ q: "launch" }).sort, "relevance");

  for (const invalid of [
    { q: "launch", from: "2026-02-30" },
    { q: "launch", to: "2026-13-01" },
    { q: "launch", from: "2026-12-15", to: "2026-12-01" },
    { q: "launch", kind: "all", status: "DRAFT" },
    { q: "launch", kind: "campaign", status: "APPROVED" },
    { q: "launch", kind: "asset", status: "DRAFT" },
    { q: "launch", kind: "content", status: "PREPARED" },
    { q: "launch", kind: "publication", status: "ACCEPTED" },
    { q: "launch", kind: "research", status: "APPROVED" },
    { q: "launch", kind: "all", assetKind: "IMAGE" },
    { q: "launch", kind: "content", assetKind: "VIDEO" },
    { q: "launch", sort: "random" },
  ]) {
    assert.equal(
      workspaceSearchQuery.safeParse(invalid).success,
      false,
      `Expected rejection for ${JSON.stringify(invalid)}`,
    );
  }
});

test("workspaceSearchSql binds filter parameters and generates deterministic sort clauses", () => {
  const orgId = "tenant-uuid-marker";
  const filteredContent = workspaceSearchSql(
    orgId,
    workspaceSearchQuery.parse({
      q: "launch",
      kind: "content",
      from: "2026-12-01",
      to: "2026-12-02",
      status: "REVIEW",
      sort: "oldest",
    }),
  );
  assert.ok(
    filteredContent.text.includes(
      'ORDER BY "updatedAt" ASC, rank DESC, kind ASC, id ASC',
    ),
  );
  assert.ok(filteredContent.text.includes("status::text = "));
  assert.ok(filteredContent.text.includes("::timestamptz AT TIME ZONE 'UTC'"));
  assert.ok(filteredContent.values.includes("REVIEW"));
  assert.ok(filteredContent.values.includes("2026-12-01T00:00:00.000Z"));
  assert.ok(filteredContent.values.includes("2026-12-03T00:00:00.000Z"));
  assert.equal(filteredContent.text.includes("2026-12-01"), false);
  assert.equal(filteredContent.values.filter((v) => v === orgId).length, 1);

  const newestAll = workspaceSearchSql(
    orgId,
    workspaceSearchQuery.parse({ q: "launch", sort: "newest" }),
  );
  assert.ok(
    newestAll.text.includes(
      'ORDER BY "updatedAt" DESC, rank DESC, kind ASC, id ASC',
    ),
  );

  const assetSql = workspaceSearchSql(
    orgId,
    workspaceSearchQuery.parse({
      q: "clip",
      kind: "asset",
      assetKind: "VIDEO",
      sort: "relevance",
    }),
  );
  assert.ok(assetSql.text.includes("kind::text = "));
  assert.ok(assetSql.values.includes("VIDEO"));
  assert.ok(
    assetSql.text.includes(
      'ORDER BY rank DESC, "updatedAt" DESC, kind ASC, id ASC',
    ),
  );
});

test("parseSearchPage validates active date, status, assetKind, and sort invariants", () => {
  const newer = {
    kind: "asset" as const,
    id: randomUUID(),
    title: "New clip",
    summary: "video",
    status: "VIDEO",
    archived: false,
    updatedAt: "2026-12-10T12:00:00.000Z",
  };
  const older = {
    kind: "asset" as const,
    id: randomUUID(),
    title: "Old clip",
    summary: "video",
    status: "VIDEO",
    archived: false,
    updatedAt: "2026-12-09T12:00:00.000Z",
  };
  assert.ok(
    parseSearchPage(
      { items: [newer, older], nextSkip: null, truncated: false },
      0,
      "asset",
      false,
      {
        from: "2026-12-09",
        to: "2026-12-10",
        assetKind: "VIDEO",
        sort: "newest",
      },
    ),
  );
  assert.equal(
    parseSearchPage(
      { items: [older, newer], nextSkip: null, truncated: false },
      0,
      "asset",
      false,
      { sort: "newest" },
    ),
    null,
  );
  assert.equal(
    parseSearchPage(
      { items: [newer, older], nextSkip: null, truncated: false },
      0,
      "asset",
      false,
      { sort: "oldest" },
    ),
    null,
  );
  assert.equal(
    parseSearchPage(
      { items: [newer], nextSkip: null, truncated: false },
      0,
      "asset",
      false,
      { assetKind: "IMAGE" },
    ),
    null,
  );
  assert.equal(
    parseSearchPage(
      { items: [older], nextSkip: null, truncated: false },
      0,
      "asset",
      false,
      { from: "2026-12-10" },
    ),
    null,
  );
});

test("asset search lineage validator rejects private storage keys, signed URLs, and mismatches", () => {
  assert.deepEqual(
    searchAssetCapabilitiesSchema.parse({ canViewAssetIntelligence: true }),
    { canViewAssetIntelligence: true },
  );
  assert.equal(
    searchAssetCapabilitiesSchema.safeParse({
      canViewAssetIntelligence: true,
      extra: 1,
    }).success,
    false,
  );

  const orgId = randomUUID();
  const assetId = randomUUID();
  const validPayload = {
    readOnly: true as const,
    organizationId: orgId,
    asset: {
      id: assetId,
      name: "hero-clip.mp4",
      kind: "VIDEO" as const,
      mimeType: "video/mp4",
      bytes: 4096,
      width: 1080,
      height: 1920,
      duration: 12.5,
      tags: ["launch"],
      rightsNotePresent: true,
      archived: false,
      archivedAt: null,
      createdAt: "2026-12-10T10:00:00.000Z",
      provenance: "AI_GENERATED" as const,
      primaryCategory: "PRODUCT" as const,
      detectedCategories: ["PRODUCT" as const],
      aspectProfile: "PORTRAIT_9_16",
      compatiblePresets: ["9:16"],
    },
    usageTotals: {
      draftSceneCount: 1,
      draftSceneTruncated: false,
      renderUsageCount: 0,
      renderUsageTruncated: false,
      generationCount: 1,
      generationTruncated: false,
    },
    draftSceneUsage: [
      {
        contentId: randomUUID(),
        contentTitle: "Launch Reel",
        contentStatus: "DRAFT",
        platform: "YouTube",
        sceneId: "scene-1",
        sceneNumber: 1,
        field: "visualAssetId" as const,
        assetId,
      },
    ],
    renderUsage: [],
    generationProvenance: [
      {
        id: randomUUID(),
        state: "SUCCEEDED",
        quotedCostUsd: 0.1,
        actualCostUsd: 0.1,
        attachedRevision: 1,
        createdAt: "2026-12-10T09:58:00.000Z",
        completedAt: "2026-12-10T09:59:00.000Z",
      },
    ],
  };

  assert.equal(
    parseAssetSearchLineage(validPayload, { organizationId: orgId, assetId })
      .ok,
    true,
  );
  assert.deepEqual(findForbiddenAssetLineageFields(validPayload), []);

  for (const key of [
    "objectKey",
    "sha256",
    "signedUrl",
    "downloadUrl",
    "url",
  ]) {
    assert.equal(
      parseAssetSearchLineage(
        { ...validPayload, [key]: "private-value" },
        { organizationId: orgId, assetId },
      ).ok,
      false,
      `Expected ${key} rejection`,
    );
  }
  assert.equal(
    findForbiddenAssetLineageFields({
      asset: { mimeType: "https://storage.example/signed?X-Amz-Signature=abc" },
    }).length > 0,
    true,
  );
  assert.equal(
    parseAssetSearchLineage(
      { ...validPayload, organizationId: randomUUID() },
      { organizationId: orgId, assetId },
    ).ok,
    false,
  );
  assert.equal(
    parseAssetSearchLineage(
      {
        ...validPayload,
        draftSceneUsage: [
          { ...validPayload.draftSceneUsage[0], assetId: randomUUID() },
        ],
      },
      { organizationId: orgId, assetId },
    ).ok,
    false,
  );
});
