import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from "@nestjs/common";
import type { z } from "zod";
import {
  billingQuery,
  creditReversalPage,
  creditReversalQuery,
  billingHistoryQuery,
  webhookFailureQuery,
  webhookAttemptQuery,
  webhookFailurePage,
  webhookAttemptPage,
  webhookKind,
  paymentFailurePage,
  planHistoryQuery,
  planHistoryPage,
  billingState,
  billingStates,
  type BillingView,
} from "../../../packages/core/platform-billing";
import { billingEventSchema } from "../../../packages/core/billing";
import { Db, parse } from "./common";
import { PlatformGuard } from "./credits";

const paymentLinks = {
  provider: true,
  subscriptionId: true,
  subscription: { select: { organizationId: true } },
  billingEvent: {
    select: {
      id: true,
      organizationId: true,
      provider: true,
      type: true,
      status: true,
      applied: true,
    },
  },
} as const;

// A subscription may have been replaced since this invoice was recorded.
// Only the workspace must match the optional local link.
function paymentLinksMatch(invoice: {
  organizationId: string;
  provider: string;
  subscriptionId: string | null;
  subscription: { organizationId: string } | null;
  billingEvent: {
    organizationId: string | null;
    provider: string;
    type: string;
    status: string;
    applied: boolean;
  };
}) {
  const event = invoice.billingEvent;
  return (
    (invoice.subscriptionId === null ||
      invoice.subscription?.organizationId === invoice.organizationId) &&
    event.organizationId === invoice.organizationId &&
    event.provider === invoice.provider &&
    event.type === "invoice.paid" &&
    event.status === "PROCESSED" &&
    event.applied
  );
}

const commonFields = {
  id: true,
  organizationId: true,
  organization: { select: { name: true } },
  status: true,
  createdAt: true,
} as const;

type Scope = {
  organizationId?: string;
  createdAt?: { gte?: Date; lte?: Date };
  status?: { mode: "insensitive"; equals?: string; notIn?: string[] };
};

// Match status using equality, so underscores in PAST_DUE stay literal.
function scope(
  view: BillingView,
  q: z.output<ReturnType<typeof billingQuery>>,
): Scope {
  const where: Scope = {};
  if (q.organizationId) where.organizationId = q.organizationId;
  if (q.startDate || q.endDate)
    where.createdAt = {
      ...(q.startDate ? { gte: new Date(q.startDate) } : {}),
      ...(q.endDate ? { lte: new Date(q.endDate) } : {}),
    };
  if (q.status)
    where.status =
      q.status === "OTHER"
        ? { notIn: [...billingStates[view]], mode: "insensitive" }
        : { equals: q.status, mode: "insensitive" };
  return where;
}

const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];

@Controller("platform/billing")
@UseGuards(PlatformGuard)
export class PlatformBillingController {
  constructor(private db: Db) {}

  @Get("credit-reversals")
  async creditReversals(@Query() raw: Record<string, unknown>) {
    const { organizationId, take, cursor, kind } = parse(
      creditReversalQuery,
      raw,
    );
    // Only the signed test adapter currently produces these normalized events.
    const scope = {
      organizationId,
      provider: "test",
      status: "PROCESSED",
      applied: true,
      type: kind ?? { in: ["credits.refunded", "credits.expired"] },
    };
    return this.db.$transaction(
      async (tx) => {
        const anchor = cursor
          ? await tx.billingEvent.findFirst({
              where: { ...scope, id: cursor },
              select: { receivedAt: true },
            })
          : null;
        if (cursor && !anchor)
          throw new BadRequestException("Invalid credit reversal cursor");
        const events = await tx.billingEvent.findMany({
          where: {
            ...scope,
            ...(anchor
              ? {
                  OR: [
                    { receivedAt: { lt: anchor.receivedAt } },
                    { receivedAt: anchor.receivedAt, id: { lt: cursor } },
                  ],
                }
              : {}),
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: take + 1,
          select: {
            id: true,
            externalId: true,
            type: true,
            receivedAt: true,
            payload: true,
            providerCreatedAt: true,
          },
        });
        const page = events.slice(0, take).map((event) => ({
          ...event,
          key: "billing:test:" + event.externalId + ":" + event.type,
        }));
        const entries = await tx.creditEntry.findMany({
          where: {
            organizationId,
            operationKey: { in: page.map((row) => row.key) },
            kind: "ADJUSTMENT",
            reservedDelta: 0,
            actorId: null,
          },
          select: { operationKey: true, availableDelta: true, reference: true },
        });
        const ledger = new Map(
          entries.map((entry) => [entry.operationKey, entry]),
        );
        return creditReversalPage.parse({
          kind,
          cursor,
          take,
          organizationId,
          items: page.map((row) => {
            const entry = ledger.get(row.key);
            const event = billingEventSchema.safeParse(row.payload).data;
            const matches =
              entry &&
              event &&
              (event.type === "credits.refunded" ||
                event.type === "credits.expired") &&
              event.type === row.type &&
              event.id === row.externalId &&
              event.created * 1000 === row.providerCreatedAt.getTime() &&
              event.data.organizationId === organizationId &&
              event.data.reference === entry.reference &&
              entry.availableDelta === -event.data.credits;
            return {
              id: row.id,
              kind: row.type,
              receivedAt: row.receivedAt.toISOString(),
              creditsRemoved: matches ? -entry.availableDelta : null,
            };
          }),
          nextCursor: events.length > take ? page[take - 1].id : null,
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("webhook-attempts")
  async webhookAttempts(@Query() raw: Record<string, unknown>) {
    const {
      organizationId = null,
      take,
      cursor,
      eventId,
      invoiceId,
      outcome,
    } = parse(webhookAttemptQuery, raw);
    return this.db.$transaction(
      async (tx) => {
        // Resolve the invoice and its event in the same snapshot as pagination.
        let selectedEventId = eventId;
        if (invoiceId) {
          if (!organizationId)
            throw new BadRequestException("Invalid invoice history");
          const invoice = await tx.billingInvoice.findFirst({
            where: { id: invoiceId, organizationId },
            select: { organizationId: true, ...paymentLinks },
          });
          if (!invoice || !paymentLinksMatch(invoice))
            throw new BadRequestException("Invalid invoice history");
          selectedEventId = invoice.billingEvent.id;
        }
        // Include failures recorded before a successful retry.
        const scope = {
          event: { organizationId },
          ...(outcome ? { outcome } : {}),
          ...(selectedEventId ? { eventId: selectedEventId } : {}),
        };
        const anchor = cursor
          ? await tx.billingAttempt.findFirst({
              where: { ...scope, id: cursor },
              select: { sequence: true },
            })
          : null;
        if (cursor && !anchor)
          throw new BadRequestException("Invalid attempt cursor");
        const rows = await tx.billingAttempt.findMany({
          where: {
            ...scope,
            ...(anchor ? { sequence: { lt: anchor.sequence } } : {}),
          },
          orderBy: { sequence: "desc" },
          take: take + 1,
          select: {
            id: true,
            eventId: true,
            outcome: true,
            recordedAt: true,
            event: { select: { type: true } },
          },
        });
        return webhookAttemptPage.parse({
          ...(eventId ? { eventId } : {}),
          ...(cursor ? { cursor } : {}),
          ...(outcome ? { outcome } : {}),
          ...(invoiceId ? { invoiceId } : {}),
          organizationId,
          items: rows.slice(0, take).map(({ event, recordedAt, ...row }) => ({
            ...row,
            kind: webhookKind.catch("other").parse(event.type),
            recordedAt: recordedAt.toISOString(),
          })),
          nextCursor: rows.length > take ? rows[take - 1].id : null,
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("webhook-failures")
  async webhookFailures(@Query() raw: Record<string, unknown>) {
    const {
      organizationId = null,
      take,
      cursor,
    } = parse(webhookFailureQuery, raw);
    // Failed processing can precede tenant assignment. Never infer it from payloads.
    const scope = { organizationId, status: "FAILED" };
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const anchor = cursor
          ? await tx.billingEvent.findFirst({
              where: { ...scope, id: cursor },
              select: { receivedAt: true, id: true },
            })
          : null;
        if (cursor && !anchor)
          throw new BadRequestException("Invalid webhook cursor");
        const rows = await tx.billingEvent.findMany({
          where: {
            ...scope,
            ...(anchor
              ? {
                  OR: [
                    { receivedAt: { lt: anchor.receivedAt } },
                    { receivedAt: anchor.receivedAt, id: { lt: anchor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: take + 1,
          select: { id: true, type: true, receivedAt: true },
        });
        return webhookFailurePage.parse({
          organizationId,
          ...(cursor ? { cursor } : {}),
          items: rows.slice(0, take).map((row) => ({
            id: row.id,
            kind: webhookKind.catch("other").parse(row.type),
            receivedAt: row.receivedAt.toISOString(),
          })),
          nextCursor: rows.length > take ? rows[take - 1].id : null,
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("payment-failures")
  async paymentFailures(@Query() raw: Record<string, unknown>) {
    const { organizationId, take, cursor } = parse(billingHistoryQuery, raw);
    // Failure events are recorded independently of invoices. Never infer a
    // settlement or an invoice match from dates or provider payloads.
    const scope = {
      organizationId,
      type: "invoice.payment_failed",
      status: "PROCESSED",
      applied: true,
    };
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const anchor = cursor
          ? await tx.billingEvent.findFirst({
              where: { ...scope, id: cursor },
              select: { id: true, receivedAt: true },
            })
          : null;
        if (cursor && !anchor)
          throw new BadRequestException("Invalid payment history cursor");
        const rows = await tx.billingEvent.findMany({
          where: {
            ...scope,
            ...(anchor
              ? {
                  OR: [
                    { receivedAt: { lt: anchor.receivedAt } },
                    { receivedAt: anchor.receivedAt, id: { lt: anchor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: take + 1,
          select: { id: true, providerCreatedAt: true, receivedAt: true },
        });
        return paymentFailurePage.parse({
          organizationId,
          ...(cursor ? { cursor } : {}),
          items: rows.slice(0, take).map((row) => ({
            id: row.id,
            reportedAt: row.providerCreatedAt.toISOString(),
            receivedAt: row.receivedAt.toISOString(),
          })),
          nextCursor: rows.length > take ? rows[take - 1].id : null,
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("plan-history")
  async planHistory(@Query() raw: Record<string, unknown>) {
    const { organizationId, take, cursor } = parse(planHistoryQuery, raw);
    // Order tied ASCII event IDs like eventIsNewer. Compare the entire timeline
    // before paging, so a boundary cannot turn a renewal into a plan change.
    const rows = await this.db.$queryRaw<
      Array<{
        id: string;
        at: Date;
        name: string | null;
        previous: string | null;
        first: boolean;
      }>
    >`
WITH observed AS (
SELECT e.id,e."providerCreatedAt" AS at,e."externalId",p.id AS plan,p.name
FROM "BillingEvent" e
LEFT JOIN "BillingPlan" p ON p.id=e.payload #>> '{data,planId}'
AND jsonb_typeof(e.payload #> '{data,planId}')='string'
AND e.payload #>> '{data,organizationId}'=e."organizationId"
AND e.payload ->> 'type'=e.type
AND btrim(p.name)<>''
WHERE e."organizationId"=${organizationId}
AND e.type='subscription.upserted' AND e.status='PROCESSED' AND e.applied
), ordered AS (
SELECT *,row_number() OVER timeline AS seq,
lag(plan) OVER timeline AS prior,lag(name) OVER timeline AS previous
FROM observed WINDOW timeline AS (ORDER BY at,"externalId" COLLATE "C",id)
), visible AS (
SELECT * FROM ordered WHERE seq=1 OR plan IS DISTINCT FROM prior
)
SELECT id,at,name,previous,seq=1 AS first FROM visible
WHERE ${cursor ?? null}::text IS NULL OR seq <= (SELECT seq FROM visible WHERE id=${cursor ?? null})
ORDER BY seq DESC LIMIT ${take + (cursor ? 2 : 1)}
`;
    if (cursor && rows.shift()?.id !== cursor)
      throw new BadRequestException("Invalid plan history cursor");
    return planHistoryPage.parse({
      cursor,
      take,
      organizationId,
      items: rows.slice(0, take).map((row) => {
        const at = row.at.toISOString();
        if (!row.name) return { at, kind: "gap" };
        if (row.previous)
          return {
            at,
            kind: "changed",
            previous: row.previous,
            name: row.name,
          };
        return { at, kind: row.first ? "initial" : "resumed", name: row.name };
      }),
      nextCursor: rows.length > take ? rows[take - 1].id : null,
    });
  }

  @Get("subscriptions")
  subscriptions(@Query() query: Record<string, unknown>) {
    return this.list("subscriptions", query);
  }

  @Get("invoices")
  invoices(@Query() query: Record<string, unknown>) {
    return this.list("invoices", query);
  }

  private async list(view: BillingView, raw: Record<string, unknown>) {
    const query = parse(billingQuery(view), raw);
    const { cursor, take } = query;
    const filters = scope(view, query);
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        // Resolve the anchor inside the requested record type and active filters.
        // Use the immutable sort tuple for paging even if the row later disappears.
        const lookup = {
          where: { ...filters, id: cursor },
          select: { createdAt: true, id: true },
        };
        const anchor = cursor
          ? view === "subscriptions"
            ? await tx.billingSubscription.findFirst(lookup)
            : await tx.billingInvoice.findFirst(lookup)
          : null;
        if (cursor && !anchor)
          throw new BadRequestException(
            "Billing cursor no longer matches these filters.",
          );
        const where = anchor
          ? {
              ...filters,
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : filters;
        const options = { where, orderBy, take: take + 1 };
        // No provider identifiers, URLs, event payloads or free-text errors.
        const rows =
          view === "subscriptions"
            ? await tx.billingSubscription.findMany({
                ...options,
                select: {
                  ...commonFields,
                  plan: { select: { name: true } },
                  currentPeriodStart: true,
                  currentPeriodEnd: true,
                  cancelAtPeriodEnd: true,
                },
              })
            : await tx.billingInvoice.findMany({
                ...options,
                select: {
                  ...commonFields,
                  ...paymentLinks,
                  periodStart: true,
                  periodEnd: true,
                  amountDue: true,
                  amountPaid: true,
                  currency: true,
                  creditsGranted: true,
                },
              });
        return {
          view,
          appliedFilters: query,
          readOnly: true,
          nextCursor: rows.length > take ? rows[take - 1].id : null,
          items: rows.slice(0, take).map((row) => {
            const status = billingState(view, row.status);
            if (!("billingEvent" in row)) return { ...row, status };
            const {
              id,
              organizationId,
              organization,
              createdAt,
              periodStart,
              periodEnd,
              amountDue,
              amountPaid,
              creditsGranted,
              currency,
            } = row;
            const paymentLinksMatched = paymentLinksMatch(row);
            return {
              id,
              organizationId,
              organization,
              createdAt,
              status,
              periodStart,
              periodEnd,
              amountDue,
              amountPaid: paymentLinksMatched ? amountPaid : null,
              creditsGranted,
              currency:
                currency && /^[a-z]{3}$/i.test(currency)
                  ? currency.toUpperCase()
                  : null,
              paymentLinksMatched,
            };
          }),
        };
      },
      { isolationLevel: "RepeatableRead" },
    );
  }
}
