"use client";

import { FormEvent, useEffect, useId, useState } from "react";
import { validateExplorerDateRange } from "../../../packages/core/research-explorer";
import {
  EMPTY_SEARCH_PLANNER_FILTERS,
  SEARCH_INTENTS,
  buildSearchPlannerQueryString,
  type ResearchSearchPlannerFilters,
  type ResearchSearchPlannerResponse,
  type SearchIntentType,
  type SearchObservationItem,
  type SearchQueryPlanGroup,
} from "../../../packages/core/research-search-planner";
import {
  ResearchSourceReference,
  formatEnumLabel,
  useWorkspaceReport,
} from "./research-intelligence-shared";
import styles from "./research-intelligence.module.css";

export interface SearchPlannerDraftFields {
  targetQuery: string;
  seoTitle: string;
  metaDescription: string;
  answerOutline: string;
  selectedFaqIds: string[];
  manualBoundaryConfirmed: boolean;
  seedProvenanceNote: string;
}

export interface SearchPlannerWorkspaceState {
  draft: SearchPlannerDraftFields;
  saved: SearchPlannerDraftFields;
  savedAt: string | null;
}

export const EMPTY_SEARCH_PLANNER_DRAFT: SearchPlannerDraftFields = {
  targetQuery: "",
  seoTitle: "",
  metaDescription: "",
  answerOutline: "",
  selectedFaqIds: [],
  manualBoundaryConfirmed: false,
  seedProvenanceNote: "",
};

export function createInitialPlannerState(): SearchPlannerWorkspaceState {
  return {
    draft: { ...EMPTY_SEARCH_PLANNER_DRAFT, selectedFaqIds: [] },
    saved: { ...EMPTY_SEARCH_PLANNER_DRAFT, selectedFaqIds: [] },
    savedAt: null,
  };
}

export function isPlannerDraftDirty(
  state: SearchPlannerWorkspaceState | undefined,
): boolean {
  if (!state) return false;
  return JSON.stringify(state.draft) !== JSON.stringify(state.saved);
}

export function plannerStorageKeyForBase(base: string): string {
  const match = base.match(/\/workspaces\/([^/?#]+)/);
  const workspaceId = match?.[1] ?? base.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `mos.research.searchPlannerDraft.v1.${workspaceId}`;
}

export function loadSavedPlannerStateFromStorage(
  base: string,
): SearchPlannerWorkspaceState {
  const initial = createInitialPlannerState();
  if (typeof window === "undefined") return initial;
  try {
    const raw = window.localStorage.getItem(plannerStorageKeyForBase(base));
    if (!raw) return initial;
    const parsed = JSON.parse(raw) as {
      saved?: Partial<SearchPlannerDraftFields>;
      savedAt?: string;
    };
    if (!parsed || typeof parsed !== "object" || !parsed.saved) return initial;
    const saved: SearchPlannerDraftFields = {
      targetQuery:
        typeof parsed.saved.targetQuery === "string"
          ? parsed.saved.targetQuery
          : "",
      seoTitle:
        typeof parsed.saved.seoTitle === "string" ? parsed.saved.seoTitle : "",
      metaDescription:
        typeof parsed.saved.metaDescription === "string"
          ? parsed.saved.metaDescription
          : "",
      answerOutline:
        typeof parsed.saved.answerOutline === "string"
          ? parsed.saved.answerOutline
          : "",
      selectedFaqIds: Array.isArray(parsed.saved.selectedFaqIds)
        ? parsed.saved.selectedFaqIds.filter(
            (id): id is string => typeof id === "string",
          )
        : [],
      manualBoundaryConfirmed: Boolean(parsed.saved.manualBoundaryConfirmed),
      seedProvenanceNote:
        typeof parsed.saved.seedProvenanceNote === "string"
          ? parsed.saved.seedProvenanceNote
          : "",
    };
    return {
      draft: { ...saved, selectedFaqIds: [...saved.selectedFaqIds] },
      saved,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
    };
  } catch {
    return initial;
  }
}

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
  explorerDirty,
  plannerState,
  onPlannerStateChange,
  onOpenRecord,
}: {
  base: string;
  explorerDirty: boolean;
  plannerState: SearchPlannerWorkspaceState;
  onPlannerStateChange: (next: SearchPlannerWorkspaceState) => void;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const [draftFilters, setDraftFilters] =
    useState<ResearchSearchPlannerFilters>(EMPTY_SEARCH_PLANNER_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchSearchPlannerFilters>(EMPTY_SEARCH_PLANNER_FILTERS);
  const [dateError, setDateError] = useState("");
  const [draftNotice, setDraftNotice] = useState("");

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

  const requestUrl = `${base}/research/search-planner${buildSearchPlannerQueryString(
    appliedFilters,
  )}`;
  const {
    data: report,
    loading,
    error,
    refresh,
  } = useWorkspaceReport<ResearchSearchPlannerResponse>(requestUrl);

  const plannerDirty = isPlannerDraftDirty(plannerState);
  const storageKey = plannerStorageKeyForBase(base);

  useEffect(() => {
    setDraftNotice("");
  }, [base]);

  function updateDraft(patch: Partial<SearchPlannerDraftFields>) {
    setDraftNotice("");
    onPlannerStateChange({
      ...plannerState,
      draft: {
        ...plannerState.draft,
        ...patch,
      },
    });
  }

  function saveWorkspaceDraft() {
    const nowIso = new Date().toISOString();
    const cleanCopy: SearchPlannerDraftFields = {
      ...plannerState.draft,
      selectedFaqIds: [...plannerState.draft.selectedFaqIds],
    };
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ saved: cleanCopy, savedAt: nowIso }),
      );
      onPlannerStateChange({
        draft: cleanCopy,
        saved: { ...cleanCopy, selectedFaqIds: [...cleanCopy.selectedFaqIds] },
        savedAt: nowIso,
      });
      setDraftNotice(
        `Saved workspace-isolated search plan draft locally at ${new Date(nowIso).toLocaleTimeString()}.`,
      );
    } catch {
      setDraftNotice(
        "Unable to persist draft to browser storage in this context.",
      );
    }
  }

  function resetWorkspaceDraft() {
    if (
      plannerDirty &&
      !confirm("Discard unsaved search and answer planning draft changes?")
    ) {
      return;
    }
    try {
      window.localStorage.removeItem(storageKey);
    } catch {}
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
    const normalized: ResearchSearchPlannerFilters = {
      intent: draftFilters.intent,
      query: draftFilters.query.trim(),
      market: draftFilters.market.trim(),
      language: draftFilters.language.trim(),
      observedFrom: draftFilters.observedFrom.trim(),
      observedTo: draftFilters.observedTo.trim(),
    };
    const nextUrl = `${base}/research/search-planner${buildSearchPlannerQueryString(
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
    setDraftFilters(EMPTY_SEARCH_PLANNER_FILTERS);
    const resetUrl = `${base}/research/search-planner`;
    if (resetUrl === requestUrl) {
      refresh();
      return;
    }
    setAppliedFilters(EMPTY_SEARCH_PLANNER_FILTERS);
  }

  const titleLen = plannerState.draft.seoTitle.trim().length;
  const descLen = plannerState.draft.metaDescription.trim().length;

  return (
    <section
      className={`panel ${styles.panelStack}`}
      aria-label="Search and answer planning"
      aria-busy={loading}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2>Search &amp; answer planning</h2>
          <p className={styles.metaText}>
            Organize reviewed SEARCH evidence into queries, intents,
            evidence-linked FAQs, answer outlines, and workspace-isolated SEO
            planning drafts.{" "}
            {explorerDirty
              ? "Unsaved Evidence explorer edits stay preserved on drill-down."
              : "Open any source observation to inspect its live revision."}
          </p>
        </div>
        <button type="button" className="button" onClick={refresh}>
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
        <div className="alert error" role="alert">
          <p>{error}</p>
          <button type="button" className="button" onClick={refresh}>
            Retry search planner
          </button>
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
                  const selected = plannerState.draft.selectedFaqIds.includes(
                    faq.id,
                  );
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
                                ? [...plannerState.draft.selectedFaqIds, faq.id]
                                : plannerState.draft.selectedFaqIds.filter(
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
                  Local manual planning draft scoped strictly to this workspace.
                  No AI generation or auto-publish is triggered.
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
              {plannerState.draft.seedProvenanceNote && (
                <p className={styles.metaText}>
                  <strong>Seed provenance:</strong>{" "}
                  {plannerState.draft.seedProvenanceNote}
                </p>
              )}
              <label htmlFor={targetQueryInputId}>
                Planned target query
                <input
                  id={targetQueryInputId}
                  type="text"
                  maxLength={200}
                  value={plannerState.draft.targetQuery}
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
                  value={plannerState.draft.seoTitle}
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
                  value={plannerState.draft.metaDescription}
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
                  value={plannerState.draft.answerOutline}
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
                    {plannerState.draft.answerOutline.trim()
                      ? "Complete"
                      : "Pending"}
                    :
                  </strong>{" "}
                  Answer outline &amp; structure populated manually
                </li>
                <li>
                  <strong>
                    {plannerState.draft.selectedFaqIds.length > 0
                      ? "Complete"
                      : "Pending"}
                    :
                  </strong>{" "}
                  {plannerState.draft.selectedFaqIds.length} evidence-linked FAQ{" "}
                  {plannerState.draft.selectedFaqIds.length === 1
                    ? "item"
                    : "items"}{" "}
                  selected
                </li>
              </ul>

              <label className="review-ack">
                <input
                  type="checkbox"
                  checked={plannerState.draft.manualBoundaryConfirmed}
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
                {plannerState.savedAt && (
                  <span className={styles.metaText}>
                    Last saved locally:{" "}
                    {new Date(plannerState.savedAt).toLocaleString()}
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
