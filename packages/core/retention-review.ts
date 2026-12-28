export const RETENTION_AUDIT_ACTIONS = [
  "retention.pruned",
  "data.assets.reconciled",
  "data.legal_hold.enabled",
  "data.legal_hold.released",
] as const;

export type RetentionAuditAction = (typeof RETENTION_AUDIT_ACTIONS)[number];

export const RETENTION_BATCH_LIMIT = 100;
export const RETENTION_STALE_RENDER_HOURS = 24;
export const RETENTION_HISTORY_DEFAULT_TAKE = 20;
export const RETENTION_HISTORY_MAX_TAKE = 50;
export const RETENTION_CURSOR_TTL_MS = 30 * 60 * 1000;
export const MAX_RETENTION_REPORT_HISTORY_ROWS = 200;
export const RETENTION_REPORT_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_RETENTION_REVIEW_INTERVAL_DAYS = 3650;

export const RETENTION_STORAGE_NOTE =
  "Database metadata only. Deleting archived asset rows does not delete stored files or reclaim physical object storage.";

export const RETENTION_DISCLOSURES: readonly string[] = [
  "Read-only view. Checking status, history, or reports performs no database writes, cleanup, or external notifications.",
  "Automated retention scheduling is inactive. No approved legal retention period is configured in this repository.",
  RETENTION_STORAGE_NOTE,
  "Manual cleanup remains actor-bound and batch-pinned (up to 100 items per category per batch) via existing Workspace health controls.",
];

export const FORBIDDEN_RETENTION_KEYS = new Set([
  "reason",
  "caseReference",
  "releaseReason",
  "actorId",
  "entityId",
  "previewHash",
  "lastReleaseId",
  "reconciledBy",
  "prunedBy",
  "enabledBy",
  "releasedBy",
  "priorHoldId",
  "detail",
  "passwordHash",
  "tokenHash",
  "runToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
  "operationKey",
  "requestHash",
  "requestKey",
  "objectKey",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
]);

export class RetentionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetentionValidationError";
  }
}

export type RetentionActorStatus = "present" | "deleted" | "unknown";
export type RetentionDataQuality = "complete" | "partial" | "malformed";
export type RetentionReconciliationScope =
  "archived_unreferenced" | "legacy_unscoped" | "unknown";

export type RetentionDueStatus =
  "not_configured" | "due_unknown_history" | "overdue" | "not_due";

export interface RetentionPruneCounts {
  expiredInvitations: number | null;
  invalidatedIntents: number | null;
  canceledSchedules: number | null;
  staleRenders: number | null;
  total: number | null;
}

export interface RetentionHistoryEvent {
  id: string;
  organizationId: string;
  action: RetentionAuditAction;
  variant:
    | "retention_pruned"
    | "assets_reconciled"
    | "legal_hold_enabled"
    | "legal_hold_released";
  createdAt: string;
  actorStatus: RetentionActorStatus;
  dataQuality: RetentionDataQuality;
  counts: RetentionPruneCounts | null;
  reconciliationScope: RetentionReconciliationScope | null;
  prunedCount: number | null;
  estimatedBytes: number | null;
  removesStoredObjects: false | null;
  hasCaseReference: boolean | null;
  hasPriorHoldReference: boolean | null;
}

export interface RetentionCategorySummary {
  totalCount: number;
  batchEligibleCount: number;
  batchLimit: number;
  hasMoreThanBatch: boolean;
}

export interface RetentionRenderCategorySummary extends RetentionCategorySummary {
  thresholdHours: number;
  excludesRowsWithPrivateObjects: true;
}

export interface RetentionArchivedAssetsSummary {
  totalCandidates: number;
  totalEstimatedBytes: number;
  batchCandidates: number;
  batchEstimatedBytes: number;
  batchLimit: number;
  hasMoreThanBatch: boolean;
  removesStoredObjects: false;
  storageReclamationNote: string;
}

export interface RetentionLegalHoldProjection {
  state: "active" | "inactive" | "unknown";
  active: boolean | null;
  blocksDestructiveCleanup: boolean;
  latestEventAction:
    "data.legal_hold.enabled" | "data.legal_hold.released" | null;
  latestEventAt: string | null;
  hasCaseReference: boolean;
}

export interface RetentionDbTrackedStorage {
  assetsCount: number;
  assetBytes: number;
  renderOutputBytes: number;
  renderSegmentBytes: number;
}

export interface RetentionReviewSchedule {
  configured: boolean;
  reviewIntervalDays: number | null;
  dueStatus: RetentionDueStatus;
  nextReviewDueAt: string | null;
  lastCleanupAt: string | null;
  basis: "none" | "operator_supplied_interval_only";
  automatedSchedulingActive: false;
}

export interface RetentionReviewStatusResponse {
  organizationId: string;
  observedAt: string;
  readOnly: true;
  automatedSchedulingActive: false;
  legalHold: RetentionLegalHoldProjection;
  categories: {
    expiredInvitations: RetentionCategorySummary;
    invalidatedIntents: RetentionCategorySummary;
    canceledSchedules: RetentionCategorySummary;
    staleRenders: RetentionRenderCategorySummary;
  };
  archivedAssets: RetentionArchivedAssetsSummary;
  dbTrackedStorage: RetentionDbTrackedStorage | null;
  latestRetentionPrune: RetentionHistoryEvent | null;
  latestAssetReconcile: RetentionHistoryEvent | null;
  hasLegacyAssetReconcileHistory: boolean;
  reviewSchedule: RetentionReviewSchedule;
  disclosures: string[];
}

export interface RetentionHistoryPageResponse {
  organizationId: string;
  totalCount: number;
  items: RetentionHistoryEvent[];
  nextCursor: string | null;
}

export interface ParsedRetentionHistoryQuery {
  action?: RetentionAuditAction;
  startDate?: Date;
  endDate?: Date;
  startDateIso?: string;
  endDateIso?: string;
  cursor?: string;
  take: number;
}

export interface ParsedRetentionReportQuery {
  action?: RetentionAuditAction;
  startDate?: Date;
  endDate?: Date;
  startDateIso?: string;
  endDateIso?: string;
  reviewIntervalDays?: number;
}

const ISO_DATETIME_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const POSITIVE_INT_RE = /^\d+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidString(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidNdjsonContentType(raw: string | null): boolean {
  if (typeof raw !== "string") return false;
  const parts = raw.split(";");
  const mediaType = parts[0]?.trim().toLowerCase();
  if (mediaType !== "application/x-ndjson") return false;
  let seenCharset = false;
  for (let i = 1; i < parts.length; i += 1) {
    const param = parts[i]?.trim() ?? "";
    if (!param) return false;
    const eq = param.indexOf("=");
    if (eq <= 0) return false;
    const key = param.slice(0, eq).trim().toLowerCase();
    let val = param.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }
    if (key !== "charset" || seenCharset) return false;
    if (val.toLowerCase() !== "utf-8") return false;
    seenCharset = true;
  }
  return true;
}

export const ALLOWED_MANIFEST_KEYS = new Set([
  "type",
  "format",
  "schemaVersion",
  "organizationId",
  "observedAt",
  "filters",
  "maxHistoryRows",
  "automatedSchedulingActive",
  "includesRawAuditDetails",
  "deletesStoredObjects",
  "readOnly",
]);
export const ALLOWED_MANIFEST_FILTER_KEYS = new Set([
  "action",
  "startDate",
  "endDate",
  "reviewIntervalDays",
]);
export const ALLOWED_STATUS_KEYS = new Set([
  "organizationId",
  "observedAt",
  "readOnly",
  "automatedSchedulingActive",
  "legalHold",
  "categories",
  "archivedAssets",
  "dbTrackedStorage",
  "latestRetentionPrune",
  "latestAssetReconcile",
  "hasLegacyAssetReconcileHistory",
  "reviewSchedule",
  "disclosures",
]);
export const ALLOWED_LEGAL_HOLD_KEYS = new Set([
  "state",
  "active",
  "blocksDestructiveCleanup",
  "latestEventAction",
  "latestEventAt",
  "hasCaseReference",
]);
export const ALLOWED_CATEGORIES_KEYS = new Set([
  "expiredInvitations",
  "invalidatedIntents",
  "canceledSchedules",
  "staleRenders",
]);
export const ALLOWED_CATEGORY_KEYS = new Set([
  "totalCount",
  "batchEligibleCount",
  "batchLimit",
  "hasMoreThanBatch",
]);
export const ALLOWED_STALE_RENDER_CATEGORY_KEYS = new Set([
  "totalCount",
  "batchEligibleCount",
  "batchLimit",
  "hasMoreThanBatch",
  "thresholdHours",
  "excludesRowsWithPrivateObjects",
]);
export const ALLOWED_ARCHIVED_ASSETS_KEYS = new Set([
  "totalCandidates",
  "totalEstimatedBytes",
  "batchCandidates",
  "batchEstimatedBytes",
  "batchLimit",
  "hasMoreThanBatch",
  "removesStoredObjects",
  "storageReclamationNote",
]);
export const ALLOWED_DB_STORAGE_KEYS = new Set([
  "assetsCount",
  "assetBytes",
  "renderOutputBytes",
  "renderSegmentBytes",
]);
export const ALLOWED_REVIEW_SCHEDULE_KEYS = new Set([
  "configured",
  "reviewIntervalDays",
  "dueStatus",
  "nextReviewDueAt",
  "lastCleanupAt",
  "basis",
  "automatedSchedulingActive",
]);
export const ALLOWED_HISTORY_EVENT_KEYS = new Set([
  "id",
  "organizationId",
  "action",
  "variant",
  "createdAt",
  "actorStatus",
  "dataQuality",
  "counts",
  "reconciliationScope",
  "prunedCount",
  "estimatedBytes",
  "removesStoredObjects",
  "hasCaseReference",
  "hasPriorHoldReference",
]);
export const ALLOWED_COUNTS_KEYS = new Set([
  "expiredInvitations",
  "invalidatedIntents",
  "canceledSchedules",
  "staleRenders",
  "total",
]);
export const ALLOWED_COMPLETE_DATA_KEYS = new Set([
  "count",
  "truncated",
  "totalMatchingCount",
  "sha256",
]);

export function hasOnlyAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

export function isRetentionAuditAction(
  value: unknown,
): value is RetentionAuditAction {
  return (
    typeof value === "string" &&
    (RETENTION_AUDIT_ACTIONS as readonly string[]).includes(value)
  );
}

export function findForbiddenRetentionFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenRetentionFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (isPlainObject(value)) {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = `${path}.${key}`;
      if (FORBIDDEN_RETENTION_KEYS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenRetentionFields(nested, nextPath));
    }
  }
  return hits;
}

function asSingleOptionalString(
  raw: unknown,
  label: string,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") {
    throw new RetentionValidationError(`Expected a single ${label} parameter.`);
  }
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : undefined;
}

function parseIsoDateParam(
  raw: unknown,
  label: string,
): { date?: Date; iso?: string } {
  const value = asSingleOptionalString(raw, label);
  if (value === undefined) return {};
  if (!ISO_DATETIME_OFFSET_RE.test(value)) {
    throw new RetentionValidationError(
      `Invalid ${label}; expected an ISO-8601 date with timezone.`,
    );
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new RetentionValidationError(
      `Invalid ${label}; expected an ISO-8601 date with timezone.`,
    );
  }
  return { date: parsed, iso: value };
}

export function parseRetentionIntervalDays(raw: unknown): number | undefined {
  const value = asSingleOptionalString(raw, "reviewIntervalDays");
  if (value === undefined) return undefined;
  if (!POSITIVE_INT_RE.test(value)) {
    throw new RetentionValidationError(
      `reviewIntervalDays must be an integer between 1 and ${MAX_RETENTION_REVIEW_INTERVAL_DAYS}.`,
    );
  }
  const num = Number(value);
  if (
    !Number.isSafeInteger(num) ||
    num < 1 ||
    num > MAX_RETENTION_REVIEW_INTERVAL_DAYS
  ) {
    throw new RetentionValidationError(
      `reviewIntervalDays must be an integer between 1 and ${MAX_RETENTION_REVIEW_INTERVAL_DAYS}.`,
    );
  }
  return num;
}

function parseOptionalAction(raw: unknown): RetentionAuditAction | undefined {
  const value = asSingleOptionalString(raw, "action");
  if (value === undefined) return undefined;
  if (!isRetentionAuditAction(value)) {
    throw new RetentionValidationError(
      `action must be one of: ${RETENTION_AUDIT_ACTIONS.join(", ")}.`,
    );
  }
  return value;
}

export function parseRetentionHistoryQuery(
  raw: Record<string, unknown>,
): ParsedRetentionHistoryQuery {
  const action = parseOptionalAction(raw.action);
  const start = parseIsoDateParam(raw.startDate, "startDate");
  const end = parseIsoDateParam(raw.endDate, "endDate");
  if (start.date && end.date && start.date > end.date) {
    throw new RetentionValidationError(
      "startDate must be before or equal to endDate.",
    );
  }
  const cursor = asSingleOptionalString(raw.cursor, "cursor");
  if (cursor && cursor.length > 512) {
    throw new RetentionValidationError("Invalid retention history cursor.");
  }

  let take = RETENTION_HISTORY_DEFAULT_TAKE;
  const rawTake = asSingleOptionalString(raw.take, "take");
  if (rawTake !== undefined) {
    if (!POSITIVE_INT_RE.test(rawTake)) {
      throw new RetentionValidationError(
        `take must be an integer between 1 and ${RETENTION_HISTORY_MAX_TAKE}.`,
      );
    }
    const parsedTake = Number(rawTake);
    if (
      !Number.isSafeInteger(parsedTake) ||
      parsedTake < 1 ||
      parsedTake > RETENTION_HISTORY_MAX_TAKE
    ) {
      throw new RetentionValidationError(
        `take must be an integer between 1 and ${RETENTION_HISTORY_MAX_TAKE}.`,
      );
    }
    take = parsedTake;
  }

  return {
    ...(action ? { action } : {}),
    ...(start.date ? { startDate: start.date, startDateIso: start.iso } : {}),
    ...(end.date ? { endDate: end.date, endDateIso: end.iso } : {}),
    ...(cursor ? { cursor } : {}),
    take,
  };
}

export function parseRetentionReportQuery(
  raw: Record<string, unknown>,
): ParsedRetentionReportQuery {
  const action = parseOptionalAction(raw.action);
  const start = parseIsoDateParam(raw.startDate, "startDate");
  const end = parseIsoDateParam(raw.endDate, "endDate");
  if (start.date && end.date && start.date > end.date) {
    throw new RetentionValidationError(
      "startDate must be before or equal to endDate.",
    );
  }
  const reviewIntervalDays = parseRetentionIntervalDays(raw.reviewIntervalDays);

  return {
    ...(action ? { action } : {}),
    ...(start.date ? { startDate: start.date, startDateIso: start.iso } : {}),
    ...(end.date ? { endDate: end.date, endDateIso: end.iso } : {}),
    ...(reviewIntervalDays !== undefined ? { reviewIntervalDays } : {}),
  };
}

function asNonNegativeSafeInt(value: unknown): number | null {
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  ) {
    return value;
  }
  return null;
}

export function projectRetentionAuditEvent(
  row: {
    id: string;
    organizationId: string;
    action: string;
    createdAt: Date | string;
    detail: unknown;
  },
  actorStatus: RetentionActorStatus,
): RetentionHistoryEvent | null {
  if (!isRetentionAuditAction(row.action)) return null;
  const createdAt =
    row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : new Date(row.createdAt).toISOString();
  if (!Number.isFinite(Date.parse(createdAt))) return null;

  const base = {
    id: row.id,
    organizationId: row.organizationId,
    action: row.action,
    createdAt,
    actorStatus,
  };

  if (row.action === "retention.pruned") {
    if (!isPlainObject(row.detail)) {
      return {
        ...base,
        variant: "retention_pruned",
        dataQuality: "malformed",
        counts: {
          expiredInvitations: null,
          invalidatedIntents: null,
          canceledSchedules: null,
          staleRenders: null,
          total: null,
        },
        reconciliationScope: null,
        prunedCount: null,
        estimatedBytes: null,
        removesStoredObjects: null,
        hasCaseReference: null,
        hasPriorHoldReference: null,
      };
    }
    const detail = row.detail;
    const counts: RetentionPruneCounts = {
      expiredInvitations: asNonNegativeSafeInt(detail.expiredInvitations),
      invalidatedIntents: asNonNegativeSafeInt(detail.invalidatedIntents),
      canceledSchedules: asNonNegativeSafeInt(detail.canceledSchedules),
      staleRenders: asNonNegativeSafeInt(detail.staleRenders),
      total: asNonNegativeSafeInt(detail.total),
    };
    const values = Object.values(counts);
    const nonNull = values.filter((v): v is number => v !== null);
    const dataQuality: RetentionDataQuality =
      nonNull.length === values.length
        ? "complete"
        : nonNull.length > 0
          ? "partial"
          : "malformed";
    return {
      ...base,
      variant: "retention_pruned",
      dataQuality,
      counts,
      reconciliationScope: null,
      prunedCount: null,
      estimatedBytes: null,
      removesStoredObjects: null,
      hasCaseReference: null,
      hasPriorHoldReference: null,
    };
  }

  if (row.action === "data.assets.reconciled") {
    if (!isPlainObject(row.detail)) {
      return {
        ...base,
        variant: "assets_reconciled",
        dataQuality: "malformed",
        counts: null,
        reconciliationScope: "unknown",
        prunedCount: null,
        estimatedBytes: null,
        removesStoredObjects: false,
        hasCaseReference: null,
        hasPriorHoldReference: null,
      };
    }
    const detail = row.detail;
    let reconciliationScope: RetentionReconciliationScope = "unknown";
    if (detail.scope === "archived-unreferenced") {
      reconciliationScope = "archived_unreferenced";
    } else if (detail.scope === undefined || detail.scope === null) {
      reconciliationScope = "legacy_unscoped";
    }
    const prunedCount = asNonNegativeSafeInt(detail.prunedCount);
    const estimatedBytes = asNonNegativeSafeInt(detail.estimatedBytes);
    const dataQuality: RetentionDataQuality =
      prunedCount !== null && estimatedBytes !== null
        ? "complete"
        : prunedCount !== null || estimatedBytes !== null
          ? "partial"
          : "malformed";
    return {
      ...base,
      variant: "assets_reconciled",
      dataQuality,
      counts: null,
      reconciliationScope,
      prunedCount,
      estimatedBytes,
      removesStoredObjects: false,
      hasCaseReference: null,
      hasPriorHoldReference: null,
    };
  }

  if (row.action === "data.legal_hold.enabled") {
    const detail = isPlainObject(row.detail) ? row.detail : null;
    const hasCaseReference =
      detail !== null &&
      typeof detail.caseReference === "string" &&
      detail.caseReference.trim().length > 0;
    return {
      ...base,
      variant: "legal_hold_enabled",
      dataQuality: detail !== null ? "complete" : "malformed",
      counts: null,
      reconciliationScope: null,
      prunedCount: null,
      estimatedBytes: null,
      removesStoredObjects: null,
      hasCaseReference,
      hasPriorHoldReference: null,
    };
  }

  const detail = isPlainObject(row.detail) ? row.detail : null;
  const hasPriorHoldReference =
    detail !== null &&
    typeof detail.priorHoldId === "string" &&
    detail.priorHoldId.trim().length > 0;
  return {
    ...base,
    variant: "legal_hold_released",
    dataQuality: detail !== null ? "complete" : "malformed",
    counts: null,
    reconciliationScope: null,
    prunedCount: null,
    estimatedBytes: null,
    removesStoredObjects: null,
    hasCaseReference: null,
    hasPriorHoldReference,
  };
}

export function buildCategorySummary(
  totalCount: number,
): RetentionCategorySummary {
  const safeTotal =
    Number.isInteger(totalCount) && totalCount > 0 ? totalCount : 0;
  return {
    totalCount: safeTotal,
    batchEligibleCount: Math.min(safeTotal, RETENTION_BATCH_LIMIT),
    batchLimit: RETENTION_BATCH_LIMIT,
    hasMoreThanBatch: safeTotal > RETENTION_BATCH_LIMIT,
  };
}

export function computeRetentionReviewSchedule(input: {
  observedAt: Date;
  lastCleanupAt: Date | null;
  reviewIntervalDays: number | undefined;
}): RetentionReviewSchedule {
  if (input.reviewIntervalDays === undefined) {
    return {
      configured: false,
      reviewIntervalDays: null,
      dueStatus: "not_configured",
      nextReviewDueAt: null,
      lastCleanupAt: input.lastCleanupAt
        ? input.lastCleanupAt.toISOString()
        : null,
      basis: "none",
      automatedSchedulingActive: false,
    };
  }
  if (!input.lastCleanupAt || !Number.isFinite(input.lastCleanupAt.getTime())) {
    return {
      configured: true,
      reviewIntervalDays: input.reviewIntervalDays,
      dueStatus: "due_unknown_history",
      nextReviewDueAt: null,
      lastCleanupAt: null,
      basis: "operator_supplied_interval_only",
      automatedSchedulingActive: false,
    };
  }
  const dueMs =
    input.lastCleanupAt.getTime() + input.reviewIntervalDays * 86_400_000;
  return {
    configured: true,
    reviewIntervalDays: input.reviewIntervalDays,
    dueStatus: input.observedAt.getTime() >= dueMs ? "overdue" : "not_due",
    nextReviewDueAt: new Date(dueMs).toISOString(),
    lastCleanupAt: input.lastCleanupAt.toISOString(),
    basis: "operator_supplied_interval_only",
    automatedSchedulingActive: false,
  };
}
