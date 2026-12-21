import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  formatSessionTimestamp,
  isAccessLossStatus,
  mergeUniqueSessions,
  sanitizeAccountSecurityError,
  validateChangePasswordForm,
  type ActiveSessionItem,
} from "../apps/web/app/account-security-helpers";

describe("SECURITY-01B Account Security UI helpers", () => {
  test("validateChangePasswordForm enforces non-empty current, length bounds, non-matching, and confirmation", () => {
    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "",
        newPassword: "Valid-New-Password-123",
        confirmPassword: "Valid-New-Password-123",
      }),
      {
        valid: false,
        message: "Enter your current password.",
        fieldErrors: { currentPassword: true },
      },
    );

    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "Valid-Old-Password-123",
        newPassword: "short-pass",
        confirmPassword: "short-pass",
      }),
      {
        valid: false,
        message: `Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`,
        fieldErrors: { newPassword: true },
      },
    );

    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "Valid-Old-Password-123",
        newPassword: "x".repeat(MAX_PASSWORD_LENGTH + 1),
        confirmPassword: "x".repeat(MAX_PASSWORD_LENGTH + 1),
      }),
      {
        valid: false,
        message: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`,
        fieldErrors: { newPassword: true },
      },
    );

    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "Same-Valid-Password-123",
        newPassword: "Same-Valid-Password-123",
        confirmPassword: "Same-Valid-Password-123",
      }),
      {
        valid: false,
        message:
          "Choose a new password that differs from your current password.",
        fieldErrors: { newPassword: true },
      },
    );

    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "Valid-Old-Password-123",
        newPassword: "Valid-New-Password-456",
        confirmPassword: "Different-Confirm-789",
      }),
      {
        valid: false,
        message: "New password confirmation does not match.",
        fieldErrors: { confirmPassword: true },
      },
    );

    assert.deepEqual(
      validateChangePasswordForm({
        currentPassword: "Valid-Old-Password-123",
        newPassword: "Valid-New-Password-456",
        confirmPassword: "Valid-New-Password-456",
      }),
      { valid: true },
    );
  });

  test("mergeUniqueSessions appends new pages without duplicating IDs and formats timestamps safely", () => {
    const s1: ActiveSessionItem = {
      id: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-12-13T10:00:00.000Z",
      expiresAt: "2026-12-20T10:00:00.000Z",
      current: true,
    };
    const s2: ActiveSessionItem = {
      id: "00000000-0000-4000-8000-000000000002",
      createdAt: "2026-12-12T10:00:00.000Z",
      expiresAt: "2026-12-19T10:00:00.000Z",
      current: false,
    };
    const s3: ActiveSessionItem = {
      id: "00000000-0000-4000-8000-000000000003",
      createdAt: "2026-12-11T10:00:00.000Z",
      expiresAt: "2026-12-18T10:00:00.000Z",
      current: false,
    };

    const merged = mergeUniqueSessions([s1, s2], [s2, s3]);
    assert.deepEqual(
      merged.map((item) => item.id),
      [s1.id, s2.id, s3.id],
    );

    assert.notEqual(formatSessionTimestamp("2026-12-13T10:00:00.000Z"), "");
    assert.equal(formatSessionTimestamp("not-a-date"), "not-a-date");
  });

  test("sanitizeAccountSecurityError preserves allowlisted messages and scrubs raw secrets or provider faults", () => {
    assert.equal(
      sanitizeAccountSecurityError(
        "Current password is incorrect.",
        "Fallback",
      ),
      "Current password is incorrect.",
    );
    assert.equal(
      sanitizeAccountSecurityError("Active session not found.", "Fallback"),
      "Active session not found.",
    );
    assert.equal(
      sanitizeAccountSecurityError(
        "Replica auth-pg-09 token=rawsecret timed out",
        "Could not load active sessions. Please try again.",
      ),
      "Could not load active sessions. Please try again.",
    );
    assert.equal(
      sanitizeAccountSecurityError(
        "Bearer sk-secret-123456 failed",
        "Fallback",
      ),
      "Fallback",
    );
    assert.equal(isAccessLossStatus(401), true);
    assert.equal(isAccessLossStatus(403), true);
    assert.equal(isAccessLossStatus(404), false);
    assert.equal(isAccessLossStatus(503), false);
  });
});
