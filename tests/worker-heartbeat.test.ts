import { test } from "node:test";
import assert from "node:assert/strict";
import { AIController } from "../dist/apps/api/src/ai";
import { OperationsController } from "../dist/apps/api/src/operations";
import { isWorkerHeartbeatFresh } from "../packages/core/platform-operations";

test("worker timestamps honor the shared TTL and clock skew boundary", () => {
  const now = Date.parse("2026-12-27T00:00:00Z");
  for (const [delta, alive] of [
    [-30000, false],
    [-29999, true],
    [60000, true],
    [60001, false],
  ] as const)
    assert.equal(isWorkerHeartbeatFresh(String(now + delta), now).alive, alive);
});

test("AI and operations reject malformed or implausible worker timestamps", async () => {
  const counters = {
    groupBy: async () => [],
    aggregate: async () => ({ _sum: {}, _count: 0 }),
  };
  const db = {
    $queryRaw: async () => [],
    asset: counters,
    renderJob: counters,
    renderSegment: counters,
    aIJob: counters,
    mediaGeneration: counters,
    creditAccount: { findUnique: async () => null },
    aIUsage: { findMany: async () => [] },
  };
  const req = { organizationId: "fixture" } as any;
  for (const [stamp, expected] of [
    [String(Date.now() + 3600000), false],
    ["1e100", false],
    [String(Date.now()), true],
  ] as const) {
    const cache = {
      client: { ping: async () => "PONG", get: async () => stamp },
    };
    const status = await new OperationsController(
      db as any,
      cache as any,
      { ready: async () => true } as any,
    ).status(req);
    assert.deepEqual(
      status.services.slice(3).map((row) => row.ready),
      [expected, expected, expected],
    );
    assert.equal(
      (await new AIController(db as any, cache as any).status(req))
        .workerActive,
      expected,
    );
  }
});
