import {
  buildAnalyticsQueryString,
  toIsoWindowBoundary,
} from "./analytics-helpers";
import {
  CONTENT_OUTCOMES_CSV_HEADERS,
  findForbiddenContentOutcomeFields,
  validateContentOutcomesResponse,
  type ContentItemOutcomesDetailResponse,
  type ContentOutcomeGroup,
  type ContentOutcomeGroupItem,
  type ContentOutcomeItemsResponse,
  type ContentOutcomePresence,
  type ContentOutcomesResponse,
} from "../../../packages/core/analytics-content";

export async function computeExportScopeHash(params: {
  organizationId: string;
  startDate: string | null;
  endDate: string | null;
  campaignId: string | null;
  comparePrevious: boolean;
}): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  const canonical = JSON.stringify({
    organizationId: params.organizationId,
    startDate: params.startDate,
    endDate: params.endDate,
    campaignId: params.campaignId,
    comparePrevious: params.comparePrevious,
  });
  return (
    await contentExportDigest(new TextEncoder().encode(canonical).buffer)
  ).slice(0, 24);
}

export async function contentExportDigest(bytes: ArrayBuffer) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function validateExportedContentCsv(
  text: string,
  organizationId: string,
): { ok: true } | { ok: false; error: string } {
  const stripped = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (
    !stripped ||
    stripped.trimStart().startsWith("<") ||
    stripped.trimStart().startsWith("{")
  ) {
    return { ok: false, error: "Export response was not a valid CSV report." };
  }
  const firstLine = stripped.split(/\r?\n/, 1)[0];
  if (firstLine !== CONTENT_OUTCOMES_CSV_HEADERS.join(",")) {
    return {
      ok: false,
      error: "Export CSV header did not match expected schema.",
    };
  }
  if (
    !stripped.includes("COMPLETE_ALL_GROUPS") ||
    !stripped.includes("metadata,")
  ) {
    return {
      ok: false,
      error: "Export CSV completeness metadata was missing.",
    };
  }
  if (organizationId && stripped.includes(organizationId)) {
    return {
      ok: false,
      error: "Export CSV unexpectedly exposed workspace ID.",
    };
  }
  return { ok: true };
}

export function validateExportedContentJson(
  text: string,
  organizationId: string,
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "Export response was not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Invalid JSON export structure." };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.schemaVersion !== 1 ||
    obj.report !== "content_outcomes_by_platform_and_format" ||
    obj.readOnly !== true ||
    obj.externalAnalyticsAvailable !== false ||
    obj.completeness !== "COMPLETE_ALL_GROUPS" ||
    !Array.isArray(obj.groups)
  ) {
    return { ok: false, error: "Export JSON did not match expected contract." };
  }
  if (findForbiddenContentOutcomeFields(obj).length > 0) {
    return { ok: false, error: "Export JSON contained disallowed fields." };
  }
  if (organizationId && text.includes(organizationId)) {
    return {
      ok: false,
      error: "Export JSON unexpectedly exposed workspace ID.",
    };
  }
  return { ok: true, data: obj };
}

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
