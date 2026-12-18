import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ATTRIBUTION_CRM_CONTRACT,
  ATTRIBUTION_STAGE_ORDER,
  allocateMultiTouchRevenue,
  buildAttributionStages,
  buildTrackedAttributionUrl,
  findForbiddenAttributionFields,
  inspectContentAttributionReadiness,
  matchCrmTouchpointToContent,
  serializeAttributionCsvReport,
} from "../packages/core/attribution";
import { AttributionService } from "../dist/apps/api/src/attribution";

describe("ATTRIBUTION-01A/B Core & PostgreSQL Attribution Contracts", () => {
  test("8-stage funnel distinguishes zero internal publications from unavailable external/CRM stages", () => {
    const stages = buildAttributionStages({
      contentCreated: 3,
      approvedContent: 2,
      succeededRenders: 1,
      preparedIntents: 1,
      confirmedPublications: 0,
    });

    assert.equal(stages.length, 8);
    assert.deepEqual(
      stages.map((s) => s.id),
      [...ATTRIBUTION_STAGE_ORDER],
    );
    assert.equal(stages[0].id, "CONTENT");
    assert.equal(stages[0].available, true);
    assert.equal(stages[0].status, "AVAILABLE_INTERNAL");
    assert.equal(stages[0].value, 0);

    for (const downstream of stages.slice(1)) {
      assert.equal(downstream.available, false);
      assert.equal(downstream.status, "UNAVAILABLE");
      assert.equal(downstream.value, null);
      assert.ok(downstream.reasonCode);
    }
  });

  test("destination URL & UTM readiness parser strips credentials, PII, @handles, and blocks unsafe hosts", () => {
    const ready = inspectContentAttributionReadiness({
      cta: "Shop now https://example.org/launch?utm_source=yt&utm_medium=social&utm_campaign=q4&utm_content=vid1",
    });
    assert.equal(ready.readinessStatus, "READY");
    assert.deepEqual(ready.missingUtmFields, []);
    assert.equal(ready.sanitizedLinks[0].origin, "https://example.org");

    const redacted = inspectContentAttributionReadiness({
      cta: "Visit https://user:pw@example.org/profile/@demo_user?email=lead@example.org&token=secret_abc&utm_source=yt",
      body: "Local test http://127.0.0.1:8080/internal and https://169.254.169.254/latest/meta-data",
    });
    assert.equal(redacted.readinessStatus, "PARTIAL");
    assert.equal(redacted.hadSensitiveDataRedacted, true);
    assert.equal(redacted.rejectedUnsafeUrlCount, 2);
    assert.equal(redacted.sanitizedLinks.length, 1);
    assert.equal(redacted.sanitizedLinks[0].origin, "https://example.org");
    assert.equal(redacted.sanitizedLinks[0].pathSummary, "/profile/[redacted]");
    assert.ok(!JSON.stringify(redacted).includes("secret_abc"));
    assert.ok(!JSON.stringify(redacted).includes("lead@example.org"));
    assert.ok(!JSON.stringify(redacted).includes("@demo_user"));
    assert.ok(!JSON.stringify(redacted).includes("169.254.169.254"));

    const httpOnly = inspectContentAttributionReadiness({
      cta: "Read http://example.org/blog?utm_source=blog&utm_medium=post&utm_campaign=c1&utm_content=id1",
    });
    assert.equal(httpOnly.readinessStatus, "MISSING_UTM");

    const none = inspectContentAttributionReadiness({
      cta: "Subscribe on YouTube!",
      body: "Contact hello@example.org or javascript:alert(1)",
    });
    assert.equal(none.readinessStatus, "NO_DESTINATION_URL");
  });

  test("buildTrackedAttributionUrl enforces HTTPS public destinations, rejects PII/SSRF, and appends canonical UTMs", () => {
    const valid = buildTrackedAttributionUrl({
      destinationUrl: "https://example.com/offer?ref=nav#top",
      utmSource: "youtube",
      utmMedium: "organic-social",
      utmCampaign: "spring-launch",
      utmContent: "scene-hook-a",
      utmTerm: "demo",
    });
    assert.equal(valid.sanitizedOrigin, "https://example.com");
    assert.ok(valid.url.includes("utm_source=youtube"));
    assert.ok(valid.url.includes("utm_content=scene-hook-a"));
    assert.ok(valid.url.includes("utm_term=demo"));
    assert.ok(!valid.url.includes("#top"));

    assert.throws(() =>
      buildTrackedAttributionUrl({
        destinationUrl: "http://example.com/offer",
        utmSource: "youtube",
        utmMedium: "social",
        utmCampaign: "q1",
        utmContent: "c1",
      }),
    );
    assert.throws(() =>
      buildTrackedAttributionUrl({
        destinationUrl: "https://127.0.0.1/admin",
        utmSource: "youtube",
        utmMedium: "social",
        utmCampaign: "q1",
        utmContent: "c1",
      }),
    );
    assert.throws(() =>
      buildTrackedAttributionUrl({
        destinationUrl: "https://alice:secret@example.com/offer",
        utmSource: "youtube",
        utmMedium: "social",
        utmCampaign: "q1",
        utmContent: "c1",
      }),
    );
    assert.throws(() =>
      buildTrackedAttributionUrl({
        destinationUrl: "https://example.com/offer?email=a@b.com",
        utmSource: "youtube",
        utmMedium: "social",
        utmCampaign: "q1",
        utmContent: "c1",
      }),
    );
  });

  test("future CRM contract enforces tenant isolation, causal ordering, confirmed status, and integer minor-unit revenue reconciliation", () => {
    const publishedAt = new Date("2026-12-10T10:00:00.000Z");
    const candidates = [
      {
        id: "content-alpha-1",
        organizationId: "org-alpha",
        confirmedAt: publishedAt,
        providerPostIds: ["yt-post-1"],
      },
      {
        id: "content-alpha-draft",
        organizationId: "org-alpha",
        confirmedAt: null,
        providerPostIds: [],
      },
      {
        id: "content-beta-1",
        organizationId: "org-beta",
        confirmedAt: publishedAt,
        providerPostIds: ["yt-post-beta"],
      },
    ];

    assert.deepEqual(
      matchCrmTouchpointToContent(
        {
          organizationId: "org-alpha",
          provider: "HUBSPOT",
          externalEventId: "evt-1",
          stage: "CONVERSION",
          occurredAt: new Date("2026-12-11T09:00:00.000Z"),
          currency: "USD",
          amountMinorUnits: 10000,
          utmContent: "content-alpha-1",
        },
        candidates,
      ),
      { matched: true, matchedBy: "utmContent", contentId: "content-alpha-1" },
    );

    // Cross-tenant match denied
    assert.deepEqual(
      matchCrmTouchpointToContent(
        {
          organizationId: "org-alpha",
          provider: "SALESFORCE",
          externalEventId: "evt-2",
          stage: "REVENUE",
          occurredAt: new Date("2026-12-11T09:00:00.000Z"),
          currency: "USD",
          amountMinorUnits: 5000,
          contentId: "content-beta-1",
        },
        candidates,
      ),
      { matched: false, reason: "TENANT_MISMATCH" },
    );

    // Unconfirmed post denied
    assert.deepEqual(
      matchCrmTouchpointToContent(
        {
          organizationId: "org-alpha",
          provider: "PIPEDRIVE",
          externalEventId: "evt-3",
          stage: "LEAD",
          occurredAt: new Date("2026-12-11T09:00:00.000Z"),
          currency: "USD",
          amountMinorUnits: 0,
          contentId: "content-alpha-draft",
        },
        candidates,
      ),
      { matched: false, reason: "UNCONFIRMED_PUBLICATION" },
    );

    // Conversion occurring before publication rejected as invalid causal order
    assert.deepEqual(
      matchCrmTouchpointToContent(
        {
          organizationId: "org-alpha",
          provider: "WEBHOOK_CRM",
          externalEventId: "evt-4",
          stage: "CONVERSION",
          occurredAt: new Date("2026-12-09T23:59:59.000Z"),
          currency: "USD",
          amountMinorUnits: 1000,
          providerPostId: "yt-post-1",
        },
        candidates,
      ),
      { matched: false, reason: "INVALID_CAUSAL_ORDER" },
    );

    // Linear minor-unit allocation distributes exact remainder without float drift
    const linear = allocateMultiTouchRevenue({
      totalMinorUnits: 1000,
      currency: "INR",
      model: "LINEAR",
      orderedTouchContentIds: ["c1", "c2", "c3"],
    });
    assert.deepEqual(
      linear.map((x) => x.allocatedMinorUnits),
      [334, 333, 333],
    );
    assert.equal(
      linear.reduce((sum, x) => sum + x.allocatedMinorUnits, 0),
      1000,
    );
  });

  test("CSV report export neutralizes CWE-1236 formula injection, handles Unicode/multiline values, and blocks forbidden PII fields", () => {
    const baseInput = {
      readOnly: true,
      scope: "workspace-attribution",
      generatedAt: "2026-12-18T08:00:00.000Z",
      role: "OWNER",
      window: { startDate: null, endDate: null },
      campaignFilter: { id: null, name: null },
      readinessFilter: "ALL",
      coverage: {
        totalMatchingItems: 1,
        scannedItems: 1,
        truncated: false,
        scanLimit: 5000,
      },
      stages: buildAttributionStages({
        contentCreated: 1,
        approvedContent: 1,
        succeededRenders: 1,
        preparedIntents: 1,
        confirmedPublications: 1,
      }),
      readinessSummary: {
        total: 1,
        ready: 1,
        partial: 0,
        missingUtm: 0,
        noDestinationUrl: 0,
        confirmedPublications: 1,
        rejectedUnsafeUrlCount: 0,
      },
      items: {
        loadedCount: 1,
        totalCount: 1,
        nextCursor: null,
        rows: [
          {
            id: "row-1",
            title: "=cmd|' /C calc'!A0, \"launch\"\nHindi: हिंदी",
            platform: "YOUTUBE",
            status: "APPROVED",
            campaignName: "  +SUM(A1:A2)",
            createdAt: "2026-12-10T00:00:00.000Z",
            confirmedPublicationCount: 1,
            latestConfirmedAt: "2026-12-11T00:00:00.000Z",
            readinessStatus: "READY" as const,
            sanitizedOrigins: ["https://example.org"],
            utmFieldsPresent: [
              "utm_source",
              "utm_medium",
              "utm_campaign",
              "utm_content",
            ],
            missingUtmFields: [],
            downstreamStagesAvailable: false,
          },
        ],
      },
    };

    const csv = serializeAttributionCsvReport(baseInput);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(
      csv.includes('"\'=cmd|\' /C calc\'!A0, ""launch""\nHindi: हिंदी"'),
    );
    assert.ok(csv.includes("campaign='  +SUM(A1:A2)") === false);
    assert.ok(csv.includes("Hindi: हिंदी"));

    assert.throws(() =>
      serializeAttributionCsvReport({
        ...baseInput,
        items: {
          ...baseInput.items,
          rows: [
            {
              ...baseInput.items.rows[0],
              email: "leak@example.org",
            } as unknown as (typeof baseInput.items.rows)[0],
          ],
        },
      }),
    );

    assert.deepEqual(
      findForbiddenAttributionFields({
        ok: true,
        crmContract: ATTRIBUTION_CRM_CONTRACT,
      }),
      [],
    );
  });

  describe("PostgreSQL AttributionService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: AttributionService;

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
      prisma = new PrismaClient({ datasources: { db: { url: connUrl } } });
      await prisma.$connect();
      service = new AttributionService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((r) => setTimeout(r, 100));
      await socketServer?.stop();
      await new Promise((r) => setTimeout(r, 50));
      await pg?.close();
    });

    test("aggregates confirmed vs scheduled publications, enforces campaign tenant isolation, redacts sensitive URLs, and handles filtered cursors", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Attr Unit User",
          email: "attr-unit@example.test",
          passwordHash: "scrypt:unit:attr",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Attribution Alpha" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Attribution Beta" },
      });

      const campAlpha = await prisma.campaign.create({
        data: {
          organizationId: orgAlpha.id,
          name: "Alpha Funnel Campaign",
          goal: "Pipeline",
          audience: "Founders",
        },
      });
      const campBeta = await prisma.campaign.create({
        data: {
          organizationId: orgBeta.id,
          name: "Beta Secret Campaign",
          goal: "Launch",
          audience: "Ops",
        },
      });

      const connAlpha = await prisma.socialConnection.create({
        data: {
          organizationId: orgAlpha.id,
          provider: "YOUTUBE",
          externalAccountId: "yt-attr-alpha",
          accountLabel: "Alpha YT",
          scopes: ["upload"],
          accessTokenCiphertext: "enc-access-alpha",
        },
      });

      // Content 1: READY UTM + CONFIRMED publication attempt
      const c1 = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: campAlpha.id,
          title: "Ready Attribution Post",
          platform: "YOUTUBE",
          format: "SHORT",
          status: "APPROVED",
          cta: "https://example.org/demo?utm_source=youtube&utm_medium=short&utm_campaign=alpha&utm_content=c1",
          createdBy: user.id,
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: c1.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: `render-${randomUUID()}`,
          requestHash: "hash-r1",
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
          completedAt: new Date("2026-12-05T11:00:00.000Z"),
        },
      });
      const intent1 = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: c1.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: { cta: c1.cta },
          requestKey: `intent-${randomUUID()}`,
          requestHash: "hash-i1",
          createdBy: user.id,
          createdAt: new Date("2026-12-05T11:30:00.000Z"),
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: intent1.id,
          connectionId: connAlpha.id,
          contentId: c1.id,
          contentRevision: 1,
          requestKey: `attempt-${randomUUID()}`,
          requestHash: "hash-a1",
          status: "CONFIRMED",
          providerPostId: "yt-video-1",
          completedAt: new Date("2026-12-06T12:00:00.000Z"),
        },
      });

      // Content 2: PARTIAL UTM with sensitive query param & handle + only SCHEDULED (never confirmed!)
      const c2 = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          campaignId: campAlpha.id,
          title: "Scheduled Partial Post",
          platform: "YOUTUBE",
          format: "SHORT",
          status: "APPROVED",
          cta: "https://example.org/profile/@demo_user?email=secret@example.org&token=raw_tok_123&utm_source=youtube",
          createdBy: user.id,
          createdAt: new Date("2026-12-06T10:00:00.000Z"),
        },
      });
      const intent2 = await prisma.publicationIntent.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: c2.id,
          contentRevision: 1,
          platform: "YOUTUBE",
          snapshot: {},
          requestKey: `intent-${randomUUID()}`,
          requestHash: "hash-i2",
          createdBy: user.id,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: orgAlpha.id,
          intentId: intent2.id,
          connectionId: connAlpha.id,
          actorId: user.id,
          requestKey: `sched-${randomUUID()}`,
          dueAt: new Date("2026-12-20T10:00:00.000Z"),
          status: "SCHEDULED",
        },
      });

      // Foreign Beta content must never leak
      const cBeta = await prisma.contentItem.create({
        data: {
          organizationId: orgBeta.id,
          campaignId: campBeta.id,
          title: "Beta Confidential Content",
          platform: "YOUTUBE",
          format: "LONG",
          status: "APPROVED",
          cta: "https://beta.example/private?utm_source=yt",
          createdBy: user.id,
        },
      });

      const overview = await service.getOverview(orgAlpha.id, {});
      assert.equal(overview.internalSummary.contentCreated, 2);
      assert.equal(overview.internalSummary.confirmedPublications, 1);
      assert.equal(overview.stages[0].value, 1);
      assert.equal(overview.stages[1].value, null);
      assert.equal(overview.readinessSummary.ready, 1);
      assert.equal(overview.readinessSummary.partial, 1);
      assert.equal(overview.readinessSummary.redactedItemCount, 1);
      assert.ok(!JSON.stringify(overview).includes("raw_tok_123"));
      assert.ok(!JSON.stringify(overview).includes("secret@example.org"));
      assert.ok(!JSON.stringify(overview).includes("@demo_user"));
      assert.ok(!JSON.stringify(overview).includes("Beta"));

      // Cross-tenant campaign/content filters rejected with NotFoundException
      await assert.rejects(() =>
        service.getOverview(orgAlpha.id, { campaignId: campBeta.id }),
      );
      await assert.rejects(() =>
        service.previewUtmUrl(orgAlpha.id, {
          destinationUrl: "https://example.org/x",
          utmSource: "yt",
          utmMedium: "social",
          utmCampaign: "a",
          utmContent: "b",
          contentId: cBeta.id,
        }),
      );

      // Filtered items + foreign cursor returning empty without leaking Beta ID
      const partialOnly = await service.getItems(orgAlpha.id, {
        readiness: "PARTIAL",
      });
      assert.equal(partialOnly.totalCount, 1);
      assert.equal(partialOnly.items[0].id, c2.id);
      assert.equal(partialOnly.items[0].hadSensitiveDataRedacted, true);
      assert.equal(partialOnly.items[0].confirmedPublicationCount, 0);

      const foreignCursor = await service.getItems(orgAlpha.id, {
        cursor: cBeta.id,
      });
      assert.equal(foreignCursor.items.length, 0);
      assert.equal(foreignCursor.nextCursor, null);
    });
  });
});
