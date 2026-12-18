import { z } from "zod";
import {
  ANALYTICS_USAGE_ROLES,
  classifyAiCostStatus,
  formatCsvRow,
  roundUsd,
  type AiCostStatus,
} from "./analytics";

export const AI_COST_BASELINE_ROLES = ANALYTICS_USAGE_ROLES;
export const DEFAULT_USD_TO_INR_BENCHMARK = 85;

export const AI_COST_BASELINE_NOTICE =
  "Tier bands reflect Master Spec Section 53 INR planning targets (10-25 simple, 25-60 normal, 60-120 high-quality, 120-250+ premium; goal 30-40 INR/video). Text AI estimates (AIUsage.estimatedCostUsd), media actual charges (MediaGeneration.actualCostUsd), and quoted media estimates stay strictly separated; unknown (null) provider costs are never coerced to $0.00, and failed/unknown-outcome jobs remain included.";

export const AI_COST_TIERS = [
  "SIMPLE_20_30S",
  "NORMAL_30_60S",
  "HIGH_QUALITY_30_60S",
  "PREMIUM_HEAVY",
  "TEXT_ONLY",
] as const;

export type AiCostTier = (typeof AI_COST_TIERS)[number];

export interface AiCostTierDefinition {
  id: AiCostTier;
  label: string;
  durationSpec: string;
  minInr: number;
  maxInr: number | null;
  targetNote: string;
}

export const AI_COST_TIER_BENCHMARKS: Record<AiCostTier, AiCostTierDefinition> =
  {
    SIMPLE_20_30S: {
      id: "SIMPLE_20_30S",
      label: "Simple (20-30s)",
      durationSpec: "<= 30s rendered / light media",
      minInr: 10,
      maxInr: 25,
      targetNote: "Short or single-asset video with minimal AI generation",
    },
    NORMAL_30_60S: {
      id: "NORMAL_30_60S",
      label: "Normal (30-60s)",
      durationSpec: "30-60s standard production",
      minInr: 25,
      maxInr: 60,
      targetNote:
        "Initial video baseline ~40-60 INR/video; optimize toward 30-40 INR/video",
    },
    HIGH_QUALITY_30_60S: {
      id: "HIGH_QUALITY_30_60S",
      label: "High quality (30-60s)",
      durationSpec: "30-60s multi-asset or inset polish",
      minInr: 60,
      maxInr: 120,
      targetNote: "Multiple generated visuals/voices or enhanced styling",
    },
    PREMIUM_HEAVY: {
      id: "PREMIUM_HEAVY",
      label: "Premium / heavy",
      durationSpec: "> 60s or heavy multi-clip generation",
      minInr: 120,
      maxInr: 250,
      targetNote: "Long-form / heavy AI video generation (~120-250+ INR)",
    },
    TEXT_ONLY: {
      id: "TEXT_ONLY",
      label: "Text / strategy only",
      durationSpec: "No rendered video",
      minInr: 0,
      maxInr: 10,
      targetNote: "Draft/script/research text AI without video render",
    },
  };

export function resolveUsdToInrBenchmark(rawEnv?: string): {
  rate: number;
  source: "CONFIGURED_ENV" | "DEFAULT_BENCHMARK";
  disclosure: string;
} {
  const parsed =
    rawEnv !== undefined && rawEnv.trim() !== "" ? Number(rawEnv) : NaN;
  const isCustom = Number.isFinite(parsed) && parsed > 0 && parsed <= 1000;
  const rate = isCustom
    ? Math.round(parsed * 100) / 100
    : DEFAULT_USD_TO_INR_BENCHMARK;
  return {
    rate,
    source: isCustom ? "CONFIGURED_ENV" : "DEFAULT_BENCHMARK",
    disclosure: `Planning INR conversions multiply provider USD telemetry by 1 USD = ${rate} INR (${isCustom ? "configured AI_COST_INR_PER_USD" : "default planning rate"}). Actual settled invoices and FX rates may differ.`,
  };
}

export function usdToInr(usd: number | null, rate: number): number | null {
  if (usd === null || !Number.isFinite(usd)) return null;
  return Math.round(usd * rate * 100) / 100;
}

const isoDatetimeOptional = z.string().datetime({ offset: true }).optional();

export const aiCostBaselineQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    tier: z.enum(AI_COST_TIERS).optional(),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.startDate &&
      v.endDate &&
      Date.parse(v.startDate) > Date.parse(v.endDate)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "startDate must be earlier than or equal to endDate.",
      });
    }
  });

export const aiCostBaselineExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]).default("csv"),
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    tier: z.enum(AI_COST_TIERS).optional(),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(100).default(100),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.startDate &&
      v.endDate &&
      Date.parse(v.startDate) > Date.parse(v.endDate)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "startDate must be earlier than or equal to endDate.",
      });
    }
  });

export type AiCostBaselineQuery = z.output<typeof aiCostBaselineQuerySchema>;
export type AiCostBaselineExportQuery = z.output<
  typeof aiCostBaselineExportQuerySchema
>;

export interface AiUsageCostRecord {
  id: string;
  jobId: string;
  task: string;
  jobStatus: string;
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
  createdAt: Date;
}

export interface MediaGenCostRecord {
  id: string;
  state: string;
  kind: "image" | "video" | "voice" | "unknown";
  provider?: string | null;
  model?: string | null;
  targetContentId: string | null;
  assetId: string | null;
  quotedCostUsd: number;
  quotedCredits: number;
  actualCostUsd: number | null;
  createdAt: Date;
}

export interface RenderCostRecord {
  id: string;
  contentId: string;
  contentTitle: string;
  platform: string;
  format: string;
  status: string;
  durationSec: number | null;
  totalScenes: number;
  inputAssetIds: string[];
  hasExtraMargins: boolean;
  createdAt: Date;
  completedAt: Date | null;
}

export interface CreditReservationCostRecord {
  id: string;
  credits: number;
  consumed: number;
  state: string;
}

export interface AiCostModelBreakdownItem {
  category: "TEXT_AI_ESTIMATE" | "MEDIA_GENERATION_ACTUAL";
  taskOrKind: string;
  provider: string;
  model: string;
  providerAttribution?: "VERIFIED_TELEMETRY" | "KIND_GROUP_UNATTRIBUTED";
  qualityTier: string;
  attempts: number;
  failedAttempts: number;
  unknownOutcomeCount: number;
  parentJobFailedAttempts: number;
  costStatus: AiCostStatus;
  estimateCoveragePercent: number | null;
  knownUsd: number | null;
  knownInrBenchmark: number | null;
  failedKnownUsd: number | null;
  parentJobFailedKnownUsd: number | null;
  avgLatencyMs: number | null;
}

export interface ProductionUnitCostItem {
  contentId: string;
  contentTitle: string;
  platform: string;
  format: string;
  tier: AiCostTier;
  tierLabel: string;
  succeededRenders: number;
  totalRenders: number;
  videoDurationSec: number | null;
  mediaGenerationCount: number;
  failedOrUnknownMediaCount: number;
  mediaQuotedUsd: number;
  mediaActualStatus: AiCostStatus;
  mediaActualUsd: number | null;
  mediaActualInrBenchmark: number | null;
  failedOrUnknownMediaUsd: number | null;
  tierBandMinInr: number;
  tierBandMaxInr: number | null;
  bandComparison:
    | "WITHIN_OR_BELOW_BAND"
    | "ABOVE_BAND"
    | "UNPRICED_OR_PARTIAL"
    | "NO_MEDIA_CHARGES";
  latestActivityAt: string;
}

export interface AiCostBaselineCoverage {
  complete: boolean;
  usagesComplete: boolean;
  mediaComplete: boolean;
  rendersComplete: boolean;
  reservationsComplete: boolean;
  evaluatedUsages: number;
  totalUsages: number;
  evaluatedMedia: number;
  totalMedia: number;
  evaluatedRenders: number;
  totalRenders: number;
  evaluatedReservations: number;
  totalReservations: number;
  summaryExactAcrossWindow: boolean;
  disclosure: string | null;
}

export interface AiCostBaselineReport {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  analysisBasis: {
    textAi: "ESTIMATED_PROVIDER_TELEMETRY";
    mediaCharges: "BILLED_ACTUAL_AND_QUOTED_SEPARATE";
    tiers: "MASTER_SPEC_53_INR_PLANNING_BENCHMARKS";
    currencyConversion: "CONFIGURED_OR_DEFAULT_PLANNING_RATE";
  };
  methodologyNotice: string;
  fxBenchmark: {
    rate: number;
    source: "CONFIGURED_ENV" | "DEFAULT_BENCHMARK";
    disclosure: string;
  };
  window: {
    startDate: string | null;
    endDate: string | null;
  };
  generatedAt: string;
  coverage: AiCostBaselineCoverage;
  summary: {
    textAi: {
      totalAttempts: number;
      failedAttempts: number;
      unknownOutcomeCount: number;
      parentJobFailedAttempts: number;
      inputTokens: number;
      outputTokens: number;
      tokensUnreportedEvents: number;
      costStatus: AiCostStatus;
      estimateCoveragePercent: number | null;
      estimatedCostUsd: number | null;
      knownEstimatedCostUsd: number | null;
      estimatedCostInrBenchmark: number | null;
      failedAndUnknownEstimatedCostUsd: number | null;
      parentJobFailedEstimatedCostUsd: number | null;
    };
    mediaGeneration: {
      totalJobs: number;
      succeededJobs: number;
      failedAndUnknownJobs: number;
      canceledJobs: number;
      quotedCostUsd: number;
      quotedCostInrBenchmark: number;
      actualCostStatus: AiCostStatus;
      actualCoveragePercent: number | null;
      actualCostUsd: number | null;
      knownActualCostUsd: number | null;
      actualCostInrBenchmark: number | null;
      failedAndUnknownQuotedUsd: number;
      failedAndUnknownActualUsd: number | null;
    };
    credits: {
      totalReservations: number;
      reservedCredits: number;
      settledConsumedCredits: number;
      reviewHeldCount: number;
    };
    videoUnitEconomics: {
      succeededVideoRenders: number;
      attributedSucceededRenders: number;
      unattributedSucceededRenders: number;
      partiallyPricedSucceededRenders: number;
      avgVideoDurationSec: number | null;
      measuredMediaActualPerVideoUsd: number | null;
      measuredMediaActualPerVideoInr: number | null;
      workspaceSpendPerSucceededRenderUsd: number | null;
      workspaceSpendPerSucceededRenderInr: number | null;
      optimizationTargetInr: {
        initialMin: number;
        initialMax: number;
        optimizedMin: number;
        optimizedMax: number;
      };
      optimizationStatus:
        | "MEETS_OPTIMIZED_TARGET"
        | "WITHIN_INITIAL_TARGET"
        | "ABOVE_TARGET_BAND"
        | "INSUFFICIENT_OR_PARTIAL_TELEMETRY";
      optimizationNotice: string;
    };
  };
  tierBenchmarks: Array<
    AiCostTierDefinition & {
      productionItemsCount: number;
      completePricedCount: number;
      avgKnownMediaActualInr: number | null;
    }
  >;
  byModel: AiCostModelBreakdownItem[];
  pagination: {
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
  };
  items: ProductionUnitCostItem[];
}

export function classifyProductionTier(input: {
  maxDurationSec: number | null;
  mediaGenerationCount: number;
  hasVideoRender: boolean;
  hasExtraMargins: boolean;
}): AiCostTier {
  if (!input.hasVideoRender && input.mediaGenerationCount === 0) {
    return "TEXT_ONLY";
  }
  const dur = input.maxDurationSec ?? 0;
  if (dur > 60 || input.mediaGenerationCount >= 4) {
    return "PREMIUM_HEAVY";
  }
  if (
    (dur > 30 && input.mediaGenerationCount >= 2) ||
    input.hasExtraMargins ||
    input.mediaGenerationCount >= 3
  ) {
    return "HIGH_QUALITY_30_60S";
  }
  if (dur > 30 || input.mediaGenerationCount >= 2) {
    return "NORMAL_30_60S";
  }
  return "SIMPLE_20_30S";
}

export function extractMediaKind(
  request: unknown,
): "image" | "video" | "voice" | "unknown" {
  if (request && typeof request === "object" && !Array.isArray(request)) {
    const k = (request as Record<string, unknown>).kind;
    if (k === "image" || k === "video" || k === "voice") return k;
  }
  return "unknown";
}

export function extractMediaProviderAndModel(configuration: unknown): {
  provider: string | null;
  model: string | null;
} {
  if (
    configuration &&
    typeof configuration === "object" &&
    !Array.isArray(configuration)
  ) {
    const cfg = configuration as Record<string, unknown>;
    const provider =
      typeof cfg.provider === "string" && cfg.provider.trim().length > 0
        ? cfg.provider.trim()
        : null;
    const model =
      typeof cfg.model === "string" && cfg.model.trim().length > 0
        ? cfg.model.trim()
        : null;
    return { provider, model };
  }
  return { provider: null, model: null };
}

export function extractTargetContentId(request: unknown): string | null {
  if (request && typeof request === "object" && !Array.isArray(request)) {
    const target = (request as Record<string, unknown>).target;
    if (target && typeof target === "object" && !Array.isArray(target)) {
      const id = (target as Record<string, unknown>).contentId;
      if (typeof id === "string" && id.trim().length > 0) return id;
    }
  }
  return null;
}

export interface TargetedContentStub {
  id: string;
  title: string;
  platform: string;
  format: string;
}

export interface AiCostBaselineFullSummaryOverrides {
  textAi: AiCostBaselineReport["summary"]["textAi"];
  mediaGeneration: AiCostBaselineReport["summary"]["mediaGeneration"];
  credits: AiCostBaselineReport["summary"]["credits"];
  byModel: AiCostModelBreakdownItem[];
  succeededVideoRendersTotal: number;
  avgVideoDurationSecTotal: number | null;
}

export function buildAiCostBaselineReport(input: {
  organizationId: string;
  organizationName: string;
  aiUsages: AiUsageCostRecord[];
  mediaGenerations: MediaGenCostRecord[];
  renders: RenderCostRecord[];
  targetedContents?: TargetedContentStub[];
  creditReservations: CreditReservationCostRecord[];
  query: AiCostBaselineQuery;
  inrPerUsdRaw?: string;
  now?: Date;
  coverage?: AiCostBaselineCoverage;
  fullSummaryOverrides?: AiCostBaselineFullSummaryOverrides;
}): AiCostBaselineReport {
  const fx = resolveUsdToInrBenchmark(input.inrPerUsdRaw);
  const nowIso = (input.now ?? new Date()).toISOString();

  // 1. Text AI summary (keep attempt failures distinct from parent-job-failed retry steps)
  let textInputTokens = 0;
  let textOutputTokens = 0;
  let textTokenReported = 0;
  let textPriced = 0;
  let textEstUsd = 0;
  let textFailedCount = 0;
  let textUnknownOutcome = 0;
  let textParentFailedCount = 0;
  let textFailedPriced = 0;
  let textFailedEstUsd = 0;
  let textParentFailedPriced = 0;
  let textParentFailedEstUsd = 0;

  const modelMap = new Map<
    string,
    {
      category: "TEXT_AI_ESTIMATE" | "MEDIA_GENERATION_ACTUAL";
      taskOrKind: string;
      provider: string;
      model: string;
      providerAttribution: "VERIFIED_TELEMETRY" | "KIND_GROUP_UNATTRIBUTED";
      qualityTier: string;
      attempts: number;
      failedAttempts: number;
      unknownOutcomeCount: number;
      parentJobFailedAttempts: number;
      pricedEvents: number;
      knownUsd: number;
      failedPricedEvents: number;
      failedKnownUsd: number;
      parentJobFailedPricedEvents: number;
      parentJobFailedKnownUsd: number;
      totalLatency: number;
    }
  >();

  for (const row of input.aiUsages) {
    const isAttemptBad = !row.success || row.unknownOutcome;
    const isParentFailedOnly =
      row.success && !row.unknownOutcome && row.jobStatus === "FAILED";
    if (!row.success) textFailedCount += 1;
    if (row.unknownOutcome) textUnknownOutcome += 1;
    if (isParentFailedOnly) textParentFailedCount += 1;
    if (row.inputTokens !== null || row.outputTokens !== null) {
      textTokenReported += 1;
      textInputTokens += row.inputTokens ?? 0;
      textOutputTokens += row.outputTokens ?? 0;
    }
    if (
      row.estimatedCostUsd !== null &&
      Number.isFinite(row.estimatedCostUsd)
    ) {
      textPriced += 1;
      textEstUsd += row.estimatedCostUsd;
      if (isAttemptBad) {
        textFailedPriced += 1;
        textFailedEstUsd += row.estimatedCostUsd;
      } else if (isParentFailedOnly) {
        textParentFailedPriced += 1;
        textParentFailedEstUsd += row.estimatedCostUsd;
      }
    }

    const key = `TEXT\u0000${row.task}\u0000${row.provider}\u0000${row.model}\u0000${row.qualityTier}`;
    const entry = modelMap.get(key) ?? {
      category: "TEXT_AI_ESTIMATE" as const,
      taskOrKind: row.task,
      provider: row.provider,
      model: row.model,
      providerAttribution: "VERIFIED_TELEMETRY" as const,
      qualityTier: row.qualityTier,
      attempts: 0,
      failedAttempts: 0,
      unknownOutcomeCount: 0,
      parentJobFailedAttempts: 0,
      pricedEvents: 0,
      knownUsd: 0,
      failedPricedEvents: 0,
      failedKnownUsd: 0,
      parentJobFailedPricedEvents: 0,
      parentJobFailedKnownUsd: 0,
      totalLatency: 0,
    };
    entry.attempts += 1;
    if (!row.success) entry.failedAttempts += 1;
    if (row.unknownOutcome) entry.unknownOutcomeCount += 1;
    if (isParentFailedOnly) entry.parentJobFailedAttempts += 1;
    if (
      row.estimatedCostUsd !== null &&
      Number.isFinite(row.estimatedCostUsd)
    ) {
      entry.pricedEvents += 1;
      entry.knownUsd += row.estimatedCostUsd;
      if (isAttemptBad) {
        entry.failedPricedEvents += 1;
        entry.failedKnownUsd += row.estimatedCostUsd;
      } else if (isParentFailedOnly) {
        entry.parentJobFailedPricedEvents += 1;
        entry.parentJobFailedKnownUsd += row.estimatedCostUsd;
      }
    }
    entry.totalLatency += row.latencyMs;
    modelMap.set(key, entry);
  }

  const textCostMeta = classifyAiCostStatus(input.aiUsages.length, textPriced);
  const textKnownUsd = textPriced > 0 ? roundUsd(textEstUsd) : null;

  // 2. Media Generation summary (quoted vs actual strictly separate; failed/unknown explicit)
  let mediaSucceeded = 0;
  let mediaFailedOrUnknown = 0;
  let mediaCanceled = 0;
  let mediaQuotedUsd = 0;
  let mediaPricedActual = 0;
  let mediaActualUsd = 0;
  let mediaFailedQuotedUsd = 0;
  let mediaFailedActualPriced = 0;
  let mediaFailedActualUsd = 0;

  // Also index media jobs by contentId and assetId to map to ContentItem productions without duplicates.
  const mediaByAssetId = new Map<string, MediaGenCostRecord[]>();
  const mediaById = new Map<string, MediaGenCostRecord>();
  for (const m of input.mediaGenerations) {
    mediaById.set(m.id, m);
    if (m.assetId) {
      const list = mediaByAssetId.get(m.assetId) ?? [];
      list.push(m);
      mediaByAssetId.set(m.assetId, list);
    }

    const isBad = m.state === "FAILED" || m.state === "UNKNOWN";
    if (m.state === "SUCCEEDED") mediaSucceeded += 1;
    else if (m.state === "CANCELED") mediaCanceled += 1;
    else if (isBad) mediaFailedOrUnknown += 1;

    mediaQuotedUsd += m.quotedCostUsd;
    if (isBad || m.state === "CANCELED") {
      if (isBad) mediaFailedQuotedUsd += m.quotedCostUsd;
    }
    if (m.actualCostUsd !== null && Number.isFinite(m.actualCostUsd)) {
      mediaPricedActual += 1;
      mediaActualUsd += m.actualCostUsd;
      if (isBad) {
        mediaFailedActualPriced += 1;
        mediaFailedActualUsd += m.actualCostUsd;
      }
    }

    const hasVerifiedModel = Boolean(m.provider && m.model);
    const mediaProvider = m.provider ?? "UNATTRIBUTED_KIND_GROUP";
    const mediaModel =
      m.model ?? `kind:${m.kind} (model metadata not recorded)`;
    const attribution: "VERIFIED_TELEMETRY" | "KIND_GROUP_UNATTRIBUTED" =
      hasVerifiedModel ? "VERIFIED_TELEMETRY" : "KIND_GROUP_UNATTRIBUTED";
    const mKey = `MEDIA\u0000${m.kind}\u0000${mediaProvider}\u0000${mediaModel}`;
    const mEntry = modelMap.get(mKey) ?? {
      category: "MEDIA_GENERATION_ACTUAL" as const,
      taskOrKind: `media:${m.kind}`,
      provider: mediaProvider,
      model: mediaModel,
      providerAttribution: attribution,
      qualityTier: "actual",
      attempts: 0,
      failedAttempts: 0,
      unknownOutcomeCount: 0,
      parentJobFailedAttempts: 0,
      pricedEvents: 0,
      knownUsd: 0,
      failedPricedEvents: 0,
      failedKnownUsd: 0,
      parentJobFailedPricedEvents: 0,
      parentJobFailedKnownUsd: 0,
      totalLatency: 0,
    };
    mEntry.attempts += 1;
    if (m.state === "FAILED") mEntry.failedAttempts += 1;
    if (m.state === "UNKNOWN") mEntry.unknownOutcomeCount += 1;
    if (m.actualCostUsd !== null && Number.isFinite(m.actualCostUsd)) {
      mEntry.pricedEvents += 1;
      mEntry.knownUsd += m.actualCostUsd;
      if (isBad) {
        mEntry.failedPricedEvents += 1;
        mEntry.failedKnownUsd += m.actualCostUsd;
      }
    }
    modelMap.set(mKey, mEntry);
  }

  const mediaCostMeta = classifyAiCostStatus(
    input.mediaGenerations.length,
    mediaPricedActual,
  );
  const mediaKnownUsd = mediaPricedActual > 0 ? roundUsd(mediaActualUsd) : null;

  // 3. Credits summary
  let reservedCredits = 0;
  let settledConsumedCredits = 0;
  let reviewHeldCount = 0;
  for (const res of input.creditReservations) {
    reservedCredits += res.credits;
    settledConsumedCredits += res.consumed;
    if (res.state === "REVIEW") reviewHeldCount += 1;
  }

  // 4. Per-content / per-video production breakdown (deduped media jobs per contentId!)
  const contentBuckets = new Map<
    string,
    {
      contentId: string;
      contentTitle: string;
      platform: string;
      format: string;
      succeededRenders: number;
      totalRenders: number;
      maxDurationSec: number | null;
      hasExtraMargins: boolean;
      mediaJobIds: Set<string>;
      latestActivityMs: number;
    }
  >();

  for (const r of input.renders) {
    const existing = contentBuckets.get(r.contentId) ?? {
      contentId: r.contentId,
      contentTitle: r.contentTitle,
      platform: r.platform,
      format: r.format,
      succeededRenders: 0,
      totalRenders: 0,
      maxDurationSec: null,
      hasExtraMargins: false,
      mediaJobIds: new Set<string>(),
      latestActivityMs: 0,
    };
    existing.totalRenders += 1;
    if (r.status === "SUCCEEDED") existing.succeededRenders += 1;
    if (
      r.durationSec !== null &&
      (existing.maxDurationSec === null ||
        r.durationSec > existing.maxDurationSec)
    ) {
      existing.maxDurationSec = r.durationSec;
    }
    if (r.hasExtraMargins) existing.hasExtraMargins = true;
    for (const assetId of r.inputAssetIds) {
      for (const m of mediaByAssetId.get(assetId) ?? []) {
        existing.mediaJobIds.add(m.id);
      }
    }
    const ts = (r.completedAt ?? r.createdAt).getTime();
    if (ts > existing.latestActivityMs) existing.latestActivityMs = ts;
    contentBuckets.set(r.contentId, existing);
  }

  const contentMetaMap = new Map(
    (input.targetedContents ?? []).map((c) => [c.id, c]),
  );

  for (const m of input.mediaGenerations) {
    if (!m.targetContentId) continue;
    let bucket = contentBuckets.get(m.targetContentId);
    if (!bucket) {
      const stub = contentMetaMap.get(m.targetContentId);
      if (!stub) continue;
      bucket = {
        contentId: stub.id,
        contentTitle: stub.title,
        platform: stub.platform,
        format: stub.format,
        succeededRenders: 0,
        totalRenders: 0,
        maxDurationSec: null,
        hasExtraMargins: false,
        mediaJobIds: new Set<string>(),
        latestActivityMs: m.createdAt.getTime(),
      };
      contentBuckets.set(m.targetContentId, bucket);
    }
    bucket.mediaJobIds.add(m.id);
    const ts = m.createdAt.getTime();
    if (ts > bucket.latestActivityMs) bucket.latestActivityMs = ts;
  }

  const allProductionItems: ProductionUnitCostItem[] = [];
  const tierStats = new Map<
    AiCostTier,
    { count: number; completePricedCount: number; completeInrSum: number }
  >();
  for (const t of AI_COST_TIERS) {
    tierStats.set(t, { count: 0, completePricedCount: 0, completeInrSum: 0 });
  }

  for (const b of contentBuckets.values()) {
    const mediaList = [...b.mediaJobIds]
      .map((id) => mediaById.get(id)!)
      .filter(Boolean);
    const tier = classifyProductionTier({
      maxDurationSec: b.maxDurationSec,
      mediaGenerationCount: mediaList.length,
      hasVideoRender: b.succeededRenders > 0 || b.totalRenders > 0,
      hasExtraMargins: b.hasExtraMargins,
    });
    const tierDef = AI_COST_TIER_BENCHMARKS[tier];

    let quotedSum = 0;
    let actualPriced = 0;
    let actualSum = 0;
    let failedCount = 0;
    let failedActualPriced = 0;
    let failedActualSum = 0;

    for (const m of mediaList) {
      quotedSum += m.quotedCostUsd;
      const isBad = m.state === "FAILED" || m.state === "UNKNOWN";
      if (isBad) failedCount += 1;
      if (m.actualCostUsd !== null && Number.isFinite(m.actualCostUsd)) {
        actualPriced += 1;
        actualSum += m.actualCostUsd;
        if (isBad) {
          failedActualPriced += 1;
          failedActualSum += m.actualCostUsd;
        }
      }
    }

    const mediaMeta = classifyAiCostStatus(mediaList.length, actualPriced);
    const mediaActualUsd =
      mediaMeta.costStatus === "COMPLETE"
        ? roundUsd(actualSum)
        : mediaMeta.costStatus === "PARTIAL"
          ? roundUsd(actualSum)
          : null;
    const mediaActualInr =
      mediaMeta.costStatus === "COMPLETE"
        ? usdToInr(mediaActualUsd, fx.rate)
        : null;

    let bandComparison: ProductionUnitCostItem["bandComparison"];
    if (mediaMeta.costStatus === "NONE") {
      bandComparison = "NO_MEDIA_CHARGES";
    } else if (mediaMeta.costStatus !== "COMPLETE" || mediaActualInr === null) {
      bandComparison = "UNPRICED_OR_PARTIAL";
    } else if (tierDef.maxInr !== null && mediaActualInr > tierDef.maxInr) {
      bandComparison = "ABOVE_BAND";
    } else {
      bandComparison = "WITHIN_OR_BELOW_BAND";
    }

    const tStat = tierStats.get(tier)!;
    tStat.count += 1;
    if (mediaMeta.costStatus === "COMPLETE" && mediaActualInr !== null) {
      tStat.completePricedCount += 1;
      tStat.completeInrSum += mediaActualInr;
    }

    allProductionItems.push({
      contentId: b.contentId,
      contentTitle: b.contentTitle,
      platform: b.platform,
      format: b.format,
      tier,
      tierLabel: tierDef.label,
      succeededRenders: b.succeededRenders,
      totalRenders: b.totalRenders,
      videoDurationSec: b.maxDurationSec,
      mediaGenerationCount: mediaList.length,
      failedOrUnknownMediaCount: failedCount,
      mediaQuotedUsd: roundUsd(quotedSum),
      mediaActualStatus: mediaMeta.costStatus,
      mediaActualUsd,
      mediaActualInrBenchmark: usdToInr(mediaActualUsd, fx.rate),
      failedOrUnknownMediaUsd:
        failedActualPriced > 0 ? roundUsd(failedActualSum) : null,
      tierBandMinInr: tierDef.minInr,
      tierBandMaxInr: tierDef.maxInr,
      bandComparison,
      latestActivityAt: new Date(
        b.latestActivityMs || Date.now(),
      ).toISOString(),
    });
  }

  allProductionItems.sort(
    (a, b) =>
      b.latestActivityAt.localeCompare(a.latestActivityAt) ||
      a.contentId.localeCompare(b.contentId),
  );

  const filteredItems = input.query.tier
    ? allProductionItems.filter((item) => item.tier === input.query.tier)
    : allProductionItems;
  const pageItems = filteredItems.slice(
    input.query.skip,
    input.query.skip + input.query.take,
  );

  // 5. Video unit economics summary
  const coverage: AiCostBaselineCoverage = input.coverage ?? {
    complete: true,
    usagesComplete: true,
    mediaComplete: true,
    rendersComplete: true,
    reservationsComplete: true,
    evaluatedUsages: input.aiUsages.length,
    totalUsages: input.aiUsages.length,
    evaluatedMedia: input.mediaGenerations.length,
    totalMedia: input.mediaGenerations.length,
    evaluatedRenders: input.renders.length,
    totalRenders: input.renders.length,
    evaluatedReservations: input.creditReservations.length,
    totalReservations: input.creditReservations.length,
    summaryExactAcrossWindow: true,
    disclosure: null,
  };

  const finalTextSummary = input.fullSummaryOverrides?.textAi ?? {
    totalAttempts: input.aiUsages.length,
    failedAttempts: textFailedCount,
    unknownOutcomeCount: textUnknownOutcome,
    parentJobFailedAttempts: textParentFailedCount,
    inputTokens: textInputTokens,
    outputTokens: textOutputTokens,
    tokensUnreportedEvents: Math.max(
      0,
      input.aiUsages.length - textTokenReported,
    ),
    costStatus: textCostMeta.costStatus,
    estimateCoveragePercent: textCostMeta.estimateCoveragePercent,
    estimatedCostUsd:
      textCostMeta.costStatus === "UNKNOWN"
        ? null
        : textCostMeta.costStatus === "NONE"
          ? 0
          : roundUsd(textEstUsd),
    knownEstimatedCostUsd: textKnownUsd,
    estimatedCostInrBenchmark:
      textCostMeta.costStatus === "UNKNOWN"
        ? null
        : usdToInr(
            textCostMeta.costStatus === "NONE" ? 0 : roundUsd(textEstUsd),
            fx.rate,
          ),
    failedAndUnknownEstimatedCostUsd:
      textFailedPriced > 0 ? roundUsd(textFailedEstUsd) : null,
    parentJobFailedEstimatedCostUsd:
      textParentFailedPriced > 0 ? roundUsd(textParentFailedEstUsd) : null,
  };

  const finalMediaSummary = input.fullSummaryOverrides?.mediaGeneration ?? {
    totalJobs: input.mediaGenerations.length,
    succeededJobs: mediaSucceeded,
    failedAndUnknownJobs: mediaFailedOrUnknown,
    canceledJobs: mediaCanceled,
    quotedCostUsd: roundUsd(mediaQuotedUsd),
    quotedCostInrBenchmark: usdToInr(roundUsd(mediaQuotedUsd), fx.rate) ?? 0,
    actualCostStatus: mediaCostMeta.costStatus,
    actualCoveragePercent: mediaCostMeta.estimateCoveragePercent,
    actualCostUsd:
      mediaCostMeta.costStatus === "UNKNOWN"
        ? null
        : mediaCostMeta.costStatus === "NONE"
          ? 0
          : roundUsd(mediaActualUsd),
    knownActualCostUsd: mediaKnownUsd,
    actualCostInrBenchmark:
      mediaCostMeta.costStatus === "UNKNOWN"
        ? null
        : usdToInr(
            mediaCostMeta.costStatus === "NONE" ? 0 : roundUsd(mediaActualUsd),
            fx.rate,
          ),
    failedAndUnknownQuotedUsd: roundUsd(mediaFailedQuotedUsd),
    failedAndUnknownActualUsd:
      mediaFailedActualPriced > 0 ? roundUsd(mediaFailedActualUsd) : null,
  };

  const finalCreditsSummary = input.fullSummaryOverrides?.credits ?? {
    totalReservations: input.creditReservations.length,
    reservedCredits,
    settledConsumedCredits,
    reviewHeldCount,
  };

  const succeededRenders = input.renders.filter(
    (r) => r.status === "SUCCEEDED",
  );
  const succeededRenderTotalCount =
    input.fullSummaryOverrides?.succeededVideoRendersTotal ??
    succeededRenders.length;
  const durations = succeededRenders
    .map((r) => r.durationSec)
    .filter((d): d is number => d !== null && Number.isFinite(d) && d > 0);
  const avgDurationSec =
    input.fullSummaryOverrides !== undefined
      ? input.fullSummaryOverrides.avgVideoDurationSecTotal
      : durations.length > 0
        ? Math.round(
            (durations.reduce((s, d) => s + d, 0) / durations.length) * 10,
          ) / 10
        : null;

  let attributedSucceededRenders = 0;
  let unattributedSucceededRenders = 0;
  let partiallyPricedSucceededRenders = 0;
  for (const item of allProductionItems) {
    if (item.succeededRenders <= 0) continue;
    if (item.mediaActualStatus === "NONE") {
      unattributedSucceededRenders += item.succeededRenders;
    } else if (item.mediaActualStatus === "COMPLETE") {
      attributedSucceededRenders += item.succeededRenders;
    } else {
      partiallyPricedSucceededRenders += item.succeededRenders;
    }
  }

  const completeMediaSpendUsd =
    finalMediaSummary.actualCostStatus === "COMPLETE" &&
    finalMediaSummary.actualCostUsd !== null
      ? finalMediaSummary.actualCostUsd
      : null;

  const workspaceSpendPerSucceededRenderUsd =
    succeededRenderTotalCount > 0 && completeMediaSpendUsd !== null
      ? roundUsd(completeMediaSpendUsd / succeededRenderTotalCount)
      : null;
  const workspaceSpendPerSucceededRenderInr = usdToInr(
    workspaceSpendPerSucceededRenderUsd,
    fx.rate,
  );

  let measuredMediaPerVideoUsd: number | null = null;
  let measuredMediaPerVideoInr: number | null = null;
  let optimizationStatus: AiCostBaselineReport["summary"]["videoUnitEconomics"]["optimizationStatus"] =
    "INSUFFICIENT_OR_PARTIAL_TELEMETRY";
  let optimizationNotice =
    "Complete per-video actual cost requires at least one succeeded video render with COMPLETE attributed media cost coverage.";

  if (!coverage.mediaComplete || !coverage.rendersComplete) {
    optimizationNotice = `Per-video target evaluation is withheld (${coverage.evaluatedMedia}/${coverage.totalMedia} media, ${coverage.evaluatedRenders}/${coverage.totalRenders} renders evaluated) because scan limits truncated production attribution; summary totals use full-window SQL aggregates.`;
  } else if (
    succeededRenderTotalCount > 0 &&
    finalMediaSummary.actualCostStatus === "NONE"
  ) {
    optimizationNotice =
      "Succeeded render(s) used uploaded, reused, or outside-window assets without in-window MediaGeneration charges (actualCostStatus=NONE); optimization target status is withheld rather than scoring $0.00/video.";
  } else if (
    succeededRenderTotalCount > 0 &&
    unattributedSucceededRenders > 0 &&
    completeMediaSpendUsd !== null
  ) {
    optimizationNotice = `${unattributedSucceededRenders} of ${succeededRenderTotalCount} succeeded render(s) lack attributed in-window MediaGeneration charges (reused/uploaded assets). Workspace spend/render ratio is ${workspaceSpendPerSucceededRenderInr} INR, but optimization target evaluation is withheld so reused assets do not mask true generation cost.`;
  } else if (
    succeededRenderTotalCount > 0 &&
    finalMediaSummary.actualCostStatus === "COMPLETE" &&
    completeMediaSpendUsd !== null &&
    partiallyPricedSucceededRenders === 0 &&
    unattributedSucceededRenders === 0
  ) {
    measuredMediaPerVideoUsd = roundUsd(
      completeMediaSpendUsd / succeededRenderTotalCount,
    );
    measuredMediaPerVideoInr = usdToInr(measuredMediaPerVideoUsd, fx.rate);
    if (measuredMediaPerVideoInr !== null) {
      if (measuredMediaPerVideoInr <= 40) {
        optimizationStatus = "MEETS_OPTIMIZED_TARGET";
        optimizationNotice = `Average measured media cost per succeeded render (${measuredMediaPerVideoInr} INR benchmark) is within or below the 30-40 INR optimized target (excluding text AI estimates shown separately).`;
      } else if (measuredMediaPerVideoInr <= 60) {
        optimizationStatus = "WITHIN_INITIAL_TARGET";
        optimizationNotice = `Average measured media cost per succeeded render (${measuredMediaPerVideoInr} INR benchmark) meets the 40-60 INR initial baseline.`;
      } else {
        optimizationStatus = "ABOVE_TARGET_BAND";
        optimizationNotice = `Average measured media cost per succeeded render (${measuredMediaPerVideoInr} INR benchmark) exceeds the 60 INR normal baseline; review model quality tiers or asset reuse.`;
      }
    }
  } else if (
    finalMediaSummary.actualCostStatus === "PARTIAL" ||
    finalMediaSummary.actualCostStatus === "UNKNOWN"
  ) {
    optimizationNotice = `Actual per-video media cost is withheld (${finalMediaSummary.actualCostStatus}) because some media generation job(s) have unknown actual USD charges.`;
  }

  const byModel: AiCostModelBreakdownItem[] =
    input.fullSummaryOverrides?.byModel ??
    [...modelMap.values()]
      .map((m) => {
        const meta = classifyAiCostStatus(m.attempts, m.pricedEvents);
        const knownUsd = m.pricedEvents > 0 ? roundUsd(m.knownUsd) : null;
        return {
          category: m.category,
          taskOrKind: m.taskOrKind,
          provider: m.provider,
          model: m.model,
          providerAttribution: m.providerAttribution,
          qualityTier: m.qualityTier,
          attempts: m.attempts,
          failedAttempts: m.failedAttempts,
          unknownOutcomeCount: m.unknownOutcomeCount,
          parentJobFailedAttempts: m.parentJobFailedAttempts,
          costStatus: meta.costStatus,
          estimateCoveragePercent: meta.estimateCoveragePercent,
          knownUsd,
          knownInrBenchmark: usdToInr(knownUsd, fx.rate),
          failedKnownUsd:
            m.failedPricedEvents > 0 ? roundUsd(m.failedKnownUsd) : null,
          parentJobFailedKnownUsd:
            m.parentJobFailedPricedEvents > 0
              ? roundUsd(m.parentJobFailedKnownUsd)
              : null,
          avgLatencyMs:
            m.category === "TEXT_AI_ESTIMATE" && m.attempts > 0
              ? Math.round(m.totalLatency / m.attempts)
              : null,
        };
      })
      .sort(
        (a, b) => b.attempts - a.attempts || a.model.localeCompare(b.model),
      );

  return {
    readOnly: true,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    analysisBasis: {
      textAi: "ESTIMATED_PROVIDER_TELEMETRY",
      mediaCharges: "BILLED_ACTUAL_AND_QUOTED_SEPARATE",
      tiers: "MASTER_SPEC_53_INR_PLANNING_BENCHMARKS",
      currencyConversion: "CONFIGURED_OR_DEFAULT_PLANNING_RATE",
    },
    methodologyNotice: coverage.disclosure
      ? `${AI_COST_BASELINE_NOTICE} ${coverage.disclosure}`
      : AI_COST_BASELINE_NOTICE,
    fxBenchmark: fx,
    window: {
      startDate: input.query.startDate ?? null,
      endDate: input.query.endDate ?? null,
    },
    generatedAt: nowIso,
    coverage,
    summary: {
      textAi: finalTextSummary,
      mediaGeneration: finalMediaSummary,
      credits: finalCreditsSummary,
      videoUnitEconomics: {
        succeededVideoRenders: succeededRenderTotalCount,
        attributedSucceededRenders,
        unattributedSucceededRenders,
        partiallyPricedSucceededRenders,
        avgVideoDurationSec: avgDurationSec,
        measuredMediaActualPerVideoUsd: measuredMediaPerVideoUsd,
        measuredMediaActualPerVideoInr: measuredMediaPerVideoInr,
        workspaceSpendPerSucceededRenderUsd,
        workspaceSpendPerSucceededRenderInr,
        optimizationTargetInr: {
          initialMin: 40,
          initialMax: 60,
          optimizedMin: 30,
          optimizedMax: 40,
        },
        optimizationStatus,
        optimizationNotice,
      },
    },
    tierBenchmarks: AI_COST_TIERS.map((tier) => {
      const def = AI_COST_TIER_BENCHMARKS[tier];
      const st = tierStats.get(tier)!;
      return {
        ...def,
        productionItemsCount: st.count,
        completePricedCount: st.completePricedCount,
        avgKnownMediaActualInr:
          st.completePricedCount > 0
            ? Math.round((st.completeInrSum / st.completePricedCount) * 100) /
              100
            : null,
      };
    }),
    byModel,
    pagination: {
      totalCount: filteredItems.length,
      skip: input.query.skip,
      take: input.query.take,
      hasMore: input.query.skip + pageItems.length < filteredItems.length,
      truncated:
        !coverage.complete ||
        filteredItems.length > pageItems.length ||
        input.query.skip + pageItems.length < filteredItems.length,
    },
    items: pageItems,
  };
}

const FORBIDDEN_AI_COST_KEYS = new Set([
  "prompt",
  "input",
  "output",
  "runtoken",
  "providerrequestid",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "routingmetadata",
  "error",
  "passwordhash",
  "objectkey",
  "brandcontext",
]);

export function findForbiddenAiCostFields(
  value: unknown,
  path = "$",
): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, idx) =>
      findForbiddenAiCostFields(entry, `${path}[${idx}]`),
    );
  }
  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = `${path}.${key}`;
    if (FORBIDDEN_AI_COST_KEYS.has(key.toLowerCase())) hits.push(next);
    if (child && typeof child === "object") {
      hits.push(...findForbiddenAiCostFields(child, next));
    }
  }
  return hits;
}

export const AI_COST_CSV_HEADERS = [
  "record_type",
  "id",
  "title_or_model",
  "tier_or_category",
  "attempts_or_renders",
  "failed_or_unknown",
  "cost_status",
  "estimated_or_quoted_usd",
  "actual_usd",
  "inr_benchmark",
  "notes",
] as const;

export function serializeAiCostBaselineCsv(
  report: AiCostBaselineReport,
): string {
  const forbidden = findForbiddenAiCostFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing AI cost baseline CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const rows: string[] = [formatCsvRow([...AI_COST_CSV_HEADERS])];
  rows.push(
    formatCsvRow([
      "metadata",
      report.organizationId,
      report.organizationName,
      `1 USD = ${report.fxBenchmark.rate} INR`,
      report.summary.videoUnitEconomics.succeededVideoRenders,
      report.summary.textAi.failedAttempts +
        report.summary.mediaGeneration.failedAndUnknownJobs,
      `text=${report.summary.textAi.costStatus}; media=${report.summary.mediaGeneration.actualCostStatus}`,
      report.summary.textAi.estimatedCostUsd ?? "Unknown",
      report.summary.mediaGeneration.actualCostUsd ?? "Unknown",
      report.summary.videoUnitEconomics.measuredMediaActualPerVideoInr ??
        "Unknown",
      `showing=${report.items.length}/${report.pagination.totalCount} (truncated=${report.pagination.truncated}; coverage_complete=${report.coverage.complete}; usages=${report.coverage.evaluatedUsages}/${report.coverage.totalUsages}; media=${report.coverage.evaluatedMedia}/${report.coverage.totalMedia}; renders=${report.coverage.evaluatedRenders}/${report.coverage.totalRenders}); ${report.methodologyNotice}`,
    ]),
  );

  for (const modelRow of report.byModel) {
    rows.push(
      formatCsvRow([
        "model_route",
        modelRow.provider,
        `${modelRow.model} (${modelRow.qualityTier})`,
        `${modelRow.category}:${modelRow.taskOrKind}`,
        modelRow.attempts,
        modelRow.failedAttempts + modelRow.unknownOutcomeCount,
        modelRow.costStatus,
        modelRow.category === "TEXT_AI_ESTIMATE"
          ? (modelRow.knownUsd ?? "Unknown")
          : "",
        modelRow.category === "MEDIA_GENERATION_ACTUAL"
          ? (modelRow.knownUsd ?? "Unknown")
          : "",
        modelRow.knownInrBenchmark ?? "Unknown",
        `coverage=${modelRow.estimateCoveragePercent ?? "N/A"}%; failed_known_usd=${modelRow.failedKnownUsd ?? "None/Unknown"}; parent_job_failed_attempts=${modelRow.parentJobFailedAttempts}; parent_job_failed_usd=${modelRow.parentJobFailedKnownUsd ?? "None/Unknown"}`,
      ]),
    );
  }

  for (const item of report.items) {
    rows.push(
      formatCsvRow([
        "production_item",
        item.contentId,
        item.contentTitle,
        item.tierLabel,
        `${item.succeededRenders}/${item.totalRenders} renders`,
        item.failedOrUnknownMediaCount,
        item.mediaActualStatus,
        item.mediaQuotedUsd,
        item.mediaActualUsd ?? "Unknown",
        item.mediaActualInrBenchmark ?? "Unknown",
        `band=${item.tierBandMinInr}-${item.tierBandMaxInr ?? "250+"} INR; status=${item.bandComparison}`,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
