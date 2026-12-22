import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Response } from "express";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import {
  AI_COST_BASELINE_ROLES,
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
  extractMediaKind,
  extractMediaProviderAndModel,
  extractTargetContentId,
  resolveUsdToInrBenchmark,
  serializeAiCostBaselineCsv,
  usdToInr,
  type AiCostBaselineCoverage,
  type AiCostBaselineExportQuery,
  type AiCostBaselineFullSummaryOverrides,
  type AiCostBaselineQuery,
  type AiCostModelBreakdownItem,
} from "../../../packages/core/ai-cost-baseline";
import {
  buildCreatedAtFilter,
  classifyAiCostStatus,
  roundUsd,
} from "../../../packages/core/analytics";

export interface AiCostScanLimits {
  usageLimit?: number;
  mediaLimit?: number;
  renderLimit?: number;
  reservationLimit?: number;
}

const DEFAULT_USAGE_SCAN_LIMIT = 2000;
const DEFAULT_MEDIA_SCAN_LIMIT = 2000;
const DEFAULT_RENDER_SCAN_LIMIT = 1000;
const DEFAULT_RESERVATION_SCAN_LIMIT = 2000;

@Injectable()
export class AiCostBaselineService {
  constructor(private db: Db) {}

  private buildSqlWindowPredicate(
    alias: string,
    window: { startDate?: string; endDate?: string },
  ): Prisma.Sql {
    const startClause = window.startDate
      ? Prisma.sql` AND ${Prisma.raw(alias)}."createdAt" >= (${new Date(window.startDate).toISOString()}::timestamptz AT TIME ZONE 'UTC')`
      : Prisma.empty;
    const endClause = window.endDate
      ? Prisma.sql` AND ${Prisma.raw(alias)}."createdAt" <= (${new Date(window.endDate).toISOString()}::timestamptz AT TIME ZONE 'UTC')`
      : Prisma.empty;
    return Prisma.sql`${startClause}${endClause}`;
  }

  private async computeFullWindowSummaryOverrides(
    tx: Prisma.TransactionClient,
    organizationId: string,
    window: { startDate?: string; endDate?: string },
    inrRate: number,
  ): Promise<AiCostBaselineFullSummaryOverrides> {
    const uWin = this.buildSqlWindowPredicate("u", window);
    const mWin = this.buildSqlWindowPredicate("m", window);
    const rWin = this.buildSqlWindowPredicate("r", window);
    const crWin = this.buildSqlWindowPredicate("cr", window);

    const [
      textAggRows,
      textByModelRows,
      mediaAggRows,
      mediaByKindRows,
      renderAggRows,
      creditAggRows,
    ] = await Promise.all([
      tx.$queryRaw<
        Array<{
          totalAttempts: number;
          failedAttempts: number;
          unknownOutcomeCount: number;
          parentJobFailedAttempts: number;
          inputTokens: number;
          outputTokens: number;
          tokensReported: number;
          pricedCount: number;
          estUsd: number;
          failedPriced: number;
          failedEstUsd: number;
          parentFailedPriced: number;
          parentFailedEstUsd: number;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::int AS "totalAttempts",
          COUNT(*) FILTER (WHERE NOT u.success)::int AS "failedAttempts",
          COUNT(*) FILTER (WHERE u."unknownOutcome")::int AS "unknownOutcomeCount",
          COUNT(*) FILTER (WHERE u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED')::int AS "parentJobFailedAttempts",
          COALESCE(SUM(COALESCE(u."inputTokens", 0)), 0)::double precision AS "inputTokens",
          COALESCE(SUM(COALESCE(u."outputTokens", 0)), 0)::double precision AS "outputTokens",
          COUNT(*) FILTER (WHERE u."inputTokens" IS NOT NULL OR u."outputTokens" IS NOT NULL)::int AS "tokensReported",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL)::int AS "pricedCount",
          COALESCE(SUM(u."estimatedCostUsd"), 0)::double precision AS "estUsd",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL AND (NOT u.success OR u."unknownOutcome"))::int AS "failedPriced",
          COALESCE(SUM(u."estimatedCostUsd") FILTER (WHERE NOT u.success OR u."unknownOutcome"), 0)::double precision AS "failedEstUsd",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL AND u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED')::int AS "parentFailedPriced",
          COALESCE(SUM(u."estimatedCostUsd") FILTER (WHERE u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED'), 0)::double precision AS "parentFailedEstUsd"
        FROM "AIUsage" u
        INNER JOIN "AIJob" j
          ON j.id = u."jobId"
         AND j."organizationId" = ${organizationId}
        WHERE u."organizationId" = ${organizationId}
        ${uWin}
      `),
      tx.$queryRaw<
        Array<{
          task: string;
          provider: string;
          model: string;
          qualityTier: string;
          attempts: number;
          failedAttempts: number;
          unknownOutcomeCount: number;
          parentJobFailedAttempts: number;
          pricedEvents: number;
          knownUsd: number;
          failedPricedEvents: number;
          failedKnownUsd: number;
          parentFailedPricedEvents: number;
          parentFailedKnownUsd: number;
          totalLatency: number;
        }>
      >(Prisma.sql`
        SELECT
          j.task AS "task",
          u.provider AS "provider",
          u.model AS "model",
          u."qualityTier" AS "qualityTier",
          COUNT(*)::int AS "attempts",
          COUNT(*) FILTER (WHERE NOT u.success)::int AS "failedAttempts",
          COUNT(*) FILTER (WHERE u."unknownOutcome")::int AS "unknownOutcomeCount",
          COUNT(*) FILTER (WHERE u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED')::int AS "parentJobFailedAttempts",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL)::int AS "pricedEvents",
          COALESCE(SUM(u."estimatedCostUsd"), 0)::double precision AS "knownUsd",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL AND (NOT u.success OR u."unknownOutcome"))::int AS "failedPricedEvents",
          COALESCE(SUM(u."estimatedCostUsd") FILTER (WHERE NOT u.success OR u."unknownOutcome"), 0)::double precision AS "failedKnownUsd",
          COUNT(*) FILTER (WHERE u."estimatedCostUsd" IS NOT NULL AND u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED')::int AS "parentFailedPricedEvents",
          COALESCE(SUM(u."estimatedCostUsd") FILTER (WHERE u.success AND NOT u."unknownOutcome" AND j.status::text = 'FAILED'), 0)::double precision AS "parentFailedKnownUsd",
          COALESCE(SUM(u."latencyMs"), 0)::double precision AS "totalLatency"
        FROM "AIUsage" u
        INNER JOIN "AIJob" j
          ON j.id = u."jobId"
         AND j."organizationId" = ${organizationId}
        WHERE u."organizationId" = ${organizationId}
        ${uWin}
        GROUP BY j.task, u.provider, u.model, u."qualityTier"
      `),
      tx.$queryRaw<
        Array<{
          totalJobs: number;
          succeededJobs: number;
          failedAndUnknownJobs: number;
          canceledJobs: number;
          quotedCostUsd: number;
          pricedActual: number;
          actualCostUsd: number;
          failedQuotedUsd: number;
          failedActualPriced: number;
          failedActualUsd: number;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::int AS "totalJobs",
          COUNT(*) FILTER (WHERE m.state::text = 'SUCCEEDED')::int AS "succeededJobs",
          COUNT(*) FILTER (WHERE m.state::text IN ('FAILED', 'UNKNOWN'))::int AS "failedAndUnknownJobs",
          COUNT(*) FILTER (WHERE m.state::text = 'CANCELED')::int AS "canceledJobs",
          COALESCE(SUM(m."quotedCostUsd"), 0)::double precision AS "quotedCostUsd",
          COUNT(*) FILTER (WHERE m."actualCostUsd" IS NOT NULL)::int AS "pricedActual",
          COALESCE(SUM(m."actualCostUsd"), 0)::double precision AS "actualCostUsd",
          COALESCE(SUM(m."quotedCostUsd") FILTER (WHERE m.state::text IN ('FAILED', 'UNKNOWN')), 0)::double precision AS "failedQuotedUsd",
          COUNT(*) FILTER (WHERE m."actualCostUsd" IS NOT NULL AND m.state::text IN ('FAILED', 'UNKNOWN'))::int AS "failedActualPriced",
          COALESCE(SUM(m."actualCostUsd") FILTER (WHERE m.state::text IN ('FAILED', 'UNKNOWN')), 0)::double precision AS "failedActualUsd"
        FROM "MediaGeneration" m
        WHERE m."organizationId" = ${organizationId}
        ${mWin}
      `),
      tx.$queryRaw<
        Array<{
          kind: string;
          provider: string;
          model: string;
          attributed: boolean;
          attempts: number;
          failedAttempts: number;
          unknownOutcomeCount: number;
          pricedEvents: number;
          knownUsd: number;
          failedPricedEvents: number;
          failedKnownUsd: number;
        }>
      >(Prisma.sql`
        SELECT
          COALESCE(NULLIF(m.request->>'kind', ''), 'unknown') AS "kind",
          COALESCE(NULLIF(BTRIM(m.configuration->>'provider'), ''), 'UNATTRIBUTED_KIND_GROUP') AS "provider",
          COALESCE(NULLIF(BTRIM(m.configuration->>'model'), ''), 'kind:' || COALESCE(NULLIF(m.request->>'kind', ''), 'unknown') || ' (model metadata not recorded)') AS "model",
          (NULLIF(BTRIM(m.configuration->>'provider'), '') IS NOT NULL AND NULLIF(BTRIM(m.configuration->>'model'), '') IS NOT NULL) AS "attributed",
          COUNT(*)::int AS "attempts",
          COUNT(*) FILTER (WHERE m.state::text = 'FAILED')::int AS "failedAttempts",
          COUNT(*) FILTER (WHERE m.state::text = 'UNKNOWN')::int AS "unknownOutcomeCount",
          COUNT(*) FILTER (WHERE m."actualCostUsd" IS NOT NULL)::int AS "pricedEvents",
          COALESCE(SUM(m."actualCostUsd"), 0)::double precision AS "knownUsd",
          COUNT(*) FILTER (WHERE m."actualCostUsd" IS NOT NULL AND m.state::text IN ('FAILED', 'UNKNOWN'))::int AS "failedPricedEvents",
          COALESCE(SUM(m."actualCostUsd") FILTER (WHERE m.state::text IN ('FAILED', 'UNKNOWN')), 0)::double precision AS "failedKnownUsd"
        FROM "MediaGeneration" m
        WHERE m."organizationId" = ${organizationId}
        ${mWin}
        GROUP BY 1, 2, 3, 4
      `),
      tx.$queryRaw<
        Array<{
          succeededRenders: number;
          avgDurationSec: number | null;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*) FILTER (WHERE r.status::text = 'SUCCEEDED')::int AS "succeededRenders",
          AVG(r.duration) FILTER (WHERE r.status::text = 'SUCCEEDED' AND r.duration IS NOT NULL AND r.duration > 0)::double precision AS "avgDurationSec"
        FROM "RenderJob" r
        INNER JOIN "ContentItem" c
          ON c.id = r."contentId"
         AND c."organizationId" = ${organizationId}
        WHERE r."organizationId" = ${organizationId}
        ${rWin}
      `),
      tx.$queryRaw<
        Array<{
          totalReservations: number;
          reservedCredits: number;
          settledConsumedCredits: number;
          reviewHeldCount: number;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::int AS "totalReservations",
          COALESCE(SUM(cr.credits), 0)::int AS "reservedCredits",
          COALESCE(SUM(cr.consumed), 0)::int AS "settledConsumedCredits",
          COUNT(*) FILTER (WHERE cr.state = 'REVIEW')::int AS "reviewHeldCount"
        FROM "CreditReservation" cr
        WHERE cr."organizationId" = ${organizationId}
        ${crWin}
      `),
    ]);

    const t = textAggRows[0]!;
    const tMeta = classifyAiCostStatus(t.totalAttempts, t.pricedCount);
    const estUsd =
      tMeta.costStatus === "UNKNOWN"
        ? null
        : tMeta.costStatus === "NONE"
          ? 0
          : roundUsd(Number(t.estUsd));
    const tKnownUsd = t.pricedCount > 0 ? roundUsd(Number(t.estUsd)) : null;

    const m = mediaAggRows[0]!;
    const mMeta = classifyAiCostStatus(m.totalJobs, m.pricedActual);
    const actUsd =
      mMeta.costStatus === "UNKNOWN"
        ? null
        : mMeta.costStatus === "NONE"
          ? 0
          : roundUsd(Number(m.actualCostUsd));
    const mKnownUsd =
      m.pricedActual > 0 ? roundUsd(Number(m.actualCostUsd)) : null;

    const byModel: AiCostModelBreakdownItem[] = [
      ...textByModelRows.map((row) => {
        const meta = classifyAiCostStatus(row.attempts, row.pricedEvents);
        const kUsd =
          row.pricedEvents > 0 ? roundUsd(Number(row.knownUsd)) : null;
        return {
          category: "TEXT_AI_ESTIMATE" as const,
          taskOrKind: row.task,
          provider: row.provider,
          model: row.model,
          providerAttribution: "VERIFIED_TELEMETRY" as const,
          qualityTier: row.qualityTier,
          attempts: row.attempts,
          failedAttempts: row.failedAttempts,
          unknownOutcomeCount: row.unknownOutcomeCount,
          parentJobFailedAttempts: row.parentJobFailedAttempts,
          costStatus: meta.costStatus,
          estimateCoveragePercent: meta.estimateCoveragePercent,
          knownUsd: kUsd,
          knownInrBenchmark: usdToInr(kUsd, inrRate),
          failedKnownUsd:
            row.failedPricedEvents > 0
              ? roundUsd(Number(row.failedKnownUsd))
              : null,
          parentJobFailedKnownUsd:
            row.parentFailedPricedEvents > 0
              ? roundUsd(Number(row.parentFailedKnownUsd))
              : null,
          avgLatencyMs:
            row.attempts > 0
              ? Math.round(Number(row.totalLatency) / row.attempts)
              : null,
        };
      }),
      ...mediaByKindRows.map((row) => {
        const meta = classifyAiCostStatus(row.attempts, row.pricedEvents);
        const kUsd =
          row.pricedEvents > 0 ? roundUsd(Number(row.knownUsd)) : null;
        return {
          category: "MEDIA_GENERATION_ACTUAL" as const,
          taskOrKind: `media:${row.kind}`,
          provider: row.provider,
          model: row.model,
          providerAttribution: row.attributed
            ? ("VERIFIED_TELEMETRY" as const)
            : ("KIND_GROUP_UNATTRIBUTED" as const),
          qualityTier: "actual",
          attempts: row.attempts,
          failedAttempts: row.failedAttempts,
          unknownOutcomeCount: row.unknownOutcomeCount,
          parentJobFailedAttempts: 0,
          costStatus: meta.costStatus,
          estimateCoveragePercent: meta.estimateCoveragePercent,
          knownUsd: kUsd,
          knownInrBenchmark: usdToInr(kUsd, inrRate),
          failedKnownUsd:
            row.failedPricedEvents > 0
              ? roundUsd(Number(row.failedKnownUsd))
              : null,
          parentJobFailedKnownUsd: null,
          avgLatencyMs: null,
        };
      }),
    ].sort((a, b) => b.attempts - a.attempts || a.model.localeCompare(b.model));

    const r = renderAggRows[0]!;
    const cr = creditAggRows[0]!;

    return {
      textAi: {
        totalAttempts: t.totalAttempts,
        failedAttempts: t.failedAttempts,
        unknownOutcomeCount: t.unknownOutcomeCount,
        parentJobFailedAttempts: t.parentJobFailedAttempts,
        inputTokens: Number(t.inputTokens),
        outputTokens: Number(t.outputTokens),
        tokensUnreportedEvents: Math.max(0, t.totalAttempts - t.tokensReported),
        costStatus: tMeta.costStatus,
        estimateCoveragePercent: tMeta.estimateCoveragePercent,
        estimatedCostUsd: estUsd,
        knownEstimatedCostUsd: tKnownUsd,
        estimatedCostInrBenchmark: usdToInr(estUsd, inrRate),
        failedAndUnknownEstimatedCostUsd:
          t.failedPriced > 0 ? roundUsd(Number(t.failedEstUsd)) : null,
        parentJobFailedEstimatedCostUsd:
          t.parentFailedPriced > 0
            ? roundUsd(Number(t.parentFailedEstUsd))
            : null,
      },
      mediaGeneration: {
        totalJobs: m.totalJobs,
        succeededJobs: m.succeededJobs,
        failedAndUnknownJobs: m.failedAndUnknownJobs,
        canceledJobs: m.canceledJobs,
        quotedCostUsd: roundUsd(Number(m.quotedCostUsd)),
        quotedCostInrBenchmark:
          usdToInr(roundUsd(Number(m.quotedCostUsd)), inrRate) ?? 0,
        actualCostStatus: mMeta.costStatus,
        actualCoveragePercent: mMeta.estimateCoveragePercent,
        actualCostUsd: actUsd,
        knownActualCostUsd: mKnownUsd,
        actualCostInrBenchmark: usdToInr(actUsd, inrRate),
        failedAndUnknownQuotedUsd: roundUsd(Number(m.failedQuotedUsd)),
        failedAndUnknownActualUsd:
          m.failedActualPriced > 0 ? roundUsd(Number(m.failedActualUsd)) : null,
      },
      credits: {
        totalReservations: cr.totalReservations,
        reservedCredits: cr.reservedCredits,
        settledConsumedCredits: cr.settledConsumedCredits,
        reviewHeldCount: cr.reviewHeldCount,
      },
      byModel,
      succeededVideoRendersTotal: r.succeededRenders,
      avgVideoDurationSecTotal:
        r.avgDurationSec !== null && Number.isFinite(Number(r.avgDurationSec))
          ? Math.round(Number(r.avgDurationSec) * 10) / 10
          : null,
    };
  }

  private async fetchTenantCostRecords(
    organizationId: string,
    window: { startDate?: string; endDate?: string },
    scanLimits?: AiCostScanLimits,
  ) {
    // The bounded scan, exact totals and content labels must agree even if
    // workers finish jobs during a report. Serialization and audit writes run later.
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return this.readCostSnapshot(tx, organizationId, window, scanLimits);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30000,
      },
    );
  }

  private async readCostSnapshot(
    tx: Prisma.TransactionClient,
    organizationId: string,
    window: { startDate?: string; endDate?: string },
    scanLimits?: AiCostScanLimits,
  ) {
    const createdAt = buildCreatedAtFilter(window);
    const createdFilter = createdAt ? { createdAt } : {};
    const usageLimit = Math.max(
      1,
      scanLimits?.usageLimit ?? DEFAULT_USAGE_SCAN_LIMIT,
    );
    const mediaLimit = Math.max(
      1,
      scanLimits?.mediaLimit ?? DEFAULT_MEDIA_SCAN_LIMIT,
    );
    const renderLimit = Math.max(
      1,
      scanLimits?.renderLimit ?? DEFAULT_RENDER_SCAN_LIMIT,
    );
    const reservationLimit = Math.max(
      1,
      scanLimits?.reservationLimit ?? DEFAULT_RESERVATION_SCAN_LIMIT,
    );

    const [
      org,
      aiUsageRows,
      totalUsages,
      mediaRows,
      totalMedia,
      renderRows,
      totalRenders,
      reservationRows,
      totalReservations,
    ] = await Promise.all([
      tx.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true },
      }),
      tx.aIUsage.findMany({
        where: { organizationId, job: { organizationId }, ...createdFilter },
        select: {
          id: true,
          jobId: true,
          provider: true,
          model: true,
          qualityTier: true,
          inputTokens: true,
          outputTokens: true,
          estimatedCostUsd: true,
          latencyMs: true,
          success: true,
          fallback: true,
          unknownOutcome: true,
          createdAt: true,
          job: { select: { organizationId: true, task: true, status: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: usageLimit + 1,
      }),
      tx.aIUsage.count({
        where: { organizationId, job: { organizationId }, ...createdFilter },
      }),
      tx.mediaGeneration.findMany({
        where: { organizationId, ...createdFilter },
        select: {
          id: true,
          state: true,
          request: true,
          configuration: true,
          assetId: true,
          asset: { select: { organizationId: true } },
          quotedCostUsd: true,
          quotedCredits: true,
          actualCostUsd: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: mediaLimit + 1,
      }),
      tx.mediaGeneration.count({
        where: { organizationId, ...createdFilter },
      }),
      tx.renderJob.findMany({
        where: {
          organizationId,
          content: { organizationId },
          ...createdFilter,
        },
        select: {
          id: true,
          contentId: true,
          status: true,
          duration: true,
          totalScenes: true,
          options: true,
          createdAt: true,
          completedAt: true,
          content: {
            select: {
              organizationId: true,
              title: true,
              platform: true,
              format: true,
            },
          },
          inputs: {
            where: { asset: { organizationId } },
            select: { assetId: true },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: renderLimit + 1,
      }),
      tx.renderJob.count({
        where: {
          organizationId,
          content: { organizationId },
          ...createdFilter,
        },
      }),
      tx.creditReservation.findMany({
        where: { organizationId, ...createdFilter },
        select: {
          id: true,
          credits: true,
          consumed: true,
          state: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: reservationLimit + 1,
      }),
      tx.creditReservation.count({
        where: { organizationId, ...createdFilter },
      }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const boundedUsages = aiUsageRows
      .filter((u) => u.job.organizationId === organizationId)
      .slice(0, usageLimit);
    const boundedMedia = mediaRows.slice(0, mediaLimit);
    const boundedRenders = renderRows
      .filter((r) => r.content.organizationId === organizationId)
      .slice(0, renderLimit);
    const boundedReservations = reservationRows.slice(0, reservationLimit);

    const usagesComplete = aiUsageRows.length <= usageLimit;
    const mediaComplete = mediaRows.length <= mediaLimit;
    const rendersComplete = renderRows.length <= renderLimit;
    const reservationsComplete = reservationRows.length <= reservationLimit;
    const complete =
      usagesComplete &&
      mediaComplete &&
      rendersComplete &&
      reservationsComplete;

    const fx = resolveUsdToInrBenchmark(process.env.AI_COST_INR_PER_USD);
    const fullSummaryOverrides = complete
      ? undefined
      : await this.computeFullWindowSummaryOverrides(
          tx,
          organizationId,
          window,
          fx.rate,
        );

    const parts: string[] = [];
    if (!usagesComplete) {
      parts.push(`text AI (${boundedUsages.length}/${totalUsages})`);
    }
    if (!mediaComplete) {
      parts.push(`media jobs (${boundedMedia.length}/${totalMedia})`);
    }
    if (!rendersComplete) {
      parts.push(`renders (${boundedRenders.length}/${totalRenders})`);
    }
    if (!reservationsComplete) {
      parts.push(
        `credit reservations (${boundedReservations.length}/${totalReservations})`,
      );
    }

    const coverage: AiCostBaselineCoverage = {
      complete,
      usagesComplete,
      mediaComplete,
      rendersComplete,
      reservationsComplete,
      evaluatedUsages: boundedUsages.length,
      totalUsages,
      evaluatedMedia: boundedMedia.length,
      totalMedia,
      evaluatedRenders: boundedRenders.length,
      totalRenders,
      evaluatedReservations: boundedReservations.length,
      totalReservations,
      summaryExactAcrossWindow: true,
      disclosure:
        parts.length > 0
          ? `Partial attribution notice: per-production scan reached limit on ${parts.join(", ")}. Summary totals and model routes aggregate the full window in SQL, while optimization target verification requires complete production attribution.`
          : null,
    };

    const mediaGenerations = boundedMedia.map((m) => {
      const meta = extractMediaProviderAndModel(m.configuration);
      return {
        id: m.id,
        state: m.state,
        kind: extractMediaKind(m.request),
        provider: meta.provider,
        model: meta.model,
        targetContentId: extractTargetContentId(m.request),
        assetId: m.asset?.organizationId === organizationId ? m.assetId : null,
        quotedCostUsd: m.quotedCostUsd,
        quotedCredits: m.quotedCredits,
        actualCostUsd: m.actualCostUsd,
        createdAt: m.createdAt,
      };
    });

    const renderedIds = new Set(boundedRenders.map((r) => r.contentId));
    const orphanTargetIds = [
      ...new Set(
        mediaGenerations
          .map((m) => m.targetContentId)
          .filter((id): id is string => Boolean(id && !renderedIds.has(id))),
      ),
    ];

    const targetedContents: Array<{
      id: string;
      title: string;
      platform: string;
      format: string;
    }> = [];
    for (let i = 0; i < orphanTargetIds.length; i += 500) {
      const chunk = orphanTargetIds.slice(i, i + 500);
      const rows = await tx.contentItem.findMany({
        where: { organizationId, id: { in: chunk } },
        select: { id: true, title: true, platform: true, format: true },
      });
      targetedContents.push(...rows);
    }

    return {
      org,
      coverage,
      fullSummaryOverrides,
      aiUsages: boundedUsages.map((u) => ({
        id: u.id,
        jobId: u.jobId,
        task: u.job.task,
        jobStatus: u.job.status,
        provider: u.provider,
        model: u.model,
        qualityTier: u.qualityTier,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        estimatedCostUsd: u.estimatedCostUsd,
        latencyMs: u.latencyMs,
        success: u.success,
        fallback: u.fallback,
        unknownOutcome: u.unknownOutcome,
        createdAt: u.createdAt,
      })),
      mediaGenerations,
      targetedContents,
      renders: boundedRenders.map((r) => {
        const opts =
          r.options &&
          typeof r.options === "object" &&
          !Array.isArray(r.options)
            ? (r.options as Record<string, unknown>)
            : {};
        return {
          id: r.id,
          contentId: r.contentId,
          contentTitle: r.content.title,
          platform: r.content.platform,
          format: r.content.format,
          status: r.status,
          durationSec: r.duration,
          totalScenes: r.totalScenes,
          inputAssetIds: r.inputs.map((i) => i.assetId),
          hasExtraMargins: Boolean(opts.insetText || opts.extraMargins),
          createdAt: r.createdAt,
          completedAt: r.completedAt,
        };
      }),
      creditReservations: boundedReservations,
    };
  }

  async getOverview(
    organizationId: string,
    rawQuery: unknown,
    scanLimits?: AiCostScanLimits,
  ) {
    const query: AiCostBaselineQuery = parse(
      aiCostBaselineQuerySchema,
      rawQuery,
    );
    const data = await this.fetchTenantCostRecords(
      organizationId,
      query,
      scanLimits,
    );
    return buildAiCostBaselineReport({
      organizationId: data.org.id,
      organizationName: data.org.name,
      aiUsages: data.aiUsages,
      mediaGenerations: data.mediaGenerations,
      renders: data.renders,
      targetedContents: data.targetedContents,
      creditReservations: data.creditReservations,
      query,
      inrPerUsdRaw: process.env.AI_COST_INR_PER_USD,
      coverage: data.coverage,
      fullSummaryOverrides: data.fullSummaryOverrides,
    });
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
    scanLimits?: AiCostScanLimits,
  ) {
    const query: AiCostBaselineExportQuery = parse(
      aiCostBaselineExportQuerySchema,
      rawQuery,
    );
    const data = await this.fetchTenantCostRecords(
      organizationId,
      query,
      scanLimits,
    );
    const report = buildAiCostBaselineReport({
      organizationId: data.org.id,
      organizationName: data.org.name,
      aiUsages: data.aiUsages,
      mediaGenerations: data.mediaGenerations,
      renders: data.renders,
      targetedContents: data.targetedContents,
      creditReservations: data.creditReservations,
      query: {
        startDate: query.startDate,
        endDate: query.endDate,
        tier: query.tier,
        skip: query.skip,
        take: query.take,
      },
      inrPerUsdRaw: process.env.AI_COST_INR_PER_USD,
      coverage: data.coverage,
      fullSummaryOverrides: data.fullSummaryOverrides,
    });

    const filename = `ai-cost-baseline-${report.generatedAt.slice(0, 10)}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeAiCostBaselineCsv(report)
        : JSON.stringify(report, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "ai_cost_baseline.exported",
        detail: {
          format: query.format,
          itemCount: report.items.length,
          modelCount: report.byModel.length,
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
}

@Controller("workspaces/:organizationId/ai-cost-baseline")
@UseGuards(TenantGuard)
@Roles(...AI_COST_BASELINE_ROLES)
export class AiCostBaselineController {
  constructor(private service: AiCostBaselineService) {}

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Get("export")
  async exportCsvOrJson(
    @Req() req: AuthedRequest,
    @Query() query: unknown,
    @Res() res: Response,
  ) {
    const result = await this.service.exportReport(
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
}
