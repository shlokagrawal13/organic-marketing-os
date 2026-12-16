import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { findForbiddenStrategyLineageFields } from "../../packages/core/research-lineage";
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

test("RESEARCH-01T HTTP: returns privacy-safe JSON/CSV/Markdown exports, neutralizes CSV formulas, sets Cache-Control no-store, strips PII/actor IDs, and isolates tenants", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Report Export HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Report Export HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, clientA.id, ownerB.id);

  const reportEndpoint = `/workspaces/${orgA.id}/research/report`;
  const exportEndpoint = `/workspaces/${orgA.id}/research/report/export`;

  assert.equal((await fetch(`${base}${reportEndpoint}`)).status, 401);
  assert.equal(
    (await fetch(`${base}${exportEndpoint}?format=csv`)).status,
    401,
  );
  assert.equal((await ownerB.call(reportEndpoint)).status, 404);
  assert.equal((await ownerB.call(`${exportEndpoint}?format=csv`)).status, 404);
  assert.equal(
    (await ownerA.call(`${exportEndpoint}?format=xlsx`)).status,
    400,
  );

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "=SUM(1,2) Export Row @alice_user",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "+CMD formula test lead@private.org +1 415-555-0142",
      sourceUrl:
        "https://export.example.org/profile/@demo_user?token=secret&email=demo@example.org",
      sourceLabel: "Forum Note (@mod_name)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Unreviewed Excluded When EligibleOnly",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Pending.",
      sourceUrl: "https://export.example.org/unrev",
      sourceLabel: "Pending",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "FOREIGN_EXPORT_SECRET",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Foreign.",
      sourceUrl: "https://foreign.example.org/secret",
      sourceLabel: "Foreign",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Foreign.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  // JSON preview check
  const reportRes = await clientA.call(reportEndpoint);
  assert.equal(reportRes.status, 200);
  const report = reportRes.body as any;
  assert.equal(report.executiveSummary.totalEvaluated, 2);
  assert.equal(report.executiveSummary.strategyEligibleCount, 1);
  assert.deepEqual(findForbiddenStrategyLineageFields(report), []);

  // Direct fetch for raw CSV / Markdown / JSON download headers and exact text
  const csvRes = await fetch(`${base}${exportEndpoint}?format=csv`, {
    headers: { cookie: ownerA.headers.cookie },
  });
  assert.equal(csvRes.status, 200);
  assert.equal(csvRes.headers.get("cache-control"), "private, no-store");
  assert.equal(csvRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    csvRes.headers.get("content-type")?.includes("text/csv"),
    csvRes.headers.get("content-type") ?? "",
  );
  assert.ok(csvRes.headers.get("content-disposition")?.includes("attachment;"));
  const csvBody = await csvRes.text();
  assert.ok(csvBody.includes("\"'=SUM(1,2)"));
  assert.ok(csvBody.includes("\"'+CMD"));

  const mdRes = await fetch(
    `${base}${exportEndpoint}?format=markdown&eligibleOnly=true`,
    {
      headers: { cookie: ownerA.headers.cookie },
    },
  );
  assert.equal(mdRes.status, 200);
  assert.ok(mdRes.headers.get("content-type")?.includes("text/markdown"));
  const mdBody = await mdRes.text();
  assert.equal(mdBody.includes("Unreviewed Excluded When EligibleOnly"), false);

  for (const payload of [JSON.stringify(report), csvBody, mdBody]) {
    assert.equal(payload.includes("FOREIGN_EXPORT_SECRET"), false);
    assert.equal(payload.includes("@alice_user"), false);
    assert.equal(payload.includes("@demo_user"), false);
    assert.equal(payload.includes("@mod_name"), false);
    assert.equal(payload.includes("lead@private.org"), false);
    assert.equal(payload.includes("demo@example.org"), false);
    assert.equal(payload.includes("token=secret"), false);
    assert.equal(payload.includes("555-0142"), false);
    assert.equal(payload.includes(ownerA.id), false);
  }
});
