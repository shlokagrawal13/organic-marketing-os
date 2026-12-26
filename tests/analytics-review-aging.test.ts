import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ANALYTICS_REVIEW_QUEUE_DEFINITION,
  analyticsReviewQueueQuerySchema,
  classifyReviewQueueAgeBucket,
  classifyReviewQueueBucket,
  findForbiddenReviewQueueFields,
  getElapsedUtcCalendarDays,
  getUtcDayBounds,
  validateReviewQueueResponse,
} from "../packages/core/analytics-review-queue";
import {
  AnalyticsReviewQueueService,
  ReviewQueueCursorCodec,
} from "../apps/api/src/analytics-review-queue";
import { BadRequestException } from "@nestjs/common";
import { performance } from "node:perf_hooks";

describe("Review Queue waiting time & triage (pure contracts)", () => {
  test("computes whole elapsed UTC calendar days and age buckets at exact midnight boundaries", () => {
    const asOf = new Date("2026-12-27T00:00:00.000Z");
    assert.equal(getUtcDayBounds(asOf).utcDay, "2026-12-27");
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-27T00:00:00.000Z", asOf),
      0,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-27T00:00:00.000Z", asOf),
      "TODAY",
    );
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-26T23:59:59.999Z", asOf),
      1,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-26T23:59:59.999Z", asOf),
      "DAYS_1_2",
    );
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-25T00:00:00.000Z", asOf),
      2,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-25T00:00:00.000Z", asOf),
      "DAYS_1_2",
    );
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-24T23:59:59.999Z", asOf),
      3,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-24T23:59:59.999Z", asOf),
      "DAYS_3_6",
    );
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-21T00:00:00.000Z", asOf),
      6,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-21T00:00:00.000Z", asOf),
      "DAYS_3_6",
    );
    assert.equal(
      getElapsedUtcCalendarDays("2026-12-20T23:59:59.999Z", asOf),
      7,
    );
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-20T23:59:59.999Z", asOf),
      "DAYS_7_PLUS",
    );
    assert.equal(classifyReviewQueueAgeBucket(null, asOf), "UNKNOWN");
    assert.equal(
      classifyReviewQueueAgeBucket("2026-12-27T00:00:00.001Z", asOf),
      "UNKNOWN",
    );
    assert.equal(classifyReviewQueueBucket(null, asOf), "UNSCHEDULED");
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({ ageBucket: "BAD" }).success,
      false,
    );
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({ sort: "BAD" }).success,
      false,
    );
    assert.match(
      ANALYTICS_REVIEW_QUEUE_DEFINITION.ageGroupRule,
      /not SLA breaches/i,
    );
  });

  test("cursor codec binds ageBucket and sort order and rejects mismatched tokens", () => {
    const codec = new ReviewQueueCursorCodec("aging-secret");
    const id = randomUUID();
    const now = Date.parse("2026-12-27T10:00:00.000Z");
    const tok = codec.encode(
      {
        organizationId: "org-a",
        filterHash: "fh-1",
        utcDay: "2026-12-27",
        bucket: "ALL",
        ageBucket: "DAYS_7_PLUS",
        sort: "REQUESTED_ASC",
        plannedAt: null,
        reviewRequestedAt: "2026-12-10T00:00:00.000Z",
        id,
      },
      now,
      60_000,
    );
    const decoded = codec.decode(
      tok,
      "org-a",
      "fh-1",
      "2026-12-27",
      "ALL",
      now + 1000,
      "DAYS_7_PLUS",
      "REQUESTED_ASC",
    );
    assert.equal(decoded.reviewRequestedAt, "2026-12-10T00:00:00.000Z");
    assert.throws(
      () =>
        codec.decode(
          tok,
          "org-a",
          "fh-1",
          "2026-12-27",
          "ALL",
          now + 1000,
          "TODAY",
          "REQUESTED_ASC",
        ),
      BadRequestException,
    );
    assert.throws(
      () =>
        codec.decode(
          tok,
          "org-a",
          "fh-1",
          "2026-12-27",
          "ALL",
          now + 1000,
          "DAYS_7_PLUS",
          "PLANNED_ASC",
        ),
      BadRequestException,
    );
  });
});

describe("Review Queue waiting time & triage (PGlite contract & benchmark)", () => {
  let pg: PGlite;
  let socketServer: PGLiteSocketServer;
  let prisma: PrismaClient;
  let service: AnalyticsReviewQueueService;
  let currentTime = new Date("2026-12-27T12:00:00.000Z");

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
    service = new AnalyticsReviewQueueService(prisma as any);
    service.setClockForTesting(() => new Date(currentTime.getTime()));
  });

  after(async () => {
    await prisma?.$disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await socketServer?.stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await pg?.close();
  });

  test("matches only exact org/contentId/numeric revision content.review_requested <= asOfUtc, computes ageCounts & REQUESTED_ASC sort, and rejects fabricated wait times", async () => {
    currentTime = new Date("2026-12-27T12:00:00.000Z");
    const actorUser = await prisma.user.create({
      data: {
        name: "Aging Actor",
        email: `aging-secret-${randomUUID()}@example.test`,
        passwordHash: "scrypt:test",
        verifiedAt: new Date(),
      },
    });
    const orgA = await prisma.organization.create({
      data: { name: "Aging Org A" },
    });
    const orgB = await prisma.organization.create({
      data: { name: "Aging Org B" },
    });

    const mkItem = (title: string, revision: number, plannedAt: Date | null) =>
      prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          title,
          platform: "YouTube",
          format: "Text",
          status: "REVIEW",
          revision,
          plannedAt,
          createdBy: actorUser.id,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      });

    const itemToday = await mkItem(
      "Today item",
      1,
      new Date("2026-12-28T00:00:00.000Z"),
    );
    const item1to2 = await mkItem(
      "1-2d re-requested item",
      1,
      new Date("2026-12-28T00:00:00.000Z"),
    );
    const item3to6 = await mkItem(
      "3-6d item",
      2,
      new Date("2026-12-28T00:00:00.000Z"),
    );
    const item7plus = await mkItem(
      "7+d item",
      1,
      new Date("2026-12-28T00:00:00.000Z"),
    );
    const itemUnknown = await mkItem(
      "Unknown invalid-audit item",
      2,
      new Date("2026-12-26T00:00:00.000Z"),
    );

    const mkAudit = (data: {
      organizationId: string;
      action: string;
      entityId: string;
      detail: any;
      createdAt: Date;
      id?: string;
    }) =>
      prisma.auditLog.create({
        data: {
          ...(data.id ? { id: data.id } : {}),
          organizationId: data.organizationId,
          actorId: actorUser.id,
          action: data.action,
          entityId: data.entityId,
          detail: data.detail,
          createdAt: data.createdAt,
        },
      });

    // TODAY (0 days)
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemToday.id,
      detail: { revision: 1, feedback: "PRIVATE_AUDIT_COMMENT_1" },
      createdAt: new Date("2026-12-27T00:00:00.000Z"),
    });

    // Same-revision repeat request: older 7+d request followed by reject + newer 1d request (must pick newer 2026-12-26T23:59:59.999Z!)
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: item1to2.id,
      detail: { revision: 1 },
      createdAt: new Date("2026-12-10T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.rejected",
      entityId: item1to2.id,
      detail: { revision: 1, feedback: "PRIVATE_REJECTION_FEEDBACK" },
      createdAt: new Date("2026-12-11T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: item1to2.id,
      detail: { revision: 1 },
      createdAt: new Date("2026-12-26T23:59:59.999Z"),
    });

    // 3-6 days (2026-12-24T23:59:59.999Z = 3 whole UTC days before 2026-12-27)
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: item3to6.id,
      detail: { revision: 2 },
      createdAt: new Date("2026-12-24T23:59:59.999Z"),
    });

    // 7+ days (2026-12-20T23:59:59.999Z = 7 whole UTC days before 2026-12-27)
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: item7plus.id,
      detail: { revision: 1 },
      createdAt: new Date("2026-12-20T23:59:59.999Z"),
    });

    // Invalid audit rows for itemUnknown (rev 2): none of these may fabricate a wait time!
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: 1 }, // wrong revision
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: "2" }, // string revision
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: 2.5 }, // float revision
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: true }, // boolean revision
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: ["not-an-object"], // malformed JSON array
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgB.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: 2 }, // foreign org
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: itemUnknown.id,
      detail: { revision: 2 }, // future timestamp > asOfUtc
      createdAt: new Date("2026-12-27T12:00:00.001Z"),
    });
    await mkAudit({
      organizationId: orgA.id,
      action: "content.edited",
      entityId: itemUnknown.id,
      detail: { revision: 2 }, // unrelated action
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });

    const res = (await service.getReviewQueue(orgA.id, {
      sort: "REQUESTED_ASC",
    })) as any;

    assert.deepEqual(res.ageCounts, {
      all: 5,
      today: 1,
      days1To2: 1,
      days3To6: 1,
      days7Plus: 1,
      unknown: 1,
    });
    assert.deepEqual(
      res.items.map((r: any) => [r.id, r.ageBucket, r.waitDaysUtc]),
      [
        [item7plus.id, "DAYS_7_PLUS", 7],
        [item3to6.id, "DAYS_3_6", 3],
        [item1to2.id, "DAYS_1_2", 1],
        [itemToday.id, "TODAY", 0],
        [itemUnknown.id, "UNKNOWN", null],
      ],
    );
    assert.equal(res.items[4].reviewRequestedAt, null);
    assert.deepEqual(findForbiddenReviewQueueFields(res), []);
    const serialized = JSON.stringify(res);
    assert.equal(serialized.includes(actorUser.id), false);
    assert.equal(serialized.includes("PRIVATE_AUDIT_COMMENT_1"), false);
    assert.equal(serialized.includes("PRIVATE_REJECTION_FEEDBACK"), false);
    assert.equal(serialized.includes("aging-secret-"), false);
    assert.equal(
      validateReviewQueueResponse(res, {
        organizationId: orgA.id,
        startDate: null,
        endDate: null,
        campaignId: null,
        bucket: "ALL",
        ageBucket: "ALL",
        sort: "REQUESTED_ASC",
        take: 25,
      }).ok,
      true,
    );

    // ageCounts must reflect selected planned bucket (OVERDUE_PLAN has only itemUnknown)
    const overdueOnly = await service.getReviewQueue(orgA.id, {
      bucket: "OVERDUE_PLAN",
    });
    assert.deepEqual(overdueOnly.ageCounts, {
      all: 1,
      today: 0,
      days1To2: 0,
      days3To6: 0,
      days7Plus: 0,
      unknown: 1,
    });
    assert.equal(overdueOnly.selectedBucketTotal, 1);
    assert.equal(overdueOnly.selectedAgeTotal, 1);

    // Age filter restricts rows while keeping ageCounts for the selected planned bucket
    const onlyUnknown = await service.getReviewQueue(orgA.id, {
      bucket: "ALL",
      ageBucket: "UNKNOWN",
      sort: "REQUESTED_ASC",
    });
    assert.equal(onlyUnknown.ageCounts.all, 5);
    assert.equal(onlyUnknown.selectedAgeTotal, 1);
    assert.deepEqual(
      onlyUnknown.items.map((r) => r.id),
      [itemUnknown.id],
    );

    // Same-millisecond tie-break across two valid AuditLog rows is deterministic (id DESC)
    const tieContent = await mkItem("Tie audit item", 1, null);
    await mkAudit({
      id: "00000000-0000-4000-8000-000000000001",
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: tieContent.id,
      detail: { revision: 1 },
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
    });
    await mkAudit({
      id: "00000000-0000-4000-8000-000000000002",
      organizationId: orgA.id,
      action: "content.review_requested",
      entityId: tieContent.id,
      detail: { revision: 1 },
      createdAt: new Date("2026-12-25T10:00:00.000Z"),
    });

    // Validator rejects tampered waitDaysUtc, future reviewRequestedAt, wrong ageCounts, and bad REQUESTED_ASC ordering
    assert.equal(
      validateReviewQueueResponse(
        {
          ...res,
          items: [{ ...res.items[0], waitDaysUtc: 999 }],
        },
        {
          organizationId: orgA.id,
          startDate: null,
          endDate: null,
          campaignId: null,
          bucket: "ALL",
          ageBucket: "ALL",
          sort: "REQUESTED_ASC",
          take: 25,
        },
      ).ok,
      false,
    );
    assert.equal(
      validateReviewQueueResponse(
        {
          ...res,
          items: [...res.items].reverse(),
        },
        {
          organizationId: orgA.id,
          startDate: null,
          endDate: null,
          campaignId: null,
          bucket: "ALL",
          ageBucket: "ALL",
          sort: "REQUESTED_ASC",
          take: 25,
        },
      ).ok,
      false,
    );
    assert.equal(
      validateReviewQueueResponse(
        {
          ...res,
          items: [
            {
              ...res.items[0],
              reviewRequestedAt: "2026-12-28T00:00:00.000Z",
            },
            ...res.items.slice(1),
          ],
        },
        {
          organizationId: orgA.id,
          startDate: null,
          endDate: null,
          campaignId: null,
          bucket: "ALL",
          ageBucket: "ALL",
          sort: "REQUESTED_ASC",
          take: 25,
        },
      ).ok,
      false,
    );

    // Return to DRAFT immediately removes item from queue
    await prisma.contentItem.update({
      where: { id: item7plus.id },
      data: { status: "DRAFT" },
    });
    const afterDraft = await service.getReviewQueue(orgA.id, {});
    assert.equal(afterDraft.counts.all, 5); // 5 remaining (tieContent added, item7plus moved to DRAFT)
    assert.equal(afterDraft.ageCounts.days7Plus, 0);

    // UTC midnight rollover to 2026-12-28T00:00:00.000Z:
    // itemToday (2026-12-27T00:00:00Z) -> 1d; item1to2 (2026-12-26T23:59:59.999Z) -> 2d;
    // itemUnknown's 2026-12-27T12:00:00.001Z row is no longer in the future -> 1d;
    // tieContent (2026-12-25) -> 3d; item3to6 (2026-12-24) -> 4d.
    currentTime = new Date("2026-12-28T00:00:00.000Z");
    const afterMidnight = await service.getReviewQueue(orgA.id, {});
    assert.equal(afterMidnight.asOfUtcDay, "2026-12-28");
    assert.equal(afterMidnight.ageCounts.today, 0);
    assert.equal(afterMidnight.ageCounts.days1To2, 3);
    assert.equal(afterMidnight.ageCounts.days3To6, 2);
    assert.equal(afterMidnight.ageCounts.unknown, 0);
    // Add an item with zero audit rows to confirm UNKNOWN stays unknown after rollover.
    const noAuditItem = await mkItem("Zero audit item", 1, null);
    const afterNoAudit = await service.getReviewQueue(orgA.id, {
      ageBucket: "UNKNOWN",
    });
    assert.equal(afterNoAudit.ageCounts.unknown, 1);
    assert.deepEqual(
      afterNoAudit.items.map((r) => r.id),
      [noAuditItem.id],
    );
  });

  test("benchmark: pages >100 tied items with multi-revision and unrelated AuditLog history in both PLANNED_ASC and REQUESTED_ASC", async () => {
    currentTime = new Date("2026-12-27T12:00:00.000Z");
    const owner = await prisma.user.create({
      data: {
        name: "Aging Bench",
        email: `aging-bench-${randomUUID()}@example.test`,
        passwordHash: "scrypt:bench",
        verifiedAt: new Date(),
      },
    });
    const org = await prisma.organization.create({
      data: { name: "Aging Bench 120" },
    });
    const tiedPlan = new Date("2026-12-26T09:00:00.000Z");
    const tiedReq = new Date("2026-12-22T09:00:00.000Z");

    const itemsData = Array.from({ length: 120 }, (_, i) => ({
      id: `20000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      organizationId: org.id,
      title: `Bench Item ${i + 1}`,
      platform: "YouTube",
      format: "Video",
      status: "REVIEW" as const,
      revision: (i % 3) + 1,
      plannedAt: i < 90 ? tiedPlan : null,
      createdBy: owner.id,
      createdAt: new Date(Date.parse("2026-12-01T00:00:00.000Z") + i * 1000),
    }));
    await prisma.contentItem.createMany({ data: itemsData });

    const auditsData: any[] = [];
    for (let i = 0; i < 120; i += 1) {
      const it = itemsData[i]!;
      // Unrelated + older-revision noise
      auditsData.push({
        organizationId: org.id,
        actorId: owner.id,
        action: "content.edited",
        entityId: it.id,
        detail: { revision: it.revision },
        createdAt: new Date("2026-12-10T00:00:00.000Z"),
      });
      if (it.revision > 1) {
        auditsData.push({
          organizationId: org.id,
          actorId: owner.id,
          action: "content.review_requested",
          entityId: it.id,
          detail: { revision: it.revision - 1 },
          createdAt: new Date("2026-12-15T00:00:00.000Z"),
        });
      }
      // 80 items have matching current-revision request (all tied timestamp); 40 stay UNKNOWN
      if (i < 80) {
        auditsData.push({
          organizationId: org.id,
          actorId: owner.id,
          action: "content.review_requested",
          entityId: it.id,
          detail: { revision: it.revision },
          createdAt: tiedReq,
        });
      }
    }
    await prisma.auditLog.createMany({ data: auditsData });

    const results: Record<
      string,
      { pages: number; totalMs: number; avgRawQueriesPerPage: number }
    > = {};
    for (const sort of ["PLANNED_ASC", "REQUESTED_ASC"] as const) {
      const seen = new Set<string>();
      let cursor: string | undefined;
      let pages = 0;
      let rawQueryCalls = 0;
      const countedDb = {
        $transaction: (fn: any, opts: any) =>
          prisma.$transaction(async (tx) => {
            const txWrap = {
              campaign: tx.campaign,
              $executeRaw: (...args: any[]) => (tx.$executeRaw as any)(...args),
              $queryRaw: (...args: any[]) => {
                rawQueryCalls += 1;
                return (tx.$queryRaw as any)(...args);
              },
            };
            return fn(txWrap);
          }, opts),
      };
      const benchService = new AnalyticsReviewQueueService(countedDb as any);
      benchService.setClockForTesting(() => new Date(currentTime.getTime()));
      const tStart = performance.now();
      do {
        const page = await benchService.getReviewQueue(org.id, {
          sort,
          take: "25",
          ...(cursor ? { cursor } : {}),
        });
        assert.equal(page.counts.all, 120);
        assert.equal(page.ageCounts.days3To6, 80);
        assert.equal(page.ageCounts.unknown, 40);
        for (const row of page.items) {
          assert.equal(seen.has(row.id), false);
          seen.add(row.id);
        }
        if (sort === "REQUESTED_ASC" && pages < 3) {
          assert.ok(page.items.every((r) => r.reviewRequestedAt !== null));
        }
        cursor = page.nextCursor ?? undefined;
        pages += 1;
      } while (cursor && pages < 10);
      assert.equal(seen.size, 120);
      assert.equal(pages, 5);
      results[sort] = {
        pages,
        totalMs: Number((performance.now() - tStart).toFixed(1)),
        avgRawQueriesPerPage: rawQueryCalls / pages,
      };
    }
    console.info(
      `[analytics-review-aging-pglite-benchmark] items=120 audits=${auditsData.length} ${JSON.stringify(results)}`,
    );
  });
});
