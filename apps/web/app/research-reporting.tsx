"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { researchCategories } from "../../../packages/core/research";
import {
  validateExplorerDateRange,
  type ResearchCategory,
} from "../../../packages/core/research-explorer";
import {
  CONFIDENCE_TIERS,
  type ConfidenceTier,
} from "../../../packages/core/research-quality";
import {
  EMPTY_RESEARCH_REPORT_FILTERS,
  buildResearchReportQueryString,
  type PrivacySafeResearchReportResponse,
  type ResearchExportFormat,
  type ResearchReportFilters,
} from "../../../packages/core/research-report-export";
import {
  ResearchSourceReference,
  formatEnumLabel,
  isAbortError,
  useWorkspaceReport,
} from "./research-intelligence-shared";
import styles from "./research-intelligence.module.css";

export function ResearchReporting({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const [draftFilters, setDraftFilters] = useState<ResearchReportFilters>(
    EMPTY_RESEARCH_REPORT_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] = useState<ResearchReportFilters>(
    EMPTY_RESEARCH_REPORT_FILTERS,
  );
  const [dateError, setDateError] = useState("");
  const [exportingFormat, setExportingFormat] =
    useState<ResearchExportFormat | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const exportControllerRef = useRef<AbortController | null>(null);

  const categoryId = useId();
  const tierId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const eligibleId = useId();
  const errorId = useId();

  const requestUrl = `${base}/research/report${buildResearchReportQueryString(
    appliedFilters,
  )}`;
  const {
    data: report,
    loading,
    error,
    refresh,
  } = useWorkspaceReport<PrivacySafeResearchReportResponse>(requestUrl);

  useEffect(() => {
    exportControllerRef.current?.abort();
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
    return () => {
      exportControllerRef.current?.abort();
    };
  }, [base]);

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const issue = validateExplorerDateRange(
      draftFilters.observedFrom,
      draftFilters.observedTo,
    );
    if (issue) {
      setDateError(issue);
      return;
    }
    setDateError("");
    const normalized: ResearchReportFilters = {
      category: draftFilters.category,
      confidenceTier: draftFilters.confidenceTier,
      market: draftFilters.market.trim(),
      language: draftFilters.language.trim(),
      observedFrom: draftFilters.observedFrom.trim(),
      observedTo: draftFilters.observedTo.trim(),
      eligibleOnly: draftFilters.eligibleOnly,
    };
    const nextUrl = `${base}/research/report${buildResearchReportQueryString(
      normalized,
    )}`;
    if (nextUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(normalized);
  }

  function resetFilters() {
    setDateError("");
    setDraftFilters(EMPTY_RESEARCH_REPORT_FILTERS);
    const resetUrl = `${base}/research/report`;
    if (resetUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(EMPTY_RESEARCH_REPORT_FILTERS);
  }

  async function downloadExport(format: ResearchExportFormat) {
    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;
    setExportingFormat(format);
    setExportError("");
    setExportNotice("");

    try {
      const qs = buildResearchReportQueryString(appliedFilters, format);
      const res = await fetch(`/api${base}/research/report/export${qs}`, {
        method: "GET",
        credentials: "include",
        signal: controller.signal,
        headers: {
          "X-Requested-With": "MarketingOS",
        },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(
          body.error?.message || `Export failed with status ${res.status}.`,
        );
      }
      const text = await res.text();
      if (controller.signal.aborted) return;
      const ext = format === "markdown" ? "md" : format;
      const mimeType =
        format === "csv"
          ? "text/csv;charset=utf-8"
          : format === "markdown"
            ? "text/markdown;charset=utf-8"
            : "application/json;charset=utf-8";
      const blob = new Blob([text], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `research-report-${new Date().toISOString().slice(0, 10)}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      setExportNotice(
        `Prepared privacy-safe ${format.toUpperCase()} export (${report?.records.length ?? 0} rows).`,
      );
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        setExportingFormat(null);
      }
    }
  }

  return (
    <section
      className={`panel ${styles.panelStack}`}
      aria-label="Research reporting and privacy-safe exports"
      aria-busy={loading || exportingFormat !== null}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2>Reporting &amp; privacy-safe exports</h2>
          <p className={styles.metaText}>
            Review privacy-scrubbed executive summaries and download JSON,
            formula-safe CSV, or cited Markdown reports with actor IDs and
            sensitive URL/contact tokens removed.{" "}
            {dirty
              ? "Opening an underlying record preserves unsaved Explorer edits via read-only preview."
              : "Open any listed record to verify its underlying evidence revision."}
          </p>
        </div>
        <button type="button" className="button" onClick={refresh}>
          Refresh report view
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={categoryId}>
            Report category
            <select
              id={categoryId}
              value={draftFilters.category}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  category: event.target.value as ResearchCategory | "",
                })
              }
            >
              <option value="">All categories</option>
              {researchCategories.map((category) => (
                <option key={category} value={category}>
                  {formatEnumLabel(category)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={tierId}>
            Confidence tier
            <select
              id={tierId}
              value={draftFilters.confidenceTier}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  confidenceTier: event.target.value as ConfidenceTier | "",
                })
              }
            >
              <option value="">All confidence tiers</option>
              {CONFIDENCE_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {formatEnumLabel(tier)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={marketId}>
            Report market
            <input
              id={marketId}
              type="text"
              maxLength={100}
              placeholder="Any market"
              value={draftFilters.market}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, market: event.target.value })
              }
            />
          </label>

          <label htmlFor={languageId}>
            Report language
            <input
              id={languageId}
              type="text"
              maxLength={80}
              placeholder="Any language"
              value={draftFilters.language}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  language: event.target.value,
                })
              }
            />
          </label>

          <label htmlFor={fromId}>
            Observed from
            <input
              id={fromId}
              type="date"
              value={draftFilters.observedFrom}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? errorId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  observedFrom: event.target.value,
                });
              }}
            />
          </label>

          <label htmlFor={toId}>
            Observed to
            <input
              id={toId}
              type="date"
              value={draftFilters.observedTo}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? errorId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  observedTo: event.target.value,
                });
              }}
            />
          </label>
        </div>

        <label
          htmlFor={eligibleId}
          style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}
        >
          <input
            id={eligibleId}
            type="checkbox"
            checked={draftFilters.eligibleOnly}
            onChange={(event) =>
              setDraftFilters({
                ...draftFilters,
                eligibleOnly: event.target.checked,
              })
            }
          />
          <span>Eligible for active strategy only</span>
        </label>

        {dateError && (
          <div id={errorId} className="alert error" role="alert">
            {dateError}
          </div>
        )}

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply report filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset report filters
          </button>
        </div>
      </form>

      <div
        className={styles.filterActions}
        role="group"
        aria-label="Export research report"
      >
        <button
          type="button"
          className="button primary"
          disabled={exportingFormat !== null || loading}
          onClick={() => void downloadExport("json")}
        >
          {exportingFormat === "json" ? "Exporting JSON…" : "Export JSON"}
        </button>
        <button
          type="button"
          className="button"
          disabled={exportingFormat !== null || loading}
          onClick={() => void downloadExport("csv")}
        >
          {exportingFormat === "csv" ? "Exporting CSV…" : "Export CSV"}
        </button>
        <button
          type="button"
          className="button"
          disabled={exportingFormat !== null || loading}
          onClick={() => void downloadExport("markdown")}
        >
          {exportingFormat === "markdown"
            ? "Exporting Markdown…"
            : "Export Markdown"}
        </button>
      </div>

      {exportNotice && <p className={styles.metaText}>{exportNotice}</p>}
      {exportError && (
        <div className="alert error" role="alert">
          {exportError}
        </div>
      )}

      {loading && <p role="status">Building privacy-safe research report…</p>}

      {error && (
        <div className="alert error" role="alert">
          <p>{error}</p>
          <button type="button" className="button" onClick={refresh}>
            Retry report view
          </button>
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Privacy &amp; export guarantee:</strong>{" "}
              {report.exportPrivacyNotice}
            </p>
            <p className={styles.metaText}>{report.coverage.scopeLabel}</p>
            <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
              {report.executiveSummary.redactedPersonalTokensTotal > 0 && (
                <span className={styles.warningBadge}>
                  Scrubbed {report.executiveSummary.redactedPersonalTokensTotal}{" "}
                  personal contact tokens
                </span>
              )}
              {report.coverage.scanWindowTruncated && (
                <span className={styles.warningBadge}>
                  Sample limit reached ({report.coverage.scannedCount} of{" "}
                  {report.coverage.totalSqlMatches})
                </span>
              )}
            </div>
          </div>

          <div className={styles.comparisonGrid}>
            <div className={styles.metricCard}>
              <h3>Report scope totals</h3>
              <p className={styles.metricValue}>
                {report.executiveSummary.totalEvaluated} observations
              </p>
              <p className={styles.metaText}>
                {report.executiveSummary.strategyEligibleCount}{" "}
                strategy-eligible ·{" "}
                {report.executiveSummary.distinctManualSources} distinct sources
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Quality profile</h3>
              <p className={styles.metricValue}>
                {report.executiveSummary.averageQualityScore !== null
                  ? `${report.executiveSummary.averageQualityScore}/100 avg`
                  : "No rows"}
              </p>
              <p className={styles.metaText}>
                {report.executiveSummary.highConfidenceCount} high ·{" "}
                {report.executiveSummary.mediumConfidenceCount} medium ·{" "}
                {report.executiveSummary.lowConfidenceCount +
                  report.executiveSummary.insufficientConfidenceCount}{" "}
                low/insuff.
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Domains &amp; lineage</h3>
              <p className={styles.metricValue}>
                {report.executiveSummary.distinctDomainsCount} domains
              </p>
              <p className={styles.metaText}>
                {report.executiveSummary.driftedStrategyJobsCount} drifted
                strategy runs linked
              </p>
            </div>
          </div>

          <section aria-label="Privacy-safe report rows">
            <div className={styles.sectionHeading}>
              <h3>Scrubbed report preview ({report.records.length})</h3>
            </div>
            {report.records.length === 0 ? (
              <p className={styles.metaText}>
                No records matched this report slice.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.records.map((row) => (
                  <li key={row.id} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(row.confidenceTier)} (
                        {row.qualityScore}/100)
                      </span>
                      <span className="pill">
                        {formatEnumLabel(row.category)}
                      </span>
                      <span className="pill">
                        {formatEnumLabel(row.citationStatus)}
                      </span>
                      <span className="pill">r{row.revision}</span>
                    </div>

                    <strong>{row.title}</strong>
                    <p className={styles.metaText}>{row.summary}</p>
                    <p className={styles.metaText}>
                      Observed: {row.observedDate ?? "Missing"} · Market:{" "}
                      {row.market || "Global"} · Language:{" "}
                      {row.language || "Unspecified"} · Source:{" "}
                      <ResearchSourceReference
                        sourceUrl={row.sourceUrl}
                        sourceLabel={row.sourceLabel}
                        fallback="Source omitted or missing"
                      />
                    </p>
                    <div className={styles.filterActions}>
                      <button
                        type="button"
                        className="button"
                        onClick={() => onOpenRecord(row.id, row.revision)}
                      >
                        Open source &amp; revision
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
