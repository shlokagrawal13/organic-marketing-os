import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NotFoundException } from "@nestjs/common";
import {
  describeAttemptStatus,
  describeScheduleStatus,
  findForbiddenPublicationStatusFields,
  parseYoutubePublishingStatus,
} from "../packages/core/publication-status";
import {
  canReadYoutubePublishingStatus,
  loadYoutubePublishingStatus,
  type PublicationStatusDb,
} from "../apps/api/src/publication-status";

function makeIds() {
  return {
    org: randomUUID(),
    otherOrg: randomUUID(),
    intent: randomUUID(),
    content: randomUUID(),
    schedule: randomUUID(),
    attempt: randomUUID(),
    conn: randomUUID(),
    otherConn: randomUUID(),
  };
}

function makeFakeDb(
  overrides: Partial<{
    intent: Record<string, unknown> | null;
    content: Record<string, unknown> | null;
    schedule: Record<string, unknown> | null;
    attempt: Record<string, unknown> | null;
  }>,
): PublicationStatusDb {
  return {
    publicationIntent: {
      findFirst: async () => (overrides.intent ?? null) as never,
    },
    contentItem: {
      findFirst: async () => (overrides.content ?? null) as never,
    },
    publicationSchedule: {
      findUnique: async () => (overrides.schedule ?? null) as never,
    },
    publicationAttempt: {
      findUnique: async () => (overrides.attempt ?? null) as never,
    },
  };
}

test("parseYoutubePublishingStatus accepts strict allowlisted states and rejects forbidden fields or identity mismatches", () => {
  const ids = makeIds();
  const expected = {
    organizationId: ids.org,
    intentId: ids.intent,
    contentId: ids.content,
    contentRevision: 2,
  };
  const validBase = {
    intentId: ids.intent,
    organizationId: ids.org,
    contentId: ids.content,
    contentRevision: 2,
    platform: "YouTube",
    intentStatus: "INVALIDATED",
    historicalContentChanged: true,
    schedule: { state: "NONE", record: null },
    attempt: { state: "UNAVAILABLE", record: null },
  };
  const ok = parseYoutubePublishingStatus(validBase, expected);
  assert.equal(ok.ok, true);

  for (const key of [
    "providerPostId",
    "providerRequestId",
    "uploadSessionCiphertext",
    "outcomeCode",
    "requestHash",
    "requestKey",
    "connectionId",
    "policySnapshot",
    "guidanceFingerprint",
    "error",
    "token",
    "url",
    "mediaSha256",
    "actorId",
    "canCheckStatus",
    "canPublish",
  ]) {
    const res = parseYoutubePublishingStatus(
      { ...validBase, [key]: "sensitive-value" },
      expected,
    );
    assert.equal(res.ok, false, `Expected ${key} to be rejected`);
  }

  assert.equal(
    findForbiddenPublicationStatusFields({
      note: "https://youtube.example/watch?v=secret",
    }).length,
    1,
  );
  assert.equal(
    findForbiddenPublicationStatusFields({ note: "Bearer abcdef12345" }).length,
    1,
  );
  assert.equal(
    parseYoutubePublishingStatus(
      { ...validBase, intentId: ids.otherOrg },
      expected,
    ).ok,
    false,
  );
  assert.equal(
    parseYoutubePublishingStatus({ ...validBase, contentRevision: 3 }, expected)
      .ok,
    false,
  );
  assert.equal(
    parseYoutubePublishingStatus(
      { ...validBase, platform: "LinkedIn" },
      expected,
    ).ok,
    false,
  );
  assert.equal(
    parseYoutubePublishingStatus(
      { ...validBase, unexpectedField: true },
      expected,
    ).ok,
    false,
  );
});

test("status presentation helpers distinguish every schedule and attempt enum clearly", () => {
  assert.equal(describeScheduleStatus("SCHEDULED").category, "pending");
  assert.equal(describeScheduleStatus("CLAIMED").category, "pending");
  assert.equal(describeScheduleStatus("CANCELED").category, "canceled");
  assert.equal(describeScheduleStatus("NEEDS_REVIEW").category, "unknown");
  assert.equal(describeScheduleStatus("CONFIRMED").category, "confirmed");
  assert.equal(describeScheduleStatus("REJECTED").category, "failed");

  assert.equal(describeAttemptStatus("RESERVED").category, "pending");
  assert.equal(describeAttemptStatus("SUBMITTING").category, "pending");
  assert.equal(describeAttemptStatus("UNKNOWN").category, "unknown");
  assert.equal(describeAttemptStatus("CONFIRMED").category, "confirmed");
  assert.equal(describeAttemptStatus("REJECTED").category, "failed");
  assert.equal(describeAttemptStatus("BLOCKED").category, "failed");
  assert.match(
    describeAttemptStatus("UNKNOWN").guidance,
    /Do not start another upload attempt/,
  );
  assert.match(
    describeAttemptStatus("CONFIRMED").guidance,
    /not verified here/,
  );
});

test("canReadYoutubePublishingStatus allows only approverRoles on owned YouTube preparations", () => {
  const ids = makeIds();
  const intent = { organizationId: ids.org, platform: "YouTube" };
  const content = { organizationId: ids.org };
  for (const role of ["OWNER", "ADMIN", "EDITOR"] as const) {
    assert.equal(canReadYoutubePublishingStatus(role, intent, content), true);
  }
  for (const role of ["CREATOR", "ANALYST", "CLIENT"] as const) {
    assert.equal(canReadYoutubePublishingStatus(role, intent, content), false);
  }
  assert.equal(
    canReadYoutubePublishingStatus(
      "OWNER",
      { organizationId: ids.org, platform: "LinkedIn" },
      content,
    ),
    false,
  );
  assert.equal(
    canReadYoutubePublishingStatus("OWNER", intent, {
      organizationId: ids.otherOrg,
    }),
    false,
  );
  assert.equal(canReadYoutubePublishingStatus("OWNER", intent, null), false);
});

test("loadYoutubePublishingStatus preserves historical evidence, fails closed on missing/foreign/non-YouTube intents, and withholds inconsistent links", async () => {
  const ids = makeIds();
  const now = new Date("2026-12-18T12:00:00.000Z");
  const intent = {
    id: ids.intent,
    organizationId: ids.org,
    contentId: ids.content,
    contentRevision: 1,
    platform: "YouTube",
    status: "INVALIDATED",
  };
  const movedContent = {
    id: ids.content,
    organizationId: ids.org,
    revision: 3,
  };
  const validSchedule = {
    id: ids.schedule,
    organizationId: ids.org,
    intentId: ids.intent,
    connectionId: ids.conn,
    dueAt: now,
    status: "NEEDS_REVIEW",
    claimedAt: now,
    completedAt: null,
    attemptId: ids.attempt,
    createdAt: now,
    connection: { id: ids.conn, organizationId: ids.org, provider: "YOUTUBE" },
  };
  const validAttempt = {
    id: ids.attempt,
    organizationId: ids.org,
    intentId: ids.intent,
    connectionId: ids.conn,
    contentId: ids.content,
    contentRevision: 1,
    status: "UNKNOWN",
    createdAt: now,
    startedAt: now,
    completedAt: null,
    connection: { id: ids.conn, organizationId: ids.org, provider: "YOUTUBE" },
  };

  // Missing, foreign, non-YouTube, and foreign content throw indistinguishable NotFoundException
  for (const scenario of [
    makeFakeDb({ intent: null, content: movedContent }),
    makeFakeDb({
      intent: { ...intent, id: randomUUID() },
      content: movedContent,
    }),
    makeFakeDb({
      intent: { ...intent, organizationId: ids.otherOrg },
      content: movedContent,
    }),
    makeFakeDb({
      intent: { ...intent, platform: "LinkedIn" },
      content: movedContent,
    }),
    makeFakeDb({
      intent,
      content: { ...movedContent, organizationId: ids.otherOrg },
    }),
  ]) {
    await assert.rejects(
      () => loadYoutubePublishingStatus(scenario, ids.org, ids.intent),
      (err: unknown) =>
        err instanceof NotFoundException &&
        err.message === "Publication preparation not found.",
    );
  }

  // Valid historical evidence when draft moved on
  const ok = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: validSchedule,
      attempt: validAttempt,
    }),
    ids.org,
    ids.intent,
  );
  assert.equal(ok.historicalContentChanged, true);
  assert.equal(ok.schedule.state, "RECORDED");
  assert.equal(ok.schedule.record?.status, "NEEDS_REVIEW");
  assert.equal(ok.attempt.state, "RECORDED");
  assert.equal(ok.attempt.record?.status, "UNKNOWN");
  assert.deepEqual(findForbiddenPublicationStatusFields(ok), []);

  // Foreign schedule row is withheld without leaking or tainting valid independent attempt
  const foreignSchedule = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: { ...validSchedule, organizationId: ids.otherOrg },
      attempt: validAttempt,
    }),
    ids.org,
    ids.intent,
  );
  assert.deepEqual(foreignSchedule.schedule, {
    state: "UNAVAILABLE",
    record: null,
  });
  assert.equal(foreignSchedule.attempt.state, "RECORDED");

  // Schedule pointing to missing attempt is withheld while attempt stays NONE
  const danglingLink = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: validSchedule,
      attempt: null,
    }),
    ids.org,
    ids.intent,
  );
  assert.deepEqual(danglingLink.schedule, {
    state: "UNAVAILABLE",
    record: null,
  });
  assert.deepEqual(danglingLink.attempt, { state: "NONE", record: null });

  // Linked schedule and attempt with mismatched connections are both withheld
  const connMismatch = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: validSchedule,
      attempt: {
        ...validAttempt,
        connectionId: ids.otherConn,
        connection: {
          id: ids.otherConn,
          organizationId: ids.org,
          provider: "YOUTUBE",
        },
      },
    }),
    ids.org,
    ids.intent,
  );
  assert.deepEqual(connMismatch.schedule, {
    state: "UNAVAILABLE",
    record: null,
  });
  assert.deepEqual(connMismatch.attempt, {
    state: "UNAVAILABLE",
    record: null,
  });

  // Wrong attempt revision is withheld without affecting an unlinked canceled schedule
  const revMismatch = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: { ...validSchedule, status: "CANCELED", attemptId: null },
      attempt: { ...validAttempt, contentRevision: 2 },
    }),
    ids.org,
    ids.intent,
  );
  assert.equal(revMismatch.schedule.state, "RECORDED");
  assert.equal(revMismatch.schedule.record?.status, "CANCELED");
  assert.deepEqual(revMismatch.attempt, { state: "UNAVAILABLE", record: null });

  // Invalid date is withheld rather than serialized
  const badDate = await loadYoutubePublishingStatus(
    makeFakeDb({
      intent,
      content: movedContent,
      schedule: { ...validSchedule, attemptId: null, dueAt: new Date("bad") },
      attempt: null,
    }),
    ids.org,
    ids.intent,
  );
  assert.deepEqual(badDate.schedule, { state: "UNAVAILABLE", record: null });
});
