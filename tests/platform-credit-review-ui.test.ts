import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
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
    summary: { netAvailableDelta: -2, netReservedDelta: 2 },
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
