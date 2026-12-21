import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  formatWebhooksError,
  getWebhooksAccessLossMessage,
  isCsvContentType,
  isValidWebhooksExportJson,
  isValidWebhooksOverviewReport,
  isValidWebhooksVerifyResponse,
  isWebhooksAccessLossStatus,
} from "../apps/web/app/webhooks-panel-helpers";

describe("webhooks-panel-helpers", () => {
  test("discriminates 401/403/404 access loss statuses and messages", () => {
    assert.equal(isWebhooksAccessLossStatus(401), true);
    assert.equal(isWebhooksAccessLossStatus(403), true);
    assert.equal(isWebhooksAccessLossStatus(404), true);
    assert.equal(isWebhooksAccessLossStatus(500), false);
    assert.equal(isWebhooksAccessLossStatus(503), false);

    assert.equal(
      getWebhooksAccessLossMessage(401),
      "Session expired. Please sign in again.",
    );
    assert.match(
      getWebhooksAccessLossMessage(403),
      /restricted to workspace owners and admins/i,
    );
    assert.equal(
      getWebhooksAccessLossMessage(404),
      "This workspace is no longer available.",
    );
  });

  test("sanitizes unknown errors and synthetic secret markers", () => {
    const marker = "WH_PRIVATE_ERR_MARKER_7c4e";
    assert.equal(
      formatWebhooksError(
        new Error(`${marker} Bearer abc https://x.test?sig=123`),
        "Could not load webhook architecture overview.",
      ),
      "Could not load webhook architecture overview.",
    );
    assert.equal(
      formatWebhooksError(
        new Error("Webhook audit CSV export failed."),
        "Fallback.",
      ),
      "Webhook audit CSV export failed.",
    );
  });

  test("validates CSV content type and overview/verify/export payload shapes", () => {
    assert.equal(isCsvContentType("text/csv; charset=utf-8"), true);
    assert.equal(isCsvContentType("text/html"), false);
    assert.equal(isCsvContentType("text/csv-invalid"), false);
    assert.equal(isCsvContentType("text/html; note=text/csv"), false);
    assert.equal(isCsvContentType(null), false);

    assert.equal(isValidWebhooksOverviewReport(null), false);
    assert.equal(
      isValidWebhooksOverviewReport({
        summary: {},
        pagination: { totalCount: 0, hasMore: false },
        domainMatrix: [],
        events: [],
      }),
      true,
    );
    assert.equal(isValidWebhooksVerifyResponse({ domain: "PAYMENT" }), false);
    assert.equal(
      isValidWebhooksVerifyResponse({
        domain: "PAYMENT",
        payloadHash: "abc",
        timestampAgeSeconds: 10,
        withinReplayWindow: true,
        signatureStatus: "VALID",
        idempotencyOutcome: "NEW_EVENT",
      }),
      true,
    );
    assert.equal(isValidWebhooksExportJson({ summary: {} }), false);
    assert.equal(isValidWebhooksExportJson({ summary: {}, events: [] }), true);
  });
});
