"use client";

import { FormEvent, useId, useRef, useState } from "react";
import {
  TREND_CATEGORIES,
  buildTrendReviewQueryString,
  createDefaultResearchTrendFilters,
  validateTrendFilters,
  type ResearchTrendFilters,
  type ResearchTrendReviewResponse,
  type TrendCategory,
  type TrendComparisonState,
  type TrendRecordItem,
} from "../../../packages/core/research-trends";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import { extractWorkspaceIdFromBase } from "./research-intelligence-safety-helpers";
import { useValidatedResearchIntelligenceReport } from "./use-research-intelligence-safety";
import styles from "./research-intelligence.module.css";

function comparisonBadgeLabel(state: TrendComparisonState): string {
  switch (state) {
    case "COMPARABLE":
      return "Comparable";
    case "MISSING_BASELINE":
      return "Missing baseline";
    case "MISSING_CURRENT":
      return "Missing current";
    case "BOTH_MISSING":
      return "No comparable evidence";
  }
}

function formatComparisonDelta(
  state: TrendComparisonState,
  delta: number | null,
  noun: string,
): string {
  if (state !== "COMPARABLE" || delta === null) {
    return comparisonBadgeLabel(state);
  }
  if (delta === 0) {
    return `0 ${noun} delta (unchanged)`;
  }
  return `${delta > 0 ? "+" : ""}${delta} ${noun}`;
}

function uniqueRecordsById(
  first: TrendRecordItem[],
  second: TrendRecordItem[],
): TrendRecordItem[] {
  const seen = new Set<string>();
  const combined: TrendRecordItem[] = [];
  for (const item of [...first, ...second]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    combined.push(item);
  }
  return combined;
}

function TrendRecordDrilldownList({
  items,
  emptyMessage,
  onOpenRecord,
}: {
  items: TrendRecordItem[];
  emptyMessage: string;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  if (!items.length) {
    return <p className={styles.metaText}>{emptyMessage}</p>;
  }
  return (
    <ul className={styles.recordList}>
      {items.map((item) => (
        <li key={item.id} className={styles.recordCard}>
          <div className={styles.badgeRow}>
            <span className="pill">{formatEnumLabel(item.category)}</span>
            <span className="pill">{formatEnumLabel(item.reviewStatus)}</span>
            <span className="pill">{formatEnumLabel(item.temporalScope)}</span>
            <span className="pill">r{item.revision}</span>
            {item.analystDeclaredEmerging && (
              <span className={styles.warningBadge}>
                Analyst-entered EMERGING scope (unmeasured)
              </span>
            )}
          </div>
          <strong>{item.title}</strong>
          <p className={styles.metaText}>
            Observed: {item.observedDate ?? "Missing observedAt"} · Theme:{" "}
            {item.themeLabel}
            {item.market ? ` · Market: ${item.market}` : ""}
            {item.language ? ` · Language: ${item.language}` : ""}
          </p>
          <p className={styles.metaText}>
            Source:{" "}
            <ResearchSourceReference
              sourceUrl={item.sourceUrl}
              sourceLabel={item.sourceLabel}
              fallback="Source missing"
            />
          </p>
          {item.exclusionReasons.length > 0 && (
            <p className={styles.metaText}>
              Isolated: {item.exclusionReasons.join(" ")}
            </p>
          )}
          <div className={styles.filterActions}>
            <button
              type="button"
              className="button"
              onClick={() => onOpenRecord(item.id, item.revision)}
            >
              Open source &amp; revision
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ResearchTrendReview({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const [draftFilters, setDraftFilters] = useState<ResearchTrendFilters>(() =>
    createDefaultResearchTrendFilters(),
  );
  const [appliedFilters, setAppliedFilters] = useState<ResearchTrendFilters>(
    () => createDefaultResearchTrendFilters(),
  );
  const [dateError, setDateError] = useState("");

  const baselineFromId = useId();
  const baselineToId = useId();
  const currentFromId = useId();
  const currentToId = useId();
  const categoryId = useId();
  const marketId = useId();
  const languageId = useId();
  const validationId = useId();
  const refreshButton = useRef<HTMLButtonElement>(null);

  const requestUrl = `${base}/research/trend-review${buildTrendReviewQueryString(
    appliedFilters,
  )}`;
  const {
    data: report,
    loading,
    error,
    refresh,
    accessLossStatus,
  } = useValidatedResearchIntelligenceReport<ResearchTrendReviewResponse>({
    url: requestUrl,
    kind: "trends",
    parse(raw) {
      const org = extractWorkspaceIdFromBase(base);
      const report = raw as ResearchTrendReviewResponse & {
        organizationId: string;
      };
      const {
        baselineFrom,
        baselineTo,
        currentFrom,
        currentTo,
        market,
        language,
        category,
      } = appliedFilters;
      if (
        !org ||
        report?.organizationId !== org ||
        report.readOnly !== true ||
        report.windows.baselineFrom !== baselineFrom ||
        report.windows.baselineTo !== baselineTo ||
        report.windows.currentFrom !== currentFrom ||
        report.windows.currentTo !== currentTo ||
        report.filters.market !== (market || null) ||
        report.filters.language !== (language || null) ||
        report.filters.category !== (category || null) ||
        !report.coverage ||
        !Array.isArray(report.comparison.byCategory) ||
        !Array.isArray(report.comparison.themes) ||
        !Array.isArray(report.missingObservedAtItems)
      )
        throw new Error("Invalid trend scope");
      for (const window of [report.baseline, report.current]) {
        const items = window.isolatedItems;
        if (
          !window.isolatedCounts ||
          !window.comparableByCategory ||
          ![
            window.comparableItems,
            items.unreviewedOrRejected,
            items.historical,
            items.expired,
            items.stale,
          ].every(Array.isArray)
        )
          throw new Error("Invalid trend window");
      }
      return report;
    },
  });
  if (accessLossStatus)
    return (
      <section className="panel" aria-label="Trend review">
        <p role="alert">{error}</p>
      </section>
    );

  function applyWindows(event: FormEvent) {
    event.preventDefault();
    const issue = validateTrendFilters(draftFilters);
    if (issue) {
      setDateError(issue);
      return;
    }
    setDateError("");
    const normalized: ResearchTrendFilters = {
      baselineFrom: draftFilters.baselineFrom.trim(),
      baselineTo: draftFilters.baselineTo.trim(),
      currentFrom: draftFilters.currentFrom.trim(),
      currentTo: draftFilters.currentTo.trim(),
      category: draftFilters.category,
      market: draftFilters.market.trim(),
      language: draftFilters.language.trim(),
    };
    const nextUrl = `${base}/research/trend-review${buildTrendReviewQueryString(
      normalized,
    )}`;
    if (nextUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(normalized);
  }

  function resetWindows() {
    setDateError("");
    const defaults = createDefaultResearchTrendFilters();
    setDraftFilters(defaults);
    const defaultUrl = `${base}/research/trend-review${buildTrendReviewQueryString(
      defaults,
    )}`;
    if (defaultUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(defaults);
  }

  return (
    <section
      className={`panel ${styles.panelStack}`}
      aria-label="Trend review"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2>Trend review</h2>
          <p className={styles.metaText}>
            Compare accepted, reuse-eligible Industry and Seasonal observations
            across two explicit calendar windows.{" "}
            {dirty
              ? "Opening a record while editing keeps your draft intact via read-only preview."
              : "Open any underlying record to inspect its exact source and live revision."}
          </p>
        </div>
        <button
          ref={refreshButton}
          type="button"
          className="button"
          onClick={() => refresh()}
        >
          Refresh trend review
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyWindows} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={baselineFromId}>
            Baseline from
            <input
              id={baselineFromId}
              type="date"
              value={draftFilters.baselineFrom}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? validationId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  baselineFrom: event.target.value,
                });
              }}
            />
          </label>
          <label htmlFor={baselineToId}>
            Baseline to
            <input
              id={baselineToId}
              type="date"
              value={draftFilters.baselineTo}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? validationId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  baselineTo: event.target.value,
                });
              }}
            />
          </label>
          <label htmlFor={currentFromId}>
            Current from
            <input
              id={currentFromId}
              type="date"
              value={draftFilters.currentFrom}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? validationId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  currentFrom: event.target.value,
                });
              }}
            />
          </label>
          <label htmlFor={currentToId}>
            Current to
            <input
              id={currentToId}
              type="date"
              value={draftFilters.currentTo}
              aria-invalid={Boolean(dateError)}
              aria-describedby={dateError ? validationId : undefined}
              onChange={(event) => {
                setDateError("");
                setDraftFilters({
                  ...draftFilters,
                  currentTo: event.target.value,
                });
              }}
            />
          </label>
          <label htmlFor={categoryId}>
            Trend category
            <select
              id={categoryId}
              value={draftFilters.category}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  category: event.target.value as TrendCategory | "",
                })
              }
            >
              <option value="">Industry &amp; Seasonal</option>
              {TREND_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {formatEnumLabel(category)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={marketId}>
            Trend market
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
            Trend language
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
        </div>

        {dateError && (
          <div id={validationId} className="alert error" role="alert">
            {dateError}
          </div>
        )}

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply trend windows
          </button>
          <button type="button" className="button" onClick={resetWindows}>
            Reset windows
          </button>
        </div>
      </form>

      {loading && <p role="status">Loading trend comparison…</p>}

      {error && (
        <div className="alert error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              refreshButton.current?.focus();
              refresh();
            }}
          >
            Retry trend review
          </button>
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Evidence boundary:</strong>{" "}
              {report.interpretationBoundary}
            </p>
            <p className={styles.metaText}>{report.coverage.scopeLabel}</p>
            <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
              {report.coverage.scanWindowTruncated && (
                <span className={styles.warningBadge}>
                  Sample limit reached ({report.coverage.scannedCount} of{" "}
                  {report.coverage.totalInWindowsCount})
                </span>
              )}
              {!report.windows.durationComparable && (
                <span className={styles.warningBadge}>
                  Unequal window lengths ({report.windows.baselineDays}d vs{" "}
                  {report.windows.currentDays}d)
                </span>
              )}
              {report.windows.overlapDays > 0 && (
                <span className={styles.warningBadge}>
                  Windows overlap by {report.windows.overlapDays} days
                </span>
              )}
              {report.coverage.outsideWindowsCount > 0 && (
                <span className="pill">
                  {report.coverage.outsideWindowsCount} outside windows
                </span>
              )}
              {report.coverage.missingObservedAtCount > 0 && (
                <span className="pill">
                  {report.coverage.missingObservedAtCount} missing observedAt
                </span>
              )}
            </div>
          </div>

          <div className={styles.comparisonGrid}>
            <div className={styles.metricCard}>
              <h3>Baseline comparable</h3>
              <p className={styles.metricValue}>
                {report.baseline.comparableCount}
              </p>
              <p className={styles.metaText}>
                {report.baseline.from} to {report.baseline.to} (
                {report.baseline.windowDays} days)
              </p>
              <p className={styles.metaText}>
                Distinct sources: {report.baseline.distinctSourceCount} ·
                Isolated non-comparable:{" "}
                {report.baseline.isolatedCounts.totalIsolated}
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Current comparable</h3>
              <p className={styles.metricValue}>
                {report.current.comparableCount}
              </p>
              <p className={styles.metaText}>
                {report.current.from} to {report.current.to} (
                {report.current.windowDays} days)
              </p>
              <p className={styles.metaText}>
                Distinct sources: {report.current.distinctSourceCount} ·
                Isolated non-comparable:{" "}
                {report.current.isolatedCounts.totalIsolated}
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Window comparison</h3>
              <div className={styles.badgeRow}>
                <span className={styles.warningBadge}>
                  {comparisonBadgeLabel(report.comparison.comparisonState)}
                </span>
              </div>
              <p className={styles.metaText}>
                Observations:{" "}
                <strong>
                  {formatComparisonDelta(
                    report.comparison.comparisonState,
                    report.comparison.observationDelta,
                    "observations",
                  )}
                </strong>
              </p>
              <p className={styles.metaText}>
                Distinct sources:{" "}
                <strong>
                  {formatComparisonDelta(
                    report.comparison.comparisonState,
                    report.comparison.distinctSourceDelta,
                    "distinct sources",
                  )}
                </strong>
              </p>
              <p className={styles.metaText}>{report.comparison.explanation}</p>
            </div>
          </div>

          <section aria-label="Category comparison">
            <div className={styles.sectionHeading}>
              <h3>Category breakdown (comparable observations)</h3>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Baseline</th>
                    <th scope="col">Current</th>
                    <th scope="col">Comparison</th>
                  </tr>
                </thead>
                <tbody>
                  {report.comparison.byCategory.map((row) => (
                    <tr key={row.category}>
                      <td>{formatEnumLabel(row.category)}</td>
                      <td>
                        {row.baselineComparableCount} obs ·{" "}
                        {row.baselineDistinctSources} sources
                      </td>
                      <td>
                        {row.currentComparableCount} obs ·{" "}
                        {row.currentDistinctSources} sources
                      </td>
                      <td>
                        {formatComparisonDelta(
                          row.comparisonState,
                          row.observationDelta,
                          "obs",
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Theme and event comparison">
            <div className={styles.sectionHeading}>
              <h3>Themes &amp; seasonal events</h3>
            </div>
            {report.comparison.themes.length === 0 ? (
              <p className={styles.metaText}>
                No accepted, reuse-eligible Industry topics or Seasonal events
                matched either selected window.
              </p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th scope="col">Theme / event</th>
                      <th scope="col">Baseline</th>
                      <th scope="col">Current</th>
                      <th scope="col">Comparison</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.comparison.themes.map((row) => (
                      <tr key={`${row.category}:${row.themeLabel}`}>
                        <td>
                          <strong>{row.themeLabel}</strong>
                          <div className={styles.metaText}>
                            {formatEnumLabel(row.category)}
                            {row.analystEmergingTaggedCount > 0 &&
                              ` · ${row.analystEmergingTaggedCount} analyst-declared EMERGING note (not measured growth)`}
                          </div>
                        </td>
                        <td>
                          {row.baselineComparableCount} obs ·{" "}
                          {row.baselineDistinctSources} sources
                        </td>
                        <td>
                          {row.currentComparableCount} obs ·{" "}
                          {row.currentDistinctSources} sources
                        </td>
                        <td>
                          {formatComparisonDelta(
                            row.comparisonState,
                            row.observationDelta,
                            "obs",
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Comparable trend evidence drill-down">
            <div className={styles.sectionHeading}>
              <h3>Comparable evidence in selected windows</h3>
            </div>
            <div className={styles.splitColumns}>
              <div className={styles.bucketBox}>
                <h4>Baseline comparable ({report.baseline.comparableCount})</h4>
                <TrendRecordDrilldownList
                  items={report.baseline.comparableItems}
                  emptyMessage="No accepted, reuse-eligible observations fell in the baseline window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>Current comparable ({report.current.comparableCount})</h4>
                <TrendRecordDrilldownList
                  items={report.current.comparableItems}
                  emptyMessage="No accepted, reuse-eligible observations fell in the current window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
            </div>
          </section>

          <section aria-label="Isolated non-comparable evidence">
            <div className={styles.sectionHeading}>
              <h3>Isolated non-comparable evidence</h3>
              <span className={styles.metaText}>
                Excluded from comparable trend counts until reviewed, current,
                and within valid seasonal bounds.
              </span>
            </div>
            <div className={styles.splitColumns}>
              <div className={styles.bucketBox}>
                <h4>
                  Unreviewed or rejected (
                  {report.baseline.isolatedCounts.unreviewedOrRejected +
                    report.current.isolatedCounts.unreviewedOrRejected}
                  )
                </h4>
                <TrendRecordDrilldownList
                  items={uniqueRecordsById(
                    report.baseline.isolatedItems.unreviewedOrRejected,
                    report.current.isolatedItems.unreviewedOrRejected,
                  )}
                  emptyMessage="No unreviewed or rejected records in either window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Historical context only (
                  {report.baseline.isolatedCounts.historical +
                    report.current.isolatedCounts.historical}
                  )
                </h4>
                <TrendRecordDrilldownList
                  items={uniqueRecordsById(
                    report.baseline.isolatedItems.historical,
                    report.current.isolatedItems.historical,
                  )}
                  emptyMessage="No historical context records in either window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Expired or seasonal elapsed (
                  {report.baseline.isolatedCounts.expired +
                    report.current.isolatedCounts.expired}
                  )
                </h4>
                <TrendRecordDrilldownList
                  items={uniqueRecordsById(
                    report.baseline.isolatedItems.expired,
                    report.current.isolatedItems.expired,
                  )}
                  emptyMessage="No expired or seasonal-elapsed records in either window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Stale or incomplete freshness (
                  {report.baseline.isolatedCounts.stale +
                    report.current.isolatedCounts.stale}
                  )
                </h4>
                <TrendRecordDrilldownList
                  items={uniqueRecordsById(
                    report.baseline.isolatedItems.stale,
                    report.current.isolatedItems.stale,
                  )}
                  emptyMessage="No stale or incomplete freshness records in either window."
                  onOpenRecord={onOpenRecord}
                />
              </div>
            </div>
            {report.missingObservedAtItems.length > 0 && (
              <div
                className={styles.bucketBox}
                style={{ marginTop: "0.85rem" }}
              >
                <h4>
                  Missing observation date (
                  {report.coverage.missingObservedAtCount})
                </h4>
                <TrendRecordDrilldownList
                  items={report.missingObservedAtItems}
                  emptyMessage="No undated records."
                  onOpenRecord={onOpenRecord}
                />
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
