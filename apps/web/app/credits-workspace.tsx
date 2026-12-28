"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  readInvoicePage,
  type InvoiceRow,
} from "../../../packages/core/invoice-history";
import {
  readLedger,
  readHolds,
  type CreditHistoryEntry,
} from "./credit-history";
import { api } from "./api-client";
import AiCostBaselinePanel from "./ai-cost-baseline-panel";

import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
export default function CreditsWorkspace({
  base,
  organizationId,
}: {
  base: string;
  organizationId: string;
}) {
  const [pendingAdjustment, setPendingAdjustment] = useState<{
    requestKey: string;
    amount: number;
    reason: string;
  } | null>(null);
  const [historyRefreshed, setHistoryRefreshed] = useState(false);
  const checkoutKeys = useRef<Record<string, string>>({});
  const portalKey = useRef<string | null>(null);
  const [data, setData] = useState<any>(null),
    [billing, setBilling] = useState<any>(null),
    [entries, setEntries] = useState<CreditHistoryEntry[]>([]),
    [next, setNext] = useState<number | null>(null),
    [invoices, setInvoices] = useState<InvoiceRow[]>([]),
    [invoiceCursor, setInvoiceCursor] = useState<string | null>(null),
    [costRefresh, setCostRefresh] = useState(0);
  const [admin, setAdmin] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [reservationFilter, setReservationFilter] = useState("");
  const [reservationError, setReservationError] = useState("");
  const [pageErrors, setPageErrors] = useState({ invoices: "", entries: "" });
  const generation = useRef(0);
  function clearDenied(e: unknown) {
    if (!accessDenied(e)) return false;
    setData(null);
    setNext(null);
    setInvoiceCursor(null);
    setPageErrors({ invoices: "", entries: "" });
    setAdmin(false);
    setEntries([]);
    setInvoices([]);
    setBilling(null);
    clearAdminDrafts();
    setReservationError("");
    setError("Credits are unavailable. Refresh to check your access.");
    return true;
  }
  const [amount, setAmount] = useState(""),
    [reason, setReason] = useState("");
  const [resolution, setResolution] = useState<
    Record<string, { consumed: string; reason: string }>
  >({});
  const [submittedReviews, setSubmittedReviews] = useState<
    Record<string, { consumed: number; reason: string }>
  >({});
  function reviewChanged(id: string) {
    const submitted = submittedReviews[id],
      draft = resolution[id];
    return (
      !!submitted &&
      (!draft ||
        !draft.consumed ||
        Number(draft.consumed) !== submitted.consumed ||
        draft.reason.trim() !== submitted.reason)
    );
  }
  function clearAdminDrafts() {
    setSubmittedReviews({});
    setResolution({});
    setAmount("");
    setReason("");
    setPendingAdjustment(null);
    setHistoryRefreshed(false);
  }
  const changedAdjustment =
    pendingAdjustment !== null &&
    (Number(amount) !== pendingAdjustment.amount ||
      reason.trim() !== pendingAdjustment.reason);
  const load = useCallback(
    async (saved?: "Adjustment" | "Reservation") => {
      if (saved) setData(null);
      const request = ++generation.current;
      setBusy(true);
      setError("");
      setReservationError("");
      setPageErrors({ invoices: "", entries: "" });
      try {
        const [summary, billingSummary, history, invoiceHistory, access] =
          await readProtectedSnapshot(
            [
              base + "/credits",
              base + "/billing",
              base + "/credits/entries",
              base + "/billing/invoices",
              "/platform/access",
            ].map((path) => api(path)),
          );
        if (request !== generation.current) return;
        const verified = readInvoicePage(invoiceHistory, organizationId);
        const ledger = readLedger(history, organizationId);
        const holds = readHolds(summary, organizationId);
        setReservationFilter("");
        setData({ ...summary, ...holds });
        setBilling(billingSummary);
        setEntries(ledger.items);
        setNext(ledger.nextBefore);
        setInvoices(verified.items);
        setInvoiceCursor(verified.nextCursor);
        setSubmittedReviews({});
        setAdmin(access.allowed);
        if (access.allowed) setHistoryRefreshed(true);
        else clearAdminDrafts();
        setCostRefresh((n) => n + 1);
      } catch (e) {
        if (request === generation.current && !clearDenied(e))
          setError(
            saved
              ? saved +
                  " recorded. Balances and history could not be refreshed. Refresh credits before taking another action."
              : (e as Error).message,
          );
      } finally {
        if (request === generation.current) setBusy(false);
      }
    },
    [base, organizationId],
  );
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);
  async function readReservations(filter: string, before?: string) {
    if (busy) return;
    const request = ++generation.current;
    const params = new URLSearchParams();
    if (filter) params.set("state", filter);
    if (before) params.set("before", before);
    setBusy(true);
    setReservationError("");
    try {
      const raw = await api(
        base + "/credits/reservations?" + params.toString(),
      );
      if (request !== generation.current) return;
      const page = readHolds(
        raw,
        organizationId,
        filter,
        before,
        before ? data.reservations : [],
      );
      setReservationFilter(filter);
      setData({
        ...data,
        reservations: before
          ? [...data.reservations, ...page.reservations]
          : page.reservations,
        nextReservationBefore: page.nextReservationBefore,
      });
    } catch (e) {
      if (request === generation.current && !clearDenied(e))
        setReservationError(
          "Could not load reservations. Your previous results are still shown. Try again.",
        );
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  async function submitCreditAction<T>(
    write: () => Promise<T>,
    onSuccess: (result: T) => void | Promise<void>,
    retryHint = "",
  ) {
    if (busy) return;
    const request = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const result = await write();
      // A late write may have committed, but its old view no longer owns navigation.
      if (request === generation.current) await onSuccess(result);
    } catch (e) {
      if (request === generation.current && !clearDenied(e))
        setError((e as Error).message + retryHint);
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  function adjust(e: React.FormEvent) {
    e.preventDefault();
    if (busy || changedAdjustment) return;
    const operation = pendingAdjustment ?? {
      requestKey: crypto.randomUUID(),
      amount: Number(amount),
      reason: reason.trim(),
    };
    setPendingAdjustment(operation);
    setHistoryRefreshed(false);
    void submitCreditAction(
      () =>
        api(`/platform/credits/${organizationId}/adjust`, "POST", operation),
      () => {
        setPendingAdjustment(null);
        setAmount("");
        setReason("");
        return load("Adjustment");
      },
      " Refresh the credit history before making another adjustment. Retrying this form keeps the same operation key.",
    );
  }
  function resolve(id: string) {
    const r = resolution[id];
    if (
      busy ||
      !r?.consumed ||
      r.reason.trim().length < 10 ||
      reviewChanged(id)
    )
      return;
    const body = submittedReviews[id] ?? {
      consumed: Number(r.consumed),
      reason: r.reason.trim(),
    };
    setSubmittedReviews((old) => ({ ...old, [id]: body }));
    return submitCreditAction(
      () => api(`/platform/credits/reservations/${id}/resolve`, "POST", body),
      () => {
        setResolution((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
        return load("Reservation");
      },
      " Refresh credits to check whether the reservation was settled before changing the review.",
    );
  }
  async function loadOlder(kind: "invoices" | "entries") {
    const cursor = kind === "invoices" ? invoiceCursor : next;
    if (busy || !cursor) return;
    const request = ++generation.current;
    const path =
      kind === "invoices"
        ? "/billing/invoices?cursor="
        : "/credits/entries?before=";
    setBusy(true);
    setError("");
    setPageErrors((old) => ({ ...old, [kind]: "" }));
    try {
      const page = await api(base + path + encodeURIComponent(cursor));
      if (request !== generation.current) return;
      if (kind === "invoices") {
        const verified = readInvoicePage(
          page,
          organizationId,
          invoiceCursor,
          invoices,
        );
        setInvoices((old) => [...old, ...verified.items]);
        setInvoiceCursor(verified.nextCursor);
      } else {
        const ledger = readLedger(page, organizationId, next, entries);
        setEntries((old) => [...old, ...ledger.items]);
        setNext(ledger.nextBefore);
      }
    } catch (e) {
      if (request === generation.current && !clearDenied(e)) {
        setPageErrors((old) => ({
          ...old,
          [kind]:
            "Could not load older " +
            kind +
            ". Your previous results are still shown. Try again.",
        }));
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }
  function money(invoice: InvoiceRow) {
    if (!invoice.currency || invoice.amountPaid == null)
      return "Provider total";
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: invoice.currency.toUpperCase(),
    }).format(invoice.amountPaid / 100);
  }
  function checkout(planId: "starter" | "growth") {
    return submitCreditAction(
      () =>
        api(base + "/billing/checkout", "POST", {
          planId,
          requestKey: (checkoutKeys.current[planId] ||= crypto.randomUUID()),
        }),
      (session: { url: string }) => {
        window.location.assign(session.url);
        generation.current++;
        checkoutKeys.current[planId] = "";
      },
    );
  }
  function portal() {
    return submitCreditAction(
      () =>
        api(base + "/billing/portal", "POST", {
          requestKey: (portalKey.current ||= crypto.randomUUID()),
        }),
      (session: { url: string }) => {
        window.location.assign(session.url);
        generation.current++;
        portalKey.current = null;
      },
    );
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow muted">FOLLOW EVERY CREDIT</span>
          <h1>Credits & usage</h1>
          <p>Review reservations, completed work and account adjustments.</p>
        </div>
        <button className="button" onClick={() => void load()} disabled={busy}>
          <RefreshCw size={16} />
          Refresh credits
        </button>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {!data && !error && <p role="status">Loading credits…</p>}
      {data && (
        <>
          <div className="alert">
            {data.mode === "credits"
              ? "AI jobs reserve the displayed credits before starting. Successful saved results consume that quote. Interrupted or failed provider calls stay reserved for review."
              : "Self-hosted mode: AI requests use your configured provider account directly. Product credits are not required; the provider may charge for usage."}{" "}
            {data.paymentsConfigured
              ? " Stripe billing is configured. Plan access changes only after a verified webhook."
              : " Payments and purchased plans are not connected."}
          </div>
          <div className="ops-grid">
            <section className="panel">
              <h2>Available credits</h2>
              <p className="credits-total">{data.available.toLocaleString()}</p>
              <p className="small-copy">Granted credits ready to use.</p>
            </section>
            <section className="panel">
              <h2>Reserved credits</h2>
              <p className="credits-total">{data.reserved.toLocaleString()}</p>
              <p className="small-copy">
                Held for running jobs or provider-usage review.
              </p>
            </section>
          </div>
          {data.mode === "credits" && (
            <section className="panel">
              <h2>AI credit prices</h2>
              <p>
                Strategy: {data.prices.strategy} · Content & script:{" "}
                {data.prices.content} · Scene rewrite: {data.prices.scene}
              </p>
              <p className="small-copy">
                One quoted charge per saved result, including its configured
                fallback attempt. Credits are product units, not provider
                invoices or currency.
              </p>
            </section>
          )}
          {billing && (
            <section className="panel">
              <div className="section-top">
                <div>
                  <h2>Plan & billing</h2>
                  <p className="small-copy">
                    {billing.subscription
                      ? `${billing.subscription.plan.name} · ${billing.subscription.status.toLowerCase().replaceAll("_", " ")}`
                      : "No paid subscription is active."}
                  </p>
                </div>
                {billing.portalConfigured && (
                  <button className="button" disabled={busy} onClick={portal}>
                    Manage billing
                  </button>
                )}
              </div>
              {billing.checkoutAvailable ? (
                <div className="button-row">
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => checkout("starter")}
                  >
                    Choose Starter · 100 credits/month
                  </button>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => checkout("growth")}
                  >
                    Choose Growth · 500 credits/month
                  </button>
                </div>
              ) : !billing.checkoutConfigured ? (
                <p className="small-copy">
                  Checkout is disabled until the deployment operator configures
                  Stripe prices and webhook signing.
                </p>
              ) : (
                <p className="small-copy">
                  Use Manage billing to change the active Stripe subscription.
                </p>
              )}
              <p className="small-copy">
                A Checkout success redirect never grants plan access by itself.
                Signed subscription and invoice events are the source of truth.
              </p>
              {billing.policy && (
                <div className="content-table-wrap">
                  <table className="content-table" aria-label="Billing policy">
                    <thead>
                      <tr>
                        <th>Policy</th>
                        <th>Current behavior</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(billing.policy).map(([name, text]) => (
                        <tr key={name}>
                          <td>{name}</td>
                          <td>{text as string}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
          {billing && (
            <section className="panel">
              <h2>Invoices</h2>
              {!invoices.length ? (
                <p className="small-copy">
                  No verified billing invoices have been received yet.
                </p>
              ) : (
                <div className="content-table-wrap">
                  <table
                    className="content-table"
                    aria-label="Billing invoices"
                  >
                    <thead>
                      <tr>
                        <th>Period</th>
                        <th>Status</th>
                        <th>Credits</th>
                        <th>Amount paid</th>
                        <th>Provider invoice</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((invoice) => (
                        <tr key={invoice.id}>
                          <td>
                            {new Date(invoice.periodStart).toLocaleDateString()}{" "}
                            – {new Date(invoice.periodEnd).toLocaleDateString()}
                          </td>
                          <td>{invoice.status}</td>
                          <td>{invoice.creditsGranted}</td>
                          <td>{money(invoice)}</td>
                          <td>
                            {invoice.hostedInvoiceUrl ? (
                              <a
                                rel="noreferrer"
                                href={invoice.hostedInvoiceUrl}
                              >
                                Open invoice
                              </a>
                            ) : invoice.invoicePdfUrl ? (
                              <a rel="noreferrer" href={invoice.invoicePdfUrl}>
                                Open PDF
                              </a>
                            ) : (
                              <span className="small-copy">
                                {invoice.provider}:{invoice.externalInvoiceId}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {pageErrors.invoices && <p role="alert">{pageErrors.invoices}</p>}
              {invoiceCursor && (
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => void loadOlder("invoices")}
                >
                  Load older invoices
                </button>
              )}
            </section>
          )}
          <section className="panel">
            <h2>Open reservations</h2>
            <label>
              Reservation status
              <select
                disabled={busy}
                value={reservationFilter}
                onChange={(e) => void readReservations(e.target.value)}
              >
                <option value="">All open</option>
                <option value="REVIEW">Needs review</option>
                <option value="RESERVED">Reserved</option>
              </select>
            </label>
            {reservationError && <p role="alert">{reservationError}</p>}
            <p role="status">
              {data.reservations.length} shown
              {data.nextReservationBefore ? " · More available" : ""}
            </p>
            {!data.reservations.length ? (
              <p className="small-copy">
                {reservationFilter
                  ? "No open reservations match this status."
                  : "No credits are currently reserved."}
              </p>
            ) : (
              data.reservations.map((r: any) => (
                <div className="panel" key={r.id}>
                  <div className="section-top">
                    <strong>{r.credits} credits</strong>
                    <span className="pill">
                      {r.state === "REVIEW" ? "Needs review" : "Reserved"}
                    </span>
                  </div>
                  <p className="small-copy">
                    {new Date(r.createdAt).toLocaleString()} · {r.reference}
                  </p>
                  {r.state === "REVIEW" && (
                    <p>
                      Provider usage is unresolved. An administrator must review
                      the provider record before releasing or consuming these
                      credits.
                    </p>
                  )}
                  {admin && r.state === "REVIEW" && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void resolve(r.id);
                      }}
                    >
                      <label>
                        Credits to consume
                        <input
                          type="number"
                          required
                          min="0"
                          max={r.credits}
                          disabled={busy}
                          value={resolution[r.id]?.consumed ?? ""}
                          onChange={(e) =>
                            setResolution((old) => ({
                              ...old,
                              [r.id]: {
                                reason: old[r.id]?.reason || "",
                                consumed: e.target.value,
                              },
                            }))
                          }
                        />
                      </label>
                      <label>
                        Provider review evidence
                        <textarea
                          required
                          minLength={10}
                          maxLength={1000}
                          disabled={busy}
                          value={resolution[r.id]?.reason ?? ""}
                          onChange={(e) =>
                            setResolution((old) => ({
                              ...old,
                              [r.id]: {
                                consumed: old[r.id]?.consumed || "",
                                reason: e.target.value,
                              },
                            }))
                          }
                        />
                      </label>
                      {reviewChanged(r.id) && (
                        <p role="status">
                          Refresh credits before changing a submitted review, or
                          restore the original values to retry.
                        </p>
                      )}
                      <button
                        className="button"
                        disabled={
                          busy ||
                          reviewChanged(r.id) ||
                          (resolution[r.id]?.reason.trim().length ?? 0) < 10
                        }
                      >
                        Resolve reservation
                      </button>
                    </form>
                  )}
                </div>
              ))
            )}
            {data.nextReservationBefore && (
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void readReservations(
                    reservationFilter,
                    data.nextReservationBefore,
                  )
                }
              >
                Load older reservations
              </button>
            )}
          </section>
          <section className="panel">
            <h2>Credit history</h2>
            {!entries.length ? (
              <p className="small-copy">
                No credit transactions have been recorded.
              </p>
            ) : (
              <div className="content-table-wrap">
                <table className="content-table" aria-label="Credit history">
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Action</th>
                      <th scope="col">Available change</th>
                      <th scope="col">Reserved change</th>
                      <th scope="col">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e) => (
                      <tr key={e.id}>
                        <td>{new Date(e.createdAt).toLocaleString()}</td>
                        <td>{e.kind.toLowerCase()}</td>
                        <td>
                          {e.availableDelta > 0 ? "+" : ""}
                          {e.availableDelta}
                        </td>
                        <td>
                          {e.reservedDelta > 0 ? "+" : ""}
                          {e.reservedDelta}
                        </td>
                        <td>{e.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pageErrors.entries && <p role="alert">{pageErrors.entries}</p>}
            {next && (
              <button
                className="button"
                disabled={busy}
                onClick={() => void loadOlder("entries")}
              >
                Load older entries
              </button>
            )}
          </section>
          <AiCostBaselinePanel base={base} refreshNonce={costRefresh} />
          {admin && (
            <section className="panel">
              <h2>Platform credit adjustment</h2>
              <p className="small-copy">
                Available only to verified platform administrators. Every
                adjustment is permanent in the ledger; corrections require
                another entry. This does not transfer money.
              </p>
              <form onSubmit={adjust}>
                <label>
                  Credits to add or remove
                  <input
                    type="number"
                    required
                    min="-1000000"
                    max="1000000"
                    disabled={busy}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <label>
                  Adjustment reason
                  <textarea
                    required
                    minLength={10}
                    maxLength={1000}
                    disabled={busy}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                {pendingAdjustment && !busy && (
                  <div>
                    <p role="status">
                      Check credit history before starting a new adjustment. The
                      previous request may have been recorded.
                      {changedAdjustment &&
                        " Restore the submitted values to retry the same request."}
                    </p>
                    {changedAdjustment && (
                      <button
                        type="button"
                        className="button"
                        onClick={() => {
                          setAmount(String(pendingAdjustment.amount));
                          setReason(pendingAdjustment.reason);
                        }}
                      >
                        Restore submitted values
                      </button>
                    )}
                    {historyRefreshed && (
                      <button
                        type="button"
                        className="button"
                        onClick={() => {
                          setPendingAdjustment(null);
                          setAmount("");
                          setReason("");
                          setError("");
                        }}
                      >
                        I checked history — start a new adjustment
                      </button>
                    )}
                  </div>
                )}
                <button
                  className="button"
                  disabled={
                    busy ||
                    changedAdjustment ||
                    !Number(amount) ||
                    reason.trim().length < 10
                  }
                >
                  Record adjustment
                </button>
              </form>
            </section>
          )}
        </>
      )}
    </>
  );
}
