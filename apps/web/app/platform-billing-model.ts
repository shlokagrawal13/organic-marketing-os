import {
  billingPage,
  readCreditReversals,
  type BillingView,
  type ReversalKind,
} from "../../../packages/core/platform-billing";
import { platformScope } from "./platform-operations-model";

export const billingDefaults = {
  organizationId: "",
  start: "",
  end: "",
  status: "",
};
export type BillingFilters = typeof billingDefaults;

export function billingPath(view: BillingView, filters: BillingFilters) {
  const scope = platformScope(filters);
  if (!scope.params) return { error: scope.error };
  if (filters.status) scope.params.set("status", filters.status);
  return { path: "/platform/billing/" + view + "?" + scope.params };
}

// Pages can change between requests. A previously used anchor cannot
// appear again in a forward traversal, even as the last record.
export function checkedBillingPage<
  T extends { nextCursor: string | null; items: unknown[] },
>(page: T, cursors: readonly string[]) {
  const used = new Set(cursors);
  if (
    (page.nextCursor && used.has(page.nextCursor)) ||
    page.items.some(
      (row) =>
        row &&
        typeof row === "object" &&
        "id" in row &&
        typeof row.id === "string" &&
        used.has(row.id),
    )
  )
    throw new Error("Repeated billing cursor.");
  return page;
}

export function readBillingPage(
  view: BillingView,
  filters: BillingFilters,
  raw: unknown,
  cursor?: string,
) {
  const result = billingPage.parse(raw);
  const applied = result.appliedFilters;
  const org = filters.organizationId.trim();
  if (
    result.view !== view ||
    applied.take !== 20 ||
    applied.cursor !== cursor ||
    applied.organizationId !== (org || undefined) ||
    applied.status !== (filters.status || undefined) ||
    applied.startDate !==
      (filters.start ? filters.start + "T00:00:00.000Z" : undefined) ||
    applied.endDate !==
      (filters.end ? filters.end + "T23:59:59.999Z" : undefined) ||
    result.items.length > 20 ||
    new Set(result.items.map((row) => row.id)).size !== result.items.length ||
    result.items.some(
      (row, index) =>
        index > 0 &&
        Date.parse(row.createdAt) >
          Date.parse(result.items[index - 1].createdAt),
    ) ||
    result.items.some(
      (row) =>
        (org && row.organizationId !== org) ||
        (filters.status && filters.status !== row.status) ||
        (filters.start && row.createdAt.slice(0, 10) < filters.start) ||
        (filters.end && row.createdAt.slice(0, 10) > filters.end),
    ) ||
    (result.nextCursor &&
      (result.items.length !== 20 ||
        result.nextCursor !== result.items.at(-1)?.id))
  )
    throw new Error("Unexpected billing page.");
  return result;
}

// Preserve provider amounts exactly. A currency can use zero, two or three decimal places.
export function minorAmount(amount: number | null, currency: string | null) {
  if (amount === null) return "Unknown";
  const value = amount.toLocaleString("en-US");
  if (currency === "USD")
    return value + (amount === 1 ? " US cent" : " US cents");
  return (
    value +
    (amount === 1 ? " minor unit (" : " minor units (") +
    (currency ?? "currency unknown") +
    ")"
  );
}

export function readReversalSummary(
  organizationId: string,
  raw: unknown,
  cursors: readonly string[],
  kind?: ReversalKind,
) {
  const page = checkedBillingPage(
    readCreditReversals(organizationId, raw, cursors.at(-1), kind),
    cursors,
  );
  let refunds = 0,
    expired = 0,
    unmatched = 0;
  for (const [index, item] of page.items.entries()) {
    const previous = page.items[index - 1];
    if (previous) {
      const gap = Date.parse(previous.receivedAt) - Date.parse(item.receivedAt);
      if (gap < 0 || (gap === 0 && previous.id <= item.id))
        throw new Error("Unexpected credit reversal order.");
    }
    if (item.creditsRemoved === null) unmatched++;
    else if (item.kind === "credits.refunded") refunds += item.creditsRemoved;
    else expired += item.creditsRemoved;
  }
  const matched = page.items.length - unmatched;
  return {
    ...page,
    matched,
    unmatched,
    refunds: matched ? refunds : null,
    expired: matched ? expired : null,
  };
}
