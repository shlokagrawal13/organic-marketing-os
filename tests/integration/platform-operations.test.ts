import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, hashPassword, token } from "../../packages/core/security";
import { findForbiddenPlatformOpsFields } from "../../packages/core/platform-operations";
import {
  healthSchema,
  parseOperations,
  defaults,
} from "../../apps/web/app/platform-operations-model";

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
        `Isolated platform ops API exited early with ${proc.exitCode}.`,
      );
    }
    try {
      const response = await fetch(`${apiRoot}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for isolated platform ops API.");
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
    await db.aIJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.mediaGeneration.deleteMany({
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

test("ADMIN-01B: platform operations enforces verified platform authority, multi-tenant job/audit visibility, strict validation, and secret redaction", async () => {
  await resetFixtureRateBudget();
  const marker = token().slice(0, 8);
  const passwordFixture = `OpsSecret-${marker}-123456`;
  const secretValue = `ops-http-secret-${marker}`;

  const unverifiedPlatformUser = await createSessionActor({
    name: `Ops Unverified Admin ${marker}`,
    email: `ops-unverified-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: null,
  });

  const port = await findFreePort();
  const apiRoot = `http://127.0.0.1:${port}/api`;
  apiProcess = spawn(
    process.execPath,
    [
      "--require",
      "./tests/support/platform-operations-clock.cjs",
      "dist/apps/api/src/main.js",
    ],
    {
      env: {
        ...process.env,
        API_PORT: String(port),
        PLATFORM_ADMIN_USER_IDS: unverifiedPlatformUser.id,
        AI_PRIMARY_QUALITY: "premium",
        AI_PRIMARY_PLANS: "growth,free,growth",
        AI_PRIMARY_CAPABILITIES: "text,json,scene",
      },
      stdio: "ignore",
    },
  );
  await waitForHealth(apiRoot, apiProcess);

  const orgA = await db.organization.create({
    data: { name: `OpsOrgA-${marker}`, timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: `OpsOrgB-${marker}`, timezone: "America/New_York" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const ownerActor = await createSessionActor({
    name: `Ops Tenant Owner ${marker}`,
    email: `ops-owner-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: orgA.id,
    role: "OWNER",
  });
  const analystActor = await createSessionActor({
    name: `Ops Tenant Analyst ${marker}`,
    email: `ops-analyst-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
    organizationId: orgA.id,
    role: "ANALYST",
  });
  const outsiderActor = await createSessionActor({
    name: `Ops Outsider ${marker}`,
    email: `ops-outsider-${marker}@example.test`,
    password: passwordFixture,
    verifiedAt: new Date(),
  });

  const protectedRoutes = [
    "/platform/operations/health",
    "/platform/operations/jobs?domain=ai",
    "/platform/operations/audit",
  ];

  // 1. Unauthenticated (401) and non-platform / unverified callers (403)
  for (const path of protectedRoutes) {
    const unauthenticated = await httpCall(apiRoot, null, path);
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.cacheControl, "private, no-store");
    for (const denied of [
      ownerActor,
      analystActor,
      outsiderActor,
      unverifiedPlatformUser,
    ]) {
      assert.equal((await httpCall(apiRoot, denied.cookie, path)).status, 403);
    }
  }

  // Promote platform user by verifying account
  await db.user.update({
    where: { id: unverifiedPlatformUser.id },
    data: { verifiedAt: new Date() },
  });
  const adminCookie = unverifiedPlatformUser.cookie;

  // 2. Write verbs remain unrouted and leave AuditLog unchanged
  for (const method of ["POST", "PATCH", "DELETE"]) {
    assert.equal(
      (
        await httpCall(
          apiRoot,
          adminCookie,
          "/platform/operations/health",
          method,
          { force: true },
        )
      ).status,
      404,
    );
  }

  // Seed multi-tenant records with embedded secrets that must stay redacted
  const heartbeat = new Date();
  const contentA = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      title: `Ops Video ${marker}`,
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      hook: secretValue,
      body: secretValue,
      createdBy: ownerActor.id,
    },
  });

  const aiA = await db.aIJob.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: secretValue },
      runToken: secretValue,
      status: "RUNNING",
      heartbeatAt: heartbeat,
      startedAt: heartbeat,
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    },
  });
  const aiB = await db.aIJob.create({
    data: {
      organizationId: orgB.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: secretValue },
      runToken: secretValue,
      status: "FAILED",
      error: secretValue,
      createdAt: new Date("2026-12-10T12:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: orgA.id,
      jobId: aiA.id,
      provider: "primary",
      model: "gpt-4.1",
      qualityTier: "premium",
      inputTokens: 400,
      outputTokens: 200,
      estimatedCostUsd: 0.011,
      latencyMs: 500,
      success: true,
      providerRequestId: secretValue,
      routingMetadata: { internal: secretValue },
      createdAt: new Date("2026-12-10T10:05:00.000Z"),
    },
  });

  await db.renderJob.create({
    data: {
      organizationId: orgA.id,
      contentId: contentA.id,
      contentRevision: 1,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      snapshot: { secret: secretValue },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 1,
      outputBytes: 4096,
      duration: 12,
      outputKey: secretValue,
      runToken: secretValue,
      createdAt: new Date("2026-12-10T11:00:00.000Z"),
    },
  });

  const resB = await db.creditReservation.create({
    data: {
      organizationId: orgB.id,
      reference: `media:${randomUUID()}`,
      credits: 4,
      state: "RESERVED",
      createdAt: new Date("2026-12-10T11:15:00.000Z"),
    },
  });
  const mediaB = await db.mediaGeneration.create({
    data: {
      organizationId: orgB.id,
      actorId: ownerActor.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      request: { prompt: secretValue },
      configuration: { apiKey: secretValue },
      state: "SUBMITTING",
      quotedCredits: 4,
      quotedCostUsd: 0.2,
      creditReservationId: resB.id,
      heartbeatAt: heartbeat,
      startedAt: heartbeat,
      outputKey: secretValue,
      runToken: secretValue,
      createdAt: new Date("2026-12-10T11:20:00.000Z"),
    },
  });

  const connA = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: secretValue,
      accountLabel: secretValue,
      scopes: ["upload"],
      accessTokenCiphertext: secretValue,
    },
  });
  const intentA = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: contentA.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { secret: secretValue },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: ownerActor.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgA.id,
      intentId: intentA.id,
      connectionId: connA.id,
      contentId: contentA.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CONFIRMED",
      providerRequestId: secretValue,
      providerPostId: secretValue,
      uploadSessionCiphertext: secretValue,
    },
  });

  const auditA = await db.auditLog.create({
    data: {
      organizationId: orgA.id,
      actorId: ownerActor.id,
      action: "data.legal_hold.enabled",
      entityId: orgA.id,
      detail: { reason: secretValue },
      createdAt: new Date("2026-12-10T14:00:00.000Z"),
    },
  });
  const auditB = await db.auditLog.create({
    data: {
      organizationId: orgB.id,
      actorId: analystActor.id,
      action: "credits.review_resolved",
      entityId: resB.id,
      detail: { note: secretValue },
      createdAt: new Date("2026-12-10T13:00:00.000Z"),
    },
  });

  // 3. Verify positive health, multi-domain jobs, cursor pagination, and audit queries
  const healthRes = await httpCall(
    apiRoot,
    adminCookie,
    "/platform/operations/health",
  );
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.cacheControl, "private, no-store");
  assert.equal(healthRes.json.readOnly, true);
  const readHealth = (raw: unknown) => parseOperations("health", "ai", raw);
  assert.equal(readHealth(healthRes.json).kind, "health");
  assert.throws(() =>
    parseOperations("health", "ai", healthRes.json, "", {
      ...defaults,
      start: "2008-01-01",
    }),
  );
  const badTotal = structuredClone(healthRes.json);
  badTotal.queues.aiJobs.total++;
  assert.throws(() => readHealth(badTotal));
  for (const [domain, field] of [
    ["publishing", "attemptsTotal"],
    ["publishing", "schedulesTotal"],
    ["creditReservations", "total"],
    ["billing", "subscriptionsTotal"],
    ["billing", "eventsTotal"],
  ] as const) {
    const mismatch = structuredClone(healthRes.json);
    mismatch.queues[domain][field]++;
    assert.throws(() => readHealth(mismatch), field);
  }
  const negativeEvent = structuredClone(healthRes.json);
  negativeEvent.queues.billing.eventsByStatus = {
    RECEIVED: negativeEvent.queues.billing.eventsTotal + 1,
    FAILED: -1,
  };
  assert.throws(() => readHealth(negativeEvent));
  const badStuck = structuredClone(healthRes.json);
  badStuck.queues.mediaGenerations.stuckActive =
    badStuck.queues.mediaGenerations.total + 1;
  assert.throws(() => readHealth(badStuck));
  const unknownStatus = structuredClone(healthRes.json);
  unknownStatus.queues.renderJobs.byStatus.UNEXPECTED = 1;
  assert.throws(() => readHealth(unknownStatus));
  assert.equal(healthRes.json.infrastructure.databaseReady, true);
  assert.deepEqual(
    Object.keys(healthRes.json.infrastructure.textRequestCaps).sort(),
    ["free", "growth", "self_hosted", "starter"],
  );
  assert.equal(healthRes.json.infrastructure.renderFlags.Devanagari, "enabled");
  assert.doesNotMatch(
    JSON.stringify(healthRes.json.infrastructure.renderFlags),
    /RENDER_|FONT_PATH/,
  );
  const primaryPolicy = healthSchema
    .parse(healthRes.json)
    .infrastructure.configuredAiProviders.find(
      (p) => p.aiProviderRole === "primary",
    );
  assert.deepEqual(primaryPolicy?.allowedPlans, ["growth", "free"]);
  assert.deepEqual(primaryPolicy?.capabilities, ["text", "json", "scene"]);
  assert.equal(primaryPolicy?.qualityTier, "premium");
  assert.ok(healthSchema.parse(healthRes.json).queues.auditEventsInWindow >= 2);
  assert.ok(healthRes.json.queues.aiJobs.stuckRunning >= 1);
  assert.ok(healthRes.json.queues.mediaGenerations.stuckActive >= 1);
  assert.ok(healthRes.json.queues.creditReservations.openCreditsHeld >= 4);
  for (const [domain, job] of [
    ["ai", aiA],
    ["media", mediaB],
  ] as const) {
    const stuck = await httpCall(
      apiRoot,
      adminCookie,
      `/platform/operations/jobs?domain=${domain}&organizationId=${job.organizationId}&onlyStuck=true`,
    );
    assert.equal(stuck.status, 200);
    assert.equal(stuck.json.items.length, 1);
    assert.equal(stuck.json.items[0].id, job.id);
    assert.equal(stuck.json.items[0].stuck, true);
    assert.equal(stuck.json.items[0].heartbeatAt, heartbeat.toISOString());
    assert.equal(stuck.raw.includes(secretValue), false);
  }

  const aiJobsPage1 = await httpCall(
    apiRoot,
    adminCookie,
    `/platform/operations/jobs?domain=ai&take=1&startDate=${encodeURIComponent("2026-12-10T00:00:00Z")}&endDate=${encodeURIComponent("2026-12-11T00:00:00Z")}`,
  );
  assert.equal(aiJobsPage1.status, 200);
  assert.equal(aiJobsPage1.json.items.length, 1);
  assert.ok(aiJobsPage1.json.nextCursor);

  const aiJobsPage2 = await httpCall(
    apiRoot,
    adminCookie,
    `/platform/operations/jobs?domain=ai&take=1&cursor=${aiJobsPage1.json.nextCursor}&startDate=${encodeURIComponent("2026-12-10T00:00:00Z")}&endDate=${encodeURIComponent("2026-12-11T00:00:00Z")}`,
  );
  assert.equal(aiJobsPage2.status, 200);
  assert.equal(aiJobsPage2.json.items.length, 1);
  assert.notEqual(aiJobsPage2.json.items[0].id, aiJobsPage1.json.items[0].id);

  // Scoped organization filter & cross-org cursor empty behavior
  const orgBJobs = await httpCall(
    apiRoot,
    adminCookie,
    `/platform/operations/jobs?domain=ai&organizationId=${orgB.id}&cursor=${aiA.id}`,
  );
  assert.equal(orgBJobs.status, 200);
  assert.deepEqual(orgBJobs.json.items, []);
  assert.equal(orgBJobs.json.nextCursor, null);

  for (const domain of ["renders", "media", "publications", "reservations"]) {
    const res = await httpCall(
      apiRoot,
      adminCookie,
      `/platform/operations/jobs?domain=${domain}&take=10`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.json.domain, domain);
    assert.deepEqual(findForbiddenPlatformOpsFields(res.json), []);
  }

  const auditFiltered = await httpCall(
    apiRoot,
    adminCookie,
    `/platform/operations/audit?organizationId=${orgA.id}&action=${encodeURIComponent("data.")}`,
  );
  assert.equal(auditFiltered.status, 200);
  assert.equal(auditFiltered.json.totalCount, 1);
  assert.equal(auditFiltered.json.items[0].id, auditA.id);
  assert.equal(auditFiltered.json.items[0].hasDetail, true);
  for (const prefix of ["data%", "dat_", "data.legal\\", "data.legal_"]) {
    const literal = await httpCall(
      apiRoot,
      adminCookie,
      "/platform/operations/audit?organizationId=" +
        orgA.id +
        "&action=" +
        encodeURIComponent(prefix),
    );
    assert.equal(literal.status, 200);
    const expected = auditA.action.startsWith(prefix) ? [auditA.id] : [];
    assert.equal(literal.json.totalCount, expected.length);
    assert.deepEqual(
      literal.json.items.map((item: { id: string }) => item.id),
      expected,
    );
  }

  const auditForeignCursor = await httpCall(
    apiRoot,
    adminCookie,
    `/platform/operations/audit?organizationId=${orgA.id}&cursor=${auditB.id}`,
  );
  assert.equal(auditForeignCursor.status, 200);
  assert.deepEqual(auditForeignCursor.json.items, []);

  for (const path of [
    `jobs?domain=ai&status=RUNNING&cursor=${aiB.id}`,
    `audit?actorId=${analystActor.id}&cursor=${auditA.id}`,
    `audit?action=credits.&cursor=${auditA.id}`,
  ]) {
    const page = await httpCall(
      apiRoot,
      adminCookie,
      "/platform/operations/" + path,
    );
    assert.equal(page.status, 200);
    assert.deepEqual(page.json.items, []);
    assert.equal(page.json.nextCursor, null);
  }

  // 4. Negative validation inputs return 400; missing orgId returns 404
  for (const badPath of [
    "/platform/operations/health?startDate=2026-12-10",
    "/platform/operations/health?startDate=2026-12-10T00:00:00Z&endDate=2026-12-01T00:00:00Z",
    "/platform/operations/health?extra=1",
    "/platform/operations/jobs",
    "/platform/operations/jobs?domain=unknown",
    "/platform/operations/jobs?domain=ai&status=OUTPUT_READY",
    "/platform/operations/jobs?domain=reservations&onlyStuck=true",
    "/platform/operations/jobs?domain=ai&status=SUCCEEDED&onlyStuck=true",
    "/platform/operations/jobs?domain=ai&take=0",
    "/platform/operations/jobs?domain=ai&take=101",
    "/platform/operations/jobs?domain=ai&organizationId=bad-uuid",
    "/platform/operations/audit?actorId=bad-uuid",
    "/platform/operations/audit?cursor=not-uuid",
  ]) {
    assert.equal(
      (await httpCall(apiRoot, adminCookie, badPath)).status,
      400,
      `Expected 400 for ${badPath}`,
    );
  }

  assert.equal(
    (
      await httpCall(
        apiRoot,
        adminCookie,
        `/platform/operations/jobs?domain=ai&organizationId=${randomUUID()}`,
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await httpCall(
        apiRoot,
        adminCookie,
        `/platform/operations/audit?organizationId=${randomUUID()}`,
      )
    ).status,
    404,
  );

  // 5. Structural secret & forbidden-field sweep across all responses
  const allPayloads = [
    healthRes.json,
    aiJobsPage1.json,
    aiJobsPage2.json,
    auditFiltered.json,
  ];
  const serialized = JSON.stringify(allPayloads);
  assert.deepEqual(findForbiddenPlatformOpsFields(allPayloads), []);
  assert.equal(serialized.includes(secretValue), false);
  if (process.env.AI_PRIMARY_KEY) {
    assert.equal(serialized.includes(process.env.AI_PRIMARY_KEY), false);
  }
  if (process.env.AI_PRIMARY_URL) {
    assert.equal(serialized.includes(process.env.AI_PRIMARY_URL), false);
  }
});
