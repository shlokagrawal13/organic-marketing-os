import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  findForbiddenAnalyticsFields,
} from "../../packages/core/analytics";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("ANALYTICS-01A: workspace analytics enforces role and tenant isolation, window filtering, pagination, negative validation, and zero secret exposure", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Analytics HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Analytics HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    analyst.id,
    editor.id,
    creator.id,
    clientRole.id,
    betaOwner.id,
  );

  // 1. Unauthenticated (401), cross-tenant caller (404), and CLIENT role (403)
  for (const endpoint of [
    `/workspaces/${orgAlpha.id}/analytics/overview`,
    `/workspaces/${orgAlpha.id}/analytics/trends`,
    `/workspaces/${orgAlpha.id}/analytics/campaigns`,
    `/workspaces/${orgAlpha.id}/analytics/ai-usage`,
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content`,
  ]) {
    const anonRes = await fetch(`${base}${endpoint}`);
    assert.equal(anonRes.status, 401, `Anonymous must get 401 on ${endpoint}`);

    const badCookieRes = await fetch(`${base}${endpoint}`, {
      headers: { cookie: "mos_session=invalid" },
    });
    assert.equal(
      badCookieRes.status,
      401,
      `Bad cookie must get 401 on ${endpoint}`,
    );

    const crossTenant = await betaOwner.call(endpoint);
    assert.equal(
      crossTenant.status,
      404,
      `Cross-tenant caller must get 404 on ${endpoint}`,
    );

    const clientAttempt = await clientRole.call(endpoint);
    assert.equal(
      clientAttempt.status,
      403,
      `CLIENT role must get 403 on ${endpoint}`,
    );
  }

  // CREATOR can read workflow & trend analytics, but cannot read raw AI cost/usage analytics
  assert.equal(
    (await creator.call(`/workspaces/${orgAlpha.id}/analytics/overview`))
      .status,
    200,
  );
  assert.equal(
    (await creator.call(`/workspaces/${orgAlpha.id}/analytics/trends`)).status,
    200,
  );
  assert.equal(
    (await creator.call(`/workspaces/${orgAlpha.id}/analytics/ai-usage`))
      .status,
    403,
  );
  assert.equal(
    (await creator.call(`/workspaces/${orgAlpha.id}/analytics/ai-usage-trends`))
      .status,
    403,
  );
  assert.equal(
    (await editor.call(`/workspaces/${orgAlpha.id}/analytics/ai-usage-trends`))
      .status,
    403,
  );

  // Empty workspace baseline checks
  const emptyOverview = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/overview`,
  );
  assert.equal(emptyOverview.status, 200);
  assert.equal(emptyOverview.body.readOnly, true);
  assert.equal(emptyOverview.body.externalAnalyticsAvailable, false);
  assert.equal(
    emptyOverview.body.externalMetricsNotice,
    EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  );
  assert.equal(emptyOverview.body.content.total, 0);
  assert.equal(emptyOverview.body.content.approvalRatePercent, null);
  assert.equal(
    emptyOverview.body.production.renderJobs.avgDurationSeconds,
    null,
  );

  // 2. Seed populated data in Alpha and isolated data + secrets in Beta
  const campA1 = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "Campaign Alpha One",
      goal: "Authority",
      audience: "Operators",
      createdAt: new Date("2026-12-03T10:00:00.000Z"),
    },
  });
  const campA2 = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "Campaign Alpha Two",
      goal: "Education",
      audience: "Teams",
      createdAt: new Date("2026-12-04T10:00:00.000Z"),
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "Campaign Beta Isolated",
      goal: "Beta Goal",
      audience: "Beta Users",
      createdAt: new Date("2026-12-04T10:00:00.000Z"),
    },
  });

  const cAlphaApproved = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campA1.id,
      title: "Alpha Video Approved",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      hook: "alpha-secret-hook-value",
      body: "alpha-secret-body-value",
      createdBy: owner.id,
      createdAt: new Date("2026-12-04T11:00:00.000Z"),
      approvedAt: new Date("2026-12-04T11:30:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campA2.id,
      title: "Alpha Outside Window Draft",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      createdBy: owner.id,
      createdAt: new Date("2026-11-15T11:00:00.000Z"),
    },
  });
  const betaContent = await db.contentItem.create({
    data: {
      organizationId: orgBeta.id,
      campaignId: campBeta.id,
      title: "Beta Private Content",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: betaOwner.id,
      createdAt: new Date("2026-12-04T11:00:00.000Z"),
    },
  });

  const foreignCampaignCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?cursor=${campBeta.id}`,
  );
  assert.equal(foreignCampaignCursor.status, 200);
  assert.deepEqual(foreignCampaignCursor.body.items, []);
  const foreignContentCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&cursor=${betaContent.id}`,
  );
  assert.equal(foreignContentCursor.status, 200);
  assert.deepEqual(foreignContentCursor.body.items, []);

  const aiJob = await db.aIJob.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "content",
      input: { secretInputPrompt: "alpha-ai-prompt-secret" },
      output: { secretOutput: "alpha-ai-output-secret" },
      runToken: "alpha-ai-run-token-secret",
      status: "SUCCEEDED",
      attempts: 1,
      createdAt: new Date("2026-12-04T12:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: orgAlpha.id,
      jobId: aiJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "premium",
      inputTokens: 800,
      outputTokens: 400,
      estimatedCostUsd: 0.015,
      latencyMs: 650,
      success: true,
      providerRequestId: "alpha-provider-req-secret",
      routingMetadata: { internalHeader: "alpha-routing-secret" },
      createdAt: new Date("2026-12-04T12:00:00.000Z"),
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "alpha-render-req-hash-secret",
      snapshot: { secretSnap: "alpha-render-snapshot-secret" },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 2,
      reusedScenes: 1,
      runToken: "alpha-render-run-token-secret",
      outputKey: "alpha-render-output-key-secret",
      outputBytes: 8192,
      duration: 15,
      approvedAt: new Date("2026-12-04T12:20:00.000Z"),
      createdAt: new Date("2026-12-04T12:10:00.000Z"),
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "alpha-media-hash-secret",
      request: { prompt: "alpha-media-prompt-secret" },
      configuration: { apiKey: "alpha-media-config-secret" },
      state: "SUCCEEDED",
      quotedCredits: 2,
      quotedCostUsd: 0.1,
      actualCostUsd: 0.08,
      outputKey: "alpha-media-output-key-secret",
      createdAt: new Date("2026-12-04T12:30:00.000Z"),
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: orgAlpha.id,
      provider: "YOUTUBE",
      externalAccountId: "alpha-yt-channel-secret",
      accountLabel: "Alpha Secret Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "alpha-oauth-access-secret",
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { secretTitle: "alpha-pub-snapshot-secret" },
      requestKey: "alpha-intent-req-key",
      requestHash: "alpha-intent-req-hash",
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-04T13:00:00.000Z"),
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: intent.id,
      connectionId: conn.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      requestKey: "alpha-attempt-req-key",
      requestHash: "alpha-attempt-req-hash",
      status: "CONFIRMED",
      uploadSessionCiphertext: "alpha-upload-cipher-secret",
      createdAt: new Date("2026-12-04T13:05:00.000Z"),
    },
  });

  // 3. Verify positive analytics metrics & ISO date-window slicing
  const fullAlphaOverview = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/overview`,
  );
  assert.equal(fullAlphaOverview.status, 200);
  assert.equal(fullAlphaOverview.body.content.total, 2);
  assert.equal(fullAlphaOverview.body.campaigns.total, 2);
  assert.equal(fullAlphaOverview.body.production.aiJobs.succeeded, 1);
  assert.equal(fullAlphaOverview.body.production.renderJobs.approved, 1);
  assert.equal(fullAlphaOverview.body.production.mediaGenerations.succeeded, 1);
  assert.equal(fullAlphaOverview.body.publishing.attempts.confirmed, 1);

  const windowedOverview = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/overview?startDate=${encodeURIComponent("2026-12-01T00:00:00Z")}&endDate=${encodeURIComponent("2026-12-10T00:00:00Z")}`,
  );
  assert.equal(windowedOverview.status, 200);
  assert.equal(windowedOverview.body.content.total, 1);
  assert.equal(windowedOverview.body.content.byStatus.APPROVED, 1);
  assert.equal(windowedOverview.body.content.byStatus.DRAFT, 0);

  // Campaign pagination
  const campaignsP1 = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?take=1`,
  );
  assert.equal(campaignsP1.status, 200);
  assert.equal(campaignsP1.body.totalCount, 2);
  assert.equal(campaignsP1.body.items.length, 1);
  assert.equal(campaignsP1.body.items[0].id, campA2.id);
  assert.ok(campaignsP1.body.nextCursor);

  const campaignsP2 = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?take=1&cursor=${campaignsP1.body.nextCursor}`,
  );
  assert.equal(campaignsP2.status, 200);
  assert.equal(campaignsP2.body.items[0].id, campA1.id);
  assert.equal(campaignsP2.body.items[0].confirmedPublicationCount, 1);
  assert.equal(campaignsP2.body.nextCursor, null);

  // Exact campaignId lookup across all authorized roles + indistinguishable missing/foreign IDs + validation + no secrets
  const admin = await actor(orgAlpha.id, "ADMIN");
  createdUserIds.push(admin.id);
  for (const caller of [owner, admin, analyst, editor, creator]) {
    const exactLookup = await caller.call(
      `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${campA1.id}&take=1`,
    );
    assert.equal(exactLookup.status, 200);
    assert.equal(exactLookup.body.totalCount, 1);
    assert.equal(exactLookup.body.nextCursor, null);
    assert.equal(exactLookup.body.items.length, 1);
    assert.equal(exactLookup.body.items[0].id, campA1.id);
    assert.equal(exactLookup.body.items[0].contentTotal, 1);
    assert.equal(exactLookup.body.items[0].confirmedPublicationCount, 1);
  }
  assert.equal(
    (
      await clientRole.call(
        `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${campA1.id}&take=1`,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await betaOwner.call(
        `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${campA1.id}&take=1`,
      )
    ).status,
    404,
  );
  const missingCampaignLookup = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${randomUUID()}&take=1`,
  );
  const foreignCampaignLookup = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${campBeta.id}&take=1`,
  );
  assert.equal(missingCampaignLookup.status, 200);
  assert.equal(foreignCampaignLookup.status, 200);
  assert.deepEqual(foreignCampaignLookup.body, missingCampaignLookup.body);
  assert.equal(missingCampaignLookup.body.totalCount, 0);
  assert.deepEqual(missingCampaignLookup.body.items, []);
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=not-a-uuid`,
      )
    ).status,
    400,
  );
  const windowOutLookup = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/campaigns?campaignId=${campA1.id}&startDate=${encodeURIComponent("2026-12-10T00:00:00Z")}`,
  );
  assert.equal(windowOutLookup.status, 200);
  assert.equal(windowOutLookup.body.totalCount, 0);
  assert.deepEqual(windowOutLookup.body.items, []);

  // AI usage analytics
  const usageRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/ai-usage`,
  );
  assert.equal(usageRes.status, 200);
  assert.equal(usageRes.body.totals.events, 1);
  assert.equal(usageRes.body.totals.inputTokens, 800);
  assert.equal(usageRes.body.totals.estimatedCostUsd, 0.015);
  assert.equal(usageRes.body.totals.mediaQuotedCredits, 2);
  assert.equal(usageRes.body.totals.mediaActualCostUsd, 0.08);
  assert.equal(usageRes.body.byProviderModel[0].model, "gpt-4.1");
  assert.equal(usageRes.body.byTask[0].task, "content");

  // Drilldowns across all 5 supported domains
  const drillResponses = [];
  for (const domain of ["content", "renders", "ai", "media", "publications"]) {
    const res = await analyst.call(
      `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=${domain}&take=10`,
    );
    assert.equal(res.status, 200, `Drilldown ${domain} failed`);
    assert.equal(res.body.domain, domain);
    assert.ok(res.body.items.length >= 1);
    drillResponses.push(res);
  }

  // Secret/cross-tenant redaction audit across every payload
  const allPayloads = [
    fullAlphaOverview,
    windowedOverview,
    campaignsP1,
    campaignsP2,
    usageRes,
    ...drillResponses,
  ];
  for (const res of allPayloads) {
    assert.deepEqual(findForbiddenAnalyticsFields(res.body), []);
    const serialized = JSON.stringify(res.body);
    for (const secret of [
      "Campaign Beta Isolated",
      "Beta Private Content",
      "alpha-secret-hook-value",
      "alpha-secret-body-value",
      "alpha-ai-prompt-secret",
      "alpha-ai-output-secret",
      "alpha-ai-run-token-secret",
      "alpha-provider-req-secret",
      "alpha-routing-secret",
      "alpha-render-req-hash-secret",
      "alpha-render-snapshot-secret",
      "alpha-render-run-token-secret",
      "alpha-render-output-key-secret",
      "alpha-media-hash-secret",
      "alpha-media-prompt-secret",
      "alpha-media-config-secret",
      "alpha-media-output-key-secret",
      "alpha-yt-channel-secret",
      "Alpha Secret Channel",
      "alpha-oauth-access-secret",
      "alpha-pub-snapshot-secret",
      "alpha-upload-cipher-secret",
    ]) {
      assert.equal(serialized.includes(secret), false, `Leaked ${secret}`);
    }
  }

  // 4. Cross-tenant campaignId probe -> 404, invalid queries -> 400, missing cursor -> empty page
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&campaignId=${campBeta.id}`,
      )
    ).status,
    404,
  );

  for (const badEndpoint of [
    `/workspaces/${orgAlpha.id}/analytics/overview?startDate=2026-12-01`,
    `/workspaces/${orgAlpha.id}/analytics/overview?startDate=2026-12-10T00:00:00Z&endDate=2026-12-01T00:00:00Z`,
    `/workspaces/${orgAlpha.id}/analytics/overview?extra=1`,
    `/workspaces/${orgAlpha.id}/analytics/campaigns?take=0`,
    `/workspaces/${orgAlpha.id}/analytics/campaigns?take=101`,
    `/workspaces/${orgAlpha.id}/analytics/campaigns?cursor=not-uuid`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=unknown`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&status=SUCCEEDED`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=renders&campaignId=${campA1.id}`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&campaignId=not-uuid`,
  ]) {
    assert.equal(
      (await analyst.call(badEndpoint)).status,
      400,
      `Expected 400 on ${badEndpoint}`,
    );
  }

  const missingCursorRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&cursor=${randomUUID()}`,
  );
  assert.equal(missingCursorRes.status, 200);
  assert.deepEqual(missingCursorRes.body.items, []);
  assert.equal(missingCursorRes.body.nextCursor, null);

  // ANALYTICS-01C: Tenant-scoped daily trends HTTP contracts
  await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "alpha-dated-render-req-hash",
      snapshot: { secretDated: "alpha-dated-render-snapshot-secret" },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 1,
      reusedScenes: 0,
      completedAt: new Date("2026-12-05T19:00:00.000Z"),
      createdAt: new Date("2026-12-04T12:15:00.000Z"),
    },
  });
  const intentTwo = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      platform: "LINKEDIN",
      snapshot: { secretLinkedIn: "alpha-pub-snapshot-secret-2" },
      requestKey: randomUUID(),
      requestHash: "alpha-intent-req-hash-2",
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T09:00:00.000Z"),
    },
  });
  const scheduledOnlyIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { secretScheduledOnly: "alpha-pub-snapshot-scheduled-only" },
      requestKey: randomUUID(),
      requestHash: "alpha-scheduled-only-hash",
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T09:05:00.000Z"),
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: scheduledOnlyIntent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-05T15:00:00.000Z"),
      status: "SCHEDULED",
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: intentTwo.id,
      connectionId: conn.id,
      contentId: cAlphaApproved.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "alpha-attempt-req-hash-2",
      status: "CONFIRMED",
      uploadSessionCiphertext: "alpha-upload-cipher-secret-2",
      completedAt: new Date("2026-12-05T20:00:00.000Z"),
      createdAt: new Date("2026-12-05T19:55:00.000Z"),
    },
  });

  const trendsRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/trends?startDate=${encodeURIComponent("2026-12-04T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-05T23:59:59.999Z")}&campaignId=${campA1.id}`,
  );
  assert.equal(trendsRes.status, 200);
  assert.equal(trendsRes.body.readOnly, true);
  assert.equal(trendsRes.body.externalAnalyticsAvailable, false);
  assert.equal(trendsRes.body.bucketGranularity, "UTC_DAY");
  assert.deepEqual(trendsRes.body.totals, {
    contentCreated: 1,
    rendersSucceeded: 1,
    confirmedPublications: 1,
  });
  assert.deepEqual(
    trendsRes.body.days.map((d: any) => ({
      date: d.date,
      contentCreated: d.contentCreated,
      rendersSucceeded: d.rendersSucceeded,
      confirmedPublications: d.confirmedPublications,
    })),
    [
      {
        date: "2026-12-04",
        contentCreated: 1,
        rendersSucceeded: 0,
        confirmedPublications: 0,
      },
      {
        date: "2026-12-05",
        contentCreated: 0,
        rendersSucceeded: 1,
        confirmedPublications: 1,
      },
    ],
  );
  assert.equal(trendsRes.body.dataQuality.undatedSucceededRendersExcluded, 1);
  assert.equal(trendsRes.body.dataQuality.undatedConfirmedAttemptsExcluded, 1);
  assert.equal(trendsRes.body.dataQuality.scheduleOutcomeInferred, false);
  assert.deepEqual(findForbiddenAnalyticsFields(trendsRes.body), []);

  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgAlpha.id}/analytics/trends?campaignId=${campBeta.id}`,
      )
    ).status,
    404,
  );
  for (const badTrendsUrl of [
    `/workspaces/${orgAlpha.id}/analytics/trends?startDate=2026-01-01T00:00:00Z&endDate=2026-04-04T23:59:59Z`,
    `/workspaces/${orgAlpha.id}/analytics/trends?startDate=2026-12-10T00:00:00Z&endDate=2026-12-01T00:00:00Z`,
    `/workspaces/${orgAlpha.id}/analytics/trends?campaignId=not-uuid`,
    `/workspaces/${orgAlpha.id}/analytics/trends?extra=1`,
  ]) {
    assert.equal(
      (await analyst.call(badTrendsUrl)).status,
      400,
      `Expected 400 on ${badTrendsUrl}`,
    );
  }

  // 5. Read-only guarantee
  for (const method of ["POST", "PATCH", "DELETE"]) {
    assert.equal(
      (
        await analyst.call(
          `/workspaces/${orgAlpha.id}/analytics/overview`,
          method,
          { mutate: true },
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await analyst.call(
          `/workspaces/${orgAlpha.id}/analytics/trends`,
          method,
          { mutate: true },
        )
      ).status,
      404,
    );
    assert.equal(
      (
        await analyst.call(
          `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends`,
          method,
          { mutate: true },
        )
      ).status,
      404,
    );
  }
  assert.equal(
    await db.auditLog.count({ where: { organizationId: orgAlpha.id } }),
    0,
  );

  // ANALYTICS-01E: Daily AI usage reporting with unknown vs partial cost coverage and separate media charges
  const unpricedJob = await db.aIJob.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "script",
      input: { secretInput: "alpha-ai-unpriced-prompt-secret" },
      output: { secretOutput: "alpha-ai-unpriced-output-secret" },
      runToken: "alpha-ai-unpriced-token-secret",
      status: "FAILED",
      attempts: 1,
      createdAt: new Date("2026-12-05T12:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: orgAlpha.id,
      jobId: unpricedJob.id,
      provider: "anthropic",
      model: "claude-sonnet",
      qualityTier: "standard",
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      latencyMs: 900,
      success: false,
      unknownOutcome: true,
      providerRequestId: "alpha-unpriced-provider-req-secret",
      routingMetadata: { secretHost: "alpha-unpriced-routing-secret" },
      createdAt: new Date("2026-12-05T12:05:00.000Z"),
    },
  });

  const aiTrendsPartialRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends?startDate=2026-12-04T00:00:00Z&endDate=2026-12-05T23:59:59Z`,
  );
  assert.equal(aiTrendsPartialRes.status, 200);
  assert.equal(
    aiTrendsPartialRes.body.costSemantics.estimatesAndActualsCombined,
    false,
  );
  assert.equal(
    aiTrendsPartialRes.body.costSemantics.unknownCostDistinctFromZero,
    true,
  );
  assert.equal(aiTrendsPartialRes.body.totals.events, 2);
  assert.equal(aiTrendsPartialRes.body.totals.failed, 1);
  assert.equal(aiTrendsPartialRes.body.totals.unknownOutcomeCount, 1);
  assert.equal(aiTrendsPartialRes.body.totals.costStatus, "PARTIAL");
  assert.equal(aiTrendsPartialRes.body.totals.estimateCoveragePercent, 50);
  assert.equal(aiTrendsPartialRes.body.totals.estimatedCostUsd, 0.015);
  assert.equal(aiTrendsPartialRes.body.totals.mediaActualCostUsd, 0.08);
  assert.equal(aiTrendsPartialRes.body.days[1]?.date, "2026-12-05");
  assert.equal(aiTrendsPartialRes.body.days[1]?.costStatus, "UNKNOWN");
  assert.equal(aiTrendsPartialRes.body.days[1]?.estimatedCostUsd, null);

  const aiTrendsUnknownRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends?startDate=2026-12-05T00:00:00Z&endDate=2026-12-05T23:59:59Z`,
  );
  assert.equal(aiTrendsUnknownRes.status, 200);
  assert.equal(aiTrendsUnknownRes.body.totals.costStatus, "UNKNOWN");
  assert.equal(aiTrendsUnknownRes.body.totals.estimatedCostUsd, null);
  assert.deepEqual(findForbiddenAnalyticsFields(aiTrendsPartialRes.body), []);

  for (const badAiTrends of [
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends?startDate=2026-01-01T00:00:00Z&endDate=2026-04-04T23:59:59Z`,
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends?campaignId=${campA1.id}`,
    `/workspaces/${orgAlpha.id}/analytics/ai-usage-trends?extra=1`,
  ]) {
    assert.equal((await analyst.call(badAiTrends)).status, 400);
  }
  const aiSerialized = JSON.stringify({
    partial: aiTrendsPartialRes.body,
    unknown: aiTrendsUnknownRes.body,
  });
  for (const secret of [
    "alpha-ai-unpriced-prompt-secret",
    "alpha-ai-unpriced-output-secret",
    "alpha-ai-unpriced-token-secret",
    "alpha-unpriced-provider-req-secret",
    "alpha-unpriced-routing-secret",
  ]) {
    assert.equal(aiSerialized.includes(secret), false, `Leaked ${secret}`);
  }
});

test("ANALYTICS-01H/I/K: publication platform cohort HTTP contracts enforce roles, tenant/campaign/cursor isolation, exact counts, and read-only safety", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Pub Cohort HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Pub Cohort HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const admin = await actor(orgAlpha.id, "ADMIN");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    analyst.id,
    editor.id,
    creator.id,
    clientRole.id,
    betaOwner.id,
  );

  const endpoint = `/workspaces/${orgAlpha.id}/analytics/publication-platforms`;
  assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
  assert.equal((await betaOwner.call(endpoint)).status, 404);
  assert.equal((await clientRole.call(endpoint)).status, 403);
  for (const allowed of [owner, admin, analyst, editor, creator]) {
    assert.equal((await allowed.call(endpoint)).status, 200);
  }
  for (const method of ["POST", "PATCH", "DELETE"]) {
    assert.equal(
      (await analyst.call(endpoint, method, { mutate: true })).status,
      404,
    );
  }

  const campA = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "HTTP Cohort Camp A",
      goal: "Distribution",
      audience: "Creators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "HTTP Cohort Camp Beta",
      goal: "Hidden",
      audience: "Beta",
    },
  });
  const contentA = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campA.id,
      title: "HTTP Cohort Video",
      platform: "YOUTUBE",
      format: "Video",
      status: "APPROVED",
      revision: 3,
      createdBy: owner.id,
    },
  });
  const connA = await db.socialConnection.create({
    data: {
      organizationId: orgAlpha.id,
      provider: "YOUTUBE",
      externalAccountId: "http-cohort-yt",
      accountLabel: "Private HTTP Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "http-cohort-oauth-secret",
    },
  });

  const prevIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: contentA.id,
      contentRevision: 1,
      platform: "LINKEDIN",
      snapshot: { secret: "http-prev-snap-secret" },
      requestKey: randomUUID(),
      requestHash: "http-prev-hash",
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-04T23:59:59.999Z"),
    },
  });
  const currIntent = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: contentA.id,
      contentRevision: 2,
      platform: "YOUTUBE",
      snapshot: { secret: "http-curr-snap-secret" },
      requestKey: randomUUID(),
      requestHash: "http-curr-hash",
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T00:00:00.000Z"),
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: currIntent.id,
      connectionId: connA.id,
      contentId: contentA.id,
      contentRevision: 2,
      requestKey: randomUUID(),
      requestHash: "http-curr-attempt-hash",
      status: "UNKNOWN",
      outcomeCode: "WORKER_INTERRUPTED",
      uploadSessionCiphertext: "http-cohort-upload-secret",
      createdAt: new Date("2026-12-05T00:05:00.000Z"),
    },
  });

  // Foreign campaign -> 404; bad params -> 400
  assert.equal(
    (await analyst.call(`${endpoint}?campaignId=${campBeta.id}`)).status,
    404,
  );
  for (const badUrl of [
    `${endpoint}?startDate=2026-01-01T00:00:00Z&endDate=2026-05-01T00:00:00Z`,
    `${endpoint}?startDate=2026-12-10T00:00:00Z&endDate=2026-12-01T00:00:00Z`,
    `${endpoint}?campaignId=bad`,
    `${endpoint}?comparePrevious=maybe`,
    `${endpoint}?extra=1`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=content&platform=YOUTUBE`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&outcome=BAD`,
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&platform=%20%20`,
  ]) {
    assert.equal(
      (await analyst.call(badUrl)).status,
      400,
      `Expected 400 on ${badUrl}`,
    );
  }

  const res = await analyst.call(
    `${endpoint}?startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}&campaignId=${campA.id}`,
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.externalAnalyticsAvailable, false);
  assert.equal(res.body.totals.current.total, 1);
  assert.equal(res.body.totals.previous.total, 1);
  assert.equal(res.body.reconciliation.attemptBucketSumMatchesTotal, true);
  assert.equal(res.body.reconciliation.intentStatusSumMatchesTotal, true);
  assert.equal(res.body.reconciliation.platformTotalsMatchAggregate, true);
  const yt = res.body.platforms.find((p: any) => p.platform === "YOUTUBE");
  const li = res.body.platforms.find((p: any) => p.platform === "LINKEDIN");
  assert.equal(yt.current.byAttemptState.UNKNOWN, 1);
  assert.equal(li.presence, "PREVIOUS_ONLY");
  assert.equal(li.previous.byAttemptState.noAttempt, 1);

  const drillCurr = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&platform=YOUTUBE&outcome=UNKNOWN&campaignId=${campA.id}&startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}`,
  );
  assert.equal(drillCurr.status, 200);
  assert.equal(drillCurr.body.totalCount, 1);
  assert.equal(drillCurr.body.items[0].id, currIntent.id);
  assert.equal(
    drillCurr.body.items[0].attemptOutcomeCode,
    "WORKER_INTERRUPTED",
  );

  const wrongCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&platform=YOUTUBE&cursor=${prevIntent.id}&startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}`,
  );
  assert.equal(wrongCursor.status, 200);
  assert.deepEqual(wrongCursor.body.items, []);
  assert.equal(wrongCursor.body.nextCursor, null);

  // Changing outcome or campaignId between cursor requests must return empty page rather than foreign/mismatched rows
  const wrongOutcomeCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&platform=YOUTUBE&outcome=CONFIRMED&cursor=${currIntent.id}&startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}`,
  );
  assert.equal(wrongOutcomeCursor.status, 200);
  assert.deepEqual(wrongOutcomeCursor.body.items, []);
  assert.equal(wrongOutcomeCursor.body.nextCursor, null);

  const campA2 = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "HTTP Cohort Camp A2",
      goal: "Other",
      audience: "Creators",
    },
  });
  const wrongCampaignCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&campaignId=${campA2.id}&cursor=${currIntent.id}&startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}`,
  );
  assert.equal(wrongCampaignCursor.status, 200);
  assert.deepEqual(wrongCampaignCursor.body.items, []);
  assert.equal(wrongCampaignCursor.body.nextCursor, null);

  const foreignAnchorCursor = await analyst.call(
    `/workspaces/${orgAlpha.id}/analytics/drilldown?domain=publications&cursor=${campBeta.id}`,
  );
  assert.equal(foreignAnchorCursor.status, 200);
  assert.deepEqual(foreignAnchorCursor.body.items, []);
  assert.equal(foreignAnchorCursor.body.nextCursor, null);

  // Batch A: verify comparePrevious=false and explicit workspace-vs-selection diagnostics over HTTP
  const noCompareRes = await analyst.call(
    `${endpoint}?startDate=${encodeURIComponent("2026-12-05T00:00:00.000Z")}&endDate=${encodeURIComponent("2026-12-06T23:59:59.999Z")}&campaignId=${campA.id}&comparePrevious=false`,
  );
  assert.equal(noCompareRes.status, 200);
  assert.equal(noCompareRes.body.comparisonAvailable, false);
  assert.equal(noCompareRes.body.previousWindow, null);
  assert.equal(noCompareRes.body.totals.previous, null);
  assert.equal(noCompareRes.body.platforms.length, 1);
  assert.equal(noCompareRes.body.platforms[0].previous, null);
  assert.equal(
    noCompareRes.body.dataQuality.diagnosticsScope,
    "WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION",
  );
  assert.equal(
    noCompareRes.body.reconciliation.workspacePartitionReconciled,
    true,
  );
  assert.equal(
    noCompareRes.body.reconciliation.returnedPlatformsCoverAllPreviousIntents,
    null,
  );

  assert.deepEqual(findForbiddenAnalyticsFields(res.body), []);
  assert.deepEqual(findForbiddenAnalyticsFields(drillCurr.body), []);
  const serialized = JSON.stringify({
    res: res.body,
    drillCurr: drillCurr.body,
  });
  for (const secret of [
    "http-cohort-oauth-secret",
    "http-prev-snap-secret",
    "http-curr-snap-secret",
    "http-cohort-upload-secret",
    "Private HTTP Channel",
  ]) {
    assert.equal(serialized.includes(secret), false, `Leaked ${secret}`);
  }
  assert.equal(
    await db.auditLog.count({ where: { organizationId: orgAlpha.id } }),
    0,
  );
});
