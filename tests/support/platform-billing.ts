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

// Deliberately share timestamps so ordering depends on the event ID.
export async function seedCancellationHistory(workspace: string) {
  const event = (
    sequence: number,
    time: string,
    state: string,
    flag = false,
    organizationId = workspace,
  ) => {
    const prefix = organizationId;
    const type =
      state === "deleted" ? "subscription.canceled" : "subscription.upserted";
    const externalId = prefix + "-" + sequence;
    const providerCreatedAt = new Date(time + "Z");
    const externalSubscriptionId = "sub-" + prefix;
    const data =
      state === "deleted"
        ? { externalSubscriptionId }
        : {
            organizationId,
            externalSubscriptionId,
            planId: "fixture",
            status: state,
            cancelAtPeriodEnd: flag,
          };
    return {
      id: randomUUID(),
      organizationId,
      provider: "fixture",
      externalId,
      type,
      providerCreatedAt,
      payload: {
        id: externalId,
        type,
        created: providerCreatedAt.getTime() / 1000,
        data,
      },
      payloadHash: prefix,
      status: "PROCESSED",
      applied: true,
    };
  };
  const first = "2001-02-01T00:00:00",
    last = "2001-02-03T23:59:59";
  const pricedOpening = event(0, "2001-01-31T23:59:59", "ACTIVE");
  pricedOpening.provider = "stripe";
  Object.assign(pricedOpening.payload.data, {
    planId: "starter",
    monthlyPrice: { currency: "USD", minor: 2500 },
  });
  const reactivated = event(9, "2001-02-04T00:00:00", "ACTIVE");
  reactivated.provider = "stripe";
  Object.assign(reactivated.payload.data, {
    planId: "growth",
    monthlyPrice: { currency: "USD", minor: 3000 },
  });
  const events = [
    pricedOpening,
    event(2, first, "ACTIVE", true),
    event(1, first, "ACTIVE", true),
    event(3, first, "ACTIVE"),
    event(4, first, "ACTIVE", true),
    { ...event(5, "2001-02-02T00:00:00", "deleted"), applied: false },
    { ...event(6, "2001-02-02T00:00:01", "deleted"), status: "FAILED" },
    event(7, last, "deleted"),
    event(8, last, "CANCELED", true),
    reactivated,
  ];
  await db.billingEvent.createMany({ data: events });
  return {
    event,
    cleanup: () =>
      db.billingEvent.deleteMany({
        where: { id: { in: events.map((e) => e.id) } },
      }),
  };
}

export async function seedPlanHistory(
  organizationId: string,
  planId: string,
  otherPlan: string,
  secret: string,
) {
  const prefix = randomUUID();
  const events = [
    planId,
    planId,
    otherPlan,
    planId,
    planId,
    planId,
    planId,
    otherPlan,
  ].map((plan, index) => ({
    id: randomUUID(),
    organizationId,
    provider: "fixture",
    externalId: prefix + "-" + index,
    type: "subscription.upserted",
    providerCreatedAt: new Date("2025-03-01T00:00:00Z"),
    payload: {
      type: "subscription.upserted",
      data: {
        organizationId: index === 5 ? randomUUID() : organizationId,
        planId: plan,
        externalSubscriptionId: secret,
      },
    },
    payloadHash: secret,
    status: index === 4 ? "FAILED" : "PROCESSED",
    applied: index !== 3,
  }));
  await db.billingEvent.createMany({ data: events.slice().reverse() });
  return events;
}

export async function seedPaymentFailures(
  organizationId: string,
  secret: string,
) {
  const receivedAt = new Date("2026-01-02T03:00:00Z");
  const events = Array.from({ length: 14 }, (_, index) => ({
    id: randomUUID(),
    organizationId,
    provider: "fixture",
    externalId: randomUUID(),
    type: index === 11 ? "invoice.paid" : "invoice.payment_failed",
    status: index === 12 ? "FAILED" : "PROCESSED",
    applied: index !== 13,
    receivedAt,
    providerCreatedAt: new Date("2026-01-01T03:00:00Z"),
    processedAt: receivedAt,
    error: secret,
    payload: { secret },
    payloadHash: secret,
  }));
  await db.billingEvent.createMany({ data: events });
  return events;
}
