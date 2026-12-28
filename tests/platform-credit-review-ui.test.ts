import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  checkCreditPage,
  reservations,
  creditDefaults,
  creditQuery,
  delta,
  ledger,
  parseCreditDetail,
  usd,
} from "../apps/web/app/platform-credit-model";
import {
  parsePlatformCreditEntriesQuery,
  parsePlatformCreditReservationsQuery,
} from "../packages/core/platform-credits";

test("credit views scope UTC boundaries and isolate review and ledger filters", () => {
  const organizationId = randomUUID();
  const filters = {
    ...creditDefaults,
    organizationId: " " + organizationId + " ",
    start: "2024-02-29",
    end: "2024-02-29",
    kind: "RESERVE",
    source: "ai",
    ready: "false",
  };
  const params = (mode: "entries" | "reservations", state = "REVIEW") => {
    const { path } = creditQuery(mode, { ...filters, state });
    assert.ok(path?.startsWith("/platform/credits/" + mode + "?"));
    return Object.fromEntries(new URLSearchParams(path!.split("?")[1]));
  };
  const scope = {
    take: 20,
    organizationId,
    startDate: "2024-02-29T00:00:00.000Z",
    endDate: "2024-02-29T23:59:59.999Z",
  };
  assert.deepEqual(
    parsePlatformCreditReservationsQuery(params("reservations")),
    { ...scope, state: "REVIEW", onlyResolvable: false },
  );
  assert.deepEqual(parsePlatformCreditEntriesQuery(params("entries")), {
    ...scope,
    kind: "RESERVE",
    source: "ai",
  });
  assert.deepEqual(
    parsePlatformCreditReservationsQuery(params("reservations", "SETTLED")),
    { ...scope, state: "SETTLED" },
  );
  for (const bad of [
    { organizationId: "invalid" },
    { start: "2023-02-29" },
    { start: "2024-03-01" },
  ]) {
    assert.equal(
      creditQuery("entries", { ...filters, ...bad }).path,
      undefined,
    );
  }
});

test("credit details bind both identities, reject inconsistent readiness and distinguish unknown from zero", () => {
  const expected = { id: randomUUID(), organizationId: randomUUID() };
  const reservation = {
    ...expected,
    organizationName: "Fixture",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    state: "REVIEW",
    credits: 3,
    consumed: 0,
    remainingHeldCredits: 3,
    referenceSource: "ai",
    resolvable: false,
    resolveBlockedReason: "LINKED_JOB_ACTIVE",
    accountBalance: null,
    linkedWork: {
      kind: "ai",
      id: randomUUID(),
      status: "RUNNING",
      hasError: false,
      hasUnknownProviderOutcome: false,
      estimatedCostUsd: null,
      quotedCostUsd: null,
      actualCostUsd: null,
    },
  };
  const raw = {
    readOnly: true,
    reservation,
    ledgerEntries: [],
    resolutionAudits: [],
  };
  assert.deepEqual(parseCreditDetail(raw, expected).reservation, reservation);
  for (const change of [
    { consumed: 1 },
    { remainingHeldCredits: 0 },
    { state: "SETTLED", consumed: 4, remainingHeldCredits: 0 },
  ])
    assert.throws(() =>
      parseCreditDetail(
        { ...raw, reservation: { ...reservation, ...change } },
        expected,
      ),
    );
  const reserve = {
    ...expected,
    id: randomUUID(),
    reservationId: expected.id,
    createdAt: reservation.createdAt,
    sequence: 1,
    kind: "RESERVE",
    source: "ai",
    availableDelta: -3,
    reservedDelta: 3,
    availableAfter: 5,
    reservedAfter: 3,
  };
  const audit = {
    ...expected,
    id: randomUUID(),
    reservationId: expected.id,
    createdAt: reservation.createdAt,
    action: "credits.review_resolved",
    actorId: null,
  };
  const closed = {
    ...reservation,
    state: "RELEASED",
    resolvedAt: reservation.createdAt,
    remainingHeldCredits: 0,
    resolveBlockedReason: "ALREADY_RESOLVED",
  };
  const release = {
    ...reserve,
    id: randomUUID(),
    sequence: 2,
    kind: "RELEASE",
    availableDelta: 3,
    reservedDelta: -3,
    availableAfter: 8,
    reservedAfter: 0,
  };
  const valid = {
    ...raw,
    reservation: closed,
    ledgerEntries: [reserve, release],
    resolutionAudits: [audit],
  };
  assert.equal(parseCreditDetail(valid, expected).ledgerEntries.length, 2);
  for (const row of [
    { organizationId: randomUUID() },
    { reservationId: randomUUID() },
    { reservationId: undefined },
  ]) {
    assert.throws(() =>
      parseCreditDetail(
        { ...valid, ledgerEntries: [{ ...reserve, ...row }] },
        expected,
      ),
    );
    assert.throws(() =>
      parseCreditDetail(
        { ...valid, resolutionAudits: [{ ...audit, ...row }] },
        expected,
      ),
    );
  }
  for (const ledgerEntries of [
    [release, reserve],
    [reserve, reserve],
    [reserve, { ...release, id: reserve.id }],
    [{ ...reserve, source: "media" }],
    [{ ...reserve, kind: "GRANT" }],
    [{ ...reserve, reservedDelta: 4 }],
    [reserve, { ...release, availableDelta: 2 }],
  ])
    assert.throws(() =>
      parseCreditDetail({ ...valid, ledgerEntries }, expected),
    );
  assert.throws(() =>
    parseCreditDetail({ ...valid, resolutionAudits: [audit, audit] }, expected),
  );
  assert.throws(() =>
    parseCreditDetail({ ...raw, resolutionAudits: [audit] }, expected),
  );
  const reviews = reservations.parse({
    readOnly: true,
    appliedFilters: { take: 20, state: "REVIEW", onlyResolvable: false },
    items: [reservation],
    pagination: { totalCount: 1, nextCursor: null, hasMore: false },
    queueSummary: {
      totalReservations: 1,
      byState: { RESERVED: 0, REVIEW: 1, SETTLED: 0, RELEASED: 0 },
      heldCreditsByState: { RESERVED: 0, REVIEW: 3 },
      resolvableReviewCount: 0,
      blockedReviewCount: 1,
    },
  });
  assert.equal(
    checkCreditPage(reviews, { ...creditDefaults, ready: "false" }, []),
    reviews,
  );
  assert.throws(() =>
    checkCreditPage(reviews, { ...creditDefaults, ready: "true" }, []),
  );
  assert.throws(() =>
    checkCreditPage(reviews, { ...creditDefaults, state: "SETTLED" }, []),
  );
  for (const change of [
    { totalReservations: 2 },
    { blockedReviewCount: 0 },
    { heldCreditsByState: { RESERVED: 0, REVIEW: 2 } },
  ])
    assert.throws(() =>
      checkCreditPage(
        { ...reviews, queueSummary: { ...reviews.queueSummary, ...change } },
        { ...creditDefaults, ready: "false" },
        [],
      ),
    );
  for (const change of [
    { id: randomUUID() },
    { organizationId: randomUUID() },
    { resolvable: true },
    { resolveBlockedReason: "unexpected" },
  ]) {
    assert.throws(() =>
      parseCreditDetail(
        { ...raw, reservation: { ...reservation, ...change } },
        expected,
      ),
    );
  }
  assert.throws(() => parseCreditDetail({ ...raw, readOnly: false }, expected));
  assert.deepEqual(
    [usd(null), usd(0), usd(0.000001)],
    ["Unknown", "$0.00", "$0.000001"],
  );
  assert.deepEqual([-1, 0, 1].map(delta), ["-1", "0", "+1"]);
});

test("credit pages reject contradictory cursors and strip private entry fields", () => {
  const item = {
    id: randomUUID(),
    organizationId: randomUUID(),
    organizationName: "Fixture",
    createdAt: new Date().toISOString(),
    kind: "RESERVE",
    source: "media",
    sequence: 1,
    availableDelta: -2,
    reservedDelta: 2,
    availableAfter: 0,
    reservedAfter: 2,
  };
  const page = {
    readOnly: true,
    appliedFilters: {
      take: 20,
      organizationId: item.organizationId,
      kind: item.kind,
      source: item.source,
    },
    summary: {
      totalEntriesInScope: 1,
      netAvailableDelta: -2,
      netReservedDelta: 2,
    },
    pagination: { totalCount: 1, nextCursor: null, hasMore: false },
    items: [
      {
        ...item,
        reference: "hidden",
        reason: "private",
        operationKey: "secret",
      },
    ],
  };
  assert.deepEqual(ledger.parse(page).items, [item]);
  const parsed = ledger.parse(page);
  const filters = {
    ...creditDefaults,
    organizationId: item.organizationId,
    kind: item.kind,
    source: item.source,
  };
  assert.equal(checkCreditPage(parsed, filters, []), parsed);
  for (const change of [
    { totalEntriesInScope: 2 },
    { netAvailableDelta: 0 },
    { netReservedDelta: 3 },
  ])
    assert.throws(() =>
      checkCreditPage(
        { ...parsed, summary: { ...parsed.summary, ...change } },
        filters,
        [],
      ),
    );
  const empty = {
    ...parsed,
    items: [],
    pagination: { ...parsed.pagination, totalCount: 0 },
    summary: {
      totalEntriesInScope: 0,
      netAvailableDelta: 0,
      netReservedDelta: 0,
    },
  };
  assert.equal(checkCreditPage(empty, filters, []), empty);
  for (const change of [
    { organizationId: randomUUID() },
    { cursor: randomUUID() },
    { take: 25 },
    { startDate: item.createdAt },
    { source: "billing" },
  ])
    assert.throws(() =>
      checkCreditPage(
        { ...empty, appliedFilters: { ...empty.appliedFilters, ...change } },
        filters,
        [],
      ),
    );
  const cursor = randomUUID();
  const later = {
    ...parsed,
    appliedFilters: { ...parsed.appliedFilters, cursor },
    pagination: { ...parsed.pagination, totalCount: 21 },
    summary: {
      ...parsed.summary,
      totalEntriesInScope: 21,
      netAvailableDelta: 42,
    },
  };
  assert.equal(checkCreditPage(later, filters, [cursor]), later);
  assert.throws(() => checkCreditPage(later, filters, [randomUUID()]));
  for (const changes of [
    { organizationId: randomUUID() },
    { source: "ai" },
    { kind: "GRANT" },
    { end: "2000-01-01" },
  ])
    assert.throws(() =>
      checkCreditPage(parsed, { ...filters, ...changes }, []),
    );
  assert.throws(() => checkCreditPage(parsed, filters, [item.id]));
  assert.throws(() =>
    checkCreditPage(
      { ...parsed, items: [...parsed.items, ...parsed.items] },
      filters,
      [],
    ),
  );
  assert.throws(() =>
    checkCreditPage(
      {
        ...parsed,
        pagination: {
          ...parsed.pagination,
          hasMore: true,
          nextCursor: item.id,
        },
      },
      filters,
      [],
    ),
  );
  assert.throws(() =>
    ledger.parse({
      ...page,
      pagination: { ...page.pagination, hasMore: true },
    }),
  );
  assert.throws(() =>
    ledger.parse({ ...page, items: [{ ...item, availableAfter: -1 }] }),
  );
});
