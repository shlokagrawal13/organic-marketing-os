import { billingIntegrationStatus } from "../../../packages/core/billing";
import { textJobLimits } from "../../../packages/core/text-job-limits";
import { sanitizeSafeCode } from "../../../packages/core/platform-support";
import {
  creditPolicy,
  creditsLowThreshold,
} from "../../../packages/core/credits";
import { mediaPresetAvailability } from "../../../packages/core/openai-media";
import { youtubeDispatchControls } from "../../../packages/core/youtube-dispatch-controls";
import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  JobStatus,
  MediaGenerationState,
  PublicationAttemptStatus,
} from "@prisma/client";
import { type AuthedRequest, Cache, Db, parse } from "./common";
import { PlatformGuard } from "./credits";
import {
  textRequestCaps,
  providersFromEnv,
  textProviderAvailability,
  RedisProviderHealthStore,
} from "../../../packages/core/ai";
import {
  textRequestCapsSchema,
  renderFlags,
  queueAgeEnabled,
  queueAgeReport,
  textCreditPolicySchema,
  billingIntegrationStatusSchema,
  providerPricing,
  JOB_STATUSES,
  MEDIA_GENERATION_STATES,
  PUBLICATION_ATTEMPT_STATUSES,
  RESERVATION_STATES,
  STALE_JOB_HEARTBEAT_MS,
  STUCK_STATUS_BY_DOMAIN,
  WORKER_HEARTBEAT_TTL_MS,
  aggregatePlatformAiSpend,
  auditDetailPresent,
  buildOpsCreatedAtFilter,
  isJobHeartbeatStale,
  isWorkerHeartbeatFresh,
  platformOpsAuditQuerySchema,
  platformOpsJobsQuerySchema,
  platformOpsWindowQuerySchema,
} from "../../../packages/core/platform-operations";

function staleHeartbeatClause(cutoff: Date) {
  return {
    OR: [
      { heartbeatAt: { lt: cutoff } },
      { heartbeatAt: null, startedAt: { lt: cutoff } },
    ],
  };
}

function toStatusCountRecord<T extends string>(
  keys: readonly T[],
  groups: ReadonlyArray<{
    status?: string;
    state?: string;
    _count: { _all: number };
  }>,
  keyField: "status" | "state",
): { total: number; counts: Record<T, number> } {
  const counts = Object.fromEntries(keys.map((k) => [k, 0])) as Record<
    T,
    number
  >;
  let total = 0;
  for (const row of groups) {
    const label = row[keyField];
    const count = row._count._all;
    total += count;
    if (label && label in counts) {
      counts[label as T] = count;
    }
  }
  return { total, counts };
}

@Injectable()
export class PlatformOperationsService {
  constructor(
    private db: Db,
    private cache: Cache,
  ) {}

  private async ensureOrganizationExists(organizationId: string | undefined) {
    if (!organizationId) return;
    const found = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException("Organization not found.");
  }

  private buildPaginatedResult<Row, Item extends { id: string }>(
    query: { take: number; startDate?: string; endDate?: string },
    totalCount: number,
    rows: readonly Row[],
    mapRow: (row: Row) => Item,
  ) {
    const hasMore = rows.length > query.take;
    const items = (hasMore ? rows.slice(0, query.take) : rows).map(mapRow);
    return {
      readOnly: true,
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

  async getHealth(rawQuery: Record<string, unknown>, viewerId?: string) {
    const query = parse(platformOpsWindowQuerySchema, rawQuery);
    const createdAt = buildOpsCreatedAtFilter(query);
    const windowWhere = createdAt ? { createdAt } : {};
    const nowMs = Date.now();
    const cutoff = new Date(nowMs - STALE_JOB_HEARTBEAT_MS);
    const showAge = queueAgeEnabled(
      process.env.PLATFORM_QUEUE_AGE_ENABLED,
      process.env.PLATFORM_QUEUE_AGE_PREVIEW_IDS,
      viewerId,
    );

    const infraChecks = await Promise.allSettled([
      this.db.$queryRaw`SELECT 1`,
      this.cache.client.ping(),
      this.cache.client.get("worker:heartbeat"),
      this.cache.client.get("render:heartbeat"),
      this.cache.client.get("media-generation:heartbeat"),
    ]);

    const workerHeartbeat = (index: number) => {
      const check = infraChecks[index];
      const raw =
        check.status === "fulfilled" && typeof check.value === "string"
          ? check.value
          : null;
      return isWorkerHeartbeatFresh(raw, nowMs, WORKER_HEARTBEAT_TTL_MS);
    };

    const providerHealth = new RedisProviderHealthStore(this.cache.client);
    const configuredProviders = await Promise.all(
      providersFromEnv().map(async (provider) => {
        const { name, model, qualityTier, capabilities, allowedPlans } =
          provider;
        const fields = {
          aiProviderRole: name,
          model,
          qualityTier: qualityTier ?? "standard",
          capabilities: capabilities ?? [],
          allowedPlans: allowedPlans ?? [],
          pricing: providerPricing(provider),
        };
        try {
          const health = await providerHealth.get(name);
          return { ...fields, state: "configured_not_live_verified", health };
        } catch {
          return { ...fields, state: "health_store_unavailable", health: null };
        }
      }),
    );

    const healthReads = [
      this.db.aIJob.groupBy({
        by: ["status"],
        _min: { createdAt: true },
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.aIJob.count({
        where: {
          ...windowWhere,
          status: "RUNNING",
          ...staleHeartbeatClause(cutoff),
        },
      }),
      this.db.renderJob.groupBy({
        by: ["status"],
        _min: { createdAt: true },
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.renderJob.count({
        where: {
          ...windowWhere,
          status: "RUNNING",
          ...staleHeartbeatClause(cutoff),
        },
      }),
      this.db.renderJob.aggregate({
        where: windowWhere,
        _sum: { outputBytes: true },
        _avg: { duration: true },
      }),
      this.db.mediaGeneration.groupBy({
        by: ["state"],
        _min: { createdAt: true },
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.mediaGeneration.count({
        where: {
          ...windowWhere,
          state: { in: ["SUBMITTING", "PENDING"] },
          ...staleHeartbeatClause(cutoff),
        },
      }),
      this.db.publicationSchedule.groupBy({
        by: ["status"],
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.publicationAttempt.groupBy({
        by: ["status"],
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.creditReservation.groupBy({
        by: ["state"],
        where: windowWhere,
        _count: { _all: true },
      }),
      this.db.creditReservation.aggregate({
        where: { state: { in: ["RESERVED", "REVIEW"] } },
        _sum: { credits: true },
      }),
      this.db.billingSubscription.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      this.db.billingEvent.groupBy({
        by: ["status"],
        where: createdAt ? { receivedAt: createdAt } : {},
        _count: { _all: true },
      }),
      this.db.auditLog.count({ where: windowWhere }),
      this.db.aIUsage.groupBy({
        by: [
          "provider",
          "model",
          "qualityTier",
          "success",
          "fallback",
          "unknownOutcome",
        ],
        where: windowWhere,
        _count: { _all: true, estimatedCostUsd: true },
        _sum: {
          inputTokens: true,
          outputTokens: true,
          estimatedCostUsd: true,
          latencyMs: true,
        },
      }),
    ] as const;
    const [
      aiGroups,
      stuckAi,
      renderGroups,
      stuckRenders,
      renderMetrics,
      mediaGroups,
      stuckMedia,
      scheduleGroups,
      attemptGroups,
      reservationGroups,
      openCreditAggregate,
      subscriptionGroups,
      billingEventGroups,
      auditEventsInWindow,
      aiUsageGroups,
    ] = await this.db.$transaction([...healthReads], {
      isolationLevel: "RepeatableRead",
    });

    const aiSummary = toStatusCountRecord(JOB_STATUSES, aiGroups, "status");
    const renderSummary = toStatusCountRecord(
      JOB_STATUSES,
      renderGroups,
      "status",
    );
    const mediaSummary = toStatusCountRecord(
      MEDIA_GENERATION_STATES,
      mediaGroups,
      "state",
    );
    const attemptSummary = toStatusCountRecord(
      PUBLICATION_ATTEMPT_STATUSES,
      attemptGroups,
      "status",
    );
    const reservationSummary = toStatusCountRecord(
      RESERVATION_STATES,
      reservationGroups,
      "state",
    );

    const scheduleCounts: Record<string, number> = {};
    let scheduleTotal = 0;
    for (const row of scheduleGroups) {
      scheduleCounts[row.status] = row._count._all;
      scheduleTotal += row._count._all;
    }

    const subscriptionCounts: Record<string, number> = {};
    let subscriptionTotal = 0;
    for (const row of subscriptionGroups) {
      subscriptionCounts[row.status] = row._count._all;
      subscriptionTotal += row._count._all;
    }

    const billingEventCounts: Record<string, number> = {};
    let billingEventTotal = 0;
    for (const row of billingEventGroups) {
      billingEventCounts[row.status] = row._count._all;
      billingEventTotal += row._count._all;
    }

    const aiSpend = aggregatePlatformAiSpend(
      aiUsageGroups.map((row) => ({
        aiProvider: row.provider,
        model: row.model,
        qualityTier: row.qualityTier,
        success: row.success,
        fallback: row.fallback,
        unknownOutcome: row.unknownOutcome,
        events: row._count._all,
        unpricedEvents: row._count._all - row._count.estimatedCostUsd,
        inputTokens: row._sum.inputTokens,
        outputTokens: row._sum.outputTokens,
        estimatedCostUsd: row._sum.estimatedCostUsd,
        totalLatencyMs: row._sum.latencyMs,
      })),
    );

    function queued(group?: {
      _count: { _all: number };
      _min: { createdAt: Date | null };
    }) {
      return {
        queued: group?._count._all ?? 0,
        oldestCreatedAt: group?._min.createdAt?.toISOString() ?? null,
      };
    }
    return {
      ...(showAge
        ? {
            queueAge: queueAgeReport.parse({
              ai: queued(aiGroups.find((r) => r.status === "QUEUED")),
              renders: queued(renderGroups.find((r) => r.status === "QUEUED")),
              media: queued(mediaGroups.find((r) => r.state === "QUEUED")),
            }),
          }
        : {}),
      generatedAt: new Date(nowMs).toISOString(),
      readOnly: true,
      liveProvidersVerified: false,
      staleJobCutoffSeconds: Math.round(STALE_JOB_HEARTBEAT_MS / 1000),
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      infrastructure: {
        databaseReady: infraChecks[0].status === "fulfilled",
        redisReady: infraChecks[1].status === "fulfilled",
        workers: {
          ai: workerHeartbeat(2),
          render: workerHeartbeat(3),
          media: workerHeartbeat(4),
        },
        configuredAiProviders: configuredProviders,
        billingIntegration: billingIntegrationStatusSchema.parse(
          billingIntegrationStatus(),
        ),
        textProviderAvailability: textProviderAvailability(),
        textRequestCaps: textRequestCapsSchema.parse(textRequestCaps()),
        renderFlags: renderFlags(process.env),
        textJobLimits: textJobLimits(process.env.AI_DAILY_JOB_LIMIT),
        textCreditPolicy: textCreditPolicySchema.parse({
          ...creditPolicy(),
          lowBalanceThreshold: creditsLowThreshold(),
        }),
        mediaPresets: mediaPresetAvailability(),
        youtubeDispatch: youtubeDispatchControls(process.env, new Date(nowMs)),
      },
      queues: {
        aiJobs: {
          total: aiSummary.total,
          stuckRunning: stuckAi,
          byStatus: aiSummary.counts,
        },
        renderJobs: {
          total: renderSummary.total,
          stuckRunning: stuckRenders,
          byStatus: renderSummary.counts,
          totalOutputBytes: renderMetrics._sum.outputBytes ?? 0,
          avgDurationSeconds:
            renderMetrics._avg.duration === null
              ? null
              : Math.round(renderMetrics._avg.duration * 100) / 100,
        },
        mediaGenerations: {
          total: mediaSummary.total,
          stuckActive: stuckMedia,
          byState: mediaSummary.counts,
        },
        publishing: {
          schedulesTotal: scheduleTotal,
          schedulesByStatus: scheduleCounts,
          attemptsTotal: attemptSummary.total,
          attemptsByStatus: attemptSummary.counts,
        },
        creditReservations: {
          total: reservationSummary.total,
          byState: reservationSummary.counts,
          openCreditsHeld: openCreditAggregate._sum.credits ?? 0,
        },
        billing: {
          subscriptionsTotal: subscriptionTotal,
          subscriptionsByStatus: subscriptionCounts,
          eventsTotal: billingEventTotal,
          eventsByStatus: billingEventCounts,
        },
        auditEventsInWindow,
      },
      aiSpend,
    };
  }

  async listJobs(rawQuery: Record<string, unknown>) {
    const query = parse(platformOpsJobsQuerySchema, rawQuery);
    await this.ensureOrganizationExists(query.organizationId);

    const createdAt = buildOpsCreatedAtFilter(query);
    const cutoff = new Date(Date.now() - STALE_JOB_HEARTBEAT_MS);

    const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];

    const aiRenderWhere = {
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { status: query.status as JobStatus } : {}),
      ...(query.onlyStuck
        ? {
            status: "RUNNING" as JobStatus,
            ...staleHeartbeatClause(cutoff),
          }
        : {}),
    };

    if (query.domain === "ai") {
      const where = aiRenderWhere;
      const cursorOwned =
        !query.cursor ||
        (await this.db.aIJob.findFirst({
          where: { ...where, id: query.cursor },
          select: { id: true },
        }));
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
                organizationId: true,
                task: true,
                status: true,
                attempts: true,
                error: true,
                heartbeatAt: true,
                dispatchedAt: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                organization: { select: { name: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      return {
        domain: query.domain,
        ...this.buildPaginatedResult(query, totalCount, rows, (row) => ({
          id: row.id,
          organizationId: row.organizationId,
          organizationName: row.organization.name,
          task: row.task,
          status: row.status,
          attempts: row.attempts,
          hasError: Boolean(row.error),
          stuck: isJobHeartbeatStale(
            {
              domain: "ai",
              status: row.status,
              heartbeatAt: row.heartbeatAt,
              startedAt: row.startedAt,
            },
            cutoff,
          ),
          heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
          dispatchedAt: row.dispatchedAt
            ? row.dispatchedAt.toISOString()
            : null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }

    if (query.domain === "renders") {
      const where = aiRenderWhere;
      const cursorOwned =
        !query.cursor ||
        (await this.db.renderJob.findFirst({
          where: { ...where, id: query.cursor },
          select: { id: true },
        }));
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
                organizationId: true,
                contentId: true,
                contentRevision: true,
                status: true,
                progress: true,
                stage: true,
                totalScenes: true,
                reusedScenes: true,
                outputBytes: true,
                duration: true,
                error: true,
                heartbeatAt: true,
                startedAt: true,
                completedAt: true,
                approvedAt: true,
                createdAt: true,
                organization: { select: { name: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      return {
        domain: query.domain,
        ...this.buildPaginatedResult(query, totalCount, rows, (row) => ({
          id: row.id,
          organizationId: row.organizationId,
          organizationName: row.organization.name,
          contentId: row.contentId,
          contentRevision: row.contentRevision,
          status: row.status,
          progress: row.progress,
          stage: row.stage,
          totalScenes: row.totalScenes,
          reusedScenes: row.reusedScenes,
          outputBytes: row.outputBytes,
          durationSeconds: row.duration,
          hasError: Boolean(row.error),
          stuck: isJobHeartbeatStale(
            {
              domain: "renders",
              status: row.status,
              heartbeatAt: row.heartbeatAt,
              startedAt: row.startedAt,
            },
            cutoff,
          ),
          heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }

    if (query.domain === "media") {
      const stuckWhere = query.onlyStuck
        ? {
            state: {
              in: (query.status
                ? [query.status]
                : (STUCK_STATUS_BY_DOMAIN.media ?? [
                    "SUBMITTING",
                    "PENDING",
                  ])) as MediaGenerationState[],
            },
            ...staleHeartbeatClause(cutoff),
          }
        : {};
      const where = {
        ...(query.organizationId
          ? { organizationId: query.organizationId }
          : {}),
        ...(createdAt ? { createdAt } : {}),
        ...(query.status && !query.onlyStuck
          ? { state: query.status as MediaGenerationState }
          : {}),
        ...stuckWhere,
      };
      const cursorOwned =
        !query.cursor ||
        (await this.db.mediaGeneration.findFirst({
          where: { ...where, id: query.cursor },
          select: { id: true },
        }));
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
                organizationId: true,
                state: true,
                quotedCredits: true,
                quotedCostUsd: true,
                actualCostUsd: true,
                attachedRevision: true,
                error: true,
                heartbeatAt: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                organization: { select: { name: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      return {
        domain: query.domain,
        ...this.buildPaginatedResult(query, totalCount, rows, (row) => ({
          id: row.id,
          organizationId: row.organizationId,
          organizationName: row.organization.name,
          state: row.state,
          quotedCredits: row.quotedCredits,
          quotedCostUsd: row.quotedCostUsd,
          actualCostUsd: row.actualCostUsd,
          attachedRevision: row.attachedRevision,
          hasError: Boolean(row.error),
          stuck: isJobHeartbeatStale(
            {
              domain: "media",
              status: row.state,
              heartbeatAt: row.heartbeatAt,
              startedAt: row.startedAt,
            },
            cutoff,
          ),
          heartbeatAt: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          completedAt: row.completedAt ? row.completedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    }

    if (query.domain === "publications") {
      const where = {
        ...(query.organizationId
          ? { organizationId: query.organizationId }
          : {}),
        ...(createdAt ? { createdAt } : {}),
        ...(query.status
          ? { status: query.status as PublicationAttemptStatus }
          : {}),
      };
      const cursorOwned =
        !query.cursor ||
        (await this.db.publicationAttempt.findFirst({
          where: { ...where, id: query.cursor },
          select: { id: true },
        }));
      const [totalCount, rows] = await Promise.all([
        this.db.publicationAttempt.count({ where }),
        cursorOwned
          ? this.db.publicationAttempt.findMany({
              where,
              orderBy,
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                id: true,
                organizationId: true,
                intentId: true,
                contentId: true,
                contentRevision: true,
                status: true,
                version: true,
                outcomeCode: true,
                mediaBytes: true,
                startedAt: true,
                completedAt: true,
                createdAt: true,
                organization: { select: { name: true } },
                intent: {
                  select: {
                    organizationId: true,
                    contentId: true,
                    contentRevision: true,
                    platform: true,
                  },
                },
              },
            })
          : Promise.resolve([]),
      ]);

      const pageRows = rows.slice(0, query.take);
      const ownedContentRows = pageRows.length
        ? await this.db.contentItem.findMany({
            where: {
              OR: pageRows.map((row) => ({
                id: row.contentId,
                organizationId: row.organizationId,
              })),
            },
            select: { id: true, organizationId: true },
          })
        : [];
      const ownedContentKeys = new Set(
        ownedContentRows.map((c) => `${c.organizationId}:${c.id}`),
      );

      return {
        domain: query.domain,
        ...this.buildPaginatedResult(query, totalCount, rows, (row) => {
          const contentOwned = ownedContentKeys.has(
            `${row.organizationId}:${row.contentId}`,
          );
          const intentOwned =
            row.intent.organizationId === row.organizationId &&
            row.intent.contentId === row.contentId &&
            row.intent.contentRevision === row.contentRevision;
          return {
            id: row.id,
            organizationId: row.organizationId,
            organizationName: row.organization.name,
            intentId: intentOwned ? row.intentId : null,
            contentId: contentOwned ? row.contentId : null,
            contentRevision: row.contentRevision,
            platform: intentOwned ? row.intent.platform : null,
            status: row.status,
            version: row.version,
            outcomeCode: sanitizeSafeCode(row.outcomeCode),
            mediaBytes: row.mediaBytes,
            startedAt: row.startedAt ? row.startedAt.toISOString() : null,
            completedAt: row.completedAt ? row.completedAt.toISOString() : null,
            createdAt: row.createdAt.toISOString(),
          };
        }),
      };
    }

    const where = {
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(query.status ? { state: query.status } : {}),
    };
    const cursorOwned =
      !query.cursor ||
      (await this.db.creditReservation.findFirst({
        where: { ...where, id: query.cursor },
        select: { id: true },
      }));
    const [totalCount, rows] = await Promise.all([
      this.db.creditReservation.count({ where }),
      cursorOwned
        ? this.db.creditReservation.findMany({
            where,
            orderBy,
            take: query.take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              organizationId: true,
              credits: true,
              consumed: true,
              state: true,
              createdAt: true,
              resolvedAt: true,
              organization: { select: { name: true } },
              reference: true,
              job: { select: { id: true, organizationId: true, status: true } },
              mediaGeneration: {
                select: { id: true, organizationId: true, state: true },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    return {
      domain: query.domain,
      ...this.buildPaginatedResult(query, totalCount, rows, (row) => {
        const ai =
          !row.mediaGeneration &&
          row.job?.organizationId === row.organizationId &&
          row.reference === "ai:" + row.job.id
            ? row.job
            : null;
        const media =
          !row.job &&
          row.mediaGeneration?.organizationId === row.organizationId &&
          row.reference === "media:" + row.mediaGeneration.id
            ? row.mediaGeneration
            : null;
        return {
          id: row.id,
          organizationId: row.organizationId,
          organizationName: row.organization.name,
          state: row.state,
          credits: row.credits,
          consumed: row.consumed,
          linkedKind: ai ? "ai" : media ? "media" : "unlinked",
          linkedId: ai?.id ?? media?.id ?? null,
          linkedStatus: ai?.status ?? media?.state ?? null,
          createdAt: row.createdAt.toISOString(),
          resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
        };
      }),
    };
  }

  async listAudit(rawQuery: Record<string, unknown>) {
    const query = parse(platformOpsAuditQuerySchema, rawQuery);
    await this.ensureOrganizationExists(query.organizationId);

    const createdAt = buildOpsCreatedAtFilter(query);

    const where = {
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      // Prisma translates startsWith to LIKE. Keep audit prefixes literal for
      // counts, cursor ownership and rows, including underscores in event names.
      ...(query.action
        ? { action: { startsWith: query.action.replace(/[\\%_]/g, "\\$&") } }
        : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const cursorOwned =
      !query.cursor ||
      (await this.db.auditLog.findFirst({
        where: { ...where, id: query.cursor },
        select: { id: true },
      }));
    const [totalCount, rows] = await Promise.all([
      this.db.auditLog.count({ where }),
      cursorOwned
        ? this.db.auditLog.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: query.take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              organizationId: true,
              actorId: true,
              action: true,
              entityId: true,
              detail: true,
              createdAt: true,
              organization: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    ]);

    return this.buildPaginatedResult(query, totalCount, rows, (row) => ({
      id: row.id,
      organizationId: row.organizationId,
      organizationName: row.organization.name,
      actorId: row.actorId,
      action: row.action,
      entityId: row.entityId,
      hasDetail: auditDetailPresent(row.detail),
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

@Controller("platform/operations")
@UseGuards(PlatformGuard)
export class PlatformOperationsController {
  constructor(private service: PlatformOperationsService) {}

  @Get("health")
  health(@Query() query: Record<string, unknown>, @Req() req: AuthedRequest) {
    return this.service.getHealth(query, req.userId);
  }

  @Get("jobs")
  jobs(@Query() query: Record<string, unknown>) {
    return this.service.listJobs(query);
  }

  @Get("audit")
  audit(@Query() query: Record<string, unknown>) {
    return this.service.listAudit(query);
  }
}
