import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AssetsController } from "../../dist/apps/api/src/assets.js";
import { actor, base, db } from "../support/http";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length > 0) {
    await db.asset.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function seedAssets(
  orgId: string,
  userId: string,
  items: Array<{
    name: string;
    kind: "IMAGE" | "VIDEO" | "AUDIO";
    createdAt: Date;
    tags?: string[];
    archivedAt?: Date | null;
  }>,
) {
  const rows = items.map((item) => {
    const id = randomUUID();
    return {
      id,
      organizationId: orgId,
      createdBy: userId,
      name: item.name,
      kind: item.kind,
      mimeType:
        item.kind === "IMAGE"
          ? "image/png"
          : item.kind === "VIDEO"
            ? "video/mp4"
            : "audio/wav",
      bytes: 2048,
      sha256: `sha-${orgId.slice(0, 8)}-${id.slice(0, 12)}`,
      objectKey: `private/${orgId}/assets/${id}.bin`,
      tags: item.tags ?? [],
      archivedAt: item.archivedAt ?? null,
      createdAt: item.createdAt,
    };
  });
  for (let i = 0; i < rows.length; i += 100) {
    await db.asset.createMany({ data: rows.slice(i, i + 100) });
  }
  return rows;
}

test("GET /assets visualOnly filter solves 24-audio-plus-older-images pagination, audio-only workspaces, final mixed pages, boundaries, ties, tenant isolation, and snapshot consistency", async () => {
  const mixedOrg = await db.organization.create({
    data: { name: "Scene Visual Filter Mixed" },
  });
  const audioOnlyOrg = await db.organization.create({
    data: { name: "Scene Visual Filter AudioOnly" },
  });
  const foreignOrg = await db.organization.create({
    data: { name: "Scene Visual Filter Foreign" },
  });
  orgIds.push(mixedOrg.id, audioOnlyOrg.id, foreignOrg.id);

  const [owner, audioOwner, outsider] = await Promise.all([
    actor(mixedOrg.id, "OWNER"),
    actor(audioOnlyOrg.id, "OWNER"),
    actor(foreignOrg.id, "OWNER"),
  ]);
  userIds.push(owner.id, audioOwner.id, outsider.id);

  const baseMs = Date.parse("2026-12-20T12:00:00.000Z");

  // 24 newest AUDIO + 24 older mixed (12 IMAGE + 12 VIDEO) + 1 final AUDIO + 1 final IMAGE = 50 active
  // Plus tied timestamps and 101+ extra visuals tested below
  const recentAudio = Array.from({ length: 24 }, (_, i) => ({
    name: `recent-audio-${String(i).padStart(2, "0")}.wav`,
    kind: "AUDIO" as const,
    createdAt: new Date(baseMs - i * 1000),
    tags: ["mixed"],
  }));
  const olderVisuals = Array.from({ length: 24 }, (_, i) => ({
    name: `older-visual-${String(i).padStart(2, "0")}.${i % 2 === 0 ? "png" : "mp4"}`,
    kind: (i % 2 === 0 ? "IMAGE" : "VIDEO") as "IMAGE" | "VIDEO",
    createdAt: new Date(baseMs - 60_000 - (i < 6 ? 0 : i * 1000)),
    tags: ["mixed", i % 2 === 0 ? "photo" : "clip"],
  }));
  const tailMixed = [
    {
      name: "tail-audio.wav",
      kind: "AUDIO" as const,
      createdAt: new Date(baseMs - 200_000),
      tags: ["mixed"],
    },
    {
      name: "tail-image.png",
      kind: "IMAGE" as const,
      createdAt: new Date(baseMs - 201_000),
      tags: ["mixed", "final"],
    },
  ];
  const archivedVisual = {
    name: "archived-visual.png",
    kind: "IMAGE" as const,
    createdAt: new Date(baseMs + 5000),
    tags: ["mixed"],
    archivedAt: new Date(baseMs + 6000),
  };

  await seedAssets(mixedOrg.id, owner.id, [
    ...recentAudio,
    ...olderVisuals,
    ...tailMixed,
    archivedVisual,
  ]);
  await seedAssets(
    audioOnlyOrg.id,
    audioOwner.id,
    Array.from({ length: 5 }, (_, i) => ({
      name: `only-audio-${i}.wav`,
      kind: "AUDIO" as const,
      createdAt: new Date(baseMs - i * 1000),
    })),
  );
  await seedAssets(foreignOrg.id, outsider.id, [
    {
      name: "foreign-visual.png",
      kind: "IMAGE",
      createdAt: new Date(baseMs),
      tags: ["mixed"],
    },
  ]);

  // Auth & invalid combinations
  assert.equal(
    (await fetch(`${base}/workspaces/${mixedOrg.id}/assets?visualOnly=true`))
      .status,
    401,
  );
  assert.equal(
    (await outsider.call(`/workspaces/${mixedOrg.id}/assets?visualOnly=true`))
      .status,
    404,
  );
  for (const qs of [
    "visualOnly=yes",
    "visualOnly=true&kind=AUDIO",
    "visualOnly=true&take=0",
    "visualOnly=true&take=101",
    "visualOnly=true&skip=-1",
  ]) {
    const bad = await owner.call(`/workspaces/${mixedOrg.id}/assets?${qs}`);
    assert.equal(bad.status, 400, `Expected 400 for ?${qs}, got ${bad.status}`);
  }

  // Page 0 with visualOnly=true returns 24 visuals immediately (NOT 0 from 24 newest AUDIO!)
  const page0 = await owner.call(
    `/workspaces/${mixedOrg.id}/assets?take=24&skip=0&archived=false&visualOnly=true`,
  );
  assert.equal(page0.status, 200);
  assert.equal(page0.body.total, 25);
  assert.equal(page0.body.items.length, 24);
  assert.ok(
    page0.body.items.every(
      (i: any) =>
        (i.kind === "IMAGE" || i.kind === "VIDEO") &&
        i.organizationId === mixedOrg.id &&
        i.archivedAt === null &&
        !("objectKey" in i) &&
        !("sha256" in i),
    ),
  );

  // Page 1 returns final visual cleanly (skip=24, total=25, len=1)
  const page1 = await owner.call(
    `/workspaces/${mixedOrg.id}/assets?take=24&skip=24&archived=false&visualOnly=true`,
  );
  assert.equal(page1.status, 200);
  assert.equal(page1.body.total, 25);
  assert.equal(page1.body.items.length, 1);
  assert.equal(page1.body.items[0].name, "tail-image.png");
  assert.equal(
    page0.body.items.some((i: any) => i.id === page1.body.items[0].id),
    false,
  );

  // Combined visualOnly=true + kind=IMAGE / kind=VIDEO + tag + name
  const imgOnly = await owner.call(
    `/workspaces/${mixedOrg.id}/assets?take=24&skip=0&archived=false&visualOnly=true&kind=IMAGE&q=MIXED`,
  );
  assert.equal(imgOnly.status, 200);
  assert.equal(imgOnly.body.total, 13);
  assert.ok(imgOnly.body.items.every((i: any) => i.kind === "IMAGE"));

  const vidOnly = await owner.call(
    `/workspaces/${mixedOrg.id}/assets?take=24&skip=0&archived=false&visualOnly=true&kind=VIDEO&q=clip`,
  );
  assert.equal(vidOnly.status, 200);
  assert.equal(vidOnly.body.total, 12);
  assert.ok(vidOnly.body.items.every((i: any) => i.kind === "VIDEO"));

  // Audio-only workspace returns 0 visuals, total 0 (while audio list still returns 5)
  const audioWsVisual = await audioOwner.call(
    `/workspaces/${audioOnlyOrg.id}/assets?take=24&skip=0&archived=false&visualOnly=true`,
  );
  assert.equal(audioWsVisual.status, 200);
  assert.equal(audioWsVisual.body.total, 0);
  assert.deepEqual(audioWsVisual.body.items, []);

  const audioWsAudio = await audioOwner.call(
    `/workspaces/${audioOnlyOrg.id}/assets?take=24&skip=0&archived=false&kind=AUDIO`,
  );
  assert.equal(audioWsAudio.status, 200);
  assert.equal(audioWsAudio.body.total, 5);

  // 101+ visual pagination sweep check
  const bigOrg = await db.organization.create({
    data: { name: "Scene Visual Filter 105" },
  });
  orgIds.push(bigOrg.id);
  const bigOwner = await actor(bigOrg.id, "OWNER");
  userIds.push(bigOwner.id);
  await seedAssets(
    bigOrg.id,
    bigOwner.id,
    Array.from({ length: 130 }, (_, i) => ({
      name: `bulk-${String(i).padStart(3, "0")}`,
      kind: i % 5 === 0 ? "AUDIO" : i % 2 === 0 ? "IMAGE" : "VIDEO",
      createdAt: new Date(baseMs - (i % 10 === 0 ? 0 : i * 1000)),
    })),
  );
  const expectedVisualCount = Array.from({ length: 130 }).filter(
    (_, i) => i % 5 !== 0,
  ).length;
  const seen = new Set<string>();
  for (let skip = 0; ; skip += 24) {
    const p = await bigOwner.call(
      `/workspaces/${bigOrg.id}/assets?take=24&skip=${skip}&archived=false&visualOnly=true`,
    );
    assert.equal(p.status, 200);
    assert.equal(p.body.total, expectedVisualCount);
    for (const row of p.body.items) {
      assert.ok(row.kind === "IMAGE" || row.kind === "VIDEO");
      assert.equal(seen.has(row.id), false);
      seen.add(row.id);
    }
    if (p.body.items.length === 0 || seen.size >= p.body.total) break;
  }
  assert.equal(seen.size, expectedVisualCount);

  // Verify GET /assets reads items + count inside one RepeatableRead transaction
  let txCount = 0;
  const spyDb = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (fn: unknown, opts?: { isolationLevel?: string }) => {
          txCount += 1;
          assert.equal(opts?.isolationLevel, "RepeatableRead");
          return (target.$transaction as any)(fn, opts);
        };
      }
      if (prop === "asset") {
        throw new Error(
          "GET /assets must not query db.asset outside snapshot tx",
        );
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  const ctrl = new AssetsController(spyDb as any, {} as any, {} as any);
  const snap = await ctrl.list({ organizationId: mixedOrg.id } as any, {
    visualOnly: "true",
    take: "24",
    skip: "0",
  });
  assert.equal(snap.total, 25);
  assert.equal(snap.items.length, 24);
  assert.equal(txCount, 1);
});
