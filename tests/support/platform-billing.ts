import { randomUUID } from "node:crypto";
import { db } from "./http";

// Tied timestamps force paging to use both parts of the record order.
export async function seedPlatformInvoices(
  organizationId: string,
  subscriptionId: string | null,
  secret: string,
) {
  const createdAt = new Date("2025-02-03T23:59:59.999Z");
  const events = Array.from({ length: 22 }, () => ({
    id: randomUUID(),
    organizationId,
    provider: "fixture",
    externalId: randomUUID(),
    type: "invoice.paid",
    providerCreatedAt: createdAt,
    payload: { secret },
    payloadHash: secret,
    status: "PROCESSED",
    applied: true,
  }));
  await db.billingEvent.createMany({ data: events });
  const invoices = events.map((event, index) => ({
    id: randomUUID(),
    organizationId,
    subscriptionId,
    billingEventId: event.id,
    externalInvoiceId: secret + index,
    provider: "fixture",
    externalSubscriptionId: secret,
    status: index === 21 ? secret : index % 2 ? "paid" : "PAID",
    currency: index === 21 ? null : "usd",
    amountPaid: index === 21 ? null : index * 100,
    amountDue: index * 100,
    creditsGranted: 2,
    hostedInvoiceUrl: "https://example.test/" + secret,
    invoicePdfUrl: "https://example.test/" + secret,
    periodStart: new Date("2025-01-01T00:00:00Z"),
    periodEnd: new Date("2025-02-01T00:00:00Z"),
    createdAt,
  }));
  await db.billingInvoice.createMany({ data: invoices });
  return invoices;
}
