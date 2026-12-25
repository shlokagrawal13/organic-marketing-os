import {
  buildAnalyticsQueryString,
  toIsoWindowBoundary,
} from "./analytics-helpers";
import {
  findForbiddenContentOutcomeFields,
  validateContentOutcomesResponse,
  type ContentItemOutcomesDetailResponse,
  type ContentOutcomeGroup,
  type ContentOutcomeGroupItem,
  type ContentOutcomeItemsResponse,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
} from "../../../packages/core/analytics-content";

export {
  validateContentOutcomesResponse,
  type ContentItemOutcomesDetailResponse,
  type ContentOutcomeGroup,
  type ContentOutcomeGroupItem,
  type ContentOutcomeItemsResponse,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
};

export type SelectedOutcomeGroup = {
  platform: string;
  format: string;
  platformLabel: string;
  formatLabel: string;
  isUnknownPlatform: boolean;
  isUnknownFormat: boolean;
  period: "current" | "previous" | "all";
  periodLabel: string;
  campaignId: string;
  campaignName: string | null;
  startDate: string | null;
  endDate: string | null;
  displayStartDate: string | null;
  displayEndDate: string | null;
};

export function buildContentOutcomeItemsQuery(params: {
  group: SelectedOutcomeGroup;
  status?: string;
  cursor?: string;
  take?: number;
}): string {
  const sp = new URLSearchParams();
  sp.set("period", params.group.period);
  if (params.group.startDate) sp.set("startDate", params.group.startDate);
  if (params.group.endDate) sp.set("endDate", params.group.endDate);
  if (params.group.campaignId) sp.set("campaignId", params.group.campaignId);
  if (params.group.isUnknownPlatform) {
    sp.set("unknownPlatform", "true");
  } else {
    sp.set("platform", params.group.platform);
  }
  if (params.group.isUnknownFormat) {
    sp.set("unknownFormat", "true");
  } else {
    sp.set("format", params.group.format);
  }
  if (params.status) sp.set("status", params.status);
  if (params.cursor) sp.set("cursor", params.cursor);
  if (params.take) sp.set("take", String(params.take));
  return `?${sp.toString()}`;
}

export function validateContentOutcomeItemsResponse(
  raw: unknown,
  expected: {
    organizationId: string;
    group: SelectedOutcomeGroup;
    status: string | null;
  },
):
  | { ok: true; data: ContentOutcomeItemsResponse }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid items response." };
  }
  if (findForbiddenContentOutcomeFields(raw).length > 0) {
    return { ok: false, error: "Items response contained disallowed fields." };
  }
  const obj = raw as Record<string, unknown>;
  if (
    obj.organizationId !== expected.organizationId ||
    obj.readOnly !== true ||
    obj.externalAnalyticsAvailable !== false ||
    typeof obj.totalCount !== "number" ||
    !Array.isArray(obj.items)
  ) {
    return { ok: false, error: "Items response scope mismatch." };
  }
  const fc = obj.filterContext as Record<string, unknown> | undefined;
  if (
    !fc ||
    fc.period !== expected.group.period ||
    (fc.startDate ?? null) !== (expected.group.displayStartDate ?? null) ||
    (fc.endDate ?? null) !== (expected.group.displayEndDate ?? null) ||
    Boolean(fc.unknownPlatform) !== expected.group.isUnknownPlatform ||
    Boolean(fc.unknownFormat) !== expected.group.isUnknownFormat ||
    (fc.campaignId ?? null) !== (expected.group.campaignId || null) ||
    (fc.status ?? null) !== (expected.status || null)
  ) {
    return { ok: false, error: "Items filter context mismatch." };
  }
  if (
    !expected.group.isUnknownPlatform &&
    fc.platform !== expected.group.platform
  ) {
    return { ok: false, error: "Items platform mismatch." };
  }
  if (!expected.group.isUnknownFormat && fc.format !== expected.group.format) {
    return { ok: false, error: "Items format mismatch." };
  }
  return { ok: true, data: raw as ContentOutcomeItemsResponse };
}

export function validateContentItemOutcomesDetailResponse(
  raw: unknown,
  expected: { organizationId: string; contentId: string },
):
  | { ok: true; data: ContentItemOutcomesDetailResponse }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid item outcomes response." };
  }
  if (findForbiddenContentOutcomeFields(raw).length > 0) {
    return { ok: false, error: "Detail response contained disallowed fields." };
  }
  const obj = raw as Record<string, unknown>;
  const item = obj.item as Record<string, unknown> | undefined;
  if (
    obj.organizationId !== expected.organizationId ||
    obj.readOnly !== true ||
    obj.externalAnalyticsAvailable !== false ||
    !item ||
    item.id !== expected.contentId ||
    !Array.isArray(obj.intents) ||
    !obj.publicationSummary ||
    !obj.renderSummary
  ) {
    return { ok: false, error: "Detail response scope mismatch." };
  }
  return { ok: true, data: raw as ContentItemOutcomesDetailResponse };
}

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
