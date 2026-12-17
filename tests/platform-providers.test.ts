import test from "node:test";
import assert from "node:assert/strict";
import {
  parseProviders,
  providerFailureSummary,
} from "../packages/core/platform-providers";
const range = { start: "2011-02-01", end: "2011-02-03" };
const row = {
  provider: "primary",
  total: 1,
  succeeded: 1,
  failed: 0,
  unknown: 0,
  canceled: 0,
  inProgress: 0,
  unpriced: 0,
  costUsd: 0,
};
const body = { readOnly: true, range, groups: [row] };
test("provider data distinguishes missing prices and rejects invalid counts", () => {
  assert.deepEqual(parseProviders(body, range), [row]);
  const missing = { ...row, unpriced: 1, costUsd: null };
  assert.deepEqual(parseProviders({ ...body, groups: [missing] }, range), [
    missing,
  ]);
  for (const wrong of [
    { unpriced: 1 },
    { costUsd: null },
    { costUsd: -1 },
    { costUsd: Infinity },
    { failed: 1 },
    { failed: -1 },
    { unknown: 1 },
    { succeeded: 0, canceled: 1 },
    { unpriced: 2, costUsd: null },
    { provider: "private" },
    { requestId: "secret" },
  ])
    assert.throws(() =>
      parseProviders({ ...body, groups: [{ ...row, ...wrong }] }, range),
    );
});
test("provider data rejects duplicate labels, extra fields and stale ranges", () => {
  for (const wrong of [
    { readOnly: false },
    { groups: [row, row] },
    { configuration: {} },
    { range: { ...range, end: "2011-02-04" } },
  ])
    assert.throws(() => parseProviders({ ...body, ...wrong }, range));
});

test("ADMIN-01AB: failure rates show outcome coverage and distinguish unavailable and rounded extremes", () => {
  const summary = (
    failed: number,
    succeeded: number,
    total = failed + succeeded,
  ) => providerFailureSummary({ failed, succeeded, total });
  assert.match(summary(0, 0, 2), /unavailable.*0 of 2/);
  assert.match(summary(1, 1, 5), /50%.*2 of 5/);
  assert.match(summary(0, 1), /rate: 0%/);
  assert.match(summary(1, 0), /rate: 100%/);
  assert.match(summary(1, 2), /33.3%/);
  assert.match(summary(1, 9999), /<0.1%/);
  assert.match(summary(9999, 1), />99.9%/);
});
