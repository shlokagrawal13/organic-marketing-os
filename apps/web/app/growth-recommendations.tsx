"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { api as request } from "./api-client";
import { createWriteTracker } from "./workspace-switch-guards";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import GrowthRecommendationEvidence from "./growth-recommendation-evidence";
import {
  DEFAULT_GROWTH_TAKE,
  GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
  GROWTH_RECOMMENDATION_TARGETS,
  GROWTH_RECOMMENDATION_TARGET_LABELS,
  canApproveGrowth,
  canRecordGrowthObservations,
  createInitialRecommendationDraft,
  formatGrowthTimestamp,
  formatObservationProvenanceLabel,
  formatObservationValue,
  formatRecommendationStatusLabel,
  getRecommendationReviewActions,
  isAbortError,
  targetRequiresBrandApproval,
  validateRecommendationDraft,
  type GrowthExperimentView,
  type GrowthObservationListResponse,
  type GrowthObservationView,
  type GrowthRecommendationDraft,
  type GrowthRecommendationListResponse,
  type GrowthRecommendationTarget,
  type GrowthRecommendationView,
} from "./growth-helpers";

export default function GrowthRecommendationsPanel({
  api,
  base,
  role,
  experiment,
  onRecommendationChanged,
  onWritePendingChange,
}: {
  api: typeof request;
  base: string;
  role: string;
  experiment: GrowthExperimentView;
  onRecommendationChanged: () => void | Promise<void>;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const canPropose = canRecordGrowthObservations(role);
  const canApprove = canApproveGrowth(role);
  const canProposeForStatus = [
    "ACTIVE",
    "PAUSED",
    "COMPLETED",
    "ARCHIVED",
  ].includes(experiment.status);

  const [recommendations, setRecommendations] = useState<
    GrowthRecommendationView[]
  >([]);
  const [observations, setObservations] = useState<GrowthObservationView[]>([]);
  const [observationsHasMore, setObservationsHasMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [cursorExpired, setCursorExpired] = useState(false);
  const [failedCursor, setFailedCursor] = useState<string | null>(null);
  const [separationNotice, setSeparationNotice] = useState(
    GROWTH_RECOMMENDATION_SEPARATION_NOTICE,
  );
  const [openEvidenceRecId, setOpenEvidenceRecId] = useState<string | null>(
    null,
  );
  const [evidenceRefreshKey, setEvidenceRefreshKey] = useState(0);

  const [draft, setDraft] = useState<GrowthRecommendationDraft>(
    createInitialRecommendationDraft,
  );
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionUncertain, setActionUncertain] = useState(false);
  const [actionNotice, setActionNotice] = useState("");

  // Per-recommendation review inputs keyed by recId
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [overrideValues, setOverrideValues] = useState<Record<string, string>>(
    {},
  );
  const [brandConfirmations, setBrandConfirmations] = useState<
    Record<string, boolean>
  >({});

  const headingId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
  const loadedScopeRef = useRef("");
  const submitLockRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const evidenceToggleRefs = useRef<Record<string, HTMLButtonElement | null>>(
    {},
  );
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }
  useEffect(() => {
    const tracker = writeTrackerRef.current;
    return () => {
      tracker?.clear();
    };
  }, [base, experiment.id]);

  const loadData = useCallback(
    async (cursor?: string | null) => {
      const scope = `${base}|${experiment.id}`;
      scopeRef.current = scope;
      const gen = ++genRef.current;

      if (!cursor) {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        setError("");
        setCursorExpired(false);
        setFailedCursor(null);
        try {
          const [recRes, obsRes] = await Promise.all([
            api(
              `${base}/growth/experiments/${experiment.id}/recommendations?take=${DEFAULT_GROWTH_TAKE}`,
              "GET",
              undefined,
              controller.signal,
            ) as Promise<GrowthRecommendationListResponse>,
            api(
              `${base}/growth/experiments/${experiment.id}/observations?take=50`,
              "GET",
              undefined,
              controller.signal,
            ) as Promise<GrowthObservationListResponse>,
          ]);
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          loadedScopeRef.current = scope;
          setRecommendations(recRes.items);
          setHasMore(Boolean(recRes.hasMore));
          setNextCursor(recRes.nextCursor ?? null);
          setFailedCursor(null);
          if (recRes.separationNotice) {
            setSeparationNotice(recRes.separationNotice);
          }
          setObservations(obsRes.items);
          setObservationsHasMore(Boolean(obsRes.hasMore));
        } catch (err) {
          if (isAbortError(err)) return;
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          setError(toSafeGrowthError(err, "recommendations").message);
          setFailedCursor(null);
          if (loadedScopeRef.current !== scope) {
            setRecommendations([]);
            setHasMore(false);
            setNextCursor(null);
          }
        } finally {
          if (gen === genRef.current && scopeRef.current === scope) {
            setLoading(false);
          }
        }
      } else {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setError("");
        setCursorExpired(false);
        setFailedCursor(null);
        try {
          const recRes = (await api(
            `${base}/growth/experiments/${experiment.id}/recommendations?cursor=${encodeURIComponent(cursor)}&take=${DEFAULT_GROWTH_TAKE}`,
            "GET",
            undefined,
            AbortSignal.timeout(15000),
          )) as GrowthRecommendationListResponse;
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          loadedScopeRef.current = scope;
          setRecommendations((curr) => {
            const seen = new Set(curr.map((r) => r.id));
            return [...curr, ...recRes.items.filter((r) => !seen.has(r.id))];
          });
          setHasMore(Boolean(recRes.hasMore));
          setNextCursor(recRes.nextCursor ?? null);
          setFailedCursor(null);
        } catch (err) {
          if (isAbortError(err)) return;
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          const safe = toSafeGrowthError(err, "recommendationsMore");
          if (safe.expiredCursor) {
            setCursorExpired(true);
            setFailedCursor(null);
            setHasMore(false);
            setNextCursor(null);
          } else {
            setFailedCursor(cursor);
          }
          setError(safe.message);
        } finally {
          loadingMoreRef.current = false;
          if (gen === genRef.current && scopeRef.current === scope) {
            setLoadingMore(false);
          }
        }
      }
    },
    [api, base, experiment.id],
  );

  useEffect(() => {
    submitLockRef.current = false;
    loadingMoreRef.current = false;
    loadedScopeRef.current = "";
    setRecommendations([]);
    setObservations([]);
    setObservationsHasMore(false);
    setHasMore(false);
    setNextCursor(null);
    setError("");
    setCursorExpired(false);
    setFailedCursor(null);
    setDraft(createInitialRecommendationDraft());
    setReviewNotes({});
    setOverrideValues({});
    setBrandConfirmations({});
    setOpenEvidenceRecId(null);
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [base, experiment.id, loadData]);

  function toggleObservationLink(obsId: string) {
    setDraft((prev) => {
      const exists = prev.linkedObservationIds.includes(obsId);
      return {
        ...prev,
        linkedObservationIds: exists
          ? prev.linkedObservationIds.filter((id) => id !== obsId)
          : [...prev.linkedObservationIds, obsId],
      };
    });
    setActionError("");
  }

  async function handlePropose(e: FormEvent) {
    e.preventDefault();
    if (
      !canPropose ||
      !canProposeForStatus ||
      submitting ||
      submitLockRef.current
    ) {
      return;
    }
    const validationErr = validateRecommendationDraft(draft);
    if (validationErr) {
      setActionError(validationErr);
      return;
    }

    const expectedScope = `${base}|${experiment.id}`;
    submitLockRef.current = true;
    const releaseWrite = writeTrackerRef.current!.begin();
    setSubmitting(true);
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    try {
      const requiresBrand =
        draft.requiresBrandApproval ||
        targetRequiresBrandApproval(draft.target);
      const created = (await api(
        `${base}/growth/experiments/${experiment.id}/recommendations`,
        "POST",
        {
          title: draft.title.trim(),
          target: draft.target,
          summary: draft.summary.trim(),
          proposedRule: draft.proposedRule.trim(),
          evidenceSummary: draft.evidenceSummary.trim(),
          linkedObservationIds: draft.linkedObservationIds,
          requiresBrandApproval: requiresBrand,
        },
        AbortSignal.timeout(15000),
      )) as GrowthRecommendationView;
      releaseWrite();
      if (scopeRef.current !== expectedScope) return;
      setDraft(createInitialRecommendationDraft());
      setActionNotice(
        `Proposed learning "${created.title}" kept separate from active Brand Brain rules.`,
      );
      setEvidenceRefreshKey((n) => n + 1);
      await loadData();
      await onRecommendationChanged();
    } catch (err) {
      if (scopeRef.current !== expectedScope) return;
      const safe = toSafeGrowthError(err, "recommendationPropose");
      setActionError(safe.message);
      setActionUncertain(safe.uncertainWrite);
      if (safe.conflict) {
        await loadData();
      }
    } finally {
      submitLockRef.current = false;
      releaseWrite();
      setSubmitting(false);
    }
  }

  async function handleReview(
    rec: GrowthRecommendationView,
    decision:
      "UNDER_REVIEW" | "ACCEPTED" | "REJECTED" | "OVERRIDDEN" | "SUPERSEDED",
  ) {
    if (!canApprove || submitting || submitLockRef.current) return;
    const note = (reviewNotes[rec.id] ?? "").trim();
    const overrideText = (overrideValues[rec.id] ?? "").trim();
    const confirmBrandChange = Boolean(brandConfirmations[rec.id]);

    if (!note) {
      setActionError(
        "Enter a review rationale note before submitting a decision.",
      );
      return;
    }
    if (decision === "OVERRIDDEN" && !overrideText) {
      setActionError(
        "Enter manual override guidance before selecting Override.",
      );
      return;
    }
    if (
      rec.requiresBrandApproval &&
      (decision === "ACCEPTED" || decision === "OVERRIDDEN") &&
      !confirmBrandChange
    ) {
      setActionError(
        "Check explicit brand-change approval before accepting or overriding a significant brand proposal.",
      );
      return;
    }

    const expectedScope = `${base}|${experiment.id}`;
    submitLockRef.current = true;
    const releaseReviewWrite = writeTrackerRef.current!.begin();
    setSubmitting(true);
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    try {
      const updated = (await api(
        `${base}/growth/experiments/${experiment.id}/recommendations/${rec.id}/review`,
        "POST",
        {
          expectedRevision: rec.revision,
          decision,
          decisionNote: note,
          overrideValue: decision === "OVERRIDDEN" ? overrideText : null,
          confirmBrandChange,
        },
        AbortSignal.timeout(15000),
      )) as GrowthRecommendationView;
      releaseReviewWrite();
      if (scopeRef.current !== expectedScope) return;
      setActionNotice(
        `Recommendation "${updated.title}" updated to ${formatRecommendationStatusLabel(updated.status)} (rev ${updated.revision}). Brand Brain and AI prompts remain unchanged.`,
      );
      setReviewNotes((prev) => ({ ...prev, [rec.id]: "" }));
      setOverrideValues((prev) => ({ ...prev, [rec.id]: "" }));
      setBrandConfirmations((prev) => ({ ...prev, [rec.id]: false }));
      setEvidenceRefreshKey((n) => n + 1);
      await loadData();
      await onRecommendationChanged();
    } catch (err) {
      if (scopeRef.current !== expectedScope) return;
      const safe = toSafeGrowthError(err, "recommendationReview");
      setActionError(safe.message);
      setActionUncertain(safe.uncertainWrite);
      if (safe.conflict) {
        await loadData();
      }
    } finally {
      submitLockRef.current = false;
      releaseReviewWrite();
      setSubmitting(false);
    }
  }

  const targetLocksBrandApproval = targetRequiresBrandApproval(draft.target);

  return (
    <section className={styles.growthRoot} aria-labelledby={headingId}>
      <h3 id={headingId} className="sr-only">
        Governed recommendations and proposed learnings
      </h3>

      <p className={styles.disclosureBanner} role="note">
        {separationNotice}
      </p>

      {actionError && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{actionError}</span>
          </div>
          {actionUncertain && (
            <div className={styles.actionsGroup}>
              <button
                type="button"
                className="button secondary"
                disabled={loading}
                onClick={() => {
                  setActionUncertain(false);
                  setActionError("");
                  void loadData(null);
                }}
              >
                Refresh recommendations
              </button>
            </div>
          )}
        </div>
      )}

      {actionNotice && (
        <div className="alert success" role="status">
          <span>{actionNotice}</span>
        </div>
      )}

      <fieldset className={styles.fieldsetBox}>
        <legend>Propose evidence-linked learning</legend>
        {!canPropose ? (
          <p className={styles.mutedText}>
            Only owners, admins, editors, creators, and analysts can propose
            growth recommendations.
          </p>
        ) : !canProposeForStatus ? (
          <p className={styles.mutedText}>
            Activate the experiment and record observations before proposing
            evidence-linked recommendations.
          </p>
        ) : observations.length === 0 ? (
          <p className={styles.mutedText}>
            No recorded observations exist for this experiment yet. Record
            observations in Results &amp; evidence first so recommendations
            remain linked to actual evidence.
          </p>
        ) : (
          <form onSubmit={handlePropose} className={styles.formGrid} noValidate>
            <label className={styles.fieldLabel}>
              <span>Recommendation title</span>
              <input
                type="text"
                value={draft.title}
                maxLength={160}
                placeholder="e.g., Test concise 30s pacing for tutorials"
                onChange={(e) =>
                  setDraft((p) => ({ ...p, title: e.target.value }))
                }
              />
            </label>

            <label className={styles.fieldLabel}>
              <span>Governance target</span>
              <select
                value={draft.target}
                onChange={(e) => {
                  const nextTarget = e.target
                    .value as GrowthRecommendationTarget;
                  setDraft((p) => ({
                    ...p,
                    target: nextTarget,
                    requiresBrandApproval: targetRequiresBrandApproval(
                      nextTarget,
                    )
                      ? true
                      : p.requiresBrandApproval,
                  }));
                }}
              >
                {GROWTH_RECOMMENDATION_TARGETS.map((target) => (
                  <option key={target} value={target}>
                    {GROWTH_RECOMMENDATION_TARGET_LABELS[target]}
                  </option>
                ))}
              </select>
            </label>

            <label className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <span>Recommendation summary</span>
              <textarea
                value={draft.summary}
                maxLength={1500}
                placeholder="Summarize what the experiment showed and why this recommendation is proposed."
                onChange={(e) =>
                  setDraft((p) => ({ ...p, summary: e.target.value }))
                }
              />
            </label>

            <label className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <span>
                Proposed learning / rule (kept separate from Brand Brain)
              </span>
              <textarea
                value={draft.proposedRule}
                maxLength={2000}
                placeholder="Describe the proposed playbook guidance without editing active Brand Brain rules."
                onChange={(e) =>
                  setDraft((p) => ({ ...p, proposedRule: e.target.value }))
                }
              />
            </label>

            <label className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <span>Evidence rationale</span>
              <textarea
                value={draft.evidenceSummary}
                maxLength={1500}
                placeholder="Cite sample counts, provenance (manual vs verified), and limitations."
                onChange={(e) =>
                  setDraft((p) => ({ ...p, evidenceSummary: e.target.value }))
                }
              />
            </label>

            <div className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <span>Link supporting observations (required)</span>
              {observationsHasMore && (
                <span className={styles.fieldHint}>
                  Showing newest 50 observations for proposal linking.
                </span>
              )}
              <div className={styles.historyList}>
                {observations.map((obs) => (
                  <label key={obs.id} className={styles.inlineControl}>
                    <input
                      type="checkbox"
                      checked={draft.linkedObservationIds.includes(obs.id)}
                      onChange={() => toggleObservationLink(obs.id)}
                    />
                    <span>
                      {obs.variantLabel} · {obs.metricKey}:{" "}
                      {formatObservationValue(obs, experiment.metricKind)} (
                      {formatObservationProvenanceLabel(
                        obs.provenance,
                        obs.verified,
                      )}
                      , {obs.sourceLabel})
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <label className={styles.inlineControl}>
                <input
                  type="checkbox"
                  checked={
                    targetLocksBrandApproval || draft.requiresBrandApproval
                  }
                  disabled={targetLocksBrandApproval}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      requiresBrandApproval: e.target.checked,
                    }))
                  }
                />
                <span>
                  Requires explicit Brand approval before marking accepted or
                  overridden (auto-required for Brand Brain &amp; Creative DNA
                  proposals)
                </span>
              </label>
            </div>

            <div className={`${styles.actionsGroup} ${styles.fullSpan}`}>
              <button type="submit" className="button" disabled={submitting}>
                {submitting ? "Submitting…" : "Propose recommendation"}
              </button>
            </div>
          </form>
        )}
      </fieldset>

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{error}</span>
          </div>
          <div className={styles.actionsGroup}>
            <button
              type="button"
              className="button secondary"
              disabled={loading || loadingMore}
              onClick={() => void loadData(cursorExpired ? null : failedCursor)}
            >
              {cursorExpired ? "Reload first page" : "Retry"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Loading recommendations…
        </p>
      ) : recommendations.length === 0 ? (
        <p className={styles.mutedText}>
          No recommendations proposed for this experiment yet.
        </p>
      ) : (
        <>
          <div className={styles.historyList}>
            {recommendations.map((rec) => {
              const actions = getRecommendationReviewActions(
                rec.status,
                canApprove,
              );
              return (
                <article key={rec.id} className={styles.variantCard}>
                  <div className={styles.cardHeader}>
                    <strong>{rec.title}</strong>
                    <div className={styles.badgeRow}>
                      <span className={styles.statusBadge}>
                        {formatRecommendationStatusLabel(rec.status)}
                      </span>
                      <span className={styles.typeBadge}>
                        {GROWTH_RECOMMENDATION_TARGET_LABELS[rec.target]}
                      </span>
                      {rec.requiresBrandApproval && (
                        <span className={styles.controlBadge}>
                          {rec.brandChangeApproved
                            ? "Brand change explicitly approved (separate from Brand Brain)"
                            : "Requires explicit Brand approval"}
                        </span>
                      )}
                      <span className={styles.statusBadge}>
                        rev {rec.revision}
                      </span>
                    </div>
                  </div>

                  <p className={styles.mutedText}>{rec.summary}</p>
                  <div>
                    <strong>Proposed separate learning:</strong>{" "}
                    <span>{rec.proposedRule}</span>
                  </div>
                  <div>
                    <strong>Evidence rationale:</strong>{" "}
                    <span className={styles.mutedText}>
                      {rec.evidenceSummary}
                    </span>
                  </div>
                  {rec.linkedObservations.length > 0 && (
                    <div className={styles.badgeRow}>
                      {rec.linkedObservations.map((obs) => (
                        <span key={obs.id} className={styles.provenanceBadge}>
                          {obs.variantLabel} ({obs.metricKey}:{" "}
                          {formatObservationValue(obs, experiment.metricKind)} ·{" "}
                          {formatObservationProvenanceLabel(
                            obs.provenance,
                            obs.verified,
                          )}
                          )
                        </span>
                      ))}
                    </div>
                  )}

                  {rec.overrideValue && (
                    <div className={styles.disclosureBanner}>
                      <strong>Manual override guidance:</strong>{" "}
                      {rec.overrideValue}
                    </div>
                  )}

                  {rec.decisionNote && (
                    <div className={styles.fieldHint}>
                      Latest review decision (
                      {formatGrowthTimestamp(rec.decidedAt)}):{" "}
                      {rec.decisionNote}
                    </div>
                  )}

                  <div className={styles.actionsGroup}>
                    <button
                      ref={(el) => {
                        evidenceToggleRefs.current[rec.id] = el;
                      }}
                      type="button"
                      className="button secondary"
                      aria-expanded={openEvidenceRecId === rec.id}
                      aria-controls={`evidence-panel-${rec.id}`}
                      onClick={() =>
                        setOpenEvidenceRecId((prev) =>
                          prev === rec.id ? null : rec.id,
                        )
                      }
                    >
                      {openEvidenceRecId === rec.id
                        ? "Hide supporting evidence"
                        : "Inspect supporting evidence"}
                    </button>
                  </div>

                  {openEvidenceRecId === rec.id && (
                    <GrowthRecommendationEvidence
                      api={api}
                      base={base}
                      experimentId={experiment.id}
                      recommendationId={rec.id}
                      refreshKey={evidenceRefreshKey}
                      onClose={() => {
                        setOpenEvidenceRecId(null);
                        requestAnimationFrame(() => {
                          evidenceToggleRefs.current[rec.id]?.focus();
                        });
                      }}
                    />
                  )}

                  {canApprove && actions.length > 0 ? (
                    <div className={styles.fieldsetBox}>
                      <label className={styles.fieldLabel}>
                        <span>Review decision rationale</span>
                        <input
                          type="text"
                          value={reviewNotes[rec.id] ?? ""}
                          maxLength={1500}
                          placeholder="Document rationale for accepting, rejecting, or overriding"
                          onChange={(e) =>
                            setReviewNotes((prev) => ({
                              ...prev,
                              [rec.id]: e.target.value,
                            }))
                          }
                        />
                      </label>

                      {actions.some((a) => a.decision === "OVERRIDDEN") && (
                        <label className={styles.fieldLabel}>
                          <span>
                            Manual override rule (required for Override)
                          </span>
                          <input
                            type="text"
                            value={overrideValues[rec.id] ?? ""}
                            maxLength={2000}
                            placeholder="Operator-specified replacement rule or caveat"
                            onChange={(e) =>
                              setOverrideValues((prev) => ({
                                ...prev,
                                [rec.id]: e.target.value,
                              }))
                            }
                          />
                        </label>
                      )}

                      {rec.requiresBrandApproval &&
                        (actions.some((a) => a.decision === "ACCEPTED") ||
                          actions.some((a) => a.decision === "OVERRIDDEN")) && (
                          <label className={styles.inlineControl}>
                            <input
                              type="checkbox"
                              checked={Boolean(brandConfirmations[rec.id])}
                              onChange={(e) =>
                                setBrandConfirmations((prev) => ({
                                  ...prev,
                                  [rec.id]: e.target.checked,
                                }))
                              }
                            />
                            <span>
                              Explicitly approve this significant brand change
                              proposal (Brand Brain &amp; AI prompts remain
                              separate and unmodified)
                            </span>
                          </label>
                        )}

                      <div className={styles.actionsGroup}>
                        {actions.map((act) => (
                          <button
                            key={act.decision}
                            type="button"
                            className={`button ${
                              act.decision === "REJECTED" ||
                              act.decision === "SUPERSEDED" ||
                              act.decision === "UNDER_REVIEW"
                                ? "secondary"
                                : ""
                            }`}
                            disabled={submitting}
                            onClick={() => void handleReview(rec, act.decision)}
                          >
                            {act.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : !canApprove && actions.length === 0 ? (
                    <span className={styles.fieldHint}>
                      Approver authority (Owner, Admin, or Editor) is required
                      to review or override recommendations.
                    </span>
                  ) : null}
                </article>
              );
            })}
          </div>

          {hasMore && (
            <button
              type="button"
              className="button secondary"
              disabled={loadingMore || !nextCursor}
              onClick={() => void loadData(nextCursor)}
            >
              {loadingMore ? "Loading…" : "Load more recommendations"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
