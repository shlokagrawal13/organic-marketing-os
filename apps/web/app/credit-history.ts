import { z } from "zod";

const id = z.uuid();
const sequence = z.int().positive().max(2147483647);
const entry = z.object({
  organizationId: id,
  id,
  sequence,
  createdAt: z.iso.datetime(),
  kind: z.string().min(1),
  availableDelta: z.int(),
  reservedDelta: z.int(),
  reason: z.string(),
});
const ledger = z.object({
  organizationId: id,
  before: sequence.nullable(),
  items: z.array(entry).max(50),
  nextBefore: sequence.nullable(),
});
const state = z.enum(["RESERVED", "REVIEW"]);
const reservation = z.object({
  organizationId: id,
  id,
  state,
  createdAt: z.iso.datetime(),
  credits: z.int().positive(),
  reference: z.string(),
});
const holds = z.object({
  organizationId: id,
  reservationBefore: id.nullable(),
  reservationState: state.nullable(),
  reservations: z.array(reservation).max(100),
  nextReservationBefore: id.nullable(),
});
export type CreditHistoryEntry = z.infer<typeof entry>;
type Reservation = z.infer<typeof reservation>;
function invalid(): never {
  throw new Error("Credit history could not be verified. Refresh credits.");
}

export function readLedger(
  raw: unknown,
  org: string,
  before: number | null = null,
  previous: readonly CreditHistoryEntry[] = [],
) {
  const result = ledger.safeParse(raw);
  if (!result.success) invalid();
  const page = result.data;
  if (
    page.organizationId !== org ||
    page.before !== before ||
    (page.nextBefore !== null &&
      page.nextBefore !== page.items.at(-1)?.sequence)
  )
    invalid();
  const ids = new Set(previous.map((r) => r.id));
  let bound = before;
  for (const row of page.items) {
    if (
      row.organizationId !== org ||
      ids.has(row.id) ||
      (bound !== null && row.sequence >= bound)
    )
      invalid();
    ids.add(row.id);
    bound = row.sequence;
  }
  return page;
}

export function readHolds(
  raw: unknown,
  org: string,
  filter = "",
  before?: string,
  previous: readonly Reservation[] = [],
) {
  const result = holds.safeParse(raw);
  if (!result.success) invalid();
  const page = result.data;
  if (
    page.organizationId !== org ||
    page.reservationBefore !== (before ?? null) ||
    page.reservationState !== (filter || null) ||
    (page.nextReservationBefore !== null &&
      page.nextReservationBefore !== page.reservations.at(-1)?.id)
  )
    invalid();
  const ids = new Set(previous.map((r) => r.id));
  if (before) ids.add(before);
  let last = previous.at(-1);
  for (const row of page.reservations) {
    if (
      row.organizationId !== org ||
      ids.has(row.id) ||
      (filter && row.state !== filter)
    )
      invalid();
    if (last) {
      const delta = Date.parse(row.createdAt) - Date.parse(last.createdAt);
      if (delta > 0 || (delta === 0 && row.id >= last.id)) invalid();
    }
    ids.add(row.id);
    last = row;
  }
  return page;
}
