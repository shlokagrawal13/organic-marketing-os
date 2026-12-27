"use client";

import { useState } from "react";
import {
  buildSyntheticAsrFixture,
  validateTranscriptForScene,
  type AsrSegment,
} from "../../../packages/core/asr";
import type { CaptionCue } from "../../../packages/core/captions";
import styles from "./asr-transcript-panel.module.css";

/**
 * Editable transcript review & apply flow using the strict ASR adapter contract.
 * No live ASR provider is configured in this workspace; users can inspect the
 * explicit contract disclosure or load a clearly labeled synthetic fixture to
 * review, edit, and apply captions with full Undo support.
 */
export function AsrTranscriptPanel({
  audioAssetId,
  sceneDuration,
  voiceoverScript,
  disabled = false,
  onApplyCues,
}: {
  audioAssetId: string | null;
  sceneDuration: number;
  voiceoverScript: string;
  disabled?: boolean;
  onApplyCues: (cues: CaptionCue[]) => void;
}) {
  const [segments, setSegments] = useState<AsrSegment[] | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState("");
  const [isFixture, setIsFixture] = useState(false);

  function loadFixtureDraft() {
    if (!audioAssetId) return;
    const result = buildSyntheticAsrFixture({
      audioAssetId,
      sceneDuration,
      voiceoverScript,
    });
    setSegments(result.segments);
    setIsFixture(result.syntheticFixture);
    setReviewed(false);
    setError("");
  }

  function applyReviewed() {
    if (!segments || !reviewed) return;
    const checked = validateTranscriptForScene(segments, sceneDuration);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError("");
    onApplyCues(checked.cues);
    setSegments(null);
    setReviewed(false);
  }

  return (
    <details className={styles.box}>
      <summary>Transcript & caption alignment (ASR)</summary>
      <p className="field-help">
        Live speech-to-text alignment is not connected in this workspace.
        Automated transcripts are never generated silently or represented as
        verified speech recognition.
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className="button secondary"
          disabled={disabled || !audioAssetId}
          onClick={loadFixtureDraft}
        >
          Draft timed cues from script (fixture)
        </button>
      </div>
      {!audioAssetId && (
        <p className="field-help">
          Attach narration audio to this scene to draft script-aligned cues.
        </p>
      )}
      {segments && (
        <div role="group" aria-label="Transcript review">
          {isFixture && (
            <p className="alert" role="status">
              Synthetic script-timed draft — NOT live speech transcription.
              Listen to your audio and edit every cue before applying.
            </p>
          )}
          {segments.map((seg, idx) => (
            <div className={styles.row} key={idx}>
              <input
                type="number"
                aria-label={`Transcript cue ${idx + 1} start`}
                min={0}
                max={sceneDuration}
                step="0.001"
                value={Number.isFinite(seg.start) ? seg.start : ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  const val = raw === "" ? Number.NaN : Number(raw);
                  setSegments((prev) =>
                    prev
                      ? prev.map((row, i) =>
                          i === idx ? { ...row, start: val } : row,
                        )
                      : prev,
                  );
                }}
              />
              <input
                type="number"
                aria-label={`Transcript cue ${idx + 1} end`}
                min={0.001}
                max={sceneDuration}
                step="0.001"
                value={Number.isFinite(seg.end) ? seg.end : ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  const val = raw === "" ? Number.NaN : Number(raw);
                  setSegments((prev) =>
                    prev
                      ? prev.map((row, i) =>
                          i === idx ? { ...row, end: val } : row,
                        )
                      : prev,
                  );
                }}
              />
              <textarea
                aria-label={`Transcript cue ${idx + 1} text`}
                maxLength={300}
                rows={2}
                value={seg.text}
                onChange={(e) =>
                  setSegments((prev) =>
                    prev
                      ? prev.map((row, i) =>
                          i === idx ? { ...row, text: e.target.value } : row,
                        )
                      : prev,
                  )
                }
              />
            </div>
          ))}
          <label className="check-label">
            <input
              type="checkbox"
              checked={reviewed}
              onChange={(e) => setReviewed(e.target.checked)}
            />
            I reviewed and edited these cues before replacing the scene
            captions.
          </label>
          {error && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className="button primary"
              disabled={disabled || !reviewed}
              onClick={applyReviewed}
            >
              Replace scene caption cues
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setSegments(null);
                setReviewed(false);
                setError("");
              }}
            >
              Discard draft cues
            </button>
          </div>
        </div>
      )}
    </details>
  );
}
