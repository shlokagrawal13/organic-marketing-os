import {
  parseMonthlyPayments,
  parseOpeningPrices,
  parseActivePrices,
  parsePriceHistory,
  parseActivity,
  parseCancellationActivity,
  parseCreditActivity,
  parseFailureActivity,
  parsePublishedActivity,
  parsePublishingActivity,
  parseRenderActivity,
  parseUserActivity,
  activityRange,
  paymentRange,
  parsePaymentActivity,
  type ActivityRange,
} from "./platform-activity";
import { parseProviders, isMedia } from "./platform-providers";

// Only validated ISO dates, uppercase currency codes, fixed enums, nonnegative
// numbers and constant headers enter these CSVs. Never serialize raw API fields.
function csv(rows: (string | number)[][]) {
  return rows.map((row) => row.join(",")).join("\r\n") + "\r\n";
}
export function paymentCsv(
  raw: unknown,
  range: ActivityRange,
  currency: string,
) {
  const query = paymentRange.parse({ ...range, currency });
  const days = parsePaymentActivity(raw, query);
  return csv([
    [
      "recorded_day_utc",
      "currency",
      "paid_invoices",
      "amount_minor_units",
      "excluded_other_currency",
      "excluded_incomplete",
    ],
    ...days.map((d) => [
      d.day,
      currency,
      d.invoices,
      d.amount,
      d.other,
      d.incomplete,
    ]),
  ]);
}
export function providerCsv(raw: unknown, range: ActivityRange) {
  const providers = parseProviders(raw, range);
  return csv([
    [
      "start_utc",
      "end_utc",
      "record_type",
      "provider",
      "total",
      "succeeded",
      "failed",
      "unknown",
      "canceled",
      "in_progress",
      "unpriced",
      "estimated_usd",
      "reported_usd",
    ],
    ...providers.map((r) => [
      range.start,
      range.end,
      isMedia(r.provider) ? "media_job" : "text_attempt",
      r.provider,
      r.total,
      r.succeeded,
      r.failed,
      r.unknown,
      r.canceled,
      r.inProgress,
      r.unpriced,
      isMedia(r.provider) ? "" : (r.costUsd ?? ""),
      isMedia(r.provider) ? (r.costUsd ?? "") : "",
    ]),
  ]);
}

type DailyMetric =
  | "activity"
  | "credit-activity"
  | "failure-activity"
  | "render-activity"
  | "published-activity"
  | "publishing-activity"
  | "user-activity"
  | "cancellation-activity";

// Distinct range counts must come from the server. Daily counts may overlap.
export function dailyActivityCsv(
  raw: unknown,
  range: ActivityRange,
  metric: DailyMetric,
  unresolved = false,
) {
  activityRange.parse(range);
  function report<T extends { day: string }>(
    days: T[],
    columns: Record<string, (day: T) => number>,
    options: { distinct?: number[]; metadata?: Record<string, number> } = {},
  ) {
    const fields = Object.values(columns);
    const metadata = options.metadata ?? {};
    const counts = days.map((day) => fields.map((field) => field(day)));
    const totals =
      options.distinct ??
      fields.map((_, index) =>
        counts.reduce((sum, row) => sum + row[index], 0),
      );
    if (!totals.every(Number.isSafeInteger))
      throw Error("Activity totals exceed safe precision.");
    return csv([
      ["scope", "day_utc", ...Object.keys(columns), ...Object.keys(metadata)],
      ...days.map((day, i) => [
        "day",
        day.day,
        ...counts[i],
        ...Object.keys(metadata).map(() => ""),
      ]),
      ["range", "", ...totals, ...Object.values(metadata)],
    ]);
  }
  switch (metric) {
    case "activity":
      return report(parseActivity(raw, range), {
        new_users: (r) => r.users,
        new_organizations: (r) => r.organizations,
        new_content: (r) => r.content,
      });
    case "credit-activity":
      return report(parseCreditActivity(raw, range), {
        consumed: (r) => r.consumed,
        released: (r) => r.released,
        granted: (r) => r.granted,
        removed: (r) => r.removed,
      });
    case "failure-activity":
      return report(parseFailureActivity(raw, range), {
        text_ai: (r) => r.text,
        media: (r) => r.media,
        render: (r) => r.renders,
      });
    case "user-activity": {
      const { days, uniqueUsers } = parseUserActivity(raw, range);
      return report(
        days,
        { distinct_audited_users: (r) => r.users },
        { distinct: [uniqueUsers] },
      );
    }
    case "published-activity": {
      const { days, totals } = parsePublishedActivity(raw, range);
      return report(
        days,
        {
          distinct_items: (r) => r.items,
          distinct_revisions: (r) => r.revisions,
          confirmations: (r) => r.confirmations,
        },
        { distinct: [totals.items, totals.revisions, totals.confirmations] },
      );
    }
    case "publishing-activity": {
      const days = parsePublishingActivity(raw, range);
      return unresolved
        ? report(days, {
            reserved: (r) => r.reserved,
            submitting: (r) => r.submitting,
            unknown: (r) => r.unknown,
          })
        : report(days, {
            confirmed: (r) => r.confirmed,
            rejected: (r) => r.rejected,
            blocked: (r) => r.blocked,
          });
    }
    case "render-activity": {
      const { days, undatedAllTime } = parseRenderActivity(raw, range);
      return report(
        days,
        {
          succeeded: (r) => r.succeeded,
          failed: (r) => r.failed,
          canceled: (r) => r.canceled,
        },
        { metadata: { excluded_undated_all_time: undatedAllTime } },
      );
    }
    case "cancellation-activity": {
      const {
        days,
        activeAtStart,
        activeAtEnd,
        unknownAtEnd,
        canceledAtEnd,
        unclassified,
      } = parseCancellationActivity(raw, range);
      return report(
        days,
        {
          scheduled: (r) => r.scheduled,
          withdrawn: (r) => r.withdrawn,
          ended: (r) => r.ended,
        },
        {
          metadata: {
            cohort_active_at_start: activeAtStart,
            cohort_canceled_at_end: canceledAtEnd,
            unclassified_changes: unclassified,
            cohort_active_at_end: activeAtEnd,
            cohort_unknown_at_end: unknownAtEnd,
          },
        },
      );
    }
  }
}

export function openingPriceCsv(raw: unknown, range: ActivityRange) {
  const items = parseOpeningPrices(raw, range);
  return csv([
    [
      "start_utc",
      "end_utc",
      "opening_currency",
      "opening_workspaces",
      "opening_minor",
      "canceled",
      "canceled_opening_minor",
      "active_at_both_dates",
      "starter_to_growth",
      "growth_to_starter",
      "same_plan",
      "unclassified_plan",
      "missing_or_invalid_prices",
      "different_currencies",
      "higher",
      "lower",
      "unchanged",
      "increase_minor",
      "decrease_minor",
      "comparable_opening_minor",
      "comparable_closing_minor",
      "past_due_at_close",
      "unpaid_at_close",
      "paused_at_close",
      "trialing_at_close",
      "other_status_opening_minor",
    ],
    ...items.map(
      ({
        currency,
        workspaces,
        openingMinor,
        canceled,
        canceledMinor,
        movement: m,
        pastDue,
        unpaid,
        paused,
        trialing,
        otherOpeningMinor,
      }) => [
        range.start,
        range.end,
        currency ?? "",
        workspaces,
        openingMinor ?? "",
        canceled,
        canceledMinor ?? "",
        m.retained,
        m.upgrades,
        m.downgrades,
        m.sameTier,
        m.retained - m.upgrades - m.downgrades - m.sameTier,
        m.missingPrices,
        m.changedCurrency,
        m.increases,
        m.decreases,
        m.unchanged,
        m.increaseMinor,
        m.decreaseMinor,
        m.comparableOpeningMinor ?? "",
        m.comparableClosingMinor ?? "",
        pastDue,
        unpaid,
        paused,
        trialing,
        otherOpeningMinor ?? "",
      ],
    ),
  ]);
}

export function monthlyPaymentsCsv(
  raw: unknown,
  query: { end: string; currency: string },
) {
  const months = parseMonthlyPayments(raw, query);
  return csv([
    [
      "month_utc",
      "report_through_utc",
      "currency",
      "paid_invoices",
      "amount_minor_units",
      "excluded_other_currency",
      "excluded_incomplete",
    ],
    ...months
      .slice()
      .reverse()
      .map((m) => [
        m.day.slice(0, 7),
        query.end,
        query.currency,
        m.invoices,
        m.amount,
        m.other,
        m.incomplete,
      ]),
  ]);
}

export function activePriceCsv(raw: unknown, end: string) {
  const report = parseActivePrices(raw, end);
  return csv([
    ["through_utc", "currency", "active_workspaces", "monthly_list_minor"],
    ...report.items.map((row) => [
      report.end,
      row.currency,
      row.workspaces,
      row.monthlyMinor,
    ]),
    [report.end, "UNPRICED", report.unpriced, ""],
  ]);
}

export function priceHistoryCsv(raw: unknown, end: string) {
  const months = parsePriceHistory(raw, end);
  return csv([
    ["through_utc", "currency", "active_workspaces", "monthly_list_minor"],
    ...months.flatMap((month) => [
      ...month.items.map((row) => [
        month.end,
        row.currency,
        row.workspaces,
        row.monthlyMinor,
      ]),
      [month.end, "UNPRICED", month.unpriced, ""],
    ]),
  ]);
}
