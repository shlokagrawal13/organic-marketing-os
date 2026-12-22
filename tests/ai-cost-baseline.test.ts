import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient, type Prisma } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  AI_COST_CSV_HEADERS,
  AI_COST_TIER_BENCHMARKS,
  DEFAULT_USD_TO_INR_BENCHMARK,
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
  classifyProductionTier,
  findForbiddenAiCostFields,
  resolveUsdToInrBenchmark,
  serializeAiCostBaselineCsv,
} from "../packages/core/ai-cost-baseline";
import { AiCostBaselineService } from "../dist/apps/api/src/ai-cost-baseline";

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

describe("AI-COST-01A-C: Unit Contracts & PGlite Isolation", () => {
  test("validates FX benchmark rate, Master Spec INR tier bands, query schemas, and production tier classification", () => {
    assert.equal(
      resolveUsdToInrBenchmark(undefined).rate,
      DEFAULT_USD_TO_INR_BENCHMARK,
    );
    assert.equal(
      resolveUsdToInrBenchmark("not-a-num").source,
      "DEFAULT_BENCHMARK",
    );
    assert.equal(resolveUsdToInrBenchmark("-5").source, "DEFAULT_BENCHMARK");
    const customFx = resolveUsdToInrBenchmark("86.5");
    assert.equal(customFx.rate, 86.5);
    assert.equal(customFx.source, "CONFIGURED_ENV");

    assert.equal(AI_COST_TIER_BENCHMARKS.SIMPLE_20_30S.minInr, 10);
    assert.equal(AI_COST_TIER_BENCHMARKS.SIMPLE_20_30S.maxInr, 25);
    assert.equal(AI_COST_TIER_BENCHMARKS.NORMAL_30_60S.minInr, 25);
    assert.equal(AI_COST_TIER_BENCHMARKS.NORMAL_30_60S.maxInr, 60);
    assert.equal(AI_COST_TIER_BENCHMARKS.HIGH_QUALITY_30_60S.minInr, 60);
    assert.equal(AI_COST_TIER_BENCHMARKS.HIGH_QUALITY_30_60S.maxInr, 120);
    assert.equal(AI_COST_TIER_BENCHMARKS.PREMIUM_HEAVY.minInr, 120);

    assert.equal(
      classifyProductionTier({
        maxDurationSec: 25,
        mediaGenerationCount: 0,
        hasVideoRender: true,
        hasExtraMargins: false,
      }),
      "SIMPLE_20_30S",
    );
    assert.equal(
      classifyProductionTier({
        maxDurationSec: 45,
        mediaGenerationCount: 1,
        hasVideoRender: true,
        hasExtraMargins: false,
      }),
      "NORMAL_30_60S",
    );
    assert.equal(
      classifyProductionTier({
        maxDurationSec: 45,
        mediaGenerationCount: 2,
        hasVideoRender: true,
        hasExtraMargins: false,
      }),
      "HIGH_QUALITY_30_60S",
    );
    assert.equal(
      classifyProductionTier({
        maxDurationSec: 75,
        mediaGenerationCount: 1,
        hasVideoRender: true,
        hasExtraMargins: false,
      }),
      "PREMIUM_HEAVY",
    );
    assert.equal(
      classifyProductionTier({
        maxDurationSec: null,
        mediaGenerationCount: 0,
        hasVideoRender: false,
        hasExtraMargins: false,
      }),
      "TEXT_ONLY",
    );

    const parsed = aiCostBaselineQuerySchema.parse({});
    assert.equal(parsed.skip, 0);
    assert.equal(parsed.take, 20);
    assert.throws(() => aiCostBaselineQuerySchema.parse({ unknown: 1 }));
    assert.throws(() => aiCostBaselineQuerySchema.parse({ take: "100" }));
    assert.throws(() =>
      aiCostBaselineQuerySchema.parse({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      aiCostBaselineExportQuerySchema.parse({ format: "xml" }),
    );
  });

  test("separates text estimates from billed media, keeps failed/unknown costs explicit, and serializes CWE-1236 BOM CSV", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const report = buildAiCostBaselineReport({
      organizationId: "org-1",
      organizationName: '=HYPERLINK("https://evil.test")',
      aiUsages: [
        {
          id: "u1",
          jobId: "j1",
          task: "strategy",
          jobStatus: "SUCCEEDED",
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "standard",
          inputTokens: 1000,
          outputTokens: 500,
          estimatedCostUsd: 0.02,
          latencyMs: 900,
          success: true,
          fallback: false,
          unknownOutcome: false,
          createdAt: now,
        },
        {
          id: "u2",
          jobId: "j2",
          task: "content",
          jobStatus: "FAILED",
          provider: "anthropic",
          model: "claude-sonnet",
          qualityTier: "premium",
          inputTokens: 600,
          outputTokens: 0,
          estimatedCostUsd: 0.015,
          latencyMs: 1200,
          success: false,
          fallback: false,
          unknownOutcome: true,
          createdAt: now,
        },
      ],
      mediaGenerations: [
        {
          id: "m1",
          state: "SUCCEEDED",
          kind: "image",
          targetContentId: "c1",
          assetId: "a1",
          quotedCostUsd: 0.12,
          quotedCredits: 2,
          actualCostUsd: 0.12,
          createdAt: now,
        },
        {
          id: "m2",
          state: "FAILED",
          kind: "voice",
          targetContentId: "c1",
          assetId: null,
          quotedCostUsd: 0.08,
          quotedCredits: 1,
          actualCostUsd: 0.08,
          createdAt: now,
        },
      ],
      renders: [
        {
          id: "r1",
          contentId: "c1",
          contentTitle: "=CMD('calc') Launch Café 🚀",
          platform: "YouTube",
          format: "Video",
          status: "SUCCEEDED",
          durationSec: 42,
          totalScenes: 3,
          inputAssetIds: ["a1"],
          hasExtraMargins: false,
          createdAt: now,
          completedAt: now,
        },
      ],
      creditReservations: [
        { id: "cr1", credits: 5, consumed: 3, state: "SETTLED" },
      ],
      query: aiCostBaselineQuerySchema.parse({}),
      inrPerUsdRaw: "85",
      now,
    });

    assert.equal(report.summary.textAi.estimatedCostUsd, 0.035);
    assert.equal(report.summary.textAi.failedAttempts, 1);
    assert.equal(report.summary.textAi.unknownOutcomeCount, 1);
    assert.equal(report.summary.textAi.failedAndUnknownEstimatedCostUsd, 0.015);
    assert.equal(report.summary.mediaGeneration.actualCostUsd, 0.2);
    assert.equal(report.summary.mediaGeneration.failedAndUnknownJobs, 1);
    assert.equal(
      report.summary.mediaGeneration.failedAndUnknownActualUsd,
      0.08,
    );
    // 0.20 USD * 85 = 17 INR for 1 succeeded render -> meets optimized 30-40 INR target!
    assert.equal(
      report.summary.videoUnitEconomics.measuredMediaActualPerVideoInr,
      17,
    );
    assert.equal(
      report.summary.videoUnitEconomics.optimizationStatus,
      "MEETS_OPTIMIZED_TARGET",
    );
    assert.equal(report.items[0]?.tier, "HIGH_QUALITY_30_60S");
    assert.deepEqual(findForbiddenAiCostFields(report), []);

    const csv = serializeAiCostBaselineCsv(report);
    assert.equal(csv.startsWith("\uFEFF"), true);
    const matrix = parseRfc4180Csv(csv);
    assert.deepEqual(matrix[0], [...AI_COST_CSV_HEADERS]);
    const joined = matrix.map((r) => r.join("|")).join("\n");
    assert.ok(joined.includes("'=HYPERLINK("));
    assert.ok(joined.includes("'=CMD('calc') Launch Café 🚀"));

    // Unknown cost stays null rather than 0 when all attempts are unpriced
    const unpriced = buildAiCostBaselineReport({
      organizationId: "org-u",
      organizationName: "Unpriced Org",
      aiUsages: [
        {
          id: "u3",
          jobId: "j3",
          task: "strategy",
          jobStatus: "FAILED",
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "standard",
          inputTokens: null,
          outputTokens: null,
          estimatedCostUsd: null,
          latencyMs: 500,
          success: false,
          fallback: false,
          unknownOutcome: true,
          createdAt: now,
        },
      ],
      mediaGenerations: [
        {
          id: "m3",
          state: "UNKNOWN",
          kind: "video",
          targetContentId: null,
          assetId: null,
          quotedCostUsd: 0.4,
          quotedCredits: 5,
          actualCostUsd: null,
          createdAt: now,
        },
      ],
      renders: [],
      creditReservations: [],
      query: aiCostBaselineQuerySchema.parse({}),
      now,
    });
    assert.equal(unpriced.summary.textAi.costStatus, "UNKNOWN");
    assert.equal(unpriced.summary.textAi.estimatedCostUsd, null);
    assert.equal(unpriced.summary.mediaGeneration.actualCostStatus, "UNKNOWN");
    assert.equal(unpriced.summary.mediaGeneration.actualCostUsd, null);
    assert.throws(() =>
      serializeAiCostBaselineCsv({
        ...unpriced,
        byModel: [{ ...unpriced.byModel[0]!, prompt: "leak" } as any],
      }),
    );
  });

  describe("PostgreSQL AiCostBaselineService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: AiCostBaselineService;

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
      service = new AiCostBaselineService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("aggregates tenant-isolated text/media/render costs, preserves failed ops, redacts secrets, and writes audit logs", async () => {
      const user = await prisma.user.create({
        data: {
          name: "AI Cost Tester",
          email: `ai-cost-pg-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Cost Alpha Org" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Cost Beta Org" },
      });

      const job = await prisma.aIJob.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "script",
          input: { prompt: "pg-secret-prompt-alpha" },
          output: { secretOut: "pg-secret-out" },
          runToken: "pg-secret-run-token",
          status: "FAILED",
          createdAt: new Date("2026-12-10T10:00:00.000Z"),
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: job.id,
          provider: "openai",
          model: "gpt-4.1",
          qualityTier: "standard",
          inputTokens: 1200,
          outputTokens: 300,
          estimatedCostUsd: 0.04,
          latencyMs: 850,
          success: false,
          unknownOutcome: true,
          providerRequestId: "pg-secret-provider-req",
          routingMetadata: { secret: "pg-secret-routing" },
          createdAt: new Date("2026-12-10T10:01:00.000Z"),
        },
      });

      const betaJob = await prisma.aIJob.create({
        data: {
          organizationId: orgBeta.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { prompt: "beta-secret-prompt" },
          status: "SUCCEEDED",
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgBeta.id,
          jobId: betaJob.id,
          provider: "anthropic",
          model: "beta-secret-model",
          qualityTier: "premium",
          inputTokens: 9000,
          outputTokens: 1000,
          estimatedCostUsd: 9.99,
          latencyMs: 400,
          success: true,
        },
      });

      const asset = await prisma.asset.create({
        data: {
          organizationId: orgAlpha.id,
          name: "pg-media-visual.png",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 4096,
          sha256: `pg-cost-sha-${randomUUID()}`,
          objectKey: "secret/pg/cost-object",
          width: 1080,
          height: 1920,
          createdBy: user.id,
        },
      });
      const content = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "Target Baseline Video",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          revision: 1,
          scenes: [],
          createdBy: user.id,
        },
      });

      await prisma.mediaGeneration.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "pg-mg-hash-1",
          request: {
            kind: "image",
            prompt: "pg-media-secret-prompt",
            target: {
              contentId: content.id,
              revision: 1,
              sceneId: "opening",
              component: "visual",
            },
          },
          configuration: { provider: "openai" },
          state: "SUCCEEDED",
          providerRequestId: "pg-media-provider-secret",
          assetId: asset.id,
          quotedCostUsd: 0.3,
          quotedCredits: 2,
          actualCostUsd: 0.3,
          runToken: "pg-media-run-secret",
          createdAt: new Date("2026-12-10T11:00:00.000Z"),
        },
      });

      const render = await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: "pg-render-hash-1",
          snapshot: { secret: "pg-snap" },
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
          duration: 42,
          completedAt: new Date("2026-12-10T12:00:00.000Z"),
          createdAt: new Date("2026-12-10T11:30:00.000Z"),
        },
      });
      await prisma.renderInput.create({
        data: { renderId: render.id, assetId: asset.id },
      });

      const overview = await service.getOverview(orgAlpha.id, {});
      assert.equal(overview.summary.textAi.totalAttempts, 1);
      assert.equal(overview.summary.textAi.failedAttempts, 1);
      assert.equal(overview.summary.textAi.estimatedCostUsd, 0.04);
      assert.equal(overview.summary.mediaGeneration.actualCostUsd, 0.3);
      assert.equal(
        overview.summary.videoUnitEconomics.succeededVideoRenders,
        1,
      );
      assert.equal(overview.items.length, 1);
      assert.equal(overview.items[0]?.tier, "NORMAL_30_60S");
      assert.deepEqual(findForbiddenAiCostFields(overview), []);

      const serialized = JSON.stringify(overview);
      for (const secret of [
        "pg-secret-prompt-alpha",
        "pg-secret-out",
        "pg-secret-run-token",
        "pg-secret-provider-req",
        "pg-secret-routing",
        "beta-secret-model",
        "pg-media-secret-prompt",
        "pg-media-provider-secret",
        "pg-media-run-secret",
        "secret/pg/cost-object",
      ]) {
        assert.equal(
          serialized.includes(secret),
          false,
          `Must not expose ${secret}`,
        );
      }

      await assert.rejects(
        service.exportReport(randomUUID(), user.id, { format: "csv" }),
      );
      assert.equal(
        await prisma.auditLog.count({
          where: { actorId: user.id, action: "ai_cost_baseline.exported" },
        }),
        0,
      );
      const exported = await service.exportReport(orgAlpha.id, user.id, {
        format: "csv",
      });
      assert.equal(exported.body.startsWith("\uFEFF"), true);
      const audits = await prisma.auditLog.findMany({
        where: {
          organizationId: orgAlpha.id,
          action: "ai_cost_baseline.exported",
        },
      });
      assert.equal(audits.length, 1);
    });

    test("withholds target pass for unattributed/reused renders, aligns failure vs parent-job accounting, avoids fake openai label, and keeps SQL totals under scan caps", async () => {
      const now = new Date("2026-12-18T00:00:00.000Z");

      // Case A: Succeeded render reusing uploaded/unattributed assets (0 MediaGeneration) must NOT claim MEETS_OPTIMIZED_TARGET or $0/video
      const reusedOnly = buildAiCostBaselineReport({
        organizationId: "org-reused",
        organizationName: "Reused Assets Studio",
        aiUsages: [],
        mediaGenerations: [],
        renders: [
          {
            id: "r-reused",
            contentId: "c-reused",
            contentTitle: "Uploaded Asset Video",
            platform: "YouTube",
            format: "Video",
            status: "SUCCEEDED",
            durationSec: 35,
            totalScenes: 2,
            inputAssetIds: ["a-uploaded"],
            hasExtraMargins: false,
            createdAt: now,
            completedAt: now,
          },
        ],
        creditReservations: [],
        query: aiCostBaselineQuerySchema.parse({}),
        now,
      });
      assert.equal(
        reusedOnly.summary.videoUnitEconomics.optimizationStatus,
        "INSUFFICIENT_OR_PARTIAL_TELEMETRY",
      );
      assert.equal(
        reusedOnly.summary.videoUnitEconomics.measuredMediaActualPerVideoUsd,
        null,
      );
      assert.equal(
        reusedOnly.summary.videoUnitEconomics.measuredMediaActualPerVideoInr,
        null,
      );
      assert.equal(
        reusedOnly.summary.videoUnitEconomics.unattributedSucceededRenders,
        1,
      );
      assert.equal(reusedOnly.items[0]?.mediaActualUsd, null);

      // Case B: Mixed attributed + reused renders, retry step with parent FAILED job, and unattributed media kind label
      const mixed = buildAiCostBaselineReport({
        organizationId: "org-mixed",
        organizationName: "Mixed Studio",
        aiUsages: [
          {
            id: "u-ok-retry",
            jobId: "j-parent-fail",
            task: "strategy",
            jobStatus: "FAILED",
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "standard",
            inputTokens: 400,
            outputTokens: 100,
            estimatedCostUsd: 0.05,
            latencyMs: 300,
            success: true,
            fallback: false,
            unknownOutcome: false,
            createdAt: now,
          },
          {
            id: "u-real-fail",
            jobId: "j-parent-fail",
            task: "strategy",
            jobStatus: "FAILED",
            provider: "openai",
            model: "gpt-4.1",
            qualityTier: "standard",
            inputTokens: 200,
            outputTokens: 0,
            estimatedCostUsd: 0.02,
            latencyMs: 500,
            success: false,
            fallback: true,
            unknownOutcome: false,
            createdAt: now,
          },
        ],
        mediaGenerations: [
          {
            id: "m-attr",
            state: "SUCCEEDED",
            kind: "image",
            provider: null,
            model: null,
            targetContentId: "c-paid",
            assetId: "a-gen",
            quotedCostUsd: 0.1,
            quotedCredits: 1,
            actualCostUsd: 0.1,
            createdAt: now,
          },
        ],
        renders: [
          {
            id: "r-paid",
            contentId: "c-paid",
            contentTitle: "Attributed Video",
            platform: "YouTube",
            format: "Video",
            status: "SUCCEEDED",
            durationSec: 32,
            totalScenes: 1,
            inputAssetIds: ["a-gen"],
            hasExtraMargins: false,
            createdAt: now,
            completedAt: now,
          },
          {
            id: "r-reused-2",
            contentId: "c-reused-2",
            contentTitle: "Reused Second Video",
            platform: "Instagram",
            format: "Reel",
            status: "SUCCEEDED",
            durationSec: 28,
            totalScenes: 1,
            inputAssetIds: ["a-upload-2"],
            hasExtraMargins: false,
            createdAt: now,
            completedAt: now,
          },
        ],
        creditReservations: [],
        query: aiCostBaselineQuerySchema.parse({}),
        inrPerUsdRaw: "85",
        now,
      });
      assert.equal(mixed.summary.textAi.failedAttempts, 1);
      assert.equal(mixed.summary.textAi.parentJobFailedAttempts, 1);
      assert.equal(mixed.summary.textAi.failedAndUnknownEstimatedCostUsd, 0.02);
      assert.equal(mixed.summary.textAi.parentJobFailedEstimatedCostUsd, 0.05);
      const textRoute = mixed.byModel.find(
        (m) => m.category === "TEXT_AI_ESTIMATE",
      );
      assert.equal(textRoute?.failedAttempts, 1);
      assert.equal(textRoute?.failedKnownUsd, 0.02);
      assert.equal(textRoute?.parentJobFailedAttempts, 1);
      assert.equal(textRoute?.parentJobFailedKnownUsd, 0.05);

      const mediaRoute = mixed.byModel.find(
        (m) => m.category === "MEDIA_GENERATION_ACTUAL",
      );
      assert.equal(mediaRoute?.provider, "UNATTRIBUTED_KIND_GROUP");
      assert.notEqual(mediaRoute?.provider, "openai");
      assert.equal(mediaRoute?.providerAttribution, "KIND_GROUP_UNATTRIBUTED");

      assert.equal(
        mixed.summary.videoUnitEconomics.attributedSucceededRenders,
        1,
      );
      assert.equal(
        mixed.summary.videoUnitEconomics.unattributedSucceededRenders,
        1,
      );
      assert.equal(
        mixed.summary.videoUnitEconomics.workspaceSpendPerSucceededRenderInr,
        4.25,
      );
      assert.equal(
        mixed.summary.videoUnitEconomics.measuredMediaActualPerVideoUsd,
        null,
      );
      assert.equal(
        mixed.summary.videoUnitEconomics.optimizationStatus,
        "INSUFFICIENT_OR_PARTIAL_TELEMETRY",
      );

      // Case C: PGlite SQL full-window totals when scan limits are reached
      const u2 = await prisma.user.create({
        data: {
          name: "Scale Cost Tester",
          email: `ai-cost-scale-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgCap = await prisma.organization.create({
        data: { name: "Cost Scan Cap Org" },
      });
      const content = await prisma.contentItem.create({
        data: {
          organizationId: orgCap.id,
          title: "Cap Production Item",
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          scenes: [],
          createdBy: u2.id,
        },
      });
      const job = await prisma.aIJob.create({
        data: {
          organizationId: orgCap.id,
          actorId: u2.id,
          requestKey: randomUUID(),
          task: "script",
          input: {},
          status: "SUCCEEDED",
        },
      });
      for (let i = 0; i < 4; i += 1) {
        await prisma.aIUsage.create({
          data: {
            organizationId: orgCap.id,
            jobId: job.id,
            provider: "openai",
            model: "gpt-4.1",
            estimatedCostUsd: 0.01,
            latencyMs: 100,
            success: true,
          },
        });
        await prisma.mediaGeneration.create({
          data: {
            organizationId: orgCap.id,
            actorId: u2.id,
            requestKey: randomUUID(),
            requestHash: `cap-mg-${i}`,
            request: { kind: "image", target: { contentId: content.id } },
            configuration: {},
            state: "SUCCEEDED",
            quotedCostUsd: 0.1,
            quotedCredits: 1,
            actualCostUsd: 0.1,
          },
        });
      }
      for (let i = 0; i < 3; i += 1) {
        await prisma.renderJob.create({
          data: {
            organizationId: orgCap.id,
            contentId: content.id,
            contentRevision: 1,
            actorId: u2.id,
            requestKey: randomUUID(),
            requestHash: `cap-ren-${i}`,
            snapshot: {},
            options: {},
            status: "SUCCEEDED",
            totalScenes: 1,
            duration: 30,
          },
        });
      }

      // Deliberately expose no root read delegates. Every query, including
      // full-window SQL and late content lookups, must use this transaction.
      let snapshots = 0;
      const checkedService = new AiCostBaselineService({
        $transaction: (
          read: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options: {
            isolationLevel: Prisma.TransactionIsolationLevel;
            timeout: number;
          },
        ) =>
          prisma.$transaction(async (tx) => {
            snapshots++;
            await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Kolkata'`;
            const result = await read(tx);
            const [mode] = await tx.$queryRaw<
              Array<{ isolation: string; read_only: string }>
            >`SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only`;
            assert.deepEqual(mode, {
              isolation: "repeatable read",
              read_only: "on",
            });
            return result;
          }, options),
        auditLog: prisma.auditLog,
      } as any);
      const capped = await checkedService.getOverview(
        orgCap.id,
        {},
        { usageLimit: 2, mediaLimit: 2, renderLimit: 2 },
      );
      assert.equal(snapshots, 1);
      const exported = await checkedService.exportReport(
        orgCap.id,
        u2.id,
        { format: "json" },
        { usageLimit: 2, mediaLimit: 2, renderLimit: 2 },
      );
      assert.equal(snapshots, 2);
      assert.deepEqual(JSON.parse(exported.body).summary, capped.summary);
      assert.equal(
        await prisma.auditLog.count({
          where: {
            organizationId: orgCap.id,
            action: "ai_cost_baseline.exported",
          },
        }),
        1,
      );
      assert.equal(capped.coverage.complete, false);
      assert.equal(capped.coverage.evaluatedUsages, 2);
      assert.equal(capped.coverage.totalUsages, 4);
      assert.equal(capped.coverage.evaluatedMedia, 2);
      assert.equal(capped.coverage.totalMedia, 4);
      assert.equal(capped.coverage.evaluatedRenders, 2);
      assert.equal(capped.coverage.totalRenders, 3);
      assert.equal(capped.coverage.summaryExactAcrossWindow, true);
      assert.equal(capped.summary.textAi.totalAttempts, 4);
      assert.equal(capped.summary.textAi.estimatedCostUsd, 0.04);
      assert.equal(capped.summary.mediaGeneration.totalJobs, 4);
      assert.equal(capped.summary.mediaGeneration.actualCostUsd, 0.4);
      assert.equal(capped.summary.videoUnitEconomics.succeededVideoRenders, 3);
      assert.equal(
        capped.summary.videoUnitEconomics.optimizationStatus,
        "INSUFFICIENT_OR_PARTIAL_TELEMETRY",
      );
    });
  });
});
