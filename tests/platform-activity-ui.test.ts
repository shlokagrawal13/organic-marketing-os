import test from "node:test";
import assert from "node:assert/strict";
import {
  activityRange,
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
