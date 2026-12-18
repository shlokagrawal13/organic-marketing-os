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
  SUPPORTED_BILLING_WEBHOOK_PROVIDERS,
  WEBHOOKS_ROLES,
  buildWebhooksOverviewReport,
  serializeWebhooksCsv,
  verifyWebhookSignatureAndReplay,
  webhooksExportQuerySchema,
  webhooksOverviewQuerySchema,
  webhooksVerifyInputSchema,
  type WebhookVerifyEvidenceStatus,
  type WebhooksCoverage,
  type WebhooksFullDomainTotals,
} from "../../../packages/core/webhooks";

export interface WebhooksScanLimits {
  eventLimit?: number;
  socialLimit?: number;
}

const DEFAULT_EVENT_SCAN_LIMIT = 250;
const DEFAULT_SOCIAL_SCAN_LIMIT = 50;

function extractCfgProvider(configuration: unknown): string | null {
  if (
    configuration &&
    typeof configuration === "object" &&
    !Array.isArray(configuration)
  ) {
    const p = (configuration as Record<string, unknown>).provider;
    if (typeof p === "string" && p.trim().length > 0) return p.trim();
  }
  return null;
}

@Injectable()
export class WebhooksService {
  constructor(private db: Db) {}

  private async fetchTenantWebhookEvents(
    organizationId: string,
    scanLimits?: WebhooksScanLimits,
  ) {
    const eventLimit = Math.max(
      1,
      scanLimits?.eventLimit ?? DEFAULT_EVENT_SCAN_LIMIT,
    );
    const socialLimit = Math.max(
      1,
      scanLimits?.socialLimit ?? DEFAULT_SOCIAL_SCAN_LIMIT,
    );

    const [
      org,
      billingEvents,
      paymentTotal,
      paymentFailed,
      renderJobs,
      renderTotal,
      renderFailed,
      publicationAttempts,
      publishTotal,
      publishFailed,
      mediaGenerations,
      mediaTotal,
      mediaFailed,
      socialConnections,
      socialTotal,
      socialActive,
    ] = await Promise.all([
      this.db.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true },
      }),
      this.db.billingEvent.findMany({
        where: { organizationId },
        select: {
          id: true,
          provider: true,
          type: true,
          status: true,
          applied: true,
          payloadHash: true,
          providerCreatedAt: true,
          receivedAt: true,
        },
        orderBy: [{ receivedAt: "desc" }, { id: "asc" }],
        take: eventLimit + 1,
      }),
      this.db.billingEvent.count({ where: { organizationId } }),
      this.db.billingEvent.count({
        where: { organizationId, status: "FAILED" },
      }),
      this.db.renderJob.findMany({
        where: { organizationId },
        select: {
          id: true,
          status: true,
          requestKey: true,
          contentRevision: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: eventLimit + 1,
      }),
      this.db.renderJob.count({ where: { organizationId } }),
      this.db.renderJob.count({ where: { organizationId, status: "FAILED" } }),
      this.db.publicationAttempt.findMany({
        where: { organizationId },
        select: {
          id: true,
          status: true,
          requestKey: true,
          contentRevision: true,
          outcomeCode: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: eventLimit + 1,
      }),
      this.db.publicationAttempt.count({ where: { organizationId } }),
      this.db.publicationAttempt.count({
        where: {
          organizationId,
          status: { in: ["REJECTED", "UNKNOWN", "BLOCKED"] },
        },
      }),
      this.db.mediaGeneration.findMany({
        where: { organizationId },
        select: {
          id: true,
          state: true,
          requestKey: true,
          configuration: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: eventLimit + 1,
      }),
      this.db.mediaGeneration.count({ where: { organizationId } }),
      this.db.mediaGeneration.count({
        where: { organizationId, state: { in: ["FAILED", "UNKNOWN"] } },
      }),
      this.db.socialConnection.findMany({
        where: { organizationId },
        select: {
          id: true,
          provider: true,
          revokedAt: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: socialLimit + 1,
      }),
      this.db.socialConnection.count({ where: { organizationId } }),
      this.db.socialConnection.count({
        where: { organizationId, revokedAt: null },
      }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const boundedBilling = billingEvents.slice(0, eventLimit);
    const boundedRenders = renderJobs.slice(0, eventLimit);
    const boundedPublishes = publicationAttempts.slice(0, eventLimit);
    const boundedMedia = mediaGenerations.slice(0, eventLimit);
    const boundedSocial = socialConnections.slice(0, socialLimit);

    const truncatedDomains: string[] = [];
    if (billingEvents.length > eventLimit) {
      truncatedDomains.push(
        `payments (${boundedBilling.length}/${paymentTotal})`,
      );
    }
    if (renderJobs.length > eventLimit) {
      truncatedDomains.push(
        `renders (${boundedRenders.length}/${renderTotal})`,
      );
    }
    if (publicationAttempts.length > eventLimit) {
      truncatedDomains.push(
        `publishing (${boundedPublishes.length}/${publishTotal})`,
      );
    }
    if (mediaGenerations.length > eventLimit) {
      truncatedDomains.push(`media (${boundedMedia.length}/${mediaTotal})`);
    }
    if (socialConnections.length > socialLimit) {
      truncatedDomains.push(`social (${boundedSocial.length}/${socialTotal})`);
    }

    const complete = truncatedDomains.length === 0;
    const coverage: WebhooksCoverage = {
      complete,
      evaluatedPerDomainLimit: eventLimit,
      evaluatedSocialLimit: socialLimit,
      totalPaymentEvents: paymentTotal,
      totalRenderEvents: renderTotal,
      totalPublishEvents: publishTotal,
      totalMediaEvents: mediaTotal,
      totalSocialConnections: socialTotal,
      summaryExactAcrossTenant: true,
      disclosure: complete
        ? null
        : `Partial ledger notice: event table evaluated newest records within cap for ${truncatedDomains.join(", ")}. Domain summary totals reflect full workspace SQL counts.`,
    };
    const fullTotals: WebhooksFullDomainTotals = {
      payment: { total: paymentTotal, failed: paymentFailed },
      rendering: { total: renderTotal, failed: renderFailed },
      publishing: { total: publishTotal, failed: publishFailed },
      aiMedia: { total: mediaTotal, failed: mediaFailed },
      social: { total: socialTotal, active: socialActive },
    };

    return {
      org,
      coverage,
      fullTotals,
      billingEvents: boundedBilling,
      renderJobs: boundedRenders,
      publicationAttempts: boundedPublishes,
      mediaGenerations: boundedMedia.map((m) => ({
        id: m.id,
        state: m.state,
        requestKey: m.requestKey,
        provider: extractCfgProvider(m.configuration),
        completedAt: m.completedAt,
        createdAt: m.createdAt,
      })),
      socialConnections: boundedSocial,
    };
  }

  async getOverview(
    organizationId: string,
    rawQuery: unknown,
    scanLimits?: WebhooksScanLimits,
  ) {
    const query = parse(webhooksOverviewQuerySchema, rawQuery);
    const data = await this.fetchTenantWebhookEvents(
      organizationId,
      scanLimits,
    );
    return buildWebhooksOverviewReport({
      organizationId: data.org.id,
      organizationName: data.org.name,
      billingEvents: data.billingEvents,
      renderJobs: data.renderJobs,
      publicationAttempts: data.publicationAttempts,
      mediaGenerations: data.mediaGenerations,
      socialConnections: data.socialConnections,
      query,
      coverage: data.coverage,
      fullTotals: data.fullTotals,
    });
  }

  async verifyContract(organizationId: string, rawBody: unknown) {
    const input = parse(webhooksVerifyInputSchema, rawBody);
    const normalizedProvider = input.provider
      ? input.provider.trim().toLowerCase()
      : null;

    let existingPayloadHash: string | null = null;
    let evidenceStatus: WebhookVerifyEvidenceStatus = "NONE";

    if (input.domain !== "PAYMENT") {
      evidenceStatus = "UNSUPPORTED_DOMAIN";
    } else if (
      !normalizedProvider ||
      !(SUPPORTED_BILLING_WEBHOOK_PROVIDERS as readonly string[]).includes(
        normalizedProvider,
      )
    ) {
      evidenceStatus = "UNSUPPORTED_PROVIDER";
    } else {
      const matches = await this.db.billingEvent.findMany({
        where: {
          organizationId,
          provider: normalizedProvider,
          externalId: input.idempotencyKey,
        },
        select: { id: true, payloadHash: true },
        take: 2,
      });

      if (matches.length > 1) {
        evidenceStatus = "AMBIGUOUS";
      } else if (matches.length === 1) {
        const match = matches[0]!;
        if (!/^[a-f0-9]{64}$/i.test(match.payloadHash)) {
          evidenceStatus = "INCOMPATIBLE_HASH";
        } else {
          existingPayloadHash = match.payloadHash.toLowerCase();
          evidenceStatus = "MATCHED";
        }
      }
    }

    return verifyWebhookSignatureAndReplay({
      domain: input.domain,
      provider: normalizedProvider,
      idempotencyKey: input.idempotencyKey,
      timestampUnix: input.timestampUnix,
      rawPayload: input.rawPayload,
      signingSecret: input.signingSecret,
      signatureHex: input.signatureHex,
      destinationUrl: input.destinationUrl,
      existingPayloadHash,
      evidenceStatus,
    });
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
    scanLimits?: WebhooksScanLimits,
  ) {
    const query = parse(webhooksExportQuerySchema, rawQuery);
    const data = await this.fetchTenantWebhookEvents(
      organizationId,
      scanLimits,
    );
    const report = buildWebhooksOverviewReport({
      organizationId: data.org.id,
      organizationName: data.org.name,
      billingEvents: data.billingEvents,
      renderJobs: data.renderJobs,
      publicationAttempts: data.publicationAttempts,
      mediaGenerations: data.mediaGenerations,
      socialConnections: data.socialConnections,
      query: {
        domain: query.domain,
        skip: query.skip,
        take: query.take,
      },
      coverage: data.coverage,
      fullTotals: data.fullTotals,
    });

    const filename = `webhook-events-${report.generatedAt.slice(0, 10)}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeWebhooksCsv(report)
        : JSON.stringify(report, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "webhooks.exported",
        detail: {
          format: query.format,
          domain: query.domain,
          eventCount: report.events.length,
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

@Controller("workspaces/:organizationId/webhooks")
@UseGuards(TenantGuard)
@Roles(...WEBHOOKS_ROLES)
export class WebhooksController {
  constructor(private service: WebhooksService) {}

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Post("verify")
  @HttpCode(200)
  verify(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.service.verifyContract(req.organizationId, body);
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
