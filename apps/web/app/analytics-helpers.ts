import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_CSV_HEADERS,
  ANALYTICS_DOMAINS,
  ANALYTICS_ROLES,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  ANALYTICS_USAGE_ROLES,
  DOMAIN_STATUS_MAP,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  MAX_ANALYTICS_PLATFORMS,
  MAX_ANALYTICS_TREND_DAYS,
  PUBLICATION_ATTEMPT_STATES,
  PUBLICATION_COHORT_DEFINITION,
  PUBLICATION_OUTCOME_FILTERS,
  PUBLICATION_PLATFORMS_CSV_HEADERS,
  classifyAiCostStatus,
  countUtcDaysInclusive,
  formatCsvRow,
  sanitizeCsvCell,
  serializeAnalyticsCsvReport,
  serializePublicationPlatformsCsv,
  toUtcDateKey,
  type AiCostStatus,
  type AnalyticsCsvReportInput,
  type AnalyticsDomain,
  type PeriodMetricComparison,
  type PublicationAttemptState,
  type PublicationCohortAttemptCounts,
  type PublicationCohortBucket,
  type PublicationCohortIntentStatusCounts,
  type PublicationOutcomeFilter,
  type PublicationPlatformCsvRow,
  type PublicationPlatformExportScope,
  type PublicationPlatformsCsvPayload,
  type TrendPartialReason,
  type TrendWindowSource,
} from "../../../packages/core/analytics";

export {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_CSV_HEADERS,
  ANALYTICS_DOMAINS,
  ANALYTICS_ROLES,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  ANALYTICS_USAGE_ROLES,
  DOMAIN_STATUS_MAP,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  MAX_ANALYTICS_PLATFORMS,
  MAX_ANALYTICS_TREND_DAYS,
  PUBLICATION_ATTEMPT_STATES,
  PUBLICATION_COHORT_DEFINITION,
  PUBLICATION_OUTCOME_FILTERS,
  PUBLICATION_PLATFORMS_CSV_HEADERS,
  classifyAiCostStatus,
  countUtcDaysInclusive,
  formatCsvRow,
  sanitizeCsvCell,
  serializeAnalyticsCsvReport,
  serializePublicationPlatformsCsv,
  toUtcDateKey,
  type AiCostStatus,
  type AnalyticsCsvReportInput,
  type AnalyticsDomain,
  type PeriodMetricComparison,
  type PublicationAttemptState,
  type PublicationCohortAttemptCounts,
  type PublicationCohortBucket,
  type PublicationCohortIntentStatusCounts,
  type PublicationOutcomeFilter,
  type PublicationPlatformCsvRow,
  type PublicationPlatformExportScope,
  type PublicationPlatformsCsvPayload,
  type TrendPartialReason,
  type TrendWindowSource,
};

export type AnalyticsWindow = {
  startDate: string | null;
  endDate: string | null;
};

export interface AnalyticsOverview {
  readOnly: boolean;
  externalAnalyticsAvailable: boolean;
  externalMetricsNotice: string;
  window: AnalyticsWindow;
  content: {
    total: number;
    byStatus: {
      DRAFT: number;
      REVIEW: number;
      APPROVED: number;
      ARCHIVED: number;
    };
    approvalRatePercent: number | null;
    byPlatform: Array<{ platform: string; count: number }>;
  };
  campaigns: {
    total: number;
  };
  assets: {
    total: number;
    active: number;
    archived: number;
    totalBytes: number;
  };
  production: {
    aiJobs: {
      total: number;
      queued: number;
      running: number;
      succeeded: number;
      failed: number;
      canceled: number;
      completionRatePercent: number | null;
    };
    renderJobs: {
      total: number;
      queued: number;
      running: number;
      succeeded: number;
      failed: number;
      canceled: number;
      approved: number;
      completionRatePercent: number | null;
      totalOutputBytes: number;
      avgDurationSeconds: number | null;
    };
    mediaGenerations: {
      total: number;
      queued: number;
      submitting: number;
      pending: number;
      outputReady: number;
      succeeded: number;
      failed: number;
      canceled: number;
      unknown: number;
    };
  };
  publishing: {
    activeConnections: number;
    intents: {
      total: number;
      prepared: number;
      invalidated: number;
      canceled: number;
    };
    schedules: {
      total: number;
      scheduled: number;
      claimed: number;
      canceled: number;
      needsReview: number;
      confirmed: number;
      rejected: number;
    };
    attempts: {
      total: number;
      reserved: number;
      submitting: number;
      unknown: number;
      confirmed: number;
      rejected: number;
      blocked: number;
    };
  };
}

export interface AnalyticsCampaignItem {
  id: string;
  name: string;
  goal: string;
  audience: string;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  contentTotal: number;
  statusCounts: {
    DRAFT: number;
    REVIEW: number;
    APPROVED: number;
    ARCHIVED: number;
  };
  approvalRatePercent: number | null;
  publicationIntentCount: number;
  confirmedPublicationCount: number;
}

export interface AnalyticsCampaignsResponse {
  readOnly: boolean;
  externalAnalyticsAvailable: boolean;
  window: AnalyticsWindow;
  totalCount: number;
  take: number;
  nextCursor: string | null;
  items: AnalyticsCampaignItem[];
}

export interface AnalyticsAiUsageResponse {
  readOnly: boolean;
  restrictedRoles?: readonly string[];
  externalAnalyticsAvailable?: false;
  externalMetricsNotice?: string;
  window: AnalyticsWindow;
  totals: {
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens?: number;
    tokenReportedEvents?: number;
    tokensUnreportedEvents?: number;
    pricedEvents?: number;
    unpricedEvents?: number;
    estimateCoveragePercent?: number | null;
    costStatus?: AiCostStatus;
    estimatedCostUsd: number | null;
    knownEstimatedCostUsd?: number | null;
    avgLatencyMs: number | null;
    mediaGenerations: number;
    mediaQuotedCredits: number;
    mediaQuotedCostUsd: number | null;
    mediaActualCostUsd: number | null;
    mediaActualPricedCount?: number;
    mediaActualUnpricedCount?: number;
    mediaActualCostStatus?: AiCostStatus;
  };
  costSemantics?: {
    estimatesAndActualsCombined: false;
    unknownCostDistinctFromZero: true;
    partialTotalsLabeled: true;
  };
  byProviderModel: Array<{
    provider: string;
    model: string;
    qualityTier: string;
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    pricedEvents?: number;
    unpricedEvents?: number;
    estimateCoveragePercent?: number | null;
    costStatus?: AiCostStatus;
    estimatedCostUsd: number | null;
    knownEstimatedCostUsd?: number | null;
    avgLatencyMs: number | null;
  }>;
  byTask: Array<{
    task: string;
    total: number;
    queued: number;
    running: number;
    succeeded: number;
    failed: number;
    canceled: number;
    completionRatePercent: number | null;
  }>;
  definitions?: typeof ANALYTICS_AI_USAGE_DEFINITIONS;
  provenance?: {
    source: string;
    eventTimestampField: string;
    aggregation: string;
    limitations: string;
  };
}

export interface AnalyticsAiUsageTrendDay {
  date: string;
  events: number;
  succeeded: number;
  failed: number;
  fallbackCount: number;
  unknownOutcomeCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokensUnreportedEvents: number;
  pricedEvents: number;
  unpricedEvents: number;
  estimateCoveragePercent: number | null;
  costStatus: AiCostStatus;
  estimatedCostUsd: number | null;
  knownEstimatedCostUsd: number | null;
  mediaGenerations: number;
  mediaFailed: number;
  mediaQuotedCredits: number;
  mediaActualPricedCount: number;
  mediaActualUnpricedCount: number;
  mediaActualCostStatus: AiCostStatus;
  mediaActualCostUsd: number | null;
  isPartial: boolean;
  partialReason: TrendPartialReason | null;
}

export interface AnalyticsAiUsageTrendsResponse {
  readOnly: true;
  restrictedRoles: readonly string[];
  externalAnalyticsAvailable: false;
  externalMetricsNotice: string;
  bucketGranularity: "UTC_DAY";
  window: AnalyticsWindow & {
    resolvedStartDate: string;
    resolvedEndDate: string;
    startDay: string;
    endDay: string;
    dayCount: number;
    maxDays: number;
    windowSource: TrendWindowSource;
    boundedDefault: boolean;
    isPartial: boolean;
  };
  totals: {
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    tokenReportedEvents: number;
    tokensUnreportedEvents: number;
    pricedEvents: number;
    unpricedEvents: number;
    estimateCoveragePercent: number | null;
    costStatus: AiCostStatus;
    estimatedCostUsd: number | null;
    knownEstimatedCostUsd: number | null;
    mediaGenerations: number;
    mediaFailed: number;
    mediaQuotedCredits: number;
    mediaQuotedCostUsd: number | null;
    mediaActualPricedCount: number;
    mediaActualUnpricedCount: number;
    mediaActualCostStatus: AiCostStatus;
    mediaActualCostUsd: number | null;
  };
  costSemantics: {
    estimatesAndActualsCombined: false;
    unknownCostDistinctFromZero: true;
    partialTotalsLabeled: true;
  };
  days: AnalyticsAiUsageTrendDay[];
  definitions: typeof ANALYTICS_AI_USAGE_DEFINITIONS;
  provenance: {
    source: string;
    eventTimestampField: string;
    aggregation: string;
    limitations: string;
  };
}

export interface AnalyticsDrilldownResponse {
  readOnly: boolean;
  domain: AnalyticsDomain;
  window: AnalyticsWindow;
  totalCount: number;
  take: number;
  nextCursor: string | null;
  items: Array<Record<string, any>>;
}

export interface AnalyticsTrendDay {
  date: string;
  contentCreated: number;
  rendersSucceeded: number;
  confirmedPublications: number;
  isPartial: boolean;
  partialReason: TrendPartialReason | null;
}

export interface AnalyticsTrendsResponse {
  readOnly: boolean;
  externalAnalyticsAvailable: boolean;
  externalMetricsNotice: string;
  bucketGranularity: "UTC_DAY";
  window: AnalyticsWindow & {
    resolvedStartDate: string;
    resolvedEndDate: string;
    startDay: string;
    endDay: string;
    dayCount: number;
    maxDays: number;
    windowSource: TrendWindowSource;
    boundedDefault: boolean;
    isPartial: boolean;
  };
  filters: {
    campaignId: string | null;
    campaignName: string | null;
  };
  totals: {
    contentCreated: number;
    rendersSucceeded: number;
    confirmedPublications: number;
  };
  comparison: {
    previousWindow: {
      startDate: string;
      endDate: string;
      startDay: string;
      endDay: string;
      dayCount: number;
      isPartial: boolean;
    };
    metrics: {
      contentCreated: PeriodMetricComparison;
      rendersSucceeded: PeriodMetricComparison;
      confirmedPublications: PeriodMetricComparison;
    };
  } | null;
  days: AnalyticsTrendDay[];
  dataQuality: {
    undatedSucceededRendersExcluded: number;
    undatedConfirmedAttemptsExcluded: number;
    scheduleOutcomeInferred: false;
  };
  definitions: typeof ANALYTICS_TREND_METRIC_DEFINITIONS;
  provenance: {
    source: string;
    aggregation: string;
    limitations: string;
  };
}

export interface AnalyticsPublicationPlatformsResponse extends PublicationPlatformsCsvPayload {
  readOnly: true;
  externalAnalyticsAvailable: false;
  window: AnalyticsWindow & {
    resolvedStartDate: string;
    resolvedEndDate: string;
    startDay: string;
    endDay: string;
    dayCount: number;
    maxDays: number;
    windowSource: TrendWindowSource;
    boundedDefault: boolean;
    isPartial: boolean;
  };
  previousWindow: {
    startDate: string;
    endDate: string;
    startDay: string;
    endDay: string;
    dayCount: number;
    isPartial: boolean;
  } | null;
  reconciliation: {
    attemptBucketSumMatchesTotal: boolean;
    intentStatusSumMatchesTotal: boolean;
    platformTotalsMatchAggregate: boolean;
    returnedPlatformsCoverAllCurrentIntents?: boolean;
    returnedPlatformsCoverAllPreviousIntents?: boolean | null;
    workspacePartitionReconciled?: boolean;
  };
  provenance: {
    source: string;
    cohortTimestampField: string;
    aggregation: string;
    limitations: string;
  };
}

export const PUBLICATION_OUTCOME_LABELS: Record<
  PublicationOutcomeFilter,
  string
> = {
  NO_ATTEMPT: "No linked attempt",
  RESERVED: "Reserved",
  SUBMITTING: "Submitting",
  UNKNOWN: "Unknown outcome",
  CONFIRMED: "Confirmed",
  REJECTED: "Rejected",
  BLOCKED: "Blocked",
};

export const PUBLICATION_PRESENCE_LABELS: Record<
  "CURRENT_ONLY" | "PREVIOUS_ONLY" | "BOTH",
  string
> = {
  CURRENT_ONLY: "Current only",
  PREVIOUS_ONLY: "Prior only",
  BOTH: "Both periods",
};

export type PublicationPlatformSort =
  | "current_desc"
  | "current_asc"
  | "previous_desc"
  | "previous_asc"
  | "name_asc"
  | "name_desc";

export const PUBLICATION_PLATFORM_SORT_OPTIONS: ReadonlyArray<{
  value: PublicationPlatformSort;
  label: string;
  requiresComparison: boolean;
}> = [
  {
    value: "current_desc",
    label: "Current volume (high to low)",
    requiresComparison: false,
  },
  {
    value: "current_asc",
    label: "Current volume (low to high)",
    requiresComparison: false,
  },
  {
    value: "previous_desc",
    label: "Previous volume (high to low)",
    requiresComparison: true,
  },
  {
    value: "previous_asc",
    label: "Previous volume (low to high)",
    requiresComparison: true,
  },
  {
    value: "name_asc",
    label: "Platform name (A–Z)",
    requiresComparison: false,
  },
  {
    value: "name_desc",
    label: "Platform name (Z–A)",
    requiresComparison: false,
  },
];

function comparePlatformNames(a: string, b: string): number {
  const normA = a.normalize("NFKC");
  const normB = b.normalize("NFKC");
  const cmp = normA.localeCompare(normB, undefined, { sensitivity: "base" });
  if (cmp !== 0) return cmp;
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePlatformCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function resolveEffectivePlatformSort(
  sort: PublicationPlatformSort,
  comparisonAvailable: boolean,
): PublicationPlatformSort {
  if (
    !comparisonAvailable &&
    (sort === "previous_desc" || sort === "previous_asc")
  ) {
    return "current_desc";
  }
  return sort;
}

export function filterAndSortPublicationPlatforms(
  platforms: readonly PublicationPlatformCsvRow[],
  options: {
    search: string;
    sort: PublicationPlatformSort;
    comparisonAvailable: boolean;
  },
): PublicationPlatformCsvRow[] {
  const needle = options.search.trim().normalize("NFKC").toLocaleLowerCase();
  const effectiveSort = resolveEffectivePlatformSort(
    options.sort,
    options.comparisonAvailable,
  );
  const filtered = needle
    ? platforms.filter((entry) =>
        entry.platform.normalize("NFKC").toLocaleLowerCase().includes(needle),
      )
    : [...platforms];

  return filtered.sort((a, b) => {
    const aPrev = options.comparisonAvailable ? (a.previous?.total ?? 0) : 0;
    const bPrev = options.comparisonAvailable ? (b.previous?.total ?? 0) : 0;
    switch (effectiveSort) {
      case "current_asc":
        return (
          a.current.total - b.current.total ||
          bPrev - aPrev ||
          comparePlatformCodeUnits(a.platform, b.platform)
        );
      case "previous_desc":
        return (
          bPrev - aPrev ||
          b.current.total - a.current.total ||
          comparePlatformCodeUnits(a.platform, b.platform)
        );
      case "previous_asc":
        return (
          aPrev - bPrev ||
          b.current.total - a.current.total ||
          comparePlatformCodeUnits(a.platform, b.platform)
        );
      case "name_asc":
        return (
          comparePlatformNames(a.platform, b.platform) ||
          comparePlatformCodeUnits(a.platform, b.platform)
        );
      case "name_desc":
        return (
          comparePlatformNames(b.platform, a.platform) ||
          comparePlatformCodeUnits(b.platform, a.platform)
        );
      case "current_desc":
      default:
        return (
          b.current.total - a.current.total ||
          bPrev - aPrev ||
          comparePlatformCodeUnits(a.platform, b.platform)
        );
    }
  });
}

export const ANALYTICS_DOMAIN_LABELS: Record<AnalyticsDomain, string> = {
  content: "Content",
  renders: "Renders",
  ai: "AI jobs",
  media: "Media",
  publications: "Publications",
};

const READ_ROLES = new Set<string>(ANALYTICS_ROLES);
const USAGE_ROLES = new Set<string>(ANALYTICS_USAGE_ROLES);

export function canReadInternalAnalytics(role: string): boolean {
  return READ_ROLES.has(role);
}

export function canReadAiUsageAnalytics(role: string): boolean {
  return USAGE_ROLES.has(role);
}

export function supportsCampaignFilter(domain: AnalyticsDomain): boolean {
  return domain === "content" || domain === "publications";
}

export function getDomainStatuses(domain: AnalyticsDomain): readonly string[] {
  return DOMAIN_STATUS_MAP[domain];
}

export function formatDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function buildPresetDateRange(
  days: 7 | 30,
  now = new Date(),
): { startDate: string; endDate: string } {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end);
  start.setDate(start.getDate() - (days - 1));
  return {
    startDate: formatDateInput(start),
    endDate: formatDateInput(end),
  };
}

function parseDateInputParts(
  value: string,
): { year: number; month: number; day: number } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(year, month - 1, day);
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function validateAnalyticsDateRange(
  startDate: string,
  endDate: string,
): string | null {
  const start = startDate.trim();
  const end = endDate.trim();
  if (start && !parseDateInputParts(start)) {
    return "Start date must be a valid calendar date.";
  }
  if (end && !parseDateInputParts(end)) {
    return "End date must be a valid calendar date.";
  }
  if (start && end && start > end) {
    return "Start date must be on or before end date.";
  }
  return null;
}

/** Converts YYYY-MM-DD bounds to ISO-8601 UTC instants covering full local calendar days. */
export function toIsoWindowBoundary(
  dateValue: string,
  boundary: "start" | "end",
): string | undefined {
  const parts = parseDateInputParts(dateValue);
  if (!parts) return undefined;
  const dt =
    boundary === "start"
      ? new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0, 0)
      : new Date(parts.year, parts.month - 1, parts.day, 23, 59, 59, 999);
  return dt.toISOString();
}

export function buildAnalyticsQueryString(params: {
  startDate?: string;
  endDate?: string;
  exactStartDate?: string;
  exactEndDate?: string;
  cursor?: string;
  take?: number;
  domain?: AnalyticsDomain;
  status?: string;
  campaignId?: string;
  platform?: string;
  outcome?: string;
  comparePrevious?: boolean;
}): string {
  const search = new URLSearchParams();
  if (params.domain) search.set("domain", params.domain);
  if (params.status) search.set("status", params.status);
  if (
    params.campaignId &&
    (!params.domain || supportsCampaignFilter(params.domain))
  ) {
    search.set("campaignId", params.campaignId);
  }
  if (params.platform && params.domain === "publications") {
    search.set("platform", params.platform);
  }
  if (params.outcome && params.domain === "publications") {
    search.set("outcome", params.outcome);
  }
  if (params.comparePrevious === false) {
    search.set("comparePrevious", "false");
  }
  const isoStart =
    params.exactStartDate ||
    (params.startDate
      ? toIsoWindowBoundary(params.startDate, "start")
      : undefined);
  const isoEnd =
    params.exactEndDate ||
    (params.endDate ? toIsoWindowBoundary(params.endDate, "end") : undefined);
  if (isoStart) search.set("startDate", isoStart);
  if (isoEnd) search.set("endDate", isoEnd);
  if (params.cursor) search.set("cursor", params.cursor);
  if (params.take !== undefined) search.set("take", String(params.take));
  const query = search.toString();
  return query ? `?${query}` : "";
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value}%`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (value === 0) return "$0.00";
  return `$${value.toFixed(5)}`;
}

export function formatDurationSeconds(
  seconds: number | null | undefined,
): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) {
    return "—";
  }
  return `${seconds}s`;
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return "—";
  return `${ms} ms`;
}

export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const lower = value.toLowerCase().replaceAll("_", " ");
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString();
}

export function formatDateRangeSummary(
  startDate: string,
  endDate: string,
): string {
  const start = startDate.trim();
  const end = endDate.trim();
  if (!start && !end) return "All recorded workspace activity";
  if (start && end) return `${start} to ${end}`;
  if (start) return `From ${start}`;
  return `Through ${end}`;
}

export function toExpectedAnalyticsWindow(appliedRange: {
  startDate: string;
  endDate: string;
}): AnalyticsWindow {
  return {
    startDate: appliedRange.startDate
      ? (toIsoWindowBoundary(appliedRange.startDate, "start") ?? null)
      : null,
    endDate: appliedRange.endDate
      ? (toIsoWindowBoundary(appliedRange.endDate, "end") ?? null)
      : null,
  };
}

function isoDatesEqual(
  a: string | null | undefined,
  b: string | null,
): boolean {
  const normA = a ?? null;
  if (normA === b) return true;
  if (normA === null || b === null) return false;
  const parsedA = Date.parse(normA);
  const parsedB = Date.parse(b);
  return (
    Number.isFinite(parsedA) && Number.isFinite(parsedB) && parsedA === parsedB
  );
}

export function analyticsWindowsMatch(
  actual: AnalyticsWindow | undefined,
  expected: AnalyticsWindow,
): boolean {
  if (!actual) return false;
  return (
    isoDatesEqual(actual.startDate, expected.startDate) &&
    isoDatesEqual(actual.endDate, expected.endDate)
  );
}

export function buildCoreAnalyticsScopeKey(
  base: string,
  role: string,
  appliedRange: { startDate: string; endDate: string },
): string {
  return `${base}\u0000${role}\u0000${appliedRange.startDate}\u0000${appliedRange.endDate}`;
}

export function buildTrendsAnalyticsScopeKey(params: {
  base: string;
  role: string;
  appliedRange: { startDate: string; endDate: string };
  campaignId: string;
}): string {
  return [
    params.base,
    params.role,
    params.appliedRange.startDate,
    params.appliedRange.endDate,
    params.campaignId,
  ].join("\u0000");
}

export function buildPublicationPlatformsScopeKey(params: {
  base: string;
  role: string;
  appliedRange: { startDate: string; endDate: string };
  campaignId: string;
  comparePrevious?: boolean;
}): string {
  return [
    params.base,
    params.role,
    params.appliedRange.startDate,
    params.appliedRange.endDate,
    params.campaignId,
    params.comparePrevious === false ? "no-compare" : "compare",
  ].join("\u0000");
}

export function checkAnalyticsTrendsWindowSupport(appliedRange: {
  startDate: string;
  endDate: string;
}): { supported: true; reason: null } | { supported: false; reason: string } {
  const isoStart = appliedRange.startDate
    ? toIsoWindowBoundary(appliedRange.startDate, "start")
    : undefined;
  const isoEnd = appliedRange.endDate
    ? toIsoWindowBoundary(appliedRange.endDate, "end")
    : undefined;
  if (isoStart && isoEnd) {
    const daySpan = countUtcDaysInclusive(
      toUtcDateKey(new Date(isoStart)),
      toUtcDateKey(new Date(isoEnd)),
    );
    if (daySpan > MAX_ANALYTICS_TREND_DAYS) {
      return {
        supported: false,
        reason: `Daily trend series support up to ${MAX_ANALYTICS_TREND_DAYS} UTC days (${daySpan} selected). Narrow the date window or switch to All time (last 30 UTC days).`,
      };
    }
  }
  return { supported: true, reason: null };
}

export function formatSignedDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

export function formatComparisonPercent(
  comparison: PeriodMetricComparison,
): string {
  if (
    comparison.baselineStatus === "ZERO_BASELINE" ||
    comparison.percentChange === null
  ) {
    return "No prior baseline (prev 0)";
  }
  const sign = comparison.percentChange > 0 ? "+" : "";
  return `${sign}${comparison.percentChange}% vs prior (${comparison.previous})`;
}

export function formatTrendPartialLabel(
  isPartial: boolean,
  reason: TrendPartialReason | null,
): string {
  if (!isPartial) return "Complete UTC day";
  if (reason === "IN_PROGRESS_UTC_DAY") return "In-progress UTC day";
  if (reason === "PARTIAL_RANGE_BOUNDARY") return "Partial range boundary";
  return "Incomplete period";
}

export function formatTrendWindowSourceLabel(
  source: TrendWindowSource,
): string {
  switch (source) {
    case "DEFAULT_LAST_30_UTC_DAYS":
      return "Bounded default: last 30 UTC days";
    case "START_BOUNDED_30_UTC_DAYS":
      return "Bounded forward 30 UTC days from start date";
    case "END_BOUNDED_30_UTC_DAYS":
      return "Bounded back 30 UTC days from end date";
    default:
      return "Explicit selected window";
  }
}

export function formatAiCostLabel(params: {
  costUsd: number | null | undefined;
  costStatus?: AiCostStatus;
  pricedCount?: number;
  totalCount?: number;
}): string {
  if (params.costStatus === "NONE") {
    return "$0.00";
  }
  if (params.costStatus === "UNKNOWN") {
    return "Unknown cost";
  }
  if (params.costUsd === null || params.costUsd === undefined) {
    return params.totalCount && params.totalCount > 0 ? "Unknown cost" : "—";
  }
  if (params.costStatus === "PARTIAL") {
    const coverage =
      params.pricedCount !== undefined && params.totalCount !== undefined
        ? `${params.pricedCount}/${params.totalCount} priced`
        : "partial";
    return `${formatUsd(params.costUsd)} (partial: ${coverage})`;
  }
  return formatUsd(params.costUsd);
}

export function formatEstimateCoverage(
  pricedCount: number | undefined,
  totalCount: number | undefined,
  coveragePercent: number | null | undefined,
): string {
  if (!totalCount || totalCount <= 0) {
    return "0/0 (N/A)";
  }
  const priced = pricedCount ?? totalCount;
  const pct = coveragePercent ?? computeRatePercentCompat(priced, totalCount);
  return `${priced}/${totalCount} (${pct}%)`;
}

function computeRatePercentCompat(
  numerator: number,
  denominator: number,
): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function buildDrilldownAnalyticsScopeKey(params: {
  base: string;
  role: string;
  appliedRange: { startDate: string; endDate: string };
  domain: AnalyticsDomain;
  status: string;
  campaignId: string;
  platform?: string;
  outcome?: string;
  exactStartDate?: string;
  exactEndDate?: string;
}): string {
  const effectiveCampaignId = supportsCampaignFilter(params.domain)
    ? params.campaignId
    : "";
  const isPublications = params.domain === "publications";
  return [
    params.base,
    params.role,
    isPublications && params.exactStartDate
      ? params.exactStartDate
      : params.appliedRange.startDate,
    isPublications && params.exactEndDate
      ? params.exactEndDate
      : params.appliedRange.endDate,
    params.domain,
    params.status,
    effectiveCampaignId,
    isPublications ? (params.platform ?? "") : "",
    isPublications ? (params.outcome ?? "") : "",
  ].join("\u0000");
}

export function canExportPublicationPlatformsCsv(input: {
  role: string;
  accessRevoked?: boolean;
  appliedRange: { startDate: string; endDate: string };
  campaignId: string;
  comparePrevious?: boolean;
  loading: boolean;
  error: string;
  unavailableReason: string | null;
  dateError: string;
  data: AnalyticsPublicationPlatformsResponse | null;
}): boolean {
  if (!canReadInternalAnalytics(input.role) || input.accessRevoked) {
    return false;
  }
  if (
    input.loading ||
    input.error ||
    input.unavailableReason ||
    input.dateError
  ) {
    return false;
  }
  if (!input.data) return false;
  const expectedWindow = toExpectedAnalyticsWindow(input.appliedRange);
  if (!analyticsWindowsMatch(input.data.window, expectedWindow)) {
    return false;
  }
  if ((input.data.filters.campaignId ?? "") !== input.campaignId) {
    return false;
  }
  if (
    input.comparePrevious !== undefined &&
    input.data.comparisonAvailable !== input.comparePrevious
  ) {
    return false;
  }
  return true;
}

export function buildPublicationPlatformsCsvReport(input: {
  role: string;
  accessRevoked?: boolean;
  appliedRange: { startDate: string; endDate: string };
  campaignId: string;
  comparePrevious?: boolean;
  data: AnalyticsPublicationPlatformsResponse | null;
  exportScope?: PublicationPlatformExportScope;
  rowsOverride?: readonly PublicationPlatformCsvRow[];
  searchFilter?: string;
  sortOrder?: PublicationPlatformSort;
}): string {
  if (!canReadInternalAnalytics(input.role) || input.accessRevoked) {
    throw new Error(
      "Publication platform export is not permitted for this role.",
    );
  }
  if (!input.data) {
    throw new Error(
      "Publication platform comparison data is unavailable for export.",
    );
  }
  const expectedWindow = toExpectedAnalyticsWindow(input.appliedRange);
  if (!analyticsWindowsMatch(input.data.window, expectedWindow)) {
    throw new Error(
      "Publication platform data does not match the selected date window.",
    );
  }
  if ((input.data.filters.campaignId ?? "") !== input.campaignId) {
    throw new Error(
      "Publication platform data does not match the selected campaign scope.",
    );
  }
  if (
    input.comparePrevious !== undefined &&
    input.data.comparisonAvailable !== input.comparePrevious
  ) {
    throw new Error(
      "Publication platform comparison mode does not match the active toggle.",
    );
  }
  return serializePublicationPlatformsCsv({
    role: input.role,
    generatedAt: new Date().toISOString(),
    data: input.data,
    exportScope: input.exportScope,
    rowsOverride: input.rowsOverride,
    searchFilter: input.searchFilter,
    sortOrder: input.sortOrder,
  });
}

export interface AnalyticsExportCheckInput {
  role: string;
  accessRevoked?: boolean;
  aiUsagePermitted?: boolean;
  appliedRange: { startDate: string; endDate: string };
  drilldownDomain: AnalyticsDomain;
  trendCampaignId?: string;
  pubComparePrevious?: boolean;
  loadingCore: boolean;
  loadingTrends?: boolean;
  loadingPublicationPlatforms?: boolean;
  loadingDrilldown: boolean;
  loadingMoreCampaigns: boolean;
  loadingMoreDrilldown: boolean;
  coreError: string;
  trendsError?: string;
  publicationPlatformsError?: string;
  drilldownError: string;
  campaignMoreError?: string;
  drilldownMoreError?: string;
  trendsUnavailableReason?: string | null;
  dateError: string;
  overview: AnalyticsOverview | null;
  trends?: AnalyticsTrendsResponse | null;
  publicationPlatforms?: AnalyticsPublicationPlatformsResponse | null;
  campaigns: AnalyticsCampaignsResponse | null;
  aiUsage: AnalyticsAiUsageResponse | null;
  aiUsageTrends?: AnalyticsAiUsageTrendsResponse | null;
  drilldown: AnalyticsDrilldownResponse | null;
}

export function canExportAnalyticsReport(
  input: AnalyticsExportCheckInput,
): boolean {
  if (!canReadInternalAnalytics(input.role) || input.accessRevoked) {
    return false;
  }
  if (
    input.loadingCore ||
    input.loadingTrends ||
    input.loadingPublicationPlatforms ||
    input.loadingDrilldown ||
    input.loadingMoreCampaigns ||
    input.loadingMoreDrilldown
  ) {
    return false;
  }
  if (
    input.coreError ||
    input.trendsError ||
    input.publicationPlatformsError ||
    input.drilldownError ||
    input.campaignMoreError ||
    input.drilldownMoreError ||
    input.dateError
  ) {
    return false;
  }
  if (!input.overview || !input.campaigns || !input.drilldown) {
    return false;
  }
  const usageAllowed =
    canReadAiUsageAnalytics(input.role) && input.aiUsagePermitted !== false;
  if (usageAllowed && !input.aiUsage) {
    return false;
  }
  const expectedWindow = toExpectedAnalyticsWindow(input.appliedRange);
  if (
    !analyticsWindowsMatch(input.overview.window, expectedWindow) ||
    !analyticsWindowsMatch(input.campaigns.window, expectedWindow) ||
    !analyticsWindowsMatch(input.drilldown.window, expectedWindow)
  ) {
    return false;
  }
  if (input.trends !== undefined && !input.trendsUnavailableReason) {
    if (!input.trends) return false;
    if (!analyticsWindowsMatch(input.trends.window, expectedWindow)) {
      return false;
    }
    if (
      (input.trends.filters.campaignId ?? "") !== (input.trendCampaignId ?? "")
    ) {
      return false;
    }
  }
  if (
    input.publicationPlatforms !== undefined &&
    !input.trendsUnavailableReason
  ) {
    if (!input.publicationPlatforms) return false;
    if (
      !analyticsWindowsMatch(input.publicationPlatforms.window, expectedWindow)
    ) {
      return false;
    }
    if (
      (input.publicationPlatforms.filters.campaignId ?? "") !==
      (input.trendCampaignId ?? "")
    ) {
      return false;
    }
    if (
      input.pubComparePrevious !== undefined &&
      input.publicationPlatforms.comparisonAvailable !==
        input.pubComparePrevious
    ) {
      return false;
    }
  }
  if (
    usageAllowed &&
    !analyticsWindowsMatch(input.aiUsage?.window, expectedWindow)
  ) {
    return false;
  }
  if (
    usageAllowed &&
    input.aiUsageTrends !== undefined &&
    !input.trendsUnavailableReason
  ) {
    if (!input.aiUsageTrends) return false;
    if (!analyticsWindowsMatch(input.aiUsageTrends.window, expectedWindow)) {
      return false;
    }
  }
  if (input.drilldown.domain !== input.drilldownDomain) {
    return false;
  }
  return true;
}

export function validateAnalyticsOverview(
  overview: unknown,
): asserts overview is AnalyticsOverview {
  if (!overview || typeof overview !== "object") {
    throw new Error("Analytics overview response is invalid.");
  }
  const ov = overview as Record<string, unknown>;
  if (ov.readOnly !== true || ov.externalAnalyticsAvailable !== false) {
    throw new Error(
      "Analytics overview contradicted read-only or external availability contract.",
    );
  }
  const publishing = ov.publishing as Record<string, unknown> | undefined;
  const activeConnections = publishing?.activeConnections;
  if (
    typeof activeConnections !== "number" ||
    !Number.isSafeInteger(activeConnections) ||
    activeConnections < 0
  ) {
    throw new Error(
      "Analytics overview contained an invalid linked channel count.",
    );
  }
}

export function buildAnalyticsReportPayload(input: {
  role: string;
  accessRevoked?: boolean;
  aiUsagePermitted?: boolean;
  appliedRange: { startDate: string; endDate: string };
  drilldownDomain?: AnalyticsDomain;
  trendCampaignId?: string;
  pubComparePrevious?: boolean;
  trendsUnavailableReason?: string | null;
  overview: AnalyticsOverview | null;
  trends?: AnalyticsTrendsResponse | null;
  publicationPlatforms?: AnalyticsPublicationPlatformsResponse | null;
  campaigns: AnalyticsCampaignsResponse | null;
  aiUsage: AnalyticsAiUsageResponse | null;
  aiUsageTrends?: AnalyticsAiUsageTrendsResponse | null;
  drilldown: AnalyticsDrilldownResponse | null;
}) {
  if (!canReadInternalAnalytics(input.role) || input.accessRevoked) {
    throw new Error("Analytics export is not permitted for this role.");
  }
  const expectedWindow = toExpectedAnalyticsWindow(input.appliedRange);
  const usageAllowed =
    canReadAiUsageAnalytics(input.role) && input.aiUsagePermitted !== false;

  if (
    !input.overview ||
    !input.campaigns ||
    !input.drilldown ||
    (usageAllowed && !input.aiUsage)
  ) {
    throw new Error(
      "Analytics report is incomplete for the current selection.",
    );
  }
  validateAnalyticsOverview(input.overview);
  if (
    !analyticsWindowsMatch(input.overview.window, expectedWindow) ||
    !analyticsWindowsMatch(input.campaigns.window, expectedWindow) ||
    !analyticsWindowsMatch(input.drilldown.window, expectedWindow) ||
    (usageAllowed &&
      !analyticsWindowsMatch(input.aiUsage?.window, expectedWindow))
  ) {
    throw new Error("Analytics data does not match the selected date window.");
  }
  if (input.trends !== undefined && !input.trendsUnavailableReason) {
    if (!input.trends) {
      throw new Error(
        "Daily trend series are incomplete for the current selection.",
      );
    }
    if (!analyticsWindowsMatch(input.trends.window, expectedWindow)) {
      throw new Error(
        "Daily trend series do not match the selected date window.",
      );
    }
    if (
      (input.trends.filters.campaignId ?? "") !== (input.trendCampaignId ?? "")
    ) {
      throw new Error(
        "Daily trend series do not match the selected campaign scope.",
      );
    }
  }
  if (
    input.publicationPlatforms !== undefined &&
    !input.trendsUnavailableReason
  ) {
    if (!input.publicationPlatforms) {
      throw new Error(
        "Publication platform comparison is incomplete for the current selection.",
      );
    }
    if (
      !analyticsWindowsMatch(input.publicationPlatforms.window, expectedWindow)
    ) {
      throw new Error(
        "Publication platform comparison does not match the selected date window.",
      );
    }
    if (
      (input.publicationPlatforms.filters.campaignId ?? "") !==
      (input.trendCampaignId ?? "")
    ) {
      throw new Error(
        "Publication platform comparison does not match the selected campaign scope.",
      );
    }
    if (
      input.pubComparePrevious !== undefined &&
      input.publicationPlatforms.comparisonAvailable !==
        input.pubComparePrevious
    ) {
      throw new Error(
        "Publication platform comparison mode does not match the active toggle.",
      );
    }
  }
  if (
    usageAllowed &&
    input.aiUsageTrends !== undefined &&
    !input.trendsUnavailableReason
  ) {
    if (!input.aiUsageTrends) {
      throw new Error(
        "Daily AI usage trend series are incomplete for the current selection.",
      );
    }
    if (!analyticsWindowsMatch(input.aiUsageTrends.window, expectedWindow)) {
      throw new Error(
        "Daily AI usage trend series do not match the selected date window.",
      );
    }
  }
  if (
    input.drilldownDomain &&
    input.drilldown.domain !== input.drilldownDomain
  ) {
    throw new Error(
      "Drill-down data does not match the selected analytics domain.",
    );
  }

  const includedTrends =
    !input.trendsUnavailableReason && input.trends ? input.trends : null;
  const includedPublicationPlatforms =
    !input.trendsUnavailableReason && input.publicationPlatforms
      ? input.publicationPlatforms
      : null;
  const includedAiUsageTrends =
    usageAllowed && !input.trendsUnavailableReason && input.aiUsageTrends
      ? input.aiUsageTrends
      : null;
  const campaignsTruncated =
    input.campaigns.nextCursor !== null ||
    input.campaigns.items.length < input.campaigns.totalCount;
  const drilldownTruncated =
    input.drilldown.nextCursor !== null ||
    input.drilldown.items.length < input.drilldown.totalCount;

  return {
    readOnly: true,
    scope: "internal-workspace-analytics",
    generatedAt: new Date().toISOString(),
    role: input.role,
    externalAnalyticsAvailable: false,
    externalMetricsNotice:
      input.overview.externalMetricsNotice ??
      EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
    window: expectedWindow,
    limits: {
      campaignsPageTake: input.campaigns.take ?? 25,
      drilldownPageTake: input.drilldown.take ?? 15,
      campaignsLoaded: input.campaigns.items.length,
      campaignsTotalCount: input.campaigns.totalCount,
      campaignsTruncated,
      drilldownLoaded: input.drilldown.items.length,
      drilldownTotalCount: input.drilldown.totalCount,
      drilldownTruncated,
      paginationNotice:
        "Loaded campaign and drill-down rows represent only the currently fetched cursor page(s); do not treat loaded rows as complete workspace totals when truncated is true.",
      trendsMaxDays: MAX_ANALYTICS_TREND_DAYS,
      trendsIncluded: includedTrends !== null,
      aiUsageTrendsIncluded: includedAiUsageTrends !== null,
      trendsUnavailableReason: input.trendsUnavailableReason ?? null,
    },
    overview: input.overview,
    trends: includedTrends,
    publicationPlatforms: includedPublicationPlatforms,
    campaigns: input.campaigns,
    aiUsage: usageAllowed ? input.aiUsage : null,
    aiUsageTrends: includedAiUsageTrends,
    drilldown: input.drilldown,
  };
}

export function buildAnalyticsCsvReport(
  input: Parameters<typeof buildAnalyticsReportPayload>[0],
): string {
  const payload = buildAnalyticsReportPayload(input);
  return serializeAnalyticsCsvReport(payload);
}

export function downloadCsvReport(name: string, csvText: string) {
  const url = URL.createObjectURL(
    new Blob([csvText], { type: "text/csv;charset=utf-8;" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
