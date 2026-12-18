import "../support/isolated";
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  findForbiddenAssetLineageFields,
  parseAssetSearchLineage,
} from "../../packages/core/asset-search-lineage";

beforeEach(resetFixtureRateBudget);

const orgs: string[] = [];
const users: string[] = [];

after(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedWorkspace(name: string) {
  const org = await db.organization.create({ data: { name } });
  const owner = await actor(org.id, "OWNER");
  orgs.push(org.id);
  users.push(owner.id);
  return { org, owner, path: `/workspaces/${org.id}` };
}

test("search supports validated UTC date ranges, domain statuses, asset media types, and deterministic sorting", async () => {
  const a = await seedWorkspace("Search Enhancements A");
  const b = await seedWorkspace("Search Enhancements B");

  // Seed boundary content records
  const cBefore = await db.contentItem.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaDraft Early",
      body: "Nebula content body",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      updatedAt: new Date("2026-12-09T23:59:59.999Z"),
    },
  });
  const cStart = await db.contentItem.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaApproved Start",
      body: "Nebula content body",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      updatedAt: new Date("2026-12-10T00:00:00.000Z"),
    },
  });
  const cEnd = await db.contentItem.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaReview End",
      body: "Nebula content body",
      platform: "LinkedIn",
      format: "Text",
      status: "REVIEW",
      updatedAt: new Date("2026-12-10T23:59:59.999Z"),
    },
  });
  const cArchived = await db.contentItem.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaArchived Next",
      body: "Nebula content body",
      platform: "LinkedIn",
      format: "Text",
      status: "ARCHIVED",
      updatedAt: new Date("2026-12-11T00:00:00.000Z"),
    },
  });
  // Foreign tenant record that must never leak
  await db.contentItem.create({
    data: {
      organizationId: b.org.id,
      createdBy: b.owner.id,
      title: "NebulaForeign Item",
      body: "Nebula content body",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      updatedAt: new Date("2026-12-10T12:00:00.000Z"),
    },
  });

  // Invalid filter combinations fail with 400
  for (const qs of [
    "q=Nebula&from=2026-02-30",
    "q=Nebula&from=2026-12-12&to=2026-12-10",
    "q=Nebula&kind=all&status=DRAFT",
    "q=Nebula&kind=campaign&status=APPROVED",
    "q=Nebula&kind=content&status=INVALIDATED",
    "q=Nebula&kind=content&assetKind=IMAGE",
    "q=Nebula&sort=invalid",
  ]) {
    assert.equal(
      (await a.owner.call(`${a.path}/search?${qs}`)).status,
      400,
      `Expected 400 for ${qs}`,
    );
  }

  // Exact UTC day window [2026-12-10T00:00:00.000Z, 2026-12-11T00:00:00.000Z)
  const dayNewest = await a.owner.call(
    `${a.path}/search?q=Nebula&kind=content&from=2026-12-10&to=2026-12-10&sort=newest`,
  );
  assert.equal(dayNewest.status, 200);
  assert.deepEqual(
    dayNewest.body.items.map((r: { id: string }) => r.id),
    [cEnd.id, cStart.id],
  );

  const dayOldest = await a.owner.call(
    `${a.path}/search?q=Nebula&kind=content&from=2026-12-10&to=2026-12-10&sort=oldest`,
  );
  assert.equal(dayOldest.status, 200);
  assert.deepEqual(
    dayOldest.body.items.map((r: { id: string }) => r.id),
    [cStart.id, cEnd.id],
  );

  // Status filter + archived handling
  const onlyDraft = await a.owner.call(
    `${a.path}/search?q=Nebula&kind=content&status=DRAFT`,
  );
  assert.deepEqual(
    onlyDraft.body.items.map((r: { id: string }) => r.id),
    [cBefore.id],
  );
  const archExcluded = await a.owner.call(
    `${a.path}/search?q=Nebula&kind=content&status=ARCHIVED&includeArchived=false`,
  );
  assert.equal(archExcluded.body.items.length, 0);
  const archIncluded = await a.owner.call(
    `${a.path}/search?q=Nebula&kind=content&status=ARCHIVED&includeArchived=true`,
  );
  assert.deepEqual(
    archIncluded.body.items.map((r: { id: string }) => r.id),
    [cArchived.id],
  );

  // Asset media-type filter (no objectKey/sha256 leaked)
  const imgAsset = await db.asset.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      name: "NebulaClip Still.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 120,
      sha256: "img-sha-secret-1",
      objectKey: `${a.org.id}/secret-img-key.png`,
      tags: ["nebulaclip"],
    },
  });
  const vidAsset = await db.asset.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      name: "NebulaClip Reel.mp4",
      kind: "VIDEO",
      mimeType: "video/mp4",
      bytes: 240,
      sha256: "vid-sha-secret-2",
      objectKey: `${a.org.id}/secret-vid-key.mp4`,
      tags: ["nebulaclip"],
    },
  });
  await db.asset.create({
    data: {
      organizationId: b.org.id,
      createdBy: b.owner.id,
      name: "NebulaClip Foreign.mp4",
      kind: "VIDEO",
      mimeType: "video/mp4",
      bytes: 240,
      sha256: "vid-foreign-sha",
      objectKey: `${b.org.id}/secret-foreign-key.mp4`,
      tags: ["nebulaclip"],
    },
  });

  const videoRes = await a.owner.call(
    `${a.path}/search?q=NebulaClip&kind=asset&assetKind=VIDEO`,
  );
  assert.equal(videoRes.status, 200);
  assert.deepEqual(
    videoRes.body.items.map((r: { id: string }) => r.id),
    [vidAsset.id],
  );
  assert.equal(JSON.stringify(videoRes.body).includes("secret-"), false);

  const imageRes = await a.owner.call(
    `${a.path}/search?q=NebulaClip&kind=asset&assetKind=IMAGE`,
  );
  assert.deepEqual(
    imageRes.body.items.map((r: { id: string }) => r.id),
    [imgAsset.id],
  );

  // Publication status filter
  const pubPrep = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: cStart.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "ph-1",
      snapshot: { title: "NebulaPub Active" },
    },
  });
  const pubInv = await db.publicationIntent.create({
    data: {
      organizationId: a.org.id,
      contentId: cStart.id,
      contentRevision: 1,
      createdBy: a.owner.id,
      platform: "YouTube",
      status: "INVALIDATED",
      requestKey: randomUUID(),
      requestHash: "ph-2",
      snapshot: { title: "NebulaPub Stale" },
    },
  });
  const invRes = await a.owner.call(
    `${a.path}/search?q=NebulaPub&kind=publication&status=INVALIDATED`,
  );
  assert.deepEqual(
    invRes.body.items.map((r: { id: string }) => r.id),
    [pubInv.id],
  );
  assert.ok(pubPrep.id !== pubInv.id);

  // Research reviewStatus filter
  const reviewedAt = new Date("2026-12-10T12:00:00.000Z");
  const resAccepted = await db.researchRecord.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaResearch Accepted",
      summary: "Accepted finding",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      provenance: "MANUAL",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt,
      reviewedBy: a.owner.id,
      reviewNote: "Verified synthetic finding",
      market: "US",
      language: "en",
    },
  });
  await db.researchRecord.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "NebulaResearch Rejected",
      summary: "Rejected finding",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      provenance: "MANUAL",
      authorizedSource: true,
      reviewStatus: "REJECTED",
      reviewedAt,
      reviewedBy: a.owner.id,
      reviewNote: "Rejected synthetic finding",
      market: "US",
      language: "en",
    },
  });
  const researchRes = await a.owner.call(
    `${a.path}/search?q=NebulaResearch&kind=research&status=ACCEPTED`,
  );
  assert.deepEqual(
    researchRes.body.items.map((r: { id: string }) => r.id),
    [resAccepted.id],
  );
});

test("search asset-capabilities and asset-intelligence lineage enforce roles, tenant isolation, and exclude private keys", async () => {
  const a = await seedWorkspace("Search Asset Cap A");
  const b = await seedWorkspace("Search Asset Cap B");

  const asset = await db.asset.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      name: "LineageProductShot.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 2048,
      width: 1080,
      height: 1920,
      sha256: "lineage-sha-secret",
      objectKey: `${a.org.id}/lineage-private-object.png`,
      tags: ["product"],
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: a.org.id,
      createdBy: a.owner.id,
      title: "Lineage Consumer Draft",
      body: "Draft referencing asset",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      scenes: [
        {
          id: "scene-1",
          purpose: "Intro",
          duration: 3,
          voiceover: "",
          visual: "Product",
          onScreenText: "Demo",
          caption: "",
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: asset.id,
          audioAssetId: null,
        },
      ],
    },
  });

  assert.equal(
    (await fetch(`${base}${a.path}/search/asset-capabilities`)).status,
    401,
  );
  assert.equal(
    (await b.owner.call(`${a.path}/search/asset-capabilities`)).status,
    404,
  );
  assert.equal(
    (await b.owner.call(`${b.path}/asset-intelligence/${asset.id}/lineage`))
      .status,
    404,
  );

  for (const role of [
    "OWNER",
    "ADMIN",
    "EDITOR",
    "CREATOR",
    "ANALYST",
    "CLIENT",
  ] as const) {
    const member = await actor(a.org.id, role);
    users.push(member.id);
    const capRes = await member.call(`${a.path}/search/asset-capabilities`);
    assert.equal(capRes.status, 200);
    assert.deepEqual(capRes.body, {
      canViewAssetIntelligence: role !== "CLIENT",
    });

    const linRes = await member.call(
      `${a.path}/asset-intelligence/${asset.id}/lineage`,
    );
    if (role === "CLIENT") {
      assert.equal(linRes.status, 403);
    } else {
      assert.equal(linRes.status, 200);
      const parsed = parseAssetSearchLineage(linRes.body, {
        organizationId: a.org.id,
        assetId: asset.id,
      });
      assert.equal(parsed.ok, true);
      assert.deepEqual(findForbiddenAssetLineageFields(linRes.body), []);
      const raw = JSON.stringify(linRes.body);
      assert.equal(raw.includes("lineage-private-object.png"), false);
      assert.equal(raw.includes("lineage-sha-secret"), false);
      if (parsed.ok) {
        assert.equal(parsed.data.usageTotals.draftSceneCount, 1);
      }
    }

    await db.membership.delete({
      where: {
        userId_organizationId: { userId: member.id, organizationId: a.org.id },
      },
    });
    assert.equal(
      (await member.call(`${a.path}/search/asset-capabilities`)).status,
      404,
    );
  }
});
