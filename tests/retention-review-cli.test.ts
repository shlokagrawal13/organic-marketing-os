import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT_PATH = resolve("scripts/retention-review-report.mjs");
const MAX_REPORT_BYTES = 2 * 1024 * 1024;

function buildValidNdjson(
  orgId: string,
  options: {
    intervalDays?: number;
    extraEvents?: Array<Record<string, unknown>>;
    mutateManifest?: (m: Record<string, unknown>) => void;
    mutateStatus?: (s: Record<string, unknown>) => void;
    padToExactBytes?: number;
  } = {},
) {
  const filters: Record<string, unknown> = {};
  if (options.intervalDays !== undefined) {
    filters.reviewIntervalDays = options.intervalDays;
  }
  const manifestObj: Record<string, unknown> = {
    type: "manifest",
    format: "retention-review-ndjson",
    schemaVersion: 1,
    organizationId: orgId,
    observedAt: "2026-12-28T00:00:00.000Z",
    filters,
    maxHistoryRows: 200,
    automatedSchedulingActive: false,
    includesRawAuditDetails: false,
    deletesStoredObjects: false,
    readOnly: true,
  };
  options.mutateManifest?.(manifestObj);

  const statusObj: Record<string, unknown> = {
    organizationId: orgId,
    observedAt: "2026-12-28T00:00:00.000Z",
    readOnly: true,
    automatedSchedulingActive: false,
    legalHold: {
      state: "inactive",
      active: false,
      blocksDestructiveCleanup: false,
      latestEventAction: null,
      latestEventAt: null,
      hasCaseReference: false,
    },
    categories: {
      expiredInvitations: {
        totalCount: 2,
        batchEligibleCount: 2,
        batchLimit: 100,
        hasMoreThanBatch: false,
      },
      invalidatedIntents: {
        totalCount: 0,
        batchEligibleCount: 0,
        batchLimit: 100,
        hasMoreThanBatch: false,
      },
      canceledSchedules: {
        totalCount: 0,
        batchEligibleCount: 0,
        batchLimit: 100,
        hasMoreThanBatch: false,
      },
      staleRenders: {
        totalCount: 0,
        batchEligibleCount: 0,
        batchLimit: 100,
        hasMoreThanBatch: false,
        thresholdHours: 24,
        excludesRowsWithPrivateObjects: true,
      },
    },
    archivedAssets: {
      totalCandidates: 0,
      totalEstimatedBytes: 0,
      batchCandidates: 0,
      batchEstimatedBytes: 0,
      batchLimit: 100,
      hasMoreThanBatch: false,
      removesStoredObjects: false,
      storageReclamationNote: "Database metadata only.",
    },
    dbTrackedStorage: {
      assetsCount: 0,
      assetBytes: 0,
      renderOutputBytes: 0,
      renderSegmentBytes: 0,
    },
    latestRetentionPrune: null,
    latestAssetReconcile: null,
    hasLegacyAssetReconcileHistory: false,
    reviewSchedule: {
      configured: options.intervalDays !== undefined,
      reviewIntervalDays: options.intervalDays ?? null,
      dueStatus:
        options.intervalDays !== undefined
          ? "due_unknown_history"
          : "not_configured",
      nextReviewDueAt: null,
      lastCleanupAt: null,
      basis:
        options.intervalDays !== undefined
          ? "operator_supplied_interval_only"
          : "none",
      automatedSchedulingActive: false,
    },
    disclosures: ["Read-only report."],
  };
  options.mutateStatus?.(statusObj);

  const events = options.extraEvents ?? [];
  if (options.padToExactBytes !== undefined) {
    const baseWithoutDisclosure =
      JSON.stringify(manifestObj) +
      "\n" +
      JSON.stringify({ type: "status", data: statusObj }) +
      "\n" +
      events.map((e) => JSON.stringify(e) + "\n").join("");
    const placeholderSha = "0".repeat(64);
    const completeLine =
      JSON.stringify({
        type: "complete",
        data: {
          count: events.length,
          truncated: false,
          totalMatchingCount: events.length,
          sha256: placeholderSha,
        },
      }) + "\n";
    const remaining =
      options.padToExactBytes -
      Buffer.byteLength(baseWithoutDisclosure + completeLine, "utf8");
    if (remaining < 0) throw new Error("padToExactBytes too small");
    statusObj.disclosures = ["Read-only report." + "x".repeat(remaining)];
  }

  const lines = [
    JSON.stringify(manifestObj),
    JSON.stringify({ type: "status", data: statusObj }),
    ...events.map((e) => JSON.stringify(e)),
  ];
  const prefix = lines.join("\n") + "\n";
  const sha256 = createHash("sha256").update(prefix, "utf8").digest("hex");
  const complete =
    JSON.stringify({
      type: "complete",
      data: {
        count: events.length,
        truncated: false,
        totalMatchingCount: events.length,
        sha256,
      },
    }) + "\n";
  return prefix + complete;
}

function runCli(
  args: string[],
  env: Record<string, string | undefined> = {},
  stdin?: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, [SCRIPT_PATH, ...args], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    if (stdin !== undefined) {
      child.stdin.write(stdin);
    }
    child.stdin.end();
    child.on("close", (code) => resolveRun({ code, stdout, stderr }));
  });
}

describe("retention-review-report CLI", () => {
  test("verifies valid report (including quoted uppercase charset and split multibyte UTF-8), supports two consecutive read-only runs", async () => {
    const orgId = randomUUID();
    const methods: string[] = [];
    const seenCookies: string[] = [];
    const validText = buildValidNdjson(orgId, {
      intervalDays: 14,
      mutateStatus: (s) => {
        s.disclosures = ["नमस्ते 🌍 日本語 — café"];
      },
    });
    const validBuf = Buffer.from(validText, "utf8");
    const emojiIdx = validBuf.indexOf(Buffer.from("🌍", "utf8"));
    assert.ok(emojiIdx > 0);

    const server = createServer((req, res) => {
      methods.push(`${req.method} ${req.url}`);
      seenCookies.push(req.headers.cookie || "");
      res.writeHead(200, {
        "Content-Type": 'APPLICATION/X-NDJSON; Charset="utf-8"',
        "Cache-Control": "private, no-store",
      });
      // Split right in the middle of the 4-byte UTF-8 emoji sequence
      res.write(validBuf.subarray(0, emojiIdx + 2));
      setTimeout(() => {
        res.end(validBuf.subarray(emojiIdx + 2));
      }, 15);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const dir = await mkdtemp(join(tmpdir(), "ret-cli-"));
    const outPath = join(dir, "report.ndjson");
    try {
      const dummyCookie = "mos_session=" + "a".repeat(64);
      const run1 = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--review-interval-days",
          "14",
          "--output",
          outPath,
        ],
        { MARKETING_OS_SESSION_COOKIE: dummyCookie },
      );
      assert.equal(run1.code, 0, run1.stderr);
      const summary = JSON.parse(run1.stdout);
      assert.equal(summary.verified, true);
      assert.equal(summary.readOnly, true);
      assert.equal(summary.organizationId, orgId);
      assert.equal(summary.expiredInvitationsTotal, 2);
      assert.equal(summary.automatedSchedulingActive, false);
      assert.ok(!run1.stdout.includes("a".repeat(64)));

      const saved = await readFile(outPath);
      assert.deepEqual(saved, validBuf);
      assert.deepEqual(await readdir(dir), ["report.ndjson"]);

      // Second consecutive run via stdin cookie
      const run2 = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--review-interval-days",
          "14",
          "--cookie-stdin",
        ],
        { MARKETING_OS_SESSION_COOKIE: undefined },
        dummyCookie + "\n",
      );
      assert.equal(run2.code, 0, run2.stderr);
      assert.equal(methods.length, 2);
      assert.ok(methods.every((m) => m.startsWith("GET ")));
      assert.deepEqual(seenCookies, [dummyCookie, dummyCookie]);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects cookie CLI args, non-HTTPS non-loopback URLs, tampered SHA-256, wrong workspace, and forbidden keys", async () => {
    const orgId = randomUUID();
    const otherOrgId = randomUUID();
    const argReject = await runCli([
      "--api-url",
      "http://127.0.0.1:9999/api",
      "--workspace-id",
      orgId,
      "--cookie",
      "secret",
    ]);
    assert.notEqual(argReject.code, 0);
    assert.match(argReject.stderr, /cookie|argument/i);

    const httpReject = await runCli(
      ["--api-url", "http://example.com/api", "--workspace-id", orgId],
      { MARKETING_OS_SESSION_COOKIE: "mos_session=" + "b".repeat(64) },
    );
    assert.notEqual(httpReject.code, 0);
    assert.match(httpReject.stderr, /https|loopback/i);

    let mode: "tampered" | "wrong-org" | "forbidden" | "403" = "tampered";
    const server = createServer((_req, res) => {
      if (mode === "403") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "PRIVATE-ERR-SENTINEL" } }));
        return;
      }
      let body = buildValidNdjson(mode === "wrong-org" ? otherOrgId : orgId);
      if (mode === "tampered") {
        body = body.replace(
          /"sha256":"[a-f0-9]{64}"/,
          `"sha256":"${"0".repeat(64)}"`,
        );
      } else if (mode === "forbidden") {
        body = body.replace(
          '"readOnly":true',
          '"readOnly":true,"previewHash":"bad"',
        );
      }
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
      });
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const dir = await mkdtemp(join(tmpdir(), "ret-cli-neg-"));
    const outPath = join(dir, "never-written.ndjson");
    try {
      const expectations: Array<
        ["tampered" | "wrong-org" | "forbidden" | "403", RegExp]
      > = [
        ["tampered", /SHA-256/i],
        ["wrong-org", /workspace/i],
        ["forbidden", /unapproved|forbidden|private/i],
        ["403", /403|denied|forbidden/i],
      ];
      for (const [nextMode, pattern] of expectations) {
        mode = nextMode;
        const result = await runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--output",
            outPath,
          ],
          { MARKETING_OS_SESSION_COOKIE: "mos_session=" + "c".repeat(64) },
        );
        assert.notEqual(
          result.code,
          0,
          `Expected failure for mode=${nextMode}`,
        );
        assert.match(
          result.stderr,
          pattern,
          `Unexpected stderr for mode=${nextMode}: ${result.stderr}`,
        );
        assert.ok(!result.stderr.includes("PRIVATE-ERR-SENTINEL"));
        assert.ok(!result.stdout.includes("PRIVATE-ERR-SENTINEL"));
      }
      await assert.rejects(() => readFile(outPath, "utf8"));
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("Batch 0 RED/GREEN: enforces streaming 2 MiB cap (declared, chunked exact & cap+1), deadline on stalled body, and truncated/invalid UTF-8 without partial output", async () => {
    const orgId = randomUUID();
    const exactBuf = Buffer.from(
      buildValidNdjson(orgId, { padToExactBytes: MAX_REPORT_BYTES }),
      "utf8",
    );
    assert.equal(exactBuf.byteLength, MAX_REPORT_BYTES);

    let mode:
      | "declared-over"
      | "chunked-over"
      | "exact-cap"
      | "stalled-body"
      | "stalled-headers"
      | "truncated"
      | "bad-utf8" = "declared-over";
    let declaredBytesSent = 0;
    let chunkedBytesSent = 0;
    const server = createServer((req, res) => {
      if (mode === "stalled-headers") {
        // Hold headers open indefinitely until aborted
        req.on("close", () => res.destroy());
        return;
      }
      if (mode === "declared-over") {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Length": String(MAX_REPORT_BYTES + 1024),
        });
        const chunk = Buffer.alloc(64 * 1024, 0x78);
        const timer = setInterval(() => {
          if (res.destroyed || declaredBytesSent >= MAX_REPORT_BYTES + 1024) {
            clearInterval(timer);
            res.end();
            return;
          }
          declaredBytesSent += chunk.byteLength;
          res.write(chunk);
        }, 10);
        req.on("close", () => clearInterval(timer));
        return;
      }
      if (mode === "chunked-over") {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
        });
        const chunk = Buffer.alloc(256 * 1024, 0x7a);
        const send = () => {
          if (
            res.destroyed ||
            chunkedBytesSent > MAX_REPORT_BYTES + 512 * 1024
          ) {
            res.end();
            return;
          }
          chunkedBytesSent += chunk.byteLength;
          res.write(chunk);
          setTimeout(send, 5);
        };
        req.on("close", () => res.destroy());
        send();
        return;
      }
      if (mode === "exact-cap") {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Length": String(exactBuf.byteLength),
        });
        res.end(exactBuf);
        return;
      }
      if (mode === "stalled-body") {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
        });
        res.write('{"type":"manifest"}\n');
        req.on("close", () => res.destroy());
        return;
      }
      if (mode === "truncated") {
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson; charset=utf-8",
        });
        const full = buildValidNdjson(orgId);
        res.end(full.slice(0, Math.floor(full.length / 2)));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
      });
      res.end(Buffer.from([0x7b, 0xff, 0xfe, 0x0a]));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const dir = await mkdtemp(join(tmpdir(), "ret-cli-cap-"));
    const cookie = "mos_session=" + "d".repeat(64);
    try {
      // Exact 2 MiB succeeds
      mode = "exact-cap";
      const okPath = join(dir, "exact.ndjson");
      const okRes = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--output",
          okPath,
        ],
        { MARKETING_OS_SESSION_COOKIE: cookie },
      );
      assert.equal(okRes.code, 0, okRes.stderr);
      assert.equal((await readFile(okPath)).byteLength, MAX_REPORT_BYTES);

      // Declared over cap must fail early WITHOUT reading entire body
      mode = "declared-over";
      declaredBytesSent = 0;
      const declOut = join(dir, "decl.ndjson");
      const declRes = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--output",
          declOut,
        ],
        { MARKETING_OS_SESSION_COOKIE: cookie },
      );
      assert.notEqual(declRes.code, 0);
      assert.match(declRes.stderr, /2 MiB|size limit/i);
      assert.ok(
        declaredBytesSent < MAX_REPORT_BYTES,
        `Declared over-cap should abort early, server sent ${declaredBytesSent} bytes`,
      );
      await assert.rejects(() => readFile(declOut));

      // Chunked over cap (no Content-Length) must cancel at overflow
      mode = "chunked-over";
      chunkedBytesSent = 0;
      const chunkOut = join(dir, "chunk.ndjson");
      const chunkRes = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--output",
          chunkOut,
        ],
        { MARKETING_OS_SESSION_COOKIE: cookie },
      );
      assert.notEqual(chunkRes.code, 0);
      assert.match(chunkRes.stderr, /2 MiB|size limit/i);
      await assert.rejects(() => readFile(chunkOut));

      // Finite deadline covers stalled headers and stalled body
      for (const stallMode of ["stalled-headers", "stalled-body"] as const) {
        mode = stallMode;
        const stallOut = join(dir, `${stallMode}.ndjson`);
        const stallRes = await runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--timeout-ms",
            "150",
            "--output",
            stallOut,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        );
        assert.notEqual(stallRes.code, 0, `Expected timeout for ${stallMode}`);
        assert.match(stallRes.stderr, /timed out|timeout|deadline/i);
        await assert.rejects(() => readFile(stallOut));
      }

      // Truncated & malformed UTF-8 leave no partial file
      for (const failMode of ["truncated", "bad-utf8"] as const) {
        mode = failMode;
        const out = join(dir, `${failMode}.ndjson`);
        const res = await runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--output",
            out,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        );
        assert.notEqual(res.code, 0);
        await assert.rejects(() => readFile(out));
      }
      assert.deepEqual(await readdir(dir), ["exact.ndjson"]);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("Batch 0 RED/GREEN: rejects misleading Content-Type, partial/non-200 status, unapproved extra field with valid digest, and never leaks header sentinels", async () => {
    const orgId = randomUUID();
    const headerSentinel = "HDR-SECRET-SENTINEL-991";
    const fieldSentinel = "EXTRA-FIELD-SENTINEL-882";

    let caseIdx = 0;
    const cases: Array<{
      name: string;
      status: number;
      contentType: string;
      body: string;
      stderrRe: RegExp;
    }> = [
      {
        name: "suffix media type",
        status: 200,
        contentType: `application/x-ndjson-extra; note=${headerSentinel}`,
        body: buildValidNdjson(orgId),
        stderrRe: /content-type/i,
      },
      {
        name: "unsupported charset",
        status: 200,
        contentType: `application/x-ndjson; charset=latin1`,
        body: buildValidNdjson(orgId),
        stderrRe: /content-type/i,
      },
      {
        name: "unknown parameter",
        status: 200,
        contentType: `application/x-ndjson; x=${headerSentinel}`,
        body: buildValidNdjson(orgId),
        stderrRe: /content-type/i,
      },
      {
        name: "duplicate charset parameter",
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8; charset=utf-8",
        body: buildValidNdjson(orgId),
        stderrRe: /content-type/i,
      },
      {
        name: "206 partial content",
        status: 206,
        contentType: "application/x-ndjson; charset=utf-8",
        body: buildValidNdjson(orgId),
        stderrRe: /HTTP 206|expected HTTP 200/i,
      },
      {
        name: "201 created",
        status: 201,
        contentType: "application/x-ndjson; charset=utf-8",
        body: buildValidNdjson(orgId),
        stderrRe: /HTTP 201|expected HTTP 200/i,
      },
      {
        name: "extra unapproved field with recomputed valid digest",
        status: 200,
        contentType: "application/x-ndjson; charset=utf-8",
        body: buildValidNdjson(orgId, {
          mutateManifest: (m) => {
            m.unexpectedExtra = fieldSentinel;
          },
        }),
        stderrRe: /unapproved|unexpected|manifest/i,
      },
    ];

    const server = createServer((_req, res) => {
      const c = cases[caseIdx]!;
      res.writeHead(c.status, { "Content-Type": c.contentType });
      res.end(c.body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const cookie = "mos_session=" + "e".repeat(64);
    try {
      for (let i = 0; i < cases.length; i += 1) {
        caseIdx = i;
        const c = cases[i]!;
        const res = await runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        );
        assert.notEqual(res.code, 0, `Expected failure for case: ${c.name}`);
        assert.match(res.stderr, c.stderrRe, `Case ${c.name}: ${res.stderr}`);
        assert.ok(
          !res.stderr.includes(headerSentinel) &&
            !res.stdout.includes(headerSentinel),
          `Header sentinel leaked in ${c.name}`,
        );
        assert.ok(
          !res.stderr.includes(fieldSentinel) &&
            !res.stdout.includes(fieldSentinel),
          `Field sentinel leaked in ${c.name}`,
        );
      }
    } finally {
      server.close();
    }
  });

  test("Batch 0 RED/GREEN: refuses overwriting existing file, refuses symlink target, handles concurrent writers atomically, and cleans up staging files", async () => {
    const orgId = randomUUID();
    const valid = buildValidNdjson(orgId);
    const server = createServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
      });
      res.end(valid);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    const dir = await mkdtemp(join(tmpdir(), "ret-cli-pub-"));
    const cookie = "mos_session=" + "f".repeat(64);
    try {
      // 1. Pre-existing regular file must NOT be overwritten
      const existing = join(dir, "existing.ndjson");
      await writeFile(existing, "ORIGINAL-KEEP-ME", "utf8");
      const existRes = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--output",
          existing,
        ],
        { MARKETING_OS_SESSION_COOKIE: cookie },
      );
      assert.notEqual(
        existRes.code,
        0,
        "Expected refusal to overwrite existing file",
      );
      assert.equal(await readFile(existing, "utf8"), "ORIGINAL-KEEP-ME");

      // 2. Destination symlink (where OS permits creating symlinks) must NOT be followed
      const realTarget = join(dir, "target.ndjson");
      await writeFile(realTarget, "TARGET-UNTOUCHED", "utf8");
      const symPath = join(dir, "link.ndjson");
      let symlinkCreated = false;
      try {
        await symlink(realTarget, symPath, "file");
        symlinkCreated = true;
      } catch {
        // Windows without Developer Mode / SeCreateSymbolicLinkPrivilege skips symlink creation only
      }
      if (symlinkCreated) {
        const symRes = await runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--output",
            symPath,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        );
        assert.notEqual(symRes.code, 0, "Expected refusal on symlink target");
        assert.equal(await readFile(realTarget, "utf8"), "TARGET-UNTOUCHED");
      }

      // 3. Simultaneous writers racing for the same path -> exactly one succeeds
      const racePath = join(dir, "race.ndjson");
      const [r1, r2] = await Promise.all([
        runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--output",
            racePath,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        ),
        runCli(
          [
            "--api-url",
            `http://127.0.0.1:${port}/api`,
            "--workspace-id",
            orgId,
            "--output",
            racePath,
          ],
          { MARKETING_OS_SESSION_COOKIE: cookie },
        ),
      ]);
      const successes = [r1, r2].filter((r) => r.code === 0).length;
      const failures = [r1, r2].filter((r) => r.code !== 0).length;
      assert.equal(successes, 1, `Expected 1 winner, got ${successes}`);
      assert.equal(failures, 1, `Expected 1 loser, got ${failures}`);
      assert.equal(await readFile(racePath, "utf8"), valid);

      // 4. Directory path as --output fails cleanly without leaving staging files
      const dirRes = await runCli(
        [
          "--api-url",
          `http://127.0.0.1:${port}/api`,
          "--workspace-id",
          orgId,
          "--output",
          dir,
        ],
        { MARKETING_OS_SESSION_COOKIE: cookie },
      );
      assert.notEqual(dirRes.code, 0);

      const filesLeft = (await readdir(dir)).sort();
      const expectedFiles = symlinkCreated
        ? ["existing.ndjson", "link.ndjson", "race.ndjson", "target.ndjson"]
        : ["existing.ndjson", "race.ndjson", "target.ndjson"];
      assert.deepEqual(filesLeft, expectedFiles);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
