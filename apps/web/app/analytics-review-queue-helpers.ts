import { toIsoWindowBoundary } from "./analytics-helpers";
import {
  REVIEW_QUEUE_DEFAULT_TAKE,
  getCountForReviewQueueAgeBucket,
  getCountForReviewQueueBucket,
  validateReviewQueueResponse,
  type ReviewQueueAgeBucket,
  type ReviewQueueAgeCounts,
  type ReviewQueueAgeSpecificBucket,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
  type ReviewQueueSortOrder,
  type ReviewQueueSpecificBucket,
} from "../../../packages/core/analytics-review-queue";

export {
  REVIEW_QUEUE_DEFAULT_TAKE,
  getCountForReviewQueueAgeBucket,
  getCountForReviewQueueBucket,
  validateReviewQueueResponse,
  type ReviewQueueAgeBucket,
  type ReviewQueueAgeCounts,
  type ReviewQueueAgeSpecificBucket,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
  type ReviewQueueSortOrder,
  type ReviewQueueSpecificBucket,
};

export const REVIEW_QUEUE_AGE_LABELS: Record<ReviewQueueAgeBucket, string> = {
  ALL: "All ages",
  TODAY: "Today (0d)",
  DAYS_1_2: "1–2 days",
  DAYS_3_6: "3–6 days",
  DAYS_7_PLUS: "7+ days",
  UNKNOWN: "Unknown",
};

export const REVIEW_QUEUE_AGE_SPECIFIC_LABELS: Record<
  ReviewQueueAgeSpecificBucket,
  string
> = {
  TODAY: "Today (0d)",
  DAYS_1_2: "1–2 days",
  DAYS_3_6: "3–6 days",
  DAYS_7_PLUS: "7+ days",
  UNKNOWN: "Unknown",
};

export const REVIEW_QUEUE_SORT_LABELS: Record<ReviewQueueSortOrder, string> = {
  PLANNED_ASC: "Earliest planned date (UTC)",
  REQUESTED_ASC: "Oldest request first (unknown last)",
};

export const REVIEW_QUEUE_BUCKET_LABELS: Record<ReviewQueueBucket, string> = {
  ALL: "All in review",
  OVERDUE_PLAN: "Past planned date",
  DUE_TODAY: "Planned today",
  LATER_PLAN: "Later planned date",
  UNSCHEDULED: "No planned date",
};

export const REVIEW_QUEUE_SPECIFIC_LABELS: Record<
  ReviewQueueSpecificBucket,
  string
> = {
  OVERDUE_PLAN: "Past planned date",
  DUE_TODAY: "Planned today",
  LATER_PLAN: "Later planned date",
  UNSCHEDULED: "No planned date",
};

export function extractReviewQueueOrgId(base: string): string {
  const match = /^\/workspaces\/([^/?#]+)$/.exec(base.trim());
  return match ? decodeURIComponent(match[1]) : "";
}

export function buildReviewQueueScopeKey(params: {
  base: string;
  role: string;
  startDate: string;
  endDate: string;
  campaignId: string;
  bucket: ReviewQueueBucket;
  ageBucket: ReviewQueueAgeBucket;
  sort: ReviewQueueSortOrder;
}): string {
  const isoStart = params.startDate
    ? (toIsoWindowBoundary(params.startDate, "start") ?? "")
    : "";
  const isoEnd = params.endDate
    ? (toIsoWindowBoundary(params.endDate, "end") ?? "")
    : "";
  return [
    params.base,
    params.role,
    isoStart,
    isoEnd,
    params.campaignId,
    params.bucket,
    params.ageBucket,
    params.sort,
  ].join("|");
}

export function buildReviewQueueQuery(params: {
  startDate: string;
  endDate: string;
  campaignId: string;
  bucket: ReviewQueueBucket;
  ageBucket: ReviewQueueAgeBucket;
  sort: ReviewQueueSortOrder;
  cursor?: string | null;
  take?: number;
}): {
  queryString: string;
  isoStartDate: string | null;
  isoEndDate: string | null;
  take: number;
} {
  const isoStartDate = params.startDate
    ? (toIsoWindowBoundary(params.startDate, "start") ?? null)
    : null;
  const isoEndDate = params.endDate
    ? (toIsoWindowBoundary(params.endDate, "end") ?? null)
    : null;
  const take = params.take ?? REVIEW_QUEUE_DEFAULT_TAKE;
  const sp = new URLSearchParams();
  if (isoStartDate) sp.set("startDate", isoStartDate);
  if (isoEndDate) sp.set("endDate", isoEndDate);
  if (params.campaignId) sp.set("campaignId", params.campaignId);
  sp.set("bucket", params.bucket);
  sp.set("ageBucket", params.ageBucket);
  sp.set("sort", params.sort);
  sp.set("take", String(take));
  if (params.cursor) sp.set("cursor", params.cursor);
  return {
    queryString: `?${sp.toString()}`,
    isoStartDate,
    isoEndDate,
    take,
  };
}

export function formatReviewQueueRequestedAt(iso: string | null): string {
  if (!iso) return "Unavailable (no matching request)";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Invalid date";
  return `${d.toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

export function formatReviewQueueWaitDays(
  waitDaysUtc: number | null,
  ageBucket: ReviewQueueAgeSpecificBucket,
): string {
  if (waitDaysUtc === null || ageBucket === "UNKNOWN") {
    return "Unknown";
  }
  if (waitDaysUtc === 0) return "0 days (today)";
  return waitDaysUtc === 1 ? "1 day" : `${waitDaysUtc} days`;
}

export function formatReviewQueueUtcTimestamp(iso: string | null): string {
  if (!iso) return "No planned date";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Invalid date";
  return `${d.toISOString().replace("T", " ").slice(0, 19)} UTC`;
}

export function formatReviewQueueWindow(
  startIso: string | null,
  endIso: string | null,
): string {
  if (!startIso && !endIso) return "All recorded UTC creation time";
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return `${d.toISOString().slice(0, 10)} UTC`;
  };
  if (startIso && endIso) return `${fmt(startIso)} – ${fmt(endIso)}`;
  if (startIso) return `From ${fmt(startIso)}`;
  return `Through ${fmt(endIso!)}`;
}
