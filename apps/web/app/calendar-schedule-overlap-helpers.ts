import type {
  ContentCalendarFilters,
  ContentCalendarItem,
  ContentCalendarResponse,
} from "./content-calendar-helpers";

/**
 * Active schedule statuses eligible for same-time overlap hints.
 * Matches apps/api/src/content-calendar.ts ACTIVE_SCHEDULE_STATUSES.
 * CONFIRMED (completed), CANCELED, REJECTED, NEEDS_REVIEW, and historical
 * revisions are intentionally excluded.
 */
export const ACTIVE_OVERLAP_SCHEDULE_STATUSES = new Set([
  "SCHEDULED",
  "CLAIMED",
]);

const DISALLOWED_ATTEMPT_STATUSES = new Set([
  "CONFIRMED",
  "REJECTED",
  "BLOCKED",
  "UNKNOWN",
]);

const ISO_WITH_OFFSET_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

export type ParsedExactInstant = {
  instantMs: number;
  canonicalKey: string;
};

export type OverlapCoverageStatus = "complete" | "partial" | "unknown";

export type OverlapPostEntry = {
  id: string;
  title: string;
  platform: string;
  format: string;
  status: ContentCalendarItem["status"];
  revision: number;
  campaignName: string | null;
  scheduleStatus: string;
  attemptStatus: string | null;
};

export type OverlapGroup = {
  key: string;
  platform: string;
  instantMs: number;
  canonicalKey: string;
  posts: OverlapPostEntry[];
};

export type CalendarOverlapReport = {
  coverageStatus: OverlapCoverageStatus;
  isComplete: boolean;
  windowValid: boolean;
  loadedItemCount: number;
  totalInWindow: number;
  eligiblePostCount: number;
  truncatedScheduleItemCount: number;
  malformedItemCount: number;
  malformedEvidenceCount: number;
  availablePlatforms: string[];
  groups: OverlapGroup[];
  distinctAffectedPostCount: number;
};

export function parseExactIsoInstantMs(
  value: unknown,
): ParsedExactInstant | null {
  if (typeof value !== "string") return null;
  const match = ISO_WITH_OFFSET_RE.exec(value.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracRaw = match[7] ?? "";
  const isUtc = match[8] === "Z";
  const sign = match[9] === "-" ? -1 : 1;
  const offHour = match[10] ? Number(match[10]) : 0;
  const offMinute = match[11] ? Number(match[11]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour >= 24 ||
    minute >= 60 ||
    second >= 60 ||
    offHour >= 24 ||
    offMinute >= 60
  ) {
    return null;
  }

  // Verify calendar date actually exists (rejects 2026-02-30, 2025-02-29, etc.).
  const localAsUtc = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, 0),
  );
  if (
    localAsUtc.getUTCFullYear() !== year ||
    localAsUtc.getUTCMonth() !== month - 1 ||
    localAsUtc.getUTCDate() !== day
  ) {
    return null;
  }

  const msPart = Number(fracRaw.padEnd(3, "0").slice(0, 3));
  const subMsTrimmed = fracRaw.slice(3).replace(/0+$/, "");
  const offsetMs = isUtc ? 0 : sign * (offHour * 60 + offMinute) * 60_000;
  const instantMs = localAsUtc.getTime() + msPart - offsetMs;
  if (!Number.isFinite(instantMs)) return null;

  const canonicalKey = subMsTrimmed
    ? `${instantMs}.${subMsTrimmed}`
    : `${instantMs}`;
  return { instantMs, canonicalKey };
}

export function formatOverlapUtcInstant(
  instantMs: number,
  canonicalKey?: string,
): string {
  const date = new Date(instantMs);
  if (!Number.isFinite(date.getTime())) return "Unavailable";
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hour = String(date.getUTCHours()).padStart(2, "0");
  const minute = String(date.getUTCMinutes()).padStart(2, "0");
  const second = String(date.getUTCSeconds()).padStart(2, "0");
  const ms = date.getUTCMilliseconds();
  const subMs = canonicalKey?.includes(".")
    ? (canonicalKey.split(".")[1] ?? "")
    : "";
  const frac =
    subMs.length > 0
      ? `.${String(ms).padStart(3, "0")}${subMs}`
      : ms > 0
        ? `.${String(ms).padStart(3, "0")}`
        : "";
  return `${year}-${month}-${day} ${hour}:${minute}:${second}${frac} UTC`;
}

export function formatOverlapLocalInstant(
  instantMs: number,
  timeZone: string,
): string {
  const date = new Date(instantMs);
  if (!Number.isFinite(date.getTime())) return "Unavailable";
  try {
    const formatted = new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone,
    }).format(date);
    return `${formatted} (${timeZone})`;
  } catch {
    return `${formatOverlapUtcInstant(instantMs)}`;
  }
}

function emptyReport(
  coverageStatus: OverlapCoverageStatus,
  windowValid: boolean,
  loadedItemCount = 0,
  totalInWindow = 0,
): CalendarOverlapReport {
  return {
    coverageStatus,
    isComplete: false,
    windowValid,
    loadedItemCount,
    totalInWindow,
    eligiblePostCount: 0,
    truncatedScheduleItemCount: 0,
    malformedItemCount: 0,
    malformedEvidenceCount: 0,
    availablePlatforms: [],
    groups: [],
    distinctAffectedPostCount: 0,
  };
}

function matchesAppliedFilters(
  item: ContentCalendarItem,
  appliedFilters?: Partial<ContentCalendarFilters>,
): boolean {
  if (!appliedFilters) return true;
  if (appliedFilters.status && item.status !== appliedFilters.status) {
    return false;
  }
  if (appliedFilters.platform && item.platform !== appliedFilters.platform) {
    return false;
  }
  if (appliedFilters.format && item.format !== appliedFilters.format) {
    return false;
  }
  if (
    appliedFilters.campaignId &&
    item.campaignId !== appliedFilters.campaignId
  ) {
    return false;
  }
  return true;
}

/**
 * Single O(N) pass grouping distinct active current-revision scheduled posts
 * by (platform, exact normalized UTC instant). Never infers account sharing,
 * never pairs posts quadratically, and distinguishes complete zero from
 * partial or unknown coverage honestly.
 */
export function analyzeCalendarScheduleOverlaps(
  data: ContentCalendarResponse | null | undefined,
  options?: {
    needsRefresh?: boolean;
    appliedFilters?: Partial<ContentCalendarFilters>;
  },
): CalendarOverlapReport {
  if (!data || !Array.isArray(data.items) || !data.window || !data.summary) {
    return emptyReport("unknown", false);
  }

  const windowStart = parseExactIsoInstantMs(data.window.startDate);
  const windowEnd = parseExactIsoInstantMs(data.window.endDate);
  if (
    !windowStart ||
    !windowEnd ||
    windowStart.instantMs > windowEnd.instantMs
  ) {
    return emptyReport(
      "unknown",
      false,
      data.items.length,
      Number.isFinite(data.summary.totalInWindow)
        ? data.summary.totalInWindow
        : 0,
    );
  }

  const totalInWindow = Number.isFinite(data.summary.totalInWindow)
    ? Math.max(0, Math.trunc(data.summary.totalInWindow))
    : 0;

  if (options?.needsRefresh) {
    return emptyReport("unknown", true, data.items.length, totalInWindow);
  }

  const seenItems = new Map<string, { revision: number; platform: string }>();
  const eligiblePosts = new Set<string>();
  const buckets = new Map<
    string,
    {
      platform: string;
      instantMs: number;
      canonicalKey: string;
      posts: Map<string, OverlapPostEntry>;
    }
  >();

  let truncatedScheduleItemCount = 0;
  let malformedItemCount = 0;
  let malformedEvidenceCount = 0;
  let hasIncompleteEvidence = false;

  for (const item of data.items) {
    if (
      !item ||
      typeof item.id !== "string" ||
      item.id.trim().length === 0 ||
      typeof item.platform !== "string" ||
      item.platform.trim().length === 0 ||
      typeof item.title !== "string" ||
      !Number.isInteger(item.revision) ||
      item.revision <= 0
    ) {
      malformedItemCount += 1;
      hasIncompleteEvidence = true;
      continue;
    }

    const prior = seenItems.get(item.id);
    if (prior) {
      if (
        prior.revision !== item.revision ||
        prior.platform !== item.platform
      ) {
        malformedItemCount += 1;
        hasIncompleteEvidence = true;
      }
      continue;
    }
    seenItems.set(item.id, {
      revision: item.revision,
      platform: item.platform,
    });

    if (!matchesAppliedFilters(item, options?.appliedFilters)) {
      continue;
    }

    if (!Array.isArray(item.currentSchedules)) {
      malformedItemCount += 1;
      hasIncompleteEvidence = true;
      continue;
    }

    if (
      typeof item.currentScheduleCount === "number" &&
      Number.isFinite(item.currentScheduleCount) &&
      item.currentScheduleCount > item.currentSchedules.length
    ) {
      truncatedScheduleItemCount += 1;
      hasIncompleteEvidence = true;
    }

    // Archived items cannot actively publish.
    if (item.status === "ARCHIVED") {
      continue;
    }

    for (const sched of item.currentSchedules) {
      if (!sched || typeof sched !== "object") {
        malformedEvidenceCount += 1;
        hasIncompleteEvidence = true;
        continue;
      }

      if (
        typeof sched.evidenceScope !== "string" ||
        typeof sched.scheduleStatus !== "string" ||
        !Number.isInteger(sched.contentRevision)
      ) {
        malformedEvidenceCount += 1;
        hasIncompleteEvidence = true;
        continue;
      }

      const parsedDue = parseExactIsoInstantMs(sched.dueAt);
      if (!parsedDue) {
        malformedEvidenceCount += 1;
        hasIncompleteEvidence = true;
        continue;
      }

      // Strictly exclude historical revisions, stale revisions, out-of-window rows,
      // completed/canceled/failed/needs-review schedules, and completed attempts.
      if (sched.evidenceScope !== "CURRENT_REVISION") continue;
      if (sched.contentRevision !== item.revision) continue;
      if (sched.matchesWindow !== true) continue;
      if (
        parsedDue.instantMs < windowStart.instantMs ||
        parsedDue.instantMs > windowEnd.instantMs
      ) {
        continue;
      }
      if (!ACTIVE_OVERLAP_SCHEDULE_STATUSES.has(sched.scheduleStatus)) continue;
      if (
        sched.attemptStatus !== null &&
        sched.attemptStatus !== undefined &&
        DISALLOWED_ATTEMPT_STATUSES.has(sched.attemptStatus)
      ) {
        continue;
      }
      if (
        sched.attemptCompletedAt !== null &&
        sched.attemptCompletedAt !== undefined
      ) {
        continue;
      }

      eligiblePosts.add(item.id);
      const bucketKey = `${item.platform}\0${parsedDue.canonicalKey}`;
      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          platform: item.platform,
          instantMs: parsedDue.instantMs,
          canonicalKey: parsedDue.canonicalKey,
          posts: new Map(),
        };
        buckets.set(bucketKey, bucket);
      }

      // Deduplicate multiple active schedules for the same post at the exact same instant.
      if (!bucket.posts.has(item.id)) {
        bucket.posts.set(item.id, {
          id: item.id,
          title: item.title,
          platform: item.platform,
          format: item.format,
          status: item.status,
          revision: item.revision,
          campaignName: item.campaignName ?? null,
          scheduleStatus: sched.scheduleStatus,
          attemptStatus: sched.attemptStatus ?? null,
        });
      }
    }
  }

  const groups: OverlapGroup[] = [];
  const affectedIds = new Set<string>();
  const platformSet = new Set<string>();

  for (const [key, bucket] of buckets.entries()) {
    if (bucket.posts.size < 2) continue;
    const posts = Array.from(bucket.posts.values()).sort((a, b) => {
      const byTitle = a.title.localeCompare(b.title);
      return byTitle !== 0 ? byTitle : a.id.localeCompare(b.id);
    });
    for (const post of posts) affectedIds.add(post.id);
    platformSet.add(bucket.platform);
    groups.push({
      key,
      platform: bucket.platform,
      instantMs: bucket.instantMs,
      canonicalKey: bucket.canonicalKey,
      posts,
    });
  }

  groups.sort((a, b) => {
    if (a.instantMs !== b.instantMs) return a.instantMs - b.instantMs;
    const byKey = a.canonicalKey.localeCompare(b.canonicalKey);
    return byKey !== 0 ? byKey : a.platform.localeCompare(b.platform);
  });

  const loadedItemCount = seenItems.size;
  const hasUnseenPages =
    data.nextCursor !== null || loadedItemCount < totalInWindow;
  const isComplete = !hasUnseenPages && !hasIncompleteEvidence;

  return {
    coverageStatus: isComplete ? "complete" : "partial",
    isComplete,
    windowValid: true,
    loadedItemCount,
    totalInWindow,
    eligiblePostCount: eligiblePosts.size,
    truncatedScheduleItemCount,
    malformedItemCount,
    malformedEvidenceCount,
    availablePlatforms: Array.from(platformSet).sort((a, b) =>
      a.localeCompare(b),
    ),
    groups,
    distinctAffectedPostCount: affectedIds.size,
  };
}
