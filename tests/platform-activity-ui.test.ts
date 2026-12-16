import test from "node:test";
import assert from "node:assert/strict";
import {
  activityRange,
  parseCancellationActivity,
  parsePaymentActivity,
  parsePublishedActivity,
  parsePublishingActivity,
  parseActivity,
  parseRenderActivity,
  recentDays,
} from "../packages/core/platform-activity";
const range = { start: "2024-02-28", end: "2024-02-29" };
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
    canceledAtEnd: 0,
    unclassified: 0,
    days: [first, second],
  };
  assert.deepEqual(parseCancellationActivity(body, range), body);
  for (const invalid of [
    { days: [second, first] },
    { days: [first] },
    { canceledAtEnd: 1 },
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
