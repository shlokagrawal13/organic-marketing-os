import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ANALYTICS_REVIEW_QUEUE_DEFINITION,
  analyticsReviewQueueQuerySchema,
  classifyReviewQueueBucket,
  findForbiddenReviewQueueFields,
  getUtcDayBounds,
  validateReviewQueueResponse,
} from "../packages/core/analytics-review-queue";
import {
  AnalyticsReviewQueueService,
  ReviewQueueCursorCodec,
} from "../apps/api/src/analytics-review-queue";

describe("Review Queue core contracts (UTC day boundaries, query schema, validation)", () => {
  test("classifies past, today (including earlier hours and midnight bounds), later, and null planned dates accurately", () => {
    const asOf = new Date("2026-12-26T15:30:00.000Z");
    const bounds = getUtcDayBounds(asOf);
    assert.equal(bounds.utcDay, "2026-12-26");
    assert.equal(bounds.dayStart.toISOString(), "2026-12-26T00:00:00.000Z");
    assert.equal(
      bounds.dayEndExclusive.toISOString(),
      "2026-12-27T00:00:00.000Z",
    );

    assert.equal(classifyReviewQueueBucket(null, asOf), "UNSCHEDULED");
    assert.equal(
      classifyReviewQueueBucket(new Date("2026-12-25T23:59:59.999Z"), asOf),
      "OVERDUE_PLAN",
    );
    assert.equal(
      classifyReviewQueueBucket(new Date("2026-12-26T00:00:00.000Z"), asOf),
      "DUE_TODAY",
    );
    // Earlier hours of today MUST stay DUE_TODAY, NOT OVERDUE_PLAN!
    assert.equal(
      classifyReviewQueueBucket(new Date("2026-12-26T08:00:00.000Z"), asOf),
      "DUE_TODAY",
    );
    assert.equal(
      classifyReviewQueueBucket(new Date("2026-12-26T23:59:59.999Z"), asOf),
      "DUE_TODAY",
    );
    assert.equal(
      classifyReviewQueueBucket(new Date("2026-12-27T00:00:00.000Z"), asOf),
      "LATER_PLAN",
    );
  });

  test("rejects organizationId in query string, inverted dates, unknown keys, and invalid take", () => {
    assert.equal(analyticsReviewQueueQuerySchema.safeParse({}).success, true);
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({
        organizationId: randomUUID(),
      }).success,
      false,
    );
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({
        startDate: "2026-12-10T00:00:00.000Z",
        endDate: "2026-12-01T00:00:00.000Z",
      }).success,
      false,
    );
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({ take: "101" }).success,
      false,
    );
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({ take: "0" }).success,
      false,
    );
    assert.equal(
      analyticsReviewQueueQuerySchema.safeParse({ bucket: "INVALID" }).success,
      false,
    );
    assert.match(ANALYTICS_REVIEW_QUEUE_DEFINITION.scopeNotice, /createdAt/i);
    assert.match(ANALYTICS_REVIEW_QUEUE_DEFINITION.honestyNotice, /internal/i);
  });

  test("cursor codec binds org, filterHash, utcDay, bucket, expiry, and rejects tampering", () => {
    const codec = new ReviewQueueCursorCodec("test-secret-key");
    const id = randomUUID();
    const now = Date.parse("2026-12-26T10:00:00.000Z");
    const token = codec.encode(
      {
        organizationId: "org-a",
        filterHash: "fh-1",
        utcDay: "2026-12-26",
        bucket: "OVERDUE_PLAN",
        plannedAt: "2026-12-25T10:00:00.000Z",
        id,
      },
      now,
      60_000,
    );

    const decoded = codec.decode(
      token,
      "org-a",
      "fh-1",
      "2026-12-26",
      "OVERDUE_PLAN",
      now + 10_000,
    );
    assert.equal(decoded.id, id);
    assert.equal(decoded.plannedAt, "2026-12-25T10:00:00.000Z");

    assert.throws(
      () =>
        codec.decode(token, "org-b", "fh-1", "2026-12-26", "OVERDUE_PLAN", now),
      BadRequestException,
    );
    assert.throws(
      () =>
        codec.decode(token, "org-a", "fh-2", "2026-12-26", "OVERDUE_PLAN", now),
      BadRequestException,
    );
    assert.throws(
      () =>
        codec.decode(token, "org-a", "fh-1", "2026-12-27", "OVERDUE_PLAN", now),
      (err: unknown) =>
        err instanceof BadRequestException && /UTC day/i.test(err.message),
    );
    assert.throws(
      () =>
        codec.decode(token, "org-a", "fh-1", "2026-12-26", "DUE_TODAY", now),
      BadRequestException,
    );
    assert.throws(
      () =>
        codec.decode(
          token,
          "org-a",
          "fh-1",
          "2026-12-26",
          "OVERDUE_PLAN",
          now + 61_000,
        ),
      (err: unknown) =>
        err instanceof BadRequestException && /expired/i.test(err.message),
    );
    assert.throws(
      () =>
        codec.decode(
          `${token}x`,
          "org-a",
          "fh-1",
          "2026-12-26",
          "OVERDUE_PLAN",
          now,
        ),
      BadRequestException,
    );
  });
});

describe("Review Queue service (PGlite PostgreSQL, midnight rollover, status change, pagination, benchmark)", () => {
  let pg: PGlite;
  let socketServer: PGLiteSocketServer;
  let prisma: PrismaClient;
  let currentTime = new Date("2026-12-26T15:00:00.000Z");
  let queryCount = 0;
  let service: AnalyticsReviewQueueService;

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
      log: [{ emit: "event", level: "query" }],
    });
    (prisma as any).$on("query", () => {
      queryCount += 1;
    });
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

  test("enforces exact buckets, creation window (all-time/one-sided/bounded), excludes DRAFT/APPROVED/ARCHIVED & foreign campaigns, handles midnight rollover, status transitions, and allowlists fields", async () => {
    currentTime = new Date("2026-12-26T15:00:00.000Z");
    const owner = await prisma.user.create({
      data: {
        name: "RQ Owner",
        email: `rq-${randomUUID()}@example.test`,
        passwordHash: "scrypt:unit:rq",
        verifiedAt: new Date(),
      },
    });
    const orgA = await prisma.organization.create({
      data: { name: "RQ Org A" },
    });
    const orgB = await prisma.organization.create({
      data: { name: "RQ Org B" },
    });
    const campA = await prisma.campaign.create({
      data: {
        organizationId: orgA.id,
        name: "Launch Q1",
        goal: "Reach",
        audience: "Founders",
      },
    });
    const campB = await prisma.campaign.create({
      data: {
        organizationId: orgB.id,
        name: "Foreign Campaign",
        goal: "Secret",
        audience: "Secret",
      },
    });

    // Empty workspace
    const empty = await service.getReviewQueue(orgA.id, {});
    assert.equal(empty.counts.all, 0);
    assert.equal(empty.items.length, 0);
    assert.equal(empty.nextCursor, null);
    assert.equal(
      validateReviewQueueResponse(empty, {
        organizationId: orgA.id,
        startDate: null,
        endDate: null,
        campaignId: null,
        bucket: "ALL",
        take: 25,
      }).ok,
      true,
    );

    // Seed REVIEW items spanning all 4 buckets + excluded statuses + foreign campaign link
    const overdueItem = await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campA.id,
        title: "Past plan item",
        platform: "YouTube",
        format: "Video",
        hook: "SECRET_HOOK",
        body: "SECRET_BODY",
        cta: "SECRET_CTA",
        status: "REVIEW",
        revision: 3,
        plannedAt: new Date("2026-12-25T23:59:59.999Z"),
        createdBy: owner.id,
        createdAt: new Date("2026-11-01T10:00:00.000Z"), // older item MUST appear in ALL_TIME!
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Earlier today item",
        platform: "LinkedIn",
        format: "Carousel",
        status: "REVIEW",
        revision: 1,
        plannedAt: new Date("2026-12-26T00:00:00.000Z"),
        createdBy: owner.id,
        createdAt: new Date("2026-12-20T10:00:00.000Z"),
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "End of today item",
        platform: "X",
        format: "Post",
        status: "REVIEW",
        revision: 1,
        plannedAt: new Date("2026-12-26T23:59:59.999Z"),
        createdBy: owner.id,
        createdAt: new Date("2026-12-21T10:00:00.000Z"),
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "Later plan item",
        platform: "Instagram",
        format: "Reel",
        status: "REVIEW",
        revision: 2,
        plannedAt: new Date("2026-12-27T00:00:00.000Z"),
        createdBy: owner.id,
        createdAt: new Date("2026-12-22T10:00:00.000Z"),
      },
    });
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        title: "No date item",
        platform: "Telegram",
        format: "Text",
        status: "REVIEW",
        revision: 1,
        plannedAt: null,
        createdBy: owner.id,
        createdAt: new Date("2026-12-23T10:00:00.000Z"),
      },
    });
    // Excluded statuses
    for (const st of ["DRAFT", "APPROVED", "ARCHIVED"] as const) {
      await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          title: `Excluded ${st}`,
          platform: "YouTube",
          format: "Video",
          status: st,
          plannedAt: new Date("2026-12-20T00:00:00.000Z"),
          createdBy: owner.id,
          createdAt: new Date("2026-12-22T10:00:00.000Z"),
        },
      });
    }
    // Foreign campaign link in orgA MUST be excluded and counted
    await prisma.contentItem.create({
      data: {
        organizationId: orgA.id,
        campaignId: campB.id,
        title: "Corrupted foreign campaign link",
        platform: "YouTube",
        format: "Video",
        status: "REVIEW",
        plannedAt: new Date("2026-12-24T00:00:00.000Z"),
        createdBy: owner.id,
        createdAt: new Date("2026-12-22T10:00:00.000Z"),
      },
    });

    // All-time includes older Nov 1 item (no 30-day fallback!)
    const allTime = await service.getReviewQueue(orgA.id, {});
    assert.equal(allTime.filters.windowSource, "ALL_TIME");
    assert.equal(allTime.counts.all, 5);
    assert.equal(allTime.counts.overduePlan, 1);
    assert.equal(allTime.counts.dueToday, 2);
    assert.equal(allTime.counts.laterPlan, 1);
    assert.equal(allTime.counts.unscheduled, 1);
    assert.equal(allTime.dataQuality.foreignOrMissingCampaignExcluded, 1);
    assert.equal(allTime.items.at(-1)?.plannedAt, null); // nulls LAST!
    assert.deepEqual(findForbiddenReviewQueueFields(allTime), []);
    const serialized = JSON.stringify(allTime);
    assert.equal(serialized.includes("SECRET_HOOK"), false);
    assert.equal(serialized.includes("SECRET_BODY"), false);
    assert.equal(serialized.includes("SECRET_CTA"), false);
    assert.equal(serialized.includes(owner.id), false);

    // One-sided startDate excludes older Nov 1 item
    const startOnly = await service.getReviewQueue(orgA.id, {
      startDate: "2026-12-01T00:00:00.000Z",
    });
    assert.equal(startOnly.filters.windowSource, "START_ONLY");
    assert.equal(startOnly.counts.all, 4);
    assert.equal(startOnly.counts.overduePlan, 0);

    // One-sided endDate includes older Nov 1 item only
    const endOnly = await service.getReviewQueue(orgA.id, {
      endDate: "2026-12-01T00:00:00.000Z",
    });
    assert.equal(endOnly.filters.windowSource, "END_ONLY");
    assert.equal(endOnly.counts.all, 1);
    assert.equal(endOnly.counts.overduePlan, 1);

    // Foreign campaign filter returns indistinguishable 404
    await assert.rejects(
      () => service.getReviewQueue(orgA.id, { campaignId: campB.id }),
      NotFoundException,
    );
    await assert.rejects(
      () => service.getReviewQueue(orgA.id, { campaignId: randomUUID() }),
      NotFoundException,
    );

    // Deterministic UTC midnight rollover: 2026-12-26 -> 2026-12-27 moves the 2 DUE_TODAY items to OVERDUE_PLAN and LATER_PLAN to DUE_TODAY!
    const p1BeforeRollover = await service.getReviewQueue(orgA.id, {
      take: "2",
    });
    assert.ok(p1BeforeRollover.nextCursor);
    currentTime = new Date("2026-12-27T00:00:00.000Z");
    const afterRollover = await service.getReviewQueue(orgA.id, {});
    assert.equal(afterRollover.asOfUtcDay, "2026-12-27");
    assert.equal(afterRollover.counts.overduePlan, 3);
    assert.equal(afterRollover.counts.dueToday, 1);
    assert.equal(afterRollover.counts.laterPlan, 0);
    assert.equal(afterRollover.counts.unscheduled, 1);
    // Old cursor from 2026-12-26 MUST fail with UTC day message!
    await assert.rejects(
      () =>
        service.getReviewQueue(orgA.id, {
          take: "2",
          cursor: p1BeforeRollover.nextCursor!,
        }),
      (err: unknown) =>
        err instanceof BadRequestException && /UTC day/i.test(err.message),
    );

    // Status transition out of REVIEW immediately shrinks counts & excludes item
    await prisma.contentItem.update({
      where: { id: overdueItem.id },
      data: { status: "APPROVED" },
    });
    const afterTransition = await service.getReviewQueue(orgA.id, {});
    assert.equal(afterTransition.counts.all, 4);
    assert.equal(afterTransition.counts.overduePlan, 2);

    // Client validator catches mismatched totals, duplicates, and UTC day mismatch
    assert.equal(
      validateReviewQueueResponse(
        {
          ...afterTransition,
          counts: { ...afterTransition.counts, all: 99 },
        },
        {
          organizationId: orgA.id,
          startDate: null,
          endDate: null,
          campaignId: null,
          bucket: "ALL",
          take: 25,
        },
      ).ok,
      false,
    );
    assert.equal(
      validateReviewQueueResponse(afterTransition, {
        organizationId: orgA.id,
        startDate: null,
        endDate: null,
        campaignId: null,
        bucket: "ALL",
        take: 25,
        asOfUtcDay: "2026-12-26",
      }).ok,
      false,
    );
  });

  test("pages >100 tied-timestamp and unscheduled rows without duplicates and keeps O(1) query counts (benchmark)", async () => {
    currentTime = new Date("2026-12-26T12:00:00.000Z");
    const owner = await prisma.user.create({
      data: {
        name: "Bench Owner",
        email: `rq-bench-${randomUUID()}@example.test`,
        passwordHash: "scrypt:unit:bench",
        verifiedAt: new Date(),
      },
    });
    const org = await prisma.organization.create({
      data: { name: "RQ Large Org" },
    });
    const tiedDate = new Date("2026-12-26T09:00:00.000Z");
    await prisma.contentItem.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({
        organizationId: org.id,
        title: `Tied Item ${i + 1}`,
        platform: "YouTube",
        format: "Video",
        status: "REVIEW" as const,
        plannedAt: i < 80 ? tiedDate : null,
        createdBy: owner.id,
        createdAt: new Date(Date.parse("2026-12-10T00:00:00.000Z") + i * 1000),
      })),
    });

    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    const timings: Array<{ page: number; queries: number; ms: number }> = [];

    do {
      queryCount = 0;
      const t0 = performance.now();
      const page = await service.getReviewQueue(org.id, {
        take: "25",
        ...(cursor ? { cursor } : {}),
      });
      const ms = Math.round((performance.now() - t0) * 10) / 10;
      timings.push({ page: pages + 1, queries: queryCount, ms });
      assert.ok(
        queryCount <= 6,
        `Expected <=6 O(1) queries per page, got ${queryCount}`,
      );
      assert.equal(page.counts.all, 120);
      assert.equal(page.counts.dueToday, 80);
      assert.equal(page.counts.unscheduled, 40);
      for (const row of page.items) {
        assert.equal(seen.has(row.id), false, `Duplicate ID across pages`);
        seen.add(row.id);
      }
      // Nulls stay strictly after all non-null planned dates
      if (pages < 3) {
        assert.ok(page.items.every((r) => r.plannedAt !== null));
      }
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < 10);

    assert.equal(seen.size, 120);
    assert.equal(pages, 5);
    console.log(
      JSON.stringify({
        benchmark: "analytics-review-queue-pglite-120-tied",
        pages: timings,
      }),
    );
  });
});
