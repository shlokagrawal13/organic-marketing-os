"use client";

import { useRef, useState } from "react";
import {
  buildSyntheticAsrFixture,
  validateTranscriptForScene,
  type AsrSegment,
} from "../../../packages/core/asr";
import { asrSourceKey } from "../../../packages/core/video-studio";
import {
  MAX_CAPTION_CUES,
  type CaptionCue,
} from "../../../packages/core/captions";
import styles from "./asr-transcript-panel.module.css";

export type AsrExpectedSource = {
  cuesSignature: string;
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  audioAssetId: string;
  sceneDuration: number;
  voiceoverScript: string;
  contentRevision: number;
};

type ProposalState = {
  sourceKey: string;
  sourceSeq: number;
  source: AsrExpectedSource;
  segments: AsrSegment[];
  isFixture: boolean;
  reviewed: boolean;
  editedSinceReview: boolean;
};

/**
 * Editable transcript review & apply flow using the strict ASR adapter contract.
 * No live ASR provider is configured in this workspace; users can inspect the
 * explicit contract disclosure or load a clearly labeled synthetic fixture to
 * review, edit, and apply captions with full Undo support.
 *
 * Source binding is tracked synchronously with a monotonic epoch counter so
 * edits clear confirmation immediately and A -> B -> A source switches never
 * resurrect a stale reviewed draft.
 */
export function AsrTranscriptPanel({
  workspaceScope,
  contentScopeKey,
  sceneId,
  contentRevision,
  audioAssetId,
  sceneDuration,
  voiceoverScript,
  cuesSignature,
  authorized = true,
  disabled = false,
  onApplyCues,
}: {
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  contentRevision: number;
  audioAssetId: string | null;
  sceneDuration: number;
  voiceoverScript: string;
  cuesSignature: string;
  authorized?: boolean;
  disabled?: boolean;
  onApplyCues: (cues: CaptionCue[], expectedSource: AsrExpectedSource) => void;
}) {
  const draftBtnRef = useRef<HTMLButtonElement>(null);
  const currentSourceKey = JSON.stringify([
    cuesSignature,
    asrSourceKey({
      workspaceScope,
      contentScopeKey,
      sceneId,
      audioAssetId,
      sceneDuration,
      voiceoverScript,
      contentRevision,
    }),
  ]);
  const currentIdentityKey = JSON.stringify([
    workspaceScope,
    contentScopeKey,
    sceneId,
  ]);

  // React-documented synchronous derived-state pattern: monotonic seq prevents
  // A -> B -> A resurrection without mutating refs during render.
  const [sourceTracker, setSourceTracker] = useState(() => ({
    key: currentSourceKey,
    seq: 0,
  }));
  const currentSourceSeq =
    sourceTracker.key === currentSourceKey
      ? sourceTracker.seq
      : sourceTracker.seq + 1;
  if (sourceTracker.key !== currentSourceKey) {
    setSourceTracker({ key: currentSourceKey, seq: currentSourceSeq });
  }

  const [proposal, setProposal] = useState<ProposalState | null>(null);
  const [error, setError] = useState("");

  // Synchronously hide/invalidate proposals when workspace, item, scene, audio removal, or authorization changes.
  const proposalIdentityKey = proposal
    ? JSON.stringify([
        proposal.source.workspaceScope,
        proposal.source.contentScopeKey,
        proposal.source.sceneId,
      ])
    : null;
  const hardCleared =
    !proposal ||
    !authorized ||
    !audioAssetId ||
    proposalIdentityKey !== currentIdentityKey;
  if (hardCleared && proposal) setProposal(null);
  const visibleProposal = hardCleared ? null : proposal;
  const isStale = Boolean(
    visibleProposal &&
    (visibleProposal.sourceSeq !== currentSourceSeq ||
      visibleProposal.sourceKey !== currentSourceKey),
  );
  const controlsDisabled = disabled || !authorized;

  function loadFixtureDraft() {
    if (controlsDisabled || !audioAssetId) return;
    let result;
    try {
      result = buildSyntheticAsrFixture({
        audioAssetId,
        sceneDuration,
        voiceoverScript,
      });
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      setError(
        `Use up to ${MAX_CAPTION_CUES} sentences of at most 300 characters each. Split longer text into shorter sentences or scenes. No captions were replaced.`,
      );
      return;
    }
    const source: AsrExpectedSource = {
      cuesSignature,
      workspaceScope,
      contentScopeKey,
      sceneId,
      audioAssetId,
      sceneDuration,
      voiceoverScript,
      contentRevision,
    };
    setProposal({
      sourceKey: currentSourceKey,
      sourceSeq: currentSourceSeq,
      source,
      segments: result.segments,
      isFixture: result.syntheticFixture,
      reviewed: false,
      editedSinceReview: false,
    });
    setError("");
  }

  function updateSegment(
    idx: number,
    patch: Partial<Pick<AsrSegment, "start" | "end" | "text">>,
  ) {
    if (controlsDisabled || !visibleProposal) return;
    setProposal((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        reviewed: false,
        editedSinceReview: prev.reviewed || prev.editedSinceReview,
        segments: prev.segments.map((row, i) =>
          i === idx ? { ...row, ...patch } : row,
        ),
      };
    });
    setError("");
  }

  function applyReviewed() {
    if (
      controlsDisabled ||
      !visibleProposal ||
      isStale ||
      !visibleProposal.reviewed ||
      visibleProposal.sourceSeq !== currentSourceSeq ||
      visibleProposal.sourceKey !== currentSourceKey
    ) {
      setError(
        "Transcript draft is stale or unconfirmed. Generate a fresh draft for the current scene and confirm it before applying.",
      );
      return;
    }
    const checked = validateTranscriptForScene(
      visibleProposal.segments,
      sceneDuration,
    );
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError("");
    const expected = visibleProposal.source;
    setProposal(null);
    onApplyCues(checked.cues, expected);
    draftBtnRef.current?.focus();
  }

  return (
    <div className={styles.box} data-asr-panel={sceneId}>
      <details>
        <summary>Transcript & caption alignment (ASR)</summary>
        <div className={styles.body}>
          <p className="field-help">
            Live speech-to-text alignment is not connected in this workspace.
            Automated transcripts are never generated silently or represented as
            verified speech recognition.
          </p>
          <div className={styles.actions}>
            <button
              ref={draftBtnRef}
              type="button"
              className="button secondary"
              disabled={controlsDisabled || !audioAssetId}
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
          {error && authorized && audioAssetId && (
            <p className="alert error" role="alert">
              {error}
            </p>
          )}
          {visibleProposal && (
            <div role="group" aria-label="Transcript review">
              {visibleProposal.isFixture && (
                <p className="alert" role="status">
                  Synthetic script-timed draft — NOT live speech transcription.
                  Listen to your audio and edit every cue before applying.
                </p>
              )}
              {isStale && (
                <p className="alert error" role="alert">
                  Source inputs changed (audio, duration, script, captions, or
                  revision). This draft is stale and cannot replace captions.
                  Generate a fresh draft for the current scene or discard it.
                </p>
              )}
              {!isStale &&
                visibleProposal.editedSinceReview &&
                !visibleProposal.reviewed && (
                  <p className="field-help" role="status">
                    Cues were edited after review. Confirm the checkbox again
                    before replacing scene captions.
                  </p>
                )}
              {visibleProposal.segments.map((seg, idx) => (
                <div className={styles.row} key={idx}>
                  <input
                    type="number"
                    aria-label={`Transcript cue ${idx + 1} start`}
                    min={0}
                    max={sceneDuration}
                    step="0.001"
                    disabled={controlsDisabled}
                    value={Number.isFinite(seg.start) ? seg.start : ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const val = raw === "" ? Number.NaN : Number(raw);
                      updateSegment(idx, { start: val });
                    }}
                  />
                  <input
                    type="number"
                    aria-label={`Transcript cue ${idx + 1} end`}
                    min={0.001}
                    max={sceneDuration}
                    step="0.001"
                    disabled={controlsDisabled}
                    value={Number.isFinite(seg.end) ? seg.end : ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const val = raw === "" ? Number.NaN : Number(raw);
                      updateSegment(idx, { end: val });
                    }}
                  />
                  <textarea
                    aria-label={`Transcript cue ${idx + 1} text`}
                    maxLength={300}
                    rows={2}
                    disabled={controlsDisabled}
                    value={seg.text}
                    onChange={(e) =>
                      updateSegment(idx, { text: e.target.value })
                    }
                  />
                </div>
              ))}
              <label className="check-label">
                <input
                  type="checkbox"
                  disabled={controlsDisabled || isStale}
                  checked={!isStale && visibleProposal.reviewed}
                  onChange={(e) => {
                    if (controlsDisabled || isStale) return;
                    const nextChecked = e.target.checked;
                    setProposal((prev) =>
                      prev
                        ? {
                            ...prev,
                            reviewed: nextChecked,
                            editedSinceReview: nextChecked
                              ? false
                              : prev.editedSinceReview,
                          }
                        : null,
                    );
                  }}
                />
                I reviewed and edited these cues before replacing the scene
                captions.
              </label>
              <div className={styles.actions}>
                <button
                  type="button"
                  className="button primary"
                  disabled={
                    controlsDisabled || isStale || !visibleProposal.reviewed
                  }
                  onClick={applyReviewed}
                >
                  Replace scene caption cues
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={controlsDisabled}
                  onClick={() => {
                    setProposal(null);
                    setError("");
                    draftBtnRef.current?.focus();
                  }}
                >
                  Discard draft cues
                </button>
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
