import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Response } from "express";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Db } from "./common";
import {
  MAX_RETENTION_REPORT_HISTORY_ROWS,
  RETENTION_AUDIT_ACTIONS,
  RETENTION_BATCH_LIMIT,
  RETENTION_CURSOR_TTL_MS,
  RETENTION_DISCLOSURES,
  RETENTION_REPORT_MAX_BYTES,
  RETENTION_STALE_RENDER_HOURS,
  RETENTION_STORAGE_NOTE,
  RetentionValidationError,
  buildCategorySummary,
  computeRetentionReviewSchedule,
  isPlainObject,
  isUuidString,
  parseRetentionHistoryQuery,
  parseRetentionIntervalDays,
  parseRetentionReportQuery,
  projectRetentionAuditEvent,
  type ParsedRetentionHistoryQuery,
  type RetentionActorStatus,
  type RetentionHistoryEvent,
  type RetentionHistoryPageResponse,
  type RetentionLegalHoldProjection,
  type RetentionReviewStatusResponse,
} from "../../../packages/core/retention-review";

type TxClient = Prisma.TransactionClient;

const EPHEMERAL_CURSOR_SECRET = randomBytes(32).toString("hex");

function defaultCursorSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.ENCRYPTION_KEY ||
    EPHEMERAL_CURSOR_SECRET
  );
}

/**
 * Single source of truth for retention candidate predicates shared by both
 * existing POST cleanup routes and new read-only GET review endpoints.
 */
export function buildRetentionCandidateWhere(
  organizationId: string,
  now: Date,
) {
  const renderCutoff = new Date(
    now.getTime() - RETENTION_STALE_RENDER_HOURS * 60 * 60 * 1000,
  );
  const expiredInvitationsWhere: Prisma.InvitationWhereInput = {
    organizationId,
    expiresAt: { lt: now },
  };
  const invalidatedIntentsWhere: Prisma.PublicationIntentWhereInput = {
    organizationId,
    status: { in: ["INVALIDATED", "CANCELED"] },
    schedule: null,
    attempt: null,
  };
  const canceledSchedulesWhere: Prisma.PublicationScheduleWhereInput = {
    organizationId,
    status: "CANCELED",
    attemptId: null,
  };
  const staleRendersWhere: Prisma.RenderJobWhereInput = {
    organizationId,
    status: { in: ["FAILED", "CANCELED"] },
    createdAt: { lt: renderCutoff },
    outputKey: null,
    thumbnailKey: null,
    captionsKey: null,
  };
  return {
    expiredInvitationsWhere,
    invalidatedIntentsWhere,
    canceledSchedulesWhere,
    staleRendersWhere,
  };
}

export interface ArchivedAssetCandidateRow {
  id: string;
  name: string;
  bytes: number;
  mimeType: string;
  archivedAt: Date;
}

/**
 * Single source of truth for archived unreferenced asset eligibility.
 * Existing POST reconcile-archived-assets passes forUpdate: true inside its
 * workspace row lock; read-only GET endpoints pass forUpdate: false.
 */
export function queryArchivedAssetCandidates(
  tx: TxClient,
  organizationId: string,
  options: { forUpdate: boolean; limit?: number },
): Promise<ArchivedAssetCandidateRow[]> {
  const limit = options.limit ?? RETENTION_BATCH_LIMIT + 1;
  const lockSql = options.forUpdate
    ? Prisma.sql`FOR UPDATE OF a`
    : Prisma.empty;
  return tx.$queryRaw<ArchivedAssetCandidateRow[]>(Prisma.sql`
    WITH scene_sets AS (
      SELECT scenes FROM "ContentItem" WHERE "organizationId"=${organizationId}
      UNION ALL
      SELECT v.snapshot->'scenes' FROM "ContentVersion" v
        JOIN "ContentItem" c ON c.id=v."contentId" WHERE c."organizationId"=${organizationId}
      UNION ALL
      SELECT snapshot->'scenes' FROM "RenderJob" WHERE "organizationId"=${organizationId}
    ), referenced AS (
      SELECT scene->>'visualAssetId' AS id FROM scene_sets, jsonb_path_query(scenes,'$[*]') scene
      UNION ALL
      SELECT scene->>'audioAssetId' FROM scene_sets, jsonb_path_query(scenes,'$[*]') scene
      UNION ALL
      SELECT options->>'musicAssetId' FROM "RenderJob" WHERE "organizationId"=${organizationId}
      UNION ALL
      SELECT source #>> '{}' FROM "MediaGeneration" g,
        jsonb_path_query(g.request,'$.sourceAssetIds[*]') source WHERE g."organizationId"=${organizationId}
    )
    SELECT a.id,a.name,a.bytes,a."mimeType",a."archivedAt"
    FROM "Asset" a
    WHERE a."organizationId"=${organizationId} AND a."archivedAt" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM referenced r WHERE r.id=a.id)
      AND NOT EXISTS (SELECT 1 FROM "RenderInput" i WHERE i."assetId"=a.id)
      AND NOT EXISTS (SELECT 1 FROM "MediaGeneration" m WHERE m."organizationId"=${organizationId} AND m."assetId"=a.id)
    ORDER BY a."archivedAt",a.id LIMIT ${limit} ${lockSql}
  `);
}

async function queryArchivedAssetTotals(
  tx: TxClient,
  organizationId: string,
): Promise<{
  totalCandidates: number;
  totalEstimatedBytes: number;
  batchCandidates: number;
  batchEstimatedBytes: number;
}> {
  const rows = await tx.$queryRaw<
    Array<{
      totalCandidates: number;
      totalEstimatedBytes: bigint | number | string;
    }>
  >(Prisma.sql`
    WITH scene_sets AS (
      SELECT scenes FROM "ContentItem" WHERE "organizationId"=${organizationId}
      UNION ALL
      SELECT v.snapshot->'scenes' FROM "ContentVersion" v
        JOIN "ContentItem" c ON c.id=v."contentId" WHERE c."organizationId"=${organizationId}
      UNION ALL
      SELECT snapshot->'scenes' FROM "RenderJob" WHERE "organizationId"=${organizationId}
    ), referenced AS (
      SELECT scene->>'visualAssetId' AS id FROM scene_sets, jsonb_path_query(scenes,'$[*]') scene
      UNION ALL
      SELECT scene->>'audioAssetId' FROM scene_sets, jsonb_path_query(scenes,'$[*]') scene
      UNION ALL
      SELECT options->>'musicAssetId' FROM "RenderJob" WHERE "organizationId"=${organizationId}
      UNION ALL
      SELECT source #>> '{}' FROM "MediaGeneration" g,
        jsonb_path_query(g.request,'$.sourceAssetIds[*]') source WHERE g."organizationId"=${organizationId}
    )
    SELECT
      COUNT(*)::int AS "totalCandidates",
      COALESCE(SUM(a.bytes), 0)::bigint AS "totalEstimatedBytes"
    FROM "Asset" a
    WHERE a."organizationId"=${organizationId} AND a."archivedAt" IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM referenced r WHERE r.id=a.id)
      AND NOT EXISTS (SELECT 1 FROM "RenderInput" i WHERE i."assetId"=a.id)
      AND NOT EXISTS (SELECT 1 FROM "MediaGeneration" m WHERE m."organizationId"=${organizationId} AND m."assetId"=a.id)
  `);
  const batchRows = await queryArchivedAssetCandidates(tx, organizationId, {
    forUpdate: false,
    limit: RETENTION_BATCH_LIMIT,
  });
  const totalCandidates = rows[0]?.totalCandidates ?? 0;
  const rawTotalBytes = Number(rows[0]?.totalEstimatedBytes ?? 0);
  const totalEstimatedBytes =
    Number.isSafeInteger(rawTotalBytes) && rawTotalBytes >= 0
      ? rawTotalBytes
      : 0;
  const batchEstimatedBytes = batchRows.reduce(
    (acc, row) => acc + row.bytes,
    0,
  );
  return {
    totalCandidates,
    totalEstimatedBytes,
    batchCandidates: batchRows.length,
    batchEstimatedBytes,
  };
}

interface RetentionCursorPayload {
  v: 1;
  org: string;
  fh: string;
  ts: string;
  id: string;
  exp: number;
}

export function hashRetentionHistoryFilters(filters: {
  action?: string;
  startDateIso?: string;
  endDateIso?: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        filters.action ?? "",
        filters.startDateIso ?? "",
        filters.endDateIso ?? "",
      ]),
    )
    .digest("hex");
}

export class RetentionHistoryCursorCodec {
  constructor(private readonly secret: string = defaultCursorSecret()) {}

  encode(
    input: {
      organizationId: string;
      filterHash: string;
      createdAt: Date;
      id: string;
    },
    nowMs = Date.now(),
    ttlMs = RETENTION_CURSOR_TTL_MS,
  ): string {
    const payload: RetentionCursorPayload = {
      v: 1,
      org: input.organizationId,
      fh: input.filterHash,
      ts: input.createdAt.toISOString(),
      id: input.id,
      exp: nowMs + ttlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
    );
    const sigB64 = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest("base64url");
    return `${payloadB64}.${sigB64}`;
  }

  decode(
    token: string,
    expectedOrg: string,
    expectedFilterHash: string,
    nowMs = Date.now(),
  ): { createdAt: Date; id: string } {
    const invalid = () =>
      new BadRequestException(
        "Retention history cursor is invalid or does not match the current filters.",
      );
    const dot = token.indexOf(".");
    if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) throw invalid();
    const payloadB64 = token.slice(0, dot);
    const sigB64 = token.slice(dot + 1);
    if (!payloadB64 || !sigB64) throw invalid();

    const expectedSig = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest();
    let actualSig: Buffer;
    try {
      actualSig = Buffer.from(sigB64, "base64url");
    } catch {
      throw invalid();
    }
    if (
      actualSig.length !== expectedSig.length ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      throw invalid();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(
        Buffer.from(payloadB64, "base64url").toString("utf8"),
      );
    } catch {
      throw invalid();
    }
    if (!isPlainObject(parsed)) throw invalid();
    if (parsed.v !== 1) throw invalid();
    if (parsed.org !== expectedOrg) throw invalid();
    if (parsed.fh !== expectedFilterHash) throw invalid();
    if (
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      nowMs > parsed.exp
    ) {
      throw invalid();
    }
    if (!isUuidString(parsed.id)) throw invalid();
    if (typeof parsed.ts !== "string") throw invalid();
    const tsMs = Date.parse(parsed.ts);
    if (!Number.isFinite(tsMs)) throw invalid();
    const createdAt = new Date(tsMs);
    if (createdAt.toISOString() !== parsed.ts) throw invalid();
    return { createdAt, id: parsed.id };
  }
}

const DEFAULT_CURSOR_CODEC = new RetentionHistoryCursorCodec();

function wrapValidation<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof RetentionValidationError) {
      throw new BadRequestException(err.message);
    }
    throw err;
  }
}

async function resolveActorStatuses(
  tx: TxClient,
  actorIds: string[],
): Promise<Map<string, RetentionActorStatus>> {
  const uniqueIds = Array.from(
    new Set(actorIds.filter((id) => typeof id === "string" && id.length > 0)),
  );
  const statuses = new Map<string, RetentionActorStatus>();
  if (!uniqueIds.length) return statuses;

  const uuidIds = uniqueIds.filter((id) => isUuidString(id));
  const foundSet = new Set<string>();
  if (uuidIds.length) {
    const users = await tx.user.findMany({
      where: { id: { in: uuidIds } },
      select: { id: true },
    });
    for (const user of users) foundSet.add(user.id);
  }
  for (const id of uniqueIds) {
    statuses.set(id, foundSet.has(id) ? "present" : "deleted");
  }
  return statuses;
}

function actorStatusFor(
  actorId: string | null | undefined,
  statuses: Map<string, RetentionActorStatus>,
): RetentionActorStatus {
  if (!actorId) return "unknown";
  return statuses.get(actorId) ?? "unknown";
}

function buildAuditWhere(
  organizationId: string,
  parsed: Pick<ParsedRetentionHistoryQuery, "action" | "startDate" | "endDate">,
): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {
    organizationId,
    action: parsed.action
      ? parsed.action
      : { in: [...RETENTION_AUDIT_ACTIONS] },
  };
  if (parsed.startDate || parsed.endDate) {
    where.createdAt = {
      ...(parsed.startDate ? { gte: parsed.startDate } : {}),
      ...(parsed.endDate ? { lte: parsed.endDate } : {}),
    };
  }
  return where;
}

async function readLegalHoldProjection(
  tx: TxClient,
  organizationId: string,
): Promise<RetentionLegalHoldProjection> {
  try {
    const latest = await tx.auditLog.findFirst({
      where: {
        organizationId,
        action: { in: ["data.legal_hold.enabled", "data.legal_hold.released"] },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        action: true,
        detail: true,
        createdAt: true,
      },
    });
    if (!latest) {
      return {
        state: "inactive",
        active: false,
        blocksDestructiveCleanup: false,
        latestEventAction: null,
        latestEventAt: null,
        hasCaseReference: false,
      };
    }
    if (latest.action === "data.legal_hold.enabled") {
      const hasCaseReference =
        isPlainObject(latest.detail) &&
        typeof latest.detail.caseReference === "string" &&
        latest.detail.caseReference.trim().length > 0;
      return {
        state: "active",
        active: true,
        blocksDestructiveCleanup: true,
        latestEventAction: "data.legal_hold.enabled",
        latestEventAt: latest.createdAt.toISOString(),
        hasCaseReference,
      };
    }
    if (latest.action === "data.legal_hold.released") {
      return {
        state: "inactive",
        active: false,
        blocksDestructiveCleanup: false,
        latestEventAction: "data.legal_hold.released",
        latestEventAt: latest.createdAt.toISOString(),
        hasCaseReference: false,
      };
    }
  } catch {
    // Fall through to fail-safe unknown projection.
  }
  return {
    state: "unknown",
    active: null,
    blocksDestructiveCleanup: true,
    latestEventAction: null,
    latestEventAt: null,
    hasCaseReference: false,
  };
}

async function computeStatusInTx(
  tx: TxClient,
  organizationId: string,
  observedAt: Date,
  reviewIntervalDays: number | undefined,
): Promise<RetentionReviewStatusResponse> {
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { id: true },
  });
  if (!org) throw new NotFoundException("Workspace not found.");

  const {
    expiredInvitationsWhere,
    invalidatedIntentsWhere,
    canceledSchedulesWhere,
    staleRendersWhere,
  } = buildRetentionCandidateWhere(organizationId, observedAt);

  const [
    legalHold,
    invCount,
    intentCount,
    schedCount,
    renderCount,
    archivedAssets,
    assetAgg,
    renderAgg,
    segmentAgg,
    latestPruneRow,
    latestReconcileRow,
    latestScopedReconcileRow,
    legacyReconcileRows,
  ] = await Promise.all([
    readLegalHoldProjection(tx, organizationId),
    tx.invitation.count({ where: expiredInvitationsWhere }),
    tx.publicationIntent.count({ where: invalidatedIntentsWhere }),
    tx.publicationSchedule.count({ where: canceledSchedulesWhere }),
    tx.renderJob.count({ where: staleRendersWhere }),
    queryArchivedAssetTotals(tx, organizationId),
    tx.asset.aggregate({
      where: { organizationId },
      _sum: { bytes: true },
      _count: true,
    }),
    tx.renderJob.aggregate({
      where: { organizationId },
      _sum: { outputBytes: true },
    }),
    tx.renderSegment.aggregate({
      where: { organizationId },
      _sum: { bytes: true },
    }),
    tx.auditLog.findFirst({
      where: { organizationId, action: "retention.pruned" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        organizationId: true,
        action: true,
        actorId: true,
        detail: true,
        createdAt: true,
      },
    }),
    tx.auditLog.findFirst({
      where: { organizationId, action: "data.assets.reconciled" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        organizationId: true,
        action: true,
        actorId: true,
        detail: true,
        createdAt: true,
      },
    }),
    tx.auditLog.findFirst({
      where: {
        organizationId,
        action: "data.assets.reconciled",
        detail: { path: ["scope"], equals: "archived-unreferenced" },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
    tx.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM "AuditLog"
        WHERE "organizationId" = ${organizationId}
          AND action = 'data.assets.reconciled'
          AND (detail IS NULL OR detail->>'scope' IS NULL)
      ) AS "exists"
    `),
  ]);

  const actorStatuses = await resolveActorStatuses(tx, [
    latestPruneRow?.actorId ?? "",
    latestReconcileRow?.actorId ?? "",
  ]);
  const latestRetentionPrune = latestPruneRow
    ? projectRetentionAuditEvent(
        latestPruneRow,
        actorStatusFor(latestPruneRow.actorId, actorStatuses),
      )
    : null;
  const latestAssetReconcile = latestReconcileRow
    ? projectRetentionAuditEvent(
        latestReconcileRow,
        actorStatusFor(latestReconcileRow.actorId, actorStatuses),
      )
    : null;

  const lastPruneAt = latestPruneRow?.createdAt ?? null;
  const lastScopedReconcileAt = latestScopedReconcileRow?.createdAt ?? null;
  const lastCleanupAt =
    lastPruneAt && lastScopedReconcileAt
      ? lastPruneAt > lastScopedReconcileAt
        ? lastPruneAt
        : lastScopedReconcileAt
      : (lastPruneAt ?? lastScopedReconcileAt);

  return {
    organizationId,
    observedAt: observedAt.toISOString(),
    readOnly: true,
    automatedSchedulingActive: false,
    legalHold,
    categories: {
      expiredInvitations: buildCategorySummary(invCount),
      invalidatedIntents: buildCategorySummary(intentCount),
      canceledSchedules: buildCategorySummary(schedCount),
      staleRenders: {
        ...buildCategorySummary(renderCount),
        thresholdHours: RETENTION_STALE_RENDER_HOURS,
        excludesRowsWithPrivateObjects: true,
      },
    },
    archivedAssets: {
      ...archivedAssets,
      batchLimit: RETENTION_BATCH_LIMIT,
      hasMoreThanBatch: archivedAssets.totalCandidates > RETENTION_BATCH_LIMIT,
      removesStoredObjects: false,
      storageReclamationNote: RETENTION_STORAGE_NOTE,
    },
    dbTrackedStorage: {
      assetsCount: assetAgg._count,
      assetBytes: assetAgg._sum.bytes ?? 0,
      renderOutputBytes: renderAgg._sum.outputBytes ?? 0,
      renderSegmentBytes: segmentAgg._sum.bytes ?? 0,
    },
    latestRetentionPrune,
    latestAssetReconcile,
    hasLegacyAssetReconcileHistory: Boolean(legacyReconcileRows[0]?.exists),
    reviewSchedule: computeRetentionReviewSchedule({
      observedAt,
      lastCleanupAt,
      reviewIntervalDays,
    }),
    disclosures: [...RETENTION_DISCLOSURES],
  };
}

export async function getRetentionReviewStatus(
  db: Db,
  organizationId: string,
  rawQuery: Record<string, unknown>,
  options?: { now?: Date },
): Promise<RetentionReviewStatusResponse> {
  const reviewIntervalDays = wrapValidation(() =>
    parseRetentionIntervalDays(rawQuery.reviewIntervalDays),
  );
  const observedAt = options?.now ?? new Date();
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return computeStatusInTx(
        tx,
        organizationId,
        observedAt,
        reviewIntervalDays,
      );
    },
    { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30000 },
  );
}

export async function getRetentionReviewHistory(
  db: Db,
  organizationId: string,
  rawQuery: Record<string, unknown>,
  options?: { cursorCodec?: RetentionHistoryCursorCodec; nowMs?: number },
): Promise<RetentionHistoryPageResponse> {
  const parsed = wrapValidation(() => parseRetentionHistoryQuery(rawQuery));
  const codec = options?.cursorCodec ?? DEFAULT_CURSOR_CODEC;
  const nowMs = options?.nowMs ?? Date.now();
  const filterHash = hashRetentionHistoryFilters(parsed);
  const decodedCursor = parsed.cursor
    ? codec.decode(parsed.cursor, organizationId, filterHash, nowMs)
    : null;

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!org) throw new NotFoundException("Workspace not found.");

      const baseWhere = buildAuditWhere(organizationId, parsed);
      const pageWhere: Prisma.AuditLogWhereInput = decodedCursor
        ? {
            AND: [
              baseWhere,
              {
                OR: [
                  { createdAt: { lt: decodedCursor.createdAt } },
                  {
                    AND: [
                      { createdAt: decodedCursor.createdAt },
                      { id: { lt: decodedCursor.id } },
                    ],
                  },
                ],
              },
            ],
          }
        : baseWhere;

      const [totalCount, rows] = await Promise.all([
        tx.auditLog.count({ where: baseWhere }),
        tx.auditLog.findMany({
          where: pageWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: parsed.take + 1,
          select: {
            id: true,
            organizationId: true,
            action: true,
            actorId: true,
            detail: true,
            createdAt: true,
          },
        }),
      ]);

      const hasMore = rows.length > parsed.take;
      const slice = hasMore ? rows.slice(0, parsed.take) : rows;
      const actorStatuses = await resolveActorStatuses(
        tx,
        slice.map((row) => row.actorId),
      );

      const items: RetentionHistoryEvent[] = [];
      for (const row of slice) {
        const projected = projectRetentionAuditEvent(
          row,
          actorStatusFor(row.actorId, actorStatuses),
        );
        if (projected) items.push(projected);
      }

      const lastRow = slice[slice.length - 1];
      const nextCursor =
        hasMore && lastRow
          ? codec.encode(
              {
                organizationId,
                filterHash,
                createdAt: lastRow.createdAt,
                id: lastRow.id,
              },
              nowMs,
            )
          : null;

      return {
        organizationId,
        totalCount,
        items,
        nextCursor,
      };
    },
    { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30000 },
  );
}

export async function streamRetentionReviewReport(
  db: Db,
  organizationId: string,
  rawQuery: Record<string, unknown>,
  res: Response,
  options?: { now?: Date },
): Promise<void> {
  const parsed = wrapValidation(() => parseRetentionReportQuery(rawQuery));
  const observedAt = options?.now ?? new Date();

  const payload = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const status = await computeStatusInTx(
        tx,
        organizationId,
        observedAt,
        parsed.reviewIntervalDays,
      );
      const where = buildAuditWhere(organizationId, parsed);
      const [totalMatchingCount, rows] = await Promise.all([
        tx.auditLog.count({ where }),
        tx.auditLog.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: MAX_RETENTION_REPORT_HISTORY_ROWS + 1,
          select: {
            id: true,
            organizationId: true,
            action: true,
            actorId: true,
            detail: true,
            createdAt: true,
          },
        }),
      ]);
      const truncated = rows.length > MAX_RETENTION_REPORT_HISTORY_ROWS;
      const slice = truncated
        ? rows.slice(0, MAX_RETENTION_REPORT_HISTORY_ROWS)
        : rows;
      const actorStatuses = await resolveActorStatuses(
        tx,
        slice.map((row) => row.actorId),
      );
      const events: RetentionHistoryEvent[] = [];
      for (const row of slice) {
        const projected = projectRetentionAuditEvent(
          row,
          actorStatusFor(row.actorId, actorStatuses),
        );
        if (projected) events.push(projected);
      }
      return { status, events, truncated, totalMatchingCount };
    },
    { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30000 },
  );

  const filters: Record<string, string | number> = {};
  if (parsed.action) filters.action = parsed.action;
  if (parsed.startDateIso) filters.startDate = parsed.startDateIso;
  if (parsed.endDateIso) filters.endDate = parsed.endDateIso;
  if (parsed.reviewIntervalDays !== undefined) {
    filters.reviewIntervalDays = parsed.reviewIntervalDays;
  }

  const hash = createHash("sha256");
  const chunks: string[] = [];
  let totalBytes = 0;

  const pushLine = (record: unknown) => {
    const line = JSON.stringify(record) + "\n";
    totalBytes += Buffer.byteLength(line, "utf8");
    if (totalBytes > RETENTION_REPORT_MAX_BYTES) {
      throw new HttpException(
        "Retention review report exceeds 2 MiB. Narrow the date or action filters.",
        413,
      );
    }
    hash.update(line, "utf8");
    chunks.push(line);
  };

  pushLine({
    type: "manifest",
    format: "retention-review-ndjson",
    schemaVersion: 1,
    organizationId,
    observedAt: observedAt.toISOString(),
    filters,
    maxHistoryRows: MAX_RETENTION_REPORT_HISTORY_ROWS,
    automatedSchedulingActive: false,
    includesRawAuditDetails: false,
    deletesStoredObjects: false,
    readOnly: true,
  });
  pushLine({ type: "status", data: payload.status });
  for (const event of payload.events) {
    pushLine({ type: "historyEvent", data: event });
  }

  const completeLine =
    JSON.stringify({
      type: "complete",
      data: {
        count: payload.events.length,
        truncated: payload.truncated,
        totalMatchingCount: payload.totalMatchingCount,
        sha256: hash.digest("hex"),
      },
    }) + "\n";
  totalBytes += Buffer.byteLength(completeLine, "utf8");
  if (totalBytes > RETENTION_REPORT_MAX_BYTES) {
    throw new HttpException(
      "Retention review report exceeds 2 MiB. Narrow the date or action filters.",
      413,
    );
  }
  chunks.push(completeLine);

  const output = chunks.join("");
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="retention-review-${organizationId.slice(0, 8)}.ndjson"`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Length", Buffer.byteLength(output, "utf8"));
  res.send(output);
}
