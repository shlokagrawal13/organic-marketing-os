import { Injectable, NotFoundException } from "@nestjs/common";
import { Db, idSchema, parse } from "./common";
import {
  MAX_PLATFORM_CREDIT_DETAIL_AUDITS,
  MAX_PLATFORM_CREDIT_DETAIL_ENTRIES,
  PLATFORM_CREDIT_RESERVATION_STATES,
  buildCreditCreatedAtFilter,
  classifyCreditEntrySource,
  classifyCreditReservationSource,
  evaluateCreditReservationResolution,
  platformCreditEntriesQuerySchema,
  platformCreditReservationsQuerySchema,
  roundCreditUsd,
  type PlatformCreditEntryKind,
  type PlatformCreditReservationState,
} from "../../../packages/core/platform-credits";

const RESERVATION_LIST_SELECT = {
  id: true,
  organizationId: true,
  reference: true,
  credits: true,
  consumed: true,
  state: true,
  createdAt: true,
  resolvedAt: true,
  organization: {
    select: {
      name: true,
      creditAccount: {
        select: { available: true, reserved: true },
      },
    },
  },
  job: {
    select: {
      id: true,
      task: true,
      status: true,
      attempts: true,
      error: true,
      createdAt: true,
      completedAt: true,
      usage: {
        select: {
          estimatedCostUsd: true,
          unknownOutcome: true,
        },
      },
    },
  },
  mediaGeneration: {
    select: {
      id: true,
      state: true,
      quotedCostUsd: true,
      quotedCredits: true,
      actualCostUsd: true,
      attachedRevision: true,
      error: true,
      createdAt: true,
      completedAt: true,
    },
  },
} as const;

type ReservationRow = {
  id: string;
  organizationId: string;
  reference: string;
  credits: number;
  consumed: number;
  state: string;
  createdAt: Date;
  resolvedAt: Date | null;
  organization: {
    name: string;
    creditAccount: { available: number; reserved: number } | null;
  };
  job: {
    id: string;
    task: string;
    status: string;
    attempts: number;
    error: string | null;
    createdAt: Date;
    completedAt: Date | null;
    usage: Array<{ estimatedCostUsd: number | null; unknownOutcome: boolean }>;
  } | null;
  mediaGeneration: {
    id: string;
    state: string;
    quotedCostUsd: number;
    quotedCredits: number;
    actualCostUsd: number | null;
    attachedRevision: number | null;
    error: string | null;
    createdAt: Date;
    completedAt: Date | null;
  } | null;
};

function summarizeAiUsageCost(
  usage: Array<{ estimatedCostUsd: number | null; unknownOutcome: boolean }>,
): {
  estimatedCostUsd: number | null;
  hasUnknownProviderOutcome: boolean;
} {
  let hasCost = false;
  let costSum = 0;
  let hasUnknownProviderOutcome = false;
  for (const row of usage) {
    if (typeof row.estimatedCostUsd === "number") {
      hasCost = true;
      costSum += row.estimatedCostUsd;
    }
    if (row.unknownOutcome) {
      hasUnknownProviderOutcome = true;
    }
  }
  return {
    estimatedCostUsd: hasCost ? roundCreditUsd(costSum) : null,
    hasUnknownProviderOutcome,
  };
}

function projectReservationSummary(row: ReservationRow) {
  const resolution = evaluateCreditReservationResolution({
    state: row.state,
    jobStatus: row.job?.status ?? null,
    mediaState: row.mediaGeneration?.state ?? null,
  });

  const aiUsage = row.job ? summarizeAiUsageCost(row.job.usage) : null;

  const linkedWork = row.job
    ? {
        kind: "ai" as const,
        id: row.job.id,
        taskOrKind: row.job.task,
        status: row.job.status,
        attempts: row.job.attempts,
        hasError: Boolean(row.job.error),
        hasUnknownProviderOutcome: aiUsage?.hasUnknownProviderOutcome ?? false,
        estimatedCostUsd: aiUsage?.estimatedCostUsd ?? null,
        quotedCostUsd: null as number | null,
        actualCostUsd: null as number | null,
        attachedRevision: null as number | null,
        createdAt: row.job.createdAt.toISOString(),
        completedAt: row.job.completedAt
          ? row.job.completedAt.toISOString()
          : null,
      }
    : row.mediaGeneration
      ? {
          kind: "media" as const,
          id: row.mediaGeneration.id,
          taskOrKind: "media",
          status: row.mediaGeneration.state,
          attempts: null as number | null,
          hasError: Boolean(row.mediaGeneration.error),
          hasUnknownProviderOutcome: row.mediaGeneration.state === "UNKNOWN",
          estimatedCostUsd: null as number | null,
          quotedCostUsd: row.mediaGeneration.quotedCostUsd,
          actualCostUsd: row.mediaGeneration.actualCostUsd,
          attachedRevision: row.mediaGeneration.attachedRevision,
          createdAt: row.mediaGeneration.createdAt.toISOString(),
          completedAt: row.mediaGeneration.completedAt
            ? row.mediaGeneration.completedAt.toISOString()
            : null,
        }
      : {
          kind: "unlinked" as const,
          id: null as string | null,
          taskOrKind: null as string | null,
          status: null as string | null,
          attempts: null as number | null,
          hasError: false,
          hasUnknownProviderOutcome: false,
          estimatedCostUsd: null as number | null,
          quotedCostUsd: null as number | null,
          actualCostUsd: null as number | null,
          attachedRevision: null as number | null,
          createdAt: null as string | null,
          completedAt: null as string | null,
        };

  return {
    id: row.id,
    organizationId: row.organizationId,
    organizationName: row.organization.name,
    state: row.state as PlatformCreditReservationState,
    credits: row.credits,
    consumed: row.consumed,
    remainingHeldCredits:
      row.state === "RESERVED" || row.state === "REVIEW" ? row.credits : 0,
    referenceSource: classifyCreditReservationSource(row.reference),
    resolvable: resolution.resolvable,
    resolveBlockedReason: resolution.blockedReason,
    accountBalance: row.organization.creditAccount
      ? {
          available: row.organization.creditAccount.available,
          reserved: row.organization.creditAccount.reserved,
        }
      : null,
    linkedWork,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

@Injectable()
export class PlatformCreditsService {
  constructor(private db: Db) {}

  private async ensureOrganizationExists(organizationId?: string) {
    if (!organizationId) return;
    const found = await this.db.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!found) throw new NotFoundException("Workspace not found.");
  }

  private buildPaginatedResult<T extends { id: string }, R>(
    query: { take: number },
    totalCount: number,
    rows: T[],
    mapItem: (row: T) => R,
  ) {
    const hasMore = rows.length > query.take;
    const pageRows = hasMore ? rows.slice(0, query.take) : rows;
    return {
      pagination: {
        take: query.take,
        totalCount,
        nextCursor: hasMore ? pageRows[pageRows.length - 1].id : null,
        hasMore,
      },
      items: pageRows.map(mapItem),
    };
  }

  async listReservations(rawQuery: Record<string, unknown>) {
    const query = parse(platformCreditReservationsQuerySchema, rawQuery);
    await this.ensureOrganizationExists(query.organizationId);

    const createdAt = buildCreditCreatedAtFilter(query);
    const baseScopeWhere = {
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(createdAt ? { createdAt } : {}),
    };

    const resolvableReviewWhere = {
      state: "REVIEW",
      AND: [
        {
          OR: [
            { job: { is: null } },
            {
              job: { is: { status: { notIn: ["QUEUED", "RUNNING"] as any } } },
            },
          ],
        },
        {
          OR: [
            { mediaGeneration: { is: null } },
            {
              mediaGeneration: {
                is: {
                  state: {
                    notIn: [
                      "QUEUED",
                      "SUBMITTING",
                      "PENDING",
                      "OUTPUT_READY",
                    ] as any,
                  },
                },
              },
            },
          ],
        },
      ],
    };

    const filters = [
      ...(query.onlyResolvable === true
        ? [resolvableReviewWhere]
        : query.onlyResolvable === false
          ? [{ NOT: resolvableReviewWhere }]
          : []),
      ...(query.state && query.onlyResolvable !== true
        ? [{ state: query.state }]
        : []),
    ];

    const listWhere = {
      ...baseScopeWhere,
      ...(filters.length ? { AND: filters } : {}),
    };

    const cursorOwned =
      !query.cursor ||
      (await this.db.creditReservation.findFirst({
        where: { ...listWhere, id: query.cursor },
        select: { id: true },
      }));

    const [stateGroups, resolvableReviewCount, totalCount, rows] =
      await Promise.all([
        this.db.creditReservation.groupBy({
          by: ["state"],
          where: baseScopeWhere,
          _count: { _all: true },
          _sum: { credits: true },
        }),
        this.db.creditReservation.count({
          where: {
            ...baseScopeWhere,
            ...resolvableReviewWhere,
          },
        }),
        this.db.creditReservation.count({ where: listWhere }),
        cursorOwned
          ? this.db.creditReservation.findMany({
              where: listWhere,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: RESERVATION_LIST_SELECT,
            })
          : Promise.resolve([]),
      ]);

    const byState: Record<PlatformCreditReservationState, number> = {
      RESERVED: 0,
      REVIEW: 0,
      SETTLED: 0,
      RELEASED: 0,
    };
    const heldCreditsByState: Record<"RESERVED" | "REVIEW", number> = {
      RESERVED: 0,
      REVIEW: 0,
    };
    let totalReservations = 0;

    for (const group of stateGroups) {
      totalReservations += group._count._all;
      if (
        (PLATFORM_CREDIT_RESERVATION_STATES as readonly string[]).includes(
          group.state,
        )
      ) {
        byState[group.state as PlatformCreditReservationState] =
          group._count._all;
        if (group.state === "RESERVED" || group.state === "REVIEW") {
          heldCreditsByState[group.state] = group._sum.credits ?? 0;
        }
      }
    }

    return {
      readOnly: true as const,
      queueSummary: {
        totalReservations,
        byState,
        heldCreditsByState,
        resolvableReviewCount,
        blockedReviewCount: Math.max(0, byState.REVIEW - resolvableReviewCount),
      },
      ...this.buildPaginatedResult(
        query,
        totalCount,
        rows as ReservationRow[],
        projectReservationSummary,
      ),
    };
  }

  async getReservationDetail(id: string) {
    const validId = parse(idSchema, id);
    const reservation = (await this.db.creditReservation.findUnique({
      where: { id: validId },
      select: RESERVATION_LIST_SELECT,
    })) as ReservationRow | null;

    if (!reservation) {
      throw new NotFoundException("Reservation not found.");
    }

    const [entries, auditEvents] = await Promise.all([
      this.db.creditEntry.findMany({
        where: {
          organizationId: reservation.organizationId,
          reference: reservation.reference,
        },
        orderBy: [{ sequence: "asc" }, { id: "asc" }],
        take: MAX_PLATFORM_CREDIT_DETAIL_ENTRIES,
        select: {
          id: true,
          kind: true,
          operationKey: true,
          reference: true,
          availableDelta: true,
          reservedDelta: true,
          availableAfter: true,
          reservedAfter: true,
          sequence: true,
          reason: true,
          actorId: true,
          createdAt: true,
        },
      }),
      this.db.auditLog.findMany({
        where: {
          organizationId: reservation.organizationId,
          entityId: reservation.id,
          action: "credits.review_resolved",
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_PLATFORM_CREDIT_DETAIL_AUDITS,
        select: {
          id: true,
          action: true,
          actorId: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      readOnly: true as const,
      reservation: projectReservationSummary(reservation),
      ledgerEntries: entries.map((entry) => ({
        id: entry.id,
        kind: entry.kind as PlatformCreditEntryKind,
        source: classifyCreditEntrySource(entry.operationKey, entry.reference),
        availableDelta: entry.availableDelta,
        reservedDelta: entry.reservedDelta,
        availableAfter: entry.availableAfter,
        reservedAfter: entry.reservedAfter,
        sequence: entry.sequence,
        reason: entry.reason,
        hasActor: Boolean(entry.actorId),
        actorId: entry.actorId ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
      resolutionAudits: auditEvents.map((audit) => ({
        id: audit.id,
        action: audit.action,
        actorId: audit.actorId ?? null,
        createdAt: audit.createdAt.toISOString(),
      })),
    };
  }

  async listEntries(rawQuery: Record<string, unknown>) {
    const query = parse(platformCreditEntriesQuerySchema, rawQuery);
    await this.ensureOrganizationExists(query.organizationId);

    const createdAt = buildCreditCreatedAtFilter(query);
    const sourceWhere =
      query.source === "ai"
        ? { reference: { startsWith: "ai:" } }
        : query.source === "media"
          ? { reference: { startsWith: "media:" } }
          : query.source === "admin"
            ? { operationKey: { startsWith: "admin:" } }
            : query.source === "billing"
              ? { operationKey: { startsWith: "billing:" } }
              : query.source === "other"
                ? {
                    NOT: [
                      { reference: { startsWith: "ai:" } },
                      { reference: { startsWith: "media:" } },
                      { operationKey: { startsWith: "admin:" } },
                      { operationKey: { startsWith: "billing:" } },
                    ],
                  }
                : {};

    const where = {
      ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...sourceWhere,
    };

    const cursorOwned =
      !query.cursor ||
      (await this.db.creditEntry.findFirst({
        where: { ...where, id: query.cursor },
        select: { id: true },
      }));

    const [aggregate, totalCount, rows] = await Promise.all([
      this.db.creditEntry.aggregate({
        where,
        _sum: {
          availableDelta: true,
          reservedDelta: true,
        },
      }),
      this.db.creditEntry.count({ where }),
      cursorOwned
        ? this.db.creditEntry.findMany({
            where,
            orderBy: [
              { createdAt: "desc" },
              { sequence: "desc" },
              { id: "desc" },
            ],
            take: query.take + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              organizationId: true,
              kind: true,
              operationKey: true,
              reference: true,
              availableDelta: true,
              reservedDelta: true,
              availableAfter: true,
              reservedAfter: true,
              sequence: true,
              reason: true,
              actorId: true,
              createdAt: true,
              organization: {
                select: { name: true },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    return {
      readOnly: true as const,
      summary: {
        totalEntriesInScope: totalCount,
        netAvailableDelta: aggregate._sum.availableDelta ?? 0,
        netReservedDelta: aggregate._sum.reservedDelta ?? 0,
      },
      ...this.buildPaginatedResult(query, totalCount, rows, (entry) => ({
        id: entry.id,
        organizationId: entry.organizationId,
        organizationName: entry.organization.name,
        kind: entry.kind as PlatformCreditEntryKind,
        source: classifyCreditEntrySource(entry.operationKey, entry.reference),
        availableDelta: entry.availableDelta,
        reservedDelta: entry.reservedDelta,
        availableAfter: entry.availableAfter,
        reservedAfter: entry.reservedAfter,
        sequence: entry.sequence,
        reason: entry.reason,
        hasActor: Boolean(entry.actorId),
        actorId: entry.actorId ?? null,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }
}
