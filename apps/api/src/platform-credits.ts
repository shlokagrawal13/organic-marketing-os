import type { Prisma } from "@prisma/client";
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
      organizationId: true,
      task: true,
      status: true,
      attempts: true,
      error: true,
      createdAt: true,
      completedAt: true,
      usage: {
        select: {
          organizationId: true,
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
      organizationId: true,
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

type ReservationRow = Prisma.CreditReservationGetPayload<{
  select: typeof RESERVATION_LIST_SELECT;
}>;

function summarizeAiUsageCost(
  usage: Array<{ estimatedCostUsd: number | null; unknownOutcome: boolean }>,
): {
  estimatedCostUsd: number | null;
  hasUnknownProviderOutcome: boolean;
} {
  let fullyPriced = usage.length > 0;
  let costSum = 0;
  let hasUnknownProviderOutcome = false;
  for (const row of usage) {
    if (typeof row.estimatedCostUsd === "number") {
      costSum += row.estimatedCostUsd;
    } else fullyPriced = false;
    if (row.unknownOutcome) {
      hasUnknownProviderOutcome = true;
    }
  }
  return {
    estimatedCostUsd: fullyPriced ? roundCreditUsd(costSum) : null,
    hasUnknownProviderOutcome,
  };
}

function projectReservationSummary(row: ReservationRow) {
  if (
    (row.job &&
      (row.job.organizationId !== row.organizationId ||
        row.job.usage.some((u) => u.organizationId !== row.organizationId))) ||
    (row.mediaGeneration &&
      row.mediaGeneration.organizationId !== row.organizationId)
  )
    throw new NotFoundException("Reservation not found.");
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

const ENTRY_SELECT = {
  id: true,
  kind: true,
  operationKey: true,
  reference: true,
  availableDelta: true,
  reservedDelta: true,
  availableAfter: true,
  reservedAfter: true,
  sequence: true,
  actorId: true,
  createdAt: true,
} as const;
function projectEntry(
  entry: Prisma.CreditEntryGetPayload<{ select: typeof ENTRY_SELECT }>,
) {
  return {
    id: entry.id,
    kind: entry.kind as PlatformCreditEntryKind,
    source: classifyCreditEntrySource(entry.operationKey, entry.reference),
    availableDelta: entry.availableDelta,
    reservedDelta: entry.reservedDelta,
    availableAfter: entry.availableAfter,
    reservedAfter: entry.reservedAfter,
    sequence: entry.sequence,
    hasActor: Boolean(entry.actorId),
    actorId: entry.actorId ?? null,
    createdAt: entry.createdAt.toISOString(),
  };
}

@Injectable()
export class PlatformCreditsService {
  constructor(private db: Db) {}

  private readSnapshot<T>(read: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return read(tx);
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
  private async ensureOrganizationExists(
    tx: Prisma.TransactionClient,
    organizationId?: string,
  ) {
    if (!organizationId) return;
    const found = await tx.organization.findUnique({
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
    return this.readSnapshot(async (tx) => {
      await this.ensureOrganizationExists(tx, query.organizationId);

      const createdAt = buildCreditCreatedAtFilter(query);
      const baseScopeWhere = {
        ...(query.organizationId
          ? { organizationId: query.organizationId }
          : {}),
        ...(createdAt ? { createdAt } : {}),
      };

      const resolvableReviewWhere: Prisma.CreditReservationWhereInput = {
        state: "REVIEW",
        AND: [
          {
            OR: [
              { job: { is: null } },
              {
                job: { is: { status: { notIn: ["QUEUED", "RUNNING"] } } },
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
                      ],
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
        (await tx.creditReservation.findFirst({
          where: { ...listWhere, id: query.cursor },
          select: { id: true },
        }));

      const [stateGroups, resolvableReviewCount, totalCount, rows] =
        await Promise.all([
          tx.creditReservation.groupBy({
            by: ["state"],
            where: baseScopeWhere,
            _count: { _all: true },
            _sum: { credits: true },
          }),
          tx.creditReservation.count({
            where: {
              ...baseScopeWhere,
              ...resolvableReviewWhere,
            },
          }),
          tx.creditReservation.count({ where: listWhere }),
          cursorOwned
            ? tx.creditReservation.findMany({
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
          blockedReviewCount: Math.max(
            0,
            byState.REVIEW - resolvableReviewCount,
          ),
        },
        appliedFilters: query,
        ...this.buildPaginatedResult(
          query,
          totalCount,
          rows,
          projectReservationSummary,
        ),
      };
    });
  }

  async getReservationDetail(id: string) {
    const validId = parse(idSchema, id);
    return this.readSnapshot(async (tx) => {
      const reservation = await tx.creditReservation.findUnique({
        where: { id: validId },
        select: RESERVATION_LIST_SELECT,
      });

      if (!reservation) {
        throw new NotFoundException("Reservation not found.");
      }

      const [entries, auditEvents] = await Promise.all([
        tx.creditEntry.findMany({
          where: {
            organizationId: reservation.organizationId,
            reference: reservation.reference,
            operationKey: {
              in: ["reserve:" + reservation.id, "settle:" + reservation.id],
            },
          },
          orderBy: [{ sequence: "asc" }, { id: "asc" }],
          take: MAX_PLATFORM_CREDIT_DETAIL_ENTRIES,
          select: { ...ENTRY_SELECT, organizationId: true },
        }),
        tx.auditLog.findMany({
          where: {
            organizationId: reservation.organizationId,
            entityId: reservation.id,
            action: "credits.review_resolved",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: MAX_PLATFORM_CREDIT_DETAIL_AUDITS,
          select: {
            id: true,
            organizationId: true,
            entityId: true,
            action: true,
            actorId: true,
            createdAt: true,
          },
        }),
      ]);

      return {
        readOnly: true as const,
        reservation: projectReservationSummary(reservation),
        ledgerEntries: entries.map((e) => ({
          ...projectEntry(e),
          organizationId: e.organizationId,
          reservationId: reservation.id,
        })),
        resolutionAudits: auditEvents.map((audit) => ({
          id: audit.id,
          organizationId: audit.organizationId,
          reservationId: audit.entityId,
          action: audit.action,
          actorId: audit.actorId ?? null,
          createdAt: audit.createdAt.toISOString(),
        })),
      };
    });
  }

  async listEntries(rawQuery: Record<string, unknown>) {
    const query = parse(platformCreditEntriesQuerySchema, rawQuery);
    return this.readSnapshot(async (tx) => {
      await this.ensureOrganizationExists(tx, query.organizationId);

      const createdAt = buildCreditCreatedAtFilter(query);
      // Billing references can start with ai: or media:. Match the operation
      // key first, just as classifyCreditEntrySource does for returned rows.
      const grants = [
        { operationKey: { startsWith: "admin:" } },
        { operationKey: { startsWith: "billing:" } },
      ];
      const sourceWhere =
        query.source === "admin" || query.source === "billing"
          ? { operationKey: { startsWith: query.source + ":" } }
          : query.source === "ai" || query.source === "media"
            ? { NOT: grants, reference: { startsWith: query.source + ":" } }
            : query.source === "other"
              ? {
                  NOT: [
                    ...grants,
                    { reference: { startsWith: "ai:" } },
                    { reference: { startsWith: "media:" } },
                  ],
                }
              : {};

      const where = {
        ...(query.organizationId
          ? { organizationId: query.organizationId }
          : {}),
        ...(query.kind ? { kind: query.kind } : {}),
        ...(createdAt ? { createdAt } : {}),
        ...sourceWhere,
      };

      const cursorOwned =
        !query.cursor ||
        (await tx.creditEntry.findFirst({
          where: { ...where, id: query.cursor },
          select: { id: true },
        }));

      const [aggregate, totalCount, rows] = await Promise.all([
        tx.creditEntry.aggregate({
          where,
          _sum: {
            availableDelta: true,
            reservedDelta: true,
          },
        }),
        tx.creditEntry.count({ where }),
        cursorOwned
          ? tx.creditEntry.findMany({
              where,
              orderBy: [
                { createdAt: "desc" },
                { sequence: "desc" },
                { id: "desc" },
              ],
              take: query.take + 1,
              ...(query.cursor
                ? { cursor: { id: query.cursor }, skip: 1 }
                : {}),
              select: {
                organizationId: true,
                ...ENTRY_SELECT,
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
        appliedFilters: query,
        ...this.buildPaginatedResult(query, totalCount, rows, (entry) => ({
          ...projectEntry(entry),
          organizationId: entry.organizationId,
          organizationName: entry.organization.name,
        })),
      };
    });
  }
}
