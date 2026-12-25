import { z } from "zod";
import {
  CONTENT_WORKFLOW_STATUSES,
  ANALYTICS_CONTENT_MAX_DETAIL_INTENTS,
} from "../../../packages/core/analytics-content";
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

const count = z.number().int().nonnegative().safe();
const iso = z.string().datetime();
const itemFields = z
  .object({
    id: z.string().uuid(),
    title: z.string(),
    platform: z.string(),
    format: z.string(),
    status: z.enum(CONTENT_WORKFLOW_STATUSES),
    revision: count,
    campaignId: z.string().uuid().nullable(),
    campaignName: z.string().nullable(),
    plannedAt: iso.nullable(),
    approvedAt: iso.nullable(),
    createdAt: iso,
    updatedAt: iso,
  })
  .strict();

function belongsToGroup(
  item: z.infer<typeof itemFields>,
  group: SelectedOutcomeGroup,
) {
  const created = Date.parse(item.createdAt);
  return (
    item.platform.trim() === (group.isUnknownPlatform ? "" : group.platform) &&
    item.format.trim() === (group.isUnknownFormat ? "" : group.format) &&
    (!group.campaignId || item.campaignId === group.campaignId) &&
    (!group.displayStartDate ||
      created >= Date.parse(group.displayStartDate)) &&
    (!group.displayEndDate || created <= Date.parse(group.displayEndDate))
  );
}

const pageRow = itemFields
  .extend({
    intentCount: count,
    confirmedAttemptCount: count,
    failedAttemptCount: count,
    uncertainAttemptCount: count,
    noAttemptIntentCount: count,
    renderSucceededCount: count,
  })
  .refine(
    (r) =>
      r.intentCount ===
      r.confirmedAttemptCount +
        r.failedAttemptCount +
        r.uncertainAttemptCount +
        r.noAttemptIntentCount,
  );

const bucket = z
  .object({
    total: count,
    confirmed: count,
    failed: count,
    uncertain: count,
    absent: count,
  })
  .strict()
  .refine((b) => b.total === b.confirmed + b.failed + b.uncertain + b.absent);
const attemptCategory = {
  CONFIRMED: "confirmed",
  REJECTED: "failed",
  BLOCKED: "failed",
  UNKNOWN: "uncertain",
  SUBMITTING: "uncertain",
  RESERVED: "uncertain",
} as const;
const intent = z
  .object({
    id: z.string().uuid(),
    contentRevision: count,
    revisionScope: z.enum(["CURRENT", "EARLIER"]),
    platform: z.string(),
    intentStatus: z.enum(["PREPARED", "INVALIDATED", "CANCELED"]),
    scheduleStatus: z
      .enum([
        "SCHEDULED",
        "CLAIMED",
        "CANCELED",
        "NEEDS_REVIEW",
        "CONFIRMED",
        "REJECTED",
      ])
      .nullable(),
    scheduleDueAt: iso.nullable(),
    attemptStatus: z
      .enum([
        "CONFIRMED",
        "REJECTED",
        "BLOCKED",
        "UNKNOWN",
        "SUBMITTING",
        "RESERVED",
      ])
      .nullable(),
    evidenceCategory: z.enum(["CONFIRMED", "FAILED", "UNCERTAIN", "ABSENT"]),
    attemptOutcomeCode: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
      .nullable(),
    attemptCompletedAt: iso.nullable(),
    createdAt: iso,
  })
  .strict();
const detailSchema = z
  .object({
    item: itemFields,
    publicationSummary: z
      .object({
        currentRevision: bucket,
        earlierRevisions: bucket,
        allRevisions: bucket,
        totalIntentCount: count,
        returnedIntentCount: count,
        intentsTruncated: z.boolean(),
      })
      .strict(),
    renderSummary: z
      .object({
        total: count,
        succeeded: count,
        failed: count,
        approved: count,
        currentRevisionSucceeded: count,
        note: z.string(),
      })
      .strict(),
    intents: z.array(intent).max(ANALYTICS_CONTENT_MAX_DETAIL_INTENTS),
    dataQuality: z
      .object({
        inconsistentAttemptLinksExcluded: count,
        inconsistentScheduleLinksExcluded: count,
        anomalousRevisionCount: count,
      })
      .strict(),
    snapshotReadAt: iso,
    snapshotLimitation: z.string(),
    organizationId: z.string(),
    readOnly: z.literal(true),
    externalAnalyticsAvailable: z.literal(false),
  })
  .strict();

function reconciles({
  item,
  intents,
  publicationSummary: p,
  renderSummary: r,
}: z.infer<typeof detailSchema>) {
  if (
    p.totalIntentCount !== p.allRevisions.total ||
    p.returnedIntentCount !== intents.length ||
    intents.length !==
      Math.min(p.totalIntentCount, ANALYTICS_CONTENT_MAX_DETAIL_INTENTS) ||
    p.intentsTruncated !== p.totalIntentCount > intents.length ||
    r.failed + r.succeeded > r.total ||
    r.approved > r.total ||
    r.currentRevisionSucceeded > r.succeeded
  )
    return false;
  for (const key of ["confirmed", "failed", "absent", "uncertain"] as const) {
    if (
      p.currentRevision[key] + p.earlierRevisions[key] !==
      p.allRevisions[key]
    )
      return false;
  }
  // Each returned intent consumes one count. Truncated reports can have counts left over.
  const remaining = {
    CURRENT: { ...p.currentRevision },
    EARLIER: { ...p.earlierRevisions },
  };
  const ids = new Set<string>();
  for (const row of intents) {
    if (
      ids.has(row.id) ||
      row.contentRevision > item.revision ||
      row.revisionScope !==
        (row.contentRevision === item.revision ? "CURRENT" : "EARLIER")
    )
      return false;
    ids.add(row.id);
    const category = row.attemptStatus
      ? attemptCategory[row.attemptStatus]
      : "absent";
    if (
      row.evidenceCategory !== category.toUpperCase() ||
      --remaining[row.revisionScope][category] < 0
    )
      return false;
  }
  return true;
}

export function validateContentOutcomeItemsResponse(
  raw: unknown,
  expected: {
    organizationId: string;
    group: SelectedOutcomeGroup;
    status: string | null;
    take: number;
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
    !count.safeParse(obj.totalCount).success ||
    obj.take !== expected.take ||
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
    fc.unknownPlatform !== expected.group.isUnknownPlatform ||
    fc.unknownFormat !== expected.group.isUnknownFormat ||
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
  const rows = z.array(pageRow).max(expected.take).safeParse(obj.items);
  if (
    !rows.success ||
    rows.data.length > Number(obj.totalCount) ||
    new Set(rows.data.map((r) => r.id)).size !== rows.data.length ||
    rows.data.some(
      (r) =>
        !belongsToGroup(r, expected.group) ||
        (expected.status && r.status !== expected.status),
    ) ||
    (obj.nextCursor !== null &&
      (typeof obj.nextCursor !== "string" ||
        !obj.nextCursor ||
        rows.data.length !== expected.take)) ||
    !iso.safeParse(obj.snapshotReadAt).success ||
    typeof obj.snapshotLimitation !== "string"
  ) {
    return { ok: false, error: "Items did not match the requested group." };
  }
  return { ok: true, data: raw as ContentOutcomeItemsResponse };
}

export function validateContentItemOutcomesDetailResponse(
  raw: unknown,
  expected: {
    organizationId: string;
    contentId: string;
    group: SelectedOutcomeGroup;
  },
):
  | { ok: true; data: ContentItemOutcomesDetailResponse }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid item outcomes response." };
  }
  if (findForbiddenContentOutcomeFields(raw).length > 0) {
    return { ok: false, error: "Detail response contained disallowed fields." };
  }
  const parsed = detailSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.organizationId !== expected.organizationId ||
    parsed.data.item.id !== expected.contentId ||
    !belongsToGroup(parsed.data.item, expected.group) ||
    !reconciles(parsed.data)
  ) {
    return { ok: false, error: "Detail response scope or counts mismatch." };
  }
  return { ok: true, data: parsed.data };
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
