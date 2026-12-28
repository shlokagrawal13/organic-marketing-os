"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { api as request } from "./api-client";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import {
  DEFAULT_GROWTH_TAKE,
  GROWTH_AUDIT_ACTIONS,
  buildGrowthHistoryQueryString,
  extractOrganizationIdFromBase,
  formatGrowthAuditActionLabel,
  formatGrowthTimestamp,
  isAbortError,
  isExpiredCursorError,
  parseGrowthHistoryResponse,
  utcInputValueToIso,
  type SafeGrowthAuditEntry,
} from "./growth-helpers";

export default function GrowthAuditHistory({
  api,
  base,
  experimentId,
  refreshKey,
}: {
  api: typeof request;
  base: string;
  experimentId: string;
  refreshKey: number;
}) {
  const [actionInput, setActionInput] = useState("");
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [appliedFilters, setAppliedFilters] = useState<{
    action: string;
    from: string;
    to: string;
  }>({ action: "", from: "", to: "" });

  const [items, setItems] = useState<SafeGrowthAuditEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [filterError, setFilterError] = useState("");
  const [cursorExpired, setCursorExpired] = useState(false);
  const [failedCursor, setFailedCursor] = useState<string | null>(null);

  const headingId = useId();
  const actionId = useId();
  const fromId = useId();
  const toId = useId();

  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
  const loadedScopeRef = useRef("");
  const loadingMoreLockRef = useRef(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const activeOrgId = extractOrganizationIdFromBase(base);

  const loadHistory = useCallback(
    async (cursor?: string | null, opts?: { focusFirstNew?: boolean }) => {
      const scope = `${base}|${experimentId}|${appliedFilters.action}|${appliedFilters.from}|${appliedFilters.to}`;
      if (cursor) {
        if (loadingMoreLockRef.current) return;
        loadingMoreLockRef.current = true;
        setLoadingMore(true);
        setError("");
        setCursorExpired(false);
        setFailedCursor(null);
      } else {
        scopeRef.current = scope;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        loadingMoreLockRef.current = false;
        setLoading(true);
        setLoadingMore(false);
        setError("");
        setCursorExpired(false);
        setFailedCursor(null);
      }

      const gen = cursor ? genRef.current : ++genRef.current;
      const controller = cursor ? new AbortController() : abortRef.current!;
      if (cursor) {
        abortRef.current = controller;
      }

      const qs = buildGrowthHistoryQueryString({
        action: appliedFilters.action || undefined,
        from: appliedFilters.from || undefined,
        to: appliedFilters.to || undefined,
        take: DEFAULT_GROWTH_TAKE,
        cursor: cursor ?? undefined,
      });

      const previousLength = cursor ? items.length : 0;

      try {
        const raw = await api(
          `${base}/growth/experiments/${experimentId}/history${qs}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (gen !== genRef.current || scopeRef.current !== scope) return;
        const parsed = parseGrowthHistoryResponse(raw, {
          organizationId: activeOrgId,
          experimentId,
          action: appliedFilters.action || null,
          from: appliedFilters.from || null,
          to: appliedFilters.to || null,
        });
        if (cursor) {
          setItems((curr) => {
            const seen = new Set(curr.map((e) => e.id));
            return [...curr, ...parsed.items.filter((e) => !seen.has(e.id))];
          });
        } else {
          setItems(parsed.items);
        }
        loadedScopeRef.current = scope;
        setHasMore(parsed.hasMore);
        setNextCursor(parsed.nextCursor);
        setFailedCursor(null);

        if (cursor && opts?.focusFirstNew && !parsed.hasMore) {
          requestAnimationFrame(() => {
            const rows = listRef.current?.querySelectorAll<HTMLLIElement>("li");
            rows?.[previousLength]?.focus();
          });
        }
      } catch (err) {
        if (isAbortError(err)) return;
        if (gen !== genRef.current || scopeRef.current !== scope) return;
        const safe = toSafeGrowthError(err, cursor ? "historyMore" : "history");
        if (cursor && (safe.expiredCursor || isExpiredCursorError(err))) {
          setCursorExpired(true);
          setFailedCursor(null);
          setHasMore(false);
          setNextCursor(null);
          setError(
            "Audit history cursor expired or no longer matches these filters. Reload from the first page.",
          );
        } else {
          setError(safe.message);
          setFailedCursor(cursor ?? null);
          if (!cursor && loadedScopeRef.current !== scope) {
            setItems([]);
            setHasMore(false);
            setNextCursor(null);
          }
        }
      } finally {
        if (cursor) {
          loadingMoreLockRef.current = false;
          if (gen === genRef.current && scopeRef.current === scope) {
            setLoadingMore(false);
          }
        } else if (gen === genRef.current && scopeRef.current === scope) {
          setLoading(false);
        }
      }
    },
    [
      activeOrgId,
      api,
      appliedFilters.action,
      appliedFilters.from,
      appliedFilters.to,
      base,
      experimentId,
      items.length,
    ],
  );

  // Clear history and filters immediately on workspace or experiment switch.
  useEffect(() => {
    abortRef.current?.abort();
    genRef.current += 1;
    loadedScopeRef.current = "";
    loadingMoreLockRef.current = false;
    setActionInput("");
    setFromInput("");
    setToInput("");
    setAppliedFilters({ action: "", from: "", to: "" });
    setItems([]);
    setHasMore(false);
    setNextCursor(null);
    setError("");
    setFilterError("");
    setCursorExpired(false);
    setFailedCursor(null);
  }, [base, experimentId]);

  useEffect(() => {
    void loadHistory(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [base, experimentId, appliedFilters, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleApplyFilters() {
    const fromIso = fromInput.trim() ? utcInputValueToIso(fromInput) : "";
    const toIso = toInput.trim() ? utcInputValueToIso(toInput) : "";
    if (fromInput.trim() && !fromIso) {
      setFilterError("Enter a valid UTC 'From' date and time.");
      return;
    }
    if (toInput.trim() && !toIso) {
      setFilterError("Enter a valid UTC 'To' date and time.");
      return;
    }
    if (fromIso && toIso && Date.parse(toIso) < Date.parse(fromIso)) {
      setFilterError(
        "Audit history 'To' timestamp cannot be earlier than 'From'.",
      );
      return;
    }
    setFilterError("");
    const next = {
      action: actionInput,
      from: fromIso,
      to: toIso,
    };
    if (
      next.action === appliedFilters.action &&
      next.from === appliedFilters.from &&
      next.to === appliedFilters.to
    ) {
      void loadHistory(null);
      return;
    }
    setAppliedFilters(next);
  }

  function handleResetFilters() {
    setActionInput("");
    setFromInput("");
    setToInput("");
    setFilterError("");
    if (
      appliedFilters.action === "" &&
      appliedFilters.from === "" &&
      appliedFilters.to === ""
    ) {
      void loadHistory(null);
      return;
    }
    setAppliedFilters({ action: "", from: "", to: "" });
  }

  const hasAppliedFilters = Boolean(
    appliedFilters.action || appliedFilters.from || appliedFilters.to,
  );

  return (
    <section
      className={styles.growthRoot}
      aria-labelledby={headingId}
      aria-busy={loading || loadingMore ? "true" : "false"}
    >
      <div className={styles.cardHeader}>
        <h3 id={headingId} className={styles.sectionTitle}>
          Audit history
        </h3>
        <div className={styles.actionsGroup}>
          <span className={styles.statusBadge}>
            {items.length} loaded{hasMore ? " (more available)" : ""}
          </span>
          <button
            type="button"
            className="button secondary"
            disabled={loading}
            onClick={() => void loadHistory(null)}
          >
            Refresh history
          </button>
        </div>
      </div>

      <p className={styles.fieldHint}>
        Read-only sanitized event timeline for this experiment (UTC boundaries).
        Actor identifiers, raw JSON payloads, and free-text notes are omitted.
      </p>

      <div
        className={styles.toolbar}
        role="region"
        aria-label="Audit history filters"
      >
        <div className={styles.filtersGroup}>
          <label className={styles.fieldLabel} htmlFor={actionId}>
            <span>Action filter</span>
            <select
              id={actionId}
              value={actionInput}
              onChange={(e) => setActionInput(e.target.value)}
            >
              <option value="">All growth actions</option>
              {GROWTH_AUDIT_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {formatGrowthAuditActionLabel(action)}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.fieldLabel} htmlFor={fromId}>
            <span>From (UTC)</span>
            <input
              id={fromId}
              type="datetime-local"
              value={fromInput}
              onChange={(e) => setFromInput(e.target.value)}
            />
          </label>

          <label className={styles.fieldLabel} htmlFor={toId}>
            <span>To (UTC)</span>
            <input
              id={toId}
              type="datetime-local"
              value={toInput}
              onChange={(e) => setToInput(e.target.value)}
            />
          </label>
        </div>

        <div className={styles.actionsGroup}>
          <button
            type="button"
            className="button secondary"
            disabled={loading}
            onClick={handleApplyFilters}
          >
            Apply filters
          </button>
          {(hasAppliedFilters || actionInput || fromInput || toInput) && (
            <button
              type="button"
              className="button secondary"
              disabled={loading}
              onClick={handleResetFilters}
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {hasAppliedFilters && (
        <div className={styles.badgeRow} role="status">
          <span className={styles.fieldHint}>Applied filters:</span>
          {appliedFilters.action && (
            <span className={styles.typeBadge}>
              {formatGrowthAuditActionLabel(appliedFilters.action)}
            </span>
          )}
          {appliedFilters.from && (
            <span className={styles.statusBadge}>
              From {formatGrowthTimestamp(appliedFilters.from)}
            </span>
          )}
          {appliedFilters.to && (
            <span className={styles.statusBadge}>
              To {formatGrowthTimestamp(appliedFilters.to)}
            </span>
          )}
        </div>
      )}

      {filterError && (
        <div className="alert error" role="alert">
          <span>{filterError}</span>
        </div>
      )}

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{error}</span>
          </div>
          <div className={styles.actionsGroup}>
            <button
              type="button"
              className="button secondary"
              disabled={loading || loadingMore}
              onClick={() =>
                void loadHistory(cursorExpired ? null : failedCursor)
              }
            >
              {cursorExpired ? "Reload first page" : "Retry history"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Loading audit history…
        </p>
      ) : items.length === 0 ? (
        <p className={styles.mutedText}>
          No audit entries match the current filters.
        </p>
      ) : (
        <>
          <ul ref={listRef} className={styles.historyList}>
            {items.map((entry) => (
              <li key={entry.id} className={styles.historyRow} tabIndex={-1}>
                <div className={styles.cardHeader}>
                  <strong>{formatGrowthAuditActionLabel(entry.action)}</strong>
                  <span className={styles.fieldHint}>
                    {formatGrowthTimestamp(entry.createdAt)}
                  </span>
                </div>
                <span>{entry.summary}</span>
                <div className={styles.badgeRow}>
                  <span className={styles.typeBadge}>{entry.action}</span>
                  {entry.metadata.revision !== undefined && (
                    <span className={styles.statusBadge}>
                      Revision {entry.metadata.revision}
                    </span>
                  )}
                  {entry.metadata.fromStatus && entry.metadata.toStatus && (
                    <span className={styles.statusBadge}>
                      {entry.metadata.fromStatus} → {entry.metadata.toStatus}
                    </span>
                  )}
                  {entry.metadata.provenance && (
                    <span className={styles.provenanceBadge}>
                      {entry.metadata.provenance}
                      {entry.metadata.verified === false ? " (unverified)" : ""}
                    </span>
                  )}
                  {entry.metadata.brandChangeApproved === true && (
                    <span className={styles.controlBadge}>
                      Brand approval recorded
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {hasMore && (
            <div className={styles.actionsGroup}>
              <button
                type="button"
                className="button secondary"
                disabled={loadingMore || !nextCursor}
                onClick={() =>
                  void loadHistory(nextCursor, { focusFirstNew: true })
                }
              >
                {loadingMore ? "Loading more history…" : "Load more history"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
