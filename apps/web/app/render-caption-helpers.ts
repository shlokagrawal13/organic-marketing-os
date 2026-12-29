import {
  sceneCaptionCues,
  type CaptionCue,
} from "../../../packages/core/captions";
import { captionReadabilityHint } from "../../../packages/core/video-studio";
import {
  buildRenderReviewMatches,
  type SavedRenderScene,
} from "./render-review-helpers";

export type CaptionSourceKind = "burned-in" | "srt-only";

export type CaptionReviewMatch = {
  key: string;
  sceneIndex: number;
  cueIndex: number;
  start: number;
  end: number;
  label: string;
  text: string;
  captionSource: CaptionSourceKind;
};

export type ActiveCaptionCue = {
  key: string;
  sceneIndex: number;
  cueIndex: number;
  start: number;
  end: number;
  text: string;
};

export type CaptionReadabilityItem = {
  key: string;
  sceneIndex: number;
  cueIndex: number;
  start: number;
  end: number;
  text: string;
  chars: number;
  durationSeconds: number;
  charsPerSecond: number;
  warning: string;
  captionSource: CaptionSourceKind;
};

export type CaptionReviewSummary = {
  timelineValid: boolean;
  totalScenes: number;
  totalCues: number;
  timedCueCount: number;
  fallbackCueCount: number;
  unavailableTimingCount: number;
  captionSource: CaptionSourceKind;
  hints: CaptionReadabilityItem[];
};

function toRoundedMs(seconds: number): number | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  return Math.round(seconds * 1000);
}

function normalizePositionMs(positionSeconds: number): number | null {
  if (
    typeof positionSeconds !== "number" ||
    !Number.isFinite(positionSeconds) ||
    positionSeconds < 0
  ) {
    return null;
  }
  const rawMs = positionSeconds * 1000;
  const nearest = Math.round(rawMs);
  // Snap only IEEE 754 representation dust (e.g. 2.3 * 1000 = 2299.9999999999995)
  // while preserving genuine sub-millisecond boundary positions (e.g. 0.0999 -> 99.9).
  return Math.abs(rawMs - nearest) < 1e-6 ? nearest : rawMs;
}

export function hasValidSceneTimeline(scenes: SavedRenderScene[]): boolean {
  if (!Array.isArray(scenes) || scenes.length === 0) return false;
  return scenes.every(
    (scene) =>
      typeof scene?.duration === "number" &&
      Number.isFinite(scene.duration) &&
      scene.duration > 0,
  );
}

export function buildCaptionMatches(
  scenes: SavedRenderScene[],
  rawQuery: string,
  burnedIn: boolean,
): CaptionReviewMatch[] {
  if (!hasValidSceneTimeline(scenes)) return [];
  const captionSource: CaptionSourceKind = burnedIn ? "burned-in" : "srt-only";
  const allMatches = buildRenderReviewMatches(scenes, rawQuery);
  const results: CaptionReviewMatch[] = [];
  for (const hit of allMatches) {
    if (hit.kind !== "caption" || hit.cueIndex === null) continue;
    results.push({
      key: `${hit.sceneIndex}:${hit.cueIndex}`,
      sceneIndex: hit.sceneIndex,
      cueIndex: hit.cueIndex,
      start: hit.start,
      end: hit.end,
      label: hit.label,
      text: hit.text,
      captionSource,
    });
  }
  return results;
}

export function findActiveCaptionAtPosition(
  scenes: SavedRenderScene[],
  positionSeconds: number,
): ActiveCaptionCue | null {
  if (!hasValidSceneTimeline(scenes)) return null;
  const posMs = normalizePositionMs(positionSeconds);
  if (posMs === null) return null;

  let elapsedMs = 0;
  for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
    const scene = scenes[sceneIndex]!;
    const durMs = toRoundedMs(scene.duration);
    if (durMs === null || durMs <= 0) return null;
    const cues = sceneCaptionCues(scene);
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const cue = cues[cueIndex]!;
      const localStartMs = toRoundedMs(cue.start);
      const localEndMs = toRoundedMs(cue.end);
      if (
        localStartMs === null ||
        localEndMs === null ||
        localStartMs < 0 ||
        localEndMs <= localStartMs
      ) {
        continue;
      }
      const absStartMs = elapsedMs + localStartMs;
      const absEndMs = elapsedMs + localEndMs;
      if (posMs >= absStartMs && posMs < absEndMs) {
        return {
          key: `${sceneIndex}:${cueIndex}`,
          sceneIndex,
          cueIndex,
          start: absStartMs / 1000,
          end: absEndMs / 1000,
          text: typeof cue.text === "string" ? cue.text : "",
        };
      }
    }
    elapsedMs += durMs;
  }
  return null;
}

export function buildCaptionReviewSummary(
  scenes: SavedRenderScene[],
  burnedIn: boolean,
): CaptionReviewSummary {
  const captionSource: CaptionSourceKind = burnedIn ? "burned-in" : "srt-only";
  const timelineValid = hasValidSceneTimeline(scenes);
  let totalCues = 0;
  let timedCueCount = 0;
  let fallbackCueCount = 0;
  let unavailableTimingCount = 0;
  const hints: CaptionReadabilityItem[] = [];

  let elapsedMs = 0;
  for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
    const scene = scenes[sceneIndex]!;
    const durMs = toRoundedMs(scene?.duration);
    const hasTimed =
      Array.isArray(scene?.captionCues) && scene.captionCues.length > 0;
    const cues = sceneCaptionCues(scene);

    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const cue = cues[cueIndex]!;
      totalCues += 1;
      if (hasTimed) timedCueCount += 1;
      else fallbackCueCount += 1;

      const localStartMs = toRoundedMs(cue.start);
      const localEndMs = toRoundedMs(cue.end);
      if (
        !timelineValid ||
        durMs === null ||
        localStartMs === null ||
        localEndMs === null ||
        localStartMs < 0 ||
        localEndMs <= localStartMs
      ) {
        unavailableTimingCount += 1;
        continue;
      }

      const safeCue: CaptionCue = {
        start: localStartMs / 1000,
        end: localEndMs / 1000,
        text: typeof cue.text === "string" ? cue.text : "",
      };
      const result = captionReadabilityHint(safeCue);
      if (result.warning) {
        hints.push({
          key: `${sceneIndex}:${cueIndex}`,
          sceneIndex,
          cueIndex,
          start: (elapsedMs + localStartMs) / 1000,
          end: (elapsedMs + localEndMs) / 1000,
          text: safeCue.text,
          chars: result.chars,
          durationSeconds: result.durationSeconds,
          charsPerSecond: result.charsPerSecond,
          warning: result.warning,
          captionSource,
        });
      }
    }
    if (durMs !== null && durMs > 0) {
      elapsedMs += durMs;
    }
  }

  return {
    timelineValid,
    totalScenes: Array.isArray(scenes) ? scenes.length : 0,
    totalCues,
    timedCueCount,
    fallbackCueCount,
    unavailableTimingCount,
    captionSource,
    hints,
  };
}
