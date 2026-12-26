import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  ASSET_INTELLIGENCE_BASIS,
  findForbiddenAssetIntelFields,
} from "../../packages/core/asset-intelligence";
import { ASSET_REUSE_SNAPSHOT_MODE } from "../../packages/core/asset-reuse";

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
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await db.$disconnect();
});

test("ASSET-REUSE-HISTORY HTTP: bounded keyset continuation past 2,000 rows, zero writes, cursor scope enforcement, and secret redaction", async () => {
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Asset Reuse HTTP Alpha" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Asset Reuse HTTP Beta" },
  });
  createdOrgIds.push(orgAlpha.id, orgBeta.id);

  const owner = await actor(orgAlpha.id, "OWNER");
  const creator = await actor(orgAlpha.id, "CREATOR");
  const analyst = await actor(orgAlpha.id, "ANALYST");
  const clientRole = await actor(orgAlpha.id, "CLIENT");
  const betaOwner = await actor(orgBeta.id, "OWNER");
  createdUserIds.push(
    owner.id,
    creator.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  // Ideal active match older than 2,010 newer filler rows + archived lookalike + foreign lookalike.
  const idealOldAsset = await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "legacy_solstice_bottle_hero.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `reuse-http-ideal-${randomUUID()}`,
      objectKey: `secret/reuse-http-ideal-${randomUUID()}`,
      width: 1080,
      height: 1920,
      tags: ["solstice", "bottle", "hero"],
      rightsNote: "SENSITIVE_RIGHTS_CONTRACT_7731",
      createdBy: owner.id,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  });
  await db.asset.create({
    data: {
      organizationId: orgAlpha.id,
      name: "legacy_solstice_bottle_archived.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 10000,
      sha256: `reuse-http-arch-${randomUUID()}`,
      objectKey: `secret/reuse-http-arch-${randomUUID()}`,
      width: 1080,
      height: 1920,
      tags: ["solstice", "bottle", "hero"],
      rightsNote: "ARCHIVED_RIGHTS_NOTE_9921",
      createdBy: owner.id,
      createdAt: new Date("2026-01-01T00:05:00.000Z"),
      archivedAt: new Date("2026-01-02T00:00:00.000Z"),
    },
  });
  const betaLookalike = await db.asset.create({
    data: {
      organizationId: orgBeta.id,
      name: "legacy_solstice_bottle_hero.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `reuse-http-beta-${randomUUID()}`,
      objectKey: `secret/reuse-http-beta-${randomUUID()}`,
      width: 1080,
      height: 1920,
      tags: ["solstice", "bottle", "hero"],
      rightsNote: "BETA_SECRET_RIGHTS_5510",
      createdBy: betaOwner.id,
      createdAt: new Date("2026-06-05T00:00:00.000Z"),
    },
  });

  const contentAlpha = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      title: "Solstice Campaign",
      platform: "Instagram",
      format: "Reel",
      status: "DRAFT",
      revision: 1,
      scenes: [{ id: "s1", visualAssetId: idealOldAsset.id }],
      createdBy: owner.id,
    },
  });
  const renderAlpha = await db.renderJob.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: contentAlpha.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "reuse-http-render-hash",
      snapshot: { private: "do-not-expose" },
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      completedAt: new Date("2026-02-01T00:00:00.000Z"),
    },
  });
  await db.renderInput.create({
    data: { renderId: renderAlpha.id, assetId: idealOldAsset.id },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgAlpha.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: "reuse-http-mg-hash",
      request: { prompt: "REUSE_HTTP_SECRET_PROMPT" },
      configuration: { provider: "mock" },
      state: "SUCCEEDED",
      providerRequestId: "REUSE_HTTP_PROVIDER_ID",
      assetId: idealOldAsset.id,
      quotedCostUsd: 0.04,
      quotedCredits: 1,
      runToken: "REUSE_HTTP_RUN_TOKEN",
      completedAt: new Date("2026-01-01T00:01:00.000Z"),
    },
  });

  const baseMs = new Date("2026-06-01T00:00:00.000Z").getTime();
  await db.asset.createMany({
    data: Array.from({ length: 2018 }, (_, i) => ({
      organizationId: orgAlpha.id,
      name: `filler_clip_${i}.png`,
      kind: "IMAGE" as const,
      mimeType: "image/png",
      bytes: 1000,
      sha256: `reuse-http-fill-${i}-${randomUUID()}`,
      objectKey: `secret/reuse-http-fill-${i}-${randomUUID()}`,
      tags: ["generic"],
      createdBy: owner.id,
      createdAt: new Date(baseMs + i * 1000),
    })),
  });

  const auditCountBefore = await db.auditLog.count({
    where: { organizationId: orgAlpha.id },
  });

  // 1. Default 2,000-row page 1 misses rank 2,020 and returns a signed continuation cursor.
  const t0 = performance.now();
  const page1 = await creator.call(
    `/workspaces/${orgAlpha.id}/asset-intelligence/recommendations?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10`,
  );
  const page1Ms = Number((performance.now() - t0).toFixed(1));
  assert.equal(page1.status, 200);
  assert.equal(page1.body.analysisBasis, ASSET_INTELLIGENCE_BASIS);
  assert.equal(page1.body.recommendations.length, 0);
  assert.equal(page1.body.shouldReuseExisting, false);
  assert.equal(page1.body.coverage.complete, false);
  assert.equal(page1.body.coverage.exhausted, false);
  assert.equal(page1.body.coverage.evaluatedAssets, 2000);
  assert.equal(page1.body.coverage.pageEvaluatedAssets, 2000);
  assert.equal(page1.body.coverage.totalTenantAssets, 2020);
  assert.equal(page1.body.coverage.activeInspectedAssets, 2000);
  assert.equal(page1.body.coverage.archivedSkippedAssets, 0);
  assert.equal(page1.body.coverage.snapshotMode, ASSET_REUSE_SNAPSHOT_MODE);
  assert.equal(typeof page1.body.nextCursor, "string");
  assert.ok(page1.body.guidance.includes("2000 of 2020"));
  assert.ok(
    page1.body.coverage.disclosure?.includes("cannot detect every edit"),
  );
  assert.deepEqual(findForbiddenAssetIntelFields(page1.body), []);

  // 2. Security & cursor validation checks
  const encodedCursor = encodeURIComponent(page1.body.nextCursor);
  const basePath = `/workspaces/${orgAlpha.id}/asset-intelligence/recommendations`;
  assert.equal(
    (
      await fetch(
        `${base}${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await clientRole.call(
        `${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await betaOwner.call(
        `${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
      )
    ).status,
    404,
  );
  // Cross-workspace cursor replay inside authorized orgBeta must return 400
  assert.equal(
    (
      await betaOwner.call(
        `/workspaces/${orgBeta.id}/asset-intelligence/recommendations?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
      )
    ).status,
    400,
  );
  // Altered filter, altered pageSize, limit bump > 2000, malformed cursor -> 400
  for (const bad of [
    `${basePath}?q=different&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
    `${basePath}?q=solstice%20bottle%20hero&kind=VIDEO&aspect=9:16&take=10&cursor=${encodedCursor}`,
    `${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=5&cursor=${encodedCursor}`,
    `${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&pageSize=100&cursor=${encodedCursor}`,
    `${basePath}?q=solstice&pageSize=2001`,
    `${basePath}?q=solstice&cursor=not-a-valid-cursor`,
    `${basePath}?q=solstice&cursor=${encodeURIComponent(page1.body.nextCursor + "x")}`,
  ]) {
    assert.equal(
      (await owner.call(bad)).status,
      400,
      `Expected 400 for ${bad}`,
    );
  }

  // 3. Page 2 finds the ideal match at rank 2,020, skips archived lookalike, isolates orgBeta, and exhausts cleanly
  const t1 = performance.now();
  const page2 = await analyst.call(
    `${basePath}?q=solstice%20bottle%20hero&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
  );
  const page2Ms = Number((performance.now() - t1).toFixed(1));
  assert.equal(page2.status, 200);
  assert.equal(page2.body.coverage.complete, true);
  assert.equal(page2.body.coverage.exhausted, true);
  assert.equal(page2.body.coverage.evaluatedAssets, 2020);
  assert.equal(page2.body.coverage.pageEvaluatedAssets, 20);
  assert.equal(page2.body.coverage.activeInspectedAssets, 2019);
  assert.equal(page2.body.coverage.archivedSkippedAssets, 1);
  assert.equal(page2.body.nextCursor, null);
  assert.equal(page2.body.shouldReuseExisting, true);
  assert.equal(page2.body.recommendations.length, 1);
  assert.equal(page2.body.recommendations[0]?.assetId, idealOldAsset.id);
  assert.equal(page2.body.recommendations[0]?.provenance, "AI_GENERATED");
  assert.equal(page2.body.recommendations[0]?.renderUsageCount, 1);
  assert.equal(page2.body.recommendations[0]?.rightsNotePresent, true);
  assert.deepEqual(findForbiddenAssetIntelFields(page2.body), []);

  // Case/whitespace normalization check for query binding
  const page2Norm = await owner.call(
    `${basePath}?q=${encodeURIComponent("  SOLSTICE   bottle   HERO ")}&kind=IMAGE&aspect=9:16&take=10&cursor=${encodedCursor}`,
  );
  assert.equal(page2Norm.status, 200);
  assert.equal(page2Norm.body.recommendations[0]?.assetId, idealOldAsset.id);

  // Zero secret or cross-tenant leakage
  const rawJson = JSON.stringify({ p1: page1.body, p2: page2.body });
  for (const secret of [
    "SENSITIVE_RIGHTS_CONTRACT_7731",
    "ARCHIVED_RIGHTS_NOTE_9921",
    "BETA_SECRET_RIGHTS_5510",
    "REUSE_HTTP_SECRET_PROMPT",
    "REUSE_HTTP_PROVIDER_ID",
    "REUSE_HTTP_RUN_TOKEN",
    "secret/reuse-http-",
    betaLookalike.id,
  ]) {
    assert.equal(rawJson.includes(secret), false, `Must not expose ${secret}`);
  }

  // Zero writes (no audit log or asset mutations)
  assert.equal(
    await db.auditLog.count({ where: { organizationId: orgAlpha.id } }),
    auditCountBefore,
  );
  assert.equal(
    await db.asset.count({ where: { organizationId: orgAlpha.id } }),
    2020,
  );

  // 4. Small pageSize=5 continues through zero-match pages cleanly
  const small1 = await creator.call(
    `${basePath}?q=solstice%20bottle%20hero&pageSize=5`,
  );
  assert.equal(small1.status, 200);
  assert.equal(small1.body.recommendations.length, 0);
  assert.equal(typeof small1.body.nextCursor, "string");
  assert.equal(small1.body.coverage.pageEvaluatedAssets, 5);
  assert.equal(small1.body.coverage.evaluatedAssets, 5);

  // 5. Same-millisecond tied timestamps across pageSize=1 boundary: zero skips, zero duplicates
  const tieOrg = await db.organization.create({
    data: { name: "Asset Reuse HTTP Tie Org" },
  });
  createdOrgIds.push(tieOrg.id);
  const tieOwner = await actor(tieOrg.id, "OWNER");
  createdUserIds.push(tieOwner.id);
  const tieTs = new Date("2026-08-01T10:20:30.456Z");
  const tieIds = [
    "10000000-0000-4000-8000-000000000001",
    "10000000-0000-4000-8000-000000000002",
    "10000000-0000-4000-8000-000000000003",
  ];
  await db.asset.createMany({
    data: tieIds.map((id) => ({
      id,
      organizationId: tieOrg.id,
      name: "tied_http_match.png",
      kind: "IMAGE" as const,
      mimeType: "image/png",
      bytes: 1000,
      sha256: `http-tie-${id}`,
      objectKey: `secret/http-tie-${id}`,
      width: 1080,
      height: 1920,
      tags: ["tied"],
      createdBy: tieOwner.id,
      createdAt: tieTs,
    })),
  });
  const seenTieIds: string[] = [];
  let tieCursor: string | null = null;
  for (let p = 0; p < 3; p += 1) {
    const res = await tieOwner.call(
      `/workspaces/${tieOrg.id}/asset-intelligence/recommendations?q=tied&pageSize=1${tieCursor ? `&cursor=${encodeURIComponent(tieCursor)}` : ""}`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.recommendations.length, 1);
    seenTieIds.push(res.body.recommendations[0]!.assetId);
    tieCursor = res.body.nextCursor;
    if (p < 2) assert.equal(typeof tieCursor, "string");
    else assert.equal(tieCursor, null);
  }
  assert.deepEqual(seenTieIds, tieIds);

  console.info(
    `[asset-reuse-http-benchmark] totalAssets=2020 page1Ms=${page1Ms} page2Ms=${page2Ms}`,
  );
});
