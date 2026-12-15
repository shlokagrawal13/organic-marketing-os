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

export function billingQuery(view: BillingView) {
  return z
    .strictObject({
      organizationId: z.uuid().optional(),
      status: z.enum([...billingStates[view], "OTHER"]).optional(),
      startDate: z.iso.datetime().optional(),
      endDate: z.iso.datetime().optional(),
      take: z
        .string()
        .regex(/^[1-9][0-9]?$/)
        .transform(Number)
        .pipe(z.int().max(50))
        .default(20),
      cursor: z.uuid().optional(),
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
