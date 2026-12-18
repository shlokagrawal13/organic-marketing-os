import { parseSearchPage } from "../apps/web/app/search-page";
import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  workspaceSearchQuery,
  workspaceSearchSql,
} from "../apps/api/src/search-query";
import { searchCapabilitiesSchema } from "../packages/core/analytics";

test("workspace search accepts bounded plain text and rejects unbounded or forged filters", () => {
  assert.equal(
    workspaceSearchQuery.parse({ q: "  नमस्ते launch  " }).q,
    "नमस्ते launch",
  );
  for (const input of [
    { q: " " },
    { q: "x" },
    { q: "x".repeat(201) },
    { q: "launch", take: 51 },
    { q: "launch", skip: 1001 },
    { q: "launch", skip: -1 },
    { q: "launch", kind: "users" },
    { q: "launch", includeArchived: "yes" },
    { q: "launch", organizationId: "other" },
  ])
    assert.equal(workspaceSearchQuery.safeParse(input).success, false);
});
test("search SQL binds malicious input and tenant identifiers without interpolating them", () => {
  const q = "'); DROP TABLE secret; --";
  const sql = workspaceSearchSql(
    "tenant-marker",
    workspaceSearchQuery.parse({ q }),
  );
  assert.equal(sql.text.includes(q), false);
  assert.equal(sql.text.includes("tenant-marker"), false);
  assert.equal(
    sql.values.filter((value) => value === "tenant-marker").length,
    5,
  );
  assert.ok(sql.values.includes(q));
  assert.ok(sql.text.includes("plainto_tsquery"));
});

test("publication search uses frozen text with null defaults and excludes internal snapshot fields", () => {
  const input = workspaceSearchQuery.parse({
    q: "saved title",
    kind: "publication",
  });
  assert.equal(input.kind, "publication");
  const sql = workspaceSearchSql("tenant", input);
  assert.ok(sql.text.includes('FROM "PublicationIntent", needle'));
  for (const field of ["title", "body", "hook"])
    assert.ok(sql.text.includes(`coalesce(snapshot->>'${field}', '')`));
  for (const field of [
    "requestHash",
    "requestKey",
    "claimReview",
    "uploadSessionCiphertext",
    "accessTokenCiphertext",
  ])
    assert.equal(sql.text.includes(field), false);
});

test("search matches reject wrong filters, unsafe targets and unexpected fields", () => {
  const item = {
    kind: "content",
    id: randomUUID(),
    status: "DRAFT",
    archived: false,
    title: "😀".repeat(240),
    summary: "",
    updatedAt: new Date().toISOString(),
  };
  const parse = (change: object, kind = "all", archived = false) =>
    parseSearchPage(
      { items: [{ ...item, ...change }], nextSkip: null, truncated: false },
      0,
      kind,
      archived,
    );
  assert.ok(parse({}));
  assert.ok(parse({ status: "ARCHIVED", archived: true }, "content", true));
  assert.equal(parse({}, "asset"), null);
  for (const change of [
    { id: "../private" },
    { kind: "unknown" },
    { status: null },
    { title: item.title + "x" },
    { storageKey: "private" },
    { archived: true, status: "ARCHIVED" },
    { status: "ARCHIVED" },
  ])
    assert.equal(parse(change), null);
});
test("search pagination rejects duplicate targets, cursor loops and premature truncation", () => {
  const items = Array.from({ length: 20 }, () => ({
    kind: "campaign",
    id: randomUUID(),
    status: "CAMPAIGN",
    archived: false,
    title: "",
    summary: "",
    updatedAt: new Date().toISOString(),
  }));
  const parse = (
    skip: number,
    nextSkip: number | null,
    truncated = false,
    rows = items,
  ) =>
    parseSearchPage({ items: rows, nextSkip, truncated }, skip, "all", false);
  assert.ok(parse(980, 1000));
  assert.ok(parse(1000, null, true));
  assert.equal(parse(20, 20), null);
  assert.equal(parse(0, null, true), null);
  assert.equal(parse(0, 20, false, items.slice(1)), null);
  assert.equal(parse(0, null, false, [items[0], items[0]]), null);
  assert.equal(parse(0, null, false, [...items, items[0]]), null);
});

test("filtered search SQL references only the requested table with tenant and text parameters", () => {
  const tables = {
    content: "ContentItem",
    asset: "Asset",
    campaign: "Campaign",
    publication: "PublicationIntent",
    research: "ResearchRecord",
  };
  for (const [kind, table] of Object.entries(tables)) {
    const query = workspaceSearchQuery.parse({ q: "query-marker", kind });
    const sql = workspaceSearchSql("tenant-marker", query);
    assert.deepEqual(
      [...sql.text.matchAll(/FROM "([a-zA-Z]+)", needle/g)].map((m) => m[1]),
      [table],
    );
    assert.equal(sql.text.includes("UNION ALL"), false);
    assert.equal(sql.values.filter((v) => v === "tenant-marker").length, 1);
    assert.ok(sql.values.includes("query-marker"));
    assert.doesNotMatch(sql.text, /query-marker|tenant-marker/);
  }
});

test("searchCapabilitiesSchema validates strict boolean capability flag", () => {
  assert.deepEqual(
    searchCapabilitiesSchema.parse({ canViewCampaignAnalytics: true }),
    { canViewCampaignAnalytics: true },
  );
  assert.deepEqual(
    searchCapabilitiesSchema.parse({ canViewCampaignAnalytics: false }),
    { canViewCampaignAnalytics: false },
  );
  for (const invalid of [
    {},
    { canViewCampaignAnalytics: "true" },
    { canViewCampaignAnalytics: true, role: "OWNER" },
  ]) {
    assert.equal(searchCapabilitiesSchema.safeParse(invalid).success, false);
  }
});
