import { Prisma } from "@prisma/client";
import {
  MAX_CITATIONS_SCAN,
  buildWorkspaceCitationReport,
  researchCitationsQuerySchema,
  type LinkedStrategyJobCitationRef,
  type StrategyLineageSummaryView,
} from "../../../packages/core/research-citations";
import type { EvaluableResearchRow } from "../../../packages/core/research-explorer";
import { findForbiddenStrategyLineageFields } from "../../../packages/core/research-lineage";
import { Db, parse } from "./common";
import {
  buildMarketLanguageWhere,
  buildObservedDateRangeWhere,
} from "./research-explorer";
import {
  hydrateStrategyLineageRows,
  strategyJobSelect,
} from "./research-lineage";

const MAX_RECENT_LINEAGE_JOBS = 20;

export async function loadCitationLineageContext(
  db: Db,
  organizationId: string,
  now = new Date(),
) {
  const strategyJobsRaw = await db.aIJob.findMany({
    where: { organizationId, task: "strategy" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_RECENT_LINEAGE_JOBS,
    select: strategyJobSelect,
  });

  const hydratedLineage = await hydrateStrategyLineageRows(
    db,
    organizationId,
    strategyJobsRaw,
    now,
  );

  const sourceJobRefsByRecordId = new Map<
    string,
    LinkedStrategyJobCitationRef[]
  >();
  const lineageJobs: StrategyLineageSummaryView[] = [];

  for (const detail of hydratedLineage) {
    const staleOrDriftedCount = detail.capturedSources.filter(
      (source) => !source.isLiveCurrent || source.excludedAtExecution,
    ).length;

    lineageJobs.push({
      jobId: detail.jobId,
      jobStatus: detail.jobStatus,
      agentRunId: detail.agentRunId,
      agentRunState: detail.agentRunState,
      graphVersion: detail.graphVersion,
      reviewedAt: detail.reviewedAt,
      capturedAt: detail.capturedAt,
      createdAt: detail.createdAt,
      completedAt: detail.completedAt,
      selection: detail.selection
        ? {
            categories: [...detail.selection.categories],
            market: detail.selection.market,
            language: detail.selection.language,
          }
        : null,
      staleSummary: detail.staleSummary,
      capturedSourceCount: detail.capturedSources.length,
      staleOrDriftedCount,
    });

    const recsBySourceId = new Map<string, string[]>();
    for (const rec of detail.recommendations) {
      for (const ref of rec.references) {
        const list = recsBySourceId.get(ref.sourceId) ?? [];
        if (!list.includes(rec.id)) list.push(rec.id);
        recsBySourceId.set(ref.sourceId, list);
      }
    }

    for (const source of detail.capturedSources) {
      const refs = sourceJobRefsByRecordId.get(source.sourceId) ?? [];
      refs.push({
        jobId: detail.jobId,
        jobStatus: detail.jobStatus,
        agentState: detail.agentRunState,
        capturedRevision: source.capturedRevision,
        capturedStatus: source.liveStatus,
        recommendationIds: recsBySourceId.get(source.sourceId) ?? [],
      });
      sourceJobRefsByRecordId.set(source.sourceId, refs);
    }
  }

  return { sourceJobRefsByRecordId, lineageJobs };
}

export async function queryWorkspaceResearchCitations(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
  scanLimit = MAX_CITATIONS_SCAN,
) {
  const query = parse(researchCitationsQuerySchema, rawQuery);

  const sqlWhere: Prisma.ResearchRecordWhereInput = {
    organizationId,
    ...(query.category ? { category: query.category } : {}),
    ...buildMarketLanguageWhere(query),
    ...buildObservedDateRangeWhere(query.observedFrom, query.observedTo),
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

  const response = buildWorkspaceCitationReport({
    filters: {
      category: query.category ?? null,
      status: query.status ?? null,
      domain: query.domain ?? null,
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
    sourceJobRefsByRecordId: lineageContext.sourceJobRefsByRecordId,
    lineageJobs: lineageContext.lineageJobs,
  });

  const scopedResponse = { organizationId, ...response };

  if (findForbiddenStrategyLineageFields(scopedResponse).length > 0) {
    throw new Error(
      "Research citation report unexpectedly included restricted fields.",
    );
  }

  return scopedResponse;
}
