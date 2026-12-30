import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { YOUTUBE_UPLOAD_SCOPE } from "../../apps/web/app/social-channel-helpers";
import { findForbiddenAlertFields } from "../../packages/core/alerts";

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

test("SOCIAL-HEALTH-01 HTTP: /alerts and /command-center agree on mixed links, enforce RBAC/tenant isolation, perform no writes, and leak no private fields", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Social Health HTTP Alpha", timezone: "UTC" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Social Health HTTP Beta", timezone: "UTC" },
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

  const nowMs = Date.now();
  const h = 60 * 60 * 1000;
  const privateLabel = "HTTP_PRIVATE_CHANNEL_LABEL";
  const privateExt = "UC_HTTP_PRIVATE_CHANNEL_ID";

  await db.socialConnection.createMany({
    data: [
      // 1. Eligible expiring within 48h
      {
        organizationId: orgAlpha.id,
        provider: "YOUTUBE",
        externalAccountId: `${privateExt}-1`,
        accountLabel: `${privateLabel}-1`,
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-http-1",
        tokenExpiresAt: new Date(nowMs + 12 * h),
        refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
      },
      // 2. Grant expired despite future access token
      {
        organizationId: orgAlpha.id,
        provider: "YOUTUBE",
        externalAccountId: `${privateExt}-2`,
        accountLabel: `${privateLabel}-2`,
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-http-2",
        tokenExpiresAt: new Date(nowMs + 72 * h),
        refreshTokenExpiresAt: new Date(nowMs - 1_000),
      },
      // 3. Missing upload scope
      {
        organizationId: orgAlpha.id,
        provider: "YOUTUBE",
        externalAccountId: `${privateExt}-3`,
        accountLabel: `${privateLabel}-3`,
        scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
        accessTokenCiphertext: "enc-http-3",
        tokenExpiresAt: new Date(nowMs + 72 * h),
      },
      // 4. Revoked (excluded)
      {
        organizationId: orgAlpha.id,
        provider: "YOUTUBE",
        externalAccountId: `${privateExt}-4`,
        accountLabel: `${privateLabel}-4`,
        scopes: [],
        accessTokenCiphertext: "enc-http-4",
        revokedAt: new Date(nowMs - 1_000),
      },
      // Beta unrelated tenant
      {
        organizationId: orgBeta.id,
        provider: "YOUTUBE",
        externalAccountId: `BETA_EXT_${randomUUID()}`,
        accountLabel: "BETA_LABEL_SECRET",
        scopes: [],
        accessTokenCiphertext: "enc-beta-secret",
        refreshPendingAt: new Date(nowMs - 1_000),
      },
    ],
  });

  const beforeRows = await db.socialConnection.findMany({
    where: { organizationId: orgAlpha.id },
    orderBy: { externalAccountId: "asc" },
    select: {
      externalAccountId: true,
      updatedAt: true,
      refreshPendingAt: true,
      revokedAt: true,
    },
  });

  // Unauthenticated, cross-tenant, and CLIENT checks
  assert.equal(
    (await fetch(`${base}/workspaces/${orgAlpha.id}/alerts`)).status,
    401,
  );
  assert.equal(
    (await fetch(`${base}/workspaces/${orgAlpha.id}/command-center`)).status,
    401,
  );
  assert.equal(
    (await betaOwner.call(`/workspaces/${orgAlpha.id}/alerts`)).status,
    404,
  );
  assert.equal(
    (await betaOwner.call(`/workspaces/${orgAlpha.id}/command-center`)).status,
    404,
  );
  assert.equal(
    (await clientRole.call(`/workspaces/${orgAlpha.id}/alerts`)).status,
    403,
  );

  const alertsRes = await owner.call(`/workspaces/${orgAlpha.id}/alerts`);
  assert.equal(alertsRes.status, 200);
  const pAlert = (alertsRes.body as any).alerts.find(
    (a: any) => a.id === "PROVIDER_UNAVAILABLE",
  );
  assert.equal(pAlert.state, "ACTIVE");
  assert.equal(pAlert.details.socialLinkedCount, 3);
  assert.equal(pAlert.details.socialLocallyEligibleCount, 1);
  assert.equal(pAlert.details.socialNeedsAttentionCount, 2);
  assert.equal(pAlert.details.socialExpiringSoonCount, 1);
  assert.equal(pAlert.details.socialGrantExpiredCount, 1);
  assert.equal(pAlert.details.socialMissingUploadScopeCount, 1);
  assert.equal(pAlert.details.socialLiveVerified, false);
  assert.deepEqual(findForbiddenAlertFields(alertsRes.body), []);

  const cmdOwner = await owner.call(
    `/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(cmdOwner.status, 200);
  assert.equal((cmdOwner.body as any).socialHealth.availableForRole, true);
  assert.equal((cmdOwner.body as any).socialHealth.linkedCount, 3);
  assert.equal((cmdOwner.body as any).socialHealth.locallyEligibleCount, 1);
  assert.equal((cmdOwner.body as any).socialHealth.needsAttentionCount, 2);
  assert.equal((cmdOwner.body as any).socialHealth.expiringSoonCount, 1);
  const connAlert = (cmdOwner.body as any).alerts.find(
    (a: any) => a.code === "connection_attention",
  );
  assert.ok(connAlert);
  assert.equal(connAlert.count, 2);

  // EDITOR/ANALYST get staff aggregate counts, NOT connection_attention alert
  for (const caller of [editor, analyst]) {
    const res = await caller.call(`/workspaces/${orgAlpha.id}/command-center`);
    assert.equal(res.status, 200);
    assert.equal((res.body as any).socialHealth.availableForRole, true);
    assert.equal(
      (res.body as any).alerts.some(
        (a: any) => a.code === "connection_attention",
      ),
      false,
    );
  }

  // CLIENT gets 200 on command-center with NO granular socialHealth or connection_attention
  const cmdClient = await clientRole.call(
    `/workspaces/${orgAlpha.id}/command-center`,
  );
  assert.equal(cmdClient.status, 200);
  assert.equal((cmdClient.body as any).socialHealth.availableForRole, false);
  assert.equal(
    (cmdClient.body as any).alerts.some(
      (a: any) => a.code === "connection_attention",
    ),
    false,
  );

  // No private labels/IDs/tokens leaked in any response
  for (const body of [alertsRes.body, cmdOwner.body, cmdClient.body]) {
    const raw = JSON.stringify(body);
    assert.equal(raw.includes(privateLabel), false);
    assert.equal(raw.includes(privateExt), false);
    assert.equal(raw.includes("enc-http-"), false);
    assert.equal(raw.includes("BETA_LABEL_SECRET"), false);
  }

  // Verify no database mutations occurred
  const afterRows = await db.socialConnection.findMany({
    where: { organizationId: orgAlpha.id },
    orderBy: { externalAccountId: "asc" },
    select: {
      externalAccountId: true,
      updatedAt: true,
      refreshPendingAt: true,
      revokedAt: true,
    },
  });
  assert.deepEqual(afterRows, beforeRows);
});
