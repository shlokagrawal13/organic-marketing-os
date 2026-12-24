import { researchCategories } from "../../../packages/core/research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "../../../packages/core/research-audience-community";
import {
  briefDisplayFields,
  briefMarkdown,
  researchBriefAssembleSchema,
  MAX_BRIEF_CANDIDATES_SCAN,
  MAX_BRIEF_SELECTED_SOURCES,
  type AssembledBriefCitation,
  type AssembledContentBriefResponse,
  type BriefCandidateItem,
  type ExcludedBriefCandidate,
  type ResearchBriefCandidateFilters,
  type ResearchBriefCandidatesResponse,
} from "../../../packages/core/research-brief";
import {
  BRIEF_DRAFT_FORMATS,
  type ResearchBriefDraftState,
  type ResearchBriefFormat,
} from "../../../packages/core/research-brief-storage";
import {
  isValidCalendarDateString,
  type ResearchCategory,
  type ResearchTemporalScope,
} from "../../../packages/core/research-explorer";
import {
  CONFIDENCE_TIERS,
  type ConfidenceTier,
} from "../../../packages/core/research-quality";
import {
  MAX_STRATEGY_INSIGHTS_SCAN,
  type ActionableStrategyInsightItem,
  type CategoryComparisonRow,
  type CategoryReadinessStatus,
  type MarketComparisonRow,
  type ResearchStrategyInsightsFilters,
  type ResearchStrategyInsightsResponse,
} from "../../../packages/core/research-strategy-insights";

export type BriefInsightsSurfaceKind =
  "brief_candidates" | "brief_assemble" | "strategy_insights";

export type AccessLossStatus = 401 | 403 | 404;

export interface ScopedBriefCandidatesResponse extends ResearchBriefCandidatesResponse {
  organizationId: string;
}

export interface ScopedAssembledBriefResponse extends AssembledContentBriefResponse {
  organizationId: string;
}

export interface ScopedStrategyInsightsResponse extends ResearchStrategyInsightsResponse {
  organizationId: string;
}

const VALID_CATEGORIES = new Set<string>(researchCategories);
const VALID_TEMPORAL_SCOPES = new Set<string>([
  "CURRENT",
  "HISTORICAL",
  "EVERGREEN",
  "EMERGING",
  "EXPIRED",
]);
const VALID_REVIEW_STATUSES = new Set<string>([
  "UNREVIEWED",
  "ACCEPTED",
  "REJECTED",
]);
const VALID_FRESHNESS = new Set<string>(["MISSING", "STALE", "CURRENT"]);
const VALID_CONFIDENCE_TIERS = new Set<string>(CONFIDENCE_TIERS);
const VALID_BRIEF_FORMATS = new Set<string>(BRIEF_DRAFT_FORMATS);
const VALID_PRIORITIES = new Set<string>(["HIGH", "MEDIUM", "WATCH"]);
const VALID_READINESS = new Set<string>([
  "READY_CORROBORATED",
  "SINGLE_SOURCE_ONLY",
  "GAP_NO_ACTIVE_EVIDENCE",
]);

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isAccessLossStatus(
  status: unknown,
): status is AccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getBriefInsightsErrorMessage(
  kind: BriefInsightsSurfaceKind,
  status: unknown,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 403) {
    if (kind === "brief_assemble") {
      return "You do not have permission to assemble content briefs in this workspace.";
    }
    return kind === "brief_candidates"
      ? "You do not have access to workspace brief candidates."
      : "You do not have access to this workspace strategy insights report.";
  }
  if (status === 404) {
    if (kind === "brief_assemble") {
      return "This workspace or selected research source is no longer available.";
    }
    return kind === "brief_candidates"
      ? "This workspace brief candidates view is no longer available."
      : "This workspace strategy insights report is no longer available.";
  }
  if (kind === "brief_assemble" && (status === 400 || status === 409)) {
    return "One or more selected citations are no longer eligible or were revised. Refresh candidates and review your selection before assembling.";
  }
  if (kind === "brief_assemble") {
    return "Could not assemble content brief right now. Review your draft and try again.";
  }
  return kind === "brief_candidates"
    ? "Could not load brief candidates right now. Please try again."
    : "Could not load strategy insights right now. Please try again.";
}

export function getBriefInsightsInvalidMessage(
  kind: BriefInsightsSurfaceKind,
): string {
  if (kind === "brief_assemble") {
    return "Assembled brief response was invalid and was not displayed.";
  }
  return kind === "brief_candidates"
    ? "Brief candidates response was invalid and was not displayed."
    : "Strategy insights response was invalid and was not displayed.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown, max = 1_000_000): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

function isPositiveInt(value: unknown, max = 1_000_000): value is number {
  return isNonNegativeInt(value, max) && value >= 1;
}

function isValidIso(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 10 || value.length > 64) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isNullableDateOnly(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === "string" && isValidCalendarDateString(value))
  );
}

function isNonEmptyString(value: unknown, maxLen = 4000): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLen
  );
}

function isBoundedString(value: unknown, maxLen = 4000): value is string {
  return typeof value === "string" && value.length <= maxLen;
}

function isNullableBoundedString(
  value: unknown,
  maxLen = 4000,
): value is string | null {
  return value === null || isBoundedString(value, maxLen);
}

function norm(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanText(value: string): string {
  return scrubPersonalDetails(value).cleaned;
}

function sanitizeHttpsUrl(
  value: unknown,
  allowNull: boolean,
  fail: () => never,
): string | null {
  if (value === null) {
    return allowNull ? null : fail();
  }
  if (typeof value !== "string" || !value.trim() || value.length > 8192) {
    return fail();
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    return fail();
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return fail();
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return fail();
  }
  const scrubbed = scrubHttpsUrlDetailed(parsed.href).url;
  if (!scrubbed) {
    return fail();
  }
  return scrubbed;
}

function parseCoverage(
  raw: unknown,
  maxScan: number,
  fail: () => never,
): ResearchBriefCandidatesResponse["coverage"] {
  if (!isRecord(raw)) return fail();
  if (
    !isNonNegativeInt(raw.totalWorkspaceRecords) ||
    !isNonNegativeInt(raw.totalSqlMatches) ||
    !isNonNegativeInt(raw.scannedCount, maxScan) ||
    !isPositiveInt(raw.scanLimit, maxScan) ||
    typeof raw.scanWindowTruncated !== "boolean" ||
    !isNonEmptyString(raw.scopeLabel, 600)
  ) {
    return fail();
  }
  if (
    raw.scannedCount > raw.scanLimit ||
    raw.scannedCount > raw.totalSqlMatches ||
    raw.totalSqlMatches > raw.totalWorkspaceRecords
  ) {
    return fail();
  }
  if (
    raw.scanWindowTruncated &&
    (raw.scannedCount !== raw.scanLimit || raw.totalSqlMatches <= raw.scanLimit)
  ) {
    return fail();
  }
  return {
    totalWorkspaceRecords: raw.totalWorkspaceRecords,
    totalSqlMatches: raw.totalSqlMatches,
    scannedCount: raw.scannedCount,
    scanLimit: raw.scanLimit,
    scanWindowTruncated: raw.scanWindowTruncated,
    scopeLabel: cleanText(raw.scopeLabel),
  };
}

export function normalizeBriefCandidateFilters(
  filters: ResearchBriefCandidateFilters,
): ResearchBriefCandidateFilters {
  return {
    category: filters.category,
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
    q: filters.q.trim(),
  };
}

export function normalizeStrategyInsightsFilters(
  filters: ResearchStrategyInsightsFilters,
): ResearchStrategyInsightsFilters {
  return {
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function formatAppliedFiltersSummary(filters: {
  category?: string | null;
  market?: string | null;
  language?: string | null;
  observedFrom?: string | null;
  observedTo?: string | null;
  q?: string | null;
}): string {
  const parts: string[] = [];
  if (filters.category) {
    parts.push(`Category: ${cleanText(filters.category)}`);
  }
  if (filters.q) {
    parts.push(`Keyword: ${cleanText(filters.q)}`);
  }
  if (filters.market) {
    parts.push(`Market: ${cleanText(filters.market)}`);
  }
  if (filters.language) {
    parts.push(`Language: ${cleanText(filters.language)}`);
  }
  if (filters.observedFrom || filters.observedTo) {
    parts.push(
      `Observed: ${filters.observedFrom || "any"} to ${filters.observedTo || "any"}`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : "None (all workspace records)";
}

export function briefDraftFingerprint(draft: ResearchBriefDraftState): string {
  return JSON.stringify({
    topic: draft.topic.trim(),
    format: draft.format,
    targetAudience: draft.targetAudience.trim(),
    goal: draft.goal.trim(),
    market: draft.market.trim(),
    language: draft.language.trim(),
    keyAngle: draft.keyAngle.trim(),
    callToAction: draft.callToAction.trim(),
    selectedSourceIds: [...draft.selectedSourceIds],
  });
}

export function parseAndValidateBriefCandidates(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchBriefCandidateFilters,
): ScopedBriefCandidatesResponse {
  const fail = (): never => {
    throw new Error(getBriefInsightsInvalidMessage("brief_candidates"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !(raw.viewerUserId === null || isNonEmptyString(raw.viewerUserId, 120)) ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.briefPolicyNotice, 1000) ||
    !isRecord(raw.filters) ||
    !Array.isArray(raw.eligibleCandidates) ||
    !Array.isArray(raw.excludedRecords)
  ) {
    return fail();
  }

  const ef = {
    category: (expectedFilters.category || null) as ResearchCategory | null,
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
    q: norm(expectedFilters.q),
  };
  if (
    raw.filters.category !== ef.category ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo ||
    raw.filters.q !== ef.q
  ) {
    return fail();
  }

  const coverage = parseCoverage(raw.coverage, MAX_BRIEF_CANDIDATES_SCAN, fail);
  if (
    raw.eligibleCandidates.length + raw.excludedRecords.length >
    coverage.scannedCount
  ) {
    return fail();
  }

  const seenIds = new Set<string>();
  const eligibleCandidates: BriefCandidateItem[] = [];
  for (const item of raw.eligibleCandidates) {
    if (
      !isRecord(item) ||
      !isNonEmptyString(item.id, 120) ||
      seenIds.has(item.id) ||
      !isPositiveInt(item.revision) ||
      !isNonEmptyString(item.title, 400) ||
      typeof item.category !== "string" ||
      !VALID_CATEGORIES.has(item.category) ||
      typeof item.temporalScope !== "string" ||
      !VALID_TEMPORAL_SCOPES.has(item.temporalScope) ||
      !isNullableDateOnly(item.observedDate) ||
      !isBoundedString(item.market, 200) ||
      !isBoundedString(item.language, 200) ||
      !isNonEmptyString(item.sourceLabel, 400) ||
      !isBoundedString(item.summaryExcerpt, 2000) ||
      !isNullableBoundedString(item.suggestedAngle, 2000) ||
      !isNonNegativeInt(item.qualityScore, 100) ||
      typeof item.confidenceTier !== "string" ||
      !VALID_CONFIDENCE_TIERS.has(item.confidenceTier)
    ) {
      return fail();
    }
    if (ef.category && item.category !== ef.category) return fail();
    const safeUrl = sanitizeHttpsUrl(item.sourceUrl, false, fail);
    if (!safeUrl) return fail();
    seenIds.add(item.id);
    eligibleCandidates.push({
      id: item.id,
      revision: item.revision,
      title: cleanText(item.title),
      category: item.category as ResearchCategory,
      temporalScope: item.temporalScope as ResearchTemporalScope,
      observedDate: item.observedDate,
      market: cleanText(item.market),
      language: cleanText(item.language),
      sourceUrl: safeUrl,
      sourceLabel: cleanText(item.sourceLabel),
      summaryExcerpt: cleanText(item.summaryExcerpt),
      suggestedAngle: item.suggestedAngle
        ? cleanText(item.suggestedAngle)
        : null,
      qualityScore: item.qualityScore,
      confidenceTier: item.confidenceTier as ConfidenceTier,
    });
  }

  const excludedRecords: ExcludedBriefCandidate[] = [];
  for (const excl of raw.excludedRecords) {
    if (
      !isRecord(excl) ||
      !isNonEmptyString(excl.id, 120) ||
      seenIds.has(excl.id) ||
      !isPositiveInt(excl.revision) ||
      !isNonEmptyString(excl.title, 400) ||
      typeof excl.category !== "string" ||
      !VALID_CATEGORIES.has(excl.category) ||
      typeof excl.reviewStatus !== "string" ||
      !VALID_REVIEW_STATUSES.has(excl.reviewStatus) ||
      typeof excl.freshness !== "string" ||
      !VALID_FRESHNESS.has(excl.freshness) ||
      !isNonEmptyString(excl.exclusionReason, 1000)
    ) {
      return fail();
    }
    if (ef.category && excl.category !== ef.category) return fail();
    seenIds.add(excl.id);
    excludedRecords.push({
      id: excl.id,
      revision: excl.revision,
      title: cleanText(excl.title),
      category: excl.category as ResearchCategory,
      reviewStatus: excl.reviewStatus as ExcludedBriefCandidate["reviewStatus"],
      freshness: excl.freshness as ExcludedBriefCandidate["freshness"],
      exclusionReason: cleanText(excl.exclusionReason),
    });
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    viewerUserId: raw.viewerUserId,
    checkedAt: raw.checkedAt,
    filters: ef,
    eligibleCandidates,
    excludedRecords,
    coverage,
    briefPolicyNotice: cleanText(raw.briefPolicyNotice),
  };
}

export function parseAndValidateAssembledBrief(
  raw: unknown,
  expectedOrgId: string | null,
  submitted: ResearchBriefDraftState & {
    expectedRevisions: Record<string, number>;
  },
): ScopedAssembledBriefResponse {
  const fail = (): never => {
    throw new Error(getBriefInsightsInvalidMessage("brief_assemble"));
  };
  if (
    !expectedOrgId ||
    !submitted.selectedSourceIds.length ||
    submitted.selectedSourceIds.length > MAX_BRIEF_SELECTED_SOURCES ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.assembledAt) ||
    !isNonEmptyString(raw.topic, 400) ||
    typeof raw.format !== "string" ||
    !VALID_BRIEF_FORMATS.has(raw.format) ||
    raw.format !== submitted.format ||
    !isNonEmptyString(raw.targetAudience, 400) ||
    !isNonEmptyString(raw.goal, 600) ||
    !isNonEmptyString(raw.market, 200) ||
    !isNonEmptyString(raw.language, 200) ||
    !isBoundedString(raw.keyAngle, 2000) ||
    !isNonEmptyString(raw.callToAction, 400) ||
    !isNonEmptyString(raw.markdown, 50_000) ||
    !isNonEmptyString(raw.briefBoundaryNotice, 1000) ||
    !Array.isArray(raw.talkingPoints) ||
    !Array.isArray(raw.citations) ||
    !Array.isArray(raw.missingCoverageCategories) ||
    !Array.isArray(raw.counterSignalsAndAssumptions)
  ) {
    return fail();
  }

  const expectedIds = new Set(submitted.selectedSourceIds);
  if (
    raw.citations.length !== expectedIds.size ||
    raw.talkingPoints.length !== expectedIds.size
  ) {
    return fail();
  }

  const seenCitationIds = new Set<string>();
  const citationRevById = new Map<string, number>();
  const coveredCategories = new Set<string>();
  const citations: AssembledBriefCitation[] = [];

  for (const cit of raw.citations) {
    if (
      !isRecord(cit) ||
      !isNonEmptyString(cit.id, 120) ||
      !expectedIds.has(cit.id) ||
      seenCitationIds.has(cit.id) ||
      !isPositiveInt(cit.revision) ||
      !isNonEmptyString(cit.title, 400) ||
      typeof cit.category !== "string" ||
      !VALID_CATEGORIES.has(cit.category) ||
      !isNullableDateOnly(cit.observedDate) ||
      !isNonEmptyString(cit.sourceLabel, 400) ||
      !isNonNegativeInt(cit.qualityScore, 100) ||
      typeof cit.confidenceTier !== "string" ||
      !VALID_CONFIDENCE_TIERS.has(cit.confidenceTier) ||
      !isBoundedString(cit.talkingPoint, 4000)
    ) {
      return fail();
    }
    const expectedRev = submitted.expectedRevisions[cit.id];
    if (expectedRev !== undefined && cit.revision !== expectedRev) {
      return fail();
    }
    const safeUrl = sanitizeHttpsUrl(cit.sourceUrl, false, fail);
    if (!safeUrl) return fail();
    seenCitationIds.add(cit.id);
    citationRevById.set(cit.id, cit.revision);
    coveredCategories.add(cit.category);
    citations.push({
      id: cit.id,
      revision: cit.revision,
      title: cleanText(cit.title),
      category: cit.category as ResearchCategory,
      observedDate: cit.observedDate,
      sourceUrl: safeUrl,
      sourceLabel: cleanText(cit.sourceLabel),
      qualityScore: cit.qualityScore,
      confidenceTier: cit.confidenceTier as ConfidenceTier,
      talkingPoint: cleanText(cit.talkingPoint),
    });
  }

  const seenTpIds = new Set<string>();
  const talkingPoints: AssembledContentBriefResponse["talkingPoints"] = [];
  for (const tp of raw.talkingPoints) {
    if (
      !isRecord(tp) ||
      !isNonEmptyString(tp.sourceId, 120) ||
      !expectedIds.has(tp.sourceId) ||
      seenTpIds.has(tp.sourceId) ||
      !isPositiveInt(tp.revision) ||
      citationRevById.get(tp.sourceId) !== tp.revision ||
      typeof tp.category !== "string" ||
      !VALID_CATEGORIES.has(tp.category) ||
      !isBoundedString(tp.point, 4000) ||
      !isNonEmptyString(tp.sourceLabel, 400)
    ) {
      return fail();
    }
    seenTpIds.add(tp.sourceId);
    talkingPoints.push({
      sourceId: tp.sourceId,
      revision: tp.revision,
      category: tp.category as ResearchCategory,
      point: cleanText(tp.point),
      sourceLabel: cleanText(tp.sourceLabel),
    });
  }

  const seenMissing = new Set<string>();
  const missingCoverageCategories: ResearchCategory[] = [];
  for (const cat of raw.missingCoverageCategories) {
    if (
      typeof cat !== "string" ||
      !VALID_CATEGORIES.has(cat) ||
      seenMissing.has(cat) ||
      coveredCategories.has(cat)
    ) {
      return fail();
    }
    seenMissing.add(cat);
    missingCoverageCategories.push(cat as ResearchCategory);
  }
  if (
    coveredCategories.size + missingCoverageCategories.length !==
    researchCategories.length
  ) {
    return fail();
  }

  if (raw.counterSignalsAndAssumptions.length > 200) return fail();
  const counterSignalsAndAssumptions: string[] = [];
  for (const note of raw.counterSignalsAndAssumptions) {
    if (!isNonEmptyString(note, 2000)) return fail();
    counterSignalsAndAssumptions.push(cleanText(note));
  }

  const input = researchBriefAssembleSchema.safeParse(submitted);
  if (!input.success) return fail();
  const expected = briefDisplayFields(
    input.data,
    talkingPoints[0]?.point ?? "",
  );
  if (Object.entries(expected).some(([key, value]) => raw[key] !== value))
    return fail();
  const brief: Omit<ScopedAssembledBriefResponse, "markdown"> = {
    organizationId: expectedOrgId,
    assembledAt: raw.assembledAt,
    readOnly: true,
    topic: cleanText(raw.topic),
    format: raw.format as ResearchBriefFormat,
    targetAudience: cleanText(raw.targetAudience),
    goal: cleanText(raw.goal),
    market: cleanText(raw.market),
    language: cleanText(raw.language),
    keyAngle: cleanText(raw.keyAngle),
    callToAction: cleanText(raw.callToAction),
    talkingPoints,
    citations,
    missingCoverageCategories,
    counterSignalsAndAssumptions,
    briefBoundaryNotice: cleanText(raw.briefBoundaryNotice),
  };
  return { ...brief, markdown: briefMarkdown(brief) };
}

export function parseAndValidateStrategyInsights(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchStrategyInsightsFilters,
): ScopedStrategyInsightsResponse {
  const fail = (): never => {
    throw new Error(getBriefInsightsInvalidMessage("strategy_insights"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.strategyInsightsNotice, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.categoryComparison) ||
    !Array.isArray(raw.marketComparison) ||
    !Array.isArray(raw.actionableInsights) ||
    !Array.isArray(raw.gapsAndObjections)
  ) {
    return fail();
  }

  const ef = {
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const coverage = parseCoverage(
    raw.coverage,
    MAX_STRATEGY_INSIGHTS_SCAN,
    fail,
  );

  const s = raw.summary;
  const sumKeys = [
    "totalWorkspaceRecords",
    "activeEligibleRecords",
    "coveredCategoriesCount",
    "corroboratedCategoriesCount",
    "missingCategoriesCount",
    "actionableInsightsCount",
    "distinctManualSources",
  ] as const;
  for (const key of sumKeys) {
    if (!isNonNegativeInt(s[key], 1_000_000)) return fail();
  }
  const totalWorkspaceRecords = s.totalWorkspaceRecords as number;
  const activeEligibleRecords = s.activeEligibleRecords as number;
  const coveredCategoriesCount = s.coveredCategoriesCount as number;
  const corroboratedCategoriesCount = s.corroboratedCategoriesCount as number;
  const missingCategoriesCount = s.missingCategoriesCount as number;
  const actionableInsightsCount = s.actionableInsightsCount as number;
  const distinctManualSources = s.distinctManualSources as number;

  if (
    totalWorkspaceRecords !== coverage.totalWorkspaceRecords ||
    activeEligibleRecords > coverage.scannedCount ||
    distinctManualSources > activeEligibleRecords ||
    coveredCategoriesCount + missingCategoriesCount !==
      researchCategories.length ||
    corroboratedCategoriesCount > coveredCategoriesCount ||
    raw.actionableInsights.length !== actionableInsightsCount ||
    raw.categoryComparison.length !== researchCategories.length
  ) {
    return fail();
  }

  if (
    activeEligibleRecords === 0 &&
    (coveredCategoriesCount !== 0 ||
      corroboratedCategoriesCount !== 0 ||
      missingCategoriesCount !== researchCategories.length ||
      raw.marketComparison.length !== 0 ||
      raw.actionableInsights.length !== 0)
  ) {
    return fail();
  }

  const seenCats = new Set<string>();
  const categoryComparison: CategoryComparisonRow[] = [];
  let activeSum = 0;
  let excludedSum = 0;
  let coveredCheck = 0;
  let corroboratedCheck = 0;
  let missingCheck = 0;

  for (const row of raw.categoryComparison) {
    if (
      !isRecord(row) ||
      typeof row.category !== "string" ||
      !VALID_CATEGORIES.has(row.category) ||
      seenCats.has(row.category) ||
      !isNonNegativeInt(row.activeAcceptedCount, activeEligibleRecords) ||
      !isNonNegativeInt(row.excludedOrUnreviewedCount, coverage.scannedCount) ||
      !isNonNegativeInt(row.distinctManualSources, row.activeAcceptedCount) ||
      typeof row.readiness !== "string" ||
      !VALID_READINESS.has(row.readiness)
    ) {
      return fail();
    }
    const tierValid =
      row.activeAcceptedCount === 0
        ? row.highestConfidenceTier === null && row.averageQualityScore === null
        : typeof row.highestConfidenceTier === "string" &&
          VALID_CONFIDENCE_TIERS.has(row.highestConfidenceTier) &&
          isNonNegativeInt(row.averageQualityScore, 100);
    if (!tierValid) return fail();

    const expectedReadiness: CategoryReadinessStatus =
      row.activeAcceptedCount === 0
        ? "GAP_NO_ACTIVE_EVIDENCE"
        : row.distinctManualSources >= 2
          ? "READY_CORROBORATED"
          : "SINGLE_SOURCE_ONLY";
    if (row.readiness !== expectedReadiness) return fail();

    activeSum += row.activeAcceptedCount;
    excludedSum += row.excludedOrUnreviewedCount;
    if (row.activeAcceptedCount > 0) coveredCheck += 1;
    if (row.readiness === "READY_CORROBORATED") corroboratedCheck += 1;
    if (row.readiness === "GAP_NO_ACTIVE_EVIDENCE") missingCheck += 1;
    seenCats.add(row.category);

    categoryComparison.push({
      category: row.category as ResearchCategory,
      activeAcceptedCount: row.activeAcceptedCount,
      excludedOrUnreviewedCount: row.excludedOrUnreviewedCount,
      distinctManualSources: row.distinctManualSources,
      highestConfidenceTier: row.highestConfidenceTier as ConfidenceTier | null,
      averageQualityScore: row.averageQualityScore as number | null,
      readiness: row.readiness as CategoryReadinessStatus,
    });
  }

  if (
    activeSum !== activeEligibleRecords ||
    activeSum + excludedSum !== coverage.scannedCount ||
    coveredCheck !== coveredCategoriesCount ||
    corroboratedCheck !== corroboratedCategoriesCount ||
    missingCheck !== missingCategoriesCount
  ) {
    return fail();
  }

  const seenMarkets = new Set<string>();
  const marketComparison: MarketComparisonRow[] = [];
  let marketActiveSum = 0;
  for (const m of raw.marketComparison) {
    if (
      !isRecord(m) ||
      !isNonEmptyString(m.market, 200) ||
      seenMarkets.has(m.market) ||
      !isPositiveInt(m.activeAcceptedCount, activeEligibleRecords) ||
      !isNonNegativeInt(m.distinctManualSources, m.activeAcceptedCount) ||
      !Array.isArray(m.coveredCategories) ||
      !Array.isArray(m.missingCategories)
    ) {
      return fail();
    }
    const covSet = new Set<string>();
    const coveredCategories: ResearchCategory[] = [];
    for (const c of m.coveredCategories) {
      if (typeof c !== "string" || !VALID_CATEGORIES.has(c) || covSet.has(c)) {
        return fail();
      }
      covSet.add(c);
      coveredCategories.push(c as ResearchCategory);
    }
    const missSet = new Set<string>();
    const missingCategories: ResearchCategory[] = [];
    for (const c of m.missingCategories) {
      if (
        typeof c !== "string" ||
        !VALID_CATEGORIES.has(c) ||
        covSet.has(c) ||
        missSet.has(c)
      ) {
        return fail();
      }
      missSet.add(c);
      missingCategories.push(c as ResearchCategory);
    }
    if (
      coveredCategories.length + missingCategories.length !==
      researchCategories.length
    ) {
      return fail();
    }
    marketActiveSum += m.activeAcceptedCount;
    seenMarkets.add(m.market);
    marketComparison.push({
      market: cleanText(m.market),
      activeAcceptedCount: m.activeAcceptedCount,
      coveredCategories,
      missingCategories,
      distinctManualSources: m.distinctManualSources,
    });
  }
  if (marketActiveSum !== activeEligibleRecords) return fail();

  const seenInsightIds = new Set<string>();
  const actionableInsights: ActionableStrategyInsightItem[] = [];
  for (const item of raw.actionableInsights) {
    if (
      !isRecord(item) ||
      !isNonEmptyString(item.id, 400) ||
      seenInsightIds.has(item.id) ||
      typeof item.priority !== "string" ||
      !VALID_PRIORITIES.has(item.priority) ||
      typeof item.category !== "string" ||
      !VALID_CATEGORIES.has(item.category) ||
      !isNonEmptyString(item.title, 400) ||
      !isBoundedString(item.actionableMove, 2000) ||
      !isBoundedString(item.rationale, 3000) ||
      !isNonEmptyString(item.corroborationNote, 400) ||
      !Array.isArray(item.counterSignalsAndAssumptions) ||
      item.counterSignalsAndAssumptions.length > 200 ||
      !Array.isArray(item.supportingSources) ||
      item.supportingSources.length < 1 ||
      item.supportingSources.length > MAX_STRATEGY_INSIGHTS_SCAN
    ) {
      return fail();
    }
    const counterSignalsAndAssumptions: string[] = [];
    for (const c of item.counterSignalsAndAssumptions) {
      if (!isNonEmptyString(c, 2000)) return fail();
      counterSignalsAndAssumptions.push(cleanText(c));
    }
    const seenSrcIds = new Set<string>();
    const supportingSources: ActionableStrategyInsightItem["supportingSources"] =
      [];
    for (const src of item.supportingSources) {
      if (
        !isRecord(src) ||
        !isNonEmptyString(src.id, 120) ||
        seenSrcIds.has(src.id) ||
        !isPositiveInt(src.revision) ||
        !isNonEmptyString(src.title, 400) ||
        !isNullableBoundedString(src.sourceLabel, 400) ||
        typeof src.confidenceTier !== "string" ||
        !VALID_CONFIDENCE_TIERS.has(src.confidenceTier) ||
        !isNonNegativeInt(src.qualityScore, 100)
      ) {
        return fail();
      }
      const safeUrl = sanitizeHttpsUrl(src.sourceUrl, true, fail);
      seenSrcIds.add(src.id);
      supportingSources.push({
        id: src.id,
        revision: src.revision,
        title: cleanText(src.title),
        sourceUrl: safeUrl,
        sourceLabel: src.sourceLabel ? cleanText(src.sourceLabel) : null,
        confidenceTier: src.confidenceTier as ConfidenceTier,
        qualityScore: src.qualityScore,
      });
    }
    seenInsightIds.add(item.id);
    actionableInsights.push({
      id: item.id,
      priority: item.priority as ActionableStrategyInsightItem["priority"],
      category: item.category as ResearchCategory,
      title: cleanText(item.title),
      actionableMove: cleanText(item.actionableMove),
      rationale: cleanText(item.rationale),
      corroborationNote: cleanText(item.corroborationNote),
      counterSignalsAndAssumptions,
      supportingSources,
    });
  }

  if (raw.gapsAndObjections.length > 500) return fail();
  const seenGaps = new Set<string>();
  const gapsAndObjections: string[] = [];
  for (const gap of raw.gapsAndObjections) {
    if (!isNonEmptyString(gap, 2000) || seenGaps.has(gap)) return fail();
    seenGaps.add(gap);
    gapsAndObjections.push(cleanText(gap));
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    filters: ef,
    summary: {
      totalWorkspaceRecords,
      activeEligibleRecords,
      coveredCategoriesCount,
      corroboratedCategoriesCount,
      missingCategoriesCount,
      actionableInsightsCount,
      distinctManualSources,
    },
    categoryComparison,
    marketComparison,
    actionableInsights,
    gapsAndObjections,
    coverage,
    strategyInsightsNotice: cleanText(raw.strategyInsightsNotice),
  };
}
