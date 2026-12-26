"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { canReadInternalAnalytics } from "./analytics-helpers";
import {
  REVIEW_QUEUE_AGE_LABELS,
  REVIEW_QUEUE_AGE_SPECIFIC_LABELS,
  REVIEW_QUEUE_BUCKET_LABELS,
  REVIEW_QUEUE_DEFAULT_TAKE,
  REVIEW_QUEUE_SORT_LABELS,
  REVIEW_QUEUE_SPECIFIC_LABELS,
  buildReviewQueueQuery,
  buildReviewQueueScopeKey,
  extractReviewQueueOrgId,
  formatReviewQueueRequestedAt,
  formatReviewQueueUtcTimestamp,
  formatReviewQueueWaitDays,
  formatReviewQueueWindow,
  validateReviewQueueResponse,
  type ReviewQueueAgeBucket,
  type ReviewQueueBucket,
  type ReviewQueueItem,
  type ReviewQueueResponse,
  type ReviewQueueSortOrder,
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
  const [ageBucket, setAgeBucket] = useState<ReviewQueueAgeBucket>("ALL");
  const [sortOrder, setSortOrder] =
    useState<ReviewQueueSortOrder>("PLANNED_ASC");
  const [snapshot, setSnapshot] = useState<ReviewQueueSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [cursorStale, setCursorStale] = useState(false);
  const [statusNotice, setStatusNotice] = useState("");

  const headingId = useId();
  const bodyId = useId();
  const sortSelectId = useId();
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const refreshLockRef = useRef(false);
  const loadMoreBtnRef = useRef<HTMLButtonElement | null>(null);

  const scopeKey = buildReviewQueueScopeKey({
    base,
    role,
    startDate: appliedStartDate,
    endDate: appliedEndDate,
    campaignId,
    bucket,
    ageBucket,
    sort: sortOrder,
  });

  // Never render stale rows on the first new frame after scope/filter/bucket changes.
  const activeSnapshot =
    canRead && expanded && snapshot?.scopeKey === scopeKey ? snapshot : null;

  const cancelAll = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    refreshLockRef.current = false;
    setLoading(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => {
    genRef.current += 1;
    cancelAll();
    setSnapshot(null);
    setBucket("ALL");
    setAgeBucket("ALL");
    setSortOrder("PLANNED_ASC");
    setError("");
    setMoreError("");
    setCursorStale(false);
    setStatusNotice("");
  }, [base, role, cancelAll]);

  useEffect(() => {
    genRef.current += 1;
    cancelAll();
    setSnapshot(null);
    setError("");
    setMoreError("");
    setCursorStale(false);
    setStatusNotice("");
  }, [
    appliedStartDate,
    appliedEndDate,
    campaignId,
    bucket,
    ageBucket,
    sortOrder,
    cancelAll,
  ]);

  useEffect(() => {
    if (accessRevoked) {
      genRef.current += 1;
      cancelAll();
      setSnapshot(null);
      setError("");
      setMoreError("");
      setCursorStale(false);
      setStatusNotice("");
    }
  }, [accessRevoked, cancelAll]);

  useEffect(() => {
    return () => {
      genRef.current += 1;
      controllerRef.current?.abort();
      moreControllerRef.current?.abort();
      refreshLockRef.current = false;
    };
  }, []);

  const loadFirstPage = useCallback(
    async (options?: { manualRefresh?: boolean }) => {
      if (options?.manualRefresh && refreshLockRef.current) return;
      cancelAll();
      if (!canRead || !expanded || !organizationId) return;

      const controller = new AbortController();
      controllerRef.current = controller;
      refreshLockRef.current = true;
      const generation = ++genRef.current;
      const targetScope = scopeKey;
      const { queryString, isoStartDate, isoEndDate, take } =
        buildReviewQueueQuery({
          startDate: appliedStartDate,
          endDate: appliedEndDate,
          campaignId,
          bucket,
          ageBucket,
          sort: sortOrder,
          take: REVIEW_QUEUE_DEFAULT_TAKE,
        });

      setLoading(true);
      setError("");
      setMoreError("");
      setCursorStale(false);
      if (options?.manualRefresh) {
        setStatusNotice("Refreshing review queue…");
      }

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
          ageBucket,
          sort: sortOrder,
          take,
        });
        if (!validated.ok) {
          setSnapshot(null);
          setStatusNotice("");
          setError(
            "Review queue data could not be validated. Retry to reload.",
          );
          return;
        }

        setSnapshot({
          scopeKey: targetScope,
          meta: validated.data,
          items: validated.data.items,
          nextCursor: validated.data.nextCursor,
          countsShifted: false,
        });
        if (options?.manualRefresh) {
          setStatusNotice(
            `Queue refreshed at ${formatReviewQueueUtcTimestamp(validated.data.asOfUtc)}.`,
          );
        }
      } catch (e) {
        if (controller.signal.aborted || genRef.current !== generation) return;
        if (accessDenied(e)) {
          const status = (e as { status?: number })?.status;
          setSnapshot(null);
          setError("");
          setMoreError("");
          setCursorStale(false);
          setStatusNotice("");
          onAccessRevoked(status === 401 ? "session" : "access");
          return;
        }
        setSnapshot(null);
        setStatusNotice("");
        setError("Could not load review queue. Please try again.");
      } finally {
        if (
          controllerRef.current === controller &&
          genRef.current === generation
        ) {
          controllerRef.current = null;
          refreshLockRef.current = false;
          setLoading(false);
        }
      }
    },
    [
      ageBucket,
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
      sortOrder,
    ],
  );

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
        ageBucket,
        sort: sortOrder,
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
        ageBucket,
        sort: sortOrder,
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
          prev.meta.selectedBucketTotal !==
            validated.data.selectedBucketTotal ||
          prev.meta.selectedAgeTotal !== validated.data.selectedAgeTotal;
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
        setStatusNotice("");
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
  const filtersModified =
    bucket !== "ALL" || ageBucket !== "ALL" || sortOrder !== "PLANNED_ASC";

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
            date and matched <strong>content.review_requested</strong> audit
            waiting age (whole elapsed UTC calendar days for the exact current
            revision). Earlier hours of today count as{" "}
            <strong>Planned today</strong>. Age groups are triage signals, not
            SLA breaches. Missing or invalid audit evidence appears as{" "}
            <strong>Unknown</strong> — never item creation, planned, approval,
            or update time. The date range filters{" "}
            <strong>ContentItem.createdAt (UTC)</strong>, not planned dates,
            with no 30-day fallback. Each page uses a read-only snapshot; across
            pages, queue rows may change.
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
              disabled={loading}
              onClick={() => void loadFirstPage({ manualRefresh: true })}
            >
              Refresh
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={!filtersModified}
              onClick={() => {
                setBucket("ALL");
                setAgeBucket("ALL");
                setSortOrder("PLANNED_ASC");
              }}
            >
              Reset
            </button>
            <label className={styles.sortControl} htmlFor={sortSelectId}>
              <span>Order by</span>
              <select
                id={sortSelectId}
                value={sortOrder}
                onChange={(e) =>
                  setSortOrder(e.target.value as ReviewQueueSortOrder)
                }
              >
                <option value="PLANNED_ASC">
                  {REVIEW_QUEUE_SORT_LABELS.PLANNED_ASC}
                </option>
                <option value="REQUESTED_ASC">
                  {REVIEW_QUEUE_SORT_LABELS.REQUESTED_ASC}
                </option>
              </select>
            </label>
          </div>

          {statusNotice && (
            <p className={styles.metaNote} role="status" aria-live="polite">
              {statusNotice}
            </p>
          )}

          {error && (
            <div className={styles.errorBox}>
              <p className="alert error" role="alert">
                {error}
              </p>
              <div className={styles.controlsRow}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void loadFirstPage({ manualRefresh: true })}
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
                  <strong>Observed at:</strong>{" "}
                  {formatReviewQueueUtcTimestamp(meta.asOfUtc)} (UTC day{" "}
                  {meta.asOfUtcDay}) · <strong>Creation range:</strong>{" "}
                  {formatReviewQueueWindow(
                    meta.filters.startDate,
                    meta.filters.endDate,
                  )}
                  {meta.filters.campaignName
                    ? ` · Campaign: ${meta.filters.campaignName}`
                    : " · All workspace campaigns"}{" "}
                  · <strong>Active order:</strong>{" "}
                  {REVIEW_QUEUE_SORT_LABELS[meta.filters.sort]}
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

                <div className={styles.ageSection}>
                  <p className={styles.metaNote}>
                    <strong>Request age groups</strong> (triage waiting age, not
                    SLA breaches) for{" "}
                    <strong>{REVIEW_QUEUE_BUCKET_LABELS[bucket]}</strong> before
                    applying the age filter:
                  </p>
                  <div
                    className={styles.bucketGrid}
                    role="group"
                    aria-label="Filter review queue by request waiting age in UTC calendar days"
                  >
                    {(
                      [
                        ["ALL", meta.ageCounts.all, "All ages in bucket"],
                        ["TODAY", meta.ageCounts.today, "0 UTC calendar days"],
                        [
                          "DAYS_1_2",
                          meta.ageCounts.days1To2,
                          "1–2 UTC calendar days",
                        ],
                        [
                          "DAYS_3_6",
                          meta.ageCounts.days3To6,
                          "3–6 UTC calendar days",
                        ],
                        [
                          "DAYS_7_PLUS",
                          meta.ageCounts.days7Plus,
                          "7+ UTC calendar days",
                        ],
                        [
                          "UNKNOWN",
                          meta.ageCounts.unknown,
                          "No valid matching request",
                        ],
                      ] as const
                    ).map(([key, value, hint]) => (
                      <button
                        key={key}
                        type="button"
                        className={styles.bucketBtn}
                        aria-pressed={ageBucket === key}
                        onClick={() => setAgeBucket(key)}
                      >
                        <span>{REVIEW_QUEUE_AGE_LABELS[key]}</span>
                        <strong>{value}</strong>
                        <small>{hint}</small>
                      </button>
                    ))}
                  </div>
                </div>

                <p className={styles.metaNote} role="status" aria-live="polite">
                  Showing {activeSnapshot?.items.length ?? 0} loaded of{" "}
                  {meta.selectedAgeTotal} matching item
                  {meta.selectedAgeTotal === 1 ? "" : "s"} in{" "}
                  {REVIEW_QUEUE_BUCKET_LABELS[bucket]} ·{" "}
                  {REVIEW_QUEUE_AGE_LABELS[ageBucket]}.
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
                ) : meta.selectedAgeTotal === 0 ? (
                  <div className={styles.errorBox}>
                    <p className="muted">
                      No review items match the selected request age group.
                    </p>
                    <div className={styles.controlsRow}>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setAgeBucket("ALL")}
                      >
                        Show all ages
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="content-table-wrap">
                    <table
                      className="content-table"
                      aria-label={`Review queue items ordered by ${REVIEW_QUEUE_SORT_LABELS[meta.filters.sort]}`}
                    >
                      <thead>
                        <tr>
                          <th scope="col">Title</th>
                          <th scope="col">Revision</th>
                          <th scope="col">Platform</th>
                          <th scope="col">Planned date (UTC)</th>
                          <th scope="col">Planning bucket</th>
                          <th scope="col">Requested (UTC)</th>
                          <th scope="col">Wait (UTC days)</th>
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
                            <td>
                              {formatReviewQueueRequestedAt(
                                item.reviewRequestedAt,
                              )}
                            </td>
                            <td>
                              <span
                                className={`${styles.badge} ${
                                  item.ageBucket === "DAYS_7_PLUS"
                                    ? styles.badgeOverdue
                                    : item.ageBucket === "DAYS_3_6"
                                      ? styles.badgeToday
                                      : ""
                                }`}
                              >
                                {formatReviewQueueWaitDays(
                                  item.waitDaysUtc,
                                  item.ageBucket,
                                )}
                                {item.ageBucket !== "UNKNOWN"
                                  ? ` (${REVIEW_QUEUE_AGE_SPECIFIC_LABELS[item.ageBucket]})`
                                  : ""}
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
                          onClick={() =>
                            void loadFirstPage({ manualRefresh: true })
                          }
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
