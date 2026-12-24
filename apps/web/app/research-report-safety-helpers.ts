import { researchCategories } from "../../../packages/core/research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "../../../packages/core/research-audience-community";
import {
  CITATION_STATUSES,
  MAX_CITATIONS_SCAN,
  type CitationDomainSummary,
  type CitationHealthStatus,
  type CitationLedgerItem,
  type LinkedStrategyJobCitationRef,
  type ResearchCitationsFilters,
  type ResearchCitationsReportResponse,
  type StrategyLineageDetailView,
  type StrategyLineageSummaryView,
} from "../../../packages/core/research-citations";
import {
  isValidCalendarDateString,
  type ResearchCategory,
  type ResearchTemporalScope,
} from "../../../packages/core/research-explorer";
import {
  CONFIDENCE_TIERS,
  MAX_RESEARCH_QUALITY_SCAN,
  type CategoryQualitySummary,
  type ConfidenceTier,
  type CorroborationClusterSummary,
  type QualityAssessmentItem,
  type ResearchQualityFilters,
  type ResearchQualityReportResponse,
} from "../../../packages/core/research-quality";

export type ResearchReportKind = "citations" | "quality" | "lineage";
export type ReportAccessLossStatus = 401 | 403 | 404;

export interface ScopedCitationsReport extends ResearchCitationsReportResponse {
  organizationId: string;
}

export interface ScopedQualityReport extends ResearchQualityReportResponse {
  organizationId: string;
}

export interface ValidatedLineageDetail extends StrategyLineageDetailView {
  organizationId: string | null;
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
const VALID_CITATION_STATUSES = new Set<string>(CITATION_STATUSES);
const VALID_CONFIDENCE_TIERS = new Set<string>(CONFIDENCE_TIERS);
const VALID_BASES = new Set<string>(["RESEARCH", "ASSUMPTION"]);

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isReportAccessLossStatus(
  status: unknown,
): status is ReportAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getResearchReportErrorMessage(
  kind: ResearchReportKind,
  status: unknown,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 403) {
    return kind === "lineage"
      ? "You do not have access to this strategy lineage detail."
      : kind === "citations"
        ? "You do not have access to this workspace citations report."
        : "You do not have access to this workspace quality assessment.";
  }
  if (status === 404) {
    return kind === "lineage"
      ? "This strategy lineage detail is no longer available."
      : kind === "citations"
        ? "This workspace citations report is no longer available."
        : "This workspace quality assessment is no longer available.";
  }
  return kind === "lineage"
    ? "Could not load strategy lineage details right now. Please try again."
    : kind === "citations"
      ? "Could not load citations report right now. Please try again."
      : "Could not load quality assessment right now. Please try again.";
}

export function getResearchReportInvalidMessage(
  kind: ResearchReportKind,
): string {
  return kind === "lineage"
    ? "Strategy lineage response was invalid and was not displayed."
    : kind === "citations"
      ? "Citations report response was invalid and was not displayed."
      : "Quality assessment response was invalid and was not displayed.";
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

function isNullableIso(value: unknown): value is string | null {
  return value === null || isValidIso(value);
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

function toStringArray(value: unknown, maxLen = 200): string[] | null {
  if (!Array.isArray(value) || value.length > maxLen) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length > 1000) return null;
    out.push(item);
  }
  return out;
}

function sanitizeNullableHttpsUrl(
  value: unknown,
  fail: () => never,
): string | null {
  if (value === null) return null;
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

function parseSelection(
  raw: unknown,
  fail: () => never,
): { categories: string[]; market: string; language: string } | null {
  if (raw === null) return null;
  if (!isRecord(raw)) return fail();
  const categories = toStringArray(raw.categories, 12);
  if (
    !categories ||
    !categories.every((c) => VALID_CATEGORIES.has(c)) ||
    !isBoundedString(raw.market, 200) ||
    !isBoundedString(raw.language, 200)
  ) {
    return fail();
  }
  return {
    categories,
    market: raw.market,
    language: raw.language,
  };
}

function parseStaleSummary(
  raw: unknown,
  fail: () => never,
): StrategyLineageSummaryView["staleSummary"] {
  if (!isRecord(raw)) return fail();
  const intKeys = [
    "capturedSourceCount",
    "citedSourceCount",
    "currentSourceCount",
    "staleExpiredCount",
    "revisedCount",
    "rejectedOrUnreviewedCount",
    "missingSourceCount",
    "workerExcludedCount",
    "recommendationCount",
    "researchBackedCount",
    "assumptionBackedCount",
    "blockedRecommendationCount",
    "driftedRecommendationCount",
  ] as const;
  if (
    !isNonEmptyString(raw.contextStatus, 80) ||
    !isNonEmptyString(raw.liveContextState, 80) ||
    typeof raw.hasStaleOrChangedSources !== "boolean" ||
    typeof raw.hasStaleOrChangedCitedSources !== "boolean" ||
    typeof raw.pointInTimeApprovalPreserved !== "boolean"
  ) {
    return fail();
  }
  for (const key of intKeys) {
    if (!isNonNegativeInt(raw[key], 10_000)) return fail();
  }
  return {
    contextStatus: raw.contextStatus,
    liveContextState: raw.liveContextState,
    hasStaleOrChangedSources: raw.hasStaleOrChangedSources,
    hasStaleOrChangedCitedSources: raw.hasStaleOrChangedCitedSources,
    capturedSourceCount: raw.capturedSourceCount as number,
    citedSourceCount: raw.citedSourceCount as number,
    currentSourceCount: raw.currentSourceCount as number,
    staleExpiredCount: raw.staleExpiredCount as number,
    revisedCount: raw.revisedCount as number,
    rejectedOrUnreviewedCount: raw.rejectedOrUnreviewedCount as number,
    missingSourceCount: raw.missingSourceCount as number,
    workerExcludedCount: raw.workerExcludedCount as number,
    recommendationCount: raw.recommendationCount as number,
    researchBackedCount: raw.researchBackedCount as number,
    assumptionBackedCount: raw.assumptionBackedCount as number,
    blockedRecommendationCount: raw.blockedRecommendationCount as number,
    driftedRecommendationCount: raw.driftedRecommendationCount as number,
    pointInTimeApprovalPreserved: raw.pointInTimeApprovalPreserved,
  };
}

function parseCoverage(
  raw: unknown,
  maxScan: number,
  fail: () => never,
): ResearchCitationsReportResponse["coverage"] {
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
    scopeLabel: raw.scopeLabel,
  };
}

function norm(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function normalizeCitationsFilters(
  filters: ResearchCitationsFilters,
): ResearchCitationsFilters {
  return {
    category: filters.category,
    status: filters.status,
    domain: filters.domain.trim(),
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function normalizeQualityFilters(
  filters: ResearchQualityFilters,
): ResearchQualityFilters {
  return {
    category: filters.category,
    confidenceTier: filters.confidenceTier,
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function parseAndValidateCitationsReport(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchCitationsFilters,
): ScopedCitationsReport {
  const fail = (): never => {
    throw new Error(getResearchReportInvalidMessage("citations"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.traceabilityNotice, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.domainIndex) ||
    !Array.isArray(raw.citations) ||
    !Array.isArray(raw.lineageJobs)
  ) {
    return fail();
  }

  const ef = {
    category: expectedFilters.category || null,
    status: expectedFilters.status || null,
    domain: norm(expectedFilters.domain),
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.category !== ef.category ||
    raw.filters.status !== ef.status ||
    raw.filters.domain !== ef.domain ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const coverage = parseCoverage(raw.coverage, MAX_CITATIONS_SCAN, fail);

  const s = raw.summary;
  const sumKeys = [
    "totalRecords",
    "verifiedActiveCount",
    "needsReviewCount",
    "driftedOrStaleCount",
    "missingCitationCount",
    "distinctDomainsCount",
    "strategyCitedRecordsCount",
    "uncitedEligibleCount",
    "driftedStrategyJobsCount",
  ] as const;
  for (const key of sumKeys) {
    if (!isNonNegativeInt(s[key], MAX_CITATIONS_SCAN)) return fail();
  }
  const totalRecords = s.totalRecords as number;
  const verifiedActiveCount = s.verifiedActiveCount as number;
  const needsReviewCount = s.needsReviewCount as number;
  const driftedOrStaleCount = s.driftedOrStaleCount as number;
  const missingCitationCount = s.missingCitationCount as number;
  const distinctDomainsCount = s.distinctDomainsCount as number;
  const strategyCitedRecordsCount = s.strategyCitedRecordsCount as number;
  const uncitedEligibleCount = s.uncitedEligibleCount as number;
  const driftedStrategyJobsCount = s.driftedStrategyJobsCount as number;

  if (
    verifiedActiveCount +
      needsReviewCount +
      driftedOrStaleCount +
      missingCitationCount !==
      totalRecords ||
    totalRecords > coverage.scannedCount ||
    distinctDomainsCount !== raw.domainIndex.length ||
    uncitedEligibleCount > verifiedActiveCount ||
    strategyCitedRecordsCount > totalRecords ||
    driftedStrategyJobsCount > raw.lineageJobs.length ||
    raw.citations.length > totalRecords ||
    raw.lineageJobs.length > 100
  ) {
    return fail();
  }

  const seenDomains = new Set<string>();
  const domainIndex: CitationDomainSummary[] = [];
  let domainRecordsSum = 0;
  for (const entry of raw.domainIndex) {
    if (
      !isRecord(entry) ||
      !isNonEmptyString(entry.domain, 255) ||
      seenDomains.has(entry.domain) ||
      !isNonNegativeInt(entry.totalRecords, totalRecords) ||
      !isNonNegativeInt(entry.verifiedActiveCount, totalRecords) ||
      !isNonNegativeInt(entry.needsReviewCount, totalRecords) ||
      !isNonNegativeInt(entry.staleOrHistoricalCount, totalRecords) ||
      !isNonNegativeInt(entry.strategyCitedRecordCount, totalRecords) ||
      !isNonNegativeInt(entry.concentrationPercent, 100) ||
      typeof entry.overRelianceWarning !== "boolean"
    ) {
      return fail();
    }
    if (
      entry.verifiedActiveCount +
        entry.needsReviewCount +
        entry.staleOrHistoricalCount >
        entry.totalRecords ||
      entry.strategyCitedRecordCount > entry.totalRecords
    ) {
      return fail();
    }
    domainRecordsSum += entry.totalRecords;
    seenDomains.add(entry.domain);
    domainIndex.push({
      domain: entry.domain,
      totalRecords: entry.totalRecords,
      verifiedActiveCount: entry.verifiedActiveCount,
      needsReviewCount: entry.needsReviewCount,
      staleOrHistoricalCount: entry.staleOrHistoricalCount,
      strategyCitedRecordCount: entry.strategyCitedRecordCount,
      concentrationPercent: entry.concentrationPercent,
      overRelianceWarning: entry.overRelianceWarning,
    });
  }
  if (domainRecordsSum > totalRecords) return fail();

  const seenIds = new Set<string>();
  const citations: CitationLedgerItem[] = [];
  for (const item of raw.citations) {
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
      typeof item.reviewStatus !== "string" ||
      !VALID_REVIEW_STATUSES.has(item.reviewStatus) ||
      typeof item.freshness !== "string" ||
      !VALID_FRESHNESS.has(item.freshness) ||
      !isNullableDateOnly(item.observedDate) ||
      !isBoundedString(item.market, 200) ||
      !isBoundedString(item.language, 200) ||
      !isNullableBoundedString(item.sourceLabel, 400) ||
      !isNullableBoundedString(item.sourceDomain, 255) ||
      !isNullableBoundedString(item.sourceKey, 500) ||
      typeof item.citationStatus !== "string" ||
      !VALID_CITATION_STATUSES.has(item.citationStatus) ||
      !isNonEmptyString(item.statusDetail, 1000) ||
      !isNonNegativeInt(item.strategyReferenceCount, 200) ||
      !Array.isArray(item.linkedStrategyJobs) ||
      item.linkedStrategyJobs.length !== item.strategyReferenceCount
    ) {
      return fail();
    }
    if (ef.status && item.citationStatus !== ef.status) return fail();
    const safeUrl = sanitizeNullableHttpsUrl(item.sourceUrl, fail);
    const seenJobRefs = new Set<string>();
    const linkedStrategyJobs: LinkedStrategyJobCitationRef[] = [];
    for (const ref of item.linkedStrategyJobs) {
      if (!isRecord(ref)) return fail();
      const recIds = toStringArray(ref.recommendationIds);
      if (
        !recIds ||
        !isNonEmptyString(ref.jobId, 120) ||
        seenJobRefs.has(ref.jobId) ||
        !isNonEmptyString(ref.jobStatus, 80) ||
        !isNullableBoundedString(ref.agentState, 80) ||
        !isPositiveInt(ref.capturedRevision) ||
        !isNonEmptyString(ref.capturedStatus, 80)
      ) {
        return fail();
      }
      seenJobRefs.add(ref.jobId);
      linkedStrategyJobs.push({
        jobId: ref.jobId,
        jobStatus: ref.jobStatus,
        agentState: ref.agentState,
        capturedRevision: ref.capturedRevision,
        capturedStatus: ref.capturedStatus,
        recommendationIds: recIds,
      });
    }
    seenIds.add(item.id);
    citations.push({
      id: item.id,
      revision: item.revision,
      title: scrubPersonalDetails(item.title).cleaned,
      category: item.category as ResearchCategory,
      temporalScope: item.temporalScope as ResearchTemporalScope,
      reviewStatus: item.reviewStatus as CitationLedgerItem["reviewStatus"],
      freshness: item.freshness as CitationLedgerItem["freshness"],
      observedDate: item.observedDate,
      market: item.market,
      language: item.language,
      sourceUrl: safeUrl,
      sourceLabel: item.sourceLabel
        ? scrubPersonalDetails(item.sourceLabel).cleaned
        : null,
      sourceDomain: item.sourceDomain,
      sourceKey: item.sourceKey,
      citationStatus: item.citationStatus as CitationHealthStatus,
      statusDetail: scrubPersonalDetails(item.statusDetail).cleaned,
      strategyReferenceCount: item.strategyReferenceCount,
      linkedStrategyJobs,
    });
  }

  const seenJobs = new Set<string>();
  const lineageJobs: StrategyLineageSummaryView[] = [];
  for (const job of raw.lineageJobs) {
    if (
      !isRecord(job) ||
      !isNonEmptyString(job.jobId, 120) ||
      seenJobs.has(job.jobId) ||
      !isNonEmptyString(job.jobStatus, 80) ||
      !isNullableBoundedString(job.agentRunId, 120) ||
      !isNullableBoundedString(job.agentRunState, 80) ||
      !isNullableBoundedString(job.graphVersion, 80) ||
      !isNullableIso(job.reviewedAt) ||
      !isNullableIso(job.capturedAt) ||
      !isValidIso(job.createdAt) ||
      !isNullableIso(job.completedAt) ||
      !isNonNegativeInt(job.capturedSourceCount, 1000) ||
      !isNonNegativeInt(job.staleOrDriftedCount, 1000)
    ) {
      return fail();
    }
    const selection = parseSelection(job.selection, fail);
    const staleSummary = parseStaleSummary(job.staleSummary, fail);
    if (job.staleOrDriftedCount > job.capturedSourceCount) return fail();
    seenJobs.add(job.jobId);
    lineageJobs.push({
      jobId: job.jobId,
      jobStatus: job.jobStatus,
      agentRunId: job.agentRunId,
      agentRunState: job.agentRunState,
      graphVersion: job.graphVersion,
      reviewedAt: job.reviewedAt,
      capturedAt: job.capturedAt,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
      selection,
      staleSummary,
      capturedSourceCount: job.capturedSourceCount,
      staleOrDriftedCount: job.staleOrDriftedCount,
    });
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    filters: ef,
    summary: {
      totalRecords,
      verifiedActiveCount,
      needsReviewCount,
      driftedOrStaleCount,
      missingCitationCount,
      distinctDomainsCount,
      strategyCitedRecordsCount,
      uncitedEligibleCount,
      driftedStrategyJobsCount,
    },
    domainIndex,
    citations,
    lineageJobs,
    coverage,
    traceabilityNotice: raw.traceabilityNotice,
  };
}

export function parseAndValidateQualityReport(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchQualityFilters,
): ScopedQualityReport {
  const fail = (): never => {
    throw new Error(getResearchReportInvalidMessage("quality"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.confidenceBoundaryNotice, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.byCategory) ||
    !Array.isArray(raw.corroborationClusters) ||
    !Array.isArray(raw.items)
  ) {
    return fail();
  }

  const ef = {
    category: expectedFilters.category || null,
    confidenceTier: expectedFilters.confidenceTier || null,
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.category !== ef.category ||
    raw.filters.confidenceTier !== ef.confidenceTier ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const coverage = parseCoverage(raw.coverage, MAX_RESEARCH_QUALITY_SCAN, fail);

  const s = raw.summary;
  const intKeys = [
    "totalEvaluated",
    "highConfidenceCount",
    "mediumConfidenceCount",
    "lowConfidenceCount",
    "insufficientConfidenceCount",
    "strategyEligibleCount",
    "multiSourceCorroboratedTopicsCount",
    "singleSourceOnlyCount",
    "distinctSourceCount",
  ] as const;
  for (const key of intKeys) {
    if (!isNonNegativeInt(s[key], MAX_RESEARCH_QUALITY_SCAN)) return fail();
  }
  const totalEvaluated = s.totalEvaluated as number;
  const highConfidenceCount = s.highConfidenceCount as number;
  const mediumConfidenceCount = s.mediumConfidenceCount as number;
  const lowConfidenceCount = s.lowConfidenceCount as number;
  const insufficientConfidenceCount = s.insufficientConfidenceCount as number;
  const strategyEligibleCount = s.strategyEligibleCount as number;
  const multiSourceCorroboratedTopicsCount =
    s.multiSourceCorroboratedTopicsCount as number;
  const singleSourceOnlyCount = s.singleSourceOnlyCount as number;
  const distinctSourceCount = s.distinctSourceCount as number;

  const avgValid =
    totalEvaluated === 0
      ? s.averageQualityScore === null
      : isNonNegativeInt(s.averageQualityScore, 100);
  if (
    !avgValid ||
    totalEvaluated !== coverage.scannedCount ||
    highConfidenceCount +
      mediumConfidenceCount +
      lowConfidenceCount +
      insufficientConfidenceCount !==
      totalEvaluated ||
    strategyEligibleCount > totalEvaluated ||
    singleSourceOnlyCount > totalEvaluated ||
    distinctSourceCount > totalEvaluated ||
    raw.items.length > totalEvaluated
  ) {
    return fail();
  }

  if (raw.byCategory.length !== researchCategories.length) return fail();
  const seenCats = new Set<string>();
  const byCategory: CategoryQualitySummary[] = [];
  let catSum = 0;
  for (const row of raw.byCategory) {
    if (
      !isRecord(row) ||
      typeof row.category !== "string" ||
      !VALID_CATEGORIES.has(row.category) ||
      seenCats.has(row.category) ||
      !isNonNegativeInt(row.total, totalEvaluated) ||
      !isNonNegativeInt(row.highCount, totalEvaluated) ||
      !isNonNegativeInt(row.mediumCount, totalEvaluated) ||
      !isNonNegativeInt(row.lowCount, totalEvaluated) ||
      !isNonNegativeInt(row.insufficientCount, totalEvaluated) ||
      !isNonNegativeInt(row.distinctSources, totalEvaluated)
    ) {
      return fail();
    }
    const rowAvgValid =
      row.total === 0
        ? row.averageQualityScore === null
        : isNonNegativeInt(row.averageQualityScore, 100);
    if (
      !rowAvgValid ||
      row.highCount + row.mediumCount + row.lowCount + row.insufficientCount !==
        row.total
    ) {
      return fail();
    }
    catSum += row.total;
    seenCats.add(row.category);
    byCategory.push({
      category: row.category as ResearchCategory,
      total: row.total,
      highCount: row.highCount,
      mediumCount: row.mediumCount,
      lowCount: row.lowCount,
      insufficientCount: row.insufficientCount,
      averageQualityScore: row.averageQualityScore as number | null,
      distinctSources: row.distinctSources,
    });
  }
  if (catSum !== totalEvaluated) return fail();

  const seenTopics = new Set<string>();
  const corroborationClusters: CorroborationClusterSummary[] = [];
  for (const cluster of raw.corroborationClusters) {
    if (!isRecord(cluster)) return fail();
    const recordIds = toStringArray(
      cluster.recordIds,
      MAX_RESEARCH_QUALITY_SCAN,
    );
    if (
      !recordIds ||
      !isNonEmptyString(cluster.topicKey, 1000) ||
      seenTopics.has(cluster.topicKey) ||
      typeof cluster.category !== "string" ||
      !VALID_CATEGORIES.has(cluster.category) ||
      !isNonEmptyString(cluster.label, 1000) ||
      !isNonNegativeInt(cluster.acceptedCurrentCount, totalEvaluated) ||
      !isNonNegativeInt(cluster.distinctSourceCount, totalEvaluated) ||
      typeof cluster.multiSourceCorroborated !== "boolean"
    ) {
      return fail();
    }
    seenTopics.add(cluster.topicKey);
    corroborationClusters.push({
      topicKey: cluster.topicKey,
      category: cluster.category as ResearchCategory,
      label: scrubPersonalDetails(cluster.label).cleaned,
      acceptedCurrentCount: cluster.acceptedCurrentCount,
      distinctSourceCount: cluster.distinctSourceCount,
      multiSourceCorroborated: cluster.multiSourceCorroborated,
      recordIds,
    });
  }

  const seenIds = new Set<string>();
  const items: QualityAssessmentItem[] = [];
  for (const item of raw.items) {
    if (!isRecord(item)) return fail();
    const missingCriteria = toStringArray(item.missingCriteria, 100);
    const warnings = toStringArray(item.warnings, 100);
    if (
      !missingCriteria ||
      !warnings ||
      !isNonEmptyString(item.id, 120) ||
      seenIds.has(item.id) ||
      !isPositiveInt(item.revision) ||
      !isNonEmptyString(item.title, 400) ||
      typeof item.category !== "string" ||
      !VALID_CATEGORIES.has(item.category) ||
      typeof item.temporalScope !== "string" ||
      !VALID_TEMPORAL_SCOPES.has(item.temporalScope) ||
      typeof item.reviewStatus !== "string" ||
      !VALID_REVIEW_STATUSES.has(item.reviewStatus) ||
      typeof item.freshness !== "string" ||
      !VALID_FRESHNESS.has(item.freshness) ||
      typeof item.eligibleForStrategy !== "boolean" ||
      !isNullableDateOnly(item.observedDate) ||
      !(item.ageDays === null || isNonNegativeInt(item.ageDays, 100_000)) ||
      !isBoundedString(item.market, 200) ||
      !isBoundedString(item.language, 200) ||
      !isNullableBoundedString(item.sourceLabel, 400) ||
      !isNullableBoundedString(item.sourceKey, 500) ||
      !isNullableBoundedString(item.topicKey, 1000) ||
      !isNonNegativeInt(item.distinctCorroboratingSources, 1000) ||
      typeof item.hasStructuredInsight !== "boolean" ||
      typeof item.hasAssumptions !== "boolean" ||
      !isNonNegativeInt(item.qualityScore, 100) ||
      typeof item.confidenceTier !== "string" ||
      !VALID_CONFIDENCE_TIERS.has(item.confidenceTier) ||
      !isRecord(item.breakdown)
    ) {
      return fail();
    }
    if (ef.confidenceTier && item.confidenceTier !== ef.confidenceTier)
      return fail();
    const b = item.breakdown;
    if (
      !isNonNegativeInt(b.reviewAcceptedScore, 25) ||
      !isNonNegativeInt(b.provenanceScore, 20) ||
      !isNonNegativeInt(b.recencyScore, 20) ||
      !isNonNegativeInt(b.structuredInsightScore, 20) ||
      !isNonNegativeInt(b.corroborationScore, 15) ||
      Math.min(
        100,
        b.reviewAcceptedScore +
          b.provenanceScore +
          b.recencyScore +
          b.structuredInsightScore +
          b.corroborationScore,
      ) !== item.qualityScore
    ) {
      return fail();
    }
    const safeUrl = sanitizeNullableHttpsUrl(item.sourceUrl, fail);
    seenIds.add(item.id);
    items.push({
      id: item.id,
      revision: item.revision,
      title: scrubPersonalDetails(item.title).cleaned,
      category: item.category as ResearchCategory,
      temporalScope: item.temporalScope as ResearchTemporalScope,
      reviewStatus: item.reviewStatus as QualityAssessmentItem["reviewStatus"],
      freshness: item.freshness as QualityAssessmentItem["freshness"],
      eligibleForStrategy: item.eligibleForStrategy,
      observedDate: item.observedDate,
      ageDays: item.ageDays as number | null,
      market: item.market,
      language: item.language,
      sourceUrl: safeUrl,
      sourceLabel: item.sourceLabel
        ? scrubPersonalDetails(item.sourceLabel).cleaned
        : null,
      sourceKey: item.sourceKey,
      topicKey: item.topicKey,
      distinctCorroboratingSources: item.distinctCorroboratingSources,
      hasStructuredInsight: item.hasStructuredInsight,
      hasAssumptions: item.hasAssumptions,
      qualityScore: item.qualityScore,
      confidenceTier: item.confidenceTier as ConfidenceTier,
      breakdown: {
        reviewAcceptedScore: b.reviewAcceptedScore,
        provenanceScore: b.provenanceScore,
        recencyScore: b.recencyScore,
        structuredInsightScore: b.structuredInsightScore,
        corroborationScore: b.corroborationScore,
      },
      missingCriteria: missingCriteria.map(
        (text) => scrubPersonalDetails(text).cleaned,
      ),
      warnings: warnings.map((text) => scrubPersonalDetails(text).cleaned),
    });
  }

  if (ef.confidenceTier) {
    const expectedTierCount =
      ef.confidenceTier === "HIGH"
        ? highConfidenceCount
        : ef.confidenceTier === "MEDIUM"
          ? mediumConfidenceCount
          : ef.confidenceTier === "LOW"
            ? lowConfidenceCount
            : insufficientConfidenceCount;
    if (items.length !== expectedTierCount) return fail();
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    filters: ef,
    summary: {
      totalEvaluated,
      highConfidenceCount,
      mediumConfidenceCount,
      lowConfidenceCount,
      insufficientConfidenceCount,
      averageQualityScore: s.averageQualityScore as number | null,
      strategyEligibleCount,
      multiSourceCorroboratedTopicsCount,
      singleSourceOnlyCount,
      distinctSourceCount,
    },
    byCategory,
    corroborationClusters,
    items,
    coverage,
    confidenceBoundaryNotice: raw.confidenceBoundaryNotice,
  };
}

/**
 * Validates GET /research/strategy-lineage/:jobId before rendering.
 * Note: current apps/api/src/research-lineage.ts does not emit organizationId;
 * when present, a mismatch fails closed immediately.
 */
export function parseAndValidateLineageDetail(
  raw: unknown,
  expectedOrgId: string | null,
  expectedJobId: string,
): ValidatedLineageDetail {
  const fail = (): never => {
    throw new Error(getResearchReportInvalidMessage("lineage"));
  };
  if (
    !expectedOrgId ||
    !expectedJobId ||
    !isRecord(raw) ||
    raw.readOnly !== true ||
    raw.jobId !== expectedJobId ||
    !isNonEmptyString(raw.notice, 1000) ||
    !isNonEmptyString(raw.jobStatus, 80) ||
    !isNullableBoundedString(raw.agentRunId, 120) ||
    !isNullableBoundedString(raw.agentRunState, 80) ||
    !isNullableBoundedString(raw.graphVersion, 80) ||
    !isNullableIso(raw.reviewedAt) ||
    !isNullableIso(raw.sourceApprovalRevalidatedAt) ||
    !isNullableIso(raw.capturedAt) ||
    !isValidIso(raw.checkedAt) ||
    !isValidIso(raw.createdAt) ||
    !isNullableIso(raw.completedAt) ||
    !Array.isArray(raw.capturedSources) ||
    raw.capturedSources.length > 100 ||
    !Array.isArray(raw.recommendations) ||
    raw.recommendations.length > 100
  ) {
    return fail();
  }
  if (
    raw.organizationId !== undefined &&
    raw.organizationId !== expectedOrgId
  ) {
    return fail();
  }

  const selection = parseSelection(raw.selection, fail);
  const staleSummary = parseStaleSummary(raw.staleSummary, fail);

  const seenSources = new Set<string>();
  const capturedSources: StrategyLineageDetailView["capturedSources"] = [];
  for (const source of raw.capturedSources) {
    if (
      !isRecord(source) ||
      !isNonEmptyString(source.sourceId, 120) ||
      seenSources.has(source.sourceId) ||
      !isPositiveInt(source.capturedRevision) ||
      !isNonEmptyString(source.title, 400) ||
      typeof source.category !== "string" ||
      !VALID_CATEGORIES.has(source.category) ||
      typeof source.temporalScope !== "string" ||
      !VALID_TEMPORAL_SCOPES.has(source.temporalScope) ||
      !isNullableBoundedString(source.sourceLabel, 400) ||
      typeof source.excludedAtExecution !== "boolean" ||
      !isNullableBoundedString(source.executionExclusionReason, 100) ||
      !isNonEmptyString(source.liveStatus, 80) ||
      typeof source.isLiveCurrent !== "boolean" ||
      !(source.liveRevision === null || isPositiveInt(source.liveRevision)) ||
      !isNonEmptyString(source.liveReason, 600)
    ) {
      return fail();
    }
    const safeUrl = sanitizeNullableHttpsUrl(source.sourceUrl, fail);
    seenSources.add(source.sourceId);
    capturedSources.push({
      sourceId: source.sourceId,
      capturedRevision: source.capturedRevision,
      title: scrubPersonalDetails(source.title).cleaned,
      category: source.category,
      temporalScope: source.temporalScope,
      sourceLabel: source.sourceLabel
        ? scrubPersonalDetails(source.sourceLabel).cleaned
        : null,
      sourceUrl: safeUrl,
      excludedAtExecution: source.excludedAtExecution,
      executionExclusionReason: source.executionExclusionReason,
      liveStatus: source.liveStatus,
      isLiveCurrent: source.isLiveCurrent,
      liveRevision: source.liveRevision as number | null,
      liveReason: scrubPersonalDetails(source.liveReason).cleaned,
    });
  }

  const seenRecs = new Set<string>();
  const recommendations: StrategyLineageDetailView["recommendations"] = [];
  for (const rec of raw.recommendations) {
    if (!isRecord(rec)) return fail();
    const issues = toStringArray(rec.issues, 50);
    if (
      !issues ||
      !isNonEmptyString(rec.id, 120) ||
      seenRecs.has(rec.id) ||
      !isBoundedString(rec.recommendationSummary, 1000) ||
      typeof rec.basis !== "string" ||
      !VALID_BASES.has(rec.basis) ||
      !isBoundedString(rec.assumption, 1000) ||
      !isNullableBoundedString(rec.historicalCitationStatus, 80) ||
      !isNonEmptyString(rec.snapshotCheckStatus, 80) ||
      !isNonEmptyString(rec.liveLineageStatus, 80) ||
      !Array.isArray(rec.references) ||
      rec.references.length > 50
    ) {
      return fail();
    }
    const references: StrategyLineageDetailView["recommendations"][number]["references"] =
      [];
    for (const ref of rec.references) {
      if (
        !isRecord(ref) ||
        !isNonEmptyString(ref.sourceId, 120) ||
        !isPositiveInt(ref.citedRevision) ||
        !(
          ref.capturedRevision === null || isPositiveInt(ref.capturedRevision)
        ) ||
        typeof ref.revisionMatched !== "boolean" ||
        typeof ref.excerptMatched !== "boolean" ||
        !isNullableBoundedString(ref.quotedExcerpt, 1000) ||
        !isNullableBoundedString(ref.sourceLabel, 400) ||
        typeof ref.excludedAtExecution !== "boolean" ||
        !isNonEmptyString(ref.liveStatus, 80) ||
        typeof ref.isLiveCurrent !== "boolean"
      ) {
        return fail();
      }
      const safeUrl = sanitizeNullableHttpsUrl(ref.sourceUrl, fail);
      references.push({
        sourceId: ref.sourceId,
        citedRevision: ref.citedRevision,
        capturedRevision: ref.capturedRevision as number | null,
        revisionMatched: ref.revisionMatched,
        excerptMatched: ref.excerptMatched,
        quotedExcerpt: ref.quotedExcerpt
          ? scrubPersonalDetails(ref.quotedExcerpt).cleaned
          : null,
        sourceLabel: ref.sourceLabel
          ? scrubPersonalDetails(ref.sourceLabel).cleaned
          : null,
        sourceUrl: safeUrl,
        excludedAtExecution: ref.excludedAtExecution,
        liveStatus: ref.liveStatus,
        isLiveCurrent: ref.isLiveCurrent,
      });
    }
    seenRecs.add(rec.id);
    recommendations.push({
      id: rec.id,
      recommendationSummary: scrubPersonalDetails(rec.recommendationSummary)
        .cleaned,
      basis: rec.basis as "RESEARCH" | "ASSUMPTION",
      assumption: scrubPersonalDetails(rec.assumption).cleaned,
      historicalCitationStatus: rec.historicalCitationStatus,
      snapshotCheckStatus: rec.snapshotCheckStatus,
      issues,
      liveLineageStatus: rec.liveLineageStatus,
      references,
    });
  }

  return {
    organizationId:
      typeof raw.organizationId === "string" ? raw.organizationId : null,
    readOnly: true,
    notice: raw.notice,
    jobId: raw.jobId,
    jobStatus: raw.jobStatus,
    agentRunId: raw.agentRunId,
    agentRunState: raw.agentRunState,
    graphVersion: raw.graphVersion,
    reviewedAt: raw.reviewedAt,
    sourceApprovalRevalidatedAt: raw.sourceApprovalRevalidatedAt,
    capturedAt: raw.capturedAt,
    checkedAt: raw.checkedAt,
    selection,
    staleSummary,
    capturedSources,
    recommendations,
    createdAt: raw.createdAt,
    completedAt: raw.completedAt,
  };
}
