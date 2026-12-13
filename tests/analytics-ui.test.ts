import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  ANALYTICS_DOMAIN_LABELS,
  ANALYTICS_DOMAINS,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  analyticsWindowsMatch,
  buildAnalyticsQueryString,
  buildAnalyticsReportPayload,
  buildCoreAnalyticsScopeKey,
  buildDrilldownAnalyticsScopeKey,
  buildPresetDateRange,
  canExportAnalyticsReport,
  canReadAiUsageAnalytics,
  canReadInternalAnalytics,
  formatBytes,
  formatDateRangeSummary,
  formatDurationSeconds,
  formatEnumLabel,
  formatLatencyMs,
  formatPercent,
  formatUsd,
  getDomainStatuses,
  supportsCampaignFilter,
  toExpectedAnalyticsWindow,
  toIsoWindowBoundary,
  validateAnalyticsDateRange,
  type AnalyticsAiUsageResponse,
  type AnalyticsCampaignsResponse,
  type AnalyticsDrilldownResponse,
  type AnalyticsOverview,
} from "../apps/web/app/analytics-helpers";
import { DOMAIN_STATUS_MAP } from "../packages/core/analytics";

function makeSampleSlices(range = { startDate: "", endDate: "" }): {
  overview: AnalyticsOverview;
  campaigns: AnalyticsCampaignsResponse;
  aiUsage: AnalyticsAiUsageResponse;
  drilldown: AnalyticsDrilldownResponse;
} {
  const window = toExpectedAnalyticsWindow(range);
  return {
    overview: {
      readOnly: true,
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      window,
      content: {
        total: 2,
        byStatus: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
        approvalRatePercent: 50,
        byPlatform: [{ platform: "LinkedIn", count: 2 }],
      },
      campaigns: { total: 1 },
      assets: { total: 1, active: 1, archived: 0, totalBytes: 1024 },
      production: {
        aiJobs: {
          total: 1,
          queued: 0,
          running: 0,
          succeeded: 1,
          failed: 0,
          canceled: 0,
          completionRatePercent: 100,
        },
        renderJobs: {
          total: 0,
          queued: 0,
          running: 0,
          succeeded: 0,
          failed: 0,
          canceled: 0,
          approved: 0,
          completionRatePercent: null,
          totalOutputBytes: 0,
          avgDurationSeconds: null,
        },
        mediaGenerations: {
          total: 0,
          queued: 0,
          submitting: 0,
          pending: 0,
          outputReady: 0,
          succeeded: 0,
          failed: 0,
          canceled: 0,
          unknown: 0,
        },
      },
      publishing: {
        activeConnections: 0,
        intents: { total: 0, prepared: 0, invalidated: 0, canceled: 0 },
        schedules: {
          total: 0,
          scheduled: 0,
          claimed: 0,
          canceled: 0,
          needsReview: 0,
          confirmed: 0,
          rejected: 0,
        },
        attempts: {
          total: 0,
          reserved: 0,
          submitting: 0,
          unknown: 0,
          confirmed: 0,
          rejected: 0,
          blocked: 0,
        },
      },
    },
    campaigns: {
      readOnly: true,
      externalAnalyticsAvailable: false,
      window,
      totalCount: 1,
      take: 10,
      nextCursor: null,
      items: [],
    },
    aiUsage: {
      readOnly: true,
      window,
      totals: {
        events: 1,
        succeeded: 1,
        failed: 0,
        fallbackCount: 0,
        unknownOutcomeCount: 0,
        inputTokens: 100,
        outputTokens: 50,
        estimatedCostUsd: 0.002,
        avgLatencyMs: 250,
        mediaGenerations: 0,
        mediaQuotedCredits: 0,
        mediaQuotedCostUsd: 0,
        mediaActualCostUsd: 0,
      },
      byProviderModel: [],
      byTask: [],
    },
    drilldown: {
      readOnly: true,
      domain: "content",
      window,
      totalCount: 2,
      take: 15,
      nextCursor: null,
      items: [],
    },
  };
}

describe("ANALYTICS-01B Performance UI Helpers", () => {
  test("role permissions mirror ANALYTICS-01A access boundaries", () => {
    for (const role of ["OWNER", "ADMIN", "EDITOR", "CREATOR", "ANALYST"]) {
      assert.equal(canReadInternalAnalytics(role), true);
    }
    assert.equal(canReadInternalAnalytics("CLIENT"), false);
    assert.equal(canReadInternalAnalytics("UNKNOWN"), false);

    for (const role of ["OWNER", "ADMIN", "ANALYST"]) {
      assert.equal(canReadAiUsageAnalytics(role), true);
    }
    for (const role of ["EDITOR", "CREATOR", "CLIENT", "UNKNOWN"]) {
      assert.equal(canReadAiUsageAnalytics(role), false);
    }
  });

  test("domain filters expose exact backend status lists and campaign filter rules", () => {
    assert.deepEqual(
      [...ANALYTICS_DOMAINS],
      ["content", "renders", "ai", "media", "publications"],
    );
    for (const domain of ANALYTICS_DOMAINS) {
      assert.ok(ANALYTICS_DOMAIN_LABELS[domain]);
      assert.deepEqual(getDomainStatuses(domain), DOMAIN_STATUS_MAP[domain]);
    }
    assert.equal(supportsCampaignFilter("content"), true);
    assert.equal(supportsCampaignFilter("publications"), true);
    assert.equal(supportsCampaignFilter("renders"), false);
    assert.equal(supportsCampaignFilter("ai"), false);
    assert.equal(supportsCampaignFilter("media"), false);
  });

  test("date validation rejects malformed, impossible, and inverted calendar windows", () => {
    assert.equal(validateAnalyticsDateRange("", ""), null);
    assert.equal(validateAnalyticsDateRange("2026-12-01", "2026-12-10"), null);
    assert.equal(validateAnalyticsDateRange("2026-12-05", "2026-12-05"), null);
    assert.equal(
      validateAnalyticsDateRange("2026-12-10", "2026-12-01"),
      "Start date must be on or before end date.",
    );
    assert.equal(
      validateAnalyticsDateRange("2026-02-30", "2026-12-01"),
      "Start date must be a valid calendar date.",
    );
    assert.equal(
      validateAnalyticsDateRange("2026-12-01", "not-a-date"),
      "End date must be a valid calendar date.",
    );
    assert.equal(toIsoWindowBoundary("2026-02-30", "start"), undefined);

    const startIso = toIsoWindowBoundary("2026-12-01", "start");
    const endIso = toIsoWindowBoundary("2026-12-01", "end");
    assert.ok(startIso && endIso);
    assert.ok(new Date(startIso) < new Date(endIso));
  });

  test("preset date ranges and query string builder encode safe parameters cleanly", () => {
    const fixedNow = new Date(2026, 11, 13, 15, 30, 0);
    assert.deepEqual(buildPresetDateRange(7, fixedNow), {
      startDate: "2026-12-07",
      endDate: "2026-12-13",
    });
    assert.deepEqual(buildPresetDateRange(30, fixedNow), {
      startDate: "2026-11-14",
      endDate: "2026-12-13",
    });

    const contentQuery = buildAnalyticsQueryString({
      domain: "content",
      status: "APPROVED",
      campaignId: "11111111-1111-1111-1111-111111111111",
      startDate: "2026-12-01",
      endDate: "2026-12-10",
      take: 15,
    });
    const parsedContent = new URLSearchParams(contentQuery.slice(1));
    assert.equal(parsedContent.get("domain"), "content");
    assert.equal(parsedContent.get("status"), "APPROVED");
    assert.equal(
      parsedContent.get("campaignId"),
      "11111111-1111-1111-1111-111111111111",
    );
    assert.equal(parsedContent.get("take"), "15");
    assert.ok(parsedContent.get("startDate")?.endsWith("Z"));
    assert.ok(parsedContent.get("endDate")?.endsWith("Z"));

    const renderQuery = buildAnalyticsQueryString({
      domain: "renders",
      campaignId: "11111111-1111-1111-1111-111111111111",
      take: 10,
    });
    const parsedRender = new URLSearchParams(renderQuery.slice(1));
    assert.equal(parsedRender.get("domain"), "renders");
    assert.equal(parsedRender.get("campaignId"), null);
  });

  test("display formatters handle nulls and summary text", () => {
    assert.equal(formatPercent(null), "—");
    assert.equal(formatPercent(66.7), "66.7%");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
    assert.equal(formatUsd(null), "—");
    assert.equal(formatUsd(0), "$0.00");
    assert.equal(formatUsd(0.024), "$0.02400");
    assert.equal(formatDurationSeconds(null), "—");
    assert.equal(formatDurationSeconds(12.5), "12.5s");
    assert.equal(formatLatencyMs(null), "—");
    assert.equal(formatLatencyMs(340), "340 ms");
    assert.equal(formatEnumLabel("OUTPUT_READY"), "Output ready");
    assert.equal(
      formatDateRangeSummary("", ""),
      "All recorded workspace activity",
    );
    assert.equal(
      formatDateRangeSummary("2026-12-01", "2026-12-10"),
      "2026-12-01 to 2026-12-10",
    );
  });

  test("scope keys and export guards prevent stale, mixed-window, loading, error, and unauthorized exports", () => {
    const range = { startDate: "2026-12-01", endDate: "2026-12-10" };
    const slices = makeSampleSlices(range);

    assert.notEqual(
      buildCoreAnalyticsScopeKey("/workspaces/a", "OWNER", range),
      buildCoreAnalyticsScopeKey("/workspaces/a", "CREATOR", range),
    );
    assert.notEqual(
      buildDrilldownAnalyticsScopeKey({
        base: "/workspaces/a",
        role: "OWNER",
        appliedRange: range,
        domain: "content",
        status: "DRAFT",
        campaignId: "c1",
      }),
      buildDrilldownAnalyticsScopeKey({
        base: "/workspaces/a",
        role: "OWNER",
        appliedRange: range,
        domain: "content",
        status: "APPROVED",
        campaignId: "c1",
      }),
    );

    const baseCheck = {
      role: "OWNER",
      appliedRange: range,
      drilldownDomain: "content" as const,
      loadingCore: false,
      loadingDrilldown: false,
      loadingMoreCampaigns: false,
      loadingMoreDrilldown: false,
      coreError: "",
      drilldownError: "",
      campaignMoreError: "",
      drilldownMoreError: "",
      dateError: "",
      ...slices,
    };
    assert.equal(canExportAnalyticsReport(baseCheck), true);

    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, role: "CLIENT" }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, accessRevoked: true }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, loadingCore: true }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, loadingMoreCampaigns: true }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, loadingMoreDrilldown: true }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...baseCheck, coreError: "Request failed" }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({
        ...baseCheck,
        drilldownMoreError: "Page 2 failed",
      }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({
        ...baseCheck,
        drilldown: { ...slices.drilldown, domain: "renders" },
      }),
      false,
    );

    const allTimeWindow = toExpectedAnalyticsWindow({
      startDate: "",
      endDate: "",
    });
    assert.equal(
      analyticsWindowsMatch(
        slices.overview.window,
        toExpectedAnalyticsWindow(range),
      ),
      true,
    );
    assert.equal(
      canExportAnalyticsReport({
        ...baseCheck,
        drilldown: { ...slices.drilldown, window: allTimeWindow },
      }),
      false,
    );

    // CLIENT and mismatched/incomplete report builds throw strictly
    assert.throws(() =>
      buildAnalyticsReportPayload({
        role: "CLIENT",
        appliedRange: range,
        ...slices,
      }),
    );
    assert.throws(() =>
      buildAnalyticsReportPayload({
        role: "OWNER",
        appliedRange: range,
        overview: null,
        campaigns: slices.campaigns,
        aiUsage: slices.aiUsage,
        drilldown: slices.drilldown,
      }),
    );
    assert.throws(() =>
      buildAnalyticsReportPayload({
        role: "OWNER",
        appliedRange: range,
        overview: slices.overview,
        campaigns: slices.campaigns,
        aiUsage: slices.aiUsage,
        drilldown: { ...slices.drilldown, window: allTimeWindow },
      }),
    );

    // CREATOR succeeds without AI usage, and strips any stale aiUsage object
    const creatorPayload = buildAnalyticsReportPayload({
      role: "CREATOR",
      appliedRange: range,
      drilldownDomain: "content",
      overview: slices.overview,
      campaigns: slices.campaigns,
      aiUsage: slices.aiUsage,
      drilldown: slices.drilldown,
    });
    assert.equal(creatorPayload.readOnly, true);
    assert.equal(creatorPayload.externalAnalyticsAvailable, false);
    assert.equal(creatorPayload.aiUsage, null);
    assert.equal(creatorPayload.limits.campaignsPageTake, 10);
    assert.equal(creatorPayload.limits.drilldownPageTake, 15);
  });
});
