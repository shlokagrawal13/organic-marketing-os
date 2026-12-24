import { Prisma } from "@prisma/client";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import {
  AUDIENCE_COMMUNITY_CATEGORIES,
  MAX_AUDIENCE_COMMUNITY_SCAN,
  buildAudienceCommunityReport,
  researchAudienceCommunityQuerySchema,
} from "../../../packages/core/research-audience-community";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceAudienceCommunityQa(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_AUDIENCE_COMMUNITY_SCAN,
) {
  const query = parse(researchAudienceCommunityQuerySchema, rawQuery);

  const categoryFilter: Prisma.ResearchRecordWhereInput = query.category
    ? { category: query.category }
    : { category: { in: [...AUDIENCE_COMMUNITY_CATEGORIES] } };

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    ...categoryFilter,
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
  };

  const [
    totalWorkspaceRecords,
    totalCategoryRecords,
    totalSqlMatches,
    rowsRaw,
  ] = await Promise.all([
    db.researchRecord.count({ where: { organizationId } }),
    db.researchRecord.count({
      where: {
        organizationId,
        category: { in: [...AUDIENCE_COMMUNITY_CATEGORIES] },
      },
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

  const response = buildAudienceCommunityReport({
    filters: {
      category: query.category ?? null,
      signal: query.signal ?? null,
      topic: query.topic ?? null,
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
    },
    now,
    totalWorkspaceRecords,
    totalCategoryRecords,
    totalSqlMatches,
    scanLimit,
    scanWindowTruncated,
    rows,
  });

  const scopedResponse = { organizationId, ...response };

  if (findForbiddenStrategyLineageFields(scopedResponse).length > 0) {
    throw new Error(
      "Audience & community Q&A response unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
