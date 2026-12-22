import assert from "node:assert/strict";
import test from "node:test";
import {
  attemptNoticeForStatus,
  isAttemptMissing,
  isManualGuidanceExpired,
  isScheduleMissing,
  isUncertainWriteError,
  MANUAL_GUIDANCE_TTL_MS,
  parseManualGuidance,
  parsePostingGuidance,
  reconcileNoticeForStatus,
  remainingManualGuidanceMs,
} from "../apps/web/app/youtube-policy-review-helpers";

const FP = "a".repeat(64);
const NOW = Date.now();

test("isUncertainWriteError identifies network, 5xx, timeout, rate-limit, and malformed responses", () => {
  assert.equal(isUncertainWriteError({ message: "Failed to fetch" }), true);
  assert.equal(isUncertainWriteError({ status: 503 }), true);
  assert.equal(isUncertainWriteError({ status: 500 }), true);
  assert.equal(isUncertainWriteError({ status: 408 }), true);
  assert.equal(isUncertainWriteError({ status: 429 }), true);
  assert.equal(
    isUncertainWriteError({
      status: 200,
      message: "Upload attempt response was invalid.",
    }),
    true,
  );
  assert.equal(isUncertainWriteError({ status: 409 }), false);
  assert.equal(isUncertainWriteError({ status: 400 }), false);
  assert.equal(isUncertainWriteError({ status: 403 }), false);
});

test("missing schedule and missing attempt helpers match exact 404 messages", () => {
  assert.equal(
    isScheduleMissing({ status: 404, message: "Schedule not found." }),
    true,
  );
  assert.equal(
    isScheduleMissing({ status: 404, message: "Workspace not found." }),
    false,
  );
  assert.equal(
    isAttemptMissing({
      status: 404,
      message: "Publication attempt not found.",
    }),
    true,
  );
  assert.equal(
    isAttemptMissing({ status: 404, message: "Workspace not found." }),
    false,
  );
});

test("parsePostingGuidance and parseManualGuidance validate fingerprint, warnings, and 2-minute TTL", () => {
  const base = {
    fingerprint: FP,
    warnings: [{ code: "CLOSE_SPACING", message: "Close to another post." }],
    guidance: { dailyCount: 2, gapMinutes: 120, window: "24h-centered" },
    disclaimer: "Workspace guidance only.",
  };
  assert.equal(parsePostingGuidance(base).fingerprint, FP);
  assert.throws(() => parsePostingGuidance({ ...base, fingerprint: "short" }));
  assert.throws(() =>
    parsePostingGuidance({ ...base, warnings: [{ message: "Missing code" }] }),
  );

  const manual = parseManualGuidance({
    ...base,
    checkedAt: new Date(NOW - 30_000).toISOString(),
  });
  assert.equal(isManualGuidanceExpired(manual, NOW), false);
  assert.ok(remainingManualGuidanceMs(manual, NOW) > 80_000);

  const expired = parseManualGuidance({
    ...base,
    checkedAt: new Date(NOW - MANUAL_GUIDANCE_TTL_MS - 1000).toISOString(),
  });
  assert.equal(isManualGuidanceExpired(expired, NOW), true);
  assert.throws(() =>
    parseManualGuidance({ ...base, checkedAt: "not-a-timestamp" }),
  );
});

test("attempt and reconcile notices distinguish CONFIRMED, REJECTED, BLOCKED, and UNKNOWN", () => {
  assert.match(attemptNoticeForStatus("CONFIRMED"), /confirmed this upload/);
  assert.match(attemptNoticeForStatus("REJECTED"), /rejected this upload/);
  assert.match(attemptNoticeForStatus("BLOCKED"), /blocked before sending/);
  assert.match(attemptNoticeForStatus("SUBMITTING"), /in progress/);
  assert.match(
    attemptNoticeForStatus("UNKNOWN"),
    /Do not submit another video/,
  );

  assert.match(reconcileNoticeForStatus("CONFIRMED"), /confirmed this upload/);
  assert.match(reconcileNoticeForStatus("REJECTED"), /rejected/);
  assert.match(reconcileNoticeForStatus("BLOCKED"), /blocked/);
  assert.match(reconcileNoticeForStatus("UNKNOWN"), /still uncertain/);
});
