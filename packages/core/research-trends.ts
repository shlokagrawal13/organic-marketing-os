import { z } from "zod";
import { seasonalWindowElapsed } from "./research-insight";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchTemporalScope,
} from "./research-explorer";

export const TREND_CATEGORIES = ["INDUSTRY", "SEASONAL"] as const;
export type TrendCategory = (typeof TREND_CATEGORIES)[number];

export const MAX_TREND_REVIEW_SCAN = 1000;
export const DEFAULT_TREND_WINDOW_DAYS = 14;

export interface TrendWindowBounds {
  baselineFrom: string;
  baselineTo: string;
  currentFrom: string;
  currentTo: string;
}

export interface ResearchTrendFilters extends TrendWindowBounds {
  category: TrendCategory | "";
  market: string;
  language: string;
}

function formatUtcCalendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftUtcCalendarDate(
  dateStr: string,
  deltaDays: number,
): string {
  const baseMs = Date.parse(`${dateStr}T00:00:00.000Z`);
  return new Date(baseMs + deltaDays * 86400000).toISOString().slice(0, 10);
}

export function countCalendarDaysInclusive(from: string, to: string): number {
  const startMs = Date.parse(`${from}T00:00:00.000Z`);
  const endMs = Date.parse(`${to}T00:00:00.000Z`);
  return Math.floor((endMs - startMs) / 86400000) + 1;
}

export function countOverlapCalendarDays(
  aFrom: string,
  aTo: string,
  bFrom: string,
  bTo: string,
): number {
  const overlapStart = aFrom > bFrom ? aFrom : bFrom;
  const overlapEnd = aTo < bTo ? aTo : bTo;
  if (overlapStart > overlapEnd) return 0;
  return countCalendarDaysInclusive(overlapStart, overlapEnd);
}

/**
 * Default comparable windows inside the 30-day CURRENT evidence horizon:
 * Baseline: [today - 27d .. today - 14d] (14 days)
 * Current:  [today - 13d .. today]        (14 days)
 */
export function defaultTrendComparisonWindows(
  now = new Date(),
): TrendWindowBounds {
  const currentTo = formatUtcCalendarDate(now);
  const currentFrom = shiftUtcCalendarDate(
    currentTo,
    -(DEFAULT_TREND_WINDOW_DAYS - 1),
  );
  const baselineTo = shiftUtcCalendarDate(
    currentTo,
    -DEFAULT_TREND_WINDOW_DAYS,
  );
  const baselineFrom = shiftUtcCalendarDate(
    currentTo,
    -(DEFAULT_TREND_WINDOW_DAYS * 2 - 1),
  );
  return { baselineFrom, baselineTo, currentFrom, currentTo };
}

export function createDefaultResearchTrendFilters(
  now = new Date(),
): ResearchTrendFilters {
  return {
    ...defaultTrendComparisonWindows(now),
    category: "",
    market: "",
    language: "",
  };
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

const optionalTrendCategory = z
  .union([z.literal(""), z.enum(TREND_CATEGORIES)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchTrendQuerySchema = z
  .object({
    baselineFrom: optionalCalendarDate,
    baselineTo: optionalCalendarDate,
    currentFrom: optionalCalendarDate,
    currentTo: optionalCalendarDate,
    category: optionalTrendCategory,
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (Boolean(val.baselineFrom) !== Boolean(val.baselineTo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["baselineFrom"],
        message: "Provide both baselineFrom and baselineTo dates.",
      });
    }
    if (
      val.baselineFrom &&
      val.baselineTo &&
      val.baselineFrom > val.baselineTo
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["baselineFrom"],
        message: "Baseline start date cannot be later than baseline end date.",
      });
    }
    if (Boolean(val.currentFrom) !== Boolean(val.currentTo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["currentFrom"],
        message: "Provide both currentFrom and currentTo dates.",
      });
    }
    if (val.currentFrom && val.currentTo && val.currentFrom > val.currentTo) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["currentFrom"],
        message: "Current start date cannot be later than current end date.",
      });
    }
  });

export type ResearchTrendQuery = z.infer<typeof researchTrendQuerySchema>;

export function resolveTrendQueryWindows(
  query: ResearchTrendQuery,
  now = new Date(),
): TrendWindowBounds {
  const defaults = defaultTrendComparisonWindows(now);
  return {
    baselineFrom: query.baselineFrom ?? defaults.baselineFrom,
    baselineTo: query.baselineTo ?? defaults.baselineTo,
    currentFrom: query.currentFrom ?? defaults.currentFrom,
    currentTo: query.currentTo ?? defaults.currentTo,
  };
}

export function validateTrendFilters(filters: ResearchTrendFilters): string {
  const bf = filters.baselineFrom.trim();
  const bt = filters.baselineTo.trim();
  const cf = filters.currentFrom.trim();
  const ct = filters.currentTo.trim();
  if (!bf || !bt) {
    return "Provide both baseline start and end dates in YYYY-MM-DD format.";
  }
  if (!isValidCalendarDateString(bf) || !isValidCalendarDateString(bt)) {
    return "Baseline dates must be real YYYY-MM-DD calendar dates.";
  }
  if (bf > bt) {
    return "Baseline start date must be on or before baseline end date.";
  }
  if (!cf || !ct) {
    return "Provide both current start and end dates in YYYY-MM-DD format.";
  }
  if (!isValidCalendarDateString(cf) || !isValidCalendarDateString(ct)) {
    return "Current dates must be real YYYY-MM-DD calendar dates.";
  }
  if (cf > ct) {
    return "Current start date must be on or before current end date.";
  }
  return "";
}

export function buildTrendReviewQueryString(
  filters: ResearchTrendFilters,
): string {
  const params = new URLSearchParams();
  if (filters.baselineFrom.trim())
    params.set("baselineFrom", filters.baselineFrom.trim());
  if (filters.baselineTo.trim())
    params.set("baselineTo", filters.baselineTo.trim());
  if (filters.currentFrom.trim())
    params.set("currentFrom", filters.currentFrom.trim());
  if (filters.currentTo.trim())
    params.set("currentTo", filters.currentTo.trim());
  if (filters.category) params.set("category", filters.category);
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  return `?${params.toString()}`;
}

export function buildTrendScopeKey(
  base: string,
  filters: ResearchTrendFilters,
): string {
  return JSON.stringify([
    base,
    filters.baselineFrom.trim(),
    filters.baselineTo.trim(),
    filters.currentFrom.trim(),
    filters.currentTo.trim(),
    filters.category,
    filters.market.trim(),
    filters.language.trim(),
  ]);
}

export function canonicalTrendSourceIdentity(
  sourceUrl: string | null,
  sourceLabel: string | null,
): { sourceKey: string | null; sourceDisplay: string | null } {
  const rawUrl = (sourceUrl || "").trim();
  const rawLabel = (sourceLabel || "").trim();
  if (rawUrl) {
    try {
      const url = new URL(rawUrl);
      url.hash = "";
      url.hostname = url.hostname.toLowerCase();
      return {
        sourceKey: `url:${url.href}`,
        sourceDisplay: rawLabel || url.hostname,
      };
    } catch {
      return {
        sourceKey: `url:${rawUrl.toLowerCase()}`,
        sourceDisplay: rawLabel || rawUrl,
      };
    }
  }
  if (rawLabel) {
    return {
      sourceKey: `label:${rawLabel.toLowerCase()}`,
      sourceDisplay: rawLabel,
    };
  }
  return { sourceKey: null, sourceDisplay: null };
}

export type TrendEligibilityStatus =
  "COMPARABLE" | "UNREVIEWED_OR_REJECTED" | "HISTORICAL" | "EXPIRED" | "STALE";

export type TrendComparisonState =
  "COMPARABLE" | "MISSING_BASELINE" | "MISSING_CURRENT" | "BOTH_MISSING";

export interface TrendRecordItem {
  id: string;
  revision: number;
  title: string;
  category: TrendCategory;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  freshnessReason: string;
  observedAt: string | null;
  observedDate: string | null;
  expiresAt: string | null;
  updatedAt: string;
  market: string;
  language: string;
  sourceLabel: string | null;
  sourceUrl: string | null;
  sourceKey: string | null;
  sourceDisplay: string | null;
  themeLabel: string;
  seasonalWindowElapsed: boolean;
  seasonalEventType: string | null;
  seasonalDateRange: string | null;
  reuseEligible: boolean;
  eligibilityStatus: TrendEligibilityStatus;
  exclusionReasons: string[];
  analystDeclaredEmerging: boolean;
}

export interface TrendWindowSummary {
  from: string;
  to: string;
  windowDays: number;
  totalMatchedInWindow: number;
  comparableCount: number;
  distinctSourceCount: number;
  distinctSources: string[];
  comparableByCategory: {
    INDUSTRY: number;
    SEASONAL: number;
  };
  analystEmergingTaggedCount: number;
  comparableItems: TrendRecordItem[];
  isolatedCounts: {
    unreviewedOrRejected: number;
    historical: number;
    expired: number;
    stale: number;
    totalIsolated: number;
  };
  isolatedItems: {
    unreviewedOrRejected: TrendRecordItem[];
    historical: TrendRecordItem[];
    expired: TrendRecordItem[];
    stale: TrendRecordItem[];
  };
}

export interface TrendCategoryComparisonRow {
  category: TrendCategory;
  baselineComparableCount: number;
  currentComparableCount: number;
  baselineDistinctSources: number;
  currentDistinctSources: number;
  comparisonState: TrendComparisonState;
  observationDelta: number | null;
  distinctSourceDelta: number | null;
}

export interface TrendThemeComparisonRow {
  category: TrendCategory;
  themeLabel: string;
  baselineComparableCount: number;
  currentComparableCount: number;
  baselineDistinctSources: number;
  currentDistinctSources: number;
  analystEmergingTaggedCount: number;
  comparisonState: TrendComparisonState;
  observationDelta: number | null;
  distinctSourceDelta: number | null;
  baselineRecordIds: string[];
  currentRecordIds: string[];
}

export interface ResearchTrendReviewResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    category: TrendCategory | null;
    market: string | null;
    language: string | null;
  };
  windows: TrendWindowBounds & {
    baselineDays: number;
    currentDays: number;
    durationComparable: boolean;
    overlapDays: number;
  };
  baseline: TrendWindowSummary;
  current: TrendWindowSummary;
  comparison: {
    comparisonState: TrendComparisonState;
    observationDelta: number | null;
    distinctSourceDelta: number | null;
    explanation: string;
    byCategory: TrendCategoryComparisonRow[];
    themes: TrendThemeComparisonRow[];
  };
  missingObservedAtItems: TrendRecordItem[];
  coverage: {
    totalWorkspaceRecords: number;
    totalMatchingFilterRecords: number;
    totalInWindowsCount: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    outsideWindowsCount: number;
    missingObservedAtCount: number;
    scopeLabel: string;
  };
  interpretationBoundary: string;
}

function toIsoStringOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function checkSeasonalElapsed(
  category: string,
  insight: unknown,
  now: Date,
): {
  elapsed: boolean;
  eventType: string | null;
  dateRange: string | null;
  themeLabel: string | null;
} {
  if (!insight || typeof insight !== "object") {
    return {
      elapsed: false,
      eventType: null,
      dateRange: null,
      themeLabel: null,
    };
  }
  const obj = insight as Record<string, unknown>;
  if (category === "SEASONAL") {
    let elapsed = false;
    try {
      elapsed = seasonalWindowElapsed(
        insight as Parameters<typeof seasonalWindowElapsed>[0],
        now,
      );
    } catch {
      elapsed = false;
    }
    const eventName =
      typeof obj.eventName === "string" && obj.eventName.trim()
        ? obj.eventName.trim()
        : null;
    const eventType =
      typeof obj.eventType === "string" && obj.eventType.trim()
        ? obj.eventType.trim()
        : null;
    const startDate =
      typeof obj.startDate === "string" && obj.startDate.trim()
        ? obj.startDate.trim()
        : null;
    const endDate =
      typeof obj.endDate === "string" && obj.endDate.trim()
        ? obj.endDate.trim()
        : null;
    const dateRange =
      startDate && endDate ? `${startDate} to ${endDate}` : startDate;
    return { elapsed, eventType, dateRange, themeLabel: eventName };
  }
  if (category === "INDUSTRY") {
    const topic =
      typeof obj.topic === "string" && obj.topic.trim()
        ? obj.topic.trim()
        : null;
    return {
      elapsed: false,
      eventType: null,
      dateRange: null,
      themeLabel: topic,
    };
  }
  return { elapsed: false, eventType: null, dateRange: null, themeLabel: null };
}

export function classifyTrendRecord(
  record: EvaluableResearchRow,
  now = new Date(),
): TrendRecordItem | null {
  if (record.category !== "INDUSTRY" && record.category !== "SEASONAL") {
    return null;
  }
  const view = evaluateResearchRecordView(record, now);
  const seasonalMeta = checkSeasonalElapsed(view.category, view.insight, now);
  const observedIso = toIsoStringOrNull(view.observedAt);
  const observedDate = observedIso ? observedIso.slice(0, 10) : null;
  const { sourceKey, sourceDisplay } = canonicalTrendSourceIdentity(
    view.sourceUrl,
    view.sourceLabel,
  );

  const exclusionReasons: string[] = [];
  if (view.reviewStatus === "UNREVIEWED") {
    exclusionReasons.push(
      "Unreviewed evidence is isolated until accepted by a reviewer.",
    );
  } else if (view.reviewStatus === "REJECTED") {
    exclusionReasons.push("Rejected evidence is isolated from trend reviews.");
  }
  if (view.temporalScope === "HISTORICAL") {
    exclusionReasons.push(
      "Historical context evidence is isolated from live window comparisons.",
    );
  }
  if (view.temporalScope === "EXPIRED") {
    exclusionReasons.push(
      "Expired evidence is isolated from reusable trend counts.",
    );
  }
  if (seasonalMeta.elapsed) {
    exclusionReasons.push(
      "Seasonal event window has elapsed (seasonalWindowElapsed).",
    );
  }
  if (view.freshness !== "CURRENT") {
    exclusionReasons.push(view.freshnessReason);
  }
  if (view.insightIssue) {
    exclusionReasons.push(view.insightIssue);
  }

  const reuseEligible =
    view.eligibleForStrategy && !seasonalMeta.elapsed && observedDate !== null;

  let eligibilityStatus: TrendEligibilityStatus;
  if (reuseEligible) {
    eligibilityStatus = "COMPARABLE";
  } else if (
    view.reviewStatus === "UNREVIEWED" ||
    view.reviewStatus === "REJECTED"
  ) {
    eligibilityStatus = "UNREVIEWED_OR_REJECTED";
  } else if (view.temporalScope === "HISTORICAL") {
    eligibilityStatus = "HISTORICAL";
  } else if (view.temporalScope === "EXPIRED" || seasonalMeta.elapsed) {
    eligibilityStatus = "EXPIRED";
  } else {
    eligibilityStatus = "STALE";
  }

  return {
    id: view.id,
    revision: view.revision,
    title: view.title,
    category: view.category as TrendCategory,
    temporalScope: view.temporalScope,
    reviewStatus: view.reviewStatus,
    freshness: seasonalMeta.elapsed ? "STALE" : view.freshness,
    freshnessReason: seasonalMeta.elapsed
      ? "Seasonal event end date has elapsed."
      : view.freshnessReason,
    observedAt: observedIso,
    observedDate,
    expiresAt: toIsoStringOrNull(view.expiresAt),
    updatedAt: toIsoStringOrNull(view.updatedAt) ?? now.toISOString(),
    market: view.market,
    language: view.language,
    sourceLabel: view.sourceLabel,
    sourceUrl: view.sourceUrl,
    sourceKey,
    sourceDisplay,
    themeLabel: seasonalMeta.themeLabel || view.title.trim(),
    seasonalWindowElapsed: seasonalMeta.elapsed,
    seasonalEventType: seasonalMeta.eventType,
    seasonalDateRange: seasonalMeta.dateRange,
    reuseEligible,
    eligibilityStatus,
    exclusionReasons,
    analystDeclaredEmerging: view.temporalScope === "EMERGING",
  };
}

function sortTrendItems(items: TrendRecordItem[]): TrendRecordItem[] {
  return [...items].sort((a, b) => {
    const obsA = a.observedAt ?? "";
    const obsB = b.observedAt ?? "";
    if (obsA !== obsB) return obsB.localeCompare(obsA);
    if (a.updatedAt !== b.updatedAt)
      return b.updatedAt.localeCompare(a.updatedAt);
    return b.id.localeCompare(a.id);
  });
}

function summarizeWindow(
  from: string,
  to: string,
  items: TrendRecordItem[],
): TrendWindowSummary {
  const comparableItems: TrendRecordItem[] = [];
  const unreviewedOrRejected: TrendRecordItem[] = [];
  const historical: TrendRecordItem[] = [];
  const expired: TrendRecordItem[] = [];
  const stale: TrendRecordItem[] = [];

  for (const item of items) {
    switch (item.eligibilityStatus) {
      case "COMPARABLE":
        comparableItems.push(item);
        break;
      case "UNREVIEWED_OR_REJECTED":
        unreviewedOrRejected.push(item);
        break;
      case "HISTORICAL":
        historical.push(item);
        break;
      case "EXPIRED":
        expired.push(item);
        break;
      case "STALE":
        stale.push(item);
        break;
    }
  }

  const distinctSourceKeys = new Set<string>();
  const distinctSources = new Set<string>();
  let industryCount = 0;
  let seasonalCount = 0;
  let analystEmergingTaggedCount = 0;

  for (const item of comparableItems) {
    if (item.category === "INDUSTRY") industryCount++;
    else seasonalCount++;
    if (item.analystDeclaredEmerging) analystEmergingTaggedCount++;
    if (item.sourceKey) {
      distinctSourceKeys.add(item.sourceKey);
      if (item.sourceDisplay) distinctSources.add(item.sourceDisplay);
    }
  }

  return {
    from,
    to,
    windowDays: countCalendarDaysInclusive(from, to),
    totalMatchedInWindow: items.length,
    comparableCount: comparableItems.length,
    distinctSourceCount: distinctSourceKeys.size,
    distinctSources: [...distinctSources].sort((a, b) => a.localeCompare(b)),
    comparableByCategory: {
      INDUSTRY: industryCount,
      SEASONAL: seasonalCount,
    },
    analystEmergingTaggedCount,
    comparableItems: sortTrendItems(comparableItems),
    isolatedCounts: {
      unreviewedOrRejected: unreviewedOrRejected.length,
      historical: historical.length,
      expired: expired.length,
      stale: stale.length,
      totalIsolated:
        unreviewedOrRejected.length +
        historical.length +
        expired.length +
        stale.length,
    },
    isolatedItems: {
      unreviewedOrRejected: sortTrendItems(unreviewedOrRejected),
      historical: sortTrendItems(historical),
      expired: sortTrendItems(expired),
      stale: sortTrendItems(stale),
    },
  };
}

function computeComparisonState(
  baselineCount: number,
  currentCount: number,
): TrendComparisonState {
  if (baselineCount > 0 && currentCount > 0) return "COMPARABLE";
  if (baselineCount === 0 && currentCount > 0) return "MISSING_BASELINE";
  if (baselineCount > 0 && currentCount === 0) return "MISSING_CURRENT";
  return "BOTH_MISSING";
}

function describeComparisonState(
  state: TrendComparisonState,
  baselineCount: number,
  currentCount: number,
  observationDelta: number | null,
): string {
  switch (state) {
    case "COMPARABLE":
      return observationDelta === 0
        ? `Zero observation delta (${baselineCount} baseline vs ${currentCount} current comparable observations).`
        : `${observationDelta! > 0 ? "+" : ""}${observationDelta} saved comparable observation change (${baselineCount} baseline vs ${currentCount} current).`;
    case "MISSING_BASELINE":
      return `Missing baseline comparison: 0 comparable baseline observations vs ${currentCount} current comparable observations. Missing baselines are not reported as zero change.`;
    case "MISSING_CURRENT":
      return `Missing current comparison: ${baselineCount} comparable baseline observations vs 0 current comparable observations.`;
    case "BOTH_MISSING":
      return "No comparable accepted, current evidence in either selected window.";
  }
}

export function buildTrendReviewReport(params: {
  windows: TrendWindowBounds;
  category: TrendCategory | null;
  market: string | null;
  language: string | null;
  now?: Date;
  totalWorkspaceRecords: number;
  totalMatchingFilterRecords: number;
  totalInWindowsCount: number;
  outsideWindowsCount: number;
  missingObservedAtCount: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  windowRows: EvaluableResearchRow[];
  missingObservedAtRows: EvaluableResearchRow[];
}): ResearchTrendReviewResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_TREND_REVIEW_SCAN;
  const { windows } = params;

  const classifiedWindowItems = params.windowRows
    .map((row) => classifyTrendRecord(row, now))
    .filter((row): row is TrendRecordItem => row !== null);

  const baselineMatched: TrendRecordItem[] = [];
  const currentMatched: TrendRecordItem[] = [];
  for (const item of classifiedWindowItems) {
    if (!item.observedDate) continue;
    if (
      item.observedDate >= windows.baselineFrom &&
      item.observedDate <= windows.baselineTo
    ) {
      baselineMatched.push(item);
    }
    if (
      item.observedDate >= windows.currentFrom &&
      item.observedDate <= windows.currentTo
    ) {
      currentMatched.push(item);
    }
  }

  const missingObservedAtItems = sortTrendItems(
    params.missingObservedAtRows
      .map((row) => classifyTrendRecord(row, now))
      .filter((row): row is TrendRecordItem => row !== null),
  );

  const baseline = summarizeWindow(
    windows.baselineFrom,
    windows.baselineTo,
    baselineMatched,
  );
  const current = summarizeWindow(
    windows.currentFrom,
    windows.currentTo,
    currentMatched,
  );

  const comparisonState = computeComparisonState(
    baseline.comparableCount,
    current.comparableCount,
  );
  const observationDelta =
    comparisonState === "COMPARABLE"
      ? current.comparableCount - baseline.comparableCount
      : null;
  const distinctSourceDelta =
    comparisonState === "COMPARABLE"
      ? current.distinctSourceCount - baseline.distinctSourceCount
      : null;

  const categoriesToCompare: TrendCategory[] = params.category
    ? [params.category]
    : ["INDUSTRY", "SEASONAL"];

  const byCategory: TrendCategoryComparisonRow[] = categoriesToCompare.map(
    (category) => {
      const baseCatItems = baseline.comparableItems.filter(
        (item) => item.category === category,
      );
      const currCatItems = current.comparableItems.filter(
        (item) => item.category === category,
      );
      const baseSources = new Set(
        baseCatItems.map((item) => item.sourceKey).filter(Boolean),
      );
      const currSources = new Set(
        currCatItems.map((item) => item.sourceKey).filter(Boolean),
      );
      const catState = computeComparisonState(
        baseCatItems.length,
        currCatItems.length,
      );
      return {
        category,
        baselineComparableCount: baseCatItems.length,
        currentComparableCount: currCatItems.length,
        baselineDistinctSources: baseSources.size,
        currentDistinctSources: currSources.size,
        comparisonState: catState,
        observationDelta:
          catState === "COMPARABLE"
            ? currCatItems.length - baseCatItems.length
            : null,
        distinctSourceDelta:
          catState === "COMPARABLE"
            ? currSources.size - baseSources.size
            : null,
      };
    },
  );

  const themeMap = new Map<
    string,
    {
      category: TrendCategory;
      themeLabel: string;
      base: TrendRecordItem[];
      curr: TrendRecordItem[];
    }
  >();

  for (const item of baseline.comparableItems) {
    const key = `${item.category}::${item.themeLabel.toLowerCase()}`;
    const entry = themeMap.get(key) ?? {
      category: item.category,
      themeLabel: item.themeLabel,
      base: [],
      curr: [],
    };
    entry.base.push(item);
    themeMap.set(key, entry);
  }
  for (const item of current.comparableItems) {
    const key = `${item.category}::${item.themeLabel.toLowerCase()}`;
    const entry = themeMap.get(key) ?? {
      category: item.category,
      themeLabel: item.themeLabel,
      base: [],
      curr: [],
    };
    entry.curr.push(item);
    themeMap.set(key, entry);
  }

  const themes: TrendThemeComparisonRow[] = [...themeMap.values()]
    .map((entry) => {
      const baseSources = new Set(
        entry.base.map((item) => item.sourceKey).filter(Boolean),
      );
      const currSources = new Set(
        entry.curr.map((item) => item.sourceKey).filter(Boolean),
      );
      const themeState = computeComparisonState(
        entry.base.length,
        entry.curr.length,
      );
      const analystEmergingTaggedCount =
        entry.base.filter((item) => item.analystDeclaredEmerging).length +
        entry.curr.filter((item) => item.analystDeclaredEmerging).length;

      return {
        category: entry.category,
        themeLabel: entry.themeLabel,
        baselineComparableCount: entry.base.length,
        currentComparableCount: entry.curr.length,
        baselineDistinctSources: baseSources.size,
        currentDistinctSources: currSources.size,
        analystEmergingTaggedCount,
        comparisonState: themeState,
        observationDelta:
          themeState === "COMPARABLE"
            ? entry.curr.length - entry.base.length
            : null,
        distinctSourceDelta:
          themeState === "COMPARABLE"
            ? currSources.size - baseSources.size
            : null,
        baselineRecordIds: entry.base.map((item) => item.id),
        currentRecordIds: entry.curr.map((item) => item.id),
      };
    })
    .sort((a, b) => {
      const totalA = a.baselineComparableCount + a.currentComparableCount;
      const totalB = b.baselineComparableCount + b.currentComparableCount;
      if (totalA !== totalB) return totalB - totalA;
      if (a.themeLabel !== b.themeLabel)
        return a.themeLabel.localeCompare(b.themeLabel);
      return a.category.localeCompare(b.category);
    });

  const baselineDays = baseline.windowDays;
  const currentDays = current.windowDays;
  const overlapDays = countOverlapCalendarDays(
    windows.baselineFrom,
    windows.baselineTo,
    windows.currentFrom,
    windows.currentTo,
  );

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to ${params.windowRows.length} of ${params.totalInWindowsCount} matching observations in the selected windows (max ${scanLimit}); older records in the windows are excluded from this summary.`
    : `Aggregated across all ${params.totalInWindowsCount} matching observations in the selected baseline and current windows (${params.totalMatchingFilterRecords} total matching records in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters: {
      category: params.category,
      market: params.market,
      language: params.language,
    },
    windows: {
      ...windows,
      baselineDays,
      currentDays,
      durationComparable: baselineDays === currentDays,
      overlapDays,
    },
    baseline,
    current,
    comparison: {
      comparisonState,
      observationDelta,
      distinctSourceDelta,
      explanation: describeComparisonState(
        comparisonState,
        baseline.comparableCount,
        current.comparableCount,
        observationDelta,
      ),
      byCategory,
      themes,
    },
    missingObservedAtItems,
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalMatchingFilterRecords: params.totalMatchingFilterRecords,
      totalInWindowsCount: params.totalInWindowsCount,
      scannedCount: params.windowRows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      outsideWindowsCount: params.outsideWindowsCount,
      missingObservedAtCount: params.missingObservedAtCount,
      scopeLabel,
    },
    interpretationBoundary:
      "Trend review counts saved workspace observations and distinct manually entered sources only. It does not measure search demand, audience interest, click volume, or market popularity. Analyst notes and EMERGING temporal scopes represent editorial context rather than verified growth.",
  };
}
