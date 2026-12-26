import { z } from "zod";
import { FORBIDDEN_ANALYTICS_FIELDS } from "./analytics";

export const REVIEW_QUEUE_SPECIFIC_BUCKETS = [
  "OVERDUE_PLAN",
  "DUE_TODAY",
  "LATER_PLAN",
  "UNSCHEDULED",
] as const;

export const REVIEW_QUEUE_BUCKETS = [
  "ALL",
  ...REVIEW_QUEUE_SPECIFIC_BUCKETS,
] as const;

export type ReviewQueueSpecificBucket =
  (typeof REVIEW_QUEUE_SPECIFIC_BUCKETS)[number];
export type ReviewQueueBucket = (typeof REVIEW_QUEUE_BUCKETS)[number];

export const REVIEW_QUEUE_AGE_SPECIFIC_BUCKETS = [
  "TODAY",
  "DAYS_1_2",
  "DAYS_3_6",
  "DAYS_7_PLUS",
  "UNKNOWN",
] as const;

export const REVIEW_QUEUE_AGE_BUCKETS = [
  "ALL",
  ...REVIEW_QUEUE_AGE_SPECIFIC_BUCKETS,
] as const;

export type ReviewQueueAgeSpecificBucket =
  (typeof REVIEW_QUEUE_AGE_SPECIFIC_BUCKETS)[number];
export type ReviewQueueAgeBucket = (typeof REVIEW_QUEUE_AGE_BUCKETS)[number];

export const REVIEW_QUEUE_SORT_ORDERS = [
  "PLANNED_ASC",
  "REQUESTED_ASC",
] as const;

export type ReviewQueueSortOrder = (typeof REVIEW_QUEUE_SORT_ORDERS)[number];

export type ReviewQueueWindowSource =
  "ALL_TIME" | "START_ONLY" | "END_ONLY" | "EXPLICIT_BOUNDED";

export const REVIEW_QUEUE_DEFAULT_TAKE = 25;
export const REVIEW_QUEUE_MAX_TAKE = 100;
export const REVIEW_QUEUE_CURSOR_TTL_MS = 15 * 60 * 1000;

export const ANALYTICS_REVIEW_QUEUE_DEFINITION = {
  unit: "CONTENT_ITEM",
  statusScope: "CURRENT_REVIEW_ONLY",
  cohortTimestampField: "ContentItem.createdAt (UTC)",
  planningTimestampField: "ContentItem.plannedAt (UTC)",
  reviewRequestTimestampField:
    "AuditLog.createdAt for action='content.review_requested' matching organizationId, entityId=ContentItem.id, and exact current numeric detail.revision at or before asOfUtc (UTC).",
  dayBoundaryRule:
    "UTC calendar day [00:00:00.000Z, next 00:00:00.000Z). Earlier hours on the current UTC day count as Planned today, not Past planned date.",
  ageGroupRule:
    "Age groups (Today=0, 1–2, 3–6, 7+ whole elapsed UTC calendar days, Unknown=no matching evidence) reflect triage waiting age only, not SLA breaches.",
  scopeNotice:
    "The applied date range filters ContentItem.createdAt (UTC), not planned dates. All-time and one-sided bounds remain exact with no 30-day fallback.",
  honestyNotice:
    "Internal planned dates and matched review-request timestamps only — never missed provider publishes, SLA breaches, or historical workflow status.",
} as const;

export const EXTRA_FORBIDDEN_REVIEW_QUEUE_FIELDS = new Set<string>([
  "body",
  "hook",
  "cta",
  "scenes",
  "comments",
  "comment",
  "feedback",
  "detail",
  "auditDetail",
  "rawDetail",
  "prompt",
  "prompts",
  "snapshot",
  "providerPostId",
  "providerRequestId",
  "requestKey",
  "requestHash",
  "createdBy",
  "approvedBy",
  "actorId",
  "email",
  "customerId",
  "rawError",
  "errorMessage",
  "stack",
  "signedUrl",
  "externalUrl",
  "mediaUrl",
  "webhookUrl",
  "url",
  "token",
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
]);

export function findForbiddenReviewQueueFields(
  value: unknown,
  path = "",
  visited = new WeakSet<object>(),
): string[] {
  const hits: string[] = [];
  if (value === null || typeof value !== "object") return hits;
  if (visited.has(value as object)) return hits;
  visited.add(value as object);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(
        ...findForbiddenReviewQueueFields(value[i], `${path}[${i}]`, visited),
      );
    }
    return hits;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (
      FORBIDDEN_ANALYTICS_FIELDS.has(key) ||
      EXTRA_FORBIDDEN_REVIEW_QUEUE_FIELDS.has(key)
    ) {
      hits.push(nextPath);
    }
    hits.push(...findForbiddenReviewQueueFields(entry, nextPath, visited));
  }
  return hits;
}

const isoDatetimeOptional = z
  .string()
  .datetime({
    offset: true,
    message: "Expected an ISO-8601 datetime with timezone offset.",
  })
  .optional();

const positiveIntParam = (max: number, fallback: number) =>
  z
    .union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "Expected a positive integer.")
        .transform((v) => Number(v))
        .pipe(z.number().int().min(1).max(max)),
      z.number().int().min(1).max(max),
    ])
    .optional()
    .transform((v) => v ?? fallback);

// Strictly forbids organizationId and any unknown query key.
export const analyticsReviewQueueQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    bucket: z.enum(REVIEW_QUEUE_BUCKETS).default("ALL"),
    ageBucket: z.enum(REVIEW_QUEUE_AGE_BUCKETS).default("ALL"),
    sort: z.enum(REVIEW_QUEUE_SORT_ORDERS).default("PLANNED_ASC"),
    cursor: z.string().min(1).max(1024).optional(),
    take: positiveIntParam(REVIEW_QUEUE_MAX_TAKE, REVIEW_QUEUE_DEFAULT_TAKE),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.startDate &&
      val.endDate &&
      new Date(val.startDate) > new Date(val.endDate)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "startDate must be before or equal to endDate.",
      });
    }
  });

export type AnalyticsReviewQueueQuery = z.output<
  typeof analyticsReviewQueueQuerySchema
>;

export interface ReviewQueueCounts {
  all: number;
  overduePlan: number;
  dueToday: number;
  laterPlan: number;
  unscheduled: number;
}

export interface ReviewQueueAgeCounts {
  all: number;
  today: number;
  days1To2: number;
  days3To6: number;
  days7Plus: number;
  unknown: number;
}

export interface ReviewQueueItem {
  id: string;
  title: string;
  revision: number;
  platform: string;
  plannedAt: string | null;
  createdAt: string;
  bucket: ReviewQueueSpecificBucket;
  reviewRequestedAt: string | null;
  waitDaysUtc: number | null;
  ageBucket: ReviewQueueAgeSpecificBucket;
}

export interface ReviewQueueResponse {
  organizationId: string;
  readOnly: true;
  externalAnalyticsAvailable: false;
  definition: typeof ANALYTICS_REVIEW_QUEUE_DEFINITION;
  asOfUtc: string;
  asOfUtcDay: string;
  dayStartUtc: string;
  dayEndExclusiveUtc: string;
  filters: {
    startDate: string | null;
    endDate: string | null;
    windowSource: ReviewQueueWindowSource;
    campaignId: string | null;
    campaignName: string | null;
    bucket: ReviewQueueBucket;
    ageBucket: ReviewQueueAgeBucket;
    sort: ReviewQueueSortOrder;
  };
  counts: ReviewQueueCounts;
  ageCounts: ReviewQueueAgeCounts;
  dataQuality: {
    foreignOrMissingCampaignExcluded: number;
    maxTake: number;
  };
  reconciliation: {
    bucketSumsMatchAll: boolean;
    selectedTotalMatchesBucket: boolean;
    ageSumsMatchSelectedBucket: boolean;
    selectedAgeTotalMatchesAge: boolean;
  };
  selectedBucketTotal: number;
  selectedAgeTotal: number;
  take: number;
  nextCursor: string | null;
  items: ReviewQueueItem[];
}

export function getUtcDayBounds(asOf: Date): {
  utcDay: string;
  dayStart: Date;
  dayEndExclusive: Date;
} {
  const y = asOf.getUTCFullYear();
  const m = asOf.getUTCMonth();
  const d = asOf.getUTCDate();
  const dayStart = new Date(Date.UTC(y, m, d, 0, 0, 0, 0));
  const dayEndExclusive = new Date(Date.UTC(y, m, d + 1, 0, 0, 0, 0));
  return {
    utcDay: dayStart.toISOString().slice(0, 10),
    dayStart,
    dayEndExclusive,
  };
}

export function classifyReviewQueueBucket(
  plannedAt: Date | string | null,
  asOf: Date,
): ReviewQueueSpecificBucket {
  if (plannedAt === null) return "UNSCHEDULED";
  const plannedMs =
    plannedAt instanceof Date ? plannedAt.getTime() : Date.parse(plannedAt);
  const { dayStart, dayEndExclusive } = getUtcDayBounds(asOf);
  if (plannedMs < dayStart.getTime()) return "OVERDUE_PLAN";
  if (plannedMs < dayEndExclusive.getTime()) return "DUE_TODAY";
  return "LATER_PLAN";
}

export function resolveReviewQueueWindowSource(
  startDate: string | null,
  endDate: string | null,
): ReviewQueueWindowSource {
  if (startDate && endDate) return "EXPLICIT_BOUNDED";
  if (startDate) return "START_ONLY";
  if (endDate) return "END_ONLY";
  return "ALL_TIME";
}

export function getCountForReviewQueueBucket(
  counts: ReviewQueueCounts,
  bucket: ReviewQueueBucket,
): number {
  switch (bucket) {
    case "OVERDUE_PLAN":
      return counts.overduePlan;
    case "DUE_TODAY":
      return counts.dueToday;
    case "LATER_PLAN":
      return counts.laterPlan;
    case "UNSCHEDULED":
      return counts.unscheduled;
    case "ALL":
      return counts.all;
  }
}

export function getElapsedUtcCalendarDays(
  requestedAt: Date | string,
  asOf: Date,
): number {
  const reqDate =
    requestedAt instanceof Date ? requestedAt : new Date(requestedAt);
  const reqStartMs = getUtcDayBounds(reqDate).dayStart.getTime();
  const asOfStartMs = getUtcDayBounds(asOf).dayStart.getTime();
  return Math.floor((asOfStartMs - reqStartMs) / 86_400_000);
}

export function classifyReviewQueueAgeBucket(
  requestedAt: Date | string | null,
  asOf: Date,
): ReviewQueueAgeSpecificBucket {
  if (requestedAt === null) return "UNKNOWN";
  const reqDate =
    requestedAt instanceof Date ? requestedAt : new Date(requestedAt);
  if (Number.isNaN(reqDate.getTime()) || reqDate.getTime() > asOf.getTime()) {
    return "UNKNOWN";
  }
  const days = getElapsedUtcCalendarDays(reqDate, asOf);
  if (days <= 0) return "TODAY";
  if (days <= 2) return "DAYS_1_2";
  if (days <= 6) return "DAYS_3_6";
  return "DAYS_7_PLUS";
}

export function getCountForReviewQueueAgeBucket(
  ageCounts: ReviewQueueAgeCounts,
  ageBucket: ReviewQueueAgeBucket,
): number {
  switch (ageBucket) {
    case "TODAY":
      return ageCounts.today;
    case "DAYS_1_2":
      return ageCounts.days1To2;
    case "DAYS_3_6":
      return ageCounts.days3To6;
    case "DAYS_7_PLUS":
      return ageCounts.days7Plus;
    case "UNKNOWN":
      return ageCounts.unknown;
    case "ALL":
      return ageCounts.all;
  }
}

const ISO_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

function isIsoInstant(value: string): boolean {
  return ISO_OFFSET_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

const nonNegInt = z.number().int().nonnegative().safe();
const isoString = z.string().refine(isIsoInstant, "Expected ISO datetime.");

const reviewQueueItemSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    revision: z.number().int().min(1).safe(),
    platform: z.string(),
    plannedAt: isoString.nullable(),
    createdAt: isoString,
    bucket: z.enum(REVIEW_QUEUE_SPECIFIC_BUCKETS),
    reviewRequestedAt: isoString.nullable(),
    waitDaysUtc: nonNegInt.nullable(),
    ageBucket: z.enum(REVIEW_QUEUE_AGE_SPECIFIC_BUCKETS),
  })
  .strict();

const reviewQueueResponseSchema = z
  .object({
    organizationId: z.string().min(1),
    readOnly: z.literal(true),
    externalAnalyticsAvailable: z.literal(false),
    definition: z
      .object({
        unit: z.literal(ANALYTICS_REVIEW_QUEUE_DEFINITION.unit),
        statusScope: z.literal(ANALYTICS_REVIEW_QUEUE_DEFINITION.statusScope),
        cohortTimestampField: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.cohortTimestampField,
        ),
        planningTimestampField: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.planningTimestampField,
        ),
        reviewRequestTimestampField: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.reviewRequestTimestampField,
        ),
        dayBoundaryRule: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.dayBoundaryRule,
        ),
        ageGroupRule: z.literal(ANALYTICS_REVIEW_QUEUE_DEFINITION.ageGroupRule),
        scopeNotice: z.literal(ANALYTICS_REVIEW_QUEUE_DEFINITION.scopeNotice),
        honestyNotice: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.honestyNotice,
        ),
      })
      .strict(),
    asOfUtc: isoString,
    asOfUtcDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dayStartUtc: isoString,
    dayEndExclusiveUtc: isoString,
    filters: z
      .object({
        startDate: isoString.nullable(),
        endDate: isoString.nullable(),
        windowSource: z.enum([
          "ALL_TIME",
          "START_ONLY",
          "END_ONLY",
          "EXPLICIT_BOUNDED",
        ]),
        campaignId: z.string().uuid().nullable(),
        campaignName: z.string().nullable(),
        bucket: z.enum(REVIEW_QUEUE_BUCKETS),
        ageBucket: z.enum(REVIEW_QUEUE_AGE_BUCKETS),
        sort: z.enum(REVIEW_QUEUE_SORT_ORDERS),
      })
      .strict(),
    counts: z
      .object({
        all: nonNegInt,
        overduePlan: nonNegInt,
        dueToday: nonNegInt,
        laterPlan: nonNegInt,
        unscheduled: nonNegInt,
      })
      .strict(),
    ageCounts: z
      .object({
        all: nonNegInt,
        today: nonNegInt,
        days1To2: nonNegInt,
        days3To6: nonNegInt,
        days7Plus: nonNegInt,
        unknown: nonNegInt,
      })
      .strict(),
    dataQuality: z
      .object({
        foreignOrMissingCampaignExcluded: nonNegInt,
        maxTake: z.literal(REVIEW_QUEUE_MAX_TAKE),
      })
      .strict(),
    reconciliation: z
      .object({
        bucketSumsMatchAll: z.literal(true),
        selectedTotalMatchesBucket: z.literal(true),
        ageSumsMatchSelectedBucket: z.literal(true),
        selectedAgeTotalMatchesAge: z.literal(true),
      })
      .strict(),
    selectedBucketTotal: nonNegInt,
    selectedAgeTotal: nonNegInt,
    take: z.number().int().min(1).max(REVIEW_QUEUE_MAX_TAKE),
    nextCursor: z.string().min(1).max(1024).nullable(),
    items: z.array(reviewQueueItemSchema).max(REVIEW_QUEUE_MAX_TAKE),
  })
  .strict();

export function validateReviewQueueResponse(
  raw: unknown,
  expected: {
    organizationId: string;
    startDate: string | null;
    endDate: string | null;
    campaignId: string | null;
    bucket: ReviewQueueBucket;
    ageBucket?: ReviewQueueAgeBucket;
    sort?: ReviewQueueSortOrder;
    take: number;
    asOfUtcDay?: string | null;
  },
):
  | { ok: true; data: ReviewQueueResponse }
  | { ok: false; code: "UTC_DAY_ROLLOVER" | "INVALID"; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue response could not be validated.",
    };
  }
  if (findForbiddenReviewQueueFields(raw).length > 0) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue response contained disallowed fields.",
    };
  }
  const parsed = reviewQueueResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue response did not match the expected contract.",
    };
  }
  const doc = parsed.data;
  if (doc.organizationId !== expected.organizationId) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue workspace did not match the active workspace.",
    };
  }
  const expWindowSource = resolveReviewQueueWindowSource(
    expected.startDate,
    expected.endDate,
  );
  const expAgeBucket = expected.ageBucket ?? "ALL";
  const expSort = expected.sort ?? "PLANNED_ASC";
  if (
    !sameInstant(doc.filters.startDate, expected.startDate) ||
    !sameInstant(doc.filters.endDate, expected.endDate) ||
    doc.filters.windowSource !== expWindowSource ||
    (doc.filters.campaignId ?? null) !== expected.campaignId ||
    doc.filters.bucket !== expected.bucket ||
    doc.filters.ageBucket !== expAgeBucket ||
    doc.filters.sort !== expSort ||
    doc.take !== expected.take
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue scope did not match the applied filters.",
    };
  }

  const asOfDate = new Date(doc.asOfUtc);
  const bounds = getUtcDayBounds(asOfDate);
  if (
    doc.asOfUtcDay !== bounds.utcDay ||
    Date.parse(doc.dayStartUtc) !== bounds.dayStart.getTime() ||
    Date.parse(doc.dayEndExclusiveUtc) !== bounds.dayEndExclusive.getTime()
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue UTC day boundaries were inconsistent.",
    };
  }
  if (expected.asOfUtcDay && doc.asOfUtcDay !== expected.asOfUtcDay) {
    return {
      ok: false,
      code: "UTC_DAY_ROLLOVER",
      error:
        "UTC day changed while paging. Restart from the first page to refresh counts.",
    };
  }

  const sum =
    doc.counts.overduePlan +
    doc.counts.dueToday +
    doc.counts.laterPlan +
    doc.counts.unscheduled;
  if (sum !== doc.counts.all) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue bucket totals did not reconcile.",
    };
  }
  if (
    doc.selectedBucketTotal !==
    getCountForReviewQueueBucket(doc.counts, doc.filters.bucket)
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue selected bucket count did not match.",
    };
  }
  const ageSum =
    doc.ageCounts.today +
    doc.ageCounts.days1To2 +
    doc.ageCounts.days3To6 +
    doc.ageCounts.days7Plus +
    doc.ageCounts.unknown;
  if (
    ageSum !== doc.ageCounts.all ||
    doc.ageCounts.all !== doc.selectedBucketTotal
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue age counts did not reconcile.",
    };
  }
  if (
    doc.selectedAgeTotal !==
    getCountForReviewQueueAgeBucket(doc.ageCounts, doc.filters.ageBucket)
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue selected age count did not match.",
    };
  }
  if (
    doc.items.length > doc.take ||
    doc.items.length > doc.selectedAgeTotal ||
    (doc.nextCursor !== null && doc.items.length !== doc.take)
  ) {
    return {
      ok: false,
      code: "INVALID",
      error: "Review queue page bounds were inconsistent.",
    };
  }

  const seenIds = new Set<string>();
  const startMs = expected.startDate ? Date.parse(expected.startDate) : null;
  const endMs = expected.endDate ? Date.parse(expected.endDate) : null;
  const asOfMs = asOfDate.getTime();
  let prevSortMs: number | null | undefined;
  let prevId = "";

  for (const row of doc.items) {
    if (seenIds.has(row.id)) {
      return {
        ok: false,
        code: "INVALID",
        error: "Review queue returned duplicate items.",
      };
    }
    seenIds.add(row.id);
    const createdMs = Date.parse(row.createdAt);
    if (
      (startMs !== null && createdMs < startMs) ||
      (endMs !== null && createdMs > endMs)
    ) {
      return {
        ok: false,
        code: "INVALID",
        error: "Review queue item fell outside the applied creation window.",
      };
    }
    const expectedBucket = classifyReviewQueueBucket(row.plannedAt, asOfDate);
    if (
      row.bucket !== expectedBucket ||
      (expected.bucket !== "ALL" && row.bucket !== expected.bucket)
    ) {
      return {
        ok: false,
        code: "INVALID",
        error: "Review queue item bucket did not match planned date.",
      };
    }
    if (row.reviewRequestedAt === null) {
      if (row.waitDaysUtc !== null || row.ageBucket !== "UNKNOWN") {
        return {
          ok: false,
          code: "INVALID",
          error: "Review queue unknown wait state was inconsistent.",
        };
      }
    } else {
      const reqMs = Date.parse(row.reviewRequestedAt);
      if (reqMs > asOfMs) {
        return {
          ok: false,
          code: "INVALID",
          error: "Review queue request timestamp was in the future.",
        };
      }
      const expDays = getElapsedUtcCalendarDays(
        row.reviewRequestedAt,
        asOfDate,
      );
      const expAge = classifyReviewQueueAgeBucket(
        row.reviewRequestedAt,
        asOfDate,
      );
      if (row.waitDaysUtc !== expDays || row.ageBucket !== expAge) {
        return {
          ok: false,
          code: "INVALID",
          error: "Review queue wait days or age group did not match timestamp.",
        };
      }
    }
    if (expAgeBucket !== "ALL" && row.ageBucket !== expAgeBucket) {
      return {
        ok: false,
        code: "INVALID",
        error: "Review queue item age group did not match active age filter.",
      };
    }

    const currSortMs =
      expSort === "REQUESTED_ASC"
        ? row.reviewRequestedAt === null
          ? null
          : Date.parse(row.reviewRequestedAt)
        : row.plannedAt === null
          ? null
          : Date.parse(row.plannedAt);

    if (prevSortMs !== undefined) {
      if (prevSortMs === null && currSortMs !== null) {
        return {
          ok: false,
          code: "INVALID",
          error:
            "Review queue order placed unknown/null items before dated ones.",
        };
      }
      if (prevSortMs !== null && currSortMs !== null) {
        if (
          currSortMs < prevSortMs ||
          (currSortMs === prevSortMs && row.id <= prevId)
        ) {
          return {
            ok: false,
            code: "INVALID",
            error: "Review queue item ordering was inconsistent.",
          };
        }
      } else if (prevSortMs === null && currSortMs === null) {
        if (row.id <= prevId) {
          return {
            ok: false,
            code: "INVALID",
            error: "Review queue null ordering was inconsistent.",
          };
        }
      }
    }
    prevSortMs = currSortMs;
    prevId = row.id;
  }

  return { ok: true, data: doc };
}
