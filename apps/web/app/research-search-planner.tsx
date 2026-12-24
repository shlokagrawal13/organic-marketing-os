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
  EMPTY_SEARCH_PLANNER_FILTERS,
  SEARCH_INTENTS,
  buildSearchPlannerQueryString,
  type ResearchSearchPlannerFilters,
  type SearchIntentType,
  type SearchObservationItem,
  type SearchQueryPlanGroup,
} from "../../../packages/core/research-search-planner";
import {
  EMPTY_SEARCH_PLANNER_DRAFT,
  createInitialPlannerState,
  extractWorkspaceIdFromBase,
  isPlannerDraftDirty,
  loadSavedPlannerStateFromStorage,
  plannerScopeKey,
  plannerStorageKeyForScope,
  removePlannerDraftFromStorage,
  savePlannerDraftToStorage,
  type SearchPlannerDraftFields,
  type SearchPlannerWorkspaceState,
  type StoredPlannerDraftV2,
} from "../../../packages/core/research-planner-storage";
import {
  extractWorkspaceIdFromBase as extractSafeWorkspaceId,
  formatAppliedFiltersSummary,
  normalizeSearchPlannerFilters,
  parseAndValidateSearchPlanner,
  type AccessLossStatus,
} from "./research-intelligence-safety-helpers";
import {
  ResearchSourceReference,
  formatEnumLabel,
} from "./research-intelligence-shared";
import { useValidatedResearchIntelligenceReport } from "./use-research-intelligence-safety";
import styles from "./research-intelligence.module.css";
import safetyStyles from "./research-intelligence-safety.module.css";

export {
  EMPTY_SEARCH_PLANNER_DRAFT,
  createInitialPlannerState,
  extractWorkspaceIdFromBase,
  isPlannerDraftDirty,
  loadSavedPlannerStateFromStorage,
  plannerScopeKey,
  plannerStorageKeyForScope,
  removePlannerDraftFromStorage,
  savePlannerDraftToStorage,
  type SearchPlannerDraftFields,
  type SearchPlannerWorkspaceState,
  type StoredPlannerDraftV2,
};

function SearchObservationList({
  items,
  emptyMessage,
  onOpenRecord,
}: {
  items: SearchObservationItem[];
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
            <span className="pill">r{item.revision}</span>
          </div>
          <strong>{item.title}</strong>
          <p className={styles.metaText}>
            Query: {item.query ?? "Missing"} · Intent:{" "}
            {item.intent ? formatEnumLabel(item.intent) : "Missing"} · Observed:{" "}
            {item.observedDate ?? "Missing"}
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

export function ResearchSearchPlanner({
  base,
  viewerUserId,
  explorerDirty,
  plannerState,
  onPlannerStateChange,
  onVerifiedScope,
  onScopeUnauthorized,
  onOpenRecord,
}: {
  base: string;
  viewerUserId: string | null;
  explorerDirty: boolean;
  plannerState: SearchPlannerWorkspaceState;
  onPlannerStateChange: (next: SearchPlannerWorkspaceState) => void;
  onVerifiedScope: (serverUserId: string) => void;
  onScopeUnauthorized: (status: number) => void;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractSafeWorkspaceId(base);
  const [draftFilters, setDraftFilters] =
    useState<ResearchSearchPlannerFilters>(EMPTY_SEARCH_PLANNER_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchSearchPlannerFilters>(EMPTY_SEARCH_PLANNER_FILTERS);
  const [dateError, setDateError] = useState("");
  const [draftNotice, setDraftNotice] = useState("");

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBaseRef = useRef(base);
  const lastUserRef = useRef(viewerUserId);
  const onVerifiedScopeRef = useRef(onVerifiedScope);
  onVerifiedScopeRef.current = onVerifiedScope;
  const onScopeUnauthorizedRef = useRef(onScopeUnauthorized);
  onScopeUnauthorizedRef.current = onScopeUnauthorized;

  const intentId = useId();
  const queryId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();
  const targetQueryInputId = useId();
  const seoTitleInputId = useId();
  const metaDescInputId = useId();
  const outlineInputId = useId();

  useEffect(() => {
    if (lastBaseRef.current !== base || lastUserRef.current !== viewerUserId) {
      lastBaseRef.current = base;
      lastUserRef.current = viewerUserId;
      setDraftFilters(EMPTY_SEARCH_PLANNER_FILTERS);
      setAppliedFilters(EMPTY_SEARCH_PLANNER_FILTERS);
      setDateError("");
      setDraftNotice("");
    }
  }, [base, viewerUserId]);

  const requestUrl = `${base}/research/search-planner${buildSearchPlannerQueryString(
    appliedFilters,
  )}`;

  const parseReport = useCallback(
    (raw: unknown) =>
      parseAndValidateSearchPlanner(raw, expectedOrgId, appliedFilters),
    [appliedFilters, expectedOrgId],
  );

  const handleAccessLoss = useCallback((status: AccessLossStatus) => {
    setDraftNotice("");
    onScopeUnauthorizedRef.current(status);
  }, []);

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
    kind: "search_planner",
    parse: parseReport,
    onAccessLoss: handleAccessLoss,
    onManualRetrySettled: handleRetrySettled,
  });

  useEffect(() => {
    if (!loading && !error && report?.viewerUserId) {
      onVerifiedScopeRef.current(report.viewerUserId);
    }
  }, [loading, error, report]);

  const scopeVerified = Boolean(
    viewerUserId &&
    report &&
    report.viewerUserId === viewerUserId &&
    !error &&
    accessLossStatus === null,
  );
  const visiblePlannerState = scopeVerified
    ? plannerState
    : createInitialPlannerState();
  const plannerDirty = isPlannerDraftDirty(visiblePlannerState);

  function updateDraft(patch: Partial<SearchPlannerDraftFields>) {
    if (!scopeVerified) return;
    setDraftNotice("");
    onPlannerStateChange({
      ...visiblePlannerState,
      draft: {
        ...visiblePlannerState.draft,
        ...patch,
      },
    });
  }

  function saveWorkspaceDraft() {
    if (!scopeVerified || !viewerUserId || loading) {
      setDraftNotice(
        "Verify active workspace access and identity before saving a local draft.",
      );
      return;
    }
    const nowIso = new Date().toISOString();
    const cleanCopy: SearchPlannerDraftFields = {
      ...visiblePlannerState.draft,
      selectedFaqIds: [...visiblePlannerState.draft.selectedFaqIds],
    };
    if (savePlannerDraftToStorage(base, viewerUserId, cleanCopy, nowIso)) {
      onPlannerStateChange({
        draft: cleanCopy,
        saved: { ...cleanCopy, selectedFaqIds: [...cleanCopy.selectedFaqIds] },
        savedAt: nowIso,
      });
      setDraftNotice(
        `Saved workspace-isolated search plan draft locally at ${new Date(nowIso).toLocaleTimeString()}.`,
      );
    } else {
      setDraftNotice(
        "Unable to persist draft to browser storage in this context.",
      );
    }
  }

  function resetWorkspaceDraft() {
    if (!scopeVerified && !plannerDirty) return;
    if (
      plannerDirty &&
      !confirm("Discard unsaved search and answer planning draft changes?")
    ) {
      return;
    }
    removePlannerDraftFromStorage(base, viewerUserId);
    onPlannerStateChange(createInitialPlannerState());
    setDraftNotice("Workspace search planning draft cleared.");
  }

  function loadSuggestedSeed(group: SearchQueryPlanGroup) {
    const matchingFaqIds =
      report?.faqOpportunities
        .filter(
          (faq) =>
            faq.intent === group.intent &&
            faq.queryLabel.toLowerCase() === group.queryLabel.toLowerCase(),
        )
        .map((faq) => faq.id) ?? [];

    updateDraft({
      targetQuery: group.queryLabel,
      seoTitle: group.suggestedTitleSeed,
      metaDescription: group.suggestedDescriptionSeed,
      answerOutline: group.suggestedOutlinePoints.join("\n"),
      selectedFaqIds: matchingFaqIds,
      seedProvenanceNote: `Suggested seed assembled from stored SEARCH fields for "${group.queryLabel}" (${group.evidenceItems.length} reviewed records). Review and verify manually.`,
    });
    setDraftNotice(
      `Loaded labeled suggestion seed from stored SEARCH fields for "${group.queryLabel}". Edit before saving.`,
    );
  }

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
    const normalized = normalizeSearchPlannerFilters(draftFilters);
    const nextUrl = `${base}/research/search-planner${buildSearchPlannerQueryString(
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
    setDraftFilters(EMPTY_SEARCH_PLANNER_FILTERS);
    const resetUrl = `${base}/research/search-planner`;
    if (resetUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(EMPTY_SEARCH_PLANNER_FILTERS);
  }

  const titleLen = visiblePlannerState.draft.seoTitle.trim().length;
  const descLen = visiblePlannerState.draft.metaDescription.trim().length;
  const appliedSummary = formatAppliedFiltersSummary(appliedFilters);
  const canRetry = Boolean(error) && accessLossStatus === null;

  return (
    <section
      className={`panel ${styles.panelStack} ${safetyStyles.wrapSafe}`}
      aria-label="Search and answer planning"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={safetyStyles.focusHeading}
          >
            Search &amp; answer planning
          </h2>
          <p className={styles.metaText}>
            Organize reviewed SEARCH evidence into queries, intents,
            evidence-linked FAQs, answer outlines, and workspace-isolated SEO
            planning drafts.{" "}
            {explorerDirty
              ? "Unsaved Evidence explorer edits stay preserved on drill-down."
              : "Open any source observation to inspect its live revision."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh search planner
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={intentId}>
            Search intent
            <select
              id={intentId}
              value={draftFilters.intent}
              onChange={(event) =>
                setDraftFilters({
                  ...draftFilters,
                  intent: event.target.value as SearchIntentType | "",
                })
              }
            >
              <option value="">All intents</option>
              {SEARCH_INTENTS.map((intent) => (
                <option key={intent} value={intent}>
                  {formatEnumLabel(intent)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={queryId}>
            Query / keyword filter
            <input
              id={queryId}
              type="text"
              maxLength={200}
              placeholder="Filter stored queries"
              value={draftFilters.query}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, query: event.target.value })
              }
            />
          </label>
          <label htmlFor={marketId}>
            Search market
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
            Search language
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
            Apply search filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset search filters
          </button>
        </div>
      </form>

      {loading && <p role="status">Loading search &amp; answer planner…</p>}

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
              Retry search planner
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Planning boundary:</strong>{" "}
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
              <h3>Reviewed query groups</h3>
              <p className={styles.metricValue}>
                {report.summary.distinctQueryGroupCount}
              </p>
              <p className={styles.metaText}>
                From {report.summary.structuredObservationCount} structured
                SEARCH observations ({report.summary.distinctSourceCount}{" "}
                distinct sources)
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Evidence-linked FAQ opportunities</h3>
              <p className={styles.metricValue}>
                {report.summary.faqOpportunityCount}
              </p>
              <p className={styles.metaText}>
                Extracted strictly from stored question fields
              </p>
            </div>
            <div className={styles.metricCard}>
              <h3>Unstructured &amp; isolated</h3>
              <p className={styles.metricValue}>
                {report.summary.isolatedCount} isolated
              </p>
              <p className={styles.metaText}>
                Accepted without query/intent schema:{" "}
                {report.summary.unstructuredAcceptedCount}
              </p>
            </div>
          </div>

          <section aria-label="Search intent breakdown">
            <div className={styles.sectionHeading}>
              <h3>Intent coverage summary (saved records only)</h3>
            </div>
            <div className={styles.factsGrid}>
              {report.byIntent.map((row) => (
                <div key={row.intent}>
                  <dt>{formatEnumLabel(row.intent)}</dt>
                  <dd>
                    {row.observationCount} obs · {row.distinctQueryCount}{" "}
                    queries · {row.distinctSourceCount} sources
                  </dd>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Query and answer outline plans">
            <div className={styles.sectionHeading}>
              <h3>Query &amp; answer outline plans</h3>
            </div>
            {report.queryGroups.length === 0 ? (
              <p className={styles.metaText}>
                No accepted, current structured SEARCH observations matched
                these filters.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.queryGroups.map((group) => (
                  <li key={group.groupKey} className={styles.recordCard}>
                    <div className={styles.sectionHeading}>
                      <div>
                        <div className={styles.badgeRow}>
                          <span className="pill">
                            {group.intent
                              ? formatEnumLabel(group.intent)
                              : "Missing intent"}
                          </span>
                          <span className="pill">
                            {group.observationCount} obs ·{" "}
                            {group.distinctSourceCount} sources
                          </span>
                          <span className={styles.warningBadge}>
                            Suggested plan from stored fields (not ranking/AI
                            output)
                          </span>
                        </div>
                        <h4 style={{ margin: "0.4rem 0 0" }}>
                          {group.queryLabel}
                        </h4>
                      </div>
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => loadSuggestedSeed(group)}
                      >
                        Load suggested seed (labeled draft)
                      </button>
                    </div>

                    <p className={styles.metaText}>
                      Latest observed: {group.latestObservedDate ?? "Missing"} ·
                      Keywords: {group.keywords.join(", ") || "None"}
                    </p>
                    <p className={styles.metaText}>
                      Suggested SEO title seed (review required):{" "}
                      {group.suggestedTitleSeed}
                    </p>
                    <p className={styles.metaText}>
                      Suggested meta description seed (review required):{" "}
                      {group.suggestedDescriptionSeed}
                    </p>

                    <div className={styles.splitColumns}>
                      <div className={styles.bucketBox}>
                        <h4>Stored answer outline points</h4>
                        <ul className={styles.checklist}>
                          {group.suggestedOutlinePoints.map((pt, idx) => (
                            <li key={idx}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                      <div className={styles.bucketBox}>
                        <h4>Coverage checklist (from stored fields)</h4>
                        <ul className={styles.checklist}>
                          {group.coverageChecklist.map((chk) => (
                            <li key={chk.id}>
                              <strong>
                                {chk.satisfied ? "Complete" : "Missing"}:
                              </strong>{" "}
                              {chk.label} — {chk.detail}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className={styles.filterActions}>
                      {group.evidenceItems.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className="button"
                          onClick={() => onOpenRecord(ev.id, ev.revision)}
                        >
                          Open source &amp; revision ({ev.title}, r{ev.revision}
                          )
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Evidence-linked FAQ opportunities">
            <div className={styles.sectionHeading}>
              <h3>Evidence-linked FAQ opportunities</h3>
            </div>
            {report.faqOpportunities.length === 0 ? (
              <p className={styles.metaText}>
                No FAQ opportunities available from reviewed SEARCH records.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.faqOpportunities.map((faq) => {
                  const selected =
                    visiblePlannerState.draft.selectedFaqIds.includes(faq.id);
                  return (
                    <li key={faq.id} className={styles.recordCard}>
                      <div className={styles.badgeRow}>
                        <span className="pill">
                          {faq.intent
                            ? formatEnumLabel(faq.intent)
                            : "Unspecified"}
                        </span>
                        <span className="pill">
                          r{faq.revision} · {faq.observedDate ?? "Missing date"}
                        </span>
                        <span className={styles.warningBadge}>
                          {faq.suggestionLabel}
                        </span>
                      </div>
                      <strong>{faq.question}</strong>
                      <p className={styles.metaText}>
                        Query: {faq.queryLabel} · Angle:{" "}
                        {faq.answerAngle ?? "Missing"}
                      </p>
                      <p className={styles.metaText}>
                        Assumptions: {faq.assumptions ?? "Missing"} · Source:{" "}
                        <ResearchSourceReference
                          sourceUrl={faq.sourceUrl}
                          sourceLabel={faq.sourceLabel}
                        />
                      </p>
                      <div className={styles.filterActions}>
                        <label className="review-ack">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={(event) => {
                              const nextIds = event.target.checked
                                ? [
                                    ...visiblePlannerState.draft.selectedFaqIds,
                                    faq.id,
                                  ]
                                : visiblePlannerState.draft.selectedFaqIds.filter(
                                    (id) => id !== faq.id,
                                  );
                              updateDraft({ selectedFaqIds: nextIds });
                            }}
                          />
                          Include in workspace FAQ plan
                        </label>
                        <button
                          type="button"
                          className="button"
                          onClick={() =>
                            onOpenRecord(faq.recordId, faq.revision)
                          }
                        >
                          Open source &amp; revision
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-label="Workspace-isolated SEO and answer draft">
            <div className={styles.sectionHeading}>
              <div>
                <h3>Workspace-isolated SEO &amp; answer planning draft</h3>
                <p className={styles.metaText}>
                  Local manual planning draft scoped strictly to this workspace
                  and signed-in user. No AI generation or auto-publish is
                  triggered.
                </p>
              </div>
              {plannerDirty && (
                <span className={styles.warningBadge}>
                  Unsaved planning draft edits
                </span>
              )}
            </div>

            {draftNotice && (
              <div className="inline-notice" role="status">
                {draftNotice}
              </div>
            )}

            <div className={styles.draftArea}>
              {visiblePlannerState.draft.seedProvenanceNote && (
                <p className={styles.metaText}>
                  <strong>Seed provenance:</strong>{" "}
                  {visiblePlannerState.draft.seedProvenanceNote}
                </p>
              )}
              <label htmlFor={targetQueryInputId}>
                Planned target query
                <input
                  id={targetQueryInputId}
                  type="text"
                  maxLength={200}
                  value={visiblePlannerState.draft.targetQuery}
                  onChange={(event) =>
                    updateDraft({ targetQuery: event.target.value })
                  }
                />
              </label>
              <label htmlFor={seoTitleInputId}>
                SEO title draft ({titleLen} / 60 chars recommended)
                <input
                  id={seoTitleInputId}
                  type="text"
                  maxLength={120}
                  value={visiblePlannerState.draft.seoTitle}
                  onChange={(event) =>
                    updateDraft({ seoTitle: event.target.value })
                  }
                />
              </label>
              <label htmlFor={metaDescInputId}>
                Meta description draft ({descLen} / 160 chars recommended)
                <textarea
                  id={metaDescInputId}
                  rows={2}
                  maxLength={320}
                  value={visiblePlannerState.draft.metaDescription}
                  onChange={(event) =>
                    updateDraft({ metaDescription: event.target.value })
                  }
                />
              </label>
              <label htmlFor={outlineInputId}>
                Answer outline &amp; FAQ editorial notes
                <textarea
                  id={outlineInputId}
                  rows={4}
                  maxLength={2000}
                  value={visiblePlannerState.draft.answerOutline}
                  onChange={(event) =>
                    updateDraft({ answerOutline: event.target.value })
                  }
                />
              </label>

              <ul
                className={styles.checklist}
                aria-label="Draft planning checklist"
              >
                <li>
                  <strong>
                    {titleLen > 0 && titleLen <= 60 ? "Complete" : "Check"}:
                  </strong>{" "}
                  SEO title length ({titleLen} / 60 chars)
                </li>
                <li>
                  <strong>
                    {descLen > 0 && descLen <= 160 ? "Complete" : "Check"}:
                  </strong>{" "}
                  Meta description length ({descLen} / 160 chars)
                </li>
                <li>
                  <strong>
                    {visiblePlannerState.draft.answerOutline.trim()
                      ? "Complete"
                      : "Pending"}
                    :
                  </strong>{" "}
                  Answer outline &amp; structure populated manually
                </li>
                <li>
                  <strong>
                    {visiblePlannerState.draft.selectedFaqIds.length > 0
                      ? "Complete"
                      : "Pending"}
                    :
                  </strong>{" "}
                  {visiblePlannerState.draft.selectedFaqIds.length}{" "}
                  evidence-linked FAQ{" "}
                  {visiblePlannerState.draft.selectedFaqIds.length === 1
                    ? "item"
                    : "items"}{" "}
                  selected
                </li>
              </ul>

              <label className="review-ack">
                <input
                  type="checkbox"
                  checked={visiblePlannerState.draft.manualBoundaryConfirmed}
                  onChange={(event) =>
                    updateDraft({
                      manualBoundaryConfirmed: event.target.checked,
                    })
                  }
                />
                Manual editorial check: confirmed this plan uses only stored
                workspace evidence with zero invented search volume, rankings,
                or auto-publish actions.
              </label>

              <div className={styles.filterActions}>
                <button
                  type="button"
                  className="button primary"
                  onClick={saveWorkspaceDraft}
                >
                  Save workspace draft
                </button>
                <button
                  type="button"
                  className="button"
                  onClick={resetWorkspaceDraft}
                >
                  Reset planning draft
                </button>
                {visiblePlannerState.savedAt && (
                  <span className={styles.metaText}>
                    Last saved locally:{" "}
                    {new Date(visiblePlannerState.savedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          </section>

          <section aria-label="Isolated and unstructured SEARCH records">
            <div className={styles.sectionHeading}>
              <h3>Isolated &amp; unstructured SEARCH observations</h3>
            </div>
            <div className={styles.splitColumns}>
              <div className={styles.bucketBox}>
                <h4>
                  Accepted without SEARCH schema (
                  {report.unstructuredAccepted.length})
                </h4>
                <SearchObservationList
                  items={report.unstructuredAccepted}
                  emptyMessage="No unstructured accepted SEARCH records."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Unreviewed or rejected (
                  {report.isolated.unreviewedOrRejected.length})
                </h4>
                <SearchObservationList
                  items={report.isolated.unreviewedOrRejected}
                  emptyMessage="No unreviewed or rejected SEARCH records."
                  onOpenRecord={onOpenRecord}
                />
              </div>
              <div className={styles.bucketBox}>
                <h4>
                  Historical or stale/incomplete (
                  {report.isolated.historical.length +
                    report.isolated.staleOrIncomplete.length}
                  )
                </h4>
                <SearchObservationList
                  items={[
                    ...report.isolated.historical,
                    ...report.isolated.staleOrIncomplete,
                  ]}
                  emptyMessage="No historical or stale SEARCH records."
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
