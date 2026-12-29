"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_SEASONAL_PAGE_SIZE,
  buildSeasonalOpportunitiesQueryString,
  type ResearchSeasonalOpportunitiesResponse,
  type SeasonalOpportunityItem,
  type SeasonalOpportunitySection,
} from "../../../packages/core/research-seasonal-opportunities";
import { api } from "./api-client";
import {
  ResearchSourceReference,
  formatEnumLabel,
  isAbortError,
} from "./research-intelligence-shared";
import {
  extractWorkspaceIdFromBase,
  getSeasonalErrorMessage,
  parseSeasonalOpportunitiesResponse,
} from "./research-seasonal-opportunities-helpers";
import styles from "./research-seasonal-opportunities.module.css";

function marketMatchLabel(
  match: SeasonalOpportunityItem["marketMatch"],
): string {
  switch (match) {
    case "EXACT":
      return "Exact market match";
    case "UNSPECIFIED_MARKET":
      return "Market unspecified";
    case "GLOBAL_AMBIGUOUS":
      return "Global scope (ambiguous)";
    case "DECLARED_NO_FILTER":
      return "Declared market";
  }
}

function SeasonalCard({
  item,
  dirty,
  onOpenRecord,
}: {
  item: SeasonalOpportunityItem;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const headingId = useId();
  return (
    <li className={styles.card} aria-labelledby={headingId}>
      <div className={styles.badgeRow}>
        <span className="pill">{formatEnumLabel(item.reviewStatus)}</span>
        <span className="pill">{formatEnumLabel(item.freshness)}</span>
        <span className="pill">{formatEnumLabel(item.temporalScope)}</span>
        <span className="pill">r{item.revision}</span>
        <span className="pill">{marketMatchLabel(item.marketMatch)}</span>
        {item.eventType && (
          <span className="pill">
            {formatEnumLabel(item.eventType.replace(/_/g, " "))}
          </span>
        )}
        {item.isDuplicateCandidate && (
          <span className={styles.warnBadge}>
            Duplicate candidate ({item.duplicateGroupSize} matching entries)
          </span>
        )}
      </div>

      <h5 id={headingId} style={{ margin: 0, fontSize: "0.95rem" }}>
        {item.title}
      </h5>

      {item.eventName && (
        <p className={styles.meta}>
          <strong>Event:</strong> {item.eventName}
        </p>
      )}

      <p className={styles.meta}>
        <strong>Event window:</strong>{" "}
        {item.eventTimingStatus === "DECLARED" &&
        item.declaredStartDate &&
        item.declaredEndDate
          ? `${item.declaredStartDate} to ${item.declaredEndDate} (${item.declaredTimeZone ?? "time zone not specified"})`
          : "Event timing unknown — no dates inferred"}
        {" · "}
        <strong>Observed (not event date):</strong>{" "}
        {item.observedDate ?? "Not supplied"}
      </p>

      <p className={styles.meta}>
        <strong>Market:</strong> {item.market || "Unspecified"} ·{" "}
        <strong>Language:</strong> {item.language || "Unspecified"}
      </p>

      <p className={styles.meta}>
        <strong>Source:</strong>{" "}
        <ResearchSourceReference
          sourceUrl={item.sourceUrl}
          sourceLabel={item.sourceLabel}
          fallback="Source citation missing"
        />
      </p>

      {item.summaryPreview && (
        <p className={styles.detail}>{item.summaryPreview}</p>
      )}

      {item.proposedOpportunity && (
        <p className={styles.detail}>
          <strong>Suggested angle (not auto-generated content):</strong>{" "}
          {item.proposedOpportunity}
        </p>
      )}

      <p className={styles.meta}>
        <strong>Why it matched:</strong> {item.whyMatched}
      </p>

      {item.reviewReasons.length > 0 && (
        <ul className={styles.reasonList} aria-label="Reasons needing review">
          {item.reviewReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}

      <p className={styles.meta}>
        <strong>Next step:</strong> {item.nextStep}
      </p>

      <div className={styles.actions}>
        <button
          type="button"
          className="button"
          onClick={() => onOpenRecord(item.id, item.revision)}
        >
          Inspect original evidence
        </button>
        {dirty && (
          <span className={styles.meta}>
            Opens read-only preview while preserving unsaved edits.
          </span>
        )}
      </div>
    </li>
  );
}

function SectionBlock({
  title,
  description,
  section,
  dirty,
  onOpenRecord,
  onPageChange,
  busy,
}: {
  title: string;
  description: string;
  section: SeasonalOpportunitySection;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
  onPageChange: (nextPage: number) => void;
  busy: boolean;
}) {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <div className={styles.sectionHeader}>
        <h4 id={headingId}>{title}</h4>
        <span className={styles.meta}>
          {section.total} {section.total === 1 ? "candidate" : "candidates"} ·{" "}
          {section.distinctSourceCount} distinct{" "}
          {section.distinctSourceCount === 1 ? "source" : "sources"}
        </span>
      </div>
      <p className={styles.meta}>{description}</p>

      {section.items.length === 0 ? (
        <p className={styles.meta}>
          No matching records in this section for the applied filters.
        </p>
      ) : (
        <ul className={styles.cardList}>
          {section.items.map((item) => (
            <SeasonalCard
              key={item.id}
              item={item}
              dirty={dirty}
              onOpenRecord={onOpenRecord}
            />
          ))}
        </ul>
      )}

      {(section.page > 1 || section.hasMore) && (
        <div className={styles.paginationRow}>
          <span className={styles.meta}>
            Page {section.page} ({section.items.length} of {section.total}{" "}
            shown)
          </span>
          <div className={styles.actions}>
            <button
              type="button"
              className="button"
              disabled={busy || section.page <= 1}
              onClick={() => onPageChange(Math.max(1, section.page - 1))}
            >
              Previous
            </button>
            <button
              type="button"
              className="button"
              disabled={busy || !section.hasMore}
              onClick={() => onPageChange(section.page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ResearchSeasonalOpportunities({
  base,
  dirty,
  onOpenRecord,
}: {
  base: string;
  dirty: boolean;
  onOpenRecord: (id: string, listedRevision?: number) => void;
}) {
  const [draftMarket, setDraftMarket] = useState("");
  const [draftLanguage, setDraftLanguage] = useState("");
  const [applied, setApplied] = useState({
    market: "",
    language: "",
    verifiedPage: 1,
    reviewPage: 1,
  });
  const [refreshTick, setRefreshTick] = useState(0);
  const [state, setState] = useState<{
    scope: string | null;
    data: ResearchSeasonalOpportunitiesResponse | null;
    loading: boolean;
    error: string;
  }>({
    scope: null,
    data: null,
    loading: true,
    error: "",
  });

  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const qs = buildSeasonalOpportunitiesQueryString({
    market: applied.market,
    language: applied.language,
    verifiedPage: applied.verifiedPage,
    reviewPage: applied.reviewPage,
    pageSize: DEFAULT_SEASONAL_PAGE_SIZE,
  });
  const url = `${base}/research/seasonal-opportunities${qs}`;

  const headingRef = useRef<HTMLHeadingElement>(null);
  const seqRef = useRef(0);
  const latestUrlRef = useRef(url);
  latestUrlRef.current = url;
  const mountedRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const retryFocusRef = useRef(false);

  const marketId = useId();
  const languageId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const seq = ++seqRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const isRetry = retryFocusRef.current;
    retryFocusRef.current = false;

    setState({
      scope: null,
      data: null,
      loading: true,
      error: "",
    });

    void (async () => {
      try {
        const raw = await api(url, "GET", undefined, controller.signal);
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          url !== latestUrlRef.current
        ) {
          return;
        }
        let validated: ResearchSeasonalOpportunitiesResponse;
        try {
          validated = parseSeasonalOpportunitiesResponse(raw, expectedOrgId);
        } catch {
          setState({
            scope: url,
            data: null,
            loading: false,
            error:
              "Seasonal opportunities response could not be verified and was not displayed.",
          });
          return;
        }
        setState({
          scope: url,
          data: validated,
          loading: false,
          error: "",
        });
        if (isRetry) {
          requestAnimationFrame(() => headingRef.current?.focus());
        }
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          isAbortError(err) ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          url !== latestUrlRef.current
        ) {
          return;
        }
        const status = (err as { status?: unknown })?.status;
        setState({
          scope: url,
          data: null,
          loading: false,
          error: getSeasonalErrorMessage(status),
        });
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [url, expectedOrgId, refreshTick]);

  const handleApply = (event: FormEvent) => {
    event.preventDefault();
    const nextMarket = draftMarket.trim();
    const nextLanguage = draftLanguage.trim();
    if (
      nextMarket === applied.market &&
      nextLanguage === applied.language &&
      applied.verifiedPage === 1 &&
      applied.reviewPage === 1
    ) {
      setRefreshTick((t) => t + 1);
      return;
    }
    setApplied({
      market: nextMarket,
      language: nextLanguage,
      verifiedPage: 1,
      reviewPage: 1,
    });
  };

  const handleReset = () => {
    setDraftMarket("");
    setDraftLanguage("");
    if (
      !applied.market &&
      !applied.language &&
      applied.verifiedPage === 1 &&
      applied.reviewPage === 1
    ) {
      setRefreshTick((t) => t + 1);
      return;
    }
    setApplied({
      market: "",
      language: "",
      verifiedPage: 1,
      reviewPage: 1,
    });
  };

  const triggerRetry = useCallback(() => {
    retryFocusRef.current = true;
    setRefreshTick((t) => t + 1);
  }, []);

  const matchesScope = state.scope === url;
  const report = matchesScope ? state.data : null;
  const loading = state.loading || !matchesScope;
  const error = matchesScope ? state.error : "";

  const totalExcluded = report
    ? report.excludedCounts.rejected +
      report.excludedCounts.unauthorized +
      report.excludedCounts.expiredOrStale +
      report.excludedCounts.elapsedEventWindow +
      report.excludedCounts.historical +
      report.excludedCounts.otherMarketOrLanguage +
      report.excludedCounts.crossTenantOrCategory
    : 0;

  return (
    <div className={styles.container}>
      <div className={styles.headerRow}>
        <div>
          <h3 ref={headingRef} tabIndex={-1}>
            Seasonal opportunity review
          </h3>
          <p className={styles.disclaimer}>
            Read-only shortlist built strictly from authorized workspace
            seasonal research. Suggestion only — not live demand or
            auto-generated content. Observed dates are never shown as event
            dates.
          </p>
        </div>
        <button
          type="button"
          className="button"
          disabled={loading}
          onClick={() => setRefreshTick((t) => t + 1)}
        >
          Refresh
        </button>
      </div>

      <form className={styles.filters} onSubmit={handleApply} noValidate>
        <div className={styles.filterGrid}>
          <div className={styles.field}>
            <label htmlFor={marketId}>Market</label>
            <input
              id={marketId}
              type="text"
              maxLength={100}
              placeholder="Exact market, e.g. India"
              value={draftMarket}
              onChange={(e) => setDraftMarket(e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor={languageId}>Language</label>
            <input
              id={languageId}
              type="text"
              maxLength={80}
              placeholder="Exact language, e.g. English"
              value={draftLanguage}
              onChange={(e) => setDraftLanguage(e.target.value)}
            />
          </div>
        </div>
        <div className={styles.actions}>
          <button type="submit" className="button">
            Apply filters
          </button>
          <button
            type="button"
            className="button"
            disabled={
              !draftMarket &&
              !draftLanguage &&
              !applied.market &&
              !applied.language
            }
            onClick={handleReset}
          >
            Clear filters
          </button>
        </div>
      </form>

      {loading && <p role="status">Loading seasonal opportunities…</p>}

      {!loading && error && (
        <div className={styles.errorBox}>
          <p role="alert">{error}</p>
          <div className={styles.actions}>
            <button type="button" className="button" onClick={triggerRetry}>
              Try again
            </button>
          </div>
        </div>
      )}

      {!loading && !error && report && (
        <>
          <div
            className={`${styles.coverageBanner} ${report.coverage.scanTruncated ? styles.coverageWarning : ""}`}
          >
            <p style={{ margin: 0 }}>{report.coverage.notice}</p>
            <ul className={styles.summaryList} aria-label="Coverage summary">
              <li className="pill">
                Scanned: {report.coverage.scannedCount} /{" "}
                {report.coverage.totalMatchingScopeRecords}
              </li>
              <li className="pill">Excluded: {totalExcluded}</li>
              {report.excludedCounts.rejected > 0 && (
                <li className="pill">
                  Rejected: {report.excludedCounts.rejected}
                </li>
              )}
              {report.excludedCounts.unauthorized > 0 && (
                <li className="pill">
                  Unauthorized: {report.excludedCounts.unauthorized}
                </li>
              )}
              {report.excludedCounts.expiredOrStale > 0 && (
                <li className="pill">
                  Expired/stale: {report.excludedCounts.expiredOrStale}
                </li>
              )}
              {report.excludedCounts.elapsedEventWindow > 0 && (
                <li className="pill">
                  Elapsed window: {report.excludedCounts.elapsedEventWindow}
                </li>
              )}
              {report.excludedCounts.historical > 0 && (
                <li className="pill">
                  Historical: {report.excludedCounts.historical}
                </li>
              )}
            </ul>
          </div>

          <SectionBlock
            title="Verified current evidence"
            description="Accepted, current, authorized seasonal observations with exact market match when filtered."
            section={report.verified}
            dirty={dirty}
            onOpenRecord={onOpenRecord}
            busy={loading}
            onPageChange={(nextPage) =>
              setApplied((cur) => ({ ...cur, verifiedPage: nextPage }))
            }
          />

          <SectionBlock
            title="Needs review"
            description="Unreviewed records, missing citations/dates, insight issues, or unspecified/global markets requiring confirmation before planning."
            section={report.needsReview}
            dirty={dirty}
            onOpenRecord={onOpenRecord}
            busy={loading}
            onPageChange={(nextPage) =>
              setApplied((cur) => ({ ...cur, reviewPage: nextPage }))
            }
          />
        </>
      )}
    </div>
  );
}
