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
  dayBoundaryRule:
    "UTC calendar day [00:00:00.000Z, next 00:00:00.000Z). Earlier hours on the current UTC day count as Planned today, not Past planned date.",
  scopeNotice:
    "The applied date range filters ContentItem.createdAt (UTC), not planned dates. All-time and one-sided bounds remain exact with no 30-day fallback.",
  honestyNotice:
    "These are internal content planned dates only — never missed provider publishes, elapsed review duration, or historical workflow status.",
} as const;

export const EXTRA_FORBIDDEN_REVIEW_QUEUE_FIELDS = new Set<string>([
  "body",
  "hook",
  "cta",
  "scenes",
  "comments",
  "comment",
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

export interface ReviewQueueItem {
  id: string;
  title: string;
  revision: number;
  platform: string;
  plannedAt: string | null;
  createdAt: string;
  bucket: ReviewQueueSpecificBucket;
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
  };
  counts: ReviewQueueCounts;
  dataQuality: {
    foreignOrMissingCampaignExcluded: number;
    maxTake: number;
  };
  reconciliation: {
    bucketSumsMatchAll: boolean;
    selectedTotalMatchesBucket: boolean;
  };
  selectedBucketTotal: number;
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
        dayBoundaryRule: z.literal(
          ANALYTICS_REVIEW_QUEUE_DEFINITION.dayBoundaryRule,
        ),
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
      })
      .strict(),
    selectedBucketTotal: nonNegInt,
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
  if (
    !sameInstant(doc.filters.startDate, expected.startDate) ||
    !sameInstant(doc.filters.endDate, expected.endDate) ||
    doc.filters.windowSource !== expWindowSource ||
    (doc.filters.campaignId ?? null) !== expected.campaignId ||
    doc.filters.bucket !== expected.bucket ||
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
  if (
    doc.items.length > doc.take ||
    doc.items.length > doc.selectedBucketTotal ||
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
  let prevPlannedMs: number | null | undefined;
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
    const currPlannedMs =
      row.plannedAt === null ? null : Date.parse(row.plannedAt);
    if (prevPlannedMs !== undefined) {
      if (prevPlannedMs === null && currPlannedMs !== null) {
        return {
          ok: false,
          code: "INVALID",
          error:
            "Review queue order placed unscheduled items before dated ones.",
        };
      }
      if (prevPlannedMs !== null && currPlannedMs !== null) {
        if (
          currPlannedMs < prevPlannedMs ||
          (currPlannedMs === prevPlannedMs && row.id <= prevId)
        ) {
          return {
            ok: false,
            code: "INVALID",
            error: "Review queue item ordering was inconsistent.",
          };
        }
      } else if (prevPlannedMs === null && currPlannedMs === null) {
        if (row.id <= prevId) {
          return {
            ok: false,
            code: "INVALID",
            error: "Review queue unscheduled ordering was inconsistent.",
          };
        }
      }
    }
    prevPlannedMs = currPlannedMs;
    prevId = row.id;
  }

  return { ok: true, data: doc };
}
