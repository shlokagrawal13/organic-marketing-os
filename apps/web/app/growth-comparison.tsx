"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { api as request } from "./api-client";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import {
  computeChartBarPercent,
  formatComparisonConclusionLabel,
  formatComparisonDelta,
  formatComparisonMetricValue,
  isAbortError,
  type GrowthComparisonApiResponse,
  type GrowthComparisonReport,
  type GrowthExperimentView,
} from "./growth-helpers";

export default function GrowthComparisonPanel({
  api,
  base,
  experiment,
}: {
  api: typeof request;
  base: string;
  experiment: GrowthExperimentView;
}) {
  const [selectedMetric, setSelectedMetric] = useState(
    experiment.primaryMetric,
  );
  const [comparison, setComparison] = useState<GrowthComparisonReport | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const metricSelectId = useId();
  const chartHeadingId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
  const loadedScopeRef = useRef("");

  useEffect(() => {
    loadedScopeRef.current = "";
    setComparison(null);
    setError("");
    setSelectedMetric(experiment.primaryMetric);
  }, [base, experiment.id, experiment.primaryMetric]);

  const loadComparison = useCallback(async () => {
    const scope = `${base}|${experiment.id}|${selectedMetric}`;
    scopeRef.current = scope;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++genRef.current;

    setLoading(true);
    setError("");
    try {
      const qs = `?metricKey=${encodeURIComponent(selectedMetric)}`;
      const res = (await api(
        `${base}/growth/experiments/${experiment.id}/comparison${qs}`,
        "GET",
        undefined,
        controller.signal,
      )) as GrowthComparisonApiResponse;
      if (gen !== genRef.current || scopeRef.current !== scope) return;
      loadedScopeRef.current = scope;
      setComparison(res.comparison);
    } catch (err) {
      if (isAbortError(err)) return;
      if (gen !== genRef.current || scopeRef.current !== scope) return;
      setError(toSafeGrowthError(err, "comparison").message);
      if (loadedScopeRef.current !== scope) {
        setComparison(null);
      }
    } finally {
      if (gen === genRef.current && scopeRef.current === scope) {
        setLoading(false);
      }
    }
  }, [api, base, experiment.id, selectedMetric]);

  useEffect(() => {
    void loadComparison();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadComparison]);

  const metricChoices = [
    experiment.primaryMetric,
    ...experiment.secondaryMetrics,
  ];
  const maxObserved = comparison
    ? Math.max(
        0,
        ...comparison.variants.map((v) =>
          v.observedValue !== null && Number.isFinite(v.observedValue)
            ? v.observedValue
            : 0,
        ),
      )
    : 0;

  return (
    <div className={styles.growthRoot}>
      <div
        className={styles.toolbar}
        role="region"
        aria-label="Comparison controls"
      >
        <div className={styles.filtersGroup}>
          <label className={styles.fieldLabel} htmlFor={metricSelectId}>
            <span>Compared metric</span>
            <select
              id={metricSelectId}
              value={selectedMetric}
              onChange={(e) => setSelectedMetric(e.target.value)}
            >
              {metricChoices.map((metric) => (
                <option key={metric} value={metric}>
                  {metric}
                  {metric === experiment.primaryMetric
                    ? " (Primary)"
                    : " (Secondary)"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={loading}
          onClick={() => void loadComparison()}
        >
          Refresh comparison
        </button>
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
              onClick={() => void loadComparison()}
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Evaluating comparison metrics…
        </p>
      ) : !comparison ? (
        <p className={styles.mutedText}>
          Comparison data is unavailable right now.
        </p>
      ) : (
        <>
          <section
            className={styles.summaryBox}
            aria-label="Statistical conclusion and methodology"
          >
            <div className={styles.cardHeader}>
              <h3>
                {comparison.conclusionStatus === "STATISTICALLY_SUPPORTED" &&
                comparison.winnerVariantLabel
                  ? `Supported winner: ${comparison.winnerVariantLabel}`
                  : "No statistical winner declared"}
              </h3>
              <span className={styles.statusBadge}>
                {formatComparisonConclusionLabel(comparison.conclusionStatus)}
              </span>
            </div>
            <p className={styles.mutedText}>{comparison.conclusionReason}</p>
            <div className={styles.badgeRow}>
              <span className={styles.typeBadge}>
                Metric scale: {comparison.effectiveMetricKind}
              </span>
              <span className={styles.statusBadge}>
                Min sample: n &ge; {comparison.requiredSamplePerVariant} per arm
              </span>
              <span className={styles.statusBadge}>
                Confidence: {Math.round(comparison.confidenceLevel * 100)}%
              </span>
              <span className={styles.statusBadge}>
                Min practical lift: {comparison.minimumLiftAbsolute}
              </span>
            </div>
            <p className={styles.fieldHint}>
              <strong>Methodology:</strong> {comparison.methodology}
            </p>
            {comparison.limitations.length > 0 && (
              <ul className={styles.limitationsList}>
                {comparison.limitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            )}
          </section>

          {!comparison.hasActualObservations ? (
            <p className={styles.mutedText}>
              No observations recorded for &ldquo;{comparison.metricKey}&rdquo;
              yet. Record actual measurements in Results &amp; evidence to
              populate comparison charts and tables.
            </p>
          ) : (
            <>
              <figure
                className={styles.chartFigure}
                aria-labelledby={chartHeadingId}
              >
                <figcaption id={chartHeadingId} className={styles.sectionTitle}>
                  Observed {comparison.metricKey} across variants (actual
                  recorded observations only)
                </figcaption>
                {comparison.variants.map((variant) => {
                  const widthPct = computeChartBarPercent(
                    variant.observedValue,
                    maxObserved,
                  );
                  const valText =
                    variant.observationCount === 0
                      ? "No observations"
                      : `${formatComparisonMetricValue(
                          variant.observedValue,
                          comparison.effectiveMetricKind,
                        )} (n=${variant.sampleSize})`;
                  return (
                    <div key={variant.variantId} className={styles.chartRow}>
                      <div className={styles.chartRowHeader}>
                        <span>
                          <strong>{variant.label}</strong>
                          {variant.isControl ? " · Control" : ""}
                          {comparison.winnerVariantId === variant.variantId
                            ? " · Supported Winner"
                            : ""}
                        </span>
                        <span>{valText}</span>
                      </div>
                      <div
                        className={styles.chartTrack}
                        role="img"
                        aria-label={`${variant.label}: ${valText}`}
                      >
                        <div
                          className={`${styles.chartBarFill} ${
                            variant.isControl ? styles.chartBarControl : ""
                          }`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </figure>

              <div className={styles.tableWrap}>
                <table className={styles.dataTable}>
                  <caption className="sr-only">
                    Variant comparison table for {comparison.metricKey}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Variant</th>
                      <th scope="col">Sample (n)</th>
                      <th scope="col">Observed metric</th>
                      <th scope="col">Confidence interval</th>
                      <th scope="col">Delta vs Control</th>
                      <th scope="col">Provenance &amp; window</th>
                      <th scope="col">Statistical test</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.variants.map((variant) => (
                      <tr key={variant.variantId}>
                        <td>
                          <strong>{variant.label}</strong>
                          <div className={styles.fieldHint}>
                            {variant.isControl
                              ? "Control baseline"
                              : "Challenger"}
                            {comparison.winnerVariantId === variant.variantId
                              ? " · Winner"
                              : ""}
                          </div>
                        </td>
                        <td>
                          {variant.observationCount === 0
                            ? "Missing"
                            : variant.sampleSize}
                          {variant.numeratorTotal !== null &&
                            variant.denominatorTotal !== null && (
                              <div className={styles.fieldHint}>
                                {variant.numeratorTotal}/
                                {variant.denominatorTotal}
                              </div>
                            )}
                        </td>
                        <td>
                          {variant.observationCount === 0
                            ? "No data"
                            : formatComparisonMetricValue(
                                variant.observedValue,
                                comparison.effectiveMetricKind,
                              )}
                        </td>
                        <td>
                          {variant.ciLow !== null && variant.ciHigh !== null
                            ? `${formatComparisonMetricValue(
                                variant.ciLow,
                                comparison.effectiveMetricKind,
                              )} – ${formatComparisonMetricValue(
                                variant.ciHigh,
                                comparison.effectiveMetricKind,
                              )}`
                            : "Not applicable"}
                        </td>
                        <td>
                          {formatComparisonDelta(
                            variant,
                            comparison.effectiveMetricKind,
                          )}
                        </td>
                        <td>
                          <div>{variant.provenanceMix}</div>
                          <div className={styles.fieldHint}>
                            Window: {variant.coverageStatus} (
                            {Math.round(variant.coveredWindowRatio * 100)}%)
                          </div>
                        </td>
                        <td>
                          {variant.isControl
                            ? "Control"
                            : variant.pValue !== null &&
                                comparison.conclusionStatus !==
                                  "UNVERIFIED_PROVENANCE" &&
                                comparison.conclusionStatus !==
                                  "PARTIAL_OR_INCOMPLETE" &&
                                comparison.conclusionStatus !==
                                  "DUPLICATE_OR_OVERLAPPING_EVIDENCE"
                              ? `z=${variant.zScore}, p=${variant.pValue}${variant.statisticallySignificantVsControl ? " (significant)" : ""}`
                              : "Descriptive only (blocked / unverified)"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
