"use client";

import { useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import {
  sceneContentSignature,
  validateSceneSuggestionOutput,
  type StudioScene,
} from "../../../packages/core/video-studio";
import styles from "./scene-ai-panel.module.css";

type AnyJob = Record<string, any>;

export type SceneJobBinding = {
  base: string;
  contentScopeKey: string;
  contentId: string | null;
  contentRevision: number;
  sceneId: string;
  submittedSceneSignature: string;
  submittedPrompt: string;
};

const DIFF_KEYS: Array<[keyof StudioScene, string]> = [
  ["purpose", "Purpose"],
  ["duration", "Duration (s)"],
  ["voiceover", "Voiceover"],
  ["visual", "Visual direction"],
  ["onScreenText", "On-screen text"],
  ["caption", "Caption"],
  ["transition", "Transition"],
  ["music", "Music"],
  ["sfx", "SFX"],
  ["cta", "CTA"],
];

function isBindingMatch(
  binding: SceneJobBinding | undefined,
  workspaceBase: string,
  contentScopeKey: string,
  contentId: string | null,
  contentRevision: number,
  sceneId: string,
): binding is SceneJobBinding {
  if (!binding) return false;
  return (
    binding.base === workspaceBase &&
    binding.contentScopeKey === contentScopeKey &&
    binding.contentId === contentId &&
    binding.contentRevision === contentRevision &&
    binding.sceneId === sceneId
  );
}

export function SceneAiPanel({
  workspaceBase,
  contentScopeKey,
  scene,
  sceneNumber,
  promptValue,
  onPromptChange,
  aiStatus,
  contentId,
  contentRevision,
  jobs,
  jobBindings,
  rejectedJobIds,
  busy,
  editable,
  onQueueRewrite,
  onCancelJob,
  onRejectSuggestion,
  onAcceptSuggestion,
}: {
  workspaceBase: string;
  contentScopeKey: string;
  scene: StudioScene;
  sceneNumber: number;
  promptValue: string;
  onPromptChange: (value: string) => void;
  aiStatus: Record<string, any>;
  contentId: string | null;
  contentRevision: number;
  jobs: AnyJob[];
  jobBindings: Record<string, SceneJobBinding>;
  rejectedJobIds: Record<string, boolean>;
  busy: boolean;
  editable: boolean;
  onQueueRewrite: (prompt: string, scene: StudioScene) => void;
  onCancelJob: (jobId: string, binding: SceneJobBinding) => void;
  onRejectSuggestion: (jobId: string) => void;
  onAcceptSuggestion: (
    nextScene: StudioScene,
    jobId: string,
    preserveCues: boolean,
    binding: SceneJobBinding,
  ) => void;
}) {
  const [confirmingQueue, setConfirmingQueue] = useState(false);
  const [reviewingJobId, setReviewingJobId] = useState<string | null>(null);
  const [preserveCues, setPreserveCues] = useState(true);
  const [validationError, setValidationError] = useState("");
  const rewriteBtnRef = useRef<HTMLButtonElement>(null);
  const reviewBtnRef = useRef<HTMLButtonElement>(null);

  const creditMode = aiStatus.credits?.mode === "credits";
  const price = aiStatus.credits?.prices?.scene ?? 0;

  // Fail closed: ONLY show/cancel/apply scene jobs backed by a verified
  // in-session binding matching this exact workspace, item/draft, revision, and
  // scene ID. Never trust missing metadata or optional client fields.
  const matchingJobs = jobs.filter((j) => {
    if (j.task !== "scene") return false;
    if (rejectedJobIds[j.id]) return false;
    const binding = jobBindings[j.id];
    if (
      !isBindingMatch(
        binding,
        workspaceBase,
        contentScopeKey,
        contentId,
        contentRevision,
        scene.id,
      )
    ) {
      return false;
    }
    return true;
  });

  const activeJob = matchingJobs.find((j) =>
    ["QUEUED", "RUNNING"].includes(j.status),
  );
  const activeBinding = activeJob ? jobBindings[activeJob.id] : undefined;
  const latestReady = matchingJobs.find(
    (j) =>
      j.status === "SUCCEEDED" &&
      (!j.agentRun || j.agentRun.state === "APPROVED") &&
      j.output !== null &&
      j.output !== undefined,
  );
  const latestBinding = latestReady ? jobBindings[latestReady.id] : undefined;
  const latestValidated = latestReady
    ? validateSceneSuggestionOutput(latestReady.output)
    : null;
  const reviewing =
    latestReady && reviewingJobId === latestReady.id ? latestReady : null;
  const reviewingValidated = reviewing ? latestValidated : null;

  const existingCues = Array.isArray(scene.captionCues)
    ? scene.captionCues
    : [];
  const proposedDuration =
    reviewingValidated && reviewingValidated.ok
      ? reviewingValidated.data.duration
      : null;
  const canKeepExistingCues =
    existingCues.length > 0 &&
    proposedDuration !== null &&
    existingCues.every((cue) => cue.end <= proposedDuration);
  const maxCueEnd = existingCues.reduce(
    (max, cue) => (Number.isFinite(cue.end) ? Math.max(max, cue.end) : max),
    0,
  );
  const editedSinceRequest = Boolean(
    latestBinding &&
    sceneContentSignature(scene) !== latestBinding.submittedSceneSignature,
  );

  const changedRows =
    reviewing && reviewingValidated && reviewingValidated.ok
      ? DIFF_KEYS.filter(
          ([key]) =>
            String(scene[key] ?? "") !==
            String(
              reviewingValidated.data[
                key as keyof typeof reviewingValidated.data
              ] ?? "",
            ),
        )
      : [];

  return (
    <div className={styles.panel} data-scene-ai-panel={scene.id}>
      {aiStatus.configured && (
        <>
          <label>
            Rewrite direction for Scene {sceneNumber}
            <input
              value={promptValue}
              disabled={!editable || busy || Boolean(activeJob)}
              onChange={(e) => {
                setConfirmingQueue(false);
                onPromptChange(e.target.value);
              }}
              placeholder="Make this scene punchier without changing the product claim"
            />
          </label>
          <p className="field-help">
            Scene rewrites stay bound to this editor session only. After
            reloading, historical scene jobs remain readable in Create with AI
            history without auto-attaching.
          </p>
          {!confirmingQueue ? (
            <div className={styles.actions}>
              <button
                ref={rewriteBtnRef}
                type="button"
                className="button"
                disabled={
                  !editable ||
                  busy ||
                  Boolean(activeJob) ||
                  promptValue.trim().length < 10
                }
                onClick={() => {
                  if (!editable || busy || activeJob) return;
                  if (creditMode) setConfirmingQueue(true);
                  else onQueueRewrite(promptValue.trim(), scene);
                }}
              >
                <Sparkles size={16} />
                Rewrite this scene
                {creditMode ? ` · ${price} credits` : ""}
              </button>
            </div>
          ) : (
            <div
              className={styles.confirmBox}
              role="group"
              aria-label={`Confirm credit charge for Scene ${sceneNumber}`}
            >
              <span>
                Queue one targeted rewrite for Scene {sceneNumber} (reserves{" "}
                <strong>{price} credits</strong>;{" "}
                {aiStatus.credits?.available ?? 0} available)? Interrupted
                provider calls are not auto-retried.
              </span>
              <div className={styles.actions}>
                <button
                  type="button"
                  className="button primary"
                  disabled={!editable || busy || Boolean(activeJob)}
                  onClick={() => {
                    if (!editable || busy || activeJob) return;
                    setConfirmingQueue(false);
                    onQueueRewrite(promptValue.trim(), scene);
                  }}
                >
                  Confirm rewrite ({price} credits)
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setConfirmingQueue(false);
                    rewriteBtnRef.current?.focus();
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {activeJob && activeBinding && (
        <div className={styles.actions} role="status">
          <span>
            Scene {sceneNumber} rewrite is {activeJob.status.toLowerCase()}…
          </span>
          {activeJob.status === "QUEUED" && editable && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => {
                if (
                  !editable ||
                  busy ||
                  !isBindingMatch(
                    jobBindings[activeJob.id],
                    workspaceBase,
                    contentScopeKey,
                    contentId,
                    contentRevision,
                    scene.id,
                  )
                ) {
                  return;
                }
                onCancelJob(activeJob.id, jobBindings[activeJob.id]!);
              }}
            >
              <X size={14} />
              Cancel queued rewrite
            </button>
          )}
        </div>
      )}

      {latestReady && !reviewing && (
        <div className={styles.actions}>
          <button
            ref={reviewBtnRef}
            type="button"
            className="button"
            disabled={!editable || busy}
            onClick={() => {
              if (!editable || busy || !latestBinding) return;
              setValidationError("");
              const check = validateSceneSuggestionOutput(latestReady.output);
              if (!check.ok) {
                setValidationError(check.error);
              }
              const keeps =
                check.ok &&
                existingCues.length > 0 &&
                existingCues.every((cue) => cue.end <= check.data.duration);
              setPreserveCues(keeps);
              setReviewingJobId(latestReady.id);
            }}
          >
            Review latest scene rewrite
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              onRejectSuggestion(latestReady.id);
              rewriteBtnRef.current?.focus();
            }}
          >
            Dismiss suggestion
          </button>
        </div>
      )}

      {reviewing && latestBinding && (
        <div
          className={styles.confirmBox}
          role="group"
          aria-label={`Review AI suggestion for Scene ${sceneNumber}`}
        >
          <strong>Review suggested changes for Scene {sceneNumber}</strong>
          <p className="field-help">
            Unrelated scenes, stable scene ID, attached assets, visual fit, and
            camera motion stay unchanged. Accepting is undoable with Undo.
          </p>
          {editedSinceRequest && (
            <p className="alert" role="status">
              You edited this scene after requesting this rewrite. Review the
              differences carefully — accepting will overwrite those rewriteable
              fields (undoable with Undo).
            </p>
          )}
          {validationError || (reviewingValidated && !reviewingValidated.ok) ? (
            <p className="alert error" role="alert">
              {validationError ||
                (reviewingValidated && !reviewingValidated.ok
                  ? reviewingValidated.error
                  : "Scene rewrite output is invalid.")}
            </p>
          ) : changedRows.length === 0 ? (
            <p className="field-help">No text or timing differences found.</p>
          ) : (
            <table className={styles.diffTable}>
              <thead>
                <tr>
                  <th scope="col">Field</th>
                  <th scope="col">Current</th>
                  <th scope="col">Suggested</th>
                </tr>
              </thead>
              <tbody>
                {changedRows.map(([key, label]) => (
                  <tr key={key}>
                    <td>
                      <b>{label}</b>
                    </td>
                    <td>{String(scene[key] ?? "") || "(empty)"}</td>
                    <td>
                      {reviewingValidated && reviewingValidated.ok
                        ? String(
                            reviewingValidated.data[
                              key as keyof typeof reviewingValidated.data
                            ] ?? "",
                          ) || "(empty)"
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {reviewingValidated &&
            reviewingValidated.ok &&
            existingCues.length > 0 && (
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={preserveCues && canKeepExistingCues}
                  disabled={!editable || busy || !canKeepExistingCues}
                  onChange={(e) => setPreserveCues(e.target.checked)}
                />
                {canKeepExistingCues
                  ? `Keep existing ${existingCues.length} timed caption cue(s)`
                  : `Proposed duration (${reviewingValidated.data.duration}s) is shorter than existing captions (ends at ${maxCueEnd}s) — accepting will clear timed captions (undoable)`}
              </label>
            )}
          <div className={styles.actions}>
            <button
              type="button"
              className="button primary"
              disabled={
                !editable ||
                busy ||
                !reviewingValidated ||
                !reviewingValidated.ok
              }
              onClick={() => {
                const liveBinding = jobBindings[reviewing.id];
                const rechecked = validateSceneSuggestionOutput(
                  reviewing.output,
                );
                if (
                  !editable ||
                  busy ||
                  !rechecked.ok ||
                  !isBindingMatch(
                    liveBinding,
                    workspaceBase,
                    contentScopeKey,
                    contentId,
                    contentRevision,
                    scene.id,
                  ) ||
                  (reviewing.agentRun &&
                    reviewing.agentRun.state !== "APPROVED")
                ) {
                  setValidationError(
                    "This scene rewrite is no longer valid for the current editor state.",
                  );
                  return;
                }
                const liveCanKeep =
                  existingCues.length > 0 &&
                  existingCues.every(
                    (cue) => cue.end <= rechecked.data.duration,
                  );
                const keep = Boolean(preserveCues && liveCanKeep);
                const merged: StudioScene = {
                  id: scene.id,
                  purpose: rechecked.data.purpose,
                  duration: rechecked.data.duration,
                  voiceover: rechecked.data.voiceover,
                  visual: rechecked.data.visual,
                  onScreenText: rechecked.data.onScreenText,
                  caption: rechecked.data.caption,
                  transition: rechecked.data.transition,
                  music: rechecked.data.music,
                  sfx: rechecked.data.sfx,
                  cta: rechecked.data.cta,
                  visualAssetId: scene.visualAssetId ?? null,
                  audioAssetId: scene.audioAssetId ?? null,
                  visualFit: scene.visualFit || "contain",
                  cameraMotion: scene.cameraMotion || "static",
                  ...(scene.audioVolume !== undefined
                    ? { audioVolume: scene.audioVolume }
                    : {}),
                  ...(scene.audioMuted !== undefined
                    ? { audioMuted: scene.audioMuted }
                    : {}),
                  ...(scene.audioStartOffset !== undefined
                    ? { audioStartOffset: scene.audioStartOffset }
                    : {}),
                  captionCues: keep ? existingCues : [],
                };
                setReviewingJobId(null);
                setValidationError("");
                onAcceptSuggestion(merged, reviewing.id, keep, liveBinding);
                rewriteBtnRef.current?.focus();
              }}
            >
              Accept suggestion
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setReviewingJobId(null);
                setValidationError("");
                onRejectSuggestion(reviewing.id);
                rewriteBtnRef.current?.focus();
              }}
            >
              Reject suggestion
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setReviewingJobId(null);
                setValidationError("");
                reviewBtnRef.current?.focus();
              }}
            >
              Close preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
