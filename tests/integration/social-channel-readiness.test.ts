import "../support/isolated";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, test } from "node:test";
import { encryptSocialToken } from "../../packages/core/social-tokens";
import { parseSocialConnections } from "../../apps/web/app/publishing-settings-helpers";
import { parseChannelList } from "../../apps/web/app/youtube-policy-review-helpers";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  if (orgIds.length) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("social-connections GET HTTP: enforces auth/roles/tenant isolation, returns organizationId + explicit provider without secrets, and supports empty list", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Social Readiness A", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Social Readiness B", timezone: "UTC" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, adminA, editorA, creatorA, clientA, ownerB] =
    await Promise.all([
      actor(orgA.id, "OWNER"),
      actor(orgA.id, "ADMIN"),
      actor(orgA.id, "EDITOR"),
      actor(orgA.id, "CREATOR"),
      actor(orgA.id, "CLIENT"),
      actor(orgB.id, "OWNER"),
    ]);
  userIds.push(
    ownerA.id,
    adminA.id,
    editorA.id,
    creatorA.id,
    clientA.id,
    ownerB.id,
  );

  const routeA = `/workspaces/${orgA.id}/social-connections`;
  const routeB = `/workspaces/${orgB.id}/social-connections`;

  // Empty list contract
  const emptyRes = await ownerA.call(routeA);
  assert.equal(emptyRes.status, 200);
  assert.deepEqual(emptyRes.body, []);
  assert.deepEqual(parseSocialConnections(emptyRes.body, orgA.id), []);

  // Auth, role restriction, and cross-tenant isolation
  assert.equal((await fetch(`${base}${routeA}`)).status, 401);
  assert.equal((await clientA.call(routeA)).status, 403);
  assert.equal((await ownerB.call(routeA)).status, 404);

  const key = randomBytes(32).toString("base64");
  const identityA = {
    organizationId: orgA.id,
    provider: "YOUTUBE" as const,
    externalAccountId: "UC-READINESS-A",
  };
  const identityB = {
    organizationId: orgB.id,
    provider: "YOUTUBE" as const,
    externalAccountId: "UC-READINESS-B",
  };

  await db.socialConnection.create({
    data: {
      ...identityA,
      accountLabel: "Workspace A Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: encryptSocialToken(
        "synthetic-secret-token-a",
        identityA,
        key,
      ),
      refreshTokenCiphertext: encryptSocialToken(
        "synthetic-refresh-token-a",
        identityA,
        key,
      ),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
      refreshTokenExpiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await db.socialConnection.create({
    data: {
      ...identityB,
      accountLabel: "Workspace B Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: encryptSocialToken(
        "synthetic-secret-token-b",
        identityB,
        key,
      ),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    },
  });

  // Authorized writer roles receive exact organizationId + explicit provider without secrets
  for (const member of [ownerA, adminA, editorA, creatorA]) {
    const res = await member.call(routeA);
    assert.equal(res.status, 200);
    assert.equal(Array.isArray(res.body), true);
    assert.equal(res.body.length, 1);
    const row = res.body[0];
    assert.equal(row.organizationId, orgA.id);
    assert.equal(row.provider, "YOUTUBE");
    assert.equal(row.externalAccountId, identityA.externalAccountId);
    assert.equal(row.accountLabel, "Workspace A Channel");
    assert.ok(Array.isArray(row.scopes));
    assert.ok(typeof row.createdAt === "string");

    const parsedSocial = parseSocialConnections(res.body, orgA.id);
    const parsedYt = parseChannelList(res.body, orgA.id);
    assert.deepEqual(parsedSocial, parsedYt);
    assert.throws(() => parseSocialConnections(res.body, orgB.id));
    assert.throws(() => parseChannelList(res.body, orgB.id));

    const serialized = JSON.stringify(res.body);
    for (const secret of [
      "Ciphertext",
      "synthetic-secret-token-a",
      "synthetic-refresh-token-a",
      "Workspace B Channel",
      identityB.externalAccountId,
    ]) {
      assert.ok(!serialized.includes(secret), `Leaked ${secret}`);
    }
  }

  // Tenant B receives only its own channel
  const resB = await ownerB.call(routeB);
  assert.equal(resB.status, 200);
  assert.equal(resB.body.length, 1);
  assert.equal(resB.body[0].organizationId, orgB.id);
  assert.equal(resB.body[0].externalAccountId, identityB.externalAccountId);
});
