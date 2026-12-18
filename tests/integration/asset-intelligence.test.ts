import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  ASSET_INTELLIGENCE_BASIS,
  ASSET_INTEL_CSV_HEADERS,
  findForbiddenAssetIntelFields,
} from "../../packages/core/asset-intelligence";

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
    await db.renderJob.deleteMany({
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

test("ASSET-INTEL-01A-D: HTTP API enforces auth, tenant isolation, role access, reuse recommendations, lineage, CWE-1236 BOM CSV export, and secret redaction", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Asset Intel HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Asset Intel HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const editor = await actor(orgAlpha.id, "EDITOR");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    editor.id,
    creator.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  const activeProduct = await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "serum_bottle_portrait.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `http-sha-1-${randomUUID()}`,
      objectKey: "secret/http-alpha-key-1",
      width: 1080,
      height: 1920,
      tags: ["skincare", "product"],
      rightsNote: "Brand studio owned photo",
      createdBy: owner.id,
    },
  });
  const evilNameAiAsset = await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "=CMD('calc')",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 8000,
      sha256: `http-sha-2-${randomUUID()}`,
      objectKey: "secret/http-alpha-key-2",
      width: 1080,
      height: 1080,
      tags: ["Café 🚀 हिंदी", "+SUM(1,2)"],
      rightsNote: "Generated synthetic studio image",
      createdBy: owner.id,
    },
  });
  const archivedAudio = await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "old_narration_vo.wav",
      kind: "AUDIO",
      mimeType: "audio/wav",
      bytes: 24000,
      sha256: `http-sha-3-${randomUUID()}`,
      objectKey: "secret/http-alpha-key-3",
      duration: 10.2,
      tags: ["voiceover"],
      rightsNote: "Legacy audio",
      createdBy: owner.id,
      archivedAt: new Date("2026-12-10T00:00:00.000Z"),
    },
  });
  const betaAsset = await db.asset.create({
    data: {
      organizationId: orgBeta.id,
      name: "beta-confidential-host.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 5000,
      sha256: `http-sha-beta-${randomUUID()}`,
      objectKey: "secret/http-beta-key",
      width: 1920,
      height: 1080,
      tags: ["beta-private"],
      rightsNote: "Beta secret",
      createdBy: betaOwner.id,
    },
  });

  await db.mediaGeneration.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-gen-hash-1",
      request: { prompt: "http-secret-prompt-leak-check" },
      configuration: { provider: "mock" },
      state: "SUCCEEDED",
      providerRequestId: "http-secret-provider-req",
      assetId: evilNameAiAsset.id,
      quotedCostUsd: 0.03,
      quotedCredits: 1,
      actualCostUsd: 0.03,
      runToken: "http-secret-run-token",
      completedAt: new Date("2026-12-15T10:00:00.000Z"),
    },
  });

  const draftContent = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Morning Serum Launch",
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      revision: 1,
      scenes: [
        {
          id: "opening",
          visualAssetId: activeProduct.id,
          audioAssetId: archivedAudio.id,
        },
      ],
      createdBy: owner.id,
    },
  });

  const renderJob = await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: draftContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "http-render-hash-1",
      snapshot: { secret: "http-snapshot" },
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      completedAt: new Date("2026-12-16T08:00:00.000Z"),
      approvedAt: new Date("2026-12-16T09:00:00.000Z"),
      approvedBy: owner.id,
    },
  });
  await db.renderInput.create({
    data: { renderId: renderJob.id, assetId: activeProduct.id },
  });

  // 1. Security gates: 401 unauthenticated/invalid cookie, 404 cross-tenant, 403 CLIENT
  for (const endpoint of [
    `/workspaces/${orgAlpha.id}/asset-intelligence/overview`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/recommendations?q=serum`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/export?format=csv`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/${activeProduct.id}/lineage`,
  ]) {
    assert.equal((await fetch(`${base}${endpoint}`)).status, 401);
    assert.equal(
      (
        await fetch(`${base}${endpoint}`, {
          headers: { cookie: "mos_session=bad-token" },
        })
      ).status,
      401,
    );
    assert.equal((await betaOwner.call(endpoint)).status, 404);
    assert.equal((await clientRole.call(endpoint)).status, 403);
  }

  // Cross-tenant assetId lookup within own org must return 404
  assert.equal(
    (
      await owner.call(
        `/workspaces/${orgAlpha.id}/asset-intelligence/${betaAsset.id}/lineage`,
      )
    ).status,
    404,
  );

  // Allowed workspace roles receive 200
  for (const allowedActor of [owner, editor, creator, analyst]) {
    const res = await allowedActor.call(
      `/workspaces/${orgAlpha.id}/asset-intelligence/overview?archived=all`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.analysisBasis, ASSET_INTELLIGENCE_BASIS);
  }

  // Strict query validation (400)
  for (const bad of [
    `/workspaces/${orgAlpha.id}/asset-intelligence/overview?extraKey=bad`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/overview?take=999`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/recommendations?category=NON_EXISTENT`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/export?provenance=UNKNOWN`,
    `/workspaces/${orgAlpha.id}/asset-intelligence/not-a-uuid/lineage`,
  ]) {
    assert.equal(
      (await owner.call(bad)).status,
      400,
      `Expected 400 for ${bad}`,
    );
  }

  // 2. Overview counts, archived-in-draft warning & provenance filter
  const overviewRes = await owner.call(
    `/workspaces/${orgAlpha.id}/asset-intelligence/overview?archived=all`,
  );
  assert.equal(overviewRes.status, 200);
  assert.equal(overviewRes.body.summary.activeCount, 2);
  assert.equal(overviewRes.body.summary.archivedCount, 1);
  assert.equal(overviewRes.body.summary.aiGeneratedCount, 1);
  assert.equal(overviewRes.body.summary.archivedInActiveDraftsCount, 1);
  assert.equal(
    overviewRes.body.warnings.archivedReferencedInDrafts[0]?.assetId,
    archivedAudio.id,
  );
  assert.deepEqual(findForbiddenAssetIntelFields(overviewRes.body), []);

  // 3. Before-you-generate reuse recommendations
  const recRes = await creator.call(
    `/workspaces/${orgAlpha.id}/asset-intelligence/recommendations?q=serum%20skincare&kind=IMAGE&aspect=9:16`,
  );
  assert.equal(recRes.status, 200);
  assert.equal(recRes.body.shouldReuseExisting, true);
  assert.equal(recRes.body.recommendations[0]?.assetId, activeProduct.id);
  assert.deepEqual(findForbiddenAssetIntelFields(recRes.body), []);

  // 4. Asset lineage & secret redaction
  const lineageRes = await analyst.call(
    `/workspaces/${orgAlpha.id}/asset-intelligence/${evilNameAiAsset.id}/lineage`,
  );
  assert.equal(lineageRes.status, 200);
  assert.equal(lineageRes.body.asset.provenance, "AI_GENERATED");
  assert.equal(lineageRes.body.generationProvenance.length, 1);
  assert.deepEqual(findForbiddenAssetIntelFields(lineageRes.body), []);

  const combinedJson = JSON.stringify({
    overview: overviewRes.body,
    rec: recRes.body,
    lineage: lineageRes.body,
  });
  for (const secret of [
    "secret/http-alpha-key",
    "secret/http-beta-key",
    "beta-confidential-host",
    "http-secret-prompt-leak-check",
    "http-secret-provider-req",
    "http-secret-run-token",
  ]) {
    assert.equal(
      combinedJson.includes(secret),
      false,
      `Must not expose ${secret}`,
    );
  }

  // 5. Export CSV with raw UTF-8 BOM byte check + CWE-1236 escaping + security headers
  const csvRes = await fetch(
    `${base}/workspaces/${orgAlpha.id}/asset-intelligence/export?format=csv&archived=all&provenance=AI_GENERATED`,
    { headers: owner.headers },
  );
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    csvRes.headers
      .get("content-disposition")
      ?.includes('attachment; filename="asset-intelligence-'),
  );
  const rawBytes = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...rawBytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvText = rawBytes.subarray(3).toString("utf8");
  assert.ok(csvText.includes(ASSET_INTEL_CSV_HEADERS.join(",")));
  assert.ok(csvText.includes("'=CMD('calc')"));
  assert.ok(csvText.includes("Café 🚀 हिंदी"));
  assert.equal(csvText.includes("serum_bottle_portrait.png"), false);

  const exportAudits = await db.auditLog.findMany({
    where: {
      organizationId: orgAlpha.id,
      action: "asset_intelligence.exported",
    },
  });
  assert.equal(exportAudits.length, 1);

  // 6. Verify coverage and lineage usageTotals metadata contracts & foreign-org scene isolation
  assert.equal(overviewRes.body.coverage.complete, true);
  assert.equal(
    overviewRes.body.coverage.evaluatedAssets,
    overviewRes.body.coverage.totalTenantAssets,
  );
  assert.equal(recRes.body.coverage.complete, true);
  assert.equal(typeof lineageRes.body.usageTotals.draftSceneCount, "number");
  assert.equal(typeof lineageRes.body.usageTotals.renderUsageCount, "number");
  assert.equal(typeof lineageRes.body.usageTotals.generationCount, "number");

  await db.contentItem.create({
    data: {
      organizationId: orgBeta.id,
      title: "beta-foreign-scene-pointer-secret",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      scenes: [
        {
          id: "foreign-s1",
          visualAssetId: lineageRes.body.asset.id,
          audioAssetId: null,
        },
      ],
      createdBy: betaOwner.id,
    },
  });
  const scopedLineageAfterForeignDraft = await owner.call(
    `/workspaces/${orgAlpha.id}/asset-intelligence/${lineageRes.body.asset.id}/lineage`,
  );
  assert.equal(scopedLineageAfterForeignDraft.status, 200);
  assert.equal(
    JSON.stringify(scopedLineageAfterForeignDraft.body).includes(
      "beta-foreign-scene-pointer-secret",
    ),
    false,
  );
});
