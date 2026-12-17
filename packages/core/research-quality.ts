import { z } from "zod";
import { researchCategories, researchMaximumAgeDays } from "./research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "./research-audience-community";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchCategory,
  type ResearchTemporalScope,
} from "./research-explorer";
import {
  parseResearchInsight,
  seasonalWindowElapsed,
} from "./research-insight";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const MAX_RESEARCH_QUALITY_SCAN = 1000;

export const CONFIDENCE_TIERS = [
  "HIGH",
  "MEDIUM",
  "LOW",
  "INSUFFICIENT",
] as const;

export type ConfidenceTier = (typeof CONFIDENCE_TIERS)[number];

export interface ResearchQualityFilters {
  category: ResearchCategory | "";
  confidenceTier: ConfidenceTier | "";
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_RESEARCH_QUALITY_FILTERS: ResearchQualityFilters = {
  category: "",
  confidenceTier: "",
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

const optionalCategory = z
  .union([z.literal(""), z.enum(researchCategories)])
  .optional()
  .transform((value) => (value ? value : undefined));

const optionalConfidenceTier = z
  .union([z.literal(""), z.enum(CONFIDENCE_TIERS)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchQualityQuerySchema = z
  .object({
    category: optionalCategory,
    confidenceTier: optionalConfidenceTier,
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

export type ResearchQualityQuery = z.infer<typeof researchQualityQuerySchema>;

export function buildResearchQualityQueryString(
  filters: ResearchQualityFilters,
): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.confidenceTier)
    params.set("confidenceTier", filters.confidenceTier);
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface QualityBreakdown {
  reviewAcceptedScore: number;
  provenanceScore: number;
  recencyScore: number;
  structuredInsightScore: number;
  corroborationScore: number;
}

export interface QualityAssessmentItem {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  eligibleForStrategy: boolean;
  observedDate: string | null;
  ageDays: number | null;
  market: string;
  language: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceKey: string | null;
  topicKey: string | null;
  distinctCorroboratingSources: number;
  hasStructuredInsight: boolean;
  hasAssumptions: boolean;
  qualityScore: number;
  confidenceTier: ConfidenceTier;
  breakdown: QualityBreakdown;
  missingCriteria: string[];
  warnings: string[];
}

export interface CategoryQualitySummary {
  category: ResearchCategory;
  total: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  insufficientCount: number;
  averageQualityScore: number | null;
  distinctSources: number;
}

export interface CorroborationClusterSummary {
  topicKey: string;
  category: ResearchCategory;
  label: string;
  acceptedCurrentCount: number;
  distinctSourceCount: number;
  multiSourceCorroborated: boolean;
  recordIds: string[];
}

export interface ResearchQualityReportResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    category: ResearchCategory | null;
    confidenceTier: ConfidenceTier | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    totalEvaluated: number;
    highConfidenceCount: number;
    mediumConfidenceCount: number;
    lowConfidenceCount: number;
    insufficientConfidenceCount: number;
    averageQualityScore: number | null;
    strategyEligibleCount: number;
    multiSourceCorroboratedTopicsCount: number;
    singleSourceOnlyCount: number;
    distinctSourceCount: number;
  };
  byCategory: CategoryQualitySummary[];
  corroborationClusters: CorroborationClusterSummary[];
  items: QualityAssessmentItem[];
  coverage: {
    totalWorkspaceRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  confidenceBoundaryNotice: string;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function extractInsightMetadata(row: EvaluableResearchRow): {
  valid: boolean;
  hasStructuredInsight: boolean;
  hasAssumptions: boolean;
  topicLabel: string | null;
  missingInsightDetails: string[];
  warnings: string[];
} {
  const missingInsightDetails: string[] = [];
  const warnings: string[] = [];
  if (!row.insight) {
    return {
      valid: true,
      hasStructuredInsight: false,
      hasAssumptions: false,
      topicLabel: null,
      missingInsightDetails: [
        `Add structured ${row.category.toLowerCase()} insight fields to raise evidence precision`,
      ],
      warnings: [],
    };
  }

  let parsed: ReturnType<typeof parseResearchInsight> = null;
  try {
    parsed = parseResearchInsight(row.insight, row.category);
  } catch {
    return {
      valid: false,
      hasStructuredInsight: false,
      hasAssumptions: false,
      topicLabel: null,
      missingInsightDetails: [
        "Fix invalid or category-mismatched structured insight",
      ],
      warnings: ["Structured insight validation failed"],
    };
  }

  if (!parsed) {
    return {
      valid: true,
      hasStructuredInsight: false,
      hasAssumptions: false,
      topicLabel: null,
      missingInsightDetails: [
        `Add structured ${row.category.toLowerCase()} insight fields`,
      ],
      warnings: [],
    };
  }

  const assumptions =
    typeof parsed.assumptions === "string" ? parsed.assumptions.trim() : "";
  const hasAssumptions = assumptions.length > 0;
  if (!hasAssumptions) {
    missingInsightDetails.push("Document analyst assumptions explicitly");
  }

  let topicLabel: string | null = null;
  switch (parsed.kind) {
    case "AUDIENCE":
      topicLabel = parsed.segment || parsed.observedNeed;
      if (!parsed.questions?.length && !parsed.painPoints?.length) {
        warnings.push("No explicit audience questions or pain points recorded");
      }
      break;
    case "COMMUNITY":
      topicLabel = parsed.topic;
      break;
    case "COMPETITOR":
      topicLabel = parsed.contentTheme || parsed.subject;
      break;
    case "SEARCH":
      topicLabel = parsed.query;
      if (!parsed.keywords?.length && !parsed.questions?.length) {
        warnings.push(
          "Search observation has no linked keywords or FAQ questions",
        );
      }
      break;
    case "SEASONAL":
      topicLabel = parsed.eventName;
      if (
        parsed.dateStatus !== "DECLARED" ||
        !parsed.startDate ||
        !parsed.endDate ||
        !parsed.timeZone
      ) {
        missingInsightDetails.push(
          "Confirm exact calendar dates and IANA time zone for SEASONAL insight",
        );
      }
      break;
    case "INDUSTRY":
      topicLabel = parsed.topic || parsed.observedPattern;
      if (!parsed.counterSignals?.length) {
        warnings.push(
          "No counter-signals recorded; potential confirmation bias",
        );
      }
      break;
  }

  return {
    valid: true,
    hasStructuredInsight: true,
    hasAssumptions,
    topicLabel: topicLabel ? scrubPersonalDetails(topicLabel).cleaned : null,
    missingInsightDetails,
    warnings,
  };
}

export function assessResearchQualityRows(params: {
  filters: ResearchQualityReportResponse["filters"];
  now?: Date;
  totalWorkspaceRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
}): ResearchQualityReportResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_RESEARCH_QUALITY_SCAN;

  // Pass 1: evaluate record views, safe sources, and cluster topics for corroboration counting
  const preEvaluated = params.rows.map((row) => {
    const view = evaluateResearchRecordView(row, now);
    const observedIso = toIsoOrNull(view.observedAt);
    const observedDate = observedIso ? observedIso.slice(0, 10) : null;
    const ageDays =
      observedIso !== null
        ? Math.max(
            0,
            Math.floor(
              (now.getTime() - new Date(observedIso).getTime()) / 86400000,
            ),
          )
        : null;
    const scrubbedUrl = scrubHttpsUrlDetailed(view.sourceUrl).url;
    const scrubbedLabel = view.sourceLabel
      ? scrubPersonalDetails(view.sourceLabel.trim()).cleaned
      : null;
    const scrubbedTitle = scrubPersonalDetails(view.title.trim()).cleaned;
    const { sourceKey } = canonicalTrendSourceIdentity(
      scrubbedUrl,
      scrubbedLabel,
    );
    const insightMeta = extractInsightMetadata(row);
    const rawTopic = insightMeta.topicLabel || scrubbedTitle;
    // A display slug loses non-Latin scripts and can merge unrelated long topics.
    const normalizedTopic = rawTopic
      .trim()
      .replace(/\s+/gu, " ")
      .toLowerCase()
      .normalize("NFC");
    const topicKey = normalizedTopic
      ? `${view.category}:${normalizedTopic}`
      : null;

    return {
      row,
      view,
      observedDate,
      ageDays,
      scrubbedUrl,
      scrubbedLabel,
      scrubbedTitle,
      sourceKey,
      insightMeta,
      rawTopic,
      topicKey,
    };
  });

  // Count distinct canonical accepted+current sources per topicKey
  const topicSources = new Map<
    string,
    {
      category: ResearchCategory;
      label: string;
      sources: Set<string>;
      recordIds: string[];
    }
  >();

  for (const item of preEvaluated) {
    if (
      item.topicKey &&
      item.view.reviewStatus === "ACCEPTED" &&
      item.view.freshness === "CURRENT" &&
      item.view.authorizedSource &&
      item.view.eligibleForStrategy &&
      item.scrubbedUrl &&
      item.scrubbedLabel &&
      item.view.temporalScope !== "HISTORICAL" &&
      item.view.temporalScope !== "EXPIRED" &&
      item.sourceKey
    ) {
      const existing = topicSources.get(item.topicKey) ?? {
        category: item.view.category,
        label: item.rawTopic,
        sources: new Set<string>(),
        recordIds: [],
      };
      existing.sources.add(item.sourceKey);
      existing.recordIds.push(item.view.id);
      topicSources.set(item.topicKey, existing);
    }
  }

  // Pass 2: compute quality breakdown, deterministic caps, and missing criteria
  const allItems: QualityAssessmentItem[] = preEvaluated.map((entry) => {
    const {
      row,
      view,
      observedDate,
      ageDays,
      scrubbedUrl,
      scrubbedLabel,
      scrubbedTitle,
      sourceKey,
      insightMeta,
      topicKey,
    } = entry;

    const cluster = topicKey ? topicSources.get(topicKey) : undefined;
    const distinctCorroboratingSources = cluster
      ? cluster.sources.size
      : sourceKey && view.freshness === "CURRENT"
        ? 1
        : 0;

    const missingCriteria: string[] = [];
    const warnings = [...insightMeta.warnings];

    const reviewAcceptedScore = view.reviewStatus === "ACCEPTED" ? 25 : 0;
    if (view.reviewStatus !== "ACCEPTED") {
      missingCriteria.push(
        view.reviewStatus === "REJECTED"
          ? "Record was rejected; revise and re-submit for review"
          : "Complete team review acceptance",
      );
    }

    const hasValidProvenance = Boolean(
      view.authorizedSource && scrubbedUrl && scrubbedLabel,
    );
    const provenanceScore = hasValidProvenance
      ? 20
      : (view.authorizedSource ? 5 : 0) +
        (scrubbedUrl ? 8 : 0) +
        (scrubbedLabel ? 7 : 0);
    if (!view.authorizedSource)
      missingCriteria.push("Confirm source authorization");
    if (!scrubbedUrl) missingCriteria.push("Supply valid HTTPS source URL");
    if (!scrubbedLabel) missingCriteria.push("Supply descriptive source label");

    let recencyScore = 0;
    const activeScope =
      view.temporalScope !== "HISTORICAL" && view.temporalScope !== "EXPIRED";
    let elapsedSeasonal = false;
    if (view.category === "SEASONAL" && row.insight) {
      try {
        elapsedSeasonal = seasonalWindowElapsed(row.insight, now);
      } catch {}
    }

    if (view.freshness === "CURRENT" && activeScope && !elapsedSeasonal) {
      recencyScore = ageDays !== null && ageDays <= 14 ? 20 : 15;
      if (ageDays !== null && ageDays > 20) {
        warnings.push(
          `Approaching ${researchMaximumAgeDays}-day expiry (${ageDays}d old)`,
        );
      }
    } else {
      if (view.temporalScope === "HISTORICAL") {
        missingCriteria.push(
          "Marked HISTORICAL context; cannot support active strategy recommendations",
        );
      } else if (view.temporalScope === "EXPIRED" || elapsedSeasonal) {
        missingCriteria.push(
          "Event or evidence window has expired; record fresh observation",
        );
      } else if (view.freshness === "STALE") {
        missingCriteria.push(
          `Observation exceeds ${researchMaximumAgeDays}-day active window`,
        );
      } else {
        missingCriteria.push("Record valid non-future observation timestamp");
      }
    }

    let structuredInsightScore = 0;
    if (!insightMeta.valid) {
      missingCriteria.push(...insightMeta.missingInsightDetails);
    } else if (insightMeta.hasStructuredInsight) {
      structuredInsightScore =
        insightMeta.hasAssumptions &&
        insightMeta.missingInsightDetails.length === 0
          ? 20
          : insightMeta.hasAssumptions
            ? 14
            : 10;
      missingCriteria.push(...insightMeta.missingInsightDetails);
    } else {
      missingCriteria.push(...insightMeta.missingInsightDetails);
    }

    let corroborationScore = 0;
    if (distinctCorroboratingSources >= 2 && view.reviewStatus === "ACCEPTED") {
      corroborationScore = 15;
    } else if (sourceKey && view.reviewStatus === "ACCEPTED") {
      corroborationScore = 7;
      warnings.push("Backed by a single manual source only (uncorroborated)");
    } else if (sourceKey) {
      corroborationScore = 3;
      warnings.push("Uncorroborated and awaiting review");
    }

    if (view.temporalScope === "EMERGING") {
      warnings.push(
        "EMERGING scope is analyst-entered context, not measured momentum",
      );
    }

    const qualityScore = Math.min(
      100,
      reviewAcceptedScore +
        provenanceScore +
        recencyScore +
        structuredInsightScore +
        corroborationScore,
    );

    let confidenceTier: ConfidenceTier;
    if (!hasValidProvenance || view.freshness === "MISSING") {
      confidenceTier = "INSUFFICIENT";
    } else if (
      view.reviewStatus !== "ACCEPTED" ||
      view.freshness !== "CURRENT" ||
      !activeScope ||
      elapsedSeasonal ||
      !insightMeta.valid
    ) {
      confidenceTier = "LOW";
    } else if (
      qualityScore >= 85 &&
      insightMeta.hasStructuredInsight &&
      insightMeta.hasAssumptions &&
      ageDays !== null &&
      ageDays <= 14 &&
      distinctCorroboratingSources >= 2 &&
      insightMeta.missingInsightDetails.length === 0
    ) {
      confidenceTier = "HIGH";
    } else if (qualityScore >= 60) {
      confidenceTier = "MEDIUM";
    } else {
      confidenceTier = "LOW";
    }

    return {
      id: view.id,
      revision: view.revision,
      title: scrubbedTitle,
      category: view.category,
      temporalScope: view.temporalScope,
      reviewStatus: view.reviewStatus,
      freshness: view.freshness,
      eligibleForStrategy: view.eligibleForStrategy,
      observedDate,
      ageDays,
      market: view.market,
      language: view.language,
      sourceUrl: scrubbedUrl,
      sourceLabel: scrubbedLabel,
      sourceKey,
      topicKey,
      distinctCorroboratingSources,
      hasStructuredInsight: insightMeta.hasStructuredInsight,
      hasAssumptions: insightMeta.hasAssumptions,
      qualityScore,
      confidenceTier,
      breakdown: {
        reviewAcceptedScore,
        provenanceScore,
        recencyScore,
        structuredInsightScore,
        corroborationScore,
      },
      missingCriteria: [...new Set(missingCriteria)],
      warnings: [...new Set(warnings)],
    };
  });

  const filteredItems = params.filters.confidenceTier
    ? allItems.filter(
        (item) => item.confidenceTier === params.filters.confidenceTier,
      )
    : allItems;

  const tierOrder: Record<ConfidenceTier, number> = {
    HIGH: 0,
    MEDIUM: 1,
    LOW: 2,
    INSUFFICIENT: 3,
  };
  filteredItems.sort((a, b) => {
    const td = tierOrder[a.confidenceTier] - tierOrder[b.confidenceTier];
    if (td !== 0) return td;
    if (b.qualityScore !== a.qualityScore) {
      return b.qualityScore - a.qualityScore;
    }
    return b.revision - a.revision;
  });

  const distinctSourcesAll = new Set<string>();
  let scoreSum = 0;
  let highConfidenceCount = 0;
  let mediumConfidenceCount = 0;
  let lowConfidenceCount = 0;
  let insufficientConfidenceCount = 0;
  let strategyEligibleCount = 0;
  let singleSourceOnlyCount = 0;

  for (const item of allItems) {
    scoreSum += item.qualityScore;
    if (item.sourceKey) distinctSourcesAll.add(item.sourceKey);
    if (item.eligibleForStrategy) strategyEligibleCount++;
    if (item.distinctCorroboratingSources <= 1 && item.sourceKey) {
      singleSourceOnlyCount++;
    }
    switch (item.confidenceTier) {
      case "HIGH":
        highConfidenceCount++;
        break;
      case "MEDIUM":
        mediumConfidenceCount++;
        break;
      case "LOW":
        lowConfidenceCount++;
        break;
      case "INSUFFICIENT":
        insufficientConfidenceCount++;
        break;
    }
  }

  const byCategory = summarizeQualityCategories(allItems);

  const corroborationClusters: CorroborationClusterSummary[] = [
    ...topicSources.entries(),
  ]
    .map(([topicKey, entry]) => ({
      topicKey,
      category: entry.category,
      label: entry.label,
      acceptedCurrentCount: entry.recordIds.length,
      distinctSourceCount: entry.sources.size,
      multiSourceCorroborated: entry.sources.size >= 2,
      recordIds: entry.recordIds,
    }))
    .sort((a, b) => {
      if (b.distinctSourceCount !== a.distinctSourceCount) {
        return b.distinctSourceCount - a.distinctSourceCount;
      }
      return b.acceptedCurrentCount - a.acceptedCurrentCount;
    });

  const multiSourceCorroboratedTopicsCount = corroborationClusters.filter(
    (c) => c.multiSourceCorroborated,
  ).length;

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching research records (max ${scanLimit}); older records are excluded.`
    : `Evaluated all ${params.rows.length} matching workspace records (${params.totalWorkspaceRecords} total in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters: params.filters,
    summary: {
      totalEvaluated: allItems.length,
      highConfidenceCount,
      mediumConfidenceCount,
      lowConfidenceCount,
      insufficientConfidenceCount,
      averageQualityScore: allItems.length
        ? Math.round(scoreSum / allItems.length)
        : null,
      strategyEligibleCount,
      multiSourceCorroboratedTopicsCount,
      singleSourceOnlyCount,
      distinctSourceCount: distinctSourcesAll.size,
    },
    byCategory,
    corroborationClusters,
    items: filteredItems,
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    confidenceBoundaryNotice:
      "Confidence tiers and quality scores summarize stored team acceptance, source provenance completeness, observation recency (<30 days), structured insight completeness, and distinct manual sources. They do not verify factual truth, source reachability, or market outcomes.",
  };
}

export function summarizeQualityCategories(
  allItems: QualityAssessmentItem[],
): CategoryQualitySummary[] {
  return researchCategories.map((category) => {
    const catItems = allItems.filter((item) => item.category === category);
    const sources = new Set(
      catItems.map((item) => item.sourceKey).filter(Boolean) as string[],
    );
    const catScore = catItems.reduce((acc, item) => acc + item.qualityScore, 0);
    return {
      category,
      total: catItems.length,
      highCount: catItems.filter((i) => i.confidenceTier === "HIGH").length,
      mediumCount: catItems.filter((i) => i.confidenceTier === "MEDIUM").length,
      lowCount: catItems.filter((i) => i.confidenceTier === "LOW").length,
      insufficientCount: catItems.filter(
        (i) => i.confidenceTier === "INSUFFICIENT",
      ).length,
      averageQualityScore: catItems.length
        ? Math.round(catScore / catItems.length)
        : null,
      distinctSources: sources.size,
    };
  });
}
