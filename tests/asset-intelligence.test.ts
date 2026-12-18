import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  ASSET_CATEGORIES,
  ASSET_INTELLIGENCE_BASIS,
  ASSET_INTELLIGENCE_NOTICE,
  ASSET_INTEL_CSV_HEADERS,
  assetExportQuerySchema,
  assetOverviewQuerySchema,
  assetRecommendQuerySchema,
  buildAssetIntelligenceOverview,
  classifyAspectFit,
  classifyAssetMetadata,
  extractContentSceneLinks,
  findForbiddenAssetIntelFields,
  normalizeAssetFilename,
  recommendReusableAssets,
  serializeAssetIntelligenceCsv,
  tokenizeText,
  type AssetIntelSourceRecord,
  type ContentSceneReferenceInput,
} from "../packages/core/asset-intelligence";
import { AssetIntelligenceService } from "../dist/apps/api/src/asset-intelligence";

function parseRfc4180Csv(raw: string): string[][] {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe("ASSET-INTEL-01A-D: Unit Contracts & PGlite Isolation", () => {
  test("classifies visual, audio, logo, people, product, background, object, scene and uncategorized assets deterministically", () => {
    assert.deepEqual(tokenizeText("Studio-BG_founder_bottle.png"), [
      "studio",
      "bg",
      "founder",
      "bottle",
      "background",
    ]);
    assert.equal(
      normalizeAssetFilename("  Product   Shot.PNG "),
      "product shot.png",
    );

    const logo = classifyAssetMetadata({
      name: "brand_wordmark_dark.png",
      kind: "IMAGE",
      tags: ["primary"],
      rightsNote: "Brand mark owned",
      width: 1080,
      height: 1080,
    });
    assert.equal(logo.primaryCategory, "LOGO");
    assert.equal(logo.aspectProfile, "SQUARE_1_1");
    assert.deepEqual(logo.compatiblePresets, ["1:1"]);

    const founder = classifyAssetMetadata({
      name: "host-interview.mp4",
      kind: "VIDEO",
      tags: ["founder"],
      rightsNote: "Creator consent signed",
      width: 1080,
      height: 1920,
    });
    assert.equal(founder.primaryCategory, "PEOPLE");
    assert.equal(founder.aspectProfile, "PORTRAIT_9_16");
    assert.deepEqual(founder.compatiblePresets, ["9:16"]);

    const product = classifyAssetMetadata({
      name: "serum-bottle-v2.jpg",
      kind: "IMAGE",
      tags: ["sku", "packaging"],
      rightsNote: "",
      width: 1920,
      height: 1080,
    });
    assert.equal(product.primaryCategory, "PRODUCT");
    assert.equal(product.aspectProfile, "LANDSCAPE_16_9");
    assert.deepEqual(product.compatiblePresets, ["16:9"]);

    const bg = classifyAssetMetadata({
      name: "warm_gradient_01.png",
      kind: "IMAGE",
      tags: ["backdrop"],
      rightsNote: "",
      width: 1200,
      height: 1500,
    });
    assert.equal(bg.primaryCategory, "BACKGROUND");
    assert.equal(bg.aspectProfile, "CUSTOM");
    assert.deepEqual(bg.compatiblePresets, []);

    const obj = classifyAssetMetadata({
      name: "prop-overlay-cutout.png",
      kind: "IMAGE",
      tags: [],
      rightsNote: "",
      width: null,
      height: null,
    });
    assert.equal(obj.primaryCategory, "OBJECT");
    assert.equal(obj.aspectProfile, "CUSTOM");

    const voice = classifyAssetMetadata({
      name: "intro_vo.wav",
      kind: "AUDIO",
      tags: ["narration"],
      rightsNote: "",
      width: null,
      height: null,
    });
    assert.equal(voice.primaryCategory, "VOICEOVER");
    assert.equal(voice.aspectProfile, "AUDIO");
    assert.deepEqual(voice.compatiblePresets, ["9:16", "16:9", "1:1"]);

    const audioFallback = classifyAssetMetadata({
      name: "chime_440hz.mp3",
      kind: "AUDIO",
      tags: [],
      rightsNote: "",
      width: null,
      height: null,
    });
    assert.equal(audioFallback.primaryCategory, "AUDIO_BED");

    const videoFallback = classifyAssetMetadata({
      name: "downtown_aerial.mp4",
      kind: "VIDEO",
      tags: [],
      rightsNote: "",
      width: 1080,
      height: 1920,
    });
    assert.equal(videoFallback.primaryCategory, "SCENE");

    const imgFallback = classifyAssetMetadata({
      name: "untitled_12.png",
      kind: "IMAGE",
      tags: [],
      rightsNote: "",
      width: 1000,
      height: 1000,
    });
    assert.equal(imgFallback.primaryCategory, "UNCATEGORIZED");

    assert.deepEqual(
      classifyAspectFit({ kind: "IMAGE", width: 0, height: 100 }),
      { aspectProfile: "CUSTOM", aspectRatio: null, compatiblePresets: [] },
    );
  });

  test("validates strict overview, recommendation and export query schemas", () => {
    const overviewDefaults = assetOverviewQuerySchema.parse({});
    assert.equal(overviewDefaults.archived, "false");
    assert.equal(overviewDefaults.take, 20);
    assert.equal(overviewDefaults.skip, 0);

    assert.throws(() => assetOverviewQuerySchema.parse({ unknownKey: "x" }));
    assert.throws(() => assetOverviewQuerySchema.parse({ take: "51" }));
    assert.throws(() =>
      assetOverviewQuerySchema.parse({ category: "INVALID" }),
    );

    const recParsed = assetRecommendQuerySchema.parse({
      q: "bottle portrait",
      kind: "IMAGE",
      aspect: "9:16",
      take: "5",
    });
    assert.equal(recParsed.aspect, "9:16");
    assert.equal(recParsed.take, 5);
    assert.throws(() => assetRecommendQuerySchema.parse({ take: "25" }));

    const expParsed = assetExportQuerySchema.parse({
      format: "csv",
      provenance: "AI_GENERATED",
      archived: "all",
    });
    assert.equal(expParsed.format, "csv");
    assert.equal(expParsed.provenance, "AI_GENERATED");
    assert.throws(() => assetExportQuerySchema.parse({ extra: 1 }));
  });

  test("detects duplicate filenames, archived assets in active drafts, and ranks reuse candidates before generating", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const assets: AssetIntelSourceRecord[] = [
      {
        id: "a-product",
        name: "serum_bottle.png",
        kind: "IMAGE",
        mimeType: "image/png",
        bytes: 4096,
        width: 1080,
        height: 1920,
        duration: null,
        tags: ["skincare", "hero"],
        rightsNote: "Studio product shoot owned",
        createdAt: new Date(now.getTime() - 1000),
        archivedAt: null,
        generationCount: 0,
        renderUsageCount: 2,
      },
      {
        id: "a-dup-archived",
        name: "  Serum_Bottle.PNG ",
        kind: "IMAGE",
        mimeType: "image/png",
        bytes: 3000,
        width: 1080,
        height: 1920,
        duration: null,
        tags: ["old"],
        rightsNote: "Old take",
        createdAt: new Date(now.getTime() - 2000),
        archivedAt: new Date(now.getTime() - 500),
        generationCount: 0,
        renderUsageCount: 0,
      },
      {
        id: "a-ai-voice",
        name: "founder_vo.wav",
        kind: "AUDIO",
        mimeType: "audio/wav",
        bytes: 8000,
        width: null,
        height: null,
        duration: 12.4,
        tags: [],
        rightsNote: "Synthetic narration generated internally",
        createdAt: now,
        archivedAt: null,
        generationCount: 1,
        renderUsageCount: 0,
      },
    ];

    const contents: ContentSceneReferenceInput[] = [
      {
        id: "c-draft",
        title: "Holiday Serum Reel",
        status: "DRAFT",
        platform: "Instagram",
        scenes: [
          {
            id: "s1",
            visualAssetId: "a-dup-archived",
            audioAssetId: "a-ai-voice",
          },
          { id: "s2", visualAssetId: "a-product", audioAssetId: null },
        ],
      },
    ];

    const { linksByAsset } = extractContentSceneLinks(contents);
    assert.equal(linksByAsset.get("a-dup-archived")?.length, 1);
    assert.equal(linksByAsset.get("a-product")?.[0]?.sceneNumber, 2);

    const overview = buildAssetIntelligenceOverview({
      organizationId: "org-1",
      organizationName: "Studio One",
      assets,
      contents,
      query: assetOverviewQuerySchema.parse({ archived: "all" }),
      now,
    });

    assert.equal(overview.analysisBasis, ASSET_INTELLIGENCE_BASIS);
    assert.equal(overview.methodologyNotice, ASSET_INTELLIGENCE_NOTICE);
    assert.equal(overview.summary.activeCount, 2);
    assert.equal(overview.summary.archivedCount, 1);
    assert.equal(overview.summary.uploadedCount, 1);
    assert.equal(overview.summary.aiGeneratedCount, 1);
    assert.equal(overview.summary.untaggedActiveCount, 1);
    assert.equal(overview.summary.unusedActiveCount, 0);
    assert.equal(overview.summary.duplicateNameGroupsCount, 1);
    assert.equal(overview.summary.archivedInActiveDraftsCount, 1);
    assert.equal(overview.categoryBreakdown.length, ASSET_CATEGORIES.length);
    assert.equal(
      overview.warnings.archivedReferencedInDrafts[0]?.assetId,
      "a-dup-archived",
    );
    assert.equal(
      overview.warnings.duplicateFilenameGroups[0]?.normalizedName,
      "serum_bottle.png",
    );

    // Reuse recommendations must ignore archived duplicates and rank the active matching asset high.
    const reuse = recommendReusableAssets({
      organizationId: "org-1",
      assets,
      query: assetRecommendQuerySchema.parse({
        q: "skincare serum bottle",
        kind: "IMAGE",
        aspect: "9:16",
      }),
    });
    assert.equal(reuse.shouldReuseExisting, true);
    assert.equal(reuse.recommendations.length, 1);
    assert.equal(reuse.recommendations[0]?.assetId, "a-product");
    assert.ok(reuse.recommendations[0]!.score >= 35);
    assert.deepEqual(findForbiddenAssetIntelFields({ overview, reuse }), []);
  });

  test("serializes CWE-1236 formula-safe UTF-8 BOM CSV and rejects forbidden fields", () => {
    const overview = buildAssetIntelligenceOverview({
      organizationId: "org-csv",
      organizationName: '=HYPERLINK("https://evil.test")',
      assets: [
        {
          id: "a-evil",
          name: "=CMD('calc')",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 512,
          width: 1080,
          height: 1080,
          duration: null,
          tags: ["  +SUM(1,2)", "Café 🚀 हिंदी"],
          rightsNote: 'Quote "ok"\nLine 2',
          createdAt: new Date("2026-12-18T00:00:00.000Z"),
          archivedAt: null,
          generationCount: 0,
          renderUsageCount: 0,
        },
      ],
      contents: [],
      query: assetOverviewQuerySchema.parse({ archived: "all" }),
      now: new Date("2026-12-18T01:00:00.000Z"),
    });

    const csv = serializeAssetIntelligenceCsv(overview);
    assert.equal(csv.startsWith("\uFEFF"), true);
    const matrix = parseRfc4180Csv(csv);
    assert.deepEqual(matrix[0], [...ASSET_INTEL_CSV_HEADERS]);
    assert.equal(matrix[1]?.[0], "metadata");
    assert.ok(matrix[1]?.[2]?.startsWith("'=HYPERLINK("));
    assert.equal(matrix[2]?.[0], "asset");
    assert.ok(matrix[2]?.[2]?.startsWith("'=CMD("));
    assert.ok(matrix[2]?.[9]?.includes("Café 🚀 हिंदी"));

    assert.throws(() =>
      serializeAssetIntelligenceCsv({
        ...overview,
        items: [
          {
            ...overview.items[0]!,
            sha256: "should-never-leak",
          } as any,
        ],
      }),
    );
  });

  describe("PostgreSQL AssetIntelligenceService Contracts (PGlite)", () => {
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

    test("isolates tenants, builds lineage across drafts/renders/AI generations, and logs exports without secret leakage", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Asset Intel Tester",
          email: `asset-intel-pg-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Alpha Studio" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Beta Studio" },
      });

      const alphaProduct = await prisma.asset.create({
        data: {
          organizationId: orgAlpha.id,
          name: "alpha-product-bottle.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 2048,
          sha256: `sha-alpha-1-${randomUUID()}`,
          objectKey: "secret/alpha/object-key-1",
          width: 1080,
          height: 1920,
          tags: ["product", "serum"],
          rightsNote: "Studio owned",
          createdBy: user.id,
        },
      });
      const alphaArchived = await prisma.asset.create({
        data: {
          organizationId: orgAlpha.id,
          name: "alpha-archived-vo.wav",
          kind: "AUDIO",
          mimeType: "audio/wav",
          bytes: 4096,
          sha256: `sha-alpha-2-${randomUUID()}`,
          objectKey: "secret/alpha/object-key-2",
          duration: 8.5,
          tags: ["voiceover"],
          rightsNote: "Synthetic AI voice",
          createdBy: user.id,
          archivedAt: new Date(),
        },
      });
      const alphaAiLogo = await prisma.asset.create({
        data: {
          organizationId: orgAlpha.id,
          name: "alpha-ai-logo.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 3072,
          sha256: `sha-alpha-ai-${randomUUID()}`,
          objectKey: "secret/alpha/object-key-ai",
          width: 1080,
          height: 1080,
          tags: ["logo"],
          rightsNote: "Generated brand mark",
          createdBy: user.id,
        },
      });
      const betaAsset = await prisma.asset.create({
        data: {
          organizationId: orgBeta.id,
          name: "beta-secret-logo.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1024,
          sha256: `sha-beta-1-${randomUUID()}`,
          objectKey: "secret/beta/object-key",
          width: 1080,
          height: 1080,
          tags: ["secret-beta"],
          rightsNote: "Beta private",
          createdBy: user.id,
        },
      });

      await prisma.mediaGeneration.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "req-hash-1",
          request: { prompt: "hidden-prompt-secret-should-not-leak" },
          configuration: { provider: "mock" },
          state: "SUCCEEDED",
          providerRequestId: "provider-req-secret-1",
          assetId: alphaAiLogo.id,
          quotedCostUsd: 0.04,
          quotedCredits: 1,
          actualCostUsd: 0.04,
          runToken: "run-token-secret-1",
          completedAt: new Date(),
        },
      });

      const content = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Launch Reel Draft",
          platform: "Instagram",
          format: "Video",
          status: "DRAFT",
          revision: 2,
          scenes: [
            {
              id: "scene-1",
              visualAssetId: alphaProduct.id,
              audioAssetId: alphaArchived.id,
            },
          ],
          createdBy: user.id,
        },
      });

      const render = await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: content.id,
          contentRevision: 2,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "render-hash-1",
          snapshot: { secret: true },
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
          completedAt: new Date(),
          approvedAt: new Date(),
          approvedBy: user.id,
        },
      });

      await prisma.renderInput.create({
        data: { renderId: render.id, assetId: alphaProduct.id },
      });

      const overview = await service.getOverview(orgAlpha.id, {
        archived: "all",
      });
      assert.equal(overview.summary.activeCount, 2);
      assert.equal(overview.summary.uploadedCount, 1);
      assert.equal(overview.summary.archivedCount, 1);
      assert.equal(overview.summary.aiGeneratedCount, 1);
      assert.equal(overview.summary.archivedInActiveDraftsCount, 1);
      assert.equal(
        overview.items.some((i) => i.id === betaAsset.id),
        false,
      );
      assert.deepEqual(findForbiddenAssetIntelFields(overview), []);

      const serialized = JSON.stringify(overview);
      assert.equal(serialized.includes("beta-secret-logo"), false);
      assert.equal(serialized.includes("secret/alpha/object-key"), false);
      assert.equal(serialized.includes("sha-alpha-1"), false);

      const lineage = await service.getAssetLineage(
        orgAlpha.id,
        alphaProduct.id,
      );
      assert.equal(lineage.draftSceneUsage.length, 1);
      assert.equal(lineage.renderUsage.length, 1);
      assert.equal(lineage.renderUsage[0]?.approved, true);
      assert.deepEqual(findForbiddenAssetIntelFields(lineage), []);

      const aiLineage = await service.getAssetLineage(
        orgAlpha.id,
        alphaAiLogo.id,
      );
      assert.equal(aiLineage.asset.provenance, "AI_GENERATED");
      assert.equal(aiLineage.generationProvenance.length, 1);
      assert.equal(
        JSON.stringify(aiLineage).includes(
          "hidden-prompt-secret-should-not-leak",
        ),
        false,
      );
      assert.equal(
        JSON.stringify(aiLineage).includes("run-token-secret-1"),
        false,
      );

      // Cross-tenant asset lineage must reject with NotFoundException
      await assert.rejects(() =>
        service.getAssetLineage(orgAlpha.id, betaAsset.id),
      );

      const csvExport = await service.exportReport(orgAlpha.id, user.id, {
        format: "csv",
        archived: "all",
      });
      assert.equal(csvExport.body.startsWith("\uFEFF"), true);
      const audits = await prisma.auditLog.findMany({
        where: {
          organizationId: orgAlpha.id,
          action: "asset_intelligence.exported",
        },
      });
      assert.equal(audits.length, 1);
    });

    test("detects oldest archived-in-draft warning and active draft usage beyond 2,000 assets, reports partial coverage, and bounds lineage deterministically", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Scale Tester",
          email: `asset-scale-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgScale = await prisma.organization.create({
        data: { name: "Asset Scale Studio" },
      });
      const orgOther = await prisma.organization.create({
        data: { name: "Asset Foreign Studio" },
      });

      // Oldest archived + oldest used active asset created earlier than 2,003 newer filler assets
      const oldArchived = await prisma.asset.create({
        data: {
          organizationId: orgScale.id,
          name: "legacy_archived_broll.mp4",
          kind: "VIDEO",
          mimeType: "video/mp4",
          bytes: 5000,
          sha256: `scale-arch-${randomUUID()}`,
          objectKey: `secret/scale/arch-${randomUUID()}`,
          createdBy: user.id,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          archivedAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      });
      const oldUsed = await prisma.asset.create({
        data: {
          organizationId: orgScale.id,
          name: "legacy_active_used.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 4000,
          sha256: `scale-used-${randomUUID()}`,
          objectKey: `secret/scale/used-${randomUUID()}`,
          createdBy: user.id,
          createdAt: new Date("2026-01-01T00:05:00.000Z"),
        },
      });

      // Bulk-create 2,003 newer active assets so total = 2,005 (> 2,000 scan limit)
      const baseTimeMs = new Date("2026-06-01T00:00:00.000Z").getTime();
      await prisma.asset.createMany({
        data: Array.from({ length: 2003 }, (_, idx) => ({
          organizationId: orgScale.id,
          name: `filler_clip_${idx}.png`,
          kind: "IMAGE" as const,
          mimeType: "image/png",
          bytes: 1000,
          sha256: `scale-fill-${idx}-${randomUUID()}`,
          objectKey: `secret/scale/fill-${idx}-${randomUUID()}`,
          createdBy: user.id,
          createdAt: new Date(baseTimeMs + idx * 1000),
        })),
      });

      await prisma.contentItem.create({
        data: {
          organizationId: orgScale.id,
          title: "Oldest Draft Referencing Oldest Assets",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          scenes: [
            { id: "s1", visualAssetId: oldArchived.id, audioAssetId: null },
            { id: "s2", visualAssetId: oldUsed.id, audioAssetId: null },
          ],
          createdBy: user.id,
        },
      });

      // Foreign org draft referencing oldUsed ID must never count toward orgScale
      await prisma.contentItem.create({
        data: {
          organizationId: orgOther.id,
          title: "Foreign Tenant Cross Reference Attempt",
          platform: "Instagram",
          format: "Reel",
          status: "DRAFT",
          scenes: [
            { id: "sf1", visualAssetId: oldUsed.id, audioAssetId: null },
          ],
          createdBy: user.id,
        },
      });

      const overview = await service.getOverview(orgScale.id, {});
      assert.equal(overview.coverage.complete, false);
      assert.equal(overview.coverage.assetsComplete, false);
      assert.equal(overview.coverage.evaluatedAssets, 2000);
      assert.equal(overview.coverage.totalTenantAssets, 2005);
      assert.equal(overview.coverage.summaryExactAcrossAllAssets, true);
      assert.equal(overview.coverage.warningsExactAcrossAllAssets, true);
      assert.ok(overview.coverage.disclosure?.includes("2000 of 2005"));
      assert.equal(overview.summary.activeCount, 2004);
      assert.equal(overview.summary.archivedCount, 1);
      assert.equal(overview.summary.archivedInActiveDraftsCount, 1);
      assert.equal(
        overview.warnings.archivedReferencedInDrafts[0]?.assetId,
        oldArchived.id,
      );
      // Only the 2,003 filler assets are unused; oldUsed (beyond 2,000 cutoff) is NOT mislabeled unused.
      assert.equal(overview.summary.unusedActiveCount, 2003);

      const rec = await service.getRecommendations(orgScale.id, {
        q: "zzzqqqnonexistenttoken",
      });
      assert.equal(rec.coverage.complete, false);
      assert.ok(rec.guidance.includes("2000 of 2005"));

      const csv = await service.exportReport(orgScale.id, user.id, {
        format: "csv",
        archived: "all",
      });
      assert.ok(csv.body.includes("complete=false; evaluated=2000/2005"));

      // Lineage determinism + totals + cross-tenant guard
      const targetContent = await prisma.contentItem.findFirstOrThrow({
        where: { organizationId: orgScale.id },
      });
      const renderRows = Array.from({ length: 55 }, (_, i) => ({
        organizationId: orgScale.id,
        contentId: targetContent.id,
        contentRevision: 1,
        actorId: user.id,
        requestKey: randomUUID(),
        requestHash: `scale-render-${i}`,
        snapshot: {},
        options: { preset: "9:16" },
        status: "SUCCEEDED" as const,
        totalScenes: 1,
        createdAt: new Date(baseTimeMs + i * 60000),
      }));
      await prisma.renderJob.createMany({ data: renderRows });
      const createdRenders = await prisma.renderJob.findMany({
        where: { organizationId: orgScale.id },
        select: { id: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      });
      await prisma.renderInput.createMany({
        data: createdRenders.map((r) => ({
          renderId: r.id,
          assetId: oldUsed.id,
        })),
      });
      await prisma.mediaGeneration.createMany({
        data: Array.from({ length: 22 }, (_, i) => ({
          organizationId: orgScale.id,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: `scale-mg-${i}`,
          request: { kind: "image" },
          configuration: {},
          state: "SUCCEEDED" as const,
          assetId: oldUsed.id,
          quotedCostUsd: 0.1,
          quotedCredits: 1,
          createdAt: new Date(baseTimeMs + i * 60000),
        })),
      });

      const lineage = await service.getAssetLineage(orgScale.id, oldUsed.id);
      assert.equal(lineage.renderUsage.length, 50);
      assert.equal(lineage.usageTotals.renderUsageCount, 55);
      assert.equal(lineage.usageTotals.renderUsageTruncated, true);
      assert.equal(lineage.generationProvenance.length, 20);
      assert.equal(lineage.usageTotals.generationCount, 22);
      assert.equal(lineage.usageTotals.generationTruncated, true);
      assert.equal(lineage.usageTotals.draftSceneCount, 1);
      assert.equal(lineage.asset.provenance, "AI_GENERATED");
      assert.equal(
        lineage.renderUsage[0]!.createdAt >=
          lineage.renderUsage[lineage.renderUsage.length - 1]!.createdAt,
        true,
      );
      assert.equal(
        JSON.stringify(lineage).includes(
          "Foreign Tenant Cross Reference Attempt",
        ),
        false,
      );
    });
  });
});
