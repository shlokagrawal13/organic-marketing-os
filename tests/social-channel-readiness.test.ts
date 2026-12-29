import assert from "node:assert/strict";
import test from "node:test";
import { parseSocialConnections } from "../apps/web/app/publishing-settings-helpers";
import {
  classifyChannelHealth,
  extractWorkspaceIdFromBase,
  matchesChannelHealthFilter,
  nextChannelExpiryDelayMs,
  nextExpiryDelayMs,
  summarizeChannelHealth,
  type SocialChannelItem,
} from "../apps/web/app/social-channel-helpers";
import {
  isChannelEligible,
  parseChannelList,
} from "../apps/web/app/youtube-policy-review-helpers";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const FUTURE = "2026-12-29T12:05:00.000Z";
const GRANT_FUTURE = "2027-02-10T12:00:00.000Z";
const EXACT_NOW = "2026-12-29T12:00:00.000Z";
const ONE_MS_FUTURE = "2026-12-29T12:00:00.001Z";
const PAST = "2026-12-29T11:59:59.999Z";

function validRow(
  overrides: Partial<SocialChannelItem> & Record<string, unknown> = {},
) {
  return {
    id: "conn-1",
    organizationId: ORG_A,
    provider: "YOUTUBE",
    externalAccountId: "UC-CHANNEL-1",
    accountLabel: "Synthetic Channel",
    scopes: [SCOPE],
    tokenExpiresAt: FUTURE,
    refreshTokenExpiresAt: GRANT_FUTURE,
    refreshPendingAt: null,
    revokedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

test("parseSocialConnections and parseChannelList enforce workspace identity, provider presence, uniqueness, strict dates, scopes, whitespace, and secret exclusion", () => {
  // Missing provider must NEVER fall back to YOUTUBE
  assert.throws(() =>
    parseSocialConnections([validRow({ provider: undefined })], ORG_A),
  );
  assert.throws(() =>
    parseChannelList([validRow({ provider: undefined })], ORG_A),
  );

  for (const parser of [parseSocialConnections, parseChannelList]) {
    assert.throws(() =>
      parser([validRow({ organizationId: undefined })], ORG_A),
    );
    assert.throws(() => parser([validRow({ organizationId: ORG_B })], ORG_A));
    assert.throws(() =>
      parser(
        [
          validRow(),
          validRow({
            id: "conn-2",
            organizationId: ORG_B,
            externalAccountId: "UC-2",
          }),
        ],
        ORG_A,
      ),
    );
    assert.throws(() => parser([validRow()], ""));
    assert.throws(() => parser([validRow()], " org-a "));

    // Duplicate IDs and duplicate (provider, externalAccountId)
    assert.throws(() =>
      parser(
        [validRow(), validRow({ externalAccountId: "UC-CHANNEL-2" })],
        ORG_A,
      ),
    );
    assert.throws(() =>
      parser([validRow(), validRow({ id: "conn-2" })], ORG_A),
    );

    // Whitespace identifiers
    assert.throws(() => parser([validRow({ id: " conn-1 " })], ORG_A));
    assert.throws(() => parser([validRow({ id: "conn 1" })], ORG_A));
    assert.throws(() =>
      parser([validRow({ externalAccountId: " UC-CHANNEL-1 " })], ORG_A),
    );
    assert.throws(() => parser([validRow({ provider: "YOUTUBE " })], ORG_A));
    assert.throws(() => parser([validRow({ accountLabel: "   " })], ORG_A));

    // Malformed provider values
    assert.throws(() => parser([validRow({ provider: "youtube" })], ORG_A));
    assert.throws(() =>
      parser([validRow({ provider: "bad/provider" })], ORG_A),
    );

    // Malformed scopes
    assert.throws(() => parser([validRow({ scopes: [""] })], ORG_A));
    assert.throws(() => parser([validRow({ scopes: ["   "] })], ORG_A));
    assert.throws(() =>
      parser([validRow({ scopes: ["https://example.org/a b"] })], ORG_A),
    );

    // Loose / invalid timestamps and undefined nullable fields
    assert.throws(() => parser([validRow({ tokenExpiresAt: "2026" })], ORG_A));
    assert.throws(() =>
      parser([validRow({ tokenExpiresAt: "2026-02-30T00:00:00.000Z" })], ORG_A),
    );
    assert.throws(() =>
      parser([validRow({ tokenExpiresAt: "2027-01-10T12:00:00" })], ORG_A),
    );
    assert.throws(() => parser([validRow({ revokedAt: undefined })], ORG_A));
    assert.throws(() =>
      parser([validRow({ refreshPendingAt: undefined })], ORG_A),
    );
    assert.throws(() =>
      parser([validRow({ createdAt: "invalid-date" })], ORG_A),
    );

    // Offset ISO timestamp is valid
    const withOffset = parser(
      [validRow({ tokenExpiresAt: "2027-01-10T17:30:00+05:30" })],
      ORG_A,
    );
    assert.equal(withOffset.length, 1);

    // Sensitive keys rejected consistently in both parsers
    for (const secretKey of [
      "accessTokenCiphertext",
      "refreshTokenCiphertext",
      "authorizationUrl",
      "clientSecret",
      "passwordHash",
      "secret",
      "token",
      "signedUrl",
    ]) {
      assert.throws(() =>
        parser([validRow({ [secretKey]: "synthetic-redacted" })], ORG_A),
      );
    }

    assert.deepEqual(parser([], ORG_A), []);
  }

  // Valid unsupported uppercase enum provider stays parseable but ineligible for YouTube
  const parsedSocial = parseSocialConnections(
    [validRow({ provider: "INSTAGRAM" })],
    ORG_A,
  );
  const parsedYt = parseChannelList(
    [validRow({ provider: "INSTAGRAM" })],
    ORG_A,
  );
  assert.equal(parsedSocial[0].provider, "INSTAGRAM");
  assert.equal(parsedYt[0].provider, "INSTAGRAM");
  assert.equal(isChannelEligible(parsedYt[0], NOW), false);
});

test("extractWorkspaceIdFromBase accepts valid workspace bases and rejects malformed paths", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_A}`), ORG_A);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/"), null);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/a/b"), null);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/a?x=1"), null);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/a b"), null);
  assert.equal(extractWorkspaceIdFromBase("/other/123"), null);
});

test("classifyChannelHealth and summarizeChannelHealth enforce exact expiry, refreshable-token semantics, and consistent counts", () => {
  const rows: SocialChannelItem[] = [
    validRow({ id: "eligible", externalAccountId: "UC-1" }),
    validRow({
      id: "one-ms-before",
      externalAccountId: "UC-2",
      tokenExpiresAt: ONE_MS_FUTURE,
    }),
    validRow({
      id: "exact-expiry",
      externalAccountId: "UC-3",
      tokenExpiresAt: EXACT_NOW,
      refreshTokenExpiresAt: GRANT_FUTURE,
    }),
    validRow({
      id: "grant-expired",
      externalAccountId: "UC-4",
      tokenExpiresAt: FUTURE,
      refreshTokenExpiresAt: EXACT_NOW,
    }),
    validRow({
      id: "refresh-uncertain",
      externalAccountId: "UC-5",
      refreshPendingAt: PAST,
    }),
    validRow({
      id: "revoked",
      externalAccountId: "UC-6",
      revokedAt: PAST,
    }),
    validRow({
      id: "missing-scope",
      externalAccountId: "UC-7",
      scopes: [],
    }),
    validRow({
      id: "unsupported",
      externalAccountId: "IG-1",
      provider: "INSTAGRAM",
    }),
  ];

  const byId = new Map(
    rows.map((row) => [row.id, classifyChannelHealth(row, NOW)]),
  );

  assert.equal(byId.get("eligible")?.state, "LOCALLY_ELIGIBLE");
  assert.equal(byId.get("one-ms-before")?.state, "LOCALLY_ELIGIBLE");
  assert.equal(byId.get("exact-expiry")?.state, "ACCESS_TOKEN_EXPIRED");
  assert.equal(byId.get("exact-expiry")?.hasUnexpiredRefreshGrant, true);
  assert.match(byId.get("exact-expiry")?.reason ?? "", /not passed/i);
  assert.equal(byId.get("grant-expired")?.state, "GRANT_EXPIRED");
  assert.equal(byId.get("refresh-uncertain")?.state, "REFRESH_UNCERTAIN");
  assert.equal(byId.get("revoked")?.state, "REVOKED");
  assert.equal(byId.get("missing-scope")?.state, "MISSING_UPLOAD_SCOPE");
  assert.equal(byId.get("unsupported")?.state, "UNSUPPORTED_PROVIDER");

  // Exact match with YouTube eligibility policy
  for (const row of rows) {
    assert.equal(
      isChannelEligible(row, NOW),
      byId.get(row.id)?.state === "LOCALLY_ELIGIBLE",
    );
  }

  const summary = summarizeChannelHealth(rows, NOW);
  assert.equal(summary.total, 8);
  assert.equal(summary.locallyEligible, 2);
  assert.equal(summary.needsAttention, 6);
  assert.equal(summary.byState.LOCALLY_ELIGIBLE, 2);
  assert.equal(summary.byState.ACCESS_TOKEN_EXPIRED, 1);
  assert.equal(summary.byState.GRANT_EXPIRED, 1);
  assert.equal(summary.byState.REFRESH_UNCERTAIN, 1);
  assert.equal(summary.byState.REVOKED, 1);
  assert.equal(summary.byState.MISSING_UPLOAD_SCOPE, 1);
  assert.equal(summary.byState.UNSUPPORTED_PROVIDER, 1);

  assert.equal(
    matchesChannelHealthFilter(byId.get("eligible")!, "NEEDS_ATTENTION"),
    false,
  );
  assert.equal(
    matchesChannelHealthFilter(byId.get("exact-expiry")!, "NEEDS_ATTENTION"),
    true,
  );
  assert.equal(
    matchesChannelHealthFilter(byId.get("revoked")!, "REVOKED"),
    true,
  );
  assert.equal(
    matchesChannelHealthFilter(byId.get("revoked")!, "GRANT_EXPIRED"),
    false,
  );
});

test("nextChannelExpiryDelayMs and nextExpiryDelayMs stay bounded and ignore revoked/unsupported/past timestamps", () => {
  const rows: SocialChannelItem[] = [
    validRow({
      id: "revoked-soon",
      revokedAt: PAST,
      tokenExpiresAt: new Date(NOW + 500).toISOString(),
    }),
    validRow({
      id: "unsupported-soon",
      provider: "INSTAGRAM",
      externalAccountId: "IG-1",
      tokenExpiresAt: new Date(NOW + 300).toISOString(),
    }),
    validRow({
      id: "past-only",
      externalAccountId: "UC-2",
      tokenExpiresAt: PAST,
      refreshTokenExpiresAt: PAST,
    }),
    validRow({
      id: "upcoming",
      externalAccountId: "UC-3",
      tokenExpiresAt: new Date(NOW + 2500).toISOString(),
      refreshTokenExpiresAt: new Date(NOW + 120_000).toISOString(),
    }),
  ];

  assert.equal(nextChannelExpiryDelayMs(rows, NOW, 60_000), 2500);
  assert.equal(nextChannelExpiryDelayMs(rows, NOW, 1000), 1000);
  assert.equal(
    nextExpiryDelayMs([PAST, EXACT_NOW, null, "bad"], NOW, 60_000),
    null,
  );
  assert.equal(
    nextExpiryDelayMs([new Date(NOW + 500_000).toISOString()], NOW, 60_000),
    60_000,
  );
});
