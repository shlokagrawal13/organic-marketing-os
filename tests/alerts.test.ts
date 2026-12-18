import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ALERT_SIGNAL_IDS,
  canViewFinancialAlerts,
  evaluateSpendSpikeSignal,
  findForbiddenAlertFields,
  serializeAlertsCsvReport,
} from "../packages/core/alerts";
import { AlertsService } from "../dist/apps/api/src/alerts";

describe("ALERTS-01A/B Core & PostgreSQL Workspace Alerts", () => {
  test("spend spike evaluator keeps AI estimates separate from media actuals, avoids zero-baseline division, and surfaces unknown cost", () => {
    const spike = evaluateSpendSpikeSignal({
      recentAiUsd: 4.5,
      recentAiEvents: 10,
      recentAiPricedEvents: 10,
      baseline7dAiUsd: 7.0, // $1.00/day -> 4.5x
      baseline7dAiDaysWithData: 7,
      recentMediaActualUsd: 0.1,
      recentMediaEvents: 1,
      baseline7dMediaActualUsd: 7.0,
    });
    assert.equal(spike.unusual, true);
    assert.equal(spike.hasUnknownCost, false);
    assert.equal(spike.aiRatio, 4.5);

    const zeroBaselineUnknown = evaluateSpendSpikeSignal({
      recentAiUsd: null,
      recentAiEvents: 4,
      recentAiPricedEvents: 0,
      baseline7dAiUsd: null,
      baseline7dAiDaysWithData: 0,
      recentMediaActualUsd: null,
      recentMediaEvents: 0,
      baseline7dMediaActualUsd: null,
    });
    assert.equal(zeroBaselineUnknown.unusual, false);
    assert.equal(zeroBaselineUnknown.hasUnknownCost, true);
    assert.equal(zeroBaselineUnknown.aiRatio, null);
    assert.ok(zeroBaselineUnknown.reason.includes("unknown"));

    assert.equal(canViewFinancialAlerts("OWNER"), true);
    assert.equal(canViewFinancialAlerts("ADMIN"), true);
    assert.equal(canViewFinancialAlerts("ANALYST"), true);
    assert.equal(canViewFinancialAlerts("EDITOR"), false);
    assert.equal(canViewFinancialAlerts("CREATOR"), false);
    assert.equal(canViewFinancialAlerts("CLIENT"), false);
  });

  test("alerts CSV serializer blocks forbidden secrets and neutralizes CWE-1236 formula injection", () => {
    const csv = serializeAlertsCsvReport({
      generatedAt: "2026-12-18T08:30:00.000Z",
      role: "OWNER",
      lookbackHours: 24,
      activeCount: 1,
      restrictedCount: 0,
      alerts: [
        {
          id: "PUBLISHING_FAILED",
          title: "Publishing failed",
          severity: "CRITICAL",
          state: "ACTIVE",
          financialRestricted: false,
          count: 2,
          summary: '=SUM(A1:A2), "quoted"\nहिंदी',
          remediation: "Review attempts",
          source: "PublicationAttempt",
          checkedAt: "2026-12-18T08:30:00.000Z",
          details: {},
        },
      ],
    });
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes('"\'=SUM(A1:A2), ""quoted""\nहिंदी"'));

    assert.throws(() =>
      serializeAlertsCsvReport({
        generatedAt: "2026-12-18T08:30:00.000Z",
        role: "OWNER",
        lookbackHours: 24,
        activeCount: 0,
        restrictedCount: 0,
        alerts: [
          {
            id: "CREDITS_LOW",
            title: "Credits low",
            severity: "INFO",
            state: "CLEAR",
            financialRestricted: true,
            count: 50,
            summary: "ok",
            remediation: "none",
            source: "CreditAccount",
            checkedAt: "2026-12-18T08:30:00.000Z",
            details: { rawPrompt: "secret leak" } as any,
          },
        ],
      }),
    );

    assert.deepEqual(findForbiddenAlertFields({ alerts: [] }), []);
  });

  describe("PostgreSQL AlertsService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;

    before(async () => {
      pg = await PGlite.create();
      for (const migration of applicationMigrations(
        fileURLToPath(new URL("..", import.meta.url)),
      )) {
        await pg.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db: pg,
        host: "127.0.0.1",
        port: 0,
      });
      await socketServer.start();
      const rawUrl = socketServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      prisma = new PrismaClient({ datasources: { db: { url: connUrl } } });
      await prisma.$connect();
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((r) => setTimeout(r, 100));
      await socketServer?.stop();
      await new Promise((r) => setTimeout(r, 50));
      await pg?.close();
    });

    test("evaluates all 8 signals with tenant isolation and restricts financial alerts for CREATOR", async () => {
      const cacheState = new Map<string, string>();
      const fakeCache = {
        client: {
          ping: async () => "PONG",
          get: async (key: string) => cacheState.get(key) ?? null,
        },
      };
      const service = new AlertsService(prisma as any, fakeCache as any);

      const user = await prisma.user.create({
        data: {
          name: "Alerts Unit User",
          email: "alerts-unit@example.test",
          passwordHash: "scrypt:unit:alerts",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Alerts Alpha" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Alerts Beta" },
      });

      const connAlpha = await prisma.socialConnection.create({
        data: {
          organizationId: orgAlpha.id,
          provider: "YOUTUBE",
          externalAccountId: "yt-alerts-alpha",
          accountLabel: "Alpha Channel",
          scopes: ["upload"],
          accessTokenCiphertext: "enc-access-topsecret",
          refreshPendingAt: new Date(),
        },
      });
      const contentAlpha = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Video Alpha",
          platform: "YOUTUBE",
          format: "SHORT",
          status: "APPROVED",
          createdBy: user.id,
        },
      });
      const intentAlpha = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: {},
          requestKey: `intent-${randomUUID()}`,
          requestHash: "hash-a",
          createdBy: user.id,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: intentAlpha.id,
          connectionId: connAlpha.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          requestKey: `att-${randomUUID()}`,
          requestHash: "hash-att",
          status: "REJECTED",
        },
      });

      // Stale running render (> 60s old heartbeat) -> RENDERING_STUCK + SYSTEM_HEALTH_PROBLEM
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: contentAlpha.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: `rend-${randomUUID()}`,
          requestHash: "hash-r",
          snapshot: {},
          options: {},
          status: "RUNNING",
          totalScenes: 1,
          heartbeatAt: new Date(Date.now() - 180_000),
        },
      });

      // Low credit account
      await prisma.creditAccount.create({
        data: {
          organizationId: orgAlpha.id,
          available: 5,
          reserved: 0,
        },
      });

      // Past-due subscription
      await prisma.billingPlan.upsert({
        where: { id: "starter" },
        update: {},
        create: {
          id: "starter",
          name: "Starter",
          monthlyCredits: 100,
        },
      });
      await prisma.billingSubscription.create({
        data: {
          organizationId: orgAlpha.id,
          planId: "starter",
          provider: "stripe",
          status: "PAST_DUE",
        },
      });

      // Unusual AI spend: $3.00 in last 24h vs $1.40 across prior 7d ($0.20/day -> 15x!)
      const now = Date.now();
      const aiRecentId = randomUUID();
      const aiBaseId = randomUUID();
      await prisma.aIJob.createMany({
        data: [
          {
            id: aiRecentId,
            organizationId: orgAlpha.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `k1-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(now - 2 * 60 * 60 * 1000),
          },
          {
            id: aiBaseId,
            organizationId: orgAlpha.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `k2-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(now - 3 * 24 * 60 * 60 * 1000),
          },
        ],
      });
      await prisma.aIUsage.createMany({
        data: [
          {
            organizationId: orgAlpha.id,
            jobId: aiRecentId,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "premium",
            estimatedCostUsd: 3.0,
            latencyMs: 500,
            success: true,
            createdAt: new Date(now - 2 * 60 * 60 * 1000),
          },
          {
            organizationId: orgAlpha.id,
            jobId: aiBaseId,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "premium",
            estimatedCostUsd: 1.4,
            latencyMs: 500,
            success: true,
            createdAt: new Date(now - 3 * 24 * 60 * 60 * 1000),
          },
        ],
      });

      const ownerAlerts = await service.getAlerts(orgAlpha.id, "OWNER", {});
      assert.equal(ownerAlerts.alerts.length, ALERT_SIGNAL_IDS.length);
      const byId = Object.fromEntries(ownerAlerts.alerts.map((a) => [a.id, a]));

      assert.equal(byId.PUBLISHING_FAILED.state, "ACTIVE");
      assert.equal(byId.PROVIDER_UNAVAILABLE.state, "ACTIVE");
      assert.equal(byId.CREDITS_LOW.state, "ACTIVE");
      assert.equal(byId.PAYMENT_FAILED.state, "ACTIVE");
      assert.equal(byId.RENDERING_STUCK.state, "ACTIVE");
      assert.equal(byId.ANALYTICS_SYNC_FAILED.state, "UNAVAILABLE");
      assert.equal(byId.UNUSUAL_API_SPEND.state, "ACTIVE");
      assert.equal(byId.SYSTEM_HEALTH_PROBLEM.state, "ACTIVE");
      assert.equal(ownerAlerts.summary.activeCount, 7);
      assert.ok(!JSON.stringify(ownerAlerts).includes("enc-access-topsecret"));

      // CREATOR receives RESTRICTED financial alerts with no dollar or credit amounts
      const creatorAlerts = await service.getAlerts(orgAlpha.id, "CREATOR", {});
      const creatorById = Object.fromEntries(
        creatorAlerts.alerts.map((a) => [a.id, a]),
      );
      assert.equal(creatorById.CREDITS_LOW.state, "RESTRICTED");
      assert.equal(creatorById.CREDITS_LOW.count, null);
      assert.equal(creatorById.PAYMENT_FAILED.state, "RESTRICTED");
      assert.equal(creatorById.UNUSUAL_API_SPEND.state, "RESTRICTED");
      assert.ok(!JSON.stringify(creatorAlerts).includes("PAST_DUE"));

      // Clean Beta workspace sees zero Alpha alerts
      const betaAlerts = await service.getAlerts(orgBeta.id, "OWNER", {});
      assert.equal(betaAlerts.summary.activeCount, 0);
    });
  });
});
