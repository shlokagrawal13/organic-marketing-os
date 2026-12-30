import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { actor, db, draft, scene } from "../support/http";
const orgs: string[] = [],
  users: string[] = [];
after(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});
test("content review checks the current workspace brand without returning private rules or changing approval requirements", async () => {
  const setup = async (avoid: string) => {
    const org = await db.organization.create({
      data: { name: "Brand copy QA" },
    });
    orgs.push(org.id);
    const owner = await actor(org.id);
    users.push(owner.id);
    const root = "/workspaces/" + org.id;
    const save = (revision: number, words: string) =>
      owner.call(root + "/brand", "PUT", {
        profile: { name: "Brand QA" },
        creativeDna: { avoid: words },
        revision,
      });
    assert.equal((await save(0, avoid)).status, 200);
    const item = await owner.call(root + "/content", "POST", {
      ...draft,
      format: "Video",
      scenes: [
        { ...scene, captionCues: [{ start: 0, end: 1, text: "Flash sale" }] },
      ],
    });
    assert.equal(item.status, 201);
    return { owner, save, path: root + "/content/" + item.body.id };
  };
  const a = await setup("flash SALE;PRIVATE_BRAND_SENTINEL"),
    b = await setup("Other");
  const detail = await a.owner.call(a.path);
  assert.equal(detail.status, 200);
  const warned = (data: any) =>
    data.quality.checks.some(
      (c: any) =>
        c.severity === "warning" &&
        c.label.includes("scene 1, timed caption 1"),
    );
  assert.equal(warned(detail.body), true);
  assert.equal(detail.body.quality.passed, true);
  assert.equal(
    JSON.stringify(detail.body).includes("PRIVATE_BRAND_SENTINEL"),
    false,
  );
  assert.equal(warned((await b.owner.call(b.path)).body), false);
  const denied = await b.owner.call(a.path);
  assert.equal(denied.status, 404);
  assert.equal(denied.body.error.message, "Workspace not found.");
  assert.doesNotMatch(
    JSON.stringify(denied.body),
    /Flash sale|PRIVATE_BRAND_SENTINEL|timed caption/i,
  );
  assert.equal(
    (await a.owner.call(a.path + "/review", "POST", { revision: 1 })).status,
    201,
  );
  assert.equal((await a.save(1, "Revised")).status, 200);
  const updated = await a.owner.call(a.path);
  assert.equal(warned(updated.body), false);
  assert.equal(updated.body.item.revision, 1);
});
