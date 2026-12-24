import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import {
  MAX_STRATEGY_INSIGHTS_SCAN,
  buildStrategyInsightsReport,
  researchStrategyInsightsQuerySchema,
} from "../../../packages/core/research-strategy-insights";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceStrategyInsights(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_STRATEGY_INSIGHTS_SCAN,
) {
  const query = parse(researchStrategyInsightsQuerySchema, rawQuery);

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
  };

  const [totalWorkspaceRecords, totalSqlMatches, rowsRaw] = await Promise.all([
    db.researchRecord.count({ where: { organizationId } }),
    db.researchRecord.count({ where: sqlWhere }),
    db.researchRecord.findMany({
      where: sqlWhere,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: scanLimit + 1,
    }),
  ]);

  const scanWindowTruncated = rowsRaw.length > scanLimit;
  const rows = (scanWindowTruncated
    ? rowsRaw.slice(0, scanLimit)
    : rowsRaw) as unknown as EvaluableResearchRow[];

  const response = buildStrategyInsightsReport({
    filters: {
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
    },
    now,
    totalWorkspaceRecords,
    totalSqlMatches,
    scanLimit,
    scanWindowTruncated,
    rows,
  });

  const scopedResponse = { organizationId, ...response };

  if (findForbiddenStrategyLineageFields(scopedResponse).length > 0) {
    throw new Error(
      "Strategy insights response unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
