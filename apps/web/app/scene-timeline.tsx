"use client";

import { useEffect, useLayoutEffect, useId, useRef, useState } from "react";
import {
  sceneCaptionCues,
  sceneTimeline,
  timelineTime,
} from "../../../packages/core/captions";
import {
  activeSceneAtPlayhead,
  clampSceneDuration,
  MAX_RENDER_SCENES,
  MAX_RENDER_TOTAL_SECONDS,
  MAX_SCENE_DURATION,
  MIN_SCENE_DURATION,
  normalizeTransition,
  totalScenesDuration,
  type StudioScene,
} from "../../../packages/core/video-studio";
import styles from "./scene-timeline.module.css";

type ZoomMode = "fit" | "1x" | "2x" | "3x";

const ZOOM_PX_PER_SEC: Record<Exclude<ZoomMode, "fit">, number> = {
  "1x": 28,
  "2x": 56,
  "3x": 96,
};

export function SceneTimeline({
  scenes,
  resizeSource,
  selectedSceneId,
  playhead,
  disabled = false,
  onSelectScene,
  onSeek,
  onResizeDuration,
  onAddFirstScene,
}: {
  scenes: StudioScene[];
  resizeSource: StudioScene[];
  selectedSceneId: string | null;
  playhead: number;
  disabled?: boolean;
  onSelectScene: (sceneId: string, focusInspector?: boolean) => void;
  onSeek: (seconds: number) => void;
  onResizeDuration: (
    sceneIndex: number,
    nextDuration: number,
    phase: "move" | "commit" | "cancel",
    originalDuration: number,
  ) => void;
  onAddFirstScene?: () => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const jumpId = useId();
  const zoomId = useId();
  const scrubId = useId();
  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [status, setStatus] = useState("");

  const resizeRef = useRef<{
    sceneIndex: number;
    pointerId: number;
    startX: number;
    startDuration: number;
    pxPerSec: number;
    currentDuration: number;
  } | null>(null);
  const onResizeRef = useRef(onResizeDuration);
  onResizeRef.current = onResizeDuration;

  // Never commit a pending pointer gesture against a replaced scene list.
  useLayoutEffect(() => {
    const active = resizeRef.current;
    if (!active) return;
    resizeRef.current = null;
    onResizeRef.current(
      active.sceneIndex,
      active.startDuration,
      "cancel",
      active.startDuration,
    );
  }, [resizeSource, disabled]);

  useEffect(() => {
    function onPointerMove(event: PointerEvent) {
      const active = resizeRef.current;
      if (!active || event.pointerId !== active.pointerId) return;
      event.preventDefault();
      const dx = event.clientX - active.startX;
      const next = clampSceneDuration(
        active.startDuration + dx / Math.max(8, active.pxPerSec),
      );
      if (next !== active.currentDuration) {
        active.currentDuration = next;
        onResizeRef.current(
          active.sceneIndex,
          next,
          "move",
          active.startDuration,
        );
      }
    }
    function onPointerUp(event: PointerEvent) {
      const active = resizeRef.current;
      if (!active || event.pointerId !== active.pointerId) return;
      resizeRef.current = null;
      if (active.currentDuration !== active.startDuration) {
        onResizeRef.current(
          active.sceneIndex,
          active.currentDuration,
          "commit",
          active.startDuration,
        );
        setStatus(
          `Scene ${active.sceneIndex + 1} duration set to ${active.currentDuration}s.`,
        );
      } else {
        onResizeRef.current(
          active.sceneIndex,
          active.startDuration,
          "cancel",
          active.startDuration,
        );
      }
    }
    function cancelActive() {
      const active = resizeRef.current;
      if (!active) return;
      resizeRef.current = null;
      onResizeRef.current(
        active.sceneIndex,
        active.startDuration,
        "cancel",
        active.startDuration,
      );
      setStatus(`Duration resize canceled for scene ${active.sceneIndex + 1}.`);
    }
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && resizeRef.current) {
        event.preventDefault();
        cancelActive();
      }
    }
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", cancelActive);
    window.addEventListener("blur", cancelActive);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", cancelActive);
      window.removeEventListener("blur", cancelActive);
      window.removeEventListener("keydown", onEscape);
    };
  }, []);

  if (!scenes.length) {
    return (
      <div className={styles.wrapper} aria-label="Scene timeline">
        <div className={styles.emptyState}>
          <span>
            No scenes on the timeline yet. Add a scene to begin editing.
          </span>
          {onAddFirstScene && (
            <button
              type="button"
              className="button primary"
              disabled={disabled}
              onClick={onAddFirstScene}
            >
              Add first scene
            </button>
          )}
        </div>
      </div>
    );
  }

  const safeScenes = scenes.map((s) => ({
    ...s,
    safeDuration:
      typeof s.duration === "number" &&
      Number.isFinite(s.duration) &&
      s.duration > 0
        ? s.duration
        : MIN_SCENE_DURATION,
  }));
  const timelineEntries = sceneTimeline(
    safeScenes.map((s) => ({ ...s, duration: s.safeDuration })),
  );
  const totalSafe = totalScenesDuration(
    safeScenes.map((s) => ({ duration: s.safeDuration })),
  );
  const totalReported = totalScenesDuration(scenes);
  const activePlayhead = activeSceneAtPlayhead(
    safeScenes.map((s) => ({ ...s, duration: s.safeDuration })),
    playhead,
  );
  const selectedIndex = scenes.findIndex((s) => s.id === selectedSceneId);
  const clampedPlayhead = Math.max(0, Math.min(playhead, totalSafe));
  const playheadPct = totalSafe > 0 ? (clampedPlayhead / totalSafe) * 100 : 0;

  const trackWidthPx =
    zoom === "fit"
      ? undefined
      : Math.max(320, Math.round(totalSafe * ZOOM_PX_PER_SEC[zoom]));

  function stepScene(delta: -1 | 1) {
    const baseIdx =
      selectedIndex >= 0 ? selectedIndex : (activePlayhead?.index ?? 0);
    const nextIdx = Math.max(0, Math.min(scenes.length - 1, baseIdx + delta));
    const entry = timelineEntries[nextIdx];
    if (!entry) return;
    onSeek(entry.start);
    onSelectScene(entry.scene.id, true);
  }

  return (
    <section className={styles.wrapper} aria-label="Interactive scene timeline">
      <div className={styles.toolbar}>
        <div className={styles.metaRow}>
          <strong>Timeline</strong>
          <span>
            {scenes.length}/{MAX_RENDER_SCENES} render scenes ·{" "}
            <span
              className={
                totalReported > MAX_RENDER_TOTAL_SECONDS
                  ? styles.overLimit
                  : undefined
              }
            >
              {timelineTime(totalReported)} total
            </span>
          </span>
          {activePlayhead && (
            <span className="muted">
              Playhead: Scene {activePlayhead.index + 1}
            </span>
          )}
        </div>
        <div className={styles.controls}>
          <button
            type="button"
            className="button"
            disabled={selectedIndex <= 0}
            onClick={() => stepScene(-1)}
          >
            Previous scene
          </button>
          <button
            type="button"
            className="button"
            disabled={selectedIndex >= scenes.length - 1}
            onClick={() => stepScene(1)}
          >
            Next scene
          </button>
          <label htmlFor={jumpId} className="sr-only">
            Jump to scene
          </label>
          <select
            id={jumpId}
            aria-label="Jump to scene"
            value={selectedSceneId || scenes[0]!.id}
            onChange={(event) => {
              const id = event.target.value;
              const entry = timelineEntries.find((e) => e.scene.id === id);
              if (entry) {
                onSeek(entry.start);
                onSelectScene(id, true);
              }
            }}
          >
            {timelineEntries.map(({ scene, index, start, end }) => (
              <option key={scene.id} value={scene.id}>
                Scene {index + 1}: {(scene.purpose || "Untitled").slice(0, 36)}{" "}
                ({timelineTime(start)}–{timelineTime(end)})
              </option>
            ))}
          </select>
          <label htmlFor={zoomId} className="sr-only">
            Timeline zoom
          </label>
          <select
            id={zoomId}
            aria-label="Timeline zoom"
            value={zoom}
            onChange={(event) => setZoom(event.target.value as ZoomMode)}
          >
            <option value="fit">Fit view</option>
            <option value="1x">Zoom 1×</option>
            <option value="2x">Zoom 2×</option>
            <option value="3x">Zoom 3×</option>
          </select>
        </div>
      </div>

      <div className={styles.scrubberRow}>
        <label htmlFor={scrubId}>{timelineTime(clampedPlayhead)}</label>
        <input
          id={scrubId}
          type="range"
          aria-label="Timeline playhead"
          min={0}
          max={Math.max(0.001, totalSafe)}
          step={0.05}
          value={clampedPlayhead}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (!Number.isFinite(next)) return;
            onSeek(next);
            const hit = activeSceneAtPlayhead(
              safeScenes.map((s) => ({ ...s, duration: s.safeDuration })),
              next,
            );
            if (hit) onSelectScene(hit.scene.id, false);
          }}
        />
        <span>{timelineTime(totalSafe)}</span>
      </div>

      <div className={styles.viewport}>
        <div
          ref={trackRef}
          className={styles.track}
          style={
            trackWidthPx ? { width: `${trackWidthPx}px` } : { width: "100%" }
          }
          role="list"
          aria-label="Timeline scene blocks"
        >
          {timelineEntries.map(({ scene, index, start, end }) => {
            const rawScene = scenes[index]!;
            const isSelected = rawScene.id === selectedSceneId;
            const isPlayhead = activePlayhead?.index === index;
            const durationInvalid =
              typeof rawScene.duration !== "number" ||
              !Number.isFinite(rawScene.duration) ||
              rawScene.duration < MIN_SCENE_DURATION ||
              rawScene.duration > MAX_SCENE_DURATION;
            const cues = sceneCaptionCues({
              duration: scene.safeDuration,
              caption: rawScene.caption ?? "",
              captionCues: rawScene.captionCues,
            });
            const transitionKind = normalizeTransition(rawScene.transition);
            return (
              <div
                key={rawScene.id}
                role="listitem"
                data-timeline-scene-id={rawScene.id}
                className={`${styles.segment}${isSelected ? ` ${styles.segmentSelected}` : ""}${isPlayhead && !isSelected ? ` ${styles.segmentActivePlayhead}` : ""}${durationInvalid ? ` ${styles.segmentInvalid}` : ""}`}
                style={{
                  flexGrow: scene.safeDuration,
                  flexBasis: 0,
                }}
              >
                <button
                  type="button"
                  className={styles.segSelectBtn}
                  aria-current={isSelected ? "true" : undefined}
                  aria-label={`Select scene ${index + 1}, ${timelineTime(start)} to ${timelineTime(end)}`}
                  onClick={() => {
                    onSeek(start);
                    onSelectScene(rawScene.id, true);
                  }}
                >
                  <span className={styles.segTop}>
                    <span>{String(index + 1).padStart(2, "0")}</span>
                    <span className={styles.segTime}>
                      {timelineTime(start)}–{timelineTime(end)}
                    </span>
                  </span>
                  <span className={styles.segTitle}>
                    {rawScene.purpose || "Untitled scene"}
                  </span>
                  <span className={styles.segIndicators}>
                    <span>{transitionKind === "fade" ? "Fade" : "Cut"}</span>
                    {rawScene.audioAssetId && (
                      <span>{rawScene.audioMuted ? "Muted" : "Audio"}</span>
                    )}
                    {rawScene.cameraMotion === "slow-zoom" && <span>Zoom</span>}
                  </span>
                  {cues.length > 0 && (
                    <span className={styles.cueTicks} aria-hidden="true">
                      {cues.map((cue, ci) => {
                        const left = Math.max(
                          0,
                          Math.min(100, (cue.start / scene.safeDuration) * 100),
                        );
                        const width = Math.max(
                          2,
                          Math.min(
                            100 - left,
                            ((cue.end - cue.start) / scene.safeDuration) * 100,
                          ),
                        );
                        return (
                          <span
                            key={ci}
                            className={styles.cueTick}
                            style={{ left: `${left}%`, width: `${width}%` }}
                          />
                        );
                      })}
                    </span>
                  )}
                </button>
                {!disabled && !durationInvalid && (
                  <button
                    type="button"
                    className={styles.resizeHandle}
                    aria-label={`Resize duration of scene ${index + 1}`}
                    title="Drag left or right to resize scene duration (1–60s)"
                    onPointerDown={(event) => {
                      if (
                        event.button !== 0 ||
                        !event.isPrimary ||
                        disabled ||
                        resizeRef.current
                      )
                        return;
                      event.stopPropagation();
                      const trackWidth =
                        trackRef.current?.getBoundingClientRect().width ?? 300;
                      const pxPerSec = trackWidth / Math.max(1, totalSafe);
                      resizeRef.current = {
                        sceneIndex: index,
                        pointerId: event.pointerId,
                        startX: event.clientX,
                        startDuration: rawScene.duration,
                        pxPerSec,
                        currentDuration: rawScene.duration,
                      };
                      (event.currentTarget as HTMLElement).setPointerCapture?.(
                        event.pointerId,
                      );
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ArrowRight" ||
                        event.key === "ArrowLeft"
                      ) {
                        event.preventDefault();
                        const step = event.shiftKey ? 1 : 0.25;
                        const next = clampSceneDuration(
                          rawScene.duration +
                            (event.key === "ArrowRight" ? step : -step),
                        );
                        if (next !== rawScene.duration) {
                          onResizeDuration(
                            index,
                            next,
                            "commit",
                            rawScene.duration,
                          );
                          setStatus(
                            `Scene ${index + 1} duration set to ${next}s.`,
                          );
                        }
                      }
                    }}
                  />
                )}
              </div>
            );
          })}
          <div
            className={styles.playheadLine}
            style={{ left: `${playheadPct}%` }}
            aria-hidden="true"
          />
        </div>
      </div>

      {status && (
        <p className="sr-only" role="status" aria-live="polite">
          {status}
        </p>
      )}
    </section>
  );
}
