import assert from "node:assert/strict";
import test from "node:test";
import {
  isUncertainPolicyWriteError,
  parseWorkspaceYoutubePolicySaveConfirmation,
} from "../apps/web/app/publishing-settings-helpers";

const DEPLOYMENT_RULES = {
  revision: "2026-10",
  platform: "YouTube" as const,
  format: "Video" as const,
  titleMaxCharacters: 100,
  descriptionMaxUtf8Bytes: 5000,
  allowedPrivacyStatuses: ["private", "unlisted", "public"],
  requireSyntheticMediaDeclaration: false,
};

const SUBMITTED_UNSORTED = {
  ...DEPLOYMENT_RULES,
  titleMaxCharacters: 75,
  descriptionMaxUtf8Bytes: 4200,
  allowedPrivacyStatuses: ["public", "private"],
  requireSyntheticMediaDeclaration: true,
};

function validSaved(overrides: Record<string, unknown> = {}) {
  return {
    revision: 3,
    rules: {
      ...SUBMITTED_UNSORTED,
      allowedPrivacyStatuses: ["private", "public"], // server normalization sorts alphabetically
    },
    policyVersion: "workspace-v3-abc",
    updatedAt: "2026-12-22T01:00:00.000Z",
    needsReview: false,
    deploymentRules: DEPLOYMENT_RULES,
    ...overrides,
  };
}

test("workspace policy save confirmation accepts normalized sorted rules at expectedRevision + 1", () => {
  const saved = parseWorkspaceYoutubePolicySaveConfirmation(validSaved(), {
    expectedRevision: 2,
    submittedRules: SUBMITTED_UNSORTED,
  });
  assert.equal(saved.revision, 3);
  assert.equal(saved.needsReview, false);
  assert.deepEqual(saved.rules.allowedPrivacyStatuses, ["private", "public"]);
  assert.equal(saved.rules.titleMaxCharacters, 75);
  assert.equal(saved.rules.descriptionMaxUtf8Bytes, 4200);
  assert.equal(saved.rules.requireSyntheticMediaDeclaration, true);
});

test("workspace policy save confirmation rejects stale, skipped, needsReview, missing policyVersion, and rule mismatches", () => {
  for (const bad of [
    validSaved({ revision: 2 }), // stale
    validSaved({ revision: 4 }), // skipped
    validSaved({ revision: 0 }),
    validSaved({ needsReview: true }),
    validSaved({ policyVersion: null }),
    validSaved({ policyVersion: "" }),
    validSaved({ policyVersion: undefined }),
    validSaved({
      rules: { ...SUBMITTED_UNSORTED, allowedPrivacyStatuses: ["private"] },
    }),
    validSaved({
      rules: {
        ...SUBMITTED_UNSORTED,
        allowedPrivacyStatuses: ["public", "private"], // not normalized
      },
    }),
    validSaved({
      rules: {
        ...SUBMITTED_UNSORTED,
        allowedPrivacyStatuses: ["private", "public"],
        titleMaxCharacters: 74,
      },
    }),
    validSaved({
      rules: {
        ...SUBMITTED_UNSORTED,
        allowedPrivacyStatuses: ["private", "public"],
        descriptionMaxUtf8Bytes: 4201,
      },
    }),
    validSaved({
      rules: {
        ...SUBMITTED_UNSORTED,
        allowedPrivacyStatuses: ["private", "public"],
        requireSyntheticMediaDeclaration: false,
      },
    }),
    null,
    {},
  ]) {
    assert.throws(
      () =>
        parseWorkspaceYoutubePolicySaveConfirmation(bad, {
          expectedRevision: 2,
          submittedRules: SUBMITTED_UNSORTED,
        }),
      /Policy save confirmation|Workspace YouTube policy response was invalid/,
    );
  }
});

test("isUncertainPolicyWriteError classifies 5xx, 408, 429, network, and confirmation mismatches", () => {
  assert.equal(isUncertainPolicyWriteError(new Error("Network lost")), true);
  assert.equal(
    isUncertainPolicyWriteError(
      Object.assign(new Error("Outage"), { status: 503 }),
    ),
    true,
  );
  assert.equal(
    isUncertainPolicyWriteError(
      Object.assign(new Error("Timeout"), { status: 408 }),
    ),
    true,
  );
  assert.equal(
    isUncertainPolicyWriteError(
      Object.assign(new Error("Rate limit"), { status: 429 }),
    ),
    true,
  );
  assert.equal(
    isUncertainPolicyWriteError(
      new Error("Policy save confirmation did not match this request."),
    ),
    true,
  );
  assert.equal(
    isUncertainPolicyWriteError(
      Object.assign(new Error("Conflict"), { status: 409 }),
    ),
    false,
  );
  assert.equal(
    isUncertainPolicyWriteError(
      Object.assign(new Error("Bad request"), { status: 400 }),
    ),
    false,
  );
});
