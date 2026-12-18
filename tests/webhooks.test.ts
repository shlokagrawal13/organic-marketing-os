import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  WEBHOOKS_CSV_HEADERS,
  buildWebhooksOverviewReport,
  findForbiddenWebhookFields,
  serializeWebhooksCsv,
  validateWebhookDestinationUrl,
  verifyWebhookSignatureAndReplay,
  webhooksExportQuerySchema,
  webhooksOverviewQuerySchema,
  webhooksVerifyInputSchema,
} from "../packages/core/webhooks";
import { WebhooksService } from "../dist/apps/api/src/webhooks";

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

describe("WEBHOOKS-01A-C: Unit Contracts & PGlite Isolation", () => {
  test("enforces HTTPS + SSRF destination guards, HMAC-SHA256 verification, replay window, and schema bounds", () => {
    // SSRF & scheme protections
    assert.equal(
      validateWebhookDestinationUrl("https://hooks.example.org/mos").valid,
      true,
    );
    for (const unsafe of [
      "http://hooks.example.org/mos",
      "https://user:pass@hooks.example.org/mos",
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.8/hook",
      "https://172.16.5.4/hook",
      "https://192.168.1.10/hook",
      "https://[::1]/hook",
      "https://redis/hook",
      "https://api.internal/hook",
    ]) {
      assert.equal(
        validateWebhookDestinationUrl(unsafe).valid,
        false,
        `Should block unsafe URL ${unsafe}`,
      );
    }

    const secret = "unit-test-webhook-secret-1234";
    const payload = '{"event":"invoice.paid"}';
    const ts = 1766000000;
    const sig = createHmac("sha256", secret)
      .update(`${ts}.${payload}`)
      .digest("hex");

    const ok = verifyWebhookSignatureAndReplay({
      idempotencyKey: "evt-1",
      timestampUnix: ts,
      rawPayload: payload,
      signingSecret: secret,
      signatureHex: sig,
      destinationUrl: "https://hooks.example.org/mos",
      nowSeconds: ts + 60,
    });
    assert.equal(ok.withinReplayWindow, true);
    assert.equal(ok.signatureValid, true);
    assert.equal(ok.idempotencyOutcome, "NEW_EVENT");
    assert.equal(ok.destinationCheck?.valid, true);
    assert.equal(JSON.stringify(ok).includes(secret), false);

    // Expired timestamp + payload conflict detection
    const conflict = verifyWebhookSignatureAndReplay({
      idempotencyKey: "evt-1",
      timestampUnix: ts,
      rawPayload: payload,
      signingSecret: secret,
      signatureHex: sig,
      existingPayloadHash: createHash("sha256")
        .update("different")
        .digest("hex"),
      nowSeconds: ts + 600,
    });
    assert.equal(conflict.withinReplayWindow, false);
    assert.equal(conflict.idempotencyOutcome, "PAYLOAD_CONFLICT_409");

    assert.throws(() =>
      webhooksOverviewQuerySchema.parse({ domain: "INVALID" }),
    );
    assert.throws(() =>
      webhooksVerifyInputSchema.parse({ signingSecret: "short" }),
    );
    assert.throws(() => webhooksExportQuerySchema.parse({ format: "xml" }));
  });

  test("aggregates 5 webhook domains without secrets and serializes CWE-1236 BOM CSV", () => {
    const now = new Date("2026-12-18T00:00:00.000Z");
    const report = buildWebhooksOverviewReport({
      organizationId: "org-wh",
      organizationName: '=HYPERLINK("https://evil.test")',
      billingEvents: [
        {
          id: "be-1",
          provider: "stripe",
          type: "=CMD('calc') invoice.paid Café 🚀",
          status: "PROCESSED",
          applied: true,
          payloadHash: "abcd1234abcd1234abcd1234abcd1234",
          providerCreatedAt: now,
          receivedAt: now,
        },
      ],
      renderJobs: [
        {
          id: "rj-1",
          status: "FAILED",
          requestKey: "rk-render-1",
          contentRevision: 1,
          completedAt: now,
          createdAt: now,
        },
      ],
      publicationAttempts: [],
      mediaGenerations: [],
      socialConnections: [],
      query: webhooksOverviewQuerySchema.parse({}),
      now,
    });

    assert.equal(report.domainMatrix.length, 5);
    assert.equal(report.summary.outboundDeliveryConfigured, false);
    assert.equal(report.summary.failedOrUnknownEvents, 1);
    assert.deepEqual(findForbiddenWebhookFields(report), []);

    const csv = serializeWebhooksCsv(report);
    assert.equal(csv.startsWith("\uFEFF"), true);
    const matrix = parseRfc4180Csv(csv);
    assert.deepEqual(matrix[0], [...WEBHOOKS_CSV_HEADERS]);
    const joined = matrix.map((r) => r.join("|")).join("\n");
    assert.ok(joined.includes("'=HYPERLINK("));
    assert.ok(joined.includes("'=CMD('calc') invoice.paid Café 🚀"));

    assert.throws(() =>
      serializeWebhooksCsv({
        ...report,
        events: [{ ...report.events[0]!, payload: { secret: true } } as any],
      }),
    );
  });

  describe("PostgreSQL WebhooksService Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: WebhooksService;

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
      service = new WebhooksService(prisma as any);
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("isolates tenant webhook events, strips secrets, simulates replay/conflict, and writes audit logs", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Webhook Tester",
          email: `wh-pg-${randomUUID()}@example.test`,
          passwordHash: "scrypt:test",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "WH Alpha Studio" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "WH Beta Studio" },
      });

      const rawPayload = '{"type":"invoice.paid","amount":1900}';
      const payloadHash = createHash("sha256").update(rawPayload).digest("hex");

      await prisma.billingEvent.create({
        data: {
          provider: "stripe",
          externalId: "evt_alpha_paid_1",
          type: "invoice.paid",
          organizationId: orgAlpha.id,
          providerCreatedAt: new Date("2026-12-18T00:00:00.000Z"),
          payload: { secretCustomerEmail: "alpha-secret@example.test" },
          payloadHash,
          status: "PROCESSED",
          applied: true,
        },
      });
      await prisma.billingEvent.create({
        data: {
          provider: "stripe",
          externalId: "evt_beta_paid_1",
          type: "invoice.paid",
          organizationId: orgBeta.id,
          providerCreatedAt: new Date("2026-12-18T00:00:00.000Z"),
          payload: { betaSecret: "beta-secret-payload" },
          payloadHash: "beta-hash-1",
          status: "PROCESSED",
          applied: true,
        },
      });

      const content = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "WH Render Post",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          revision: 1,
          scenes: [],
          createdBy: user.id,
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: "rk-alpha-1",
          requestHash: "rh-alpha-1",
          snapshot: { secret: "alpha-snap" },
          options: { preset: "9:16" },
          status: "SUCCEEDED",
          totalScenes: 1,
          completedAt: new Date("2026-12-18T00:05:00.000Z"),
        },
      });

      const overview = await service.getOverview(orgAlpha.id, {});
      assert.equal(overview.summary.paymentInboxEvents, 1);
      assert.equal(overview.summary.renderingCompletionEvents, 1);
      assert.deepEqual(findForbiddenWebhookFields(overview), []);
      const serialized = JSON.stringify(overview);
      assert.equal(serialized.includes("alpha-secret@example.test"), false);
      assert.equal(serialized.includes("beta-secret-payload"), false);
      assert.equal(serialized.includes("evt_beta_paid_1"), false);

      // Idempotency match vs conflict via verifyContract (explicit PAYMENT domain & provider required)
      const replay = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "evt_alpha_paid_1",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload,
        signingSecret: "signing-secret-long-enough",
        destinationUrl: "https://hooks.example.org/mos",
      });
      assert.equal(replay.idempotencyOutcome, "IDEMPOTENT_REPLAY");

      const conflict = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "evt_alpha_paid_1",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: '{"tampered":true}',
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(conflict.idempotencyOutcome, "PAYLOAD_CONFLICT_409");

      const exported = await service.exportReport(orgAlpha.id, user.id, {
        format: "csv",
      });
      assert.equal(exported.body.startsWith("\uFEFF"), true);
      const audits = await prisma.auditLog.findMany({
        where: { organizationId: orgAlpha.id, action: "webhooks.exported" },
      });
      assert.equal(audits.length, 1);

      // SQL exact domain totals under scan limits + non-synthetic media provider label
      const targetContent = await prisma.contentItem.findFirstOrThrow({
        where: { organizationId: orgAlpha.id },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: targetContent.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: `rk-cap-${randomUUID()}`,
          requestHash: "rh-cap-2",
          snapshot: {},
          options: {},
          status: "FAILED",
          totalScenes: 1,
        },
      });
      await prisma.mediaGeneration.create({
        data: {
          organizationId: orgAlpha.id,
          actorId: user.id,
          requestKey: `rk-mg-${randomUUID()}`,
          requestHash: "rh-mg-cap",
          request: { kind: "image" },
          configuration: {},
          state: "SUCCEEDED",
          quotedCostUsd: 0.1,
          quotedCredits: 1,
        },
      });

      const capped = await service.getOverview(
        orgAlpha.id,
        {},
        { eventLimit: 1, socialLimit: 1 },
      );
      assert.equal(capped.coverage.complete, false);
      assert.equal(capped.coverage.summaryExactAcrossTenant, true);
      assert.equal(capped.summary.renderingCompletionEvents, 2);
      assert.equal(capped.summary.aiMediaCallbackEvents, 1);
      const mediaEv = capped.events.find((e) => e.domain === "AI_MEDIA");
      assert.equal(mediaEv?.providerOrSource, "internal-media-worker");
      assert.notEqual(mediaEv?.providerOrSource, "openai-media-worker");

      const cappedCsv = await service.exportReport(
        orgAlpha.id,
        user.id,
        { format: "csv" },
        { eventLimit: 1, socialLimit: 1 },
      );
      assert.ok(cappedCsv.body.includes("coverage_complete=false"));
    });

    test("isolates idempotency verification across billing providers, render fallback removal, incompatible hashes, and foreign workspaces", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Webhook Collision Tester",
          email: `wh-col-${randomUUID()}@example.test`,
          passwordHash: "scrypt:col",
          verifiedAt: new Date(),
        },
      });
      const orgAlpha = await prisma.organization.create({
        data: { name: "WH Collision Alpha" },
      });
      const orgBeta = await prisma.organization.create({
        data: { name: "WH Collision Beta" },
      });
      const content = await prisma.contentItem.create({
        data: {
          organizationId: orgAlpha.id,
          title: "WH Collision Content",
          platform: "YouTube",
          format: "Video",
          status: "APPROVED",
          revision: 1,
          scenes: [],
          createdBy: user.id,
        },
      });

      const sharedKey = "evt_shared_collision_01";
      const payloadStripeShared = '{"provider":"stripe","shared":1}';
      const payloadTestShared = '{"provider":"test","shared":2}';
      const payloadForeignShared = '{"provider":"foreign","shared":3}';
      const hashStripeShared = createHash("sha256")
        .update(payloadStripeShared)
        .digest("hex");
      const hashTestShared = createHash("sha256")
        .update(payloadTestShared)
        .digest("hex");
      const hashForeignShared = createHash("sha256")
        .update(payloadForeignShared)
        .digest("hex");

      await prisma.billingEvent.createMany({
        data: [
          {
            provider: "stripe",
            externalId: sharedKey,
            type: "invoice.paid",
            organizationId: orgAlpha.id,
            providerCreatedAt: new Date("2026-12-18T01:00:00.000Z"),
            payload: {},
            payloadHash: hashStripeShared,
            status: "PROCESSED",
            applied: true,
          },
          {
            provider: "test",
            externalId: sharedKey,
            type: "invoice.paid",
            organizationId: orgAlpha.id,
            providerCreatedAt: new Date("2026-12-18T01:01:00.000Z"),
            payload: {},
            payloadHash: hashTestShared,
            status: "PROCESSED",
            applied: true,
          },
          {
            provider: "custom",
            externalId: sharedKey,
            type: "invoice.paid",
            organizationId: orgBeta.id,
            providerCreatedAt: new Date("2026-12-18T01:02:00.000Z"),
            payload: {},
            payloadHash: hashForeignShared,
            status: "PROCESSED",
            applied: true,
          },
          {
            provider: "stripe",
            externalId: "evt_foreign_only_beta",
            type: "invoice.paid",
            organizationId: orgBeta.id,
            providerCreatedAt: new Date("2026-12-18T01:03:00.000Z"),
            payload: {},
            payloadHash: hashForeignShared,
            status: "PROCESSED",
            applied: true,
          },
          {
            provider: "stripe",
            externalId: "evt_legacy_non_sha256",
            type: "invoice.paid",
            organizationId: orgAlpha.id,
            providerCreatedAt: new Date("2026-12-18T01:04:00.000Z"),
            payload: {},
            payloadHash: "md5:not-a-sha256-digest",
            status: "PROCESSED",
            applied: true,
          },
        ],
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: sharedKey,
          requestHash: hashForeignShared,
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });
      await prisma.renderJob.create({
        data: {
          organizationId: orgAlpha.id,
          contentId: content.id,
          contentRevision: 1,
          actorId: user.id,
          requestKey: "rk-render-only-no-billing",
          requestHash: hashStripeShared,
          snapshot: {},
          options: {},
          status: "SUCCEEDED",
          totalScenes: 1,
        },
      });

      const stripeHit = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: sharedKey,
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadStripeShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(stripeHit.idempotencyOutcome, "IDEMPOTENT_REPLAY");
      assert.equal(stripeHit.signatureStatus, "MISSING_SIGNATURE");
      assert.equal(stripeHit.signatureSupplied, false);
      assert.equal(stripeHit.signatureValid, false);

      const testHit = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "test",
        idempotencyKey: sharedKey,
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadTestShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(testHit.idempotencyOutcome, "IDEMPOTENT_REPLAY");

      const wrongProvider = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: sharedKey,
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadTestShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(wrongProvider.idempotencyOutcome, "PAYLOAD_CONFLICT_409");

      const noRenderFallback = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "rk-render-only-no-billing",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadStripeShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(noRenderFallback.idempotencyOutcome, "NEW_EVENT");

      const renderingDomain = await service.verifyContract(orgAlpha.id, {
        domain: "RENDERING",
        idempotencyKey: sharedKey,
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadForeignShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(renderingDomain.idempotencyOutcome, "UNVERIFIED");
      assert.equal(renderingDomain.idempotencyVerified, false);

      const foreignStripe = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "evt_foreign_only_beta",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadForeignShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(foreignStripe.idempotencyOutcome, "NEW_EVENT");

      const unsupportedProvider = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "custom",
        idempotencyKey: sharedKey,
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadForeignShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(unsupportedProvider.idempotencyOutcome, "UNVERIFIED");
      assert.equal(unsupportedProvider.idempotencyVerified, false);

      const incompatibleHash = await service.verifyContract(orgAlpha.id, {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "evt_legacy_non_sha256",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: payloadForeignShared,
        signingSecret: "signing-secret-long-enough",
      });
      assert.equal(incompatibleHash.idempotencyOutcome, "UNVERIFIED");
      assert.equal(incompatibleHash.idempotencyVerified, false);

      await assert.rejects(() =>
        service.verifyContract(orgAlpha.id, {
          idempotencyKey: sharedKey,
          timestampUnix: Math.floor(Date.now() / 1000),
          rawPayload: payloadStripeShared,
          signingSecret: "signing-secret-long-enough",
        }),
      );
      await assert.rejects(() =>
        service.verifyContract(orgAlpha.id, {
          domain: "PAYMENT",
          idempotencyKey: sharedKey,
          timestampUnix: Math.floor(Date.now() / 1000),
          rawPayload: payloadStripeShared,
          signingSecret: "signing-secret-long-enough",
        }),
      );
    });
  });
});
