import "../support/isolated";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, base, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { findForbiddenReviewQueueFields } from "../../packages/core/analytics-review-queue";

const createdOrgIds: string[] = [];
const createdUserIds: string[] = [];

after(async () => {
  if (createdOrgIds.length > 0) {
    await db.organization.deleteMany({
      where: { id: { in: createdOrgIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await db.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  await db.$disconnect();
});

test("Review Queue HTTP API enforces RBAC, tenant isolation, campaign check, no writes, bad cursor rejection, and >100 tied pagination without duplicates", async () => {
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "RQ HTTP Alpha" },
  });
  const orgB = await db.organization.create({
    data: { name: "RQ HTTP Beta" },
  });
  createdOrgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  const admin = await actor(orgA.id, "ADMIN");
  const editor = await actor(orgA.id, "EDITOR");
  const creator = await actor(orgA.id, "CREATOR");
  const analyst = await actor(orgA.id, "ANALYST");
  const clientRole = await actor(orgA.id, "CLIENT");
  const betaOwner = await actor(orgB.id, "OWNER");
  createdUserIds.push(
    owner.id,
    admin.id,
    editor.id,
    creator.id,
    analyst.id,
    clientRole.id,
    betaOwner.id,
  );

  const campB = await db.campaign.create({
    data: {
      organizationId: orgB.id,
      name: "Beta Secret",
      goal: "Secret",
      audience: "Beta",
    },
  });

  const ep = `/workspaces/${orgA.id}/analytics/review-queue`;
  assert.equal((await fetch(`${base}${ep}`)).status, 401);
  assert.equal((await clientRole.call(ep)).status, 403);
  assert.equal((await betaOwner.call(ep)).status, 404);
  assert.equal(
    (await analyst.call(`${ep}?organizationId=${orgB.id}`)).status,
    400,
  );
  assert.equal((await analyst.call(`${ep}?cursor=bad-token`)).status, 400);
  assert.equal(
    (await analyst.call(`${ep}?campaignId=${campB.id}`)).status,
    404,
  );
  assert.equal(
    (await analyst.call(`${ep}?campaignId=${randomUUID()}`)).status,
    404,
  );

  // Seed 105 tied REVIEW items + 1 private hook/body check
  const tiedPlan = new Date("2026-12-26T08:00:00.000Z");
  await db.contentItem.createMany({
    data: Array.from({ length: 105 }, (_, i) => ({
      organizationId: orgA.id,
      title: `HTTP Queue ${i + 1}`,
      platform: "YouTube",
      format: "Video",
      hook: "PRIVATE_HOOK_RQ",
      body: "PRIVATE_BODY_RQ",
      status: "REVIEW" as const,
      plannedAt: i < 70 ? tiedPlan : null,
      createdBy: owner.id,
    })),
  });
  const auditBefore = await db.auditLog.count({
    where: { organizationId: orgA.id },
  });

  // Authorized roles succeed without exposing private fields
  for (const roleActor of [owner, admin, editor, creator, analyst]) {
    const res = await roleActor.call(ep);
    assert.equal(res.status, 200);
    assert.equal(res.body.organizationId, orgA.id);
    assert.equal(res.body.counts.all, 105);
    assert.equal(res.body.items.length, 25);
    assert.deepEqual(findForbiddenReviewQueueFields(res.body), []);
    const raw = JSON.stringify(res.body);
    assert.equal(raw.includes("PRIVATE_HOOK_RQ"), false);
    assert.equal(raw.includes("PRIVATE_BODY_RQ"), false);
  }

  // Page through all 105 tied rows with zero duplicates
  const seen = new Set<string>();
  let cursor: string | null = null;
  let pages = 0;
  do {
    const qs = cursor
      ? `?take=25&cursor=${encodeURIComponent(cursor)}`
      : "?take=25";
    const res = await analyst.call(`${ep}${qs}`);
    assert.equal(res.status, 200);
    for (const row of res.body.items) {
      assert.equal(seen.has(row.id), false);
      seen.add(row.id);
    }
    cursor = res.body.nextCursor;
    if (cursor && pages === 0)
      assert.equal(
        (
          await analyst.call(
            `${ep}?take=10&cursor=${encodeURIComponent(cursor)}`,
          )
        ).status,
        400,
      );
    pages += 1;
  } while (cursor && pages < 10);
  assert.equal(seen.size, 105);
  assert.equal(pages, 5);

  // Confirm ZERO writes / audit logs emitted
  const auditAfter = await db.auditLog.count({
    where: { organizationId: orgA.id },
  });
  assert.equal(auditAfter, auditBefore);

  // Real lifecycle: create -> review (T1) -> reject -> re-review (T2, same revision 1)
  const createdRes = await owner.call(
    `/workspaces/${orgA.id}/content`,
    "POST",
    {
      title: "HTTP Lifecycle Re-Request",
      platform: "YouTube",
      format: "Text",
      hook: "Hook for HTTP review aging test.",
      body: "Detailed body content passing structural checks for HTTP review aging verification.",
      cta: "Follow for updates.",
      scenes: [],
    },
  );
  assert.equal(createdRes.status, 201);
  const cid = createdRes.body.id;
  assert.equal(
    (
      await owner.call(`/workspaces/${orgA.id}/content/${cid}/review`, "POST", {
        revision: 1,
      })
    ).status,
    201,
  );
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(
    (
      await owner.call(`/workspaces/${orgA.id}/content/${cid}/reject`, "POST", {
        revision: 1,
        feedback: "HTTP_PRIVATE_FEEDBACK_9911",
      })
    ).status,
    201,
  );
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(
    (
      await owner.call(`/workspaces/${orgA.id}/content/${cid}/review`, "POST", {
        revision: 1,
      })
    ).status,
    201,
  );
  const reqAudits = await db.auditLog.findMany({
    where: {
      organizationId: orgA.id,
      entityId: cid,
      action: "content.review_requested",
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  assert.equal(reqAudits.length, 2);
  const expectedLatestIso = reqAudits[0]!.createdAt.toISOString();

  // Filter ageBucket=TODAY + sort=REQUESTED_ASC finds exact latest request timestamp and hides feedback/actorId
  const todayPage = await analyst.call(
    `${ep}?ageBucket=TODAY&sort=REQUESTED_ASC&take=25`,
  );
  assert.equal(todayPage.status, 200);
  assert.equal(todayPage.body.ageCounts.all, 106);
  assert.equal(todayPage.body.ageCounts.today, 1);
  assert.equal(todayPage.body.ageCounts.unknown, 105);
  assert.equal(todayPage.body.selectedAgeTotal, 1);
  assert.equal(todayPage.body.items[0]?.id, cid);
  assert.equal(todayPage.body.items[0]?.reviewRequestedAt, expectedLatestIso);
  assert.equal(todayPage.body.items[0]?.waitDaysUtc, 0);
  assert.equal(todayPage.body.items[0]?.ageBucket, "TODAY");
  assert.equal(
    JSON.stringify(todayPage.body).includes("HTTP_PRIVATE_FEEDBACK_9911"),
    false,
  );
  assert.equal(JSON.stringify(todayPage.body).includes(owner.id), false);

  // Cursor mismatch across ageBucket and sort -> 400
  const reqPage1 = await analyst.call(`${ep}?sort=REQUESTED_ASC&take=25`);
  assert.equal(reqPage1.status, 200);
  assert.ok(reqPage1.body.nextCursor);
  const encCur = encodeURIComponent(reqPage1.body.nextCursor);
  assert.equal(
    (await analyst.call(`${ep}?sort=PLANNED_ASC&take=25&cursor=${encCur}`))
      .status,
    400,
  );
  assert.equal(
    (
      await analyst.call(
        `${ep}?sort=REQUESTED_ASC&ageBucket=UNKNOWN&take=25&cursor=${encCur}`,
      )
    ).status,
    400,
  );
  assert.equal((await analyst.call(`${ep}?ageBucket=BAD`)).status, 400);
  assert.equal((await analyst.call(`${ep}?sort=BAD`)).status, 400);
  const auditCountAfterReads = await db.auditLog.count({
    where: { organizationId: orgA.id },
  });
  assert.equal(auditCountAfterReads, auditBefore + 4); // create, review, reject, re-review only (0 from reads)
});
