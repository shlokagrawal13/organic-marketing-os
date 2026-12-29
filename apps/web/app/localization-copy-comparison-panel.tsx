"use client";

import { useId, type RefObject } from "react";
import { RefreshCw } from "lucide-react";
import {
  LOCALIZATION_HEURISTIC_COMPARISON_NOTE,
  LOCALIZATION_PLATFORM_CONTEXT_NOTE,
  buildDraftComparisonDiff,
  type EvaluatedFieldSummary,
  type ScopedLocalizationCheckResult,
} from "./localization-copy-comparison-helpers";
import styles from "./localization-copy-comparison-panel.module.css";
import type { TargetLocale } from "../../../packages/core/localization";

export interface ComparisonSideState {
  locale: TargetLocale;
  label: string;
  status: "loading" | "success" | "error";
  result: ScopedLocalizationCheckResult | null;
  error: string;
  reusedFromSingleCheck: boolean;
}

export interface ComparisonRunState {
  snapshotKey: string;
  platform: string;
  titleSnapshot: string;
  evaluatedFields: EvaluatedFieldSummary[];
  primary: ComparisonSideState;
  secondary: ComparisonSideState;
}

export default function LocalizationCopyComparisonPanel({
  state,
  differencesOnly,
  onDifferencesOnlyChange,
  onRetrySide,
  primaryHeadingRef,
  secondaryHeadingRef,
}: {
  state: ComparisonRunState;
  differencesOnly: boolean;
  onDifferencesOnlyChange: (value: boolean) => void;
  onRetrySide: (side: "primary" | "secondary") => void;
  primaryHeadingRef: RefObject<HTMLHeadingElement | null>;
  secondaryHeadingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const headingId = useId();
  const diffToggleId = useId();

  const completedCount =
    (state.primary.status === "success" ? 1 : 0) +
    (state.secondary.status === "success" ? 1 : 0);
  const anyLoading =
    state.primary.status === "loading" || state.secondary.status === "loading";
  const incomplete = completedCount < 2;

  const diff =
    state.primary.result && state.secondary.result
      ? buildDraftComparisonDiff(state.primary.result, state.secondary.result)
      : null;

  const renderSideCard = (
    sideKey: "primary" | "secondary",
    side: ComparisonSideState,
    ref: RefObject<HTMLHeadingElement | null>,
  ) => (
    <article className={styles.marketCard} aria-label={side.label}>
      <h5 ref={ref} tabIndex={-1} className={styles.marketHeading}>
        {side.label} ({side.locale})
      </h5>
      {side.status === "loading" && (
        <p className="muted" role="status">
          Checking {side.label}…
        </p>
      )}
      {side.status === "error" && (
        <div>
          <div className="alert error">
            <span role="alert">{side.error}</span>
          </div>
          <div className={styles.retryRow}>
            <button
              type="button"
              className="button"
              onClick={() => onRetrySide(sideKey)}
            >
              <RefreshCw size={14} aria-hidden="true" />
              Retry {side.label}
            </button>
          </div>
        </div>
      )}
      {side.status === "success" && side.result && (
        <>
          <div className={styles.marketScore}>
            {side.result.evaluation.readinessScore}% (
            {side.result.evaluation.readinessTier})
          </div>
          <p className={styles.metaNote}>
            Currency: {side.result.profileGuide.currencyCode} (
            {side.result.profileGuide.currencySymbol}) · Timezone:{" "}
            {side.result.profileGuide.timezoneDisplayLabel} · Workspace TZ:{" "}
            {side.result.workspaceTimezone}
          </p>
          <ul className={styles.kvList}>
            <li>CTA present: {side.result.evaluation.hasCta ? "Yes" : "No"}</li>
            <li>
              Seasonal cue matched:{" "}
              {side.result.evaluation.seasonalCueMatched ? "Yes" : "No"}
            </li>
            <li>
              Seasonal research checked:{" "}
              {side.result.coverage.evaluatedSeasonal} of{" "}
              {side.result.coverage.totalRelevantSeasonal}
            </li>
            {side.reusedFromSingleCheck && (
              <li>Reused verified single-market check for this exact draft.</li>
            )}
          </ul>
          {side.result.coverage.disclosure && (
            <p className={styles.metaNote}>
              <strong>Partial research notice:</strong>{" "}
              {side.result.coverage.disclosure}
            </p>
          )}
        </>
      )}
    </article>
  );

  const sharedSignalsList = diff
    ? [
        ...diff.signals.sharedCurrencies.map((c) => `Foreign currency: ${c}`),
        ...diff.signals.sharedTimezones.map((tz) => `Foreign timezone: ${tz}`),
        ...diff.signals.sharedTerminology.map((t) => `Terminology flag: ${t}`),
      ]
    : [];

  return (
    <section
      className={styles.comparisonRegion}
      role="region"
      aria-labelledby={headingId}
      aria-busy={anyLoading || undefined}
    >
      <div className={styles.headerRow}>
        <h4 id={headingId} className={styles.headerTitle}>
          Two-market copy comparison
        </h4>
        <label htmlFor={diffToggleId} className={styles.toggleLabel}>
          <input
            id={diffToggleId}
            type="checkbox"
            checked={differencesOnly}
            onChange={(e) => onDifferencesOnlyChange(e.target.checked)}
          />
          Show differences only
        </label>
      </div>

      <p className={styles.metaNote}>
        <strong>Platform context: {state.platform}.</strong>{" "}
        {LOCALIZATION_PLATFORM_CONTEXT_NOTE}
      </p>
      <p className={styles.metaNote}>
        <strong>Evaluated fields:</strong>{" "}
        {state.evaluatedFields
          .map((f) =>
            f.status === "Provided"
              ? `${f.field} (${f.length} chars)`
              : `${f.field} (empty)`,
          )
          .join(" · ")}
        {state.titleSnapshot ? (
          <>
            {" "}
            · Draft title: <span dir="auto">{state.titleSnapshot}</span>
          </>
        ) : null}
      </p>
      <p className={styles.metaNote}>
        {LOCALIZATION_HEURISTIC_COMPARISON_NOTE}
      </p>

      {incomplete && (
        <div className={styles.statusBadge} role="status">
          <strong>Incomplete — {completedCount} of 2 markets available.</strong>{" "}
          {anyLoading
            ? "Waiting for the remaining market check to complete."
            : "Retry the failed market below without re-running the verified side."}
        </div>
      )}

      <div className={styles.marketGrid}>
        {renderSideCard("primary", state.primary, primaryHeadingRef)}
        {renderSideCard("secondary", state.secondary, secondaryHeadingRef)}
      </div>

      {diff && (
        <>
          <div className={styles.statusBadge} role="status">
            <strong>
              Score delta: {diff.scoreDelta} pt
              {diff.scoreDelta === 1 ? "" : "s"}
            </strong>{" "}
            (structural heuristic only; a higher score does not rank one market
            above another).
            {diff.signals.hasCtaDiffers
              ? " CTA status differs across markets."
              : ""}
            {diff.signals.seasonalCueDiffers
              ? " Seasonal cue match differs across markets."
              : ""}
          </div>

          {!differencesOnly && diff.hasSharedFindings && (
            <div className={styles.diffGroup}>
              <h5 className={styles.diffHeading}>Shared findings</h5>
              {sharedSignalsList.length > 0 && (
                <ul className={styles.kvList}>
                  {sharedSignalsList.map((sig) => (
                    <li key={sig}>{sig}</li>
                  ))}
                </ul>
              )}
              {diff.sharedExactIssues.length > 0 && (
                <ul className={styles.kvList}>
                  {diff.sharedExactIssues.map((iss, idx) => (
                    <li key={`${iss.dimension}-${idx}`}>
                      <strong>{iss.dimension}:</strong>{" "}
                      <span dir="auto">{iss.message}</span>{" "}
                      <em dir="auto">{iss.suggestion}</em>
                    </li>
                  ))}
                </ul>
              )}
              {diff.sharedRecommendations.length > 0 && (
                <ul className={styles.kvList}>
                  {diff.sharedRecommendations.map((rec) => (
                    <li key={rec} dir="auto">
                      {rec}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {diff.sharedBothMarketsIssues.filter(
            (entry) => !differencesOnly || entry.guidanceDiffers,
          ).length > 0 && (
            <div className={styles.diffGroup}>
              <h5 className={styles.diffHeading}>
                Same signal with market-specific guidance
              </h5>
              {diff.sharedBothMarketsIssues
                .filter((entry) => !differencesOnly || entry.guidanceDiffers)
                .map((entry) => (
                  <div key={entry.signalKey} className={styles.issuePair}>
                    <strong>
                      {entry.dimension} ({entry.severity})
                    </strong>
                    <span dir="auto">
                      <strong>{state.primary.label}:</strong>{" "}
                      {entry.primaryIssue.message}{" "}
                      <em>{entry.primaryIssue.suggestion}</em>
                    </span>
                    <span dir="auto">
                      <strong>{state.secondary.label}:</strong>{" "}
                      {entry.secondaryIssue.message}{" "}
                      <em>{entry.secondaryIssue.suggestion}</em>
                    </span>
                  </div>
                ))}
            </div>
          )}

          {(diff.onlyPrimaryIssues.length > 0 ||
            diff.onlyPrimaryRecommendations.length > 0 ||
            diff.signals.onlyPrimaryCurrencies.length > 0 ||
            diff.signals.onlyPrimaryTimezones.length > 0 ||
            diff.signals.onlyPrimaryTerminology.length > 0) && (
            <div className={styles.diffGroup}>
              <h5 className={styles.diffHeading}>
                Only in {state.primary.label}
              </h5>
              <ul className={styles.kvList}>
                {diff.signals.onlyPrimaryCurrencies.map((c) => (
                  <li key={`pc-${c}`}>Foreign currency flag: {c}</li>
                ))}
                {diff.signals.onlyPrimaryTimezones.map((tz) => (
                  <li key={`pt-${tz}`}>Foreign timezone flag: {tz}</li>
                ))}
                {diff.signals.onlyPrimaryTerminology.map((t) => (
                  <li key={`pm-${t}`}>Terminology flag: {t}</li>
                ))}
                {diff.onlyPrimaryIssues.map((iss, idx) => (
                  <li key={`pi-${idx}`} dir="auto">
                    <strong>{iss.dimension}:</strong> {iss.message}{" "}
                    <em>{iss.suggestion}</em>
                  </li>
                ))}
                {diff.onlyPrimaryRecommendations.map((rec) => (
                  <li key={`pr-${rec}`} dir="auto">
                    {rec}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(diff.onlySecondaryIssues.length > 0 ||
            diff.onlySecondaryRecommendations.length > 0 ||
            diff.signals.onlySecondaryCurrencies.length > 0 ||
            diff.signals.onlySecondaryTimezones.length > 0 ||
            diff.signals.onlySecondaryTerminology.length > 0) && (
            <div className={styles.diffGroup}>
              <h5 className={styles.diffHeading}>
                Only in {state.secondary.label}
              </h5>
              <ul className={styles.kvList}>
                {diff.signals.onlySecondaryCurrencies.map((c) => (
                  <li key={`sc-${c}`}>Foreign currency flag: {c}</li>
                ))}
                {diff.signals.onlySecondaryTimezones.map((tz) => (
                  <li key={`st-${tz}`}>Foreign timezone flag: {tz}</li>
                ))}
                {diff.signals.onlySecondaryTerminology.map((t) => (
                  <li key={`sm-${t}`}>Terminology flag: {t}</li>
                ))}
                {diff.onlySecondaryIssues.map((iss, idx) => (
                  <li key={`si-${idx}`} dir="auto">
                    <strong>{iss.dimension}:</strong> {iss.message}{" "}
                    <em>{iss.suggestion}</em>
                  </li>
                ))}
                {diff.onlySecondaryRecommendations.map((rec) => (
                  <li key={`sr-${rec}`} dir="auto">
                    {rec}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {differencesOnly && !diff.hasDifferences && (
            <p className="muted" role="status">
              No differences in returned structural findings for this draft.
            </p>
          )}
        </>
      )}
    </section>
  );
}
