import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  CONTENT_OUTCOMES_CSV_HEADERS,
  findForbiddenContentOutcomeFields,
} from "../../packages/core/analytics-content";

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

test("Content outcomes HTTP API enforces RBAC, tenant isolation, cursor binding, safe detail projection, and CSV/JSON export headers & formula safety", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "CO HTTP Alpha" },
  });
  const orgB = await db.organization.create({
    data: { name: "CO HTTP Beta" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  const admin = await actor(orgA.id, "ADMIN");
  const editor = await actor(orgA.id, "EDITOR");
  const creator = await actor(orgA.id, "CREATOR");
  const analyst = await actor(orgA.id, "ANALYST");
  const clientRole = await actor(orgA.id, "CLIENT");
  const betaOwner = await actor(orgB.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    editor.id,
    creator.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  const campA = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: '  =HYPERLINK("https://evil.test"), "हिंदी"\nQ1',
      goal: "Growth",
      audience: "Operators",
    },
  });
  const campB = await db.campaign.create({
    data: {
      organizationId: orgB.id,
      name: "Beta Secret Campaign",
      goal: "Secret",
      audience: "Beta",
    },
  });

  const itemA = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      campaignId: campA.id,
      title: "Alpha Video Outcome",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 2,
      hook: "SECRET_HOOK_HTTP",
      body: "SECRET_BODY_HTTP",
      createdBy: owner.id,
      createdAt: new Date("2026-12-03T10:00:00.000Z"),
    },
  });
  const itemB = await db.contentItem.create({
    data: {
      organizationId: orgB.id,
      campaignId: campB.id,
      title: "Beta Private Item",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: betaOwner.id,
      createdAt: new Date("2026-12-03T10:00:00.000Z"),
    },
  });

  const endpoints = [
    `/workspaces/${orgA.id}/analytics/content-outcomes`,
    `/workspaces/${orgA.id}/analytics/content-outcomes/items?platform=YouTube&format=Video&period=all`,
    `/workspaces/${orgA.id}/analytics/content-outcomes/items/${itemA.id}`,
    `/workspaces/${orgA.id}/analytics/content-outcomes/export?format=csv`,
    `/workspaces/${orgA.id}/analytics/content-outcomes/export?format=json`,
  ];

  // Anonymous (401), cross-tenant (404), CLIENT (403)
  for (const ep of endpoints) {
    assert.equal((await fetch(`${base}${ep}`)).status, 401, `anon 401: ${ep}`);
    assert.equal(
      (await betaOwner.call(ep)).status,
      404,
      `cross-tenant 404: ${ep}`,
    );
    assert.equal((await clientRole.call(ep)).status, 403, `CLIENT 403: ${ep}`);
  }

  // Authorized roles succeed
  for (const roleActor of [owner, admin, editor, creator, analyst]) {
    const res = await roleActor.call(
      `/workspaces/${orgA.id}/analytics/content-outcomes`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.organizationId, orgA.id);
    assert.equal(res.body.totals.current.total, 1);
    assert.deepEqual(findForbiddenContentOutcomeFields(res.body), []);
  }

  // Validation negatives
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgA.id}/analytics/content-outcomes?startDate=2026-12-10T00:00:00.000Z&endDate=2026-12-01T00:00:00.000Z`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgA.id}/analytics/content-outcomes/items?platform=YouTube&format=Video&period=previous`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgA.id}/analytics/content-outcomes/export?format=xml`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await analyst.call(
        `/workspaces/${orgA.id}/analytics/content-outcomes/items/not-a-uuid`,
      )
    ).status,
    400,
  );

  // Indistinguishable 404 for foreign vs missing campaign & content
  const foreignCamp = await analyst.call(
    `/workspaces/${orgA.id}/analytics/content-outcomes?campaignId=${campB.id}`,
  );
  const missingCamp = await analyst.call(
    `/workspaces/${orgA.id}/analytics/content-outcomes?campaignId=${randomUUID()}`,
  );
  assert.equal(foreignCamp.status, 404);
  assert.equal(missingCamp.status, 404);
  assert.equal(
    foreignCamp.body.error?.message,
    missingCamp.body.error?.message,
  );

  const foreignItem = await analyst.call(
    `/workspaces/${orgA.id}/analytics/content-outcomes/items/${itemB.id}`,
  );
  const missingItem = await analyst.call(
    `/workspaces/${orgA.id}/analytics/content-outcomes/items/${randomUUID()}`,
  );
  assert.equal(foreignItem.status, 404);
  assert.equal(missingItem.status, 404);
  assert.equal(
    foreignItem.body.error?.message,
    missingItem.body.error?.message,
  );

  // Export CSV headers & formula safety & no UUID leakage
  const csvRes = await fetch(
    `${base}/workspaces/${orgA.id}/analytics/content-outcomes/export?format=csv&campaignId=${campA.id}&startDate=2026-12-01T00:00:00.000Z&endDate=2026-12-07T23:59:59.999Z`,
    { headers: analyst.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get("content-type") || "", /^text\/csv/i);
  assert.match(
    csvRes.headers.get("content-disposition") || "",
    /content-outcomes-report\.csv/,
  );
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    csvRes.headers.get("x-analytics-content-complete"),
    "COMPLETE_ALL_GROUPS",
  );
  assert.match(
    csvRes.headers.get("x-analytics-content-scope") || "",
    /^[a-f0-9]{24}$/,
  );
  const csvBuf = Buffer.from(await csvRes.arrayBuffer());
  assert.equal(csvBuf[0], 0xef);
  assert.equal(csvBuf[1], 0xbb);
  assert.equal(csvBuf[2], 0xbf);
  const csvBody = csvBuf.toString("utf8");
  assert.ok(csvBody.startsWith("\uFEFF"));
  assert.equal(
    csvBody.slice(1).split(/\r?\n/, 1)[0],
    CONTENT_OUTCOMES_CSV_HEADERS.join(","),
  );
  assert.ok(
    csvBody.includes('"\'  =HYPERLINK(""https://evil.test""), ""हिंदी""\nQ1"'),
  );
  assert.equal(csvBody.includes(orgA.id), false);
  assert.equal(csvBody.includes(campA.id), false);
  assert.equal(csvBody.includes("SECRET_HOOK_HTTP"), false);

  // Export JSON headers & schema & no UUID leakage
  const jsonRes = await fetch(
    `${base}/workspaces/${orgA.id}/analytics/content-outcomes/export?format=json&startDate=2026-12-01T00:00:00.000Z&endDate=2026-12-07T23:59:59.999Z`,
    { headers: analyst.headers },
  );
  assert.equal(jsonRes.status, 200);
  assert.match(
    jsonRes.headers.get("content-type") || "",
    /^application\/json/i,
  );
  const jsonText = await jsonRes.text();
  assert.equal(jsonText.includes(orgA.id), false);
  assert.equal(jsonText.includes(itemA.id), false);
  const jsonBody = JSON.parse(jsonText);
  assert.equal(jsonBody.completeness, "COMPLETE_ALL_GROUPS");
  assert.equal(jsonBody.externalAnalyticsAvailable, false);
  assert.deepEqual(findForbiddenContentOutcomeFields(jsonBody), []);
});
