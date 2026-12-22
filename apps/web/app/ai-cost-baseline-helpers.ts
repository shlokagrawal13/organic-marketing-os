import {
  AI_COST_BASELINE_ROLES,
  AI_COST_CSV_HEADERS,
  AI_COST_TIERS,
  AI_COST_TIER_BENCHMARKS,
  type AiCostBaselineReport,
  type AiCostTier,
} from "../../../packages/core/ai-cost-baseline";
import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";

export type AiCostAccessLossStatus = 401 | 403 | 404;

export const AI_COST_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Could not load AI cost baseline.",
  "Could not export AI cost baseline.",
  "AI cost baseline CSV export failed.",
  "AI cost baseline JSON export failed.",
  "Invalid AI cost baseline overview response.",
  "Invalid AI cost baseline JSON export response.",
  "Invalid AI cost baseline CSV export response.",
  "Export response format did not match CSV.",
  "Export response format did not match JSON.",
  "Export request could not be completed. Please try again.",
]);

const RAW_SECRET_OR_STACK_PATTERN =
  /\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{6,}|\bAIza[A-Za-z0-9_-]{10,}|\bya29\.[A-Za-z0-9_-]{10,}|\bX-Amz-(?:Signature|Credential|Security-Token)=|\breq_[A-Za-z0-9]{6,}|\b(?:access_token|refresh_token|client_secret|oauth_token|api_key)\s*[=:]|https?:\/\/\S+[?&](?:token|sig|signature|key|code|state|access_token|refresh_token)=|\n\s+at\s+\S+\s*\(/i;

const FORBIDDEN_AI_COST_PRIVATE_KEYS = new Set([
  "prompt",
  "input",
  "output",
  "runtoken",
  "providerrequestid",
  "providerjobid",
  "accesstoken",
  "refreshtoken",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "routingmetadata",
  "error",
  "password",
  "passwordhash",
  "secret",
  "token",
  "apikey",
  "clientsecret",
  "oauthstate",
  "authorizationcode",
  "objectkey",
  "brandcontext",
  "signedurl",
  "presignedurl",
  "downloadurl",
  "createdby",
  "reviewedby",
  "actorid",
  "email",
  "cookie",
  "authorization",
]);

const COST_STATUSES = new Set(["NONE", "COMPLETE", "PARTIAL", "UNKNOWN"]);
const OPTIMIZATION_STATUSES = new Set([
  "MEETS_OPTIMIZED_TARGET",
  "WITHIN_INITIAL_TARGET",
  "ABOVE_TARGET_BAND",
  "INSUFFICIENT_OR_PARTIAL_TELEMETRY",
]);
const BAND_COMPARISONS = new Set([
  "WITHIN_OR_BELOW_BAND",
  "ABOVE_BAND",
  "UNPRICED_OR_PARTIAL",
  "NO_MEDIA_CHARGES",
]);
const CSV_RECORD_TYPES = new Set([
  "metadata",
  "model_route",
  "production_item",
]);

const VALID_TIERS = new Set<string>(AI_COST_TIERS);
const ALLOWED_ROLES = new Set<string>(AI_COST_BASELINE_ROLES);
const MAX_INSPECTION_DEPTH = 8;
const FLOAT_EPSILON = 1e-4;

export function canReadAiCostBaseline(role: string | undefined): boolean {
  return typeof role === "string" && ALLOWED_ROLES.has(role);
}

export function formatCoverageDisclosure(disclosure: string): string {
  return disclosure.replace(/^Partial attribution notice:\s*/i, "").trim();
}

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([^/?#]+)$/);
  return match ? match[1]! : null;
}

export function isAiCostAccessLossStatus(
  status: unknown,
): status is AiCostAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function isAiCostAccessLossError(
  status: unknown,
  _message?: unknown,
): status is AiCostAccessLossStatus {
  return isAiCostAccessLossStatus(status);
}

export function getAiCostAccessLossMessage(
  status: AiCostAccessLossStatus,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 404) {
    return "This workspace is no longer available.";
  }
  return "AI cost baseline telemetry is restricted to workspace OWNER, ADMIN, and ANALYST roles.";
}

export function sanitizeAiCostError(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240) return fallback;
  if (
    /[<>]/.test(trimmed) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)
  ) {
    return fallback;
  }
  if (RAW_SECRET_OR_STACK_PATTERN.test(trimmed)) return fallback;
  return sanitizeUserFacingError(trimmed, fallback, AI_COST_SAFE_ERRORS);
}

export function isExactMediaType(
  contentType: string | null,
  expected: "text/csv" | "application/json",
): boolean {
  if (!contentType) return false;
  if (/[\u0000-\u001f\u007f]/.test(contentType)) return false;
  const parts = contentType.split(";");
  const mediaType = parts[0]!.trim().toLowerCase();
  if (mediaType !== expected) return false;
  for (let i = 1; i < parts.length; i += 1) {
    const param = parts[i]!.trim();
    if (!param) continue;
    if (!/^[a-z0-9!#$&^_.+-]+\s*=\s*(?:"[^"]*"|[^\s;,]+)$/i.test(param)) {
      return false;
    }
  }
  return true;
}

export function hasForbiddenAiCostPrivateField(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): boolean {
  if (!value || typeof value !== "object") return false;
  if (depth > MAX_INSPECTION_DEPTH) return true;
  if (seen.has(value)) return true;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) =>
      hasForbiddenAiCostPrivateField(entry, depth + 1, seen),
    );
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_AI_COST_PRIVATE_KEYS.has(key.toLowerCase())) return true;
    if (hasForbiddenAiCostPrivateField(child, depth + 1, seen)) return true;
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNullableNonNegativeFinite(value: unknown): value is number | null {
  return value === null || isNonNegativeFinite(value);
}

function isValidIsoDatetime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isNullableIsoDatetime(value: unknown): value is string | null {
  return value === null || isValidIsoDatetime(value);
}

function validateSummaryCostFields(params: {
  totalEvents: number;
  costStatus: unknown;
  coveragePercent: unknown;
  primaryUsd: unknown;
  knownUsd: unknown;
  inrBenchmark: unknown;
}): boolean {
  if (
    typeof params.costStatus !== "string" ||
    !COST_STATUSES.has(params.costStatus)
  ) {
    return false;
  }
  if (!isNullableNonNegativeFinite(params.coveragePercent)) return false;
  if (params.coveragePercent !== null && params.coveragePercent > 100) {
    return false;
  }
  if (
    !isNullableNonNegativeFinite(params.primaryUsd) ||
    !isNullableNonNegativeFinite(params.knownUsd) ||
    !isNullableNonNegativeFinite(params.inrBenchmark)
  ) {
    return false;
  }
  if (params.costStatus === "NONE") {
    return (
      params.totalEvents === 0 &&
      params.coveragePercent === null &&
      params.primaryUsd === 0 &&
      params.knownUsd === null &&
      params.inrBenchmark === 0
    );
  }
  if (params.costStatus === "UNKNOWN") {
    return (
      params.totalEvents > 0 &&
      params.coveragePercent === 0 &&
      params.primaryUsd === null &&
      params.knownUsd === null &&
      params.inrBenchmark === null
    );
  }
  if (params.costStatus === "COMPLETE") {
    return (
      params.totalEvents > 0 &&
      params.coveragePercent === 100 &&
      params.primaryUsd !== null &&
      params.knownUsd !== null &&
      params.inrBenchmark !== null
    );
  }
  // PARTIAL
  return (
    params.totalEvents > 0 &&
    params.coveragePercent !== null &&
    params.primaryUsd !== null &&
    params.knownUsd !== null &&
    params.inrBenchmark !== null
  );
}

export interface ExpectedAiCostReportSpec {
  organizationId: string | null;
  windowPreset: "all" | "30d";
  startDate?: string;
  endDate?: string;
  tier?: AiCostTier | "";
  skip: number;
  take: number;
  mode: "overview" | "export";
}

export function parseAndValidateAiCostReport(
  raw: unknown,
  expected: ExpectedAiCostReportSpec,
): AiCostBaselineReport {
  const errMsg =
    expected.mode === "export"
      ? "Invalid AI cost baseline JSON export response."
      : "Invalid AI cost baseline overview response.";

  if (!isRecord(raw) || hasForbiddenAiCostPrivateField(raw)) {
    throw new Error(errMsg);
  }
  if (
    raw.readOnly !== true ||
    !expected.organizationId ||
    raw.organizationId !== expected.organizationId ||
    typeof raw.organizationName !== "string" ||
    typeof raw.methodologyNotice !== "string" ||
    !isValidIsoDatetime(raw.generatedAt)
  ) {
    throw new Error(errMsg);
  }

  // Analysis basis
  const basis = raw.analysisBasis;
  if (
    !isRecord(basis) ||
    basis.textAi !== "ESTIMATED_PROVIDER_TELEMETRY" ||
    basis.mediaCharges !== "BILLED_ACTUAL_AND_QUOTED_SEPARATE" ||
    basis.tiers !== "MASTER_SPEC_53_INR_PLANNING_BENCHMARKS" ||
    basis.currencyConversion !== "CONFIGURED_OR_DEFAULT_PLANNING_RATE"
  ) {
    throw new Error(errMsg);
  }

  // FX benchmark
  const fx = raw.fxBenchmark;
  if (
    !isRecord(fx) ||
    typeof fx.rate !== "number" ||
    !Number.isFinite(fx.rate) ||
    fx.rate <= 0 ||
    (fx.source !== "CONFIGURED_ENV" && fx.source !== "DEFAULT_BENCHMARK") ||
    typeof fx.disclosure !== "string"
  ) {
    throw new Error(errMsg);
  }

  // Window check against requested bounds (instant comparison handles offset formatting)
  const win = raw.window;
  if (
    !isRecord(win) ||
    !isNullableIsoDatetime(win.startDate) ||
    !isNullableIsoDatetime(win.endDate)
  ) {
    throw new Error(errMsg);
  }
  if (expected.windowPreset === "all") {
    if (win.startDate !== null || win.endDate !== null) {
      throw new Error(errMsg);
    }
  } else {
    if (
      !expected.startDate ||
      !expected.endDate ||
      win.startDate === null ||
      win.endDate === null ||
      Date.parse(win.startDate) !== Date.parse(expected.startDate) ||
      Date.parse(win.endDate) !== Date.parse(expected.endDate)
    ) {
      throw new Error(errMsg);
    }
  }
  if (
    win.startDate !== null &&
    win.endDate !== null &&
    Date.parse(win.startDate) > Date.parse(win.endDate)
  ) {
    throw new Error(errMsg);
  }

  // Coverage
  const cov = raw.coverage;
  if (
    !isRecord(cov) ||
    typeof cov.complete !== "boolean" ||
    typeof cov.usagesComplete !== "boolean" ||
    typeof cov.mediaComplete !== "boolean" ||
    typeof cov.rendersComplete !== "boolean" ||
    typeof cov.reservationsComplete !== "boolean" ||
    typeof cov.summaryExactAcrossWindow !== "boolean" ||
    (cov.disclosure !== null && typeof cov.disclosure !== "string") ||
    !isNonNegativeInt(cov.evaluatedUsages) ||
    !isNonNegativeInt(cov.totalUsages) ||
    !isNonNegativeInt(cov.evaluatedMedia) ||
    !isNonNegativeInt(cov.totalMedia) ||
    !isNonNegativeInt(cov.evaluatedRenders) ||
    !isNonNegativeInt(cov.totalRenders) ||
    !isNonNegativeInt(cov.evaluatedReservations) ||
    !isNonNegativeInt(cov.totalReservations)
  ) {
    throw new Error(errMsg);
  }
  if (
    cov.complete !==
    (cov.usagesComplete &&
      cov.mediaComplete &&
      cov.rendersComplete &&
      cov.reservationsComplete)
  ) {
    throw new Error(errMsg);
  }

  // Summary
  const summary = raw.summary;
  if (!isRecord(summary)) throw new Error(errMsg);

  const text = summary.textAi;
  if (
    !isRecord(text) ||
    !isNonNegativeInt(text.totalAttempts) ||
    !isNonNegativeInt(text.failedAttempts) ||
    !isNonNegativeInt(text.unknownOutcomeCount) ||
    !isNonNegativeInt(text.parentJobFailedAttempts) ||
    !isNonNegativeInt(text.tokensUnreportedEvents) ||
    !isNonNegativeFinite(text.inputTokens) ||
    !isNonNegativeFinite(text.outputTokens) ||
    !isNullableNonNegativeFinite(text.failedAndUnknownEstimatedCostUsd) ||
    !isNullableNonNegativeFinite(text.parentJobFailedEstimatedCostUsd) ||
    text.failedAttempts > text.totalAttempts ||
    text.unknownOutcomeCount > text.totalAttempts ||
    text.parentJobFailedAttempts > text.totalAttempts ||
    text.tokensUnreportedEvents > text.totalAttempts ||
    !validateSummaryCostFields({
      totalEvents: text.totalAttempts,
      costStatus: text.costStatus,
      coveragePercent: text.estimateCoveragePercent,
      primaryUsd: text.estimatedCostUsd,
      knownUsd: text.knownEstimatedCostUsd,
      inrBenchmark: text.estimatedCostInrBenchmark,
    })
  ) {
    throw new Error(errMsg);
  }

  const media = summary.mediaGeneration;
  if (
    !isRecord(media) ||
    !isNonNegativeInt(media.totalJobs) ||
    !isNonNegativeInt(media.succeededJobs) ||
    !isNonNegativeInt(media.failedAndUnknownJobs) ||
    !isNonNegativeInt(media.canceledJobs) ||
    media.succeededJobs + media.failedAndUnknownJobs + media.canceledJobs >
      media.totalJobs ||
    !isNonNegativeFinite(media.quotedCostUsd) ||
    !isNonNegativeFinite(media.quotedCostInrBenchmark) ||
    !isNonNegativeFinite(media.failedAndUnknownQuotedUsd) ||
    media.failedAndUnknownQuotedUsd > media.quotedCostUsd + FLOAT_EPSILON ||
    !isNullableNonNegativeFinite(media.failedAndUnknownActualUsd) ||
    !validateSummaryCostFields({
      totalEvents: media.totalJobs,
      costStatus: media.actualCostStatus,
      coveragePercent: media.actualCoveragePercent,
      primaryUsd: media.actualCostUsd,
      knownUsd: media.knownActualCostUsd,
      inrBenchmark: media.actualCostInrBenchmark,
    })
  ) {
    throw new Error(errMsg);
  }

  const credits = summary.credits;
  if (
    !isRecord(credits) ||
    !isNonNegativeInt(credits.totalReservations) ||
    !isNonNegativeInt(credits.reservedCredits) ||
    !isNonNegativeInt(credits.settledConsumedCredits) ||
    !isNonNegativeInt(credits.reviewHeldCount) ||
    credits.reviewHeldCount > credits.totalReservations
  ) {
    throw new Error(errMsg);
  }

  const unit = summary.videoUnitEconomics;
  const target = isRecord(unit) ? unit.optimizationTargetInr : null;
  if (
    !isRecord(unit) ||
    !isNonNegativeInt(unit.succeededVideoRenders) ||
    !isNonNegativeInt(unit.attributedSucceededRenders) ||
    !isNonNegativeInt(unit.unattributedSucceededRenders) ||
    !isNonNegativeInt(unit.partiallyPricedSucceededRenders) ||
    !isNullableNonNegativeFinite(unit.avgVideoDurationSec) ||
    !isNullableNonNegativeFinite(unit.measuredMediaActualPerVideoUsd) ||
    !isNullableNonNegativeFinite(unit.measuredMediaActualPerVideoInr) ||
    !isNullableNonNegativeFinite(unit.workspaceSpendPerSucceededRenderUsd) ||
    !isNullableNonNegativeFinite(unit.workspaceSpendPerSucceededRenderInr) ||
    !isRecord(target) ||
    !isNonNegativeFinite(target.initialMin) ||
    !isNonNegativeFinite(target.initialMax) ||
    !isNonNegativeFinite(target.optimizedMin) ||
    !isNonNegativeFinite(target.optimizedMax) ||
    target.initialMin > target.initialMax ||
    target.optimizedMin > target.optimizedMax ||
    typeof unit.optimizationStatus !== "string" ||
    !OPTIMIZATION_STATUSES.has(unit.optimizationStatus) ||
    typeof unit.optimizationNotice !== "string"
  ) {
    throw new Error(errMsg);
  }
  if (
    cov.rendersComplete &&
    unit.attributedSucceededRenders +
      unit.unattributedSucceededRenders +
      unit.partiallyPricedSucceededRenders >
      unit.succeededVideoRenders
  ) {
    throw new Error(errMsg);
  }
  if (
    unit.optimizationStatus !== "INSUFFICIENT_OR_PARTIAL_TELEMETRY" &&
    (unit.succeededVideoRenders <= 0 ||
      unit.measuredMediaActualPerVideoUsd === null ||
      unit.measuredMediaActualPerVideoInr === null)
  ) {
    throw new Error(errMsg);
  }

  // Tier benchmarks
  if (
    !Array.isArray(raw.tierBenchmarks) ||
    raw.tierBenchmarks.length !== AI_COST_TIERS.length
  ) {
    throw new Error(errMsg);
  }
  const seenTierIds = new Set<string>();
  for (const tierRow of raw.tierBenchmarks) {
    if (
      !isRecord(tierRow) ||
      typeof tierRow.id !== "string" ||
      !VALID_TIERS.has(tierRow.id) ||
      seenTierIds.has(tierRow.id) ||
      typeof tierRow.label !== "string" ||
      typeof tierRow.durationSpec !== "string" ||
      typeof tierRow.targetNote !== "string" ||
      !isNonNegativeFinite(tierRow.minInr) ||
      !(
        tierRow.maxInr === null ||
        (isNonNegativeFinite(tierRow.maxInr) &&
          tierRow.maxInr >= tierRow.minInr)
      ) ||
      !isNonNegativeInt(tierRow.productionItemsCount) ||
      !isNonNegativeInt(tierRow.completePricedCount) ||
      tierRow.completePricedCount > tierRow.productionItemsCount ||
      !isNullableNonNegativeFinite(tierRow.avgKnownMediaActualInr)
    ) {
      throw new Error(errMsg);
    }
    seenTierIds.add(tierRow.id);
  }

  // Model breakdown
  if (!Array.isArray(raw.byModel)) throw new Error(errMsg);
  for (const m of raw.byModel) {
    if (
      !isRecord(m) ||
      (m.category !== "TEXT_AI_ESTIMATE" &&
        m.category !== "MEDIA_GENERATION_ACTUAL") ||
      typeof m.taskOrKind !== "string" ||
      typeof m.provider !== "string" ||
      typeof m.model !== "string" ||
      (m.providerAttribution !== undefined &&
        m.providerAttribution !== "VERIFIED_TELEMETRY" &&
        m.providerAttribution !== "KIND_GROUP_UNATTRIBUTED") ||
      typeof m.qualityTier !== "string" ||
      !isNonNegativeInt(m.attempts) ||
      !isNonNegativeInt(m.failedAttempts) ||
      !isNonNegativeInt(m.unknownOutcomeCount) ||
      !isNonNegativeInt(m.parentJobFailedAttempts) ||
      m.failedAttempts > m.attempts ||
      m.unknownOutcomeCount > m.attempts ||
      m.parentJobFailedAttempts > m.attempts ||
      typeof m.costStatus !== "string" ||
      !COST_STATUSES.has(m.costStatus) ||
      !isNullableNonNegativeFinite(m.estimateCoveragePercent) ||
      (m.estimateCoveragePercent !== null && m.estimateCoveragePercent > 100) ||
      !isNullableNonNegativeFinite(m.knownUsd) ||
      !isNullableNonNegativeFinite(m.knownInrBenchmark) ||
      !isNullableNonNegativeFinite(m.failedKnownUsd) ||
      !isNullableNonNegativeFinite(m.parentJobFailedKnownUsd) ||
      !isNullableNonNegativeFinite(m.avgLatencyMs)
    ) {
      throw new Error(errMsg);
    }
    if (
      m.costStatus === "UNKNOWN" &&
      (m.knownUsd !== null ||
        m.knownInrBenchmark !== null ||
        m.estimateCoveragePercent !== 0)
    ) {
      throw new Error(errMsg);
    }
    if (
      (m.costStatus === "COMPLETE" || m.costStatus === "PARTIAL") &&
      (m.knownUsd === null || m.knownInrBenchmark === null)
    ) {
      throw new Error(errMsg);
    }
  }

  // Items + pagination
  const pagination = raw.pagination;
  if (
    !Array.isArray(raw.items) ||
    !isRecord(pagination) ||
    !isNonNegativeInt(pagination.totalCount) ||
    !isNonNegativeInt(pagination.skip) ||
    !isNonNegativeInt(pagination.take) ||
    pagination.take < 1 ||
    typeof pagination.hasMore !== "boolean" ||
    typeof pagination.truncated !== "boolean"
  ) {
    throw new Error(errMsg);
  }
  if (
    pagination.skip !== expected.skip ||
    pagination.take !== expected.take ||
    raw.items.length > pagination.take ||
    raw.items.length > pagination.totalCount ||
    pagination.hasMore !==
      pagination.skip + raw.items.length < pagination.totalCount
  ) {
    throw new Error(errMsg);
  }

  for (const item of raw.items) {
    if (
      !isRecord(item) ||
      typeof item.contentId !== "string" ||
      !item.contentId.trim() ||
      typeof item.contentTitle !== "string" ||
      typeof item.platform !== "string" ||
      typeof item.format !== "string" ||
      typeof item.tier !== "string" ||
      !VALID_TIERS.has(item.tier) ||
      (expected.tier && item.tier !== expected.tier) ||
      typeof item.tierLabel !== "string" ||
      !isNonNegativeInt(item.succeededRenders) ||
      !isNonNegativeInt(item.totalRenders) ||
      item.succeededRenders > item.totalRenders ||
      !isNullableNonNegativeFinite(item.videoDurationSec) ||
      !isNonNegativeInt(item.mediaGenerationCount) ||
      !isNonNegativeInt(item.failedOrUnknownMediaCount) ||
      item.failedOrUnknownMediaCount > item.mediaGenerationCount ||
      !isNonNegativeFinite(item.mediaQuotedUsd) ||
      typeof item.mediaActualStatus !== "string" ||
      !COST_STATUSES.has(item.mediaActualStatus) ||
      !isNullableNonNegativeFinite(item.mediaActualUsd) ||
      !isNullableNonNegativeFinite(item.mediaActualInrBenchmark) ||
      !isNullableNonNegativeFinite(item.failedOrUnknownMediaUsd) ||
      !isNonNegativeFinite(item.tierBandMinInr) ||
      !(
        item.tierBandMaxInr === null ||
        (isNonNegativeFinite(item.tierBandMaxInr) &&
          item.tierBandMaxInr >= item.tierBandMinInr)
      ) ||
      typeof item.bandComparison !== "string" ||
      !BAND_COMPARISONS.has(item.bandComparison) ||
      !isValidIsoDatetime(item.latestActivityAt)
    ) {
      throw new Error(errMsg);
    }
    if (
      (item.mediaActualStatus === "NONE" ||
        item.mediaActualStatus === "UNKNOWN") &&
      (item.mediaActualUsd !== null || item.mediaActualInrBenchmark !== null)
    ) {
      throw new Error(errMsg);
    }
    if (
      item.mediaActualStatus === "NONE" &&
      item.bandComparison !== "NO_MEDIA_CHARGES"
    ) {
      throw new Error(errMsg);
    }
    if (
      (item.mediaActualStatus === "UNKNOWN" ||
        item.mediaActualStatus === "PARTIAL") &&
      item.bandComparison !== "UNPRICED_OR_PARTIAL"
    ) {
      throw new Error(errMsg);
    }
  }

  return raw as unknown as AiCostBaselineReport;
}

export function parseAndValidateAiCostJsonExport(
  rawBytes: ArrayBuffer | Uint8Array,
  contentType: string | null,
  expected: Omit<ExpectedAiCostReportSpec, "skip" | "take" | "mode">,
): AiCostBaselineReport {
  if (!isExactMediaType(contentType, "application/json")) {
    throw new Error("Export response format did not match JSON.");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
  } catch {
    throw new Error("Invalid AI cost baseline JSON export response.");
  }
  const trimmed = text.trim();
  if (!trimmed || !trimmed.startsWith("{")) {
    throw new Error("Invalid AI cost baseline JSON export response.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Invalid AI cost baseline JSON export response.");
  }
  return parseAndValidateAiCostReport(parsed, {
    ...expected,
    skip: 0,
    take: 100,
    mode: "export",
  });
}

function parseStrictRfc4180Csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let fieldStarted = false;
  let justClosedQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
          justClosedQuote = true;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ",") {
        row.push(cell);
        cell = "";
        fieldStarted = false;
        justClosedQuote = false;
      } else if (ch === "\r") {
        if (text[i + 1] !== "\n") {
          throw new Error("Invalid AI cost baseline CSV export response.");
        }
        i += 1;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
        fieldStarted = false;
        justClosedQuote = false;
      } else if (ch === "\n") {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
        fieldStarted = false;
        justClosedQuote = false;
      } else {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted) {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
      inQuotes = true;
      fieldStarted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      fieldStarted = false;
    } else if (ch === "\r") {
      if (text[i + 1] !== "\n") {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
      i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      fieldStarted = false;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      fieldStarted = false;
    } else {
      cell += ch;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    throw new Error("Invalid AI cost baseline CSV export response.");
  }
  if (fieldStarted || justClosedQuote || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function isUnneutralizedFormulaCell(cell: string): boolean {
  if (/^[=+\-@\t\r]/.test(cell)) return true;
  const stripped = cell.replace(/^[\s\u00A0\uFEFF\u200B-\u200D]+/, "");
  return /^[=+\-@]/.test(stripped);
}

export function parseAndValidateAiCostCsv(
  rawBytes: ArrayBuffer | Uint8Array,
  contentType: string | null,
  expected: { organizationId: string | null; tier?: AiCostTier | "" },
): {
  rows: string[][];
  metadataRow: string[];
  modelRouteCount: number;
  productionItemCount: number;
  totalProductionCount: number | null;
  truncated: boolean;
} {
  if (!isExactMediaType(contentType, "text/csv")) {
    throw new Error("Export response format did not match CSV.");
  }
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
  } catch {
    throw new Error("Invalid AI cost baseline CSV export response.");
  }
  const text = decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
  const leading = text.trimStart();
  if (
    !leading ||
    leading.startsWith("{") ||
    leading.startsWith("[") ||
    leading.startsWith("<")
  ) {
    throw new Error("Invalid AI cost baseline CSV export response.");
  }
  const rows = parseStrictRfc4180Csv(text);
  if (rows.length < 2) {
    throw new Error("Invalid AI cost baseline CSV export response.");
  }
  const header = rows[0]!;
  if (
    header.length !== AI_COST_CSV_HEADERS.length ||
    !AI_COST_CSV_HEADERS.every((col, idx) => header[idx] === col)
  ) {
    throw new Error("Invalid AI cost baseline CSV export response.");
  }

  let modelRouteCount = 0;
  let productionItemCount = 0;
  const expectedTierLabel = expected.tier
    ? AI_COST_TIER_BENCHMARKS[expected.tier].label
    : null;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (row.length !== AI_COST_CSV_HEADERS.length) {
      throw new Error("Invalid AI cost baseline CSV export response.");
    }
    const recordType = row[0]!;
    if (!CSV_RECORD_TYPES.has(recordType)) {
      throw new Error("Invalid AI cost baseline CSV export response.");
    }
    if (i === 1) {
      if (
        recordType !== "metadata" ||
        !expected.organizationId ||
        row[1] !== expected.organizationId
      ) {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
    } else if (recordType === "metadata") {
      throw new Error("Invalid AI cost baseline CSV export response.");
    } else if (recordType === "model_route") {
      modelRouteCount += 1;
    } else if (recordType === "production_item") {
      productionItemCount += 1;
      if (expectedTierLabel && row[3] !== expectedTierLabel) {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
    }

    for (const cell of row) {
      if (isUnneutralizedFormulaCell(cell)) {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
      if (RAW_SECRET_OR_STACK_PATTERN.test(cell)) {
        throw new Error("Invalid AI cost baseline CSV export response.");
      }
    }
  }

  const metadataRow = rows[1]!;
  const metadataNotes = metadataRow[10] ?? "";
  let totalProductionCount: number | null = null;
  const showingMatch = metadataNotes.match(/\bshowing=(\d+)\/(\d+)\b/i);
  if (showingMatch) {
    const shown = Number(showingMatch[1]);
    const total = Number(showingMatch[2]);
    if (
      !Number.isSafeInteger(shown) ||
      !Number.isSafeInteger(total) ||
      shown !== productionItemCount ||
      total < shown
    ) {
      throw new Error("Invalid AI cost baseline CSV export response.");
    }
    totalProductionCount = total;
  }
  const truncated = /\btruncated=true\b/i.test(metadataNotes);
  return {
    rows,
    metadataRow,
    modelRouteCount,
    productionItemCount,
    totalProductionCount,
    truncated,
  };
}
