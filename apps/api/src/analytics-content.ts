import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Prisma } from "@prisma/client";
import { Db, idSchema, parse } from "./common";
import {
  ANALYTICS_CONTENT_CURSOR_TTL_MS,
  ANALYTICS_CONTENT_MAX_DETAIL_INTENTS,
  ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
  ANALYTICS_CONTENT_MAX_GROUPS,
  ANALYTICS_CONTENT_UNKNOWN_KEY,
  ANALYTICS_CONTENT_UNKNOWN_LABEL,
  CONTENT_OUTCOME_DEFINITION,
  analyticsContentDetailQuerySchema,
  analyticsContentExportQuerySchema,
  analyticsContentItemsQuerySchema,
  analyticsContentOutcomesQuerySchema,
  buildContentOutcomeBucket,
  buildContentOutcomesExportJson,
  compareContentOutcomeMetric,
  findForbiddenContentOutcomeFields,
  resolveContentOutcomeWindow,
  serializeContentOutcomesCsv,
  type ContentItemOutcomesDetailResponse,
  type ContentOutcomeEvidenceCounts,
  type ContentOutcomeGroup,
  type ContentOutcomeGroupItem,
  type ContentOutcomeIntentRecord,
  type ContentOutcomeItemsResponse,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
  type PublicationEvidenceCategory,
} from "../../../packages/core/analytics-content";
import { sanitizePublicationOutcomeCode } from "../../../packages/core/analytics";

const EPHEMERAL_CURSOR_SECRET = randomBytes(32).toString("hex");

function defaultCursorSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.ENCRYPTION_KEY ||
    EPHEMERAL_CURSOR_SECRET
  );
}

type CursorPayload = {
  v: 1;
  org: string;
  fh: string;
  id: string;
  exp: number;
};

export class ContentOutcomeCursorCodec {
  constructor(private readonly secret: string = defaultCursorSecret()) {}

  encode(
    input: { organizationId: string; filterHash: string; id: string },
    nowMs = Date.now(),
    ttlMs = ANALYTICS_CONTENT_CURSOR_TTL_MS,
  ): string {
    const payload: CursorPayload = {
      v: 1,
      org: input.organizationId,
      fh: input.filterHash,
      id: input.id,
      exp: nowMs + ttlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
    );
    const sigB64 = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest("base64url");
    return `${payloadB64}.${sigB64}`;
  }

  decode(
    token: string,
    expectedOrg: string,
    expectedFilterHash: string,
    nowMs = Date.now(),
  ): { id: string } {
    const invalid = () =>
      new BadRequestException(
        "Cursor is invalid or does not match the current filters.",
      );
    const dot = token.indexOf(".");
    if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) throw invalid();
    const payloadB64 = token.slice(0, dot);
    const sigB64 = token.slice(dot + 1);
    if (!payloadB64 || !sigB64) throw invalid();

    const expectedSig = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest();
    let actualSig: Buffer;
    try {
      actualSig = Buffer.from(sigB64, "base64url");
    } catch {
      throw invalid();
    }
    if (
      actualSig.length !== expectedSig.length ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      throw invalid();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(
        Buffer.from(payloadB64, "base64url").toString("utf8"),
      );
    } catch {
      throw invalid();
    }
    if (!parsed || typeof parsed !== "object") throw invalid();
    const obj = parsed as Partial<CursorPayload>;
    if (
      obj.v !== 1 ||
      typeof obj.org !== "string" ||
      typeof obj.fh !== "string" ||
      typeof obj.id !== "string" ||
      typeof obj.exp !== "number" ||
      !Number.isFinite(obj.exp) ||
      !idSchema.safeParse(obj.id).success
    ) {
      throw invalid();
    }
    if (obj.org !== expectedOrg || obj.fh !== expectedFilterHash) {
      throw invalid();
    }
    if (obj.exp <= nowMs) {
      throw new BadRequestException(
        "Cursor has expired. Reload the list from the first page.",
      );
    }
    return { id: obj.id };
  }
}

function hashItemFilters(parts: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 32);
}

function classifyEvidenceCategory(
  attemptStatus: string | null,
): PublicationEvidenceCategory {
  if (!attemptStatus) return "ABSENT";
  if (attemptStatus === "CONFIRMED") return "CONFIRMED";
  if (attemptStatus === "REJECTED" || attemptStatus === "BLOCKED") {
    return "FAILED";
  }
  return "UNCERTAIN";
}

function emptyEvidenceCounts(): ContentOutcomeEvidenceCounts {
  return { total: 0, confirmed: 0, failed: 0, uncertain: 0, absent: 0 };
}

function incrementEvidenceCounts(
  bucket: ContentOutcomeEvidenceCounts,
  category: PublicationEvidenceCategory,
) {
  bucket.total += 1;
  if (category === "CONFIRMED") bucket.confirmed += 1;
  else if (category === "FAILED") bucket.failed += 1;
  else if (category === "UNCERTAIN") bucket.uncertain += 1;
  else bucket.absent += 1;
}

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

  async listGroupItems(
    organizationId: string,
    rawQuery: unknown,
    opts?: { nowMs?: number; cursorTtlMs?: number },
  ): Promise<ContentOutcomeItemsResponse> {
    const query = parse(analyticsContentItemsQuerySchema, rawQuery);
    const nowMs = opts?.nowMs ?? Date.now();
    const cursorTtlMs = opts?.cursorTtlMs ?? ANALYTICS_CONTENT_CURSOR_TTL_MS;
    const codec = new ContentOutcomeCursorCodec();

    const unknownPlatform = query.unknownPlatform === "true";
    const unknownFormat = query.unknownFormat === "true";
    const normPlatform = unknownPlatform ? null : query.platform!.trim();
    const normFormat = unknownFormat ? null : query.format!.trim();

    let rangeStart: Date | null = null;
    let rangeEnd: Date | null = null;
    if (query.period === "previous") {
      const resolved = resolveContentOutcomeWindow({
        startDate: query.startDate,
        endDate: query.endDate,
        comparePrevious: "true",
      });
      if (!resolved.previousWindow) {
        throw new BadRequestException(
          "period=previous requires a bounded UTC window.",
        );
      }
      rangeStart = resolved.previousWindow.startAt;
      rangeEnd = resolved.previousWindow.endAt;
    } else if (query.period === "current") {
      rangeStart = query.startDate ? new Date(query.startDate) : null;
      rangeEnd = query.endDate ? new Date(query.endDate) : null;
    }

    const filterHash = hashItemFilters({
      period: query.period,
      startDate: rangeStart ? rangeStart.toISOString() : null,
      endDate: rangeEnd ? rangeEnd.toISOString() : null,
      campaignId: query.campaignId ?? null,
      unknownPlatform,
      platform: normPlatform,
      unknownFormat,
      format: normFormat,
      status: query.status ?? null,
    });

    const decodedCursor = query.cursor
      ? codec.decode(query.cursor, organizationId, filterHash, nowMs)
      : null;

    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;

        if (query.campaignId) {
          const ownedCampaign = await tx.campaign.findFirst({
            where: { id: query.campaignId, organizationId },
            select: { id: true },
          });
          if (!ownedCampaign) {
            throw new NotFoundException("Campaign not found.");
          }
        }

        const dateSql = buildContentDateWhereSql(rangeStart, rangeEnd);
        const campaignSql = query.campaignId
          ? Prisma.sql`AND c."campaignId" = ${query.campaignId} AND cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}`
          : Prisma.sql`AND (c."campaignId" IS NULL OR (cam.id IS NOT NULL AND cam."organizationId" = ${organizationId}))`;
        const platformSql = unknownPlatform
          ? Prisma.sql`AND NULLIF(BTRIM(c.platform), '') IS NULL`
          : Prisma.sql`AND NULLIF(BTRIM(c.platform), '') = ${normPlatform}`;
        const formatSql = unknownFormat
          ? Prisma.sql`AND NULLIF(BTRIM(c.format), '') IS NULL`
          : Prisma.sql`AND NULLIF(BTRIM(c.format), '') = ${normFormat}`;
        const statusSql = query.status
          ? Prisma.sql`AND c.status::text = ${query.status}`
          : Prisma.empty;

        const baseWhere = Prisma.sql`
          c."organizationId" = ${organizationId}
          ${dateSql}
          ${campaignSql}
          ${platformSql}
          ${formatSql}
          ${statusSql}
        `;

        type RawItemRow = {
          id: string;
          title: string;
          platform: string;
          format: string;
          status: ContentOutcomeGroupItem["status"];
          revision: number;
          campaignId: string | null;
          campaignName: string | null;
          plannedAt: Date | null;
          approvedAt: Date | null;
          createdAt: Date;
          updatedAt: Date;
          intentCount: number;
          confirmedAttemptCount: number;
          failedAttemptCount: number;
          uncertainAttemptCount: number;
          noAttemptIntentCount: number;
          renderSucceededCount: number;
        };

        const validAttemptJoin = Prisma.sql`
          a.id IS NOT NULL
          AND a."organizationId" = ${organizationId}
          AND a."intentId" = i.id
          AND a."contentId" = i."contentId"
          AND a."contentRevision" = i."contentRevision"
        `;

        const selectCols = Prisma.sql`
          c.id AS id,
          c.title AS title,
          c.platform AS platform,
          c.format AS format,
          c.status::text AS status,
          c.revision AS revision,
          c."campaignId" AS "campaignId",
          CASE WHEN cam.id IS NOT NULL AND cam."organizationId" = ${organizationId} THEN cam.name ELSE NULL END AS "campaignName",
          c."plannedAt" AS "plannedAt",
          c."approvedAt" AS "approvedAt",
          c."createdAt" AS "createdAt",
          c."updatedAt" AS "updatedAt",
          COALESCE((
            SELECT COUNT(*)::int FROM "PublicationIntent" i
            WHERE i."organizationId" = ${organizationId} AND i."contentId" = c.id
          ), 0)::int AS "intentCount",
          COALESCE((
            SELECT COUNT(*)::int FROM "PublicationIntent" i
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId} AND i."contentId" = c.id
              AND (${validAttemptJoin}) AND a.status = 'CONFIRMED'
          ), 0)::int AS "confirmedAttemptCount",
          COALESCE((
            SELECT COUNT(*)::int FROM "PublicationIntent" i
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId} AND i."contentId" = c.id
              AND (${validAttemptJoin}) AND a.status IN ('REJECTED', 'BLOCKED')
          ), 0)::int AS "failedAttemptCount",
          COALESCE((
            SELECT COUNT(*)::int FROM "PublicationIntent" i
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId} AND i."contentId" = c.id
              AND (${validAttemptJoin}) AND a.status IN ('RESERVED', 'SUBMITTING', 'UNKNOWN')
          ), 0)::int AS "uncertainAttemptCount",
          COALESCE((
            SELECT COUNT(*)::int FROM "PublicationIntent" i
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            WHERE i."organizationId" = ${organizationId} AND i."contentId" = c.id
              AND NOT (${validAttemptJoin})
          ), 0)::int AS "noAttemptIntentCount",
          COALESCE((
            SELECT COUNT(*)::int FROM "RenderJob" r
            WHERE r."organizationId" = ${organizationId}
              AND r."contentId" = c.id
              AND r.status = 'SUCCEEDED'
          ), 0)::int AS "renderSucceededCount"
        `;

        const countRows = await tx.$queryRaw<Array<{ count: number }>>`
          SELECT COUNT(*)::int AS count
          FROM "ContentItem" c
          LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
          WHERE ${baseWhere}
        `;
        const totalCount = Number(countRows[0]?.count ?? 0);

        const rows: RawItemRow[] = decodedCursor
          ? await tx.$queryRaw<RawItemRow[]>`
              WITH cursor_row AS (
                SELECT c2."createdAt" AS "createdAt", c2.id AS id
                FROM "ContentItem" c2
                WHERE c2.id = ${decodedCursor.id}
                  AND c2."organizationId" = ${organizationId}
                LIMIT 1
              )
              SELECT ${selectCols}
              FROM "ContentItem" c
              LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
              CROSS JOIN cursor_row
              WHERE ${baseWhere}
                AND (
                  c."createdAt" < cursor_row."createdAt"
                  OR (c."createdAt" = cursor_row."createdAt" AND c.id < cursor_row.id)
                )
              ORDER BY c."createdAt" DESC, c.id DESC
              LIMIT ${query.take + 1}
            `
          : await tx.$queryRaw<RawItemRow[]>`
              SELECT ${selectCols}
              FROM "ContentItem" c
              LEFT JOIN "Campaign" cam ON cam.id = c."campaignId"
              WHERE ${baseWhere}
              ORDER BY c."createdAt" DESC, c.id DESC
              LIMIT ${query.take + 1}
            `;

        const hasMore = rows.length > query.take;
        const pageRows = hasMore ? rows.slice(0, query.take) : rows;
        const items: ContentOutcomeGroupItem[] = pageRows.map((r) => ({
          id: r.id,
          title: r.title,
          platform: r.platform,
          format: r.format,
          status: r.status,
          revision: Number(r.revision),
          campaignId: r.campaignId,
          campaignName: r.campaignName ?? null,
          plannedAt: r.plannedAt ? new Date(r.plannedAt).toISOString() : null,
          approvedAt: r.approvedAt
            ? new Date(r.approvedAt).toISOString()
            : null,
          createdAt: new Date(r.createdAt).toISOString(),
          updatedAt: new Date(r.updatedAt).toISOString(),
          intentCount: Number(r.intentCount),
          confirmedAttemptCount: Number(r.confirmedAttemptCount),
          failedAttemptCount: Number(r.failedAttemptCount),
          uncertainAttemptCount: Number(r.uncertainAttemptCount),
          noAttemptIntentCount: Number(r.noAttemptIntentCount),
          renderSucceededCount: Number(r.renderSucceededCount),
        }));

        const nextCursor =
          hasMore && items.length > 0
            ? codec.encode(
                {
                  organizationId,
                  filterHash,
                  id: items[items.length - 1].id,
                },
                nowMs,
                cursorTtlMs,
              )
            : null;

        const response: ContentOutcomeItemsResponse = {
          organizationId,
          readOnly: true,
          externalAnalyticsAvailable: false,
          filterContext: {
            period: query.period,
            startDate: rangeStart ? rangeStart.toISOString() : null,
            endDate: rangeEnd ? rangeEnd.toISOString() : null,
            platform: normPlatform,
            unknownPlatform,
            format: normFormat,
            unknownFormat,
            status: query.status ?? null,
            campaignId: query.campaignId ?? null,
          },
          totalCount,
          take: query.take,
          nextCursor,
          items,
          snapshotReadAt: new Date().toISOString(),
          snapshotLimitation:
            "Each page uses a read-only REPEATABLE READ snapshot. Separate page loads or group summary refreshes can reflect later workflow changes.",
        };

        const leaked = findForbiddenContentOutcomeFields(response);
        if (leaked.length > 0) {
          throw new BadRequestException(
            "Content items response contained disallowed fields.",
          );
        }
        return response;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async getItemOutcomes(
    organizationId: string,
    rawContentId: string,
    rawQuery: unknown,
  ): Promise<ContentItemOutcomesDetailResponse> {
    const contentId = parse(idSchema, rawContentId);
    const query = parse(analyticsContentDetailQuerySchema, rawQuery);

    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;

        if (query.campaignId) {
          const ownedCampaign = await tx.campaign.findFirst({
            where: { id: query.campaignId, organizationId },
            select: { id: true },
          });
          if (!ownedCampaign) {
            throw new NotFoundException("Campaign not found.");
          }
        }

        const item = await tx.contentItem.findFirst({
          where: { id: contentId, organizationId },
          select: {
            id: true,
            organizationId: true,
            title: true,
            platform: true,
            format: true,
            status: true,
            revision: true,
            campaignId: true,
            plannedAt: true,
            approvedAt: true,
            createdAt: true,
            updatedAt: true,
            campaign: { select: { organizationId: true, name: true } },
          },
        });
        if (!item || item.organizationId !== organizationId) {
          throw new NotFoundException("Content item not found.");
        }

        const safeCampaignName =
          item.campaign && item.campaign.organizationId === organizationId
            ? item.campaign.name
            : null;
        const safeCampaignId = safeCampaignName ? item.campaignId : null;

        type RawDetailIntent = {
          id: string;
          contentRevision: number;
          platform: string;
          intentStatus: string;
          createdAt: Date;
          attemptId: string | null;
          attemptOrg: string | null;
          attemptContentId: string | null;
          attemptRevision: number | null;
          attemptStatus: string | null;
          attemptOutcomeCode: string | null;
          attemptCompletedAt: Date | null;
          scheduleId: string | null;
          scheduleOrg: string | null;
          scheduleStatus: string | null;
          scheduleDueAt: Date | null;
        };

        const [intentRows, renderAggRows] = await Promise.all([
          tx.$queryRaw<RawDetailIntent[]>`
            SELECT
              i.id AS id,
              i."contentRevision" AS "contentRevision",
              i.platform AS platform,
              i.status::text AS "intentStatus",
              i."createdAt" AS "createdAt",
              a.id AS "attemptId",
              a."organizationId" AS "attemptOrg",
              a."contentId" AS "attemptContentId",
              a."contentRevision" AS "attemptRevision",
              a.status::text AS "attemptStatus",
              a."outcomeCode" AS "attemptOutcomeCode",
              a."completedAt" AS "attemptCompletedAt",
              s.id AS "scheduleId",
              s."organizationId" AS "scheduleOrg",
              s.status::text AS "scheduleStatus",
              s."dueAt" AS "scheduleDueAt"
            FROM "PublicationIntent" i
            LEFT JOIN "PublicationAttempt" a ON a."intentId" = i.id
            LEFT JOIN "PublicationSchedule" s ON s."intentId" = i.id
            WHERE i."organizationId" = ${organizationId}
              AND i."contentId" = ${contentId}
            ORDER BY i."createdAt" DESC, i.id DESC
          `,
          tx.$queryRaw<
            Array<{
              total: number;
              succeeded: number;
              failed: number;
              approved: number;
              currentRevisionSucceeded: number;
            }>
          >`
            SELECT
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE r.status = 'SUCCEEDED')::int AS succeeded,
              COUNT(*) FILTER (WHERE r.status = 'FAILED')::int AS failed,
              COUNT(*) FILTER (WHERE r."approvedAt" IS NOT NULL)::int AS approved,
              COUNT(*) FILTER (WHERE r.status = 'SUCCEEDED' AND r."contentRevision" = ${item.revision})::int AS "currentRevisionSucceeded"
            FROM "RenderJob" r
            WHERE r."organizationId" = ${organizationId}
              AND r."contentId" = ${contentId}
          `,
        ]);

        const seenIntentIds = new Set<string>();
        const allRevisions = emptyEvidenceCounts();
        const currentRevision = emptyEvidenceCounts();
        const earlierRevisions = emptyEvidenceCounts();
        let inconsistentAttemptLinksExcluded = 0;
        let inconsistentScheduleLinksExcluded = 0;
        let anomalousRevisionCount = 0;
        const intents: ContentOutcomeIntentRecord[] = [];
        let validTotalIntentCount = 0;

        for (const row of intentRows) {
          if (seenIntentIds.has(row.id)) continue;
          seenIntentIds.add(row.id);

          const rev = Number(row.contentRevision);
          const attemptValid =
            row.attemptId !== null &&
            row.attemptOrg === organizationId &&
            row.attemptContentId === contentId &&
            Number(row.attemptRevision) === rev;
          const scheduleValid =
            row.scheduleId !== null && row.scheduleOrg === organizationId;

          if (row.attemptId !== null && !attemptValid) {
            inconsistentAttemptLinksExcluded += 1;
          }
          if (row.scheduleId !== null && !scheduleValid) {
            inconsistentScheduleLinksExcluded += 1;
          }

          if (rev > item.revision) {
            anomalousRevisionCount += 1;
            continue;
          }

          validTotalIntentCount += 1;
          const safeAttemptStatus = attemptValid ? row.attemptStatus : null;
          const evidenceCategory = classifyEvidenceCategory(safeAttemptStatus);
          const revisionScope: "CURRENT" | "EARLIER" =
            rev === item.revision ? "CURRENT" : "EARLIER";

          incrementEvidenceCounts(allRevisions, evidenceCategory);
          if (revisionScope === "CURRENT") {
            incrementEvidenceCounts(currentRevision, evidenceCategory);
          } else {
            incrementEvidenceCounts(earlierRevisions, evidenceCategory);
          }

          if (intents.length < ANALYTICS_CONTENT_MAX_DETAIL_INTENTS) {
            intents.push({
              id: row.id,
              contentRevision: rev,
              revisionScope,
              platform: row.platform,
              intentStatus: row.intentStatus,
              scheduleStatus: scheduleValid ? row.scheduleStatus : null,
              scheduleDueAt:
                scheduleValid && row.scheduleDueAt
                  ? new Date(row.scheduleDueAt).toISOString()
                  : null,
              attemptStatus: safeAttemptStatus,
              evidenceCategory,
              attemptOutcomeCode: attemptValid
                ? sanitizePublicationOutcomeCode(row.attemptOutcomeCode)
                : null,
              attemptCompletedAt:
                attemptValid && row.attemptCompletedAt
                  ? new Date(row.attemptCompletedAt).toISOString()
                  : null,
              createdAt: new Date(row.createdAt).toISOString(),
            });
          }
        }

        const rAgg = renderAggRows[0];
        const response: ContentItemOutcomesDetailResponse = {
          organizationId,
          readOnly: true,
          externalAnalyticsAvailable: false,
          item: {
            id: item.id,
            title: item.title,
            platform: item.platform,
            format: item.format,
            status: item.status,
            revision: item.revision,
            campaignId: safeCampaignId,
            campaignName: safeCampaignName,
            plannedAt: item.plannedAt ? item.plannedAt.toISOString() : null,
            approvedAt: item.approvedAt ? item.approvedAt.toISOString() : null,
            createdAt: item.createdAt.toISOString(),
            updatedAt: item.updatedAt.toISOString(),
          },
          publicationSummary: {
            allRevisions,
            currentRevision,
            earlierRevisions,
            totalIntentCount: validTotalIntentCount,
            returnedIntentCount: intents.length,
            intentsTruncated: validTotalIntentCount > intents.length,
          },
          renderSummary: {
            total: Number(rAgg?.total ?? 0),
            succeeded: Number(rAgg?.succeeded ?? 0),
            failed: Number(rAgg?.failed ?? 0),
            approved: Number(rAgg?.approved ?? 0),
            currentRevisionSucceeded: Number(
              rAgg?.currentRevisionSucceeded ?? 0,
            ),
            note: "Render records represent internal video exports only and are never counted as published outputs.",
          },
          intents,
          dataQuality: {
            inconsistentAttemptLinksExcluded,
            inconsistentScheduleLinksExcluded,
            anomalousRevisionCount,
          },
          snapshotReadAt: new Date().toISOString(),
          snapshotLimitation:
            "Detail outcomes are read from a separate REPEATABLE READ snapshot and reflect current linked attempt state; external analytics and live provider verification remain unavailable.",
        };

        const leaked = findForbiddenContentOutcomeFields(response);
        if (leaked.length > 0) {
          throw new BadRequestException(
            "Content item outcomes unexpectedly contained disallowed fields.",
          );
        }
        return response;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async exportOutcomes(
    organizationId: string,
    role: string,
    rawQuery: unknown,
  ): Promise<{
    format: "csv" | "json";
    filename: string;
    contentType: string;
    completeness: "COMPLETE_ALL_GROUPS";
    scopeHash: string;
    body: string;
  }> {
    const query = parse(analyticsContentExportQuerySchema, rawQuery);
    const payload = await this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return this.queryOutcomesInTx(
          tx,
          organizationId,
          query,
          ANALYTICS_CONTENT_MAX_EXPORT_GROUPS + 1,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    if (
      payload.dataQuality.totalGroupCount > ANALYTICS_CONTENT_MAX_EXPORT_GROUPS
    ) {
      throw new BadRequestException(
        `Export limit exceeded (${payload.dataQuality.totalGroupCount} groups; maximum ${ANALYTICS_CONTENT_MAX_EXPORT_GROUPS}). Narrow the date range or campaign filter before exporting.`,
      );
    }

    const generatedAt = new Date().toISOString();
    const scopeHash = createHash("sha256")
      .update(
        JSON.stringify({
          organizationId,
          startDate: query.startDate ?? null,
          endDate: query.endDate ?? null,
          campaignId: query.campaignId ?? null,
          comparePrevious: payload.comparisonAvailable,
        }),
      )
      .digest("hex")
      .slice(0, 24);

    if (query.format === "csv") {
      const body = serializeContentOutcomesCsv({ payload, generatedAt, role });
      return {
        format: "csv",
        filename: "content-outcomes-report.csv",
        contentType: "text/csv; charset=utf-8",
        completeness: "COMPLETE_ALL_GROUPS",
        scopeHash,
        body,
      };
    }

    const jsonDoc = buildContentOutcomesExportJson({
      payload,
      generatedAt,
      role,
    });
    const leaked = findForbiddenContentOutcomeFields(jsonDoc);
    if (leaked.length > 0) {
      throw new BadRequestException(
        "Content outcomes export contained disallowed fields.",
      );
    }
    return {
      format: "json",
      filename: "content-outcomes-report.json",
      contentType: "application/json; charset=utf-8",
      completeness: "COMPLETE_ALL_GROUPS",
      scopeHash,
      body: JSON.stringify(jsonDoc, null, 2),
    };
  }
}
