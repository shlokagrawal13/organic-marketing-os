import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlatformSummary } from "../apps/web/app/platform-summary-model";

const totals = {
  organizations: 2,
  erasedOrganizations: 1,
  organizationsWithActiveLegalHold: 1,
  users: 3,
  verifiedUsers: 2,
  unverifiedUsers: 1,
  activeMemberships: 4,
  subscriptions: { total: 2, active: 1 },
  credits: { totalAvailable: 0, totalReserved: 1200 },
  jobs: { ai: 0, render: 5, media: 7 },
};
const snapshot = {
  generatedAt: "2026-12-15T01:02:03.000Z",
  readOnly: true,
  totals,
};

test("platform totals project only displayed values and distinguish zero from missing counts", () => {
  const raw = {
    ...snapshot,
    token: "private",
    totals: {
      ...totals,
      email: "hidden",
      credits: { ...totals.credits, key: "hidden" },
      jobs: { ...totals.jobs, payload: "hidden" },
    },
  };
  assert.deepEqual(parsePlatformSummary(raw), snapshot);
  assert.throws(() =>
    parsePlatformSummary({
      ...snapshot,
      totals: { ...totals, credits: { totalReserved: 1200 } },
    }),
  );
});

test("platform totals reject inconsistent accounts, invalid counters and unsafe snapshots", () => {
  for (const change of [
    { users: 4 },
    { verifiedUsers: 1 },
    { unverifiedUsers: -1 },
    { erasedOrganizations: 3 },
    { organizationsWithActiveLegalHold: 3 },
    { subscriptions: { total: 0, active: 1 } },
    { activeMemberships: 0.1 },
    { jobs: { ...totals.jobs, render: Number.MAX_SAFE_INTEGER + 1 } },
    { credits: { ...totals.credits, totalReserved: "0" } },
  ])
    assert.throws(() =>
      parsePlatformSummary({ ...snapshot, totals: { ...totals, ...change } }),
    );
  assert.throws(() => parsePlatformSummary({ ...snapshot, readOnly: false }));
  assert.throws(() =>
    parsePlatformSummary({ ...snapshot, generatedAt: "today" }),
  );
});
