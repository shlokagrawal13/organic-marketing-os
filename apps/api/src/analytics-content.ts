import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Db, parse } from "./common";
import {
  ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
  ANALYTICS_CONTENT_MAX_GROUPS,
  ANALYTICS_CONTENT_UNKNOWN_KEY,
  ANALYTICS_CONTENT_UNKNOWN_LABEL,
  CONTENT_OUTCOME_DEFINITION,
  analyticsContentOutcomesQuerySchema,
  buildContentOutcomeBucket,
  compareContentOutcomeMetric,
  findForbiddenContentOutcomeFields,
  resolveContentOutcomeWindow,
  type ContentOutcomeGroup,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
} from "../../../packages/core/analytics-content";

type RawGroupRow = {
  isUnknownPlatform: boolean;
  normPlatform: string;
  isUnknownFormat: boolean;
  normFormat: string;
  currTotal: number;
  currDraft: number;
  currReview: number;
  currApproved: number;
  currArchived: number;
  prevTotal: number;
  prevDraft: number;
  prevReview: number;
  prevApproved: number;
  prevArchived: number;
};

type RawTotalRow = {
  totalGroupCount: number;
  currTotal: number;
  currDraft: number;
  currReview: number;
  currApproved: number;
  currArchived: number;
  prevTotal: number;
  prevDraft: number;
  prevReview: number;
  prevApproved: number;
  prevArchived: number;
};

function buildContentDateWhereSql(
  startAt: Date | null,
  endAt: Date | null,
): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (startAt) {
    const startIso = startAt.toISOString();
    parts.push(
      Prisma.sql`AND c."createdAt" >= (${startIso}::timestamptz AT TIME ZONE 'UTC')`,
    );
  }
  if (endAt) {
    const endIso = endAt.toISOString();
    parts.push(
      Prisma.sql`AND c."createdAt" <= (${endIso}::timestamptz AT TIME ZONE 'UTC')`,
    );
  }
  return parts.length > 0 ? Prisma.join(parts, " ") : Prisma.empty;
}

@Injectable()
export class AnalyticsContentService {
  constructor(private db: Db) {}

  async queryOutcomesInTx(
    tx: Prisma.TransactionClient,
    organizationId: string,
    query: {
      startDate?: string;
      endDate?: string;
      campaignId?: string;
      comparePrevious?: "true" | "false";
    },
    limit: number,
  ): Promise<ContentOutcomesResponse> {
    let campaignName: string | null = null;
    if (query.campaignId) {
      const camp = await tx.campaign.findFirst({
        where: { id: query.campaignId, organizationId },
        select: { id: true, name: true },
      });
      if (!camp) {
        throw new NotFoundException("Campaign not found.");
      }
      campaignName = camp.name;
    }

    const resolved = resolveContentOutcomeWindow(query);
    const currDateSql = buildContentDateWhereSql(
      resolved.startAt,
      resolved.endAt,
    );
    const campaignSql = query.campaignId
      ? Prisma.sql`AND c."campaignId" = ${query.campaignId} AND cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}`
      : Prisma.sql`AND (c."campaignId" IS NULL OR (cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}))`;

    const currGroupedCte = Prisma.sql`
      SELECT
        (NULLIF(BTRIM(c.platform), '') IS NULL) AS "isUnknownPlatform",
        COALESCE(NULLIF(BTRIM(c.platform), ''), ${ANALYTICS_CONTENT_UNKNOWN_KEY}) AS "normPlatform",
        (NULLIF(BTRIM(c.format), '') IS NULL) AS "isUnknownFormat",
        COALESCE(NULLIF(BTRIM(c.format), ''), ${ANALYTICS_CONTENT_UNKNOWN_KEY}) AS "normFormat",
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE c.status = 'DRAFT')::int AS draft,
        COUNT(*) FILTER (WHERE c.status = 'REVIEW')::int AS review,
        COUNT(*) FILTER (WHERE c.status = 'APPROVED')::int AS approved,
        COUNT(*) FILTER (WHERE c.status = 'ARCHIVED')::int AS archived
      FROM "ContentItem" c
      LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
      WHERE c."organizationId" = ${organizationId}
        ${currDateSql}
        ${campaignSql}
      GROUP BY 1, 2, 3, 4
    `;

    const prevDateSql = resolved.previousWindow
      ? buildContentDateWhereSql(
          resolved.previousWindow.startAt,
          resolved.previousWindow.endAt,
        )
      : Prisma.sql`AND FALSE`;

    const prevGroupedCte = Prisma.sql`
      SELECT
        (NULLIF(BTRIM(c.platform), '') IS NULL) AS "isUnknownPlatform",
        COALESCE(NULLIF(BTRIM(c.platform), ''), ${ANALYTICS_CONTENT_UNKNOWN_KEY}) AS "normPlatform",
        (NULLIF(BTRIM(c.format), '') IS NULL) AS "isUnknownFormat",
        COALESCE(NULLIF(BTRIM(c.format), ''), ${ANALYTICS_CONTENT_UNKNOWN_KEY}) AS "normFormat",
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE c.status = 'DRAFT')::int AS draft,
        COUNT(*) FILTER (WHERE c.status = 'REVIEW')::int AS review,
        COUNT(*) FILTER (WHERE c.status = 'APPROVED')::int AS approved,
        COUNT(*) FILTER (WHERE c.status = 'ARCHIVED')::int AS archived
      FROM "ContentItem" c
      LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
      WHERE c."organizationId" = ${organizationId}
        ${prevDateSql}
        ${campaignSql}
      GROUP BY 1, 2, 3, 4
    `;

    const combinedCte = Prisma.sql`
      WITH curr AS (${currGroupedCte}),
      prev AS (${prevGroupedCte}),
      combined AS (
        SELECT
          COALESCE(curr."isUnknownPlatform", prev."isUnknownPlatform") AS "isUnknownPlatform",
          COALESCE(curr."normPlatform", prev."normPlatform") AS "normPlatform",
          COALESCE(curr."isUnknownFormat", prev."isUnknownFormat") AS "isUnknownFormat",
          COALESCE(curr."normFormat", prev."normFormat") AS "normFormat",
          COALESCE(curr.total, 0)::int AS "currTotal",
          COALESCE(curr.draft, 0)::int AS "currDraft",
          COALESCE(curr.review, 0)::int AS "currReview",
          COALESCE(curr.approved, 0)::int AS "currApproved",
          COALESCE(curr.archived, 0)::int AS "currArchived",
          COALESCE(prev.total, 0)::int AS "prevTotal",
          COALESCE(prev.draft, 0)::int AS "prevDraft",
          COALESCE(prev.review, 0)::int AS "prevReview",
          COALESCE(prev.approved, 0)::int AS "prevApproved",
          COALESCE(prev.archived, 0)::int AS "prevArchived"
        FROM curr
        FULL OUTER JOIN prev
          ON curr."isUnknownPlatform" = prev."isUnknownPlatform"
          AND curr."normPlatform" = prev."normPlatform"
          AND curr."isUnknownFormat" = prev."isUnknownFormat"
          AND curr."normFormat" = prev."normFormat"
      )
    `;

    const [totalsRows, groupRows, excludedCurrRows, excludedPrevRows] =
      await Promise.all([
        tx.$queryRaw<RawTotalRow[]>`
          ${combinedCte}
          SELECT
            COUNT(*)::int AS "totalGroupCount",
            COALESCE(SUM("currTotal"), 0)::int AS "currTotal",
            COALESCE(SUM("currDraft"), 0)::int AS "currDraft",
            COALESCE(SUM("currReview"), 0)::int AS "currReview",
            COALESCE(SUM("currApproved"), 0)::int AS "currApproved",
            COALESCE(SUM("currArchived"), 0)::int AS "currArchived",
            COALESCE(SUM("prevTotal"), 0)::int AS "prevTotal",
            COALESCE(SUM("prevDraft"), 0)::int AS "prevDraft",
            COALESCE(SUM("prevReview"), 0)::int AS "prevReview",
            COALESCE(SUM("prevApproved"), 0)::int AS "prevApproved",
            COALESCE(SUM("prevArchived"), 0)::int AS "prevArchived"
          FROM combined
        `,
        tx.$queryRaw<RawGroupRow[]>`
          ${combinedCte}
          SELECT
            "isUnknownPlatform",
            "normPlatform",
            "isUnknownFormat",
            "normFormat",
            "currTotal",
            "currDraft",
            "currReview",
            "currApproved",
            "currArchived",
            "prevTotal",
            "prevDraft",
            "prevReview",
            "prevApproved",
            "prevArchived"
          FROM combined
          ORDER BY
            "currTotal" DESC,
            "prevTotal" DESC,
            "isUnknownPlatform" ASC,
            "normPlatform" COLLATE "C" ASC,
            "isUnknownFormat" ASC,
            "normFormat" COLLATE "C" ASC
          LIMIT ${limit}
        `,
        tx.$queryRaw<Array<{ count: number }>>`
          SELECT COUNT(*)::int AS count
          FROM "ContentItem" c
          LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
          WHERE c."organizationId" = ${organizationId}
            ${currDateSql}
            AND c."campaignId" IS NOT NULL
            AND (cam.id IS NULL OR cam."organizationId" <> ${organizationId})
        `,
        resolved.previousWindow
          ? tx.$queryRaw<Array<{ count: number }>>`
              SELECT COUNT(*)::int AS count
              FROM "ContentItem" c
              LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
              WHERE c."organizationId" = ${organizationId}
                ${prevDateSql}
                AND c."campaignId" IS NOT NULL
                AND (cam.id IS NULL OR cam."organizationId" <> ${organizationId})
            `
          : Promise.resolve(null),
      ]);

    const t = totalsRows[0];
    const totalGroupCount = Number(t?.totalGroupCount ?? 0);
    const currentTotals = buildContentOutcomeBucket({
      DRAFT: Number(t?.currDraft ?? 0),
      REVIEW: Number(t?.currReview ?? 0),
      APPROVED: Number(t?.currApproved ?? 0),
      ARCHIVED: Number(t?.currArchived ?? 0),
    });
    const previousTotals = resolved.comparisonAvailable
      ? buildContentOutcomeBucket({
          DRAFT: Number(t?.prevDraft ?? 0),
          REVIEW: Number(t?.prevReview ?? 0),
          APPROVED: Number(t?.prevApproved ?? 0),
          ARCHIVED: Number(t?.prevArchived ?? 0),
        })
      : null;

    const groups: ContentOutcomeGroup[] = groupRows.map((row) => {
      const currBucket = buildContentOutcomeBucket({
        DRAFT: Number(row.currDraft),
        REVIEW: Number(row.currReview),
        APPROVED: Number(row.currApproved),
        ARCHIVED: Number(row.currArchived),
      });
      const prevBucket = resolved.comparisonAvailable
        ? buildContentOutcomeBucket({
            DRAFT: Number(row.prevDraft),
            REVIEW: Number(row.prevReview),
            APPROVED: Number(row.prevApproved),
            ARCHIVED: Number(row.prevArchived),
          })
        : null;
      const presence: ContentOutcomePresence = !resolved.comparisonAvailable
        ? "COMPARISON_UNAVAILABLE"
        : currBucket.total > 0 && (prevBucket?.total ?? 0) > 0
          ? "BOTH"
          : currBucket.total > 0
            ? "CURRENT_ONLY"
            : "PREVIOUS_ONLY";
      return {
        platform: row.normPlatform,
        format: row.normFormat,
        platformLabel: row.isUnknownPlatform
          ? ANALYTICS_CONTENT_UNKNOWN_LABEL
          : row.normPlatform,
        formatLabel: row.isUnknownFormat
          ? ANALYTICS_CONTENT_UNKNOWN_LABEL
          : row.normFormat,
        isUnknownPlatform: Boolean(row.isUnknownPlatform),
        isUnknownFormat: Boolean(row.isUnknownFormat),
        presence,
        current: currBucket,
        previous: prevBucket,
        comparison: prevBucket
          ? {
              total: compareContentOutcomeMetric(
                currBucket.total,
                prevBucket.total,
              ),
              approved: compareContentOutcomeMetric(
                currBucket.byStatus.APPROVED,
                prevBucket.byStatus.APPROVED,
              ),
            }
          : null,
      };
    });

    const returnedCurrSum = groups.reduce((acc, g) => acc + g.current.total, 0);
    const returnedPrevSum = previousTotals
      ? groups.reduce((acc, g) => acc + (g.previous?.total ?? 0), 0)
      : null;
    const omittedGroupCount = Math.max(0, totalGroupCount - groups.length);
    const omittedCurrentItemCount = currentTotals.total - returnedCurrSum;
    const omittedPreviousItemCount =
      previousTotals && returnedPrevSum !== null
        ? previousTotals.total - returnedPrevSum
        : null;

    const statusSumsMatchTotal =
      currentTotals.byStatus.DRAFT +
        currentTotals.byStatus.REVIEW +
        currentTotals.byStatus.APPROVED +
        currentTotals.byStatus.ARCHIVED ===
        currentTotals.total &&
      (previousTotals === null ||
        previousTotals.byStatus.DRAFT +
          previousTotals.byStatus.REVIEW +
          previousTotals.byStatus.APPROVED +
          previousTotals.byStatus.ARCHIVED ===
          previousTotals.total);
    const totalsMatchGroupsOrOmitted =
      omittedCurrentItemCount >= 0 &&
      returnedCurrSum + omittedCurrentItemCount === currentTotals.total &&
      (previousTotals === null ||
        (omittedPreviousItemCount !== null &&
          omittedPreviousItemCount >= 0 &&
          (returnedPrevSum ?? 0) + omittedPreviousItemCount ===
            previousTotals.total));
    const approvalRatesConsistent = groups.every(
      (g) =>
        g.current.activeDenominator ===
          g.current.total - g.current.byStatus.ARCHIVED &&
        (g.previous === null ||
          g.previous.activeDenominator ===
            g.previous.total - g.previous.byStatus.ARCHIVED),
    );

    const response: ContentOutcomesResponse = {
      organizationId,
      readOnly: true,
      externalAnalyticsAvailable: false,
      definition: CONTENT_OUTCOME_DEFINITION,
      window: {
        startDate: query.startDate ?? null,
        endDate: query.endDate ?? null,
        windowSource: resolved.windowSource,
        dayCount: resolved.dayCount,
      },
      previousWindow: resolved.previousWindow
        ? {
            startDate: resolved.previousWindow.startAt.toISOString(),
            endDate: resolved.previousWindow.endAt.toISOString(),
            dayCount: resolved.previousWindow.dayCount,
          }
        : null,
      comparisonAvailable: resolved.comparisonAvailable,
      filters: {
        campaignId: query.campaignId ?? null,
        campaignName,
      },
      totals: {
        current: currentTotals,
        previous: previousTotals,
        comparison: previousTotals
          ? {
              total: compareContentOutcomeMetric(
                currentTotals.total,
                previousTotals.total,
              ),
              approved: compareContentOutcomeMetric(
                currentTotals.byStatus.APPROVED,
                previousTotals.byStatus.APPROVED,
              ),
            }
          : null,
      },
      groups,
      dataQuality: {
        totalGroupCount,
        returnedGroupCount: groups.length,
        omittedGroupCount,
        groupsTruncated: totalGroupCount > groups.length,
        omittedCurrentItemCount,
        omittedPreviousItemCount,
        foreignOrMissingCampaignExcluded: Number(
          excludedCurrRows[0]?.count ?? 0,
        ),
        previousForeignOrMissingCampaignExcluded: excludedPrevRows
          ? Number(excludedPrevRows[0]?.count ?? 0)
          : null,
        maxGroups: ANALYTICS_CONTENT_MAX_GROUPS,
        maxExportGroups: ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
      },
      reconciliation: {
        statusSumsMatchTotal,
        totalsMatchGroupsOrOmitted,
        approvalRatesConsistent,
      },
      provenance: {
        source: "PostgreSQL ContentItem table (single-count aggregation)",
        cohortTimestampField: "ContentItem.createdAt (UTC)",
        statusSemantics: "CURRENT_WORKFLOW_STATUS",
        snapshotReadAt: new Date().toISOString(),
      },
    };

    const leaked = findForbiddenContentOutcomeFields(response);
    if (leaked.length > 0) {
      throw new BadRequestException(
        `Content outcomes unexpectedly contained disallowed fields.`,
      );
    }

    return response;
  }

  async getOutcomes(organizationId: string, rawQuery: unknown) {
    const query = parse(analyticsContentOutcomesQuerySchema, rawQuery);
    const limit = Math.min(query.limit, ANALYTICS_CONTENT_MAX_GROUPS);
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return this.queryOutcomesInTx(tx, organizationId, query, limit);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
