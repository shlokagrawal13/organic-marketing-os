import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  planHistoryQuery,
  readPlanHistory,
  readPaymentFailures,
  readWebhookFailures,
  readWebhookAttempts,
  readCreditReversals,
  billingQuery,
  billingState,
} from "../packages/core/platform-billing";
import {
  readReversalSummary,
  checkedBillingPage,
  billingDefaults,
  billingPath,
  minorAmount,
  readBillingPage,
} from "../apps/web/app/platform-billing-model";

test("platform billing bounds reads and keeps invoice and subscription filters distinct", () => {
  const query = billingQuery("invoices");
  assert.equal(query.parse({}).take, 20);
  assert.equal(query.parse({ take: "50" }).take, 50);
  for (const bad of [
    { take: "51" },
    { take: "1.5" },
    { status: "ACTIVE" },
    { status: ["OPEN"] },
    { startDate: "2024-02-30T00:00:00Z" },
    { startDate: "2024-01-02T00:00:00Z", endDate: "2024-01-01T00:00:00Z" },
    { provider: "external" },
  ])
    assert.throws(() => query.parse(bad));
  assert.equal(billingState("invoices", "Paid"), "PAID");
  assert.equal(billingState("invoices", "provider-secret"), "OTHER");
  assert.equal(billingState("subscriptions", "PAST_DUE"), "PAST_DUE");
  const path = billingPath("invoices", {
    ...billingDefaults,
    start: "2024-02-29",
    end: "2024-02-29",
    status: "PAID",
  }).path!;
  const url = new URL(path, "https://example.test");
  assert.equal(url.pathname, "/platform/billing/invoices");
  assert.equal(url.searchParams.get("endDate"), "2024-02-29T23:59:59.999Z");
  assert.equal(url.searchParams.get("status"), "PAID");
  assert.ok(
    billingPath("subscriptions", {
      ...billingDefaults,
      organizationId: "invalid",
    }).error,
  );
});

test("platform billing rejects wrong scope, malformed amounts and unrelated cursors before display", () => {
  const organizationId = randomUUID();
  const filters = {
    ...billingDefaults,
    organizationId,
    status: "PAID",
    start: "2024-01-01",
    end: "2024-01-31",
  };
  const row = {
    id: randomUUID(),
    organizationId,
    organization: { name: "Acme" },
    createdAt: "2024-01-31T23:59:59.999Z",
    periodStart: "2023-12-01T00:00:00Z",
    periodEnd: "2024-01-01T00:00:00Z",
    status: "PAID",
    currency: "USD",
    amountDue: null,
    amountPaid: 0,
    paymentLinksMatched: true,
    creditsGranted: 100,
  };
  const raw = {
    readOnly: true,
    view: "invoices",
    appliedFilters: {
      organizationId,
      status: "PAID",
      startDate: "2024-01-01T00:00:00.000Z",
      endDate: "2024-01-31T23:59:59.999Z",
      take: 20,
    },
    nextCursor: null,
    items: [row],
  };
  const read = (data: unknown) => readBillingPage("invoices", filters, data);
  const empty = { ...raw, items: [] };
  for (const change of [
    { organizationId: randomUUID() },
    { status: "OTHER" },
    { startDate: undefined },
    { endDate: row.periodEnd },
    { take: 10 },
    { cursor: randomUUID() },
  ])
    assert.throws(() =>
      read({ ...empty, appliedFilters: { ...raw.appliedFilters, ...change } }),
    );
  assert.deepEqual(read(empty), empty);
  const cursor = randomUUID();
  const later = { ...raw, appliedFilters: { ...raw.appliedFilters, cursor } };
  assert.deepEqual(readBillingPage("invoices", filters, later, cursor), later);
  assert.throws(() =>
    readBillingPage("invoices", filters, later, randomUUID()),
  );
  const subs = {
    ...empty,
    view: "subscriptions",
    appliedFilters: { take: 20 },
  };
  assert.deepEqual(
    readBillingPage("subscriptions", billingDefaults, subs),
    subs,
  );
  assert.throws(() =>
    readBillingPage(
      "subscriptions",
      { ...billingDefaults, organizationId },
      subs,
    ),
  );
  assert.deepEqual(
    read({
      ...raw,
      items: [{ ...row, provider: "hidden", hostedInvoiceUrl: "private" }],
    }),
    raw,
  );
  for (const changes of [
    { organizationId: randomUUID() },
    { status: "OPEN" },
    { amountPaid: -1 },
    { paymentLinksMatched: undefined },
    { paymentLinksMatched: "true" },
    { createdAt: row.periodStart },
    { createdAt: "2024-02-01T00:00:00Z" },
    { status: "RAW TEXT" },
  ])
    assert.throws(() => read({ ...raw, items: [{ ...row, ...changes }] }));
  for (const change of [
    { readOnly: false },
    { view: "subscriptions" },
    { nextCursor: randomUUID() },
    { nextCursor: row.id },
    { items: [row, row] },
    {
      items: [
        { ...row, id: randomUUID(), createdAt: "2024-01-01T00:00:00Z" },
        row,
      ],
    },
    { items: Array(21).fill(row) },
  ])
    assert.throws(() => read({ ...raw, ...change }));
});

test("billing navigation rejects prior anchors and permits backtracking", () => {
  const first = randomUUID(),
    second = randomUUID();
  const page = { items: [{ id: first }], nextCursor: null };
  assert.throws(() => checkedBillingPage(page, [first, second]));
  assert.throws(() =>
    checkedBillingPage({ items: [{ at: "2024-01-01" }], nextCursor: first }, [
      first,
      second,
    ]),
  );
  assert.equal(checkedBillingPage(page, []), page);
  assert.equal(checkedBillingPage(page, [second]), page);
});

test("platform billing preserves recorded minor units without assuming a currency scale", () => {
  assert.equal(minorAmount(null, "USD"), "Unknown");
  assert.equal(minorAmount(0, "USD"), "0 US cents");
  assert.equal(minorAmount(1500, "JPY"), "1,500 minor units (JPY)");
  assert.equal(minorAmount(450, null), "450 minor units (currency unknown)");
});

test("plan history requires scoped queries and rejects leaked fields and inconsistent changes", () => {
  const organizationId = randomUUID();
  for (const q of [
    {},
    { organizationId, take: "51" },
    { organizationId, status: "ACTIVE" },
    { organizationId, cursor: "bad" },
  ])
    assert.equal(planHistoryQuery.safeParse(q).success, false);
  const page = {
    organizationId,
    take: 10,
    nextCursor: null,
    items: [
      {
        at: new Date().toISOString(),
        kind: "changed",
        name: "Team",
        previous: "Starter",
      },
    ],
  };
  assert.deepEqual(readPlanHistory(organizationId, page), page);
  const cursor = randomUUID();
  assert.throws(() => readPlanHistory(organizationId, page, cursor));
  assert.throws(() =>
    readPlanHistory(
      organizationId,
      {
        ...page,
        cursor,
        nextCursor: cursor,
        items: Array(10).fill(page.items[0]),
      },
      cursor,
    ),
  );
  assert.throws(() =>
    readPlanHistory(organizationId, { ...page, nextCursor: randomUUID() }),
  );
  assert.throws(() =>
    readPlanHistory(organizationId, {
      ...page,
      items: Array(11).fill(page.items[0]),
    }),
  );
  assert.throws(() =>
    readPlanHistory(organizationId, {
      ...page,
      items: [{ kind: "gap", at: "2000-01-01T00:00:00Z" }, page.items[0]],
    }),
  );
  assert.throws(() => readPlanHistory(randomUUID(), page));
  for (const extra of [
    { previous: null },
    { externalId: "private" },
    { payload: {} },
    { kind: "gap" },
  ])
    assert.throws(() =>
      readPlanHistory(organizationId, {
        ...page,
        items: [{ ...page.items[0], ...extra }],
      }),
    );
});

test("plan and reversal histories bind empty pages to the requested cursor and size", () => {
  const organizationId = randomUUID(),
    cursor = randomUUID();
  const empty = { organizationId, items: [], nextCursor: null, take: 10 };
  for (const read of [readPlanHistory, readCreditReversals]) {
    assert.throws(() => read(organizationId, empty, cursor));
    const later = { ...empty, cursor };
    assert.deepEqual(read(organizationId, later, cursor), later);
    assert.throws(() => read(organizationId, later, randomUUID()));
    assert.throws(() => read(organizationId, later));
    assert.throws(() => read(organizationId, { ...later, take: 20 }, cursor));
    assert.throws(() => read(organizationId, { ...empty, take: undefined }));
  }
});

test("empty failure pages must belong to the requested cursor", () => {
  const organizationId = randomUUID(),
    cursor = randomUUID();
  const empty = { organizationId, items: [], nextCursor: null };
  for (const read of [readPaymentFailures, readWebhookFailures]) {
    assert.throws(() => read(organizationId, empty, cursor));
    const later = { ...empty, cursor };
    assert.deepEqual(read(organizationId, later, cursor), later);
    assert.throws(() => read(organizationId, later, randomUUID()));
    assert.throws(() => read(organizationId, later));
  }
});
test("payment history rejects foreign, duplicate, leaking and mispaged responses", () => {
  const organizationId = randomUUID(),
    item = {
      id: randomUUID(),
      reportedAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
    };
  const page = { organizationId, items: [item], nextCursor: null };
  assert.deepEqual(readPaymentFailures(organizationId, page), page);
  for (const bad of [
    { organizationId: randomUUID() },
    { items: [item, item] },
    { items: [{ ...item, error: "private" }] },
    { nextCursor: item.id },
    {
      items: Array.from({ length: 11 }, () => ({ ...item, id: randomUUID() })),
    },
  ])
    assert.throws(() =>
      readPaymentFailures(organizationId, { ...page, ...bad }),
    );
});

test("webhook failures require exact scope and allowlisted event fields", () => {
  const org = randomUUID(),
    row = {
      id: randomUUID(),
      receivedAt: new Date().toISOString(),
      kind: "invoice.paid",
    };
  const page = { organizationId: null, items: [row], nextCursor: null };
  assert.deepEqual(readWebhookFailures(null, page), page);
  assert.throws(() => readWebhookFailures(org, page));
  for (const invalid of [
    { items: [row, row] },
    { items: [{ ...row, error: "private" }] },
    { items: [{ ...row, kind: "unexpected" }] },
    { nextCursor: row.id },
    { organizationId: org },
  ])
    assert.throws(() => readWebhookFailures(null, { ...page, ...invalid }));
});

test("webhook history rejects foreign, leaked and inconsistent pages", () => {
  const organizationId = randomUUID();
  const item = {
    id: randomUUID(),
    eventId: randomUUID(),
    kind: "invoice.paid",
    recordedAt: new Date().toISOString(),
    outcome: "FAILED",
  };
  const page = { organizationId, items: [item], nextCursor: null };
  assert.deepEqual(readWebhookAttempts(organizationId, page), page);
  const invoiceId = randomUUID();
  const filtered = { ...page, outcome: "FAILED" };
  const readFailed = (value: unknown) =>
    readWebhookAttempts(organizationId, value, undefined, undefined, "FAILED");
  assert.deepEqual(readFailed(filtered), filtered);
  assert.throws(() => readFailed(page));
  assert.throws(() =>
    readFailed({ ...filtered, items: [{ ...item, outcome: "APPLIED" }] }),
  );
  assert.throws(() =>
    readFailed({ ...filtered, items: [], outcome: "IGNORED" }),
  );
  assert.throws(() => readWebhookAttempts(organizationId, filtered));
  const empty = { ...page, items: [] };
  assert.throws(() => readWebhookAttempts(organizationId, empty, item.eventId));
  const eventPage = { ...page, eventId: item.eventId };
  const cursor = randomUUID();
  const older = { ...eventPage, cursor };
  const readOlder = (raw: unknown) =>
    readWebhookAttempts(
      organizationId,
      raw,
      item.eventId,
      undefined,
      undefined,
      cursor,
    );
  assert.deepEqual(readOlder(older), older);
  for (const invalid of [
    eventPage,
    { ...older, cursor: randomUUID() },
    { ...older, items: [], eventId: randomUUID() },
    { ...older, items: [{ ...item, eventId: randomUUID() }] },
  ])
    assert.throws(() => readOlder(invalid));
  assert.throws(() => readWebhookAttempts(organizationId, older, item.eventId));
  const bound = { ...page, invoiceId };
  const readInvoice = (value: unknown) =>
    readWebhookAttempts(organizationId, value, undefined, invoiceId);
  assert.deepEqual(readInvoice(bound), bound);
  assert.throws(() => readWebhookAttempts(organizationId, bound));
  for (const invalid of [
    page,
    { ...bound, invoiceId: randomUUID() },
    { ...bound, organizationId: randomUUID() },
    { ...bound, items: [{ ...item, kind: "credits.refunded" }] },
    {
      ...bound,
      items: [item, { ...item, id: randomUUID(), eventId: randomUUID() }],
    },
  ])
    assert.throws(() => readInvoice(invalid));
  assert.throws(() => readWebhookAttempts(null, page));
  assert.deepEqual(
    readWebhookAttempts(organizationId, eventPage, item.eventId),
    eventPage,
  );
  assert.throws(() => readWebhookAttempts(organizationId, page, randomUUID()));
  for (const invalid of [
    { items: [item, item] },
    { nextCursor: item.id },
    { items: [{ ...item, error: "private" }] },
    { items: [{ ...item, outcome: "PAID" }] },
  ])
    assert.throws(() =>
      readWebhookAttempts(organizationId, { ...page, ...invalid }),
    );
});

test("refund and expiry filters bind both empty and populated reversal pages", () => {
  const organizationId = randomUUID();
  const page = {
    organizationId,
    kind: "credits.refunded",
    take: 10,
    items: [],
    nextCursor: null,
  };
  const read = (data: unknown) =>
    readReversalSummary(organizationId, data, [], "credits.refunded");
  assert.throws(() => read({ ...page, kind: undefined }));
  assert.throws(() => read({ ...page, kind: "credits.expired" }));
  assert.throws(() => readReversalSummary(organizationId, page, []));
  assert.equal(read(page).matched, 0);
  const item = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    kind: "credits.expired",
    creditsRemoved: 8,
  };
  assert.throws(() => read({ ...page, items: [item] }));
  assert.equal(
    read({ ...page, items: [{ ...item, kind: "credits.refunded" }] }).refunds,
    8,
  );
});

test("credit reversals reject foreign, duplicate, zero and private fields", () => {
  const organizationId = randomUUID();
  const row = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    kind: "credits.expired",
    creditsRemoved: 5,
  };
  const page = { organizationId, take: 10, items: [row], nextCursor: null };
  assert.deepEqual(readCreditReversals(organizationId, page), page);
  assert.throws(() =>
    readCreditReversals(organizationId, { ...page, cursor: row.id }, row.id),
  );
  assert.throws(() => readCreditReversals(randomUUID(), page));
  for (const invalid of [
    { items: [row, row] },
    { nextCursor: row.id },
    ...[
      { creditsRemoved: 0 },
      { creditsRemoved: -1 },
      { kind: "invoice.paid" },
      { externalId: "private" },
    ].map((fields) => ({ items: [{ ...row, ...fields }] })),
  ])
    assert.throws(() =>
      readCreditReversals(organizationId, { ...page, ...invalid }),
    );
});

test("reversal summaries separate verified credits from unknowns and reject stale or unordered rows", () => {
  const organizationId = randomUUID(),
    receivedAt = "2026-01-01T00:00:00.000Z";
  const items = [
    "credits.refunded",
    "credits.expired",
    "credits.refunded",
    "credits.refunded",
  ].map((kind, i) => ({
    kind,
    receivedAt: new Date(Date.parse(receivedAt) - i * 1000).toISOString(),
    id: randomUUID(),
    creditsRemoved: [10, 5, null, 7][i],
  }));
  const page = { organizationId, take: 10, items, nextCursor: null };
  assert.deepEqual(readReversalSummary(organizationId, page, []), {
    ...page,
    matched: 3,
    unmatched: 1,
    refunds: 17,
    expired: 5,
  });
  for (const rows of [[], [items[2]]]) {
    const result = readReversalSummary(
      organizationId,
      { ...page, items: rows },
      [],
    );
    assert.equal(result.refunds, null);
    assert.equal(result.expired, null);
  }
  assert.throws(() => readReversalSummary(randomUUID(), page, []));
  assert.throws(() =>
    readReversalSummary(organizationId, { ...page, cursor: items[1].id }, [
      items[1].id,
    ]),
  );
  assert.throws(() =>
    readReversalSummary(
      organizationId,
      { ...page, items: [...items].reverse() },
      [],
    ),
  );
  const tied = items
    .map((row) => ({ ...row, receivedAt }))
    .sort((a, b) => (a.id > b.id ? -1 : 1));
  assert.equal(
    readReversalSummary(organizationId, { ...page, items: tied }, []).matched,
    3,
  );
  assert.throws(() =>
    readReversalSummary(organizationId, { ...page, items: tied.reverse() }, []),
  );
});
