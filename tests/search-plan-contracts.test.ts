import test from "node:test";
import assert from "node:assert/strict";
import {
  workspaceSearchQuery,
  workspaceSearchSql,
} from "../apps/api/src/search-query";

test("workspaceSearchSql binds pagination, filters, and text without interpolating user markers", () => {
  const orgId = "org-contract-marker";
  const q = "aurora launch";
  const sql = workspaceSearchSql(
    orgId,
    workspaceSearchQuery.parse({
      q,
      kind: "content",
      includeArchived: "true",
      from: "2026-12-01",
      to: "2026-12-05",
      status: "APPROVED",
      sort: "newest",
      skip: 40,
      take: 15,
    }),
  );

  assert.equal(sql.text.includes(orgId), false);
  assert.equal(sql.text.includes(q), false);
  assert.equal(sql.text.includes("APPROVED"), false);
  assert.equal(sql.text.includes("2026-12-01"), false);
  assert.equal(sql.text.includes("2026-12-05"), false);
  assert.equal(sql.text.includes("LIMIT 16"), false);
  assert.equal(sql.text.includes("OFFSET 40"), false);

  assert.ok(sql.values.includes(orgId));
  assert.ok(sql.values.includes(q));
  assert.ok(sql.values.includes("APPROVED"));
  assert.ok(sql.values.includes(true));
  assert.ok(sql.values.includes(16));
  assert.ok(sql.values.includes(40));
  assert.ok(sql.text.includes("LIMIT "));
  assert.ok(sql.text.includes("OFFSET "));
});

test("workspaceSearchSql keeps deterministic tie-breaking across all sort modes", () => {
  const expected = {
    relevance: 'ORDER BY rank DESC, "updatedAt" DESC, kind ASC, id ASC',
    newest: 'ORDER BY "updatedAt" DESC, rank DESC, kind ASC, id ASC',
    oldest: 'ORDER BY "updatedAt" ASC, rank DESC, kind ASC, id ASC',
  } as const;

  for (const [sort, orderClause] of Object.entries(expected)) {
    for (const kind of [
      "all",
      "content",
      "asset",
      "campaign",
      "publication",
      "research",
    ] as const) {
      const sql = workspaceSearchSql(
        "tenant-id",
        workspaceSearchQuery.parse({ q: "tiecheck", kind, sort }),
      );
      assert.ok(
        sql.text.includes(orderClause),
        `Missing deterministic clause for kind=${kind} sort=${sort}`,
      );
    }
  }
});

test("workspaceSearchSql preserves archive guards and indexed expression contracts", () => {
  const allSql = workspaceSearchSql(
    "tenant-id",
    workspaceSearchQuery.parse({ q: "archivecheck", includeArchived: "false" }),
  );
  assert.equal(
    allSql.values.filter((v) => v === "tenant-id").length,
    5,
    "All five UNION branches must bind organizationId independently",
  );
  assert.ok(allSql.text.includes("status <> 'ARCHIVED'"));
  assert.ok(allSql.text.includes('"archivedAt" IS NULL'));
  assert.ok(
    allSql.text.includes(
      "to_tsvector('simple', title || ' ' || body || ' ' || hook) @@ needle.query",
    ),
  );
  assert.ok(
    allSql.text.includes(
      "to_tsvector('simple', name || ' ' || array_to_string(tags, ' ')) @@ needle.query",
    ),
  );
});
