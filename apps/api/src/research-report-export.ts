import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import {
  MAX_RESEARCH_REPORT_SCAN,
  buildPrivacySafeResearchReport,
  researchReportExportQuerySchema,
  researchReportQuerySchema,
  serializeResearchReportCsv,
  serializeResearchReportMarkdown,
  type ResearchExportFormat,
} from "../../../packages/core/research-report-export";
import { Db, parse } from "./common";
import { loadCitationLineageContext } from "./research-citations";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

async function loadFilteredReportData(
  db: Db,
  organizationId: string,
  filters: {
    category: ReturnType<typeof researchReportQuerySchema.parse>["category"];
    confidenceTier: ReturnType<
      typeof researchReportQuerySchema.parse
    >["confidenceTier"];
    market: string | undefined;
    language: string | undefined;
    observedFrom: string | undefined;
    observedTo: string | undefined;
    eligibleOnly: boolean;
  },
  now: Date,
  scanLimit: number,
) {
  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    ...(filters.category ? { category: filters.category } : {}),
    ...buildMarketLanguageWhere(filters),
    ...buildObservedDateRangeWhere(filters.observedFrom, filters.observedTo),
  };

  const [totalWorkspaceRecords, totalSqlMatches, rowsRaw, lineageContext] =
    await Promise.all([
      db.researchRecord.count({ where: { organizationId } }),
      db.researchRecord.count({ where: sqlWhere }),
      db.researchRecord.findMany({
        where: sqlWhere,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: scanLimit + 1,
      }),
      loadCitationLineageContext(db, organizationId, now),
    ]);

  const scanWindowTruncated = rowsRaw.length > scanLimit;
  const rows = (scanWindowTruncated
    ? rowsRaw.slice(0, scanLimit)
    : rowsRaw) as unknown as EvaluableResearchRow[];

  const report = buildPrivacySafeResearchReport({
    filters: {
      category: filters.category ?? null,
      confidenceTier: filters.confidenceTier ?? null,
      market: filters.market ?? null,
      language: filters.language ?? null,
      observedFrom: filters.observedFrom ?? null,
      observedTo: filters.observedTo ?? null,
      eligibleOnly: filters.eligibleOnly,
    },
    now,
    totalWorkspaceRecords,
    totalSqlMatches,
    scanLimit,
    scanWindowTruncated,
    rows,
    sourceJobRefsByRecordId: lineageContext.sourceJobRefsByRecordId,
    lineageJobs: lineageContext.lineageJobs,
  });

  if (findForbiddenStrategyLineageFields(report).length > 0) {
    throw new Error("Research report unexpectedly included restricted fields.");
  }

  return report;
}

export async function queryWorkspaceResearchReport(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_RESEARCH_REPORT_SCAN,
) {
  const query = parse(researchReportQuerySchema, rawQuery);
  return loadFilteredReportData(
    db,
    organizationId,
    {
      category: query.category,
      confidenceTier: query.confidenceTier,
      market: query.market,
      language: query.language,
      observedFrom: query.observedFrom,
      observedTo: query.observedTo,
      eligibleOnly: query.eligibleOnly,
    },
    now,
    scanLimit,
  );
}

export async function exportWorkspaceResearchReport(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_RESEARCH_REPORT_SCAN,
): Promise<{
  format: ResearchExportFormat;
  contentType: string;
  filename: string;
  body: string;
}> {
  const query = parse(researchReportExportQuerySchema, rawQuery);
  const report = await loadFilteredReportData(
    db,
    organizationId,
    {
      category: query.category,
      confidenceTier: query.confidenceTier,
      market: query.market,
      language: query.language,
      observedFrom: query.observedFrom,
      observedTo: query.observedTo,
      eligibleOnly: query.eligibleOnly,
    },
    now,
    scanLimit,
  );

  const dateTag = now.toISOString().slice(0, 10);
  switch (query.format) {
    case "csv":
      return {
        format: "csv",
        contentType: "text/csv; charset=utf-8",
        filename: `research-report-${dateTag}.csv`,
        body: serializeResearchReportCsv(report),
      };
    case "markdown":
      return {
        format: "markdown",
        contentType: "text/markdown; charset=utf-8",
        filename: `research-report-${dateTag}.md`,
        body: serializeResearchReportMarkdown(report),
      };
    case "json":
      return {
        format: "json",
        contentType: "application/json; charset=utf-8",
        filename: `research-report-${dateTag}.json`,
        body: JSON.stringify(report, null, 2),
      };
  }
}
