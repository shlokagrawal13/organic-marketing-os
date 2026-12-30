import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { YOUTUBE_UPLOAD_SCOPE } from "../../apps/web/app/social-channel-helpers";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  try {
    if (createdOrgIds.length > 0) {
      await db.organization.deleteMany({
        where: { id: { in: createdOrgIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  } finally {
    await db.$disconnect();
  }
});

test("SOCIAL-REPORTING-01 HTTP: analytics and attribution overviews enforce RBAC, tenant isolation, 0 & 51+ linked counts, campaign/date filters, and honest disclosures", async () => {
  await resetFixtureRateBudget();

  const orgZero = await db.organization.create({
    data: { name: "Reporting HTTP Zero", timezone: "UTC" },
  });
  const orgFull = await db.organization.create({
    data: { name: "Reporting HTTP 51+", timezone: "UTC" },
  });
  const orgOther = await db.organization.create({
    data: { name: "Reporting HTTP Other", timezone: "UTC" },
  });
  createdOrgIds.push(orgZero.id, orgFull.id, orgOther.id);

  const zeroOwner = await actor(orgZero.id, "OWNER");
  const fullOwner = await actor(orgFull.id, "OWNER");
  const fullClient = await actor(orgFull.id, "CLIENT");
  const otherOwner = await actor(orgOther.id, "OWNER");
  createdUserIds.push(zeroOwner.id, fullOwner.id, fullClient.id, otherOwner.id);

  const campaign = await db.campaign.create({
    data: {
      organizationId: orgFull.id,
      name: "Reporting Filter Campaign",
      goal: "Awareness",
      audience: "Developers",
    },
  });

  const nowMs = Date.now();
  const h = 60 * 60 * 1000;
  // 52 linked (20 expired, 32 future) + 5 revoked in orgFull + 4 in orgOther
  await db.socialConnection.createMany({
    data: [
      ...Array.from({ length: 32 }, (_, i) => ({
        organizationId: orgFull.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `http-rep-ok-${i}-${randomUUID()}`,
        accountLabel: "HTTP_REP_PRIVATE_LABEL",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-http-rep",
        tokenExpiresAt: new Date(nowMs + 72 * h),
        refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        organizationId: orgFull.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `http-rep-exp-${i}-${randomUUID()}`,
        accountLabel: "HTTP_REP_PRIVATE_LABEL",
        scopes: [],
        accessTokenCiphertext: "enc-http-rep-exp",
        tokenExpiresAt: new Date(nowMs - h),
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        organizationId: orgFull.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `http-rep-rev-${i}-${randomUUID()}`,
        accountLabel: "HTTP_REP_PRIVATE_LABEL",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-http-rep-rev",
        revokedAt: new Date(nowMs - h),
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        organizationId: orgOther.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `http-rep-oth-${i}-${randomUUID()}`,
        accountLabel: "HTTP_REP_OTHER_SECRET",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-http-rep-oth",
      })),
    ],
  });

  // Unauthenticated, cross-tenant, and CLIENT checks
  for (const path of [
    `/workspaces/${orgFull.id}/analytics/overview`,
    `/workspaces/${orgFull.id}/analytics/attribution/overview`,
  ]) {
    assert.equal((await fetch(`${base}${path}`)).status, 401);
    assert.equal((await otherOwner.call(path)).status, 404);
    assert.equal((await fullClient.call(path)).status, 403);
  }

  // Zero-link workspace
  const zAn = await zeroOwner.call(
    `/workspaces/${orgZero.id}/analytics/overview`,
  );
  assert.equal(zAn.status, 200);
  assert.equal((zAn.body as any).publishing.activeConnections, 0);
  assert.equal((zAn.body as any).externalAnalyticsAvailable, false);

  const zAttr = await zeroOwner.call(
    `/workspaces/${orgZero.id}/analytics/attribution/overview`,
  );
  assert.equal(zAttr.status, 200);
  assert.equal((zAttr.body as any).availability.activeSocialConnections, 0);
  assert.equal(
    (zAttr.body as any).availability.externalAnalyticsConnected,
    false,
  );
  assert.equal((zAttr.body as any).availability.externalCrmConnected, false);

  // 52 linked accounts remain workspace-scoped across date + campaign filters
  const fAn = await fullOwner.call(
    `/workspaces/${orgFull.id}/analytics/overview?startDate=2020-01-01T00:00:00.000Z&endDate=2020-01-02T00:00:00.000Z`,
  );
  assert.equal(fAn.status, 200);
  assert.equal((fAn.body as any).publishing.activeConnections, 52);
  assert.equal((fAn.body as any).content.total, 0);
  assert.equal((fAn.body as any).externalAnalyticsAvailable, false);

  const fAttr = await fullOwner.call(
    `/workspaces/${orgFull.id}/analytics/attribution/overview?startDate=2020-01-01T00:00:00.000Z&endDate=2020-01-02T00:00:00.000Z&campaignId=${campaign.id}`,
  );
  assert.equal(fAttr.status, 200);
  assert.equal((fAttr.body as any).availability.activeSocialConnections, 52);
  assert.equal((fAttr.body as any).internalSummary.contentCreated, 0);
  assert.equal(
    (fAttr.body as any).availability.externalAnalyticsConnected,
    false,
  );
  assert.equal((fAttr.body as any).availability.externalCrmConnected, false);
  assert.equal(
    (fAttr.body as any).availability.notice.includes("non-revoked"),
    true,
  );
  assert.equal(
    (fAttr.body as any).availability.notice.includes("readiness unverified"),
    true,
  );

  for (const body of [fAn.body, fAttr.body]) {
    const raw = JSON.stringify(body);
    assert.equal(raw.includes("HTTP_REP_PRIVATE_LABEL"), false);
    assert.equal(raw.includes("HTTP_REP_OTHER_SECRET"), false);
    assert.equal(raw.includes("enc-http-rep"), false);
  }
});
