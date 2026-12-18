import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { findForbiddenAttributionFields } from "../../packages/core/attribution";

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
