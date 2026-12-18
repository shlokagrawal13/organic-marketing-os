import {
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import {
  AuthedRequest,
  Db,
  Roles,
  TenantGuard,
  idSchema,
  parse,
} from "./common";
import {
  ASSET_INTELLIGENCE_ROLES,
  assetExportQuerySchema,
  assetOverviewQuerySchema,
  assetRecommendQuerySchema,
  buildAssetIntelligenceOverview,
  classifyAssetMetadata,
  extractContentSceneLinks,
  recommendReusableAssets,
  serializeAssetIntelligenceCsv,
  type AssetIntelSourceRecord,
  type ContentSceneReferenceInput,
} from "../../../packages/core/asset-intelligence";

@Injectable()
export class AssetIntelligenceService {
  constructor(private db: Db) {}

  private async fetchTenantAssetsAndContents(organizationId: string) {
    const [org, assetRows, contentRows] = await Promise.all([
      this.db.organization.findUnique({
        where: { id: organizationId },
        select: { id: true, name: true },
      }),
      this.db.asset.findMany({
        where: { organizationId },
        select: {
          id: true,
          name: true,
          kind: true,
          mimeType: true,
          bytes: true,
          width: true,
          height: true,
          duration: true,
          tags: true,
          rightsNote: true,
          createdAt: true,
          archivedAt: true,
          _count: {
            select: {
              generations: true,
              renderInputs: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 2000,
      }),
      this.db.contentItem.findMany({
        where: { organizationId, status: { not: "ARCHIVED" } },
        select: {
          id: true,
          title: true,
          status: true,
          platform: true,
          scenes: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 2000,
      }),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const assets: AssetIntelSourceRecord[] = assetRows.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      mimeType: a.mimeType,
      bytes: a.bytes,
      width: a.width,
      height: a.height,
      duration: a.duration,
      tags: a.tags,
      rightsNote: a.rightsNote,
      createdAt: a.createdAt,
      archivedAt: a.archivedAt,
      generationCount: a._count.generations,
      renderUsageCount: a._count.renderInputs,
    }));

    const contents: ContentSceneReferenceInput[] = contentRows.map((c) => ({
      id: c.id,
      title: c.title,
      status: c.status,
      platform: c.platform,
      scenes: c.scenes,
    }));

    return { org, assets, contents };
  }

  async getOverview(organizationId: string, rawQuery: unknown) {
    const query = parse(assetOverviewQuerySchema, rawQuery);
    const { org, assets, contents } =
      await this.fetchTenantAssetsAndContents(organizationId);
    return buildAssetIntelligenceOverview({
      organizationId: org.id,
      organizationName: org.name,
      assets,
      contents,
      query,
    });
  }

  async getRecommendations(organizationId: string, rawQuery: unknown) {
    const query = parse(assetRecommendQuerySchema, rawQuery);
    const { org, assets } =
      await this.fetchTenantAssetsAndContents(organizationId);
    return recommendReusableAssets({
      organizationId: org.id,
      assets,
      query,
    });
  }

  async getAssetLineage(organizationId: string, rawAssetId: string) {
    const assetId = idSchema.parse(rawAssetId);
    const asset = await this.db.asset.findFirst({
      where: { id: assetId, organizationId },
      select: {
        id: true,
        name: true,
        kind: true,
        mimeType: true,
        bytes: true,
        width: true,
        height: true,
        duration: true,
        tags: true,
        rightsNote: true,
        createdAt: true,
        archivedAt: true,
      },
    });
    if (!asset) throw new NotFoundException("Asset not found.");

    const [renderInputs, generations, contentRows] = await Promise.all([
      this.db.renderInput.findMany({
        where: {
          assetId,
          render: { organizationId },
        },
        select: {
          render: {
            select: {
              id: true,
              status: true,
              contentId: true,
              contentRevision: true,
              approvedAt: true,
              createdAt: true,
              content: { select: { title: true, status: true } },
            },
          },
        },
        take: 50,
      }),
      this.db.mediaGeneration.findMany({
        where: { assetId, organizationId },
        select: {
          id: true,
          state: true,
          quotedCostUsd: true,
          actualCostUsd: true,
          attachedRevision: true,
          createdAt: true,
          completedAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      this.db.contentItem.findMany({
        where: { organizationId, status: { not: "ARCHIVED" } },
        select: {
          id: true,
          title: true,
          status: true,
          platform: true,
          scenes: true,
        },
        take: 1000,
      }),
    ]);

    const { linksByAsset } = extractContentSceneLinks(
      contentRows.map((c) => ({
        id: c.id,
        title: c.title,
        status: c.status,
        platform: c.platform,
        scenes: c.scenes,
      })),
    );
    const meta = classifyAssetMetadata({
      name: asset.name,
      kind: asset.kind,
      tags: asset.tags,
      rightsNote: asset.rightsNote,
      width: asset.width,
      height: asset.height,
    });

    return {
      readOnly: true,
      organizationId,
      asset: {
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        mimeType: asset.mimeType,
        bytes: asset.bytes,
        width: asset.width,
        height: asset.height,
        duration: asset.duration,
        tags: asset.tags,
        rightsNotePresent: asset.rightsNote.trim().length > 0,
        archived: asset.archivedAt !== null,
        archivedAt: asset.archivedAt ? asset.archivedAt.toISOString() : null,
        createdAt: asset.createdAt.toISOString(),
        provenance: generations.length > 0 ? "AI_GENERATED" : "UPLOADED",
        primaryCategory: meta.primaryCategory,
        detectedCategories: meta.detectedCategories,
        aspectProfile: meta.aspectProfile,
        compatiblePresets: meta.compatiblePresets,
      },
      draftSceneUsage: (linksByAsset.get(assetId) ?? []).slice(0, 50),
      renderUsage: renderInputs
        .map((ri) => ri.render)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((r) => ({
          renderId: r.id,
          status: r.status,
          contentId: r.contentId,
          contentTitle: r.content.title,
          contentStatus: r.content.status,
          contentRevision: r.contentRevision,
          approved: r.approvedAt !== null,
          createdAt: r.createdAt.toISOString(),
        })),
      generationProvenance: generations.map((g) => ({
        id: g.id,
        state: g.state,
        quotedCostUsd: g.quotedCostUsd,
        actualCostUsd: g.actualCostUsd,
        attachedRevision: g.attachedRevision,
        createdAt: g.createdAt.toISOString(),
        completedAt: g.completedAt ? g.completedAt.toISOString() : null,
      })),
    };
  }

  async exportReport(
    organizationId: string,
    actorId: string,
    rawQuery: unknown,
  ) {
    const query = parse(assetExportQuerySchema, rawQuery);
    const { org, assets, contents } =
      await this.fetchTenantAssetsAndContents(organizationId);
    const overview = buildAssetIntelligenceOverview({
      organizationId: org.id,
      organizationName: org.name,
      assets,
      contents,
      query: {
        archived: query.archived,
        category: query.category,
        kind: query.kind,
        provenance: query.provenance,
        skip: query.skip,
        take: query.take,
      },
    });

    const filename = `asset-intelligence-${overview.generatedAt.slice(0, 10)}.${query.format}`;
    const body =
      query.format === "csv"
        ? serializeAssetIntelligenceCsv(overview)
        : JSON.stringify(overview, null, 2);

    await this.db.auditLog.create({
      data: {
        organizationId,
        actorId,
        action: "asset_intelligence.exported",
        detail: {
          format: query.format,
          archived: query.archived,
          itemCount: overview.items.length,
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

@Controller("workspaces/:organizationId/asset-intelligence")
@UseGuards(TenantGuard)
@Roles(...ASSET_INTELLIGENCE_ROLES)
export class AssetIntelligenceController {
  constructor(private service: AssetIntelligenceService) {}

  @Get("overview")
  overview(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getOverview(req.organizationId, query);
  }

  @Get("recommendations")
  recommendations(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.service.getRecommendations(req.organizationId, query);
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

  @Get(":assetId/lineage")
  lineage(@Req() req: AuthedRequest, @Param("assetId") assetId: string) {
    return this.service.getAssetLineage(req.organizationId, assetId);
  }
}
