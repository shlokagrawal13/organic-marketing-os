import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { createHash } from "node:crypto";

const password = "Verification-only password 123";
after(async () => {
  await db.$disconnect();
});
test("personal export verifies credentials, isolates accounts and records account-only metadata without a workspace", async () => {
  await resetFixtureRateBudget();
  const a = await actor(null),
    b = await actor(null);
  const request = (
    headers: Record<string, string>,
    body: unknown = { currentPassword: password },
    query = "",
  ) =>
    fetch(base + "/auth/personal-export" + query, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    assert.equal(
      (await request({ "X-Requested-With": "MarketingOS" })).status,
      401,
    );
    assert.equal((await request(a.headers)).status, 403);
    await db.user.updateMany({
      where: { id: { in: [a.id, b.id] } },
      data: { verifiedAt: new Date() },
    });
    assert.equal(
      (await request(a.headers, { currentPassword: password, userId: b.id }))
        .status,
      400,
    );
    assert.equal(
      (await request(a.headers, undefined, "?organizationId=foreign")).status,
      400,
    );
    assert.equal(
      (await request(b.headers, { currentPassword: "wrong" })).status,
      403,
    );
    assert.equal(
      await db.accountExportEvent.count({ where: { userId: b.id } }),
      0,
    );
    const result = await request(a.headers);
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    const body = await result.text();
    const lines = body.trimEnd().split("\n");
    assert.equal(lines.length, 3);
    const [manifest, account, end] = lines.map((l) => JSON.parse(l));
    assert.equal(manifest.data.userId, a.id);
    assert.equal(account.data.id, a.id);
    assert.deepEqual(Object.keys(account.data).sort(), [
      "createdAt",
      "email",
      "id",
      "name",
      "verifiedAt",
    ]);
    assert.equal(body.includes(b.id), false);
    assert.equal(body.includes(password), false);
    assert.equal(end.data.counts.membership, 0);
    assert.equal(
      end.data.sha256,
      createHash("sha256")
        .update(lines.slice(0, -1).join("\n") + "\n")
        .digest("hex"),
    );
    assert.equal((await request(a.headers)).status, 429);
    assert.equal(
      await db.accountExportEvent.count({ where: { userId: a.id } }),
      1,
    );
    assert.equal(await db.auditLog.count({ where: { actorId: a.id } }), 0);
    await db.session.deleteMany({ where: { userId: a.id } });
    assert.equal((await request(a.headers)).status, 401);
  } finally {
    await db.user.deleteMany({ where: { id: { in: [a.id, b.id] } } });
  }
});
