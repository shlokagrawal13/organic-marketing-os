import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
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
import {
  ANALYTICS_ROLES,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  ANALYTICS_USAGE_ROLES,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  aggregateAiUsageGroups,
  analyticsCampaignsQuerySchema,
  analyticsDrilldownQuerySchema,
  analyticsTrendsQuerySchema,
  analyticsWindowQuerySchema,
  buildCreatedAtFilter,
  compareTrendMetric,
  computeRatePercent,
  findForbiddenAnalyticsFields,
  resolveAnalyticsTrendWindow,
  roundUsd,
  type AnalyticsDomain,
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
    const where = { organizationId, ...(createdAt ? { createdAt } : {}) };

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
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const campaignIds = pageRows.map((c) => c.id);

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
                content: { campaignId: { in: campaignIds } },
              },
              select: {
                status: true,
                content: { select: { campaignId: true } },
                attempt: { select: { status: true } },
              },
            }),
          ]);

    const contentCountsByCampaign = new Map<
      string,
      { DRAFT: number; REVIEW: number; APPROVED: number; ARCHIVED: number }
    >();
    for (const row of contentGroups) {
      if (!row.campaignId) continue;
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
      const cId = row.content.campaignId;
      if (!cId) continue;
      const bucket = pubCountsByCampaign.get(cId) ?? {
        intents: 0,
        confirmed: 0,
      };
      bucket.intents += 1;
      if (row.attempt?.status === "CONFIRMED") bucket.confirmed += 1;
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

    return {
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
  }

  async getAiUsage(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsWindowQuerySchema, rawQuery);
    const createdAt = buildCreatedAtFilter(query);
    const orgFilter = { organizationId, ...(createdAt ? { createdAt } : {}) };

    const [usageGroups, jobTaskGroups, mediaAggregate] = await Promise.all([
      this.db.aIUsage.groupBy({
        by: [
          "provider",
          "model",
          "qualityTier",
          "success",
          "fallback",
          "unknownOutcome",
        ],
        where: orgFilter,
        _count: { _all: true },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          estimatedCostUsd: true,
          latencyMs: true,
        },
      }),
      this.db.aIJob.groupBy({
        by: ["task", "status"],
        where: orgFilter,
        _count: { _all: true },
      }),
      this.db.mediaGeneration.aggregate({
        where: orgFilter,
        _count: { _all: true },
        _sum: {
          quotedCredits: true,
          quotedCostUsd: true,
          actualCostUsd: true,
        },
      }),
    ]);

    const aggregated = aggregateAiUsageGroups(
      usageGroups.map((row) => ({
        provider: row.provider,
        model: row.model,
        qualityTier: row.qualityTier,
        success: row.success,
        fallback: row.fallback,
        unknownOutcome: row.unknownOutcome,
        events: row._count._all,
        inputTokens: row._sum.inputTokens,
        outputTokens: row._sum.outputTokens,
        estimatedCostUsd: row._sum.estimatedCostUsd,
        totalLatencyMs: row._sum.latencyMs,
      })),
    );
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

    return {
      readOnly: true,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      totals: {
        ...aggregated.totals,
        mediaGenerations: mediaAggregate._count._all,
        mediaQuotedCredits: mediaAggregate._sum.quotedCredits ?? 0,
        mediaQuotedCostUsd: roundUsd(mediaAggregate._sum.quotedCostUsd ?? 0),
        mediaActualCostUsd: roundUsd(mediaAggregate._sum.actualCostUsd ?? 0),
      },
      byProviderModel: aggregated.byProviderModel,
      byTask,
    };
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
    const cursorOwned = await this.ownsCursor(
      organizationId,
      query.cursor,
      query.domain,
    );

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

    const where = {
      organizationId,
      ...(createdAt ? { createdAt } : {}),
      ...(query.status
        ? { status: query.status as PublicationIntentStatus }
        : {}),
      ...(query.campaignId
        ? { content: { campaignId: query.campaignId } }
        : {}),
    };
    const [totalCount, rows] = await Promise.all([
      this.db.publicationIntent.count({ where }),
      cursorOwned
        ? this.db.publicationIntent.findMany({
            where,
            orderBy,
            take: query.take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              contentId: true,
              contentRevision: true,
              platform: true,
              status: true,
              createdAt: true,
              content: { select: { title: true, campaignId: true } },
              schedule: {
                select: {
                  status: true,
                  dueAt: true,
                },
              },
              attempt: {
                select: {
                  status: true,
                  outcomeCode: true,
                  completedAt: true,
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    return this.buildDrilldownPage(query, totalCount, rows, (row) => ({
      id: row.id,
      contentId: row.contentId,
      contentTitle: row.content.title,
      contentRevision: row.contentRevision,
      campaignId: row.content.campaignId,
      platform: row.platform,
      status: row.status,
      scheduleStatus:
        (row.schedule?.status as PublicationScheduleStatus | undefined) ?? null,
      scheduleDueAt: row.schedule?.dueAt
        ? row.schedule.dueAt.toISOString()
        : null,
      attemptStatus:
        (row.attempt?.status as PublicationAttemptStatus | undefined) ?? null,
      attemptOutcomeCode: row.attempt?.outcomeCode ?? null,
      attemptCompletedAt: row.attempt?.completedAt
        ? row.attempt.completedAt.toISOString()
        : null,
      createdAt: row.createdAt.toISOString(),
    }));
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
}

@Controller("workspaces/:organizationId/analytics")
@UseGuards(TenantGuard)
@Roles(...ANALYTICS_ROLES)
export class AnalyticsController {
  constructor(private service: AnalyticsService) {}

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Get("trends")
  trends(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getTrends(req.organizationId, query);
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

  @Get("drilldown")
  drilldown(
    @Req() req: AuthedRequest,
    @Query() query: Record<string, unknown>,
  ) {
    return this.service.getDrilldown(req.organizationId, query);
  }
}

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService, TenantGuard],
})
export class AnalyticsModule {}
