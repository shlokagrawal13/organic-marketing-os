import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  AUDIT_PAGE_TAKE,
  buildAuditExportExpectation,
  buildAuditExportQuery,
  buildAuditQuery,
  buildAuditScopeKey,
  buildGovernanceScopeKey,
  canExportAuditLogs,
  formatAuditDetailSummary,
  formatBytesHuman,
  mergeAuditPages,
  parseNdjsonDownloadFilename,
  toAuditIsoBoundary,
  validateGovernanceDateRange,
  validateLegalHoldEnableInput,
  validateLegalHoldReleaseInput,
  type AuditLogPageResponse,
} from "../apps/web/app/operations-governance-helpers";

describe("operations governance UI helpers", () => {
  test("validateGovernanceDateRange validates formatting, calendar dates, and ordering", () => {
    assert.equal(validateGovernanceDateRange("", ""), null);
    assert.equal(validateGovernanceDateRange("2026-02-01", ""), null);
    assert.equal(validateGovernanceDateRange("", "2026-02-28"), null);
    assert.equal(validateGovernanceDateRange("2026-02-01", "2026-02-01"), null);
    assert.equal(validateGovernanceDateRange("2026-02-01", "2026-02-28"), null);

    assert.match(
      validateGovernanceDateRange("2026-02-30", "2026-03-01") ?? "",
      /YYYY-MM-DD/,
    );
    assert.match(
      validateGovernanceDateRange("2026-02-01", "bad-date") ?? "",
      /YYYY-MM-DD/,
    );
    assert.match(
      validateGovernanceDateRange("2026-03-10", "2026-03-01") ?? "",
      /on or before/,
    );
  });

  test("toAuditIsoBoundary produces UTC day start/end ISO strings only for valid dates", () => {
    assert.equal(
      toAuditIsoBoundary("2026-04-15", "start"),
      "2026-04-15T00:00:00.000Z",
    );
    assert.equal(
      toAuditIsoBoundary(" 2026-04-15 ", "end"),
      "2026-04-15T23:59:59.999Z",
    );
    assert.equal(toAuditIsoBoundary("", "start"), undefined);
    assert.equal(toAuditIsoBoundary("2026-02-29", "end"), undefined);
  });

  test("scope keys isolate workspace bases and trimmed audit filter selections", () => {
    assert.notEqual(
      buildGovernanceScopeKey("/workspaces/org-a"),
      buildGovernanceScopeKey("/workspaces/org-b"),
    );

    const k1 = buildAuditScopeKey({
      base: "/workspaces/org-a",
      action: " team.invited ",
      startDate: "2026-01-01",
      endDate: "2026-01-31",
    });
    const k2 = buildAuditScopeKey({
      base: "/workspaces/org-a",
      action: "team.invited",
      startDate: "2026-01-01",
      endDate: "2026-01-31",
    });
    const k3 = buildAuditScopeKey({
      base: "/workspaces/org-a",
      action: "team.removed",
      startDate: "2026-01-01",
      endDate: "2026-01-31",
    });
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
  });

  test("buildAuditQuery and buildAuditExportQuery encode valid filters cleanly", () => {
    assert.equal(buildAuditQuery({}), `?take=${AUDIT_PAGE_TAKE}`);

    const pageQuery = buildAuditQuery({
      action: " data.legal_hold ",
      startDate: "2026-05-01",
      endDate: "2026-05-02",
      cursor: "audit-uuid-5",
      take: 10,
    });
    const parsedPage = new URLSearchParams(pageQuery);
    assert.equal(parsedPage.get("action"), "data.legal_hold");
    assert.equal(parsedPage.get("startDate"), "2026-05-01T00:00:00.000Z");
    assert.equal(parsedPage.get("endDate"), "2026-05-02T23:59:59.999Z");
    assert.equal(parsedPage.get("cursor"), "audit-uuid-5");
    assert.equal(parsedPage.get("take"), "10");

    const exportQuery = buildAuditExportQuery({
      action: "  ",
      startDate: "2026-05-01",
      endDate: "",
    });
    const parsedExport = new URLSearchParams(exportQuery);
    assert.equal(parsedExport.get("action"), null);
    assert.equal(parsedExport.get("startDate"), "2026-05-01T00:00:00.000Z");
    assert.equal(parsedExport.get("endDate"), null);
    assert.equal(parsedExport.get("take"), null);

    assert.deepEqual(
      buildAuditExportExpectation({
        base: "/workspaces/org-123",
        action: " team.invited ",
        startDate: "2026-05-01",
        endDate: "2026-05-02",
      }),
      {
        organizationId: "org-123",
        filters: {
          action: "team.invited",
          startDate: "2026-05-01T00:00:00.000Z",
          endDate: "2026-05-02T23:59:59.999Z",
        },
      },
    );
  });

  test("mergeAuditPages deduplicates overlapping audit items and advances cursor", () => {
    const first: AuditLogPageResponse = {
      organizationId: "org-1",
      totalCount: 3,
      nextCursor: "a-2",
      items: [
        {
          id: "a-1",
          organizationId: "org-1",
          actorId: "u-1",
          action: "team.invited",
          entityId: "inv-1",
          detail: { role: "EDITOR" },
          createdAt: "2026-06-01T10:00:00.000Z",
        },
        {
          id: "a-2",
          organizationId: "org-1",
          actorId: "u-1",
          action: "team.removed",
          entityId: "u-2",
          detail: null,
          createdAt: "2026-06-01T09:00:00.000Z",
        },
      ],
    };

    const second: AuditLogPageResponse = {
      organizationId: "org-1",
      totalCount: 3,
      nextCursor: null,
      items: [
        first.items[1],
        {
          id: "a-3",
          organizationId: "org-1",
          actorId: "u-1",
          action: "workspace.updated",
          entityId: "org-1",
          detail: { revision: 4 },
          createdAt: "2026-06-01T08:00:00.000Z",
        },
      ],
    };

    const merged = mergeAuditPages(first, second);
    assert.deepEqual(
      merged.items.map((item) => item.id),
      ["a-1", "a-2", "a-3"],
    );
    assert.equal(merged.nextCursor, null);
    assert.equal(merged.totalCount, 3);
  });

  test("legal hold input validators enforce length constraints", () => {
    assert.match(
      validateLegalHoldEnableInput({ reason: "  ab ", caseReference: "" }) ??
        "",
      /between 3 and 500/,
    );
    assert.match(
      validateLegalHoldEnableInput({
        reason: "Preservation required",
        caseReference: "x".repeat(101),
      }) ?? "",
      /100 characters/,
    );
    assert.equal(
      validateLegalHoldEnableInput({
        reason: "SEC subpoena",
        caseReference: "CASE-42",
      }),
      null,
    );

    assert.match(
      validateLegalHoldReleaseInput("ok") ?? "",
      /between 3 and 500/,
    );
    assert.equal(validateLegalHoldReleaseInput("Matter closed cleanly"), null);
  });

  test("canExportAuditLogs blocks export on errors, invalid dates, active fetches, or empty state", () => {
    const valid = {
      loadingAudit: false,
      loadingMoreAudit: false,
      exportingAudit: false,
      auditError: "",
      dateError: "",
      hasActiveData: true,
    };
    assert.equal(canExportAuditLogs(valid), true);
    assert.equal(canExportAuditLogs({ ...valid, loadingAudit: true }), false);
    assert.equal(
      canExportAuditLogs({ ...valid, loadingMoreAudit: true }),
      false,
    );
    assert.equal(canExportAuditLogs({ ...valid, exportingAudit: true }), false);
    assert.equal(
      canExportAuditLogs({ ...valid, auditError: "Server error" }),
      false,
    );
    assert.equal(
      canExportAuditLogs({ ...valid, dateError: "Invalid dates" }),
      false,
    );
    assert.equal(canExportAuditLogs({ ...valid, hasActiveData: false }), false);
  });

  test("formatting and download filename helpers handle edge inputs safely", () => {
    assert.equal(formatBytesHuman(0), "0 B");
    assert.equal(formatBytesHuman(512), "512 B");
    assert.equal(formatBytesHuman(1536), "1.5 KiB");
    assert.equal(formatBytesHuman(2 * 1024 * 1024), "2.0 MiB");

    assert.equal(formatAuditDetailSummary(null), "—");
    assert.equal(formatAuditDetailSummary({}), "—");
    assert.equal(
      formatAuditDetailSummary({ reason: "Discovery", count: 4 }),
      "reason: Discovery · count: 4",
    );

    assert.equal(
      parseNdjsonDownloadFilename(
        'attachment; filename="audit-1234abcd.ndjson"',
      ),
      "audit-1234abcd.ndjson",
    );
    assert.equal(
      parseNdjsonDownloadFilename('attachment; filename="../escape.ndjson"'),
      "workspace-audit.ndjson",
    );
    assert.equal(parseNdjsonDownloadFilename(null), "workspace-audit.ndjson");
  });
});
