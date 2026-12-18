import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  buildSupportReference,
  parsePlatformSupportTrace,
} from "../packages/core/platform-support";
import {
  auditRowTraceTarget,
  formatSupportBytes,
  formatSupportUsd,
  jobRowTraceTarget,
  parseSupportTraceForTarget,
  supportTracePath,
  supportTraceTargetKey,
  validateSupportTraceTarget,
} from "../apps/web/app/platform-support-model";

test("platform support UI target helpers validate UUIDs, job domains, and explicit audit actions safely", () => {
  const orgId = randomUUID();
  const jobId = randomUUID();

  assert.deepEqual(
    validateSupportTraceTarget({ kind: "ai", organizationId: orgId, jobId }),
    { target: { kind: "ai", organizationId: orgId, jobId } },
  );
  assert.ok(
    validateSupportTraceTarget({
      kind: "publications",
      organizationId: orgId,
      jobId,
    }).error,
  );
  assert.ok(
    validateSupportTraceTarget({
      kind: "renders",
      organizationId: "bad-org",
      jobId,
    }).error,
  );
  assert.ok(
    validateSupportTraceTarget({
      kind: "media",
      organizationId: orgId,
      jobId: "bad-job",
    }).error,
  );

  for (const domain of ["ai", "renders", "media"] as const) {
    assert.deepEqual(
      jobRowTraceTarget(domain, { id: jobId, organizationId: orgId }),
      { kind: domain, organizationId: orgId, jobId },
    );
  }
  assert.equal(
    jobRowTraceTarget("publications", { id: jobId, organizationId: orgId }),
    null,
  );
  assert.equal(
    jobRowTraceTarget("reservations", { id: jobId, organizationId: orgId }),
    null,
  );

  assert.deepEqual(
    auditRowTraceTarget({
      action: "render.completed",
      entityId: jobId,
      organizationId: orgId,
    }),
    { kind: "renders", organizationId: orgId, jobId },
  );
  assert.deepEqual(
    auditRowTraceTarget({
      action: "ai.queued",
      entityId: jobId,
      organizationId: orgId,
    }),
    { kind: "ai", organizationId: orgId, jobId },
  );
  assert.deepEqual(
    auditRowTraceTarget({
      action: "media_generation.failed",
      entityId: jobId,
      organizationId: orgId,
    }),
    { kind: "media", organizationId: orgId, jobId },
  );
  assert.equal(
    auditRowTraceTarget({
      action: "ai.agent_run.approved",
      entityId: jobId,
      organizationId: orgId,
    }),
    null,
  );
  assert.equal(
    auditRowTraceTarget({
      action: "brand.saved",
      entityId: jobId,
      organizationId: orgId,
    }),
    null,
  );
  assert.equal(
    auditRowTraceTarget({
      action: "render.queued",
      entityId: null,
      organizationId: orgId,
    }),
    null,
  );

  const cursor = randomUUID();
  const path = supportTracePath(
    { kind: "ai", organizationId: orgId, jobId },
    cursor,
    10,
  );
  const url = new URL(path, "https://example.test");
  assert.equal(url.pathname, "/platform/operations/trace");
  assert.equal(url.searchParams.get("kind"), "ai");
  assert.equal(url.searchParams.get("organizationId"), orgId);
  assert.equal(url.searchParams.get("jobId"), jobId);
  assert.equal(url.searchParams.get("auditCursor"), cursor);
  assert.equal(url.searchParams.get("auditTake"), "10");
  assert.equal(
    supportTraceTargetKey({ kind: "media", organizationId: orgId, jobId }),
    `media:${orgId}:${jobId}`,
  );
  assert.equal(formatSupportUsd(null), "Unknown");
  assert.equal(formatSupportUsd(0), "$0.00");
  assert.equal(formatSupportBytes(null), "Unknown");
  assert.equal(formatSupportBytes(1024), "1,024 bytes");
});

test("parseSupportTraceForTarget rejects target mismatches and strips/rejects unexpected server fields", () => {
  const orgId = randomUUID();
  const jobId = randomUUID();
  const actorId = randomUUID();
  const now = new Date().toISOString();

  const valid = {
    readOnly: true,
    liveProvidersVerified: false,
    generatedAt: now,
    staleJobCutoffSeconds: 60,
    target: {
      kind: "ai",
      organizationId: orgId,
      organizationName: "North Studio",
      jobId,
    },
    correlation: {
      mode: "explicit_id_and_tenant_only",
      liveProbesPerformed: false,
      inferredLinksUsed: false,
      partialHistory: true,
      evidenceStatus: "partial",
      withheldFields: ["error", "prompt"],
      gaps: [
        {
          code: "error_payload_withheld",
          severity: "notice",
          target: "job",
          message: "Raw error withheld.",
        },
      ],
    },
    job: {
      kind: "ai",
      id: jobId,
      organizationId: orgId,
      actorId,
      task: "strategy",
      status: "FAILED",
      attempts: 1,
      creditReservationId: null,
      hasError: true,
      stuck: false,
      dispatchedAt: now,
      startedAt: now,
      heartbeatAt: now,
      completedAt: now,
      createdAt: now,
    },
    related: {
      kind: "ai",
      usageTotalCount: 0,
      usageTruncated: false,
      foreignUsageExcludedCount: 0,
      usageAttempts: [],
      agentRun: null,
      foreignAgentRunExcluded: false,
      creditReservation: null,
      creditReservationMissingOrForeign: false,
      creditEntriesTotalCount: 0,
      creditEntriesTruncated: false,
      creditEntries: [],
    },
    auditTrail: {
      readOnly: true,
      totalCount: 0,
      take: 20,
      nextCursor: null,
      hasMore: false,
      cursorInvalidOrOutOfScope: false,
      items: [],
    },
  };

  const target = { kind: "ai" as const, organizationId: orgId, jobId };
  assert.equal(parseSupportTraceForTarget(target, valid).target.jobId, jobId);

  assert.throws(() =>
    parseSupportTraceForTarget(
      { kind: "renders", organizationId: orgId, jobId },
      valid,
    ),
  );
  assert.throws(() =>
    parseSupportTraceForTarget(target, { ...valid, error: "leaked" }),
  );
  assert.throws(() =>
    parseSupportTraceForTarget(target, {
      ...valid,
      job: { ...valid.job, error: "leaked-raw-error" },
    }),
  );

  // SUPPORT-01D: buildSupportReference enforces allowlist redaction and excludes org name/actor IDs
  const secretNameTrace = {
    ...valid,
    target: {
      ...valid.target,
      organizationName: "https://evil.invalid/org?secret=leak",
    },
    job: {
      ...valid.job,
      task: "strategy https://secret.invalid",
    },
  };
  const aiRef = buildSupportReference(
    parsePlatformSupportTrace(secretNameTrace),
  );
  assert.equal(
    aiRef,
    `MOS-SUPPORT-REF v1 | kind=ai | org=${orgId} | job=${jobId} | task=REDACTED_CODE | status=FAILED | evidence=partial | error_recorded=yes | trace_at=${now}`,
  );
  assert.equal(aiRef.includes("evil.invalid"), false);
  assert.equal(aiRef.includes(actorId), false);
  assert.equal(aiRef.includes("\n"), false);
});
