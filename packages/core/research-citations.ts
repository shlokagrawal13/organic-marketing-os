import { z } from "zod";
import { researchCategories } from "./research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "./research-audience-community";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchCategory,
  type ResearchTemporalScope,
} from "./research-explorer";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const MAX_CITATIONS_SCAN = 1000;

export const CITATION_STATUSES = [
  "VERIFIED_ACTIVE",
  "NEEDS_REVIEW",
  "DRIFTED_OR_STALE",
  "MISSING_CITATION",
] as const;

export type CitationHealthStatus = (typeof CITATION_STATUSES)[number];

export interface ResearchCitationsFilters {
  category: ResearchCategory | "";
  status: CitationHealthStatus | "";
  domain: string;
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_RESEARCH_CITATIONS_FILTERS: ResearchCitationsFilters = {
  category: "",
  status: "",
  domain: "",
  market: "",
  language: "",
  observedFrom: "",
  observedTo: "",
};

const optionalTrimmedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .transform((value) => (value ? value : undefined));

const optionalCalendarDate = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined))
  .refine(
    (value) => value === undefined || isValidCalendarDateString(value),
    "Use a real Gregorian calendar date in YYYY-MM-DD format.",
  );

const optionalCategory = z
  .union([z.literal(""), z.enum(researchCategories)])
  .optional()
  .transform((value) => (value ? value : undefined));

const optionalStatus = z
  .union([z.literal(""), z.enum(CITATION_STATUSES)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchCitationsQuerySchema = z
  .object({
    category: optionalCategory,
    status: optionalStatus,
    domain: optionalTrimmedText(120),
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.observedFrom &&
      val.observedTo &&
      val.observedFrom > val.observedTo
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["observedFrom"],
        message: "Start observation date cannot be later than end date.",
      });
    }
  });

export type ResearchCitationsQuery = z.infer<
  typeof researchCitationsQuerySchema
>;

export function buildResearchCitationsQueryString(
  filters: ResearchCitationsFilters,
): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.status) params.set("status", filters.status);
  if (filters.domain.trim()) params.set("domain", filters.domain.trim());
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface LinkedStrategyJobCitationRef {
  jobId: string;
  jobStatus: string;
  agentState: string | null;
  capturedRevision: number;
  capturedStatus: string;
  recommendationIds: string[];
}

export interface CitationLedgerItem {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  observedDate: string | null;
  market: string;
  language: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceDomain: string | null;
  sourceKey: string | null;
  citationStatus: CitationHealthStatus;
  statusDetail: string;
  strategyReferenceCount: number;
  linkedStrategyJobs: LinkedStrategyJobCitationRef[];
}

export interface CitationDomainSummary {
  domain: string;
  totalRecords: number;
  verifiedActiveCount: number;
  needsReviewCount: number;
  staleOrHistoricalCount: number;
  strategyCitedRecordCount: number;
  concentrationPercent: number;
  overRelianceWarning: boolean;
}

/** Browser-safe view of strategy lineage item matching RESEARCH-01J response without node:crypto. */
export interface StrategyLineageSummaryView {
  jobId: string;
  jobStatus: string;
  agentRunId: string | null;
  agentRunState: string | null;
  graphVersion: string | null;
  reviewedAt: string | null;
  capturedAt: string | null;
  createdAt: string;
  completedAt: string | null;
  selection: { categories: string[]; market: string; language: string } | null;
  staleSummary: {
    contextStatus: string;
    liveContextState: string;
    hasStaleOrChangedSources: boolean;
    hasStaleOrChangedCitedSources: boolean;
    capturedSourceCount: number;
    citedSourceCount: number;
    currentSourceCount: number;
    staleExpiredCount: number;
    revisedCount: number;
    rejectedOrUnreviewedCount: number;
    missingSourceCount: number;
    workerExcludedCount: number;
    recommendationCount: number;
    researchBackedCount: number;
    assumptionBackedCount: number;
    blockedRecommendationCount: number;
    driftedRecommendationCount: number;
    pointInTimeApprovalPreserved: boolean;
  };
  capturedSourceCount: number;
  staleOrDriftedCount: number;
}

export interface StrategyLineageDetailView {
  readOnly: true;
  notice: string;
  jobId: string;
  jobStatus: string;
  agentRunId: string | null;
  agentRunState: string | null;
  graphVersion: string | null;
  reviewedAt: string | null;
  sourceApprovalRevalidatedAt: string | null;
  capturedAt: string | null;
  checkedAt: string;
  selection: { categories: string[]; market: string; language: string } | null;
  staleSummary: StrategyLineageSummaryView["staleSummary"];
  capturedSources: Array<{
    sourceId: string;
    capturedRevision: number;
    title: string;
    category: string;
    temporalScope: string;
    sourceLabel: string | null;
    sourceUrl: string | null;
    excludedAtExecution: boolean;
    executionExclusionReason: string | null;
    liveStatus: string;
    isLiveCurrent: boolean;
    liveRevision: number | null;
    liveReason: string;
  }>;
  recommendations: Array<{
    id: string;
    recommendationSummary: string;
    basis: "RESEARCH" | "ASSUMPTION";
    assumption: string;
    historicalCitationStatus: string | null;
    snapshotCheckStatus: string;
    issues: string[];
    liveLineageStatus: string;
    references: Array<{
      sourceId: string;
      citedRevision: number;
      capturedRevision: number | null;
      revisionMatched: boolean;
      excerptMatched: boolean;
      quotedExcerpt: string | null;
      sourceLabel: string | null;
      sourceUrl: string | null;
      excludedAtExecution: boolean;
      liveStatus: string;
      isLiveCurrent: boolean;
    }>;
  }>;
  createdAt: string;
  completedAt: string | null;
}

export interface ResearchCitationsReportResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    category: ResearchCategory | null;
    status: CitationHealthStatus | null;
    domain: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    totalRecords: number;
    verifiedActiveCount: number;
    needsReviewCount: number;
    driftedOrStaleCount: number;
    missingCitationCount: number;
    distinctDomainsCount: number;
    strategyCitedRecordsCount: number;
    uncitedEligibleCount: number;
    driftedStrategyJobsCount: number;
  };
  domainIndex: CitationDomainSummary[];
  citations: CitationLedgerItem[];
  lineageJobs: StrategyLineageSummaryView[];
  coverage: {
    totalWorkspaceRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  traceabilityNotice: string;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function extractDomainFromSafeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function buildWorkspaceCitationReport(params: {
  filters: ResearchCitationsReportResponse["filters"];
  now?: Date;
  totalWorkspaceRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
  sourceJobRefsByRecordId: Map<string, LinkedStrategyJobCitationRef[]>;
  lineageJobs: StrategyLineageSummaryView[];
}): ResearchCitationsReportResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_CITATIONS_SCAN;
  const domainFilter = params.filters.domain?.toLowerCase() ?? null;

  const allCitations: CitationLedgerItem[] = params.rows.map((row) => {
    const view = evaluateResearchRecordView(row, now);
    const observedIso = toIsoOrNull(view.observedAt);
    const observedDate = observedIso ? observedIso.slice(0, 10) : null;
    const scrubbedUrl = scrubHttpsUrlDetailed(view.sourceUrl).url;
    const scrubbedLabel = view.sourceLabel
      ? scrubPersonalDetails(view.sourceLabel.trim()).cleaned
      : null;
    const scrubbedTitle = scrubPersonalDetails(view.title.trim()).cleaned;
    const sourceDomain = extractDomainFromSafeUrl(scrubbedUrl);
    const { sourceKey } = canonicalTrendSourceIdentity(
      scrubbedUrl,
      scrubbedLabel,
    );

    let citationStatus: CitationHealthStatus;
    let statusDetail: string;
    if (!scrubbedUrl || !scrubbedLabel || !view.authorizedSource) {
      citationStatus = "MISSING_CITATION";
      statusDetail =
        "Valid HTTPS URL, source label, and source authorization are required for traceability.";
    } else if (view.reviewStatus !== "ACCEPTED") {
      citationStatus = "NEEDS_REVIEW";
      statusDetail =
        view.reviewStatus === "REJECTED"
          ? "Rejected by reviewer; excluded from strategy generation."
          : "Awaiting team review acceptance.";
    } else if (
      view.freshness !== "CURRENT" ||
      view.temporalScope === "HISTORICAL" ||
      view.temporalScope === "EXPIRED"
    ) {
      citationStatus = "DRIFTED_OR_STALE";
      statusDetail = view.freshnessReason;
    } else {
      citationStatus = "VERIFIED_ACTIVE";
      statusDetail = "Verified HTTPS reference, accepted and current.";
    }

    const linkedJobs = params.sourceJobRefsByRecordId.get(view.id) ?? [];

    return {
      id: view.id,
      revision: view.revision,
      title: scrubbedTitle,
      category: view.category,
      temporalScope: view.temporalScope,
      reviewStatus: view.reviewStatus,
      freshness: view.freshness,
      observedDate,
      market: view.market,
      language: view.language,
      sourceUrl: scrubbedUrl,
      sourceLabel: scrubbedLabel,
      sourceDomain,
      sourceKey,
      citationStatus,
      statusDetail,
      strategyReferenceCount: linkedJobs.length,
      linkedStrategyJobs: linkedJobs,
    };
  });

  const domainFiltered = domainFilter
    ? allCitations.filter((item) => item.sourceDomain?.includes(domainFilter))
    : allCitations;

  const filteredCitations = params.filters.status
    ? domainFiltered.filter(
        (item) => item.citationStatus === params.filters.status,
      )
    : domainFiltered;

  // Build domain concentration index over all matching SQL records (pre-status filter)
  const domainMap = new Map<
    string,
    {
      total: number;
      active: number;
      review: number;
      stale: number;
      cited: number;
    }
  >();
  let totalWithDomain = 0;

  for (const c of domainFiltered) {
    if (!c.sourceDomain) continue;
    totalWithDomain++;
    const bucket = domainMap.get(c.sourceDomain) ?? {
      total: 0,
      active: 0,
      review: 0,
      stale: 0,
      cited: 0,
    };
    bucket.total++;
    if (c.citationStatus === "VERIFIED_ACTIVE") bucket.active++;
    if (c.citationStatus === "NEEDS_REVIEW") bucket.review++;
    if (c.citationStatus === "DRIFTED_OR_STALE") bucket.stale++;
    if (c.strategyReferenceCount > 0) bucket.cited++;
    domainMap.set(c.sourceDomain, bucket);
  }

  const domainIndex: CitationDomainSummary[] = [...domainMap.entries()]
    .map(([domain, counts]) => {
      const pct = totalWithDomain
        ? Math.round((counts.total / totalWithDomain) * 100)
        : 0;
      return {
        domain,
        totalRecords: counts.total,
        verifiedActiveCount: counts.active,
        needsReviewCount: counts.review,
        staleOrHistoricalCount: counts.stale,
        strategyCitedRecordCount: counts.cited,
        concentrationPercent: pct,
        overRelianceWarning: totalWithDomain >= 3 && pct > 40,
      };
    })
    .sort((a, b) => {
      if (b.totalRecords !== a.totalRecords) {
        return b.totalRecords - a.totalRecords;
      }
      return a.domain.localeCompare(b.domain);
    });

  let verifiedActiveCount = 0;
  let needsReviewCount = 0;
  let driftedOrStaleCount = 0;
  let missingCitationCount = 0;
  let strategyCitedRecordsCount = 0;
  let uncitedEligibleCount = 0;

  for (const c of domainFiltered) {
    if (c.strategyReferenceCount > 0) strategyCitedRecordsCount++;
    switch (c.citationStatus) {
      case "VERIFIED_ACTIVE":
        verifiedActiveCount++;
        if (c.strategyReferenceCount === 0) uncitedEligibleCount++;
        break;
      case "NEEDS_REVIEW":
        needsReviewCount++;
        break;
      case "DRIFTED_OR_STALE":
        driftedOrStaleCount++;
        break;
      case "MISSING_CITATION":
        missingCitationCount++;
        break;
    }
  }

  const driftedStrategyJobsCount = params.lineageJobs.filter(
    (job) =>
      job.staleOrDriftedCount > 0 || job.staleSummary.hasStaleOrChangedSources,
  ).length;

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching citation records (max ${scanLimit}); older records are excluded.`
    : `Evaluated citations across ${params.rows.length} matching records (${params.totalWorkspaceRecords} total in workspace) and recent ${params.lineageJobs.length} strategy runs.`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters: params.filters,
    summary: {
      totalRecords: domainFiltered.length,
      verifiedActiveCount,
      needsReviewCount,
      driftedOrStaleCount,
      missingCitationCount,
      distinctDomainsCount: domainIndex.length,
      strategyCitedRecordsCount,
      uncitedEligibleCount,
      driftedStrategyJobsCount,
    },
    domainIndex,
    citations: filteredCitations,
    lineageJobs: params.lineageJobs,
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    traceabilityNotice:
      "Citation ledger links workspace observations to captured strategy recommendation revisions and live drift states without exposing creator/reviewer IDs, raw credentials, or sensitive query parameters.",
  };
}
