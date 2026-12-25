"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import {
  buildContentOutcomeItemsQuery,
  formatOutcomeWindowRange,
  validateContentItemOutcomesDetailResponse,
  validateContentOutcomeItemsResponse,
  type ContentItemOutcomesDetailResponse,
  type ContentOutcomeGroupItem,
  type ContentOutcomeItemsResponse,
  type SelectedOutcomeGroup,
} from "./analytics-content-helpers";
import styles from "./analytics-content.module.css";

const ITEMS_PAGE_TAKE = 25;

const EVIDENCE_LABELS: Record<string, string> = {
  CONFIRMED: "Confirmed",
  FAILED: "Failed",
  UNCERTAIN: "Uncertain",
  ABSENT: "No linked attempt",
};

function fmtUtc(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export default function AnalyticsContentDrilldown({
  base,
  role,
  organizationId,
  group,
  onBackToSummary,
  onAccessRevoked,
}: {
  base: string;
  role: string;
  organizationId: string;
  group: SelectedOutcomeGroup;
  onBackToSummary: () => void;
  onAccessRevoked: (kind?: "access" | "session") => void;
}) {
  const [statusFilter, setStatusFilter] = useState("");
  const [listSnapshot, setListSnapshot] = useState<{
    scopeKey: string;
    data: ContentOutcomeItemsResponse;
  } | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");
  const [moreError, setMoreError] = useState("");

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [detailSnapshot, setDetailSnapshot] = useState<{
    scopeKey: string;
    data: ContentItemOutcomesDetailResponse;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailMissing, setDetailMissing] = useState(false);

  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);
  const itemTriggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const listGenRef = useRef(0);
  const detailGenRef = useRef(0);
  const listControllerRef = useRef<AbortController | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const detailControllerRef = useRef<AbortController | null>(null);

  const headingId = useId();
  const statusSelectId = useId();
  const detailHeadingId = useId();

  const groupScopeKey = JSON.stringify([
    base,
    role,
    group.period,
    group.startDate ?? "",
    group.endDate ?? "",
    group.campaignId,
    group.isUnknownPlatform ? null : group.platform,
    group.isUnknownFormat ? null : group.format,
    statusFilter,
  ]);

  const detailScopeKey = selectedItemId
    ? `${groupScopeKey}|item:${selectedItemId}`
    : "";

  // Zero stale rows rendered on first new frame after scope changes.
  const listData =
    listSnapshot?.scopeKey === groupScopeKey ? listSnapshot.data : null;
  const detailData =
    selectedItemId && detailSnapshot?.scopeKey === detailScopeKey
      ? detailSnapshot.data
      : null;

  useEffect(() => {
    setSelectedItemId(null);
    setDetailSnapshot(null);
    setDetailError("");
    setDetailMissing(false);
    setMoreError("");
    requestAnimationFrame(() => {
      listHeadingRef.current?.focus();
    });
  }, [
    base,
    role,
    group.period,
    group.startDate,
    group.endDate,
    group.campaignId,
    group.platform,
    group.format,
    group.isUnknownPlatform,
    group.isUnknownFormat,
  ]);

  const loadList = useCallback(async () => {
    listControllerRef.current?.abort();
    listControllerRef.current = null;
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    setLoadingMore(false);

    if (!organizationId) {
      setLoadingList(false);
      setListSnapshot(null);
      return;
    }

    const controller = new AbortController();
    listControllerRef.current = controller;
    const gen = ++listGenRef.current;
    const targetScope = groupScopeKey;

    setLoadingList(true);
    setListError("");
    setMoreError("");

    try {
      const qs = buildContentOutcomeItemsQuery({
        group,
        status: statusFilter || undefined,
        take: ITEMS_PAGE_TAKE,
      });
      const [raw] = await readProtectedSnapshot([
        api(
          `${base}/analytics/content-outcomes/items${qs}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || listGenRef.current !== gen) return;
      const validated = validateContentOutcomeItemsResponse(raw, {
        organizationId,
        group,
        status: statusFilter || null,
        take: ITEMS_PAGE_TAKE,
      });
      if (!validated.ok) {
        setListSnapshot(null);
        setListError("Item list could not be validated. Please retry.");
        return;
      }
      setListSnapshot({ scopeKey: targetScope, data: validated.data });
    } catch (e) {
      if (controller.signal.aborted || listGenRef.current !== gen) return;
      if (accessDenied(e)) {
        const status = (e as { status?: number })?.status;
        setListSnapshot(null);
        setListError("");
        onAccessRevoked(status === 401 ? "session" : "access");
        return;
      }
      setListSnapshot(null);
      setListError("Could not load items for this group. Please retry.");
    } finally {
      if (
        listControllerRef.current === controller &&
        listGenRef.current === gen
      ) {
        listControllerRef.current = null;
        setLoadingList(false);
      }
    }
  }, [
    base,
    group,
    groupScopeKey,
    onAccessRevoked,
    organizationId,
    statusFilter,
  ]);

  const loadMore = useCallback(async () => {
    if (!listData?.nextCursor || loadingMore || loadingList) return;
    moreControllerRef.current?.abort();
    const controller = new AbortController();
    moreControllerRef.current = controller;
    const gen = listGenRef.current;
    const targetScope = groupScopeKey;

    setLoadingMore(true);
    setMoreError("");

    try {
      const qs = buildContentOutcomeItemsQuery({
        group,
        status: statusFilter || undefined,
        cursor: listData.nextCursor,
        take: ITEMS_PAGE_TAKE,
      });
      const [raw] = await readProtectedSnapshot([
        api(
          `${base}/analytics/content-outcomes/items${qs}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || listGenRef.current !== gen) return;
      const validated = validateContentOutcomeItemsResponse(raw, {
        organizationId,
        group,
        status: statusFilter || null,
        take: ITEMS_PAGE_TAKE,
      });
      if (!validated.ok) {
        setMoreError("Next page could not be validated. Retry loading more.");
        return;
      }
      setListSnapshot((prev) => {
        if (!prev || prev.scopeKey !== targetScope) return prev;
        const existingIds = new Set(prev.data.items.map((r) => r.id));
        const appended = validated.data.items.filter(
          (r) => !existingIds.has(r.id),
        );
        return {
          scopeKey: targetScope,
          data: {
            ...validated.data,
            items: [...prev.data.items, ...appended],
          },
        };
      });
    } catch (e) {
      if (controller.signal.aborted || listGenRef.current !== gen) return;
      if (accessDenied(e)) {
        const status = (e as { status?: number })?.status;
        setListSnapshot(null);
        setMoreError("");
        onAccessRevoked(status === 401 ? "session" : "access");
        return;
      }
      const msg = (e as Error)?.message || "";
      setMoreError(
        /expired/i.test(msg)
          ? "This page cursor has expired. Reload the list from page 1."
          : "Could not load more items. Please retry.",
      );
    } finally {
      if (moreControllerRef.current === controller) {
        moreControllerRef.current = null;
        setLoadingMore(false);
      }
    }
  }, [
    base,
    group,
    groupScopeKey,
    listData,
    loadingList,
    loadingMore,
    onAccessRevoked,
    organizationId,
    statusFilter,
  ]);

  const loadDetail = useCallback(
    async (itemId: string) => {
      detailControllerRef.current?.abort();
      const controller = new AbortController();
      detailControllerRef.current = controller;
      const gen = ++detailGenRef.current;
      const targetScope = `${groupScopeKey}|item:${itemId}`;

      setLoadingDetail(true);
      setDetailError("");
      setDetailMissing(false);

      try {
        const sp = new URLSearchParams();
        if (group.campaignId) sp.set("campaignId", group.campaignId);
        const qs = sp.toString() ? `?${sp.toString()}` : "";
        const [raw] = await readProtectedSnapshot([
          api(
            `${base}/analytics/content-outcomes/items/${encodeURIComponent(itemId)}${qs}`,
            "GET",
            undefined,
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted || detailGenRef.current !== gen) return;
        const validated = validateContentItemOutcomesDetailResponse(raw, {
          organizationId,
          contentId: itemId,
          group,
        });
        if (!validated.ok) {
          setDetailSnapshot(null);
          setDetailError("Item outcomes could not be validated. Please retry.");
          return;
        }
        setDetailSnapshot({ scopeKey: targetScope, data: validated.data });
      } catch (e) {
        if (controller.signal.aborted || detailGenRef.current !== gen) return;
        const status = (e as { status?: number })?.status;
        if (status === 401 || status === 403) {
          setDetailSnapshot(null);
          setDetailError("");
          onAccessRevoked(status === 401 ? "session" : "access");
          return;
        }
        if (status === 404) {
          // Distinguish missing/unavailable item from authorized workspace list
          setDetailSnapshot(null);
          setDetailMissing(true);
          setDetailError("This item is no longer available in this workspace.");
          return;
        }
        setDetailSnapshot(null);
        setDetailError(
          "Could not load recorded publication outcomes for this item.",
        );
      } finally {
        if (
          detailControllerRef.current === controller &&
          detailGenRef.current === gen
        ) {
          detailControllerRef.current = null;
          setLoadingDetail(false);
        }
      }
    },
    [base, group, groupScopeKey, onAccessRevoked, organizationId],
  );

  useEffect(() => {
    void loadList();
    return () => {
      listControllerRef.current?.abort();
      moreControllerRef.current?.abort();
      detailControllerRef.current?.abort();
    };
  }, [loadList]);

  useEffect(() => {
    if (!selectedItemId) {
      detailControllerRef.current?.abort();
      return;
    }
    void loadDetail(selectedItemId);
    requestAnimationFrame(() => {
      detailHeadingRef.current?.focus();
    });
  }, [selectedItemId, loadDetail]);

  function closeDetail() {
    const returnId = selectedItemId;
    detailControllerRef.current?.abort();
    setSelectedItemId(null);
    setDetailSnapshot(null);
    setDetailError("");
    setDetailMissing(false);
    requestAnimationFrame(() => {
      if (returnId && itemTriggerRefs.current[returnId]) {
        itemTriggerRefs.current[returnId]?.focus();
      } else {
        listHeadingRef.current?.focus();
      }
    });
  }

  return (
    <div
      className={styles.drilldownBox}
      role="region"
      aria-labelledby={headingId}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h3 id={headingId} ref={listHeadingRef} tabIndex={-1}>
            Items: {group.platformLabel} · {group.formatLabel} (
            {group.periodLabel})
          </h3>
          <p className={styles.subtitle}>
            Window:{" "}
            {formatOutcomeWindowRange(
              group.displayStartDate,
              group.displayEndDate,
            )}
            {group.campaignName ? ` · Campaign: ${group.campaignName}` : ""}
            {listData
              ? ` · Showing ${listData.items.length} of ${listData.totalCount}`
              : ""}
          </p>
        </div>
        <div className={styles.controls}>
          <label className={styles.toggleLabel} htmlFor={statusSelectId}>
            Status
            <select
              id={statusSelectId}
              className={styles.compactSelect}
              value={statusFilter}
              onChange={(e) => {
                setSelectedItemId(null);
                setStatusFilter(e.target.value);
              }}
            >
              <option value="">All statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="REVIEW">Review</option>
              <option value="APPROVED">Approved</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
          <button
            type="button"
            className="button secondary"
            onClick={onBackToSummary}
          >
            Back to content outcomes
          </button>
        </div>
      </div>

      {listError && (
        <div className={styles.errorBox}>
          <p className="alert error" role="alert">
            {listError}
          </p>
          <div className={styles.actionRow}>
            <button
              type="button"
              className="button secondary"
              onClick={() => void loadList()}
            >
              Retry item list
            </button>
          </div>
        </div>
      )}

      {loadingList && !listData ? (
        <p className="muted" role="status">
          Loading matching content items…
        </p>
      ) : listData && listData.items.length === 0 ? (
        <p className="muted">
          No content items match this group and status filter.
        </p>
      ) : (
        listData && (
          <>
            <div className="content-table-wrap">
              <table
                className="content-table"
                aria-label="Content items in selected platform and format group"
              >
                <thead>
                  <tr>
                    <th scope="col">Title &amp; revision</th>
                    <th scope="col">Status</th>
                    <th scope="col">Publication evidence</th>
                    <th scope="col">Renders (not publishes)</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {listData.items.map((item: ContentOutcomeGroupItem) => (
                    <tr key={item.id}>
                      <td className={styles.wrapCell}>
                        <b>{item.title}</b>
                        <small>
                          Rev {item.revision} · Created {fmtUtc(item.createdAt)}
                        </small>
                      </td>
                      <td>
                        <span className={styles.badge}>{item.status}</span>
                      </td>
                      <td className={styles.wrapCell}>
                        {item.intentCount === 0
                          ? "No intents"
                          : `${item.confirmedAttemptCount} confirmed · ${item.failedAttemptCount} failed`}
                        {item.intentCount > 0 && (
                          <small>
                            {item.uncertainAttemptCount} uncertain ·{" "}
                            {item.noAttemptIntentCount} absent
                          </small>
                        )}
                      </td>
                      <td>{item.renderSucceededCount} succeeded</td>
                      <td>
                        <button
                          ref={(el) => {
                            itemTriggerRefs.current[item.id] = el;
                          }}
                          type="button"
                          className="button secondary"
                          aria-pressed={selectedItemId === item.id}
                          onClick={() => setSelectedItemId(item.id)}
                        >
                          Inspect outcomes
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {moreError && (
              <div className={styles.errorBox}>
                <p className="alert error" role="alert">
                  {moreError}
                </p>
                <div className={styles.actionRow}>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() =>
                      /expired/i.test(moreError)
                        ? void loadList()
                        : void loadMore()
                    }
                  >
                    {/expired/i.test(moreError)
                      ? "Reload first page"
                      : "Retry load more items"}
                  </button>
                </div>
              </div>
            )}

            {listData.nextCursor && (
              <div className={styles.actionRow}>
                <button
                  type="button"
                  className="button secondary"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore ? "Loading more items…" : "Load more items"}
                </button>
                <span className={styles.metaNote}>
                  {listData.snapshotLimitation}
                </span>
              </div>
            )}
          </>
        )
      )}

      {selectedItemId && (
        <div
          className={styles.detailBox}
          role="region"
          aria-labelledby={detailHeadingId}
        >
          <div className={styles.header}>
            <h4 id={detailHeadingId} ref={detailHeadingRef} tabIndex={-1}>
              Recorded publication outcomes
              {detailData ? `: ${detailData.item.title}` : ""}
            </h4>
            <button
              type="button"
              className="button secondary"
              onClick={closeDetail}
            >
              Back to item list
            </button>
          </div>

          {detailError && (
            <div className={styles.errorBox}>
              <p className="alert error" role="alert">
                {detailError}
              </p>
              {!detailMissing && (
                <div className={styles.actionRow}>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => void loadDetail(selectedItemId)}
                  >
                    Retry item outcomes
                  </button>
                </div>
              )}
            </div>
          )}

          {loadingDetail && !detailData ? (
            <p className="muted" role="status">
              Loading recorded publication outcomes…
            </p>
          ) : (
            detailData && (
              <>
                <p className={styles.disclosure}>
                  <strong>Current item:</strong> Rev {detailData.item.revision}{" "}
                  · {detailData.item.status} · {detailData.item.platform} ·{" "}
                  {detailData.item.format}
                  {detailData.item.campaignName
                    ? ` · Campaign: ${detailData.item.campaignName}`
                    : ""}
                  {" · "}
                  {detailData.snapshotLimitation}
                </p>

                <div className={styles.kpiGrid}>
                  <div className={styles.kpiCard}>
                    <span>Current rev ({detailData.item.revision})</span>
                    <strong>
                      {detailData.publicationSummary.currentRevision.confirmed}{" "}
                      confirmed
                    </strong>
                    <small>
                      {detailData.publicationSummary.currentRevision.failed}{" "}
                      failed ·{" "}
                      {detailData.publicationSummary.currentRevision.uncertain}{" "}
                      uncertain ·{" "}
                      {detailData.publicationSummary.currentRevision.absent}{" "}
                      absent
                    </small>
                  </div>
                  <div className={styles.kpiCard}>
                    <span>Earlier revisions</span>
                    <strong>
                      {detailData.publicationSummary.earlierRevisions.confirmed}{" "}
                      confirmed
                    </strong>
                    <small>
                      {detailData.publicationSummary.earlierRevisions.failed}{" "}
                      failed ·{" "}
                      {detailData.publicationSummary.earlierRevisions.uncertain}{" "}
                      uncertain ·{" "}
                      {detailData.publicationSummary.earlierRevisions.absent}{" "}
                      absent
                    </small>
                  </div>
                  <div className={styles.kpiCard}>
                    <span>Render records (not publishes)</span>
                    <strong>{detailData.renderSummary.succeeded}</strong>
                    <small>
                      {detailData.renderSummary.currentRevisionSucceeded} on
                      current rev · {detailData.renderSummary.failed} failed ·{" "}
                      {detailData.renderSummary.approved} approved
                    </small>
                  </div>
                </div>

                {(detailData.dataQuality.inconsistentAttemptLinksExcluded > 0 ||
                  detailData.dataQuality.inconsistentScheduleLinksExcluded >
                    0 ||
                  detailData.dataQuality.anomalousRevisionCount > 0) && (
                  <p className={styles.metaNote} role="status">
                    Data integrity exclusions:{" "}
                    {detailData.dataQuality.inconsistentAttemptLinksExcluded}{" "}
                    inconsistent attempt link(s),{" "}
                    {detailData.dataQuality.inconsistentScheduleLinksExcluded}{" "}
                    inconsistent schedule link(s),{" "}
                    {detailData.dataQuality.anomalousRevisionCount} anomalous
                    revision record(s).
                  </p>
                )}

                {detailData.intents.length === 0 ? (
                  <p className="muted">
                    No publication intents are recorded for this item. Renders
                    never imply publication.
                  </p>
                ) : (
                  <div className="content-table-wrap">
                    <table
                      className="content-table"
                      aria-label="Recorded publication intents and outcomes"
                    >
                      <thead>
                        <tr>
                          <th scope="col">Revision</th>
                          <th scope="col">Intent status</th>
                          <th scope="col">Schedule</th>
                          <th scope="col">Outcome evidence</th>
                          <th scope="col">Safe code</th>
                          <th scope="col">Recorded UTC</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.intents.map((intent) => (
                          <tr key={intent.id}>
                            <td>
                              Rev {intent.contentRevision}
                              <small>
                                {intent.revisionScope === "CURRENT"
                                  ? "Current revision"
                                  : "Earlier revision"}
                              </small>
                            </td>
                            <td>{intent.intentStatus}</td>
                            <td>{intent.scheduleStatus ?? "None"}</td>
                            <td>
                              <strong>
                                {EVIDENCE_LABELS[intent.evidenceCategory] ??
                                  intent.evidenceCategory}
                              </strong>
                              {intent.attemptStatus && (
                                <small>{intent.attemptStatus}</small>
                              )}
                            </td>
                            <td>{intent.attemptOutcomeCode ?? "—"}</td>
                            <td>
                              {fmtUtc(
                                intent.attemptCompletedAt ?? intent.createdAt,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailData.publicationSummary.intentsTruncated && (
                  <p className={styles.metaNote}>
                    Showing {detailData.publicationSummary.returnedIntentCount}{" "}
                    most recent intents of{" "}
                    {detailData.publicationSummary.totalIntentCount}. Summary
                    counts cover all valid intents.
                  </p>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}
