import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  MEDIA_HISTORY_DEFAULT_TAKE,
  MEDIA_HISTORY_MAX_TAKE,
  parseMediaHistoryQuery,
} from "../packages/core/generated-media-history";
import {
  MediaHistoryCursorCodec,
  hashMediaHistoryFilters,
} from "../apps/api/src/generated-media-history";
import {
  EMPTY_MEDIA_HISTORY_FILTERS,
  appendMediaOlderPage,
  buildMediaHistoryQuery,
  jobMatchesHistoryFilters,
  mergeMediaHeadPage,
  validateMediaHistoryPage,
  confirmedGenerationState,
  matchesMediaAttachment,
  mediaCancellationOutcome,
} from "../apps/web/app/generated-media-history-helpers";

describe("generated media history core & cursor", () => {
  test("validates query params strictly and rejects invalid enums or cursor+skip", () => {
    const def = parseMediaHistoryQuery({});
    assert.equal(def.skip, 0);
    assert.equal(def.take, MEDIA_HISTORY_DEFAULT_TAKE);
    assert.equal(def.state, undefined);
    assert.equal(def.kind, undefined);

    const valid = parseMediaHistoryQuery({
      state: "UNKNOWN",
      kind: "voice",
      take: String(MEDIA_HISTORY_MAX_TAKE),
      cursor: "abc.def",
    });
    assert.equal(valid.state, "UNKNOWN");
    assert.equal(valid.kind, "voice");
    assert.equal(valid.take, MEDIA_HISTORY_MAX_TAKE);

    assert.throws(() => parseMediaHistoryQuery({ state: "BOGUS" }));
    assert.throws(() => parseMediaHistoryQuery({ kind: "audio" }));
    assert.throws(() => parseMediaHistoryQuery({ state: ["QUEUED"] }));
    assert.throws(() => parseMediaHistoryQuery({ take: "101" }));
    assert.throws(() => parseMediaHistoryQuery({ skip: "-1" }));
    assert.throws(() =>
      parseMediaHistoryQuery({ skip: "10", cursor: "abc.def" }),
    );
  });

  test("HMAC cursor binds org, filters, timestamp, ID, and expiry", () => {
    const codec = new MediaHistoryCursorCodec("unit-test-secret");
    const orgA = randomUUID();
    const orgB = randomUUID();
    const rowId = randomUUID();
    const fh1 = hashMediaHistoryFilters({});
    const fh2 = hashMediaHistoryFilters({ state: "FAILED" });
    const now = Date.parse("2026-12-28T00:00:00.000Z");
    const token = codec.encode(
      {
        organizationId: orgA,
        filterHash: fh1,
        createdAt: new Date("2026-12-20T12:00:00.000Z"),
        id: rowId,
      },
      now,
    );
    const decoded = codec.decode(token, orgA, fh1, now + 5000);
    assert.equal(decoded.id, rowId);
    assert.throws(() => codec.decode(token + "x", orgA, fh1, now));
    assert.throws(() => codec.decode(token, orgB, fh1, now));
    assert.throws(() => codec.decode(token, orgA, fh2, now));
    assert.throws(() => codec.decode(token, orgA, fh1, now + 31 * 60_000));
  });
});

describe("generated media history web helpers", () => {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const job1 = {
    id: randomUUID(),
    organizationId: orgA,
    state: "SUCCEEDED",
    createdAt: "2026-12-20T12:00:00.000Z",
    request: { kind: "image", prompt: "Job 1" },
  };
  const job2 = {
    id: randomUUID(),
    organizationId: orgA,
    state: "QUEUED",
    createdAt: "2026-12-20T11:00:00.000Z",
    request: { kind: "voice", prompt: "Job 2" },
  };

  test("preserves default ?take=50 query string and validates filters/tenant/dupes/private fields", () => {
    assert.equal(
      buildMediaHistoryQuery({ filters: EMPTY_MEDIA_HISTORY_FILTERS }),
      "?take=50",
    );
    assert.equal(
      buildMediaHistoryQuery({
        filters: { state: "FAILED", kind: "video" },
        cursor: "c.s",
      }),
      "?take=50&state=FAILED&kind=video&cursor=c.s",
    );

    // Valid legacy mock shape ({ items } only)
    const legacy = validateMediaHistoryPage(
      {
        items: [
          {
            id: job1.id,
            state: "QUEUED",
            createdAt: "2026-12-20T00:00:00Z",
            request: { kind: "image", prompt: "Legacy" },
          },
        ],
      },
      orgA,
      EMPTY_MEDIA_HISTORY_FILTERS,
    );
    assert.equal(legacy.items.length, 1);
    assert.equal(legacy.hasMore, false);

    // Rejects wrong org, duplicate ID, forbidden field, and filter mismatch
    assert.throws(() =>
      validateMediaHistoryPage(
        { organizationId: orgB, items: [job1] },
        orgA,
        EMPTY_MEDIA_HISTORY_FILTERS,
      ),
    );
    assert.throws(() =>
      validateMediaHistoryPage(
        { items: [job1, job1] },
        orgA,
        EMPTY_MEDIA_HISTORY_FILTERS,
      ),
    );
    assert.throws(() =>
      validateMediaHistoryPage(
        { items: [{ ...job1, providerJobId: "leak" }] },
        orgA,
        EMPTY_MEDIA_HISTORY_FILTERS,
      ),
    );
    assert.throws(() =>
      validateMediaHistoryPage({ items: [job2] }, orgA, {
        state: "SUCCEEDED",
        kind: "",
      }),
    );
  });

  test("binds attachment confirmations to the original job and next revision", () => {
    const response = {
      organizationId: orgA,
      generationId: job1.id,
      contentId: "content",
      revision: 3,
      alreadyAttached: false,
    };
    const check = (patch: Record<string, unknown>) =>
      matchesMediaAttachment(
        { ...response, ...patch },
        orgA,
        job1.id,
        "content",
        2,
      );
    assert.ok(check({}));
    assert.ok(check({ alreadyAttached: true }));
    for (const patch of [
      { organizationId: orgB },
      { generationId: job2.id },
      { contentId: "other" },
      { revision: 2 },
      { revision: 4 },
      { alreadyAttached: 1 },
    ])
      assert.equal(check(patch), false);
  });
  test("distinguishes confirmed cancellation, request, and terminal races", () => {
    const check = (patch: Record<string, unknown>) =>
      mediaCancellationOutcome(
        {
          ...job1,
          state: "CANCELED",
          cancellationRequestedAt: job1.createdAt,
          ...patch,
        },
        orgA,
        job1.id,
      );
    assert.equal(check({}), "CANCELED");
    for (const state of ["SUBMITTING", "PENDING", "OUTPUT_READY"])
      assert.equal(check({ state }), "REQUESTED");
    for (const state of ["SUCCEEDED", "UNKNOWN", "FAILED"])
      assert.equal(check({ state, cancellationRequestedAt: null }), state);
    for (const patch of [
      { id: job2.id },
      { organizationId: orgB },
      { state: "QUEUED" },
      { state: "INVALID" },
      { cancellationRequestedAt: null },
      { state: "PENDING", cancellationRequestedAt: "bad" },
    ])
      assert.equal(check(patch), null);
  });
  test("confirms only the submitted generation, including completed replays", () => {
    const request = {
      model: "fixture",
      prompt: "  test ",
      rightsNote: " ok ",
      kind: "video",
      target: { revision: 1 },
      sourceAssetIds: ["a", "b"],
    };
    const saved = { ...request, rightsNote: "ok", prompt: "test", options: {} };
    const response = {
      ...job1,
      requestKey: "k",
      request: saved,
      quotedCredits: 1,
    };
    const check = (patch: Record<string, unknown>) =>
      confirmedGenerationState(
        { ...response, ...patch },
        orgA,
        "k",
        request,
        2,
      );
    assert.equal(check({}), "SUCCEEDED");
    assert.equal(check({ state: "UNKNOWN" }), "UNKNOWN");
    for (const patch of [
      { id: " " },
      { organizationId: orgB },
      { requestKey: "other" },
      { state: "INVALID" },
      { quotedCredits: 3 },
      { quotedCredits: -1 },
      { quotedCredits: 1.5 },
      { request: { ...saved, sourceAssetIds: ["b", "a"] } },
      { request: { ...saved, target: { revision: 2 } } },
      { request: { ...saved, prompt: "different" } },
    ])
      assert.equal(check(patch), null);
  });
  test("binds pages to the applied request and rejects contradictory history counts", () => {
    const filters = EMPTY_MEDIA_HISTORY_FILTERS;
    const page = {
      organizationId: orgA,
      items: [job1],
      appliedFilters: { state: null, kind: null },
      appliedPage: { take: 50, skip: 0, cursor: null },
      totalCount: 1,
      hasMore: false,
      nextCursor: null,
    };
    assert.equal(validateMediaHistoryPage(page, orgA, filters).totalCount, 1);
    for (const change of [
      { organizationId: undefined },
      { items: [{ ...job1, organizationId: undefined }] },
      { appliedFilters: {} },
      { appliedPage: undefined },
      { appliedPage: { ...page.appliedPage, skip: 1 } },
      { appliedPage: { ...page.appliedPage, take: 1 } },
      { totalCount: 0 },
      { totalCount: 2 },
      { totalCount: Number.MAX_SAFE_INTEGER + 1 },
      { hasMore: true },
      { nextCursor: "wrong" },
    ]) {
      assert.throws(() =>
        validateMediaHistoryPage({ ...page, ...change }, orgA, filters),
      );
    }
    assert.throws(() => validateMediaHistoryPage(page, orgA, filters, "older"));
    assert.throws(() =>
      validateMediaHistoryPage({ items: [] }, orgA, filters, "older"),
    );
    const older = {
      ...page,
      appliedPage: { ...page.appliedPage, cursor: "older" },
      totalCount: 51,
    };
    assert.equal(
      validateMediaHistoryPage(older, orgA, filters, "older").items.length,
      1,
    );
    const full = {
      ...older,
      items: Array.from({ length: 50 }, () => ({ ...job1, id: randomUUID() })),
      hasMore: true,
      nextCursor: "older",
      totalCount: 101,
    };
    assert.throws(() => validateMediaHistoryPage(full, orgA, filters, "older"));
    assert.equal(
      validateMediaHistoryPage(
        { ...full, nextCursor: "next" },
        orgA,
        filters,
        "older",
      ).hasMore,
      true,
    );
  });
  test("merges head updates, deduplicates older pages, and detects filter-hidden newly queued jobs", () => {
    const merged = mergeMediaHeadPage(
      [job1, job2],
      [{ ...job1, state: "FAILED" }],
      EMPTY_MEDIA_HISTORY_FILTERS,
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.state, "FAILED");
    assert.equal(
      appendMediaOlderPage([job1], [job1, job2]).map((j) => j.id).length,
      2,
    );
    assert.equal(
      jobMatchesHistoryFilters(
        { state: "QUEUED", kind: "image" },
        { state: "SUCCEEDED", kind: "" },
      ),
      false,
    );
    assert.equal(
      jobMatchesHistoryFilters(
        { state: "QUEUED", kind: "image" },
        { state: "QUEUED", kind: "image" },
      ),
      true,
    );
  });
});
