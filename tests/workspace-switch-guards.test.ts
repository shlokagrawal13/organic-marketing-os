import test from "node:test";
import assert from "node:assert/strict";
import {
  createSessionRefreshGuard,
  createWriteTracker,
  GENERATED_MEDIA_SAFE_ERRORS,
  MEDIA_ASSET_SAFE_ERRORS,
  RENDER_SAFE_ERRORS,
  sanitizeUserFacingError,
  SOCIAL_SAFE_ERRORS,
  TEAM_SAFE_ERRORS,
  validateSafeAuthorizationUrl,
  validateYoutubeAuthorizationUrl,
} from "../apps/web/app/workspace-switch-guards";

test("createSessionRefreshGuard invalidates older overlapping refreshes", () => {
  const guard = createSessionRefreshGuard();
  const isFirstCurrent = guard.begin();
  assert.equal(isFirstCurrent(), true);

  const isSecondCurrent = guard.begin();
  assert.equal(isFirstCurrent(), false);
  assert.equal(isSecondCurrent(), true);

  guard.invalidate();
  assert.equal(isFirstCurrent(), false);
  assert.equal(isSecondCurrent(), false);
});

test("createWriteTracker keeps pending true across overlapping writes, double releases, failures, and clears cleanly", () => {
  const transitions: boolean[] = [];
  const tracker = createWriteTracker((pending) => transitions.push(pending));

  assert.equal(tracker.isPending(), false);
  const releaseA = tracker.begin();
  assert.equal(tracker.isPending(), true);
  const releaseB = tracker.begin();
  assert.equal(tracker.isPending(), true);

  // Releasing A (even twice) must not unlock B.
  releaseA();
  releaseA();
  assert.equal(tracker.isPending(), true);

  releaseB();
  assert.equal(tracker.isPending(), false);
  assert.deepEqual(transitions, [true, false]);

  // Scope reset/unmount clears all active tokens once.
  const releaseC = tracker.begin();
  const releaseD = tracker.begin();
  assert.equal(tracker.isPending(), true);
  tracker.clear();
  assert.equal(tracker.isPending(), false);
  // Late releases from a cleared scope are harmless no-ops.
  releaseC();
  releaseD();
  assert.equal(tracker.isPending(), false);
  assert.deepEqual(transitions, [true, false, true, false]);
});

test("sanitizeUserFacingError hides raw secrets, signatures, request IDs, and stack traces while keeping safe copy", () => {
  assert.equal(
    sanitizeUserFacingError("Media storage is unavailable.", "Fallback"),
    "Media storage is unavailable.",
  );
  assert.equal(
    sanitizeUserFacingError("Bearer sk-secret-123456", "Hidden error"),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError("Upstream fail sk-proj-abcdef123", "Hidden error"),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Signed url https://bucket.example/a?X-Amz-Signature=deadbeef",
      "Hidden error",
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Failure req_abc123def456 in worker",
      "Hidden error",
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Boom\n    at Worker.run (/app/worker.ts:12:5)",
      "Hidden error",
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Redirect https://oauth.example/cb?token=secret123",
      "Hidden error",
    ),
    "Hidden error",
  );
  assert.equal(sanitizeUserFacingError("   ", "Fallback"), "Fallback");
  assert.equal(sanitizeUserFacingError(null, "Fallback"), "Fallback");
  // Unknown upstream strings without secret patterns must still collapse to fallback.
  assert.equal(
    sanitizeUserFacingError(
      "Upstream SMTP node mail-eu-west-2 returned ECONNRESET",
      "Hidden error",
      TEAM_SAFE_ERRORS,
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Unfamiliar provider error code 429-edge-cache",
      "Hidden error",
      GENERATED_MEDIA_SAFE_ERRORS,
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Internal bucket replica lag on volume vol-9981",
      "Hidden error",
      MEDIA_ASSET_SAFE_ERRORS,
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Encoder worker host render-pool-07 exited unexpectedly",
      "Hidden error",
      RENDER_SAFE_ERRORS,
    ),
    "Hidden error",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Remote OAuth proxy timed out connecting to edge cluster",
      "Hidden error",
      SOCIAL_SAFE_ERRORS,
    ),
    "Hidden error",
  );
  // Known safe actionable messages are preserved.
  assert.equal(
    sanitizeUserFacingError(
      "Configure email delivery before inviting teammates.",
      "Hidden error",
      TEAM_SAFE_ERRORS,
    ),
    "Configure email delivery before inviting teammates.",
  );
  assert.equal(
    sanitizeUserFacingError(
      "Complete provider revocation before reconnecting.",
      "Hidden error",
      SOCIAL_SAFE_ERRORS,
    ),
    "Complete provider revocation before reconnecting.",
  );
  assert.equal(
    sanitizeUserFacingError(
      "This workspace already has 3 active renders. Wait for one to finish or cancel it.",
      "Hidden error",
      RENDER_SAFE_ERRORS,
    ),
    "This workspace already has 3 active renders. Wait for one to finish or cancel it.",
  );
  // Domain scoping prevents one domain's safe text from passing another domain check.
  assert.equal(
    sanitizeUserFacingError(
      "Configure email delivery before inviting teammates.",
      "Hidden error",
      SOCIAL_SAFE_ERRORS,
    ),
    "Hidden error",
  );
});

test("validateSafeAuthorizationUrl permits only credential-free HTTPS URLs", () => {
  assert.equal(
    validateSafeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ),
    "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
  );
  assert.equal(validateSafeAuthorizationUrl("javascript:alert(1)"), null);
  assert.equal(
    validateSafeAuthorizationUrl("http://accounts.google.com/oauth"),
    null,
  );
  assert.equal(
    validateSafeAuthorizationUrl("data:text/html,<script>alert(1)</script>"),
    null,
  );
  assert.equal(
    validateSafeAuthorizationUrl("https://user:pass@accounts.google.com/oauth"),
    null,
  );
  assert.equal(validateSafeAuthorizationUrl(""), null);
  assert.equal(validateSafeAuthorizationUrl(undefined), null);
});

test("validateYoutubeAuthorizationUrl restricts destination to exact Google OAuth origin and path", () => {
  const valid =
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-client&redirect_uri=http%3A%2F%2F127.0.0.1%3A4000%2Fapi%2Fsocial%2Fyoutube%2Fcallback&response_type=code&state=synthetic-state&code_challenge_method=S256";
  assert.equal(validateYoutubeAuthorizationUrl(valid), valid);
  // Different HTTPS origin
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.example.invalid/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  // Lookalike hosts
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com.evil.example/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://evil-accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  // Wrong paths
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v1/auth?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth/?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth/extra?state=synthetic",
    ),
    null,
  );
  // Non-default port and explicit :443
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com:8443/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com:443/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  // Userinfo, fragments, non-HTTPS, and backslashes
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://user:pass@accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic#frag",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic#",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "http://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
    ),
    null,
  );
  assert.equal(
    validateYoutubeAuthorizationUrl(
      "https://accounts.google.com\\@evil.example/o/oauth2/v2/auth",
    ),
    null,
  );
});
