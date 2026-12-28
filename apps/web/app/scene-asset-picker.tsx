"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { X } from "lucide-react";
import { api } from "./api-client";
import { accessDenied } from "./protected-snapshot";
import {
  ASSET_INTELLIGENCE_NOTICE,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import { mergeAssetRecommendationPages } from "../../../packages/core/asset-reuse";
import { extractWorkspaceIdFromBase } from "./asset-intelligence-panel-helpers";
import {
  SCENE_PICKER_PAGE_SIZE,
  SCENE_PICKER_REUSE_TAKE,
  buildSceneAssetLibraryQuery,
  buildSceneAssetReuseQuery,
  isSingleAssetUnavailableError,
  sanitizeScenePickerError,
  toSceneAssetRowFromRec,
  validateSceneAssetLibraryPage,
  validateSceneAssetReusePage,
  validateSingleSceneAsset,
  type SceneAssetRow,
  type ScenePickerKindFilter,
  type ScenePickerMode,
} from "./scene-asset-picker-helpers";
import styles from "./scene-asset-picker.module.css";

type AppliedFilter = {
  q: string;
  kind: ScenePickerKindFilter;
};

type FailedAction =
  | { tab: "library"; skip: number; filter: AppliedFilter }
  | { tab: "reuse"; cursor: string | null; filter: AppliedFilter }
  | { tab: "select"; assetId: string; kindFilter: ScenePickerKindFilter };

/**
 * Wires the private Asset Library server-filtered visual/audio pagination AND
 * PR #85 bounded keyset reuse recommendations into Video Studio scene/music
 * selection. Discloses metadata-only matching (never claims semantic/legal
 * verification).
 */
export function SceneAssetPicker({
  open,
  base,
  mode,
  aspect,
  title,
  onSelect,
  onClose,
  onAccessLost,
}: {
  open: boolean;
  base: string;
  mode: ScenePickerMode;
  aspect?: "9:16" | "16:9" | "1:1";
  title: string;
  onSelect: (asset: SceneAssetRow) => void;
  onClose: () => void;
  onAccessLost?: () => void;
}) {
  const idPrefix = useId();
  const libraryTabId = `${idPrefix}-tab-library`;
  const reuseTabId = `${idPrefix}-tab-reuse`;
  const libraryPanelId = `${idPrefix}-panel-library`;
  const reusePanelId = `${idPrefix}-panel-reuse`;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const libraryTabRef = useRef<HTMLButtonElement>(null);
  const reuseTabRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultsPanelRef = useRef<HTMLDivElement>(null);
  const focusResultsPendingRef = useRef(false);
  const prevScopeRef = useRef({ base, mode });

  const abortRef = useRef<AbortController | null>(null);
  const selectAbortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const selectSeqRef = useRef(0);

  const [tab, setTab] = useState<"reuse" | "library">("library");
  const [queryInput, setQueryInput] = useState("");
  const [kindFilter, setKindFilter] = useState<ScenePickerKindFilter>("");
  const [appliedFilter, setAppliedFilter] = useState<AppliedFilter>({
    q: "",
    kind: "",
  });

  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [failedAction, setFailedAction] = useState<FailedAction | null>(null);
  const [accessBlocked, setAccessBlocked] = useState(false);

  const [libraryItems, setLibraryItems] = useState<SceneAssetRow[]>([]);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [skip, setSkip] = useState(0);
  const [pastEndAfterChange, setPastEndAfterChange] = useState(false);

  const [reuseResult, setReuseResult] =
    useState<AssetRecommendationResult | null>(null);
  const [reuseCursor, setReuseCursor] = useState<string | null>(null);
  const reuseResultRef = useRef<AssetRecommendationResult | null>(null);
  reuseResultRef.current = reuseResult;

  const openRef = useRef(open);
  const baseRef = useRef(base);
  const modeRef = useRef(mode);
  const aspectRef = useRef(aspect);
  const tabRef = useRef(tab);
  const onAccessLostRef = useRef(onAccessLost);
  const onSelectRef = useRef(onSelect);
  const onCloseRef = useRef(onClose);
  openRef.current = open;
  baseRef.current = base;
  modeRef.current = mode;
  aspectRef.current = aspect;
  tabRef.current = tab;
  onAccessLostRef.current = onAccessLost;
  onSelectRef.current = onSelect;
  onCloseRef.current = onClose;

  const clearProtectedState = useCallback(() => {
    abortRef.current?.abort();
    selectAbortRef.current?.abort();
    seqRef.current += 1;
    selectSeqRef.current += 1;
    setLoading(false);
    setSelectingId(null);
    setLibraryItems([]);
    setLibraryTotal(0);
    setSkip(0);
    setPastEndAfterChange(false);
    setReuseResult(null);
    setReuseCursor(null);
    reuseResultRef.current = null;
    setFailedAction(null);
  }, []);

  const handleWorkspaceAccessLoss = useCallback(
    (message: string) => {
      clearProtectedState();
      setAccessBlocked(true);
      setError(message);
      onAccessLostRef.current?.();
    },
    [clearProtectedState],
  );

  const restoreOpenerFocus = useCallback(() => {
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      queueMicrotask(() => {
        if (opener.isConnected) opener.focus();
      });
    }
  }, []);

  const closeDialogSafely = useCallback(() => {
    abortRef.current?.abort();
    selectAbortRef.current?.abort();
    seqRef.current += 1;
    selectSeqRef.current += 1;
    setLoading(false);
    setSelectingId(null);
    onCloseRef.current();
  }, []);

  const loadLibrary = useCallback(
    async (targetSkip: number, filter: AppliedFilter) => {
      abortRef.current?.abort();
      selectAbortRef.current?.abort();
      selectSeqRef.current += 1;
      setSelectingId(null);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++seqRef.current;
      const reqBase = baseRef.current;
      const reqMode = modeRef.current;
      const reqTab = "library" as const;
      const expectedOrg = extractWorkspaceIdFromBase(reqBase);
      const effectiveKind = reqMode === "audio" ? "" : filter.kind;

      setLoading(true);
      setError("");
      setFailedAction(null);
      setAccessBlocked(false);
      setPastEndAfterChange(false);
      // Clear stale rows when starting a fresh page-0 query so old criteria cannot be selected
      if (targetSkip === 0) {
        setLibraryItems([]);
        setLibraryTotal(0);
        setSkip(0);
      }

      try {
        const qs = buildSceneAssetLibraryQuery({
          mode: reqMode,
          kindFilter: effectiveKind,
          q: filter.q,
          skip: targetSkip,
          take: SCENE_PICKER_PAGE_SIZE,
        });
        const res = await api(
          `${reqBase}/assets?${qs}`,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (
          ctrl.signal.aborted ||
          seq !== seqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current ||
          tabRef.current !== reqTab
        ) {
          return;
        }
        const validated = validateSceneAssetLibraryPage({
          raw: res,
          expectedOrgId: expectedOrg,
          mode: reqMode,
          kindFilter: effectiveKind,
          skip: targetSkip,
          take: SCENE_PICKER_PAGE_SIZE,
        });
        setLibraryItems(validated.items);
        setLibraryTotal(validated.total);
        setSkip(targetSkip);
        setPastEndAfterChange(validated.pastEndAfterChange);
        setAppliedFilter({ q: filter.q.trim(), kind: effectiveKind });
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          seq !== seqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current ||
          tabRef.current !== reqTab
        ) {
          return;
        }
        if (accessDenied(err)) {
          handleWorkspaceAccessLoss("Asset library access is unavailable.");
          return;
        }
        setFailedAction({
          tab: "library",
          skip: targetSkip,
          filter: { q: filter.q.trim(), kind: effectiveKind },
        });
        setError(
          sanitizeScenePickerError(
            err,
            "Could not load workspace assets. Try again.",
          ),
        );
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [handleWorkspaceAccessLoss],
  );

  const loadReuse = useCallback(
    async (cursor: string | null, filter: AppliedFilter) => {
      abortRef.current?.abort();
      selectAbortRef.current?.abort();
      selectSeqRef.current += 1;
      setSelectingId(null);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++seqRef.current;
      const reqBase = baseRef.current;
      const reqMode = modeRef.current;
      const reqAspect = aspectRef.current;
      const reqTab = "reuse" as const;
      const expectedOrg = extractWorkspaceIdFromBase(reqBase);
      const effectiveKind = reqMode === "audio" ? "" : filter.kind;

      setLoading(true);
      setError("");
      setFailedAction(null);
      setAccessBlocked(false);
      if (!cursor) {
        setReuseResult(null);
        setReuseCursor(null);
        reuseResultRef.current = null;
      }

      try {
        const qs = buildSceneAssetReuseQuery({
          mode: reqMode,
          kindFilter: effectiveKind,
          aspect: reqAspect,
          q: filter.q,
          cursor,
          take: SCENE_PICKER_REUSE_TAKE,
        });
        const res = await api(
          `${reqBase}/asset-intelligence/recommendations?${qs}`,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (
          ctrl.signal.aborted ||
          seq !== seqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current ||
          tabRef.current !== reqTab
        ) {
          return;
        }
        const validated = validateSceneAssetReusePage({
          raw: res,
          expectedOrgId: expectedOrg,
          mode: reqMode,
          kindFilter: effectiveKind,
        });
        if (cursor && reuseResultRef.current) {
          const merged = mergeAssetRecommendationPages({
            prior: reuseResultRef.current,
            page: validated,
            take: SCENE_PICKER_REUSE_TAKE,
          });
          setReuseResult(merged);
          setReuseCursor(merged.nextCursor ?? null);
        } else {
          setReuseResult(validated);
          setReuseCursor(validated.nextCursor ?? null);
        }
        setAppliedFilter({ q: filter.q.trim(), kind: effectiveKind });
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          seq !== seqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current ||
          tabRef.current !== reqTab
        ) {
          return;
        }
        if (accessDenied(err)) {
          handleWorkspaceAccessLoss(
            "Asset reuse recommendations are unavailable.",
          );
          return;
        }
        const fallback = cursor
          ? "Could not search older assets. Try again or start a fresh search."
          : "Could not load reuse recommendations. Try again.";
        setFailedAction({
          tab: "reuse",
          cursor,
          filter: { q: filter.q.trim(), kind: effectiveKind },
        });
        setError(sanitizeScenePickerError(err, fallback));
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [handleWorkspaceAccessLoss],
  );

  // Manage modal lifecycle and restore opener focus cleanly on every close path
  useEffect(() => {
    const dlg = dialogRef.current;
    if (open) {
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        openerRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      }
      if (dlg && !dlg.open) dlg.showModal();
      queueMicrotask(() => {
        searchInputRef.current?.focus();
      });
    } else {
      if (dlg && dlg.open) dlg.close();
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        restoreOpenerFocus();
      }
    }
  }, [open, restoreOpenerFocus]);

  // Restore keyboard focus to the results panel after a retry/recovery button unmounts
  useEffect(() => {
    if (!open || loading || !focusResultsPendingRef.current) return;
    focusResultsPendingRef.current = false;
    queueMicrotask(() => {
      if (resultsPanelRef.current?.isConnected) {
        resultsPanelRef.current.focus();
      }
    });
  }, [open, loading]);

  // Reset and reload cleanly whenever open/tab/workspace/mode/aspect changes
  useEffect(() => {
    if (!open) {
      prevScopeRef.current = { base, mode };
      clearProtectedState();
      setTab("library");
      tabRef.current = "library";
      setAccessBlocked(false);
      setError("");
      setQueryInput("");
      setKindFilter("");
      setAppliedFilter({ q: "", kind: "" });
      return;
    }
    const scopeChanged =
      prevScopeRef.current.base !== base || prevScopeRef.current.mode !== mode;
    prevScopeRef.current = { base, mode };
    if (scopeChanged && tab !== "library") {
      clearProtectedState();
      setTab("library");
      tabRef.current = "library";
      return;
    }
    const freshFilter: AppliedFilter = { q: "", kind: "" };
    setQueryInput("");
    setKindFilter("");
    setAppliedFilter(freshFilter);
    setAccessBlocked(false);
    setError("");
    clearProtectedState();
    if (tab === "library") {
      void loadLibrary(0, freshFilter);
    } else {
      void loadReuse(null, freshFilter);
    }
    return () => {
      abortRef.current?.abort();
      selectAbortRef.current?.abort();
    };
  }, [
    open,
    tab,
    base,
    mode,
    aspect,
    clearProtectedState,
    loadLibrary,
    loadReuse,
  ]);

  const handleSelectAsset = useCallback(
    async (assetId: string) => {
      if (selectingId || loading || accessBlocked) return;
      selectAbortRef.current?.abort();
      const ctrl = new AbortController();
      selectAbortRef.current = ctrl;
      const seq = ++selectSeqRef.current;
      const reqBase = baseRef.current;
      const reqMode = modeRef.current;
      const reqKind = reqMode === "audio" ? "" : appliedFilter.kind;
      const expectedOrg = extractWorkspaceIdFromBase(reqBase);

      setSelectingId(assetId);
      setError("");
      setFailedAction(null);
      try {
        const raw = await api(
          `${reqBase}/assets/${assetId}`,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (
          ctrl.signal.aborted ||
          seq !== selectSeqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current
        ) {
          return;
        }
        const verified = validateSingleSceneAsset({
          raw,
          expectedOrgId: expectedOrg,
          expectedAssetId: assetId,
          mode: reqMode,
          kindFilter: reqKind,
        });
        onSelectRef.current(verified);
        closeDialogSafely();
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          seq !== selectSeqRef.current ||
          !openRef.current ||
          reqBase !== baseRef.current ||
          reqMode !== modeRef.current
        ) {
          return;
        }
        if (isSingleAssetUnavailableError(err)) {
          setError(
            "This asset is no longer available or was archived. Reload assets to update the list.",
          );
          return;
        }
        if (accessDenied(err)) {
          handleWorkspaceAccessLoss("Asset library access is unavailable.");
          return;
        }
        setFailedAction({ tab: "select", assetId, kindFilter: reqKind });
        setError(
          sanitizeScenePickerError(
            err,
            "Could not verify the selected asset. Try again.",
          ),
        );
      } finally {
        if (seq === selectSeqRef.current) setSelectingId(null);
      }
    },
    [
      accessBlocked,
      appliedFilter.kind,
      closeDialogSafely,
      handleWorkspaceAccessLoss,
      loading,
      selectingId,
    ],
  );

  const hasUnappliedQuery = queryInput.trim() !== appliedFilter.q;
  const interactionLocked =
    loading || selectingId !== null || hasUnappliedQuery || accessBlocked;

  function applySearch(nextQ: string, nextKind: ScenePickerKindFilter) {
    const filter: AppliedFilter = {
      q: nextQ.trim(),
      kind: mode === "audio" ? "" : nextKind,
    };
    setAppliedFilter(filter);
    if (tab === "library") {
      void loadLibrary(0, filter);
    } else {
      void loadReuse(null, filter);
    }
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (
      e.key !== "ArrowRight" &&
      e.key !== "ArrowLeft" &&
      e.key !== "Home" &&
      e.key !== "End"
    ) {
      return;
    }
    e.preventDefault();
    const nextTab: "library" | "reuse" =
      e.key === "Home"
        ? "library"
        : e.key === "End"
          ? "reuse"
          : tab === "library"
            ? "reuse"
            : "library";
    setTab(nextTab);
    queueMicrotask(() => {
      if (nextTab === "library") libraryTabRef.current?.focus();
      else reuseTabRef.current?.focus();
    });
  }

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${styles.dialog}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        closeDialogSafely();
      }}
    >
      <div className="section-top">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close asset picker"
          onClick={closeDialogSafely}
        >
          <X size={18} />
        </button>
      </div>

      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Asset source"
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={libraryTabRef}
          id={libraryTabId}
          type="button"
          role="tab"
          aria-selected={tab === "library"}
          aria-controls={libraryPanelId}
          tabIndex={tab === "library" ? 0 : -1}
          className={`button${tab === "library" ? " primary" : " secondary"}`}
          onClick={() => setTab("library")}
        >
          Browse library
        </button>
        <button
          ref={reuseTabRef}
          id={reuseTabId}
          type="button"
          role="tab"
          aria-selected={tab === "reuse"}
          aria-controls={reusePanelId}
          tabIndex={tab === "reuse" ? 0 : -1}
          className={`button${tab === "reuse" ? " primary" : " secondary"}`}
          onClick={() => setTab("reuse")}
        >
          Smart reuse recommendations
        </button>
      </div>

      <p className={styles.disclosure}>{ASSET_INTELLIGENCE_NOTICE}</p>

      <form
        className={styles.controls}
        onSubmit={(e) => {
          e.preventDefault();
          applySearch(queryInput, kindFilter);
        }}
      >
        <label>
          Search workspace assets
          <input
            ref={searchInputRef}
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Name, tag, or keyword"
            maxLength={120}
            disabled={accessBlocked}
          />
        </label>
        {mode === "visual" && (
          <label>
            Media type
            <select
              value={kindFilter}
              disabled={accessBlocked}
              onChange={(e) => {
                const nextKind = e.target.value as ScenePickerKindFilter;
                setKindFilter(nextKind);
                applySearch(queryInput, nextKind);
              }}
            >
              <option value="">Images & videos</option>
              <option value="IMAGE">Images only</option>
              <option value="VIDEO">Videos only</option>
            </select>
          </label>
        )}
        <div className={styles.controlActions}>
          <button
            type="submit"
            className="button primary"
            disabled={accessBlocked}
          >
            Search
          </button>
          {(queryInput || appliedFilter.q) && (
            <button
              type="button"
              className="button secondary"
              disabled={accessBlocked}
              onClick={() => {
                setQueryInput("");
                applySearch("", kindFilter);
              }}
            >
              Clear search
            </button>
          )}
        </div>
      </form>

      {hasUnappliedQuery && !accessBlocked && (
        <p className={styles.staleNotice} role="status" aria-live="polite">
          Search text changed — press Search to apply before selecting.
        </p>
      )}

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            {error}
          </div>
          {!accessBlocked && (
            <div className={styles.retryRow}>
              {failedAction?.tab === "library" && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={loading}
                  onClick={() => {
                    focusResultsPendingRef.current = true;
                    void loadLibrary(failedAction.skip, failedAction.filter);
                  }}
                >
                  Retry
                </button>
              )}
              {failedAction?.tab === "reuse" && (
                <>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={loading}
                    onClick={() => {
                      focusResultsPendingRef.current = true;
                      void loadReuse(failedAction.cursor, failedAction.filter);
                    }}
                  >
                    Retry
                  </button>
                  {failedAction.cursor && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={loading}
                      onClick={() => {
                        focusResultsPendingRef.current = true;
                        void loadReuse(null, failedAction.filter);
                      }}
                    >
                      Start fresh search
                    </button>
                  )}
                </>
              )}
              {failedAction?.tab === "select" && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={selectingId !== null}
                  onClick={() => {
                    focusResultsPendingRef.current = true;
                    void handleSelectAsset(failedAction.assetId);
                  }}
                >
                  Retry selection
                </button>
              )}
              {!failedAction && tab === "library" && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={loading}
                  onClick={() => {
                    focusResultsPendingRef.current = true;
                    void loadLibrary(0, appliedFilter);
                  }}
                >
                  Reload assets
                </button>
              )}
              {!failedAction && tab === "reuse" && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={loading}
                  onClick={() => {
                    focusResultsPendingRef.current = true;
                    void loadReuse(null, appliedFilter);
                  }}
                >
                  Refresh recommendations
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {loading && (
        <p role="status" aria-live="polite">
          Loading workspace assets…
        </p>
      )}

      {tab === "library" ? (
        <div
          ref={resultsPanelRef}
          id={libraryPanelId}
          role="tabpanel"
          aria-labelledby={libraryTabId}
          tabIndex={-1}
          aria-busy={loading || selectingId !== null ? "true" : "false"}
        >
          <div className={styles.grid}>
            {libraryItems.map((asset) => (
              <div className={styles.card} key={asset.id}>
                <div className={styles.preview}>
                  {asset.kind === "IMAGE" ? (
                    <img
                      src={`/api${base}/assets/${asset.id}/file`}
                      alt={asset.name}
                      loading="lazy"
                    />
                  ) : asset.kind === "VIDEO" ? (
                    <video
                      src={`/api${base}/assets/${asset.id}/file`}
                      muted
                      preload="metadata"
                      aria-label={asset.name}
                    />
                  ) : (
                    <audio
                      src={`/api${base}/assets/${asset.id}/file`}
                      controls
                      preload="none"
                      aria-label={asset.name}
                    />
                  )}
                </div>
                <span className={styles.cardTitle}>{asset.name}</span>
                <span className={styles.meta}>
                  {asset.kind}
                  {asset.width && asset.height
                    ? ` · ${asset.width}×${asset.height}`
                    : ""}
                  {asset.duration ? ` · ${asset.duration.toFixed(1)}s` : ""}
                </span>
                <span className={styles.meta}>
                  {asset.rightsNote
                    ? "Rights note present (review before publishing)"
                    : "No rights note recorded"}
                </span>
                <button
                  type="button"
                  className="button primary"
                  disabled={interactionLocked}
                  onClick={() => void handleSelectAsset(asset.id)}
                >
                  {selectingId === asset.id ? "Verifying…" : "Select"}
                </button>
              </div>
            ))}
          </div>
          {!loading && pastEndAfterChange && !error && (
            <div className={styles.alertRow}>
              <p className="field-help" role="status" aria-live="polite">
                Assets changed while browsing. Go back to page 1 to view active
                results.
              </p>
              <div className={styles.retryRow}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    focusResultsPendingRef.current = true;
                    void loadLibrary(0, appliedFilter);
                  }}
                >
                  Go to page 1
                </button>
              </div>
            </div>
          )}
          {!loading &&
            !libraryItems.length &&
            !pastEndAfterChange &&
            !error && (
              <p className="field-help" role="status" aria-live="polite">
                No active matching assets found.
              </p>
            )}
          <div className={styles.footerRow}>
            <span className="muted" role="status" aria-live="polite">
              {libraryTotal} active matching asset(s)
            </span>
            <div className="button-row">
              <button
                type="button"
                className="button secondary"
                disabled={interactionLocked || skip === 0}
                onClick={() =>
                  void loadLibrary(
                    Math.max(0, skip - SCENE_PICKER_PAGE_SIZE),
                    appliedFilter,
                  )
                }
              >
                Previous
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={
                  interactionLocked ||
                  skip + libraryItems.length >= libraryTotal
                }
                onClick={() =>
                  void loadLibrary(skip + SCENE_PICKER_PAGE_SIZE, appliedFilter)
                }
              >
                Next
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={resultsPanelRef}
          id={reusePanelId}
          role="tabpanel"
          aria-labelledby={reuseTabId}
          tabIndex={-1}
          aria-busy={loading || selectingId !== null ? "true" : "false"}
        >
          {reuseResult && (
            <p className="field-help" role="status" aria-live="polite">
              {reuseResult.guidance} Checked{" "}
              {reuseResult.coverage.evaluatedAssets} of{" "}
              {reuseResult.coverage.totalTenantAssets} workspace assets.
            </p>
          )}
          <div className={styles.grid}>
            {(reuseResult?.recommendations ?? []).map((rec) => {
              const row = toSceneAssetRowFromRec(rec);
              return (
                <div className={styles.card} key={rec.assetId}>
                  <div className={styles.preview}>
                    {rec.kind === "IMAGE" ? (
                      <img
                        src={`/api${base}/assets/${rec.assetId}/file`}
                        alt={rec.name}
                        loading="lazy"
                      />
                    ) : rec.kind === "VIDEO" ? (
                      <video
                        src={`/api${base}/assets/${rec.assetId}/file`}
                        muted
                        preload="metadata"
                        aria-label={rec.name}
                      />
                    ) : (
                      <audio
                        src={`/api${base}/assets/${rec.assetId}/file`}
                        controls
                        preload="none"
                        aria-label={rec.name}
                      />
                    )}
                  </div>
                  <span className={styles.cardTitle}>{rec.name}</span>
                  <span className={styles.meta}>
                    {rec.kind} · {rec.provenance} · score {rec.score} (metadata)
                  </span>
                  <span className={styles.meta}>
                    {row.rightsNote
                      ? "Rights note recorded"
                      : "Rights note missing"}
                    {rec.renderUsageCount > 0
                      ? ` · used in ${rec.renderUsageCount} render(s)`
                      : ""}
                  </span>
                  <button
                    type="button"
                    className="button primary"
                    disabled={interactionLocked}
                    onClick={() => void handleSelectAsset(rec.assetId)}
                  >
                    {selectingId === rec.assetId ? "Verifying…" : "Reuse asset"}
                  </button>
                </div>
              );
            })}
          </div>
          {!loading &&
            reuseResult &&
            !reuseResult.recommendations.length &&
            !error && (
              <p className="field-help" role="status" aria-live="polite">
                No close metadata matches in the searched window.
              </p>
            )}
          <div className={styles.footerRow}>
            <span className="muted">
              Metadata match only — not semantic or legal verification.
            </span>
            {reuseCursor && (
              <button
                type="button"
                className="button secondary"
                disabled={interactionLocked}
                onClick={() => void loadReuse(reuseCursor, appliedFilter)}
              >
                Search older assets
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
