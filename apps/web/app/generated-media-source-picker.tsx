"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "./api-client";
import { accessDenied } from "./protected-snapshot";
import {
  PICKER_PAGE_SIZE,
  PickerClientError,
  appendUniqueById,
  buildAssetPickerQuery,
  buildContentPickerQuery,
  formatPickerBytes,
  hasSelectableScenes,
  isEligibleReferenceImage,
  moveItem,
  reconcileTargetSelection,
  validatePickerAssetPage,
  validatePickerContentPage,
  type MediaPickerSourceSelection,
  type MediaPickerTargetSelection,
  type PickerAssetItem,
  type PickerContentItem,
} from "./generated-media-picker-helpers";
import styles from "./generated-media-source-picker.module.css";

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function ReferenceImagePicker({
  base,
  expectedOrgId,
  maxSourceImages,
  initialItems,
  initialTotal,
  selectedSources,
  onChangeSelected,
  onAccessDenied,
  disabled,
}: {
  base: string;
  expectedOrgId: string;
  maxSourceImages: number;
  initialItems: PickerAssetItem[];
  initialTotal: number | null;
  selectedSources: MediaPickerSourceSelection[];
  onChangeSelected: (next: MediaPickerSourceSelection[]) => void;
  onAccessDenied: () => void;
  disabled: boolean;
}) {
  const [searchInput, setSearchInput] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [customActive, setCustomActive] = useState(false);
  const [loadedItems, setLoadedItems] = useState<PickerAssetItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [nextSkip, setNextSkip] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [failedRequest, setFailedRequest] = useState<{
    q: string;
    skip: number;
  } | null>(null);

  const searchId = useId();
  const headingId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const baseRef = useRef(base);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const removeBtnRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const moveBtnRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const pendingFocusRef = useRef<
    | { kind: "search" }
    | { kind: "remove"; id: string }
    | { kind: "move"; id: string; preferred: "up" | "down" }
    | null
  >(null);
  baseRef.current = base;

  useEffect(() => {
    const req = pendingFocusRef.current;
    if (!req) return;
    pendingFocusRef.current = null;
    if (req.kind === "search") {
      searchInputRef.current?.focus();
      return;
    }
    if (req.kind === "remove") {
      const btn = removeBtnRefs.current.get(req.id);
      if (btn && !btn.disabled) btn.focus();
      else searchInputRef.current?.focus();
      return;
    }
    const primary = moveBtnRefs.current.get(`${req.id}:${req.preferred}`);
    const fallback = moveBtnRefs.current.get(
      `${req.id}:${req.preferred === "up" ? "down" : "up"}`,
    );
    (primary ?? fallback ?? removeBtnRefs.current.get(req.id))?.focus();
  }, [selectedSources]);

  useEffect(() => {
    abortRef.current?.abort();
    genRef.current += 1;
    setSearchInput("");
    setAppliedQ("");
    setCustomActive(false);
    setLoadedItems([]);
    setTotal(null);
    setNextSkip(0);
    setHasMore(false);
    setLoading(false);
    setError("");
    setFailedRequest(null);
  }, [base]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const items = customActive ? loadedItems : initialItems;
  const effectiveTotal = customActive ? total : initialTotal;
  const effectiveSkip = customActive ? nextSkip : initialItems.length;
  const effectiveHasMore = customActive
    ? hasMore
    : initialTotal !== null
      ? initialItems.length < initialTotal && initialItems.length > 0
      : initialItems.length === PICKER_PAGE_SIZE;

  const eligibleItems = items.filter(isEligibleReferenceImage);
  const remainingCount =
    effectiveTotal !== null
      ? Math.max(0, effectiveTotal - effectiveSkip)
      : null;

  const fetchPage = useCallback(
    async (q: string, skip: number, append: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const gen = ++genRef.current;
      const reqBase = base;
      setLoading(true);
      setError("");
      setFailedRequest(null);
      try {
        const qs = buildAssetPickerQuery({ q, skip, take: PICKER_PAGE_SIZE });
        const raw = await api(
          `${reqBase}/assets${qs}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          gen !== genRef.current ||
          reqBase !== baseRef.current
        ) {
          return;
        }
        const validated = validatePickerAssetPage(
          raw,
          expectedOrgId,
          skip,
          PICKER_PAGE_SIZE,
        );
        setCustomActive(true);
        setAppliedQ(q.trim());
        setLoadedItems((prev) => {
          const baseList = append ? (customActive ? prev : initialItems) : [];
          return appendUniqueById(baseList, validated.items);
        });
        setTotal(validated.total);
        setNextSkip(validated.nextSkip);
        setHasMore(validated.hasMore);
      } catch (err) {
        if (
          isAbortError(err) ||
          gen !== genRef.current ||
          reqBase !== baseRef.current
        ) {
          return;
        }
        if (accessDenied(err)) {
          onAccessDenied();
          return;
        }
        setFailedRequest({ q, skip });
        setError(
          err instanceof PickerClientError
            ? err.message
            : "Could not load reference images. Existing selections are kept; try again.",
        );
      } finally {
        if (gen === genRef.current) setLoading(false);
      }
    },
    [base, customActive, expectedOrgId, initialItems, onAccessDenied],
  );

  function addSource(asset: PickerAssetItem) {
    if (selectedSources.some((s) => s.id === asset.id)) return;
    if (selectedSources.length >= maxSourceImages) return;
    onChangeSelected([
      ...selectedSources,
      { id: asset.id, name: asset.name, bytes: asset.bytes, staleReason: null },
    ]);
  }

  return (
    <div
      className={styles.pickerBox}
      role="region"
      aria-labelledby={headingId}
      aria-busy={loading ? "true" : "false"}
    >
      <div className={styles.pickerHeader}>
        <strong id={headingId}>
          Reference images (optional, up to {maxSourceImages})
        </strong>
        <span className={styles.metaText}>
          {selectedSources.length}/{maxSourceImages} selected
        </span>
      </div>

      {selectedSources.length > 0 && (
        <ul
          className={styles.optionList}
          aria-label="Selected reference images"
        >
          {selectedSources.map((sel, index) => {
            const onCurrentPage = items.some((item) => item.id === sel.id);
            return (
              <li
                key={sel.id}
                className={`${styles.optionRow} ${
                  sel.staleReason ? styles.staleRow : styles.selectedRow
                }`}
              >
                <div className={styles.itemMeta}>
                  <strong>
                    {index + 1}. {sel.name}
                  </strong>
                  <span className={styles.metaText}>
                    {formatPickerBytes(sel.bytes)}
                    {!onCurrentPage
                      ? " · Selected from another page or search"
                      : ""}
                  </span>
                  {sel.staleReason && (
                    <span className="alert error" role="alert">
                      {sel.staleReason}
                    </span>
                  )}
                </div>
                <div className={styles.actions}>
                  {index > 0 && (
                    <button
                      ref={(el) => {
                        moveBtnRefs.current.set(`${sel.id}:up`, el);
                      }}
                      type="button"
                      className="button secondary"
                      disabled={disabled}
                      aria-label={`Move ${sel.name} earlier`}
                      onClick={() => {
                        pendingFocusRef.current = {
                          kind: "move",
                          id: sel.id,
                          preferred: "up",
                        };
                        onChangeSelected(moveItem(selectedSources, index, -1));
                      }}
                    >
                      Up
                    </button>
                  )}
                  {index < selectedSources.length - 1 && (
                    <button
                      ref={(el) => {
                        moveBtnRefs.current.set(`${sel.id}:down`, el);
                      }}
                      type="button"
                      className="button secondary"
                      disabled={disabled}
                      aria-label={`Move ${sel.name} later`}
                      onClick={() => {
                        pendingFocusRef.current = {
                          kind: "move",
                          id: sel.id,
                          preferred: "down",
                        };
                        onChangeSelected(moveItem(selectedSources, index, 1));
                      }}
                    >
                      Down
                    </button>
                  )}
                  <button
                    ref={(el) => {
                      removeBtnRefs.current.set(sel.id, el);
                    }}
                    type="button"
                    className="button secondary"
                    disabled={disabled}
                    aria-label={`Remove ${sel.name}`}
                    onClick={() => {
                      const nextList = selectedSources.filter(
                        (item) => item.id !== sel.id,
                      );
                      if (nextList.length === 0) {
                        pendingFocusRef.current = { kind: "search" };
                      } else {
                        const fallbackItem =
                          nextList[Math.min(index, nextList.length - 1)];
                        pendingFocusRef.current = {
                          kind: "remove",
                          id: fallbackItem.id,
                        };
                      }
                      onChangeSelected(nextList);
                    }}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className={styles.searchRow}>
        <label className={styles.searchField} htmlFor={searchId}>
          <span>Search reference images</span>
          <input
            ref={searchInputRef}
            id={searchId}
            type="search"
            value={searchInput}
            maxLength={200}
            disabled={disabled}
            placeholder="Filter by image name or tag"
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void fetchPage(searchInput, 0, false);
              }
            }}
          />
        </label>
        <div className={styles.actions}>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || loading}
            onClick={() => void fetchPage(searchInput, 0, false)}
          >
            Search images
          </button>
          {(searchInput || appliedQ || customActive) && (
            <button
              type="button"
              className="button secondary"
              disabled={disabled || loading}
              onClick={() => {
                setSearchInput("");
                void fetchPage("", 0, false);
              }}
            >
              Clear image search
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{error}</span>
          </div>
          {failedRequest && (
            <div className={styles.actions}>
              <button
                type="button"
                className="button secondary"
                disabled={disabled || loading}
                onClick={() =>
                  void fetchPage(
                    failedRequest.q,
                    failedRequest.skip,
                    failedRequest.skip > 0,
                  )
                }
              >
                Retry images
              </button>
            </div>
          )}
        </div>
      )}

      {loading && items.length === 0 ? (
        <p className="field-help" role="status">
          Loading eligible images…
        </p>
      ) : eligibleItems.length === 0 ? (
        <p className="field-help" role="status">
          {effectiveHasMore
            ? `No eligible images (≤ 8 MiB) on this page.${remainingCount !== null ? ` ${remainingCount} more image record${remainingCount === 1 ? "" : "s"} remain — load more to continue.` : ""}`
            : appliedQ
              ? `No eligible images matched "${appliedQ}".`
              : "No active reference images (≤ 8 MiB) found."}
        </p>
      ) : (
        <ul
          className={styles.optionList}
          aria-label="Available reference images"
        >
          {eligibleItems.map((asset) => {
            const isSelected = selectedSources.some((s) => s.id === asset.id);
            const atLimit =
              !isSelected && selectedSources.length >= maxSourceImages;
            return (
              <li
                key={asset.id}
                className={`${styles.optionRow} ${
                  isSelected ? styles.selectedRow : ""
                }`}
              >
                <div className={styles.itemMeta}>
                  <strong>{asset.name}</strong>
                  <span className={styles.metaText}>
                    {formatPickerBytes(asset.bytes)}
                  </span>
                </div>
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled || isSelected || atLimit}
                  aria-label={`Select ${asset.name}`}
                  onClick={() => addSource(asset)}
                >
                  {isSelected ? "Selected" : "Select"}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {effectiveHasMore && (
        <div className={styles.actions}>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || loading}
            onClick={() => void fetchPage(appliedQ, effectiveSkip, true)}
          >
            {loading ? "Loading images…" : "Load more images"}
          </button>
          {remainingCount !== null && (
            <span className={styles.metaText}>
              {remainingCount} more image record
              {remainingCount === 1 ? "" : "s"} available
            </span>
          )}
        </div>
      )}

      <span className="field-help">
        Select none for text-only generation. Reference order is preserved in
        the provider request.
      </span>
    </div>
  );
}

export function TargetContentScenePicker({
  base,
  expectedOrgId,
  kind,
  initialItems,
  initialTotal,
  targetSelection,
  onChangeTarget,
  onAccessDenied,
  disabled,
}: {
  base: string;
  expectedOrgId: string;
  kind: string;
  initialItems: PickerContentItem[];
  initialTotal: number | null;
  targetSelection: MediaPickerTargetSelection | null;
  onChangeTarget: (next: MediaPickerTargetSelection | null) => void;
  onAccessDenied: () => void;
  disabled: boolean;
}) {
  const [searchInput, setSearchInput] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [customActive, setCustomActive] = useState(false);
  const [loadedItems, setLoadedItems] = useState<PickerContentItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [nextSkip, setNextSkip] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [failedRequest, setFailedRequest] = useState<{
    q: string;
    skip: number;
  } | null>(null);

  const searchId = useId();
  const contentSelectId = useId();
  const sceneSelectId = useId();
  const contentSelectRef = useRef<HTMLSelectElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);
  const baseRef = useRef(base);
  baseRef.current = base;

  useEffect(() => {
    abortRef.current?.abort();
    genRef.current += 1;
    setSearchInput("");
    setAppliedQ("");
    setCustomActive(false);
    setLoadedItems([]);
    setTotal(null);
    setNextSkip(0);
    setHasMore(false);
    setLoading(false);
    setVerifying(false);
    setError("");
    setFailedRequest(null);
  }, [base]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const items = customActive ? loadedItems : initialItems;
  const effectiveTotal = customActive ? total : initialTotal;
  const effectiveSkip = customActive ? nextSkip : initialItems.length;
  const effectiveHasMore = customActive
    ? hasMore
    : initialTotal !== null
      ? initialItems.length < initialTotal && initialItems.length > 0
      : initialItems.length === PICKER_PAGE_SIZE;

  const eligibleContent = items.filter(hasSelectableScenes);
  const remainingCount =
    effectiveTotal !== null
      ? Math.max(0, effectiveTotal - effectiveSkip)
      : null;

  const matchedLoadedContent = targetSelection
    ? eligibleContent.find((c) => c.id === targetSelection.contentId)
    : undefined;
  const pinTargetOption =
    targetSelection && !matchedLoadedContent ? targetSelection : null;

  const fetchPage = useCallback(
    async (q: string, skip: number, append: boolean) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const gen = ++genRef.current;
      const reqBase = base;
      setLoading(true);
      setError("");
      setFailedRequest(null);
      try {
        const qs = buildContentPickerQuery({ q, skip, take: PICKER_PAGE_SIZE });
        const raw = await api(
          `${reqBase}/content${qs}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          gen !== genRef.current ||
          reqBase !== baseRef.current
        ) {
          return;
        }
        const validated = validatePickerContentPage(
          raw,
          expectedOrgId,
          skip,
          PICKER_PAGE_SIZE,
        );
        setCustomActive(true);
        setAppliedQ(q.trim());
        setLoadedItems((prev) => {
          const baseList = append ? (customActive ? prev : initialItems) : [];
          return appendUniqueById(baseList, validated.items);
        });
        setTotal(validated.total);
        setNextSkip(validated.nextSkip);
        setHasMore(validated.hasMore);
      } catch (err) {
        if (
          isAbortError(err) ||
          gen !== genRef.current ||
          reqBase !== baseRef.current
        ) {
          return;
        }
        if (accessDenied(err)) {
          onAccessDenied();
          return;
        }
        setFailedRequest({ q, skip });
        setError(
          err instanceof PickerClientError
            ? err.message
            : "Could not load target content. Existing selection is kept; try again.",
        );
      } finally {
        if (gen === genRef.current) setLoading(false);
      }
    },
    [base, customActive, expectedOrgId, initialItems, onAccessDenied],
  );

  async function verifySelectedTarget() {
    if (!targetSelection || verifying) return;
    setVerifying(true);
    setError("");
    const reqBase = base;
    try {
      const fresh = await api(
        `${reqBase}/content/${targetSelection.contentId}`,
      );
      if (reqBase !== baseRef.current) return;
      onChangeTarget(
        reconcileTargetSelection(targetSelection, fresh, expectedOrgId),
      );
    } catch (err) {
      if (reqBase !== baseRef.current) return;
      if (accessDenied(err)) {
        const status = (err as { status?: number })?.status;
        if (status === 404) {
          onChangeTarget({
            ...targetSelection,
            staleReason:
              "Target content is no longer available. Clear or reselect it before generating.",
          });
          return;
        }
        onAccessDenied();
        return;
      }
      setError("Could not verify target content right now. Please try again.");
    } finally {
      setVerifying(false);
    }
  }

  async function confirmLatestRevision(expectedRevision: number) {
    if (!targetSelection || verifying) return;
    setVerifying(true);
    setError("");
    const reqBase = base;
    try {
      const fresh = await api(
        `${reqBase}/content/${targetSelection.contentId}`,
      );
      if (reqBase !== baseRef.current) return;
      const item =
        typeof fresh === "object" &&
        fresh !== null &&
        "item" in fresh &&
        typeof (fresh as { item?: unknown }).item === "object" &&
        (fresh as { item?: unknown }).item !== null
          ? ((fresh as { item: Record<string, unknown> }).item as Record<
              string,
              unknown
            >)
          : (fresh as Record<string, unknown>);
      const candidate: MediaPickerTargetSelection = {
        ...targetSelection,
        revision: expectedRevision,
      };
      const reconciled = reconcileTargetSelection(
        candidate,
        fresh,
        expectedOrgId,
      );
      if (reconciled.staleReason) {
        const honest = reconcileTargetSelection(
          targetSelection,
          fresh,
          expectedOrgId,
        );
        onChangeTarget(honest);
        return;
      }
      const scenes = Array.isArray(item.scenes) ? item.scenes : [];
      const sceneIdx = scenes.findIndex(
        (s) =>
          typeof s === "object" &&
          s !== null &&
          (s as { id?: unknown }).id === targetSelection.sceneId,
      );
      const scenePurpose =
        sceneIdx >= 0 &&
        typeof (scenes[sceneIdx] as { purpose?: unknown }).purpose === "string"
          ? ((scenes[sceneIdx] as { purpose: string }).purpose as string)
          : "";
      onChangeTarget({
        ...reconciled,
        revision: expectedRevision,
        sceneLabel:
          sceneIdx >= 0
            ? `${sceneIdx + 1}. ${scenePurpose || "Scene"}`
            : targetSelection.sceneLabel,
        staleReason: null,
        latestRevision: null,
        latestScenePresent: false,
      });
    } catch (err) {
      if (reqBase !== baseRef.current) return;
      if (accessDenied(err)) {
        const status = (err as { status?: number })?.status;
        if (status === 404) {
          onChangeTarget({
            ...targetSelection,
            staleReason:
              "Target content is no longer available. Clear or reselect it before generating.",
            latestRevision: null,
            latestScenePresent: false,
          });
          return;
        }
        onAccessDenied();
        return;
      }
      setError(
        "Could not confirm latest target revision right now. Please try again.",
      );
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div
      className={styles.pickerBox}
      aria-busy={loading || verifying ? "true" : "false"}
    >
      <div className={styles.searchRow}>
        <label className={styles.searchField} htmlFor={searchId}>
          <span>Search target content</span>
          <input
            id={searchId}
            type="search"
            value={searchInput}
            maxLength={300}
            disabled={disabled}
            placeholder="Search draft title or script"
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void fetchPage(searchInput, 0, false);
              }
            }}
          />
        </label>
        <div className={styles.actions}>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || loading}
            onClick={() => void fetchPage(searchInput, 0, false)}
          >
            Search content
          </button>
          {(searchInput || appliedQ || customActive) && (
            <button
              type="button"
              className="button secondary"
              disabled={disabled || loading}
              onClick={() => {
                setSearchInput("");
                void fetchPage("", 0, false);
              }}
            >
              Clear content search
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{error}</span>
          </div>
          {failedRequest && (
            <div className={styles.actions}>
              <button
                type="button"
                className="button secondary"
                disabled={disabled || loading}
                onClick={() =>
                  void fetchPage(
                    failedRequest.q,
                    failedRequest.skip,
                    failedRequest.skip > 0,
                  )
                }
              >
                Retry content
              </button>
            </div>
          )}
        </div>
      )}

      {eligibleContent.length === 0 && !targetSelection && (
        <p className="field-help" role="status">
          {effectiveHasMore
            ? `No drafts with scenes on this page.${remainingCount !== null ? ` ${remainingCount} more draft record${remainingCount === 1 ? "" : "s"} remain — load more to continue.` : ""}`
            : appliedQ
              ? `No drafts with scenes matched "${appliedQ}".`
              : "No active drafts with scenes found."}
        </p>
      )}

      <div className="form-grid">
        <label htmlFor={contentSelectId}>
          Target content (optional)
          <select
            ref={contentSelectRef}
            id={contentSelectId}
            value={targetSelection?.contentId ?? ""}
            onChange={(e) => {
              const nextId = e.target.value;
              if (!nextId) {
                onChangeTarget(null);
                return;
              }
              const found = eligibleContent.find((c) => c.id === nextId);
              if (found) {
                onChangeTarget({
                  contentId: found.id,
                  title: found.title,
                  revision: found.revision,
                  sceneId: "",
                  sceneLabel: "",
                  staleReason: null,
                });
              }
            }}
            disabled={disabled}
          >
            <option value="">Save to asset library</option>
            {pinTargetOption && (
              <option value={pinTargetOption.contentId}>
                {pinTargetOption.title} (pinned rev {pinTargetOption.revision},
                not on current page)
              </option>
            )}
            {eligibleContent.map((c) => (
              <option value={c.id} key={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>

        {targetSelection && (
          <label htmlFor={sceneSelectId}>
            Target scene
            <select
              id={sceneSelectId}
              value={targetSelection.sceneId}
              required
              disabled={disabled}
              onChange={(e) => {
                const nextSceneId = e.target.value;
                const sceneIdx =
                  matchedLoadedContent?.scenes.findIndex(
                    (s) => s.id === nextSceneId,
                  ) ?? -1;
                const sceneObj =
                  sceneIdx >= 0
                    ? matchedLoadedContent?.scenes[sceneIdx]
                    : undefined;
                onChangeTarget({
                  ...targetSelection,
                  title: matchedLoadedContent?.title ?? targetSelection.title,
                  revision:
                    matchedLoadedContent?.revision ?? targetSelection.revision,
                  sceneId: nextSceneId,
                  sceneLabel: sceneObj
                    ? `${sceneIdx + 1}. ${sceneObj.purpose || "Scene"}`
                    : nextSceneId,
                  staleReason: null,
                });
              }}
            >
              <option value="">Choose a scene</option>
              {!matchedLoadedContent && targetSelection.sceneId && (
                <option value={targetSelection.sceneId}>
                  {targetSelection.sceneLabel || targetSelection.sceneId}
                </option>
              )}
              {matchedLoadedContent?.scenes.map((s, i) => (
                <option key={s.id} value={s.id}>
                  {i + 1}. {s.purpose || "Scene"}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {targetSelection && (
        <div className={styles.actions}>
          <span className="field-help">
            Targets revision {targetSelection.revision}. Only this scene’s{" "}
            {kind === "voice" ? "narration" : "visual"} changes when you choose
            Attach. Later edits are protected.
          </span>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || verifying}
            onClick={() => void verifySelectedTarget()}
          >
            {verifying ? "Verifying…" : "Verify target"}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={disabled}
            onClick={() => {
              onChangeTarget(null);
              contentSelectRef.current?.focus();
            }}
          >
            Clear target
          </button>
        </div>
      )}

      {targetSelection?.staleReason && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            {targetSelection.staleReason}
          </div>
          {targetSelection.latestRevision &&
            targetSelection.latestScenePresent && (
              <div className={styles.actions}>
                <button
                  type="button"
                  className="button secondary"
                  disabled={disabled || verifying}
                  onClick={() =>
                    void confirmLatestRevision(targetSelection.latestRevision!)
                  }
                >
                  {verifying
                    ? "Confirming…"
                    : `Confirm revision ${targetSelection.latestRevision}`}
                </button>
              </div>
            )}
        </div>
      )}

      {effectiveHasMore && (
        <div className={styles.actions}>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || loading}
            onClick={() => void fetchPage(appliedQ, effectiveSkip, true)}
          >
            {loading ? "Loading content…" : "Load more content"}
          </button>
          {remainingCount !== null && (
            <span className={styles.metaText}>
              {remainingCount} more draft record
              {remainingCount === 1 ? "" : "s"} available
            </span>
          )}
        </div>
      )}
    </div>
  );
}
