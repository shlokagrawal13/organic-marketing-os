import { z } from "zod";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchTemporalScope,
} from "./research-explorer";
import { searchIntents } from "./research-insight";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const SEARCH_INTENTS = searchIntents;
export type SearchIntentType = (typeof SEARCH_INTENTS)[number];

export const MAX_SEARCH_PLANNER_SCAN = 1000;

export interface ResearchSearchPlannerFilters {
  intent: SearchIntentType | "";
  query: string;
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_SEARCH_PLANNER_FILTERS: ResearchSearchPlannerFilters = {
  intent: "",
  query: "",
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

const optionalIntent = z
  .union([z.literal(""), z.enum(SEARCH_INTENTS)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchSearchPlannerQuerySchema = z
  .object({
    intent: optionalIntent,
    query: optionalTrimmedText(200),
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

export type ResearchSearchPlannerQuery = z.infer<
  typeof researchSearchPlannerQuerySchema
>;

export function buildSearchPlannerQueryString(
  filters: ResearchSearchPlannerFilters,
): string {
  const params = new URLSearchParams();
  if (filters.intent) params.set("intent", filters.intent);
  if (filters.query.trim()) params.set("query", filters.query.trim());
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export type SearchIsolationBucket =
  "PLANNABLE" | "UNREVIEWED_OR_REJECTED" | "HISTORICAL" | "STALE_OR_INCOMPLETE";

export interface SearchObservationItem {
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
  summary: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceKey: string | null;
  sourceDisplay: string | null;
  structuredInsightPresent: boolean;
  query: string | null;
  intent: SearchIntentType | null;
  keywords: string[];
  questions: string[];
  answerAngle: string | null;
  assumptions: string | null;
  missingFields: string[];
  eligibilityBucket: SearchIsolationBucket;
  exclusionReasons: string[];
}

export interface SearchIntentSummary {
  intent: SearchIntentType;
  observationCount: number;
  distinctQueryCount: number;
  distinctSourceCount: number;
}

export interface SearchQueryPlanGroup {
  groupKey: string;
  intent: SearchIntentType | null;
  queryLabel: string;
  structured: boolean;
  observationCount: number;
  distinctSourceCount: number;
  latestObservedDate: string | null;
  keywords: string[];
  questions: string[];
  answerAngles: string[];
  assumptions: string[];
  missingFields: string[];
  suggestedTitleSeed: string;
  suggestedDescriptionSeed: string;
  suggestedOutlinePoints: string[];
  coverageChecklist: Array<{
    id: string;
    label: string;
    satisfied: boolean;
    detail: string;
  }>;
  evidenceItems: SearchObservationItem[];
}

export interface SearchFaqOpportunity {
  id: string;
  question: string;
  intent: SearchIntentType | null;
  queryLabel: string;
  answerAngle: string | null;
  assumptions: string | null;
  recordId: string;
  revision: number;
  recordTitle: string;
  observedDate: string | null;
  sourceUrl: string | null;
  sourceLabel: string | null;
  suggestionLabel: string;
}

export interface ResearchSearchPlannerResponse {
  readOnly: true;
  checkedAt: string;
  viewerUserId?: string | null;
  filters: {
    intent: SearchIntentType | null;
    query: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    reviewedSearchObservationCount: number;
    structuredObservationCount: number;
    unstructuredAcceptedCount: number;
    distinctQueryGroupCount: number;
    distinctSourceCount: number;
    faqOpportunityCount: number;
    isolatedCount: number;
  };
  byIntent: SearchIntentSummary[];
  queryGroups: SearchQueryPlanGroup[];
  faqOpportunities: SearchFaqOpportunity[];
  unstructuredAccepted: SearchObservationItem[];
  isolated: {
    unreviewedOrRejected: SearchObservationItem[];
    historical: SearchObservationItem[];
    staleOrIncomplete: SearchObservationItem[];
  };
  coverage: {
    totalWorkspaceRecords: number;
    totalSearchRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  interpretationBoundary: string;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function classifySearchRecord(
  record: EvaluableResearchRow,
  now = new Date(),
): SearchObservationItem | null {
  if (record.category !== "SEARCH") return null;
  const view = evaluateResearchRecordView(record, now);
  const observedIso = toIsoOrNull(view.observedAt);
  const observedDate = observedIso ? observedIso.slice(0, 10) : null;
  const { sourceKey, sourceDisplay } = canonicalTrendSourceIdentity(
    view.sourceUrl,
    view.sourceLabel,
  );

  const insightObj =
    view.insight &&
    typeof view.insight === "object" &&
    (view.insight as Record<string, unknown>).kind === "SEARCH"
      ? (view.insight as Record<string, unknown>)
      : null;

  const query =
    typeof insightObj?.query === "string" && insightObj.query.trim()
      ? insightObj.query.trim()
      : null;
  const intent =
    typeof insightObj?.intent === "string" &&
    (SEARCH_INTENTS as readonly string[]).includes(insightObj.intent)
      ? (insightObj.intent as SearchIntentType)
      : null;
  const keywords = cleanStringArray(insightObj?.keywords);
  const questions = cleanStringArray(insightObj?.questions);
  const answerAngle =
    typeof insightObj?.answerAngle === "string" && insightObj.answerAngle.trim()
      ? insightObj.answerAngle.trim()
      : null;
  const assumptions =
    typeof insightObj?.assumptions === "string" && insightObj.assumptions.trim()
      ? insightObj.assumptions.trim()
      : null;

  const missingFields: string[] = [];
  if (!view.sourceUrl) missingFields.push("HTTPS source URL missing");
  if (!view.sourceLabel) missingFields.push("Source label missing");
  if (!observedDate) missingFields.push("Observed date missing");
  if (!insightObj) {
    missingFields.push(
      "Structured SEARCH insight missing (query, intent, keywords, questions, answerAngle, assumptions)",
    );
  } else {
    if (!query) missingFields.push("Search query missing");
    if (!intent) missingFields.push("Search intent missing");
    if (keywords.length === 0) missingFields.push("Keywords missing");
    if (questions.length === 0) missingFields.push("Questions missing");
    if (!answerAngle) missingFields.push("Answer angle missing");
    if (!assumptions) missingFields.push("Assumptions missing");
  }

  const exclusionReasons: string[] = [];
  if (view.reviewStatus === "UNREVIEWED") {
    exclusionReasons.push(
      "Unreviewed SEARCH observation cannot populate approved answer plans.",
    );
  } else if (view.reviewStatus === "REJECTED") {
    exclusionReasons.push(
      "Rejected SEARCH observation is excluded from answer planning.",
    );
  }
  if (view.temporalScope === "HISTORICAL") {
    exclusionReasons.push(
      "Historical context evidence is isolated from active answer planning.",
    );
  }
  if (view.temporalScope === "EXPIRED") {
    exclusionReasons.push(
      "Expired observation is isolated from active answer planning.",
    );
  }
  if (view.freshness !== "CURRENT") {
    exclusionReasons.push(view.freshnessReason);
  }
  if (view.insightIssue) {
    exclusionReasons.push(view.insightIssue);
  }

  const plannable =
    view.authorizedSource &&
    view.reviewStatus === "ACCEPTED" &&
    view.freshness === "CURRENT" &&
    view.temporalScope !== "HISTORICAL" &&
    view.temporalScope !== "EXPIRED" &&
    !view.insightIssue;

  let eligibilityBucket: SearchIsolationBucket;
  if (plannable) {
    eligibilityBucket = "PLANNABLE";
  } else if (
    view.reviewStatus === "UNREVIEWED" ||
    view.reviewStatus === "REJECTED"
  ) {
    eligibilityBucket = "UNREVIEWED_OR_REJECTED";
  } else if (view.temporalScope === "HISTORICAL") {
    eligibilityBucket = "HISTORICAL";
  } else {
    eligibilityBucket = "STALE_OR_INCOMPLETE";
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
    updatedAt: toIsoOrNull(view.updatedAt) ?? now.toISOString(),
    market: view.market,
    language: view.language,
    summary: view.summary,
    sourceUrl: view.sourceUrl,
    sourceLabel: view.sourceLabel,
    sourceKey,
    sourceDisplay,
    structuredInsightPresent: Boolean(insightObj),
    query,
    intent,
    keywords,
    questions,
    answerAngle,
    assumptions,
    missingFields,
    eligibilityBucket,
    exclusionReasons,
  };
}

function sortSearchItems(
  items: SearchObservationItem[],
): SearchObservationItem[] {
  return [...items].sort((a, b) => {
    const obsA = a.observedAt ?? "";
    const obsB = b.observedAt ?? "";
    if (obsA !== obsB) return obsB.localeCompare(obsA);
    if (a.updatedAt !== b.updatedAt)
      return b.updatedAt.localeCompare(a.updatedAt);
    return b.id.localeCompare(a.id);
  });
}

function matchesQueryText(
  item: SearchObservationItem,
  q: string | null,
): boolean {
  if (!q) return true;
  const lower = q.toLowerCase();
  return (
    (item.query && item.query.toLowerCase().includes(lower)) ||
    item.title.toLowerCase().includes(lower) ||
    item.keywords.some((kw) => kw.toLowerCase().includes(lower)) ||
    item.questions.some((question) => question.toLowerCase().includes(lower))
  );
}

export function buildSearchPlannerReport(params: {
  filters: {
    intent: SearchIntentType | null;
    query: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  now?: Date;
  totalWorkspaceRecords: number;
  totalSearchRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  viewerUserId?: string | null;
  rows: EvaluableResearchRow[];
}): ResearchSearchPlannerResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_SEARCH_PLANNER_SCAN;
  const { filters } = params;

  const classified = params.rows
    .map((row) => classifySearchRecord(row, now))
    .filter((item): item is SearchObservationItem => item !== null)
    .filter(
      (item) =>
        (!filters.intent || item.intent === filters.intent) &&
        matchesQueryText(item, filters.query),
    );

  const plannable: SearchObservationItem[] = [];
  const unreviewedOrRejected: SearchObservationItem[] = [];
  const historical: SearchObservationItem[] = [];
  const staleOrIncomplete: SearchObservationItem[] = [];

  for (const item of classified) {
    switch (item.eligibilityBucket) {
      case "PLANNABLE":
        plannable.push(item);
        break;
      case "UNREVIEWED_OR_REJECTED":
        unreviewedOrRejected.push(item);
        break;
      case "HISTORICAL":
        historical.push(item);
        break;
      case "STALE_OR_INCOMPLETE":
        staleOrIncomplete.push(item);
        break;
    }
  }

  const structuredPlannable: SearchObservationItem[] = [];
  const unstructuredAccepted: SearchObservationItem[] = [];
  for (const item of plannable) {
    if (item.structuredInsightPresent && item.query && item.intent) {
      structuredPlannable.push(item);
    } else {
      unstructuredAccepted.push(item);
    }
  }

  const distinctSources = new Set<string>();
  const groupMap = new Map<string, SearchObservationItem[]>();
  const faqOpportunities: SearchFaqOpportunity[] = [];

  for (const item of plannable) {
    if (item.sourceKey) distinctSources.add(item.sourceKey);
  }

  for (const item of structuredPlannable) {
    const queryLabel = item.query!;
    const intent = item.intent!;
    const key = `${intent}::${queryLabel.toLowerCase()}`;
    const existing = groupMap.get(key) ?? [];
    existing.push(item);
    groupMap.set(key, existing);

    item.questions.forEach((question, qIdx) => {
      faqOpportunities.push({
        id: `${item.id}:q:${qIdx}`,
        question,
        intent,
        queryLabel,
        answerAngle: item.answerAngle,
        assumptions: item.assumptions,
        recordId: item.id,
        revision: item.revision,
        recordTitle: item.title,
        observedDate: item.observedDate,
        sourceUrl: item.sourceUrl,
        sourceLabel: item.sourceLabel,
        suggestionLabel:
          "Suggested FAQ from stored question field (manual review required; not search volume data)",
      });
    });
  }

  const queryGroups: SearchQueryPlanGroup[] = [...groupMap.entries()]
    .map(([groupKey, rawItems]) => {
      const items = sortSearchItems(rawItems);
      const first = items[0]!;
      const kwSeen = new Set<string>();
      const keywords: string[] = [];
      const qSeen = new Set<string>();
      const questions: string[] = [];
      const angleSeen = new Set<string>();
      const answerAngles: string[] = [];
      const assumpSeen = new Set<string>();
      const assumptions: string[] = [];
      const missingSeen = new Set<string>();
      const srcKeys = new Set<string>();
      const dates: string[] = [];

      for (const item of items) {
        if (item.sourceKey) srcKeys.add(item.sourceKey);
        if (item.observedDate) dates.push(item.observedDate);
        for (const kw of item.keywords) {
          const lk = kw.toLowerCase();
          if (!kwSeen.has(lk)) {
            kwSeen.add(lk);
            keywords.push(kw);
          }
        }
        for (const q of item.questions) {
          const lq = q.toLowerCase();
          if (!qSeen.has(lq)) {
            qSeen.add(lq);
            questions.push(q);
          }
        }
        if (item.answerAngle && !angleSeen.has(item.answerAngle)) {
          angleSeen.add(item.answerAngle);
          answerAngles.push(item.answerAngle);
        }
        if (item.assumptions && !assumpSeen.has(item.assumptions)) {
          assumpSeen.add(item.assumptions);
          assumptions.push(item.assumptions);
        }
        for (const m of item.missingFields) missingSeen.add(m);
      }

      dates.sort();
      const intentLabel =
        first.intent!.slice(0, 1) + first.intent!.slice(1).toLowerCase();
      const suggestedTitleSeed =
        `${first.query!} — ${intentLabel} Answer Guide`.slice(0, 60);
      const primaryAngle = answerAngles[0] ?? first.summary;
      const suggestedDescriptionSeed = primaryAngle.slice(0, 155);

      const suggestedOutlinePoints = [
        `Direct answer section (${intentLabel} intent): ${primaryAngle}`,
        ...questions.map((q) => `FAQ / section heading: ${q}`),
        ...(keywords.length > 0
          ? [`Stored topic terminology: ${keywords.join(", ")}`]
          : []),
      ];

      const coverageChecklist = [
        {
          id: "query-intent",
          label: "Reviewed query and intent recorded",
          satisfied: Boolean(first.query && first.intent),
          detail: `${first.query} (${intentLabel})`,
        },
        {
          id: "keywords-present",
          label: "Stored keyword terms linked",
          satisfied: keywords.length > 0,
          detail:
            keywords.length > 0
              ? `${keywords.length} stored terms`
              : "No stored keywords",
        },
        {
          id: "questions-present",
          label: "FAQ questions captured in evidence",
          satisfied: questions.length > 0,
          detail:
            questions.length > 0
              ? `${questions.length} evidence-linked questions`
              : "No stored FAQ questions",
        },
        {
          id: "answer-angle",
          label: "Answer angle and assumptions documented",
          satisfied: answerAngles.length > 0 && assumptions.length > 0,
          detail:
            answerAngles.length > 0
              ? "Answer angle documented with analyst assumptions"
              : "Missing answer angle or assumptions",
        },
        {
          id: "fresh-sources",
          label: "Accepted current sources within 30-day window",
          satisfied: srcKeys.size > 0 && missingSeen.size === 0,
          detail: `${srcKeys.size} distinct ${srcKeys.size === 1 ? "source" : "sources"}`,
        },
      ];

      return {
        groupKey,
        intent: first.intent,
        queryLabel: first.query!,
        structured: true,
        observationCount: items.length,
        distinctSourceCount: srcKeys.size,
        latestObservedDate: dates[dates.length - 1] ?? null,
        keywords,
        questions,
        answerAngles,
        assumptions,
        missingFields: [...missingSeen],
        suggestedTitleSeed,
        suggestedDescriptionSeed,
        suggestedOutlinePoints,
        coverageChecklist,
        evidenceItems: items,
      };
    })
    .sort((a, b) => {
      if (a.observationCount !== b.observationCount) {
        return b.observationCount - a.observationCount;
      }
      return a.queryLabel.localeCompare(b.queryLabel);
    });

  const byIntent: SearchIntentSummary[] = SEARCH_INTENTS.map((intent) => {
    const items = structuredPlannable.filter((item) => item.intent === intent);
    const qSet = new Set(items.map((item) => item.query!.toLowerCase()));
    const sSet = new Set(
      items.map((item) => item.sourceKey).filter(Boolean) as string[],
    );
    return {
      intent,
      observationCount: items.length,
      distinctQueryCount: qSet.size,
      distinctSourceCount: sSet.size,
    };
  });

  const isolatedCount =
    unreviewedOrRejected.length + historical.length + staleOrIncomplete.length;

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching SEARCH records (max ${scanLimit}); older SEARCH records are excluded.`
    : `Evaluated all ${params.rows.length} matching SEARCH records (${params.totalSearchRecords} total SEARCH records in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    ...(params.viewerUserId !== undefined
      ? { viewerUserId: params.viewerUserId }
      : {}),
    filters,
    summary: {
      reviewedSearchObservationCount: plannable.length,
      structuredObservationCount: structuredPlannable.length,
      unstructuredAcceptedCount: unstructuredAccepted.length,
      distinctQueryGroupCount: queryGroups.length,
      distinctSourceCount: distinctSources.size,
      faqOpportunityCount: faqOpportunities.length,
      isolatedCount,
    },
    byIntent,
    queryGroups,
    faqOpportunities,
    unstructuredAccepted: sortSearchItems(unstructuredAccepted),
    isolated: {
      unreviewedOrRejected: sortSearchItems(unreviewedOrRejected),
      historical: sortSearchItems(historical),
      staleOrIncomplete: sortSearchItems(staleOrIncomplete),
    },
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalSearchRecords: params.totalSearchRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    interpretationBoundary:
      "Search & answer suggestions are assembled strictly from reviewed workspace SEARCH records and stored fields. No live keyword search volume, ranking telemetry, AI copy generation, or auto-publishing occurs.",
  };
}
