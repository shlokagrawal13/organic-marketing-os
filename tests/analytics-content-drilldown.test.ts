import {
  validateContentOutcomeItemsResponse,
  validateContentItemOutcomesDetailResponse,
  type SelectedOutcomeGroup,
} from "../apps/web/app/analytics-content-helpers";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  AnalyticsContentService,
  ContentOutcomeCursorCodec,
} from "../apps/api/src/analytics-content";
import { findForbiddenContentOutcomeFields } from "../packages/core/analytics-content";

describe("Milestone B — Signed Cursor Codec", () => {
  test("binds cursor to workspace, filter hash, and expiration, and rejects tampering", () => {
    const codec = new ContentOutcomeCursorCodec(
      "test-cursor-secret-32-chars-min!",
    );
    const orgA = randomUUID();
    const orgB = randomUUID();
    const id = randomUUID();
    const now = 1_700_000_000_000;

    const token = codec.encode(
      {
        organizationId: orgA,
        filterHash: "hash-filter-1",
        id,
      },
      now,
      60_000,
    );

    const decoded = codec.decode(token, orgA, "hash-filter-1", now + 30_000);
    assert.equal(decoded.id, id);

    assert.throws(
      () => codec.decode(token, orgB, "hash-filter-1", now + 1000),
      BadRequestException,
    );
    assert.throws(
      () => codec.decode(token, orgA, "hash-filter-2", now + 1000),
      BadRequestException,
    );
    assert.throws(
      () => codec.decode(`${token}x`, orgA, "hash-filter-1", now + 1000),
      BadRequestException,
    );
    assert.throws(
      () => codec.decode(token, orgA, "hash-filter-1", now + 60_001),
      /expired/i,
    );
  });
});

describe("Milestone B — Group Items Pagination & Item Outcomes Detail (PGlite)", () => {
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
    prisma = new PrismaClient({ datasources: { db: { url: connUrl } } });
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

  test("pages >100 items deterministically with tied timestamps, enforces filter/org/expired cursors, reconciles with group totals, and enforces tenant/revision invariants on detail", async () => {
    const owner = await prisma.user.create({
      data: {
        name: "Drilldown Owner",
        email: `dd-owner-${randomUUID()}@example.test`,
        passwordHash: "scrypt:unit:owner",
        verifiedAt: new Date(),
      },
    });
    const orgA = await prisma.organization.create({
      data: { name: "DD Org Alpha" },
    });
    const orgB = await prisma.organization.create({
      data: { name: "DD Org Beta" },
    });
    const connA = await prisma.socialConnection.create({
      data: {
        organizationId: orgA.id,
        provider: "YOUTUBE",
        externalAccountId: `ext-a-${randomUUID()}`,
        accountLabel: "Alpha YT",
        scopes: ["youtube.upload"],
        accessTokenCiphertext: "enc:secret:token",
      },
    });
    const connB = await prisma.socialConnection.create({
      data: {
        organizationId: orgB.id,
        provider: "YOUTUBE",
        externalAccountId: `ext-b-${randomUUID()}`,
        accountLabel: "Beta YT",
        scopes: ["youtube.upload"],
        accessTokenCiphertext: "enc:secret:beta",
      },
    });

    const tiedTime = new Date("2026-12-04T12:00:00.000Z");
    const createdIds: string[] = [];
    for (let i = 0; i < 115; i += 1) {
      const item = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          title: `Bulk Video ${String(i + 1).padStart(3, "0")}`,
          platform: "YouTube",
          format: "Video",
          status: i % 3 === 0 ? "APPROVED" : "DRAFT",
          revision: i === 0 ? 2 : 1,
          hook: "PRIVATE_HOOK_MUST_NOT_LEAK",
          body: "PRIVATE_BODY_MUST_NOT_LEAK",
          createdBy: owner.id,
          createdAt:
            i < 40 ? tiedTime : new Date(tiedTime.getTime() - i * 1000),
        },
      });
      createdIds.push(item.id);
    }

    // Also add 1 blank/whitespace item and 1 literal UNKNOWN item
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Blank Platform Item",
        platform: "   ",
        format: "",
        status: "DRAFT",
        createdBy: owner.id,
        createdAt: tiedTime,
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Literal UNKNOWN Item",
        platform: "UNKNOWN",
        format: "Text",
        status: "DRAFT",
        createdBy: owner.id,
        createdAt: tiedTime,
      },
    });

    const startDate = "2026-12-01T00:00:00.000Z";
    const endDate = "2026-12-07T23:59:59.999Z";

    // Reconcile group total from Milestone A with Milestone B paginated walk
    const outcomes = await service.getOutcomes(orgA.id, { startDate, endDate });
    const ytGroup = outcomes.groups.find(
      (g) => g.platform === "YouTube" && g.format === "Video",
    );
    assert.equal(ytGroup?.current.total, 115);

    const group: SelectedOutcomeGroup = {
      platform: "YouTube",
      format: "Video",
      platformLabel: "YouTube",
      formatLabel: "Video",
      isUnknownPlatform: false,
      isUnknownFormat: false,
      period: "current",
      periodLabel: "Current",
      campaignId: "",
      campaignName: null,
      startDate,
      endDate,
      displayStartDate: startDate,
      displayEndDate: endDate,
    };
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await service.listGroupItems(orgA.id, {
        startDate,
        endDate,
        platform: "YouTube",
        format: "Video",
        period: "current",
        take: "50",
        ...(cursor ? { cursor } : {}),
      });
      const validPage = (data: unknown) =>
        validateContentOutcomeItemsResponse(data, {
          organizationId: orgA.id,
          group,
          status: null,
          take: 50,
        }).ok;
      assert.equal(validPage(page), true);
      for (const change of [
        { platform: "Other" },
        { createdAt: "2025-01-01T00:00:00.000Z" },
        { intentCount: 99 },
        { id: page.items[1].id },
        { title: {} },
      ]) {
        assert.equal(
          validPage({
            ...page,
            items: [{ ...page.items[0], ...change }, ...page.items.slice(1)],
          }),
          false,
        );
      }
      assert.equal(
        validateContentOutcomeItemsResponse(
          {
            ...page,
            filterContext: { ...page.filterContext, campaignId: orgB.id },
          },
          {
            organizationId: orgA.id,
            group: { ...group, campaignId: orgB.id },
            status: null,
            take: 50,
          },
        ).ok,
        false,
      );
      assert.equal(page.totalCount, 115);
      assert.equal(page.organizationId, orgA.id);
      assert.deepEqual(findForbiddenContentOutcomeFields(page), []);
      for (const row of page.items) {
        assert.equal(seen.has(row.id), false, "No duplicate rows across pages");
        seen.add(row.id);
      }
      if (pages === 0 && page.nextCursor) {
        // Cursor bound to filter — changing status rejects it
        await assert.rejects(
          () =>
            service.listGroupItems(orgA.id, {
              startDate,
              endDate,
              platform: "YouTube",
              format: "Video",
              status: "APPROVED",
              period: "current",
              take: "50",
              cursor: page.nextCursor!,
            }),
          BadRequestException,
        );
        // Cross-tenant cursor rejects it
        await assert.rejects(
          () =>
            service.listGroupItems(orgB.id, {
              startDate,
              endDate,
              platform: "YouTube",
              format: "Video",
              period: "current",
              take: "50",
              cursor: page.nextCursor!,
            }),
          BadRequestException,
        );
        // Expired cursor rejects it
        await assert.rejects(
          () =>
            service.listGroupItems(
              orgA.id,
              {
                startDate,
                endDate,
                platform: "YouTube",
                format: "Video",
                period: "current",
                take: "50",
                cursor: page.nextCursor!,
              },
              { nowMs: Date.now() + 20 * 60 * 1000 },
            ),
          /expired/i,
        );
      }
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);
    assert.equal(seen.size, 115);
    assert.equal(pages, 3);

    // Unknown filter isolates blank from literal UNKNOWN
    const blankPage = await service.listGroupItems(orgA.id, {
      startDate,
      endDate,
      unknownPlatform: "true",
      unknownFormat: "true",
      period: "current",
    });
    assert.equal(blankPage.totalCount, 1);
    assert.equal(blankPage.items[0].title, "Blank Platform Item");

    // Seed rich intents/attempts/schedules/renders on item[0] (revision 2)
    const targetId = createdIds[0];
    // 1. Current revision CONFIRMED
    const iConfirmed = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 2,
        platform: "YouTube",
        snapshot: { secret: "SNAP_SECRET" },
        requestKey: randomUUID(),
        requestHash: "rh-c",
        createdBy: owner.id,
      },
    });
    await prisma.publicationAttempt.create({
      data: {
        organizationId: orgA.id,
        intentId: iConfirmed.id,
        connectionId: connA.id,
        contentId: targetId,
        contentRevision: 2,
        requestKey: randomUUID(),
        requestHash: "ah-c",
        status: "CONFIRMED",
        providerRequestId: "prov-req-secret",
        providerPostId: "yt-post-secret",
        outcomeCode: "UPLOAD_COMPLETE",
        completedAt: new Date("2026-12-05T00:00:00.000Z"),
      },
    });
    // 2. Earlier revision REJECTED (failed) with raw URL outcomeCode that must sanitize to null
    const iFailed = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "rh-f",
        createdBy: owner.id,
      },
    });
    await prisma.publicationAttempt.create({
      data: {
        organizationId: orgA.id,
        intentId: iFailed.id,
        connectionId: connA.id,
        contentId: targetId,
        contentRevision: 1,
        requestKey: randomUUID(),
        requestHash: "ah-f",
        status: "REJECTED",
        outcomeCode: "https://leak.example.test/raw-error",
      },
    });
    // 3. Current revision UNKNOWN (uncertain)
    const iUncertain = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 2,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "rh-u",
        createdBy: owner.id,
      },
    });
    await prisma.publicationAttempt.create({
      data: {
        organizationId: orgA.id,
        intentId: iUncertain.id,
        connectionId: connA.id,
        contentId: targetId,
        contentRevision: 2,
        requestKey: randomUUID(),
        requestHash: "ah-u",
        status: "UNKNOWN",
        outcomeCode: "NETWORK_TIMEOUT",
      },
    });
    // 4. Current revision with cross-tenant / mismatched revision attempt & foreign schedule (excluded!)
    const iBadLink = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 2,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "rh-b",
        createdBy: owner.id,
      },
    });
    await prisma.publicationAttempt.create({
      data: {
        organizationId: orgB.id, // foreign org!
        intentId: iBadLink.id,
        connectionId: connB.id,
        contentId: targetId,
        contentRevision: 1, // mismatched revision!
        requestKey: randomUUID(),
        requestHash: "ah-b",
        status: "CONFIRMED",
        outcomeCode: "FOREIGN_LEAK_CODE",
      },
    });
    await prisma.publicationSchedule.create({
      data: {
        organizationId: orgB.id, // foreign org!
        intentId: iBadLink.id,
        connectionId: connB.id,
        actorId: owner.id,
        requestKey: randomUUID(),
        dueAt: new Date("2026-12-06T00:00:00.000Z"),
        status: "CONFIRMED",
      },
    });
    // 5. Anomalous future revision intent (contentRevision 9 > item.revision 2)
    await prisma.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 9,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "rh-anom",
        createdBy: owner.id,
      },
    });
    // 6. Succeeded render (must NOT count as published!)
    await prisma.renderJob.create({
      data: {
        organizationId: orgA.id,
        contentId: targetId,
        contentRevision: 2,
        actorId: owner.id,
        requestKey: randomUUID(),
        requestHash: "r-job",
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 1,
      },
    });

    const detail = await service.getItemOutcomes(orgA.id, targetId, {});
    const validDetail = (data: unknown) =>
      validateContentItemOutcomesDetailResponse(data, {
        organizationId: orgA.id,
        contentId: targetId,
        group,
      }).ok;
    assert.equal(validDetail(detail), true);
    for (const change of [
      { contentRevision: 3 },
      { id: detail.intents[1].id },
      { attemptOutcomeCode: "raw error" },
      { evidenceCategory: "INVALID" },
    ]) {
      assert.equal(
        validDetail({
          ...detail,
          intents: [
            { ...detail.intents[0], ...change },
            ...detail.intents.slice(1),
          ],
        }),
        false,
      );
    }
    assert.equal(
      validDetail({
        ...detail,
        publicationSummary: {
          ...detail.publicationSummary,
          currentRevision: null,
        },
      }),
      false,
    );
    assert.equal(
      validDetail({
        ...detail,
        renderSummary: { ...detail.renderSummary, succeeded: 999 },
      }),
      false,
    );
    assert.equal(detail.organizationId, orgA.id);
    assert.equal(detail.item.id, targetId);
    assert.equal(detail.item.revision, 2);
    assert.equal(detail.publicationSummary.currentRevision.confirmed, 1);
    assert.equal(detail.publicationSummary.currentRevision.uncertain, 1);
    assert.equal(detail.publicationSummary.currentRevision.absent, 1); // bad-link intent safely treated as absent!
    assert.equal(detail.publicationSummary.earlierRevisions.failed, 1);
    assert.equal(detail.dataQuality.inconsistentAttemptLinksExcluded, 1);
    assert.equal(detail.dataQuality.inconsistentScheduleLinksExcluded, 1);
    assert.equal(detail.dataQuality.anomalousRevisionCount, 1);
    assert.equal(detail.renderSummary.succeeded, 1);
    assert.equal(detail.renderSummary.currentRevisionSucceeded, 1);
    assert.deepEqual(findForbiddenContentOutcomeFields(detail), []);

    const rawDetail = JSON.stringify(detail);
    assert.equal(rawDetail.includes("PRIVATE_HOOK"), false);
    assert.equal(rawDetail.includes("SNAP_SECRET"), false);
    assert.equal(rawDetail.includes("prov-req-secret"), false);
    assert.equal(rawDetail.includes("yt-post-secret"), false);
    assert.equal(rawDetail.includes("FOREIGN_LEAK_CODE"), false);
    assert.equal(rawDetail.includes("leak.example.test"), false);
    assert.equal(rawDetail.includes("UPLOAD_COMPLETE"), true);

    // Cross-tenant & missing detail return indistinguishable 404
    await assert.rejects(
      () => service.getItemOutcomes(orgB.id, targetId, {}),
      NotFoundException,
    );
    await assert.rejects(
      () => service.getItemOutcomes(orgA.id, randomUUID(), {}),
      NotFoundException,
    );
  });
});
