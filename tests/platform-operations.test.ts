import {
  textJobLimits,
  textJobLimitsSchema,
} from "../packages/core/text-job-limits";
import { textRequestCaps, routingOptionsFromEnv } from "../packages/core/ai";
import { billingIntegrationStatus } from "../packages/core/billing";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  textRequestCapsSchema,
  renderFlags,
  renderFlagSchema,
  queueAgeEnabled,
  textCreditPolicySchema,
  billingIntegrationStatusSchema,
  providerPricing,
  queueAgeSchema,
  DEFAULT_PLATFORM_OPS_TAKE,
  MAX_PLATFORM_OPS_TAKE,
  STALE_JOB_HEARTBEAT_MS,
  aggregatePlatformAiSpend,
  findForbiddenPlatformOpsFields,
  isJobHeartbeatStale,
  isWorkerHeartbeatFresh,
  parsePlatformOpsAuditQuery,
  parsePlatformOpsJobsQuery,
  parsePlatformOpsWindowQuery,
} from "../packages/core/platform-operations";
import { hashPassword } from "../packages/core/security";
import { PlatformOperationsService } from "../dist/apps/api/src/platform-operations";

describe("ADMIN-01B Platform Operations & Audit Overview - Unit & DB Contracts", () => {
  test("query parsers enforce ISO-8601 offsets, domain statuses, stuck filter guards, UUIDs, and strict keys", () => {
    const defaultWindow = parsePlatformOpsWindowQuery({});
    assert.equal(defaultWindow.startDate, undefined);
    assert.equal(defaultWindow.endDate, undefined);

    const validJobs = parsePlatformOpsJobsQuery({
      domain: "ai",
      status: "RUNNING",
      onlyStuck: "true",
      take: "10",
      organizationId: "00000000-0000-4000-8000-000000000001",
      startDate: "2026-12-01T00:00:00Z",
      endDate: "2026-12-10T23:59:59Z",
    });
    assert.equal(validJobs.domain, "ai");
    assert.equal(validJobs.onlyStuck, true);
    assert.equal(validJobs.take, 10);

    const defaultAudit = parsePlatformOpsAuditQuery({});
    assert.equal(defaultAudit.take, DEFAULT_PLATFORM_OPS_TAKE);

    const filteredAudit = parsePlatformOpsAuditQuery({
      action: "  credits.  ",
      actorId: "00000000-0000-4000-8000-000000000002",
      take: String(MAX_PLATFORM_OPS_TAKE),
    });
    assert.equal(filteredAudit.action, "credits.");
    assert.equal(filteredAudit.take, MAX_PLATFORM_OPS_TAKE);

    assert.throws(() =>
      parsePlatformOpsWindowQuery({ startDate: "2026-12-01" }),
    );
    assert.throws(() =>
      parsePlatformOpsWindowQuery({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() => parsePlatformOpsWindowQuery({ extra: "1" }));

    assert.throws(() => parsePlatformOpsJobsQuery({}));
    assert.throws(() => parsePlatformOpsJobsQuery({ domain: "invalid" }));
    assert.throws(() =>
      parsePlatformOpsJobsQuery({ domain: "ai", status: "OUTPUT_READY" }),
    );
    assert.throws(() =>
      parsePlatformOpsJobsQuery({ domain: "publications", onlyStuck: "true" }),
    );
    assert.throws(() =>
      parsePlatformOpsJobsQuery({ domain: "reservations", onlyStuck: "true" }),
    );
    assert.throws(() =>
      parsePlatformOpsJobsQuery({
        domain: "ai",
        status: "FAILED",
        onlyStuck: "true",
      }),
    );
    assert.throws(() =>
      parsePlatformOpsJobsQuery({
        domain: "ai",
        take: String(MAX_PLATFORM_OPS_TAKE + 1),
      }),
    );
    assert.throws(() =>
      parsePlatformOpsJobsQuery({ domain: "ai", organizationId: "bad-uuid" }),
    );
    assert.throws(() => parsePlatformOpsAuditQuery({ actorId: "not-a-uuid" }));
    assert.throws(() => parsePlatformOpsAuditQuery({ detail: "leak" }));
  });

  test("worker heartbeat freshness, stale job detection, spend aggregation, and forbidden-field scanner work cleanly", () => {
    const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
    const fresh = isWorkerHeartbeatFresh(String(nowMs - 5_000), nowMs);
    assert.equal(fresh.alive, true);
    assert.equal(fresh.ageMs, 5_000);

    const stale = isWorkerHeartbeatFresh(String(nowMs - 45_000), nowMs);
    assert.equal(stale.alive, false);
    assert.equal(stale.ageMs, 45_000);

    const invalid = isWorkerHeartbeatFresh("not-a-number", nowMs);
    assert.equal(invalid.alive, false);
    assert.equal(invalid.lastHeartbeatAt, null);
    assert.equal(
      isWorkerHeartbeatFresh("9999999999999999", nowMs).lastHeartbeatAt,
      null,
    );

    const cutoff = new Date(nowMs - STALE_JOB_HEARTBEAT_MS);
    assert.equal(
      isJobHeartbeatStale(
        {
          domain: "ai",
          status: "RUNNING",
          heartbeatAt: new Date(nowMs - STALE_JOB_HEARTBEAT_MS - 1_000),
          startedAt: new Date(nowMs - 120_000),
        },
        cutoff,
      ),
      true,
    );
    assert.equal(
      isJobHeartbeatStale(
        {
          domain: "ai",
          status: "RUNNING",
          heartbeatAt: new Date(nowMs - 5_000),
          startedAt: new Date(nowMs - 120_000),
        },
        cutoff,
      ),
      false,
    );
    assert.equal(
      isJobHeartbeatStale(
        {
          domain: "media",
          status: "PENDING",
          heartbeatAt: null,
          startedAt: new Date(nowMs - 120_000),
        },
        cutoff,
      ),
      true,
    );
    assert.equal(
      isJobHeartbeatStale(
        {
          domain: "renders",
          status: "FAILED",
          heartbeatAt: new Date(nowMs - 300_000),
          startedAt: new Date(nowMs - 300_000),
        },
        cutoff,
      ),
      false,
    );

    const spend = aggregatePlatformAiSpend([
      {
        aiProvider: "primary",
        model: "gpt-4.1",
        qualityTier: "premium",
        success: true,
        fallback: false,
        unknownOutcome: false,
        events: 2,
        inputTokens: 1000,
        outputTokens: 500,
        estimatedCostUsd: 0.03,
        totalLatencyMs: 900,
      },
      {
        aiProvider: "fallback",
        model: "gpt-4.1-mini",
        qualityTier: "standard",
        success: false,
        fallback: true,
        unknownOutcome: true,
        events: 1,
        inputTokens: 200,
        outputTokens: 0,
        estimatedCostUsd: 0.002,
        totalLatencyMs: 300,
      },
    ]);
    assert.equal(spend.totals.events, 3);
    assert.equal(spend.totals.succeeded, 2);
    assert.equal(spend.totals.failed, 1);
    assert.equal(spend.totals.fallbackCount, 1);
    assert.equal(spend.totals.unknownOutcomeCount, 1);
    assert.equal(spend.totals.estimatedCostUsd, 0.032);
    assert.equal(spend.totals.avgLatencyMs, 400);
    assert.equal(spend.byModel[0].aiProvider, "primary");

    const hits = findForbiddenPlatformOpsFields({
      safe: true,
      nested: { prompt: "secret", item: { detail: "raw", error: "stack" } },
    });
    assert.deepEqual(hits, [
      "$.nested.prompt",
      "$.nested.item.detail",
      "$.nested.item.error",
    ]);
  });

  describe("PostgreSQL PlatformOperationsService Contracts (PGlite)", () => {
    let db: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: PlatformOperationsService;

    before(async () => {
      db = await PGlite.create();
      const repoRoot = fileURLToPath(new URL("..", import.meta.url));
      for (const migration of applicationMigrations(repoRoot)) {
        await db.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db,
        host: "127.0.0.1",
        port: 0,
        maxConnections: 5,
      });
      await socketServer.start();
      const port = (socketServer.server?.address() as { port: number }).port;
      prisma = new PrismaClient({
        datasources: {
          db: {
            url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&connection_limit=1&pgbouncer=true`,
          },
        },
      });

      const store = new Map<string, string>([
        ["worker:heartbeat", String(Date.now() - 2_000)],
        ["render:heartbeat", String(Date.now() - 4_000)],
        ["media-generation:heartbeat", String(Date.now() - 120_000)],
      ]);
      const mockCache = {
        client: {
          ping: async () => "PONG",
          get: async (key: string) => store.get(key) ?? null,
        },
      };
      service = new PlatformOperationsService(prisma as any, mockCache as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await socketServer?.stop();
      await db?.close();
    });

    test("aggregates platform queues, worker heartbeats, AI spend, job cursors, and redacted audit logs safely", async () => {
      const secretToken = "ops-secret-token-never-expose";
      const actorUser = await prisma.user.create({
        data: {
          name: "Ops Seed User",
          email: "ops-unit-seed@example.test",
          passwordHash: await hashPassword("UnitTestPass-123"),
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Ops Alpha Studio", timezone: "UTC" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Ops Beta Studio", timezone: "UTC" },
      });

      const contentAlpha = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Ops Launch Video",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          hook: secretToken,
          body: secretToken,
          createdBy: actorUser.id,
        },
      });

      const failedJobId = randomUUID();
      const resAi = await prisma.creditReservation.create({
        data: {
          organizationId: orgBeta.id,
          reference: `ai:${failedJobId}`,
          credits: 5,
          state: "REVIEW",
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });

      const oldTime = new Date(Date.now() - 10 * 60_000);
      const aiStuck = await prisma.aIJob.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { prompt: secretToken },
          output: { secret: secretToken },
          runToken: secretToken,
          status: "RUNNING",
          heartbeatAt: oldTime,
          startedAt: oldTime,
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });
      const aiFailed = await prisma.aIJob.create({
        data: {
          id: failedJobId,
          organizationId: orgBeta.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          task: "content",
          input: { prompt: secretToken },
          runToken: secretToken,
          creditReservationId: resAi.id,
          status: "FAILED",
          error: `Upstream secret trace ${secretToken}`,
          createdAt: new Date("2026-12-05T12:00:00.000Z"),
        },
      });

      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: aiStuck.id,
          provider: "primary",
          model: "gpt-4.1",
          qualityTier: "premium",
          inputTokens: 500,
          outputTokens: 250,
          estimatedCostUsd: 0.018,
          latencyMs: 600,
          success: true,
          providerRequestId: secretToken,
          routingMetadata: { header: secretToken },
          createdAt: new Date("2026-12-05T10:05:00.000Z"),
        },
      });

      const renderStuck = await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          snapshot: { secret: secretToken },
          options: { preset: "landscape" },
          status: "RUNNING",
          totalScenes: 2,
          heartbeatAt: oldTime,
          startedAt: oldTime,
          runToken: secretToken,
          outputKey: secretToken,
          createdAt: new Date("2026-12-05T11:00:00.000Z"),
        },
      });

      const mediaStuck = await prisma.mediaGeneration.create({
        data: {
          organizationId: orgBeta.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          request: { prompt: secretToken },
          configuration: { apiKey: secretToken },
          state: "PENDING",
          quotedCredits: 3,
          quotedCostUsd: 0.15,
          runToken: secretToken,
          outputKey: secretToken,
          heartbeatAt: oldTime,
          startedAt: oldTime,
          createdAt: new Date("2026-12-05T11:30:00.000Z"),
        },
      });

      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: orgAlpha.id,
          provider: "YOUTUBE",
          externalAccountId: secretToken,
          accountLabel: secretToken,
          scopes: ["upload"],
          accessTokenCiphertext: secretToken,
        },
      });
      const intent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secret: secretToken },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: actorUser.id,
        },
      });
      const attempt = await prisma.publicationAttempt.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: intent.id,
          connectionId: conn.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "CONFIRMED",
          providerRequestId: secretToken,
          providerPostId: secretToken,
          uploadSessionCiphertext: secretToken,
          createdAt: new Date("2026-12-05T13:00:00.000Z"),
        },
      });

      await prisma.billingPlan.create({
        data: { id: "ops_unit_plan", name: "Ops Plan", monthlyCredits: 100 },
      });
      await prisma.billingSubscription.create({
        data: {
          organizationId: orgAlpha.id,
          planId: "ops_unit_plan",
          provider: "stripe",
          externalCustomerId: secretToken,
          externalSubscriptionId: secretToken,
          status: "ACTIVE",
        },
      });
      await prisma.billingEvent.create({
        data: {
          provider: "stripe",
          externalId: `evt_${randomUUID()}`,
          type: "invoice.payment_failed",
          organizationId: orgAlpha.id,
          providerCreatedAt: new Date("2026-12-05T09:00:00.000Z"),
          payload: { rawSecret: secretToken },
          payloadHash: randomUUID(),
          status: "FAILED",
          error: secretToken,
          receivedAt: new Date("2026-12-05T09:05:00.000Z"),
        },
      });

      const audit1 = await prisma.auditLog.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: actorUser.id,
          action: "credits.review_resolved",
          entityId: resAi.id,
          detail: { privateNote: secretToken },
          createdAt: new Date("2026-12-05T14:00:00.000Z"),
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgBeta.id,
          actorId: actorUser.id,
          action: "content.approved",
          entityId: contentAlpha.id,
          detail: {},
          createdAt: new Date("2026-12-01T14:00:00.000Z"),
        },
      });

      const health = await service.getHealth({});
      assert.equal(health.readOnly, true);
      assert.equal(health.liveProvidersVerified, false);
      assert.equal(health.infrastructure.databaseReady, true);
      assert.equal(health.infrastructure.redisReady, true);
      assert.equal(health.infrastructure.workers.ai.alive, true);
      assert.equal(health.infrastructure.workers.render.alive, true);
      assert.equal(health.infrastructure.workers.media.alive, false);
      assert.equal(health.queues.aiJobs.total, 2);
      assert.equal(health.queues.aiJobs.stuckRunning, 1);
      assert.equal(health.queues.aiJobs.byStatus.FAILED, 1);
      assert.equal(health.queues.renderJobs.stuckRunning, 1);
      assert.equal(health.queues.mediaGenerations.stuckActive, 1);
      assert.equal(health.queues.creditReservations.openCreditsHeld, 5);
      assert.equal(health.queues.creditReservations.byState.REVIEW, 1);
      assert.equal(health.queues.billing.subscriptionsByStatus.ACTIVE, 1);
      assert.equal(health.queues.billing.eventsByStatus.FAILED, 1);
      assert.equal(health.aiSpend.totals.events, 1);
      assert.equal(health.aiSpend.totals.estimatedCostUsd, 0.018);
      assert.equal(health.aiSpend.totals.unpricedEvents, 0);
      // A second event in the same SQL group has no known price.
      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: aiStuck.id,
          provider: "primary",
          model: "gpt-4.1",
          qualityTier: "premium",
          success: true,
          latencyMs: 120,
          estimatedCostUsd: null,
        },
      });
      const mixed = (await service.getHealth({})).aiSpend;
      assert.equal(mixed.byModel.length, 1);
      for (const group of [mixed.totals, mixed.byModel[0]]) {
        assert.equal(group.events, 2);
        assert.equal(group.unpricedEvents, 1);
        assert.equal(group.estimatedCostUsd, null);
      }

      const aiStuckPage = await service.listJobs({
        domain: "ai",
        onlyStuck: "true",
      });
      assert.equal(aiStuckPage.totalCount, 1);
      assert.equal(aiStuckPage.items[0].id, aiStuck.id);
      assert.equal(aiStuckPage.items[0].stuck, true);

      const rendersList = await service.listJobs({
        domain: "renders",
        organizationId: orgAlpha.id,
      });
      assert.equal(rendersList.totalCount, 1);
      assert.equal(rendersList.items[0].id, renderStuck.id);

      const mediaList = await service.listJobs({
        domain: "media",
        onlyStuck: "true",
      });
      assert.equal(mediaList.totalCount, 1);
      assert.equal(mediaList.items[0].id, mediaStuck.id);

      const pubList = await service.listJobs({ domain: "publications" });
      assert.equal(pubList.totalCount, 1);
      assert.equal(pubList.items[0].id, attempt.id);

      const resList = await service.listJobs({
        domain: "reservations",
        status: "REVIEW",
      });
      assert.equal(resList.totalCount, 1);
      assert.equal(resList.items[0].linkedId, aiFailed.id);

      // A relation alone is insufficient. Reject links to the wrong tenant,
      // conflicting dual links and references to a different job.
      const checkHidden = async (id: string) => {
        const page = await service.listJobs({ domain: "reservations" });
        const item = page.items.find((r) => r.id === id);
        assert.ok(item);
        assert.equal(item.linkedKind, "unlinked");
        assert.equal(item.linkedId, null);
        assert.equal(item.linkedStatus, null);
      };
      const foreign = await prisma.creditReservation.create({
        data: {
          organizationId: orgBeta.id,
          reference: "ai:" + aiStuck.id,
          credits: 1,
        },
      });
      await prisma.aIJob.update({
        where: { id: aiStuck.id },
        data: { creditReservationId: foreign.id },
      });
      await checkHidden(foreign.id);
      await prisma.mediaGeneration.update({
        where: { id: mediaStuck.id },
        data: { creditReservationId: resAi.id },
      });
      await checkHidden(resAi.id);
      const wrong = await prisma.creditReservation.create({
        data: {
          organizationId: orgBeta.id,
          reference: "media:" + randomUUID(),
          credits: 1,
        },
      });
      await prisma.mediaGeneration.update({
        where: { id: mediaStuck.id },
        data: { creditReservationId: wrong.id },
      });
      await checkHidden(wrong.id);
      const valid = await prisma.creditReservation.create({
        data: {
          organizationId: orgBeta.id,
          reference: "media:" + mediaStuck.id,
          credits: 1,
        },
      });
      await prisma.mediaGeneration.update({
        where: { id: mediaStuck.id },
        data: { creditReservationId: valid.id },
      });
      const linkedMedia = (
        await service.listJobs({ domain: "reservations" })
      ).items.find((r) => r.id === valid.id);
      assert.equal(linkedMedia?.linkedId, mediaStuck.id);
      assert.equal(linkedMedia?.linkedStatus, mediaStuck.state);

      // Foreign/wrong-org cursor returns empty page without exposing another tenant's rows
      const foreignCursor = await service.listJobs({
        domain: "ai",
        organizationId: orgAlpha.id,
        cursor: aiFailed.id,
      });
      assert.deepEqual(foreignCursor.items, []);
      assert.equal(foreignCursor.nextCursor, null);

      for (const filter of [
        { status: "RUNNING" },
        { onlyStuck: "true" },
        { endDate: "2026-12-05T11:00:00Z" },
      ]) {
        const page = await service.listJobs({
          domain: "ai",
          cursor: aiFailed.id,
          ...filter,
        });
        assert.equal(page.totalCount, 1);
        assert.deepEqual(page.items, []);
        assert.equal(page.nextCursor, null);
      }
      const wrongAction = await service.listAudit({
        action: "content.",
        cursor: audit1.id,
      });
      assert.equal(wrongAction.totalCount, 1);
      assert.deepEqual(wrongAction.items, []);

      const auditPage = await service.listAudit({ action: "credits." });
      assert.equal(auditPage.totalCount, 1);
      assert.equal(auditPage.items[0].id, audit1.id);
      assert.equal(auditPage.items[0].hasDetail, true);

      await assert.rejects(
        () =>
          service.listJobs({
            domain: "ai",
            organizationId: randomUUID(),
          }),
        /Organization not found/,
      );
      await assert.rejects(
        () => service.listAudit({ organizationId: randomUUID() }),
        /Organization not found/,
      );

      const allPayloads = {
        health,
        aiStuckPage,
        rendersList,
        mediaList,
        pubList,
        resList,
        auditPage,
      };
      const serialized = JSON.stringify(allPayloads);
      assert.equal(serialized.includes(secretToken), false);
      assert.deepEqual(findForbiddenPlatformOpsFields(allPayloads), []);
    });
  });
});

test("queued job analytics require explicit opt-in and consistent snapshots", () => {
  for (const value of [undefined, "", "false", "1", "TRUE", " true ", "yes"])
    assert.equal(queueAgeEnabled(value), false);
  assert.equal(queueAgeEnabled("true"), true);
  const time = "2008-02-01T00:00:00.000Z";
  assert.ok(
    queueAgeSchema.safeParse({ queued: 1, oldestCreatedAt: time }).success,
  );
  assert.ok(
    queueAgeSchema.safeParse({ queued: 0, oldestCreatedAt: null }).success,
  );
  for (const value of [
    { queued: 0, oldestCreatedAt: time },
    { queued: 1, oldestCreatedAt: null },
    { queued: 2, oldestCreatedAt: time, secret: true },
  ])
    assert.equal(queueAgeSchema.safeParse(value).success, false);
});

test("queue age preview rejects incomplete or malformed cohorts and respects the master switch", () => {
  const first = randomUUID(),
    second = randomUUID();
  const ids = first + ", " + second.toUpperCase();
  assert.equal(queueAgeEnabled("true", "", first), true);
  assert.equal(queueAgeEnabled("true", ids, second), true);
  assert.equal(queueAgeEnabled("true", ids, first), true);
  assert.equal(queueAgeEnabled("true", ids, randomUUID()), false);
  assert.equal(queueAgeEnabled("true", ids), false);
  assert.equal(queueAgeEnabled("false", ids, first), false);
  for (const invalid of [
    " ",
    "*",
    first + ",",
    first + ",bad",
    first + ",," + second,
  ])
    assert.equal(queueAgeEnabled("true", invalid, first), false);
});

test("provider rate coverage distinguishes absent rates from zero without returning costs", () => {
  assert.equal(providerPricing({}), "missing_both");
  assert.equal(providerPricing({ inputPrice: 0 }), "missing_output");
  assert.equal(providerPricing({ outputPrice: 0 }), "missing_input");
  assert.equal(providerPricing({ inputPrice: 0, outputPrice: 0 }), "complete");
});
test("daily text job caps distinguish missing, zero and invalid settings without revealing input", () => {
  assert.deepEqual(textJobLimits(undefined), {
    source: "default",
    dailyJobs: 50,
    pendingJobs: 5,
  });
  for (const raw of ["0", " 23 ", "001"]) {
    assert.deepEqual(textJobLimitsSchema.parse(textJobLimits(raw)), {
      source: "configured",
      dailyJobs: Number(raw),
      pendingJobs: 5,
    });
  }
  for (const raw of [
    "",
    " ",
    "-1",
    "1.2",
    "1e3",
    "0x10",
    "Infinity",
    "private-value",
    "9007199254740992",
  ]) {
    assert.deepEqual(textJobLimitsSchema.parse(textJobLimits(raw)), {
      source: "invalid",
      dailyJobs: 0,
      pendingJobs: 5,
    });
  }
  for (const patch of [
    { dailyJobs: 1 },
    { pendingJobs: 6 },
    { raw: "secret" },
    { source: "invalid", dailyJobs: 10 },
    { source: "configured", dailyJobs: -1 },
  ]) {
    assert.equal(
      textJobLimitsSchema.safeParse({ ...textJobLimits(undefined), ...patch })
        .success,
      false,
    );
  }
});

test("text credit settings reject invalid prices, thresholds and extra fields", () => {
  const prices = { strategy: 10000, content: 5, scene: 1 };
  const policy = { mode: "credits", prices, lowBalanceThreshold: 0 };
  assert.deepEqual(textCreditPolicySchema.parse(policy), policy);
  for (const invalid of [
    { mode: "unknown" },
    { lowBalanceThreshold: -1 },
    { lowBalanceThreshold: 1000000001 },
    { secret: "private" },
    { prices: { ...prices, scene: 0 } },
    { prices: { ...prices, strategy: 10001 } },
    { prices: { ...prices, content: 1.5 } },
    { prices: { ...prices, secret: "private" } },
  ]) {
    assert.equal(
      textCreditPolicySchema.safeParse({ ...policy, ...invalid }).success,
      false,
    );
  }
});

test("render flags report exact API opt-ins without exposing settings", () => {
  const secret = randomUUID();
  const flags = renderFlags({
    RENDER_DEVANAGARI_ENABLED: "true",
    RENDER_TAMIL_ENABLED: "false",
    RENDER_HAN_ENABLED: "TRUE",
    RENDER_HANGUL_ENABLED: secret,
    TEST_TAMIL_FONT_PATH: secret,
  });
  assert.equal(flags.Devanagari, "enabled");
  assert.equal(flags.Tamil, "disabled");
  assert.equal(flags.Bengali, "disabled");
  assert.equal(flags["CJK Han"], "invalid");
  assert.equal(flags["Korean Hangul"], "invalid");
  assert.equal(JSON.stringify(flags).includes(secret), false);
  assert.throws(() => renderFlagSchema.parse({ ...flags, Tamil: undefined }));
  assert.throws(() =>
    renderFlagSchema.parse({ ...flags, unexpected: "enabled" }),
  );
  assert.throws(() => renderFlagSchema.parse({ ...flags, Tamil: secret }));
});

test("request cap report respects routing overrides, unset limits, zero and invalid settings", () => {
  const secret = randomUUID();
  const env = {
    AI_MAX_REQUEST_USD: "0.012",
    AI_MAX_REQUEST_USD_FREE: "0",
    AI_MAX_REQUEST_USD_STARTER: "",
    AI_MAX_REQUEST_USD_GROWTH: secret,
    AI_MAX_REQUEST_USD_SELF_HOSTED: "1e-8",
  };
  const caps = textRequestCapsSchema.parse(textRequestCaps(env));
  assert.deepEqual(caps.free, { source: "plan", amount: 0 });
  assert.deepEqual(caps.starter, { source: "global", amount: 0.012 });
  assert.deepEqual(caps.growth, { source: "invalid" });
  assert.throws(() => routingOptionsFromEnv("growth", env));
  assert.deepEqual(caps.self_hosted, { source: "plan", amount: 1e-8 });
  assert.deepEqual(textRequestCaps({}).free, { source: "unset" });
  assert.deepEqual(textRequestCaps({ AI_MAX_REQUEST_USD: "-1" }).free, {
    source: "invalid",
  });
  assert.ok(!JSON.stringify(caps).includes(secret));
  for (const bad of [
    { source: "plan", amount: -1 },
    { source: "invalid", amount: 0 },
    { source: "global", amount: Infinity },
    { source: "unset", raw: secret },
  ])
    assert.throws(() => textRequestCapsSchema.parse({ ...caps, free: bad }));
});

test("billing status shares Stripe validation, separates the test webhook and exposes only state", () => {
  const env = {
    STRIPE_MODE: "test",
    STRIPE_SECRET_KEY: "sk_test_private",
    STRIPE_WEBHOOK_SECRET: "whsec_privatevalue123",
    STRIPE_PRICE_STARTER: "price_privateA",
    STRIPE_PRICE_GROWTH: "price_privateB",
    STRIPE_API_BASE_URL: "http://127.0.0.1:6789",
    BILLING_WEBHOOK_SECRET: "x".repeat(32),
  };
  const status = (config: Record<string, string>) =>
    billingIntegrationStatusSchema.parse(billingIntegrationStatus(config));
  assert.deepEqual(status({}), {
    stripe: "disabled",
    loopback: false,
    testWebhook: "disabled",
  });
  assert.deepEqual(status(env), {
    stripe: "test",
    loopback: true,
    testWebhook: "configured",
  });
  assert.deepEqual(
    status({
      ...env,
      STRIPE_API_BASE_URL: "",
      STRIPE_MODE: "live",
      STRIPE_SECRET_KEY: "sk_live_fixture",
      BILLING_WEBHOOK_SECRET: "x".repeat(31),
    }),
    { stripe: "live", loopback: false, testWebhook: "invalid" },
  );
  for (const override of [
    { STRIPE_MODE: "unexpected" },
    { STRIPE_MODE: "live" },
    { STRIPE_WEBHOOK_SECRET: "bad" },
    { STRIPE_PRICE_STARTER: env.STRIPE_PRICE_GROWTH },
    { NODE_ENV: "production" },
    { STRIPE_API_BASE_URL: "invalid" },
  ]) {
    assert.deepEqual(status({ ...env, ...override }), {
      stripe: "invalid",
      loopback: false,
      testWebhook: "configured",
    });
  }
  assert.throws(() =>
    billingIntegrationStatusSchema.parse({ ...status(env), key: "hidden" }),
  );
  assert.throws(() =>
    billingIntegrationStatusSchema.parse({ ...status({}), loopback: true }),
  );
});
