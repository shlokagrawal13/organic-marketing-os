"use client";

import { useState } from "react";
import { Sparkles, X } from "lucide-react";
import type { StudioScene } from "../../../packages/core/video-studio";
import styles from "./scene-ai-panel.module.css";

type AnyJob = Record<string, any>;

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

export function SceneAiPanel({
  scene,
  sceneNumber,
  promptValue,
  onPromptChange,
  aiStatus,
  contentId,
  contentRevision,
  jobs,
  rejectedJobIds,
  busy,
  editable,
  onQueueRewrite,
  onCancelJob,
  onRejectSuggestion,
  onAcceptSuggestion,
}: {
  scene: StudioScene;
  sceneNumber: number;
  promptValue: string;
  onPromptChange: (value: string) => void;
  aiStatus: Record<string, any>;
  contentId: string | null;
  contentRevision: number;
  jobs: AnyJob[];
  rejectedJobIds: Record<string, boolean>;
  busy: boolean;
  editable: boolean;
  onQueueRewrite: (prompt: string, scene: StudioScene) => void;
  onCancelJob: (jobId: string) => void;
  onRejectSuggestion: (jobId: string) => void;
  onAcceptSuggestion: (
    nextScene: StudioScene,
    jobId: string,
    preserveCues: boolean,
  ) => void;
}) {
  const [confirmingQueue, setConfirmingQueue] = useState(false);
  const [reviewingJobId, setReviewingJobId] = useState<string | null>(null);
  const [preserveCues, setPreserveCues] = useState(true);

  const creditMode = aiStatus.credits?.mode === "credits";
  const price = aiStatus.credits?.prices?.scene ?? 0;

  // Bind scene jobs strictly to exact scene ID and ignore dismissed suggestions.
  // Also reject suggestions whose bound content revision metadata mismatches when present.
  const matchingJobs = jobs.filter((j) => {
    if (j.task !== "scene") return false;
    if (rejectedJobIds[j.id]) return false;
    if (j.input?.scene?.id !== scene.id) return false;
    if (j.input?.contentId && contentId && j.input.contentId !== contentId)
      return false;
    if (
      typeof j.input?.contentRevision === "number" &&
      j.input.contentRevision !== contentRevision
    )
      return false;
    return true;
  });

  const activeJob = matchingJobs.find((j) =>
    ["QUEUED", "RUNNING"].includes(j.status),
  );
  const latestReady = matchingJobs.find(
    (j) =>
      j.status === "SUCCEEDED" &&
      (!j.agentRun || j.agentRun.state === "APPROVED") &&
      j.output,
  );
  const reviewing =
    latestReady && reviewingJobId === latestReady.id ? latestReady : null;

  const canKeepExistingCues =
    Boolean(scene.captionCues?.length) &&
    latestReady?.output &&
    typeof latestReady.output.duration === "number" &&
    (scene.captionCues ?? []).every(
      (cue) => cue.end <= latestReady.output.duration,
    );

  const changedRows = reviewing
    ? DIFF_KEYS.filter(
        ([key]) =>
          String(scene[key] ?? "") !== String(reviewing.output[key] ?? ""),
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
          {!confirmingQueue ? (
            <div className={styles.actions}>
              <button
                type="button"
                className="button"
                disabled={
                  !editable ||
                  busy ||
                  Boolean(activeJob) ||
                  promptValue.trim().length < 10
                }
                onClick={() => {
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
                  disabled={busy}
                  onClick={() => {
                    setConfirmingQueue(false);
                    onQueueRewrite(promptValue.trim(), scene);
                  }}
                >
                  Confirm rewrite ({price} credits)
                </button>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setConfirmingQueue(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {activeJob && (
        <div className={styles.actions} role="status">
          <span>
            Scene {sceneNumber} rewrite is {activeJob.status.toLowerCase()}…
          </span>
          {activeJob.status === "QUEUED" && editable && (
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => onCancelJob(activeJob.id)}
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
            type="button"
            className="button"
            disabled={!editable || busy}
            onClick={() => {
              setPreserveCues(Boolean(canKeepExistingCues));
              setReviewingJobId(latestReady.id);
            }}
          >
            Review latest scene rewrite
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => onRejectSuggestion(latestReady.id)}
          >
            Dismiss suggestion
          </button>
        </div>
      )}

      {reviewing && (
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
          {changedRows.length === 0 ? (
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
                    <td>{String(reviewing.output[key] ?? "") || "(empty)"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {Boolean(scene.captionCues?.length) && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={preserveCues && Boolean(canKeepExistingCues)}
                disabled={!canKeepExistingCues}
                onChange={(e) => setPreserveCues(e.target.checked)}
              />
              {canKeepExistingCues
                ? `Keep existing ${scene.captionCues!.length} timed caption cue(s)`
                : `Existing cues exceed proposed duration (${reviewing.output.duration}s) — uncheck or adjust after applying`}
            </label>
          )}
          <div className={styles.actions}>
            <button
              type="button"
              className="button primary"
              disabled={!editable || busy}
              onClick={() => {
                const keep = Boolean(preserveCues && canKeepExistingCues);
                const merged: StudioScene = {
                  ...reviewing.output,
                  id: scene.id,
                  visualAssetId: scene.visualAssetId ?? null,
                  audioAssetId: scene.audioAssetId ?? null,
                  visualFit: scene.visualFit || "contain",
                  cameraMotion: scene.cameraMotion || "static",
                  audioVolume: scene.audioVolume,
                  audioMuted: scene.audioMuted,
                  audioStartOffset: scene.audioStartOffset,
                  captionCues: keep ? (scene.captionCues ?? []) : [],
                };
                setReviewingJobId(null);
                onAcceptSuggestion(merged, reviewing.id, keep);
              }}
            >
              Accept suggestion
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setReviewingJobId(null);
                onRejectSuggestion(reviewing.id);
              }}
            >
              Reject suggestion
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setReviewingJobId(null)}
            >
              Close preview
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
