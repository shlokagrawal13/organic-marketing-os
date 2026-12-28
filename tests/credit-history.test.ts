import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readHolds, readLedger } from "../apps/web/app/credit-history";

const org = randomUUID(),
  foreign = randomUUID(),
  createdAt = "2026-01-01T00:00:00Z";
const entry = {
  organizationId: org,
  id: randomUUID(),
  createdAt,
  kind: "GRANT",
  reason: "test",
  sequence: 4,
  availableDelta: 2,
  reservedDelta: 0,
};
const history = {
  organizationId: org,
  before: 5,
  items: [entry],
  nextBefore: 4,
};
test("ledger validates tenant, anchor, sequence, bounds and projection", () => {
  assert.deepEqual(
    readLedger({ ...history, items: [{ ...entry, actorId: foreign }] }, org, 5)
      .items,
    [entry],
  );
  for (const bad of [
    { organizationId: foreign },
    { before: null },
    { nextBefore: 1 },
    { items: [] },
    { items: [entry, entry] },
    { items: [{ ...entry, id: randomUUID() }, entry] },
    { items: [{ ...entry, sequence: 5 }, entry] },
    { items: Array(51).fill(entry) },
    ...[
      { availableDelta: 1.5 },
      { organizationId: foreign },
      { kind: null },
      { createdAt: "bad" },
    ].map((p) => ({ items: [{ ...entry, ...p }] })),
  ])
    assert.throws(
      () => readLedger({ ...history, ...bad }, org, 5),
      /could not be verified/,
    );
  assert.throws(() => readLedger(history, org, 5, [{ ...entry, sequence: 5 }]));
});
const [low, high] = [randomUUID(), randomUUID()].sort();
const hold = {
  id: low,
  organizationId: org,
  state: "REVIEW" as const,
  createdAt,
  credits: 1,
  reference: "test",
};
const previous = { ...hold, id: high };
const page = {
  organizationId: org,
  reservationState: "REVIEW",
  reservationBefore: high,
  reservations: [hold],
  nextReservationBefore: low,
};
test("reservation state, scope, descending ID ties and continuation must match", () => {
  const read = (patch: object) =>
    readHolds({ ...page, ...patch }, org, "REVIEW", high, [previous]);
  assert.deepEqual(read({}), page);
  assert.equal(
    read({ reservations: [], nextReservationBefore: null }).reservations.length,
    0,
  );
  for (const patch of [
    { reservationState: null },
    { reservationBefore: null },
    { organizationId: foreign },
    { nextReservationBefore: high },
    { reservations: [hold, hold] },
    { reservations: [previous, hold] },
    { reservations: Array(101).fill(hold) },
    ...[
      { state: "RESERVED" },
      { state: "RELEASED" },
      { organizationId: foreign },
      { credits: -1 },
      { createdAt: "2026-01-02T00:00:00Z" },
    ].map((p) => ({ reservations: [{ ...hold, ...p }] })),
  ])
    assert.throws(() => read(patch), /could not be verified/);
});
