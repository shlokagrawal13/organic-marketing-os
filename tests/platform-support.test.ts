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
  buildSupportReference,
  parsePlatformSupportTrace,
  parsePlatformSupportTraceQuery,
  sanitizeRenderStage,
  sanitizeSafeCode,
} from "../packages/core/platform-support";
import { hashPassword } from "../packages/core/security";
import { findForbiddenPlatformOpsFields } from "../packages/core/platform-operations";
import { reserveCredits, settleCredits } from "../packages/core/credits";
import { PlatformSupportService } from "../dist/apps/api/src/platform-support";
import { PlatformOperationsService } from "../dist/apps/api/src/platform-operations";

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
      { kind: "billing", organizationId: orgId, jobId },
      { kind: "credit", organizationId: orgId, jobId },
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
      inferTraceKindFromAuditAction("publication.attempt_reserved", jobId),
      "publications",
    );
    assert.equal(
      inferTraceKindFromAuditAction("publication.unknown", jobId),
      "publications",
    );
    assert.equal(
      inferTraceKindFromAuditAction("publication.prepared", jobId),
      null,
    );
    assert.equal(
      inferTraceKindFromAuditAction("publication.scheduled", jobId),
      null,
    );
    assert.equal(
      inferTraceKindFromAuditAction("publication.schedule_needs_review", jobId),
      null,
    );
    assert.equal(
      inferTraceKindFromAuditAction("ai.agent_run.approved", jobId),
      null,
    );
    assert.equal(
      inferTraceKindFromAuditAction("credits.review_resolved", jobId),
      "reservations",
    );
    assert.equal(
      inferTraceKindFromAuditAction("credits.adjusted", jobId),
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
          assetId: ownedAsset.id,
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
      assert.equal(mediaTrace.job.assetId, null);
      assert.equal(JSON.stringify(mediaTrace).includes(ownedAsset.id), false);
      assert.equal(mediaTrace.job.costStatus, "unknown");
      assert.equal(mediaTrace.job.actualCostUsd, null);
      assert.equal(mediaTrace.job.hasRetainedOutput, true);
      assert.deepEqual(findForbiddenSupportTraceFields(mediaTrace), []);
      assert.equal(JSON.stringify(mediaTrace).includes(secret), false);
    });

    test("prevents ID collisions across kinds, excludes non-inferred proximity events, paginates stably, rejects foreign/out-of-scope cursors, and flags partial evidence", async () => {
      const secretUrl =
        "https://provider-internal.example.invalid/webhook?token=secret-999";
      const secretToken = "sk-support01b-never-expose-" + randomUUID();
      const sameTimestamp = new Date("2026-12-12T12:00:00.000Z");

      const actorA = await prisma.user.create({
        data: {
          name: "Collision Actor A",
          email: `support-b-${randomUUID()}@example.test`,
          passwordHash: await hashPassword("SupportPass-123"),
          verifiedAt: new Date(),
        },
      });
      const orgA = await prisma.organization.create({
        data: { name: "Collision Alpha", timezone: "UTC" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Collision Beta", timezone: "UTC" },
      });

      const contentA = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          title: "Collision Bait Title",
          platform: "YouTube",
          format: "Video",
          hook: secretToken,
          body: secretUrl,
          revision: 4,
          status: "APPROVED",
          createdBy: actorA.id,
        },
      });
      const foreignContent = await prisma.contentItem.create({
        data: {
          organizationId: orgB.id,
          title: "Collision Bait Title",
          platform: "YouTube",
          format: "Video",
          revision: 2,
          status: "APPROVED",
          createdBy: actorA.id,
        },
      });

      // Exact same UUID seeded across RenderJob, AIJob, and MediaGeneration in orgA
      const sharedId = randomUUID();
      const retryRenderId = randomUUID();
      const otherRenderId = randomUUID();
      const connectionA = await prisma.socialConnection.create({
        data: {
          organizationId: orgA.id,
          provider: "YOUTUBE",
          externalAccountId: "ext-" + randomUUID(),
          accountLabel: secretToken,
          scopes: ["youtube.upload"],
          accessTokenCiphertext: `cipher-${secretToken}`,
          refreshTokenCiphertext: `cipher-refresh-${secretToken}`,
        },
      });

      await prisma.renderJob.create({
        data: {
          id: sharedId,
          organizationId: orgA.id,
          contentId: contentA.id,
          contentRevision: 2,
          actorId: actorA.id,
          requestKey: randomUUID(),
          requestHash: "hash-shared-render",
          snapshot: { prompt: secretToken, title: "Collision Bait Title" },
          options: { webhook: secretUrl },
          status: "FAILED",
          progress: 30,
          stage: "https://internal.bucket/secret",
          totalScenes: 3,
          reusedScenes: 0,
          error: `${secretToken} ${secretUrl}`,
          createdAt: sameTimestamp,
        },
      });
      await prisma.renderJob.create({
        data: {
          id: retryRenderId,
          organizationId: orgA.id,
          contentId: contentA.id,
          contentRevision: 4,
          actorId: actorA.id,
          requestKey: randomUUID(),
          requestHash: "hash-retry-render",
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          progress: 100,
          stage: "Ready for review",
          totalScenes: 3,
          reusedScenes: 1,
        },
      });
      await prisma.renderJob.create({
        data: {
          id: otherRenderId,
          organizationId: orgA.id,
          contentId: contentA.id,
          contentRevision: 4,
          actorId: actorA.id,
          requestKey: randomUUID(),
          requestHash: "hash-other-render",
          snapshot: {},
          options: {},
          status: "FAILED",
          totalScenes: 1,
          createdAt: sameTimestamp,
        },
      });

      // Matched publication intent (orgA, sharedId, contentA, rev 2) + mismatched revision intent + foreign org intent
      const matchedIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentA.id,
          contentRevision: 2,
          renderId: sharedId,
          platform: "YOUTUBE",
          snapshot: { secretToken },
          requestKey: randomUUID(),
          requestHash: "intent-match",
          createdBy: actorA.id,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: orgA.id,
          intentId: matchedIntent.id,
          connectionId: connectionA.id,
          contentId: contentA.id,
          contentRevision: 2,
          requestKey: randomUUID(),
          requestHash: "attempt-match",
          status: "REJECTED",
          providerRequestId: secretToken,
          providerPostId: secretUrl,
          outcomeCode: "provider:secret/url?bad=1",
          uploadSessionCiphertext: secretToken,
          policySnapshot: { note: secretToken },
        },
      });
      await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: contentA.id,
          contentRevision: 4,
          renderId: sharedId,
          platform: "YOUTUBE",
          snapshot: { secretToken },
          requestKey: randomUUID(),
          requestHash: "intent-stale-rev",
          createdBy: actorA.id,
        },
      });
      await prisma.publicationIntent.create({
        data: {
          organizationId: orgB.id,
          contentId: foreignContent.id,
          contentRevision: 2,
          renderId: sharedId,
          platform: "YOUTUBE",
          snapshot: { secretToken },
          requestKey: randomUUID(),
          requestHash: "intent-foreign",
          createdBy: actorA.id,
        },
      });

      // Collision AIJob & MediaGeneration sharing the exact UUID in orgA
      await prisma.creditAccount.create({
        data: { organizationId: orgA.id, available: 50, reserved: 0 },
      });
      const aiRes = await prisma.$transaction((tx) =>
        reserveCredits(tx, orgA.id, `ai:${sharedId}`, 5, actorA.id),
      );
      await prisma.aIJob.create({
        data: {
          id: sharedId,
          organizationId: orgA.id,
          actorId: actorA.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { prompt: secretToken, callbackUrl: secretUrl },
          creditReservationId: aiRes.id,
          status: "FAILED",
          attempts: 2,
          error: secretUrl,
          createdAt: sameTimestamp,
        },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: orgA.id,
          jobId: sharedId,
          provider: "primary",
          model: "fixture-model",
          latencyMs: 110,
          success: false,
          failureCode: "token:leaked_url=https://x.invalid",
          providerRequestId: secretToken,
          routingMetadata: { url: secretUrl },
        },
      });
      // Foreign-org AIUsage row referencing the same AIJob ID (must be excluded)
      await prisma.aIUsage.create({
        data: {
          organizationId: orgB.id,
          jobId: sharedId,
          provider: "fallback",
          model: "foreign-model",
          latencyMs: 99,
          success: true,
          providerRequestId: secretToken,
        },
      });
      const agentRunA = await prisma.aIAgentRun.create({
        data: {
          organizationId: orgA.id,
          jobId: sharedId,
          graphVersion: "v1",
          task: "strategy",
          frozenContext: { secretToken },
          finalReview: { secretUrl },
          reviewNote: secretToken,
          steps: {
            create: [
              {
                key: "step-1",
                sequence: 0,
                role: "planner",
                kind: "llm",
                responsibility: secretToken,
                dependencies: [],
                state: "FAILED",
                inputContext: { secretUrl },
                error: secretToken,
              },
            ],
          },
        },
      });

      const step = await prisma.aIAgentStep.findFirstOrThrow({
        where: { runId: agentRunA.id },
      });
      const usageWhere = { organizationId: orgA.id, jobId: sharedId };
      await prisma.aIUsage.updateMany({
        where: usageWhere,
        data: { agentStepId: step.id },
      });
      const mismatchedMediaRes = await prisma.creditReservation.create({
        data: {
          organizationId: orgA.id,
          reference: `ai:collision-${sharedId}`,
          credits: 3,
          state: "REVIEW",
        },
      });
      await prisma.mediaGeneration.create({
        data: {
          id: sharedId,
          organizationId: orgA.id,
          actorId: actorA.id,
          requestKey: randomUUID(),
          requestHash: "media-shared-hash",
          request: { kind: "image", prompt: secretToken, sourceAssetIds: [] },
          configuration: { endpoint: secretUrl, apiKey: secretToken },
          state: "FAILED",
          creditReservationId: mismatchedMediaRes.id,
          providerJobId: secretToken,
          providerRequestId: secretToken,
          outputKey: `${orgA.id}/generated/${secretToken}.png`,
          quotedCostUsd: 0.1,
          quotedCredits: 2,
          actualCostUsd: 0.1,
          error: secretUrl,
          createdAt: sameTimestamp,
        },
      });

      // Audit entries for all 3 colliding kinds + unrelated proximity/same-actor events at identical timestamp
      const renderQueuedAudit = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "render.queued",
          entityId: sharedId,
          detail: { secretUrl },
          createdAt: new Date("2026-12-12T12:00:00.001Z"),
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "render.retried",
          entityId: retryRenderId,
          detail: { previousRenderId: sharedId, secretToken },
          createdAt: new Date("2026-12-12T12:00:00.002Z"),
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "render.queued",
          entityId: otherRenderId,
          createdAt: sameTimestamp,
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "brand.saved",
          entityId: sharedId,
          createdAt: sameTimestamp,
        },
      });
      // Agent-run-prefixed collision with sharedId as entityId must NOT be treated as AIJob direct event
      await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "ai.agent_run.approved",
          entityId: sharedId,
          createdAt: sameTimestamp,
        },
      });

      const aiAudit1 = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "ai.queued",
          entityId: sharedId,
          detail: { prompt: secretToken },
          createdAt: new Date("2026-12-12T12:01:00.000Z"),
        },
      });
      const aiAudit2 = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "ai.agent_run.rejected",
          entityId: agentRunA.id,
          createdAt: new Date("2026-12-12T12:02:00.000Z"),
        },
      });
      const aiAudit3 = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "credits.review_resolved",
          entityId: aiRes.id,
          createdAt: new Date("2026-12-12T12:03:00.000Z"),
        },
      });
      const aiAudit4 = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "ai.failed",
          entityId: sharedId,
          createdAt: new Date("2026-12-12T12:04:00.000Z"),
        },
      });
      const mediaAudit = await prisma.auditLog.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          action: "media_generation.queued",
          entityId: sharedId,
          createdAt: new Date("2026-12-12T12:05:00.000Z"),
        },
      });
      const foreignAudit = await prisma.auditLog.create({
        data: {
          organizationId: orgB.id,
          actorId: actorA.id,
          action: "ai.queued",
          entityId: sharedId,
          createdAt: sameTimestamp,
        },
      });

      // Verify renders collision trace + retry link + revision mismatch + redaction
      const renderTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "renders",
          organizationId: orgA.id,
          jobId: sharedId,
        }),
      );
      if (renderTrace.job.kind !== "renders") assert.fail();
      if (renderTrace.related.kind !== "renders") assert.fail();
      assert.equal(renderTrace.job.stage, "Stage withheld");
      assert.equal(renderTrace.related.content?.revisionMatchesJob, false);
      assert.equal(renderTrace.related.contentVersion, null);
      assert.equal(renderTrace.related.publications.length, 1);
      assert.equal(
        renderTrace.related.publications[0].attempt?.outcomeCode,
        "REDACTED_CODE",
      );
      assert.equal(renderTrace.related.mismatchedPublicationCount, 2);
      assert.deepEqual(
        renderTrace.auditTrail.items.map((i) => [i.action, i.linkType]),
        [
          ["render.queued", "job"],
          ["render.retried", "retry_source"],
        ],
      );
      assert.ok(
        renderTrace.correlation.gaps.some(
          (g) => g.code === "content_revision_superseded",
        ),
      );
      assert.ok(
        renderTrace.correlation.gaps.some(
          (g) => g.code === "missing_content_version",
        ),
      );
      assert.ok(
        renderTrace.correlation.gaps.some(
          (g) => g.code === "mismatched_publication_link",
        ),
      );

      // Verify AI chronological pagination + cross-kind isolation + terminal audit across page 2
      const aiPage1 = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "ai",
          organizationId: orgA.id,
          jobId: sharedId,
          auditTake: "2",
        }),
      );
      if (aiPage1.related.kind !== "ai") assert.fail();
      assert.equal(aiPage1.related.usageAttempts[0].agentStepId, step.id);
      assert.equal(aiPage1.related.foreignUsageExcludedCount, 1);
      assert.equal(aiPage1.related.usageAttempts.length, 1);
      assert.equal(
        aiPage1.related.usageAttempts[0].failureCode,
        "REDACTED_CODE",
      );
      assert.equal(aiPage1.auditTrail.totalCount, 4);
      assert.equal(aiPage1.auditTrail.hasMore, true);
      assert.deepEqual(
        aiPage1.auditTrail.items.map((i) => [i.id, i.action, i.linkType]),
        [
          [aiAudit1.id, "ai.queued", "job"],
          [aiAudit2.id, "ai.agent_run.rejected", "agent_run"],
        ],
      );
      // Entry #4 (ai.failed) exists on page 2, so missing_terminal_audit must NOT trigger on page 1
      assert.equal(
        aiPage1.correlation.gaps.some(
          (g) => g.code === "missing_terminal_audit",
        ),
        false,
      );

      const aiPage2 = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "ai",
          organizationId: orgA.id,
          jobId: sharedId,
          auditCursor: aiPage1.auditTrail.nextCursor!,
          auditTake: "2",
        }),
      );
      assert.equal(aiPage2.auditTrail.hasMore, false);
      assert.equal(aiPage2.auditTrail.nextCursor, null);
      assert.deepEqual(
        aiPage2.auditTrail.items.map((i) => [i.id, i.action, i.linkType]),
        [
          [aiAudit3.id, "credits.review_resolved", "credit_reservation"],
          [aiAudit4.id, "ai.failed", "job"],
        ],
      );

      // Invalid/foreign/wrong-kind audit cursors return empty items cleanly + notice gap
      for (const badCursor of [
        foreignAudit.id,
        renderQueuedAudit.id,
        mediaAudit.id,
        randomUUID(),
      ]) {
        const cursorTrace = parsePlatformSupportTrace(
          await service.getJobTrace({
            kind: "ai",
            organizationId: orgA.id,
            jobId: sharedId,
            auditCursor: badCursor,
            auditTake: "2",
          }),
        );
        assert.equal(cursorTrace.auditTrail.cursorInvalidOrOutOfScope, true);
        assert.deepEqual(cursorTrace.auditTrail.items, []);
        assert.equal(cursorTrace.auditTrail.nextCursor, null);
        assert.ok(
          cursorTrace.correlation.gaps.some(
            (g) => g.code === "cursor_invalid_or_out_of_scope",
          ),
        );
      }

      // Verify media collision trace excludes ai:-prefixed CreditReservation & flags missing terminal audit
      const mediaTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "media",
          organizationId: orgA.id,
          jobId: sharedId,
        }),
      );
      if (mediaTrace.related.kind !== "media") assert.fail();
      assert.equal(mediaTrace.related.creditReservation, null);
      assert.equal(mediaTrace.related.creditReservationMissingOrForeign, true);
      assert.deepEqual(
        mediaTrace.auditTrail.items.map((i) => [i.id, i.action]),
        [[mediaAudit.id, "media_generation.queued"]],
      );
      assert.ok(
        mediaTrace.correlation.gaps.some(
          (g) => g.code === "missing_terminal_audit",
        ),
      );

      assert.equal(
        JSON.stringify(mediaTrace).includes(mismatchedMediaRes.id),
        false,
      );
      // Inconsistent foreign keys must not disclose IDs via either the trace or the clipboard.
      await prisma.renderJob.update({
        where: { id: sharedId },
        data: { contentId: foreignContent.id },
      });
      const brokenRender = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "renders",
          organizationId: orgA.id,
          jobId: sharedId,
        }),
      );
      if (
        brokenRender.job.kind !== "renders" ||
        brokenRender.related.kind !== "renders"
      )
        assert.fail();
      assert.equal(brokenRender.job.contentId, null);
      assert.equal(brokenRender.related.contentMissingOrForeign, true);
      assert.equal(
        JSON.stringify(brokenRender).includes(foreignContent.id),
        false,
      );
      assert.doesNotMatch(buildSupportReference(brokenRender), /content=|rev=/);
      const anotherJob = await prisma.aIJob.create({
        data: {
          organizationId: orgA.id,
          actorId: actorA.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: {},
        },
      });
      await prisma.aIAgentRun.update({
        where: { id: agentRunA.id },
        data: { jobId: anotherJob.id },
      });
      const brokenAi = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "ai",
          organizationId: orgA.id,
          jobId: sharedId,
        }),
      );
      if (brokenAi.related.kind !== "ai") assert.fail();
      assert.equal(brokenAi.related.usageAttempts[0].agentStepId, null);
      assert.equal(JSON.stringify(brokenAi).includes(step.id), false);

      // Redaction check across all 3 collision traces
      for (const trace of [renderTrace, aiPage1, aiPage2, mediaTrace]) {
        assert.deepEqual(findForbiddenSupportTraceFields(trace), []);
        assert.deepEqual(findForbiddenPlatformOpsFields(trace), []);
        const raw = JSON.stringify(trace);
        assert.equal(raw.includes(secretToken), false);
        assert.equal(raw.includes(secretUrl), false);
        assert.equal(raw.includes("Collision Bait Title"), false);
      }
    });

    test("SUPPORT-01E resolves publication attempt trace independently without substituting current content, excludes inconsistent/foreign links and IDs, and hardens listJobs publications projection", async () => {
      const secretPub = `pub-secret-${randomUUID()}`;
      const opsService = new PlatformOperationsService(
        prisma as any,
        {
          client: { ping: async () => "PONG", get: async () => null },
        } as any,
      );

      const user = await prisma.user.create({
        data: {
          name: "Pub Trace Operator",
          email: "pub-trace-op@example.test",
          passwordHash: await hashPassword("SupportPass-123456"),
          verifiedAt: new Date(),
        },
      });
      const org1 = await prisma.organization.create({
        data: { name: "Pub Studio One" },
      });
      const org2 = await prisma.organization.create({
        data: { name: "Pub Studio Two" },
      });

      const conn1 = await prisma.socialConnection.create({
        data: {
          organizationId: org1.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_${secretPub}`,
          accountLabel: `Channel ${secretPub}`,
          scopes: ["https://www.googleapis.com/auth/youtube.upload"],
          accessTokenCiphertext: `tok_${secretPub}`,
          refreshTokenCiphertext: `ref_${secretPub}`,
          revokedAt: new Date("2026-12-16T08:00:00.000Z"),
        },
      });
      const foreignCampaign = await prisma.campaign.create({
        data: {
          organizationId: org2.id,
          name: "Other",
          goal: "Reach",
          audience: "Readers",
        },
      });
      const content1 = await prisma.contentItem.create({
        data: {
          organizationId: org1.id,
          campaignId: foreignCampaign.id,
          title: `Latest Title ${secretPub}`,
          platform: "YouTube",
          format: "Video",
          status: "DRAFT",
          revision: 3,
          hook: secretPub,
          body: secretPub,
          createdBy: user.id,
        },
      });
      // Only revision 2 version exists; current content is rev 3
      const version2 = await prisma.contentVersion.create({
        data: {
          contentId: content1.id,
          revision: 2,
          snapshot: { hook: secretPub },
          actorId: user.id,
        },
      });
      const render2 = await prisma.renderJob.create({
        data: {
          organizationId: org1.id,
          contentId: content1.id,
          contentRevision: 2,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          snapshot: { secretPub },
          options: {},
          status: "SUCCEEDED",
          progress: 100,
          stage: "Ready for review",
          totalScenes: 1,
          approvedAt: new Date("2026-12-16T07:00:00.000Z"),
          approvedBy: user.id,
          outputKey: `${org1.id}/${secretPub}.mp4`,
          outputBytes: 4096,
        },
      });
      const intent1 = await prisma.publicationIntent.create({
        data: {
          organizationId: org1.id,
          contentId: content1.id,
          contentRevision: 2,
          renderId: render2.id,
          platform: "YouTube",
          snapshot: { hook: secretPub },
          requestKey: `req_${secretPub}`,
          requestHash: `hash_${secretPub}`,
          createdBy: user.id,
        },
      });
      const review1 = await prisma.publicationPolicyReview.create({
        data: {
          organizationId: org1.id,
          intentId: intent1.id,
          connectionId: conn1.id,
          contentRevision: 2,
          policyVersion: "yt-2026.12",
          metadata: { title: secretPub },
          snapshotHash: `snap_${secretPub}`,
          reviewedBy: user.id,
          expiresAt: new Date("2026-12-17T09:00:00.000Z"),
        },
      });

      const sharedPubCollisionId = randomUUID();
      const attempt1 = await prisma.publicationAttempt.create({
        data: {
          id: sharedPubCollisionId,
          organizationId: org1.id,
          intentId: intent1.id,
          connectionId: conn1.id,
          contentId: content1.id,
          contentRevision: 2,
          requestKey: `ak_${secretPub}`,
          requestHash: `ah_${secretPub}`,
          status: "UNKNOWN",
          version: 3,
          outcomeCode: "Bearer upload_secret_token",
          mediaSha256: "a".repeat(64),
          mediaBytes: 4096,
          policySnapshot: { secret: secretPub },
          uploadSessionCiphertext: `sess_${secretPub}`,
          providerRequestId: `req_id_${secretPub}`,
          providerPostId: `post_id_${secretPub}`,
          createdAt: new Date("2026-12-16T07:30:00.000Z"),
          startedAt: new Date("2026-12-16T07:31:00.000Z"),
        },
      });
      // Same UUID on a RenderJob in org1 should never bleed into publications audit/lookup
      await prisma.renderJob.create({
        data: {
          id: sharedPubCollisionId,
          organizationId: org1.id,
          contentId: content1.id,
          contentRevision: 3,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          snapshot: {},
          options: {},
          status: "FAILED",
          totalScenes: 1,
        },
      });
      const schedule1 = await prisma.publicationSchedule.create({
        data: {
          organizationId: org1.id,
          intentId: intent1.id,
          connectionId: conn1.id,
          actorId: user.id,
          requestKey: `sk_${secretPub}`,
          guidanceFingerprint: `fp_${secretPub}`,
          dueAt: new Date("2026-12-16T07:30:00.000Z"),
          status: "NEEDS_REVIEW",
          claimedAt: new Date("2026-12-16T07:30:05.000Z"),
          completedAt: new Date("2026-12-16T07:32:00.000Z"),
          outcomeCode: "UPLOAD_UNCERTAIN",
          attemptId: attempt1.id,
        },
      });

      const aIntent = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "publication.prepared",
          entityId: intent1.id,
          detail: { secret: secretPub },
          createdAt: new Date("2026-12-16T07:10:00.000Z"),
        },
      });
      const aSchedule = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "publication.schedule_needs_review",
          entityId: schedule1.id,
          createdAt: new Date("2026-12-16T07:20:00.000Z"),
        },
      });
      const aReserved = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "publication.attempt_reserved",
          entityId: attempt1.id,
          detail: { requestKey: secretPub },
          createdAt: new Date("2026-12-16T07:30:00.000Z"),
        },
      });
      // Bait audits (same colliding UUID on render/intent actions on attempt1.id, proximity content edit, connection revoke)
      await prisma.auditLog.createMany({
        data: [
          {
            organizationId: org1.id,
            actorId: user.id,
            action: "render.failed",
            entityId: attempt1.id,
            createdAt: new Date("2026-12-16T07:30:01.000Z"),
          },
          {
            organizationId: org1.id,
            actorId: user.id,
            action: "publication.prepared",
            entityId: attempt1.id,
            createdAt: new Date("2026-12-16T07:30:02.000Z"),
          },
          {
            organizationId: org1.id,
            actorId: user.id,
            action: "social_connection.revoked",
            entityId: conn1.id,
            createdAt: new Date("2026-12-16T07:30:03.000Z"),
          },
          {
            organizationId: org2.id,
            actorId: user.id,
            action: "publication.confirmed",
            entityId: attempt1.id,
            createdAt: new Date("2026-12-16T07:30:04.000Z"),
          },
        ],
      });

      const pubTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "publications",
          organizationId: org1.id,
          jobId: attempt1.id,
          auditTake: "2",
        }),
      );
      if (
        pubTrace.job.kind !== "publications" ||
        pubTrace.related.kind !== "publications"
      )
        assert.fail();
      assert.equal(pubTrace.job.outcomeCode, "REDACTED_CODE");
      assert.equal(pubTrace.job.hasMediaDigest, true);
      assert.equal(pubTrace.job.hasUploadSession, true);
      assert.equal(pubTrace.job.hasProviderPostId, true);
      assert.equal(pubTrace.related.intent?.id, intent1.id);
      assert.equal(pubTrace.related.intent?.renderId, render2.id);
      assert.equal(pubTrace.related.connection?.id, conn1.id);
      assert.equal(pubTrace.related.connection?.socialProvider, "YOUTUBE");
      assert.equal(pubTrace.related.content?.campaignId, null);
      assert.equal(
        JSON.stringify(pubTrace).includes(foreignCampaign.id),
        false,
      );
      assert.equal(pubTrace.related.content?.revision, 3);
      assert.equal(pubTrace.related.content?.revisionMatchesAttempt, false);
      assert.equal(pubTrace.related.contentVersion?.id, version2.id);
      assert.equal(pubTrace.related.policyReview?.id, review1.id);
      assert.equal(pubTrace.related.schedule?.id, schedule1.id);
      assert.equal(pubTrace.related.schedule?.linkBasis, "attempt_and_intent");
      assert.equal(pubTrace.related.render?.id, render2.id);
      const gapCodes = new Set(pubTrace.correlation.gaps.map((g) => g.code));
      assert.ok(gapCodes.has("content_revision_superseded"));
      assert.ok(gapCodes.has("connection_revoked"));
      assert.ok(gapCodes.has("publication_outcome_unknown"));
      assert.ok(gapCodes.has("missing_terminal_audit"));
      assert.equal(pubTrace.auditTrail.totalCount, 3);
      assert.deepEqual(
        pubTrace.auditTrail.items.map((x) => [x.id, x.action, x.linkType]),
        [
          [aIntent.id, "publication.prepared", "publication_intent"],
          [
            aSchedule.id,
            "publication.schedule_needs_review",
            "publication_schedule",
          ],
        ],
      );
      const pubPage2 = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "publications",
          organizationId: org1.id,
          jobId: attempt1.id,
          auditCursor: pubTrace.auditTrail.nextCursor!,
          auditTake: "2",
        }),
      );
      assert.deepEqual(
        pubPage2.auditTrail.items.map((x) => x.id),
        [aReserved.id],
      );
      assert.equal(pubPage2.auditTrail.hasMore, false);

      assert.deepEqual(findForbiddenSupportTraceFields(pubTrace), []);
      assert.equal(JSON.stringify(pubTrace).includes(secretPub), false);
      assert.equal(JSON.stringify(pubTrace).includes("a".repeat(64)), false);
      assert.doesNotMatch(buildSupportReference(pubTrace), /\n|Latest Title/);
      assert.match(
        buildSupportReference(pubTrace),
        new RegExp(
          `intent=${intent1.id}.*content=${content1.id}.*rev=2.*outcome=REDACTED_CODE`,
        ),
      );

      // Missing historical ContentVersion stays missing even though ContentItem is rev 3
      await prisma.contentVersion.delete({ where: { id: version2.id } });
      const missingVerTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "publications",
          organizationId: org1.id,
          jobId: attempt1.id,
        }),
      );
      if (missingVerTrace.related.kind !== "publications") assert.fail();
      assert.equal(missingVerTrace.related.contentVersion, null);
      assert.ok(
        missingVerTrace.correlation.gaps.some(
          (g) => g.code === "missing_content_version",
        ),
      );

      // Inconsistent / foreign ownership links on attempt & listJobs("publications")
      const foreignContent = await prisma.contentItem.create({
        data: {
          organizationId: org2.id,
          title: `Foreign Pub ${secretPub}`,
          platform: "YouTube",
          format: "Video",
          createdBy: user.id,
        },
      });
      const wrongRevRender = await prisma.renderJob.create({
        data: {
          organizationId: org1.id,
          contentId: content1.id,
          contentRevision: 3,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });
      const foreignSchedule = await prisma.publicationSchedule.create({
        data: {
          organizationId: org2.id,
          intentId: (
            await prisma.publicationIntent.create({
              data: {
                organizationId: org2.id,
                contentId: foreignContent.id,
                contentRevision: 1,
                platform: "YouTube",
                snapshot: {},
                requestKey: randomUUID(),
                requestHash: randomUUID(),
                createdBy: user.id,
              },
            })
          ).id,
          connectionId: (
            await prisma.socialConnection.create({
              data: {
                organizationId: org2.id,
                provider: "YOUTUBE",
                externalAccountId: `UC_F_${secretPub}`,
                accountLabel: "Foreign",
                scopes: [],
                accessTokenCiphertext: secretPub,
              },
            })
          ).id,
          actorId: user.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-12-16T08:00:00.000Z"),
          attemptId: attempt1.id,
        },
      });
      await prisma.publicationIntent.update({
        where: { id: intent1.id },
        data: { renderId: wrongRevRender.id },
      });
      const brokenLinksTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "publications",
          organizationId: org1.id,
          jobId: attempt1.id,
        }),
      );
      if (
        brokenLinksTrace.job.kind !== "publications" ||
        brokenLinksTrace.related.kind !== "publications"
      )
        assert.fail();
      assert.equal(brokenLinksTrace.related.intent?.renderId, null);
      assert.equal(brokenLinksTrace.related.render, null);
      assert.equal(brokenLinksTrace.related.renderMissingOrMismatched, true);
      assert.equal(brokenLinksTrace.related.schedule, null);
      assert.equal(
        brokenLinksTrace.related.scheduleMismatchedOrAmbiguous,
        true,
      );
      assert.equal(
        JSON.stringify(brokenLinksTrace).includes(foreignSchedule.id),
        false,
      );
      assert.equal(
        JSON.stringify(brokenLinksTrace).includes(wrongRevRender.id),
        false,
      );

      // Foreign content & mismatched intent revision withhold unverified IDs in both trace & listJobs("publications")
      await prisma.publicationIntent.update({
        where: { id: intent1.id },
        data: { contentRevision: 3 },
      });
      await prisma.publicationAttempt.update({
        where: { id: attempt1.id },
        data: { contentId: foreignContent.id },
      });
      const inconsistentTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "publications",
          organizationId: org1.id,
          jobId: attempt1.id,
        }),
      );
      if (
        inconsistentTrace.job.kind !== "publications" ||
        inconsistentTrace.related.kind !== "publications"
      )
        assert.fail();
      assert.equal(inconsistentTrace.job.intentId, null);
      assert.equal(inconsistentTrace.job.contentId, null);
      assert.equal(inconsistentTrace.related.intent, null);
      assert.equal(inconsistentTrace.related.intentMismatched, true);
      assert.equal(inconsistentTrace.related.content, null);
      assert.equal(inconsistentTrace.related.contentMissingOrForeign, true);
      assert.equal(
        JSON.stringify(inconsistentTrace).includes(foreignContent.id),
        false,
      );
      assert.equal(
        JSON.stringify(inconsistentTrace).includes(intent1.id),
        false,
      );

      const listedPubs = await opsService.listJobs({
        domain: "publications",
        organizationId: org1.id,
      });
      const corruptedRow = listedPubs.items.find(
        (i: { id: string }) => i.id === attempt1.id,
      ) as {
        intentId: string | null;
        contentId: string | null;
        platform: string | null;
      };
      assert.equal(corruptedRow.intentId, null);
      assert.equal(corruptedRow.contentId, null);
      assert.equal(corruptedRow.platform, null);
    });

    test("SUPPORT-01F traces credit reservations strictly with writer/ledger validation, exclusion of ambiguous/foreign links, unknown costs, and pagination", async () => {
      const secretRes = "support01f-secret-" + randomUUID();
      const user = await prisma.user.create({
        data: {
          name: "Support Reservation Actor",
          email: `support-res-${randomUUID()}@example.test`,
          passwordHash: await hashPassword("SupportPass-123"),
          verifiedAt: new Date(),
        },
      });
      const org1 = await prisma.organization.create({
        data: { name: "Support Res Org 1", timezone: "UTC" },
      });
      const org2 = await prisma.organization.create({
        data: { name: "Support Res Org 2", timezone: "UTC" },
      });
      await prisma.creditAccount.create({
        data: {
          organizationId: org1.id,
          available: 500,
          reserved: 0,
          revision: 1,
        },
      });
      await prisma.creditAccount.create({
        data: {
          organizationId: org2.id,
          available: 500,
          reserved: 0,
          revision: 1,
        },
      });

      // 1. Positive AI reservation in REVIEW state with unknown AI usage outcome, 3 audit entries for cursor pagination, and same-UUID collision on RenderJob
      const sharedCollisionResId = randomUUID();
      const aiJob = await prisma.aIJob.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "strategy",
          input: { secret: secretRes },
          status: "FAILED",
          attempts: 2,
          error: `AI provider error ${secretRes}`,
        },
      });
      const aiRes = await prisma.$transaction(async (tx) => {
        const res = await tx.creditReservation.create({
          data: {
            id: sharedCollisionResId,
            organizationId: org1.id,
            reference: `ai:${aiJob.id}`,
            credits: 5,
            state: "REVIEW",
          },
        });
        await tx.creditEntry.create({
          data: {
            organizationId: org1.id,
            operationKey: `reserve:${res.id}`,
            requestHash: randomUUID(),
            kind: "RESERVE",
            availableDelta: -5,
            reservedDelta: 5,
            availableAfter: 495,
            reservedAfter: 5,
            sequence: 2,
            reference: `ai:${aiJob.id}`,
            reason: `Reserved secret ledger reason ${secretRes}`,
            actorId: user.id,
          },
        });
        await tx.creditAccount.update({
          where: { organizationId: org1.id },
          data: { available: 495, reserved: 5, revision: 2 },
        });
        return res;
      });
      await prisma.aIJob.update({
        where: { id: aiJob.id },
        data: { creditReservationId: aiRes.id },
      });
      await prisma.aIUsage.create({
        data: {
          organizationId: org1.id,
          jobId: aiJob.id,
          provider: "openai",
          model: "gpt-5",
          latencyMs: 320,
          success: false,
          unknownOutcome: true,
          providerRequestId: `prov_req_${secretRes}`,
          inputTokens: 120,
          outputTokens: 0,
          estimatedCostUsd: 0.015,
        },
      });
      // Unrelated RenderJob sharing the exact reservation UUID in org1
      const renderCollisionContent = await prisma.contentItem.create({
        data: {
          organizationId: org1.id,
          title: `Res Collision Content ${secretRes}`,
          platform: "YouTube",
          format: "Video",
          hook: secretRes,
          body: secretRes,
          cta: secretRes,
          status: "APPROVED",
          revision: 1,
          createdBy: user.id,
        },
      });
      await prisma.renderJob.create({
        data: {
          id: sharedCollisionResId,
          organizationId: org1.id,
          contentId: renderCollisionContent.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          snapshot: {},
          options: {},
          status: "FAILED",
          totalScenes: 1,
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "render.failed",
          entityId: sharedCollisionResId,
          detail: { secret: secretRes },
          createdAt: new Date("2026-12-16T08:00:00.000Z"),
        },
      });
      await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "credits.adjusted",
          entityId: aiRes.id,
          detail: { reason: secretRes },
          createdAt: new Date("2026-12-16T08:00:30.000Z"),
        },
      });
      const resAudit1 = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "ai.queued",
          entityId: aiJob.id,
          detail: { prompt: secretRes },
          createdAt: new Date("2026-12-16T08:01:00.000Z"),
        },
      });
      const resAudit2 = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "ai.failed",
          entityId: aiJob.id,
          detail: { error: secretRes },
          createdAt: new Date("2026-12-16T08:02:00.000Z"),
        },
      });
      const resAudit3 = await prisma.auditLog.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          action: "credits.review_resolved",
          entityId: aiRes.id,
          detail: { note: secretRes },
          createdAt: new Date("2026-12-16T08:03:00.000Z"),
        },
      });

      const page1 = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: aiRes.id,
          auditTake: 2,
        }),
      );
      if (
        page1.job.kind !== "reservations" ||
        page1.related.kind !== "reservations"
      )
        assert.fail();
      assert.equal(page1.job.id, aiRes.id);
      assert.equal(page1.job.state, "REVIEW");
      assert.equal(page1.job.credits, 5);
      assert.equal(page1.job.consumed, 0);
      assert.equal(page1.job.remainingHeldCredits, 5);
      assert.equal(page1.job.referenceSource, "ai");
      assert.equal(page1.job.resolvable, true);
      assert.equal(page1.job.resolveBlockedReason, null);
      assert.equal(page1.related.linkStatus, "verified");
      assert.equal(page1.related.linkedJob?.kind, "ai");
      assert.equal(page1.related.linkedJob?.id, aiJob.id);
      assert.equal(page1.related.linkedJob?.hasUnknownProviderOutcome, true);
      assert.equal(page1.related.hasReserveEntry, true);
      assert.equal(page1.related.hasSettlementEntry, false);
      assert.equal(page1.related.ledgerEntries.length, 1);
      assert.equal(page1.related.mismatchedEntriesExcludedCount, 0);
      assert.ok(page1.related.currentAccountBalance);
      assert.equal(page1.auditTrail.totalCount, 3);
      assert.equal(page1.auditTrail.items.length, 2);
      assert.equal(page1.auditTrail.items[0].id, resAudit1.id);
      assert.equal(page1.auditTrail.items[1].id, resAudit2.id);
      assert.ok(page1.auditTrail.nextCursor);
      assert.ok(
        page1.correlation.gaps.some(
          (g) => g.code === "provider_outcome_or_cost_incomplete",
        ),
      );
      assert.deepEqual(findForbiddenSupportTraceFields(page1), []);
      assert.equal(JSON.stringify(page1).includes(secretRes), false);

      const page2 = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: aiRes.id,
          auditCursor: page1.auditTrail.nextCursor,
          auditTake: 2,
        }),
      );
      assert.equal(page2.auditTrail.items.length, 1);
      assert.equal(page2.auditTrail.items[0].id, resAudit3.id);
      assert.equal(page2.auditTrail.nextCursor, null);

      // Foreign org lookup or unrelated audit cursor fails/stays isolated
      await assert.rejects(() =>
        service.getJobTrace({
          kind: "reservations",
          organizationId: org2.id,
          jobId: aiRes.id,
        }),
      );
      const foreignCursorTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: aiRes.id,
          auditCursor: randomUUID(),
        }),
      );
      assert.equal(
        foreignCursorTrace.auditTrail.cursorInvalidOrOutOfScope,
        true,
      );
      assert.equal(foreignCursorTrace.auditTrail.items.length, 0);

      // 2. Settled media reservation with missing settlement entry & reported null actualCostUsd
      const mediaJob = await prisma.mediaGeneration.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          request: {
            kind: "video",
            prompt: `Media prompt ${secretRes}`,
            sourceAssetIds: [],
          },
          configuration: { apiKey: secretRes },
          quotedCredits: 10,
          quotedCostUsd: 0.25,
          actualCostUsd: null,
          state: "SUCCEEDED",
          outputKey: `${org1.id}/media/${secretRes}.mp4`,
        },
      });
      const mediaRes = await prisma.$transaction(async (tx) => {
        const r = await reserveCredits(
          tx,
          org1.id,
          `media:${mediaJob.id}`,
          10,
          user.id,
        );
        await tx.mediaGeneration.update({
          where: { id: mediaJob.id },
          data: { creditReservationId: r.id },
        });
        return settleCredits(
          tx,
          org1.id,
          r.id,
          10,
          `Settled media secret ${secretRes}`,
          user.id,
        );
      });
      const mediaTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: mediaRes.id,
        }),
      );
      if (
        mediaTrace.job.kind !== "reservations" ||
        mediaTrace.related.kind !== "reservations"
      )
        assert.fail();
      assert.equal(mediaTrace.job.state, "SETTLED");
      assert.equal(mediaTrace.job.consumed, 10);
      assert.equal(mediaTrace.job.remainingHeldCredits, 0);
      assert.equal(mediaTrace.job.referenceSource, "media");
      assert.equal(mediaTrace.job.resolvable, false);
      assert.equal(mediaTrace.job.resolveBlockedReason, "ALREADY_RESOLVED");
      assert.equal(mediaTrace.related.linkedJob?.kind, "media");
      assert.equal(mediaTrace.related.linkedJob?.id, mediaJob.id);
      assert.equal(mediaTrace.related.linkedJob?.actualCostUsd, null);
      assert.equal(mediaTrace.related.hasReserveEntry, true);
      assert.equal(mediaTrace.related.hasSettlementEntry, true);
      assert.equal(mediaTrace.related.ledgerEntries.length, 2);
      assert.ok(
        mediaTrace.correlation.gaps.some(
          (g) => g.code === "actual_cost_unknown",
        ),
      );
      assert.equal(JSON.stringify(mediaTrace).includes(secretRes), false);

      // 3. Ambiguous dual AI + Media links -> exclude BOTH IDs
      const ambRes = await prisma.creditReservation.create({
        data: {
          organizationId: org1.id,
          reference: `ai:${randomUUID()}`,
          credits: 4,
          state: "REVIEW",
        },
      });
      const ambAi = await prisma.aIJob.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "scene",
          input: {},
          status: "FAILED",
          creditReservationId: ambRes.id,
        },
      });
      const ambMedia = await prisma.mediaGeneration.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          request: { kind: "video", prompt: "ambiguous", sourceAssetIds: [] },
          configuration: {},
          quotedCredits: 4,
          quotedCostUsd: 0.1,
          state: "FAILED",
          creditReservationId: ambRes.id,
        },
      });
      const ambTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: ambRes.id,
        }),
      );
      if (
        ambTrace.job.kind !== "reservations" ||
        ambTrace.related.kind !== "reservations"
      )
        assert.fail();
      assert.equal(ambTrace.related.linkStatus, "ambiguous");
      assert.equal(ambTrace.related.linkedJob, null);
      assert.equal(ambTrace.related.ambiguousJobLinksExcluded, true);
      assert.equal(ambTrace.job.resolvable, false);
      assert.equal(ambTrace.job.resolveBlockedReason, "LINKED_JOB_UNVERIFIED");
      assert.equal(JSON.stringify(ambTrace).includes(ambAi.id), false);
      assert.equal(JSON.stringify(ambTrace).includes(ambMedia.id), false);
      assert.ok(
        ambTrace.correlation.gaps.some(
          (g) => g.code === "ambiguous_credit_job_link",
        ),
      );

      // 4. Foreign / mismatched writer reference + mismatched ledger reference + pending RESERVED terminal job
      const foreignAi = await prisma.aIJob.create({
        data: {
          organizationId: org2.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "content",
          input: {},
          status: "FAILED",
        },
      });
      const mismatchedRes = await prisma.creditReservation.create({
        data: {
          organizationId: org1.id,
          reference: `ai:${foreignAi.id}`,
          credits: 3,
          state: "REVIEW",
        },
      });
      await prisma.aIJob.update({
        where: { id: foreignAi.id },
        data: { creditReservationId: mismatchedRes.id },
      });
      await prisma.creditEntry.create({
        data: {
          organizationId: org1.id,
          operationKey: `reserve:${mismatchedRes.id}`,
          requestHash: randomUUID(),
          kind: "RESERVE",
          availableDelta: -3,
          reservedDelta: 3,
          availableAfter: 400,
          reservedAfter: 3,
          sequence: 99,
          reference: "wrong-reference",
          reason: `mismatched ledger ${secretRes}`,
          actorId: user.id,
        },
      });
      const mismatchedTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: mismatchedRes.id,
        }),
      );
      if (
        mismatchedTrace.job.kind !== "reservations" ||
        mismatchedTrace.related.kind !== "reservations"
      )
        assert.fail();
      assert.equal(
        mismatchedTrace.related.linkStatus,
        "excluded_foreign_or_mismatched",
      );
      assert.equal(mismatchedTrace.related.linkedJob, null);
      assert.equal(
        mismatchedTrace.related.foreignOrMismatchedJobExcludedCount,
        1,
      );
      assert.equal(mismatchedTrace.related.mismatchedEntriesExcludedCount, 1);
      assert.equal(mismatchedTrace.related.hasReserveEntry, false);
      assert.equal(
        mismatchedTrace.job.resolveBlockedReason,
        "LINKED_JOB_UNVERIFIED",
      );
      assert.equal(
        JSON.stringify(mismatchedTrace).includes(foreignAi.id),
        false,
      );
      assert.ok(
        mismatchedTrace.correlation.gaps.some(
          (g) => g.code === "foreign_or_mismatched_credit_job",
        ),
      );
      assert.ok(
        mismatchedTrace.correlation.gaps.some(
          (g) => g.code === "credit_ledger_inconsistent",
        ),
      );

      // 5. RESERVED state with terminal linked job + "other" source reservation
      const pendingAi = await prisma.aIJob.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "content",
          input: {},
          status: "SUCCEEDED",
        },
      });
      const pendingRes = await prisma.creditReservation.create({
        data: {
          organizationId: org1.id,
          reference: `ai:${pendingAi.id}`,
          credits: 3,
          state: "RESERVED",
        },
      });
      await prisma.aIJob.update({
        where: { id: pendingAi.id },
        data: { creditReservationId: pendingRes.id },
      });
      const pendingTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: pendingRes.id,
        }),
      );
      assert.ok(
        pendingTrace.correlation.gaps.some(
          (g) => g.code === "pending_reservation_terminal_job",
        ),
      );

      // 6. SUPPORT-01H negative boundaries: wrong writer prefix (media: pointing to AIJob), "other" unlinked source with missing CreditAccount, RELEASED ledger check, and ambiguous reference redaction
      const prefixAi = await prisma.aIJob.create({
        data: {
          organizationId: org1.id,
          actorId: user.id,
          requestKey: randomUUID(),
          task: "scene",
          input: {},
          status: "FAILED",
        },
      });
      const wrongPrefixRes = await prisma.creditReservation.create({
        data: {
          organizationId: org1.id,
          reference: `media:${prefixAi.id}`,
          credits: 2,
          state: "REVIEW",
        },
      });
      await prisma.aIJob.update({
        where: { id: prefixAi.id },
        data: { creditReservationId: wrongPrefixRes.id },
      });
      const wrongPrefixTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: org1.id,
          jobId: wrongPrefixRes.id,
        }),
      );
      if (wrongPrefixTrace.related.kind !== "reservations") assert.fail();
      assert.equal(
        wrongPrefixTrace.related.linkStatus,
        "excluded_foreign_or_mismatched",
      );
      assert.equal(wrongPrefixTrace.related.linkedJob, null);
      assert.equal(
        JSON.stringify(wrongPrefixTrace).includes(prefixAi.id),
        false,
      );

      // "other" source without CreditAccount + RELEASED entry delta mismatch
      const noAcctOrg = await prisma.organization.create({
        data: { name: "Support No Account Org", timezone: "UTC" },
      });
      const releasedOtherRes = await prisma.creditReservation.create({
        data: {
          organizationId: noAcctOrg.id,
          reference: `manual:${randomUUID()}`,
          credits: 7,
          consumed: 0,
          state: "RELEASED",
          resolvedAt: new Date("2026-12-16T09:00:00.000Z"),
        },
      });
      await prisma.creditEntry.create({
        data: {
          organizationId: noAcctOrg.id,
          operationKey: `reserve:${releasedOtherRes.id}`,
          requestHash: randomUUID(),
          kind: "RESERVE",
          availableDelta: -7,
          reservedDelta: 6, // delta mismatch against reservation.credits=7!
          availableAfter: 93,
          reservedAfter: 6,
          sequence: 1,
          reference: releasedOtherRes.reference,
          reason: `secret mismatch ${secretRes}`,
          actorId: user.id,
        },
      });
      await prisma.creditEntry.create({
        data: {
          organizationId: noAcctOrg.id,
          operationKey: `settle:${releasedOtherRes.id}`,
          requestHash: randomUUID(),
          kind: "RELEASE",
          availableDelta: 7,
          reservedDelta: -7,
          availableAfter: 100,
          reservedAfter: 0,
          sequence: 2,
          reference: releasedOtherRes.reference,
          reason: `released secret ${secretRes}`,
          actorId: user.id,
        },
      });
      const releasedTrace = parsePlatformSupportTrace(
        await service.getJobTrace({
          kind: "reservations",
          organizationId: noAcctOrg.id,
          jobId: releasedOtherRes.id,
        }),
      );
      if (
        releasedTrace.job.kind !== "reservations" ||
        releasedTrace.related.kind !== "reservations"
      )
        assert.fail();
      assert.equal(releasedTrace.job.referenceSource, "other");
      assert.equal(releasedTrace.related.linkStatus, "unlinked");
      assert.equal(releasedTrace.related.currentAccountBalance, null);
      assert.equal(releasedTrace.related.hasReserveEntry, true);
      assert.equal(releasedTrace.related.hasSettlementEntry, true);
      assert.ok(
        releasedTrace.correlation.gaps.some(
          (g) => g.code === "credit_account_missing",
        ),
      );
      assert.ok(
        releasedTrace.correlation.gaps.some(
          (g) => g.code === "credit_ledger_inconsistent",
        ),
      );
      assert.equal(JSON.stringify(releasedTrace).includes(secretRes), false);

      // Ambiguous reservation reference string omits excluded IDs and marks error_recorded=no
      const ambRef = buildSupportReference(ambTrace);
      assert.equal(ambRef.includes(ambAi.id), false);
      assert.equal(ambRef.includes(ambMedia.id), false);
      assert.ok(ambRef.includes("error_recorded=no"));
    });
  });
});
