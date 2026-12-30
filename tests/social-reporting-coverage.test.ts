import { closeSocialFixture } from "./support/social-fixture";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  serializeAnalyticsCsvReport,
} from "../packages/core/analytics";
import {
  ATTRIBUTION_CRM_CONTRACT,
  buildAttributionStages,
  serializeAttributionCsvReport,
} from "../packages/core/attribution";
import {
  buildAnalyticsReportPayload,
  toExpectedAnalyticsWindow,
} from "../apps/web/app/analytics-helpers";
import { YOUTUBE_UPLOAD_SCOPE } from "../apps/web/app/social-channel-helpers";
import { AnalyticsService } from "../dist/apps/api/src/analytics";
import { AttributionService } from "../dist/apps/api/src/attribution";

function makeAnalyticsOverviewSlice(overrides: Record<string, unknown> = {}) {
  const window = toExpectedAnalyticsWindow({ startDate: "", endDate: "" });
  return {
    readOnly: true,
    externalAnalyticsAvailable: false,
    externalMetricsNotice: EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
    window,
    content: {
      total: 0,
      byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
      approvalRatePercent: null,
      byPlatform: [],
    },
    campaigns: { total: 0 },
    assets: { total: 0, active: 0, archived: 0, totalBytes: 0 },
    production: {
      aiJobs: {
        total: 0,
        queued: 0,
        running: 0,
        succeeded: 0,
        failed: 0,
        canceled: 0,
        completionRatePercent: null,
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
      activeConnections: 3,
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
    ...overrides,
  };
}

function makeAnalyticsPayloadInputs(overview: any) {
  const window = toExpectedAnalyticsWindow({ startDate: "", endDate: "" });
  return {
    role: "OWNER",
    accessRevoked: false,
    aiUsagePermitted: false,
    appliedRange: { startDate: "", endDate: "" },
    drilldownDomain: "content" as const,
    overview,
    campaigns: {
      readOnly: true,
      externalAnalyticsAvailable: false,
      window,
      totalCount: 0,
      take: 25,
      nextCursor: null,
      items: [],
    },
    aiUsage: null,
    drilldown: {
      readOnly: true,
      domain: "content" as const,
      window,
      status: null,
      totalCount: 0,
      take: 15,
      nextCursor: null,
      items: [],
    },
  };
}

describe("SOCIAL-REPORTING-01 Analytics & Attribution honest coverage (RED->GREEN)", () => {
  let dbNode: PGlite;
  let server: PGLiteSocketServer;
  let prisma: PrismaClient;
  let analyticsService: AnalyticsService;
  let attributionService: AttributionService;

  before(async () => {
    dbNode = await PGlite.create();
    for (const migration of applicationMigrations(
      fileURLToPath(new URL("..", import.meta.url)),
    )) {
      await dbNode.exec(migration.sql);
    }
    server = new PGLiteSocketServer({ db: dbNode, host: "127.0.0.1", port: 0 });
    await server.start();
    const rawUrl = server.getServerConn();
    const baseUrl = rawUrl.startsWith("postgresql://")
      ? rawUrl
      : `postgresql://postgres:postgres@${rawUrl}/postgres`;
    const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
    analyticsService = new AnalyticsService(prisma as any);
    attributionService = new AttributionService(prisma as any);
  });

  after(() => closeSocialFixture(prisma, server, dbNode));

  test("buildAnalyticsReportPayload rejects contradictory externalAnalyticsAvailable=true and invalid activeConnections", () => {
    assert.throws(() =>
      buildAnalyticsReportPayload(
        makeAnalyticsPayloadInputs(
          makeAnalyticsOverviewSlice({ externalAnalyticsAvailable: true }),
        ),
      ),
    );
    assert.throws(() =>
      buildAnalyticsReportPayload(
        makeAnalyticsPayloadInputs(
          makeAnalyticsOverviewSlice({ readOnly: false }),
        ),
      ),
    );
    for (const badCount of [-1, 1.5, Number.NaN, "3"]) {
      const ov = makeAnalyticsOverviewSlice();
      (ov.publishing as Record<string, unknown>).activeConnections = badCount;
      assert.throws(() =>
        buildAnalyticsReportPayload(makeAnalyticsPayloadInputs(ov)),
      );
    }
  });

  test("analytics CSV keeps active_connections key and discloses linked non-revoked unverified scope", () => {
    const payload = buildAnalyticsReportPayload(
      makeAnalyticsPayloadInputs(makeAnalyticsOverviewSlice()),
    );
    const csv = serializeAnalyticsCsvReport(payload as any);
    assert.equal(csv.includes("active_connections=3"), true);
    assert.equal(
      csv.includes(
        "connections_scope=linked_non_revoked_all_time_readiness_unverified",
      ),
      true,
    );
    assert.equal(csv.includes("external_metrics=unavailable"), true);
  });

  test("attribution CSV preserves headers/rows and appends linked non-revoked disclosure when availability is provided", () => {
    const stages = buildAttributionStages({
      contentCreated: 0,
      approvedContent: 0,
      succeededRenders: 0,
      preparedIntents: 0,
      confirmedPublications: 0,
    });
    const csv = serializeAttributionCsvReport({
      readOnly: true,
      scope: "workspace-attribution",
      generatedAt: "2026-12-30T12:00:00.000Z",
      role: "OWNER",
      window: { startDate: null, endDate: null },
      campaignFilter: { id: null, name: null },
      readinessFilter: "ALL",
      availability: {
        activeSocialConnections: 52,
        externalAnalyticsConnected: false,
        externalCrmConnected: false,
      },
      coverage: {
        totalMatchingItems: 0,
        scannedItems: 0,
        truncated: false,
        scanLimit: 2000,
      },
      stages,
      readinessSummary: {
        total: 0,
        ready: 0,
        partial: 0,
        missingUtm: 0,
        noDestinationUrl: 0,
        confirmedPublications: 0,
        rejectedUnsafeUrlCount: 0,
      },
      items: {
        loadedCount: 0,
        totalCount: 0,
        nextCursor: null,
        rows: [],
      },
    } as any);
    assert.equal(csv.includes("linked_non_revoked_channels=52"), true);
    assert.equal(csv.includes("readiness_unverified"), true);
    assert.equal(csv.includes("external_analytics=false"), true);
    assert.equal(
      ATTRIBUTION_CRM_CONTRACT.status,
      "ARCHITECTURE_READY_NOT_CONNECTED",
    );

    for (const badAvailability of [
      { activeSocialConnections: 0, externalAnalyticsConnected: false },
      { activeSocialConnections: 1, externalCrmConnected: false },
      {
        activeSocialConnections: -1,
        externalAnalyticsConnected: false,
        externalCrmConnected: false,
      },
      {
        activeSocialConnections: 1,
        externalAnalyticsConnected: true,
        externalCrmConnected: false,
      },
      {
        activeSocialConnections: 1,
        externalAnalyticsConnected: false,
        externalCrmConnected: true,
      },
    ]) {
      assert.throws(() =>
        serializeAttributionCsvReport({
          readOnly: true,
          scope: "workspace-attribution",
          generatedAt: "2026-12-30T12:00:00.000Z",
          role: "OWNER",
          window: { startDate: null, endDate: null },
          campaignFilter: { id: null, name: null },
          readinessFilter: "ALL",
          availability: badAvailability as any,
          coverage: {
            totalMatchingItems: 0,
            scannedItems: 0,
            truncated: false,
            scanLimit: 2000,
          },
          stages,
          readinessSummary: {
            total: 0,
            ready: 0,
            partial: 0,
            missingUtm: 0,
            noDestinationUrl: 0,
            confirmedPublications: 0,
            rejectedUnsafeUrlCount: 0,
          },
          items: { loadedCount: 0, totalCount: 0, nextCursor: null, rows: [] },
        }),
      );
    }
  });

  test("analytics and attribution overviews count 0 and 51+ non-revoked linked accounts consistently across expired, date, campaign, and tenant boundaries", async () => {
    const emptyOrg = await prisma.organization.create({
      data: { name: "Zero Reporting Org" },
    });
    const fullOrg = await prisma.organization.create({
      data: { name: "51+ Reporting Org" },
    });
    const otherOrg = await prisma.organization.create({
      data: { name: "Other Tenant Reporting Org" },
    });
    const campaign = await prisma.campaign.create({
      data: {
        organizationId: fullOrg.id,
        name: "Q4 Launch",
        goal: "Growth",
        audience: "Creators",
      },
    });

    const nowMs = Date.now();
    const h = 60 * 60 * 1000;
    // 55 non-revoked (including 25 expired access + 10 expired grant) + 12 revoked
    await prisma.socialConnection.createMany({
      data: [
        ...Array.from({ length: 20 }, () => ({
          organizationId: fullOrg.id,
          provider: "YOUTUBE" as const,
          externalAccountId: `rep-ok-${randomUUID()}`,
          accountLabel: "PRIVATE_REPORTING_LABEL",
          scopes: [YOUTUBE_UPLOAD_SCOPE],
          accessTokenCiphertext: "enc-rep-ok",
          tokenExpiresAt: new Date(nowMs + 72 * h),
          refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
        })),
        ...Array.from({ length: 25 }, () => ({
          organizationId: fullOrg.id,
          provider: "YOUTUBE" as const,
          externalAccountId: `rep-exp-${randomUUID()}`,
          accountLabel: "PRIVATE_REPORTING_LABEL",
          scopes: [YOUTUBE_UPLOAD_SCOPE],
          accessTokenCiphertext: "enc-rep-exp",
          tokenExpiresAt: new Date(nowMs - h),
          refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
        })),
        ...Array.from({ length: 10 }, () => ({
          organizationId: fullOrg.id,
          provider: "YOUTUBE" as const,
          externalAccountId: `rep-grant-${randomUUID()}`,
          accountLabel: "PRIVATE_REPORTING_LABEL",
          scopes: [],
          accessTokenCiphertext: "enc-rep-grant",
          tokenExpiresAt: new Date(nowMs + 72 * h),
          refreshTokenExpiresAt: new Date(nowMs - h),
        })),
        ...Array.from({ length: 12 }, () => ({
          organizationId: fullOrg.id,
          provider: "YOUTUBE" as const,
          externalAccountId: `rep-rev-${randomUUID()}`,
          accountLabel: "PRIVATE_REPORTING_LABEL",
          scopes: [YOUTUBE_UPLOAD_SCOPE],
          accessTokenCiphertext: "enc-rep-rev",
          revokedAt: new Date(nowMs - h),
        })),
        ...Array.from({ length: 7 }, () => ({
          organizationId: otherOrg.id,
          provider: "YOUTUBE" as const,
          externalAccountId: `rep-other-${randomUUID()}`,
          accountLabel: "OTHER_TENANT_SECRET",
          scopes: [YOUTUBE_UPLOAD_SCOPE],
          accessTokenCiphertext: "enc-other",
        })),
      ],
    });

    const emptyAnalytics = await analyticsService.getOverview(emptyOrg.id, {});
    assert.equal(emptyAnalytics.publishing.activeConnections, 0);
    assert.equal(emptyAnalytics.externalAnalyticsAvailable, false);
    const emptyAttr = await attributionService.getOverview(emptyOrg.id, {});
    assert.equal(emptyAttr.availability.activeSocialConnections, 0);
    assert.equal(emptyAttr.availability.externalAnalyticsConnected, false);
    assert.equal(emptyAttr.availability.externalCrmConnected, false);

    // Date filter + campaign filter still report all-time workspace linked count = 55 (non-revoked)
    const filteredAnalytics = await analyticsService.getOverview(fullOrg.id, {
      startDate: "2020-01-01T00:00:00.000Z",
      endDate: "2020-01-02T00:00:00.000Z",
    });
    assert.equal(filteredAnalytics.publishing.activeConnections, 55);
    assert.equal(filteredAnalytics.content.total, 0);
    assert.equal(filteredAnalytics.externalAnalyticsAvailable, false);

    const filteredAttr = await attributionService.getOverview(fullOrg.id, {
      startDate: "2020-01-01T00:00:00.000Z",
      endDate: "2020-01-02T00:00:00.000Z",
      campaignId: campaign.id,
    });
    assert.equal(filteredAttr.availability.activeSocialConnections, 55);
    assert.equal(filteredAttr.internalSummary.contentCreated, 0);
    assert.equal(filteredAttr.availability.externalAnalyticsConnected, false);
    assert.equal(
      filteredAttr.availability.notice.includes(
        "Only internal Content & confirmed publication stages",
      ),
      true,
    );
    assert.equal(
      filteredAttr.availability.notice.includes("non-revoked"),
      true,
    );
    assert.equal(
      filteredAttr.availability.notice.includes("readiness unverified"),
      true,
    );
    assert.equal(
      JSON.stringify(filteredAttr).includes("PRIVATE_REPORTING_LABEL"),
      false,
    );
    assert.equal(
      JSON.stringify(filteredAttr).includes("OTHER_TENANT_SECRET"),
      false,
    );
  });
});
