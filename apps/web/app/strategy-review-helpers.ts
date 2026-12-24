import { canonicalEvidenceSourceUrl } from "../../../packages/core/evidence-source";
import {
  parseResearchInsight,
  type ResearchInsight,
} from "../../../packages/core/research-insight";

export const STRATEGY_RESEARCH_CONTEXT_VERSION =
  "manual-strategy-evidence-2026-10-18";
export const STRATEGY_RESEARCH_COVERAGE_VERSION =
  "bounded-research-coverage-2026-10-18";
export const STRATEGY_REFERENCE_VERSION = "strategy-references-2026-10-18";
export const RESEARCH_CONTEXT_LIMIT = 10;
export const RESEARCH_CONTEXT_MAX_BYTES = 24000;

const VALID_CATEGORIES = new Set([
  "INDUSTRY",
  "AUDIENCE",
  "COMPETITOR",
  "SEARCH",
  "SEASONAL",
  "COMMUNITY",
]);
const VALID_TEMPORAL_SCOPES = new Set([
  "CURRENT",
  "HISTORICAL",
  "EVERGREEN",
  "EMERGING",
  "EXPIRED",
]);
const VALID_CONTEXT_STATUSES = new Set(["AVAILABLE", "MISSING"]);
const VALID_CONTEXT_REASONS = new Set([
  "CAPTURED",
  "NO_ELIGIBLE_EVIDENCE",
  "LEGACY_NOT_CAPTURED",
  "INVALID_SNAPSHOT",
]);
const VALID_EXCLUDED_REASONS = new Set(["STALE", "CHANGED_OR_UNAVAILABLE"]);
const VALID_REJECTED_KEYS = [
  "reviewRequired",
  "unauthorized",
  "unsupportedProvenance",
  "timeScope",
  "expired",
  "invalidSource",
] as const;
const VALID_REVIEW_STATUSES = new Set(["PASSED", "BLOCKED", "MISSING"]);
const VALID_RECOMMENDATION_REVIEW_STATUSES = new Set([
  "MATCHED_REFERENCES",
  "ASSUMPTION",
  "BLOCKED",
]);
const VALID_RECOMMENDATION_BASES = new Set(["RESEARCH", "ASSUMPTION"]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[a-f0-9]{64}$/;
const REC_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

export type StrategyReviewAccessLossStatus = 401 | 403 | 404;

export const STRATEGY_TRACE_INVALID_MESSAGE =
  "Research context response was invalid and was not displayed.";
export const STRATEGY_TRACE_TRANSIENT_ERROR_MESSAGE =
  "Could not load research context for this strategy.";

export interface ProjectedResearchSelection {
  categories: string[];
  market: string;
  language: string;
}

export interface ProjectedResearchCoverage {
  capture: {
    examined: number;
    eligible: number;
    captured: number;
    candidateWindowTruncated: boolean;
    rejected: Record<(typeof VALID_REJECTED_KEYS)[number], number>;
    omitted: {
      sourceLimit: number;
      byteBudget: number;
    };
  };
  availableByCategory: Array<{ category: string; sources: number }>;
}

export interface ProjectedResearchEvidenceItem {
  id: string;
  revision: number;
  title: string;
  category: string;
  temporalScope: string;
  summaryTruncated: boolean;
  sourceUrl: string;
  sourceLabel: string;
  observedAt: string;
  expiresAt: string;
  insight: ResearchInsight | null;
}

export interface ProjectedStrategyResearch {
  kind: "CAPTURED" | "LEGACY_MISSING" | "INVALID_SNAPSHOT";
  status: "AVAILABLE" | "MISSING";
  reason:
    | "CAPTURED"
    | "NO_ELIGIBLE_EVIDENCE"
    | "LEGACY_NOT_CAPTURED"
    | "INVALID_SNAPSHOT";
  checkedAt: string | null;
  capturedAt: string | null;
  selection: ProjectedResearchSelection | null;
  coverage: ProjectedResearchCoverage | null;
  evidence: ProjectedResearchEvidenceItem[];
  excludedCount: number;
}

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isStrategyReviewAccessLossStatus(
  status: unknown,
): status is StrategyReviewAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getStrategyTraceErrorMessage(status: unknown): string {
  if (status === 401) return "Session expired. Please sign in again.";
  if (status === 403) {
    return "You do not have access to this strategy research context.";
  }
  if (status === 404) {
    return "This strategy research trace is no longer available.";
  }
  return STRATEGY_TRACE_TRANSIENT_ERROR_MESSAGE;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLen: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLen
  );
}

function isNonNegativeInt(value: unknown, max = 100): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

function isPositiveInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 1
  );
}

function isValidIsoDatetime(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 10 || value.length > 64) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

export function sanitizeEvidenceHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > 8192) {
    return null;
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const canonical = canonicalEvidenceSourceUrl(value);
    return canonical === value.trim() ? canonical : null;
  } catch {
    return null;
  }
}

function parseSelection(raw: unknown): ProjectedResearchSelection | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  if (!Array.isArray(raw.categories) || raw.categories.length > 6) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const cat of raw.categories) {
    if (
      typeof cat !== "string" ||
      !VALID_CATEGORIES.has(cat) ||
      seen.has(cat)
    ) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    seen.add(cat);
    categories.push(cat);
  }
  if (
    typeof raw.market !== "string" ||
    raw.market.length > 100 ||
    typeof raw.language !== "string" ||
    raw.language.length > 80
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  return {
    categories,
    market: raw.market,
    language: raw.language,
  };
}

function parseCoverage(
  raw: unknown,
  evidence: ProjectedResearchEvidenceItem[],
  selection: ProjectedResearchSelection | null,
  excludedCount: number,
): ProjectedResearchCoverage | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw) || !isRecord(raw.capture)) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const cap = raw.capture;
  if (
    cap.version !== STRATEGY_RESEARCH_COVERAGE_VERSION ||
    cap.candidateLimit !== 100 ||
    cap.sourceLimit !== RESEARCH_CONTEXT_LIMIT ||
    cap.maximumBytes !== RESEARCH_CONTEXT_MAX_BYTES ||
    typeof cap.candidateWindowTruncated !== "boolean" ||
    !isNonNegativeInt(cap.examined, 100) ||
    !isNonNegativeInt(cap.eligible, 100) ||
    !isNonNegativeInt(cap.captured, RESEARCH_CONTEXT_LIMIT) ||
    !isRecord(cap.rejected) ||
    !isRecord(cap.omitted) ||
    !Array.isArray(cap.byCategory) ||
    cap.byCategory.length < 1 ||
    cap.byCategory.length > 6
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  const rejected = {} as Record<(typeof VALID_REJECTED_KEYS)[number], number>;
  let rejectedSum = 0;
  for (const key of VALID_REJECTED_KEYS) {
    const val = cap.rejected[key];
    if (!isNonNegativeInt(val, 100)) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    rejected[key] = val;
    rejectedSum += val;
  }

  const sourceLimit = cap.omitted.sourceLimit;
  const byteBudget = cap.omitted.byteBudget;
  if (
    !isNonNegativeInt(sourceLimit, 100) ||
    !isNonNegativeInt(byteBudget, 100)
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  if (
    cap.eligible > cap.examined ||
    cap.examined !== cap.eligible + rejectedSum ||
    cap.eligible !== cap.captured + sourceLimit + byteBudget ||
    cap.captured !== evidence.length + excludedCount ||
    (cap.candidateWindowTruncated && cap.examined !== 100)
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  const expectedCategories =
    selection && selection.categories.length > 0
      ? new Set(selection.categories)
      : VALID_CATEGORIES;

  const seenCapCats = new Set<string>();
  let sumExamined = 0;
  let sumEligible = 0;
  let sumCaptured = 0;
  for (const row of cap.byCategory) {
    if (
      !isRecord(row) ||
      typeof row.category !== "string" ||
      !expectedCategories.has(row.category) ||
      seenCapCats.has(row.category) ||
      !isNonNegativeInt(row.examined, 100) ||
      !isNonNegativeInt(row.eligible, 100) ||
      !isNonNegativeInt(row.captured, RESEARCH_CONTEXT_LIMIT) ||
      row.captured > row.eligible ||
      row.eligible > row.examined
    ) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    seenCapCats.add(row.category);
    sumExamined += row.examined;
    sumEligible += row.eligible;
    sumCaptured += row.captured;
    const actualCatCount = evidence.filter(
      (item) => item.category === row.category,
    ).length;
    // Capture precedes the generation check. Exclusions have no category,
    // so only the total is exact until availableByCategory is checked below.
    if (row.captured < actualCatCount) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
  }
  if (
    seenCapCats.size !== expectedCategories.size ||
    sumExamined !== cap.examined ||
    sumEligible !== cap.eligible ||
    sumCaptured !== cap.captured
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  if (
    !Array.isArray(raw.availableByCategory) ||
    raw.availableByCategory.length !== seenCapCats.size
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const seenAvailCats = new Set<string>();
  const availableByCategory: Array<{ category: string; sources: number }> = [];
  for (const row of raw.availableByCategory) {
    if (
      !isRecord(row) ||
      typeof row.category !== "string" ||
      !seenCapCats.has(row.category) ||
      seenAvailCats.has(row.category) ||
      !isNonNegativeInt(row.sources, RESEARCH_CONTEXT_LIMIT)
    ) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    const matchingEvidenceCount = evidence.filter(
      (item) => item.category === row.category,
    ).length;
    if (row.sources !== matchingEvidenceCount) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    seenAvailCats.add(row.category);
    availableByCategory.push({ category: row.category, sources: row.sources });
  }

  return {
    capture: {
      examined: cap.examined,
      eligible: cap.eligible,
      captured: cap.captured,
      candidateWindowTruncated: cap.candidateWindowTruncated,
      rejected,
      omitted: { sourceLimit, byteBudget },
    },
    availableByCategory,
  };
}

function legacyMissingModel(): ProjectedStrategyResearch {
  return {
    kind: "LEGACY_MISSING",
    status: "MISSING",
    reason: "LEGACY_NOT_CAPTURED",
    checkedAt: null,
    capturedAt: null,
    selection: null,
    coverage: null,
    evidence: [],
    excludedCount: 0,
  };
}

/**
 * Validates the active workspace & job identity on GET /ai/jobs/:id/trace and
 * projects ONLY the displayed research context fields — never retaining raw
 * steps, usage, finalReview, brand profile, or provider internals.
 */
export function parseAndProjectStrategyTrace(
  raw: unknown,
  expected: { organizationId: string | null; jobId: string },
): ProjectedStrategyResearch {
  if (
    !isRecord(raw) ||
    !expected.organizationId ||
    !expected.jobId ||
    raw.organizationId !== expected.organizationId ||
    raw.jobId !== expected.jobId
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  if (raw.frozenContext === null || raw.frozenContext === undefined) {
    return legacyMissingModel();
  }
  if (!isRecord(raw.frozenContext)) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const brand = raw.frozenContext.brand;
  if (brand === null || brand === undefined) {
    return legacyMissingModel();
  }
  if (!isRecord(brand)) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const research = brand.research;
  if (research === null || research === undefined) {
    return legacyMissingModel();
  }
  if (!isRecord(research)) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  if (
    research.version !== STRATEGY_RESEARCH_CONTEXT_VERSION ||
    typeof research.status !== "string" ||
    !VALID_CONTEXT_STATUSES.has(research.status) ||
    typeof research.reason !== "string" ||
    !VALID_CONTEXT_REASONS.has(research.reason) ||
    !(
      research.capturedAt === null || isValidIsoDatetime(research.capturedAt)
    ) ||
    !isValidIsoDatetime(research.checkedAt) ||
    !Array.isArray(research.evidence) ||
    research.evidence.length > RESEARCH_CONTEXT_LIMIT ||
    !Array.isArray(research.excluded) ||
    research.excluded.length + research.evidence.length > RESEARCH_CONTEXT_LIMIT
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  const seenExcluded = new Set<string>();
  for (const ex of research.excluded) {
    if (
      !isRecord(ex) ||
      typeof ex.id !== "string" ||
      !UUID_RE.test(ex.id) ||
      seenExcluded.has(ex.id) ||
      typeof ex.reason !== "string" ||
      !VALID_EXCLUDED_REASONS.has(ex.reason)
    ) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    seenExcluded.add(ex.id);
  }

  const selection = parseSelection(research.selection);

  const seenIds = new Set<string>();
  const evidence: ProjectedResearchEvidenceItem[] = [];
  for (const item of research.evidence) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      !UUID_RE.test(item.id) ||
      seenExcluded.has(item.id) ||
      seenIds.has(item.id) ||
      !isPositiveInt(item.revision) ||
      !isNonEmptyString(item.title, 160) ||
      typeof item.category !== "string" ||
      !VALID_CATEGORIES.has(item.category) ||
      typeof item.temporalScope !== "string" ||
      !VALID_TEMPORAL_SCOPES.has(item.temporalScope) ||
      typeof item.summaryTruncated !== "boolean" ||
      !isNonEmptyString(item.sourceLabel, 200) ||
      !isValidIsoDatetime(item.observedAt) ||
      !isValidIsoDatetime(item.collectedAt) ||
      !isValidIsoDatetime(item.reviewedAt) ||
      !isValidIsoDatetime(item.expiresAt) ||
      item.provenance !== "MANUAL" ||
      (item.fingerprint !== undefined &&
        (typeof item.fingerprint !== "string" ||
          !SHA256_RE.test(item.fingerprint)))
    ) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    const safeUrl = sanitizeEvidenceHttpsUrl(item.sourceUrl);
    if (!safeUrl) {
      throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
    }
    let validatedInsight: ResearchInsight | null = null;
    if (item.insight !== undefined && item.insight !== null) {
      try {
        validatedInsight = parseResearchInsight(item.insight, item.category);
      } catch {
        throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
      }
    }
    seenIds.add(item.id);
    // Project strictly the rendered fields — never carry summary, fingerprint, or extras into UI state.
    evidence.push({
      id: item.id,
      revision: item.revision,
      title: item.title,
      category: item.category,
      temporalScope: item.temporalScope,
      summaryTruncated: item.summaryTruncated,
      sourceUrl: safeUrl,
      sourceLabel: item.sourceLabel,
      observedAt: item.observedAt,
      expiresAt: item.expiresAt,
      insight: validatedInsight,
    });
  }

  if (research.status === "AVAILABLE" && evidence.length === 0) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  if (research.status === "MISSING" && evidence.length > 0) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }

  if (
    selection?.categories.length &&
    evidence.some((item) => !selection.categories.includes(item.category))
  ) {
    throw new Error(STRATEGY_TRACE_INVALID_MESSAGE);
  }
  const coverage = parseCoverage(
    research.coverage,
    evidence,
    selection,
    seenExcluded.size,
  );

  if (
    research.reason === "LEGACY_NOT_CAPTURED" &&
    research.capturedAt === null
  ) {
    return {
      kind: "LEGACY_MISSING",
      status: "MISSING",
      reason: "LEGACY_NOT_CAPTURED",
      checkedAt: null,
      capturedAt: null,
      selection,
      coverage: null,
      evidence: [],
      excludedCount: research.excluded.length,
    };
  }
  if (research.reason === "INVALID_SNAPSHOT") {
    return {
      kind: "INVALID_SNAPSHOT",
      status: "MISSING",
      reason: "INVALID_SNAPSHOT",
      checkedAt: research.checkedAt,
      capturedAt: research.capturedAt,
      selection,
      coverage: null,
      evidence: [],
      excludedCount: research.excluded.length,
    };
  }

  return {
    kind: "CAPTURED",
    status: research.status as "AVAILABLE" | "MISSING",
    reason: research.reason as "CAPTURED" | "NO_ELIGIBLE_EVIDENCE",
    checkedAt: research.checkedAt,
    capturedAt: research.capturedAt,
    selection,
    coverage,
    evidence,
    excludedCount: research.excluded.length,
  };
}

export interface ProjectedCitationReference {
  sourceId: string;
  revision: number;
  quote: string;
  sourceUrl: string;
  sourceLabel: string;
}

export interface ProjectedRecommendationItem {
  key: string;
  id: string;
  recommendation: string;
  assumption: string;
  displayStatus: "UNCHECKED" | "BLOCKED" | "ASSUMPTION" | "MATCHED_REFERENCES";
  issues: string[];
  references: ProjectedCitationReference[];
}

export interface ProjectedCitationReviewModel {
  bannerKind: "NONE" | "MISSING" | "BLOCKED";
  topLevelIssues: string[];
  items: ProjectedRecommendationItem[];
  malformedOutput: boolean;
}

/**
 * Validates output.recommendations and review.citationReview strictly without
 * blind `.find()`. Duplicate IDs/indices, mismatched references, unsafe URLs,
 * or contradictory status flags always downgrade to BLOCKED/UNCHECKED.
 */
export function buildStrategyRecommendationModel(
  output: unknown,
  review: unknown,
): ProjectedCitationReviewModel {
  const rawRecs = isRecord(output) ? output.recommendations : undefined;
  const rawCitationReview = isRecord(review)
    ? review.citationReview
    : undefined;

  let reviewMissing = false;
  let reviewBlocked = false;
  const topLevelIssues: string[] = [];

  if (
    rawCitationReview === undefined ||
    rawCitationReview === null ||
    (isRecord(rawCitationReview) && rawCitationReview.status === "MISSING")
  ) {
    reviewMissing = true;
    if (
      isRecord(rawCitationReview) &&
      Array.isArray(rawCitationReview.issues)
    ) {
      for (const issue of rawCitationReview.issues) {
        if (typeof issue === "string" && issue.trim()) {
          topLevelIssues.push(issue);
        }
      }
    }
  } else if (!isRecord(rawCitationReview)) {
    reviewBlocked = true;
    topLevelIssues.push("INVALID_REVIEW_RECORD");
  } else {
    const status = rawCitationReview.status;
    const passed = rawCitationReview.passed;
    if (
      typeof status !== "string" ||
      !VALID_REVIEW_STATUSES.has(status) ||
      typeof passed !== "boolean" ||
      (passed && status !== "PASSED") ||
      (!passed && status === "PASSED")
    ) {
      reviewBlocked = true;
      topLevelIssues.push("INVALID_REVIEW_RECORD");
    }
    if (Array.isArray(rawCitationReview.issues)) {
      for (const issue of rawCitationReview.issues) {
        if (typeof issue === "string" && issue.trim()) {
          topLevelIssues.push(issue);
          reviewBlocked = true;
        }
      }
    } else if (rawCitationReview.issues !== undefined) {
      reviewBlocked = true;
      topLevelIssues.push("INVALID_REVIEW_RECORD");
    }
    if (passed === false || status === "BLOCKED") {
      reviewBlocked = true;
    }
  }

  if (rawRecs === undefined || rawRecs === null) {
    return {
      bannerKind: reviewBlocked ? "BLOCKED" : "MISSING",
      topLevelIssues: [...new Set(topLevelIssues)],
      items: [],
      malformedOutput: false,
    };
  }
  if (!Array.isArray(rawRecs)) {
    return {
      bannerKind: "BLOCKED",
      topLevelIssues: [
        ...new Set([...topLevelIssues, "INVALID_RECOMMENDATIONS"]),
      ],
      items: [],
      malformedOutput: true,
    };
  }

  // Group citationReview.recommendations by exact index and track duplicate indices/IDs
  const reviewRowsRaw =
    isRecord(rawCitationReview) &&
    Array.isArray(rawCitationReview.recommendations)
      ? rawCitationReview.recommendations
      : null;
  if (
    isRecord(rawCitationReview) &&
    !reviewMissing &&
    rawCitationReview.recommendations !== undefined &&
    !reviewRowsRaw
  ) {
    reviewBlocked = true;
    topLevelIssues.push("INVALID_REVIEW_RECORD");
  }

  const rowsByIndex = new Map<number, Record<string, unknown>[]>();
  const rowIdCounts = new Map<string, number>();
  if (reviewRowsRaw) {
    for (const row of reviewRowsRaw) {
      if (
        !isRecord(row) ||
        !isNonNegativeInt(row.index, 1000) ||
        row.index >= rawRecs.length ||
        typeof row.id !== "string"
      ) {
        reviewBlocked = true;
        topLevelIssues.push("INVALID_REVIEW_RECORD");
        continue;
      }
      const list = rowsByIndex.get(row.index) ?? [];
      list.push(row);
      rowsByIndex.set(row.index, list);
      rowIdCounts.set(row.id, (rowIdCounts.get(row.id) ?? 0) + 1);
    }
  }

  const outputIdCounts = new Map<string, number>();
  for (const item of rawRecs) {
    if (isRecord(item) && typeof item.id === "string") {
      outputIdCounts.set(item.id, (outputIdCounts.get(item.id) ?? 0) + 1);
    }
  }

  const items: ProjectedRecommendationItem[] = [];
  for (let index = 0; index < rawRecs.length; index += 1) {
    const rawItem = rawRecs[index];
    if (
      !isRecord(rawItem) ||
      typeof rawItem.id !== "string" ||
      !REC_ID_RE.test(rawItem.id) ||
      !isNonEmptyString(rawItem.recommendation, 2000)
    ) {
      reviewBlocked = true;
      items.push({
        key: `malformed:${index}`,
        id: `malformed-${index}`,
        recommendation: "Recommendation record could not be read.",
        assumption: "",
        displayStatus: "BLOCKED",
        issues: ["MALFORMED_RECOMMENDATION"],
        references: [],
      });
      continue;
    }

    const itemId = rawItem.id;
    const itemBasis =
      typeof rawItem.basis === "string" &&
      VALID_RECOMMENDATION_BASES.has(rawItem.basis)
        ? (rawItem.basis as "RESEARCH" | "ASSUMPTION")
        : null;
    const assumption =
      typeof rawItem.assumption === "string" ? rawItem.assumption : "";
    const hasDuplicateOutputId = (outputIdCounts.get(itemId) ?? 0) > 1;

    if (reviewMissing || !reviewRowsRaw) {
      if (hasDuplicateOutputId) reviewBlocked = true;
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: hasDuplicateOutputId ? "BLOCKED" : "UNCHECKED",
        issues: hasDuplicateOutputId ? ["DUPLICATE_RECOMMENDATION"] : [],
        references: [],
      });
      continue;
    }

    const matchesAtIndex = rowsByIndex.get(index) ?? [];
    const exactMatches = matchesAtIndex.filter((row) => row.id === itemId);
    const hasDuplicateReviewRow =
      matchesAtIndex.length > 1 ||
      exactMatches.length > 1 ||
      (rowIdCounts.get(itemId) ?? 0) > 1;

    if (hasDuplicateOutputId || hasDuplicateReviewRow) {
      reviewBlocked = true;
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "BLOCKED",
        issues: ["DUPLICATE_RECOMMENDATION"],
        references: [],
      });
      continue;
    }

    if (exactMatches.length === 0) {
      reviewBlocked = true;
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "UNCHECKED",
        issues: ["UNMATCHED_REVIEW"],
        references: [],
      });
      continue;
    }

    const row = exactMatches[0]!;
    const rowStatus = row.status;
    const rowIssues: string[] = [];
    if (Array.isArray(row.issues)) {
      for (const code of row.issues) {
        if (typeof code === "string" && code.trim()) {
          if (!rowIssues.includes(code)) rowIssues.push(code);
        } else {
          reviewBlocked = true;
          if (!rowIssues.includes("INVALID_REFERENCE")) {
            rowIssues.push("INVALID_REFERENCE");
          }
        }
      }
    } else {
      rowIssues.push("INVALID_REFERENCE");
      reviewBlocked = true;
    }

    if (
      typeof rowStatus !== "string" ||
      !VALID_RECOMMENDATION_REVIEW_STATUSES.has(rowStatus)
    ) {
      reviewBlocked = true;
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "BLOCKED",
        issues: [...new Set([...rowIssues, "INVALID_REFERENCE"])],
        references: [],
      });
      continue;
    }

    const rawRefs = Array.isArray(row.references) ? row.references : [];
    const seenRefIds = new Set<string>();
    const validRefs: ProjectedCitationReference[] = [];
    let refInvalid = !Array.isArray(row.references);

    for (const ref of rawRefs) {
      if (
        !isRecord(ref) ||
        !isNonEmptyString(ref.sourceId, 100) ||
        !isPositiveInt(ref.revision) ||
        !isNonEmptyString(ref.quote, 2000) ||
        Array.from(ref.quote.trim()).length < 8 ||
        !isNonEmptyString(ref.sourceLabel, 200)
      ) {
        refInvalid = true;
        continue;
      }
      if (seenRefIds.has(ref.sourceId)) {
        rowIssues.push("DUPLICATE_REFERENCE");
        refInvalid = true;
        continue;
      }
      const safeUrl = sanitizeEvidenceHttpsUrl(ref.sourceUrl);
      if (!safeUrl) {
        refInvalid = true;
        continue;
      }
      seenRefIds.add(ref.sourceId);
      validRefs.push({
        sourceId: ref.sourceId,
        revision: ref.revision,
        quote: ref.quote,
        sourceUrl: safeUrl,
        sourceLabel: ref.sourceLabel,
      });
    }

    if (rowStatus === "BLOCKED" || rowIssues.length > 0 || refInvalid) {
      reviewBlocked = true;
      const mergedIssues = [...new Set(rowIssues)];
      if (refInvalid && mergedIssues.length === 0) {
        mergedIssues.push("INVALID_REFERENCE");
      }
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "BLOCKED",
        issues: mergedIssues,
        references: validRefs,
      });
      continue;
    }

    if (rowStatus === "ASSUMPTION") {
      if (
        (itemBasis && itemBasis !== "ASSUMPTION") ||
        !assumption.trim() ||
        rawRefs.length > 0
      ) {
        reviewBlocked = true;
        items.push({
          key: `${index}:${itemId}`,
          id: itemId,
          recommendation: rawItem.recommendation,
          assumption,
          displayStatus: "BLOCKED",
          issues: [
            !assumption.trim()
              ? "ASSUMPTION_REQUIRED"
              : rawRefs.length > 0
                ? "UNEXPECTED_REFERENCES"
                : "INVALID_REFERENCE",
          ],
          references: [],
        });
        continue;
      }
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "ASSUMPTION",
        issues: [],
        references: [],
      });
      continue;
    }

    // rowStatus === "MATCHED_REFERENCES"
    if ((itemBasis && itemBasis !== "RESEARCH") || validRefs.length === 0) {
      reviewBlocked = true;
      items.push({
        key: `${index}:${itemId}`,
        id: itemId,
        recommendation: rawItem.recommendation,
        assumption,
        displayStatus: "BLOCKED",
        issues: [
          validRefs.length === 0 ? "MISSING_REFERENCES" : "INVALID_REFERENCE",
        ],
        references: [],
      });
      continue;
    }

    items.push({
      key: `${index}:${itemId}`,
      id: itemId,
      recommendation: rawItem.recommendation,
      assumption,
      displayStatus: "MATCHED_REFERENCES",
      issues: [],
      references: validRefs,
    });
  }

  return {
    bannerKind: reviewBlocked ? "BLOCKED" : reviewMissing ? "MISSING" : "NONE",
    topLevelIssues: [...new Set(topLevelIssues)],
    items,
    malformedOutput: false,
  };
}
