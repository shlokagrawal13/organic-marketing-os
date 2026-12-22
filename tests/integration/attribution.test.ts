import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  findForbiddenAttributionFields,
  serializeAttributionCsvReport,
} from "../../packages/core/attribution";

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

test("ATTRIBUTION-01B: workspace attribution API enforces auth, role, tenant isolation, SSRF/PII rejection, and clean cursor pagination", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Attribution HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Attribution HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    analyst.id,
    creator.id,
    clientRole.id,
    betaOwner.id,
  );

  for (const endpoint of [
    `/workspaces/${orgAlpha.id}/analytics/attribution/overview`,
    `/workspaces/${orgAlpha.id}/analytics/attribution/items`,
    `/workspaces/${orgAlpha.id}/analytics/attribution/crm-contract`,
  ]) {
    const anon = await fetch(`${base}${endpoint}`);
    assert.equal(anon.status, 401, `Anonymous must get 401 on ${endpoint}`);

    const crossTenant = await betaOwner.call(endpoint);
    assert.equal(
      crossTenant.status,
      404,
      `Cross-tenant must get 404 on ${endpoint}`,
    );

    const clientAttempt = await clientRole.call(endpoint);
    assert.equal(
      clientAttempt.status,
      403,
      `CLIENT must get 403 on ${endpoint}`,
    );
  }

  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgAlpha.id}/analytics/attribution/overview`,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await creator.call(
        `/workspaces/${orgAlpha.id}/analytics/attribution/items`,
      )
    ).status,
    200,
  );

  const campAlpha = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "HTTP Alpha Launch",
      goal: "Signups",
      audience: "Creators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "HTTP Beta Secret",
      goal: "None",
      audience: "None",
    },
  });

  const c1 = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "Post Ready One",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      cta: "https://example.org/pricing?utm_source=youtube&utm_medium=short&utm_campaign=launch&utm_content=c1",
      createdBy: owner.id,
      createdAt: new Date("2026-12-08T12:00:00.000Z"),
    },
  });
  const c2 = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "Post Leaky Two",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "DRAFT",
      cta: "https://example.org/profile/@demo_user?email=user@example.org&token=supersecret99&utm_source=youtube",
      createdBy: owner.id,
      createdAt: new Date("2026-12-09T12:00:00.000Z"),
    },
  });
  const cBeta = await db.contentItem.create({
    data: {
      organizationId: orgBeta.id,
      campaignId: campBeta.id,
      title: "Beta Post",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      cta: "https://beta.example.org/",
      createdBy: betaOwner.id,
    },
  });

  // 400 on malformed or inverted date range
  assert.equal(
    (
      await owner.call(
        `/workspaces/${orgAlpha.id}/analytics/attribution/overview?startDate=2026-12-10&endDate=2026-12-12`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await owner.call(
        `/workspaces/${orgAlpha.id}/analytics/attribution/overview?startDate=2026-12-10T00:00:00.000Z&endDate=2026-12-01T00:00:00.000Z`,
      )
    ).status,
    400,
  );

  // 404 on cross-tenant campaign filter
  assert.equal(
    (
      await owner.call(
        `/workspaces/${orgAlpha.id}/analytics/attribution/overview?campaignId=${campBeta.id}`,
      )
    ).status,
    404,
  );

  // Verified overview structure & privacy
  const overviewRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/overview`,
  );
  assert.equal(overviewRes.status, 200);
  const overviewBody = overviewRes.body as Record<string, any>;
  assert.equal(overviewBody.availability.availableStageCount, 1);
  assert.equal(overviewBody.availability.unavailableStageCount, 7);
  assert.equal(overviewBody.readinessSummary.ready, 1);
  assert.equal(overviewBody.readinessSummary.partial, 1);
  assert.deepEqual(findForbiddenAttributionFields(overviewBody), []);
  assert.ok(!JSON.stringify(overviewBody).includes("supersecret99"));
  assert.ok(!JSON.stringify(overviewBody).includes("user@example.org"));
  assert.ok(!JSON.stringify(overviewBody).includes("@demo_user"));

  // Pagination & foreign cursor isolation
  const page1 = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?take=1`,
  );
  assert.equal(page1.status, 200);
  const p1 = page1.body as Record<string, any>;
  assert.equal(p1.items.length, 1);
  assert.equal(p1.items[0].id, c2.id);
  assert.ok(p1.nextCursor);

  const page2 = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?take=1&cursor=${p1.nextCursor}`,
  );
  assert.equal(page2.status, 200);
  const p2 = page2.body as Record<string, any>;
  assert.equal(p2.items.length, 1);
  assert.equal(p2.items[0].id, c1.id);
  assert.equal(p2.nextCursor, null);

  const foreignCursorPage = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?cursor=${cBeta.id}`,
  );
  assert.equal(foreignCursorPage.status, 200);
  assert.equal((foreignCursorPage.body as Record<string, any>).items.length, 0);

  // UTM preview validation & tenant ownership
  const badUrlRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "http://127.0.0.1:3000/internal",
      utmSource: "youtube",
      utmMedium: "social",
      utmCampaign: "q4",
      utmContent: c1.id,
    },
  );
  assert.equal(badUrlRes.status, 400);

  const piiUrlRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "https://example.org/lead?email=x@y.com",
      utmSource: "youtube",
      utmMedium: "social",
      utmCampaign: "q4",
      utmContent: c1.id,
    },
  );
  assert.equal(piiUrlRes.status, 400);

  const foreignContentPreview = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "https://example.org/lead",
      utmSource: "youtube",
      utmMedium: "social",
      utmCampaign: "q4",
      utmContent: "test",
      contentId: cBeta.id,
    },
  );
  assert.equal(foreignContentPreview.status, 404);

  const clientPreview = await clientRole.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "https://example.org/lead",
      utmSource: "youtube",
      utmMedium: "social",
      utmCampaign: "q4",
      utmContent: "test",
    },
  );
  assert.equal(clientPreview.status, 403);

  const okPreview = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "https://example.org/launch",
      utmSource: "youtube",
      utmMedium: "organic-social",
      utmCampaign: "q4-launch",
      utmContent: c1.id,
      campaignId: campAlpha.id,
      contentId: c1.id,
    },
  );
  assert.equal(okPreview.status, 200);
  const previewBody = okPreview.body as Record<string, any>;
  assert.equal(previewBody.sanitizedOrigin, "https://example.org");
  assert.ok(previewBody.url.includes("utm_campaign=q4-launch"));
  assert.equal(previewBody.contentTitle, c1.title);

  // CRM architecture endpoint
  const crmRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/crm-contract`,
  );
  assert.equal(crmRes.status, 200);
  assert.equal(
    (crmRes.body as Record<string, any>).externalCrmConnected,
    false,
  );
  assert.ok(randomUUID());
});

test("ATTRIBUTION-01B-SEC: HTTP overview, filtered/unfiltered pagination, cursor validation, UTM preview, and CSV/JSON exports exclude mismatched campaigns and invalid attempt links", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Attribution Sec HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Attribution Sec HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(owner.id, betaOwner.id);

  const campAlpha = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "Owned HTTP Campaign",
      goal: "Pipeline",
      audience: "Creators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "Foreign Beta Secret Campaign",
      goal: "Hidden",
      audience: "Hidden",
    },
  });

  const connAlpha = await db.socialConnection.create({
    data: {
      organizationId: orgAlpha.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-http-a-${randomUUID()}`,
      accountLabel: "HTTP Alpha YT",
      scopes: ["upload"],
      accessTokenCiphertext: "enc-http-a",
    },
  });
  const connBeta = await db.socialConnection.create({
    data: {
      organizationId: orgBeta.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-http-b-${randomUUID()}`,
      accountLabel: "HTTP Beta YT",
      scopes: ["upload"],
      accessTokenCiphertext: "enc-http-b",
    },
  });

  const ownedReady = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "HTTP Owned Ready Control",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 1,
      cta: "https://example.org/http-ready?utm_source=youtube&utm_medium=short&utm_campaign=owned&utm_content=1",
      createdBy: owner.id,
      createdAt: new Date("2026-12-08T10:00:00.000Z"),
    },
  });
  const iOwned = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: ownedReady.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: { cta: ownedReady.cta },
      requestKey: `http-i-owned-${randomUUID()}`,
      requestHash: "hash-http-owned",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iOwned.id,
      connectionId: connAlpha.id,
      contentId: ownedReady.id,
      contentRevision: 1,
      requestKey: `http-a-owned-${randomUUID()}`,
      requestHash: "hash-http-a-owned",
      status: "CONFIRMED",
      providerPostId: "yt-http-owned-1",
      completedAt: new Date("2026-12-08T11:00:00.000Z"),
    },
  });

  // Unassigned control item with historical v1 confirmation + rev2 downgraded readiness
  const unassignedHist = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: null,
      title: "HTTP Unassigned Historical Control",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 2,
      cta: "No URL on current revision",
      createdBy: owner.id,
      createdAt: new Date("2026-12-09T10:00:00.000Z"),
    },
  });
  const iHist = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: unassignedHist.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      status: "INVALIDATED",
      snapshot: {
        cta: "https://old-http.example/v1?utm_source=youtube&utm_medium=short&utm_campaign=v1&utm_content=old",
      },
      requestKey: `http-i-hist-${randomUUID()}`,
      requestHash: "hash-http-hist",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iHist.id,
      connectionId: connAlpha.id,
      contentId: unassignedHist.id,
      contentRevision: 1,
      requestKey: `http-a-hist-${randomUUID()}`,
      requestHash: "hash-http-a-hist",
      status: "CONFIRMED",
      providerPostId: "yt-http-hist-1",
      completedAt: new Date("2026-12-01T15:00:00.000Z"),
      policySnapshot: {
        url: "https://legacy-http-policy.example/v1?utm_source=yt&utm_medium=short&utm_campaign=old&utm_content=old",
      },
    },
  });

  // Owned item with foreign attempt, same-tenant wrong-item attempt, and wrong-revision attempt
  const corruptedLinksItem = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "HTTP Corrupted Links Target",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "DRAFT",
      revision: 2,
      cta: "No tracking link",
      createdBy: owner.id,
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    },
  });
  const iForeign = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: corruptedLinksItem.id,
      contentRevision: 2,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: {},
      requestKey: `http-i-for-${randomUUID()}`,
      requestHash: "hash-http-for",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgBeta.id,
      intentId: iForeign.id,
      connectionId: connBeta.id,
      contentId: corruptedLinksItem.id,
      contentRevision: 2,
      requestKey: `http-a-for-${randomUUID()}`,
      requestHash: "hash-http-a-for",
      status: "CONFIRMED",
      providerPostId: "yt-http-for",
      completedAt: new Date("2026-12-11T01:02:03.000Z"),
      policySnapshot: {
        url: "https://foreign-http.example/leak?utm_source=yt&utm_medium=short&utm_campaign=leak&utm_content=1",
      },
    },
  });
  const iWrongItem = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: corruptedLinksItem.id,
      contentRevision: 2,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: {},
      requestKey: `http-i-wi-${randomUUID()}`,
      requestHash: "hash-http-wi",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iWrongItem.id,
      connectionId: connAlpha.id,
      contentId: ownedReady.id,
      contentRevision: 2,
      requestKey: `http-a-wi-${randomUUID()}`,
      requestHash: "hash-http-a-wi",
      status: "CONFIRMED",
      providerPostId: "yt-http-wi",
      completedAt: new Date("2026-12-12T04:05:06.000Z"),
      policySnapshot: {
        url: "https://wrong-item-http.example/leak?utm_source=yt&utm_medium=short&utm_campaign=wi&utm_content=1",
      },
    },
  });
  const iWrongRev = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: corruptedLinksItem.id,
      contentRevision: 2,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: {},
      requestKey: `http-i-wr-${randomUUID()}`,
      requestHash: "hash-http-wr",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iWrongRev.id,
      connectionId: connAlpha.id,
      contentId: corruptedLinksItem.id,
      contentRevision: 1,
      requestKey: `http-a-wr-${randomUUID()}`,
      requestHash: "hash-http-a-wr",
      status: "CONFIRMED",
      providerPostId: "yt-http-wr",
      completedAt: new Date("2026-12-13T07:08:09.000Z"),
      policySnapshot: {
        url: "https://wrong-rev-http.example/leak?utm_source=yt&utm_medium=short&utm_campaign=wr&utm_content=1",
      },
    },
  });

  // Mismatched campaign item in orgAlpha linking foreign campBeta
  const mismatchedItem = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campBeta.id,
      title: "HTTP Mismatched Campaign Leak",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 1,
      cta: "https://mismatched-http.example/secret?utm_source=yt&utm_medium=short&utm_campaign=beta&utm_content=mm",
      createdBy: owner.id,
      createdAt: new Date("2026-12-14T10:00:00.000Z"),
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: mismatchedItem.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: `http-r-mm-${randomUUID()}`,
      requestHash: "hash-http-r-mm",
      snapshot: {},
      options: {},
      status: "SUCCEEDED",
      totalScenes: 1,
      completedAt: new Date("2026-12-14T10:15:00.000Z"),
    },
  });
  const iMismatch = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: mismatchedItem.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: { cta: mismatchedItem.cta },
      requestKey: `http-i-mm-${randomUUID()}`,
      requestHash: "hash-http-mm",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iMismatch.id,
      connectionId: connAlpha.id,
      contentId: mismatchedItem.id,
      contentRevision: 1,
      requestKey: `http-a-mm-${randomUUID()}`,
      requestHash: "hash-http-a-mm",
      status: "CONFIRMED",
      providerPostId: "yt-http-mm",
      completedAt: new Date("2026-12-14T10:30:00.000Z"),
    },
  });

  // Unfiltered HTTP overview
  const ovRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/overview`,
  );
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.organizationId, orgAlpha.id);
  const ov = ovRes.body as Record<string, any>;
  assert.equal(ov.internalSummary.contentCreated, 3);
  assert.equal(ov.internalSummary.succeededRenders, 0);
  assert.equal(ov.internalSummary.preparedIntents, 4);
  assert.equal(ov.internalSummary.confirmedPublications, 2);
  assert.equal(ov.readinessSummary.total, 3);
  assert.equal(ov.readinessSummary.ready, 1);
  assert.equal(ov.readinessSummary.noDestinationUrl, 2);

  // Unfiltered paginated pages
  const pg1Res = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?take=2`,
  );
  assert.equal(pg1Res.status, 200);
  assert.equal(pg1Res.body.organizationId, orgAlpha.id);
  const pg1 = pg1Res.body as Record<string, any>;
  assert.equal(pg1.totalCount, 3);
  assert.equal(pg1.items.length, 2);
  assert.equal(pg1.items[0].id, corruptedLinksItem.id);
  assert.equal(pg1.items[0].confirmedPublicationCount, 0);
  assert.equal(pg1.items[0].latestConfirmedAt, null);
  assert.equal(pg1.items[1].id, unassignedHist.id);
  assert.equal(pg1.items[1].campaignId, null);
  assert.equal(pg1.items[1].confirmedPublicationCount, 1);
  assert.equal(pg1.items[1].latestConfirmedAt, "2026-12-01T15:00:00.000Z");
  assert.equal(pg1.items[1].readinessStatus, "NO_DESTINATION_URL");
  assert.ok(pg1.nextCursor);

  const pg2Res = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?take=2&cursor=${pg1.nextCursor}`,
  );
  assert.equal(pg2Res.status, 200);
  assert.equal(pg2Res.body.organizationId, orgAlpha.id);
  const pg2 = pg2Res.body as Record<string, any>;
  assert.equal(pg2.items.length, 1);
  assert.equal(pg2.items[0].id, ownedReady.id);
  assert.equal(pg2.nextCursor, null);

  // Filtered page
  const filteredRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?campaignId=${campAlpha.id}&readiness=READY`,
  );
  assert.equal(filteredRes.status, 200);
  assert.equal(filteredRes.body.organizationId, orgAlpha.id);
  const filtered = filteredRes.body as Record<string, any>;
  assert.equal(filtered.totalCount, 1);
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].id, ownedReady.id);

  // Mismatched-campaign cursor returns empty; UTM preview returns 404
  const mmCursorRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?cursor=${mismatchedItem.id}`,
  );
  assert.equal(mmCursorRes.status, 200);
  assert.equal((mmCursorRes.body as Record<string, any>).items.length, 0);

  const mmPreviewRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/utm-preview`,
    "POST",
    {
      destinationUrl: "https://example.org/lp",
      utmSource: "youtube",
      utmMedium: "short",
      utmCampaign: "owned",
      utmContent: "bad",
      contentId: mismatchedItem.id,
    },
  );
  assert.equal(mmPreviewRes.status, 404);

  // Safe JSON + CSV export payload built from full unfiltered items must contain zero leaked data
  const allUnfilteredRes = await owner.call(
    `/workspaces/${orgAlpha.id}/analytics/attribution/items?take=100`,
  );
  assert.equal(allUnfilteredRes.status, 200);
  assert.equal(allUnfilteredRes.body.organizationId, orgAlpha.id);
  const allUnfiltered = allUnfilteredRes.body as Record<string, any>;
  const exportPayload = {
    readOnly: true,
    scope: "workspace-attribution",
    generatedAt: new Date().toISOString(),
    role: "OWNER",
    window: ov.window,
    campaignFilter: { id: null, name: null },
    readinessFilter: "ALL",
    availability: ov.availability,
    internalSummary: ov.internalSummary,
    coverage: ov.coverage,
    stages: ov.stages,
    readinessSummary: ov.readinessSummary,
    crmContract: ov.crmContract,
    items: {
      loadedCount: allUnfiltered.items.length,
      totalCount: allUnfiltered.totalCount,
      nextCursor: allUnfiltered.nextCursor,
      rows: allUnfiltered.items,
    },
  };
  assert.deepEqual(findForbiddenAttributionFields(exportPayload), []);
  const csvExport = serializeAttributionCsvReport(exportPayload);
  for (const leaked of [
    campBeta.id,
    "Foreign Beta Secret Campaign",
    "mismatched-http.example",
    "foreign-http.example",
    "wrong-item-http.example",
    "wrong-rev-http.example",
    "old-http.example",
    "legacy-http-policy.example",
    "2026-12-11T01:02:03",
    "2026-12-12T04:05:06",
    "2026-12-13T07:08:09",
    "2026-12-14T10:30:00",
  ]) {
    assert.ok(
      !JSON.stringify(exportPayload).includes(leaked),
      `JSON leaked ${leaked}`,
    );
    assert.ok(!csvExport.includes(leaked), `CSV leaked ${leaked}`);
  }
});
