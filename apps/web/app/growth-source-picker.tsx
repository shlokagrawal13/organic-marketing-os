"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { api as request } from "./api-client";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import {
  DEFAULT_GROWTH_TAKE,
  INTERNAL_SOURCE_KINDS,
  buildInternalSourceSearchQueryString,
  extractOrganizationIdFromBase,
  formatGrowthTimestamp,
  formatInternalSourceKindLabel,
  isAbortError,
  isExpiredCursorError,
  parseGrowthInternalSourceSearchResponse,
  type GrowthInternalSourceItem,
  type InternalSourceKind,
} from "./growth-helpers";

export default function GrowthSourcePicker({
  api,
  base,
  experimentId,
  sourceKind,
  selectedRef,
  selectedLabel,
  disabled,
  onSourceKindChange,
  onSelectSource,
}: {
  api: typeof request;
  base: string;
  experimentId: string;
  sourceKind: InternalSourceKind;
  selectedRef: string;
  selectedLabel: string;
  disabled?: boolean;
  onSourceKindChange: (nextKind: InternalSourceKind) => void;
  onSelectSource: (
    ref: string,
    label: string,
    kind: InternalSourceKind,
  ) => void;
}) {
  const [searchInput, setSearchInput] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [items, setItems] = useState<GrowthInternalSourceItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [cursorExpired, setCursorExpired] = useState(false);
  const [failedCursor, setFailedCursor] = useState<string | null>(null);
  const [kindClearedNotice, setKindClearedNotice] = useState("");

  const kindId = useId();
  const searchId = useId();
  const radioName = useId();
  const headingId = useId();

  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const scopeRef = useRef("");
  const loadedScopeRef = useRef("");
  const loadingMoreLockRef = useRef(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const loadMoreBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeOrgId = extractOrganizationIdFromBase(base);

  const loadSources = useCallback(
    async (cursor?: string | null, opts?: { focusFirstNew?: boolean }) => {
      const normalizedQ = appliedQ.trim();
      const scope = `${base}|${experimentId}|${sourceKind}|${normalizedQ}`;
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

      const qs = buildInternalSourceSearchQueryString({
        kind: sourceKind,
        q: normalizedQ,
        take: DEFAULT_GROWTH_TAKE,
        cursor: cursor ?? undefined,
      });

      const previousLength = cursor ? items.length : 0;

      try {
        const raw = await api(
          `${base}/growth/internal-sources/search${qs}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (gen !== genRef.current || scopeRef.current !== scope) return;
        const parsed = parseGrowthInternalSourceSearchResponse(raw, {
          organizationId: activeOrgId,
          kind: sourceKind,
          q: normalizedQ,
        });
        if (cursor) {
          setItems((curr) => {
            const seen = new Set(curr.map((i) => i.ref));
            return [...curr, ...parsed.items.filter((i) => !seen.has(i.ref))];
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
            const radios = listRef.current?.querySelectorAll<HTMLInputElement>(
              'input[type="radio"]',
            );
            radios?.[previousLength]?.focus();
          });
        }
      } catch (err) {
        if (isAbortError(err)) return;
        if (gen !== genRef.current || scopeRef.current !== scope) return;
        const safe = toSafeGrowthError(err, cursor ? "sourcesMore" : "sources");
        if (cursor && (safe.expiredCursor || isExpiredCursorError(err))) {
          setCursorExpired(true);
          setFailedCursor(null);
          setNextCursor(null);
          setHasMore(false);
          setError(
            "Pagination cursor expired or changed. Reload from the first page to continue browsing eligible sources.",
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
    [activeOrgId, api, appliedQ, base, experimentId, items.length, sourceKind],
  );

  // Reset search state on workspace or experiment switch so nothing leaks across scopes.
  useEffect(() => {
    abortRef.current?.abort();
    genRef.current += 1;
    loadedScopeRef.current = "";
    loadingMoreLockRef.current = false;
    setSearchInput("");
    setAppliedQ("");
    setItems([]);
    setHasMore(false);
    setNextCursor(null);
    setError("");
    setCursorExpired(false);
    setFailedCursor(null);
    setKindClearedNotice("");
  }, [base, experimentId]);

  useEffect(() => {
    void loadSources(null);
    return () => {
      abortRef.current?.abort();
    };
  }, [base, experimentId, sourceKind, appliedQ]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleKindSelect(nextKind: InternalSourceKind) {
    if (nextKind === sourceKind) return;
    abortRef.current?.abort();
    setItems([]);
    setHasMore(false);
    setNextCursor(null);
    setError("");
    setCursorExpired(false);
    if (selectedRef && !selectedRef.startsWith(`${nextKind}:`)) {
      setKindClearedNotice(
        `Previous source selection cleared after switching to ${formatInternalSourceKindLabel(nextKind)}.`,
      );
      onSelectSource("", "", nextKind);
    } else {
      setKindClearedNotice("");
    }
    onSourceKindChange(nextKind);
  }

  function applySearch() {
    const nextQ = searchInput.trim();
    setKindClearedNotice("");
    if (nextQ === appliedQ) {
      void loadSources(null);
      return;
    }
    setAppliedQ(nextQ);
  }

  function clearSearch() {
    setSearchInput("");
    setKindClearedNotice("");
    if (appliedQ === "") {
      void loadSources(null);
      return;
    }
    setAppliedQ("");
  }

  const selectionMatchesKind =
    Boolean(selectedRef) && selectedRef.startsWith(`${sourceKind}:`);

  return (
    <div
      className={`${styles.sourcePickerBox} ${styles.fullSpan}`}
      role="region"
      aria-labelledby={headingId}
      aria-busy={loading || loadingMore ? "true" : "false"}
    >
      <div className={styles.cardHeader}>
        <strong id={headingId}>Verified internal source picker</strong>
        <span className={styles.statusBadge}>
          {items.length} loaded{hasMore ? " (more available)" : ""}
        </span>
      </div>

      <p className={styles.fieldHint}>
        Browse eligible workspace records beyond the newest 25 items. Source
        links verify entity identity only; entered counts stay unverified.
      </p>

      {selectionMatchesKind && (
        <div className={styles.selectedSourceCard} role="status">
          <span>
            <strong>Selected source:</strong> {selectedLabel || selectedRef}{" "}
            <span className={styles.fieldHint}>[{selectedRef}]</span>
          </span>
          <button
            type="button"
            className="button secondary"
            disabled={disabled}
            onClick={() => onSelectSource("", "", sourceKind)}
          >
            Clear selection
          </button>
        </div>
      )}

      {kindClearedNotice && (
        <p className={styles.fieldHint} role="status">
          {kindClearedNotice}
        </p>
      )}

      <div className={styles.sourceSearchRow}>
        <label className={styles.fieldLabel} htmlFor={kindId}>
          <span>Source type</span>
          <select
            id={kindId}
            value={sourceKind}
            disabled={disabled}
            onChange={(e) =>
              handleKindSelect(e.target.value as InternalSourceKind)
            }
          >
            {INTERNAL_SOURCE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {formatInternalSourceKindLabel(kind)}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.fieldLabel} htmlFor={searchId}>
          <span>Search eligible source labels</span>
          <input
            id={searchId}
            type="search"
            value={searchInput}
            disabled={disabled}
            maxLength={120}
            placeholder="Literal text match (supports %, _, \)"
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applySearch();
              }
            }}
          />
        </label>

        <div className={styles.actionsGroup}>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || loading}
            onClick={applySearch}
          >
            Search sources
          </button>
          {(searchInput || appliedQ) && (
            <button
              type="button"
              className="button secondary"
              disabled={disabled || loading}
              onClick={clearSearch}
            >
              Clear filter
            </button>
          )}
        </div>
      </div>

      {appliedQ && (
        <p className={styles.fieldHint}>
          Applied filter: <strong>{appliedQ}</strong> in{" "}
          {formatInternalSourceKindLabel(sourceKind)}
        </p>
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
              disabled={disabled || loading || loadingMore}
              onClick={() =>
                void loadSources(cursorExpired ? null : failedCursor)
              }
            >
              {cursorExpired ? "Reload first page" : "Retry source search"}
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <p className={styles.mutedText} role="status">
          Loading eligible{" "}
          {formatInternalSourceKindLabel(sourceKind).toLowerCase()}…
        </p>
      ) : items.length === 0 ? (
        <p className={styles.mutedText}>
          No matching eligible{" "}
          {formatInternalSourceKindLabel(sourceKind).toLowerCase()} found
          {appliedQ ? ` for "${appliedQ}".` : " in this workspace."}
        </p>
      ) : (
        <>
          <ul ref={listRef} className={styles.sourceOptionList}>
            {items.map((item) => {
              const checked =
                selectedRef.toLowerCase() === item.ref.toLowerCase();
              return (
                <li key={item.ref}>
                  <label
                    className={`${styles.sourceOptionRow} ${
                      checked ? styles.sourceOptionRowSelected : ""
                    }`}
                  >
                    <input
                      type="radio"
                      name={radioName}
                      value={item.ref}
                      checked={checked}
                      disabled={disabled}
                      onChange={() =>
                        onSelectSource(item.ref, item.label, item.kind)
                      }
                    />
                    <span className={styles.sourceOptionMeta}>
                      <span>
                        <strong>{item.label}</strong>
                      </span>
                      <span className={styles.fieldHint}>
                        {formatInternalSourceKindLabel(item.kind)} ·{" "}
                        {formatGrowthTimestamp(item.timestamp)} · {item.status}{" "}
                        · {item.ref}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {hasMore && (
            <div className={styles.actionsGroup}>
              <button
                ref={loadMoreBtnRef}
                type="button"
                className="button secondary"
                disabled={disabled || loadingMore || !nextCursor}
                onClick={() =>
                  void loadSources(nextCursor, { focusFirstNew: true })
                }
              >
                {loadingMore ? "Loading more sources…" : "Load more sources"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
