import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  formatLocalizationError,
  getLocalizationAccessLossMessage,
  isCsvContentType,
  isLocalizationAccessLossStatus,
  isValidLocalizationAuditReport,
  isValidLocalizationCheckResponse,
  isValidLocalizationExportJson,
} from "../apps/web/app/localization-panel-helpers";

describe("localization-panel-helpers", () => {
  test("discriminates 401/403/404 access loss statuses and messages", () => {
    assert.equal(isLocalizationAccessLossStatus(401), true);
    assert.equal(isLocalizationAccessLossStatus(403), true);
    assert.equal(isLocalizationAccessLossStatus(404), true);
    assert.equal(isLocalizationAccessLossStatus(500), false);
    assert.equal(isLocalizationAccessLossStatus(503), false);
    assert.equal(isLocalizationAccessLossStatus(undefined), false);

    assert.equal(
      getLocalizationAccessLossMessage(401),
      "Session expired. Please sign in again.",
    );
    assert.match(
      getLocalizationAccessLossMessage(403),
      /restricted to workspace staff roles/i,
    );
    assert.equal(
      getLocalizationAccessLossMessage(404),
      "This workspace is no longer available.",
    );
  });

  test("collapses unknown upstream errors and secret markers to safe fallbacks", () => {
    const marker = "LOC_PRIVATE_ERR_MARKER_9f2a";
    assert.equal(
      formatLocalizationError(
        new Error(`${marker} Bearer secret-tok https://x.test?token=abc`),
        "Could not load localization audit.",
      ),
      "Could not load localization audit.",
    );
    assert.equal(
      formatLocalizationError(
        new Error(
          "The service is temporarily unavailable. Please try again shortly.",
        ),
        "Could not load localization audit.",
      ),
      "The service is temporarily unavailable. Please try again shortly.",
    );
    assert.equal(
      formatLocalizationError(
        "Localization CSV export failed.",
        "Fallback message.",
      ),
      "Localization CSV export failed.",
    );
  });

  test("validates CSV content-type and fails closed on non-CSV proxy responses", () => {
    assert.equal(isCsvContentType("text/csv; charset=utf-8"), true);
    assert.equal(isCsvContentType("TEXT/CSV"), true);
    assert.equal(isCsvContentType("text/csvx"), false);
    assert.equal(isCsvContentType("text/html; note=text/csv"), false);
    assert.equal(isCsvContentType("text/html; charset=utf-8"), false);
    assert.equal(isCsvContentType("application/json"), false);
    assert.equal(isCsvContentType(null), false);
  });

  test("validates audit, check, and JSON export payload shapes", () => {
    assert.equal(isValidLocalizationAuditReport(null), false);
    assert.equal(isValidLocalizationAuditReport({}), false);
    assert.equal(
      isValidLocalizationAuditReport({
        targetLocale: "IN_EN_HINGLISH",
        summary: {},
        profileGuide: {},
        brandContext: {},
        pagination: { totalCount: 0, hasMore: false },
        items: [],
      }),
      true,
    );
    assert.equal(
      isValidLocalizationAuditReport({
        targetLocale: "IN_EN_HINGLISH",
        summary: {},
        profileGuide: {},
        brandContext: {},
        pagination: { totalCount: "0", hasMore: false },
        items: [],
      }),
      false,
    );

    assert.equal(isValidLocalizationCheckResponse({ evaluation: {} }), false);
    assert.equal(
      isValidLocalizationCheckResponse({
        evaluation: {
          readinessScore: 80,
          readinessTier: "GOOD",
          issues: [null],
        },
      }),
      false,
    );
    assert.equal(
      isValidLocalizationCheckResponse({
        evaluation: {
          readinessScore: 80,
          readinessTier: "GOOD",
          issues: [],
        },
      }),
      true,
    );

    assert.equal(isValidLocalizationExportJson([]), false);
    assert.equal(isValidLocalizationExportJson({ summary: {} }), false);
    assert.equal(
      isValidLocalizationExportJson({ summary: {}, items: [] }),
      true,
    );
  });
});
