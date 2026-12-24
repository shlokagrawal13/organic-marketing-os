"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { researchCategories } from "../../../packages/core/research";
import {
  validateExplorerDateRange,
  type ResearchCategory,
} from "../../../packages/core/research-explorer";
import {
  CONFIDENCE_TIERS,
  EMPTY_RESEARCH_QUALITY_FILTERS,
  buildResearchQualityQueryString,
  type ConfidenceTier,
  type ResearchQualityFilters,
} from "../../../packages/core/research-quality";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import {
  extractWorkspaceIdFromBase,
  normalizeQualityFilters,
  parseAndValidateQualityReport,
} from "./research-report-safety-helpers";
import { useValidatedResearchReport } from "./use-research-report-safety";
import styles from "./research-intelligence.module.css";
import safetyStyles from "./research-report-safety.module.css";

export function ResearchQualityAssessment({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const [draftFilters, setDraftFilters] = useState<ResearchQualityFilters>(
    EMPTY_RESEARCH_QUALITY_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] = useState<ResearchQualityFilters>(
    EMPTY_RESEARCH_QUALITY_FILTERS,
  );
  const [dateError, setDateError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBaseRef = useRef(base);

  const categoryId = useId();
  const tierId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base) {
      lastBaseRef.current = base;
      setDateError("");
      setDraftFilters(EMPTY_RESEARCH_QUALITY_FILTERS);
      setAppliedFilters(EMPTY_RESEARCH_QUALITY_FILTERS);
    }
  }, [base]);

  const requestUrl = `${base}/research/quality-assessment${buildResearchQualityQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateQualityReport(raw, expectedOrgId, appliedFilters),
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
  } = useValidatedResearchReport({
    url: requestUrl,
    kind: "quality",
    parse: parseReport,
    treat404AsAccessLoss: true,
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
    const normalized = normalizeQualityFilters(draftFilters);
    const nextUrl = `${base}/research/quality-assessment${buildResearchQualityQueryString(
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
    setDraftFilters(EMPTY_RESEARCH_QUALITY_FILTERS);
    const resetUrl = `${base}/research/quality-assessment`;
    if (resetUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(EMPTY_RESEARCH_QUALITY_FILTERS);
  }

  return (
    <section
      className={`panel ${styles.panelStack} ${safetyStyles.wrapSafe}`}
      aria-label="Research quality and confidence assessment"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={safetyStyles.focusHeading}
          >
            Quality &amp; confidence assessment
          </h2>
          <p className={styles.metaText}>
            Deterministic scoring of source provenance, review status,
            observation recency, structured insights, and multi-source
            corroboration.{" "}
            {dirty
              ? "Opening any record preserves unsaved edits via read-only preview."
              : "Open any item to inspect or revise the underlying record."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh quality view
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={categoryId}>
            Evidence category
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
            Quality market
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
            Quality language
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

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply quality filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset quality filters
          </button>
        </div>
      </form>

      {loading && (
        <p role="status">Loading research quality &amp; confidence…</p>
      )}

      {error && (
        <div className={safetyStyles.errorRow}>
          <p className="alert error" role="alert">
            {error}
          </p>
          {accessLossStatus === null && (
            <button
              ref={retryBtnRef}
              type="button"
              className="button"
              onClick={() => refresh({ fromRetryButton: true })}
            >
              Retry quality view
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Assessment boundary:</strong>{" "}
              {report.confidenceBoundaryNotice}
            </p>
            <p className={styles.metaText}>{report.coverage.scopeLabel}</p>
            <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
              {report.coverage.scanWindowTruncated && (
                <span className={styles.warningBadge}>
                  Sample limit reached ({report.coverage.scannedCount} of{" "}
                  {report.coverage.totalSqlMatches})
                </span>
              )}
              {report.summary.singleSourceOnlyCount > 0 && (
                <span className={styles.warningBadge}>
                  {report.summary.singleSourceOnlyCount} single-source
                  observations
                </span>
              )}
            </div>
          </div>

          <div className={styles.comparisonGrid}>
            <div className={styles.metricCard}>
              <h3>Average quality score</h3>
              <p className={styles.metricValue}>
                {report.summary.averageQualityScore !== null
                  ? `${report.summary.averageQualityScore}/100`
                  : "No records"}
              </p>
              <p className={styles.metaText}>
                Evaluated {report.summary.totalEvaluated} observations ·{" "}
                {report.summary.distinctSourceCount} distinct manual sources
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Confidence distribution</h3>
              <p className={styles.metricValue}>
                {report.summary.highConfidenceCount} high ·{" "}
                {report.summary.mediumConfidenceCount} medium
              </p>
              <p className={styles.metaText}>
                {report.summary.lowConfidenceCount} low ·{" "}
                {report.summary.insufficientConfidenceCount} insufficient
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Strategy readiness &amp; corroboration</h3>
              <p className={styles.metricValue}>
                {report.summary.strategyEligibleCount} strategy-eligible
              </p>
              <p className={styles.metaText}>
                {report.summary.multiSourceCorroboratedTopicsCount} multi-source
                topics · {report.summary.singleSourceOnlyCount} single-source
                observations
              </p>
            </div>
          </div>

          <section aria-label="Category quality matrix">
            <div className={styles.sectionHeading}>
              <h3>Category confidence breakdown</h3>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    <th scope="col">Evaluated</th>
                    <th scope="col">Avg score</th>
                    <th scope="col">High</th>
                    <th scope="col">Medium</th>
                    <th scope="col">Low / Insuff.</th>
                    <th scope="col">Distinct sources</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byCategory.map((row) => (
                    <tr key={row.category}>
                      <td>{formatEnumLabel(row.category)}</td>
                      <td>{row.total}</td>
                      <td>
                        {row.averageQualityScore !== null
                          ? `${row.averageQualityScore}/100`
                          : "—"}
                      </td>
                      <td>{row.highCount}</td>
                      <td>{row.mediumCount}</td>
                      <td>{row.lowCount + row.insufficientCount}</td>
                      <td>{row.distinctSources}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="Corroboration clusters">
            <div className={styles.sectionHeading}>
              <h3>Multi-source corroboration clusters</h3>
            </div>
            {report.corroborationClusters.length === 0 ? (
              <p className={styles.metaText}>
                No current, accepted structured topics exist in this filter
                scope yet.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.corroborationClusters.map((cluster) => (
                  <li key={cluster.topicKey} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(cluster.category)}
                      </span>
                      <span className="pill">
                        {cluster.acceptedCurrentCount} accepted obs ·{" "}
                        {cluster.distinctSourceCount} distinct sources
                      </span>
                      {cluster.multiSourceCorroborated ? (
                        <span className="pill">Multi-source corroborated</span>
                      ) : (
                        <span className={styles.warningBadge}>
                          Single-source only
                        </span>
                      )}
                    </div>
                    <strong>{cluster.label}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Record quality scores">
            <div className={styles.sectionHeading}>
              <h3>Evaluated evidence records ({report.items.length})</h3>
            </div>
            {report.items.length === 0 ? (
              <p className={styles.metaText}>
                No research records matched the active quality filters.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.items.map((item) => (
                  <li key={item.id} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(item.confidenceTier)} (
                        {item.qualityScore}/100)
                      </span>
                      <span className="pill">
                        {formatEnumLabel(item.category)}
                      </span>
                      <span className="pill">
                        {formatEnumLabel(item.reviewStatus)}
                      </span>
                      <span className="pill">
                        {formatEnumLabel(item.freshness)} · r{item.revision}
                      </span>
                      {item.eligibleForStrategy ? (
                        <span className="pill">Strategy eligible</span>
                      ) : (
                        <span className={styles.warningBadge}>
                          Excluded from strategy
                        </span>
                      )}
                    </div>

                    <strong>{item.title}</strong>

                    <p className={styles.metaText}>
                      Observed: {item.observedDate ?? "Missing"}
                      {item.ageDays !== null ? ` (${item.ageDays}d old)` : ""} ·
                      Market: {item.market || "Global"} · Language:{" "}
                      {item.language || "Unspecified"} · Source:{" "}
                      <ResearchSourceReference
                        sourceUrl={item.sourceUrl}
                        sourceLabel={item.sourceLabel}
                        fallback="Source missing"
                      />
                    </p>

                    <dl className={styles.factsGrid}>
                      <div>
                        <dt>Review acceptance</dt>
                        <dd>{item.breakdown.reviewAcceptedScore}/25</dd>
                      </div>
                      <div>
                        <dt>Provenance &amp; auth</dt>
                        <dd>{item.breakdown.provenanceScore}/20</dd>
                      </div>
                      <div>
                        <dt>Recency &amp; scope</dt>
                        <dd>{item.breakdown.recencyScore}/20</dd>
                      </div>
                      <div>
                        <dt>Structured insight</dt>
                        <dd>{item.breakdown.structuredInsightScore}/20</dd>
                      </div>
                      <div>
                        <dt>
                          Corroboration ({item.distinctCorroboratingSources}{" "}
                          src)
                        </dt>
                        <dd>{item.breakdown.corroborationScore}/15</dd>
                      </div>
                    </dl>

                    {item.missingCriteria.length > 0 && (
                      <p className={styles.metaText}>
                        <strong>Missing criteria:</strong>{" "}
                        {item.missingCriteria.join(" · ")}
                      </p>
                    )}

                    {item.warnings.length > 0 && (
                      <p className={styles.metaText}>
                        <strong>Cautions:</strong> {item.warnings.join(" · ")}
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
            )}
          </section>
        </>
      )}
    </section>
  );
}
