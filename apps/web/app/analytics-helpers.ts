import {
  ANALYTICS_DOMAINS,
  ANALYTICS_ROLES,
  ANALYTICS_USAGE_ROLES,
  DOMAIN_STATUS_MAP,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  type AnalyticsDomain,
} from "../../../packages/core/analytics";

export {
  ANALYTICS_DOMAINS,
  ANALYTICS_ROLES,
  ANALYTICS_USAGE_ROLES,
  DOMAIN_STATUS_MAP,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  type AnalyticsDomain,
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
  window: AnalyticsWindow;
  totals: {
    events: number;
    succeeded: number;
    failed: number;
    fallbackCount: number;
    unknownOutcomeCount: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    avgLatencyMs: number | null;
    mediaGenerations: number;
    mediaQuotedCredits: number;
    mediaQuotedCostUsd: number;
    mediaActualCostUsd: number;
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
    estimatedCostUsd: number;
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
  cursor?: string;
  take?: number;
  domain?: AnalyticsDomain;
  status?: string;
  campaignId?: string;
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
  const isoStart = params.startDate
    ? toIsoWindowBoundary(params.startDate, "start")
    : undefined;
  const isoEnd = params.endDate
    ? toIsoWindowBoundary(params.endDate, "end")
    : undefined;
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

export function buildAnalyticsReportPayload(input: {
  role: string;
  appliedRange: { startDate: string; endDate: string };
  overview: AnalyticsOverview | null;
  campaigns: AnalyticsCampaignsResponse | null;
  aiUsage: AnalyticsAiUsageResponse | null;
  drilldown: AnalyticsDrilldownResponse | null;
}) {
  return {
    readOnly: true,
    scope: "internal-workspace-analytics",
    generatedAt: new Date().toISOString(),
    role: input.role,
    externalAnalyticsAvailable: false,
    externalMetricsNotice:
      input.overview?.externalMetricsNotice ??
      EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
    window: {
      startDate: input.appliedRange.startDate
        ? (toIsoWindowBoundary(input.appliedRange.startDate, "start") ?? null)
        : null,
      endDate: input.appliedRange.endDate
        ? (toIsoWindowBoundary(input.appliedRange.endDate, "end") ?? null)
        : null,
    },
    limits: {
      campaignsPageTake: input.campaigns?.take ?? 25,
      drilldownPageTake: input.drilldown?.take ?? 15,
      campaignsLoaded: input.campaigns?.items.length ?? 0,
      drilldownLoaded: input.drilldown?.items.length ?? 0,
    },
    overview: input.overview,
    campaigns: input.campaigns,
    aiUsage: input.aiUsage,
    drilldown: input.drilldown,
  };
}
