import { BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  MAX_BRIEF_CANDIDATES_SCAN,
  buildAssembledContentBrief,
  buildBriefCandidatesResponse,
  isRowEligibleForBrief,
  researchBriefAssembleSchema,
  researchBriefCandidatesQuerySchema,
} from "../../../packages/core/research-brief";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";

export async function queryWorkspaceResearchBriefCandidates(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_BRIEF_CANDIDATES_SCAN,
  viewerUserId: string | null = null,
) {
  const query = parse(researchBriefCandidatesQuerySchema, rawQuery);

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

  const response = buildBriefCandidatesResponse({
    viewerUserId,
    filters: {
      category: query.category ?? null,
      market: query.market ?? null,
      language: query.language ?? null,
      observedFrom: query.observedFrom ?? null,
      observedTo: query.observedTo ?? null,
      q: query.q ?? null,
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
      "Brief candidates response unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}

export async function assembleWorkspaceContentBrief(
  db: Db,
  organizationId: string,
  rawBody: unknown,
  now = new Date(),
) {
  const input = parse(researchBriefAssembleSchema, rawBody);

  const foundRows = (await db.researchRecord.findMany({
    where: {
      organizationId,
      id: { in: input.selectedSourceIds },
    },
  })) as unknown as EvaluableResearchRow[];

  const byId = new Map(foundRows.map((row) => [row.id, row]));
  const rejectedSources: string[] = [];

  for (const id of input.selectedSourceIds) {
    const row = byId.get(id);
    if (!row) {
      rejectedSources.push(
        `${id}: Source not found in this workspace (deleted or belongs to another organization).`,
      );
      continue;
    }
    const expectedRev = input.expectedRevisions?.[id];
    if (expectedRev !== undefined && row.revision !== expectedRev) {
      rejectedSources.push(
        `${row.title} (${id}): Revised from r${expectedRev} to r${row.revision}; refresh candidates before assembling.`,
      );
      continue;
    }
    const eligibility = isRowEligibleForBrief(row, now);
    if (!eligibility.eligible) {
      rejectedSources.push(`${row.title} (${id}): ${eligibility.reason}`);
    }
  }

  if (rejectedSources.length > 0) {
    throw new BadRequestException(
      `Cannot assemble brief with ineligible or changed sources: ${rejectedSources.join(" | ")}`,
    );
  }

  const response = buildAssembledContentBrief({
    input,
    selectedRows: input.selectedSourceIds.map((id) => byId.get(id)!),
    now,
  });

  const scopedResponse = { organizationId, ...response };

  if (findForbiddenStrategyLineageFields(scopedResponse).length > 0) {
    throw new Error(
      "Assembled content brief unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
