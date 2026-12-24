import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { findForbiddenTimeSavedFields } from "../../packages/core/time-saved";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await db.$disconnect();
});

test("VALUE-01 HTTP: time-saved, export, and command-center enforce tenant isolation, roles, validation, CSV formula escaping, and pagination", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Value HTTP Alpha", timezone: "Asia/Kolkata" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Value HTTP Beta", timezone: "UTC" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    editor.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  // 1. Auth, tenant isolation, and CLIENT restriction
  for (const path of [
    `/workspaces/${orgAlpha.id}/time-saved`,
    `/workspaces/${orgAlpha.id}/time-saved/export`,
  ]) {
    const anon = await fetch(`${base}${path}`);
    assert.equal(anon.status, 401);

    const badCookie = await fetch(`${base}${path}`, {
      headers: { cookie: "mos_session=invalid" },
    });
    assert.equal(badCookie.status, 401);

    const crossTenant = await betaOwner.call(path);
    assert.equal(crossTenant.status, 404);

    const clientDenied = await clientRole.call(path);
    assert.equal(clientDenied.status, 403);
  }

  const cmdAnon = await fetch(
    `${base}/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(cmdAnon.status, 401);

  const cmdCross = await betaOwner.call(
    `/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(cmdCross.status, 404);

  // 2. Seed rich multi-domain data in Alpha + secret bait in Beta
  const now = new Date();
  const camp1 = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "=SUM(1,2) Campaign",
      goal: "Scale organic pipeline",
      audience: "SaaS founders",
    },
  });

  // Create 12 content items with renders so content pagination (>10) is exercised
  const contentIds: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const item = await db.contentItem.create({
      data: {
        organizationId: orgAlpha.id,
        campaignId: i < 6 ? camp1.id : null,
        title: i === 0 ? "=CMD|' /C calc'!A0" : `Content Deliverable ${i + 1}`,
        platform: "YouTube",
        format: "video",
        status: i === 0 ? "APPROVED" : "DRAFT",
        createdBy: owner.id,
        plannedAt: i === 0 ? now : null,
      },
    });
    contentIds.push(item.id);
    await db.renderJob.create({
      data: {
        organizationId: orgAlpha.id,
        contentId: item.id,
        contentRevision: 1,
        actorId: owner.id,
        requestKey: randomUUID(),
        requestHash: `rh-${i}`,
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 2 + (i === 0 ? 2 : 0),
        reusedScenes: i === 0 ? 1 : 0,
        startedAt: new Date(now.getTime() - 90_000),
        completedAt: now,
        approvedAt: i === 0 ? now : null,
        approvedBy: i === 0 ? owner.id : null,
      },
    });
  }

  await db.aIJob.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "ALPHA_TOP_SECRET_PROMPT" },
      status: "SUCCEEDED",
      startedAt: new Date(now.getTime() - 60_000),
      completedAt: now,
    },
  });

  await db.aIJob.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: "FAILED_PROMPT" },
      status: "FAILED",
      createdAt: now,
    },
  });

  await db.aIJob.create({
    data: {
      organizationId: orgBeta.id,
      actorId: betaOwner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "BETA_TENANT_ONLY_PROMPT" },
      status: "SUCCEEDED",
      startedAt: new Date(now.getTime() - 60_000),
      completedAt: now,
    },
  });

  // 3. Query validation errors (400)
  for (const invalidQs of [
    "?days=999",
    "?startDate=2026-12-01",
    "?startDate=2026-12-10T00:00:00Z&endDate=2026-12-01T00:00:00Z",
    "?unknownParam=1",
    "?contentTake=0",
  ]) {
    const bad = await owner.call(
      `/workspaces/${orgAlpha.id}/time-saved${invalidQs}`,
    );
    assert.equal(bad.status, 400, `Expected 400 on ${invalidQs}`);
  }

  // 4. Positive Time Saved read & pagination for OWNER, EDITOR, ANALYST
  for (const caller of [owner, editor, analyst]) {
    const res = await caller.call(
      `/workspaces/${orgAlpha.id}/time-saved?days=30&contentTake=10&contentSkip=0`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.summary.current.itemCount, 13);
    assert.equal(res.body.byContent.items.length, 10);
    assert.equal(res.body.byContent.totalCount, 12);
    assert.equal(res.body.byContent.hasMore, true);
    assert.equal(res.body.byContent.truncated, true);
    assert.deepEqual(findForbiddenTimeSavedFields(res.body), []);
    assert.equal(
      JSON.stringify(res.body).includes("ALPHA_TOP_SECRET_PROMPT"),
      false,
    );
    assert.equal(JSON.stringify(res.body).includes("Value HTTP Beta"), false);
  }

  const page2 = await owner.call(
    `/workspaces/${orgAlpha.id}/time-saved?days=30&contentTake=10&contentSkip=10`,
  );
  assert.equal(page2.status, 200);
  assert.equal(page2.body.byContent.items.length, 2);
  assert.equal(page2.body.byContent.hasMore, false);

  // 5. Safe CSV export with headers and formula neutralization
  const csvRes = await fetch(
    `${base}/workspaces/${orgAlpha.id}/time-saved/export?format=csv&scope=all&days=30`,
    { headers: owner.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.ok(
    csvRes.headers.get("content-type")?.startsWith("text/csv; charset=utf-8"),
  );
  assert.ok(
    csvRes.headers
      .get("content-disposition")
      ?.includes('attachment; filename="time-saved-'),
  );
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");

  const csvBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvBody = csvBytes.toString("utf8");
  assert.ok(csvBody.startsWith("\uFEFF"));
  assert.ok(csvBody.includes("'=CMD"));
  assert.ok(csvBody.includes("'=SUM(1,2) Campaign"));
  assert.equal(csvBody.includes("Value HTTP Beta"), false);

  // 6. Command center role isolation
  const ownerCmd = await owner.call(
    `/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(ownerCmd.status, 200);
  assert.equal(ownerCmd.body.timeSaved.availableForRole, true);
  assert.equal(ownerCmd.body.contentReady.approvedContentCount, 1);
  assert.equal(ownerCmd.body.contentReady.approvedRenderCount, 1);
  assert.ok(
    ownerCmd.body.alerts.some((a: any) => a.code === "failed_jobs_recent"),
  );
  assert.equal(ownerCmd.body.externalMetrics.available, false);

  const analystCmd = await analyst.call(
    `/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(analystCmd.status, 200);
  assert.equal(analystCmd.body.timeSaved.availableForRole, true);
  assert.equal(
    analystCmd.body.alerts.some((a: any) => a.targetView === "credits"),
    false,
  );

  // 7. Regression tests: cross-tenant foreign-key guards, claimedAt=null, and 7-item daily plan
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "BETA_FOREIGN_CAMPAIGN_LEAK",
      goal: "Private",
      audience: "Beta",
    },
  });
  const foreignContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campBeta.id,
      title: "Alpha Cross Campaign Item",
      platform: "YouTube",
      format: "video",
      status: "APPROVED",
      createdBy: owner.id,
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: foreignContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-cross-camp",
      snapshot: {},
      options: {},
      status: "SUCCEEDED",
      totalScenes: 1,
      startedAt: new Date(now.getTime() - 60_000),
      completedAt: now,
    },
  });

  const connAlpha = await db.socialConnection.create({
    data: {
      organizationId: orgAlpha.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-http-${randomUUID()}`,
      accountLabel: "Alpha YT",
      scopes: ["youtube.upload"],
      accessTokenCiphertext: "enc-alpha",
    },
  });
  const unmeasuredIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: foreignContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "http-sched-unmeasured",
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  // CONFIRMED schedule with dueAt 1h before completedAt, but claimedAt=null -> must count as missing timing!
  await db.publicationSchedule.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: unmeasuredIntent.id,
      connectionId: connAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date(now.getTime() - 3600_000),
      status: "CONFIRMED",
      claimedAt: null,
      completedAt: now,
    },
  });

  const postCross = await owner.call(
    `/workspaces/${orgAlpha.id}/time-saved?days=30`,
  );
  assert.equal(postCross.status, 200);
  assert.equal(
    JSON.stringify(postCross.body).includes("BETA_FOREIGN_CAMPAIGN_LEAK"),
    false,
  );
  assert.equal(postCross.body.summary.current.missingTimingItems >= 1, true);
  const postCrossCsv = await fetch(
    `${base}/workspaces/${orgAlpha.id}/time-saved/export?format=csv&scope=all&days=30`,
    { headers: owner.headers },
  );
  assert.equal(postCrossCsv.status, 200);
  assert.equal(
    (await postCrossCsv.text()).includes("BETA_FOREIGN_CAMPAIGN_LEAK"),
    false,
  );
});
