import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  AI_COST_CSV_HEADERS,
  findForbiddenAiCostFields,
} from "../../packages/core/ai-cost-baseline";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: createdOrgIds } } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.aIUsage.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.aIJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: createdOrgIds } },
    });
    await db.asset.deleteMany({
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

test("AI-COST-01A-C: HTTP API enforces role/tenant boundaries, preserves failed/unpriced telemetry, exports CWE-1236 BOM CSV, and redacts secrets", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "AI Cost HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "AI Cost HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const admin = await actor(orgAlpha.id, "ADMIN");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    analyst.id,
    editor.id,
    creator.id,
    clientRole.id,
    betaOwner.id,
  );

  // Seed failed/unknown text attempt + billed media generation + render + unrendered targeted generation
  const failedJob = await db.aIJob.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: "http-cost-secret-prompt" },
      output: { leaked: "http-cost-secret-out" },
      runToken: "http-cost-secret-run-token",
      status: "FAILED",
      createdAt: new Date("2026-12-12T10:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: orgAlpha.id,
      jobId: failedJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 800,
      outputTokens: 200,
      estimatedCostUsd: 0.025,
      latencyMs: 910,
      success: false,
      unknownOutcome: true,
      providerRequestId: "http-cost-provider-req-secret",
      routingMetadata: { secret: "http-cost-routing-secret" },
      createdAt: new Date("2026-12-12T10:02:00.000Z"),
    },
  });

  const asset = await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "cost-visual.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 8000,
      sha256: `http-cost-sha-${randomUUID()}`,
      objectKey: "secret/http/cost-object",
      width: 1080,
      height: 1920,
      createdBy: owner.id,
    },
  });
  const formulaContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "=CMD('calc') Cost Café 🚀 हिंदी",
      platform: "Instagram",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [],
      createdBy: owner.id,
    },
  });
  const failedDraftContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Pre-render Failed Media Draft",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      revision: 1,
      scenes: [],
      createdBy: owner.id,
    },
  });

  await db.mediaGeneration.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-mg-1",
      request: {
        kind: "image",
        prompt: "http-mg-secret-prompt",
        target: {
          contentId: formulaContent.id,
          revision: 1,
          sceneId: "s1",
          component: "visual",
        },
      },
      configuration: { provider: "openai" },
      state: "SUCCEEDED",
      providerRequestId: "http-mg-secret-req",
      assetId: asset.id,
      quotedCostUsd: 0.4,
      quotedCredits: 3,
      actualCostUsd: 0.4,
      runToken: "http-mg-run-token",
      createdAt: new Date("2026-12-12T11:00:00.000Z"),
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-mg-2",
      request: {
        kind: "voice",
        prompt: "http-mg-secret-prompt-2",
        target: {
          contentId: failedDraftContent.id,
          revision: 1,
          sceneId: "s1",
          component: "narration",
        },
      },
      configuration: { provider: "openai" },
      state: "FAILED",
      providerRequestId: "http-mg-secret-req-2",
      quotedCostUsd: 0.1,
      quotedCredits: 1,
      actualCostUsd: 0.1,
      runToken: "http-mg-run-token-2",
      createdAt: new Date("2026-12-12T12:00:00.000Z"),
    },
  });

  const render = await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: formulaContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-render-cost-1",
      snapshot: { secret: "http-snap" },
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      duration: 45,
      completedAt: new Date("2026-12-12T13:00:00.000Z"),
      createdAt: new Date("2026-12-12T12:30:00.000Z"),
    },
  });
  await db.renderInput.create({
    data: { renderId: render.id, assetId: asset.id },
  });

  // 1. Auth/Tenant/Role checks
  for (const endpoint of [
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview`,
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/export?format=csv`,
  ]) {
    assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
    assert.equal(
      (
        await fetch(`${base}${endpoint}`, {
          headers: { cookie: "mos_session=bad" },
        })
      ).status,
      401,
    );
    assert.equal((await betaOwner.call(endpoint)).status, 404);
    for (const denied of [editor, creator, clientRole]) {
      assert.equal((await denied.call(endpoint)).status, 403);
    }
  }

  // Allowed roles: OWNER, ADMIN, ANALYST
  for (const allowed of [owner, admin, analyst]) {
    const res = await allowed.call(
      `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview`,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(findForbiddenAiCostFields(res.body), []);
  }

  // Invalid query validation
  for (const bad of [
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview?extra=1`,
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview?take=999`,
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview?startDate=2026-12-15T00:00:00Z&endDate=2026-12-01T00:00:00Z`,
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/export?format=pdf`,
  ]) {
    assert.equal((await owner.call(bad)).status, 400, `Expected 400 on ${bad}`);
  }

  // 2. Verify cost calculations + secret redaction + pre-render failed draft item presence
  const overviewRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview`,
  );
  assert.equal(overviewRes.status, 200);
  assert.equal(overviewRes.body.summary.textAi.estimatedCostUsd, 0.025);
  assert.equal(
    overviewRes.body.summary.textAi.failedAndUnknownEstimatedCostUsd,
    0.025,
  );
  assert.equal(overviewRes.body.summary.mediaGeneration.actualCostUsd, 0.5);
  assert.equal(
    overviewRes.body.summary.mediaGeneration.failedAndUnknownJobs,
    1,
  );
  assert.equal(
    overviewRes.body.summary.mediaGeneration.failedAndUnknownActualUsd,
    0.1,
  );
  assert.equal(overviewRes.body.items.length, 2);

  const rawJson = JSON.stringify(overviewRes.body);
  for (const secret of [
    "http-cost-secret-prompt",
    "http-cost-secret-out",
    "http-cost-secret-run-token",
    "http-cost-provider-req-secret",
    "http-cost-routing-secret",
    "http-mg-secret-prompt",
    "http-mg-secret-req",
    "http-mg-run-token",
    "secret/http/cost-object",
  ]) {
    assert.equal(rawJson.includes(secret), false, `Must not leak ${secret}`);
  }

  // 3. UTF-8 BOM CSV export + security headers + AuditLog
  const csvRes = await fetch(
    `${base}/workspaces/${orgAlpha.id}/ai-cost-baseline/export?format=csv`,
    { headers: owner.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  const rawBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvText = rawBytes.subarray(3).toString("utf8");
  assert.ok(csvText.includes(AI_COST_CSV_HEADERS.join(",")));
  assert.ok(csvText.includes("'=CMD('calc') Cost Café 🚀 हिंदी"));

  const audits = await db.auditLog.findMany({
    where: { organizationId: orgAlpha.id, action: "ai_cost_baseline.exported" },
  });
  assert.equal(audits.length, 1);

  // 4. Verify coverage metadata, non-synthetic media attribution, and unattributed-render guard
  assert.equal(overviewRes.body.coverage.complete, true);
  assert.equal(overviewRes.body.coverage.summaryExactAcrossWindow, true);

  // Add a succeeded render reusing uploaded asset (no MediaGeneration linked)
  const reusedContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Reused Uploaded Asset Video",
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
      contentId: reusedContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-render-reused-only",
      snapshot: {},
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      duration: 30,
      completedAt: new Date("2026-12-12T14:00:00.000Z"),
      createdAt: new Date("2026-12-12T13:30:00.000Z"),
    },
  });

  const mixedOverview = await analyst.call(
    `/workspaces/${orgAlpha.id}/ai-cost-baseline/overview`,
  );
  assert.equal(mixedOverview.status, 200);
  assert.equal(
    mixedOverview.body.summary.videoUnitEconomics.unattributedSucceededRenders,
    1,
  );
  assert.equal(
    mixedOverview.body.summary.videoUnitEconomics.optimizationStatus,
    "INSUFFICIENT_OR_PARTIAL_TELEMETRY",
  );
  assert.equal(
    mixedOverview.body.summary.videoUnitEconomics
      .measuredMediaActualPerVideoUsd,
    null,
  );
});
