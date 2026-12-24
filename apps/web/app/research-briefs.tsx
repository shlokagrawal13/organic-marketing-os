"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import { researchCategories } from "../../../packages/core/research";
import {
  EMPTY_BRIEF_CANDIDATE_FILTERS,
  MAX_BRIEF_SELECTED_SOURCES,
  buildBriefCandidatesQueryString,
  type ResearchBriefCandidateFilters,
} from "../../../packages/core/research-brief";
import {
  BRIEF_DRAFT_FORMATS,
  briefDraftScopeKey,
  createInitialBriefDraftState,
  deleteBriefDraftFromStorage,
  isBriefDraftDirty,
  readBriefDraftFromStorage,
  writeBriefDraftToStorage,
  type ResearchBriefDraftState,
  type ResearchBriefFormat,
} from "../../../packages/core/research-brief-storage";
import {
  validateExplorerDateRange,
  type ResearchCategory,
} from "../../../packages/core/research-explorer";
import {
  briefDraftFingerprint,
  extractWorkspaceIdFromBase,
  formatAppliedFiltersSummary,
  getBriefInsightsErrorMessage,
  getBriefInsightsInvalidMessage,
  isAccessLossStatus,
  normalizeBriefCandidateFilters,
  parseAndValidateAssembledBrief,
  parseAndValidateBriefCandidates,
  type AccessLossStatus,
  type ScopedAssembledBriefResponse,
} from "./research-briefs-insights-helpers";
import {
  ResearchSourceReference,
  formatEnumLabel,
  isAbortError,
} from "./research-intelligence-shared";
import { useValidatedBriefInsightsReport } from "./use-research-briefs-insights";
import styles from "./research-intelligence.module.css";
import biStyles from "./research-briefs-insights.module.css";

export function loadSavedBriefDraftFromStorage(
  base: string,
  userId: string | null | undefined,
): ResearchBriefDraftState {
  if (typeof window === "undefined") return createInitialBriefDraftState();
  return readBriefDraftFromStorage(window.localStorage, base, userId);
}

export function saveBriefDraftToStorage(
  base: string,
  userId: string | null | undefined,
  draft: ResearchBriefDraftState,
): void {
  if (typeof window === "undefined") return;
  writeBriefDraftToStorage(window.localStorage, base, userId, draft);
}

export function removeBriefDraftFromStorage(
  base: string,
  userId: string | null | undefined,
): void {
  if (typeof window === "undefined") return;
  deleteBriefDraftFromStorage(window.localStorage, base, userId);
}

export function ResearchContentBriefs({
  base,
  viewerUserId,
  explorerDirty,
  canAssemble,
  briefDraft,
  onBriefDraftChange,
  onVerifiedScope,
  onScopeUnauthorized,
  onOpenRecord,
}: {
  base: string;
  viewerUserId: string | null;
  explorerDirty: boolean;
  canAssemble: boolean;
  briefDraft: ResearchBriefDraftState;
  onBriefDraftChange: (next: ResearchBriefDraftState) => void;
  onVerifiedScope: (serverUserId: string) => void;
  onScopeUnauthorized: (status: number) => void;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const activeScope = `${base}|${viewerUserId ?? ""}`;
  const currentDraftFingerprint = briefDraftFingerprint(briefDraft);

  const [draftFilters, setDraftFilters] =
    useState<ResearchBriefCandidateFilters>(EMPTY_BRIEF_CANDIDATE_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<ResearchBriefCandidateFilters>(EMPTY_BRIEF_CANDIDATE_FILTERS);
  const [dateError, setDateError] = useState("");
  const [assembleBusy, setAssembleBusy] = useState(false);
  const [assembleError, setAssembleError] = useState("");
  const [assembleNotice, setAssembleNotice] = useState("");
  const [assembledState, setAssembledState] = useState<{
    scope: string;
    fingerprint: string;
    brief: ScopedAssembledBriefResponse;
  } | null>(null);
  const [copyNotice, setCopyNotice] = useState("");

  const mountedRef = useRef(true);
  const assembleControllerRef = useRef<AbortController | null>(null);
  const assembleSeqRef = useRef(0);
  const assembleLockRef = useRef(false);
  const copySeqRef = useRef(0);
  const latestScopeRef = useRef(activeScope);
  latestScopeRef.current = activeScope;
  const latestDraftFingerprintRef = useRef(currentDraftFingerprint);
  latestDraftFingerprintRef.current = currentDraftFingerprint;
  const lastBaseRef = useRef(base);
  const lastUserRef = useRef(viewerUserId);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);

  const catId = useId();
  const marketFilterId = useId();
  const langFilterId = useId();
  const qId = useId();
  const fromId = useId();
  const toId = useId();
  const filterErrorId = useId();

  const topicId = useId();
  const formatId = useId();
  const audienceId = useId();
  const goalId = useId();
  const targetMarketId = useId();
  const targetLanguageId = useId();
  const angleId = useId();
  const ctaId = useId();

  const abortAssemble = useCallback(() => {
    assembleSeqRef.current += 1;
    copySeqRef.current += 1;
    assembleControllerRef.current?.abort();
    assembleControllerRef.current = null;
    assembleLockRef.current = false;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortAssemble();
    };
  }, [abortAssemble]);

  const requestUrl = `${base}/research/brief-candidates${buildBriefCandidatesQueryString(
    appliedFilters,
  )}`;

  const parseCandidates = useCallback(
    (raw: unknown) =>
      parseAndValidateBriefCandidates(raw, expectedOrgId, appliedFilters),
    [appliedFilters, expectedOrgId],
  );

  const handleCandidatesAccessLoss = useCallback(
    (status: AccessLossStatus) => {
      abortAssemble();
      setAssembleBusy(false);
      setAssembledState(null);
      setAssembleError("");
      setAssembleNotice("");
      setCopyNotice("");
      onScopeUnauthorized(status);
    },
    [abortAssemble, onScopeUnauthorized],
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
    data: validatedReport,
    loading,
    error,
    accessLossStatus,
    refresh,
    clearForAccessLoss,
  } = useValidatedBriefInsightsReport({
    url: requestUrl,
    kind: "brief_candidates",
    parse: parseCandidates,
    onAccessLoss: handleCandidatesAccessLoss,
    onManualRetrySettled: handleRetrySettled,
  });

  // Reset filters and stale assembled state cleanly on workspace or user switch
  useEffect(() => {
    if (lastBaseRef.current !== base || lastUserRef.current !== viewerUserId) {
      lastBaseRef.current = base;
      lastUserRef.current = viewerUserId;
      setDraftFilters(EMPTY_BRIEF_CANDIDATE_FILTERS);
      setAppliedFilters(EMPTY_BRIEF_CANDIDATE_FILTERS);
      setDateError("");
    }
    abortAssemble();
    setAssembleBusy(false);
    setAssembledState(null);
    setAssembleError("");
    setAssembleNotice("");
    setCopyNotice("");
    return () => {
      abortAssemble();
    };
  }, [abortAssemble, base, viewerUserId]);

  const userMismatch = Boolean(
    validatedReport &&
    validatedReport.viewerUserId &&
    viewerUserId &&
    validatedReport.viewerUserId !== viewerUserId,
  );
  const report = validatedReport && !userMismatch ? validatedReport : null;

  const serverVerifiedUserId =
    report && report.viewerUserId && report.viewerUserId === viewerUserId
      ? report.viewerUserId
      : null;

  useEffect(() => {
    if (validatedReport?.viewerUserId) {
      onVerifiedScope(validatedReport.viewerUserId);
    }
  }, [onVerifiedScope, validatedReport?.viewerUserId]);

  // Clear copy notice whenever draft edits invalidate the previously assembled output
  const activeAssembledBrief =
    assembledState &&
    assembledState.scope === activeScope &&
    assembledState.fingerprint === currentDraftFingerprint &&
    accessLossStatus === null &&
    !userMismatch
      ? assembledState.brief
      : null;

  useEffect(() => {
    if (
      assembledState &&
      (assembledState.scope !== activeScope ||
        assembledState.fingerprint !== currentDraftFingerprint)
    ) {
      copySeqRef.current += 1;
      setAssembledState(null);
      setCopyNotice("");
    }
  }, [activeScope, assembledState, currentDraftFingerprint]);

  function persistDraft(next: ResearchBriefDraftState) {
    onBriefDraftChange(next);
    if (serverVerifiedUserId) {
      saveBriefDraftToStorage(base, serverVerifiedUserId, next);
    }
  }

  function toggleSource(id: string) {
    const exists = briefDraft.selectedSourceIds.includes(id);
    if (
      !exists &&
      briefDraft.selectedSourceIds.length >= MAX_BRIEF_SELECTED_SOURCES
    ) {
      setAssembleError(
        `Select at most ${MAX_BRIEF_SELECTED_SOURCES} citations per content brief.`,
      );
      return;
    }
    setAssembleError("");
    setAssembleNotice("");
    const nextIds = exists
      ? briefDraft.selectedSourceIds.filter((item) => item !== id)
      : [...briefDraft.selectedSourceIds, id];
    persistDraft({ ...briefDraft, selectedSourceIds: nextIds });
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
    const normalized = normalizeBriefCandidateFilters(draftFilters);
    const nextUrl = `${base}/research/brief-candidates${buildBriefCandidatesQueryString(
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
    setDraftFilters(EMPTY_BRIEF_CANDIDATE_FILTERS);
    const resetUrl = `${base}/research/brief-candidates`;
    if (resetUrl === requestUrl) {
      refresh({ fromRetryButton: false });
      return;
    }
    setAppliedFilters(EMPTY_BRIEF_CANDIDATE_FILTERS);
  }

  async function handleAssemble(event: FormEvent) {
    event.preventDefault();
    if (
      assembleLockRef.current ||
      !canAssemble ||
      accessLossStatus !== null ||
      userMismatch
    ) {
      return;
    }
    setAssembleError("");
    setAssembleNotice("");
    setCopyNotice("");
    if (!briefDraft.topic.trim()) {
      setAssembleError("Enter a brief topic before assembling.");
      return;
    }
    if (!briefDraft.selectedSourceIds.length) {
      setAssembleError(
        "Select at least one accepted, current research citation.",
      );
      return;
    }

    const expectedRevisions: Record<string, number> = {};
    if (report) {
      for (const candidate of report.eligibleCandidates) {
        if (briefDraft.selectedSourceIds.includes(candidate.id)) {
          expectedRevisions[candidate.id] = candidate.revision;
        }
      }
    }

    const submittedScope = activeScope;
    const submittedFingerprint = currentDraftFingerprint;
    const submittedFormat = briefDraft.format;
    const submittedSourceIds = [...briefDraft.selectedSourceIds];

    assembleControllerRef.current?.abort();
    const controller = new AbortController();
    assembleControllerRef.current = controller;
    assembleLockRef.current = true;
    const seq = ++assembleSeqRef.current;
    setAssembleBusy(true);
    setAssembledState(null);

    try {
      const raw = await api(
        `${base}/research/brief-assemble`,
        "POST",
        {
          topic: briefDraft.topic,
          format: submittedFormat,
          targetAudience: briefDraft.targetAudience,
          goal: briefDraft.goal,
          market: briefDraft.market,
          language: briefDraft.language,
          keyAngle: briefDraft.keyAngle,
          callToAction: briefDraft.callToAction,
          selectedSourceIds: submittedSourceIds,
          ...(Object.keys(expectedRevisions).length > 0
            ? { expectedRevisions }
            : {}),
        },
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        seq !== assembleSeqRef.current ||
        latestScopeRef.current !== submittedScope
      ) {
        return;
      }
      if (latestDraftFingerprintRef.current !== submittedFingerprint) {
        setAssembleNotice(
          "Brief draft changed while assembling. Review your edits and assemble again.",
        );
        return;
      }
      let validated: ScopedAssembledBriefResponse;
      try {
        validated = parseAndValidateAssembledBrief(raw, expectedOrgId, {
          ...briefDraft,
          format: submittedFormat,
          selectedSourceIds: submittedSourceIds,
          expectedRevisions,
        });
      } catch {
        setAssembleError(getBriefInsightsInvalidMessage("brief_assemble"));
        return;
      }
      setAssembledState({
        scope: submittedScope,
        fingerprint: submittedFingerprint,
        brief: validated,
      });
    } catch (err) {
      if (
        !mountedRef.current ||
        isAbortError(err) ||
        controller.signal.aborted ||
        seq !== assembleSeqRef.current ||
        latestScopeRef.current !== submittedScope
      ) {
        return;
      }
      const status = (err as { status?: unknown })?.status;
      if (isAccessLossStatus(status)) {
        setAssembledState(null);
        setCopyNotice("");
        clearForAccessLoss(status);
        onScopeUnauthorized(status);
        setAssembleError(
          getBriefInsightsErrorMessage("brief_assemble", status),
        );
        return;
      }
      setAssembleError(getBriefInsightsErrorMessage("brief_assemble", status));
    } finally {
      if (assembleControllerRef.current === controller) {
        assembleControllerRef.current = null;
        assembleLockRef.current = false;
        if (mountedRef.current) {
          setAssembleBusy(false);
        }
      }
    }
  }

  function clearDraft() {
    abortAssemble();
    setAssembleBusy(false);
    const empty = createInitialBriefDraftState();
    onBriefDraftChange(empty);
    if (serverVerifiedUserId) {
      removeBriefDraftFromStorage(base, serverVerifiedUserId);
    }
    setAssembledState(null);
    setAssembleError("");
    setAssembleNotice("");
    setCopyNotice("");
  }

  async function copyMarkdown() {
    if (!activeAssembledBrief) return;
    const expectedScope = activeScope;
    const expectedFingerprint = currentDraftFingerprint;
    const copySeq = ++copySeqRef.current;
    const markdown = activeAssembledBrief.markdown;
    try {
      await navigator.clipboard.writeText(markdown);
      if (
        !mountedRef.current ||
        copySeq !== copySeqRef.current ||
        latestScopeRef.current !== expectedScope ||
        latestDraftFingerprintRef.current !== expectedFingerprint
      ) {
        return;
      }
      setCopyNotice("Copied citation-backed brief Markdown to clipboard.");
    } catch {
      if (
        !mountedRef.current ||
        copySeq !== copySeqRef.current ||
        latestScopeRef.current !== expectedScope ||
        latestDraftFingerprintRef.current !== expectedFingerprint
      ) {
        return;
      }
      setCopyNotice(
        "Clipboard access unavailable; copy the Markdown block directly below.",
      );
    }
  }

  const activeScopeNotice = serverVerifiedUserId
    ? `Draft isolated locally to ${briefDraftScopeKey(base, serverVerifiedUserId)}`
    : "Verifying user session before enabling local brief draft storage";

  const appliedSummary = formatAppliedFiltersSummary(appliedFilters);
  const canRetryCandidates = Boolean(error) && accessLossStatus === null;

  return (
    <section
      className={`panel ${styles.panelStack} ${biStyles.wrapSafe}`}
      aria-label="Research-to-content brief preparation"
      aria-busy={loading || assembleBusy}
    >
      <div className={styles.sectionHeading}>
        <div>
          <h2 ref={headingRef} tabIndex={-1} className={biStyles.focusHeading}>
            Content brief preparation
          </h2>
          <p className={styles.metaText}>
            Select verified, current observations and assemble a citation-pinned
            content brief with counter-signals and coverage gaps intact.{" "}
            {explorerDirty
              ? "Opening an underlying record preserves unsaved Explorer edits via read-only preview."
              : "Open any candidate to inspect its exact source and revision."}
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => refresh({ fromRetryButton: false })}
        >
          Refresh brief candidates
        </button>
      </div>

      <form className={styles.filterBox} onSubmit={applyFilters} noValidate>
        <div className={styles.filterGrid}>
          <label htmlFor={catId}>
            Candidate category
            <select
              id={catId}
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

          <label htmlFor={qId}>
            Filter keyword
            <input
              id={qId}
              type="text"
              maxLength={160}
              placeholder="Search titles or insights"
              value={draftFilters.q}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, q: event.target.value })
              }
            />
          </label>

          <label htmlFor={marketFilterId}>
            Candidate market
            <input
              id={marketFilterId}
              type="text"
              maxLength={100}
              placeholder="Any market"
              value={draftFilters.market}
              onChange={(event) =>
                setDraftFilters({ ...draftFilters, market: event.target.value })
              }
            />
          </label>

          <label htmlFor={langFilterId}>
            Candidate language
            <input
              id={langFilterId}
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
              aria-describedby={dateError ? filterErrorId : undefined}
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
              aria-describedby={dateError ? filterErrorId : undefined}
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
          <div id={filterErrorId} className="alert error" role="alert">
            {dateError}
          </div>
        )}

        <p className={`${styles.metaText} ${biStyles.appliedFilters}`}>
          <strong>Applied filters:</strong> {appliedSummary}
        </p>

        <div className={styles.filterActions}>
          <button type="submit" className="button primary">
            Apply brief filters
          </button>
          <button type="button" className="button" onClick={resetFilters}>
            Reset brief filters
          </button>
        </div>
      </form>

      {loading && (
        <p role="status">Loading verified content brief candidates…</p>
      )}

      {error && (
        <div className={biStyles.errorRow}>
          <div className="alert error" role="alert">
            {error}
          </div>
          {canRetryCandidates && (
            <button
              ref={retryBtnRef}
              type="button"
              className="button"
              onClick={() => refresh({ fromRetryButton: true })}
            >
              Retry brief candidates
            </button>
          )}
        </div>
      )}

      {report && (
        <>
          <div className={styles.noticeCard}>
            <p style={{ margin: "0 0 0.45rem" }}>
              <strong>Brief grounding policy:</strong>{" "}
              {report.briefPolicyNotice}
            </p>
            <p className={styles.metaText}>
              {report.coverage.scopeLabel} · {activeScopeNotice}
            </p>
            <div className={styles.badgeRow} style={{ marginTop: "0.55rem" }}>
              {isBriefDraftDirty(briefDraft) && (
                <span className={styles.warningBadge}>
                  Brief composer draft ({briefDraft.selectedSourceIds.length}{" "}
                  citations selected)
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

          <section aria-label="Eligible brief sources">
            <div className={styles.sectionHeading}>
              <h3>
                Eligible research citations ({report.eligibleCandidates.length})
              </h3>
            </div>
            {report.eligibleCandidates.length === 0 ? (
              <p className={styles.metaText}>
                No accepted, current (&lt;30 days) records with valid HTTPS
                provenance matched these filters.
              </p>
            ) : (
              <ul className={styles.recordList}>
                {report.eligibleCandidates.map((item) => {
                  const checked = briefDraft.selectedSourceIds.includes(
                    item.id,
                  );
                  return (
                    <li key={item.id} className={styles.recordCard}>
                      <div className={styles.badgeRow}>
                        <span className="pill">
                          {formatEnumLabel(item.confidenceTier)} (
                          {item.qualityScore}/100)
                        </span>
                        <span className="pill">
                          {formatEnumLabel(item.category)}
                        </span>
                        <span className="pill">r{item.revision}</span>
                        {item.observedDate && (
                          <span className="pill">
                            Observed {item.observedDate}
                          </span>
                        )}
                      </div>

                      <label className={biStyles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSource(item.id)}
                          aria-label={`Cite in brief: ${item.title}`}
                        />
                        <span>{item.title}</span>
                      </label>

                      <p className={styles.metaText}>{item.summaryExcerpt}</p>
                      {item.suggestedAngle && (
                        <p className={styles.metaText}>
                          <strong>Suggested angle:</strong>{" "}
                          {item.suggestedAngle}
                        </p>
                      )}
                      <p className={styles.metaText}>
                        Source:{" "}
                        <ResearchSourceReference
                          sourceUrl={item.sourceUrl}
                          sourceLabel={item.sourceLabel}
                          fallback="Verified HTTPS source"
                        />
                      </p>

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
                  );
                })}
              </ul>
            )}
          </section>

          {report.excludedRecords.length > 0 && (
            <section aria-label="Excluded records">
              <div className={styles.sectionHeading}>
                <h3>
                  Ineligible records excluded from brief selection (
                  {report.excludedRecords.length})
                </h3>
              </div>
              <ul className={styles.checklist}>
                {report.excludedRecords.map((excl) => (
                  <li key={excl.id}>
                    <strong>{excl.title}</strong> (
                    {formatEnumLabel(excl.category)} · r{excl.revision} ·{" "}
                    {formatEnumLabel(excl.reviewStatus)} ·{" "}
                    {formatEnumLabel(excl.freshness)}) — {excl.exclusionReason}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <form
        className={styles.draftArea}
        onSubmit={(e) => void handleAssemble(e)}
        noValidate
        aria-label="Content brief composer"
      >
        <div className={styles.sectionHeading}>
          <h3>Content brief composer</h3>
          <span className="pill">
            {briefDraft.selectedSourceIds.length} sources selected
          </span>
        </div>

        {!canAssemble && (
          <p className={styles.metaText}>
            Read-only role: brief server assembly requires a contributor or
            analyst role.
          </p>
        )}

        <div className={styles.filterGrid}>
          <label htmlFor={topicId}>
            Brief topic
            <input
              id={topicId}
              type="text"
              maxLength={160}
              placeholder="e.g. Zero-click search citation guide"
              value={briefDraft.topic}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({ ...briefDraft, topic: event.target.value });
              }}
            />
          </label>

          <label htmlFor={formatId}>
            Target format
            <select
              id={formatId}
              value={briefDraft.format}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({
                  ...briefDraft,
                  format: event.target.value as ResearchBriefFormat,
                });
              }}
            >
              {BRIEF_DRAFT_FORMATS.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {formatEnumLabel(fmt)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={audienceId}>
            Target audience
            <input
              id={audienceId}
              type="text"
              maxLength={200}
              placeholder="e.g. Content leads and reviewers"
              value={briefDraft.targetAudience}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({
                  ...briefDraft,
                  targetAudience: event.target.value,
                });
              }}
            />
          </label>

          <label htmlFor={goalId}>
            Brief goal
            <input
              id={goalId}
              type="text"
              maxLength={300}
              placeholder="What decision or action this piece enables"
              value={briefDraft.goal}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({ ...briefDraft, goal: event.target.value });
              }}
            />
          </label>

          <label htmlFor={targetMarketId}>
            Target market
            <input
              id={targetMarketId}
              type="text"
              maxLength={100}
              placeholder="e.g. US"
              value={briefDraft.market}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({ ...briefDraft, market: event.target.value });
              }}
            />
          </label>

          <label htmlFor={targetLanguageId}>
            Target language
            <input
              id={targetLanguageId}
              type="text"
              maxLength={80}
              placeholder="e.g. English"
              value={briefDraft.language}
              onChange={(event) => {
                setAssembleNotice("");
                persistDraft({ ...briefDraft, language: event.target.value });
              }}
            />
          </label>
        </div>

        <label htmlFor={angleId}>
          Key editorial angle
          <textarea
            id={angleId}
            rows={2}
            maxLength={500}
            placeholder="Summarize the central evidence-backed thesis"
            value={briefDraft.keyAngle}
            onChange={(event) => {
              setAssembleNotice("");
              persistDraft({ ...briefDraft, keyAngle: event.target.value });
            }}
          />
        </label>

        <label htmlFor={ctaId}>
          Call to action
          <input
            id={ctaId}
            type="text"
            maxLength={200}
            placeholder="e.g. Review the citation audit checklist"
            value={briefDraft.callToAction}
            onChange={(event) => {
              setAssembleNotice("");
              persistDraft({ ...briefDraft, callToAction: event.target.value });
            }}
          />
        </label>

        {assembleNotice && (
          <p className={styles.metaText} role="status">
            {assembleNotice}
          </p>
        )}

        {assembleError && (
          <div className="alert error" role="alert">
            {assembleError}
          </div>
        )}

        <div className={styles.filterActions}>
          <button
            type="submit"
            className="button primary"
            disabled={
              assembleBusy ||
              !canAssemble ||
              accessLossStatus !== null ||
              userMismatch
            }
          >
            {assembleBusy ? "Assembling brief…" : "Assemble verified brief"}
          </button>
          <button type="button" className="button" onClick={clearDraft}>
            Clear brief draft
          </button>
        </div>
      </form>

      {activeAssembledBrief && (
        <section
          className={styles.bucketBox}
          aria-label="Assembled brief output"
        >
          <div className={styles.sectionHeading}>
            <h3>
              Assembled brief: {activeAssembledBrief.topic} (
              {formatEnumLabel(activeAssembledBrief.format)})
            </h3>
            <button
              type="button"
              className="button"
              onClick={() => void copyMarkdown()}
            >
              Copy brief Markdown
            </button>
          </div>
          {copyNotice && (
            <p className={styles.metaText} role="status">
              {copyNotice}
            </p>
          )}
          <p className={styles.metaText}>
            {activeAssembledBrief.briefBoundaryNotice}
          </p>

          <h4>
            Grounded talking points ({activeAssembledBrief.talkingPoints.length}
            )
          </h4>
          <ul className={styles.checklist}>
            {activeAssembledBrief.talkingPoints.map((tp) => (
              <li key={`${tp.sourceId}:r${tp.revision}`}>
                <strong>
                  [{formatEnumLabel(tp.category)} · r{tp.revision}]
                </strong>{" "}
                {tp.point} ({tp.sourceLabel})
              </li>
            ))}
          </ul>

          {activeAssembledBrief.counterSignalsAndAssumptions.length > 0 && (
            <>
              <h4 style={{ marginTop: "0.85rem" }}>
                Counter-signals &amp; assumptions
              </h4>
              <ul className={styles.checklist}>
                {activeAssembledBrief.counterSignalsAndAssumptions.map(
                  (note, idx) => (
                    <li key={idx}>{note}</li>
                  ),
                )}
              </ul>
            </>
          )}

          {activeAssembledBrief.missingCoverageCategories.length > 0 && (
            <p className={styles.metaText} style={{ marginTop: "0.65rem" }}>
              <strong>Categories not covered in this brief:</strong>{" "}
              {activeAssembledBrief.missingCoverageCategories
                .map((cat) => formatEnumLabel(cat))
                .join(", ")}
            </p>
          )}

          <h4 style={{ marginTop: "0.85rem" }}>Exportable Markdown brief</h4>
          <pre className={biStyles.preWrap}>
            {activeAssembledBrief.markdown}
          </pre>
        </section>
      )}
    </section>
  );
}
