import { z } from "zod";

export const GROWTH_READ_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
] as const;

export const GROWTH_WRITER_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
] as const;

export const GROWTH_OBSERVATION_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
] as const;

export const GROWTH_APPROVER_ROLES = ["OWNER", "ADMIN", "EDITOR"] as const;

export const GROWTH_EXPERIMENT_TYPES = [
  "HOOK_AB",
  "DURATION",
  "FORMAT",
  "THUMBNAIL",
  "CTA",
  "VISUAL_STYLE",
] as const;

export type GrowthExperimentType = (typeof GROWTH_EXPERIMENT_TYPES)[number];

export const GROWTH_EXPERIMENT_STATUSES = [
  "DRAFT",
  "ACTIVE",
  "PAUSED",
  "COMPLETED",
  "ARCHIVED",
  "CANCELED",
] as const;

export type GrowthExperimentStatus =
  (typeof GROWTH_EXPERIMENT_STATUSES)[number];

export const GROWTH_METRIC_KINDS = ["RATIO", "CONTINUOUS", "COUNT"] as const;
export type GrowthMetricKind = (typeof GROWTH_METRIC_KINDS)[number];

export const GROWTH_OBSERVATION_PROVENANCES = [
  "MANUAL",
  "VERIFIED_INTERNAL",
  "EXTERNAL_SYNC",
] as const;

export type GrowthObservationProvenance =
  (typeof GROWTH_OBSERVATION_PROVENANCES)[number];

export const GROWTH_RECOMMENDATION_STATUSES = [
  "PROPOSED",
  "UNDER_REVIEW",
  "ACCEPTED",
  "REJECTED",
  "OVERRIDDEN",
  "SUPERSEDED",
] as const;

export type GrowthRecommendationStatus =
  (typeof GROWTH_RECOMMENDATION_STATUSES)[number];

export const GROWTH_RECOMMENDATION_TARGETS = [
  "HOOK_PLAYBOOK",
  "DURATION_PACING",
  "FORMAT_MIX",
  "THUMBNAIL_SYSTEM",
  "CTA_PATTERN",
  "VISUAL_STYLE_RULE",
  "BRAND_BRAIN_CHANGE",
  "CREATIVE_DNA_CHANGE",
] as const;

export type GrowthRecommendationTarget =
  (typeof GROWTH_RECOMMENDATION_TARGETS)[number];

export const BRAND_APPROVAL_TARGETS = new Set<GrowthRecommendationTarget>([
  "BRAND_BRAIN_CHANGE",
  "CREATIVE_DNA_CHANGE",
]);

export const GROWTH_CONFIDENCE_LEVELS = [0.9, 0.95, 0.99] as const;

export const DEFAULT_GROWTH_TAKE = 25;
export const MAX_GROWTH_TAKE = 100;
export const MAX_EXPERIMENT_WINDOW_DAYS = 365;
export const MIN_STATISTICAL_SAMPLE_PER_VARIANT = 30;
export const DEFAULT_MINIMUM_SAMPLE_PER_VARIANT = 100;

export const EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE =
  "Live external platform analytics ingestion is pending. Growth experiments record manual observations or verified internal workspace links only; external reach, retention curves, revenue, and platform attribution remain unavailable.";

export type GrowthExperimentTypeMetadata = {
  type: GrowthExperimentType;
  label: string;
  comparisonFocus: string;
  defaultPrimaryMetric: string;
  suggestedMetrics: readonly string[];
  configKeys: readonly string[];
  variantDefaults: readonly [
    { key: string; label: string; summary: string },
    { key: string; label: string; summary: string },
  ];
};

export const GROWTH_EXPERIMENT_TYPE_METADATA: Record<
  GrowthExperimentType,
  GrowthExperimentTypeMetadata
> = {
  HOOK_AB: {
    type: "HOOK_AB",
    label: "Hook A/B",
    comparisonFocus: "Opening 3-second hook framing or question vs statement",
    defaultPrimaryMetric: "hookHoldRate",
    suggestedMetrics: ["hookHoldRate", "thumbStopRate", "completionRate"],
    configKeys: ["hookStyle", "openingLine", "framing"],
    variantDefaults: [
      {
        key: "control_a",
        label: "Hook A (Control)",
        summary: "Baseline opening hook structure.",
      },
      {
        key: "variant_b",
        label: "Hook B (Challenger)",
        summary: "Alternative opening hook framing.",
      },
    ],
  },
  DURATION: {
    type: "DURATION",
    label: "Duration (30s vs 45s)",
    comparisonFocus: "Target runtime and pacing length comparison",
    defaultPrimaryMetric: "completionRate",
    suggestedMetrics: ["completionRate", "averageWatchRatio", "saveRate"],
    configKeys: ["durationSeconds", "pacingStyle"],
    variantDefaults: [
      {
        key: "duration_30s",
        label: "30s Cut (Control)",
        summary: "Tight 30-second edit with concise proof.",
      },
      {
        key: "duration_45s",
        label: "45s Cut (Challenger)",
        summary: "Expanded 45-second cut with extra walkthrough context.",
      },
    ],
  },
  FORMAT: {
    type: "FORMAT",
    label: "Format (Story vs Education)",
    comparisonFocus:
      "Narrative storytelling vs structured educational breakdown",
    defaultPrimaryMetric: "saveRate",
    suggestedMetrics: ["saveRate", "shareRate", "engagementRate"],
    configKeys: ["formatStyle", "structure"],
    variantDefaults: [
      {
        key: "story_format",
        label: "Story Format (Control)",
        summary: "Scenario-led narrative arc.",
      },
      {
        key: "education_format",
        label: "Education Format (Challenger)",
        summary: "Step-by-step instructional breakdown.",
      },
    ],
  },
  THUMBNAIL: {
    type: "THUMBNAIL",
    label: "Thumbnail A vs B",
    comparisonFocus: "Packaging visual, focal subject, and overlay legibility",
    defaultPrimaryMetric: "clickThroughRate",
    suggestedMetrics: ["clickThroughRate", "impressionClickRate"],
    configKeys: ["thumbnailConcept", "textOverlay", "focalSubject"],
    variantDefaults: [
      {
        key: "thumb_a",
        label: "Thumbnail A (Control)",
        summary: "Baseline cover layout and copy.",
      },
      {
        key: "thumb_b",
        label: "Thumbnail B (Challenger)",
        summary: "High-contrast focal subject and trimmed label.",
      },
    ],
  },
  CTA: {
    type: "CTA",
    label: "CTA A vs B",
    comparisonFocus: "Closing call-to-action wording, placement, and friction",
    defaultPrimaryMetric: "ctaClickRate",
    suggestedMetrics: ["ctaClickRate", "replyRate", "saveRate"],
    configKeys: ["ctaText", "ctaPlacement", "ctaTrigger"],
    variantDefaults: [
      {
        key: "cta_a",
        label: "CTA A (Control)",
        summary: "Standard closing prompt.",
      },
      {
        key: "cta_b",
        label: "CTA B (Challenger)",
        summary: "Specific action-oriented closing prompt.",
      },
    ],
  },
  VISUAL_STYLE: {
    type: "VISUAL_STYLE",
    label: "Visual style A vs B",
    comparisonFocus:
      "Visual art direction, typography density, and motion tempo",
    defaultPrimaryMetric: "completionRate",
    suggestedMetrics: ["completionRate", "engagementRate", "saveRate"],
    configKeys: ["visualDirection", "colorMood", "motionPace"],
    variantDefaults: [
      {
        key: "style_a",
        label: "Visual Style A (Control)",
        summary: "Baseline brand visual treatment.",
      },
      {
        key: "style_b",
        label: "Visual Style B (Challenger)",
        summary: "Experimental visual treatment within Brand guardrails.",
      },
    ],
  },
};

export const ALLOWED_EXPERIMENT_TRANSITIONS: Record<
  GrowthExperimentStatus,
  readonly GrowthExperimentStatus[]
> = {
  DRAFT: ["ACTIVE", "CANCELED"],
  ACTIVE: ["PAUSED", "COMPLETED", "CANCELED"],
  PAUSED: ["ACTIVE", "COMPLETED", "ARCHIVED", "CANCELED"],
  COMPLETED: ["ARCHIVED"],
  ARCHIVED: [],
  CANCELED: [],
};

const FORBIDDEN_GROWTH_FIELDS = new Set([
  "password",
  "passwordhash",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "authorization",
  "cookie",
  "credential",
  "credentials",
  "privatekey",
  "providerrequestid",
  "rawprompt",
  "prompt",
  "sessiontoken",
]);

function isForbiddenGrowthKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return FORBIDDEN_GROWTH_FIELDS.has(normalized);
}

const SENSITIVE_VALUE_PATTERNS = [
  /\bsk-[A-Za-z0-9]{12,}\b/,
  /\bghp_[A-Za-z0-9]{12,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{10,}/i,
  /https?:\/\/[^/\s@]+:[^/\s@]+@/i,
];

const UNSAFE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function findForbiddenGrowthFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenGrowthFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (typeof value === "string") {
    for (const pattern of SENSITIVE_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        hits.push(`${path}:sensitivePattern`);
        break;
      }
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (isForbiddenGrowthKey(key)) hits.push(nextPath);
      hits.push(...findForbiddenGrowthFields(nested, nextPath));
    }
  }
  return hits;
}

export function assertSafeGrowthData(value: unknown, context = "input"): void {
  const hits = findForbiddenGrowthFields(value);
  if (hits.length > 0) {
    throw new Error(
      `Growth ${context} contains restricted or sensitive fields (${hits[0]}). Remove credentials, tokens, or raw prompts.`,
    );
  }
}

export const growthRevisionSchema = z.number().int().min(1).max(2147483646);

const safeSingleLineText = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(
      (v) => !UNSAFE_CONTROL_CHARS.test(v),
      "Text cannot contain control characters.",
    );

const safeMetricNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[a-zA-Z0-9][a-zA-Z0-9 _./%-]{0,119}$/,
    "Metric key must start with a letter or digit and use only safe characters.",
  );

const variantKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,47}$/,
    "Variant key must use lowercase letters, digits, underscores, or hyphens.",
  );

const configValueSchema = z.union([
  z.string().trim().max(300),
  z.number().finite(),
  z.boolean(),
]);

export const growthVariantConfigurationSchema = z
  .record(
    z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/),
    configValueSchema,
  )
  .refine(
    (obj) => Object.keys(obj).length <= 12,
    "Variant configuration supports at most 12 attributes.",
  )
  .default({});

export const growthVariantInputSchema = z
  .object({
    key: variantKeySchema,
    label: safeSingleLineText(1, 80),
    isControl: z.boolean(),
    summary: safeSingleLineText(0, 400).default(""),
    configuration: growthVariantConfigurationSchema,
    contentId: z.string().uuid().nullable().default(null),
  })
  .strict();

export type GrowthVariantInput = z.infer<typeof growthVariantInputSchema>;

export const growthExperimentInputSchema = z
  .object({
    title: safeSingleLineText(1, 160),
    type: z.enum(GROWTH_EXPERIMENT_TYPES),
    hypothesis: safeSingleLineText(1, 1500),
    objective: safeSingleLineText(1, 600),
    primaryMetric: safeMetricNameSchema,
    metricKind: z.enum(GROWTH_METRIC_KINDS).default("RATIO"),
    secondaryMetrics: z
      .array(safeMetricNameSchema)
      .max(5, "At most 5 secondary metrics are supported.")
      .default([]),
    platform: safeSingleLineText(0, 60).default(""),
    campaignId: z.string().uuid().nullable().default(null),
    windowStart: z.string().datetime({ offset: true }),
    windowEnd: z.string().datetime({ offset: true }),
    minimumSamplePerVariant: z
      .number()
      .int()
      .min(10)
      .max(1_000_000)
      .default(DEFAULT_MINIMUM_SAMPLE_PER_VARIANT),
    confidenceLevel: z
      .union([z.literal(0.9), z.literal(0.95), z.literal(0.99)])
      .default(0.95),
    minimumLiftAbsolute: z
      .number()
      .finite()
      .positive()
      .max(1_000_000)
      .default(0.02),
    notes: safeSingleLineText(0, 2000).default(""),
    variants: z
      .array(growthVariantInputSchema)
      .min(2, "Experiments require at least 2 variants.")
      .max(6, "Experiments support at most 6 variants."),
  })
  .strict();

export type GrowthExperimentInput = z.infer<typeof growthExperimentInputSchema>;

export function parseGrowthExperimentInput(
  raw: unknown,
): GrowthExperimentInput {
  const data = growthExperimentInputSchema.parse(raw);
  assertSafeGrowthData(data, "experiment");

  const startMs = new Date(data.windowStart).getTime();
  const endMs = new Date(data.windowEnd).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error("Observation window dates are invalid.");
  }
  if (endMs <= startMs) {
    throw new Error("Observation window end must be strictly after start.");
  }
  if (endMs - startMs > MAX_EXPERIMENT_WINDOW_DAYS * 86_400_000) {
    throw new Error(
      `Observation window cannot exceed ${MAX_EXPERIMENT_WINDOW_DAYS} days.`,
    );
  }

  if (data.metricKind === "RATIO" && data.minimumLiftAbsolute > 1) {
    throw new Error(
      "For RATIO metrics, minimumLiftAbsolute must be <= 1 (representing proportion delta).",
    );
  }

  const seenSecondary = new Set<string>();
  const primaryLower = data.primaryMetric.toLowerCase();
  for (const metric of data.secondaryMetrics) {
    const key = metric.toLowerCase();
    if (key === primaryLower) {
      throw new Error(`Secondary metric "${metric}" duplicates primaryMetric.`);
    }
    if (seenSecondary.has(key)) {
      throw new Error(`Duplicate secondary metric "${metric}".`);
    }
    seenSecondary.add(key);
  }

  let controlCount = 0;
  const seenKeys = new Set<string>();
  for (const variant of data.variants) {
    if (seenKeys.has(variant.key)) {
      throw new Error(`Duplicate variant key "${variant.key}".`);
    }
    seenKeys.add(variant.key);
    if (variant.isControl) controlCount += 1;
  }
  if (controlCount !== 1) {
    throw new Error(
      "Experiments must designate exactly one control variant (isControl: true).",
    );
  }

  return {
    ...data,
    windowStart: new Date(startMs).toISOString(),
    windowEnd: new Date(endMs).toISOString(),
  };
}

export const growthExperimentUpdateSchema = growthExperimentInputSchema
  .extend({
    expectedRevision: growthRevisionSchema,
  })
  .strict();

export function parseGrowthExperimentUpdate(raw: unknown) {
  const parsed = growthExperimentUpdateSchema.parse(raw);
  const { expectedRevision, ...rest } = parsed;
  const input = parseGrowthExperimentInput(rest);
  return { expectedRevision, ...input };
}

export const growthLifecycleTransitionSchema = z
  .object({
    expectedRevision: growthRevisionSchema,
    nextStatus: z.enum(GROWTH_EXPERIMENT_STATUSES),
    note: safeSingleLineText(0, 1000).default(""),
  })
  .strict();

export function parseGrowthLifecycleTransition(raw: unknown) {
  const data = growthLifecycleTransitionSchema.parse(raw);
  assertSafeGrowthData(data, "transition");
  return data;
}

export function canTransitionExperimentStatus(
  from: GrowthExperimentStatus,
  to: GrowthExperimentStatus,
): boolean {
  return ALLOWED_EXPERIMENT_TRANSITIONS[from].includes(to);
}

export const growthListQuerySchema = z
  .object({
    status: z.enum(GROWTH_EXPERIMENT_STATUSES).optional(),
    type: z.enum(GROWTH_EXPERIMENT_TYPES).optional(),
    campaignId: z.string().uuid().optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_GROWTH_TAKE)
      .default(DEFAULT_GROWTH_TAKE),
    cursor: z.string().uuid().optional(),
  })
  .strict();

export function parseGrowthListQuery(raw: unknown) {
  return growthListQuerySchema.parse(raw ?? {});
}

export const OBSERVATION_FUTURE_SKEW_MS = 5 * 60_000;

export const INTERNAL_SOURCE_KINDS = [
  "publication_attempt",
  "render_job",
  "content",
] as const;

export type InternalSourceKind = (typeof INTERNAL_SOURCE_KINDS)[number];

export function escapeSqlLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export const growthInternalSourceSearchQuerySchema = z
  .object({
    kind: z.enum(INTERNAL_SOURCE_KINDS),
    q: z
      .string()
      .trim()
      .max(120, "Search query must be 120 characters or fewer.")
      .refine(
        (v) => !UNSAFE_CONTROL_CHARS.test(v),
        "Search query cannot contain control characters.",
      )
      .optional()
      .default(""),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_GROWTH_TAKE)
      .default(DEFAULT_GROWTH_TAKE),
    cursor: z.string().trim().min(1).max(600).optional(),
  })
  .strict();

export type ParsedInternalSourceRef = {
  kind: InternalSourceKind;
  entityId: string;
  canonical: string;
};

const INTERNAL_SOURCE_REF_RE =
  /^(content|publication_attempt|render_job):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function parseInternalSourceRef(
  value: string | null | undefined,
): ParsedInternalSourceRef | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = INTERNAL_SOURCE_REF_RE.exec(trimmed);
  if (!match) return null;
  const kind = match[1].toLowerCase() as InternalSourceKind;
  const entityId = match[2].toLowerCase();
  return { kind, entityId, canonical: `${kind}:${entityId}` };
}

export const growthObservationInputSchema = z
  .object({
    variantId: z.string().uuid(),
    metricKey: safeMetricNameSchema,
    provenance: z.enum(GROWTH_OBSERVATION_PROVENANCES),
    numerator: z
      .number()
      .finite()
      .min(0)
      .max(1_000_000_000)
      .nullable()
      .default(null),
    denominator: z
      .number()
      .finite()
      .min(0)
      .max(1_000_000_000)
      .nullable()
      .default(null),
    value: z
      .number()
      .finite()
      .min(0)
      .max(1_000_000_000)
      .nullable()
      .default(null),
    sampleSize: z
      .number()
      .int()
      .min(0)
      .max(1_000_000_000)
      .nullable()
      .default(null),
    windowStart: z.string().datetime({ offset: true }),
    windowEnd: z.string().datetime({ offset: true }),
    observedAt: z.string().datetime({ offset: true }),
    sourceLabel: safeSingleLineText(1, 200),
    sourceRef: safeSingleLineText(1, 300).nullable().default(null),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9._:-]+$/)
      .nullable()
      .default(null),
    isPartial: z.boolean().default(false),
    notes: safeSingleLineText(0, 1500).default(""),
  })
  .strict();

export type GrowthObservationInput = {
  variantId: string;
  metricKey: string;
  provenance: "MANUAL" | "VERIFIED_INTERNAL";
  numerator: number | null;
  denominator: number | null;
  value: number;
  sampleSize: number;
  windowStart: string;
  windowEnd: string;
  observedAt: string;
  sourceLabel: string;
  sourceRef: string | null;
  internalRef: ParsedInternalSourceRef | null;
  idempotencyKey: string | null;
  isPartial: boolean;
  notes: string;
};

export type ExperimentObservationContext = {
  primaryMetric: string;
  metricKind: GrowthMetricKind;
  secondaryMetrics: readonly string[];
  windowStart: Date | string;
  windowEnd: Date | string;
  minimumSamplePerVariant: number;
};

export function parseGrowthObservationInput(
  raw: unknown,
  experiment: ExperimentObservationContext,
  now = new Date(),
): GrowthObservationInput {
  const data = growthObservationInputSchema.parse(raw);
  assertSafeGrowthData(data, "observation");

  if (data.provenance === "EXTERNAL_SYNC") {
    throw new Error(EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE);
  }

  const allowedMetrics = [
    experiment.primaryMetric,
    ...experiment.secondaryMetrics,
  ];
  if (!allowedMetrics.includes(data.metricKey)) {
    throw new Error(
      `Metric "${data.metricKey}" is not configured on this experiment (allowed: ${allowedMetrics.join(", ")}).`,
    );
  }

  const obsStartMs = Date.parse(data.windowStart);
  const obsEndMs = Date.parse(data.windowEnd);
  const observedAtMs = Date.parse(data.observedAt);
  const expStartMs = new Date(experiment.windowStart).getTime();
  const expEndMs = new Date(experiment.windowEnd).getTime();

  if (
    !Number.isFinite(obsStartMs) ||
    !Number.isFinite(obsEndMs) ||
    !Number.isFinite(observedAtMs) ||
    !Number.isFinite(expStartMs) ||
    !Number.isFinite(expEndMs)
  ) {
    throw new Error("Observation timestamps are invalid.");
  }
  if (obsEndMs <= obsStartMs) {
    throw new Error("Observation window end must be strictly after start.");
  }
  if (obsStartMs < expStartMs || obsEndMs > expEndMs) {
    throw new Error(
      "Observation measurement window must fall within the experiment's configured window.",
    );
  }
  if (observedAtMs < obsStartMs) {
    throw new Error(
      "Observation timestamp cannot be earlier than the measurement window start.",
    );
  }
  if (observedAtMs > now.getTime() + OBSERVATION_FUTURE_SKEW_MS) {
    throw new Error("Observation timestamp cannot be in the future.");
  }
  if (obsEndMs > now.getTime() + OBSERVATION_FUTURE_SKEW_MS) {
    throw new Error(
      "Observation measurement window end cannot be in the future.",
    );
  }
  if (obsEndMs > observedAtMs + OBSERVATION_FUTURE_SKEW_MS) {
    throw new Error(
      "Observation measurement window end cannot exceed the observation timestamp (incomplete window cannot be recorded as complete).",
    );
  }

  let internalRef: ParsedInternalSourceRef | null = null;
  let normalizedSourceRef = data.sourceRef;
  if (data.provenance === "VERIFIED_INTERNAL") {
    internalRef = parseInternalSourceRef(data.sourceRef);
    if (!internalRef) {
      throw new Error(
        'VERIFIED_INTERNAL observations require sourceRef in the format "content:<uuid>", "publication_attempt:<uuid>", or "render_job:<uuid>".',
      );
    }
    normalizedSourceRef = internalRef.canonical;
  }

  const isPrimaryRatio =
    data.metricKey === experiment.primaryMetric &&
    experiment.metricKind === "RATIO";
  const hasRatioParts = data.numerator !== null || data.denominator !== null;

  let computedValue: number;
  let computedSampleSize: number;

  if (isPrimaryRatio || hasRatioParts) {
    if (data.numerator === null || data.denominator === null) {
      throw new Error(
        "Ratio observations require both numerator and denominator counts.",
      );
    }
    if (
      !Number.isInteger(data.numerator) ||
      !Number.isInteger(data.denominator)
    ) {
      throw new Error(
        "Ratio observation numerator and denominator must be whole non-negative integers.",
      );
    }
    if (data.numerator > data.denominator) {
      throw new Error("Ratio observation numerator cannot exceed denominator.");
    }
    const derived =
      data.denominator === 0 ? 0 : data.numerator / data.denominator;
    if (data.value !== null && Math.abs(data.value - derived) > 1e-6) {
      throw new Error(
        "Provided ratio value does not match numerator / denominator.",
      );
    }
    computedValue = derived;
    computedSampleSize = data.sampleSize ?? data.denominator;
  } else {
    if (data.value === null) {
      throw new Error(
        "Observation requires a numeric value or numerator/denominator counts.",
      );
    }
    computedValue = data.value;
    computedSampleSize = data.sampleSize ?? 0;
  }

  return {
    variantId: data.variantId,
    metricKey: data.metricKey,
    provenance: data.provenance,
    numerator: data.numerator,
    denominator: data.denominator,
    value: computedValue,
    sampleSize: computedSampleSize,
    windowStart: new Date(obsStartMs).toISOString(),
    windowEnd: new Date(obsEndMs).toISOString(),
    observedAt: new Date(observedAtMs).toISOString(),
    sourceLabel: data.sourceLabel,
    sourceRef: normalizedSourceRef,
    internalRef,
    idempotencyKey: data.idempotencyKey,
    isPartial: data.isPartial,
    notes: data.notes,
  };
}

export const growthObservationsListQuerySchema = z
  .object({
    variantId: z.string().uuid().optional(),
    metricKey: safeMetricNameSchema.optional(),
    provenance: z.enum(GROWTH_OBSERVATION_PROVENANCES).optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_GROWTH_TAKE)
      .default(DEFAULT_GROWTH_TAKE),
    cursor: z.string().uuid().optional(),
  })
  .strict();

export type ObservationQualityFlags = {
  zeroSample: boolean;
  insufficientSample: boolean;
  partialReport: boolean;
  partialWindow: boolean;
  unverifiedManual: boolean;
  qualityStatus:
    "VERIFIED_SUFFICIENT" | "MANUAL_ONLY" | "INSUFFICIENT_OR_PARTIAL";
  notes: string[];
};

export function evaluateObservationDataQuality(
  observation: {
    provenance: GrowthObservationProvenance;
    verified: boolean;
    sampleSize: number;
    isPartial: boolean;
    windowStart: Date | string;
    windowEnd: Date | string;
    observedAt?: Date | string;
  },
  experiment: {
    minimumSamplePerVariant: number;
    windowStart: Date | string;
    windowEnd: Date | string;
  },
  now = new Date(),
): ObservationQualityFlags {
  const zeroSample = observation.sampleSize <= 0;
  const insufficientSample =
    observation.sampleSize < experiment.minimumSamplePerVariant;
  const partialReport = observation.isPartial;

  const obsStartMs = new Date(observation.windowStart).getTime();
  const obsEndMs = new Date(observation.windowEnd).getTime();
  const obsAtMs = observation.observedAt
    ? new Date(observation.observedAt).getTime()
    : obsEndMs;
  const nowMs = now.getTime();
  const expStartMs = new Date(experiment.windowStart).getTime();
  const expEndMs = new Date(experiment.windowEnd).getTime();

  const effectiveEndMs = Math.min(
    obsEndMs,
    Number.isFinite(obsAtMs) ? obsAtMs : obsEndMs,
    nowMs,
  );
  const effectiveObsSpan = Math.max(0, effectiveEndMs - obsStartMs);
  const expSpan = expEndMs - expStartMs;
  const futureOrTruncatedEnd =
    (Number.isFinite(obsAtMs) && obsEndMs > obsAtMs + 60_000) ||
    obsEndMs > nowMs + 60_000 ||
    expEndMs > nowMs + 60_000;
  const partialWindow =
    futureOrTruncatedEnd || effectiveObsSpan + 60_000 < expSpan;
  const unverifiedManual =
    observation.provenance === "MANUAL" || !observation.verified;

  const notes: string[] = [];
  if (zeroSample) notes.push("Zero sample count (0 observations in sample).");
  else if (insufficientSample) {
    notes.push(
      `Sample size ${observation.sampleSize} is below minimum threshold (${experiment.minimumSamplePerVariant}).`,
    );
  }
  if (partialReport) notes.push("Marked as partial observation period.");
  if (futureOrTruncatedEnd) {
    notes.push(
      "Observation or experiment window end extends beyond observed/current time and is treated as incomplete.",
    );
  } else if (partialWindow) {
    notes.push("Covers only part of the full experiment window.");
  }
  if (observation.provenance === "VERIFIED_INTERNAL" && !observation.verified) {
    notes.push(
      "Internal workspace record verifies source identity only; operator-entered metric counts remain measurement-unverified.",
    );
  } else if (unverifiedManual) {
    notes.push("Manual unverified observation.");
  }

  const qualityStatus =
    zeroSample || insufficientSample || partialReport || partialWindow
      ? "INSUFFICIENT_OR_PARTIAL"
      : unverifiedManual
        ? "MANUAL_ONLY"
        : "VERIFIED_SUFFICIENT";

  return {
    zeroSample,
    insufficientSample,
    partialReport,
    partialWindow,
    unverifiedManual,
    qualityStatus,
    notes,
  };
}

export const growthComparisonQuerySchema = z
  .object({
    metricKey: safeMetricNameSchema.optional(),
  })
  .strict();

export type GrowthComparisonConclusionStatus =
  | "NO_OBSERVATIONS"
  | "MISSING_VARIANT_DATA"
  | "DUPLICATE_OR_OVERLAPPING_EVIDENCE"
  | "ZERO_SAMPLE"
  | "UNVERIFIED_PROVENANCE"
  | "PARTIAL_OR_INCOMPLETE"
  | "ZERO_BASELINE"
  | "METHODOLOGY_REQUIRES_DISTRIBUTION"
  | "INSUFFICIENT_SAMPLE"
  | "INCONCLUSIVE"
  | "BELOW_PRACTICAL_LIFT"
  | "STATISTICALLY_SUPPORTED";

export type GrowthComparisonVariantSummary = {
  variantId: string;
  key: string;
  label: string;
  isControl: boolean;
  observationCount: number;
  verifiedCount: number;
  sourceLinkedUnverifiedCount: number;
  manualCount: number;
  partialCount: number;
  provenanceMix:
    | "NONE"
    | "VERIFIED_INTERNAL"
    | "SOURCE_LINKED_UNVERIFIED"
    | "MANUAL"
    | "MIXED";
  coverageStatus: "MISSING" | "PARTIAL" | "COMPLETE";
  coveredWindowRatio: number;
  sampleSize: number;
  numeratorTotal: number | null;
  denominatorTotal: number | null;
  observedValue: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  baselineState: "MISSING" | "ZERO_BASELINE" | "ACTIVE";
  absoluteDelta: number | null;
  percentDelta: number | null;
  zScore: number | null;
  pValue: number | null;
  meetsMinimumSample: boolean;
  statisticallySignificantVsControl: boolean;
};

export type GrowthComparisonReport = {
  experimentId: string;
  metricKey: string;
  effectiveMetricKind: GrowthMetricKind;
  confidenceLevel: number;
  minimumSamplePerVariant: number;
  requiredSamplePerVariant: number;
  minimumLiftAbsolute: number;
  winnerVariantId: string | null;
  winnerVariantLabel: string | null;
  conclusionStatus: GrowthComparisonConclusionStatus;
  conclusionReason: string;
  methodology: string;
  limitations: string[];
  hasActualObservations: boolean;
  variants: GrowthComparisonVariantSummary[];
};

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Standard normal CDF using Abramowitz & Stegun 7.1.26 approximation. */
export function standardNormalCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

function zCriticalForConfidence(confidenceLevel: number): number {
  if (confidenceLevel >= 0.99) return 2.575829;
  if (confidenceLevel >= 0.95) return 1.959964;
  return 1.644854;
}

function wilsonScoreInterval(
  successes: number,
  trials: number,
  z: number,
): { low: number; high: number } | null {
  if (trials <= 0 || successes < 0 || successes > trials) return null;
  const p = successes / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const margin =
    (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) /
    denom;
  return {
    low: roundTo(Math.max(0, center - margin), 6),
    high: roundTo(Math.min(1, center + margin), 6),
  };
}

function mergedIntervalRatio(
  intervals: Array<{ start: number; end: number }>,
  expStart: number,
  expEnd: number,
): number {
  const totalSpan = expEnd - expStart;
  if (totalSpan <= 0 || intervals.length === 0) return 0;
  const clipped = intervals
    .map((i) => ({
      start: Math.max(expStart, i.start),
      end: Math.min(expEnd, i.end),
    }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start);
  if (clipped.length === 0) return 0;

  let covered = 0;
  let curStart = clipped[0].start;
  let curEnd = clipped[0].end;
  for (let i = 1; i < clipped.length; i += 1) {
    const next = clipped[i];
    if (next.start <= curEnd) {
      curEnd = Math.max(curEnd, next.end);
    } else {
      covered += curEnd - curStart;
      curStart = next.start;
      curEnd = next.end;
    }
  }
  covered += curEnd - curStart;
  return Math.min(1, Math.max(0, covered / totalSpan));
}

export function computeGrowthComparison(
  experiment: {
    id: string;
    primaryMetric: string;
    metricKind: GrowthMetricKind;
    secondaryMetrics: readonly string[];
    windowStart: Date | string;
    windowEnd: Date | string;
    minimumSamplePerVariant: number;
    confidenceLevel: number;
    minimumLiftAbsolute: number;
    variants: Array<{
      id: string;
      key: string;
      label: string;
      isControl: boolean;
      sortOrder: number;
    }>;
  },
  observations: Array<{
    variantId: string;
    metricKey: string;
    provenance: GrowthObservationProvenance;
    verified: boolean;
    numerator: number | null;
    denominator: number | null;
    value: number;
    sampleSize: number;
    windowStart: Date | string;
    windowEnd: Date | string;
    observedAt?: Date | string;
    sourceRef?: string | null;
    isPartial: boolean;
  }>,
  requestedMetricKey?: string,
  now = new Date(),
): GrowthComparisonReport {
  const allowedMetrics = [
    experiment.primaryMetric,
    ...experiment.secondaryMetrics,
  ];
  const metricKey = requestedMetricKey ?? experiment.primaryMetric;
  if (!allowedMetrics.includes(metricKey)) {
    throw new Error(
      `Metric "${metricKey}" is not configured on this experiment.`,
    );
  }

  const metricObs = observations.filter((o) => o.metricKey === metricKey);
  const allHaveRatioParts =
    metricObs.length > 0 &&
    metricObs.every((o) => o.numerator !== null && o.denominator !== null);
  const effectiveMetricKind: GrowthMetricKind =
    metricKey === experiment.primaryMetric
      ? experiment.metricKind
      : allHaveRatioParts
        ? "RATIO"
        : "COUNT";

  const expStartMs = new Date(experiment.windowStart).getTime();
  const expEndMs = new Date(experiment.windowEnd).getTime();
  const nowMs = now.getTime();
  const experimentHasFutureEnd = expEndMs > nowMs + 60_000;
  const zCrit = zCriticalForConfidence(experiment.confidenceLevel);
  const requiredSamplePerVariant = Math.max(
    MIN_STATISTICAL_SAMPLE_PER_VARIANT,
    experiment.minimumSamplePerVariant,
  );

  const orderedVariants = [...experiment.variants].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
  );

  // Detect canonical evidence sourceRef reused across distinct variants (cross-arm attribution leakage).
  const sourceRefVariants = new Map<string, Set<string>>();
  for (const o of metricObs) {
    const ref = typeof o.sourceRef === "string" ? o.sourceRef.trim() : "";
    if (ref) {
      if (!sourceRefVariants.has(ref)) sourceRefVariants.set(ref, new Set());
      sourceRefVariants.get(ref)!.add(o.variantId);
    }
  }
  const crossArmSourceRefs = Array.from(sourceRefVariants.entries())
    .filter(([, variantIds]) => variantIds.size > 1)
    .map(([ref]) => ref);
  const crossArmConflict = crossArmSourceRefs.length > 0;

  let anyArmOverlapOrDuplicate = false;

  const preSummaries: Array<
    Omit<
      GrowthComparisonVariantSummary,
      | "baselineState"
      | "absoluteDelta"
      | "percentDelta"
      | "zScore"
      | "pValue"
      | "statisticallySignificantVsControl"
    >
  > = orderedVariants.map((variant) => {
    const vObs = metricObs.filter((o) => o.variantId === variant.id);
    if (vObs.length === 0) {
      return {
        variantId: variant.id,
        key: variant.key,
        label: variant.label,
        isControl: variant.isControl,
        observationCount: 0,
        verifiedCount: 0,
        sourceLinkedUnverifiedCount: 0,
        manualCount: 0,
        partialCount: 0,
        provenanceMix: "NONE",
        coverageStatus: "MISSING",
        coveredWindowRatio: 0,
        sampleSize: 0,
        numeratorTotal: null,
        denominatorTotal: null,
        observedValue: null,
        ciLow: null,
        ciHigh: null,
        meetsMinimumSample: false,
      };
    }

    let verifiedCount = 0;
    let sourceLinkedUnverifiedCount = 0;
    let manualCount = 0;
    let partialCount = 0;
    let variantOverlap = false;
    const nonPartialIntervals: Array<{ start: number; end: number }> = [];
    const rawIntervals: Array<{ start: number; end: number }> = [];
    const seenSourceRefs = new Set<string>();

    for (const o of vObs) {
      if (o.provenance === "VERIFIED_INTERNAL" && o.verified) {
        verifiedCount += 1;
      } else if (o.provenance === "VERIFIED_INTERNAL") {
        sourceLinkedUnverifiedCount += 1;
        manualCount += 1;
      } else {
        manualCount += 1;
      }

      const startMs = new Date(o.windowStart).getTime();
      const rawEndMs = new Date(o.windowEnd).getTime();
      const obsAtMs = o.observedAt
        ? new Date(o.observedAt).getTime()
        : rawEndMs;
      const effectiveEndMs = Math.min(
        rawEndMs,
        Number.isFinite(obsAtMs) ? obsAtMs : rawEndMs,
        nowMs,
      );
      const truncatedEnd =
        (Number.isFinite(obsAtMs) && rawEndMs > obsAtMs + 60_000) ||
        rawEndMs > nowMs + 60_000;

      rawIntervals.push({ start: startMs, end: rawEndMs });

      const ref = typeof o.sourceRef === "string" ? o.sourceRef.trim() : "";
      if (ref) {
        if (seenSourceRefs.has(ref)) {
          variantOverlap = true;
        }
        seenSourceRefs.add(ref);
      }

      if (o.isPartial || truncatedEnd) {
        partialCount += 1;
      }
      if (!o.isPartial && effectiveEndMs > startMs) {
        nonPartialIntervals.push({
          start: startMs,
          end: effectiveEndMs,
        });
      }
    }

    const sortedIntervals = [...rawIntervals].sort(
      (a, b) => a.start - b.start || a.end - b.end,
    );
    for (let i = 1; i < sortedIntervals.length; i += 1) {
      // Allow touching contiguous windows (end === next.start), flag overlap or identical duplicates.
      if (sortedIntervals[i].start + 1000 < sortedIntervals[i - 1].end) {
        variantOverlap = true;
        break;
      }
    }
    if (variantOverlap) {
      anyArmOverlapOrDuplicate = true;
    }

    const coveredWindowRatio = roundTo(
      mergedIntervalRatio(nonPartialIntervals, expStartMs, expEndMs),
      4,
    );
    const coverageStatus =
      partialCount > 0 ||
      coveredWindowRatio < 0.95 ||
      experimentHasFutureEnd ||
      variantOverlap
        ? "PARTIAL"
        : "COMPLETE";
    const provenanceMix =
      verifiedCount > 0 && manualCount === 0
        ? "VERIFIED_INTERNAL"
        : verifiedCount === 0 &&
            sourceLinkedUnverifiedCount > 0 &&
            sourceLinkedUnverifiedCount === vObs.length
          ? "SOURCE_LINKED_UNVERIFIED"
          : sourceLinkedUnverifiedCount === 0 &&
              manualCount > 0 &&
              verifiedCount === 0
            ? "MANUAL"
            : "MIXED";

    let sampleSize = 0;
    let numeratorTotal: number | null = null;
    let denominatorTotal: number | null = null;
    let observedValue: number | null = null;
    let ciLow: number | null = null;
    let ciHigh: number | null = null;

    if (effectiveMetricKind === "RATIO") {
      let sumNum = 0;
      let sumDen = 0;
      for (const o of vObs) {
        sumNum += o.numerator ?? 0;
        sumDen += o.denominator ?? 0;
      }
      numeratorTotal = sumNum;
      denominatorTotal = sumDen;
      sampleSize = Math.trunc(sumDen);
      if (sumDen > 0) {
        observedValue = roundTo(sumNum / sumDen, 6);
        if (
          manualCount === 0 &&
          coverageStatus === "COMPLETE" &&
          !variantOverlap &&
          !crossArmConflict
        ) {
          const ci = wilsonScoreInterval(sumNum, sumDen, zCrit);
          ciLow = ci?.low ?? null;
          ciHigh = ci?.high ?? null;
        }
      } else {
        observedValue = null;
      }
    } else if (effectiveMetricKind === "CONTINUOUS") {
      let weightedSum = 0;
      let sampleSum = 0;
      let plainSum = 0;
      for (const o of vObs) {
        sampleSum += o.sampleSize;
        weightedSum += o.value * o.sampleSize;
        plainSum += o.value;
      }
      sampleSize = sampleSum;
      observedValue =
        sampleSum > 0
          ? roundTo(weightedSum / sampleSum, 6)
          : roundTo(plainSum / vObs.length, 6);
    } else {
      let totalVal = 0;
      let sampleSum = 0;
      for (const o of vObs) {
        totalVal += o.value;
        sampleSum += o.sampleSize;
      }
      sampleSize = sampleSum;
      observedValue = roundTo(totalVal, 6);
    }

    return {
      variantId: variant.id,
      key: variant.key,
      label: variant.label,
      isControl: variant.isControl,
      observationCount: vObs.length,
      verifiedCount,
      sourceLinkedUnverifiedCount,
      manualCount,
      partialCount,
      provenanceMix,
      coverageStatus,
      coveredWindowRatio,
      sampleSize,
      numeratorTotal,
      denominatorTotal,
      observedValue,
      ciLow,
      ciHigh,
      meetsMinimumSample:
        !variantOverlap && sampleSize >= requiredSamplePerVariant,
    };
  });

  const control = preSummaries.find((v) => v.isControl);
  const challengers = preSummaries.filter((v) => !v.isControl);
  const alphaTotal = 1 - experiment.confidenceLevel;
  const alphaAdjusted =
    challengers.length > 0 ? alphaTotal / challengers.length : alphaTotal;

  const missingVariantsPre = preSummaries.filter(
    (v) => v.observationCount === 0,
  );
  const zeroSampleVariantsPre = preSummaries.filter(
    (v) =>
      v.observationCount > 0 &&
      (v.sampleSize === 0 || v.observedValue === null),
  );
  const manualOrMixedVariantsPre = preSummaries.filter(
    (v) => v.manualCount > 0,
  );
  const partialVariantsPre = preSummaries.filter(
    (v) => v.observationCount > 0 && v.coverageStatus !== "COMPLETE",
  );
  const lowSampleVariantsPre = preSummaries.filter(
    (v) => v.observationCount > 0 && !v.meetsMinimumSample,
  );

  // Never compute or surface inferential p-values, z-scores, or significance flags
  // when evidence is unverified, incomplete, missing, zero-baseline, or overlapping.
  const allowStatisticalInference =
    metricObs.length > 0 &&
    !anyArmOverlapOrDuplicate &&
    !crossArmConflict &&
    missingVariantsPre.length === 0 &&
    zeroSampleVariantsPre.length === 0 &&
    manualOrMixedVariantsPre.length === 0 &&
    partialVariantsPre.length === 0 &&
    !experimentHasFutureEnd &&
    effectiveMetricKind === "RATIO" &&
    lowSampleVariantsPre.length === 0 &&
    Boolean(
      control && control.observedValue !== null && control.observedValue > 0,
    );

  const variants: GrowthComparisonVariantSummary[] = preSummaries.map((v) => {
    const safeCiLow = allowStatisticalInference ? v.ciLow : null;
    const safeCiHigh = allowStatisticalInference ? v.ciHigh : null;

    if (
      !control ||
      control.observedValue === null ||
      control.sampleSize === 0
    ) {
      return {
        ...v,
        ciLow: safeCiLow,
        ciHigh: safeCiHigh,
        baselineState: "MISSING",
        absoluteDelta: null,
        percentDelta: null,
        zScore: null,
        pValue: null,
        statisticallySignificantVsControl: false,
      };
    }

    if (v.observedValue === null || v.sampleSize === 0) {
      return {
        ...v,
        ciLow: safeCiLow,
        ciHigh: safeCiHigh,
        baselineState: control.observedValue === 0 ? "ZERO_BASELINE" : "ACTIVE",
        absoluteDelta: null,
        percentDelta: null,
        zScore: null,
        pValue: null,
        statisticallySignificantVsControl: false,
      };
    }

    const baselineState =
      control.observedValue === 0 ? "ZERO_BASELINE" : "ACTIVE";
    const absoluteDelta = roundTo(v.observedValue - control.observedValue, 6);
    const percentDelta =
      control.observedValue > 0
        ? roundTo(
            ((v.observedValue - control.observedValue) /
              control.observedValue) *
              100,
            2,
          )
        : null;

    if (
      !allowStatisticalInference ||
      v.isControl ||
      effectiveMetricKind !== "RATIO" ||
      control.numeratorTotal === null ||
      control.denominatorTotal === null ||
      v.numeratorTotal === null ||
      v.denominatorTotal === null ||
      control.denominatorTotal <= 0 ||
      v.denominatorTotal <= 0
    ) {
      return {
        ...v,
        ciLow: safeCiLow,
        ciHigh: safeCiHigh,
        baselineState,
        absoluteDelta,
        percentDelta,
        zScore: null,
        pValue: null,
        statisticallySignificantVsControl: false,
      };
    }

    const pPool =
      (control.numeratorTotal + v.numeratorTotal) /
      (control.denominatorTotal + v.denominatorTotal);
    const se = Math.sqrt(
      pPool *
        (1 - pPool) *
        (1 / control.denominatorTotal + 1 / v.denominatorTotal),
    );
    const zScore =
      se > 0 ? roundTo((v.observedValue - control.observedValue) / se, 4) : 0;
    const pValue =
      se > 0 ? roundTo(2 * (1 - standardNormalCdf(Math.abs(zScore))), 6) : 1;

    const normalApproxOk =
      control.numeratorTotal >= 5 &&
      control.denominatorTotal - control.numeratorTotal >= 5 &&
      v.numeratorTotal >= 5 &&
      v.denominatorTotal - v.numeratorTotal >= 5;

    const significant =
      normalApproxOk &&
      v.sampleSize >= requiredSamplePerVariant &&
      control.sampleSize >= requiredSamplePerVariant &&
      pValue < alphaAdjusted;

    return {
      ...v,
      ciLow: normalApproxOk ? safeCiLow : null,
      ciHigh: normalApproxOk ? safeCiHigh : null,
      baselineState,
      absoluteDelta,
      percentDelta,
      zScore: normalApproxOk ? zScore : null,
      pValue: normalApproxOk ? pValue : null,
      statisticallySignificantVsControl: significant,
    };
  });

  const limitations: string[] = [EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE];
  const missingVariants = variants.filter((v) => v.observationCount === 0);
  const zeroSampleVariants = variants.filter(
    (v) =>
      v.observationCount > 0 &&
      (v.sampleSize === 0 || v.observedValue === null),
  );
  const manualOrMixedVariants = variants.filter((v) => v.manualCount > 0);
  const partialVariants = variants.filter(
    (v) => v.observationCount > 0 && v.coverageStatus !== "COMPLETE",
  );
  const lowSampleVariants = variants.filter(
    (v) => v.observationCount > 0 && !v.meetsMinimumSample,
  );

  if (crossArmConflict) {
    limitations.push(
      `Canonical evidence reference (${crossArmSourceRefs.join(", ")}) is shared across competing variants; cross-arm attribution must use distinct variant records.`,
    );
  }
  if (anyArmOverlapOrDuplicate) {
    limitations.push(
      "Duplicate or overlapping observation intervals detected on one or more variants; pooled totals and inference are blocked until deduplicated.",
    );
  }
  if (experimentHasFutureEnd) {
    limitations.push(
      "Experiment observation window end is in the future; window coverage cannot be treated as complete yet.",
    );
  }
  if (missingVariants.length > 0) {
    limitations.push(
      `Missing observations for: ${missingVariants.map((v) => v.label).join(", ")}.`,
    );
  }
  if (manualOrMixedVariants.length > 0) {
    limitations.push(
      `Measurement-unverified observations (manual or operator-entered counts) are present on: ${manualOrMixedVariants.map((v) => v.label).join(", ")}. Comparisons stay descriptive only.`,
    );
  }
  if (partialVariants.length > 0) {
    limitations.push(
      `Incomplete or partial reporting windows on: ${partialVariants.map((v) => v.label).join(", ")}.`,
    );
  }
  if (lowSampleVariants.length > 0) {
    limitations.push(
      `Sample size below required minimum (${requiredSamplePerVariant}) on: ${lowSampleVariants.map((v) => `${v.label} (n=${v.sampleSize})`).join(", ")}.`,
    );
  }

  let conclusionStatus: GrowthComparisonConclusionStatus;
  let conclusionReason: string;
  let methodology: string;
  let winnerVariantId: string | null = null;
  let winnerVariantLabel: string | null = null;

  const ctrlSummary = variants.find((v) => v.isControl);
  const challengerSummaries = variants.filter((v) => !v.isControl);

  if (metricObs.length === 0) {
    conclusionStatus = "NO_OBSERVATIONS";
    conclusionReason =
      "No observations have been recorded for this metric yet. Results cannot be compared until actual measurements are recorded.";
    methodology = "Awaiting recorded observations.";
  } else if (anyArmOverlapOrDuplicate || crossArmConflict) {
    conclusionStatus = "DUPLICATE_OR_OVERLAPPING_EVIDENCE";
    conclusionReason =
      "Overlapping time intervals or shared cross-arm evidence references prevent reliable aggregation. Remove overlapping duplicates and link distinct per-variant evidence before comparing.";
    methodology =
      "Evidence deduplication gate: overlapping windows and cross-arm shared source references block pooled inference and winner selection.";
  } else if (missingVariants.length > 0) {
    conclusionStatus = "MISSING_VARIANT_DATA";
    conclusionReason = `Cannot compare variants reliably because ${missingVariants.length} variant(s) have zero observations recorded for "${metricKey}".`;
    methodology = "Incomplete arm coverage; winner calculation blocked.";
  } else if (zeroSampleVariants.length > 0) {
    conclusionStatus = "ZERO_SAMPLE";
    conclusionReason =
      "One or more variants have zero denominator/sample size, so rates and comparison significance cannot be computed.";
    methodology = "Zero-sample guard; winner calculation blocked.";
  } else if (manualOrMixedVariants.length > 0) {
    conclusionStatus = "UNVERIFIED_PROVENANCE";
    conclusionReason =
      "Recorded data relies on manual or operator-entered counts without independent variant measurement verification. Comparisons remain descriptive only until verified metrics attribution is available.";
    methodology =
      "Descriptive only: measurement-unverified observations are displayed for inspection and excluded from statistical significance testing and winner claims.";
  } else if (partialVariants.length > 0 || experimentHasFutureEnd) {
    conclusionStatus = "PARTIAL_OR_INCOMPLETE";
    conclusionReason =
      "One or more variants have partial reports, observation timestamps before window end, or an unfinished future experiment window (< 95% complete). Complete full-window verified data before concluding.";
    methodology =
      "Window completeness gate: partial or ongoing periods block statistical inference and early winner declarations.";
  } else if (ctrlSummary && ctrlSummary.observedValue === 0) {
    conclusionStatus = "ZERO_BASELINE";
    conclusionReason =
      "Control baseline is 0 for this metric, so relative percent lift is undefined. Review absolute deltas and collect a non-zero baseline sample.";
    methodology =
      "Zero-baseline guard: relative percentage lift omitted (never computed as Infinity).";
  } else if (effectiveMetricKind !== "RATIO") {
    conclusionStatus = "METHODOLOGY_REQUIRES_DISTRIBUTION";
    conclusionReason = `${effectiveMetricKind} aggregates do not provide unit-level variance, so parametric hypothesis tests cannot be computed from aggregate totals.`;
    methodology =
      "Exact descriptive comparison only; ratio binomial tests apply strictly to numerator/denominator ratio metrics.";
  } else if (lowSampleVariants.length > 0) {
    conclusionStatus = "INSUFFICIENT_SAMPLE";
    conclusionReason = `Minimum sample threshold of n >= ${requiredSamplePerVariant} per variant is not yet met.`;
    methodology = `Two-proportion pooled z-test blocked until every variant reaches n >= ${requiredSamplePerVariant}.`;
  } else {
    const failedNormApprox = variants.some(
      (v) =>
        (v.numeratorTotal ?? 0) < 5 ||
        (v.denominatorTotal ?? 0) - (v.numeratorTotal ?? 0) < 5,
    );
    if (failedNormApprox) {
      conclusionStatus = "INSUFFICIENT_SAMPLE";
      conclusionReason =
        "Normal-approximation cell counts require at least 5 events and 5 non-events per variant before running a two-proportion z-test.";
      methodology =
        "Pooled two-proportion z-test blocked by normal-approximation count floor (np >= 5, n(1-p) >= 5).";
    } else {
      methodology = `Two-sided pooled two-proportion z-test with Bonferroni family-wise adjustment (alpha = ${roundTo(alphaAdjusted, 4)} across ${challengerSummaries.length} challenger(s)), Wilson score intervals, and minimum practical lift >= ${experiment.minimumLiftAbsolute}.`;

      const positiveSignificant = challengerSummaries
        .filter(
          (v) =>
            v.statisticallySignificantVsControl && (v.absoluteDelta ?? 0) > 0,
        )
        .sort((a, b) => (b.absoluteDelta ?? 0) - (a.absoluteDelta ?? 0));

      if (positiveSignificant.length === 0) {
        conclusionStatus = "INCONCLUSIVE";
        conclusionReason =
          "No challenger demonstrated a statistically significant positive improvement over Control at the adjusted confidence threshold.";
      } else {
        const best = positiveSignificant[0];
        if ((best.absoluteDelta ?? 0) < experiment.minimumLiftAbsolute) {
          conclusionStatus = "BELOW_PRACTICAL_LIFT";
          conclusionReason = `${best.label} achieved p=${best.pValue} vs Control, but the absolute lift (+${best.absoluteDelta}) is below the configured minimum practical lift (${experiment.minimumLiftAbsolute}).`;
        } else if (
          positiveSignificant.length > 1 &&
          Math.abs(
            (positiveSignificant[1].observedValue ?? 0) -
              (best.observedValue ?? 0),
          ) < 1e-6
        ) {
          conclusionStatus = "INCONCLUSIVE";
          conclusionReason =
            "Top challenger variants are statistically indistinguishable (exact tie in observed rate); no single winner can be declared.";
        } else {
          conclusionStatus = "STATISTICALLY_SUPPORTED";
          winnerVariantId = best.variantId;
          winnerVariantLabel = best.label;
          conclusionReason = `${best.label} outperformed Control by +${best.absoluteDelta} (${best.percentDelta !== null ? `+${best.percentDelta}% relative` : "above zero baseline"}, z=${best.zScore}, p=${best.pValue}) on complete verified internal observations meeting all sample and practical lift gates.`;
        }
      }
    }
  }

  return {
    experimentId: experiment.id,
    metricKey,
    effectiveMetricKind,
    confidenceLevel: experiment.confidenceLevel,
    minimumSamplePerVariant: experiment.minimumSamplePerVariant,
    requiredSamplePerVariant,
    minimumLiftAbsolute: experiment.minimumLiftAbsolute,
    winnerVariantId,
    winnerVariantLabel,
    conclusionStatus,
    conclusionReason,
    methodology,
    limitations,
    hasActualObservations: metricObs.length > 0,
    variants,
  };
}

export const GROWTH_RECOMMENDATION_SEPARATION_NOTICE =
  "Proposed learnings are stored separately from active Brand Brain rules, Creative DNA, AI prompts, and publishing queues. Reviewing, accepting, or overriding a recommendation records governance approval only and never automatically updates Brand Brain, AI prompts, or publishing.";

export const GROWTH_RECOMMENDATION_SNAPSHOT_NOTICE =
  "Links connect to current persisted experiment and observation records by ID — not a frozen historical snapshot. Records added or removed after a review decision may differ from what the reviewer inspected.";

export function buildInsufficientDataExplanation(input: {
  conclusionStatus: GrowthComparisonConclusionStatus;
  minimumSamplePerVariant: number;
  requiredSamplePerVariant: number;
  missingObservationCount: number;
  unverifiedCount: number;
  linkedObservationCount: number;
  variants: Array<{
    label: string;
    sampleSize: number;
    observationCount: number;
  }>;
}): string {
  const parts: string[] = [];
  if (input.missingObservationCount > 0) {
    parts.push(
      `${input.missingObservationCount} linked observation ID(s) can no longer be found in this experiment.`,
    );
  }
  if (input.linkedObservationCount === 0) {
    parts.push(
      "No supporting observation records are currently available to back this recommendation.",
    );
  }
  if (input.unverifiedCount > 0) {
    parts.push(
      `${input.unverifiedCount} linked observation(s) remain measurement-unverified (manual or operator-entered counts). Comparisons stay descriptive only.`,
    );
  }
  const lowArms = input.variants.filter(
    (v) =>
      v.observationCount > 0 && v.sampleSize < input.requiredSamplePerVariant,
  );
  if (lowArms.length > 0) {
    parts.push(
      `Sample size is below the required minimum (${input.requiredSamplePerVariant} per variant, configured minimum ${input.minimumSamplePerVariant}) on ${lowArms.map((v) => `${v.label} (n=${v.sampleSize})`).join(", ")}.`,
    );
  }
  const emptyArms = input.variants.filter((v) => v.observationCount === 0);
  if (emptyArms.length > 0) {
    parts.push(
      `No primary-metric observations are recorded yet for ${emptyArms.map((v) => v.label).join(", ")}.`,
    );
  }
  if (parts.length === 0) {
    return input.conclusionStatus === "STATISTICALLY_SUPPORTED"
      ? "Current persisted records meet internal sample and completeness thresholds; live external platform metrics remain unavailable."
      : `Current comparison status is ${input.conclusionStatus}. Treat these figures as descriptive context only without assuming statistical significance or external performance.`;
  }
  return parts.join(" ");
}

export const GROWTH_RECOMMENDATION_TARGET_LABELS: Record<
  GrowthRecommendationTarget,
  string
> = {
  HOOK_PLAYBOOK: "Hook playbook",
  DURATION_PACING: "Duration & pacing",
  FORMAT_MIX: "Format mix",
  THUMBNAIL_SYSTEM: "Thumbnail system",
  CTA_PATTERN: "CTA pattern",
  VISUAL_STYLE_RULE: "Visual style guideline",
  BRAND_BRAIN_CHANGE: "Brand Brain change (Requires explicit Brand approval)",
  CREATIVE_DNA_CHANGE: "Creative DNA change (Requires explicit Brand approval)",
};

export const ALLOWED_RECOMMENDATION_TRANSITIONS: Record<
  GrowthRecommendationStatus,
  readonly GrowthRecommendationStatus[]
> = {
  PROPOSED: ["UNDER_REVIEW", "ACCEPTED", "REJECTED", "OVERRIDDEN"],
  UNDER_REVIEW: ["ACCEPTED", "REJECTED", "OVERRIDDEN"],
  ACCEPTED: ["OVERRIDDEN", "SUPERSEDED"],
  OVERRIDDEN: ["SUPERSEDED"],
  REJECTED: [],
  SUPERSEDED: [],
};

export function canTransitionRecommendationStatus(
  from: GrowthRecommendationStatus,
  to: GrowthRecommendationStatus,
): boolean {
  return ALLOWED_RECOMMENDATION_TRANSITIONS[from].includes(to);
}

export function targetRequiresBrandApproval(
  target: GrowthRecommendationTarget,
): boolean {
  return BRAND_APPROVAL_TARGETS.has(target);
}

export const growthRecommendationInputSchema = z
  .object({
    title: safeSingleLineText(1, 160),
    summary: safeSingleLineText(1, 1500),
    target: z.enum(GROWTH_RECOMMENDATION_TARGETS),
    proposedRule: safeSingleLineText(1, 2000),
    evidenceSummary: safeSingleLineText(1, 1500),
    linkedObservationIds: z
      .array(z.string().uuid())
      .min(1, "Link at least one recorded observation as evidence.")
      .max(20, "Link at most 20 observations per recommendation."),
    requiresBrandApproval: z.boolean().default(false),
  })
  .strict();

export type GrowthRecommendationInput = z.infer<
  typeof growthRecommendationInputSchema
>;

export function parseGrowthRecommendationInput(
  raw: unknown,
): GrowthRecommendationInput {
  const data = growthRecommendationInputSchema.parse(raw);
  assertSafeGrowthData(data, "recommendation");
  const dedupedIds = Array.from(new Set(data.linkedObservationIds));
  if (dedupedIds.length !== data.linkedObservationIds.length) {
    throw new Error("Duplicate linked observation IDs are not allowed.");
  }
  return {
    ...data,
    requiresBrandApproval:
      data.requiresBrandApproval || targetRequiresBrandApproval(data.target),
  };
}

export const GROWTH_RECOMMENDATION_REVIEW_DECISIONS = [
  "UNDER_REVIEW",
  "ACCEPTED",
  "REJECTED",
  "OVERRIDDEN",
  "SUPERSEDED",
] as const;

export const growthRecommendationReviewSchema = z
  .object({
    expectedRevision: growthRevisionSchema,
    decision: z.enum(GROWTH_RECOMMENDATION_REVIEW_DECISIONS),
    decisionNote: safeSingleLineText(1, 1500),
    overrideValue: safeSingleLineText(0, 2000).nullable().default(null),
    confirmBrandChange: z.boolean().default(false),
  })
  .strict();

export type GrowthRecommendationReviewInput = z.infer<
  typeof growthRecommendationReviewSchema
>;

export function parseGrowthRecommendationReview(
  raw: unknown,
  current: {
    status: GrowthRecommendationStatus;
    requiresBrandApproval: boolean;
  },
): GrowthRecommendationReviewInput {
  const data = growthRecommendationReviewSchema.parse(raw);
  assertSafeGrowthData(data, "recommendation-review");

  if (!canTransitionRecommendationStatus(current.status, data.decision)) {
    throw new Error(
      `Cannot transition recommendation from ${current.status} to ${data.decision}.`,
    );
  }

  if (data.decision === "OVERRIDDEN") {
    if (!data.overrideValue || !data.overrideValue.trim()) {
      throw new Error(
        "Manual override requires non-empty overrideValue guidance.",
      );
    }
  } else if (data.overrideValue && data.overrideValue.trim()) {
    throw new Error(
      "overrideValue can only be provided when decision is OVERRIDDEN.",
    );
  }

  if (
    current.requiresBrandApproval &&
    (data.decision === "ACCEPTED" || data.decision === "OVERRIDDEN")
  ) {
    if (!data.confirmBrandChange) {
      throw new Error(
        "Explicit brand-change approval (confirmBrandChange: true) is required before accepting or overriding a significant brand change proposal.",
      );
    }
    if (data.decisionNote.trim().length < 5) {
      throw new Error(
        "Provide a clear approval rationale (at least 5 characters) for significant brand changes.",
      );
    }
  }

  return {
    ...data,
    overrideValue:
      data.decision === "OVERRIDDEN" ? data.overrideValue!.trim() : null,
  };
}

export const growthRecommendationsListQuerySchema = z
  .object({
    status: z.enum(GROWTH_RECOMMENDATION_STATUSES).optional(),
    target: z.enum(GROWTH_RECOMMENDATION_TARGETS).optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_GROWTH_TAKE)
      .default(DEFAULT_GROWTH_TAKE),
    cursor: z.string().uuid().optional(),
  })
  .strict();

export const GROWTH_AUDIT_ACTIONS = [
  "growth.experiment.created",
  "growth.experiment.updated",
  "growth.experiment.status_changed",
  "growth.observation.recorded",
  "growth.recommendation.proposed",
  "growth.recommendation.reviewed",
] as const;

export type GrowthAuditAction = (typeof GROWTH_AUDIT_ACTIONS)[number];

export const growthHistoryQuerySchema = z
  .object({
    action: z.enum(GROWTH_AUDIT_ACTIONS).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_GROWTH_TAKE)
      .default(DEFAULT_GROWTH_TAKE),
    cursor: z.string().trim().min(1).max(700).optional(),
  })
  .strict();

export function parseGrowthHistoryQuery(raw: unknown) {
  const data = growthHistoryQuerySchema.parse(raw ?? {});
  const fromIso = data.from
    ? new Date(Date.parse(data.from)).toISOString()
    : null;
  const toIso = data.to ? new Date(Date.parse(data.to)).toISOString() : null;
  if (fromIso && toIso && Date.parse(toIso) < Date.parse(fromIso)) {
    throw new Error(
      "Audit history 'to' timestamp cannot be earlier than 'from'.",
    );
  }
  return {
    action: data.action ?? null,
    from: fromIso,
    to: toIso,
    take: data.take,
    cursor: data.cursor ?? null,
  };
}

export type SafeGrowthAuditMetadata = {
  revision?: number;
  type?: GrowthExperimentType;
  status?: string;
  fromStatus?: string;
  toStatus?: string;
  metricKey?: string;
  provenance?: GrowthObservationProvenance;
  verified?: boolean;
  sourceIdentityVerified?: boolean;
  isPartial?: boolean;
  sampleSize?: number;
  target?: GrowthRecommendationTarget;
  requiresBrandApproval?: boolean;
  brandChangeApproved?: boolean;
  linkedObservationCount?: number;
  variantCount?: number;
};

export type SafeGrowthAuditEntry = {
  id: string;
  action: string;
  createdAt: string;
  summary: string;
  metadata: SafeGrowthAuditMetadata;
};

const ALL_SAFE_STATUS_VALUES = new Set<string>([
  ...GROWTH_EXPERIMENT_STATUSES,
  ...GROWTH_RECOMMENDATION_STATUSES,
]);

export function sanitizeGrowthAuditEntry(entry: {
  id: string;
  action: string;
  detail: unknown;
  createdAt: Date | string;
}): SafeGrowthAuditEntry {
  const d =
    entry.detail &&
    typeof entry.detail === "object" &&
    !Array.isArray(entry.detail)
      ? (entry.detail as Record<string, unknown>)
      : {};
  const metadata: SafeGrowthAuditMetadata = {};
  if (
    typeof d.revision === "number" &&
    Number.isInteger(d.revision) &&
    d.revision >= 0
  ) {
    metadata.revision = d.revision;
  }
  if (
    typeof d.type === "string" &&
    (GROWTH_EXPERIMENT_TYPES as readonly string[]).includes(d.type)
  ) {
    metadata.type = d.type as GrowthExperimentType;
  }
  if (typeof d.status === "string" && ALL_SAFE_STATUS_VALUES.has(d.status)) {
    metadata.status = d.status;
  }
  if (
    typeof d.fromStatus === "string" &&
    ALL_SAFE_STATUS_VALUES.has(d.fromStatus)
  ) {
    metadata.fromStatus = d.fromStatus;
  }
  if (
    typeof d.toStatus === "string" &&
    ALL_SAFE_STATUS_VALUES.has(d.toStatus)
  ) {
    metadata.toStatus = d.toStatus;
  }
  if (
    typeof d.metricKey === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9 _./%-]{0,119}$/.test(d.metricKey)
  ) {
    metadata.metricKey = d.metricKey;
  }
  if (
    typeof d.provenance === "string" &&
    (GROWTH_OBSERVATION_PROVENANCES as readonly string[]).includes(d.provenance)
  ) {
    metadata.provenance = d.provenance as GrowthObservationProvenance;
  }
  if (typeof d.verified === "boolean") metadata.verified = d.verified;
  if (typeof d.sourceIdentityVerified === "boolean") {
    metadata.sourceIdentityVerified = d.sourceIdentityVerified;
  }
  if (typeof d.isPartial === "boolean") metadata.isPartial = d.isPartial;
  if (
    typeof d.sampleSize === "number" &&
    Number.isInteger(d.sampleSize) &&
    d.sampleSize >= 0
  ) {
    metadata.sampleSize = d.sampleSize;
  }
  if (
    typeof d.target === "string" &&
    (GROWTH_RECOMMENDATION_TARGETS as readonly string[]).includes(d.target)
  ) {
    metadata.target = d.target as GrowthRecommendationTarget;
  }
  if (typeof d.requiresBrandApproval === "boolean") {
    metadata.requiresBrandApproval = d.requiresBrandApproval;
  }
  if (typeof d.brandChangeApproved === "boolean") {
    metadata.brandChangeApproved = d.brandChangeApproved;
  }
  if (
    typeof d.linkedObservationCount === "number" &&
    Number.isInteger(d.linkedObservationCount) &&
    d.linkedObservationCount >= 0
  ) {
    metadata.linkedObservationCount = d.linkedObservationCount;
  }
  if (Array.isArray(d.variantKeys)) {
    metadata.variantCount = d.variantKeys.length;
  }

  let summary: string;
  switch (entry.action) {
    case "growth.experiment.created":
      summary = `Experiment created${metadata.type ? ` (${metadata.type})` : ""}${metadata.revision ? ` at rev ${metadata.revision}` : ""}${metadata.variantCount !== undefined ? ` with ${metadata.variantCount} variants` : ""}.`;
      break;
    case "growth.experiment.updated":
      summary = `Experiment definition updated${metadata.status ? ` (${metadata.status})` : ""}${metadata.revision ? ` to rev ${metadata.revision}` : ""}.`;
      break;
    case "growth.experiment.status_changed":
      summary = `Experiment status changed${metadata.fromStatus && metadata.toStatus ? ` from ${metadata.fromStatus} to ${metadata.toStatus}` : ""}${metadata.revision ? ` (rev ${metadata.revision})` : ""}.`;
      break;
    case "growth.observation.recorded":
      summary = `Observation recorded${metadata.metricKey ? ` for ${metadata.metricKey}` : ""}${metadata.provenance ? ` (${metadata.provenance}${metadata.verified === false ? ", unverified counts" : ""})` : ""}${metadata.sampleSize !== undefined ? `, n=${metadata.sampleSize}` : ""}.`;
      break;
    case "growth.recommendation.proposed":
      summary = `Recommendation proposed${metadata.target ? ` for ${metadata.target}` : ""}${metadata.linkedObservationCount !== undefined ? ` (${metadata.linkedObservationCount} linked observation(s))` : ""}.`;
      break;
    case "growth.recommendation.reviewed":
      summary = `Recommendation reviewed${metadata.fromStatus && metadata.toStatus ? ` from ${metadata.fromStatus} to ${metadata.toStatus}` : ""}${metadata.revision ? ` (rev ${metadata.revision})` : ""}${metadata.brandChangeApproved ? " with explicit brand-change approval" : ""}.`;
      break;
    default:
      summary = `Recorded growth audit event (${entry.action}).`;
  }

  return {
    id: entry.id,
    action: entry.action,
    createdAt:
      entry.createdAt instanceof Date
        ? entry.createdAt.toISOString()
        : new Date(entry.createdAt).toISOString(),
    summary,
    metadata,
  };
}
