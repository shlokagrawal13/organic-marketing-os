import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import {
  MAX_COMPETITOR_COMPARISON_SCAN,
  buildCompetitorComparisonReport,
  researchCompetitorQuerySchema,
} from "../../../packages/core/research-competitors";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceCompetitorComparison(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_COMPETITOR_COMPARISON_SCAN,
) {
  const query = parse(researchCompetitorQuerySchema, rawQuery);

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    category: "COMPETITOR",
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
  };

  const [
    totalWorkspaceRecords,
    totalCompetitorRecords,
    totalSqlMatches,
    rowsRaw,
  ] = await Promise.all([
    db.researchRecord.count({ where: { organizationId } }),
    db.researchRecord.count({
      where: { organizationId, category: "COMPETITOR" },
    }),
    db.researchRecord.count({ where: sqlWhere }),
    db.researchRecord.findMany({
      where: sqlWhere,
      orderBy: [{ observedAt: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
      take: scanLimit + 1,
    }),
  ]);

  const scanWindowTruncated = rowsRaw.length > scanLimit;
  const rows = (scanWindowTruncated
    ? rowsRaw.slice(0, scanLimit)
    : rowsRaw) as unknown as EvaluableResearchRow[];

  return buildCompetitorComparisonReport({
    filters: {
      subject: query.subject ?? null,
      theme: query.theme ?? null,
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
    },
    now,
    totalWorkspaceRecords,
    totalCompetitorRecords,
    totalSqlMatches,
    scanLimit,
    scanWindowTruncated,
    rows,
  });
}
