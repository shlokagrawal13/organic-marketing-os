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
import { Prisma } from "@prisma/client";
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
  recommendReusableAssets,
  serializeAssetIntelligenceCsv,
  type ArchivedAssetWarning,
  type AssetIntelSourceRecord,
  type AssetIntelligenceCoverage,
  type ContentSceneReferenceInput,
  type DraftSceneAssetLink,
  type DuplicateNameGroup,
} from "../../../packages/core/asset-intelligence";

export const DEFAULT_ASSET_INTEL_SCAN_LIMIT = 2000;

export interface AssetIntelScanLimits {
  assetLimit?: number;
  contentLimit?: number;
}

@Injectable()
export class AssetIntelligenceService {
  constructor(private db: Db) {}

  private async fetchTenantAssetsAndContents(
    organizationId: string,
    scanLimits?: AssetIntelScanLimits,
  ) {
    const assetLimit = Math.max(
      1,
      scanLimits?.assetLimit ?? DEFAULT_ASSET_INTEL_SCAN_LIMIT,
    );
    const contentLimit = Math.max(
      1,
      scanLimits?.contentLimit ?? DEFAULT_ASSET_INTEL_SCAN_LIMIT,
    );

    const [
      org,
      assetRows,
      contentRows,
      totalContentsCount,
      sqlSummaryRows,
      archivedWarningRows,
      archivedWarningCountRows,
      dupGroupCountRows,
      dupGroupMemberRows,
    ] = await Promise.all([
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
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: assetLimit + 1,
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
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: contentLimit + 1,
      }),
      this.db.contentItem.count({
        where: { organizationId, status: { not: "ARCHIVED" } },
      }),
      this.db.$queryRaw<
        Array<{
          totalTenantAssets: number;
          activeCount: number;
          archivedCount: number;
          aiGeneratedCount: number;
          uploadedCount: number;
          totalActiveBytes: number;
          totalArchivedBytes: number;
          untaggedActiveCount: number;
          unusedActiveCount: number;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::int AS "totalTenantAssets",
          COUNT(*) FILTER (WHERE a."archivedAt" IS NULL)::int AS "activeCount",
          COUNT(*) FILTER (WHERE a."archivedAt" IS NOT NULL)::int AS "archivedCount",
          COUNT(*) FILTER (
            WHERE a."archivedAt" IS NULL
              AND EXISTS (
                SELECT 1 FROM "MediaGeneration" mg
                WHERE mg."assetId" = a.id AND mg."organizationId" = ${organizationId}
              )
          )::int AS "aiGeneratedCount",
          COUNT(*) FILTER (
            WHERE a."archivedAt" IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM "MediaGeneration" mg
                WHERE mg."assetId" = a.id AND mg."organizationId" = ${organizationId}
              )
          )::int AS "uploadedCount",
          COALESCE(SUM(a.bytes) FILTER (WHERE a."archivedAt" IS NULL), 0)::double precision AS "totalActiveBytes",
          COALESCE(SUM(a.bytes) FILTER (WHERE a."archivedAt" IS NOT NULL), 0)::double precision AS "totalArchivedBytes",
          COUNT(*) FILTER (
            WHERE a."archivedAt" IS NULL
              AND COALESCE(array_length(a.tags, 1), 0) = 0
          )::int AS "untaggedActiveCount",
          COUNT(*) FILTER (
            WHERE a."archivedAt" IS NULL
              AND NOT EXISTS (
                SELECT 1
                FROM "RenderInput" ri
                INNER JOIN "RenderJob" r
                  ON r.id = ri."renderId"
                 AND r."organizationId" = ${organizationId}
                INNER JOIN "ContentItem" rc
                  ON rc.id = r."contentId"
                 AND rc."organizationId" = ${organizationId}
                WHERE ri."assetId" = a.id
              )
              AND NOT EXISTS (
                SELECT 1
                FROM "ContentItem" c
                CROSS JOIN LATERAL jsonb_array_elements(
                  CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
                ) AS t(elem)
                WHERE c."organizationId" = ${organizationId}
                  AND c.status::text <> 'ARCHIVED'
                  AND jsonb_typeof(t.elem) = 'object'
                  AND (
                    t.elem->>'visualAssetId' = a.id
                    OR t.elem->>'audioAssetId' = a.id
                  )
              )
          )::int AS "unusedActiveCount"
        FROM "Asset" a
        WHERE a."organizationId" = ${organizationId}
      `),
      this.db.$queryRaw<
        Array<{
          assetId: string;
          assetName: string;
          contentId: string;
          contentTitle: string;
          contentStatus: string;
          sceneId: string;
          sceneNumber: number;
          field: string;
        }>
      >(Prisma.sql`
        SELECT
          a.id AS "assetId",
          a.name AS "assetName",
          c.id AS "contentId",
          c.title AS "contentTitle",
          c.status::text AS "contentStatus",
          COALESCE(NULLIF(t.elem->>'id', ''), 'scene-' || t.ord::text) AS "sceneId",
          t.ord::int AS "sceneNumber",
          CASE WHEN ref.kind = 'visual' THEN 'visualAssetId' ELSE 'audioAssetId' END AS "field"
        FROM "ContentItem" c
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS t(elem, ord)
        CROSS JOIN LATERAL (
          VALUES
            ('visual', t.elem->>'visualAssetId'),
            ('audio', t.elem->>'audioAssetId')
        ) AS ref(kind, asset_id)
        INNER JOIN "Asset" a
          ON a.id = ref.asset_id
         AND a."organizationId" = ${organizationId}
         AND a."archivedAt" IS NOT NULL
        WHERE c."organizationId" = ${organizationId}
          AND c.status::text <> 'ARCHIVED'
          AND jsonb_typeof(t.elem) = 'object'
          AND ref.asset_id IS NOT NULL
          AND ref.asset_id <> ''
        ORDER BY c."updatedAt" DESC, c.id ASC, t.ord ASC
        LIMIT 20
      `),
      this.db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS "count"
        FROM "ContentItem" c
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
        ) AS t(elem)
        CROSS JOIN LATERAL (
          VALUES (t.elem->>'visualAssetId'), (t.elem->>'audioAssetId')
        ) AS ref(asset_id)
        INNER JOIN "Asset" a
          ON a.id = ref.asset_id
         AND a."organizationId" = ${organizationId}
         AND a."archivedAt" IS NOT NULL
        WHERE c."organizationId" = ${organizationId}
          AND c.status::text <> 'ARCHIVED'
          AND jsonb_typeof(t.elem) = 'object'
          AND ref.asset_id IS NOT NULL
          AND ref.asset_id <> ''
      `),
      this.db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS "count"
        FROM (
          SELECT LOWER(BTRIM(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) AS norm
          FROM "Asset"
          WHERE "organizationId" = ${organizationId}
          GROUP BY 1
          HAVING COUNT(*) > 1
        ) dup
      `),
      this.db.$queryRaw<
        Array<{
          normalizedName: string;
          id: string;
          name: string;
          kind: "IMAGE" | "VIDEO" | "AUDIO";
          archived: boolean;
        }>
      >(Prisma.sql`
        WITH dup_norms AS (
          SELECT
            LOWER(BTRIM(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) AS norm,
            COUNT(*)::int AS cnt
          FROM "Asset"
          WHERE "organizationId" = ${organizationId}
          GROUP BY 1
          HAVING COUNT(*) > 1
          ORDER BY cnt DESC, norm ASC
          LIMIT 15
        )
        SELECT
          d.norm AS "normalizedName",
          a.id AS "id",
          a.name AS "name",
          a.kind::text AS "kind",
          (a."archivedAt" IS NOT NULL) AS "archived"
        FROM "Asset" a
        INNER JOIN dup_norms d
          ON LOWER(BTRIM(regexp_replace(a.name, '[[:space:]]+', ' ', 'g'))) = d.norm
        WHERE a."organizationId" = ${organizationId}
        ORDER BY d.cnt DESC, d.norm ASC, a."createdAt" DESC, a.id ASC
      `),
    ]);

    if (!org) throw new NotFoundException("Workspace not found.");

    const assetsTruncated = assetRows.length > assetLimit;
    const contentsTruncated = contentRows.length > contentLimit;
    const boundedAssetRows = assetsTruncated
      ? assetRows.slice(0, assetLimit)
      : assetRows;
    const boundedContentRows = contentsTruncated
      ? contentRows.slice(0, contentLimit)
      : contentRows;

    const evaluatedAssetIds = boundedAssetRows.map((a) => a.id);
    const generationCountByAsset = new Map<string, number>();
    const renderCountByAsset = new Map<string, number>();
    const draftSceneCountByAsset = new Map<string, number>();

    if (evaluatedAssetIds.length > 0) {
      const [genCounts, renderCounts, draftCounts] = await Promise.all([
        this.db.$queryRaw<Array<{ assetId: string; count: number }>>(Prisma.sql`
          SELECT "assetId", COUNT(*)::int AS "count"
          FROM "MediaGeneration"
          WHERE "organizationId" = ${organizationId}
            AND "assetId" IN (${Prisma.join(evaluatedAssetIds)})
          GROUP BY "assetId"
        `),
        this.db.$queryRaw<Array<{ assetId: string; count: number }>>(Prisma.sql`
          SELECT ri."assetId", COUNT(*)::int AS "count"
          FROM "RenderInput" ri
          INNER JOIN "RenderJob" r
            ON r.id = ri."renderId"
           AND r."organizationId" = ${organizationId}
          INNER JOIN "ContentItem" rc
            ON rc.id = r."contentId"
           AND rc."organizationId" = ${organizationId}
          WHERE ri."assetId" IN (${Prisma.join(evaluatedAssetIds)})
          GROUP BY ri."assetId"
        `),
        this.db.$queryRaw<Array<{ assetId: string; count: number }>>(Prisma.sql`
          SELECT ref.asset_id AS "assetId", COUNT(*)::int AS "count"
          FROM "ContentItem" c
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
          ) AS t(elem)
          CROSS JOIN LATERAL (
            VALUES (t.elem->>'visualAssetId'), (t.elem->>'audioAssetId')
          ) AS ref(asset_id)
          WHERE c."organizationId" = ${organizationId}
            AND c.status::text <> 'ARCHIVED'
            AND jsonb_typeof(t.elem) = 'object'
            AND ref.asset_id IN (${Prisma.join(evaluatedAssetIds)})
          GROUP BY ref.asset_id
        `),
      ]);
      for (const row of genCounts)
        generationCountByAsset.set(row.assetId, row.count);
      for (const row of renderCounts)
        renderCountByAsset.set(row.assetId, row.count);
      for (const row of draftCounts)
        draftSceneCountByAsset.set(row.assetId, row.count);
    }

    const sqlSummary = sqlSummaryRows[0] ?? {
      totalTenantAssets: boundedAssetRows.length,
      activeCount: 0,
      archivedCount: 0,
      aiGeneratedCount: 0,
      uploadedCount: 0,
      totalActiveBytes: 0,
      totalArchivedBytes: 0,
      untaggedActiveCount: 0,
      unusedActiveCount: 0,
    };

    const dupGroupMap = new Map<string, DuplicateNameGroup>();
    for (const row of dupGroupMemberRows) {
      const group = dupGroupMap.get(row.normalizedName) ?? {
        normalizedName: row.normalizedName,
        count: 0,
        assets: [],
      };
      group.count += 1;
      group.assets.push({
        id: row.id,
        name: row.name,
        kind: row.kind,
        archived: row.archived,
      });
      dupGroupMap.set(row.normalizedName, group);
    }

    const archivedWarnings: ArchivedAssetWarning[] = archivedWarningRows.map(
      (w) => ({
        assetId: w.assetId,
        assetName: w.assetName,
        contentId: w.contentId,
        contentTitle: w.contentTitle,
        contentStatus: w.contentStatus,
        sceneId: w.sceneId,
        sceneNumber: w.sceneNumber,
        field: w.field === "audioAssetId" ? "audioAssetId" : "visualAssetId",
      }),
    );

    const complete = !assetsTruncated && !contentsTruncated;
    const coverageParts: string[] = [];
    if (assetsTruncated) {
      coverageParts.push(
        `category breakdown and table/reuse scan inspected newest ${boundedAssetRows.length} of ${sqlSummary.totalTenantAssets} workspace assets`,
      );
    }
    if (contentsTruncated) {
      coverageParts.push(
        `draft scene link scan loaded newest ${boundedContentRows.length} of ${totalContentsCount} non-archived drafts`,
      );
    }
    const disclosure =
      coverageParts.length > 0
        ? `Partial scan notice: ${coverageParts.join("; ")}. Summary counts, unused-asset detection, duplicate groups, and archived-in-draft warnings reflect full workspace SQL totals across all ${sqlSummary.totalTenantAssets} assets and ${totalContentsCount} drafts.`
        : null;

    const coverage: AssetIntelligenceCoverage = {
      complete,
      assetsComplete: !assetsTruncated,
      contentsComplete: !contentsTruncated,
      evaluatedAssets: boundedAssetRows.length,
      totalTenantAssets: sqlSummary.totalTenantAssets,
      evaluatedContents: boundedContentRows.length,
      totalTenantContents: totalContentsCount,
      summaryExactAcrossAllAssets: true,
      warningsExactAcrossAllAssets: true,
      disclosure,
    };

    const assets: AssetIntelSourceRecord[] = boundedAssetRows.map((a) => ({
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
      generationCount: generationCountByAsset.get(a.id) ?? 0,
      renderUsageCount: renderCountByAsset.get(a.id) ?? 0,
    }));

    const contents: ContentSceneReferenceInput[] = boundedContentRows.map(
      (c) => ({
        id: c.id,
        title: c.title,
        status: c.status,
        platform: c.platform,
        scenes: c.scenes,
      }),
    );

    return {
      org,
      assets,
      contents,
      coverage,
      fullMetrics: {
        summary: {
          activeCount: sqlSummary.activeCount,
          archivedCount: sqlSummary.archivedCount,
          uploadedCount: sqlSummary.uploadedCount,
          aiGeneratedCount: sqlSummary.aiGeneratedCount,
          totalActiveBytes: Number(sqlSummary.totalActiveBytes ?? 0),
          totalArchivedBytes: Number(sqlSummary.totalArchivedBytes ?? 0),
          untaggedActiveCount: sqlSummary.untaggedActiveCount,
          unusedActiveCount: sqlSummary.unusedActiveCount,
          duplicateNameGroupsCount: dupGroupCountRows[0]?.count ?? 0,
          archivedInActiveDraftsCount: archivedWarningCountRows[0]?.count ?? 0,
        },
        archivedReferencedInDrafts: archivedWarnings,
        duplicateFilenameGroups: [...dupGroupMap.values()],
        draftSceneUsageCountByAsset: draftSceneCountByAsset,
      },
    };
  }

  async getOverview(
    organizationId: string,
    rawQuery: unknown,
    scanLimits?: AssetIntelScanLimits,
  ) {
    const query = parse(assetOverviewQuerySchema, rawQuery);
    const { org, assets, contents, coverage, fullMetrics } =
      await this.fetchTenantAssetsAndContents(organizationId, scanLimits);
    return buildAssetIntelligenceOverview({
      organizationId: org.id,
      organizationName: org.name,
      assets,
      contents,
      query,
      coverage,
      fullMetrics,
    });
  }

  async getRecommendations(
    organizationId: string,
    rawQuery: unknown,
    scanLimits?: AssetIntelScanLimits,
  ) {
    const query = parse(assetRecommendQuerySchema, rawQuery);
    const { org, assets, coverage } = await this.fetchTenantAssetsAndContents(
      organizationId,
      scanLimits,
    );
    return recommendReusableAssets({
      organizationId: org.id,
      assets,
      query,
      coverage: {
        complete: coverage.assetsComplete,
        evaluatedAssets: coverage.evaluatedAssets,
        totalTenantAssets: coverage.totalTenantAssets,
        disclosure: coverage.assetsComplete
          ? null
          : `Reuse search evaluated newest ${coverage.evaluatedAssets} of ${coverage.totalTenantAssets} workspace assets; older matching assets beyond the scan limit are not included.`,
      },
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

    const [
      renderInputs,
      renderUsageTotalCount,
      generations,
      generationTotalCount,
      draftSceneLinks,
      draftSceneCountRows,
    ] = await Promise.all([
      this.db.renderInput.findMany({
        where: {
          assetId,
          render: {
            organizationId,
            content: { organizationId },
          },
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
              content: {
                select: { organizationId: true, title: true, status: true },
              },
            },
          },
        },
        orderBy: [{ render: { createdAt: "desc" } }, { renderId: "asc" }],
        take: 50,
      }),
      this.db.renderInput.count({
        where: {
          assetId,
          render: {
            organizationId,
            content: { organizationId },
          },
        },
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
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 20,
      }),
      this.db.mediaGeneration.count({
        where: { assetId, organizationId },
      }),
      this.db.$queryRaw<
        Array<{
          contentId: string;
          contentTitle: string;
          contentStatus: string;
          platform: string;
          sceneId: string;
          sceneNumber: number;
          field: string;
          assetId: string;
        }>
      >(Prisma.sql`
        SELECT
          c.id AS "contentId",
          c.title AS "contentTitle",
          c.status::text AS "contentStatus",
          c.platform AS "platform",
          COALESCE(NULLIF(t.elem->>'id', ''), 'scene-' || t.ord::text) AS "sceneId",
          t.ord::int AS "sceneNumber",
          CASE WHEN ref.kind = 'visual' THEN 'visualAssetId' ELSE 'audioAssetId' END AS "field",
          ref.asset_id AS "assetId"
        FROM "ContentItem" c
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS t(elem, ord)
        CROSS JOIN LATERAL (
          VALUES
            ('visual', t.elem->>'visualAssetId'),
            ('audio', t.elem->>'audioAssetId')
        ) AS ref(kind, asset_id)
        WHERE c."organizationId" = ${organizationId}
          AND c.status::text <> 'ARCHIVED'
          AND jsonb_typeof(t.elem) = 'object'
          AND ref.asset_id = ${assetId}
        ORDER BY c."updatedAt" DESC, c.id ASC, t.ord ASC
        LIMIT 50
      `),
      this.db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
        SELECT COUNT(*)::int AS "count"
        FROM "ContentItem" c
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(c.scenes) = 'array' THEN c.scenes ELSE '[]'::jsonb END
        ) AS t(elem)
        CROSS JOIN LATERAL (
          VALUES (t.elem->>'visualAssetId'), (t.elem->>'audioAssetId')
        ) AS ref(asset_id)
        WHERE c."organizationId" = ${organizationId}
          AND c.status::text <> 'ARCHIVED'
          AND jsonb_typeof(t.elem) = 'object'
          AND ref.asset_id = ${assetId}
      `),
    ]);

    const draftSceneUsage: DraftSceneAssetLink[] = draftSceneLinks.map((d) => ({
      contentId: d.contentId,
      contentTitle: d.contentTitle,
      contentStatus: d.contentStatus,
      platform: d.platform,
      sceneId: d.sceneId,
      sceneNumber: d.sceneNumber,
      field: d.field === "audioAssetId" ? "audioAssetId" : "visualAssetId",
      assetId: d.assetId,
    }));
    const draftSceneTotalCount = draftSceneCountRows[0]?.count ?? 0;

    const scopedRenderUsage = renderInputs
      .map((ri) => ri.render)
      .filter((r) => r.content.organizationId === organizationId)
      .map((r) => ({
        renderId: r.id,
        status: r.status,
        contentId: r.contentId,
        contentTitle: r.content.title,
        contentStatus: r.content.status,
        contentRevision: r.contentRevision,
        approved: r.approvedAt !== null,
        createdAt: r.createdAt.toISOString(),
      }));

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
        provenance: generationTotalCount > 0 ? "AI_GENERATED" : "UPLOADED",
        primaryCategory: meta.primaryCategory,
        detectedCategories: meta.detectedCategories,
        aspectProfile: meta.aspectProfile,
        compatiblePresets: meta.compatiblePresets,
      },
      usageTotals: {
        draftSceneCount: draftSceneTotalCount,
        draftSceneTruncated: draftSceneTotalCount > draftSceneUsage.length,
        renderUsageCount: renderUsageTotalCount,
        renderUsageTruncated: renderUsageTotalCount > scopedRenderUsage.length,
        generationCount: generationTotalCount,
        generationTruncated: generationTotalCount > generations.length,
      },
      draftSceneUsage,
      renderUsage: scopedRenderUsage,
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
    scanLimits?: AssetIntelScanLimits,
  ) {
    const query = parse(assetExportQuerySchema, rawQuery);
    const { org, assets, contents, coverage, fullMetrics } =
      await this.fetchTenantAssetsAndContents(organizationId, scanLimits);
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
      coverage,
      fullMetrics,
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
