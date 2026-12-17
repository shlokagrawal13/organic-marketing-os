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
  "passwordHash",
  "secret",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "authorization",
  "cookie",
  "credential",
  "credentials",
  "privateKey",
  "providerRequestId",
  "rawPrompt",
  "prompt",
  "sessionToken",
]);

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
      if (FORBIDDEN_GROWTH_FIELDS.has(key)) hits.push(nextPath);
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
