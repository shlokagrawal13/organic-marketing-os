"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api } from "./api-client";
import {
  formatBytesHuman,
  parseNdjsonDownloadFilename,
  validateGovernanceDateRange,
} from "./operations-governance-helpers";
import { triggerVerifiedBlobDownload } from "./ndjson-export-verifier";
import {
  RETENTION_HISTORY_PAGE_TAKE,
  buildRetentionHistoryQuery,
  buildRetentionHistoryScopeKey,
  buildRetentionReportExpectation,
  buildRetentionReportQuery,
  buildRetentionStatusQuery,
  buildRetentionStatusScopeKey,
  formatRetentionActionLabel,
  formatRetentionActorStatusLabel,
  formatRetentionDueStatus,
  formatRetentionScopeLabel,
  mergeRetentionHistoryPages,
  validateRetentionHistoryResponse,
  validateRetentionIntervalInput,
  validateRetentionStatusResponse,
  verifyRetentionReportResponse,
  type RetentionFilterState,
} from "./retention-review-helpers";
import {
  RETENTION_AUDIT_ACTIONS,
  isValidNdjsonContentType,
  type RetentionHistoryEvent,
  type RetentionHistoryPageResponse,
  type RetentionReviewStatusResponse,
} from "../../../packages/core/retention-review";
import styles from "./retention-review.module.css";

interface ScopedData<T> {
  scopeKey: string;
  data: T;
}

const EMPTY_FILTERS: RetentionFilterState = {
  action: "",
  startDate: "",
  endDate: "",
};

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function getHttpStatus(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = (err as { status?: unknown }).status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

function orgIdFromBase(base: string): string {
  return base.startsWith("/workspaces/")
    ? base.slice("/workspaces/".length)
    : base;
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleString();
}

function summarizeHistoryEvent(event: RetentionHistoryEvent): string {
  if (event.variant === "retention_pruned") {
    const c = event.counts;
    if (!c) return "Summary unavailable";
    const total = c.total === null ? "unknown" : String(c.total);
    return `Total: ${total} (inv: ${c.expiredInvitations ?? "?"}, int: ${c.invalidatedIntents ?? "?"}, sch: ${c.canceledSchedules ?? "?"}, rnd: ${c.staleRenders ?? "?"})`;
  }
  if (event.variant === "assets_reconciled") {
    const count =
      event.prunedCount === null ? "unknown" : String(event.prunedCount);
    const bytes =
      event.estimatedBytes === null
        ? "unknown"
        : formatBytesHuman(event.estimatedBytes);
    return `Rows: ${count} · ${bytes} metadata (files untouched)`;
  }
  if (event.variant === "legal_hold_enabled") {
    return event.hasCaseReference
      ? "Case reference recorded (redacted)"
      : "No case reference";
  }
  return event.hasPriorHoldReference
    ? "Prior hold released (details redacted)"
    : "Hold released (details redacted)";
}

export function RetentionReviewPanel({
  base,
  onDenied,
  refreshKey = 0,
}: {
  base: string;
  onDenied: () => void;
  refreshKey?: number;
}) {
  const headingId = useId();
  const intervalInputId = useId();
  const intervalErrorId = useId();
  const actionSelectId = useId();
  const startDateInputId = useId();
  const endDateInputId = useId();
  const dateErrorId = useId();

  const expectedOrgId = orgIdFromBase(base);

  const [draftInterval, setDraftInterval] = useState("");
  const [appliedInterval, setAppliedInterval] = useState("");
  const [intervalError, setIntervalError] = useState("");
  const [statusState, setStatusState] =
    useState<ScopedData<RetentionReviewStatusResponse> | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState("");

  const [draftFilters, setDraftFilters] =
    useState<RetentionFilterState>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<RetentionFilterState>(EMPTY_FILTERS);
  const [dateError, setDateError] = useState("");
  const [historyState, setHistoryState] =
    useState<ScopedData<RetentionHistoryPageResponse> | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");

  const [exporting, setExporting] = useState(false);
  const [reportBanner, setReportBanner] = useState("");
  const [reportError, setReportError] = useState("");

  const currentStatusScope = buildRetentionStatusScopeKey(
    base,
    appliedInterval,
  );
  const currentHistoryScope = buildRetentionHistoryScopeKey(
    base,
    appliedFilters,
  );
  const pendingFilterEdits =
    buildRetentionHistoryScopeKey(base, draftFilters) !== currentHistoryScope ||
    draftInterval.trim() !== appliedInterval.trim();

  const statusScopeRef = useRef(currentStatusScope);
  statusScopeRef.current = currentStatusScope;
  const historyScopeRef = useRef(currentHistoryScope);
  historyScopeRef.current = currentHistoryScope;
  const pendingEditsRef = useRef(pendingFilterEdits);
  pendingEditsRef.current = pendingFilterEdits;

  const mountedRef = useRef(true);
  const statusCtrlRef = useRef<AbortController | null>(null);
  const statusGenRef = useRef(0);
  const historyCtrlRef = useRef<AbortController | null>(null);
  const moreCtrlRef = useRef<AbortController | null>(null);
  const historyGenRef = useRef(0);
  const reportCtrlRef = useRef<AbortController | null>(null);
  const exportingRef = useRef(false);

  const loadStatus = useCallback(async () => {
    statusCtrlRef.current?.abort();
    const controller = new AbortController();
    statusCtrlRef.current = controller;
    const gen = ++statusGenRef.current;
    const requestedScope = buildRetentionStatusScopeKey(base, appliedInterval);

    setLoadingStatus(true);
    setStatusError("");
    try {
      const query = buildRetentionStatusQuery(appliedInterval);
      const raw = await api(
        `${base}/operations/retention-review/status${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        gen !== statusGenRef.current ||
        requestedScope !== statusScopeRef.current
      ) {
        return;
      }
      const validated = validateRetentionStatusResponse(raw, expectedOrgId);
      setStatusState({ scopeKey: requestedScope, data: validated });
    } catch (err) {
      if (
        !mountedRef.current ||
        isAbortError(err) ||
        controller.signal.aborted ||
        gen !== statusGenRef.current ||
        requestedScope !== statusScopeRef.current
      ) {
        return;
      }
      const code = getHttpStatus(err);
      if (code === 401 || code === 403 || code === 404) {
        onDenied();
        return;
      }
      setStatusError(
        (err as Error).message || "Unable to load retention review status.",
      );
    } finally {
      if (statusCtrlRef.current === controller) {
        statusCtrlRef.current = null;
        if (mountedRef.current) setLoadingStatus(false);
      }
    }
  }, [base, expectedOrgId, appliedInterval, onDenied]);

  const loadHistory = useCallback(async () => {
    historyCtrlRef.current?.abort();
    moreCtrlRef.current?.abort();
    moreCtrlRef.current = null;
    const controller = new AbortController();
    historyCtrlRef.current = controller;
    const gen = ++historyGenRef.current;
    const requestedScope = buildRetentionHistoryScopeKey(base, appliedFilters);

    setLoadingMore(false);
    setLoadingHistory(true);
    setHistoryError("");
    setLoadMoreError("");
    try {
      const query = buildRetentionHistoryQuery({
        ...appliedFilters,
        take: RETENTION_HISTORY_PAGE_TAKE,
      });
      const raw = await api(
        `${base}/operations/retention-review/history${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        gen !== historyGenRef.current ||
        requestedScope !== historyScopeRef.current
      ) {
        return;
      }
      const validated = validateRetentionHistoryResponse(raw, expectedOrgId);
      setHistoryState({ scopeKey: requestedScope, data: validated });
    } catch (err) {
      if (
        !mountedRef.current ||
        isAbortError(err) ||
        controller.signal.aborted ||
        gen !== historyGenRef.current ||
        requestedScope !== historyScopeRef.current
      ) {
        return;
      }
      const code = getHttpStatus(err);
      if (code === 401 || code === 403 || code === 404) {
        onDenied();
        return;
      }
      setHistoryError(
        (err as Error).message || "Unable to load retention history.",
      );
    } finally {
      if (historyCtrlRef.current === controller) {
        historyCtrlRef.current = null;
        if (mountedRef.current) setLoadingHistory(false);
      }
    }
  }, [base, expectedOrgId, appliedFilters, onDenied]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      statusCtrlRef.current?.abort();
      historyCtrlRef.current?.abort();
      moreCtrlRef.current?.abort();
      reportCtrlRef.current?.abort();
      exportingRef.current = false;
    };
  }, []);

  useEffect(() => {
    setDraftInterval("");
    setAppliedInterval("");
    setIntervalError("");
    setStatusState(null);
    setStatusError("");
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setDateError("");
    setHistoryState(null);
    setHistoryError("");
    setLoadMoreError("");
    setReportBanner("");
    setReportError("");
    reportCtrlRef.current?.abort();
    reportCtrlRef.current = null;
    exportingRef.current = false;
    setExporting(false);
  }, [base]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshKey]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshKey]);

  useEffect(() => {
    if (pendingFilterEdits) {
      reportCtrlRef.current?.abort();
    }
  }, [pendingFilterEdits]);

  const activeStatus =
    statusState && statusState.scopeKey === currentStatusScope
      ? statusState.data
      : null;
  const activeHistory =
    historyState && historyState.scopeKey === currentHistoryScope
      ? historyState.data
      : null;

  function applyInterval(e: React.FormEvent) {
    e.preventDefault();
    const err = validateRetentionIntervalInput(draftInterval);
    if (err) {
      setIntervalError(err);
      return;
    }
    setIntervalError("");
    setReportError("");
    const trimmed = draftInterval.trim();
    if (trimmed === appliedInterval) {
      void loadStatus();
    } else {
      setAppliedInterval(trimmed);
    }
  }

  function applyHistoryFilters(e: React.FormEvent) {
    e.preventDefault();
    const err = validateGovernanceDateRange(
      draftFilters.startDate,
      draftFilters.endDate,
    );
    if (err) {
      historyCtrlRef.current?.abort();
      moreCtrlRef.current?.abort();
      setDateError(err);
      return;
    }
    setDateError("");
    setReportError("");
    setReportBanner("");
    const next = {
      action: draftFilters.action.trim(),
      startDate: draftFilters.startDate.trim(),
      endDate: draftFilters.endDate.trim(),
    };
    const unchanged =
      next.action === appliedFilters.action &&
      next.startDate === appliedFilters.startDate &&
      next.endDate === appliedFilters.endDate;
    if (unchanged) {
      void loadHistory();
    } else {
      setAppliedFilters(next);
    }
  }

  function clearHistoryFilters() {
    setDateError("");
    setReportError("");
    setReportBanner("");
    setDraftFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
  }

  async function loadMoreHistory() {
    if (!activeHistory?.nextCursor || loadingHistory || loadingMore) return;
    moreCtrlRef.current?.abort();
    const controller = new AbortController();
    moreCtrlRef.current = controller;
    const gen = historyGenRef.current;
    const requestedScope = currentHistoryScope;

    setLoadingMore(true);
    setLoadMoreError("");
    try {
      const query = buildRetentionHistoryQuery({
        ...appliedFilters,
        cursor: activeHistory.nextCursor,
        take: RETENTION_HISTORY_PAGE_TAKE,
      });
      const raw = await api(
        `${base}/operations/retention-review/history${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        gen !== historyGenRef.current ||
        requestedScope !== historyScopeRef.current
      ) {
        return;
      }
      const nextPage = validateRetentionHistoryResponse(raw, expectedOrgId);
      setHistoryState((prev) =>
        prev && prev.scopeKey === requestedScope
          ? {
              scopeKey: requestedScope,
              data: mergeRetentionHistoryPages(prev.data, nextPage),
            }
          : prev,
      );
    } catch (err) {
      if (
        !mountedRef.current ||
        isAbortError(err) ||
        controller.signal.aborted ||
        gen !== historyGenRef.current ||
        requestedScope !== historyScopeRef.current
      ) {
        return;
      }
      const code = getHttpStatus(err);
      if (code === 401 || code === 403 || code === 404) {
        onDenied();
        return;
      }
      setLoadMoreError(
        (err as Error).message || "Unable to load more retention events.",
      );
    } finally {
      if (moreCtrlRef.current === controller) {
        moreCtrlRef.current = null;
        if (mountedRef.current) setLoadingMore(false);
      }
    }
  }

  async function handleDownloadReport() {
    if (
      exportingRef.current ||
      pendingEditsRef.current ||
      Boolean(dateError) ||
      Boolean(intervalError)
    ) {
      return;
    }

    reportCtrlRef.current?.abort();
    const controller = new AbortController();
    reportCtrlRef.current = controller;
    const requestedStatusScope = currentStatusScope;
    const requestedHistoryScope = currentHistoryScope;
    const expectation = buildRetentionReportExpectation({
      base,
      filters: appliedFilters,
      reviewIntervalDays: appliedInterval,
    });

    exportingRef.current = true;
    setExporting(true);
    setReportError("");
    setReportBanner("");

    try {
      const query = buildRetentionReportQuery({
        ...appliedFilters,
        reviewIntervalDays: appliedInterval,
      });
      const response = await fetch(
        `/api${base}/operations/retention-review/report${query}`,
        {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
          headers: { "X-Requested-With": "MarketingOS" },
        },
      );
      const stillValid = () =>
        mountedRef.current &&
        !controller.signal.aborted &&
        requestedStatusScope === statusScopeRef.current &&
        requestedHistoryScope === historyScopeRef.current &&
        !pendingEditsRef.current;

      if (!stillValid()) return;
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 404
      ) {
        onDenied();
        return;
      }
      if (response.status !== 200) {
        throw new Error("Unable to download retention report.");
      }
      if (!isValidNdjsonContentType(response.headers.get("content-type"))) {
        throw new Error(
          "Retention report rejected before saving: unexpected response content-type.",
        );
      }

      const verified = await verifyRetentionReportResponse(response, {
        ...expectation,
        signal: controller.signal,
        shouldContinue: stillValid,
      });
      if (!stillValid()) return;
      const filename = parseNdjsonDownloadFilename(
        response.headers.get("content-disposition"),
        "retention-review.ndjson",
      );
      triggerVerifiedBlobDownload(verified.blob, filename);
      setReportBanner(
        `Downloaded verified retention report (${filename}) with ${verified.meta.count} event${verified.meta.count === 1 ? "" : "s"}${verified.meta.truncated ? " (truncated to 200 most recent)" : ""}. SHA-256 detects tampering or corruption and does not authenticate the sender.`,
      );
    } catch (err) {
      if (
        !mountedRef.current ||
        isAbortError(err) ||
        controller.signal.aborted ||
        requestedStatusScope !== statusScopeRef.current ||
        requestedHistoryScope !== historyScopeRef.current
      ) {
        return;
      }
      setReportError(
        err instanceof TypeError
          ? "Unable to download retention report due to a network error."
          : (err as Error).message || "Unable to download retention report.",
      );
    } finally {
      if (reportCtrlRef.current === controller) {
        reportCtrlRef.current = null;
        exportingRef.current = false;
        if (mountedRef.current) setExporting(false);
      }
    }
  }

  const refreshAll = () => {
    void loadStatus();
    void loadHistory();
  };

  const canDownloadReport =
    !exporting && !pendingFilterEdits && !dateError && !intervalError;

  return (
    <section className={`panel ${styles.root}`} aria-labelledby={headingId}>
      <div className={styles.headerRow}>
        <div>
          <h2 id={headingId}>Retention review &amp; history</h2>
          <p className="small-copy">
            Read-only review of eligible records, archived asset metadata, and
            prior governance events. Automated scheduling inactive.
          </p>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className="button"
            disabled={loadingStatus && loadingHistory}
            onClick={refreshAll}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh review
          </button>
          <button
            type="button"
            className="button"
            disabled={!canDownloadReport}
            onClick={() => void handleDownloadReport()}
          >
            <Download size={16} aria-hidden="true" />
            {exporting ? "Preparing report…" : "Download retention report"}
          </button>
        </div>
      </div>

      {reportBanner && (
        <div className="inline-notice" role="status">
          {reportBanner}
        </div>
      )}

      {reportError && (
        <div className="alert error" role="alert">
          <span>{reportError}</span>
          <button
            type="button"
            className="button"
            disabled={!canDownloadReport}
            onClick={() => void handleDownloadReport()}
          >
            Retry report
          </button>
        </div>
      )}

      {statusError && (
        <div className="alert error" role="alert">
          <span>{statusError}</span>
          <button
            type="button"
            className="button"
            onClick={() => void loadStatus()}
          >
            Retry status
          </button>
        </div>
      )}

      {loadingStatus && !activeStatus && (
        <p role="status">Loading retention review status…</p>
      )}

      {activeStatus && (
        <>
          <dl className={styles.cardGrid}>
            <div>
              <dt>Legal hold</dt>
              <dd>
                {activeStatus.legalHold.state === "active"
                  ? "Hold frozen (active)"
                  : activeStatus.legalHold.state === "inactive"
                    ? "No hold active"
                    : "Unknown (blocked)"}
              </dd>
            </div>
            <div>
              <dt>Expired invitations</dt>
              <dd>
                {activeStatus.categories.expiredInvitations.batchEligibleCount}{" "}
                batch / {activeStatus.categories.expiredInvitations.totalCount}{" "}
                total
              </dd>
            </div>
            <div>
              <dt>Terminal intents</dt>
              <dd>
                {activeStatus.categories.invalidatedIntents.batchEligibleCount}{" "}
                batch / {activeStatus.categories.invalidatedIntents.totalCount}{" "}
                total
              </dd>
            </div>
            <div>
              <dt>Canceled schedules</dt>
              <dd>
                {activeStatus.categories.canceledSchedules.batchEligibleCount}{" "}
                batch / {activeStatus.categories.canceledSchedules.totalCount}{" "}
                total
              </dd>
            </div>
            <div>
              <dt>Stale scratch renders</dt>
              <dd>
                {activeStatus.categories.staleRenders.batchEligibleCount} batch
                / {activeStatus.categories.staleRenders.totalCount} total
              </dd>
            </div>
            <div>
              <dt>Archived assets (DB only)</dt>
              <dd>
                {activeStatus.archivedAssets.batchCandidates} batch /{" "}
                {activeStatus.archivedAssets.totalCandidates} total ·{" "}
                {formatBytesHuman(
                  activeStatus.archivedAssets.totalEstimatedBytes,
                )}
              </dd>
            </div>
            <div>
              <dt>Manual review status</dt>
              <dd>
                {formatRetentionDueStatus(
                  activeStatus.reviewSchedule.dueStatus,
                )}
              </dd>
            </div>
            <div>
              <dt>Last cleanup recorded</dt>
              <dd>
                {formatDateTime(activeStatus.reviewSchedule.lastCleanupAt)}
              </dd>
            </div>
          </dl>

          <ul className={styles.disclosureList}>
            <li>Does not delete stored files or reclaim object storage.</li>
            <li>
              Automated scheduling inactive. No legal retention period is
              configured.
            </li>
            {activeStatus.hasLegacyAssetReconcileHistory && (
              <li>
                Legacy unscoped asset reconciliation events exist in history.
              </li>
            )}
            {activeStatus.reviewSchedule.basis ===
              "operator_supplied_interval_only" && (
              <li>
                Operator-supplied interval only (
                {activeStatus.reviewSchedule.reviewIntervalDays} days
                {activeStatus.reviewSchedule.nextReviewDueAt
                  ? ` · next review ${formatDateTime(activeStatus.reviewSchedule.nextReviewDueAt)}`
                  : ""}
                ).
              </li>
            )}
          </ul>
        </>
      )}

      <form className={styles.filterForm} onSubmit={applyInterval} noValidate>
        <div className={styles.filterFields}>
          <label htmlFor={intervalInputId}>
            Review interval (days, optional)
            <input
              id={intervalInputId}
              type="text"
              inputMode="numeric"
              placeholder="e.g. 30"
              value={draftInterval}
              aria-invalid={intervalError ? "true" : undefined}
              aria-describedby={intervalError ? intervalErrorId : undefined}
              onChange={(e) => {
                setIntervalError("");
                setDraftInterval(e.target.value);
              }}
            />
          </label>
          <div className={styles.actions}>
            <button type="submit" className="button">
              Apply review interval
            </button>
          </div>
        </div>
        {intervalError && (
          <p id={intervalErrorId} className="alert error" role="alert">
            {intervalError}
          </p>
        )}
      </form>

      <form
        className={styles.filterForm}
        onSubmit={applyHistoryFilters}
        noValidate
      >
        <div className={styles.filterFields}>
          <label htmlFor={actionSelectId}>
            Retention event type
            <select
              id={actionSelectId}
              value={draftFilters.action}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, action: e.target.value }))
              }
            >
              <option value="">All retention &amp; hold events</option>
              {RETENTION_AUDIT_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {formatRetentionActionLabel(action)}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor={startDateInputId}>
            History from (UTC)
            <input
              id={startDateInputId}
              type="date"
              value={draftFilters.startDate}
              aria-invalid={dateError ? "true" : undefined}
              aria-describedby={dateError ? dateErrorId : undefined}
              onChange={(e) => {
                setDateError("");
                setDraftFilters((prev) => ({
                  ...prev,
                  startDate: e.target.value,
                }));
              }}
            />
          </label>
          <label htmlFor={endDateInputId}>
            History through (UTC)
            <input
              id={endDateInputId}
              type="date"
              value={draftFilters.endDate}
              aria-invalid={dateError ? "true" : undefined}
              aria-describedby={dateError ? dateErrorId : undefined}
              onChange={(e) => {
                setDateError("");
                setDraftFilters((prev) => ({
                  ...prev,
                  endDate: e.target.value,
                }));
              }}
            />
          </label>
          <div className={styles.actions}>
            <button type="submit" className="button primary">
              Apply review filters
            </button>
            {(appliedFilters.action ||
              appliedFilters.startDate ||
              appliedFilters.endDate ||
              draftFilters.action ||
              draftFilters.startDate ||
              draftFilters.endDate) && (
              <button
                type="button"
                className="button"
                onClick={clearHistoryFilters}
              >
                Clear review filters
              </button>
            )}
          </div>
        </div>
        {pendingFilterEdits && (
          <p className="small-copy">
            Apply edited review filters or interval before downloading a report.
          </p>
        )}
        {dateError && (
          <p id={dateErrorId} className="alert error" role="alert">
            {dateError}
          </p>
        )}
      </form>

      {historyError && (
        <div className="alert error" role="alert">
          <span>{historyError}</span>
          <button
            type="button"
            className="button"
            onClick={() => void loadHistory()}
          >
            Retry history
          </button>
        </div>
      )}

      {loadingHistory && !activeHistory && (
        <p role="status">Loading retention history…</p>
      )}

      {activeHistory && !historyError && (
        <>
          <div className={styles.tableMeta}>
            <span role="status">
              Showing {activeHistory.items.length} of {activeHistory.totalCount}{" "}
              retention event{activeHistory.totalCount === 1 ? "" : "s"}
            </span>
            {loadingHistory && <span>Refreshing…</span>}
          </div>

          {activeHistory.items.length === 0 ? (
            <div className="empty">
              <h3>No retention events recorded</h3>
              <p>
                No cleanup or legal hold events matched the selected filters.
              </p>
            </div>
          ) : (
            <div
              className={`content-table-wrap ${styles.scrollWrap}`}
              role="region"
              aria-label="Scroll retention history"
              tabIndex={0}
            >
              <table
                className="content-table"
                aria-label="Retention review history events"
              >
                <thead>
                  <tr>
                    <th scope="col">Timestamp</th>
                    <th scope="col">Event</th>
                    <th scope="col">Scope</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Quality</th>
                    <th scope="col">Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {activeHistory.items.map((event) => (
                    <tr key={event.id}>
                      <td>{formatDateTime(event.createdAt)}</td>
                      <td>
                        <b>{formatRetentionActionLabel(event.action)}</b>
                      </td>
                      <td>
                        <span className={styles.badge}>
                          {formatRetentionScopeLabel(event.reconciliationScope)}
                        </span>
                      </td>
                      <td>
                        {formatRetentionActorStatusLabel(event.actorStatus)}
                      </td>
                      <td>
                        <span className={styles.badge}>
                          {event.dataQuality}
                        </span>
                      </td>
                      <td>{summarizeHistoryEvent(event)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {loadMoreError && (
            <div className="alert error" role="alert">
              <span>{loadMoreError}</span>
              <button
                type="button"
                className="button"
                onClick={() => void loadMoreHistory()}
              >
                Retry retention history page
              </button>
            </div>
          )}

          {activeHistory.nextCursor && (
            <div className={styles.actions}>
              <button
                type="button"
                className="button"
                disabled={loadingMore || loadingHistory}
                onClick={() => void loadMoreHistory()}
              >
                {loadingMore
                  ? "Loading more retention events…"
                  : "Load more retention events"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
