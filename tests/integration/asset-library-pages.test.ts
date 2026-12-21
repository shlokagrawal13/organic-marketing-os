import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

async function seedSyntheticAssets(
  orgId: string,
  userId: string,
  count: number,
  options: {
    prefix: string;
    baseMs: number;
    tiedIndices?: number[];
    archivedIndices?: number[];
    kindForIndex?: (i: number) => "IMAGE" | "VIDEO" | "AUDIO";
    tagForIndex?: (i: number) => string[];
  },
) {
  const tiedSet = new Set(options.tiedIndices ?? []);
  const archivedSet = new Set(options.archivedIndices ?? []);
  const rows = Array.from({ length: count }, (_, i) => {
    const id = randomUUID();
    const isTied = tiedSet.has(i);
    const createdAt = new Date(
      isTied ? options.baseMs - 60 * 60_000 : options.baseMs - i * 1_000,
    );
    const archivedAt = archivedSet.has(i) ? new Date(options.baseMs) : null;
    const kind = options.kindForIndex
      ? options.kindForIndex(i)
      : i % 3 === 0
        ? "IMAGE"
        : i % 3 === 1
          ? "VIDEO"
          : "AUDIO";
    const tags = options.tagForIndex
      ? options.tagForIndex(i)
      : i % 2 === 0
        ? ["launch", "batch"]
        : ["archive-note"];
    return {
      id,
      organizationId: orgId,
      createdBy: userId,
      name: `${options.prefix}-${String(i).padStart(3, "0")}.${kind === "IMAGE" ? "png" : kind === "VIDEO" ? "mp4" : "wav"}`,
      kind,
      mimeType:
        kind === "IMAGE"
          ? "image/png"
          : kind === "VIDEO"
            ? "video/mp4"
            : "audio/wav",
      bytes: 1024 + i,
      sha256: `sha-${orgId.slice(0, 8)}-${options.prefix}-${i}-${id.slice(0, 8)}`,
      objectKey: `private/${orgId}/assets/${id}.bin`,
      tags,
      archivedAt,
      createdAt,
    };
  });
  for (let i = 0; i < rows.length; i += 100) {
    await db.asset.createMany({ data: rows.slice(i, i + 100) });
  }
  return rows;
}

function oracleSort(rows: Array<{ id: string; createdAt: Date }>): string[] {
  return [...rows]
    .sort((a, b) => {
      const diff = b.createdAt.getTime() - a.createdAt.getTime();
      if (diff !== 0) return diff;
      return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
    })
    .map((r) => r.id);
}

test("Asset library HTTP pagination: deterministic tie-breaker, boundary counts (0/1/99/100/101/201), filters, isolation, roles, bounds, and redaction", async () => {
  const emptyOrg = await db.organization.create({
    data: { name: "Assets Page Empty" },
  });
  const org = await db.organization.create({
    data: { name: "Assets Page Alpha" },
  });
  const otherOrg = await db.organization.create({
    data: { name: "Assets Page Beta" },
  });
  orgIds.push(emptyOrg.id, org.id, otherOrg.id);

  const [emptyOwner, owner, creator, analyst, client, outsider] =
    await Promise.all([
      actor(emptyOrg.id, "OWNER"),
      actor(org.id, "OWNER"),
      actor(org.id, "CREATOR"),
      actor(org.id, "ANALYST"),
      actor(org.id, "CLIENT"),
      actor(otherOrg.id, "OWNER"),
    ]);
  userIds.push(
    emptyOwner.id,
    owner.id,
    creator.id,
    analyst.id,
    client.id,
    outsider.id,
  );

  // Unauthenticated and cross-tenant checks
  assert.equal(
    (await fetch(`${base}/workspaces/${org.id}/assets`)).status,
    401,
  );
  assert.equal(
    (await outsider.call(`/workspaces/${org.id}/assets`)).status,
    404,
  );

  // Invalid bounds -> 400
  for (const qs of [
    "skip=-1",
    "take=0",
    "take=101",
    "kind=GIF",
    "archived=yes",
  ]) {
    const res = await owner.call(`/workspaces/${org.id}/assets?${qs}`);
    assert.equal(res.status, 400, `Expected 400 for ?${qs}, got ${res.status}`);
  }

  // 0 matches
  const zero = await emptyOwner.call(`/workspaces/${emptyOrg.id}/assets`);
  assert.equal(zero.status, 200);
  assert.equal(zero.body.total, 0);
  assert.deepEqual(zero.body.items, []);

  const baseMs = Date.parse("2026-12-10T12:00:00.000Z");

  // 1 match check
  const singleRows = await seedSyntheticAssets(emptyOrg.id, emptyOwner.id, 1, {
    prefix: "single",
    baseMs,
  });
  const one = await emptyOwner.call(
    `/workspaces/${emptyOrg.id}/assets?take=50&skip=0`,
  );
  assert.equal(one.status, 200);
  assert.equal(one.body.total, 1);
  assert.equal(one.body.items[0].id, singleRows[0]!.id);
  assert.equal("objectKey" in one.body.items[0], false);
  assert.equal("sha256" in one.body.items[0], false);

  // Foreign tenant records with matching names/tags/timestamps
  const foreignRows = await seedSyntheticAssets(otherOrg.id, outsider.id, 20, {
    prefix: "alpha",
    baseMs,
    tagForIndex: () => ["launch", "foreign-only"],
  });
  assert.equal(
    (await owner.call(`/workspaces/${org.id}/assets/${foreignRows[0]!.id}`))
      .status,
    404,
  );

  // 201 active items + 5 archived items in Alpha, with tied createdAt spanning page boundaries (45..54, 95..104, 195..200)
  const tiedIndices = [
    ...Array.from({ length: 10 }, (_, k) => 45 + k),
    ...Array.from({ length: 10 }, (_, k) => 95 + k),
    ...Array.from({ length: 6 }, (_, k) => 195 + k),
  ];
  const activeRows = await seedSyntheticAssets(org.id, owner.id, 201, {
    prefix: "alpha",
    baseMs,
    tiedIndices,
  });
  const archivedRows = await seedSyntheticAssets(org.id, owner.id, 5, {
    prefix: "old",
    baseMs: baseMs - 500_000,
    archivedIndices: [0, 1, 2, 3, 4],
    kindForIndex: () => "IMAGE",
    tagForIndex: () => ["archived-tag"],
  });

  // Verify boundary counts via search slices matching 99, 100, 101 using tag checks isn't needed —
  // use direct take=99/100/101-style skip offsets plus full disjoint 201 sweep at take=50 and take=100.
  const expectedAllIds = oracleSort(activeRows);

  // Legacy take=100 cannot reach index 100 (101st match) without skip=100
  const first100 = await owner.call(`/workspaces/${org.id}/assets?take=100`);
  assert.equal(first100.status, 200);
  assert.equal(first100.body.total, 201);
  assert.equal(first100.body.items.length, 100);
  assert.equal(
    first100.body.items.some(
      (i: { id: string }) => i.id === expectedAllIds[100],
    ),
    false,
  );
  const next100 = await owner.call(
    `/workspaces/${org.id}/assets?take=100&skip=100`,
  );
  assert.equal(next100.body.items.length, 100);
  assert.equal(next100.body.items[0].id, expectedAllIds[100]);
  const final1 = await owner.call(
    `/workspaces/${org.id}/assets?take=100&skip=200`,
  );
  assert.equal(final1.body.items.length, 1);
  assert.equal(final1.body.items[0].id, expectedAllIds[200]);

  // Verify exact boundary sizes 99, 100, 101 (with tied timestamps straddling page borders)
  for (const size of [99, 100, 101]) {
    const bOrg = await db.organization.create({
      data: { name: `Assets Boundary ${size}` },
    });
    orgIds.push(bOrg.id);
    const bOwner = await actor(bOrg.id, "OWNER");
    userIds.push(bOwner.id);
    const seeded = await seedSyntheticAssets(bOrg.id, bOwner.id, size, {
      prefix: `b${size}`,
      baseMs,
      tiedIndices: Array.from({ length: 12 }, (_, k) => Math.max(0, 44 + k)),
    });
    const exp = oracleSort(seeded);
    const swept: string[] = [];
    for (let skip = 0; ; skip += 50) {
      const p = await bOwner.call(
        `/workspaces/${bOrg.id}/assets?take=50&skip=${skip}`,
      );
      assert.equal(p.status, 200);
      assert.equal(p.body.total, size);
      swept.push(...p.body.items.map((x: { id: string }) => x.id));
      if (p.body.items.length === 0 || swept.length >= p.body.total) break;
    }
    assert.equal(new Set(swept).size, size);
    assert.deepEqual(swept, exp);
  }

  // Full disjoint sweep across all 201 active Alpha items with take=50
  const collected: string[] = [];
  for (let skip = 0; ; skip += 50) {
    const res = await owner.call(
      `/workspaces/${org.id}/assets?take=50&skip=${skip}&archived=false`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 201);
    for (const item of res.body.items) {
      assert.equal(item.organizationId, org.id);
      assert.equal("objectKey" in item, false);
      assert.equal("sha256" in item, false);
      assert.equal(JSON.stringify(item).includes("private/"), false);
      assert.equal(JSON.stringify(item).includes("foreign-only"), false);
      collected.push(item.id);
    }
    if (res.body.items.length === 0 || collected.length >= res.body.total)
      break;
  }
  assert.equal(new Set(collected).size, 201);
  assert.deepEqual(collected, expectedAllIds);

  // All workspace roles (OWNER, CREATOR, ANALYST, CLIENT) can read workspace assets
  for (const member of [owner, creator, analyst, client]) {
    const res = await member.call(
      `/workspaces/${org.id}/assets?take=50&skip=100`,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 201);
    assert.equal(res.body.items.length, 50);
  }

  // Filter combinations: kind + exact tag + name search + archived
  const imageVideos = activeRows.filter((r) => r.kind === "VIDEO");
  const vidRes = await owner.call(
    `/workspaces/${org.id}/assets?kind=VIDEO&take=100&skip=0`,
  );
  assert.equal(vidRes.status, 200);
  assert.equal(vidRes.body.total, imageVideos.length);
  assert.deepEqual(
    vidRes.body.items.map((x: { id: string }) => x.id),
    oracleSort(imageVideos).slice(0, 100),
  );

  // Exact tag (case-insensitive via lowercasing in API)
  const tagRes = await owner.call(
    `/workspaces/${org.id}/assets?q=LAUNCH&kind=IMAGE&take=50`,
  );
  const expectedTagImg = oracleSort(
    activeRows.filter((r) => r.kind === "IMAGE" && r.tags.includes("launch")),
  );
  assert.equal(tagRes.status, 200);
  assert.equal(tagRes.body.total, expectedTagImg.length);
  assert.deepEqual(
    tagRes.body.items.map((x: { id: string }) => x.id),
    expectedTagImg.slice(0, 50),
  );

  // Name search
  const nameRes = await owner.call(`/workspaces/${org.id}/assets?q=alpha-200`);
  assert.equal(nameRes.status, 200);
  assert.equal(nameRes.body.total, 1);
  assert.equal(nameRes.body.items[0].id, activeRows[200]!.id);

  // Archived filter excludes active rows and includes only archived rows
  const archRes = await owner.call(
    `/workspaces/${org.id}/assets?archived=true&take=50`,
  );
  assert.equal(archRes.status, 200);
  assert.equal(archRes.body.total, 5);
  assert.deepEqual(
    archRes.body.items.map((x: { id: string }) => x.id),
    oracleSort(archivedRows),
  );

  // Beyond-end skip returns empty array cleanly with preserved total
  const pastEnd = await owner.call(
    `/workspaces/${org.id}/assets?take=50&skip=500`,
  );
  assert.equal(pastEnd.status, 200);
  assert.equal(pastEnd.body.total, 201);
  assert.deepEqual(pastEnd.body.items, []);

  // Foreign-only search returns 0
  const foreignTag = await owner.call(
    `/workspaces/${org.id}/assets?q=foreign-only`,
  );
  assert.equal(foreignTag.status, 200);
  assert.equal(foreignTag.body.total, 0);
  assert.deepEqual(foreignTag.body.items, []);
});
