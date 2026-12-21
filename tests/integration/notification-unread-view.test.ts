import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

after(async () => {
  if (orgs.length > 0) {
    await db.notification.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

test("Notification unreadOnly HTTP semantics: 41+ unread across pages, tied timestamps, mixed read/categories/muted prefs, user scope, tenant separation, and denied roles", async () => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Unread View Alpha" },
  });
  const otherOrg = await db.organization.create({
    data: { name: "Unread View Beta" },
  });
  orgs.push(org.id, otherOrg.id);

  const [owner, creator, otherCreator, client, outsider] = await Promise.all([
    actor(org.id, "OWNER"),
    actor(org.id, "CREATOR"),
    actor(org.id, "CREATOR"),
    actor(org.id, "CLIENT"),
    actor(otherOrg.id, "OWNER"),
  ]);
  users.push(owner.id, creator.id, otherCreator.id, client.id, outsider.id);

  const path = `/workspaces/${org.id}/notifications`;

  // Denied roles and unauthenticated
  assert.equal((await fetch(`${base}${path}?unreadOnly=true`)).status, 401);
  assert.equal((await client.call(`${path}?unreadOnly=true`)).status, 403);
  assert.equal((await outsider.call(`${path}?unreadOnly=true`)).status, 404);

  const baseMs = Date.parse("2026-12-10T12:00:00.000Z");

  // Seed 25 newer READ items (so unread items sit beyond the first unfiltered page of 20!)
  await db.notification.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      id: randomUUID(),
      organizationId: org.id,
      userId: null,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: `Read Render ${i}`,
      body: "Already read",
      eventKey: `read-render-${i}-${randomUUID()}`,
      readAt: new Date(baseMs - i * 1000),
      readBy: owner.id,
      createdAt: new Date(baseMs - i * 1000),
    })),
  });

  // Seed 41 UNREAD items (with tied timestamps at indices 18..23 crossing page 1/2 border)
  // Mix categories: RENDER (even), PUBLISH (odd), AI (every 5th)
  const unreadRows = Array.from({ length: 41 }, (_, i) => {
    const id = randomUUID();
    const category = i % 5 === 0 ? "AI" : i % 2 === 0 ? "RENDER" : "PUBLISH";
    const createdAt =
      i >= 18 && i <= 23
        ? new Date(baseMs - 100_000)
        : new Date(baseMs - 50_000 - i * 1000);
    return {
      id,
      organizationId: org.id,
      userId: null as string | null,
      type: `${category}_EVENT`,
      category,
      title: `Unread ${category} ${String(i).padStart(2, "0")}`,
      body: `Unread body ${i}`,
      eventKey: `unread-${i}-${id}`,
      readAt: null as Date | null,
      readBy: null as string | null,
      createdAt,
    };
  });
  await db.notification.createMany({ data: unreadRows });

  // User-specific unread notifications (visible to owner & assigned user, hidden from otherCreator)
  const privateForCreator = await db.notification.create({
    data: {
      organizationId: org.id,
      userId: creator.id,
      type: "AI_GENERATION_FAILED",
      category: "CONTENT",
      title: "Private Creator Alert",
      body: "Creator only",
      eventKey: `private-creator-${randomUUID()}`,
      createdAt: new Date(baseMs + 5000),
    },
  });
  const privateForOther = await db.notification.create({
    data: {
      organizationId: org.id,
      userId: otherCreator.id,
      type: "AI_GENERATION_FAILED",
      category: "CONTENT",
      title: "Private Other Alert",
      body: "Other creator only",
      eventKey: `private-other-${randomUUID()}`,
      createdAt: new Date(baseMs + 6000),
    },
  });

  // Foreign tenant unread row
  const foreignRow = await db.notification.create({
    data: {
      organizationId: otherOrg.id,
      userId: null,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: "Foreign Unread",
      body: "Must never leak",
      eventKey: `foreign-unread-${randomUUID()}`,
      createdAt: new Date(baseMs + 10_000),
    },
  });

  // Independent oracle for owner's unread set (41 broadcasts + 2 user-scoped = 43)
  const ownerUnreadOracle = [...unreadRows, privateForCreator, privateForOther]
    .sort((a, b) => {
      const diff = b.createdAt.getTime() - a.createdAt.getTime();
      if (diff !== 0) return diff;
      return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
    })
    .map((r) => r.id);

  // Unfiltered first page of 20 contains ONLY read items (unread records sit beyond page 1!)
  const unfilteredP1 = await owner.call(`${path}?take=20&skip=0`);
  assert.equal(unfilteredP1.status, 200);
  assert.equal(unfilteredP1.body.unreadCount, 43);
  assert.equal(
    unfilteredP1.body.items.every(
      (n: { readAt: string | null }) =>
        n.readAt !== null ||
        n.id === privateForCreator.id ||
        n.id === privateForOther.id,
    ),
    true,
  );

  // Full disjoint sweep with unreadOnly=true across 3 pages (20 + 20 + 3 = 43)
  const sweptIds: string[] = [];
  for (let skip = 0; ; skip += 20) {
    const page = await owner.call(
      `${path}?take=20&skip=${skip}&unreadOnly=true`,
    );
    assert.equal(page.status, 200);
    assert.equal(page.body.total, 43);
    assert.equal(page.body.unreadCount, 43);
    for (const item of page.body.items) {
      assert.equal(item.readAt, null);
      assert.notEqual(item.id, foreignRow.id);
      sweptIds.push(item.id);
    }
    if (page.body.items.length === 0 || sweptIds.length >= page.body.total) {
      break;
    }
  }
  assert.equal(new Set(sweptIds).size, 43);
  assert.deepEqual(sweptIds, ownerUnreadOracle);

  // User scoping: creator sees privateForCreator + 41 broadcasts (42), NOT privateForOther
  const creatorUnread = await creator.call(
    `${path}?take=50&skip=0&unreadOnly=true`,
  );
  assert.equal(creatorUnread.status, 200);
  assert.equal(creatorUnread.body.total, 42);
  assert.equal(
    creatorUnread.body.items.some(
      (n: { id: string }) => n.id === privateForCreator.id,
    ),
    true,
  );
  assert.equal(
    creatorUnread.body.items.some(
      (n: { id: string }) => n.id === privateForOther.id,
    ),
    false,
  );

  // Category + unreadOnly combination
  const publishUnread = unreadRows.filter((r) => r.category === "PUBLISH");
  const pubRes = await owner.call(
    `${path}?take=50&category=PUBLISH&unreadOnly=true`,
  );
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.body.total, publishUnread.length);
  assert.equal(pubRes.body.unreadCount, publishUnread.length);

  // Muted preferences omit muted category from default unreadOnly list & summary,
  // while explicit category override still reads it.
  const prefSave = await creator.call(`${path}/preferences`, "PUT", {
    mutedCategories: ["AI"],
  });
  assert.equal(prefSave.status, 200);
  const aiCount = unreadRows.filter((r) => r.category === "AI").length;
  const mutedList = await creator.call(`${path}?take=50&unreadOnly=true`);
  assert.equal(mutedList.status, 200);
  assert.equal(mutedList.body.total, 42 - aiCount);
  assert.equal(
    mutedList.body.items.every(
      (n: { category: string }) => n.category !== "AI",
    ),
    true,
  );
  const explicitAi = await creator.call(
    `${path}?take=50&category=AI&unreadOnly=true`,
  );
  assert.equal(explicitAi.status, 200);
  assert.equal(explicitAi.body.total, aiCount);

  // Genuine empty unread state after read-all on CONTENT category
  const contentReadAll = await owner.call(
    `${path}/read-all?category=CONTENT`,
    "POST",
  );
  assert.equal(contentReadAll.status, 201);
  const emptyContent = await owner.call(
    `${path}?category=CONTENT&unreadOnly=true`,
  );
  assert.equal(emptyContent.status, 200);
  assert.equal(emptyContent.body.total, 0);
  assert.equal(emptyContent.body.unreadCount, 0);
  assert.deepEqual(emptyContent.body.items, []);

  // Foreign org sees only its 1 unread row
  const betaUnread = await outsider.call(
    `/workspaces/${otherOrg.id}/notifications?unreadOnly=true`,
  );
  assert.equal(betaUnread.status, 200);
  assert.equal(betaUnread.body.total, 1);
  assert.equal(betaUnread.body.items[0].id, foreignRow.id);
});
