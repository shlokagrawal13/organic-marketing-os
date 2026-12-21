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
import styles from "./growth-workspace.module.css";
import {
  DEFAULT_GROWTH_TAKE,
  buildGrowthObservationsQueryString,
  buildObservationPayloadFromDraft,
  canRecordGrowthObservations,
  createInitialObservationDraft,
  formatGrowthTimestamp,
  formatObservationProvenanceLabel,
  formatObservationValue,
  isAbortError,
  validateObservationDraft,
  type GrowthExperimentView,
  type GrowthInternalSourcesResponse,
  type GrowthObservationDraft,
  type GrowthObservationListResponse,
  type GrowthObservationView,
  type GrowthObservationsSummary,
} from "./growth-helpers";

export default function GrowthObservationsPanel({
  api,
  base,
  role,
  experiment,
  onObservationRecorded,
  onWritePendingChange,
}: {
  api: typeof request;
  base: string;
  role: string;
  experiment: GrowthExperimentView;
  onObservationRecorded: () => void | Promise<void>;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const canRecord = canRecordGrowthObservations(role);
  const recordableStatus = ["ACTIVE", "PAUSED", "COMPLETED"].includes(
    experiment.status,
  );

  const [variantFilter, setVariantFilter] = useState("");
  const [provenanceFilter, setProvenanceFilter] = useState("");

  const [items, setItems] = useState<GrowthObservationView[]>([]);
  const [summary, setSummary] = useState<GrowthObservationsSummary | null>(
    null,
  );
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const [internalSources, setInternalSources] =
    useState<GrowthInternalSourcesResponse | null>(null);
  const [draft, setDraft] = useState<GrowthObservationDraft>(() =>
    createInitialObservationDraft(experiment),
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitNotice, setSubmitNotice] = useState("");

  const variantFilterId = useId();
  const provenanceFilterId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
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

  const loadObservations = useCallback(
    async (cursor?: string | null) => {
      const scope = `${base}|${experiment.id}|${variantFilter}|${provenanceFilter}`;
      scopeRef.current = scope;
      const gen = ++genRef.current;

      if (!cursor) {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        setError("");
        try {
          const qs = buildGrowthObservationsQueryString({
            variantId: variantFilter || undefined,
            provenance: provenanceFilter || undefined,
            take: DEFAULT_GROWTH_TAKE,
          });
          const res = (await api(
            `${base}/growth/experiments/${experiment.id}/observations${qs}`,
            "GET",
            undefined,
            controller.signal,
          )) as GrowthObservationListResponse;
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          setItems(res.items);
          setSummary(res.summary);
          setHasMore(Boolean(res.hasMore));
          setNextCursor(res.nextCursor ?? null);
        } catch (err) {
          if (isAbortError(err)) return;
          if (gen !== genRef.current) return;
          setError((err as Error).message);
          setItems([]);
          setSummary(null);
          setHasMore(false);
          setNextCursor(null);
        } finally {
          if (gen === genRef.current) setLoading(false);
        }
      } else {
        setLoadingMore(true);
        setError("");
        try {
          const qs = buildGrowthObservationsQueryString({
            variantId: variantFilter || undefined,
            provenance: provenanceFilter || undefined,
            cursor,
            take: DEFAULT_GROWTH_TAKE,
          });
          const res = (await api(
            `${base}/growth/experiments/${experiment.id}/observations${qs}`,
            "GET",
            undefined,
            AbortSignal.timeout(15000),
          )) as GrowthObservationListResponse;
          if (gen !== genRef.current || scopeRef.current !== scope) return;
          setItems((curr) => {
            const seen = new Set(curr.map((o) => o.id));
            return [...curr, ...res.items.filter((o) => !seen.has(o.id))];
          });
          setSummary(res.summary);
          setHasMore(Boolean(res.hasMore));
          setNextCursor(res.nextCursor ?? null);
        } catch (err) {
          if (isAbortError(err)) return;
          setError((err as Error).message);
        } finally {
          if (gen === genRef.current) setLoadingMore(false);
        }
      }
    },
    [api, base, experiment.id, provenanceFilter, variantFilter],
  );

  useEffect(() => {
    setItems([]);
    setSummary(null);
    setHasMore(false);
    setNextCursor(null);
    setError("");
    setDraft(createInitialObservationDraft(experiment));
    setSubmitError("");
    setSubmitNotice("");
  }, [experiment.id]);

  useEffect(() => {
    void loadObservations();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadObservations]);

  useEffect(() => {
    let cancelled = false;
    api(
      `${base}/growth/internal-sources`,
      "GET",
      undefined,
      AbortSignal.timeout(10000),
    )
      .then((res) => {
        if (!cancelled) setInternalSources(res);
      })
      .catch(() => {
        // Optional internal source options degrade gracefully.
      });
    return () => {
      cancelled = true;
    };
  }, [api, base]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canRecord || !recordableStatus || submitting) return;
    const validationError = validateObservationDraft(draft, experiment);
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    const releaseWrite = writeTrackerRef.current!.begin();
    setSubmitting(true);
    setSubmitError("");
    setSubmitNotice("");
    try {
      const payload = buildObservationPayloadFromDraft(draft, experiment);
      await api(
        `${base}/growth/experiments/${experiment.id}/observations`,
        "POST",
        payload,
        AbortSignal.timeout(15000),
      );
      releaseWrite();
      setSubmitNotice(
        `Recorded ${
          draft.provenance === "VERIFIED_INTERNAL"
            ? "source-linked (counts unverified)"
            : "manual (unverified)"
        } observation.`,
      );
      setDraft((prev) => ({
        ...prev,
        numerator: "",
        denominator: "",
        value: "",
        sampleSize: "",
        notes: "",
      }));
      await loadObservations();
      await onObservationRecorded();
    } catch (err) {
      setSubmitError((err as Error).message);
    } finally {
      releaseWrite();
      setSubmitting(false);
    }
  }

  const metricChoices = [
    experiment.primaryMetric,
    ...experiment.secondaryMetrics,
  ];
  const usingRatioInputs =
    (draft.metricKey === experiment.primaryMetric &&
      experiment.metricKind === "RATIO") ||
    Boolean(draft.numerator.trim()) ||
    Boolean(draft.denominator.trim());

  const allInternalCandidates = [
    ...(internalSources?.confirmedPublications ?? []),
    ...(internalSources?.succeededRenders ?? []),
    ...(internalSources?.contentItems ?? []),
  ];

  return (
    <div className={styles.growthRoot}>
      <p className={styles.disclosureBanner} role="note">
        Distinguish observation provenance: <strong>Manual</strong> observations
        reflect operator-entered checks; <strong>Source-linked internal</strong>{" "}
        records confirm workspace publication attempts, succeeded renders, or
        content items for source identity, while operator-entered counts stay
        measurement-unverified until independent analytics attribution is wired.
      </p>

      {summary && (
        <div
          className={styles.badgeRow}
          role="region"
          aria-label="Evidence coverage summary"
        >
          <span className={styles.statusBadge}>
            Total observations: {summary.totalCount}
          </span>
          <span className={styles.statusBadge}>
            Verified metrics: {summary.verifiedInternalCount}
          </span>
          <span className={styles.statusBadge}>
            Source-linked (unverified counts):{" "}
            {summary.sourceLinkedUnverifiedCount ?? 0}
          </span>
          <span className={styles.statusBadge}>
            Manual (unverified): {summary.manualCount}
          </span>
          <span className={styles.statusBadge}>
            Insufficient or partial: {summary.insufficientOrPartialCount}
          </span>
          {summary.missingPrimaryVariants.length > 0 && (
            <span className={styles.controlBadge}>
              Missing primary metric data:{" "}
              {summary.missingPrimaryVariants.map((v) => v.label).join(", ")}
            </span>
          )}
        </div>
      )}

      <fieldset className={styles.fieldsetBox}>
        <legend>Record observation evidence</legend>
        {!canRecord ? (
          <p className={styles.mutedText}>
            Observation recording is restricted to workspace owners, admins,
            editors, creators, and analysts.
          </p>
        ) : !recordableStatus ? (
          <p className={styles.mutedText}>
            Activate this experiment before recording observations (current
            status: {experiment.status}). Archived or canceled experiments are
            read-only.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className={styles.formGrid} noValidate>
            {submitError && (
              <div className={`alert error ${styles.fullSpan}`} role="alert">
                <span>{submitError}</span>
              </div>
            )}
            {submitNotice && (
              <div className={`alert success ${styles.fullSpan}`} role="status">
                <span>{submitNotice}</span>
              </div>
            )}

            <label className={styles.fieldLabel}>
              <span>Variant</span>
              <select
                value={draft.variantId}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, variantId: e.target.value }))
                }
              >
                {experiment.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({v.key})
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.fieldLabel}>
              <span>Metric</span>
              <select
                value={draft.metricKey}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, metricKey: e.target.value }))
                }
              >
                {metricChoices.map((m) => (
                  <option key={m} value={m}>
                    {m}
                    {m === experiment.primaryMetric
                      ? " (primary)"
                      : " (secondary)"}
                  </option>
                ))}
              </select>
            </label>

            <label className={styles.fieldLabel}>
              <span>Provenance</span>
              <select
                value={draft.provenance}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    provenance: e.target.value as
                      "MANUAL" | "VERIFIED_INTERNAL",
                    sourceRef: e.target.value === "MANUAL" ? "" : p.sourceRef,
                  }))
                }
              >
                <option value="MANUAL">Manual observation (unverified)</option>
                <option value="VERIFIED_INTERNAL">
                  Source-linked internal workspace record (counts unverified)
                </option>
              </select>
            </label>

            <label className={styles.fieldLabel}>
              <span>Source identity / label</span>
              <input
                type="text"
                value={draft.sourceLabel}
                maxLength={200}
                placeholder="e.g., Creator studio CSV snapshot or Internal render check"
                onChange={(e) =>
                  setDraft((p) => ({ ...p, sourceLabel: e.target.value }))
                }
              />
            </label>

            {draft.provenance === "VERIFIED_INTERNAL" && (
              <label className={`${styles.fieldLabel} ${styles.fullSpan}`}>
                <span>Verified internal reference</span>
                <select
                  value={draft.sourceRef}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, sourceRef: e.target.value }))
                  }
                >
                  <option value="">Select verified workspace entity…</option>
                  {allInternalCandidates.map((cand) => (
                    <option key={cand.ref} value={cand.ref}>
                      {cand.label} [{cand.ref}]
                    </option>
                  ))}
                </select>
                {allInternalCandidates.length === 0 && (
                  <span className={styles.fieldHint}>
                    No confirmed publications, succeeded renders, or content
                    records exist yet in this workspace.
                  </span>
                )}
              </label>
            )}

            {usingRatioInputs ? (
              <>
                <label className={styles.fieldLabel}>
                  <span>Numerator count (events / holds / clicks)</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.numerator}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, numerator: e.target.value }))
                    }
                  />
                </label>
                <label className={styles.fieldLabel}>
                  <span>Denominator count (sample impressions / views)</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.denominator}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, denominator: e.target.value }))
                    }
                  />
                </label>
              </>
            ) : (
              <>
                <label className={styles.fieldLabel}>
                  <span>Observed value</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={draft.value}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, value: e.target.value }))
                    }
                  />
                </label>
                <label className={styles.fieldLabel}>
                  <span>Sample size</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.sampleSize}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, sampleSize: e.target.value }))
                    }
                  />
                </label>
              </>
            )}

            <label className={styles.fieldLabel}>
              <span>Measurement window start (UTC)</span>
              <input
                type="datetime-local"
                value={draft.windowStartLocal}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, windowStartLocal: e.target.value }))
                }
              />
            </label>

            <label className={styles.fieldLabel}>
              <span>Measurement window end (UTC)</span>
              <input
                type="datetime-local"
                value={draft.windowEndLocal}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, windowEndLocal: e.target.value }))
                }
              />
            </label>

            <label className={styles.fieldLabel}>
              <span>Observed at (UTC)</span>
              <input
                type="datetime-local"
                value={draft.observedAtLocal}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, observedAtLocal: e.target.value }))
                }
              />
            </label>

            <div className={styles.fieldLabel}>
              <span>Reporting completeness</span>
              <label className={styles.inlineControl}>
                <input
                  type="checkbox"
                  checked={draft.isPartial}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, isPartial: e.target.checked }))
                  }
                />
                <span>Mark observation as partial or incomplete window</span>
              </label>
            </div>

            <label className={`${styles.fieldLabel} ${styles.fullSpan}`}>
              <span>Evidence notes (optional)</span>
              <input
                type="text"
                value={draft.notes}
                maxLength={1500}
                placeholder="Context on data collection conditions or caveats"
                onChange={(e) =>
                  setDraft((p) => ({ ...p, notes: e.target.value }))
                }
              />
            </label>

            <div className={`${styles.actionsGroup} ${styles.fullSpan}`}>
              <button type="submit" className="button" disabled={submitting}>
                {submitting ? "Recording…" : "Record observation"}
              </button>
            </div>
          </form>
        )}
      </fieldset>

      <div
        className={styles.toolbar}
        role="region"
        aria-label="Observation evidence filters"
      >
        <div className={styles.filtersGroup}>
          <label className={styles.fieldLabel} htmlFor={variantFilterId}>
            <span>Filter by variant</span>
            <select
              id={variantFilterId}
              value={variantFilter}
              onChange={(e) => setVariantFilter(e.target.value)}
            >
              <option value="">All variants</option>
              {experiment.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.fieldLabel} htmlFor={provenanceFilterId}>
            <span>Filter by provenance</span>
            <select
              id={provenanceFilterId}
              value={provenanceFilter}
              onChange={(e) => setProvenanceFilter(e.target.value)}
            >
              <option value="">All provenances</option>
              <option value="VERIFIED_INTERNAL">Verified internal</option>
              <option value="MANUAL">Manual (unverified)</option>
            </select>
          </label>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={loading}
          onClick={() => void loadObservations()}
        >
          Refresh evidence
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="button secondary"
            onClick={() => void loadObservations()}
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Loading observations…
        </p>
      ) : items.length === 0 ? (
        <p className={styles.mutedText}>
          No observations recorded yet matching the selected filters.
        </p>
      ) : (
        <>
          <div className={styles.tableWrap}>
            <table className={styles.dataTable}>
              <caption className="sr-only">
                Recorded experiment observations and provenance metadata
              </caption>
              <thead>
                <tr>
                  <th scope="col">Variant</th>
                  <th scope="col">Metric</th>
                  <th scope="col">Value / Sample</th>
                  <th scope="col">Provenance</th>
                  <th scope="col">Data quality</th>
                  <th scope="col">Source</th>
                  <th scope="col">Window &amp; Observed (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {items.map((obs) => (
                  <tr key={obs.id}>
                    <td>
                      <strong>{obs.variantLabel}</strong>
                      {obs.variantIsControl ? " (Control)" : ""}
                    </td>
                    <td>{obs.metricKey}</td>
                    <td>
                      {formatObservationValue(obs, experiment.metricKind)}
                    </td>
                    <td>
                      <span className={styles.provenanceBadge}>
                        {formatObservationProvenanceLabel(
                          obs.provenance,
                          obs.verified,
                        )}
                      </span>
                    </td>
                    <td>
                      <span className={styles.statusBadge}>
                        {obs.quality.qualityStatus}
                      </span>
                      {obs.quality.notes.length > 0 && (
                        <div className={styles.fieldHint}>
                          {obs.quality.notes[0]}
                        </div>
                      )}
                    </td>
                    <td>
                      <div>{obs.sourceLabel}</div>
                      {obs.sourceRef && (
                        <div className={styles.fieldHint}>{obs.sourceRef}</div>
                      )}
                    </td>
                    <td>
                      <div>
                        {formatGrowthTimestamp(obs.windowStart)} →{" "}
                        {formatGrowthTimestamp(obs.windowEnd)}
                      </div>
                      <div className={styles.fieldHint}>
                        Observed: {formatGrowthTimestamp(obs.observedAt)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMore && (
            <button
              type="button"
              className="button secondary"
              disabled={loadingMore || !nextCursor}
              onClick={() => void loadObservations(nextCursor)}
            >
              {loadingMore ? "Loading…" : "Load more observations"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
