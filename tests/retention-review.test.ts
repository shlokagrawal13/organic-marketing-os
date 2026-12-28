import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  MAX_RETENTION_REVIEW_INTERVAL_DAYS,
  RETENTION_AUDIT_ACTIONS,
  RETENTION_BATCH_LIMIT,
  RETENTION_HISTORY_DEFAULT_TAKE,
  RETENTION_HISTORY_MAX_TAKE,
  computeRetentionReviewSchedule,
  findForbiddenRetentionFields,
  isValidNdjsonContentType,
  parseRetentionHistoryQuery,
  parseRetentionIntervalDays,
  projectRetentionAuditEvent,
} from "../packages/core/retention-review";
import {
  queryArchivedAssetTotals,
  RetentionHistoryCursorCodec,
  hashRetentionHistoryFilters,
} from "../apps/api/src/retention-review";
import {
  buildRetentionHistoryQuery,
  buildRetentionStatusQuery,
  validateRetentionHistoryResponse,
  validateRetentionIntervalInput,
  validateRetentionStatusResponse,
  verifyRetentionReportResponse,
} from "../apps/web/app/retention-review-helpers";

describe("retention review core contract", () => {
  test("validates optional review interval strictly without defaulting to a legal retention period", () => {
    assert.equal(parseRetentionIntervalDays(undefined), undefined);
    assert.equal(parseRetentionIntervalDays(""), undefined);
    assert.equal(parseRetentionIntervalDays("30"), 30);
    assert.equal(
      parseRetentionIntervalDays(String(MAX_RETENTION_REVIEW_INTERVAL_DAYS)),
      MAX_RETENTION_REVIEW_INTERVAL_DAYS,
    );
    assert.throws(() => parseRetentionIntervalDays("0"));
    assert.throws(() => parseRetentionIntervalDays("-5"));
    assert.throws(() => parseRetentionIntervalDays("1.5"));
    assert.throws(() =>
      parseRetentionIntervalDays(
        String(MAX_RETENTION_REVIEW_INTERVAL_DAYS + 1),
      ),
    );
    assert.throws(() => parseRetentionIntervalDays("thirty"));

    const unconfigured = computeRetentionReviewSchedule({
      observedAt: new Date("2026-12-28T00:00:00.000Z"),
      lastCleanupAt: new Date("2026-12-01T00:00:00.000Z"),
      reviewIntervalDays: undefined,
    });
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.dueStatus, "not_configured");
    assert.equal(unconfigured.nextReviewDueAt, null);
    assert.equal(unconfigured.automatedSchedulingActive, false);

    const unknownHistory = computeRetentionReviewSchedule({
      observedAt: new Date("2026-12-28T00:00:00.000Z"),
      lastCleanupAt: null,
      reviewIntervalDays: 14,
    });
    assert.equal(unknownHistory.configured, true);
    assert.equal(unknownHistory.dueStatus, "due_unknown_history");
    assert.equal(unknownHistory.basis, "operator_supplied_interval_only");

    const overdue = computeRetentionReviewSchedule({
      observedAt: new Date("2026-12-28T00:00:00.000Z"),
      lastCleanupAt: new Date("2026-12-01T00:00:00.000Z"),
      reviewIntervalDays: 14,
    });
    assert.equal(overdue.dueStatus, "overdue");
    assert.equal(overdue.nextReviewDueAt, "2026-12-15T00:00:00.000Z");

    const notDue = computeRetentionReviewSchedule({
      observedAt: new Date("2026-12-10T00:00:00.000Z"),
      lastCleanupAt: new Date("2026-12-01T00:00:00.000Z"),
      reviewIntervalDays: 14,
    });
    assert.equal(notDue.dueStatus, "not_due");
  });

  test("validates history query parameters strictly", () => {
    const def = parseRetentionHistoryQuery({});
    assert.equal(def.take, RETENTION_HISTORY_DEFAULT_TAKE);
    assert.equal(def.action, undefined);

    const filtered = parseRetentionHistoryQuery({
      action: "data.assets.reconciled",
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-28T23:59:59.999Z",
      take: String(RETENTION_HISTORY_MAX_TAKE),
    });
    assert.equal(filtered.action, "data.assets.reconciled");
    assert.equal(filtered.take, RETENTION_HISTORY_MAX_TAKE);

    assert.throws(() => parseRetentionHistoryQuery({ action: "team.invited" }));
    assert.throws(() => parseRetentionHistoryQuery({ take: "0" }));
    assert.throws(() =>
      parseRetentionHistoryQuery({
        take: String(RETENTION_HISTORY_MAX_TAKE + 1),
      }),
    );
    assert.throws(() =>
      parseRetentionHistoryQuery({
        startDate: "2026-12-28T00:00:00.000Z",
        endDate: "2026-12-01T00:00:00.000Z",
      }),
    );
    assert.throws(() => parseRetentionHistoryQuery({ startDate: "bad" }));
    assert.throws(() =>
      parseRetentionHistoryQuery({ action: ["retention.pruned"] }),
    );
    assert.equal(RETENTION_AUDIT_ACTIONS.length, 4);
    assert.equal(RETENTION_BATCH_LIMIT, 100);
  });

  test("projects retention audit events with strict allowlist and handles legacy/malformed/deleted actors", () => {
    const pruned = projectRetentionAuditEvent(
      {
        id: "11111111-1111-4111-8111-111111111111",
        organizationId: "22222222-2222-4222-8222-222222222222",
        action: "retention.pruned",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        detail: {
          expiredInvitations: 2,
          invalidatedIntents: 1,
          canceledSchedules: 0,
          staleRenders: 3,
          total: 6,
          prunedBy: "secret-user-id",
          extra: "secret",
        },
      },
      "present",
    );
    assert.ok(pruned);
    assert.equal(pruned.variant, "retention_pruned");
    assert.equal(pruned.dataQuality, "complete");
    assert.equal(pruned.actorStatus, "present");
    assert.deepEqual(pruned.counts, {
      expiredInvitations: 2,
      invalidatedIntents: 1,
      canceledSchedules: 0,
      staleRenders: 3,
      total: 6,
    });
    assert.deepEqual(findForbiddenRetentionFields(pruned), []);

    const malformed = projectRetentionAuditEvent(
      {
        id: "11111111-1111-4111-8111-111111111112",
        organizationId: "22222222-2222-4222-8222-222222222222",
        action: "retention.pruned",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        detail: { expiredInvitations: -1, total: "5" },
      },
      "deleted",
    );
    assert.ok(malformed);
    assert.equal(malformed.dataQuality, "malformed");
    assert.equal(malformed.actorStatus, "deleted");
    assert.equal(malformed.counts?.expiredInvitations, null);
    assert.equal(malformed.counts?.total, null);

    const legacyRec = projectRetentionAuditEvent(
      {
        id: "11111111-1111-4111-8111-111111111113",
        organizationId: "22222222-2222-4222-8222-222222222222",
        action: "data.assets.reconciled",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        detail: { prunedCount: 3, estimatedBytes: 1024, reconciledBy: "u-1" },
      },
      "unknown",
    );
    assert.ok(legacyRec);
    assert.equal(legacyRec.reconciliationScope, "legacy_unscoped");
    assert.equal(legacyRec.removesStoredObjects, false);
    assert.equal(legacyRec.dataQuality, "complete");
    assert.deepEqual(findForbiddenRetentionFields(legacyRec), []);

    const scopedRec = projectRetentionAuditEvent(
      {
        id: "11111111-1111-4111-8111-111111111114",
        organizationId: "22222222-2222-4222-8222-222222222222",
        action: "data.assets.reconciled",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        detail: {
          scope: "archived-unreferenced",
          prunedCount: 1,
          estimatedBytes: 2048,
          previewHash: "f".repeat(64),
        },
      },
      "present",
    );
    assert.ok(scopedRec);
    assert.equal(scopedRec.reconciliationScope, "archived_unreferenced");
    assert.ok(!JSON.stringify(scopedRec).includes("f".repeat(64)));

    const holdEnabled = projectRetentionAuditEvent(
      {
        id: "11111111-1111-4111-8111-111111111115",
        organizationId: "22222222-2222-4222-8222-222222222222",
        action: "data.legal_hold.enabled",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        detail: {
          reason: "SECRET-REASON",
          caseReference: "SECRET-CASE",
          enabledBy: "u-9",
        },
      },
      "present",
    );
    assert.ok(holdEnabled);
    assert.equal(holdEnabled.hasCaseReference, true);
    assert.ok(!JSON.stringify(holdEnabled).includes("SECRET-REASON"));
    assert.ok(!JSON.stringify(holdEnabled).includes("SECRET-CASE"));
    assert.deepEqual(findForbiddenRetentionFields(holdEnabled), []);

    assert.equal(
      projectRetentionAuditEvent(
        {
          id: "x",
          organizationId: "o",
          action: "team.invited",
          createdAt: new Date(),
          detail: {},
        },
        "present",
      ),
      null,
    );
  });

  test("HMAC cursor codec binds org, filters, timestamp, ID, and expiry", () => {
    const codec = new RetentionHistoryCursorCodec("test-secret-key-for-hmac");
    const orgId = randomUUID();
    const otherOrg = randomUUID();
    const rowId = randomUUID();
    const fh1 = hashRetentionHistoryFilters({});
    const fh2 = hashRetentionHistoryFilters({ action: "retention.pruned" });
    const now = Date.parse("2026-12-28T00:00:00.000Z");

    const token = codec.encode(
      {
        organizationId: orgId,
        filterHash: fh1,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
        id: rowId,
      },
      now,
    );
    const decoded = codec.decode(token, orgId, fh1, now + 1000);
    assert.equal(decoded.id, rowId);
    assert.equal(decoded.createdAt.toISOString(), "2026-12-20T10:00:00.000Z");

    assert.throws(() => codec.decode(token + "x", orgId, fh1, now));
    assert.throws(() => codec.decode(token, otherOrg, fh1, now));
    assert.throws(() => codec.decode(token, orgId, fh2, now));
    assert.throws(() => codec.decode(token, orgId, fh1, now + 31 * 60_000));
  });
});

describe("retention review web helpers", () => {
  const orgId = "11111111-1111-4111-8111-111111111111";

  function sampleStatus(overrides: Record<string, unknown> = {}) {
    return {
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
          totalCount: 5,
          batchEligibleCount: 5,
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
        configured: false,
        reviewIntervalDays: null,
        dueStatus: "not_configured",
        nextReviewDueAt: null,
        lastCleanupAt: null,
        basis: "none",
        automatedSchedulingActive: false,
      },
      disclosures: ["No automated retention schedule is active."],
      ...overrides,
    };
  }

  test("validates status, history, query builders, and interval input", () => {
    assert.equal(validateRetentionIntervalInput(""), null);
    assert.equal(validateRetentionIntervalInput("30"), null);
    assert.match(validateRetentionIntervalInput("0") ?? "", /1 and 3650/);
    assert.equal(buildRetentionStatusQuery("14"), "?reviewIntervalDays=14");
    assert.equal(
      buildRetentionHistoryQuery({
        action: "retention.pruned",
        startDate: "2026-12-01",
        endDate: "2026-12-10",
        cursor: "abc.def",
        take: 20,
      }),
      "?action=retention.pruned&startDate=2026-12-01T00%3A00%3A00.000Z&endDate=2026-12-10T23%3A59%3A59.999Z&cursor=abc.def&take=20",
    );

    assert.ok(validateRetentionStatusResponse(sampleStatus(), orgId));
    assert.throws(() =>
      validateRetentionStatusResponse(
        sampleStatus({
          organizationId: "22222222-2222-4222-8222-222222222222",
        }),
        orgId,
      ),
    );
    assert.throws(() =>
      validateRetentionStatusResponse(
        sampleStatus({ previewHash: "leak" }),
        orgId,
      ),
    );
    assert.throws(() =>
      validateRetentionStatusResponse(
        sampleStatus({ automatedSchedulingActive: true }),
        orgId,
      ),
    );
    assert.throws(() =>
      validateRetentionHistoryResponse(
        {
          organizationId: orgId,
          totalCount: 1,
          nextCursor: null,
          items: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              organizationId: "22222222-2222-4222-8222-222222222222",
              action: "retention.pruned",
              variant: "retention_pruned",
              createdAt: "2026-12-20T00:00:00.000Z",
              actorStatus: "present",
              dataQuality: "complete",
              counts: null,
              reconciliationScope: null,
              prunedCount: null,
              estimatedBytes: null,
              removesStoredObjects: null,
              hasCaseReference: null,
              hasPriorHoldReference: null,
            },
          ],
        },
        orgId,
      ),
    );
  });

  test("verifies NDJSON report stream and rejects tampered SHA-256, wrong workspace, wrong filters, and forbidden fields", async () => {
    const manifest =
      JSON.stringify({
        type: "manifest",
        format: "retention-review-ndjson",
        schemaVersion: 1,
        organizationId: orgId,
        observedAt: "2026-12-28T00:00:00.000Z",
        filters: { reviewIntervalDays: 30 },
        maxHistoryRows: 200,
        automatedSchedulingActive: false,
        includesRawAuditDetails: false,
        deletesStoredObjects: false,
        readOnly: true,
      }) + "\n";
    const status =
      JSON.stringify({ type: "status", data: sampleStatus() }) + "\n";
    const prefix = manifest + status;
    const sha256 = createHash("sha256").update(prefix).digest("hex");
    const complete =
      JSON.stringify({
        type: "complete",
        data: { count: 0, truncated: false, totalMatchingCount: 0, sha256 },
      }) + "\n";

    const ok = await verifyRetentionReportResponse(
      new Response(prefix + complete, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
      }),
      { organizationId: orgId, filters: { reviewIntervalDays: 30 } },
    );
    assert.equal(ok.meta.count, 0);
    assert.equal(ok.meta.sha256, sha256);

    await assert.rejects(
      () =>
        verifyRetentionReportResponse(
          new Response(
            prefix +
              JSON.stringify({
                type: "complete",
                data: {
                  count: 0,
                  truncated: false,
                  totalMatchingCount: 0,
                  sha256: "0".repeat(64),
                },
              }) +
              "\n",
            { status: 200 },
          ),
          { organizationId: orgId, filters: { reviewIntervalDays: 30 } },
        ),
      /SHA-256 mismatch/i,
    );

    await assert.rejects(
      () =>
        verifyRetentionReportResponse(
          new Response(prefix + complete, { status: 200 }),
          { organizationId: orgId, filters: { reviewIntervalDays: 7 } },
        ),
      /filter/i,
    );

    // Extra unapproved field with recomputed valid SHA-256 digest must be rejected by browser verifier (parity with CLI)
    const extraManifest =
      JSON.stringify({
        type: "manifest",
        format: "retention-review-ndjson",
        schemaVersion: 1,
        organizationId: orgId,
        observedAt: "2026-12-28T00:00:00.000Z",
        filters: { reviewIntervalDays: 30 },
        maxHistoryRows: 200,
        automatedSchedulingActive: false,
        includesRawAuditDetails: false,
        deletesStoredObjects: false,
        readOnly: true,
        unexpectedExtra: "sentinel",
      }) + "\n";
    const extraPrefix = extraManifest + status;
    const extraSha = createHash("sha256").update(extraPrefix).digest("hex");
    await assert.rejects(
      () =>
        verifyRetentionReportResponse(
          new Response(
            extraPrefix +
              JSON.stringify({
                type: "complete",
                data: {
                  count: 0,
                  truncated: false,
                  totalMatchingCount: 0,
                  sha256: extraSha,
                },
              }) +
              "\n",
            { status: 200 },
          ),
          { organizationId: orgId, filters: { reviewIntervalDays: 30 } },
        ),
      /unapproved/i,
    );

    // Strict Content-Type validation parity with CLI
    assert.equal(isValidNdjsonContentType("application/x-ndjson"), true);
    assert.equal(
      isValidNdjsonContentType('APPLICATION/X-NDJSON; Charset="utf-8"'),
      true,
    );
    assert.equal(isValidNdjsonContentType("application/x-ndjson-extra"), false);
    assert.equal(
      isValidNdjsonContentType("application/x-ndjson; charset=latin1"),
      false,
    );
    assert.equal(
      isValidNdjsonContentType("application/x-ndjson; foo=bar"),
      false,
    );
    assert.equal(
      isValidNdjsonContentType(
        "application/x-ndjson; charset=utf-8; charset=utf-8",
      ),
      false,
    );
    assert.equal(isValidNdjsonContentType("application/x-ndjson;"), false);
  });
});

test("archived byte totals reject overflow and use one aggregate without asset metadata", async () => {
  const values = {
    totalCandidates: 1,
    totalEstimatedBytes: 22n,
    batchCandidates: 1,
    batchEstimatedBytes: 22n,
  };
  const calls: string[] = [];
  const tx = {
    $queryRaw: async (statement: { text: string }) => {
      calls.push(statement.text);
      return [values];
    },
  } as unknown as Parameters<typeof queryArchivedAssetTotals>[0];
  const org = randomUUID();
  const actual = await queryArchivedAssetTotals(tx, org);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /a\.name|mimeType|FOR UPDATE/i);
  assert.deepEqual(actual, {
    ...values,
    totalEstimatedBytes: 22,
    batchEstimatedBytes: 22,
  });
  values.totalEstimatedBytes = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
  await assert.rejects(
    queryArchivedAssetTotals(tx, org),
    /Invalid archived asset totals/,
  );
  values.totalEstimatedBytes = 22n;
  values.batchEstimatedBytes = 23n;
  await assert.rejects(
    queryArchivedAssetTotals(tx, org),
    /Invalid archived asset totals/,
  );
});
