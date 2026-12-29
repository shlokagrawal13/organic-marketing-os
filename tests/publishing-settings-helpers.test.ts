import assert from "node:assert/strict";
import test from "node:test";
import {
  accessDenialMessage,
  isSocialConnectionMissing,
  isWorkspaceAccessDenial,
  parseSocialConnections,
  parseWorkspaceYoutubePolicy,
  sanitizePolicyMessage,
} from "../apps/web/app/publishing-settings-helpers";

const VALID_RULES = {
  revision: "youtube-videos-insert-2026-10-08",
  platform: "YouTube" as const,
  format: "Video" as const,
  titleMaxCharacters: 100,
  descriptionMaxUtf8Bytes: 5000,
  allowedPrivacyStatuses: ["private", "unlisted", "public"],
  requireSyntheticMediaDeclaration: false,
};

test("isWorkspaceAccessDenial separates workspace 404 from missing social connection 404", () => {
  assert.equal(isWorkspaceAccessDenial({ status: 401 }), true);
  assert.equal(isWorkspaceAccessDenial({ status: 403 }), true);
  assert.equal(
    isWorkspaceAccessDenial({ status: 404, message: "Workspace not found." }),
    true,
  );
  assert.equal(
    isWorkspaceAccessDenial({
      status: 404,
      message: "Social connection not found.",
    }),
    false,
  );
  assert.equal(
    isSocialConnectionMissing({
      status: 404,
      message: "Social connection not found.",
    }),
    true,
  );
  assert.match(accessDenialMessage({ status: 401 }), /Session expired/);
  assert.match(
    accessDenialMessage({ status: 404 }),
    /workspace is unavailable/,
  );
  assert.match(accessDenialMessage({ status: 403 }, "social"), /Access denied/);
  assert.match(
    accessDenialMessage({ status: 403 }, "policy"),
    /Your role does not allow this action/,
  );
});

test("sanitizePolicyMessage preserves plain application copy and redacts secrets, URLs, HTML, and stack traces", () => {
  assert.equal(
    sanitizePolicyMessage("Temporary test outage"),
    "Temporary test outage",
  );
  assert.equal(
    sanitizePolicyMessage("Bearer sk-secret-1234567890", "Safe fallback"),
    "Safe fallback",
  );
  assert.equal(
    sanitizePolicyMessage(
      "https://example.org/cb?code=secret",
      "Safe fallback",
    ),
    "Safe fallback",
  );
  assert.equal(
    sanitizePolicyMessage("<script>alert(1)</script>", "Safe fallback"),
    "Safe fallback",
  );
  assert.equal(
    sanitizePolicyMessage("boom\n  at handler (file.ts:1:1)", "Safe fallback"),
    "Safe fallback",
  );
  assert.equal(
    sanitizePolicyMessage("x".repeat(300), "Safe fallback"),
    "Safe fallback",
  );
});

test("parseSocialConnections validates required fields, workspace identity, explicit provider, and rejects private token fields", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const rows = parseSocialConnections(
    [
      {
        id: "c1",
        organizationId: orgId,
        provider: "YOUTUBE",
        accountLabel: "Test Channel",
        externalAccountId: "UC123",
        scopes: ["https://www.googleapis.com/auth/youtube.upload"],
        tokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        refreshPendingAt: null,
        revokedAt: null,
      },
    ],
    orgId,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].organizationId, orgId);
  assert.equal(rows[0].provider, "YOUTUBE");
  assert.deepEqual(parseSocialConnections([], orgId), []);
  // Missing provider must never silently default to YOUTUBE.
  assert.throws(() =>
    parseSocialConnections(
      [
        {
          id: "channel",
          organizationId: orgId,
          accountLabel: "Minimal Channel",
          externalAccountId: "UC-MIN",
          scopes: [],
          tokenExpiresAt: null,
          refreshTokenExpiresAt: null,
          refreshPendingAt: null,
          revokedAt: null,
        },
      ],
      orgId,
    ),
  );
  assert.throws(() =>
    parseSocialConnections(
      [{ ...rows[0], organizationId: "other-org" }],
      orgId,
    ),
  );
  assert.throws(() =>
    parseSocialConnections([{ ...rows[0], provider: "" }], orgId),
  );
  assert.throws(() => parseSocialConnections({ items: [] }, orgId));
  assert.throws(() =>
    parseSocialConnections(
      [{ ...rows[0], refreshTokenCiphertext: "secret" }],
      orgId,
    ),
  );
  assert.throws(() =>
    parseSocialConnections([{ ...rows[0], tokenExpiresAt: "bad-date" }], orgId),
  );
});

test("parseWorkspaceYoutubePolicy validates normal responses, accepts invalid stored rules during needsReview, and rejects malformed deployment rules", () => {
  const ok = parseWorkspaceYoutubePolicy({
    revision: 2,
    rules: VALID_RULES,
    deploymentRules: VALID_RULES,
    needsReview: false,
    updatedAt: new Date().toISOString(),
  });
  assert.equal(ok.revision, 2);

  const repair = parseWorkspaceYoutubePolicy({
    revision: 3,
    rules: {},
    deploymentRules: VALID_RULES,
    needsReview: true,
    updatedAt: new Date().toISOString(),
  });
  assert.equal(repair.needsReview, true);
  assert.equal(repair.rules.titleMaxCharacters, 100);

  assert.throws(() =>
    parseWorkspaceYoutubePolicy({
      revision: 3,
      rules: {},
      deploymentRules: VALID_RULES,
      needsReview: false,
      updatedAt: null,
    }),
  );
  assert.throws(() =>
    parseWorkspaceYoutubePolicy({
      revision: -1,
      rules: VALID_RULES,
      deploymentRules: VALID_RULES,
      needsReview: false,
      updatedAt: null,
    }),
  );
  assert.throws(() =>
    parseWorkspaceYoutubePolicy({
      revision: 1,
      rules: VALID_RULES,
      deploymentRules: { ...VALID_RULES, allowedPrivacyStatuses: [] },
      needsReview: false,
      updatedAt: null,
    }),
  );
});
