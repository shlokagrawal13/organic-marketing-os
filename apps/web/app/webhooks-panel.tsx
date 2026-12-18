"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, RefreshCw, ShieldCheck } from "lucide-react";
import { api, download } from "./api-client";
import styles from "./webhooks-panel.module.css";
import {
  SUPPORTED_BILLING_WEBHOOK_PROVIDERS,
  WEBHOOK_DOMAINS,
  WEBHOOK_VERIFY_DOMAINS,
  type WebhookDomainFilter,
  type WebhookVerifyDomain,
  type WebhooksOverviewReport,
} from "../../../packages/core/webhooks";

const PAGE_TAKE = 10;

interface VerifyUiResult {
  domain: string;
  provider: string | null;
  withinReplayWindow: boolean;
  timestampAgeSeconds: number;
  payloadHash: string;
  signatureSupplied: boolean;
  signatureValid: boolean;
  signatureStatus:
    "MISSING_SIGNATURE" | "INVALID_SIGNATURE" | "EXPIRED_TIMESTAMP" | "VALID";
  idempotencyOutcome:
    "NEW_EVENT" | "IDEMPOTENT_REPLAY" | "PAYLOAD_CONFLICT_409" | "UNVERIFIED";
  idempotencyReason: string;
  destinationCheck: {
    valid: boolean;
    reason: string | null;
    normalizedOrigin: string | null;
  } | null;
  clientGeneratedTimestamp: boolean;
}

export default function WebhooksPanel({
  base,
  onDenied,
}: {
  base: string;
  onDenied?: () => void;
}) {
  const headingId = useId();
  const domainSelectId = useId();
  const verifyDomainId = useId();
  const verifyProviderId = useId();
  const providerListId = useId();
  const urlInputId = useId();
  const keyInputId = useId();
  const secretInputId = useId();
  const timestampInputId = useId();
  const signatureInputId = useId();
  const payloadInputId = useId();

  const [domainFilter, setDomainFilter] = useState<WebhookDomainFilter>("ALL");
  const [skip, setSkip] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [report, setReport] = useState<WebhooksOverviewReport | null>(null);
  const [reportScopeKey, setReportScopeKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const [verifyDomain, setVerifyDomain] =
    useState<WebhookVerifyDomain>("PAYMENT");
  const [verifyProvider, setVerifyProvider] = useState("stripe");
  const [destUrl, setDestUrl] = useState("https://hooks.example.org/mos");
  const [idemKey, setIdemKey] = useState("evt_sample_idempotent_01");
  const [signingSecret, setSigningSecret] = useState("");
  const [timestampInput, setTimestampInput] = useState("");
  const [signatureHex, setSignatureHex] = useState("");
  const [rawPayload, setRawPayload] = useState('{"event":"render.succeeded"}');
  const [verifyResult, setVerifyResult] = useState<VerifyUiResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState("");

  const mountedRef = useRef(true);
  const deniedRef = useRef(denied);
  deniedRef.current = denied;
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportSeqRef = useRef(0);
  const verifyAbortRef = useRef<AbortController | null>(null);
  const verifySeqRef = useRef(0);

  const activeScopeKey = `${base}|${domainFilter}|${skip}|${reloadNonce}`;
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      exportSeqRef.current += 1;
      verifySeqRef.current += 1;
      abortRef.current?.abort();
      exportAbortRef.current?.abort();
      verifyAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    exportSeqRef.current += 1;
    exportAbortRef.current?.abort();
    setExporting(false);
    verifySeqRef.current += 1;
    verifyAbortRef.current?.abort();
    setVerifying(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const scopeAtStart = activeScopeKey;

    setReport(null);
    setReportScopeKey(null);
    setDenied(false);
    setError("");
    setExportError("");
    setExportNotice("");
    setVerifyResult(null);
    setVerifyError("");
    setLoading(true);

    const params = new URLSearchParams();
    params.set("domain", domainFilter);
    params.set("skip", String(skip));
    params.set("take", String(PAGE_TAKE));

    void api(
      `${base}/webhooks/overview?${params.toString()}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data: WebhooksOverviewReport) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          scopeAtStart !== latestScopeRef.current
        )
          return;
        setReport(data);
        setReportScopeKey(scopeAtStart);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (status === 403) {
          setDenied(true);
          setReport(null);
          setReportScopeKey(null);
          setLoading(false);
          onDenied?.();
          return;
        }
        setReport(null);
        setReportScopeKey(null);
        setError(
          err instanceof Error
            ? err.message
            : "Could not load webhook architecture overview.",
        );
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [activeScopeKey, base, domainFilter, skip, reloadNonce, onDenied]);

  const canExport =
    !denied &&
    !loading &&
    !error &&
    !exporting &&
    Boolean(report) &&
    reportScopeKey === activeScopeKey;

  const handleExport = useCallback(
    async (format: "csv" | "json") => {
      if (!canExport) return;
      exportAbortRef.current?.abort();
      const controller = new AbortController();
      exportAbortRef.current = controller;
      const seq = ++exportSeqRef.current;
      const scopeSnapshot = activeScopeKey;
      setExporting(true);
      setExportError("");
      setExportNotice("");
      try {
        const params = new URLSearchParams();
        params.set("format", format);
        params.set("domain", domainFilter);
        params.set("take", "100");

        if (format === "csv") {
          const res = await fetch(
            `/api${base}/webhooks/export?${params.toString()}`,
            {
              method: "GET",
              credentials: "include",
              headers: { "X-Requested-With": "MarketingOS" },
              signal: controller.signal,
            },
          );
          if (res.status === 403) {
            if (mountedRef.current) {
              setDenied(true);
              setReport(null);
              setReportScopeKey(null);
              onDenied?.();
            }
            return;
          }
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            throw new Error(
              payload?.error?.message || "Webhook audit CSV export failed.",
            );
          }
          const rawBytes = await res.arrayBuffer();
          if (
            !mountedRef.current ||
            deniedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeqRef.current ||
            scopeSnapshot !== latestScopeRef.current
          )
            return;
          const blob = new Blob([rawBytes], {
            type: "text/csv;charset=utf-8;",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `webhook-events-${domainFilter.toLowerCase()}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          const payload = await api(
            `${base}/webhooks/export?${params.toString()}`,
            "GET",
            undefined,
            controller.signal,
          );
          if (
            !mountedRef.current ||
            deniedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeqRef.current ||
            scopeSnapshot !== latestScopeRef.current
          )
            return;
          download(
            `webhook-events-${domainFilter.toLowerCase()}.json`,
            payload,
          );
        }
        if (
          !mountedRef.current ||
          deniedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeqRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        setExportNotice(
          `Downloaded ${format.toUpperCase()} webhook event ledger.`,
        );
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeqRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (status === 403) {
          setDenied(true);
          setReport(null);
          setReportScopeKey(null);
          onDenied?.();
          return;
        }
        setExportError(
          err instanceof Error
            ? err.message
            : "Could not export webhook event ledger.",
        );
      } finally {
        if (mountedRef.current && seq === exportSeqRef.current) {
          setExporting(false);
        }
      }
    },
    [canExport, activeScopeKey, domainFilter, base, onDenied],
  );

  const invalidateVerify = useCallback(() => {
    verifySeqRef.current += 1;
    verifyAbortRef.current?.abort();
    verifyAbortRef.current = null;
    if (mountedRef.current) {
      setVerifying(false);
      setVerifyResult(null);
      setVerifyError("");
    }
  }, []);

  const runVerifyContract = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (signingSecret.length < 16 || !rawPayload.trim()) return;
      verifyAbortRef.current?.abort();
      const controller = new AbortController();
      verifyAbortRef.current = controller;
      const seq = ++verifySeqRef.current;
      const scopeSnapshot = activeScopeKey;
      setVerifyResult(null);
      setVerifyError("");

      const trimmedTimestamp = timestampInput.trim();
      const clientGeneratedTimestamp = trimmedTimestamp.length === 0;
      let parsedTimestamp = Math.floor(Date.now() / 1000);
      if (!clientGeneratedTimestamp) {
        if (!/^\d+$/.test(trimmedTimestamp)) {
          setVerifyError(
            "Synthetic delivery timestamp must be a non-negative integer Unix timestamp in seconds.",
          );
          return;
        }
        parsedTimestamp = Number(trimmedTimestamp);
      }

      const trimmedProvider = verifyProvider.trim().toLowerCase();
      if (verifyDomain === "PAYMENT" && !trimmedProvider) {
        setVerifyError(
          "Billing provider is required when verifying PAYMENT domain webhooks.",
        );
        return;
      }

      const trimmedSignatureHex = signatureHex.trim();
      setVerifying(true);
      try {
        const res = (await api(
          `${base}/webhooks/verify`,
          "POST",
          {
            domain: verifyDomain,
            ...(verifyDomain === "PAYMENT"
              ? { provider: trimmedProvider }
              : {}),
            destinationUrl: destUrl.trim() || undefined,
            idempotencyKey: idemKey.trim(),
            timestampUnix: parsedTimestamp,
            rawPayload,
            signingSecret,
            ...(trimmedSignatureHex
              ? { signatureHex: trimmedSignatureHex }
              : {}),
          },
          controller.signal,
        )) as Omit<VerifyUiResult, "clientGeneratedTimestamp">;
        if (
          !mountedRef.current ||
          deniedRef.current ||
          controller.signal.aborted ||
          seq !== verifySeqRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        setVerifyResult({
          ...res,
          clientGeneratedTimestamp,
        });
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== verifySeqRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (status === 403) {
          setDenied(true);
          setReport(null);
          setReportScopeKey(null);
          setVerifyResult(null);
          onDenied?.();
          return;
        }
        setVerifyResult(null);
        setVerifyError(
          err instanceof Error
            ? err.message
            : "Webhook verification request failed.",
        );
      } finally {
        if (verifyAbortRef.current === controller) {
          verifyAbortRef.current = null;
        }
        if (mountedRef.current && seq === verifySeqRef.current) {
          setVerifying(false);
        }
      }
    },
    [
      base,
      activeScopeKey,
      verifyDomain,
      verifyProvider,
      destUrl,
      idemKey,
      signingSecret,
      timestampInput,
      signatureHex,
      rawPayload,
      onDenied,
    ],
  );

  if (denied) return null;

  return (
    <section
      className={`panel ${styles.panelSection}`}
      aria-labelledby={headingId}
    >
      <div className="section-top">
        <div>
          <span className="eyebrow muted">65 · WEBHOOK ARCHITECTURE</span>
          <h2 id={headingId}>Webhook architecture &amp; signed event inbox</h2>
          <p className="muted">
            Inspect idempotent event streams across payments, renders,
            publishing, AI/media callbacks, and social connections, and test
            HMAC/SSRF guards.
          </p>
        </div>
        <div className={styles.chipRow}>
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh webhooks
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("csv")}
          >
            <Download size={15} aria-hidden="true" />
            Export webhooks CSV
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("json")}
          >
            <Download size={15} aria-hidden="true" />
            Export webhooks JSON
          </button>
        </div>
      </div>

      <div className={styles.fieldGroup}>
        <label htmlFor={domainSelectId}>Webhook domain filter</label>
        <select
          id={domainSelectId}
          value={domainFilter}
          onChange={(e) => {
            setDomainFilter(e.target.value as WebhookDomainFilter);
            setSkip(0);
          }}
        >
          {WEBHOOK_DOMAINS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {exportNotice && (
        <div className="inline-notice" role="status">
          {exportNotice}
        </div>
      )}
      {exportError && (
        <div className="alert error" role="alert">
          {exportError}
        </div>
      )}
      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      )}

      {loading && (
        <p className="muted" role="status">
          Inspecting idempotent workspace event streams and billing inbox…
        </p>
      )}

      {!loading && !error && report && (
        <>
          <div className={styles.statGrid}>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Recorded events</span>
              <strong className={styles.statValue}>
                {report.summary.totalRecordedEvents}
              </strong>
              <small className="muted">
                {report.summary.paymentInboxEvents} billing inbox ·{" "}
                {report.summary.failedOrUnknownEvents} failed/unknown
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Render &amp; publish keys
              </span>
              <strong className={styles.statValue}>
                {report.summary.renderingCompletionEvents} /{" "}
                {report.summary.publishingAttemptEvents}
              </strong>
              <small className="muted">
                Unique requestKey ledger records (renders / publish attempts)
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>AI / media &amp; social</span>
              <strong className={styles.statValue}>
                {report.summary.aiMediaCallbackEvents} /{" "}
                {report.summary.activeSocialConnections}
              </strong>
              <small className="muted">
                Media callback jobs / active OAuth connections
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Outbound HTTP push</span>
              <strong className={styles.statValue}>Not configured</strong>
              <small className="muted">
                Signed payment inbox only; no unverified outbound subscribers
              </small>
            </article>
          </div>

          <div className={styles.disclosureNote} role="status">
            <strong>Architecture boundary:</strong> {report.methodologyNotice}
          </div>

          {report.coverage?.disclosure && (
            <div className={styles.disclosureNote} role="status">
              <strong>Ledger coverage notice:</strong>{" "}
              {report.coverage.disclosure}
            </div>
          )}

          {/* 5-Domain Coverage Matrix */}
          <div>
            <h3>Domain coverage &amp; idempotency contracts</h3>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">
                  Webhook architecture readiness across payment, social, AI
                  media, rendering, and publishing
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Domain</th>
                    <th scope="col">Inbound mechanism</th>
                    <th scope="col">Idempotency guarantee</th>
                    <th scope="col">Status &amp; count</th>
                  </tr>
                </thead>
                <tbody>
                  {report.domainMatrix.map((row) => (
                    <tr key={row.domain}>
                      <td>
                        <strong>{row.label}</strong>
                      </td>
                      <td>{row.inboundMechanism}</td>
                      <td>{row.idempotencyGuarantee}</td>
                      <td>
                        {row.outboundPushStatus} ({row.recordedEventsCount}{" "}
                        recorded)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Dry-run HMAC & SSRF Destination Validator */}
          <form
            className={styles.formGrid}
            onSubmit={(e) => void runVerifyContract(e)}
          >
            <h3>Dry-run signature &amp; destination simulator</h3>
            <p className="muted">
              Simulation only: performs zero outbound network delivery, uses
              synthetic inputs, leaves original external delivery age unchecked
              unless you enter a signed Unix timestamp, and keeps missing
              signatures unverified.
            </p>
            <div className={styles.fieldGroup}>
              <label htmlFor={verifyDomainId}>Verification domain</label>
              <select
                id={verifyDomainId}
                value={verifyDomain}
                onChange={(e) => {
                  setVerifyDomain(e.target.value as WebhookVerifyDomain);
                  invalidateVerify();
                }}
              >
                {WEBHOOK_VERIFY_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            {verifyDomain === "PAYMENT" ? (
              <div className={styles.fieldGroup}>
                <label htmlFor={verifyProviderId}>
                  Billing provider (stripe or test)
                </label>
                <input
                  id={verifyProviderId}
                  list={providerListId}
                  type="text"
                  required
                  value={verifyProvider}
                  onChange={(e) => {
                    setVerifyProvider(e.target.value);
                    invalidateVerify();
                  }}
                  maxLength={60}
                />
                <datalist id={providerListId}>
                  {SUPPORTED_BILLING_WEBHOOK_PROVIDERS.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>
            ) : (
              <p className="muted">
                Domain {verifyDomain} uses internal request/state keys rather
                than raw-body webhook SHA-256 hashes; stored idempotency remains
                unverified.
              </p>
            )}
            <div className={styles.fieldGroup}>
              <label htmlFor={urlInputId}>
                HTTPS destination URL (SSRF check)
              </label>
              <input
                id={urlInputId}
                type="text"
                value={destUrl}
                onChange={(e) => {
                  setDestUrl(e.target.value);
                  invalidateVerify();
                }}
                maxLength={500}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={keyInputId}>
                Idempotency key / external event ID
              </label>
              <input
                id={keyInputId}
                type="text"
                required
                value={idemKey}
                onChange={(e) => {
                  setIdemKey(e.target.value);
                  invalidateVerify();
                }}
                maxLength={200}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={secretInputId}>
                Signing secret (min 16 chars, never stored or echoed)
              </label>
              <input
                id={secretInputId}
                type="password"
                required
                minLength={16}
                value={signingSecret}
                onChange={(e) => {
                  setSigningSecret(e.target.value);
                  invalidateVerify();
                }}
                maxLength={256}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={timestampInputId}>
                Synthetic delivery timestamp (Unix sec, optional — blank uses
                simulated current time; original age unchecked)
              </label>
              <input
                id={timestampInputId}
                type="text"
                inputMode="numeric"
                placeholder="Blank = browser simulated current Unix time"
                value={timestampInput}
                onChange={(e) => {
                  setTimestampInput(e.target.value);
                  invalidateVerify();
                }}
                maxLength={16}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={signatureInputId}>
                Synthetic signature hex (64 hex chars, optional — leave blank to
                test missing-signature guard)
              </label>
              <input
                id={signatureInputId}
                type="text"
                placeholder="Optional 64-char HMAC-SHA256 hex digest"
                value={signatureHex}
                onChange={(e) => {
                  setSignatureHex(e.target.value);
                  invalidateVerify();
                }}
                maxLength={128}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={payloadInputId}>Raw JSON payload</label>
              <textarea
                id={payloadInputId}
                rows={2}
                required
                value={rawPayload}
                onChange={(e) => {
                  setRawPayload(e.target.value);
                  invalidateVerify();
                }}
                maxLength={32000}
              />
            </div>
            <div className={styles.chipRow}>
              <button
                type="submit"
                className="button primary"
                disabled={verifying || signingSecret.length < 16}
              >
                <ShieldCheck size={15} aria-hidden="true" />
                Verify signature &amp; destination
              </button>
            </div>
            {verifyError && (
              <div className="alert error" role="alert">
                {verifyError}
              </div>
            )}
            {verifyResult && (
              <div className={styles.disclosureNote} role="status">
                <strong>
                  Validator output: (dry-run simulation — no network delivery)
                </strong>{" "}
                Signature:{" "}
                {verifyResult.signatureStatus === "MISSING_SIGNATURE"
                  ? "Not supplied (missing-signature guard active — unverified)"
                  : verifyResult.signatureStatus === "INVALID_SIGNATURE"
                    ? "INVALID HMAC-SHA256 (rejected)"
                    : verifyResult.signatureStatus === "EXPIRED_TIMESTAMP"
                      ? "VALID HMAC-SHA256 (expired delivery timestamp)"
                      : "VALID HMAC-SHA256"}{" "}
                · Timestamp check:{" "}
                {verifyResult.clientGeneratedTimestamp
                  ? `Simulated browser current time (${verifyResult.timestampAgeSeconds}s age; original delivery age unchecked)`
                  : verifyResult.withinReplayWindow
                    ? `Within 300s replay window (${verifyResult.timestampAgeSeconds}s age; synthetic delivery timestamp)`
                    : `Expired (>300s replay window; ${verifyResult.timestampAgeSeconds}s age)`}{" "}
                · Payload SHA-256{" "}
                <code>{verifyResult.payloadHash.slice(0, 16)}…</code> · Domain{" "}
                {verifyResult.domain}
                {verifyResult.provider ? ` (${verifyResult.provider})` : ""} ·
                Idempotency: {verifyResult.idempotencyOutcome} (
                {verifyResult.idempotencyReason})
                {verifyResult.destinationCheck
                  ? ` · Destination SSRF check: ${verifyResult.destinationCheck.valid ? `ALLOWED (${verifyResult.destinationCheck.normalizedOrigin})` : `BLOCKED (${verifyResult.destinationCheck.reason})`}`
                  : ""}
              </div>
            )}
          </form>

          {/* Unified Idempotent Event Ledger */}
          <div>
            <h3>Workspace event &amp; webhook ledger</h3>
            {report.events.length === 0 ? (
              <p className="muted">
                No recorded events in the selected webhook domain filter yet.
              </p>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table>
                    <caption className="sr-only">
                      Paginated sanitized workspace webhook and idempotent event
                      ledger
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Event type</th>
                        <th scope="col">Domain &amp; source</th>
                        <th scope="col">Status</th>
                        <th scope="col">Idempotency key / hash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.events.map((ev) => (
                        <tr key={`${ev.domain}:${ev.id}`}>
                          <td>
                            <strong>{ev.eventType}</strong>
                            <div className="muted">{ev.occurredAt}</div>
                          </td>
                          <td>
                            {ev.domain} · {ev.providerOrSource}
                          </td>
                          <td>{ev.status}</td>
                          <td>
                            <code>{ev.idempotencyKeyOrHash}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {report.pagination.totalCount > PAGE_TAKE && (
                  <div className={styles.paginationRow}>
                    <button
                      type="button"
                      className="button"
                      disabled={skip === 0 || loading}
                      onClick={() => setSkip((s) => Math.max(0, s - PAGE_TAKE))}
                    >
                      Previous webhook events
                    </button>
                    <span className="muted">
                      Showing {skip + 1}–{skip + report.events.length} of{" "}
                      {report.pagination.totalCount}
                    </span>
                    <button
                      type="button"
                      className="button"
                      disabled={!report.pagination.hasMore || loading}
                      onClick={() => setSkip((s) => s + PAGE_TAKE)}
                    >
                      Next webhook events
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
