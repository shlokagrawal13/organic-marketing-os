import { test } from "node:test";
import assert from "node:assert/strict";
import { activeConnection } from "../apps/api/src/publication-attempts";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const READONLY_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const NOW = new Date("2026-12-29T18:00:00.000Z");

function baseConnection(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: ORG,
    provider: "YOUTUBE",
    revokedAt: null,
    refreshPendingAt: null,
    tokenExpiresAt: new Date(NOW.getTime() + 60_000),
    refreshTokenExpiresAt: new Date(NOW.getTime() + 86_400_000),
    scopes: [UPLOAD_SCOPE],
    ...overrides,
  };
}

function callActive(conn: Record<string, unknown>, org = ORG, now: Date = NOW) {
  // Cast so runtime boundary checks for malformed/missing metadata are verified too.
  return (
    activeConnection as unknown as (c: unknown, o: string, n?: Date) => void
  )(conn, org, now);
}

test("activeConnection accepts valid future grant and nullable absent refresh grant expiry", () => {
  assert.doesNotThrow(() =>
    callActive(
      baseConnection({ refreshTokenExpiresAt: new Date(NOW.getTime() + 1) }),
    ),
  );
  assert.doesNotThrow(() =>
    callActive(baseConnection({ refreshTokenExpiresAt: null })),
  );
  assert.doesNotThrow(() =>
    callActive(
      baseConnection({
        tokenExpiresAt: new Date(NOW.getTime() + 1),
        refreshTokenExpiresAt: new Date(NOW.getTime() + 1),
      }),
    ),
  );
});

test("activeConnection blocks expired or boundary refresh grant even when access token is valid", () => {
  for (const label of [
    "exact-expiry",
    "one-ms-before",
    "long-expired",
  ] as const) {
    const refreshTokenExpiresAt =
      label === "exact-expiry"
        ? new Date(NOW.getTime())
        : label === "one-ms-before"
          ? new Date(NOW.getTime() - 1)
          : new Date(NOW.getTime() - 3_600_000);
    assert.throws(
      () =>
        callActive(
          baseConnection({
            tokenExpiresAt: new Date(NOW.getTime() + 3_600_000),
            refreshTokenExpiresAt,
          }),
        ),
      /A current authorized YouTube upload connection is required\./,
      `expected rejection for ${label}`,
    );
  }
});

test("activeConnection rejects malformed or omitted expiry metadata", () => {
  const withoutField = baseConnection();
  delete (withoutField as Record<string, unknown>).refreshTokenExpiresAt;
  assert.throws(
    () => callActive(withoutField),
    /A current authorized YouTube upload connection is required\./,
  );

  for (const bad of [
    new Date(Number.NaN),
    "2099-01-01T00:00:00.000Z",
    NOW.getTime() + 86_400_000,
    {},
    false,
  ]) {
    assert.throws(
      () => callActive(baseConnection({ refreshTokenExpiresAt: bad })),
      /A current authorized YouTube upload connection is required\./,
    );
    assert.throws(
      () => callActive(baseConnection({ tokenExpiresAt: bad })),
      /A current authorized YouTube upload connection is required\./,
    );
  }

  assert.throws(
    () => callActive(baseConnection(), ORG, new Date(Number.NaN)),
    /A current authorized YouTube upload connection is required\./,
  );
});

test("activeConnection preserves existing access expiry, tenant, provider, scope, revoked, and pending checks", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["access-exact-expiry", { tokenExpiresAt: new Date(NOW.getTime()) }],
    ["access-expired", { tokenExpiresAt: new Date(NOW.getTime() - 1) }],
    ["access-null", { tokenExpiresAt: null }],
    ["wrong-tenant", { organizationId: OTHER_ORG }],
    ["wrong-provider", { provider: "INSTAGRAM" }],
    ["revoked", { revokedAt: new Date(NOW.getTime() - 1_000) }],
    ["refresh-pending", { refreshPendingAt: new Date(NOW.getTime() - 1_000) }],
    ["missing-scope", { scopes: [READONLY_SCOPE] }],
    ["empty-scopes", { scopes: [] }],
    ["malformed-scopes", { scopes: UPLOAD_SCOPE }],
  ];
  for (const [label, overrides] of cases) {
    assert.throws(
      () => callActive(baseConnection(overrides)),
      /A current authorized YouTube upload connection is required\./,
      `expected rejection for ${label}`,
    );
  }
});

test("activeConnection evaluates access and refresh boundaries against one single instant", () => {
  const exact = new Date(NOW.getTime() + 1_000);
  // 1 ms before exact instant: both pass
  assert.doesNotThrow(() =>
    callActive(
      baseConnection({ tokenExpiresAt: exact, refreshTokenExpiresAt: exact }),
      ORG,
      new Date(exact.getTime() - 1),
    ),
  );
  // At exact instant: rejected
  assert.throws(
    () =>
      callActive(
        baseConnection({ tokenExpiresAt: exact, refreshTokenExpiresAt: exact }),
        ORG,
        exact,
      ),
    /A current authorized YouTube upload connection is required\./,
  );
  // 1 ms after exact instant: rejected
  assert.throws(
    () =>
      callActive(
        baseConnection({ tokenExpiresAt: exact, refreshTokenExpiresAt: exact }),
        ORG,
        new Date(exact.getTime() + 1),
      ),
    /A current authorized YouTube upload connection is required\./,
  );
});
