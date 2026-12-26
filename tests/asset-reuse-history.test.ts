import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  assetRecommendQuerySchema,
  findForbiddenAssetIntelFields,
  recommendReusableAssets,
  type AssetIntelSourceRecord,
  type AssetRecommendationResult,
} from "../packages/core/asset-intelligence";
import {
  ASSET_REUSE_CURSOR_TTL_MS,
  ASSET_REUSE_SNAPSHOT_MODE,
  compareAssetRecommendations,
  mergeAssetRecommendationPages,
} from "../packages/core/asset-reuse";
import {
  isValidAssetReuseCoverage,
  isValidRecommendationItems,
  formatReuseCoverageSummary,
  formatReusePageAnnouncement,
  formatReuseStatusLabel,
} from "../apps/web/app/asset-reuse-helpers";
import { isValidAssetRecommendations } from "../apps/web/app/asset-intelligence-panel-helpers";
import { AssetIntelligenceService } from "../dist/apps/api/src/asset-intelligence";
import {
  AssetReuseCursorCodec,
  hashAssetReuseFilters,
} from "../dist/apps/api/src/asset-reuse";

function makeValidRecommendationItem(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    assetId: "00000000-0000-4000-8000-000000000001",
    name: "serum_hero.png",
    kind: "IMAGE",
    primaryCategory: "PRODUCT",
    aspectProfile: "PORTRAIT_9_16",
    compatiblePresets: ["9:16"],
    provenance: "UPLOADED",
    tags: ["serum"],
    score: 55,
    matchReasons: ["Tag match: serum"],
    renderUsageCount: 1,
    rightsNotePresent: true,
    ...overrides,
  };
}

describe("ASSET-REUSE-HISTORY: core, helpers, cursor codec, and PGlite continuation", () => {
  test("strictly validates mandatory AssetRecommendationItem fields, rejects intra-page duplicates and private fields, and allows empty lists", () => {
    // Minimal stubs and duplicate stubs must fail.
    assert.equal(isValidRecommendationItems([]), true);
    assert.equal(isValidRecommendationItems([{ matchReasons: [] }]), false);
    assert.equal(
      isValidRecommendationItems([
        { assetId: "a", matchReasons: [] },
        { assetId: "a", matchReasons: [] },
      ]),
      false,
    );
    // Isolate duplicate assetId detection with two otherwise valid rows.
    assert.equal(
      isValidRecommendationItems([makeValidRecommendationItem()]),
      true,
    );
    assert.equal(
      isValidRecommendationItems([
        makeValidRecommendationItem(),
        makeValidRecommendationItem({ name: "different_name.png" }),
      ]),
      false,
    );
    assert.equal(
      isValidRecommendationItems([
        makeValidRecommendationItem({
          assetId: "00000000-0000-4000-8000-000000000001",
        }),
        makeValidRecommendationItem({
          assetId: "00000000-0000-4000-8000-000000000002",
        }),
      ]),
      true,
    );

    const invalidItems: Array<[string, Record<string, unknown>]> = [
      ["empty assetId", makeValidRecommendationItem({ assetId: "   " })],
      ["non-string name", makeValidRecommendationItem({ name: 123 })],
      ["bad kind", makeValidRecommendationItem({ kind: "GIF" })],
      [
        "bad primaryCategory",
        makeValidRecommendationItem({ primaryCategory: "MEME" }),
      ],
      [
        "bad aspectProfile",
        makeValidRecommendationItem({ aspectProfile: "ULTRAWIDE" }),
      ],
      [
        "bad compatiblePresets",
        makeValidRecommendationItem({ compatiblePresets: ["4:3"] }),
      ],
      [
        "non-array compatiblePresets",
        makeValidRecommendationItem({ compatiblePresets: "9:16" }),
      ],
      [
        "bad provenance",
        makeValidRecommendationItem({ provenance: "SCRAPED" }),
      ],
      ["non-string tag", makeValidRecommendationItem({ tags: [42] })],
      [
        "missing tags",
        (() => {
          const copy = makeValidRecommendationItem();
          delete copy.tags;
          return copy;
        })(),
      ],
      ["score > 100", makeValidRecommendationItem({ score: 101 })],
      ["score < 0", makeValidRecommendationItem({ score: -1 })],
      ["score NaN", makeValidRecommendationItem({ score: Number.NaN })],
      [
        "score Infinity",
        makeValidRecommendationItem({ score: Number.POSITIVE_INFINITY }),
      ],
      [
        "non-string matchReason",
        makeValidRecommendationItem({ matchReasons: [1] }),
      ],
      [
        "negative renderUsageCount",
        makeValidRecommendationItem({ renderUsageCount: -1 }),
      ],
      [
        "float renderUsageCount",
        makeValidRecommendationItem({ renderUsageCount: 1.5 }),
      ],
      [
        "missing rightsNotePresent",
        (() => {
          const copy = makeValidRecommendationItem();
          delete copy.rightsNotePresent;
          return copy;
        })(),
      ],
      [
        "raw rightsNote field",
        makeValidRecommendationItem({ rightsNote: "leak" }),
      ],
    ];
    for (const [label, item] of invalidItems) {
      assert.equal(
        isValidRecommendationItems([item]),
        false,
        `Expected invalid item to fail: ${label}`,
      );
      assert.equal(
        isValidAssetRecommendations(
          {
            organizationId: "org-a",
            shouldReuseExisting: false,
            guidance: "ok",
            recommendations: [item],
          },
          "org-a",
        ),
        false,
        `Expected wrapper to fail: ${label}`,
      );
    }

    // Nested forbidden private fields must also fail wrapper validation.
    assert.equal(
      isValidAssetRecommendations(
        {
          organizationId: "org-a",
          shouldReuseExisting: false,
          guidance: "ok",
          recommendations: [
            makeValidRecommendationItem({
              extra: { signedUrl: "https://private.example.test" },
            }),
          ],
        },
        "org-a",
      ),
      false,
    );
  });

  test("breaks identical score, usage, and name ties deterministically by assetId regardless of input order", () => {
    const baseRec: Omit<AssetIntelSourceRecord, "id"> = {
      name: "identical_asset.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 1000,
      width: 1080,
      height: 1920,
      duration: null,
      tags: ["hero"],
      rightsNote: "",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      archivedAt: null,
      generationCount: 0,
      renderUsageCount: 1,
    };
    const a: AssetIntelSourceRecord = {
      ...baseRec,
      id: "00000000-0000-4000-8000-000000000001",
    };
    const b: AssetIntelSourceRecord = {
      ...baseRec,
      id: "00000000-0000-4000-8000-000000000002",
    };
    const c: AssetIntelSourceRecord = {
      ...baseRec,
      id: "00000000-0000-4000-8000-000000000003",
    };
    const query = assetRecommendQuerySchema.parse({ q: "hero", take: 3 });
    const r1 = recommendReusableAssets({
      organizationId: "org-tie",
      assets: [a, b, c],
      query,
    });
    const r2 = recommendReusableAssets({
      organizationId: "org-tie",
      assets: [c, a, b],
      query,
    });
    assert.deepEqual(
      r1.recommendations.map((x) => x.assetId),
      [a.id, b.id, c.id],
    );
    assert.deepEqual(
      r2.recommendations.map((x) => x.assetId),
      [a.id, b.id, c.id],
    );
  });

  test("does not equate rights notes with legal clearance and rejects raw rightsNote exposure", () => {
    const query = assetRecommendQuerySchema.parse({ q: "editorial", take: 5 });
    const res = recommendReusableAssets({
      organizationId: "org-rights",
      assets: [
        {
          id: "00000000-0000-4000-8000-000000000011",
          name: "plain_photo.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 500,
          width: 1080,
          height: 1080,
          duration: null,
          tags: [],
          rightsNote: "Editorial license PRIVATE_CLAUSE_912",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          archivedAt: null,
          generationCount: 0,
          renderUsageCount: 0,
        },
      ],
      query,
    });
    assert.equal(res.recommendations.length, 1);
    assert.equal(res.recommendations[0]?.rightsNotePresent, true);
    assert.ok(
      res.recommendations[0]?.matchReasons.some((r) =>
        /not clearance/i.test(r),
      ),
    );
    assert.equal(JSON.stringify(res).includes("PRIVATE_CLAUSE_912"), false);
    assert.equal(
      isValidRecommendationItems([
        { matchReasons: [], rightsNote: "should-reject" },
      ]),
      false,
    );
    assert.equal(
      isValidAssetRecommendations(
        {
          organizationId: "org-a",
          shouldReuseExisting: false,
          guidance: "ok",
          recommendations: [{ matchReasons: [], rightsNote: "leak" }],
        },
        "org-a",
      ),
      false,
    );
  });

  test("validates incremental page merge, deduplication, and browser coverage/announcement helpers", () => {
    const baseItem = {
      kind: "IMAGE" as const,
      primaryCategory: "PRODUCT" as const,
      aspectProfile: "PORTRAIT_9_16" as const,
      compatiblePresets: ["9:16" as const],
      provenance: "UPLOADED" as const,
      tags: ["bottle"],
      matchReasons: ["Tag match: bottle"],
      rightsNotePresent: false,
    };
    const p1: AssetRecommendationResult = {
      readOnly: true,
      organizationId: "org-m",
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: false,
      guidance: "Partial",
      coverage: {
        complete: false,
        exhausted: false,
        evaluatedAssets: 2,
        totalTenantAssets: 4,
        pageEvaluatedAssets: 2,
        activeInspectedAssets: 2,
        archivedSkippedAssets: 0,
        filterEligibleAssets: 2,
        matchedAssets: 1,
        snapshotMode: ASSET_REUSE_SNAPSHOT_MODE,
        disclosure: "Partial",
      },
      nextCursor: "cur-2",
      recommendations: [
        {
          ...baseItem,
          assetId: "00000000-0000-4000-8000-000000000020",
          name: "alpha.png",
          score: 30,
          renderUsageCount: 0,
        },
      ],
    };
    const p2: AssetRecommendationResult = {
      readOnly: true,
      organizationId: "org-m",
      analysisBasis: "METADATA_HEURISTIC",
      query: "  BOTTLE  ",
      shouldReuseExisting: true,
      guidance: "Reuse",
      coverage: {
        complete: true,
        exhausted: true,
        evaluatedAssets: 4,
        totalTenantAssets: 4,
        pageEvaluatedAssets: 2,
        activeInspectedAssets: 3,
        archivedSkippedAssets: 1,
        filterEligibleAssets: 3,
        matchedAssets: 2,
        snapshotMode: ASSET_REUSE_SNAPSHOT_MODE,
        disclosure: null,
      },
      nextCursor: null,
      recommendations: [
        {
          ...baseItem,
          assetId: "00000000-0000-4000-8000-000000000010",
          name: "alpha.png",
          score: 30,
          renderUsageCount: 0,
        },
        {
          ...baseItem,
          assetId: "00000000-0000-4000-8000-000000000020",
          name: "alpha.png",
          score: 60,
          renderUsageCount: 1,
        },
      ],
    };

    const merged = mergeAssetRecommendationPages({
      prior: p1,
      page: p2,
      take: 2,
    });
    assert.equal(merged.recommendations.length, 2);
    // Latest page observation wins for duplicate ID and sorts first by higher score.
    assert.equal(
      merged.recommendations[0]?.assetId,
      "00000000-0000-4000-8000-000000000020",
    );
    assert.equal(merged.recommendations[0]?.score, 60);
    assert.equal(
      merged.recommendations[1]?.assetId,
      "00000000-0000-4000-8000-000000000010",
    );
    assert.equal(merged.shouldReuseExisting, true);
    assert.equal(merged.nextCursor, null);
    assert.equal(
      compareAssetRecommendations(
        merged.recommendations[0]!,
        merged.recommendations[1]!,
      ) < 0,
      true,
    );

    assert.throws(() =>
      mergeAssetRecommendationPages({
        prior: p1,
        page: { ...p2, organizationId: "org-other" },
        take: 2,
      }),
    );
    assert.throws(() =>
      mergeAssetRecommendationPages({
        prior: p1,
        page: { ...p2, query: "different" },
        take: 2,
      }),
    );

    // Browser coverage validation rejects contradictory states
    assert.equal(isValidAssetReuseCoverage(p1.coverage, "cur-2"), true);
    assert.equal(isValidAssetReuseCoverage(p1.coverage, null), false);
    assert.equal(
      isValidAssetReuseCoverage(p2.coverage, "cur-unexpected"),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        {
          ...p1.coverage,
          activeInspectedAssets: 1,
          archivedSkippedAssets: 0,
        },
        "cur-2",
      ),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        { ...p2.coverage, snapshotMode: "FROZEN" },
        null,
      ),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        { ...p1.coverage, pageEvaluatedAssets: 3 },
        "cur-2",
      ),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        { ...p1.coverage, filterEligibleAssets: 3 },
        "cur-2",
      ),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage({ ...p1.coverage, matchedAssets: 3 }, "cur-2"),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage({ ...p2.coverage, totalActiveAssets: 5 }, null),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        { ...p2.coverage, boundaryCreatedAt: "not-a-date" },
        null,
      ),
      false,
    );
    assert.equal(
      isValidAssetReuseCoverage(
        {
          ...p1.coverage,
          inventoryChanged: false,
          newerAssetsSinceStart: 1,
        },
        "cur-2",
      ),
      false,
    );

    assert.equal(formatReuseStatusLabel(p1.coverage), "Partial scan");
    assert.equal(
      formatReuseStatusLabel(p2.coverage),
      "Older history exhausted",
    );
    assert.equal(
      formatReuseStatusLabel({ ...p2.coverage, inventoryChanged: true }),
      "Library changed during search",
    );
    assert.match(
      formatReuseCoverageSummary(p2.coverage),
      /Searched 4 of 4 workspace assets/,
    );
    assert.match(
      formatReusePageAnnouncement({
        isContinuation: true,
        page: { ...p2, recommendations: [] },
        mergedCount: 2,
      }),
      /no new matches found/i,
    );
  });

  test("AssetReuseCursorCodec binds workspace, normalized filters, pageSize, boundary, counters, and TTL", () => {
    const codec = new AssetReuseCursorCodec("unit-test-hmac-secret-12345");
    const orgA = "11111111-1111-4111-8111-111111111111";
    const orgB = "22222222-2222-4222-8222-222222222222";
    const bId = "33333333-3333-4333-8333-333333333333";
    const cId = "44444444-4444-4444-8444-444444444444";
    const fh1 = hashAssetReuseFilters(
      assetRecommendQuerySchema.parse({ q: "Serum Bottle", take: 10 }),
      2000,
    );
    const fh1Norm = hashAssetReuseFilters(
      assetRecommendQuerySchema.parse({ q: "  serum   bottle  ", take: 10 }),
      2000,
    );
    const fhDiffSize = hashAssetReuseFilters(
      assetRecommendQuerySchema.parse({ q: "serum bottle", take: 10 }),
      500,
    );
    const fhDiffQuery = hashAssetReuseFilters(
      assetRecommendQuerySchema.parse({ q: "serum jar", take: 10 }),
      2000,
    );
    assert.equal(fh1, fh1Norm);

    const nowMs = Date.parse("2026-12-26T10:00:00.000Z");
    const token = codec.encode(
      {
        organizationId: orgA,
        filterHash: fh1,
        boundaryCreatedAt: new Date("2026-12-26T09:00:00.000Z"),
        boundaryId: bId,
        cursorCreatedAt: new Date("2026-12-25T09:00:00.000Z"),
        cursorId: cId,
        evaluatedAssets: 20,
        activeInspectedAssets: 18,
        archivedSkippedAssets: 2,
        filterEligibleAssets: 12,
        matchedAssets: 3,
        totalAtStart: 50,
      },
      nowMs,
    );

    const decoded = codec.decode(token, orgA, fh1Norm, nowMs + 1000);
    assert.equal(decoded.evaluatedAssets, 20);
    assert.equal(decoded.archivedSkippedAssets, 2);
    assert.equal(decoded.boundaryId, bId);
    assert.equal(decoded.cursorId, cId);

    // Reject wrong org, altered filter/pageSize, tampered signature, malformed, expired, and tampered counters.
    assert.throws(() => codec.decode(token, orgB, fh1, nowMs + 1000));
    assert.throws(() => codec.decode(token, orgA, fhDiffSize, nowMs + 1000));
    assert.throws(() => codec.decode(token, orgA, fhDiffQuery, nowMs + 1000));
    assert.throws(() => codec.decode(`${token}a`, orgA, fh1, nowMs + 1000));
    assert.throws(() => codec.decode("a.b.c", orgA, fh1, nowMs + 1000));
    assert.throws(() => codec.decode("no-dot", orgA, fh1, nowMs + 1000));
    assert.throws(
      () => codec.decode(token, orgA, fh1, nowMs + ASSET_REUSE_CURSOR_TTL_MS),
      /expired/i,
    );
    assert.throws(() => assetRecommendQuerySchema.parse({ pageSize: 2001 }));
    assert.throws(() => assetRecommendQuerySchema.parse({ pageSize: 0 }));
    assert.throws(() => assetRecommendQuerySchema.parse({ cursor: "   " }));

    // Tampered payload with valid secret mismatch check (act + arch !== ev)
    const badCounterToken = codec.encode(
      {
        organizationId: orgA,
        filterHash: fh1,
        boundaryCreatedAt: new Date("2026-12-26T09:00:00.000Z"),
        boundaryId: bId,
        cursorCreatedAt: new Date("2026-12-25T09:00:00.000Z"),
        cursorId: cId,
        evaluatedAssets: 20,
        activeInspectedAssets: 19,
        archivedSkippedAssets: 2,
        filterEligibleAssets: 12,
        matchedAssets: 3,
        totalAtStart: 50,
      },
      nowMs,
    );
    assert.throws(() => codec.decode(badCounterToken, orgA, fh1, nowMs + 1000));
  });

  describe("PGlite bounded continuation, equivalence, concurrency, and >2,000 benchmark", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: AssetIntelligenceService;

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
      service = new AssetIntelligenceService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("incremental top-K across narrow pages with same-ms ties and zero-match pages matches one-pass reference exactly", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Reuse Equivalence",
          email: `reuse-eq-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Reuse Equivalence Org" },
      });
      const orgForeign = await prisma.organization.create({
        data: { name: "Reuse Foreign Org" },
      });

      const tiedTs = new Date("2026-05-01T12:00:00.000Z");
      const fixtures: Array<{
        id: string;
        name: string;
        tags: string[];
        createdAt: Date;
        archivedAt: Date | null;
        renderUses: number;
      }> = [
        // Page 1 (3 rows): 1 archived + 2 zero-match fillers sharing identical ms timestamp
        {
          id: "00000000-0000-4000-8000-000000000101",
          name: "aurora_archived_lookalike.png",
          tags: ["aurora", "hero"],
          createdAt: tiedTs,
          archivedAt: new Date("2026-05-02T00:00:00.000Z"),
          renderUses: 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000102",
          name: "filler_a.png",
          tags: ["other"],
          createdAt: tiedTs,
          archivedAt: null,
          renderUses: 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000103",
          name: "filler_b.png",
          tags: ["other"],
          createdAt: tiedTs,
          archivedAt: null,
          renderUses: 0,
        },
        // Page 2 (3 rows): exact tied name/score/usage across page boundary + zero-match row
        {
          id: "00000000-0000-4000-8000-000000000104",
          name: "aurora_tie.png",
          tags: ["aurora"],
          createdAt: tiedTs,
          archivedAt: null,
          renderUses: 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000105",
          name: "filler_c.png",
          tags: ["other"],
          createdAt: tiedTs,
          archivedAt: null,
          renderUses: 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000106",
          name: "aurora_tie.png",
          tags: ["aurora"],
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
          archivedAt: null,
          renderUses: 0,
        },
        // Page 3 (3 rows): exact boundary (total = 9, pageSize = 3 -> no empty page 4!)
        {
          id: "00000000-0000-4000-8000-000000000107",
          name: "aurora_tie.png",
          tags: ["aurora"],
          createdAt: new Date("2026-03-01T00:00:00.000Z"),
          archivedAt: null,
          renderUses: 0,
        },
        {
          id: "00000000-0000-4000-8000-000000000108",
          name: "aurora_best_hero.png",
          tags: ["aurora", "hero", "serum"],
          createdAt: new Date("2026-02-01T00:00:00.000Z"),
          archivedAt: null,
          renderUses: 2,
        },
        {
          id: "00000000-0000-4000-8000-000000000109",
          name: "filler_d.png",
          tags: ["none"],
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          archivedAt: null,
          renderUses: 0,
        },
      ];

      await prisma.asset.createMany({
        data: fixtures.map((f) => ({
          id: f.id,
          organizationId: org.id,
          name: f.name,
          kind: "IMAGE" as const,
          mimeType: "image/png",
          bytes: 1000,
          sha256: `eq-sha-${f.id}`,
          objectKey: `secret/eq-${f.id}`,
          width: f.name.startsWith("filler_") ? 1920 : 1080,
          height: f.name.startsWith("filler_") ? 1080 : 1920,
          tags: f.tags,
          rightsNote: "",
          createdBy: user.id,
          createdAt: f.createdAt,
          archivedAt: f.archivedAt,
        })),
      });

      // Cross-tenant identical lookalike must never appear
      const foreignAsset = await prisma.asset.create({
        data: {
          organizationId: orgForeign.id,
          name: "aurora_best_hero.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          sha256: `eq-foreign-${randomUUID()}`,
          objectKey: `secret/eq-foreign-${randomUUID()}`,
          width: 1080,
          height: 1920,
          tags: ["aurora", "hero", "serum"],
          createdBy: user.id,
          createdAt: new Date("2026-06-01T00:00:00.000Z"),
        },
      });

      // Seed 2 valid tenant renders for best hero + 1 foreign render referencing best hero ID
      const content = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Alpha Content",
          platform: "Instagram",
          format: "Reel",
          status: "DRAFT",
          createdBy: user.id,
        },
      });
      const foreignContent = await prisma.contentItem.create({
        data: {
          organizationId: orgForeign.id,
          title: "Foreign Content",
          platform: "Instagram",
          format: "Reel",
          status: "DRAFT",
          createdBy: user.id,
        },
      });
      const r1 = await prisma.renderJob.create({
        data: {
          organizationId: org.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "eq-r1",
          snapshot: {},
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });
      const r2 = await prisma.renderJob.create({
        data: {
          organizationId: org.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "eq-r2",
          snapshot: {},
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });
      const rForeign = await prisma.renderJob.create({
        data: {
          organizationId: orgForeign.id,
          contentId: foreignContent.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "eq-rf",
          snapshot: {},
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });
      await prisma.renderInput.createMany({
        data: [
          { renderId: r1.id, assetId: "00000000-0000-4000-8000-000000000108" },
          { renderId: r2.id, assetId: "00000000-0000-4000-8000-000000000108" },
          {
            renderId: rForeign.id,
            assetId: "00000000-0000-4000-8000-000000000108",
          },
        ],
      });

      const query = {
        q: "aurora hero serum",
        kind: "IMAGE",
        aspect: "9:16",
        take: 3,
      };
      let cursor: string | null = null;
      let acc: AssetRecommendationResult | null = null;
      const pagesSeen: AssetRecommendationResult[] = [];
      for (let i = 0; i < 5; i += 1) {
        const page = await service.getRecommendations(
          org.id,
          cursor ? { ...query, cursor } : query,
          { assetLimit: 3 },
        );
        pagesSeen.push(page);
        acc = acc
          ? mergeAssetRecommendationPages({
              prior: acc,
              page,
              take: query.take,
            })
          : page;
        cursor = page.nextCursor ?? null;
        if (!cursor) break;
      }

      assert.equal(pagesSeen.length, 3, "Exact 9/3 boundary must take 3 pages");
      assert.equal(pagesSeen[0]?.recommendations.length, 0);
      assert.equal(typeof pagesSeen[0]?.nextCursor, "string");
      assert.equal(pagesSeen[2]?.coverage.complete, true);
      assert.equal(pagesSeen[2]?.coverage.exhausted, true);
      assert.equal(pagesSeen[2]?.coverage.evaluatedAssets, 9);
      assert.equal(pagesSeen[2]?.coverage.activeInspectedAssets, 8);
      assert.equal(pagesSeen[2]?.coverage.archivedSkippedAssets, 1);

      const onePass = recommendReusableAssets({
        organizationId: org.id,
        assets: fixtures.map((f) => ({
          id: f.id,
          name: f.name,
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          width: f.name.startsWith("filler_") ? 1920 : 1080,
          height: f.name.startsWith("filler_") ? 1080 : 1920,
          duration: null,
          tags: f.tags,
          rightsNote: "",
          createdAt: f.createdAt,
          archivedAt: f.archivedAt,
          generationCount: 0,
          renderUsageCount: f.renderUses,
        })),
        query: assetRecommendQuerySchema.parse(query),
      });

      assert.deepEqual(
        acc!.recommendations.map((r) => [
          r.assetId,
          r.score,
          r.renderUsageCount,
        ]),
        onePass.recommendations.map((r) => [
          r.assetId,
          r.score,
          r.renderUsageCount,
        ]),
      );
      assert.equal(
        acc!.recommendations.some((r) => r.assetId === foreignAsset.id),
        false,
      );
      assert.deepEqual(findForbiddenAssetIntelFields(acc), []);
    });

    test("concurrent insert, archive, and delete regressions disclose inventory shifts honestly without crashing", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Reuse Concurrency",
          email: `reuse-conc-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Reuse Concurrency Org" },
      });

      const oldest = await prisma.asset.create({
        data: {
          organizationId: org.id,
          name: "late_match.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          sha256: `conc-1-${randomUUID()}`,
          objectKey: `secret/conc-1-${randomUUID()}`,
          tags: ["campaign"],
          createdBy: user.id,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });
      const midArchived = await prisma.asset.create({
        data: {
          organizationId: org.id,
          name: "mid_match.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          sha256: `conc-2-${randomUUID()}`,
          objectKey: `secret/conc-2-${randomUUID()}`,
          tags: ["campaign"],
          createdBy: user.id,
          createdAt: new Date("2026-02-01T00:00:00.000Z"),
        },
      });
      await prisma.asset.createMany({
        data: [0, 1].map((idx) => ({
          organizationId: org.id,
          name: `newest_${idx}.png`,
          kind: "IMAGE" as const,
          mimeType: "image/png",
          bytes: 1000,
          sha256: `conc-new-${idx}-${randomUUID()}`,
          objectKey: `secret/conc-new-${idx}-${randomUUID()}`,
          tags: ["other"],
          createdBy: user.id,
          createdAt: new Date(`2026-06-0${idx + 1}T00:00:00.000Z`),
        })),
      });

      const page1 = await service.getRecommendations(
        org.id,
        { q: "campaign" },
        { assetLimit: 2 },
      );
      assert.equal(page1.coverage.totalTenantAssets, 4);
      assert.equal(typeof page1.nextCursor, "string");

      // Insert a newer asset and archive an older asset before page 2 runs.
      await prisma.asset.create({
        data: {
          organizationId: org.id,
          name: "inserted_mid_search.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          sha256: `conc-ins-${randomUUID()}`,
          objectKey: `secret/conc-ins-${randomUUID()}`,
          tags: ["campaign"],
          createdBy: user.id,
          createdAt: new Date("2026-07-01T00:00:00.000Z"),
        },
      });
      await prisma.asset.update({
        where: { id: midArchived.id },
        data: { archivedAt: new Date("2026-07-02T00:00:00.000Z") },
      });

      const page2 = await service.getRecommendations(
        org.id,
        { q: "campaign", cursor: page1.nextCursor! },
        { assetLimit: 2 },
      );
      assert.equal(page2.coverage.exhausted, true);
      assert.equal(page2.coverage.inventoryChanged, true);
      assert.equal(page2.coverage.complete, false);
      assert.equal(page2.coverage.newerAssetsSinceStart, 1);
      assert.equal(page2.coverage.archivedSkippedAssets, 1);
      assert.match(page2.coverage.disclosure ?? "", /start a fresh search/i);
      assert.ok(
        page2.coverage.disclosure?.includes(
          "cannot detect every edit or archive",
        ),
      );
      assert.deepEqual(
        page2.recommendations.map((r) => r.assetId),
        [oldest.id],
      );

      // Single-page read-only REPEATABLE READ transaction prevents split reads
      // when concurrent archive/insert executes outside the snapshot.
      const singleOrg = await prisma.organization.create({
        data: { name: "Single Page Snapshot Org" },
      });
      const singleAsset = await prisma.asset.create({
        data: {
          organizationId: singleOrg.id,
          name: "snapshot_hero.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1000,
          sha256: `snap-1-${randomUUID()}`,
          objectKey: `secret/snap-1-${randomUUID()}`,
          tags: ["snapshot"],
          createdBy: user.id,
        },
      });
      let txCount = 0;
      let readOnlySeen = false;
      let outerQueryCalls = 0;
      const snapshotDb = {
        organization: {
          findUnique: () => {
            outerQueryCalls += 1;
            throw new Error("Expected organization read inside transaction");
          },
        },
        $queryRaw: () => {
          outerQueryCalls += 1;
          throw new Error("Expected $queryRaw inside transaction");
        },
        $transaction: async (fn: any, opts: any) => {
          txCount += 1;
          assert.equal(opts?.isolationLevel, "RepeatableRead");
          return prisma.$transaction(async (tx) => {
            const txWrap = {
              organization: tx.organization,
              $executeRaw: async (...args: any[]) => {
                const sqlText = Array.isArray(args[0]?.strings)
                  ? args[0].strings.join("?")
                  : String(args[0]);
                if (/SET TRANSACTION READ ONLY/i.test(sqlText)) {
                  readOnlySeen = true;
                }
                return (tx.$executeRaw as any)(...args);
              },
              $queryRaw: (...args: any[]) => (tx.$queryRaw as any)(...args),
            };
            return fn(txWrap);
          }, opts);
        },
      };
      const snapshotService = new AssetIntelligenceService(snapshotDb as any);
      const snapPage = await snapshotService.getRecommendations(singleOrg.id, {
        q: "snapshot",
      });
      assert.equal(txCount, 1);
      assert.equal(readOnlySeen, true);
      assert.equal(outerQueryCalls, 0);
      assert.deepEqual(
        snapPage.recommendations.map((r) => r.assetId),
        [singleAsset.id],
      );
      assert.equal(snapPage.coverage.totalTenantAssets, 1);
      assert.equal(snapPage.coverage.activeInspectedAssets, 1);
      assert.equal(snapPage.coverage.totalActiveAssets, 1);

      // Verify PostgreSQL enforces READ ONLY inside the transaction.
      await assert.rejects(
        () =>
          prisma.$transaction(
            async (tx) => {
              await tx.$executeRaw`SET TRANSACTION READ ONLY`;
              await tx.asset.update({
                where: { id: singleAsset.id },
                data: { archivedAt: new Date() },
              });
            },
            { isolationLevel: "RepeatableRead" },
          ),
        /read-only/i,
      );

      // Delete remaining older row before page 2 on a second scan -> clean empty exhaustion.
      const fresh1 = await service.getRecommendations(
        org.id,
        { q: "campaign" },
        { assetLimit: 2 },
      );
      await prisma.asset.delete({ where: { id: oldest.id } });
      await prisma.asset.delete({ where: { id: midArchived.id } });
      const fresh2 = await service.getRecommendations(
        org.id,
        { q: "campaign", cursor: fresh1.nextCursor! },
        { assetLimit: 2 },
      );
      assert.equal(fresh2.nextCursor, null);
      assert.equal(fresh2.coverage.exhausted, true);
      assert.equal(fresh2.coverage.inventoryChanged, true);
      assert.equal(fresh2.coverage.complete, false);
    });

    test("benchmark: bounded >2,000-asset continuation uses constant O(1) queries with zero ContentItem scans or writes", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Reuse Benchmark",
          email: `reuse-bench-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Reuse Benchmark 2050 Org" },
      });

      const idealOld = await prisma.asset.create({
        data: {
          organizationId: org.id,
          name: "monsoon_packaging_hero.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 5000,
          sha256: `bench-ideal-${randomUUID()}`,
          objectKey: `secret/bench-ideal-${randomUUID()}`,
          width: 1080,
          height: 1920,
          tags: ["monsoon", "packaging", "hero"],
          rightsNote: "Brand shoot BENCH_SECRET_RIGHTS",
          createdBy: user.id,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      });

      const baseMs = new Date("2026-06-01T00:00:00.000Z").getTime();
      await prisma.asset.createMany({
        data: Array.from({ length: 2049 }, (_, i) => ({
          organizationId: org.id,
          name: `bench_filler_${i}.png`,
          kind: "IMAGE" as const,
          mimeType: "image/png",
          bytes: 1000,
          sha256: `bench-fill-${i}-${randomUUID()}`,
          objectKey: `secret/bench-fill-${i}-${randomUUID()}`,
          tags: ["generic"],
          createdBy: user.id,
          createdAt: new Date(baseMs + i * 1000),
        })),
      });

      let txCalls = 0;
      let readOnlyCalls = 0;
      let queryCalls = 0;
      const sqlStatements: string[] = [];
      const countedDb = {
        $transaction: async (fn: any, opts: any) => {
          txCalls += 1;
          assert.equal(opts?.isolationLevel, "RepeatableRead");
          return prisma.$transaction(async (tx) => {
            const txWrap = {
              organization: tx.organization,
              $executeRaw: async (...args: any[]) => {
                const sqlText = Array.isArray(args[0]?.strings)
                  ? args[0].strings.join("?")
                  : String(args[0]);
                if (/SET TRANSACTION READ ONLY/i.test(sqlText)) {
                  readOnlyCalls += 1;
                }
                return (tx.$executeRaw as any)(...args);
              },
              $queryRaw: async (...args: any[]) => {
                queryCalls += 1;
                const sqlText = Array.isArray(args[0]?.strings)
                  ? args[0].strings.join("?")
                  : String(args[0]);
                sqlStatements.push(sqlText);
                return (tx.$queryRaw as any)(...args);
              },
            };
            return fn(txWrap);
          }, opts);
        },
      };
      const countedService = new AssetIntelligenceService(countedDb as any);

      const t0 = performance.now();
      const p1 = await countedService.getRecommendations(org.id, {
        q: "monsoon packaging hero",
      });
      const p1Ms = Number((performance.now() - t0).toFixed(1));
      const p1Queries = queryCalls;

      assert.equal(p1.recommendations.length, 0);
      assert.equal(p1.coverage.evaluatedAssets, 2000);
      assert.equal(p1.coverage.totalTenantAssets, 2050);
      assert.equal(p1.coverage.complete, false);
      assert.equal(p1.coverage.exhausted, false);
      assert.equal(typeof p1.nextCursor, "string");
      assert.equal(txCalls, 1);
      assert.equal(readOnlyCalls, 1);
      assert.equal(
        p1Queries,
        4,
        "Expected 4 raw SQL queries on active page (asset + count + gen + render)",
      );

      queryCalls = 0;
      const t1 = performance.now();
      const p2 = await countedService.getRecommendations(org.id, {
        q: "monsoon packaging hero",
        cursor: p1.nextCursor!,
      });
      const p2Ms = Number((performance.now() - t1).toFixed(1));
      const p2Queries = queryCalls;

      assert.equal(p2.coverage.evaluatedAssets, 2050);
      assert.equal(p2.coverage.pageEvaluatedAssets, 50);
      assert.equal(p2.coverage.complete, true);
      assert.equal(p2.coverage.exhausted, true);
      assert.equal(p2.nextCursor, null);
      assert.equal(p2.shouldReuseExisting, true);
      assert.equal(p2.recommendations[0]?.assetId, idealOld.id);
      assert.equal(txCalls, 2);
      assert.equal(readOnlyCalls, 2);
      assert.equal(
        p2Queries,
        4,
        "Expected constant 4 raw SQL queries on continuation page",
      );

      // Zero ContentItem.scenes JSON scan and zero writes in any SQL query.
      for (const sql of sqlStatements) {
        assert.equal(sql.includes("jsonb_array_elements"), false);
        assert.equal(/\b(INSERT|UPDATE|DELETE)\b/i.test(sql), false);
      }
      assert.equal(
        JSON.stringify({ p1, p2 }).includes("BENCH_SECRET_RIGHTS"),
        false,
      );

      console.info(
        `[asset-reuse-pglite-benchmark] totalAssets=2050 p1RawQueries=${p1Queries} p1Ms=${p1Ms} p2RawQueries=${p2Queries} p2Ms=${p2Ms}`,
      );
    });
  });
});
