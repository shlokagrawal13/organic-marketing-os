import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AuthedRequest, Db, Roles, TenantGuard, parse } from "./common";
import { contentWorkspaceScope } from "./content-calendar";
import { buildCreatedAtFilter } from "../../../packages/core/analytics";
import {
  ATTRIBUTION_CRM_CONTRACT,
  ATTRIBUTION_ROLES,
  MAX_ATTRIBUTION_SCAN_ITEMS,
  attributionItemsQuerySchema,
  attributionOverviewQuerySchema,
  attributionUtmPreviewBodySchema,
  buildAttributionStages,
  buildTrackedAttributionUrl,
  findForbiddenAttributionFields,
  inspectContentAttributionReadiness,
  type AttributionReadinessStatus,
} from "../../../packages/core/attribution";

type ContentRowForAttribution = {
  id: string;
  organizationId: string;
  revision: number;
  title: string;
  platform: string;
  format: string;
  status: string;
  campaignId: string | null;
  cta: string;
  body: string;
  createdAt: Date;
  campaign: {
    id: string;
    organizationId: string;
    name: string;
  } | null;
  renders: Array<{
    id: string;
    contentRevision: number;
  }>;
  publicationIntents: Array<{
    id: string;
    organizationId: string;
    contentId: string;
    contentRevision: number;
    status: string;
    snapshot: unknown;
    attempt: {
      id: string;
      organizationId: string;
      intentId: string;
      contentId: string;
      contentRevision: number;
      status: string;
      policySnapshot: unknown;
      completedAt: Date | null;
    } | null;
  }>;
};

@Injectable()
export class AttributionService {
  constructor(private db: Db) {}

  private async assertCampaignOwned(
    organizationId: string,
    campaignId: string | undefined,
  ): Promise<{ id: string; name: string } | null> {
    if (!campaignId) return null;
    const found = await this.db.campaign.findFirst({
      where: { id: campaignId, organizationId },
      select: { id: true, name: true },
    });
    if (!found) {
      throw new NotFoundException("Campaign not found.");
    }
    return found;
  }

  private async assertContentOwned(
    organizationId: string,
    contentId: string | undefined,
  ): Promise<{ id: string; title: string } | null> {
    if (!contentId) return null;
    const found = await this.db.contentItem.findFirst({
      where: {
        id: contentId,
        ...contentWorkspaceScope(organizationId),
      },
      select: { id: true, title: true },
    });
    if (!found) {
      throw new NotFoundException("Content item not found.");
    }
    return found;
  }

  private evaluateRow(row: ContentRowForAttribution, organizationId: string) {
    let confirmedPublicationCount = 0;
    let latestConfirmedAtMs = -1;
    const intentSnapshots: unknown[] = [];
    const policySnapshots: unknown[] = [];

    const hasOwnedCampaign =
      row.campaignId !== null &&
      row.campaign !== null &&
      row.campaign.id === row.campaignId &&
      row.campaign.organizationId === organizationId;

    for (const intent of row.publicationIntents) {
      if (
        intent.organizationId !== organizationId ||
        intent.contentId !== row.id ||
        intent.contentRevision < 1 ||
        intent.contentRevision > row.revision
      ) {
        continue;
      }

      const validAttempt =
        intent.attempt &&
        intent.attempt.organizationId === organizationId &&
        intent.attempt.intentId === intent.id &&
        intent.attempt.contentId === intent.contentId &&
        intent.attempt.contentRevision === intent.contentRevision
          ? intent.attempt
          : null;

      if (
        validAttempt &&
        validAttempt.status === "CONFIRMED" &&
        validAttempt.completedAt
      ) {
        confirmedPublicationCount += 1;
        const ms = validAttempt.completedAt.getTime();
        if (ms > latestConfirmedAtMs) {
          latestConfirmedAtMs = ms;
        }
      }

      if (
        intent.contentRevision === row.revision &&
        intent.status === "PREPARED"
      ) {
        intentSnapshots.push(intent.snapshot);
        if (validAttempt?.policySnapshot) {
          policySnapshots.push(validAttempt.policySnapshot);
        }
      }
    }

    const audit = inspectContentAttributionReadiness({
      cta: row.cta,
      body: row.body,
      snapshot: intentSnapshots,
      policySnapshot: policySnapshots,
    });

    const sanitizedOrigins = Array.from(
      new Set(audit.sanitizedLinks.map((link) => link.origin)),
    );

    return {
      id: row.id,
      title: row.title,
      platform: row.platform,
      format: row.format,
      status: row.status,
      campaignId: hasOwnedCampaign ? row.campaignId : null,
      campaignName: hasOwnedCampaign ? (row.campaign?.name ?? null) : null,
      createdAt: row.createdAt.toISOString(),
      hasSucceededRender: row.renders.some(
        (render) =>
          render.contentRevision >= 1 && render.contentRevision <= row.revision,
      ),
      confirmedPublicationCount,
      latestConfirmedAt:
        latestConfirmedAtMs >= 0
          ? new Date(latestConfirmedAtMs).toISOString()
          : null,
      readinessStatus: audit.readinessStatus,
      detectedUrlCount: audit.detectedUrlCount,
      rejectedUnsafeUrlCount: audit.rejectedUnsafeUrlCount,
      hadSensitiveDataRedacted: audit.hadSensitiveDataRedacted,
      sanitizedOrigins,
      utmFieldsPresent: audit.utmFieldsPresent,
      missingUtmFields: audit.missingUtmFields,
      downstreamStagesAvailable: false as const,
      unavailableReason:
        "External engagement, web clicks, leads, CRM stages, conversions, and revenue require connected tracking.",
    };
  }

  private async fetchAuditedChunk(params: {
    organizationId: string;
    campaignId?: string;
    createdAt?: { gte?: Date; lte?: Date };
    afterKey?: { createdAt: Date; id: string } | null;
    take: number;
  }) {
    const keysetCondition = params.afterKey
      ? {
          OR: [
            { createdAt: { lt: params.afterKey.createdAt } },
            {
              createdAt: params.afterKey.createdAt,
              id: { lt: params.afterKey.id },
            },
          ],
        }
      : {};

    return this.db.contentItem.findMany({
      where: {
        ...contentWorkspaceScope(params.organizationId),
        ...(params.campaignId ? { campaignId: params.campaignId } : {}),
        ...(params.createdAt ? { createdAt: params.createdAt } : {}),
        ...keysetCondition,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: params.take,
      select: {
        id: true,
        organizationId: true,
        revision: true,
        title: true,
        platform: true,
        format: true,
        status: true,
        campaignId: true,
        cta: true,
        body: true,
        createdAt: true,
        campaign: {
          select: {
            id: true,
            organizationId: true,
            name: true,
          },
        },
        renders: {
          where: {
            organizationId: params.organizationId,
            status: "SUCCEEDED",
          },
          orderBy: [{ completedAt: "desc" }, { createdAt: "desc" }],
          take: 5,
          select: {
            id: true,
            contentRevision: true,
          },
        },
        publicationIntents: {
          where: { organizationId: params.organizationId },
          orderBy: [{ contentRevision: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            organizationId: true,
            contentId: true,
            contentRevision: true,
            status: true,
            snapshot: true,
            attempt: {
              select: {
                id: true,
                organizationId: true,
                intentId: true,
                contentId: true,
                contentRevision: true,
                status: true,
                policySnapshot: true,
                completedAt: true,
              },
            },
          },
        },
      },
    });
  }

  async getOverview(organizationId: string, rawQuery: unknown) {
    const query = parse(attributionOverviewQuerySchema, rawQuery);
    const campaign = await this.assertCampaignOwned(
      organizationId,
      query.campaignId,
    );
    const createdAt = buildCreatedAtFilter(query);

    const contentSqlCampaign = query.campaignId
      ? Prisma.sql`AND c."campaignId" = ${query.campaignId}`
      : Prisma.empty;
    const contentSqlStart = createdAt?.gte
      ? Prisma.sql`AND c."createdAt" >= ${createdAt.gte}`
      : Prisma.empty;
    const contentSqlEnd = createdAt?.lte
      ? Prisma.sql`AND c."createdAt" <= ${createdAt.lte}`
      : Prisma.empty;

    const childContentScopeFilter = (alias: string) => Prisma.sql`
      AND EXISTS (
        SELECT 1 FROM "ContentItem" c
        WHERE c."id" = ${Prisma.raw(`${alias}."contentId"`)}
          AND c."organizationId" = ${organizationId}
          AND (
            c."campaignId" IS NULL
            OR EXISTS (
              SELECT 1 FROM "Campaign" camp
              WHERE camp."id" = c."campaignId"
                AND camp."organizationId" = ${organizationId}
            )
          )
          AND ${Prisma.raw(`${alias}."contentRevision"`)} >= 1
          AND ${Prisma.raw(`${alias}."contentRevision"`)} <= c."revision"
          ${contentSqlCampaign}
      )
    `;

    const renderStart = createdAt?.gte
      ? Prisma.sql`AND r."completedAt" >= ${createdAt.gte}`
      : Prisma.empty;
    const renderEnd = createdAt?.lte
      ? Prisma.sql`AND r."completedAt" <= ${createdAt.lte}`
      : Prisma.empty;

    const intentStart = createdAt?.gte
      ? Prisma.sql`AND i."createdAt" >= ${createdAt.gte}`
      : Prisma.empty;
    const intentEnd = createdAt?.lte
      ? Prisma.sql`AND i."createdAt" <= ${createdAt.lte}`
      : Prisma.empty;

    const attemptStart = createdAt?.gte
      ? Prisma.sql`AND a."completedAt" >= ${createdAt.gte}`
      : Prisma.empty;
    const attemptEnd = createdAt?.lte
      ? Prisma.sql`AND a."completedAt" <= ${createdAt.lte}`
      : Prisma.empty;

    const [
      contentAggRows,
      renderAggRows,
      intentAggRows,
      attemptAggRows,
      activeConnections,
    ] = await Promise.all([
      this.db.$queryRaw<Array<{ total: number; approved: number }>>(Prisma.sql`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE c."status" = 'APPROVED')::int AS approved
        FROM "ContentItem" c
        WHERE c."organizationId" = ${organizationId}
          AND (
            c."campaignId" IS NULL
            OR EXISTS (
              SELECT 1 FROM "Campaign" camp
              WHERE camp."id" = c."campaignId"
                AND camp."organizationId" = ${organizationId}
            )
          )
          ${contentSqlCampaign}
          ${contentSqlStart}
          ${contentSqlEnd}
      `),
      this.db.$queryRaw<Array<{ succeeded: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS succeeded
        FROM "RenderJob" r
        WHERE r."organizationId" = ${organizationId}
          AND r."status" = 'SUCCEEDED'
          AND r."completedAt" IS NOT NULL
          ${renderStart}
          ${renderEnd}
          ${childContentScopeFilter("r")}
      `),
      this.db.$queryRaw<Array<{ prepared: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS prepared
        FROM "PublicationIntent" i
        WHERE i."organizationId" = ${organizationId}
          AND i."status" = 'PREPARED'
          ${intentStart}
          ${intentEnd}
          ${childContentScopeFilter("i")}
      `),
      this.db.$queryRaw<Array<{ confirmed: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS confirmed
        FROM "PublicationAttempt" a
        WHERE a."organizationId" = ${organizationId}
          AND a."status" = 'CONFIRMED'
          AND a."completedAt" IS NOT NULL
          ${attemptStart}
          ${attemptEnd}
          AND EXISTS (
            SELECT 1 FROM "PublicationIntent" i
            INNER JOIN "ContentItem" c ON c."id" = i."contentId"
            WHERE i."id" = a."intentId"
              AND i."organizationId" = ${organizationId}
              AND i."contentId" = a."contentId"
              AND i."contentRevision" = a."contentRevision"
              AND i."contentRevision" >= 1
              AND i."contentRevision" <= c."revision"
              AND c."organizationId" = ${organizationId}
              AND (
                c."campaignId" IS NULL
                OR EXISTS (
                  SELECT 1 FROM "Campaign" camp
                  WHERE camp."id" = c."campaignId"
                    AND camp."organizationId" = ${organizationId}
                )
              )
              ${contentSqlCampaign}
          )
      `),
      this.db.socialConnection.count({
        where: { organizationId, revokedAt: null },
      }),
    ]);

    const contentCreated = contentAggRows[0]?.total ?? 0;
    const approvedContent = contentAggRows[0]?.approved ?? 0;
    const succeededRenders = renderAggRows[0]?.succeeded ?? 0;
    const preparedIntents = intentAggRows[0]?.prepared ?? 0;
    const confirmedPublications = attemptAggRows[0]?.confirmed ?? 0;

    let scannedItems = 0;
    let ready = 0;
    let partial = 0;
    let missingUtm = 0;
    let noDestinationUrl = 0;
    let rejectedUnsafeUrlCount = 0;
    let redactedItemCount = 0;
    let afterKey: { createdAt: Date; id: string } | null = null;
    const batchSize = 500;

    while (scannedItems < MAX_ATTRIBUTION_SCAN_ITEMS) {
      const remaining = MAX_ATTRIBUTION_SCAN_ITEMS - scannedItems;
      const chunk = await this.fetchAuditedChunk({
        organizationId,
        campaignId: query.campaignId,
        createdAt,
        afterKey,
        take: Math.min(batchSize, remaining),
      });
      if (chunk.length === 0) break;
      scannedItems += chunk.length;
      for (const row of chunk) {
        const evaluated = this.evaluateRow(row, organizationId);
        if (evaluated.readinessStatus === "READY") ready += 1;
        else if (evaluated.readinessStatus === "PARTIAL") partial += 1;
        else if (evaluated.readinessStatus === "MISSING_UTM") missingUtm += 1;
        else noDestinationUrl += 1;
        rejectedUnsafeUrlCount += evaluated.rejectedUnsafeUrlCount;
        if (evaluated.hadSensitiveDataRedacted) redactedItemCount += 1;
      }
      const last = chunk[chunk.length - 1];
      afterKey = { createdAt: last.createdAt, id: last.id };
      if (chunk.length < Math.min(batchSize, remaining)) break;
    }

    const stages = buildAttributionStages({
      contentCreated,
      approvedContent,
      succeededRenders,
      preparedIntents,
      confirmedPublications,
    });

    const response = {
      readOnly: true,
      organizationId,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      filters: {
        campaignId: campaign?.id ?? null,
        campaignName: campaign?.name ?? null,
      },
      availability: {
        availableStageCount: stages.filter((s) => s.available).length,
        unavailableStageCount: stages.filter((s) => !s.available).length,
        totalStageCount: stages.length,
        activeSocialConnections: activeConnections,
        externalAnalyticsConnected: false as const,
        externalCrmConnected: false as const,
        notice:
          "Only internal Content & confirmed publication stages are backed by PostgreSQL records. Engagement, Profile Visit, Website, Lead, CRM, Conversion, and Revenue remain unavailable until external tracking and CRM connectors are enabled. Linked social account counts reflect all-time non-revoked connections (readiness unverified) and do not prove analytics sync, views, leads, conversions, or revenue.",
      },
      internalSummary: {
        contentCreated,
        approvedContent,
        succeededRenders,
        preparedIntents,
        confirmedPublications,
      },
      readinessSummary: {
        total: scannedItems,
        ready,
        partial,
        missingUtm,
        noDestinationUrl,
        confirmedPublications,
        rejectedUnsafeUrlCount,
        redactedItemCount,
      },
      coverage: {
        totalMatchingItems: contentCreated,
        scannedItems,
        truncated: contentCreated > scannedItems,
        scanLimit: MAX_ATTRIBUTION_SCAN_ITEMS,
      },
      stages,
      crmContract: ATTRIBUTION_CRM_CONTRACT,
    };

    const leaked = findForbiddenAttributionFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Attribution overview unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  async getItems(organizationId: string, rawQuery: unknown) {
    const query = parse(attributionItemsQuerySchema, rawQuery);
    const campaign = await this.assertCampaignOwned(
      organizationId,
      query.campaignId,
    );
    const createdAt = buildCreatedAtFilter(query);
    const readinessFilter: AttributionReadinessStatus | "ALL" =
      query.readiness ?? "ALL";

    let cursorAnchor: { createdAt: Date; id: string } | null = null;
    let cursorValid = true;
    if (query.cursor) {
      const found = await this.db.contentItem.findFirst({
        where: {
          id: query.cursor,
          ...contentWorkspaceScope(organizationId),
          ...(query.campaignId ? { campaignId: query.campaignId } : {}),
          ...(createdAt ? { createdAt } : {}),
        },
        select: { id: true, createdAt: true },
      });
      if (!found) {
        cursorValid = false;
      } else {
        cursorAnchor = { createdAt: found.createdAt, id: found.id };
      }
    }

    const totalScopeItems = await this.db.contentItem.count({
      where: {
        ...contentWorkspaceScope(organizationId),
        ...(query.campaignId ? { campaignId: query.campaignId } : {}),
        ...(createdAt ? { createdAt } : {}),
      },
    });

    if (!cursorValid) {
      const emptyResult = {
        readOnly: true,
        organizationId,
        window: {
          startDate: query.startDate ?? null,
          endDate: query.endDate ?? null,
        },
        filters: {
          campaignId: campaign?.id ?? null,
          campaignName: campaign?.name ?? null,
          readiness: readinessFilter,
        },
        totalCount: readinessFilter === "ALL" ? totalScopeItems : 0,
        take: query.take,
        nextCursor: null as string | null,
        coverage: {
          totalMatchingItems: totalScopeItems,
          scannedItems: Math.min(totalScopeItems, MAX_ATTRIBUTION_SCAN_ITEMS),
          truncated: totalScopeItems > MAX_ATTRIBUTION_SCAN_ITEMS,
          scanLimit: MAX_ATTRIBUTION_SCAN_ITEMS,
        },
        items: [] as Array<ReturnType<AttributionService["evaluateRow"]>>,
      };
      return emptyResult;
    }

    if (readinessFilter === "ALL") {
      const chunk = await this.fetchAuditedChunk({
        organizationId,
        campaignId: query.campaignId,
        createdAt,
        afterKey: cursorAnchor,
        take: query.take + 1,
      });
      const hasMore = chunk.length > query.take;
      const pageRows = hasMore ? chunk.slice(0, query.take) : chunk;
      const items = pageRows.map((row) =>
        this.evaluateRow(row, organizationId),
      );
      const response = {
        readOnly: true,
        organizationId,
        window: {
          startDate: query.startDate ?? null,
          endDate: query.endDate ?? null,
        },
        filters: {
          campaignId: campaign?.id ?? null,
          campaignName: campaign?.name ?? null,
          readiness: readinessFilter,
        },
        totalCount: totalScopeItems,
        take: query.take,
        nextCursor:
          hasMore && items.length > 0 ? items[items.length - 1].id : null,
        coverage: {
          totalMatchingItems: totalScopeItems,
          scannedItems: Math.min(totalScopeItems, MAX_ATTRIBUTION_SCAN_ITEMS),
          truncated: totalScopeItems > MAX_ATTRIBUTION_SCAN_ITEMS,
          scanLimit: MAX_ATTRIBUTION_SCAN_ITEMS,
        },
        items,
      };
      const leaked = findForbiddenAttributionFields(response);
      if (leaked.length > 0) {
        throw new Error(
          `Attribution items unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
        );
      }
      return response;
    }

    // For filtered readiness queries, scan full scope (up to MAX_ATTRIBUTION_SCAN_ITEMS)
    // so totalCount is accurate and items are returned cleanly from cursor position onward.
    let scannedTotal = 0;
    let totalMatching = 0;
    let scanAfterKey: { createdAt: Date; id: string } | null = null;
    let passedCursor = cursorAnchor === null;
    const matchedPage: Array<ReturnType<AttributionService["evaluateRow"]>> =
      [];
    const chunkSize = 250;

    while (scannedTotal < MAX_ATTRIBUTION_SCAN_ITEMS) {
      const remaining = MAX_ATTRIBUTION_SCAN_ITEMS - scannedTotal;
      const chunk = await this.fetchAuditedChunk({
        organizationId,
        campaignId: query.campaignId,
        createdAt,
        afterKey: scanAfterKey,
        take: Math.min(chunkSize, remaining),
      });
      if (chunk.length === 0) break;
      scannedTotal += chunk.length;

      for (const row of chunk) {
        const evaluated = this.evaluateRow(row, organizationId);
        if (evaluated.readinessStatus === readinessFilter) {
          totalMatching += 1;
          if (passedCursor && matchedPage.length <= query.take) {
            matchedPage.push(evaluated);
          }
        }
        if (cursorAnchor && row.id === cursorAnchor.id) {
          passedCursor = true;
        }
      }

      const last = chunk[chunk.length - 1];
      scanAfterKey = { createdAt: last.createdAt, id: last.id };
      if (chunk.length < Math.min(chunkSize, remaining)) break;
    }

    const hasMore = matchedPage.length > query.take;
    const items = hasMore ? matchedPage.slice(0, query.take) : matchedPage;

    const response = {
      readOnly: true,
      organizationId,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
      },
      filters: {
        campaignId: campaign?.id ?? null,
        campaignName: campaign?.name ?? null,
        readiness: readinessFilter,
      },
      totalCount: totalMatching,
      take: query.take,
      nextCursor:
        hasMore && items.length > 0 ? items[items.length - 1].id : null,
      coverage: {
        totalMatchingItems: totalScopeItems,
        scannedItems: scannedTotal,
        truncated: totalScopeItems > scannedTotal,
        scanLimit: MAX_ATTRIBUTION_SCAN_ITEMS,
      },
      items,
    };

    const leaked = findForbiddenAttributionFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `Attribution filtered items unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }

    return response;
  }

  async previewUtmUrl(organizationId: string, rawBody: unknown) {
    const body = parse(attributionUtmPreviewBodySchema, rawBody);
    const [ownedContent, ownedCampaign] = await Promise.all([
      this.assertContentOwned(organizationId, body.contentId),
      this.assertCampaignOwned(organizationId, body.campaignId),
    ]);

    let built;
    try {
      built = buildTrackedAttributionUrl(body);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : "Invalid UTM destination URL.",
      );
    }

    const response = {
      readOnly: true,
      contentId: ownedContent?.id ?? null,
      contentTitle: ownedContent?.title ?? null,
      campaignId: ownedCampaign?.id ?? null,
      campaignName: ownedCampaign?.name ?? null,
      ...built,
    };

    const leaked = findForbiddenAttributionFields(response);
    if (leaked.length > 0) {
      throw new Error(
        `UTM preview unexpectedly contained forbidden fields: ${leaked.join(", ")}`,
      );
    }
    return response;
  }
}

@Controller("workspaces/:organizationId/analytics/attribution")
@UseGuards(TenantGuard)
@Roles(...ATTRIBUTION_ROLES)
export class AttributionController {
  constructor(private service: AttributionService) {}

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Get("items")
  items(@Req() req: AuthedRequest, @Query() query: Record<string, unknown>) {
    return this.service.getItems(req.organizationId, query);
  }

  @Get("crm-contract")
  crmContract() {
    return {
      readOnly: true,
      ...ATTRIBUTION_CRM_CONTRACT,
    };
  }

  @Post("utm-preview")
  @HttpCode(200)
  utmPreview(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.service.previewUtmUrl(req.organizationId, body);
  }
}
