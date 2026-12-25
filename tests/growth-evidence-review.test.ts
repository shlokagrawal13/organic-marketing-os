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
  buildGrowthHistoryQueryString,
  buildInternalSourceSearchQueryString,
  extractOrganizationIdFromBase,
  parseGrowthHistoryResponse,
  parseGrowthInternalSourceSearchResponse,
  parseGrowthRecommendationEvidenceResponse,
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

    // Same workspace, but a different content item from the publishing intent.
    const mismatchedIntent = await prisma.publicationIntent.create({
      data: {
        organizationId: orgA,
        contentId: alphaContents[26].id,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "wrong-content",
        createdBy: ownerA,
      },
    });
    const wrongContentAttempt = await prisma.publicationAttempt.create({
      data: {
        organizationId: orgA,
        intentId: mismatchedIntent.id,
        connectionId: connA.id,
        contentId: alphaContents[27].id,
        contentRevision: 1,
        requestKey: randomUUID(),
        requestHash: "wrong-content",
        status: "CONFIRMED",
        completedAt: new Date(tiedTime.getTime() + 800_000),
      },
    });
    const initial = await service.listInternalSources(orgA);
    assert.ok(
      !initial.confirmedPublications.some(
        (p) => p.ref === "publication_attempt:" + wrongContentAttempt.id,
      ),
      "Initial list must exclude mismatched content before limiting",
    );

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

    await prisma.contentItem.update({
      where: { id: firstContentPage.items[0].entityId },
      data: { updatedAt: new Date(tiedTime.getTime() + 1_000_000) },
    });
    await assert.rejects(
      () =>
        service.searchInternalSources(orgA, {
          kind: "content",
          cursor: firstContentPage.nextCursor,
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

  test("Milestone 2 TDD: reproduces 30-entry getExperiment cap and verifies full 105-event history privacy & pagination", async () => {
    const ownerReq = {
      userId: ownerA,
      organizationId: orgA,
      role: "OWNER",
    } as any;
    const exp = await service.createExperiment(ownerReq, {
      title: "M2 Audit History 105 Events",
      type: "HOOK_AB",
      hypothesis: "History pagination reaches all events.",
      objective: "Verify >100 audit events with UTC filtering.",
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
    });
    const otherExp = await service.createExperiment(ownerReq, {
      title: "M2 Other Experiment",
      type: "CTA",
      hypothesis: "Isolation check",
      objective: "Ensure events do not bleed across experiments.",
      primaryMetric: "ctaClickRate",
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
    });

    // Clear initial created audit row timestamps or keep it (1 existing + 104 added = 105 growth.* events!)
    const baseTime = new Date("2026-12-10T12:00:00.000Z");
    const extraEvents = Array.from({ length: 104 }, (_, i) => ({
      organizationId: orgA,
      actorId: ownerA,
      entityId: exp.id,
      action:
        i % 3 === 0
          ? "growth.experiment.status_changed"
          : i % 3 === 1
            ? "growth.observation.recorded"
            : "growth.experiment.updated",
      detail: {
        revision: i + 2,
        fromStatus: "DRAFT",
        toStatus: "ACTIVE",
        status: "ACTIVE",
        type: "HOOK_AB",
        provenance: "MANUAL",
        verified: false,
        sampleSize: 100 + i,
        note: "PRIVATE_FREE_TEXT_MARKER_DO_NOT_EXPOSE",
        email: "private@example.invalid",
        observationId: randomUUID(),
      },
      createdAt: i < 10 ? baseTime : new Date(baseTime.getTime() + i * 60_000),
    }));
    await prisma.auditLog.createMany({ data: extraEvents });
    // Noise events that MUST be excluded
    await prisma.auditLog.createMany({
      data: [
        {
          organizationId: orgA,
          actorId: ownerA,
          entityId: exp.id,
          action: "content.updated",
          detail: { secret: "non-growth" },
          createdAt: new Date(baseTime.getTime() + 999_000),
        },
        {
          organizationId: orgB,
          actorId: ownerB,
          entityId: exp.id,
          action: "growth.experiment.updated",
          detail: { revision: 999 },
          createdAt: new Date(baseTime.getTime() + 999_000),
        },
        {
          organizationId: orgA,
          actorId: ownerA,
          entityId: otherExp.id,
          action: "growth.experiment.updated",
          detail: { revision: 888 },
          createdAt: new Date(baseTime.getTime() + 999_000),
        },
      ],
    });

    // Existing getExperiment stays capped at 30 for backward compatibility
    const detail = await service.getExperiment(orgA, exp.id);
    assert.equal(detail.history.length, 30);

    // Proof that full 105-event history is NOT available via getExperiment alone
    const totalGrowthLogs = await prisma.auditLog.count({
      where: {
        organizationId: orgA,
        entityId: exp.id,
        action: { startsWith: "growth." },
      },
    });
    assert.equal(totalGrowthLogs, 105);

    // Now verify new paginated, filtered, sanitized listExperimentHistory reaches all 105 events!
    const totalBeforeRead = await prisma.auditLog.count();
    const seenIds = new Set<string>();
    let hCursor: string | undefined;
    let hPages = 0;
    let injectedMidPage = false;
    let midPageNewId = "";
    do {
      const page = await service.listExperimentHistory(orgA, exp.id, {
        take: 25,
        ...(hCursor ? { cursor: hCursor } : {}),
      });
      assert.equal(page.organizationId, orgA);
      assert.equal(page.experimentId, exp.id);
      assert.deepEqual(findForbiddenGrowthFields(page), []);
      const rawJson = JSON.stringify(page);
      assert.equal(
        rawJson.includes("PRIVATE_FREE_TEXT_MARKER_DO_NOT_EXPOSE"),
        false,
      );
      assert.equal(rawJson.includes("private@example.invalid"), false);
      assert.equal(rawJson.includes("non-growth"), false);
      for (const item of page.items) {
        assert.equal("actorId" in item, false);
        assert.equal("detail" in item, false);
        assert.equal(item.action.startsWith("growth."), true);
        assert.equal(seenIds.has(item.id), false, "Duplicate audit event id");
        seenIds.add(item.id);
      }
      if (!injectedMidPage && page.nextCursor) {
        injectedMidPage = true;
        const created = await prisma.auditLog.create({
          data: {
            organizationId: orgA,
            actorId: ownerA,
            entityId: exp.id,
            action: "growth.experiment.updated",
            detail: { revision: 500, status: "ACTIVE" },
            createdAt: new Date(baseTime.getTime() + 999_999_000),
          },
        });
        midPageNewId = created.id;
      }
      hCursor = page.nextCursor ?? undefined;
      hPages += 1;
      assert.ok(hPages <= 10);
    } while (hCursor);
    assert.equal(seenIds.size, 105);
    assert.equal(seenIds.has(midPageNewId), false);
    assert.equal(await prisma.auditLog.count(), totalBeforeRead + 1);

    // Filter by action + explicit UTC boundaries
    const filtered = await service.listExperimentHistory(orgA, exp.id, {
      action: "growth.experiment.status_changed",
      from: new Date(baseTime.getTime() + 10 * 60_000).toISOString(),
      to: new Date(baseTime.getTime() + 30 * 60_000).toISOString(),
      take: 50,
    });
    assert.ok(filtered.items.length > 0);
    assert.equal(
      filtered.items.every(
        (item) =>
          item.action === "growth.experiment.status_changed" &&
          Date.parse(item.createdAt) >= baseTime.getTime() + 10 * 60_000 &&
          Date.parse(item.createdAt) <= baseTime.getTime() + 30 * 60_000,
      ),
      true,
    );

    // Invalid filter, to < from, cross-action cursor, foreign experiment, and bad cursor
    await assert.rejects(
      () =>
        service.listExperimentHistory(orgA, exp.id, {
          from: "2026-12-12T00:00:00.000Z",
          to: "2026-12-11T00:00:00.000Z",
        }),
      { name: "BadRequestException" },
    );
    await assert.rejects(
      () =>
        service.listExperimentHistory(orgA, exp.id, {
          action: "content.updated",
        }),
      { name: "ZodError" },
    );
    await assert.rejects(
      () => service.listExperimentHistory(orgB, exp.id, {}),
      { name: "NotFoundException" },
    );
    const firstHistPage = await service.listExperimentHistory(orgA, exp.id, {
      take: 1,
    });
    assert.ok(firstHistPage.nextCursor);
    await assert.rejects(
      () =>
        service.listExperimentHistory(orgA, exp.id, {
          action: "growth.observation.recorded",
          cursor: firstHistPage.nextCursor,
        }),
      { name: "BadRequestException" },
    );
    await assert.rejects(
      () =>
        service.listExperimentHistory(orgA, otherExp.id, {
          cursor: firstHistPage.nextCursor,
        }),
      { name: "BadRequestException" },
    );

    // Client parser checks
    assert.equal(
      buildGrowthHistoryQueryString({
        action: "growth.experiment.updated",
        from: "2026-12-10T00:00:00.000Z",
        take: 25,
      }),
      "?action=growth.experiment.updated&from=2026-12-10T00%3A00%3A00.000Z&take=25",
    );
    assert.throws(
      () =>
        parseGrowthHistoryResponse(firstHistPage, {
          organizationId: orgB,
          experimentId: exp.id,
          action: null,
          from: null,
          to: null,
        }),
      /workspace/,
    );
    assert.throws(
      () =>
        parseGrowthHistoryResponse(firstHistPage, {
          organizationId: orgA,
          experimentId: otherExp.id,
          action: null,
          from: null,
          to: null,
        }),
      /experiment/,
    );
    assert.throws(
      () =>
        parseGrowthHistoryResponse(firstHistPage, {
          organizationId: orgA,
          experimentId: exp.id,
          action: "growth.observation.recorded",
          from: null,
          to: null,
        }),
      /filters/,
    );
    assert.throws(
      () =>
        parseGrowthHistoryResponse(
          {
            ...firstHistPage,
            items: [{ ...firstHistPage.items[0], actorId: ownerA }],
          },
          {
            organizationId: orgA,
            experimentId: exp.id,
            action: null,
            from: null,
            to: null,
          },
        ),
      /actor or detail/,
    );
  });

  test("Milestone 3: recommendation evidence maps linked observations, missing IDs, changed data since review, and preserves records unchanged", async () => {
    const ownerReq = {
      userId: ownerA,
      organizationId: orgA,
      role: "OWNER",
    } as any;
    const analystReq = {
      userId: ownerA,
      organizationId: orgA,
      role: "OWNER",
    } as any;
    const now = new Date("2026-12-15T12:00:00.000Z");

    const exp = await service.createExperiment(ownerReq, {
      title: "M3 Evidence Trace Experiment",
      type: "HOOK_AB",
      hypothesis: "Direct questions hold attention.",
      objective: "Inspect recommendation-to-evidence links safely.",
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
          label: "Control A",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "chall",
          label: "Challenger B",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    });
    await service.transitionStatus(ownerReq, exp.id, {
      expectedRevision: 1,
      nextStatus: "ACTIVE",
      note: "Activate M3 test",
    });

    const obs1 = await service.recordObservation(analystReq, exp.id, {
      variantId: exp.variants[0].id,
      metricKey: "hookHoldRate",
      provenance: "MANUAL",
      numerator: 20,
      denominator: 50,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-07T00:00:00.000Z",
      observedAt: now.toISOString(),
      sourceLabel: "Manual Week 1",
    });
    const obsDeletedLater = await service.recordObservation(
      analystReq,
      exp.id,
      {
        variantId: exp.variants[0].id,
        metricKey: "hookHoldRate",
        provenance: "MANUAL",
        numerator: 12,
        denominator: 30,
        windowStart: "2026-12-07T00:00:00.000Z",
        windowEnd: "2026-12-10T00:00:00.000Z",
        observedAt: now.toISOString(),
        sourceLabel: "Removed later observation",
      },
    );

    const rec = await service.proposeRecommendation(analystReq, exp.id, {
      title: "Separate question hook playbook note",
      summary: "Early manual evidence suggests testing question framing.",
      target: "BRAND_BRAIN_CHANGE",
      proposedRule: "Test question opening lines on Shorts only.",
      evidenceSummary: "Linked manual week 1 observations.",
      linkedObservationIds: [obs1.id, obsDeletedLater.id],
    });
    const reviewed = await service.reviewRecommendation(
      ownerReq,
      exp.id,
      rec.id,
      {
        expectedRevision: 1,
        decision: "OVERRIDDEN",
        decisionNote: "Limit trial to Shorts only pending verified sample.",
        overrideValue: "Shorts only; do not modify Brand Brain yet.",
        confirmBrandChange: true,
      },
    );

    // Simulate missing linked observation & new observation arriving after review decision
    await prisma.growthObservation.delete({
      where: { id: obsDeletedLater.id },
    });
    await new Promise((r) => setTimeout(r, 20));
    const laterObs = await service.recordObservation(analystReq, exp.id, {
      variantId: exp.variants[1].id,
      metricKey: "hookHoldRate",
      provenance: "MANUAL",
      numerator: 40,
      denominator: 60,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: now.toISOString(),
      sourceLabel: "Later challenger entry",
    });

    const brandBefore = await prisma.brandBrain.findUnique({
      where: { organizationId: orgA },
    });
    const auditBefore = await prisma.auditLog.count();
    const recBefore = await prisma.growthRecommendation.findUnique({
      where: { id: rec.id },
    });

    const evidence = await service.getRecommendationEvidence(
      orgA,
      exp.id,
      reviewed.id,
    );
    assert.equal(evidence.organizationId, orgA);
    assert.equal(evidence.experimentId, exp.id);
    assert.equal(evidence.recommendationId, rec.id);
    assert.equal(
      evidence.relationshipType,
      "EXPERIMENT_AND_OBSERVATION_ID_LINKS",
    );
    assert.match(evidence.snapshotNotice, /NOT a frozen historical snapshot/i);
    assert.deepEqual(evidence.missingObservationIds, [obsDeletedLater.id]);
    assert.equal(evidence.linkedObservations.length, 1);
    assert.equal(evidence.linkedObservations[0].verified, false);
    assert.equal(evidence.observationsAddedAfterDecisionCount, 1);
    assert.equal(evidence.dataChangedSinceReview, true);
    assert.equal(evidence.decision.appliedToBrandBrain, false);
    assert.equal(evidence.decision.appliedToPromptsOrPublishing, false);
    assert.equal("decidedBy" in evidence.decision, false);
    assert.equal(
      evidence.decision.overrideValue,
      "Shorts only; do not modify Brand Brain yet.",
    );
    assert.equal(evidence.comparison.winnerVariantId, null);
    assert.match(
      evidence.insufficientDataExplanation,
      /missing|no longer be found/i,
    );
    assert.match(evidence.insufficientDataExplanation, /unverified/i);
    assert.match(
      evidence.insufficientDataExplanation,
      /below the required minimum/i,
    );
    assert.deepEqual(findForbiddenGrowthFields(evidence), []);

    // Confirm inspection did NOT mutate BrandBrain, AuditLog, or GrowthRecommendation
    assert.deepEqual(
      await prisma.brandBrain.findUnique({ where: { organizationId: orgA } }),
      brandBefore,
    );
    assert.equal(await prisma.auditLog.count(), auditBefore);
    assert.deepEqual(
      await prisma.growthRecommendation.findUnique({ where: { id: rec.id } }),
      recBefore,
    );

    // Cross-tenant / foreign experiment check fails closed with 404
    await assert.rejects(
      () => service.getRecommendationEvidence(orgB, exp.id, rec.id),
      { name: "NotFoundException" },
    );
    assert.ok(laterObs.id);

    // Client parser rejects mismatched workspace, experiment, rec, or mutated governance flag
    assert.throws(
      () =>
        parseGrowthRecommendationEvidenceResponse(evidence, {
          organizationId: orgB,
          experimentId: exp.id,
          recommendationId: rec.id,
        }),
      /workspace/,
    );
    assert.throws(
      () =>
        parseGrowthRecommendationEvidenceResponse(
          {
            ...evidence,
            decision: { ...evidence.decision, appliedToBrandBrain: true },
          },
          {
            organizationId: orgA,
            experimentId: exp.id,
            recommendationId: rec.id,
          },
        ),
      /governance boundary/,
    );
  });
});
