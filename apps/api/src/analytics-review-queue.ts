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
  classifyReviewQueueBucket,
  findForbiddenReviewQueueFields,
  getCountForReviewQueueBucket,
  getUtcDayBounds,
  resolveReviewQueueWindowSource,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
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
  v: 1;
  org: string;
  fh: string;
  day: string;
  b: ReviewQueueBucket;
  pa: string | null;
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
      plannedAt: string | null;
      id: string;
    },
    nowMs = Date.now(),
    ttlMs = REVIEW_QUEUE_CURSOR_TTL_MS,
  ): string {
    const payload: ReviewQueueCursorPayload = {
      v: 1,
      org: input.organizationId,
      fh: input.filterHash,
      day: input.utcDay,
      b: input.bucket,
      pa: input.plannedAt,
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
  ): { plannedAt: string | null; id: string } {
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
      obj.v !== 1 ||
      typeof obj.org !== "string" ||
      typeof obj.fh !== "string" ||
      typeof obj.day !== "string" ||
      typeof obj.b !== "string" ||
      (obj.pa !== null && typeof obj.pa !== "string") ||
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
    if (
      obj.org !== expectedOrg ||
      obj.fh !== expectedFilterHash ||
      obj.b !== expectedBucket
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
    return { plannedAt: obj.pa, id: obj.id };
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
    });

    const decodedCursor = query.cursor
      ? this.cursorCodec.decode(
          query.cursor,
          organizationId,
          filterHash,
          utcDay,
          query.bucket,
          asOf.getTime(),
        )
      : null;

    const dayStartSql = toUtcTimestampSql(dayStart);
    const dayEndSql = toUtcTimestampSql(dayEndExclusive);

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

    const eligibleConditions: Prisma.Sql[] = [
      baseWhereSql,
      validCampaignPredicate,
    ];
    if (campaignId) {
      eligibleConditions.push(Prisma.sql`c."campaignId" = ${campaignId}`);
    }
    const eligibleWhereSql = Prisma.join(eligibleConditions, " AND ");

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

    const cursorPredicate = !decodedCursor
      ? Prisma.sql`TRUE`
      : decodedCursor.plannedAt !== null
        ? Prisma.sql`(c."plannedAt" IS NULL OR c."plannedAt" > ${toUtcTimestampSql(new Date(decodedCursor.plannedAt))} OR (c."plannedAt" = ${toUtcTimestampSql(new Date(decodedCursor.plannedAt))} AND c.id > ${decodedCursor.id}))`
        : Prisma.sql`(c."plannedAt" IS NULL AND c.id > ${decodedCursor.id})`;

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
          }>
        >(Prisma.sql`
          SELECT
            COALESCE(SUM(CASE WHEN c."campaignId" IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM "Campaign" camp
              WHERE camp.id = c."campaignId" AND camp."organizationId" = ${organizationId}
            ) THEN 1 ELSE 0 END), 0)::int AS "foreignOrMissingCampaignExcluded",
            COALESCE(SUM(CASE WHEN ${validCampaignPredicate} ${campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}` : Prisma.empty} THEN 1 ELSE 0 END), 0)::int AS "allCount",
            COALESCE(SUM(CASE WHEN ${validCampaignPredicate} ${campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}` : Prisma.empty} AND c."plannedAt" IS NOT NULL AND c."plannedAt" < ${dayStartSql} THEN 1 ELSE 0 END), 0)::int AS "overduePlan",
            COALESCE(SUM(CASE WHEN ${validCampaignPredicate} ${campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}` : Prisma.empty} AND c."plannedAt" IS NOT NULL AND c."plannedAt" >= ${dayStartSql} AND c."plannedAt" < ${dayEndSql} THEN 1 ELSE 0 END), 0)::int AS "dueToday",
            COALESCE(SUM(CASE WHEN ${validCampaignPredicate} ${campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}` : Prisma.empty} AND c."plannedAt" IS NOT NULL AND c."plannedAt" >= ${dayEndSql} THEN 1 ELSE 0 END), 0)::int AS "laterPlan",
            COALESCE(SUM(CASE WHEN ${validCampaignPredicate} ${campaignId ? Prisma.sql`AND c."campaignId" = ${campaignId}` : Prisma.empty} AND c."plannedAt" IS NULL THEN 1 ELSE 0 END), 0)::int AS "unscheduled"
          FROM "ContentItem" c
          WHERE ${baseWhereSql}
        `);

        const agg = countRows[0] ?? {
          foreignOrMissingCampaignExcluded: 0,
          allCount: 0,
          overduePlan: 0,
          dueToday: 0,
          laterPlan: 0,
          unscheduled: 0,
        };

        const rawItems = await tx.$queryRaw<
          Array<{
            id: string;
            title: string;
            revision: number;
            platform: string;
            plannedAt: Date | null;
            createdAt: Date;
          }>
        >(Prisma.sql`
          SELECT
            c.id,
            c.title,
            c.revision,
            c.platform,
            c."plannedAt",
            c."createdAt"
          FROM "ContentItem" c
          WHERE ${eligibleWhereSql}
            AND ${bucketPredicate}
            AND ${cursorPredicate}
          ORDER BY c."plannedAt" ASC NULLS LAST, c.id ASC
          LIMIT ${fetchLimit}
        `);

        const hasMore = rawItems.length > query.take;
        const pageRows = hasMore ? rawItems.slice(0, query.take) : rawItems;

        const items: ReviewQueueItem[] = pageRows.map((row) => ({
          id: row.id,
          title: row.title,
          revision: Number(row.revision),
          platform: row.platform,
          plannedAt: row.plannedAt ? row.plannedAt.toISOString() : null,
          createdAt: row.createdAt.toISOString(),
          bucket: classifyReviewQueueBucket(row.plannedAt, asOf),
        }));

        const lastItem = items.at(-1);
        const nextCursor =
          hasMore && lastItem
            ? this.cursorCodec.encode(
                {
                  organizationId,
                  filterHash,
                  utcDay,
                  bucket: query.bucket,
                  plannedAt: lastItem.plannedAt,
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
        const selectedBucketTotal = getCountForReviewQueueBucket(
          counts,
          query.bucket,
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
          },
          counts,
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
          },
          selectedBucketTotal,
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
