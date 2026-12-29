import { z } from "zod";

export const billingStates = {
  subscriptions: [
    "ACTIVE",
    "TRIALING",
    "PAST_DUE",
    "PAUSED",
    "UNPAID",
    "CANCELED",
  ],
  invoices: ["PAID", "OPEN", "VOID", "DRAFT", "UNCOLLECTIBLE"],
} as const;
export type BillingView = keyof typeof billingStates;

export function billingState(view: BillingView, raw: string) {
  // Invoice status is free text on the signed event. Never echo unknown values.
  return billingStates[view].find((s) => s === raw.toUpperCase()) ?? "OTHER";
}

function billingFilters(view: BillingView) {
  return {
    organizationId: z.uuid().optional(),
    status: z.enum([...billingStates[view], "OTHER"]).optional(),
    startDate: z.iso.datetime().optional(),
    endDate: z.iso.datetime().optional(),
    cursor: z.uuid().optional(),
  };
}
export function billingQuery(view: BillingView) {
  return z
    .strictObject({
      ...billingFilters(view),
      take: z
        .string()
        .regex(/^[1-9][0-9]?$/)
        .transform(Number)
        .pipe(z.int().max(50))
        .default(20),
    })
    .refine(
      (q) =>
        !q.startDate ||
        !q.endDate ||
        Date.parse(q.startDate) <= Date.parse(q.endDate),
      { message: "Start date must precede the end date." },
    );
}

export const billingPage = z.discriminatedUnion("view", [
  page("subscriptions", {
    plan: z.object({ name: z.string() }),
    cancelAtPeriodEnd: z.boolean(),
    currentPeriodStart: z.iso.datetime().nullable(),
    currentPeriodEnd: z.iso.datetime().nullable(),
  }),
  page("invoices", {
    paymentLinksMatched: z.boolean(),
    periodStart: z.iso.datetime(),
    periodEnd: z.iso.datetime(),
    amountDue: z.int().nonnegative().nullable(),
    amountPaid: z.int().nonnegative().nullable(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    creditsGranted: z.int().nonnegative(),
  }),
]);

function page<V extends BillingView, S extends z.ZodRawShape>(
  view: V,
  fields: S,
) {
  return z.object({
    view: z.literal(view),
    appliedFilters: z.strictObject({
      ...billingFilters(view),
      take: z.int().min(1).max(50),
    }),
    readOnly: z.literal(true),
    nextCursor: z.uuid().nullable(),
    items: z
      .array(
        z.object({
          ...fields,
          id: z.uuid(),
          organizationId: z.uuid(),
          organization: z.object({ name: z.string() }),
          status: z.enum([...billingStates[view], "OTHER"]),
          createdAt: z.iso.datetime(),
        }),
      )
      .max(50),
  });
}

export const billingHistoryQuery = z.strictObject({
  organizationId: z.uuid(),
  take: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.int().max(50))
    .default(20),
  cursor: z.uuid().optional(),
});

export const reversalKind = z.enum(["credits.refunded", "credits.expired"]);
export type ReversalKind = z.infer<typeof reversalKind>;
export const creditReversalQuery = billingHistoryQuery.extend({
  kind: reversalKind.optional(),
});
export const creditReversalPage = z.strictObject({
  kind: reversalKind.optional(),
  cursor: z.uuid().optional(),
  take: z.int().min(1).max(50),
  organizationId: z.uuid(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        kind: reversalKind,
        receivedAt: z.iso.datetime(),
        // A missing or inconsistent ledger match must never appear as zero.
        creditsRemoved: z.int().positive().max(1_000_000).nullable(),
      }),
    )
    .max(50),
  nextCursor: z.uuid().nullable(),
});

export function readCreditReversals(
  organizationId: string,
  raw: unknown,
  cursor?: string,
  kind?: ReversalKind,
) {
  const page = creditReversalPage.parse(raw);
  if (
    page.kind !== kind ||
    (kind && page.items.some((item) => item.kind !== kind)) ||
    page.cursor !== cursor ||
    page.take !== 10 ||
    page.organizationId !== organizationId ||
    page.items.length > 10 ||
    page.items.some((item) => item.id === cursor) ||
    new Set(page.items.map((i) => i.id)).size !== page.items.length ||
    (page.nextCursor &&
      (page.items.length !== 10 || page.nextCursor !== page.items.at(-1)?.id))
  )
    throw new Error("Unexpected credit reversal page.");
  return page;
}

export const webhookFailureQuery = billingHistoryQuery.extend({
  organizationId: z.uuid().optional(),
});
export const webhookKind = z.enum([
  "subscription.upserted",
  "subscription.canceled",
  "invoice.paid",
  "invoice.payment_failed",
  "credits.refunded",
  "credits.expired",
  "other",
]);
export const webhookOutcome = z.enum(["FAILED", "APPLIED", "IGNORED"]);
export const webhookAttemptQuery = webhookFailureQuery
  .extend({
    outcome: webhookOutcome.optional(),
    eventId: z.uuid().optional(),
    invoiceId: z.uuid().optional(),
  })
  .refine((q) => !q.invoiceId || (!!q.organizationId && !q.eventId), {
    message: "Invoice history requires an organization and no event filter.",
  });

export const webhookAttemptPage = z.strictObject({
  eventId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  outcome: webhookOutcome.optional(),
  invoiceId: z.uuid().optional(),
  organizationId: z.uuid().nullable(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        eventId: z.uuid(),
        kind: webhookKind,
        recordedAt: z.iso.datetime(),
        outcome: webhookOutcome,
      }),
    )
    .max(50),
  nextCursor: z.uuid().nullable(),
});

export function readWebhookAttempts(
  organizationId: string | null,
  raw: unknown,
  eventId?: string,
  invoiceId?: string,
  outcome?: z.infer<typeof webhookOutcome>,
  cursor?: string,
) {
  const page = webhookAttemptPage.parse(raw);
  if (
    page.cursor !== cursor ||
    page.eventId !== eventId ||
    page.items.some((item) => item.id === cursor)
  )
    throw new Error("Unexpected webhook attempt scope.");
  if (
    page.outcome !== outcome ||
    (outcome && page.items.some((item) => item.outcome !== outcome))
  )
    throw new Error("Unexpected webhook outcome.");
  if (
    page.invoiceId !== invoiceId ||
    (invoiceId !== undefined &&
      (!organizationId ||
        eventId !== undefined ||
        page.items.some(
          (item) =>
            item.kind !== "invoice.paid" ||
            item.eventId !== page.items[0].eventId,
        )))
  )
    throw new Error("Unexpected invoice history.");
  if (
    eventId !== undefined &&
    page.items.some((item) => item.eventId !== eventId)
  )
    throw new Error("Unexpected webhook event.");
  if (
    page.organizationId !== organizationId ||
    page.items.length > 10 ||
    new Set(page.items.map((item) => item.id)).size !== page.items.length ||
    (page.nextCursor &&
      (page.items.length !== 10 || page.nextCursor !== page.items.at(-1)?.id))
  )
    throw new Error("Unexpected webhook attempt page.");
  return page;
}

export const webhookFailurePage = z.strictObject({
  cursor: z.uuid().optional(),
  organizationId: z.uuid().nullable(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        kind: webhookKind,
        receivedAt: z.iso.datetime(),
      }),
    )
    .max(50),
  nextCursor: z.uuid().nullable(),
});

export function readWebhookFailures(
  organizationId: string | null,
  raw: unknown,
  cursor?: string,
) {
  const page = webhookFailurePage.parse(raw);
  if (
    page.cursor !== cursor ||
    page.items.some((row) => row.id === cursor) ||
    page.organizationId !== organizationId ||
    page.items.length > 10 ||
    new Set(page.items.map((item) => item.id)).size !== page.items.length ||
    (page.nextCursor &&
      (page.items.length !== 10 || page.nextCursor !== page.items.at(-1)?.id))
  )
    throw new Error("Unexpected webhook failure page.");
  return page;
}

export const planHistoryQuery = billingHistoryQuery;

export const paymentFailurePage = z.strictObject({
  cursor: z.uuid().optional(),
  organizationId: z.uuid(),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        reportedAt: z.iso.datetime(),
        receivedAt: z.iso.datetime(),
      }),
    )
    .max(50),
  nextCursor: z.uuid().nullable(),
});

export function readPaymentFailures(
  organizationId: string,
  raw: unknown,
  cursor?: string,
) {
  const page = paymentFailurePage.parse(raw);
  if (
    page.cursor !== cursor ||
    page.items.some((row) => row.id === cursor) ||
    page.organizationId !== organizationId ||
    page.items.length > 10 ||
    new Set(page.items.map((row) => row.id)).size !== page.items.length ||
    (page.nextCursor &&
      (page.items.length !== 10 || page.nextCursor !== page.items.at(-1)?.id))
  )
    throw new Error("Unexpected payment failure history.");
  return page;
}

const observation = z.object({ at: z.iso.datetime() });
export const planHistoryPage = z.strictObject({
  cursor: z.uuid().optional(),
  take: z.int().min(1).max(50),
  organizationId: z.uuid(),
  items: z
    .array(
      z.discriminatedUnion("kind", [
        observation.extend({ kind: z.literal("gap") }).strict(),
        observation
          .extend({
            kind: z.enum(["initial", "resumed"]),
            name: z.string().min(1),
          })
          .strict(),
        observation
          .extend({
            kind: z.literal("changed"),
            name: z.string().min(1),
            previous: z.string().min(1),
          })
          .strict(),
      ]),
    )
    .max(50),
  nextCursor: z.uuid().nullable(),
});

export function readPlanHistory(
  organizationId: string,
  raw: unknown,
  cursor?: string,
) {
  const page = planHistoryPage.parse(raw);
  if (
    page.cursor !== cursor ||
    page.take !== 10 ||
    page.organizationId !== organizationId ||
    page.items.length > 10 ||
    (page.nextCursor &&
      (page.nextCursor === cursor || page.items.length !== 10)) ||
    page.items.some(
      (item, i) =>
        i > 0 && Date.parse(item.at) > Date.parse(page.items[i - 1].at),
    )
  )
    throw new Error("Unexpected plan history page.");
  return page;
}
