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
  WEBHOOKS_ROLES,
  buildWebhooksOverviewReport,
  serializeWebhooksCsv,
  verifyWebhookSignatureAndReplay,
  webhooksExportQuerySchema,
  webhooksOverviewQuerySchema,
  webhooksVerifyInputSchema,
} from "../../../packages/core/webhooks";

@Injectable()
export class WebhooksService {
  constructor(private db: Db) {}

  private async fetchTenantWebhookEvents(organizationId: string) {
    const [
      org,
      billingEvents,
      renderJobs,
      publicationAttempts,
      mediaGenerations,
      socialConnections,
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
        orderBy: { receivedAt: "desc" },
        take: 250,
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
        orderBy: { createdAt: "desc" },
        take: 250,
      }),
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
        orderBy: { createdAt: "desc" },
        take: 250,
      }),
      this.db.mediaGeneration.findMany({
        where: { organizationId },
        select: {
          id: true,
          state: true,
          requestKey: true,
          completedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 250,
      }),
      this.db.socialConnection.findMany({
        where: { organizationId },
        select: {
          id: true,
          provider: true,
          revokedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");
    return {
      org,
      billingEvents,
      renderJobs,
      publicationAttempts,
      mediaGenerations,
      socialConnections,
    };
  }

  async getOverview(organizationId: string, rawQuery: unknown) {
    const query = parse(webhooksOverviewQuerySchema, rawQuery);
    const data = await this.fetchTenantWebhookEvents(organizationId);
    return buildWebhooksOverviewReport({
      organizationId: data.org.id,
      organizationName: data.org.name,
      billingEvents: data.billingEvents,
      renderJobs: data.renderJobs,
      publicationAttempts: data.publicationAttempts,
      mediaGenerations: data.mediaGenerations,
      socialConnections: data.socialConnections,
      query,
    });
  }

  async verifyContract(organizationId: string, rawBody: unknown) {
    const input = parse(webhooksVerifyInputSchema, rawBody);
    const existing = await this.db.billingEvent.findFirst({
      where: {
        organizationId,
        externalId: input.idempotencyKey,
      },
      select: { payloadHash: true },
    });
    const fallbackMatch = existing
      ? null
      : await this.db.renderJob.findUnique({
          where: {
            organizationId_requestKey: {
              organizationId,
              requestKey: input.idempotencyKey,
            },
          },
          select: { requestHash: true },
        });

    const matchedHash =
      existing?.payloadHash ?? fallbackMatch?.requestHash ?? null;

    return verifyWebhookSignatureAndReplay({
      idempotencyKey: input.idempotencyKey,
      timestampUnix: input.timestampUnix,
      rawPayload: input.rawPayload,
      signingSecret: input.signingSecret,
      signatureHex: input.signatureHex,
      destinationUrl: input.destinationUrl,
      existingPayloadHash: matchedHash,
    });
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
  ) {
    const query = parse(webhooksExportQuerySchema, rawQuery);
    const data = await this.fetchTenantWebhookEvents(organizationId);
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
