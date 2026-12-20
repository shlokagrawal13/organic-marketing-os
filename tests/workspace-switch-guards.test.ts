import test from "node:test";
import assert from "node:assert/strict";
import {
  createSessionRefreshGuard,
  createWriteTracker,
  sanitizeUserFacingError,
  validateSafeAuthorizationUrl,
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
