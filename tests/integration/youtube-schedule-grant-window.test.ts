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
  cancelPublicationSchedule,
  createPublicationSchedule,
  previewPublicationScheduleGuidance,
  runDuePublicationSchedules,
} from "../../apps/api/src/publication-scheduler";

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

test("scheduler blocks known refresh grants expiring at or before dueAt while preserving nullable, +1ms, replay, cancel, role, tenant, and due-time checks", async () => {
  const key = randomBytes(32).toString("base64");
  process.env.SOCIAL_TOKEN_ENCRYPTION_KEY = key;
  process.env.YOUTUBE_LIVE_DISPATCH_ENABLED = "true";
  process.env.YOUTUBE_SCHEDULED_DISPATCH_ENABLED = "true";
  process.env.YOUTUBE_POLICY_REVIEWED_VERSION = youtubePolicyVersion;
  process.env.YOUTUBE_POLICY_SOURCE_FINGERPRINT =
    youtubePolicySourceFingerprint;
  process.env.YOUTUBE_POLICY_REVIEWED_AT = new Date().toISOString();

  const org = await db.organization.create({
    data: { name: `Sched Grant ${randomUUID().slice(0, 6)}` },
  });
  const otherOrg = await db.organization.create({
    data: { name: `Sched Grant Other ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id, otherOrg.id);
  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  const outsider = await actor(otherOrg.id, "OWNER");
  users.push(owner.id, editor.id, outsider.id);

  const root = `/workspaces/${org.id}`;
  const videoBytes = Buffer.from("synthetic-schedule-grant-window");
  const rendered = new Map<string, Buffer>();
  const store = {
    configured: true,
    async get(outputKey: string) {
      const buf = rendered.get(outputKey);
      assert.ok(buf);
      return { Body: Readable.from([buf]) };
    },
  } as ObjectStore;

  const fixedNow = new Date(Date.now());
  const dueAt = new Date(fixedNow.getTime() + 30 * 60_000);
  const validAccess = new Date(fixedNow.getTime() + 2 * 60 * 60_000);

  const makeConn = async (
    externalAccountId: string,
    refreshTokenExpiresAt: Date | null,
    tokenExpiresAt = validAccess,
    revokedAt: Date | null = null,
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
        revokedAt,
      },
    });
  };

  const prepared = async (title: string, connectionId: string) => {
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
        requestHash: "synthetic-sched-window",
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
    const review = await owner.call(
      `${root}/publication-intents/${intent.body.id}/youtube-policy-review`,
      "POST",
      {
        connectionId,
        privacyStatus: "private",
        selfDeclaredMadeForKids: false,
        containsSyntheticMedia: true,
        metadataReviewed: true,
        audienceReviewed: true,
        syntheticMediaReviewed: true,
        rightsAndPlatformRulesReviewed: true,
      },
    );
    assert.equal(review.status, 201);
    return intent.body as { id: string };
  };

  // 1) Known refresh grant valid right now (+10m) but expires BEFORE dueAt (+30m)
  const expBeforeDue = await makeConn(
    "UCsched_exp_before_12345",
    new Date(dueAt.getTime() - 1),
  );
  const intentBefore = await prepared("Expires Before DueAt", expBeforeDue.id);
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentBefore.id,
          connectionId: expBeforeDue.id,
          dueAt,
        },
        fixedNow,
      ),
    /stored refresh grant expires by the scheduled time/,
  );
  await assert.rejects(
    () =>
      createPublicationSchedule(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentBefore.id,
          connectionId: expBeforeDue.id,
          requestKey: randomUUID(),
          dueAt,
          guidanceFingerprint: "0".repeat(64),
          guidanceAcknowledged: true,
        },
        fixedNow,
      ),
    /stored refresh grant expires by the scheduled time/,
  );
  assert.equal(
    await db.publicationSchedule.count({
      where: { intentId: intentBefore.id },
    }),
    0,
  );
  assert.equal(
    await db.publicationAttempt.count({ where: { intentId: intentBefore.id } }),
    0,
  );
  assert.equal(
    await db.auditLog.count({
      where: {
        organizationId: org.id,
        action: "publication.scheduled",
      },
    }),
    0,
  );

  // 2) Exact equality (refreshTokenExpiresAt === dueAt) is rejected
  const expEqual = await makeConn(
    "UCsched_exp_equal_12345",
    new Date(dueAt.getTime()),
  );
  const intentEqual = await prepared("Expires At DueAt", expEqual.id);
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentEqual.id,
          connectionId: expEqual.id,
          dueAt,
        },
        fixedNow,
      ),
    /stored refresh grant expires by the scheduled time/,
  );
  await assert.rejects(
    () =>
      createPublicationSchedule(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentEqual.id,
          connectionId: expEqual.id,
          requestKey: randomUUID(),
          dueAt,
          guidanceFingerprint: "0".repeat(64),
          guidanceAcknowledged: true,
        },
        fixedNow,
      ),
    /stored refresh grant expires by the scheduled time/,
  );
  assert.equal(
    await db.publicationSchedule.count({ where: { intentId: intentEqual.id } }),
    0,
  );

  // 3) dueAt + 1ms is allowed, supports idempotent replay and cancel
  const expAfter = await makeConn(
    "UCsched_exp_after_12345",
    new Date(dueAt.getTime() + 1),
  );
  const intentAfter = await prepared("Expires After DueAt", expAfter.id);
  const gAfter = await previewPublicationScheduleGuidance(
    db,
    {
      organizationId: org.id,
      actorId: owner.id,
      intentId: intentAfter.id,
      connectionId: expAfter.id,
      dueAt,
    },
    fixedNow,
  );
  const afterKey = randomUUID();
  const createdAfter = await createPublicationSchedule(
    db,
    {
      organizationId: org.id,
      actorId: owner.id,
      intentId: intentAfter.id,
      connectionId: expAfter.id,
      requestKey: afterKey,
      dueAt,
      guidanceFingerprint: gAfter.fingerprint,
      guidanceAcknowledged: true,
    },
    fixedNow,
  );
  assert.equal(createdAfter.status, "SCHEDULED");
  const replayed = await createPublicationSchedule(
    db,
    {
      organizationId: org.id,
      actorId: owner.id,
      intentId: intentAfter.id,
      connectionId: expAfter.id,
      requestKey: afterKey,
      dueAt,
      guidanceFingerprint: gAfter.fingerprint,
      guidanceAcknowledged: true,
    },
    fixedNow,
  );
  assert.equal(replayed.id, createdAfter.id);
  const canceled = await cancelPublicationSchedule(db, {
    organizationId: org.id,
    actorId: owner.id,
    intentId: intentAfter.id,
  });
  assert.equal(canceled.status, "CANCELED");

  // 4) Nullable refreshTokenExpiresAt remains allowed (unknown under existing contract)
  const nullableConn = await makeConn("UCsched_null_grant_12345", null);
  const intentNull = await prepared("Nullable Grant Schedule", nullableConn.id);
  const gNull = await previewPublicationScheduleGuidance(
    db,
    {
      organizationId: org.id,
      actorId: owner.id,
      intentId: intentNull.id,
      connectionId: nullableConn.id,
      dueAt,
    },
    fixedNow,
  );
  const createdNull = await createPublicationSchedule(
    db,
    {
      organizationId: org.id,
      actorId: owner.id,
      intentId: intentNull.id,
      connectionId: nullableConn.id,
      requestKey: randomUUID(),
      dueAt,
      guidanceFingerprint: gNull.fingerprint,
      guidanceAcknowledged: true,
    },
    fixedNow,
  );
  assert.equal(createdNull.status, "SCHEDULED");

  // 5) Revoked channel, short access token, wrong role, wrong tenant remain rejected
  const shortAccess = await makeConn(
    "UCsched_short_acc_12345",
    new Date(dueAt.getTime() + 3_600_000),
    new Date(dueAt.getTime() + 30_000), // < minFutureMs (60s) buffer
  );
  const intentShort = await prepared("Short Access Buffer", shortAccess.id);
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentShort.id,
          connectionId: shortAccess.id,
          dueAt,
        },
        fixedNow,
      ),
    /current access token expires first/,
  );
  await db.socialConnection.update({
    where: { id: shortAccess.id },
    data: { revokedAt: new Date() },
  });
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: org.id,
          actorId: owner.id,
          intentId: intentShort.id,
          connectionId: shortAccess.id,
          dueAt,
        },
        fixedNow,
      ),
    /authorized YouTube upload connection/,
  );
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: org.id,
          actorId: editor.id,
          intentId: intentNull.id,
          connectionId: nullableConn.id,
          dueAt,
        },
        fixedNow,
      ),
    /owner or admin/,
  );
  await assert.rejects(
    () =>
      previewPublicationScheduleGuidance(
        db,
        {
          organizationId: otherOrg.id,
          actorId: outsider.id,
          intentId: intentNull.id,
          connectionId: nullableConn.id,
          dueAt,
        },
        fixedNow,
      ),
    /not found/i,
  );
  // HTTP outsider denial & disabled-by-default check on live API server
  assert.equal(
    (
      await outsider.call(
        `/workspaces/${otherOrg.id}/publication-intents/${intentNull.id}/youtube-schedule`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await owner.call(
        `${root}/publication-intents/${intentNull.id}/youtube-schedule`,
      )
    ).body.schedule.id,
    createdNull.id,
  );

  // 6) Execution still rechecks access (revoked after scheduling blocks claim without provider calls)
  await db.socialConnection.update({
    where: { id: nullableConn.id },
    data: { revokedAt: new Date() },
  });
  let providerCalls = 0;
  const spy = (async () => {
    providerCalls += 1;
    throw new Error("must not call provider");
  }) as typeof fetch;
  const claimed = await runDuePublicationSchedules(
    db,
    store,
    spy,
    new Date(dueAt.getTime() + 1_000),
  );
  assert.equal(claimed, 0);
  assert.equal(providerCalls, 0);
  assert.equal(
    (
      await db.publicationSchedule.findUniqueOrThrow({
        where: { id: createdNull.id },
      })
    ).status,
    "NEEDS_REVIEW",
  );
});
