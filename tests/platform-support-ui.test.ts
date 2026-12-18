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
      kind: "billing",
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

  for (const domain of [
    "ai",
    "renders",
    "media",
    "publications",
    "reservations",
  ] as const) {
    assert.deepEqual(
      validateSupportTraceTarget({
        kind: domain,
        organizationId: orgId,
        jobId,
      }),
      { target: { kind: domain, organizationId: orgId, jobId } },
    );
    assert.deepEqual(
      jobRowTraceTarget(domain, { id: jobId, organizationId: orgId }),
      { kind: domain, organizationId: orgId, jobId },
    );
    assert.equal(
      jobRowTraceTarget(domain, { id: "bad-id", organizationId: orgId }),
      null,
    );
  }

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
  for (const pubAction of [
    "publication.attempt_reserved",
    "publication.submission_boundary",
    "publication.upload_session_saved",
    "publication.confirmed",
    "publication.rejected",
    "publication.unknown",
    "publication.blocked",
    "publication.interrupted",
  ]) {
    assert.deepEqual(
      auditRowTraceTarget({
        action: pubAction,
        entityId: jobId,
        organizationId: orgId,
      }),
      { kind: "publications", organizationId: orgId, jobId },
    );
  }
  for (const excludedAction of [
    "publication.prepared",
    "publication.canceled",
    "publication.youtube_policy_reviewed",
    "publication.scheduled",
    "publication.schedule_claimed",
    "publication.schedule_needs_review",
    "credits.adjusted",
  ]) {
    assert.equal(
      auditRowTraceTarget({
        action: excludedAction,
        entityId: jobId,
        organizationId: orgId,
      }),
      null,
    );
  }
  assert.deepEqual(
    auditRowTraceTarget({
      action: "credits.review_resolved",
      entityId: jobId,
      organizationId: orgId,
    }),
    { kind: "reservations", organizationId: orgId, jobId },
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

  // SUPPORT-01G: buildSupportReference for publications & reservations enforces redaction and allowlist
  const pubIntentId = randomUUID();
  const pubContentId = randomUUID();
  const pubTrace = parsePlatformSupportTrace({
    readOnly: true,
    liveProvidersVerified: false,
    generatedAt: now,
    staleJobCutoffSeconds: 90,
    target: {
      kind: "publications",
      organizationId: orgId,
      organizationName: "https://evil.invalid/pub?token=secret",
      jobId,
    },
    correlation: {
      mode: "explicit_id_and_tenant_only",
      liveProbesPerformed: false,
      inferredLinksUsed: false,
      partialHistory: true,
      evidenceStatus: "partial",
      withheldFields: ["providerRequestId", "uploadSessionCiphertext"],
      gaps: [],
    },
    job: {
      kind: "publications",
      id: jobId,
      organizationId: orgId,
      intentId: pubIntentId,
      connectionId: null,
      contentId: pubContentId,
      contentRevision: 3,
      status: "REJECTED",
      version: 2,
      outcomeCode: "UPLOAD_REJECTED",
      mediaBytes: 2048,
      hasMediaDigest: true,
      hasPolicySnapshot: true,
      hasUploadSession: false,
      hasProviderRequestId: true,
      hasProviderPostId: false,
      startedAt: now,
      completedAt: now,
      createdAt: now,
    },
    related: {
      kind: "publications",
      intent: null,
      intentMissingOrForeign: false,
      intentMismatched: false,
      connection: null,
      connectionMissingOrForeign: true,
      content: null,
      contentMissingOrForeign: false,
      contentVersion: null,
      policyReview: null,
      policyReviewMissingOrMismatched: false,
      schedule: null,
      scheduleMismatchedOrAmbiguous: false,
      render: null,
      renderMissingOrMismatched: false,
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
  });
  const pubRef = buildSupportReference(
    parseSupportTraceForTarget(
      { kind: "publications", organizationId: orgId, jobId },
      pubTrace,
    ),
  );
  assert.throws(() =>
    parseSupportTraceForTarget(
      { kind: "publications", organizationId: orgId, jobId },
      {
        ...pubTrace,
        job: {
          ...pubTrace.job,
          outcomeCode: "Bearer https://secret.invalid/token",
        },
      },
    ),
  );
  assert.equal(
    pubRef,
    `MOS-SUPPORT-REF v1 | kind=publications | org=${orgId} | job=${jobId} | intent=${pubIntentId} | content=${pubContentId} | rev=3 | outcome=UPLOAD_REJECTED | status=REJECTED | evidence=partial | error_recorded=yes | trace_at=${now}`,
  );
  assert.equal(pubRef.includes("evil.invalid"), false);

  const linkedAiId = randomUUID();
  const resTrace = parsePlatformSupportTrace({
    readOnly: true,
    liveProvidersVerified: false,
    generatedAt: now,
    staleJobCutoffSeconds: 90,
    target: {
      kind: "reservations",
      organizationId: orgId,
      organizationName: "Secret Ledger Workspace",
      jobId,
    },
    correlation: {
      mode: "explicit_id_and_tenant_only",
      liveProbesPerformed: false,
      inferredLinksUsed: false,
      partialHistory: true,
      evidenceStatus: "partial",
      withheldFields: ["reason", "error"],
      gaps: [],
    },
    job: {
      kind: "reservations",
      id: jobId,
      organizationId: orgId,
      state: "REVIEW",
      credits: 10,
      consumed: 0,
      remainingHeldCredits: 10,
      referenceSource: "ai",
      resolvable: true,
      resolveBlockedReason: null,
      createdAt: now,
      resolvedAt: null,
    },
    related: {
      kind: "reservations",
      linkStatus: "verified",
      linkedJob: {
        kind: "ai",
        ownershipVerified: true,
        id: linkedAiId,
        organizationId: orgId,
        actorId,
        task: "strategy",
        status: "FAILED",
        attempts: 1,
        hasError: true,
        usageTotalCount: 1,
        estimatedCostUsd: null,
        hasUnknownProviderOutcome: true,
        createdAt: now,
        completedAt: now,
      },
      foreignOrMismatchedJobExcludedCount: 0,
      ambiguousJobLinksExcluded: false,
      currentAccountBalance: null,
      entriesTotalCount: 0,
      entriesTruncated: false,
      mismatchedEntriesExcludedCount: 0,
      hasReserveEntry: false,
      hasSettlementEntry: false,
      ledgerEntries: [],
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
  });
  const resRef = buildSupportReference(
    parseSupportTraceForTarget(
      { kind: "reservations", organizationId: orgId, jobId },
      resTrace,
    ),
  );
  assert.equal(
    resRef,
    `MOS-SUPPORT-REF v1 | kind=reservations | org=${orgId} | job=${jobId} | source=ai | credits=10 | consumed=0 | linked_kind=ai | linked_job=${linkedAiId} | status=REVIEW | evidence=partial | error_recorded=yes | trace_at=${now}`,
  );
  assert.equal(resRef.includes("Secret Ledger Workspace"), false);
  assert.equal(resRef.includes(actorId), false);
});
