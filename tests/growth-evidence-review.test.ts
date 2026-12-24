import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import { GrowthService } from "../dist/apps/api/src/growth";
import {
  buildInternalSourceSearchQueryString,
  extractOrganizationIdFromBase,
  parseGrowthInternalSourceSearchResponse,
} from "../apps/web/app/growth-helpers";
import {
  escapeSqlLikePattern,
  findForbiddenGrowthFields,
} from "../packages/core/growth";

describe("Growth Evidence Review — Milestone 1 TDD (Internal Sources Cap, Pagination & Literal Search)", () => {
  let pglite: PGlite;
  let socketServer: PGLiteSocketServer;
  let prisma: PrismaClient;
  let service: GrowthService;

  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const orgA = randomUUID();
  const orgB = randomUUID();
  const ownerA = randomUUID();
  const ownerB = randomUUID();

  before(async () => {
    pglite = await PGlite.create();
    await pglite.exec("SET TIME ZONE 'UTC'");
    for (const migration of applicationMigrations(rootDir)) {
      await pglite.exec(migration.sql);
    }
    socketServer = new PGLiteSocketServer({
      db: pglite,
      port: 0,
      host: "127.0.0.1",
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
    service = new GrowthService(prisma as any);

    await prisma.user.createMany({
      data: [
        {
          id: ownerA,
          email: "m1-owner-a@example.test",
          name: "M1 Owner A",
          passwordHash: "hash",
        },
        {
          id: ownerB,
          email: "m1-owner-b@example.test",
          name: "M1 Owner B",
          passwordHash: "hash",
        },
      ],
    });
    await prisma.organization.createMany({
      data: [
        { id: orgA, name: "M1 Alpha" },
        { id: orgB, name: "M1 Beta" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { userId: ownerA, organizationId: orgA, role: "OWNER" },
        { userId: ownerB, organizationId: orgB, role: "OWNER" },
      ],
    });
  });

  after(async () => {
    await prisma?.$disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));
    await socketServer?.stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await pglite?.close();
  });

  test("nested tenant mismatches must NOT consume take:25 slots and older records beyond 25 must be reachable", async () => {
    const connA = await prisma.socialConnection.create({
      data: {
        organizationId: orgA,
        provider: "YOUTUBE",
        externalAccountId: "yt-m1-alpha",
        accountLabel: "M1 Alpha YT",
        scopes: ["youtube.upload"],
        accessTokenCiphertext: "fixture-only",
      },
    });
    const tiedTime = new Date("2026-12-10T12:00:00.000Z");

    const alphaContents: Array<{ id: string; title: string }> = [];
    for (let i = 0; i < 28; i += 1) {
      const id = randomUUID();
      const title =
        i === 0
          ? "Oldest Literal 100%_Match\\Item"
          : `Alpha Content ${String(i).padStart(2, "0")}`;
      alphaContents.push({ id, title });
      await prisma.contentItem.create({
        data: {
          id,
          organizationId: orgA,
          title,
          platform: "YouTube",
          format: "Short",
          createdBy: ownerA,
          updatedAt: new Date(tiedTime.getTime() + (i < 6 ? 0 : i * 1000)),
        },
      });
    }

    // Foreign content in orgB (unrelated tenant)
    const foreignContent = await prisma.contentItem.create({
      data: {
        organizationId: orgB,
        title: "Beta Foreign Content 100%_Match\\Item",
        platform: "YouTube",
        format: "Short",
        createdBy: ownerB,
        updatedAt: new Date(tiedTime.getTime() + 999_000),
      },
    });

    // 25 eligible confirmed publication attempts in orgA with tied timestamps on oldest 5
    const oldestAttemptIds: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      const c = alphaContents[i];
      const intent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA,
          contentId: c.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: `req-a-${i}`,
          createdBy: ownerA,
        },
      });
      const attempt = await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA,
          intentId: intent.id,
          connectionId: connA.id,
          contentId: c.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: `att-a-${i}`,
          status: "CONFIRMED",
          completedAt:
            i < 5 ? tiedTime : new Date(tiedTime.getTime() + i * 1000),
        },
      });
      if (i < 5) oldestAttemptIds.push(attempt.id);
    }

    // 2 ineligible attempts (RESERVED & REJECTED) with newest timestamps
    for (const status of ["RESERVED", "REJECTED"] as const) {
      const intent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA,
          contentId: alphaContents[26].id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: `inelig-${status}`,
          createdBy: ownerA,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA,
          intentId: intent.id,
          connectionId: connA.id,
          contentId: alphaContents[26].id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: `inelig-att-${status}`,
          status,
          completedAt: new Date(tiedTime.getTime() + 500_000),
        },
      });
    }

    // 1 nested mismatch: attempt.organizationId === orgA, intent.organizationId === orgB (or content orgB), newest timestamp!
    const foreignIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgB,
        contentId: foreignContent.id,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "nested-mismatch-intent",
        createdBy: ownerB,
      },
    });
    await prisma.publicationAttempt.create({
      data: {
        organizationId: orgA,
        intentId: foreignIntent.id,
        connectionId: connA.id,
        contentId: foreignContent.id,
        contentRevision: 1,
        requestKey: randomUUID(),
        requestHash: "nested-mismatch-attempt",
        status: "CONFIRMED",
        completedAt: new Date(tiedTime.getTime() + 900_000),
      },
    });

    // Nested mismatch on RenderJob too (render.organizationId === orgA, content.organizationId === orgB)
    await prisma.renderJob.create({
      data: {
        organizationId: orgA,
        contentId: foreignContent.id,
        contentRevision: 1,
        actorId: ownerA,
        requestKey: randomUUID(),
        requestHash: "render-mismatch",
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 1,
        completedAt: new Date(tiedTime.getTime() + 900_000),
      },
    });
    for (let i = 0; i < 25; i += 1) {
      await prisma.renderJob.create({
        data: {
          organizationId: orgA,
          contentId: alphaContents[i].id,
          contentRevision: 1,
          actorId: ownerA,
          requestKey: randomUUID(),
          requestHash: `render-ok-${i}`,
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
          completedAt:
            i < 5 ? tiedTime : new Date(tiedTime.getTime() + i * 1000),
        },
      });
    }

    const initial = await service.listInternalSources(orgA);
    // BEFORE fix: nested mismatches consume slot 1 of take:25, returning only 24 publications and 24 renders!
    assert.equal(
      initial.confirmedPublications.length,
      25,
      "Expected 25 eligible confirmed publications without nested mismatch stealing a slot",
    );
    assert.equal(
      initial.succeededRenders.length,
      25,
      "Expected 25 eligible succeeded renders without nested mismatch stealing a slot",
    );
    assert.equal(initial.contentItems.length, 25);
    assert.equal(
      initial.contentItems.some((c) => c.label.includes("Beta Foreign")),
      false,
    );
    assert.ok(oldestAttemptIds.length === 5);

    // Search helper unit checks
    assert.equal(escapeSqlLikePattern("100%_a\\b"), "100\\%\\_a\\\\b");
    assert.equal(
      buildInternalSourceSearchQueryString({
        kind: "content",
        q: "100%_Match\\Item",
        take: 25,
      }),
      "?kind=content&q=100%25_Match%5CItem&take=25",
    );
    assert.equal(
      extractOrganizationIdFromBase(`/workspaces/${orgA}/growth`),
      orgA.toLowerCase(),
    );

    // Paginate publications with tied timestamps — verify ALL 25 eligible returned with zero duplicates/skips and zero private fields
    const pubSeen = new Set<string>();
    let pubCursor: string | undefined;
    let pubPages = 0;
    do {
      const page = await service.searchInternalSources(orgA, {
        kind: "publication_attempt",
        take: 10,
        ...(pubCursor ? { cursor: pubCursor } : {}),
      });
      assert.equal(page.organizationId, orgA);
      assert.equal(page.kind, "publication_attempt");
      assert.deepEqual(findForbiddenGrowthFields(page), []);
      for (const item of page.items) {
        assert.equal(pubSeen.has(item.ref), false, "Duplicate pub ref in page");
        assert.equal(item.label.includes("Beta Foreign"), false);
        assert.equal(item.status, "CONFIRMED");
        assert.equal("providerPostId" in item, false);
        assert.equal("uploadSessionCiphertext" in item, false);
        pubSeen.add(item.ref);
      }
      pubCursor = page.nextCursor ?? undefined;
      pubPages += 1;
      assert.ok(pubPages <= 5);
    } while (pubCursor);
    assert.equal(pubSeen.size, 25);
    for (const oldId of oldestAttemptIds) {
      assert.equal(
        pubSeen.has(`publication_attempt:${oldId}`),
        true,
        "Oldest tied publication attempt must be reachable",
      );
    }

    // Seed 78 more content items (total 106 in orgA) and wildcard lookalike siblings
    await prisma.contentItem.create({
      data: {
        organizationId: orgA,
        title: "Oldest Literal 100XXMatchYItem",
        platform: "YouTube",
        format: "Short",
        createdBy: ownerA,
        updatedAt: new Date(tiedTime.getTime() - 10_000),
      },
    });
    const bulkData = Array.from({ length: 77 }, (_, idx) => ({
      organizationId: orgA,
      title: `Bulk Archive Item ${String(idx).padStart(3, "0")}`,
      platform: "Instagram",
      format: "Reel",
      createdBy: ownerA,
      updatedAt: new Date(
        tiedTime.getTime() - 20_000 - (idx < 10 ? 0 : idx * 1000),
      ),
    }));
    await prisma.contentItem.createMany({ data: bulkData });

    // Reach past 25 AND past 100 items via deterministic cursor pagination
    const contentSeen = new Set<string>();
    let cCursor: string | undefined;
    let cPages = 0;
    do {
      const page = await service.searchInternalSources(orgA, {
        kind: "content",
        take: 25,
        ...(cCursor ? { cursor: cCursor } : {}),
      });
      assert.deepEqual(findForbiddenGrowthFields(page), []);
      for (const item of page.items) {
        assert.equal(contentSeen.has(item.ref), false);
        assert.equal(item.label.includes("Beta Foreign"), false);
        contentSeen.add(item.ref);
      }
      cCursor = page.nextCursor ?? undefined;
      cPages += 1;
      assert.ok(cPages <= 10);
    } while (cCursor);
    assert.equal(contentSeen.size, 106);

    // Literal wildcard search for "%", "_", "\" must NOT match lookalike "100XXMatchYItem" or orgB foreign row
    for (const q of ["100%_Match\\Item", "%", "_", "\\"]) {
      const hit = await service.searchInternalSources(orgA, {
        kind: "content",
        q,
        take: 25,
      });
      assert.equal(hit.items.length, 1, `Expected 1 literal match for ${q}`);
      assert.equal(hit.items[0].ref, `content:${alphaContents[0].id}`);
      assert.equal(hit.hasMore, false);
    }

    // Cursor validation: wrong kind, wrong query, foreign ID, and malformed cursor all fail closed with 400
    const firstContentPage = await service.searchInternalSources(orgA, {
      kind: "content",
      take: 1,
    });
    assert.ok(firstContentPage.nextCursor);
    await assert.rejects(
      () =>
        service.searchInternalSources(orgA, {
          kind: "render_job",
          cursor: firstContentPage.nextCursor,
        }),
      { name: "BadRequestException" },
    );
    await assert.rejects(
      () =>
        service.searchInternalSources(orgA, {
          kind: "content",
          q: "different",
          cursor: firstContentPage.nextCursor,
        }),
      { name: "BadRequestException" },
    );
    await assert.rejects(
      () =>
        service.searchInternalSources(orgB, {
          kind: "content",
          cursor: firstContentPage.nextCursor,
        }),
      { name: "BadRequestException" },
    );
    await assert.rejects(
      () =>
        service.searchInternalSources(orgA, {
          kind: "content",
          cursor: "not-valid-base64",
        }),
      { name: "BadRequestException" },
    );

    // Verify nested mismatch is also rejected by recordObservation (assertVerifiedInternalSource)
    const exp = await service.createExperiment(
      { userId: ownerA, organizationId: orgA, role: "OWNER" } as any,
      {
        title: "M1 Nested Guard Exp",
        type: "HOOK_AB",
        hypothesis: "H",
        objective: "O",
        primaryMetric: "hookHoldRate",
        metricKind: "RATIO",
        secondaryMetrics: [],
        platform: "YouTube",
        campaignId: null,
        windowStart: "2026-12-01T00:00:00.000Z",
        windowEnd: "2026-12-15T00:00:00.000Z",
        minimumSamplePerVariant: 100,
        confidenceLevel: 0.95,
        minimumLiftAbsolute: 0.02,
        notes: "",
        variants: [
          {
            key: "ctrl",
            label: "Control",
            isControl: true,
            summary: "",
            configuration: {},
            contentId: null,
          },
          {
            key: "chall",
            label: "Challenger",
            isControl: false,
            summary: "",
            configuration: {},
            contentId: null,
          },
        ],
      },
    );
    await service.transitionStatus(
      { userId: ownerA, organizationId: orgA, role: "OWNER" } as any,
      exp.id,
      { expectedRevision: 1, nextStatus: "ACTIVE", note: "activate" },
    );
    const mismatchedAttempt = await prisma.publicationAttempt.findFirst({
      where: { organizationId: orgA, intentId: foreignIntent.id },
      select: { id: true },
    });
    assert.ok(mismatchedAttempt);
    await assert.rejects(
      () =>
        service.recordObservation(
          { userId: ownerA, organizationId: orgA, role: "OWNER" } as any,
          exp.id,
          {
            variantId: exp.variants[0].id,
            metricKey: "hookHoldRate",
            provenance: "VERIFIED_INTERNAL",
            numerator: 10,
            denominator: 100,
            windowStart: "2026-12-01T00:00:00.000Z",
            windowEnd: "2026-12-15T00:00:00.000Z",
            observedAt: "2026-12-15T00:00:00.000Z",
            sourceLabel: "Nested mismatch rejected",
            sourceRef: `publication_attempt:${mismatchedAttempt.id}`,
          },
        ),
      { name: "NotFoundException" },
    );

    // Client parser rejects wrong workspace, wrong kind, wrong q, and forbidden fields
    assert.throws(
      () =>
        parseGrowthInternalSourceSearchResponse(firstContentPage, {
          organizationId: orgB,
          kind: "content",
          q: "",
        }),
      /workspace/,
    );
    assert.throws(
      () =>
        parseGrowthInternalSourceSearchResponse(firstContentPage, {
          organizationId: orgA,
          kind: "render_job",
          q: "",
        }),
      /source type/,
    );
    assert.throws(
      () =>
        parseGrowthInternalSourceSearchResponse(firstContentPage, {
          organizationId: orgA,
          kind: "content",
          q: "other",
        }),
      /search filter/,
    );
    assert.throws(
      () =>
        parseGrowthInternalSourceSearchResponse(
          { ...firstContentPage, token: "leak" },
          { organizationId: orgA, kind: "content", q: "" },
        ),
      /restricted fields/,
    );
  });
});
