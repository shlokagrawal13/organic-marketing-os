"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import type { CaptionCue } from "../../../packages/core/captions";
import { formatSecondsFromMs, toMs } from "./caption-editor-helpers";
import {
  decodeSubtitleBytes,
  exportSceneSubtitles,
  isSubtitleBindingCurrent,
  MAX_CAPTION_CUES,
  MAX_SUBTITLE_CUE_TEXT_LENGTH,
  MAX_SUBTITLE_FILE_BYTES,
  MAX_SUBTITLE_TEXT_LENGTH,
  parseSceneSubtitles,
  subtitleIdentityKey,
  subtitleSourceKey,
  type ResolvedSubtitleFormat,
  type SceneSubtitleBinding,
  type SubtitleFormat,
  type SubtitleParseError,
} from "./scene-subtitle-helpers";
import styles from "./scene-subtitle-panel.module.css";

type PreviewState = {
  format: ResolvedSubtitleFormat;
  cues: CaptionCue[];
  binding: SceneSubtitleBinding;
  bindingKey: string;
  sourceLabel: string;
};

const ALLOWED_EXTENSION_RE = /\.(?:srt|vtt)$/i;

export function SceneSubtitlePanel({
  workspaceScope,
  contentScopeKey,
  sceneId,
  sceneNumber,
  contentRevision,
  duration,
  cues,
  cuesSignature,
  hasValidationErrors = false,
  authorized = true,
  disabled = false,
  onApplyCues,
}: {
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  sceneNumber: number;
  contentRevision: number;
  duration: number;
  cues: CaptionCue[];
  cuesSignature: string;
  hasValidationErrors?: boolean;
  authorized?: boolean;
  disabled?: boolean;
  onApplyCues: (
    cues: CaptionCue[],
    expectedSource: SceneSubtitleBinding,
  ) => boolean;
}) {
  const formatId = useId();
  const fileId = useId();
  const pasteId = useId();
  const helpId = useId();
  const previewBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const panelOpenRef = useRef(false);
  const objectUrlRef = useRef<string | null>(null);
  const revokeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const identityKey = subtitleIdentityKey({
    workspaceScope,
    contentScopeKey,
    sceneId,
  });
  const trackingKey = JSON.stringify([
    workspaceScope,
    contentScopeKey,
    sceneId,
    contentRevision,
    duration,
    cuesSignature,
    authorized,
  ]);

  // React-documented synchronous derived-state epoch: prevents A -> B -> A
  // confirmation resurrection without mutating refs during render.
  const [sourceTracker, setSourceTracker] = useState(() => ({
    key: trackingKey,
    seq: 0,
  }));
  const currentEpoch =
    sourceTracker.key === trackingKey
      ? sourceTracker.seq
      : sourceTracker.seq + 1;
  if (sourceTracker.key !== trackingKey) {
    setSourceTracker({ key: trackingKey, seq: currentEpoch });
  }

  const currentBinding: SceneSubtitleBinding = {
    workspaceScope,
    contentScopeKey,
    sceneId,
    contentRevision,
    duration,
    cuesSignature,
    authorized,
    epoch: currentEpoch,
  };
  const currentBindingKey = subtitleSourceKey(currentBinding);

  const latestBindingRef = useRef<SceneSubtitleBinding>(currentBinding);
  useEffect(() => {
    latestBindingRef.current = currentBinding;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      readSeqRef.current += 1;
      if (revokeTimerRef.current !== null) {
        clearTimeout(revokeTimerRef.current);
        revokeTimerRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const [format, setFormat] = useState<SubtitleFormat>("auto");
  const [rawText, setRawText] = useState("");
  const [rawTextIdentity, setRawTextIdentity] = useState(identityKey);
  const [readingFile, setReadingFile] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [parseErrors, setParseErrors] = useState<SubtitleParseError[]>([]);
  const [errorsIdentity, setErrorsIdentity] = useState(identityKey);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeIdentity, setNoticeIdentity] = useState(identityKey);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportErrorKey, setExportErrorKey] = useState(currentBindingKey);

  // Synchronously hide state from prior workspace, item, scene, or revoked access.
  const visibleRawText =
    authorized && rawTextIdentity === identityKey ? rawText : "";
  const visibleErrors =
    authorized && errorsIdentity === identityKey ? parseErrors : [];
  const visibleNotice =
    authorized && noticeIdentity === identityKey ? notice : null;
  const visibleExportError =
    authorized && exportErrorKey === currentBindingKey ? exportError : null;
  const visiblePreview =
    preview &&
    authorized &&
    subtitleIdentityKey(preview.binding) === identityKey
      ? preview
      : null;

  const isPreviewStale = Boolean(
    visiblePreview &&
    (visiblePreview.bindingKey !== currentBindingKey ||
      !isSubtitleBindingCurrent(visiblePreview.binding, currentBinding)),
  );
  const controlsDisabled = disabled || !authorized;

  function setScopedNotice(message: string | null) {
    setNoticeIdentity(identityKey);
    setNotice(message);
  }

  function setScopedErrors(errors: SubtitleParseError[]) {
    setErrorsIdentity(identityKey);
    setParseErrors(errors);
  }

  function setScopedExportError(message: string | null) {
    setExportErrorKey(currentBindingKey);
    setExportError(message);
  }

  function revokeActiveObjectUrl() {
    if (revokeTimerRef.current !== null) {
      clearTimeout(revokeTimerRef.current);
      revokeTimerRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }

  function runPreview(
    text: string,
    selectedFormat: SubtitleFormat,
    sourceLabel: string,
  ) {
    if (controlsDisabled) return;
    setScopedExportError(null);
    const result = parseSceneSubtitles(text, {
      format: selectedFormat,
      duration,
    });
    if (!result.ok) {
      setPreview(null);
      setScopedErrors(result.errors);
      setScopedNotice(
        "Import preview blocked. Fix the listed issues and preview again. Existing scene cues were not changed.",
      );
      return;
    }
    setScopedErrors([]);
    setPreview({
      format: result.format,
      cues: result.cues,
      binding: currentBinding,
      bindingKey: currentBindingKey,
      sourceLabel,
    });
    setScopedNotice(
      `Preview ready: ${result.cues.length} ${result.format.toUpperCase()} cue(s) will replace ${cues.length} existing cue(s) only after you click Confirm import.`,
    );
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file || controlsDisabled) return;

    const mySeq = (readSeqRef.current += 1);
    const startedBinding = currentBinding;
    setPreview(null);
    setScopedExportError(null);

    if (!ALLOWED_EXTENSION_RE.test(file.name)) {
      setScopedErrors([
        {
          cue: null,
          line: null,
          message:
            "Select a local .srt or .vtt subtitle file. Other file types are rejected.",
        },
      ]);
      setScopedNotice(null);
      return;
    }

    if (file.size > MAX_SUBTITLE_FILE_BYTES) {
      setScopedErrors([
        {
          cue: null,
          line: null,
          message: `Selected file exceeds the ${MAX_SUBTITLE_FILE_BYTES.toLocaleString("en-US")} byte limit (${file.size.toLocaleString("en-US")} bytes). It was not read.`,
        },
      ]);
      setScopedNotice(null);
      return;
    }

    if (file.size === 0) {
      setScopedErrors([
        {
          cue: null,
          line: null,
          message: "Selected subtitle file is empty.",
        },
      ]);
      setScopedNotice(null);
      return;
    }

    setReadingFile(true);
    setScopedErrors([]);
    setScopedNotice("Reading local subtitle file in this browser only…");

    try {
      const buffer = await file.arrayBuffer();
      if (!mountedRef.current || readSeqRef.current !== mySeq) {
        return;
      }
      if (!panelOpenRef.current) {
        return;
      }
      if (!isSubtitleBindingCurrent(startedBinding, latestBindingRef.current)) {
        if (
          latestBindingRef.current.authorized &&
          subtitleIdentityKey(startedBinding) ===
            subtitleIdentityKey(latestBindingRef.current)
        ) {
          setScopedNotice(
            "File read discarded because scene duration, cues, revision, or access changed while reading.",
          );
        }
        return;
      }

      const decoded = decodeSubtitleBytes(new Uint8Array(buffer));
      if (!decoded.ok) {
        setScopedErrors([{ cue: null, line: null, message: decoded.error }]);
        setScopedNotice(null);
        return;
      }

      setRawTextIdentity(identityKey);
      setRawText(decoded.text);
      runPreview(decoded.text, format, "local file");
    } catch {
      if (!mountedRef.current || readSeqRef.current !== mySeq) return;
      setScopedErrors([
        {
          cue: null,
          line: null,
          message:
            "Could not read the selected local file. Check the file and try again.",
        },
      ]);
      setScopedNotice(null);
    } finally {
      if (mountedRef.current && readSeqRef.current === mySeq) {
        setReadingFile(false);
      }
    }
  }

  function handleConfirmImport() {
    if (controlsDisabled || !visiblePreview) return;
    if (
      !isSubtitleBindingCurrent(
        visiblePreview.binding,
        latestBindingRef.current,
      )
    ) {
      setScopedNotice(
        "Import preview is stale because the scene, revision, duration, cues, or access changed. Preview again before confirming.",
      );
      return;
    }
    const applied = onApplyCues(visiblePreview.cues, visiblePreview.binding);
    if (!applied) {
      setPreview(null);
      setScopedNotice(
        "Import could not be applied because the scene changed. Preview again before confirming.",
      );
      return;
    }
    const importedCount = visiblePreview.cues.length;
    setPreview(null);
    setScopedErrors([]);
    setScopedNotice(
      `Imported ${importedCount} cue(s) into this scene draft. Save to persist changes, or use Undo to revert.`,
    );
    requestAnimationFrame(() => {
      previewBtnRef.current?.focus();
    });
  }

  function handleCancelPreview() {
    readSeqRef.current += 1;
    setReadingFile(false);
    setPreview(null);
    setScopedErrors([]);
    setScopedNotice(
      "Import preview canceled. Existing scene cues and unfinished edits were preserved.",
    );
    requestAnimationFrame(() => {
      previewBtnRef.current?.focus();
    });
  }

  function handleExport(targetFormat: ResolvedSubtitleFormat) {
    if (controlsDisabled) return;
    setScopedExportError(null);
    if (hasValidationErrors) {
      setScopedExportError(
        "Fix the validation errors in this scene's timed captions before exporting.",
      );
      return;
    }
    const exported = exportSceneSubtitles(
      cues,
      duration,
      targetFormat,
      sceneNumber,
    );
    if (!exported.ok) {
      setScopedExportError(exported.error);
      return;
    }
    try {
      revokeActiveObjectUrl();
      const blob = new Blob([exported.content], { type: exported.mimeType });
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = exported.filename;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      revokeTimerRef.current = setTimeout(() => {
        if (objectUrlRef.current === url) {
          URL.revokeObjectURL(url);
          objectUrlRef.current = null;
        }
        revokeTimerRef.current = null;
      }, 1000);
      setScopedNotice(
        `Exported scene-only ${exported.format.toUpperCase()} (${exported.filename}, ${exported.cueCount} cue(s)). This does not replace the whole-video rendered SRT download.`,
      );
    } catch {
      revokeActiveObjectUrl();
      setScopedExportError(
        "Could not start the local subtitle download in this browser. Try again.",
      );
    }
  }

  return (
    <details
      className={styles.panel}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open;
        panelOpenRef.current = isOpen;
        if (!isOpen) {
          // Invalidate pending file reads and stale previews when collapsed.
          readSeqRef.current += 1;
          setReadingFile(false);
          setPreview(null);
        }
      }}
    >
      <summary className={styles.summary}>
        Import or export scene subtitles (SRT / WebVTT)
      </summary>
      <div className={styles.body}>
        <p id={helpId} className={styles.help}>
          Scene-relative timing only (0s to{" "}
          {Number.isFinite(duration) ? `${duration}s` : "scene duration"}).
          Files and pasted text stay local in this browser tab — nothing is
          uploaded, stored, or logged. Plain UTF-8 subset only (up to{" "}
          {MAX_CAPTION_CUES} cues, {MAX_SUBTITLE_CUE_TEXT_LENGTH} characters per
          cue, {MAX_SUBTITLE_FILE_BYTES.toLocaleString("en-US")} bytes /{" "}
          {MAX_SUBTITLE_TEXT_LENGTH.toLocaleString("en-US")} characters).
          Markup, HTML entities, cue settings, and NOTE/STYLE/REGION blocks are
          rejected.
        </p>

        <div className={styles.controls}>
          <label htmlFor={formatId} className={styles.field}>
            Subtitle format
            <select
              id={formatId}
              value={format}
              disabled={controlsDisabled}
              onChange={(event) => {
                setFormat(event.target.value as SubtitleFormat);
                setPreview(null);
                setScopedErrors([]);
              }}
            >
              <option value="auto">Auto-detect (.srt / WebVTT)</option>
              <option value="srt">SubRip (.srt)</option>
              <option value="vtt">Plain WebVTT (.vtt)</option>
            </select>
          </label>

          <label htmlFor={fileId} className={styles.field}>
            Choose local .srt or .vtt file
            <input
              ref={fileInputRef}
              id={fileId}
              type="file"
              accept=".srt,.vtt,text/vtt,application/x-subrip,text/plain"
              aria-describedby={helpId}
              disabled={controlsDisabled || readingFile}
              onChange={handleFileChange}
            />
          </label>
        </div>

        <label htmlFor={pasteId} className={styles.field}>
          Or paste scene-relative SRT / WebVTT text
          <textarea
            id={pasteId}
            value={visibleRawText}
            maxLength={MAX_SUBTITLE_TEXT_LENGTH}
            disabled={controlsDisabled}
            placeholder={
              "1\n00:00:00,000 --> 00:00:01,500\nScene opening caption"
            }
            onChange={(event) => {
              const nextValue = event.target.value;
              setRawTextIdentity(identityKey);
              setRawText(nextValue);
              setPreview(null);
              setScopedErrors([]);
            }}
          />
        </label>

        <div className={styles.actions}>
          <button
            ref={previewBtnRef}
            type="button"
            className="button secondary"
            disabled={controlsDisabled || readingFile}
            onClick={() => runPreview(visibleRawText, format, "pasted text")}
          >
            Preview import
          </button>
          {(visibleRawText || visiblePreview || visibleErrors.length > 0) && (
            <button
              type="button"
              className="button secondary"
              disabled={controlsDisabled}
              onClick={() => {
                readSeqRef.current += 1;
                setReadingFile(false);
                setRawTextIdentity(identityKey);
                setRawText("");
                setPreview(null);
                setScopedErrors([]);
                setScopedNotice(
                  "Subtitle input cleared. Scene cues unchanged.",
                );
                previewBtnRef.current?.focus();
              }}
            >
              Clear subtitle input
            </button>
          )}
        </div>

        {visibleErrors.length > 0 && (
          <div className={styles.errorBox}>
            <div role="alert">
              <strong>
                Cannot import subtitle ({visibleErrors.length} issue
                {visibleErrors.length === 1 ? "" : "s"}):
              </strong>
              <ul className={styles.errorList}>
                {visibleErrors.map((err, idx) => (
                  <li key={`${err.line ?? "x"}-${idx}`}>{err.message}</li>
                ))}
              </ul>
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setScopedErrors([]);
                  previewBtnRef.current?.focus();
                }}
              >
                Dismiss errors
              </button>
            </div>
          </div>
        )}

        {visiblePreview && (
          <div
            className={styles.previewBox}
            role="group"
            aria-label={`Subtitle import preview for scene ${sceneNumber}`}
          >
            <p className={styles.previewTitle}>
              Plain-text preview ({visiblePreview.format.toUpperCase()} from{" "}
              {visiblePreview.sourceLabel}): will replace {cues.length} existing
              cue{cues.length === 1 ? "" : "s"} with{" "}
              {visiblePreview.cues.length} cue
              {visiblePreview.cues.length === 1 ? "" : "s"}.
            </p>
            {isPreviewStale && (
              <p className={styles.help} role="alert">
                This preview is out of date because the scene, revision,
                duration, cues, or access changed. Click Preview import again.
              </p>
            )}
            <ol className={styles.cueList}>
              {visiblePreview.cues.map((cue, idx) => (
                <li key={idx} className={styles.cueItem}>
                  <span className={styles.cueTime}>
                    {formatSecondsFromMs(toMs(cue.start) ?? 0)}s–
                    {formatSecondsFromMs(toMs(cue.end) ?? 0)}s
                  </span>
                  <span className={styles.cueText}>{cue.text}</span>
                </li>
              ))}
            </ol>
            <div className={styles.actions}>
              <button
                type="button"
                className="button"
                disabled={controlsDisabled || isPreviewStale}
                onClick={handleConfirmImport}
              >
                Confirm import
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={handleCancelPreview}
              >
                Cancel import
              </button>
            </div>
          </div>
        )}

        {visibleNotice && (
          <p className={styles.notice} role="status" aria-live="polite">
            {visibleNotice}
          </p>
        )}

        <div className={styles.exportRow}>
          <p className={styles.exportTitle}>
            Scene-only subtitle export (separate from whole-video rendered SRT)
          </p>
          <p className={styles.help}>
            Exports only this scene&apos;s validated timed cues (0s-based) with
            a safe filename and no workspace or account metadata.
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className="button secondary"
              disabled={controlsDisabled}
              onClick={() => handleExport("srt")}
            >
              Export scene SRT
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={controlsDisabled}
              onClick={() => handleExport("vtt")}
            >
              Export scene VTT
            </button>
          </div>
          {visibleExportError && (
            <div className={styles.errorBox}>
              <p role="alert" style={{ margin: 0 }}>
                {visibleExportError}
              </p>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
