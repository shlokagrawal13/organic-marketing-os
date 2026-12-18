import { z } from "zod";

export const SEARCH_KINDS = [
  "all",
  "content",
  "campaign",
  "asset",
  "publication",
  "research",
] as const;

export type SearchKind = (typeof SEARCH_KINDS)[number];

export const CONTENT_SEARCH_STATUSES = [
  "DRAFT",
  "REVIEW",
  "APPROVED",
  "ARCHIVED",
] as const;

export const PUBLICATION_SEARCH_STATUSES = [
  "PREPARED",
  "INVALIDATED",
  "CANCELED",
] as const;

export const RESEARCH_SEARCH_STATUSES = [
  "UNREVIEWED",
  "ACCEPTED",
  "REJECTED",
] as const;

export const ASSET_SEARCH_MEDIA_TYPES = ["IMAGE", "VIDEO", "AUDIO"] as const;

export const ALL_SEARCH_STATUSES = [
  ...CONTENT_SEARCH_STATUSES,
  ...PUBLICATION_SEARCH_STATUSES,
  ...RESEARCH_SEARCH_STATUSES,
] as const;

export const SEARCH_SORT_OPTIONS = ["relevance", "newest", "oldest"] as const;

export type SearchSort = (typeof SEARCH_SORT_OPTIONS)[number];
export type AssetSearchMediaType = (typeof ASSET_SEARCH_MEDIA_TYPES)[number];
export type SearchDomainStatus = (typeof ALL_SEARCH_STATUSES)[number];

export const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: string): boolean {
  if (!CALENDAR_DATE_PATTERN.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    Number.isFinite(probe.getTime()) &&
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function utcDayStart(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function utcDayEndExclusive(value: string): Date {
  return new Date(utcDayStart(value).getTime() + 86_400_000);
}

export function statusesForSearchKind(kind: SearchKind): readonly string[] {
  switch (kind) {
    case "content":
      return CONTENT_SEARCH_STATUSES;
    case "publication":
      return PUBLICATION_SEARCH_STATUSES;
    case "research":
      return RESEARCH_SEARCH_STATUSES;
    default:
      return [];
  }
}

export const calendarDateSchema = z
  .string()
  .regex(CALENDAR_DATE_PATTERN, "Use YYYY-MM-DD date format.")
  .refine(isValidCalendarDate, "Enter a valid calendar date.");

export type SearchPageFilters = {
  from?: string;
  to?: string;
  status?: string;
  assetKind?: string;
  sort?: SearchSort;
};
