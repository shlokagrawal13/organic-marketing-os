import "../support/isolated";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { db, actor } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";

const orgs: string[] = [];
const users: string[] = [];
const SCOPE = "https://www.googleapis.com/auth/youtube.upload";

after(async () => {
  await db.socialConnection.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function seedChannels(
  orgId: string,
  count: number,
  key: string,
  tiedCreatedAt: Date,
  options?: { mixEligibility?: boolean },
) {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const ext = `UC_DIR_${String(i).padStart(4, "0")}_${randomUUID().slice(0, 6)}`;
    const identity = {
      organizationId: orgId,
      provider: "YOUTUBE" as const,
      externalAccountId: ext,
    };
    let scopes: string[] = [SCOPE];
    let tokenExpiresAt: Date | null = future;
    let refreshTokenExpiresAt: Date | null = future;
    let refreshPendingAt: Date | null = null;
    let revokedAt: Date | null = null;
    if (options?.mixEligibility) {
      if (i % 7 === 1)
        refreshTokenExpiresAt = null; // eligible (unknown refresh expiry)
      else if (i % 7 === 2)
        tokenExpiresAt = past; // access expired
      else if (i % 7 === 3)
        refreshTokenExpiresAt = past; // grant expired
      else if (i % 7 === 4)
        scopes = []; // missing scope
      else if (i % 7 === 5)
        refreshPendingAt = past; // refresh uncertain
      else if (i % 7 === 6) revokedAt = past; // revoked
    }
    const row = await db.socialConnection.create({
      data: {
        ...identity,
        accountLabel: `Directory Channel ${String(i).padStart(3, "0")}`,
        scopes,
        accessTokenCiphertext: encryptSocialToken(`secret-${i}`, identity, key),
        refreshTokenCiphertext: encryptSocialToken(
          `refresh-${i}`,
          identity,
          key,
        ),
        tokenExpiresAt,
        refreshTokenExpiresAt,
        refreshPendingAt,
        revokedAt,
        createdAt: tiedCreatedAt,
      },
      select: { id: true },
    });
    ids.push(row.id);
  }
  return ids.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); // desc by UUID id
}

async function fetchAllPaged(
  call: (path: string) => Promise<{ status: number; body: any }>,
  root: string,
  take = 50,
) {
  const seen: string[] = [];
  const pages: any[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 10; i += 1) {
    const qs = new URLSearchParams({ paged: "1", take: String(take) });
    if (cursor) qs.set("cursor", cursor);
    const res = await call(`${root}/social-connections?${qs.toString()}`);
    assert.equal(res.status, 200);
    assert.equal(Array.isArray(res.body), false);
    assert.equal(res.body.truncated, res.body.hasMore);
    assert.equal(JSON.stringify(res.body).includes("Ciphertext"), false);
    assert.equal(JSON.stringify(res.body).includes("secret-"), false);
    pages.push(res.body);
    for (const row of res.body.items) seen.push(row.id);
    if (!res.body.hasMore) {
      assert.equal(res.body.nextCursor, null);
      break;
    }
    assert.ok(
      typeof res.body.nextCursor === "string" && res.body.nextCursor.length > 0,
    );
    cursor = res.body.nextCursor;
  }
  return { seen, pages };
}

test("social connections opt-in pagination handles 0, 50, 51, 100, and 101 tied rows, exact lookup, stale/foreign cursors, and tenant denial", async () => {
  const key = randomBytes(32).toString("base64");
  const tiedAt = new Date("2026-12-20T12:00:00.000Z");

  const emptyOrg = await db.organization.create({
    data: { name: "Dir Empty" },
  });
  const org50 = await db.organization.create({ data: { name: "Dir 50" } });
  const org51 = await db.organization.create({ data: { name: "Dir 51" } });
  const org100 = await db.organization.create({ data: { name: "Dir 100" } });
  const org101 = await db.organization.create({ data: { name: "Dir 101" } });
  const otherOrg = await db.organization.create({
    data: { name: "Dir Other" },
  });
  orgs.push(emptyOrg.id, org50.id, org51.id, org100.id, org101.id, otherOrg.id);

  const emptyOwner = await actor(emptyOrg.id, "OWNER");
  const owner50 = await actor(org50.id, "OWNER");
  const owner51 = await actor(org51.id, "OWNER");
  const owner100 = await actor(org100.id, "OWNER");
  const owner101 = await actor(org101.id, "OWNER");
  const outsider = await actor(otherOrg.id, "OWNER");
  users.push(
    emptyOwner.id,
    owner50.id,
    owner51.id,
    owner100.id,
    owner101.id,
    outsider.id,
  );

  // 0 rows
  const zeroRes = await emptyOwner.call(
    `/workspaces/${emptyOrg.id}/social-connections?paged=1&take=50`,
  );
  assert.equal(zeroRes.status, 200);
  assert.equal(zeroRes.body.totalCount, 0);
  assert.equal(zeroRes.body.nonRevokedCount, 0);
  assert.equal(zeroRes.body.locallyEligibleCount, 0);
  assert.equal(zeroRes.body.hasMore, false);
  assert.equal(zeroRes.body.truncated, false);
  assert.equal(zeroRes.body.nextCursor, null);
  assert.deepEqual(zeroRes.body.items, []);

  // Legacy bare array remains backward-compatible
  const legacyZero = await emptyOwner.call(
    `/workspaces/${emptyOrg.id}/social-connections`,
  );
  assert.equal(legacyZero.status, 200);
  assert.deepEqual(legacyZero.body, []);

  // 50, 51, 100, and 101 rows with tied createdAt
  const ids50 = await seedChannels(org50.id, 50, key, tiedAt);
  const ids51 = await seedChannels(org51.id, 51, key, tiedAt);
  const ids100 = await seedChannels(org100.id, 100, key, tiedAt);
  const ids101 = await seedChannels(org101.id, 101, key, tiedAt, {
    mixEligibility: true,
  });

  const walk50 = await fetchAllPaged(owner50.call, `/workspaces/${org50.id}`);
  assert.equal(walk50.pages.length, 1);
  assert.deepEqual(walk50.seen, ids50);
  assert.equal(walk50.pages[0].hasMore, false);

  const walk51 = await fetchAllPaged(owner51.call, `/workspaces/${org51.id}`);
  assert.equal(walk51.pages.length, 2);
  assert.deepEqual(walk51.seen, ids51);
  assert.equal(walk51.pages[0].items.length, 50);
  assert.equal(walk51.pages[1].items.length, 1);

  const walk100 = await fetchAllPaged(
    owner100.call,
    `/workspaces/${org100.id}`,
  );
  assert.equal(walk100.pages.length, 2);
  assert.deepEqual(walk100.seen, ids100);

  const walk101 = await fetchAllPaged(
    owner101.call,
    `/workspaces/${org101.id}`,
  );
  assert.equal(walk101.pages.length, 3);
  assert.deepEqual(walk101.seen, ids101);
  assert.equal(walk101.pages[0].totalCount, 101);
  assert.ok(
    walk101.pages[0].locallyEligibleCount <= walk101.pages[0].nonRevokedCount,
  );
  assert.ok(walk101.pages[0].nonRevokedCount < 101);
  assert.ok(walk101.pages[0].locallyEligibleCount > 0);

  // Legacy GET on 51 rows still returns bare array capped at 50
  const legacy51 = await owner51.call(
    `/workspaces/${org51.id}/social-connections`,
  );
  assert.equal(legacy51.status, 200);
  assert.ok(Array.isArray(legacy51.body));
  assert.equal(legacy51.body.length, 50);

  // Exact lookup reaches oldest row (#51/#101) and reports missing/foreign IDs identically
  const oldest101 = ids101[100];
  const foreign51 = ids51[0];
  const nonexistent = randomUUID();
  const lookup = await owner101.call(
    `/workspaces/${org101.id}/social-connections?paged=1&take=1&includeIds=${oldest101},${foreign51},${nonexistent}`,
  );
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.includedItems.length, 1);
  assert.equal(lookup.body.includedItems[0].id, oldest101);
  assert.deepEqual(
    [...lookup.body.missingIncludedIds].sort(),
    [foreign51, nonexistent].sort(),
  );

  // Cross-tenant access denied (404) & foreign cursor rejected (400)
  assert.equal(
    (
      await outsider.call(
        `/workspaces/${org101.id}/social-connections?paged=1&take=50`,
      )
    ).status,
    404,
  );
  const page1Cursor = walk101.pages[0].nextCursor as string;
  assert.equal(
    (
      await outsider.call(
        `/workspaces/${otherOrg.id}/social-connections?paged=1&take=50&cursor=${page1Cursor}`,
      )
    ).status,
    400,
  );

  // Invalid query parameters rejected cleanly
  for (const badQs of [
    "paged=0",
    "take=0",
    "take=101",
    "foo=bar",
    "cursor=",
    "includeIds=not-uuid",
  ]) {
    assert.equal(
      (
        await owner101.call(
          `/workspaces/${org101.id}/social-connections?${badQs}`,
        )
      ).status,
      400,
      `expected 400 for ${badQs}`,
    );
  }

  // Deleted anchor row invalidates cursor safely (400)
  const anchor51 = walk51.pages[0].items[49].id as string;
  await db.socialConnection.delete({ where: { id: anchor51 } });
  const staleRes = await owner51.call(
    `/workspaces/${org51.id}/social-connections?paged=1&take=50&cursor=${walk51.pages[0].nextCursor}`,
  );
  assert.equal(staleRes.status, 400);
});
