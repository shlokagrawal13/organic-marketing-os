import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  ANALYTICS_DOMAIN_LABELS,
  ANALYTICS_DOMAINS,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  MAX_ANALYTICS_TREND_DAYS,
  analyticsWindowsMatch,
  buildAnalyticsCsvReport,
  buildAnalyticsQueryString,
  buildAnalyticsReportPayload,
  buildCoreAnalyticsScopeKey,
  buildDrilldownAnalyticsScopeKey,
  buildPresetDateRange,
  buildPublicationPlatformsCsvReport,
  buildPublicationPlatformsScopeKey,
  buildTrendsAnalyticsScopeKey,
  canExportAnalyticsReport,
  canExportPublicationPlatformsCsv,
  canReadAiUsageAnalytics,
  canReadInternalAnalytics,
  checkAnalyticsTrendsWindowSupport,
  filterAndSortPublicationPlatforms,
  formatAiCostLabel,
  formatBytes,
  formatComparisonPercent,
  formatDateRangeSummary,
  formatDurationSeconds,
  formatEnumLabel,
  formatEstimateCoverage,
  formatLatencyMs,
  formatPercent,
  formatSignedDelta,
  formatTrendPartialLabel,
  formatTrendWindowSourceLabel,
  formatUsd,
  getDomainStatuses,
  resolveEffectivePlatformSort,
  supportsCampaignFilter,
  toExpectedAnalyticsWindow,
  toIsoWindowBoundary,
  validateAnalyticsDateRange,
  type AnalyticsAiUsageResponse,
  type AnalyticsAiUsageTrendsResponse,
  type AnalyticsCampaignsResponse,
  type AnalyticsDrilldownResponse,
  type AnalyticsOverview,
  type AnalyticsPublicationPlatformsResponse,
  type AnalyticsTrendsResponse,
} from "../apps/web/app/analytics-helpers";
import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  DOMAIN_STATUS_MAP,
  PUBLICATION_COHORT_DEFINITION,
} from "../packages/core/analytics";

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

  test("ANALYTICS-01D trend helpers verify 93-day limits, zero baselines, labels, trend exports, and pagination disclosures", () => {
    const shortSupport = checkAnalyticsTrendsWindowSupport({
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });
    assert.equal(shortSupport.supported, true);
    assert.equal(shortSupport.reason, null);

    const tooWideSupport = checkAnalyticsTrendsWindowSupport({
      startDate: "2026-01-01",
      endDate: "2026-06-30",
    });
    assert.equal(tooWideSupport.supported, false);
    assert.match(tooWideSupport.reason ?? "", /93 UTC days/);

    assert.equal(formatSignedDelta(4), "+4");
    assert.equal(formatSignedDelta(0), "0");
    assert.equal(formatSignedDelta(-2), "-2");
    assert.equal(
      formatComparisonPercent({
        current: 5,
        previous: 0,
        delta: 5,
        percentChange: null,
        baselineStatus: "ZERO_BASELINE",
      }),
      "No prior baseline (prev 0)",
    );
    assert.equal(
      formatComparisonPercent({
        current: 15,
        previous: 10,
        delta: 5,
        percentChange: 50,
        baselineStatus: "NON_ZERO_BASELINE",
      }),
      "+50% vs prior (10)",
    );
    assert.equal(
      formatTrendPartialLabel(true, "IN_PROGRESS_UTC_DAY"),
      "In-progress UTC day",
    );
    assert.equal(formatTrendPartialLabel(false, null), "Complete UTC day");
    assert.equal(
      formatTrendWindowSourceLabel("DEFAULT_LAST_30_UTC_DAYS"),
      "Bounded default: last 30 UTC days",
    );

    const range = { startDate: "2026-12-01", endDate: "2026-12-10" };
    const slices = makeSampleSlices(range);
    const window = toExpectedAnalyticsWindow(range);
    const sampleTrends: AnalyticsTrendsResponse = {
      readOnly: true,
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      bucketGranularity: "UTC_DAY",
      window: {
        ...window,
        resolvedStartDate: window.startDate ?? "2026-12-01T00:00:00.000Z",
        resolvedEndDate: window.endDate ?? "2026-12-10T23:59:59.999Z",
        startDay: "2026-12-01",
        endDay: "2026-12-10",
        dayCount: 10,
        maxDays: MAX_ANALYTICS_TREND_DAYS,
        windowSource: "EXPLICIT",
        boundedDefault: false,
        isPartial: false,
      },
      filters: { campaignId: null, campaignName: null },
      totals: {
        contentCreated: 2,
        rendersSucceeded: 1,
        confirmedPublications: 1,
      },
      comparison: null,
      days: [
        {
          date: "2026-12-01",
          contentCreated: 2,
          rendersSucceeded: 1,
          confirmedPublications: 1,
          isPartial: false,
          partialReason: null,
        },
      ],
      dataQuality: {
        undatedSucceededRendersExcluded: 0,
        undatedConfirmedAttemptsExcluded: 0,
        scheduleOutcomeInferred: false,
      },
      definitions: ANALYTICS_TREND_METRIC_DEFINITIONS,
      provenance: {
        source: "PostgreSQL",
        aggregation: "UTC_DAY",
        limitations: "External unavailable",
      },
    };

    assert.notEqual(
      buildTrendsAnalyticsScopeKey({
        base: "/workspaces/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "",
      }),
      buildTrendsAnalyticsScopeKey({
        base: "/workspaces/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "camp-1",
      }),
    );

    const trendExportCheck = {
      role: "OWNER",
      appliedRange: range,
      drilldownDomain: "content" as const,
      trendCampaignId: "",
      loadingCore: false,
      loadingTrends: false,
      loadingDrilldown: false,
      loadingMoreCampaigns: false,
      loadingMoreDrilldown: false,
      coreError: "",
      trendsError: "",
      drilldownError: "",
      campaignMoreError: "",
      drilldownMoreError: "",
      trendsUnavailableReason: null,
      dateError: "",
      ...slices,
      trends: sampleTrends,
    };

    assert.equal(canExportAnalyticsReport(trendExportCheck), true);
    assert.equal(
      canExportAnalyticsReport({ ...trendExportCheck, loadingTrends: true }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({
        ...trendExportCheck,
        trendsError: "Trend load failed",
      }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({ ...trendExportCheck, trends: null }),
      false,
    );
    assert.equal(
      canExportAnalyticsReport({
        ...trendExportCheck,
        trendCampaignId: "camp-1",
      }),
      false,
    );

    // Explicitly unavailable (> 93d) still allows overview/campaigns/drilldown export with trends: null disclosed
    assert.equal(
      canExportAnalyticsReport({
        ...trendExportCheck,
        trends: null,
        trendsUnavailableReason:
          "Daily trend series support up to 93 UTC days.",
      }),
      true,
    );

    const fullPayload = buildAnalyticsReportPayload({
      role: "OWNER",
      appliedRange: range,
      drilldownDomain: "content",
      trendCampaignId: "",
      trendsUnavailableReason: null,
      overview: slices.overview,
      trends: sampleTrends,
      campaigns: {
        ...slices.campaigns,
        totalCount: 12,
        nextCursor: "next-cur",
      },
      aiUsage: slices.aiUsage,
      drilldown: slices.drilldown,
    });
    assert.equal(fullPayload.trends?.totals.contentCreated, 2);
    assert.equal(fullPayload.limits.trendsIncluded, true);
    assert.equal(fullPayload.limits.campaignsTruncated, true);
    assert.equal(fullPayload.limits.campaignsTotalCount, 12);
    assert.match(
      fullPayload.limits.paginationNotice,
      /do not treat loaded rows/,
    );
  });

  test("ANALYTICS-01E formats unknown/partial cost coverage cleanly and strips restricted AI trends for non-authorized roles", () => {
    assert.equal(
      formatAiCostLabel({
        costUsd: null,
        costStatus: "UNKNOWN",
        totalCount: 2,
      }),
      "Unknown cost",
    );
    assert.equal(
      formatAiCostLabel({ costUsd: 0, costStatus: "NONE", totalCount: 0 }),
      "$0.00",
    );
    assert.equal(
      formatAiCostLabel({
        costUsd: 0.02,
        costStatus: "PARTIAL",
        pricedCount: 1,
        totalCount: 3,
      }),
      "$0.02000 (partial: 1/3 priced)",
    );
    assert.equal(formatEstimateCoverage(0, 0, null), "0/0 (N/A)");
    assert.equal(formatEstimateCoverage(2, 4, 50), "2/4 (50%)");

    const range = { startDate: "2026-12-01", endDate: "2026-12-10" };
    const slices = makeSampleSlices(range);
    const window = toExpectedAnalyticsWindow(range);
    const sampleAiTrends: AnalyticsAiUsageTrendsResponse = {
      readOnly: true,
      restrictedRoles: ["OWNER", "ADMIN", "ANALYST"],
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      bucketGranularity: "UTC_DAY",
      window: {
        ...window,
        resolvedStartDate: window.startDate ?? "2026-12-01T00:00:00.000Z",
        resolvedEndDate: window.endDate ?? "2026-12-10T23:59:59.999Z",
        startDay: "2026-12-01",
        endDay: "2026-12-10",
        dayCount: 10,
        maxDays: MAX_ANALYTICS_TREND_DAYS,
        windowSource: "EXPLICIT",
        boundedDefault: false,
        isPartial: false,
      },
      totals: {
        events: 2,
        succeeded: 1,
        failed: 1,
        fallbackCount: 0,
        unknownOutcomeCount: 1,
        inputTokens: 500,
        outputTokens: 200,
        totalTokens: 700,
        tokenReportedEvents: 1,
        tokensUnreportedEvents: 1,
        pricedEvents: 1,
        unpricedEvents: 1,
        estimateCoveragePercent: 50,
        costStatus: "PARTIAL",
        estimatedCostUsd: 0.015,
        knownEstimatedCostUsd: 0.015,
        mediaGenerations: 1,
        mediaFailed: 0,
        mediaQuotedCredits: 2,
        mediaQuotedCostUsd: 0.1,
        mediaActualPricedCount: 1,
        mediaActualUnpricedCount: 0,
        mediaActualCostStatus: "COMPLETE",
        mediaActualCostUsd: 0.08,
      },
      costSemantics: {
        estimatesAndActualsCombined: false,
        unknownCostDistinctFromZero: true,
        partialTotalsLabeled: true,
      },
      days: [],
      definitions: ANALYTICS_AI_USAGE_DEFINITIONS,
      provenance: {
        source: "PostgreSQL",
        eventTimestampField: "createdAt (UTC)",
        aggregation: "UTC_DAY",
        limitations: "Estimates and actuals separate",
      },
    };

    assert.equal(
      canExportAnalyticsReport({
        role: "OWNER",
        appliedRange: range,
        drilldownDomain: "content",
        loadingCore: false,
        loadingDrilldown: false,
        loadingMoreCampaigns: false,
        loadingMoreDrilldown: false,
        coreError: "",
        drilldownError: "",
        dateError: "",
        ...slices,
        aiUsageTrends: null,
      }),
      false,
    );

    const creatorExport = buildAnalyticsReportPayload({
      role: "CREATOR",
      appliedRange: range,
      drilldownDomain: "content",
      ...slices,
      aiUsageTrends: sampleAiTrends,
    });
    assert.equal(creatorExport.aiUsage, null);
    assert.equal(creatorExport.aiUsageTrends, null);
    assert.equal(creatorExport.limits.aiUsageTrendsIncluded, false);

    const ownerExport = buildAnalyticsReportPayload({
      role: "OWNER",
      appliedRange: range,
      drilldownDomain: "content",
      ...slices,
      aiUsageTrends: sampleAiTrends,
    });
    assert.equal(ownerExport.aiUsageTrends?.totals.costStatus, "PARTIAL");
    assert.equal(ownerExport.limits.aiUsageTrendsIncluded, true);
  });

  test("ANALYTICS-01F builds safe UTF-8 CSV exports enforcing role permissions, completeness metadata, and formula injection guards", () => {
    const range = { startDate: "2026-12-01", endDate: "2026-12-10" };
    const slices = makeSampleSlices(range);
    const maliciousSlices = {
      ...slices,
      campaigns: {
        ...slices.campaigns,
        totalCount: 5,
        nextCursor: "cur-2",
        items: [
          {
            ...slices.campaigns.items[0],
            name: "=CMD('calc')",
            goal: 'Goal, "A"\n  +SUM(1,2) 🚀',
          },
        ],
      },
      drilldown: {
        ...slices.drilldown,
        items: [
          {
            id: "cnt-bad",
            title: '\t@HYPERLINK("x") — हिंदी',
            status: "DRAFT",
            platform: "LinkedIn",
            revision: 1,
            createdAt: "2026-12-02T10:00:00.000Z",
          },
        ],
      },
    };

    const analystCsv = buildAnalyticsCsvReport({
      role: "ANALYST",
      appliedRange: range,
      drilldownDomain: "content",
      ...maliciousSlices,
    });
    assert.equal(analystCsv.startsWith("\uFEFF"), true);
    assert.ok(analystCsv.includes("ai_usage,totals"));
    assert.ok(analystCsv.includes("\"'=CMD('calc')\""));
    assert.ok(analystCsv.includes("\"'\\t@HYPERLINK".replace("\\t", "\t")));
    assert.ok(analystCsv.includes('Goal, ""A""\n  +SUM(1,2) 🚀'));
    assert.ok(analystCsv.includes("partial_cursor_page (1/5)"));

    const creatorCsv = buildAnalyticsCsvReport({
      role: "CREATOR",
      appliedRange: range,
      drilldownDomain: "content",
      ...maliciousSlices,
    });
    assert.equal(creatorCsv.includes("\nai_usage,"), false);

    assert.throws(() =>
      buildAnalyticsCsvReport({
        role: "CLIENT",
        appliedRange: range,
        drilldownDomain: "content",
        ...maliciousSlices,
      }),
    );
    assert.throws(() =>
      buildAnalyticsCsvReport({
        role: "OWNER",
        accessRevoked: true,
        appliedRange: range,
        drilldownDomain: "content",
        ...maliciousSlices,
      }),
    );
  });

  test("ANALYTICS-01J platform cohort query builder, scope keys, export freshness guards, and CSV safety", () => {
    const range = { startDate: "2026-12-05", endDate: "2026-12-06" };
    const slices = makeSampleSlices(range);
    const exactStart = "2026-12-03T00:00:00.000Z";
    const exactEnd = "2026-12-04T23:59:59.999Z";

    const q = new URLSearchParams(
      buildAnalyticsQueryString({
        domain: "publications",
        platform: "YOUTUBE",
        outcome: "NO_ATTEMPT",
        exactStartDate: exactStart,
        exactEndDate: exactEnd,
        take: 15,
      }).slice(1),
    );
    assert.equal(q.get("platform"), "YOUTUBE");
    assert.equal(q.get("outcome"), "NO_ATTEMPT");
    assert.equal(q.get("startDate"), exactStart);
    assert.equal(q.get("endDate"), exactEnd);

    const nonPubQ = new URLSearchParams(
      buildAnalyticsQueryString({
        domain: "content",
        platform: "YOUTUBE",
        outcome: "CONFIRMED",
      }).slice(1),
    );
    assert.equal(nonPubQ.get("platform"), null);
    assert.equal(nonPubQ.get("outcome"), null);

    assert.notEqual(
      buildDrilldownAnalyticsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        domain: "publications",
        status: "",
        campaignId: "",
        platform: "YOUTUBE",
        outcome: "CONFIRMED",
        exactStartDate: exactStart,
        exactEndDate: exactEnd,
      }),
      buildDrilldownAnalyticsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        domain: "publications",
        status: "",
        campaignId: "",
        platform: "LINKEDIN",
        outcome: "CONFIRMED",
        exactStartDate: exactStart,
        exactEndDate: exactEnd,
      }),
    );

    assert.notEqual(
      buildPublicationPlatformsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "c1",
      }),
      buildPublicationPlatformsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "c2",
      }),
    );

    const window = toExpectedAnalyticsWindow(range);
    const samplePubPlatforms: AnalyticsPublicationPlatformsResponse = {
      readOnly: true,
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      cohortDefinition: PUBLICATION_COHORT_DEFINITION,
      window: {
        ...window,
        resolvedStartDate: window.startDate ?? "2026-12-05T00:00:00.000Z",
        resolvedEndDate: window.endDate ?? "2026-12-06T23:59:59.999Z",
        startDay: "2026-12-05",
        endDay: "2026-12-06",
        dayCount: 2,
        maxDays: MAX_ANALYTICS_TREND_DAYS,
        windowSource: "EXPLICIT",
        boundedDefault: false,
        isPartial: false,
      },
      previousWindow: {
        startDate: exactStart,
        endDate: exactEnd,
        startDay: "2026-12-03",
        endDay: "2026-12-04",
        dayCount: 2,
        isPartial: false,
      },
      filters: { campaignId: null, campaignName: null },
      comparisonAvailable: true,
      totals: {
        current: {
          total: 1,
          byAttemptState: {
            noAttempt: 1,
            RESERVED: 0,
            SUBMITTING: 0,
            UNKNOWN: 0,
            CONFIRMED: 0,
            REJECTED: 0,
            BLOCKED: 0,
          },
          byIntentStatus: { PREPARED: 1, INVALIDATED: 0, CANCELED: 0 },
        },
        previous: {
          total: 0,
          byAttemptState: {
            noAttempt: 0,
            RESERVED: 0,
            SUBMITTING: 0,
            UNKNOWN: 0,
            CONFIRMED: 0,
            REJECTED: 0,
            BLOCKED: 0,
          },
          byIntentStatus: { PREPARED: 0, INVALIDATED: 0, CANCELED: 0 },
        },
        comparison: {
          total: {
            current: 1,
            previous: 0,
            delta: 1,
            percentChange: null,
            baselineStatus: "ZERO_BASELINE",
          },
          confirmed: {
            current: 0,
            previous: 0,
            delta: 0,
            percentChange: null,
            baselineStatus: "ZERO_BASELINE",
          },
        },
      },
      platforms: [
        {
          platform: "YOUTUBE",
          presence: "CURRENT_ONLY",
          current: {
            total: 1,
            byAttemptState: {
              noAttempt: 1,
              RESERVED: 0,
              SUBMITTING: 0,
              UNKNOWN: 0,
              CONFIRMED: 0,
              REJECTED: 0,
              BLOCKED: 0,
            },
            byIntentStatus: { PREPARED: 1, INVALIDATED: 0, CANCELED: 0 },
          },
          previous: {
            total: 0,
            byAttemptState: {
              noAttempt: 0,
              RESERVED: 0,
              SUBMITTING: 0,
              UNKNOWN: 0,
              CONFIRMED: 0,
              REJECTED: 0,
              BLOCKED: 0,
            },
            byIntentStatus: { PREPARED: 0, INVALIDATED: 0, CANCELED: 0 },
          },
          comparison: {
            total: {
              current: 1,
              previous: 0,
              delta: 1,
              percentChange: null,
              baselineStatus: "ZERO_BASELINE",
            },
            confirmed: {
              current: 0,
              previous: 0,
              delta: 0,
              percentChange: null,
              baselineStatus: "ZERO_BASELINE",
            },
          },
        },
      ],
      dataQuality: {
        rawIntentCount: 1,
        eligibleIntentCount: 1,
        foreignOrMissingContentExcluded: 0,
        foreignOrMissingCampaignExcluded: 0,
        inconsistentAttemptLinksExcluded: 0,
        previousRawIntentCount: 0,
        previousEligibleIntentCount: 0,
        previousForeignOrMissingContentExcluded: 0,
        previousForeignOrMissingCampaignExcluded: 0,
        previousInconsistentAttemptLinksExcluded: 0,
        platformsTruncated: false,
        preparationCountedAsPublishing: false,
        outcomesMutableAfterPeriod: true,
        olderRevisionsPreserved: true,
      },
      reconciliation: {
        attemptBucketSumMatchesTotal: true,
        intentStatusSumMatchesTotal: true,
        platformTotalsMatchAggregate: true,
      },
      provenance: {
        source: "PostgreSQL",
        cohortTimestampField: "PublicationIntent.createdAt (UTC)",
        aggregation: "Grouped by stored platform",
        limitations: "Preparation does not prove publication",
      },
    };

    const okExport = {
      role: "EDITOR",
      appliedRange: range,
      campaignId: "",
      loading: false,
      error: "",
      unavailableReason: null,
      dateError: "",
      data: samplePubPlatforms,
    };
    assert.equal(canExportPublicationPlatformsCsv(okExport), true);
    assert.equal(
      canExportPublicationPlatformsCsv({ ...okExport, role: "CLIENT" }),
      false,
    );
    assert.equal(
      canExportPublicationPlatformsCsv({ ...okExport, loading: true }),
      false,
    );
    assert.equal(
      canExportPublicationPlatformsCsv({ ...okExport, campaignId: "other" }),
      false,
    );
    assert.equal(
      canExportPublicationPlatformsCsv({
        ...okExport,
        error: "Failed",
      }),
      false,
    );

    const platformCsv = buildPublicationPlatformsCsvReport({
      role: "EDITOR",
      appliedRange: range,
      campaignId: "",
      data: samplePubPlatforms,
    });
    assert.equal(platformCsv.startsWith("\uFEFF"), true);
    assert.ok(platformCsv.includes("YOUTUBE"));
    assert.ok(platformCsv.includes("ZERO_BASELINE"));

    assert.equal(
      canExportAnalyticsReport({
        role: "OWNER",
        appliedRange: range,
        drilldownDomain: "publications",
        trendCampaignId: "",
        loadingCore: false,
        loadingPublicationPlatforms: false,
        loadingDrilldown: false,
        loadingMoreCampaigns: false,
        loadingMoreDrilldown: false,
        coreError: "",
        publicationPlatformsError: "",
        drilldownError: "",
        dateError: "",
        ...slices,
        publicationPlatforms: samplePubPlatforms,
        drilldown: {
          ...slices.drilldown,
          domain: "publications",
          window: { startDate: exactStart, endDate: exactEnd },
        },
      }),
      false,
    );
  });

  test("Batch B: comparePrevious toggle, Unicode search, deterministic sort, explicit export scope, and DST local-calendar bounds", () => {
    const range = { startDate: "2026-12-05", endDate: "2026-12-06" };
    const window = toExpectedAnalyticsWindow(range);

    // comparePrevious=false query & scope key distinction
    const qOff = new URLSearchParams(
      buildAnalyticsQueryString({
        startDate: range.startDate,
        endDate: range.endDate,
        comparePrevious: false,
      }).slice(1),
    );
    assert.equal(qOff.get("comparePrevious"), "false");
    const qOn = new URLSearchParams(
      buildAnalyticsQueryString({
        startDate: range.startDate,
        endDate: range.endDate,
        comparePrevious: true,
      }).slice(1),
    );
    assert.equal(qOn.get("comparePrevious"), null);

    assert.notEqual(
      buildPublicationPlatformsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "",
        comparePrevious: true,
      }),
      buildPublicationPlatformsScopeKey({
        base: "/w/a",
        role: "OWNER",
        appliedRange: range,
        campaignId: "",
        comparePrevious: false,
      }),
    );

    const makeRow = (
      platform: string,
      curr: number,
      prev: number | null,
      presence: "CURRENT_ONLY" | "PREVIOUS_ONLY" | "BOTH",
    ) => ({
      platform,
      presence,
      current: {
        total: curr,
        byAttemptState: {
          noAttempt: curr,
          RESERVED: 0,
          SUBMITTING: 0,
          UNKNOWN: 0,
          CONFIRMED: 0,
          REJECTED: 0,
          BLOCKED: 0,
        },
        byIntentStatus: { PREPARED: curr, INVALIDATED: 0, CANCELED: 0 },
      },
      previous:
        prev === null
          ? null
          : {
              total: prev,
              byAttemptState: {
                noAttempt: prev,
                RESERVED: 0,
                SUBMITTING: 0,
                UNKNOWN: 0,
                CONFIRMED: 0,
                REJECTED: 0,
                BLOCKED: 0,
              },
              byIntentStatus: { PREPARED: prev, INVALIDATED: 0, CANCELED: 0 },
            },
      comparison:
        prev === null
          ? null
          : {
              total: {
                current: curr,
                previous: prev,
                delta: curr - prev,
                percentChange:
                  prev === 0
                    ? null
                    : Math.round(((curr - prev) / prev) * 1000) / 10,
                baselineStatus:
                  prev === 0
                    ? ("ZERO_BASELINE" as const)
                    : ("NON_ZERO_BASELINE" as const),
              },
              confirmed: {
                current: 0,
                previous: 0,
                delta: 0,
                percentChange: null,
                baselineStatus: "ZERO_BASELINE" as const,
              },
            },
    });

    const rows = [
      makeRow("Beta", 2, 1, "BOTH"),
      makeRow("Alpha", 2, 5, "BOTH"),
      makeRow("Café", 1, 0, "CURRENT_ONLY"),
      makeRow("=CMD()", 0, 9, "PREVIOUS_ONLY"),
    ];

    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "",
        sort: "current_desc",
        comparisonAvailable: true,
      }).map((r) => r.platform),
      ["Alpha", "Beta", "Café", "=CMD()"],
    );
    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "",
        sort: "previous_desc",
        comparisonAvailable: true,
      }).map((r) => r.platform),
      ["=CMD()", "Alpha", "Beta", "Café"],
    );
    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "",
        sort: "name_asc",
        comparisonAvailable: true,
      }).map((r) => r.platform),
      ["=CMD()", "Alpha", "Beta", "Café"],
    );
    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "  cafe\u0301 ",
        sort: "current_desc",
        comparisonAvailable: true,
      }).map((r) => r.platform),
      ["Café"],
    );
    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "no-match",
        sort: "current_desc",
        comparisonAvailable: true,
      }),
      [],
    );
    // When comparisonAvailable is false, previous sort falls back to current_desc deterministically
    assert.equal(
      resolveEffectivePlatformSort("previous_desc", false),
      "current_desc",
    );
    assert.deepEqual(
      filterAndSortPublicationPlatforms(rows, {
        search: "",
        sort: "previous_desc",
        comparisonAvailable: false,
      }).map((r) => r.platform),
      ["Alpha", "Beta", "Café", "=CMD()"],
    );

    const dataDisabled: AnalyticsPublicationPlatformsResponse = {
      readOnly: true,
      externalAnalyticsAvailable: false,
      externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
      cohortDefinition: PUBLICATION_COHORT_DEFINITION,
      window: {
        ...window,
        resolvedStartDate: window.startDate ?? "2026-12-05T00:00:00.000Z",
        resolvedEndDate: window.endDate ?? "2026-12-06T23:59:59.999Z",
        startDay: "2026-12-05",
        endDay: "2026-12-06",
        dayCount: 2,
        maxDays: MAX_ANALYTICS_TREND_DAYS,
        windowSource: "EXPLICIT",
        boundedDefault: false,
        isPartial: false,
      },
      previousWindow: null,
      filters: { campaignId: null, campaignName: null },
      comparisonAvailable: false,
      totals: {
        current: rows[0].current,
        previous: null,
        comparison: null,
      },
      platforms: [makeRow("Café", 2, null, "CURRENT_ONLY")],
      dataQuality: {
        rawIntentCount: 2,
        eligibleIntentCount: 2,
        foreignOrMissingContentExcluded: 0,
        foreignOrMissingCampaignExcluded: 0,
        inconsistentAttemptLinksExcluded: 0,
        previousRawIntentCount: null,
        previousEligibleIntentCount: null,
        previousForeignOrMissingContentExcluded: null,
        previousForeignOrMissingCampaignExcluded: null,
        previousInconsistentAttemptLinksExcluded: null,
        platformsTruncated: false,
        preparationCountedAsPublishing: false,
        outcomesMutableAfterPeriod: true,
        olderRevisionsPreserved: true,
      },
      reconciliation: {
        attemptBucketSumMatchesTotal: true,
        intentStatusSumMatchesTotal: true,
        platformTotalsMatchAggregate: true,
      },
      provenance: {
        source: "PostgreSQL",
        cohortTimestampField: "PublicationIntent.createdAt (UTC)",
        aggregation: "combined",
        limitations: "External unavailable",
      },
    };

    // Comparison toggle mismatch blocks export strictly
    assert.equal(
      canExportPublicationPlatformsCsv({
        role: "OWNER",
        appliedRange: range,
        campaignId: "",
        comparePrevious: true,
        loading: false,
        error: "",
        unavailableReason: null,
        dateError: "",
        data: dataDisabled,
      }),
      false,
    );
    assert.throws(() =>
      buildPublicationPlatformsCsvReport({
        role: "OWNER",
        appliedRange: range,
        campaignId: "",
        comparePrevious: true,
        data: dataDisabled,
      }),
    );

    // Comparison-disabled CSV labels previous as unavailable (never 0 or CURRENT_ONLY!) and honors VISIBLE_FILTERED scope
    const visibleCsv = buildPublicationPlatformsCsvReport({
      role: "OWNER",
      appliedRange: range,
      campaignId: "",
      comparePrevious: false,
      data: dataDisabled,
      exportScope: "VISIBLE_FILTERED",
      rowsOverride: [],
      searchFilter: '=SUM(1,2),"x"',
      sortOrder: "name_asc",
    });
    assert.equal(visibleCsv.startsWith("\uFEFF"), true);
    assert.ok(visibleCsv.includes("\r\n"));
    assert.ok(visibleCsv.includes("COMPARISON_DISABLED"));
    assert.ok(visibleCsv.includes("unavailable"));
    assert.ok(visibleCsv.includes("export_scope=VISIBLE_FILTERED"));
    assert.ok(visibleCsv.includes("exported_platforms=0"));
    assert.ok(visibleCsv.includes("totals_scope=FULL_COHORT"));
    assert.equal(visibleCsv.includes("CURRENT_ONLY"), false);

    // 93-day UTC limit check across any local timezone offset + DST boundary semantics (spring forward 2026-03-08 & fall back 2026-11-01)
    assert.equal(
      checkAnalyticsTrendsWindowSupport({
        startDate: "2026-01-01",
        endDate: "2026-04-02",
      }).supported,
      true,
    );
    assert.equal(
      checkAnalyticsTrendsWindowSupport({
        startDate: "2026-01-01",
        endDate: "2026-04-04",
      }).supported,
      false,
    );
    const local93Start = toIsoWindowBoundary("2026-01-01", "start")!;
    const local93End = toIsoWindowBoundary("2026-04-03", "end")!;
    const local93UtcSpan =
      Math.floor(
        (Date.UTC(
          new Date(local93End).getUTCFullYear(),
          new Date(local93End).getUTCMonth(),
          new Date(local93End).getUTCDate(),
        ) -
          Date.UTC(
            new Date(local93Start).getUTCFullYear(),
            new Date(local93Start).getUTCMonth(),
            new Date(local93Start).getUTCDate(),
          )) /
          (24 * 60 * 60 * 1000),
      ) + 1;
    // In non-UTC zones (e.g., IST UTC+05:30), 93 local calendar days span 94 UTC days, so support matches the exact UTC span.
    assert.equal(
      checkAnalyticsTrendsWindowSupport({
        startDate: "2026-01-01",
        endDate: "2026-04-03",
      }).supported,
      local93UtcSpan <= MAX_ANALYTICS_TREND_DAYS,
    );
    for (const dstDate of ["2026-03-08", "2026-11-01"]) {
      const startIso = toIsoWindowBoundary(dstDate, "start");
      const endIso = toIsoWindowBoundary(dstDate, "end");
      assert.ok(startIso && endIso);
      const startDt = new Date(startIso);
      const endDt = new Date(endIso);
      assert.ok(startDt < endDt);
      assert.equal(startDt.getHours(), 0);
      assert.equal(startDt.getMinutes(), 0);
      assert.equal(endDt.getHours(), 23);
      assert.equal(endDt.getMinutes(), 59);
      assert.equal(endDt.getSeconds(), 59);
    }
  });
});
