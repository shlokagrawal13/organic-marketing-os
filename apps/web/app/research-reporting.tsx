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

const FORBIDDEN_EXPORT_KEYS = new Set([
  "createdBy",
  "reviewedBy",
  "actorId",
  "passwordHash",
  "accessToken",
  "refreshToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "clientSecret",
  "oauthState",
  "authorizationCode",
  "apiKey",
]);

const RAW_SECRET_OR_STACK =
  /\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{6,}|\bAIza[A-Za-z0-9_-]{10,}|\bya29\.[A-Za-z0-9_-]{10,}|\bX-Amz-(?:Signature|Credential|Security-Token)=|\breq_[A-Za-z0-9]{6,}|\b(?:access_token|refresh_token|client_secret|oauth_token|api_key)\s*[=:]|https?:\/\/\S+[?&](?:token|sig|signature|key|code|state|access_token|refresh_token)=|\n\s+at\s+\S+\s*\(/i;

const EXPECTED_CSV_HEADER = '"id","revision","title","category",';
const EXPECTED_MD_HEADER = "# Workspace Research Report (Privacy-Safe Export)";

function hasForbiddenExportKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenExportKeys(item, depth + 1));
  }
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_KEYS.has(key)) return true;
    if (hasForbiddenExportKeys(nested, depth + 1)) return true;
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResearchAccessDenial(
  status: number | null | undefined,
  message: string | undefined,
): boolean {
  if (status === 401 || status === 403) return true;
  if (status === 404 && (message || "").trim() === "Workspace not found.") {
    return true;
  }
  return false;
}

function researchDenialMessage(status: number | null | undefined): string {
  if (status === 401) return "Session expired. Sign in again.";
  if (status === 404) {
    return "This workspace is unavailable or access was revoked.";
  }
  return "Access denied. Reload the workspace to check your permissions.";
}

function sanitizeExportError(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 240) return fallback;
  if (RAW_SECRET_OR_STACK.test(trimmed)) return fallback;
  if (
    /[<>]/.test(trimmed) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

function validateAndCountExportPayload(
  format: ResearchExportFormat,
  contentType: string,
  text: string,
): number {
  const mime = contentType.toLowerCase();
  if (!text.trim()) {
    throw new Error("Export response was empty or invalid.");
  }
  if (format === "json") {
    if (!mime.includes("application/json")) {
      throw new Error("Export response format did not match JSON.");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Export response was not valid JSON.");
    }
    if (
      !isPlainRecord(parsed) ||
      parsed.reportVersion !== 1 ||
      parsed.readOnly !== true ||
      !Array.isArray(parsed.records) ||
      !isPlainRecord(parsed.executiveSummary) ||
      !isPlainRecord(parsed.coverage) ||
      hasForbiddenExportKeys(parsed)
    ) {
      throw new Error("Export response was invalid or unsafe.");
    }
    return parsed.records.length;
  }
  if (format === "csv") {
    if (!mime.includes("text/csv")) {
      throw new Error("Export response format did not match CSV.");
    }
    const normalized = text.replace(/^\uFEFF/, "");
    if (!normalized.startsWith(EXPECTED_CSV_HEADER)) {
      throw new Error("Export response was not a valid research CSV report.");
    }
    const lines = normalized.split(/\r\n|\r|\n/).filter(Boolean);
    return Math.max(0, lines.length - 1);
  }
  if (!mime.includes("text/markdown")) {
    throw new Error("Export response format did not match Markdown.");
  }
  if (!text.startsWith(EXPECTED_MD_HEADER)) {
    throw new Error(
      "Export response was not a valid research Markdown report.",
    );
  }
  return text.split(/\r?\n/).filter((line) => line.startsWith("### ")).length;
}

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
  const [exportDeniedStatus, setExportDeniedStatus] = useState<number | null>(
    null,
  );
  const [exportingFormat, setExportingFormat] =
    useState<ResearchExportFormat | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const exportControllerRef = useRef<AbortController | null>(null);
  const exportLockRef = useRef(false);
  const exportGenRef = useRef(0);
  const isMountedRef = useRef(true);
  const activeBaseRef = useRef(base);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const hadDenialFocusRef = useRef(false);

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
  const activeRequestUrlRef = useRef(requestUrl);
  activeBaseRef.current = base;
  activeRequestUrlRef.current = requestUrl;

  const {
    data: report,
    loading,
    error,
    errorStatus,
    refresh: refreshReport,
  } = useWorkspaceReport<PrivacySafeResearchReportResponse>(requestUrl);

  const reportDenied = isResearchAccessDenial(errorStatus, error);
  const denied = exportDeniedStatus !== null || reportDenied;
  const deniedStatus =
    exportDeniedStatus ?? (reportDenied ? errorStatus : null);

  const abortActiveExport = () => {
    exportGenRef.current += 1;
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    exportLockRef.current = false;
  };

  useEffect(() => {
    isMountedRef.current = true;
    abortActiveExport();
    setExportDeniedStatus(null);
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
    hadDenialFocusRef.current = false;
    return () => {
      isMountedRef.current = false;
      abortActiveExport();
    };
  }, [base]);

  useEffect(() => {
    abortActiveExport();
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
  }, [requestUrl]);

  useEffect(() => {
    if (denied) {
      abortActiveExport();
      setExportingFormat(null);
      setExportNotice("");
      if (!hadDenialFocusRef.current) {
        hadDenialFocusRef.current = true;
        headingRef.current?.focus();
      }
    }
  }, [denied]);

  function refresh() {
    if (denied) return;
    abortActiveExport();
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
    refreshReport();
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    if (denied) return;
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
    abortActiveExport();
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
    setAppliedFilters(normalized);
  }

  function resetFilters() {
    if (denied) return;
    setDateError("");
    setDraftFilters(EMPTY_RESEARCH_REPORT_FILTERS);
    const resetUrl = `${base}/research/report`;
    if (resetUrl === requestUrl) {
      refresh();
      return;
    }
    abortActiveExport();
    setExportingFormat(null);
    setExportError("");
    setExportNotice("");
    setAppliedFilters(EMPTY_RESEARCH_REPORT_FILTERS);
  }

  async function downloadExport(format: ResearchExportFormat) {
    if (
      denied ||
      loading ||
      exportLockRef.current ||
      exportingFormat !== null
    ) {
      return;
    }
    exportLockRef.current = true;
    const exportGen = ++exportGenRef.current;
    const reqBase = base;
    const reqUrl = requestUrl;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    setExportingFormat(format);
    setExportError("");
    setExportNotice("");

    const isCurrent = () =>
      isMountedRef.current &&
      !controller.signal.aborted &&
      exportGen === exportGenRef.current &&
      reqBase === activeBaseRef.current &&
      reqUrl === activeRequestUrlRef.current;

    try {
      const qs = buildResearchReportQueryString(appliedFilters, format);
      const res = await fetch(`/api${reqBase}/research/report/export${qs}`, {
        method: "GET",
        credentials: "include",
        signal: controller.signal,
        headers: {
          "X-Requested-With": "MarketingOS",
        },
      });
      if (!isCurrent()) return;
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        if (!isCurrent()) return;
        const message =
          typeof body.error?.message === "string" ? body.error.message : "";
        if (isResearchAccessDenial(res.status, message)) {
          setExportDeniedStatus(res.status);
          setExportError("");
          setExportNotice("");
          return;
        }
        throw new Error(
          sanitizeExportError(
            message,
            "Could not export research report. Please try again.",
          ),
        );
      }
      const contentType = res.headers.get("content-type") ?? "";
      const text = await res.text();
      if (!isCurrent()) return;
      const rowCount = validateAndCountExportPayload(format, contentType, text);
      if (!isCurrent()) return;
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
        `Prepared privacy-safe ${format.toUpperCase()} export (${rowCount} rows).`,
      );
    } catch (err) {
      if (isAbortError(err) || !isCurrent()) return;
      setExportError(
        sanitizeExportError(
          err instanceof Error ? err.message : undefined,
          "Could not export research report. Please try again.",
        ),
      );
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        exportLockRef.current = false;
        if (isMountedRef.current) {
          setExportingFormat(null);
        }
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
          <h2 ref={headingRef} tabIndex={-1}>
            Reporting &amp; privacy-safe exports
          </h2>
          <p className={styles.metaText}>
            Review privacy-scrubbed executive summaries and download JSON,
            formula-safe CSV, or cited Markdown reports with actor IDs and
            sensitive URL/contact tokens removed.{" "}
            {dirty
              ? "Opening an underlying record preserves unsaved Explorer edits via read-only preview."
              : "Open any listed record to verify its underlying evidence revision."}
          </p>
        </div>
        {!denied && (
          <button
            type="button"
            className="button"
            disabled={loading || exportingFormat !== null}
            onClick={refresh}
          >
            Refresh report view
          </button>
        )}
      </div>

      {denied ? (
        <div className="alert error" role="alert">
          {researchDenialMessage(deniedStatus)}
        </div>
      ) : (
        <>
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
                    setDraftFilters({
                      ...draftFilters,
                      market: event.target.value,
                    })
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

          {exportNotice && (
            <p className={styles.metaText} role="status">
              {exportNotice}
            </p>
          )}
          {exportError && (
            <div className="alert error" role="alert">
              {exportError}
            </div>
          )}

          {loading && (
            <p role="status">Building privacy-safe research report…</p>
          )}

          {error && (
            <div className={styles.filterActions}>
              <div className="alert error" role="alert">
                {sanitizeExportError(
                  error,
                  "Could not load research report. Please try again.",
                )}
              </div>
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
                <div
                  className={styles.badgeRow}
                  style={{ marginTop: "0.55rem" }}
                >
                  {report.executiveSummary.redactedPersonalTokensTotal > 0 && (
                    <span className={styles.warningBadge}>
                      Scrubbed{" "}
                      {report.executiveSummary.redactedPersonalTokensTotal}{" "}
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
                    {report.executiveSummary.distinctManualSources} distinct
                    sources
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
        </>
      )}
    </section>
  );
}
