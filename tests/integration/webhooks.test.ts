import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  WEBHOOKS_CSV_HEADERS,
  findForbiddenWebhookFields,
} from "../../packages/core/webhooks";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.billingEvent.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("WEBHOOKS-01A-C: HTTP API enforces OWNER/ADMIN & tenant boundaries, SSRF/HMAC verification, redaction, and CWE-1236 BOM CSV export", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Webhooks HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Webhooks HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const admin = await actor(orgAlpha.id, "ADMIN");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    editor.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  const rawPayload = '{"type":"invoice.paid","plan":"starter"}';
  const payloadHash = createHash("sha256").update(rawPayload).digest("hex");

  await db.billingEvent.create({
    data: {
      provider: "stripe",
      externalId: `evt_http_${randomUUID()}`,
      type: "=CMD('calc') invoice.paid Café 🚀 हिंदी",
      organizationId: orgAlpha.id,
      providerCreatedAt: new Date("2026-12-18T00:00:00.000Z"),
      payload: { secretCustomerPii: "http-wh-secret-email" },
      payloadHash,
      status: "PROCESSED",
      applied: true,
    },
  });

  // 1. Auth/tenant/role isolation
  for (const req of [
    {
      path: `/workspaces/${orgAlpha.id}/webhooks/overview`,
      method: "GET" as const,
    },
    {
      path: `/workspaces/${orgAlpha.id}/webhooks/export?format=csv`,
      method: "GET" as const,
    },
    {
      path: `/workspaces/${orgAlpha.id}/webhooks/verify`,
      method: "POST" as const,
      body: {
        domain: "PAYMENT",
        provider: "stripe",
        idempotencyKey: "k1",
        timestampUnix: Math.floor(Date.now() / 1000),
        rawPayload: '{"ok":true}',
        signingSecret: "secret-1234567890",
      },
    },
  ]) {
    assert.equal(
      (
        await fetch(`${base}${req.path}`, {
          method: req.method,
          headers: {
            "X-Requested-With": "MarketingOS",
            ...(req.body ? { "Content-Type": "application/json" } : {}),
          },
          ...(req.body ? { body: JSON.stringify(req.body) } : {}),
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${base}${req.path}`, {
          method: req.method,
          headers: {
            cookie: "mos_session=invalid",
            "X-Requested-With": "MarketingOS",
            ...(req.body ? { "Content-Type": "application/json" } : {}),
          },
          ...(req.body ? { body: JSON.stringify(req.body) } : {}),
        })
      ).status,
      401,
    );
    assert.equal(
      (await betaOwner.call(req.path, req.method, req.body)).status,
      404,
    );
    for (const denied of [editor, analyst, clientRole]) {
      assert.equal(
        (await denied.call(req.path, req.method, req.body)).status,
        403,
      );
    }
  }

  for (const allowed of [owner, admin]) {
    const res = await allowed.call(
      `/workspaces/${orgAlpha.id}/webhooks/overview`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.domainMatrix.length, 5);
    assert.deepEqual(findForbiddenWebhookFields(res.body), []);
    assert.equal(
      JSON.stringify(res.body).includes("http-wh-secret-email"),
      false,
    );
  }

  // Strict query validation (400)
  for (const bad of [
    `/workspaces/${orgAlpha.id}/webhooks/overview?domain=BAD`,
    `/workspaces/${orgAlpha.id}/webhooks/overview?extra=1`,
    `/workspaces/${orgAlpha.id}/webhooks/export?format=xml`,
  ]) {
    assert.equal((await owner.call(bad)).status, 400);
  }

  // 2. Verify HMAC + SSRF rejection + secret non-echo
  const secret = "http-verify-signing-secret-1234";
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret)
    .update(`${ts}.${rawPayload}`)
    .digest("hex");
  const verifyRes = await owner.call(
    `/workspaces/${orgAlpha.id}/webhooks/verify`,
    "POST",
    {
      domain: "PAYMENT",
      provider: "stripe",
      destinationUrl: "http://169.254.169.254/latest/meta-data",
      idempotencyKey: "k-verify",
      timestampUnix: ts,
      rawPayload,
      signingSecret: secret,
      signatureHex: sig,
    },
  );
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.body.signatureValid, true);
  assert.equal(verifyRes.body.destinationCheck.valid, false);
  assert.equal(JSON.stringify(verifyRes.body).includes(secret), false);

  // Explicit domain + provider required (400 when omitted or ALL)
  for (const invalidVerify of [
    {
      idempotencyKey: "k-verify",
      timestampUnix: ts,
      rawPayload,
      signingSecret: secret,
    },
    {
      domain: "ALL",
      idempotencyKey: "k-verify",
      timestampUnix: ts,
      rawPayload,
      signingSecret: secret,
    },
    {
      domain: "PAYMENT",
      idempotencyKey: "k-verify",
      timestampUnix: ts,
      rawPayload,
      signingSecret: secret,
    },
  ]) {
    assert.equal(
      (
        await owner.call(
          `/workspaces/${orgAlpha.id}/webhooks/verify`,
          "POST",
          invalidVerify,
        )
      ).status,
      400,
    );
  }

  // Same key seeded in stripe, test, RenderJob, and foreign orgBeta
  const collisionKey = `evt_http_shared_${randomUUID()}`;
  const stripePayload = '{"provider":"stripe","n":1}';
  const testPayload = '{"provider":"test","n":2}';
  const betaPayload = '{"provider":"beta","n":3}';
  const stripeHash = createHash("sha256").update(stripePayload).digest("hex");
  const testHash = createHash("sha256").update(testPayload).digest("hex");
  const betaHash = createHash("sha256").update(betaPayload).digest("hex");

  await db.billingEvent.createMany({
    data: [
      {
        provider: "stripe",
        externalId: collisionKey,
        type: "invoice.paid",
        organizationId: orgAlpha.id,
        providerCreatedAt: new Date("2026-12-18T02:00:00.000Z"),
        payload: {},
        payloadHash: stripeHash,
        status: "PROCESSED",
        applied: true,
      },
      {
        provider: "test",
        externalId: collisionKey,
        type: "invoice.paid",
        organizationId: orgAlpha.id,
        providerCreatedAt: new Date("2026-12-18T02:01:00.000Z"),
        payload: {},
        payloadHash: testHash,
        status: "PROCESSED",
        applied: true,
      },
      {
        provider: "stripe",
        externalId: "evt_http_beta_only",
        type: "invoice.paid",
        organizationId: orgBeta.id,
        providerCreatedAt: new Date("2026-12-18T02:02:00.000Z"),
        payload: {},
        payloadHash: betaHash,
        status: "PROCESSED",
        applied: true,
      },
    ],
  });
  const contentAlpha = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "HTTP Collision Render Content",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [],
      createdBy: owner.id,
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: contentAlpha.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: collisionKey,
      requestHash: betaHash,
      snapshot: {},
      options: {},
      status: "SUCCEEDED",
      totalScenes: 1,
    },
  });

  const httpStripeReplay = await owner.call(
    `/workspaces/${orgAlpha.id}/webhooks/verify`,
    "POST",
    {
      domain: "PAYMENT",
      provider: "stripe",
      idempotencyKey: collisionKey,
      timestampUnix: ts,
      rawPayload: stripePayload,
      signingSecret: secret,
    },
  );
  assert.equal(httpStripeReplay.status, 200);
  assert.equal(httpStripeReplay.body.idempotencyOutcome, "IDEMPOTENT_REPLAY");
  assert.equal(httpStripeReplay.body.signatureSupplied, false);
  assert.equal(httpStripeReplay.body.signatureValid, false);

  const httpTestReplay = await owner.call(
    `/workspaces/${orgAlpha.id}/webhooks/verify`,
    "POST",
    {
      domain: "PAYMENT",
      provider: "test",
      idempotencyKey: collisionKey,
      timestampUnix: ts,
      rawPayload: testPayload,
      signingSecret: secret,
    },
  );
  assert.equal(httpTestReplay.status, 200);
  assert.equal(httpTestReplay.body.idempotencyOutcome, "IDEMPOTENT_REPLAY");

  const httpRenderUnverified = await owner.call(
    `/workspaces/${orgAlpha.id}/webhooks/verify`,
    "POST",
    {
      domain: "RENDERING",
      idempotencyKey: collisionKey,
      timestampUnix: ts,
      rawPayload: betaPayload,
      signingSecret: secret,
    },
  );
  assert.equal(httpRenderUnverified.status, 200);
  assert.equal(httpRenderUnverified.body.idempotencyOutcome, "UNVERIFIED");

  const httpBetaIsolated = await owner.call(
    `/workspaces/${orgAlpha.id}/webhooks/verify`,
    "POST",
    {
      domain: "PAYMENT",
      provider: "stripe",
      idempotencyKey: "evt_http_beta_only",
      timestampUnix: ts,
      rawPayload: betaPayload,
      signingSecret: secret,
    },
  );
  assert.equal(httpBetaIsolated.status, 200);
  assert.equal(httpBetaIsolated.body.idempotencyOutcome, "NEW_EVENT");

  // 3. CWE-1236 BOM CSV export + security headers + AuditLog
  const csvRes = await fetch(
    `${base}/workspaces/${orgAlpha.id}/webhooks/export?format=csv`,
    { headers: owner.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  const rawBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvText = rawBytes.subarray(3).toString("utf8");
  assert.ok(csvText.includes(WEBHOOKS_CSV_HEADERS.join(",")));
  assert.ok(csvText.includes("'=CMD('calc') invoice.paid Café 🚀 हिंदी"));

  const audits = await db.auditLog.findMany({
    where: { organizationId: orgAlpha.id, action: "webhooks.exported" },
  });
  assert.equal(audits.length, 1);
});
