import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";

after(async () => {
  await db.$disconnect();
});

test("open reservations have tenant-owned, stable, state-filtered pages", async (t) => {
  const org = await db.organization.create({
    data: { name: "Reservation paging" },
  });
  const other = await db.organization.create({
    data: { name: "Other reservations" },
  });
  // These synthetic paging rows have no ledger entries. Keep them out of later platform totals.
  t.after(async () => {
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: [org.id, other.id] } },
    });
  });
  const owner = await actor(org.id);
  const analyst = await actor(org.id, "ANALYST");
  const creator = await actor(org.id, "CREATOR");
  const outsider = await actor(other.id);
  const path = "/workspaces/" + org.id + "/credits";
  const endpoint = path + "/reservations";
  const createdAt = new Date();
  const rows = Array.from({ length: 102 }, (_, i) => ({
    organizationId: org.id,
    id: randomUUID(),
    reference: "page-" + i,
    credits: 1,
    state: i === 0 ? "RESERVED" : "REVIEW",
    createdAt,
  }));
  await db.creditReservation.createMany({ data: rows });
  const foreign = await db.creditReservation.create({
    data: { ...rows[0], organizationId: other.id, id: randomUUID() },
  });
  const settled = await db.creditReservation.create({
    data: {
      ...rows[0],
      id: randomUUID(),
      reference: "resolved",
      state: "RELEASED",
      resolvedAt: createdAt,
    },
  });
  const summary = await owner.call(path);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.organizationId, org.id);
  assert.equal(summary.body.reservationBefore, null);
  assert.equal(summary.body.reservationState, null);
  const expected = rows
    .map((r) => r.id)
    .sort()
    .reverse();
  const ids = (body: { reservations: { id: string }[] }) =>
    body.reservations.map((r) => r.id);
  assert.deepEqual(ids(summary.body), expected.slice(0, 100));
  assert.equal(summary.body.nextReservationBefore, expected[99]);
  const page = await analyst.call(endpoint + "?before=" + expected[99]);
  assert.equal(page.status, 200);
  assert.equal(page.body.organizationId, org.id);
  assert.equal(page.body.reservationBefore, expected[99]);
  assert.deepEqual(ids(page.body), expected.slice(100));
  assert.equal(page.body.nextReservationBefore, null);
  const afterSettlement = await owner.call(endpoint + "?before=" + settled.id);
  assert.deepEqual(
    ids(afterSettlement.body),
    expected.filter((id) => id < settled.id).slice(0, 100),
  );
  const review = await owner.call(endpoint + "?state=REVIEW");
  const tail = await owner.call(
    endpoint + "?state=REVIEW&before=" + review.body.nextReservationBefore,
  );
  assert.equal(tail.body.reservationState, "REVIEW");
  assert.equal(tail.body.reservationBefore, review.body.nextReservationBefore);
  assert.deepEqual(
    [...ids(review.body), ...ids(tail.body)],
    expected.filter((id) => id !== rows[0].id),
  );
  assert.deepEqual(ids((await owner.call(endpoint + "?state=RESERVED")).body), [
    rows[0].id,
  ]);
  for (const cursor of [foreign.id, randomUUID()])
    assert.equal(
      (await owner.call(endpoint + "?before=" + cursor)).status,
      404,
    );
  for (const query of [
    "before=invalid",
    "state=SETTLED",
    "state=REVIEW&state=RESERVED",
    "take=500",
  ])
    assert.equal((await owner.call(endpoint + "?" + query)).status, 400);
  assert.equal((await creator.call(endpoint)).status, 403);
  assert.equal((await outsider.call(endpoint)).status, 404);
  assert.equal(
    await db.creditEntry.count({ where: { organizationId: org.id } }),
    0,
  );
});
