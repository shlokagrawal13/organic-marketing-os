import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { ResearchCandidate } from "../../../packages/core/research-context";
import {
  MAX_STRATEGY_LINEAGE_SCAN,
  buildStrategyLineageRecord,
  extractStrategyResearchState,
  findForbiddenStrategyLineageFields,
  strategyLineageNotice,
  strategyLineageQuerySchema,
  type StrategyAgentRunState,
} from "../../../packages/core/research-lineage";
import { Db, idSchema, parse } from "./common";

export const strategyJobSelect = {
  id: true,
  organizationId: true,
  status: true,
  output: true,
  brandContext: true,
  createdAt: true,
  completedAt: true,
  agentRun: {
    select: {
      id: true,
      state: true,
      graphVersion: true,
      frozenContext: true,
      finalReview: true,
      reviewedAt: true,
    },
  },
} satisfies Prisma.AIJobSelect;

type StrategyJobRow = Prisma.AIJobGetPayload<{
  select: typeof strategyJobSelect;
}>;

export async function hydrateStrategyLineageRows(
  db: Db,
  organizationId: string,
  jobs: StrategyJobRow[],
  now: Date,
) {
  const sourceIds = new Set<string>();
  for (const job of jobs) {
    const extracted = extractStrategyResearchState(
      {
        organizationId,
        brandContext: job.brandContext,
        frozenContext: job.agentRun?.frozenContext,
      },
      now,
    );
    for (const item of extracted.evidence) {
      sourceIds.add(item.id);
    }
    const outputRecs = (
      job.output as
        | {
            recommendations?: Array<{
              sourceRefs?: Array<{ sourceId?: string }>;
            }>;
          }
        | null
        | undefined
    )?.recommendations;
    if (Array.isArray(outputRecs)) {
      for (const rec of outputRecs) {
        if (!Array.isArray(rec?.sourceRefs)) continue;
        for (const ref of rec.sourceRefs) {
          if (typeof ref?.sourceId === "string") sourceIds.add(ref.sourceId);
        }
      }
    }
  }

  const liveRows = sourceIds.size
    ? await db.researchRecord.findMany({
        where: {
          organizationId,
          id: { in: Array.from(sourceIds) },
        },
        select: {
          id: true,
          organizationId: true,
          revision: true,
          title: true,
          category: true,
          temporalScope: true,
          summary: true,
          sourceUrl: true,
          sourceLabel: true,
          observedAt: true,
          collectedAt: true,
          reviewedAt: true,
          market: true,
          language: true,
          provenance: true,
          reviewStatus: true,
          authorizedSource: true,
          insight: true,
        },
      })
    : [];

  const liveRowsById = new Map<string, ResearchCandidate>(
    liveRows.map((row) => [row.id, row as ResearchCandidate]),
  );

  return jobs.map((job) =>
    buildStrategyLineageRecord(
      {
        organizationId,
        jobId: job.id,
        jobStatus: job.status,
        createdAt: job.createdAt,
        completedAt: job.completedAt,
        brandContext: job.brandContext,
        output: job.output,
        agentRun: job.agentRun
          ? {
              id: job.agentRun.id,
              state: job.agentRun.state as StrategyAgentRunState,
              graphVersion: job.agentRun.graphVersion,
              frozenContext: job.agentRun.frozenContext,
              finalReview: job.agentRun.finalReview,
              reviewedAt: job.agentRun.reviewedAt,
            }
          : null,
        liveRowsById,
      },
      now,
    ),
  );
}

export async function queryWorkspaceStrategyLineage(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  now = new Date(),
) {
  const query = parse(strategyLineageQuerySchema, rawQuery);
  const where: Prisma.AIJobWhereInput = {
    organizationId,
    task: "strategy",
    ...(query.agentState
      ? { agentRun: { is: { organizationId, state: query.agentState } } }
      : {}),
  };

  if (query.cursor) {
    const cursorRow = await db.aIJob.findFirst({
      where: { id: query.cursor, ...where },
      select: { id: true },
    });
    if (!cursorRow) {
      return {
        readOnly: true as const,
        checkedAt: now.toISOString(),
        notice: strategyLineageNotice,
        summary: {
          evaluatedJobs: 0,
          currentContextJobs: 0,
          staleOrChangedJobs: 0,
          staleOrChangedCitedJobs: 0,
          assumptionOnlyJobs: 0,
          noEvidenceOrLegacyJobs: 0,
        },
        take: query.take,
        nextCursor: null,
        hasMore: false,
        items: [],
      };
    }
  }

  const scanLimit = query.staleOnly
    ? MAX_STRATEGY_LINEAGE_SCAN + 1
    : query.take + 1;
  const rows = await db.aIJob.findMany({
    where,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    take: scanLimit,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: strategyJobSelect,
  });
  const scannedRows = query.staleOnly
    ? rows.slice(0, MAX_STRATEGY_LINEAGE_SCAN)
    : rows;

  const hydratedAll = await hydrateStrategyLineageRows(
    db,
    organizationId,
    scannedRows,
    now,
  );

  const filtered = query.staleOnly
    ? hydratedAll.filter((item) => item.staleSummary.hasStaleOrChangedSources)
    : hydratedAll;

  const hasMore =
    filtered.length > query.take ||
    (Boolean(query.staleOnly) && rows.length > MAX_STRATEGY_LINEAGE_SCAN);
  const pageRecords = hasMore ? filtered.slice(0, query.take) : filtered;
  const nextCursor = !hasMore
    ? null
    : filtered.length > query.take
      ? pageRecords[pageRecords.length - 1]!.jobId
      : scannedRows[scannedRows.length - 1]!.id;

  const summary = {
    evaluatedJobs: hydratedAll.length,
    currentContextJobs: hydratedAll.filter(
      (i) => i.staleSummary.liveContextState === "CURRENT",
    ).length,
    staleOrChangedJobs: hydratedAll.filter(
      (i) => i.staleSummary.hasStaleOrChangedSources,
    ).length,
    staleOrChangedCitedJobs: hydratedAll.filter(
      (i) => i.staleSummary.hasStaleOrChangedCitedSources,
    ).length,
    assumptionOnlyJobs: hydratedAll.filter(
      (i) => i.staleSummary.liveContextState === "ASSUMPTION_ONLY",
    ).length,
    noEvidenceOrLegacyJobs: hydratedAll.filter((i) =>
      ["NO_CAPTURED_EVIDENCE", "LEGACY_NOT_CAPTURED"].includes(
        i.staleSummary.liveContextState,
      ),
    ).length,
  };

  const items = pageRecords.map((record) => ({
    jobId: record.jobId,
    jobStatus: record.jobStatus,
    agentRunId: record.agentRunId,
    agentRunState: record.agentRunState,
    reviewedAt: record.reviewedAt,
    sourceApprovalRevalidatedAt: record.sourceApprovalRevalidatedAt,
    capturedAt: record.capturedAt,
    selection: record.selection,
    coverage: record.coverage,
    staleSummary: record.staleSummary,
    capturedSourceIds: record.capturedSources.map((source) => ({
      sourceId: source.sourceId,
      capturedRevision: source.capturedRevision,
      liveStatus: source.liveStatus,
      isLiveCurrent: source.isLiveCurrent,
    })),
    createdAt: record.createdAt,
    completedAt: record.completedAt,
  }));

  const response = {
    readOnly: true as const,
    checkedAt: now.toISOString(),
    notice: strategyLineageNotice,
    summary,
    take: query.take,
    nextCursor,
    hasMore,
    items,
  };

  if (findForbiddenStrategyLineageFields(response).length > 0) {
    throw new Error(
      "Strategy lineage summary unexpectedly included restricted fields.",
    );
  }

  return response;
}

export async function getWorkspaceStrategyJobLineage(
  db: Db,
  organizationId: string,
  jobId: string,
  now = new Date(),
) {
  const validJobId = idSchema.parse(jobId);
  const job = await db.aIJob.findFirst({
    where: { id: validJobId, organizationId, task: "strategy" },
    select: strategyJobSelect,
  });
  if (!job) {
    throw new NotFoundException("Strategy job not found.");
  }

  const [detail] = await hydrateStrategyLineageRows(
    db,
    organizationId,
    [job],
    now,
  );
  if (!detail) {
    throw new NotFoundException("Strategy job not found.");
  }

  const response = {
    readOnly: true as const,
    notice: strategyLineageNotice,
    ...detail,
    organizationId,
  };

  if (findForbiddenStrategyLineageFields(response).length > 0) {
    throw new Error(
      "Strategy lineage detail unexpectedly included restricted fields.",
    );
  }

  return response;
}
