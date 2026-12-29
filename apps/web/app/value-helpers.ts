import {
  TIME_SAVED_BENCHMARK_VERSION,
  TIME_SAVED_METHODOLOGY_NOTICE,
  TIME_SAVED_ROLES,
  serializeTimeSavedCsvReport,
  type TimeSavedBenchmarkDefinition,
  type TimeSavedComparison,
  type TimeSavedExportQuery,
  type TimeSavedReport,
  type TimeSavedReportCoverage,
} from "../../../packages/core/time-saved";
import {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
  type CommandCenterAlert,
  type CommandCenterTargetView,
  type OnboardingMilestone,
  type OnboardingProgressSummary,
} from "../../../packages/core/onboarding";

export {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
  TIME_SAVED_BENCHMARK_VERSION,
  TIME_SAVED_METHODOLOGY_NOTICE,
  TIME_SAVED_ROLES,
  serializeTimeSavedCsvReport,
  type CommandCenterAlert,
  type CommandCenterTargetView,
  type OnboardingMilestone,
  type OnboardingProgressSummary,
  type TimeSavedBenchmarkDefinition,
  type TimeSavedComparison,
  type TimeSavedExportQuery,
  type TimeSavedReport,
  type TimeSavedReportCoverage,
};

export interface CommandCenterSocialHealthReasons {
  unsupportedProvider: number;
  refreshUncertain: number;
  grantExpired: number;
  accessTokenExpired: number;
  missingUploadScope: number;
}

export type CommandCenterSocialHealth =
  | {
      availableForRole: true;
      organizationId: string;
      evaluatedAt: string;
      liveVerified: false;
      expiringWindowHours: number;
      linkedCount: number;
      locallyEligibleCount: number;
      needsAttentionCount: number;
      expiringSoonCount: number;
      unknownRefreshExpiryCount: number;
      reasons: CommandCenterSocialHealthReasons;
    }
  | {
      availableForRole: false;
      reason: string;
    };

export interface CommandCenterResponse {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  today: {
    timezone: string;
    localDate: string;
  };
  onboarding: OnboardingProgressSummary;
  todaysPlan: {
    scheduledTodayCount: number;
    plannedTodayCount: number;
    contentInReviewCount: number;
    aiAwaitingReviewCount: number;
    schedules: Array<{
      id: string;
      dueAt: string;
      status: string;
      platform: string;
      contentId: string;
      contentTitle: string;
    }>;
  };
  contentReady: {
    approvedContentCount: number;
    approvedRenderCount: number;
    preparedIntentsCount: number;
    items: Array<{
      id: string;
      title: string;
      platform: string;
      revision: number;
      updatedAt: string;
    }>;
  };
  alerts: CommandCenterAlert[];
  socialHealth?: CommandCenterSocialHealth;
  timeSaved:
    | {
        availableForRole: true;
        benchmarkVersion: string;
        coverage?: TimeSavedReportCoverage;
        window: TimeSavedReport["window"];
        current: TimeSavedReport["summary"]["current"];
        comparison: TimeSavedComparison;
        historical: TimeSavedReport["summary"]["historical"];
      }
    | {
        availableForRole: false;
        reason: string;
      };
  externalMetrics: {
    available: boolean;
    reason: string;
  };
}

export type TimeSavedRangePreset = "7" | "30" | "90" | "custom";
export type TimeSavedTab = "automation" | "content" | "campaign" | "benchmarks";

export function canReadTimeSaved(role: string | null | undefined): boolean {
  return Boolean(
    role && (TIME_SAVED_ROLES as readonly string[]).includes(role),
  );
}

export function formatMinutesHuman(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) {
    return "0m";
  }
  const safe = Math.max(0, minutes);
  if (safe > 0 && safe < 1) {
    const secs = Math.max(1, Math.round(safe * 60));
    return `${secs}s`;
  }
  const totalRounded = Math.round(safe);
  const hours = Math.floor(totalRounded / 60);
  const mins = totalRounded % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatTimeSavedDelta(comparison: TimeSavedComparison): string {
  const prefix = comparison.incompleteCoverage
    ? "Partial source coverage · "
    : "";
  if (
    comparison.direction === "NO_BASELINE" ||
    comparison.deltaPercent === null
  ) {
    return `${prefix}No prior-period baseline`;
  }
  const sign =
    comparison.deltaMinutes > 0 ? "+" : comparison.deltaMinutes < 0 ? "-" : "";
  const absDelta = formatMinutesHuman(Math.abs(comparison.deltaMinutes));
  const pctSign = comparison.deltaPercent > 0 ? "+" : "";
  return `${prefix}${sign}${absDelta} (${pctSign}${comparison.deltaPercent}%) vs prior period`;
}

export function validateTimeSavedCustomRange(
  startDay: string,
  endDay: string,
):
  | { valid: true; startDate: string; endDate: string }
  | { valid: false; error: string } {
  const isoDay = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoDay.test(startDay) || !isoDay.test(endDay)) {
    return {
      valid: false,
      error: "Choose valid start and end calendar dates.",
    };
  }
  const start = new Date(`${startDay}T00:00:00.000Z`);
  const end = new Date(`${endDay}T23:59:59.999Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    return {
      valid: false,
      error: "Choose valid start and end calendar dates.",
    };
  }
  if (start > end) {
    return { valid: false, error: "Start date must be on or before end date." };
  }
  const spanDays =
    Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (spanDays > 366) {
    return { valid: false, error: "Custom date range cannot exceed 366 days." };
  }
  return {
    valid: true,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
  };
}

export function buildTimeSavedQueryParams(input: {
  preset: TimeSavedRangePreset;
  customStartDay?: string;
  customEndDay?: string;
  q?: string;
  contentSkip: number;
  contentTake: number;
  campaignSkip: number;
  campaignTake: number;
}): { ok: true; query: string } | { ok: false; error: string } {
  const params = new URLSearchParams();
  if (input.preset === "custom") {
    const check = validateTimeSavedCustomRange(
      input.customStartDay ?? "",
      input.customEndDay ?? "",
    );
    if (!check.valid) return { ok: false, error: check.error };
    params.set("startDate", check.startDate);
    params.set("endDate", check.endDate);
  } else {
    params.set("days", input.preset);
  }
  const trimmedQ = input.q?.trim();
  if (trimmedQ) params.set("q", trimmedQ);
  params.set("contentSkip", String(Math.max(0, input.contentSkip)));
  params.set("contentTake", String(Math.max(1, input.contentTake)));
  params.set("campaignSkip", String(Math.max(0, input.campaignSkip)));
  params.set("campaignTake", String(Math.max(1, input.campaignTake)));
  return { ok: true, query: params.toString() };
}

export function buildTimeSavedScopeKey(input: {
  base: string;
  role: string;
  queryString: string;
}): string {
  return `${input.base}|${input.role}|${input.queryString}`;
}

export function isReportFreshForScope(input: {
  report: TimeSavedReport | null;
  reportScopeKey: string | null;
  activeScopeKey: string | null;
  loading: boolean;
  error: string;
  role: string;
}): boolean {
  if (!canReadTimeSaved(input.role)) return false;
  if (input.loading || Boolean(input.error) || !input.report) return false;
  if (!input.reportScopeKey || !input.activeScopeKey) return false;
  return input.reportScopeKey === input.activeScopeKey;
}

export function triggerCsvDownload(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatLocalTimeInZone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString().slice(11, 16) + " UTC";
  }
}
