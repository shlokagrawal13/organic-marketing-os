import { test } from "node:test";
import assert from "node:assert/strict";
import { assertScheduleRefreshGrantWindow } from "../apps/api/src/publication-scheduler";

const DUE_AT = new Date("2026-12-30T02:00:00.000Z");

test("assertScheduleRefreshGrantWindow allows refresh grant strictly after dueAt and nullable unknown expiry", () => {
  assert.doesNotThrow(() =>
    assertScheduleRefreshGrantWindow(new Date(DUE_AT.getTime() + 1), DUE_AT),
  );
  assert.doesNotThrow(() => assertScheduleRefreshGrantWindow(null, DUE_AT));
});

test("assertScheduleRefreshGrantWindow blocks refresh grant at or before dueAt", () => {
  for (const [label, expiry] of [
    ["one-ms-before", new Date(DUE_AT.getTime() - 1)],
    ["exact-equality", new Date(DUE_AT.getTime())],
    ["earlier", new Date(DUE_AT.getTime() - 60_000)],
  ] as const) {
    assert.throws(
      () => assertScheduleRefreshGrantWindow(expiry, DUE_AT),
      /Reconnect the channel closer to the chosen time; the stored refresh grant expires by the scheduled time\./,
      `expected rejection for ${label}`,
    );
  }
});

test("assertScheduleRefreshGrantWindow rejects omitted or malformed expiry or dueAt", () => {
  for (const bad of [
    undefined,
    new Date(Number.NaN),
    "2099-01-01T00:00:00.000Z",
    DUE_AT.getTime() + 60_000,
    {},
    false,
  ]) {
    assert.throws(
      () =>
        (
          assertScheduleRefreshGrantWindow as unknown as (
            e: unknown,
            d: Date,
          ) => void
        )(bad, DUE_AT),
      /Reconnect the channel closer to the chosen time; the stored refresh grant expires by the scheduled time\./,
    );
  }
  assert.throws(
    () =>
      assertScheduleRefreshGrantWindow(
        new Date(DUE_AT.getTime() + 60_000),
        new Date(Number.NaN),
      ),
    /Reconnect the channel closer to the chosen time; the stored refresh grant expires by the scheduled time\./,
  );
});
