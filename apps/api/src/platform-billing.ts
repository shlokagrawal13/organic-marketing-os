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
  billingState,
  billingStates,
  type BillingView,
} from "../../../packages/core/platform-billing";
import { Db, parse } from "./common";
import { PlatformGuard } from "./credits";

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
    // Resolve the anchor inside the requested record type and active filters.
    // Use the immutable sort tuple for paging even if the row later disappears.
    const lookup = {
      where: { ...filters, id: cursor },
      select: { createdAt: true, id: true },
    };
    const anchor = cursor
      ? view === "subscriptions"
        ? await this.db.billingSubscription.findFirst(lookup)
        : await this.db.billingInvoice.findFirst(lookup)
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
        ? await this.db.billingSubscription.findMany({
            ...options,
            select: {
              ...commonFields,
              plan: { select: { name: true } },
              currentPeriodStart: true,
              currentPeriodEnd: true,
              cancelAtPeriodEnd: true,
            },
          })
        : await this.db.billingInvoice.findMany({
            ...options,
            select: {
              ...commonFields,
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
      readOnly: true,
      nextCursor: rows.length > take ? rows[take - 1].id : null,
      items: rows.slice(0, take).map((row) => ({
        ...row,
        status: billingState(view, row.status),
        ...("currency" in row
          ? {
              currency:
                row.currency && /^[a-z]{3}$/i.test(row.currency)
                  ? row.currency.toUpperCase()
                  : null,
            }
          : {}),
      })),
    };
  }
}
