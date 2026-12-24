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
  EMPTY_COMPETITOR_FILTERS,
  buildCompetitorComparisonQueryString,
  type CompetitorObservationItem,
  type ResearchCompetitorFilters,
} from "../../../packages/core/research-competitors";
import {
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  normalizeCompetitorFilters,
  parseAndValidateCompetitorComparison,
} from "./research-intelligence-safety-helpers";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import { useValidatedResearchIntelligenceReport } from "./use-research-intelligence-safety";
import styles from "./research-intelligence.module.css";
import safetyStyles from "./research-intelligence-safety.module.css";

function IsolatedCompetitorList({
  items,
  emptyMessage,
  onOpenRecord,
}: {
  items: CompetitorObservationItem[];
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
            <span className="pill">{formatEnumLabel(item.reviewStatus)}</span>
            <span className="pill">{formatEnumLabel(item.temporalScope)}</span>
            <span className="pill">
              {item.authorizedSource ? "Authorized source" : "Not authorized"}
            </span>
            <span className="pill">r{item.revision}</span>
          </div>
          <strong>{item.title}</strong>
          <p className={styles.metaText}>
            Subject: {item.interpretation.subject ?? "Missing"} · Theme:{" "}
            {item.interpretation.contentTheme ?? "Missing"} · Observed:{" "}
            {item.observedDate ?? "Missing"}
          </p>
          <p className={styles.metaText}>
            Source:{" "}
            <ResearchSourceReference
              sourceUrl={item.facts.sourceUrl}
              sourceLabel={item.facts.sourceLabel}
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

export function ResearchCompetitorComparison({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const [draftFilters, setDraftFilters] = useState<ResearchCompetitorFilters>(
    EMPTY_COMPETITOR_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchCompetitorFilters>(EMPTY_COMPETITOR_FILTERS);
  const [dateError, setDateError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBaseRef = useRef(base);

  const subjectId = useId();
  const themeId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base) {
      lastBaseRef.current = base;
      setDateError("");
      setDraftFilters(EMPTY_COMPETITOR_FILTERS);
      setAppliedFilters(EMPTY_COMPETITOR_FILTERS);
    }
  }, [base]);

  const requestUrl = `${base}/research/competitor-comparison${buildCompetitorComparisonQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateCompetitorComparison(raw, expectedOrgId, appliedFilters),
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
  } = useValidatedResearchIntelligenceReport({
    url: requestUrl,
    kind: "competitors",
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
    const normalized = normalizeCompetitorFilters(draftFilters);
    const nextUrl = `${base}/research/competitor-comparison${buildCompetitorComparisonQueryString(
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
    setDraftFilters(EMPTY_COMPETITOR_FILTERS);
    const resetUrl = `${base}/research/competitor-comparison`;
    if (resetUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(EMPTY_COMPETITOR_FILTERS);
  }

  const appliedSummary = formatAppliedFiltersSummary(appliedFilters);
  const canRetry = Boolean(error) && accessLossStatus === null;

  return (
    <section
      className={`panel ${styles.panelStack} ${safetyStyles.wrapSafe}`}
      aria-label="Competitor comparison"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={safetyStyles.focusHeading}
          >
            Competitor comparison
          </h2>
          <p className={styles.metaText}>
            Side-by-side comparison of authorized, reviewed competitor
            observations by subject and theme.{" "}
            {dirty
              ? "Opening a record while editing preserves your unsaved draft in a read-only preview."
              : "Open any entry to review its live source and revision."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh competitor comparison
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={subjectId}>
            Competitor subject
            <input
              id={subjectId}
              type="text"
              maxLength={160}
              placeholder="Any subject"
              value={draftFilters.subject}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  subject: event.target.value,
                })
              }
            />
          </label>
          <label htmlFor={themeId}>
            Competitor theme
            <input
              id={themeId}
              type="text"
              maxLength={300}
              placeholder="Any theme"
              value={draftFilters.theme}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, theme: event.target.value })
              }
            />
          </label>
          <label htmlFor={marketId}>
            Competitor market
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
            Competitor language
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

        <p className={`${styles.metaText} ${safetyStyles.appliedFilters}`}>
          <strong>Applied filters:</strong> {appliedSummary}
        </p>

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply competitor filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset competitor filters
          </button>
        </div>
      </form>

      {loading && <p role="status">Loading competitor comparison…</p>}

      {error && (
        <div className={safetyStyles.errorRow}>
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
              Retry competitor comparison
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Facts vs. interpretation:</strong>{" "}
              {report.interpretationBoundary}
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
              <h3>Comparable observations</h3>
              <p className={styles.metricValue}>
                {report.summary.comparableObservationCount}
              </p>
              <p className={styles.metaText}>
                Distinct authorized sources:{" "}
                {report.summary.distinctSourceCount}
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Subjects &amp; themes</h3>
              <p className={styles.metricValue}>
                {report.summary.subjectCount} subjects
              </p>
              <p className={styles.metaText}>
                {report.summary.themeCount} themes compared
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Completeness &amp; isolation</h3>
              <p className={styles.metricValue}>
                {report.summary.comparableRecordsWithMissingFields} incomplete
              </p>
              <p className={styles.metaText}>
                Isolated non-comparable records: {report.summary.isolatedCount}
              </p>
            </div>
          </div>

          <section aria-label="Theme comparison matrix">
            <div className={styles.sectionHeading}>
              <h3>Comparison by theme (facts + original differentiation)</h3>
            </div>
            {report.themeMatrix.length === 0 ? (
              <p className={styles.metaText}>
                No authorized, accepted, current competitor observations matched
                these filters.
              </p>
            ) : (
              <div
                className={`${styles.tableWrap} ${safetyStyles.tableContainer}`}
              >
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th scope="col">Content theme</th>
                      <th scope="col">Subjects side-by-side</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.themeMatrix.map((row) => (
                      <tr key={row.themeLabel}>
                        <td>
                          <strong>{row.themeLabel}</strong>
                          <div className={styles.metaText}>
                            {row.totalObservations} comparable{" "}
                            {row.totalObservations === 1
                              ? "observation"
                              : "observations"}
                          </div>
                        </td>
                        <td>
                          <div className={styles.splitColumns}>
                            {row.subjects.map((cell) => (
                              <div
                                key={`${row.themeLabel}:${cell.subjectLabel}`}
                                className={styles.bucketBox}
                              >
                                <h4>{cell.subjectLabel}</h4>
                                <p className={styles.metaText}>
                                  {cell.observationCount} obs ·{" "}
                                  {cell.distinctSourceCount} sources · Latest:{" "}
                                  {cell.latestObservedDate ?? "Missing"}
                                </p>
                                {cell.formats.length > 0 && (
                                  <p className={styles.metaText}>
                                    Formats (analyst note):{" "}
                                    {cell.formats.join(", ")}
                                  </p>
                                )}
                                {cell.differentiations.length > 0 ? (
                                  <p className={styles.metaText}>
                                    Original differentiation (analyst note):{" "}
                                    {cell.differentiations.join(" · ")}
                                  </p>
                                ) : (
                                  <p className={styles.metaText}>
                                    Missing: differentiation opportunity
                                  </p>
                                )}
                                {cell.missingFieldWarnings.length > 0 && (
                                  <div className={styles.badgeRow}>
                                    <span className={styles.warningBadge}>
                                      Missing fields present
                                    </span>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Side-by-side comparison by subject">
            <div className={styles.sectionHeading}>
              <h3>Side-by-side subjects (recorded facts vs. analyst notes)</h3>
            </div>
            {report.subjects.length === 0 ? (
              <p className={styles.metaText}>
                No comparable competitor subjects to display.
              </p>
            ) : (
              <div className={styles.comparisonGrid}>
                {report.subjects.map((column) => (
                  <article
                    key={column.subjectLabel}
                    className={styles.metricCard}
                    aria-label={`Competitor subject ${column.subjectLabel}`}
                  >
                    <div>
                      <h3>{column.subjectLabel}</h3>
                      <p className={styles.metaText}>
                        {column.observationCount} comparable obs ·{" "}
                        {column.distinctSourceCount} sources ·{" "}
                        {column.earliestObservedDate ?? "Missing"} to{" "}
                        {column.latestObservedDate ?? "Missing"}
                      </p>
                      {column.recordsWithMissingFields > 0 && (
                        <div className={styles.badgeRow}>
                          <span className={styles.warningBadge}>
                            {column.recordsWithMissingFields}{" "}
                            {column.recordsWithMissingFields === 1
                              ? "record has"
                              : "records have"}{" "}
                            missing fields
                          </span>
                        </div>
                      )}
                    </div>
                    <ul className={styles.recordList}>
                      {column.observations.map((obs) => (
                        <li key={obs.id} className={styles.recordCard}>
                          <div className={styles.badgeRow}>
                            <span className="pill">
                              Observed: {obs.observedDate ?? "Missing"}
                            </span>
                            <span className="pill">r{obs.revision}</span>
                          </div>
                          <strong>{obs.title}</strong>

                          <div className={styles.bucketBox}>
                            <h4>Recorded facts &amp; source</h4>
                            <p className={styles.metaText}>
                              Team summary: {obs.facts.summary}
                            </p>
                            <p className={styles.metaText}>
                              Source:{" "}
                              <ResearchSourceReference
                                sourceUrl={obs.facts.sourceUrl}
                                sourceLabel={obs.facts.sourceLabel}
                              />
                            </p>
                            <p className={styles.metaText}>
                              Market: {obs.market || "Missing"} · Language:{" "}
                              {obs.language || "Missing"}
                            </p>
                          </div>

                          <div className={styles.bucketBox}>
                            <h4>
                              Analyst interpretation (not verified performance
                              or copy)
                            </h4>
                            <p className={styles.metaText}>
                              Theme:{" "}
                              {obs.interpretation.contentTheme ?? "Missing"} ·
                              Format: {obs.interpretation.format ?? "Missing"}
                            </p>
                            <p className={styles.metaText}>
                              Positioning:{" "}
                              {obs.interpretation.positioning ?? "Missing"}
                            </p>
                            <p className={styles.metaText}>
                              Opportunity:{" "}
                              {obs.interpretation.opportunity ?? "Missing"}
                            </p>
                            <p className={styles.metaText}>
                              Original differentiation:{" "}
                              {obs.interpretation.differentiation ?? "Missing"}
                            </p>
                            <p className={styles.metaText}>
                              Assumptions:{" "}
                              {obs.interpretation.assumptions ?? "Missing"}
                            </p>
                          </div>

                          {obs.missingFields.length > 0 && (
                            <p className={styles.metaText}>
                              Missing fields: {obs.missingFields.join("; ")}
                            </p>
                          )}

                          <div className={styles.filterActions}>
                            <button
                              type="button"
                              className="button"
                              onClick={() => onOpenRecord(obs.id, obs.revision)}
                            >
                              Open source &amp; revision
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section aria-label="Isolated non-comparable competitor records">
            <div className={styles.sectionHeading}>
              <h3>Isolated non-comparable competitor observations</h3>
              <span className={styles.metaText}>
                Excluded from side-by-side comparison until authorized,
                accepted, current, and complete.
              </span>
            </div>
            <div className={styles.splitColumns}>
              <div className={styles.bucketBox}>
                <h4>
                  Unreviewed or rejected (
                  {report.isolated.unreviewedOrRejected.length})
                </h4>
                <IsolatedCompetitorList
                  items={report.isolated.unreviewedOrRejected}
                  emptyMessage="No unreviewed or rejected competitor records matched."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Unauthorized or missing evidence (
                  {report.isolated.unauthorizedOrIncomplete.length})
                </h4>
                <IsolatedCompetitorList
                  items={report.isolated.unauthorizedOrIncomplete}
                  emptyMessage="No unauthorized or incomplete competitor records matched."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Historical context ({report.isolated.historical.length})
                </h4>
                <IsolatedCompetitorList
                  items={report.isolated.historical}
                  emptyMessage="No historical competitor records matched."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Stale or expired ({report.isolated.staleOrExpired.length})
                </h4>
                <IsolatedCompetitorList
                  items={report.isolated.staleOrExpired}
                  emptyMessage="No stale or expired competitor records matched."
                  onOpenRecord={onOpenRecord}
                />
              </div>
            </div>
          </section>
        </>
      )}
    </section>
  );
}
