import {
  validateTimeSavedCsv,
  validateTimeSavedJson,
} from "../apps/web/app/time-saved-export";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { Prisma, PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  TIME_SAVED_BENCHMARKS,
  TIME_SAVED_BENCHMARK_VERSION,
  buildTimeSavedReport,
  compareTimeSavedMinutes,
  computeManualMinutesForRender,
  computeMeasuredOsMinutes,
  findForbiddenTimeSavedFields,
  resolveTimeSavedWindow,
  serializeTimeSavedCsvReport,
  timeSavedExportQuerySchema,
  timeSavedQuerySchema,
  type TimeSavedCampaignMetadata,
  type TimeSavedContentMetadata,
} from "../packages/core/time-saved";
import {
  buildCommandCenterAlerts,
  computeWorkspaceOnboardingProgress,
  resolveWorkspaceTodayBounds,
} from "../packages/core/onboarding";
import { ValueService } from "../dist/apps/api/src/value";

describe("TIME-SAVED-01 / ONBOARDING-01 Unit Contracts", () => {
  test("query schemas enforce strict ISO offsets, range bounds, pagination, and reject unknown params", () => {
    const def = timeSavedQuerySchema.parse({});
    assert.equal(def.contentTake, 10);
    assert.equal(def.campaignTake, 10);

    assert.throws(() =>
      timeSavedQuerySchema.parse({ startDate: "2026-12-01" }),
    );
    assert.throws(() =>
      timeSavedQuerySchema.parse({
        startDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      timeSavedQuerySchema.parse({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      timeSavedQuerySchema.parse({
        days: "7",
        startDate: "2026-12-01T00:00:00Z",
        endDate: "2026-12-07T00:00:00Z",
      }),
    );
    assert.throws(() =>
      timeSavedQuerySchema.parse({
        startDate: "2025-01-01T00:00:00Z",
        endDate: "2026-12-31T23:59:59Z",
      }),
    );
    assert.throws(() => timeSavedQuerySchema.parse({ extra: "1" }));
    assert.throws(() => timeSavedQuerySchema.parse({ contentTake: "0" }));
    assert.throws(() => timeSavedQuerySchema.parse({ campaignTake: "99" }));

    const exportValid = timeSavedExportQuerySchema.parse({
      format: "csv",
      scope: "content",
      days: "30",
    });
    assert.equal(exportValid.format, "csv");
    assert.equal(exportValid.scope, "content");
  });

  test("elapsed OS calculation and zero-baseline comparison never fabricate infinity or negative durations", () => {
    const t0 = new Date("2026-12-10T10:00:00.000Z");
    const t1 = new Date("2026-12-10T10:08:00.000Z");
    assert.equal(computeMeasuredOsMinutes(t0, t1), 8);
    assert.equal(computeMeasuredOsMinutes(null, t1), null);
    assert.equal(computeMeasuredOsMinutes(t1, t0), null);
    assert.equal(
      computeMeasuredOsMinutes(t0, new Date(t0.getTime() + 48 * 3600000)),
      1440,
    );

    assert.equal(computeManualMinutesForRender(4, 2), 35 + 4 * 8 + 2 * 5);

    const noBase = compareTimeSavedMinutes(120, 0);
    assert.equal(noBase.direction, "NO_BASELINE");
    assert.equal(noBase.deltaPercent, null);
    assert.equal(noBase.deltaMinutes, 120);

    const up = compareTimeSavedMinutes(150, 100);
    assert.equal(up.direction, "UP");
    assert.equal(up.deltaPercent, 50);
  });

  test("buildTimeSavedReport aggregates current/previous/historical without double counting and neutralizes CSV formula injection", () => {
    const now = new Date("2026-12-17T12:00:00.000Z");
    const window = resolveTimeSavedWindow({ days: 7 }, now);
    const campId = "00000000-0000-4000-8000-000000000010";
    const c1Id = "00000000-0000-4000-8000-000000000001";
    const c2Id = "00000000-0000-4000-8000-000000000002";

    const campaigns = new Map<string, TimeSavedCampaignMetadata>([
      [
        campId,
        {
          id: campId,
          name: '+Launch Campaign, "Q4"\nLine2',
          goal: "Awareness",
        },
      ],
    ]);
    const contents = new Map<string, TimeSavedContentMetadata>([
      [
        c1Id,
        {
          id: c1Id,
          title: "=CMD|' /C calc'!A0",
          platform: "YouTube",
          status: "APPROVED",
          campaignId: campId,
          campaignName: '+Launch Campaign, "Q4"\nLine2',
          archivedAt: null,
        },
      ],
      [
        c2Id,
        {
          id: c2Id,
          title: " \t@SUM(A1:B2) नमस्ते 🚀",
          platform: "Instagram",
          status: "ARCHIVED",
          campaignId: null,
          campaignName: null,
          archivedAt: new Date(0),
        },
      ],
    ]);

    const events = [
      // Current window: strategy (120 manual - 2 OS = 118), render (35+24+5=64 manual - 1.5 OS = 62.5), missing timing media (45 manual, null OS = 45)
      {
        kind: "ai_strategy" as const,
        occurredAt: new Date("2026-12-16T10:00:00.000Z"),
        estimatedManualMinutes:
          TIME_SAVED_BENCHMARKS.ai_strategy.baseManualMinutes,
        measuredOsMinutes: 2,
      },
      {
        kind: "video_render" as const,
        occurredAt: new Date("2026-12-16T11:00:00.000Z"),
        estimatedManualMinutes: computeManualMinutesForRender(3, 1),
        measuredOsMinutes: 1.5,
        reusedScenes: 1,
        contentId: c1Id,
      },
      {
        kind: "media_image" as const,
        occurredAt: new Date("2026-12-15T11:00:00.000Z"),
        estimatedManualMinutes: 45,
        measuredOsMinutes: null,
        contentId: c2Id,
      },
      // Previous window: content (90 - 1 = 89)
      {
        kind: "ai_content" as const,
        occurredAt: new Date("2026-12-09T11:00:00.000Z"),
        estimatedManualMinutes: 90,
        measuredOsMinutes: 1,
      },
      // Older historical: scheduled publish (15 - 0.5 = 14.5)
      {
        kind: "scheduled_publish" as const,
        occurredAt: new Date("2026-11-01T10:00:00.000Z"),
        estimatedManualMinutes: 15,
        measuredOsMinutes: 0.5,
        contentId: c1Id,
      },
    ];

    const report = buildTimeSavedReport({
      organizationId: "org-1",
      organizationName: "=EvilOrgName",
      timezone: "Asia/Kolkata",
      events,
      contents,
      campaigns,
      window,
      pagination: {
        contentSkip: 0,
        contentTake: 10,
        campaignSkip: 0,
        campaignTake: 10,
      },
      now,
    });

    assert.equal(report.benchmarkVersion, TIME_SAVED_BENCHMARK_VERSION);
    assert.equal(report.coverage.complete, true);
    assert.equal(report.summary.current.itemCount, 3);
    assert.equal(report.summary.current.estimatedManualMinutes, 229);
    assert.equal(report.summary.current.measuredEstimatedManualMinutes, 184);
    assert.equal(report.summary.current.unmeasuredEstimatedManualMinutes, 45);
    assert.equal(report.summary.current.measuredOsMinutes, 3.5);
    // Missing-timing media (45m manual, null OS) is excluded from measured net savings
    assert.equal(report.summary.current.signedMeasuredNetMinutes, 180.5);
    assert.equal(report.summary.current.netTimeSavedMinutes, 180.5);
    assert.equal(report.summary.current.incompleteTiming, true);
    assert.equal(report.summary.current.missingTimingItems, 1);

    assert.equal(report.summary.previousPeriod.netTimeSavedMinutes, 89);
    assert.equal(report.summary.historical.itemCount, 5);
    assert.equal(report.summary.historical.netTimeSavedMinutes, 284);

    assert.equal(report.byContent.items.length, 2);
    assert.equal(report.byContent.unassignedCurrent.itemCount, 1);
    assert.equal(report.byCampaign.items.length, 1);
    assert.equal(report.byCampaign.unassignedCurrent.itemCount, 2);

    const csv = serializeTimeSavedCsvReport(report, "all");
    validateTimeSavedJson(report, report);
    for (const scope of ["all", "automation", "content", "campaign"] as const) {
      validateTimeSavedCsv(
        serializeTimeSavedCsvReport(
          { ...report, organizationName: 'Acme, "भारत"\nHQ' },
          scope,
        ),
        report,
        scope,
      );
    }
    for (const change of [
      { organizationId: "other" },
      { window: {} },
      { byContent: null },
      { coverage: { prompt: "private" } },
    ])
      assert.throws(() =>
        validateTimeSavedJson({ ...report, ...change }, report),
      );
    for (const bad of [
      csv.replace("report_info", "other"),
      csv.replace("scope=all", "scope=content"),
      csv.replace("section,", "actorId,"),
      csv.replace("Current period time saved", "=1+1"),
      csv.replace("Current period time saved", "additional,column"),
    ])
      assert.throws(() => validateTimeSavedCsv(bad, report, "all"));
    assert.throws(() =>
      validateTimeSavedCsv(csv, { ...report, organizationId: "other" }, "all"),
    );
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("\r\n"));
    assert.ok(csv.includes("'=EvilOrgName"));
    assert.ok(csv.includes("'=CMD"));
    assert.ok(csv.includes("'+Launch Campaign"));
    assert.ok(
      csv.includes("'\t@SUM(A1:B2)") || csv.includes("' \t@SUM(A1:B2)"),
    );
    assert.ok(csv.includes("नमस्ते 🚀"));
    assert.ok(csv.includes("source_coverage=COMPLETE"));

    // Synthetic arithmetic edge cases:
    // (a) Single 10m estimate missing timing -> 0 net saved, 10 unmeasured
    const unmeasuredOnly = buildTimeSavedReport({
      organizationId: "org-edge",
      organizationName: "Edge Org",
      timezone: "UTC",
      events: [
        {
          kind: "scheduled_publish",
          occurredAt: new Date("2026-12-16T10:00:00.000Z"),
          estimatedManualMinutes: 10,
          measuredOsMinutes: null,
        },
      ],
      contents: new Map(),
      campaigns: new Map(),
      window,
      pagination: {
        contentSkip: 0,
        contentTake: 10,
        campaignSkip: 0,
        campaignTake: 10,
      },
      now,
    });
    assert.equal(unmeasuredOnly.summary.current.netTimeSavedMinutes, 0);
    assert.equal(unmeasuredOnly.summary.current.measuredOsMinutes, 0);
    assert.equal(
      unmeasuredOnly.summary.current.unmeasuredEstimatedManualMinutes,
      10,
    );
    assert.equal(unmeasuredOnly.summary.current.timingCoveragePercent, 0);

    // (b) Two 10m estimates with OS durations 15m and 5m -> comparable total (20 - 20 = 0), positiveOnly = 5
    const netBeforeFloor = buildTimeSavedReport({
      organizationId: "org-edge",
      organizationName: "Edge Org",
      timezone: "UTC",
      events: [
        {
          kind: "scheduled_publish",
          occurredAt: new Date("2026-12-16T10:00:00.000Z"),
          estimatedManualMinutes: 10,
          measuredOsMinutes: 15,
        },
        {
          kind: "scheduled_publish",
          occurredAt: new Date("2026-12-16T11:00:00.000Z"),
          estimatedManualMinutes: 10,
          measuredOsMinutes: 5,
        },
      ],
      contents: new Map(),
      campaigns: new Map(),
      window,
      pagination: {
        contentSkip: 0,
        contentTake: 10,
        campaignSkip: 0,
        campaignTake: 10,
      },
      now,
    });
    assert.equal(netBeforeFloor.summary.current.estimatedManualMinutes, 20);
    assert.equal(netBeforeFloor.summary.current.measuredOsMinutes, 20);
    assert.equal(netBeforeFloor.summary.current.signedMeasuredNetMinutes, 0);
    assert.equal(netBeforeFloor.summary.current.netTimeSavedMinutes, 0);
    assert.equal(netBeforeFloor.summary.current.positiveOnlySavedMinutes, 5);
    assert.equal(
      serializeTimeSavedCsvReport(netBeforeFloor, "all").includes(
        "positive_only_min=5",
      ),
      true,
    );

    assert.deepEqual(
      findForbiddenTimeSavedFields({
        nested: { prompt: "leak", runToken: "secret" },
      }),
      ["nested.prompt", "nested.runToken"],
    );
  });

  test("onboarding 8-stage derivation distinguishes prepared intents from confirmed publications and role alerts stay bounded", () => {
    const todayKolkata = resolveWorkspaceTodayBounds(
      "Asia/Kolkata",
      new Date("2026-12-17T20:00:00.000Z"), // 2026-12-18 01:30 IST
    );
    assert.equal(todayKolkata.localDate, "2026-12-18");
    assert.equal(
      todayKolkata.todayStartUtc.toISOString(),
      "2026-12-17T18:30:00.000Z",
    );
    assert.equal(
      todayKolkata.todayEndUtc.toISOString(),
      "2026-12-18T18:30:00.000Z",
    );

    const progress = computeWorkspaceOnboardingProgress({
      profile: {
        name: "Brand",
        industry: "SaaS",
        products: "Platform",
        audience: "Founders",
        problems: "Time waste",
        usp: "Automated",
        goals: "Growth",
        platforms: ["YouTube"],
      },
      creativeDna: { voice: "Clear", visualStyle: "Minimal" },
      activeConnectionCount: 1,
      succeededStrategyCount: 1,
      approvedStrategyCount: 0,
      inFlightStrategyCount: 0,
      contentCount: 2,
      approvedContentCount: 1,
      preparedIntentsCount: 1,
      scheduledCount: 1,
      confirmedPublicationCount: 0,
    });

    assert.equal(progress.completedCount, 7);
    assert.equal(progress.totalCount, 8);
    assert.equal(progress.percent, 88);
    const pubStage = progress.milestones.find(
      (m) => m.id === "first_publication",
    );
    assert.equal(pubStage?.done, false);
    assert.equal(pubStage?.status, "IN_PROGRESS");

    const clientAlerts = buildCommandCenterAlerts({
      role: "CLIENT",
      unknownAttemptCount: 2,
      needsReviewScheduleCount: 1,
      failedAi7d: 3,
      failedMedia7d: 1,
      failedRender7d: 1,
      connectionAttentionCount: 1,
      creditMode: "credits",
      creditAvailable: 5,
      creditLowThreshold: 20,
      onboarding: progress,
    });
    assert.equal(
      clientAlerts.some((a) => a.code !== "onboarding_next_step"),
      false,
    );

    for (const role of [
      "OWNER",
      "ADMIN",
      "ANALYST",
      "EDITOR",
      "CREATOR",
      "CLIENT",
    ] as const) {
      const alerts = buildCommandCenterAlerts({
        role,
        unknownAttemptCount: 0,
        needsReviewScheduleCount: 0,
        failedAi7d: 0,
        failedMedia7d: 0,
        failedRender7d: 0,
        connectionAttentionCount: 0,
        creditMode: "credits",
        creditAvailable: 0,
        creditLowThreshold: 20,
        onboarding: progress,
      });
      assert.equal(
        alerts.some((a) => a.code === "low_credits"),
        role === "OWNER" || role === "ADMIN",
        role,
      );
    }
    const ownerAlerts = buildCommandCenterAlerts({
      role: "OWNER",
      unknownAttemptCount: 2,
      needsReviewScheduleCount: 1,
      failedAi7d: 1,
      failedMedia7d: 0,
      failedRender7d: 0,
      connectionAttentionCount: 1,
      creditMode: "credits",
      creditAvailable: 5,
      creditLowThreshold: 20,
      onboarding: progress,
    });
    assert.deepEqual(
      ownerAlerts.map((a) => a.code),
      [
        "publication_unknown",
        "schedule_needs_review",
        "failed_jobs_recent",
        "connection_attention",
        "low_credits",
      ],
    );
  });
});

describe("TIME-SAVED-01 / ONBOARDING-01 PGlite ValueService Contracts", () => {
  let dbNode: PGlite;
  let server: PGLiteSocketServer;
  let prisma: PrismaClient;
  let service: ValueService;

  before(async () => {
    dbNode = await PGlite.create();
    for (const migration of applicationMigrations(
      fileURLToPath(new URL("..", import.meta.url)),
    )) {
      await dbNode.exec(migration.sql);
    }
    server = new PGLiteSocketServer({ db: dbNode, host: "127.0.0.1", port: 0 });
    await server.start();
    const rawUrl = server.getServerConn();
    const baseUrl = rawUrl.startsWith("postgresql://")
      ? rawUrl
      : `postgresql://postgres:postgres@${rawUrl}/postgres`;
    const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
    service = new ValueService(prisma as any);
  });

  after(async () => {
    await prisma?.$disconnect();
    await server?.stop();
    await dbNode?.close();
  });

  test("ValueService isolates tenants, computes exact time saved, logs exports, and filters CLIENT telemetry", async () => {
    const now = new Date();
    const userId = randomUUID();
    await prisma.user.create({
      data: {
        id: userId,
        email: `val-${userId}@example.test`,
        name: "Value Owner",
        passwordHash: "hash-not-exposed",
      },
    });

    const orgA = await prisma.organization.create({
      data: { name: "Value Org Alpha", timezone: "Asia/Kolkata" },
    });
    const orgB = await prisma.organization.create({
      data: { name: "Value Org Beta", timezone: "UTC" },
    });

    const campA = await prisma.campaign.create({
      data: {
        organizationId: orgA.id,
        name: "Alpha Launch",
        goal: "Product launch",
        audience: "Developers",
      },
    });

    const contentA = await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campA.id,
        title: "Alpha Video Draft",
        platform: "YouTube",
        format: "video",
        status: "APPROVED",
        createdBy: userId,
        plannedAt: now,
      },
    });

    await prisma.aIJob.create({
      data: {
        organizationId: orgA.id,
        actorId: userId,
        requestKey: randomUUID(),
        task: "strategy",
        input: { prompt: "SECRET_RAW_PROMPT_MUST_NOT_LEAK" },
        status: "SUCCEEDED",
        startedAt: new Date(now.getTime() - 120000),
        completedAt: now,
      },
    });

    await prisma.renderJob.create({
      data: {
        organizationId: orgA.id,
        contentId: contentA.id,
        contentRevision: 1,
        actorId: userId,
        requestKey: randomUUID(),
        requestHash: "h1",
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 3,
        reusedScenes: 1,
        startedAt: new Date(now.getTime() - 60000),
        completedAt: now,
        approvedAt: now,
        approvedBy: userId,
      },
    });

    // Org Beta job must never leak into Org Alpha
    await prisma.aIJob.create({
      data: {
        organizationId: orgB.id,
        actorId: userId,
        requestKey: randomUUID(),
        task: "content",
        input: { prompt: "BETA_SECRET_PROMPT" },
        status: "SUCCEEDED",
        startedAt: new Date(now.getTime() - 60000),
        completedAt: now,
      },
    });

    const report = await service.getTimeSaved(orgA.id, { days: "30" });
    assert.equal(report.summary.current.itemCount, 2);
    assert.equal(report.summary.current.estimatedManualMinutes, 120 + 64);
    assert.equal(report.summary.current.measuredOsMinutes, 3);
    assert.equal(report.summary.current.netTimeSavedMinutes, 181);
    assert.equal(report.byContent.items[0]?.contentId, contentA.id);
    assert.equal(report.byCampaign.items[0]?.campaignId, campA.id);
    assert.deepEqual(findForbiddenTimeSavedFields(report), []);
    assert.equal(JSON.stringify(report).includes("SECRET_RAW_PROMPT"), false);

    const exported = await service.exportTimeSaved(orgA.id, userId, {
      format: "csv",
      scope: "all",
      days: "30",
    });
    assert.ok(exported.body.includes("Alpha Launch"));
    assert.ok(exported.body.includes("Alpha Video Draft"));
    assert.equal(exported.body.includes("Value Org Beta"), false);

    const audit = await prisma.auditLog.findFirst({
      where: { organizationId: orgA.id, action: "time_saved.exported" },
    });
    assert.ok(audit);

    // A root read or nested transaction would fail with this restricted client.
    let snapshots = 0;
    const commandService = new ValueService({
      $transaction: (
        read: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options: {
          isolationLevel: Prisma.TransactionIsolationLevel;
          timeout: number;
        },
      ) =>
        prisma.$transaction(async (tx) => {
          snapshots++;
          const result = await read(tx);
          const [mode] = await tx.$queryRaw<
            Array<{ isolation: string; read_only: string }>
          >`SELECT current_setting('transaction_isolation') AS isolation, current_setting('transaction_read_only') AS read_only`;
          assert.deepEqual(mode, {
            isolation: "repeatable read",
            read_only: "on",
          });
          return result;
        }, options),
    } as any);
    const ownerCmd = await commandService.getCommandCenter(orgA.id, "OWNER");
    assert.equal(snapshots, 1);
    const analystCmd = await commandService.getCommandCenter(
      orgA.id,
      "ANALYST",
    );
    assert.equal(snapshots, 2);
    assert.equal(analystCmd.timeSaved.availableForRole, true);
    assert.equal(
      analystCmd.alerts.some((a: any) => a.code === "low_credits"),
      false,
    );
    assert.equal(ownerCmd.timeSaved.availableForRole, true);
    assert.equal(ownerCmd.contentReady.approvedContentCount, 1);
    assert.equal(ownerCmd.contentReady.approvedRenderCount, 1);
    assert.equal(ownerCmd.todaysPlan.plannedTodayCount, 1);

    const clientCmd = await service.getCommandCenter(orgA.id, "CLIENT");
    assert.equal(clientCmd.timeSaved.availableForRole, false);
    assert.equal(clientCmd.todaysPlan.contentInReviewCount, 0);

    // Regression checks for PR #38 findings:
    // 1. Cross-tenant foreign link on ContentItem -> Campaign & PublicationSchedule -> Intent/Content
    const campB = await prisma.campaign.create({
      data: {
        organizationId: orgB.id,
        name: "BETA_SECRET_CAMPAIGN_LEAK",
        goal: "Private",
        audience: "Beta",
      },
    });
    const contentB = await prisma.contentItem.create({
      data: {
        organizationId: orgB.id,
        campaignId: campB.id,
        title: "BETA_SECRET_CONTENT_TITLE",
        platform: "Instagram",
        format: "video",
        status: "APPROVED",
        createdBy: userId,
      },
    });
    const crossCampContent = await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campB.id, // inconsistent cross-tenant campaign pointer
        title: "Alpha Cross Campaign Content",
        platform: "YouTube",
        format: "video",
        status: "APPROVED",
        createdBy: userId,
      },
    });
    await prisma.renderJob.create({
      data: {
        organizationId: orgA.id,
        contentId: crossCampContent.id,
        contentRevision: 1,
        actorId: userId,
        requestKey: randomUUID(),
        requestHash: "h-cross-camp",
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 1,
        startedAt: new Date(now.getTime() - 60000),
        completedAt: now,
      },
    });

    const connA = await prisma.socialConnection.create({
      data: {
        organizationId: orgA.id,
        provider: "YOUTUBE",
        externalAccountId: `yt-a-${randomUUID()}`,
        accountLabel: "Alpha Channel",
        scopes: ["youtube.upload"],
        accessTokenCiphertext: "enc-a",
      },
    });
    const connB = await prisma.socialConnection.create({
      data: {
        organizationId: orgB.id,
        provider: "YOUTUBE",
        externalAccountId: `yt-b-${randomUUID()}`,
        accountLabel: "Beta Channel",
        scopes: ["youtube.upload"],
        accessTokenCiphertext: "enc-b",
      },
    });
    const foreignIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgB.id,
        contentId: contentB.id,
        contentRevision: 1,
        platform: "BetaPrivatePlatform",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "fh1",
        status: "PREPARED",
        createdBy: userId,
      },
    });

    // Confirmed schedule missing claimedAt must NOT use dueAt as startedAt (counts missing timing)
    const todayBounds = resolveWorkspaceTodayBounds("Asia/Kolkata", now);
    await prisma.publicationSchedule.create({
      data: {
        organizationId: orgA.id,
        intentId: foreignIntent.id, // foreign intent link in orgA schedule
        connectionId: connA.id,
        actorId: userId,
        requestKey: randomUUID(),
        dueAt: new Date(todayBounds.todayStartUtc.getTime() + 60_000),
        status: "CONFIRMED",
        claimedAt: null,
        completedAt: now,
      },
    });

    const leakedReport = await service.getTimeSaved(orgA.id, { days: "30" });
    assert.equal(leakedReport.summary.current.missingTimingItems, 1);
    assert.equal(
      JSON.stringify(leakedReport).includes("BETA_SECRET_CAMPAIGN_LEAK"),
      false,
    );
    assert.equal(
      JSON.stringify(leakedReport).includes("BETA_SECRET_CONTENT_TITLE"),
      false,
    );
    const leakedCsv = await service.exportTimeSaved(orgA.id, userId, {
      format: "csv",
      scope: "all",
      days: "30",
    });
    assert.equal(leakedCsv.body.includes("BETA_SECRET_CAMPAIGN_LEAK"), false);

    // 2. Daily plan: 7 eligible schedules + 1 canceled + 1 stale revision + 1 outside local day + foreign schedule above
    const planContent = await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Plan Schedule Item",
        platform: "YouTube",
        format: "video",
        status: "APPROVED",
        revision: 2,
        createdBy: userId,
      },
    });
    for (let i = 0; i < 7; i += 1) {
      const intent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: planContent.id,
          contentRevision: 2,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: `plan-${i}`,
          status: "PREPARED",
          createdBy: userId,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: orgA.id,
          intentId: intent.id,
          connectionId: connA.id,
          actorId: userId,
          requestKey: randomUUID(),
          dueAt: new Date(
            todayBounds.todayStartUtc.getTime() +
              (i < 2 ? 120_000 : (i + 2) * 60_000),
          ),
          status: "SCHEDULED",
        },
      });
    }
    const canceledIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: planContent.id,
        contentRevision: 2,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "plan-canceled",
        status: "PREPARED",
        createdBy: userId,
      },
    });
    await prisma.publicationSchedule.create({
      data: {
        organizationId: orgA.id,
        intentId: canceledIntent.id,
        connectionId: connA.id,
        actorId: userId,
        requestKey: randomUUID(),
        dueAt: new Date(todayBounds.todayStartUtc.getTime() + 60_000),
        status: "CANCELED",
      },
    });
    const staleIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: planContent.id,
        contentRevision: 1, // stale compared to revision 2
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "plan-stale",
        status: "PREPARED",
        createdBy: userId,
      },
    });
    await prisma.publicationSchedule.create({
      data: {
        organizationId: orgA.id,
        intentId: staleIntent.id,
        connectionId: connA.id,
        actorId: userId,
        requestKey: randomUUID(),
        dueAt: new Date(todayBounds.todayStartUtc.getTime() + 60_000),
        status: "SCHEDULED",
      },
    });
    const nextDayIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: planContent.id,
        contentRevision: 2,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "plan-tomorrow",
        status: "PREPARED",
        createdBy: userId,
      },
    });
    await prisma.publicationSchedule.create({
      data: {
        organizationId: orgA.id,
        intentId: nextDayIntent.id,
        connectionId: connB.id,
        actorId: userId,
        requestKey: randomUUID(),
        dueAt: todayBounds.todayEndUtc, // exact exclusive upper bound (tomorrow local day)
        status: "SCHEDULED",
      },
    });

    const planCmd = await service.getCommandCenter(orgA.id, "OWNER");
    assert.equal(planCmd.todaysPlan.scheduledTodayCount, 7);
    assert.equal(planCmd.todaysPlan.schedules.length, 6);
    assert.equal(
      JSON.stringify(planCmd).includes("BETA_SECRET_CONTENT_TITLE"),
      false,
    );
    assert.equal(
      JSON.stringify(planCmd).includes("BetaPrivatePlatform"),
      false,
    );

    // 3. Late completion & cutoff truncation disclosure + complete historical SQL aggregation
    await prisma.aIJob.create({
      data: {
        organizationId: orgA.id,
        actorId: userId,
        requestKey: randomUUID(),
        task: "content",
        input: {},
        status: "SUCCEEDED",
        startedAt: new Date(now.getTime() - 60_000),
        completedAt: now,
        createdAt: new Date(now.getTime() - 200 * 24 * 60 * 60 * 1000), // created 200d ago, completed today!
      },
    });
    const fullWithLate = await service.getTimeSaved(orgA.id, { days: "30" });
    assert.equal(fullWithLate.summary.current.itemCount, 5);
    assert.equal(fullWithLate.coverage.complete, true);

    const truncatedReport = await service.getTimeSaved(
      orgA.id,
      { days: "30" },
      { sourceLimit: 1 },
    );
    assert.equal(truncatedReport.coverage.complete, false);
    assert.equal(
      truncatedReport.coverage.truncatedSources.includes("ai_jobs"),
      true,
    );
    assert.equal(truncatedReport.summary.comparison.incompleteCoverage, true);
    const truncatedCsv = await service.exportTimeSaved(
      orgA.id,
      userId,
      { format: "csv", scope: "all", days: "30" },
      { sourceLimit: 1 },
    );
    assert.equal(truncatedCsv.body.includes("source_coverage=PARTIAL"), true);
  });
});
