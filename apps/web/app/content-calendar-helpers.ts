import {
  CONTENT_CALENDAR_APPROVAL_FILTERS,
  CONTENT_CALENDAR_FORMATS,
  CONTENT_CALENDAR_PLATFORMS,
  CONTENT_CALENDAR_READINESS_FILTERS,
  CONTENT_CALENDAR_STATUSES,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_WINDOW_DAYS,
  summarizeCalendarPublicationState,
  type ContentCalendarApprovalFilter,
  type ContentCalendarBlockingReason,
  type ContentCalendarClaimStatus,
  type ContentCalendarFormat,
  type ContentCalendarPlatform,
  type ContentCalendarPublicationEvidenceSummary,
  type ContentCalendarReadinessFilter,
  type ContentCalendarScheduleEvidence,
  type ContentCalendarStatus,
} from "../../../packages/core/content-calendar";

export {
  CONTENT_CALENDAR_APPROVAL_FILTERS,
  CONTENT_CALENDAR_FORMATS,
  CONTENT_CALENDAR_PLATFORMS,
  CONTENT_CALENDAR_READINESS_FILTERS,
  CONTENT_CALENDAR_STATUSES,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_WINDOW_DAYS,
  summarizeCalendarPublicationState,
  type ContentCalendarApprovalFilter,
  type ContentCalendarBlockingReason,
  type ContentCalendarClaimStatus,
  type ContentCalendarFormat,
  type ContentCalendarPlatform,
  type ContentCalendarPublicationEvidenceSummary,
  type ContentCalendarReadinessFilter,
  type ContentCalendarScheduleEvidence,
  type ContentCalendarStatus,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ContentCalendarItem {
  id: string;
  title: string;
  platform: ContentCalendarPlatform;
  format: string;
  status: ContentCalendarStatus;
  revision: number;
  campaignId: string | null;
  campaignName: string | null;
  plannedAt: string | null;
  scheduledFor: string | null;
  scheduleStatus: string | null;
  currentAttemptStatus?: string | null;
  currentAttemptCompletedAt?: string | null;
  publicationEvidence?: ContentCalendarPublicationEvidenceSummary;
  currentScheduleCount?: number;
  currentSchedules?: ContentCalendarScheduleEvidence[];
  hasHistoricalSchedules?: boolean;
  historicalSchedules?: ContentCalendarScheduleEvidence[];
  approvedAt: string | null;
  structuralChecksPassed: boolean;
  detectedClaimCount: number;
  hasApprovedRenderForRevision: boolean;
  hasPreparedIntent: boolean;
  claimReviewStatus: ContentCalendarClaimStatus;
  approvalReady: boolean;
  publishReady: boolean;
  blockingReasons: ContentCalendarBlockingReason[];
  createdAt: string;
  updatedAt: string;
}

export interface ContentCalendarSummary {
  totalInWindow: number;
  scheduledInWindowCount: number;
  approvalReadyInWindowCount?: number;
  publishReadyInWindowCount?: number;
  byStatus: Record<ContentCalendarStatus, number>;
}

export interface ContentCalendarResponse {
  resultVersion?: string;
  readOnly: boolean;
  window: {
    startDate: string;
    endDate: string;
  };
  summary: ContentCalendarSummary;
  take: number;
  nextCursor: string | null;
  items: ContentCalendarItem[];
}

export type ContentCalendarViewMode =
  "month" | "week" | "day" | "platform" | "campaign" | "format";

export interface ContentCalendarGroupSummary {
  total: number;
  scheduledCurrentCount: number;
  historicalOnlyCount: number;
  approvalReadyCount: number;
  publishReadyCount: number;
  blockedCount: number;
}

export interface ContentCalendarPlatformGroup {
  platform: string;
  items: ContentCalendarItem[];
  summary: ContentCalendarGroupSummary;
}

export interface ContentCalendarCampaignGroup {
  key: string;
  campaignId: string | null;
  campaignName: string;
  items: ContentCalendarItem[];
  summary: ContentCalendarGroupSummary;
}

export interface ContentCalendarFormatGroup {
  format: string;
  items: ContentCalendarItem[];
  summary: ContentCalendarGroupSummary;
}

export interface ContentCalendarFilters {
  status: ContentCalendarStatus | "";
  platform: ContentCalendarPlatform | "";
  format: ContentCalendarFormat | "";
  approval: ContentCalendarApprovalFilter | "";
  readiness: ContentCalendarReadinessFilter | "";
  campaignId: string;
}

export type CalendarDayEntryKind = "scheduled" | "planned" | "both";

export interface CalendarDayEntry {
  item: ContentCalendarItem;
  kind: CalendarDayEntryKind;
}

export function normalizeMonthAnchor(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function shiftMonth(month: Date, delta: number): Date {
  return new Date(month.getFullYear(), month.getMonth() + delta, 1);
}

export function getMonthGridCells(month: Date): Date[] {
  const anchor = normalizeMonthAnchor(month);
  const daysInMonth = new Date(
    anchor.getFullYear(),
    anchor.getMonth() + 1,
    0,
  ).getDate();
  const totalCells = Math.ceil((anchor.getDay() + daysInMonth) / 7) * 7;

  return Array.from({ length: totalCells }, (_, index) => {
    return new Date(
      anchor.getFullYear(),
      anchor.getMonth(),
      index - anchor.getDay() + 1,
    );
  });
}

export function validateCalendarWindow(
  startDate: string,
  endDate: string,
): string | null {
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return "Calendar window dates must be valid timestamps.";
  }
  if (startMs > endMs) {
    return "Calendar window start must be on or before end.";
  }
  if (endMs - startMs > MAX_CONTENT_CALENDAR_WINDOW_DAYS * MS_PER_DAY) {
    return `Calendar window cannot exceed ${MAX_CONTENT_CALENDAR_WINDOW_DAYS} days.`;
  }
  return null;
}

export function getMonthGridWindow(month: Date): {
  startDate: string;
  endDate: string;
  days: Date[];
} {
  const days = getMonthGridCells(month);
  const first = days[0];
  const last = days[days.length - 1];
  const start = new Date(
    first.getFullYear(),
    first.getMonth(),
    first.getDate(),
    0,
    0,
    0,
    0,
  );
  const end = new Date(
    last.getFullYear(),
    last.getMonth(),
    last.getDate(),
    23,
    59,
    59,
    999,
  );
  return {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    days,
  };
}

export function localDateKey(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function utcDateKey(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function parseUtcDateKey(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, monthIndex, day, 0, 0, 0, 0));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== monthIndex ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function shiftUtcDateKey(dateKey: string, deltaDays: number): string {
  const base = parseUtcDateKey(dateKey);
  if (!base) return "";
  const shifted = new Date(base.getTime() + deltaDays * MS_PER_DAY);
  return utcDateKey(shifted);
}

export function monthAnchorToUtcDateKey(month: Date): string {
  const anchor = normalizeMonthAnchor(month);
  return `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, "0")}-01`;
}

export function utcDateKeyToMonthAnchor(dateKey: string): Date | null {
  const parsed = parseUtcDateKey(dateKey);
  if (!parsed) return null;
  return new Date(parsed.getUTCFullYear(), parsed.getUTCMonth(), 1);
}

export function alignSelectedDateForMonth(
  month: Date,
  currentSelectedDate: string,
  todayKey = utcDateKey(new Date()),
): string {
  const anchor = normalizeMonthAnchor(month);
  const monthPrefix = `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, "0")}`;
  if (
    parseUtcDateKey(currentSelectedDate) &&
    currentSelectedDate.startsWith(`${monthPrefix}-`)
  ) {
    return currentSelectedDate;
  }
  if (parseUtcDateKey(todayKey) && todayKey.startsWith(`${monthPrefix}-`)) {
    return todayKey;
  }
  return `${monthPrefix}-01`;
}

export function getUtcWeekDateKeys(anchorDateKey: string): string[] {
  const anchor = parseUtcDateKey(anchorDateKey);
  if (!anchor) return [];
  const startOffset = -anchor.getUTCDay();
  return Array.from({ length: 7 }, (_, index) =>
    shiftUtcDateKey(anchorDateKey, startOffset + index),
  );
}

export function formatUtcDateHeading(
  dateKey: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  },
): string {
  const parsed = parseUtcDateKey(dateKey);
  if (!parsed) return dateKey;
  return parsed.toLocaleDateString(undefined, {
    ...options,
    timeZone: "UTC",
  });
}

export function getWeekGridWindow(anchorDateKey: string): {
  startDate: string;
  endDate: string;
  dateKeys: string[];
  heading: string;
} {
  const dateKeys = getUtcWeekDateKeys(anchorDateKey);
  const firstKey = dateKeys[0] || utcDateKey(new Date());
  const lastKey = dateKeys[dateKeys.length - 1] || firstKey;
  const start = new Date(`${firstKey}T00:00:00.000Z`);
  const end = new Date(`${lastKey}T23:59:59.999Z`);
  const startLabel = formatUtcDateHeading(firstKey, {
    month: "short",
    day: "numeric",
  });
  const endLabel = formatUtcDateHeading(lastKey, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    dateKeys,
    heading: `${startLabel} – ${endLabel} (UTC)`,
  };
}

export function getDayWindow(dateKey: string): {
  startDate: string;
  endDate: string;
  dateKey: string;
  heading: string;
} {
  const normalizedKey = parseUtcDateKey(dateKey)
    ? dateKey
    : utcDateKey(new Date());
  const start = new Date(`${normalizedKey}T00:00:00.000Z`);
  const end = new Date(`${normalizedKey}T23:59:59.999Z`);
  return {
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    dateKey: normalizedKey,
    heading: `${formatUtcDateHeading(normalizedKey)} (UTC)`,
  };
}

function getEntrySortTimestamp(entry: CalendarDayEntry): number {
  const primary = entry.item.scheduledFor ?? entry.item.plannedAt;
  if (!primary) return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(primary);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

export function sortCalendarDayEntries(
  entries: CalendarDayEntry[],
): CalendarDayEntry[] {
  return [...entries].sort((a, b) => {
    const diff = getEntrySortTimestamp(a) - getEntrySortTimestamp(b);
    if (diff !== 0) return diff;
    return a.item.title.localeCompare(b.item.title);
  });
}

export function getUtcDayCalendarEntries(
  items: ContentCalendarItem[],
  dateKey: string,
): CalendarDayEntry[] {
  if (!parseUtcDateKey(dateKey)) return [];
  const entries: CalendarDayEntry[] = [];
  for (const item of items) {
    const scheduledMatch = utcDateKey(item.scheduledFor) === dateKey;
    const plannedMatch = utcDateKey(item.plannedAt) === dateKey;
    if (scheduledMatch && plannedMatch) {
      entries.push({ item, kind: "both" });
    } else if (scheduledMatch) {
      entries.push({ item, kind: "scheduled" });
    } else if (plannedMatch) {
      entries.push({ item, kind: "planned" });
    }
  }
  return sortCalendarDayEntries(entries);
}

export function formatCalendarUtcTimestamp(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  const hour = String(parsed.getUTCHours()).padStart(2, "0");
  const minute = String(parsed.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day} ${hour}:${minute} UTC`;
}

export function formatCalendarUtcTime(value: string | null): string {
  if (!value) return "Unscheduled time";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Unscheduled time";
  return `${String(parsed.getUTCHours()).padStart(2, "0")}:${String(parsed.getUTCMinutes()).padStart(2, "0")} UTC`;
}

export function getDayCalendarEntries(
  items: ContentCalendarItem[],
  day: Date,
): CalendarDayEntry[] {
  const dayKey = localDateKey(day);
  if (!dayKey) return [];

  const entries: CalendarDayEntry[] = [];
  for (const item of items) {
    const scheduledMatch = localDateKey(item.scheduledFor) === dayKey;
    const plannedMatch = localDateKey(item.plannedAt) === dayKey;
    if (scheduledMatch && plannedMatch) {
      entries.push({ item, kind: "both" });
    } else if (scheduledMatch) {
      entries.push({ item, kind: "scheduled" });
    } else if (plannedMatch) {
      entries.push({ item, kind: "planned" });
    }
  }
  return entries;
}

export function buildContentCalendarQuery(params: {
  startDate: string;
  endDate: string;
  status?: ContentCalendarStatus | "";
  platform?: ContentCalendarPlatform | "";
  format?: ContentCalendarFormat | "";
  approval?: ContentCalendarApprovalFilter | "";
  readiness?: ContentCalendarReadinessFilter | "";
  campaignId?: string;
  cursor?: string | null;
  take?: number;
}): string {
  const query = new URLSearchParams();
  query.set("startDate", params.startDate);
  query.set("endDate", params.endDate);
  if (params.status) query.set("status", params.status);
  if (params.platform) query.set("platform", params.platform);
  if (params.format) query.set("format", params.format);
  if (params.approval) query.set("approval", params.approval);
  if (params.readiness) query.set("readiness", params.readiness);
  if (params.campaignId) query.set("campaignId", params.campaignId);
  if (params.cursor) query.set("cursor", params.cursor);
  query.set("take", String(params.take ?? DEFAULT_CONTENT_CALENDAR_TAKE));
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export function buildCalendarScopeKey(params: {
  base: string;
  role: string;
  startDate: string;
  endDate: string;
  status?: ContentCalendarStatus | "";
  platform?: ContentCalendarPlatform | "";
  format?: ContentCalendarFormat | "";
  approval?: ContentCalendarApprovalFilter | "";
  readiness?: ContentCalendarReadinessFilter | "";
  campaignId?: string;
}): string {
  return JSON.stringify([
    params.base,
    params.role,
    params.startDate,
    params.endDate,
    params.status ?? "",
    params.platform ?? "",
    params.format ?? "",
    params.approval ?? "",
    params.readiness ?? "",
    params.campaignId ?? "",
  ]);
}

// Unfiltered pages have no full scan version. Also detect observable gaps
// and overlaps so a moved cursor cannot silently truncate a list.
export function canAppendCalendarPage(
  existing: ContentCalendarResponse,
  next: ContentCalendarResponse,
): boolean {
  if (
    existing.resultVersion !== next.resultVersion ||
    existing.summary.totalInWindow !== next.summary.totalInWindow ||
    !next.items.length
  )
    return false;
  const ids = new Set(existing.items.map((item) => item.id));
  for (const item of next.items) {
    if (ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return next.nextCursor === null
    ? ids.size === next.summary.totalInWindow
    : ids.size < next.summary.totalInWindow &&
        next.nextCursor === next.items.at(-1)?.id;
}

export function mergeCalendarPages(
  existing: ContentCalendarResponse,
  nextPage: ContentCalendarResponse,
): ContentCalendarResponse {
  const seen = new Set(existing.items.map((item) => item.id));
  const mergedItems = [...existing.items];
  for (const item of nextPage.items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      mergedItems.push(item);
    }
  }
  return {
    resultVersion: nextPage.resultVersion,
    readOnly: nextPage.readOnly,
    window: nextPage.window,
    summary: nextPage.summary,
    take: nextPage.take,
    nextCursor: nextPage.nextCursor,
    items: mergedItems,
  };
}

export function formatApprovalFilterLabel(
  approval: ContentCalendarApprovalFilter,
): string {
  switch (approval) {
    case "APPROVED":
      return "Approved";
    case "AWAITING_APPROVAL":
      return "Awaiting approval (ready)";
    case "APPROVAL_READY":
      return "Approval ready";
    case "APPROVAL_BLOCKED":
      return "Approval blocked";
  }
}

export function formatReadinessFilterLabel(
  readiness: ContentCalendarReadinessFilter,
): string {
  switch (readiness) {
    case "PUBLISH_READY":
      return "Publish ready";
    case "APPROVAL_READY":
      return "Approval ready";
    case "BLOCKED":
      return "Blocked";
  }
}

export function formatCalendarStatusLabel(
  status: ContentCalendarStatus,
): string {
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "REVIEW":
      return "In review";
    case "APPROVED":
      return "Approved";
    case "ARCHIVED":
      return "Archived";
  }
}

export function formatClaimReviewStatusLabel(
  status: ContentCalendarClaimStatus,
): string {
  switch (status) {
    case "NO_CLAIMS":
      return "No regulated claims";
    case "COMPLETE":
      return "Claim review complete";
    case "REQUIRED_MISSING":
      return "Claim evidence missing";
    case "EXPIRED_OR_INVALID":
      return "Claim review expired or stale";
  }
}

export function formatScheduleStatusLabel(status: string | null): string {
  if (!status) return "No schedule";
  switch (status) {
    case "SCHEDULED":
      return "Scheduled";
    case "CLAIMED":
      return "Publishing claimed";
    case "CONFIRMED":
      return "Confirmed";
    case "NEEDS_REVIEW":
      return "Needs review";
    case "REJECTED":
      return "Rejected";
    case "CANCELED":
      return "Canceled";
    default:
      return status
        .split("_")
        .map((part) =>
          part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : "",
        )
        .join(" ");
  }
}

export function formatBlockingReasonLabel(
  reason: ContentCalendarBlockingReason,
): string {
  switch (reason) {
    case "ARCHIVED_CONTENT":
      return "Content is archived";
    case "STRUCTURAL_CHECKS_FAILED":
      return "Structural draft checks incomplete";
    case "CLAIM_REVIEW_REQUIRED":
      return "Claim review required before approval";
    case "CONTENT_NOT_APPROVED":
      return "Waiting for approval";
    case "NO_PREPARED_PUBLICATION_INTENT":
      return "No prepared publication intent";
    case "NO_ACTIVE_SCHEDULE":
      return "No active publication schedule";
  }
}

export function formatCalendarButtonAriaLabel(
  day: Date,
  entry: CalendarDayEntry,
): string {
  const dateLabel = day.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timingLabel =
    entry.kind === "both"
      ? "Planned and scheduled"
      : entry.kind === "scheduled"
        ? "Scheduled"
        : "Planned";
  const readinessLabel = entry.item.publishReady
    ? "Publish ready"
    : entry.item.approvalReady
      ? "Approval ready"
      : "Not ready";
  return `${dateLabel} — ${entry.item.platform}: ${entry.item.title} (${timingLabel}, ${formatCalendarStatusLabel(entry.item.status)}, ${readinessLabel})`;
}

export function formatCalendarTimestamp(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function summarizeReadinessCounts(items: ContentCalendarItem[]): {
  loadedCount: number;
  approvalReadyCount: number;
  publishReadyCount: number;
  blockedCount: number;
} {
  let approvalReadyCount = 0;
  let publishReadyCount = 0;
  let blockedCount = 0;
  for (const item of items) {
    if (item.approvalReady) approvalReadyCount++;
    if (item.publishReady) publishReadyCount++;
    if (item.blockingReasons.length > 0) blockedCount++;
  }
  return {
    loadedCount: items.length,
    approvalReadyCount,
    publishReadyCount,
    blockedCount,
  };
}

export function summarizeCalendarGroup(
  items: ContentCalendarItem[],
): ContentCalendarGroupSummary {
  let scheduledCurrentCount = 0;
  let historicalOnlyCount = 0;
  let approvalReadyCount = 0;
  let publishReadyCount = 0;
  let blockedCount = 0;

  for (const item of items) {
    if (item.scheduledFor) scheduledCurrentCount += 1;
    else if (
      item.hasHistoricalSchedules ||
      (item.historicalSchedules?.length ?? 0) > 0
    ) {
      historicalOnlyCount += 1;
    }
    if (item.approvalReady) approvalReadyCount += 1;
    if (item.publishReady) publishReadyCount += 1;
    if (item.blockingReasons.length > 0) blockedCount += 1;
  }

  return {
    total: items.length,
    scheduledCurrentCount,
    historicalOnlyCount,
    approvalReadyCount,
    publishReadyCount,
    blockedCount,
  };
}

function compareGroupItemsChronologically(
  a: ContentCalendarItem,
  b: ContentCalendarItem,
): number {
  const ta = a.scheduledFor ?? a.plannedAt;
  const tb = b.scheduledFor ?? b.plannedAt;
  const ma = ta ? Date.parse(ta) : Number.MAX_SAFE_INTEGER;
  const mb = tb ? Date.parse(tb) : Number.MAX_SAFE_INTEGER;
  if (ma !== mb) return ma - mb;
  return a.title.localeCompare(b.title);
}

export function groupCalendarItemsByPlatform(
  items: ContentCalendarItem[],
): ContentCalendarPlatformGroup[] {
  const buckets = new Map<string, ContentCalendarItem[]>();
  for (const item of items) {
    const key = item.platform || "Unassigned platform";
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }

  const orderIndex = new Map<string, number>(
    CONTENT_CALENDAR_PLATFORMS.map((platform, idx) => [platform, idx]),
  );

  return Array.from(buckets.entries())
    .sort(([a], [b]) => {
      const ia = orderIndex.get(a);
      const ib = orderIndex.get(b);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return a.localeCompare(b);
    })
    .map(([platform, groupItems]) => {
      const sorted = [...groupItems].sort(compareGroupItemsChronologically);
      return {
        platform,
        items: sorted,
        summary: summarizeCalendarGroup(sorted),
      };
    });
}

export function groupCalendarItemsByCampaign(
  items: ContentCalendarItem[],
  campaigns: Array<{ id: string; name: string }> = [],
): ContentCalendarCampaignGroup[] {
  const campaignNameMap = new Map(campaigns.map((c) => [c.id, c.name]));
  const buckets = new Map<
    string,
    {
      campaignId: string | null;
      campaignName: string;
      items: ContentCalendarItem[];
    }
  >();

  for (const item of items) {
    const key = item.campaignId ?? "__unassigned__";
    const label = item.campaignId
      ? (item.campaignName ??
        campaignNameMap.get(item.campaignId) ??
        "Unnamed campaign")
      : "Unassigned (no campaign)";
    const bucket = buckets.get(key) ?? {
      campaignId: item.campaignId,
      campaignName: label,
      items: [],
    };
    bucket.items.push(item);
    buckets.set(key, bucket);
  }

  return Array.from(buckets.entries())
    .sort(([, a], [, b]) => {
      if (a.campaignId === null && b.campaignId !== null) return 1;
      if (b.campaignId === null && a.campaignId !== null) return -1;
      return a.campaignName.localeCompare(b.campaignName);
    })
    .map(([key, bucket]) => {
      const sorted = [...bucket.items].sort(compareGroupItemsChronologically);
      return {
        key,
        campaignId: bucket.campaignId,
        campaignName: bucket.campaignName,
        items: sorted,
        summary: summarizeCalendarGroup(sorted),
      };
    });
}

export function groupCalendarItemsByFormat(
  items: ContentCalendarItem[],
): ContentCalendarFormatGroup[] {
  const buckets = new Map<string, ContentCalendarItem[]>();
  for (const item of items) {
    const key = item.format || "Unassigned format";
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }

  const orderIndex = new Map<string, number>(
    CONTENT_CALENDAR_FORMATS.map((format, idx) => [format, idx]),
  );

  return Array.from(buckets.entries())
    .sort(([a], [b]) => {
      const ia = orderIndex.get(a);
      const ib = orderIndex.get(b);
      if (ia !== undefined && ib !== undefined) return ia - ib;
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return a.localeCompare(b);
    })
    .map(([format, groupItems]) => {
      const sorted = [...groupItems].sort(compareGroupItemsChronologically);
      return {
        format,
        items: sorted,
        summary: summarizeCalendarGroup(sorted),
      };
    });
}

const PLAN_WRITER_ROLES = new Set(["OWNER", "ADMIN", "EDITOR", "CREATOR"]);
const PLAN_APPROVER_ROLES = new Set(["OWNER", "ADMIN", "EDITOR"]);

export function canRolePlanCalendarContent(role: string): boolean {
  return PLAN_WRITER_ROLES.has(role);
}

export function canRoleApproveCalendarContent(role: string): boolean {
  return PLAN_APPROVER_ROLES.has(role);
}

export function hasActiveCurrentSchedule(item: ContentCalendarItem): boolean {
  const activeStatuses = new Set(["SCHEDULED", "CLAIMED"]);
  if (item.scheduleStatus && activeStatuses.has(item.scheduleStatus)) {
    return true;
  }
  return (item.currentSchedules ?? []).some((sched) =>
    activeStatuses.has(sched.scheduleStatus),
  );
}

export function toUtcDateTimeInputValue(
  iso: string | null | undefined,
): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const year = parsed.getUTCFullYear();
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0");
  const day = String(parsed.getUTCDate()).padStart(2, "0");
  const hours = String(parsed.getUTCHours()).padStart(2, "0");
  const minutes = String(parsed.getUTCMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

export function parseUtcDateTimeInputValue(
  value: string,
): string | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(trimmed);
  if (!match) return undefined;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const date = new Date(Date.UTC(year, monthIndex, day, hours, minutes, 0, 0));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hours ||
    date.getUTCMinutes() !== minutes
  ) {
    return undefined;
  }
  return date.toISOString();
}

export function formatAttemptStatusLabel(
  status: string | null | undefined,
): string {
  if (!status) return "Not recorded";
  switch (status) {
    case "RESERVED":
      return "Attempt reserved";
    case "SUBMITTING":
      return "Dispatch submitting";
    case "UNKNOWN":
      return "Outcome unknown";
    case "CONFIRMED":
      return "Confirmed";
    case "REJECTED":
      return "Rejected";
    case "BLOCKED":
      return "Blocked by guard";
    default:
      return status;
  }
}

// Compare persisted fields, never the time rounded for the minute control.
export type PlanSnapshot = Pick<
  ContentCalendarItem,
  "id" | "revision" | "status" | "plannedAt" | "campaignId"
>;
export type PlanValues = Pick<PlanSnapshot, "plannedAt" | "campaignId">;
function samePlan(a: PlanValues, b: PlanValues) {
  return a.plannedAt === b.plannedAt && a.campaignId === b.campaignId;
}
function matchesPlan(row: unknown, before: PlanSnapshot, desired: PlanValues) {
  if (!row || typeof row !== "object") return false;
  const value = row as Partial<PlanSnapshot>;
  const changed = !samePlan(before, desired);
  return (
    value.id === before.id &&
    value.revision === before.revision + Number(changed) &&
    value.status === (changed ? "DRAFT" : before.status) &&
    value.plannedAt === desired.plannedAt &&
    value.campaignId === desired.campaignId
  );
}
export function confirmedPlanResponse(
  row: unknown,
  before: PlanSnapshot,
  desired: PlanValues,
) {
  const result = row as {
    changed?: boolean;
    approvalInvalidated?: boolean;
  } | null;
  const changed = !samePlan(before, desired);
  return (
    matchesPlan(row, before, desired) &&
    result?.changed === changed &&
    result.approvalInvalidated === (changed && before.status !== "DRAFT")
  );
}

export function reconcileCalendarPlan(
  base: string,
  before: PlanSnapshot,
  desired: PlanValues,
  row: unknown,
) {
  if (!row || typeof row !== "object") return "unknown";
  const value = row as Partial<PlanSnapshot> & { organizationId?: string };
  if (
    !value.organizationId ||
    base !== "/workspaces/" + value.organizationId ||
    value.id !== before.id ||
    !Number.isSafeInteger(value.revision) ||
    !CONTENT_CALENDAR_STATUSES.includes(
      value.status as ContentCalendarStatus,
    ) ||
    !(value.plannedAt === null || typeof value.plannedAt === "string") ||
    !(value.campaignId === null || typeof value.campaignId === "string")
  )
    return "unknown";
  if (matchesPlan(row, before, desired)) return "matched";
  if (matchesPlan(row, before, before)) return "retry";
  return "conflict";
}

export type WorkflowTarget = "REVIEW" | "APPROVED" | "DRAFT";

export function reconcileCalendarWorkflow(
  base: string,
  before: PlanSnapshot,
  target: WorkflowTarget,
  row: unknown,
) {
  // A transition changes status without changing revision or plan. An unchanged
  // snapshot cannot rule out a pending transaction and never permits replay.
  const expected = { ...before, status: target };
  const state = reconcileCalendarPlan(base, expected, expected, row);
  return state === "retry" ? "conflict" : state;
}
