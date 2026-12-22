"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Clock3, Download, RefreshCw } from "lucide-react";
import {
  validateTimeSavedCsv,
  validateTimeSavedJson,
} from "./time-saved-export";
import { api, download } from "./api-client";
import { accessDenied } from "./protected-snapshot";
import styles from "./value-workspace.module.css";
import {
  TIME_SAVED_BENCHMARK_VERSION,
  TIME_SAVED_METHODOLOGY_NOTICE,
  buildTimeSavedQueryParams,
  buildTimeSavedScopeKey,
  canReadTimeSaved,
  formatMinutesHuman,
  formatTimeSavedDelta,
  isReportFreshForScope,
  type TimeSavedExportQuery,
  type TimeSavedRangePreset,
  type TimeSavedReport,
  type TimeSavedTab,
} from "./value-helpers";

const PAGE_TAKE = 10;

export default function TimeSavedWorkspace({
  base,
  role,
  onOpenContent,
}: {
  base: string;
  role: string;
  onOpenContent: (contentId: string) => void;
}) {
  const headingId = useId();
  const rangeSelectId = useId();
  const startInputId = useId();
  const endInputId = useId();
  const filterInputId = useId();
  const exportScopeId = useId();

  const allowed = canReadTimeSaved(role);

  const [preset, setPreset] = useState<TimeSavedRangePreset>("30");
  const [customStartDay, setCustomStartDay] = useState("");
  const [customEndDay, setCustomEndDay] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [activeTab, setActiveTab] = useState<TimeSavedTab>("automation");
  const [exportScope, setExportScope] =
    useState<TimeSavedExportQuery["scope"]>("all");
  const [contentSkip, setContentSkip] = useState(0);
  const [campaignSkip, setCampaignSkip] = useState(0);

  const [report, setReport] = useState<TimeSavedReport | null>(null);
  const [reportScopeKey, setReportScopeKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [denied, setDenied] = useState(false);
  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const clearDeniedReport = useCallback(() => {
    requestSeq.current++;
    abortRef.current?.abort();
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    setDenied(true);
    setReport(null);
    setReportScopeKey(null);
    setSearchInput("");
    setAppliedQuery("");
    setCustomStartDay("");
    setCustomEndDay("");
    setPreset("30");
    setContentSkip(0);
    setCampaignSkip(0);
    setExportScope("all");
    setActiveTab("automation");
    setLoading(false);
    setExporting(false);
    setError("");
    setExportError("");
    setExportNotice("");
  }, []);

  const queryBuild = useMemo(
    () =>
      buildTimeSavedQueryParams({
        preset,
        customStartDay,
        customEndDay,
        q: appliedQuery,
        contentSkip,
        contentTake: PAGE_TAKE,
        campaignSkip,
        campaignTake: PAGE_TAKE,
      }),
    [
      preset,
      customStartDay,
      customEndDay,
      appliedQuery,
      contentSkip,
      campaignSkip,
    ],
  );

  const activeScopeKey = useMemo(
    () =>
      queryBuild.ok
        ? buildTimeSavedScopeKey({
            base,
            role,
            queryString: queryBuild.query,
          })
        : null,
    [base, role, queryBuild],
  );
  const latestScopeKeyRef = useRef<string | null>(activeScopeKey);
  latestScopeKeyRef.current = activeScopeKey;

  // A download belongs to one report, export scope and refresh attempt.
  useLayoutEffect(() => {
    setExporting(false);
    setExportNotice("");
    setExportError("");
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, [activeScopeKey, exportScope, reloadNonce]);

  // Clear stale report immediately on workspace, role, or query change.
  useEffect(() => {
    setReport(null);
    setReportScopeKey(null);
  }, [base, role, activeScopeKey]);

  useEffect(() => {
    if (!allowed || denied) {
      abortRef.current?.abort();
      setReport(null);
      setReportScopeKey(null);
      setLoading(false);
      setError("");
      return;
    }

    if (!queryBuild.ok || !activeScopeKey) {
      abortRef.current?.abort();
      setReport(null);
      setReportScopeKey(null);
      setLoading(false);
      setError(queryBuild.ok ? "" : queryBuild.error);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeq.current;
    const scopeKeyAtStart = activeScopeKey;

    setLoading(true);
    setError("");
    setExportError("");

    api(
      `${base}/time-saved?${queryBuild.query}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data: TimeSavedReport) => {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        if (
          !data?.organizationId ||
          base !== "/workspaces/" + data.organizationId
        )
          throw new Error("Unexpected report workspace.");
        setReport(data);
        setReportScopeKey(scopeKeyAtStart);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (accessDenied(err)) return clearDeniedReport();
        setReport(null);
        setReportScopeKey(null);
        setError("Could not load time saved metrics. Please retry.");
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    allowed,
    denied,
    clearDeniedReport,
    base,
    activeScopeKey,
    queryBuild,
    reloadNonce,
  ]);

  const canExport =
    !exporting &&
    isReportFreshForScope({
      report,
      reportScopeKey,
      activeScopeKey,
      loading,
      error,
      role,
    });

  const handleExport = useCallback(
    async (format: "csv" | "json") => {
      if (
        exportAbortRef.current ||
        !canExport ||
        !report ||
        !queryBuild.ok ||
        !activeScopeKey
      )
        return;
      const scopeSnapshot = activeScopeKey;
      const controller = new AbortController();
      exportAbortRef.current = controller;
      setExporting(true);
      setExportError("");
      setExportNotice("");
      try {
        const exportParams = new URLSearchParams(queryBuild.query);
        exportParams.set("format", format);
        exportParams.set("scope", exportScope);
        exportParams.set("contentTake", "50");
        exportParams.set("campaignTake", "50");

        const res = await fetch(
          `/api${base}/time-saved/export?${exportParams.toString()}`,
          {
            method: "GET",
            credentials: "include",
            signal: controller.signal,
            headers: { "X-Requested-With": "MarketingOS" },
          },
        );
        if (!res.ok) {
          throw Object.assign(new Error("Time saved export failed."), {
            status: res.status,
          });
        }
        const mime = res.headers
          .get("content-type")
          ?.split(";", 1)[0]
          .trim()
          .toLowerCase();
        if (mime !== (format === "csv" ? "text/csv" : "application/json"))
          throw new Error("Unexpected export type.");
        const rawBytes = await res.arrayBuffer();
        if (
          controller.signal.aborted ||
          scopeSnapshot !== latestScopeKeyRef.current
        ) {
          return;
        }
        const text = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
        if (format === "csv") {
          validateTimeSavedCsv(text, report, exportScope);
          const blob = new Blob([rawBytes], {
            type: "text/csv;charset=utf-8;",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `time-saved-${report?.window.startDay ?? "report"}-to-${report?.window.endDay ?? "now"}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          const payload: unknown = JSON.parse(text);
          validateTimeSavedJson(payload, report);
          download(
            `time-saved-${report?.window.startDay ?? "report"}-to-${report?.window.endDay ?? "now"}.json`,
            payload,
          );
        }
        setExportNotice(
          `Downloaded ${format.toUpperCase()} time saved report.`,
        );
      } catch (err: unknown) {
        if (controller.signal.aborted || exportAbortRef.current !== controller)
          return;
        if (accessDenied(err)) return clearDeniedReport();
        setExportError("Could not export time saved report. Please retry.");
      } finally {
        if (exportAbortRef.current === controller) {
          exportAbortRef.current = null;
          setExporting(false);
        }
      }
    },
    [
      canExport,
      clearDeniedReport,
      queryBuild,
      activeScopeKey,
      exportScope,
      base,
      report,
    ],
  );

  function handleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    const order: TimeSavedTab[] = [
      "automation",
      "content",
      "campaign",
      "benchmarks",
    ];
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight")
      nextIndex = (currentIndex + 1) % order.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (currentIndex - 1 + order.length) % order.length;
    else return;
    event.preventDefault();
    const nextTab = order[nextIndex];
    setActiveTab(nextTab);
    const btn = document.getElementById(`time-saved-tab-${nextTab}`);
    btn?.focus();
  }

  if (!allowed) {
    return (
      <section className={styles.valueSection} aria-labelledby={headingId}>
        <div className="page-heading">
          <div>
            <span className="eyebrow muted">TIME SAVED ENGINE</span>
            <h1 id={headingId}>Time saved</h1>
          </div>
        </div>
        <div className="alert" role="status">
          Time saved analytics and operational effort estimates are restricted
          to workspace staff roles (Owner, Admin, Editor, Creator, Analyst).
        </div>
      </section>
    );
  }

  if (denied)
    return (
      <section className={styles.valueSection}>
        <h1>Time saved</h1>
        <p role="alert">
          Time saved data is unavailable. Check your workspace access.
        </p>
        <button
          className="button"
          type="button"
          onClick={() => setDenied(false)}
        >
          Retry report
        </button>
      </section>
    );

  const maxAutoManual = Math.max(
    1,
    ...(report?.byAutomation.map((r) => r.estimatedManualMinutes) ?? [1]),
  );

  return (
    <section className={styles.valueSection} aria-labelledby={headingId}>
      <div className="page-heading">
        <div>
          <span className="eyebrow muted">
            TIME SAVED ENGINE · {TIME_SAVED_BENCHMARK_VERSION}
          </span>
          <h1 id={headingId}>Time saved</h1>
          <p>
            Track estimated manual workflow effort versus measured AI Marketing
            OS execution time across content, campaigns, and automations.
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => setReloadNonce((n) => n + 1)}
          disabled={loading}
        >
          <RefreshCw size={16} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className={styles.toolbar}>
        <div className={styles.controlGroup}>
          <label className={styles.compactField} htmlFor={rangeSelectId}>
            Date range
            <select
              id={rangeSelectId}
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value as TimeSavedRangePreset);
                setContentSkip(0);
                setCampaignSkip(0);
              }}
            >
              <option value="7">Last 7 days (UTC)</option>
              <option value="30">Last 30 days (UTC)</option>
              <option value="90">Last 90 days (UTC)</option>
              <option value="custom">Custom UTC dates</option>
            </select>
          </label>

          {preset === "custom" && (
            <>
              <label className={styles.compactField} htmlFor={startInputId}>
                Start UTC date
                <input
                  id={startInputId}
                  type="date"
                  value={customStartDay}
                  onChange={(e) => {
                    setCustomStartDay(e.target.value);
                    setContentSkip(0);
                    setCampaignSkip(0);
                  }}
                />
              </label>
              <label className={styles.compactField} htmlFor={endInputId}>
                End UTC date
                <input
                  id={endInputId}
                  type="date"
                  value={customEndDay}
                  onChange={(e) => {
                    setCustomEndDay(e.target.value);
                    setContentSkip(0);
                    setCampaignSkip(0);
                  }}
                />
              </label>
            </>
          )}

          <form
            className={styles.controlGroup}
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(searchInput.trim());
              setContentSkip(0);
              setCampaignSkip(0);
            }}
          >
            <label className={styles.compactField} htmlFor={filterInputId}>
              Filter content or campaign
              <input
                id={filterInputId}
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Title or campaign..."
                maxLength={100}
              />
            </label>
            <button type="submit" className="button">
              Apply filter
            </button>
          </form>
        </div>

        <div className={styles.controlGroup}>
          <label className={styles.compactField} htmlFor={exportScopeId}>
            Export scope
            <select
              id={exportScopeId}
              value={exportScope}
              onChange={(e) =>
                setExportScope(e.target.value as TimeSavedExportQuery["scope"])
              }
            >
              <option value="all">Full report</option>
              <option value="automation">By automation</option>
              <option value="content">By content</option>
              <option value="campaign">By campaign</option>
            </select>
          </label>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("csv")}
          >
            <Download size={16} aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("json")}
          >
            <Download size={16} aria-hidden="true" />
            Export JSON
          </button>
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
      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {loading && (
        <div className="panel" role="status">
          Loading time saved calculations…
        </div>
      )}

      {!loading && !error && report && (
        <>
          {!report.coverage.complete && report.coverage.disclosure && (
            <div className="alert error" role="alert">
              {report.coverage.disclosure}
            </div>
          )}

          <div className={styles.summaryGrid}>
            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>
                Current window saved ({report.window.startDay} to{" "}
                {report.window.endDay})
              </span>
              <strong className={styles.kpiValue}>
                {formatMinutesHuman(report.summary.current.netTimeSavedMinutes)}
              </strong>
              <span className={styles.kpiMeta}>
                Measured benchmark:{" "}
                {formatMinutesHuman(
                  report.summary.current.measuredEstimatedManualMinutes,
                )}{" "}
                · OS time:{" "}
                {formatMinutesHuman(report.summary.current.measuredOsMinutes)}
                {report.summary.current.missingTimingItems > 0
                  ? ` · Excl. ${formatMinutesHuman(report.summary.current.unmeasuredEstimatedManualMinutes)} unmeasured`
                  : ""}
              </span>
              <span className={styles.kpiMeta}>
                {formatTimeSavedDelta(report.summary.comparison)}
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Historical time saved</span>
              <strong className={styles.kpiValue}>
                {formatMinutesHuman(
                  report.summary.historical.netTimeSavedMinutes,
                )}
              </strong>
              <span className={styles.kpiMeta}>
                Measured benchmark:{" "}
                {formatMinutesHuman(
                  report.summary.historical.measuredEstimatedManualMinutes,
                )}{" "}
                · OS time:{" "}
                {formatMinutesHuman(
                  report.summary.historical.measuredOsMinutes,
                )}
                {report.summary.historical.missingTimingItems > 0
                  ? ` · Excl. ${formatMinutesHuman(report.summary.historical.unmeasuredEstimatedManualMinutes)} unmeasured`
                  : ""}
              </span>
              <span className={styles.kpiMeta}>
                {report.summary.historical.itemCount} completed automation{" "}
                {report.summary.historical.itemCount === 1 ? "run" : "runs"}
              </span>
            </article>

            <article className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Timing coverage</span>
              <strong className={styles.kpiValue}>
                {report.summary.current.measuredTimingItems}/
                {report.summary.current.itemCount} (
                {report.summary.current.timingCoveragePercent}%)
              </strong>
              <span className={styles.kpiMeta}>
                {report.summary.current.incompleteTiming
                  ? `${report.summary.current.missingTimingItems} completed item(s) lack server start/completion timestamps (excluded from net saved rather than guessed).`
                  : report.summary.current.itemCount === 0
                    ? "No completed deliverables in this window yet."
                    : "All completed deliverables have measured server durations."}
              </span>
            </article>
          </div>

          <div className={styles.disclosureBox}>
            <strong>Benchmark methodology:</strong>{" "}
            {TIME_SAVED_METHODOLOGY_NOTICE}
          </div>

          <div
            className={styles.tabRow}
            role="tablist"
            aria-label="Time saved breakdown views"
          >
            {(
              [
                { id: "automation", label: "By automation" },
                {
                  id: "content",
                  label: `By content (${report.byContent.totalCount})`,
                },
                {
                  id: "campaign",
                  label: `By campaign (${report.byCampaign.totalCount})`,
                },
                { id: "benchmarks", label: "Benchmarks & assumptions" },
              ] as Array<{ id: TimeSavedTab; label: string }>
            ).map((tab, idx) => (
              <button
                key={tab.id}
                id={`time-saved-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`time-saved-panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                className={`${styles.tabButton} ${activeTab === tab.id ? styles.activeTab : ""}`}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === "automation" && (
            <div
              id="time-saved-panel-automation"
              role="tabpanel"
              aria-labelledby="time-saved-tab-automation"
              className="panel"
            >
              <div className="section-top">
                <h2>Time saved by automation type</h2>
                <span className="pill">
                  <Clock3 size={14} aria-hidden="true" />{" "}
                  {report.window.dayCount}d UTC
                </span>
              </div>
              {report.summary.current.itemCount === 0 &&
              report.summary.historical.itemCount === 0 ? (
                <p className="muted">
                  No completed AI, media generation, video render, or confirmed
                  scheduled publishing activity recorded yet.
                </p>
              ) : (
                <div className={styles.barList}>
                  {report.byAutomation.map((row) => {
                    const widthPct = Math.round(
                      (row.estimatedManualMinutes / maxAutoManual) * 100,
                    );
                    return (
                      <div key={row.kind} className={styles.barRow}>
                        <div className={styles.barHeader}>
                          <strong>{row.label}</strong>
                          <span>
                            Saved {formatMinutesHuman(row.netTimeSavedMinutes)}{" "}
                            ({row.itemCount} current · All-time{" "}
                            {formatMinutesHuman(
                              row.historicalNetTimeSavedMinutes,
                            )}
                            )
                          </span>
                        </div>
                        <div className={styles.barTrack} aria-hidden="true">
                          <div
                            className={styles.barFill}
                            style={{
                              width: `${row.itemCount > 0 ? Math.max(4, widthPct) : 0}%`,
                            }}
                          />
                        </div>
                        <small className="muted">
                          Measured manual est:{" "}
                          {formatMinutesHuman(
                            row.measuredEstimatedManualMinutes,
                          )}{" "}
                          (all {formatMinutesHuman(row.estimatedManualMinutes)})
                          {" · "}Measured OS:{" "}
                          {formatMinutesHuman(row.measuredOsMinutes)} ·
                          Coverage: {row.measuredTimingItems}/{row.itemCount} ·
                          Source: {row.sourceTable}
                        </small>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "content" && (
            <div
              id="time-saved-panel-content"
              role="tabpanel"
              aria-labelledby="time-saved-tab-content"
              className="panel"
            >
              <div className="section-top">
                <h2>Time saved by content item</h2>
                <span className="pill">
                  Showing {report.byContent.items.length} of{" "}
                  {report.byContent.totalCount}
                </span>
              </div>
              {report.byContent.items.length === 0 ? (
                <p className="muted">
                  No content-linked automation savings match this date range or
                  filter.
                </p>
              ) : (
                <div className={styles.tableWrap}>
                  <table>
                    <caption className="sr-only">
                      Estimated manual effort versus OS duration per content
                      item
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Content</th>
                        <th scope="col">Platform</th>
                        <th scope="col">Campaign</th>
                        <th scope="col">Runs</th>
                        <th scope="col">Manual est.</th>
                        <th scope="col">OS time</th>
                        <th scope="col">Net saved</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byContent.items.map((row) => (
                        <tr key={row.contentId}>
                          <td>
                            <strong>{row.title}</strong>{" "}
                            {row.archived && (
                              <span className="pill">Archived</span>
                            )}
                          </td>
                          <td>{row.platform}</td>
                          <td>{row.campaignName || "Unassigned"}</td>
                          <td>{row.itemCount}</td>
                          <td>
                            {formatMinutesHuman(row.estimatedManualMinutes)}
                          </td>
                          <td>{formatMinutesHuman(row.measuredOsMinutes)}</td>
                          <td>
                            <strong>
                              {formatMinutesHuman(row.netTimeSavedMinutes)}
                            </strong>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => onOpenContent(row.contentId)}
                            >
                              Open draft
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {report.byContent.unassignedCurrent.itemCount > 0 && (
                <p className="muted" style={{ marginTop: "0.75rem" }}>
                  Plus{" "}
                  {formatMinutesHuman(
                    report.byContent.unassignedCurrent.netTimeSavedMinutes,
                  )}{" "}
                  saved across {report.byContent.unassignedCurrent.itemCount}{" "}
                  workspace-level deliverables (such as strategy jobs) not
                  linked to a single content item.
                </p>
              )}

              {report.byContent.totalCount > PAGE_TAKE && (
                <div className={styles.paginationRow}>
                  <button
                    type="button"
                    className="button"
                    disabled={contentSkip === 0 || loading}
                    onClick={() =>
                      setContentSkip((s) => Math.max(0, s - PAGE_TAKE))
                    }
                  >
                    Previous content page
                  </button>
                  <span className="muted">
                    Offset {contentSkip + 1}–
                    {contentSkip + report.byContent.items.length} of{" "}
                    {report.byContent.totalCount}
                  </span>
                  <button
                    type="button"
                    className="button"
                    disabled={!report.byContent.hasMore || loading}
                    onClick={() => setContentSkip((s) => s + PAGE_TAKE)}
                  >
                    Next content page
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === "campaign" && (
            <div
              id="time-saved-panel-campaign"
              role="tabpanel"
              aria-labelledby="time-saved-tab-campaign"
              className="panel"
            >
              <div className="section-top">
                <h2>Time saved by campaign</h2>
                <span className="pill">
                  Showing {report.byCampaign.items.length} of{" "}
                  {report.byCampaign.totalCount}
                </span>
              </div>
              {report.byCampaign.items.length === 0 ? (
                <p className="muted">
                  No campaign-linked automation savings match this date range or
                  filter.
                </p>
              ) : (
                <div className={styles.tableWrap}>
                  <table>
                    <caption className="sr-only">
                      Estimated manual effort versus OS duration per campaign
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Campaign</th>
                        <th scope="col">Active content items</th>
                        <th scope="col">Runs</th>
                        <th scope="col">Manual est.</th>
                        <th scope="col">OS time</th>
                        <th scope="col">Net saved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byCampaign.items.map((row) => (
                        <tr key={row.campaignId}>
                          <td>
                            <strong>{row.name}</strong>
                            <div className="muted">{row.goal}</div>
                          </td>
                          <td>{row.contentItemsWithActivity}</td>
                          <td>{row.itemCount}</td>
                          <td>
                            {formatMinutesHuman(row.estimatedManualMinutes)}
                          </td>
                          <td>{formatMinutesHuman(row.measuredOsMinutes)}</td>
                          <td>
                            <strong>
                              {formatMinutesHuman(row.netTimeSavedMinutes)}
                            </strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {report.byCampaign.unassignedCurrent.itemCount > 0 && (
                <p className="muted" style={{ marginTop: "0.75rem" }}>
                  Plus{" "}
                  {formatMinutesHuman(
                    report.byCampaign.unassignedCurrent.netTimeSavedMinutes,
                  )}{" "}
                  saved across {report.byCampaign.unassignedCurrent.itemCount}{" "}
                  deliverables not grouped into a campaign.
                </p>
              )}

              {report.byCampaign.totalCount > PAGE_TAKE && (
                <div className={styles.paginationRow}>
                  <button
                    type="button"
                    className="button"
                    disabled={campaignSkip === 0 || loading}
                    onClick={() =>
                      setCampaignSkip((s) => Math.max(0, s - PAGE_TAKE))
                    }
                  >
                    Previous campaign page
                  </button>
                  <span className="muted">
                    Offset {campaignSkip + 1}–
                    {campaignSkip + report.byCampaign.items.length} of{" "}
                    {report.byCampaign.totalCount}
                  </span>
                  <button
                    type="button"
                    className="button"
                    disabled={!report.byCampaign.hasMore || loading}
                    onClick={() => setCampaignSkip((s) => s + PAGE_TAKE)}
                  >
                    Next campaign page
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === "benchmarks" && (
            <div
              id="time-saved-panel-benchmarks"
              role="tabpanel"
              aria-labelledby="time-saved-tab-benchmarks"
              className="panel"
            >
              <h2>
                Versioned benchmark assumptions ({report.benchmarkVersion})
              </h2>
              <div className={styles.tableWrap}>
                <table>
                  <caption className="sr-only">
                    Reference manual effort assumptions by automation workflow
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Workflow</th>
                      <th scope="col">Source record</th>
                      <th scope="col">Base manual est.</th>
                      <th scope="col">Assumption</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.benchmarks.map((b) => (
                      <tr key={b.kind}>
                        <td>
                          <strong>{b.label}</strong>
                        </td>
                        <td>{b.sourceTable}</td>
                        <td>{formatMinutesHuman(b.baseManualMinutes)}</td>
                        <td>{b.assumption}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
