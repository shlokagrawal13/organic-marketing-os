"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { api } from "./api-client";
import { accessDenied } from "./protected-snapshot";
import {
  ASSET_INTELLIGENCE_NOTICE,
  type AssetRecommendationItem,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import { mergeAssetRecommendationPages } from "../../../packages/core/asset-reuse";
import { isValidAssetRecommendations } from "./asset-intelligence-panel-helpers";
import { extractWorkspaceIdFromBase } from "./asset-intelligence-panel-helpers";
import styles from "./scene-asset-picker.module.css";

type AssetRow = {
  id: string;
  name: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO";
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  tags?: string[];
  rightsNote?: string | null;
  archivedAt?: string | null;
};

/**
 * Wires the existing private Asset Library pagination AND PR #85 bounded keyset
 * reuse recommendations directly into Video Studio scene/music selection.
 * Discloses metadata-only matching (never claims semantic/legal verification).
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
  mode: "visual" | "audio";
  aspect?: "9:16" | "16:9" | "1:1";
  title: string;
  onSelect: (asset: AssetRow) => void;
  onClose: () => void;
  onAccessLost?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const [tab, setTab] = useState<"reuse" | "library">("library");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<
    "" | "IMAGE" | "VIDEO" | "AUDIO"
  >(mode === "audio" ? "AUDIO" : "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [libraryItems, setLibraryItems] = useState<AssetRow[]>([]);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [skip, setSkip] = useState(0);

  const [reuseResult, setReuseResult] =
    useState<AssetRecommendationResult | null>(null);
  const [reuseCursor, setReuseCursor] = useState<string | null>(null);
  const reuseResultRef = useRef<AssetRecommendationResult | null>(null);
  reuseResultRef.current = reuseResult;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    setKindFilter(mode === "audio" ? "AUDIO" : "");
    setLibraryItems([]);
    setReuseResult(null);
    setReuseCursor(null);
    setSkip(0);
    setError("");
    return () => {
      abortRef.current?.abort();
    };
  }, [open, base, mode]);

  const loadLibrary = useCallback(
    async (targetSkip: number) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++seqRef.current;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({
          take: "24",
          skip: String(targetSkip),
          archived: "false",
          q: query.trim(),
        });
        if (mode === "audio") params.set("kind", "AUDIO");
        else if (kindFilter === "IMAGE" || kindFilter === "VIDEO")
          params.set("kind", kindFilter);
        const res = await api(
          `${base}/assets?${params.toString()}`,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (ctrl.signal.aborted || seq !== seqRef.current) return;
        const rows = (Array.isArray(res?.items) ? res.items : []).filter(
          (a: AssetRow) =>
            mode === "audio" ? a.kind === "AUDIO" : a.kind !== "AUDIO",
        );
        setLibraryItems(rows);
        setLibraryTotal(
          typeof res?.total === "number" ? res.total : rows.length,
        );
        setSkip(targetSkip);
      } catch (err) {
        if (ctrl.signal.aborted || seq !== seqRef.current) return;
        if (accessDenied(err)) {
          setLibraryItems([]);
          setLibraryTotal(0);
          setError("Asset library access is unavailable.");
          onAccessLost?.();
        } else {
          setError("Could not load workspace assets. Try again.");
        }
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [base, mode, kindFilter, query, onAccessLost],
  );

  const loadReuse = useCallback(
    async (cursor?: string) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++seqRef.current;
      const expectedOrg = extractWorkspaceIdFromBase(base);
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ take: "10" });
        if (query.trim()) params.set("q", query.trim());
        if (mode === "audio") params.set("kind", "AUDIO");
        else if (kindFilter === "IMAGE" || kindFilter === "VIDEO")
          params.set("kind", kindFilter);
        if (mode === "visual" && aspect) params.set("aspect", aspect);
        if (cursor) params.set("cursor", cursor);
        const res = await api(
          `${base}/asset-intelligence/recommendations?${params.toString()}`,
          "GET",
          undefined,
          ctrl.signal,
        );
        if (ctrl.signal.aborted || seq !== seqRef.current) return;
        if (!isValidAssetRecommendations(res, expectedOrg)) {
          throw new Error("Invalid recommendation response.");
        }
        if (cursor && reuseResultRef.current) {
          const merged = mergeAssetRecommendationPages({
            prior: reuseResultRef.current,
            page: res,
            take: 10,
          });
          setReuseResult(merged);
          setReuseCursor(merged.nextCursor ?? null);
        } else {
          setReuseResult(res);
          setReuseCursor(res.nextCursor ?? null);
        }
      } catch (err) {
        if (ctrl.signal.aborted || seq !== seqRef.current) return;
        if (accessDenied(err)) {
          setReuseResult(null);
          setReuseCursor(null);
          setError("Asset reuse recommendations are unavailable.");
          onAccessLost?.();
        } else {
          setError(
            cursor
              ? "Could not search older assets. Try again or start a fresh search."
              : "Could not load reuse recommendations. Try again.",
          );
        }
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [base, mode, kindFilter, aspect, query, onAccessLost],
  );

  useEffect(() => {
    if (!open) return;
    if (tab === "library") void loadLibrary(0);
    else void loadReuse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  if (!open) return null;

  const toAssetRowFromRec = (item: AssetRecommendationItem): AssetRow => ({
    id: item.assetId,
    name: item.name,
    kind: item.kind,
    width: null,
    height: null,
    duration: null,
    tags: item.tags,
    rightsNote: item.rightsNotePresent
      ? "Rights note recorded in workspace"
      : null,
  });

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${styles.dialog}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        abortRef.current?.abort();
        onClose();
      }}
    >
      <div className="section-top">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="Close asset picker"
          onClick={() => {
            abortRef.current?.abort();
            onClose();
          }}
        >
          <X size={18} />
        </button>
      </div>

      <div className={styles.tabs} role="tablist" aria-label="Asset source">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "library"}
          className={`button${tab === "library" ? " primary" : " secondary"}`}
          onClick={() => setTab("library")}
        >
          Browse library
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "reuse"}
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
          if (tab === "library") void loadLibrary(0);
          else void loadReuse();
        }}
      >
        <label>
          Search workspace assets
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, tag, or keyword"
            maxLength={120}
          />
        </label>
        {mode === "visual" && (
          <label>
            Media type
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as "" | "IMAGE" | "VIDEO")
              }
            >
              <option value="">Images & videos</option>
              <option value="IMAGE">Images only</option>
              <option value="VIDEO">Videos only</option>
            </select>
          </label>
        )}
        <button type="submit" className="button primary" disabled={loading}>
          Search
        </button>
      </form>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {loading && <p role="status">Loading workspace assets…</p>}

      {tab === "library" ? (
        <>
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
                  onClick={() => {
                    onSelect(asset);
                    onClose();
                  }}
                >
                  Select
                </button>
              </div>
            ))}
          </div>
          {!loading && !libraryItems.length && !error && (
            <p className="field-help">No active matching assets found.</p>
          )}
          <div className={styles.footerRow}>
            <span className="muted">
              {libraryTotal} active matching asset(s)
            </span>
            <div className="button-row">
              <button
                type="button"
                className="button secondary"
                disabled={loading || skip === 0}
                onClick={() => void loadLibrary(Math.max(0, skip - 24))}
              >
                Previous
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={loading || skip + libraryItems.length >= libraryTotal}
                onClick={() => void loadLibrary(skip + 24)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          {reuseResult && (
            <p className="field-help">
              {reuseResult.guidance} Checked{" "}
              {reuseResult.coverage.evaluatedAssets} of{" "}
              {reuseResult.coverage.totalTenantAssets} workspace assets.
            </p>
          )}
          <div className={styles.grid}>
            {(reuseResult?.recommendations ?? [])
              .filter((r) =>
                mode === "audio" ? r.kind === "AUDIO" : r.kind !== "AUDIO",
              )
              .map((rec) => (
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
                    {rec.rightsNotePresent
                      ? "Rights note recorded"
                      : "Rights note missing"}
                    {rec.renderUsageCount > 0
                      ? ` · used in ${rec.renderUsageCount} render(s)`
                      : ""}
                  </span>
                  <button
                    type="button"
                    className="button primary"
                    onClick={() => {
                      onSelect(toAssetRowFromRec(rec));
                      onClose();
                    }}
                  >
                    Reuse asset
                  </button>
                </div>
              ))}
          </div>
          {!loading &&
            reuseResult &&
            !reuseResult.recommendations.length &&
            !error && (
              <p className="field-help">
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
                disabled={loading}
                onClick={() => void loadReuse(reuseCursor)}
              >
                Search older assets
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
