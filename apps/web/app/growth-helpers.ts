import { GrowthClientError } from "./growth-recovery-helpers";
import {
  ALLOWED_EXPERIMENT_TRANSITIONS,
  DEFAULT_GROWTH_TAKE,
  DEFAULT_MINIMUM_SAMPLE_PER_VARIANT,
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_APPROVER_ROLES,
  GROWTH_AUDIT_ACTIONS,
  GROWTH_CONFIDENCE_LEVELS,
  GROWTH_EXPERIMENT_STATUSES,
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_METRIC_KINDS,
  GROWTH_OBSERVATION_ROLES,
  GROWTH_READ_ROLES,
  GROWTH_WRITER_ROLES,
  INTERNAL_SOURCE_KINDS,
  findForbiddenGrowthFields,
  type GrowthAuditAction,
  type GrowthExperimentStatus,
  type GrowthExperimentType,
  type GrowthMetricKind,
  type GrowthObservationProvenance,
  type GrowthComparisonConclusionStatus,
  type GrowthComparisonVariantSummary,
  type GrowthComparisonReport,
  type GrowthRecommendationStatus,
  type GrowthRecommendationTarget,
  type InternalSourceKind,
  type SafeGrowthAuditEntry,
  type SafeGrowthAuditMetadata,
  ALLOWED_RECOMMENDATION_TRANSITIONS,
  GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
  GROWTH_RECOMMENDATION_TARGETS,
  GROWTH_RECOMMENDATION_TARGET_LABELS,
  targetRequiresBrandApproval,
} from "../../../packages/core/growth";

export {
  ALLOWED_EXPERIMENT_TRANSITIONS,
  ALLOWED_RECOMMENDATION_TRANSITIONS,
  DEFAULT_GROWTH_TAKE,
  DEFAULT_MINIMUM_SAMPLE_PER_VARIANT,
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_AUDIT_ACTIONS,
  GROWTH_CONFIDENCE_LEVELS,
  GROWTH_EXPERIMENT_STATUSES,
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_METRIC_KINDS,
  GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
  GROWTH_RECOMMENDATION_TARGETS,
  GROWTH_RECOMMENDATION_TARGET_LABELS,
  INTERNAL_SOURCE_KINDS,
  targetRequiresBrandApproval,
};

export type {
  GrowthAuditAction,
  GrowthExperimentStatus,
  GrowthExperimentType,
  GrowthMetricKind,
  GrowthObservationProvenance,
  GrowthComparisonConclusionStatus,
  GrowthComparisonVariantSummary,
  GrowthComparisonReport,
  GrowthRecommendationStatus,
  GrowthRecommendationTarget,
  InternalSourceKind,
  SafeGrowthAuditEntry,
  SafeGrowthAuditMetadata,
};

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

export type GrowthObservationQualityView = {
  zeroSample: boolean;
  insufficientSample: boolean;
  partialReport: boolean;
  partialWindow: boolean;
  unverifiedManual: boolean;
  qualityStatus:
    "VERIFIED_SUFFICIENT" | "MANUAL_ONLY" | "INSUFFICIENT_OR_PARTIAL";
  notes: string[];
};

export type GrowthObservationView = {
  id: string;
  organizationId: string;
  experimentId: string;
  variantId: string;
  variantKey: string;
  variantLabel: string;
  variantIsControl: boolean;
  metricKey: string;
  provenance: GrowthObservationProvenance;
  verified: boolean;
  numerator: number | null;
  denominator: number | null;
  value: number;
  sampleSize: number;
  windowStart: string;
  windowEnd: string;
  observedAt: string;
  sourceLabel: string;
  sourceRef: string | null;
  idempotencyKey: string | null;
  isPartial: boolean;
  notes: string;
  recordedBy: string;
  createdAt: string;
  quality: GrowthObservationQualityView;
};

export type GrowthObservationsSummary = {
  totalCount: number;
  manualCount: number;
  sourceLinkedUnverifiedCount?: number;
  verifiedInternalCount: number;
  insufficientOrPartialCount: number;
  missingPrimaryVariants: Array<{ id: string; key: string; label: string }>;
};

export type GrowthObservationListResponse = {
  items: GrowthObservationView[];
  hasMore: boolean;
  nextCursor: string | null;
  summary: GrowthObservationsSummary;
  externalAnalyticsNotice: string;
};

export type GrowthInternalSourcesResponse = {
  confirmedPublications: Array<{
    ref: string;
    label: string;
    completedAt: string | null;
  }>;
  succeededRenders: Array<{
    ref: string;
    label: string;
    completedAt: string | null;
  }>;
  contentItems: Array<{
    ref: string;
    label: string;
  }>;
};

export type GrowthInternalSourceItem = {
  ref: string;
  kind: InternalSourceKind;
  entityId: string;
  label: string;
  timestamp: string;
  completedAt: string | null;
  updatedAt: string | null;
  platform: string | null;
  status: string;
};

export type GrowthInternalSourceSearchResponse = {
  organizationId: string;
  kind: InternalSourceKind;
  q: string;
  take: number;
  items: GrowthInternalSourceItem[];
  hasMore: boolean;
  nextCursor: string | null;
};

const GROWTH_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function extractOrganizationIdFromBase(base: string): string | null {
  const match = /\/workspaces\/([0-9a-f-]{36})(?:\/|$)/i.exec(base);
  if (!match || !GROWTH_UUID_RE.test(match[1])) return null;
  return match[1].toLowerCase();
}

export function formatInternalSourceKindLabel(
  kind: InternalSourceKind,
): string {
  switch (kind) {
    case "publication_attempt":
      return "Confirmed publications";
    case "render_job":
      return "Succeeded renders";
    case "content":
      return "Content items";
  }
}

export function buildInternalSourceSearchQueryString(options: {
  kind: InternalSourceKind;
  q?: string;
  take?: number;
  cursor?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("kind", options.kind);
  const trimmedQ = (options.q ?? "").trim();
  if (trimmedQ) params.set("q", trimmedQ);
  if (options.take) params.set("take", String(options.take));
  if (options.cursor) params.set("cursor", options.cursor);
  return `?${params.toString()}`;
}

export function isExpiredCursorError(error: unknown): boolean {
  const status = (error as { status?: number })?.status;
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return status === 400 && /cursor/i.test(msg);
}

export function parseGrowthInternalSourceSearchResponse(
  raw: unknown,
  expected: {
    organizationId: string | null;
    kind: InternalSourceKind;
    q: string;
  },
): GrowthInternalSourceSearchResponse {
  if (!raw || typeof raw !== "object") {
    throw new GrowthClientError("Unexpected internal source response format.");
  }
  if (findForbiddenGrowthFields(raw).length > 0) {
    throw new GrowthClientError(
      "Internal source response was blocked because it contained restricted fields.",
    );
  }
  const obj = raw as Record<string, unknown>;
  if (
    expected.organizationId &&
    (typeof obj.organizationId !== "string" ||
      obj.organizationId.toLowerCase() !==
        expected.organizationId.toLowerCase())
  ) {
    throw new GrowthClientError(
      "Internal source response did not match this workspace.",
    );
  }
  if (obj.kind !== expected.kind) {
    throw new GrowthClientError(
      "Internal source response did not match the selected source type.",
    );
  }
  const expectedNormalizedQ = expected.q.trim();
  if (typeof obj.q !== "string" || obj.q !== expectedNormalizedQ) {
    throw new GrowthClientError(
      "Internal source response did not match the applied search filter.",
    );
  }
  if (!Array.isArray(obj.items)) {
    throw new GrowthClientError(
      "Internal source list was missing from the response.",
    );
  }
  const items: GrowthInternalSourceItem[] = [];
  const seenRefs = new Set<string>();
  for (const entry of obj.items) {
    if (!entry || typeof entry !== "object") {
      throw new GrowthClientError("Internal source entry was malformed.");
    }
    const row = entry as Record<string, unknown>;
    if (
      row.kind !== expected.kind ||
      typeof row.entityId !== "string" ||
      !GROWTH_UUID_RE.test(row.entityId) ||
      typeof row.ref !== "string" ||
      row.ref.toLowerCase() !==
        `${expected.kind}:${row.entityId.toLowerCase()}` ||
      typeof row.label !== "string" ||
      !row.label.trim() ||
      typeof row.timestamp !== "string" ||
      !Number.isFinite(Date.parse(row.timestamp)) ||
      typeof row.status !== "string" ||
      !row.status.trim()
    ) {
      throw new GrowthClientError(
        "Internal source entry failed contract validation.",
      );
    }
    if (
      row.completedAt !== null &&
      row.completedAt !== undefined &&
      (typeof row.completedAt !== "string" ||
        !Number.isFinite(Date.parse(row.completedAt)))
    ) {
      throw new GrowthClientError(
        "Internal source completion timestamp was invalid.",
      );
    }
    if (
      row.updatedAt !== null &&
      row.updatedAt !== undefined &&
      (typeof row.updatedAt !== "string" ||
        !Number.isFinite(Date.parse(row.updatedAt)))
    ) {
      throw new GrowthClientError(
        "Internal source update timestamp was invalid.",
      );
    }
    const canonicalRef = `${expected.kind}:${row.entityId.toLowerCase()}`;
    if (seenRefs.has(canonicalRef)) continue;
    seenRefs.add(canonicalRef);
    items.push({
      ref: canonicalRef,
      kind: expected.kind,
      entityId: row.entityId.toLowerCase(),
      label: row.label,
      timestamp: row.timestamp,
      completedAt: typeof row.completedAt === "string" ? row.completedAt : null,
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : null,
      platform: typeof row.platform === "string" ? row.platform : null,
      status: row.status,
    });
  }
  const hasMore = Boolean(obj.hasMore);
  const nextCursor =
    hasMore && typeof obj.nextCursor === "string" && obj.nextCursor.trim()
      ? obj.nextCursor
      : null;
  if (hasMore && !nextCursor) {
    throw new GrowthClientError(
      "Internal source pagination cursor was missing.",
    );
  }
  return {
    organizationId:
      typeof obj.organizationId === "string"
        ? obj.organizationId.toLowerCase()
        : (expected.organizationId ?? ""),
    kind: expected.kind,
    q: expectedNormalizedQ,
    take: typeof obj.take === "number" ? obj.take : DEFAULT_GROWTH_TAKE,
    items,
    hasMore: hasMore && Boolean(nextCursor),
    nextCursor,
  };
}

export type GrowthObservationDraft = {
  variantId: string;
  metricKey: string;
  provenance: "MANUAL" | "VERIFIED_INTERNAL";
  numerator: string;
  denominator: string;
  value: string;
  sampleSize: string;
  windowStartLocal: string;
  windowEndLocal: string;
  observedAtLocal: string;
  sourceLabel: string;
  sourceRef: string;
  isPartial: boolean;
  notes: string;
};

export function createInitialObservationDraft(
  experiment: GrowthExperimentView,
  now = new Date(),
): GrowthObservationDraft {
  const expStartMs = Date.parse(experiment.windowStart);
  const expEndMs = Date.parse(experiment.windowEnd);
  const nowClampedMs = Math.min(
    Math.max(now.getTime(), expStartMs + 60_000),
    expEndMs,
  );
  const defaultEndMs = Math.min(expEndMs, nowClampedMs);
  return {
    variantId: experiment.variants[0]?.id ?? "",
    metricKey: experiment.primaryMetric,
    provenance: "MANUAL",
    numerator: "",
    denominator: "",
    value: "",
    sampleSize: "",
    windowStartLocal: isoToUtcInputValue(experiment.windowStart),
    windowEndLocal: isoToUtcInputValue(new Date(defaultEndMs).toISOString()),
    observedAtLocal: isoToUtcInputValue(new Date(nowClampedMs).toISOString()),
    sourceLabel: "",
    sourceRef: "",
    isPartial: defaultEndMs + 60_000 < expEndMs,
    notes: "",
  };
}

export function buildGrowthObservationsQueryString(options: {
  variantId?: string;
  metricKey?: string;
  provenance?: string;
  cursor?: string | null;
  take?: number;
}): string {
  const params = new URLSearchParams();
  if (options.variantId) params.set("variantId", options.variantId);
  if (options.metricKey) params.set("metricKey", options.metricKey);
  if (options.provenance) params.set("provenance", options.provenance);
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.take) params.set("take", String(options.take));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function formatObservationProvenanceLabel(
  provenance: GrowthObservationProvenance,
  verified: boolean,
): string {
  if (provenance === "VERIFIED_INTERNAL" && verified) {
    return "Verified internal";
  }
  if (provenance === "VERIFIED_INTERNAL") {
    return "Source-linked (counts unverified)";
  }
  if (provenance === "EXTERNAL_SYNC") {
    return "External sync (unavailable)";
  }
  return "Manual (unverified)";
}

export function formatObservationValue(
  obs: {
    numerator?: number | null;
    denominator?: number | null;
    value: number;
    sampleSize: number;
  },
  metricKind: GrowthMetricKind,
): string {
  if (
    metricKind === "RATIO" ||
    (obs.numerator != null && obs.denominator != null)
  ) {
    const pct = `${(obs.value * 100).toFixed(2)}%`;
    if (obs.numerator != null && obs.denominator != null) {
      return `${pct} (${obs.numerator}/${obs.denominator})`;
    }
    return `${pct} (n=${obs.sampleSize})`;
  }
  return `${Number(obs.value).toFixed(2)} (n=${obs.sampleSize})`;
}

export function validateObservationDraft(
  draft: GrowthObservationDraft,
  experiment: GrowthExperimentView,
): string | null {
  if (!draft.variantId) return "Select the variant for this observation.";
  if (!draft.metricKey) return "Select a configured experiment metric.";
  if (!draft.sourceLabel.trim()) {
    return "Provide a clear source label describing where the observation originated.";
  }
  if (draft.provenance === "VERIFIED_INTERNAL" && !draft.sourceRef.trim()) {
    return "Select or enter an internal workspace source reference for verified internal provenance.";
  }
  const winStart = utcInputValueToIso(draft.windowStartLocal);
  const winEnd = utcInputValueToIso(draft.windowEndLocal);
  const observedAt = utcInputValueToIso(draft.observedAtLocal);
  if (!winStart || !winEnd || !observedAt) {
    return "Provide valid UTC measurement window start, window end, and observed timestamps.";
  }
  if (Date.parse(winEnd) <= Date.parse(winStart)) {
    return "Observation window end must be strictly after window start.";
  }
  if (Date.parse(winEnd) > Date.parse(observedAt) + 5 * 60_000) {
    return "Observation window end cannot exceed the observation timestamp.";
  }
  const isPrimaryRatio =
    draft.metricKey === experiment.primaryMetric &&
    experiment.metricKind === "RATIO";
  if (isPrimaryRatio || draft.numerator.trim() || draft.denominator.trim()) {
    const num = Number(draft.numerator);
    const den = Number(draft.denominator);
    if (
      !Number.isInteger(num) ||
      !Number.isInteger(den) ||
      num < 0 ||
      den < 0
    ) {
      return "Ratio observations require whole non-negative integers for numerator and denominator.";
    }
    if (num > den) {
      return "Numerator events cannot exceed denominator sample count.";
    }
  } else {
    const val = Number(draft.value);
    const sample = Number(draft.sampleSize || "0");
    if (!Number.isFinite(val) || val < 0) {
      return "Enter a finite non-negative numeric value.";
    }
    if (!Number.isInteger(sample) || sample < 0) {
      return "Sample size must be a whole non-negative integer.";
    }
  }
  const payload = buildObservationPayloadFromDraft(draft, experiment);
  if (findForbiddenGrowthFields(payload).length > 0) {
    return "Remove tokens, passwords, or URL credentials from observation notes or references.";
  }
  return null;
}

export function buildObservationPayloadFromDraft(
  draft: GrowthObservationDraft,
  experiment: GrowthExperimentView,
  idempotencyKey?: string,
) {
  const isPrimaryRatio =
    draft.metricKey === experiment.primaryMetric &&
    experiment.metricKind === "RATIO";
  const hasRatioInputs =
    isPrimaryRatio ||
    Boolean(draft.numerator.trim()) ||
    Boolean(draft.denominator.trim());
  const num = hasRatioInputs ? Number(draft.numerator) : null;
  const den = hasRatioInputs ? Number(draft.denominator) : null;
  const computedValue = hasRatioInputs
    ? den && den > 0
      ? num! / den
      : 0
    : Number(draft.value);
  const sampleSize = hasRatioInputs
    ? den!
    : Number(draft.sampleSize.trim() || "0");

  return {
    variantId: draft.variantId,
    metricKey: draft.metricKey,
    provenance: draft.provenance,
    numerator: num,
    denominator: den,
    value: computedValue,
    sampleSize,
    windowStart: utcInputValueToIso(draft.windowStartLocal),
    windowEnd: utcInputValueToIso(draft.windowEndLocal),
    observedAt: utcInputValueToIso(draft.observedAtLocal),
    sourceLabel: draft.sourceLabel.trim(),
    sourceRef: draft.sourceRef.trim() || null,
    idempotencyKey: idempotencyKey ?? null,
    isPartial: draft.isPartial,
    notes: draft.notes.trim(),
  };
}

export type GrowthComparisonApiResponse = {
  comparison: GrowthComparisonReport;
  externalAnalyticsNotice: string;
};

export function formatComparisonConclusionLabel(
  status: GrowthComparisonConclusionStatus,
): string {
  switch (status) {
    case "NO_OBSERVATIONS":
      return "No observations yet";
    case "MISSING_VARIANT_DATA":
      return "Incomplete variant coverage";
    case "DUPLICATE_OR_OVERLAPPING_EVIDENCE":
      return "Duplicate / overlapping evidence";
    case "ZERO_SAMPLE":
      return "Zero sample size";
    case "UNVERIFIED_PROVENANCE":
      return "Manual / unverified provenance only";
    case "PARTIAL_OR_INCOMPLETE":
      return "Partial or incomplete window";
    case "ZERO_BASELINE":
      return "Zero baseline";
    case "METHODOLOGY_REQUIRES_DISTRIBUTION":
      return "Descriptive comparison only";
    case "INSUFFICIENT_SAMPLE":
      return "Insufficient sample size";
    case "INCONCLUSIVE":
      return "Inconclusive";
    case "BELOW_PRACTICAL_LIFT":
      return "Below minimum practical lift";
    case "STATISTICALLY_SUPPORTED":
      return "Statistically supported winner";
  }
}

export function formatComparisonMetricValue(
  value: number | null,
  metricKind: GrowthMetricKind,
): string {
  if (value === null || !Number.isFinite(value)) return "Unavailable";
  if (metricKind === "RATIO") return `${(value * 100).toFixed(2)}%`;
  return Number(value).toFixed(2);
}

export function formatComparisonDelta(
  variant: Pick<
    GrowthComparisonVariantSummary,
    | "isControl"
    | "baselineState"
    | "absoluteDelta"
    | "percentDelta"
    | "observedValue"
  >,
  metricKind: GrowthMetricKind,
): string {
  if (variant.isControl) return "Baseline (Control)";
  if (variant.observedValue === null || variant.baselineState === "MISSING") {
    return "Missing comparison baseline";
  }
  const abs = variant.absoluteDelta;
  if (abs === null) return "Unavailable";
  const sign = abs > 0 ? "+" : "";
  const absLabel =
    metricKind === "RATIO"
      ? `${sign}${(abs * 100).toFixed(2)} pp`
      : `${sign}${abs.toFixed(2)}`;

  if (variant.baselineState === "ZERO_BASELINE") {
    return `${absLabel} (Zero baseline)`;
  }
  if (variant.percentDelta === null) return absLabel;
  const pctSign = variant.percentDelta > 0 ? "+" : "";
  return `${absLabel} (${pctSign}${variant.percentDelta.toFixed(2)}%)`;
}

export function computeChartBarPercent(
  value: number | null,
  maxPositiveValue: number,
): number {
  if (
    value === null ||
    !Number.isFinite(value) ||
    !Number.isFinite(maxPositiveValue) ||
    maxPositiveValue <= 0 ||
    value <= 0
  ) {
    return 0;
  }
  return Math.min(
    100,
    Math.max(4, Math.round((value / maxPositiveValue) * 100)),
  );
}

export type GrowthHistoryResponse = {
  organizationId: string;
  experimentId: string;
  take: number;
  appliedFilters: {
    action: string | null;
    from: string | null;
    to: string | null;
  };
  availableActions: string[];
  items: SafeGrowthAuditEntry[];
  hasMore: boolean;
  nextCursor: string | null;
};

export function formatGrowthAuditActionLabel(action: string): string {
  switch (action) {
    case "growth.experiment.created":
      return "Experiment created";
    case "growth.experiment.updated":
      return "Experiment updated";
    case "growth.experiment.status_changed":
      return "Status changed";
    case "growth.observation.recorded":
      return "Observation recorded";
    case "growth.recommendation.proposed":
      return "Recommendation proposed";
    case "growth.recommendation.reviewed":
      return "Recommendation reviewed";
    default:
      return action;
  }
}

export function buildGrowthHistoryQueryString(options: {
  action?: string;
  from?: string;
  to?: string;
  take?: number;
  cursor?: string | null;
}): string {
  const params = new URLSearchParams();
  if (options.action) params.set("action", options.action);
  if (options.from) params.set("from", options.from);
  if (options.to) params.set("to", options.to);
  if (options.take) params.set("take", String(options.take));
  if (options.cursor) params.set("cursor", options.cursor);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export function parseGrowthHistoryResponse(
  raw: unknown,
  expected: {
    organizationId: string | null;
    experimentId: string;
    action: string | null;
    from: string | null;
    to: string | null;
  },
): GrowthHistoryResponse {
  if (!raw || typeof raw !== "object") {
    throw new GrowthClientError("Unexpected audit history response format.");
  }
  if (findForbiddenGrowthFields(raw).length > 0) {
    throw new GrowthClientError(
      "Audit history response was blocked because it contained restricted fields.",
    );
  }
  const obj = raw as Record<string, unknown>;
  if (
    expected.organizationId &&
    (typeof obj.organizationId !== "string" ||
      obj.organizationId.toLowerCase() !==
        expected.organizationId.toLowerCase())
  ) {
    throw new GrowthClientError(
      "Audit history response did not match this workspace.",
    );
  }
  if (
    typeof obj.experimentId !== "string" ||
    obj.experimentId.toLowerCase() !== expected.experimentId.toLowerCase()
  ) {
    throw new GrowthClientError(
      "Audit history response did not match this experiment.",
    );
  }
  const af = obj.appliedFilters as Record<string, unknown> | undefined;
  if (
    !af ||
    typeof af !== "object" ||
    (af.action ?? null) !== expected.action ||
    (af.from ?? null) !== expected.from ||
    (af.to ?? null) !== expected.to
  ) {
    throw new GrowthClientError(
      "Audit history response did not match the applied filters.",
    );
  }
  if (!Array.isArray(obj.items)) {
    throw new GrowthClientError(
      "Audit history entries were missing from the response.",
    );
  }
  const seen = new Set<string>();
  const items: SafeGrowthAuditEntry[] = [];
  for (const rawEntry of obj.items) {
    if (!rawEntry || typeof rawEntry !== "object") {
      throw new GrowthClientError("Audit history entry was malformed.");
    }
    const row = rawEntry as Record<string, unknown>;
    if ("actorId" in row || "detail" in row) {
      throw new GrowthClientError(
        "Audit history entry unexpectedly exposed raw actor or detail fields.",
      );
    }
    if (
      typeof row.id !== "string" ||
      !GROWTH_UUID_RE.test(row.id) ||
      typeof row.action !== "string" ||
      !row.action.startsWith("growth.") ||
      typeof row.createdAt !== "string" ||
      !Number.isFinite(Date.parse(row.createdAt)) ||
      typeof row.summary !== "string" ||
      !row.metadata ||
      typeof row.metadata !== "object" ||
      Array.isArray(row.metadata)
    ) {
      throw new GrowthClientError(
        "Audit history entry failed contract validation.",
      );
    }
    const idLower = row.id.toLowerCase();
    if (seen.has(idLower)) continue;
    seen.add(idLower);
    items.push({
      id: idLower,
      action: row.action,
      createdAt: row.createdAt,
      summary: row.summary,
      metadata: row.metadata as SafeGrowthAuditMetadata,
    });
  }
  const hasMore = Boolean(obj.hasMore);
  const nextCursor =
    hasMore && typeof obj.nextCursor === "string" && obj.nextCursor.trim()
      ? obj.nextCursor
      : null;
  if (hasMore && !nextCursor) {
    throw new GrowthClientError("Audit history pagination cursor was missing.");
  }
  return {
    organizationId:
      typeof obj.organizationId === "string"
        ? obj.organizationId.toLowerCase()
        : (expected.organizationId ?? ""),
    experimentId: expected.experimentId.toLowerCase(),
    take: typeof obj.take === "number" ? obj.take : DEFAULT_GROWTH_TAKE,
    appliedFilters: {
      action: expected.action,
      from: expected.from,
      to: expected.to,
    },
    availableActions: Array.isArray(obj.availableActions)
      ? obj.availableActions.filter((a): a is string => typeof a === "string")
      : [...GROWTH_AUDIT_ACTIONS],
    items,
    hasMore: hasMore && Boolean(nextCursor),
    nextCursor,
  };
}

export type GrowthRecommendationEvidenceObservation = {
  id: string;
  variantId: string;
  variantKey: string;
  variantLabel: string;
  variantIsControl: boolean;
  metricKey: string;
  provenance: GrowthObservationProvenance;
  verified: boolean;
  sourceIdentityVerified: boolean;
  numerator: number | null;
  denominator: number | null;
  value: number;
  sampleSize: number;
  windowStart: string;
  windowEnd: string;
  observedAt: string;
  createdAt: string;
  sourceLabel: string;
  sourceRef: string | null;
  isPartial: boolean;
  quality: GrowthObservationQualityView;
  addedAfterDecision: boolean;
};

export type GrowthRecommendationEvidenceResponse = {
  organizationId: string;
  experimentId: string;
  recommendationId: string;
  relationshipType: "EXPERIMENT_AND_OBSERVATION_ID_LINKS";
  snapshotNotice: string;
  externalAnalyticsNotice: string;
  experiment: {
    id: string;
    title: string;
    type: GrowthExperimentType;
    status: GrowthExperimentStatus;
    primaryMetric: string;
    metricKind: GrowthMetricKind;
    windowStart: string;
    windowEnd: string;
    minimumSamplePerVariant: number;
    revision: number;
  };
  recommendation: {
    id: string;
    title: string;
    target: GrowthRecommendationTarget;
    status: GrowthRecommendationStatus;
    revision: number;
    createdAt: string;
    updatedAt: string;
  };
  decision: {
    status: GrowthRecommendationStatus;
    revision: number;
    requiresBrandApproval: boolean;
    brandChangeApproved: boolean;
    decidedAt: string | null;
    decisionNote: string | null;
    overrideValue: string | null;
    appliedToBrandBrain: false;
    appliedToPromptsOrPublishing: false;
    separationNotice: string;
  };
  linkedObservationIds: string[];
  missingObservationIds: string[];
  linkedObservations: GrowthRecommendationEvidenceObservation[];
  observationsAddedAfterProposalCount: number;
  observationsAddedAfterDecisionCount: number | null;
  dataChangedSinceReview: boolean;
  insufficientDataExplanation: string;
  comparison: GrowthComparisonReport;
};

export function parseGrowthRecommendationEvidenceResponse(
  raw: unknown,
  expected: {
    organizationId: string | null;
    experimentId: string;
    recommendationId: string;
  },
): GrowthRecommendationEvidenceResponse {
  if (!raw || typeof raw !== "object") {
    throw new GrowthClientError(
      "Unexpected recommendation evidence response format.",
    );
  }
  if (findForbiddenGrowthFields(raw).length > 0) {
    throw new GrowthClientError(
      "Recommendation evidence response was blocked because it contained restricted fields.",
    );
  }
  const obj = raw as Record<string, unknown>;
  if (
    expected.organizationId &&
    (typeof obj.organizationId !== "string" ||
      obj.organizationId.toLowerCase() !==
        expected.organizationId.toLowerCase())
  ) {
    throw new GrowthClientError(
      "Recommendation evidence response did not match this workspace.",
    );
  }
  if (
    typeof obj.experimentId !== "string" ||
    obj.experimentId.toLowerCase() !== expected.experimentId.toLowerCase()
  ) {
    throw new GrowthClientError(
      "Recommendation evidence response did not match this experiment.",
    );
  }
  if (
    typeof obj.recommendationId !== "string" ||
    obj.recommendationId.toLowerCase() !==
      expected.recommendationId.toLowerCase()
  ) {
    throw new GrowthClientError(
      "Recommendation evidence response did not match this recommendation.",
    );
  }
  if (obj.relationshipType !== "EXPERIMENT_AND_OBSERVATION_ID_LINKS") {
    throw new GrowthClientError(
      "Recommendation evidence relationship descriptor was invalid.",
    );
  }
  const decision = obj.decision as Record<string, unknown> | undefined;
  if (
    !decision ||
    typeof decision !== "object" ||
    decision.appliedToBrandBrain !== false ||
    decision.appliedToPromptsOrPublishing !== false
  ) {
    throw new GrowthClientError(
      "Recommendation governance boundary flags failed validation.",
    );
  }
  if (
    !Array.isArray(obj.linkedObservationIds) ||
    !Array.isArray(obj.missingObservationIds) ||
    !Array.isArray(obj.linkedObservations) ||
    typeof obj.insufficientDataExplanation !== "string" ||
    !obj.comparison ||
    typeof obj.comparison !== "object"
  ) {
    throw new GrowthClientError(
      "Recommendation evidence payload was missing required sections.",
    );
  }
  return obj as unknown as GrowthRecommendationEvidenceResponse;
}

export type GrowthRecommendationLinkedObs = {
  id: string;
  metricKey: string;
  provenance: GrowthObservationProvenance;
  verified: boolean;
  value: number;
  sampleSize: number;
  sourceLabel: string;
  variantLabel: string;
};

export type GrowthRecommendationView = {
  id: string;
  organizationId: string;
  experimentId: string;
  revision: number;
  title: string;
  summary: string;
  target: GrowthRecommendationTarget;
  status: GrowthRecommendationStatus;
  proposedRule: string;
  evidenceSummary: string;
  linkedObservationIds: string[];
  linkedObservations: GrowthRecommendationLinkedObs[];
  requiresBrandApproval: boolean;
  brandChangeApproved: boolean;
  appliedToBrandBrain: false;
  appliedToPromptsOrPublishing: false;
  overrideValue: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type GrowthRecommendationListResponse = {
  items: GrowthRecommendationView[];
  hasMore: boolean;
  nextCursor: string | null;
  separationNotice: string;
};

export type GrowthRecommendationDraft = {
  title: string;
  target: GrowthRecommendationTarget;
  summary: string;
  proposedRule: string;
  evidenceSummary: string;
  linkedObservationIds: string[];
  requiresBrandApproval: boolean;
};

export function createInitialRecommendationDraft(): GrowthRecommendationDraft {
  return {
    title: "",
    target: "HOOK_PLAYBOOK",
    summary: "",
    proposedRule: "",
    evidenceSummary: "",
    linkedObservationIds: [],
    requiresBrandApproval: false,
  };
}

export function validateRecommendationDraft(
  draft: GrowthRecommendationDraft,
): string | null {
  if (!draft.title.trim()) return "Enter a recommendation title.";
  if (!draft.summary.trim()) return "Enter a recommendation summary.";
  if (!draft.proposedRule.trim()) {
    return "Specify the proposed learning rule (stored separately from Brand Brain).";
  }
  if (!draft.evidenceSummary.trim()) {
    return "Summarize how the linked observations support this proposal.";
  }
  if (draft.linkedObservationIds.length === 0) {
    return "Link at least one recorded observation as evidence.";
  }
  if (findForbiddenGrowthFields(draft).length > 0) {
    return "Remove tokens, passwords, or URL credentials from recommendation text.";
  }
  return null;
}

export function formatRecommendationStatusLabel(
  status: GrowthRecommendationStatus,
): string {
  switch (status) {
    case "PROPOSED":
      return "Proposed";
    case "UNDER_REVIEW":
      return "Under review";
    case "ACCEPTED":
      return "Accepted (separate learning)";
    case "REJECTED":
      return "Rejected";
    case "OVERRIDDEN":
      return "Manual override";
    case "SUPERSEDED":
      return "Superseded";
  }
}

export function getRecommendationReviewActions(
  status: GrowthRecommendationStatus,
  canApprove: boolean,
): Array<{
  decision:
    "UNDER_REVIEW" | "ACCEPTED" | "REJECTED" | "OVERRIDDEN" | "SUPERSEDED";
  label: string;
}> {
  if (!canApprove) return [];
  const allowed = ALLOWED_RECOMMENDATION_TRANSITIONS[status] ?? [];
  return allowed.map((decision) => {
    switch (decision) {
      case "UNDER_REVIEW":
        return { decision: "UNDER_REVIEW", label: "Mark under review" };
      case "ACCEPTED":
        return { decision: "ACCEPTED", label: "Accept learning" };
      case "REJECTED":
        return { decision: "REJECTED", label: "Reject" };
      case "OVERRIDDEN":
        return { decision: "OVERRIDDEN", label: "Manual override" };
      case "SUPERSEDED":
        return { decision: "SUPERSEDED", label: "Supersede" };
      default:
        return { decision: "UNDER_REVIEW", label: decision };
    }
  });
}
