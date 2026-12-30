import "../support/isolated";
import { Queue } from "bullmq";
import Redis from "ioredis";
import { seedProviderActivity } from "../support/platform-providers";
import {
  seedPublishedActivity,
  seedPublishingActivity,
} from "../support/platform-publishing";
import {
  seedCancellationHistory,
  seedPlanHistory,
  seedPaymentFailures,
  seedPlatformInvoices,
} from "../support/platform-billing";
import { billingPage } from "../../packages/core/platform-billing";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { parsePlatformSummary } from "../../apps/web/app/platform-summary-model";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, hashPassword, token } from "../../packages/core/security";
import {
  parseDirectoryPage,
  parseDirectoryDetail,
} from "../../apps/web/app/platform-directory-model";
import {
  ERASED_WORKSPACE_NAME,
  LEGAL_HOLD_ENABLED_ACTION,
  LEGAL_HOLD_RELEASED_ACTION,
  WORKSPACE_ERASED_ACTION,
  findForbiddenPlatformFields,
} from "../../packages/core/platform-admin";

const createdUserIds: string[] = [];
const createdOrgIds: string[] = [];
const createdPlanIds: string[] = [];
let apiProcess: ChildProcess | null = null;

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate local port.")));
        return;
      }
      const { port } = address;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(apiRoot: string, proc: ChildProcess) {
  for (let i = 0; i < 60; i += 1) {
    if (proc.exitCode !== null) {
      throw new Error(
        `Isolated admin test API exited early with ${proc.exitCode}.`,
      );
    }
    try {
      const response = await fetch(`${apiRoot}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for isolated platform admin API.");
}

async function createSessionActor(options: {
  name: string;
  email: string;
  password: string;
  verifiedAt?: Date | null;
  organizationId?: string;
  role?: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
}) {
  const user = await db.user.create({
    data: {
      name: options.name,
      email: options.email,
      passwordHash: await hashPassword(options.password),
      verifiedAt:
        options.verifiedAt === undefined ? new Date() : options.verifiedAt,
    },
  });
  createdUserIds.push(user.id);
  if (options.organizationId) {
    await db.membership.create({
      data: {
        userId: user.id,
        organizationId: options.organizationId,
        role: options.role || "OWNER",
      },
    });
  }
  const rawToken = token();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: digest(rawToken),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return {
    id: user.id,
    email: user.email,
    cookie: `mos_session=${rawToken}`,
  };
}

async function httpCall(
  apiRoot: string,
  cookie: string | null,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Requested-With": "MarketingOS",
  };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${apiRoot}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    raw: await response.text(),
    get json() {
      return JSON.parse(this.raw);
    },
  };
}

after(async () => {
  if (apiProcess && apiProcess.exitCode === null) {
    const done = new Promise((resolve) => apiProcess!.once("close", resolve));
    apiProcess.kill("SIGTERM");
    const force = setTimeout(() => {
      if (apiProcess && apiProcess.exitCode === null)
        apiProcess.kill("SIGKILL");
    }, 3000);
    await done;
    clearTimeout(force);
  }
  if (createdOrgIds.length > 0) {
    await db.billingInvoice.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.billingEvent.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.billingSubscription.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdPlanIds.length > 0) {
    await db.billingPlan.deleteMany({
      where: { id: { in: createdPlanIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("ADMIN-01A: platform overview enforces verified platform authority, multi-tenant visibility, strict pagination, negative inputs, and secret redaction", async (t) => {
  await resetFixtureRateBudget();
  const marker = token().slice(0, 8);
  const passwordFixture = `SecretPass-${marker}-123456`;

  const unverifiedAdmin = await createSessionActor({
    name: `Platform Admin ${marker}`,
    email: `platform-admin-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: null,
  });

  const port = await findFreePort();
  const apiRoot = `http://127.0.0.1:${port}/api`;
  apiProcess = spawn("node", ["dist/apps/api/src/main.js"], {
    env: {
      ...process.env,
      API_PORT: String(port),
      PLATFORM_ADMIN_USER_IDS: unverifiedAdmin.id,
      STRIPE_MODE: "test",
      STRIPE_SECRET_KEY: "sk_test_privateBillingFixture",
      STRIPE_WEBHOOK_SECRET: "whsec_privateBillingFixture",
      STRIPE_PRICE_STARTER: "price_privateBillingFixtureA",
      STRIPE_PRICE_GROWTH: "price_privateBillingFixtureB",
      STRIPE_API_BASE_URL: "",
      BILLING_WEBHOOK_SECRET: "privateBillingFixture".repeat(2),
      AI_PRIMARY_INPUT_USD_PER_MILLION: "0",
      AI_PRIMARY_OUTPUT_USD_PER_MILLION: "7.654321",
      AI_FALLBACK_INPUT_USD_PER_MILLION: "",
      AI_FALLBACK_OUTPUT_USD_PER_MILLION: "0",
      PLATFORM_QUEUE_AGE_ENABLED: "false",
      PLATFORM_QUEUE_AGE_PREVIEW_IDS: unverifiedAdmin.id,
    },
    stdio: "ignore",
  });
  await waitForHealth(apiRoot, apiProcess);

  const seedOrg = await db.organization.create({
    data: { name: `TenantSeed-${marker}`, timezone: "UTC" },
  });
  const betaSeedOrg = await db.organization.create({
    data: { name: `BetaSeed-${marker}`, timezone: "America/New_York" },
  });
  createdOrgIds.push(seedOrg.id, betaSeedOrg.id);

  const tenantOwner = await createSessionActor({
    name: `Tenant Owner ${marker}`,
    email: `tenant-owner-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: seedOrg.id,
    role: "OWNER",
  });
  const tenantAdmin = await createSessionActor({
    name: `Tenant Admin ${marker}`,
    email: `tenant-admin-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: betaSeedOrg.id,
    role: "ADMIN",
  });
  const outsider = await createSessionActor({
    name: `Outsider ${marker}`,
    email: `outsider-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
  });

  const protectedRoutes = [
    "/platform/overview/published-activity?start=2016-02-01&end=2016-02-03",
    "/platform/overview/provider-activity?start=2011-02-01&end=2011-02-03",
    "/platform/overview/storage",
    "/platform/overview/storage-months?end=2008-02-29",
    "/platform/billing/subscriptions",
    "/platform/billing/invoices",
    "/platform/billing/plan-history",
    "/platform/billing/payment-failures",
    "/platform/billing/webhook-failures",
    "/platform/billing/webhook-attempts",
    "/platform/overview/price-history?end=2001-02-03",
    "/platform/overview/active-prices?end=2001-02-03",
    "/platform/overview/opening-prices?start=2001-02-01&end=2001-02-03",
    "/platform/overview/cancellation-activity?start=2001-02-01&end=2001-02-03",
    "/platform/overview/monthly-payments?end=2015-01-03&currency=USD",
    "/platform/overview/payment-currencies?start=2015-01-01&end=2015-01-03",
    "/platform/overview/payment-activity?start=2015-01-01&end=2015-01-03&currency=USD",
    "/platform/overview/publishing-activity?start=2016-01-01&end=2016-01-03",
    "/platform/overview/render-activity?start=2018-01-01&end=2018-01-03",
    "/platform/overview/failure-activity?start=2018-01-01&end=2018-01-03",
    "/platform/overview/user-activity?start=2018-01-01&end=2018-01-03",
    "/platform/overview/credit-activity?start=2018-01-01&end=2018-01-03",
    "/platform/overview/activity?start=2018-01-01&end=2018-01-03",
    "/platform/overview/summary",
    "/platform/overview/organizations",
    `/platform/overview/organizations/${seedOrg.id}`,
    "/platform/overview/users",
    `/platform/overview/users/${tenantOwner.id}`,
  ];

  // 1. Unauthenticated (401), bad cookie (401), outsider (403), tenant OWNER (403),
  // tenant ADMIN (403), and unverified platform admin (403) must all be rejected.
  for (const route of protectedRoutes) {
    assert.equal(
      (await httpCall(apiRoot, null, route)).status,
      401,
      `Unauthenticated request must fail on ${route}`,
    );
    assert.equal(
      (await httpCall(apiRoot, "mos_session=invalid-token", route)).status,
      401,
      `Malformed session cookie must fail on ${route}`,
    );
    assert.equal(
      (await httpCall(apiRoot, outsider.cookie, route)).status,
      403,
      `Outsider must get 403 on ${route}`,
    );
    assert.equal(
      (await httpCall(apiRoot, tenantOwner.cookie, route)).status,
      403,
      `Tenant OWNER must get 403 on ${route}`,
    );
    assert.equal(
      (await httpCall(apiRoot, tenantAdmin.cookie, route)).status,
      403,
      `Tenant ADMIN must get 403 on ${route}`,
    );
    const unverifiedRes = await httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      route,
    );
    assert.equal(unverifiedRes.cacheControl, "private, no-store");
    assert.equal(
      unverifiedRes.status,
      403,
      `Unverified platform admin must get 403 on ${route}`,
    );
    assert.match(
      unverifiedRes.json.error.message,
      /Verified platform administrator access is required/,
    );
  }

  // 2. Verify platform admin user and inspect baseline summary.
  await db.user.update({
    where: { id: unverifiedAdmin.id },
    data: { verifiedAt: new Date() },
  });
  const accessCheck = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/access",
  );
  assert.equal(accessCheck.status, 200);
  assert.equal(accessCheck.json.allowed, true);
  const baseHealth = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/operations/health",
  );
  assert.equal(baseHealth.status, 200);
  assert.equal(baseHealth.json.readOnly, true);
  assert.deepEqual(baseHealth.json.infrastructure.billingIntegration, {
    stripe: "test",
    loopback: false,
    testWebhook: "configured",
  });
  assert.doesNotMatch(
    baseHealth.raw,
    /privateBillingFixture|STRIPE_|BILLING_WEBHOOK_SECRET/,
  );
  assert.deepEqual(baseHealth.json.infrastructure.textJobLimits, {
    source: "default",
    dailyJobs: 50,
    pendingJobs: 5,
  });
  assert.equal(
    baseHealth.json.infrastructure.textCreditPolicy.mode,
    "self_hosted",
  );
  assert.deepEqual(
    baseHealth.json.infrastructure.configuredAiProviders.map(
      (p: { pricing: string }) => p.pricing,
    ),
    ["complete", "missing_input"],
  );
  assert.doesNotMatch(baseHealth.raw, /7\.654321|inputPrice|outputPrice/);
  assert.deepEqual(baseHealth.json.infrastructure.youtubeDispatch, {
    manual: "disabled",
    scheduled: "disabled",
    reconciliation: "disabled",
  });
  assert.equal("queueAge" in baseHealth.json, false);

  // Two verified platform admins, only one invited. An invited workspace owner
  // without platform access must still be rejected by the platform guard.
  const previewPort = await findFreePort();
  const previewRoot = "http://127.0.0.1:" + previewPort + "/api";
  const preview = spawn("node", ["dist/apps/api/src/main.js"], {
    env: {
      ...process.env,
      API_PORT: String(previewPort),
      BILLING_MODE: "credits",
      AI_DAILY_JOB_LIMIT: "27",
      AI_STRATEGY_CREDITS: "21",
      AI_CONTENT_CREDITS: "8",
      AI_SCENE_CREDITS: "2",
      CREDITS_LOW_THRESHOLD: "0",
      MEDIA_IMAGE_PLANS: "starter,growth",
      MEDIA_VIDEO_ESTIMATE_USD: "bad-private-price",
      MEDIA_VOICE_MODEL: "",
      YOUTUBE_LIVE_DISPATCH_ENABLED: "invalid-private-setting",
      YOUTUBE_SCHEDULED_DISPATCH_ENABLED: "false",
      AI_PRIMARY_ENABLED: "false",
      AI_PRIMARY_MODEL: "hidden-preview-model",
      AI_FALLBACK_ENABLED: "bad-private-value",
      PLATFORM_ADMIN_USER_IDS: [unverifiedAdmin.id, outsider.id].join(","),
      PLATFORM_QUEUE_AGE_ENABLED: "true",
      PLATFORM_QUEUE_AGE_PREVIEW_IDS: [unverifiedAdmin.id, tenantOwner.id].join(
        ",",
      ),
    },
    stdio: "ignore",
  });
  try {
    await waitForHealth(previewRoot, preview);
    const path = "/platform/operations/health";
    const included = await httpCall(previewRoot, unverifiedAdmin.cookie, path);
    assert.equal(included.status, 200);
    assert.ok(included.json.queueAge.ai);
    assert.deepEqual(included.json.infrastructure.textCreditPolicy, {
      mode: "credits",
      prices: { strategy: 21, content: 8, scene: 2 },
      lowBalanceThreshold: 0,
    });
    assert.deepEqual(included.json.infrastructure.textProviderAvailability, {
      primary: "disabled",
      fallback: "invalid",
    });
    assert.deepEqual(included.json.infrastructure.configuredAiProviders, []);
    assert.deepEqual(included.json.infrastructure.mediaPresets, {
      image: {
        state: "configured",
        plans: ["starter", "growth"],
        editing: true,
      },
      video: { state: "invalid_preset" },
      voice: { state: "missing_model" },
    });
    assert.doesNotMatch(
      included.raw,
      /bad-private-price|isolated-media-fixture|127\.0\.0\.1:4998|fixture-image/,
    );
    assert.deepEqual(included.json.infrastructure.youtubeDispatch, {
      manual: "invalid",
      scheduled: "disabled",
      reconciliation: "invalid",
    });
    assert.equal(included.raw.includes("invalid-private-setting"), false);
    assert.doesNotMatch(included.raw, /hidden-preview-model|bad-private-value/);
    const status = await httpCall(
      previewRoot,
      tenantOwner.cookie,
      "/workspaces/" + seedOrg.id + "/ai/status",
    );
    assert.equal(status.status, 200);
    assert.deepEqual(included.json.infrastructure.textJobLimits, {
      source: "configured",
      dailyJobs: 27,
      pendingJobs: 5,
    });
    assert.equal(status.json.limits.dailyJobs, 27);
    assert.equal(status.json.configured, false);
    assert.deepEqual(status.json.providers, []);
    assert.equal("textProviderAvailability" in status.json, false);
    const blocked = await httpCall(
      previewRoot,
      tenantOwner.cookie,
      "/workspaces/" + seedOrg.id + "/ai/jobs",
      "POST",
      {
        task: "content",
        prompt: "Disabled routes must not queue any job",
        requestKey: randomUUID(),
      },
    );
    assert.equal(blocked.status, 503);
    assert.equal(
      await db.aIJob.count({ where: { organizationId: seedOrg.id } }),
      0,
    );
    assert.equal(included.raw.includes(tenantOwner.id), false);
    const excluded = await httpCall(previewRoot, outsider.cookie, path);
    assert.equal(excluded.status, 200);
    assert.equal("queueAge" in excluded.json, false);
    assert.equal(
      (await httpCall(previewRoot, tenantOwner.cookie, path)).status,
      403,
    );
    assert.equal(
      (
        await httpCall(
          previewRoot,
          outsider.cookie,
          path + "?viewerId=" + unverifiedAdmin.id,
        )
      ).status,
      400,
    );
  } finally {
    if (preview.exitCode === null && preview.signalCode === null) {
      const done = new Promise((resolve) => preview.once("close", resolve));
      preview.kill("SIGTERM");
      const force = setTimeout(() => preview.kill("SIGKILL"), 3000);
      await done;
      clearTimeout(force);
    }
  }

  const limitPort = await findFreePort();
  const limitRoot = "http://127.0.0.1:" + limitPort + "/api";
  const invalidLimit = spawn("node", ["dist/apps/api/src/main.js"], {
    env: {
      ...process.env,
      API_PORT: String(limitPort),
      PLATFORM_ADMIN_USER_IDS: unverifiedAdmin.id,
      AI_DAILY_JOB_LIMIT: "private-malformed-limit",
    },
    stdio: "ignore",
  });
  try {
    await waitForHealth(limitRoot, invalidLimit);
    const health = await httpCall(
      limitRoot,
      unverifiedAdmin.cookie,
      "/platform/operations/health",
    );
    assert.equal(health.status, 200);
    assert.deepEqual(health.json.infrastructure.textJobLimits, {
      source: "invalid",
      dailyJobs: 0,
      pendingJobs: 5,
    });
    const path = "/workspaces/" + seedOrg.id + "/ai/";
    const status = await httpCall(
      limitRoot,
      tenantOwner.cookie,
      path + "status",
    );
    assert.equal(status.json.limits.dailyJobs, 0);
    assert.equal(status.json.configured, true);
    const denied = await httpCall(
      limitRoot,
      tenantOwner.cookie,
      path + "jobs",
      "POST",
      {
        task: "content",
        prompt: "Invalid limits must block generation",
        requestKey: randomUUID(),
      },
    );
    assert.equal(denied.status, 503);
    assert.match(denied.raw, /daily AI job limit/);
    assert.doesNotMatch(
      health.raw + status.raw + denied.raw,
      /private-malformed-limit/,
    );
    assert.equal(
      await db.aIJob.count({ where: { organizationId: seedOrg.id } }),
      0,
    );
  } finally {
    if (invalidLimit.exitCode === null && invalidLimit.signalCode === null) {
      const done = new Promise((resolve) =>
        invalidLimit.once("close", resolve),
      );
      invalidLimit.kill("SIGTERM");
      const force = setTimeout(() => invalidLimit.kill("SIGKILL"), 3000);
      await done;
      clearTimeout(force);
    }
  }

  const summaryBefore = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/overview/summary",
  );
  assert.equal(summaryBefore.status, 200);
  assert.equal(summaryBefore.json.readOnly, true);

  // 3. Populate isolated multi-tenant data containing sensitive secrets that
  // MUST NOT leak anywhere in platform overview responses.
  const secretPlanId = `plan-${marker}`;
  createdPlanIds.push(secretPlanId);
  await db.billingPlan.create({
    data: {
      id: secretPlanId,
      name: `Overview Plan ${marker}`,
      monthlyCredits: 250,
    },
  });

  const orgPage1 = await db.organization.create({
    data: {
      name: `OverviewPag-${marker}-1`,
      timezone: "UTC",
      createdAt: new Date("2026-12-01T10:01:00.000Z"),
    },
  });
  const orgPage2 = await db.organization.create({
    data: {
      name: `OverviewPag-${marker}-2`,
      timezone: "UTC",
      createdAt: new Date("2026-12-01T10:02:00.000Z"),
    },
  });
  const orgPage3 = await db.organization.create({
    data: {
      name: `OverviewPag-${marker}-3`,
      timezone: "Asia/Kolkata",
      createdAt: new Date("2026-12-01T10:03:00.000Z"),
    },
  });
  const orgErased = await db.organization.create({
    data: {
      name: ERASED_WORKSPACE_NAME,
      timezone: "UTC",
      createdAt: new Date("2026-12-01T10:04:00.000Z"),
    },
  });
  createdOrgIds.push(orgPage1.id, orgPage2.id, orgPage3.id, orgErased.id);

  await db.membership.createMany({
    data: [
      { userId: tenantOwner.id, organizationId: orgPage3.id, role: "OWNER" },
      { userId: tenantAdmin.id, organizationId: orgPage3.id, role: "EDITOR" },
    ],
  });
  await db.creditAccount.create({
    data: {
      organizationId: orgPage3.id,
      available: 88,
      reserved: 12,
      revision: 4,
    },
  });
  const secretStripeCust = `cus_secret_${marker}`;
  const secretStripeSub = `sub_secret_${marker}`;
  const subscription = await db.billingSubscription.create({
    data: {
      organizationId: orgPage3.id,
      planId: secretPlanId,
      provider: "stripe",
      externalCustomerId: secretStripeCust,
      externalSubscriptionId: secretStripeSub,
      status: "ACTIVE",
    },
  });
  const secretBrandHook = `secret-brand-strategy-${marker}`;
  await db.brandBrain.create({
    data: {
      organizationId: orgPage3.id,
      profile: { secret: secretBrandHook },
      creativeDna: { tone: `private-dna-${marker}` },
      revision: 1,
    },
  });
  const secretContentBody = `private-draft-body-${marker}`;
  const renderContent = await db.contentItem.create({
    data: {
      organizationId: orgPage3.id,
      title: `Draft ${marker}`,
      platform: "YOUTUBE",
      format: "SHORT",
      hook: `private-hook-${marker}`,
      createdAt: new Date("2018-01-03T23:59:59.999Z"),
      body: secretContentBody,
      createdBy: tenantOwner.id,
    },
  });
  const secretChannelId = `yt-chan-secret-${marker}`;
  const secretAccessCipher = `cipher-access-secret-${marker}`;
  const secretRefreshCipher = `cipher-refresh-secret-${marker}`;
  await db.socialConnection.create({
    data: {
      organizationId: orgPage3.id,
      provider: "YOUTUBE",
      externalAccountId: secretChannelId,
      accountLabel: `Secret Channel ${marker}`,
      scopes: ["upload"],
      accessTokenCiphertext: secretAccessCipher,
      refreshTokenCiphertext: secretRefreshCipher,
    },
  });
  const secretInviteEmail = `private-invite-${marker}@example.test`;
  const secretInviteHash = `invite-hash-secret-${marker}`;
  await db.invitation.create({
    data: {
      organizationId: orgPage3.id,
      email: secretInviteEmail,
      role: "CLIENT",
      tokenHash: secretInviteHash,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  const secretLegalNote = `confidential-legal-hold-detail-${marker}`;
  await db.auditLog.createMany({
    data: [
      {
        organizationId: orgPage3.id,
        actorId: tenantOwner.id,
        action: LEGAL_HOLD_ENABLED_ACTION,
        detail: { reason: secretLegalNote, caseReference: `CASE-${marker}` },
      },
      {
        organizationId: orgPage2.id,
        actorId: tenantOwner.id,
        action: LEGAL_HOLD_ENABLED_ACTION,
        createdAt: new Date("2026-12-01T10:05:00.000Z"),
        detail: { reason: "Initial hold" },
      },
      {
        organizationId: orgPage2.id,
        actorId: tenantOwner.id,
        action: LEGAL_HOLD_RELEASED_ACTION,
        createdAt: new Date("2026-12-01T10:06:00.000Z"),
        detail: { releaseReason: "Released" },
      },
      {
        organizationId: orgErased.id,
        actorId: tenantOwner.id,
        action: WORKSPACE_ERASED_ACTION,
        detail: { erasedBy: tenantOwner.id },
      },
    ],
  });

  // 4. Verify platform summary increments & strict no-secrets compliance.
  const summaryAfter = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/overview/summary",
  );
  assert.equal(summaryAfter.status, 200);
  assert.deepEqual(parsePlatformSummary(summaryAfter.json), summaryAfter.json);
  assert.equal(
    summaryAfter.json.totals.organizations -
      summaryBefore.json.totals.organizations,
    4,
  );
  assert.equal(
    summaryAfter.json.totals.erasedOrganizations -
      summaryBefore.json.totals.erasedOrganizations,
    1,
  );
  assert.equal(
    summaryAfter.json.totals.organizationsWithActiveLegalHold -
      summaryBefore.json.totals.organizationsWithActiveLegalHold,
    1,
  );
  assert.equal(
    summaryAfter.json.totals.credits.totalAvailable -
      summaryBefore.json.totals.credits.totalAvailable,
    88,
  );
  assert.equal(
    summaryAfter.json.totals.credits.totalReserved -
      summaryBefore.json.totals.credits.totalReserved,
    12,
  );
  assert.equal(
    summaryAfter.json.totals.subscriptions.active -
      summaryBefore.json.totals.subscriptions.active,
    1,
  );
  assert.deepEqual(findForbiddenPlatformFields(summaryAfter.json), []);

  // 5. Verify deterministic paginated organization listing & filtering.
  const orgPageOneRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/organizations?take=2&search=${encodeURIComponent(`OverviewPag-${marker}`)}`,
  );
  assert.equal(orgPageOneRes.status, 200);
  assert.equal(orgPageOneRes.cacheControl, "private, no-store");
  assert.equal(orgPageOneRes.json.totalCount, 3);
  assert.equal(orgPageOneRes.json.take, 2);
  assert.equal(orgPageOneRes.json.items.length, 2);
  assert.equal(
    parseDirectoryPage("organizations", orgPageOneRes.json).items[0].id,
    orgPage3.id,
  );
  assert.ok(orgPageOneRes.json.nextCursor);
  // Search is a literal substring. SQL pattern characters in names and
  // addresses should never broaden an operator's results.
  for (const [collection, term] of [
    ["organizations", `OverviewPag_${marker}`],
    ["organizations", `OverviewPag%${marker}`],
    ["users", `owner_${marker}`],
    ["users", `owner%${marker}`],
  ]) {
    const result = await httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      `/platform/overview/${collection}?search=${encodeURIComponent(term)}`,
    );
    assert.equal(result.status, 200);
    assert.equal(
      result.json.totalCount,
      0,
      "Expected literal search in " + collection,
    );
  }

  const orgPageTwoRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/organizations?take=2&search=${encodeURIComponent(`OverviewPag-${marker}`)}&cursor=${orgPageOneRes.json.nextCursor}`,
  );
  assert.equal(orgPageTwoRes.status, 200);
  assert.equal(orgPageTwoRes.json.totalCount, 3);
  assert.equal(orgPageTwoRes.json.items.length, 1);
  assert.equal(orgPageTwoRes.json.nextCursor, null);

  const pagedOrgIds = [
    ...orgPageOneRes.json.items.map((o: any) => o.id),
    ...orgPageTwoRes.json.items.map((o: any) => o.id),
  ];
  assert.deepEqual(pagedOrgIds, [orgPage3.id, orgPage2.id, orgPage1.id]);
  assert.equal(orgPageOneRes.json.items[0].activeLegalHold, true);
  assert.equal(orgPageOneRes.json.items[1].activeLegalHold, false);
  assert.equal(orgPageOneRes.json.items[0].credits.available, 88);
  assert.equal(orgPageOneRes.json.items[0].subscription.planId, secretPlanId);

  const erasedFilterRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/overview/organizations?take=100&erased=true",
  );
  assert.equal(erasedFilterRes.status, 200);
  assert.ok(
    erasedFilterRes.json.items.some(
      (o: any) => o.id === orgErased.id && o.erased === true,
    ),
  );

  const nonErasedFilterRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/organizations?erased=false&search=${encodeURIComponent(`OverviewPag-${marker}`)}`,
  );
  assert.equal(nonErasedFilterRes.status, 200);
  assert.equal(nonErasedFilterRes.json.totalCount, 3);

  // 6. Verify organization detail view across tenant boundaries.
  const orgDetailRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/organizations/${orgPage3.id}`,
  );
  assert.equal(orgDetailRes.status, 200);
  assert.equal(
    parseDirectoryDetail("organizations", orgPage3.id, orgDetailRes.json).data
      .id,
    orgPage3.id,
  );
  const detailOrg = orgDetailRes.json.organization;
  assert.equal(detailOrg.id, orgPage3.id);
  assert.equal(detailOrg.legalHold.active, true);
  assert.equal(detailOrg.pendingInvitationCount, 1);
  assert.equal(detailOrg.counts.members, 2);
  assert.equal(detailOrg.counts.contentItems, 1);
  assert.equal(detailOrg.counts.activeSocialConnections, 1);
  assert.equal(detailOrg.counts.locallyEligibleYoutubeConnections, 0);
  assert.equal(detailOrg.memberListTruncated, false);
  assert.deepEqual(
    detailOrg.members.map((m: any) => m.userId).sort(),
    [tenantAdmin.id, tenantOwner.id].sort(),
  );

  // 7. Verify user overview listing, filtering, pagination, and user detail.
  const usersPageOne = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/users?take=2&search=${encodeURIComponent(marker)}`,
  );
  assert.equal(usersPageOne.status, 200);
  assert.equal(parseDirectoryPage("users", usersPageOne.json).items.length, 2);
  assert.equal(usersPageOne.json.totalCount, 4);
  assert.equal(usersPageOne.json.items.length, 2);
  assert.ok(usersPageOne.json.nextCursor);

  const usersPageTwo = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/users?take=2&search=${encodeURIComponent(marker)}&cursor=${usersPageOne.json.nextCursor}`,
  );
  assert.equal(usersPageTwo.status, 200);
  assert.equal(usersPageTwo.json.items.length, 2);
  assert.equal(usersPageTwo.json.nextCursor, null);

  const allTestUsers = [...usersPageOne.json.items, ...usersPageTwo.json.items];
  const adminOverviewRow = allTestUsers.find(
    (u: any) => u.id === unverifiedAdmin.id,
  );
  assert.equal(adminOverviewRow.platformAdminConfigured, true);
  assert.equal(adminOverviewRow.platformAdminEligible, true);
  assert.equal(adminOverviewRow.verified, true);

  const verifiedUsersOnly = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/users?verified=true&search=${encodeURIComponent(marker)}`,
  );
  assert.equal(verifiedUsersOnly.status, 200);
  assert.equal(verifiedUsersOnly.json.totalCount, 4);

  const userDetailRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/users/${tenantOwner.id}`,
  );
  assert.equal(userDetailRes.status, 200);
  assert.equal(userDetailRes.cacheControl, "private, no-store");
  assert.equal(
    parseDirectoryDetail("users", tenantOwner.id, userDetailRes.json).data.id,
    tenantOwner.id,
  );
  assert.equal(userDetailRes.json.user.id, tenantOwner.id);
  assert.equal(userDetailRes.json.user.membershipCount, 2);
  assert.equal(userDetailRes.json.user.activeSessionCount, 1);
  assert.equal(userDetailRes.json.user.platformAdminConfigured, false);

  // 8. Verify structural and raw-text secret redaction across every response.
  const allResponses = [
    summaryAfter,
    orgPageOneRes,
    orgPageTwoRes,
    erasedFilterRes,
    orgDetailRes,
    usersPageOne,
    usersPageTwo,
    userDetailRes,
  ];
  for (const res of allResponses) {
    assert.deepEqual(findForbiddenPlatformFields(res.json), []);
    for (const forbiddenSecret of [
      passwordFixture,
      secretStripeCust,
      secretStripeSub,
      secretBrandHook,
      secretContentBody,
      secretChannelId,
      secretAccessCipher,
      secretRefreshCipher,
      secretInviteEmail,
      secretInviteHash,
      secretLegalNote,
      `private-dna-${marker}`,
      `private-hook-${marker}`,
      `Secret Channel ${marker}`,
      `CASE-${marker}`,
    ]) {
      assert.equal(
        res.raw.includes(forbiddenSecret),
        false,
        `Response leaked forbidden string "${forbiddenSecret}"`,
      );
    }
  }

  // 9. Negative parameter, UUID, 404, non-existent cursor, and read-only checks.
  for (const invalidRoute of [
    "/platform/overview/organizations?take=0",
    "/platform/overview/organizations?take=101",
    "/platform/overview/organizations?take=not-a-number",
    "/platform/overview/organizations?cursor=not-a-uuid",
    "/platform/overview/organizations?erased=maybe",
    "/platform/overview/organizations?unknownParam=1",
    "/platform/overview/users?take=0",
    "/platform/overview/users?take=101",
    "/platform/overview/users?verified=invalid",
    "/platform/overview/users?cursor=not-a-uuid",
    "/platform/overview/users?passwordHash=1",
    "/platform/overview/organizations/not-a-uuid",
    "/platform/overview/users/not-a-uuid",
  ]) {
    assert.equal(
      (await httpCall(apiRoot, unverifiedAdmin.cookie, invalidRoute)).status,
      400,
      `Expected 400 Bad Request for ${invalidRoute}`,
    );
  }

  const missingUuid = randomUUID();
  assert.equal(
    (
      await httpCall(
        apiRoot,
        unverifiedAdmin.cookie,
        `/platform/overview/organizations/${missingUuid}`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        unverifiedAdmin.cookie,
        `/platform/overview/users/${missingUuid}`,
      )
    ).status,
    404,
  );

  const missingCursorRes = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    `/platform/overview/organizations?cursor=${missingUuid}`,
  );
  assert.equal(missingCursorRes.status, 200);
  assert.deepEqual(missingCursorRes.json.items, []);
  assert.equal(missingCursorRes.json.nextCursor, null);

  for (const writeMethod of ["POST", "PATCH", "DELETE"]) {
    assert.equal(
      (
        await httpCall(
          apiRoot,
          unverifiedAdmin.cookie,
          "/platform/overview/organizations",
          writeMethod,
          { name: "Mutate Attempt" },
        )
      ).status,
      404,
      `Expected 404 read-only rejection for ${writeMethod}`,
    );
  }

  const billed = await seedPlatformInvoices(
    orgPage3.id,
    subscription.id,
    secretStripeCust,
  );
  const billingGet = (path: string) =>
    httpCall(apiRoot, unverifiedAdmin.cookie, "/platform/billing/" + path);
  const historyPath = "plan-history?organizationId=" + orgPage3.id;
  assert.deepEqual((await billingGet(historyPath)).json.items, []);
  const nextPlan = randomUUID();
  createdPlanIds.push(nextPlan);
  await db.billingPlan.create({
    data: { id: nextPlan, name: "Team", entitlements: {} },
  });
  const historyEvents = await seedPlanHistory(
    orgPage3.id,
    secretPlanId,
    nextPlan,
    secretStripeSub,
  );
  const historyFirst = await billingGet(historyPath + "&take=2");
  assert.equal(historyFirst.status, 200);
  assert.equal(historyFirst.cacheControl, "private, no-store");
  const at = "2025-03-01T00:00:00.000Z";
  const original = "Overview Plan " + marker;
  assert.deepEqual(historyFirst.json, {
    take: 2,
    organizationId: orgPage3.id,
    items: [
      { at, kind: "changed", previous: original, name: "Team" },
      { at, kind: "resumed", name: original },
    ],
    nextCursor: historyEvents[6].id,
  });
  const anchor = "&cursor=" + historyFirst.json.nextCursor;
  assert.deepEqual((await billingGet(historyPath + anchor)).json, {
    cursor: historyFirst.json.nextCursor,
    take: 20,
    organizationId: orgPage3.id,
    items: [
      { at, kind: "gap" },
      { at, kind: "changed", previous: original, name: "Team" },
      { at, kind: "initial", name: original },
    ],
    nextCursor: null,
  });
  for (const path of [
    "plan-history",
    "plan-history?organizationId=" + orgPage2.id + anchor,
    historyPath + "&cursor=" + historyEvents[1].id,
    historyPath + "&take=51",
  ])
    assert.equal((await billingGet(path)).status, 400);
  await db.billingEvent.deleteMany({
    where: { id: { in: historyEvents.map((row) => row.id) } },
  });

  const paymentFailurePath = "payment-failures?organizationId=" + orgPage3.id;
  assert.deepEqual((await billingGet(paymentFailurePath)).json.items, []);
  const failureEvents = await seedPaymentFailures(
    orgPage3.id,
    secretStripeCust,
  );

  const webhookPath = "webhook-failures?organizationId=" + orgPage3.id;
  const assigned = failureEvents[12];
  const unassigned = Array.from({ length: 2 }, () => ({
    ...assigned,
    id: randomUUID(),
    externalId: randomUUID(),
    organizationId: null,
    type: secretStripeCust,
    applied: false,
    receivedAt: new Date("2099-01-01T00:00:00Z"),
  }));
  await db.billingEvent.createMany({ data: unassigned });
  try {
    const path = "webhook-attempts?organizationId=" + orgPage3.id;
    assert.deepEqual((await billingGet(path)).json.items, []);
    const first = await db.billingAttempt.create({
      data: { eventId: assigned.id, outcome: "FAILED" },
    });
    const second = await db.billingAttempt.create({
      data: { eventId: assigned.id, outcome: "FAILED" },
    });
    const page = await billingGet(path + "&take=1");
    assert.deepEqual(page.json, {
      organizationId: orgPage3.id,
      items: [
        {
          id: second.id,
          eventId: assigned.id,
          kind: assigned.type,
          outcome: "FAILED",
          recordedAt: second.recordedAt.toISOString(),
        },
      ],
      nextCursor: second.id,
    });
    assert.equal(
      (await billingGet(path + "&cursor=" + second.id)).json.items[0].id,
      first.id,
    );
    const other = await db.billingAttempt.create({
      data: { eventId: failureEvents[0].id, outcome: "APPLIED" },
    });
    assert.equal(
      (await billingGet(path + "&outcome=APPLIED&cursor=" + second.id)).status,
      400,
    );
    const filteredPath = path + "&outcome=FAILED";
    assert.deepEqual((await billingGet(filteredPath + "&take=1")).json, {
      ...page.json,
      outcome: "FAILED",
    });
    assert.deepEqual(
      (await billingGet(filteredPath + "&cursor=" + second.id)).json.items.map(
        (a: { id: string }) => a.id,
      ),
      [first.id],
    );
    assert.deepEqual((await billingGet(path + "&outcome=IGNORED")).json, {
      organizationId: orgPage3.id,
      outcome: "IGNORED",
      items: [],
      nextCursor: null,
    });
    assert.equal(
      (await billingGet(filteredPath + "&cursor=" + other.id)).status,
      400,
    );
    assert.equal((await billingGet(path + "&outcome=INVALID")).status, 400);
    const timeline = path + "&eventId=" + assigned.id;
    assert.deepEqual((await billingGet(timeline + "&take=1")).json, {
      ...page.json,
      eventId: assigned.id,
    });
    const olderTimeline = await billingGet(timeline + "&cursor=" + second.id);
    assert.equal(olderTimeline.json.cursor, second.id);
    assert.equal(olderTimeline.json.eventId, assigned.id);
    const noAttempts = await billingGet(timeline + "&outcome=IGNORED");
    assert.equal(noAttempts.json.eventId, assigned.id);
    assert.deepEqual(noAttempts.json.items, []);
    assert.deepEqual(
      (await billingGet(timeline + "&cursor=" + second.id)).json.items.map(
        (row: { id: string }) => row.id,
      ),
      [first.id],
    );
    assert.deepEqual(
      (await billingGet("webhook-attempts?eventId=" + assigned.id)).json.items,
      [],
    );
    assert.deepEqual(
      (
        await billingGet(
          "webhook-attempts?organizationId=" +
            orgPage2.id +
            "&eventId=" +
            assigned.id,
        )
      ).json.items,
      [],
    );
    for (const invalid of [
      timeline + "&cursor=" + other.id,
      path + "&eventId=invalid",
      "webhook-attempts?cursor=" + second.id,
      "webhook-attempts?organizationId=" + orgPage2.id + "&cursor=" + second.id,
      path + "&payload=true",
    ])
      assert.equal((await billingGet(invalid)).status, 400);
    const response = await billingGet(webhookPath);
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, {
      organizationId: orgPage3.id,
      items: [
        {
          id: assigned.id,
          kind: "invoice.payment_failed",
          receivedAt: assigned.receivedAt.toISOString(),
        },
      ],
      nextCursor: null,
    });
    const sorted = unassigned
      .map((row) => row.id)
      .sort()
      .reverse();
    const unlinked = await billingGet("webhook-failures?take=1");
    assert.deepEqual(unlinked.json, {
      organizationId: null,
      items: [
        {
          id: sorted[0],
          kind: "other",
          receivedAt: unassigned[0].receivedAt.toISOString(),
        },
      ],
      nextCursor: sorted[0],
    });
    const nextFailures = await billingGet(
      "webhook-failures?take=1&cursor=" + sorted[0],
    );
    assert.equal(nextFailures.json.cursor, sorted[0]);
    assert.equal(nextFailures.json.items[0].id, sorted[1]);
    for (const invalid of [
      webhookPath + "&cursor=" + sorted[0],
      webhookPath + "&cursor=" + failureEvents[0].id,
      "webhook-failures?cursor=" + assigned.id,
      "webhook-failures?organizationId=" +
        orgPage2.id +
        "&cursor=" +
        assigned.id,
      webhookPath + "&take=51",
      "webhook-failures?payload=true",
    ])
      assert.equal((await billingGet(invalid)).status, 400);
    await db.billingEvent.update({
      where: { id: sorted[0] },
      data: { status: "PROCESSED" },
    });
    assert.equal(
      (await billingGet("webhook-failures?cursor=" + sorted[0])).status,
      400,
    );
  } finally {
    await db.billingAttempt.deleteMany({
      where: { eventId: { in: [assigned.id, failureEvents[0].id] } },
    });
    await db.billingEvent.deleteMany({
      where: { id: { in: unassigned.map((row) => row.id) } },
    });
  }
  const failureIds = failureEvents
    .slice(0, 11)
    .map((row) => row.id)
    .sort()
    .reverse();
  const expectedFailures = failureIds.map((id) => ({
    id,
    reportedAt: "2026-01-01T03:00:00.000Z",
    receivedAt: "2026-01-02T03:00:00.000Z",
  }));
  const firstFailures = await billingGet(paymentFailurePath + "&take=10");
  assert.deepEqual(firstFailures.json, {
    organizationId: orgPage3.id,
    items: expectedFailures.slice(0, 10),
    nextCursor: failureIds[9],
  });
  assert.deepEqual(
    (await billingGet(paymentFailurePath + "&cursor=" + failureIds[9])).json,
    {
      organizationId: orgPage3.id,
      cursor: failureIds[9],
      items: expectedFailures.slice(10),
      nextCursor: null,
    },
  );
  for (const invalid of [
    "payment-failures",
    "payment-failures?organizationId=" +
      orgPage2.id +
      "&cursor=" +
      failureIds[0],
    paymentFailurePath + "&take=51",
    paymentFailurePath + "&payload=true",
    ...failureEvents
      .slice(11)
      .map((row) => paymentFailurePath + "&cursor=" + row.id),
  ])
    assert.equal((await billingGet(invalid)).status, 400);
  await db.billingEvent.deleteMany({
    where: { id: { in: failureEvents.map((row) => row.id) } },
  });

  const invoiceTrace =
    "webhook-attempts?organizationId=" + orgPage3.id + "&invoiceId=";
  const source = billed[0];
  const linked = source.billingEventId;
  try {
    const failed = await db.billingAttempt.create({
      data: { eventId: linked, outcome: "FAILED" },
    });
    const applied = await db.billingAttempt.create({
      data: { eventId: linked, outcome: "APPLIED" },
    });
    const trace = await billingGet(invoiceTrace + source.id + "&take=1");
    assert.equal(trace.status, 200);
    assert.equal(trace.json.invoiceId, source.id);
    assert.equal(trace.json.nextCursor, applied.id);
    assert.deepEqual(
      trace.json.items.map((i: { eventId: string; outcome: string }) => [
        i.eventId,
        i.outcome,
      ]),
      [[linked, "APPLIED"]],
    );
    assert.doesNotMatch(
      trace.raw,
      /external|provider|Url|payload|customer|entitlements/i,
    );
    const older = await billingGet(
      invoiceTrace + source.id + "&cursor=" + applied.id,
    );
    assert.equal(older.json.cursor, applied.id);
    assert.equal(older.json.items[0].id, failed.id);
    assert.deepEqual(
      (await billingGet(invoiceTrace + billed[1].id)).json.items,
      [],
    );
    for (const invalid of [
      invoiceTrace + billed[1].id + "&cursor=" + applied.id,
      invoiceTrace + source.id + "&eventId=" + linked,
      invoiceTrace + randomUUID(),
      "webhook-attempts?invoiceId=" + source.id,
      "webhook-attempts?organizationId=" +
        orgPage1.id +
        "&invoiceId=" +
        source.id,
    ])
      assert.equal((await billingGet(invalid)).status, 400);
    for (const change of [
      { organizationId: orgPage1.id },
      { provider: "different" },
      { type: "credits.expired" },
    ]) {
      await db.billingEvent.update({ where: { id: linked }, data: change });
      assert.equal((await billingGet(invoiceTrace + source.id)).status, 400);
      await db.billingEvent.update({
        where: { id: linked },
        data: {
          organizationId: orgPage3.id,
          provider: source.provider,
          type: "invoice.paid",
        },
      });
    }
  } finally {
    await db.billingAttempt.deleteMany({ where: { eventId: linked } });
  }
  const subPath = "subscriptions?organizationId=" + orgPage3.id;
  const invoicePath = "invoices?organizationId=" + orgPage3.id;
  const subscriptions = await billingGet(subPath + "&status=ACTIVE");
  assert.equal(subscriptions.status, 200);
  assert.deepEqual(subscriptions.json.appliedFilters, {
    organizationId: orgPage3.id,
    status: "ACTIVE",
    take: 20,
  });
  assert.equal(subscriptions.cacheControl, "private, no-store");
  assert.equal(
    subscriptions.json.items[0].plan.name,
    "Overview Plan " + marker,
  );
  assert.equal(subscriptions.json.items[0].id, subscription.id);
  assert.deepEqual(
    (await billingGet(subPath + "&status=PAST_DUE")).json.items,
    [],
  );
  const paid =
    invoicePath +
    "&status=PAID&startDate=2025-02-03T00:00:00.000Z&endDate=2025-02-03T23:59:59.999Z";
  const first = await billingGet(paid);
  assert.equal(first.status, 200);
  assert.equal(first.cacheControl, "private, no-store");
  assert.equal(first.json.items.length, 20);
  const cursor = first.json.nextCursor;
  assert.equal(cursor, first.json.items.at(-1).id);
  const second = await billingGet(paid + "&cursor=" + cursor);
  assert.deepEqual(first.json.appliedFilters, {
    organizationId: orgPage3.id,
    take: 20,
    status: "PAID",
    startDate: "2025-02-03T00:00:00.000Z",
    endDate: "2025-02-03T23:59:59.999Z",
  });
  assert.deepEqual(second.json.appliedFilters, {
    ...first.json.appliedFilters,
    cursor,
  });
  assert.equal(second.json.nextCursor, null);
  const invoices = [...first.json.items, ...second.json.items];
  assert.deepEqual(
    invoices.map((row) => row.id),
    billed
      .slice(0, 21)
      .map((row) => row.id)
      .sort()
      .reverse(),
  );
  assert.ok(
    invoices.every(
      (row) =>
        row.currency === "USD" &&
        row.paymentLinksMatched === true &&
        !(
          "billingEvent" in row ||
          "subscription" in row ||
          "provider" in row ||
          "subscriptionId" in row
        ) &&
        row.status === "PAID" &&
        row.organizationId === orgPage3.id,
    ),
  );
  assert.equal(invoices.find((row) => row.id === billed[0].id).amountPaid, 0);
  const other = await billingGet(invoicePath + "&status=OTHER");
  assert.deepEqual(
    other.json.items.map((row: { status: string }) => row.status),
    ["OTHER"],
  );
  assert.equal(other.json.items[0].amountPaid, null);
  for (const response of [subscriptions, first, second, other]) {
    assert.deepEqual(billingPage.parse(response.json), response.json);
    assert.doesNotMatch(
      response.raw,
      /external|provider|Url|payload|billingEvent|lastEvent|customer|entitlements/i,
    );
    assert.ok(
      !response.raw.includes(secretStripeCust) &&
        !response.raw.includes(secretStripeSub),
    );
  }
  for (const invalid of [
    "subscriptions?cursor=" + cursor,
    "invoices?organizationId=" + orgPage1.id + "&cursor=" + cursor,
    "invoices?status=OTHER&cursor=" + cursor,
    "invoices?endDate=2025-02-03T23:59:59.998Z&cursor=" + cursor,
    "invoices?status=ACTIVE",
    "subscriptions?status=PAID",
    "invoices?take=51",
    "invoices?take=0",
    "invoices?status=PAID&status=OPEN",
    "subscriptions?externalCustomerId=x",
    "invoices?organizationId=invalid",
  ])
    assert.equal((await billingGet(invalid)).status, 400, invalid);
  for (const path of ["subscriptions", "invoices"]) {
    for (const method of ["POST", "PATCH", "DELETE"])
      assert.equal(
        (
          await httpCall(
            apiRoot,
            unverifiedAdmin.cookie,
            "/platform/billing/" + path,
            method,
            {},
          )
        ).status,
        404,
      );
  }
  assert.equal(
    await db.billingInvoice.count({ where: { organizationId: orgPage3.id } }),
    22,
  );

  await db.organization.update({
    where: { id: orgPage1.id },
    data: { createdAt: new Date("2018-01-01T00:00:00Z") },
  });
  await db.organization.update({
    where: { id: orgPage2.id },
    data: { createdAt: new Date("2018-01-04T00:00:00Z") },
  });
  await db.user.update({
    where: { id: tenantOwner.id },
    data: { createdAt: new Date("2018-01-01T23:59:59Z") },
  });
  const history = await seedCancellationHistory(orgPage1.id);
  const extra = [
    history.event(0, "2001-01-01T00:00:00", "ACTIVE", false, orgPage2.id),
    history.event(7, "2001-02-02T00:00:00", "deleted", false, orgPage3.id),
  ];
  await db.billingEvent.createMany({ data: extra });
  const cancellations = (query: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/cancellation-activity?" + query,
    );
  const feb = "start=2001-02-01&end=2001-02-03";
  const prices = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/overview/opening-prices?" + feb,
  );
  assert.equal(prices.status, 200);
  assert.equal(prices.cacheControl, "private, no-store");
  assert.deepEqual(prices.json, {
    readOnly: true,
    range: { start: "2001-02-01", end: "2001-02-03" },
    items: [
      {
        currency: "USD",
        workspaces: 1,
        canceled: 1,
        openingMinor: 2500,
        canceledMinor: 2500,
        pastDue: 0,
        unpaid: 0,
        paused: 0,
        trialing: 0,
        otherOpeningMinor: 0,
        movement: {
          retained: 0,
          increases: 0,
          decreases: 0,
          unchanged: 0,
          upgrades: 0,
          downgrades: 0,
          sameTier: 0,
          missingPrices: 0,
          changedCurrency: 0,
          comparableOpeningMinor: null,
          comparableClosingMinor: null,
          increaseMinor: 0,
          decreaseMinor: 0,
        },
      },
      {
        currency: null,
        workspaces: 1,
        canceled: 0,
        openingMinor: null,
        canceledMinor: null,
        pastDue: 0,
        unpaid: 0,
        paused: 0,
        trialing: 0,
        otherOpeningMinor: null,
        movement: {
          retained: 1,
          increases: 0,
          decreases: 0,
          unchanged: 0,
          upgrades: 0,
          downgrades: 0,
          sameTier: 0,
          missingPrices: 1,
          changedCurrency: 0,
          comparableOpeningMinor: null,
          comparableClosingMinor: null,
          increaseMinor: 0,
          decreaseMinor: 0,
        },
      },
    ],
  });
  const report = await cancellations(feb);
  assert.equal(report.status, 200);
  assert.equal(report.cacheControl, "private, no-store");
  assert.deepEqual(report.json, {
    readOnly: true,
    activeAtStart: 2,
    activeAtEnd: 1,
    unknownAtEnd: 0,
    canceledAtEnd: 1,
    unclassified: 1,
    days: [
      { day: "2001-02-01", scheduled: 2, withdrawn: 1, ended: 0 },
      { day: "2001-02-02", scheduled: 0, withdrawn: 0, ended: 0 },
      { day: "2001-02-03", scheduled: 0, withdrawn: 0, ended: 1 },
    ],
  });
  assert.equal(
    (await cancellations("start=2001-02-01&end=2001-02-04")).json.canceledAtEnd,
    0,
  );
  const movement = async (day: string, start = "01") => {
    const result = await httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/opening-prices?start=2001-02-" +
        start +
        "&end=2001-02-" +
        day,
    );
    assert.equal(result.status, 200);
    return result.json.items.find(
      (r: { currency: string | null }) => r.currency === "USD",
    ).movement;
  };
  const unchanged = {
    retained: 1,
    increases: 0,
    decreases: 0,
    unchanged: 0,
    upgrades: 0,
    downgrades: 0,
    sameTier: 0,
    missingPrices: 0,
    changedCurrency: 0,
    comparableOpeningMinor: null,
    comparableClosingMinor: null,
    increaseMinor: 0,
    decreaseMinor: 0,
  };
  assert.deepEqual(await movement("04"), {
    ...unchanged,
    upgrades: 1,
    increases: 1,
    increaseMinor: 500,
    comparableOpeningMinor: 2500,
    comparableClosingMinor: 3000,
  });
  for (const [idx, minor, currency] of [
    [10, 0, "USD"],
    [11, 1200, "EUR"],
    [12, 2500, "USD"],
    [13, 2000, "bad"],
  ] as const) {
    const change = history.event(idx, "2001-02-" + idx + "T00:00:00", "ACTIVE");
    change.provider = "stripe";
    Object.assign(change.payload.data, {
      planId: idx === 10 ? "starter" : "growth",
      ...(idx === 11 ? { externalSubscriptionId: "replacement" } : {}),
      monthlyPrice: { currency, minor },
    });
    await db.billingEvent.create({ data: change });
    extra.push(change);
  }
  assert.deepEqual(await movement("10"), {
    ...unchanged,
    sameTier: 1,
    decreases: 1,
    decreaseMinor: 2500,
    comparableOpeningMinor: 2500,
    comparableClosingMinor: 0,
  });
  assert.deepEqual(await movement("11"), { ...unchanged, changedCurrency: 1 });
  assert.deepEqual(await movement("12"), {
    ...unchanged,
    upgrades: 1,
    unchanged: 1,
    comparableOpeningMinor: 2500,
    comparableClosingMinor: 2500,
  });
  assert.deepEqual(await movement("12", "11"), {
    ...unchanged,
    upgrades: 1,
    increases: 1,
    increaseMinor: 2500,
    comparableOpeningMinor: 0,
    comparableClosingMinor: 2500,
  });
  assert.deepEqual(await movement("10", "05"), {
    ...unchanged,
    downgrades: 1,
    decreases: 1,
    decreaseMinor: 3000,
    comparableOpeningMinor: 3000,
    comparableClosingMinor: 0,
  });
  assert.deepEqual(await movement("13"), {
    ...unchanged,
    upgrades: 1,
    missingPrices: 1,
  });
  const activePricesAt = async (day: string) => {
    const res = await httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/active-prices?end=2001-02-" + day,
    );
    assert.equal(res.status, 200);
    assert.equal(res.cacheControl, "private, no-store");
    assert.doesNotMatch(
      JSON.stringify(res.json),
      /organizationId|externalId|payload|subscriptionId/i,
    );
    return res.json;
  };
  assert.deepEqual(await activePricesAt("03"), {
    readOnly: true,
    end: "2001-02-03",
    active: 1,
    unpriced: 1,
    items: [],
  });
  assert.deepEqual((await activePricesAt("04")).items, [
    { currency: "USD", workspaces: 1, monthlyMinor: 3000 },
  ]);
  assert.deepEqual((await activePricesAt("10")).items, [
    { currency: "USD", workspaces: 1, monthlyMinor: 0 },
  ]);
  assert.deepEqual((await activePricesAt("11")).items, [
    { currency: "EUR", workspaces: 1, monthlyMinor: 1200 },
  ]);
  assert.deepEqual(await activePricesAt("13"), {
    readOnly: true,
    end: "2001-02-13",
    active: 2,
    unpriced: 2,
    items: [],
  });
  const priceSeries = await httpCall(
    apiRoot,
    unverifiedAdmin.cookie,
    "/platform/overview/price-history?end=2001-02-11",
  );
  assert.equal(priceSeries.status, 200);
  assert.equal(priceSeries.cacheControl, "private, no-store");
  assert.equal(priceSeries.json.months.length, 12);
  assert.deepEqual(priceSeries.json.months.at(-1), await activePricesAt("11"));
  assert.deepEqual(priceSeries.json.months.at(-2), {
    readOnly: true,
    end: "2001-01-31",
    active: 2,
    unpriced: 1,
    items: [{ currency: "USD", workspaces: 1, monthlyMinor: 2500 }],
  });
  assert.deepEqual(priceSeries.json.months.at(-3), {
    readOnly: true,
    end: "2000-12-31",
    active: 0,
    unpriced: 0,
    items: [],
  });
  const endings = [
    history.event(8, "2001-02-05T00:00:00", "PAST_DUE", false, orgPage2.id),
    history.event(9, "2001-02-06T00:00:00", "INVALID", false, orgPage2.id),
  ];
  await db.billingEvent.createMany({ data: endings });
  extra.push(...endings);
  const pricesAt = async (day: string) => {
    const res = await httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/opening-prices?start=2001-02-01&end=2001-02-" + day,
    );
    assert.equal(res.status, 200);
    return res.json.items;
  };
  const unknownPrice = (await pricesAt("05")).find(
    (r: { currency: string | null }) => r.currency === null,
  );
  assert.equal(unknownPrice.pastDue, 1);
  assert.equal(unknownPrice.otherOpeningMinor, null);
  assert.equal((await pricesAt("06")).length, 1);
  for (const [idx, state, field] of [
    [14, "PAST_DUE", "pastDue"],
    [15, "UNPAID", "unpaid"],
    [16, "PAUSED", "paused"],
    [17, "TRIALING", "trialing"],
  ] as const) {
    const change = history.event(idx, "2001-02-" + idx + "T00:00:00", state);
    await db.billingEvent.create({ data: change });
    extra.push(change);
    const [row] = await pricesAt(String(idx));
    assert.equal(row[field], 1);
    assert.equal(row.otherOpeningMinor, 2500);
    assert.equal(row.canceled, 0);
    assert.equal(row.movement.retained, 0);
  }
  const late = (await cancellations("start=2001-02-01&end=2001-02-05")).json;
  assert.equal(late.activeAtStart, 2);
  assert.equal(late.activeAtEnd, 1);
  assert.equal(late.unknownAtEnd, 0);
  const unclear = (await cancellations("start=2001-02-01&end=2001-02-06")).json;
  assert.equal(unclear.activeAtStart, 1);
  assert.equal(unclear.activeAtEnd, 1);
  assert.equal(unclear.unknownAtEnd, 1);
  assert.equal(unclear.unclassified, 2);
  for (const query of [
    feb + "&provider=fixture",
    feb + "&start=2001-01-01",
    "start=2001-01-01&end=2001-04-01",
  ])
    assert.equal((await cancellations(query)).status, 400);
  await history.cleanup();
  await db.billingEvent.deleteMany({
    where: { id: { in: extra.map((e) => e.id) } },
  });
  const paymentRead = (query: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/payment-activity?" + query,
    );
  const dates = "start=2015-01-01&end=2015-01-03";
  for (const invalid of [
    dates,
    dates + "&currency=usd",
    dates + "&currency=USD&extra=1",
    dates + "&currency=USD&currency=EUR",
    "start=2015-01-01&end=2015-04-01&currency=USD",
  ]) {
    assert.equal((await paymentRead(invalid)).status, 400, invalid);
  }
  const amounts = [
    { amountPaid: 0 },
    { amountPaid: 2100000000 },
    { amountPaid: 2100000000 },
    { currency: "eur" },
    { amountPaid: null },
    { currency: null },
    { currency: "???" },
    { status: "OPEN" },
    { currency: "US" },
  ];
  for (const [i, data] of amounts.entries()) {
    await db.billingInvoice.update({
      where: { id: billed[i].id },
      data: {
        createdAt: new Date(
          i === 0 ? "2015-01-01T00:00:00Z" : "2015-01-03T23:59:59.999Z",
        ),
        ...data,
      },
    });
  }
  const currenciesRead = (params: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/payment-currencies?" + params,
    );
  assert.equal((await currenciesRead(dates + "&currency=USD")).status, 400);
  const breakdown = await currenciesRead(dates);
  assert.equal(breakdown.status, 200);
  assert.equal(breakdown.cacheControl, "private, no-store");
  assert.deepEqual(breakdown.json, {
    readOnly: true,
    range: { start: "2015-01-01", end: "2015-01-03" },
    items: [
      { currency: "EUR", invoices: 1, amount: 300 },
      { currency: "USD", invoices: 3, amount: 4200000000 },
    ],
  });
  assert.deepEqual(
    (await currenciesRead("start=2015-01-02&end=2015-01-02")).json.items,
    [],
  );
  const monthly = (query: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/monthly-payments?" + query,
    );
  for (const invalid of [
    "end=2015-02-29&currency=USD",
    "end=2015-01-03&currency=usd",
    dates + "&currency=USD",
    "end=2015-01-03&currency=USD&currency=EUR",
  ])
    assert.equal((await monthly(invalid)).status, 400);
  const monthlyHistory = await monthly("end=2015-01-03&currency=USD");
  assert.equal(monthlyHistory.status, 200);
  assert.equal(monthlyHistory.cacheControl, "private, no-store");
  assert.equal(monthlyHistory.json.months.length, 12);
  assert.deepEqual(monthlyHistory.json.months[0], {
    day: "2014-02-01",
    invoices: 0,
    amount: 0,
    incomplete: 0,
    other: 0,
  });
  assert.deepEqual(monthlyHistory.json.months[11], {
    day: "2015-01-01",
    invoices: 3,
    amount: 4200000000,
    incomplete: 4,
    other: 1,
  });
  assert.equal(
    (await monthly("end=2015-01-02&currency=USD")).json.months[11].amount,
    0,
  );
  const payments = await paymentRead(dates + "&currency=USD");
  assert.equal(payments.status, 200);
  assert.equal(payments.cacheControl, "private, no-store");
  assert.deepEqual(payments.json, {
    readOnly: true,
    currency: "USD",
    days: [
      { day: "2015-01-01", invoices: 1, amount: 0, other: 0, incomplete: 0 },
      { day: "2015-01-02", invoices: 0, amount: 0, other: 0, incomplete: 0 },
      {
        day: "2015-01-03",
        invoices: 2,
        amount: 4200000000,
        other: 1,
        incomplete: 4,
      },
    ],
  });
  assert.equal(
    (await paymentRead(dates + "&currency=EUR")).json.days[2].amount,
    300,
  );
  // Changing currency must never reclassify a missing amount as a
  // complete invoice. Known zero amounts still count in other currencies.
  for (const currency of ["EUR", "JPY"]) {
    const result = await paymentRead(dates + "&currency=" + currency);
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.days[0], {
      day: "2015-01-01",
      invoices: 0,
      amount: 0,
      other: 1,
      incomplete: 0,
    });
    assert.deepEqual(result.json.days[2], {
      day: "2015-01-03",
      invoices: currency === "EUR" ? 1 : 0,
      amount: currency === "EUR" ? 300 : 0,
      other: currency === "EUR" ? 2 : 3,
      incomplete: 4,
    });
  }
  // A paid status alone cannot establish an applied payment in this workspace.
  const eventWhere = { id: billed[1].billingEventId };
  const originalEvent = await db.billingEvent.findUniqueOrThrow({
    where: eventWhere,
    select: {
      organizationId: true,
      provider: true,
      type: true,
      status: true,
      applied: true,
    },
  });
  for (const change of [
    { organizationId: orgPage1.id },
    { organizationId: null },
    { provider: "different" },
    { type: "invoice.payment_failed" },
    { status: "FAILED" },
    { applied: false },
  ]) {
    try {
      await db.billingEvent.update({ where: eventWhere, data: change });
      const dailyRead = await paymentRead(dates + "&currency=USD");
      assert.deepEqual(dailyRead.json.days[2], {
        day: "2015-01-03",
        invoices: 1,
        amount: 2100000000,
        other: 1,
        incomplete: 5,
      });
      const historyRead = await monthly("end=2015-01-03&currency=USD");
      assert.deepEqual(historyRead.json.months[11], {
        day: "2015-01-01",
        invoices: 2,
        amount: 2100000000,
        other: 1,
        incomplete: 5,
      });
      assert.deepEqual((await currenciesRead(dates)).json.items, [
        { currency: "EUR", invoices: 1, amount: 300 },
        { currency: "USD", invoices: 2, amount: 2100000000 },
      ]);
    } finally {
      await db.billingEvent.update({ where: eventWhere, data: originalEvent });
    }
  }
  const foreignSubscription = await db.billingSubscription.create({
    data: {
      organizationId: orgPage1.id,
      planId: secretPlanId,
      provider: "fixture",
      status: "ACTIVE",
    },
  });
  const invoiceWhere = { id: billed[1].id };
  try {
    await db.billingInvoice.update({
      where: invoiceWhere,
      data: { subscriptionId: foreignSubscription.id },
    });
    const invalidLink = await paymentRead(dates + "&currency=USD");
    assert.deepEqual(invalidLink.json.days[2], {
      day: "2015-01-03",
      invoices: 1,
      amount: 2100000000,
      other: 1,
      incomplete: 5,
    });
    const invoiceList = await billingGet(
      invoicePath +
        "&startDate=2015-01-03T00:00:00.000Z&endDate=2015-01-03T23:59:59.999Z",
    );
    const invalidInvoice = invoiceList.json.items.find(
      (row: { id: string }) => row.id === invoiceWhere.id,
    );
    assert.equal(invalidInvoice.paymentLinksMatched, false);
    assert.equal(invalidInvoice.amountPaid, null);
    assert.equal(
      JSON.stringify(invoiceList.json).includes(foreignSubscription.id),
      false,
    );
    assert.equal(
      (await billingGet(invoiceTrace + invoiceWhere.id)).status,
      400,
    );
    await db.billingInvoice.update({
      where: invoiceWhere,
      data: { subscriptionId: null },
    });
    assert.deepEqual(
      (await paymentRead(dates + "&currency=USD")).json,
      payments.json,
    );
    assert.equal(
      (await billingGet(invoiceTrace + invoiceWhere.id)).status,
      200,
    );
  } finally {
    await db.billingInvoice.update({
      where: invoiceWhere,
      data: { subscriptionId: subscription.id },
    });
    await db.billingSubscription.delete({
      where: { id: foreignSubscription.id },
    });
  }
  const activityRead = (params: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/activity?" + params,
    );
  const daily = await activityRead("start=2018-01-01&end=2018-01-03");
  assert.equal(daily.status, 200);
  assert.deepEqual(daily.json, {
    readOnly: true,
    days: [
      { day: "2018-01-01", users: 1, organizations: 1, content: 0 },
      { day: "2018-01-02", users: 0, organizations: 0, content: 0 },
      { day: "2018-01-03", users: 0, organizations: 0, content: 1 },
    ],
  });
  for (const invalid of [
    "start=2018-01-01",
    "start=2018-02-29&end=2018-03-01",
    "start=2018-01-02&end=2018-01-01",
    "start=2018-01-01&end=2018-04-01",
    "start=2018-01-01&end=2018-01-01&extra=1",
    "start=2099-01-01&end=2099-01-01",
  ])
    assert.equal((await activityRead(invalid)).status, 400, invalid);

  const renderRead = (query: string) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/render-activity?" + query,
    );
  const undated = await db.renderJob.count({
    where: {
      status: { in: ["SUCCEEDED", "FAILED", "CANCELED"] },
      completedAt: null,
    },
  });
  // The live fixture dispatcher discovers every QUEUED render. Reserve this
  // report-only ID in BullMQ before inserting it, without pausing other jobs.
  const queuedId = randomUUID();
  const connection = new Redis(process.env.REDIS_URL!, {
    maxRetriesPerRequest: null,
  });
  const queue = new Queue("marketing-render", {
    connection: connection as any,
  });
  t.after(async () => {
    try {
      await db.renderJob.deleteMany({
        where: { id: queuedId, organizationId: orgPage3.id },
      });
      await queue.remove(queuedId);
    } finally {
      try {
        await queue.close();
      } finally {
        await connection.quit();
      }
    }
  });
  await queue.add(
    "render",
    { id: queuedId },
    { jobId: queuedId, delay: 60 * 60 * 1000 },
  );
  const failedId = randomUUID();
  const baseRender = {
    organizationId: orgPage3.id,
    contentId: renderContent.id,
    actorId: tenantOwner.id,
    contentRevision: 1,
    snapshot: {},
    options: {},
    totalScenes: 1,
    createdAt: new Date("2017-12-30T12:00Z"),
    requestHash: "fixture",
  };
  const job = (
    status: "FAILED" | "SUCCEEDED" | "CANCELED" | "QUEUED" | "RUNNING",
    at: string | null,
  ) => ({
    ...baseRender,
    status,
    requestKey: randomUUID(),
    completedAt: at ? new Date(at) : null,
  });
  await db.renderJob.createMany({
    data: [
      { ...job("FAILED", "2018-01-01T00:00Z"), id: failedId },
      {
        ...job("SUCCEEDED", "2018-01-03T23:59:59.999Z"),
        requestHash: createHash("sha256")
          .update("retry:" + failedId)
          .digest("hex"),
      },
      job("CANCELED", "2018-01-01T23:59Z"),
      job("FAILED", null),
      job("CANCELED", "2018-01-04T00:00Z"),
      { ...job("QUEUED", null), id: queuedId },
      job("RUNNING", "2018-01-02T01:00Z"),
    ],
  });
  const outcomes = await renderRead("start=2018-01-01&end=2018-01-03");
  assert.equal(outcomes.status, 200);
  assert.equal(outcomes.cacheControl, "private, no-store");
  assert.deepEqual(outcomes.json, {
    readOnly: true,
    undatedAllTime: undated + 1,
    days: [
      { day: "2018-01-01", succeeded: 0, failed: 1, canceled: 1 },
      { day: "2018-01-02", succeeded: 0, failed: 0, canceled: 0 },
      { day: "2018-01-03", succeeded: 1, failed: 0, canceled: 0 },
    ],
  });
  assert.equal(
    (await renderRead("start=2018-01-01&end=2018-04-01")).status,
    400,
  );

  const storage = (suffix = "") =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/storage" + suffix,
    );
  assert.equal((await storage("?organizationId=" + orgPage1.id)).status, 400);
  const beforeStorage = await storage();
  assert.equal(beforeStorage.status, 200);
  assert.equal(beforeStorage.cacheControl, "private, no-store");
  const privateName = "private-" + randomUUID();
  await db.asset.createMany({
    data: [orgPage1.id, orgPage2.id, orgPage3.id].map((organizationId, i) => ({
      organizationId,
      createdBy: tenantOwner.id,
      name: privateName,
      kind: "IMAGE" as const,
      mimeType: "image/png",
      sha256: randomUUID(),
      objectKey: privateName + i,
      createdAt: new Date(
        i === 2 ? "2008-03-01T00:00:00Z" : "2008-02-29T23:59:59.999Z",
      ),
      bytes: i === 2 ? 45 : 2100000000,
      archivedAt: i === 2 ? new Date() : null,
    })),
  });
  await db.renderSegment.create({
    data: {
      organizationId: orgPage1.id,
      cacheKey: privateName,
      objectKey: privateName,
      bytes: 53,
    },
  });
  await db.renderJob.createMany({
    data: [
      {
        ...job("SUCCEEDED", null),
        outputKey: privateName,
        outputBytes: 12,
        thumbnailKey: privateName + "thumb",
        captionsKey: privateName + "srt",
      },
      { ...job("FAILED", null), outputKey: privateName + "missing" },
      { ...job("FAILED", null), outputBytes: 900 },
    ],
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgPage2.id,
      actorId: tenantOwner.id,
      requestKey: randomUUID(),
      requestHash: privateName,
      nextAttemptAt: new Date("2100-01-01T00:00:00Z"),
      request: {},
      configuration: {},
      outputKey: privateName,
      quotedCostUsd: 0,
      quotedCredits: 1,
    },
  });
  const historyReport = await storage("-months?end=2008-03-01");
  assert.equal(historyReport.status, 200);
  assert.equal(historyReport.cacheControl, "private, no-store");
  assert.equal(historyReport.json.months.length, 12);
  assert.deepEqual(historyReport.json.months.slice(-2), [
    {
      month: "2008-02-01",
      references: 2,
      archived: 0,
      unknown: 0,
      bytes: "4200000000",
    },
    {
      month: "2008-03-01",
      references: 1,
      archived: 1,
      unknown: 0,
      bytes: "45",
    },
  ]);
  assert.equal(
    (await storage("-months?end=2008-02-28")).json.months.at(-1).references,
    0,
  );
  assert.ok(!historyReport.raw.includes(privateName));
  assert.equal((await storage("-months?end=2008-02-30")).status, 400);
  assert.equal(
    (await storage("-months?end=2008-02-29&organizationId=" + orgPage1.id))
      .status,
    400,
  );
  const afterStorage = await storage();
  assert.equal(afterStorage.status, 200);
  const expected = structuredClone(beforeStorage.json.groups);
  for (const [kind, references, unknown, bytes] of [
    ["assets", 2, 0, 4200000000],
    ["archived", 1, 0, 45],
    ["renders", 2, 1, 12],
    ["thumbnails", 1, 1, 0],
    ["captions", 1, 1, 0],
    ["cache", 1, 0, 53],
    ["staged", 1, 1, 0],
  ] as const) {
    expected[kind].references += references;
    expected[kind].unknown += unknown;
    expected[kind].bytes = String(BigInt(expected[kind].bytes) + BigInt(bytes));
  }
  assert.deepEqual(afterStorage.json, { readOnly: true, groups: expected });
  assert.ok(!afterStorage.raw.includes(privateName));
  assert.doesNotMatch(
    afterStorage.raw,
    /organizationId|objectKey|outputKey|requestHash|actorId/,
  );
  const providerFixture = await seedProviderActivity(
    orgPage1.id,
    orgPage2.id,
    tenantOwner.id,
  );
  const providers = (query = "start=2011-02-01&end=2011-02-03") =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/provider-activity?" + query,
    );
  const activity = await providers();
  assert.equal(activity.status, 200);
  assert.equal(activity.cacheControl, "private, no-store");
  assert.ok(!activity.raw.includes(providerFixture.secret));
  const emptyGroup = {
    total: 1,
    succeeded: 0,
    failed: 0,
    canceled: 0,
    inProgress: 0,
    unknown: 0,
    unpriced: 0,
    costUsd: null,
  };
  assert.deepEqual(activity.json, {
    readOnly: true,
    range: { start: "2011-02-01", end: "2011-02-03" },
    groups: [
      { ...emptyGroup, provider: "fallback", succeeded: 1, costUsd: 0 },
      {
        ...emptyGroup,
        provider: "openai",
        total: 5,
        succeeded: 1,
        failed: 1,
        unknown: 1,
        canceled: 1,
        inProgress: 1,
        unpriced: 1,
      },
      { ...emptyGroup, provider: "otherMedia", inProgress: 1, unpriced: 1 },
      { ...emptyGroup, provider: "otherText", succeeded: 1, costUsd: 0.000001 },
      {
        ...emptyGroup,
        provider: "primary",
        total: 2,
        failed: 1,
        unknown: 1,
        unpriced: 1,
      },
    ],
  });
  await db.mediaGeneration.update({
    where: { id: providerFixture.missingId },
    data: { actualCostUsd: 0 },
  });
  assert.equal((await providers()).json.groups[1].costUsd, 0.3);
  assert.deepEqual(
    (await providers("start=2011-02-02&end=2011-02-02")).json.groups,
    [],
  );
  for (const invalid of [
    "start=2011-02-01&end=2011-02-03&provider=primary",
    "start=2011-01-01&end=2011-04-01",
    "start=2011-02-01",
  ])
    assert.equal((await providers(invalid)).status, 400);
  const publishing = await seedPublishingActivity(orgPage3.id, tenantOwner.id);
  try {
    const readPublishing = (query = "start=2016-01-01&end=2016-01-03") =>
      httpCall(
        apiRoot,
        unverifiedAdmin.cookie,
        "/platform/overview/publishing-activity?" + query,
      );
    const results = await readPublishing();
    assert.equal(results.status, 200);
    assert.equal(results.cacheControl, "private, no-store");
    const days = [
      {
        day: "2016-01-01",
        confirmed: 1,
        rejected: 1,
        blocked: 0,
        reserved: 0,
        submitting: 1,
        unknown: 0,
      },
      {
        day: "2016-01-02",
        confirmed: 0,
        rejected: 0,
        blocked: 0,
        reserved: 0,
        submitting: 0,
        unknown: 0,
      },
      {
        day: "2016-01-03",
        confirmed: 0,
        rejected: 0,
        blocked: 1,
        reserved: 1,
        submitting: 0,
        unknown: 1,
      },
    ];
    assert.deepEqual(results.json, { readOnly: true, days });
    await db.publicationAttempt.update({
      where: { id: publishing.unknownId },
      data: { status: "CONFIRMED", completedAt: new Date("2016-01-09T00:00Z") },
    });
    assert.deepEqual((await readPublishing()).json, {
      readOnly: true,
      days: [days[0], days[1], { ...days[2], confirmed: 1, unknown: 0 }],
    });
    for (const query of [
      "start=2016-01-01&end=2016-04-01",
      "start=2016-01-01&end=2016-01-03&organizationId=" + orgPage3.id,
    ])
      assert.equal((await readPublishing(query)).status, 400);
  } finally {
    await publishing.cleanup();
  }

  const published = await seedPublishedActivity(
    orgPage3.id,
    orgPage2.id,
    tenantOwner.id,
  );
  try {
    const readPublished = (query = "start=2016-02-01&end=2016-02-03") =>
      httpCall(
        apiRoot,
        unverifiedAdmin.cookie,
        "/platform/overview/published-activity?" + query,
      );
    const result = await readPublished();
    assert.equal(result.status, 200);
    assert.equal(result.cacheControl, "private, no-store");
    const zero = { items: 0, revisions: 0, confirmations: 0 };
    assert.deepEqual(result.json, {
      readOnly: true,
      days: [
        { day: "2016-02-01", items: 1, revisions: 1, confirmations: 2 },
        { day: "2016-02-02", ...zero },
        { day: "2016-02-03", items: 2, revisions: 3, confirmations: 3 },
      ],
      totals: { items: 2, revisions: 3, confirmations: 5 },
    });
    assert.deepEqual(
      (await readPublished("start=2016-02-02&end=2016-02-02")).json.totals,
      zero,
    );
    for (const query of [
      "start=2016-02-01&end=2016-02-03&organizationId=" + orgPage2.id,
      "start=2016-01-01&end=2016-04-01",
    ])
      assert.equal((await readPublished(query)).status, 400);
  } finally {
    await published.cleanup();
  }
  const startTime = new Date("2009-01-01T00:00:00Z"),
    lastTime = new Date("2009-01-03T23:59:59.999Z"),
    afterTime = new Date("2009-01-04T00:00:00Z");
  const statsRead = (
    metric: string,
    query = "start=2009-01-01&end=2009-01-03",
  ) =>
    httpCall(
      apiRoot,
      unverifiedAdmin.cookie,
      "/platform/overview/" + metric + "-activity?" + query,
    );
  for (const metric of ["credit", "failure", "user"]) {
    for (const invalid of [
      "start=2009-01-01&end=2009-04-01",
      "start=2009-01-02&end=2009-01-01",
      "start=2009-01-01&end=2009-01-02&organizationId=" + orgPage2.id,
    ])
      assert.equal((await statsRead(metric, invalid)).status, 400);
  }
  // Isolated ledger belongs to the disposable verifier. Immutable rows live until database teardown.
  const ledgerOrg = await db.organization.create({
    data: { name: "Activity ledger " + marker },
  });
  const entries: [string, number, number, Date][] = [
    ["GRANT", 30, 0, startTime],
    ["RESERVE", -10, 10, startTime],
    ["CONSUME", 3, -10, startTime],
    ["ADJUSTMENT", -1, 0, startTime],
    ["RESERVE", -5, 5, startTime],
    ["RELEASE", 5, -5, lastTime],
    ["RESERVE", -3, 3, lastTime],
    ["CONSUME", 0, -3, lastTime],
    ["RESERVE", -4, 4, lastTime],
    ["CONSUME", 0, -4, afterTime],
    // Contradictory adjustments cannot cancel each other out in the report.
    ["ADJUSTMENT", -3, 0, afterTime],
    ["ADJUSTMENT", 2, 0, afterTime],
  ];
  let availableBalance = 0,
    reservedBalance = 0;
  await db.creditEntry.createMany({
    data: entries.map(
      ([kind, availableDelta, reservedDelta, createdAt], i) => ({
        organizationId: ledgerOrg.id,
        operationKey: randomUUID(),
        requestHash: marker,
        kind,
        availableDelta,
        reservedDelta,
        availableAfter: (availableBalance += availableDelta),
        reservedAfter: (reservedBalance += reservedDelta),
        sequence: i + 1,
        reference: marker,
        reason: marker,
        createdAt,
      }),
    ),
  });
  const inconsistent = await statsRead(
    "credit",
    "start=2009-01-04&end=2009-01-04",
  );
  assert.equal(inconsistent.status, 500);
  assert.ok(!inconsistent.raw.includes(marker));
  const spend = await statsRead("credit");
  assert.equal(spend.status, 200);
  assert.equal(spend.cacheControl, "private, no-store");
  assert.deepEqual(spend.json, {
    readOnly: true,
    days: [
      { day: "2009-01-01", consumed: 7, released: 3, granted: 30, removed: 1 },
      { day: "2009-01-02", consumed: 0, released: 0, granted: 0, removed: 0 },
      { day: "2009-01-03", consumed: 3, released: 5, granted: 0, removed: 0 },
    ],
  });
  assert.equal(
    await db.creditEntry.count({ where: { organizationId: ledgerOrg.id } }),
    entries.length,
  );
  const sampleJob = {
    organizationId: orgPage2.id,
    actorId: tenantOwner.id,
    task: "content",
    input: { marker },
  };
  await db.aIJob.createMany({
    data: [
      {
        ...sampleJob,
        createdAt: startTime,
        status: "FAILED",
        requestKey: randomUUID(),
      },
      {
        ...sampleJob,
        createdAt: lastTime,
        status: "SUCCEEDED",
        requestKey: randomUUID(),
      },
      {
        ...sampleJob,
        createdAt: afterTime,
        status: "FAILED",
        requestKey: randomUUID(),
      },
    ],
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgPage1.id,
      actorId: tenantOwner.id,
      requestHash: marker,
      requestKey: randomUUID(),
      request: { marker },
      configuration: {},
      quotedCostUsd: 1,
      quotedCredits: 1,
      state: "FAILED",
      createdAt: lastTime,
    },
  });
  await db.renderJob.createMany({
    data: [
      { ...job("FAILED", null), createdAt: lastTime },
      { ...job("CANCELED", null), createdAt: lastTime },
    ],
  });
  const failures = await statsRead("failure");
  assert.equal(failures.status, 200);
  assert.equal(failures.cacheControl, "private, no-store");
  assert.deepEqual(failures.json, {
    readOnly: true,
    days: [
      { day: "2009-01-01", text: 1, media: 0, renders: 0 },
      { day: "2009-01-02", text: 0, media: 0, renders: 0 },
      { day: "2009-01-03", text: 0, media: 1, renders: 1 },
    ],
  });
  const logAction = (
    actorId: string,
    createdAt: Date,
    organizationId = orgPage2.id,
  ) => ({
    organizationId,
    actorId,
    action: "activity.fixture",
    detail: { marker },
    createdAt,
  });
  await db.auditLog.createMany({
    data: [
      logAction(tenantOwner.id, startTime),
      logAction(tenantOwner.id, startTime, orgPage1.id),
      logAction(tenantOwner.id, lastTime),
      logAction(tenantAdmin.id, lastTime),
      logAction("system", startTime),
      logAction(randomUUID(), lastTime),
      logAction(outsider.id, afterTime),
    ],
  });
  const usersReport = await statsRead("user");
  assert.equal(usersReport.status, 200);
  assert.equal(usersReport.cacheControl, "private, no-store");
  assert.deepEqual(usersReport.json, {
    readOnly: true,
    uniqueUsers: 2,
    days: [
      { day: "2009-01-01", users: 1 },
      { day: "2009-01-02", users: 0 },
      { day: "2009-01-03", users: 2 },
    ],
  });
  assert.deepEqual(
    (await statsRead("user", "start=2009-01-02&end=2009-01-02")).json,
    { readOnly: true, uniqueUsers: 0, days: [{ day: "2009-01-02", users: 0 }] },
  );
  assert.equal(
    (await db.renderJob.findUniqueOrThrow({ where: { id: queuedId } })).status,
    "QUEUED",
  );
  assert.equal(await queue.getJobState(queuedId), "delayed");
  // Confirm all overview calls caused zero database mutations.
  assert.equal(
    await db.auditLog.count({ where: { organizationId: orgPage3.id } }),
    1,
  );
});
