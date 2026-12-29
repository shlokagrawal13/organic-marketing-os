import { Prisma } from "@prisma/client";
import {
  MAX_SEASONAL_OPPORTUNITIES_SCAN,
  buildSeasonalOpportunitiesReport,
  researchSeasonalQuerySchema,
  type SeasonalCandidateRow,
} from "../../../packages/core/research-seasonal-opportunities";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  escapeIlikeLiteral,
} from "./research-explorer";

function buildSeasonalScopeWhere(
  organizationId: string,
  market?: string,
  language?: string,
): Prisma.ResearchRecordWhereInput {
  const langWhere = buildMarketLanguageWhere({ language });
  if (!market) {
    return {
      organizationId,
      category: "SEASONAL",
      ...langWhere,
    };
  }
  const escaped = escapeIlikeLiteral(market);
  return {
    AND: [
      { organizationId, category: "SEASONAL", ...langWhere },
      {
        OR: [
          { market: { equals: escaped, mode: "insensitive" } },
          { market: "" },
          { market: { equals: "global", mode: "insensitive" } },
          { market: { equals: "worldwide", mode: "insensitive" } },
          { market: { equals: "all markets", mode: "insensitive" } },
        ],
      },
    ],
  };
}

export async function queryWorkspaceSeasonalOpportunities(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_SEASONAL_OPPORTUNITIES_SCAN,
) {
  const query = parse(researchSeasonalQuerySchema, rawQuery);
  const scopeWhere = buildSeasonalScopeWhere(
    organizationId,
    query.market,
    query.language,
  );

  // Keep the coverage counts and bounded results consistent during concurrent edits.
  const [
    totalWorkspaceRecords,
    totalSeasonalRecords,
    totalMatchingScopeRecords,
    rawRows,
  ] = await db.$transaction(
    [
      db.researchRecord.count({ where: { organizationId } }),
      db.researchRecord.count({
        where: { organizationId, category: "SEASONAL" },
      }),
      db.researchRecord.count({ where: scopeWhere }),
      db.researchRecord.findMany({
        where: scopeWhere,
        orderBy: [
          { observedAt: "desc" },
          { updatedAt: "desc" },
          { id: "desc" },
        ],
        take: scanLimit + 1,
        select: {
          id: true,
          organizationId: true,
          revision: true,
          title: true,
          category: true,
          temporalScope: true,
          summary: true,
          insight: true,
          sourceUrl: true,
          sourceLabel: true,
          observedAt: true,
          market: true,
          language: true,
          authorizedSource: true,
          provenance: true,
          collectedAt: true,
          updatedAt: true,
          reviewStatus: true,
          reviewedAt: true,
        },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const scanTruncated = rawRows.length > scanLimit;
  const rows = (scanTruncated
    ? rawRows.slice(0, scanLimit)
    : rawRows) as unknown as SeasonalCandidateRow[];

  return buildSeasonalOpportunitiesReport({
    organizationId,
    rows,
    market: query.market,
    language: query.language,
    now,
    verifiedPage: query.verifiedPage,
    reviewPage: query.reviewPage,
    pageSize: query.pageSize,
    totalWorkspaceRecords,
    totalSeasonalRecords,
    totalMatchingScopeRecords,
    scanLimit,
    scanTruncated,
  });
}
