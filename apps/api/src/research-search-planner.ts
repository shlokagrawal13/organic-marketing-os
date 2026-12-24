import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import {
  MAX_SEARCH_PLANNER_SCAN,
  buildSearchPlannerReport,
  researchSearchPlannerQuerySchema,
} from "../../../packages/core/research-search-planner";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceSearchPlanner(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_SEARCH_PLANNER_SCAN,
  viewerUserId?: string,
) {
  const query = parse(researchSearchPlannerQuerySchema, rawQuery);

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    category: "SEARCH",
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
  };

  const [totalWorkspaceRecords, totalSearchRecords, totalSqlMatches, rowsRaw] =
    await Promise.all([
      db.researchRecord.count({ where: { organizationId } }),
      db.researchRecord.count({
        where: { organizationId, category: "SEARCH" },
      }),
      db.researchRecord.count({ where: sqlWhere }),
      db.researchRecord.findMany({
        where: sqlWhere,
        orderBy: [
          { observedAt: "desc" },
          { updatedAt: "desc" },
          { id: "desc" },
        ],
        take: scanLimit + 1,
      }),
    ]);

  const scanWindowTruncated = rowsRaw.length > scanLimit;
  const rows = (scanWindowTruncated
    ? rowsRaw.slice(0, scanLimit)
    : rowsRaw) as unknown as EvaluableResearchRow[];

  const response = buildSearchPlannerReport({
    filters: {
      intent: query.intent ?? null,
      query: query.query ?? null,
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
    },
    now,
    totalWorkspaceRecords,
    totalSearchRecords,
    totalSqlMatches,
    scanLimit,
    scanWindowTruncated,
    ...(viewerUserId !== undefined ? { viewerUserId } : {}),
    rows,
  });

  const scopedResponse = { organizationId, ...response };

  if (findForbiddenStrategyLineageFields(scopedResponse).length > 0) {
    throw new Error(
      "Search planner response unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
