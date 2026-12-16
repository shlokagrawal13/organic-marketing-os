import { z } from "zod";
import {
  researchCategories,
  researchEvidenceState,
  researchTemporalScopes,
} from "./research";
import { parseResearchInsight, type ResearchInsight } from "./research-insight";

export const DEFAULT_RESEARCH_EXPLORER_TAKE = 25;
export const MAX_RESEARCH_EXPLORER_TAKE = 50;
export const MAX_RESEARCH_EXPLORER_SCAN = 1000;

export const RESEARCH_REVIEW_STATUSES = [
  "UNREVIEWED",
  "ACCEPTED",
  "REJECTED",
] as const;

export const RESEARCH_FRESHNESS_STATES = [
  "CURRENT",
  "STALE",
  "MISSING",
] as const;

export type ResearchReviewFilter = (typeof RESEARCH_REVIEW_STATUSES)[number];
export type ResearchFreshnessFilter =
  (typeof RESEARCH_FRESHNESS_STATES)[number];
export type ResearchCategory = (typeof researchCategories)[number];
export type ResearchTemporalScope = (typeof researchTemporalScopes)[number];

/** Validate YYYY-MM-DD against real Gregorian dates so overflow dates like 2026-02-30 fail closed. */
export function isValidCalendarDateString(value: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  if (value < "0001-01-01") return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

const optionalTrimmedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .transform((value) => (value ? value : undefined));

const optionalCalendarDate = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined))
  .refine(
    (value) => value === undefined || isValidCalendarDateString(value),
    "Use a real Gregorian calendar date in YYYY-MM-DD format.",
  );

const optionalCategory = z
  .union([z.literal(""), z.enum(researchCategories)])
  .optional()
  .transform((value) => (value ? value : undefined));

const optionalReviewStatus = z
  .union([z.literal(""), z.enum(RESEARCH_REVIEW_STATUSES)])
  .optional()
  .transform((value) => (value ? value : undefined));

const optionalFreshness = z
  .union([z.literal(""), z.enum(RESEARCH_FRESHNESS_STATES)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchExplorerQuerySchema = z
  .object({
    category: optionalCategory,
    reviewStatus: optionalReviewStatus,
    freshness: optionalFreshness,
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
    cursor: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value : undefined))
      .refine(
        (value) =>
          value === undefined || z.string().uuid().safeParse(value).success,
        "Cursor must be a valid UUID.",
      ),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_RESEARCH_EXPLORER_TAKE)
      .default(DEFAULT_RESEARCH_EXPLORER_TAKE),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.observedFrom &&
      val.observedTo &&
      val.observedFrom > val.observedTo
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["observedFrom"],
        message: "Start observation date cannot be later than end date.",
      });
    }
  });

export type ResearchExplorerQuery = z.infer<typeof researchExplorerQuerySchema>;

export interface ResearchExplorerFilters {
  category: ResearchCategory | "";
  reviewStatus: ResearchReviewFilter | "";
  freshness: ResearchFreshnessFilter | "";
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_RESEARCH_EXPLORER_FILTERS: ResearchExplorerFilters = {
  category: "",
  reviewStatus: "",
  freshness: "",
  market: "",
  language: "",
  observedFrom: "",
  observedTo: "",
};

export function validateExplorerDateRange(
  observedFrom: string,
  observedTo: string,
): string {
  const from = observedFrom.trim();
  const to = observedTo.trim();
  if (from && !isValidCalendarDateString(from)) {
    return "Observed from date must be a valid YYYY-MM-DD date.";
  }
  if (to && !isValidCalendarDateString(to)) {
    return "Observed to date must be a valid YYYY-MM-DD date.";
  }
  if (from && to && from > to) {
    return "Observed from date must be on or before the end date.";
  }
  return "";
}

export function buildResearchExplorerQueryString(
  filters: ResearchExplorerFilters,
  options: { cursor?: string | null; take?: number } = {},
): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.reviewStatus) params.set("reviewStatus", filters.reviewStatus);
  if (filters.freshness) params.set("freshness", filters.freshness);
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.take !== undefined) params.set("take", String(options.take));
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

export function hasActiveExplorerFilters(
  filters: ResearchExplorerFilters,
): boolean {
  return Boolean(
    filters.category ||
    filters.reviewStatus ||
    filters.freshness ||
    filters.market.trim() ||
    filters.language.trim() ||
    filters.observedFrom.trim() ||
    filters.observedTo.trim(),
  );
}

export function buildExplorerScopeKey(
  base: string,
  filters: ResearchExplorerFilters,
): string {
  return JSON.stringify([
    base,
    filters.category,
    filters.reviewStatus,
    filters.freshness,
    filters.market.trim(),
    filters.language.trim(),
    filters.observedFrom.trim(),
    filters.observedTo.trim(),
  ]);
}

export interface EvaluableResearchRow {
  id: string;
  organizationId: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  summary: string;
  insight: unknown;
  sourceUrl: string | null;
  sourceLabel: string | null;
  observedAt: Date | string | null;
  market: string;
  language: string;
  authorizedSource: boolean;
  provenance: string;
  collectedAt: Date | string;
  createdAt?: Date | string;
  createdBy?: string;
  updatedAt: Date | string;
  reviewStatus: ResearchReviewFilter;
  reviewedAt: Date | string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
}

/** Shared server evaluation projecting live freshness, insight validity, and strategy eligibility. */
export function evaluateResearchRecordView<T extends EvaluableResearchRow>(
  record: T,
  now = new Date(),
) {
  const state = researchEvidenceState(record, now);
  let insightIssue: string | null = null;
  try {
    parseResearchInsight(record.insight, record.category);
  } catch {
    insightIssue =
      "Correct the structured insight before accepting or using this evidence.";
  }
  return {
    ...record,
    ...state,
    insightIssue,
    eligibleForStrategy: state.eligibleForStrategy && !insightIssue,
  };
}

export interface ResearchExplorerResponse<TRecord = unknown> {
  readOnly: true;
  checkedAt: string;
  take: number;
  nextCursor: string | null;
  hasMore: boolean;
  scanWindowTruncated: boolean;
  scannedCount: number;
  exactTotalMatching: number | null;
  totalSqlMatches: number;
  totalWorkspaceRecords: number;
  observedDateFilterApplied: boolean;
  filters: {
    category: ResearchCategory | null;
    reviewStatus: ResearchReviewFilter | null;
    freshness: ResearchFreshnessFilter | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  notice: string;
  items: TRecord[];
}
