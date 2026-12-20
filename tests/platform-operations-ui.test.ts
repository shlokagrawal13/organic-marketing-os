import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PLATFORM_JOB_DOMAINS,
  parsePlatformOpsJobsQuery,
  parsePlatformOpsAuditQuery,
  parsePlatformOpsWindowQuery,
} from "../packages/core/platform-operations";
import {
  routePolicySchema,
  defaults,
  estimatedCost,
  queuedTotal,
  operationsQuery,
  jobStatuses,
  parseOperations,
  auditActorPath,
  readAuditActor,
  type Filters,
  type Section,
} from "../apps/web/app/platform-operations-model";

function query(section: Section, changes: Partial<Filters>) {
  const { path } = operationsQuery(section, { ...defaults, ...changes });
  assert.ok(path);
  const url = new URL(path, "https://example.test");
  assert.equal(url.pathname, "/platform/operations/" + section);
  return Object.fromEntries(url.searchParams);
}

test("Platform operations uses inclusive UTC bounds and scopes each query to its view", () => {
  const filter = {
    start: "2024-02-29",
    end: "2024-02-29",
    organizationId: randomUUID(),
    actorId: randomUUID(),
    action: "  credits.+&status=bad  ",
    status: "FAILED",
  };
  const dates = {
    startDate: "2024-02-29T00:00:00.000Z",
    endDate: "2024-02-29T23:59:59.999Z",
  };
  assert.deepEqual(parsePlatformOpsWindowQuery(query("health", filter)), dates);
  assert.deepEqual(parsePlatformOpsJobsQuery(query("jobs", filter)), {
    ...dates,
    domain: "ai",
    take: 20,
    status: "FAILED",
    organizationId: filter.organizationId,
  });
  assert.deepEqual(parsePlatformOpsAuditQuery(query("audit", filter)), {
    ...dates,
    take: 20,
    action: filter.action.trim(),
    actorId: filter.actorId,
    organizationId: filter.organizationId,
  });
  for (const invalid of [
    { start: "2023-02-29" },
    { start: "2025-01-01", end: "2024-01-01" },
    { organizationId: "wrong" },
    { actorId: "wrong" },
  ])
    assert.ok(operationsQuery("audit", { ...defaults, ...invalid }).error);
});

test("Every queue status and stalled-only filter follows the server contract", () => {
  for (const domain of PLATFORM_JOB_DOMAINS) {
    for (const onlyStuck of [true, false]) {
      const statuses = jobStatuses(domain, onlyStuck);
      if (statuses.length === 0)
        assert.ok(
          operationsQuery("jobs", { ...defaults, domain, onlyStuck }).error,
        );
      for (const status of statuses) {
        const values = parsePlatformOpsJobsQuery(
          query("jobs", { domain, status, onlyStuck }),
        );
        assert.equal(values.domain, domain);
        assert.equal(values.status, status);
        assert.equal(Boolean(values.onlyStuck), onlyStuck);
      }
    }
  }
  assert.ok(
    operationsQuery("jobs", { ...defaults, status: "FAILED", onlyStuck: true })
      .error,
  );
});

test("Unknown and partially priced AI costs stay distinct from known zero and small amounts", () => {
  for (const [estimatedCostUsd, unpricedEvents, label] of [
    [null, 1, "Unknown"],
    [1, 1, "Unknown"],
    [0, 0, "$0.00"],
    [0.000012, 0, "$0.000012"],
  ] as const)
    assert.equal(estimatedCost({ estimatedCostUsd, unpricedEvents }), label);
});

test("Platform records drop unrequested fields and reject wrong or malformed responses", () => {
  const row = {
    id: randomUUID(),
    organizationId: randomUUID(),
    organizationName: "North",
    createdAt: new Date().toISOString(),
    status: "FAILED",
    error: "hidden",
    input: { prompt: "hidden" },
    outputKey: "hidden",
    runToken: "hidden",
  };
  const page = {
    readOnly: true,
    totalCount: 1,
    domain: "ai",
    nextCursor: null,
    items: [row],
  };
  const audit = {
    ...page,
    items: [
      {
        ...row,
        action: "member.added",
        actorId: randomUUID(),
        entityId: null,
        hasDetail: true,
        detail: { secret: "hidden" },
      },
    ],
  };
  for (const result of [
    parseOperations("jobs", "ai", page),
    parseOperations("audit", "ai", audit),
  ])
    assert.doesNotMatch(JSON.stringify(result), /hidden/);
  assert.throws(() => parseOperations("audit", "ai", audit, randomUUID()));
  assert.doesNotThrow(() =>
    parseOperations("audit", "ai", audit, audit.items[0].actorId),
  );
  assert.throws(() => parseOperations("jobs", "renders", page));
  const jobs = (changes: Partial<Filters>, anchors: string[] = []) =>
    parseOperations(
      "jobs",
      "ai",
      page,
      "",
      { ...defaults, ...changes },
      anchors,
    );
  assert.doesNotThrow(() =>
    jobs({ organizationId: row.organizationId, status: "FAILED" }),
  );
  for (const changes of [
    { organizationId: randomUUID() },
    { status: "RUNNING" },
    { onlyStuck: true },
    { end: "2000-01-01" },
  ])
    assert.throws(() => jobs(changes));
  assert.throws(() => jobs({}, [row.id]));
  assert.throws(() =>
    parseOperations("audit", "ai", audit, "", {
      ...defaults,
      action: "member_",
    }),
  );
  assert.doesNotThrow(() =>
    parseOperations("audit", "ai", audit, "", {
      ...defaults,
      action: " member. ",
    }),
  );
  assert.throws(() =>
    parseOperations("jobs", "ai", { ...page, readOnly: false }),
  );
  assert.throws(() =>
    parseOperations("jobs", "ai", { ...page, nextCursor: "bad" }),
  );
  assert.throws(() => parseOperations("health", "ai", { readOnly: true }));
});

test("audit actor lookups require exact user IDs and keep only current identity", () => {
  const id = randomUUID();
  for (const actor of [
    "",
    "service",
    "../users/" + id,
    id + "?extra",
    id + " ",
  ])
    assert.equal(auditActorPath(actor), null);
  assert.equal(auditActorPath(id), "/platform/overview/users/" + id);
  const user = {
    id,
    name: "Reviewer",
    email: "actor@example.test",
    verified: true,
  };
  const raw = {
    user: {
      ...user,
      passwordHash: "hidden",
      memberships: [{ secret: true }],
      activeSessionCount: 4,
    },
  };
  assert.deepEqual(readAuditActor(id, raw), user);
  assert.throws(() => readAuditActor(randomUUID(), raw));
  assert.throws(() =>
    readAuditActor(id, { user: { ...user, verified: "true" } }),
  );
});

test("queue totals distinguish unavailable and empty and preserve large counts", () => {
  const empty = { queued: 0, oldestCreatedAt: null };
  const busy = {
    queued: Number.MAX_SAFE_INTEGER,
    oldestCreatedAt: "2026-01-01T00:00:00Z",
  };
  assert.equal(queuedTotal(undefined), undefined);
  assert.equal(
    queuedTotal({ ai: empty, media: empty, renders: empty }),
    BigInt(0),
  );
  assert.equal(
    queuedTotal({ ai: busy, media: busy, renders: { ...busy, queued: 3 } }),
    BigInt("18014398509481985"),
  );
});

test("Route policy only accepts known tiers and distinct, nonempty plan and capability lists", () => {
  const valid = {
    qualityTier: "economy",
    allowedPlans: ["growth", "self_hosted"],
    capabilities: ["text", "json"],
  };
  assert.deepEqual(
    routePolicySchema.parse({ ...valid, inputPrice: 9, key: "private" }),
    valid,
  );
  for (const invalid of [
    { qualityTier: "secret" },
    { allowedPlans: [] },
    { allowedPlans: ["unknown"] },
    { allowedPlans: ["free", "free"] },
    { capabilities: [] },
    { capabilities: ["text", "text"] },
    { capabilities: ["other"] },
  ])
    assert.equal(
      routePolicySchema.safeParse({ ...valid, ...invalid }).success,
      false,
    );
});
