"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api } from "./api-client";
import styles from "./ai-cost-baseline.module.css";
import {
  AI_COST_TIERS,
  type AiCostBaselineReport,
  type AiCostTier,
} from "../../../packages/core/ai-cost-baseline";
import {
  canReadAiCostBaseline,
  extractWorkspaceIdFromBase,
  formatCoverageDisclosure,
  getAiCostAccessLossMessage,
  isAiCostAccessLossError,
  parseAndValidateAiCostCsv,
  parseAndValidateAiCostJsonExport,
  parseAndValidateAiCostReport,
  sanitizeAiCostError,
  type AiCostAccessLossStatus,
} from "./ai-cost-baseline-helpers";

const PAGE_TAKE = 10;

export function computeUtcLast30DaysWindow(refDate = new Date()): {
  startDate: string;
  endDate: string;
} {
  const endMs = Date.UTC(
    refDate.getUTCFullYear(),
    refDate.getUTCMonth(),
    refDate.getUTCDate(),
    23,
    59,
    59,
    999,
  );
  const startMs = endMs - 30 * 24 * 60 * 60 * 1000 + 1;
  return {
    startDate: new Date(startMs).toISOString(),
    endDate: new Date(endMs).toISOString(),
  };
}

export function formatUsdOrUnknown(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) {
    return "Unknown (unpriced)";
  }
  return `$${usd.toFixed(4)}`;
}

export function formatInrOrUnknown(inr: number | null | undefined): string {
  if (inr === null || inr === undefined || !Number.isFinite(inr)) {
    return "Unknown";
  }
  return `₹${inr.toFixed(2)}`;
}

function triggerValidatedBlobDownload(
  filename: string,
  bytes: ArrayBuffer,
  mimeType: string,
) {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AiCostBaselinePanel({
  base,
  refreshNonce,
  role,
  onAccessLoss,
}: {
  base: string;
  refreshNonce: number;
  role?: string;
  onAccessLoss?: (status: AiCostAccessLossStatus) => void;
}) {
  const headingId = useId();
  const windowSelectId = useId();
  const tierSelectId = useId();
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const roleAllowed = role === undefined || canReadAiCostBaseline(role);

  const [windowPreset, setWindowPreset] = useState<"all" | "30d">("all");
  const [frozenWindow, setFrozenWindow] = useState<{
    startDate: string;
    endDate: string;
  }>(() => computeUtcLast30DaysWindow());
  const [selectedTier, setSelectedTier] = useState<AiCostTier | "">("");
  const [skip, setSkip] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [report, setReport] = useState<AiCostBaselineReport | null>(null);
  const [reportScopeKey, setReportScopeKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deniedStatus, setDeniedStatus] =
    useState<AiCostAccessLossStatus | null>(roleAllowed ? null : 403);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const mountedRef = useRef(true);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const productionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const pendingPageFocusRef = useRef(false);
  const deniedRef = useRef(deniedStatus !== null);
  deniedRef.current = deniedStatus !== null;
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportSeqRef = useRef(0);
  const exportLockRef = useRef(false);
  const onAccessLossRef = useRef(onAccessLoss);
  onAccessLossRef.current = onAccessLoss;

  const windowDates =
    windowPreset === "30d"
      ? frozenWindow
      : { startDate: undefined, endDate: undefined };
  const activeScopeKey = `${base}|${role ?? ""}|${windowPreset}|${windowDates.startDate ?? ""}|${windowDates.endDate ?? ""}|${selectedTier}|${skip}|${reloadNonce}|${refreshNonce}`;
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;

  const abortExport = useCallback(() => {
    exportSeqRef.current += 1;
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    exportLockRef.current = false;
  }, []);

  const enterDeniedState = useCallback(
    (status: AiCostAccessLossStatus) => {
      seqRef.current += 1;
      pendingPageFocusRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      abortExport();
      setDeniedStatus(status);
      setReport(null);
      setReportScopeKey(null);
      setError("");
      setExportError("");
      setExportNotice("");
      setExporting(false);
      setLoading(false);
      headingRef.current?.focus();
      onAccessLossRef.current?.(status);
    },
    [abortExport],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      abortRef.current?.abort();
      abortExport();
    };
  }, [abortExport]);

  useEffect(() => {
    setFrozenWindow(computeUtcLast30DaysWindow());
  }, [base, refreshNonce]);

  useEffect(() => {
    abortExport();
    setExporting(false);

    if (!roleAllowed) {
      seqRef.current += 1;
      pendingPageFocusRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      setReport(null);
      setReportScopeKey(null);
      setDeniedStatus(403);
      setError("");
      setExportError("");
      setExportNotice("");
      setLoading(false);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const scopeAtStart = activeScopeKey;

    setReport(null);
    setReportScopeKey(null);
    setDeniedStatus(null);
    setExportError("");
    setExportNotice("");
    setLoading(true);
    setError("");

    const params = new URLSearchParams();
    params.set("skip", String(skip));
    params.set("take", String(PAGE_TAKE));
    if (selectedTier) params.set("tier", selectedTier);
    if (windowDates.startDate) params.set("startDate", windowDates.startDate);
    if (windowDates.endDate) params.set("endDate", windowDates.endDate);

    void api(
      `${base}/ai-cost-baseline/overview?${params.toString()}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          scopeAtStart !== latestScopeRef.current
        )
          return;
        const validated = parseAndValidateAiCostReport(data, {
          organizationId: expectedOrgId,
          windowPreset,
          startDate: windowDates.startDate,
          endDate: windowDates.endDate,
          tier: selectedTier,
          skip,
          take: PAGE_TAKE,
          mode: "overview",
        });
        setReport(validated);
        setReportScopeKey(scopeAtStart);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          scopeAtStart !== latestScopeRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (isAiCostAccessLossError(status, (err as Error)?.message)) {
          enterDeniedState(status);
          return;
        }
        setReport(null);
        setReportScopeKey(null);
        setError(sanitizeAiCostError(err, "Could not load AI cost baseline."));
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    activeScopeKey,
    base,
    expectedOrgId,
    roleAllowed,
    skip,
    selectedTier,
    windowPreset,
    windowDates.startDate,
    windowDates.endDate,
    refreshNonce,
    reloadNonce,
    abortExport,
    enterDeniedState,
  ]);

  useEffect(() => {
    if (
      !pendingPageFocusRef.current ||
      loading ||
      deniedStatus !== null ||
      error ||
      !report ||
      reportScopeKey !== activeScopeKey
    ) {
      return;
    }
    pendingPageFocusRef.current = false;
    requestAnimationFrame(() => {
      productionHeadingRef.current?.focus();
    });
  }, [activeScopeKey, deniedStatus, error, loading, report, reportScopeKey]);

  const denied = deniedStatus !== null;
  const canExport =
    roleAllowed &&
    !denied &&
    !loading &&
    !error &&
    !exporting &&
    Boolean(report) &&
    reportScopeKey === activeScopeKey;

  const handleExport = useCallback(
    async (format: "csv" | "json") => {
      if (!canExport || exportLockRef.current) return;
      exportLockRef.current = true;
      exportAbortRef.current?.abort();
      const controller = new AbortController();
      exportAbortRef.current = controller;
      const seq = ++exportSeqRef.current;
      const scopeSnapshot = activeScopeKey;
      setExporting(true);
      setExportError("");
      setExportNotice("");

      const isCurrent = () =>
        mountedRef.current &&
        !deniedRef.current &&
        !controller.signal.aborted &&
        seq === exportSeqRef.current &&
        scopeSnapshot === latestScopeRef.current;

      try {
        const params = new URLSearchParams();
        params.set("format", format);
        params.set("take", "100");
        if (selectedTier) params.set("tier", selectedTier);
        if (windowDates.startDate)
          params.set("startDate", windowDates.startDate);
        if (windowDates.endDate) params.set("endDate", windowDates.endDate);

        const res = await fetch(
          `/api${base}/ai-cost-baseline/export?${params.toString()}`,
          {
            method: "GET",
            credentials: "include",
            headers: { "X-Requested-With": "MarketingOS" },
            signal: controller.signal,
          },
        );
        if (!isCurrent()) return;

        if (!res.ok) {
          const errPayload = (await res.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          if (!isCurrent()) return;
          const message = errPayload?.error?.message;
          if (isAiCostAccessLossError(res.status, message)) {
            enterDeniedState(res.status);
            return;
          }
          throw new Error(
            sanitizeAiCostError(
              message,
              format === "csv"
                ? "AI cost baseline CSV export failed."
                : "AI cost baseline JSON export failed.",
            ),
          );
        }

        const contentType = res.headers.get("content-type");
        const rawBytes = await res.arrayBuffer();
        if (!isCurrent()) return;

        const dateStamp = new Date().toISOString().slice(0, 10);
        if (format === "csv") {
          const parsedCsv = parseAndValidateAiCostCsv(rawBytes, contentType, {
            organizationId: expectedOrgId,
            tier: selectedTier,
          });
          if (!isCurrent()) return;
          triggerValidatedBlobDownload(
            `ai-cost-baseline-${dateStamp}.csv`,
            rawBytes,
            "text/csv;charset=utf-8;",
          );
          setExportNotice(
            parsedCsv.totalProductionCount !== null
              ? parsedCsv.truncated
                ? `Downloaded CSV AI cost baseline report (${parsedCsv.productionItemCount} of ${parsedCsv.totalProductionCount} production items; export truncated or partial scan).`
                : `Downloaded CSV AI cost baseline report (${parsedCsv.productionItemCount} of ${parsedCsv.totalProductionCount} production items).`
              : parsedCsv.truncated
                ? `Downloaded CSV AI cost baseline report (${parsedCsv.productionItemCount} production items; export truncated or partial scan).`
                : `Downloaded CSV AI cost baseline report (${parsedCsv.productionItemCount} production items).`,
          );
        } else {
          const parsedReport = parseAndValidateAiCostJsonExport(
            rawBytes,
            contentType,
            {
              organizationId: expectedOrgId,
              windowPreset,
              startDate: windowDates.startDate,
              endDate: windowDates.endDate,
              tier: selectedTier,
            },
          );
          if (!isCurrent()) return;
          const encoded = new TextEncoder().encode(
            JSON.stringify(parsedReport, null, 2),
          );
          triggerValidatedBlobDownload(
            `ai-cost-baseline-${dateStamp}.json`,
            encoded.buffer,
            "application/json;charset=utf-8",
          );
          setExportNotice(
            parsedReport.pagination.truncated || !parsedReport.coverage.complete
              ? `Downloaded JSON AI cost baseline report (${parsedReport.items.length} of ${parsedReport.pagination.totalCount} production items; export truncated or partial scan).`
              : `Downloaded JSON AI cost baseline report (${parsedReport.items.length} of ${parsedReport.pagination.totalCount} production items).`,
          );
        }
      } catch (err: unknown) {
        if (!isCurrent()) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (isAiCostAccessLossError(status, (err as Error)?.message)) {
          enterDeniedState(status);
          return;
        }
        setExportError(
          sanitizeAiCostError(err, "Could not export AI cost baseline."),
        );
      } finally {
        if (exportAbortRef.current === controller) {
          exportAbortRef.current = null;
          exportLockRef.current = false;
          if (mountedRef.current) {
            setExporting(false);
          }
        }
      }
    },
    [
      canExport,
      activeScopeKey,
      selectedTier,
      windowPreset,
      windowDates.startDate,
      windowDates.endDate,
      base,
      expectedOrgId,
      enterDeniedState,
    ],
  );

  const handleRefresh = () => {
    if (windowPreset === "30d") {
      setFrozenWindow(computeUtcLast30DaysWindow());
      setSkip(0);
    }
    setReloadNonce((n) => n + 1);
  };

  const changePage = (nextSkip: number) => {
    pendingPageFocusRef.current = true;
    setSkip(Math.max(0, nextSkip));
  };

  return (
    <section
      className={`panel ${styles.panelSection}`}
      aria-labelledby={headingId}
      aria-busy={loading || exporting}
    >
      <div className="section-top">
        <div>
          <span className="eyebrow muted">53 · AI COST BASELINE</span>
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>
            AI cost baseline &amp; unit economics
          </h2>
          <p className="muted">
            Track estimated text AI spend, settled media generation charges, and
            per-video unit costs (including failed and uncertain jobs) against
            tier benchmarks.
          </p>
        </div>
        <div className={styles.chipRow}>
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={handleRefresh}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh baseline
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("csv")}
          >
            <Download size={15} aria-hidden="true" />
            Export baseline CSV
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("json")}
          >
            <Download size={15} aria-hidden="true" />
            Export baseline JSON
          </button>
        </div>
      </div>

      <div className={styles.controlsRow}>
        <div className={styles.selectGroup}>
          <label htmlFor={windowSelectId}>Usage window</label>
          <select
            id={windowSelectId}
            disabled={!roleAllowed}
            value={windowPreset}
            onChange={(e) => {
              const next = e.target.value as "all" | "30d";
              if (next === "30d") setFrozenWindow(computeUtcLast30DaysWindow());
              setWindowPreset(next);
              setSkip(0);
            }}
          >
            <option value="all">All recorded usage</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>
        <div className={styles.selectGroup}>
          <label htmlFor={tierSelectId}>Production tier filter</label>
          <select
            id={tierSelectId}
            disabled={!roleAllowed}
            value={selectedTier}
            onChange={(e) => {
              setSelectedTier(e.target.value as AiCostTier | "");
              setSkip(0);
            }}
          >
            <option value="">All tiers</option>
            {AI_COST_TIERS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className={`muted ${styles.metaNote}`}>
        Table shows 10 production items per page. CSV and JSON exports include
        up to 100 matching production items per download (distinct from total
        window counts).
      </p>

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
      {denied && deniedStatus !== null && (
        <div className="alert error" role="alert">
          {getAiCostAccessLossMessage(deniedStatus)}
        </div>
      )}

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            {error}
          </div>
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={handleRefresh}
          >
            Retry
          </button>
        </div>
      )}

      {loading && (
        <p className="muted" role="status">
          Calculating provider AI telemetry and per-video unit costs…
        </p>
      )}

      {!denied && !loading && !error && report && (
        <>
          <div className={styles.statGrid}>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Text AI estimated spend</span>
              <strong className={styles.statValue}>
                {formatUsdOrUnknown(report.summary.textAi.estimatedCostUsd)}
              </strong>
              <small className="muted">
                {formatInrOrUnknown(
                  report.summary.textAi.estimatedCostInrBenchmark,
                )}{" "}
                benchmark · Status: {report.summary.textAi.costStatus} (
                {report.summary.textAi.estimateCoveragePercent !== null
                  ? `${report.summary.textAi.estimateCoveragePercent}% priced`
                  : "no attempts"}
                )
              </small>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Media billed actual spend
              </span>
              <strong className={styles.statValue}>
                {formatUsdOrUnknown(
                  report.summary.mediaGeneration.actualCostUsd,
                )}
              </strong>
              <small className="muted">
                {formatInrOrUnknown(
                  report.summary.mediaGeneration.actualCostInrBenchmark,
                )}{" "}
                benchmark · Quoted:{" "}
                {formatUsdOrUnknown(
                  report.summary.mediaGeneration.quotedCostUsd,
                )}
              </small>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>Attributed media / video</span>
              <strong className={styles.statValue}>
                {formatInrOrUnknown(
                  report.summary.videoUnitEconomics
                    .measuredMediaActualPerVideoInr,
                )}
              </strong>
              <small className="muted">
                {report.summary.videoUnitEconomics.succeededVideoRenders}{" "}
                succeeded render(s) · Target: ₹30–₹40 (initial ₹40–₹60) ·{" "}
                {report.summary.videoUnitEconomics.optimizationStatus}
                {report.summary.videoUnitEconomics
                  .workspaceSpendPerSucceededRenderInr !== null &&
                report.summary.videoUnitEconomics
                  .measuredMediaActualPerVideoInr === null
                  ? ` · Workspace spend/render ratio: ₹${report.summary.videoUnitEconomics.workspaceSpendPerSucceededRenderInr.toFixed(2)}`
                  : ""}
              </small>
            </article>

            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Failed &amp; uncertain ops included
              </span>
              <strong className={styles.statValue}>
                {report.summary.textAi.failedAttempts +
                  report.summary.textAi.unknownOutcomeCount +
                  report.summary.mediaGeneration.failedAndUnknownJobs}
              </strong>
              <small className="muted">
                Text failed/unknown cost:{" "}
                {report.summary.textAi.failedAndUnknownEstimatedCostUsd !== null
                  ? formatUsdOrUnknown(
                      report.summary.textAi.failedAndUnknownEstimatedCostUsd,
                    )
                  : "None / unknown"}{" "}
                {report.summary.textAi.parentJobFailedAttempts > 0
                  ? `· Failed parent jobs' ok retries (${report.summary.textAi.parentJobFailedAttempts}): ${formatUsdOrUnknown(report.summary.textAi.parentJobFailedEstimatedCostUsd)} `
                  : ""}
                · Media quoted:{" "}
                {formatUsdOrUnknown(
                  report.summary.mediaGeneration.failedAndUnknownQuotedUsd,
                )}
              </small>
            </article>
          </div>

          <div className={styles.disclosureNote} role="status">
            <strong>Baseline methodology &amp; FX disclosure:</strong>{" "}
            {report.methodologyNotice} {report.fxBenchmark.disclosure}{" "}
            <strong>Target evaluation:</strong>{" "}
            {report.summary.videoUnitEconomics.optimizationNotice}
          </div>

          {report.coverage?.disclosure && (
            <div className={styles.disclosureNote} role="status">
              <strong>Partial attribution notice:</strong>{" "}
              {formatCoverageDisclosure(report.coverage.disclosure)}
              <div className={styles.coverageChipList}>
                <span>
                  Text AI: {report.coverage.evaluatedUsages}/
                  {report.coverage.totalUsages}
                </span>
                <span>
                  Media: {report.coverage.evaluatedMedia}/
                  {report.coverage.totalMedia}
                </span>
                <span>
                  Renders: {report.coverage.evaluatedRenders}/
                  {report.coverage.totalRenders}
                </span>
                <span>
                  Reservations: {report.coverage.evaluatedReservations}/
                  {report.coverage.totalReservations}
                </span>
              </div>
            </div>
          )}

          {/* Planning Tier Benchmark Matrix */}
          <div>
            <h3>Tier cost benchmarks (Master Spec §53)</h3>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">
                  Planning INR tier benchmarks compared with workspace
                  production items
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Tier</th>
                    <th scope="col">Target band (INR)</th>
                    <th scope="col">Scope</th>
                    <th scope="col">Production items</th>
                    <th scope="col">Avg measured media (INR)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.tierBenchmarks.map((tier) => (
                    <tr key={tier.id}>
                      <td>
                        <strong>{tier.label}</strong>
                      </td>
                      <td>
                        ₹{tier.minInr}–
                        {tier.id === "PREMIUM_HEAVY"
                          ? "₹250+"
                          : tier.maxInr !== null
                            ? `₹${tier.maxInr}`
                            : "open"}
                      </td>
                      <td>{tier.durationSpec}</td>
                      <td>
                        {tier.productionItemsCount} total (
                        {tier.completePricedCount} complete priced)
                      </td>
                      <td>{formatInrOrUnknown(tier.avgKnownMediaActualInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Model & Route Telemetry */}
          <div>
            <h3>Provider &amp; model telemetry</h3>
            {report.byModel.length === 0 ? (
              <p className="muted">
                No AI text or media generation usage recorded in this window.
              </p>
            ) : (
              <div className={styles.tableWrap}>
                <table>
                  <caption className="sr-only">
                    Recorded provider and model attempts, failures, and costs
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Model route</th>
                      <th scope="col">Channel</th>
                      <th scope="col">Attempts (fail / unknown)</th>
                      <th scope="col">Status</th>
                      <th scope="col">Known USD</th>
                      <th scope="col">Failed USD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byModel.map((m, idx) => (
                      <tr
                        key={`${m.category}:${m.provider}:${m.model}:${m.qualityTier}:${idx}`}
                      >
                        <td>
                          <strong>{m.model}</strong> ({m.qualityTier})
                          <div className="muted">
                            {m.provider}
                            {m.providerAttribution === "KIND_GROUP_UNATTRIBUTED"
                              ? " · kind grouping"
                              : ""}
                          </div>
                        </td>
                        <td>
                          {m.category === "TEXT_AI_ESTIMATE"
                            ? `Text (${m.taskOrKind})`
                            : `Media (${m.taskOrKind})`}
                        </td>
                        <td>
                          {m.attempts} ({m.failedAttempts} fail /{" "}
                          {m.unknownOutcomeCount} unknown
                          {m.parentJobFailedAttempts > 0
                            ? ` / ${m.parentJobFailedAttempts} parent-fail retry`
                            : ""}
                          )
                        </td>
                        <td>
                          {m.costStatus} (
                          {m.estimateCoveragePercent !== null
                            ? `${m.estimateCoveragePercent}%`
                            : "N/A"}
                          )
                        </td>
                        <td>
                          {formatUsdOrUnknown(m.knownUsd)} (
                          {formatInrOrUnknown(m.knownInrBenchmark)})
                        </td>
                        <td>
                          {m.failedKnownUsd !== null
                            ? formatUsdOrUnknown(m.failedKnownUsd)
                            : "None / unknown"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Paginated Per-Production Unit Costs */}
          <div>
            <h3 ref={productionHeadingRef} tabIndex={-1}>
              Per-video / content production unit costs
            </h3>
            {report.items.length === 0 ? (
              <div className={styles.emptyPageBlock}>
                <p className="muted" role="status">
                  {skip > 0 && report.pagination.totalCount > 0
                    ? `This page is no longer available because the matching production count changed (${report.pagination.totalCount} total).`
                    : "No rendered or media-targeted content items found for the selected filters."}
                </p>
                {skip > 0 && (
                  <div className={styles.paginationRow}>
                    <button
                      type="button"
                      className="button"
                      disabled={loading}
                      onClick={() => changePage(Math.max(0, skip - PAGE_TAKE))}
                    >
                      Previous production page
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={loading}
                      onClick={() => changePage(0)}
                    >
                      Return to first page
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table>
                    <caption className="sr-only">
                      Per-content render duration, tier classification, and
                      media charges
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Content production</th>
                        <th scope="col">Tier &amp; duration</th>
                        <th scope="col">Renders / failed AI</th>
                        <th scope="col">Quoted USD</th>
                        <th scope="col">Actual USD / INR</th>
                        <th scope="col">Band status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={item.contentId}>
                          <td>
                            <strong>{item.contentTitle}</strong>
                            <div className="muted">
                              {item.platform} · {item.format}
                            </div>
                          </td>
                          <td>
                            {item.tierLabel}
                            <div className="muted">
                              {item.videoDurationSec !== null
                                ? `${item.videoDurationSec.toFixed(1)}s`
                                : "No render duration yet"}
                            </div>
                          </td>
                          <td>
                            {item.succeededRenders}/{item.totalRenders} renders
                            · {item.failedOrUnknownMediaCount} failed/unknown
                          </td>
                          <td>{formatUsdOrUnknown(item.mediaQuotedUsd)}</td>
                          <td>
                            {item.mediaActualStatus === "NONE" ? (
                              <>
                                None attributed
                                <div className="muted">
                                  Reused / uploaded or external-window assets
                                </div>
                              </>
                            ) : (
                              <>
                                {formatUsdOrUnknown(item.mediaActualUsd)} (
                                {formatInrOrUnknown(
                                  item.mediaActualInrBenchmark,
                                )}
                                )
                                <div className="muted">
                                  Status: {item.mediaActualStatus}
                                </div>
                              </>
                            )}
                          </td>
                          <td>{item.bandComparison}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(report.pagination.totalCount > PAGE_TAKE || skip > 0) && (
                  <div className={styles.paginationRow}>
                    <button
                      type="button"
                      className="button"
                      disabled={skip === 0 || loading}
                      onClick={() => changePage(skip - PAGE_TAKE)}
                    >
                      Previous production page
                    </button>
                    <span className="muted">
                      Showing {skip + 1}–{skip + report.items.length} of{" "}
                      {report.pagination.totalCount}
                    </span>
                    <button
                      type="button"
                      className="button"
                      disabled={!report.pagination.hasMore || loading}
                      onClick={() => changePage(skip + PAGE_TAKE)}
                    >
                      Next production page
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
