import { z } from "zod";

const day = z.iso.date().refine((value) => value >= "0001-01-01");
const ms = 86400000;
export const utcDay = (time = Date.now()) =>
  new Date(time).toISOString().slice(0, 10);
export const activityRange = z
  .strictObject({ start: day, end: day })
  .refine(
    ({ start, end }) =>
      start <= end &&
      end <= utcDay() &&
      Date.parse(end) - Date.parse(start) < 90 * ms,
    "Select 1 to 90 UTC days through today.",
  );
export type ActivityRange = z.infer<typeof activityRange>;
export function recentDays(count: 7 | 30 | 90): ActivityRange {
  const now = Date.now();
  return { start: utcDay(now - (count - 1) * ms), end: utcDay(now) };
}
export function adjacentActivityRange(
  range: ActivityRange,
  direction: -1 | 1,
): ActivityRange | null {
  if (!activityRange.safeParse(range).success) return null;
  const start = Date.parse(range.start);
  const end = Date.parse(range.end);
  const shift = direction * (end - start + ms);
  if (
    start + shift < Date.parse("0001-01-01") ||
    end + shift > Date.parse(utcDay())
  )
    return null;
  return { start: utcDay(start + shift), end: utcDay(end + shift) };
}
const count = z.int().nonnegative();
const response = z.strictObject({
  readOnly: z.literal(true),
  days: z
    .array(
      z.strictObject({
        day,
        users: count,
        organizations: count,
        content: count,
      }),
    )
    .min(1)
    .max(90),
});

export function activityDates({ start, end }: ActivityRange) {
  const first = Date.parse(start);
  return Array.from({ length: 1 + (Date.parse(end) - first) / ms }, (_, i) =>
    utcDay(first + i * ms),
  );
}
function validateDates(days: { day: string }[], range: ActivityRange) {
  const dates = activityDates(range);
  if (
    days.length !== dates.length ||
    days.some((row, i) => row.day !== dates[i])
  )
    throw Error("Activity dates do not match the requested period");
}
export function parseActivity(raw: unknown, range: ActivityRange) {
  const { days } = response.parse(raw);
  return checkedSeries(days, range, (row) => [
    row.users,
    row.organizations,
    row.content,
  ]);
}
const renderResponse = response.extend({
  days: z
    .array(
      z.strictObject({ day, succeeded: count, failed: count, canceled: count }),
    )
    .min(1)
    .max(90),
  undatedAllTime: count,
});
export function parseRenderActivity(raw: unknown, range: ActivityRange) {
  const result = renderResponse.parse(raw);
  checkedSeries(result.days, range, (row) => [
    row.succeeded,
    row.failed,
    row.canceled,
  ]);
  return result;
}

const publishingDay = z.strictObject({
  day,
  confirmed: count,
  rejected: count,
  blocked: count,
  reserved: count,
  submitting: count,
  unknown: count,
});
export type PublishingDay = z.infer<typeof publishingDay>;
const publishingResponse = response.extend({
  days: z.array(publishingDay).min(1).max(90),
});
export function parsePublishingActivity(raw: unknown, range: ActivityRange) {
  const { days } = publishingResponse.parse(raw);
  return checkedSeries(days, range, (row) => [
    row.confirmed,
    row.rejected,
    row.blocked,
    row.reserved,
    row.submitting,
    row.unknown,
  ]);
}

export const paymentRange = activityRange.safeExtend({
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export const paymentCurrencies = z.strictObject({
  readOnly: z.literal(true),
  range: activityRange,
  items: z
    .array(
      z.strictObject({
        currency: paymentRange.shape.currency,
        invoices: z.int().positive(),
        amount: count,
      }),
    )
    .max(26 ** 3)
    .refine(
      (rows) => new Set(rows.map((r) => r.currency)).size === rows.length,
    ),
});

const paymentDay = z
  .strictObject({
    day,
    invoices: count,
    amount: count,
    incomplete: count,
    other: count,
  })
  .refine((row) => row.invoices > 0 || row.amount === 0);
export type PaymentDay = z.infer<typeof paymentDay>;
const paymentResponse = response.extend({
  currency: paymentRange.shape.currency,
  days: z.array(paymentDay).min(1).max(90),
});
export function parsePaymentActivity(
  raw: unknown,
  query: z.infer<typeof paymentRange>,
) {
  const { days, currency } = paymentResponse.parse(raw);
  if (currency !== query.currency) throw Error("Unexpected payment currency");
  validateDates(days, query);
  validatePaymentTotals(days);
  return days;
}
function validatePaymentTotals(days: PaymentDay[]) {
  for (const field of ["amount", "invoices", "incomplete", "other"] as const) {
    if (!Number.isSafeInteger(days.reduce((n, row) => n + row[field], 0)))
      throw Error("Payment total exceeds safe precision");
  }
}

export const monthlyPaymentQuery = z.strictObject({
  end: day.refine((value) => value <= utcDay()),
  currency: paymentRange.shape.currency,
});
type MonthlyQuery = z.infer<typeof monthlyPaymentQuery>;

export function utcMonthStarts(end: string) {
  // Month indices avoid local time zones and Date.UTC's 1900 offset for years 1–99.
  const last = (Number(end.slice(0, 4)) - 1) * 12 + Number(end.slice(5, 7)) - 1;
  const starts: string[] = [];
  for (let index = Math.max(0, last - 11); index <= last; index++) {
    starts.push(
      String(Math.floor(index / 12) + 1).padStart(4, "0") +
        "-" +
        String((index % 12) + 1).padStart(2, "0") +
        "-01",
    );
  }
  return starts;
}
export const paymentMonthStarts = utcMonthStarts;
const monthlyPayments = monthlyPaymentQuery.extend({
  readOnly: z.literal(true),
  months: z.array(paymentDay).min(1).max(12),
});
export function parseMonthlyPayments(raw: unknown, query: MonthlyQuery) {
  const { currency, end, months } = monthlyPayments.parse(raw);
  const dates = paymentMonthStarts(query.end);
  if (
    end !== query.end ||
    currency !== query.currency ||
    months.length !== dates.length ||
    months.some((row, i) => row.day !== dates[i])
  )
    throw Error("Unexpected payment history");
  validatePaymentTotals(months);
  if (
    !Number.isSafeInteger(
      months.reduce(
        (total, row) => total + row.invoices + row.other + row.incomplete,
        0,
      ),
    )
  )
    throw Error("Monthly invoice count exceeds safe precision");
  return months;
}

// Today's UTC bucket can still receive invoices, even on the last day.
export function monthlyPaymentTrend(
  raw: unknown,
  query: MonthlyQuery,
  today = utcDay(),
) {
  const months = parseMonthlyPayments(raw, query);
  const partial =
    query.end >= today ||
    new Date(Date.parse(query.end) + ms).getUTCDate() !== 1;
  const index = months.length - (partial ? 2 : 1);
  const current = months[index];
  const previous = months[index - 1];
  const {
    amount,
    invoices,
    recordedDays: monthsWithPayments,
  } = paidTotals(months);
  const other = months.reduce((n, row) => n + row.other, 0);
  const incomplete = months.reduce((n, row) => n + row.incomplete, 0);
  return {
    months,
    partial,
    coverage: {
      total: Number(invoices) + other + incomplete,
      included: Number(invoices),
      amount: Number(amount),
      average: minorUnits(amount, invoices),
      other,
      incomplete,
      monthsWithPayments,
    },
    peak: Math.max(...months.map((row) => row.amount)),
    comparison:
      previous && current
        ? {
            previous: previous.day.slice(0, 7),
            current: current.day.slice(0, 7),
            amount: current.amount - previous.amount,
            invoices: current.invoices - previous.invoices,
          }
        : null,
  };
}

// Use the range sums, never the mean of daily averages. Cross products
// for two valid periods can exceed safe numeric precision.
function paidTotals(days: PaymentDay[]) {
  return days.reduce(
    (sum, day) => ({
      amount: sum.amount + BigInt(day.amount),
      invoices: sum.invoices + BigInt(day.invoices),
      recordedDays: sum.recordedDays + Number(day.invoices > 0),
    }),
    { amount: BigInt(0), invoices: BigInt(0), recordedDays: 0 },
  );
}

function minorUnits(amount: bigint, invoices: bigint, signed = false) {
  if (!invoices) return "Unavailable";
  const magnitude = amount < 0 ? -amount : amount;
  const hundred = BigInt(100);
  const rounded = (magnitude * hundred + invoices / BigInt(2)) / invoices;
  if (magnitude && !rounded)
    return amount < 0 ? "Down <0.01" : signed ? "Up <0.01" : "<0.01";
  const sign = amount < 0 ? "-" : signed && amount > 0 ? "+" : "";
  return (
    sign +
    (rounded / hundred).toLocaleString("en-US") +
    "." +
    String(rounded % hundred).padStart(2, "0")
  );
}

export function paymentSummary(days: PaymentDay[]) {
  const { amount, invoices, recordedDays } = paidTotals(days);
  return { average: minorUnits(amount, invoices), recordedDays };
}

export function comparePaymentAverages(
  current: PaymentDay[],
  previous: PaymentDay[],
) {
  const a = paidTotals(current),
    b = paidTotals(previous);
  return [
    {
      label: "Days with payments",
      prior: b.recordedDays,
      applied: a.recordedDays,
      change: a.recordedDays - b.recordedDays,
    },
    {
      label: "Average per invoice",
      prior: minorUnits(b.amount, b.invoices),
      applied: minorUnits(a.amount, a.invoices),
      change: minorUnits(
        a.amount * b.invoices - b.amount * a.invoices,
        a.invoices * b.invoices,
        true,
      ),
    },
  ];
}

// Both series come from parsePaymentActivity with the same applied currency.
export function comparePaymentPeriods(
  current: PaymentDay[],
  previous: PaymentDay[],
) {
  if (
    !current.length ||
    current.length !== previous.length ||
    Date.parse(current[0].day) -
      Date.parse(previous[previous.length - 1].day) !==
      ms
  )
    throw Error("Expected adjacent payment periods of equal length");
  return (["invoices", "amount", "other", "incomplete"] as const).map(
    (field) => {
      const sum = (days: PaymentDay[]) =>
        days.reduce((n, row) => n + row[field], 0);
      const applied = sum(current),
        prior = sum(previous);
      return { field, applied, prior, change: applied - prior };
    },
  );
}

const cancellationDay = z.strictObject({
  day,
  scheduled: count,
  withdrawn: count,
  ended: count,
});
export type CancellationDay = z.infer<typeof cancellationDay>;
const cancellationResponse = response
  .extend({
    days: z.array(cancellationDay).min(1).max(90),
    activeAtStart: count,
    activeAtEnd: count,
    unknownAtEnd: count,
    canceledAtEnd: count,
    unclassified: count,
  })
  .refine(
    (x) =>
      x.canceledAtEnd + x.activeAtEnd <= x.activeAtStart &&
      x.unknownAtEnd <= x.unclassified &&
      Number.isSafeInteger(x.activeAtStart + x.unknownAtEnd),
  );
export function parseCancellationActivity(raw: unknown, range: ActivityRange) {
  const result = cancellationResponse.parse(raw);
  checkedSeries(result.days, range, (row) => [
    row.scheduled,
    row.withdrawn,
    row.ended,
  ]);
  return result;
}

const publishedFields = {
  items: count,
  revisions: count,
  confirmations: count,
};
const publishedCounts = z.strictObject(publishedFields);
export type PublishedCounts = z.infer<typeof publishedCounts>;
const publishedResponse = response.extend({
  days: z
    .array(z.strictObject({ day, ...publishedFields }))
    .min(1)
    .max(90),
  totals: publishedCounts,
});
export function parsePublishedActivity(raw: unknown, range: ActivityRange) {
  const result = publishedResponse.parse(raw);
  const { days, totals } = result;
  validateDates(days, range);
  for (const row of [...days, totals]) {
    if (
      row.items > row.revisions ||
      row.revisions > row.confirmations ||
      (!row.items && row.confirmations)
    )
      throw Error("Inconsistent published counts");
  }
  for (const key of ["items", "revisions", "confirmations"] as const) {
    const values = days.map((d) => d[key]);
    const sum = values.reduce((a, b) => a + b, 0);
    if (
      !Number.isSafeInteger(sum) ||
      totals[key] < Math.max(...values) ||
      totals[key] > sum ||
      (key === "confirmations" && totals[key] !== sum)
    )
      throw Error("Inconsistent published total");
  }
  return result;
}

// All counts must be safe both per day and when summed for the footer.
function checkedSeries<T extends { day: string }>(
  days: T[],
  range: ActivityRange,
  columns: (row: T) => number[],
) {
  validateDates(days, range);
  const totals: number[] = [];
  for (const row of days)
    columns(row).forEach((value, i) => {
      totals[i] = (totals[i] ?? 0) + value;
      if (!Number.isSafeInteger(totals[i]))
        throw Error("Activity total exceeds safe precision.");
    });
  return days;
}
const creditSeries = z.strictObject({
  readOnly: z.literal(true),
  days: z
    .array(
      z.strictObject({
        day,
        consumed: count,
        released: count,
        granted: count,
        removed: count,
      }),
    )
    .min(1)
    .max(90),
});
export function parseCreditActivity(raw: unknown, range: ActivityRange) {
  return checkedSeries(creditSeries.parse(raw).days, range, (row) => [
    row.consumed,
    row.released,
    row.granted,
    row.removed,
  ]);
}

const failureSeries = z.strictObject({
  readOnly: z.literal(true),
  days: z
    .array(z.strictObject({ day, text: count, media: count, renders: count }))
    .min(1)
    .max(90),
});
export function parseFailureActivity(raw: unknown, range: ActivityRange) {
  return checkedSeries(failureSeries.parse(raw).days, range, (row) => [
    row.text,
    row.media,
    row.renders,
  ]);
}

const userSeries = z.strictObject({
  readOnly: z.literal(true),
  days: z
    .array(z.strictObject({ day, users: count }))
    .min(1)
    .max(90),
  uniqueUsers: count,
});
export function parseUserActivity(raw: unknown, range: ActivityRange) {
  const report = userSeries.parse(raw);
  const counts = checkedSeries(report.days, range, (row) => [row.users]).map(
    (row) => row.users,
  );
  if (
    report.uniqueUsers < Math.max(...counts) ||
    report.uniqueUsers > counts.reduce((a, b) => a + b, 0)
  )
    throw Error("Invalid distinct user total.");
  return report;
}

type ChurnCohort = Pick<
  ReturnType<typeof parseCancellationActivity>,
  | "activeAtStart"
  | "canceledAtEnd"
  | "activeAtEnd"
  | "unknownAtEnd"
  | "unclassified"
>;

export function formatActivityRate(value: number | null) {
  if (value === null) return "Unavailable";
  if (value > 0 && value < 0.0001) return "<0.01%";
  if (value < 1 && value > 0.9999) return ">99.99%";
  return value.toLocaleString("en-US", {
    style: "percent",
    maximumFractionDigits: 2,
  });
}

export function formatRateChange(before: number | null, after: number | null) {
  const delta =
    before === null || after === null ? null : (after - before) * 100;
  return delta === null
    ? "Unavailable"
    : delta !== 0 && Math.abs(delta) < 0.01
      ? delta > 0
        ? "Up <0.01 pp"
        : "Down <0.01 pp"
      : delta.toLocaleString("en-US", {
          signDisplay: "exceptZero",
          maximumFractionDigits: 2,
        }) + " pp";
}

export function compareChurn(current: ChurnCohort, previous: ChurnCohort) {
  const rate = (group: ChurnCohort) =>
    group.activeAtStart ? group.canceledAtEnd / group.activeAtStart : null;
  const before = rate(previous),
    after = rate(current);
  const counts = [
    ["Active at start (known close)", "activeAtStart"],
    ["Active at close", "activeAtEnd"],
    ["Unknown at close", "unknownAtEnd"],
    ["Canceled at close", "canceledAtEnd"],
    ["Unclassified changes", "unclassified"],
  ] as const;

  return [
    ...counts.map(([label, key]) => ({
      label,
      prior: previous[key],
      applied: current[key],
      change: current[key] - previous[key],
    })),
    {
      label: "Churn rate",
      prior: formatActivityRate(before),
      applied: formatActivityRate(after),
      change: formatRateChange(before, after),
    },
  ];
}

const priceMovement = z
  .strictObject({
    retained: z.int().nonnegative(),
    increases: z.int().nonnegative(),
    decreases: z.int().nonnegative(),
    unchanged: z.int().nonnegative(),
    upgrades: z.int().nonnegative(),
    downgrades: z.int().nonnegative(),
    sameTier: z.int().nonnegative(),
    missingPrices: z.int().nonnegative(),
    changedCurrency: z.int().nonnegative(),
    comparableOpeningMinor: z.int().nonnegative().nullable(),
    comparableClosingMinor: z.int().nonnegative().nullable(),
    increaseMinor: z.int().nonnegative(),
    decreaseMinor: z.int().nonnegative(),
  })
  .refine(
    (m) =>
      (m.increases + m.decreases + m.unchanged === 0
        ? m.comparableOpeningMinor === null && m.comparableClosingMinor === null
        : m.comparableOpeningMinor !== null &&
          m.comparableClosingMinor !== null &&
          m.comparableOpeningMinor >= m.decreaseMinor &&
          m.comparableClosingMinor >= m.increaseMinor &&
          m.comparableOpeningMinor - m.decreaseMinor ===
            m.comparableClosingMinor - m.increaseMinor) &&
      m.upgrades + m.downgrades + m.sameTier <= m.retained &&
      m.increases +
        m.decreases +
        m.unchanged +
        m.missingPrices +
        m.changedCurrency ===
        m.retained &&
      (m.increases === 0
        ? m.increaseMinor === 0
        : m.increaseMinor >= m.increases) &&
      (m.decreases === 0
        ? m.decreaseMinor === 0
        : m.decreaseMinor >= m.decreases),
  );
const openingPriceRow = z
  .strictObject({
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    workspaces: z.int().positive(),
    canceled: z.int().nonnegative(),
    openingMinor: z.int().nonnegative().nullable(),
    canceledMinor: z.int().nonnegative().nullable(),
    pastDue: z.int().nonnegative(),
    unpaid: z.int().nonnegative(),
    paused: z.int().nonnegative(),
    trialing: z.int().nonnegative(),
    otherOpeningMinor: z.int().nonnegative().nullable(),
    movement: priceMovement,
  })
  .refine(
    (r) =>
      r.canceled +
        r.movement.retained +
        r.pastDue +
        r.unpaid +
        r.paused +
        r.trialing ===
        r.workspaces &&
      (r.currency === null
        ? r.openingMinor === null &&
          r.canceledMinor === null &&
          r.otherOpeningMinor === null &&
          r.movement.missingPrices === r.movement.retained &&
          r.movement.increases + r.movement.decreases + r.movement.unchanged ===
            0
        : r.openingMinor !== null &&
          r.canceledMinor !== null &&
          r.otherOpeningMinor !== null &&
          (r.workspaces > r.canceled + r.movement.retained ||
            r.otherOpeningMinor === 0) &&
          r.canceledMinor + r.otherOpeningMinor + r.movement.decreaseMinor <=
            r.openingMinor &&
          (r.movement.comparableOpeningMinor ?? 0) <=
            r.openingMinor - r.canceledMinor - r.otherOpeningMinor &&
          (r.movement.increases +
            r.movement.decreases +
            r.movement.unchanged !==
            r.movement.retained ||
            (r.movement.comparableOpeningMinor ?? 0) ===
              r.openingMinor - r.canceledMinor - r.otherOpeningMinor) &&
          (r.canceled > 0 || r.canceledMinor === 0) &&
          (r.canceled !== r.workspaces || r.canceledMinor === r.openingMinor)),
  );

export function parseOpeningPrices(raw: unknown, expected: ActivityRange) {
  const report = z
    .strictObject({
      readOnly: z.literal(true),
      range: activityRange,
      items: z.array(openingPriceRow),
    })
    .parse(raw);
  if (
    report.range.start !== expected.start ||
    report.range.end !== expected.end ||
    new Set(report.items.map((row) => row.currency)).size !==
      report.items.length
  )
    throw new Error("Invalid opening price report.");
  return report.items;
}

export const reportEndQuery = z.strictObject({
  end: day.refine((value) => value <= utcDay()),
});
export const activePriceQuery = reportEndQuery;
const activePriceReport = activePriceQuery.extend({
  readOnly: z.literal(true),
  active: count,
  unpriced: count,
  items: z.array(
    z.strictObject({
      currency: z.string().regex(/^[A-Z]{3}$/),
      workspaces: z.int().positive(),
      monthlyMinor: count,
    }),
  ),
});
export function parseActivePrices(raw: unknown, end: string) {
  const report = activePriceReport.parse(raw);
  if (
    report.end !== end ||
    new Set(report.items.map((row) => row.currency)).size !==
      report.items.length ||
    report.items.reduce((n, row) => n + row.workspaces, report.unpriced) !==
      report.active
  )
    throw new Error("Invalid active price report.");
  return report;
}

export function priceCutoffs(end: string) {
  const starts = paymentMonthStarts(activePriceQuery.parse({ end }).end);
  return starts.map((_, i) =>
    i === starts.length - 1 ? end : utcDay(Date.parse(starts[i + 1]) - ms),
  );
}
const priceHistory = activePriceQuery.extend({
  readOnly: z.literal(true),
  months: z.array(z.unknown()).min(1).max(12),
});
export function parsePriceHistory(raw: unknown, end: string) {
  const report = priceHistory.parse(raw),
    dates = priceCutoffs(end);
  if (report.end !== end || report.months.length !== dates.length)
    throw new Error("Invalid subscription history range.");
  return report.months.map((month, i) => parseActivePrices(month, dates[i]));
}
