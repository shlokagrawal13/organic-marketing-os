import { test } from "node:test";
import assert from "node:assert/strict";
import { AssetsController } from "../dist/apps/api/src/assets";
import { GeneratedMediaController } from "../dist/apps/api/src/generated-media";

for (const worker of ["render", "media-generation"]) {
  test(
    worker + " status requires a fresh timestamp from the matching worker",
    async (t) => {
      const now = Date.UTC(2026, 11, 30);
      t.mock.method(Date, "now", () => now);
      const db = { billingSubscription: { findUnique: async () => null } };
      const store = { configured: true, ready: async () => {} };
      let value: string | null = null;
      const cache = {
        client: {
          get: async (key: string) => {
            assert.equal(key, worker + ":heartbeat");
            return value;
          },
        },
      };
      const controller =
        worker === "render" ? AssetsController : GeneratedMediaController;
      const instance = new controller(
        db as never,
        store as never,
        cache as never,
      );
      for (const [raw, expected] of [
        [null, false],
        [String(now), true],
        ["invalid", false],
        [String(now - 29_999), true],
        [String(now - 30_000), false],
        [String(now + 60_000), true],
        [String(now + 60_001), false],
      ] as const) {
        value = raw;
        const result = await instance.status({
          organizationId: "fixture",
        } as never);
        assert.equal(
          "workerOnline" in result
            ? result.workerOnline
            : result.renderWorkerOnline,
          expected,
          String(raw),
        );
      }
    },
  );
}
