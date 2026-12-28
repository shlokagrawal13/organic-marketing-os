"use client";

import { useMemo } from "react";
import { timelineTime } from "../../../packages/core/captions";
import type { SavedRenderScene } from "./render-review-helpers";
import { buildCaptionReviewSummary } from "./render-caption-helpers";
import styles from "./render-caption-summary.module.css";

/**
 * Compact, strictly read-only summary of caption readability hints derived
 * from the saved render's immutable scene snapshot. Performs zero edits,
 * network requests, re-renders, or approvals.
 */
export function RenderCaptionSummary({
  scenes,
  captions,
  canSeek,
  onJump,
}: {
  scenes: SavedRenderScene[];
  captions: boolean;
  canSeek: boolean;
  onJump: (seconds: number) => void;
}) {
  const summary = useMemo(
    () => buildCaptionReviewSummary(scenes, captions),
    [scenes, captions],
  );
  const sourceLabel = captions ? "Burned-in" : "SRT-only";

  return (
    <details className={styles.summaryPanel}>
      <summary className={styles.summaryHeader}>
        Caption review summary ({summary.hints.length} hint
        {summary.hints.length === 1 ? "" : "s"} · {summary.totalCues} cue
        {summary.totalCues === 1 ? "" : "s"} · {sourceLabel})
      </summary>
      <div className={styles.body}>
        <p className={styles.meta}>
          Read-only heuristic hints only — listen and review the rendered video
          for actual pacing and accuracy. No edits, re-renders, or approvals are
          triggered here.
        </p>
        <p className={styles.meta}>
          {summary.totalScenes} scene{summary.totalScenes === 1 ? "" : "s"} ·{" "}
          {summary.timedCueCount} timed cue
          {summary.timedCueCount === 1 ? "" : "s"} · {summary.fallbackCueCount}{" "}
          scene-wide fallback{summary.fallbackCueCount === 1 ? "" : "s"} ·{" "}
          {captions
            ? "Captions burned into video."
            : "Captions available in SRT only (not burned into video)."}
        </p>
        {!summary.timelineValid && (
          <p className={styles.meta}>
            Scene timing is incomplete or unavailable in this saved snapshot;
            offsets were not invented.
          </p>
        )}
        {summary.unavailableTimingCount > 0 && (
          <p className={styles.meta}>
            {summary.unavailableTimingCount} cue
            {summary.unavailableTimingCount === 1 ? "" : "s"} skipped because
            cue timing was missing or invalid.
          </p>
        )}
        {summary.hints.length === 0 ? (
          <p className={styles.meta}>
            No readability hints flagged for valid cues in this saved render.
          </p>
        ) : (
          <ul
            className={styles.hintList}
            aria-label="Caption readability hints"
          >
            {summary.hints.map((hint) => (
              <li key={hint.key} className={styles.hintItem}>
                <p className={styles.hintWarning}>
                  <strong>
                    Scene {hint.sceneIndex + 1} · Cue {hint.cueIndex + 1}
                  </strong>{" "}
                  ({timelineTime(hint.start)}–{timelineTime(hint.end)}) · Hint:{" "}
                  {hint.warning}
                </p>
                <p className={styles.hintSnippet}>{hint.text}</p>
                <button
                  type="button"
                  className={`button secondary ${styles.jumpBtn}`}
                  disabled={!canSeek}
                  onClick={() => onJump(hint.start)}
                >
                  Jump to scene {hint.sceneIndex + 1} caption{" "}
                  {hint.cueIndex + 1} hint
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
