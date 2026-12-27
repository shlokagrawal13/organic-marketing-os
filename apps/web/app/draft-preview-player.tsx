"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { sceneTimeline, timelineTime } from "../../../packages/core/captions";
import { renderDimensions } from "../../../packages/core/render-presets";
import {
  renderTextAreas,
  textPlacementLabel,
} from "../../../packages/core/render-text-placement";
import {
  activeCueForScene,
  activeSceneAtPlayhead,
  MIN_SCENE_DURATION,
  normalizeTransition,
  totalScenesDuration,
  type StudioScene,
} from "../../../packages/core/video-studio";
import styles from "./draft-preview-player.module.css";

type AssetMeta = {
  id: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO" | string;
  name?: string;
};

export function DraftPreviewPlayer({
  base,
  scenes,
  assets,
  playhead,
  previewOptions,
  onSeek,
  onSelectScene,
}: {
  base: string;
  scenes: StudioScene[];
  assets: AssetMeta[];
  playhead: number;
  previewOptions: {
    aspect: string;
    resolution: string;
    textPlacement?: string;
    captions: boolean;
    background: string;
    musicAssetId: string | null;
    musicVolume: number;
  };
  onSeek: (seconds: number) => void;
  onSelectScene: (sceneId: string, focusInspector?: boolean) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [muted, setMuted] = useState(false);
  const [failedAssets, setFailedAssets] = useState<Record<string, boolean>>({});
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const safeScenes = useMemo(
    () =>
      scenes.map((s) => ({
        ...s,
        duration:
          typeof s.duration === "number" &&
          Number.isFinite(s.duration) &&
          s.duration > 0
            ? s.duration
            : MIN_SCENE_DURATION,
      })),
    [scenes],
  );
  const total = totalScenesDuration(safeScenes);
  const active = activeSceneAtPlayhead(safeScenes, playhead);
  const entries = useMemo(() => sceneTimeline(safeScenes), [safeScenes]);

  const activeAsset = active?.scene.visualAssetId
    ? (assets.find((a) => a.id === active.scene.visualAssetId) ?? null)
    : null;
  const activeAudioAsset = active?.scene.audioAssetId
    ? (assets.find((a) => a.id === active.scene.audioAssetId) ?? null)
    : null;
  const musicAsset = previewOptions.musicAssetId
    ? (assets.find((a) => a.id === previewOptions.musicAssetId) ?? null)
    : null;

  const [width, height] = renderDimensions(previewOptions);
  const areas = renderTextAreas(previewOptions, width, height);

  // Clear asset error markers whenever workspace changes so authorized switches never bleed state.
  useEffect(() => {
    setPlaying(false);
    setFailedAssets({});
    return () => {
      videoRef.current?.pause();
      audioRef.current?.pause();
      musicRef.current?.pause();
    };
  }, [base]);

  // Stop playback safely if scenes become empty or playhead finishes.
  useEffect(() => {
    if (!safeScenes.length && playing) setPlaying(false);
  }, [safeScenes.length, playing]);

  useEffect(() => {
    if (!playing || total <= 0) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      videoRef.current?.pause();
      audioRef.current?.pause();
      musicRef.current?.pause();
      return;
    }
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.max(
        0,
        Math.min(0.25, (now - lastFrameRef.current) / 1000),
      );
      lastFrameRef.current = now;
      const next = playheadRef.current + dt;
      if (next >= total) {
        onSeek(total);
        setPlaying(false);
        return;
      }
      onSeek(next);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, total, onSeek]);

  // Keep embedded preview media elements synced and paused/released when inactive.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !active) return;
    v.muted = true; // Matches renderer: embedded clip sound is muted.
    if (playing) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [playing, active?.scene.id, activeAsset?.id]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a || !active || !activeAudioAsset) return;
    a.muted = muted || Boolean(active.scene.audioMuted);
    a.volume =
      typeof active.scene.audioVolume === "number"
        ? Math.max(0, Math.min(1, active.scene.audioVolume))
        : 1;
    if (playing && !active.scene.audioMuted) {
      const desired = (active.scene.audioStartOffset ?? 0) + active.localTime;
      if (Math.abs(a.currentTime - desired) > 0.35) {
        try {
          a.currentTime = desired;
        } catch {}
      }
      void a.play().catch(() => {});
    } else {
      a.pause();
    }
  }, [
    playing,
    muted,
    active?.scene.id,
    active?.scene.audioMuted,
    active?.scene.audioVolume,
    active?.scene.audioStartOffset,
    activeAudioAsset?.id,
  ]);

  useEffect(() => {
    const m = musicRef.current;
    if (!m || !musicAsset) return;
    m.muted = muted;
    m.volume = Math.max(0, Math.min(1, previewOptions.musicVolume));
    if (playing) {
      void m.play().catch(() => {});
    } else {
      m.pause();
    }
  }, [playing, muted, musicAsset?.id, previewOptions.musicVolume]);

  if (!active) {
    return (
      <section className={styles.wrapper} aria-label="Draft preview">
        <div className={styles.header}>
          <strong>Draft preview</strong>
          <span className={styles.badge}>Not final rendered output</span>
        </div>
        <p className="field-help">
          Add a storyboard scene to preview framing, timing, transitions, and
          captions.
        </p>
      </section>
    );
  }

  const transitionKind = normalizeTransition(active.scene.transition);
  let opacity = 1;
  if (transitionKind === "fade") {
    const fadeDur = 0.2;
    if (active.localTime < fadeDur)
      opacity = Math.max(0, active.localTime / fadeDur);
    else if (active.scene.duration - active.localTime < fadeDur)
      opacity = Math.max(
        0,
        (active.scene.duration - active.localTime) / fadeDur,
      );
  }

  const zoomScale =
    activeAsset?.kind === "IMAGE" && active.scene.cameraMotion === "slow-zoom"
      ? 1 +
        0.08 *
          Math.min(
            1,
            Math.max(
              0,
              active.localTime / Math.max(0.001, active.scene.duration),
            ),
          )
      : 1;

  const activeCue = previewOptions.captions
    ? activeCueForScene(active.scene, active.localTime)
    : null;
  const visualUnavailable =
    typeof active.scene.visualAssetId === "string" &&
    (!activeAsset || Boolean(failedAssets[active.scene.visualAssetId]));

  const titleBoxStyle = areas
    ? {
        top: `${(areas.title.top / height) * 100}%`,
        left: `${(areas.title.left / width) * 100}%`,
        right: `${((width - areas.title.right) / width) * 100}%`,
      }
    : { top: "10%" };
  const captionBoxStyle = areas
    ? {
        bottom: `${((height - areas.caption.bottom) / height) * 100}%`,
        left: `${(areas.caption.left / width) * 100}%`,
        right: `${((width - areas.caption.right) / width) * 100}%`,
      }
    : { bottom: "9%" };

  const stageClass = `${styles.stage}${previewOptions.aspect === "16:9" ? ` ${styles.stageLandscape}` : previewOptions.aspect === "1:1" ? ` ${styles.stageSquare}` : ""}`;

  function jumpScene(delta: -1 | 1) {
    if (!active) return;
    const nextIdx = Math.max(
      0,
      Math.min(entries.length - 1, active.index + delta),
    );
    const target = entries[nextIdx];
    if (!target) return;
    onSeek(target.start);
    onSelectScene(target.scene.id, true);
  }

  return (
    <section className={styles.wrapper} aria-label="Playable draft preview">
      <div className={styles.header}>
        <div>
          <strong>Draft preview</strong>{" "}
          <span className="muted">
            Scene {active.index + 1} · {previewOptions.aspect} ·{" "}
            {textPlacementLabel(previewOptions.textPlacement)}
          </span>
        </div>
        <span className={styles.badge}>
          Draft preview — render for final output
        </span>
      </div>

      <div className={styles.stageWrap}>
        <div
          className={stageClass}
          style={{
            aspectRatio: `${width} / ${height}`,
            background: previewOptions.background,
          }}
        >
          <div
            className={styles.mediaLayer}
            style={{ opacity, transform: `scale(${zoomScale})` }}
          >
            {active.scene.visualAssetId && activeAsset && !visualUnavailable ? (
              activeAsset.kind === "IMAGE" ? (
                <img
                  className={styles.mediaEl}
                  src={`/api${base}/assets/${activeAsset.id}/file`}
                  alt={`Preview visual for scene ${active.index + 1}`}
                  style={{
                    objectFit:
                      active.scene.visualFit === "cover" ? "cover" : "contain",
                  }}
                  onError={() =>
                    setFailedAssets((prev) => ({
                      ...prev,
                      [activeAsset.id]: true,
                    }))
                  }
                />
              ) : (
                <video
                  ref={videoRef}
                  key={`${base}:${activeAsset.id}`}
                  className={styles.mediaEl}
                  src={`/api${base}/assets/${activeAsset.id}/file`}
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  aria-label={`Preview video for scene ${active.index + 1}`}
                  style={{
                    objectFit:
                      active.scene.visualFit === "cover" ? "cover" : "contain",
                  }}
                  onError={() =>
                    setFailedAssets((prev) => ({
                      ...prev,
                      [activeAsset.id]: true,
                    }))
                  }
                />
              )
            ) : null}
          </div>

          {visualUnavailable && (
            <div className={styles.assetError} role="status">
              Visual asset unavailable or archived. Choose a replacement asset
              before rendering.
            </div>
          )}

          {showGuides && areas && (
            <>
              <div
                className={styles.safeGuide}
                aria-hidden="true"
                style={{
                  left: `${(areas.title.left / width) * 100}%`,
                  top: `${(areas.title.top / height) * 100}%`,
                  width: `${((areas.title.right - areas.title.left) / width) * 100}%`,
                  height: `${((areas.title.bottom - areas.title.top) / height) * 100}%`,
                }}
              />
              {previewOptions.captions && (
                <div
                  className={`${styles.safeGuide} ${styles.safeGuideCaption}`}
                  aria-hidden="true"
                  style={{
                    left: `${(areas.caption.left / width) * 100}%`,
                    top: `${(areas.caption.top / height) * 100}%`,
                    width: `${((areas.caption.right - areas.caption.left) / width) * 100}%`,
                    height: `${((areas.caption.bottom - areas.caption.top) / height) * 100}%`,
                  }}
                />
              )}
            </>
          )}

          {active.scene.onScreenText.trim() && (
            <div className={styles.overlayText} style={titleBoxStyle}>
              <span className={styles.overlayChip}>
                {active.scene.onScreenText}
              </span>
            </div>
          )}
          {activeCue && activeCue.text.trim() && (
            <div className={styles.overlayText} style={captionBoxStyle}>
              <span className={styles.overlayChip}>{activeCue.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* Authorized workspace audio elements released cleanly on scene/workspace change */}
      {activeAudioAsset && !active.scene.audioMuted && (
        <audio
          ref={audioRef}
          key={`${base}:vo:${active.scene.id}:${activeAudioAsset.id}`}
          src={`/api${base}/assets/${activeAudioAsset.id}/file`}
          preload="none"
        />
      )}
      {musicAsset && (
        <audio
          ref={musicRef}
          key={`${base}:music:${musicAsset.id}`}
          src={`/api${base}/assets/${musicAsset.id}/file`}
          loop
          preload="none"
        />
      )}

      <div className={styles.controls}>
        <button
          type="button"
          className="button secondary"
          aria-label="Previous scene in preview"
          disabled={active.index <= 0}
          onClick={() => jumpScene(-1)}
        >
          <SkipBack size={15} />
        </button>
        <button
          type="button"
          className="button primary"
          aria-label={playing ? "Pause draft preview" : "Play draft preview"}
          onClick={() => {
            if (!playing && playhead >= total) onSeek(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? "Pause" : "Play preview"}
        </button>
        <button
          type="button"
          className="button secondary"
          aria-label="Next scene in preview"
          disabled={active.index >= entries.length - 1}
          onClick={() => jumpScene(1)}
        >
          <SkipForward size={15} />
        </button>
        <button
          type="button"
          className="button secondary"
          aria-label={muted ? "Unmute draft preview" : "Mute draft preview"}
          aria-pressed={muted}
          onClick={() => setMuted((m) => !m)}
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <span className={styles.timeReadout} aria-label="Preview time">
          {timelineTime(playhead)} / {timelineTime(total)}
        </span>
        <input
          type="range"
          className={styles.scrubber}
          aria-label="Draft preview seek"
          min={0}
          max={Math.max(0.001, total)}
          step={0.05}
          value={Math.max(0, Math.min(playhead, total))}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (Number.isFinite(val)) onSeek(val);
          }}
        />
        <label className="check-label">
          <input
            type="checkbox"
            checked={showGuides}
            onChange={(e) => setShowGuides(e.target.checked)}
          />
          Safe areas
        </label>
      </div>
      <p className="field-help">
        Approximation using browser layout and authorized private workspace
        files. Render the MP4 below to verify exact fonts, shaping, audio sync,
        and platform framing.
      </p>
    </section>
  );
}
