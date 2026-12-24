import { z } from "zod";
import { researchCategories } from "./research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "./research-audience-community";
import {
  BRIEF_DRAFT_FORMATS,
  type ResearchBriefFormat,
} from "./research-brief-storage";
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
import {
  assessResearchQualityRows,
  type ConfidenceTier,
} from "./research-quality";

export const MAX_BRIEF_CANDIDATES_SCAN = 1000;
export const MAX_BRIEF_SELECTED_SOURCES = 12;

export interface ResearchBriefCandidateFilters {
  category: ResearchCategory | "";
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
  q: string;
}

export const EMPTY_BRIEF_CANDIDATE_FILTERS: ResearchBriefCandidateFilters = {
  category: "",
  market: "",
  language: "",
  observedFrom: "",
  observedTo: "",
  q: "",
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

export const researchBriefCandidatesQuerySchema = z
  .object({
    category: optionalCategory,
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
    q: optionalTrimmedText(160),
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

export type ResearchBriefCandidatesQuery = z.infer<
  typeof researchBriefCandidatesQuerySchema
>;

export function buildBriefCandidatesQueryString(
  filters: ResearchBriefCandidateFilters,
): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  if (filters.q.trim()) params.set("q", filters.q.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const researchBriefAssembleSchema = z
  .object({
    topic: z.string().trim().min(1).max(160),
    format: z.enum(BRIEF_DRAFT_FORMATS),
    targetAudience: z.string().trim().max(200).default(""),
    goal: z.string().trim().max(300).default(""),
    market: z.string().trim().max(100).default(""),
    language: z.string().trim().max(80).default(""),
    keyAngle: z.string().trim().max(500).default(""),
    callToAction: z.string().trim().max(200).default(""),
    selectedSourceIds: z
      .array(z.string().uuid())
      .min(1, "Select at least one active accepted research record.")
      .max(MAX_BRIEF_SELECTED_SOURCES)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "Duplicate research source IDs cannot be cited twice.",
      }),
    expectedRevisions: z
      .record(z.string().uuid(), z.number().int().min(1))
      .optional(),
  })
  .strict();

export type ResearchBriefAssembleInput = z.infer<
  typeof researchBriefAssembleSchema
>;

export interface BriefCandidateItem {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  observedDate: string | null;
  market: string;
  language: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  summaryExcerpt: string;
  suggestedAngle: string | null;
  qualityScore: number;
  confidenceTier: ConfidenceTier;
}

export interface ExcludedBriefCandidate {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  exclusionReason: string;
}

export interface ResearchBriefCandidatesResponse {
  readOnly: true;
  viewerUserId: string | null;
  checkedAt: string;
  filters: {
    category: ResearchCategory | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
    q: string | null;
  };
  eligibleCandidates: BriefCandidateItem[];
  excludedRecords: ExcludedBriefCandidate[];
  coverage: {
    totalWorkspaceRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  briefPolicyNotice: string;
}

export interface AssembledBriefCitation {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  observedDate: string | null;
  sourceUrl: string;
  sourceLabel: string;
  qualityScore: number;
  confidenceTier: ConfidenceTier;
  talkingPoint: string;
}

export interface AssembledContentBriefResponse {
  assembledAt: string;
  readOnly: true;
  topic: string;
  format: ResearchBriefFormat;
  targetAudience: string;
  goal: string;
  market: string;
  language: string;
  keyAngle: string;
  callToAction: string;
  talkingPoints: Array<{
    sourceId: string;
    revision: number;
    category: ResearchCategory;
    point: string;
    sourceLabel: string;
  }>;
  citations: AssembledBriefCitation[];
  missingCoverageCategories: ResearchCategory[];
  counterSignalsAndAssumptions: string[];
  markdown: string;
  briefBoundaryNotice: string;
}

function toIsoDateOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime())
    ? null
    : parsed.toISOString().slice(0, 10);
}

function extractBriefTalkingPoint(row: EvaluableResearchRow): {
  excerpt: string;
  suggestedAngle: string | null;
  counterSignals: string[];
  assumption: string | null;
} {
  const scrubbedSummary = scrubPersonalDetails(row.summary.trim()).cleaned;
  const excerpt =
    scrubbedSummary.length > 260
      ? `${scrubbedSummary.slice(0, 257)}...`
      : scrubbedSummary;

  if (!row.insight) {
    return {
      excerpt,
      suggestedAngle: null,
      counterSignals: [],
      assumption: null,
    };
  }

  try {
    const parsed = parseResearchInsight(row.insight, row.category);
    if (!parsed) {
      return {
        excerpt,
        suggestedAngle: null,
        counterSignals: [],
        assumption: null,
      };
    }
    const assumption = parsed.assumptions?.trim()
      ? scrubPersonalDetails(parsed.assumptions.trim()).cleaned
      : null;

    switch (parsed.kind) {
      case "INDUSTRY":
        return {
          excerpt: scrubPersonalDetails(parsed.observedPattern).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.proposedOpportunity)
            .cleaned,
          counterSignals: (parsed.counterSignals ?? []).map(
            (s) => scrubPersonalDetails(s).cleaned,
          ),
          assumption,
        };
      case "AUDIENCE":
        return {
          excerpt: scrubPersonalDetails(parsed.observedNeed).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.proposedResponse).cleaned,
          counterSignals: [],
          assumption,
        };
      case "COMMUNITY":
        return {
          excerpt: scrubPersonalDetails(parsed.observation).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.proposedResponse).cleaned,
          counterSignals: [],
          assumption,
        };
      case "COMPETITOR":
        return {
          excerpt: scrubPersonalDetails(parsed.positioning).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.differentiation).cleaned,
          counterSignals: [],
          assumption,
        };
      case "SEARCH":
        return {
          excerpt: scrubPersonalDetails(parsed.query).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.answerAngle).cleaned,
          counterSignals: [],
          assumption,
        };
      case "SEASONAL":
        return {
          excerpt: scrubPersonalDetails(parsed.culturalContext).cleaned,
          suggestedAngle: scrubPersonalDetails(parsed.proposedOpportunity)
            .cleaned,
          counterSignals: [],
          assumption,
        };
    }
  } catch {
    return {
      excerpt,
      suggestedAngle: null,
      counterSignals: [],
      assumption: null,
    };
  }
}

export function isRowEligibleForBrief(
  row: EvaluableResearchRow,
  now = new Date(),
): { eligible: boolean; reason: string } {
  const view = evaluateResearchRecordView(row, now);
  const safeUrl = scrubHttpsUrlDetailed(view.sourceUrl).url;
  const safeLabel = view.sourceLabel?.trim();
  if (!view.authorizedSource || !safeUrl || !safeLabel) {
    return {
      eligible: false,
      reason: "Valid HTTPS source URL, label, and authorization are required.",
    };
  }
  if (view.reviewStatus !== "ACCEPTED") {
    return {
      eligible: false,
      reason:
        view.reviewStatus === "REJECTED"
          ? "Rejected by reviewer; cannot ground active brief."
          : "Unreviewed evidence cannot be cited in an active brief.",
    };
  }
  if (view.temporalScope === "HISTORICAL") {
    return {
      eligible: false,
      reason: "HISTORICAL context cannot anchor active content claims.",
    };
  }
  if (view.temporalScope === "EXPIRED" || view.freshness !== "CURRENT") {
    return {
      eligible: false,
      reason: view.freshnessReason,
    };
  }
  if (row.category === "SEASONAL" && row.insight) {
    try {
      if (seasonalWindowElapsed(row.insight, now)) {
        return {
          eligible: false,
          reason: "Declared seasonal event window has ended.",
        };
      }
    } catch {
      return {
        eligible: false,
        reason: "Seasonal insight metadata could not be verified.",
      };
    }
  }
  return { eligible: true, reason: "" };
}

export function buildBriefCandidatesResponse(params: {
  viewerUserId: string | null;
  filters: ResearchBriefCandidatesResponse["filters"];
  now?: Date;
  totalWorkspaceRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
}): ResearchBriefCandidatesResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_BRIEF_CANDIDATES_SCAN;
  const qLower = params.filters.q?.toLowerCase() ?? "";

  const quality = assessResearchQualityRows({
    filters: {
      category: params.filters.category,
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
  const eligibleCandidates: BriefCandidateItem[] = [];
  const excludedRecords: ExcludedBriefCandidate[] = [];

  for (const row of params.rows) {
    const view = evaluateResearchRecordView(row, now);
    const qInfo = qualityById.get(row.id);
    const safeTitle = scrubPersonalDetails(view.title.trim()).cleaned;
    const safeUrl = scrubHttpsUrlDetailed(view.sourceUrl).url;
    const safeLabel = view.sourceLabel
      ? scrubPersonalDetails(view.sourceLabel.trim()).cleaned
      : null;
    const { excerpt, suggestedAngle } = extractBriefTalkingPoint(row);

    if (qLower) {
      const hay =
        `${safeTitle} ${excerpt} ${suggestedAngle ?? ""} ${safeLabel ?? ""}`.toLowerCase();
      if (!hay.includes(qLower)) continue;
    }

    const eligibility = isRowEligibleForBrief(row, now);
    if (eligibility.eligible) {
      eligibleCandidates.push({
        id: view.id,
        revision: view.revision,
        title: safeTitle,
        category: view.category,
        temporalScope: view.temporalScope,
        observedDate: toIsoDateOrNull(view.observedAt),
        market: view.market,
        language: view.language,
        sourceUrl: safeUrl,
        sourceLabel: safeLabel,
        summaryExcerpt: excerpt,
        suggestedAngle,
        qualityScore: qInfo?.qualityScore ?? 0,
        confidenceTier: qInfo?.confidenceTier ?? "LOW",
      });
    } else {
      excludedRecords.push({
        id: view.id,
        revision: view.revision,
        title: safeTitle,
        category: view.category,
        reviewStatus: view.reviewStatus,
        freshness: view.freshness,
        exclusionReason: eligibility.reason,
      });
    }
  }

  eligibleCandidates.sort((a, b) => {
    if (b.qualityScore !== a.qualityScore) {
      return b.qualityScore - a.qualityScore;
    }
    return b.revision - a.revision;
  });

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching records (max ${scanLimit}); older records are excluded.`
    : `Evaluated ${params.rows.length} matching records (${params.totalWorkspaceRecords} total in workspace).`;

  return {
    readOnly: true,
    viewerUserId: params.viewerUserId,
    checkedAt: now.toISOString(),
    filters: params.filters,
    eligibleCandidates,
    excludedRecords,
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    briefPolicyNotice:
      "Only accepted, current (<30 days), authorized HTTPS sources can anchor content briefs. Unreviewed, rejected, historical, or expired observations are isolated and blocked on assembly.",
  };
}

export function buildAssembledContentBrief(params: {
  input: ResearchBriefAssembleInput;
  selectedRows: EvaluableResearchRow[];
  now?: Date;
}): AssembledContentBriefResponse {
  const now = params.now ?? new Date();
  const quality = assessResearchQualityRows({
    filters: {
      category: null,
      confidenceTier: null,
      market: params.input.market || null,
      language: params.input.language || null,
      observedFrom: null,
      observedTo: null,
    },
    now,
    totalWorkspaceRecords: params.selectedRows.length,
    totalSqlMatches: params.selectedRows.length,
    scanLimit: MAX_BRIEF_SELECTED_SOURCES,
    scanWindowTruncated: false,
    rows: params.selectedRows,
  });
  const qualityById = new Map(quality.items.map((item) => [item.id, item]));

  const rowMap = new Map(params.selectedRows.map((row) => [row.id, row]));
  const talkingPoints: AssembledContentBriefResponse["talkingPoints"] = [];
  const citations: AssembledBriefCitation[] = [];
  const coveredCategories = new Set<ResearchCategory>();
  const counterSignalsAndAssumptions = new Set<string>();

  for (const id of params.input.selectedSourceIds) {
    const row = rowMap.get(id)!;
    const view = evaluateResearchRecordView(row, now);
    const qInfo = qualityById.get(id);
    coveredCategories.add(view.category);

    const safeTitle = scrubPersonalDetails(view.title.trim()).cleaned;
    const safeUrl = scrubHttpsUrlDetailed(view.sourceUrl).url ?? "";
    const safeLabel = scrubPersonalDetails(
      (view.sourceLabel ?? "").trim(),
    ).cleaned;
    const { excerpt, suggestedAngle, counterSignals, assumption } =
      extractBriefTalkingPoint(row);

    for (const cs of counterSignals) {
      if (cs) counterSignalsAndAssumptions.add(`Counter-signal: ${cs}`);
    }
    if (assumption) {
      counterSignalsAndAssumptions.add(
        `Assumption (${safeLabel}): ${assumption}`,
      );
    }
    if (view.temporalScope === "EMERGING") {
      counterSignalsAndAssumptions.add(
        `${safeTitle} is tagged EMERGING (early manual observation, not measured scale).`,
      );
    }

    const pointText = suggestedAngle
      ? `${excerpt} — Opportunity: ${suggestedAngle}`
      : excerpt;

    talkingPoints.push({
      sourceId: view.id,
      revision: view.revision,
      category: view.category,
      point: pointText,
      sourceLabel: safeLabel,
    });

    citations.push({
      id: view.id,
      revision: view.revision,
      title: safeTitle,
      category: view.category,
      observedDate: toIsoDateOrNull(view.observedAt),
      sourceUrl: safeUrl,
      sourceLabel: safeLabel,
      qualityScore: qInfo?.qualityScore ?? 0,
      confidenceTier: qInfo?.confidenceTier ?? "LOW",
      talkingPoint: pointText,
    });
  }

  const missingCoverageCategories = researchCategories.filter(
    (category) => !coveredCategories.has(category),
  );

  const brief: Omit<AssembledContentBriefResponse, "markdown"> = {
    assembledAt: now.toISOString(),
    readOnly: true,
    ...briefDisplayFields(params.input, talkingPoints[0]?.point ?? ""),
    format: params.input.format,
    talkingPoints,
    citations,
    missingCoverageCategories,
    counterSignalsAndAssumptions: [...counterSignalsAndAssumptions],
    briefBoundaryNotice:
      "Read-only research-backed brief package prepared for content editors. Creating or scheduling ContentItem records remains a separate editor workflow.",
  };
  return { ...brief, markdown: briefMarkdown(brief) };
}

export function briefDisplayFields(
  input: ResearchBriefAssembleInput,
  firstPoint: string,
) {
  const topic = scrubPersonalDetails(input.topic).cleaned;
  const targetAudience = input.targetAudience
    ? scrubPersonalDetails(input.targetAudience).cleaned
    : "Unspecified audience";
  const goal = input.goal
    ? scrubPersonalDetails(input.goal).cleaned
    : "Educate with verified cited evidence";
  const market = input.market
    ? scrubPersonalDetails(input.market).cleaned
    : "Global";
  const language = input.language
    ? scrubPersonalDetails(input.language).cleaned
    : "English";
  const keyAngle = input.keyAngle
    ? scrubPersonalDetails(input.keyAngle).cleaned
    : firstPoint;
  const callToAction = input.callToAction
    ? scrubPersonalDetails(input.callToAction).cleaned
    : "Invite readers to verify referenced workflow guides.";

  return {
    topic,
    targetAudience,
    goal,
    market,
    language,
    keyAngle,
    callToAction,
  };
}

export function briefMarkdown({
  topic,
  targetAudience,
  goal,
  market,
  language,
  keyAngle,
  callToAction,
  format,
  assembledAt,
  talkingPoints,
  citations,
  missingCoverageCategories,
  counterSignalsAndAssumptions,
}: Omit<AssembledContentBriefResponse, "markdown">) {
  const mdLines = [
    `# Content Brief: ${topic}`,
    "",
    `- **Format:** ${format}`,
    `- **Target audience:** ${targetAudience}`,
    `- **Goal:** ${goal}`,
    `- **Market / Language:** ${market} / ${language}`,
    `- **Key angle:** ${keyAngle}`,
    `- **Call to action:** ${callToAction}`,
    `- **Assembled at:** ${assembledAt.slice(0, 10)} (read-only citation package)`,
    "",
    "## Grounded Talking Points",
    ...talkingPoints.map(
      (tp, i) =>
        `${i + 1}. **[${tp.category} · r${tp.revision}]** ${tp.point} _(Source: ${tp.sourceLabel})_`,
    ),
    "",
    "## Verified Citations",
    ...citations.map(
      (cit) =>
        `- **${cit.title}** (\`r${cit.revision}\`, ${cit.confidenceTier} ${cit.qualityScore}/100, observed ${cit.observedDate ?? "unknown"}) — [${cit.sourceLabel}](${cit.sourceUrl})`,
    ),
  ];

  if (
    counterSignalsAndAssumptions.length > 0 ||
    missingCoverageCategories.length > 0
  ) {
    mdLines.push("", "## Cautions, Counter-Signals & Missing Categories");
    for (const note of counterSignalsAndAssumptions) {
      mdLines.push(`- ${note}`);
    }
    if (missingCoverageCategories.length > 0) {
      mdLines.push(
        `- Categories not covered in this brief: ${missingCoverageCategories.join(", ")}`,
      );
    }
  }

  return mdLines.join("\n");
}
