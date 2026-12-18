import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTimeSavedQueryParams,
  buildTimeSavedScopeKey,
  canReadTimeSaved,
  formatMinutesHuman,
  formatTimeSavedDelta,
  isReportFreshForScope,
  validateTimeSavedCustomRange,
  type TimeSavedReport,
} from "../apps/web/app/value-helpers";

describe("VALUE-01D Web Helpers & Race Safety", () => {
  test("human duration and delta formatting handle sub-minute, zero baseline, and multi-hour values cleanly", () => {
    assert.equal(formatMinutesHuman(0), "0m");
    assert.equal(formatMinutesHuman(null), "0m");
    assert.equal(formatMinutesHuman(0.5), "30s");
    assert.equal(formatMinutesHuman(60), "1h");
    assert.equal(formatMinutesHuman(392), "6h 32m");

    assert.equal(
      formatTimeSavedDelta({
        currentMinutes: 90,
        previousMinutes: 0,
        deltaMinutes: 90,
        deltaPercent: null,
        direction: "NO_BASELINE",
      }),
      "No prior-period baseline",
    );
    assert.equal(
      formatTimeSavedDelta({
        currentMinutes: 150,
        previousMinutes: 100,
        deltaMinutes: 50,
        deltaPercent: 50,
        direction: "UP",
      }),
      "+50m (+50%) vs prior period",
    );
    assert.equal(
      formatTimeSavedDelta({
        currentMinutes: 150,
        previousMinutes: 100,
        deltaMinutes: 50,
        deltaPercent: 50,
        direction: "UP",
        incompleteCoverage: true,
      }),
      "Partial source coverage · +50m (+50%) vs prior period",
    );
  });

  test("custom date validation and query builders reject inverted ranges and >366 day windows", () => {
    const badOrder = validateTimeSavedCustomRange("2026-12-10", "2026-12-01");
    assert.equal(badOrder.valid, false);

    const tooLong = validateTimeSavedCustomRange("2025-01-01", "2026-12-31");
    assert.equal(tooLong.valid, false);

    const ok = validateTimeSavedCustomRange("2026-12-01", "2026-12-10");
    assert.equal(ok.valid, true);

    const q = buildTimeSavedQueryParams({
      preset: "custom",
      customStartDay: "2026-12-01",
      customEndDay: "2026-12-10",
      q: "  Launch ",
      contentSkip: 0,
      contentTake: 10,
      campaignSkip: 0,
      campaignTake: 10,
    });
    assert.equal(q.ok, true);
    if (q.ok) {
      assert.ok(q.query.includes("q=Launch"));
      assert.ok(q.query.includes("startDate="));
    }
  });

  test("stale-response export guard and role check refuse outdated or restricted scopes", () => {
    assert.equal(canReadTimeSaved("OWNER"), true);
    assert.equal(canReadTimeSaved("ANALYST"), true);
    assert.equal(canReadTimeSaved("CREATOR"), true);
    assert.equal(canReadTimeSaved("CLIENT"), false);

    const scopeA = buildTimeSavedScopeKey({
      base: "/workspaces/org-a",
      role: "OWNER",
      queryString: "days=30",
    });
    const scopeB = buildTimeSavedScopeKey({
      base: "/workspaces/org-b",
      role: "OWNER",
      queryString: "days=30",
    });

    const dummyReport = {} as TimeSavedReport;
    assert.equal(
      isReportFreshForScope({
        report: dummyReport,
        reportScopeKey: scopeA,
        activeScopeKey: scopeA,
        loading: false,
        error: "",
        role: "OWNER",
      }),
      true,
    );
    assert.equal(
      isReportFreshForScope({
        report: dummyReport,
        reportScopeKey: scopeA,
        activeScopeKey: scopeB,
        loading: false,
        error: "",
        role: "OWNER",
      }),
      false,
    );
    assert.equal(
      isReportFreshForScope({
        report: dummyReport,
        reportScopeKey: scopeA,
        activeScopeKey: scopeA,
        loading: true,
        error: "",
        role: "OWNER",
      }),
      false,
    );
    assert.equal(
      isReportFreshForScope({
        report: dummyReport,
        reportScopeKey: scopeA,
        activeScopeKey: scopeA,
        loading: false,
        error: "",
        role: "CLIENT",
      }),
      false,
    );
  });
});
