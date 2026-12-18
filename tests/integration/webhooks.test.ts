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
