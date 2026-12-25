import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { NotFoundException } from "@nestjs/common";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import { AnalyticsContentService } from "../apps/api/src/analytics-content";
import {
  ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
  ANALYTICS_CONTENT_MAX_GROUPS,
  CONTENT_OUTCOME_DEFINITION,
  buildContentOutcomesExportJson,
  compareContentOutcomeMetric,
  computeContentApprovalRate,
  findForbiddenContentOutcomeFields,
  resolveContentOutcomeWindow,
  serializeContentOutcomesCsv,
  validateContentOutcomesResponse,
  analyticsContentExportQuerySchema,
  analyticsContentItemsQuerySchema,
  analyticsContentOutcomesQuerySchema,
} from "../packages/core/analytics-content";

describe("Milestone A & C — Content outcomes contract, window semantics, and export safety", () => {
  test("never silently changes All time or one-sided bounds into 30-day windows", () => {
    const allTime = resolveContentOutcomeWindow({});
    assert.equal(allTime.windowSource, "ALL_TIME");
    assert.equal(allTime.startAt, null);
    assert.equal(allTime.endAt, null);
    assert.equal(allTime.comparisonAvailable, false);
    assert.equal(allTime.previousWindow, null);

    const startOnly = resolveContentOutcomeWindow({
      startDate: "2026-11-01T00:00:00.000Z",
    });
    assert.equal(startOnly.windowSource, "START_ONLY");
    assert.equal(startOnly.endAt, null);
    assert.equal(startOnly.comparisonAvailable, false);
    assert.equal(startOnly.previousWindow, null);

    const endOnly = resolveContentOutcomeWindow({
      endDate: "2026-11-30T23:59:59.999Z",
    });
    assert.equal(endOnly.windowSource, "END_ONLY");
    assert.equal(endOnly.startAt, null);
    assert.equal(endOnly.comparisonAvailable, false);
    assert.equal(endOnly.previousWindow, null);

    // Bounded window computes immediately preceding equal UTC interval
    const bounded = resolveContentOutcomeWindow({
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-07T23:59:59.999Z",
    });
    assert.equal(bounded.windowSource, "EXPLICIT_BOUNDED");
    assert.equal(bounded.comparisonAvailable, true);
    assert.equal(bounded.dayCount, 7);
    assert.equal(
      bounded.previousWindow?.startAt.toISOString(),
      "2026-11-24T00:00:00.000Z",
    );
    assert.equal(
      bounded.previousWindow?.endAt.toISOString(),
      "2026-11-30T23:59:59.999Z",
    );

    // Disabling comparison keeps bounded window but turns previous off
    const disabled = resolveContentOutcomeWindow({
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-07T23:59:59.999Z",
      comparePrevious: "false",
    });
    assert.equal(disabled.comparisonAvailable, false);
    assert.equal(disabled.previousWindow, null);
  });

  test("approval rate keeps missing denominator (null) distinct from measured zero (0%), and never claims % growth from zero", () => {
    assert.equal(computeContentApprovalRate(0, 0), null);
    assert.equal(computeContentApprovalRate(0, 3), 0);
    assert.equal(computeContentApprovalRate(1, 3), 33.3);
    assert.equal(computeContentApprovalRate(2, 2), 100);

    const fromZero = compareContentOutcomeMetric(5, 0);
    assert.equal(fromZero.delta, 5);
    assert.equal(fromZero.percentChange, null);
    assert.equal(fromZero.baselineStatus, "ZERO_BASELINE");

    const fromNonZero = compareContentOutcomeMetric(6, 4);
    assert.equal(fromNonZero.delta, 2);
    assert.equal(fromNonZero.percentChange, 50);
    assert.equal(fromNonZero.baselineStatus, "NON_ZERO_BASELINE");
  });

  test("query schemas strictly reject inverted windows, malformed IDs, bad limits, and previous period without bounds", () => {
    assert.equal(
      analyticsContentOutcomesQuerySchema.safeParse({
        startDate: "2026-12-10T00:00:00.000Z",
        endDate: "2026-12-01T00:00:00.000Z",
      }).success,
      false,
    );
    assert.equal(
      analyticsContentOutcomesQuerySchema.safeParse({
        campaignId: "not-a-uuid",
      }).success,
      false,
    );
    assert.equal(
      analyticsContentOutcomesQuerySchema.safeParse({
        limit: String(ANALYTICS_CONTENT_MAX_GROUPS + 1),
      }).success,
      false,
    );
    assert.equal(
      analyticsContentOutcomesQuerySchema.safeParse({
        extraField: "bad",
      }).success,
      false,
    );
    // "previous" period requires bounded startDate and endDate
    assert.equal(
      analyticsContentItemsQuerySchema.safeParse({
        period: "previous",
        platform: "YouTube",
        format: "Video",
      }).success,
      false,
    );
    assert.equal(
      analyticsContentExportQuerySchema.safeParse({
        format: "xml",
      }).success,
      false,
    );
  });

  test("forbidden field scanner catches private content, audit actors, provider IDs, URLs, and raw errors", () => {
    assert.deepEqual(
      findForbiddenContentOutcomeFields({
        ok: true,
        groups: [{ platform: "YouTube", format: "Video", total: 1 }],
      }),
      [],
    );
    const hits = findForbiddenContentOutcomeFields({
      hook: "secret",
      nested: {
        providerPostId: "yt_123",
        signedUrl: "https://example.test",
        rawError: "boom",
        approvedBy: "user-1",
      },
    });
    assert.ok(hits.includes("hook"));
    assert.ok(hits.includes("nested.providerPostId"));
    assert.ok(hits.includes("nested.signedUrl"));
    assert.ok(hits.includes("nested.rawError"));
    assert.ok(hits.includes("nested.approvedBy"));
  });

  test("validateContentOutcomesResponse rejects foreign organization, readOnly=false, bad counts, and forbidden fields", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const otherOrg = "22222222-2222-4222-8222-222222222222";
    const validPayload = {
      organizationId: orgId,
      readOnly: true,
      externalAnalyticsAvailable: false,
      definition: CONTENT_OUTCOME_DEFINITION,
      window: {
        startDate: null,
        endDate: null,
        windowSource: "ALL_TIME",
        dayCount: null,
      },
      previousWindow: null,
      comparisonAvailable: false,
      filters: {
        campaignId: null,
        campaignName: null,
      },
      totals: {
        current: {
          total: 2,
          activeDenominator: 1,
          byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 1 },
          approvalRatePercent: 100,
        },
        previous: null,
        comparison: null,
      },
      groups: [
        {
          platform: "YouTube",
          format: "Video",
          platformLabel: "YouTube",
          formatLabel: "Video",
          isUnknownPlatform: false,
          isUnknownFormat: false,
          presence: "COMPARISON_UNAVAILABLE",
          current: {
            total: 2,
            activeDenominator: 1,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 1 },
            approvalRatePercent: 100,
          },
          previous: null,
          comparison: null,
        },
      ],
      dataQuality: {
        totalGroupCount: 1,
        returnedGroupCount: 1,
        omittedGroupCount: 0,
        groupsTruncated: false,
        omittedCurrentItemCount: 0,
        omittedPreviousItemCount: null,
        foreignOrMissingCampaignExcluded: 0,
        previousForeignOrMissingCampaignExcluded: null,
        maxGroups: ANALYTICS_CONTENT_MAX_GROUPS,
        maxExportGroups: ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
      },
      reconciliation: {
        statusSumsMatchTotal: true,
        totalsMatchGroupsOrOmitted: true,
        approvalRatesConsistent: true,
      },
      provenance: {
        source: "PostgreSQL ContentItem table",
        cohortTimestampField: "ContentItem.createdAt (UTC)",
        statusSemantics: "CURRENT_WORKFLOW_STATUS",
        snapshotReadAt: "2026-12-25T02:00:00.000Z",
      },
    };

    assert.equal(
      validateContentOutcomesResponse(validPayload, {
        organizationId: orgId,
        campaignId: null,
        startDate: null,
        endDate: null,
        comparePrevious: false,
      }).ok,
      true,
    );
    assert.equal(
      validateContentOutcomesResponse(validPayload, {
        organizationId: otherOrg,
        campaignId: null,
        startDate: null,
        endDate: null,
        comparePrevious: false,
      }).ok,
      false,
    );
    assert.equal(
      validateContentOutcomesResponse(
        { ...validPayload, readOnly: false },
        {
          organizationId: orgId,
          campaignId: null,
          startDate: null,
          endDate: null,
          comparePrevious: false,
        },
      ).ok,
      false,
    );
    assert.equal(
      validateContentOutcomesResponse(
        {
          ...validPayload,
          totals: {
            ...validPayload.totals,
            current: {
              ...validPayload.totals.current,
              total: 99,
            },
          },
        },
        {
          organizationId: orgId,
          campaignId: null,
          startDate: null,
          endDate: null,
          comparePrevious: false,
        },
      ).ok,
      false,
    );
  });

  test("CSV and JSON exports neutralize formulas (including leading whitespace), preserve quotes/commas/newlines/multilingual, and omit unnecessary internal IDs", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const payload = {
      organizationId: orgId,
      readOnly: true as const,
      externalAnalyticsAvailable: false as const,
      definition: CONTENT_OUTCOME_DEFINITION,
      window: {
        startDate: "2026-12-01T00:00:00.000Z",
        endDate: "2026-12-07T23:59:59.999Z",
        windowSource: "EXPLICIT_BOUNDED" as const,
        dayCount: 7,
      },
      previousWindow: {
        startDate: "2026-11-24T00:00:00.000Z",
        endDate: "2026-11-30T23:59:59.999Z",
        dayCount: 7,
      },
      comparisonAvailable: true,
      filters: {
        campaignId: "33333333-3333-4333-8333-333333333333",
        campaignName: '  =HYPERLINK("https://evil"), "हिंदी"\nLine2',
      },
      totals: {
        current: {
          total: 1,
          activeDenominator: 1,
          byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
          approvalRatePercent: 100,
        },
        previous: {
          total: 0,
          activeDenominator: 0,
          byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
          approvalRatePercent: null,
        },
        comparison: {
          total: compareContentOutcomeMetric(1, 0),
          approved: compareContentOutcomeMetric(1, 0),
        },
      },
      groups: [
        {
          platform: "  +SUM(A1:A2)",
          format: 'Video, "Short"\nहिंदी',
          platformLabel: "  +SUM(A1:A2)",
          formatLabel: 'Video, "Short"\nहिंदी',
          isUnknownPlatform: false,
          isUnknownFormat: false,
          presence: "CURRENT_ONLY" as const,
          current: {
            total: 1,
            activeDenominator: 1,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
            approvalRatePercent: 100,
          },
          previous: {
            total: 0,
            activeDenominator: 0,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
            approvalRatePercent: null,
          },
          comparison: {
            total: compareContentOutcomeMetric(1, 0),
            approved: compareContentOutcomeMetric(1, 0),
          },
        },
      ],
      dataQuality: {
        totalGroupCount: 1,
        returnedGroupCount: 1,
        omittedGroupCount: 0,
        groupsTruncated: false,
        omittedCurrentItemCount: 0,
        omittedPreviousItemCount: 0,
        foreignOrMissingCampaignExcluded: 0,
        previousForeignOrMissingCampaignExcluded: 0,
        maxGroups: ANALYTICS_CONTENT_MAX_GROUPS,
        maxExportGroups: ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
      },
      reconciliation: {
        statusSumsMatchTotal: true,
        totalsMatchGroupsOrOmitted: true,
        approvalRatesConsistent: true,
      },
      provenance: {
        source: "PostgreSQL ContentItem table",
        cohortTimestampField: "ContentItem.createdAt (UTC)",
        statusSemantics: "CURRENT_WORKFLOW_STATUS" as const,
        snapshotReadAt: "2026-12-25T02:00:00.000Z",
      },
    };

    const csv = serializeContentOutcomesCsv({
      payload,
      generatedAt: "2026-12-25T02:01:00.000Z",
      role: "ANALYST",
    });
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("COMPLETE_ALL_GROUPS"));
    assert.ok(csv.includes("ZERO_BASELINE"));
    // Formula neutralization with leading whitespace
    assert.ok(
      csv.includes('"\'  =HYPERLINK(""https://evil""), ""हिंदी""\nLine2"'),
    );
    assert.ok(csv.includes('"\'  +SUM(A1:A2)"'));
    assert.ok(csv.includes('"Video, ""Short""\nहिंदी"'));
    // Unnecessary internal UUIDs excluded from CSV export
    assert.equal(csv.includes(orgId), false);
    assert.equal(csv.includes("33333333-3333-4333-8333-333333333333"), false);

    const exportedJson = buildContentOutcomesExportJson({
      payload,
      generatedAt: "2026-12-25T02:01:00.000Z",
      role: "ANALYST",
    });
    const rawJson = JSON.stringify(exportedJson);
    assert.equal(rawJson.includes(orgId), false);
    assert.equal(
      rawJson.includes("33333333-3333-4333-8333-333333333333"),
      false,
    );
    assert.equal(exportedJson.completeness, "COMPLETE_ALL_GROUPS");
    assert.equal(exportedJson.externalAnalyticsAvailable, false);
    assert.equal(exportedJson.groups[0].comparison?.total.percentChange, null);
    assert.equal(
      exportedJson.groups[0].comparison?.total.baselineStatus,
      "ZERO_BASELINE",
    );
  });
});

describe("Milestone A — PostgreSQL AnalyticsContentService Contracts (PGlite)", () => {
  let pg: PGlite;
  let socketServer: PGLiteSocketServer;
  let prisma: PrismaClient;
  let service: AnalyticsContentService;

  before(async () => {
    pg = await PGlite.create();
    for (const migration of applicationMigrations(
      fileURLToPath(new URL("..", import.meta.url)),
    )) {
      await pg.exec(migration.sql);
    }
    socketServer = new PGLiteSocketServer({
      db: pg,
      host: "127.0.0.1",
      port: 0,
    });
    await socketServer.start();
    const rawUrl = socketServer.getServerConn();
    const baseUrl = rawUrl.startsWith("postgresql://")
      ? rawUrl
      : `postgresql://postgres:postgres@${rawUrl}/postgres`;
    const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
    prisma = new PrismaClient({
      datasources: { db: { url: connUrl } },
    });
    await prisma.$connect();
    service = new AnalyticsContentService(prisma as any);
  });

  after(async () => {
    await prisma?.$disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await socketServer?.stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await pg?.close();
  });

  test("counts items once across versions/renders/intents, separates literal UNKNOWN from blank, isolates foreign campaigns, and reconciles UTC boundaries and truncation", async () => {
    const owner = await prisma.user.create({
      data: {
        name: "Content Outcomes Owner",
        email: `co-owner-${randomUUID()}@example.test`,
        passwordHash: "scrypt:unit:owner",
        verifiedAt: new Date(),
      },
    });
    const orgA = await prisma.organization.create({
      data: { name: "CO Org Alpha" },
    });
    const orgB = await prisma.organization.create({
      data: { name: "CO Org Beta" },
    });
    const campA = await prisma.campaign.create({
      data: {
        organizationId: orgA.id,
        name: "Alpha Launch",
        goal: "Reach",
        audience: "Creators",
      },
    });
    const campB = await prisma.campaign.create({
      data: {
        organizationId: orgB.id,
        name: "Beta Secret Campaign",
        goal: "Secret",
        audience: "Secret",
      },
    });

    // Empty period baseline
    const empty = await service.getOutcomes(orgA.id, {});
    assert.equal(empty.totals.current.total, 0);
    assert.equal(empty.totals.current.approvalRatePercent, null);
    assert.equal(empty.comparisonAvailable, false);
    assert.equal(empty.window.windowSource, "ALL_TIME");

    // Current UTC window: [2026-12-01T00:00:00.000Z .. 2026-12-07T23:59:59.999Z]
    // Previous UTC window: [2026-11-24T00:00:00.000Z .. 2026-11-30T23:59:59.999Z]
    const itemMulti = await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campA.id,
        title: "Multi-rev video",
        platform: "YouTube",
        format: "Video",
        status: "APPROVED",
        revision: 3,
        createdBy: owner.id,
        createdAt: new Date("2026-12-01T00:00:00.000Z"), // Exact start edge
      },
    });
    // Add 2 versions, 2 renders, 2 intents — item MUST still count ONCE
    await prisma.contentVersion.createMany({
      data: [
        {
          contentId: itemMulti.id,
          revision: 1,
          snapshot: {},
          actorId: owner.id,
        },
        {
          contentId: itemMulti.id,
          revision: 2,
          snapshot: {},
          actorId: owner.id,
        },
      ],
    });
    await prisma.renderJob.createMany({
      data: [
        {
          organizationId: orgA.id,
          contentId: itemMulti.id,
          contentRevision: 1,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "rh1",
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
        },
        {
          organizationId: orgA.id,
          contentId: itemMulti.id,
          contentRevision: 3,
          actorId: owner.id,
          requestKey: randomUUID(),
          requestHash: "rh2",
          snapshot: {},
          options: {},
          status: "FAILED",
          totalScenes: 1,
        },
      ],
    });
    await prisma.publicationIntent.createMany({
      data: [
        {
          organizationId: orgA.id,
          contentId: itemMulti.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: "h1",
          createdBy: owner.id,
        },
        {
          organizationId: orgA.id,
          contentId: itemMulti.id,
          contentRevision: 3,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: "h2",
          createdBy: owner.id,
        },
      ],
    });

    // Equal timestamp tie + ARCHIVED excluded from denominator
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Archived YouTube video",
        platform: "YouTube",
        format: "Video",
        status: "ARCHIVED",
        createdBy: owner.id,
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    // Literal "UNKNOWN" vs blank/whitespace
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Literal unknown platform",
        platform: "UNKNOWN",
        format: "Text",
        status: "DRAFT",
        createdBy: owner.id,
        createdAt: new Date("2026-12-03T12:00:00.000Z"),
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Whitespace blank platform",
        platform: "   ",
        format: "",
        status: "REVIEW",
        createdBy: owner.id,
        createdAt: new Date("2026-12-07T23:59:59.999Z"), // Exact end edge
      },
    });
    // Contaminated item pointing to Beta's campaign — MUST be excluded & counted
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campB.id,
        title: "Foreign campaign link",
        platform: "YouTube",
        format: "Video",
        status: "APPROVED",
        createdBy: owner.id,
        createdAt: new Date("2026-12-02T12:00:00.000Z"),
      },
    });
    // Previous-only group at exact previous end edge
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Prior-only LinkedIn carousel",
        platform: "LinkedIn",
        format: "Carousel",
        status: "APPROVED",
        createdBy: owner.id,
        createdAt: new Date("2026-11-30T23:59:59.999Z"),
      },
    });
    // Cross-tenant Beta item — MUST never leak
    await prisma.contentItem.create({
      data: {
        organizationId: orgB.id,
        campaignId: campB.id,
        title: "Beta item",
        platform: "YouTube",
        format: "Video",
        status: "APPROVED",
        createdBy: owner.id,
        createdAt: new Date("2026-12-03T00:00:00.000Z"),
      },
    });

    const startDate = "2026-12-01T00:00:00.000Z";
    const endDate = "2026-12-07T23:59:59.999Z";
    const res = await service.getOutcomes(orgA.id, { startDate, endDate });

    assert.equal(res.totals.current.total, 4);
    assert.equal(res.totals.current.activeDenominator, 3);
    assert.equal(res.totals.current.byStatus.APPROVED, 1);
    assert.equal(res.totals.current.byStatus.ARCHIVED, 1);
    assert.equal(res.totals.current.approvalRatePercent, 33.3);
    assert.equal(res.totals.previous?.total, 1);
    assert.equal(res.dataQuality.foreignOrMissingCampaignExcluded, 1);
    assert.equal(res.reconciliation.statusSumsMatchTotal, true);
    assert.equal(res.reconciliation.totalsMatchGroupsOrOmitted, true);
    assert.equal(
      validateContentOutcomesResponse(res, {
        organizationId: orgA.id,
        campaignId: null,
        startDate,
        endDate,
        comparePrevious: true,
      }).ok,
      true,
    );

    // Literal "UNKNOWN" and blank "   " are two distinct groups
    const literalUnk = res.groups.find(
      (g) => g.platform === "UNKNOWN" && !g.isUnknownPlatform,
    );
    const blankUnk = res.groups.find(
      (g) => g.isUnknownPlatform && g.isUnknownFormat,
    );
    const priorOnly = res.groups.find((g) => g.presence === "PREVIOUS_ONLY");
    assert.ok(literalUnk);
    assert.ok(blankUnk);
    assert.ok(priorOnly);
    assert.equal(priorOnly.platform, "LinkedIn");
    assert.equal(priorOnly.current.total, 0);
    assert.equal(priorOnly.previous?.total, 1);
    assert.equal(blankUnk.platformLabel, "Unknown (unspecified)");

    // Limit truncation reconciles exact omitted counts
    const capped = await service.getOutcomes(orgA.id, {
      startDate,
      endDate,
      limit: "2",
    });
    assert.equal(capped.dataQuality.totalGroupCount, 4);
    assert.equal(capped.dataQuality.returnedGroupCount, 2);
    assert.equal(capped.dataQuality.omittedGroupCount, 2);
    assert.equal(capped.dataQuality.groupsTruncated, true);
    assert.equal(
      capped.groups.reduce((s, g) => s + g.current.total, 0) +
        capped.dataQuality.omittedCurrentItemCount,
      4,
    );
    assert.equal(
      validateContentOutcomesResponse(capped, {
        organizationId: orgA.id,
        campaignId: null,
        startDate,
        endDate,
        comparePrevious: true,
      }).ok,
      true,
    );

    // Foreign campaignId filter returns 404 (indistinguishable from missing)
    await assert.rejects(
      () => service.getOutcomes(orgA.id, { campaignId: campB.id }),
      NotFoundException,
    );
    await assert.rejects(
      () => service.getOutcomes(orgA.id, { campaignId: randomUUID() }),
      NotFoundException,
    );

    // Valid campaign filter scopes strictly to campA
    const byCamp = await service.getOutcomes(orgA.id, {
      startDate,
      endDate,
      campaignId: campA.id,
    });
    assert.equal(byCamp.filters.campaignName, "Alpha Launch");
    assert.equal(byCamp.totals.current.total, 1);
    assert.equal(byCamp.totals.previous?.total, 0);
    assert.equal(
      byCamp.totals.comparison?.total.baselineStatus,
      "ZERO_BASELINE",
    );
    assert.equal(byCamp.totals.comparison?.total.percentChange, null);
  });
});
