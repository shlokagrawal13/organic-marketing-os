import assert from "node:assert/strict";
import test from "node:test";
import {
  parsePublishAttemptConfirmation,
  parseReconcileAttemptConfirmation,
  parseScheduleCancelConfirmation,
  parseScheduleCreateConfirmation,
} from "../apps/web/app/youtube-policy-review-helpers";

const INTENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_INTENT_ID = "99999999-9999-4999-8999-999999999999";
const CONN_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_CONN_ID = "88888888-8888-4888-8888-888888888888";
const SCHED_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_SCHED_ID = "77777777-7777-4777-8777-777777777777";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ATTEMPT_ID = "66666666-6666-4666-8666-666666666666";
const CREATED_AT = "2026-12-22T01:00:00.000Z";
const DUE_UTC = "2026-12-22T02:00:00.000Z";
const DUE_OFFSET = "2026-12-22T07:30:00+05:30"; // same instant as DUE_UTC
const DUE_MS = Date.parse(DUE_UTC);
const COMPLETED_AT = "2026-12-22T01:05:00.000Z";

function validCreatedSchedule(overrides: Record<string, unknown> = {}) {
  return {
    id: SCHED_ID,
    intentId: INTENT_ID,
    connectionId: CONN_ID,
    dueAt: DUE_OFFSET,
    status: "SCHEDULED",
    outcomeCode: null,
    attemptId: null,
    createdAt: CREATED_AT,
    completedAt: null,
    ...overrides,
  };
}

function validCanceledSchedule(overrides: Record<string, unknown> = {}) {
  return {
    id: SCHED_ID,
    intentId: INTENT_ID,
    connectionId: CONN_ID,
    dueAt: DUE_UTC,
    status: "CANCELED",
    outcomeCode: "USER_CANCELED",
    attemptId: null,
    createdAt: CREATED_AT,
    completedAt: COMPLETED_AT,
    ...overrides,
  };
}

test("schedule create confirmation accepts matching instant/ids and rejects mismatches or contradictory fields", () => {
  const ok = parseScheduleCreateConfirmation(validCreatedSchedule(), {
    intentId: INTENT_ID,
    connectionId: CONN_ID,
    expectedDueAtMs: DUE_MS,
  });
  assert.equal(ok.status, "SCHEDULED");
  assert.equal(ok.id, SCHED_ID);
  assert.equal(Date.parse(ok.dueAt), DUE_MS);

  for (const bad of [
    validCreatedSchedule({ intentId: undefined }),
    validCreatedSchedule({ intentId: OTHER_INTENT_ID }),
    validCreatedSchedule({ connectionId: undefined }),
    validCreatedSchedule({ connectionId: OTHER_CONN_ID }),
    validCreatedSchedule({ status: "CANCELED" }),
    validCreatedSchedule({ status: "CLAIMED" }),
    validCreatedSchedule({ status: "NEEDS_REVIEW" }),
    validCreatedSchedule({ dueAt: "2026-12-22T02:01:00.000Z" }),
    validCreatedSchedule({ attemptId: ATTEMPT_ID }),
    validCreatedSchedule({ completedAt: COMPLETED_AT }),
    validCreatedSchedule({ outcomeCode: "USER_CANCELED" }),
    validCreatedSchedule({ createdAt: undefined }),
    validCreatedSchedule({ createdAt: "not-a-date" }),
    null,
    {},
  ]) {
    assert.throws(() =>
      parseScheduleCreateConfirmation(bad, {
        intentId: INTENT_ID,
        connectionId: CONN_ID,
        expectedDueAtMs: DUE_MS,
      }),
    );
  }
});

test("schedule cancel confirmation requires exact schedule id, CANCELED status, USER_CANCELED outcome, completion timestamp, and no attempt", () => {
  const ok = parseScheduleCancelConfirmation(validCanceledSchedule(), {
    scheduleId: SCHED_ID,
    intentId: INTENT_ID,
    connectionId: CONN_ID,
  });
  assert.equal(ok.status, "CANCELED");
  assert.equal(ok.outcomeCode, "USER_CANCELED");

  for (const bad of [
    validCanceledSchedule({ id: OTHER_SCHED_ID }),
    validCanceledSchedule({ intentId: undefined }),
    validCanceledSchedule({ intentId: OTHER_INTENT_ID }),
    validCanceledSchedule({ connectionId: undefined }),
    validCanceledSchedule({ connectionId: OTHER_CONN_ID }),
    validCanceledSchedule({ status: "SCHEDULED" }),
    validCanceledSchedule({ status: "CLAIMED" }),
    validCanceledSchedule({ status: "NEEDS_REVIEW" }),
    validCanceledSchedule({ outcomeCode: null }),
    validCanceledSchedule({ outcomeCode: "CLAIM_INTERRUPTED" }),
    validCanceledSchedule({ completedAt: null }),
    validCanceledSchedule({ attemptId: ATTEMPT_ID }),
    validCanceledSchedule({ createdAt: undefined }),
    null,
    {},
  ]) {
    assert.throws(() =>
      parseScheduleCancelConfirmation(bad, {
        scheduleId: SCHED_ID,
        intentId: INTENT_ID,
        connectionId: CONN_ID,
      }),
    );
  }
});

test("publish and reconcile confirmations reject missing intent/attempt IDs and contradictory terminal fields", () => {
  const confirmed = {
    id: ATTEMPT_ID,
    intentId: INTENT_ID,
    status: "CONFIRMED",
    outcomeCode: "receipt",
    providerPostId: "yt-video-123",
    canCheckStatus: false,
    createdAt: CREATED_AT,
    startedAt: CREATED_AT,
    completedAt: COMPLETED_AT,
  };
  assert.equal(
    parsePublishAttemptConfirmation(confirmed, { intentId: INTENT_ID })
      .providerPostId,
    "yt-video-123",
  );
  for (const bad of [
    { ...confirmed, intentId: undefined },
    { ...confirmed, intentId: OTHER_INTENT_ID },
    { ...confirmed, providerPostId: null },
    { ...confirmed, providerPostId: "   " },
    { ...confirmed, completedAt: null },
    { ...confirmed, canCheckStatus: true },
    { ...confirmed, status: "UNKNOWN", providerPostId: "should-fail" },
    {
      ...confirmed,
      status: "REJECTED",
      providerPostId: null,
      canCheckStatus: true,
    },
    {
      ...confirmed,
      status: "BLOCKED",
      providerPostId: null,
      completedAt: null,
    },
    {
      ...confirmed,
      status: "RESERVED",
      providerPostId: null,
      completedAt: COMPLETED_AT,
    },
    {
      ...confirmed,
      status: "SUBMITTING",
      providerPostId: null,
      canCheckStatus: true,
    },
  ]) {
    assert.throws(() =>
      parsePublishAttemptConfirmation(bad, { intentId: INTENT_ID }),
    );
  }

  const reconciledOk = {
    attempt: {
      ...confirmed,
      outcomeCode: "read_only_lookup",
    },
  };
  assert.equal(
    parseReconcileAttemptConfirmation(reconciledOk, {
      attemptId: ATTEMPT_ID,
      intentId: INTENT_ID,
    }).status,
    "CONFIRMED",
  );
  for (const bad of [
    { attempt: null },
    { attempt: { ...reconciledOk.attempt, id: OTHER_ATTEMPT_ID } },
    { attempt: { ...reconciledOk.attempt, intentId: OTHER_INTENT_ID } },
    {
      attempt: {
        ...reconciledOk.attempt,
        status: "UNKNOWN",
        providerPostId: "yt-leak",
      },
    },
    {
      attempt: {
        ...reconciledOk.attempt,
        status: "RESERVED",
        providerPostId: null,
        completedAt: null,
      },
    },
    {
      attempt: {
        ...reconciledOk.attempt,
        status: "SUBMITTING",
        providerPostId: null,
        completedAt: null,
      },
    },
  ]) {
    assert.throws(() =>
      parseReconcileAttemptConfirmation(bad, {
        attemptId: ATTEMPT_ID,
        intentId: INTENT_ID,
      }),
    );
  }
});
