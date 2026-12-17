import { z } from "zod";
import { researchCategories } from "./research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "./research-audience-community";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchCategory,
} from "./research-explorer";
import {
  parseResearchInsight,
  seasonalWindowElapsed,
} from "./research-insight";
import {
  assessResearchQualityRows,
  type ConfidenceTier,
} from "./research-quality";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const MAX_STRATEGY_INSIGHTS_SCAN = 1000;

export type CategoryReadinessStatus =
  "READY_CORROBORATED" | "SINGLE_SOURCE_ONLY" | "GAP_NO_ACTIVE_EVIDENCE";

export interface ResearchStrategyInsightsFilters {
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_STRATEGY_INSIGHTS_FILTERS: ResearchStrategyInsightsFilters =
  {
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

export const researchStrategyInsightsQuerySchema = z
  .object({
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

export type ResearchStrategyInsightsQuery = z.infer<
  typeof researchStrategyInsightsQuerySchema
>;

export function buildStrategyInsightsQueryString(
  filters: ResearchStrategyInsightsFilters,
): string {
  const params = new URLSearchParams();
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface CategoryComparisonRow {
  category: ResearchCategory;
  activeAcceptedCount: number;
  excludedOrUnreviewedCount: number;
  distinctManualSources: number;
  highestConfidenceTier: ConfidenceTier | null;
  averageQualityScore: number | null;
  readiness: CategoryReadinessStatus;
}

export interface MarketComparisonRow {
  market: string;
  activeAcceptedCount: number;
  coveredCategories: ResearchCategory[];
  missingCategories: ResearchCategory[];
  distinctManualSources: number;
}

export interface ActionableStrategyInsightItem {
  id: string;
  priority: "HIGH" | "MEDIUM" | "WATCH";
  category: ResearchCategory;
  title: string;
  actionableMove: string;
  rationale: string;
  corroborationNote: string;
  counterSignalsAndAssumptions: string[];
  supportingSources: Array<{
    id: string;
    revision: number;
    title: string;
    sourceUrl: string | null;
    sourceLabel: string | null;
    confidenceTier: ConfidenceTier;
    qualityScore: number;
  }>;
}

export interface ResearchStrategyInsightsResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    totalWorkspaceRecords: number;
    activeEligibleRecords: number;
    coveredCategoriesCount: number;
    corroboratedCategoriesCount: number;
    missingCategoriesCount: number;
    actionableInsightsCount: number;
    distinctManualSources: number;
  };
  categoryComparison: CategoryComparisonRow[];
  marketComparison: MarketComparisonRow[];
  actionableInsights: ActionableStrategyInsightItem[];
  gapsAndObjections: string[];
  coverage: {
    totalWorkspaceRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  strategyInsightsNotice: string;
}

function extractOpportunityDetails(row: EvaluableResearchRow): {
  actionableMove: string;
  rationale: string;
  cautions: string[];
} {
  const safeSummary = scrubPersonalDetails(row.summary.trim()).cleaned;
  const cautions: string[] = [];
  if (row.temporalScope === "EMERGING") {
    cautions.push(
      "EMERGING scope is analyst-entered early context, not measured market momentum.",
    );
  }
  if (!row.insight) {
    return {
      actionableMove: `Review "${scrubPersonalDetails(row.title).cleaned}" to define concrete structured opportunity fields.`,
      rationale: safeSummary,
      cautions: [...cautions, "No structured insight fields documented yet."],
    };
  }

  try {
    const parsed = parseResearchInsight(row.insight, row.category);
    if (!parsed) {
      return {
        actionableMove: safeSummary,
        rationale: safeSummary,
        cautions,
      };
    }
    if (parsed.assumptions?.trim()) {
      cautions.push(
        `Assumption: ${scrubPersonalDetails(parsed.assumptions.trim()).cleaned}`,
      );
    }
    switch (parsed.kind) {
      case "INDUSTRY":
        for (const sig of parsed.counterSignals ?? []) {
          cautions.push(`Counter-signal: ${scrubPersonalDetails(sig).cleaned}`);
        }
        return {
          actionableMove: scrubPersonalDetails(parsed.proposedOpportunity)
            .cleaned,
          rationale: `${scrubPersonalDetails(parsed.observedPattern).cleaned} (${scrubPersonalDetails(parsed.businessRelevance).cleaned})`,
          cautions,
        };
      case "COMPETITOR":
        return {
          actionableMove: scrubPersonalDetails(parsed.differentiation).cleaned,
          rationale: `Competitor gap/opportunity (${scrubPersonalDetails(parsed.subject).cleaned}): ${scrubPersonalDetails(parsed.opportunity).cleaned}`,
          cautions,
        };
      case "SEARCH":
        return {
          actionableMove: scrubPersonalDetails(parsed.answerAngle).cleaned,
          rationale: `Query "${scrubPersonalDetails(parsed.query).cleaned}" (${parsed.intent.toLowerCase()} intent).`,
          cautions,
        };
      case "AUDIENCE":
        return {
          actionableMove: scrubPersonalDetails(parsed.proposedResponse).cleaned,
          rationale: `Need for ${scrubPersonalDetails(parsed.segment).cleaned}: ${scrubPersonalDetails(parsed.observedNeed).cleaned}`,
          cautions,
        };
      case "COMMUNITY":
        return {
          actionableMove: scrubPersonalDetails(parsed.proposedResponse).cleaned,
          rationale: `${parsed.signal.toLowerCase()} in ${scrubPersonalDetails(parsed.channelContext).cleaned}: ${scrubPersonalDetails(parsed.observation).cleaned}`,
          cautions,
        };
      case "SEASONAL":
        return {
          actionableMove: scrubPersonalDetails(parsed.proposedOpportunity)
            .cleaned,
          rationale: `${scrubPersonalDetails(parsed.eventName).cleaned} (${parsed.startDate || "undated"} to ${parsed.endDate || "undated"} ${parsed.timeZone || "UTC"}).`,
          cautions,
        };
    }
  } catch {
    return {
      actionableMove: safeSummary,
      rationale: safeSummary,
      cautions,
    };
  }
}

export function buildStrategyInsightsReport(params: {
  filters: ResearchStrategyInsightsResponse["filters"];
  now?: Date;
  totalWorkspaceRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
}): ResearchStrategyInsightsResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_STRATEGY_INSIGHTS_SCAN;

  const quality = assessResearchQualityRows({
    filters: {
      category: null,
      confidenceTier: null,
      market: params.filters.market,
      language: params.filters.language,
      observedFrom: params.filters.observedFrom,
      observedTo: params.filters.observedTo,
    },
    now,
    totalWorkspaceRecords: params.totalWorkspaceRecords,
    totalSqlMatches: params.totalSqlMatches,
    scanLimit,
    scanWindowTruncated: params.scanWindowTruncated,
    rows: params.rows,
  });

  const qualityById = new Map(quality.items.map((item) => [item.id, item]));
  const activeRows: Array<{
    row: EvaluableResearchRow;
    quality: (typeof quality.items)[number];
    sourceKey: string | null;
  }> = [];
  const excludedByCategory = new Map<ResearchCategory, number>();
  const marketBuckets = new Map<
    string,
    {
      activeCount: number;
      categories: Set<ResearchCategory>;
      sources: Set<string>;
    }
  >();

  for (const row of params.rows) {
    const view = evaluateResearchRecordView(row, now);
    const qItem = qualityById.get(row.id)!;
    let seasonalEnded = false;
    if (row.category === "SEASONAL" && row.insight) {
      try {
        seasonalEnded = seasonalWindowElapsed(row.insight, now);
      } catch {
        seasonalEnded = true;
      }
    }
    const eligible = qItem.eligibleForStrategy && !seasonalEnded;
    if (!eligible) {
      excludedByCategory.set(
        view.category,
        (excludedByCategory.get(view.category) ?? 0) + 1,
      );
      continue;
    }

    const scrubbedUrl = scrubHttpsUrlDetailed(view.sourceUrl).url;
    const scrubbedLabel = view.sourceLabel
      ? scrubPersonalDetails(view.sourceLabel).cleaned
      : null;
    const { sourceKey } = canonicalTrendSourceIdentity(
      scrubbedUrl,
      scrubbedLabel,
    );

    activeRows.push({ row, quality: qItem, sourceKey });

    const mKey = view.market.trim()
      ? scrubPersonalDetails(view.market.trim()).cleaned
      : "Global";
    const mBucket = marketBuckets.get(mKey) ?? {
      activeCount: 0,
      categories: new Set<ResearchCategory>(),
      sources: new Set<string>(),
    };
    mBucket.activeCount++;
    mBucket.categories.add(view.category);
    if (sourceKey) mBucket.sources.add(sourceKey);
    marketBuckets.set(mKey, mBucket);
  }

  const tierRank: Record<ConfidenceTier, number> = {
    HIGH: 3,
    MEDIUM: 2,
    LOW: 1,
    INSUFFICIENT: 0,
  };

  const categoryComparison: CategoryComparisonRow[] = researchCategories.map(
    (category) => {
      const entries = activeRows.filter((e) => e.row.category === category);
      const sources = new Set(
        entries.map((e) => e.sourceKey).filter(Boolean) as string[],
      );
      let topTier: ConfidenceTier | null = null;
      let scoreSum = 0;
      for (const entry of entries) {
        scoreSum += entry.quality.qualityScore;
        if (
          !topTier ||
          tierRank[entry.quality.confidenceTier] > tierRank[topTier]
        ) {
          topTier = entry.quality.confidenceTier;
        }
      }
      const readiness: CategoryReadinessStatus =
        entries.length === 0
          ? "GAP_NO_ACTIVE_EVIDENCE"
          : sources.size >= 2
            ? "READY_CORROBORATED"
            : "SINGLE_SOURCE_ONLY";

      return {
        category,
        activeAcceptedCount: entries.length,
        excludedOrUnreviewedCount: excludedByCategory.get(category) ?? 0,
        distinctManualSources: sources.size,
        highestConfidenceTier: topTier,
        averageQualityScore: entries.length
          ? Math.round(scoreSum / entries.length)
          : null,
        readiness,
      };
    },
  );

  const marketComparison: MarketComparisonRow[] = [...marketBuckets.entries()]
    .map(([market, bucket]) => ({
      market,
      activeAcceptedCount: bucket.activeCount,
      coveredCategories: researchCategories.filter((cat) =>
        bucket.categories.has(cat),
      ),
      missingCategories: researchCategories.filter(
        (cat) => !bucket.categories.has(cat),
      ),
      distinctManualSources: bucket.sources.size,
    }))
    .sort((a, b) => {
      if (b.activeAcceptedCount !== a.activeAcceptedCount) {
        return b.activeAcceptedCount - a.activeAcceptedCount;
      }
      return a.market.localeCompare(b.market);
    });

  // Group active rows by topic cluster (or record id) so corroborated multi-source insights rise to the top
  const clusterGroups = new Map<string, typeof activeRows>();
  for (const entry of activeRows) {
    const groupKey = entry.quality.topicKey || `single:${entry.row.id}`;
    const list = clusterGroups.get(groupKey) ?? [];
    list.push(entry);
    clusterGroups.set(groupKey, list);
  }

  const actionableInsights: ActionableStrategyInsightItem[] = [];
  for (const [groupKey, groupEntries] of clusterGroups.entries()) {
    const sorted = [...groupEntries].sort(
      (a, b) => b.quality.qualityScore - a.quality.qualityScore,
    );
    const lead = sorted[0]!;
    const uniqueSources = new Set(
      sorted.map((e) => e.sourceKey).filter(Boolean) as string[],
    );
    const { actionableMove, rationale, cautions } = extractOpportunityDetails(
      lead.row,
    );

    const extraCautions = new Set<string>(cautions);
    for (const extra of sorted.slice(1)) {
      const exDetails = extractOpportunityDetails(extra.row);
      for (const c of exDetails.cautions) extraCautions.add(c);
    }
    if (uniqueSources.size <= 1) {
      extraCautions.add(
        "Backed by 1 distinct manual source only; corroborate before heavy campaign commitment.",
      );
    }

    const priority: ActionableStrategyInsightItem["priority"] =
      uniqueSources.size >= 2 && lead.quality.confidenceTier === "HIGH"
        ? "HIGH"
        : lead.quality.confidenceTier === "MEDIUM" ||
            lead.quality.confidenceTier === "HIGH"
          ? "MEDIUM"
          : "WATCH";

    actionableInsights.push({
      id: groupKey,
      priority,
      category: lead.quality.category,
      title: lead.quality.title,
      actionableMove,
      rationale,
      corroborationNote:
        uniqueSources.size >= 2
          ? `Corroborated across ${uniqueSources.size} distinct manual sources (${sorted.length} records)`
          : `Single manual source (${sorted.length} observation${sorted.length === 1 ? "" : "s"})`,
      counterSignalsAndAssumptions: [...extraCautions],
      supportingSources: sorted.map((entry) => ({
        id: entry.quality.id,
        revision: entry.quality.revision,
        title: entry.quality.title,
        sourceUrl: entry.quality.sourceUrl,
        sourceLabel: entry.quality.sourceLabel,
        confidenceTier: entry.quality.confidenceTier,
        qualityScore: entry.quality.qualityScore,
      })),
    });
  }

  const priorityOrder: Record<
    ActionableStrategyInsightItem["priority"],
    number
  > = {
    HIGH: 0,
    MEDIUM: 1,
    WATCH: 2,
  };
  actionableInsights.sort((a, b) => {
    const pd = priorityOrder[a.priority] - priorityOrder[b.priority];
    if (pd !== 0) return pd;
    const scoreA = a.supportingSources[0]?.qualityScore ?? 0;
    const scoreB = b.supportingSources[0]?.qualityScore ?? 0;
    return scoreB - scoreA;
  });

  const gapsAndObjections: string[] = [];
  for (const catRow of categoryComparison) {
    if (catRow.readiness === "GAP_NO_ACTIVE_EVIDENCE") {
      gapsAndObjections.push(
        `No active accepted current evidence in ${catRow.category}${
          catRow.excludedOrUnreviewedCount > 0
            ? ` (${catRow.excludedOrUnreviewedCount} unreviewed/stale records excluded)`
            : ""
        }.`,
      );
    } else if (catRow.readiness === "SINGLE_SOURCE_ONLY") {
      gapsAndObjections.push(
        `${catRow.category} relies on a single manual source only; add independent corroboration.`,
      );
    }
  }
  for (const entry of activeRows) {
    if (entry.row.category === "COMMUNITY" && entry.row.insight) {
      try {
        const parsed = parseResearchInsight(entry.row.insight, "COMMUNITY");
        if (parsed?.kind === "COMMUNITY" && parsed.signal === "OBJECTION") {
          gapsAndObjections.push(
            `Audience objection (${scrubPersonalDetails(parsed.topic).cleaned}): ${scrubPersonalDetails(parsed.observation).cleaned}`,
          );
        }
      } catch {}
    }
  }

  const distinctAll = new Set(
    activeRows.map((e) => e.sourceKey).filter(Boolean) as string[],
  );

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching records (max ${scanLimit}); older records are excluded.`
    : `Compared ${params.rows.length} matching records (${params.totalWorkspaceRecords} total in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters: params.filters,
    summary: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      activeEligibleRecords: activeRows.length,
      coveredCategoriesCount: categoryComparison.filter(
        (c) => c.activeAcceptedCount > 0,
      ).length,
      corroboratedCategoriesCount: categoryComparison.filter(
        (c) => c.readiness === "READY_CORROBORATED",
      ).length,
      missingCategoriesCount: categoryComparison.filter(
        (c) => c.readiness === "GAP_NO_ACTIVE_EVIDENCE",
      ).length,
      actionableInsightsCount: actionableInsights.length,
      distinctManualSources: distinctAll.size,
    },
    categoryComparison,
    marketComparison,
    actionableInsights,
    gapsAndObjections: [...new Set(gapsAndObjections)],
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    strategyInsightsNotice:
      "Cross-category comparison synthesizes only accepted, current workspace observations and pairs each recommendation direction with explicit counter-signals, assumptions, and source gaps. It never verifies external truth or predicts campaign ROI.",
  };
}
