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
  CITATION_STATUSES,
  EMPTY_RESEARCH_CITATIONS_FILTERS,
  buildResearchCitationsQueryString,
  type CitationHealthStatus,
  type ResearchCitationsFilters,
} from "../../../packages/core/research-citations";
import {
  validateExplorerDateRange,
  type ResearchCategory,
} from "../../../packages/core/research-explorer";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import {
  extractWorkspaceIdFromBase,
  normalizeCitationsFilters,
  parseAndValidateCitationsReport,
  parseAndValidateLineageDetail,
  type ReportAccessLossStatus,
} from "./research-report-safety-helpers";
import { useValidatedResearchReport } from "./use-research-report-safety";
import styles from "./research-intelligence.module.css";
import safetyStyles from "./research-report-safety.module.css";

export function ResearchCitations({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const [draftFilters, setDraftFilters] = useState<ResearchCitationsFilters>(
    EMPTY_RESEARCH_CITATIONS_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchCitationsFilters>(EMPTY_RESEARCH_CITATIONS_FILTERS);
  const [dateError, setDateError] = useState("");
  const [selectedJob, setSelectedJob] = useState<{
    reportScopeKey: string;
    jobId: string;
  } | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lineageHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const lineageRetryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lineageTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const lastBaseRef = useRef(base);

  const categoryId = useId();
  const statusId = useId();
  const domainId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base) {
      lastBaseRef.current = base;
      setDateError("");
      setDraftFilters(EMPTY_RESEARCH_CITATIONS_FILTERS);
      setAppliedFilters(EMPTY_RESEARCH_CITATIONS_FILTERS);
      setSelectedJob(null);
    }
  }, [base]);

  const requestUrl = `${base}/research/citations${buildResearchCitationsQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateCitationsReport(raw, expectedOrgId, appliedFilters),
    [appliedFilters, expectedOrgId],
  );

  const handleReportRetrySettled = useCallback(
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
    version: reportVersion,
    loading,
    error,
    accessLossStatus,
    refresh,
    clearForAccessLoss,
  } = useValidatedResearchReport({
    url: requestUrl,
    kind: "citations",
    parse: parseReport,
    treat404AsAccessLoss: true,
    onManualRetrySettled: handleReportRetrySettled,
  });

  // Bind selected job strictly to the active URL + report version so switching
  // workspaces, applying filters, refreshing, or losing access clears stale
  // selection and detail immediately before render (even if the same job returns).
  const reportScopeKey = report
    ? `${requestUrl}|${reportVersion}`
    : `${requestUrl}|none`;
  const selectedJobId =
    report &&
    selectedJob &&
    selectedJob.reportScopeKey === reportScopeKey &&
    report.lineageJobs.some((job) => job.jobId === selectedJob.jobId)
      ? selectedJob.jobId
      : null;

  const lineageDetailUrl = selectedJobId
    ? `${base}/research/strategy-lineage/${encodeURIComponent(selectedJobId)}`
    : null;

  const parseLineage = useCallback(
    (raw: unknown) =>
      parseAndValidateLineageDetail(raw, expectedOrgId, selectedJobId ?? ""),
    [expectedOrgId, selectedJobId],
  );

  const handleLineageAccessLoss = useCallback(
    (status: ReportAccessLossStatus) => {
      setSelectedJob(null);
      clearForAccessLoss(status);
    },
    [clearForAccessLoss],
  );

  const handleLineageRetrySettled = useCallback(
    (outcome: "success" | "transient_error") => {
      requestAnimationFrame(() => {
        if (outcome === "success") {
          lineageHeadingRef.current?.focus();
        } else {
          lineageRetryBtnRef.current?.focus();
        }
      });
    },
    [],
  );

  const {
    data: lineageDetail,
    loading: lineageLoading,
    error: lineageError,
    accessLossStatus: lineageAccessLossStatus,
    refresh: refreshLineage,
  } = useValidatedResearchReport({
    url: lineageDetailUrl,
    kind: "lineage",
    parse: parseLineage,
    treat404AsAccessLoss: false,
    onAccessLoss: handleLineageAccessLoss,
    onManualRetrySettled: handleLineageRetrySettled,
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
    const normalized = normalizeCitationsFilters(draftFilters);
    const nextUrl = `${base}/research/citations${buildResearchCitationsQueryString(
      normalized,
    )}`;
    setSelectedJob(null);
    if (nextUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(normalized);
  }

  function resetFilters() {
    setDateError("");
    setDraftFilters(EMPTY_RESEARCH_CITATIONS_FILTERS);
    setSelectedJob(null);
    const resetUrl = `${base}/research/citations`;
    if (resetUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(EMPTY_RESEARCH_CITATIONS_FILTERS);
  }

  function handleRefreshReport(fromRetryButton = false) {
    setSelectedJob(null);
    refresh({ fromRetryButton });
  }

  function toggleLineageJob(jobId: string, isSelected: boolean) {
    if (isSelected) {
      setSelectedJob(null);
      requestAnimationFrame(() => {
        lineageTriggerRefs.current.get(jobId)?.focus();
      });
      return;
    }
    setSelectedJob({ reportScopeKey, jobId });
  }

  return (
    <section
      className={`panel ${styles.panelStack} ${safetyStyles.wrapSafe}`}
      aria-label="Research citations and source traceability"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={safetyStyles.focusHeading}
          >
            Citations &amp; source traceability
          </h2>
          <p className={styles.metaText}>
            Audit privacy-safe source URLs, domain diversity, uncited eligible
            evidence, and point-in-time strategy lineage drift.{" "}
            {dirty
              ? "Opening any source preserves unsaved edits via read-only preview."
              : "Open any citation or lineage item to inspect the exact source revision."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => handleRefreshReport(false)}
        >
          Refresh citations view
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={categoryId}>
            Citation category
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

          <label htmlFor={statusId}>
            Citation health status
            <select
              id={statusId}
              value={draftFilters.status}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  status: event.target.value as CitationHealthStatus | "",
                })
              }
            >
              <option value="">All statuses</option>
              {CITATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {formatEnumLabel(status)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={domainId}>
            Source domain
            <input
              id={domainId}
              type="text"
              maxLength={120}
              placeholder="e.g. docs.example.org"
              value={draftFilters.domain}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, domain: event.target.value })
              }
            />
          </label>

          <label htmlFor={marketId}>
            Citation market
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
            Citation language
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
            Apply citation filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset citation filters
          </button>
        </div>
      </form>

      {loading && (
        <p role="status">Loading citations &amp; strategy lineage…</p>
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
              onClick={() => handleRefreshReport(true)}
            >
              Retry citations view
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Traceability boundary:</strong>{" "}
              {report.traceabilityNotice}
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
              <h3>Verified &amp; active citations</h3>
              <p className={styles.metricValue}>
                {report.summary.verifiedActiveCount} verified
              </p>
              <p className={styles.metaText}>
                {report.summary.needsReviewCount} needs review ·{" "}
                {report.summary.driftedOrStaleCount} drifted/stale ·{" "}
                {report.summary.missingCitationCount} missing provenance
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Domain diversity</h3>
              <p className={styles.metricValue}>
                {report.summary.distinctDomainsCount} domains
              </p>
              <p className={styles.metaText}>
                Across {report.summary.totalRecords} matching records
              </p>
            </div>

            <div className={styles.metricCard}>
              <h3>Strategy lineage coverage</h3>
              <p className={styles.metricValue}>
                {report.summary.strategyCitedRecordsCount} cited records
              </p>
              <p className={styles.metaText}>
                {report.summary.uncitedEligibleCount} uncited eligible ·{" "}
                {report.summary.driftedStrategyJobsCount} drifted strategy runs
              </p>
            </div>
          </div>

          <section aria-label="Domain concentration index">
            <div className={styles.sectionHeading}>
              <h3>Source domain concentration</h3>
            </div>
            {report.domainIndex.length === 0 ? (
              <p className={styles.metaText}>
                No valid HTTPS source domains exist in this filter scope yet.
              </p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th scope="col">Domain</th>
                      <th scope="col">Records</th>
                      <th scope="col">Share</th>
                      <th scope="col">Verified active</th>
                      <th scope="col">Needs review</th>
                      <th scope="col">Stale / historical</th>
                      <th scope="col">Strategy cited</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.domainIndex.map((dom) => (
                      <tr key={dom.domain}>
                        <td>
                          {dom.domain}{" "}
                          {dom.overRelianceWarning && (
                            <span className={styles.warningBadge}>
                              Over-reliance (&gt;40%)
                            </span>
                          )}
                        </td>
                        <td>{dom.totalRecords}</td>
                        <td>{dom.concentrationPercent}%</td>
                        <td>{dom.verifiedActiveCount}</td>
                        <td>{dom.needsReviewCount}</td>
                        <td>{dom.staleOrHistoricalCount}</td>
                        <td>{dom.strategyCitedRecordCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Citation ledger">
            <div className={styles.sectionHeading}>
              <h3>Citation ledger ({report.citations.length})</h3>
            </div>
            {report.citations.length === 0 ? (
              <p className={styles.metaText}>
                No citation entries matched your current filter criteria.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.citations.map((item) => (
                  <li key={item.id} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(item.citationStatus)}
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
                      <span className="pill">
                        {item.strategyReferenceCount} strategy refs
                      </span>
                    </div>

                    <strong>{item.title}</strong>

                    <p className={styles.metaText}>
                      Observed: {item.observedDate ?? "Missing"} · Source:{" "}
                      <ResearchSourceReference
                        sourceUrl={item.sourceUrl}
                        sourceLabel={item.sourceLabel}
                        fallback="No authorized HTTPS URL"
                      />
                      {item.sourceDomain ? ` (${item.sourceDomain})` : ""}
                    </p>

                    <p className={styles.metaText}>{item.statusDetail}</p>

                    {item.linkedStrategyJobs.length > 0 && (
                      <ul className={styles.checklist}>
                        {item.linkedStrategyJobs.map((jobRef) => (
                          <li key={`${item.id}:${jobRef.jobId}`}>
                            Strategy job <code>{jobRef.jobId}</code> (
                            {formatEnumLabel(jobRef.jobStatus)}
                            {jobRef.agentState
                              ? ` · agent ${formatEnumLabel(jobRef.agentState)}`
                              : ""}
                            ): captured r{jobRef.capturedRevision} ·{" "}
                            {formatEnumLabel(jobRef.capturedStatus)} · recs:{" "}
                            {jobRef.recommendationIds.join(", ") ||
                              "context only"}
                          </li>
                        ))}
                      </ul>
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

          <section aria-label="Strategy lineage and drift explorer">
            <div className={styles.sectionHeading}>
              <h3>
                Strategy lineage &amp; drift explorer (
                {report.lineageJobs.length} recent strategy runs)
              </h3>
            </div>
            {report.lineageJobs.length === 0 ? (
              <p className={styles.metaText}>
                No strategy runs exist in this workspace yet.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.lineageJobs.map((job) => {
                  const isSelected = selectedJobId === job.jobId;
                  return (
                    <li key={job.jobId} className={styles.recordCard}>
                      <div className={styles.badgeRow}>
                        <span className="pill">
                          {formatEnumLabel(job.jobStatus)}
                        </span>
                        <span className="pill">
                          {formatEnumLabel(job.staleSummary.liveContextState)}
                        </span>
                        {job.agentRunState && (
                          <span className="pill">
                            Agent {formatEnumLabel(job.agentRunState)}
                          </span>
                        )}
                        {job.staleOrDriftedCount > 0 ? (
                          <span className={styles.warningBadge}>
                            {job.staleOrDriftedCount} drifted captured sources
                          </span>
                        ) : (
                          <span className="pill">
                            All captured sources aligned
                          </span>
                        )}
                      </div>

                      <strong>Strategy run {job.jobId}</strong>

                      <p className={styles.metaText}>
                        Captured sources: {job.capturedSourceCount} ·
                        Recommendations: {job.staleSummary.recommendationCount}{" "}
                        ({job.staleSummary.researchBackedCount} research-backed,{" "}
                        {job.staleSummary.assumptionBackedCount} assumptions) ·
                        Drifted recs:{" "}
                        {job.staleSummary.driftedRecommendationCount} · Blocked
                        recs: {job.staleSummary.blockedRecommendationCount}
                      </p>

                      <div className={styles.filterActions}>
                        <button
                          ref={(el) => {
                            if (el) {
                              lineageTriggerRefs.current.set(job.jobId, el);
                            } else {
                              lineageTriggerRefs.current.delete(job.jobId);
                            }
                          }}
                          type="button"
                          className="button"
                          aria-expanded={isSelected}
                          onClick={() =>
                            toggleLineageJob(job.jobId, isSelected)
                          }
                        >
                          {isSelected
                            ? "Hide lineage details"
                            : "Inspect lineage & drift"}
                        </button>
                      </div>

                      {isSelected && (
                        <div className={styles.bucketBox}>
                          {lineageLoading && (
                            <p role="status">
                              Loading strategy lineage details…
                            </p>
                          )}
                          {lineageError && (
                            <div className={safetyStyles.errorRow}>
                              <p className="alert error" role="alert">
                                {lineageError}
                              </p>
                              {lineageAccessLossStatus === null && (
                                <button
                                  ref={lineageRetryBtnRef}
                                  type="button"
                                  className="button"
                                  onClick={() =>
                                    refreshLineage({ fromRetryButton: true })
                                  }
                                >
                                  Retry lineage details
                                </button>
                              )}
                            </div>
                          )}
                          {lineageDetail && (
                            <div className={styles.panelStack}>
                              <p className={styles.metaText}>
                                {lineageDetail.notice}
                              </p>
                              <div>
                                <h4
                                  ref={lineageHeadingRef}
                                  tabIndex={-1}
                                  className={safetyStyles.focusHeading}
                                >
                                  Captured evidence snapshots (
                                  {lineageDetail.capturedSources.length})
                                </h4>
                                {lineageDetail.capturedSources.length === 0 ? (
                                  <p className={styles.metaText}>
                                    No captured evidence sources attached to
                                    this strategy run.
                                  </p>
                                ) : (
                                  <ul className={styles.checklist}>
                                    {lineageDetail.capturedSources.map(
                                      (source) => (
                                        <li
                                          key={`${lineageDetail.jobId}:${source.sourceId}`}
                                        >
                                          <div>
                                            <strong>{source.title}</strong> ·
                                            captured r{source.capturedRevision}{" "}
                                            ·{" "}
                                            {formatEnumLabel(source.liveStatus)}
                                            {source.liveRevision !== null
                                              ? ` (live r${source.liveRevision})`
                                              : ""}
                                          </div>
                                          <div className={styles.metaText}>
                                            {source.liveReason} ·{" "}
                                            <ResearchSourceReference
                                              sourceUrl={source.sourceUrl}
                                              sourceLabel={source.sourceLabel}
                                              fallback="No source URL"
                                            />
                                          </div>
                                          <div
                                            className={styles.filterActions}
                                            style={{ marginTop: "0.4rem" }}
                                          >
                                            <button
                                              type="button"
                                              className="button"
                                              onClick={() =>
                                                onOpenRecord(
                                                  source.sourceId,
                                                  source.liveRevision ??
                                                    source.capturedRevision,
                                                )
                                              }
                                            >
                                              Open source &amp; revision
                                            </button>
                                          </div>
                                        </li>
                                      ),
                                    )}
                                  </ul>
                                )}
                              </div>

                              <div>
                                <h4>
                                  Recommendation citations (
                                  {lineageDetail.recommendations.length})
                                </h4>
                                {lineageDetail.recommendations.length === 0 ? (
                                  <p className={styles.metaText}>
                                    No strategy recommendations generated on
                                    this job yet.
                                  </p>
                                ) : (
                                  <ul className={styles.checklist}>
                                    {lineageDetail.recommendations.map(
                                      (rec) => (
                                        <li key={rec.id}>
                                          <div>
                                            <strong>
                                              {rec.recommendationSummary ||
                                                rec.id}
                                            </strong>{" "}
                                            · {formatEnumLabel(rec.basis)} ·{" "}
                                            {formatEnumLabel(
                                              rec.liveLineageStatus,
                                            )}
                                          </div>
                                          {rec.references.map((ref, idx) => (
                                            <div
                                              key={`${rec.id}:${ref.sourceId}:${idx}`}
                                              className={styles.metaText}
                                            >
                                              Ref {ref.sourceId} (cited r
                                              {ref.citedRevision}):{" "}
                                              {formatEnumLabel(ref.liveStatus)}{" "}
                                              ·{" "}
                                              <ResearchSourceReference
                                                sourceUrl={ref.sourceUrl}
                                                sourceLabel={ref.sourceLabel}
                                                fallback="Source unlinked"
                                              />
                                            </div>
                                          ))}
                                        </li>
                                      ),
                                    )}
                                  </ul>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
