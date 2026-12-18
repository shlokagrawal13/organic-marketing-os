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
import { Response } from "express";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import {
  AI_COST_BASELINE_ROLES,
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
  extractMediaKind,
  extractTargetContentId,
  serializeAiCostBaselineCsv,
  type AiCostBaselineExportQuery,
  type AiCostBaselineQuery,
} from "../../../packages/core/ai-cost-baseline";
import { buildCreatedAtFilter } from "../../../packages/core/analytics";

@Injectable()
export class AiCostBaselineService {
  constructor(private db: Db) {}

  private async fetchTenantCostRecords(
    organizationId: string,
    window: { startDate?: string; endDate?: string },
  ) {
    const createdAt = buildCreatedAtFilter(window);
    const createdFilter = createdAt ? { createdAt } : {};

    const [org, aiUsageRows, mediaRows, renderRows, reservationRows] =
      await Promise.all([
        this.db.organization.findUnique({
          where: { id: organizationId },
          select: { id: true, name: true },
        }),
        this.db.aIUsage.findMany({
          where: { organizationId, ...createdFilter },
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
            job: { select: { task: true, status: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 2000,
        }),
        this.db.mediaGeneration.findMany({
          where: { organizationId, ...createdFilter },
          select: {
            id: true,
            state: true,
            request: true,
            assetId: true,
            quotedCostUsd: true,
            quotedCredits: true,
            actualCostUsd: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 2000,
        }),
        this.db.renderJob.findMany({
          where: { organizationId, ...createdFilter },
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
              select: { title: true, platform: true, format: true },
            },
            inputs: { select: { assetId: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 1000,
        }),
        this.db.creditReservation.findMany({
          where: { organizationId, ...createdFilter },
          select: {
            id: true,
            credits: true,
            consumed: true,
            state: true,
          },
          take: 2000,
        }),
      ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const mediaGenerations = mediaRows.map((m) => ({
      id: m.id,
      state: m.state,
      kind: extractMediaKind(m.request),
      targetContentId: extractTargetContentId(m.request),
      assetId: m.assetId,
      quotedCostUsd: m.quotedCostUsd,
      quotedCredits: m.quotedCredits,
      actualCostUsd: m.actualCostUsd,
      createdAt: m.createdAt,
    }));

    const renderedIds = new Set(renderRows.map((r) => r.contentId));
    const orphanTargetIds = [
      ...new Set(
        mediaGenerations
          .map((m) => m.targetContentId)
          .filter((id): id is string => Boolean(id && !renderedIds.has(id))),
      ),
    ].slice(0, 500);

    const targetedContents =
      orphanTargetIds.length > 0
        ? await this.db.contentItem.findMany({
            where: { organizationId, id: { in: orphanTargetIds } },
            select: { id: true, title: true, platform: true, format: true },
          })
        : [];

    return {
      org,
      aiUsages: aiUsageRows.map((u) => ({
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
      renders: renderRows.map((r) => {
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
      creditReservations: reservationRows,
    };
  }

  async getOverview(organizationId: string, rawQuery: unknown) {
    const query: AiCostBaselineQuery = parse(
      aiCostBaselineQuerySchema,
      rawQuery,
    );
    const data = await this.fetchTenantCostRecords(organizationId, query);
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
    });
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
  ) {
    const query: AiCostBaselineExportQuery = parse(
      aiCostBaselineExportQuerySchema,
      rawQuery,
    );
    const data = await this.fetchTenantCostRecords(organizationId, query);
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
