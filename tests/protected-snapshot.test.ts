import { test } from "node:test";
import assert from "node:assert/strict";
import { readProtectedSnapshot } from "../apps/web/app/protected-snapshot";

for (const status of [401, 403, 404]) {
  test(
    "protected reads prioritize a delayed " +
      status +
      " over a temporary failure",
    async () => {
      const denial = Object.assign(new Error("denied"), { status });
      const result = readProtectedSnapshot([
        Promise.reject(new Error("temporary")),
        Promise.resolve().then(() => {
          throw denial;
        }),
      ]);
      await assert.rejects(result, (e) => e === denial);
    },
  );
}
test("access loss does not wait for a stalled sibling", async () => {
  const denial = { status: 403 };
  await assert.rejects(
    readProtectedSnapshot([new Promise(() => {}), Promise.reject(denial)]),
    (e) => e === denial,
  );
});
test("protected reads retain request order and propagate ordinary errors", async () => {
  assert.deepEqual(
    await readProtectedSnapshot([Promise.resolve(0), Promise.resolve(null)]),
    [0, null],
  );
  const temporary = new Error("temporary");
  await assert.rejects(
    readProtectedSnapshot([Promise.resolve(1), Promise.reject(temporary)]),
    (e) => e === temporary,
  );
});
