import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import {
  LOCALIZATION_ROLES,
  LOCALE_PROFILES,
  buildLocalizationAuditReport,
  evaluateTextLocalization,
  inferDefaultTargetLocale,
  localizationAuditQuerySchema,
  localizationCheckInputSchema,
  localizationExportQuerySchema,
  serializeLocalizationAuditCsv,
  type LocalizationCoverage,
} from "../../../packages/core/localization";

export interface LocalizationScanLimits {
  contentLimit?: number;
  researchLimit?: number;
}

const DEFAULT_CONTENT_SCAN_LIMIT = 1000;
const DEFAULT_RESEARCH_SCAN_LIMIT = 100;
const OPAQUE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function extractOpaqueRequestId(req: AuthedRequest): string | null {
  const raw = req.headers?.["x-localization-request-id"];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return OPAQUE_REQUEST_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function setLocalizationScopeHeaders(
  res: Response,
  req: AuthedRequest,
  scope: {
    organizationId: string;
    targetLocale: string;
    settingsRevision: number;
  },
) {
  res.setHeader("X-Localization-Organization-Id", scope.organizationId);
  res.setHeader("X-Localization-Target-Locale", scope.targetLocale);
  res.setHeader(
    "X-Localization-Settings-Revision",
    String(scope.settingsRevision),
  );
  res.setHeader("X-Localization-Actor-Id", req.userId);
  res.setHeader("X-Localization-Role", req.role);
  const opaqueRequestId = extractOpaqueRequestId(req);
  if (opaqueRequestId) {
    res.setHeader("X-Localization-Request-Id", opaqueRequestId);
  }
}

@Injectable()
export class LocalizationService {
  constructor(private db: Db) {}

  private async fetchTenantContext(
    organizationId: string,
    scanLimits?: LocalizationScanLimits,
  ) {
    const contentLimit = Math.max(
      1,
      scanLimits?.contentLimit ?? DEFAULT_CONTENT_SCAN_LIMIT,
    );
    const researchLimit = Math.max(
      1,
      scanLimits?.researchLimit ?? DEFAULT_RESEARCH_SCAN_LIMIT,
    );
    const seasonalWhere = {
      organizationId,
      category: { in: ["SEASONAL", "AUDIENCE", "COMMUNITY"] as const },
      temporalScope: { not: "EXPIRED" as const },
      reviewStatus: { not: "REJECTED" as const },
    };

    const [
      org,
      brain,
      contentRows,
      totalTenantContents,
      seasonalRows,
      totalTenantSeasonal,
    ] = await Promise.all([
      this.db.organization.findUnique({
        where: { id: organizationId },
        select: {
          id: true,
          name: true,
          timezone: true,
          settingsRevision: true,
        },
      }),
      this.db.brandBrain.findUnique({
        where: { organizationId },
        select: { profile: true, creativeDna: true },
      }),
      this.db.contentItem.findMany({
        where: { organizationId, status: { not: "ARCHIVED" } },
        select: {
          id: true,
          title: true,
          platform: true,
          format: true,
          status: true,
          hook: true,
          body: true,
          cta: true,
          updatedAt: true,
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: contentLimit + 1,
      }),
      this.db.contentItem.count({
        where: { organizationId, status: { not: "ARCHIVED" } },
      }),
      this.db.researchRecord.findMany({
        where: seasonalWhere as any,
        select: {
          id: true,
          title: true,
          category: true,
          market: true,
          language: true,
          summary: true,
          observedAt: true,
        },
        orderBy: [{ observedAt: "desc" }, { updatedAt: "desc" }, { id: "asc" }],
        take: researchLimit + 1,
      }),
      this.db.researchRecord.count({ where: seasonalWhere as any }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const contentsTruncated = contentRows.length > contentLimit;
    const seasonalTruncated = seasonalRows.length > researchLimit;
    const contents = contentsTruncated
      ? contentRows.slice(0, contentLimit)
      : contentRows;
    const seasonal = seasonalTruncated
      ? seasonalRows.slice(0, researchLimit)
      : seasonalRows;

    const parts: string[] = [];
    if (contentsTruncated) {
      parts.push(
        `audited newest ${contents.length} of ${totalTenantContents} active content drafts`,
      );
    }
    if (seasonalTruncated) {
      parts.push(
        `inspected newest ${seasonal.length} of ${totalTenantSeasonal} seasonal/audience research records`,
      );
    }
    const coverage: LocalizationCoverage = {
      complete: !contentsTruncated && !seasonalTruncated,
      contentsComplete: !contentsTruncated,
      seasonalComplete: !seasonalTruncated,
      evaluatedContents: contents.length,
      totalTenantContents,
      evaluatedSeasonal: seasonal.length,
      totalTenantSeasonal,
      disclosure:
        parts.length > 0
          ? `Partial scan notice: ${parts.join("; ")}. Older items beyond the scan limit are omitted.`
          : null,
    };

    const brandProfile =
      brain?.profile &&
      typeof brain.profile === "object" &&
      !Array.isArray(brain.profile)
        ? (brain.profile as Record<string, unknown>)
        : null;
    const creativeDna =
      brain?.creativeDna &&
      typeof brain.creativeDna === "object" &&
      !Array.isArray(brain.creativeDna)
        ? (brain.creativeDna as Record<string, unknown>)
        : null;

    return {
      org,
      brandProfile,
      creativeDna,
      contents,
      seasonal,
      coverage,
    };
  }

  async getAudit(
    organizationId: string,
    rawQuery: unknown,
    scanLimits?: LocalizationScanLimits,
  ) {
    const query = parse(localizationAuditQuerySchema, rawQuery);
    const ctx = await this.fetchTenantContext(organizationId, scanLimits);
    return buildLocalizationAuditReport({
      organizationId: ctx.org.id,
      organizationName: ctx.org.name,
      workspaceTimezone: ctx.org.timezone,
      settingsRevision: ctx.org.settingsRevision,
      brandProfile: ctx.brandProfile,
      creativeDna: ctx.creativeDna,
      contents: ctx.contents,
      seasonalResearch: ctx.seasonal,
      query,
      coverage: ctx.coverage,
    });
  }

  async checkDraft(
    organizationId: string,
    rawBody: unknown,
    scanLimits?: LocalizationScanLimits,
  ) {
    const data = parse(localizationCheckInputSchema, rawBody);
    const profile = LOCALE_PROFILES[data.targetLocale];
    const regionToken = profile.countryOrRegion
      .toLowerCase()
      .split("/")[0]!
      .trim();
    const researchLimit = Math.max(
      1,
      scanLimits?.researchLimit ?? DEFAULT_RESEARCH_SCAN_LIMIT,
    );

    const relevantSeasonalWhere = {
      organizationId,
      category: { in: ["SEASONAL", "AUDIENCE", "COMMUNITY"] as const },
      temporalScope: { not: "EXPIRED" as const },
      reviewStatus: { not: "REJECTED" as const },
      OR: [
        { market: "" },
        { market: " " },
        ...(regionToken
          ? [
              {
                market: {
                  contains: regionToken,
                  mode: "insensitive" as const,
                },
              },
            ]
          : []),
        { market: { contains: "global", mode: "insensitive" as const } },
      ],
    };

    const [org, relevantRows, totalRelevantSeasonal] = await Promise.all([
      this.db.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, timezone: true, settingsRevision: true },
      }),
      this.db.researchRecord.findMany({
        where: relevantSeasonalWhere as any,
        select: {
          id: true,
          title: true,
          market: true,
        },
        orderBy: [{ observedAt: "desc" }, { updatedAt: "desc" }, { id: "asc" }],
        take: researchLimit + 1,
      }),
      this.db.researchRecord.count({ where: relevantSeasonalWhere as any }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const seasonalTruncated = relevantRows.length > researchLimit;
    const seasonal = seasonalTruncated
      ? relevantRows.slice(0, researchLimit)
      : relevantRows;
    const matchingTitles = seasonal.map((r) => r.title);

    const evaluation = evaluateTextLocalization({
      contentId: "preview-draft",
      title: data.title,
      platform: data.platform,
      format: "Preview",
      status: "PREVIEW",
      hook: data.hook,
      body: data.body,
      cta: data.cta,
      workspaceTimezone: org.timezone,
      profile,
      matchingSeasonalTitles: matchingTitles,
    });

    return {
      readOnly: true,
      organizationId: org.id,
      settingsRevision: org.settingsRevision,
      workspaceTimezone: org.timezone,
      defaultTargetLocale: inferDefaultTargetLocale(org.timezone),
      coverage: {
        complete: !seasonalTruncated,
        seasonalComplete: !seasonalTruncated,
        evaluatedSeasonal: seasonal.length,
        totalRelevantSeasonal,
        scanLimit: researchLimit,
        disclosure: seasonalTruncated
          ? `Partial seasonal research notice: evaluated newest ${seasonal.length} of ${totalRelevantSeasonal} locale-relevant seasonal/audience records. Older relevant records beyond the limit are omitted.`
          : null,
      },
      profileGuide: {
        code: profile.code,
        label: profile.label,
        currencyCode: profile.currencyCode,
        currencySymbol: profile.currencySymbol,
        timezoneDisplayLabel: profile.timezoneDisplayLabel,
        culturalGuidance: profile.culturalGuidance,
        humorGuidance: profile.humorGuidance,
        examplesGuidance: profile.examplesGuidance,
        ctaGuidance: profile.ctaGuidance,
        localTerminologyExamples: profile.localTerminologyExamples,
        seasonalMilestones: profile.seasonalMilestones,
      },
      evaluation,
    };
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
    scanLimits?: LocalizationScanLimits,
  ) {
    const query = parse(localizationExportQuerySchema, rawQuery);
    const ctx = await this.fetchTenantContext(organizationId, scanLimits);
    const report = buildLocalizationAuditReport({
      organizationId: ctx.org.id,
      organizationName: ctx.org.name,
      workspaceTimezone: ctx.org.timezone,
      settingsRevision: ctx.org.settingsRevision,
      brandProfile: ctx.brandProfile,
      creativeDna: ctx.creativeDna,
      contents: ctx.contents,
      seasonalResearch: ctx.seasonal,
      query: {
        targetLocale: query.targetLocale,
        skip: query.skip,
        take: query.take,
      },
      coverage: ctx.coverage,
    });

    const filename = `localization-audit-${report.targetLocale.toLowerCase()}-${report.generatedAt.slice(0, 10)}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeLocalizationAuditCsv(report)
        : JSON.stringify(report, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "localization.exported",
        detail: {
          format: query.format,
          targetLocale: report.targetLocale,
          itemCount: report.items.length,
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
      organizationId: report.organizationId,
      targetLocale: report.targetLocale,
      settingsRevision: report.settingsRevision ?? ctx.org.settingsRevision,
    };
  }
}

@Controller("workspaces/:organizationId/localization")
@UseGuards(TenantGuard)
@Roles(...LOCALIZATION_ROLES)
export class LocalizationController {
  constructor(private service: LocalizationService) {}

  @Get("audit")
  async audit(
    @Req() req: AuthedRequest,
    @Query() query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.service.getAudit(req.organizationId, query);
    setLocalizationScopeHeaders(res, req, {
      organizationId: result.organizationId,
      targetLocale: result.targetLocale,
      settingsRevision: result.settingsRevision ?? 0,
    });
    return result;
  }

  @Post("check")
  @HttpCode(200)
  async check(
    @Req() req: AuthedRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.service.checkDraft(req.organizationId, body);
    setLocalizationScopeHeaders(res, req, {
      organizationId: result.organizationId,
      targetLocale: result.evaluation.targetLocale,
      settingsRevision: result.settingsRevision,
    });
    return result;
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
    setLocalizationScopeHeaders(res, req, {
      organizationId: result.organizationId,
      targetLocale: result.targetLocale,
      settingsRevision: result.settingsRevision,
    });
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
