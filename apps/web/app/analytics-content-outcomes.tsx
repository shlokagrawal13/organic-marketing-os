"use client";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { canReadInternalAnalytics } from "./analytics-helpers";
import AnalyticsContentDrilldown from "./analytics-content-drilldown";
import {
  DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE,
  buildExplorerCountSummary,
  deriveExplorerGroups,
  getContentOutcomeGroupKey,
  type ContentOutcomeExplorerState,
  type ContentOutcomePresenceFilter,
  type ContentOutcomeSortOrder,
} from "./analytics-content-explorer";
import {
  CONTENT_PRESENCE_LABELS,
  buildContentOutcomesQuery,
  buildContentOutcomesScopeKey,
  computeExportScopeHash,
  contentExportDigest,
  extractOrganizationIdFromBase,
  formatOutcomeApprovalRate,
  formatOutcomeDeltaLabel,
  formatOutcomeWindowRange,
  validateContentOutcomesResponse,
  validateExportedContentCsv,
  validateExportedContentJson,
  type ContentOutcomeGroup,
  type ContentOutcomesResponse,
  type SelectedOutcomeGroup,
} from "./analytics-content-helpers";
import styles from "./analytics-content.module.css";

export default function AnalyticsContentOutcomesPanel({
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
  const organizationId = extractOrganizationIdFromBase(base);

  const [comparePrevious, setComparePrevious] = useState(true);
  const [selectedGroup, setSelectedGroup] =
    useState<SelectedOutcomeGroup | null>(null);
  const [snapshot, setSnapshot] = useState<{
    scopeKey: string;
    data: ContentOutcomesResponse;
  } | null>(null);
  const [loading, setLoading] = useState(canRead);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [explorerState, setExplorerState] =
    useState<ContentOutcomeExplorerState>(
      DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE,
    );

  const headingId = useId();
  const exportNoteId = useId();
  const explorerSearchId = useId();
  const explorerPresenceId = useId();
  const explorerSortId = useId();
  const explorerSearchRef = useRef<HTMLInputElement | null>(null);
  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const exportControllerRef = useRef<AbortController | null>(null);
  const exportLockRef = useRef(false);
  const prevBaseRef = useRef(base);
  const lastGroupTriggerRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerKeyRef = useRef<string>("");
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const { queryString, isoStartDate, isoEndDate, bounded } =
    buildContentOutcomesQuery({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      campaignId,
      comparePrevious,
    });
  const scopeKey = buildContentOutcomesScopeKey({
    base,
    role,
    startDate: appliedStartDate,
    endDate: appliedEndDate,
    campaignId,
    comparePrevious,
  });

  // Never render stale rows on the first new frame after scope/filter changes.
  const data =
    canRead && snapshot?.scopeKey === scopeKey ? snapshot.data : null;

  useEffect(() => {
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    exportLockRef.current = false;
    setExporting(null);
    setExportError("");
    setExportNotice("");
    if (prevBaseRef.current !== base) {
      prevBaseRef.current = base;
      setComparePrevious(true);
    }
    setSnapshot(null);
    setSelectedGroup(null);
    setExplorerState(DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE);
    lastGroupTriggerRef.current = null;
    lastTriggerKeyRef.current = "";
    setError("");
  }, [base, role]);

  useEffect(() => {
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    exportLockRef.current = false;
    setExporting(null);
    setExportError("");
    setExportNotice("");
    setSelectedGroup(null);
    setExplorerState(DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE);
    lastGroupTriggerRef.current = null;
    lastTriggerKeyRef.current = "";
  }, [appliedStartDate, appliedEndDate, campaignId, comparePrevious]);

  useEffect(() => {
    if (draftDirty || accessRevoked) {
      exportControllerRef.current?.abort();
      exportControllerRef.current = null;
      exportLockRef.current = false;
      setExporting(null);
    }
    if (accessRevoked) {
      setExplorerState(DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE);
      setExportError("");
      setExportNotice("");
    }
  }, [draftDirty, accessRevoked]);

  useEffect(() => {
    return () => {
      exportControllerRef.current?.abort();
      exportControllerRef.current = null;
    };
  }, []);

  const loadOutcomes = useCallback(async () => {
    controllerRef.current?.abort();
    controllerRef.current = null;

    if (!canRead || !organizationId) {
      setLoading(false);
      setSnapshot(null);
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    const generation = ++genRef.current;
    const targetScope = scopeKey;
    const effectiveCompare = bounded && comparePrevious;

    setLoading(true);
    setError("");

    try {
      const [raw] = await readProtectedSnapshot([
        api(
          `${base}/analytics/content-outcomes${queryString}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || genRef.current !== generation) return;

      const validated = validateContentOutcomesResponse(raw, {
        organizationId,
        campaignId: campaignId || null,
        startDate: isoStartDate,
        endDate: isoEndDate,
        comparePrevious: effectiveCompare,
      });
      if (!validated.ok) {
        setSnapshot(null);
        setError(
          "Content outcomes could not be validated. Retry to refresh the report.",
        );
        return;
      }
      setSnapshot({ scopeKey: targetScope, data: validated.data });
    } catch (e) {
      if (controller.signal.aborted || genRef.current !== generation) return;
      if (accessDenied(e)) {
        const status = (e as { status?: number })?.status;
        setSnapshot(null);
        setError("");
        onAccessRevoked(status === 401 ? "session" : "access");
        return;
      }
      setSnapshot(null);
      setError("Could not load content outcomes. Please try again.");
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
    base,
    bounded,
    campaignId,
    canRead,
    comparePrevious,
    isoEndDate,
    isoStartDate,
    onAccessRevoked,
    organizationId,
    queryString,
    scopeKey,
  ]);

  useEffect(() => {
    void loadOutcomes();
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [loadOutcomes]);

  const canExport =
    canRead && !draftDirty && !loading && !error && Boolean(data) && !exporting;

  async function handleExport(format: "csv" | "json") {
    if (!canExport || exportLockRef.current || !data || !organizationId) return;
    exportLockRef.current = true;
    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const expectedScope = scopeKey;
    const effectiveCompare = bounded && comparePrevious;

    setExporting(format);
    setExportError("");
    setExportNotice("");

    try {
      const sp = new URLSearchParams();
      sp.set("format", format);
      if (isoStartDate) sp.set("startDate", isoStartDate);
      if (isoEndDate) sp.set("endDate", isoEndDate);
      if (campaignId) sp.set("campaignId", campaignId);
      if (bounded) sp.set("comparePrevious", String(effectiveCompare));

      const res = await fetch(
        `/api${base}/analytics/content-outcomes/export?${sp.toString()}`,
        {
          method: "GET",
          credentials: "include",
          signal: controller.signal,
          headers: { "X-Requested-With": "MarketingOS" },
        },
      );
      if (controller.signal.aborted || expectedScope !== scopeKey) return;

      if (!res.ok) {
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          setSnapshot(null);
          setSelectedGroup(null);
          setExplorerState(DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE);
          setExportError("");
          setExportNotice("");
          onAccessRevoked(res.status === 401 ? "session" : "access");
          return;
        }
        setExportError(
          res.status === 400
            ? "Check the export filters or narrow the report to 500 groups."
            : "Export temporarily unavailable.",
        );
        return;
      }

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const expectedPrefix = format === "csv" ? "text/csv" : "application/json";
      if (contentType.split(";")[0].trim() !== expectedPrefix) {
        setExportError("Export returned an unexpected content type.");
        return;
      }
      if (
        res.headers.get("x-analytics-content-complete") !==
        "COMPLETE_ALL_GROUPS"
      ) {
        setExportError("Export completeness header could not be verified.");
        return;
      }
      const expectedHash = await computeExportScopeHash({
        organizationId,
        startDate: isoStartDate,
        endDate: isoEndDate,
        campaignId: campaignId || null,
        comparePrevious: effectiveCompare,
      });
      if (controller.signal.aborted) return;
      const serverHash = res.headers.get("x-analytics-content-scope");
      if (!expectedHash || serverHash !== expectedHash) {
        setExportError("Export scope did not match the applied filters.");
        return;
      }

      const rawBytes = await res.arrayBuffer();
      if (controller.signal.aborted) return;
      const checksum = await contentExportDigest(rawBytes);
      if (controller.signal.aborted) return;
      if (checksum !== res.headers.get("x-analytics-content-sha256")) {
        setExportError("Export contents could not be verified.");
        return;
      }
      const text = new TextDecoder("utf-8", {
        ignoreBOM: true,
        fatal: true,
      }).decode(rawBytes);

      const expectedScopePayload = {
        organizationId,
        startDate: isoStartDate,
        endDate: isoEndDate,
        campaignId: campaignId || null,
        comparePrevious: effectiveCompare,
      };
      const check =
        format === "csv"
          ? validateExportedContentCsv(text, expectedScopePayload)
          : validateExportedContentJson(text, expectedScopePayload);
      if (!check.ok) {
        setExportError(check.error);
        return;
      }

      const filename =
        format === "csv"
          ? "content-outcomes-report.csv"
          : "content-outcomes-report.json";
      const blob = new Blob([text], {
        type:
          format === "csv"
            ? "text/csv;charset=utf-8"
            : "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setExportNotice(`Downloaded ${filename} (all matching groups).`);
    } catch (e) {
      if (controller.signal.aborted) return;
      setExportError("Export failed. No file was downloaded.");
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        exportLockRef.current = false;
        setExporting(null);
      }
    }
  }

  const explorer = useMemo(
    () =>
      deriveExplorerGroups(
        data?.groups ?? [],
        explorerState,
        Boolean(data?.comparisonAvailable),
      ),
    [data?.comparisonAvailable, data?.groups, explorerState],
  );

  const resetExplorer = useCallback(() => {
    setExplorerState(DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE);
    requestAnimationFrame(() => {
      explorerSearchRef.current?.focus();
    });
  }, []);

  if (!canRead) return null;

  const maxGroupTotal =
    explorer.visibleGroups.length > 0
      ? Math.max(1, ...explorer.visibleGroups.map((g) => g.current.total))
      : 1;

  return (
    <section
      className={`panel usage-panel analytics-panel ${styles.section}`}
      aria-labelledby={headingId}
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <div className="analytics-section-head">
            <h2 id={headingId}>Content outcomes by platform &amp; format</h2>
            {data && (
              <span className="pill">
                {data.dataQuality.returnedGroupCount} of{" "}
                {data.dataQuality.totalGroupCount} group
                {data.dataQuality.totalGroupCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <p className={styles.subtitle}>
            Current workflow status of content items created in each UTC period
            — not historical status as of that date, approval events, or
            audience engagement. Each item is counted once regardless of
            revisions, renders, or publication attempts.
          </p>
        </div>

        <div className={styles.controls}>
          <label className={styles.toggleLabel}>
            <input
              type="checkbox"
              checked={bounded && comparePrevious}
              disabled={!bounded}
              onChange={(e) => setComparePrevious(e.target.checked)}
            />
            Compare with prior UTC window
          </label>
          <button
            type="button"
            className="button secondary"
            disabled={!canExport}
            aria-describedby={exportNoteId}
            onClick={() => void handleExport("csv")}
          >
            {exporting === "csv" ? "Exporting CSV…" : "Export outcomes CSV"}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={!canExport}
            aria-describedby={exportNoteId}
            onClick={() => void handleExport("json")}
          >
            {exporting === "json" ? "Exporting JSON…" : "Export outcomes JSON"}
          </button>
        </div>
      </div>

      <p id={exportNoteId} className={styles.metaNote}>
        Exports include all matching groups (up to 500), regardless of local
        search, presence, or sort controls.
      </p>

      {exportError && (
        <p className="alert error" role="alert">
          {exportError}
        </p>
      )}
      {exportNotice && (
        <p className={styles.metaNote} role="status" aria-live="polite">
          {exportNotice}
        </p>
      )}
      {!bounded && (
        <p className={styles.metaNote}>
          Prior-period comparison requires both a start date and end date.
          Showing exact{" "}
          {appliedStartDate || appliedEndDate ? "open-ended" : "all-time"}{" "}
          window without converting to 30 days.
        </p>
      )}

      {draftDirty && (
        <p className={styles.metaNote} role="status">
          Date filter edits are unapplied. Displaying results for the last
          applied window; apply or reset filters before exporting.
        </p>
      )}

      {error && (
        <div className={styles.errorBox}>
          <p className="alert error" role="alert">
            {error}
          </p>
          <div className={styles.actionRow}>
            <button
              type="button"
              className="button secondary"
              onClick={() => void loadOutcomes()}
            >
              Retry content outcomes
            </button>
          </div>
        </div>
      )}

      {loading && !data ? (
        <p className="muted" role="status">
          Loading content outcomes by platform and format…
        </p>
      ) : (
        data && (
          <>
            <p className={styles.disclosure}>
              <strong>Window:</strong>{" "}
              {formatOutcomeWindowRange(
                data.window.startDate,
                data.window.endDate,
              )}
              {data.comparisonAvailable && data.previousWindow && (
                <>
                  {" · "}
                  <strong>Prior:</strong>{" "}
                  {formatOutcomeWindowRange(
                    data.previousWindow.startDate,
                    data.previousWindow.endDate,
                  )}
                </>
              )}
              {data.filters.campaignName
                ? ` · Campaign: ${data.filters.campaignName}`
                : " · All workspace campaigns"}
              {" · "}External reach, engagement, and revenue remain unavailable.
            </p>

            <div
              className={styles.kpiGrid}
              aria-label="Content outcomes summary"
            >
              <div className={styles.kpiCard}>
                <span>Created items</span>
                <strong>{data.totals.current.total}</strong>
                <small>
                  {data.comparisonAvailable && data.totals.comparison
                    ? `vs ${data.totals.previous?.total ?? 0} · ${formatOutcomeDeltaLabel(
                        data.totals.comparison.total.delta,
                        data.totals.comparison.total.baselineStatus,
                        data.totals.comparison.total.percentChange,
                      )}`
                    : "Comparison unavailable"}
                </small>
              </div>
              <div className={styles.kpiCard}>
                <span>Current approved</span>
                <strong>{data.totals.current.byStatus.APPROVED}</strong>
                <small>
                  {data.comparisonAvailable && data.totals.comparison
                    ? `vs ${data.totals.previous?.byStatus.APPROVED ?? 0} · ${formatOutcomeDeltaLabel(
                        data.totals.comparison.approved.delta,
                        data.totals.comparison.approved.baselineStatus,
                        data.totals.comparison.approved.percentChange,
                      )}`
                    : "Current status of created items"}
                </small>
              </div>
              <div className={styles.kpiCard}>
                <span>Approval share</span>
                <strong>
                  {formatOutcomeApprovalRate(
                    data.totals.current.approvalRatePercent,
                  )}
                </strong>
                <small>
                  {data.totals.current.activeDenominator > 0
                    ? `${data.totals.current.byStatus.APPROVED} / ${data.totals.current.activeDenominator} non-archived`
                    : "No non-archived denominator"}
                </small>
              </div>
              <div className={styles.kpiCard}>
                <span>Archived items</span>
                <strong>{data.totals.current.byStatus.ARCHIVED}</strong>
                <small>Excluded from approval denominator</small>
              </div>
            </div>

            {data.dataQuality.foreignOrMissingCampaignExcluded > 0 && (
              <p className={styles.metaNote} role="status">
                Excluded {data.dataQuality.foreignOrMissingCampaignExcluded}{" "}
                item
                {data.dataQuality.foreignOrMissingCampaignExcluded === 1
                  ? ""
                  : "s"}{" "}
                referencing a missing or foreign campaign.
              </p>
            )}

            {data.dataQuality.groupsTruncated && (
              <p className={styles.metaNote} role="status">
                Showing top {data.dataQuality.returnedGroupCount} of{" "}
                {data.dataQuality.totalGroupCount} groups (
                {data.dataQuality.omittedGroupCount} omitted,{" "}
                {data.dataQuality.omittedCurrentItemCount} current item
                {data.dataQuality.omittedCurrentItemCount === 1 ? "" : "s"}{" "}
                omitted from rows). Summary cards reflect all matching items.
              </p>
            )}

            {data.groups.length === 0 ? (
              <p className="muted">
                No content items were created in the selected UTC period
                {data.filters.campaignName ? " for this campaign" : ""}.
              </p>
            ) : (
              <>
                <div
                  className={styles.explorerBar}
                  role="group"
                  aria-label="Explore loaded content outcome groups"
                >
                  <div className={styles.explorerField}>
                    <label htmlFor={explorerSearchId}>Find group</label>
                    <input
                      ref={explorerSearchRef}
                      id={explorerSearchId}
                      type="search"
                      className={styles.explorerInput}
                      value={explorerState.query}
                      placeholder="Platform or format"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={120}
                      onChange={(e) =>
                        setExplorerState((prev) => ({
                          ...prev,
                          query: e.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className={styles.explorerField}>
                    <label htmlFor={explorerPresenceId}>Presence</label>
                    <select
                      id={explorerPresenceId}
                      className={styles.compactSelect}
                      value={explorer.effectivePresence}
                      disabled={!data.comparisonAvailable}
                      onChange={(e) =>
                        setExplorerState((prev) => ({
                          ...prev,
                          presence: e.target
                            .value as ContentOutcomePresenceFilter,
                        }))
                      }
                    >
                      {data.comparisonAvailable ? (
                        <>
                          <option value="ALL">All loaded groups</option>
                          <option value="CURRENT_ONLY">
                            Current period only
                          </option>
                          <option value="PREVIOUS_ONLY">
                            Prior period only
                          </option>
                          <option value="BOTH">Both periods</option>
                        </>
                      ) : (
                        <option value="ALL">
                          Unavailable without comparison
                        </option>
                      )}
                    </select>
                  </div>
                  <div className={styles.explorerField}>
                    <label htmlFor={explorerSortId}>Sort groups</label>
                    <select
                      id={explorerSortId}
                      className={styles.compactSelect}
                      value={explorer.effectiveSort}
                      onChange={(e) =>
                        setExplorerState((prev) => ({
                          ...prev,
                          sort: e.target.value as ContentOutcomeSortOrder,
                        }))
                      }
                    >
                      <option value="server">Server order (default)</option>
                      <option value="current_desc">
                        Current items (high to low)
                      </option>
                      <option value="current_asc">
                        Current items (low to high)
                      </option>
                      <option value="approval_desc">
                        Approval share (high to low)
                      </option>
                      <option value="approval_asc">
                        Approval share (low to high)
                      </option>
                      {data.comparisonAvailable && (
                        <>
                          <option value="delta_desc">
                            Change vs prior (high to low)
                          </option>
                          <option value="delta_asc">
                            Change vs prior (low to high)
                          </option>
                          <option value="pct_desc">
                            Percent change vs prior (high to low)
                          </option>
                          <option value="pct_asc">
                            Percent change vs prior (low to high)
                          </option>
                        </>
                      )}
                    </select>
                  </div>
                  <div className={styles.explorerResetWrap}>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={explorer.isDefault}
                      onClick={resetExplorer}
                    >
                      Reset explorer
                    </button>
                  </div>
                </div>

                <p
                  className={styles.explorerStatus}
                  role="status"
                  aria-live="polite"
                >
                  {buildExplorerCountSummary({
                    visibleCount: explorer.visibleGroups.length,
                    loadedCount: data.groups.length,
                    totalGroupCount: data.dataQuality.totalGroupCount,
                    omittedGroupCount: data.dataQuality.omittedGroupCount,
                  })}{" "}
                  Summary cards reflect all matching items in the period.
                </p>

                {explorer.visibleGroups.length === 0 ? (
                  <div className={styles.emptyFilterBox}>
                    <p className="muted">
                      No loaded groups match the current local search or
                      presence filter.
                      {data.dataQuality.omittedGroupCount > 0
                        ? " Omitted groups were not searched."
                        : ""}
                    </p>
                    <div className={styles.actionRow}>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={resetExplorer}
                      >
                        Reset explorer
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      className={styles.chartWrap}
                      role="region"
                      aria-label="Content outcomes status distribution chart"
                    >
                      <div className={styles.chartLegend} aria-hidden="true">
                        <span className={styles.legendItem}>
                          <span
                            className={`${styles.swatch} ${styles.swatchApproved}`}
                          />
                          Approved
                        </span>
                        <span className={styles.legendItem}>
                          <span
                            className={`${styles.swatch} ${styles.swatchReview}`}
                          />
                          Review
                        </span>
                        <span className={styles.legendItem}>
                          <span
                            className={`${styles.swatch} ${styles.swatchDraft}`}
                          />
                          Draft
                        </span>
                        <span className={styles.legendItem}>
                          <span
                            className={`${styles.swatch} ${styles.swatchArchived}`}
                          />
                          Archived
                        </span>
                      </div>
                      {explorer.visibleGroups.slice(0, 12).map((group) => {
                        const c = group.current;
                        const scalePct = (count: number) =>
                          count > 0
                            ? `${(count / maxGroupTotal) * 100}%`
                            : "0%";
                        return (
                          <div
                            className={styles.barRow}
                            key={getContentOutcomeGroupKey(group)}
                          >
                            <div className={styles.barLabel}>
                              <span>
                                <strong>{group.platformLabel}</strong> ·{" "}
                                {group.formatLabel}
                              </span>
                              <span>
                                {c.total} created ·{" "}
                                {formatOutcomeApprovalRate(
                                  c.approvalRatePercent,
                                )}{" "}
                                approved
                              </span>
                            </div>
                            <div className={styles.barTrack} aria-hidden="true">
                              {c.byStatus.APPROVED > 0 && (
                                <span
                                  className={styles.segApproved}
                                  style={{
                                    width: scalePct(c.byStatus.APPROVED),
                                    minWidth: "2px",
                                  }}
                                />
                              )}
                              {c.byStatus.REVIEW > 0 && (
                                <span
                                  className={styles.segReview}
                                  style={{
                                    width: scalePct(c.byStatus.REVIEW),
                                    minWidth: "2px",
                                  }}
                                />
                              )}
                              {c.byStatus.DRAFT > 0 && (
                                <span
                                  className={styles.segDraft}
                                  style={{
                                    width: scalePct(c.byStatus.DRAFT),
                                    minWidth: "2px",
                                  }}
                                />
                              )}
                              {c.byStatus.ARCHIVED > 0 && (
                                <span
                                  className={styles.segArchived}
                                  style={{
                                    width: scalePct(c.byStatus.ARCHIVED),
                                    minWidth: "2px",
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {explorer.visibleGroups.length > 12 && (
                        <p className={styles.metaNote}>
                          Chart previews first 12 visible groups; the table
                          below lists all {explorer.visibleGroups.length}{" "}
                          visible groups.
                        </p>
                      )}
                    </div>

                    <div className="content-table-wrap">
                      <table
                        className="content-table"
                        aria-label="Content outcomes by platform and format breakdown"
                      >
                        <thead>
                          <tr>
                            <th scope="col">Platform &amp; format</th>
                            {data.comparisonAvailable && (
                              <th scope="col">Presence</th>
                            )}
                            <th scope="col">Created</th>
                            <th scope="col">Status breakdown</th>
                            <th scope="col">Approval share</th>
                            {data.comparisonAvailable && (
                              <th scope="col">Prior period</th>
                            )}
                            <th scope="col">Inspect</th>
                          </tr>
                        </thead>
                        <tbody>
                          {explorer.visibleGroups.map(
                            (group: ContentOutcomeGroup) => {
                              const c = group.current;
                              const p = group.previous;
                              const groupKey = getContentOutcomeGroupKey(group);
                              const currBtnKey = `${groupKey}:current`;
                              const prevBtnKey = `${groupKey}:previous`;
                              const openGroup = (
                                period: "current" | "previous",
                              ) => {
                                const resolvedPeriod:
                                  "current" | "previous" | "all" =
                                  period === "previous"
                                    ? "previous"
                                    : bounded
                                      ? "current"
                                      : "all";
                                lastTriggerKeyRef.current =
                                  period === "previous"
                                    ? prevBtnKey
                                    : currBtnKey;
                                lastGroupTriggerRef.current =
                                  triggerRefs.current[
                                    lastTriggerKeyRef.current
                                  ] ?? null;
                                setSelectedGroup({
                                  platform: group.platform,
                                  format: group.format,
                                  platformLabel: group.platformLabel,
                                  formatLabel: group.formatLabel,
                                  isUnknownPlatform: group.isUnknownPlatform,
                                  isUnknownFormat: group.isUnknownFormat,
                                  period: resolvedPeriod,
                                  periodLabel:
                                    resolvedPeriod === "previous"
                                      ? "Prior period"
                                      : resolvedPeriod === "current"
                                        ? "Current period"
                                        : "All time",
                                  campaignId,
                                  campaignName: data.filters.campaignName,
                                  // Always pass the applied current bounds; server derives previous window when period="previous".
                                  startDate: data.window.startDate,
                                  endDate: data.window.endDate,
                                  displayStartDate:
                                    period === "previous" && data.previousWindow
                                      ? data.previousWindow.startDate
                                      : data.window.startDate,
                                  displayEndDate:
                                    period === "previous" && data.previousWindow
                                      ? data.previousWindow.endDate
                                      : data.window.endDate,
                                });
                              };
                              return (
                                <tr key={`row:${groupKey}`}>
                                  <td className={styles.wrapCell}>
                                    <b>{group.platformLabel}</b>
                                    <small>{group.formatLabel}</small>
                                  </td>
                                  {data.comparisonAvailable && (
                                    <td>
                                      <span className={styles.badge}>
                                        {
                                          CONTENT_PRESENCE_LABELS[
                                            group.presence
                                          ]
                                        }
                                      </span>
                                    </td>
                                  )}
                                  <td>
                                    {c.total}
                                    {data.comparisonAvailable &&
                                      group.comparison && (
                                        <small>
                                          {formatOutcomeDeltaLabel(
                                            group.comparison.total.delta,
                                            group.comparison.total
                                              .baselineStatus,
                                            group.comparison.total
                                              .percentChange,
                                          )}
                                        </small>
                                      )}
                                  </td>
                                  <td className={styles.wrapCell}>
                                    {c.byStatus.APPROVED} approved ·{" "}
                                    {c.byStatus.REVIEW} review
                                    <small>
                                      {c.byStatus.DRAFT} draft ·{" "}
                                      {c.byStatus.ARCHIVED} archived
                                    </small>
                                  </td>
                                  <td>
                                    {formatOutcomeApprovalRate(
                                      c.approvalRatePercent,
                                    )}
                                    <small>
                                      {c.activeDenominator > 0
                                        ? `${c.byStatus.APPROVED}/${c.activeDenominator} active`
                                        : "No active items"}
                                    </small>
                                  </td>
                                  {data.comparisonAvailable && p && (
                                    <td>
                                      {p.total} created
                                      <small>
                                        {p.byStatus.APPROVED} approved (
                                        {formatOutcomeApprovalRate(
                                          p.approvalRatePercent,
                                        )}
                                        )
                                      </small>
                                    </td>
                                  )}
                                  <td>
                                    <div className={styles.actionRow}>
                                      <button
                                        ref={(el) => {
                                          triggerRefs.current[currBtnKey] = el;
                                        }}
                                        type="button"
                                        className="button secondary"
                                        disabled={c.total === 0}
                                        onClick={() => openGroup("current")}
                                      >
                                        Inspect current
                                      </button>
                                      {data.comparisonAvailable && p && (
                                        <button
                                          ref={(el) => {
                                            triggerRefs.current[prevBtnKey] =
                                              el;
                                          }}
                                          type="button"
                                          className="button secondary"
                                          disabled={p.total === 0}
                                          onClick={() => openGroup("previous")}
                                        >
                                          Inspect prior
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            },
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {selectedGroup && (
                  <AnalyticsContentDrilldown
                    base={base}
                    role={role}
                    organizationId={organizationId}
                    group={selectedGroup}
                    onBackToSummary={() => {
                      const target =
                        lastGroupTriggerRef.current ??
                        triggerRefs.current[lastTriggerKeyRef.current] ??
                        null;
                      setSelectedGroup(null);
                      requestAnimationFrame(() => {
                        target?.focus();
                      });
                    }}
                    onAccessRevoked={onAccessRevoked}
                  />
                )}
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
