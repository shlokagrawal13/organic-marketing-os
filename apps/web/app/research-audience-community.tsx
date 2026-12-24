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
  AUDIENCE_COMMUNITY_CATEGORIES,
  COMMUNITY_SIGNALS,
  EMPTY_AUDIENCE_COMMUNITY_FILTERS,
  buildAudienceCommunityQueryString,
  type AudienceCommunityCategory,
  type CommunitySignalType,
  type PrivacySafeEvidenceRef,
  type RecurringQaGroup,
  type ResearchAudienceCommunityFilters,
} from "../../../packages/core/research-audience-community";
import {
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  normalizeAudienceCommunityFilters,
  parseAndValidateAudienceCommunity,
} from "./research-intelligence-safety-helpers";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import { useValidatedResearchIntelligenceReport } from "./use-research-intelligence-safety";
import styles from "./research-intelligence.module.css";
import safetyStyles from "./research-intelligence-safety.module.css";

function QaGroupList({
  groups,
  emptyMessage,
  onOpenRecord,
}: {
  groups: RecurringQaGroup[];
  emptyMessage: string;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  if (!groups.length) {
    return <p className={styles.metaText}>{emptyMessage}</p>;
  }
  return (
    <ul className={styles.recordList}>
      {groups.map((group) => (
        <li key={group.id} className={styles.recordCard}>
          <div className={styles.badgeRow}>
            <span className="pill">{formatEnumLabel(group.subSignal)}</span>
            <span className="pill">
              {group.observationCount} obs · {group.distinctSourceCount} sources
            </span>
            <span className={styles.warningBadge}>
              People count: not measured
            </span>
          </div>
          <strong>{group.label}</strong>
          <p className={styles.metaText}>
            Contexts / segments: {group.contexts.join(", ") || "Unspecified"} ·
            Latest observed: {group.latestObservedDate ?? "Missing"}
          </p>
          {group.proposedResponses.length > 0 && (
            <p className={styles.metaText}>
              Proposed team response (analyst note):{" "}
              {group.proposedResponses.join(" · ")}
            </p>
          )}
          <p className={styles.metaText}>{group.suggestedFaqIdea}</p>
          {group.evidenceRefs.length > 0 && (
            <p className={styles.metaText}>
              Sources:{" "}
              {group.evidenceRefs.map((ref, idx) => (
                <span key={`${ref.id}:src`}>
                  {idx > 0 ? " · " : ""}
                  <ResearchSourceReference
                    sourceUrl={ref.sourceUrl}
                    sourceLabel={ref.sourceLabel}
                    fallback="Source missing"
                  />
                </span>
              ))}
            </p>
          )}
          <div className={styles.filterActions}>
            {group.evidenceRefs.map((ref) => (
              <button
                key={ref.id}
                type="button"
                className="button"
                onClick={() => onOpenRecord(ref.id, ref.revision)}
              >
                Open source &amp; revision ({ref.title}, r{ref.revision})
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function PrivacySafeEvidenceList({
  items,
  emptyMessage,
  onOpenRecord,
}: {
  items: PrivacySafeEvidenceRef[];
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
          </div>
          <strong>{item.title}</strong>
          <p className={styles.metaText}>
            Observed: {item.observedDate ?? "Missing"} · Source:{" "}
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

export function ResearchAudienceCommunityQa({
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
    useState<ResearchAudienceCommunityFilters>(
      EMPTY_AUDIENCE_COMMUNITY_FILTERS,
    );
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchAudienceCommunityFilters>(
      EMPTY_AUDIENCE_COMMUNITY_FILTERS,
    );
  const [dateError, setDateError] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBaseRef = useRef(base);

  const categoryId = useId();
  const signalId = useId();
  const topicId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base) {
      lastBaseRef.current = base;
      setDateError("");
      setDraftFilters(EMPTY_AUDIENCE_COMMUNITY_FILTERS);
      setAppliedFilters(EMPTY_AUDIENCE_COMMUNITY_FILTERS);
    }
  }, [base]);

  const requestUrl = `${base}/research/audience-community-qa${buildAudienceCommunityQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateAudienceCommunity(raw, expectedOrgId, appliedFilters),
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
    kind: "audience_community",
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
    const normalized = normalizeAudienceCommunityFilters(draftFilters);
    const nextUrl = `${base}/research/audience-community-qa${buildAudienceCommunityQueryString(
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
    setDraftFilters(EMPTY_AUDIENCE_COMMUNITY_FILTERS);
    const resetUrl = `${base}/research/audience-community-qa`;
    if (resetUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(EMPTY_AUDIENCE_COMMUNITY_FILTERS);
  }

  const appliedSummary = formatAppliedFiltersSummary(appliedFilters);
  const canRetry = Boolean(error) && accessLossStatus === null;

  return (
    <section
      className={`panel ${styles.panelStack} ${safetyStyles.wrapSafe}`}
      aria-label="Audience and community Q&A"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={safetyStyles.focusHeading}
          >
            Audience &amp; community Q&amp;A
          </h2>
          <p className={styles.metaText}>
            Group recurring questions, objections, and needs from reviewed
            Audience and Community observations with FAQ ideas and personal
            details redacted.{" "}
            {dirty
              ? "Opening an underlying record preserves unsaved edits via read-only preview."
              : "Open any cited record to verify its exact revision and source."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh Q&amp;A view
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={categoryId}>
            Q&amp;A category
            <select
              id={categoryId}
              value={draftFilters.category}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  category: event.target.value as
                    AudienceCommunityCategory | "",
                })
              }
            >
              <option value="">Audience &amp; Community</option>
              {AUDIENCE_COMMUNITY_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {formatEnumLabel(category)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={signalId}>
            Community signal
            <select
              id={signalId}
              value={draftFilters.signal}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  signal: event.target.value as CommunitySignalType | "",
                })
              }
            >
              <option value="">All signals</option>
              {COMMUNITY_SIGNALS.map((signal) => (
                <option key={signal} value={signal}>
                  {formatEnumLabel(signal)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={topicId}>
            Topic / segment
            <input
              id={topicId}
              type="text"
              maxLength={200}
              placeholder="Any topic or segment"
              value={draftFilters.topic}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, topic: event.target.value })
              }
            />
          </label>
          <label htmlFor={marketId}>
            Q&amp;A market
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
            Q&amp;A language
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
            Apply Q&amp;A filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset Q&amp;A filters
          </button>
        </div>
      </form>

      {loading && (
        <p role="status">Loading audience &amp; community Q&amp;A…</p>
      )}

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
              Retry Q&amp;A view
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Count boundary:</strong> {report.countDistinctionNotice}
            </p>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Privacy safeguard:</strong> {report.privacyNotice}
            </p>
            <p className={styles.metaText}>{report.coverage.scopeLabel}</p>
            <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
              {report.summary.redactedPersonalTokenCount > 0 && (
                <span className={styles.warningBadge}>
                  Scrubbed {report.summary.redactedPersonalTokenCount} personal
                  contact tokens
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
              <h3>Observations vs. sources</h3>
              <p className={styles.metricValue}>
                {report.summary.reviewedObservationCount} observations
              </p>
              <p className={styles.metaText}>
                Distinct manual sources: {report.summary.distinctSourceCount}
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Unique people count</h3>
              <p className={styles.metricValue}>Not measured</p>
              <p className={styles.metaText}>
                Saved observations never equal unique individuals.
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Grouped Q&amp;A themes</h3>
              <p className={styles.metricValue}>
                {report.summary.faqIdeaCount} FAQ ideas
              </p>
              <p className={styles.metaText}>
                {report.summary.recurringQuestionCount} questions ·{" "}
                {report.summary.recurringObjectionCount} objections ·{" "}
                {report.summary.recurringNeedCount} needs
              </p>
            </div>
          </div>

          <section aria-label="Recurring questions">
            <div className={styles.sectionHeading}>
              <h3>Recurring questions ({report.recurringQuestions.length})</h3>
            </div>
            <QaGroupList
              groups={report.recurringQuestions}
              emptyMessage="No recurring questions matched from reviewed Audience or Community records."
              onOpenRecord={onOpenRecord}
            />
          </section>

          <section aria-label="Recurring objections">
            <div className={styles.sectionHeading}>
              <h3>
                Recurring objections ({report.recurringObjections.length})
              </h3>
            </div>
            <QaGroupList
              groups={report.recurringObjections}
              emptyMessage="No recurring objections matched from reviewed Community records."
              onOpenRecord={onOpenRecord}
            />
          </section>

          <section aria-label="Recurring needs and requests">
            <div className={styles.sectionHeading}>
              <h3>
                Recurring needs, pain points &amp; requests (
                {report.recurringNeeds.length})
              </h3>
            </div>
            <QaGroupList
              groups={report.recurringNeeds}
              emptyMessage="No recurring needs or pain points matched."
              onOpenRecord={onOpenRecord}
            />
          </section>

          <section aria-label="Evidence-linked FAQ ideas">
            <div className={styles.sectionHeading}>
              <h3>Evidence-linked FAQ ideas ({report.faqIdeas.length})</h3>
            </div>
            {report.faqIdeas.length === 0 ? (
              <p className={styles.metaText}>
                No FAQ ideas available until reviewed Audience or Community
                insights are added.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.faqIdeas.map((idea) => (
                  <li key={idea.id} className={styles.recordCard}>
                    <div className={styles.badgeRow}>
                      <span className="pill">
                        {formatEnumLabel(idea.sourceKind)}
                      </span>
                      <span className="pill">
                        {idea.observationCount} obs · {idea.distinctSourceCount}{" "}
                        sources
                      </span>
                      <span className={styles.warningBadge}>
                        {idea.suggestionNotice}
                      </span>
                    </div>
                    <strong>{idea.promptQuestion}</strong>
                    <p className={styles.metaText}>
                      Draft answer angle: {idea.draftAnswerDirection}
                    </p>
                    <p className={styles.metaText}>
                      Assumptions: {idea.assumptions}
                    </p>
                    <div className={styles.filterActions}>
                      {idea.evidenceRefs.map((ref) => (
                        <button
                          key={ref.id}
                          type="button"
                          className="button"
                          onClick={() => onOpenRecord(ref.id, ref.revision)}
                        >
                          Open source &amp; revision ({ref.title}, r
                          {ref.revision})
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Isolated and unstructured Audience and Community records">
            <div className={styles.sectionHeading}>
              <h3>Isolated &amp; unstructured records</h3>
            </div>
            <div className={styles.splitColumns}>
              <div className={styles.bucketBox}>
                <h4>
                  Accepted without Q&amp;A schema (
                  {report.unstructuredAccepted.length})
                </h4>
                <PrivacySafeEvidenceList
                  items={report.unstructuredAccepted}
                  emptyMessage="No unstructured accepted records."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Unreviewed or rejected (
                  {report.isolated.unreviewedOrRejected.length})
                </h4>
                <PrivacySafeEvidenceList
                  items={report.isolated.unreviewedOrRejected}
                  emptyMessage="No unreviewed or rejected records."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Historical, stale or incomplete (
                  {report.isolated.historical.length +
                    report.isolated.staleOrIncomplete.length}
                  )
                </h4>
                <PrivacySafeEvidenceList
                  items={[
                    ...report.isolated.historical,
                    ...report.isolated.staleOrIncomplete,
                  ]}
                  emptyMessage="No historical or stale records."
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
