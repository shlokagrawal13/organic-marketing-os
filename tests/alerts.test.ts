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
    assert.equal(zeroBaselineUnknown.state, "UNAVAILABLE");
    assert.equal(zeroBaselineUnknown.hasUnknownCost, true);
    assert.equal(zeroBaselineUnknown.recentAiCoverage, "UNAVAILABLE");
    assert.equal(zeroBaselineUnknown.baselineAiCoverage, "KNOWN_ZERO");
    assert.equal(zeroBaselineUnknown.aiRatio, null);
    assert.ok(zeroBaselineUnknown.reason.includes("unavailable"));

    // Known $0.00 across all windows -> CLEAR
    const knownZeroAll = evaluateSpendSpikeSignal({
      recentAiUsd: 0,
      recentAiEvents: 0,
      recentAiPricedEvents: 0,
      baseline7dAiUsd: 0,
      baseline7dAiEvents: 0,
      baseline7dAiPricedEvents: 0,
      baseline7dAiDaysWithData: 0,
      recentMediaActualUsd: 0,
      recentMediaEvents: 0,
      recentMediaPricedEvents: 0,
      baseline7dMediaActualUsd: 0,
      baseline7dMediaEvents: 0,
      baseline7dMediaPricedEvents: 0,
    });
    assert.equal(knownZeroAll.state, "CLEAR");
    assert.equal(knownZeroAll.hasUnknownCost, false);
    assert.equal(knownZeroAll.recentAiCoverage, "KNOWN_ZERO");

    // Partial/null baseline AI or nullable Media actualCostUsd must stay UNAVAILABLE (never CLEAR or bogus ACTIVE spike)
    const partialBaselineAi = evaluateSpendSpikeSignal({
      recentAiUsd: 1.0,
      recentAiEvents: 2,
      recentAiPricedEvents: 2,
      baseline7dAiUsd: 0.7,
      baseline7dAiEvents: 5,
      baseline7dAiPricedEvents: 2,
      baseline7dAiDaysWithData: 1,
      recentMediaActualUsd: null,
      recentMediaEvents: 0,
      recentMediaPricedEvents: 0,
      baseline7dMediaActualUsd: null,
      baseline7dMediaEvents: 0,
      baseline7dMediaPricedEvents: 0,
    });
    assert.equal(partialBaselineAi.unusual, false);
    assert.equal(partialBaselineAi.state, "UNAVAILABLE");
    assert.equal(partialBaselineAi.hasUnknownCost, true);
    assert.equal(partialBaselineAi.baselineAiCoverage, "PARTIAL");

    const partialRecentMedia = evaluateSpendSpikeSignal({
      recentAiUsd: null,
      recentAiEvents: 0,
      recentAiPricedEvents: 0,
      baseline7dAiUsd: null,
      baseline7dAiEvents: 0,
      baseline7dAiPricedEvents: 0,
      baseline7dAiDaysWithData: 0,
      recentMediaActualUsd: 4.0,
      recentMediaEvents: 3,
      recentMediaPricedEvents: 1,
      baseline7dMediaActualUsd: 3.5,
      baseline7dMediaEvents: 4,
      baseline7dMediaPricedEvents: 4,
    });
    assert.equal(partialRecentMedia.unusual, false);
    assert.equal(partialRecentMedia.state, "UNAVAILABLE");
    assert.equal(partialRecentMedia.hasUnknownCost, true);
    assert.equal(partialRecentMedia.recentMediaCoverage, "PARTIAL");

    // Preserve valid spike in an independently complete source while the other stream is partial/null
    const independentCompleteMediaSpike = evaluateSpendSpikeSignal({
      recentAiUsd: 0.2,
      recentAiEvents: 3,
      recentAiPricedEvents: 1,
      baseline7dAiUsd: 0.5,
      baseline7dAiEvents: 2,
      baseline7dAiPricedEvents: 2,
      baseline7dAiDaysWithData: 1,
      recentMediaActualUsd: 4.0,
      recentMediaEvents: 2,
      recentMediaPricedEvents: 2,
      baseline7dMediaActualUsd: 7.0, // $1.00/day -> 4x complete spike
      baseline7dMediaEvents: 7,
      baseline7dMediaPricedEvents: 7,
    });
    assert.equal(independentCompleteMediaSpike.unusual, true);
    assert.equal(independentCompleteMediaSpike.state, "ACTIVE");
    assert.equal(independentCompleteMediaSpike.hasUnknownCost, true);
    assert.equal(independentCompleteMediaSpike.mediaRatio, 4);

    // Zero baseline with positive recent complete spend stays UNAVAILABLE (no invented ratio / no unsupported CLEAR)
    const zeroBasePositiveRecent = evaluateSpendSpikeSignal({
      recentAiUsd: 2.5,
      recentAiEvents: 4,
      recentAiPricedEvents: 4,
      baseline7dAiUsd: 0,
      baseline7dAiEvents: 0,
      baseline7dAiPricedEvents: 0,
      baseline7dAiDaysWithData: 0,
      recentMediaActualUsd: 0,
      recentMediaEvents: 0,
      recentMediaPricedEvents: 0,
      baseline7dMediaActualUsd: 0,
      baseline7dMediaEvents: 0,
      baseline7dMediaPricedEvents: 0,
    });
    assert.equal(zeroBasePositiveRecent.unusual, false);
    assert.equal(zeroBasePositiveRecent.state, "UNAVAILABLE");
    assert.equal(zeroBasePositiveRecent.aiRatio, null);

    // Unrounded threshold comparison BEFORE display rounding:
    // dailyBaseline = 0.25005, recent = 0.499 -> ratio = 1.9956 (<2), delta = 0.24895 (<0.25) -> CLEAR
    const justBelowThreshold = evaluateSpendSpikeSignal({
      recentAiUsd: 0.499,
      recentAiEvents: 1,
      recentAiPricedEvents: 1,
      baseline7dAiUsd: 1.75035,
      baseline7dAiEvents: 7,
      baseline7dAiPricedEvents: 7,
      baseline7dAiDaysWithData: 7,
      recentMediaActualUsd: 0,
      recentMediaEvents: 0,
      recentMediaPricedEvents: 0,
      baseline7dMediaActualUsd: 0,
      baseline7dMediaEvents: 0,
      baseline7dMediaPricedEvents: 0,
    });
    assert.equal(justBelowThreshold.unusual, false);
    assert.equal(justBelowThreshold.state, "CLEAR");
    assert.equal(justBelowThreshold.aiRatio, 2); // Rounded display shows 2, yet unrounded guard stayed CLEAR!

    const justAboveThreshold = evaluateSpendSpikeSignal({
      recentAiUsd: 0.5002,
      recentAiEvents: 1,
      recentAiPricedEvents: 1,
      baseline7dAiUsd: 1.75,
      baseline7dAiEvents: 7,
      baseline7dAiPricedEvents: 7,
      baseline7dAiDaysWithData: 7,
      recentMediaActualUsd: 0,
      recentMediaEvents: 0,
      recentMediaPricedEvents: 0,
      baseline7dMediaActualUsd: 0,
      baseline7dMediaEvents: 0,
      baseline7dMediaPricedEvents: 0,
    });
    assert.equal(justAboveThreshold.unusual, true);
    assert.equal(justAboveThreshold.state, "ACTIVE");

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

      // Malformed and far-future timestamps must not mask a real render backlog.
      cacheState.set("render:heartbeat", String(Date.now() + 3600000));
      cacheState.set("worker:heartbeat", "1e100");
      cacheState.set("media-generation:heartbeat", String(Date.now()));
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
      assert.equal(byId.SYSTEM_HEALTH_PROBLEM.details.renderWorkerAlive, false);
      assert.equal(byId.SYSTEM_HEALTH_PROBLEM.details.textWorkerAlive, false);
      assert.equal(byId.SYSTEM_HEALTH_PROBLEM.details.mediaWorkerAlive, true);
      cacheState.clear();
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

    test("pins nonoverlapping upper bounds (excluding future rows), tracks baseline/media nullable costs, and preserves independent complete spikes", async () => {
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
          name: "Boundary Alerts User",
          email: `alerts-bnd-${randomUUID()}@example.test`,
          passwordHash: "scrypt:unit:bnd",
          verifiedAt: new Date(),
        },
      });
      const orgMixed = await prisma.organization.create({
        data: { name: "Alerts Mixed Cost Org" },
      });
      const orgIndependent = await prisma.organization.create({
        data: { name: "Alerts Independent Spike Org" },
      });
      const orgNear = await prisma.organization.create({
        data: { name: "Alerts Near Threshold Org" },
      });

      const baseNow = Date.now();
      // Future AI & Media rows (+2h) must be excluded by createdAt < now; old rows (-9d) excluded by baseline >= now-8d
      const aiFutureJob = randomUUID();
      const aiOldJob = randomUUID();
      const aiBaseNullJob = randomUUID();
      await prisma.aIJob.createMany({
        data: [
          {
            id: aiFutureJob,
            organizationId: orgMixed.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `fut-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(baseNow + 2 * 60 * 60 * 1000),
          },
          {
            id: aiOldJob,
            organizationId: orgMixed.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `old-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(baseNow - 9 * 24 * 60 * 60 * 1000),
          },
          {
            id: aiBaseNullJob,
            organizationId: orgMixed.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `nullb-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(baseNow - 3 * 24 * 60 * 60 * 1000),
          },
        ],
      });
      await prisma.aIUsage.createMany({
        data: [
          {
            organizationId: orgMixed.id,
            jobId: aiFutureJob,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "premium",
            estimatedCostUsd: 999.0,
            latencyMs: 100,
            success: true,
            createdAt: new Date(baseNow + 2 * 60 * 60 * 1000),
          },
          {
            organizationId: orgMixed.id,
            jobId: aiOldJob,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "premium",
            estimatedCostUsd: 50.0,
            latencyMs: 100,
            success: true,
            createdAt: new Date(baseNow - 9 * 24 * 60 * 60 * 1000),
          },
          {
            organizationId: orgMixed.id,
            jobId: aiBaseNullJob,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "premium",
            estimatedCostUsd: null,
            latencyMs: 100,
            success: true,
            createdAt: new Date(baseNow - 3 * 24 * 60 * 60 * 1000),
          },
        ],
      });
      // Nullable MediaGeneration: 1 priced ($2) + 1 unpriced (null) in recent window, plus 1 future ($500) excluded
      await prisma.mediaGeneration.createMany({
        data: [
          {
            organizationId: orgMixed.id,
            actorId: user.id,
            requestKey: `mg-rec-priced-${randomUUID()}`,
            requestHash: "h1",
            request: { kind: "image" },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 2.0,
            actualCostUsd: 2.0,
            quotedCredits: 1,
            createdAt: new Date(baseNow - 60 * 60 * 1000),
          },
          {
            organizationId: orgMixed.id,
            actorId: user.id,
            requestKey: `mg-rec-null-${randomUUID()}`,
            requestHash: "h2",
            request: { kind: "image" },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 1.0,
            actualCostUsd: null,
            quotedCredits: 1,
            createdAt: new Date(baseNow - 2 * 60 * 60 * 1000),
          },
          {
            organizationId: orgMixed.id,
            actorId: user.id,
            requestKey: `mg-future-${randomUUID()}`,
            requestHash: "h3",
            request: { kind: "image" },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 500.0,
            actualCostUsd: 500.0,
            quotedCredits: 10,
            createdAt: new Date(baseNow + 2 * 60 * 60 * 1000),
          },
        ],
      });

      const mixedAlerts = await service.getAlerts(orgMixed.id, "OWNER", {});
      const mixedSpend = mixedAlerts.alerts.find(
        (a) => a.id === "UNUSUAL_API_SPEND",
      )!;
      assert.equal(mixedSpend.state, "UNAVAILABLE");
      assert.equal(mixedSpend.details.recentAiEvents24h, 0);
      assert.equal(mixedSpend.details.baseline7dAiEvents, 1);
      assert.equal(mixedSpend.details.baseline7dAiPricedEvents, 0);
      assert.equal(mixedSpend.details.baseline7dAiCoverage, "UNAVAILABLE");
      assert.equal(mixedSpend.details.recentMediaEvents24h, 2);
      assert.equal(mixedSpend.details.recentMediaPricedEvents24h, 1);
      assert.equal(mixedSpend.details.recentMediaCoverage, "PARTIAL");
      assert.equal(mixedSpend.details.recentMediaActualUsd24h, 2);

      // orgIndependent: AI has null/partial gap, while Media settlement is completely priced & spikes (4.00 vs 7.00/7=1.00) -> ACTIVE!
      const aiPartialJob = randomUUID();
      await prisma.aIJob.create({
        data: {
          id: aiPartialJob,
          organizationId: orgIndependent.id,
          actorId: user.id,
          task: "SCRIPT",
          input: {},
          requestKey: `part-${randomUUID()}`,
          status: "SUCCEEDED",
          createdAt: new Date(baseNow - 60 * 60 * 1000),
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgIndependent.id,
          jobId: aiPartialJob,
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "standard",
          estimatedCostUsd: null,
          latencyMs: 100,
          success: true,
          createdAt: new Date(baseNow - 60 * 60 * 1000),
        },
      });
      await prisma.mediaGeneration.createMany({
        data: [
          {
            organizationId: orgIndependent.id,
            actorId: user.id,
            requestKey: `mg-ind-rec-${randomUUID()}`,
            requestHash: "hi1",
            request: { kind: "image" },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 4.0,
            actualCostUsd: 4.0,
            quotedCredits: 2,
            createdAt: new Date(baseNow - 60 * 60 * 1000),
          },
          {
            organizationId: orgIndependent.id,
            actorId: user.id,
            requestKey: `mg-ind-base-${randomUUID()}`,
            requestHash: "hi2",
            request: { kind: "image" },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 7.0,
            actualCostUsd: 7.0,
            quotedCredits: 2,
            createdAt: new Date(baseNow - 4 * 24 * 60 * 60 * 1000),
          },
        ],
      });

      const indAlerts = await service.getAlerts(
        orgIndependent.id,
        "ANALYST",
        {},
      );
      const indSpend = indAlerts.alerts.find(
        (a) => a.id === "UNUSUAL_API_SPEND",
      )!;
      assert.equal(indSpend.state, "ACTIVE");
      assert.equal(indSpend.severity, "WARNING");
      assert.equal(indSpend.details.mediaBaselineRatio, 4);
      assert.equal(indSpend.details.hasUnknownCost, true);

      // orgNear: unrounded ratio < 2 despite 2dp rounding to 2.00 stays CLEAR; baseline vs recent boundary non-overlapping (-23h vs -25h)
      const jobRec = randomUUID();
      const jobBase = randomUUID();
      await prisma.aIJob.createMany({
        data: [
          {
            id: jobRec,
            organizationId: orgNear.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `near-r-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(baseNow - 23 * 60 * 60 * 1000),
          },
          {
            id: jobBase,
            organizationId: orgNear.id,
            actorId: user.id,
            task: "SCRIPT",
            input: {},
            requestKey: `near-b-${randomUUID()}`,
            status: "SUCCEEDED",
            createdAt: new Date(baseNow - 25 * 60 * 60 * 1000),
          },
        ],
      });
      await prisma.aIUsage.createMany({
        data: [
          {
            organizationId: orgNear.id,
            jobId: jobRec,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "standard",
            estimatedCostUsd: 0.499,
            latencyMs: 100,
            success: true,
            createdAt: new Date(baseNow - 23 * 60 * 60 * 1000),
          },
          {
            organizationId: orgNear.id,
            jobId: jobBase,
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "standard",
            estimatedCostUsd: 1.75035,
            latencyMs: 100,
            success: true,
            createdAt: new Date(baseNow - 25 * 60 * 60 * 1000),
          },
        ],
      });
      const nearAlerts = await service.getAlerts(orgNear.id, "OWNER", {});
      const nearSpend = nearAlerts.alerts.find(
        (a) => a.id === "UNUSUAL_API_SPEND",
      )!;
      assert.equal(nearSpend.state, "CLEAR");
      assert.equal(nearSpend.details.recentAiEvents24h, 1);
      assert.equal(nearSpend.details.baseline7dAiEvents, 1);
      assert.equal(nearSpend.details.aiBaselineRatio, 2);
    });
  });
});
