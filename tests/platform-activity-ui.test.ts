import { monthlyListPrice } from "../packages/core/billing";
import {
  parseActivePrices,
  priceCutoffs,
  parsePriceHistory,
  parseOpeningPrices,
} from "../packages/core/platform-activity";
import {
  compareProviderCosts,
  compareProviderFailures,
  providerOutcomeTotals,
  parseProviders,
} from "../packages/core/platform-providers";
import {
  monthlyPaymentsCsv,
  activePriceCsv,
  priceHistoryCsv,
  openingPriceCsv,
  dailyActivityCsv,
  paymentCsv,
  providerCsv,
} from "../packages/core/platform-report-csv";
import test from "node:test";
import assert from "node:assert/strict";
import {
  activityRange,
  paymentMonthStarts,
  parseMonthlyPayments,
  monthlyPaymentTrend,
  adjacentActivityRange,
  parseCreditActivity,
  parseFailureActivity,
  parseUserActivity,
  parseCancellationActivity,
  compareChurn,
  formatActivityRate,
  paymentCurrencies,
  parsePaymentActivity,
  comparePaymentPeriods,
  paymentSummary,
  comparePaymentAverages,
  parsePublishedActivity,
  parsePublishingActivity,
  parseActivity,
  parseRenderActivity,
  recentDays,
} from "../packages/core/platform-activity";
const range = { start: "2024-02-28", end: "2024-02-29" };
test("adjacent periods preserve inclusive UTC widths without overlaps or future days", () => {
  const next = { start: "2024-03-01", end: "2024-03-02" };
  assert.deepEqual(adjacentActivityRange(range, 1), next);
  assert.deepEqual(adjacentActivityRange(next, -1), range);
  assert.deepEqual(
    adjacentActivityRange({ start: "2024-01-01", end: "2024-01-01" }, -1),
    { start: "2023-12-31", end: "2023-12-31" },
  );
  assert.equal(
    adjacentActivityRange({ start: "0001-01-01", end: "0001-01-02" }, -1),
    null,
  );
  assert.equal(
    adjacentActivityRange({ start: "2024-01-01", end: "2024-04-01" }, -1),
    null,
  );
  const current = recentDays(90);
  assert.equal(adjacentActivityRange(current, 1), null);
  assert.deepEqual(
    adjacentActivityRange(adjacentActivityRange(current, -1)!, 1),
    current,
  );
});
const row = { day: range.start, users: 0, organizations: 2, content: 3 };
const last = { ...row, day: range.end };
test("inclusive UTC ranges handle leap years and cap at 90 days", () => {
  assert.ok(activityRange.safeParse(recentDays(90)).success);
  assert.ok(
    activityRange.safeParse({ start: "2024-01-01", end: "2024-03-30" }).success,
  );
  assert.ok(
    !activityRange.safeParse({ start: "2024-01-01", end: "2024-03-31" })
      .success,
  );
  assert.ok(
    !activityRange.safeParse({ ...range, start: "0000-01-01" }).success,
  );
});
test("daily chart validates dates, counts and aggregate-only fields", () => {
  const read = (days: unknown[]) =>
    parseActivity({ readOnly: true, days }, range);
  assert.deepEqual(read([row, last]), [row, last]);
  for (const bad of [
    [last, row],
    [row],
    [row, row],
    [row, { ...last, users: -1 }],
    [row, { ...last, content: 1.1 }],
    [row, { ...last, email: "private" }],
  ])
    assert.throws(() => read(bad));
});

test("render totals reject unsafe sums without adding the undated count", () => {
  for (const field of ["succeeded", "failed", "canceled"]) {
    const first = {
      day: range.start,
      succeeded: 0,
      failed: 0,
      canceled: 0,
      [field]: Number.MAX_SAFE_INTEGER,
    };
    const end = { day: range.end, succeeded: 0, failed: 0, canceled: 0 };
    const report = { readOnly: true, days: [first, end], undatedAllTime: 1 };
    assert.deepEqual(parseRenderActivity(report, range), report);
    const overflow = { ...report, days: [first, { ...end, [field]: 1 }] };
    assert.throws(() => parseRenderActivity(overflow, range), /safe precision/);
    assert.throws(
      () => dailyActivityCsv(overflow, range, "render-activity"),
      /safe precision/,
    );
  }
});

test("render counts require complete days and a separate undated total", () => {
  const first = { day: range.start, succeeded: 2, failed: 0, canceled: 1 };
  const end = { ...first, day: range.end };
  const response = { readOnly: true, days: [first, end], undatedAllTime: 0 };
  assert.deepEqual(parseRenderActivity(response, range), response);
  for (const bad of [
    { undatedAllTime: -1 },
    { undatedAllTime: undefined },
    { days: [first, first] },
    { days: [first, { ...end, failed: 0.5 }] },
    { days: [first, { ...end, outputKey: "private" }] },
  ])
    assert.throws(() => parseRenderActivity({ ...response, ...bad }, range));
});

test("publishing series reject missing statuses, private fields and invalid day sequences", () => {
  const first = {
    day: range.start,
    confirmed: 2,
    rejected: 1,
    blocked: 0,
    reserved: 1,
    submitting: 0,
    unknown: 1,
  };
  const last = { ...first, day: range.end };
  const read = (days: unknown[]) =>
    parsePublishingActivity({ readOnly: true, days }, range);
  assert.deepEqual(read([first, last]), [first, last]);
  for (const bad of [
    first,
    { ...last, unknown: undefined },
    { ...last, confirmed: -1 },
    { ...last, blocked: 0.5 },
    { ...last, providerPostId: "secret" },
  ])
    assert.throws(() => read([first, bad]));
});

test("invoice averages weight invoices, retain measured zero and compare before rounding", () => {
  const day = (amount: number, invoices: number) => ({
    amount,
    invoices,
    other: 3,
    incomplete: 1,
    day: "2024-01-01",
  });
  assert.deepEqual(paymentSummary([day(0, 0)]), {
    average: "Unavailable",
    recordedDays: 0,
  });
  assert.deepEqual(paymentSummary([day(0, 1), day(0, 0)]), {
    average: "0.00",
    recordedDays: 1,
  });
  assert.deepEqual(paymentSummary([day(100, 1), day(200, 3)]), {
    average: "75.00",
    recordedDays: 2,
  });
  const delta = (a: ReturnType<typeof day>, b: ReturnType<typeof day>) =>
    comparePaymentAverages([a], [b])[1].change;
  assert.equal(delta(day(2, 3), day(1, 3)), "+0.33");
  assert.equal(delta(day(1, 3), day(2, 3)), "-0.33");
  assert.equal(delta(day(1, 1000), day(0, 1)), "Up <0.01");
  assert.equal(delta(day(0, 1), day(1, 1000)), "Down <0.01");
  assert.equal(delta(day(0, 0), day(0, 1)), "Unavailable");
  assert.equal(
    delta(day(Number.MAX_SAFE_INTEGER, 3), day(Number.MAX_SAFE_INTEGER - 1, 3)),
    "+0.33",
  );
});

test("payment rows preserve currency, date order and exact range totals", () => {
  const query = { ...range, currency: "USD" };
  const first = {
    day: range.start,
    amount: 0,
    invoices: 1,
    incomplete: 0,
    other: 0,
  };
  const second = { ...first, day: range.end, amount: 100 };
  const body = { readOnly: true, currency: "USD", days: [first, second] };
  assert.deepEqual(parsePaymentActivity(body, query), body.days);
  const prior = [
    { ...first, day: "2024-02-26", amount: 120, incomplete: 1 },
    { ...first, day: "2024-02-27" },
  ];
  assert.deepEqual(
    comparePaymentPeriods(body.days, prior).map((r) => r.change),
    [0, -20, 0, -1],
  );
  assert.throws(() => comparePaymentPeriods(body.days, prior.slice(1)));
  assert.throws(() => comparePaymentPeriods(body.days, body.days));
  for (const bad of [
    { currency: "EUR" },
    { days: [second, first] },
    { days: [first, { ...second, invoices: 0 }] },
    { days: [first, { ...second, amount: -1 }] },
    { days: [{ ...first, amount: Number.MAX_SAFE_INTEGER }, second] },
    { externalInvoiceId: "private" },
  ])
    assert.throws(() => parsePaymentActivity({ ...body, ...bad }, query));
});

test("cancellation history requires a coherent cohort and complete dates", () => {
  const first = { day: range.start, scheduled: 1, withdrawn: 0, ended: 0 };
  const second = { ...first, day: range.end };
  const body = {
    readOnly: true,
    activeAtStart: 0,
    activeAtEnd: 0,
    unknownAtEnd: 0,
    canceledAtEnd: 0,
    unclassified: 0,
    days: [first, second],
  };
  assert.deepEqual(parseCancellationActivity(body, range), body);
  for (const invalid of [
    { days: [second, first] },
    { days: [first] },
    { canceledAtEnd: 1 },
    { activeAtEnd: 1 },
    { unknownAtEnd: 1 },
    { unknownAtEnd: -1 },
    { unclassified: -1 },
    { payload: {} },
    { days: [first, { ...second, ended: 0.5 }] },
  ])
    assert.throws(() =>
      parseCancellationActivity({ ...body, ...invalid }, range),
    );
});

test("published items deduplicate across days and reject inconsistent range totals", () => {
  const counts = { items: 1, revisions: 1, confirmations: 2 };
  const data = {
    readOnly: true,
    days: [
      { day: range.start, ...counts },
      { day: range.end, ...counts },
    ],
    totals: { ...counts, confirmations: 4 },
  };
  assert.deepEqual(parsePublishedActivity(data, range), data);
  for (const invalid of [
    { totals: counts },
    { totals: { items: 2, revisions: 1, confirmations: 4 } },
    { totals: { items: 1, revisions: 3, confirmations: 4 } },
    { days: data.days.slice().reverse() },
    { organizationId: "private" },
  ])
    assert.throws(() => parsePublishedActivity({ ...data, ...invalid }, range));
});

test("credit settlement totals preserve zero and reject unsafe, negative or extra values", () => {
  const days = [range.start, range.end].map((day) => ({
    day,
    consumed: 0,
    released: 3,
    granted: 12,
    removed: 2,
  }));
  assert.deepEqual(parseCreditActivity({ readOnly: true, days }, range), days);
  for (const extra of [
    { consumed: -1 },
    { released: 0.5 },
    { granted: -1 },
    { removed: 0.5 },
    { removed: undefined },
    { granted: Number.MAX_SAFE_INTEGER },
    { removed: Number.MAX_SAFE_INTEGER },
    { reference: "private" },
    { day: range.end },
  ])
    assert.throws(() =>
      parseCreditActivity(
        { readOnly: true, days: [{ ...days[0], ...extra }, days[1]] },
        range,
      ),
    );
  assert.throws(() =>
    parseCreditActivity(
      {
        readOnly: true,
        days: days.map((d) => ({ ...d, consumed: Number.MAX_SAFE_INTEGER })),
      },
      range,
    ),
  );
});
test("failed job series requires complete days and nonnegative integer counts", () => {
  const days = [range.start, range.end].map((day) => ({
    day,
    text: 2,
    media: 0,
    renders: 1,
  }));
  assert.deepEqual(parseFailureActivity({ readOnly: true, days }, range), days);
  for (const invalid of [
    [],
    days.slice(0, 1),
    days.slice().reverse(),
    days.map((d) => ({ ...d, media: -1 })),
    days.map((d) => ({ ...d, error: "hidden" })),
  ])
    assert.throws(() =>
      parseFailureActivity({ readOnly: true, days: invalid }, range),
    );
});
test("distinct audited users fit the busiest day and the sum of daily counts", () => {
  const days = [range.start, range.end].map((day) => ({ day, users: 2 }));
  for (const uniqueUsers of [2, 3, 4])
    assert.equal(
      parseUserActivity({ readOnly: true, days, uniqueUsers }, range)
        .uniqueUsers,
      uniqueUsers,
    );
  for (const uniqueUsers of [1, 5, 2.5])
    assert.throws(() =>
      parseUserActivity({ readOnly: true, days, uniqueUsers }, range),
    );
});

test("ADMIN-01AC: payment CSV limits output to verified dates, amounts and counts", () => {
  const days = [range.start, range.end].map((day) => ({
    day,
    invoices: 1,
    amount: 0,
    other: 2,
    incomplete: 1,
  }));
  const raw = { readOnly: true, currency: "USD", days };
  assert.equal(
    paymentCsv(raw, range, "USD").split("\r\n")[1],
    "2024-02-28,USD,1,0,2,1",
  );
  for (const bad of [
    { ...raw, currency: "=1" },
    { ...raw, days: [days[1], days[0]] },
    { ...raw, secret: "private" },
  ])
    assert.throws(() => paymentCsv(bad, range, "USD"));
  assert.throws(() => paymentCsv(raw, range, "INR"));
});
test("ADMIN-01AC: provider CSV separates reported and estimated costs and rejects free text", () => {
  const text = {
    provider: "primary",
    total: 1,
    succeeded: 1,
    failed: 0,
    canceled: 0,
    inProgress: 0,
    unknown: 0,
    unpriced: 0,
    costUsd: 0,
  };
  const raw = {
    readOnly: true,
    range,
    groups: [
      text,
      { ...text, provider: "openai", costUsd: 0.5 },
      { ...text, provider: "fallback", unpriced: 1, costUsd: null },
    ],
  };
  const lines = providerCsv(raw, range).split("\r\n");
  assert.ok(lines[1].endsWith(",0,"));
  assert.ok(lines[2].endsWith(",,0.5"));
  assert.ok(lines[3].endsWith(",1,,"));
  assert.throws(() =>
    providerCsv({ ...raw, groups: [{ ...text, provider: "=1+1" }] }, range),
  );
  assert.throws(() => providerCsv(raw, { ...range, start: range.end }));
});

test("ADMIN-01AD: export UTC activity with distinct totals, churn cohort and excluded undated jobs", () => {
  const series = (fields: Record<string, number>) => ({
    readOnly: true,
    days: [range.start, range.end].map((day) => ({ day, ...fields })),
  });
  const users = { ...series({ users: 2 }), uniqueUsers: 3 };
  assert.ok(
    dailyActivityCsv(users, range, "user-activity").endsWith("range,,3\r\n"),
  );
  const published = {
    ...series({ items: 1, revisions: 1, confirmations: 2 }),
    totals: { items: 1, revisions: 2, confirmations: 4 },
  };
  assert.ok(
    dailyActivityCsv(published, range, "published-activity").endsWith(
      "range,,1,2,4\r\n",
    ),
  );
  const churn = {
    ...series({ scheduled: 1, withdrawn: 0, ended: 1 }),
    activeAtStart: 10,
    activeAtEnd: 7,
    unknownAtEnd: 2,
    canceledAtEnd: 1,
    unclassified: 3,
  };
  assert.ok(
    dailyActivityCsv(churn, range, "cancellation-activity").endsWith(
      "range,,2,0,2,10,1,3,7,2\r\n",
    ),
  );
  const renders = {
    ...series({ succeeded: 2, failed: 0, canceled: 1 }),
    undatedAllTime: 4,
  };
  assert.ok(
    dailyActivityCsv(renders, range, "render-activity").endsWith(
      "range,,4,0,2,4\r\n",
    ),
  );
  assert.ok(
    dailyActivityCsv(
      series({ consumed: 3, released: 4, granted: 9, removed: 1 }),
      range,
      "credit-activity",
    ).endsWith("range,,6,8,18,2\r\n"),
  );
  assert.ok(
    dailyActivityCsv(
      series({ text: 1, media: 2, renders: 3 }),
      range,
      "failure-activity",
    ).endsWith("range,,2,4,6\r\n"),
  );
  assert.ok(
    dailyActivityCsv(
      series({ users: 3, organizations: 2, content: 1 }),
      range,
      "activity",
    ).endsWith("range,,6,4,2\r\n"),
  );
  assert.throws(() =>
    dailyActivityCsv({ ...users, privateId: "secret" }, range, "user-activity"),
  );
  assert.throws(() =>
    dailyActivityCsv(users, { ...range, start: range.end }, "user-activity"),
  );
  assert.throws(() =>
    dailyActivityCsv(
      series({ users: Number.MAX_SAFE_INTEGER, organizations: 0, content: 0 }),
      range,
      "activity",
    ),
  );
});

test("currency breakdown preserves known zero and rejects duplicate, unsafe or private rows", () => {
  const row = { currency: "JPY", invoices: 1, amount: 0 };
  const parse = (items: unknown[]) =>
    paymentCurrencies.parse({ range, items, readOnly: true });
  assert.deepEqual(parse([row]).items, [row]);
  for (const items of [
    [row, row],
    [{ ...row, amount: 2 ** 53 }],
    [{ ...row, invoices: 0 }],
    [{ ...row, currency: "usd" }],
    [{ ...row, externalId: "private" }],
    [{ ...row, amount: -1 }],
  ])
    assert.throws(() => parse(items));
});

test("audited user comparisons require the exact preceding UTC days even at zero", () => {
  const prior = adjacentActivityRange(range, -1)!;
  const raw = {
    readOnly: true,
    uniqueUsers: 0,
    days: [prior.start, prior.end].map((day) => ({ day, users: 0 })),
  };
  assert.equal(parseUserActivity(raw, prior).uniqueUsers, 0);
  assert.throws(() => parseUserActivity(raw, range));
  assert.throws(() => parseUserActivity({ ...raw, uniqueUsers: 1 }, prior));
  assert.throws(() =>
    parseUserActivity({ ...raw, actorId: "unexpected" }, prior),
  );
});

test("previous job and publication reports reject unsafe sums and mismatched windows", () => {
  const prior = adjacentActivityRange(range, -1)!;
  const dates = [prior.start, prior.end];
  for (const field of ["text", "media", "renders"]) {
    const days = dates.map((day) => ({
      day,
      text: 0,
      media: 0,
      renders: 0,
      [field]: Number.MAX_SAFE_INTEGER,
    }));
    assert.throws(() => parseFailureActivity({ readOnly: true, days }, prior));
  }
  const totals = { items: 1, revisions: 1, confirmations: 2 };
  const days = dates.map((day) => ({ day, ...totals, confirmations: 1 }));
  assert.deepEqual(
    parsePublishedActivity({ readOnly: true, days, totals }, prior).totals,
    totals,
  );
  assert.throws(() =>
    parsePublishedActivity({ readOnly: true, days, totals }, range),
  );
  assert.throws(() =>
    parsePublishedActivity(
      {
        readOnly: true,
        days: days.map((row) => ({
          ...row,
          confirmations: Number.MAX_SAFE_INTEGER,
        })),
        totals,
      },
      prior,
    ),
  );
});

test("unsafe publishing and cancellation footers are rejected before rendering", () => {
  const dates = [range.start, range.end];
  const publishing = {
    readOnly: true,
    days: dates.map((day) => ({
      day,
      confirmed: 1,
      rejected: 0,
      blocked: 0,
      reserved: 0,
      submitting: 0,
      unknown: 1,
    })),
  };
  const cancellation = {
    readOnly: true,
    activeAtStart: 0,
    activeAtEnd: 0,
    unknownAtEnd: 0,
    canceledAtEnd: 0,
    unclassified: 0,
    days: dates.map((day) => ({ day, scheduled: 1, withdrawn: 0, ended: 0 })),
  };
  assert.deepEqual(parsePublishingActivity(publishing, range), publishing.days);
  assert.deepEqual(
    parseCancellationActivity(cancellation, range),
    cancellation,
  );
  publishing.days[0].unknown = Number.MAX_SAFE_INTEGER;
  cancellation.days[0].scheduled = Number.MAX_SAFE_INTEGER;
  assert.throws(
    () => parsePublishingActivity(publishing, range),
    /safe precision/,
  );
  assert.throws(
    () => parseCancellationActivity(cancellation, range),
    /safe precision/,
  );
});

test("new records reject unsafe sums before comparing periods", () => {
  for (const field of ["users", "organizations", "content"]) {
    const days = [range.start, range.end].map((day) => ({
      day,
      users: 0,
      organizations: 0,
      content: 0,
      [field]: Number.MAX_SAFE_INTEGER,
    }));
    assert.throws(
      () => parseActivity({ readOnly: true, days }, range),
      /safe precision/,
    );
  }
});
test("provider comparisons distinguish absent rows, missing costs and zero regardless of order", () => {
  const groups = (pairs: [string, number | null][]) =>
    parseProviders(
      {
        readOnly: true,
        range,
        groups: pairs.map(([provider, costUsd]) => ({
          provider,
          costUsd,
          total: 1,
          succeeded: 1,
          failed: 0,
          canceled: 0,
          inProgress: 0,
          unknown: 0,
          unpriced: costUsd === null ? 1 : 0,
        })),
      },
      range,
    );
  const current = groups([
    ["openai", 0],
    ["primary", 1.5],
    ["otherText", 0],
    ["fallback", null],
  ]);
  const prior = groups([
    ["primary", 1],
    ["fallback", 0],
    ["otherMedia", 2],
    ["openai", 0.5],
  ]);
  assert.deepEqual(compareProviderCosts(current, prior), [
    { label: "Estimated text / Primary", prior: 1, applied: 1.5, change: 0.5 },
    {
      label: "Estimated text / Fallback",
      prior: 0,
      applied: null,
      change: null,
    },
    {
      label: "Estimated text / Other text AI",
      prior: undefined,
      applied: 0,
      change: null,
    },
    { label: "Reported media / OpenAI", prior: 0.5, applied: 0, change: -0.5 },
    {
      label: "Reported media / Other media",
      prior: 2,
      applied: undefined,
      change: null,
    },
  ]);
  assert.deepEqual(compareProviderCosts([], []), []);
  assert.equal(compareProviderCosts(prior, current)[1].change, null);
  assert.equal(compareProviderCosts(current, current)[3].change, 0);
});

test("churn compares independent opening cohorts in percentage points with missing and zero rates", () => {
  const group = (activeAtStart: number, canceledAtEnd: number) => ({
    activeAtStart,
    canceledAtEnd,
    activeAtEnd: activeAtStart - canceledAtEnd,
    unknownAtEnd: 0,
    unclassified: 1,
  });
  const rate = (a: ReturnType<typeof group>, b: ReturnType<typeof group>) =>
    compareChurn(a, b).at(-1);
  assert.deepEqual(rate(group(4, 1), group(2, 1)), {
    label: "Churn rate",
    prior: "50%",
    applied: "25%",
    change: "-25 pp",
  });
  assert.equal(rate(group(3, 1), group(4, 1))?.change, "+8.33 pp");
  assert.equal(rate(group(2, 0), group(3, 0))?.change, "0 pp");
  assert.equal(rate(group(20000, 1), group(1, 0))?.change, "Up <0.01 pp");
  assert.equal(rate(group(1, 0), group(20000, 1))?.change, "Down <0.01 pp");
  assert.equal(formatActivityRate(0.000001), "<0.01%");
  assert.equal(formatActivityRate(0.999999), ">99.99%");
  for (const row of [
    rate(group(0, 0), group(1, 0)),
    rate(group(1, 0), group(0, 0)),
  ])
    assert.equal(row?.change, "Unavailable");
});

test("provider failure comparisons separate unresolved outcomes, missing groups and measured zero", () => {
  const primary = {
    provider: "primary" as const,
    total: 4,
    succeeded: 2,
    failed: 1,
    unknown: 1,
    canceled: 0,
    inProgress: 0,
    unpriced: 4,
    costUsd: null,
  };
  const media = {
    ...primary,
    provider: "openai" as const,
    succeeded: 0,
    failed: 0,
    canceled: 1,
    inProgress: 2,
  };
  const prior = [media, { ...primary, failed: 0, succeeded: 3 }];
  const current = [primary, { ...media, failed: 1, inProgress: 1 }];
  const rows = compareProviderFailures(current, prior);
  assert.deepEqual(rows.slice(0, 3), [
    { label: "Text AI / Primary / Failures", prior: 0, applied: 1, change: 1 },
    { label: "Text AI / Primary / Resolved", prior: 3, applied: 3, change: 0 },
    {
      label: "Text AI / Primary / Failure rate",
      prior: "0%",
      applied: "33.33%",
      change: "+33.33 pp",
    },
  ]);
  assert.deepEqual(rows[5], {
    label: "Media / OpenAI / Failure rate",
    prior: "Unavailable",
    applied: "100%",
    change: "Unavailable",
  });
  assert.equal(compareProviderFailures(prior, current)[2].change, "-33.33 pp");
  assert.equal(compareProviderFailures([], current)[0].applied, "No records");
  assert.equal(compareProviderFailures(current, [])[0].change, "Unavailable");
  assert.deepEqual(compareProviderFailures([], []), []);
});

test("monthly payments bind all twelve UTC months, totals and currency", () => {
  const query = { end: "2024-02-29", currency: "USD" };
  const dates = paymentMonthStarts(query.end);
  assert.deepEqual(
    [dates.length, dates[0], dates[11]],
    [12, "2023-03-01", "2024-02-01"],
  );
  assert.equal(paymentMonthStarts("0001-01-01").length, 1);
  const months = dates.map((day) => ({
    day,
    invoices: 1,
    amount: 0,
    other: 0,
    incomplete: 0,
  }));
  const raw = { ...query, months, readOnly: true };
  assert.deepEqual(parseMonthlyPayments(raw, query), months);
  const lines = monthlyPaymentsCsv(raw, query).split("\r\n");
  assert.equal(lines.length, 14);
  assert.equal(lines[1], "2024-02,2024-02-29,USD,1,0,0,0");
  assert.equal(lines[12], "2023-03,2024-02-29,USD,1,0,0,0");
  assert.equal(lines[13], "");
  assert.equal(months[0].day, "2023-03-01");
  for (const patch of [
    { end: "2024-02-28" },
    { currency: "EUR" },
    { months: months.slice(1) },
    { months: [months[1], ...months.slice(1)] },
    {
      months: months.map((row) => ({
        ...row,
        amount: Number.MAX_SAFE_INTEGER,
      })),
    },
    { months: months.map((row) => ({ ...row, amount: 1, invoices: 0 })) },
    { privateId: "hidden" },
  ]) {
    assert.throws(() => parseMonthlyPayments({ ...raw, ...patch }, query));
    assert.throws(() => monthlyPaymentsCsv({ ...raw, ...patch }, query));
  }
});

test("monthly list evidence requires a single flat monthly unit and retains zero", () => {
  const recurring = {
    interval: "month",
    interval_count: 1,
    usage_type: "licensed",
  };
  const price = {
    billing_scheme: "per_unit",
    currency: "inr",
    recurring,
    unit_amount: 0,
    unit_amount_decimal: "0.00",
  };
  assert.deepEqual(monthlyListPrice({ price, quantity: 1 }), {
    currency: "INR",
    minor: 0,
  });
  for (const patch of [
    { unit_amount_decimal: "0.001" },
    { unit_amount: -1 },
    { billing_scheme: "tiered" },
    { recurring: { ...recurring, interval: "year" } },
    { recurring: { ...recurring, usage_type: "metered" } },
    { transform_quantity: {} },
  ])
    assert.equal(
      monthlyListPrice({ price: { ...price, ...patch }, quantity: 1 }),
      undefined,
    );
  assert.equal(monthlyListPrice({ price, quantity: 2 }), undefined);
});
test("opening price report isolates currencies, missing prices and date ranges", () => {
  const range = { start: "2001-02-01", end: "2001-02-03" };
  const row = {
    currency: "INR",
    workspaces: 2,
    canceled: 1,
    openingMinor: 100,
    canceledMinor: 50,
    pastDue: 0,
    unpaid: 0,
    paused: 0,
    trialing: 0,
    otherOpeningMinor: 0,
    movement: {
      retained: 1,
      increases: 0,
      decreases: 1,
      unchanged: 0,
      upgrades: 0,
      downgrades: 0,
      sameTier: 0,
      missingPrices: 0,
      changedCurrency: 0,
      comparableOpeningMinor: 50,
      comparableClosingMinor: 30,
      increaseMinor: 0,
      decreaseMinor: 20,
    },
  };
  const report = {
    range,
    readOnly: true,
    items: [row, { ...row, currency: "USD" }],
  };
  assert.equal(parseOpeningPrices(report, range).length, 2);
  const mixed = {
    ...row,
    workspaces: 6,
    openingMinor: 190,
    pastDue: 1,
    unpaid: 1,
    paused: 1,
    trialing: 1,
    otherOpeningMinor: 90,
  };
  assert.match(
    openingPriceCsv({ ...report, items: [mixed] }, range),
    /,1,1,1,1,90\r\n$/,
  );
  for (const otherOpeningMinor of [null, 89, 91])
    assert.throws(() =>
      openingPriceCsv(
        { ...report, items: [{ ...mixed, otherOpeningMinor }] },
        range,
      ),
    );
  const lines = openingPriceCsv(report, range).split("\r\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[0].split(",").length, 26);
  assert.equal(
    lines[1],
    [
      range.start,
      range.end,
      "INR",
      2,
      100,
      1,
      50,
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      0,
      0,
      20,
      50,
      30,
      0,
      0,
      0,
      0,
      0,
    ].join(","),
  );
  assert.throws(() =>
    openingPriceCsv(
      { ...report, items: [{ ...row, currency: "=BAD" }] },
      range,
    ),
  );
  assert.throws(() =>
    openingPriceCsv(
      { ...report, items: [{ ...row, actorId: "private" }] },
      range,
    ),
  );
  assert.throws(() => openingPriceCsv(report, { ...range, end: "2001-02-04" }));
  assert.throws(() =>
    parseOpeningPrices(report, { ...range, end: "2001-02-04" }),
  );
  for (const patch of [
    { currency: "USD" },
    { currency: null },
    { canceledMinor: 101 },
    { pastDue: 1 },
    { paused: -1 },
    { otherOpeningMinor: 1 },
    { unpaid: 0.5 },
    { trialing: undefined },
    { movement: { ...row.movement, comparableOpeningMinor: null } },
    { movement: { ...row.movement, comparableClosingMinor: 31 } },
    {
      movement: {
        ...row.movement,
        comparableOpeningMinor: 51,
        comparableClosingMinor: 31,
      },
    },
    {
      movement: {
        ...row.movement,
        comparableOpeningMinor: 49,
        comparableClosingMinor: 29,
      },
    },
    { movement: { ...row.movement, retained: 2 } },
    { movement: { ...row.movement, decreaseMinor: 51 } },
    { movement: { ...row.movement, increases: 1 } },
    { movement: { ...row.movement, missingPrices: 1 } },
    { movement: { ...row.movement, changedCurrency: 1 } },
    { movement: { ...row.movement, decreases: 0, decreaseMinor: 0 } },
    { movement: { ...row.movement, upgrades: 1, sameTier: 1 } },
    { movement: { ...row.movement, downgrades: -1 } },
    { movement: { ...row.movement, increaseMinor: 5 } },
    { canceled: 3 },
    { actorId: "private" },
  ])
    assert.throws(() =>
      parseOpeningPrices(
        { ...report, items: [{ ...row, ...patch }, report.items[1]] },
        range,
      ),
    );
});

test("monthly comparison skips an unfinished UTC month and never assumes missing history", () => {
  const trend = (end: string, today: string) => {
    const months = paymentMonthStarts(end).map((day, i) => ({
      day,
      amount: i === 11 ? 700 : i * 10,
      invoices: i + 1,
      other: 20,
      incomplete: 1,
    }));
    const query = { end, currency: "USD" };
    return monthlyPaymentTrend(
      { ...query, months, readOnly: true },
      query,
      today,
    );
  };
  const full = trend("2024-02-29", "2024-03-01");
  assert.equal(full.partial, false);
  assert.equal(full.peak, 700);
  assert.deepEqual(full.comparison, {
    previous: "2024-01",
    current: "2024-02",
    amount: 600,
    invoices: 1,
  });
  for (const [end, today] of [
    ["2024-02-29", "2024-02-29"],
    ["2024-02-28", "2024-04-01"],
  ]) {
    const incomplete = trend(end, today);
    assert.equal(incomplete.partial, true);
    assert.deepEqual(incomplete.comparison, {
      previous: "2023-12",
      current: "2024-01",
      amount: 10,
      invoices: 1,
    });
  }
  assert.equal(trend("0001-01-31", "2024-03-01").comparison, null);
  assert.equal(trend("0001-02-04", "2024-03-01").comparison, null);
});

test("provider charts weight recorded outcomes within each workload and keep unresolved states separate", () => {
  const row = {
    provider: "primary" as const,
    total: 5,
    succeeded: 2,
    failed: 2,
    unknown: 1,
    inProgress: 0,
    canceled: 0,
    unpriced: 0,
    costUsd: 0,
  };
  const media = {
    ...row,
    provider: "openai" as const,
    succeeded: 0,
    failed: 0,
    inProgress: 3,
    canceled: 1,
  };
  const other = {
    ...row,
    provider: "fallback" as const,
    total: 1,
    succeeded: 1,
    failed: 0,
    unknown: 0,
  };
  assert.deepEqual(providerOutcomeTotals([]), []);
  assert.deepEqual(providerOutcomeTotals([media, row, other]), [
    {
      media: false,
      label: "Text AI attempts",
      total: 6,
      resolved: 5,
      failed: 2,
      unknown: 1,
      canceled: 0,
      inProgress: 0,
      failureRate: 0.4,
      coverage: 5 / 6,
    },
    {
      media: true,
      label: "Media jobs",
      total: 5,
      resolved: 0,
      failed: 0,
      unknown: 1,
      canceled: 1,
      inProgress: 3,
      failureRate: null,
      coverage: 0,
    },
  ]);
  assert.equal(providerOutcomeTotals([other])[0].failureRate, 0);
});

test("active price coverage binds the UTC cutoff and separates zero from unpriced", () => {
  const end = "2001-02-10";
  const usd = { currency: "USD", workspaces: 1, monthlyMinor: 0 };
  const eur = { currency: "EUR", workspaces: 1, monthlyMinor: 1200 };
  const report = {
    readOnly: true,
    end,
    active: 3,
    unpriced: 1,
    items: [eur, usd],
  };
  assert.deepEqual(parseActivePrices(report, end), report);
  assert.match(activePriceCsv(report, end), /USD,1,0/);
  assert.match(activePriceCsv(report, end), /EUR,1,1200/);
  assert.match(activePriceCsv(report, end), /UNPRICED,1,\s*$/);
  for (const bad of [
    { active: 2 },
    { unpriced: -1 },
    { end: "2001-02-09" },
    { items: [usd, usd] },
    { items: [eur, { ...usd, monthlyMinor: 2 ** 53 }] },
    { items: [eur, { ...usd, monthlyMinor: -1 }] },
    { items: [usd, { ...eur, organizationId: "private" }] },
    { items: [eur, { ...usd, currency: "usd" }] },
    { items: [], active: 0 },
  ])
    assert.throws(() => parseActivePrices({ ...report, ...bad }, end));
});

test("monthly subscription prices use UTC month ends and one selected cutoff", () => {
  const end = "2024-03-04",
    dates = priceCutoffs(end);
  assert.equal(dates.length, 12);
  assert.deepEqual(dates.slice(-4), [
    "2023-12-31",
    "2024-01-31",
    "2024-02-29",
    end,
  ]);
  assert.deepEqual(priceCutoffs("0001-02-28"), ["0001-01-31", "0001-02-28"]);
  const months = dates.map((end) => ({
    end,
    readOnly: true,
    active: 2,
    unpriced: 1,
    items: [{ currency: "EUR", workspaces: 1, monthlyMinor: 0 }],
  }));
  const raw = { readOnly: true, end, months };
  assert.deepEqual(parsePriceHistory(raw, end), months);
  assert.match(priceHistoryCsv(raw, end), /2024-02-29,EUR,1,0/);
  assert.match(priceHistoryCsv(raw, end), /2024-03-04,UNPRICED,1,/);
  for (const invalid of [
    months.slice(1),
    months.concat(months[0]),
    [...months].reverse(),
    [months[1], ...months.slice(1)],
    [{ ...months[0], active: 3 }, ...months.slice(1)],
  ])
    assert.throws(() => parsePriceHistory({ ...raw, months: invalid }, end));
  assert.throws(() => parsePriceHistory(raw, "2024-03-03"));
});

test("monthly coverage counts each paid invoice once and weights amounts across months", () => {
  const query = { end: "0001-02-03", currency: "USD" };
  const empty = { amount: 0, invoices: 0, other: 0, incomplete: 0 };
  const trend = (first: typeof empty, last: typeof empty) =>
    monthlyPaymentTrend(
      {
        ...query,
        readOnly: true,
        months: [
          { day: "0001-01-01", ...first },
          { day: "0001-02-01", ...last },
        ],
      },
      query,
    ).coverage;
  assert.deepEqual(
    trend(
      { ...empty, invoices: 1, amount: 100, other: 2 },
      { ...empty, invoices: 3, amount: 60, incomplete: 1 },
    ),
    {
      total: 7,
      included: 4,
      amount: 160,
      average: "40.00",
      other: 2,
      incomplete: 1,
      monthsWithPayments: 2,
    },
  );
  assert.equal(trend(empty, empty).average, "Unavailable");
  assert.equal(trend(empty, { ...empty, other: 1 }).included, 0);
  assert.equal(trend(empty, { ...empty, invoices: 1 }).average, "0.00");
  assert.throws(
    () =>
      trend(
        { ...empty, invoices: Number.MAX_SAFE_INTEGER },
        { ...empty, other: 1 },
      ),
    /precision/,
  );
});
