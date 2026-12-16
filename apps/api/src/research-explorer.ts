import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  MAX_RESEARCH_EXPLORER_SCAN,
  evaluateResearchRecordView,
  researchExplorerQuerySchema,
  type EvaluableResearchRow,
  type ResearchExplorerQuery,
} from "../../../packages/core/research-explorer";
import { Db, parse } from "./common";

const CHUNK_SIZE = 100;

export function escapeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function buildMarketLanguageWhere(filters: {
  market?: string;
  language?: string;
}): Prisma.ResearchRecordWhereInput {
  return {
    ...(filters.market
      ? {
          market: {
            equals: escapeIlikeLiteral(filters.market),
            mode: "insensitive" as const,
          },
        }
      : {}),
    ...(filters.language
      ? {
          language: {
            equals: escapeIlikeLiteral(filters.language),
            mode: "insensitive" as const,
          },
        }
      : {}),
  };
}

export function buildObservedDateRangeWhere(
  observedFrom?: string,
  observedTo?: string,
): Prisma.ResearchRecordWhereInput {
  const fromDate = observedFrom
    ? new Date(`${observedFrom}T00:00:00.000Z`)
    : undefined;
  const toDate = observedTo
    ? new Date(`${observedTo}T23:59:59.999Z`)
    : undefined;
  if (!fromDate && !toDate) return {};
  return {
    observedAt: {
      not: null,
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    },
  };
}

export function buildResearchExplorerSqlWhere(
  organizationId: string,
  query: ResearchExplorerQuery,
): Prisma.ResearchRecordWhereInput {
  return {
    organizationId,
    ...(query.category ? { category: query.category } : {}),
    ...(query.reviewStatus ? { reviewStatus: query.reviewStatus } : {}),
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
  };
}

function withKeysetCursor(
  baseWhere: Prisma.ResearchRecordWhereInput,
  cursorUpdatedAt: Date,
  cursorId: string,
): Prisma.ResearchRecordWhereInput {
  return {
    AND: [
      baseWhere,
      {
        OR: [
          { updatedAt: { lt: cursorUpdatedAt } },
          { updatedAt: cursorUpdatedAt, id: { lt: cursorId } },
        ],
      },
    ],
  };
}

export async function queryWorkspaceResearchExplorer(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_RESEARCH_EXPLORER_SCAN,
) {
  const query = parse(researchExplorerQuerySchema, rawQuery);
  const baseWhere = buildResearchExplorerSqlWhere(organizationId, query);

  const [totalWorkspaceRecords, totalSqlMatches, cursorRow] = await Promise.all(
    [
      db.researchRecord.count({ where: { organizationId } }),
      db.researchRecord.count({ where: baseWhere }),
      query.cursor
        ? db.researchRecord.findFirst({
            where: { AND: [baseWhere, { id: query.cursor }] },
            select: { id: true, updatedAt: true },
          })
        : Promise.resolve(null),
    ],
  );

  if (query.cursor && !cursorRow) {
    throw new BadRequestException(
      "Research pagination cursor is invalid for this workspace or active filters.",
    );
  }

  let keysetUpdatedAt = cursorRow?.updatedAt ?? null;
  let keysetId = cursorRow?.id ?? null;

  const orderBy = [{ updatedAt: "desc" as const }, { id: "desc" as const }];

  if (!query.freshness) {
    const pagedWhere =
      keysetUpdatedAt && keysetId
        ? withKeysetCursor(baseWhere, keysetUpdatedAt, keysetId)
        : baseWhere;

    const rows = await db.researchRecord.findMany({
      where: pagedWhere,
      orderBy,
      take: query.take + 1,
    });
    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    const items = pageRows.map((record) =>
      evaluateResearchRecordView(
        record as unknown as EvaluableResearchRow,
        now,
      ),
    );
    const nextCursor =
      hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    return {
      readOnly: true as const,
      checkedAt: now.toISOString(),
      take: query.take,
      nextCursor,
      hasMore,
      scanWindowTruncated: false,
      scannedCount: pageRows.length,
      exactTotalMatching: totalSqlMatches,
      totalSqlMatches,
      totalWorkspaceRecords,
      observedDateFilterApplied: Boolean(
        query.observedFrom || query.observedTo,
      ),
      filters: {
        category: query.category ?? null,
        reviewStatus: query.reviewStatus ?? null,
        freshness: null,
        market: query.market ?? null,
        language: query.language ?? null,
        observedFrom: query.observedFrom ?? null,
        observedTo: query.observedTo ?? null,
      },
      notice: hasMore
        ? "Showing one bounded page of matching saved observations. Older matching records exist in this workspace."
        : "Counts reflect stored manual observations matching active filters; they do not establish live reachability or completeness.",
      items,
    };
  }

  // Runtime freshness depends on URL validation, 30-day age, and IANA calendar
  // expiry; scan bounded deterministic keyset chunks so matching older records
  // beyond record #100 are found without dropping filters behind pagination.
  const matched: Array<ReturnType<typeof evaluateResearchRecordView>> = [];
  let scannedCount = 0;
  let lastScannedId: string | null = null;
  let exhaustReached = false;

  while (matched.length <= query.take && scannedCount < scanLimit) {
    const remainingBudget = scanLimit - scannedCount;
    const batchTake = Math.min(CHUNK_SIZE, remainingBudget);
    const chunkWhere =
      keysetUpdatedAt && keysetId
        ? withKeysetCursor(baseWhere, keysetUpdatedAt, keysetId)
        : baseWhere;

    const batch = await db.researchRecord.findMany({
      where: chunkWhere,
      orderBy,
      take: batchTake,
    });

    if (batch.length === 0) {
      exhaustReached = true;
      break;
    }

    for (const row of batch) {
      scannedCount += 1;
      lastScannedId = row.id;
      keysetUpdatedAt = row.updatedAt;
      keysetId = row.id;
      const evaluated = evaluateResearchRecordView(
        row as unknown as EvaluableResearchRow,
        now,
      );
      if (evaluated.freshness === query.freshness) {
        matched.push(evaluated);
        if (matched.length > query.take) break;
      }
    }

    if (batch.length < batchTake && matched.length <= query.take) {
      exhaustReached = true;
      break;
    }
  }

  const hasExtraMatch = matched.length > query.take;
  const items = hasExtraMatch ? matched.slice(0, query.take) : matched;
  let hitScanCap = !exhaustReached && !hasExtraMatch;
  if (hitScanCap && keysetUpdatedAt && keysetId) {
    const remainingCandidate = await db.researchRecord.findFirst({
      where: withKeysetCursor(baseWhere, keysetUpdatedAt, keysetId),
      orderBy,
      select: { id: true },
    });
    if (!remainingCandidate) {
      exhaustReached = true;
      hitScanCap = false;
    }
  }
  const hasMoreAfterLast = hasExtraMatch || hitScanCap;

  const nextCursor = hasExtraMatch
    ? items[items.length - 1]!.id
    : hitScanCap
      ? lastScannedId
      : null;

  return {
    readOnly: true as const,
    checkedAt: now.toISOString(),
    take: query.take,
    nextCursor,
    hasMore: hasMoreAfterLast,
    scanWindowTruncated: hitScanCap,
    scannedCount,
    exactTotalMatching: null,
    totalSqlMatches,
    totalWorkspaceRecords,
    observedDateFilterApplied: Boolean(query.observedFrom || query.observedTo),
    filters: {
      category: query.category ?? null,
      reviewStatus: query.reviewStatus ?? null,
      freshness: query.freshness,
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
    },
    notice: hitScanCap
      ? `Scanned ${scannedCount} matching SQL candidates to evaluate ${query.freshness} freshness; load more to scan older workspace records.`
      : hasExtraMatch
        ? "Showing one bounded page after evaluating freshness; older matching observations exist."
        : "Counts reflect stored manual observations evaluated as of checkedAt; they do not establish live reachability or completeness.",
    items,
  };
}
