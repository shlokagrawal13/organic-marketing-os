import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  GrowthClientError,
  toSafeGrowthError,
  type GrowthErrorSurface,
} from "../apps/web/app/growth-recovery-helpers";

const ALL_SURFACES: GrowthErrorSurface[] = [
  "list",
  "listMore",
  "detail",
  "save",
  "transition",
  "observations",
  "observationsMore",
  "observationSubmit",
  "comparison",
  "sources",
  "sourcesMore",
  "history",
  "historyMore",
  "recommendations",
  "recommendationsMore",
  "recommendationPropose",
  "recommendationReview",
  "evidence",
];

describe("growth-recovery-helpers", () => {
  test("never leaks raw server error messages across any Growth surface", () => {
    const sentinel = "RAW_SERVER_SECRET_SENTINEL_9f3c2a";
    for (const status of [400, 401, 403, 404, 409, 422, 429, 500, 502, 503]) {
      for (const surface of ALL_SURFACES) {
        const err = Object.assign(new Error(sentinel), { status });
        const result = toSafeGrowthError(err, surface);
        assert.ok(result.message.length > 0, `empty message for ${surface}`);
        assert.equal(
          result.message.includes(sentinel),
          false,
          `leaked sentinel on ${surface} (${status})`,
        );
      }
    }
  });

  test("marks write timeouts, network errors, and 5xx as uncertain without blind retry", () => {
    const writeSurfaces: GrowthErrorSurface[] = [
      "save",
      "transition",
      "observationSubmit",
      "recommendationPropose",
      "recommendationReview",
    ];
    for (const surface of writeSurfaces) {
      const serverErr = Object.assign(new Error("INTERNAL_STACK_TRACE"), {
        status: 503,
      });
      const r503 = toSafeGrowthError(serverErr, surface);
      assert.equal(r503.uncertainWrite, true);
      assert.equal(r503.retryable, false);
      assert.match(r503.message, /Do not resubmit blindly/);

      const netErr = new TypeError("Failed to fetch INTERNAL_HOST");
      const rNet = toSafeGrowthError(netErr, surface);
      assert.equal(rNet.uncertainWrite, true);
      assert.equal(rNet.retryable, false);
      assert.equal(rNet.message.includes("INTERNAL_HOST"), false);

      const timeoutErr = new DOMException("Timed out", "TimeoutError");
      const rTimeout = toSafeGrowthError(timeoutErr, surface);
      assert.equal(rTimeout.uncertainWrite, true);
      assert.equal(rTimeout.retryable, false);
    }
  });

  test("detects expired pagination cursors internally without echoing raw message", () => {
    const err = Object.assign(
      new Error("Cursor expired: secret_cursor_payload_123"),
      { status: 400 },
    );
    const res = toSafeGrowthError(err, "sourcesMore");
    assert.equal(res.expiredCursor, true);
    assert.equal(res.message.includes("secret_cursor_payload_123"), false);
    assert.match(res.message, /Reload from the first page/);
  });

  test("preserves GrowthClientError fixed messages", () => {
    const clientErr = new GrowthClientError(
      "Audit history response did not match this workspace.",
    );
    const res = toSafeGrowthError(clientErr, "history");
    assert.equal(res.message, clientErr.message);
    assert.equal(res.uncertainWrite, false);
    assert.equal(res.accessLost, false);
  });

  test("maps 409 conflicts and 401/403/404 access losses safely", () => {
    const conflict = Object.assign(new Error("db constraint secret_key"), {
      status: 409,
    });
    const saveRes = toSafeGrowthError(conflict, "save");
    assert.equal(saveRes.conflict, true);
    assert.equal(saveRes.message.includes("secret_key"), false);
    assert.match(saveRes.message, /changed elsewhere/);

    const denied = Object.assign(new Error("tenant_id=xyz"), { status: 403 });
    const listRes = toSafeGrowthError(denied, "list");
    assert.equal(listRes.accessLost, true);
    assert.equal(listRes.message.includes("xyz"), false);
  });
});
