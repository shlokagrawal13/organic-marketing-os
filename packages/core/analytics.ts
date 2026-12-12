import { z } from "zod";

export const DEFAULT_ANALYTICS_TAKE = 25;
export const MAX_ANALYTICS_TAKE = 100;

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

export const analyticsWindowQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
  })
  .strict()
  .superRefine(validateDateOrder);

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
export type AnalyticsCampaignsQuery = z.output<
  typeof analyticsCampaignsQuerySchema
>;
export type AnalyticsDrilldownQuery = z.output<
  typeof analyticsDrilldownQuerySchema
>;

export function parseAnalyticsWindowQuery(raw: unknown): AnalyticsWindowQuery {
  return analyticsWindowQuerySchema.parse(raw ?? {});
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
  estimatedCostUsd: number;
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
}

export function aggregateAiUsageRows(rows: readonly AiUsageRecordInput[]) {
  return aggregateAiUsageGroups(
    rows.map((row) => ({
      ...row,
      events: 1,
      totalLatencyMs: row.latencyMs,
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
    estimatedCostUsd: number;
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
    const cost = row.estimatedCostUsd ?? 0;
    inputTokens += inTok;
    outputTokens += outTok;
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
    existing.estimatedCostUsd += cost;
    existing.totalLatency += row.totalLatencyMs ?? 0;
    grouped.set(key, existing);
  }

  const byProviderModel: AiProviderModelBreakdown[] = [...grouped.values()]
    .map((item) => ({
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
      estimatedCostUsd: roundUsd(item.estimatedCostUsd),
      avgLatencyMs:
        item.events > 0 ? Math.round(item.totalLatency / item.events) : null,
    }))
    .sort(
      (a, b) =>
        b.events - a.events ||
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model) ||
        a.qualityTier.localeCompare(b.qualityTier),
    );

  return {
    totals: {
      events,
      succeeded,
      failed,
      fallbackCount,
      unknownOutcomeCount,
      inputTokens,
      outputTokens,
      estimatedCostUsd: roundUsd(estimatedCostUsd),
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
