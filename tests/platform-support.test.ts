import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE,
  MAX_PLATFORM_SUPPORT_AUDIT_TAKE,
  PLATFORM_SUPPORT_JOB_KINDS,
  findForbiddenSupportTraceFields,
  inferTraceKindFromAuditAction,
  parsePlatformSupportTrace,
  parsePlatformSupportTraceQuery,
  sanitizeRenderStage,
  sanitizeSafeCode,
} from "../packages/core/platform-support";
import { hashPassword } from "../packages/core/security";
import { reserveCredits, settleCredits } from "../packages/core/credits";
import { PlatformSupportService } from "../dist/apps/api/src/platform-support";

describe("SUPPORT-01A Platform Job Trace Contracts & Same-Workspace Ownership", () => {
  test("query parser, sanitization helpers, and forbidden-field scanner enforce strict contracts", () => {
    const orgId = randomUUID();
    const jobId = randomUUID();
    const cursor = randomUUID();

    for (const kind of PLATFORM_SUPPORT_JOB_KINDS) {
      const parsed = parsePlatformSupportTraceQuery({
        kind,
        organizationId: orgId,
        jobId,
      });
      assert.equal(parsed.kind, kind);
      assert.equal(parsed.organizationId, orgId);
      assert.equal(parsed.jobId, jobId);
      assert.equal(parsed.auditCursor, undefined);
      assert.equal(parsed.auditTake, DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE);
    }

    const bounded = parsePlatformSupportTraceQuery({
      kind: "ai",
      organizationId: orgId,
      jobId,
      auditCursor: cursor,
      auditTake: String(MAX_PLATFORM_SUPPORT_AUDIT_TAKE),
    });
    assert.equal(bounded.auditCursor, cursor);
    assert.equal(bounded.auditTake, MAX_PLATFORM_SUPPORT_AUDIT_TAKE);

    for (const invalid of [
      {},
      { kind: "publications", organizationId: orgId, jobId },
      { kind: "reservations", organizationId: orgId, jobId },
      { kind: "render", organizationId: orgId, jobId },
      { kind: ["ai", "renders"], organizationId: orgId, jobId },
      { kind: "ai", organizationId: "not-a-uuid", jobId },
      { kind: "ai", organizationId: orgId, jobId: "not-a-uuid" },
      { kind: "ai", organizationId: orgId, jobId, auditCursor: "bad-cursor" },
      { kind: "ai", organizationId: orgId, jobId, auditTake: "0" },
      {
        kind: "ai",
        organizationId: orgId,
        jobId,
        auditTake: String(MAX_PLATFORM_SUPPORT_AUDIT_TAKE + 1),
      },
      { kind: "ai", organizationId: orgId, jobId, extra: "unexpected" },
    ]) {
      assert.throws(() => parsePlatformSupportTraceQuery(invalid));
    }

    assert.equal(sanitizeRenderStage("Render failed"), "Render failed");
    assert.equal(
      sanitizeRenderStage("Rendering scene 2 of 5"),
      "Rendering scene 2 of 5",
    );
    assert.equal(
      sanitizeRenderStage("Secret token C:/tmp/internal.mp4 leaked"),
      "Stage withheld",
    );
    assert.equal(sanitizeSafeCode("HTTP_502"), "HTTP_502");
    assert.equal(sanitizeSafeCode("Bearer secret-token-123"), "REDACTED_CODE");

    assert.equal(
      inferTraceKindFromAuditAction("render.queued", jobId),
      "renders",
    );
    assert.equal(inferTraceKindFromAuditAction("ai.queued", jobId), "ai");
    assert.equal(
      inferTraceKindFromAuditAction("media_generation.failed", jobId),
      "media",
    );
    assert.equal(
      inferTraceKindFromAuditAction("ai.agent_run.approved", jobId),
      null,
    );
    assert.equal(
      inferTraceKindFromAuditAction("credits.review_resolved", jobId),
      null,
    );
    assert.equal(inferTraceKindFromAuditAction("ai.queued", null), null);
    assert.equal(inferTraceKindFromAuditAction("ai.queued", "not-uuid"), null);

    assert.deepEqual(
      findForbiddenSupportTraceFields({
        safe: "ok",
        nested: [{ error: "secret" }, { providerRequestId: "req-1" }],
      }),
      ["$.nested[0].error", "$.nested[1].providerRequestId"],
    );
  });

  describe("PostgreSQL PlatformSupportService Ownership & Boundaries (PGlite)", () => {
    let db: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: PlatformSupportService;

    before(async () => {
      db = await PGlite.create();
      const rootDir = fileURLToPath(new URL("..", import.meta.url));
      for (const migration of applicationMigrations(rootDir)) {
        await db.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db,
        host: "127.0.0.1",
        port: 0,
        maxConnections: 5,
      });
      await socketServer.start();
      const port = (socketServer.server?.address() as { port: number }).port;
      prisma = new PrismaClient({
        datasources: {
          db: {
            url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&connection_limit=1&pgbouncer=true`,
          },
        },
      });
      service = new PlatformSupportService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await socketServer?.stop();
      await db?.close();
    });

    test("resolves render, text AI, and media traces strictly inside tenant ownership and content revision", async () => {
      const secret = "support01a-secret-" + randomUUID();
      const actorUser = await prisma.user.create({
        data: {
          name: "Support Actor",
          email: `support-a-${randomUUID()}@example.test`,
          passwordHash: await hashPassword("SupportPass-123"),
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "Alpha Studio", timezone: "UTC" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "Beta Studio", timezone: "UTC" },
      });

      const ownedAsset = await prisma.asset.create({
        data: {
          organizationId: orgAlpha.id,
          name: "Owned Clip.mp4",
          kind: "VIDEO",
          mimeType: "video/mp4",
          bytes: 4096,
          sha256: randomUUID().replaceAll("-", ""),
          objectKey: `${orgAlpha.id}/assets/${secret}.mp4`,
          duration: 12,
          createdBy: actorUser.id,
        },
      });
      const foreignAsset = await prisma.asset.create({
        data: {
          organizationId: orgBeta.id,
          name: "Foreign Clip.mp4",
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 1024,
          sha256: randomUUID().replaceAll("-", ""),
          objectKey: `${orgBeta.id}/assets/${secret}.png`,
          createdBy: actorUser.id,
        },
      });

      const ownedContent = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: `Owned Content ${secret}`,
          platform: "YouTube",
          format: "Video",
          hook: secret,
          body: secret,
          cta: secret,
          status: "APPROVED",
          revision: 2,
          createdBy: actorUser.id,
        },
      });
      await prisma.contentVersion.create({
        data: {
          contentId: ownedContent.id,
          revision: 2,
          snapshot: { secret },
          actorId: actorUser.id,
        },
      });

      const renderJob = await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: ownedContent.id,
          contentRevision: 2,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          requestHash: "hash-render-1",
          snapshot: { secret },
          options: { preset: secret },
          status: "FAILED",
          progress: 50,
          stage: "Render failed",
          totalScenes: 2,
          reusedScenes: 1,
          error: `FFMPEG FAILED: ${secret}`,
          inputs: {
            create: [{ assetId: ownedAsset.id }, { assetId: foreignAsset.id }],
          },
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: actorUser.id,
          action: "render.queued",
          entityId: renderJob.id,
          detail: { secret },
        },
      });

      const renderTrace = await service.getJobTrace({
        kind: "renders",
        organizationId: orgAlpha.id,
        jobId: renderJob.id,
      });
      const validatedRender = parsePlatformSupportTrace(renderTrace);
      assert.equal(validatedRender.readOnly, true);
      assert.equal(validatedRender.liveProvidersVerified, false);
      assert.equal(validatedRender.job.kind, "renders");
      assert.equal(validatedRender.job.hasError, true);
      if (validatedRender.related.kind !== "renders") assert.fail();
      assert.equal(validatedRender.related.content?.id, ownedContent.id);
      assert.equal(validatedRender.related.content?.revisionMatchesJob, true);
      assert.equal(validatedRender.related.contentVersion?.revision, 2);
      assert.equal(validatedRender.related.inputs.length, 1);
      assert.equal(validatedRender.related.inputs[0].assetId, ownedAsset.id);
      assert.equal(validatedRender.related.foreignInputExcludedCount, 1);
      assert.ok(
        validatedRender.correlation.gaps.some(
          (g) => g.code === "foreign_asset_link_excluded",
        ),
      );
      assert.deepEqual(findForbiddenSupportTraceFields(validatedRender), []);
      assert.equal(JSON.stringify(validatedRender).includes(secret), false);

      // AI job + reservation + usage + agent run
      await prisma.creditAccount.create({
        data: { organizationId: orgAlpha.id, available: 20, reserved: 0 },
      });
      const aiJobId = randomUUID();
      const aiReservation = await prisma.$transaction((tx) =>
        reserveCredits(tx, orgAlpha.id, `ai:${aiJobId}`, 5, actorUser.id),
      );
      const aiJob = await prisma.aIJob.create({
        data: {
          id: aiJobId,
          organizationId: orgAlpha.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { prompt: secret },
          brandContext: { profile: secret },
          creditReservationId: aiReservation.id,
          status: "FAILED",
          attempts: 1,
          error: secret,
          runToken: secret,
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgAlpha.id,
          jobId: aiJob.id,
          provider: "primary",
          model: "fixture-model",
          latencyMs: 320,
          success: false,
          failureCode: "HTTP_502",
          unknownOutcome: true,
          providerRequestId: secret,
          routingMetadata: { url: secret },
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: actorUser.id,
          action: "ai.queued",
          entityId: aiJob.id,
          detail: { secret },
        },
      });

      const aiTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "ai",
          organizationId: orgAlpha.id,
          jobId: aiJob.id,
        }),
      );
      if (aiTrace.related.kind !== "ai") assert.fail();
      assert.equal(aiTrace.related.usageAttempts.length, 1);
      assert.equal(aiTrace.related.creditReservation?.id, aiReservation.id);
      assert.equal(aiTrace.related.creditEntries.length, 1);
      assert.deepEqual(findForbiddenSupportTraceFields(aiTrace), []);
      assert.equal(JSON.stringify(aiTrace).includes(secret), false);

      // Media job with cross-org lookup blocked
      const mediaJob = await prisma.mediaGeneration.create({
        data: {
          organizationId: orgBeta.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          requestHash: "media-hash-1",
          request: { kind: "image", prompt: secret, sourceAssetIds: [] },
          configuration: { apiKey: secret },
          state: "UNKNOWN",
          providerJobId: secret,
          providerRequestId: secret,
          outputKey: `${orgBeta.id}/generated/unknown/${secret}.png`,
          quotedCostUsd: 0.1,
          quotedCredits: 2,
          actualCostUsd: null,
          error: secret,
        },
      });

      // Cross-org and cross-kind lookups must throw NotFoundException
      await assert.rejects(() =>
        service.getJobTrace({
          kind: "media",
          organizationId: orgAlpha.id,
          jobId: mediaJob.id,
        }),
      );
      await assert.rejects(() =>
        service.getJobTrace({
          kind: "ai",
          organizationId: orgBeta.id,
          jobId: mediaJob.id,
        }),
      );
      await assert.rejects(() =>
        service.getJobTrace({
          kind: "renders",
          organizationId: randomUUID(),
          jobId: renderJob.id,
        }),
      );

      const mediaTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "media",
          organizationId: orgBeta.id,
          jobId: mediaJob.id,
        }),
      );
      if (mediaTrace.job.kind !== "media") assert.fail();
      assert.equal(mediaTrace.job.costStatus, "unknown");
      assert.equal(mediaTrace.job.actualCostUsd, null);
      assert.equal(mediaTrace.job.hasRetainedOutput, true);
      assert.deepEqual(findForbiddenSupportTraceFields(mediaTrace), []);
      assert.equal(JSON.stringify(mediaTrace).includes(secret), false);
    });
  });
});
