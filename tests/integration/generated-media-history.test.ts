import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

after(async () => {
  if (orgs.length) {
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.membership.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedJob(
  organizationId: string,
  actorId: string,
  overrides: {
    kind: "image" | "video" | "voice";
    state:
      | "QUEUED"
      | "SUBMITTING"
      | "PENDING"
      | "OUTPUT_READY"
      | "SUCCEEDED"
      | "FAILED"
      | "CANCELED"
      | "UNKNOWN";
    createdAt: Date;
    prompt: string;
  },
) {
  const providerJobId = `priv-job-${randomUUID()}`;
  const providerRequestId = `priv-req-${randomUUID()}`;
  const row = await db.mediaGeneration.create({
    data: {
      organizationId,
      actorId,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: overrides.state,
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      createdAt: overrides.createdAt,
      providerJobId,
      providerRequestId,
      configuration: { secret: "must-stay-private" },
      request: {
        kind: overrides.kind,
        model: `fixture-${overrides.kind}`,
        prompt: overrides.prompt,
        rightsConfirmed: true,
        rightsNote: "Synthetic fixture",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
      },
    },
  });
  return { row, providerJobId, providerRequestId };
}

test("Generated Media history paging: 55 jobs with tied timestamps page deterministically with enum filters, cursor isolation, and private projection", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({ data: { name: "GM Paging A" } });
  const orgB = await db.organization.create({ data: { name: "GM Paging B" } });
  orgs.push(orgA.id, orgB.id);

  const ownerA = await actor(orgA.id, "OWNER");
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(ownerA.id, ownerB.id);

  const tiedTs = new Date("2026-12-20T12:00:00.000Z");
  const seeded = [];
  for (let i = 0; i < 55; i += 1) {
    const kind = i % 3 === 0 ? "voice" : i % 3 === 1 ? "video" : "image";
    const state =
      i % 5 === 0
        ? "UNKNOWN"
        : i % 4 === 0
          ? "FAILED"
          : i % 2 === 0
            ? "SUCCEEDED"
            : "QUEUED";
    seeded.push(
      await seedJob(orgA.id, ownerA.id, {
        kind,
        state,
        // Create tied groups of 5 timestamps to prove deterministic id DESC tie-break
        createdAt: new Date(tiedTs.getTime() - Math.floor(i / 5) * 1000),
        prompt: `Job ${i}`,
      }),
    );
  }
  // Foreign workspace job must never leak or confirm existence via cursor
  const foreign = await seedJob(orgB.id, ownerB.id, {
    kind: "image",
    state: "SUCCEEDED",
    createdAt: new Date("2026-12-25T00:00:00.000Z"),
    prompt: "Foreign org job",
  });

  // 1. Default page returns 50 items + nextCursor + hasMore=true + totalCount=55 + no private IDs
  const p1 = await ownerA.call(`/workspaces/${orgA.id}/media-generations`);
  assert.equal(p1.status, 200);
  const b1 = p1.body as any;
  assert.equal(b1.items.length, 50);
  assert.equal(b1.organizationId, orgA.id);
  assert.equal(b1.hasMore, true);
  assert.equal(b1.totalCount, 55);
  assert.ok(typeof b1.nextCursor === "string" && b1.nextCursor.includes("."));
  const rawP1 = JSON.stringify(b1);
  for (const s of seeded) {
    assert.ok(!rawP1.includes(s.providerJobId));
    assert.ok(!rawP1.includes(s.providerRequestId));
  }
  assert.ok(!rawP1.includes("must-stay-private"));
  assert.ok(!rawP1.includes(foreign.row.id));

  // Concurrent insert newer than page 1 must NOT shift/duplicate page 2
  const inserted = await seedJob(orgA.id, ownerA.id, {
    kind: "image",
    state: "QUEUED",
    createdAt: new Date("2026-12-26T00:00:00.000Z"),
    prompt: "Newest concurrent job",
  });

  const p2 = await ownerA.call(
    `/workspaces/${orgA.id}/media-generations?take=50&cursor=${encodeURIComponent(b1.nextCursor)}`,
  );
  assert.equal(p2.status, 200);
  const b2 = p2.body as any;
  assert.equal(b2.items.length, 5);
  assert.equal(b2.hasMore, false);
  assert.equal(b2.nextCursor, null);
  assert.deepEqual(b1.appliedPage, { take: 50, skip: 0, cursor: null });
  assert.deepEqual(b2.appliedPage, {
    take: 50,
    skip: 0,
    cursor: b1.nextCursor,
  });

  const ids = [...b1.items, ...b2.items].map((r: { id: string }) => r.id);
  assert.equal(new Set(ids).size, 55, "55 unique jobs across pages 1 and 2");
  assert.ok(
    !ids.includes(inserted.row.id),
    "Newer insert stays off cursor page 2",
  );

  // 2. Enum filters (state & kind) work deterministically with cursor paging
  const filtered = await ownerA.call(
    `/workspaces/${orgA.id}/media-generations?state=SUCCEEDED&kind=image&take=2`,
  );
  assert.equal(filtered.status, 200);
  const fb1 = filtered.body as any;
  assert.ok(fb1.items.length > 0 && fb1.items.length <= 2);
  assert.equal(fb1.appliedFilters.state, "SUCCEEDED");
  assert.equal(fb1.appliedFilters.kind, "image");
  for (const item of fb1.items) {
    assert.equal(item.state, "SUCCEEDED");
    assert.equal(item.request.kind, "image");
  }

  // 3. Invalid enum, tampered cursor, cross-filter cursor, cross-tenant cursor, cursor+skip all return 400
  assert.equal(
    (await ownerA.call(`/workspaces/${orgA.id}/media-generations?state=BOGUS`))
      .status,
    400,
  );
  assert.equal(
    (await ownerA.call(`/workspaces/${orgA.id}/media-generations?kind=audio`))
      .status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `/workspaces/${orgA.id}/media-generations?cursor=bad.cursor`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `/workspaces/${orgA.id}/media-generations?state=FAILED&cursor=${encodeURIComponent(b1.nextCursor)}`,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `/workspaces/${orgA.id}/media-generations?skip=1&cursor=${encodeURIComponent(b1.nextCursor)}`,
      )
    ).status,
    400,
  );
  const crossCursorRes = await ownerB.call(
    `/workspaces/${orgB.id}/media-generations?cursor=${encodeURIComponent(b1.nextCursor)}`,
  );
  assert.equal(crossCursorRes.status, 400);
  assert.ok(!JSON.stringify(crossCursorRes.body).includes(orgA.id));

  // Cross-workspace direct GET returns 404
  assert.equal(
    (await ownerB.call(`/workspaces/${orgA.id}/media-generations`)).status,
    404,
  );

  // Legacy skip/take remains compatible
  const legacySkip = await ownerA.call(
    `/workspaces/${orgA.id}/media-generations?skip=50&take=10`,
  );
  assert.equal(legacySkip.status, 200);
  assert.equal((legacySkip.body as any).items.length, 6);
});
