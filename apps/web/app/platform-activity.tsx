import { useRef, useState } from "react";
import { VerifiedExport } from "./platform-verified-export";
import {
  monthlyPaymentsCsv,
  openingPriceCsv,
  activePriceCsv,
  priceHistoryCsv,
  dailyActivityCsv,
  paymentCsv,
  providerCsv,
} from "../../../packages/core/platform-report-csv";
import {
  parseCreditActivity,
  parseFailureActivity,
  parseUserActivity,
  activityRange,
  adjacentActivityRange,
  parseCancellationActivity,
  compareChurn,
  formatActivityRate,
  paymentCurrencies,
  parsePaymentActivity,
  monthlyPaymentTrend,
  parseOpeningPrices,
  parseActivePrices,
  parsePriceHistory,
  comparePaymentPeriods,
  paymentSummary,
  comparePaymentAverages,
  type PaymentDay,
  type ActivityRange,
  parseActivity,
  parseRenderActivity,
  parsePublishedActivity,
  parsePublishingActivity,
  recentDays,
  utcDay,
} from "../../../packages/core/platform-activity";
import {
  parseProviders,
  compareProviderCosts,
  compareProviderFailures,
  providerOutcomeTotals,
  providerFailureSummary,
  providerLabels,
  isMedia,
} from "../../../packages/core/platform-providers";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 12,
  minimumFractionDigits: 2,
});
const metrics = {
  "user-activity": "Audited users",
  "failure-activity": "Failed jobs",
  "credit-activity": "Credit usage",
  activity: "New records",
  "provider-activity": "Providers",
  "payment-activity": "Payments",
  "cancellation-activity": "Cancellations",
  "render-activity": "Render outcomes",
  "publishing-activity": "Publishing",
  "published-activity": "Published content",
} as const;
type Metric = keyof typeof metrics;
function chart(
  raw: unknown,
  range: Parameters<typeof parseActivity>[1],
  metric: Metric,
  currency: string,
) {
  if (metric === "credit-activity") {
    return {
      headers: ["Consumed", "Released", "Granted", "Removed"],
      undatedAllTime: null,
      rows: parseCreditActivity(raw, range).map(
        ({ day, consumed, released, granted, removed }) => ({
          day,
          values: [consumed, released, granted, removed],
        }),
      ),
    };
  }
  if (metric === "failure-activity") {
    return {
      headers: ["Text AI", "Media", "Render"],
      undatedAllTime: null,
      rows: parseFailureActivity(raw, range).map(
        ({ day, text, media, renders }) => ({
          day,
          values: [text, media, renders],
        }),
      ),
    };
  }
  if (metric === "user-activity") {
    const { days, uniqueUsers } = parseUserActivity(raw, range);
    return {
      headers: ["Distinct users"],
      distinctTotals: [uniqueUsers],
      undatedAllTime: null,
      rows: days.map(({ day, users }) => ({ day, values: [users] })),
    };
  }
  if (metric === "provider-activity")
    return {
      providers: parseProviders(raw, range),
    };
  if (metric === "cancellation-activity") {
    const { days, ...cohort } = parseCancellationActivity(raw, range);
    return {
      headers: ["Scheduled", "Withdrawn", "Ended"],
      cohort,
      undatedAllTime: null,
      rows: days.map(({ day, scheduled, withdrawn, ended }) => ({
        day,
        values: [scheduled, withdrawn, ended],
      })),
    };
  }
  if (metric === "payment-activity") {
    const days = parsePaymentActivity(raw, { ...range, currency });
    return {
      paymentDays: days,
      payment: paymentSummary(days),
      headers: ["Invoices", currency + " minor units"],
      undatedAllTime: null,
      exclusions: {
        other: days.reduce((n, d) => n + d.other, 0),
        incomplete: days.reduce((n, d) => n + d.incomplete, 0),
      },
      rows: days.map(({ day, invoices, amount }) => ({
        day,
        values: [invoices, amount],
      })),
    };
  }
  if (metric === "published-activity") {
    const { days, totals } = parsePublishedActivity(raw, range);
    return {
      headers: ["Items", "Revisions", "Confirmed"],
      undatedAllTime: null,
      distinctTotals: [totals.items, totals.revisions, totals.confirmations],
      rows: days.map(({ day, items, revisions, confirmations }) => ({
        day,
        values: [items, revisions, confirmations],
      })),
    };
  }
  if (metric === "publishing-activity") {
    const days = parsePublishingActivity(raw, range);
    return {
      headers: ["Confirmed", "Rejected", "Blocked"],
      undatedAllTime: null,
      rows: days.map(({ day, confirmed, rejected, blocked }) => ({
        day,
        values: [confirmed, rejected, blocked],
      })),
      pending: days.map(({ day, reserved, submitting, unknown }) => ({
        day,
        values: [reserved, submitting, unknown],
      })),
    };
  }
  if (metric === "render-activity") {
    const { days, undatedAllTime } = parseRenderActivity(raw, range);
    return {
      headers: ["Succeeded", "Failed", "Canceled"],
      undatedAllTime,
      rows: days.map(({ day, succeeded, failed, canceled }) => ({
        day,
        values: [succeeded, failed, canceled],
      })),
    };
  }
  return {
    headers: ["Users", "Orgs", "Content"],
    undatedAllTime: null,
    rows: parseActivity(raw, range).map(
      ({ day, users, organizations, content }) => ({
        day,
        values: [users, organizations, content],
      }),
    ),
  };
}
function PriceHistory({
  end,
  onDenied,
}: {
  end: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const path =
    "/platform/overview/price-history?" + new URLSearchParams({ end });
  const serialize = (raw: unknown) => priceHistoryCsv(raw, end);
  return (
    <section aria-label="Monthly list price history">
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide monthly prices" : "Show monthly prices"}
      </button>
      {open && (
        <PlatformRead
          path={path}
          onDenied={onDenied}
          parse={(raw) => ({
            months: parsePriceHistory(raw, end),
            displayed: serialize(raw),
          })}
        >
          {({ months, displayed }) => (
            <>
              <p>
                Monthly snapshots through {end} UTC, newest first. The last
                period stops at the selected date. Today is partial. Amounts
                show active list prices in each currency’s minor units, before
                discounts and tax. These are not payments or net MRR.
              </p>
              <VerifiedExport
                label="Export monthly prices CSV"
                filename={"monthly-prices-" + end + ".csv"}
                path={path}
                displayed={displayed}
                serialize={serialize}
                onDenied={onDenied}
              />
              <ol>
                {[...months].reverse().map((month) => (
                  <li key={month.end}>
                    <strong>{month.end}</strong> · {month.active} active ·{" "}
                    {month.unpriced} unpriced
                    {month.items.length ? (
                      <ul>
                        {month.items.map((row) => (
                          <li key={row.currency}>
                            {row.currency} {row.monthlyMinor} minor units (
                            {row.workspaces}{" "}
                            {row.workspaces === 1 ? "workspace" : "workspaces"})
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>
                        {month.active
                          ? "No verified price"
                          : "No active subscription recorded"}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </PlatformRead>
      )}
    </section>
  );
}

function ActivePrices({
  end,
  onDenied,
}: {
  end: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const path =
    "/platform/overview/active-prices?" + new URLSearchParams({ end });
  const serialize = (raw: unknown) => activePriceCsv(raw, end);
  return (
    <section aria-label="Active monthly list prices">
      <button
        className="button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide active prices" : "Show active prices"}
      </button>
      {open && (
        <PlatformRead
          path={path}
          onDenied={onDenied}
          parse={(raw) => parseActivePrices(raw, end)}
        >
          {(report) => (
            <>
              <p>
                <strong>Active subscriptions through {report.end} UTC</strong>
              </p>
              <p>
                Monthly price recorded for {report.active - report.unpriced} of{" "}
                {report.active} active workspaces. Price unavailable for{" "}
                {report.unpriced}.
              </p>
              <p>
                Includes workspaces that joined during the period. These are
                list prices before discounts and tax. They do not measure
                payments or net monthly recurring revenue.
              </p>
              {report.active === 0 ? (
                <p>No active workspaces in recorded subscription history.</p>
              ) : report.items.length === 0 ? (
                <p>No verified monthly prices available.</p>
              ) : (
                <ul>
                  {report.items.map((row) => (
                    <li key={row.currency}>
                      <strong>
                        {row.currency} {row.monthlyMinor} minor units
                      </strong>{" "}
                      across {row.workspaces}{" "}
                      {row.workspaces === 1 ? "workspace" : "workspaces"}
                    </li>
                  ))}
                </ul>
              )}
              {report.active > 0 && (
                <VerifiedExport
                  label="Export active prices CSV"
                  path={path}
                  filename={"active-prices-" + end + ".csv"}
                  displayed={serialize(report)}
                  serialize={serialize}
                  onDenied={onDenied}
                />
              )}
            </>
          )}
        </PlatformRead>
      )}
    </section>
  );
}

function OpeningPrices({
  range,
  onDenied,
}: {
  range: ActivityRange;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const path =
    "/platform/overview/opening-prices?" + new URLSearchParams(range);
  const serialize = (raw: unknown) => openingPriceCsv(raw, range);
  return (
    <section aria-label="Subscription price history">
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide opening prices" : "Show opening prices"}
      </button>
      {open && (
        <PlatformRead
          path={path}
          onDenied={onDenied}
          parse={(raw) => ({
            rows: parseOpeningPrices(raw, range),
            displayed: serialize(raw),
          })}
        >
          {({ rows, displayed }) => (
            <>
              {rows.length > 0 && (
                <VerifiedExport
                  label="Export price CSV"
                  path={path}
                  filename={
                    "subscription-prices-" +
                    range.start +
                    "-" +
                    range.end +
                    ".csv"
                  }
                  displayed={displayed}
                  serialize={serialize}
                  onDenied={onDenied}
                />
              )}
              <p>
                Active workspaces at the start of {range.start} UTC with a known
                status at the close of {range.end} UTC. Prices come from the
                last applied subscription event before the start. Each currency
                uses its own minor units. Discounts, tax and payments are
                excluded. Price changes compare the two endpoints, including
                reactivations.
              </p>
              {rows.length === 0 && (
                <p>No eligible workspaces for these dates.</p>
              )}
              {rows.map((r) => {
                const m = r.movement;
                const compared = m.increases + m.decreases + m.unchanged;
                return (
                  <div key={r.currency ?? "unknown"}>
                    <p>
                      {r.currency === null ? (
                        <>
                          <strong>Price unavailable</strong> — {r.workspaces}{" "}
                          workspaces, {r.canceled} canceled. Earlier records and
                          unsupported pricing are excluded from amounts.
                        </>
                      ) : (
                        <>
                          <strong>{r.currency} monthly list price</strong> —{" "}
                          {r.openingMinor} across {r.workspaces} workspaces.
                          Canceled at close ({r.canceled}): {r.canceledMinor}.
                          Share of opening price:{" "}
                          {r.openingMinor && r.canceledMinor != null
                            ? (
                                (100 * r.canceledMinor) /
                                r.openingMinor
                              ).toFixed(2) + "%"
                            : "Unavailable"}
                          .
                        </>
                      )}
                    </p>
                    <p>
                      <strong>Other statuses at close</strong>
                      <br />
                      Past due: {r.pastDue}. Unpaid: {r.unpaid}. Paused:{" "}
                      {r.paused}. Trialing: {r.trialing}.
                      {r.workspaces > m.retained + r.canceled && (
                        <>
                          {" "}
                          Combined opening list price for these statuses:{" "}
                          {r.otherOpeningMinor === null
                            ? "Unavailable"
                            : r.otherOpeningMinor +
                              " " +
                              r.currency +
                              " minor units"}
                          . These workspaces are excluded from cancellations and
                          active price changes.
                        </>
                      )}
                    </p>
                    {m.retained > 0 && (
                      <p>
                        <strong>Active at both dates</strong>
                        <br />
                        Starter to Growth: {m.upgrades}. Growth to Starter:{" "}
                        {m.downgrades}. Same plan: {m.sameTier}. Unclassified:{" "}
                        {m.retained - m.upgrades - m.downgrades - m.sameTier}.
                        <br />
                        Plans compare the same Stripe subscription at the start
                        and end only. Changes in between are not counted.
                        <br />
                        List prices — {compared} of {m.retained} comparable.{" "}
                        Missing or invalid prices: {m.missingPrices}. Different
                        currencies: {m.changedCurrency}.
                        {compared > 0 &&
                          m.comparableOpeningMinor !== null &&
                          m.comparableClosingMinor !== null && (
                            <>
                              {" "}
                              Comparable monthly totals:{" "}
                              {m.comparableOpeningMinor} to{" "}
                              {m.comparableClosingMinor} {r.currency} minor
                              units. Change:{" "}
                              {m.comparableOpeningMinor === 0
                                ? "Unavailable (zero opening price)"
                                : (
                                    ((m.comparableClosingMinor -
                                      m.comparableOpeningMinor) *
                                      100) /
                                    m.comparableOpeningMinor
                                  ).toFixed(2) + "%"}
                              .
                              <br />
                              Higher ({m.increases}): +{m.increaseMinor}. Lower
                              ({m.decreases}): −{m.decreaseMinor}. Unchanged:{" "}
                              {m.unchanged}. Net list price change:{" "}
                              {m.increaseMinor - m.decreaseMinor} {r.currency}{" "}
                              minor units.
                            </>
                          )}
                      </p>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </PlatformRead>
      )}
    </section>
  );
}
function ProviderOutcomes({
  groups,
}: {
  groups: ReturnType<typeof parseProviders>;
}) {
  const rows = providerOutcomeTotals(groups);
  if (!rows.length) return null;
  return (
    <>
      <table className={styles.activity + " " + styles.outcomes}>
        <caption>Provider outcomes by workload</caption>
        <thead>
          <tr>
            <th scope="col">Workload</th>
            <th scope="col">Failure rate</th>
            <th scope="col">Resolution rate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {(
                [
                  [row.failed, row.resolved, row.failureRate],
                  [row.resolved, row.total, row.coverage],
                ] as const
              ).map(([count, total, rate], index) => (
                <td key={index}>
                  {rate === null ? (
                    "Unavailable"
                  ) : (
                    <>
                      {count.toLocaleString("en-US")} of{" "}
                      {total.toLocaleString("en-US")} (
                      {formatActivityRate(rate)})
                      <span
                        aria-hidden="true"
                        style={{ width: rate * 100 + "%" }}
                      />
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Bars use a scale of 0 to 100%. Resolved means succeeded or failed. These
        records do not measure live availability.
      </p>
      {rows.map((row) => (
        <p key={row.label}>
          {row.label} outside the failure rate —{" "}
          {row.unknown.toLocaleString("en-US")} unknown
          {row.media && (
            <>
              , {row.inProgress.toLocaleString("en-US")} in progress,{" "}
              {row.canceled.toLocaleString("en-US")} canceled
            </>
          )}
          .
        </p>
      ))}
    </>
  );
}

function MonthlyHistory({
  end,
  currency,
  onDenied,
}: {
  end: string;
  currency: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const query = { end, currency };
  const path =
    "/platform/overview/monthly-payments?" + new URLSearchParams(query);
  const serialize = (raw: unknown) => monthlyPaymentsCsv(raw, query);
  return (
    <section aria-label="Monthly payment history">
      <button
        className="button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide monthly history" : "Show monthly history"}
      </button>
      {open && (
        <PlatformRead
          path={path}
          onDenied={onDenied}
          parse={(raw) => ({
            ...monthlyPaymentTrend(raw, query),
            displayed: serialize(raw),
          })}
        >
          {({ months, displayed, peak, partial, comparison, coverage }) => (
            <>
              <VerifiedExport
                label="Export monthly CSV"
                path={path}
                filename={"monthly-payments-" + currency + "-" + end + ".csv"}
                displayed={displayed}
                serialize={serialize}
                onDenied={onDenied}
              />
              <p>
                Up to 12 calendar months through the applied end date,
                independent of the daily start date. Amounts use invoice
                recording dates and exclude other currencies and incomplete
                invoices. This history does not measure net revenue.
                {partial && (
                  <strong>
                    {" "}
                    {end.slice(0, 7)} is partial and excluded from the
                    comparison.
                  </strong>
                )}
              </p>
              <p>
                Across {months[0].day} to {end} UTC (including any partial
                month), {coverage.included.toLocaleString("en-US")} of{" "}
                {coverage.total.toLocaleString("en-US")} paid invoices
                contribute to the {currency} total. Other currencies:{" "}
                {coverage.other.toLocaleString("en-US")}. Incomplete:{" "}
                {coverage.incomplete.toLocaleString("en-US")}.
              </p>
              <p>
                {coverage.included ? (
                  <>
                    Recorded total: {coverage.amount.toLocaleString("en-US")}{" "}
                    {currency} minor units across {coverage.monthsWithPayments}{" "}
                    of {months.length} months. Average per included invoice:{" "}
                    {coverage.average} minor units.
                  </>
                ) : coverage.total ? (
                  "No paid invoices qualify for this currency."
                ) : (
                  "No paid invoices recorded in these months."
                )}
              </p>
              <p>
                {comparison ? (
                  <>
                    Change for {comparison.current} compared with{" "}
                    {comparison.previous}:{" "}
                    {comparison.amount.toLocaleString("en-US", {
                      signDisplay: "exceptZero",
                    })}{" "}
                    {currency} minor units and{" "}
                    {comparison.invoices.toLocaleString("en-US", {
                      signDisplay: "exceptZero",
                    })}{" "}
                    {Math.abs(comparison.invoices) === 1
                      ? "invoice"
                      : "invoices"}
                    .
                  </>
                ) : (
                  "Two complete UTC months are needed to compare payments."
                )}{" "}
                {peak
                  ? "Bars show amounts relative to the largest displayed amount."
                  : "No positive amounts recorded in this currency."}
              </p>
              <div
                style={{ overflowX: "auto" }}
                tabIndex={0}
                role="region"
                aria-label="Monthly invoice table"
              >
                <table className={styles.activity}>
                  <caption>
                    Recorded payments in {currency} through {end} (UTC)
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
                      <th scope="col">Invoices</th>
                      <th scope="col">Minor units</th>
                      <th scope="col">Other currencies</th>
                      <th scope="col">Incomplete</th>
                    </tr>
                  </thead>
                  <tbody>
                    {months
                      .slice()
                      .reverse()
                      .map((row) => (
                        <tr key={row.day}>
                          <th scope="row">{row.day.slice(0, 7)}</th>
                          {[
                            row.invoices,
                            row.amount,
                            row.other,
                            row.incomplete,
                          ].map((value, i) => (
                            <td key={i}>
                              {value.toLocaleString("en-US")}
                              {i === 1 && peak > 0 && (
                                <span
                                  aria-hidden="true"
                                  style={{ width: (100 * value) / peak + "%" }}
                                />
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </PlatformRead>
      )}
    </section>
  );
}
function CurrencyBreakdown({
  range,
  current,
  currency,
  onSelect,
  onDenied,
}: {
  range: ActivityRange;
  current: PaymentDay[];
  currency: string;
  onSelect: (code: string) => void;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Payments by currency">
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide currencies" : "Show all currencies"}
      </button>
      {open && (
        <PlatformRead
          path={
            "/platform/overview/payment-currencies?" +
            new URLSearchParams(range)
          }
          onDenied={onDenied}
          parse={(raw) => {
            const data = paymentCurrencies.parse(raw);
            if (
              data.range.start !== range.start ||
              data.range.end !== range.end
            )
              throw new Error("Unexpected payment dates");
            return data.items;
          }}
        >
          {(items) => {
            const selected = items.find((i) => i.currency === currency);
            if (
              (selected?.amount ?? 0) !==
                current.reduce((n, d) => n + d.amount, 0) ||
              (selected?.invoices ?? 0) !==
                current.reduce((n, d) => n + d.invoices, 0) ||
              items.reduce((n, i) => n + i.invoices, 0) !==
                current.reduce((n, d) => n + d.invoices + d.other, 0)
            )
              return (
                <p role="alert">
                  Payments changed. Refresh to see the latest totals.
                </p>
              );
            if (!items.length)
              return (
                <p role="status">
                  No paid invoices with a valid currency and amount.
                </p>
              );
            return (
              <table className={styles.activity}>
                <caption>
                  Paid invoices by recorded currency, {range.start} to{" "}
                  {range.end} (UTC)
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Currency</th>
                    <th scope="col">Invoices</th>
                    <th scope="col">Minor units</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.currency}>
                      <th scope="row">
                        {row.currency === currency ? (
                          row.currency
                        ) : (
                          <button
                            type="button"
                            className={styles.link}
                            aria-label={
                              "Show daily payments in " + row.currency
                            }
                            onClick={() => onSelect(row.currency)}
                          >
                            {row.currency}
                          </button>
                        )}
                      </th>
                      <td>{row.invoices.toLocaleString("en-US")}</td>
                      <td style={{ overflowWrap: "anywhere" }}>
                        {row.amount.toLocaleString("en-US")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          }}
        </PlatformRead>
      )}
    </section>
  );
}

const comparisons = {
  "render-activity": {
    name: "Render comparison",
    note: "Finished jobs use their UTC completion dates. Retries count separately. Jobs without a completion time are excluded from both periods.",
  },
  "publishing-activity": {
    name: "Publishing comparison",
    note: "Attempts use their UTC creation dates. Retries count separately. Later updates may change past outcomes.",
  },
  "cancellation-activity": {
    name: "Cancellation comparison",
    note: "Each period has its own starting cohort. Churn change is in percentage points (pp). A period without eligible accounts has no rate.",
  },
  activity: {
    name: "New records comparison",
    note: "Content includes drafts from all creation methods.",
  },
  "credit-activity": {
    name: "Credit usage comparison",
    note: "Settled consumption and releases exclude open reservations.",
  },
  "provider-activity": {
    name: "Provider cost comparison",
    note: "USD amounts use text estimates and reported media costs. Missing prices make costs unknown. Cost changes require prices in both periods. Routing slots may change providers. Resolved outcomes include only successes and failures. Failure rate is failures divided by resolved outcomes. Rate changes use percentage points (pp).",
  },
  "user-activity": {
    name: "Audited user comparison",
    note: "Each account counts once per period across all workspaces.",
  },
  "published-activity": {
    name: "Published content comparison",
    note: "Each item and revision counts once per period. Repeat confirmations count separately.",
  },
  "failure-activity": {
    name: "Failed job comparison",
    note: "Failures use the job creation date. Recovery can change either period.",
  },
} as const;

function columnTotal(
  rows: { values: number[] }[],
  index: number,
  distinctTotals?: number[],
) {
  const total =
    distinctTotals?.[index] ??
    rows.reduce((sum, row) => sum + row.values[index], 0);
  if (!Number.isSafeInteger(total)) throw Error("Invalid activity total");
  return total;
}

function PeriodComparison({
  range,
  previous,
  report,
  onDenied,
}: {
  range: ActivityRange;
  previous: ActivityRange;
  report:
    | { kind: "payments"; current: PaymentDay[]; currency: string }
    | { kind: "provider-activity"; current: ReturnType<typeof parseProviders> }
    | {
        kind: Exclude<keyof typeof comparisons, "provider-activity">;
        current: number[];
        pending: boolean;
        cohort?: Parameters<typeof compareChurn>[0];
      };
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const payment = report.kind === "payments";
  const query = payment ? { ...previous, currency: report.currency } : previous;
  function compare(raw: unknown) {
    if (report.kind === "provider-activity") {
      const format = (cost: number | null | undefined) =>
        cost === undefined
          ? "No records"
          : cost === null
            ? "Unknown"
            : usd.format(cost);
      const priorGroups = parseProviders(raw, previous);
      const costs = compareProviderCosts(report.current, priorGroups).map(
        (row) => ({
          label: row.label,
          prior: format(row.prior),
          applied: format(row.applied),
          change:
            row.change === null
              ? "Unavailable"
              : (row.change > 0 ? "+" : "") + usd.format(row.change),
        }),
      );
      return [
        ...costs,
        ...compareProviderFailures(report.current, priorGroups),
      ];
    }
    if (report.kind !== "payments") {
      const priorReport = chart(raw, previous, report.kind, "");
      if (!priorReport.rows) throw Error("Missing activity rows");
      const rows = report.pending ? priorReport.pending : priorReport.rows;
      if (!rows) throw Error("Missing pending attempts");
      const headers = report.pending
        ? ["Reserved", "Submitting", "Unknown"]
        : priorReport.headers;
      const totals = headers.map((label, i) => {
        const prior = columnTotal(rows, i, priorReport.distinctTotals);
        const applied = report.current[i];
        return { label, prior, applied, change: applied - prior };
      });
      if (report.kind === "cancellation-activity") {
        if (!report.cohort || !priorReport.cohort)
          throw Error("Missing churn cohort");
        return [...totals, ...compareChurn(report.cohort, priorReport.cohort)];
      }
      return totals;
    }
    const labels = {
      invoices: "Invoices",
      amount: report.currency + " minor units",
      other: "Excluded · other currencies",
      incomplete: "Excluded · incomplete",
    };
    const prior = parsePaymentActivity(raw, {
      ...previous,
      currency: report.currency,
    });
    return [
      ...comparePaymentPeriods(report.current, prior).map((row) => ({
        ...row,
        label: labels[row.field],
      })),
      ...comparePaymentAverages(report.current, prior),
    ];
  }
  return (
    <section
      aria-label={
        payment ? "Payment comparison" : comparisons[report.kind].name
      }
    >
      <button
        type="button"
        className="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide comparison" : "Compare previous period"}
      </button>
      {open && (
        <PlatformRead
          path={
            "/platform/overview/" +
            (payment ? "payment-activity" : report.kind) +
            "?" +
            new URLSearchParams(query)
          }
          onDenied={onDenied}
          parse={compare}
        >
          {(rows) =>
            !rows.length ? (
              <p role="status">
                No provider activity recorded in either period.
              </p>
            ) : (
              <>
                <table
                  className={styles.activity}
                  style={{ overflowWrap: "anywhere" }}
                >
                  <caption>
                    {payment
                      ? "Recorded payments in " + report.currency
                      : report.kind === "publishing-activity"
                        ? report.pending
                          ? "Unresolved attempts"
                          : "Publishing outcomes"
                        : report.kind === "provider-activity"
                          ? "Provider costs and failures"
                          : metrics[report.kind]}
                    . Applied {range.start} to {range.end} versus previous{" "}
                    {previous.start} to {previous.end} (UTC).
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Measure</th>
                      <th scope="col">Previous</th>
                      <th scope="col">Applied</th>
                      <th scope="col">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ label, prior, applied, change }) => (
                      <tr key={label}>
                        <th scope="row">{label}</th>
                        <td>
                          {typeof prior === "string"
                            ? prior
                            : prior.toLocaleString("en-US")}
                        </td>
                        <td>
                          {typeof applied === "string"
                            ? applied
                            : applied.toLocaleString("en-US")}
                        </td>
                        <td>
                          {typeof change === "string"
                            ? change
                            : change.toLocaleString("en-US", {
                                signDisplay: "exceptZero",
                              })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p>
                  {!payment &&
                    comparisons[report.kind].note +
                      " Today may be incomplete. "}
                  Change is the applied value minus the previous value. The two
                  periods load separately. CSV includes only the applied dates.
                </p>
              </>
            )
          }
        </PlatformRead>
      )}
    </section>
  );
}

export function PlatformActivity({
  version,
  onDenied,
}: {
  version: number;
  onDenied: () => void;
}) {
  const [metric, setMetric] = useState<Metric>("activity");
  const [pending, showPending] = useState(false);
  const [range, apply] = useState(() => recentDays(7));
  const [currency, setCurrency] = useState("USD");
  const unresolvedView = metric === "publishing-activity" && pending;
  const serialize = (raw: unknown, unresolved = unresolvedView) =>
    metric === "provider-activity"
      ? providerCsv(raw, range)
      : metric === "payment-activity"
        ? paymentCsv(raw, range, currency)
        : dailyActivityCsv(raw, range, metric, unresolved);
  const reportName =
    metric === "provider-activity"
      ? "providers"
      : metric === "payment-activity"
        ? "payments-" + currency
        : unresolvedView
          ? "publishing-unresolved"
          : metric;
  const payments = metric === "payment-activity";

  const currencyInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("USD");

  const [draft, setDraft] = useState(range);
  const [error, setError] = useState("");
  const path =
    "/platform/overview/" +
    metric +
    "?" +
    new URLSearchParams(payments ? { ...range, currency } : range);
  const dirtyDates = draft.start !== range.start || draft.end !== range.end;
  const dirtyCurrency = payments && code.toUpperCase() !== currency;
  // Unmount secondary reads on the first edit. Restoring the applied
  // filters must not silently replay a comparison or a currency lookup.
  const filtersApplied = !dirtyDates && !dirtyCurrency;
  const previous = adjacentActivityRange(range, -1);
  const nextPeriod = adjacentActivityRange(range, 1);
  function submit(next: typeof range) {
    if (!activityRange.safeParse(next).success) {
      setError("Select 1 to 90 UTC days in order, ending no later than today.");
      return;
    }
    setError("");
    setDraft(next);
    apply(next);
  }
  return (
    <section className={"panel " + styles.box} aria-labelledby="daily-activity">
      <h2 id="daily-activity">Daily activity</h2>

      <div role="group" aria-label="Activity metric" className={styles.tabs}>
        {(Object.keys(metrics) as Metric[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
          >
            {metrics[key]}
          </button>
        ))}
      </div>
      {metric === "failure-activity" ? (
        <p>
          Jobs currently marked failed, grouped by UTC creation date. Retries
          within a job count once. Counts can change after recovery. Canceled
          jobs and publishing attempts are excluded.
        </p>
      ) : metric === "user-activity" ? (
        <p>
          Users with recorded audit actions by UTC date. Each current account
          counts once per day and once across the range, even across workspaces.
          System labels, missing accounts and visits without an audit action are
          excluded.
        </p>
      ) : metric === "credit-activity" ? (
        <p>
          Credits by UTC ledger date. Consumed is the final charge. Released
          includes unused credits returned after a partial charge. Granted
          counts new credits. Removed counts negative adjustments, including
          expiry and refund adjustments, separately from consumption. These are
          product credits. Open holds are excluded. Today is incomplete.
        </p>
      ) : metric === "provider-activity" ? (
        <p>
          Text AI counts recorded attempts by routing slot, including retries.
          Media counts jobs by configured provider and current state. Dates use
          record creation time in UTC. Costs are unavailable when any price is
          missing. Quotes are excluded. Failure rates use only successes and
          failures. Unknown, canceled and in-progress records are excluded.
        </p>
      ) : metric === "cancellation-activity" ? (
        <>
          <p>
            Workspace subscription changes by UTC provider event date. Scheduled
            means cancellation at period end. Withdrawn means the schedule was
            removed while the subscription continued. Ended means the status
            changed to canceled.
          </p>
          <p>
            Each change counts separately. Late events can change these figures.
            Today is incomplete.
          </p>
        </>
      ) : payments ? (
        <>
          <p>
            Paid invoices by the UTC day we recorded them. Amounts use the
            currency's minor units, such as cents for USD. Today is incomplete.
          </p>
          <p>
            Incomplete records include invalid amounts or currencies and
            invoices without a matching processed and applied payment event for
            the same workspace and provider. A linked subscription must also
            belong to that workspace. Settlement dates, refunds and recurring
            revenue are unavailable.
          </p>
          <form
            className={styles.filters}
            onSubmit={(e) => {
              e.preventDefault();
              setCurrency(code.toUpperCase());
              setCode(code.toUpperCase());
            }}
          >
            <label>
              Currency code
              <input
                ref={currencyInput}
                value={code}
                required
                pattern="[A-Za-z]{3}"
                title="Three letters, for example USD or INR"
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button className="button" type="submit">
              Apply currency
            </button>
            {dirtyCurrency && (
              <button
                type="button"
                className={styles.link}
                onClick={() => {
                  setCode(currency);
                  currencyInput.current?.focus();
                }}
              >
                Discard currency edits
              </button>
            )}
          </form>
        </>
      ) : metric === "published-activity" ? (
        <p>
          Confirmed attempts by UTC completion date. Items and revisions count
          once per day and once across the full range, even after repeat
          confirmations. Earlier revisions still count. Undated attempts are
          excluded. Today is incomplete.
        </p>
      ) : metric === "publishing-activity" ? (
        <>
          <p>
            Current status by the UTC day each attempt was created. A new
            attempt counts separately. Checking an unknown result updates the
            same attempt. Today is incomplete.
          </p>
          <div className={styles.filters}>
            <label>
              Publishing status
              <select
                value={pending ? "pending" : "outcomes"}
                onChange={(e) => showPending(e.target.value === "pending")}
              >
                <option value="outcomes">Outcomes</option>
                <option value="pending">Unresolved attempts</option>
              </select>
            </label>
          </div>
          <p>
            {pending
              ? "Unknown means the provider result is uncertain. A post may already exist."
              : "Confirmed counts attempts with a recorded confirmation. Rejected and blocked attempts are shown separately."}
          </p>
        </>
      ) : metric === "render-activity" ? (
        <p>
          Finished render jobs by completion date. Each retry counts separately.
          Queued and running jobs are excluded. Today is incomplete.
        </p>
      ) : (
        <p>
          New users, organizations and content items by creation date. Counts
          include drafts and reflect records still stored. Today is incomplete.
        </p>
      )}
      <form
        className={styles.filters}
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        {(["start", "end"] as const).map((field) => (
          <label key={field}>
            {field === "start" ? "From (UTC)" : "Through (UTC)"}
            <input
              type="date"
              required
              max={utcDay()}
              value={draft[field]}
              onChange={(e) => {
                setError("");
                setDraft({ ...draft, [field]: e.target.value });
              }}
            />
          </label>
        ))}
        <button className="button" type="submit">
          Apply dates
        </button>
        {([7, 30, 90] as const).map((n) => (
          <button
            className={styles.link}
            type="button"
            key={n}
            onClick={() => submit(recentDays(n))}
          >
            Last {n} days
          </button>
        ))}
      </form>
      <div
        role="group"
        aria-label="Navigate applied dates"
        className={styles.filters}
      >
        <button
          className={styles.link}
          type="button"
          disabled={dirtyDates || !previous}
          onClick={() => previous && submit(previous)}
        >
          Previous period
        </button>
        <span role="status">
          Applied {range.start} to {range.end} (UTC)
        </span>
        <button
          className={styles.link}
          type="button"
          disabled={dirtyDates || !nextPeriod}
          onClick={() => nextPeriod && submit(nextPeriod)}
        >
          Next period
        </button>
        {dirtyDates && (
          <button
            type="button"
            className={styles.link}
            onClick={() => submit(range)}
          >
            Discard date edits
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <PlatformRead
        key={version}
        path={path}
        parse={(raw) => ({
          ...chart(raw, range, metric, currency),
          csv: serialize(raw, false),
          pendingCsv:
            metric === "publishing-activity" ? serialize(raw, true) : null,
        })}
        onDenied={onDenied}
      >
        {(result) => {
          // Unmount the verifier on the first edit so a pending download
          // cannot finish under different visible filters.
          const exportButton = !filtersApplied ? (
            <>
              <button type="button" className="button" disabled>
                Export CSV
              </button>
              <p role="status">
                {dirtyDates
                  ? "Apply or discard date edits before exporting."
                  : "Apply the currency or restore " +
                    currency +
                    " before exporting."}
              </p>
            </>
          ) : (
            <VerifiedExport
              key={reportName}
              path={path}
              filename={
                reportName + "-" + range.start + "-" + range.end + ".csv"
              }
              displayed={
                unresolvedView && result.pendingCsv
                  ? result.pendingCsv
                  : result.csv
              }
              serialize={serialize}
              onDenied={onDenied}
            />
          );
          if (result.providers)
            return (
              <>
                <h3>
                  Provider activity from {range.start} to {range.end} (UTC)
                </h3>
                {result.providers.length > 0 && exportButton}
                {filtersApplied && previous && (
                  <PeriodComparison
                    report={{
                      kind: "provider-activity",
                      current: result.providers,
                    }}
                    range={range}
                    previous={previous}
                    onDenied={onDenied}
                  />
                )}
                {!result.providers.length && (
                  <p role="status">
                    No provider activity recorded for these dates.
                  </p>
                )}
                <ProviderOutcomes groups={result.providers} />
                <div className={styles.providerGroups}>
                  {result.providers.map((row) => {
                    const media = isMedia(row.provider);
                    const label =
                      (media ? "Media jobs" : "Text AI attempts") +
                      " / " +
                      providerLabels[row.provider];
                    const fields = [
                      ["Total", row.total],
                      ["Succeeded", row.succeeded],
                      ["Failed", row.failed],
                      ["Unknown outcome", row.unknown],
                      ...(media
                        ? [
                            ["Canceled", row.canceled],
                            ["In progress", row.inProgress],
                          ]
                        : []),
                      ["Missing prices", row.unpriced],
                      [
                        media ? "Reported cost" : "Estimated cost",
                        row.costUsd === null
                          ? "Unknown"
                          : usd.format(row.costUsd),
                      ],
                    ] as const;
                    return (
                      <section
                        key={row.provider}
                        aria-label={label}
                        className={styles.record}
                      >
                        <h4>{label}</h4>
                        <p>{providerFailureSummary(row)}</p>
                        <dl>
                          {fields.map(([name, value]) => (
                            <div key={name}>
                              <dt>{name}</dt>
                              <dd>{value.toLocaleString("en-US")}</dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    );
                  })}
                </div>
              </>
            );
          const unresolved = pending && result.pending;
          const rows = unresolved || result.rows;
          const headers = unresolved
            ? ["Reserved", "Submitting", "Unknown"]
            : result.headers;
          const { undatedAllTime } = result;
          const max = Math.max(1, ...rows.flatMap((row) => row.values));
          const scales = headers.map((_, i) =>
            payments ? Math.max(1, ...rows.map((r) => r.values[i])) : max,
          );
          return (
            <>
              {result.cohort && (
                <div role="status">
                  <p>
                    <strong>Workspace churn</strong>{" "}
                    {result.cohort.activeAtStart
                      ? result.cohort.canceledAtEnd +
                        " of " +
                        result.cohort.activeAtStart +
                        " (" +
                        formatActivityRate(
                          result.cohort.canceledAtEnd /
                            result.cohort.activeAtStart,
                        ) +
                        ")"
                      : "Unavailable for this range"}
                  </p>
                  <p>
                    Workspaces active before {range.start} that were canceled at
                    the end of {range.end} (UTC). Only known opening and closing
                    states count. A workspace that reactivated before the end is
                    excluded from the canceled count.
                  </p>
                  <p>
                    <strong>Opening cohort outcomes</strong> Active at start:{" "}
                    {result.cohort.activeAtStart + result.cohort.unknownAtEnd}.
                    Active at close: {result.cohort.activeAtEnd}. Canceled:{" "}
                    {result.cohort.canceledAtEnd}. Other known states:{" "}
                    {result.cohort.activeAtStart -
                      result.cohort.activeAtEnd -
                      result.cohort.canceledAtEnd}
                    . Unknown at close: {result.cohort.unknownAtEnd} (excluded
                    from churn).
                  </p>
                  <p>
                    Changes without enough history to classify:{" "}
                    {result.cohort.unclassified}
                  </p>
                </div>
              )}
              {filtersApplied && result.cohort && (
                <PriceHistory
                  key={"history-" + range.end}
                  end={range.end}
                  onDenied={onDenied}
                />
              )}
              {filtersApplied && result.cohort && (
                <ActivePrices
                  key={range.end}
                  end={range.end}
                  onDenied={onDenied}
                />
              )}
              {filtersApplied && result.cohort && (
                <OpeningPrices
                  key={range.start + range.end}
                  range={range}
                  onDenied={onDenied}
                />
              )}
              {exportButton}
              {result.payment && (
                <p>
                  <strong>Average per invoice ({currency} minor units)</strong>{" "}
                  {result.payment.average}. Days with payments:{" "}
                  {result.payment.recordedDays} of {result.paymentDays.length}.
                  Averages use all included invoices. Changes use unrounded
                  values.
                </p>
              )}
              {result.exclusions && (
                <p role="status">
                  Excluded paid invoices across these dates:{" "}
                  {result.exclusions.other} in other currencies and{" "}
                  {result.exclusions.incomplete} with incomplete payment
                  evidence.
                </p>
              )}
              {filtersApplied && result.paymentDays && (
                <CurrencyBreakdown
                  range={range}
                  current={result.paymentDays}
                  currency={currency}
                  onDenied={onDenied}
                  onSelect={(value) => {
                    setCode(value);
                    setCurrency(value);
                    currencyInput.current?.focus();
                  }}
                />
              )}
              {filtersApplied && result.paymentDays && (
                <MonthlyHistory
                  key={range.end + currency}
                  end={range.end}
                  currency={currency}
                  onDenied={onDenied}
                />
              )}
              {filtersApplied && result.paymentDays && previous && (
                <PeriodComparison
                  report={{
                    kind: "payments",
                    current: result.paymentDays,
                    currency,
                  }}
                  range={range}
                  previous={previous}
                  onDenied={onDenied}
                />
              )}
              {(metric === "activity" ||
                metric === "render-activity" ||
                metric === "publishing-activity" ||
                metric === "cancellation-activity" ||
                metric === "credit-activity" ||
                metric === "user-activity" ||
                metric === "failure-activity" ||
                metric === "published-activity") &&
                filtersApplied &&
                previous && (
                  <PeriodComparison
                    key={"comparison-" + reportName}
                    report={{
                      kind: metric,
                      pending: unresolvedView,
                      cohort: result.cohort,
                      current: headers.map((_, i) =>
                        columnTotal(rows, i, result.distinctTotals),
                      ),
                    }}
                    range={range}
                    previous={previous}
                    onDenied={onDenied}
                  />
                )}
              {undatedAllTime !== null && (
                <p role="status">
                  Finished jobs without a completion time (all dates):{" "}
                  {undatedAllTime}. Excluded from the chart.
                </p>
              )}
              <table className={styles.activity}>
                <caption>
                  {metric === "publishing-activity"
                    ? unresolved
                      ? "Unresolved attempts"
                      : "Publishing outcomes"
                    : metrics[metric]}
                  : {range.start} to {range.end} (UTC).{" "}
                  {payments
                    ? "Each column has its own scale."
                    : "Bars share one scale across all columns."}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    {headers.map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.day}>
                      <th scope="row">
                        <time dateTime={row.day}>{row.day}</time>
                      </th>
                      {row.values.map((value, i) => (
                        <td key={headers[i]}>
                          {value.toLocaleString("en-US")}
                          <span
                            aria-hidden="true"
                            style={{ width: (100 * value) / scales[i] + "%" }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {(metric === "credit-activity" ||
                  metric === "failure-activity" ||
                  result.distinctTotals ||
                  payments ||
                  result.cohort ||
                  metric === "publishing-activity") && (
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      {headers.map((header, i) => (
                        <td key={header}>
                          {columnTotal(
                            rows,
                            i,
                            result.distinctTotals,
                          ).toLocaleString("en-US")}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </>
          );
        }}
      </PlatformRead>
    </section>
  );
}
