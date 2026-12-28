import { z } from "zod";
import {
  PLATFORM_CREDIT_ENTRY_KINDS,
  PLATFORM_CREDIT_ENTRY_SOURCES,
  PLATFORM_CREDIT_RESERVATION_STATES,
  PLATFORM_CREDIT_RESERVATION_SOURCES,
  MAX_PLATFORM_CREDIT_DETAIL_ENTRIES,
  MAX_PLATFORM_CREDIT_DETAIL_AUDITS,
} from "../../../packages/core/platform-credits";
import {
  platformScope,
  money,
  checkPlatformPage,
} from "./platform-operations-model";

export const creditDefaults = {
  organizationId: "",
  start: "",
  end: "",
  state: "REVIEW",
  ready: "",
  kind: "",
  source: "",
};
export type CreditMode = "reservations" | "entries";
export function creditQuery(mode: CreditMode, filters: typeof creditDefaults) {
  const scope = platformScope(filters);
  if (!scope.params) return { error: scope.error };
  const { params } = scope;
  const { state, ready, kind, source } = filters;
  if (mode === "reservations") {
    if (state) params.set("state", state);
    if (state === "REVIEW" && ready) params.set("onlyResolvable", ready);
  } else {
    if (kind) params.set("kind", kind);
    if (source) params.set("source", source);
  }
  return { path: "/platform/credits/" + mode + "?" + params };
}
const count = z.int().nonnegative();
const price = z.number().nonnegative().nullable();
const time = z.iso.datetime();
const record = { id: z.uuid(), createdAt: time };
const organization = { organizationId: z.uuid(), organizationName: z.string() };
const entry = z.object({
  ...record,
  kind: z.enum(PLATFORM_CREDIT_ENTRY_KINDS),
  source: z.enum(PLATFORM_CREDIT_ENTRY_SOURCES),
  sequence: count,
  availableDelta: z.int(),
  reservedDelta: z.int(),
  availableAfter: count,
  reservedAfter: count,
});
export const blocked = {
  RESERVED_STATE: "Still reserved",
  ALREADY_RESOLVED: "Already resolved",
  LINKED_JOB_ACTIVE: "Blocked by active AI job",
  LINKED_MEDIA_ACTIVE: "Blocked by active media generation",
};
const reservation = z
  .object({
    ...record,
    ...organization,
    state: z.enum(PLATFORM_CREDIT_RESERVATION_STATES),
    credits: count,
    consumed: count,
    remainingHeldCredits: count,
    referenceSource: z.enum(PLATFORM_CREDIT_RESERVATION_SOURCES),
    resolvable: z.boolean(),
    resolveBlockedReason: z
      .enum(Object.keys(blocked) as (keyof typeof blocked)[])
      .nullable(),
    accountBalance: z.object({ available: count, reserved: count }).nullable(),
    resolvedAt: time.nullable(),
    linkedWork: z.object({
      kind: z.enum(["ai", "media", "unlinked"]),
      id: z.uuid().nullable(),
      status: z.string().nullable(),
      hasError: z.boolean(),
      hasUnknownProviderOutcome: z.boolean(),
      estimatedCostUsd: price,
      quotedCostUsd: price,
      actualCostUsd: price,
    }),
  })
  .refine(
    (row) =>
      row.resolvable === (row.resolveBlockedReason === null) &&
      (!row.resolvable || row.state === "REVIEW"),
  );
const scopeFields = {
  organizationId: z.uuid().optional(),
  startDate: time.optional(),
  endDate: time.optional(),
  cursor: z.uuid().optional(),
  take: z.literal(20),
};
const page = {
  readOnly: z.literal(true),
  pagination: z
    .object({
      totalCount: count,
      nextCursor: z.uuid().nullable(),
      hasMore: z.boolean(),
    })
    .refine((p) => p.hasMore === !!p.nextCursor),
};
export const reservations = z.object({
  ...page,
  appliedFilters: z.strictObject({
    ...scopeFields,
    state: z.enum(PLATFORM_CREDIT_RESERVATION_STATES).optional(),
    onlyResolvable: z.boolean().optional(),
  }),
  items: reservation.array().max(20),
  queueSummary: z.object({
    totalReservations: count,
    byState: z.record(z.enum(PLATFORM_CREDIT_RESERVATION_STATES), count),
    heldCreditsByState: z.object({ RESERVED: count, REVIEW: count }),
    resolvableReviewCount: count,
    blockedReviewCount: count,
  }),
});
export const ledger = z.object({
  ...page,
  appliedFilters: z.strictObject({
    ...scopeFields,
    kind: z.enum(PLATFORM_CREDIT_ENTRY_KINDS).optional(),
    source: z.enum(PLATFORM_CREDIT_ENTRY_SOURCES).optional(),
  }),
  items: entry.extend(organization).array().max(20),
  summary: z.object({
    totalEntriesInScope: count,
    netAvailableDelta: z.int(),
    netReservedDelta: z.int(),
  }),
});
export function checkCreditPage<
  T extends z.infer<typeof ledger> | z.infer<typeof reservations>,
>(data: T, filters: typeof creditDefaults, cursors: readonly string[]) {
  checkPlatformPage(data.items, data.pagination.nextCursor, cursors);
  const org = filters.organizationId.trim();
  const applied = data.appliedFilters;
  const { totalCount, hasMore } = data.pagination;
  const size = data.items.length;
  const complete = !cursors.length && !hasMore;
  if (
    applied.organizationId !== (org || undefined) ||
    applied.startDate !==
      (filters.start ? filters.start + "T00:00:00.000Z" : undefined) ||
    applied.endDate !==
      (filters.end ? filters.end + "T23:59:59.999Z" : undefined) ||
    applied.cursor !== cursors.at(-1) ||
    applied.take !== 20 ||
    size > totalCount ||
    (hasMore && (size !== 20 || size >= totalCount)) ||
    (complete && size !== totalCount)
  )
    throw new Error("Unexpected credit page.");
  if ("queueSummary" in data) {
    const { state, onlyResolvable } = data.appliedFilters;
    const q = data.queueSummary;
    const expectedCount =
      onlyResolvable === true
        ? q.resolvableReviewCount
        : onlyResolvable === false
          ? q.blockedReviewCount
          : state
            ? q.byState[state]
            : q.totalReservations;
    if (
      state !== (filters.state || undefined) ||
      onlyResolvable !==
        (filters.state === "REVIEW" && filters.ready
          ? filters.ready === "true"
          : undefined) ||
      expectedCount !== totalCount ||
      Object.values(q.byState).reduce((a, b) => a + b, 0) !==
        q.totalReservations ||
      q.resolvableReviewCount + q.blockedReviewCount !== q.byState.REVIEW
    )
      throw new Error("Unexpected reservation counts.");
    for (const key of PLATFORM_CREDIT_RESERVATION_STATES) {
      const rows = data.items.filter((r) => r.state === key);
      if (rows.length > q.byState[key])
        throw new Error("Unexpected reservation count.");
      if (key === "RESERVED" || key === "REVIEW") {
        const visible = rows.reduce((sum, r) => sum + r.credits, 0);
        const held = q.heldCreditsByState[key];
        if (
          visible > held ||
          (rows.length === q.byState[key] && visible !== held)
        )
          throw new Error("Unexpected held credits.");
      }
    }
    const review = data.items.filter((r) => r.state === "REVIEW");
    const ready = review.filter((r) => r.resolvable).length;
    if (
      ready > q.resolvableReviewCount ||
      review.length - ready > q.blockedReviewCount
    )
      throw new Error("Unexpected review counts.");
  } else {
    const { kind, source } = data.appliedFilters;
    const summary = data.summary;
    if (
      kind !== (filters.kind || undefined) ||
      source !== (filters.source || undefined) ||
      summary.totalEntriesInScope !== totalCount ||
      (complete &&
        (data.items.reduce((sum, r) => sum + r.availableDelta, 0) !==
          summary.netAvailableDelta ||
          data.items.reduce((sum, r) => sum + r.reservedDelta, 0) !==
            summary.netReservedDelta))
    )
      throw new Error("Unexpected ledger summary.");
  }
  for (const [index, row] of data.items.entries()) {
    const date = row.createdAt.slice(0, 10);
    if (
      (org && row.organizationId !== org) ||
      (filters.start && date < filters.start) ||
      (filters.end && date > filters.end) ||
      (index > 0 &&
        Date.parse(row.createdAt) > Date.parse(data.items[index - 1].createdAt))
    )
      throw new Error("Unexpected credit scope.");
    if ("state" in row) {
      if (
        (filters.state && row.state !== filters.state) ||
        (filters.state === "REVIEW" &&
          filters.ready &&
          String(row.resolvable) !== filters.ready)
      )
        throw new Error("Unexpected reservation state.");
    } else if (
      (filters.kind && filters.kind !== row.kind) ||
      (filters.source && filters.source !== row.source)
    )
      throw new Error("Unexpected ledger entry.");
  }
  return data;
}

const binding = { organizationId: z.uuid(), reservationId: z.uuid() };
const detail = z.object({
  readOnly: z.literal(true),
  reservation,
  ledgerEntries: entry
    .extend(binding)
    .array()
    .max(MAX_PLATFORM_CREDIT_DETAIL_ENTRIES),
  resolutionAudits: z
    .object({
      ...record,
      ...binding,
      action: z.literal("credits.review_resolved"),
      actorId: z.string().nullable(),
    })
    .array()
    .max(MAX_PLATFORM_CREDIT_DETAIL_AUDITS),
});
export type Reservation = z.infer<typeof reservation>;
export type Entry = z.infer<typeof entry>;
export function parseCreditDetail(
  raw: unknown,
  expected: Pick<Reservation, "id" | "organizationId">,
) {
  const result = detail.parse(raw);
  if (
    result.reservation.id !== expected.id ||
    result.reservation.organizationId !== expected.organizationId
  )
    throw new Error("Unexpected reservation.");
  const r = result.reservation;
  const closed = r.state === "SETTLED" || r.state === "RELEASED";
  if (
    r.consumed > r.credits ||
    (r.state === "SETTLED") !== r.consumed > 0 ||
    r.remainingHeldCredits !== (closed ? 0 : r.credits)
  )
    throw new Error("Unexpected credit totals.");
  const seen = new Set<string>();
  for (const row of [...result.ledgerEntries, ...result.resolutionAudits]) {
    if (
      row.organizationId !== expected.organizationId ||
      row.reservationId !== expected.id ||
      seen.has(row.id)
    )
      throw new Error("Unexpected reservation history.");
    seen.add(row.id);
  }
  let sequence = 0;
  const kinds = new Set<string>();
  for (const row of result.ledgerEntries) {
    const reserve = row.kind === "RESERVE";
    if (
      row.sequence <= sequence ||
      kinds.has(row.kind) ||
      row.source !== r.referenceSource ||
      (reserve
        ? kinds.size !== 0 ||
          row.availableDelta !== -r.credits ||
          row.reservedDelta !== r.credits
        : !closed ||
          row.kind !== (r.state === "SETTLED" ? "CONSUME" : "RELEASE") ||
          row.availableDelta !== r.credits - r.consumed ||
          row.reservedDelta !== -r.credits)
    )
      throw new Error("Unexpected reservation ledger.");
    sequence = row.sequence;
    kinds.add(row.kind);
  }
  if (!closed && result.resolutionAudits.length)
    throw new Error("Unexpected reservation audit.");
  return result;
}
export function usd(value: number | null) {
  return value === null ? "Unknown" : money.format(value);
}
export function delta(value: number) {
  return value > 0 ? "+" + value : String(value);
}
