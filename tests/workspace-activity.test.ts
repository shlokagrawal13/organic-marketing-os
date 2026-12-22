import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWorkspaceActivity } from "../apps/web/app/workspace-activity";
const base = "/workspaces/alpha";
const row = {
  id: "one",
  organizationId: "alpha",
  createdAt: "2026-12-23T12:00:00.000Z",
  action: "brand.saved",
};
test("Activity keeps only summary fields without altering its input", () => {
  const source = {
    ...row,
    actorId: "actor",
    entityId: "entity",
    detail: { revision: 4, prompt: "private" },
  };
  assert.deepEqual(parseWorkspaceActivity([source], base), [
    { ...row, detail: { revision: 4 } },
  ]);
  assert.equal(source.detail.prompt, "private");
});
test("Activity rejects a whole mixed, duplicate or malformed page", () => {
  for (const value of [
    null,
    {},
    [row, row],
    [row, { ...row, id: "two", organizationId: "beta" }],
    [{ ...row, organizationId: undefined }],
    [{ ...row, createdAt: "invalid" }],
    [{ ...row, action: null }],
    [{ ...row, detail: { revision: {} } }],
  ]) {
    assert.throws(
      () => parseWorkspaceActivity(value, base),
      /Invalid workspace activity/,
    );
  }
});
test("Activity accepts empty or full pages but rejects excess rows", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...row,
    id: String(i),
  }));
  assert.deepEqual(parseWorkspaceActivity([], base), []);
  assert.deepEqual(parseWorkspaceActivity(rows, base), rows);
  assert.throws(() => parseWorkspaceActivity([...rows, row], base));
});
