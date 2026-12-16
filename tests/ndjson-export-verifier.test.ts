import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  DEFAULT_MAX_WORKSPACE_EXPORT_BYTES,
  NdjsonValidationError,
  StreamingSha256,
  verifyAuditExportResponse,
  verifyWorkspaceExportResponse,
} from "../apps/web/app/ndjson-export-verifier";

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeChunkedResponse(
  bytes: Uint8Array,
  chunkSize: number,
  headers: Record<string, string> = {},
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.byteLength; i += chunkSize) {
        controller.enqueue(bytes.subarray(i, i + chunkSize));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers });
}

function buildValidAuditExportBytes(options: {
  organizationId: string;
  filters?: Record<string, string>;
  rows?: Array<Record<string, unknown>>;
}): Uint8Array {
  const manifest =
    JSON.stringify({
      type: "manifest",
      format: "audit-ndjson",
      organizationId: options.organizationId,
      exportedAt: "2026-12-16T10:00:00.000Z",
      filters: options.filters ?? {},
    }) + "\n";

  const rowsText = (options.rows ?? [])
    .map((row) => JSON.stringify({ type: "auditLog", data: row }) + "\n")
    .join("");

  const preceding = encode(manifest + rowsText);
  const sha256 = sha256Hex(preceding);
  const complete = encode(
    JSON.stringify({
      type: "complete",
      data: { count: (options.rows ?? []).length, sha256 },
    }) + "\n",
  );

  const out = new Uint8Array(preceding.byteLength + complete.byteLength);
  out.set(preceding, 0);
  out.set(complete, preceding.byteLength);
  return out;
}

describe("NDJSON streaming SHA-256 and audit export verification (DATA-01H)", () => {
  test("StreamingSha256 matches node:crypto across padding boundaries and split multi-byte Unicode chunks", () => {
    const samples = [
      "",
      "a",
      "abc",
      "x".repeat(55),
      "x".repeat(56),
      "x".repeat(64),
      "x".repeat(65),
      "x".repeat(128),
      "नमस्ते 🌍 日本語 — café — 𐍈 ".repeat(75),
    ];

    for (const sample of samples) {
      const bytes = encode(sample);
      const expected = sha256Hex(bytes);

      for (const step of [1, 3, 17, 64, bytes.byteLength || 1]) {
        const hasher = new StreamingSha256();
        for (let i = 0; i < bytes.byteLength; i += step) {
          hasher.update(bytes.subarray(i, i + step));
        }
        assert.equal(
          hasher.digestHex(),
          expected,
          `Mismatch for length=${bytes.byteLength} step=${step}`,
        );
      }
    }
  });

  test("accepts valid Unicode audit export streamed in 5-byte chunks (including split multi-byte characters)", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const bytes = buildValidAuditExportBytes({
      organizationId: orgId,
      filters: {
        action: "content.",
        startDate: "2026-12-01T00:00:00.000Z",
        endDate: "2026-12-31T23:59:59.999Z",
      },
      rows: [
        {
          id: "audit-1",
          organizationId: orgId,
          actorId: "actor-1",
          action: "content.created",
          entityId: "entity-1",
          detail: { label: "नमस्ते 🌍 café", nested: { ok: true } },
          createdAt: "2026-12-10T12:00:00.000Z",
        },
        {
          id: "audit-2",
          organizationId: orgId,
          actorId: null,
          action: "content.approved",
          entityId: null,
          detail: { note: "日本語タイトル 🚀" },
          createdAt: "2026-12-11T15:30:00.000Z",
        },
      ],
    });

    const response = makeChunkedResponse(bytes, 5);
    const verified = await verifyAuditExportResponse(response, {
      organizationId: orgId,
      filters: {
        action: "content.",
        startDate: "2026-12-01T00:00:00.000Z",
        endDate: "2026-12-31T23:59:59.999Z",
      },
    });

    assert.equal(verified.meta.count, 2);
    assert.equal(verified.meta.organizationId, orgId);
    assert.equal(verified.lineCount, 4);
    assert.equal(verified.totalBytes, bytes.byteLength);
    assert.deepEqual(new Uint8Array(await verified.blob.arrayBuffer()), bytes);
  });

  test("accepts valid empty result audit export (0 rows)", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const bytes = buildValidAuditExportBytes({
      organizationId: orgId,
      filters: { action: "missing.action" },
      rows: [],
    });

    const verified = await verifyAuditExportResponse(
      makeChunkedResponse(bytes, 19),
      {
        organizationId: orgId,
        filters: { action: "missing.action" },
      },
    );

    assert.equal(verified.meta.count, 0);
    assert.equal(verified.lineCount, 2);
  });

  test("handles large multi-thousand-row audit exports cleanly without exceeding bounds", async () => {
    const orgId = "22222222-2222-4222-8222-222222222222";
    const rows = Array.from({ length: 4000 }, (_, i) => ({
      id: `row-${i}`,
      organizationId: orgId,
      actorId: "actor-1",
      action: "team.invited",
      entityId: `target-${i}`,
      detail: { idx: i, tag: "日本語-check" },
      createdAt: "2026-12-15T10:00:00.000Z",
    }));
    const bytes = buildValidAuditExportBytes({ organizationId: orgId, rows });
    const verified = await verifyAuditExportResponse(
      makeChunkedResponse(bytes, 32 * 1024),
      { organizationId: orgId },
    );

    assert.equal(verified.meta.count, 4000);
    assert.equal(verified.lineCount, 4002);
  });

  test("rejects SHA-256 mismatch and clarifies checksum does not authenticate sender", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const valid = new TextDecoder().decode(
      buildValidAuditExportBytes({
        organizationId: orgId,
        rows: [
          {
            id: "a1",
            organizationId: orgId,
            actorId: "u1",
            action: "team.invited",
            entityId: null,
            detail: {},
            createdAt: "2026-12-10T00:00:00.000Z",
          },
        ],
      }),
    );
    const tampered = valid.replace('"team.invited"', '"team.tamperd"');

    await assert.rejects(
      () =>
        verifyAuditExportResponse(makeChunkedResponse(encode(tampered), 17), {
          organizationId: orgId,
        }),
      (err: unknown) => {
        assert.ok(err instanceof NdjsonValidationError);
        assert.equal(err.code, "DIGEST_MISMATCH");
        assert.match(err.message, /SHA-256 mismatch/i);
        assert.match(err.message, /do not authenticate the sender/i);
        return true;
      },
    );
  });

  test("rejects CRLF alteration in preceding bytes even if JSON re-parses identically", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const raw = new TextDecoder().decode(
      buildValidAuditExportBytes({ organizationId: orgId }),
    );
    const crlfMutated = raw.replace('"filters":{}}\n', '"filters":{}}\r\n');

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode(crlfMutated), 11),
          { organizationId: orgId },
        ),
      (err: unknown) => {
        assert.ok(err instanceof NdjsonValidationError);
        assert.equal(err.code, "DIGEST_MISMATCH");
        return true;
      },
    );
  });

  test("rejects truncated stream, missing completion trailer, and unterminated final record", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const full = buildValidAuditExportBytes({
      organizationId: orgId,
      rows: [
        {
          id: "a1",
          organizationId: orgId,
          actorId: "u1",
          action: "team.invited",
          entityId: null,
          detail: {},
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      ],
    });
    const fullText = new TextDecoder().decode(full);
    const withoutComplete = fullText.split("\n").slice(0, 2).join("\n") + "\n";

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode(withoutComplete), 13),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "TRUNCATED",
    );

    const missingTrailingLf = full.subarray(0, full.byteLength - 1);
    await assert.rejects(
      () =>
        verifyAuditExportResponse(makeChunkedResponse(missingTrailingLf, 13), {
          organizationId: orgId,
        }),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "TRUNCATED",
    );
  });

  test("rejects duplicate completion records and trailing bytes after completion", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const fullText = new TextDecoder().decode(
      buildValidAuditExportBytes({ organizationId: orgId }),
    );
    const lines = fullText.trimEnd().split("\n");
    const duplicated = `${lines[0]}\n${lines[1]}\n${lines[1]}\n`;

    await assert.rejects(
      () =>
        verifyAuditExportResponse(makeChunkedResponse(encode(duplicated), 21), {
          organizationId: orgId,
        }),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "TRAILING_DATA",
    );
  });

  test("rejects reordered manifest/complete records and wrong workspace or filters", async () => {
    const orgA = "11111111-1111-4111-8111-111111111111";
    const orgB = "99999999-9999-4999-8999-999999999999";

    const reorderedLine =
      JSON.stringify({
        type: "auditLog",
        data: {
          id: "a1",
          organizationId: orgA,
          actorId: "u1",
          action: "team.invited",
          entityId: null,
          detail: {},
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      }) + "\n";

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode(reorderedLine), 16),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "REORDERED_RECORD",
    );

    const wrongOrgBytes = buildValidAuditExportBytes({ organizationId: orgB });
    await assert.rejects(
      () =>
        verifyAuditExportResponse(makeChunkedResponse(wrongOrgBytes, 16), {
          organizationId: orgA,
        }),
      (err: unknown) =>
        err instanceof NdjsonValidationError &&
        err.code === "WORKSPACE_MISMATCH",
    );

    const wrongRowOrgManifest =
      JSON.stringify({
        type: "manifest",
        format: "audit-ndjson",
        organizationId: orgA,
        exportedAt: "2026-12-16T10:00:00.000Z",
        filters: {},
      }) +
      "\n" +
      JSON.stringify({
        type: "auditLog",
        data: {
          id: "x1",
          organizationId: orgB,
          actorId: "u1",
          action: "team.invited",
          entityId: null,
          detail: {},
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      }) +
      "\n";

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode(wrongRowOrgManifest), 16),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError &&
        err.code === "WORKSPACE_MISMATCH",
    );

    const wrongFilterBytes = buildValidAuditExportBytes({
      organizationId: orgA,
      filters: { action: "other." },
    });
    await assert.rejects(
      () =>
        verifyAuditExportResponse(makeChunkedResponse(wrongFilterBytes, 16), {
          organizationId: orgA,
          filters: { action: "team." },
        }),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "FILTER_MISMATCH",
    );
  });

  test("rejects count mismatches, malformed JSON, invalid UTF-8, and scope changes", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";

    const manifest =
      JSON.stringify({
        type: "manifest",
        format: "audit-ndjson",
        organizationId: orgId,
        exportedAt: "2026-12-16T10:00:00.000Z",
        filters: {},
      }) + "\n";
    const row =
      JSON.stringify({
        type: "auditLog",
        data: {
          id: "a1",
          organizationId: orgId,
          actorId: "u1",
          action: "team.invited",
          entityId: null,
          detail: {},
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      }) + "\n";
    const digest = sha256Hex(encode(manifest + row));
    const wrongCountComplete =
      JSON.stringify({
        type: "complete",
        data: { count: 2, sha256: digest },
      }) + "\n";

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode(manifest + row + wrongCountComplete), 15),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "COUNT_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(encode("{bad-json\n"), 8),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "MALFORMED_JSON",
    );

    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          makeChunkedResponse(new Uint8Array([0xff, 0xfe, 0x0a]), 3),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "MALFORMED_UTF8",
    );

    let keepGoing = true;
    const valid = buildValidAuditExportBytes({ organizationId: orgId });
    const delayedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(valid.subarray(0, 40));
        setTimeout(() => {
          keepGoing = false;
          controller.enqueue(valid.subarray(40));
          controller.close();
        }, 20);
      },
    });
    await assert.rejects(
      () =>
        verifyAuditExportResponse(
          new Response(delayedStream, { status: 200 }),
          {
            organizationId: orgId,
            shouldContinue: () => keepGoing,
          },
        ),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });
});

function buildValidWorkspaceExportBytes(options: {
  organizationId: string;
  schemaVersion?: number;
  rows?: Array<{ type: string; data: Record<string, unknown> }>;
  overrideCounts?: Record<string, number>;
  overrideSha256?: string;
}): Uint8Array {
  const manifestObj = {
    type: "manifest",
    data: {
      schemaVersion: options.schemaVersion ?? 1,
      createdAt: "2026-12-16T10:00:00.000Z",
      organizationId: options.organizationId,
      description: "Workspace data export.",
    },
  };
  const counts: Record<string, number> = { manifest: 1 };
  const lines = [JSON.stringify(manifestObj) + "\n"];
  for (const row of options.rows ?? []) {
    counts[row.type] = (counts[row.type] || 0) + 1;
    lines.push(JSON.stringify(row) + "\n");
  }
  const preceding = encode(lines.join(""));
  const sha256 = options.overrideSha256 ?? sha256Hex(preceding);
  const complete = encode(
    JSON.stringify({
      type: "complete",
      data: {
        counts: options.overrideCounts ?? counts,
        sha256,
      },
    }) + "\n",
  );
  const out = new Uint8Array(preceding.byteLength + complete.byteLength);
  out.set(preceding, 0);
  out.set(complete, preceding.byteLength);
  return out;
}

describe("Workspace NDJSON export verification (DATA-01I)", () => {
  test("accepts valid workspace export matching manifest, counts by type including manifest, and raw-byte SHA-256", async () => {
    const orgId = "33333333-3333-4333-8333-333333333333";
    const bytes = buildValidWorkspaceExportBytes({
      organizationId: orgId,
      rows: [
        {
          type: "workspace",
          data: { id: orgId, name: "Launch Studio Café 🌍" },
        },
        {
          type: "content",
          data: { id: "c-1", organizationId: orgId, title: "Intro" },
        },
        {
          type: "member",
          data: {
            role: "OWNER",
            createdAt: "2026-12-01T00:00:00.000Z",
            user: { id: "u-1", name: "Owner", email: "owner@example.test" },
          },
        },
      ],
    });

    const verified = await verifyWorkspaceExportResponse(
      makeChunkedResponse(bytes, 19),
      { organizationId: orgId },
    );

    assert.equal(verified.meta.organizationId, orgId);
    assert.equal(verified.meta.schemaVersion, 1);
    assert.equal(verified.meta.totalRecords, 4);
    assert.deepEqual(verified.meta.counts, {
      manifest: 1,
      workspace: 1,
      content: 1,
      member: 1,
    });
    assert.deepEqual(new Uint8Array(await verified.blob.arrayBuffer()), bytes);
  });

  test("rejects wrong schemaVersion, incorrect per-type counts, missing manifest count, and digest mismatch", async () => {
    const orgId = "33333333-3333-4333-8333-333333333333";

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({
              organizationId: orgId,
              schemaVersion: 99,
            }),
            23,
          ),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "INVALID_MANIFEST",
    );

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({
              organizationId: orgId,
              rows: [
                {
                  type: "workspace",
                  data: { id: orgId, name: "Org" },
                },
              ],
              overrideCounts: { manifest: 1, workspace: 2 },
            }),
            23,
          ),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "COUNT_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({
              organizationId: orgId,
              overrideCounts: {},
            }),
            23,
          ),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "COUNT_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({
              organizationId: orgId,
              overrideSha256: "0".repeat(64),
            }),
            23,
          ),
          { organizationId: orgId },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "DIGEST_MISMATCH",
    );
  });

  test("rejects foreign scope, leaked secrets, oversized 64 MiB Content-Length, and stream truncation", async () => {
    const orgA = "33333333-3333-4333-8333-333333333333";
    const orgB = "44444444-4444-4444-8444-444444444444";

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({ organizationId: orgB }),
            16,
          ),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError &&
        err.code === "WORKSPACE_MISMATCH",
    );

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(
            buildValidWorkspaceExportBytes({
              organizationId: orgA,
              rows: [
                {
                  type: "member",
                  data: {
                    role: "OWNER",
                    user: { id: "u1", passwordHash: "scrypt:bad" },
                  },
                },
              ],
            }),
            16,
          ),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "INVALID_ROW",
    );

    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(encode("{}"), 2, {
            "content-length": String(DEFAULT_MAX_WORKSPACE_EXPORT_BYTES + 1),
          }),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "SIZE_LIMIT",
    );

    const valid = buildValidWorkspaceExportBytes({ organizationId: orgA });
    await assert.rejects(
      () =>
        verifyWorkspaceExportResponse(
          makeChunkedResponse(valid.subarray(0, valid.byteLength - 15), 11),
          { organizationId: orgA },
        ),
      (err: unknown) =>
        err instanceof NdjsonValidationError && err.code === "TRUNCATED",
    );
  });
});
