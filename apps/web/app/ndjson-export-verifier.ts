export const DEFAULT_MAX_WORKSPACE_EXPORT_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_AUDIT_EXPORT_BYTES = 256 * 1024 * 1024;
export const DEFAULT_MAX_NDJSON_LINE_BYTES = 4 * 1024 * 1024;

export type NdjsonErrorCode =
  | "SIZE_LIMIT"
  | "LINE_LIMIT"
  | "MALFORMED_UTF8"
  | "MALFORMED_JSON"
  | "INVALID_MANIFEST"
  | "WORKSPACE_MISMATCH"
  | "FILTER_MISMATCH"
  | "INVALID_ROW"
  | "REORDERED_RECORD"
  | "DUPLICATE_COMPLETE"
  | "TRAILING_DATA"
  | "TRUNCATED"
  | "COUNT_MISMATCH"
  | "DIGEST_MISMATCH";

export class NdjsonValidationError extends Error {
  readonly code: NdjsonErrorCode;

  constructor(code: NdjsonErrorCode, message: string) {
    super(message);
    this.name = "NdjsonValidationError";
    this.code = code;
  }
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function compressBlock(
  state: Uint32Array,
  block: Uint8Array,
  offset: number,
  w: Uint32Array,
): void {
  for (let i = 0; i < 16; i += 1) {
    const j = offset + i * 4;
    w[i] =
      ((block[j]! << 24) |
        (block[j + 1]! << 16) |
        (block[j + 2]! << 8) |
        block[j + 3]!) >>>
      0;
  }
  for (let i = 16; i < 64; i += 1) {
    const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
    const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
  }

  let a = state[0]!;
  let b = state[1]!;
  let c = state[2]!;
  let d = state[3]!;
  let e = state[4]!;
  let f = state[5]!;
  let g = state[6]!;
  let h = state[7]!;

  for (let i = 0; i < 64; i += 1) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (state[0]! + a) >>> 0;
  state[1] = (state[1]! + b) >>> 0;
  state[2] = (state[2]! + c) >>> 0;
  state[3] = (state[3]! + d) >>> 0;
  state[4] = (state[4]! + e) >>> 0;
  state[5] = (state[5]! + f) >>> 0;
  state[6] = (state[6]! + g) >>> 0;
  state[7] = (state[7]! + h) >>> 0;
}

/**
 * Incremental FIPS 180-4 SHA-256 hasher over Uint8Array chunks so streaming
 * verification hashes exact preceding wire bytes in O(1) memory.
 */
export class StreamingSha256 {
  private readonly state = new Uint32Array(SHA256_INIT);
  private readonly buffer = new Uint8Array(64);
  private readonly words = new Uint32Array(64);
  private bufferLen = 0;
  private totalBytes = 0;

  update(bytes: Uint8Array): void {
    const len = bytes.byteLength;
    if (len === 0) return;
    this.totalBytes += len;

    let offset = 0;
    if (this.bufferLen > 0) {
      const need = 64 - this.bufferLen;
      if (len < need) {
        this.buffer.set(bytes, this.bufferLen);
        this.bufferLen += len;
        return;
      }
      this.buffer.set(bytes.subarray(0, need), this.bufferLen);
      compressBlock(this.state, this.buffer, 0, this.words);
      this.bufferLen = 0;
      offset = need;
    }

    while (offset + 64 <= len) {
      compressBlock(this.state, bytes, offset, this.words);
      offset += 64;
    }

    if (offset < len) {
      const rem = bytes.subarray(offset);
      this.buffer.set(rem, 0);
      this.bufferLen = rem.byteLength;
    }
  }

  digestHex(): string {
    const finalState = new Uint32Array(this.state);
    const w = new Uint32Array(64);
    const padBlock = new Uint8Array(128);
    padBlock.set(this.buffer.subarray(0, this.bufferLen), 0);
    padBlock[this.bufferLen] = 0x80;

    const paddedLen = this.bufferLen < 56 ? 64 : 128;
    const totalBits = this.totalBytes * 8;
    const hiBits = Math.floor(totalBits / 0x100000000);
    const loBits = totalBits >>> 0;

    const view = new DataView(padBlock.buffer);
    view.setUint32(paddedLen - 8, hiBits >>> 0, false);
    view.setUint32(paddedLen - 4, loBits, false);

    compressBlock(finalState, padBlock, 0, w);
    if (paddedLen === 128) {
      compressBlock(finalState, padBlock, 64, w);
    }

    let hex = "";
    for (let i = 0; i < 8; i += 1) {
      hex += finalState[i]!.toString(16).padStart(8, "0");
    }
    return hex;
  }
}

const LF_BYTES = new Uint8Array([0x0a]);
const HEX64_RE = /^[a-f0-9]{64}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of chunks) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

function buildIntegrityMismatchMessage(label: string): string {
  return `${label} integrity verification failed (SHA-256 mismatch). Checksums detect transfer corruption or tampering and do not authenticate the sender. Retry the download.`;
}

async function getResponseReader(
  response: Response,
): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  if (response.body) {
    return response.body.getReader();
  }
  if (typeof response.blob === "function") {
    const fallbackBlob = await response.blob();
    return fallbackBlob.stream().getReader();
  }
  throw new NdjsonValidationError(
    "TRUNCATED",
    "Download response has no readable byte stream. Retry the download.",
  );
}

/**
 * Streams an NDJSON HTTP response chunk-by-chunk, decodes single lines with
 * fatal UTF-8 checking, hashes exact preceding bytes including newlines before
 * the terminal `complete` line, and produces a Blob only after all checks pass.
 */
export async function streamAndVerifyNdjsonResponse<TMeta>(
  response: Response,
  options: {
    maxBytes?: number;
    maxLineBytes?: number;
    signal?: AbortSignal;
    shouldContinue?: () => boolean;
    label?: string;
    validateRecord: (ctx: {
      lineIndex: number;
      record: Record<string, unknown>;
      sha256HexBeforeComplete: () => string;
    }) => "hash" | "complete";
    finalize: (ctx: { totalBytes: number; lineCount: number }) => TMeta;
  },
): Promise<{ blob: Blob; meta: TMeta; totalBytes: number; lineCount: number }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_WORKSPACE_EXPORT_BYTES;
  const maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_NDJSON_LINE_BYTES;
  const label = options.label ?? "Export";

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new NdjsonValidationError(
        "SIZE_LIMIT",
        `${label} exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB size limit.`,
      );
    }
  }

  const reader = await getResponseReader(response);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const sha256 = new StreamingSha256();
  const blobChunks: BlobPart[] = [];

  let pendingChunks: Uint8Array[] = [];
  let pendingBytes = 0;
  let totalBytes = 0;
  let lineIndex = 0;
  let seenComplete = false;

  const ensureActive = () => {
    if (options.signal?.aborted || options.shouldContinue?.() === false) {
      throw new DOMException("Download canceled.", "AbortError");
    }
  };

  const processLine = (linePayloadBytes: Uint8Array) => {
    if (seenComplete) {
      throw new NdjsonValidationError(
        "TRAILING_DATA",
        `${label} rejected before saving: unexpected trailing records appeared after completion. Retry the download.`,
      );
    }

    let lineText: string;
    try {
      lineText = decoder.decode(linePayloadBytes);
    } catch {
      throw new NdjsonValidationError(
        "MALFORMED_UTF8",
        `${label} rejected before saving: invalid UTF-8 byte sequence detected. Retry the download.`,
      );
    }

    if (!lineText.trim()) {
      throw new NdjsonValidationError(
        "MALFORMED_JSON",
        `${label} rejected before saving: empty or blank NDJSON line encountered. Retry the download.`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(lineText);
    } catch {
      throw new NdjsonValidationError(
        "MALFORMED_JSON",
        `${label} rejected before saving: file contains malformed JSON. Retry the download.`,
      );
    }

    if (!isPlainObject(parsed)) {
      throw new NdjsonValidationError(
        "INVALID_ROW",
        `${label} rejected before saving: NDJSON line is not a valid object record. Retry the download.`,
      );
    }

    const mode = options.validateRecord({
      lineIndex,
      record: parsed,
      sha256HexBeforeComplete: () => sha256.digestHex(),
    });

    if (mode === "complete") {
      seenComplete = true;
    } else {
      sha256.update(linePayloadBytes);
      sha256.update(LF_BYTES);
    }
    lineIndex += 1;
  };

  try {
    ensureActive();
    while (true) {
      const { done, value } = await reader.read();
      ensureActive();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        throw new NdjsonValidationError(
          "SIZE_LIMIT",
          `${label} exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MiB limit.`,
        );
      }

      const storedSlice = new Uint8Array(value);
      blobChunks.push(storedSlice);

      let sliceStart = 0;
      while (sliceStart < value.byteLength) {
        const lfIndex = value.indexOf(0x0a, sliceStart);
        if (lfIndex === -1) {
          const fragment = value.subarray(sliceStart);
          if (pendingBytes + fragment.byteLength > maxLineBytes) {
            throw new NdjsonValidationError(
              "LINE_LIMIT",
              `${label} rejected before saving: record exceeded maximum line size.`,
            );
          }
          pendingChunks.push(fragment.slice());
          pendingBytes += fragment.byteLength;
          break;
        }

        const slicePart = value.subarray(sliceStart, lfIndex);
        if (pendingBytes + slicePart.byteLength > maxLineBytes) {
          throw new NdjsonValidationError(
            "LINE_LIMIT",
            `${label} rejected before saving: record exceeded maximum line size.`,
          );
        }

        let completeLinePayload: Uint8Array;
        if (pendingBytes > 0) {
          pendingChunks.push(slicePart);
          completeLinePayload = mergeChunks(
            pendingChunks,
            pendingBytes + slicePart.byteLength,
          );
          pendingChunks = [];
          pendingBytes = 0;
        } else {
          completeLinePayload = slicePart;
        }

        processLine(completeLinePayload);
        sliceStart = lfIndex + 1;
      }
    }

    ensureActive();

    if (pendingBytes > 0) {
      if (seenComplete) {
        throw new NdjsonValidationError(
          "TRAILING_DATA",
          `${label} rejected before saving: unexpected trailing bytes appeared after completion. Retry the download.`,
        );
      }
      throw new NdjsonValidationError(
        "TRUNCATED",
        `${label} rejected before saving: download was truncated before its terminal line finished. Retry the download.`,
      );
    }

    const meta = options.finalize({ totalBytes, lineCount: lineIndex });
    ensureActive();

    const blob = new Blob(blobChunks, {
      type: "application/x-ndjson; charset=utf-8",
    });
    return { blob, meta, totalBytes, lineCount: lineIndex };
  } catch (err) {
    blobChunks.length = 0;
    pendingChunks = [];
    await reader.cancel().catch(() => {});
    throw err;
  }
}

export interface AuditExportVerifyExpectation {
  organizationId: string;
  filters?: {
    action?: string;
    actorId?: string;
    startDate?: string;
    endDate?: string;
  };
  maxBytes?: number;
  signal?: AbortSignal;
  shouldContinue?: () => boolean;
}

export interface VerifiedAuditExportSummary {
  organizationId: string;
  exportedAt: string;
  count: number;
  sha256: string;
  filters: Record<string, string>;
}

const ALLOWED_AUDIT_FILTER_KEYS = new Set([
  "action",
  "actorId",
  "startDate",
  "endDate",
]);

/**
 * Verifies an audit-export NDJSON stream from backend DATA-01D before saving:
 * manifest format, workspace identity, applied filters, row schema/order,
 * unique terminal complete record, row count and SHA-256 of preceding raw bytes.
 */
export async function verifyAuditExportResponse(
  response: Response,
  expected: AuditExportVerifyExpectation,
): Promise<{
  blob: Blob;
  meta: VerifiedAuditExportSummary;
  totalBytes: number;
  lineCount: number;
}> {
  let manifestSeen = false;
  let exportedAt = "";
  let verifiedFilters: Record<string, string> = {};
  let auditRowCount = 0;
  let seenComplete = false;
  let verifiedSha256 = "";

  const expectedAction = expected.filters?.action || "";
  const expectedActorId = expected.filters?.actorId || "";
  const expectedStartIso = expected.filters?.startDate || "";
  const expectedEndIso = expected.filters?.endDate || "";
  const expectedStartMs = expectedStartIso
    ? Date.parse(expectedStartIso)
    : undefined;
  const expectedEndMs = expectedEndIso ? Date.parse(expectedEndIso) : undefined;

  return streamAndVerifyNdjsonResponse(response, {
    label: "Audit export",
    maxBytes: expected.maxBytes ?? DEFAULT_MAX_AUDIT_EXPORT_BYTES,
    signal: expected.signal,
    shouldContinue: expected.shouldContinue,
    validateRecord: ({ lineIndex, record, sha256HexBeforeComplete }) => {
      const recType = record.type;

      if (lineIndex === 0) {
        if (recType !== "manifest") {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Audit export rejected before saving: first record must be the manifest.",
          );
        }
        if (record.format !== "audit-ndjson") {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Audit export rejected before saving: unrecognized audit manifest format.",
          );
        }
        if (record.organizationId !== expected.organizationId) {
          throw new NdjsonValidationError(
            "WORKSPACE_MISMATCH",
            "Audit export rejected before saving: manifest workspace does not match the active workspace.",
          );
        }
        if (
          typeof record.exportedAt !== "string" ||
          !Number.isFinite(Date.parse(record.exportedAt))
        ) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Audit export rejected before saving: manifest exportedAt timestamp is missing or invalid.",
          );
        }
        if (!isPlainObject(record.filters)) {
          throw new NdjsonValidationError(
            "FILTER_MISMATCH",
            "Audit export rejected before saving: manifest filter metadata is missing.",
          );
        }
        for (const [k, v] of Object.entries(record.filters)) {
          if (!ALLOWED_AUDIT_FILTER_KEYS.has(k)) {
            throw new NdjsonValidationError(
              "FILTER_MISMATCH",
              `Audit export rejected before saving: unexpected filter "${k}" in manifest.`,
            );
          }
          if (v !== undefined && typeof v !== "string") {
            throw new NdjsonValidationError(
              "FILTER_MISMATCH",
              `Audit export rejected before saving: invalid filter value for "${k}".`,
            );
          }
        }
        const manifestAction =
          typeof record.filters.action === "string"
            ? record.filters.action
            : "";
        const manifestActorId =
          typeof record.filters.actorId === "string"
            ? record.filters.actorId
            : "";
        const manifestStart =
          typeof record.filters.startDate === "string"
            ? record.filters.startDate
            : "";
        const manifestEnd =
          typeof record.filters.endDate === "string"
            ? record.filters.endDate
            : "";
        if (
          manifestAction !== expectedAction ||
          manifestActorId !== expectedActorId ||
          manifestStart !== expectedStartIso ||
          manifestEnd !== expectedEndIso
        ) {
          throw new NdjsonValidationError(
            "FILTER_MISMATCH",
            "Audit export rejected before saving: downloaded file filters do not match your applied filters.",
          );
        }

        manifestSeen = true;
        exportedAt = record.exportedAt;
        verifiedFilters = Object.fromEntries(
          Object.entries(record.filters).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        );
        return "hash";
      }

      if (recType === "complete") {
        if (!manifestSeen) {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Audit export rejected before saving: completion record appeared before manifest.",
          );
        }
        if (seenComplete) {
          throw new NdjsonValidationError(
            "DUPLICATE_COMPLETE",
            "Audit export rejected before saving: duplicate completion records detected.",
          );
        }
        if (!isPlainObject(record.data)) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Audit export rejected before saving: completion trailer is missing data.",
          );
        }
        const { count, sha256 } = record.data;
        if (
          typeof count !== "number" ||
          !Number.isInteger(count) ||
          count < 0
        ) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Audit export rejected before saving: completion record count is invalid.",
          );
        }
        if (count !== auditRowCount) {
          throw new NdjsonValidationError(
            "COUNT_MISMATCH",
            `Audit export rejected before saving: completion count (${count}) did not match downloaded rows (${auditRowCount}).`,
          );
        }
        if (typeof sha256 !== "string" || !HEX64_RE.test(sha256)) {
          throw new NdjsonValidationError(
            "DIGEST_MISMATCH",
            "Audit export rejected before saving: completion SHA-256 digest is missing or malformed.",
          );
        }

        const expectedDigest = sha256HexBeforeComplete();
        if (sha256.toLowerCase() !== expectedDigest) {
          throw new NdjsonValidationError(
            "DIGEST_MISMATCH",
            buildIntegrityMismatchMessage("Audit export"),
          );
        }

        seenComplete = true;
        verifiedSha256 = sha256.toLowerCase();
        return "complete";
      }

      if (recType === "manifest") {
        throw new NdjsonValidationError(
          "REORDERED_RECORD",
          "Audit export rejected before saving: duplicate manifest record found.",
        );
      }

      if (recType !== "auditLog") {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          `Audit export rejected before saving: unexpected record type "${String(recType)}".`,
        );
      }

      if (!isPlainObject(record.data)) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row is missing data payload.",
        );
      }

      const row = record.data;
      if (typeof row.id !== "string" || row.id.trim().length === 0) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row is missing a valid id.",
        );
      }
      if (row.organizationId !== expected.organizationId) {
        throw new NdjsonValidationError(
          "WORKSPACE_MISMATCH",
          "Audit export rejected before saving: audit row belongs to a different workspace.",
        );
      }
      if (typeof row.action !== "string" || row.action.trim().length === 0) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row is missing an action.",
        );
      }
      if (
        row.actorId !== null &&
        row.actorId !== undefined &&
        typeof row.actorId !== "string"
      ) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row has an invalid actorId.",
        );
      }
      if (
        row.entityId !== null &&
        row.entityId !== undefined &&
        typeof row.entityId !== "string"
      ) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row has an invalid entityId.",
        );
      }
      const createdAtMs =
        typeof row.createdAt === "string" ? Date.parse(row.createdAt) : NaN;
      if (!Number.isFinite(createdAtMs)) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Audit export rejected before saving: audit row timestamp is invalid.",
        );
      }
      if (expectedAction && !row.action.startsWith(expectedAction)) {
        throw new NdjsonValidationError(
          "FILTER_MISMATCH",
          "Audit export rejected before saving: audit row action does not match the applied filter.",
        );
      }
      if (expectedActorId && row.actorId !== expectedActorId) {
        throw new NdjsonValidationError(
          "FILTER_MISMATCH",
          "Audit export rejected before saving: audit row actor does not match the applied filter.",
        );
      }
      if (expectedStartMs !== undefined && createdAtMs < expectedStartMs) {
        throw new NdjsonValidationError(
          "FILTER_MISMATCH",
          "Audit export rejected before saving: audit row timestamp precedes the selected start date.",
        );
      }
      if (expectedEndMs !== undefined && createdAtMs > expectedEndMs) {
        throw new NdjsonValidationError(
          "FILTER_MISMATCH",
          "Audit export rejected before saving: audit row timestamp exceeds the selected end date.",
        );
      }

      auditRowCount += 1;
      return "hash";
    },
    finalize: () => {
      if (!manifestSeen) {
        throw new NdjsonValidationError(
          "TRUNCATED",
          "Audit export rejected before saving: downloaded file was empty.",
        );
      }
      if (!seenComplete) {
        throw new NdjsonValidationError(
          "TRUNCATED",
          "Audit export rejected before saving: download ended without a terminal completion record.",
        );
      }
      return {
        organizationId: expected.organizationId,
        exportedAt,
        count: auditRowCount,
        sha256: verifiedSha256,
        filters: verifiedFilters,
      };
    },
  });
}

export function triggerVerifiedBlobDownload(
  blob: Blob,
  filename: string,
): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export interface WorkspaceExportVerifyExpectation {
  organizationId: string;
  maxBytes?: number;
  signal?: AbortSignal;
  shouldContinue?: () => boolean;
}

export interface VerifiedWorkspaceExportSummary {
  organizationId: string;
  schemaVersion: number;
  createdAt: string;
  counts: Record<string, number>;
  totalRecords: number;
  sha256: string;
}

const FORBIDDEN_EXPORT_KEYS = new Set([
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

function hasForbiddenSecretKey(obj: Record<string, unknown>): string | null {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_EXPORT_KEYS.has(key)) return key;
  }
  if (isPlainObject(obj.user)) {
    for (const key of Object.keys(obj.user)) {
      if (FORBIDDEN_EXPORT_KEYS.has(key)) return key;
    }
  }
  return null;
}

/**
 * Verifies the consolidated workspace NDJSON export (/operations/export) prior
 * to download URL creation: manifest schemaVersion/organizationId, redacted
 * tenant-scoped rows, per-type counts (including manifest), 64 MiB bound,
 * and SHA-256 of exact preceding wire bytes including newlines.
 */
export async function verifyWorkspaceExportResponse(
  response: Response,
  expected: WorkspaceExportVerifyExpectation,
): Promise<{
  blob: Blob;
  meta: VerifiedWorkspaceExportSummary;
  totalBytes: number;
  lineCount: number;
}> {
  let manifestSeen = false;
  let schemaVersion = 0;
  let createdAt = "";
  const observedCounts: Record<string, number> = Object.create(null);
  let totalRecords = 0;
  let seenComplete = false;
  let verifiedCounts: Record<string, number> = {};
  let verifiedSha256 = "";

  return streamAndVerifyNdjsonResponse(response, {
    label: "Workspace export",
    maxBytes: expected.maxBytes ?? DEFAULT_MAX_WORKSPACE_EXPORT_BYTES,
    signal: expected.signal,
    shouldContinue: expected.shouldContinue,
    validateRecord: ({ lineIndex, record, sha256HexBeforeComplete }) => {
      const recType = record.type;

      if (lineIndex === 0) {
        if (recType !== "manifest") {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Workspace export rejected before saving: first record must be the manifest.",
          );
        }
        if (!isPlainObject(record.data)) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Workspace export rejected before saving: manifest payload is missing.",
          );
        }
        const m = record.data;
        if (m.schemaVersion !== 1) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Workspace export rejected before saving: unsupported manifest schemaVersion.",
          );
        }
        if (m.organizationId !== expected.organizationId) {
          throw new NdjsonValidationError(
            "WORKSPACE_MISMATCH",
            "Workspace export rejected before saving: manifest workspace does not match the active workspace.",
          );
        }
        if (
          typeof m.createdAt !== "string" ||
          !Number.isFinite(Date.parse(m.createdAt))
        ) {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Workspace export rejected before saving: manifest createdAt timestamp is missing or invalid.",
          );
        }
        if (m.description !== undefined && typeof m.description !== "string") {
          throw new NdjsonValidationError(
            "INVALID_MANIFEST",
            "Workspace export rejected before saving: manifest description is invalid.",
          );
        }

        manifestSeen = true;
        schemaVersion = 1;
        createdAt = m.createdAt;
        observedCounts.manifest = 1;
        totalRecords = 1;
        return "hash";
      }

      if (recType === "complete") {
        if (!manifestSeen) {
          throw new NdjsonValidationError(
            "REORDERED_RECORD",
            "Workspace export rejected before saving: completion record appeared before manifest.",
          );
        }
        if (seenComplete) {
          throw new NdjsonValidationError(
            "DUPLICATE_COMPLETE",
            "Workspace export rejected before saving: duplicate completion records detected.",
          );
        }
        if (!isPlainObject(record.data)) {
          throw new NdjsonValidationError(
            "INVALID_ROW",
            "Workspace export rejected before saving: completion trailer is missing data.",
          );
        }
        const { counts, sha256 } = record.data;
        if (!isPlainObject(counts)) {
          throw new NdjsonValidationError(
            "COUNT_MISMATCH",
            "Workspace export rejected before saving: completion counts map is missing or invalid.",
          );
        }

        const reportedKeys = Object.keys(counts);
        const observedKeys = Object.keys(observedCounts);
        if (reportedKeys.length !== observedKeys.length) {
          throw new NdjsonValidationError(
            "COUNT_MISMATCH",
            "Workspace export rejected before saving: completion record type counts do not match downloaded records.",
          );
        }

        for (const key of observedKeys) {
          const val = counts[key];
          if (
            typeof val !== "number" ||
            !Number.isInteger(val) ||
            val < 0 ||
            val !== observedCounts[key]
          ) {
            throw new NdjsonValidationError(
              "COUNT_MISMATCH",
              `Workspace export rejected before saving: count mismatch for "${key}".`,
            );
          }
        }

        if (typeof sha256 !== "string" || !HEX64_RE.test(sha256)) {
          throw new NdjsonValidationError(
            "DIGEST_MISMATCH",
            "Workspace export rejected before saving: completion SHA-256 digest is missing or malformed.",
          );
        }

        const expectedDigest = sha256HexBeforeComplete();
        if (sha256.toLowerCase() !== expectedDigest) {
          throw new NdjsonValidationError(
            "DIGEST_MISMATCH",
            buildIntegrityMismatchMessage("Workspace export"),
          );
        }

        seenComplete = true;
        verifiedCounts = { ...observedCounts };
        verifiedSha256 = sha256.toLowerCase();
        return "complete";
      }

      if (recType === "manifest") {
        throw new NdjsonValidationError(
          "REORDERED_RECORD",
          "Workspace export rejected before saving: duplicate manifest record found.",
        );
      }

      if (typeof recType !== "string" || recType.trim().length === 0) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          "Workspace export rejected before saving: record type is missing.",
        );
      }

      if (!isPlainObject(record.data)) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          `Workspace export rejected before saving: record "${recType}" is missing data payload.`,
        );
      }

      const row = record.data;
      if (recType === "workspace" && row.id !== expected.organizationId) {
        throw new NdjsonValidationError(
          "WORKSPACE_MISMATCH",
          "Workspace export rejected before saving: workspace record belongs to a different workspace.",
        );
      }
      if (
        "organizationId" in row &&
        row.organizationId !== null &&
        row.organizationId !== undefined &&
        row.organizationId !== expected.organizationId
      ) {
        throw new NdjsonValidationError(
          "WORKSPACE_MISMATCH",
          "Workspace export rejected before saving: record belongs to a different workspace.",
        );
      }

      const leakedKey = hasForbiddenSecretKey(row);
      if (leakedKey) {
        throw new NdjsonValidationError(
          "INVALID_ROW",
          `Workspace export rejected before saving: restricted internal field "${leakedKey}" must not be present.`,
        );
      }

      observedCounts[recType] = (observedCounts[recType] || 0) + 1;
      totalRecords += 1;
      return "hash";
    },
    finalize: () => {
      if (!manifestSeen) {
        throw new NdjsonValidationError(
          "TRUNCATED",
          "Workspace export rejected before saving: downloaded file was empty.",
        );
      }
      if (!seenComplete) {
        throw new NdjsonValidationError(
          "TRUNCATED",
          "Workspace export rejected before saving: download ended without a terminal completion record.",
        );
      }
      return {
        organizationId: expected.organizationId,
        schemaVersion,
        createdAt,
        counts: verifiedCounts,
        totalRecords,
        sha256: verifiedSha256,
      };
    },
  });
}
