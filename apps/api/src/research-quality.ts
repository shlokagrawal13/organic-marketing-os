import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import {
  MAX_RESEARCH_QUALITY_SCAN,
  assessResearchQualityRows,
  researchQualityQuerySchema,
} from "../../../packages/core/research-quality";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceResearchQuality(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_RESEARCH_QUALITY_SCAN,
) {
  const query = parse(researchQualityQuerySchema, rawQuery);

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    ...(query.category ? { category: query.category } : {}),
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

  const response = assessResearchQualityRows({
    filters: {
      category: query.category ?? null,
      confidenceTier: query.confidenceTier ?? null,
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
      "Research quality report unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
