"use client";
import { readProtectedSnapshot } from "./protected-snapshot";
import { CompositionGuides } from "./render-composition";
import { RenderReview } from "./render-review";
import { unsupportedRenderFields } from "./render-text-warnings";
import {
  CJK_LANGUAGES,
  CJK_LANGUAGE_LABELS,
  type CjkLanguage,
} from "../../../packages/core/render-cjk";
import {
  DEVICE_SAFE_TEXT_PLACEMENT,
  INSET_TEXT_PLACEMENT,
  type RenderTextPlacement,
  textPlacementLabel,
} from "../../../packages/core/render-text-placement";
import { useState, useEffect, useCallback, useRef, useId } from "react";
import {
  Upload,
  Film,
  Image as ImageIcon,
  Music2,
  Search,
  Archive,
  RotateCcw,
  Download,
  Play,
  CheckCircle2,
  RefreshCw,
  FolderOpen,
  X,
} from "lucide-react";
import { api, uploadAsset } from "./api-client";
import {
  createWriteTracker,
  MEDIA_ASSET_SAFE_ERRORS,
  RENDER_SAFE_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";
import GeneratedMediaPanel from "./generated-media-panel";
import AssetIntelligencePanel from "./asset-intelligence-panel";
import { SceneAssetPicker } from "./scene-asset-picker";
import { accessDenied } from "./protected-snapshot";
import {
  RENDER_PRESETS,
  renderPreset,
  renderDimensions,
  type RenderPresetId,
} from "../../../packages/core/render-presets";
type Any = Record<string, any>;
const canWrite = (role: string) =>
  ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
const size = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.ceil(n / 1024)} KB`;
const assetUrl = (base: string, id: string) => `/api${base}/assets/${id}/file`;
export default function MediaWorkspace({
  base,
  role,
  view,
  onNavigate,
  onWritePendingChange,
  initialAssetId,
  initialRenderId,
}: {
  base: string;
  role: string;
  view: string;
  onNavigate: (v: string) => void;
  onWritePendingChange?: (pending: boolean) => void;
  initialAssetId?: string;
  initialRenderId?: string;
}) {
  if (view === "assets")
    return (
      <AssetLibrary
        base={base}
        role={role}
        initialAssetId={initialAssetId}
        onWritePendingChange={onWritePendingChange}
      />
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">FROM STORYBOARD TO SCREEN</p>
          <h1>Video studio</h1>
          <p>Turn your own visuals and audio into a finished video.</p>
        </div>
        <button className="button" onClick={() => onNavigate("content")}>
          <FolderOpen size={17} />
          Open content library
        </button>
      </div>
      <RenderPanel
        base={base}
        role={role}
        initialRenderId={initialRenderId}
        onWritePendingChange={onWritePendingChange}
      />
    </>
  );
}
const ASSET_PAGE_SIZE = 50;
const ASSET_EDIT_DIRTY_MESSAGE = "Discard unsaved asset metadata changes?";

function AssetLibrary({
  base,
  role,
  initialAssetId,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  initialAssetId?: string;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const [focusedId, setFocusedId] = useState(initialAssetId);
  const [showGeneration, setShowGeneration] = useState(false);
  const [intelRefresh, setIntelRefresh] = useState(0);
  const [items, setItems] = useState<Any[]>([]),
    [total, setTotal] = useState(0),
    [skip, setSkip] = useState(0),
    [status, setStatus] = useState<Any | null>(null),
    [query, setQuery] = useState(""),
    [kind, setKind] = useState(""),
    [archived, setArchived] = useState(false),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [accessDenied, setAccessDenied] = useState(false),
    [missingFocusedAsset, setMissingFocusedAsset] = useState(false),
    [retryTargetSkip, setRetryTargetSkip] = useState<number | null>(null),
    [file, setFile] = useState<File | null>(null),
    [rights, setRights] = useState(false),
    [progress, setProgress] = useState(0),
    [editing, setEditing] = useState<Any | null>(null),
    [editName, setEditName] = useState(""),
    [editTags, setEditTags] = useState("");
  const fileRef = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    editTriggerRef = useRef<HTMLButtonElement | null>(null),
    resultsStatusRef = useRef<HTMLParagraphElement | null>(null),
    focusResultsOnLoadRef = useRef(false),
    generation = useRef(0),
    scopeGenRef = useRef(0),
    activeBaseRef = useRef(base),
    skipRef = useRef(0),
    fetchControllerRef = useRef<AbortController | null>(null),
    actionLockRef = useRef(false),
    uploadControllerRef = useRef<AbortController | null>(null),
    genWriteReleaseRef = useRef<(() => void) | null>(null);
  activeBaseRef.current = base;
  skipRef.current = skip;
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }
  const reportGenWritePending = useCallback((writing: boolean) => {
    if (writing) {
      if (!genWriteReleaseRef.current) {
        genWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (genWriteReleaseRef.current) {
      genWriteReleaseRef.current();
      genWriteReleaseRef.current = null;
    }
  }, []);
  const clearProtectedState = useCallback(() => {
    fetchControllerRef.current?.abort();
    fetchControllerRef.current = null;
    uploadControllerRef.current?.abort();
    uploadControllerRef.current = null;
    dialog.current?.close();
    setEditing(null);
    setEditName("");
    setEditTags("");
    setItems([]);
    setTotal(0);
    setSkip(0);
    skipRef.current = 0;
    setStatus(null);
    setFile(null);
    setRights(false);
    setRetryTargetSkip(null);
    setMissingFocusedAsset(false);
  }, []);
  const editDirty =
    editing !== null &&
    (editName !== String(editing.name ?? "") ||
      editTags !==
        (Array.isArray(editing.tags) ? editing.tags.join(", ") : ""));
  const requestCloseEditor = useCallback(
    (force = false) => {
      if (!force && editDirty && !window.confirm(ASSET_EDIT_DIRTY_MESSAGE)) {
        return false;
      }
      dialog.current?.close();
      setEditing(null);
      setEditName("");
      setEditTags("");
      return true;
    },
    [editDirty],
  );
  useEffect(() => {
    scopeGenRef.current += 1;
    actionLockRef.current = false;
    setFocusedId(initialAssetId);
    setQuery("");
    setKind("");
    setArchived(false);
    setSkip(0);
    skipRef.current = 0;
    setItems([]);
    setTotal(0);
    setStatus(null);
    setAccessDenied(false);
    setMissingFocusedAsset(false);
    setRetryTargetSkip(null);
    setEditing(null);
    setEditName("");
    setEditTags("");
    setError("");
    setNotice("");
    setBusy(false);
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      actionLockRef.current = false;
      fetchControllerRef.current?.abort();
      fetchControllerRef.current = null;
      uploadControllerRef.current?.abort();
      uploadControllerRef.current = null;
      genWriteReleaseRef.current = null;
      tracker?.clear();
    };
  }, [base, initialAssetId]);
  useEffect(() => {
    if (editing) {
      if (dialog.current && !dialog.current.open) dialog.current.showModal();
    } else if (editTriggerRef.current?.isConnected) {
      editTriggerRef.current.focus();
    }
  }, [editing]);
  const load = useCallback(
    async (
      requestedSkip?: number,
      opts?: { moveFocus?: boolean; isClampRetry?: boolean },
    ) => {
      const targetSkip = Math.max(0, requestedSkip ?? skipRef.current);
      if (opts?.moveFocus) focusResultsOnLoadRef.current = true;
      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;
      const current = ++generation.current;
      const scopeGen = scopeGenRef.current;
      const reqBase = base;
      setLoading(true);
      setError("");
      setMissingFocusedAsset(false);
      try {
        const listPromise = focusedId
          ? api(
              `${reqBase}/assets/${focusedId}`,
              "GET",
              undefined,
              controller.signal,
            ).then((item) => ({ items: [item], total: 1 }))
          : api(
              `${reqBase}/assets?take=${ASSET_PAGE_SIZE}&skip=${targetSkip}&archived=${archived}&q=${encodeURIComponent(query)}${kind ? `&kind=${kind}` : ""}`,
              "GET",
              undefined,
              controller.signal,
            );
        const [data, s] = await readProtectedSnapshot([
          listPromise,
          api(reqBase + "/assets/status", "GET", undefined, controller.signal),
        ]);
        if (
          controller.signal.aborted ||
          current !== generation.current ||
          scopeGen !== scopeGenRef.current ||
          reqBase !== activeBaseRef.current
        ) {
          return;
        }
        const rawItems = Array.isArray(data?.items) ? data.items : [];
        const seen = new Set<string>();
        const dedupedItems = rawItems.filter((item: Any) => {
          if (!item || typeof item.id !== "string" || seen.has(item.id)) {
            return false;
          }
          seen.add(item.id);
          return true;
        });
        const nextTotal =
          typeof data?.total === "number" && Number.isFinite(data.total)
            ? Math.max(0, data.total)
            : dedupedItems.length;
        // If rows disappeared and stranded the user past the last valid page,
        // clamp cleanly back to the last page boundary once.
        if (
          !focusedId &&
          !opts?.isClampRetry &&
          targetSkip > 0 &&
          dedupedItems.length === 0 &&
          nextTotal > 0
        ) {
          const lastValidSkip =
            Math.floor((nextTotal - 1) / ASSET_PAGE_SIZE) * ASSET_PAGE_SIZE;
          await load(lastValidSkip, { isClampRetry: true });
          return;
        }
        setAccessDenied(false);
        setRetryTargetSkip(null);
        setSkip(focusedId ? 0 : targetSkip);
        skipRef.current = focusedId ? 0 : targetSkip;
        setItems(dedupedItems);
        setTotal(nextTotal);
        setStatus(s);
        if (focusResultsOnLoadRef.current) {
          focusResultsOnLoadRef.current = false;
          resultsStatusRef.current?.focus();
        }
      } catch (e) {
        if (
          controller.signal.aborted ||
          (e as Error)?.name === "AbortError" ||
          current !== generation.current ||
          scopeGen !== scopeGenRef.current ||
          reqBase !== activeBaseRef.current
        ) {
          return;
        }
        const errStatus = (e as { status?: number })?.status ?? 0;
        if (errStatus === 404 && focusedId) {
          setMissingFocusedAsset(true);
          setItems([]);
          setTotal(0);
          setRetryTargetSkip(null);
          setError("This asset could not be found in this workspace.");
          return;
        }
        if (errStatus === 401 || errStatus === 403 || errStatus === 404) {
          setAccessDenied(true);
          clearProtectedState();
          setError(
            errStatus === 401
              ? "Your session is no longer authorized. Protected assets were cleared."
              : "Asset library access is no longer available in this workspace.",
          );
          return;
        }
        // Keep last verified items, total, and skip on transient failures,
        // and remember the failed offset so Retry replays the exact request.
        setRetryTargetSkip(focusedId ? 0 : targetSkip);
        setError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Could not load assets. Please try again.",
            MEDIA_ASSET_SAFE_ERRORS,
          ),
        );
      } finally {
        if (fetchControllerRef.current === controller) {
          fetchControllerRef.current = null;
        }
        if (current === generation.current) setLoading(false);
      }
    },
    [base, query, kind, archived, focusedId, clearProtectedState],
  );
  useEffect(() => {
    const timer = setTimeout(() => {
      void load(0);
    }, 250);
    return () => {
      clearTimeout(timer);
      generation.current++;
      fetchControllerRef.current?.abort();
    };
  }, [load]);
  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file || !rights || actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    const releaseWrite = writeTrackerRef.current!.begin();
    const form = e.currentTarget,
      data = new FormData(form);
    data.set("file", file);
    data.set("rightsConfirmed", "true");
    setBusy(true);
    setError("");
    setNotice("");
    setProgress(0);
    try {
      const result = await uploadAsset(
        reqBase + "/assets",
        data,
        setProgress,
        controller.signal,
      );
      releaseWrite();
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      if (
        !result ||
        typeof result !== "object" ||
        !result.asset ||
        typeof result.asset.id !== "string"
      ) {
        throw new Error(
          "Upload response was incomplete. Check the asset library before retrying.",
        );
      }
      setNotice(
        result.deduplicated
          ? result.asset.archivedAt
            ? "This file is already archived. Switch to Archived and restore it to use it again."
            : "This file already exists. The existing asset was kept."
          : "Asset uploaded and checked.",
      );
      setFile(null);
      setRights(false);
      form.reset();
      setIntelRefresh((n) => n + 1);
      await load(0);
    } catch (e) {
      releaseWrite();
      if (
        !controller.signal.aborted &&
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        setError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Upload failed. Please try again.",
            MEDIA_ASSET_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      releaseWrite();
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
      }
      if (scopeGen === scopeGenRef.current) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }
  async function update(id: string, data: Any) {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    try {
      await api(`${reqBase}/assets/${id}`, "PATCH", data);
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      requestCloseEditor(true);
      setIntelRefresh((n) => n + 1);
      await load(skipRef.current);
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      setNotice(
        data.archived === true
          ? "Asset archived. Existing content and renders keep their files."
          : "Asset updated.",
      );
    } catch (e) {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        const errStatus = (e as { status?: number })?.status ?? 0;
        if (errStatus === 401 || errStatus === 403 || errStatus === 404) {
          if (errStatus === 404 && focusedId) {
            setMissingFocusedAsset(true);
            requestCloseEditor(true);
            setItems([]);
            setTotal(0);
            setError("This asset could not be found in this workspace.");
          } else {
            setAccessDenied(true);
            clearProtectedState();
            setError(
              errStatus === 401
                ? "Your session is no longer authorized. Protected assets were cleared."
                : "Asset library access is no longer available in this workspace.",
            );
          }
        } else {
          setError(
            sanitizeUserFacingError(
              (e as Error).message,
              "Could not update asset. Please try again.",
              MEDIA_ASSET_SAFE_ERRORS,
            ),
          );
        }
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR BRAND, READY TO CREATE</p>
          <h1>Asset library</h1>
          <p>A private home for your images, video clips and audio.</p>
        </div>
        <button
          className="button"
          onClick={() => {
            setIntelRefresh((n) => n + 1);
            void load(retryTargetSkip ?? skipRef.current);
          }}
          disabled={busy || loading || accessDenied}
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>
      {error && (
        <div
          className="alert error"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.75rem",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span role="alert">{error}</span>
          {retryTargetSkip !== null && !accessDenied && (
            <button
              type="button"
              className="button"
              disabled={loading || busy}
              onClick={() => void load(retryTargetSkip)}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}
      {status && !status.available && (
        <div className="alert">
          Media storage is unavailable. Start the storage service, then refresh
          this page.
        </div>
      )}
      {!accessDenied && (
        <div className="upload-action media-mode" aria-label="Add media">
          <button
            className={"button" + (!showGeneration ? " primary" : "")}
            aria-pressed={!showGeneration}
            onClick={() => setShowGeneration(false)}
          >
            Upload media
          </button>
          <button
            className={"button" + (showGeneration ? " primary" : "")}
            aria-pressed={showGeneration}
            onClick={() => setShowGeneration(true)}
          >
            Generate with AI
          </button>
        </div>
      )}
      {!accessDenied && showGeneration && (
        <GeneratedMediaPanel
          base={base}
          role={role}
          onWritePendingChange={reportGenWritePending}
          onAssetsChanged={async () => {
            setIntelRefresh((n) => n + 1);
            await load(0);
          }}
        />
      )}
      {!accessDenied && canWrite(role) && !showGeneration && (
        <form className="panel asset-upload" onSubmit={upload}>
          <div className="upload-intro">
            <div className="empty-icon">
              <Upload size={25} />
            </div>
            <h2>Bring your own assets</h2>
            <p>
              JPEG, PNG, WebP, H.264 MP4, MP3 or WAV. Up to 25 MB each;
              audio/video up to 180 seconds.
            </p>
          </div>
          <div className="upload-fields">
            <label>
              Choose media
              <input
                ref={fileRef}
                type="file"
                name="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,audio/mpeg,audio/wav,.wav"
                disabled={busy}
                onChange={(e) => {
                  const next = e.target.files?.[0] || null;
                  setError("");
                  if (next && next.size > 25 * 1024 * 1024) {
                    setError("Choose a file smaller than 25 MB.");
                    e.target.value = "";
                    setFile(null);
                  } else setFile(next);
                }}
              />
            </label>
            <div className="form-grid">
              <label>
                Tags
                <input
                  name="tags"
                  placeholder="product, launch, brand"
                  maxLength={400}
                />
              </label>
              <label>
                Source / rights note
                <input
                  name="rightsNote"
                  placeholder="Own photography, licensed music…"
                  maxLength={1000}
                />
              </label>
            </div>
            <label className="check-label">
              <input
                type="checkbox"
                checked={rights}
                onChange={(e) => setRights(e.target.checked)}
              />
              I have permission to use this media.
            </label>
            <div className="upload-action">
              <button
                className="button primary"
                disabled={busy || !file || !rights || !status?.available}
              >
                <Upload size={17} />
                {busy
                  ? progress === 100
                    ? "Checking file…"
                    : `Uploading ${progress}%`
                  : "Upload asset"}
              </button>
              <span className="muted">
                {file
                  ? `${file.name} · ${size(file.size)}`
                  : "Files stay private to this workspace."}
              </span>
            </div>
            {busy && (
              <progress
                aria-label="Upload progress"
                value={progress}
                max={100}
              />
            )}
          </div>
        </form>
      )}
      {!accessDenied && (
        <section className="media-library">
          <div className="library-toolbar media-toolbar">
            <label className="search-box">
              <Search size={17} />
              <input
                aria-label="Search assets"
                placeholder="Search name or exact tag"
                value={query}
                onChange={(e) => {
                  setFocusedId(undefined);
                  setSkip(0);
                  skipRef.current = 0;
                  setRetryTargetSkip(null);
                  setQuery(e.target.value);
                }}
              />
            </label>
            <label>
              <span className="sr-only">Asset type</span>
              <select
                aria-label="Asset type"
                value={kind}
                onChange={(e) => {
                  setFocusedId(undefined);
                  setSkip(0);
                  skipRef.current = 0;
                  setRetryTargetSkip(null);
                  setKind(e.target.value);
                }}
              >
                <option value="">All media</option>
                <option value="IMAGE">Images</option>
                <option value="VIDEO">Videos</option>
                <option value="AUDIO">Audio</option>
              </select>
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  setFocusedId(undefined);
                  setSkip(0);
                  skipRef.current = 0;
                  setRetryTargetSkip(null);
                  setArchived(e.target.checked);
                }}
              />
              Archived
            </label>
            <span className="muted">
              {total > 0 && items.length > 0 && !focusedId
                ? `${skip + 1}–${skip + items.length} of ${total} total`
                : `${items.length} shown · ${total} total`}
            </span>
          </div>
          {focusedId && (
            <button
              className="button"
              onClick={() => {
                setFocusedId(undefined);
                setMissingFocusedAsset(false);
                setSkip(0);
                skipRef.current = 0;
              }}
            >
              Show all assets
            </button>
          )}
          <p
            ref={resultsStatusRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            className="muted"
            style={{ margin: "0.5rem 0" }}
          >
            {loading
              ? "Loading assets…"
              : missingFocusedAsset
                ? "Requested asset was not found in this workspace."
                : focusedId
                  ? "Showing 1 focused asset."
                  : total === 0
                    ? "0 matching assets."
                    : `Showing ${skip + 1}–${skip + items.length} of ${total} matching assets · Page ${Math.floor(skip / ASSET_PAGE_SIZE) + 1} of ${Math.max(1, Math.ceil(total / ASSET_PAGE_SIZE))}${skip + items.length >= total ? " (end of results)" : ""}`}
          </p>
          {loading && items.length === 0 ? (
            <p className="page-loading" role="status">
              Loading assets…
            </p>
          ) : items.length ? (
            <div className="asset-grid">
              {items.map((asset) => (
                <article className="asset-card" key={asset.id}>
                  <div
                    className={`asset-preview asset-${asset.kind.toLowerCase()}`}
                  >
                    {asset.kind === "IMAGE" ? (
                      <img
                        src={assetUrl(base, asset.id)}
                        alt={asset.name}
                        loading="lazy"
                      />
                    ) : asset.kind === "VIDEO" ? (
                      <video
                        src={assetUrl(base, asset.id)}
                        aria-label={`Video preview: ${asset.name}`}
                        controls
                        preload="metadata"
                      />
                    ) : (
                      <>
                        <Music2 size={38} />
                        <audio
                          src={assetUrl(base, asset.id)}
                          aria-label={`Audio preview: ${asset.name}`}
                          controls
                          preload="none"
                        />
                      </>
                    )}
                  </div>
                  <div className="asset-card-body">
                    <div className="section-top">
                      <span className="pill">{asset.kind.toLowerCase()}</span>
                      <span className="muted">{size(asset.bytes)}</span>
                    </div>
                    <h3 title={asset.name}>{asset.name}</h3>
                    <p className="muted">
                      {asset.width
                        ? `${asset.width} × ${asset.height}`
                        : "Audio track"}
                      {asset.duration ? ` · ${asset.duration.toFixed(1)}s` : ""}
                    </p>
                    <div className="asset-tags">
                      {asset.tags.map((tag: string) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                    <div className="asset-actions">
                      <a
                        className="button"
                        href={assetUrl(base, asset.id) + "?download=1"}
                        aria-label={`Download ${asset.name}`}
                      >
                        <Download size={16} />
                      </a>
                      {canWrite(role) && (
                        <>
                          <button
                            type="button"
                            className="button"
                            onClick={(e) => {
                              editTriggerRef.current = e.currentTarget;
                              setEditing(asset);
                              setEditName(String(asset.name ?? ""));
                              setEditTags(
                                Array.isArray(asset.tags)
                                  ? asset.tags.join(", ")
                                  : "",
                              );
                            }}
                            aria-label={`Edit ${asset.name}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title={archived ? "Restore asset" : "Archive asset"}
                            aria-label={`${archived ? "Restore" : "Archive"} ${asset.name}`}
                            disabled={busy}
                            onClick={() =>
                              update(asset.id, { archived: !archived })
                            }
                          >
                            {archived ? (
                              <RotateCcw size={17} />
                            ) : (
                              <Archive size={17} />
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty panel">
              <div className="empty-icon">
                <ImageIcon size={25} />
              </div>
              <h3>
                {query || kind
                  ? "No matching assets"
                  : "Your media starts here"}
              </h3>
              <p>
                {archived
                  ? "Archived assets appear here and can be restored."
                  : "Upload your product photos, clips or narration to use them in storyboard scenes."}
              </p>
            </div>
          )}
          {!focusedId && total > ASSET_PAGE_SIZE && (
            <nav
              aria-label="Asset library pages"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                alignItems: "center",
                justifyContent: "space-between",
                marginTop: "1rem",
              }}
            >
              <button
                type="button"
                className="button"
                disabled={loading || busy || skip === 0}
                onClick={() =>
                  void load(Math.max(0, skip - ASSET_PAGE_SIZE), {
                    moveFocus: true,
                  })
                }
              >
                Previous page
              </button>
              <span className="muted">
                Page {Math.floor(skip / ASSET_PAGE_SIZE) + 1} of{" "}
                {Math.max(1, Math.ceil(total / ASSET_PAGE_SIZE))}
              </span>
              <button
                type="button"
                className="button"
                disabled={loading || busy || skip + items.length >= total}
                onClick={() =>
                  void load(skip + ASSET_PAGE_SIZE, { moveFocus: true })
                }
              >
                Next page
              </button>
            </nav>
          )}
          <p className="field-help">
            Pages load up to {ASSET_PAGE_SIZE} matching assets at a time without
            fetching every file preview. Archiving hides an asset from new
            selections and keeps the original for existing work.
          </p>
        </section>
      )}
      {!accessDenied && (
        <AssetIntelligencePanel
          base={base}
          role={role}
          refreshNonce={intelRefresh}
          onFocusAsset={(assetId) => {
            setShowGeneration(false);
            setSkip(0);
            skipRef.current = 0;
            setMissingFocusedAsset(false);
            setFocusedId(assetId);
          }}
        />
      )}
      <dialog
        ref={dialog}
        className="asset-dialog"
        aria-labelledby="asset-edit-dialog-title"
        onCancel={(e) => {
          // Clear the editor before native focus returns to its trigger, unless
          // the user chooses to keep unsaved edits.
          if (!requestCloseEditor()) {
            e.preventDefault();
          }
        }}
      >
        {editing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update(editing.id, {
                name: editName,
                tags: editTags
                  .split(",")
                  .map((t) => t.trim())
                  .filter(Boolean),
              });
            }}
          >
            <div className="section-top">
              <h2 id="asset-edit-dialog-title">Edit asset</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close asset editor"
                onClick={() => {
                  requestCloseEditor();
                }}
              >
                <X size={19} />
              </button>
            </div>
            <label>
              Asset name
              <input
                name="name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                maxLength={160}
              />
            </label>
            <label>
              Tags, separated by commas
              <input
                name="tags"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
              />
            </label>
            <p className="field-help">
              {editing.rightsNote ||
                "Usage rights were confirmed when this file was uploaded."}
            </p>
            <button type="submit" className="button primary" disabled={busy}>
              Save asset details
            </button>
          </form>
        )}
      </dialog>
    </>
  );
}
export function RenderPanel({
  base,
  role,
  content,
  dirty = false,
  initialRenderId,
  onWritePendingChange,
  onOptionsChange,
}: {
  base: string;
  role: string;
  content?: Any;
  dirty?: boolean;
  initialRenderId?: string;
  onWritePendingChange?: (pending: boolean) => void;
  onOptionsChange?: (options: {
    aspect: string;
    resolution: string;
    textPlacement?: RenderTextPlacement;
    captions: boolean;
    background: string;
    musicAssetId: string | null;
    musicVolume: number;
    musicFadeIn?: number;
    musicFadeOut?: number;
  }) => void;
}) {
  const [items, setItems] = useState<Any[]>([]),
    [videos, setVideos] = useState<Any[]>([]),
    [assets, setAssets] = useState<Any[]>([]),
    [status, setStatus] = useState<Any | null>(null),
    [selected, setSelected] = useState(""),
    [activeId, setActiveId] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [reviewed, setReviewed] = useState(false),
    [targetRenderId, setTargetRenderId] = useState(initialRenderId || ""),
    [musicPickerOpen, setMusicPickerOpen] = useState(false),
    [accessLost, setAccessLost] = useState(false);
  const [options, setOptions] = useState({
    preset: undefined as RenderPresetId | undefined,
    aspect: "9:16",
    resolution: "720",
    captions: true,
    textPlacement: DEVICE_SAFE_TEXT_PLACEMENT as
      RenderTextPlacement | undefined,
    cjkLanguage: undefined as CjkLanguage | undefined,
    musicAssetId: null as string | null,
    musicVolume: 0.12,
    musicFadeIn: undefined as number | undefined,
    musicFadeOut: undefined as number | undefined,
    background: "#183c2b",
  });
  const pendingRenderAttemptRef = useRef<{
    fingerprint: string;
    requestKey: string;
  } | null>(null);
  const onOptionsChangeRef = useRef(onOptionsChange);
  onOptionsChangeRef.current = onOptionsChange;
  useEffect(() => {
    onOptionsChangeRef.current?.({
      aspect: options.aspect,
      resolution: options.resolution,
      textPlacement: options.textPlacement,
      captions: options.captions,
      background: options.background,
      musicAssetId: options.musicAssetId,
      musicVolume: options.musicVolume,
      ...(options.musicFadeIn && options.musicFadeIn > 0
        ? { musicFadeIn: options.musicFadeIn }
        : {}),
      ...(options.musicFadeOut && options.musicFadeOut > 0
        ? { musicFadeOut: options.musicFadeOut }
        : {}),
    });
  }, [options]);
  const current = content || videos.find((v) => v.id === selected),
    contentId = current?.id || "";
  const warningId = useId();
  const unsupported = unsupportedRenderFields(
    current?.scenes ?? [],
    options.captions,
  );
  const scopeGenRef = useRef(0);
  const jobsGenRef = useRef(0);
  const activeBaseRef = useRef(base);
  const activeContentIdRef = useRef(contentId);
  const actionLockRef = useRef(false);
  activeBaseRef.current = base;
  activeContentIdRef.current = contentId;
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }
  useEffect(() => {
    scopeGenRef.current += 1;
    actionLockRef.current = false;
    pendingRenderAttemptRef.current = null;
    setItems([]);
    setVideos([]);
    setAssets([]);
    setStatus(null);
    setSelected("");
    setActiveId("");
    setError("");
    setNotice("");
    setBusy(false);
    setReviewed(false);
    setAccessLost(false);
    setMusicPickerOpen(false);
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      actionLockRef.current = false;
      tracker?.clear();
    };
  }, [base]);
  const clearProtectedRenderState = useCallback(() => {
    pendingRenderAttemptRef.current = null;
    setAccessLost(true);
    setMusicPickerOpen(false);
    setItems([]);
    setVideos([]);
    setAssets([]);
    setStatus(null);
    setSelected("");
    setActiveId("");
    setReviewed(false);
  }, []);
  const loadJobs = useCallback(async () => {
    const scopeGen = scopeGenRef.current;
    const reqGen = ++jobsGenRef.current;
    const reqBase = base;
    const reqContentId = contentId;
    const next = await api(
      reqBase + "/renders" + (reqContentId ? `?contentId=${reqContentId}` : ""),
    );
    if (
      scopeGen !== scopeGenRef.current ||
      reqGen !== jobsGenRef.current ||
      reqBase !== activeBaseRef.current ||
      reqContentId !== activeContentIdRef.current
    )
      return;
    setItems(Array.isArray(next) ? next : []);
  }, [base, contentId]);
  useEffect(() => {
    if (!initialRenderId || content) return;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    api(`${reqBase}/renders/${initialRenderId}`)
      .then((job) => {
        if (
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current &&
          typeof job?.contentId === "string"
        ) {
          setSelected(job.contentId);
        }
      })
      .catch((e) => {
        if (
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          setError(
            sanitizeUserFacingError(
              (e as Error).message,
              "Could not load render details. Please try again.",
              RENDER_SAFE_ERRORS,
            ),
          );
        }
      });
  }, [base, content, initialRenderId]);
  useEffect(() => {
    let mounted = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    setLoading(true);
    Promise.all([
      api(reqBase + "/content?take=100"),
      api(reqBase + "/assets?take=100"),
      api(reqBase + "/assets/status"),
    ])
      .then(([c, a, s]) => {
        if (
          mounted &&
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          const v = c.items.filter((row: Any) => row.format === "Video");
          setVideos(v);
          setAssets(a.items);
          setStatus(s);
          setSelected((old) => old || v[0]?.id || "");
        }
      })
      .catch((e) => {
        if (
          mounted &&
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          if (accessDenied(e)) {
            clearProtectedRenderState();
            setError("Video studio access is unavailable in this workspace.");
          } else {
            setError(
              sanitizeUserFacingError(
                e.message,
                "Could not load video tools. Please try again.",
                RENDER_SAFE_ERRORS,
              ),
            );
          }
        }
      })
      .finally(() => {
        if (
          mounted &&
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [base]);
  useEffect(() => {
    if (accessLost) return;
    loadJobs().catch((e) => {
      if (accessDenied(e)) {
        clearProtectedRenderState();
        setError("Video studio access is unavailable in this workspace.");
      } else {
        setError(
          sanitizeUserFacingError(
            e.message,
            "Could not load renders. Please try again.",
            RENDER_SAFE_ERRORS,
          ),
        );
      }
    });
    setActiveId("");
    setReviewed(false);
  }, [
    loadJobs,
    content?.revision,
    content?.status,
    accessLost,
    clearProtectedRenderState,
  ]);
  useEffect(() => {
    if (!targetRenderId || !items.some((job) => job.id === targetRenderId))
      return;
    setActiveId(targetRenderId);
    setTargetRenderId("");
  }, [items, targetRenderId]);
  useEffect(() => {
    if (!items.some((j) => ["QUEUED", "RUNNING"].includes(j.status))) return;
    const timer = setInterval(
      () =>
        loadJobs().catch((e) => {
          if (accessDenied(e)) {
            clearProtectedRenderState();
            setError("Video studio access is unavailable in this workspace.");
          } else {
            setError(
              sanitizeUserFacingError(
                e.message,
                "Could not refresh renders. Please try again.",
                RENDER_SAFE_ERRORS,
              ),
            );
          }
        }),
      1500,
    );
    return () => clearInterval(timer);
  }, [items, loadJobs, clearProtectedRenderState]);
  const active = items.find((j) => j.id === activeId) || items[0];
  async function action(
    fn: () => Promise<any>,
    message: string,
    requireId = false,
  ) {
    if (actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await fn();
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      if (
        requireId &&
        (!result || typeof result !== "object" || typeof result.id !== "string")
      ) {
        throw new Error(
          "Render response was incomplete. Refresh render history before trying again.",
        );
      }
      await loadJobs();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      if (result?.id) setActiveId(result.id);
      setReviewed(false);
      setNotice(message);
    } catch (e) {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        if (accessDenied(e)) {
          clearProtectedRenderState();
          setError("Video studio access is unavailable in this workspace.");
        } else {
          setError(
            sanitizeUserFacingError(
              (e as Error).message,
              "Could not update render. Please try again.",
              RENDER_SAFE_ERRORS,
            ),
          );
        }
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }
  function option(key: string, value: any) {
    setOptions((o) => ({
      ...o,
      [key]: value,
      ...(["aspect", "resolution"].includes(key) ? { preset: undefined } : {}),
    }));
  }
  function selectPreset(id: string) {
    const preset = renderPreset(id);
    setOptions((o) => ({
      ...o,
      preset: preset?.id,
      ...(preset
        ? { aspect: preset.aspect, resolution: preset.resolution }
        : {}),
      ...(preset?.id === "vertical-social-v1" && !o.textPlacement
        ? { textPlacement: DEVICE_SAFE_TEXT_PLACEMENT }
        : {}),
    }));
  }
  return (
    <section className="video-studio" aria-label="Video rendering">
      <div className="panel render-composer">
        <div className="section-top">
          <div>
            <h2>{content ? "Render this video" : "Create a render"}</h2>
            <p className="small-copy">
              A saved storyboard becomes an MP4 you can preview, review and
              download.
            </p>
          </div>
          <span
            className={`pill ${status?.renderWorkerOnline ? "connected" : ""}`}
          >
            {status?.renderWorkerOnline
              ? "Rendering available"
              : "Rendering paused"}
          </span>
        </div>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="alert success" role="status">
            {notice}
          </div>
        )}
        {loading ? (
          <p role="status">Loading video tools…</p>
        ) : (
          <>
            {!content && (
              <label>
                Video draft
                <select
                  aria-label="Video draft"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">Select a saved video draft</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} · revision {v.revision}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!current ? (
              <p className="field-help">
                Create and save a draft with the Video format and at least one
                storyboard scene in the Content library.
              </p>
            ) : (
              <>
                <div className="render-options">
                  <label>
                    Export preset
                    <select
                      value={options.preset || ""}
                      onChange={(e) => selectPreset(e.target.value)}
                    >
                      <option value="">Custom</option>
                      {RENDER_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label} · {preset.aspect}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Aspect ratio
                    <select
                      value={options.aspect}
                      onChange={(e) => option("aspect", e.target.value)}
                    >
                      <option value="9:16">Portrait · 9:16</option>
                      <option value="16:9">Landscape · 16:9</option>
                      <option value="1:1">Square · 1:1</option>
                    </select>
                  </label>
                  <label>
                    Resolution
                    <select
                      value={options.resolution}
                      onChange={(e) => option("resolution", e.target.value)}
                    >
                      <option value="720">720p</option>
                      <option value="1080">1080p</option>
                    </select>
                  </label>
                  <p className="field-help" role="status">
                    Export size: {renderDimensions(options).join(" × ")} px.
                    Presets set the export size. Review framing and platform
                    requirements before publishing.
                  </p>
                  <label>
                    Text placement
                    <select
                      value={options.textPlacement || ""}
                      onChange={(e) =>
                        option("textPlacement", e.target.value || undefined)
                      }
                    >
                      <option value="">Standard placement</option>
                      <option value={INSET_TEXT_PLACEMENT}>
                        Extra margins
                      </option>
                      <option value={DEVICE_SAFE_TEXT_PLACEMENT}>
                        Device safe
                      </option>
                    </select>
                  </label>
                  <p className="field-help">
                    Extra margins move text further inside the frame. Device
                    safe uses stricter social-review boxes, especially on
                    vertical exports. Review the exported video on your target
                    platform.
                  </p>
                  {options.aspect === "9:16" && !options.textPlacement && (
                    <p className="field-help" role="status">
                      Standard portrait text can be covered by Reels or Shorts
                      controls. Choose Device safe for social videos, then
                      review the export in the target app.
                    </p>
                  )}
                  <label>
                    Chinese, Japanese or Korean language
                    <select
                      value={options.cjkLanguage || ""}
                      onChange={(e) =>
                        option("cjkLanguage", e.target.value || undefined)
                      }
                    >
                      <option value="">
                        Choose for Chinese, Japanese or Korean text
                      </option>
                      {CJK_LANGUAGES.map((language) => (
                        <option key={language} value={language}>
                          {CJK_LANGUAGE_LABELS[language]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="field-help">
                    Choose the language of Chinese, Japanese or Korean text to
                    use the correct regional letter forms. Use separate exports
                    for different CJK languages.
                  </p>
                  <label>
                    Background colour
                    <input
                      type="color"
                      value={options.background}
                      onChange={(e) => option("background", e.target.value)}
                    />
                  </label>
                  <label>
                    Background music
                    <select
                      value={options.musicAssetId || ""}
                      onChange={(e) =>
                        option("musicAssetId", e.target.value || null)
                      }
                    >
                      <option value="">No background music</option>
                      {assets
                        .filter((a) => a.kind === "AUDIO")
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      {options.musicAssetId &&
                        !assets.some((a) => a.id === options.musicAssetId) && (
                          <option value={options.musicAssetId}>
                            Selected audio asset — unavailable or older page
                          </option>
                        )}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setMusicPickerOpen(true)}
                  >
                    Browse / reuse music
                  </button>
                  <label>
                    Music volume · {Math.round(options.musicVolume * 100)}%
                    <input
                      type="range"
                      min="0"
                      max="0.5"
                      step="0.01"
                      value={options.musicVolume}
                      onChange={(e) =>
                        option("musicVolume", Number(e.target.value))
                      }
                    />
                  </label>
                  <label>
                    Music fade in (s)
                    <input
                      type="number"
                      min="0"
                      max="10"
                      step="0.1"
                      value={options.musicFadeIn ?? 0}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        option(
                          "musicFadeIn",
                          Number.isFinite(raw) && raw > 0
                            ? Math.min(10, raw)
                            : undefined,
                        );
                      }}
                    />
                  </label>
                  <label>
                    Music fade out (s)
                    <input
                      type="number"
                      min="0"
                      max="10"
                      step="0.1"
                      value={options.musicFadeOut ?? 0}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        option(
                          "musicFadeOut",
                          Number.isFinite(raw) && raw > 0
                            ? Math.min(10, raw)
                            : undefined,
                        );
                      }}
                    />
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={options.captions}
                      onChange={(e) => option("captions", e.target.checked)}
                    />
                    Burn scene captions into video
                  </label>
                </div>
                <CompositionGuides
                  options={options}
                  label="Selected export composition"
                />
                <div className="render-summary">
                  <span>
                    <Film size={17} />
                    {current.scenes?.length || 0} scenes ·{" "}
                    {current.scenes?.reduce(
                      (n: number, s: Any) => n + s.duration,
                      0,
                    ) || 0}
                    s
                  </span>
                  <span>Saved revision {current.revision}</span>
                  <span>H.264 MP4 + AAC audio</span>
                </div>
                <p className="field-help">
                  Up to 12 scenes / 180 seconds. Uploaded clips loop or trim to
                  scene length and their original sound is muted. Attach a
                  narration asset to each scene; voiceover text is not spoken
                  automatically. Captions use manual cue timing when supplied,
                  otherwise the whole scene. Cut and Fade transitions are
                  supported.
                </p>
                {unsupported.length > 0 && (
                  <div className="alert error" role="alert" id={warningId}>
                    <div>
                      <strong>
                        Some character variants can’t be rendered.
                      </strong>
                      <ul>
                        {unsupported.map((field) => (
                          <li key={field}>{field}</li>
                        ))}
                      </ul>
                      Review the listed fields in the storyboard. Use an image
                      to preserve the exact lettering.
                      {options.captions && (
                        <p>
                          For affected captions, turn off “Burn scene captions
                          into video” to keep them in the SRT file only.
                        </p>
                      )}
                    </div>
                  </div>
                )}
                {dirty && (
                  <div className="alert">
                    Save your scene changes before rendering.
                  </div>
                )}
                {!status?.available && (
                  <div className="alert">
                    Media storage is unavailable. Start the storage service and
                    refresh this page.
                  </div>
                )}
                {canWrite(role) && (
                  <button
                    className="button primary"
                    aria-describedby={
                      unsupported.length ? warningId : undefined
                    }
                    disabled={
                      busy ||
                      dirty ||
                      unsupported.length > 0 ||
                      !current.id ||
                      !current.scenes?.length ||
                      !status?.available
                    }
                    onClick={() =>
                      action(
                        async () => {
                          const payloadOptions = {
                            preset: options.preset,
                            aspect: options.aspect,
                            resolution: options.resolution,
                            captions: options.captions,
                            textPlacement: options.textPlacement,
                            cjkLanguage: options.cjkLanguage,
                            musicAssetId: options.musicAssetId,
                            musicVolume: options.musicVolume,
                            ...(options.musicFadeIn && options.musicFadeIn > 0
                              ? { musicFadeIn: options.musicFadeIn }
                              : {}),
                            ...(options.musicFadeOut && options.musicFadeOut > 0
                              ? { musicFadeOut: options.musicFadeOut }
                              : {}),
                            background: options.background,
                          };
                          const fingerprint = JSON.stringify({
                            contentId: current.id,
                            revision: current.revision,
                            options: payloadOptions,
                          });
                          const requestKey =
                            pendingRenderAttemptRef.current?.fingerprint ===
                            fingerprint
                              ? pendingRenderAttemptRef.current.requestKey
                              : crypto.randomUUID();
                          pendingRenderAttemptRef.current = {
                            fingerprint,
                            requestKey,
                          };
                          const created = await api(base + "/renders", "POST", {
                            contentId: current.id,
                            revision: current.revision,
                            options: payloadOptions,
                            requestKey,
                          });
                          pendingRenderAttemptRef.current = null;
                          return created;
                        },
                        "Video queued. You can keep working while it renders.",
                        true,
                      )
                    }
                  >
                    <Play size={17} />
                    Render video
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
      {items.length > 0 && (
        <div className="render-workspace">
          <section className="panel render-viewer">
            <div className="section-top">
              <h3>Render preview</h3>
              {active && (
                <span
                  className={`status status-${active.status.toLowerCase()}`}
                >
                  {active.status.toLowerCase()}
                </span>
              )}
            </div>
            {active && (
              <>
                <h3>{active.snapshot?.title || active.content?.title}</h3>
                <p className="field-help">
                  Revision {active.contentRevision} ·{" "}
                  {renderPreset(active.options.preset)?.label || "Custom"} ·{" "}
                  {active.options.aspect} ·{" "}
                  {renderDimensions(active.options).join(" × ")} px ·{" "}
                  {textPlacementLabel(active.options.textPlacement)} ·{" "}
                  {active.options.cjkLanguage &&
                    CJK_LANGUAGE_LABELS[
                      active.options.cjkLanguage as CjkLanguage
                    ] + " · "}
                  {active.reusedScenes}/{active.totalScenes} scenes reused
                </p>
                {active.stale && (
                  <div className="alert">
                    Content changed after this render. Create a new render to
                    approve the latest revision.
                  </div>
                )}
                <details className="saved-composition">
                  <summary>Saved render composition guides</summary>
                  <CompositionGuides
                    options={active.options}
                    label="Saved render composition"
                  />
                </details>
                {active.status === "SUCCEEDED" ? (
                  <>
                    <RenderReview
                      key={active.id}
                      base={base}
                      jobId={active.id}
                      scenes={active.snapshot?.scenes || []}
                      captions={active.options.captions}
                    />
                    <div className="render-downloads">
                      <a
                        className="button primary"
                        href={`/api${base}/renders/${active.id}/file/video?download=1`}
                      >
                        <Download size={16} />
                        Download MP4
                      </a>
                      <a
                        className="button"
                        href={`/api${base}/renders/${active.id}/file/captions`}
                      >
                        <Download size={16} />
                        Captions SRT
                      </a>
                      <a
                        className="button"
                        href={`/api${base}/renders/${active.id}/file/thumbnail?download=1`}
                        download="thumbnail.jpg"
                      >
                        Thumbnail
                      </a>
                    </div>
                    <p className="field-help">
                      {active.width} × {active.height} ·{" "}
                      {active.duration?.toFixed(1)}s ·{" "}
                      {size(active.outputBytes || 0)}. Preview exports may be
                      downloaded before approval.
                    </p>
                    {active.approvedAt ? (
                      <div className="alert success">
                        <CheckCircle2 size={17} />
                        This rendered video is approved.
                      </div>
                    ) : (
                      <div className="render-approval">
                        <h3>Final video approval</h3>
                        {active.stale ||
                        active.content?.status !== "APPROVED" ? (
                          <p className="field-help">
                            Approve the matching content revision in the Content
                            editor first.
                          </p>
                        ) : (
                          ["OWNER", "ADMIN", "EDITOR"].includes(role) && (
                            <>
                              <label className="check-label">
                                <input
                                  type="checkbox"
                                  checked={reviewed}
                                  onChange={(e) =>
                                    setReviewed(e.target.checked)
                                  }
                                />
                                I watched this video and checked its visuals,
                                audio, captions and usage rights.
                              </label>
                              <button
                                className="button"
                                disabled={!reviewed || busy}
                                onClick={() =>
                                  action(
                                    () =>
                                      api(
                                        `${base}/renders/${active.id}/approve`,
                                        "POST",
                                        { reviewed: true },
                                      ),
                                    "Rendered video approved.",
                                  )
                                }
                              >
                                Approve rendered video
                              </button>
                            </>
                          )
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="render-placeholder">
                    <Film size={38} />
                    <h3>{active.stage}</h3>
                    {["QUEUED", "RUNNING"].includes(active.status) && (
                      <>
                        <progress
                          aria-label="Render progress"
                          value={active.progress}
                          max={100}
                        />
                        <p>{active.progress}% complete</p>
                        {canWrite(role) && (
                          <button
                            className="button"
                            disabled={busy}
                            onClick={() =>
                              action(
                                () =>
                                  api(
                                    `${base}/renders/${active.id}/cancel`,
                                    "POST",
                                  ),
                                "Render canceled.",
                              )
                            }
                          >
                            Cancel render
                          </button>
                        )}
                      </>
                    )}
                    {active.error && (
                      <p role="alert">
                        {sanitizeUserFacingError(
                          active.error,
                          "Render failed. Check video inputs and try again.",
                          RENDER_SAFE_ERRORS,
                        )}
                      </p>
                    )}
                    {["FAILED", "CANCELED"].includes(active.status) &&
                      canWrite(role) && (
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            action(
                              () =>
                                api(
                                  `${base}/renders/${active.id}/retry`,
                                  "POST",
                                  { requestKey: crypto.randomUUID() },
                                ),
                              "Retry queued from the original saved snapshot.",
                              true,
                            )
                          }
                        >
                          <RotateCcw size={16} />
                          Retry render
                        </button>
                      )}
                  </div>
                )}
              </>
            )}
          </section>
          <aside className="panel render-history">
            <div className="section-top">
              <h3>Render history</h3>
              <button
                className="icon-button"
                aria-label="Refresh renders"
                onClick={() =>
                  loadJobs().catch((e) => {
                    if (accessDenied(e)) {
                      clearProtectedRenderState();
                      setError(
                        "Video studio access is unavailable in this workspace.",
                      );
                    } else {
                      setError(
                        sanitizeUserFacingError(
                          (e as Error).message,
                          "Could not refresh renders. Please try again.",
                          RENDER_SAFE_ERRORS,
                        ),
                      );
                    }
                  })
                }
              >
                <RefreshCw size={16} />
              </button>
            </div>
            <p className="field-help">
              Latest 50 renders. Each keeps its own saved scene plan.
            </p>
            {items.map((j) => (
              <button
                key={j.id}
                className={`render-history-item ${active?.id === j.id ? "selected" : ""}`}
                onClick={() => {
                  setActiveId(j.id);
                  setReviewed(false);
                }}
              >
                <Film size={19} />
                <span>
                  <b>{j.snapshot?.title || j.content?.title}</b>
                  <small>
                    Revision {j.contentRevision} ·{" "}
                    {new Date(j.createdAt).toLocaleString()}
                  </small>
                  <small>
                    {renderPreset(j.options.preset)?.label || "Custom"} ·{" "}
                    {renderDimensions(j.options).join(" × ")} px ·{" "}
                    {textPlacementLabel(j.options.textPlacement)}
                  </small>
                  <span className={`status status-${j.status.toLowerCase()}`}>
                    {j.approvedAt ? "approved" : j.status.toLowerCase()}
                  </span>
                </span>
              </button>
            ))}
          </aside>
        </div>
      )}
      <SceneAssetPicker
        open={musicPickerOpen}
        base={base}
        mode="audio"
        title="Choose background music"
        onSelect={(asset) => {
          setAssets((prev) =>
            prev.some((a) => a.id === asset.id) ? prev : [asset, ...prev],
          );
          option("musicAssetId", asset.id);
        }}
        onClose={() => setMusicPickerOpen(false)}
        onAccessLost={() => {
          clearProtectedRenderState();
          setError("Video studio access is unavailable in this workspace.");
        }}
      />
    </section>
  );
}
