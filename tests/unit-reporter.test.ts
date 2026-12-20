import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

test("unit reporting rejects a nonzero file exit even after its case passes and records the exit code", () => {
  const dir = mkdtempSync(join(tmpdir(), "organic-unit-reporter-"));
  try {
    writeFileSync(
      join(dir, "sample.cjs"),
      'require("node:test").test("passing case",()=>{}); process.exitCode=2;',
    );
    const reporter = pathToFileURL(
      join(process.cwd(), "scripts", "unit-reporter.mjs"),
    ).href;
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = spawnSync(
      process.execPath,
      ["--test", "--test-reporter=" + reporter, "sample.cjs"],
      { cwd: dir, env, encoding: "utf8", timeout: 30000 },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /Test process exit code 2, signal none/);
    const receipt = JSON.parse(
      readFileSync(join(dir, ".local", "unit-receipts.json"), "utf8"),
    );
    assert.equal(receipt.finalSummary.success, false);
    assert.equal(receipt.finalSummary.counts.passed, 1);
    assert.equal(receipt.finalSummary.counts.failed, 1);
    assert.deepEqual(receipt.failed[0].termination, {
      exitCode: 2,
      signal: null,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
