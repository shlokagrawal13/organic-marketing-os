#!/usr/bin/env node
/**
 * Single-workspace, one-shot, read-only retention review report client.
 *
 * Security invariants:
 * - Never accepts credentials/cookies as CLI arguments (use MARKETING_OS_SESSION_COOKIE or --cookie-stdin).
 * - Never connects to the database, enumerates workspaces, deletes records, or runs a schedule.
 * - Requires HTTPS or loopback HTTP, exact HTTP 200, exact application/x-ndjson (optional charset=utf-8),
 *   and refuses redirects so cookies cannot cross origins.
 * - Enforces a finite deadline across headers and body and cancels streaming at > 2 MiB.
 * - Strictly allowlists every JSON field across manifest, status, historyEvent, and complete records
 *   and verifies SHA-256 over exact preceding UTF-8 bytes before publishing output.
 * - Publishes --output atomically with exclusive staging + no-clobber link (never overwrites or follows symlinks).
 *   OS note: POSIX enforces mode 0o600; Windows/NTFS applies inherited ACLs rather than POSIX mode bits.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { link, lstat, open, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { TextDecoder } from "node:util";

const ALLOWED_ACTIONS = new Set([
  "retention.pruned",
  "data.assets.reconciled",
  "data.legal_hold.enabled",
  "data.legal_hold.released",
]);
const ALLOWED_HOLD_STATES = new Set(["active", "inactive", "unknown"]);
const ALLOWED_DUE_STATUS = new Set([
  "not_configured",
  "due_unknown_history",
  "overdue",
  "not_due",
]);
const ALLOWED_ACTOR_STATUS = new Set(["present", "deleted", "unknown"]);
const ALLOWED_DATA_QUALITY = new Set(["complete", "partial", "malformed"]);
const ALLOWED_RECONCILE_SCOPE = new Set([
  "archived_unreferenced",
  "legacy_unscoped",
  "unknown",
]);
const ALLOWED_MANIFEST_KEYS = new Set([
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
const ALLOWED_MANIFEST_FILTER_KEYS = new Set([
  "action",
  "startDate",
  "endDate",
  "reviewIntervalDays",
]);
const ALLOWED_WRAPPER_KEYS = new Set(["type", "data"]);
const ALLOWED_STATUS_KEYS = new Set([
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
const ALLOWED_LEGAL_HOLD_KEYS = new Set([
  "state",
  "active",
  "blocksDestructiveCleanup",
  "latestEventAction",
  "latestEventAt",
  "hasCaseReference",
]);
const ALLOWED_CATEGORIES_KEYS = new Set([
  "expiredInvitations",
  "invalidatedIntents",
  "canceledSchedules",
  "staleRenders",
]);
const ALLOWED_CATEGORY_KEYS = new Set([
  "totalCount",
  "batchEligibleCount",
  "batchLimit",
  "hasMoreThanBatch",
]);
const ALLOWED_STALE_RENDER_CATEGORY_KEYS = new Set([
  "totalCount",
  "batchEligibleCount",
  "batchLimit",
  "hasMoreThanBatch",
  "thresholdHours",
  "excludesRowsWithPrivateObjects",
]);
const ALLOWED_ARCHIVED_ASSETS_KEYS = new Set([
  "totalCandidates",
  "totalEstimatedBytes",
  "batchCandidates",
  "batchEstimatedBytes",
  "batchLimit",
  "hasMoreThanBatch",
  "removesStoredObjects",
  "storageReclamationNote",
]);
const ALLOWED_DB_STORAGE_KEYS = new Set([
  "assetsCount",
  "assetBytes",
  "renderOutputBytes",
  "renderSegmentBytes",
]);
const ALLOWED_REVIEW_SCHEDULE_KEYS = new Set([
  "configured",
  "reviewIntervalDays",
  "dueStatus",
  "nextReviewDueAt",
  "lastCleanupAt",
  "basis",
  "automatedSchedulingActive",
]);
const ALLOWED_HISTORY_EVENT_KEYS = new Set([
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
const ALLOWED_COUNTS_KEYS = new Set([
  "expiredInvitations",
  "invalidatedIntents",
  "canceledSchedules",
  "staleRenders",
  "total",
]);
const ALLOWED_COMPLETE_DATA_KEYS = new Set([
  "count",
  "truncated",
  "totalMatchingCount",
  "sha256",
]);
const FORBIDDEN_KEYS = new Set([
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

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_OFFSET_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const HEX64_RE = /^[a-f0-9]{64}$/i;
const MAX_REPORT_BYTES = 2 * 1024 * 1024;
const MAX_HISTORY_ROWS = 200;
const MAX_INTERVAL_DAYS = 3650;
const DEFAULT_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 120_000;

class CliError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliError";
  }
}

function fail(message) {
  process.stderr.write(`retention-review-report: ${message}\n`);
  process.exit(1);
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyAllowedKeys(obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function hasForbiddenKey(value) {
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKey(item));
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) return true;
      if (hasForbiddenKey(v)) return true;
    }
  }
  return false;
}

function isNonNegativeInt(value) {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isNullableNonNegativeInt(value) {
  return value === null || isNonNegativeInt(value);
}

function isValidNdjsonContentType(raw) {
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

function validateCategorySummary(value, allowedKeys) {
  if (!isPlainObject(value) || !hasOnlyAllowedKeys(value, allowedKeys)) {
    return false;
  }
  if (
    !isNonNegativeInt(value.totalCount) ||
    !isNonNegativeInt(value.batchEligibleCount) ||
    !isNonNegativeInt(value.batchLimit) ||
    typeof value.hasMoreThanBatch !== "boolean"
  ) {
    return false;
  }
  return (
    value.batchEligibleCount === Math.min(value.totalCount, value.batchLimit)
  );
}

function isValidHistoryEvent(event, expectedOrgId) {
  if (
    !isPlainObject(event) ||
    !hasOnlyAllowedKeys(event, ALLOWED_HISTORY_EVENT_KEYS)
  ) {
    return false;
  }
  if (typeof event.id !== "string" || !event.id.trim()) return false;
  if (event.organizationId !== expectedOrgId) return false;
  if (!ALLOWED_ACTIONS.has(event.action)) return false;
  if (
    typeof event.createdAt !== "string" ||
    !Number.isFinite(Date.parse(event.createdAt))
  ) {
    return false;
  }
  if (!ALLOWED_ACTOR_STATUS.has(event.actorStatus)) return false;
  if (!ALLOWED_DATA_QUALITY.has(event.dataQuality)) return false;
  if (
    event.reconciliationScope !== null &&
    !ALLOWED_RECONCILE_SCOPE.has(event.reconciliationScope)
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

function validateStatusPayload(status, expectedOrgId) {
  if (
    !isPlainObject(status) ||
    !hasOnlyAllowedKeys(status, ALLOWED_STATUS_KEYS)
  ) {
    throw new CliError("Report status contains unapproved or invalid fields.");
  }
  if (status.organizationId !== expectedOrgId) {
    throw new CliError("Report status workspace mismatch.");
  }
  if (status.readOnly !== true || status.automatedSchedulingActive !== false) {
    throw new CliError("Report status safety flags mismatch.");
  }
  if (
    typeof status.observedAt !== "string" ||
    !Number.isFinite(Date.parse(status.observedAt))
  ) {
    throw new CliError("Report status observation timestamp is invalid.");
  }
  if (
    !isPlainObject(status.legalHold) ||
    !hasOnlyAllowedKeys(status.legalHold, ALLOWED_LEGAL_HOLD_KEYS) ||
    !ALLOWED_HOLD_STATES.has(status.legalHold.state) ||
    typeof status.legalHold.blocksDestructiveCleanup !== "boolean"
  ) {
    throw new CliError("Report legal hold projection is invalid.");
  }
  if (
    !isPlainObject(status.categories) ||
    !hasOnlyAllowedKeys(status.categories, ALLOWED_CATEGORIES_KEYS) ||
    !validateCategorySummary(
      status.categories.expiredInvitations,
      ALLOWED_CATEGORY_KEYS,
    ) ||
    !validateCategorySummary(
      status.categories.invalidatedIntents,
      ALLOWED_CATEGORY_KEYS,
    ) ||
    !validateCategorySummary(
      status.categories.canceledSchedules,
      ALLOWED_CATEGORY_KEYS,
    ) ||
    !validateCategorySummary(
      status.categories.staleRenders,
      ALLOWED_STALE_RENDER_CATEGORY_KEYS,
    ) ||
    status.categories.staleRenders.excludesRowsWithPrivateObjects !== true
  ) {
    throw new CliError("Report categories summary is invalid.");
  }
  if (
    !isPlainObject(status.archivedAssets) ||
    !hasOnlyAllowedKeys(status.archivedAssets, ALLOWED_ARCHIVED_ASSETS_KEYS) ||
    !isNonNegativeInt(status.archivedAssets.totalCandidates) ||
    !isNonNegativeInt(status.archivedAssets.totalEstimatedBytes) ||
    !isNonNegativeInt(status.archivedAssets.batchCandidates) ||
    !isNonNegativeInt(status.archivedAssets.batchEstimatedBytes) ||
    !isNonNegativeInt(status.archivedAssets.batchLimit) ||
    typeof status.archivedAssets.hasMoreThanBatch !== "boolean" ||
    status.archivedAssets.removesStoredObjects !== false
  ) {
    throw new CliError("Report archived assets summary is invalid.");
  }
  if (status.dbTrackedStorage !== null) {
    if (
      !isPlainObject(status.dbTrackedStorage) ||
      !hasOnlyAllowedKeys(status.dbTrackedStorage, ALLOWED_DB_STORAGE_KEYS) ||
      !isNonNegativeInt(status.dbTrackedStorage.assetsCount) ||
      !isNonNegativeInt(status.dbTrackedStorage.assetBytes) ||
      !isNonNegativeInt(status.dbTrackedStorage.renderOutputBytes) ||
      !isNonNegativeInt(status.dbTrackedStorage.renderSegmentBytes)
    ) {
      throw new CliError("Report storage metadata summary is invalid.");
    }
  }
  if (
    !isPlainObject(status.reviewSchedule) ||
    !hasOnlyAllowedKeys(status.reviewSchedule, ALLOWED_REVIEW_SCHEDULE_KEYS) ||
    !ALLOWED_DUE_STATUS.has(status.reviewSchedule.dueStatus) ||
    status.reviewSchedule.automatedSchedulingActive !== false
  ) {
    throw new CliError("Report review schedule summary is invalid.");
  }
  if (
    status.latestRetentionPrune !== null &&
    !isValidHistoryEvent(status.latestRetentionPrune, expectedOrgId)
  ) {
    throw new CliError("Report latest retention prune record is invalid.");
  }
  if (
    status.latestAssetReconcile !== null &&
    !isValidHistoryEvent(status.latestAssetReconcile, expectedOrgId)
  ) {
    throw new CliError("Report latest asset reconciliation record is invalid.");
  }
  if (typeof status.hasLegacyAssetReconcileHistory !== "boolean") {
    throw new CliError("Report legacy reconciliation flag is invalid.");
  }
  if (
    !Array.isArray(status.disclosures) ||
    status.disclosures.some((line) => typeof line !== "string")
  ) {
    throw new CliError("Report disclosures are invalid.");
  }
}

function parseArgs(argv) {
  const opts = {
    apiUrl: "",
    workspaceId: "",
    action: "",
    startDate: "",
    endDate: "",
    reviewIntervalDays: "",
    output: "",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    cookieStdin: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (
      arg === "--cookie" ||
      arg.startsWith("--cookie=") ||
      arg === "--token" ||
      arg.startsWith("--token=") ||
      arg === "--password" ||
      arg.startsWith("--password=") ||
      arg === "--authorization" ||
      arg.startsWith("--authorization=")
    ) {
      throw new CliError(
        "Refusing secret/cookie in CLI arguments. Use MARKETING_OS_SESSION_COOKIE or --cookie-stdin.",
      );
    }
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new CliError(`Missing value for ${arg}.`);
      }
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case "--api-url":
        opts.apiUrl = nextValue();
        break;
      case "--workspace-id":
        opts.workspaceId = nextValue();
        break;
      case "--action":
        opts.action = nextValue();
        break;
      case "--start-date":
        opts.startDate = nextValue();
        break;
      case "--end-date":
        opts.endDate = nextValue();
        break;
      case "--review-interval-days":
        opts.reviewIntervalDays = nextValue();
        break;
      case "--output":
        opts.output = nextValue();
        break;
      case "--timeout-ms": {
        const raw = nextValue();
        if (!/^\d+$/.test(raw)) {
          throw new CliError("--timeout-ms must be an integer.");
        }
        const parsed = Number(raw);
        if (
          !Number.isSafeInteger(parsed) ||
          parsed < MIN_TIMEOUT_MS ||
          parsed > MAX_TIMEOUT_MS
        ) {
          throw new CliError(
            `--timeout-ms must be between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}.`,
          );
        }
        opts.timeoutMs = parsed;
        break;
      }
      case "--cookie-stdin":
        opts.cookieStdin = true;
        break;
      default:
        throw new CliError("Unknown CLI argument supplied.");
    }
  }
  return opts;
}

function validateApiBaseUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new CliError("Invalid --api-url.");
  }
  if (parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new CliError(
      "--api-url must not include credentials, query string, or fragment.",
    );
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback =
    host === "127.0.0.1" ||
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]";
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isLoopback)
  ) {
    throw new CliError("--api-url must use HTTPS or loopback HTTP.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function readCookieFromStdin() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 4096) {
      throw new CliError("Cookie stdin input exceeded 4 KiB limit.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function readBoundedBody(res, signal) {
  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      await res.body?.cancel().catch(() => {});
      throw new CliError("Invalid response content-length header.");
    }
    const declared = Number(trimmed);
    if (!Number.isSafeInteger(declared) || declared > MAX_REPORT_BYTES) {
      await res.body?.cancel().catch(() => {});
      throw new CliError("Report exceeds 2 MiB size limit.");
    }
  }
  if (!res.body) {
    throw new CliError("Response has no readable byte stream.");
  }

  const reader = res.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      if (signal.aborted) {
        throw new CliError("Request deadline timed out.");
      }
      const { done, value } = await reader.read();
      if (signal.aborted) {
        throw new CliError("Request deadline timed out.");
      }
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REPORT_BYTES) {
        await reader.cancel().catch(() => {});
        throw new CliError("Report exceeds 2 MiB size limit.");
      }
      chunks.push(Buffer.from(value));
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    if (err instanceof CliError) throw err;
    if (signal.aborted || (err && err.name === "AbortError")) {
      throw new CliError("Request deadline timed out.");
    }
    throw new CliError("Stream interrupted before report completed.");
  }
  return Buffer.concat(chunks, totalBytes);
}

function verifyNdjsonBytes(rawBytes, expected) {
  if (rawBytes.byteLength > MAX_REPORT_BYTES) {
    throw new CliError("Report exceeds 2 MiB size limit.");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const lines = [];
  let start = 0;
  while (start < rawBytes.byteLength) {
    const lf = rawBytes.indexOf(0x0a, start);
    if (lf === -1) {
      throw new CliError("Report truncated before final newline.");
    }
    lines.push(rawBytes.subarray(start, lf));
    start = lf + 1;
  }
  if (lines.length < 3) {
    throw new CliError(
      "Report missing required manifest, status, or complete record.",
    );
  }

  let manifest = null;
  let status = null;
  let complete = null;
  let eventCount = 0;
  const hash = createHash("sha256");

  for (let i = 0; i < lines.length; i += 1) {
    const lineBytes = lines[i];
    let text;
    try {
      text = decoder.decode(lineBytes);
    } catch {
      throw new CliError("Report contains invalid UTF-8 bytes.");
    }
    if (!text.trim()) {
      throw new CliError("Report contains an empty NDJSON line.");
    }
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      throw new CliError("Report contains malformed JSON.");
    }
    if (!isPlainObject(record)) {
      throw new CliError("Report line is not a JSON object.");
    }
    if (hasForbiddenKey(record)) {
      throw new CliError("Report contains forbidden private field.");
    }

    if (i === 0) {
      if (
        !hasOnlyAllowedKeys(record, ALLOWED_MANIFEST_KEYS) ||
        record.type !== "manifest" ||
        record.format !== "retention-review-ndjson" ||
        record.schemaVersion !== 1 ||
        record.readOnly !== true ||
        record.automatedSchedulingActive !== false ||
        record.includesRawAuditDetails !== false ||
        record.deletesStoredObjects !== false
      ) {
        throw new CliError("Invalid or unapproved retention report manifest.");
      }
      if (record.organizationId !== expected.workspaceId) {
        throw new CliError("Report manifest workspace mismatch.");
      }
      if (
        typeof record.observedAt !== "string" ||
        !Number.isFinite(Date.parse(record.observedAt))
      ) {
        throw new CliError("Report manifest observation timestamp is invalid.");
      }
      if (
        !isPlainObject(record.filters) ||
        !hasOnlyAllowedKeys(record.filters, ALLOWED_MANIFEST_FILTER_KEYS)
      ) {
        throw new CliError("Report manifest filters are invalid.");
      }
      if (
        (record.filters.action ?? "") !== expected.action ||
        (record.filters.startDate ?? "") !== expected.startDate ||
        (record.filters.endDate ?? "") !== expected.endDate ||
        (record.filters.reviewIntervalDays ?? undefined) !==
          expected.reviewIntervalDays
      ) {
        throw new CliError(
          "Report manifest filters do not match requested filters.",
        );
      }
      manifest = record;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (i === 1) {
      if (
        !hasOnlyAllowedKeys(record, ALLOWED_WRAPPER_KEYS) ||
        record.type !== "status"
      ) {
        throw new CliError("Report missing valid status record.");
      }
      validateStatusPayload(record.data, expected.workspaceId);
      status = record.data;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (record.type === "historyEvent") {
      if (!hasOnlyAllowedKeys(record, ALLOWED_WRAPPER_KEYS)) {
        throw new CliError("Report history wrapper has unapproved fields.");
      }
      if (eventCount >= MAX_HISTORY_ROWS) {
        throw new CliError("Report exceeded maximum history row bound.");
      }
      if (!isValidHistoryEvent(record.data, expected.workspaceId)) {
        throw new CliError("Report contains invalid or foreign history event.");
      }
      if (expected.action && record.data.action !== expected.action) {
        throw new CliError("Report history event action mismatch.");
      }
      eventCount += 1;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (record.type === "complete") {
      if (i !== lines.length - 1) {
        throw new CliError("Unexpected records after completion trailer.");
      }
      if (
        !hasOnlyAllowedKeys(record, ALLOWED_WRAPPER_KEYS) ||
        !isPlainObject(record.data) ||
        !hasOnlyAllowedKeys(record.data, ALLOWED_COMPLETE_DATA_KEYS)
      ) {
        throw new CliError("Invalid completion trailer.");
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
        throw new CliError("Completion trailer counts or digest malformed.");
      }
      const expectedDigest = hash.digest("hex");
      if (sha256.toLowerCase() !== expectedDigest) {
        throw new CliError(
          "SHA-256 verification failed. Checksums detect corruption or tampering and do not authenticate the sender.",
        );
      }
      complete = {
        count,
        truncated,
        totalMatchingCount,
        sha256: expectedDigest,
      };
      continue;
    }

    throw new CliError("Unexpected record type in retention report.");
  }

  if (!manifest || !status || !complete) {
    throw new CliError("Report ended without a completion trailer.");
  }
  return { manifest, status, complete };
}

async function publishFileNoClobber(destPath, data) {
  const absDest = resolve(destPath);
  try {
    await lstat(absDest);
    throw new CliError(
      "Output path already exists; refusing to overwrite or follow a link.",
    );
  } catch (err) {
    if (err instanceof CliError) throw err;
    if (!err || err.code !== "ENOENT") {
      throw new CliError("Output path cannot be verified safely.");
    }
  }
  const parentDir = dirname(absDest);
  const stagePath = join(
    parentDir,
    `.retention-report-${process.pid}-${randomBytes(12).toString("hex")}.tmp`,
  );
  const openFlags =
    fsConstants.O_WRONLY |
    fsConstants.O_CREAT |
    fsConstants.O_EXCL |
    (fsConstants.O_NOFOLLOW ?? 0);
  let handle = null;
  let stageCreated = false;
  try {
    handle = await open(stagePath, openFlags, 0o600);
    stageCreated = true;
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    await link(stagePath, absDest);
  } catch (err) {
    if (err instanceof CliError) throw err;
    if (err && err.code === "EEXIST") {
      throw new CliError(
        "Output path already exists; refusing to overwrite or follow a link.",
      );
    }
    if (
      err &&
      ["EXDEV", "EPERM", "ENOSYS", "EOPNOTSUPP", "ENOTDIR", "EISDIR"].includes(
        err.code,
      )
    ) {
      throw new CliError(
        "Output destination does not support safe atomic no-clobber publishing.",
      );
    }
    throw new CliError("Failed to publish verified retention report safely.");
  } finally {
    if (handle) {
      await handle.close().catch(() => {});
    }
    if (stageCreated) {
      await unlink(stagePath).catch(() => {});
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiBase = validateApiBaseUrl(opts.apiUrl);
  if (!UUID_RE.test(opts.workspaceId)) {
    throw new CliError("Invalid --workspace-id; expected UUID.");
  }
  if (opts.action && !ALLOWED_ACTIONS.has(opts.action)) {
    throw new CliError(
      `Invalid --action; allowed: ${Array.from(ALLOWED_ACTIONS).join(", ")}`,
    );
  }
  if (opts.startDate && !ISO_OFFSET_RE.test(opts.startDate)) {
    throw new CliError(
      "Invalid --start-date; expected ISO-8601 with timezone.",
    );
  }
  if (opts.endDate && !ISO_OFFSET_RE.test(opts.endDate)) {
    throw new CliError("Invalid --end-date; expected ISO-8601 with timezone.");
  }
  if (
    opts.startDate &&
    opts.endDate &&
    new Date(opts.startDate) > new Date(opts.endDate)
  ) {
    throw new CliError("--start-date must be before or equal to --end-date.");
  }
  let reviewIntervalDays;
  if (opts.reviewIntervalDays) {
    if (!/^\d+$/.test(opts.reviewIntervalDays)) {
      throw new CliError("--review-interval-days must be a positive integer.");
    }
    reviewIntervalDays = Number(opts.reviewIntervalDays);
    if (
      !Number.isSafeInteger(reviewIntervalDays) ||
      reviewIntervalDays < 1 ||
      reviewIntervalDays > MAX_INTERVAL_DAYS
    ) {
      throw new CliError(
        `--review-interval-days must be between 1 and ${MAX_INTERVAL_DAYS}.`,
      );
    }
  }

  const cookie = opts.cookieStdin
    ? await readCookieFromStdin()
    : (process.env.MARKETING_OS_SESSION_COOKIE || "").trim();
  if (!cookie || /[\r\n]/.test(cookie)) {
    throw new CliError(
      "Missing or invalid session cookie. Provide MARKETING_OS_SESSION_COOKIE or --cookie-stdin.",
    );
  }

  const query = new URLSearchParams();
  if (opts.action) query.set("action", opts.action);
  if (opts.startDate) query.set("startDate", opts.startDate);
  if (opts.endDate) query.set("endDate", opts.endDate);
  if (reviewIntervalDays !== undefined) {
    query.set("reviewIntervalDays", String(reviewIntervalDays));
  }
  const qs = query.toString();
  const basePath = apiBase.endsWith("/api") ? apiBase : `${apiBase}/api`;
  const url = `${basePath}/workspaces/${opts.workspaceId}/operations/retention-review/report${qs ? `?${qs}` : ""}`;

  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), opts.timeoutMs);
  let res;
  let rawBytes;
  try {
    res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        Cookie: cookie,
        Accept: "application/x-ndjson",
        "X-Requested-With": "MarketingOS",
      },
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new CliError(`Refusing HTTP ${res.status} redirect.`);
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      throw new CliError(
        `Expected HTTP 200; server returned HTTP ${res.status}.`,
      );
    }
    if (!isValidNdjsonContentType(res.headers.get("content-type"))) {
      await res.body?.cancel().catch(() => {});
      throw new CliError(
        "Unexpected response content-type; expected application/x-ndjson.",
      );
    }
    rawBytes = await readBoundedBody(res, controller.signal);
  } catch (err) {
    if (err instanceof CliError) throw err;
    if (controller.signal.aborted || (err && err.name === "AbortError")) {
      throw new CliError("Request deadline timed out.");
    }
    throw new CliError(
      "Network request failed while fetching retention report.",
    );
  } finally {
    clearTimeout(deadline);
  }

  const verified = verifyNdjsonBytes(rawBytes, {
    workspaceId: opts.workspaceId,
    action: opts.action,
    startDate: opts.startDate,
    endDate: opts.endDate,
    reviewIntervalDays,
  });

  if (opts.output) {
    await publishFileNoClobber(opts.output, rawBytes);
  }

  process.stdout.write(
    JSON.stringify({
      verified: true,
      readOnly: true,
      automatedSchedulingActive: false,
      organizationId: opts.workspaceId,
      observedAt: verified.manifest.observedAt,
      legalHoldState: verified.status.legalHold.state,
      expiredInvitationsTotal:
        verified.status.categories.expiredInvitations.totalCount,
      archivedAssetsTotalCandidates:
        verified.status.archivedAssets.totalCandidates,
      historyEventsIncluded: verified.complete.count,
      truncated: verified.complete.truncated,
      totalMatchingCount: verified.complete.totalMatchingCount,
      sha256: verified.complete.sha256,
      outputWritten: Boolean(opts.output),
    }) + "\n",
  );
}

main().catch((err) => {
  fail(err instanceof CliError ? err.message : "Unexpected failure.");
});
