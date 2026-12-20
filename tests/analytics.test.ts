import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_CSV_HEADERS,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  DEFAULT_ANALYTICS_TAKE,
  DEFAULT_ANALYTICS_TREND_DAYS,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  MAX_ANALYTICS_TAKE,
  MAX_ANALYTICS_TREND_DAYS,
  PUBLICATION_COHORT_DEFINITION,
  PUBLICATION_OUTCOME_FILTERS,
  PUBLICATION_PLATFORMS_CSV_HEADERS,
  aggregateAiUsageGroups,
  aggregateAiUsageRows,
  buildCreatedAtFilter,
  classifyAiCostStatus,
  compareTrendMetric,
  computeRatePercent,
  findForbiddenAnalyticsFields,
  formatCsvRow,
  parseAnalyticsAiUsageTrendsQuery,
  parseAnalyticsCampaignsQuery,
  parseAnalyticsDrilldownQuery,
  parseAnalyticsPublicationPlatformsQuery,
  parseAnalyticsTrendsQuery,
  parseAnalyticsWindowQuery,
  parseCampaignAnalyticsLookup,
  resolveAnalyticsTrendWindow,
  roundUsd,
  sanitizeCsvCell,
  sanitizePublicationOutcomeCode,
  serializeAnalyticsCsvReport,
  serializePublicationPlatformsCsv,
} from "../packages/core/analytics";
import { AnalyticsService } from "../dist/apps/api/src/analytics";

describe("ANALYTICS-01A Workspace Analytics - Unit & DB Contracts", () => {
  test("query parsers validate ISO-8601 offsets, date ordering, pagination bounds, domain statuses, and strict keys", () => {
    const emptyWindow = parseAnalyticsWindowQuery({});
    assert.equal(emptyWindow.startDate, undefined);
    assert.equal(emptyWindow.endDate, undefined);

    const validWindow = parseAnalyticsWindowQuery({
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-10T23:59:59.000Z",
    });
    assert.equal(validWindow.startDate, "2026-12-01T00:00:00.000Z");
    assert.ok(buildCreatedAtFilter(validWindow)?.gte instanceof Date);
    assert.ok(buildCreatedAtFilter(validWindow)?.lte instanceof Date);

    assert.throws(() => parseAnalyticsWindowQuery({ startDate: "2026-12-01" }));
    assert.throws(() =>
      parseAnalyticsWindowQuery({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsWindowQuery({
        startDate: "2026-12-01T00:00:00Z",
        extra: "bad",
      }),
    );

    const campaignsDefault = parseAnalyticsCampaignsQuery({});
    assert.equal(campaignsDefault.take, DEFAULT_ANALYTICS_TAKE);
    assert.throws(() => parseAnalyticsCampaignsQuery({ take: "0" }));
    assert.throws(() =>
      parseAnalyticsCampaignsQuery({ take: String(MAX_ANALYTICS_TAKE + 1) }),
    );
    assert.throws(() => parseAnalyticsCampaignsQuery({ cursor: "not-a-uuid" }));
    const exactCampId = "00000000-0000-4000-8000-000000000002";
    const campaignLookupQuery = parseAnalyticsCampaignsQuery({
      campaignId: exactCampId,
      take: "1",
    });
    assert.equal(campaignLookupQuery.campaignId, exactCampId);
    assert.equal(campaignLookupQuery.take, 1);
    assert.throws(() =>
      parseAnalyticsCampaignsQuery({ campaignId: "not-a-uuid" }),
    );
    assert.throws(() =>
      parseAnalyticsCampaignsQuery({ campaignId: exactCampId, extra: "bad" }),
    );

    const validCampaignItem = {
      id: exactCampId,
      name: "Spring Launch",
      goal: "Awareness",
      audience: "Creators",
      startsAt: null,
      endsAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      contentTotal: 2,
      statusCounts: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
      approvalRatePercent: 50,
      publicationIntentCount: 1,
      confirmedPublicationCount: 1,
    };
    const validLookup = parseCampaignAnalyticsLookup(
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: null,
        items: [validCampaignItem],
      },
      exactCampId,
    );
    assert.equal(validLookup.status, "ok");
    if (validLookup.status === "ok") {
      assert.equal(validLookup.campaign?.id, exactCampId);
    }
    for (const invalid of [
      { take: 2 },
      { window: { startDate: validCampaignItem.createdAt, endDate: null } },
      { items: [{ ...validCampaignItem, approvalRatePercent: 100 }] },
    ]) {
      assert.equal(
        parseCampaignAnalyticsLookup(
          {
            readOnly: true,
            externalAnalyticsAvailable: false,
            window: { startDate: null, endDate: null },
            totalCount: 1,
            take: 1,
            nextCursor: null,
            items: [validCampaignItem],
            ...invalid,
          },
          exactCampId,
        ).status,
        "invalid",
      );
    }
    const emptyLookup = parseCampaignAnalyticsLookup(
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 0,
        take: 1,
        nextCursor: null,
        items: [],
      },
      exactCampId,
    );
    assert.deepEqual(emptyLookup, {
      status: "ok",
      campaign: null,
      window: { startDate: null, endDate: null },
    });
    for (const badLookup of [
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: null,
        items: [{ ...validCampaignItem, id: randomUUID() }],
      },
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 2,
        take: 1,
        nextCursor: null,
        items: [validCampaignItem],
      },
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: exactCampId,
        items: [validCampaignItem],
      },
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: null,
        items: [{ ...validCampaignItem, contentTotal: 9 }],
      },
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: null,
        items: [{ ...validCampaignItem, confirmedPublicationCount: 2 }],
      },
      {
        readOnly: true,
        externalAnalyticsAvailable: false,
        window: { startDate: null, endDate: null },
        totalCount: 1,
        take: 1,
        nextCursor: null,
        items: [{ ...validCampaignItem, hook: "secret" }],
      },
    ]) {
      assert.equal(
        parseCampaignAnalyticsLookup(badLookup, exactCampId).status,
        "invalid",
      );
    }

    const validDrilldown = parseAnalyticsDrilldownQuery({
      domain: "content",
      status: "APPROVED",
      campaignId: "00000000-0000-4000-8000-000000000001",
      take: "10",
    });
    assert.equal(validDrilldown.domain, "content");
    assert.equal(validDrilldown.status, "APPROVED");
    assert.equal(validDrilldown.take, 10);

    assert.throws(() =>
      parseAnalyticsDrilldownQuery({ domain: "content", status: "SUCCEEDED" }),
    );
    assert.throws(() =>
      parseAnalyticsDrilldownQuery({ domain: "ai", status: "APPROVED" }),
    );
    assert.throws(() =>
      parseAnalyticsDrilldownQuery({
        domain: "renders",
        campaignId: "00000000-0000-4000-8000-000000000001",
      }),
    );
    assert.throws(() =>
      parseAnalyticsDrilldownQuery({ domain: "unknown" as any }),
    );
  });

  test("rate, USD rounding, AI usage aggregation, and forbidden-field scanner work deterministically", () => {
    assert.equal(computeRatePercent(0, 0), null);
    assert.equal(computeRatePercent(2, 3), 66.7);
    assert.equal(roundUsd(0.1 + 0.2), 0.3);

    const agg = aggregateAiUsageRows([
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "premium",
        inputTokens: 1000,
        outputTokens: 500,
        estimatedCostUsd: 0.0125,
        latencyMs: 900,
        success: true,
        fallback: false,
        unknownOutcome: false,
      },
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "premium",
        inputTokens: 400,
        outputTokens: 0,
        estimatedCostUsd: 0.005,
        latencyMs: 1100,
        success: false,
        fallback: true,
        unknownOutcome: true,
      },
      {
        provider: "anthropic",
        model: "claude-sonnet",
        qualityTier: "standard",
        inputTokens: 600,
        outputTokens: 300,
        estimatedCostUsd: 0.004,
        latencyMs: 700,
        success: true,
        fallback: false,
        unknownOutcome: false,
      },
    ]);

    assert.equal(agg.totals.events, 3);
    assert.equal(agg.totals.succeeded, 2);
    assert.equal(agg.totals.failed, 1);
    assert.equal(agg.totals.fallbackCount, 1);
    assert.equal(agg.totals.unknownOutcomeCount, 1);
    assert.equal(agg.totals.inputTokens, 2000);
    assert.equal(agg.totals.outputTokens, 800);
    assert.equal(agg.totals.estimatedCostUsd, 0.0215);
    assert.equal(agg.totals.avgLatencyMs, 900);
    assert.equal(agg.byProviderModel[0].provider, "openai");
    assert.equal(agg.byProviderModel[0].events, 2);
    assert.equal(agg.byProviderModel[1].provider, "anthropic");

    const weighted = aggregateAiUsageGroups([
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "premium",
        success: true,
        fallback: false,
        unknownOutcome: false,
        events: 2,
        inputTokens: 2000,
        outputTokens: 1000,
        estimatedCostUsd: 0.025,
        totalLatencyMs: 1800,
      },
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "premium",
        success: false,
        fallback: true,
        unknownOutcome: true,
        events: 1,
        inputTokens: 400,
        outputTokens: 0,
        estimatedCostUsd: 0.005,
        totalLatencyMs: 1100,
      },
    ]);
    assert.equal(weighted.totals.events, 3);
    assert.equal(weighted.totals.succeeded, 2);
    assert.equal(weighted.totals.failed, 1);
    assert.equal(weighted.totals.fallbackCount, 1);
    assert.equal(weighted.totals.unknownOutcomeCount, 1);
    assert.equal(weighted.totals.inputTokens, 2400);
    assert.equal(weighted.totals.estimatedCostUsd, 0.03);
    assert.equal(weighted.totals.avgLatencyMs, 967);
    assert.equal(weighted.byProviderModel[0].events, 3);

    assert.deepEqual(
      findForbiddenAnalyticsFields({ safe: { count: 1 }, list: [{ id: "1" }] }),
      [],
    );
    assert.deepEqual(
      findForbiddenAnalyticsFields({
        items: [{ id: "1", uploadSessionCiphertext: "leak", hook: "secret" }],
      }),
      ["$.items[0].uploadSessionCiphertext", "$.items[0].hook"],
    );
  });

  describe("PostgreSQL AnalyticsService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: AnalyticsService;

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
      prisma = new PrismaClient({
        datasources: { db: { url: connUrl } },
      });
      await prisma.$connect();
      service = new AnalyticsService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("aggregates multi-domain tenant metrics within strict ISO windows while isolating cross-tenant data and redacting secrets", async () => {
      const owner = await prisma.user.create({
        data: {
          name: "Analytics Owner",
          email: "analytics-unit-owner@example.test",
          passwordHash: "scrypt:unit:owner",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Alpha Analytics Org" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Beta Analytics Org" },
      });

      const camp1 = await prisma.campaign.create({
        data: {
          organizationId: orgAlpha.id,
          name: "Launch Campaign",
          goal: "Educate audience",
          audience: "Creators",
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });
      const camp2 = await prisma.campaign.create({
        data: {
          organizationId: orgAlpha.id,
          name: "Evergreen Campaign",
          goal: "Consistency",
          audience: "Teams",
          createdAt: new Date("2026-12-06T10:00:00.000Z"),
        },
      });
      const betaCamp = await prisma.campaign.create({
        data: {
          organizationId: orgBeta.id,
          name: "Beta Secret Campaign",
          goal: "Hidden goal",
          audience: "Beta only",
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });

      const cApproved = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: camp1.id,
          title: "Approved YouTube Post",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          hook: "secret-hook-alpha",
          body: "secret-body-alpha",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T12:00:00.000Z"),
          approvedAt: new Date("2026-12-05T13:00:00.000Z"),
        },
      });
      await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: camp1.id,
          title: "Draft LinkedIn Post",
          platform: "LinkedIn",
          format: "Text",
          status: "DRAFT",
          createdBy: owner.id,
          createdAt: new Date("2026-12-06T12:00:00.000Z"),
        },
      });
      await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: camp2.id,
          title: "Out-of-window Archived Post",
          platform: "YouTube",
          format: "Short",
          status: "ARCHIVED",
          createdBy: owner.id,
          createdAt: new Date("2026-11-20T12:00:00.000Z"),
        },
      });
      const betaContent = await prisma.contentItem.create({
        data: {
          organizationId: orgBeta.id,
          campaignId: betaCamp.id,
          title: "Beta Confidential Content",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T12:00:00.000Z"),
        },
      });

      await prisma.asset.createMany({
        data: [
          {
            organizationId: orgAlpha.id,
            name: "clip.mp4",
            kind: "VIDEO",
            mimeType: "video/mp4",
            bytes: 2048,
            sha256: "sha-alpha-1",
            objectKey: "secret-object-key-1",
            createdBy: owner.id,
            createdAt: new Date("2026-12-05T12:00:00.000Z"),
          },
          {
            organizationId: orgAlpha.id,
            name: "old.png",
            kind: "IMAGE",
            mimeType: "image/png",
            bytes: 1024,
            sha256: "sha-alpha-2",
            objectKey: "secret-object-key-2",
            archivedAt: new Date("2026-12-06T12:00:00.000Z"),
            createdBy: owner.id,
            createdAt: new Date("2026-12-05T12:00:00.000Z"),
          },
        ],
      });

      const aiJob = await prisma.aIJob.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { secretPrompt: "never-expose-ai-prompt" },
          output: { draft: "never-expose-ai-output" },
          runToken: "secret-ai-run-token",
          status: "SUCCEEDED",
          attempts: 1,
          createdAt: new Date("2026-12-05T14:00:00.000Z"),
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: aiJob.id,
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "premium",
          inputTokens: 1200,
          outputTokens: 600,
          estimatedCostUsd: 0.024,
          latencyMs: 850,
          success: true,
          providerRequestId: "req_secret_provider_id",
          routingMetadata: { internalEndpoint: "secret-url" },
          createdAt: new Date("2026-12-05T14:00:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "render-req-hash-secret",
          snapshot: { secretSnapshot: "hidden-render-snapshot" },
          options: { preset: "landscape" },
          status: "SUCCEEDED",
          totalScenes: 3,
          reusedScenes: 1,
          runToken: "secret-render-run-token",
          outputKey: "secret-render-output-key",
          outputBytes: 4096,
          duration: 12.5,
          approvedAt: new Date("2026-12-05T15:00:00.000Z"),
          createdAt: new Date("2026-12-05T14:30:00.000Z"),
        },
      });

      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: orgAlpha.id,
          provider: "YOUTUBE",
          externalAccountId: "secret-yt-account-id",
          accountLabel: "Secret Channel Label",
          scopes: ["upload"],
          accessTokenCiphertext: "secret-access-cipher",
        },
      });
      const intent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secretPubSnapshot: "hidden" },
          requestKey: "secret-pub-req-key",
          requestHash: "secret-pub-req-hash",
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T16:00:00.000Z"),
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: intent.id,
          connectionId: conn.id,
          contentId: cApproved.id,
          contentRevision: 1,
          requestKey: "secret-attempt-key",
          requestHash: "secret-attempt-hash",
          status: "CONFIRMED",
          uploadSessionCiphertext: "secret-upload-cipher",
          createdAt: new Date("2026-12-05T16:05:00.000Z"),
        },
      });

      const fullOverview = await service.getOverview(orgAlpha.id, {});
      assert.equal(fullOverview.readOnly, true);
      assert.equal(fullOverview.externalAnalyticsAvailable, false);
      assert.equal(
        fullOverview.externalMetricsNotice,
        EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      );
      assert.equal(fullOverview.content.total, 3);
      assert.equal(fullOverview.content.byStatus.APPROVED, 1);
      assert.equal(fullOverview.content.byStatus.DRAFT, 1);
      assert.equal(fullOverview.content.byStatus.ARCHIVED, 1);
      assert.equal(fullOverview.content.approvalRatePercent, 50);
      assert.equal(fullOverview.campaigns.total, 2);
      assert.equal(fullOverview.assets.total, 2);
      assert.equal(fullOverview.assets.active, 1);
      assert.equal(fullOverview.assets.archived, 1);
      assert.equal(fullOverview.assets.totalBytes, 3072);
      assert.equal(fullOverview.production.renderJobs.approved, 1);
      assert.equal(fullOverview.production.renderJobs.totalOutputBytes, 4096);
      assert.equal(fullOverview.production.renderJobs.avgDurationSeconds, 12.5);
      assert.equal(fullOverview.publishing.activeConnections, 1);
      assert.equal(fullOverview.publishing.attempts.confirmed, 1);

      const windowedOverview = await service.getOverview(orgAlpha.id, {
        startDate: "2026-12-01T00:00:00.000Z",
        endDate: "2026-12-10T00:00:00.000Z",
      });
      assert.equal(windowedOverview.content.total, 2);
      assert.equal(windowedOverview.content.byStatus.ARCHIVED, 0);

      const campaignPage1 = await service.getCampaigns(orgAlpha.id, {
        take: "1",
      });
      assert.equal(campaignPage1.totalCount, 2);
      assert.equal(campaignPage1.items.length, 1);
      assert.equal(campaignPage1.items[0].id, camp2.id);
      assert.ok(campaignPage1.nextCursor);

      const campaignPage2 = await service.getCampaigns(orgAlpha.id, {
        take: "1",
        cursor: campaignPage1.nextCursor,
      });
      assert.equal(campaignPage2.items.length, 1);
      assert.equal(campaignPage2.items[0].id, camp1.id);
      assert.equal(campaignPage2.items[0].contentTotal, 2);
      assert.equal(campaignPage2.items[0].publicationIntentCount, 1);
      assert.equal(campaignPage2.items[0].confirmedPublicationCount, 1);
      assert.equal(campaignPage2.nextCursor, null);
      const foreignCampaignCursor = await service.getCampaigns(orgAlpha.id, {
        cursor: betaCamp.id,
      });
      assert.deepEqual(foreignCampaignCursor.items, []);
      assert.equal(foreignCampaignCursor.nextCursor, null);
      const foreignContentCursor = await service.getDrilldown(orgAlpha.id, {
        domain: "content",
        cursor: betaContent.id,
      });
      assert.deepEqual(foreignContentCursor.items, []);
      assert.equal(foreignContentCursor.nextCursor, null);

      const aiUsage = await service.getAiUsage(orgAlpha.id, {});
      assert.equal(aiUsage.totals.events, 1);
      assert.equal(aiUsage.totals.estimatedCostUsd, 0.024);
      assert.equal(aiUsage.byTask[0].task, "strategy");
      assert.equal(aiUsage.byTask[0].succeeded, 1);

      const pubDrilldown = await service.getDrilldown(orgAlpha.id, {
        domain: "publications",
        campaignId: camp1.id,
      });
      assert.equal(pubDrilldown.totalCount, 1);
      assert.equal(pubDrilldown.items[0].attemptStatus, "CONFIRMED");

      await assert.rejects(
        () =>
          service.getDrilldown(orgAlpha.id, {
            domain: "content",
            campaignId: betaCamp.id,
          }),
        /Campaign not found/,
      );

      const serialized = JSON.stringify({
        fullOverview,
        windowedOverview,
        campaignPage1,
        campaignPage2,
        aiUsage,
        pubDrilldown,
      });
      for (const secret of [
        "Beta Confidential Content",
        "Beta Secret Campaign",
        "secret-hook-alpha",
        "secret-body-alpha",
        "secret-object-key-1",
        "never-expose-ai-prompt",
        "never-expose-ai-output",
        "secret-ai-run-token",
        "req_secret_provider_id",
        "secret-render-run-token",
        "secret-render-output-key",
        "hidden-render-snapshot",
        "secret-yt-account-id",
        "Secret Channel Label",
        "secret-access-cipher",
        "secret-upload-cipher",
      ]) {
        assert.equal(serialized.includes(secret), false, `Leaked ${secret}`);
      }
      assert.deepEqual(
        findForbiddenAnalyticsFields({
          fullOverview,
          windowedOverview,
          campaignPage1,
          campaignPage2,
          aiUsage,
          pubDrilldown,
        }),
        [],
      );

      // ANALYTICS-01C: Daily trend bucketing, schedule non-inference, join de-duplication,
      // UTC timezone safety, undated exclusions, campaign filter, and previous-period comparison.
      const prevContent = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: camp1.id,
          title: "Prev Period Content",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-03T11:00:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: prevContent.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "render-prev-period-secret",
          snapshot: { secretPrev: "hidden-prev-render" },
          options: { preset: "landscape" },
          status: "SUCCEEDED",
          totalScenes: 1,
          reusedScenes: 0,
          completedAt: new Date("2026-12-04T23:59:59.999Z"),
          createdAt: new Date("2026-12-03T12:00:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "render-dated-utc-edge-secret",
          snapshot: { secretDated: "hidden-dated-render" },
          options: { preset: "landscape" },
          status: "SUCCEEDED",
          totalScenes: 2,
          reusedScenes: 0,
          completedAt: new Date("2026-12-05T19:00:00.000Z"),
          createdAt: new Date("2026-12-04T09:00:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "render-failed-dated-secret",
          snapshot: { secretFailed: "hidden-failed-render" },
          options: { preset: "landscape" },
          status: "FAILED",
          totalScenes: 2,
          reusedScenes: 0,
          completedAt: new Date("2026-12-05T20:00:00.000Z"),
          createdAt: new Date("2026-12-05T18:00:00.000Z"),
        },
      });
      const secondIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          platform: "LINKEDIN",
          snapshot: { secretSecondPub: "hidden" },
          requestKey: randomUUID(),
          requestHash: "secret-second-pub-hash",
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T17:00:00.000Z"),
        },
      });
      // Schedule alone MUST NEVER count as a confirmed publication
      const scheduledOnlyIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: cApproved.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secretScheduledOnly: "hidden" },
          requestKey: randomUUID(),
          requestHash: "secret-scheduled-only-hash",
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T17:10:00.000Z"),
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: scheduledOnlyIntent.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-12-05T21:00:00.000Z"),
          status: "SCHEDULED",
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: secondIntent.id,
          connectionId: conn.id,
          contentId: cApproved.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "secret-dated-attempt-hash",
          status: "CONFIRMED",
          uploadSessionCiphertext: "secret-upload-cipher-2",
          completedAt: new Date("2026-12-06T23:59:59.500Z"),
          createdAt: new Date("2026-12-06T23:55:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgBeta.id,
          contentId: betaContent.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "beta-render-secret",
          snapshot: { secretBeta: "hidden-beta" },
          options: { preset: "landscape" },
          status: "SUCCEEDED",
          totalScenes: 1,
          reusedScenes: 0,
          completedAt: new Date("2026-12-05T19:00:00.000Z"),
          createdAt: new Date("2026-12-05T18:00:00.000Z"),
        },
      });

      // Verify non-UTC Postgres session timezone still buckets in UTC calendar days
      await prisma.$executeRawUnsafe("SET TIME ZONE 'Asia/Kolkata'");
      let istSessionTrends;
      try {
        istSessionTrends = await service.getTrends(
          orgAlpha.id,
          {
            startDate: "2026-12-05T00:00:00.000Z",
            endDate: "2026-12-06T23:59:59.999Z",
          },
          new Date("2026-12-20T12:00:00.000Z"),
        );
      } finally {
        await prisma.$executeRawUnsafe("SET TIME ZONE 'UTC'");
      }

      assert.equal(istSessionTrends.bucketGranularity, "UTC_DAY");
      assert.equal(istSessionTrends.externalAnalyticsAvailable, false);
      assert.equal(istSessionTrends.window.dayCount, 2);
      assert.equal(istSessionTrends.window.isPartial, false);
      assert.equal(istSessionTrends.dataQuality.scheduleOutcomeInferred, false);
      assert.equal(
        istSessionTrends.dataQuality.undatedSucceededRendersExcluded,
        1,
      );
      assert.equal(
        istSessionTrends.dataQuality.undatedConfirmedAttemptsExcluded,
        1,
      );
      // Multiple renders/intents on cApproved must not duplicate contentCreated!
      assert.deepEqual(istSessionTrends.totals, {
        contentCreated: 2,
        rendersSucceeded: 1,
        confirmedPublications: 1,
      });
      assert.deepEqual(istSessionTrends.days, [
        {
          date: "2026-12-05",
          contentCreated: 1,
          rendersSucceeded: 1,
          confirmedPublications: 0,
          isPartial: false,
          partialReason: null,
        },
        {
          date: "2026-12-06",
          contentCreated: 1,
          rendersSucceeded: 0,
          confirmedPublications: 1,
          isPartial: false,
          partialReason: null,
        },
      ]);
      assert.equal(
        istSessionTrends.comparison?.previousWindow.startDay,
        "2026-12-03",
      );
      assert.equal(
        istSessionTrends.comparison?.previousWindow.endDay,
        "2026-12-04",
      );
      assert.deepEqual(istSessionTrends.comparison?.metrics.contentCreated, {
        current: 2,
        previous: 1,
        delta: 1,
        percentChange: 100,
        baselineStatus: "NON_ZERO_BASELINE",
      });
      assert.deepEqual(
        istSessionTrends.comparison?.metrics.confirmedPublications,
        {
          current: 1,
          previous: 0,
          delta: 1,
          percentChange: null,
          baselineStatus: "ZERO_BASELINE",
        },
      );

      // Campaign filter + zero-activity empty window + foreign campaign 404
      const camp2Trends = await service.getTrends(
        orgAlpha.id,
        {
          startDate: "2026-12-05T00:00:00.000Z",
          endDate: "2026-12-06T23:59:59.999Z",
          campaignId: camp2.id,
        },
        new Date("2026-12-20T12:00:00.000Z"),
      );
      assert.equal(camp2Trends.filters.campaignName, "Evergreen Campaign");
      assert.deepEqual(camp2Trends.totals, {
        contentCreated: 0,
        rendersSucceeded: 0,
        confirmedPublications: 0,
      });

      const emptyTrends = await service.getTrends(
        orgAlpha.id,
        {
          startDate: "2026-01-01T00:00:00.000Z",
          endDate: "2026-01-03T23:59:59.999Z",
        },
        new Date("2026-12-20T12:00:00.000Z"),
      );
      assert.equal(emptyTrends.days.length, 3);
      assert.deepEqual(emptyTrends.totals, {
        contentCreated: 0,
        rendersSucceeded: 0,
        confirmedPublications: 0,
      });

      await assert.rejects(
        () => service.getTrends(orgAlpha.id, { campaignId: betaCamp.id }),
        /Campaign not found/,
      );
      assert.deepEqual(
        findForbiddenAnalyticsFields({
          istSessionTrends,
          camp2Trends,
          emptyTrends,
        }),
        [],
      );

      // ANALYTICS-01E: Daily AI usage trends, estimate coverage, unknown vs $0.00 cost,
      // partial labeling, separate media charges, non-UTC safety, and secret redaction.
      const unpricedFailedJob = await prisma.aIJob.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          task: "script",
          input: { secretPrompt: "never-expose-ai-prompt-2" },
          output: { draft: "never-expose-ai-output-2" },
          runToken: "secret-ai-run-token-2",
          status: "FAILED",
          attempts: 1,
          createdAt: new Date("2026-12-06T20:00:00.000Z"),
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: unpricedFailedJob.id,
          provider: "anthropic",
          model: "claude-sonnet",
          qualityTier: "standard",
          inputTokens: null,
          outputTokens: null,
          estimatedCostUsd: null,
          latencyMs: 1200,
          success: false,
          fallback: true,
          unknownOutcome: true,
          providerRequestId: "req_secret_provider_id_unpriced",
          routingMetadata: { internalEndpoint: "secret-url-2" },
          createdAt: new Date("2026-12-06T20:05:00.000Z"),
        },
      });
      await prisma.mediaGeneration.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "media-priced-hash",
          request: { prompt: "secret-media-prompt" },
          configuration: { apiKey: "secret-media-key" },
          state: "SUCCEEDED",
          quotedCredits: 3,
          quotedCostUsd: 0.15,
          actualCostUsd: 0.12,
          outputKey: "secret-media-output-key",
          createdAt: new Date("2026-12-06T12:00:00.000Z"),
        },
      });
      await prisma.mediaGeneration.create({
        data: {
          organizationId: orgBeta.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "beta-media-hash",
          request: { prompt: "beta-secret-media-prompt" },
          configuration: { apiKey: "beta-secret-media-key" },
          state: "SUCCEEDED",
          quotedCredits: 9,
          quotedCostUsd: 0.9,
          actualCostUsd: 0.85,
          createdAt: new Date("2026-12-06T12:00:00.000Z"),
        },
      });

      await prisma.$executeRawUnsafe("SET TIME ZONE 'Asia/Kolkata'");
      let partialAiTrends;
      let unknownDayAiTrends;
      try {
        partialAiTrends = await service.getAiUsageTrends(
          orgAlpha.id,
          {
            startDate: "2026-12-05T00:00:00.000Z",
            endDate: "2026-12-06T23:59:59.999Z",
          },
          new Date("2026-12-20T12:00:00.000Z"),
        );
        unknownDayAiTrends = await service.getAiUsageTrends(
          orgAlpha.id,
          {
            startDate: "2026-12-06T00:00:00.000Z",
            endDate: "2026-12-06T23:59:59.999Z",
          },
          new Date("2026-12-20T12:00:00.000Z"),
        );
      } finally {
        await prisma.$executeRawUnsafe("SET TIME ZONE 'UTC'");
      }

      assert.equal(partialAiTrends.externalAnalyticsAvailable, false);
      assert.equal(
        partialAiTrends.costSemantics.estimatesAndActualsCombined,
        false,
      );
      assert.equal(
        partialAiTrends.costSemantics.unknownCostDistinctFromZero,
        true,
      );
      assert.equal(partialAiTrends.totals.events, 2);
      assert.equal(partialAiTrends.totals.succeeded, 1);
      assert.equal(partialAiTrends.totals.failed, 1);
      assert.equal(partialAiTrends.totals.unknownOutcomeCount, 1);
      assert.equal(partialAiTrends.totals.inputTokens, 1200);
      assert.equal(partialAiTrends.totals.outputTokens, 600);
      assert.equal(partialAiTrends.totals.tokensUnreportedEvents, 1);
      assert.equal(partialAiTrends.totals.pricedEvents, 1);
      assert.equal(partialAiTrends.totals.unpricedEvents, 1);
      assert.equal(partialAiTrends.totals.estimateCoveragePercent, 50);
      assert.equal(partialAiTrends.totals.costStatus, "PARTIAL");
      assert.equal(partialAiTrends.totals.estimatedCostUsd, 0.024);
      // Never combines AI estimatedCostUsd (0.024) with Media actualCostUsd (0.12)
      assert.equal(partialAiTrends.totals.mediaGenerations, 1);
      assert.equal(partialAiTrends.totals.mediaActualCostUsd, 0.12);
      assert.equal(partialAiTrends.days.length, 2);
      assert.equal(partialAiTrends.days[0]?.date, "2026-12-05");
      assert.equal(partialAiTrends.days[0]?.costStatus, "COMPLETE");
      assert.equal(partialAiTrends.days[1]?.date, "2026-12-06");
      assert.equal(partialAiTrends.days[1]?.costStatus, "UNKNOWN");
      assert.equal(partialAiTrends.days[1]?.estimatedCostUsd, null);

      // Single-day unpriced query -> unknown cost strictly null, distinct from $0.00
      assert.equal(unknownDayAiTrends.totals.events, 1);
      assert.equal(unknownDayAiTrends.totals.costStatus, "UNKNOWN");
      assert.equal(unknownDayAiTrends.totals.estimatedCostUsd, null);
      assert.equal(unknownDayAiTrends.totals.estimateCoveragePercent, 0);

      const updatedAiUsage = await service.getAiUsage(orgAlpha.id, {});
      assert.equal(updatedAiUsage.totals.costStatus, "PARTIAL");
      assert.equal(updatedAiUsage.totals.estimateCoveragePercent, 50);
      assert.equal(updatedAiUsage.totals.mediaActualCostUsd, 0.12);

      const aiSerialized = JSON.stringify({
        partialAiTrends,
        unknownDayAiTrends,
        updatedAiUsage,
      });
      for (const secret of [
        "never-expose-ai-prompt-2",
        "never-expose-ai-output-2",
        "secret-ai-run-token-2",
        "req_secret_provider_id_unpriced",
        "secret-url-2",
        "secret-media-prompt",
        "secret-media-key",
        "secret-media-output-key",
        "beta-secret-media-prompt",
        "beta-secret-media-key",
      ]) {
        assert.equal(aiSerialized.includes(secret), false, `Leaked ${secret}`);
      }
      assert.deepEqual(
        findForbiddenAnalyticsFields({
          partialAiTrends,
          unknownDayAiTrends,
          updatedAiUsage,
        }),
        [],
      );

      // One provider group, two distinct events reporting opposite token directions.
      await prisma.aIUsage.updateMany({
        where: { organizationId: orgAlpha.id, jobId: aiJob.id },
        data: { outputTokens: null },
      });
      await prisma.aIUsage.updateMany({
        where: { organizationId: orgAlpha.id, jobId: unpricedFailedJob.id },
        data: {
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "premium",
          success: true,
          fallback: false,
          unknownOutcome: false,
          outputTokens: 600,
        },
      });
      const period = {
        startDate: "2026-12-05T00:00:00.000Z",
        endDate: "2026-12-06T23:59:59.999Z",
      };
      for (const report of [
        await service.getAiUsage(orgAlpha.id, period),
        await service.getAiUsageTrends(orgAlpha.id, period),
      ]) {
        assert.equal(report.totals.tokenReportedEvents, 2);
        assert.equal(report.totals.tokensUnreportedEvents, 0);
        assert.equal(report.totals.totalTokens, 1800);
      }
      const day = await service.getAiUsage(orgAlpha.id, {
        ...period,
        startDate: "2026-12-06T00:00:00.000Z",
      });
      assert.equal(day.totals.tokenReportedEvents, 1);
      assert.equal(day.totals.totalTokens, 600);
    });

    test("exact campaignId lookup disambiguates same-name campaigns, checks campaign/content/publication ownership independently, and returns indistinguishable missing/foreign responses", async () => {
      const orgOne = await prisma.organization.create({
        data: { name: "Search Campaign Alpha" },
      });
      const orgTwo = await prisma.organization.create({
        data: { name: "Search Campaign Beta" },
      });
      const memberOne = await prisma.user.create({
        data: {
          name: "Search Campaign Owner",
          email: `camp-lookup-${randomUUID()}@example.test`,
          passwordHash: "hash",
        },
      });
      const twinOne = await prisma.campaign.create({
        data: {
          organizationId: orgOne.id,
          name: "Same Name Spring Launch",
          goal: "Launch one goal",
          audience: "Operators",
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
        },
      });
      const twinTwo = await prisma.campaign.create({
        data: {
          organizationId: orgOne.id,
          name: "Same Name Spring Launch",
          goal: "Launch two empty goal",
          audience: "Analysts",
          createdAt: new Date("2026-12-02T10:00:00.000Z"),
        },
      });
      const foreignCamp = await prisma.campaign.create({
        data: {
          organizationId: orgTwo.id,
          name: "Same Name Spring Launch",
          goal: "Beta confidential goal",
          audience: "Beta audience",
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
        },
      });

      const ownedItem = await prisma.contentItem.create({
        data: {
          organizationId: orgOne.id,
          campaignId: twinOne.id,
          title: "Twin one owned piece",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: memberOne.id,
          createdAt: new Date("2026-12-02T12:00:00.000Z"),
        },
      });
      const foreignContentOnTwin = await prisma.contentItem.create({
        data: {
          organizationId: orgTwo.id,
          campaignId: twinOne.id,
          title: "Foreign content attached to twinOne",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          createdBy: memberOne.id,
        },
      });
      const ownedConn = await prisma.socialConnection.create({
        data: {
          organizationId: orgOne.id,
          provider: "YOUTUBE",
          externalAccountId: "ext-owned",
          accountLabel: "Owned Channel",
          scopes: ["upload"],
          accessTokenCiphertext: "tok-owned",
        },
      });
      const validIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgOne.id,
          contentId: ownedItem.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { title: "Valid" },
          requestKey: randomUUID(),
          requestHash: "h1",
          status: "PREPARED",
          createdBy: memberOne.id,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgOne.id,
          intentId: validIntent.id,
          connectionId: ownedConn.id,
          contentId: ownedItem.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "ah1",
          status: "CONFIRMED",
        },
      });
      // Cross-tenant attempt pointing at an owned intent must NOT count as confirmed
      const foreignConn = await prisma.socialConnection.create({
        data: {
          organizationId: orgTwo.id,
          provider: "YOUTUBE",
          externalAccountId: "ext-foreign",
          accountLabel: "Foreign Channel",
          scopes: ["upload"],
          accessTokenCiphertext: "tok-foreign",
        },
      });
      const mismatchedAttemptIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgOne.id,
          contentId: ownedItem.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { title: "Mismatched Attempt Org" },
          requestKey: randomUUID(),
          requestHash: "h2",
          status: "PREPARED",
          createdBy: memberOne.id,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgTwo.id,
          intentId: mismatchedAttemptIntent.id,
          connectionId: foreignConn.id,
          contentId: ownedItem.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "ah2",
          status: "CONFIRMED",
        },
      });
      // Cross-tenant intent pointing at foreignContentOnTwin must NOT count in intents
      await prisma.publicationIntent.create({
        data: {
          organizationId: orgOne.id,
          contentId: foreignContentOnTwin.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { title: "Foreign Content Intent" },
          requestKey: randomUUID(),
          requestHash: "h3",
          status: "PREPARED",
          createdBy: memberOne.id,
        },
      });

      const exactOne = await service.getCampaigns(orgOne.id, {
        campaignId: twinOne.id,
        take: "1",
      });
      assert.equal(exactOne.totalCount, 1);
      assert.equal(exactOne.nextCursor, null);
      assert.equal(exactOne.items.length, 1);
      assert.equal(exactOne.items[0].id, twinOne.id);
      assert.equal(exactOne.items[0].goal, "Launch one goal");
      assert.equal(exactOne.items[0].contentTotal, 1);
      assert.equal(exactOne.items[0].approvalRatePercent, 100);
      assert.equal(exactOne.items[0].publicationIntentCount, 2);
      assert.equal(exactOne.items[0].confirmedPublicationCount, 1);

      // The intent remains valid, but an attempt for a different revision
      // cannot confirm it, even with matching organization and content IDs.
      await prisma.publicationAttempt.update({
        where: { intentId: validIntent.id },
        data: { contentRevision: 2 },
      });
      const mismatch = await service.getCampaigns(orgOne.id, {
        campaignId: twinOne.id,
        take: "1",
      });
      assert.equal(mismatch.items[0].publicationIntentCount, 2);
      assert.equal(mismatch.items[0].confirmedPublicationCount, 0);

      const exactTwo = await service.getCampaigns(orgOne.id, {
        campaignId: twinTwo.id,
        take: "1",
      });
      assert.equal(exactTwo.totalCount, 1);
      assert.equal(exactTwo.items[0].id, twinTwo.id);
      assert.equal(exactTwo.items[0].goal, "Launch two empty goal");
      assert.equal(exactTwo.items[0].contentTotal, 0);
      assert.equal(exactTwo.items[0].approvalRatePercent, null);
      assert.equal(exactTwo.items[0].publicationIntentCount, 0);
      assert.equal(exactTwo.items[0].confirmedPublicationCount, 0);

      // Missing UUID vs foreign campaign UUID must be completely indistinguishable
      const missingRes = await service.getCampaigns(orgOne.id, {
        campaignId: randomUUID(),
        take: "1",
      });
      const foreignRes = await service.getCampaigns(orgOne.id, {
        campaignId: foreignCamp.id,
        take: "1",
      });
      assert.deepEqual(foreignRes, missingRes);
      assert.equal(missingRes.totalCount, 0);
      assert.deepEqual(missingRes.items, []);
      assert.equal(missingRes.nextCursor, null);

      // Window filter excludes campaign outside createdAt range for both totalCount & items
      const windowedEmpty = await service.getCampaigns(orgOne.id, {
        campaignId: twinOne.id,
        startDate: "2026-12-05T00:00:00.000Z",
      });
      assert.equal(windowedEmpty.totalCount, 0);
      assert.deepEqual(windowedEmpty.items, []);
    });

    test("ANALYTICS-01H/I/K reconciles platform cohorts, UTC boundaries, previous-only platforms, all states, older vs mismatched links, and equal-timestamp cursors", async () => {
      const owner = await prisma.user.create({
        data: {
          name: "Cohort Owner",
          email: "analytics-cohort-owner@example.test",
          passwordHash: "scrypt:unit:cohort",
          verifiedAt: new Date(),
        },
      });
      const orgA = await prisma.organization.create({
        data: { name: "Cohort Org A" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Cohort Org B" },
      });

      const campA = await prisma.campaign.create({
        data: {
          organizationId: orgA.id,
          name: "Cohort Camp A",
          goal: "Launch",
          audience: "Creators",
        },
      });
      const campB = await prisma.campaign.create({
        data: {
          organizationId: orgB.id,
          name: "Cohort Camp B",
          goal: "Foreign",
          audience: "Foreign",
        },
      });

      const contentOldRev = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: campA.id,
          title: "Legitimate Older Revision Post",
          platform: "YOUTUBE",
          format: "Video",
          status: "APPROVED",
          revision: 5,
          createdBy: owner.id,
        },
      });
      const contentForeignCamp = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: campB.id,
          title: "Corrupted Foreign Campaign Post",
          platform: "YOUTUBE",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const contentB = await prisma.contentItem.create({
        data: {
          organizationId: orgB.id,
          campaignId: campB.id,
          title: "Foreign Tenant Post",
          platform: "YOUTUBE",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const connA = await prisma.socialConnection.create({
        data: {
          organizationId: orgA.id,
          provider: "YOUTUBE",
          externalAccountId: "cohort-conn-a",
          accountLabel: "Cohort Channel A",
          scopes: ["upload"],
          accessTokenCiphertext: "secret-conn-a",
        },
      });
      const connB = await prisma.socialConnection.create({
        data: {
          organizationId: orgB.id,
          provider: "YOUTUBE",
          externalAccountId: "cohort-conn-b",
          accountLabel: "Cohort Channel B",
          scopes: ["upload"],
          accessTokenCiphertext: "secret-conn-b",
        },
      });

      const equalCurrentTs = new Date("2026-12-05T12:00:00.000Z");

      const prevOnlyIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentOldRev.id,
          contentRevision: 1,
          platform: "LINKEDIN",
          snapshot: { secret: "snap-prev-only" },
          requestKey: randomUUID(),
          requestHash: "h-prev-only",
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-04T23:59:59.999Z"),
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA.id,
          intentId: prevOnlyIntent.id,
          connectionId: connA.id,
          contentId: contentOldRev.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: "ha-prev-only",
          status: "CONFIRMED",
          completedAt: new Date("2026-12-05T08:00:00.000Z"),
          createdAt: new Date("2026-12-04T23:59:59.999Z"),
        },
      });

      const edgeIntentNoAttempt = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentOldRev.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secret: "snap-edge" },
          requestKey: randomUUID(),
          requestHash: "h-edge-1",
          status: "CANCELED",
          createdBy: owner.id,
          createdAt: new Date("2026-12-05T00:00:00.000Z"),
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: orgB.id,
          intentId: edgeIntentNoAttempt.id,
          connectionId: connB.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-12-05T01:00:00.000Z"),
          status: "SCHEDULED",
        },
      });

      const states: Array<{
        attemptStatus:
          | "RESERVED"
          | "SUBMITTING"
          | "UNKNOWN"
          | "CONFIRMED"
          | "REJECTED"
          | "BLOCKED";
        intentStatus: "PREPARED" | "INVALIDATED" | "CANCELED";
        outcomeCode: string | null;
      }> = [
        {
          attemptStatus: "RESERVED",
          intentStatus: "PREPARED",
          outcomeCode: null,
        },
        {
          attemptStatus: "SUBMITTING",
          intentStatus: "PREPARED",
          outcomeCode: null,
        },
        {
          attemptStatus: "UNKNOWN",
          intentStatus: "PREPARED",
          outcomeCode: "WORKER_INTERRUPTED",
        },
        {
          attemptStatus: "CONFIRMED",
          intentStatus: "PREPARED",
          outcomeCode: "https://unsafe.example/secret-token",
        },
        {
          attemptStatus: "REJECTED",
          intentStatus: "INVALIDATED",
          outcomeCode: "AUTH_REVOKED",
        },
        {
          attemptStatus: "BLOCKED",
          intentStatus: "PREPARED",
          outcomeCode: null,
        },
      ];
      for (const spec of states) {
        const intent = await prisma.publicationIntent.create({
          data: {
            organizationId: orgA.id,
            contentId: contentOldRev.id,
            contentRevision: 1,
            platform: "YOUTUBE",
            snapshot: { secret: "snap-state" },
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: spec.intentStatus,
            createdBy: owner.id,
            createdAt: equalCurrentTs,
          },
        });
        await prisma.publicationAttempt.create({
          data: {
            organizationId: orgA.id,
            intentId: intent.id,
            connectionId: connA.id,
            contentId: contentOldRev.id,
            contentRevision: 1,
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: spec.attemptStatus,
            outcomeCode: spec.outcomeCode,
            completedAt:
              spec.attemptStatus === "CONFIRMED"
                ? new Date("2026-12-06T23:59:59.999Z")
                : null,
            createdAt: equalCurrentTs,
          },
        });
      }

      const mismatchedRevIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentOldRev.id,
          contentRevision: 2,
          platform: "YOUTUBE",
          snapshot: { secret: "snap-mismatch" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: equalCurrentTs,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA.id,
          intentId: mismatchedRevIntent.id,
          connectionId: connA.id,
          contentId: contentOldRev.id,
          contentRevision: 3,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "CONFIRMED",
          outcomeCode: "LEAKED_REV_CODE",
          createdAt: equalCurrentTs,
        },
      });

      const foreignAttemptIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentOldRev.id,
          contentRevision: 2,
          platform: "YOUTUBE",
          snapshot: { secret: "snap-foreign-attempt" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: equalCurrentTs,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgB.id,
          intentId: foreignAttemptIntent.id,
          connectionId: connB.id,
          contentId: contentOldRev.id,
          contentRevision: 2,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "CONFIRMED",
          outcomeCode: "FOREIGN_ATTEMPT_CODE",
          createdAt: equalCurrentTs,
        },
      });

      await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentB.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secret: "snap-foreign-content" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: equalCurrentTs,
        },
      });

      await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentForeignCamp.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { secret: "snap-foreign-camp" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: equalCurrentTs,
        },
      });

      const cohort = await service.getPublicationPlatforms(
        orgA.id,
        {
          startDate: "2026-12-05T00:00:00.000Z",
          endDate: "2026-12-06T23:59:59.999Z",
          campaignId: campA.id,
        },
        new Date("2026-12-20T00:00:00.000Z"),
      );
      assert.equal(cohort.readOnly, true);
      assert.equal(cohort.externalAnalyticsAvailable, false);
      assert.equal(cohort.dataQuality.rawIntentCount, 11);
      assert.equal(cohort.dataQuality.eligibleIntentCount, 9);
      assert.equal(cohort.dataQuality.foreignOrMissingContentExcluded, 1);
      assert.equal(cohort.dataQuality.foreignOrMissingCampaignExcluded, 1);
      assert.equal(cohort.dataQuality.inconsistentAttemptLinksExcluded, 2);
      assert.deepEqual(cohort.reconciliation, {
        attemptBucketSumMatchesTotal: true,
        intentStatusSumMatchesTotal: true,
        platformTotalsMatchAggregate: true,
        returnedPlatformsCoverAllCurrentIntents: true,
        returnedPlatformsCoverAllPreviousIntents: true,
        workspacePartitionReconciled: true,
      });

      const yt = cohort.platforms.find((p) => p.platform === "YOUTUBE");
      const li = cohort.platforms.find((p) => p.platform === "LINKEDIN");
      assert.ok(yt && li);
      assert.equal(yt.presence, "CURRENT_ONLY");
      assert.equal(yt.current.total, 9);
      assert.deepEqual(yt.current.byAttemptState, {
        noAttempt: 3,
        RESERVED: 1,
        SUBMITTING: 1,
        UNKNOWN: 1,
        CONFIRMED: 1,
        REJECTED: 1,
        BLOCKED: 1,
      });
      assert.deepEqual(yt.current.byIntentStatus, {
        PREPARED: 7,
        INVALIDATED: 1,
        CANCELED: 1,
      });
      assert.equal(li.presence, "PREVIOUS_ONLY");
      assert.equal(li.current.total, 0);
      assert.equal(li.previous?.total, 1);
      assert.equal(li.previous?.byAttemptState.CONFIRMED, 1);
      assert.deepEqual(findForbiddenAnalyticsFields(cohort), []);

      // Reconcile cohort totals vs paginated drill-down across equal timestamps
      const allIds = new Set<string>();
      let cursor: string | undefined;
      for (let pageIdx = 0; pageIdx < 10; pageIdx += 1) {
        const page = await service.getDrilldown(orgA.id, {
          domain: "publications",
          platform: "YOUTUBE",
          campaignId: campA.id,
          startDate: "2026-12-05T00:00:00.000Z",
          endDate: "2026-12-06T23:59:59.999Z",
          take: 2,
          ...(cursor ? { cursor } : {}),
        });
        assert.equal(page.totalCount, 9);
        for (const item of page.items as Array<Record<string, any>>) {
          assert.equal(allIds.has(item.id), false, "Duplicate paginated row");
          allIds.add(item.id);
          if (item.id === edgeIntentNoAttempt.id) {
            assert.equal(item.scheduleStatus, null);
          }
          if (
            item.id === mismatchedRevIntent.id ||
            item.id === foreignAttemptIntent.id
          ) {
            assert.equal(item.attemptStatus, null);
            assert.equal(item.attemptOutcomeCode, null);
          }
          assert.notEqual(
            item.attemptOutcomeCode,
            "https://unsafe.example/secret-token",
          );
        }
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      assert.equal(allIds.size, 9);

      const noAttemptPage = await service.getDrilldown(orgA.id, {
        domain: "publications",
        platform: "YOUTUBE",
        outcome: "NO_ATTEMPT",
        campaignId: campA.id,
        startDate: "2026-12-05T00:00:00.000Z",
        endDate: "2026-12-06T23:59:59.999Z",
        take: 10,
      });
      assert.equal(noAttemptPage.totalCount, 3);
      assert.equal(noAttemptPage.items.length, 3);

      const mismatchedFilterCursor = await service.getDrilldown(orgA.id, {
        domain: "publications",
        platform: "LINKEDIN",
        startDate: "2026-12-05T00:00:00.000Z",
        endDate: "2026-12-06T23:59:59.999Z",
        cursor: edgeIntentNoAttempt.id,
      });
      assert.deepEqual(mismatchedFilterCursor.items, []);
      assert.equal(mismatchedFilterCursor.nextCursor, null);

      const serializedAll = JSON.stringify({ cohort, noAttemptPage });
      for (const secret of [
        "LEAKED_REV_CODE",
        "FOREIGN_ATTEMPT_CODE",
        "https://unsafe.example/secret-token",
        "Foreign Tenant Post",
        "Corrupted Foreign Campaign Post",
      ]) {
        assert.equal(serializedAll.includes(secret), false, `Leaked ${secret}`);
      }
    });

    test("Batch A: >101-group FULL OUTER JOIN avoids fake zeros, honors ties at 100/101, separates workspace vs campaign diagnostics, and reconciles comparePrevious=false", async () => {
      const owner = await prisma.user.create({
        data: {
          name: "Batch A Owner",
          email: "analytics-batch-a@example.test",
          passwordHash: "scrypt:unit:batcha",
          verifiedAt: new Date(),
        },
      });
      const orgA = await prisma.organization.create({
        data: { name: "Batch A Org A" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Batch A Org B" },
      });
      const camp1 = await prisma.campaign.create({
        data: {
          organizationId: orgA.id,
          name: "Batch A Camp 1",
          goal: "Primary",
          audience: "Teams",
        },
      });
      const camp2 = await prisma.campaign.create({
        data: {
          organizationId: orgA.id,
          name: "Batch A Camp 2",
          goal: "Secondary",
          audience: "Teams",
        },
      });
      const campEmpty = await prisma.campaign.create({
        data: {
          organizationId: orgA.id,
          name: "Batch A Empty Camp",
          goal: "Empty",
          audience: "Teams",
        },
      });
      const campB = await prisma.campaign.create({
        data: {
          organizationId: orgB.id,
          name: "Batch A Foreign Camp",
          goal: "Foreign",
          audience: "Foreign",
        },
      });

      const content1 = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: camp1.id,
          title: "Batch A C1",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const content2 = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: camp2.id,
          title: "Batch A C2",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const contentNoCamp = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: null,
          title: "Batch A No Camp",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const contentForeign = await prisma.contentItem.create({
        data: {
          organizationId: orgB.id,
          campaignId: campB.id,
          title: "Batch A Foreign Content",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const contentForeignCamp = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: campB.id,
          title: "Batch A Foreign Camp Content",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          createdBy: owner.id,
        },
      });

      const prevTs = new Date("2026-12-04T12:00:00.000Z");
      const currTs = new Date("2026-12-05T12:00:00.000Z");
      const intents: Array<{
        organizationId: string;
        contentId: string;
        contentRevision: number;
        platform: string;
        snapshot: Record<string, never>;
        requestKey: string;
        requestHash: string;
        status: "PREPARED" | "CANCELED";
        createdBy: string;
        createdAt: Date;
      }> = [];

      // 101 prior-only groups (2 intents each) to push P_TOP_CURR_PREV_102 to rank 102 in previous period!
      // All 101 have identical (curr=0, prev=2), creating deterministic COLLATE "C" ties across ranks 100/101.
      for (let i = 1; i <= 101; i += 1) {
        const plat = `PREV_TIE_${String(i).padStart(3, "0")}`;
        for (let k = 0; k < 2; k += 1) {
          intents.push({
            organizationId: orgA.id,
            contentId: content1.id,
            contentRevision: 1,
            platform: plat,
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
            createdAt: prevTs,
          });
        }
      }
      // Ranked #102 in previous (1 intent, CANCELED) and #1 in current (10 intents)
      intents.push({
        organizationId: orgA.id,
        contentId: content1.id,
        contentRevision: 1,
        platform: "P_TOP_CURR_PREV_102",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: randomUUID(),
        status: "CANCELED",
        createdBy: owner.id,
        createdAt: prevTs,
      });
      for (let k = 0; k < 10; k += 1) {
        intents.push({
          organizationId: orgA.id,
          contentId: content1.id,
          contentRevision: 1,
          platform: "P_TOP_CURR_PREV_102",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: currTs,
        });
      }
      // Genuine current-only row (5 intents)
      for (let k = 0; k < 5; k += 1) {
        intents.push({
          organizationId: orgA.id,
          contentId: content1.id,
          contentRevision: 1,
          platform: "P_GENUINE_CURR_ONLY",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: currTs,
        });
      }
      // Mixed-scope unrelated rows in BOTH periods (camp2, no-campaign, foreign content, foreign campaign)
      for (const ts of [prevTs, currTs]) {
        intents.push(
          {
            organizationId: orgA.id,
            contentId: content2.id,
            contentRevision: 1,
            platform: "CAMP2_OTHER",
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
            createdAt: ts,
          },
          {
            organizationId: orgA.id,
            contentId: contentNoCamp.id,
            contentRevision: 1,
            platform: "NO_CAMP_ROW",
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
            createdAt: ts,
          },
          {
            organizationId: orgA.id,
            contentId: contentForeign.id,
            contentRevision: 1,
            platform: "FOREIGN_CONTENT_ROW",
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
            createdAt: ts,
          },
          {
            organizationId: orgA.id,
            contentId: contentForeignCamp.id,
            contentRevision: 1,
            platform: "FOREIGN_CAMP_ROW",
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
            createdAt: ts,
          },
        );
      }
      await prisma.publicationIntent.createMany({ data: intents });

      const query = {
        startDate: "2026-12-05T00:00:00.000Z",
        endDate: "2026-12-05T23:59:59.999Z",
        campaignId: camp1.id,
      };
      const first = await service.getPublicationPlatforms(
        orgA.id,
        query,
        new Date("2026-12-20T00:00:00.000Z"),
      );
      const repeat = await service.getPublicationPlatforms(
        orgA.id,
        query,
        new Date("2026-12-20T00:00:00.000Z"),
      );
      assert.deepEqual(
        repeat.platforms.map((p) => p.platform),
        first.platforms.map((p) => p.platform),
      );
      assert.equal(first.platforms.length, 100);
      assert.equal(first.dataQuality.platformsTruncated, true);
      assert.equal(first.dataQuality.totalPlatformCount, 103); // 101 PREV_TIE + P_TOP_CURR_PREV_102 + P_GENUINE_CURR_ONLY
      assert.equal(first.dataQuality.returnedPlatformCount, 100);
      assert.equal(first.dataQuality.omittedPlatformCount, 3);
      assert.equal(first.dataQuality.omittedCurrentIntentCount, 0);
      assert.equal(first.dataQuality.omittedPreviousIntentCount, 6); // 3 omitted PREV_TIE_099..101 * 2

      // Top current row ranked #102 previously MUST retain previous=1, presence=BOTH, delta=9, percentChange=900!
      const top = first.platforms[0];
      assert.equal(top.platform, "P_TOP_CURR_PREV_102");
      assert.equal(top.presence, "BOTH");
      assert.equal(top.current.total, 10);
      assert.equal(top.previous?.total, 1);
      assert.equal(top.previous?.byIntentStatus.CANCELED, 1);
      assert.deepEqual(top.comparison?.total, {
        current: 10,
        previous: 1,
        delta: 9,
        percentChange: 900,
        baselineStatus: "NON_ZERO_BASELINE",
      });

      const currOnly = first.platforms[1];
      assert.equal(currOnly.platform, "P_GENUINE_CURR_ONLY");
      assert.equal(currOnly.presence, "CURRENT_ONLY");
      assert.equal(currOnly.current.total, 5);
      assert.equal(currOnly.previous?.total, 0);

      // Tied prior-only groups keep PREV_TIE_001..098 and omit PREV_TIE_099..101 deterministically
      assert.equal(first.platforms[2].platform, "PREV_TIE_001");
      assert.equal(first.platforms[2].presence, "PREVIOUS_ONLY");
      assert.equal(first.platforms[99].platform, "PREV_TIE_098");
      assert.equal(
        first.platforms.some((p) => p.platform === "PREV_TIE_099"),
        false,
      );

      // Unambiguous workspace-window vs campaign-selection diagnostics in BOTH periods
      assert.equal(
        first.dataQuality.diagnosticsScope,
        "WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION",
      );
      assert.equal(first.dataQuality.rawIntentCountScope, "WORKSPACE_WINDOW");
      assert.equal(
        first.dataQuality.eligibleIntentCountScope,
        "CAMPAIGN_SELECTION",
      );
      assert.deepEqual(first.dataQuality.workspaceDiagnostics, {
        scope: "WORKSPACE_WINDOW",
        current: {
          rawIntentCount: 19, // 15 camp1 + 1 camp2 + 1 noCamp + 1 foreignContent + 1 foreignCamp
          eligibleIntentCount: 17,
          foreignOrMissingContentExcluded: 1,
          foreignOrMissingCampaignExcluded: 1,
          otherCampaignOrUnassignedIntentCount: 2,
        },
        previous: {
          rawIntentCount: 207, // 203 camp1 + 1 camp2 + 1 noCamp + 1 foreignContent + 1 foreignCamp
          eligibleIntentCount: 205,
          foreignOrMissingContentExcluded: 1,
          foreignOrMissingCampaignExcluded: 1,
          otherCampaignOrUnassignedIntentCount: 2,
        },
      });
      assert.deepEqual(first.dataQuality.selectionDiagnostics, {
        scope: "CAMPAIGN_SELECTION",
        campaignId: camp1.id,
        current: {
          eligibleIntentCount: 15,
          inconsistentAttemptLinksExcluded: 0,
          returnedIntentCount: 15,
          omittedIntentCount: 0,
        },
        previous: {
          eligibleIntentCount: 203,
          inconsistentAttemptLinksExcluded: 0,
          returnedIntentCount: 197,
          omittedIntentCount: 6,
        },
      });
      assert.deepEqual(first.reconciliation, {
        attemptBucketSumMatchesTotal: true,
        intentStatusSumMatchesTotal: true,
        platformTotalsMatchAggregate: true,
        returnedPlatformsCoverAllCurrentIntents: true,
        returnedPlatformsCoverAllPreviousIntents: false,
        workspacePartitionReconciled: true,
      });

      // comparePrevious=false returns only current platforms with previous: null & comparison: null
      const noCompare = await service.getPublicationPlatforms(
        orgA.id,
        { ...query, comparePrevious: "false" },
        new Date("2026-12-20T00:00:00.000Z"),
      );
      assert.equal(noCompare.comparisonAvailable, false);
      assert.equal(noCompare.previousWindow, null);
      assert.equal(noCompare.totals.previous, null);
      assert.equal(noCompare.totals.comparison, null);
      assert.equal(noCompare.platforms.length, 2);
      assert.equal(noCompare.dataQuality.platformsTruncated, false);
      assert.equal(noCompare.dataQuality.omittedPreviousIntentCount, null);
      assert.equal(noCompare.platforms[0].previous, null);
      assert.equal(noCompare.platforms[0].comparison, null);
      assert.equal(
        noCompare.reconciliation.returnedPlatformsCoverAllPreviousIntents,
        null,
      );

      // Zero-eligible campaign still reports workspace diagnostics separately without attributing foreign rows to the campaign
      const zeroCamp = await service.getPublicationPlatforms(
        orgA.id,
        { ...query, campaignId: campEmpty.id },
        new Date("2026-12-20T00:00:00.000Z"),
      );
      assert.equal(zeroCamp.totals.current.total, 0);
      assert.equal(zeroCamp.totals.previous?.total, 0);
      assert.deepEqual(zeroCamp.platforms, []);
      assert.equal(zeroCamp.dataQuality.eligibleIntentCount, 0);
      assert.equal(
        zeroCamp.dataQuality.workspaceDiagnostics.current.rawIntentCount,
        19,
      );
      assert.equal(
        zeroCamp.dataQuality.workspaceDiagnostics.current
          .foreignOrMissingCampaignExcluded,
        1,
      );
      assert.equal(zeroCamp.reconciliation.workspacePartitionReconciled, true);

      // Completely empty window returns clean zeros and zero truncation
      const emptyWindow = await service.getPublicationPlatforms(
        orgA.id,
        {
          startDate: "2026-01-10T00:00:00.000Z",
          endDate: "2026-01-11T23:59:59.999Z",
        },
        new Date("2026-12-20T00:00:00.000Z"),
      );
      assert.equal(emptyWindow.totals.current.total, 0);
      assert.equal(emptyWindow.totals.previous?.total, 0);
      assert.deepEqual(emptyWindow.platforms, []);
      assert.equal(emptyWindow.dataQuality.platformsTruncated, false);
      assert.equal(emptyWindow.dataQuality.totalPlatformCount, 0);
      assert.equal(
        emptyWindow.reconciliation.workspacePartitionReconciled,
        true,
      );
    });
  });

  test("ANALYTICS-01C trend query validation, UTC period resolution, and zero-baseline comparison", () => {
    const defaults = parseAnalyticsTrendsQuery({});
    assert.equal(defaults.campaignId, undefined);
    const maxSpanOk = parseAnalyticsTrendsQuery({
      startDate: "2026-01-01T00:00:00.000Z",
      endDate: "2026-04-03T23:59:59.999Z",
    });
    assert.ok(maxSpanOk.startDate && maxSpanOk.endDate);

    assert.throws(() =>
      parseAnalyticsTrendsQuery({
        startDate: "2026-01-01T00:00:00.000Z",
        endDate: "2026-04-04T23:59:59.999Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsTrendsQuery({
        startDate: "2026-12-10T00:00:00.000Z",
        endDate: "2026-12-01T00:00:00.000Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsTrendsQuery({ campaignId: "not-a-uuid" }),
    );
    assert.throws(() =>
      parseAnalyticsTrendsQuery({ comparePrevious: "maybe" }),
    );
    assert.throws(() => parseAnalyticsTrendsQuery({ unexpected: "1" }));

    const resolvedDefault = resolveAnalyticsTrendWindow(
      {},
      new Date("2026-12-18T10:15:00.000Z"),
    );
    assert.equal(resolvedDefault.windowSource, "DEFAULT_LAST_30_UTC_DAYS");
    assert.equal(resolvedDefault.boundedDefault, true);
    assert.equal(resolvedDefault.dayCount, DEFAULT_ANALYTICS_TREND_DAYS);
    assert.equal(resolvedDefault.endDay, "2026-12-18");
    assert.equal(
      resolvedDefault.dayMeta[resolvedDefault.dayMeta.length - 1]?.isPartial,
      true,
    );
    assert.equal(
      resolvedDefault.dayMeta[resolvedDefault.dayMeta.length - 1]
        ?.partialReason,
      "IN_PROGRESS_UTC_DAY",
    );

    const leapWindow = resolveAnalyticsTrendWindow(
      {
        startDate: "2024-03-01T00:00:00.000Z",
        endDate: "2024-03-01T23:59:59.999Z",
      },
      new Date("2026-12-18T10:15:00.000Z"),
    );
    assert.equal(leapWindow.dayCount, 1);
    assert.equal(leapWindow.previousPeriod.startDay, "2024-02-29");
    assert.equal(leapWindow.previousPeriod.endDay, "2024-02-29");

    const partialBoundary = resolveAnalyticsTrendWindow(
      {
        startDate: "2026-12-05T12:00:00.000Z",
        endDate: "2026-12-06T23:59:59.999Z",
      },
      new Date("2026-12-18T10:15:00.000Z"),
    );
    assert.equal(partialBoundary.isPartial, true);
    assert.equal(
      partialBoundary.dayMeta[0]?.partialReason,
      "PARTIAL_RANGE_BOUNDARY",
    );
    assert.equal(partialBoundary.dayMeta[1]?.isPartial, false);

    assert.deepEqual(compareTrendMetric(5, 0), {
      current: 5,
      previous: 0,
      delta: 5,
      percentChange: null,
      baselineStatus: "ZERO_BASELINE",
    });
    assert.deepEqual(compareTrendMetric(2, 3), {
      current: 2,
      previous: 3,
      delta: -1,
      percentChange: -33.3,
      baselineStatus: "NON_ZERO_BASELINE",
    });
    assert.equal(
      ANALYTICS_TREND_METRIC_DEFINITIONS.confirmedPublications.timestampField,
      "completedAt",
    );
    assert.ok(MAX_ANALYTICS_TREND_DAYS === 93);
  });

  test("ANALYTICS-01E classifies unknown vs partial vs zero cost, token omissions, and AI trend queries", () => {
    assert.deepEqual(classifyAiCostStatus(0, 0), {
      costStatus: "NONE",
      pricedEvents: 0,
      unpricedEvents: 0,
      estimateCoveragePercent: null,
    });
    assert.deepEqual(classifyAiCostStatus(3, 0), {
      costStatus: "UNKNOWN",
      pricedEvents: 0,
      unpricedEvents: 3,
      estimateCoveragePercent: 0,
    });
    assert.deepEqual(classifyAiCostStatus(4, 1), {
      costStatus: "PARTIAL",
      pricedEvents: 1,
      unpricedEvents: 3,
      estimateCoveragePercent: 25,
    });
    assert.deepEqual(classifyAiCostStatus(2, 2), {
      costStatus: "COMPLETE",
      pricedEvents: 2,
      unpricedEvents: 0,
      estimateCoveragePercent: 100,
    });

    const partialAgg = aggregateAiUsageRows([
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "standard",
        inputTokens: 500,
        outputTokens: 200,
        estimatedCostUsd: 0.01,
        latencyMs: 300,
        success: true,
        fallback: false,
        unknownOutcome: false,
      },
      {
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "standard",
        inputTokens: null,
        outputTokens: null,
        estimatedCostUsd: null,
        latencyMs: 400,
        success: false,
        fallback: true,
        unknownOutcome: true,
      },
    ]);
    assert.equal(partialAgg.totals.costStatus, "PARTIAL");
    assert.equal(partialAgg.totals.pricedEvents, 1);
    assert.equal(partialAgg.totals.unpricedEvents, 1);
    assert.equal(partialAgg.totals.estimateCoveragePercent, 50);
    assert.equal(partialAgg.totals.tokensUnreportedEvents, 1);
    assert.equal(partialAgg.totals.estimatedCostUsd, 0.01);

    const unknownAgg = aggregateAiUsageRows([
      {
        provider: "anthropic",
        model: "claude",
        qualityTier: "standard",
        inputTokens: null,
        outputTokens: null,
        estimatedCostUsd: null,
        latencyMs: 500,
        success: false,
        fallback: false,
        unknownOutcome: true,
      },
    ]);
    assert.equal(unknownAgg.totals.costStatus, "UNKNOWN");
    assert.equal(unknownAgg.totals.estimatedCostUsd, null);
    assert.equal(unknownAgg.totals.knownEstimatedCostUsd, null);

    const okQuery = parseAnalyticsAiUsageTrendsQuery({
      startDate: "2026-12-01T00:00:00Z",
      endDate: "2026-12-10T23:59:59Z",
    });
    assert.ok(okQuery.startDate && okQuery.endDate);
    assert.throws(() =>
      parseAnalyticsAiUsageTrendsQuery({
        startDate: "2026-01-01T00:00:00Z",
        endDate: "2026-04-04T23:59:59Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsAiUsageTrendsQuery({ campaignId: "invalid" }),
    );
    assert.equal(
      ANALYTICS_AI_USAGE_DEFINITIONS.mediaActualCostUsd.sourceTable,
      "MediaGeneration",
    );
  });

  test("ANALYTICS-01F hardens CSV cells against formula injection, leading whitespace, control chars, quotes, commas, multiline, and Unicode", () => {
    function parseRfc4180Csv(csvText: string): string[][] {
      const text = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
      const rows: string[][] = [];
      let row: string[] = [];
      let cell = "";
      let inQuotes = false;
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') {
              cell += '"';
              i += 1;
            } else {
              inQuotes = false;
            }
          } else {
            cell += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(cell);
          cell = "";
        } else if (ch === "\r" && text[i + 1] === "\n") {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = "";
          i += 1;
        } else if (ch === "\n") {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = "";
        } else {
          cell += ch;
        }
      }
      if (cell.length > 0 || row.length > 0) {
        row.push(cell);
        rows.push(row);
      }
      return rows;
    }

    assert.equal(sanitizeCsvCell("=CMD('calc')"), "\"'=CMD('calc')\"");
    assert.equal(sanitizeCsvCell("+1+2"), '"\'+1+2"');
    assert.equal(sanitizeCsvCell("-SUM(A1:A2)"), '"\'-SUM(A1:A2)"');
    assert.equal(sanitizeCsvCell("@SUM(1,1)"), '"\'@SUM(1,1)"');
    assert.equal(sanitizeCsvCell("  =CMD('x')"), "\"'  =CMD('x')\"");
    assert.equal(sanitizeCsvCell("\t+2+2"), '"\'\t+2+2"');
    assert.equal(sanitizeCsvCell("\n @SUM(A1)"), '"\'\n @SUM(A1)"');
    assert.equal(
      sanitizeCsvCell("\u00A0=HYPERLINK()"),
      '"\'\u00A0=HYPERLINK()"',
    );
    assert.equal(
      sanitizeCsvCell("\u0000\u0007=CMD('bell')"),
      "\"'=CMD('bell')\"",
    );
    assert.equal(sanitizeCsvCell("safe\u0008value\u007F!"), "safevalue!");
    assert.equal(
      sanitizeCsvCell('Quote "hi", team\nLine 2\r\nLine 3'),
      '"Quote ""hi"", team\nLine 2\nLine 3"',
    );
    assert.equal(
      sanitizeCsvCell("Café 🚀 — हिंदी / 日本語"),
      "Café 🚀 — हिंदी / 日本語",
    );
    assert.equal(sanitizeCsvCell(-12), "-12");

    const sampleRow = formatCsvRow([
      "=1+1",
      "  \t-SUM(A1)",
      "\u0001@IMPORTXML",
      'Campaign, "2026"\nLine 2',
      "Café 🚀 हिंदी",
    ]);
    const parsedSingle = parseRfc4180Csv(`${sampleRow}\r\n`);
    assert.deepEqual(parsedSingle, [
      [
        "'=1+1",
        "'  \t-SUM(A1)",
        "'@IMPORTXML",
        'Campaign, "2026"\nLine 2',
        "Café 🚀 हिंदी",
      ],
    ]);

    const csvOut = serializeAnalyticsCsvReport({
      readOnly: true,
      scope: "internal-workspace-analytics",
      generatedAt: "2026-12-18T00:00:00.000Z",
      role: "OWNER",
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      window: {
        startDate: "2026-12-01T00:00:00.000Z",
        endDate: "2026-12-02T23:59:59.999Z",
      },
      limits: {
        campaignsPageTake: 10,
        drilldownPageTake: 15,
        campaignsLoaded: 1,
        campaignsTotalCount: 3,
        campaignsTruncated: true,
        drilldownLoaded: 1,
        drilldownTotalCount: 4,
        drilldownTruncated: true,
        paginationNotice: "Loaded rows are partial.",
        trendsMaxDays: 93,
        trendsIncluded: true,
        aiUsageTrendsIncluded: false,
        trendsUnavailableReason: null,
      },
      overview: {
        content: {
          total: 4,
          byStatus: { DRAFT: 1, REVIEW: 1, APPROVED: 2, ARCHIVED: 0 },
          approvalRatePercent: 50,
        },
        campaigns: { total: 3 },
        assets: { total: 1, active: 1, archived: 0, totalBytes: 512 },
        production: {
          aiJobs: { total: 1, succeeded: 1, failed: 0 },
          renderJobs: { total: 1, succeeded: 1, approved: 1 },
          mediaGenerations: { total: 1, succeeded: 1, failed: 0 },
        },
        publishing: {
          activeConnections: 1,
          intents: { total: 1 },
          schedules: { total: 0, scheduled: 0 },
          attempts: { total: 1, confirmed: 1, unknown: 0 },
        },
      },
      trends: {
        window: {
          startDay: "2026-12-01",
          endDay: "2026-12-02",
          dayCount: 2,
          windowSource: "EXPLICIT",
          isPartial: false,
        },
        filters: { campaignId: null, campaignName: null },
        totals: {
          contentCreated: 2,
          rendersSucceeded: 1,
          confirmedPublications: 1,
        },
        comparison: null,
        days: [
          {
            date: "2026-12-01",
            contentCreated: 2,
            rendersSucceeded: 1,
            confirmedPublications: 1,
            isPartial: false,
            partialReason: null,
          },
        ],
      },
      campaigns: {
        totalCount: 3,
        nextCursor: "next-cur",
        items: [
          {
            id: "camp-1",
            name: '=HYPERLINK("https://evil.test","Click")',
            goal: "  +SUM(1,2)\nCaf\u00e9 \u{1F680}",
            contentTotal: 2,
            approvalRatePercent: 50,
            publicationIntentCount: 1,
            confirmedPublicationCount: 1,
          },
        ],
      },
      aiUsage: {
        totals: {
          events: 1,
          succeeded: 0,
          failed: 1,
          unknownOutcomeCount: 1,
          inputTokens: 0,
          outputTokens: 0,
          costStatus: "UNKNOWN",
          estimatedCostUsd: null,
          mediaGenerations: 1,
          mediaQuotedCredits: 2,
          mediaActualCostStatus: "COMPLETE",
          mediaActualCostUsd: 0.08,
        },
        byProviderModel: [],
      },
      drilldown: {
        domain: "content",
        totalCount: 4,
        nextCursor: "next-d",
        items: [
          {
            id: "cnt-1",
            title: 'Quote "Danger", \u0007@CMD\nSecond line',
            status: "APPROVED",
            platform: "YouTube",
            revision: 1,
            campaignName: "=Campaign",
            createdAt: "2026-12-01T12:00:00.000Z",
          },
        ],
      },
    });

    assert.equal(csvOut.startsWith("\uFEFF"), true);
    const parsedMatrix = parseRfc4180Csv(csvOut);
    assert.deepEqual(parsedMatrix[0], [...ANALYTICS_CSV_HEADERS]);
    for (const row of parsedMatrix) {
      assert.equal(row.length, ANALYTICS_CSV_HEADERS.length);
    }
    const serializedRows = parsedMatrix.map((r) => r.join("|")).join("\n");
    assert.ok(serializedRows.includes("'=HYPERLINK("));
    assert.ok(serializedRows.includes("'  +SUM(1,2)\nCafé 🚀"));
    assert.ok(
      serializedRows.includes(
        'Quote "Danger", \u0007@CMD'.replace("\u0007", ""),
      ),
    );
    assert.ok(serializedRows.includes("'=Campaign"));
    assert.ok(serializedRows.includes("Unknown"));
    assert.ok(serializedRows.includes("partial_cursor_page (1/3)"));

    // Forbidden field triggers hard refusal
    assert.throws(() =>
      serializeAnalyticsCsvReport({
        ...(JSON.parse(
          JSON.stringify({
            readOnly: true,
            scope: "internal-workspace-analytics",
            generatedAt: "2026-12-18T00:00:00.000Z",
            role: "OWNER",
            externalAnalyticsAvailable: false,
            externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
            window: { startDate: null, endDate: null },
            limits: {
              campaignsPageTake: 10,
              drilldownPageTake: 15,
              campaignsLoaded: 0,
              campaignsTotalCount: 0,
              campaignsTruncated: false,
              drilldownLoaded: 0,
              drilldownTotalCount: 0,
              drilldownTruncated: false,
              paginationNotice: "Complete",
              trendsMaxDays: 93,
              trendsIncluded: false,
              trendsUnavailableReason: null,
            },
            overview: {
              content: {
                total: 0,
                byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
                approvalRatePercent: null,
              },
              campaigns: { total: 0 },
              assets: { total: 0, active: 0, archived: 0, totalBytes: 0 },
              production: {
                aiJobs: { total: 0, succeeded: 0, failed: 0 },
                renderJobs: { total: 0, succeeded: 0, approved: 0 },
                mediaGenerations: { total: 0, succeeded: 0, failed: 0 },
              },
              publishing: {
                activeConnections: 0,
                intents: { total: 0 },
                schedules: { total: 0, scheduled: 0 },
                attempts: { total: 0, confirmed: 0, unknown: 0 },
              },
            },
            campaigns: { totalCount: 0, nextCursor: null, items: [] },
            aiUsage: null,
            drilldown: {
              domain: "content",
              totalCount: 1,
              nextCursor: null,
              items: [{ id: "bad", hook: "secret-hook" }],
            },
          }),
        ) as any),
      }),
    );
  });

  test("ANALYTICS-01H/I/J query validation, outcome-code sanitization, and platform CSV injection hardening", () => {
    const valid = parseAnalyticsPublicationPlatformsQuery({
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-07T23:59:59.999Z",
      campaignId: "00000000-0000-4000-8000-000000000001",
      comparePrevious: "true",
    });
    assert.equal(valid.comparePrevious, "true");
    assert.throws(() =>
      parseAnalyticsPublicationPlatformsQuery({
        startDate: "2026-01-01T00:00:00.000Z",
        endDate: "2026-05-01T23:59:59.999Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsPublicationPlatformsQuery({ extra: "no" }),
    );
    assert.throws(() =>
      parseAnalyticsPublicationPlatformsQuery({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      parseAnalyticsPublicationPlatformsQuery({ campaignId: "not-uuid" }),
    );

    const validPubDrill = parseAnalyticsDrilldownQuery({
      domain: "publications",
      platform: "YOUTUBE",
      outcome: "NO_ATTEMPT",
    });
    assert.equal(validPubDrill.platform, "YOUTUBE");
    assert.equal(validPubDrill.outcome, "NO_ATTEMPT");
    for (const bad of [
      { domain: "content", platform: "YOUTUBE" },
      { domain: "renders", outcome: "CONFIRMED" },
      { domain: "publications", platform: "   " },
      { domain: "publications", outcome: "INVALID_STATE" },
    ]) {
      assert.throws(() => parseAnalyticsDrilldownQuery(bad));
    }

    assert.equal(
      sanitizePublicationOutcomeCode("WORKER_INTERRUPTED"),
      "WORKER_INTERRUPTED",
    );
    assert.equal(
      sanitizePublicationOutcomeCode("https://evil.test/token=abc"),
      null,
    );
    assert.equal(
      sanitizePublicationOutcomeCode("Raw Error: secret leaked"),
      null,
    );
    assert.equal(sanitizePublicationOutcomeCode(null), null);

    assert.equal(PUBLICATION_OUTCOME_FILTERS.length, 7);
    const platformCsv = serializePublicationPlatformsCsv({
      role: "OWNER",
      generatedAt: "2026-12-20T00:00:00.000Z",
      data: {
        readOnly: true,
        externalAnalyticsAvailable: false,
        externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
        cohortDefinition: PUBLICATION_COHORT_DEFINITION,
        window: {
          startDay: "2026-12-05",
          endDay: "2026-12-06",
          dayCount: 2,
          windowSource: "EXPLICIT",
          isPartial: false,
        },
        previousWindow: {
          startDay: "2026-12-03",
          endDay: "2026-12-04",
          dayCount: 2,
          isPartial: false,
        },
        filters: { campaignId: null, campaignName: null },
        comparisonAvailable: true,
        totals: {
          current: {
            total: 2,
            byAttemptState: {
              noAttempt: 1,
              RESERVED: 0,
              SUBMITTING: 0,
              UNKNOWN: 0,
              CONFIRMED: 1,
              REJECTED: 0,
              BLOCKED: 0,
            },
            byIntentStatus: { PREPARED: 2, INVALIDATED: 0, CANCELED: 0 },
          },
          previous: {
            total: 1,
            byAttemptState: {
              noAttempt: 0,
              RESERVED: 0,
              SUBMITTING: 0,
              UNKNOWN: 0,
              CONFIRMED: 1,
              REJECTED: 0,
              BLOCKED: 0,
            },
            byIntentStatus: { PREPARED: 1, INVALIDATED: 0, CANCELED: 0 },
          },
          comparison: {
            total: compareTrendMetric(2, 1),
            confirmed: compareTrendMetric(1, 1),
          },
        },
        platforms: [
          {
            platform: '=CMD("evil")',
            presence: "PREVIOUS_ONLY",
            current: {
              total: 0,
              byAttemptState: {
                noAttempt: 0,
                RESERVED: 0,
                SUBMITTING: 0,
                UNKNOWN: 0,
                CONFIRMED: 0,
                REJECTED: 0,
                BLOCKED: 0,
              },
              byIntentStatus: { PREPARED: 0, INVALIDATED: 0, CANCELED: 0 },
            },
            previous: {
              total: 1,
              byAttemptState: {
                noAttempt: 0,
                RESERVED: 0,
                SUBMITTING: 0,
                UNKNOWN: 0,
                CONFIRMED: 1,
                REJECTED: 0,
                BLOCKED: 0,
              },
              byIntentStatus: { PREPARED: 1, INVALIDATED: 0, CANCELED: 0 },
            },
            comparison: {
              total: compareTrendMetric(0, 1),
              confirmed: compareTrendMetric(0, 1),
            },
          },
        ],
        dataQuality: {
          rawIntentCount: 2,
          eligibleIntentCount: 2,
          foreignOrMissingContentExcluded: 0,
          foreignOrMissingCampaignExcluded: 0,
          inconsistentAttemptLinksExcluded: 0,
          previousRawIntentCount: 1,
          previousEligibleIntentCount: 1,
          previousForeignOrMissingContentExcluded: 0,
          previousForeignOrMissingCampaignExcluded: 0,
          previousInconsistentAttemptLinksExcluded: 0,
          platformsTruncated: false,
          preparationCountedAsPublishing: false,
          outcomesMutableAfterPeriod: true,
          olderRevisionsPreserved: true,
        },
      },
    });
    assert.equal(platformCsv.startsWith("\uFEFF"), true);
    assert.ok(
      platformCsv.includes(PUBLICATION_PLATFORMS_CSV_HEADERS.join(",")),
    );
    assert.ok(platformCsv.includes("PREVIOUS_ONLY"));
    assert.ok(platformCsv.includes('"\'=CMD(""evil"")"'));
    assert.ok(platformCsv.includes("preparation_counted_as_publishing=false"));
  });
});
