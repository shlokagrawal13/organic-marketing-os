import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { db, actor, draft, scene } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";
import { ObjectStore } from "../../packages/core/object-store";
import {
  youtubePolicySourceFingerprint,
  youtubePolicyVersion,
} from "../../packages/core/youtube-policy";
import {
  enterPublicationSubmission,
  ownedYoutubeUploadSession,
  persistYoutubeUploadSession,
  reservePublicationAttempt,
} from "../../apps/api/src/publication-attempts";
import {
  createPublicationSchedule,
  previewPublicationScheduleGuidance,
  runDuePublicationSchedules,
} from "../../apps/api/src/publication-scheduler";
import { dispatchReviewedYoutubeVideo } from "../../apps/api/src/youtube-dispatch";
import { evaluateManualGuidance } from "../../apps/api/src/posting-guidance";

const orgs: string[] = [];
const users: string[] = [];
const envBackup: Record<string, string | undefined> = {
  SOCIAL_TOKEN_ENCRYPTION_KEY: process.env.SOCIAL_TOKEN_ENCRYPTION_KEY,
  YOUTUBE_LIVE_DISPATCH_ENABLED: process.env.YOUTUBE_LIVE_DISPATCH_ENABLED,
  YOUTUBE_SCHEDULED_DISPATCH_ENABLED:
    process.env.YOUTUBE_SCHEDULED_DISPATCH_ENABLED,
  YOUTUBE_POLICY_REVIEWED_VERSION: process.env.YOUTUBE_POLICY_REVIEWED_VERSION,
  YOUTUBE_POLICY_REVIEWED_AT: process.env.YOUTUBE_POLICY_REVIEWED_AT,
  YOUTUBE_POLICY_SOURCE_FINGERPRINT:
    process.env.YOUTUBE_POLICY_SOURCE_FINGERPRINT,
};

after(async () => {
  for (const [k, v] of Object.entries(envBackup)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await db.publicationSchedule.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.publicationAttempt.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.publicationPolicyReview.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.socialConnection.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test("expired refresh grant with valid access token blocks review, reserve, submit, session, schedule, and dispatch while nullable/future grants remain allowed", async () => {
  const key = randomBytes(32).toString("base64");
  process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = key;
  process.env.YOUTUBE_LIVE_DISPATCH_ENABLED = "true";
  process.env.YOUTUBE_SCHEDULED_DISPATCH_ENABLED = "true";
  process.env.YOUTUBE_POLICY_REVIEWED_VERSION = youtubePolicyVersion;
  process.env.YOUTUBE_POLICY_SOURCE_FINGERPRINT =
    youtubePolicySourceFingerprint;
  process.env.YOUTUBE_POLICY_REVIEWED_AT = new Date().toISOString();

  const org = await db.organization.create({
    data: { name: `Grant Expiry ${randomUUID().slice(0, 6)}` },
  });
  const otherOrg = await db.organization.create({
    data: { name: `Grant Expiry Other ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id, otherOrg.id);
  const owner = await actor(org.id, "OWNER");
  const outsider = await actor(otherOrg.id, "OWNER");
  users.push(owner.id, outsider.id);

  const root = `/workspaces/${org.id}`;
  const videoBytes = Buffer.from("synthetic-grant-expiry-video");
  const rendered = new Map<string, Buffer>();
  const store = {
    configured: true,
    async get(outputKey: string) {
      const buf = rendered.get(outputKey);
      assert.ok(buf);
      return { Body: Readable.from([buf]) };
    },
  } as ObjectStore;

  const makeConn = async (
    externalAccountId: string,
    refreshTokenExpiresAt: Date | null,
    tokenExpiresAt = new Date(Date.now() + 3_600_000),
  ) => {
    const identity = {
      organizationId: org.id,
      provider: "YOUTUBE" as const,
      externalAccountId,
    };
    return db.socialConnection.create({
      data: {
        ...identity,
        accountLabel: externalAccountId,
        scopes: ["https://www.googleapis.com/auth/youtube.upload"],
        accessTokenCiphertext: encryptSocialToken(
          "fixture-access",
          identity,
          key,
        ),
        refreshTokenCiphertext: encryptSocialToken(
          "fixture-refresh",
          identity,
          key,
        ),
        tokenExpiresAt,
        refreshTokenExpiresAt,
      },
    });
  };

  const prepared = async (title: string) => {
    const content = await owner.call(root + "/content", "POST", {
      ...draft,
      title,
      platform: "YouTube",
      format: "Video",
      scenes: [scene],
    });
    assert.equal(content.status, 201);
    assert.equal(
      (
        await owner.call(root + `/content/${content.body.id}/review`, "POST", {
          revision: 1,
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await owner.call(root + `/content/${content.body.id}/approve`, "POST", {
          revision: 1,
          factsAndRightsReviewed: true,
        })
      ).status,
      201,
    );
    const outputKey = `${org.id}/private-video/${randomUUID()}`;
    rendered.set(outputKey, videoBytes);
    const render = await db.renderJob.create({
      data: {
        organizationId: org.id,
        contentId: content.body.id,
        contentRevision: 1,
        actorId: owner.id,
        requestKey: randomUUID(),
        requestHash: "synthetic-grant-expiry",
        snapshot: { ...draft, format: "Video", scenes: [scene] },
        options: {},
        totalScenes: 1,
        status: "SUCCEEDED",
        outputKey,
        outputBytes: videoBytes.length,
        approvedAt: new Date(),
        approvedBy: owner.id,
      },
    });
    const intent = await owner.call(root + "/publication-intents", "POST", {
      contentId: content.body.id,
      revision: 1,
      renderId: render.id,
      requestKey: randomUUID(),
    });
    assert.equal(intent.status, 201);
    return intent.body as {
      id: string;
      contentId: string;
      contentRevision: number;
      renderId: string;
    };
  };

  const reviewPayload = (connectionId: string) => ({
    connectionId,
    privacyStatus: "private",
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia: true,
    metadataReviewed: true,
    audienceReviewed: true,
    syntheticMediaReviewed: true,
    rightsAndPlatformRulesReviewed: true,
  });

  // 1) Valid access token + expired refresh grant: HTTP review is blocked with 409, outsider gets 404
  const expiredGrantConn = await makeConn(
    "UCexpired_grant_12345",
    new Date(Date.now() - 1_000),
  );
  const intentExpired = await prepared("Expired Grant Video");
  const blockedReview = await owner.call(
    `${root}/publication-intents/${intentExpired.id}/youtube-policy-review`,
    "POST",
    reviewPayload(expiredGrantConn.id),
  );
  assert.equal(blockedReview.status, 409);
  assert.equal(
    await db.publicationPolicyReview.count({
      where: { intentId: intentExpired.id },
    }),
    0,
  );
  assert.equal(
    (
      await outsider.call(
        `/workspaces/${otherOrg.id}/publication-intents/${intentExpired.id}/youtube-policy-review`,
        "POST",
        reviewPayload(expiredGrantConn.id),
      )
    ).status,
    404,
  );

  // 2) Positive controls: nullable refreshTokenExpiresAt and valid future grant both pass HTTP review
  const nullableGrantConn = await makeConn("UCnullable_grant_12345", null);
  const intentNullable = await prepared("Nullable Grant Video");
  const okNullable = await owner.call(
    `${root}/publication-intents/${intentNullable.id}/youtube-policy-review`,
    "POST",
    reviewPayload(nullableGrantConn.id),
  );
  assert.equal(okNullable.status, 201);

  const expiringConn = await makeConn(
    "UCexpiring_later_12345",
    new Date(Date.now() + 86_400_000),
  );
  const intentAfterExpiry = await prepared("Expire Between Review And Action");
  const okFuture = await owner.call(
    `${root}/publication-intents/${intentAfterExpiry.id}/youtube-policy-review`,
    "POST",
    reviewPayload(expiringConn.id),
  );
  assert.equal(okFuture.status, 201);

  // Reserve a valid attempt BEFORE grant expires so we can verify enterPublicationSubmission & historical preservation
  const intentReserved = await prepared("Reserved Before Expiry");
  assert.equal(
    (
      await owner.call(
        `${root}/publication-intents/${intentReserved.id}/youtube-policy-review`,
        "POST",
        reviewPayload(expiringConn.id),
      )
    ).status,
    201,
  );
  const reservedAttempt = await reservePublicationAttempt(db, {
    organizationId: org.id,
    intentId: intentReserved.id,
    connectionId: expiringConn.id,
    requestKey: randomUUID(),
    actorId: owner.id,
    media: {
      sha256: "a".repeat(64),
      bytes: videoBytes.length,
      outputKey: (
        await db.renderJob.findUniqueOrThrow({
          where: { id: intentReserved.renderId },
        })
      ).outputKey!,
    },
  });

  // Schedule a valid post BEFORE grant expires
  const intentScheduled = await prepared("Scheduled Before Expiry");
  assert.equal(
    (
      await owner.call(
        `${root}/publication-intents/${intentScheduled.id}/youtube-policy-review`,
        "POST",
        reviewPayload(expiringConn.id),
      )
    ).status,
    201,
  );
  const dueAt = new Date(Date.now() + 120_000);
  const schedGuidance = await previewPublicationScheduleGuidance(db, {
    organizationId: org.id,
    actorId: owner.id,
    intentId: intentScheduled.id,
    connectionId: expiringConn.id,
    dueAt,
  });
  const scheduled = await createPublicationSchedule(db, {
    organizationId: org.id,
    actorId: owner.id,
    intentId: intentScheduled.id,
    connectionId: expiringConn.id,
    requestKey: randomUUID(),
    dueAt,
    guidanceFingerprint: schedGuidance.fingerprint,
    guidanceAcknowledged: true,
  });
  assert.equal(scheduled.status, "SCHEDULED");

  // Also create a historical CONFIRMED attempt to verify preservation
  const intentHistorical = await prepared("Historical Confirmed");
  assert.equal(
    (
      await owner.call(
        `${root}/publication-intents/${intentHistorical.id}/youtube-policy-review`,
        "POST",
        reviewPayload(expiringConn.id),
      )
    ).status,
    201,
  );
  const historical = await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intentHistorical.id,
      connectionId: expiringConn.id,
      contentId: intentHistorical.contentId,
      contentRevision: intentHistorical.contentRevision,
      requestKey: randomUUID(),
      requestHash: "historical-fixture",
      status: "CONFIRMED",
      providerPostId: "hist-video-01",
      outcomeCode: "receipt",
      completedAt: new Date(),
    },
  });

  // Also prepare an upload session row to verify persist/owned block after grant expires
  const intentSession = await prepared("Session Before Expiry");
  assert.equal(
    (
      await owner.call(
        `${root}/publication-intents/${intentSession.id}/youtube-policy-review`,
        "POST",
        reviewPayload(expiringConn.id),
      )
    ).status,
    201,
  );
  const sessionAttempt = await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intentSession.id,
      connectionId: expiringConn.id,
      contentId: intentSession.contentId,
      contentRevision: intentSession.contentRevision,
      requestKey: randomUUID(),
      requestHash: "session-fixture",
      status: "SUBMITTING",
      mediaSha256: "b".repeat(64),
      mediaBytes: videoBytes.length,
      startedAt: new Date(),
    },
  });

  // 3) Expire ONLY refreshTokenExpiresAt (access token stays valid for ~1h)
  await db.socialConnection.update({
    where: { id: expiringConn.id },
    data: { refreshTokenExpiresAt: new Date(Date.now() - 1_000) },
  });

  let providerCalls = 0;
  const spyFetch = (async () => {
    providerCalls += 1;
    throw new Error("provider must not be called when refresh grant expired");
  }) as typeof fetch;

  // Reserve blocked, no new attempt created
  await assert.rejects(
    () =>
      reservePublicationAttempt(db, {
        organizationId: org.id,
        intentId: intentAfterExpiry.id,
        connectionId: expiringConn.id,
        requestKey: randomUUID(),
        actorId: owner.id,
      }),
    /authorized YouTube upload connection/,
  );
  assert.equal(
    await db.publicationAttempt.count({
      where: { intentId: intentAfterExpiry.id },
    }),
    0,
  );

  // Dispatch blocked, 0 provider calls, 0 new attempts
  await assert.rejects(
    () =>
      dispatchReviewedYoutubeVideo(
        db,
        store,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentAfterExpiry.id,
          connectionId: expiringConn.id,
          requestKey: randomUUID(),
        },
        spyFetch,
      ),
    /authorized YouTube upload connection/,
  );
  assert.equal(providerCalls, 0);
  assert.equal(
    await db.publicationAttempt.count({
      where: { intentId: intentAfterExpiry.id },
    }),
    0,
  );

  // Existing RESERVED attempt cannot enter SUBMITTING after grant expires
  await assert.rejects(
    () =>
      enterPublicationSubmission(db, {
        organizationId: org.id,
        attemptId: reservedAttempt.id,
        expectedVersion: reservedAttempt.version,
        actorId: owner.id,
      }),
    /authorized YouTube upload connection/,
  );
  assert.equal(
    (
      await db.publicationAttempt.findUniqueOrThrow({
        where: { id: reservedAttempt.id },
      })
    ).status,
    "RESERVED",
  );

  // persistYoutubeUploadSession and ownedYoutubeUploadSession reject
  const sessionUri =
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=expiry-check";
  await assert.rejects(
    () =>
      persistYoutubeUploadSession(db, {
        organizationId: org.id,
        attemptId: sessionAttempt.id,
        expectedVersion: sessionAttempt.version,
        actorId: owner.id,
        sessionUri,
      }),
    /authorized YouTube upload connection/,
  );
  await db.publicationAttempt.update({
    where: { id: sessionAttempt.id },
    data: {
      uploadSessionCiphertext: encryptSocialToken(
        sessionUri,
        {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UCexpiring_later_12345:attempt:${sessionAttempt.id}`,
        },
        key,
      ),
    },
  });
  await assert.rejects(
    () =>
      ownedYoutubeUploadSession(db, {
        organizationId: org.id,
        attemptId: sessionAttempt.id,
      }),
    /authorized YouTube upload connection/,
  );

  // Scheduling guidance preview and schedule creation both reject
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(db, {
        organizationId: org.id,
        actorId: owner.id,
        intentId: intentAfterExpiry.id,
        connectionId: expiringConn.id,
        dueAt: new Date(Date.now() + 180_000),
      }),
    /authorized YouTube upload connection/,
  );
  await assert.rejects(
    () =>
      createPublicationSchedule(db, {
        organizationId: org.id,
        actorId: owner.id,
        intentId: intentAfterExpiry.id,
        connectionId: expiringConn.id,
        requestKey: randomUUID(),
        dueAt: new Date(Date.now() + 180_000),
        guidanceFingerprint: "0".repeat(64),
        guidanceAcknowledged: true,
      }),
    /authorized YouTube upload connection/,
  );
  assert.equal(
    await db.publicationSchedule.count({
      where: { intentId: intentAfterExpiry.id },
    }),
    0,
  );

  // Due worker stops scheduled row before claiming or calling provider
  const claimed = await runDuePublicationSchedules(
    db,
    store,
    spyFetch,
    new Date(dueAt.getTime() + 1_000),
  );
  assert.equal(claimed, 0);
  assert.equal(providerCalls, 0);
  const afterSchedule = await db.publicationSchedule.findUniqueOrThrow({
    where: { id: scheduled.id },
  });
  assert.equal(afterSchedule.status, "NEEDS_REVIEW");
  assert.equal(afterSchedule.outcomeCode, "PRECHECK_FAILED");
  assert.equal(
    await db.publicationAttempt.count({
      where: { intentId: intentScheduled.id },
    }),
    0,
  );

  // Historical confirmed record remains untouched
  const kept = await db.publicationAttempt.findUniqueOrThrow({
    where: { id: historical.id },
  });
  assert.equal(kept.status, "CONFIRMED");
  assert.equal(kept.providerPostId, "hist-video-01");
  assert.equal(
    await db.publicationPolicyReview.count({
      where: { id: okFuture.body.id },
    }),
    1,
  );

  // Also sanity-check manual guidance contract on nullable grant remains usable
  const manualOk = await db.$transaction((tx) =>
    evaluateManualGuidance(tx, {
      organizationId: org.id,
      connectionId: nullableGrantConn.id,
      intentId: intentNullable.id,
      contentRevision: intentNullable.contentRevision,
      renderId: intentNullable.renderId,
      checkedAt: new Date(),
    }),
  );
  assert.ok(manualOk.fingerprint.length === 64);
});
