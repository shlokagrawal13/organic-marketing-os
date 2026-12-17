import { z } from "zod";

export const DEFAULT_ANALYTICS_TAKE = 25;
export const MAX_ANALYTICS_TAKE = 100;
export const DEFAULT_ANALYTICS_TREND_DAYS = 30;
export const MAX_ANALYTICS_TREND_DAYS = 93;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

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

export const analyticsCampaignsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine(validateDateOrder);

export const analyticsDrilldownQuerySchema = z
  .object({
    domain: z.enum(ANALYTICS_DOMAINS),
    status: z.string().trim().min(1).max(40).optional(),
    campaignId: z.string().uuid().optional(),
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
  });

export type AnalyticsWindowQuery = z.output<typeof analyticsWindowQuerySchema>;
export type AnalyticsTrendsQuery = z.output<typeof analyticsTrendsQuerySchema>;
export type AnalyticsAiUsageTrendsQuery = z.output<
  typeof analyticsAiUsageTrendsQuerySchema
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
