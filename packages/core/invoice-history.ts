import { z } from "zod";

const invoiceHosts = new Set([
  "invoice.stripe.com",
  "pay.stripe.com",
  "files.stripe.com",
]);
function invoiceLink(value: string | null) {
  if (!value || value.length > 2000 || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      invoiceHosts.has(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
      ? value
      : null;
  } catch {
    return null;
  }
}

export function withSafeInvoiceLinks<
  T extends { hostedInvoiceUrl: string | null; invoicePdfUrl: string | null },
>(invoice: T) {
  return {
    ...invoice,
    hostedInvoiceUrl: invoiceLink(invoice.hostedInvoiceUrl),
    invoicePdfUrl: invoiceLink(invoice.invoicePdfUrl),
  };
}

const instant = z.iso.datetime();
const invoiceRow = z
  .strictObject({
    id: z.uuid(),
    organizationId: z.uuid(),
    provider: z.string().min(1),
    externalInvoiceId: z.string().nullable(),
    status: z.string().min(1).max(80),
    currency: z
      .string()
      .regex(/^[a-z]{3}$/i)
      .nullable(),
    amountPaid: z.int().nonnegative().nullable(),
    amountDue: z.int().nonnegative().nullable(),
    creditsGranted: z.int().nonnegative(),
    periodStart: instant,
    periodEnd: instant,
    createdAt: instant,
    hostedInvoiceUrl: z.string().nullable(),
    invoicePdfUrl: z.string().nullable(),
  })
  .refine((r) => Date.parse(r.periodStart) <= Date.parse(r.periodEnd));
export type InvoiceRow = z.infer<typeof invoiceRow>;
const page = z.strictObject({
  organizationId: z.uuid(),
  cursor: z.uuid().nullable(),
  items: z.array(invoiceRow).max(50),
  nextBefore: instant.nullable(),
  nextCursor: z.uuid().nullable(),
});

export function readInvoicePage(
  raw: unknown,
  org: string,
  cursor: string | null = null,
  previous: readonly InvoiceRow[] = [],
) {
  const result = page.safeParse(raw);
  const error = new Error(
    "Invoice history could not be verified. Refresh credits.",
  );
  if (!result.success) throw error;
  const p = result.data,
    last = p.items.at(-1);
  if (
    p.organizationId !== org ||
    p.cursor !== cursor ||
    (p.nextCursor !== null
      ? !last || last.id !== p.nextCursor || last.periodEnd !== p.nextBefore
      : p.nextBefore !== null)
  )
    throw error;
  const seen = new Set(previous.map((r) => r.id));
  if (cursor) seen.add(cursor);
  for (const row of p.items) {
    if (row.organizationId !== org || seen.has(row.id)) throw error;
    seen.add(row.id);
  }
  return { items: p.items.map(withSafeInvoiceLinks), nextCursor: p.nextCursor };
}
