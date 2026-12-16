import { z } from "zod";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchTemporalScope,
} from "./research-explorer";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const MAX_COMPETITOR_COMPARISON_SCAN = 1000;

export interface ResearchCompetitorFilters {
  subject: string;
  theme: string;
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_COMPETITOR_FILTERS: ResearchCompetitorFilters = {
  subject: "",
  theme: "",
  market: "",
  language: "",
  observedFrom: "",
  observedTo: "",
};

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

export const researchCompetitorQuerySchema = z
  .object({
    subject: optionalTrimmedText(160),
    theme: optionalTrimmedText(300),
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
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

export type ResearchCompetitorQuery = z.infer<
  typeof researchCompetitorQuerySchema
>;

export function buildCompetitorComparisonQueryString(
  filters: ResearchCompetitorFilters,
): string {
  const params = new URLSearchParams();
  if (filters.subject.trim()) params.set("subject", filters.subject.trim());
  if (filters.theme.trim()) params.set("theme", filters.theme.trim());
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export type CompetitorIsolationBucket =
  | "COMPARABLE"
  | "UNREVIEWED_OR_REJECTED"
  | "UNAUTHORIZED_OR_INCOMPLETE"
  | "HISTORICAL"
  | "STALE_OR_EXPIRED";

export interface CompetitorObservationItem {
  id: string;
  revision: number;
  title: string;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  freshnessReason: string;
  observedAt: string | null;
  observedDate: string | null;
  updatedAt: string;
  market: string;
  language: string;
  authorizedSource: boolean;
  /** Recorded factual observation metadata & team summary */
  facts: {
    summary: string;
    sourceUrl: string | null;
    sourceLabel: string | null;
    sourceKey: string | null;
    sourceDisplay: string | null;
  };
  /** Analyst interpretation fields separated strictly from recorded facts */
  interpretation: {
    structuredInsightPresent: boolean;
    subject: string | null;
    contentTheme: string | null;
    format: string | null;
    positioning: string | null;
    opportunity: string | null;
    differentiation: string | null;
    assumptions: string | null;
  };
  missingFields: string[];
  subjectGroupLabel: string;
  themeGroupLabel: string;
  eligibilityBucket: CompetitorIsolationBucket;
  exclusionReasons: string[];
}

export interface CompetitorSubjectColumn {
  subjectLabel: string;
  observationCount: number;
  distinctSourceCount: number;
  latestObservedDate: string | null;
  earliestObservedDate: string | null;
  themes: string[];
  formats: string[];
  recordsWithMissingFields: number;
  observations: CompetitorObservationItem[];
}

export interface CompetitorThemeComparisonRow {
  themeLabel: string;
  subjects: Array<{
    subjectLabel: string;
    observationCount: number;
    distinctSourceCount: number;
    latestObservedDate: string | null;
    differentiations: string[];
    opportunities: string[];
    formats: string[];
    missingFieldWarnings: string[];
    recordIds: string[];
  }>;
  totalObservations: number;
}

export interface ResearchCompetitorComparisonResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    subject: string | null;
    theme: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    comparableObservationCount: number;
    subjectCount: number;
    themeCount: number;
    distinctSourceCount: number;
    comparableRecordsWithMissingFields: number;
    isolatedCount: number;
  };
  subjects: CompetitorSubjectColumn[];
  themeMatrix: CompetitorThemeComparisonRow[];
  isolated: {
    unreviewedOrRejected: CompetitorObservationItem[];
    unauthorizedOrIncomplete: CompetitorObservationItem[];
    historical: CompetitorObservationItem[];
    staleOrExpired: CompetitorObservationItem[];
  };
  coverage: {
    totalWorkspaceRecords: number;
    totalCompetitorRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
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

function cleanOptionalField(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function classifyCompetitorRecord(
  record: EvaluableResearchRow,
  now = new Date(),
): CompetitorObservationItem | null {
  if (record.category !== "COMPETITOR") return null;
  const view = evaluateResearchRecordView(record, now);
  const observedIso = toIsoStringOrNull(view.observedAt);
  const observedDate = observedIso ? observedIso.slice(0, 10) : null;
  const { sourceKey, sourceDisplay } = canonicalTrendSourceIdentity(
    view.sourceUrl,
    view.sourceLabel,
  );

  const insightObj =
    view.insight &&
    typeof view.insight === "object" &&
    (view.insight as Record<string, unknown>).kind === "COMPETITOR"
      ? (view.insight as Record<string, unknown>)
      : null;

  const subject = cleanOptionalField(insightObj?.subject);
  const contentTheme = cleanOptionalField(insightObj?.contentTheme);
  const format = cleanOptionalField(insightObj?.format);
  const positioning = cleanOptionalField(insightObj?.positioning);
  const opportunity = cleanOptionalField(insightObj?.opportunity);
  const differentiation = cleanOptionalField(insightObj?.differentiation);
  const assumptions = cleanOptionalField(insightObj?.assumptions);

  const missingFields: string[] = [];
  if (!view.authorizedSource) {
    missingFields.push("Source authorization acknowledgment missing");
  }
  if (!view.sourceUrl) {
    missingFields.push("HTTPS source URL missing");
  }
  if (!view.sourceLabel) {
    missingFields.push("Source label missing");
  }
  if (!observedDate) {
    missingFields.push("Observed date missing");
  }
  if (!insightObj) {
    missingFields.push(
      "Structured competitor insight missing (subject, theme, format, positioning, opportunity, differentiation, assumptions)",
    );
  } else {
    if (!subject) missingFields.push("Subject missing");
    if (!contentTheme) missingFields.push("Content theme missing");
    if (!format) missingFields.push("Format missing");
    if (!positioning) missingFields.push("Positioning summary missing");
    if (!opportunity) missingFields.push("Opportunity missing");
    if (!differentiation) missingFields.push("Differentiation angle missing");
    if (!assumptions) missingFields.push("Assumptions missing");
  }

  const exclusionReasons: string[] = [];
  if (view.reviewStatus === "UNREVIEWED") {
    exclusionReasons.push("Unreviewed observation is isolated until accepted.");
  } else if (view.reviewStatus === "REJECTED") {
    exclusionReasons.push(
      "Rejected observation is excluded from competitor comparison.",
    );
  }
  if (!view.authorizedSource) {
    exclusionReasons.push("Source is not marked authorized.");
  }
  if (view.temporalScope === "HISTORICAL") {
    exclusionReasons.push(
      "Historical context observation is isolated from current competitor comparison.",
    );
  }
  if (view.temporalScope === "EXPIRED") {
    exclusionReasons.push(
      "Expired observation is isolated from active competitor comparison.",
    );
  }
  if (view.freshness !== "CURRENT") {
    exclusionReasons.push(view.freshnessReason);
  }
  if (view.insightIssue) {
    exclusionReasons.push(view.insightIssue);
  }

  const comparable =
    view.authorizedSource &&
    view.reviewStatus === "ACCEPTED" &&
    view.freshness === "CURRENT" &&
    view.temporalScope !== "HISTORICAL" &&
    view.temporalScope !== "EXPIRED" &&
    !view.insightIssue;

  let eligibilityBucket: CompetitorIsolationBucket;
  if (comparable) {
    eligibilityBucket = "COMPARABLE";
  } else if (
    view.reviewStatus === "UNREVIEWED" ||
    view.reviewStatus === "REJECTED"
  ) {
    eligibilityBucket = "UNREVIEWED_OR_REJECTED";
  } else if (!view.authorizedSource || view.freshness === "MISSING") {
    eligibilityBucket = "UNAUTHORIZED_OR_INCOMPLETE";
  } else if (view.temporalScope === "HISTORICAL") {
    eligibilityBucket = "HISTORICAL";
  } else {
    eligibilityBucket = "STALE_OR_EXPIRED";
  }

  return {
    id: view.id,
    revision: view.revision,
    title: view.title,
    temporalScope: view.temporalScope,
    reviewStatus: view.reviewStatus,
    freshness: view.freshness,
    freshnessReason: view.freshnessReason,
    observedAt: observedIso,
    observedDate,
    updatedAt: toIsoStringOrNull(view.updatedAt) ?? now.toISOString(),
    market: view.market,
    language: view.language,
    authorizedSource: view.authorizedSource,
    facts: {
      summary: view.summary,
      sourceUrl: view.sourceUrl,
      sourceLabel: view.sourceLabel,
      sourceKey,
      sourceDisplay,
    },
    interpretation: {
      structuredInsightPresent: Boolean(insightObj),
      subject,
      contentTheme,
      format,
      positioning,
      opportunity,
      differentiation,
      assumptions,
    },
    missingFields,
    subjectGroupLabel: subject ?? "Missing subject (unstructured record)",
    themeGroupLabel: contentTheme ?? "Missing theme (unstructured record)",
    eligibilityBucket,
    exclusionReasons,
  };
}

function sortCompetitorItems(
  items: CompetitorObservationItem[],
): CompetitorObservationItem[] {
  return [...items].sort((a, b) => {
    const obsA = a.observedAt ?? "";
    const obsB = b.observedAt ?? "";
    if (obsA !== obsB) return obsB.localeCompare(obsA);
    if (a.updatedAt !== b.updatedAt)
      return b.updatedAt.localeCompare(a.updatedAt);
    return b.id.localeCompare(a.id);
  });
}

function matchesSubstringFilter(
  candidate: string | null,
  query: string | null,
): boolean {
  if (!query) return true;
  if (!candidate) return false;
  return candidate.toLowerCase().includes(query.toLowerCase());
}

export function buildCompetitorComparisonReport(params: {
  filters: {
    subject: string | null;
    theme: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  now?: Date;
  totalWorkspaceRecords: number;
  totalCompetitorRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
}): ResearchCompetitorComparisonResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_COMPETITOR_COMPARISON_SCAN;
  const { filters } = params;

  const classified = params.rows
    .map((row) => classifyCompetitorRecord(row, now))
    .filter((item): item is CompetitorObservationItem => item !== null)
    .filter(
      (item) =>
        matchesSubstringFilter(item.interpretation.subject, filters.subject) &&
        matchesSubstringFilter(item.interpretation.contentTheme, filters.theme),
    );

  const comparable: CompetitorObservationItem[] = [];
  const unreviewedOrRejected: CompetitorObservationItem[] = [];
  const unauthorizedOrIncomplete: CompetitorObservationItem[] = [];
  const historical: CompetitorObservationItem[] = [];
  const staleOrExpired: CompetitorObservationItem[] = [];

  for (const item of classified) {
    switch (item.eligibilityBucket) {
      case "COMPARABLE":
        comparable.push(item);
        break;
      case "UNREVIEWED_OR_REJECTED":
        unreviewedOrRejected.push(item);
        break;
      case "UNAUTHORIZED_OR_INCOMPLETE":
        unauthorizedOrIncomplete.push(item);
        break;
      case "HISTORICAL":
        historical.push(item);
        break;
      case "STALE_OR_EXPIRED":
        staleOrExpired.push(item);
        break;
    }
  }

  const subjectMap = new Map<string, CompetitorObservationItem[]>();
  const distinctSources = new Set<string>();
  let comparableRecordsWithMissingFields = 0;

  for (const item of comparable) {
    if (item.facts.sourceKey) distinctSources.add(item.facts.sourceKey);
    if (item.missingFields.length > 0) comparableRecordsWithMissingFields++;
    const key = item.subjectGroupLabel.toLowerCase();
    const list = subjectMap.get(key) ?? [];
    list.push(item);
    subjectMap.set(key, list);
  }

  const subjects: CompetitorSubjectColumn[] = [...subjectMap.values()]
    .map((obsList) => {
      const sortedObs = sortCompetitorItems(obsList);
      const subjectLabel = sortedObs[0]!.subjectGroupLabel;
      const srcKeys = new Set<string>();
      const themes = new Set<string>();
      const formats = new Set<string>();
      const dates: string[] = [];
      let recordsWithMissingFields = 0;

      for (const item of sortedObs) {
        if (item.facts.sourceKey) srcKeys.add(item.facts.sourceKey);
        if (item.interpretation.contentTheme)
          themes.add(item.interpretation.contentTheme);
        if (item.interpretation.format) formats.add(item.interpretation.format);
        if (item.observedDate) dates.push(item.observedDate);
        if (item.missingFields.length > 0) recordsWithMissingFields++;
      }

      dates.sort();
      return {
        subjectLabel,
        observationCount: sortedObs.length,
        distinctSourceCount: srcKeys.size,
        earliestObservedDate: dates[0] ?? null,
        latestObservedDate: dates[dates.length - 1] ?? null,
        themes: [...themes].sort((a, b) => a.localeCompare(b)),
        formats: [...formats].sort((a, b) => a.localeCompare(b)),
        recordsWithMissingFields,
        observations: sortedObs,
      };
    })
    .sort((a, b) => {
      if (a.observationCount !== b.observationCount) {
        return b.observationCount - a.observationCount;
      }
      return a.subjectLabel.localeCompare(b.subjectLabel);
    });

  const themeMap = new Map<
    string,
    { themeLabel: string; bySub: Map<string, CompetitorObservationItem[]> }
  >();
  for (const item of comparable) {
    const themeKey = item.themeGroupLabel.toLowerCase();
    const entry = themeMap.get(themeKey) ?? {
      themeLabel: item.themeGroupLabel,
      bySub: new Map<string, CompetitorObservationItem[]>(),
    };
    const subKey = item.subjectGroupLabel.toLowerCase();
    const subItems = entry.bySub.get(subKey) ?? [];
    subItems.push(item);
    entry.bySub.set(subKey, subItems);
    themeMap.set(themeKey, entry);
  }

  const themeMatrix: CompetitorThemeComparisonRow[] = [...themeMap.values()]
    .map((entry) => {
      const subjectCells = [...entry.bySub.values()]
        .map((obsList) => {
          const sorted = sortCompetitorItems(obsList);
          const diffSet = new Set<string>();
          const oppSet = new Set<string>();
          const fmtSet = new Set<string>();
          const warnSet = new Set<string>();
          const srcSet = new Set<string>();
          const dates: string[] = [];

          for (const obs of sorted) {
            if (obs.facts.sourceKey) srcSet.add(obs.facts.sourceKey);
            if (obs.observedDate) dates.push(obs.observedDate);
            if (obs.interpretation.differentiation)
              diffSet.add(obs.interpretation.differentiation);
            if (obs.interpretation.opportunity)
              oppSet.add(obs.interpretation.opportunity);
            if (obs.interpretation.format)
              fmtSet.add(obs.interpretation.format);
            for (const w of obs.missingFields) warnSet.add(w);
          }
          dates.sort();
          return {
            subjectLabel: sorted[0]!.subjectGroupLabel,
            observationCount: sorted.length,
            distinctSourceCount: srcSet.size,
            latestObservedDate: dates[dates.length - 1] ?? null,
            differentiations: [...diffSet],
            opportunities: [...oppSet],
            formats: [...fmtSet],
            missingFieldWarnings: [...warnSet],
            recordIds: sorted.map((item) => item.id),
          };
        })
        .sort((a, b) => a.subjectLabel.localeCompare(b.subjectLabel));

      const totalObservations = subjectCells.reduce(
        (acc, cell) => acc + cell.observationCount,
        0,
      );

      return {
        themeLabel: entry.themeLabel,
        subjects: subjectCells,
        totalObservations,
      };
    })
    .sort((a, b) => {
      if (a.totalObservations !== b.totalObservations) {
        return b.totalObservations - a.totalObservations;
      }
      return a.themeLabel.localeCompare(b.themeLabel);
    });

  const isolatedCount =
    unreviewedOrRejected.length +
    unauthorizedOrIncomplete.length +
    historical.length +
    staleOrExpired.length;

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching Competitor records (max ${scanLimit}); older Competitor records are excluded.`
    : `Evaluated all ${params.rows.length} matching Competitor records (${params.totalCompetitorRecords} Competitor records in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters,
    summary: {
      comparableObservationCount: comparable.length,
      subjectCount: subjects.length,
      themeCount: themeMatrix.length,
      distinctSourceCount: distinctSources.size,
      comparableRecordsWithMissingFields,
      isolatedCount,
    },
    subjects,
    themeMatrix,
    isolated: {
      unreviewedOrRejected: sortCompetitorItems(unreviewedOrRejected),
      unauthorizedOrIncomplete: sortCompetitorItems(unauthorizedOrIncomplete),
      historical: sortCompetitorItems(historical),
      staleOrExpired: sortCompetitorItems(staleOrExpired),
    },
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalCompetitorRecords: params.totalCompetitorRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    interpretationBoundary:
      "Competitor comparison separates manually recorded facts (source URL, observation date, team summary) from analyst interpretation (positioning, opportunity, differentiation). Missing fields remain explicit; engagement metrics and competitor copy templates are never invented.",
  };
}
