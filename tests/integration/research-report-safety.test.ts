import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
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

test("research citations and quality interactive endpoints bind organizationId without adding it to file exports or breaking tenant/404 semantics", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Report Safety HTTP Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Report Safety HTTP Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const recentObs = new Date(Date.now() - 86400000);
  await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Scoped Org A Evidence",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Synthetic manual observation.",
      sourceUrl: "https://safety.example.org/org-a",
      sourceLabel: "Safety Org A",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: analystA.id,
      reviewNote: "ok",
    },
  });

  const citationsUrl = `/workspaces/${orgA.id}/research/citations`;
  const qualityUrl = `/workspaces/${orgA.id}/research/quality-assessment`;
  const missingJobId = randomUUID();

  // Interactive endpoints enforce auth/tenant and return authorized organizationId
  assert.equal((await fetch(`${base}${citationsUrl}`)).status, 401);
  assert.equal((await fetch(`${base}${qualityUrl}`)).status, 401);
  assert.equal((await ownerB.call(citationsUrl)).status, 404);
  assert.equal((await ownerB.call(qualityUrl)).status, 404);

  const citRes = await analystA.call(citationsUrl);
  assert.equal(citRes.status, 200);
  const citBody = citRes.body as Record<string, unknown>;
  assert.equal(citBody.readOnly, true);
  assert.equal(citBody.organizationId, orgA.id);
  assert.deepEqual(findForbiddenStrategyLineageFields(citBody), []);

  const qualRes = await clientA.call(qualityUrl);
  assert.equal(qualRes.status, 200);
  const qualBody = qualRes.body as Record<string, unknown>;
  assert.equal(qualBody.readOnly, true);
  assert.equal(qualBody.organizationId, orgA.id);
  assert.deepEqual(findForbiddenStrategyLineageFields(qualBody), []);

  // Missing lineage returns 404 distinct from workspace access
  assert.equal(
    (
      await ownerA.call(
        `/workspaces/${orgA.id}/research/strategy-lineage/${missingJobId}`,
      )
    ).status,
    404,
  );

  // Foreign strategy job cannot be inspected via orgA lineage route
  const foreignJob = await db.aIJob.create({
    data: {
      id: randomUUID(),
      organizationId: orgB.id,
      actorId: ownerB.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      input: { prompt: "Foreign job" },
      output: {},
    },
  });
  assert.equal(
    (
      await ownerA.call(
        `/workspaces/${orgA.id}/research/strategy-lineage/${foreignJob.id}`,
      )
    ).status,
    404,
  );

  // File exports MUST NOT introduce organizationId
  const jsonExportRes = await fetch(
    `${base}/workspaces/${orgA.id}/research/report/export?format=json`,
    { headers: { cookie: ownerA.headers.cookie } },
  );
  assert.equal(jsonExportRes.status, 200);
  const exportJson = (await jsonExportRes.json()) as Record<string, unknown>;
  assert.equal("organizationId" in exportJson, false);

  const csvExportRes = await fetch(
    `${base}/workspaces/${orgA.id}/research/report/export?format=csv`,
    { headers: { cookie: ownerA.headers.cookie } },
  );
  assert.equal(csvExportRes.status, 200);
  const csvText = await csvExportRes.text();
  assert.equal(csvText.includes(orgA.id), false);
});
