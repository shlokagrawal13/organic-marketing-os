import {
  scrubHttpsUrl,
  scrubPersonalDetails,
} from "../../../packages/core/research-audience-community";
import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import {
  MAX_TREND_REVIEW_SCAN,
  TREND_CATEGORIES,
  buildTrendReviewReport,
  researchTrendQuerySchema,
  resolveTrendQueryWindows,
} from "../../../packages/core/research-trends";
import { Db, parse } from "./common";
import { buildMarketLanguageWhere } from "./research-explorer";

const MISSING_OBSERVED_DRILLDOWN_LIMIT = 50;

export async function queryWorkspaceResearchTrends(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_TREND_REVIEW_SCAN,
) {
  const query = parse(researchTrendQuerySchema, rawQuery);
  const windows = resolveTrendQueryWindows(query, now);

  const filterWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    category: query.category ? query.category : { in: [...TREND_CATEGORIES] },
    ...buildMarketLanguageWhere(query),
  };

  const baselineStart = new Date(`${windows.baselineFrom}T00:00:00.000Z`);
  const baselineEnd = new Date(`${windows.baselineTo}T23:59:59.999Z`);
  const currentStart = new Date(`${windows.currentFrom}T00:00:00.000Z`);
  const currentEnd = new Date(`${windows.currentTo}T23:59:59.999Z`);

  const inWindowsWhere: Prisma.ResearchRecordWhereInput = {
    AND: [
      filterWhere,
      {
        OR: [
          { observedAt: { gte: baselineStart, lte: baselineEnd } },
          { observedAt: { gte: currentStart, lte: currentEnd } },
        ],
      },
    ],
  };

  const missingObservedWhere: Prisma.ResearchRecordWhereInput = {
    AND: [filterWhere, { observedAt: null }],
  };

  const [
    totalWorkspaceRecords,
    totalMatchingFilterRecords,
    missingObservedAtCount,
    totalInWindowsCount,
    windowRowsRaw,
    missingObservedRowsRaw,
  ] = await Promise.all([
    db.researchRecord.count({ where: { organizationId } }),
    db.researchRecord.count({ where: filterWhere }),
    db.researchRecord.count({ where: missingObservedWhere }),
    db.researchRecord.count({ where: inWindowsWhere }),
    db.researchRecord.findMany({
      where: inWindowsWhere,
      orderBy: [{ observedAt: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
      take: scanLimit + 1,
    }),
    db.researchRecord.findMany({
      where: missingObservedWhere,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: MISSING_OBSERVED_DRILLDOWN_LIMIT,
    }),
  ]);

  const scanWindowTruncated = windowRowsRaw.length > scanLimit;
  const windowRows = (scanWindowTruncated
    ? windowRowsRaw.slice(0, scanLimit)
    : windowRowsRaw) as unknown as EvaluableResearchRow[];
  const missingObservedAtRows =
    missingObservedRowsRaw as unknown as EvaluableResearchRow[];

  const outsideWindowsCount = Math.max(
    0,
    totalMatchingFilterRecords - missingObservedAtCount - totalInWindowsCount,
  );

  // Source keys and distinct counts must use the same public identity as links.
  function publicSource(row: EvaluableResearchRow): EvaluableResearchRow {
    return {
      ...row,
      sourceUrl: scrubHttpsUrl(row.sourceUrl),
      sourceLabel: row.sourceLabel
        ? scrubPersonalDetails(row.sourceLabel).cleaned
        : null,
    };
  }
  return {
    organizationId,
    ...buildTrendReviewReport({
      windows,
      category: query.category ?? null,
      market: query.market ?? null,
      language: query.language ?? null,
      now,
      totalWorkspaceRecords,
      totalMatchingFilterRecords,
      totalInWindowsCount,
      outsideWindowsCount,
      missingObservedAtCount,
      scanLimit,
      scanWindowTruncated,
      windowRows: windowRows.map(publicSource),
      missingObservedAtRows: missingObservedAtRows.map(publicSource),
    }),
  };
}
