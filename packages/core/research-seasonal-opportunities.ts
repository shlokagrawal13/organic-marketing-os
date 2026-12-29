import { z } from "zod";
import { researchEvidenceState } from "./research";
import {
  scrubHttpsUrl,
  scrubPersonalDetails,
} from "./research-audience-community";
import type { EvaluableResearchRow } from "./research-explorer";
import {
  calendarEventTypes,
  parseResearchInsight,
  seasonalWindowElapsed,
  type ResearchInsight,
} from "./research-insight";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const MAX_SEASONAL_OPPORTUNITIES_SCAN = 1000;
export const DEFAULT_SEASONAL_PAGE_SIZE = 20;
export const MAX_SEASONAL_PAGE_SIZE = 50;

export type SeasonalMarketMatch =
  "EXACT" | "DECLARED_NO_FILTER" | "UNSPECIFIED_MARKET" | "GLOBAL_AMBIGUOUS";

export type SeasonalEventTimingStatus = "DECLARED" | "UNKNOWN";

export type SeasonalCandidateRow = EvaluableResearchRow & {
  createdBy?: string | null;
};

export interface SeasonalOpportunityItem {
  id: string;
  revision: number;
  title: string;
  eventName: string | null;
  eventType: (typeof calendarEventTypes)[number] | null;
  eventTimingStatus: SeasonalEventTimingStatus;
  declaredStartDate: string | null;
  declaredEndDate: string | null;
  declaredTimeZone: string | null;
  observedDate: string | null;
  temporalScope: EvaluableResearchRow["temporalScope"];
  reviewStatus: EvaluableResearchRow["reviewStatus"];
  freshness: "MISSING" | "STALE" | "CURRENT";
  freshnessReason: string;
  expiresAt: string | null;
  market: string;
  language: string;
  marketMatch: SeasonalMarketMatch;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceKey: string;
  summaryPreview: string;
  culturalContext: string | null;
  businessRelevance: string | null;
  proposedOpportunity: string | null;
  whyMatched: string;
  reviewReasons: string[];
  nextStep: string;
  isDuplicateCandidate: boolean;
  duplicateGroupSize: number;
}

export interface SeasonalOpportunitySection {
  items: SeasonalOpportunityItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  distinctSourceCount: number;
}

export interface SeasonalExcludedCounts {
  rejected: number;
  unauthorized: number;
  expiredOrStale: number;
  elapsedEventWindow: number;
  historical: number;
  otherMarketOrLanguage: number;
  crossTenantOrCategory: number;
}

export interface ResearchSeasonalOpportunitiesResponse {
  organizationId: string;
  checkedAt: string;
  appliedFilters: {
    market: string | null;
    language: string | null;
  };
  verified: SeasonalOpportunitySection;
  needsReview: SeasonalOpportunitySection;
  excludedCounts: SeasonalExcludedCounts;
  coverage: {
    totalWorkspaceRecords: number;
    totalSeasonalRecords: number;
    totalMatchingScopeRecords: number;
    scannedCount: number;
    scanLimit: number;
    scanTruncated: boolean;
    notice: string;
  };
}

const optionalTrimmedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .transform((value) => (value ? value : undefined));

export const researchSeasonalQuerySchema = z
  .object({
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    verifiedPage: z.coerce.number().int().min(1).max(1000).default(1),
    reviewPage: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_SEASONAL_PAGE_SIZE)
      .default(DEFAULT_SEASONAL_PAGE_SIZE),
  })
  .strict();

export type ResearchSeasonalQuery = z.infer<typeof researchSeasonalQuerySchema>;

export function buildSeasonalOpportunitiesQueryString(filters: {
  market: string;
  language: string;
  verifiedPage?: number;
  reviewPage?: number;
  pageSize?: number;
}): string {
  const params = new URLSearchParams();
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.verifiedPage && filters.verifiedPage > 1) {
    params.set("verifiedPage", String(filters.verifiedPage));
  }
  if (filters.reviewPage && filters.reviewPage > 1) {
    params.set("reviewPage", String(filters.reviewPage));
  }
  if (filters.pageSize && filters.pageSize !== DEFAULT_SEASONAL_PAGE_SIZE) {
    params.set("pageSize", String(filters.pageSize));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function cleanText(value: string, maxLen = 400): string {
  const scrubbed = scrubPersonalDetails(value).cleaned.trim();
  if (scrubbed.length <= maxLen) return scrubbed;
  return `${scrubbed.slice(0, maxLen - 1).trimEnd()}…`;
}

function normalizeMarketToken(value: string): string {
  return value.trim().toLowerCase();
}

function isGlobalMarketLabel(value: string): boolean {
  const norm = normalizeMarketToken(value);
  return norm === "global" || norm === "worldwide" || norm === "all markets";
}

function toUtcDateOnly(value: Date | string | null): string | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function compareSeasonalItems(
  a: SeasonalOpportunityItem & {
    sortObservedMs: number;
    sortUpdatedMs: number;
  },
  b: SeasonalOpportunityItem & {
    sortObservedMs: number;
    sortUpdatedMs: number;
  },
): number {
  const aDeclared = a.declaredStartDate ?? "";
  const bDeclared = b.declaredStartDate ?? "";
  if (aDeclared && bDeclared) {
    if (aDeclared !== bDeclared) return aDeclared < bDeclared ? -1 : 1;
  } else if (aDeclared !== bDeclared) {
    return aDeclared ? -1 : 1;
  }
  if (a.sortObservedMs !== b.sortObservedMs) {
    return b.sortObservedMs - a.sortObservedMs;
  }
  if (a.sortUpdatedMs !== b.sortUpdatedMs) {
    return b.sortUpdatedMs - a.sortUpdatedMs;
  }
  return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

function stripSortMeta(
  row: SeasonalOpportunityItem & {
    sortObservedMs: number;
    sortUpdatedMs: number;
  },
): SeasonalOpportunityItem {
  const { sortObservedMs: _obs, sortUpdatedMs: _upd, ...rest } = row;
  return rest;
}

function annotateDuplicates(items: SeasonalOpportunityItem[]): void {
  const counts = new Map<string, number>();
  for (const item of items) {
    const labelKey = (item.eventName ?? item.title).trim().toLowerCase();
    const key = [
      labelKey,
      item.declaredStartDate ?? "unknown",
      item.declaredEndDate ?? "unknown",
      item.sourceKey,
      normalizeMarketToken(item.market),
      item.language.trim().toLowerCase(),
    ].join("|");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of items) {
    const labelKey = (item.eventName ?? item.title).trim().toLowerCase();
    const key = [
      labelKey,
      item.declaredStartDate ?? "unknown",
      item.declaredEndDate ?? "unknown",
      item.sourceKey,
      normalizeMarketToken(item.market),
      item.language.trim().toLowerCase(),
    ].join("|");
    const size = counts.get(key) ?? 1;
    item.duplicateGroupSize = size;
    item.isDuplicateCandidate = size > 1;
  }
}

function countDistinctSources(items: SeasonalOpportunityItem[]): number {
  const seen = new Set<string>();
  for (const item of items) {
    if (item.sourceKey && item.sourceKey !== "missing") {
      seen.add(item.sourceKey);
    }
  }
  return seen.size;
}

function paginateSection(
  items: SeasonalOpportunityItem[],
  requestedPage: number,
  pageSize: number,
): SeasonalOpportunitySection {
  const distinctSourceCount = countDistinctSources(items);
  const start = (requestedPage - 1) * pageSize;
  const pageItems = items.slice(start, start + pageSize);
  return {
    items: pageItems,
    total: items.length,
    page: requestedPage,
    pageSize,
    hasMore: start + pageItems.length < items.length,
    distinctSourceCount,
  };
}

export function buildSeasonalOpportunitiesReport({
  organizationId,
  rows,
  market,
  language,
  now = new Date(),
  verifiedPage = 1,
  reviewPage = 1,
  pageSize = DEFAULT_SEASONAL_PAGE_SIZE,
  totalWorkspaceRecords,
  totalSeasonalRecords,
  totalMatchingScopeRecords,
  scanLimit = MAX_SEASONAL_OPPORTUNITIES_SCAN,
  scanTruncated = false,
}: {
  organizationId: string;
  rows: SeasonalCandidateRow[];
  market?: string;
  language?: string;
  now?: Date;
  verifiedPage?: number;
  reviewPage?: number;
  pageSize?: number;
  totalWorkspaceRecords: number;
  totalSeasonalRecords: number;
  totalMatchingScopeRecords: number;
  scanLimit?: number;
  scanTruncated?: boolean;
}): ResearchSeasonalOpportunitiesResponse {
  const appliedMarket = market?.trim() || null;
  const appliedLanguage = language?.trim() || null;
  const marketFilterNorm = appliedMarket
    ? normalizeMarketToken(appliedMarket)
    : null;
  const languageFilterNorm = appliedLanguage
    ? appliedLanguage.toLowerCase()
    : null;

  const excludedCounts: SeasonalExcludedCounts = {
    rejected: 0,
    unauthorized: 0,
    expiredOrStale: 0,
    elapsedEventWindow: 0,
    historical: 0,
    otherMarketOrLanguage: 0,
    crossTenantOrCategory: 0,
  };

  type SortableItem = SeasonalOpportunityItem & {
    sortObservedMs: number;
    sortUpdatedMs: number;
  };
  const verifiedAll: SortableItem[] = [];
  const reviewAll: SortableItem[] = [];

  for (const row of rows) {
    if (row.organizationId !== organizationId || row.category !== "SEASONAL") {
      excludedCounts.crossTenantOrCategory += 1;
      continue;
    }

    if (row.authorizedSource !== true) {
      excludedCounts.unauthorized += 1;
      continue;
    }

    if (row.reviewStatus === "REJECTED") {
      excludedCounts.rejected += 1;
      continue;
    }

    if (row.temporalScope === "HISTORICAL") {
      excludedCounts.historical += 1;
      continue;
    }

    if (row.temporalScope === "EXPIRED") {
      excludedCounts.expiredOrStale += 1;
      continue;
    }

    const rowMarketNorm = normalizeMarketToken(row.market ?? "");
    const rowLangNorm = (row.language ?? "").trim().toLowerCase();

    if (languageFilterNorm && rowLangNorm !== languageFilterNorm) {
      excludedCounts.otherMarketOrLanguage += 1;
      continue;
    }

    let marketMatch: SeasonalMarketMatch = "DECLARED_NO_FILTER";
    if (marketFilterNorm) {
      if (rowMarketNorm === marketFilterNorm) {
        marketMatch = "EXACT";
      } else if (!rowMarketNorm) {
        marketMatch = "UNSPECIFIED_MARKET";
      } else if (isGlobalMarketLabel(rowMarketNorm)) {
        marketMatch = "GLOBAL_AMBIGUOUS";
      } else {
        excludedCounts.otherMarketOrLanguage += 1;
        continue;
      }
    } else if (!rowMarketNorm) {
      marketMatch = "UNSPECIFIED_MARKET";
    } else if (isGlobalMarketLabel(rowMarketNorm)) {
      marketMatch = "GLOBAL_AMBIGUOUS";
    }

    let parsedInsight: ResearchInsight | null = null;
    let insightIssue: string | null = null;
    let eventElapsed = false;
    try {
      parsedInsight = parseResearchInsight(row.insight, row.category);
      if (parsedInsight && parsedInsight.kind === "SEASONAL") {
        eventElapsed = seasonalWindowElapsed(parsedInsight, now);
      }
    } catch {
      insightIssue =
        "Structured seasonal insight needs correction before approval.";
    }

    if (eventElapsed) {
      excludedCounts.elapsedEventWindow += 1;
      continue;
    }

    const evidenceState = researchEvidenceState(row, now);
    if (evidenceState.freshness === "STALE") {
      excludedCounts.expiredOrStale += 1;
      continue;
    }

    const seasonalInsight =
      parsedInsight && parsedInsight.kind === "SEASONAL" ? parsedInsight : null;

    const declaredTiming =
      seasonalInsight?.dateStatus === "DECLARED" &&
      seasonalInsight.startDate &&
      seasonalInsight.endDate;

    const sourceUrl = scrubHttpsUrl(row.sourceUrl);
    const sourceLabel = row.sourceLabel
      ? scrubPersonalDetails(row.sourceLabel).cleaned.trim() || null
      : null;
    const identity = canonicalTrendSourceIdentity(sourceUrl, sourceLabel);
    const sourceKey =
      sourceUrl || sourceLabel ? (identity.sourceKey ?? "missing") : "missing";

    const reviewReasons: string[] = [];
    if (row.reviewStatus !== "ACCEPTED") {
      reviewReasons.push("Pending analyst review before planning use.");
    }
    if (evidenceState.freshness === "MISSING") {
      reviewReasons.push(
        "Missing valid HTTPS citation, source label, or non-future observation date.",
      );
    }
    if (insightIssue) {
      reviewReasons.push(insightIssue);
    }
    if (appliedMarket && marketMatch === "UNSPECIFIED_MARKET") {
      reviewReasons.push(
        `No market declared on record; confirm relevance to ${appliedMarket}.`,
      );
    } else if (appliedMarket && marketMatch === "GLOBAL_AMBIGUOUS") {
      reviewReasons.push(
        `Record is labeled ${row.market.trim()} rather than ${appliedMarket}; confirm regional relevance.`,
      );
    }

    const whyParts: string[] = ["Category: Seasonal"];
    if (marketMatch === "EXACT" && appliedMarket) {
      whyParts.push(`exact market match (${appliedMarket})`);
    } else if (marketMatch === "UNSPECIFIED_MARKET") {
      whyParts.push(
        appliedMarket
          ? `market unspecified (ambiguous for ${appliedMarket})`
          : "market unspecified — verify regional applicability",
      );
    } else if (marketMatch === "GLOBAL_AMBIGUOUS") {
      whyParts.push(
        appliedMarket
          ? `global scope (ambiguous for ${appliedMarket})`
          : "global scope — verify regional applicability",
      );
    } else if (row.market.trim()) {
      whyParts.push(`declared market (${row.market.trim()})`);
    }
    if (appliedLanguage) {
      whyParts.push(`exact language match (${appliedLanguage})`);
    }
    if (declaredTiming) {
      whyParts.push(
        `declared event window ${seasonalInsight.startDate} to ${seasonalInsight.endDate}` +
          (seasonalInsight.timeZone
            ? ` (${seasonalInsight.timeZone})`
            : " (time zone not specified)"),
      );
    } else {
      whyParts.push("event timing unknown (no dates inferred)");
    }

    const item: SortableItem = {
      id: row.id,
      revision: row.revision,
      title: cleanText(row.title, 180),
      eventName: seasonalInsight
        ? cleanText(seasonalInsight.eventName, 160)
        : null,
      eventType: seasonalInsight ? seasonalInsight.eventType : null,
      eventTimingStatus: declaredTiming ? "DECLARED" : "UNKNOWN",
      declaredStartDate: declaredTiming ? seasonalInsight.startDate : null,
      declaredEndDate: declaredTiming ? seasonalInsight.endDate : null,
      declaredTimeZone:
        declaredTiming && seasonalInsight.timeZone
          ? seasonalInsight.timeZone
          : null,
      observedDate: toUtcDateOnly(row.observedAt),
      temporalScope: row.temporalScope,
      reviewStatus: row.reviewStatus,
      freshness: evidenceState.freshness,
      freshnessReason: evidenceState.freshnessReason,
      expiresAt: evidenceState.expiresAt,
      market: row.market.trim(),
      language: row.language.trim(),
      marketMatch,
      sourceUrl,
      sourceLabel,
      sourceKey,
      summaryPreview: cleanText(row.summary, 240),
      culturalContext: seasonalInsight
        ? cleanText(seasonalInsight.culturalContext, 280)
        : null,
      businessRelevance: seasonalInsight
        ? cleanText(seasonalInsight.businessRelevance, 280)
        : null,
      proposedOpportunity: seasonalInsight
        ? cleanText(seasonalInsight.proposedOpportunity, 280)
        : null,
      whyMatched: `${whyParts.join("; ")}.`,
      reviewReasons,
      nextStep:
        reviewReasons.length > 0
          ? "Inspect original evidence, complete citation or market checks, and verify event dates before use."
          : declaredTiming
            ? "Inspect original evidence and confirm the declared window still fits your publishing calendar."
            : "Inspect original evidence to confirm event dates in your target time zone before planning.",
      isDuplicateCandidate: false,
      duplicateGroupSize: 1,
      sortObservedMs: row.observedAt ? new Date(row.observedAt).getTime() : 0,
      sortUpdatedMs: new Date(row.updatedAt).getTime(),
    };

    const isVerified =
      reviewReasons.length === 0 && evidenceState.eligibleForStrategy;
    if (isVerified) {
      verifiedAll.push(item);
    } else {
      reviewAll.push(item);
    }
  }

  verifiedAll.sort(compareSeasonalItems);
  reviewAll.sort(compareSeasonalItems);

  const verifiedClean = verifiedAll.map(stripSortMeta);
  const reviewClean = reviewAll.map(stripSortMeta);
  annotateDuplicates([...verifiedClean, ...reviewClean]);

  const verified = paginateSection(verifiedClean, verifiedPage, pageSize);
  const needsReview = paginateSection(reviewClean, reviewPage, pageSize);

  const totalExcluded =
    excludedCounts.rejected +
    excludedCounts.unauthorized +
    excludedCounts.expiredOrStale +
    excludedCounts.elapsedEventWindow +
    excludedCounts.historical +
    excludedCounts.otherMarketOrLanguage +
    excludedCounts.crossTenantOrCategory;

  const notice = scanTruncated
    ? `Partial bounded scan: inspected the newest ${rows.length} of ${totalMatchingScopeRecords} matching seasonal records (limit ${scanLimit}). This shortlist is not complete; apply narrower market or language filters.`
    : `Read-only shortlist from ${rows.length} scanned seasonal record${rows.length === 1 ? "" : "s"} (${totalExcluded} excluded by authorization, review, age, event window, or scope filters). Suggestions only — no live demand data or generated content.`;

  return {
    organizationId,
    checkedAt: now.toISOString(),
    appliedFilters: {
      market: appliedMarket,
      language: appliedLanguage,
    },
    verified,
    needsReview,
    excludedCounts,
    coverage: {
      totalWorkspaceRecords,
      totalSeasonalRecords,
      totalMatchingScopeRecords,
      scannedCount: rows.length,
      scanLimit,
      scanTruncated,
      notice,
    },
  };
}
