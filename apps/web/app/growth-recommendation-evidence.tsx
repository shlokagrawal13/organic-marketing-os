"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { api as request } from "./api-client";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import {
  extractOrganizationIdFromBase,
  formatComparisonConclusionLabel,
  formatComparisonDelta,
  formatComparisonMetricValue,
  formatGrowthTimestamp,
  formatObservationProvenanceLabel,
  formatObservationValue,
  formatRecommendationStatusLabel,
  isAbortError,
  parseGrowthRecommendationEvidenceResponse,
  type GrowthRecommendationEvidenceResponse,
} from "./growth-helpers";

export default function GrowthRecommendationEvidence({
  api,
  base,
  experimentId,
  recommendationId,
  refreshKey,
  onClose,
}: {
  api: typeof request;
  base: string;
  experimentId: string;
  recommendationId: string;
  refreshKey: number;
  onClose: () => void;
}) {
  const [data, setData] = useState<GrowthRecommendationEvidenceResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const headingId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
  const loadedScopeRef = useRef("");
  const activeOrgId = extractOrganizationIdFromBase(base);

  const loadEvidence = useCallback(async () => {
    const scope = `${base}|${experimentId}|${recommendationId}`;
    scopeRef.current = scope;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++genRef.current;

    setLoading(true);
    setError("");
    try {
      const raw = await api(
        `${base}/growth/experiments/${experimentId}/recommendations/${recommendationId}/evidence`,
        "GET",
        undefined,
        controller.signal,
      );
      if (gen !== genRef.current || scopeRef.current !== scope) return;
      const parsed = parseGrowthRecommendationEvidenceResponse(raw, {
        organizationId: activeOrgId,
        experimentId,
        recommendationId,
      });
      loadedScopeRef.current = scope;
      setData(parsed);
    } catch (err) {
      if (isAbortError(err)) return;
      if (gen !== genRef.current || scopeRef.current !== scope) return;
      setError(toSafeGrowthError(err, "evidence").message);
      if (loadedScopeRef.current !== scope) {
        setData(null);
      }
    } finally {
      if (gen === genRef.current && scopeRef.current === scope) {
        setLoading(false);
      }
    }
  }, [activeOrgId, api, base, experimentId, recommendationId]);

  useEffect(() => {
    const scope = `${base}|${experimentId}|${recommendationId}`;
    if (loadedScopeRef.current !== scope) {
      setData(null);
    }
    setError("");
    void loadEvidence();
    return () => {
      abortRef.current?.abort();
    };
  }, [base, experimentId, loadEvidence, recommendationId, refreshKey]);

  return (
    <section
      id={`evidence-panel-${recommendationId}`}
      className={styles.evidencePanel}
      aria-labelledby={headingId}
      aria-busy={loading ? "true" : "false"}
    >
      <div className={styles.cardHeader}>
        <strong id={headingId}>
          Supporting evidence &amp; decision review
        </strong>
        <div className={styles.actionsGroup}>
          <button
            type="button"
            className="button secondary"
            disabled={loading}
            onClick={() => void loadEvidence()}
          >
            Refresh evidence
          </button>
          <button type="button" className="button secondary" onClick={onClose}>
            Close evidence
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{error}</span>
          </div>
          <div className={styles.actionsGroup}>
            <button
              type="button"
              className="button secondary"
              disabled={loading}
              onClick={() => void loadEvidence()}
            >
              Retry evidence
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Loading supporting evidence…
        </p>
      ) : data ? (
        <>
          <p className={styles.disclosureBanner} role="note">
            <strong>Link scope:</strong> {data.snapshotNotice}
          </p>

          {(data.dataChangedSinceReview ||
            data.observationsAddedAfterProposalCount > 0) && (
            <div className={styles.disclosureBanner} role="note">
              <strong>Evidence changed notice:</strong>{" "}
              {data.missingObservationIds.length > 0 && (
                <span>
                  {data.missingObservationIds.length} linked observation
                  record(s) are missing from this experiment.{" "}
                </span>
              )}
              {data.observationsAddedAfterDecisionCount !== null &&
                data.observationsAddedAfterDecisionCount > 0 && (
                  <span>
                    {data.observationsAddedAfterDecisionCount} experiment
                    observation(s) were recorded after the latest review
                    decision.{" "}
                  </span>
                )}
              {data.observationsAddedAfterDecisionCount === null &&
                data.observationsAddedAfterProposalCount > 0 && (
                  <span>
                    {data.observationsAddedAfterProposalCount} experiment
                    observation(s) were recorded after this recommendation was
                    proposed.
                  </span>
                )}
            </div>
          )}

          {data.missingObservationIds.length > 0 && (
            <div className={styles.evidenceCard}>
              <strong>Missing linked observation IDs</strong>
              <span className={styles.fieldHint}>
                {data.missingObservationIds.join(", ")}
              </span>
            </div>
          )}

          <div>
            <strong>
              Linked observations ({data.linkedObservations.length})
            </strong>
            {data.linkedObservations.length === 0 ? (
              <p className={styles.mutedText}>
                No currently persisted observation rows match this
                recommendation&apos;s linked IDs.
              </p>
            ) : (
              <div className={styles.evidenceGrid}>
                {data.linkedObservations.map((obs) => (
                  <div key={obs.id} className={styles.evidenceCard}>
                    <div className={styles.badgeRow}>
                      <strong>
                        {obs.variantLabel}
                        {obs.variantIsControl ? " (Control)" : ""}
                      </strong>
                      <span className={styles.provenanceBadge}>
                        {formatObservationProvenanceLabel(
                          obs.provenance,
                          obs.verified,
                        )}
                      </span>
                      {obs.addedAfterDecision && (
                        <span className={styles.controlBadge}>
                          Added after review decision
                        </span>
                      )}
                      {obs.isPartial && (
                        <span className={styles.statusBadge}>
                          Partial window
                        </span>
                      )}
                    </div>
                    <span>
                      {obs.metricKey}:{" "}
                      {formatObservationValue(obs, data.experiment.metricKind)}
                    </span>
                    <span className={styles.fieldHint}>
                      Sample n={obs.sampleSize} (min{" "}
                      {data.experiment.minimumSamplePerVariant} per variant)
                    </span>
                    <span className={styles.fieldHint}>
                      Source: {obs.sourceLabel}
                      {obs.sourceRef ? ` [${obs.sourceRef}]` : ""}
                    </span>
                    <span className={styles.fieldHint}>
                      Window: {formatGrowthTimestamp(obs.windowStart)} →{" "}
                      {formatGrowthTimestamp(obs.windowEnd)} · Observed:{" "}
                      {formatGrowthTimestamp(obs.observedAt)}
                    </span>
                    {obs.quality.notes.length > 0 && (
                      <span className={styles.fieldHint}>
                        Quality: {obs.quality.notes.join(" ")}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={styles.summaryBox}>
            <div className={styles.cardHeader}>
              <strong>
                Current experiment comparison context (
                {data.comparison.metricKey})
              </strong>
              <span className={styles.statusBadge}>
                {formatComparisonConclusionLabel(
                  data.comparison.conclusionStatus,
                )}
              </span>
            </div>
            <p className={styles.mutedText}>
              {data.insufficientDataExplanation}
            </p>
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th scope="col">Variant</th>
                    <th scope="col">Observed value</th>
                    <th scope="col">Sample</th>
                    <th scope="col">Delta vs Control</th>
                    <th scope="col">Provenance mix</th>
                  </tr>
                </thead>
                <tbody>
                  {data.comparison.variants.map((variant) => (
                    <tr key={variant.variantId}>
                      <td>
                        {variant.label}
                        {variant.isControl ? " (Control)" : ""}
                      </td>
                      <td>
                        {formatComparisonMetricValue(
                          variant.observedValue,
                          data.comparison.effectiveMetricKind,
                        )}
                      </td>
                      <td>{variant.sampleSize}</td>
                      <td>
                        {formatComparisonDelta(
                          variant,
                          data.comparison.effectiveMetricKind,
                        )}
                      </td>
                      <td>{variant.provenanceMix}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className={styles.evidenceCard}>
            <div className={styles.cardHeader}>
              <strong>Recorded governance decision</strong>
              <div className={styles.badgeRow}>
                <span className={styles.statusBadge}>
                  {formatRecommendationStatusLabel(data.decision.status)}
                </span>
                <span className={styles.statusBadge}>
                  rev {data.decision.revision}
                </span>
              </div>
            </div>
            <span className={styles.fieldHint}>
              Decision time:{" "}
              {data.decision.decidedAt
                ? formatGrowthTimestamp(data.decision.decidedAt)
                : "Not reviewed yet"}
            </span>
            {data.decision.decisionNote && (
              <span>
                <strong>Rationale:</strong> {data.decision.decisionNote}
              </span>
            )}
            {data.decision.overrideValue && (
              <span>
                <strong>Override guidance:</strong>{" "}
                {data.decision.overrideValue}
              </span>
            )}
            <span className={styles.fieldHint}>
              Brand Brain modified automatically: No (appliedToBrandBrain:
              false) · Prompts or publishing modified automatically: No
              (appliedToPromptsOrPublishing: false)
            </span>
          </div>
        </>
      ) : null}
    </section>
  );
}
