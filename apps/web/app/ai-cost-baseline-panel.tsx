"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api, download } from "./api-client";
import styles from "./ai-cost-baseline.module.css";
import {
  AI_COST_TIERS,
  type AiCostBaselineReport,
  type AiCostTier,
} from "../../../packages/core/ai-cost-baseline";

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

export default function AiCostBaselinePanel({
  base,
  refreshNonce,
}: {
  base: string;
  refreshNonce: number;
}) {
  const headingId = useId();
  const windowSelectId = useId();
  const tierSelectId = useId();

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
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const mountedRef = useRef(true);
  const deniedRef = useRef(denied);
  deniedRef.current = denied;
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportSeqRef = useRef(0);
  const windowDates =
    windowPreset === "30d"
      ? frozenWindow
      : { startDate: undefined, endDate: undefined };
  const activeScopeKey = `${base}|${windowPreset}|${windowDates.startDate ?? ""}|${windowDates.endDate ?? ""}|${selectedTier}|${skip}|${reloadNonce}|${refreshNonce}`;
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      exportSeqRef.current += 1;
      abortRef.current?.abort();
      exportAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setFrozenWindow(computeUtcLast30DaysWindow());
  }, [base, refreshNonce]);

  useEffect(() => {
    exportSeqRef.current += 1;
    exportAbortRef.current?.abort();
    setExporting(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const scopeAtStart = activeScopeKey;

    setReport(null);
    setReportScopeKey(null);
    setDenied(false);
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
      .then((data: AiCostBaselineReport) => {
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
          return;
        }
        setReport(null);
        setReportScopeKey(null);
        setError(
          err instanceof Error
            ? err.message
            : "Could not load AI cost baseline.",
        );
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    activeScopeKey,
    base,
    skip,
    selectedTier,
    windowPreset,
    windowDates.startDate,
    windowDates.endDate,
    refreshNonce,
    reloadNonce,
  ]);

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
        params.set("take", "100");
        if (selectedTier) params.set("tier", selectedTier);
        if (windowDates.startDate)
          params.set("startDate", windowDates.startDate);
        if (windowDates.endDate) params.set("endDate", windowDates.endDate);

        if (format === "csv") {
          const res = await fetch(
            `/api${base}/ai-cost-baseline/export?${params.toString()}`,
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
            }
            return;
          }
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            throw new Error(
              payload?.error?.message || "AI cost baseline CSV export failed.",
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
          a.download = `ai-cost-baseline-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          const payload = await api(
            `${base}/ai-cost-baseline/export?${params.toString()}`,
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
            `ai-cost-baseline-${new Date().toISOString().slice(0, 10)}.json`,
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
          `Downloaded ${format.toUpperCase()} AI cost baseline report.`,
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
          return;
        }
        setExportError(
          err instanceof Error
            ? err.message
            : "Could not export AI cost baseline.",
        );
      } finally {
        if (mountedRef.current && seq === exportSeqRef.current) {
          setExporting(false);
        }
      }
    },
    [
      canExport,
      activeScopeKey,
      selectedTier,
      windowDates.startDate,
      windowDates.endDate,
      base,
    ],
  );

  return (
    <section
      className={`panel ${styles.panelSection}`}
      aria-labelledby={headingId}
    >
      <div className="section-top">
        <div>
          <span className="eyebrow muted">53 · AI COST BASELINE</span>
          <h2 id={headingId}>AI cost baseline &amp; unit economics</h2>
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
            onClick={() => {
              setFrozenWindow(computeUtcLast30DaysWindow());
              setReloadNonce((n) => n + 1);
            }}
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
      {denied && (
        <div className="alert error" role="alert">
          AI cost baseline telemetry is restricted to workspace OWNER, ADMIN,
          and ANALYST roles.
        </div>
      )}

      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setFrozenWindow(computeUtcLast30DaysWindow());
              setReloadNonce((n) => n + 1);
            }}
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
              {report.coverage.disclosure}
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
            <h3>Per-video / content production unit costs</h3>
            {report.items.length === 0 ? (
              <p className="muted">
                No rendered or media-targeted content items found for the
                selected filters.
              </p>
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

                {report.pagination.totalCount > PAGE_TAKE && (
                  <div className={styles.paginationRow}>
                    <button
                      type="button"
                      className="button"
                      disabled={skip === 0 || loading}
                      onClick={() => setSkip((s) => Math.max(0, s - PAGE_TAKE))}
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
                      onClick={() => setSkip((s) => s + PAGE_TAKE)}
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
