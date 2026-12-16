import "../support/isolated";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { queryWorkspaceResearchExplorer } from "../../apps/api/src/research-explorer";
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

test("RESEARCH-01K HTTP: preserves /research 100-cap, paginates >100 equal-timestamp records cleanly, filters before pagination, and isolates tenants/cursors", async () => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: "Explorer Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Explorer Org B" },
  });
  orgIds.push(orgA.id, orgB.id);

  const [ownerA, analystA, clientA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgA.id, "ANALYST"),
    actor(orgA.id, "CLIENT"),
    actor(orgB.id, "OWNER"),
  ]);
  userIds.push(ownerA.id, analystA.id, clientA.id, ownerB.id);

  const explorerA = `/workspaces/${orgA.id}/research/explorer`;
  const explorerB = `/workspaces/${orgB.id}/research/explorer`;

  // Auth, tenant, and strict query parameter validation
  assert.equal((await fetch(`${base}${explorerA}`)).status, 401);
  assert.equal((await ownerB.call(explorerA)).status, 404);
  for (const qs of [
    "take=0",
    "take=51",
    "cursor=invalid-uuid",
    "observedFrom=2026-02-30",
    "observedFrom=2026-12-15&observedTo=2026-12-01",
    "category=INVALID",
    "unknown=1",
  ]) {
    assert.equal((await ownerA.call(`${explorerA}?${qs}`)).status, 400, qs);
  }

  const recentStamp = new Date(Date.now() - 2 * 3600 * 1000);
  const equalUpdatedAt = new Date("2026-12-15T10:00:00.000Z");
  const olderTargetObservedAt = new Date(Date.now() - 5 * 86400000);
  const oldUpdatedAt = new Date("2026-12-01T10:00:00.000Z");

  // Seed 110 recent INDUSTRY records in Org A with identical updatedAt timestamps
  await db.researchRecord.createMany({
    data: Array.from({ length: 110 }, (_, idx) => ({
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: `Equal Timestamp Noise ${String(idx).padStart(3, "0")}`,
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Recent noise item sharing exact timestamp",
      sourceUrl: "https://example.org/noise",
      sourceLabel: "Noise Source",
      observedAt: recentStamp,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
      updatedAt: equalUpdatedAt,
    })),
  });

  // Seed 15 older matching SEARCH records beyond position 110 (smaller updatedAt)
  await db.researchRecord.createMany({
    data: Array.from({ length: 15 }, (_, idx) => ({
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: `Older Matching Search ${String(idx).padStart(2, "0")}`,
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Older matching search item past first 100",
      sourceUrl: "https://example.org/search-older",
      sourceLabel: "Search Older Publication",
      observedAt: olderTargetObservedAt,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentStamp,
      reviewedBy: ownerA.id,
      reviewNote: "Reviewed older matching search item",
      updatedAt: oldUpdatedAt,
    })),
  });

  // Also seed 2 missing-observedAt records matching Search/India/Hindi to verify date filtering
  await db.researchRecord.createMany({
    data: Array.from({ length: 2 }, (_, idx) => ({
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: `Missing Date Search ${idx}`,
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Missing observation timestamp",
      sourceUrl: null,
      sourceLabel: null,
      observedAt: null,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
      updatedAt: oldUpdatedAt,
    })),
  });

  // Seed 1 stale ACCEPTED record beyond position 110
  const stalePast35Days = new Date(Date.now() - 35 * 86400000);
  await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      title: "Older Stale Evidence",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "35-day-old item beyond first 100",
      sourceUrl: "https://example.org/stale-older",
      sourceLabel: "Stale Source",
      observedAt: stalePast35Days,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentStamp,
      reviewedBy: ownerA.id,
      reviewNote: "Approved before aging",
      updatedAt: oldUpdatedAt,
    },
  });

  // Seed Org B record for cross-tenant isolation & foreign cursor negative test
  const foreignRecord = await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      title: "Tenant B Secret Research",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "SECRET_ORG_B_ONLY_TEXT",
      sourceUrl: "https://example.org/org-b",
      sourceLabel: "Org B Source",
      observedAt: olderTargetObservedAt,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentStamp,
      reviewedBy: ownerB.id,
      reviewNote: "Org B only",
    },
  });

  // 1. Existing GET /research contract preserved at max 100 records
  const legacyList = await ownerA.call(`/workspaces/${orgA.id}/research`);
  assert.equal(legacyList.status, 200);
  assert.equal(legacyList.body.items.length, 100);
  assert.equal(
    legacyList.body.items.some((r: { title: string }) =>
      r.title.startsWith("Older Matching Search"),
    ),
    false,
  );

  // 2. Explorer paginates ALL 128 Org A records across deterministic pages with equal updatedAt
  const seenIds = new Set<string>();
  const collectedTitles: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const qs = `?take=25${cursor ? `&cursor=${cursor}` : ""}`;
    const res = await analystA.call(`${explorerA}${qs}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.totalWorkspaceRecords, 128);
    assert.equal(res.body.exactTotalMatching, 128);
    pages += 1;
    for (const item of res.body.items) {
      assert.equal(item.organizationId, orgA.id);
      assert.ok(!seenIds.has(item.id), `Duplicate row across page: ${item.id}`);
      seenIds.add(item.id);
      collectedTitles.push(item.title);
    }
    cursor = res.body.nextCursor;
    if (res.body.hasMore) assert.ok(cursor);
    else assert.equal(cursor, null);
  } while (cursor && pages < 10);

  assert.equal(seenIds.size, 128);
  assert.equal(pages, 6);
  assert.ok(!collectedTitles.includes(foreignRecord.title));

  // 3. Filters apply BEFORE pagination: finds all 15 older matching records past #110 cleanly
  const fromStr = new Date(Date.now() - 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  const toStr = new Date().toISOString().slice(0, 10);
  const filteredRes = await clientA.call(
    `${explorerA}?category=SEARCH&reviewStatus=ACCEPTED&freshness=CURRENT&market=india&language=HINDI&observedFrom=${fromStr}&observedTo=${toStr}&take=10`,
  );
  assert.equal(filteredRes.status, 200);
  assert.equal(filteredRes.body.items.length, 10);
  assert.equal(filteredRes.body.hasMore, true);
  assert.ok(filteredRes.body.nextCursor);
  assert.equal(filteredRes.body.observedDateFilterApplied, true);

  const filteredPage2 = await clientA.call(
    `${explorerA}?category=SEARCH&reviewStatus=ACCEPTED&freshness=CURRENT&market=india&language=HINDI&observedFrom=${fromStr}&observedTo=${toStr}&take=10&cursor=${filteredRes.body.nextCursor}`,
  );
  assert.equal(filteredPage2.status, 200);
  assert.equal(filteredPage2.body.items.length, 5);
  assert.equal(filteredPage2.body.hasMore, false);
  const combinedFilteredIds = new Set([
    ...filteredRes.body.items.map((x: { id: string }) => x.id),
    ...filteredPage2.body.items.map((x: { id: string }) => x.id),
  ]);
  assert.equal(combinedFilteredIds.size, 15);

  // 4. Stale freshness filter scans past 110 recent CURRENT items cleanly to find 1 STALE record
  const staleRes = await ownerA.call(`${explorerA}?freshness=STALE&take=10`);
  assert.equal(staleRes.status, 200);
  assert.equal(staleRes.body.items.length, 1);
  assert.equal(staleRes.body.items[0].title, "Older Stale Evidence");
  assert.equal(staleRes.body.hasMore, false);

  // 5. Missing freshness filter isolates records missing observation timestamps/sources
  const missingRes = await ownerA.call(
    `${explorerA}?freshness=MISSING&take=10`,
  );
  assert.equal(missingRes.status, 200);
  assert.equal(missingRes.body.items.length, 2);

  // 6. Foreign-workspace cursor and nonexistent UUID cursor fail closed with 400
  assert.equal(
    (await ownerA.call(`${explorerA}?cursor=${foreignRecord.id}`)).status,
    400,
  );
  assert.equal(
    (await ownerA.call(`${explorerA}?cursor=${randomUUID()}`)).status,
    400,
  );
  assert.equal(
    (
      await ownerA.call(
        `${explorerA}?category=AUDIENCE&cursor=${filteredRes.body.items[0].id}`,
      )
    ).status,
    400,
  );

  // 7. Tenant B explorer sees strictly its own 1 record
  const bRes = await ownerB.call(explorerB);
  assert.equal(bRes.status, 200);
  assert.equal(bRes.body.items.length, 1);
  assert.equal(bRes.body.items[0].id, foreignRecord.id);

  // 8. Exact scan-cap exhaustion vs >scanLimit cursor continuation under freshness filtering
  const capOrg = await db.organization.create({
    data: { name: "Explorer Scan Cap Org" },
  });
  orgIds.push(capOrg.id);
  const capOwner = await actor(capOrg.id, "OWNER");
  userIds.push(capOwner.id);
  const capNow = new Date();
  for (let i = 0; i < 4; i++) {
    await db.researchRecord.create({
      data: {
        organizationId: capOrg.id,
        createdBy: capOwner.id,
        title: `Cap Boundary ${i}`,
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Boundary check row.",
        sourceUrl: `https://example.org/cap-${i}`,
        sourceLabel: `Cap ${i}`,
        observedAt: new Date(capNow.getTime() - (i === 3 ? 45 : 2) * 86400000),
        updatedAt: new Date(capNow.getTime() - i * 60000),
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: capNow,
        reviewedBy: capOwner.id,
        reviewNote: "Boundary check.",
      },
    });
  }
  const exactCapPage = await queryWorkspaceResearchExplorer(
    db,
    capOrg.id,
    { freshness: "STALE", take: 5 },
    capNow,
    4,
  );
  assert.equal(exactCapPage.scannedCount, 4);
  assert.equal(exactCapPage.scanWindowTruncated, false);
  assert.equal(exactCapPage.hasMore, false);
  assert.equal(exactCapPage.nextCursor, null);
  assert.equal(exactCapPage.items.length, 1);

  const smallerCapPage1 = await queryWorkspaceResearchExplorer(
    db,
    capOrg.id,
    { freshness: "STALE", take: 5 },
    capNow,
    3,
  );
  assert.equal(smallerCapPage1.scannedCount, 3);
  assert.equal(smallerCapPage1.scanWindowTruncated, true);
  assert.equal(smallerCapPage1.hasMore, true);
  assert.ok(smallerCapPage1.nextCursor);
  assert.equal(smallerCapPage1.items.length, 0);

  const smallerCapPage2 = await queryWorkspaceResearchExplorer(
    db,
    capOrg.id,
    { freshness: "STALE", take: 5, cursor: smallerCapPage1.nextCursor },
    capNow,
    3,
  );
  assert.equal(smallerCapPage2.scanWindowTruncated, false);
  assert.equal(smallerCapPage2.hasMore, false);
  assert.equal(smallerCapPage2.nextCursor, null);
  assert.equal(smallerCapPage2.items.length, 1);
});
