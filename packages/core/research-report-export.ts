import { z } from "zod";
import { researchCategories } from "./research";
import {
  scrubHttpsUrlDetailed,
  scrubPersonalDetails,
} from "./research-audience-community";
import {
  CITATION_STATUSES,
  buildWorkspaceCitationReport,
  type CitationHealthStatus,
  type CitationDomainSummary,
  type LinkedStrategyJobCitationRef,
  type StrategyLineageSummaryView,
} from "./research-citations";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchCategory,
  type ResearchTemporalScope,
} from "./research-explorer";
import {
  CONFIDENCE_TIERS,
  assessResearchQualityRows,
  summarizeQualityCategories,
  type CategoryQualitySummary,
  type ConfidenceTier,
} from "./research-quality";

export const MAX_RESEARCH_REPORT_SCAN = 1000;
export const RESEARCH_EXPORT_FORMATS = ["json", "csv", "markdown"] as const;
export type ResearchExportFormat = (typeof RESEARCH_EXPORT_FORMATS)[number];
export const RESEARCH_EXPORT_CACHE_CONTROL = "private, no-store";

export interface ResearchReportFilters {
  category: ResearchCategory | "";
  confidenceTier: ConfidenceTier | "";
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
  eligibleOnly: boolean;
}

export const EMPTY_RESEARCH_REPORT_FILTERS: ResearchReportFilters = {
  category: "",
  confidenceTier: "",
  market: "",
  language: "",
  observedFrom: "",
  observedTo: "",
  eligibleOnly: false,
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

const optionalBooleanFlag = z
  .union([z.literal(""), z.literal("true"), z.literal("false"), z.boolean()])
  .optional()
  .transform((value) => value === true || value === "true");

export const researchReportQuerySchema = z
  .object({
    category: optionalCategory,
    confidenceTier: optionalConfidenceTier,
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
    eligibleOnly: optionalBooleanFlag,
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

export const researchReportExportQuerySchema = researchReportQuerySchema.extend(
  {
    format: z.enum(RESEARCH_EXPORT_FORMATS).default("json"),
  },
);

export function buildResearchReportQueryString(
  filters: ResearchReportFilters,
  format?: ResearchExportFormat,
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
  if (filters.eligibleOnly) params.set("eligibleOnly", "true");
  if (format) params.set("format", format);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export interface PrivacySafeReportRecordRow {
  id: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  eligibleForStrategy: boolean;
  observedDate: string | null;
  market: string;
  language: string;
  summary: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceDomain: string | null;
  qualityScore: number;
  confidenceTier: ConfidenceTier;
  citationStatus: CitationHealthStatus;
  strategyReferenceCount: number;
  redactedPersonalTokens: number;
}

export interface PrivacySafeResearchReportResponse {
  reportVersion: 1;
  readOnly: true;
  generatedAt: string;
  filters: {
    category: ResearchCategory | null;
    confidenceTier: ConfidenceTier | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
    eligibleOnly: boolean;
  };
  executiveSummary: {
    totalEvaluated: number;
    strategyEligibleCount: number;
    highConfidenceCount: number;
    mediumConfidenceCount: number;
    lowConfidenceCount: number;
    insufficientConfidenceCount: number;
    averageQualityScore: number | null;
    distinctManualSources: number;
    distinctDomainsCount: number;
    driftedStrategyJobsCount: number;
    redactedPersonalTokensTotal: number;
  };
  categoryBreakdown: CategoryQualitySummary[];
  domainIndex: CitationDomainSummary[];
  records: PrivacySafeReportRecordRow[];
  coverage: {
    totalWorkspaceRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  exportPrivacyNotice: string;
}

/**
 * Neutralize CSV formula injection (CWE-1236) before RFC 4180 quoting.
 * Checks both direct leading triggers and leading whitespace + formula triggers.
 */
export function neutralizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const collapsed = raw.replace(/\r\n|\r|\n/g, " ");
  const formulaSafe =
    /^[ \t]*[=+\-@]/.test(collapsed) || /^[\t\r]/.test(collapsed)
      ? `'${collapsed}`
      : collapsed;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

const headers = [
  "id",
  "revision",
  "title",
  "category",
  "temporalScope",
  "reviewStatus",
  "freshness",
  "eligibleForStrategy",
  "observedDate",
  "market",
  "language",
  "qualityScore",
  "confidenceTier",
  "citationStatus",
  "strategyReferenceCount",
  "sourceDomain",
  "sourceLabel",
  "sourceUrl",
  "summary",
];
const csvHeader = headers.map(neutralizeCsvCell).join(",");

// Validate the exact wire format emitted below. Every field is quoted and
// neutralizeCsvCell flattens embedded line breaks before serialization.
export function countResearchCsvRows(text: string): number {
  const invalid = () =>
    new Error("Export response was not a valid research CSV report.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines[0] !== csvHeader) throw invalid();
  const cell = /"((?:[^"\r\n]|"")*)"/y;
  for (const line of lines.slice(1)) {
    let offset = 0;
    for (let i = 0; i < headers.length; i++) {
      if (i && line[offset++] !== ",") throw invalid();
      cell.lastIndex = offset;
      const match = cell.exec(line);
      if (
        !match ||
        neutralizeCsvCell(match[1].replace(/""/g, '"')) !== match[0]
      )
        throw invalid();
      offset = cell.lastIndex;
    }
    if (offset !== line.length) throw invalid();
  }
  return lines.length - 1;
}

export function serializeResearchReportCsv(
  report: PrivacySafeResearchReportResponse,
): string {
  const lines = [csvHeader];
  for (const row of report.records) {
    lines.push(
      [
        row.id,
        row.revision,
        row.title,
        row.category,
        row.temporalScope,
        row.reviewStatus,
        row.freshness,
        row.eligibleForStrategy ? "true" : "false",
        row.observedDate ?? "",
        row.market || "Global",
        row.language || "Unspecified",
        row.qualityScore,
        row.confidenceTier,
        row.citationStatus,
        row.strategyReferenceCount,
        row.sourceDomain ?? "",
        row.sourceLabel ?? "",
        row.sourceUrl ?? "",
        row.summary,
      ]
        .map((cell) => neutralizeCsvCell(cell))
        .join(","),
    );
  }
  return lines.join("\r\n");
}

function markdownText(value: string) {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[\\`*_{}\[\]()<>#!|&~]/g, "\\$&");
}

export function serializeResearchReportMarkdown(
  report: PrivacySafeResearchReportResponse,
): string {
  const lines: string[] = [
    "# Workspace Research Report (Privacy-Safe Export)",
    "",
    `- **Generated:** ${report.generatedAt}`,
    `- **Scope:** ${report.coverage.scopeLabel}`,
    `- **Evaluated records:** ${report.executiveSummary.totalEvaluated} (${report.executiveSummary.strategyEligibleCount} strategy-eligible)`,
    `- **Quality average:** ${report.executiveSummary.averageQualityScore !== null ? `${report.executiveSummary.averageQualityScore}/100` : "N/A"} (${report.executiveSummary.highConfidenceCount} high, ${report.executiveSummary.mediumConfidenceCount} medium, ${report.executiveSummary.lowConfidenceCount} low, ${report.executiveSummary.insufficientConfidenceCount} insufficient)`,
    `- **Distinct manual sources / domains:** ${report.executiveSummary.distinctManualSources} sources across ${report.executiveSummary.distinctDomainsCount} domains`,
    `- **Privacy scrubbing applied:** ${report.executiveSummary.redactedPersonalTokensTotal} personal tokens removed; actor IDs omitted.`,
    "",
    "## Source Domain Concentration",
    "",
  ];

  if (report.domainIndex.length === 0) {
    lines.push("_No verified HTTPS domains in this slice._");
  } else {
    lines.push(
      "| Domain | Records | Share | Verified active | Over-reliance |",
      "| --- | ---: | ---: | ---: | --- |",
    );
    for (const d of report.domainIndex) {
      lines.push(
        `| ${d.domain} | ${d.totalRecords} | ${d.concentrationPercent}% | ${d.verifiedActiveCount} | ${d.overRelianceWarning ? "Yes (>40%)" : "No"} |`,
      );
    }
  }

  lines.push("", "## Research Observations", "");
  if (report.records.length === 0) {
    lines.push("_No research records matched the requested export criteria._");
  } else {
    for (const row of report.records) {
      lines.push(
        `### ${markdownText(row.title)} (r${row.revision} · ${row.confidenceTier} ${row.qualityScore}/100)`,
        `- **Category:** ${row.category} · **Review:** ${row.reviewStatus} · **Freshness:** ${row.freshness} · **Citation:** ${row.citationStatus}`,
        `- **Market / Language / Observed:** ${markdownText(row.market || "Global")} / ${markdownText(row.language || "Unspecified")} / ${row.observedDate ?? "Missing"}`,
        `- **Source:** ${row.sourceUrl && row.sourceLabel ? `[${markdownText(row.sourceLabel)}](<${row.sourceUrl}>)` : markdownText(row.sourceLabel ?? "No verified HTTPS URL")}`,
        "",
        markdownText(row.summary),
        "",
      );
    }
  }

  lines.push("---", `> ${report.exportPrivacyNotice}`);
  return lines.join("\n");
}

export function buildPrivacySafeResearchReport(params: {
  filters: PrivacySafeResearchReportResponse["filters"];
  now?: Date;
  totalWorkspaceRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
  sourceJobRefsByRecordId: Map<string, LinkedStrategyJobCitationRef[]>;
  lineageJobs: StrategyLineageSummaryView[];
}): PrivacySafeResearchReportResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_RESEARCH_REPORT_SCAN;

  const quality = assessResearchQualityRows({
    filters: {
      category: params.filters.category,
      confidenceTier: params.filters.confidenceTier,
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

  const selected = quality.items.filter(
    (item) => !params.filters.eligibleOnly || item.eligibleForStrategy,
  );
  const selectedIds = new Set(selected.map((item) => item.id));
  const citations = buildWorkspaceCitationReport({
    filters: {
      category: params.filters.category,
      status: null,
      domain: null,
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
    rows: params.rows.filter((row) => selectedIds.has(row.id)),
    sourceJobRefsByRecordId: params.sourceJobRefsByRecordId,
    lineageJobs: params.lineageJobs,
  });

  const citationById = new Map(citations.citations.map((c) => [c.id, c]));
  const rowById = new Map(params.rows.map((r) => [r.id, r]));

  const market = scrubPersonalDetails(params.filters.market ?? "");
  const language = scrubPersonalDetails(params.filters.language ?? "");
  let redactedTotal = market.redactedCount + language.redactedCount;
  const records: PrivacySafeReportRecordRow[] = [];

  for (const qItem of selected) {
    const rawRow = rowById.get(qItem.id)!;
    const cit = citationById.get(qItem.id);
    const titleScrub = scrubPersonalDetails(rawRow.title.trim());
    const summaryScrub = scrubPersonalDetails(rawRow.summary.trim());
    const labelScrub = rawRow.sourceLabel
      ? scrubPersonalDetails(rawRow.sourceLabel.trim())
      : { cleaned: "", redactedCount: 0 };
    const marketScrub = scrubPersonalDetails((rawRow.market ?? "").trim());
    const langScrub = scrubPersonalDetails((rawRow.language ?? "").trim());
    const urlScrub = scrubHttpsUrlDetailed(rawRow.sourceUrl);
    const itemRedacted =
      titleScrub.redactedCount +
      summaryScrub.redactedCount +
      labelScrub.redactedCount +
      marketScrub.redactedCount +
      langScrub.redactedCount +
      urlScrub.redactedCount;
    redactedTotal += itemRedacted;

    const view = evaluateResearchRecordView(rawRow, now);

    records.push({
      id: view.id,
      revision: view.revision,
      title: titleScrub.cleaned,
      category: view.category,
      temporalScope: view.temporalScope,
      reviewStatus: view.reviewStatus,
      freshness: view.freshness,
      eligibleForStrategy: view.eligibleForStrategy,
      observedDate: qItem.observedDate,
      market: marketScrub.cleaned,
      language: langScrub.cleaned,
      summary: summaryScrub.cleaned,
      sourceUrl: urlScrub.url,
      sourceLabel: labelScrub.cleaned || null,
      sourceDomain: cit?.sourceDomain ?? null,
      qualityScore: qItem.qualityScore,
      confidenceTier: qItem.confidenceTier,
      citationStatus: cit?.citationStatus ?? CITATION_STATUSES[3],
      strategyReferenceCount: cit?.strategyReferenceCount ?? 0,
      redactedPersonalTokens: itemRedacted,
    });
  }

  return {
    reportVersion: 1,
    readOnly: true,
    generatedAt: now.toISOString(),
    filters: {
      ...params.filters,
      market: market.cleaned || null,
      language: language.cleaned || null,
    },
    executiveSummary: {
      totalEvaluated: records.length,
      strategyEligibleCount: records.filter((r) => r.eligibleForStrategy)
        .length,
      highConfidenceCount: records.filter((r) => r.confidenceTier === "HIGH")
        .length,
      mediumConfidenceCount: records.filter(
        (r) => r.confidenceTier === "MEDIUM",
      ).length,
      lowConfidenceCount: records.filter((r) => r.confidenceTier === "LOW")
        .length,
      insufficientConfidenceCount: records.filter(
        (r) => r.confidenceTier === "INSUFFICIENT",
      ).length,
      averageQualityScore: records.length
        ? Math.round(
            records.reduce((acc, r) => acc + r.qualityScore, 0) /
              records.length,
          )
        : null,
      distinctManualSources: new Set(
        records
          .map((r) =>
            r.sourceUrl || r.sourceLabel
              ? `${r.sourceUrl ?? ""}::${r.sourceLabel ?? ""}`
              : null,
          )
          .filter(Boolean) as string[],
      ).size,
      distinctDomainsCount: new Set(
        records.map((r) => r.sourceDomain).filter(Boolean) as string[],
      ).size,
      driftedStrategyJobsCount: citations.summary.driftedStrategyJobsCount,
      redactedPersonalTokensTotal: redactedTotal,
    },
    categoryBreakdown: summarizeQualityCategories(selected),
    domainIndex: citations.domainIndex,
    records,
    coverage: quality.coverage,
    exportPrivacyNotice:
      "Privacy-safe export strips creator/reviewer IDs, emails, phone numbers, @handles, credentials, sensitive URL parameters, and neutralizes spreadsheet CSV formulas without verifying external source truth.",
  };
}
