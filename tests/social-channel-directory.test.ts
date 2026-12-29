import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodeSocialDirectoryCursor,
  encodeSocialDirectoryCursor,
  parseSocialDirectoryQuery,
} from "../apps/api/src/social-channel-directory";
import {
  buildSocialDirectoryPath,
  isInvalidChannelCursorError,
  mergeUniqueChannels,
  parseSocialChannelDirectoryPage,
} from "../apps/web/app/social-channel-directory-helpers";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW_ISO = "2026-12-30T00:00:00.000Z";
const FUTURE_ISO = "2027-01-01T00:00:00.000Z";
const SCOPE = "https://www.googleapis.com/auth/youtube.upload";

function makeRow(
  id: string,
  ext: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    organizationId: ORG,
    provider: "YOUTUBE",
    externalAccountId: ext,
    accountLabel: `Channel ${ext}`,
    scopes: [SCOPE],
    tokenExpiresAt: FUTURE_ISO,
    refreshTokenExpiresAt: FUTURE_ISO,
    refreshPendingAt: null,
    revokedAt: null,
    createdAt: NOW_ISO,
    ...overrides,
  };
}

test("parseSocialDirectoryQuery preserves legacy mode only when empty and rejects invalid/unknown params", () => {
  assert.deepEqual(parseSocialDirectoryQuery({}), { mode: "legacy" });
  assert.deepEqual(parseSocialDirectoryQuery({ paged: "1" }), {
    mode: "paged",
    take: 50,
    cursor: null,
    includeIds: [],
  });
  assert.deepEqual(
    parseSocialDirectoryQuery({
      paged: "true",
      take: "25",
      includeIds: `${ID_A},${ID_B},${ID_A}`,
    }),
    {
      mode: "paged",
      take: 25,
      cursor: null,
      includeIds: [ID_A, ID_B],
    },
  );

  for (const bad of [
    { unknown: "1" },
    { paged: "0" },
    { paged: "false" },
    { take: "0" },
    { take: "101" },
    { take: "1.5" },
    { take: "05" },
    { take: ["10", "20"] },
    { cursor: "" },
    { cursor: "bad+cursor/chars=" },
    { includeIds: "" },
    { includeIds: "not-a-uuid" },
    { includeIds: `${ID_A}, ${ID_B}` },
    {
      includeIds: Array.from(
        { length: 11 },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      ).join(","),
    },
  ]) {
    assert.throws(
      () => parseSocialDirectoryQuery(bad),
      /Invalid|Unsupported|Page size|At most/,
    );
  }
});

test("cursor encoding enforces canonical base64url, version, and tenant scope", () => {
  const createdAt = new Date(NOW_ISO);
  const cursor = encodeSocialDirectoryCursor(ORG, { id: ID_A, createdAt });
  const decoded = decodeSocialDirectoryCursor(cursor, ORG);
  assert.equal(decoded.id, ID_A);
  assert.equal(decoded.createdAt.toISOString(), NOW_ISO);

  assert.throws(
    () => decodeSocialDirectoryCursor(cursor, OTHER_ORG),
    /Invalid pagination cursor/,
  );
  assert.throws(
    () =>
      decodeSocialDirectoryCursor(
        Buffer.from(
          JSON.stringify({ v: 2, o: ORG, c: NOW_ISO, id: ID_A }),
        ).toString("base64url"),
        ORG,
      ),
    /Invalid pagination cursor/,
  );
  assert.throws(
    () =>
      decodeSocialDirectoryCursor(
        Buffer.from(
          JSON.stringify({ v: 1, o: ORG, c: NOW_ISO, id: ID_A, extra: true }),
        ).toString("base64url"),
        ORG,
      ),
    /Invalid pagination cursor/,
  );
  assert.throws(
    () => decodeSocialDirectoryCursor("%%%notbase64", ORG),
    /Invalid pagination cursor/,
  );
});

test("parseSocialChannelDirectoryPage validates totals, truncation, cursor, workspace, lookups, and forbidden keys", () => {
  const rowA = makeRow(ID_A, "UC-A");
  const rowB = makeRow(ID_B, "UC-B");
  const cursor = encodeSocialDirectoryCursor(ORG, {
    id: ID_A,
    createdAt: new Date(NOW_ISO),
  });

  const valid = parseSocialChannelDirectoryPage(
    {
      organizationId: ORG,
      items: [rowA],
      includedItems: [rowB],
      missingIncludedIds: [ID_C],
      totalCount: 2,
      nonRevokedCount: 2,
      locallyEligibleCount: 2,
      take: 1,
      nextCursor: cursor,
      hasMore: true,
      truncated: true,
      evaluatedAt: NOW_ISO,
    },
    ORG,
    { expectedTake: 1, requestedIncludeIds: [ID_B, ID_C] },
  );
  assert.equal(valid.items.length, 1);
  assert.equal(valid.includedItems[0].id, ID_B);
  assert.deepEqual(valid.missingIncludedIds, [ID_C]);
  const overlap = { ...valid, includedItems: [rowA] };
  assert.doesNotThrow(() =>
    parseSocialChannelDirectoryPage(overlap, ORG, {
      requestedIncludeIds: [ID_A, ID_C],
    }),
  );
  assert.throws(() => parseSocialChannelDirectoryPage(overlap, ORG));
  assert.throws(() =>
    parseSocialChannelDirectoryPage(overlap, ORG, {
      requestedIncludeIds: [ID_B, ID_C],
    }),
  );

  const invalidCases: Array<[string, Record<string, unknown>]> = [
    ["wrong-org", { organizationId: OTHER_ORG }],
    ["truncated-mismatch", { truncated: false }],
    ["inconsistent-counts", { nonRevokedCount: 3 }],
    ["eligible-gt-nonrevoked", { nonRevokedCount: 1, locallyEligibleCount: 2 }],
    ["take-mismatch", { take: 2 }],
    ["hasMore-no-cursor", { nextCursor: null }],
    ["hasMore-false-with-cursor", { hasMore: false, truncated: false }],
    ["hasMore-items-eq-total", { totalCount: 1 }],
    ["forbidden-key", { accessToken: "ya29.secret" }],
    ["missing-lookup-ack", { includedItems: [], missingIncludedIds: [] }],
    ["unrequested-row", { includedItems: [rowB, rowA] }],
    ["unrequested-missing", { missingIncludedIds: [ID_C, OTHER_ORG] }],
    ["present-but-missing", { items: [makeRow(ID_C, "UC-C")] }],
    ["conflicting-status", { items: [{ ...rowB, revokedAt: NOW_ISO }] }],
    ["same-account-different-id", { items: [makeRow(ID_A, "UC-B")] }],
    ["overlap-included-missing", { missingIncludedIds: [ID_B] }],
    ["bad-evaluatedAt", { evaluatedAt: "2026-12-30" }],
  ];
  for (const [label, patch] of invalidCases) {
    assert.throws(
      () =>
        parseSocialChannelDirectoryPage(
          {
            organizationId: ORG,
            items: [rowA],
            includedItems: [rowB],
            missingIncludedIds: [ID_C],
            totalCount: 2,
            nonRevokedCount: 2,
            locallyEligibleCount: 2,
            take: 1,
            nextCursor: cursor,
            hasMore: true,
            truncated: true,
            evaluatedAt: NOW_ISO,
            ...patch,
          },
          ORG,
          { expectedTake: 1, requestedIncludeIds: [ID_B, ID_C] },
        ),
      Error,
      `expected rejection for ${label}`,
    );
  }
});

test("mergeUniqueChannels detects repeated pages and duplicate external accounts while building safe paths", () => {
  const rowA = makeRow(ID_A, "UC-A");
  const rowB = makeRow(ID_B, "UC-B");
  const parsedA = parseSocialChannelDirectoryPage(
    {
      organizationId: ORG,
      items: [rowA],
      includedItems: [],
      missingIncludedIds: [],
      totalCount: 2,
      nonRevokedCount: 2,
      locallyEligibleCount: 2,
      take: 1,
      nextCursor: encodeSocialDirectoryCursor(ORG, {
        id: ID_A,
        createdAt: new Date(NOW_ISO),
      }),
      hasMore: true,
      truncated: true,
      evaluatedAt: NOW_ISO,
    },
    ORG,
  ).items;
  const parsedB = parseSocialChannelDirectoryPage(
    {
      organizationId: ORG,
      items: [rowB],
      includedItems: [],
      missingIncludedIds: [],
      totalCount: 2,
      nonRevokedCount: 2,
      locallyEligibleCount: 2,
      take: 1,
      nextCursor: null,
      hasMore: false,
      truncated: false,
      evaluatedAt: NOW_ISO,
    },
    ORG,
  ).items;

  const merged = mergeUniqueChannels(parsedA, parsedB, ORG, {
    requireNewRowWhenNonEmpty: true,
  });
  assert.equal(merged.merged.length, 2);
  assert.equal(merged.addedCount, 1);
  assert.throws(() =>
    mergeUniqueChannels(parsedA, [...parsedA, ...parsedB], ORG, {
      requireNewRowWhenNonEmpty: true,
    }),
  );
  assert.throws(() =>
    mergeUniqueChannels(
      parsedA,
      [{ ...parsedA[0], externalAccountId: "UC-other" }],
      ORG,
    ),
  );

  assert.throws(
    () =>
      mergeUniqueChannels(parsedA, parsedA, ORG, {
        requireNewRowWhenNonEmpty: true,
      }),
    /repeated already loaded entries/,
  );

  const dupExternal = [{ ...parsedB[0], externalAccountId: "UC-A" }];
  assert.throws(
    () => mergeUniqueChannels(parsedA, dupExternal, ORG),
    /duplicate account identity/,
  );

  assert.equal(
    buildSocialDirectoryPath(`/workspaces/${ORG}`, {
      take: 50,
      cursor: "abc_123",
      includeIds: [ID_A, ID_A, ID_B],
    }),
    `/workspaces/${ORG}/social-connections?paged=1&take=50&cursor=abc_123&includeIds=${encodeURIComponent(`${ID_A},${ID_B}`)}`,
  );
  assert.equal(
    isInvalidChannelCursorError({
      status: 400,
      message: "Channel list cursor is no longer valid. Refresh the list.",
    }),
    true,
  );
  assert.equal(
    isInvalidChannelCursorError({ status: 403, message: "Forbidden" }),
    false,
  );
});
