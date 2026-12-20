import { OUTLINE_SCRIPTS } from "./render-scripts";
import { z } from "zod";
import { SENSITIVE_PLATFORM_OVERVIEW_FIELDS } from "./platform-admin";

export const DEFAULT_PLATFORM_OPS_TAKE = 25;
export const MAX_PLATFORM_OPS_TAKE = 100;
export const WORKER_HEARTBEAT_TTL_MS = 30_000;
export const STALE_JOB_HEARTBEAT_MS = 60_000;

export const PLATFORM_JOB_DOMAINS = [
  "ai",
  "renders",
  "media",
  "publications",
  "reservations",
] as const;

export type PlatformJobDomain = (typeof PLATFORM_JOB_DOMAINS)[number];

export const JOB_STATUSES = [
  "QUEUED",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
] as const;

export const MEDIA_GENERATION_STATES = [
  "QUEUED",
  "SUBMITTING",
  "PENDING",
  "OUTPUT_READY",
  "SUCCEEDED",
  "FAILED",
  "CANCELED",
  "UNKNOWN",
] as const;

export const PUBLICATION_ATTEMPT_STATUSES = [
  "RESERVED",
  "SUBMITTING",
  "UNKNOWN",
  "CONFIRMED",
  "REJECTED",
  "BLOCKED",
] as const;

export const RESERVATION_STATES = [
  "RESERVED",
  "REVIEW",
  "SETTLED",
  "RELEASED",
] as const;

export const PLATFORM_JOB_STATUS_MAP: Record<
  PlatformJobDomain,
  readonly string[]
> = {
  ai: JOB_STATUSES,
  renders: JOB_STATUSES,
  media: MEDIA_GENERATION_STATES,
  publications: PUBLICATION_ATTEMPT_STATUSES,
  reservations: RESERVATION_STATES,
};

export const STUCK_ELIGIBLE_DOMAINS = new Set<PlatformJobDomain>([
  "ai",
  "renders",
  "media",
]);

export const STUCK_STATUS_BY_DOMAIN: Partial<
  Record<PlatformJobDomain, readonly string[]>
> = {
  ai: ["RUNNING"],
  renders: ["RUNNING"],
  media: ["SUBMITTING", "PENDING"],
};

export const SENSITIVE_PLATFORM_OPS_FIELDS = new Set<string>([
  ...SENSITIVE_PLATFORM_OVERVIEW_FIELDS,
  "uploadSessionCiphertext",
  "providerRequestId",
  "providerPostId",
  "policySnapshot",
  "routingMetadata",
  "payloadHash",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "objectKey",
  "brandContext",
  "input",
  "output",
  "request",
  "configuration",
  "providerJobId",
  "error",
]);

const optionalBooleanFlagSchema = z.preprocess(
  (value) => (value === undefined ? undefined : value),
  z.union([
    z.undefined(),
    z.boolean(),
    z.enum(["true", "false"]).transform((value) => value === "true"),
  ]),
);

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
        .pipe(z.number().int().min(1).max(MAX_PLATFORM_OPS_TAKE)),
      z.number().int().min(1).max(MAX_PLATFORM_OPS_TAKE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_PLATFORM_OPS_TAKE);

const optionalActionSchema = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().max(120, "action must be at most 120 characters.").optional());

function validateDateOrder(
  value: { startDate?: string; endDate?: string },
  ctx: z.RefinementCtx,
) {
  if (!value.startDate || !value.endDate) return;
  if (new Date(value.startDate) > new Date(value.endDate)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["startDate"],
      message: "startDate must be before or equal to endDate.",
    });
  }
}

export const platformOpsWindowQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
  })
  .strict()
  .superRefine(validateDateOrder);

export const platformOpsJobsQuerySchema = z
  .object({
    domain: z.enum(PLATFORM_JOB_DOMAINS),
    status: z.string().trim().min(1).max(40).optional(),
    organizationId: z.string().uuid().optional(),
    onlyStuck: optionalBooleanFlagSchema,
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
      !PLATFORM_JOB_STATUS_MAP[value.domain].includes(value.status)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message: `Status "${value.status}" is not supported for domain "${value.domain}".`,
      });
    }
    if (value.onlyStuck) {
      if (!STUCK_ELIGIBLE_DOMAINS.has(value.domain)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["onlyStuck"],
          message: `onlyStuck filtering is only supported for "ai", "renders", or "media" jobs.`,
        });
      } else {
        const activeStatuses = STUCK_STATUS_BY_DOMAIN[value.domain] ?? [];
        if (value.status && !activeStatuses.includes(value.status)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["status"],
            message: `onlyStuck cannot be combined with status "${value.status}" in domain "${value.domain}".`,
          });
        }
      }
    }
  });

export const platformOpsAuditQuerySchema = z
  .object({
    organizationId: z.string().uuid().optional(),
    actorId: z.string().uuid().optional(),
    action: optionalActionSchema,
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine(validateDateOrder);

export type PlatformOpsWindowQuery = z.output<
  typeof platformOpsWindowQuerySchema
>;
export type PlatformOpsJobsQuery = z.output<typeof platformOpsJobsQuerySchema>;
export type PlatformOpsAuditQuery = z.output<
  typeof platformOpsAuditQuerySchema
>;

export function parsePlatformOpsWindowQuery(
  raw: unknown,
): PlatformOpsWindowQuery {
  return platformOpsWindowQuerySchema.parse(raw ?? {});
}

export function parsePlatformOpsJobsQuery(raw: unknown): PlatformOpsJobsQuery {
  return platformOpsJobsQuerySchema.parse(raw ?? {});
}

export function parsePlatformOpsAuditQuery(
  raw: unknown,
): PlatformOpsAuditQuery {
  return platformOpsAuditQuerySchema.parse(raw ?? {});
}

export function buildOpsCreatedAtFilter(query: {
  startDate?: string;
  endDate?: string;
}): { gte?: Date; lte?: Date } | undefined {
  if (!query.startDate && !query.endDate) return undefined;
  return {
    ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
    ...(query.endDate ? { lte: new Date(query.endDate) } : {}),
  };
}

export function roundOpsUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function isWorkerHeartbeatFresh(
  rawValue: string | null | undefined,
  nowMs = Date.now(),
  ttlMs = WORKER_HEARTBEAT_TTL_MS,
): {
  alive: boolean;
  lastHeartbeatAt: string | null;
  ageMs: number | null;
} {
  if (typeof rawValue !== "string" || !/^\d+$/.test(rawValue.trim())) {
    return { alive: false, lastHeartbeatAt: null, ageMs: null };
  }
  const timestampMs = Number(rawValue.trim());
  if (!Number.isFinite(new Date(timestampMs).getTime()) || timestampMs <= 0) {
    return { alive: false, lastHeartbeatAt: null, ageMs: null };
  }
  const ageMs = Math.max(0, nowMs - timestampMs);
  return {
    alive: nowMs - timestampMs < ttlMs && timestampMs <= nowMs + 60_000,
    lastHeartbeatAt: new Date(timestampMs).toISOString(),
    ageMs,
  };
}

export function isJobHeartbeatStale(
  input: {
    domain: PlatformJobDomain;
    status: string;
    heartbeatAt: Date | null;
    startedAt: Date | null;
  },
  cutoffDate: Date,
): boolean {
  const activeStatuses = STUCK_STATUS_BY_DOMAIN[input.domain];
  if (!activeStatuses || !activeStatuses.includes(input.status)) return false;
  if (input.heartbeatAt) return input.heartbeatAt < cutoffDate;
  return input.startedAt !== null && input.startedAt < cutoffDate;
}

export interface PlatformAiSpendGroupInput {
  aiProvider: string;
  model: string;
  qualityTier: string;
  success: boolean;
  fallback: boolean;
  unknownOutcome: boolean;
  events: number;
  unpricedEvents?: number;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  totalLatencyMs: number | null;
}

export interface PlatformAiModelSpendBreakdown {
  aiProvider: string;
  model: string;
  qualityTier: string;
  events: number;
  succeeded: number;
  failed: number;
  fallbackCount: number;
  unknownOutcomeCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
  unpricedEvents: number;
  avgLatencyMs: number | null;
}

export function aggregatePlatformAiSpend(
  rows: readonly PlatformAiSpendGroupInput[],
): {
  totals: {
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number | null;
    unpricedEvents: number;
    avgLatencyMs: number | null;
  };
  byModel: PlatformAiModelSpendBreakdown[];
} {
  let events = 0;
  let succeeded = 0;
  let failed = 0;
  let fallbackCount = 0;
  let unknownOutcomeCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let estimatedCostUsd = 0;
  let unpricedEvents = 0;
  let totalLatency = 0;

  const grouped = new Map<
    string,
    {
      aiProvider: string;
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
      unpricedEvents: number;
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
    // PostgreSQL SUM ignores null prices even in a mixed group.
    const missing =
      row.estimatedCostUsd === null ? row.events : (row.unpricedEvents ?? 0);
    unpricedEvents += missing;
    const cost = row.estimatedCostUsd ?? 0;
    const latency = row.totalLatencyMs ?? 0;
    inputTokens += inTok;
    outputTokens += outTok;
    estimatedCostUsd += cost;
    totalLatency += latency;

    const key = `${row.aiProvider}\u0000${row.model}\u0000${row.qualityTier}`;
    const existing = grouped.get(key) ?? {
      aiProvider: row.aiProvider,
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
      unpricedEvents: 0,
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
    existing.unpricedEvents += missing;
    existing.totalLatency += latency;
    grouped.set(key, existing);
  }

  const byModel: PlatformAiModelSpendBreakdown[] = [...grouped.values()]
    .map((entry) => ({
      aiProvider: entry.aiProvider,
      model: entry.model,
      qualityTier: entry.qualityTier,
      events: entry.events,
      succeeded: entry.succeeded,
      failed: entry.failed,
      fallbackCount: entry.fallbackCount,
      unknownOutcomeCount: entry.unknownOutcomeCount,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      estimatedCostUsd: entry.unpricedEvents
        ? null
        : roundOpsUsd(entry.estimatedCostUsd),
      unpricedEvents: entry.unpricedEvents,
      avgLatencyMs:
        entry.events > 0 ? Math.round(entry.totalLatency / entry.events) : null,
    }))
    .sort(
      (a, b) =>
        b.events - a.events ||
        a.aiProvider.localeCompare(b.aiProvider) ||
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
      estimatedCostUsd: unpricedEvents ? null : roundOpsUsd(estimatedCostUsd),
      unpricedEvents,
      avgLatencyMs: events > 0 ? Math.round(totalLatency / events) : null,
    },
    byModel,
  };
}

export function auditDetailPresent(detail: unknown): boolean {
  if (detail === null || detail === undefined) return false;
  if (typeof detail === "object") {
    return Object.keys(detail as Record<string, unknown>).length > 0;
  }
  return true;
}

/**
 * Recursively finds any forbidden sensitive field key paths in a platform ops payload.
 */
export function findForbiddenPlatformOpsFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenPlatformOpsFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (SENSITIVE_PLATFORM_OPS_FIELDS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenPlatformOpsFields(nested, nextPath));
    }
  }
  return hits;
}

export const queueAgeSchema = z
  .strictObject({
    queued: z.int().nonnegative(),
    oldestCreatedAt: z.iso.datetime().nullable(),
  })
  .refine((row) => (row.queued === 0) === (row.oldestCreatedAt === null));
export const queueAgeReport = z.strictObject({
  ai: queueAgeSchema,
  renders: queueAgeSchema,
  media: queueAgeSchema,
});
const requestCap = z.union([
  z.strictObject({ source: z.enum(["unset", "invalid"]) }),
  z.strictObject({
    source: z.enum(["plan", "global"]),
    amount: z.number().nonnegative(),
  }),
]);
export const textRequestCapsSchema = z.strictObject({
  free: requestCap,
  starter: requestCap,
  growth: requestCap,
  self_hosted: requestCap,
});

export const renderFlagSchema = z.record(
  z.enum(OUTLINE_SCRIPTS.map((script) => script.name)),
  z.enum(["enabled", "disabled", "invalid"]),
);

// Mirror the exact opt-in in renderTextSupportIssue. Never expose raw
// configuration, font locations, or any unrelated environment values.
export function renderFlags(env: Readonly<Record<string, string | undefined>>) {
  return renderFlagSchema.parse(
    Object.fromEntries(
      OUTLINE_SCRIPTS.map(({ name, environment }) => {
        const value = env[environment];
        return [
          name,
          value === "true"
            ? "enabled"
            : value === undefined || value === "false" || value === ""
              ? "disabled"
              : "invalid",
        ];
      }),
    ),
  );
}

const previewAdminIds = z.array(z.string().uuid()).min(1);
export function queueAgeEnabled(
  value: string | undefined,
  previewIds?: string,
  viewerId?: string,
) {
  if (value !== "true") return false;
  // An omitted list preserves the original rollout to all verified admins.
  if (previewIds === undefined || previewIds === "") return true;
  if (!viewerId) return false;
  const ids = previewAdminIds.safeParse(
    previewIds.split(",").map((id) => id.trim().toLowerCase()),
  );
  return ids.success && ids.data.includes(viewerId.toLowerCase());
}

const taskCredits = z.number().int().min(1).max(10000);
export const textCreditPolicySchema = z.strictObject({
  mode: z.enum(["self_hosted", "credits"]),
  prices: z.strictObject({
    strategy: taskCredits,
    content: taskCredits,
    scene: taskCredits,
  }),
  lowBalanceThreshold: z.number().int().min(0).max(1000000000),
});
export const billingIntegrationStatusSchema = z
  .strictObject({
    stripe: z.enum(["disabled", "test", "live", "invalid"]),
    loopback: z.boolean(),
    testWebhook: z.enum(["disabled", "configured", "invalid"]),
  })
  .refine(
    (value) =>
      !value.loopback || value.stripe === "test" || value.stripe === "live",
  );
export const providerPricingSchema = z.enum([
  "complete",
  "missing_input",
  "missing_output",
  "missing_both",
]);
export function providerPricing({
  inputPrice,
  outputPrice,
}: {
  inputPrice?: number;
  outputPrice?: number;
}): z.infer<typeof providerPricingSchema> {
  if (inputPrice === undefined)
    return outputPrice === undefined ? "missing_both" : "missing_input";
  return outputPrice === undefined ? "missing_output" : "complete";
}
