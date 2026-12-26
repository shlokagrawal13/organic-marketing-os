import { createHash } from "node:crypto";
import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import {
  ContentStatus,
  JobStatus,
  MediaGenerationState,
  Prisma,
  PublicationAttemptStatus,
  PublicationIntentStatus,
  PublicationScheduleStatus,
} from "@prisma/client";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import { AnalyticsContentService } from "./analytics-content";
import { AnalyticsReviewQueueService } from "./analytics-review-queue";
import { AttributionController, AttributionService } from "./attribution";
import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_ROLES,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  ANALYTICS_USAGE_ROLES,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  MAX_ANALYTICS_PLATFORMS,
  PUBLICATION_COHORT_DEFINITION,
  aggregateAiUsageGroups,
  analyticsAiUsageTrendsQuerySchema,
  analyticsCampaignsQuerySchema,
  analyticsDrilldownQuerySchema,
  analyticsPublicationPlatformsQuerySchema,
  analyticsTrendsQuerySchema,
  analyticsWindowQuerySchema,
  buildCreatedAtFilter,
  classifyAiCostStatus,
  compareTrendMetric,
  computeRatePercent,
  createEmptyPublicationCohortBucket,
  findForbiddenAnalyticsFields,
  resolveAnalyticsTrendWindow,
  roundUsd,
  sanitizePublicationOutcomeCode,
  sumAttemptStateCounts,
  sumIntentStatusCounts,
  type AiUsageGroupInput,
  type AnalyticsDomain,
  type PublicationCohortBucket,
} from "../../../packages/core/analytics";

@Injectable()
export class AnalyticsService {
  constructor(private db: Db) {}

  private async ownsCursor(
    organizationId: string,
    cursor: string | undefined,
    domain: AnalyticsDomain | "campaigns",
  ) {
    if (!cursor) return true;
    const where = { id: cursor, organizationId };
    const owned =
      domain === "campaigns"
        ? await this.db.campaign.findFirst({ where, select: { id: true } })
        : domain === "content"
          ? await this.db.contentItem.findFirst({ where, select: { id: true } })
          : domain === "renders"
            ? await this.db.renderJob.findFirst({ where, select: { id: true } })
            : domain === "ai"
              ? await this.db.aIJob.findFirst({ where, select: { id: true } })
              : domain === "media"
                ? await this.db.mediaGeneration.findFirst({
                    where,
                    select: { id: true },
                  })
                : await this.db.publicationIntent.findFirst({
                    where,
                    select: { id: true },
                  });
    return Boolean(owned);
  }

  async getOverview(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsWindowQuerySchema, rawQuery);
    const createdAt = buildCreatedAtFilter(query);
    const orgFilter = { organizationId, ...(createdAt ? { createdAt } : {}) };

    const [
      contentByStatus,
      contentByPlatform,
      campaignTotal,
      assetTotal,
      assetArchived,
      assetBytes,
      aiByStatus,
      renderByStatus,
      renderApproved,
      renderAgg,
      mediaByState,
      intentByStatus,
      scheduleByStatus,
      attemptByStatus,
      activeConnections,
    ] = await Promise.all([
      this.db.contentItem.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.contentItem.groupBy({
        by: ["platform"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.campaign.count({ where: orgFilter }),
      this.db.asset.count({ where: orgFilter }),
      this.db.asset.count({
        where: { ...orgFilter, archivedAt: { not: null } },
      }),
      this.db.asset.aggregate({
        where: orgFilter,
        _sum: { bytes: true },
      }),
      this.db.aIJob.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.renderJob.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.renderJob.count({
        where: { ...orgFilter, approvedAt: { not: null } },
      }),
      this.db.renderJob.aggregate({
        where: orgFilter,
        _sum: { outputBytes: true },
        _avg: { duration: true },
      }),
      this.db.mediaGeneration.groupBy({
        by: ["state"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.publicationIntent.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.publicationSchedule.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.publicationAttempt.groupBy({
        by: ["status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.socialConnection.count({
        where: { organizationId, revokedAt: null },
      }),
    ]);

    const contentStatusMap = {
      DRAFT: 0,
      REVIEW: 0,
      APPROVED: 0,
      ARCHIVED: 0,
    };
    let contentTotal = 0;
    for (const row of contentByStatus) {
      contentStatusMap[row.status] = row._count._all;
      contentTotal += row._count._all;
    }

    const aiStatusMap = {
      QUEUED: 0,
      RUNNING: 0,
      SUCCEEDED: 0,
      FAILED: 0,
      CANCELED: 0,
    };
    let aiTotal = 0;
    for (const row of aiByStatus) {
      aiStatusMap[row.status] = row._count._all;
      aiTotal += row._count._all;
    }

    const renderStatusMap = {
      QUEUED: 0,
      RUNNING: 0,
      SUCCEEDED: 0,
      FAILED: 0,
      CANCELED: 0,
    };
    let renderTotal = 0;
    for (const row of renderByStatus) {
      renderStatusMap[row.status] = row._count._all;
      renderTotal += row._count._all;
    }

    const mediaStateMap = {
      QUEUED: 0,
      SUBMITTING: 0,
      PENDING: 0,
      OUTPUT_READY: 0,
      SUCCEEDED: 0,
      FAILED: 0,
      CANCELED: 0,
      UNKNOWN: 0,
    };
    let mediaTotal = 0;
    for (const row of mediaByState) {
      mediaStateMap[row.state] = row._count._all;
      mediaTotal += row._count._all;
    }

    const intentStatusMap = {
      PREPARED: 0,
      INVALIDATED: 0,
      CANCELED: 0,
    };
    let intentTotal = 0;
    for (const row of intentByStatus) {
      intentStatusMap[row.status] = row._count._all;
      intentTotal += row._count._all;
    }

    const scheduleStatusMap = {
      SCHEDULED: 0,
      CLAIMED: 0,
      CANCELED: 0,
      NEEDS_REVIEW: 0,
      CONFIRMED: 0,
      REJECTED: 0,
    };
    let scheduleTotal = 0;
    for (const row of scheduleByStatus) {
      scheduleStatusMap[row.status] = row._count._all;
      scheduleTotal += row._count._all;
    }

    const attemptStatusMap = {
      RESERVED: 0,
      SUBMITTING: 0,
      UNKNOWN: 0,
      CONFIRMED: 0,
      REJECTED: 0,
      BLOCKED: 0,
    };
    let attemptTotal = 0;
    for (const row of attemptByStatus) {
      attemptStatusMap[row.status] = row._count._all;
      attemptTotal += row._count._all;
    }

    return {
      readOnly: true,
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      content: {
        total: contentTotal,
        byStatus: contentStatusMap,
        approvalRatePercent: computeRatePercent(
          contentStatusMap.APPROVED,
          contentTotal - contentStatusMap.ARCHIVED,
        ),
        byPlatform: contentByPlatform
          .map((row) => ({ platform: row.platform, count: row._count._all }))
          .sort(
            (a, b) => b.count - a.count || a.platform.localeCompare(b.platform),
          ),
      },
      campaigns: {
        total: campaignTotal,
      },
      assets: {
        total: assetTotal,
        active: assetTotal - assetArchived,
        archived: assetArchived,
        totalBytes: assetBytes._sum.bytes ?? 0,
      },
      production: {
        aiJobs: {
          total: aiTotal,
          queued: aiStatusMap.QUEUED,
          running: aiStatusMap.RUNNING,
          succeeded: aiStatusMap.SUCCEEDED,
          failed: aiStatusMap.FAILED,
          canceled: aiStatusMap.CANCELED,
          completionRatePercent: computeRatePercent(
            aiStatusMap.SUCCEEDED,
            aiStatusMap.SUCCEEDED + aiStatusMap.FAILED,
          ),
        },
        renderJobs: {
          total: renderTotal,
          queued: renderStatusMap.QUEUED,
          running: renderStatusMap.RUNNING,
          succeeded: renderStatusMap.SUCCEEDED,
          failed: renderStatusMap.FAILED,
          canceled: renderStatusMap.CANCELED,
          approved: renderApproved,
          completionRatePercent: computeRatePercent(
            renderStatusMap.SUCCEEDED,
            renderStatusMap.SUCCEEDED + renderStatusMap.FAILED,
          ),
          totalOutputBytes: renderAgg._sum.outputBytes ?? 0,
          avgDurationSeconds:
            renderAgg._avg.duration === null
              ? null
              : Math.round(renderAgg._avg.duration * 100) / 100,
        },
        mediaGenerations: {
          total: mediaTotal,
          queued: mediaStateMap.QUEUED,
          submitting: mediaStateMap.SUBMITTING,
          pending: mediaStateMap.PENDING,
          outputReady: mediaStateMap.OUTPUT_READY,
          succeeded: mediaStateMap.SUCCEEDED,
          failed: mediaStateMap.FAILED,
          canceled: mediaStateMap.CANCELED,
          unknown: mediaStateMap.UNKNOWN,
        },
      },
      publishing: {
        activeConnections,
        intents: {
          total: intentTotal,
          prepared: intentStatusMap.PREPARED,
          invalidated: intentStatusMap.INVALIDATED,
          canceled: intentStatusMap.CANCELED,
        },
        schedules: {
          total: scheduleTotal,
          scheduled: scheduleStatusMap.SCHEDULED,
          claimed: scheduleStatusMap.CLAIMED,
          canceled: scheduleStatusMap.CANCELED,
          needsReview: scheduleStatusMap.NEEDS_REVIEW,
          confirmed: scheduleStatusMap.CONFIRMED,
          rejected: scheduleStatusMap.REJECTED,
        },
        attempts: {
          total: attemptTotal,
          reserved: attemptStatusMap.RESERVED,
          submitting: attemptStatusMap.SUBMITTING,
          unknown: attemptStatusMap.UNKNOWN,
          confirmed: attemptStatusMap.CONFIRMED,
          rejected: attemptStatusMap.REJECTED,
          blocked: attemptStatusMap.BLOCKED,
        },
      },
    };
  }

  async getCampaigns(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsCampaignsQuerySchema, rawQuery);
    const cursorOwned = await this.ownsCursor(
      organizationId,
      query.cursor,
      "campaigns",
    );
    const createdAt = buildCreatedAtFilter(query);
    const where = {
      organizationId,
      ...(query.campaignId ? { id: query.campaignId } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const [totalCount, rows] = await Promise.all([
      this.db.campaign.count({ where }),
      cursorOwned
        ? this.db.campaign.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: query.take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              organizationId: true,
              name: true,
              goal: true,
              audience: true,
              startsAt: true,
              endsAt: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const hasMore = rows.length > query.take;
    const pageRows = (hasMore ? rows.slice(0, query.take) : rows).filter(
      (campaign) => campaign.organizationId === organizationId,
    );
    const campaignIds = pageRows.map((c) => c.id);
    const campaignIdSet = new Set(campaignIds);

    const [contentGroups, intentRows] =
      campaignIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.db.contentItem.groupBy({
              by: ["campaignId", "status"],
              where: {
                organizationId,
                campaignId: { in: campaignIds },
                ...(createdAt ? { createdAt } : {}),
              },
              _count: { _all: true },
            }),
            this.db.publicationIntent.findMany({
              where: {
                organizationId,
                ...(createdAt ? { createdAt } : {}),
                content: {
                  is: { organizationId, campaignId: { in: campaignIds } },
                },
              },
              select: {
                organizationId: true,
                contentId: true,
                contentRevision: true,
                content: { select: { organizationId: true, campaignId: true } },
                attempt: {
                  select: {
                    organizationId: true,
                    contentId: true,
                    contentRevision: true,
                    status: true,
                  },
                },
              },
            }),
          ]);

    const contentCountsByCampaign = new Map<
      string,
      { DRAFT: number; REVIEW: number; APPROVED: number; ARCHIVED: number }
    >();
    for (const row of contentGroups) {
      if (!row.campaignId || !campaignIdSet.has(row.campaignId)) continue;
      const bucket = contentCountsByCampaign.get(row.campaignId) ?? {
        DRAFT: 0,
        REVIEW: 0,
        APPROVED: 0,
        ARCHIVED: 0,
      };
      bucket[row.status] = row._count._all;
      contentCountsByCampaign.set(row.campaignId, bucket);
    }

    const pubCountsByCampaign = new Map<
      string,
      { intents: number; confirmed: number }
    >();
    for (const row of intentRows) {
      if (row.organizationId !== organizationId) continue;
      const cId = row.content?.campaignId;
      if (
        !row.content ||
        row.content.organizationId !== organizationId ||
        !cId ||
        !campaignIdSet.has(cId)
      ) {
        continue;
      }
      const bucket = pubCountsByCampaign.get(cId) ?? {
        intents: 0,
        confirmed: 0,
      };
      bucket.intents += 1;
      if (
        row.attempt &&
        row.attempt.organizationId === organizationId &&
        row.attempt.contentId === row.contentId &&
        row.attempt.contentRevision === row.contentRevision &&
        row.attempt.status === "CONFIRMED"
      ) {
        bucket.confirmed += 1;
      }
      pubCountsByCampaign.set(cId, bucket);
    }

    const items = pageRows.map((campaign) => {
      const statusCounts = contentCountsByCampaign.get(campaign.id) ?? {
        DRAFT: 0,
        REVIEW: 0,
        APPROVED: 0,
        ARCHIVED: 0,
      };
      const contentTotal =
        statusCounts.DRAFT +
        statusCounts.REVIEW +
        statusCounts.APPROVED +
        statusCounts.ARCHIVED;
      const pubCounts = pubCountsByCampaign.get(campaign.id) ?? {
        intents: 0,
        confirmed: 0,
      };
      return {
        id: campaign.id,
        name: campaign.name,
        goal: campaign.goal,
        audience: campaign.audience,
        startsAt: campaign.startsAt ? campaign.startsAt.toISOString() : null,
        endsAt: campaign.endsAt ? campaign.endsAt.toISOString() : null,
        createdAt: campaign.createdAt.toISOString(),
        contentTotal,
        statusCounts,
        approvalRatePercent: computeRatePercent(
          statusCounts.APPROVED,
          contentTotal - statusCounts.ARCHIVED,
        ),
        publicationIntentCount: pubCounts.intents,
        confirmedPublicationCount: pubCounts.confirmed,
      };
    });

    const response = {
      readOnly: true,
      externalAnalyticsAvailable: false,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      totalCount,
      take: query.take,
      nextCursor: hasMore ? items[items.length - 1].id : null,
      items,
    };

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Campaign analytics unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  async getAiUsage(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsWindowQuerySchema, rawQuery);
    const createdAt = buildCreatedAtFilter(query);
    const orgFilter = { organizationId, ...(createdAt ? { createdAt } : {}) };

    const [usageGroups, jobTaskGroups, mediaAggregate] = await Promise.all([
      this.db.$queryRaw<AiUsageGroupInput[]>(Prisma.sql`
        SELECT "provider", "model", "qualityTier", "success", "fallback", "unknownOutcome",
        COUNT(*)::int AS events, COUNT("estimatedCostUsd")::int AS "pricedEvents",
        COUNT(*) FILTER (WHERE "inputTokens" IS NOT NULL OR "outputTokens" IS NOT NULL)::int AS "tokenReportedEvents",
        SUM("inputTokens")::float8 AS "inputTokens", SUM("outputTokens")::float8 AS "outputTokens",
        SUM("estimatedCostUsd") AS "estimatedCostUsd", SUM("latencyMs")::float8 AS "totalLatencyMs"
        FROM "AIUsage" WHERE "organizationId" = ${organizationId}
        ${createdAt?.gte ? Prisma.sql`AND "createdAt" >= ${createdAt.gte}` : Prisma.empty}
        ${createdAt?.lte ? Prisma.sql`AND "createdAt" <= ${createdAt.lte}` : Prisma.empty}
        GROUP BY "provider", "model", "qualityTier", "success", "fallback", "unknownOutcome"
      `),
      this.db.aIJob.groupBy({
        by: ["task", "status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.mediaGeneration.aggregate({
        where: orgFilter,
        _count: { _all: true, actualCostUsd: true, quotedCostUsd: true },
        _sum: {
          quotedCredits: true,
          quotedCostUsd: true,
          actualCostUsd: true,
        },
      }),
    ]);

    const aggregated = aggregateAiUsageGroups(usageGroups);
    const taskMap = new Map<
      string,
      {
        task: string;
        total: number;
        queued: number;
        running: number;
        succeeded: number;
        failed: number;
        canceled: number;
      }
    >();

    for (const row of jobTaskGroups) {
      const bucket = taskMap.get(row.task) ?? {
        task: row.task,
        total: 0,
        queued: 0,
        running: 0,
        succeeded: 0,
        failed: 0,
        canceled: 0,
      };
      const count = row._count._all;
      bucket.total += count;
      if (row.status === "QUEUED") bucket.queued += count;
      else if (row.status === "RUNNING") bucket.running += count;
      else if (row.status === "SUCCEEDED") bucket.succeeded += count;
      else if (row.status === "FAILED") bucket.failed += count;
      else if (row.status === "CANCELED") bucket.canceled += count;
      taskMap.set(row.task, bucket);
    }

    const byTask = [...taskMap.values()]
      .map((entry) => ({
        ...entry,
        completionRatePercent: computeRatePercent(
          entry.succeeded,
          entry.succeeded + entry.failed,
        ),
      }))
      .sort((a, b) => b.total - a.total || a.task.localeCompare(b.task));

    const mediaActualMeta = classifyAiCostStatus(
      mediaAggregate._count._all,
      mediaAggregate._count.actualCostUsd,
    );
    const mediaQuotedMeta = classifyAiCostStatus(
      mediaAggregate._count._all,
      mediaAggregate._count.quotedCostUsd,
    );

    const response = {
      readOnly: true,
      restrictedRoles: ANALYTICS_USAGE_ROLES,
      externalAnalyticsAvailable: false as const,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      totals: {
        ...aggregated.totals,
        mediaGenerations: mediaAggregate._count._all,
        mediaQuotedCredits: mediaAggregate._sum.quotedCredits ?? 0,
        mediaQuotedCostUsd:
          mediaQuotedMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(mediaAggregate._sum.quotedCostUsd ?? 0),
        mediaActualCostUsd:
          mediaActualMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(mediaAggregate._sum.actualCostUsd ?? 0),
        mediaActualPricedCount: mediaActualMeta.pricedEvents,
        mediaActualUnpricedCount: mediaActualMeta.unpricedEvents,
        mediaActualCostStatus: mediaActualMeta.costStatus,
      },
      costSemantics: {
        estimatesAndActualsCombined: false as const,
        unknownCostDistinctFromZero: true as const,
        partialTotalsLabeled: true as const,
      },
      byProviderModel: aggregated.byProviderModel,
      byTask,
      definitions: ANALYTICS_AI_USAGE_DEFINITIONS,
      provenance: {
        source: "PostgreSQL AIUsage, AIJob, and MediaGeneration tables",
        eventTimestampField: "createdAt (UTC)",
        aggregation:
          "Database-grouped provider/model and job-task rollups; estimates and media actual charges are aggregated strictly separately.",
        limitations:
          "Estimated AI costs rely on model-rate estimates at attempt time and may be partial or unknown. Provider invoice statements remain authoritative. External reach, growth, revenue, and attribution remain unavailable.",
      },
    };

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `AI usage analytics unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  private buildDrilldownPage<Row, Item extends { id: string }>(
    query: {
      domain: string;
      startDate?: string;
      endDate?: string;
      take: number;
    },
    totalCount: number,
    rows: readonly Row[],
    mapRow: (row: Row) => Item,
  ) {
    const hasMore = rows.length > query.take;
    const items = (hasMore ? rows.slice(0, query.take) : rows).map(mapRow);
    return {
      readOnly: true,
      domain: query.domain,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      totalCount,
      take: query.take,
      nextCursor: hasMore ? items[items.length - 1].id : null,
      items,
    };
  }

  async getDrilldown(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsDrilldownQuerySchema, rawQuery);
    const createdAt = buildCreatedAtFilter(query);
    const cursorOwned =
      query.domain === "publications"
        ? true
        : await this.ownsCursor(organizationId, query.cursor, query.domain);

    if (query.campaignId) {
      const ownedCampaign = await this.db.campaign.findFirst({
        where: { id: query.campaignId, organizationId },
        select: { id: true },
      });
      if (!ownedCampaign) throw new NotFoundException("Campaign not found.");
    }

    const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];

    if (query.domain === "content") {
      const where = {
        organizationId,
        ...(createdAt ? { createdAt } : {}),
        ...(query.status ? { status: query.status as ContentStatus } : {}),
        ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      };
      const [totalCount, rows] = await Promise.all([
        this.db.contentItem.count({ where }),
        cursorOwned
          ? this.db.contentItem.findMany({
              where,
              orderBy,
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                id: true,
                title: true,
                platform: true,
                format: true,
                status: true,
                revision: true,
                campaignId: true,
                plannedAt: true,
                approvedAt: true,
                createdAt: true,
                updatedAt: true,
                campaign: { select: { name: true } },
              },
            })
          : Promise.resolve([]),
      ]);
      return this.buildDrilldownPage(query, totalCount, rows, (row) => ({
        id: row.id,
        title: row.title,
        platform: row.platform,
        format: row.format,
        status: row.status,
        revision: row.revision,
        campaignId: row.campaignId,
        campaignName: row.campaign?.name ?? null,
        plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
        approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }));
    }

    if (query.domain === "renders") {
      const where = {
        organizationId,
        ...(createdAt ? { createdAt } : {}),
        ...(query.status ? { status: query.status as JobStatus } : {}),
      };
      const [totalCount, rows] = await Promise.all([
        this.db.renderJob.count({ where }),
        cursorOwned
          ? this.db.renderJob.findMany({
              where,
              orderBy,
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                id: true,
                contentId: true,
                contentRevision: true,
                status: true,
                totalScenes: true,
                reusedScenes: true,
                outputBytes: true,
                width: true,
                height: true,
                duration: true,
                approvedAt: true,
                createdAt: true,
                completedAt: true,
                content: { select: { title: true, platform: true } },
              },
            })
          : Promise.resolve([]),
      ]);
      return this.buildDrilldownPage(query, totalCount, rows, (row) => ({
        id: row.id,
        contentId: row.contentId,
        contentTitle: row.content.title,
        contentPlatform: row.content.platform,
        contentRevision: row.contentRevision,
        status: row.status,
        totalScenes: row.totalScenes,
        reusedScenes: row.reusedScenes,
        outputBytes: row.outputBytes,
        width: row.width,
        height: row.height,
        durationSeconds: row.duration,
        approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      }));
    }

    if (query.domain === "ai") {
      const where = {
        organizationId,
        ...(createdAt ? { createdAt } : {}),
        ...(query.status ? { status: query.status as JobStatus } : {}),
      };
      const [totalCount, rows] = await Promise.all([
        this.db.aIJob.count({ where }),
        cursorOwned
          ? this.db.aIJob.findMany({
              where,
              orderBy,
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                id: true,
                task: true,
                status: true,
                attempts: true,
                createdAt: true,
                startedAt: true,
                completedAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
      return this.buildDrilldownPage(query, totalCount, rows, (row) => ({
        id: row.id,
        task: row.task,
        status: row.status,
        attempts: row.attempts,
        createdAt: row.createdAt.toISOString(),
        startedAt: row.startedAt ? row.startedAt.toISOString() : null,
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      }));
    }

    if (query.domain === "media") {
      const where = {
        organizationId,
        ...(createdAt ? { createdAt } : {}),
        ...(query.status
          ? { state: query.status as MediaGenerationState }
          : {}),
      };
      const [totalCount, rows] = await Promise.all([
        this.db.mediaGeneration.count({ where }),
        cursorOwned
          ? this.db.mediaGeneration.findMany({
              where,
              orderBy,
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                id: true,
                state: true,
                quotedCredits: true,
                quotedCostUsd: true,
                actualCostUsd: true,
                attachedRevision: true,
                createdAt: true,
                completedAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
      return this.buildDrilldownPage(query, totalCount, rows, (row) => ({
        id: row.id,
        state: row.state,
        quotedCredits: row.quotedCredits,
        quotedCostUsd: row.quotedCostUsd,
        actualCostUsd: row.actualCostUsd,
        attachedRevision: row.attachedRevision,
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      }));
    }

    const validAttemptPredicate = Prisma.sql`
      a.id IS NOT NULL
      AND a."organizationId" = ${organizationId}
      AND a."contentId" = i."contentId"
      AND a."contentRevision" = i."contentRevision"
    `;
    const scopeConditions: Prisma.Sql[] = [
      Prisma.sql`i."organizationId" = ${organizationId}`,
      Prisma.sql`c.id IS NOT NULL`,
      Prisma.sql`c."organizationId" = ${organizationId}`,
      Prisma.sql`(c."campaignId" IS NULL OR (cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}))`,
    ];
    if (createdAt?.gte) {
      scopeConditions.push(
        Prisma.sql`i."createdAt" >= (${createdAt.gte.toISOString()}::timestamptz AT TIME ZONE 'UTC')`,
      );
    }
    if (createdAt?.lte) {
      scopeConditions.push(
        Prisma.sql`i."createdAt" <= (${createdAt.lte.toISOString()}::timestamptz AT TIME ZONE 'UTC')`,
      );
    }
    if (query.status) {
      scopeConditions.push(Prisma.sql`i.status::text = ${query.status}`);
    }
    if (query.campaignId) {
      scopeConditions.push(
        Prisma.sql`c."campaignId" = ${query.campaignId} AND cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}`,
      );
    }
    if (query.platform !== undefined) {
      scopeConditions.push(Prisma.sql`i.platform = ${query.platform}`);
    }
    if (query.outcome === "NO_ATTEMPT") {
      scopeConditions.push(Prisma.sql`NOT (${validAttemptPredicate})`);
    } else if (query.outcome) {
      scopeConditions.push(
        Prisma.sql`(${validAttemptPredicate}) AND a.status::text = ${query.outcome}`,
      );
    }
    const whereSql = Prisma.join(scopeConditions, " AND ");

    type PublicationDrilldownRow = {
      id: string;
      contentId: string;
      contentTitle: string;
      contentRevision: number;
      campaignId: string | null;
      platform: string;
      status: PublicationIntentStatus;
      scheduleStatus: PublicationScheduleStatus | null;
      scheduleDueAt: Date | null;
      attemptStatus: PublicationAttemptStatus | null;
      attemptOutcomeCode: string | null;
      attemptCompletedAt: Date | null;
      createdAt: Date;
    };

    const [countRows, cursorMatchRows] = await Promise.all([
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "PublicationIntent" i
        LEFT JOIN "ContentItem" c ON c.id = i."contentId"
        LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
        LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
        WHERE ${whereSql}
      `,
      query.cursor
        ? this.db.$queryRaw<Array<{ id: string }>>`
            SELECT i.id
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE ${whereSql} AND i.id = ${query.cursor}
            LIMIT 1
          `
        : Promise.resolve(null),
    ]);

    const totalCount = Number(countRows[0]?.count ?? 0);
    const pubCursorScoped = !query.cursor || (cursorMatchRows?.length ?? 0) > 0;
    const rows: PublicationDrilldownRow[] = pubCursorScoped
      ? query.cursor
        ? await this.db.$queryRaw<PublicationDrilldownRow[]>`
            WITH cursor_row AS (
              SELECT i2."createdAt" AS "createdAt", i2.id AS id
              FROM "PublicationIntent" i2
              WHERE i2.id = ${query.cursor}
                AND i2."organizationId" = ${organizationId}
              LIMIT 1
            )
            SELECT
              i.id AS id,
              i."contentId" AS "contentId",
              c.title AS "contentTitle",
              i."contentRevision" AS "contentRevision",
              c."campaignId" AS "campaignId",
              i.platform AS platform,
              i.status::text AS status,
              s.status::text AS "scheduleStatus",
              s."dueAt" AS "scheduleDueAt",
              CASE WHEN (${validAttemptPredicate}) THEN a.status::text ELSE NULL END AS "attemptStatus",
              CASE WHEN (${validAttemptPredicate}) THEN a."outcomeCode" ELSE NULL END AS "attemptOutcomeCode",
              CASE WHEN (${validAttemptPredicate}) THEN a."completedAt" ELSE NULL END AS "attemptCompletedAt",
              i."createdAt" AS "createdAt"
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationSchedule" s ON s."intentId" = i.id AND s."organizationId" = ${organizationId}
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            CROSS JOIN cursor_row
            WHERE ${whereSql}
              AND (
                i."createdAt" < cursor_row."createdAt"
                OR (i."createdAt" = cursor_row."createdAt" AND i.id < cursor_row.id)
              )
            ORDER BY i."createdAt" DESC, i.id DESC
            LIMIT ${query.take + 1}
          `
        : await this.db.$queryRaw<PublicationDrilldownRow[]>`
            SELECT
              i.id AS id,
              i."contentId" AS "contentId",
              c.title AS "contentTitle",
              i."contentRevision" AS "contentRevision",
              c."campaignId" AS "campaignId",
              i.platform AS platform,
              i.status::text AS status,
              s.status::text AS "scheduleStatus",
              s."dueAt" AS "scheduleDueAt",
              CASE WHEN (${validAttemptPredicate}) THEN a.status::text ELSE NULL END AS "attemptStatus",
              CASE WHEN (${validAttemptPredicate}) THEN a."outcomeCode" ELSE NULL END AS "attemptOutcomeCode",
              CASE WHEN (${validAttemptPredicate}) THEN a."completedAt" ELSE NULL END AS "attemptCompletedAt",
              i."createdAt" AS "createdAt"
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationSchedule" s ON s."intentId" = i.id AND s."organizationId" = ${organizationId}
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE ${whereSql}
            ORDER BY i."createdAt" DESC, i.id DESC
            LIMIT ${query.take + 1}
          `
      : [];

    const response = this.buildDrilldownPage(
      query,
      totalCount,
      rows,
      (row) => ({
        id: row.id,
        contentId: row.contentId,
        contentTitle: row.contentTitle,
        contentRevision: Number(row.contentRevision),
        campaignId: row.campaignId,
        platform: row.platform,
        status: row.status,
        scheduleStatus: row.scheduleStatus ?? null,
        scheduleDueAt: row.scheduleDueAt
          ? new Date(row.scheduleDueAt).toISOString()
          : null,
        attemptStatus: row.attemptStatus ?? null,
        attemptOutcomeCode: sanitizePublicationOutcomeCode(
          row.attemptOutcomeCode,
        ),
        attemptCompletedAt: row.attemptCompletedAt
          ? new Date(row.attemptCompletedAt).toISOString()
          : null,
        createdAt: new Date(row.createdAt).toISOString(),
      }),
    );

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Publication drill-down unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  private async queryDailyEntityTrends(
    organizationId: string,
    startAt: Date,
    endAt: Date,
    campaignId?: string,
  ) {
    const startIso = startAt.toISOString();
    const endIso = endAt.toISOString();

    const campaignContentSql = campaignId
      ? Prisma.sql`AND c."campaignId" = ${campaignId}`
      : Prisma.empty;
    const campaignRenderSql = campaignId
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM "ContentItem" c
          WHERE c.id = r."contentId"
            AND c."organizationId" = r."organizationId"
            AND c."campaignId" = ${campaignId}
        )`
      : Prisma.empty;
    const campaignAttemptSql = campaignId
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM "ContentItem" c
          WHERE c.id = a."contentId"
            AND c."organizationId" = a."organizationId"
            AND c."campaignId" = ${campaignId}
        )`
      : Prisma.empty;

    const [
      contentDaily,
      renderDaily,
      attemptDaily,
      undatedRenders,
      undatedAttempts,
    ] = await Promise.all([
      this.db.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT to_char(c."createdAt", 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM "ContentItem" c
        WHERE c."organizationId" = ${organizationId}
          AND c."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND c."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignContentSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      this.db.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT to_char(r."completedAt", 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM "RenderJob" r
        WHERE r."organizationId" = ${organizationId}
          AND r.status = 'SUCCEEDED'
          AND r."completedAt" IS NOT NULL
          AND r."completedAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND r."completedAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignRenderSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      this.db.$queryRaw<Array<{ day: string; count: number }>>`
        SELECT to_char(a."completedAt", 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS count
        FROM "PublicationAttempt" a
        WHERE a."organizationId" = ${organizationId}
          AND a.status = 'CONFIRMED'
          AND a."completedAt" IS NOT NULL
          AND a."completedAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND a."completedAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignAttemptSql}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "RenderJob" r
        WHERE r."organizationId" = ${organizationId}
          AND r.status = 'SUCCEEDED'
          AND r."completedAt" IS NULL
          AND r."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND r."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignRenderSql}
      `,
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "PublicationAttempt" a
        WHERE a."organizationId" = ${organizationId}
          AND a.status = 'CONFIRMED'
          AND a."completedAt" IS NULL
          AND a."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND a."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignAttemptSql}
      `,
    ]);

    return {
      contentDaily,
      renderDaily,
      attemptDaily,
      undatedSucceededRenders: undatedRenders[0]?.count ?? 0,
      undatedConfirmedAttempts: undatedAttempts[0]?.count ?? 0,
    };
  }

  private async queryEntityPeriodTotals(
    organizationId: string,
    startAt: Date,
    endAt: Date,
    campaignId?: string,
  ) {
    const startIso = startAt.toISOString();
    const endIso = endAt.toISOString();

    const campaignContentSql = campaignId
      ? Prisma.sql`AND c."campaignId" = ${campaignId}`
      : Prisma.empty;
    const campaignRenderSql = campaignId
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM "ContentItem" c
          WHERE c.id = r."contentId"
            AND c."organizationId" = r."organizationId"
            AND c."campaignId" = ${campaignId}
        )`
      : Prisma.empty;
    const campaignAttemptSql = campaignId
      ? Prisma.sql`AND EXISTS (
          SELECT 1 FROM "ContentItem" c
          WHERE c.id = a."contentId"
            AND c."organizationId" = a."organizationId"
            AND c."campaignId" = ${campaignId}
        )`
      : Prisma.empty;

    const [contentRes, renderRes, attemptRes] = await Promise.all([
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "ContentItem" c
        WHERE c."organizationId" = ${organizationId}
          AND c."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND c."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignContentSql}
      `,
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "RenderJob" r
        WHERE r."organizationId" = ${organizationId}
          AND r.status = 'SUCCEEDED'
          AND r."completedAt" IS NOT NULL
          AND r."completedAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND r."completedAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignRenderSql}
      `,
      this.db.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "PublicationAttempt" a
        WHERE a."organizationId" = ${organizationId}
          AND a.status = 'CONFIRMED'
          AND a."completedAt" IS NOT NULL
          AND a."completedAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND a."completedAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
          ${campaignAttemptSql}
      `,
    ]);

    return {
      contentCreated: contentRes[0]?.count ?? 0,
      rendersSucceeded: renderRes[0]?.count ?? 0,
      confirmedPublications: attemptRes[0]?.count ?? 0,
    };
  }

  async getTrends(organizationId: string, rawQuery: unknown, now = new Date()) {
    const query = parse(analyticsTrendsQuerySchema, rawQuery);
    let campaignName: string | null = null;
    if (query.campaignId) {
      const ownedCampaign = await this.db.campaign.findFirst({
        where: { id: query.campaignId, organizationId },
        select: { id: true, name: true },
      });
      if (!ownedCampaign) throw new NotFoundException("Campaign not found.");
      campaignName = ownedCampaign.name;
    }

    const resolved = resolveAnalyticsTrendWindow(query, now);
    const comparePrevious = query.comparePrevious !== "false";

    const [currentData, previousTotals] = await Promise.all([
      this.queryDailyEntityTrends(
        organizationId,
        resolved.startAt,
        resolved.endAt,
        query.campaignId,
      ),
      comparePrevious
        ? this.queryEntityPeriodTotals(
            organizationId,
            resolved.previousPeriod.startAt,
            resolved.previousPeriod.endAt,
            query.campaignId,
          )
        : Promise.resolve(null),
    ]);

    const contentMap = new Map(
      currentData.contentDaily.map((r) => [r.day, Number(r.count)]),
    );
    const renderMap = new Map(
      currentData.renderDaily.map((r) => [r.day, Number(r.count)]),
    );
    const attemptMap = new Map(
      currentData.attemptDaily.map((r) => [r.day, Number(r.count)]),
    );

    let totalContentCreated = 0;
    let totalRendersSucceeded = 0;
    let totalConfirmedPublications = 0;

    const days = resolved.dayMeta.map((meta) => {
      const contentCreated = contentMap.get(meta.date) ?? 0;
      const rendersSucceeded = renderMap.get(meta.date) ?? 0;
      const confirmedPublications = attemptMap.get(meta.date) ?? 0;
      totalContentCreated += contentCreated;
      totalRendersSucceeded += rendersSucceeded;
      totalConfirmedPublications += confirmedPublications;
      return {
        date: meta.date,
        contentCreated,
        rendersSucceeded,
        confirmedPublications,
        isPartial: meta.isPartial,
        partialReason: meta.partialReason,
      };
    });

    const totals = {
      contentCreated: totalContentCreated,
      rendersSucceeded: totalRendersSucceeded,
      confirmedPublications: totalConfirmedPublications,
    };

    const comparison = previousTotals
      ? {
          previousWindow: {
            startDate: resolved.previousPeriod.startAt.toISOString(),
            endDate: resolved.previousPeriod.endAt.toISOString(),
            startDay: resolved.previousPeriod.startDay,
            endDay: resolved.previousPeriod.endDay,
            dayCount: resolved.dayCount,
            isPartial: resolved.previousPeriod.isPartial,
          },
          metrics: {
            contentCreated: compareTrendMetric(
              totals.contentCreated,
              previousTotals.contentCreated,
            ),
            rendersSucceeded: compareTrendMetric(
              totals.rendersSucceeded,
              previousTotals.rendersSucceeded,
            ),
            confirmedPublications: compareTrendMetric(
              totals.confirmedPublications,
              previousTotals.confirmedPublications,
            ),
          },
        }
      : null;

    const response = {
      readOnly: true as const,
      externalAnalyticsAvailable: false as const,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      bucketGranularity: "UTC_DAY" as const,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
        resolvedStartDate: resolved.startAt.toISOString(),
        resolvedEndDate: resolved.endAt.toISOString(),
        startDay: resolved.startDay,
        endDay: resolved.endDay,
        dayCount: resolved.dayCount,
        maxDays: resolved.maxDays,
        windowSource: resolved.windowSource,
        boundedDefault: resolved.boundedDefault,
        isPartial: resolved.isPartial,
      },
      filters: {
        campaignId: query.campaignId ?? null,
        campaignName,
      },
      totals,
      comparison,
      days,
      dataQuality: {
        undatedSucceededRendersExcluded: currentData.undatedSucceededRenders,
        undatedConfirmedAttemptsExcluded: currentData.undatedConfirmedAttempts,
        scheduleOutcomeInferred: false as const,
      },
      definitions: ANALYTICS_TREND_METRIC_DEFINITIONS,
      provenance: {
        source:
          "PostgreSQL workspace tables (ContentItem, RenderJob, PublicationAttempt)",
        aggregation:
          "Database-grouped UTC calendar day counts within exact millisecond bounds; separate entity queries prevent join duplicates.",
        limitations:
          "External channel reach, followers, engagement, revenue, and attribution are unavailable without verified connectors.",
      },
    };

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Trends analytics unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  private async queryPublicationCohortPeriodQuality(
    organizationId: string,
    startAt: Date,
    endAt: Date,
    campaignId?: string,
  ): Promise<{
    totals: PublicationCohortBucket;
    workspace: {
      rawIntentCount: number;
      eligibleIntentCount: number;
      foreignOrMissingContentExcluded: number;
      foreignOrMissingCampaignExcluded: number;
      otherCampaignOrUnassignedIntentCount: number;
    };
    selection: {
      eligibleIntentCount: number;
      inconsistentAttemptLinksExcluded: number;
    };
  }> {
    const startIso = startAt.toISOString();
    const endIso = endAt.toISOString();
    const workspaceEligiblePredicate = Prisma.sql`
      c.id IS NOT NULL
      AND c."organizationId" = ${organizationId}
      AND (c."campaignId" IS NULL OR (cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}))
    `;
    const selectionEligiblePredicate = campaignId
      ? Prisma.sql`(${workspaceEligiblePredicate}) AND c."campaignId" = ${campaignId}`
      : workspaceEligiblePredicate;
    const otherCampaignOrUnassignedPredicate = campaignId
      ? Prisma.sql`(${workspaceEligiblePredicate}) AND c."campaignId" IS DISTINCT FROM ${campaignId}`
      : Prisma.sql`false`;
    const validAttemptPredicate = Prisma.sql`
      a.id IS NOT NULL
      AND a."organizationId" = ${organizationId}
      AND a."contentId" = i."contentId"
      AND a."contentRevision" = i."contentRevision"
    `;

    type QualityRow = {
      workspaceRawIntentCount: number;
      workspaceEligibleIntentCount: number;
      foreignOrMissingContentExcluded: number;
      foreignOrMissingCampaignExcluded: number;
      otherCampaignOrUnassignedIntentCount: number;
      selectionEligibleIntentCount: number;
      inconsistentAttemptLinksExcluded: number;
      total: number;
      noAttempt: number;
      reserved: number;
      submitting: number;
      unknown: number;
      confirmed: number;
      rejected: number;
      blocked: number;
      prepared: number;
      invalidated: number;
      canceled: number;
    };

    const qualityRows = await this.db.$queryRaw<QualityRow[]>`
      SELECT
        COUNT(*)::int AS "workspaceRawIntentCount",
        COUNT(*) FILTER (WHERE ${workspaceEligiblePredicate})::int AS "workspaceEligibleIntentCount",
        COUNT(*) FILTER (WHERE c.id IS NULL OR c."organizationId" <> ${organizationId})::int AS "foreignOrMissingContentExcluded",
        COUNT(*) FILTER (WHERE c.id IS NOT NULL AND c."organizationId" = ${organizationId} AND c."campaignId" IS NOT NULL AND (cam.id IS NULL OR cam."organizationId" <> ${organizationId}))::int AS "foreignOrMissingCampaignExcluded",
        COUNT(*) FILTER (WHERE ${otherCampaignOrUnassignedPredicate})::int AS "otherCampaignOrUnassignedIntentCount",
        COUNT(*) FILTER (WHERE ${selectionEligiblePredicate})::int AS "selectionEligibleIntentCount",
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND a.id IS NOT NULL AND (a."organizationId" <> ${organizationId} OR a."contentId" <> i."contentId" OR a."contentRevision" <> i."contentRevision"))::int AS "inconsistentAttemptLinksExcluded",
        COUNT(*) FILTER (WHERE ${selectionEligiblePredicate})::int AS total,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND NOT (${validAttemptPredicate}))::int AS "noAttempt",
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'RESERVED')::int AS reserved,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'SUBMITTING')::int AS submitting,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'UNKNOWN')::int AS unknown,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'CONFIRMED')::int AS confirmed,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'REJECTED')::int AS rejected,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND (${validAttemptPredicate}) AND a.status = 'BLOCKED')::int AS blocked,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND i.status = 'PREPARED')::int AS prepared,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND i.status = 'INVALIDATED')::int AS invalidated,
        COUNT(*) FILTER (WHERE (${selectionEligiblePredicate}) AND i.status = 'CANCELED')::int AS canceled
      FROM "PublicationIntent" i
      LEFT JOIN "ContentItem" c ON c.id = i."contentId"
      LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
      LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
      WHERE i."organizationId" = ${organizationId}
        AND i."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
        AND i."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
    `;

    const q = qualityRows[0];
    return {
      totals: q
        ? {
            total: Number(q.total),
            byAttemptState: {
              noAttempt: Number(q.noAttempt),
              RESERVED: Number(q.reserved),
              SUBMITTING: Number(q.submitting),
              UNKNOWN: Number(q.unknown),
              CONFIRMED: Number(q.confirmed),
              REJECTED: Number(q.rejected),
              BLOCKED: Number(q.blocked),
            },
            byIntentStatus: {
              PREPARED: Number(q.prepared),
              INVALIDATED: Number(q.invalidated),
              CANCELED: Number(q.canceled),
            },
          }
        : createEmptyPublicationCohortBucket(),
      workspace: {
        rawIntentCount: q ? Number(q.workspaceRawIntentCount) : 0,
        eligibleIntentCount: q ? Number(q.workspaceEligibleIntentCount) : 0,
        foreignOrMissingContentExcluded: q
          ? Number(q.foreignOrMissingContentExcluded)
          : 0,
        foreignOrMissingCampaignExcluded: q
          ? Number(q.foreignOrMissingCampaignExcluded)
          : 0,
        otherCampaignOrUnassignedIntentCount: q
          ? Number(q.otherCampaignOrUnassignedIntentCount)
          : 0,
      },
      selection: {
        eligibleIntentCount: q ? Number(q.selectionEligibleIntentCount) : 0,
        inconsistentAttemptLinksExcluded: q
          ? Number(q.inconsistentAttemptLinksExcluded)
          : 0,
      },
    };
  }

  private async queryPublicationCohortCombined(
    organizationId: string,
    currentStartAt: Date,
    currentEndAt: Date,
    previousStartAt: Date | null,
    previousEndAt: Date | null,
    campaignId?: string,
  ): Promise<{
    totalPlatformCount: number;
    rows: Array<{
      platform: string;
      current: PublicationCohortBucket;
      previous: PublicationCohortBucket | null;
    }>;
  }> {
    const currStartIso = currentStartAt.toISOString();
    const currEndIso = currentEndAt.toISOString();
    const comparePrevious = Boolean(previousStartAt && previousEndAt);
    const prevStartIso = previousStartAt ? previousStartAt.toISOString() : null;
    const prevEndIso = previousEndAt ? previousEndAt.toISOString() : null;

    const campaignFilterSql = campaignId
      ? Prisma.sql`AND c."campaignId" = ${campaignId} AND cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}`
      : Prisma.empty;
    const eligiblePredicate = Prisma.sql`
      c.id IS NOT NULL
      AND c."organizationId" = ${organizationId}
      AND (c."campaignId" IS NULL OR (cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}))
      ${campaignFilterSql}
    `;
    const validAttemptPredicate = Prisma.sql`
      a.id IS NOT NULL
      AND a."organizationId" = ${organizationId}
      AND a."contentId" = i."contentId"
      AND a."contentRevision" = i."contentRevision"
    `;

    type CombinedRow = {
      platform: string;
      totalPlatformCount: number;
      currTotal: number;
      currNoAttempt: number;
      currReserved: number;
      currSubmitting: number;
      currUnknown: number;
      currConfirmed: number;
      currRejected: number;
      currBlocked: number;
      currPrepared: number;
      currInvalidated: number;
      currCanceled: number;
      prevTotal: number;
      prevNoAttempt: number;
      prevReserved: number;
      prevSubmitting: number;
      prevUnknown: number;
      prevConfirmed: number;
      prevRejected: number;
      prevBlocked: number;
      prevPrepared: number;
      prevInvalidated: number;
      prevCanceled: number;
    };

    const rawRows = comparePrevious
      ? await this.db.$queryRaw<CombinedRow[]>`
          WITH curr_grouped AS (
            SELECT
              i.platform AS platform,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NOT (${validAttemptPredicate}))::int AS "noAttempt",
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'RESERVED')::int AS reserved,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'SUBMITTING')::int AS submitting,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'UNKNOWN')::int AS unknown,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'CONFIRMED')::int AS confirmed,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'REJECTED')::int AS rejected,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'BLOCKED')::int AS blocked,
              COUNT(*) FILTER (WHERE i.status = 'PREPARED')::int AS prepared,
              COUNT(*) FILTER (WHERE i.status = 'INVALIDATED')::int AS invalidated,
              COUNT(*) FILTER (WHERE i.status = 'CANCELED')::int AS canceled
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId}
              AND i."createdAt" >= (${currStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND i."createdAt" <= (${currEndIso}::timestamptz AT TIME ZONE 'UTC')
              AND (${eligiblePredicate})
            GROUP BY i.platform
          ),
          prev_grouped AS (
            SELECT
              i.platform AS platform,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NOT (${validAttemptPredicate}))::int AS "noAttempt",
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'RESERVED')::int AS reserved,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'SUBMITTING')::int AS submitting,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'UNKNOWN')::int AS unknown,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'CONFIRMED')::int AS confirmed,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'REJECTED')::int AS rejected,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'BLOCKED')::int AS blocked,
              COUNT(*) FILTER (WHERE i.status = 'PREPARED')::int AS prepared,
              COUNT(*) FILTER (WHERE i.status = 'INVALIDATED')::int AS invalidated,
              COUNT(*) FILTER (WHERE i.status = 'CANCELED')::int AS canceled
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId}
              AND i."createdAt" >= (${prevStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND i."createdAt" <= (${prevEndIso}::timestamptz AT TIME ZONE 'UTC')
              AND (${eligiblePredicate})
            GROUP BY i.platform
          ),
          combined AS (
            SELECT
              COALESCE(curr.platform, prev.platform) AS platform,
              COUNT(*) OVER ()::int AS "totalPlatformCount",
              COALESCE(curr.total, 0)::int AS "currTotal",
              COALESCE(curr."noAttempt", 0)::int AS "currNoAttempt",
              COALESCE(curr.reserved, 0)::int AS "currReserved",
              COALESCE(curr.submitting, 0)::int AS "currSubmitting",
              COALESCE(curr.unknown, 0)::int AS "currUnknown",
              COALESCE(curr.confirmed, 0)::int AS "currConfirmed",
              COALESCE(curr.rejected, 0)::int AS "currRejected",
              COALESCE(curr.blocked, 0)::int AS "currBlocked",
              COALESCE(curr.prepared, 0)::int AS "currPrepared",
              COALESCE(curr.invalidated, 0)::int AS "currInvalidated",
              COALESCE(curr.canceled, 0)::int AS "currCanceled",
              COALESCE(prev.total, 0)::int AS "prevTotal",
              COALESCE(prev."noAttempt", 0)::int AS "prevNoAttempt",
              COALESCE(prev.reserved, 0)::int AS "prevReserved",
              COALESCE(prev.submitting, 0)::int AS "prevSubmitting",
              COALESCE(prev.unknown, 0)::int AS "prevUnknown",
              COALESCE(prev.confirmed, 0)::int AS "prevConfirmed",
              COALESCE(prev.rejected, 0)::int AS "prevRejected",
              COALESCE(prev.blocked, 0)::int AS "prevBlocked",
              COALESCE(prev.prepared, 0)::int AS "prevPrepared",
              COALESCE(prev.invalidated, 0)::int AS "prevInvalidated",
              COALESCE(prev.canceled, 0)::int AS "prevCanceled"
            FROM curr_grouped curr
            FULL OUTER JOIN prev_grouped prev ON prev.platform = curr.platform
          )
          SELECT *
          FROM combined
          ORDER BY "currTotal" DESC, "prevTotal" DESC, platform COLLATE "C" ASC
          LIMIT ${MAX_ANALYTICS_PLATFORMS + 1}
        `
      : await this.db.$queryRaw<CombinedRow[]>`
          WITH curr_grouped AS (
            SELECT
              i.platform AS platform,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NOT (${validAttemptPredicate}))::int AS "noAttempt",
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'RESERVED')::int AS reserved,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'SUBMITTING')::int AS submitting,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'UNKNOWN')::int AS unknown,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'CONFIRMED')::int AS confirmed,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'REJECTED')::int AS rejected,
              COUNT(*) FILTER (WHERE (${validAttemptPredicate}) AND a.status = 'BLOCKED')::int AS blocked,
              COUNT(*) FILTER (WHERE i.status = 'PREPARED')::int AS prepared,
              COUNT(*) FILTER (WHERE i.status = 'INVALIDATED')::int AS invalidated,
              COUNT(*) FILTER (WHERE i.status = 'CANCELED')::int AS canceled
            FROM "PublicationIntent" i
            LEFT JOIN "ContentItem" c ON c.id = i."contentId"
            LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId}
              AND i."createdAt" >= (${currStartIso}::timestamptz AT TIME ZONE 'UTC')
              AND i."createdAt" <= (${currEndIso}::timestamptz AT TIME ZONE 'UTC')
              AND (${eligiblePredicate})
            GROUP BY i.platform
          )
          SELECT
            platform,
            COUNT(*) OVER ()::int AS "totalPlatformCount",
            total AS "currTotal",
            "noAttempt" AS "currNoAttempt",
            reserved AS "currReserved",
            submitting AS "currSubmitting",
            unknown AS "currUnknown",
            confirmed AS "currConfirmed",
            rejected AS "currRejected",
            blocked AS "currBlocked",
            prepared AS "currPrepared",
            invalidated AS "currInvalidated",
            canceled AS "currCanceled",
            0::int AS "prevTotal",
            0::int AS "prevNoAttempt",
            0::int AS "prevReserved",
            0::int AS "prevSubmitting",
            0::int AS "prevUnknown",
            0::int AS "prevConfirmed",
            0::int AS "prevRejected",
            0::int AS "prevBlocked",
            0::int AS "prevPrepared",
            0::int AS "prevInvalidated",
            0::int AS "prevCanceled"
          FROM curr_grouped
          ORDER BY "currTotal" DESC, platform COLLATE "C" ASC
          LIMIT ${MAX_ANALYTICS_PLATFORMS + 1}
        `;

    const totalPlatformCount = rawRows[0]
      ? Number(rawRows[0].totalPlatformCount)
      : 0;
    const boundedRows = rawRows.slice(0, MAX_ANALYTICS_PLATFORMS);

    return {
      totalPlatformCount,
      rows: boundedRows.map((row) => ({
        platform: row.platform,
        current: {
          total: Number(row.currTotal),
          byAttemptState: {
            noAttempt: Number(row.currNoAttempt),
            RESERVED: Number(row.currReserved),
            SUBMITTING: Number(row.currSubmitting),
            UNKNOWN: Number(row.currUnknown),
            CONFIRMED: Number(row.currConfirmed),
            REJECTED: Number(row.currRejected),
            BLOCKED: Number(row.currBlocked),
          },
          byIntentStatus: {
            PREPARED: Number(row.currPrepared),
            INVALIDATED: Number(row.currInvalidated),
            CANCELED: Number(row.currCanceled),
          },
        },
        previous: comparePrevious
          ? {
              total: Number(row.prevTotal),
              byAttemptState: {
                noAttempt: Number(row.prevNoAttempt),
                RESERVED: Number(row.prevReserved),
                SUBMITTING: Number(row.prevSubmitting),
                UNKNOWN: Number(row.prevUnknown),
                CONFIRMED: Number(row.prevConfirmed),
                REJECTED: Number(row.prevRejected),
                BLOCKED: Number(row.prevBlocked),
              },
              byIntentStatus: {
                PREPARED: Number(row.prevPrepared),
                INVALIDATED: Number(row.prevInvalidated),
                CANCELED: Number(row.prevCanceled),
              },
            }
          : null,
      })),
    };
  }

  async getPublicationPlatforms(
    organizationId: string,
    rawQuery: unknown,
    now = new Date(),
  ) {
    const query = parse(analyticsPublicationPlatformsQuerySchema, rawQuery);
    let campaignName: string | null = null;
    if (query.campaignId) {
      const ownedCampaign = await this.db.campaign.findFirst({
        where: { id: query.campaignId, organizationId },
        select: { id: true, name: true },
      });
      if (!ownedCampaign) throw new NotFoundException("Campaign not found.");
      campaignName = ownedCampaign.name;
    }

    const resolved = resolveAnalyticsTrendWindow(query, now);
    const comparePrevious = query.comparePrevious !== "false";

    const [combined, currentQuality, previousQuality] = await Promise.all([
      this.queryPublicationCohortCombined(
        organizationId,
        resolved.startAt,
        resolved.endAt,
        comparePrevious ? resolved.previousPeriod.startAt : null,
        comparePrevious ? resolved.previousPeriod.endAt : null,
        query.campaignId,
      ),
      this.queryPublicationCohortPeriodQuality(
        organizationId,
        resolved.startAt,
        resolved.endAt,
        query.campaignId,
      ),
      comparePrevious
        ? this.queryPublicationCohortPeriodQuality(
            organizationId,
            resolved.previousPeriod.startAt,
            resolved.previousPeriod.endAt,
            query.campaignId,
          )
        : Promise.resolve(null),
    ]);

    const platforms = combined.rows.map(({ platform, current, previous }) => {
      const hasCurrent = current.total > 0;
      const hasPrevious = (previous?.total ?? 0) > 0;
      const presence: "CURRENT_ONLY" | "PREVIOUS_ONLY" | "BOTH" =
        hasCurrent && hasPrevious
          ? "BOTH"
          : hasCurrent
            ? "CURRENT_ONLY"
            : "PREVIOUS_ONLY";
      return {
        platform,
        presence,
        current,
        previous,
        comparison: previous
          ? {
              total: compareTrendMetric(current.total, previous.total),
              confirmed: compareTrendMetric(
                current.byAttemptState.CONFIRMED,
                previous.byAttemptState.CONFIRMED,
              ),
            }
          : null,
      };
    });

    const platformsTruncated =
      combined.totalPlatformCount > MAX_ANALYTICS_PLATFORMS;
    const omittedPlatformCount = Math.max(
      0,
      combined.totalPlatformCount - platforms.length,
    );
    const currentPlatformSum = platforms.reduce(
      (sum, entry) => sum + entry.current.total,
      0,
    );
    const previousPlatformSum = previousQuality
      ? platforms.reduce((sum, entry) => sum + (entry.previous?.total ?? 0), 0)
      : null;
    const omittedCurrentIntentCount =
      currentQuality.totals.total - currentPlatformSum;
    const omittedPreviousIntentCount =
      previousQuality && previousPlatformSum !== null
        ? previousQuality.totals.total - previousPlatformSum
        : null;

    const attemptBucketSumMatchesTotal =
      sumAttemptStateCounts(currentQuality.totals.byAttemptState) ===
        currentQuality.totals.total &&
      (previousQuality === null ||
        sumAttemptStateCounts(previousQuality.totals.byAttemptState) ===
          previousQuality.totals.total) &&
      platforms.every(
        (entry) =>
          sumAttemptStateCounts(entry.current.byAttemptState) ===
            entry.current.total &&
          (entry.previous === null ||
            sumAttemptStateCounts(entry.previous.byAttemptState) ===
              entry.previous.total),
      );
    const intentStatusSumMatchesTotal =
      sumIntentStatusCounts(currentQuality.totals.byIntentStatus) ===
        currentQuality.totals.total &&
      (previousQuality === null ||
        sumIntentStatusCounts(previousQuality.totals.byIntentStatus) ===
          previousQuality.totals.total) &&
      platforms.every(
        (entry) =>
          sumIntentStatusCounts(entry.current.byIntentStatus) ===
            entry.current.total &&
          (entry.previous === null ||
            sumIntentStatusCounts(entry.previous.byIntentStatus) ===
              entry.previous.total),
      );
    const currentAggregateReconciled = platformsTruncated
      ? omittedCurrentIntentCount >= 0 &&
        currentPlatformSum + omittedCurrentIntentCount ===
          currentQuality.totals.total
      : omittedCurrentIntentCount === 0;
    const previousAggregateReconciled =
      previousQuality === null || omittedPreviousIntentCount === null
        ? true
        : platformsTruncated
          ? omittedPreviousIntentCount >= 0 &&
            (previousPlatformSum ?? 0) + omittedPreviousIntentCount ===
              previousQuality.totals.total
          : omittedPreviousIntentCount === 0;
    const platformTotalsMatchAggregate =
      currentAggregateReconciled && previousAggregateReconciled;

    const workspacePartitionReconciled =
      currentQuality.workspace.rawIntentCount ===
        currentQuality.workspace.foreignOrMissingContentExcluded +
          currentQuality.workspace.foreignOrMissingCampaignExcluded +
          currentQuality.workspace.otherCampaignOrUnassignedIntentCount +
          currentQuality.selection.eligibleIntentCount &&
      (previousQuality === null ||
        previousQuality.workspace.rawIntentCount ===
          previousQuality.workspace.foreignOrMissingContentExcluded +
            previousQuality.workspace.foreignOrMissingCampaignExcluded +
            previousQuality.workspace.otherCampaignOrUnassignedIntentCount +
            previousQuality.selection.eligibleIntentCount);

    const response = {
      readOnly: true as const,
      externalAnalyticsAvailable: false as const,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      cohortDefinition: PUBLICATION_COHORT_DEFINITION,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
        resolvedStartDate: resolved.startAt.toISOString(),
        resolvedEndDate: resolved.endAt.toISOString(),
        startDay: resolved.startDay,
        endDay: resolved.endDay,
        dayCount: resolved.dayCount,
        maxDays: resolved.maxDays,
        windowSource: resolved.windowSource,
        boundedDefault: resolved.boundedDefault,
        isPartial: resolved.isPartial,
      },
      previousWindow: comparePrevious
        ? {
            startDate: resolved.previousPeriod.startAt.toISOString(),
            endDate: resolved.previousPeriod.endAt.toISOString(),
            startDay: resolved.previousPeriod.startDay,
            endDay: resolved.previousPeriod.endDay,
            dayCount: resolved.dayCount,
            isPartial: resolved.previousPeriod.isPartial,
          }
        : null,
      filters: {
        campaignId: query.campaignId ?? null,
        campaignName,
      },
      comparisonAvailable: comparePrevious,
      totals: {
        current: currentQuality.totals,
        previous: previousQuality?.totals ?? null,
        comparison: previousQuality
          ? {
              total: compareTrendMetric(
                currentQuality.totals.total,
                previousQuality.totals.total,
              ),
              confirmed: compareTrendMetric(
                currentQuality.totals.byAttemptState.CONFIRMED,
                previousQuality.totals.byAttemptState.CONFIRMED,
              ),
            }
          : null,
      },
      platforms,
      dataQuality: {
        rawIntentCount: currentQuality.workspace.rawIntentCount,
        eligibleIntentCount: currentQuality.selection.eligibleIntentCount,
        foreignOrMissingContentExcluded:
          currentQuality.workspace.foreignOrMissingContentExcluded,
        foreignOrMissingCampaignExcluded:
          currentQuality.workspace.foreignOrMissingCampaignExcluded,
        inconsistentAttemptLinksExcluded:
          currentQuality.selection.inconsistentAttemptLinksExcluded,
        previousRawIntentCount:
          previousQuality?.workspace.rawIntentCount ?? null,
        previousEligibleIntentCount:
          previousQuality?.selection.eligibleIntentCount ?? null,
        previousForeignOrMissingContentExcluded:
          previousQuality?.workspace.foreignOrMissingContentExcluded ?? null,
        previousForeignOrMissingCampaignExcluded:
          previousQuality?.workspace.foreignOrMissingCampaignExcluded ?? null,
        previousInconsistentAttemptLinksExcluded:
          previousQuality?.selection.inconsistentAttemptLinksExcluded ?? null,
        diagnosticsScope: query.campaignId
          ? ("WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION" as const)
          : ("WORKSPACE_WINDOW" as const),
        rawIntentCountScope: "WORKSPACE_WINDOW" as const,
        exclusionsScope: "WORKSPACE_WINDOW" as const,
        eligibleIntentCountScope: query.campaignId
          ? ("CAMPAIGN_SELECTION" as const)
          : ("WORKSPACE_WINDOW" as const),
        otherCampaignOrUnassignedExcluded:
          currentQuality.workspace.otherCampaignOrUnassignedIntentCount,
        previousOtherCampaignOrUnassignedExcluded:
          previousQuality?.workspace.otherCampaignOrUnassignedIntentCount ??
          null,
        totalPlatformCount: combined.totalPlatformCount,
        returnedPlatformCount: platforms.length,
        omittedPlatformCount,
        omittedCurrentIntentCount,
        omittedPreviousIntentCount,
        workspaceDiagnostics: {
          scope: "WORKSPACE_WINDOW" as const,
          current: currentQuality.workspace,
          previous: previousQuality?.workspace ?? null,
        },
        selectionDiagnostics: {
          scope: query.campaignId
            ? ("CAMPAIGN_SELECTION" as const)
            : ("WORKSPACE_WINDOW" as const),
          campaignId: query.campaignId ?? null,
          current: {
            eligibleIntentCount: currentQuality.selection.eligibleIntentCount,
            inconsistentAttemptLinksExcluded:
              currentQuality.selection.inconsistentAttemptLinksExcluded,
            returnedIntentCount: currentPlatformSum,
            omittedIntentCount: omittedCurrentIntentCount,
          },
          previous: previousQuality
            ? {
                eligibleIntentCount:
                  previousQuality.selection.eligibleIntentCount,
                inconsistentAttemptLinksExcluded:
                  previousQuality.selection.inconsistentAttemptLinksExcluded,
                returnedIntentCount: previousPlatformSum ?? 0,
                omittedIntentCount: omittedPreviousIntentCount ?? 0,
              }
            : null,
        },
        platformsTruncated,
        preparationCountedAsPublishing: false as const,
        outcomesMutableAfterPeriod: true as const,
        olderRevisionsPreserved: true as const,
      },
      reconciliation: {
        attemptBucketSumMatchesTotal,
        intentStatusSumMatchesTotal,
        platformTotalsMatchAggregate,
        returnedPlatformsCoverAllCurrentIntents:
          omittedCurrentIntentCount === 0,
        returnedPlatformsCoverAllPreviousIntents:
          previousQuality === null ? null : omittedPreviousIntentCount === 0,
        workspacePartitionReconciled,
      },
      provenance: {
        source:
          "PostgreSQL PublicationIntent, ContentItem, Campaign, and PublicationAttempt tables",
        cohortTimestampField: "PublicationIntent.createdAt (UTC)",
        aggregation:
          'Combined parameterized SQL FULL OUTER JOIN cohort aggregation ordered by current total DESC, previous total DESC, platform COLLATE "C" ASC before LIMIT 101; tenant and revision linkage verified on every join. Workspace-window integrity diagnostics are reported separately from campaign-selection totals.',
        limitations:
          "Preparation does not prove publication. Linked attempt states reflect current recorded state and may change after the cohort period ends. External reach, impressions, clicks, engagement, and revenue are unavailable without verified platform sources.",
      },
    };

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Publication platform analytics unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  async getAiUsageTrends(
    organizationId: string,
    rawQuery: unknown,
    now = new Date(),
  ) {
    const query = parse(analyticsAiUsageTrendsQuerySchema, rawQuery);
    const resolved = resolveAnalyticsTrendWindow(query, now);
    const startIso = resolved.startAt.toISOString();
    const endIso = resolved.endAt.toISOString();

    const [usageDaily, mediaDaily] = await Promise.all([
      this.db.$queryRaw<
        Array<{
          day: string;
          events: number;
          succeeded: number;
          failed: number;
          fallbackCount: number;
          unknownOutcomeCount: number;
          tokenReportedEvents: number;
          inputTokens: bigint | number;
          outputTokens: bigint | number;
          pricedEvents: number;
          estimatedCostSum: number;
        }>
      >`
        SELECT to_char(u."createdAt", 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS events,
          SUM(CASE WHEN u.success THEN 1 ELSE 0 END)::int AS succeeded,
          SUM(CASE WHEN NOT u.success THEN 1 ELSE 0 END)::int AS failed,
          SUM(CASE WHEN u.fallback THEN 1 ELSE 0 END)::int AS "fallbackCount",
          SUM(CASE WHEN u."unknownOutcome" THEN 1 ELSE 0 END)::int AS "unknownOutcomeCount",
          SUM(CASE WHEN u."inputTokens" IS NOT NULL OR u."outputTokens" IS NOT NULL THEN 1 ELSE 0 END)::int AS "tokenReportedEvents",
          COALESCE(SUM(u."inputTokens"), 0)::bigint AS "inputTokens",
          COALESCE(SUM(u."outputTokens"), 0)::bigint AS "outputTokens",
          COUNT(u."estimatedCostUsd")::int AS "pricedEvents",
          COALESCE(SUM(u."estimatedCostUsd"), 0)::double precision AS "estimatedCostSum"
        FROM "AIUsage" u
        WHERE u."organizationId" = ${organizationId}
          AND u."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND u."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY 1
        ORDER BY 1 ASC
      `,
      this.db.$queryRaw<
        Array<{
          day: string;
          mediaGenerations: number;
          mediaFailed: number;
          mediaQuotedCredits: bigint | number;
          mediaQuotedPriced: number;
          mediaQuotedCostSum: number;
          mediaActualPriced: number;
          mediaActualCostSum: number;
        }>
      >`
        SELECT to_char(m."createdAt", 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS "mediaGenerations",
          SUM(CASE WHEN m.state = 'FAILED' THEN 1 ELSE 0 END)::int AS "mediaFailed",
          COALESCE(SUM(m."quotedCredits"), 0)::bigint AS "mediaQuotedCredits",
          COUNT(m."quotedCostUsd")::int AS "mediaQuotedPriced",
          COALESCE(SUM(m."quotedCostUsd"), 0)::double precision AS "mediaQuotedCostSum",
          COUNT(m."actualCostUsd")::int AS "mediaActualPriced",
          COALESCE(SUM(m."actualCostUsd"), 0)::double precision AS "mediaActualCostSum"
        FROM "MediaGeneration" m
        WHERE m."organizationId" = ${organizationId}
          AND m."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')
          AND m."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY 1
        ORDER BY 1 ASC
      `,
    ]);

    const usageMap = new Map(usageDaily.map((r) => [r.day, r]));
    const mediaMap = new Map(mediaDaily.map((r) => [r.day, r]));

    let events = 0;
    let succeeded = 0;
    let failed = 0;
    let fallbackCount = 0;
    let unknownOutcomeCount = 0;
    let tokenReportedEvents = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let pricedEvents = 0;
    let estimatedCostSum = 0;
    let mediaGenerations = 0;
    let mediaFailed = 0;
    let mediaQuotedCredits = 0;
    let mediaQuotedPriced = 0;
    let mediaQuotedCostSum = 0;
    let mediaActualPriced = 0;
    let mediaActualCostSum = 0;

    const days = resolved.dayMeta.map((meta) => {
      const u = usageMap.get(meta.date);
      const m = mediaMap.get(meta.date);

      const dEvents = u ? Number(u.events) : 0;
      const dSucceeded = u ? Number(u.succeeded) : 0;
      const dFailed = u ? Number(u.failed) : 0;
      const dFallback = u ? Number(u.fallbackCount) : 0;
      const dUnknown = u ? Number(u.unknownOutcomeCount) : 0;
      const dTokReported = u ? Number(u.tokenReportedEvents) : 0;
      const dTokUnreported = Math.max(0, dEvents - dTokReported);
      const dInTok = u ? Number(u.inputTokens) : 0;
      const dOutTok = u ? Number(u.outputTokens) : 0;
      const dPriced = u ? Number(u.pricedEvents) : 0;
      const dCostSum = u ? Number(u.estimatedCostSum) : 0;

      const dMediaGens = m ? Number(m.mediaGenerations) : 0;
      const dMediaFailed = m ? Number(m.mediaFailed) : 0;
      const dMediaCredits = m ? Number(m.mediaQuotedCredits) : 0;
      const dMediaQuotedPriced = m ? Number(m.mediaQuotedPriced) : 0;
      const dMediaQuotedSum = m ? Number(m.mediaQuotedCostSum) : 0;
      const dMediaActualPriced = m ? Number(m.mediaActualPriced) : 0;
      const dMediaActualSum = m ? Number(m.mediaActualCostSum) : 0;

      events += dEvents;
      succeeded += dSucceeded;
      failed += dFailed;
      fallbackCount += dFallback;
      unknownOutcomeCount += dUnknown;
      tokenReportedEvents += dTokReported;
      inputTokens += dInTok;
      outputTokens += dOutTok;
      pricedEvents += dPriced;
      estimatedCostSum += dCostSum;

      mediaGenerations += dMediaGens;
      mediaFailed += dMediaFailed;
      mediaQuotedCredits += dMediaCredits;
      mediaQuotedPriced += dMediaQuotedPriced;
      mediaQuotedCostSum += dMediaQuotedSum;
      mediaActualPriced += dMediaActualPriced;
      mediaActualCostSum += dMediaActualSum;

      const dAiCostMeta = classifyAiCostStatus(dEvents, dPriced);
      const dMediaCostMeta = classifyAiCostStatus(
        dMediaGens,
        dMediaActualPriced,
      );

      return {
        date: meta.date,
        events: dEvents,
        succeeded: dSucceeded,
        failed: dFailed,
        fallbackCount: dFallback,
        unknownOutcomeCount: dUnknown,
        inputTokens: dInTok,
        outputTokens: dOutTok,
        totalTokens: dInTok + dOutTok,
        tokensUnreportedEvents: dTokUnreported,
        pricedEvents: dAiCostMeta.pricedEvents,
        unpricedEvents: dAiCostMeta.unpricedEvents,
        estimateCoveragePercent: dAiCostMeta.estimateCoveragePercent,
        costStatus: dAiCostMeta.costStatus,
        estimatedCostUsd:
          dAiCostMeta.costStatus === "UNKNOWN" ? null : roundUsd(dCostSum),
        knownEstimatedCostUsd: dPriced > 0 ? roundUsd(dCostSum) : null,
        mediaGenerations: dMediaGens,
        mediaFailed: dMediaFailed,
        mediaQuotedCredits: dMediaCredits,
        mediaActualPricedCount: dMediaCostMeta.pricedEvents,
        mediaActualUnpricedCount: dMediaCostMeta.unpricedEvents,
        mediaActualCostStatus: dMediaCostMeta.costStatus,
        mediaActualCostUsd:
          dMediaCostMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(dMediaActualSum),
        isPartial: meta.isPartial,
        partialReason: meta.partialReason,
      };
    });

    const totalAiCostMeta = classifyAiCostStatus(events, pricedEvents);
    const totalMediaQuotedMeta = classifyAiCostStatus(
      mediaGenerations,
      mediaQuotedPriced,
    );
    const totalMediaActualMeta = classifyAiCostStatus(
      mediaGenerations,
      mediaActualPriced,
    );

    const response = {
      readOnly: true as const,
      restrictedRoles: ANALYTICS_USAGE_ROLES,
      externalAnalyticsAvailable: false as const,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      bucketGranularity: "UTC_DAY" as const,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
        resolvedStartDate: resolved.startAt.toISOString(),
        resolvedEndDate: resolved.endAt.toISOString(),
        startDay: resolved.startDay,
        endDay: resolved.endDay,
        dayCount: resolved.dayCount,
        maxDays: resolved.maxDays,
        windowSource: resolved.windowSource,
        boundedDefault: resolved.boundedDefault,
        isPartial: resolved.isPartial,
      },
      totals: {
        events,
        succeeded,
        failed,
        fallbackCount,
        unknownOutcomeCount,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        tokenReportedEvents,
        tokensUnreportedEvents: Math.max(0, events - tokenReportedEvents),
        pricedEvents: totalAiCostMeta.pricedEvents,
        unpricedEvents: totalAiCostMeta.unpricedEvents,
        estimateCoveragePercent: totalAiCostMeta.estimateCoveragePercent,
        costStatus: totalAiCostMeta.costStatus,
        estimatedCostUsd:
          totalAiCostMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(estimatedCostSum),
        knownEstimatedCostUsd:
          pricedEvents > 0 ? roundUsd(estimatedCostSum) : null,
        mediaGenerations,
        mediaFailed,
        mediaQuotedCredits,
        mediaQuotedCostUsd:
          totalMediaQuotedMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(mediaQuotedCostSum),
        mediaActualPricedCount: totalMediaActualMeta.pricedEvents,
        mediaActualUnpricedCount: totalMediaActualMeta.unpricedEvents,
        mediaActualCostStatus: totalMediaActualMeta.costStatus,
        mediaActualCostUsd:
          totalMediaActualMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(mediaActualCostSum),
      },
      costSemantics: {
        estimatesAndActualsCombined: false as const,
        unknownCostDistinctFromZero: true as const,
        partialTotalsLabeled: true as const,
      },
      days,
      definitions: ANALYTICS_AI_USAGE_DEFINITIONS,
      provenance: {
        source: "PostgreSQL AIUsage and MediaGeneration tables",
        eventTimestampField: "createdAt (UTC)",
        aggregation:
          "Independent PostgreSQL UTC calendar-day aggregations on AIUsage and MediaGeneration; estimates and actual settlement charges are never combined.",
        limitations:
          "Estimated AI costs rely on attempt-time rate estimates and may have unknown or partial coverage; null costs are reported as unknown rather than $0.00. External reach, growth, revenue, and attribution remain unavailable.",
      },
    };

    const leaked = findForbiddenAnalyticsFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `AI usage trends unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }
}

@Controller("workspaces/:organizationId/analytics")
@UseGuards(TenantGuard)
@Roles(...ANALYTICS_ROLES)
export class AnalyticsController {
  constructor(
    private service: AnalyticsService,
    private contentService: AnalyticsContentService,
    private reviewQueueService: AnalyticsReviewQueueService,
  ) {}

  @Get("review-queue")
  reviewQueue(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.reviewQueueService.getReviewQueue(req.organizationId, query);
  }

  @Get("content-outcomes")
  contentOutcomes(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.contentService.getOutcomes(req.organizationId, query);
  }

  @Get("content-outcomes/items")
  contentOutcomeItems(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.contentService.listGroupItems(req.organizationId, query);
  }

  @Get("content-outcomes/items/:contentId")
  contentOutcomeItemDetail(
    @Req() req: AuthedRequest,
    @Param("contentId") contentId: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.contentService.getItemOutcomes(
      req.organizationId,
      contentId,
      query,
    );
  }

  @Get("content-outcomes/export")
  async contentOutcomesExport(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: false }) res: Response,
  ) {
    const result = await this.contentService.exportOutcomes(
      req.organizationId,
      req.role,
      query,
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`,
    );
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Analytics-Content-Complete", result.completeness);
    res.setHeader("X-Analytics-Content-Scope", result.scopeHash);
    res.setHeader(
      "X-Analytics-Content-SHA256",
      createHash("sha256").update(result.body).digest("hex"),
    );
    res.status(200).send(result.body);
  }

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Get("trends")
  trends(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getTrends(req.organizationId, query);
  }

  @Get("publication-platforms")
  publicationPlatforms(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getPublicationPlatforms(req.organizationId, query);
  }

  @Get("campaigns")
  campaigns(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getCampaigns(req.organizationId, query);
  }

  @Get("ai-usage")
  @Roles(...ANALYTICS_USAGE_ROLES)
  aiUsage(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getAiUsage(req.organizationId, query);
  }

  @Get("ai-usage-trends")
  @Roles(...ANALYTICS_USAGE_ROLES)
  aiUsageTrends(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getAiUsageTrends(req.organizationId, query);
  }

  @Get("drilldown")
  drilldown(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getDrilldown(req.organizationId, query);
  }
}

@Module({
  controllers: [AnalyticsController, AttributionController],
  providers: [
    AnalyticsService,
    AnalyticsContentService,
    AnalyticsReviewQueueService,
    AttributionService,
    TenantGuard,
  ],
})
export class AnalyticsModule {}
