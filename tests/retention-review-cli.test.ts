import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT_PATH = resolve("scripts/retention-review-report.mjs");

function buildValidNdjson(orgId: string, intervalDays?: number) {
  const filters: Record<string, unknown> = {};
  if (intervalDays !== undefined) filters.reviewIntervalDays = intervalDays;
  const manifest =
    JSON.stringify({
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
    }) + "\n";
  const status =
    JSON.stringify({
      type: "status",
      data: {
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
        },
        reviewSchedule: {
          configured: intervalDays !== undefined,
          reviewIntervalDays: intervalDays ?? null,
          dueStatus:
            intervalDays !== undefined
              ? "due_unknown_history"
              : "not_configured",
          nextReviewDueAt: null,
          lastCleanupAt: null,
          basis:
            intervalDays !== undefined
              ? "operator_supplied_interval_only"
              : "none",
          automatedSchedulingActive: false,
        },
      },
    }) + "\n";
  const prefix = manifest + status;
  const sha256 = createHash("sha256").update(prefix).digest("hex");
  const complete =
    JSON.stringify({
      type: "complete",
      data: { count: 0, truncated: false, totalMatchingCount: 0, sha256 },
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
  test("verifies valid report, supports two consecutive read-only runs, and validates output file", async () => {
    const orgId = randomUUID();
    const methods: string[] = [];
    const seenCookies: string[] = [];
    const server = createServer((req, res) => {
      methods.push(`${req.method} ${req.url}`);
      seenCookies.push(req.headers.cookie || "");
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "private, no-store",
      });
      res.end(buildValidNdjson(orgId, 14));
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

      const saved = await readFile(outPath, "utf8");
      assert.ok(saved.includes(orgId));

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
        res.end(JSON.stringify({ error: { message: "Forbidden" } }));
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
        ["forbidden", /forbidden|private/i],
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
      }
      await assert.rejects(() => readFile(outPath, "utf8"));
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
