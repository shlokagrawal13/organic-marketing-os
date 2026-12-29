import assert from "node:assert/strict";
import test from "node:test";
import {
  collectConsistencyIssues,
  deniedMessageForError,
  hasForbiddenPrivateFields,
  isChannelEligible,
  isConfirmedAccessDenial,
  isOptionalReviewMissing,
  isPreparationUnavailable,
  isPreviewIneligible,
  isReviewExpired,
  parseAttemptState,
  parseChannelList,
  parseIntentList,
  parsePreview,
  parseRenderList,
  parseReview,
  parseScheduleState,
  sanitizePublishingError,
  YOUTUBE_UPLOAD_SCOPE,
} from "../apps/web/app/youtube-policy-review-helpers";

const FUTURE = new Date(Date.now() + 3_600_000).toISOString();
const PAST = new Date(Date.now() - 3_600_000).toISOString();

test("sanitizePublishingError allows real API copy and redacts secrets or unknown text", () => {
  assert.equal(
    sanitizePublishingError(
      "Workspace policy changed. Reload the upload preview before reviewing.",
    ),
    "Workspace policy changed. Reload the upload preview before reviewing.",
  );
  assert.equal(
    sanitizePublishingError(
      "Upstream failure Bearer ya29.secret-token-12345",
      "Safe fallback",
    ),
    "Safe fallback",
  );
  assert.equal(
    sanitizePublishingError(
      "https://example.com/upload?token=abc",
      "Safe fallback",
    ),
    "Safe fallback",
  );
  assert.equal(
    sanitizePublishingError(
      "Unexpected vendor stack trace\n  at foo (bar.js:1:2)",
      "Safe fallback",
    ),
    "Safe fallback",
  );
  assert.equal(
    sanitizePublishingError("Unknown upstream outage text", "Safe fallback"),
    "Safe fallback",
  );
});

test("error classifiers separate access denial, optional missing review, missing preparation, ineligible preview, and transient failures", () => {
  assert.equal(
    isConfirmedAccessDenial({ status: 401, message: "Please sign in." }),
    true,
  );
  assert.equal(
    isConfirmedAccessDenial({
      status: 403,
      message: "Your role does not allow this action.",
    }),
    true,
  );
  assert.equal(
    isConfirmedAccessDenial({ status: 404, message: "Workspace not found." }),
    true,
  );
  assert.equal(
    isConfirmedAccessDenial({
      status: 404,
      message: "YouTube policy review not found.",
    }),
    false,
  );
  assert.equal(
    isConfirmedAccessDenial({
      status: 404,
      message: "Publication preparation not found.",
    }),
    false,
  );
  assert.equal(
    isConfirmedAccessDenial({ status: 503, message: "Service unavailable." }),
    false,
  );

  assert.match(deniedMessageForError({ status: 401 }), /Session expired/);
  assert.match(
    deniedMessageForError({ status: 404 }),
    /workspace is unavailable/,
  );
  assert.match(deniedMessageForError({ status: 403 }), /Access denied/);

  assert.equal(
    isOptionalReviewMissing({
      status: 404,
      message: "YouTube policy review not found.",
    }),
    true,
  );
  assert.equal(
    isOptionalReviewMissing({
      status: 404,
      message: "Publication preparation not found.",
    }),
    false,
  );
  assert.equal(
    isOptionalReviewMissing({
      status: 503,
      message: "YouTube policy review not found.",
    }),
    false,
  );

  assert.equal(
    isPreparationUnavailable({
      status: 404,
      message: "Publication preparation not found.",
    }),
    true,
  );
  assert.equal(
    isPreparationUnavailable({ status: 404, message: "Content not found." }),
    true,
  );
  assert.equal(
    isPreparationUnavailable({ status: 404, message: "Workspace not found." }),
    false,
  );

  assert.equal(isPreviewIneligible({ status: 409 }), true);
  assert.equal(isPreviewIneligible({ status: 400 }), true);
  assert.equal(isPreviewIneligible({ status: 503 }), false);
});

test("hasForbiddenPrivateFields blocks sensitive keys inside nested responses", () => {
  assert.equal(
    hasForbiddenPrivateFields({ ok: true, nested: [{ a: 1 }] }),
    false,
  );
  assert.equal(hasForbiddenPrivateFields({ requestHash: "abc" }), true);
  assert.equal(
    hasForbiddenPrivateFields({ nested: { snapshotHash: "xyz" } }),
    true,
  );
  assert.equal(
    hasForbiddenPrivateFields({ nested: { uploadSessionCiphertext: "c" } }),
    true,
  );
  assert.equal(
    hasForbiddenPrivateFields({ nested: { accessTokenCiphertext: "c" } }),
    true,
  );
  assert.equal(
    hasForbiddenPrivateFields({ nested: { objectKey: "org/file.mp4" } }),
    true,
  );
});

test("parseRenderList filters eligible approved renders and rejects malformed or private payloads", () => {
  const renders = parseRenderList(
    [
      {
        id: "r1",
        contentRevision: 2,
        status: "SUCCEEDED",
        approvedAt: FUTURE,
        hasOutput: true,
        createdAt: FUTURE,
      },
      {
        id: "r2",
        contentRevision: 1,
        status: "SUCCEEDED",
        approvedAt: FUTURE,
        hasOutput: true,
        createdAt: FUTURE,
      },
      {
        id: "r3",
        contentRevision: 2,
        status: "SUCCEEDED",
        approvedAt: null,
        hasOutput: true,
        createdAt: FUTURE,
      },
      {
        id: "r4",
        contentRevision: 2,
        status: "FAILED",
        approvedAt: FUTURE,
        hasOutput: false,
        createdAt: FUTURE,
      },
    ],
    2,
  );
  assert.deepEqual(
    renders.map((r) => r.id),
    ["r1"],
  );
  assert.throws(() => parseRenderList({ items: [] }, 2));
  assert.throws(() =>
    parseRenderList(
      [
        {
          id: "r1",
          contentRevision: 2,
          status: "SUCCEEDED",
          approvedAt: FUTURE,
          hasOutput: true,
          createdAt: FUTURE,
          objectKey: "bad",
        },
      ],
      2,
    ),
  );
});

test("parseIntentList enforces contentId match, externallySubmitted false, and strips non-YouTube rows", () => {
  const rows = parseIntentList(
    [
      {
        id: "i1",
        contentId: "c1",
        contentRevision: 2,
        renderId: "r1",
        platform: "YouTube",
        status: "PREPARED",
        createdAt: FUTURE,
        externallySubmitted: false,
      },
      {
        id: "i2",
        contentId: "c1",
        contentRevision: 2,
        renderId: null,
        platform: "LinkedIn",
        status: "PREPARED",
        createdAt: FUTURE,
        externallySubmitted: false,
      },
    ],
    "c1",
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ["i1"],
  );
  assert.throws(() =>
    parseIntentList(
      [
        {
          id: "i1",
          contentId: "c-other",
          contentRevision: 2,
          renderId: "r1",
          status: "PREPARED",
          createdAt: FUTURE,
          externallySubmitted: false,
        },
      ],
      "c1",
    ),
  );
  assert.throws(() =>
    parseIntentList(
      [
        {
          id: "i1",
          contentId: "c1",
          contentRevision: 2,
          renderId: "r1",
          status: "PREPARED",
          createdAt: FUTURE,
          externallySubmitted: true,
        },
      ],
      "c1",
    ),
  );
  assert.throws(() =>
    parseIntentList(
      [
        {
          id: "i1",
          contentId: "c1",
          contentRevision: 2,
          renderId: "r1",
          status: "PREPARED",
          createdAt: FUTURE,
          externallySubmitted: false,
          requestHash: "leak",
        },
      ],
      "c1",
    ),
  );
});

test("parseChannelList rejects token fields, missing workspace/provider, and malformed scopes", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const ch = parseChannelList(
    [
      {
        id: "ch1",
        organizationId: orgId,
        provider: "YOUTUBE",
        accountLabel: "Demo",
        externalAccountId: "UC123",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        revokedAt: null,
        refreshPendingAt: null,
        tokenExpiresAt: FUTURE,
        refreshTokenExpiresAt: null,
      },
    ],
    orgId,
  );
  assert.equal(ch.length, 1);
  assert.throws(() =>
    parseChannelList([{ ...ch[0], accessTokenCiphertext: "secret" }], orgId),
  );
  assert.throws(() =>
    parseChannelList([{ ...ch[0], scopes: "invalid" }], orgId),
  );
  assert.throws(() =>
    parseChannelList([{ ...ch[0], organizationId: "other-org" }], orgId),
  );
  assert.throws(() =>
    parseChannelList([{ ...ch[0], provider: undefined }], orgId),
  );
});

test("parsePreview and parseReview validate intent, revision, render, and rules consistency", () => {
  const preview = parsePreview(
    {
      intentId: "i1",
      contentRevision: 2,
      renderId: "r1",
      snippet: { title: "Demo Title", description: "Desc" },
      policyVersion: "youtube-videos-insert-2026-10-08",
      workspacePolicyRevision: 3,
      externallySubmitted: false,
      rules: {
        allowedPrivacyStatuses: ["private", "unlisted"],
        requireSyntheticMediaDeclaration: true,
      },
    },
    "i1",
    2,
    "r1",
  );
  assert.equal(preview.workspacePolicyRevision, 3);
  assert.throws(() =>
    parsePreview({ ...preview, intentId: "i-other" }, "i1", 2, "r1"),
  );
  assert.throws(() =>
    parsePreview({ ...preview, contentRevision: 1 }, "i1", 2, "r1"),
  );
  assert.throws(() =>
    parsePreview({ ...preview, renderId: "r-other" }, "i1", 2, "r1"),
  );
  assert.throws(() =>
    parsePreview(
      {
        ...preview,
        rules: {
          allowedPrivacyStatuses: ["invalid"],
          requireSyntheticMediaDeclaration: false,
        },
      },
      "i1",
      2,
      "r1",
    ),
  );

  const review = parseReview(
    {
      id: "rev1",
      intentId: "i1",
      contentRevision: 2,
      connectionId: "ch1",
      metadata: {
        snippet: { title: "Demo Title", description: "Desc" },
        status: {
          privacyStatus: "private",
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: true,
        },
      },
      expiresAt: FUTURE,
      reviewedAt: FUTURE,
      policyVersion: "youtube-videos-insert-2026-10-08",
    },
    "i1",
    2,
  );
  assert.equal(review.connectionId, "ch1");
  assert.throws(() => parseReview({ ...review, intentId: "wrong" }, "i1", 2));
  assert.throws(() => parseReview({ ...review, contentRevision: 9 }, "i1", 2));
  assert.throws(() =>
    parseReview({ ...review, snapshotHash: "leak" }, "i1", 2),
  );
});

test("parseAttemptState and parseScheduleState enforce intent match and hide unconfirmed providerPostId", () => {
  const unknownAttempt = parseAttemptState(
    {
      attempt: {
        id: "a1",
        intentId: "i1",
        status: "UNKNOWN",
        outcomeCode: "UPLOAD_OUTCOME_UNCERTAIN",
        providerPostId: "should-not-display",
        canCheckStatus: true,
        createdAt: FUTURE,
        completedAt: null,
      },
      canPublish: false,
      canReconcile: true,
    },
    "i1",
  );
  assert.equal(unknownAttempt.attempt?.providerPostId, null);

  const confirmedAttempt = parseAttemptState(
    {
      attempt: {
        id: "a2",
        intentId: "i1",
        status: "CONFIRMED",
        outcomeCode: null,
        providerPostId: "yt123",
        canCheckStatus: false,
        createdAt: FUTURE,
        completedAt: FUTURE,
      },
      canPublish: false,
      canReconcile: false,
    },
    "i1",
  );
  assert.equal(confirmedAttempt.attempt?.providerPostId, "yt123");
  assert.throws(() =>
    parseAttemptState(
      {
        attempt: { ...confirmedAttempt.attempt, intentId: "i2" },
        canPublish: false,
        canReconcile: false,
      },
      "i1",
    ),
  );

  const sched = parseScheduleState(
    {
      schedule: {
        id: "s1",
        intentId: "i1",
        connectionId: "ch1",
        status: "SCHEDULED",
        dueAt: FUTURE,
        outcomeCode: null,
        attemptId: null,
        completedAt: null,
      },
      canSchedule: true,
    },
    "i1",
  );
  assert.equal(sched.schedule?.status, "SCHEDULED");
  assert.throws(() =>
    parseScheduleState(
      { schedule: { ...sched.schedule, status: "BOGUS" }, canSchedule: true },
      "i1",
    ),
  );
});

test("eligibility, expiry, and consistency checks detect mismatches without false historical noise", () => {
  const goodChannel = {
    id: "ch1",
    organizationId: "11111111-1111-4111-8111-111111111111",
    provider: "YOUTUBE",
    accountLabel: "Demo",
    externalAccountId: "UC1",
    scopes: [YOUTUBE_UPLOAD_SCOPE],
    revokedAt: null,
    refreshPendingAt: null,
    tokenExpiresAt: FUTURE,
    refreshTokenExpiresAt: FUTURE,
  };
  assert.equal(isChannelEligible(goodChannel), true);
  assert.equal(isChannelEligible({ ...goodChannel, revokedAt: PAST }), false);
  assert.equal(
    isChannelEligible({ ...goodChannel, refreshPendingAt: PAST }),
    false,
  );
  assert.equal(
    isChannelEligible({ ...goodChannel, tokenExpiresAt: PAST }),
    false,
  );
  assert.equal(
    isChannelEligible({ ...goodChannel, refreshTokenExpiresAt: PAST }),
    false,
  );
  assert.equal(isChannelEligible({ ...goodChannel, scopes: [] }), false);
  assert.equal(
    isChannelEligible({ ...goodChannel, tokenExpiresAt: "not-a-date" }),
    false,
  );

  const review = {
    id: "rev1",
    connectionId: "ch1",
    metadata: {
      snippet: { title: "Demo", description: "Desc" },
      status: {
        privacyStatus: "public",
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: false,
      },
    },
    expiresAt: FUTURE,
    reviewedAt: FUTURE,
    policyVersion: "v1",
  };
  assert.equal(isReviewExpired(review), false);
  assert.equal(isReviewExpired({ ...review, expiresAt: PAST }), true);
  assert.equal(isReviewExpired({ ...review, expiresAt: "invalid" }), true);

  const issues = collectConsistencyIssues({
    intent: {
      id: "i1",
      contentRevision: 2,
      renderId: "r-missing",
      status: "PREPARED",
      createdAt: FUTURE,
      externallySubmitted: false,
    },
    revision: 2,
    renders: [
      {
        id: "r-other",
        contentRevision: 2,
        status: "SUCCEEDED",
        approvedAt: FUTURE,
        hasOutput: true,
        createdAt: FUTURE,
      },
    ],
    channels: [{ ...goodChannel, revokedAt: PAST }],
    preview: {
      intentId: "i1",
      contentRevision: 2,
      renderId: "r-missing",
      snippet: { title: "Demo", description: "Desc" },
      policyVersion: "v1",
      workspacePolicyRevision: 2,
      externallySubmitted: false,
      rules: {
        allowedPrivacyStatuses: ["private"],
        requireSyntheticMediaDeclaration: true,
      },
    },
    review,
    attempt: {
      id: "a1",
      status: "CONFIRMED",
      outcomeCode: null,
      providerPostId: "yt1",
      canCheckStatus: false,
      createdAt: FUTURE,
      completedAt: FUTURE,
    },
    schedule: {
      id: "s1",
      connectionId: "ch-other",
      status: "CONFIRMED",
      dueAt: FUTURE,
      outcomeCode: null,
      attemptId: "a-other",
      completedAt: FUTURE,
    },
  });
  assert.ok(issues.some((m) => m.includes("approved render")));
  assert.ok(issues.some((m) => m.includes("visibility")));
  assert.ok(issues.some((m) => m.includes("synthetic-media")));
  assert.ok(issues.some((m) => m.includes("different channel")));
  assert.ok(issues.some((m) => m.includes("different upload attempt")));

  const historicalIssues = collectConsistencyIssues({
    intent: {
      id: "i-old",
      contentRevision: 1,
      renderId: "r-old",
      status: "INVALIDATED",
      createdAt: PAST,
      externallySubmitted: false,
    },
    revision: 2,
    renders: [],
    channels: [goodChannel],
    preview: null,
    review: null,
    attempt: null,
    schedule: null,
  });
  assert.deepEqual(historicalIssues, []);
});
