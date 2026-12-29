import { useRef, useState } from "react";
import { ArrowUpRight, ReceiptText } from "lucide-react";
import {
  billingStates,
  readPlanHistory,
  readPaymentFailures,
  readWebhookFailures,
  readWebhookAttempts,
  webhookOutcome,
  reversalKind,
  type ReversalKind,
  type BillingView,
} from "../../../packages/core/platform-billing";
import {
  readReversalSummary,
  checkedBillingPage,
  billingDefaults,
  billingPath,
  readBillingPage,
  minorAmount,
} from "./platform-billing-model";
import { PlatformPages, PageControls } from "./platform-read";
import { platformTime } from "./platform-time";
import styles from "./platform-operations.module.css";

const label = (status: string) =>
  status[0] + status.slice(1).toLowerCase().replaceAll("_", " ");
const when = (time: string | null) => (time ? platformTime(time) : "Unknown");

export function PlatformBilling({
  initialOrganizationId,
  version,
  onDenied,
}: {
  initialOrganizationId: string;
  version: number;
  onDenied: () => void;
}) {
  const [view, setView] = useState<BillingView>("subscriptions");
  const [filters, set] = useState({
    ...billingDefaults,
    organizationId: initialOrganizationId,
  });
  const selector = useRef<HTMLSelectElement>(null);
  const invoices = view === "invoices";
  const { path, error } = billingPath(view, filters);
  const title = invoices ? "Invoice history" : "Current subscriptions";
  function openInvoices(organizationId: string) {
    setView("invoices");
    set({ ...billingDefaults, organizationId });
    selector.current?.focus();
  }
  return (
    <>
      <div className={styles.filters} role="group" aria-label="Billing filters">
        <label>
          Billing view
          <select
            ref={selector}
            value={view}
            onChange={(e) => {
              setView(e.target.value as BillingView);
              set({ ...filters, status: "" });
            }}
          >
            <option value="subscriptions">Subscriptions</option>
            <option value="invoices">Invoices</option>
          </select>
        </label>
        <label>
          {invoices ? "Invoice status" : "Subscription status"}
          <select
            value={filters.status}
            onChange={(e) => set({ ...filters, status: e.target.value })}
          >
            <option value="">All statuses</option>
            {[...billingStates[view], "OTHER"].map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.search}>
          Organization ID
          <input
            autoComplete="off"
            spellCheck={false}
            placeholder="All organizations"
            value={filters.organizationId}
            onChange={(e) =>
              set({ ...filters, organizationId: e.target.value })
            }
          />
        </label>
        <label>
          Created from (UTC)
          <input
            type="date"
            value={filters.start}
            onChange={(e) => set({ ...filters, start: e.target.value })}
          />
        </label>
        <label>
          Created through (UTC)
          <input
            type="date"
            value={filters.end}
            onChange={(e) => set({ ...filters, end: e.target.value })}
          />
        </label>
        <button className={styles.link} onClick={() => set(billingDefaults)}>
          Reset filters
        </button>
      </div>
      {path && (
        <WebhookAttempts
          key={"attempts:" + path + "#" + version}
          organizationId={filters.organizationId.trim() || null}
          onDenied={onDenied}
        />
      )}
      {path && (
        <WebhookFailures
          key={"webhooks:" + path + "#" + version}
          organizationId={filters.organizationId.trim() || null}
          onDenied={onDenied}
        />
      )}
      {path && filters.organizationId.trim() && (
        <CreditReversals
          key={"reversals:" + path + "#" + version}
          organizationId={filters.organizationId.trim()}
          onDenied={onDenied}
        />
      )}
      {path && filters.organizationId.trim() ? (
        <PaymentFailures
          key={"failures:" + path + "#" + version}
          organizationId={filters.organizationId.trim()}
          onDenied={onDenied}
        />
      ) : !filters.organizationId.trim() ? (
        <p>
          Filter by organization ID to review credit reversals and check failed
          payments, including events without an invoice.
        </p>
      ) : null}
      {!path ? (
        <p role="alert" className="alert error">
          {error}
        </p>
      ) : (
        <PlatformPages
          key={path + "#" + version}
          path={path}
          onDenied={onDenied}
          delay={filters.organizationId ? 200 : 0}
          parse={(raw, cursors) =>
            checkedBillingPage(
              readBillingPage(view, filters, raw, cursors.at(-1)),
              cursors,
            )
          }
        >
          {(result, paging) => (
            <section className={"panel " + styles.box} aria-label={title}>
              <h2>
                <ReceiptText size={18} aria-hidden="true" />
                {title}
              </h2>
              <p>
                Page {paging.page}. Newest records first.{" "}
                {invoices
                  ? "Amounts use the recorded minor units, such as cents for USD. Missing values are shown as unknown."
                  : "Each organization has at most one current subscription. Open its invoice history to see all dates."}
              </p>
              {!result.items.length && <p role="status">No matching {view}.</p>}
              {result.items.map((row) => (
                <article className={styles.record} key={row.id}>
                  <div className={styles.line}>
                    <div className={styles.identity}>
                      <strong>{row.organization.name}</strong>
                      <small>
                        {"plan" in row
                          ? row.plan.name
                          : "Recorded " + when(row.createdAt)}
                      </small>
                    </div>
                    <span className={styles.tags}>
                      <span>{label(row.status)}</span>
                    </span>
                    {"plan" in row ? (
                      <button
                        className={styles.link}
                        onClick={() => openInvoices(row.organizationId)}
                        aria-label={
                          "View invoices for " + row.organization.name
                        }
                      >
                        View invoices{" "}
                        <ArrowUpRight size={15} aria-hidden="true" />
                      </button>
                    ) : (
                      <div className={styles.amount}>
                        <b>
                          {!row.paymentLinksMatched
                            ? "Payment evidence incomplete"
                            : row.amountPaid === null
                              ? "Amount paid unknown"
                              : "Paid " +
                                minorAmount(row.amountPaid, row.currency)}
                        </b>
                        <small>
                          Credits granted:{" "}
                          {row.creditsGranted.toLocaleString("en-US")}
                        </small>
                      </div>
                    )}
                  </div>
                  {"plan" in row && (
                    <PlanHistory
                      organizationId={row.organizationId}
                      name={row.organization.name}
                      onDenied={onDenied}
                    />
                  )}
                  <details>
                    <summary>
                      {invoices ? "Invoice details" : "Subscription details"}
                    </summary>
                    <dl>
                      <div>
                        <dt>Organization ID</dt>
                        <dd>{row.organizationId}</dd>
                      </div>
                      <div>
                        <dt>Record ID</dt>
                        <dd>{row.id}</dd>
                      </div>
                      {"plan" in row ? (
                        <>
                          <div>
                            <dt>Created</dt>
                            <dd>{when(row.createdAt)}</dd>
                          </div>
                          <div>
                            <dt>Period start</dt>
                            <dd>{when(row.currentPeriodStart)}</dd>
                          </div>
                          <div>
                            <dt>Period end</dt>
                            <dd>{when(row.currentPeriodEnd)}</dd>
                          </div>
                          <div>
                            <dt>Cancel at period end</dt>
                            <dd>{row.cancelAtPeriodEnd ? "Yes" : "No"}</dd>
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <dt>Period start</dt>
                            <dd>{when(row.periodStart)}</dd>
                          </div>
                          <div>
                            <dt>Period end</dt>
                            <dd>{when(row.periodEnd)}</dd>
                          </div>
                          <div>
                            <dt>Amount due</dt>
                            <dd>{minorAmount(row.amountDue, row.currency)}</dd>
                          </div>
                        </>
                      )}
                    </dl>
                    {"amountPaid" in row && row.paymentLinksMatched && (
                      <EventTimeline
                        invoiceId={row.id}
                        organizationId={row.organizationId}
                        onDenied={onDenied}
                      />
                    )}
                  </details>
                </article>
              ))}
              <PageControls {...paging} nextCursor={result.nextCursor} />
            </section>
          )}
        </PlatformPages>
      )}
    </>
  );
}

function CreditReversals({
  organizationId,
  onDenied,
}: {
  organizationId: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ReversalKind>();
  return (
    <section className={"panel " + styles.box} aria-label="Credit reversals">
      <button
        className={styles.link}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Credit reversals
      </button>
      {open && (
        <>
          <p>
            Applied refund and expiry events from the signed test integration
            across all dates. Product credits only. These records do not confirm
            a cash refund.
          </p>
          <label>
            Reversal type
            <select
              value={kind ?? ""}
              onChange={(event) =>
                setKind(
                  event.target.value
                    ? reversalKind.parse(event.target.value)
                    : undefined,
                )
              }
            >
              <option value="">Refunds and expiry</option>
              <option value="credits.refunded">Refund adjustments only</option>
              <option value="credits.expired">Expired credits only</option>
            </select>
          </label>
          <PlatformPages
            key={kind ?? "all"}
            path={
              "/platform/billing/credit-reversals?" +
              new URLSearchParams({
                organizationId,
                take: "10",
                ...(kind ? { kind } : {}),
              })
            }
            parse={(raw, cursors) =>
              readReversalSummary(organizationId, raw, cursors, kind)
            }
            onDenied={onDenied}
          >
            {(
              { items, nextCursor, matched, unmatched, refunds, expired },
              paging,
            ) => (
              <>
                {items.length > 0 && (
                  <div role="group" aria-label="Credit reversals on this page">
                    <p>
                      Ledger matches on this page: {matched} of {items.length}
                    </p>
                    {matched > 0 && (
                      <p>
                        {kind !== "credits.expired" && (
                          <>
                            Matched credits removed by refund adjustments:{" "}
                            {refunds}.{" "}
                          </>
                        )}
                        {kind !== "credits.refunded" && (
                          <>Matched credits removed by expiry: {expired}.</>
                        )}
                      </p>
                    )}
                    {unmatched > 0 && (
                      <p>
                        Excluded events with unverified amounts: {unmatched}.
                      </p>
                    )}
                  </div>
                )}
                {!items.length && (
                  <p role="status">
                    {kind
                      ? "No recorded credit reversals of this type."
                      : "No recorded credit reversals."}
                  </p>
                )}
                {items.map((item) => (
                  <article className={styles.record} key={item.id}>
                    <strong>
                      {item.kind === "credits.refunded"
                        ? "Refund adjustment"
                        : "Expired credits"}
                    </strong>
                    <dl>
                      <div>
                        <dt>Credits removed</dt>
                        <dd>
                          {item.creditsRemoved ?? "Ledger match unavailable"}
                        </dd>
                      </div>
                      <div>
                        <dt>Received</dt>
                        <dd>{when(item.receivedAt)}</dd>
                      </div>
                      <div>
                        <dt>Internal event ID</dt>
                        <dd>{item.id}</dd>
                      </div>
                    </dl>
                    <EventTimeline
                      eventId={item.id}
                      organizationId={organizationId}
                      onDenied={onDenied}
                    />
                  </article>
                ))}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </>
      )}
    </section>
  );
}

function EventTimeline(
  props: { onDenied: () => void } & (
    | { invoiceId: string; organizationId: string }
    | { eventId: string; organizationId: string | null }
  ),
) {
  const { organizationId, onDenied } = props;
  const [open, setOpen] = useState(false);
  const query = new URLSearchParams({ take: "10" });
  if ("invoiceId" in props) query.set("invoiceId", props.invoiceId);
  else query.set("eventId", props.eventId);
  if (organizationId) query.set("organizationId", organizationId);
  return (
    <>
      <button
        type="button"
        className={styles.link}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide event timeline" : "View event timeline"}
      </button>
      {open && (
        <section aria-label="Event timeline">
          <p>
            Recorded attempts for this event, newest first. Earlier attempts may
            be missing. Processing does not confirm payment.
          </p>
          <PlatformPages
            path={"/platform/billing/webhook-attempts?" + query}
            onDenied={onDenied}
            parse={(raw, cursors) =>
              checkedBillingPage(
                readWebhookAttempts(
                  organizationId,
                  raw,
                  "eventId" in props ? props.eventId : undefined,
                  "invoiceId" in props ? props.invoiceId : undefined,
                  undefined,
                  cursors.at(-1),
                ),
                cursors,
              )
            }
          >
            {({ items, nextCursor }, paging) => (
              <>
                {!items.length ? (
                  <p role="status">
                    No attempts recorded for this event in this view.
                  </p>
                ) : (
                  <ol>
                    {items.map((item) => (
                      <li key={item.id}>
                        <strong>{label(item.outcome)}</strong>{" "}
                        <time dateTime={item.recordedAt}>
                          {when(item.recordedAt)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </section>
      )}
    </>
  );
}

function WebhookAttempts({
  organizationId,
  onDenied,
}: {
  organizationId: string | null;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<
    (typeof webhookOutcome.options)[number] | ""
  >("");
  const title = organizationId
    ? "Webhook history for this organization"
    : "Unassigned webhook history";
  const query = new URLSearchParams({ take: "10" });
  if (organizationId) query.set("organizationId", organizationId);
  if (outcome) query.set("outcome", outcome);
  return (
    <section aria-label={title} className={"panel " + styles.box}>
      <button
        type="button"
        aria-expanded={open}
        className={styles.link}
        onClick={() => setOpen(!open)}
      >
        {title}
      </button>
      {open && (
        <>
          <p>
            Recorded processing outcomes across all dates, newest records first.
            Earlier history may be incomplete. Attempts follow the event’s
            current organization. Processing does not confirm payment.
          </p>
          <label>
            Processing outcome
            <select
              value={outcome}
              onChange={(event) =>
                setOutcome(
                  event.target.value
                    ? webhookOutcome.parse(event.target.value)
                    : "",
                )
              }
            >
              <option value="">All outcomes</option>
              {webhookOutcome.options.map((value) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </select>
          </label>
          <PlatformPages
            key={outcome}
            path={"/platform/billing/webhook-attempts?" + query}
            onDenied={onDenied}
            parse={(raw, cursors) =>
              checkedBillingPage(
                readWebhookAttempts(
                  organizationId,
                  raw,
                  undefined,
                  undefined,
                  outcome || undefined,
                  cursors.at(-1),
                ),
                cursors,
              )
            }
          >
            {({ items, nextCursor }, paging) => (
              <>
                {!items.length && (
                  <p role="status">No recorded attempts in this view.</p>
                )}
                {items.map((item) => (
                  <article key={item.id} className={styles.record}>
                    <strong>
                      {item.kind === "other"
                        ? "Other billing event"
                        : item.kind}
                    </strong>
                    <dl>
                      <div>
                        <dt>Outcome</dt>
                        <dd>{label(item.outcome)}</dd>
                      </div>
                      <div>
                        <dt>Recorded</dt>
                        <dd>{when(item.recordedAt)}</dd>
                      </div>
                      <div>
                        <dt>Internal event ID</dt>
                        <dd>{item.eventId}</dd>
                      </div>
                    </dl>
                    <EventTimeline
                      eventId={item.eventId}
                      organizationId={organizationId}
                      onDenied={onDenied}
                    />
                  </article>
                ))}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </>
      )}
    </section>
  );
}

function WebhookFailures({
  organizationId,
  onDenied,
}: {
  organizationId: string | null;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const title = organizationId
    ? "Webhook failures for this organization"
    : "Unassigned webhook failures";
  const query = new URLSearchParams({ take: "10" });
  if (organizationId) query.set("organizationId", organizationId);
  return (
    <section aria-label={title} className={"panel " + styles.box}>
      <button
        type="button"
        aria-expanded={open}
        className={styles.link}
        onClick={() => setOpen(!open)}
      >
        {title}
      </button>
      {open && (
        <>
          <p>
            Billing events currently marked as failed during processing, across
            all dates. A processing error does not tell you whether a customer
            paid.
          </p>
          <p>
            {organizationId
              ? "Clear the organization filter to review unassigned events."
              : "Only events without a recorded organization are shown. Enter an organization ID to check assigned events."}
          </p>
          <PlatformPages
            path={"/platform/billing/webhook-failures?" + query}
            onDenied={onDenied}
            parse={(raw, cursors) =>
              checkedBillingPage(
                readWebhookFailures(organizationId, raw, cursors.at(-1)),
                cursors,
              )
            }
          >
            {({ items, nextCursor }, paging) => (
              <>
                {!items.length && (
                  <p role="status">No webhook failures in this view.</p>
                )}
                {items.map((item) => (
                  <article key={item.id} className={styles.record}>
                    <strong>
                      {item.kind === "other"
                        ? "Other billing event"
                        : item.kind}
                    </strong>
                    <dl>
                      <div>
                        <dt>Received</dt>
                        <dd>{when(item.receivedAt)}</dd>
                      </div>
                      <div>
                        <dt>Internal event ID</dt>
                        <dd>{item.id}</dd>
                      </div>
                    </dl>
                    <EventTimeline
                      eventId={item.id}
                      organizationId={organizationId}
                      onDenied={onDenied}
                    />
                  </article>
                ))}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </>
      )}
    </section>
  );
}

function PaymentFailures({
  organizationId,
  onDenied,
}: {
  organizationId: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className={"panel " + styles.box} aria-label="Payment failures">
      <button
        className={styles.link}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Payment failures
      </button>
      {open && (
        <>
          <p>
            All dates for this organization, newest received first. Each entry
            is a reported failure, even if no invoice was recorded. A later
            payment may have succeeded.
          </p>
          <PlatformPages
            path={
              "/platform/billing/payment-failures?organizationId=" +
              organizationId +
              "&take=10"
            }
            onDenied={onDenied}
            parse={(raw, cursors) =>
              checkedBillingPage(
                readPaymentFailures(organizationId, raw, cursors.at(-1)),
                cursors,
              )
            }
          >
            {({ items, nextCursor }, paging) => (
              <>
                {!items.length && (
                  <p role="status">No recorded payment failures.</p>
                )}
                {items.map((item) => (
                  <article key={item.id} className={styles.record}>
                    <strong>Payment failed</strong>
                    <dl className={styles.facts}>
                      <div>
                        <dt>Reported</dt>
                        <dd>{when(item.reportedAt)}</dd>
                      </div>
                      <div>
                        <dt>Received</dt>
                        <dd>{when(item.receivedAt)}</dd>
                      </div>
                      <div>
                        <dt>Internal event ID</dt>
                        <dd>{item.id}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </>
      )}
    </section>
  );
}

function PlanHistory({
  organizationId,
  name,
  onDenied,
}: {
  organizationId: string;
  name: string;
  onDenied: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={styles.link}
        aria-expanded={open}
        aria-label={"Plan history for " + name}
        onClick={() => setOpen(!open)}
      >
        Plan history
      </button>
      {open && (
        <section aria-label={"Plan history for " + name}>
          <p>
            Applied subscription updates, newest first, across all dates. Names
            come from the current catalog. Cancellations and repeat plans are
            omitted.
          </p>
          <PlatformPages
            path={
              "/platform/billing/plan-history?organizationId=" +
              organizationId +
              "&take=10"
            }
            onDenied={onDenied}
            parse={(raw, cursors) =>
              checkedBillingPage(
                readPlanHistory(organizationId, raw, cursors.at(-1)),
                cursors,
              )
            }
          >
            {({ items, nextCursor }, paging) => (
              <>
                {items.length === 0 ? (
                  <p role="status">No recorded plan history available.</p>
                ) : (
                  <dl>
                    {items.map((item, index) => (
                      <div key={index}>
                        <dt>{when(item.at)}</dt>
                        <dd>
                          {item.kind === "gap"
                            ? "Plan unavailable"
                            : item.kind === "changed"
                              ? item.previous + " to " + item.name
                              : (item.kind === "initial"
                                  ? "First recorded plan: "
                                  : "After missing history: ") + item.name}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
                <PageControls {...paging} nextCursor={nextCursor} />
              </>
            )}
          </PlatformPages>
        </section>
      )}
    </>
  );
}
