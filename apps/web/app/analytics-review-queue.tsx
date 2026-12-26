"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { canReadInternalAnalytics } from "./analytics-helpers";
import {
  REVIEW_QUEUE_BUCKET_LABELS,
  REVIEW_QUEUE_DEFAULT_TAKE,
  REVIEW_QUEUE_SPECIFIC_LABELS,
  buildReviewQueueQuery,
  buildReviewQueueScopeKey,
  extractReviewQueueOrgId,
  formatReviewQueueUtcTimestamp,
  formatReviewQueueWindow,
  validateReviewQueueResponse,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
} from "./analytics-review-queue-helpers";
import styles from "./analytics-review-queue.module.css";

interface ReviewQueueSnapshot {
  scopeKey: string;
  meta: ReviewQueueResponse;
  items: ReviewQueueItem[];
  nextCursor: string | null;
  countsShifted: boolean;
}

export default function AnalyticsReviewQueuePanel({
  base,
  role,
  appliedStartDate,
  appliedEndDate,
  draftDirty,
  campaignId,
  accessRevoked,
  onAccessRevoked,
}: {
  base: string;
  role: string;
  appliedStartDate: string;
  appliedEndDate: string;
  draftDirty: boolean;
  campaignId: string;
  accessRevoked: boolean;
  onAccessRevoked: (kind?: "access" | "session") => void;
}) {
  const roleCanRead = canReadInternalAnalytics(role);
  const canRead = roleCanRead && !accessRevoked;
  const organizationId = extractReviewQueueOrgId(base);

  const [expanded, setExpanded] = useState(false);
  const [bucket, setBucket] = useState<ReviewQueueBucket>("ALL");
  const [snapshot, setSnapshot] = useState<ReviewQueueSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [cursorStale, setCursorStale] = useState(false);

  const headingId = useId();
  const bodyId = useId();
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement | null>(null);

  const scopeKey = buildReviewQueueScopeKey({
    base,
    role,
    startDate: appliedStartDate,
    endDate: appliedEndDate,
    campaignId,
    bucket,
  });

  // Never render stale rows on the first new frame after scope/filter/bucket changes.
  const activeSnapshot =
    canRead && expanded && snapshot?.scopeKey === scopeKey ? snapshot : null;

  const cancelAll = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    setLoading(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => {
    genRef.current += 1;
    cancelAll();
    setSnapshot(null);
    setBucket("ALL");
    setError("");
    setMoreError("");
    setCursorStale(false);
  }, [base, role, cancelAll]);

  useEffect(() => {
    genRef.current += 1;
    cancelAll();
    setSnapshot(null);
    setError("");
    setMoreError("");
    setCursorStale(false);
  }, [appliedStartDate, appliedEndDate, campaignId, bucket, cancelAll]);

  useEffect(() => {
    if (accessRevoked) {
      genRef.current += 1;
      cancelAll();
      setSnapshot(null);
      setError("");
      setMoreError("");
      setCursorStale(false);
    }
  }, [accessRevoked, cancelAll]);

  useEffect(() => {
    return () => {
      genRef.current += 1;
      controllerRef.current?.abort();
      moreControllerRef.current?.abort();
    };
  }, []);

  const loadFirstPage = useCallback(async () => {
    cancelAll();
    if (!canRead || !expanded || !organizationId) return;

    const controller = new AbortController();
    controllerRef.current = controller;
    const generation = ++genRef.current;
    const targetScope = scopeKey;
    const { queryString, isoStartDate, isoEndDate, take } =
      buildReviewQueueQuery({
        startDate: appliedStartDate,
        endDate: appliedEndDate,
        campaignId,
        bucket,
        take: REVIEW_QUEUE_DEFAULT_TAKE,
      });

    setLoading(true);
    setError("");
    setMoreError("");
    setCursorStale(false);

    try {
      const [raw] = await readProtectedSnapshot([
        api(
          `${base}/analytics/review-queue${queryString}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || genRef.current !== generation) return;

      const validated = validateReviewQueueResponse(raw, {
        organizationId,
        startDate: isoStartDate,
        endDate: isoEndDate,
        campaignId: campaignId || null,
        bucket,
        take,
      });
      if (!validated.ok) {
        setSnapshot(null);
        setError("Review queue data could not be validated. Retry to reload.");
        return;
      }

      setSnapshot({
        scopeKey: targetScope,
        meta: validated.data,
        items: validated.data.items,
        nextCursor: validated.data.nextCursor,
        countsShifted: false,
      });
    } catch (e) {
      if (controller.signal.aborted || genRef.current !== generation) return;
      if (accessDenied(e)) {
        const status = (e as { status?: number })?.status;
        setSnapshot(null);
        setError("");
        setMoreError("");
        setCursorStale(false);
        onAccessRevoked(status === 401 ? "session" : "access");
        return;
      }
      setSnapshot(null);
      setError("Could not load review queue. Please try again.");
    } finally {
      if (
        controllerRef.current === controller &&
        genRef.current === generation
      ) {
        controllerRef.current = null;
        setLoading(false);
      }
    }
  }, [
    appliedEndDate,
    appliedStartDate,
    base,
    bucket,
    campaignId,
    canRead,
    cancelAll,
    expanded,
    onAccessRevoked,
    organizationId,
    scopeKey,
  ]);

  // Only fetch when explicitly expanded (zero requests while collapsed!).
  useEffect(() => {
    if (!expanded || !canRead) {
      genRef.current += 1;
      cancelAll();
      return;
    }
    void loadFirstPage();
  }, [expanded, canRead, loadFirstPage, cancelAll]);

  async function handleLoadMore() {
    if (
      !activeSnapshot ||
      !activeSnapshot.nextCursor ||
      loading ||
      loadingMore ||
      !canRead ||
      !organizationId
    ) {
      return;
    }

    moreControllerRef.current?.abort();
    const controller = new AbortController();
    moreControllerRef.current = controller;
    const generation = genRef.current;
    const targetScope = scopeKey;
    const currentSnapshot = activeSnapshot;
    const { queryString, isoStartDate, isoEndDate, take } =
      buildReviewQueueQuery({
        startDate: appliedStartDate,
        endDate: appliedEndDate,
        campaignId,
        bucket,
        cursor: currentSnapshot.nextCursor,
        take: REVIEW_QUEUE_DEFAULT_TAKE,
      });

    setLoadingMore(true);
    setMoreError("");
    setCursorStale(false);

    try {
      const [raw] = await readProtectedSnapshot([
        api(
          `${base}/analytics/review-queue${queryString}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || genRef.current !== generation) return;

      const validated = validateReviewQueueResponse(raw, {
        organizationId,
        startDate: isoStartDate,
        endDate: isoEndDate,
        campaignId: campaignId || null,
        bucket,
        take,
        asOfUtcDay: currentSnapshot.meta.asOfUtcDay,
      });
      if (!validated.ok) {
        if (validated.code === "UTC_DAY_ROLLOVER") {
          setCursorStale(true);
          setMoreError(
            "The UTC day changed while paging. Restart from the first page to refresh counts.",
          );
          return;
        }
        setMoreError(
          "Next page could not be validated. Existing rows were kept.",
        );
        return;
      }

      setSnapshot((prev) => {
        if (!prev || prev.scopeKey !== targetScope) return prev;
        if (prev.meta.asOfUtcDay !== validated.data.asOfUtcDay) {
          setCursorStale(true);
          setMoreError(
            "The UTC day changed while paging. Restart from the first page to refresh counts.",
          );
          return prev;
        }
        const seen = new Set(prev.items.map((r) => r.id));
        if (validated.data.items.some((r) => seen.has(r.id))) {
          setMoreError(
            "Next page contained duplicate records. Restart from the first page.",
          );
          setCursorStale(true);
          return prev;
        }
        const countsChanged =
          prev.countsShifted ||
          prev.meta.counts.all !== validated.data.counts.all ||
          prev.meta.selectedBucketTotal !== validated.data.selectedBucketTotal;
        return {
          scopeKey: targetScope,
          meta: validated.data,
          items: [...prev.items, ...validated.data.items],
          nextCursor: validated.data.nextCursor,
          countsShifted: countsChanged,
        };
      });
    } catch (e) {
      if (controller.signal.aborted || genRef.current !== generation) return;
      if (accessDenied(e)) {
        const status = (e as { status?: number })?.status;
        setSnapshot(null);
        setError("");
        setMoreError("");
        setCursorStale(false);
        onAccessRevoked(status === 401 ? "session" : "access");
        return;
      }
      const status = (e as { status?: number })?.status;
      if (status === 400) {
        setCursorStale(true);
        setMoreError(
          "This page cursor is invalid, expired, or from a previous UTC day. Restart from the first page.",
        );
        return;
      }
      setMoreError(
        "Could not load the next page. Previously loaded rows were kept.",
      );
    } finally {
      if (
        moreControllerRef.current === controller &&
        genRef.current === generation
      ) {
        moreControllerRef.current = null;
        setLoadingMore(false);
      }
    }
  }

  if (!canRead) return null;

  const meta = activeSnapshot?.meta ?? null;

  return (
    <section
      className={`panel usage-panel analytics-panel ${styles.section}`}
      aria-labelledby={headingId}
    >
      <div className={styles.toggleRow}>
        <h2 id={headingId} className={styles.srOnly}>
          Review queue &amp; planning risk
        </h2>
        <button
          type="button"
          className={`button secondary ${styles.collapseButton}`}
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? "▾" : "▸"} Review queue &amp; planning risk
        </button>
        {!expanded && (
          <span className={styles.metaNote}>
            On-demand read-only view — no request runs until opened.
          </span>
        )}
      </div>

      {expanded && (
        <div id={bodyId} className={styles.body}>
          <p className={styles.disclosure}>
            Current items in <strong>REVIEW</strong> grouped by internal planned
            date against a single server UTC calendar day. Earlier hours of
            today count as <strong>Planned today</strong>. The date range
            filters <strong>ContentItem.createdAt (UTC)</strong>, not planned
            dates, with no 30-day fallback. Internal plans only — never missed
            provider publishes, elapsed review time, or historical status.
          </p>

          {draftDirty && (
            <p className={styles.metaNote} role="status">
              Date filter edits are unapplied. Showing review queue counts for
              the last applied creation-date range.
            </p>
          )}

          <div className={styles.controlsRow}>
            <button
              type="button"
              className="button secondary"
              disabled={loading || loadingMore}
              onClick={() => void loadFirstPage()}
            >
              Refresh
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={bucket === "ALL"}
              onClick={() => setBucket("ALL")}
            >
              Reset
            </button>
          </div>

          {error && (
            <div className={styles.errorBox}>
              <p className="alert error" role="alert">
                {error}
              </p>
              <div className={styles.controlsRow}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void loadFirstPage()}
                >
                  Retry review queue
                </button>
              </div>
            </div>
          )}

          {loading && !meta ? (
            <p className="muted" role="status">
              Loading review queue…
            </p>
          ) : (
            meta && (
              <>
                <p className={styles.metaNote}>
                  <strong>As of:</strong>{" "}
                  {formatReviewQueueUtcTimestamp(meta.asOfUtc)} (UTC day{" "}
                  {meta.asOfUtcDay}) · <strong>Creation range:</strong>{" "}
                  {formatReviewQueueWindow(
                    meta.filters.startDate,
                    meta.filters.endDate,
                  )}
                  {meta.filters.campaignName
                    ? ` · Campaign: ${meta.filters.campaignName}`
                    : " · All workspace campaigns"}
                </p>

                {meta.dataQuality.foreignOrMissingCampaignExcluded > 0 && (
                  <p className={styles.metaNote} role="status">
                    Excluded {meta.dataQuality.foreignOrMissingCampaignExcluded}{" "}
                    review item
                    {meta.dataQuality.foreignOrMissingCampaignExcluded === 1
                      ? ""
                      : "s"}{" "}
                    referencing a missing or foreign campaign.
                  </p>
                )}

                <div
                  className={styles.bucketGrid}
                  role="group"
                  aria-label="Filter review queue by planned UTC date"
                >
                  {(
                    [
                      ["ALL", meta.counts.all, "All items currently in REVIEW"],
                      [
                        "OVERDUE_PLAN",
                        meta.counts.overduePlan,
                        "Planned before today UTC",
                      ],
                      [
                        "DUE_TODAY",
                        meta.counts.dueToday,
                        "Includes earlier hours today UTC",
                      ],
                      [
                        "LATER_PLAN",
                        meta.counts.laterPlan,
                        "Planned tomorrow UTC or later",
                      ],
                      [
                        "UNSCHEDULED",
                        meta.counts.unscheduled,
                        "No planned date recorded",
                      ],
                    ] as const
                  ).map(([key, value, hint]) => (
                    <button
                      key={key}
                      type="button"
                      className={styles.bucketBtn}
                      aria-pressed={bucket === key}
                      onClick={() => setBucket(key)}
                    >
                      <span>{REVIEW_QUEUE_BUCKET_LABELS[key]}</span>
                      <strong>{value}</strong>
                      <small>{hint}</small>
                    </button>
                  ))}
                </div>

                <p className={styles.metaNote} role="status" aria-live="polite">
                  Showing {activeSnapshot?.items.length ?? 0} loaded of{" "}
                  {meta.selectedBucketTotal} matching item
                  {meta.selectedBucketTotal === 1 ? "" : "s"} in{" "}
                  {REVIEW_QUEUE_BUCKET_LABELS[bucket]}.
                  {activeSnapshot?.countsShifted
                    ? " Counts reflect the latest page snapshot."
                    : ""}
                </p>

                {meta.counts.all === 0 ? (
                  <p className="muted">
                    No content items are currently in REVIEW for the applied
                    creation-date range.
                  </p>
                ) : meta.selectedBucketTotal === 0 ? (
                  <div className={styles.errorBox}>
                    <p className="muted">
                      No review items match the selected planning bucket.
                    </p>
                    <div className={styles.controlsRow}>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setBucket("ALL")}
                      >
                        Show all review items
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="content-table-wrap">
                    <table
                      className="content-table"
                      aria-label="Review queue items ordered by earliest planned UTC date"
                    >
                      <thead>
                        <tr>
                          <th scope="col">Title</th>
                          <th scope="col">Revision</th>
                          <th scope="col">Platform</th>
                          <th scope="col">Planned date (UTC)</th>
                          <th scope="col">Planning bucket</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(activeSnapshot?.items ?? []).map((item) => (
                          <tr key={item.id}>
                            <td className={styles.wrapCell}>{item.title}</td>
                            <td>r{item.revision}</td>
                            <td className={styles.wrapCell}>{item.platform}</td>
                            <td>
                              {formatReviewQueueUtcTimestamp(item.plannedAt)}
                            </td>
                            <td>
                              <span
                                className={`${styles.badge} ${
                                  item.bucket === "OVERDUE_PLAN"
                                    ? styles.badgeOverdue
                                    : item.bucket === "DUE_TODAY"
                                      ? styles.badgeToday
                                      : ""
                                }`}
                              >
                                {REVIEW_QUEUE_SPECIFIC_LABELS[item.bucket]}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {moreError && (
                  <div className={styles.errorBox}>
                    <p className="alert error" role="alert">
                      {moreError}
                    </p>
                    <div className={styles.controlsRow}>
                      {cursorStale ? (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => void loadFirstPage()}
                        >
                          Restart from first page
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => void handleLoadMore()}
                        >
                          Retry load more
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {activeSnapshot?.nextCursor && !cursorStale && (
                  <div className={styles.controlsRow}>
                    <button
                      ref={loadMoreBtnRef}
                      type="button"
                      className="button secondary"
                      disabled={loadingMore || loading}
                      onClick={() => void handleLoadMore()}
                    >
                      {loadingMore ? "Loading more…" : "Load more"}
                    </button>
                  </div>
                )}
              </>
            )
          )}
        </div>
      )}
    </section>
  );
}
