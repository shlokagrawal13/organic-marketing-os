import { Prisma } from "@prisma/client";
import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import {
  creditPolicy,
  creditsLowThreshold,
} from "../../../packages/core/credits";
import {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
  buildCommandCenterAlerts,
  canViewCommandCenterCredits,
  canViewOperationalTelemetry,
  computeWorkspaceOnboardingProgress,
  resolveWorkspaceTodayBounds,
} from "../../../packages/core/onboarding";
import {
  TIME_SAVED_BENCHMARKS,
  TIME_SAVED_ROLES,
  buildTimeSavedReport,
  computeManualMinutesForRender,
  computeMeasuredOsMinutes,
  emptyTimeSavedTotals,
  resolveTimeSavedWindow,
  roundMinutes,
  serializeTimeSavedCsvReport,
  timeSavedExportQuerySchema,
  timeSavedQuerySchema,
  type RawTimeSavedEvent,
  type ResolvedTimeSavedWindow,
  type TimeSavedCampaignMetadata,
  type TimeSavedContentMetadata,
  type TimeSavedEventKind,
  type TimeSavedReportCoverage,
  type TimeSavedTotals,
} from "../../../packages/core/time-saved";
import {
  SOCIAL_EXPIRING_SOON_WINDOW_MS,
  formatSocialHealthMilestoneDetail,
  formatSocialHealthReasons,
  querySocialHealthSummary,
} from "./social-health-summary";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SOURCE_RECORDS = 10000;
const MAX_METADATA_RECORDS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

function extractUuidField(obj: unknown, key: string): string | null {
  if (!obj || typeof obj !== "object") return null;
  const val = (obj as Record<string, unknown>)[key];
  return typeof val === "string" && UUID_RE.test(val) ? val : null;
}

function extractMediaKindAndContent(request: unknown): {
  kind: TimeSavedEventKind;
  contentId: string | null;
} {
  if (!request || typeof request !== "object") {
    return { kind: "media_image", contentId: null };
  }
  const r = request as Record<string, unknown>;
  const rawKind = r.kind;
  const kind: TimeSavedEventKind =
    rawKind === "voice"
      ? "media_voice"
      : rawKind === "video"
        ? "media_video"
        : "media_image";
  const target = r.target;
  const contentId = extractUuidField(target, "contentId");
  return { kind, contentId };
}

@Injectable()
export class ValueService {
  constructor(private db: Db) {}

  private async aggregateHistoricalTotals(
    db: Prisma.TransactionClient,
    organizationId: string,
    cutoff: Date,
  ): Promise<{
    totals: TimeSavedTotals;
    byKind: Map<TimeSavedEventKind, TimeSavedTotals>;
  }> {
    type HistAggRow = {
      kind: string;
      item_count: number;
      measured_items: number;
      missing_items: number;
      est_manual: number;
      measured_est_manual: number;
      unmeasured_est_manual: number;
      measured_os: number;
      positive_only_saved: number;
      reused_scenes: number;
    };

    const cutoffIso = cutoff.toISOString();
    const rows = await db.$queryRaw<HistAggRow[]>`
      WITH all_events AS (
        SELECT
          CASE
            WHEN task = 'strategy' THEN 'ai_strategy'
            WHEN task = 'scene' THEN 'ai_scene'
            ELSE 'ai_content'
          END AS kind,
          CASE
            WHEN task = 'strategy' THEN 120.0
            WHEN task = 'scene' THEN 20.0
            ELSE 90.0
          END AS manual_min,
          CASE
            WHEN "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "completedAt" >= "startedAt"
              THEN ROUND((LEAST(EXTRACT(EPOCH FROM ("completedAt" - "startedAt")), 86400.0) / 60.0)::numeric, 2)::double precision
            ELSE NULL
          END AS os_min,
          0::int AS reused_scenes
        FROM "AIJob"
        WHERE "organizationId" = ${organizationId}
          AND status::text = 'SUCCEEDED'
          AND COALESCE("completedAt", "createdAt") <= (${cutoffIso}::timestamptz AT TIME ZONE 'UTC')

        UNION ALL

        SELECT
          CASE
            WHEN (request->>'kind') = 'voice' THEN 'media_voice'
            WHEN (request->>'kind') = 'video' THEN 'media_video'
            ELSE 'media_image'
          END AS kind,
          CASE
            WHEN (request->>'kind') = 'voice' THEN 30.0
            WHEN (request->>'kind') = 'video' THEN 90.0
            ELSE 45.0
          END AS manual_min,
          CASE
            WHEN "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "completedAt" >= "startedAt"
              THEN ROUND((LEAST(EXTRACT(EPOCH FROM ("completedAt" - "startedAt")), 86400.0) / 60.0)::numeric, 2)::double precision
            ELSE NULL
          END AS os_min,
          0::int AS reused_scenes
        FROM "MediaGeneration"
        WHERE "organizationId" = ${organizationId}
          AND state::text = 'SUCCEEDED'
          AND COALESCE("completedAt", "createdAt") <= (${cutoffIso}::timestamptz AT TIME ZONE 'UTC')

        UNION ALL

        SELECT
          'video_render' AS kind,
          (
            35.0
            + LEAST(50, GREATEST(1, COALESCE("totalScenes", 1))) * 8.0
            + LEAST(LEAST(50, GREATEST(1, COALESCE("totalScenes", 1))), GREATEST(0, COALESCE("reusedScenes", 0))) * 5.0
          ) AS manual_min,
          CASE
            WHEN "startedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "completedAt" >= "startedAt"
              THEN ROUND((LEAST(EXTRACT(EPOCH FROM ("completedAt" - "startedAt")), 86400.0) / 60.0)::numeric, 2)::double precision
            ELSE NULL
          END AS os_min,
          GREATEST(0, COALESCE("reusedScenes", 0))::int AS reused_scenes
        FROM "RenderJob"
        WHERE "organizationId" = ${organizationId}
          AND status::text = 'SUCCEEDED'
          AND COALESCE("completedAt", "createdAt") <= (${cutoffIso}::timestamptz AT TIME ZONE 'UTC')

        UNION ALL

        SELECT
          'scheduled_publish' AS kind,
          15.0 AS manual_min,
          CASE
            WHEN "claimedAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "completedAt" >= "claimedAt"
              THEN ROUND((LEAST(EXTRACT(EPOCH FROM ("completedAt" - "claimedAt")), 86400.0) / 60.0)::numeric, 2)::double precision
            ELSE NULL
          END AS os_min,
          0::int AS reused_scenes
        FROM "PublicationSchedule"
        WHERE "organizationId" = ${organizationId}
          AND status::text = 'CONFIRMED'
          AND COALESCE("completedAt", "dueAt", "createdAt") <= (${cutoffIso}::timestamptz AT TIME ZONE 'UTC')
      )
      SELECT
        kind,
        COUNT(*)::int AS item_count,
        COUNT(os_min)::int AS measured_items,
        (COUNT(*) - COUNT(os_min))::int AS missing_items,
        COALESCE(SUM(manual_min), 0)::double precision AS est_manual,
        COALESCE(SUM(CASE WHEN os_min IS NOT NULL THEN manual_min ELSE 0 END), 0)::double precision AS measured_est_manual,
        COALESCE(SUM(CASE WHEN os_min IS NULL THEN manual_min ELSE 0 END), 0)::double precision AS unmeasured_est_manual,
        COALESCE(SUM(COALESCE(os_min, 0)), 0)::double precision AS measured_os,
        COALESCE(SUM(CASE WHEN os_min IS NOT NULL THEN GREATEST(0.0, manual_min - os_min) ELSE 0.0 END), 0)::double precision AS positive_only_saved,
        COALESCE(SUM(reused_scenes), 0)::int AS reused_scenes
      FROM all_events
      GROUP BY kind
    `;

    const byKind = new Map<TimeSavedEventKind, TimeSavedTotals>();
    const total = emptyTimeSavedTotals();
    for (const r of rows) {
      const kind = r.kind as TimeSavedEventKind;
      const estimatedManualMinutes = roundMinutes(Number(r.est_manual));
      const measuredEstimatedManualMinutes = roundMinutes(
        Number(r.measured_est_manual),
      );
      const unmeasuredEstimatedManualMinutes = roundMinutes(
        Number(r.unmeasured_est_manual),
      );
      const measuredOsMinutes = roundMinutes(Number(r.measured_os));
      const signedMeasuredNetMinutes = roundMinutes(
        measuredEstimatedManualMinutes - measuredOsMinutes,
      );
      const netTimeSavedMinutes = Math.max(0, signedMeasuredNetMinutes);
      const positiveOnlySavedMinutes = roundMinutes(
        Number(r.positive_only_saved),
      );
      const itemCount = Number(r.item_count);
      const measuredTimingItems = Number(r.measured_items);
      const missingTimingItems = Number(r.missing_items);
      const bucket: TimeSavedTotals = {
        estimatedManualMinutes,
        measuredEstimatedManualMinutes,
        unmeasuredEstimatedManualMinutes,
        measuredOsMinutes,
        signedMeasuredNetMinutes,
        netTimeSavedMinutes,
        positiveOnlySavedMinutes,
        itemCount,
        measuredTimingItems,
        missingTimingItems,
        timingCoveragePercent:
          itemCount > 0
            ? Math.round((measuredTimingItems / itemCount) * 100)
            : 0,
        incompleteTiming: missingTimingItems > 0,
        reusedSceneCount: Number(r.reused_scenes),
      };
      byKind.set(kind, bucket);

      total.estimatedManualMinutes = roundMinutes(
        total.estimatedManualMinutes + estimatedManualMinutes,
      );
      total.measuredEstimatedManualMinutes = roundMinutes(
        total.measuredEstimatedManualMinutes + measuredEstimatedManualMinutes,
      );
      total.unmeasuredEstimatedManualMinutes = roundMinutes(
        total.unmeasuredEstimatedManualMinutes +
          unmeasuredEstimatedManualMinutes,
      );
      total.measuredOsMinutes = roundMinutes(
        total.measuredOsMinutes + measuredOsMinutes,
      );
      total.positiveOnlySavedMinutes = roundMinutes(
        total.positiveOnlySavedMinutes + positiveOnlySavedMinutes,
      );
      total.itemCount += itemCount;
      total.measuredTimingItems += measuredTimingItems;
      total.missingTimingItems += missingTimingItems;
      total.incompleteTiming = total.incompleteTiming || missingTimingItems > 0;
      total.reusedSceneCount += Number(r.reused_scenes);
    }
    total.signedMeasuredNetMinutes = roundMinutes(
      total.measuredEstimatedManualMinutes - total.measuredOsMinutes,
    );
    total.netTimeSavedMinutes = Math.max(0, total.signedMeasuredNetMinutes);
    total.timingCoveragePercent =
      total.itemCount > 0
        ? Math.round((total.measuredTimingItems / total.itemCount) * 100)
        : 0;

    return { totals: total, byKind };
  }

  private async fetchWorkspaceAutomationInputs(
    db: Prisma.TransactionClient,
    organizationId: string,
    window: ResolvedTimeSavedWindow,
    now: Date,
    limits?: { sourceLimit?: number; metadataLimit?: number },
  ) {
    const sourceLimit = Math.max(
      1,
      Math.min(MAX_SOURCE_RECORDS, limits?.sourceLimit ?? MAX_SOURCE_RECORDS),
    );
    const metadataLimit = Math.max(
      1,
      Math.min(
        MAX_METADATA_RECORDS,
        limits?.metadataLimit ?? MAX_METADATA_RECORDS,
      ),
    );
    const rangeStart = window.previousStartAt;
    const rangeEnd = window.endAt;

    const [
      org,
      rawAiJobs,
      rawMediaGenerations,
      rawRenderJobs,
      rawSchedules,
      historicalOverride,
    ] = await Promise.all([
      db.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true, timezone: true },
      }),
      db.aIJob.findMany({
        where: {
          organizationId,
          status: "SUCCEEDED",
          OR: [
            { completedAt: { gte: rangeStart, lt: rangeEnd } },
            {
              completedAt: null,
              createdAt: { gte: rangeStart, lt: rangeEnd },
            },
          ],
        },
        select: {
          id: true,
          task: true,
          input: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [
          { completedAt: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        take: sourceLimit + 1,
      }),
      db.mediaGeneration.findMany({
        where: {
          organizationId,
          state: "SUCCEEDED",
          OR: [
            { completedAt: { gte: rangeStart, lt: rangeEnd } },
            {
              completedAt: null,
              createdAt: { gte: rangeStart, lt: rangeEnd },
            },
          ],
        },
        select: {
          id: true,
          request: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [
          { completedAt: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        take: sourceLimit + 1,
      }),
      db.renderJob.findMany({
        where: {
          organizationId,
          status: "SUCCEEDED",
          OR: [
            { completedAt: { gte: rangeStart, lt: rangeEnd } },
            {
              completedAt: null,
              createdAt: { gte: rangeStart, lt: rangeEnd },
            },
          ],
        },
        select: {
          id: true,
          contentId: true,
          content: { select: { organizationId: true } },
          totalScenes: true,
          reusedScenes: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [
          { completedAt: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        take: sourceLimit + 1,
      }),
      db.publicationSchedule.findMany({
        where: {
          organizationId,
          status: "CONFIRMED",
          OR: [
            { completedAt: { gte: rangeStart, lt: rangeEnd } },
            { completedAt: null, dueAt: { gte: rangeStart, lt: rangeEnd } },
          ],
        },
        select: {
          id: true,
          claimedAt: true,
          completedAt: true,
          dueAt: true,
          createdAt: true,
          intent: {
            select: {
              organizationId: true,
              contentId: true,
              content: { select: { organizationId: true } },
            },
          },
        },
        orderBy: [{ completedAt: "desc" }, { dueAt: "desc" }, { id: "desc" }],
        take: sourceLimit + 1,
      }),
      this.aggregateHistoricalTotals(db, organizationId, now),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const truncatedSources: string[] = [];
    if (rawAiJobs.length > sourceLimit) truncatedSources.push("ai_jobs");
    if (rawMediaGenerations.length > sourceLimit)
      truncatedSources.push("media_generations");
    if (rawRenderJobs.length > sourceLimit)
      truncatedSources.push("render_jobs");
    if (rawSchedules.length > sourceLimit)
      truncatedSources.push("publication_schedules");

    const aiJobs = rawAiJobs.slice(0, sourceLimit);
    const mediaGenerations = rawMediaGenerations.slice(0, sourceLimit);
    const renderJobs = rawRenderJobs.slice(0, sourceLimit);
    const schedules = rawSchedules.slice(0, sourceLimit);

    // Collect only referenced content & campaign IDs from fetched events and bound metadata reads.
    const referencedContentIds = new Set<string>();
    const referencedCampaignIds = new Set<string>();

    for (const job of aiJobs) {
      const contentId =
        extractUuidField(job.input, "contentId") ??
        extractUuidField(
          (job.input as Record<string, unknown> | null)?.scene,
          "contentId",
        );
      if (contentId) referencedContentIds.add(contentId);
      const campaignId = extractUuidField(job.input, "campaignId");
      if (campaignId) referencedCampaignIds.add(campaignId);
    }
    for (const media of mediaGenerations) {
      const { contentId } = extractMediaKindAndContent(media.request);
      if (contentId) referencedContentIds.add(contentId);
    }
    for (const render of renderJobs) {
      if (render.content?.organizationId === organizationId) {
        referencedContentIds.add(render.contentId);
      }
    }
    for (const sched of schedules) {
      if (
        sched.intent?.organizationId === organizationId &&
        sched.intent.content?.organizationId === organizationId &&
        sched.intent.contentId
      ) {
        referencedContentIds.add(sched.intent.contentId);
      }
    }

    const allContentIdList = Array.from(referencedContentIds);
    let metadataTruncated = allContentIdList.length > metadataLimit;
    const boundedContentIds = allContentIdList.slice(0, metadataLimit);

    const contentRows =
      boundedContentIds.length > 0
        ? await db.contentItem.findMany({
            where: {
              organizationId,
              id: { in: boundedContentIds },
            },
            select: {
              id: true,
              title: true,
              platform: true,
              status: true,
              campaignId: true,
              campaign: { select: { organizationId: true, name: true } },
            },
            take: metadataLimit,
          })
        : [];

    for (const c of contentRows) {
      if (c.campaignId && c.campaign?.organizationId === organizationId) {
        referencedCampaignIds.add(c.campaignId);
      }
    }

    const allCampaignIdList = Array.from(referencedCampaignIds);
    if (allCampaignIdList.length > metadataLimit) {
      metadataTruncated = true;
    }
    const boundedCampaignIds = allCampaignIdList.slice(0, metadataLimit);

    const campaignRows =
      boundedCampaignIds.length > 0
        ? await db.campaign.findMany({
            where: {
              organizationId,
              id: { in: boundedCampaignIds },
            },
            select: { id: true, name: true, goal: true },
            take: metadataLimit,
          })
        : [];

    const campaigns = new Map<string, TimeSavedCampaignMetadata>();
    for (const camp of campaignRows) {
      campaigns.set(camp.id, {
        id: camp.id,
        name: camp.name,
        goal: camp.goal,
      });
    }

    const contents = new Map<string, TimeSavedContentMetadata>();
    for (const c of contentRows) {
      const ownedCampaign =
        Boolean(c.campaignId) &&
        c.campaign?.organizationId === organizationId &&
        campaigns.has(c.campaignId!);
      contents.set(c.id, {
        id: c.id,
        title: c.title,
        platform: c.platform,
        status: c.status,
        campaignId: ownedCampaign ? c.campaignId : null,
        campaignName: ownedCampaign ? (c.campaign?.name ?? null) : null,
        archivedAt: c.status === "ARCHIVED" ? new Date(0) : null,
      });
    }

    const events: RawTimeSavedEvent[] = [];

    for (const job of aiJobs) {
      const kind: TimeSavedEventKind =
        job.task === "strategy"
          ? "ai_strategy"
          : job.task === "scene"
            ? "ai_scene"
            : "ai_content";
      const contentId =
        extractUuidField(job.input, "contentId") ??
        extractUuidField(
          (job.input as Record<string, unknown> | null)?.scene,
          "contentId",
        );
      const campaignId = extractUuidField(job.input, "campaignId");
      events.push({
        kind,
        occurredAt: job.completedAt ?? job.createdAt,
        estimatedManualMinutes: TIME_SAVED_BENCHMARKS[kind].baseManualMinutes,
        measuredOsMinutes: computeMeasuredOsMinutes(
          job.startedAt,
          job.completedAt,
        ),
        contentId: contentId && contents.has(contentId) ? contentId : null,
        campaignId: campaignId && campaigns.has(campaignId) ? campaignId : null,
      });
    }

    for (const media of mediaGenerations) {
      const { kind, contentId } = extractMediaKindAndContent(media.request);
      events.push({
        kind,
        occurredAt: media.completedAt ?? media.createdAt,
        estimatedManualMinutes: TIME_SAVED_BENCHMARKS[kind].baseManualMinutes,
        measuredOsMinutes: computeMeasuredOsMinutes(
          media.startedAt,
          media.completedAt,
        ),
        contentId: contentId && contents.has(contentId) ? contentId : null,
      });
    }

    for (const render of renderJobs) {
      events.push({
        kind: "video_render",
        occurredAt: render.completedAt ?? render.createdAt,
        estimatedManualMinutes: computeManualMinutesForRender(
          render.totalScenes,
          render.reusedScenes,
        ),
        measuredOsMinutes: computeMeasuredOsMinutes(
          render.startedAt,
          render.completedAt,
        ),
        reusedScenes: Math.max(0, render.reusedScenes),
        contentId:
          render.content?.organizationId === organizationId &&
          contents.has(render.contentId)
            ? render.contentId
            : null,
      });
    }

    for (const sched of schedules) {
      const ownedContentId =
        sched.intent?.organizationId === organizationId &&
        sched.intent.content?.organizationId === organizationId &&
        contents.has(sched.intent.contentId)
          ? sched.intent.contentId
          : null;
      events.push({
        kind: "scheduled_publish",
        occurredAt: sched.completedAt ?? sched.dueAt ?? sched.createdAt,
        estimatedManualMinutes:
          TIME_SAVED_BENCHMARKS.scheduled_publish.baseManualMinutes,
        // Never treat scheduled dueAt as a measured runtime start when claimedAt is absent.
        measuredOsMinutes: computeMeasuredOsMinutes(
          sched.claimedAt,
          sched.completedAt,
        ),
        contentId: ownedContentId,
      });
    }

    const complete = truncatedSources.length === 0 && !metadataTruncated;
    const coverage: TimeSavedReportCoverage = {
      complete,
      truncatedSources,
      metadataTruncated,
      disclosure: complete
        ? null
        : `Window coverage is incomplete (${[
            ...(truncatedSources.length > 0
              ? [
                  `source cap ${sourceLimit} reached in ${truncatedSources.join(", ")}`,
                ]
              : []),
            ...(metadataTruncated
              ? [`metadata cap ${metadataLimit} reached`]
              : []),
          ].join(
            "; ",
          )}); comparisons and totals reflect loaded window records only.`,
    };

    return {
      org,
      events,
      contents,
      campaigns,
      coverage,
      historicalOverride,
    };
  }

  async getTimeSaved(
    organizationId: string,
    rawQuery: unknown,
    limits?: { sourceLimit?: number; metadataLimit?: number },
  ) {
    return this.readTimeSaved(
      this.db,
      new Date(),
      organizationId,
      rawQuery,
      limits,
    );
  }

  private async readTimeSaved(
    db: Prisma.TransactionClient,
    now: Date,
    organizationId: string,
    rawQuery: unknown,
    limits?: { sourceLimit?: number; metadataLimit?: number },
  ) {
    const query = parse(timeSavedQuerySchema, rawQuery);
    const window = resolveTimeSavedWindow(query, now);
    const { org, events, contents, campaigns, coverage, historicalOverride } =
      await this.fetchWorkspaceAutomationInputs(
        db,
        organizationId,
        window,
        now,
        limits,
      );

    return buildTimeSavedReport({
      organizationId: org.id,
      organizationName: org.name,
      timezone: org.timezone,
      events,
      contents,
      campaigns,
      window,
      pagination: {
        q: query.q,
        contentSkip: query.contentSkip,
        contentTake: query.contentTake,
        campaignSkip: query.campaignSkip,
        campaignTake: query.campaignTake,
      },
      coverage,
      historicalOverride,
      now,
    });
  }

  async exportTimeSaved(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
    limits?: { sourceLimit?: number; metadataLimit?: number },
  ) {
    const query = parse(timeSavedExportQuerySchema, rawQuery);
    const now = new Date();
    const window = resolveTimeSavedWindow(query, now);
    const { org, events, contents, campaigns, coverage, historicalOverride } =
      await this.fetchWorkspaceAutomationInputs(
        this.db,
        organizationId,
        window,
        now,
        limits,
      );

    const report = buildTimeSavedReport({
      organizationId: org.id,
      organizationName: org.name,
      timezone: org.timezone,
      events,
      contents,
      campaigns,
      window,
      pagination: {
        q: query.q,
        contentSkip: query.contentSkip,
        contentTake: query.contentTake,
        campaignSkip: query.campaignSkip,
        campaignTake: query.campaignTake,
      },
      coverage,
      historicalOverride,
      now,
    });

    const filename = `time-saved-${report.window.startDay}-to-${report.window.endDay}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeTimeSavedCsvReport(report, query.scope)
        : JSON.stringify(report, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "time_saved.exported",
        detail: {
          format: query.format,
          scope: query.scope,
          startDay: report.window.startDay,
          endDay: report.window.endDay,
        },
      },
    });

    return {
      filename,
      contentType:
        query.format === "csv"
          ? "text/csv; charset=utf-8"
          : "application/json; charset=utf-8",
      body,
    };
  }

  async getCommandCenter(organizationId: string, role: AuthedRequest["role"]) {
    // Counts, previews and historical time savings share one snapshot and cutoff.
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return this.readCommandCenter(tx, organizationId, role, new Date());
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30000,
      },
    );
  }

  private async readCommandCenter(
    tx: Prisma.TransactionClient,
    organizationId: string,
    role: AuthedRequest["role"],
    now: Date,
  ) {
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);

    const org = await tx.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, timezone: true },
    });
    if (!org) throw new NotFoundException("Workspace not found.");

    const today = resolveWorkspaceTodayBounds(org.timezone, now);

    const [
      brand,
      socialHealth,
      succeededStrategyCount,
      approvedStrategyCount,
      inFlightStrategyCount,
      contentCount,
      approvedContentCount,
      inReviewContentCount,
      aiAwaitingReviewCount,
      approvedRenderCount,
      preparedIntentsCount,
      scheduledAllCount,
      confirmedPublicationCount,
      unknownAttemptCount,
      needsReviewScheduleCount,
      failedAi7d,
      failedMedia7d,
      failedRender7d,
      creditAccount,
      todaysPlanResult,
      readyContents,
      plannedTodayCount,
    ] = await Promise.all([
      tx.brandBrain.findUnique({
        where: { organizationId },
        select: {
          profile: true,
          creativeDna: true,
          revision: true,
          updatedAt: true,
        },
      }),
      querySocialHealthSummary(
        tx,
        organizationId,
        now,
        SOCIAL_EXPIRING_SOON_WINDOW_MS,
      ),
      tx.aIJob.count({
        where: { organizationId, task: "strategy", status: "SUCCEEDED" },
      }),
      tx.aIAgentRun.count({
        where: { organizationId, task: "strategy", state: "APPROVED" },
      }),
      tx.aIJob.count({
        where: {
          organizationId,
          task: "strategy",
          status: { in: ["QUEUED", "RUNNING"] },
        },
      }),
      tx.contentItem.count({
        where: { organizationId, status: { not: "ARCHIVED" } },
      }),
      tx.contentItem.count({
        where: { organizationId, status: "APPROVED" },
      }),
      tx.contentItem.count({
        where: { organizationId, status: "REVIEW" },
      }),
      tx.aIAgentRun.count({
        where: { organizationId, state: "AWAITING_REVIEW" },
      }),
      tx.renderJob.count({
        where: {
          organizationId,
          status: "SUCCEEDED",
          approvedAt: { not: null },
        },
      }),
      tx.publicationIntent.count({
        where: { organizationId, status: "PREPARED" },
      }),
      tx.publicationSchedule.count({
        where: { organizationId, status: { in: ["SCHEDULED", "CLAIMED"] } },
      }),
      tx.publicationAttempt.count({
        where: { organizationId, status: "CONFIRMED" },
      }),
      tx.publicationAttempt.count({
        where: { organizationId, status: "UNKNOWN" },
      }),
      tx.publicationSchedule.count({
        where: { organizationId, status: "NEEDS_REVIEW" },
      }),
      tx.aIJob.count({
        where: {
          organizationId,
          status: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      tx.mediaGeneration.count({
        where: {
          organizationId,
          state: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      tx.renderJob.count({
        where: {
          organizationId,
          status: "FAILED",
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      canViewCommandCenterCredits(role)
        ? tx.creditAccount.findUnique({
            where: { organizationId },
            select: { available: true },
          })
        : null,
      (async () => {
        type QualifyingTodayScheduleRow = {
          id: string;
          dueAt: Date;
          status: string;
          platform: string;
          contentId: string;
          contentTitle: string;
        };
        const todayStartIso = today.todayStartUtc.toISOString();
        const todayEndIso = today.todayEndUtc.toISOString();
        const [countRows, previewRows] = await Promise.all([
          tx.$queryRaw<Array<{ total: number }>>`
            SELECT COUNT(*)::int AS total
            FROM "PublicationSchedule" ps
            INNER JOIN "PublicationIntent" pi ON pi.id = ps."intentId"
            INNER JOIN "ContentItem" ci ON ci.id = pi."contentId"
            WHERE ps."organizationId" = ${organizationId}
              AND ps."dueAt" >= (${todayStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND ps."dueAt" < (${todayEndIso}::timestamptz AT TIME ZONE 'UTC')
              AND ps.status::text NOT IN ('CANCELED', 'REJECTED')
              AND pi."organizationId" = ${organizationId}
              AND ci."organizationId" = ${organizationId}
              AND pi."contentRevision" = ci.revision
          `,
          tx.$queryRaw<QualifyingTodayScheduleRow[]>`
            SELECT
              ps.id,
              ps."dueAt",
              ps.status::text AS status,
              pi.platform,
              ci.id AS "contentId",
              ci.title AS "contentTitle"
            FROM "PublicationSchedule" ps
            INNER JOIN "PublicationIntent" pi ON pi.id = ps."intentId"
            INNER JOIN "ContentItem" ci ON ci.id = pi."contentId"
            WHERE ps."organizationId" = ${organizationId}
              AND ps."dueAt" >= (${todayStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND ps."dueAt" < (${todayEndIso}::timestamptz AT TIME ZONE 'UTC')
              AND ps.status::text NOT IN ('CANCELED', 'REJECTED')
              AND pi."organizationId" = ${organizationId}
              AND ci."organizationId" = ${organizationId}
              AND pi."contentRevision" = ci.revision
            ORDER BY ps."dueAt" ASC, ps.id ASC
            LIMIT 6
          `,
        ]);
        return {
          totalCount: Number(countRows[0]?.total ?? 0),
          preview: previewRows,
        };
      })(),
      tx.contentItem.findMany({
        where: { organizationId, status: "APPROVED" },
        select: {
          id: true,
          title: true,
          platform: true,
          revision: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 5,
      }),
      tx.contentItem.count({
        where: {
          organizationId,
          status: { not: "ARCHIVED" },
          plannedAt: { gte: today.todayStartUtc, lt: today.todayEndUtc },
        },
      }),
    ]);

    const staffRole = canViewOperationalTelemetry(role);
    const socialMilestoneDetail = formatSocialHealthMilestoneDetail(
      socialHealth,
      staffRole,
    );
    const rawOnboarding = computeWorkspaceOnboardingProgress({
      profile: (brand?.profile as Record<string, unknown> | undefined) ?? null,
      creativeDna:
        (brand?.creativeDna as Record<string, unknown> | undefined) ?? null,
      activeConnectionCount: socialHealth.linkedCount,
      succeededStrategyCount,
      approvedStrategyCount,
      inFlightStrategyCount,
      contentCount,
      approvedContentCount,
      preparedIntentsCount,
      scheduledCount: scheduledAllCount,
      confirmedPublicationCount,
    });
    const onboarding = {
      ...rawOnboarding,
      milestones: rawOnboarding.milestones.map((m) =>
        m.id === "social_connections"
          ? { ...m, detail: socialMilestoneDetail }
          : m,
      ),
      nextMilestone:
        rawOnboarding.nextMilestone?.id === "social_connections"
          ? {
              ...rawOnboarding.nextMilestone,
              detail: socialMilestoneDetail,
            }
          : rawOnboarding.nextMilestone,
    };

    const policy = creditPolicy();
    const lowThreshold = creditsLowThreshold();
    const rawAlerts = buildCommandCenterAlerts({
      role,
      unknownAttemptCount,
      needsReviewScheduleCount,
      failedAi7d,
      failedMedia7d,
      failedRender7d,
      connectionAttentionCount: socialHealth.needsAttentionCount,
      creditMode: policy.mode,
      creditAvailable: creditAccount?.available ?? 0,
      creditLowThreshold: lowThreshold,
      onboarding,
    });
    const connectionAlertAllowed = role === "OWNER" || role === "ADMIN";
    const alerts = (() => {
      if (!connectionAlertAllowed) return rawAlerts;
      if (socialHealth.needsAttentionCount > 0) {
        const reasonText = formatSocialHealthReasons(socialHealth.reasons);
        const expiringNote =
          socialHealth.expiringSoonCount > 0
            ? ` ${socialHealth.expiringSoonCount} eligible channel(s) also expire within ${socialHealth.expiringWindowHours}h (not double-counted).`
            : "";
        return rawAlerts.map((alert) =>
          alert.code === "connection_attention"
            ? {
                ...alert,
                title: `${socialHealth.needsAttentionCount} linked channel connection${socialHealth.needsAttentionCount === 1 ? "" : "s"} need attention`,
                detail: `${socialHealth.locallyEligibleCount} locally eligible for YouTube upload review; ${socialHealth.needsAttentionCount} blocked (${reasonText}).${expiringNote} Expired access does not confirm provider revocation. Live provider status is unverified.`,
                count: socialHealth.needsAttentionCount,
                targetView: "integrations" as const,
                actionLabel: "Open Connections",
              }
            : alert,
        );
      }
      if (socialHealth.expiringSoonCount > 0) {
        const withoutFallback = rawAlerts.filter(
          (a) => a.code !== "onboarding_next_step",
        );
        return [
          ...withoutFallback,
          {
            id: "alert-connection-attention",
            code: "connection_attention" as const,
            severity: "warning" as const,
            title: `${socialHealth.expiringSoonCount} eligible channel connection${socialHealth.expiringSoonCount === 1 ? "" : "s"} expiring within ${socialHealth.expiringWindowHours}h`,
            detail: `Stored access token or refresh grant expiry is within ${socialHealth.expiringWindowHours}h for ${socialHealth.expiringSoonCount} of ${socialHealth.locallyEligibleCount} locally eligible channel(s). Live provider status is unverified.`,
            count: socialHealth.expiringSoonCount,
            targetView: "integrations" as const,
            actionLabel: "Open Connections",
          },
        ];
      }
      return rawAlerts;
    })();

    const socialHealthSnapshot = staffRole
      ? {
          availableForRole: true,
          ...socialHealth,
        }
      : {
          availableForRole: false,
          reason:
            "Social channel readiness counts are restricted to workspace staff.",
        };

    let timeSavedSnapshot: Record<string, unknown>;
    if (canViewOperationalTelemetry(role)) {
      const timeReport = await this.readTimeSaved(tx, now, organizationId, {
        days: 30,
      });
      timeSavedSnapshot = {
        availableForRole: true,
        benchmarkVersion: timeReport.benchmarkVersion,
        coverage: timeReport.coverage,
        window: timeReport.window,
        current: timeReport.summary.current,
        comparison: timeReport.summary.comparison,
        historical: timeReport.summary.historical,
      };
    } else {
      timeSavedSnapshot = {
        availableForRole: false,
        reason:
          "Time saved operational telemetry is available to workspace staff roles only.",
      };
    }

    return {
      readOnly: true,
      organizationId: org.id,
      organizationName: org.name,
      today: {
        timezone: today.timezone,
        localDate: today.localDate,
      },
      onboarding,
      todaysPlan: {
        scheduledTodayCount: todaysPlanResult.totalCount,
        plannedTodayCount,
        contentInReviewCount: canViewOperationalTelemetry(role)
          ? inReviewContentCount
          : 0,
        aiAwaitingReviewCount: canViewOperationalTelemetry(role)
          ? aiAwaitingReviewCount
          : 0,
        schedules: todaysPlanResult.preview.map((s) => ({
          id: s.id,
          dueAt: new Date(s.dueAt).toISOString(),
          status: s.status,
          platform: s.platform,
          contentId: s.contentId,
          contentTitle: s.contentTitle,
        })),
      },
      contentReady: {
        approvedContentCount,
        approvedRenderCount,
        preparedIntentsCount,
        items: readyContents.map((c) => ({
          id: c.id,
          title: c.title,
          platform: c.platform,
          revision: c.revision,
          updatedAt: c.updatedAt.toISOString(),
        })),
      },
      alerts,
      socialHealth: socialHealthSnapshot,
      timeSaved: timeSavedSnapshot,
      externalMetrics: {
        available: false,
        reason: EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
      },
    };
  }
}

@Controller("workspaces/:organizationId")
@UseGuards(TenantGuard)
export class ValueController {
  constructor(private service: ValueService) {}

  @Get("time-saved")
  @Roles(...TIME_SAVED_ROLES)
  timeSaved(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getTimeSaved(req.organizationId, query);
  }

  @Get("time-saved/export")
  @Roles(...TIME_SAVED_ROLES)
  async exportTimeSaved(
    @Req() req: AuthedRequest,
    @Query() query: unknown,
    @Res() res: Response,
  ) {
    const result = await this.service.exportTimeSaved(
      req.organizationId,
      req.userId,
      query,
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`,
    );
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(result.body);
  }

  @Get("command-center")
  commandCenter(@Req() req: AuthedRequest) {
    return this.service.getCommandCenter(req.organizationId, req.role);
  }
}

@Module({
  controllers: [ValueController],
  providers: [ValueService],
  exports: [ValueService],
})
export class ValueModule {}
