import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { grantCredits } from "../../packages/core/credits";

after(async () => {
  await db.$disconnect();
});

test("invoice cursor keeps tied periods complete and denies foreign anchors", async (t) => {
  const org = await db.organization.create({
    data: { name: "Invoice paging" },
  });
  const other = await db.organization.create({
    data: { name: "Other invoices" },
  });
  const owner = await actor(org.id);
  const analyst = await actor(org.id, "ANALYST");
  const outsider = await actor(other.id);
  const path = "/workspaces/" + org.id + "/billing/invoices";
  const periodEnd = new Date("2025-03-01T00:00:00Z");
  const earlier = new Date("2025-02-01T00:00:00Z");
  const events = Array.from({ length: 54 }, (_, i) => ({
    id: randomUUID(),
    organizationId: i === 53 ? other.id : org.id,
    provider: "fixture",
    externalId: randomUUID(),
    type: "invoice.paid",
    status: "PROCESSED",
    providerCreatedAt: periodEnd,
    payload: {},
    payloadHash: randomUUID(),
  }));
  const rows = events.map((event, i) => ({
    id: randomUUID(),
    organizationId: event.organizationId,
    provider: event.provider,
    billingEventId: event.id,
    status: "paid",
    periodStart: new Date("2025-01-01T00:00:00Z"),
    periodEnd: i === 52 ? earlier : periodEnd,
    createdAt: i === 51 ? earlier : periodEnd,
  }));
  t.after(async () => {
    await db.billingInvoice.deleteMany({
      where: { id: { in: rows.map((r) => r.id) } },
    });
    await db.billingEvent.deleteMany({
      where: { id: { in: events.map((e) => e.id) } },
    });
  });
  await db.billingEvent.createMany({ data: events });
  await db.billingInvoice.createMany({ data: rows });
  await db.billingInvoice.update({
    where: { id: rows[52].id },
    data: {
      hostedInvoiceUrl: "https://invoice.stripe.com.example.test/hidden",
      invoicePdfUrl: "https://invoice.stripe.com/i/synthetic/pdf",
    },
  });
  const first = await owner.call(path);
  assert.equal(first.status, 200);
  assert.equal(first.body.organizationId, org.id);
  assert.equal(first.body.cursor, null);
  assert.ok(
    first.body.items.every(
      (item: { organizationId: string }) => item.organizationId === org.id,
    ),
  );
  assert.equal(first.body.items.length, 50);
  assert.equal(first.body.nextBefore, periodEnd.toISOString());
  assert.equal(first.body.nextCursor, first.body.items[49].id);
  const last = await analyst.call(path + "?cursor=" + first.body.nextCursor);
  assert.equal(last.status, 200);
  assert.equal(last.body.nextCursor, null);
  assert.equal(last.body.cursor, first.body.nextCursor);
  const detail = await owner.call(path + "/" + rows[52].id);
  assert.equal(detail.status, 200);
  for (const item of [last.body.items.at(-1), detail.body]) {
    assert.equal(item.hostedInvoiceUrl, null);
    assert.equal(
      item.invoicePdfUrl,
      "https://invoice.stripe.com/i/synthetic/pdf",
    );
  }
  assert.equal((await owner.call(path + "/" + rows[53].id)).status, 404);
  assert.equal((await outsider.call(path + "/" + rows[52].id)).status, 404);
  assert.equal(
    (await db.billingInvoice.findUniqueOrThrow({ where: { id: rows[52].id } }))
      .hostedInvoiceUrl,
    "https://invoice.stripe.com.example.test/hidden",
  );
  const ids = (items: { id: string }[]) => items.map((r) => r.id);
  assert.deepEqual(ids([...first.body.items, ...last.body.items]), [
    ...ids(rows.slice(0, 51)).sort().reverse(),
    rows[51].id,
    rows[52].id,
  ]);
  assert.deepEqual(
    ids(
      (await owner.call(path + "?before=" + periodEnd.toISOString())).body
        .items,
    ),
    [rows[52].id],
  );
  for (const cursor of [rows[53].id, randomUUID()])
    assert.equal((await owner.call(path + "?cursor=" + cursor)).status, 404);
  for (const query of [
    "cursor=invalid",
    "cursor=" + rows[0].id + "&before=" + periodEnd.toISOString(),
    "before=invalid",
  ])
    assert.equal((await owner.call(path + "?" + query)).status, 400);
  assert.equal(
    (await outsider.call(path + "?cursor=" + first.body.nextCursor)).status,
    404,
  );
});

test("credit history pages preserve sequence and hide ledger keys", async () => {
  const org = await db.organization.create({ data: { name: "Ledger paging" } });
  const owner = await actor(org.id);
  const path = "/workspaces/" + org.id + "/credits/entries";
  await db.$transaction(
    async (tx) => {
      for (let i = 0; i < 51; i++)
        await grantCredits(
          tx,
          org.id,
          1,
          randomUUID(),
          "Synthetic history " + i,
          owner.id,
        );
    },
    { timeout: 30000 },
  );
  const first = await owner.call(path);
  assert.equal(first.status, 200);
  assert.equal(first.body.organizationId, org.id);
  assert.equal(first.body.before, null);
  assert.equal(first.body.nextBefore, 2);
  const last = await owner.call(path + "?before=2");
  assert.equal(last.body.before, 2);
  assert.equal(last.body.organizationId, org.id);
  assert.equal(last.body.nextBefore, null);
  const entries = [...first.body.items, ...last.body.items];
  assert.deepEqual(
    entries.map((e) => e.sequence),
    Array.from({ length: 51 }, (_, i) => 51 - i),
  );
  for (const e of entries) {
    assert.equal(Object.hasOwn(e, "requestHash"), false);
    assert.equal(Object.hasOwn(e, "operationKey"), false);
  }
  for (const value of ["0", "1.2", "1e3", "2147483648", "2&before=3"])
    assert.equal((await owner.call(path + "?before=" + value)).status, 400);
  assert.equal(
    (
      await db.creditAccount.findUniqueOrThrow({
        where: { organizationId: org.id },
      })
    ).available,
    51,
  );
});
