import {
  ALLOWED_EXPERIMENT_TRANSITIONS,
  DEFAULT_GROWTH_TAKE,
  DEFAULT_MINIMUM_SAMPLE_PER_VARIANT,
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_APPROVER_ROLES,
  GROWTH_CONFIDENCE_LEVELS,
  GROWTH_EXPERIMENT_STATUSES,
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_METRIC_KINDS,
  GROWTH_OBSERVATION_ROLES,
  GROWTH_READ_ROLES,
  GROWTH_WRITER_ROLES,
  findForbiddenGrowthFields,
  type GrowthExperimentStatus,
  type GrowthExperimentType,
  type GrowthMetricKind,
} from "../../../packages/core/growth";

export {
  ALLOWED_EXPERIMENT_TRANSITIONS,
  DEFAULT_GROWTH_TAKE,
  DEFAULT_MINIMUM_SAMPLE_PER_VARIANT,
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_CONFIDENCE_LEVELS,
  GROWTH_EXPERIMENT_STATUSES,
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_METRIC_KINDS,
};

export type { GrowthExperimentStatus, GrowthExperimentType, GrowthMetricKind };

export type GrowthVariantView = {
  id: string;
  experimentId: string;
  key: string;
  label: string;
  isControl: boolean;
  summary: string;
  configuration: Record<string, string | number | boolean>;
  contentId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type GrowthExperimentView = {
  id: string;
  organizationId: string;
  revision: number;
  title: string;
  type: GrowthExperimentType;
  status: GrowthExperimentStatus;
  hypothesis: string;
  objective: string;
  primaryMetric: string;
  metricKind: GrowthMetricKind;
  secondaryMetrics: string[];
  platform: string;
  campaignId: string | null;
  windowStart: string;
  windowEnd: string;
  minimumSamplePerVariant: number;
  confidenceLevel: number;
  minimumLiftAbsolute: number;
  notes: string;
  createdBy: string;
  activatedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  canceledAt: string | null;
  createdAt: string;
  updatedAt: string;
  observationCount: number;
  recommendationCount: number;
  variants: GrowthVariantView[];
};

export type GrowthAuditEntry = {
  id: string;
  actorId: string;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type GrowthExperimentListResponse = {
  items: GrowthExperimentView[];
  hasMore: boolean;
  nextCursor: string | null;
  externalAnalyticsNotice: string;
};

export type GrowthExperimentDetailResponse = {
  experiment: GrowthExperimentView;
  history: GrowthAuditEntry[];
  externalAnalyticsNotice: string;
};

export type GrowthVariantDraft = {
  key: string;
  label: string;
  isControl: boolean;
  summary: string;
  primaryConfigValue: string;
  contentId: string;
};

export type GrowthExperimentDraft = {
  title: string;
  type: GrowthExperimentType;
  hypothesis: string;
  objective: string;
  primaryMetric: string;
  metricKind: GrowthMetricKind;
  secondaryMetricsText: string;
  platform: string;
  campaignId: string;
  windowStartLocal: string;
  windowEndLocal: string;
  minimumSamplePerVariant: string;
  confidenceLevel: string;
  minimumLiftAbsolute: string;
  notes: string;
  variants: GrowthVariantDraft[];
};

export function canReadGrowth(role: string): boolean {
  return (GROWTH_READ_ROLES as readonly string[]).includes(role);
}

export function canEditGrowth(role: string): boolean {
  return (GROWTH_WRITER_ROLES as readonly string[]).includes(role);
}

export function canRecordGrowthObservations(role: string): boolean {
  return (GROWTH_OBSERVATION_ROLES as readonly string[]).includes(role);
}

export function canApproveGrowth(role: string): boolean {
  return (GROWTH_APPROVER_ROLES as readonly string[]).includes(role);
}

export function formatGrowthTypeLabel(type: GrowthExperimentType): string {
  return GROWTH_EXPERIMENT_TYPE_METADATA[type]?.label ?? type;
}

export function formatGrowthStatusLabel(
  status: GrowthExperimentStatus,
): string {
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "ACTIVE":
      return "Active";
    case "PAUSED":
      return "Paused";
    case "COMPLETED":
      return "Completed";
    case "ARCHIVED":
      return "Archived";
    case "CANCELED":
      return "Canceled";
  }
}

export function formatGrowthTimestamp(
  value: string | null | undefined,
): string {
  if (!value) return "Not recorded";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "Invalid timestamp";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export function isoToUtcInputValue(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString().slice(0, 16);
}

export function utcInputValueToIso(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const candidate =
    trimmed.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(trimmed)
      ? trimmed
      : `${trimmed}:00.000Z`;
  const ms = Date.parse(candidate);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toISOString();
}

export function primaryConfigKeyForType(type: GrowthExperimentType): string {
  return GROWTH_EXPERIMENT_TYPE_METADATA[type].configKeys[0] ?? "attribute";
}

export function primaryConfigLabelForType(type: GrowthExperimentType): string {
  switch (type) {
    case "HOOK_AB":
      return "Hook pattern / opening style";
    case "DURATION":
      return "Duration / pacing profile (e.g., 30s vs 45s)";
    case "FORMAT":
      return "Format structure (e.g., Story vs Education)";
    case "THUMBNAIL":
      return "Thumbnail concept / layout";
    case "CTA":
      return "CTA wording / prompt";
    case "VISUAL_STYLE":
      return "Visual art direction / treatment";
  }
}

export function createInitialExperimentDraft(
  type: GrowthExperimentType = "HOOK_AB",
  now = new Date(),
): GrowthExperimentDraft {
  const meta = GROWTH_EXPERIMENT_TYPE_METADATA[type];
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0),
  );
  const end = new Date(start.getTime() + 14 * 86_400_000);
  const defaultValues =
    type === "DURATION"
      ? ["30s cut", "45s cut"]
      : type === "FORMAT"
        ? ["Story narrative", "Step-by-step education"]
        : ["Baseline treatment", "Challenger treatment"];

  return {
    title: "",
    type,
    hypothesis: "",
    objective: "",
    primaryMetric: meta.defaultPrimaryMetric,
    metricKind: "RATIO",
    secondaryMetricsText: meta.suggestedMetrics
      .filter((m) => m !== meta.defaultPrimaryMetric)
      .slice(0, 2)
      .join(", "),
    platform: "YouTube",
    campaignId: "",
    windowStartLocal: start.toISOString().slice(0, 16),
    windowEndLocal: end.toISOString().slice(0, 16),
    minimumSamplePerVariant: String(DEFAULT_MINIMUM_SAMPLE_PER_VARIANT),
    confidenceLevel: "0.95",
    minimumLiftAbsolute: "0.02",
    notes: "",
    variants: meta.variantDefaults.map((variant, index) => ({
      key: variant.key,
      label: variant.label,
      isControl: index === 0,
      summary: variant.summary,
      primaryConfigValue: defaultValues[index] ?? "",
      contentId: "",
    })),
  };
}

export function applyExperimentTypePreset(
  current: GrowthExperimentDraft,
  nextType: GrowthExperimentType,
): GrowthExperimentDraft {
  const template = createInitialExperimentDraft(nextType);
  return {
    ...current,
    type: nextType,
    primaryMetric: template.primaryMetric,
    secondaryMetricsText: template.secondaryMetricsText,
    variants: template.variants,
  };
}

export function experimentToDraft(
  exp: GrowthExperimentView,
): GrowthExperimentDraft {
  const configKey = primaryConfigKeyForType(exp.type);
  return {
    title: exp.title,
    type: exp.type,
    hypothesis: exp.hypothesis,
    objective: exp.objective,
    primaryMetric: exp.primaryMetric,
    metricKind: exp.metricKind,
    secondaryMetricsText: exp.secondaryMetrics.join(", "),
    platform: exp.platform,
    campaignId: exp.campaignId ?? "",
    windowStartLocal: isoToUtcInputValue(exp.windowStart),
    windowEndLocal: isoToUtcInputValue(exp.windowEnd),
    minimumSamplePerVariant: String(exp.minimumSamplePerVariant),
    confidenceLevel: String(exp.confidenceLevel),
    minimumLiftAbsolute: String(exp.minimumLiftAbsolute),
    notes: exp.notes,
    variants: exp.variants.map((variant) => {
      const val = variant.configuration?.[configKey];
      return {
        key: variant.key,
        label: variant.label,
        isControl: variant.isControl,
        summary: variant.summary,
        primaryConfigValue: val !== undefined ? String(val) : "",
        contentId: variant.contentId ?? "",
      };
    }),
  };
}

export function buildExperimentPayloadFromDraft(draft: GrowthExperimentDraft) {
  const configKey = primaryConfigKeyForType(draft.type);
  const secondaryMetrics = draft.secondaryMetricsText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    title: draft.title.trim(),
    type: draft.type,
    hypothesis: draft.hypothesis.trim(),
    objective: draft.objective.trim(),
    primaryMetric: draft.primaryMetric.trim(),
    metricKind: draft.metricKind,
    secondaryMetrics,
    platform: draft.platform.trim(),
    campaignId: draft.campaignId.trim() || null,
    windowStart: utcInputValueToIso(draft.windowStartLocal),
    windowEnd: utcInputValueToIso(draft.windowEndLocal),
    minimumSamplePerVariant: Number(draft.minimumSamplePerVariant),
    confidenceLevel: Number(draft.confidenceLevel),
    minimumLiftAbsolute: Number(draft.minimumLiftAbsolute),
    notes: draft.notes.trim(),
    variants: draft.variants.map((variant) => ({
      key: variant.key.trim().toLowerCase(),
      label: variant.label.trim(),
      isControl: variant.isControl,
      summary: variant.summary.trim(),
      configuration: variant.primaryConfigValue.trim()
        ? { [configKey]: variant.primaryConfigValue.trim() }
        : {},
      contentId: variant.contentId.trim() || null,
    })),
  };
}

export function validateExperimentDraft(
  draft: GrowthExperimentDraft,
): string | null {
  if (!draft.title.trim()) return "Enter an experiment title.";
  if (!draft.objective.trim()) return "Enter a measurable objective.";
  if (!draft.hypothesis.trim()) return "Enter a clear hypothesis to test.";
  if (!draft.primaryMetric.trim()) return "Specify the primary metric key.";
  const startIso = utcInputValueToIso(draft.windowStartLocal);
  const endIso = utcInputValueToIso(draft.windowEndLocal);
  if (!startIso || !endIso) {
    return "Provide valid UTC observation window start and end timestamps.";
  }
  if (Date.parse(endIso) <= Date.parse(startIso)) {
    return "Observation window end must be strictly after window start.";
  }
  const minSample = Number(draft.minimumSamplePerVariant);
  if (!Number.isInteger(minSample) || minSample < 10) {
    return "Minimum sample per variant must be an integer >= 10.";
  }
  const lift = Number(draft.minimumLiftAbsolute);
  if (!Number.isFinite(lift) || lift <= 0) {
    return "Minimum practical lift must be greater than zero.";
  }
  if (draft.metricKind === "RATIO" && lift > 1) {
    return "For RATIO metrics, minimum lift is a proportion (0 < lift <= 1, e.g., 0.02 for +2pp).";
  }
  if (draft.variants.length < 2 || draft.variants.length > 6) {
    return "Include between 2 and 6 variants per experiment.";
  }
  const controlCount = draft.variants.filter((v) => v.isControl).length;
  if (controlCount !== 1) {
    return "Select exactly one variant as the control baseline.";
  }
  const keys = new Set<string>();
  for (const variant of draft.variants) {
    const key = variant.key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(key)) {
      return `Variant key "${variant.key || "(empty)"}" must use lowercase letters, digits, underscores, or hyphens.`;
    }
    if (keys.has(key)) {
      return `Duplicate variant key "${key}". Each variant key must be unique.`;
    }
    keys.add(key);
    if (!variant.label.trim()) {
      return `Enter a display label for variant "${key}".`;
    }
  }
  const payload = buildExperimentPayloadFromDraft(draft);
  const unsafe = findForbiddenGrowthFields(payload);
  if (unsafe.length > 0) {
    return "Remove tokens, passwords, or URL credentials from experiment text before saving.";
  }
  return null;
}

export function buildGrowthListQueryString(options: {
  status?: string;
  type?: string;
  cursor?: string | null;
  take?: number;
}): string {
  const params = new URLSearchParams();
  if (options.status) params.set("status", options.status);
  if (options.type) params.set("type", options.type);
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.take) params.set("take", String(options.take));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function getLifecycleActions(
  status: GrowthExperimentStatus,
  canApprove: boolean,
): Array<{
  nextStatus: GrowthExperimentStatus;
  label: string;
  variant: "primary" | "secondary" | "danger";
}> {
  if (!canApprove) return [];
  const allowed = ALLOWED_EXPERIMENT_TRANSITIONS[status] ?? [];
  return allowed.map((nextStatus) => {
    switch (nextStatus) {
      case "ACTIVE":
        return {
          nextStatus,
          label:
            status === "PAUSED" ? "Resume experiment" : "Activate experiment",
          variant: "primary",
        };
      case "PAUSED":
        return { nextStatus, label: "Pause", variant: "secondary" };
      case "COMPLETED":
        return { nextStatus, label: "Mark completed", variant: "primary" };
      case "ARCHIVED":
        return { nextStatus, label: "Archive", variant: "secondary" };
      case "CANCELED":
        return { nextStatus, label: "Cancel experiment", variant: "danger" };
      default:
        return { nextStatus, label: nextStatus, variant: "secondary" };
    }
  });
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
