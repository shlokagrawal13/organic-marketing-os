import {
  AUDIENCE_COMMUNITY_CATEGORIES,
  COMMUNITY_SIGNALS,
  MAX_AUDIENCE_COMMUNITY_SCAN,
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
  type AudienceCommunityBucket,
  type AudienceCommunityCategory,
  type AudienceCommunityFaqIdea,
  type PrivacySafeEvidenceRef,
  type RecurringQaGroup,
  type ResearchAudienceCommunityFilters,
  type ResearchAudienceCommunityResponse,
} from "../../../packages/core/research-audience-community";
import {
  MAX_COMPETITOR_COMPARISON_SCAN,
  type CompetitorIsolationBucket,
  type CompetitorObservationItem,
  type CompetitorSubjectColumn,
  type CompetitorThemeComparisonRow,
  type ResearchCompetitorComparisonResponse,
  type ResearchCompetitorFilters,
} from "../../../packages/core/research-competitors";
import {
  isValidCalendarDateString,
  type ResearchTemporalScope,
} from "../../../packages/core/research-explorer";
import {
  MAX_SEARCH_PLANNER_SCAN,
  SEARCH_INTENTS,
  type ResearchSearchPlannerFilters,
  type ResearchSearchPlannerResponse,
  type SearchFaqOpportunity,
  type SearchIntentSummary,
  type SearchIntentType,
  type SearchIsolationBucket,
  type SearchObservationItem,
  type SearchQueryPlanGroup,
} from "../../../packages/core/research-search-planner";

export type ResearchIntelligenceSurfaceKind =
  "competitors" | "search_planner" | "audience_community" | "trends";

export type AccessLossStatus = 401 | 403 | 404;

export interface ScopedCompetitorComparisonResponse extends ResearchCompetitorComparisonResponse {
  organizationId: string;
}

export interface ScopedSearchPlannerResponse extends ResearchSearchPlannerResponse {
  organizationId: string;
}

export interface ScopedAudienceCommunityResponse extends ResearchAudienceCommunityResponse {
  organizationId: string;
}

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
const VALID_COMPETITOR_BUCKETS = new Set<string>([
  "COMPARABLE",
  "UNREVIEWED_OR_REJECTED",
  "UNAUTHORIZED_OR_INCOMPLETE",
  "HISTORICAL",
  "STALE_OR_EXPIRED",
]);
const VALID_SEARCH_BUCKETS = new Set<string>([
  "PLANNABLE",
  "UNREVIEWED_OR_REJECTED",
  "HISTORICAL",
  "STALE_OR_INCOMPLETE",
]);
const VALID_SEARCH_INTENTS = new Set<string>(SEARCH_INTENTS);
const VALID_AC_CATEGORIES = new Set<string>(AUDIENCE_COMMUNITY_CATEGORIES);
const VALID_AC_SIGNALS = new Set<string>(COMMUNITY_SIGNALS);
const VALID_AC_BUCKETS = new Set<string>([
  "COMPARABLE",
  "UNREVIEWED_OR_REJECTED",
  "HISTORICAL",
  "STALE_OR_INCOMPLETE",
]);
const VALID_QA_KINDS = new Set<string>(["QUESTION", "OBJECTION", "NEED"]);

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isAccessLossStatus(
  status: unknown,
): status is AccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getResearchIntelligenceErrorMessage(
  kind: ResearchIntelligenceSurfaceKind,
  status: unknown,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (kind === "trends") {
    if (status === 404) return "Workspace not found.";
    if (status === 403)
      return "Trend review is unavailable for this workspace.";
    return "Cannot connect. Please try again.";
  }
  if (status === 403) {
    return kind === "competitors"
      ? "You do not have access to this workspace competitor comparison."
      : kind === "search_planner"
        ? "You do not have access to this workspace search planner."
        : "You do not have access to this workspace audience & community Q&A view.";
  }
  if (status === 404) {
    return kind === "competitors"
      ? "This workspace competitor comparison is no longer available."
      : kind === "search_planner"
        ? "This workspace search planner is no longer available."
        : "This workspace audience & community Q&A view is no longer available.";
  }
  return kind === "competitors"
    ? "Could not load competitor comparison right now. Please try again."
    : kind === "search_planner"
      ? "Could not load search planner right now. Please try again."
      : "Could not load audience & community Q&A right now. Please try again.";
}

export function getResearchIntelligenceInvalidMessage(
  kind: ResearchIntelligenceSurfaceKind,
): string {
  if (kind === "trends")
    return "Trend results could not be verified. Please try again.";
  return kind === "competitors"
    ? "Competitor comparison response was invalid and was not displayed."
    : kind === "search_planner"
      ? "Search planner response was invalid and was not displayed."
      : "Audience & community Q&A response was invalid and was not displayed.";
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

function norm(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanText(value: string): string {
  return scrubPersonalDetails(value).cleaned;
}

function cleanNullableText(value: string | null): string | null {
  return value === null ? null : cleanText(value);
}

function parseCleanStringArray(
  value: unknown,
  maxItems: number,
  maxLen: number,
  fail: () => never,
): string[] {
  if (!Array.isArray(value) || value.length > maxItems) return fail();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length > maxLen) return fail();
    out.push(cleanText(item));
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

function parseBaseCoverage(
  raw: unknown,
  categoryKey:
    "totalCompetitorRecords" | "totalSearchRecords" | "totalCategoryRecords",
  maxScan: number,
  fail: () => never,
): {
  totalWorkspaceRecords: number;
  categoryTotal: number;
  totalSqlMatches: number;
  scannedCount: number;
  scanLimit: number;
  scanWindowTruncated: boolean;
  scopeLabel: string;
} {
  if (!isRecord(raw)) return fail();
  const catTotal = raw[categoryKey];
  if (
    !isNonNegativeInt(raw.totalWorkspaceRecords) ||
    !isNonNegativeInt(catTotal) ||
    !isNonNegativeInt(raw.totalSqlMatches) ||
    !isNonNegativeInt(raw.scannedCount, maxScan) ||
    !isPositiveInt(raw.scanLimit, maxScan) ||
    typeof raw.scanWindowTruncated !== "boolean" ||
    !isNonEmptyString(raw.scopeLabel, 600)
  ) {
    return fail();
  }
  if (
    catTotal > raw.totalWorkspaceRecords ||
    raw.totalSqlMatches > catTotal ||
    raw.scannedCount > raw.scanLimit ||
    raw.scannedCount > raw.totalSqlMatches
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
    categoryTotal: catTotal,
    totalSqlMatches: raw.totalSqlMatches,
    scannedCount: raw.scannedCount,
    scanLimit: raw.scanLimit,
    scanWindowTruncated: raw.scanWindowTruncated,
    scopeLabel: cleanText(raw.scopeLabel),
  };
}

export function normalizeCompetitorFilters(
  filters: ResearchCompetitorFilters,
): ResearchCompetitorFilters {
  return {
    subject: filters.subject.trim(),
    theme: filters.theme.trim(),
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function normalizeSearchPlannerFilters(
  filters: ResearchSearchPlannerFilters,
): ResearchSearchPlannerFilters {
  return {
    intent: filters.intent,
    query: filters.query.trim(),
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function normalizeAudienceCommunityFilters(
  filters: ResearchAudienceCommunityFilters,
): ResearchAudienceCommunityFilters {
  return {
    category: filters.category,
    signal: filters.signal,
    topic: filters.topic.trim(),
    market: filters.market.trim(),
    language: filters.language.trim(),
    observedFrom: filters.observedFrom.trim(),
    observedTo: filters.observedTo.trim(),
  };
}

export function formatAppliedFiltersSummary(filters: {
  subject?: string | null;
  theme?: string | null;
  intent?: string | null;
  query?: string | null;
  category?: string | null;
  signal?: string | null;
  topic?: string | null;
  market?: string | null;
  language?: string | null;
  observedFrom?: string | null;
  observedTo?: string | null;
}): string {
  const parts: string[] = [];
  if (filters.category) parts.push(`Category: ${cleanText(filters.category)}`);
  if (filters.signal) parts.push(`Signal: ${cleanText(filters.signal)}`);
  if (filters.subject) parts.push(`Subject: ${cleanText(filters.subject)}`);
  if (filters.theme) parts.push(`Theme: ${cleanText(filters.theme)}`);
  if (filters.intent) parts.push(`Intent: ${cleanText(filters.intent)}`);
  if (filters.query) parts.push(`Query: ${cleanText(filters.query)}`);
  if (filters.topic) parts.push(`Topic: ${cleanText(filters.topic)}`);
  if (filters.market) parts.push(`Market: ${cleanText(filters.market)}`);
  if (filters.language) parts.push(`Language: ${cleanText(filters.language)}`);
  if (filters.observedFrom || filters.observedTo) {
    parts.push(
      `Observed: ${filters.observedFrom || "any"} to ${filters.observedTo || "any"}`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : "None (all workspace records)";
}

function parseCompetitorItem(
  raw: unknown,
  fail: () => never,
): CompetitorObservationItem {
  if (
    !isRecord(raw) ||
    !isNonEmptyString(raw.id, 120) ||
    !isPositiveInt(raw.revision) ||
    !isNonEmptyString(raw.title, 400) ||
    typeof raw.temporalScope !== "string" ||
    !VALID_TEMPORAL_SCOPES.has(raw.temporalScope) ||
    typeof raw.reviewStatus !== "string" ||
    !VALID_REVIEW_STATUSES.has(raw.reviewStatus) ||
    typeof raw.freshness !== "string" ||
    !VALID_FRESHNESS.has(raw.freshness) ||
    !isBoundedString(raw.freshnessReason, 600) ||
    !isNullableIso(raw.observedAt) ||
    !isNullableDateOnly(raw.observedDate) ||
    !isValidIso(raw.updatedAt) ||
    !isBoundedString(raw.market, 200) ||
    !isBoundedString(raw.language, 200) ||
    typeof raw.authorizedSource !== "boolean" ||
    !isRecord(raw.facts) ||
    !isBoundedString(raw.facts.summary, 4000) ||
    !isNullableBoundedString(raw.facts.sourceLabel, 400) ||
    !isNullableBoundedString(raw.facts.sourceKey, 500) ||
    !isNullableBoundedString(raw.facts.sourceDisplay, 500) ||
    !isRecord(raw.interpretation) ||
    typeof raw.interpretation.structuredInsightPresent !== "boolean" ||
    !isNullableBoundedString(raw.interpretation.subject, 400) ||
    !isNullableBoundedString(raw.interpretation.contentTheme, 600) ||
    !isNullableBoundedString(raw.interpretation.format, 400) ||
    !isNullableBoundedString(raw.interpretation.positioning, 2000) ||
    !isNullableBoundedString(raw.interpretation.opportunity, 2000) ||
    !isNullableBoundedString(raw.interpretation.differentiation, 2000) ||
    !isNullableBoundedString(raw.interpretation.assumptions, 2000) ||
    !isNonEmptyString(raw.subjectGroupLabel, 400) ||
    !isNonEmptyString(raw.themeGroupLabel, 600) ||
    typeof raw.eligibilityBucket !== "string" ||
    !VALID_COMPETITOR_BUCKETS.has(raw.eligibilityBucket)
  ) {
    return fail();
  }
  const safeUrl = sanitizeNullableHttpsUrl(raw.facts.sourceUrl, fail);
  const missingFields = parseCleanStringArray(raw.missingFields, 50, 500, fail);
  const exclusionReasons = parseCleanStringArray(
    raw.exclusionReasons,
    50,
    600,
    fail,
  );

  return {
    id: raw.id,
    revision: raw.revision,
    title: cleanText(raw.title),
    temporalScope: raw.temporalScope as ResearchTemporalScope,
    reviewStatus: raw.reviewStatus as CompetitorObservationItem["reviewStatus"],
    freshness: raw.freshness as CompetitorObservationItem["freshness"],
    freshnessReason: cleanText(raw.freshnessReason),
    observedAt: raw.observedAt,
    observedDate: raw.observedDate,
    updatedAt: raw.updatedAt,
    market: cleanText(raw.market),
    language: cleanText(raw.language),
    authorizedSource: raw.authorizedSource,
    facts: {
      summary: cleanText(raw.facts.summary),
      sourceUrl: safeUrl,
      sourceLabel: cleanNullableText(raw.facts.sourceLabel),
      sourceKey: cleanNullableText(raw.facts.sourceKey),
      sourceDisplay: cleanNullableText(raw.facts.sourceDisplay),
    },
    interpretation: {
      structuredInsightPresent: raw.interpretation.structuredInsightPresent,
      subject: cleanNullableText(raw.interpretation.subject),
      contentTheme: cleanNullableText(raw.interpretation.contentTheme),
      format: cleanNullableText(raw.interpretation.format),
      positioning: cleanNullableText(raw.interpretation.positioning),
      opportunity: cleanNullableText(raw.interpretation.opportunity),
      differentiation: cleanNullableText(raw.interpretation.differentiation),
      assumptions: cleanNullableText(raw.interpretation.assumptions),
    },
    missingFields,
    subjectGroupLabel: cleanText(raw.subjectGroupLabel),
    themeGroupLabel: cleanText(raw.themeGroupLabel),
    eligibilityBucket: raw.eligibilityBucket as CompetitorIsolationBucket,
    exclusionReasons,
  };
}

export function parseAndValidateCompetitorComparison(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchCompetitorFilters,
): ScopedCompetitorComparisonResponse {
  const fail = (): never => {
    throw new Error(getResearchIntelligenceInvalidMessage("competitors"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.interpretationBoundary, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.subjects) ||
    !Array.isArray(raw.themeMatrix) ||
    !isRecord(raw.isolated) ||
    !Array.isArray(raw.isolated.unreviewedOrRejected) ||
    !Array.isArray(raw.isolated.unauthorizedOrIncomplete) ||
    !Array.isArray(raw.isolated.historical) ||
    !Array.isArray(raw.isolated.staleOrExpired)
  ) {
    return fail();
  }

  const ef = {
    subject: norm(expectedFilters.subject),
    theme: norm(expectedFilters.theme),
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.subject !== ef.subject ||
    raw.filters.theme !== ef.theme ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const cov = parseBaseCoverage(
    raw.coverage,
    "totalCompetitorRecords",
    MAX_COMPETITOR_COMPARISON_SCAN,
    fail,
  );

  const s = raw.summary;
  for (const key of [
    "comparableObservationCount",
    "subjectCount",
    "themeCount",
    "distinctSourceCount",
    "comparableRecordsWithMissingFields",
    "isolatedCount",
  ] as const) {
    if (!isNonNegativeInt(s[key], MAX_COMPETITOR_COMPARISON_SCAN))
      return fail();
  }
  const comparableObservationCount = s.comparableObservationCount as number;
  const subjectCount = s.subjectCount as number;
  const themeCount = s.themeCount as number;
  const distinctSourceCount = s.distinctSourceCount as number;
  const comparableRecordsWithMissingFields =
    s.comparableRecordsWithMissingFields as number;
  const isolatedCount = s.isolatedCount as number;

  if (
    comparableObservationCount + isolatedCount > cov.scannedCount ||
    distinctSourceCount > comparableObservationCount ||
    comparableRecordsWithMissingFields > comparableObservationCount ||
    raw.subjects.length !== subjectCount ||
    raw.themeMatrix.length !== themeCount
  ) {
    return fail();
  }

  const seenIds = new Set<string>();
  const seenSubjects = new Set<string>();
  const subjects: CompetitorSubjectColumn[] = [];
  let obsSum = 0;

  for (const sub of raw.subjects) {
    if (
      !isRecord(sub) ||
      !isNonEmptyString(sub.subjectLabel, 400) ||
      seenSubjects.has(sub.subjectLabel.toLowerCase()) ||
      !isPositiveInt(sub.observationCount, comparableObservationCount) ||
      !isNonNegativeInt(sub.distinctSourceCount, sub.observationCount) ||
      !isNullableDateOnly(sub.latestObservedDate) ||
      !isNullableDateOnly(sub.earliestObservedDate) ||
      !isNonNegativeInt(sub.recordsWithMissingFields, sub.observationCount) ||
      !Array.isArray(sub.observations) ||
      sub.observations.length !== sub.observationCount
    ) {
      return fail();
    }
    const observations: CompetitorObservationItem[] = [];
    for (const obsRaw of sub.observations) {
      const obs = parseCompetitorItem(obsRaw, fail);
      if (seenIds.has(obs.id) || obs.eligibilityBucket !== "COMPARABLE") {
        return fail();
      }
      seenIds.add(obs.id);
      observations.push(obs);
    }
    obsSum += observations.length;
    seenSubjects.add(sub.subjectLabel.toLowerCase());
    subjects.push({
      subjectLabel: cleanText(sub.subjectLabel),
      observationCount: sub.observationCount,
      distinctSourceCount: sub.distinctSourceCount,
      latestObservedDate: sub.latestObservedDate,
      earliestObservedDate: sub.earliestObservedDate,
      themes: parseCleanStringArray(sub.themes, 200, 600, fail),
      formats: parseCleanStringArray(sub.formats, 200, 400, fail),
      recordsWithMissingFields: sub.recordsWithMissingFields,
      observations,
    });
  }
  if (obsSum !== comparableObservationCount) return fail();

  const seenThemes = new Set<string>();
  const themeMatrix: CompetitorThemeComparisonRow[] = [];
  for (const row of raw.themeMatrix) {
    if (
      !isRecord(row) ||
      !isNonEmptyString(row.themeLabel, 600) ||
      seenThemes.has(row.themeLabel.toLowerCase()) ||
      !Array.isArray(row.subjects) ||
      !isPositiveInt(row.totalObservations, comparableObservationCount)
    ) {
      return fail();
    }
    const cellSubjects: CompetitorThemeComparisonRow["subjects"] = [];
    let cellSum = 0;
    const seenCellSubjects = new Set<string>();
    for (const cell of row.subjects) {
      if (
        !isRecord(cell) ||
        !isNonEmptyString(cell.subjectLabel, 400) ||
        seenCellSubjects.has(cell.subjectLabel.toLowerCase()) ||
        !isPositiveInt(cell.observationCount, comparableObservationCount) ||
        !isNonNegativeInt(cell.distinctSourceCount, cell.observationCount) ||
        !isNullableDateOnly(cell.latestObservedDate)
      ) {
        return fail();
      }
      const recordIds = parseCleanStringArray(
        cell.recordIds,
        MAX_COMPETITOR_COMPARISON_SCAN,
        120,
        fail,
      );
      if (recordIds.length !== cell.observationCount) return fail();
      cellSum += cell.observationCount;
      seenCellSubjects.add(cell.subjectLabel.toLowerCase());
      cellSubjects.push({
        subjectLabel: cleanText(cell.subjectLabel),
        observationCount: cell.observationCount,
        distinctSourceCount: cell.distinctSourceCount,
        latestObservedDate: cell.latestObservedDate,
        differentiations: parseCleanStringArray(
          cell.differentiations,
          200,
          2000,
          fail,
        ),
        opportunities: parseCleanStringArray(
          cell.opportunities,
          200,
          2000,
          fail,
        ),
        formats: parseCleanStringArray(cell.formats, 200, 400, fail),
        missingFieldWarnings: parseCleanStringArray(
          cell.missingFieldWarnings,
          200,
          600,
          fail,
        ),
        recordIds,
      });
    }
    if (cellSum !== row.totalObservations) return fail();
    seenThemes.add(row.themeLabel.toLowerCase());
    themeMatrix.push({
      themeLabel: cleanText(row.themeLabel),
      subjects: cellSubjects,
      totalObservations: row.totalObservations,
    });
  }

  const parseIsolatedList = (
    list: unknown[],
    bucket: CompetitorIsolationBucket,
  ): CompetitorObservationItem[] => {
    const out: CompetitorObservationItem[] = [];
    for (const entry of list) {
      const item = parseCompetitorItem(entry, fail);
      if (seenIds.has(item.id) || item.eligibilityBucket !== bucket) {
        return fail();
      }
      seenIds.add(item.id);
      out.push(item);
    }
    return out;
  };

  const unreviewedOrRejected = parseIsolatedList(
    raw.isolated.unreviewedOrRejected,
    "UNREVIEWED_OR_REJECTED",
  );
  const unauthorizedOrIncomplete = parseIsolatedList(
    raw.isolated.unauthorizedOrIncomplete,
    "UNAUTHORIZED_OR_INCOMPLETE",
  );
  const historical = parseIsolatedList(raw.isolated.historical, "HISTORICAL");
  const staleOrExpired = parseIsolatedList(
    raw.isolated.staleOrExpired,
    "STALE_OR_EXPIRED",
  );

  if (
    unreviewedOrRejected.length +
      unauthorizedOrIncomplete.length +
      historical.length +
      staleOrExpired.length !==
    isolatedCount
  ) {
    return fail();
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    filters: ef,
    summary: {
      comparableObservationCount,
      subjectCount,
      themeCount,
      distinctSourceCount,
      comparableRecordsWithMissingFields,
      isolatedCount,
    },
    subjects,
    themeMatrix,
    isolated: {
      unreviewedOrRejected,
      unauthorizedOrIncomplete,
      historical,
      staleOrExpired,
    },
    coverage: {
      totalWorkspaceRecords: cov.totalWorkspaceRecords,
      totalCompetitorRecords: cov.categoryTotal,
      totalSqlMatches: cov.totalSqlMatches,
      scannedCount: cov.scannedCount,
      scanLimit: cov.scanLimit,
      scanWindowTruncated: cov.scanWindowTruncated,
      scopeLabel: cov.scopeLabel,
    },
    interpretationBoundary: cleanText(raw.interpretationBoundary),
  };
}

function parseSearchItem(
  raw: unknown,
  fail: () => never,
): SearchObservationItem {
  if (
    !isRecord(raw) ||
    !isNonEmptyString(raw.id, 120) ||
    !isPositiveInt(raw.revision) ||
    !isNonEmptyString(raw.title, 400) ||
    typeof raw.temporalScope !== "string" ||
    !VALID_TEMPORAL_SCOPES.has(raw.temporalScope) ||
    typeof raw.reviewStatus !== "string" ||
    !VALID_REVIEW_STATUSES.has(raw.reviewStatus) ||
    typeof raw.freshness !== "string" ||
    !VALID_FRESHNESS.has(raw.freshness) ||
    !isBoundedString(raw.freshnessReason, 600) ||
    !isNullableIso(raw.observedAt) ||
    !isNullableDateOnly(raw.observedDate) ||
    !isValidIso(raw.updatedAt) ||
    !isBoundedString(raw.market, 200) ||
    !isBoundedString(raw.language, 200) ||
    !isBoundedString(raw.summary, 4000) ||
    !isNullableBoundedString(raw.sourceLabel, 400) ||
    !isNullableBoundedString(raw.sourceKey, 500) ||
    !isNullableBoundedString(raw.sourceDisplay, 500) ||
    typeof raw.structuredInsightPresent !== "boolean" ||
    !isNullableBoundedString(raw.query, 400) ||
    !(
      raw.intent === null ||
      (typeof raw.intent === "string" && VALID_SEARCH_INTENTS.has(raw.intent))
    ) ||
    !isNullableBoundedString(raw.answerAngle, 2000) ||
    !isNullableBoundedString(raw.assumptions, 2000) ||
    typeof raw.eligibilityBucket !== "string" ||
    !VALID_SEARCH_BUCKETS.has(raw.eligibilityBucket)
  ) {
    return fail();
  }
  const safeUrl = sanitizeNullableHttpsUrl(raw.sourceUrl, fail);
  return {
    id: raw.id,
    revision: raw.revision,
    title: cleanText(raw.title),
    temporalScope: raw.temporalScope as ResearchTemporalScope,
    reviewStatus: raw.reviewStatus as SearchObservationItem["reviewStatus"],
    freshness: raw.freshness as SearchObservationItem["freshness"],
    freshnessReason: cleanText(raw.freshnessReason),
    observedAt: raw.observedAt,
    observedDate: raw.observedDate,
    updatedAt: raw.updatedAt,
    market: cleanText(raw.market),
    language: cleanText(raw.language),
    summary: cleanText(raw.summary),
    sourceUrl: safeUrl,
    sourceLabel: cleanNullableText(raw.sourceLabel),
    sourceKey: cleanNullableText(raw.sourceKey),
    sourceDisplay: cleanNullableText(raw.sourceDisplay),
    structuredInsightPresent: raw.structuredInsightPresent,
    query: cleanNullableText(raw.query),
    intent: raw.intent as SearchIntentType | null,
    keywords: parseCleanStringArray(raw.keywords, 100, 300, fail),
    questions: parseCleanStringArray(raw.questions, 100, 600, fail),
    answerAngle: cleanNullableText(raw.answerAngle),
    assumptions: cleanNullableText(raw.assumptions),
    missingFields: parseCleanStringArray(raw.missingFields, 50, 500, fail),
    eligibilityBucket: raw.eligibilityBucket as SearchIsolationBucket,
    exclusionReasons: parseCleanStringArray(
      raw.exclusionReasons,
      50,
      600,
      fail,
    ),
  };
}

export function parseAndValidateSearchPlanner(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchSearchPlannerFilters,
): ScopedSearchPlannerResponse {
  const fail = (): never => {
    throw new Error(getResearchIntelligenceInvalidMessage("search_planner"));
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !(
      raw.viewerUserId === undefined ||
      raw.viewerUserId === null ||
      isNonEmptyString(raw.viewerUserId, 120)
    ) ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.interpretationBoundary, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.byIntent) ||
    !Array.isArray(raw.queryGroups) ||
    !Array.isArray(raw.faqOpportunities) ||
    !Array.isArray(raw.unstructuredAccepted) ||
    !isRecord(raw.isolated) ||
    !Array.isArray(raw.isolated.unreviewedOrRejected) ||
    !Array.isArray(raw.isolated.historical) ||
    !Array.isArray(raw.isolated.staleOrIncomplete)
  ) {
    return fail();
  }

  const ef = {
    intent: (expectedFilters.intent || null) as SearchIntentType | null,
    query: norm(expectedFilters.query),
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.intent !== ef.intent ||
    raw.filters.query !== ef.query ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const cov = parseBaseCoverage(
    raw.coverage,
    "totalSearchRecords",
    MAX_SEARCH_PLANNER_SCAN,
    fail,
  );

  const s = raw.summary;
  for (const key of [
    "reviewedSearchObservationCount",
    "structuredObservationCount",
    "unstructuredAcceptedCount",
    "distinctQueryGroupCount",
    "distinctSourceCount",
    "faqOpportunityCount",
    "isolatedCount",
  ] as const) {
    if (!isNonNegativeInt(s[key], 100_000)) return fail();
  }
  const reviewedSearchObservationCount =
    s.reviewedSearchObservationCount as number;
  const structuredObservationCount = s.structuredObservationCount as number;
  const unstructuredAcceptedCount = s.unstructuredAcceptedCount as number;
  const distinctQueryGroupCount = s.distinctQueryGroupCount as number;
  const distinctSourceCount = s.distinctSourceCount as number;
  const faqOpportunityCount = s.faqOpportunityCount as number;
  const isolatedCount = s.isolatedCount as number;

  if (
    reviewedSearchObservationCount !==
      structuredObservationCount + unstructuredAcceptedCount ||
    reviewedSearchObservationCount + isolatedCount > cov.scannedCount ||
    distinctSourceCount > reviewedSearchObservationCount ||
    raw.queryGroups.length !== distinctQueryGroupCount ||
    raw.faqOpportunities.length !== faqOpportunityCount ||
    raw.unstructuredAccepted.length !== unstructuredAcceptedCount ||
    raw.byIntent.length !== SEARCH_INTENTS.length
  ) {
    return fail();
  }

  const seenIntents = new Set<string>();
  const byIntent: SearchIntentSummary[] = [];
  let intentObsSum = 0;
  for (const row of raw.byIntent) {
    if (
      !isRecord(row) ||
      typeof row.intent !== "string" ||
      !VALID_SEARCH_INTENTS.has(row.intent) ||
      seenIntents.has(row.intent) ||
      !isNonNegativeInt(row.observationCount, structuredObservationCount) ||
      !isNonNegativeInt(row.distinctQueryCount, row.observationCount) ||
      !isNonNegativeInt(row.distinctSourceCount, row.observationCount)
    ) {
      return fail();
    }
    intentObsSum += row.observationCount;
    seenIntents.add(row.intent);
    byIntent.push({
      intent: row.intent as SearchIntentType,
      observationCount: row.observationCount,
      distinctQueryCount: row.distinctQueryCount,
      distinctSourceCount: row.distinctSourceCount,
    });
  }
  if (intentObsSum !== structuredObservationCount) return fail();

  const seenIds = new Set<string>();
  const seenGroups = new Set<string>();
  const queryGroups: SearchQueryPlanGroup[] = [];
  let groupedObsSum = 0;

  for (const g of raw.queryGroups) {
    if (
      !isRecord(g) ||
      !isNonEmptyString(g.groupKey, 600) ||
      seenGroups.has(cleanText(g.groupKey)) ||
      !(
        g.intent === null ||
        (typeof g.intent === "string" && VALID_SEARCH_INTENTS.has(g.intent))
      ) ||
      !isNonEmptyString(g.queryLabel, 400) ||
      typeof g.structured !== "boolean" ||
      !isPositiveInt(g.observationCount, structuredObservationCount) ||
      !isNonNegativeInt(g.distinctSourceCount, g.observationCount) ||
      !isNullableDateOnly(g.latestObservedDate) ||
      !isBoundedString(g.suggestedTitleSeed, 400) ||
      !isBoundedString(g.suggestedDescriptionSeed, 1000) ||
      !Array.isArray(g.coverageChecklist) ||
      g.coverageChecklist.length > 50 ||
      !Array.isArray(g.evidenceItems) ||
      g.evidenceItems.length !== g.observationCount
    ) {
      return fail();
    }
    if (ef.intent && g.intent !== ef.intent) return fail();
    const coverageChecklist: SearchQueryPlanGroup["coverageChecklist"] = [];
    for (const chk of g.coverageChecklist) {
      if (
        !isRecord(chk) ||
        !isNonEmptyString(chk.id, 120) ||
        !isNonEmptyString(chk.label, 300) ||
        typeof chk.satisfied !== "boolean" ||
        !isBoundedString(chk.detail, 600)
      ) {
        return fail();
      }
      coverageChecklist.push({
        id: chk.id,
        label: cleanText(chk.label),
        satisfied: chk.satisfied,
        detail: cleanText(chk.detail),
      });
    }
    const evidenceItems: SearchObservationItem[] = [];
    for (const evRaw of g.evidenceItems) {
      const ev = parseSearchItem(evRaw, fail);
      if (seenIds.has(ev.id) || ev.eligibilityBucket !== "PLANNABLE") {
        return fail();
      }
      seenIds.add(ev.id);
      evidenceItems.push(ev);
    }
    groupedObsSum += evidenceItems.length;
    const groupKey = cleanText(g.groupKey);
    seenGroups.add(groupKey);
    queryGroups.push({
      groupKey,
      intent: g.intent as SearchIntentType | null,
      queryLabel: cleanText(g.queryLabel),
      structured: g.structured,
      observationCount: g.observationCount,
      distinctSourceCount: g.distinctSourceCount,
      latestObservedDate: g.latestObservedDate,
      keywords: parseCleanStringArray(g.keywords, 200, 300, fail),
      questions: parseCleanStringArray(g.questions, 200, 600, fail),
      answerAngles: parseCleanStringArray(g.answerAngles, 200, 2000, fail),
      assumptions: parseCleanStringArray(g.assumptions, 200, 2000, fail),
      missingFields: parseCleanStringArray(g.missingFields, 100, 500, fail),
      suggestedTitleSeed: cleanText(g.suggestedTitleSeed),
      suggestedDescriptionSeed: cleanText(g.suggestedDescriptionSeed),
      suggestedOutlinePoints: parseCleanStringArray(
        g.suggestedOutlinePoints,
        200,
        1000,
        fail,
      ),
      coverageChecklist,
      evidenceItems,
    });
  }
  if (groupedObsSum !== structuredObservationCount) return fail();

  const seenFaqIds = new Set<string>();
  const faqOpportunities: SearchFaqOpportunity[] = [];
  for (const faq of raw.faqOpportunities) {
    if (
      !isRecord(faq) ||
      !isNonEmptyString(faq.id, 200) ||
      seenFaqIds.has(faq.id) ||
      !isNonEmptyString(faq.question, 600) ||
      !(
        faq.intent === null ||
        (typeof faq.intent === "string" && VALID_SEARCH_INTENTS.has(faq.intent))
      ) ||
      !isNonEmptyString(faq.queryLabel, 400) ||
      !isNullableBoundedString(faq.answerAngle, 2000) ||
      !isNullableBoundedString(faq.assumptions, 2000) ||
      !isNonEmptyString(faq.recordId, 120) ||
      !isPositiveInt(faq.revision) ||
      !isNonEmptyString(faq.recordTitle, 400) ||
      !isNullableDateOnly(faq.observedDate) ||
      !isNullableBoundedString(faq.sourceLabel, 400) ||
      !isNonEmptyString(faq.suggestionLabel, 400)
    ) {
      return fail();
    }
    const safeUrl = sanitizeNullableHttpsUrl(faq.sourceUrl, fail);
    seenFaqIds.add(faq.id);
    faqOpportunities.push({
      id: faq.id,
      question: cleanText(faq.question),
      intent: faq.intent as SearchIntentType | null,
      queryLabel: cleanText(faq.queryLabel),
      answerAngle: cleanNullableText(faq.answerAngle),
      assumptions: cleanNullableText(faq.assumptions),
      recordId: faq.recordId,
      revision: faq.revision,
      recordTitle: cleanText(faq.recordTitle),
      observedDate: faq.observedDate,
      sourceUrl: safeUrl,
      sourceLabel: cleanNullableText(faq.sourceLabel),
      suggestionLabel: cleanText(faq.suggestionLabel),
    });
  }

  const parseSearchBucket = (
    list: unknown[],
    bucket: SearchIsolationBucket,
  ): SearchObservationItem[] => {
    const out: SearchObservationItem[] = [];
    for (const entry of list) {
      const item = parseSearchItem(entry, fail);
      if (seenIds.has(item.id) || item.eligibilityBucket !== bucket) {
        return fail();
      }
      seenIds.add(item.id);
      out.push(item);
    }
    return out;
  };

  const unstructuredAccepted = parseSearchBucket(
    raw.unstructuredAccepted,
    "PLANNABLE",
  );
  const unreviewedOrRejected = parseSearchBucket(
    raw.isolated.unreviewedOrRejected,
    "UNREVIEWED_OR_REJECTED",
  );
  const historical = parseSearchBucket(raw.isolated.historical, "HISTORICAL");
  const staleOrIncomplete = parseSearchBucket(
    raw.isolated.staleOrIncomplete,
    "STALE_OR_INCOMPLETE",
  );

  if (
    unreviewedOrRejected.length +
      historical.length +
      staleOrIncomplete.length !==
    isolatedCount
  ) {
    return fail();
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    ...(raw.viewerUserId !== undefined
      ? { viewerUserId: raw.viewerUserId as string | null }
      : {}),
    filters: ef,
    summary: {
      reviewedSearchObservationCount,
      structuredObservationCount,
      unstructuredAcceptedCount,
      distinctQueryGroupCount,
      distinctSourceCount,
      faqOpportunityCount,
      isolatedCount,
    },
    byIntent,
    queryGroups,
    faqOpportunities,
    unstructuredAccepted,
    isolated: {
      unreviewedOrRejected,
      historical,
      staleOrIncomplete,
    },
    coverage: {
      totalWorkspaceRecords: cov.totalWorkspaceRecords,
      totalSearchRecords: cov.categoryTotal,
      totalSqlMatches: cov.totalSqlMatches,
      scannedCount: cov.scannedCount,
      scanLimit: cov.scanLimit,
      scanWindowTruncated: cov.scanWindowTruncated,
      scopeLabel: cov.scopeLabel,
    },
    interpretationBoundary: cleanText(raw.interpretationBoundary),
  };
}

function parseEvidenceRef(
  raw: unknown,
  fail: () => never,
): PrivacySafeEvidenceRef {
  if (
    !isRecord(raw) ||
    !isNonEmptyString(raw.id, 120) ||
    !isPositiveInt(raw.revision) ||
    !isNonEmptyString(raw.title, 400) ||
    typeof raw.category !== "string" ||
    !VALID_AC_CATEGORIES.has(raw.category) ||
    typeof raw.temporalScope !== "string" ||
    !VALID_TEMPORAL_SCOPES.has(raw.temporalScope) ||
    typeof raw.reviewStatus !== "string" ||
    !VALID_REVIEW_STATUSES.has(raw.reviewStatus) ||
    typeof raw.freshness !== "string" ||
    !VALID_FRESHNESS.has(raw.freshness) ||
    !isNullableDateOnly(raw.observedDate) ||
    !isBoundedString(raw.market, 200) ||
    !isBoundedString(raw.language, 200) ||
    !isNullableBoundedString(raw.sourceLabel, 400) ||
    !isNullableBoundedString(raw.sourceKey, 500) ||
    typeof raw.eligibilityBucket !== "string" ||
    !VALID_AC_BUCKETS.has(raw.eligibilityBucket)
  ) {
    return fail();
  }
  const safeUrl = sanitizeNullableHttpsUrl(raw.sourceUrl, fail);
  return {
    id: raw.id,
    revision: raw.revision,
    title: cleanText(raw.title),
    category: raw.category as AudienceCommunityCategory,
    temporalScope: raw.temporalScope as ResearchTemporalScope,
    reviewStatus: raw.reviewStatus as PrivacySafeEvidenceRef["reviewStatus"],
    freshness: raw.freshness as PrivacySafeEvidenceRef["freshness"],
    observedDate: raw.observedDate,
    market: cleanText(raw.market),
    language: cleanText(raw.language),
    sourceUrl: safeUrl,
    sourceLabel: cleanNullableText(raw.sourceLabel),
    sourceKey: cleanNullableText(raw.sourceKey),
    eligibilityBucket: raw.eligibilityBucket as AudienceCommunityBucket,
    exclusionReasons: parseCleanStringArray(
      raw.exclusionReasons,
      50,
      600,
      fail,
    ),
  };
}

function parseQaGroupList(
  rawList: unknown[],
  expectedKind: "QUESTION" | "OBJECTION" | "NEED",
  fail: () => never,
): RecurringQaGroup[] {
  const seenGroupIds = new Set<string>();
  const out: RecurringQaGroup[] = [];
  for (const g of rawList) {
    if (
      !isRecord(g) ||
      !isNonEmptyString(g.id, 600) ||
      seenGroupIds.has(g.id) ||
      g.kind !== expectedKind ||
      !isNonEmptyString(g.subSignal, 120) ||
      !isNonEmptyString(g.label, 1000) ||
      !isPositiveInt(g.observationCount, MAX_AUDIENCE_COMMUNITY_SCAN) ||
      !isNonNegativeInt(g.distinctSourceCount, g.observationCount) ||
      g.uniquePeopleCount !== null ||
      !isNullableDateOnly(g.latestObservedDate) ||
      !isNonEmptyString(g.suggestedFaqIdea, 1000) ||
      !Array.isArray(g.evidenceRefs) ||
      g.evidenceRefs.length !== g.observationCount
    ) {
      return fail();
    }
    const seenRefs = new Set<string>();
    const evidenceRefs: PrivacySafeEvidenceRef[] = [];
    for (const refRaw of g.evidenceRefs) {
      const ref = parseEvidenceRef(refRaw, fail);
      if (seenRefs.has(ref.id) || ref.eligibilityBucket !== "COMPARABLE") {
        return fail();
      }
      seenRefs.add(ref.id);
      evidenceRefs.push(ref);
    }
    seenGroupIds.add(g.id);
    out.push({
      id: g.id,
      kind: expectedKind,
      subSignal: g.subSignal,
      label: cleanText(g.label),
      observationCount: g.observationCount,
      distinctSourceCount: g.distinctSourceCount,
      uniquePeopleCount: null,
      latestObservedDate: g.latestObservedDate,
      contexts: parseCleanStringArray(g.contexts, 200, 400, fail),
      proposedResponses: parseCleanStringArray(
        g.proposedResponses,
        200,
        2000,
        fail,
      ),
      assumptions: parseCleanStringArray(g.assumptions, 200, 2000, fail),
      suggestedFaqIdea: cleanText(g.suggestedFaqIdea),
      evidenceRefs,
    });
  }
  return out;
}

export function parseAndValidateAudienceCommunity(
  raw: unknown,
  expectedOrgId: string | null,
  expectedFilters: ResearchAudienceCommunityFilters,
): ScopedAudienceCommunityResponse {
  const fail = (): never => {
    throw new Error(
      getResearchIntelligenceInvalidMessage("audience_community"),
    );
  };
  if (
    !expectedOrgId ||
    !isRecord(raw) ||
    raw.organizationId !== expectedOrgId ||
    raw.readOnly !== true ||
    !isValidIso(raw.checkedAt) ||
    !isNonEmptyString(raw.countDistinctionNotice, 1000) ||
    !isNonEmptyString(raw.privacyNotice, 1000) ||
    !isRecord(raw.filters) ||
    !isRecord(raw.summary) ||
    !Array.isArray(raw.recurringQuestions) ||
    !Array.isArray(raw.recurringObjections) ||
    !Array.isArray(raw.recurringNeeds) ||
    !Array.isArray(raw.faqIdeas) ||
    !Array.isArray(raw.unstructuredAccepted) ||
    !isRecord(raw.isolated) ||
    !Array.isArray(raw.isolated.unreviewedOrRejected) ||
    !Array.isArray(raw.isolated.historical) ||
    !Array.isArray(raw.isolated.staleOrIncomplete)
  ) {
    return fail();
  }

  const ef = {
    category: (expectedFilters.category ||
      null) as AudienceCommunityCategory | null,
    signal: (expectedFilters.signal || null) as
      (typeof COMMUNITY_SIGNALS)[number] | null,
    topic: norm(expectedFilters.topic),
    market: norm(expectedFilters.market),
    language: norm(expectedFilters.language),
    observedFrom: norm(expectedFilters.observedFrom),
    observedTo: norm(expectedFilters.observedTo),
  };
  if (
    raw.filters.category !== ef.category ||
    raw.filters.signal !== ef.signal ||
    raw.filters.topic !== ef.topic ||
    raw.filters.market !== ef.market ||
    raw.filters.language !== ef.language ||
    raw.filters.observedFrom !== ef.observedFrom ||
    raw.filters.observedTo !== ef.observedTo
  ) {
    return fail();
  }

  const cov = parseBaseCoverage(
    raw.coverage,
    "totalCategoryRecords",
    MAX_AUDIENCE_COMMUNITY_SCAN,
    fail,
  );

  const s = raw.summary;
  for (const key of [
    "reviewedObservationCount",
    "structuredObservationCount",
    "unstructuredAcceptedCount",
    "distinctSourceCount",
    "recurringQuestionCount",
    "recurringObjectionCount",
    "recurringNeedCount",
    "faqIdeaCount",
    "isolatedCount",
    "redactedPersonalTokenCount",
  ] as const) {
    if (!isNonNegativeInt(s[key], 100_000)) return fail();
  }
  if (s.uniquePeopleCount !== null || s.peopleCountStatus !== "NOT_MEASURED") {
    return fail();
  }
  const reviewedObservationCount = s.reviewedObservationCount as number;
  const structuredObservationCount = s.structuredObservationCount as number;
  const unstructuredAcceptedCount = s.unstructuredAcceptedCount as number;
  const distinctSourceCount = s.distinctSourceCount as number;
  const recurringQuestionCount = s.recurringQuestionCount as number;
  const recurringObjectionCount = s.recurringObjectionCount as number;
  const recurringNeedCount = s.recurringNeedCount as number;
  const faqIdeaCount = s.faqIdeaCount as number;
  const isolatedCount = s.isolatedCount as number;
  const redactedPersonalTokenCount = s.redactedPersonalTokenCount as number;

  if (
    reviewedObservationCount !==
      structuredObservationCount + unstructuredAcceptedCount ||
    reviewedObservationCount + isolatedCount > cov.scannedCount ||
    distinctSourceCount > reviewedObservationCount ||
    raw.recurringQuestions.length !== recurringQuestionCount ||
    raw.recurringObjections.length !== recurringObjectionCount ||
    raw.recurringNeeds.length !== recurringNeedCount ||
    raw.faqIdeas.length !== faqIdeaCount ||
    raw.unstructuredAccepted.length !== unstructuredAcceptedCount
  ) {
    return fail();
  }

  const recurringQuestions = parseQaGroupList(
    raw.recurringQuestions,
    "QUESTION",
    fail,
  );
  const recurringObjections = parseQaGroupList(
    raw.recurringObjections,
    "OBJECTION",
    fail,
  );
  const recurringNeeds = parseQaGroupList(raw.recurringNeeds, "NEED", fail);

  const seenFaqIds = new Set<string>();
  const faqIdeas: AudienceCommunityFaqIdea[] = [];
  for (const idea of raw.faqIdeas) {
    if (
      !isRecord(idea) ||
      !isNonEmptyString(idea.id, 600) ||
      seenFaqIds.has(idea.id) ||
      typeof idea.sourceKind !== "string" ||
      !VALID_QA_KINDS.has(idea.sourceKind) ||
      !isNonEmptyString(idea.promptQuestion, 1000) ||
      !isNonEmptyString(idea.draftAnswerDirection, 2000) ||
      !isNonEmptyString(idea.assumptions, 2000) ||
      !isPositiveInt(idea.observationCount, MAX_AUDIENCE_COMMUNITY_SCAN) ||
      !isNonNegativeInt(idea.distinctSourceCount, idea.observationCount) ||
      idea.uniquePeopleCount !== null ||
      !isNonEmptyString(idea.suggestionNotice, 600) ||
      !Array.isArray(idea.evidenceRefs) ||
      idea.evidenceRefs.length !== idea.observationCount
    ) {
      return fail();
    }
    const seenRefs = new Set<string>();
    const evidenceRefs: PrivacySafeEvidenceRef[] = [];
    for (const refRaw of idea.evidenceRefs) {
      const ref = parseEvidenceRef(refRaw, fail);
      if (seenRefs.has(ref.id) || ref.eligibilityBucket !== "COMPARABLE") {
        return fail();
      }
      seenRefs.add(ref.id);
      evidenceRefs.push(ref);
    }
    seenFaqIds.add(idea.id);
    faqIdeas.push({
      id: idea.id,
      sourceKind: idea.sourceKind as AudienceCommunityFaqIdea["sourceKind"],
      promptQuestion: cleanText(idea.promptQuestion),
      draftAnswerDirection: cleanText(idea.draftAnswerDirection),
      assumptions: cleanText(idea.assumptions),
      observationCount: idea.observationCount,
      distinctSourceCount: idea.distinctSourceCount,
      uniquePeopleCount: null,
      suggestionNotice: cleanText(idea.suggestionNotice),
      evidenceRefs,
    });
  }

  const seenIsolatedIds = new Set<string>();
  const parseRefBucket = (
    list: unknown[],
    bucket: AudienceCommunityBucket,
  ): PrivacySafeEvidenceRef[] => {
    const out: PrivacySafeEvidenceRef[] = [];
    for (const entry of list) {
      const ref = parseEvidenceRef(entry, fail);
      if (seenIsolatedIds.has(ref.id) || ref.eligibilityBucket !== bucket) {
        return fail();
      }
      if (ef.category && ref.category !== ef.category) {
        return fail();
      }
      seenIsolatedIds.add(ref.id);
      out.push(ref);
    }
    return out;
  };

  const unstructuredAccepted = parseRefBucket(
    raw.unstructuredAccepted,
    "COMPARABLE",
  );
  const unreviewedOrRejected = parseRefBucket(
    raw.isolated.unreviewedOrRejected,
    "UNREVIEWED_OR_REJECTED",
  );
  const historical = parseRefBucket(raw.isolated.historical, "HISTORICAL");
  const staleOrIncomplete = parseRefBucket(
    raw.isolated.staleOrIncomplete,
    "STALE_OR_INCOMPLETE",
  );

  if (
    unreviewedOrRejected.length +
      historical.length +
      staleOrIncomplete.length !==
    isolatedCount
  ) {
    return fail();
  }

  return {
    organizationId: expectedOrgId,
    readOnly: true,
    checkedAt: raw.checkedAt,
    filters: ef,
    summary: {
      reviewedObservationCount,
      structuredObservationCount,
      unstructuredAcceptedCount,
      distinctSourceCount,
      uniquePeopleCount: null,
      peopleCountStatus: "NOT_MEASURED",
      recurringQuestionCount,
      recurringObjectionCount,
      recurringNeedCount,
      faqIdeaCount,
      isolatedCount,
      redactedPersonalTokenCount,
    },
    recurringQuestions,
    recurringObjections,
    recurringNeeds,
    faqIdeas,
    unstructuredAccepted,
    isolated: {
      unreviewedOrRejected,
      historical,
      staleOrIncomplete,
    },
    coverage: {
      totalWorkspaceRecords: cov.totalWorkspaceRecords,
      totalCategoryRecords: cov.categoryTotal,
      totalSqlMatches: cov.totalSqlMatches,
      scannedCount: cov.scannedCount,
      scanLimit: cov.scanLimit,
      scanWindowTruncated: cov.scanWindowTruncated,
      scopeLabel: cov.scopeLabel,
    },
    countDistinctionNotice: cleanText(raw.countDistinctionNotice),
    privacyNotice: cleanText(raw.privacyNotice),
  };
}
