import {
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
