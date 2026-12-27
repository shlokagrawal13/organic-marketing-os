#!/usr/bin/env node
/**
 * Single-workspace, one-shot, read-only retention review report client.
 *
 * Security invariants:
 * - Never accepts credentials/cookies as CLI arguments (use MARKETING_OS_SESSION_COOKIE or --cookie-stdin).
 * - Never connects to the database, enumerates workspaces, deletes records, or runs a schedule.
 * - Requires HTTPS or loopback HTTP and refuses redirects so cookies cannot cross origins.
 * - Verifies manifest, workspace ID, exact filters, forbidden-key exclusion, counts, and SHA-256
 *   over exact preceding UTF-8 bytes before writing --output or reporting success.
 */
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { TextDecoder } from "node:util";

const ALLOWED_ACTIONS = new Set([
  "retention.pruned",
  "data.assets.reconciled",
  "data.legal_hold.enabled",
  "data.legal_hold.released",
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

function fail(message) {
  process.stderr.write(`retention-review-report: ${message}\n`);
  process.exit(1);
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findForbiddenKeys(value, path = "$") {
  const hits = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenKeys(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      const next = `${path}.${k}`;
      if (FORBIDDEN_KEYS.has(k)) hits.push(next);
      hits.push(...findForbiddenKeys(v, next));
    }
  }
  return hits;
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
      fail(
        "Refusing secret/cookie in CLI arguments. Use MARKETING_OS_SESSION_COOKIE or --cookie-stdin.",
      );
    }
    const nextValue = () => {
      if (i + 1 >= argv.length) fail(`Missing value for ${arg}.`);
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
      case "--cookie-stdin":
        opts.cookieStdin = true;
        break;
      default:
        fail(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function validateApiBaseUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail("Invalid --api-url.");
  }
  if (parsed.username || parsed.password || parsed.hash || parsed.search) {
    fail("--api-url must not include credentials, query string, or fragment.");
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
    fail("--api-url must use HTTPS or loopback HTTP.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function readCookieFromStdin() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 4096) fail("Cookie stdin input exceeded 4 KiB limit.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

function verifyNdjsonBytes(rawBytes, expected) {
  if (rawBytes.byteLength > MAX_REPORT_BYTES) {
    fail("Report exceeds 2 MiB size limit.");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let lines = [];
  let start = 0;
  while (start < rawBytes.byteLength) {
    const lf = rawBytes.indexOf(0x0a, start);
    if (lf === -1) {
      fail("Report truncated before final newline.");
    }
    lines.push(rawBytes.subarray(start, lf));
    start = lf + 1;
  }
  if (lines.length < 3) {
    fail("Report missing required manifest, status, or complete record.");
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
      fail("Report contains invalid UTF-8 bytes.");
    }
    if (!text.trim()) fail("Report contains an empty NDJSON line.");
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      fail("Report contains malformed JSON.");
    }
    if (!isPlainObject(record)) fail("Report line is not a JSON object.");
    const forbidden = findForbiddenKeys(record);
    if (forbidden.length > 0) {
      fail(`Report contains forbidden private field: ${forbidden[0]}`);
    }

    if (i === 0) {
      if (
        record.type !== "manifest" ||
        record.format !== "retention-review-ndjson" ||
        record.schemaVersion !== 1 ||
        record.readOnly !== true ||
        record.automatedSchedulingActive !== false ||
        record.includesRawAuditDetails !== false ||
        record.deletesStoredObjects !== false
      ) {
        fail("Invalid retention report manifest.");
      }
      if (record.organizationId !== expected.workspaceId) {
        fail("Report manifest workspace mismatch.");
      }
      if (!isPlainObject(record.filters)) {
        fail("Report manifest missing filters.");
      }
      if (
        (record.filters.action ?? "") !== expected.action ||
        (record.filters.startDate ?? "") !== expected.startDate ||
        (record.filters.endDate ?? "") !== expected.endDate ||
        (record.filters.reviewIntervalDays ?? undefined) !==
          expected.reviewIntervalDays
      ) {
        fail("Report manifest filters do not match requested filters.");
      }
      manifest = record;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (i === 1) {
      if (record.type !== "status" || !isPlainObject(record.data)) {
        fail("Report missing valid status record.");
      }
      if (
        record.data.organizationId !== expected.workspaceId ||
        record.data.readOnly !== true ||
        record.data.automatedSchedulingActive !== false
      ) {
        fail("Report status workspace or safety flags mismatch.");
      }
      status = record.data;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (record.type === "historyEvent") {
      if (i !== lines.length - 1 && eventCount >= MAX_HISTORY_ROWS) {
        fail("Report exceeded maximum history row bound.");
      }
      if (
        !isPlainObject(record.data) ||
        record.data.organizationId !== expected.workspaceId ||
        !ALLOWED_ACTIONS.has(record.data.action)
      ) {
        fail("Report contains invalid or foreign history event.");
      }
      if (expected.action && record.data.action !== expected.action) {
        fail("Report history event action mismatch.");
      }
      eventCount += 1;
      hash.update(lineBytes);
      hash.update(Buffer.from([0x0a]));
      continue;
    }

    if (record.type === "complete") {
      if (i !== lines.length - 1) {
        fail("Unexpected records after completion trailer.");
      }
      if (!isPlainObject(record.data)) {
        fail("Invalid completion trailer.");
      }
      const { count, truncated, totalMatchingCount, sha256 } = record.data;
      if (
        !Number.isInteger(count) ||
        count !== eventCount ||
        typeof truncated !== "boolean" ||
        !Number.isInteger(totalMatchingCount) ||
        totalMatchingCount < count ||
        typeof sha256 !== "string" ||
        !HEX64_RE.test(sha256)
      ) {
        fail("Completion trailer counts or digest malformed.");
      }
      const expectedDigest = hash.digest("hex");
      if (sha256.toLowerCase() !== expectedDigest) {
        fail(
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

    fail(`Unexpected record type: ${String(record.type)}`);
  }

  if (!manifest || !status || !complete) {
    fail("Report ended without a completion trailer.");
  }
  return { manifest, status, complete };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiBase = validateApiBaseUrl(opts.apiUrl);
  if (!UUID_RE.test(opts.workspaceId)) {
    fail("Invalid --workspace-id; expected UUID.");
  }
  if (opts.action && !ALLOWED_ACTIONS.has(opts.action)) {
    fail(
      `Invalid --action; allowed: ${Array.from(ALLOWED_ACTIONS).join(", ")}`,
    );
  }
  if (opts.startDate && !ISO_OFFSET_RE.test(opts.startDate)) {
    fail("Invalid --start-date; expected ISO-8601 with timezone.");
  }
  if (opts.endDate && !ISO_OFFSET_RE.test(opts.endDate)) {
    fail("Invalid --end-date; expected ISO-8601 with timezone.");
  }
  if (
    opts.startDate &&
    opts.endDate &&
    new Date(opts.startDate) > new Date(opts.endDate)
  ) {
    fail("--start-date must be before or equal to --end-date.");
  }
  let reviewIntervalDays;
  if (opts.reviewIntervalDays) {
    if (!/^\d+$/.test(opts.reviewIntervalDays)) {
      fail("--review-interval-days must be a positive integer.");
    }
    reviewIntervalDays = Number(opts.reviewIntervalDays);
    if (
      !Number.isSafeInteger(reviewIntervalDays) ||
      reviewIntervalDays < 1 ||
      reviewIntervalDays > MAX_INTERVAL_DAYS
    ) {
      fail(
        `--review-interval-days must be between 1 and ${MAX_INTERVAL_DAYS}.`,
      );
    }
  }

  const cookie = opts.cookieStdin
    ? await readCookieFromStdin()
    : (process.env.MARKETING_OS_SESSION_COOKIE || "").trim();
  if (!cookie || /[\r\n]/.test(cookie)) {
    fail(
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

  const res = await fetch(url, {
    method: "GET",
    redirect: "manual",
    headers: {
      Cookie: cookie,
      Accept: "application/x-ndjson",
      "X-Requested-With": "MarketingOS",
    },
  });
  if (res.status >= 300 && res.status < 400) {
    fail(`Refusing HTTP ${res.status} redirect.`);
  }
  if (!res.ok) {
    fail(`Server returned HTTP ${res.status}.`);
  }
  const contentType = res.headers.get("content-type") || "";
  if (!/^application\/x-ndjson\b/i.test(contentType)) {
    fail(`Unexpected content-type: ${contentType || "missing"}.`);
  }

  const rawBytes = Buffer.from(await res.arrayBuffer());
  const verified = verifyNdjsonBytes(rawBytes, {
    workspaceId: opts.workspaceId,
    action: opts.action,
    startDate: opts.startDate,
    endDate: opts.endDate,
    reviewIntervalDays,
  });

  if (opts.output) {
    await writeFile(opts.output, rawBytes, { mode: 0o600 });
  }

  const expiredTotal =
    verified.status.categories?.expiredInvitations?.totalCount ?? null;
  const archivedTotal = verified.status.archivedAssets?.totalCandidates ?? null;
  const legalHoldState = verified.status.legalHold?.state ?? "unknown";

  process.stdout.write(
    JSON.stringify({
      verified: true,
      readOnly: true,
      automatedSchedulingActive: false,
      organizationId: opts.workspaceId,
      observedAt: verified.manifest.observedAt,
      legalHoldState,
      expiredInvitationsTotal: expiredTotal,
      archivedAssetsTotalCandidates: archivedTotal,
      historyEventsIncluded: verified.complete.count,
      truncated: verified.complete.truncated,
      totalMatchingCount: verified.complete.totalMatchingCount,
      sha256: verified.complete.sha256,
      outputWritten: Boolean(opts.output),
    }) + "\n",
  );
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : "Unexpected failure.");
});
