import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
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

test("RESEARCH-01M HTTP: compares authorized reviewed subjects side-by-side, exposes missing fields, separates facts/interpretation, and isolates unauthorized/unreviewed/stale records", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Competitor Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Competitor Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const endpointA = `/workspaces/${orgA.id}/research/competitor-comparison`;

  assert.equal((await fetch(`${base}${endpointA}`)).status, 401);
  assert.equal((await ownerB.call(endpointA)).status, 404);
  for (const qs of [
    "observedFrom=2026-02-30",
    "observedFrom=2026-12-15&observedTo=2026-12-01",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${endpointA}?${qs}`)).status, 400, qs);
  }

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 40 * 86400000);

  const rows = [
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Rival One Interactive Docs",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Recorded public docs tour structure.",
      insight: {
        kind: "COMPETITOR",
        subject: "Rival One",
        contentTheme: "Setup workflows",
        format: "Interactive tour",
        positioning: "Hands-on quickstart guides.",
        opportunity: "Show live tenant isolation steps.",
        differentiation: "Prove multi-tenant boundaries with concrete checks.",
        assumptions: "Analyst inspection of public docs.",
      },
      sourceUrl: "https://example.org/rival-one",
      sourceLabel: "Rival One Docs",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified public docs.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Rival Two Video Guide",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Recorded 3-minute walkthrough summary.",
      insight: {
        kind: "COMPETITOR",
        subject: "Rival Two",
        contentTheme: "Setup workflows",
        format: "Video guide",
        positioning: "Fast video overview.",
        opportunity: "Provide accessible transcripts and tables.",
        differentiation: "Keyboard-navigable interactive checklist.",
        assumptions: "Analyst review of product docs.",
      },
      sourceUrl: "https://example.org/rival-two",
      sourceLabel: "Rival Two Video",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified source.",
    },
    // Accepted legacy record missing structured insight
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Legacy Accepted Rival",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Legacy summary without structured JSON.",
      sourceUrl: "https://example.org/legacy-rival",
      sourceLabel: "Legacy Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Accepted before structured schema.",
    },
    // Incomplete source record even if reviewed -> isolated into unauthorizedOrIncomplete
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Incomplete Rival Evidence Note",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Missing HTTPS source URL.",
      sourceUrl: null,
      sourceLabel: null,
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Needs source URL.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Unreviewed Rival Draft",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Pending reviewer signoff.",
      sourceUrl: "https://example.org/unrev",
      sourceLabel: "Unrev Src",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Historical Rival Context",
      category: "COMPETITOR",
      temporalScope: "HISTORICAL",
      summary: "Archived competitor messaging.",
      sourceUrl: "https://example.org/hist",
      sourceLabel: "Archive",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Archive only.",
    },
    {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Stale 40-day Rival Observation",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Older than 30 days.",
      sourceUrl: "https://example.org/stale",
      sourceLabel: "Old Page",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: oldObs,
      reviewedBy: ownerA.id,
      reviewNote: "Older verification.",
    },
    // Foreign tenant record that must stay invisible
    {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "Foreign Secret Competitor",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Org B confidential comparison.",
      sourceUrl: "https://example.org/org-b",
      sourceLabel: "Org B",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerB.id,
      reviewNote: "Org B.",
    },
  ];
  for (const data of rows) {
    await db.researchRecord.create({ data });
  }

  const res = await clientA.call(`${endpointA}?market=us`);
  assert.equal(res.status, 200);
  const body = res.body as Record<string, any>;

  assert.equal(body.summary.comparableObservationCount, 3);
  assert.equal(body.summary.subjectCount, 3);
  assert.equal(body.summary.comparableRecordsWithMissingFields, 1);
  assert.equal(body.summary.isolatedCount, 4);
  assert.equal(body.isolated.unauthorizedOrIncomplete.length, 1);
  assert.equal(body.isolated.unreviewedOrRejected.length, 1);
  assert.equal(body.isolated.historical.length, 1);
  assert.equal(body.isolated.staleOrExpired.length, 1);
  assert.equal(
    JSON.stringify(body).includes("Foreign Secret Competitor"),
    false,
  );

  // Subject filter via analyst role
  const filteredRes = await analystA.call(`${endpointA}?subject=Rival%20One`);
  assert.equal(filteredRes.status, 200);
  const filteredBody = filteredRes.body as Record<string, any>;
  assert.equal(filteredBody.summary.comparableObservationCount, 1);
  assert.equal(filteredBody.subjects[0].subjectLabel, "Rival One");
});
