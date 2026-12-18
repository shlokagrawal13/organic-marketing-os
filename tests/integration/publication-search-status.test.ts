import "../support/isolated";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  findForbiddenPublicationStatusFields,
  parseYoutubePublishingStatus,
} from "../../packages/core/publication-status";

beforeEach(resetFixtureRateBudget);

const orgs: string[] = [];
const users: string[] = [];

after(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedWorkspace(name: string) {
  const org = await db.organization.create({ data: { name } });
  const owner = await actor(org.id, "OWNER");
  orgs.push(org.id);
  users.push(owner.id);
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Status Search Video",
      body: "Original approved script body",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
    },
  });
  const linkedinContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Status Search Post",
      body: "LinkedIn copy",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      revision: 1,
    },
  });
  return {
    org,
    owner,
    content,
    linkedinContent,
    path: `/workspaces/${org.id}`,
  };
}

test("youtube-status enforces approverRoles, tenant isolation, platform eligibility, historical retention, secret exclusion, and zero writes", async () => {
  const a = await seedWorkspace("Pub Status Workspace A");
  const b = await seedWorkspace("Pub Status Workspace B");

  const ytIntent = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: a.content.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "YouTube",
      status: "INVALIDATED",
      requestKey: randomUUID(),
      requestHash: "secret-intent-hash-marker",
      snapshot: {
        title: "Historical YouTube Upload",
        claimReview: { sourceUrl: "https://internal.example/private" },
      },
    },
  });
  const liIntent = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: a.linkedinContent.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "LinkedIn",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "li-hash-marker",
      snapshot: { title: "LinkedIn Preparation" },
    },
  });
  const connA = await db.socialConnection.create({
    data: {
      organizationId: a.org.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-secret-channel-a",
      accountLabel: "Secret Channel Label A",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "access-token-secret-marker",
    },
  });
  const attempt = await db.publicationAttempt.create({
    data: {
      organizationId: a.org.id,
      intentId: ytIntent.id,
      connectionId: connA.id,
      contentId: a.content.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "secret-attempt-hash-marker",
      status: "CONFIRMED",
      providerPostId: "yt-provider-post-id-secret",
      providerRequestId: "yt-provider-req-secret",
      outcomeCode: "RAW_OUTCOME_SECRET_CODE",
      uploadSessionCiphertext: "upload-session-secret-cipher",
      mediaSha256: "deadbeef".repeat(8),
      mediaBytes: 12345,
      startedAt: new Date("2026-12-10T10:00:00.000Z"),
      completedAt: new Date("2026-12-10T10:01:00.000Z"),
    },
  });
  const schedule = await db.publicationSchedule.create({
    data: {
      organizationId: a.org.id,
      intentId: ytIntent.id,
      connectionId: connA.id,
      actorId: a.owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-10T09:59:00.000Z"),
      guidanceFingerprint: "f".repeat(64),
      status: "CONFIRMED",
      claimedAt: new Date("2026-12-10T09:59:30.000Z"),
      completedAt: new Date("2026-12-10T10:01:00.000Z"),
      outcomeCode: "RAW_SCHEDULE_OUTCOME_SECRET",
      attemptId: attempt.id,
    },
  });

  // Move draft forward to rev 2; historical rev 1 evidence must remain intact
  await db.contentItem.update({
    where: { id: a.content.id },
    data: { title: "Revised Draft v2", status: "DRAFT", revision: 2 },
  });

  const auditsBefore = await db.auditLog.count({
    where: { organizationId: a.org.id },
  });

  // Unauthenticated and malformed UUID
  assert.equal(
    (
      await fetch(
        `${base}${a.path}/publication-intents/${ytIntent.id}/youtube-status`,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await a.owner.call(
        `${a.path}/publication-intents/not-a-uuid/youtube-status`,
      )
    ).status,
    400,
  );

  // Missing, foreign, and non-YouTube targets return indistinguishable 404
  const missingRes = await a.owner.call(
    `${a.path}/publication-intents/${randomUUID()}/youtube-status`,
  );
  const foreignRes = await b.owner.call(
    `${b.path}/publication-intents/${ytIntent.id}/youtube-status`,
  );
  const nonYtRes = await a.owner.call(
    `${a.path}/publication-intents/${liIntent.id}/youtube-status`,
  );
  assert.equal(missingRes.status, 404);
  assert.equal(foreignRes.status, 404);
  assert.equal(nonYtRes.status, 404);
  assert.equal(
    foreignRes.body?.error?.message,
    missingRes.body?.error?.message,
  );
  assert.equal(nonYtRes.body?.error?.message, missingRes.body?.error?.message);

  // Non-YouTube preparation exposes canViewYoutubePublishingStatus: false
  const liDetail = await a.owner.call(
    `${a.path}/publication-intents/${liIntent.id}`,
  );
  assert.equal(liDetail.status, 200);
  assert.equal(liDetail.body.canViewYoutubePublishingStatus, false);

  // Role matrix across all 6 workspace roles
  for (const role of [
    "OWNER",
    "ADMIN",
    "EDITOR",
    "CREATOR",
    "ANALYST",
    "CLIENT",
  ] as const) {
    const member = await actor(a.org.id, role);
    users.push(member.id);
    const allowed = ["OWNER", "ADMIN", "EDITOR"].includes(role);
    const detail = await member.call(
      `${a.path}/publication-intents/${ytIntent.id}`,
    );
    assert.equal(detail.status, 200);
    assert.equal(detail.body.canViewYoutubePublishingStatus, allowed);

    const statusRes = await fetch(
      `${base}${a.path}/publication-intents/${ytIntent.id}/youtube-status`,
      { headers: member.headers },
    );
    if (!allowed) {
      assert.equal(statusRes.status, 403);
    } else {
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.headers.get("cache-control"), "no-store");
      const body = await statusRes.json();
      const parsed = parseYoutubePublishingStatus(body, {
        organizationId: a.org.id,
        intentId: ytIntent.id,
        contentId: a.content.id,
        contentRevision: 1,
      });
      assert.equal(parsed.ok, true);
      if (parsed.ok) {
        assert.equal(parsed.data.intentStatus, "INVALIDATED");
        assert.equal(parsed.data.historicalContentChanged, true);
        assert.equal(parsed.data.schedule.state, "RECORDED");
        assert.equal(parsed.data.schedule.record?.id, schedule.id);
        assert.equal(parsed.data.schedule.record?.status, "CONFIRMED");
        assert.equal(parsed.data.attempt.state, "RECORDED");
        assert.equal(parsed.data.attempt.record?.id, attempt.id);
        assert.equal(parsed.data.attempt.record?.status, "CONFIRMED");
      }
      assert.deepEqual(findForbiddenPublicationStatusFields(body), []);
      const rawText = JSON.stringify(body);
      for (const secret of [
        "yt-provider-post-id-secret",
        "yt-provider-req-secret",
        "RAW_OUTCOME_SECRET_CODE",
        "RAW_SCHEDULE_OUTCOME_SECRET",
        "upload-session-secret-cipher",
        "access-token-secret-marker",
        "secret-intent-hash-marker",
        "secret-attempt-hash-marker",
        "ext-secret-channel-a",
        "Secret Channel Label A",
      ]) {
        assert.equal(rawText.includes(secret), false, `Leaked ${secret}`);
      }
    }

    // Revoking membership immediately denies access
    await db.membership.delete({
      where: {
        userId_organizationId: { userId: member.id, organizationId: a.org.id },
      },
    });
    assert.equal(
      (
        await member.call(
          `${a.path}/publication-intents/${ytIntent.id}/youtube-status`,
        )
      ).status,
      404,
    );
  }

  // Zero writes from all read calls
  assert.equal(
    await db.auditLog.count({ where: { organizationId: a.org.id } }),
    auditsBefore,
  );
  assert.equal(
    (
      await db.publicationIntent.findUniqueOrThrow({
        where: { id: ytIntent.id },
      })
    ).status,
    "INVALIDATED",
  );
});

test("youtube-status distinguishes NONE from UNAVAILABLE on foreign or wrong-revision linked records", async () => {
  const a = await seedWorkspace("Pub Status Inconsistent A");
  const b = await seedWorkspace("Pub Status Inconsistent B");

  const emptyIntent = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: a.content.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "empty-hash",
      snapshot: { title: "No Schedule Or Attempt" },
    },
  });
  const emptyRes = await a.owner.call(
    `${a.path}/publication-intents/${emptyIntent.id}/youtube-status`,
  );
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.body.schedule, { state: "NONE", record: null });
  assert.deepEqual(emptyRes.body.attempt, { state: "NONE", record: null });

  const mismatchIntent = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: a.content.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "mismatch-hash",
      snapshot: { title: "Mismatch Evidence" },
    },
  });
  const foreignConn = await db.socialConnection.create({
    data: {
      organizationId: b.org.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-foreign-b",
      accountLabel: "Foreign B Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "foreign-cipher",
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: a.org.id,
      intentId: mismatchIntent.id,
      connectionId: foreignConn.id,
      actorId: a.owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-20T10:00:00.000Z"),
      status: "SCHEDULED",
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: a.org.id,
      intentId: mismatchIntent.id,
      connectionId: foreignConn.id,
      contentId: a.content.id,
      contentRevision: 2,
      requestKey: randomUUID(),
      requestHash: "bad-rev-hash",
      status: "UNKNOWN",
      providerPostId: "must-not-leak",
    },
  });

  const mismatchRes = await a.owner.call(
    `${a.path}/publication-intents/${mismatchIntent.id}/youtube-status`,
  );
  assert.equal(mismatchRes.status, 200);
  assert.deepEqual(mismatchRes.body.schedule, {
    state: "UNAVAILABLE",
    record: null,
  });
  assert.deepEqual(mismatchRes.body.attempt, {
    state: "UNAVAILABLE",
    record: null,
  });
  assert.equal(
    JSON.stringify(mismatchRes.body).includes("must-not-leak"),
    false,
  );
  assert.equal(
    JSON.stringify(mismatchRes.body).includes(foreignConn.id),
    false,
  );
});
