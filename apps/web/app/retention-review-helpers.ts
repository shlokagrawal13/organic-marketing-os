import {
  ALLOWED_ARCHIVED_ASSETS_KEYS,
  ALLOWED_CATEGORIES_KEYS,
  ALLOWED_CATEGORY_KEYS,
  ALLOWED_COMPLETE_DATA_KEYS,
  ALLOWED_COUNTS_KEYS,
  ALLOWED_DB_STORAGE_KEYS,
  ALLOWED_HISTORY_EVENT_KEYS,
  ALLOWED_LEGAL_HOLD_KEYS,
  ALLOWED_MANIFEST_FILTER_KEYS,
  ALLOWED_MANIFEST_KEYS,
  ALLOWED_REVIEW_SCHEDULE_KEYS,
  ALLOWED_STALE_RENDER_CATEGORY_KEYS,
  ALLOWED_STATUS_KEYS,
  MAX_RETENTION_REPORT_HISTORY_ROWS,
  MAX_RETENTION_REVIEW_INTERVAL_DAYS,
  RETENTION_HISTORY_DEFAULT_TAKE,
  RETENTION_REPORT_MAX_BYTES,
  findForbiddenRetentionFields,
  hasOnlyAllowedKeys,
  isPlainObject,
  isRetentionAuditAction,
  type RetentionHistoryEvent,
  type RetentionHistoryPageResponse,
  type RetentionReviewStatusResponse,
} from "../../../packages/core/retention-review";
import {
  NdjsonValidationError,
  streamAndVerifyNdjsonResponse,
} from "./ndjson-export-verifier";
import { toAuditIsoBoundary } from "./operations-governance-helpers";

export const RETENTION_HISTORY_PAGE_TAKE = RETENTION_HISTORY_DEFAULT_TAKE;

export interface RetentionFilterState {
  action: string;
  startDate: string;
  endDate: string;
}

const VALID_ACTOR_STATUS = new Set(["present", "deleted", "unknown"]);
const VALID_DATA_QUALITY = new Set(["complete", "partial", "malformed"]);
const VALID_RECONCILE_SCOPE = new Set([
  "archived_unreferenced",
  "legacy_unscoped",
  "unknown",
]);
const VALID_HOLD_STATE = new Set(["active", "inactive", "unknown"]);
const VALID_DUE_STATUS = new Set([
  "not_configured",
  "due_unknown_history",
  "overdue",
  "not_due",
]);
const HEX64_RE = /^[a-f0-9]{64}$/i;
const POSITIVE_INT_RE = /^\d+$/;

function orgIdFromBase(base: string): string {
  return base.startsWith("/workspaces/")
    ? base.slice("/workspaces/".length)
    : base;
}

export function buildRetentionStatusScopeKey(
  base: string,
  intervalDays: string,
): string {
  return JSON.stringify([base, intervalDays.trim()]);
}

export function buildRetentionHistoryScopeKey(
  base: string,
  filters: RetentionFilterState,
): string {
  return JSON.stringify([
    base,
    filters.action.trim(),
    filters.startDate.trim(),
    filters.endDate.trim(),
  ]);
}

export function validateRetentionIntervalInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!POSITIVE_INT_RE.test(trimmed)) {
    return `Review interval must be a whole number between 1 and ${MAX_RETENTION_REVIEW_INTERVAL_DAYS} days.`;
  }
  const num = Number(trimmed);
  if (
    !Number.isSafeInteger(num) ||
    num < 1 ||
    num > MAX_RETENTION_REVIEW_INTERVAL_DAYS
  ) {
    return `Review interval must be a whole number between 1 and ${MAX_RETENTION_REVIEW_INTERVAL_DAYS} days.`;
  }
  return null;
}

export function buildRetentionStatusQuery(intervalDays: string): string {
  const trimmed = intervalDays.trim();
  if (!trimmed) return "";
  return `?reviewIntervalDays=${encodeURIComponent(trimmed)}`;
}

export function buildRetentionHistoryQuery(params: {
  action?: string;
  startDate?: string;
  endDate?: string;
  cursor?: string | null;
  take?: number;
}): string {
  const query = new URLSearchParams();
  const action = params.action?.trim();
  const startIso = params.startDate
    ? toAuditIsoBoundary(params.startDate, "start")
    : undefined;
  const endIso = params.endDate
    ? toAuditIsoBoundary(params.endDate, "end")
    : undefined;
  if (action) query.set("action", action);
  if (startIso) query.set("startDate", startIso);
  if (endIso) query.set("endDate", endIso);
  if (params.cursor) query.set("cursor", params.cursor);
  query.set("take", String(params.take ?? RETENTION_HISTORY_PAGE_TAKE));
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export function buildRetentionReportQuery(params: {
  action?: string;
  startDate?: string;
  endDate?: string;
  reviewIntervalDays?: string;
}): string {
  const query = new URLSearchParams();
  const action = params.action?.trim();
  const startIso = params.startDate
    ? toAuditIsoBoundary(params.startDate, "start")
    : undefined;
  const endIso = params.endDate
    ? toAuditIsoBoundary(params.endDate, "end")
    : undefined;
  const interval = params.reviewIntervalDays?.trim();
  if (action) query.set("action", action);
  if (startIso) query.set("startDate", startIso);
  if (endIso) query.set("endDate", endIso);
  if (interval) query.set("reviewIntervalDays", interval);
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export function buildRetentionReportExpectation(params: {
  base: string;
  filters: RetentionFilterState;
  reviewIntervalDays: string;
}): {
  organizationId: string;
  filters: {
    action?: string;
    startDate?: string;
    endDate?: string;
    reviewIntervalDays?: number;
  };
} {
  const action = params.filters.action.trim();
  const startDate = toAuditIsoBoundary(params.filters.startDate, "start");
  const endDate = toAuditIsoBoundary(params.filters.endDate, "end");
  const intervalTrimmed = params.reviewIntervalDays.trim();
  const intervalNum = intervalTrimmed ? Number(intervalTrimmed) : undefined;
  return {
    organizationId: orgIdFromBase(params.base),
    filters: {
      ...(action ? { action } : {}),
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
      ...(intervalNum !== undefined && Number.isInteger(intervalNum)
        ? { reviewIntervalDays: intervalNum }
        : {}),
    },
  };
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isNullableNonNegativeInt(value: unknown): boolean {
  return value === null || isNonNegativeInt(value);
}

function assertNoForbiddenFields(value: unknown, context: string): void {
  const hits = findForbiddenRetentionFields(value);
  if (hits.length > 0) {
    throw new Error(`${context} rejected: unexpected private field detected.`);
  }
}

function assertCategorySummary(
  value: unknown,
  label: string,
  allowedKeys: Set<string> = ALLOWED_CATEGORY_KEYS,
): void {
  if (!isPlainObject(value) || !hasOnlyAllowedKeys(value, allowedKeys)) {
    throw new Error(`Invalid ${label} summary.`);
  }
  if (
    !isNonNegativeInt(value.totalCount) ||
    !isNonNegativeInt(value.batchEligibleCount) ||
    !isNonNegativeInt(value.batchLimit) ||
    typeof value.hasMoreThanBatch !== "boolean"
  ) {
    throw new Error(`Invalid ${label} counts.`);
  }
  if (
    value.batchEligibleCount !== Math.min(value.totalCount, value.batchLimit)
  ) {
    throw new Error(`Inconsistent ${label} batch count.`);
  }
}

function isValidHistoryEvent(
  event: unknown,
  expectedOrgId: string,
): event is RetentionHistoryEvent {
  if (
    !isPlainObject(event) ||
    !hasOnlyAllowedKeys(event, ALLOWED_HISTORY_EVENT_KEYS)
  ) {
    return false;
  }
  if (typeof event.id !== "string" || !event.id.trim()) return false;
  if (event.organizationId !== expectedOrgId) return false;
  if (!isRetentionAuditAction(event.action)) return false;
  if (
    typeof event.createdAt !== "string" ||
    !Number.isFinite(Date.parse(event.createdAt))
  ) {
    return false;
  }
  if (!VALID_ACTOR_STATUS.has(String(event.actorStatus))) return false;
  if (!VALID_DATA_QUALITY.has(String(event.dataQuality))) return false;
  if (
    event.reconciliationScope !== null &&
    !VALID_RECONCILE_SCOPE.has(String(event.reconciliationScope))
  ) {
    return false;
  }
  if (!isNullableNonNegativeInt(event.prunedCount)) return false;
  if (!isNullableNonNegativeInt(event.estimatedBytes)) return false;
  if (event.counts !== null) {
    if (
      !isPlainObject(event.counts) ||
      !hasOnlyAllowedKeys(event.counts, ALLOWED_COUNTS_KEYS)
    ) {
      return false;
    }
    if (
      !isNullableNonNegativeInt(event.counts.expiredInvitations) ||
      !isNullableNonNegativeInt(event.counts.invalidatedIntents) ||
      !isNullableNonNegativeInt(event.counts.canceledSchedules) ||
      !isNullableNonNegativeInt(event.counts.staleRenders) ||
      !isNullableNonNegativeInt(event.counts.total)
    ) {
      return false;
    }
  }
  if (
    event.removesStoredObjects !== null &&
    event.removesStoredObjects !== false
  ) {
    return false;
  }
  return true;
}

export function validateRetentionStatusResponse(
  raw: unknown,
  expectedOrgId: string,
): RetentionReviewStatusResponse {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid retention review status response.");
  }
  if (raw.organizationId !== expectedOrgId) {
    throw new Error("Unexpected workspace response. Reload workspace health.");
  }
  assertNoForbiddenFields(raw, "Retention status");
  if (!hasOnlyAllowedKeys(raw, ALLOWED_STATUS_KEYS)) {
    throw new Error("Retention status rejected: unapproved field detected.");
  }
  if (raw.readOnly !== true || raw.automatedSchedulingActive !== false) {
    throw new Error("Invalid retention review safety flags.");
  }
  if (
    typeof raw.observedAt !== "string" ||
    !Number.isFinite(Date.parse(raw.observedAt))
  ) {
    throw new Error("Invalid retention observation timestamp.");
  }
  if (
    !isPlainObject(raw.legalHold) ||
    !hasOnlyAllowedKeys(raw.legalHold, ALLOWED_LEGAL_HOLD_KEYS)
  ) {
    throw new Error("Invalid legal hold projection.");
  }
  if (
    !VALID_HOLD_STATE.has(String(raw.legalHold.state)) ||
    typeof raw.legalHold.blocksDestructiveCleanup !== "boolean"
  ) {
    throw new Error("Invalid legal hold state.");
  }
  if (
    !isPlainObject(raw.categories) ||
    !hasOnlyAllowedKeys(raw.categories, ALLOWED_CATEGORIES_KEYS)
  ) {
    throw new Error("Invalid retention categories.");
  }
  assertCategorySummary(raw.categories.expiredInvitations, "invitations");
  assertCategorySummary(raw.categories.invalidatedIntents, "intents");
  assertCategorySummary(raw.categories.canceledSchedules, "schedules");
  assertCategorySummary(
    raw.categories.staleRenders,
    "stale renders",
    ALLOWED_STALE_RENDER_CATEGORY_KEYS,
  );
  if (
    !isPlainObject(raw.categories.staleRenders) ||
    raw.categories.staleRenders.excludesRowsWithPrivateObjects !== true
  ) {
    throw new Error("Invalid stale render retention disclosure.");
  }
  if (
    !isPlainObject(raw.archivedAssets) ||
    !hasOnlyAllowedKeys(raw.archivedAssets, ALLOWED_ARCHIVED_ASSETS_KEYS)
  ) {
    throw new Error("Invalid archived assets summary.");
  }
  if (
    !isNonNegativeInt(raw.archivedAssets.totalCandidates) ||
    !isNonNegativeInt(raw.archivedAssets.totalEstimatedBytes) ||
    !isNonNegativeInt(raw.archivedAssets.batchCandidates) ||
    !isNonNegativeInt(raw.archivedAssets.batchEstimatedBytes) ||
    !isNonNegativeInt(raw.archivedAssets.batchLimit) ||
    typeof raw.archivedAssets.hasMoreThanBatch !== "boolean" ||
    raw.archivedAssets.removesStoredObjects !== false
  ) {
    throw new Error("Invalid archived assets counts.");
  }
  if (raw.dbTrackedStorage !== null) {
    if (
      !isPlainObject(raw.dbTrackedStorage) ||
      !hasOnlyAllowedKeys(raw.dbTrackedStorage, ALLOWED_DB_STORAGE_KEYS)
    ) {
      throw new Error("Invalid storage metadata summary.");
    }
    if (
      !isNonNegativeInt(raw.dbTrackedStorage.assetsCount) ||
      !isNonNegativeInt(raw.dbTrackedStorage.assetBytes) ||
      !isNonNegativeInt(raw.dbTrackedStorage.renderOutputBytes) ||
      !isNonNegativeInt(raw.dbTrackedStorage.renderSegmentBytes)
    ) {
      throw new Error("Invalid storage metadata counts.");
    }
  }
  if (
    !isPlainObject(raw.reviewSchedule) ||
    !hasOnlyAllowedKeys(raw.reviewSchedule, ALLOWED_REVIEW_SCHEDULE_KEYS)
  ) {
    throw new Error("Invalid review schedule summary.");
  }
  if (
    !VALID_DUE_STATUS.has(String(raw.reviewSchedule.dueStatus)) ||
    raw.reviewSchedule.automatedSchedulingActive !== false
  ) {
    throw new Error("Invalid review schedule state.");
  }
  if (
    raw.latestRetentionPrune !== null &&
    !isValidHistoryEvent(raw.latestRetentionPrune, expectedOrgId)
  ) {
    throw new Error("Invalid latest retention prune record.");
  }
  if (
    raw.latestAssetReconcile !== null &&
    !isValidHistoryEvent(raw.latestAssetReconcile, expectedOrgId)
  ) {
    throw new Error("Invalid latest asset reconciliation record.");
  }
  if (typeof raw.hasLegacyAssetReconcileHistory !== "boolean") {
    throw new Error("Invalid legacy reconciliation indicator.");
  }
  if (
    !Array.isArray(raw.disclosures) ||
    raw.disclosures.some((line) => typeof line !== "string")
  ) {
    throw new Error("Invalid retention disclosures.");
  }
  return raw as unknown as RetentionReviewStatusResponse;
}

export function validateRetentionHistoryResponse(
  raw: unknown,
  expectedOrgId: string,
): RetentionHistoryPageResponse {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid retention history response.");
  }
  if (raw.organizationId !== expectedOrgId) {
    throw new Error("Unexpected workspace response. Reload workspace health.");
  }
  assertNoForbiddenFields(raw, "Retention history");
  if (!isNonNegativeInt(raw.totalCount)) {
    throw new Error("Invalid retention history count.");
  }
  if (raw.nextCursor !== null && typeof raw.nextCursor !== "string") {
    throw new Error("Invalid retention history cursor.");
  }
  if (
    !Array.isArray(raw.items) ||
    raw.items.some((item) => !isValidHistoryEvent(item, expectedOrgId))
  ) {
    throw new Error("Invalid retention history item.");
  }
  return raw as unknown as RetentionHistoryPageResponse;
}

export function mergeRetentionHistoryPages(
  existing: RetentionHistoryPageResponse,
  nextPage: RetentionHistoryPageResponse,
): RetentionHistoryPageResponse {
  const seen = new Set(existing.items.map((item) => item.id));
  const items = [...existing.items];
  for (const item of nextPage.items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }
  return {
    organizationId: nextPage.organizationId,
    totalCount: nextPage.totalCount,
    items,
    nextCursor: nextPage.nextCursor,
  };
}

export interface VerifiedRetentionReportMeta {
  organizationId: string;
  observedAt: string;
  count: number;
  truncated: boolean;
  totalMatchingCount: number;
  sha256: string;
}

export async function verifyRetentionReportResponse(
  response: Response,
  expected: {
    organizationId: string;
    filters?: {
      action?: string;
      startDate?: string;
      endDate?: string;
      reviewIntervalDays?: number;
    };
    signal?: AbortSignal;
    shouldContinue?: () => boolean;
  },
): Promise<{
  blob: Blob;
  meta: VerifiedRetentionReportMeta;
  totalBytes: number;
  lineCount: number;
}> {
  let manifestSeen = false;
  let statusSeen = false;
  let completeSeen = false;
  let observedAt = "";
  let eventCount = 0;
  let verifiedTruncated = false;
  let verifiedTotal = 0;
  let verifiedSha256 = "";

  const expectedAction = expected.filters?.action ?? "";
  const expectedStart = expected.filters?.startDate ?? "";
  const expectedEnd = expected.filters?.endDate ?? "";
  const expectedInterval = expected.filters?.reviewIntervalDays;

  return streamAndVerifyNdjsonResponse(response, {
    label: "Retention report",
    maxBytes: RETENTION_REPORT_MAX_BYTES,
    signal: expected.signal,
    shouldContinue: expected.shouldContinue,
    validateRecord: ({ lineIndex, record, sha256HexBeforeComplete }) => {
      const hits = findForbiddenRetentionFields(record);
      if (hits.length > 0) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Retention report rejected before saving: unexpected private field detected.",
        );
      }

      if (lineIndex === 0) {
        if (record.type !== "manifest") {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Retention report rejected before saving: first record must be manifest.",
          );
        }
        if (!hasOnlyAllowedKeys(record, ALLOWED_MANIFEST_KEYS)) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Retention report rejected before saving: unapproved manifest field.",
          );
        }
        if (
          record.format !== "retention-review-ndjson" ||
          record.schemaVersion !== 1 ||
          record.readOnly !== true ||
          record.automatedSchedulingActive !== false ||
          record.includesRawAuditDetails !== false ||
          record.deletesStoredObjects !== false
        ) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Retention report rejected before saving: unrecognized manifest.",
          );
        }
        if (record.organizationId !== expected.organizationId) {
          throw new NdjsonValidationError(
            "WORKSPACE_MISMATCH",
            "Retention report rejected before saving: workspace does not match.",
          );
        }
        if (
          typeof record.observedAt !== "string" ||
          !Number.isFinite(Date.parse(record.observedAt))
        ) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Retention report rejected before saving: invalid observation timestamp.",
          );
        }
        if (
          !isPlainObject(record.filters) ||
          !hasOnlyAllowedKeys(record.filters, ALLOWED_MANIFEST_FILTER_KEYS)
        ) {
          throw new NdjsonValidationError(
            "FILTER_MISMATCH",
            "Retention report rejected before saving: invalid filter metadata.",
          );
        }
        const fAction =
          typeof record.filters.action === "string"
            ? record.filters.action
            : "";
        const fStart =
          typeof record.filters.startDate === "string"
            ? record.filters.startDate
            : "";
        const fEnd =
          typeof record.filters.endDate === "string"
            ? record.filters.endDate
            : "";
        const fInterval = record.filters.reviewIntervalDays;
        if (
          fAction !== expectedAction ||
          fStart !== expectedStart ||
          fEnd !== expectedEnd ||
          (fInterval ?? undefined) !== expectedInterval
        ) {
          throw new NdjsonValidationError(
            "FILTER_MISMATCH",
            "Retention report rejected before saving: report filters do not match applied filters.",
          );
        }
        manifestSeen = true;
        observedAt = record.observedAt;
        return "hash";
      }

      if (lineIndex === 1) {
        if (
          record.type !== "status" ||
          !hasOnlyAllowedKeys(record, new Set(["type", "data"]))
        ) {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Retention report rejected before saving: status record invalid.",
          );
        }
        try {
          validateRetentionStatusResponse(record.data, expected.organizationId);
        } catch (err) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            `Retention report rejected before saving: ${(err as Error).message}`,
          );
        }
        statusSeen = true;
        return "hash";
      }

      if (record.type === "historyEvent") {
        if (!hasOnlyAllowedKeys(record, new Set(["type", "data"]))) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Retention report rejected before saving: unapproved event wrapper field.",
          );
        }
        if (!manifestSeen || !statusSeen) {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Retention report rejected before saving: history event out of order.",
          );
        }
        if (eventCount >= MAX_RETENTION_REPORT_HISTORY_ROWS) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Retention report rejected before saving: exceeded history row bound.",
          );
        }
        if (!isValidHistoryEvent(record.data, expected.organizationId)) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Retention report rejected before saving: malformed history event.",
          );
        }
        if (expectedAction && record.data.action !== expectedAction) {
          throw new NdjsonValidationError(
            "FILTER_MISMATCH",
            "Retention report rejected before saving: event action mismatches filter.",
          );
        }
        eventCount += 1;
        return "hash";
      }

      if (record.type === "complete") {
        if (!manifestSeen || !statusSeen) {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Retention report rejected before saving: incomplete header.",
          );
        }
        if (completeSeen) {
          throw new NdjsonValidationError(
            "DUPLICATE_COMPLETE",
            "Retention report rejected before saving: duplicate completion record.",
          );
        }
        if (
          !hasOnlyAllowedKeys(record, new Set(["type", "data"])) ||
          !isPlainObject(record.data) ||
          !hasOnlyAllowedKeys(record.data, ALLOWED_COMPLETE_DATA_KEYS)
        ) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Retention report rejected before saving: completion trailer invalid.",
          );
        }
        const { count, truncated, totalMatchingCount, sha256 } = record.data;
        if (
          !isNonNegativeInt(count) ||
          count !== eventCount ||
          typeof truncated !== "boolean" ||
          !isNonNegativeInt(totalMatchingCount) ||
          totalMatchingCount < count ||
          typeof sha256 !== "string" ||
          !HEX64_RE.test(sha256)
        ) {
          throw new NdjsonValidationError(
            "COUNT_MISMATCH",
            "Retention report rejected before saving: completion metadata invalid.",
          );
        }
        if (sha256.toLowerCase() !== sha256HexBeforeComplete()) {
          throw new NdjsonValidationError(
            "DIGEST_MISMATCH",
            "Retention report rejected before saving: SHA-256 mismatch. Checksums detect corruption or tampering and do not authenticate the sender.",
          );
        }
        completeSeen = true;
        verifiedTruncated = truncated;
        verifiedTotal = totalMatchingCount;
        verifiedSha256 = sha256.toLowerCase();
        return "complete";
      }

      throw new NdjsonValidationError(
        "INVALID_ROW",
        "Retention report rejected before saving: unrecognized record type.",
      );
    },
    finalize: () => {
      if (!manifestSeen || !statusSeen || !completeSeen) {
        throw new NdjsonValidationError(
          "TRUNCATED",
          "Retention report rejected before saving: file ended before completion.",
        );
      }
      return {
        organizationId: expected.organizationId,
        observedAt,
        count: eventCount,
        truncated: verifiedTruncated,
        totalMatchingCount: verifiedTotal,
        sha256: verifiedSha256,
      };
    },
  });
}

export function formatRetentionActionLabel(action: string): string {
  switch (action) {
    case "retention.pruned":
      return "Retention pruned";
    case "data.assets.reconciled":
      return "Assets reconciled";
    case "data.legal_hold.enabled":
      return "Legal hold enabled";
    case "data.legal_hold.released":
      return "Legal hold released";
    default:
      return action;
  }
}

export function formatRetentionScopeLabel(
  scope: RetentionHistoryEvent["reconciliationScope"],
): string {
  switch (scope) {
    case "archived_unreferenced":
      return "Archived unreferenced";
    case "legacy_unscoped":
      return "Legacy unscoped";
    case "unknown":
      return "Unknown scope";
    default:
      return "—";
  }
}

export function formatRetentionActorStatusLabel(
  status: RetentionHistoryEvent["actorStatus"],
): string {
  switch (status) {
    case "present":
      return "Active account";
    case "deleted":
      return "Deleted actor";
    default:
      return "Unknown actor";
  }
}

export function formatRetentionDueStatus(
  status: RetentionReviewStatusResponse["reviewSchedule"]["dueStatus"],
): string {
  switch (status) {
    case "not_configured":
      return "No interval set";
    case "due_unknown_history":
      return "Due (no recorded cleanup)";
    case "overdue":
      return "Overdue";
    case "not_due":
      return "Not due yet";
  }
}
