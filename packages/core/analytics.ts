import { z } from "zod";

export const DEFAULT_ANALYTICS_TAKE = 25;
export const MAX_ANALYTICS_TAKE = 100;
export const DEFAULT_ANALYTICS_TREND_DAYS = 30;
export const MAX_ANALYTICS_TREND_DAYS = 93;
export const MAX_ANALYTICS_PLATFORMS = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const PUBLICATION_ATTEMPT_STATES = [
  "RESERVED",
  "SUBMITTING",
  "UNKNOWN",
  "CONFIRMED",
  "REJECTED",
  "BLOCKED",
] as const;

export type PublicationAttemptState =
  (typeof PUBLICATION_ATTEMPT_STATES)[number];

export const PUBLICATION_OUTCOME_FILTERS = [
  "NO_ATTEMPT",
  ...PUBLICATION_ATTEMPT_STATES,
] as const;

export type PublicationOutcomeFilter =
  (typeof PUBLICATION_OUTCOME_FILTERS)[number];

export const PUBLICATION_COHORT_DEFINITION = {
  unit: "PUBLICATION_INTENT",
  groupingField: "platform",
  cohortTimestampField: "createdAt (UTC)",
  summary:
    "One unit is one PublicationIntent created during the selected UTC window, grouped by its stored platform. Attempt state reflects the current linked PublicationAttempt (matching workspace, content, and recorded revision). Intent status (PREPARED, INVALIDATED, CANCELED) is tracked separately. Preparation alone does not prove publication, and linked attempt outcomes can change after the cohort period ends.",
  outcomeLabels: {
    noAttempt: "No linked attempt",
    RESERVED: "Reserved",
    SUBMITTING: "Submitting",
    UNKNOWN: "Unknown outcome",
    CONFIRMED: "Confirmed",
    REJECTED: "Rejected",
    BLOCKED: "Blocked",
  },
  intentStatusLabels: {
    PREPARED: "Prepared",
    INVALIDATED: "Invalidated",
    CANCELED: "Canceled",
  },
} as const;

export interface PublicationCohortAttemptCounts {
  noAttempt: number;
  RESERVED: number;
  SUBMITTING: number;
  UNKNOWN: number;
  CONFIRMED: number;
  REJECTED: number;
  BLOCKED: number;
}

export interface PublicationCohortIntentStatusCounts {
  PREPARED: number;
  INVALIDATED: number;
  CANCELED: number;
}

export interface PublicationCohortBucket {
  total: number;
  byAttemptState: PublicationCohortAttemptCounts;
  byIntentStatus: PublicationCohortIntentStatusCounts;
}

export function createEmptyPublicationCohortBucket(): PublicationCohortBucket {
  return {
    total: 0,
    byAttemptState: {
      noAttempt: 0,
      RESERVED: 0,
      SUBMITTING: 0,
      UNKNOWN: 0,
      CONFIRMED: 0,
      REJECTED: 0,
      BLOCKED: 0,
    },
    byIntentStatus: {
      PREPARED: 0,
      INVALIDATED: 0,
      CANCELED: 0,
    },
  };
}

export function sumAttemptStateCounts(
  counts: PublicationCohortAttemptCounts,
): number {
  return (
    counts.noAttempt +
    counts.RESERVED +
    counts.SUBMITTING +
    counts.UNKNOWN +
    counts.CONFIRMED +
    counts.REJECTED +
    counts.BLOCKED
  );
}

export function sumIntentStatusCounts(
  counts: PublicationCohortIntentStatusCounts,
): number {
  return counts.PREPARED + counts.INVALIDATED + counts.CANCELED;
}

export function sanitizePublicationOutcomeCode(
  code: string | null | undefined,
): string | null {
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(trimmed) ? trimmed : null;
}

export const ANALYTICS_TREND_METRIC_DEFINITIONS = {
  contentCreated: {
    label: "Content created",
    sourceTable: "ContentItem",
    timestampField: "createdAt",
    rule: "Counts workspace ContentItem records bucketed into UTC calendar days by createdAt within [startDate, endDate].",
  },
  rendersSucceeded: {
    label: "Completed renders",
    sourceTable: "RenderJob",
    timestampField: "completedAt",
    rule: "Counts RenderJob records with status SUCCEEDED and non-null completedAt bucketed into UTC calendar days by completedAt within [startDate, endDate]. Undated, queued, running, failed, and canceled renders are excluded.",
  },
  confirmedPublications: {
    label: "Confirmed publications",
    sourceTable: "PublicationAttempt",
    timestampField: "completedAt",
    rule: "Counts PublicationAttempt records with status CONFIRMED and non-null completedAt bucketed into UTC calendar days by completedAt within [startDate, endDate]. Never inferred from PublicationSchedule records or undated attempts.",
  },
} as const;

export const ANALYTICS_AI_USAGE_DEFINITIONS = {
  aiUsageCalls: {
    label: "AI usage attempts",
    sourceTable: "AIUsage",
    timestampField: "createdAt",
    rule: "Counts logged AIUsage provider attempts bucketed into UTC calendar days by createdAt within [startDate, endDate]. Raw prompts, outputs, credentials, and providerRequestId values are never exposed.",
  },
  tokenTotals: {
    label: "Reported token totals",
    sourceTable: "AIUsage",
    timestampField: "createdAt",
    rule: "Sums reported inputTokens and outputTokens across logged attempts. Missing/null token telemetry is omitted rather than invented and disclosed via tokensUnreportedEvents.",
  },
  estimatedCostUsd: {
    label: "Estimated AI cost",
    sourceTable: "AIUsage",
    timestampField: "createdAt",
    rule: "Sums operator/model-rate estimatedCostUsd only for attempts with non-null estimates. Unpriced periods return null (Unknown) rather than $0.00, and partial coverage is labeled explicitly.",
  },
  mediaActualCostUsd: {
    label: "Media actual charges",
    sourceTable: "MediaGeneration",
    timestampField: "createdAt",
    rule: "Sums MediaGeneration.actualCostUsd (billed settlement amounts) separately by createdAt. Never combined with AIUsage estimatedCostUsd.",
  },
} as const;

export type AiCostStatus = "NONE" | "COMPLETE" | "PARTIAL" | "UNKNOWN";

export const ANALYTICS_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
] as const;

export const ANALYTICS_USAGE_ROLES = ["OWNER", "ADMIN", "ANALYST"] as const;

export const ANALYTICS_DOMAINS = [
  "content",
  "renders",
  "ai",
  "media",
  "publications",
] as const;

export type AnalyticsDomain = (typeof ANALYTICS_DOMAINS)[number];

export const CONTENT_STATUSES = [
  "DRAFT",
  "REVIEW",
  "APPROVED",
  "ARCHIVED",
] as const;

export const JOB_STATUSES = [
  "QUEUED",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
] as const;

export const MEDIA_STATES = [
  "QUEUED",
  "SUBMITTING",
  "PENDING",
  "OUTPUT_READY",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
  "UNKNOWN",
] as const;

export const PUBLICATION_INTENT_STATUSES = [
  "PREPARED",
  "INVALIDATED",
  "CANCELED",
] as const;

export const DOMAIN_STATUS_MAP: Record<AnalyticsDomain, readonly string[]> = {
  content: CONTENT_STATUSES,
  renders: JOB_STATUSES,
  ai: JOB_STATUSES,
  media: MEDIA_STATES,
  publications: PUBLICATION_INTENT_STATUSES,
};

export const EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE =
  "External platform analytics, attribution, and audience metrics are unavailable in ANALYTICS-01A; only internal workspace production records are reported.";

export const FORBIDDEN_ANALYTICS_FIELDS = new Set<string>([
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
  "requestKey",
  "requestHash",
  "runToken",
  "operationKey",
  "providerRequestId",
  "routingMetadata",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "objectKey",
  "brandContext",
  "snapshot",
  "input",
  "output",
  "hook",
  "body",
  "scenes",
  "configuration",
  "policySnapshot",
  "externalAccountId",
  "accountLabel",
]);

const isoDatetimeOptional = z
  .string()
  .datetime({
    offset: true,
    message: "Expected an ISO-8601 datetime with timezone offset.",
  })
  .optional();

const takeQuerySchema = z
  .preprocess(
    (value) => (value === undefined ? undefined : value),
    z.union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "take must be a positive integer.")
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1).max(MAX_ANALYTICS_TAKE)),
      z.number().int().min(1).max(MAX_ANALYTICS_TAKE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_ANALYTICS_TAKE);

function validateDateOrder(
  value: { startDate?: string; endDate?: string },
  ctx: z.RefinementCtx,
) {
  if (!value.startDate || !value.endDate) return;
  const startAt = new Date(value.startDate);
  const endAt = new Date(value.endDate);
  if (startAt > endAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["startDate"],
      message: "startDate must be before or equal to endDate.",
    });
  }
}

function validateBoundedTrendDates(
  value: { startDate?: string; endDate?: string },
  ctx: z.RefinementCtx,
) {
  validateDateOrder(value, ctx);
  if (value.startDate && value.endDate) {
    const startAt = new Date(value.startDate);
    const endAt = new Date(value.endDate);
    if (startAt <= endAt) {
      const startDay = toUtcDateKey(startAt);
      const endDay = toUtcDateKey(endAt);
      const days = countUtcDaysInclusive(startDay, endDay);
      if (days > MAX_ANALYTICS_TREND_DAYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endDate"],
          message: `Trend window cannot exceed ${MAX_ANALYTICS_TREND_DAYS} UTC days.`,
        });
      }
    }
  }
}

export const analyticsWindowQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
  })
  .strict()
  .superRefine(validateDateOrder);

export const analyticsTrendsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    comparePrevious: z.enum(["true", "false"]).optional(),
  })
  .strict()
  .superRefine(validateBoundedTrendDates);

export const analyticsAiUsageTrendsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
  })
  .strict()
  .superRefine(validateBoundedTrendDates);

export const analyticsPublicationPlatformsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    comparePrevious: z.enum(["true", "false"]).optional(),
  })
  .strict()
  .superRefine(validateBoundedTrendDates);

export const analyticsCampaignsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    campaignId: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine(validateDateOrder);

export const analyticsDrilldownQuerySchema = z
  .object({
    domain: z.enum(ANALYTICS_DOMAINS),
    status: z.string().trim().min(1).max(40).optional(),
    campaignId: z.string().uuid().optional(),
    platform: z
      .string()
      .min(1)
      .max(120)
      .refine((v) => v.trim().length > 0, "platform must not be blank.")
      .optional(),
    outcome: z.enum(PUBLICATION_OUTCOME_FILTERS).optional(),
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    validateDateOrder(value, ctx);
    if (
      value.status !== undefined &&
      !DOMAIN_STATUS_MAP[value.domain].includes(value.status)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message: `Status "${value.status}" is not supported for domain "${value.domain}".`,
      });
    }
    if (
      value.campaignId !== undefined &&
      value.domain !== "content" &&
      value.domain !== "publications"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["campaignId"],
        message: `campaignId filtering is only supported for "content" or "publications" analytics.`,
      });
    }
    if (value.platform !== undefined && value.domain !== "publications") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["platform"],
        message: `platform filtering is only supported for "publications" analytics.`,
      });
    }
    if (value.outcome !== undefined && value.domain !== "publications") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outcome"],
        message: `outcome filtering is only supported for "publications" analytics.`,
      });
    }
  });

export type AnalyticsWindowQuery = z.output<typeof analyticsWindowQuerySchema>;
export type AnalyticsTrendsQuery = z.output<typeof analyticsTrendsQuerySchema>;
export type AnalyticsAiUsageTrendsQuery = z.output<
  typeof analyticsAiUsageTrendsQuerySchema
>;
export type AnalyticsPublicationPlatformsQuery = z.output<
  typeof analyticsPublicationPlatformsQuerySchema
>;
export type AnalyticsCampaignsQuery = z.output<
  typeof analyticsCampaignsQuerySchema
>;
export type AnalyticsDrilldownQuery = z.output<
  typeof analyticsDrilldownQuerySchema
>;

export function parseAnalyticsWindowQuery(raw: unknown): AnalyticsWindowQuery {
  return analyticsWindowQuerySchema.parse(raw ?? {});
}

export function parseAnalyticsTrendsQuery(raw: unknown): AnalyticsTrendsQuery {
  return analyticsTrendsQuerySchema.parse(raw ?? {});
}

export function parseAnalyticsAiUsageTrendsQuery(
  raw: unknown,
): AnalyticsAiUsageTrendsQuery {
  return analyticsAiUsageTrendsQuerySchema.parse(raw ?? {});
}

export function parseAnalyticsPublicationPlatformsQuery(
  raw: unknown,
): AnalyticsPublicationPlatformsQuery {
  return analyticsPublicationPlatformsQuerySchema.parse(raw ?? {});
}

export function toUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseUtcDateKeyMs(dayKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) throw new Error(`Invalid UTC day key: ${dayKey}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function addUtcDaysToKey(dayKey: string, delta: number): string {
  return toUtcDateKey(new Date(parseUtcDateKeyMs(dayKey) + delta * MS_PER_DAY));
}

export function countUtcDaysInclusive(
  startDayKey: string,
  endDayKey: string,
): number {
  return (
    Math.floor(
      (parseUtcDateKeyMs(endDayKey) - parseUtcDateKeyMs(startDayKey)) /
        MS_PER_DAY,
    ) + 1
  );
}

export function enumerateUtcDayKeys(
  startDayKey: string,
  endDayKey: string,
): string[] {
  const total = countUtcDaysInclusive(startDayKey, endDayKey);
  if (total < 1 || total > MAX_ANALYTICS_TREND_DAYS) {
    throw new Error(
      `Trend day span (${total}) must be between 1 and ${MAX_ANALYTICS_TREND_DAYS} UTC days.`,
    );
  }
  const out: string[] = [];
  for (let i = 0; i < total; i += 1) {
    out.push(addUtcDaysToKey(startDayKey, i));
  }
  return out;
}

function utcStartOfDayDate(dayKey: string): Date {
  return new Date(parseUtcDateKeyMs(dayKey));
}

function utcEndOfDayDate(dayKey: string): Date {
  return new Date(parseUtcDateKeyMs(dayKey) + MS_PER_DAY - 1);
}

function isUtcDayStartInstant(date: Date): boolean {
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

function isUtcDayEndInstant(date: Date): boolean {
  return (
    date.getUTCHours() === 23 &&
    date.getUTCMinutes() === 59 &&
    date.getUTCSeconds() === 59
  );
}

export type TrendWindowSource =
  | "EXPLICIT"
  | "DEFAULT_LAST_30_UTC_DAYS"
  | "START_BOUNDED_30_UTC_DAYS"
  | "END_BOUNDED_30_UTC_DAYS";

export type TrendPartialReason =
  "IN_PROGRESS_UTC_DAY" | "PARTIAL_RANGE_BOUNDARY";

export interface ResolvedAnalyticsTrendWindow {
  windowSource: TrendWindowSource;
  boundedDefault: boolean;
  maxDays: number;
  startAt: Date;
  endAt: Date;
  startDay: string;
  endDay: string;
  dayCount: number;
  isPartial: boolean;
  dayMeta: Array<{
    date: string;
    isPartial: boolean;
    partialReason: TrendPartialReason | null;
  }>;
  previousPeriod: {
    startAt: Date;
    endAt: Date;
    startDay: string;
    endDay: string;
    isPartial: boolean;
  };
}

export function resolveAnalyticsTrendWindow(
  query: { startDate?: string; endDate?: string },
  now = new Date(),
): ResolvedAnalyticsTrendWindow {
  const todayUtcDay = toUtcDateKey(now);
  let startAt: Date;
  let endAt: Date;
  let windowSource: TrendWindowSource;

  if (query.startDate && query.endDate) {
    startAt = new Date(query.startDate);
    endAt = new Date(query.endDate);
    windowSource = "EXPLICIT";
  } else if (query.startDate) {
    startAt = new Date(query.startDate);
    const startKey = toUtcDateKey(startAt);
    endAt = utcEndOfDayDate(
      addUtcDaysToKey(startKey, DEFAULT_ANALYTICS_TREND_DAYS - 1),
    );
    windowSource = "START_BOUNDED_30_UTC_DAYS";
  } else if (query.endDate) {
    endAt = new Date(query.endDate);
    const endKey = toUtcDateKey(endAt);
    startAt = utcStartOfDayDate(
      addUtcDaysToKey(endKey, -(DEFAULT_ANALYTICS_TREND_DAYS - 1)),
    );
    windowSource = "END_BOUNDED_30_UTC_DAYS";
  } else {
    endAt = utcEndOfDayDate(todayUtcDay);
    startAt = utcStartOfDayDate(
      addUtcDaysToKey(todayUtcDay, -(DEFAULT_ANALYTICS_TREND_DAYS - 1)),
    );
    windowSource = "DEFAULT_LAST_30_UTC_DAYS";
  }

  const startDay = toUtcDateKey(startAt);
  const endDay = toUtcDateKey(endAt);
  const days = enumerateUtcDayKeys(startDay, endDay);
  const startBoundaryPartial = !isUtcDayStartInstant(startAt);
  const endBoundaryPartial = !isUtcDayEndInstant(endAt);

  const dayMeta = days.map((day) => {
    const isCurrentOrFuture = day >= todayUtcDay;
    const hasBoundaryCut =
      (day === startDay && startBoundaryPartial) ||
      (day === endDay && endBoundaryPartial);
    const partialReason: TrendPartialReason | null = isCurrentOrFuture
      ? "IN_PROGRESS_UTC_DAY"
      : hasBoundaryCut
        ? "PARTIAL_RANGE_BOUNDARY"
        : null;
    return {
      date: day,
      isPartial: partialReason !== null,
      partialReason,
    };
  });

  const durationMs = endAt.getTime() - startAt.getTime();
  const previousEndAt = new Date(startAt.getTime() - 1);
  const previousStartAt = new Date(previousEndAt.getTime() - durationMs);
  const previousStartDay = toUtcDateKey(previousStartAt);
  const previousEndDay = toUtcDateKey(previousEndAt);
  const previousPartial =
    previousEndDay >= todayUtcDay ||
    !isUtcDayStartInstant(previousStartAt) ||
    !isUtcDayEndInstant(previousEndAt);

  return {
    windowSource,
    boundedDefault: windowSource !== "EXPLICIT",
    maxDays: MAX_ANALYTICS_TREND_DAYS,
    startAt,
    endAt,
    startDay,
    endDay,
    dayCount: days.length,
    isPartial: dayMeta.some((entry) => entry.isPartial),
    dayMeta,
    previousPeriod: {
      startAt: previousStartAt,
      endAt: previousEndAt,
      startDay: previousStartDay,
      endDay: previousEndDay,
      isPartial: previousPartial,
    },
  };
}

export interface PeriodMetricComparison {
  current: number;
  previous: number;
  delta: number;
  percentChange: number | null;
  baselineStatus: "ZERO_BASELINE" | "NON_ZERO_BASELINE";
}

export function compareTrendMetric(
  current: number,
  previous: number,
): PeriodMetricComparison {
  const delta = current - previous;
  if (previous <= 0) {
    return {
      current,
      previous,
      delta,
      percentChange: null,
      baselineStatus: "ZERO_BASELINE",
    };
  }
  return {
    current,
    previous,
    delta,
    percentChange: Math.round((delta / previous) * 1000) / 10,
    baselineStatus: "NON_ZERO_BASELINE",
  };
}

export function parseAnalyticsCampaignsQuery(
  raw: unknown,
): AnalyticsCampaignsQuery {
  return analyticsCampaignsQuerySchema.parse(raw ?? {});
}

export function parseAnalyticsDrilldownQuery(
  raw: unknown,
): AnalyticsDrilldownQuery {
  return analyticsDrilldownQuerySchema.parse(raw ?? {});
}

export function buildCreatedAtFilter(query: {
  startDate?: string;
  endDate?: string;
}): { gte?: Date; lte?: Date } | undefined {
  if (!query.startDate && !query.endDate) return undefined;
  return {
    ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
    ...(query.endDate ? { lte: new Date(query.endDate) } : {}),
  };
}

export function computeRatePercent(
  numerator: number,
  denominator: number,
): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function roundUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function classifyAiCostStatus(
  totalEvents: number,
  pricedEvents: number,
): {
  costStatus: AiCostStatus;
  pricedEvents: number;
  unpricedEvents: number;
  estimateCoveragePercent: number | null;
} {
  const safeTotal = Math.max(0, totalEvents);
  const safePriced = Math.min(safeTotal, Math.max(0, pricedEvents));
  const unpricedEvents = Math.max(0, safeTotal - safePriced);
  if (safeTotal === 0) {
    return {
      costStatus: "NONE",
      pricedEvents: 0,
      unpricedEvents: 0,
      estimateCoveragePercent: null,
    };
  }
  if (safePriced === 0) {
    return {
      costStatus: "UNKNOWN",
      pricedEvents: 0,
      unpricedEvents: safeTotal,
      estimateCoveragePercent: 0,
    };
  }
  if (safePriced < safeTotal) {
    return {
      costStatus: "PARTIAL",
      pricedEvents: safePriced,
      unpricedEvents,
      estimateCoveragePercent: computeRatePercent(safePriced, safeTotal),
    };
  }
  return {
    costStatus: "COMPLETE",
    pricedEvents: safeTotal,
    unpricedEvents: 0,
    estimateCoveragePercent: 100,
  };
}

export interface AiUsageRecordInput {
  provider: string;
  model: string;
  qualityTier: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  latencyMs: number;
  success: boolean;
  fallback: boolean;
  unknownOutcome: boolean;
}

export interface AiProviderModelBreakdown {
  provider: string;
  model: string;
  qualityTier: string;
  events: number;
  succeeded: number;
  failed: number;
  fallbackCount: number;
  unknownOutcomeCount: number;
  inputTokens: number;
  outputTokens: number;
  pricedEvents: number;
  unpricedEvents: number;
  estimateCoveragePercent: number | null;
  costStatus: AiCostStatus;
  estimatedCostUsd: number | null;
  knownEstimatedCostUsd: number | null;
  avgLatencyMs: number | null;
}

export interface AiUsageGroupInput {
  provider: string;
  model: string;
  qualityTier: string;
  success: boolean;
  fallback: boolean;
  unknownOutcome: boolean;
  events: number;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  totalLatencyMs: number | null;
  pricedEvents?: number;
  tokenReportedEvents?: number;
}

export function aggregateAiUsageRows(rows: readonly AiUsageRecordInput[]) {
  return aggregateAiUsageGroups(
    rows.map((row) => ({
      ...row,
      events: 1,
      totalLatencyMs: row.latencyMs,
      pricedEvents:
        row.estimatedCostUsd !== null && row.estimatedCostUsd !== undefined
          ? 1
          : 0,
      tokenReportedEvents:
        row.inputTokens !== null || row.outputTokens !== null ? 1 : 0,
    })),
  );
}

export function aggregateAiUsageGroups(rows: readonly AiUsageGroupInput[]): {
  totals: {
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    tokenReportedEvents: number;
    tokensUnreportedEvents: number;
    pricedEvents: number;
    unpricedEvents: number;
    estimateCoveragePercent: number | null;
    costStatus: AiCostStatus;
    estimatedCostUsd: number | null;
    knownEstimatedCostUsd: number | null;
    avgLatencyMs: number | null;
  };
  byProviderModel: AiProviderModelBreakdown[];
} {
  let events = 0;
  let succeeded = 0;
  let failed = 0;
  let fallbackCount = 0;
  let unknownOutcomeCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let tokenReportedEvents = 0;
  let pricedEvents = 0;
  let estimatedCostUsd = 0;
  let totalLatency = 0;

  const grouped = new Map<
    string,
    {
      provider: string;
      model: string;
      qualityTier: string;
      events: number;
      succeeded: number;
      failed: number;
      fallbackCount: number;
      unknownOutcomeCount: number;
      inputTokens: number;
      outputTokens: number;
      pricedEvents: number;
      estimatedCostUsd: number;
      totalLatency: number;
    }
  >();

  for (const row of rows) {
    events += row.events;
    if (row.success) succeeded += row.events;
    else failed += row.events;
    if (row.fallback) fallbackCount += row.events;
    if (row.unknownOutcome) unknownOutcomeCount += row.events;
    const inTok = row.inputTokens ?? 0;
    const outTok = row.outputTokens ?? 0;
    const rowPriced =
      row.pricedEvents !== undefined
        ? row.pricedEvents
        : row.estimatedCostUsd !== null && row.estimatedCostUsd !== undefined
          ? row.events
          : 0;
    const rowTokReported =
      row.tokenReportedEvents !== undefined
        ? row.tokenReportedEvents
        : row.inputTokens !== null || row.outputTokens !== null
          ? row.events
          : 0;
    const cost = row.estimatedCostUsd ?? 0;
    inputTokens += inTok;
    outputTokens += outTok;
    tokenReportedEvents += rowTokReported;
    pricedEvents += rowPriced;
    estimatedCostUsd += cost;
    totalLatency += row.totalLatencyMs ?? 0;

    const key = `${row.provider}\u0000${row.model}\u0000${row.qualityTier}`;
    const existing = grouped.get(key) ?? {
      provider: row.provider,
      model: row.model,
      qualityTier: row.qualityTier,
      events: 0,
      succeeded: 0,
      failed: 0,
      fallbackCount: 0,
      unknownOutcomeCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      pricedEvents: 0,
      estimatedCostUsd: 0,
      totalLatency: 0,
    };
    existing.events += row.events;
    if (row.success) existing.succeeded += row.events;
    else existing.failed += row.events;
    if (row.fallback) existing.fallbackCount += row.events;
    if (row.unknownOutcome) existing.unknownOutcomeCount += row.events;
    existing.inputTokens += inTok;
    existing.outputTokens += outTok;
    existing.pricedEvents += rowPriced;
    existing.estimatedCostUsd += cost;
    existing.totalLatency += row.totalLatencyMs ?? 0;
    grouped.set(key, existing);
  }

  const byProviderModel: AiProviderModelBreakdown[] = [...grouped.values()]
    .map((item) => {
      const itemCostMeta = classifyAiCostStatus(item.events, item.pricedEvents);
      const itemKnown =
        item.pricedEvents > 0 ? roundUsd(item.estimatedCostUsd) : null;
      return {
        provider: item.provider,
        model: item.model,
        qualityTier: item.qualityTier,
        events: item.events,
        succeeded: item.succeeded,
        failed: item.failed,
        fallbackCount: item.fallbackCount,
        unknownOutcomeCount: item.unknownOutcomeCount,
        inputTokens: item.inputTokens,
        outputTokens: item.outputTokens,
        pricedEvents: itemCostMeta.pricedEvents,
        unpricedEvents: itemCostMeta.unpricedEvents,
        estimateCoveragePercent: itemCostMeta.estimateCoveragePercent,
        costStatus: itemCostMeta.costStatus,
        estimatedCostUsd:
          itemCostMeta.costStatus === "UNKNOWN"
            ? null
            : roundUsd(item.estimatedCostUsd),
        knownEstimatedCostUsd: itemKnown,
        avgLatencyMs:
          item.events > 0 ? Math.round(item.totalLatency / item.events) : null,
      };
    })
    .sort(
      (a, b) =>
        b.events - a.events ||
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model) ||
        a.qualityTier.localeCompare(b.qualityTier),
    );

  const totalCostMeta = classifyAiCostStatus(events, pricedEvents);
  const knownEstimatedCostUsd =
    pricedEvents > 0 ? roundUsd(estimatedCostUsd) : null;

  return {
    totals: {
      events,
      succeeded,
      failed,
      fallbackCount,
      unknownOutcomeCount,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      tokenReportedEvents,
      tokensUnreportedEvents: Math.max(0, events - tokenReportedEvents),
      pricedEvents: totalCostMeta.pricedEvents,
      unpricedEvents: totalCostMeta.unpricedEvents,
      estimateCoveragePercent: totalCostMeta.estimateCoveragePercent,
      costStatus: totalCostMeta.costStatus,
      estimatedCostUsd:
        totalCostMeta.costStatus === "UNKNOWN"
          ? null
          : roundUsd(estimatedCostUsd),
      knownEstimatedCostUsd,
      avgLatencyMs: events > 0 ? Math.round(totalLatency / events) : null,
    },
    byProviderModel,
  };
}

export function findForbiddenAnalyticsFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenAnalyticsFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (FORBIDDEN_ANALYTICS_FIELDS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenAnalyticsFields(nested, nextPath));
    }
  }
  return hits;
}

const UNSAFE_CSV_CONTROL_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/**
 * Strips unsafe C0/C1 control characters, preserves multiline LF and valid
 * Unicode, neutralizes spreadsheet formula triggers (CWE-1236) including
 * leading-whitespace-padded formulas, and applies RFC-4180 quoting.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  const rawText = value instanceof Date ? value.toISOString() : String(value);
  const cleaned = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(UNSAFE_CSV_CONTROL_CHARS, "");

  const strippedLeading = cleaned.replace(
    /^[\s\u00A0\uFEFF\u200B-\u200D]+/,
    "",
  );
  const isFormulaTrigger =
    /^[=+\-@\t\r]/.test(cleaned) || /^[=+\-@]/.test(strippedLeading);
  const formulaSafe = isFormulaTrigger ? `'${cleaned}` : cleaned;

  const escaped = formulaSafe.replace(/"/g, '""');
  const needsQuotes =
    /[",\n\r]/.test(formulaSafe) ||
    isFormulaTrigger ||
    formulaSafe !== formulaSafe.trim();

  return needsQuotes ? `"${escaped}"` : escaped;
}

export function formatCsvRow(cells: readonly unknown[]): string {
  return cells.map((cell) => sanitizeCsvCell(cell)).join(",");
}

export const ANALYTICS_CSV_HEADERS = [
  "section",
  "record_type",
  "scope_or_id",
  "date_or_period",
  "status_or_role",
  "primary_label",
  "metric_1_label",
  "metric_1_value",
  "metric_2_label",
  "metric_2_value",
  "metric_3_label",
  "metric_3_value",
  "notes",
] as const;

export interface AnalyticsCsvReportInput {
  readOnly: boolean;
  scope: string;
  generatedAt: string;
  role: string;
  externalAnalyticsAvailable: boolean;
  externalMetricsNotice: string;
  window: { startDate: string | null; endDate: string | null };
  limits: {
    campaignsPageTake: number;
    drilldownPageTake: number;
    campaignsLoaded: number;
    campaignsTotalCount: number;
    campaignsTruncated: boolean;
    drilldownLoaded: number;
    drilldownTotalCount: number;
    drilldownTruncated: boolean;
    paginationNotice: string;
    trendsMaxDays: number;
    trendsIncluded: boolean;
    aiUsageTrendsIncluded?: boolean;
    trendsUnavailableReason: string | null;
  };
  overview: {
    content: {
      total: number;
      byStatus: {
        DRAFT: number;
        REVIEW: number;
        APPROVED: number;
        ARCHIVED: number;
      };
      approvalRatePercent: number | null;
    };
    campaigns: { total: number };
    assets: {
      total: number;
      active: number;
      archived: number;
      totalBytes: number;
    };
    production: {
      aiJobs: { total: number; succeeded: number; failed: number };
      renderJobs: { total: number; succeeded: number; approved: number };
      mediaGenerations: { total: number; succeeded: number; failed: number };
    };
    publishing: {
      activeConnections: number;
      intents: { total: number };
      schedules: { total: number; scheduled: number };
      attempts: { total: number; confirmed: number; unknown: number };
    };
  };
  trends?: {
    window: {
      startDay: string;
      endDay: string;
      dayCount: number;
      windowSource: string;
      isPartial: boolean;
    };
    filters: { campaignId: string | null; campaignName: string | null };
    totals: {
      contentCreated: number;
      rendersSucceeded: number;
      confirmedPublications: number;
    };
    comparison: {
      previousWindow: { startDay: string; endDay: string; dayCount: number };
      metrics: {
        contentCreated: PeriodMetricComparison;
        rendersSucceeded: PeriodMetricComparison;
        confirmedPublications: PeriodMetricComparison;
      };
    } | null;
    days: Array<{
      date: string;
      contentCreated: number;
      rendersSucceeded: number;
      confirmedPublications: number;
      isPartial: boolean;
      partialReason: string | null;
    }>;
  } | null;
  campaigns: {
    totalCount: number;
    nextCursor: string | null;
    items: Array<{
      id: string;
      name: string;
      goal: string;
      contentTotal: number;
      approvalRatePercent: number | null;
      publicationIntentCount: number;
      confirmedPublicationCount: number;
    }>;
  };
  aiUsage: {
    totals: {
      events: number;
      succeeded: number;
      failed: number;
      unknownOutcomeCount: number;
      inputTokens: number;
      outputTokens: number;
      tokensUnreportedEvents?: number;
      pricedEvents?: number;
      unpricedEvents?: number;
      estimateCoveragePercent?: number | null;
      costStatus?: AiCostStatus;
      estimatedCostUsd: number | null;
      mediaGenerations: number;
      mediaQuotedCredits: number;
      mediaActualCostStatus?: AiCostStatus;
      mediaActualCostUsd: number | null;
    };
    byProviderModel: Array<{
      provider: string;
      model: string;
      qualityTier: string;
      events: number;
      succeeded: number;
      failed: number;
      inputTokens: number;
      outputTokens: number;
      pricedEvents?: number;
      estimateCoveragePercent?: number | null;
      costStatus?: AiCostStatus;
      estimatedCostUsd: number | null;
    }>;
  } | null;
  aiUsageTrends?: {
    window: { startDay: string; endDay: string; dayCount: number };
    days: Array<{
      date: string;
      events: number;
      succeeded: number;
      failed: number;
      unknownOutcomeCount: number;
      inputTokens: number;
      outputTokens: number;
      tokensUnreportedEvents: number;
      pricedEvents: number;
      estimateCoveragePercent: number | null;
      costStatus: AiCostStatus;
      estimatedCostUsd: number | null;
      mediaGenerations: number;
      mediaQuotedCredits: number;
      mediaActualCostStatus: AiCostStatus;
      mediaActualCostUsd: number | null;
      isPartial: boolean;
      partialReason: string | null;
    }>;
  } | null;
  drilldown: {
    domain: string;
    totalCount: number;
    nextCursor: string | null;
    items: Array<Record<string, unknown>>;
  };
  publicationPlatforms?: PublicationPlatformsCsvPayload | null;
}

export interface PublicationPlatformCsvRow {
  platform: string;
  presence: "CURRENT_ONLY" | "PREVIOUS_ONLY" | "BOTH";
  current: PublicationCohortBucket;
  previous: PublicationCohortBucket | null;
  comparison: {
    total: PeriodMetricComparison;
    confirmed: PeriodMetricComparison;
  } | null;
}

export interface PublicationPlatformsCsvPayload {
  readOnly: boolean;
  externalAnalyticsAvailable: boolean;
  externalMetricsNotice: string;
  cohortDefinition: typeof PUBLICATION_COHORT_DEFINITION;
  window: {
    startDay: string;
    endDay: string;
    dayCount: number;
    windowSource: string;
    isPartial: boolean;
  };
  previousWindow: {
    startDay: string;
    endDay: string;
    dayCount: number;
    isPartial: boolean;
  } | null;
  filters: {
    campaignId: string | null;
    campaignName: string | null;
  };
  comparisonAvailable: boolean;
  totals: {
    current: PublicationCohortBucket;
    previous: PublicationCohortBucket | null;
    comparison: {
      total: PeriodMetricComparison;
      confirmed: PeriodMetricComparison;
    } | null;
  };
  platforms: PublicationPlatformCsvRow[];
  dataQuality: {
    rawIntentCount: number;
    eligibleIntentCount: number;
    foreignOrMissingContentExcluded: number;
    foreignOrMissingCampaignExcluded: number;
    inconsistentAttemptLinksExcluded: number;
    previousRawIntentCount: number | null;
    previousEligibleIntentCount: number | null;
    previousForeignOrMissingContentExcluded: number | null;
    previousForeignOrMissingCampaignExcluded: number | null;
    previousInconsistentAttemptLinksExcluded: number | null;
    diagnosticsScope?:
      "WORKSPACE_WINDOW" | "WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION";
    rawIntentCountScope?: "WORKSPACE_WINDOW";
    exclusionsScope?: "WORKSPACE_WINDOW";
    eligibleIntentCountScope?: "WORKSPACE_WINDOW" | "CAMPAIGN_SELECTION";
    otherCampaignOrUnassignedExcluded?: number;
    previousOtherCampaignOrUnassignedExcluded?: number | null;
    totalPlatformCount?: number;
    returnedPlatformCount?: number;
    omittedPlatformCount?: number;
    omittedCurrentIntentCount?: number;
    omittedPreviousIntentCount?: number | null;
    workspaceDiagnostics?: {
      scope: "WORKSPACE_WINDOW";
      current: {
        rawIntentCount: number;
        eligibleIntentCount: number;
        foreignOrMissingContentExcluded: number;
        foreignOrMissingCampaignExcluded: number;
        otherCampaignOrUnassignedIntentCount: number;
      };
      previous: {
        rawIntentCount: number;
        eligibleIntentCount: number;
        foreignOrMissingContentExcluded: number;
        foreignOrMissingCampaignExcluded: number;
        otherCampaignOrUnassignedIntentCount: number;
      } | null;
    };
    selectionDiagnostics?: {
      scope: "WORKSPACE_WINDOW" | "CAMPAIGN_SELECTION";
      campaignId: string | null;
      current: {
        eligibleIntentCount: number;
        inconsistentAttemptLinksExcluded: number;
        returnedIntentCount: number;
        omittedIntentCount: number;
      };
      previous: {
        eligibleIntentCount: number;
        inconsistentAttemptLinksExcluded: number;
        returnedIntentCount: number;
        omittedIntentCount: number;
      } | null;
    };
    platformsTruncated: boolean;
    preparationCountedAsPublishing: false;
    outcomesMutableAfterPeriod: true;
    olderRevisionsPreserved: true;
  };
}

export const PUBLICATION_PLATFORMS_CSV_HEADERS = [
  "record_type",
  "platform",
  "presence",
  "current_period",
  "previous_period",
  "campaign_scope",
  "current_total_intents",
  "previous_total_intents",
  "total_delta",
  "total_baseline_status",
  "total_percent_change",
  "current_no_attempt",
  "current_reserved",
  "current_submitting",
  "current_unknown",
  "current_confirmed",
  "current_rejected",
  "current_blocked",
  "current_prepared",
  "current_invalidated",
  "current_canceled",
  "previous_no_attempt",
  "previous_confirmed",
  "notes",
] as const;

export type PublicationPlatformExportScope =
  "ALL_RETURNED" | "VISIBLE_FILTERED";

export function serializePublicationPlatformsCsv(input: {
  role: string;
  generatedAt: string;
  data: PublicationPlatformsCsvPayload;
  exportScope?: PublicationPlatformExportScope;
  rowsOverride?: readonly PublicationPlatformCsvRow[];
  searchFilter?: string;
  sortOrder?: string;
}): string {
  const forbiddenHits = findForbiddenAnalyticsFields(input);
  if (forbiddenHits.length > 0) {
    throw new Error(
      `Refusing platform CSV export with forbidden fields: ${forbiddenHits.join(", ")}`,
    );
  }
  const { data } = input;
  const exportScope: PublicationPlatformExportScope =
    input.exportScope ?? "ALL_RETURNED";
  const exportedRows = input.rowsOverride ?? data.platforms;
  const returnedCount =
    data.dataQuality.returnedPlatformCount ?? data.platforms.length;
  const totalCount =
    data.dataQuality.totalPlatformCount ?? data.platforms.length;
  const omittedCount = data.dataQuality.omittedPlatformCount ?? 0;
  const trimmedSearch = (input.searchFilter ?? "").trim();
  const sortOrder = input.sortOrder ?? "current_desc";
  const currentPeriod = `${data.window.startDay}..${data.window.endDay} (${data.window.dayCount} UTC days${data.window.isPartial ? ", partial" : ""})`;
  const previousPeriod =
    data.comparisonAvailable && data.previousWindow
      ? `${data.previousWindow.startDay}..${data.previousWindow.endDay} (${data.previousWindow.dayCount} UTC days${data.previousWindow.isPartial ? ", partial" : ""})`
      : "comparison-unavailable";
  const campaignScope =
    data.filters.campaignName || data.filters.campaignId || "all-campaigns";

  const rows: string[] = [formatCsvRow(PUBLICATION_PLATFORMS_CSV_HEADERS)];
  rows.push(
    formatCsvRow([
      "metadata",
      "ALL",
      data.comparisonAvailable ? "COMPARISON_ENABLED" : "COMPARISON_DISABLED",
      currentPeriod,
      previousPeriod,
      campaignScope,
      data.totals.current.total,
      data.comparisonAvailable
        ? (data.totals.previous?.total ?? "")
        : "unavailable",
      data.comparisonAvailable
        ? (data.totals.comparison?.total.delta ?? "")
        : "unavailable",
      data.comparisonAvailable
        ? (data.totals.comparison?.total.baselineStatus ?? "UNAVAILABLE")
        : "UNAVAILABLE",
      data.comparisonAvailable
        ? (data.totals.comparison?.total.percentChange ?? "")
        : "unavailable",
      data.totals.current.byAttemptState.noAttempt,
      data.totals.current.byAttemptState.RESERVED,
      data.totals.current.byAttemptState.SUBMITTING,
      data.totals.current.byAttemptState.UNKNOWN,
      data.totals.current.byAttemptState.CONFIRMED,
      data.totals.current.byAttemptState.REJECTED,
      data.totals.current.byAttemptState.BLOCKED,
      data.totals.current.byIntentStatus.PREPARED,
      data.totals.current.byIntentStatus.INVALIDATED,
      data.totals.current.byIntentStatus.CANCELED,
      data.comparisonAvailable
        ? (data.totals.previous?.byAttemptState.noAttempt ?? "")
        : "unavailable",
      data.comparisonAvailable
        ? (data.totals.previous?.byAttemptState.CONFIRMED ?? "")
        : "unavailable",
      `generatedAt=${input.generatedAt}; role=${input.role}; unit=${data.cohortDefinition.unit}; totals_scope=FULL_COHORT; export_scope=${exportScope}; exported_platforms=${exportedRows.length}; returned_platforms=${returnedCount}; total_platforms=${totalCount}; omitted_platforms=${omittedCount}; search_filter=${trimmedSearch || "none"}; sort_order=${sortOrder}; external_analytics_available=false; preparation_counted_as_publishing=false; outcomes_mutable_after_period=true; comparison_available=${data.comparisonAvailable}; diagnostics_scope=${data.dataQuality.diagnosticsScope ?? (data.filters.campaignId ? "WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION" : "WORKSPACE_WINDOW")}; workspace_raw_intents=${data.dataQuality.rawIntentCount}; workspace_excluded_content=${data.dataQuality.foreignOrMissingContentExcluded}; workspace_excluded_campaign=${data.dataQuality.foreignOrMissingCampaignExcluded}; workspace_other_or_unassigned=${data.dataQuality.otherCampaignOrUnassignedExcluded ?? 0}; selection_eligible_intents=${data.dataQuality.eligibleIntentCount}; selection_withheld_attempt_links=${data.dataQuality.inconsistentAttemptLinksExcluded}; omitted_current_intents=${data.dataQuality.omittedCurrentIntentCount ?? 0}; omitted_previous_intents=${data.comparisonAvailable ? (data.dataQuality.omittedPreviousIntentCount ?? 0) : "unavailable"}; platforms_truncated=${data.dataQuality.platformsTruncated}`,
    ]),
  );
  rows.push(
    formatCsvRow([
      "definition",
      "UNIT_AND_OUTCOMES",
      "",
      currentPeriod,
      previousPeriod,
      campaignScope,
      "",
      "",
      "",
      "",
      "",
      data.cohortDefinition.outcomeLabels.noAttempt,
      data.cohortDefinition.outcomeLabels.RESERVED,
      data.cohortDefinition.outcomeLabels.SUBMITTING,
      data.cohortDefinition.outcomeLabels.UNKNOWN,
      data.cohortDefinition.outcomeLabels.CONFIRMED,
      data.cohortDefinition.outcomeLabels.REJECTED,
      data.cohortDefinition.outcomeLabels.BLOCKED,
      data.cohortDefinition.intentStatusLabels.PREPARED,
      data.cohortDefinition.intentStatusLabels.INVALIDATED,
      data.cohortDefinition.intentStatusLabels.CANCELED,
      data.cohortDefinition.outcomeLabels.noAttempt,
      data.cohortDefinition.outcomeLabels.CONFIRMED,
      data.cohortDefinition.summary,
    ]),
  );

  for (const entry of exportedRows) {
    rows.push(
      formatCsvRow([
        "platform",
        entry.platform,
        data.comparisonAvailable ? entry.presence : "COMPARISON_UNAVAILABLE",
        currentPeriod,
        previousPeriod,
        campaignScope,
        entry.current.total,
        data.comparisonAvailable
          ? (entry.previous?.total ?? "")
          : "unavailable",
        data.comparisonAvailable
          ? (entry.comparison?.total.delta ?? "")
          : "unavailable",
        data.comparisonAvailable
          ? (entry.comparison?.total.baselineStatus ?? "UNAVAILABLE")
          : "UNAVAILABLE",
        data.comparisonAvailable
          ? (entry.comparison?.total.percentChange ?? "")
          : "unavailable",
        entry.current.byAttemptState.noAttempt,
        entry.current.byAttemptState.RESERVED,
        entry.current.byAttemptState.SUBMITTING,
        entry.current.byAttemptState.UNKNOWN,
        entry.current.byAttemptState.CONFIRMED,
        entry.current.byAttemptState.REJECTED,
        entry.current.byAttemptState.BLOCKED,
        entry.current.byIntentStatus.PREPARED,
        entry.current.byIntentStatus.INVALIDATED,
        entry.current.byIntentStatus.CANCELED,
        data.comparisonAvailable
          ? (entry.previous?.byAttemptState.noAttempt ?? "")
          : "unavailable",
        data.comparisonAvailable
          ? (entry.previous?.byAttemptState.CONFIRMED ?? "")
          : "unavailable",
        data.comparisonAvailable
          ? "Stored platform cohort; outcomes reflect current linked attempt state."
          : "Stored platform cohort; prior-period comparison unavailable/disabled; outcomes reflect current linked attempt state.",
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function serializeAnalyticsCsvReport(
  report: AnalyticsCsvReportInput,
): string {
  const forbiddenHits = findForbiddenAnalyticsFields(report);
  if (forbiddenHits.length > 0) {
    throw new Error(
      `Refusing CSV export with forbidden fields: ${forbiddenHits.join(", ")}`,
    );
  }

  const windowLabel =
    report.window.startDate || report.window.endDate
      ? `${report.window.startDate ?? "beginning"} to ${report.window.endDate ?? "now"}`
      : "all-recorded-activity";
  const rows: string[] = [formatCsvRow(ANALYTICS_CSV_HEADERS)];

  rows.push(
    formatCsvRow([
      "metadata",
      "report_info",
      report.scope,
      windowLabel,
      report.role,
      `Generated ${report.generatedAt}`,
      "read_only",
      report.readOnly,
      "external_analytics_available",
      report.externalAnalyticsAvailable,
      "trends_included",
      report.limits.trendsIncluded,
      report.externalMetricsNotice,
    ]),
  );
  rows.push(
    formatCsvRow([
      "metadata",
      "completeness",
      report.drilldown.domain,
      windowLabel,
      report.role,
      "Pagination & window limits",
      "campaigns_loaded_of_total",
      `${report.limits.campaignsLoaded}/${report.limits.campaignsTotalCount} (truncated=${report.limits.campaignsTruncated})`,
      "drilldown_loaded_of_total",
      `${report.limits.drilldownLoaded}/${report.limits.drilldownTotalCount} (truncated=${report.limits.drilldownTruncated})`,
      "trends_unavailable_reason",
      report.limits.trendsUnavailableReason ?? "none",
      report.limits.paginationNotice,
    ]),
  );

  rows.push(
    formatCsvRow([
      "overview",
      "content_summary",
      "workspace",
      windowLabel,
      report.role,
      "Workspace content workflow",
      "total",
      report.overview.content.total,
      "approved",
      report.overview.content.byStatus.APPROVED,
      "approval_rate_pct",
      report.overview.content.approvalRatePercent ?? "N/A",
      `DRAFT=${report.overview.content.byStatus.DRAFT}; REVIEW=${report.overview.content.byStatus.REVIEW}; ARCHIVED=${report.overview.content.byStatus.ARCHIVED}`,
    ]),
  );
  rows.push(
    formatCsvRow([
      "overview",
      "production_and_publishing",
      "workspace",
      windowLabel,
      report.role,
      "Production & publishing totals",
      "renders_succeeded_approved",
      `${report.overview.production.renderJobs.succeeded}/${report.overview.production.renderJobs.approved}`,
      "ai_jobs_total_succeeded",
      `${report.overview.production.aiJobs.total}/${report.overview.production.aiJobs.succeeded}`,
      "confirmed_publications",
      report.overview.publishing.attempts.confirmed,
      `campaigns=${report.overview.campaigns.total}; active_connections=${report.overview.publishing.activeConnections}; schedules=${report.overview.publishing.schedules.total}; connections_scope=linked_non_revoked_all_time_readiness_unverified; external_metrics=unavailable`,
    ]),
  );

  if (report.trends) {
    const trendScope =
      report.trends.filters.campaignName ||
      report.trends.filters.campaignId ||
      "all-campaigns";
    if (report.trends.comparison) {
      const comp = report.trends.comparison;
      const priorLabel = `${comp.previousWindow.startDay}..${comp.previousWindow.endDay}`;
      rows.push(
        formatCsvRow([
          "trends",
          "period_comparison",
          trendScope,
          `${report.trends.window.startDay}..${report.trends.window.endDay} vs ${priorLabel}`,
          report.trends.window.windowSource,
          "Equal-length period comparison",
          "content_created_curr_prev",
          `${comp.metrics.contentCreated.current}/${comp.metrics.contentCreated.previous}`,
          "renders_succeeded_curr_prev",
          `${comp.metrics.rendersSucceeded.current}/${comp.metrics.rendersSucceeded.previous}`,
          "confirmed_pubs_curr_prev",
          `${comp.metrics.confirmedPublications.current}/${comp.metrics.confirmedPublications.previous}`,
          `zero_baseline_content=${comp.metrics.contentCreated.baselineStatus}`,
        ]),
      );
    }
    for (const day of report.trends.days) {
      rows.push(
        formatCsvRow([
          "trends",
          "daily_utc",
          trendScope,
          day.date,
          day.isPartial ? day.partialReason || "PARTIAL" : "COMPLETE",
          "Daily workspace production",
          "content_created",
          day.contentCreated,
          "renders_succeeded",
          day.rendersSucceeded,
          "confirmed_publications",
          day.confirmedPublications,
          "Bucketed in UTC",
        ]),
      );
    }
  }

  const usageAllowed = new Set<string>(ANALYTICS_USAGE_ROLES).has(report.role);
  if (usageAllowed && report.aiUsage) {
    const t = report.aiUsage.totals;
    rows.push(
      formatCsvRow([
        "ai_usage",
        "totals",
        "workspace",
        windowLabel,
        report.role,
        "Restricted AI & media usage rollup",
        "calls_ok_fail",
        `${t.events} (${t.succeeded}/${t.failed})`,
        "tokens_in_out",
        `${t.inputTokens}/${t.outputTokens}`,
        "estimated_ai_cost_usd",
        t.costStatus === "UNKNOWN" || t.estimatedCostUsd === null
          ? "Unknown"
          : t.estimatedCostUsd,
        `cost_status=${t.costStatus ?? "COMPLETE"}; coverage=${t.estimateCoveragePercent ?? "N/A"}%; media_actual_usd=${t.mediaActualCostStatus === "UNKNOWN" || t.mediaActualCostUsd === null ? "Unknown" : t.mediaActualCostUsd} (separate from AI estimates)`,
      ]),
    );
    for (const pm of report.aiUsage.byProviderModel) {
      rows.push(
        formatCsvRow([
          "ai_usage",
          "provider_model",
          `${pm.provider}/${pm.model}`,
          windowLabel,
          pm.qualityTier || "default",
          `${pm.provider} / ${pm.model}`,
          "calls_ok_fail",
          `${pm.events} (${pm.succeeded}/${pm.failed})`,
          "tokens_in_out",
          `${pm.inputTokens}/${pm.outputTokens}`,
          "estimated_ai_cost_usd",
          pm.costStatus === "UNKNOWN" || pm.estimatedCostUsd === null
            ? "Unknown"
            : pm.estimatedCostUsd,
          `cost_status=${pm.costStatus ?? "COMPLETE"}`,
        ]),
      );
    }
    for (const day of report.aiUsageTrends?.days ?? []) {
      rows.push(
        formatCsvRow([
          "ai_usage_trends",
          "daily_utc",
          "workspace",
          day.date,
          day.isPartial ? day.partialReason || "PARTIAL" : "COMPLETE",
          "Restricted daily AI & media usage",
          "calls_ok_fail_unknown",
          `${day.events} (${day.succeeded}/${day.failed}/${day.unknownOutcomeCount})`,
          "tokens_in_out",
          `${day.inputTokens}/${day.outputTokens}`,
          "estimated_ai_cost_usd",
          day.costStatus === "UNKNOWN" || day.estimatedCostUsd === null
            ? "Unknown"
            : day.estimatedCostUsd,
          `cost_status=${day.costStatus}; media_actual_usd=${day.mediaActualCostStatus === "UNKNOWN" || day.mediaActualCostUsd === null ? "Unknown" : day.mediaActualCostUsd}`,
        ]),
      );
    }
  }

  const campaignsCompleteness = report.limits.campaignsTruncated
    ? `partial_cursor_page (${report.campaigns.items.length}/${report.campaigns.totalCount})`
    : `complete_window (${report.campaigns.items.length}/${report.campaigns.totalCount})`;
  for (const camp of report.campaigns.items) {
    rows.push(
      formatCsvRow([
        "campaigns",
        "campaign_row",
        camp.id,
        windowLabel,
        campaignsCompleteness,
        camp.name,
        "content_total",
        camp.contentTotal,
        "approval_rate_pct",
        camp.approvalRatePercent ?? "N/A",
        "confirmed_publications",
        camp.confirmedPublicationCount,
        camp.goal,
      ]),
    );
  }

  const drilldownCompleteness = report.limits.drilldownTruncated
    ? `partial_cursor_page (${report.drilldown.items.length}/${report.drilldown.totalCount})`
    : `complete_window (${report.drilldown.items.length}/${report.drilldown.totalCount})`;
  if (report.publicationPlatforms) {
    const pp = report.publicationPlatforms;
    const ppScope =
      pp.filters.campaignName || pp.filters.campaignId || "all-campaigns";
    const ppRange = pp.previousWindow
      ? `${pp.window.startDay}..${pp.window.endDay} vs ${pp.previousWindow.startDay}..${pp.previousWindow.endDay}`
      : `${pp.window.startDay}..${pp.window.endDay}`;
    rows.push(
      formatCsvRow([
        "publication_platforms",
        "cohort_summary",
        ppScope,
        ppRange,
        pp.comparisonAvailable ? "COMPARISON_ENABLED" : "CURRENT_ONLY",
        `Publication cohort summary (${pp.dataQuality.diagnosticsScope ?? (pp.filters.campaignId ? "WORKSPACE_WINDOW_WITH_CAMPAIGN_SELECTION" : "WORKSPACE_WINDOW")})`,
        "workspace_raw_and_exclusions",
        `raw=${pp.dataQuality.rawIntentCount}; foreign_content=${pp.dataQuality.foreignOrMissingContentExcluded}; foreign_campaign=${pp.dataQuality.foreignOrMissingCampaignExcluded}; other_or_unassigned=${pp.dataQuality.otherCampaignOrUnassignedExcluded ?? 0}`,
        "selection_eligible_and_withheld",
        `eligible=${pp.dataQuality.eligibleIntentCount}; withheld_attempts=${pp.dataQuality.inconsistentAttemptLinksExcluded}`,
        "returned_vs_total_platforms",
        `${pp.dataQuality.returnedPlatformCount ?? pp.platforms.length}/${pp.dataQuality.totalPlatformCount ?? pp.platforms.length} (truncated=${pp.dataQuality.platformsTruncated}; omitted_curr=${pp.dataQuality.omittedCurrentIntentCount ?? 0}; omitted_prev=${pp.dataQuality.omittedPreviousIntentCount ?? "unavailable"})`,
        `unit=PUBLICATION_INTENT; comparison_available=${pp.comparisonAvailable}; preparation_counted_as_publishing=false; outcomes_mutable_after_period=true`,
      ]),
    );
    for (const entry of pp.platforms) {
      rows.push(
        formatCsvRow([
          "publication_platforms",
          "platform_cohort",
          entry.platform,
          ppRange,
          pp.comparisonAvailable ? entry.presence : "COMPARISON_UNAVAILABLE",
          `${entry.platform} (${ppScope})`,
          "intents_curr_prev",
          `${entry.current.total}/${pp.comparisonAvailable ? (entry.previous?.total ?? "unavailable") : "unavailable"}`,
          "confirmed_curr_prev",
          `${entry.current.byAttemptState.CONFIRMED}/${pp.comparisonAvailable ? (entry.previous?.byAttemptState.CONFIRMED ?? "unavailable") : "unavailable"}`,
          "no_attempt_curr",
          entry.current.byAttemptState.noAttempt,
          `unit=PUBLICATION_INTENT; comparison_available=${pp.comparisonAvailable}; export_scope=ALL_RETURNED; prepared=${entry.current.byIntentStatus.PREPARED}; invalidated=${entry.current.byIntentStatus.INVALIDATED}; canceled=${entry.current.byIntentStatus.CANCELED}; outcomes_mutable_after_period=true`,
        ]),
      );
    }
  }

  for (const item of report.drilldown.items) {
    const label =
      (item.title as string) ||
      (item.contentTitle as string) ||
      (item.task as string) ||
      String(item.id ?? "");
    const status =
      (item.status as string) ||
      (item.state as string) ||
      (item.attemptStatus as string) ||
      "";
    const ts =
      (item.createdAt as string) ||
      (item.completedAt as string) ||
      (item.updatedAt as string) ||
      windowLabel;
    rows.push(
      formatCsvRow([
        "drilldown",
        report.drilldown.domain,
        String(item.id ?? ""),
        ts,
        status,
        label,
        "completeness",
        drilldownCompleteness,
        "platform_or_task",
        (item.platform as string) || (item.task as string) || "",
        "revision_or_attempts",
        (item.contentRevision as number | undefined) ??
          (item.revision as number | undefined) ??
          (item.attempts as number | undefined) ??
          "",
        (item.campaignName as string) || "",
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export const searchCapabilitiesSchema = z.strictObject({
  canViewCampaignAnalytics: z.boolean(),
});

export const analyticsCampaignItemSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string().min(1).max(240),
  goal: z.string().max(4000),
  audience: z.string().max(4000),
  startsAt: z.string().datetime({ offset: true }).nullable(),
  endsAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  contentTotal: z.number().int().nonnegative(),
  statusCounts: z.strictObject({
    DRAFT: z.number().int().nonnegative(),
    REVIEW: z.number().int().nonnegative(),
    APPROVED: z.number().int().nonnegative(),
    ARCHIVED: z.number().int().nonnegative(),
  }),
  approvalRatePercent: z.number().min(0).max(100).nullable(),
  publicationIntentCount: z.number().int().nonnegative(),
  confirmedPublicationCount: z.number().int().nonnegative(),
});

export const analyticsCampaignsLookupResponseSchema = z.strictObject({
  readOnly: z.literal(true),
  externalAnalyticsAvailable: z.literal(false),
  window: z.strictObject({
    startDate: z.string().datetime({ offset: true }).nullable(),
    endDate: z.string().datetime({ offset: true }).nullable(),
  }),
  totalCount: z.number().int().nonnegative(),
  take: z.number().int().positive().max(MAX_ANALYTICS_TAKE),
  nextCursor: z.string().uuid().nullable(),
  items: z.array(analyticsCampaignItemSchema).max(1),
});

export type AnalyticsCampaignLookupResult =
  | {
      status: "ok";
      campaign: z.infer<typeof analyticsCampaignItemSchema> | null;
      window: { startDate: string | null; endDate: string | null };
    }
  | { status: "invalid" };

export function parseCampaignAnalyticsLookup(
  raw: unknown,
  expectedCampaignId: string,
): AnalyticsCampaignLookupResult {
  const parsed = analyticsCampaignsLookupResponseSchema.safeParse(raw);
  if (!parsed.success) return { status: "invalid" };
  if (findForbiddenAnalyticsFields(parsed.data).length > 0) {
    return { status: "invalid" };
  }
  const { items, totalCount, nextCursor, window } = parsed.data;
  if (
    parsed.data.take !== 1 ||
    window.startDate !== null ||
    window.endDate !== null ||
    nextCursor !== null ||
    totalCount !== items.length
  ) {
    return { status: "invalid" };
  }
  if (items.length === 0) {
    return { status: "ok", campaign: null, window };
  }
  const item = items[0];
  if (item.id !== expectedCampaignId) {
    return { status: "invalid" };
  }
  const statusSum =
    item.statusCounts.DRAFT +
    item.statusCounts.REVIEW +
    item.statusCounts.APPROVED +
    item.statusCounts.ARCHIVED;
  if (
    item.contentTotal !== statusSum ||
    item.approvalRatePercent !==
      computeRatePercent(
        item.statusCounts.APPROVED,
        statusSum - item.statusCounts.ARCHIVED,
      ) ||
    item.confirmedPublicationCount > item.publicationIntentCount
  ) {
    return { status: "invalid" };
  }
  return { status: "ok", campaign: item, window };
}
