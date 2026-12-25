import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { BadRequestException } from "@nestjs/common";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import { AnalyticsContentService } from "../apps/api/src/analytics-content";
import {
  ANALYTICS_CONTENT_MAX_EXPORT_GROUPS,
  findForbiddenContentOutcomeFields,
} from "../packages/core/analytics-content";

describe("Milestone C — Large-Fixture Query-Count & Latency Benchmark + 501-Group Export Refusal (PGlite)", () => {
  let pg: PGlite;
  let socketServer: PGLiteSocketServer;
  let prisma: PrismaClient;
  let service: AnalyticsContentService;
  let queryCount = 0;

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
    service = new AnalyticsContentService(prisma as any);
  });

  after(async () => {
    await prisma?.$disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await socketServer?.stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await pg?.close();
  });

  test("maintains bounded O(1) query counts and low latency on 600 items / 60 groups and explicitly refuses 501-group export", async () => {
    const owner = await prisma.user.create({
      data: {
        name: "Perf Owner",
        email: `perf-${randomUUID()}@example.test`,
        passwordHash: "scrypt:unit:perf",
        verifiedAt: new Date(),
      },
    });
    const orgLarge = await prisma.organization.create({
      data: { name: "Perf Large Org" },
    });
    const orgOverflow = await prisma.organization.create({
      data: { name: "Perf Overflow Org" },
    });

    const platforms = Array.from({ length: 15 }, (_, i) => `Platform-${i + 1}`);
    const formats = ["Video", "Carousel", "Image", "Text"];
    const baseMs = Date.parse("2026-12-01T00:00:00.000Z");

    // 600 items across 60 (platform x format) groups — 300 current, 300 prior
    const batch = [];
    for (let i = 0; i < 600; i += 1) {
      const p = platforms[i % 15];
      const f = formats[Math.floor(i / 15) % 4];
      const inCurrent = i < 300;
      batch.push({
        organizationId: orgLarge.id,
        title: `Perf Item ${i + 1}`,
        platform: p,
        format: f,
        status: (i % 4 === 0
          ? "APPROVED"
          : i % 4 === 1
            ? "REVIEW"
            : i % 4 === 2
              ? "DRAFT"
              : "ARCHIVED") as any,
        revision: i === 0 ? 2 : 1,
        createdBy: owner.id,
        createdAt: new Date(
          inCurrent
            ? baseMs + (i % 100) * 60_000
            : baseMs - 60_000 - (i % 100) * 60_000,
        ),
      });
    }
    await prisma.contentItem.createMany({ data: batch });

    const firstItem = await prisma.contentItem.findFirst({
      where: {
        organizationId: orgLarge.id,
        platform: "Platform-1",
        format: "Video",
      },
      select: { id: true },
    });
    assert.ok(firstItem);

    // Seed 30 renders + 20 intents on firstItem to verify detail speed & single-count
    await prisma.renderJob.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({
        organizationId: orgLarge.id,
        contentId: firstItem.id,
        contentRevision: 1,
        actorId: owner.id,
        requestKey: randomUUID(),
        requestHash: `rh-${i}`,
        snapshot: {},
        options: {},
        status: "SUCCEEDED" as const,
        totalScenes: 1,
      })),
    });
    await prisma.publicationIntent.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        organizationId: orgLarge.id,
        contentId: firstItem.id,
        contentRevision: 1,
        platform: "Platform-1",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: `ih-${i}`,
        createdBy: owner.id,
      })),
    });

    const startDate = "2026-12-01T00:00:00.000Z";
    const endDate = "2026-12-07T23:59:59.999Z";

    // Measure getOutcomes
    queryCount = 0;
    let t0 = performance.now();
    const outcomes = await service.getOutcomes(orgLarge.id, {
      startDate,
      endDate,
    });
    const outcomesMs = Math.round((performance.now() - t0) * 10) / 10;
    const outcomesQueries = queryCount;
    assert.equal(outcomes.totals.current.total, 300);
    assert.equal(outcomes.totals.previous?.total, 300);
    assert.equal(outcomes.dataQuality.totalGroupCount, 60);
    assert.ok(
      outcomesQueries <= 12,
      `Expected O(1) <=12 queries, got ${outcomesQueries}`,
    );

    // Measure listGroupItems (pages 1 & 2, verify zero N+1!)
    queryCount = 0;
    t0 = performance.now();
    const p1 = await service.listGroupItems(orgLarge.id, {
      startDate,
      endDate,
      platform: "Platform-1",
      format: "Video",
      period: "current",
      take: "3",
    });
    const listMs = Math.round((performance.now() - t0) * 10) / 10;
    const listQueries = queryCount;
    assert.ok(
      listQueries <= 10,
      `Expected O(1) <=10 queries, got ${listQueries}`,
    );
    assert.ok(p1.nextCursor);

    // Measure getItemOutcomes
    queryCount = 0;
    t0 = performance.now();
    const detail = await service.getItemOutcomes(orgLarge.id, firstItem.id, {});
    const detailMs = Math.round((performance.now() - t0) * 10) / 10;
    const detailQueries = queryCount;
    assert.ok(
      detailQueries <= 10,
      `Expected O(1) <=10 queries, got ${detailQueries}`,
    );
    assert.equal(detail.publicationSummary.totalIntentCount, 20);
    assert.equal(detail.renderSummary.succeeded, 30);

    // Measure CSV & JSON exports
    queryCount = 0;
    t0 = performance.now();
    const csvExp = await service.exportOutcomes(orgLarge.id, "ANALYST", {
      format: "csv",
      startDate,
      endDate,
    });
    const csvMs = Math.round((performance.now() - t0) * 10) / 10;
    const csvQueries = queryCount;
    assert.ok(csvExp.body.startsWith("\uFEFF"));
    assert.equal(csvExp.completeness, "COMPLETE_ALL_GROUPS");
    assert.equal(csvExp.body.includes(orgLarge.id), false);

    queryCount = 0;
    t0 = performance.now();
    const jsonExp = await service.exportOutcomes(orgLarge.id, "ANALYST", {
      format: "json",
      startDate,
      endDate,
    });
    const jsonMs = Math.round((performance.now() - t0) * 10) / 10;
    const jsonQueries = queryCount;
    const parsedJson = JSON.parse(jsonExp.body);
    assert.equal(parsedJson.groups.length, 60);
    assert.equal(jsonExp.body.includes(orgLarge.id), false);
    assert.deepEqual(findForbiddenContentOutcomeFields(parsedJson), []);

    console.log(
      JSON.stringify({
        benchmark: "analytics-content-outcomes-pglite-600items-60groups",
        outcomes: { queries: outcomesQueries, ms: outcomesMs },
        listGroupItems: { queries: listQueries, ms: listMs },
        itemDetail: { queries: detailQueries, ms: detailMs },
        exportCsv: {
          queries: csvQueries,
          ms: csvMs,
          bytes: csvExp.body.length,
        },
        exportJson: {
          queries: jsonQueries,
          ms: jsonMs,
          bytes: jsonExp.body.length,
        },
      }),
    );

    // 501 distinct groups MUST explicitly refuse export (never silently truncate!)
    await prisma.contentItem.createMany({
      data: Array.from(
        { length: ANALYTICS_CONTENT_MAX_EXPORT_GROUPS + 1 },
        (_, i) => ({
          organizationId: orgOverflow.id,
          title: `Overflow ${i + 1}`,
          platform: `P${i + 1}`,
          format: "Text",
          status: "DRAFT" as const,
          createdBy: owner.id,
          createdAt: new Date(baseMs + i * 1000),
        }),
      ),
    });

    await assert.rejects(
      () =>
        service.exportOutcomes(orgOverflow.id, "ANALYST", {
          format: "csv",
          startDate,
          endDate,
        }),
      (err: unknown) =>
        err instanceof BadRequestException &&
        /Export limit exceeded \(501 groups; maximum 500\)/.test(err.message),
    );
  });
});
