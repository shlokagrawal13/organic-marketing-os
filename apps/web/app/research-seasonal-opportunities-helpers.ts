import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "../../../packages/core/research-audience-community";
import {
  MAX_SEASONAL_PAGE_SIZE,
  type ResearchSeasonalOpportunitiesResponse,
  type SeasonalExcludedCounts,
  type SeasonalMarketMatch,
  type SeasonalOpportunityItem,
  type SeasonalOpportunitySection,
} from "../../../packages/core/research-seasonal-opportunities";

export type SeasonalAccessLossStatus = 401 | 403 | 404;

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isSeasonalAccessLoss(
  status: unknown,
): status is SeasonalAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getSeasonalErrorMessage(status: unknown): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 403) {
    return "You do not have access to this workspace seasonal opportunity review.";
  }
  if (status === 404) {
    return "This workspace seasonal opportunity review is unavailable.";
  }
  return "Could not load seasonal opportunities right now. Please try again.";
}

const VALID_MARKET_MATCH = new Set<SeasonalMarketMatch>([
  "EXACT",
  "DECLARED_NO_FILTER",
  "UNSPECIFIED_MARKET",
  "GLOBAL_AMBIGUOUS",
]);

const VALID_REVIEW = new Set(["UNREVIEWED", "ACCEPTED", "REJECTED"]);
const VALID_FRESHNESS = new Set(["MISSING", "STALE", "CURRENT"]);
const VALID_SCOPES = new Set([
  "CURRENT",
  "HISTORICAL",
  "EVERGREEN",
  "EMERGING",
  "EXPIRED",
]);
const VALID_TIMING = new Set(["DECLARED", "UNKNOWN"]);

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1_000_000
  );
}

function isPosInt(value: unknown, max = 1_000_000): value is number {
  return isNonNegInt(value) && value >= 1 && value <= max;
}

function isSafeString(value: unknown, maxLen = 4000): value is string {
  return typeof value === "string" && value.length <= maxLen;
}

function isNullableString(
  value: unknown,
  maxLen = 4000,
): value is string | null {
  return value === null || isSafeString(value, maxLen);
}

function parseItem(raw: unknown): SeasonalOpportunityItem {
  if (!isObj(raw)) throw new Error("Invalid seasonal item.");
  if (
    "reviewNote" in raw ||
    "createdBy" in raw ||
    "reviewedBy" in raw ||
    "password" in raw
  ) {
    throw new Error("Unexpected private field in seasonal item.");
  }
  if (
    !isSafeString(raw.id, 100) ||
    !raw.id.trim() ||
    !isPosInt(raw.revision) ||
    !isSafeString(raw.title, 400) ||
    !isNullableString(raw.eventName, 300) ||
    !isNullableString(raw.eventType, 80) ||
    !VALID_TIMING.has(String(raw.eventTimingStatus)) ||
    !isNullableString(raw.declaredStartDate, 20) ||
    !isNullableString(raw.declaredEndDate, 20) ||
    !isNullableString(raw.declaredTimeZone, 120) ||
    !isNullableString(raw.observedDate, 20) ||
    !VALID_SCOPES.has(String(raw.temporalScope)) ||
    !VALID_REVIEW.has(String(raw.reviewStatus)) ||
    !VALID_FRESHNESS.has(String(raw.freshness)) ||
    !isSafeString(raw.freshnessReason, 600) ||
    !isNullableString(raw.expiresAt, 80) ||
    !isSafeString(raw.market, 120) ||
    !isSafeString(raw.language, 100) ||
    !VALID_MARKET_MATCH.has(raw.marketMatch as SeasonalMarketMatch) ||
    !isNullableString(raw.sourceUrl, 2100) ||
    !isNullableString(raw.sourceLabel, 400) ||
    !isSafeString(raw.sourceKey, 500) ||
    !isSafeString(raw.summaryPreview, 500) ||
    !isNullableString(raw.culturalContext, 600) ||
    !isNullableString(raw.businessRelevance, 600) ||
    !isNullableString(raw.proposedOpportunity, 600) ||
    !isSafeString(raw.whyMatched, 800) ||
    !Array.isArray(raw.reviewReasons) ||
    !raw.reviewReasons.every((r) => isSafeString(r, 400)) ||
    !isSafeString(raw.nextStep, 500) ||
    typeof raw.isDuplicateCandidate !== "boolean" ||
    !isPosInt(raw.duplicateGroupSize)
  ) {
    throw new Error("Invalid seasonal item shape.");
  }

  // Defense-in-depth scrubbing in browser boundary too.
  const scrubbedUrl = raw.sourceUrl
    ? scrubHttpsUrlDetailed(raw.sourceUrl).url
    : null;
  const clean = (v: string) => scrubPersonalDetails(v).cleaned;
  const cleanOpt = (v: string | null) => (v ? clean(v) : null);

  return {
    id: raw.id,
    revision: raw.revision,
    title: clean(raw.title),
    eventName: cleanOpt(raw.eventName),
    eventType: raw.eventType as SeasonalOpportunityItem["eventType"],
    eventTimingStatus:
      raw.eventTimingStatus as SeasonalOpportunityItem["eventTimingStatus"],
    declaredStartDate: raw.declaredStartDate,
    declaredEndDate: raw.declaredEndDate,
    declaredTimeZone: raw.declaredTimeZone,
    observedDate: raw.observedDate,
    temporalScope:
      raw.temporalScope as SeasonalOpportunityItem["temporalScope"],
    reviewStatus: raw.reviewStatus as SeasonalOpportunityItem["reviewStatus"],
    freshness: raw.freshness as SeasonalOpportunityItem["freshness"],
    freshnessReason: raw.freshnessReason,
    expiresAt: raw.expiresAt,
    market: raw.market,
    language: raw.language,
    marketMatch: raw.marketMatch as SeasonalMarketMatch,
    sourceUrl: scrubbedUrl,
    sourceLabel: cleanOpt(raw.sourceLabel),
    sourceKey: raw.sourceKey,
    summaryPreview: clean(raw.summaryPreview),
    culturalContext: cleanOpt(raw.culturalContext),
    businessRelevance: cleanOpt(raw.businessRelevance),
    proposedOpportunity: cleanOpt(raw.proposedOpportunity),
    whyMatched: clean(raw.whyMatched),
    reviewReasons: raw.reviewReasons.map((r) => clean(r)),
    nextStep: raw.nextStep,
    isDuplicateCandidate: raw.isDuplicateCandidate,
    duplicateGroupSize: raw.duplicateGroupSize,
  };
}

function parseSection(raw: unknown): SeasonalOpportunitySection {
  if (!isObj(raw) || !Array.isArray(raw.items)) {
    throw new Error("Invalid seasonal section.");
  }
  if (
    !isNonNegInt(raw.total) ||
    !isPosInt(raw.page, 1000) ||
    !isPosInt(raw.pageSize, MAX_SEASONAL_PAGE_SIZE) ||
    typeof raw.hasMore !== "boolean" ||
    !isNonNegInt(raw.distinctSourceCount)
  ) {
    throw new Error("Invalid seasonal section bounds.");
  }
  if (raw.items.length > raw.pageSize || raw.items.length > raw.total) {
    throw new Error("Seasonal section count mismatch.");
  }
  return {
    items: raw.items.map(parseItem),
    total: raw.total,
    page: raw.page,
    pageSize: raw.pageSize,
    hasMore: raw.hasMore,
    distinctSourceCount: raw.distinctSourceCount,
  };
}

function parseExcluded(raw: unknown): SeasonalExcludedCounts {
  if (!isObj(raw)) throw new Error("Invalid excluded counts.");
  const keys: Array<keyof SeasonalExcludedCounts> = [
    "rejected",
    "unauthorized",
    "expiredOrStale",
    "elapsedEventWindow",
    "historical",
    "otherMarketOrLanguage",
    "crossTenantOrCategory",
  ];
  const out = {} as SeasonalExcludedCounts;
  for (const key of keys) {
    if (!isNonNegInt(raw[key])) {
      throw new Error(`Invalid excluded count: ${key}`);
    }
    out[key] = raw[key];
  }
  return out;
}

export function parseSeasonalOpportunitiesResponse(
  raw: unknown,
  expectedOrgId: string | null,
): ResearchSeasonalOpportunitiesResponse {
  if (!isObj(raw)) {
    throw new Error("Seasonal response could not be verified.");
  }
  if (!isSafeString(raw.organizationId, 100) || !raw.organizationId.trim()) {
    throw new Error("Missing workspace identity in seasonal response.");
  }
  if (expectedOrgId && raw.organizationId !== expectedOrgId) {
    throw new Error("Seasonal response workspace mismatch.");
  }
  if (
    !isSafeString(raw.checkedAt, 80) ||
    !Number.isFinite(Date.parse(raw.checkedAt))
  ) {
    throw new Error("Invalid seasonal timestamp.");
  }
  if (!isObj(raw.appliedFilters)) {
    throw new Error("Missing applied filters.");
  }
  const market = raw.appliedFilters.market;
  const language = raw.appliedFilters.language;
  if (!isNullableString(market, 120) || !isNullableString(language, 100)) {
    throw new Error("Invalid applied filters.");
  }
  if (!isObj(raw.coverage)) {
    throw new Error("Missing coverage details.");
  }
  const cov = raw.coverage;
  if (
    !isNonNegInt(cov.totalWorkspaceRecords) ||
    !isNonNegInt(cov.totalSeasonalRecords) ||
    !isNonNegInt(cov.totalMatchingScopeRecords) ||
    !isNonNegInt(cov.scannedCount) ||
    !isPosInt(cov.scanLimit, 100_000) ||
    typeof cov.scanTruncated !== "boolean" ||
    !isSafeString(cov.notice, 800)
  ) {
    throw new Error("Invalid seasonal coverage payload.");
  }

  return {
    organizationId: raw.organizationId,
    checkedAt: raw.checkedAt,
    appliedFilters: { market, language },
    verified: parseSection(raw.verified),
    needsReview: parseSection(raw.needsReview),
    excludedCounts: parseExcluded(raw.excludedCounts),
    coverage: {
      totalWorkspaceRecords: cov.totalWorkspaceRecords,
      totalSeasonalRecords: cov.totalSeasonalRecords,
      totalMatchingScopeRecords: cov.totalMatchingScopeRecords,
      scannedCount: cov.scannedCount,
      scanLimit: cov.scanLimit,
      scanTruncated: cov.scanTruncated,
      notice: cov.notice,
    },
  };
}
