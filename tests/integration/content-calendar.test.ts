import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db, draft } from "../support/http";
import { findForbiddenContentCalendarFields } from "../../packages/core/content-calendar";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length > 0) {
    await db.publicationSchedule.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.publicationIntent.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.socialConnection.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("CONTENT-01A HTTP: tenant isolation, auth, strict window validation, readiness/schedule visibility, pagination, and read-only safety", async () => {
  const org = await db.organization.create({
    data: { name: "Calendar HTTP Alpha" },
  });
  const otherOrg = await db.organization.create({
    data: { name: "Calendar HTTP Beta" },
  });
  orgIds.push(org.id, otherOrg.id);

  const [owner, creator, analyst, outsider] = await Promise.all([
    actor(org.id, "OWNER"),
    actor(org.id, "CREATOR"),
    actor(org.id, "ANALYST"),
    actor(otherOrg.id, "OWNER"),
  ]);
  userIds.push(owner.id, creator.id, analyst.id, outsider.id);

  const endpoint = `/workspaces/${org.id}/content/calendar`;
  const now = Date.now();
  const windowStart = new Date(now - 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString();
  const inWindowPlanned = new Date(now + 2 * 24 * 60 * 60 * 1000).toISOString();
  const inWindowDue = new Date(now + 5 * 24 * 60 * 60 * 1000).toISOString();

  // Unauthenticated and cross-tenant requests
  const unauthRes = await fetch(`${base}${endpoint}`);
  assert.equal(unauthRes.status, 401);

  assert.equal((await outsider.call(endpoint)).status, 404);

  // Strict query validation -> 400
  for (const qs of [
    "startDate=2026-12-01",
    `startDate=${encodeURIComponent(windowEnd)}&endDate=${encodeURIComponent(windowStart)}`,
    `startDate=2026-01-01T00:00:00.000Z&endDate=2026-06-01T00:00:00.000Z`,
    "campaignId=not-a-uuid",
    "status=PUBLISHED",
    "platform=Mastodon",
    "format=Audio",
    "approval=BYPASSED",
    "readiness=LIVE",
    "take=0",
    "take=101",
    "cursor=bad-uuid",
    "unexpectedParam=1",
  ]) {
    const invalid = await owner.call(`${endpoint}?${qs}`);
    assert.equal(
      invalid.status,
      400,
      `Expected 400 for query ?${qs}, got ${invalid.status}`,
    );
  }

  // Create campaigns in both tenants to test filtering + cross-tenant campaignId isolation
  const campA = await owner.call(`/workspaces/${org.id}/campaigns`, "POST", {
    name: "Calendar Campaign A",
    goal: "Consistent publishing",
    audience: "Builders",
  });
  assert.equal(campA.status, 201);

  const campB = await outsider.call(
    `/workspaces/${otherOrg.id}/campaigns`,
    "POST",
    {
      name: "Other Tenant Campaign",
      goal: "Hidden",
      audience: "Outsiders",
    },
  );
  assert.equal(campB.status, 201);

  assert.equal(
    (await owner.call(`${endpoint}?campaignId=${campB.body.id}`)).status,
    404,
  );

  // Create Beta content inside window to verify zero cross-tenant bleed
  const betaContent = await outsider.call(
    `/workspaces/${otherOrg.id}/content`,
    "POST",
    {
      ...draft,
      title: "Secret Outsider Post",
      hook: "OUTSIDER_SECRET_HOOK",
      body: "OUTSIDER_SECRET_BODY",
      plannedAt: inWindowPlanned,
      campaignId: campB.body.id,
    },
  );
  assert.equal(betaContent.status, 201);

  // 1. Draft planned inside window with unreviewed claim
  const alphaDraft = await owner.call(`/workspaces/${org.id}/content`, "POST", {
    ...draft,
    title: "Alpha Claim Draft",
    platform: "LinkedIn",
    hook: "ALPHA_DRAFT_SECRET_HOOK",
    body: "Delivers 100% effective onboarding results across teams.",
    plannedAt: inWindowPlanned,
    campaignId: campA.body.id,
  });
  assert.equal(alphaDraft.status, 201);

  // 2. Clean content approved + prepared intent + scheduled inside window (with plannedAt: null)
  const alphaApproved = await owner.call(
    `/workspaces/${org.id}/content`,
    "POST",
    {
      ...draft,
      title: "Alpha Scheduled YouTube",
      platform: "YouTube",
      hook: "ALPHA_APPROVED_SECRET_HOOK",
      body: "Step-by-step product walkthrough without unverified claims.",
      cta: "Leave feedback in the comments.",
      plannedAt: null,
      campaignId: campA.body.id,
    },
  );
  assert.equal(alphaApproved.status, 201);
  assert.equal(
    (
      await owner.call(
        `/workspaces/${org.id}/content/${alphaApproved.body.id}/review`,
        "POST",
        { revision: 1 },
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await owner.call(
        `/workspaces/${org.id}/content/${alphaApproved.body.id}/approve`,
        "POST",
        { revision: 1, factsAndRightsReviewed: true },
      )
    ).status,
    201,
  );
  const preparedIntent = await owner.call(
    `/workspaces/${org.id}/publication-intents`,
    "POST",
    {
      contentId: alphaApproved.body.id,
      revision: 1,
      requestKey: randomUUID(),
    },
  );
  assert.equal(preparedIntent.status, 201);

  const connection = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_calendar_http_${org.id.slice(0, 8)}`,
      accountLabel: "Calendar QA YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:http:access",
      refreshTokenCiphertext: "cipher:http:refresh",
      tokenExpiresAt: new Date(now + 3600_000),
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: preparedIntent.body.id,
      connectionId: connection.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date(inWindowDue),
      status: "SCHEDULED",
    },
  });

  const auditCountBeforeReads = await db.auditLog.count({
    where: { organizationId: org.id },
  });

  const windowQs = `startDate=${encodeURIComponent(windowStart)}&endDate=${encodeURIComponent(windowEnd)}`;

  // All workspace roles (OWNER, CREATOR, ANALYST) can view read-only workspace calendar
  for (const caller of [owner, creator, analyst]) {
    const res = await caller.call(`${endpoint}?${windowQs}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.readOnly, true);
    assert.equal(res.body.summary.totalInWindow, 2);
    assert.equal(res.body.summary.scheduledInWindowCount, 1);
    assert.equal(res.body.items.length, 2);
    assert.deepEqual(findForbiddenContentCalendarFields(res.body), []);

    const serialized = JSON.stringify(res.body);
    assert.equal(serialized.includes("OUTSIDER_SECRET_HOOK"), false);
    assert.equal(serialized.includes("ALPHA_DRAFT_SECRET_HOOK"), false);
    assert.equal(serialized.includes("ALPHA_APPROVED_SECRET_HOOK"), false);
  }

  const overview = await owner.call(`${endpoint}?${windowQs}`);
  const draftItem = overview.body.items.find(
    (item: any) => item.id === alphaDraft.body.id,
  );
  const scheduledItem = overview.body.items.find(
    (item: any) => item.id === alphaApproved.body.id,
  );
  assert.ok(draftItem);
  assert.equal(draftItem.claimReviewStatus, "REQUIRED_MISSING");
  assert.equal(draftItem.approvalReady, false);
  assert.equal(draftItem.publishReady, false);
  assert.equal(
    draftItem.blockingReasons.includes("CLAIM_REVIEW_REQUIRED"),
    true,
  );

  assert.ok(scheduledItem);
  assert.equal(scheduledItem.claimReviewStatus, "NO_CLAIMS");
  assert.equal(scheduledItem.approvalReady, true);
  assert.equal(scheduledItem.publishReady, true);
  assert.equal(scheduledItem.scheduleStatus, "SCHEDULED");
  assert.equal(scheduledItem.scheduledFor, inWindowDue);
  assert.equal(scheduledItem.currentAttemptStatus, null);
  assert.equal(
    scheduledItem.publicationEvidence.state,
    "SCHEDULED_NOT_DISPATCHED",
  );
  assert.equal(scheduledItem.publicationEvidence.inferred, false);
  assert.deepEqual(scheduledItem.blockingReasons, []);

  // Platform & campaign filters + pagination
  // Platform, format, approval, readiness & campaign filters + pagination
  const ytOnly = await owner.call(
    `${endpoint}?${windowQs}&campaignId=${campA.body.id}&platform=YouTube&status=APPROVED&format=Text&readiness=PUBLISH_READY&approval=APPROVED`,
  );
  assert.equal(ytOnly.status, 200);
  assert.equal(ytOnly.body.summary.totalInWindow, 1);
  assert.equal(ytOnly.body.summary.scheduledInWindowCount, 1);
  assert.equal(ytOnly.body.items.length, 1);
  assert.equal(ytOnly.body.items[0].id, alphaApproved.body.id);

  for (const status of ["DRAFT", "REVIEW", "ARCHIVED"]) {
    const conflict = await owner.call(
      `${endpoint}?${windowQs}&campaignId=${campA.body.id}&status=${status}&approval=APPROVED&take=1`,
    );
    assert.equal(conflict.status, 200);
    assert.equal(conflict.body.summary.totalInWindow, 0);
    assert.equal(conflict.body.summary.scheduledInWindowCount, 0);
    assert.deepEqual(conflict.body.items, []);
    assert.equal(conflict.body.nextCursor, null);
  }

  // Format mismatch excludes alphaApproved cleanly before pagination
  const ytWrongFormat = await owner.call(
    `${endpoint}?${windowQs}&campaignId=${campA.body.id}&platform=YouTube&format=Video`,
  );
  assert.equal(ytWrongFormat.status, 200);
  assert.equal(ytWrongFormat.body.summary.totalInWindow, 0);
  assert.equal(ytWrongFormat.body.items.length, 0);

  // Pre-pagination approval/readiness filters isolate blocked draft cleanly
  const blockedOnly = await owner.call(
    `${endpoint}?${windowQs}&format=Text&approval=APPROVAL_BLOCKED&readiness=BLOCKED&take=1`,
  );
  assert.equal(blockedOnly.status, 200);
  assert.equal(blockedOnly.body.summary.totalInWindow, 1);
  assert.equal(blockedOnly.body.summary.scheduledInWindowCount, 0);
  assert.equal(blockedOnly.body.summary.byStatus.DRAFT, 1);
  assert.equal(blockedOnly.body.items.length, 1);
  assert.equal(blockedOnly.body.items[0].id, alphaDraft.body.id);
  assert.equal(blockedOnly.body.nextCursor, null);

  const page1 = await owner.call(`${endpoint}?${windowQs}&take=1`);
  assert.equal(page1.status, 200);
  assert.equal(page1.body.items.length, 1);
  assert.ok(page1.body.nextCursor);

  const page2 = await owner.call(
    `${endpoint}?${windowQs}&take=1&cursor=${page1.body.nextCursor}`,
  );
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 1);
  assert.notEqual(page2.body.items[0].id, page1.body.items[0].id);

  const missingCursor = await owner.call(
    `${endpoint}?${windowQs}&cursor=${randomUUID()}`,
  );
  assert.equal(missingCursor.status, 200);
  assert.deepEqual(missingCursor.body.items, []);
  assert.equal(missingCursor.body.nextCursor, null);

  // Read-only guarantees: write verbs rejected and no audit logs written by GET requests
  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    assert.equal((await owner.call(endpoint, method, {})).status, 404);
  }

  const auditCountAfterReads = await db.auditLog.count({
    where: { organizationId: org.id },
  });
  assert.equal(auditCountAfterReads, auditCountBeforeReads);
});
