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
  ANALYTICS_REVIEW_QUEUE_DEFINITION,
  REVIEW_QUEUE_CURSOR_TTL_MS,
  REVIEW_QUEUE_MAX_TAKE,
  analyticsReviewQueueQuerySchema,
  classifyReviewQueueAgeBucket,
  classifyReviewQueueBucket,
  findForbiddenReviewQueueFields,
  getCountForReviewQueueAgeBucket,
  getCountForReviewQueueBucket,
  getElapsedUtcCalendarDays,
  getUtcDayBounds,
  resolveReviewQueueWindowSource,
  type ReviewQueueAgeBucket,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
  type ReviewQueueSortOrder,
} from "../../../packages/core/analytics-review-queue";

const EPHEMERAL_CURSOR_SECRET = randomBytes(32).toString("hex");

function defaultCursorSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.ENCRYPTION_KEY ||
    EPHEMERAL_CURSOR_SECRET
  );
}

type ReviewQueueCursorPayload = {
  v: 2;
  org: string;
  fh: string;
  day: string;
  b: ReviewQueueBucket;
  ab: ReviewQueueAgeBucket;
  s: ReviewQueueSortOrder;
  pa: string | null;
  rra: string | null;
  id: string;
  exp: number;
};

export class ReviewQueueCursorCodec {
  constructor(private readonly secret: string = defaultCursorSecret()) {}

  encode(
    input: {
      organizationId: string;
      filterHash: string;
      utcDay: string;
      bucket: ReviewQueueBucket;
      ageBucket?: ReviewQueueAgeBucket;
      sort?: ReviewQueueSortOrder;
      plannedAt: string | null;
      reviewRequestedAt?: string | null;
      id: string;
    },
    nowMs = Date.now(),
    ttlMs = REVIEW_QUEUE_CURSOR_TTL_MS,
  ): string {
    const payload: ReviewQueueCursorPayload = {
      v: 2,
      org: input.organizationId,
      fh: input.filterHash,
      day: input.utcDay,
      b: input.bucket,
      ab: input.ageBucket ?? "ALL",
      s: input.sort ?? "PLANNED_ASC",
      pa: input.plannedAt,
      rra: input.reviewRequestedAt ?? null,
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
    expectedUtcDay: string,
    expectedBucket: ReviewQueueBucket,
    nowMs = Date.now(),
    expectedAgeBucket: ReviewQueueAgeBucket = "ALL",
    expectedSort: ReviewQueueSortOrder = "PLANNED_ASC",
  ): {
    plannedAt: string | null;
    reviewRequestedAt: string | null;
    id: string;
  } {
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
    const obj = parsed as Partial<ReviewQueueCursorPayload>;
    if (
      obj.v !== 2 ||
      typeof obj.org !== "string" ||
      typeof obj.fh !== "string" ||
      typeof obj.day !== "string" ||
      typeof obj.b !== "string" ||
      typeof obj.ab !== "string" ||
      typeof obj.s !== "string" ||
      (obj.pa !== null && typeof obj.pa !== "string") ||
      (obj.rra !== null && typeof obj.rra !== "string") ||
      typeof obj.id !== "string" ||
      typeof obj.exp !== "number" ||
      !Number.isFinite(obj.exp) ||
      !idSchema.safeParse(obj.id).success
    ) {
      throw invalid();
    }
    if (obj.pa !== null && Number.isNaN(Date.parse(obj.pa))) {
      throw invalid();
    }
    if (obj.rra !== null && Number.isNaN(Date.parse(obj.rra))) {
      throw invalid();
    }
    if (
      obj.org !== expectedOrg ||
      obj.fh !== expectedFilterHash ||
      obj.b !== expectedBucket ||
      obj.ab !== expectedAgeBucket ||
      obj.s !== expectedSort
    ) {
      throw invalid();
    }
    if (obj.day !== expectedUtcDay) {
      throw new BadRequestException(
        "Review queue UTC day changed. Restart from the first page.",
      );
    }
    if (obj.exp <= nowMs) {
      throw new BadRequestException(
        "Review queue cursor has expired. Restart from the first page.",
      );
    }
    return { plannedAt: obj.pa, reviewRequestedAt: obj.rra, id: obj.id };
  }
}

function toUtcTimestampSql(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

function hashQueueFilters(parts: {
  startDate: string | null;
  endDate: string | null;
  campaignId: string | null;
  bucket: ReviewQueueBucket;
  ageBucket: ReviewQueueAgeBucket;
  sort: ReviewQueueSortOrder;
  take: number;
}): string {
  return createHash("sha256")
    .update(JSON.stringify(parts))
    .digest("hex")
    .slice(0, 32);
}

@Injectable()
export class AnalyticsReviewQueueService {
  private readonly cursorCodec = new ReviewQueueCursorCodec();
  private clock: () => Date = () => new Date();

  constructor(private readonly db: Db) {}

  setClockForTesting(fn: () => Date) {
    this.clock = fn;
  }

  async getReviewQueue(
    organizationId: string,
    rawQuery: unknown,
  ): Promise<ReviewQueueResponse> {
    const query = parse(analyticsReviewQueueQuerySchema, rawQuery);
    const asOf = this.clock();
    const { utcDay, dayStart, dayEndExclusive } = getUtcDayBounds(asOf);
    const minus2DayStart = new Date(dayStart.getTime() - 2 * 86_400_000);
    const minus6DayStart = new Date(dayStart.getTime() - 6 * 86_400_000);
    const startAt = query.startDate ? new Date(query.startDate) : null;
    const endAt = query.endDate ? new Date(query.endDate) : null;
    const normalizedStart = startAt ? startAt.toISOString() : null;
    const normalizedEnd = endAt ? endAt.toISOString() : null;
    const campaignId = query.campaignId ?? null;
    const filterHash = hashQueueFilters({
      take: query.take,
      startDate: normalizedStart,
      endDate: normalizedEnd,
      campaignId,
      bucket: query.bucket,
      ageBucket: query.ageBucket,
      sort: query.sort,
    });

    const decodedCursor = query.cursor
      ? this.cursorCodec.decode(
          query.cursor,
          organizationId,
          filterHash,
          utcDay,
          query.bucket,
          asOf.getTime(),
          query.ageBucket,
          query.sort,
        )
      : null;

    const asOfSql = toUtcTimestampSql(asOf);
    const dayStartSql = toUtcTimestampSql(dayStart);
    const dayEndSql = toUtcTimestampSql(dayEndExclusive);
    const minus2DayStartSql = toUtcTimestampSql(minus2DayStart);
    const minus6DayStartSql = toUtcTimestampSql(minus6DayStart);

    const createdConditions: Prisma.Sql[] = [
      Prisma.sql`c."organizationId" = ${organizationId}`,
      Prisma.sql`c.status = 'REVIEW'::"ContentStatus"`,
    ];
    if (startAt) {
      createdConditions.push(
        Prisma.sql`c."createdAt" >= ${toUtcTimestampSql(startAt)}`,
      );
    }
    if (endAt) {
      createdConditions.push(
        Prisma.sql`c."createdAt" <= ${toUtcTimestampSql(endAt)}`,
      );
    }
    const baseWhereSql = Prisma.join(createdConditions, " AND ");
    const validCampaignPredicate = Prisma.sql`(c."campaignId" IS NULL OR EXISTS (SELECT 1 FROM "Campaign" camp WHERE camp.id = c."campaignId" AND camp."organizationId" = ${organizationId}))`;
    const campaignMatchSql = campaignId
      ? Prisma.sql`AND c."campaignId" = ${campaignId}`
      : Prisma.empty;

    const bucketPredicate =
      query.bucket === "OVERDUE_PLAN"
        ? Prisma.sql`c."plannedAt" IS NOT NULL AND c."plannedAt" < ${dayStartSql}`
        : query.bucket === "DUE_TODAY"
          ? Prisma.sql`c."plannedAt" IS NOT NULL AND c."plannedAt" >= ${dayStartSql} AND c."plannedAt" < ${dayEndSql}`
          : query.bucket === "LATER_PLAN"
            ? Prisma.sql`c."plannedAt" IS NOT NULL AND c."plannedAt" >= ${dayEndSql}`
            : query.bucket === "UNSCHEDULED"
              ? Prisma.sql`c."plannedAt" IS NULL`
              : Prisma.sql`TRUE`;

    const eligibleBaseWhereSql = Prisma.sql`${baseWhereSql} AND ${validCampaignPredicate} ${campaignMatchSql} AND (${bucketPredicate})`;

    const agePredicate =
      query.ageBucket === "TODAY"
        ? Prisma.sql`b."reviewRequestedAt" IS NOT NULL AND b."reviewRequestedAt" >= ${dayStartSql}`
        : query.ageBucket === "DAYS_1_2"
          ? Prisma.sql`b."reviewRequestedAt" IS NOT NULL AND b."reviewRequestedAt" >= ${minus2DayStartSql} AND b."reviewRequestedAt" < ${dayStartSql}`
          : query.ageBucket === "DAYS_3_6"
            ? Prisma.sql`b."reviewRequestedAt" IS NOT NULL AND b."reviewRequestedAt" >= ${minus6DayStartSql} AND b."reviewRequestedAt" < ${minus2DayStartSql}`
            : query.ageBucket === "DAYS_7_PLUS"
              ? Prisma.sql`b."reviewRequestedAt" IS NOT NULL AND b."reviewRequestedAt" < ${minus6DayStartSql}`
              : query.ageBucket === "UNKNOWN"
                ? Prisma.sql`b."reviewRequestedAt" IS NULL`
                : Prisma.sql`TRUE`;

    const cursorPredicate = !decodedCursor
      ? Prisma.sql`TRUE`
      : query.sort === "REQUESTED_ASC"
        ? decodedCursor.reviewRequestedAt !== null
          ? Prisma.sql`(b."reviewRequestedAt" IS NULL OR b."reviewRequestedAt" > ${toUtcTimestampSql(new Date(decodedCursor.reviewRequestedAt))} OR (b."reviewRequestedAt" = ${toUtcTimestampSql(new Date(decodedCursor.reviewRequestedAt))} AND b.id > ${decodedCursor.id}))`
          : Prisma.sql`(b."reviewRequestedAt" IS NULL AND b.id > ${decodedCursor.id})`
        : decodedCursor.plannedAt !== null
          ? Prisma.sql`(b."plannedAt" IS NULL OR b."plannedAt" > ${toUtcTimestampSql(new Date(decodedCursor.plannedAt))} OR (b."plannedAt" = ${toUtcTimestampSql(new Date(decodedCursor.plannedAt))} AND b.id > ${decodedCursor.id}))`
          : Prisma.sql`(b."plannedAt" IS NULL AND b.id > ${decodedCursor.id})`;

    const orderBySql =
      query.sort === "REQUESTED_ASC"
        ? Prisma.sql`ORDER BY b."reviewRequestedAt" ASC NULLS LAST, b.id ASC`
        : Prisma.sql`ORDER BY b."plannedAt" ASC NULLS LAST, b.id ASC`;

    // Single-pass DISTINCT ON correlates exact organizationId, entityId=ContentItem.id,
    // action='content.review_requested', numeric detail.revision matching current
    // ContentItem.revision, and createdAt <= asOfUtc without N+1 scans or projecting
    // raw detail JSON, actorId, feedback, comments, or email.
    const latestReqCteSql = (sourceAlias: string) => Prisma.sql`
      SELECT DISTINCT ON (a."entityId")
        a."entityId" AS "contentId",
        a."createdAt" AS "reviewRequestedAt"
      FROM "AuditLog" a
      INNER JOIN ${Prisma.raw(sourceAlias)} s
        ON s.id = a."entityId"
      WHERE a."organizationId" = ${organizationId}
        AND a.action = 'content.review_requested'
        AND a."createdAt" <= ${asOfSql}
        AND jsonb_typeof(a.detail) = 'object'
        AND jsonb_typeof(a.detail -> 'revision') = 'number'
        AND (a.detail ->> 'revision') = s.revision::text
      ORDER BY a."entityId", a."createdAt" DESC, a.id DESC
    `;

    const fetchLimit = query.take + 1;

    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;

        let campaignName: string | null = null;
        if (campaignId) {
          const campaign = await tx.campaign.findFirst({
            where: { id: campaignId, organizationId },
            select: { id: true, name: true },
          });
          if (!campaign) {
            throw new NotFoundException("Campaign not found.");
          }
          campaignName = campaign.name;
        }

        const countRows = await tx.$queryRaw<
          Array<{
            foreignOrMissingCampaignExcluded: number;
            allCount: number;
            overduePlan: number;
            dueToday: number;
            laterPlan: number;
            unscheduled: number;
            ageAll: number;
            ageToday: number;
            ageDays1To2: number;
            ageDays3To6: number;
            ageDays7Plus: number;
            ageUnknown: number;
          }>
        >(Prisma.sql`
          WITH scoped AS (
            SELECT
              c.id,
              c.revision,
              c."plannedAt",
              ${validCampaignPredicate} AS "campaignValid",
              ${campaignId ? Prisma.sql`(c."campaignId" = ${campaignId})` : Prisma.sql`TRUE`} AS "inCampaign",
              CASE
                WHEN ${validCampaignPredicate} ${campaignMatchSql} AND (${bucketPredicate})
                THEN TRUE
                ELSE FALSE
              END AS "inSelectedBucket"
            FROM "ContentItem" c
            WHERE ${baseWhereSql}
          ),
          selected_items AS (
            SELECT id, revision FROM scoped WHERE "inSelectedBucket"
          ),
          latest_req AS (
            ${latestReqCteSql("selected_items")}
          )
          SELECT
            COALESCE(SUM(CASE WHEN NOT s."campaignValid" THEN 1 ELSE 0 END), 0)::int AS "foreignOrMissingCampaignExcluded",
            COALESCE(SUM(CASE WHEN s."campaignValid" AND s."inCampaign" THEN 1 ELSE 0 END), 0)::int AS "allCount",
            COALESCE(SUM(CASE WHEN s."campaignValid" AND s."inCampaign" AND s."plannedAt" IS NOT NULL AND s."plannedAt" < ${dayStartSql} THEN 1 ELSE 0 END), 0)::int AS "overduePlan",
            COALESCE(SUM(CASE WHEN s."campaignValid" AND s."inCampaign" AND s."plannedAt" IS NOT NULL AND s."plannedAt" >= ${dayStartSql} AND s."plannedAt" < ${dayEndSql} THEN 1 ELSE 0 END), 0)::int AS "dueToday",
            COALESCE(SUM(CASE WHEN s."campaignValid" AND s."inCampaign" AND s."plannedAt" IS NOT NULL AND s."plannedAt" >= ${dayEndSql} THEN 1 ELSE 0 END), 0)::int AS "laterPlan",
            COALESCE(SUM(CASE WHEN s."campaignValid" AND s."inCampaign" AND s."plannedAt" IS NULL THEN 1 ELSE 0 END), 0)::int AS "unscheduled",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" THEN 1 ELSE 0 END), 0)::int AS "ageAll",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" AND r."reviewRequestedAt" IS NOT NULL AND r."reviewRequestedAt" >= ${dayStartSql} THEN 1 ELSE 0 END), 0)::int AS "ageToday",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" AND r."reviewRequestedAt" IS NOT NULL AND r."reviewRequestedAt" >= ${minus2DayStartSql} AND r."reviewRequestedAt" < ${dayStartSql} THEN 1 ELSE 0 END), 0)::int AS "ageDays1To2",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" AND r."reviewRequestedAt" IS NOT NULL AND r."reviewRequestedAt" >= ${minus6DayStartSql} AND r."reviewRequestedAt" < ${minus2DayStartSql} THEN 1 ELSE 0 END), 0)::int AS "ageDays3To6",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" AND r."reviewRequestedAt" IS NOT NULL AND r."reviewRequestedAt" < ${minus6DayStartSql} THEN 1 ELSE 0 END), 0)::int AS "ageDays7Plus",
            COALESCE(SUM(CASE WHEN s."inSelectedBucket" AND r."reviewRequestedAt" IS NULL THEN 1 ELSE 0 END), 0)::int AS "ageUnknown"
          FROM scoped s
          LEFT JOIN latest_req r ON r."contentId" = s.id
        `);

        const agg = countRows[0] ?? {
          foreignOrMissingCampaignExcluded: 0,
          allCount: 0,
          overduePlan: 0,
          dueToday: 0,
          laterPlan: 0,
          unscheduled: 0,
          ageAll: 0,
          ageToday: 0,
          ageDays1To2: 0,
          ageDays3To6: 0,
          ageDays7Plus: 0,
          ageUnknown: 0,
        };

        const rawItems = await tx.$queryRaw<
          Array<{
            id: string;
            title: string;
            revision: number;
            platform: string;
            plannedAt: Date | null;
            createdAt: Date;
            reviewRequestedAt: Date | null;
          }>
        >(Prisma.sql`
          WITH eligible AS (
            SELECT
              c.id,
              c.title,
              c.revision,
              c.platform,
              c."plannedAt",
              c."createdAt"
            FROM "ContentItem" c
            WHERE ${eligibleBaseWhereSql}
          ),
          latest_req AS (
            ${latestReqCteSql("eligible")}
          ),
          bucketed AS (
            SELECT
              e.id,
              e.title,
              e.revision,
              e.platform,
              e."plannedAt",
              e."createdAt",
              r."reviewRequestedAt"
            FROM eligible e
            LEFT JOIN latest_req r ON r."contentId" = e.id
          )
          SELECT
            b.id,
            b.title,
            b.revision,
            b.platform,
            b."plannedAt",
            b."createdAt",
            b."reviewRequestedAt"
          FROM bucketed b
          WHERE ${agePredicate}
            AND ${cursorPredicate}
          ${orderBySql}
          LIMIT ${fetchLimit}
        `);

        const hasMore = rawItems.length > query.take;
        const pageRows = hasMore ? rawItems.slice(0, query.take) : rawItems;

        const items: ReviewQueueItem[] = pageRows.map((row) => {
          const reqDate = row.reviewRequestedAt;
          return {
            id: row.id,
            title: row.title,
            revision: Number(row.revision),
            platform: row.platform,
            plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
            createdAt: row.createdAt.toISOString(),
            bucket: classifyReviewQueueBucket(row.plannedAt, asOf),
            reviewRequestedAt: reqDate ? reqDate.toISOString() : null,
            waitDaysUtc: reqDate
              ? getElapsedUtcCalendarDays(reqDate, asOf)
              : null,
            ageBucket: classifyReviewQueueAgeBucket(reqDate, asOf),
          };
        });

        const lastItem = items.at(-1);
        const nextCursor =
          hasMore && lastItem
            ? this.cursorCodec.encode(
                {
                  organizationId,
                  filterHash,
                  utcDay,
                  bucket: query.bucket,
                  ageBucket: query.ageBucket,
                  sort: query.sort,
                  plannedAt: lastItem.plannedAt,
                  reviewRequestedAt: lastItem.reviewRequestedAt,
                  id: lastItem.id,
                },
                asOf.getTime(),
              )
            : null;

        const counts = {
          all: Number(agg.allCount),
          overduePlan: Number(agg.overduePlan),
          dueToday: Number(agg.dueToday),
          laterPlan: Number(agg.laterPlan),
          unscheduled: Number(agg.unscheduled),
        };
        const ageCounts = {
          all: Number(agg.ageAll),
          today: Number(agg.ageToday),
          days1To2: Number(agg.ageDays1To2),
          days3To6: Number(agg.ageDays3To6),
          days7Plus: Number(agg.ageDays7Plus),
          unknown: Number(agg.ageUnknown),
        };
        const selectedBucketTotal = getCountForReviewQueueBucket(
          counts,
          query.bucket,
        );
        const selectedAgeTotal = getCountForReviewQueueAgeBucket(
          ageCounts,
          query.ageBucket,
        );

        const response: ReviewQueueResponse = {
          organizationId,
          readOnly: true,
          externalAnalyticsAvailable: false,
          definition: ANALYTICS_REVIEW_QUEUE_DEFINITION,
          asOfUtc: asOf.toISOString(),
          asOfUtcDay: utcDay,
          dayStartUtc: dayStart.toISOString(),
          dayEndExclusiveUtc: dayEndExclusive.toISOString(),
          filters: {
            startDate: normalizedStart,
            endDate: normalizedEnd,
            windowSource: resolveReviewQueueWindowSource(
              normalizedStart,
              normalizedEnd,
            ),
            campaignId,
            campaignName,
            bucket: query.bucket,
            ageBucket: query.ageBucket,
            sort: query.sort,
          },
          counts,
          ageCounts,
          dataQuality: {
            foreignOrMissingCampaignExcluded: Number(
              agg.foreignOrMissingCampaignExcluded,
            ),
            maxTake: REVIEW_QUEUE_MAX_TAKE,
          },
          reconciliation: {
            bucketSumsMatchAll:
              counts.overduePlan +
                counts.dueToday +
                counts.laterPlan +
                counts.unscheduled ===
              counts.all,
            selectedTotalMatchesBucket:
              selectedBucketTotal ===
              getCountForReviewQueueBucket(counts, query.bucket),
            ageSumsMatchSelectedBucket:
              ageCounts.today +
                ageCounts.days1To2 +
                ageCounts.days3To6 +
                ageCounts.days7Plus +
                ageCounts.unknown ===
                ageCounts.all && ageCounts.all === selectedBucketTotal,
            selectedAgeTotalMatchesAge:
              selectedAgeTotal ===
              getCountForReviewQueueAgeBucket(ageCounts, query.ageBucket),
          },
          selectedBucketTotal,
          selectedAgeTotal,
          take: query.take,
          nextCursor,
          items,
        };

        const leaked = findForbiddenReviewQueueFields(response);
        if (leaked.length > 0) {
          throw new BadRequestException(
            "Review queue unexpectedly contained disallowed fields.",
          );
        }
        return response;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
