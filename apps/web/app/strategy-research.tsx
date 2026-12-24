"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import { ResearchInsightView } from "./research-insight";
import styles from "./strategy-review.module.css";
import {
  STRATEGY_TRACE_INVALID_MESSAGE,
  extractWorkspaceIdFromBase,
  getStrategyTraceErrorMessage,
  isStrategyReviewAccessLossStatus,
  parseAndProjectStrategyTrace,
  type ProjectedStrategyResearch,
  type StrategyReviewAccessLossStatus,
} from "./strategy-review-helpers";

const omissionLabels: Record<string, string> = {
  reviewRequired: "not accepted",
  unauthorized: "not authorized",
  unsupportedProvenance: "unsupported provenance",
  timeScope: "historical time scope",
  expired: "expired",
  invalidSource: "incomplete or invalid",
};

function ResearchCoverage({ context }: { context: ProjectedStrategyResearch }) {
  const coverage = context.coverage;
  if (!coverage) {
    return (
      <p className="field-help">
        Coverage counts were not recorded or could not be read for this job.
        They have not been reconstructed from the current library.
      </p>
    );
  }
  const capture = coverage.capture;
  const rejectedEntries = Object.entries(capture.rejected).filter(
    ([, value]) => value > 0,
  );
  return (
    <section aria-label="Research coverage" className="research-coverage">
      <h4>Research coverage</h4>
      <p className="field-help">
        At capture: {capture.examined} matching record
        {capture.examined === 1 ? "" : "s"} examined · {capture.eligible}{" "}
        eligible · {capture.captured} captured.
      </p>
      <p className="field-help">
        {capture.candidateWindowTruncated
          ? "More matching records existed beyond the latest 100; those older records were not assessed."
          : "Counts describe the matching records examined at capture."}{" "}
        These are input counts, not a measure of research quality or relevance.
      </p>
      {rejectedEntries.length > 0 && (
        <p className="field-help">
          Excluded at capture:{" "}
          {rejectedEntries
            .map(([key, value]) => `${value} ${omissionLabels[key] ?? key}`)
            .join(" · ")}
          .
        </p>
      )}
      {(capture.omitted.sourceLimit > 0 || capture.omitted.byteBudget > 0) && (
        <p className="field-help">
          Eligible sources omitted: {capture.omitted.sourceLimit} at the
          10-source limit · {capture.omitted.byteBudget} at the context size
          limit.
        </p>
      )}
      <ul>
        {coverage.availableByCategory.map((item) => (
          <li key={item.category}>
            {item.category}: {item.sources} usable source
            {item.sources === 1 ? "" : "s"} at generation check
            {item.sources === 0 ? " — evidence gap; label assumptions" : ""}
          </li>
        ))}
      </ul>
      {context.excludedCount > 0 && (
        <p className="field-help">
          {context.excludedCount} captured source(s) became stale, changed or
          unavailable before generation. Capture counts remain historical.
        </p>
      )}
    </section>
  );
}

export default function StrategyResearch({
  base,
  jobId,
  available,
}: {
  base: string;
  jobId: string;
  available: boolean;
}) {
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const activeScopeKey = `${base}|${jobId}|${available ? "1" : "0"}`;

  const [snapshot, setSnapshot] = useState<{
    scopeKey: string;
    context: ProjectedStrategyResearch;
  } | null>(null);
  const [errorState, setErrorState] = useState<{
    scopeKey: string;
    message: string;
    deniedStatus: StrategyReviewAccessLossStatus | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lockRef = useRef(false);
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;
  const resultHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);
  const manualRetryFocusRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      lockRef.current = false;
    };
  }, []);

  useEffect(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    lockRef.current = false;
    manualRetryFocusRef.current = false;
    setSnapshot(null);
    setErrorState(null);
    setBusy(false);
    return () => {
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      lockRef.current = false;
    };
  }, [activeScopeKey]);

  const context =
    available &&
    snapshot &&
    snapshot.scopeKey === activeScopeKey &&
    (!errorState || errorState.scopeKey !== activeScopeKey)
      ? snapshot.context
      : null;
  const activeError =
    available && errorState && errorState.scopeKey === activeScopeKey
      ? errorState
      : null;

  useEffect(() => {
    if (!manualRetryFocusRef.current || busy) return;
    manualRetryFocusRef.current = false;
    requestAnimationFrame(() => {
      if (context) {
        resultHeadingRef.current?.focus();
      } else if (activeError && activeError.deniedStatus === null) {
        retryBtnRef.current?.focus();
      }
    });
  }, [activeError, busy, context]);

  async function load(isRetry = false) {
    if (!available || lockRef.current || busy) return;
    lockRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const sequence = ++generationRef.current;
    const scopeAtStart = activeScopeKey;
    if (isRetry) manualRetryFocusRef.current = true;

    setBusy(true);
    setErrorState(null);

    try {
      const raw = await api(
        `${base}/ai/jobs/${encodeURIComponent(jobId)}/research`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        sequence !== generationRef.current ||
        scopeAtStart !== latestScopeRef.current
      ) {
        return;
      }
      let projected: ProjectedStrategyResearch;
      try {
        projected = parseAndProjectStrategyTrace(raw, {
          organizationId: expectedOrgId,
          jobId,
        });
      } catch {
        setSnapshot(null);
        setErrorState({
          scopeKey: scopeAtStart,
          message: STRATEGY_TRACE_INVALID_MESSAGE,
          deniedStatus: null,
        });
        return;
      }
      setSnapshot({ scopeKey: scopeAtStart, context: projected });
      setErrorState(null);
    } catch (err: unknown) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        sequence !== generationRef.current ||
        scopeAtStart !== latestScopeRef.current
      ) {
        return;
      }
      if (err instanceof DOMException && err.name === "AbortError") return;
      const status = (err as { status?: number })?.status;
      setSnapshot(null);
      setErrorState({
        scopeKey: scopeAtStart,
        message: getStrategyTraceErrorMessage(status),
        deniedStatus: isStrategyReviewAccessLossStatus(status) ? status : null,
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        lockRef.current = false;
        if (mountedRef.current && sequence === generationRef.current) {
          setBusy(false);
        }
      }
    }
  }

  return (
    <section
      aria-label="Strategy research context"
      aria-busy={busy}
      className={`research-review ${styles.reviewContainer}`}
    >
      <div className={styles.actionRow}>
        <button
          type="button"
          className="button"
          disabled={!available || busy}
          onClick={() => void load(false)}
        >
          {busy ? "Loading research context…" : "View research sources"}
        </button>
      </div>

      {busy && (
        <p className="field-help" role="status">
          Loading captured research context…
        </p>
      )}

      {activeError && (
        <div className={styles.errorRow}>
          <p role="alert" className="alert error">
            {activeError.message}
          </p>
          {activeError.deniedStatus === null && (
            <button
              ref={retryBtnRef}
              type="button"
              className="button"
              disabled={!available || busy}
              onClick={() => void load(true)}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {context && (
        <div>
          {context.selection ? (
            <p aria-label="Captured research selection" className="field-help">
              Captured filters · Categories:{" "}
              {context.selection.categories.join(", ") || "All"} · Market:{" "}
              {context.selection.market || "All"} · Language:{" "}
              {context.selection.language || "All"}
            </p>
          ) : (
            <p className="field-help">
              Research filters were not recorded or could not be read for this
              job.
            </p>
          )}

          <h4 ref={resultHeadingRef} tabIndex={-1}>
            {context.evidence.length
              ? `${context.evidence.length} reviewed source${context.evidence.length === 1 ? "" : "s"} selected`
              : "No usable research evidence"}
          </h4>

          <p className="field-help">
            {context.kind === "INVALID_SNAPSHOT"
              ? "The captured research snapshot for this job could not be validated and was not rebuilt from the current library. "
              : context.checkedAt
                ? `Checked ${new Date(context.checkedAt).toLocaleString()}. `
                : "This older job has no captured research. "}
            Manual observations are checked before provider requests; sources
            are not fetched or independently verified. Check the job result
            before using its recommendations.
          </p>

          {context.evidence.length === 0 && (
            <p className="field-help">
              Recommendations must treat current research as missing and label
              assumptions. Add and review evidence before requesting a new
              strategy.
            </p>
          )}

          <ResearchCoverage context={context} />

          {context.evidence.length > 0 && (
            <ul className={styles.sourceList}>
              {context.evidence.map((item) => (
                <li key={item.id} className={styles.sourceItem}>
                  <strong>{item.title}</strong>
                  {" · revision "}
                  {item.revision}
                  <br />
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {item.sourceLabel}
                  </a>
                  <p className="field-help">
                    Manual · observed{" "}
                    {new Date(item.observedAt).toLocaleString()} · freshness
                    window ends {new Date(item.expiresAt).toLocaleString()}
                  </p>
                  {item.summaryTruncated && (
                    <p className="field-help">
                      A bounded excerpt of this observation was supplied.
                    </p>
                  )}
                  <ResearchInsightView
                    value={item.insight}
                    category={item.category}
                  />
                </li>
              ))}
            </ul>
          )}

          {!context.coverage && context.excludedCount > 0 && (
            <p className="field-help">
              {context.excludedCount} captured observation(s) excluded after
              becoming stale, changing or losing acceptance.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
