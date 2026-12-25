import {
  buildAnalyticsQueryString,
  toIsoWindowBoundary,
} from "./analytics-helpers";
import {
  validateContentOutcomesResponse,
  type ContentOutcomeGroup,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
} from "../../../packages/core/analytics-content";

export {
  validateContentOutcomesResponse,
  type ContentOutcomeGroup,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
};

export const CONTENT_PRESENCE_LABELS: Record<ContentOutcomePresence, string> = {
  CURRENT_ONLY: "Current only",
  PREVIOUS_ONLY: "Prior only",
  BOTH: "Both periods",
  COMPARISON_UNAVAILABLE: "No comparison",
};

export function extractOrganizationIdFromBase(base: string): string {
  const match = /^\/workspaces\/([^/?#]+)$/.exec(base.trim());
  return match ? decodeURIComponent(match[1]) : "";
}

export function buildContentOutcomesScopeKey(params: {
  base: string;
  role: string;
  startDate: string;
  endDate: string;
  campaignId: string;
  comparePrevious: boolean;
}): string {
  const isoStart = params.startDate
    ? (toIsoWindowBoundary(params.startDate, "start") ?? "")
    : "";
  const isoEnd = params.endDate
    ? (toIsoWindowBoundary(params.endDate, "end") ?? "")
    : "";
  const bounded = Boolean(isoStart && isoEnd);
  return [
    params.base,
    params.role,
    isoStart,
    isoEnd,
    params.campaignId,
    bounded && params.comparePrevious ? "cmp1" : "cmp0",
  ].join("|");
}

export function buildContentOutcomesQuery(params: {
  startDate: string;
  endDate: string;
  campaignId: string;
  comparePrevious: boolean;
}): {
  queryString: string;
  isoStartDate: string | null;
  isoEndDate: string | null;
  bounded: boolean;
} {
  const isoStartDate = params.startDate
    ? (toIsoWindowBoundary(params.startDate, "start") ?? null)
    : null;
  const isoEndDate = params.endDate
    ? (toIsoWindowBoundary(params.endDate, "end") ?? null)
    : null;
  const bounded = Boolean(isoStartDate && isoEndDate);
  const queryString = buildAnalyticsQueryString({
    exactStartDate: isoStartDate ?? undefined,
    exactEndDate: isoEndDate ?? undefined,
    campaignId: params.campaignId || undefined,
    comparePrevious: bounded ? params.comparePrevious : undefined,
  });
  return { queryString, isoStartDate, isoEndDate, bounded };
}

export function formatOutcomeApprovalRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "—";
  return `${rate}%`;
}

export function formatOutcomeDeltaLabel(
  delta: number,
  baselineStatus: "ZERO_BASELINE" | "NON_ZERO_BASELINE",
  percentChange: number | null,
): string {
  const signed = delta > 0 ? `+${delta}` : String(delta);
  if (baselineStatus === "ZERO_BASELINE" || percentChange === null) {
    return `${signed} (No prior baseline)`;
  }
  const pctSigned =
    percentChange > 0 ? `+${percentChange}%` : `${percentChange}%`;
  return `${signed} (${pctSigned})`;
}

export function formatOutcomeWindowRange(
  startIso: string | null,
  endIso: string | null,
): string {
  if (!startIso && !endIso) return "All recorded UTC time";
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toISOString().slice(0, 10) + " UTC";
  };
  if (startIso && endIso) return `${fmt(startIso)} – ${fmt(endIso)}`;
  if (startIso) return `From ${fmt(startIso)}`;
  return `Through ${fmt(endIso!)}`;
}
