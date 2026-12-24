"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { validateExplorerDateRange } from "../../../packages/core/research-explorer";
import {
  EMPTY_STRATEGY_INSIGHTS_FILTERS,
  buildStrategyInsightsQueryString,
  type ResearchStrategyInsightsFilters,
} from "../../../packages/core/research-strategy-insights";
import {
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  normalizeStrategyInsightsFilters,
  parseAndValidateStrategyInsights,
} from "./research-briefs-insights-helpers";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import { useValidatedBriefInsightsReport } from "./use-research-briefs-insights";
import styles from "./research-intelligence.module.css";
import biStyles from "./research-briefs-insights.module.css";

export function ResearchStrategyInsights({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const [draftFilters, setDraftFilters] =
    useState<ResearchStrategyInsightsFilters>(EMPTY_STRATEGY_INSIGHTS_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchStrategyInsightsFilters>(EMPTY_STRATEGY_INSIGHTS_FILTERS);
  const [dateError, setDateError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBaseRef = useRef(base);

  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base) {
      lastBaseRef.current = base;
      setDateError("");
      setDraftFilters(EMPTY_STRATEGY_INSIGHTS_FILTERS);
      setAppliedFilters(EMPTY_STRATEGY_INSIGHTS_FILTERS);
    }
  }, [base]);

  const requestUrl = `${base}/research/strategy-insights${buildStrategyInsightsQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateStrategyInsights(raw, expectedOrgId, appliedFilters),
    [appliedFilters, expectedOrgId],
  );

  const handleRetrySettled = useCallback(
    (outcome: "success" | "transient_error") => {
      requestAnimationFrame(() => {
        if (outcome === "success") {
          headingRef.current?.focus();
        } else {
          retryBtnRef.current?.focus();
        }
      });
    },
    [],
  );

  const {
    data: report,
    loading,
    error,
    accessLossStatus,
    refresh,
  } = useValidatedBriefInsightsReport({
    url: requestUrl,
    kind: "strategy_insights",
    parse: parseReport,
    onManualRetrySettled: handleRetrySettled,
  });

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
    const normalized = normalizeStrategyInsightsFilters(draftFilters);
    const nextUrl = `${base}/research/strategy-insights${buildStrategyInsightsQueryString(
      normalized,
    )}`;
    if (nextUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(normalized);
  }

  function resetFilters() {
    setDateError("");
    setDraftFilters(EMPTY_STRATEGY_INSIGHTS_FILTERS);
    const resetUrl = `${base}/research/strategy-insights`;
    if (resetUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(EMPTY_STRATEGY_INSIGHTS_FILTERS);
  }

  const appliedSummary = formatAppliedFiltersSummary(appliedFilters);
  const canRetry = Boolean(error) && accessLossStatus === null;

  return (
    <section
      className={`panel ${styles.panelStack} ${biStyles.wrapSafe}`}
      aria-label="Research comparison and actionable strategy insights"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2 ref={headingRef} tabIndex={-1} className={biStyles.focusHeading}>
            Comparison &amp; actionable strategy insights
          </h2>
          <p className={styles.metaText}>
            Compare active research coverage across categories and markets,
            prioritize corroborated strategy directions, and keep
            counter-signals and coverage gaps visible.{" "}
            {dirty
              ? "Opening any source preserves unsaved Explorer edits via read-only preview."
              : "Open any supporting record to verify exact source text and revision."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh insights view
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={marketId}>
            Insights market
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
            Insights language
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

        {dateError && (
          <div id={errorId} className="alert error" role="alert">
            {dateError}
          </div>
        )}

        <p className={`${styles.metaText} ${biStyles.appliedFilters}`}>
          <strong>Applied filters:</strong> {appliedSummary}
        </p>

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply insights filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset insights filters
          </button>
        </div>
      </form>

      {loading && (
        <p role="status">
          Comparing categories and synthesizing strategy insights…
        </p>
      )}

      {error && (
        <div className={biStyles.errorRow}>
          <div className="alert error" role="alert">
            {error}
          </div>
          {canRetry && (
            <button
              ref={retryBtnRef}
              type="button"
              className="button"
              onClick={() => refresh({ fromRetryButton: true })}
            >
              Retry insights view
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Synthesis boundary:</strong>{" "}
              {report.strategyInsightsNotice}
            </p>
            <p className={styles.metaText}>{report.coverage.scopeLabel}</p>
            {report.coverage.scanWindowTruncated && (
              <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
                <span className={styles.warningBadge}>
                  Sample limit reached ({report.coverage.scannedCount} of{" "}
                  {report.coverage.totalSqlMatches})
                </span>
              </div>
            )}
          </div>

          <div className={styles.comparisonGrid}>
            <div className={styles.metricCard}>
              <h3>Active eligible evidence</h3>
              <p className={styles.metricValue}>
                {report.summary.activeEligibleRecords} active records
              </p>
              <p className={styles.metaText}>
                {report.summary.distinctManualSources} distinct manual sources (
                {report.summary.totalWorkspaceRecords} total saved)
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Category readiness</h3>
              <p className={styles.metricValue}>
                {report.summary.coveredCategoriesCount}/6 covered ·{" "}
                {report.summary.corroboratedCategoriesCount} corroborated
              </p>
              <p className={styles.metaText}>
                {report.summary.missingCategoriesCount} categories have zero
                active current evidence
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Actionable strategy themes</h3>
              <p className={styles.metricValue}>
                {report.summary.actionableInsightsCount} themes
              </p>
              <p className={styles.metaText}>
                Every theme pairs opportunity directions with explicit cautions
                and citations.
              </p>
            </div>
          </div>

          <section aria-label="Cross-category comparison matrix">
            <div className={styles.sectionHeading}>
              <h3>Cross-category readiness comparison</h3>
            </div>
            <div className={`${styles.tableWrap} ${biStyles.tableContainer}`}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Active accepted</th>
                    <th scope="col">Excluded / unreviewed</th>
                    <th scope="col">Distinct sources</th>
                    <th scope="col">Top tier / Avg score</th>
                    <th scope="col">Readiness</th>
                  </tr>
                </thead>
                <tbody>
                  {report.categoryComparison.map((row) => (
                    <tr key={row.category}>
                      <td>{formatEnumLabel(row.category)}</td>
                      <td>{row.activeAcceptedCount}</td>
                      <td>{row.excludedOrUnreviewedCount}</td>
                      <td>{row.distinctManualSources}</td>
                      <td>
                        {row.highestConfidenceTier
                          ? `${formatEnumLabel(row.highestConfidenceTier)} · ${row.averageQualityScore}/100`
                          : "—"}
                      </td>
                      <td>
                        <span
                          className={
                            row.readiness === "READY_CORROBORATED"
                              ? "pill"
                              : styles.warningBadge
                          }
                        >
                          {formatEnumLabel(row.readiness.replace(/_/g, " "))}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {report.marketComparison.length > 0 && (
            <section aria-label="Market coverage comparison">
              <div className={styles.sectionHeading}>
                <h3>Market coverage matrix</h3>
              </div>
              <div className={`${styles.tableWrap} ${biStyles.tableContainer}`}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th scope="col">Market</th>
                      <th scope="col">Active obs</th>
                      <th scope="col">Distinct sources</th>
                      <th scope="col">Covered categories</th>
                      <th scope="col">Missing categories</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.marketComparison.map((m) => (
                      <tr key={m.market}>
                        <td>{m.market}</td>
                        <td>{m.activeAcceptedCount}</td>
                        <td>{m.distinctManualSources}</td>
                        <td>
                          {m.coveredCategories
                            .map((c) => formatEnumLabel(c))
                            .join(", ")}
                        </td>
                        <td>
                          {m.missingCategories.length
                            ? m.missingCategories
                                .map((c) => formatEnumLabel(c))
                                .join(", ")
                            : "Full coverage"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {report.gapsAndObjections.length > 0 && (
            <section aria-label="Coverage gaps and audience objections">
              <div className={styles.sectionHeading}>
                <h3>Coverage gaps &amp; active objections</h3>
              </div>
              <ul className={styles.checklist}>
                {report.gapsAndObjections.map((gap, idx) => (
                  <li key={idx}>{gap}</li>
                ))}
              </ul>
            </section>
          )}

          <section aria-label="Prioritized actionable strategy insights">
            <div className={styles.sectionHeading}>
              <h3>
                Prioritized strategy insights (
                {report.actionableInsights.length})
              </h3>
            </div>
            {report.actionableInsights.length === 0 ? (
              <p className={styles.metaText}>
                No accepted, current observations exist in this filter scope to
                synthesize strategy directions.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.actionableInsights.map((insight) => (
                  <li key={insight.id} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(insight.priority)} priority
                      </span>
                      <span className="pill">
                        {formatEnumLabel(insight.category)}
                      </span>
                      <span className="pill">{insight.corroborationNote}</span>
                    </div>

                    <strong>{insight.title}</strong>

                    <p className={styles.metaText}>
                      <strong>Actionable direction:</strong>{" "}
                      {insight.actionableMove}
                    </p>
                    <p className={styles.metaText}>
                      <strong>Evidence rationale:</strong> {insight.rationale}
                    </p>

                    {insight.counterSignalsAndAssumptions.length > 0 && (
                      <ul className={styles.checklist}>
                        {insight.counterSignalsAndAssumptions.map(
                          (caution, idx) => (
                            <li key={idx}>{caution}</li>
                          ),
                        )}
                      </ul>
                    )}

                    {insight.supportingSources.map((src) => (
                      <div
                        key={src.id}
                        className={styles.filterActions}
                        style={{ marginTop: "0.25rem" }}
                      >
                        <span className={styles.metaText}>
                          {src.title} ({formatEnumLabel(src.confidenceTier)}{" "}
                          {src.qualityScore}/100 · r{src.revision}) ·{" "}
                          <ResearchSourceReference
                            sourceUrl={src.sourceUrl}
                            sourceLabel={src.sourceLabel}
                            fallback="Source"
                          />
                        </span>
                        <button
                          type="button"
                          className="button"
                          onClick={() => onOpenRecord(src.id, src.revision)}
                        >
                          Open source &amp; revision
                        </button>
                      </div>
                    ))}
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
