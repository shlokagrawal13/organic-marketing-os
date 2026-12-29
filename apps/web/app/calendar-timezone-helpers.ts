import type { ContentCalendarItem } from "./content-calendar-helpers";

export const SUPPORTED_COMPARISON_TIMEZONES = [
  "UTC",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Asia/Yangon",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Berlin",
  "America/St_Johns",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
] as const;

export type SupportedComparisonTimeZone =
  (typeof SUPPORTED_COMPARISON_TIMEZONES)[number];

export const DEFAULT_COMPARISON_TIMEZONE: SupportedComparisonTimeZone =
  "Asia/Kolkata";

const STRICT_OFFSET_ISO =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function isSupportedComparisonTimeZone(
  zone: string | null | undefined,
): zone is SupportedComparisonTimeZone {
  if (
    typeof zone !== "string" ||
    !(SUPPORTED_COMPARISON_TIMEZONES as readonly string[]).includes(zone)
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function isValidIanaTimeZone(zone: string | null | undefined): boolean {
  if (typeof zone !== "string" || zone.trim().length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone.trim() }).format(
      new Date(0),
    );
    return true;
  } catch {
    return false;
  }
}

export function parseStrictOffsetIsoInstant(
  raw: string | null | undefined,
): { ms: number; iso: string } | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = STRICT_OFFSET_ISO.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracStr = match[7] ?? "";
  const offsetSign = match[9];
  const offsetHour = offsetSign ? Number(match[10]) : 0;
  const offsetMin = offsetSign ? Number(match[11]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMin > 59
  ) {
    return null;
  }

  // Validate exact calendar date (catches 2026-02-30, non-leap 2026-02-29, etc.)
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  const msFrac =
    fracStr.length > 0 ? Number(fracStr.slice(0, 3).padEnd(3, "0")) : 0;
  const utcWallMs = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    second,
    msFrac,
  );
  const offsetMs = (offsetHour * 60 + offsetMin) * 60 * 1000;
  const signedOffsetMs = offsetSign === "-" ? -offsetMs : offsetMs;
  const instantMs = utcWallMs - signedOffsetMs;
  if (!Number.isFinite(instantMs)) return null;
  return { ms: instantMs, iso: trimmed };
}

function getWallParts(
  instantMs: number,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour) === 24 ? 0 : Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: map.weekday ?? "",
  };
}

function computeOffsetMinutes(instantMs: number, timeZone: string): number {
  const wall = getWallParts(instantMs, timeZone);
  const wallAsUtcMs = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
    0,
  );
  const truncatedInstantMs = Math.floor(instantMs / 1000) * 1000;
  return Math.round((wallAsUtcMs - truncatedInstantMs) / 60000);
}

function formatOffsetLabel(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

export interface FormattedZoneInstant {
  timeZone: string;
  date: string;
  weekday: string;
  time: string;
  offset: string;
  offsetMinutes: number;
  dayDeltaFromUtc: number;
  isRepeatedWallTime: boolean;
}

export function formatInstantInTimeZone(
  instant: string | number,
  timeZone: string,
  options?: { allowAnyValidIana?: boolean },
): FormattedZoneInstant | null {
  let ms: number;
  if (typeof instant === "number") {
    if (!Number.isFinite(instant)) return null;
    ms = instant;
  } else {
    const parsed = parseStrictOffsetIsoInstant(instant);
    if (!parsed) return null;
    ms = parsed.ms;
  }

  const okZone = options?.allowAnyValidIana
    ? isValidIanaTimeZone(timeZone)
    : isSupportedComparisonTimeZone(timeZone);
  if (!okZone) return null;

  const zone = timeZone.trim();
  const parts = getWallParts(ms, zone);
  const offsetMinutes = computeOffsetMinutes(ms, zone);
  const date = `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const time = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}:${String(parts.second).padStart(2, "0")}`;

  const utcDate = new Date(ms);
  const utcDayEpoch = Date.UTC(
    utcDate.getUTCFullYear(),
    utcDate.getUTCMonth(),
    utcDate.getUTCDate(),
  );
  const zoneDayEpoch = Date.UTC(parts.year, parts.month - 1, parts.day);
  const dayDeltaFromUtc = Math.round((zoneDayEpoch - utcDayEpoch) / MS_PER_DAY);

  // Detect DST fall-back repeated wall time by checking shifted instants within +/-3h
  let isRepeatedWallTime = false;
  for (const shiftMinutes of [-60, 60, -30, 30, -120, 120]) {
    const altMs = ms + shiftMinutes * 60 * 1000;
    const altOffset = computeOffsetMinutes(altMs, zone);
    if (altOffset === offsetMinutes) continue;
    const altParts = getWallParts(altMs, zone);
    if (
      altParts.year === parts.year &&
      altParts.month === parts.month &&
      altParts.day === parts.day &&
      altParts.hour === parts.hour &&
      altParts.minute === parts.minute &&
      altParts.second === parts.second
    ) {
      isRepeatedWallTime = true;
      break;
    }
  }

  return {
    timeZone: zone,
    date,
    weekday: parts.weekday,
    time,
    offset: formatOffsetLabel(offsetMinutes),
    offsetMinutes,
    dayDeltaFromUtc,
    isRepeatedWallTime,
  };
}

export interface TimezoneComparisonOption {
  optionKey: string;
  itemId: string;
  title: string;
  platform: string;
  revision: number;
  kind: "scheduled" | "planned";
  dueAt: string;
  scheduleStatus: string | null;
}

export function buildTimezoneComparisonOptions(items: ContentCalendarItem[]): {
  scheduledOptions: TimezoneComparisonOption[];
  plannedOptions: TimezoneComparisonOption[];
  skippedInvalidCount: number;
} {
  const scheduledOptions: TimezoneComparisonOption[] = [];
  const plannedOptions: TimezoneComparisonOption[] = [];
  const seenKeys = new Set<string>();
  let skippedInvalidCount = 0;

  for (const item of items) {
    if (!item || typeof item.id !== "string") {
      skippedInvalidCount += 1;
      continue;
    }
    let addedScheduledForItem = false;
    const currentSchedules = Array.isArray(item.currentSchedules)
      ? item.currentSchedules
      : [];

    for (const sched of currentSchedules) {
      if (
        !sched ||
        sched.evidenceScope !== "CURRENT_REVISION" ||
        sched.contentRevision !== item.revision
      ) {
        continue;
      }
      const parsed = parseStrictOffsetIsoInstant(sched.dueAt);
      if (!parsed) {
        skippedInvalidCount += 1;
        continue;
      }
      const optionKey = `scheduled:${item.id}:${parsed.iso}:${sched.scheduleStatus}`;
      if (seenKeys.has(optionKey)) continue;
      seenKeys.add(optionKey);
      addedScheduledForItem = true;
      scheduledOptions.push({
        optionKey,
        itemId: item.id,
        title: item.title,
        platform: item.platform,
        revision: item.revision,
        kind: "scheduled",
        dueAt: parsed.iso,
        scheduleStatus: sched.scheduleStatus ?? item.scheduleStatus ?? null,
      });
    }

    if (!addedScheduledForItem && item.scheduledFor !== null) {
      const parsed = parseStrictOffsetIsoInstant(item.scheduledFor);
      if (!parsed) {
        skippedInvalidCount += 1;
      } else {
        const optionKey = `scheduled:${item.id}:${parsed.iso}`;
        if (!seenKeys.has(optionKey)) {
          seenKeys.add(optionKey);
          addedScheduledForItem = true;
          scheduledOptions.push({
            optionKey,
            itemId: item.id,
            title: item.title,
            platform: item.platform,
            revision: item.revision,
            kind: "scheduled",
            dueAt: parsed.iso,
            scheduleStatus: item.scheduleStatus ?? null,
          });
        }
      }
    }

    if (item.plannedAt !== null && item.plannedAt !== undefined) {
      const parsed = parseStrictOffsetIsoInstant(item.plannedAt);
      if (!parsed) {
        skippedInvalidCount += 1;
      } else if (!addedScheduledForItem) {
        const optionKey = `planned:${item.id}`;
        if (!seenKeys.has(optionKey)) {
          seenKeys.add(optionKey);
          plannedOptions.push({
            optionKey,
            itemId: item.id,
            title: item.title,
            platform: item.platform,
            revision: item.revision,
            kind: "planned",
            dueAt: parsed.iso,
            scheduleStatus: null,
          });
        }
      }
    }
  }

  return {
    scheduledOptions,
    plannedOptions,
    skippedInvalidCount,
  };
}
