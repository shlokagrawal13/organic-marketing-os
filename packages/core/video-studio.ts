import {
  captionCueSchema,
  captionTimingError,
  MAX_CAPTION_CUES,
  sceneCaptionCues,
  sceneTimeline,
  type CaptionCue,
} from "./captions";

export const MIN_SCENE_DURATION = 1;
export const MAX_SCENE_DURATION = 60;
export const MAX_RENDER_SCENES = 12;
export const MAX_DRAFT_SCENES = 30;
export const MAX_RENDER_TOTAL_SECONDS = 180;
export const SUPPORTED_TRANSITIONS = ["cut", "fade"] as const;
export type SupportedTransition = (typeof SUPPORTED_TRANSITIONS)[number];

export type StudioScene = {
  id: string;
  purpose: string;
  duration: number;
  voiceover: string;
  visual: string;
  visualFit?: "contain" | "cover";
  cameraMotion?: "static" | "slow-zoom";
  onScreenText: string;
  caption: string;
  captionCues?: CaptionCue[];
  transition: string;
  music: string;
  sfx: string;
  cta: string;
  visualAssetId?: string | null;
  audioAssetId?: string | null;
  audioVolume?: number;
  audioMuted?: boolean;
  audioStartOffset?: number;
};

export type DurationDraftParse =
  | { ok: true; value: number; ms: number; reason: null }
  | {
      ok: false;
      value: number;
      ms: null;
      reason: "blank" | "invalid" | "min" | "max" | "precision";
      message: string;
    };

const DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;

export function roundMs(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

export function clampSceneDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return MIN_SCENE_DURATION;
  return roundMs(
    Math.min(MAX_SCENE_DURATION, Math.max(MIN_SCENE_DURATION, seconds)),
  );
}

/**
 * Shared duration parser preventing blank-to-0 coercion and enforcing
 * 1..60s with millisecond (0.001s) precision across numeric and timeline edits.
 */
export function parseSceneDurationDraft(
  raw: string,
  badInput = false,
): DurationDraftParse {
  if (badInput) {
    return {
      ok: false,
      value: Number.NaN,
      ms: null,
      reason: "invalid",
      message: "Enter a numeric scene duration between 1 and 60 seconds.",
    };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      value: Number.NaN,
      ms: null,
      reason: "blank",
      message: "Scene duration is required (1–60 seconds).",
    };
  }
  if (!DECIMAL_RE.test(trimmed)) {
    return {
      ok: false,
      value: Number.NaN,
      ms: null,
      reason: "invalid",
      message: "Scene duration must be a valid number (1–60 seconds).",
    };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return {
      ok: false,
      value: Number.NaN,
      ms: null,
      reason: "invalid",
      message: "Scene duration must be a valid finite number.",
    };
  }
  if (value < MIN_SCENE_DURATION) {
    return {
      ok: false,
      value,
      ms: null,
      reason: "min",
      message: `Scene duration must be at least ${MIN_SCENE_DURATION} second.`,
    };
  }
  if (value > MAX_SCENE_DURATION) {
    return {
      ok: false,
      value,
      ms: null,
      reason: "max",
      message: `Scene duration cannot exceed ${MAX_SCENE_DURATION} seconds.`,
    };
  }
  const unsigned = trimmed.replace(/^[+-]/, "");
  const [whole, frac = ""] = unsigned.split(".");
  const significantFrac = frac.replace(/0+$/, "");
  if (significantFrac.length > 3) {
    return {
      ok: false,
      value,
      ms: null,
      reason: "precision",
      message: "Use at most 3 decimal places (0.001s) for scene duration.",
    };
  }
  const ms = Number(whole) * 1000 + Number(significantFrac.padEnd(3, "0"));
  return { ok: true, value: ms / 1000, ms, reason: null };
}

export function normalizeTransition(
  raw: string | undefined,
): SupportedTransition {
  const norm = (raw ?? "").trim().toLowerCase();
  return norm === "fade" ? "fade" : "cut";
}

export function isSupportedTransitionValue(raw: string | undefined): boolean {
  const norm = (raw ?? "").trim().toLowerCase();
  return norm === "" || norm === "cut" || norm === "fade";
}

export function totalScenesDuration(
  scenes: ReadonlyArray<{ duration: number }>,
): number {
  let totalMs = 0;
  for (const scene of scenes) {
    if (typeof scene.duration === "number" && Number.isFinite(scene.duration)) {
      totalMs += Math.round(scene.duration * 1000);
    }
  }
  return totalMs / 1000;
}

export function hasInvalidSceneDuration(
  scenes: ReadonlyArray<{ duration: number }>,
): boolean {
  return scenes.some(
    (scene) =>
      typeof scene.duration !== "number" ||
      !Number.isFinite(scene.duration) ||
      scene.duration < MIN_SCENE_DURATION ||
      scene.duration > MAX_SCENE_DURATION,
  );
}

/**
 * Computes downstream start-time shifts, cue overflows, and audio trim/pad
 * impact when changing a scene's duration. Never trims or drops cues.
 */
export function describeDurationImpact(
  scenes: ReadonlyArray<StudioScene>,
  sceneIndex: number,
  nextDuration: number,
  audioAssetDuration?: number | null,
): {
  valid: boolean;
  deltaSeconds: number;
  nextTotalSeconds: number;
  exceedsRenderLimit: boolean;
  affectedFollowingScenes: number;
  overflowingCueIndexes: number[];
  audioImpact: "none" | "muted" | "trimmed" | "padded" | "exact" | "unknown";
  summary: string;
} {
  const scene = scenes[sceneIndex];
  if (
    !scene ||
    !Number.isFinite(nextDuration) ||
    nextDuration < MIN_SCENE_DURATION ||
    nextDuration > MAX_SCENE_DURATION
  ) {
    return {
      valid: false,
      deltaSeconds: 0,
      nextTotalSeconds: totalScenesDuration(scenes),
      exceedsRenderLimit: false,
      affectedFollowingScenes: 0,
      overflowingCueIndexes: [],
      audioImpact: "none",
      summary:
        "Enter a duration between 1 and 60 seconds to see timing impact.",
    };
  }
  const currentDuration =
    Number.isFinite(scene.duration) && scene.duration > 0 ? scene.duration : 0;
  const deltaSeconds = roundMs(nextDuration - currentDuration);
  const nextTotalSeconds = roundMs(
    totalScenesDuration(scenes) - currentDuration + nextDuration,
  );
  const exceedsRenderLimit = nextTotalSeconds > MAX_RENDER_TOTAL_SECONDS;
  const affectedFollowingScenes = Math.max(0, scenes.length - 1 - sceneIndex);
  const overflowingCueIndexes: number[] = [];
  for (const [idx, cue] of (scene.captionCues ?? []).entries()) {
    if (Number.isFinite(cue.end) && cue.end > nextDuration + 1e-8) {
      overflowingCueIndexes.push(idx + 1);
    }
  }
  let audioImpact:
    "none" | "muted" | "trimmed" | "padded" | "exact" | "unknown" = "none";
  if (scene.audioAssetId) {
    if (scene.audioMuted) {
      audioImpact = "muted";
    } else if (
      typeof audioAssetDuration === "number" &&
      Number.isFinite(audioAssetDuration)
    ) {
      const effectiveAudio = Math.max(
        0,
        audioAssetDuration - (scene.audioStartOffset ?? 0),
      );
      if (Math.abs(effectiveAudio - nextDuration) <= 0.05) {
        audioImpact = "exact";
      } else if (effectiveAudio > nextDuration) {
        audioImpact = "trimmed";
      } else {
        audioImpact = "padded";
      }
    } else {
      audioImpact = "unknown";
    }
  }

  const parts: string[] = [];
  if (deltaSeconds !== 0) {
    parts.push(
      `Total runtime ${deltaSeconds > 0 ? "+" : ""}${deltaSeconds}s → ${nextTotalSeconds}s`,
    );
  }
  if (affectedFollowingScenes > 0 && deltaSeconds !== 0) {
    parts.push(
      `shifts ${affectedFollowingScenes} later ${affectedFollowingScenes === 1 ? "scene" : "scenes"}`,
    );
  }
  if (exceedsRenderLimit) {
    parts.push(`exceeds ${MAX_RENDER_TOTAL_SECONDS}s render limit`);
  }
  if (overflowingCueIndexes.length > 0) {
    parts.push(
      `cue${overflowingCueIndexes.length === 1 ? "" : "s"} ${overflowingCueIndexes.join(", ")} extend beyond ${nextDuration}s — adjust cues before saving`,
    );
  }
  if (audioImpact === "trimmed") {
    parts.push("narration audio trims at scene end");
  } else if (audioImpact === "padded") {
    parts.push("silence pads narration to scene end");
  }
  return {
    valid: true,
    deltaSeconds,
    nextTotalSeconds,
    exceedsRenderLimit,
    affectedFollowingScenes,
    overflowingCueIndexes,
    audioImpact,
    summary: parts.length ? parts.join(" · ") : "No downstream timing shifts.",
  };
}

export function createBlankScene(id: string): StudioScene {
  return {
    id,
    purpose: "",
    duration: 5,
    voiceover: "",
    visual: "",
    visualFit: "contain",
    cameraMotion: "static",
    onScreenText: "",
    caption: "",
    captionCues: [],
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
    visualAssetId: null,
    audioAssetId: null,
  };
}

/**
 * Deep-clones a scene with an independent ID and independent nested caption cue
 * objects so edits on a duplicate never mutate the source scene.
 */
export function duplicateSceneDeep<T extends StudioScene>(
  scene: T,
  newId: string,
): T {
  const clonedCues = (scene.captionCues ?? []).map((cue) => ({
    start: cue.start,
    end: cue.end,
    text: cue.text,
  }));
  return {
    ...scene,
    id: newId,
    purpose: scene.purpose ? `${scene.purpose} copy` : "Scene copy",
    visualFit: scene.visualFit || "contain",
    cameraMotion: scene.cameraMotion || "static",
    captionCues: clonedCues,
    visualAssetId: scene.visualAssetId ?? null,
    audioAssetId: scene.audioAssetId ?? null,
  };
}

export function shiftCaptionCues(
  cues: ReadonlyArray<CaptionCue>,
  deltaSeconds: number,
  sceneDuration: number,
): { ok: true; nextCues: CaptionCue[] } | { ok: false; error: string } {
  if (
    !Number.isFinite(sceneDuration) ||
    sceneDuration < MIN_SCENE_DURATION ||
    sceneDuration > MAX_SCENE_DURATION
  )
    return {
      ok: false,
      error: "Fix the scene duration before shifting captions.",
    };
  if (
    !cues.length ||
    cues.length > MAX_CAPTION_CUES ||
    cues.some((cue) => !captionCueSchema.safeParse(cue).success) ||
    captionTimingError({
      duration: sceneDuration,
      caption: "",
      captionCues: [...cues],
    })
  )
    return {
      ok: false,
      error:
        "Fix the caption text, timing and overlaps before shifting. No cues were changed.",
    };
  if (!Number.isFinite(deltaSeconds) || Math.round(deltaSeconds * 1000) === 0) {
    return {
      ok: false,
      error: "Enter a non-zero shift in seconds (for example 0.5 or -0.25).",
    };
  }
  const deltaMs = Math.round(deltaSeconds * 1000);
  if (Math.abs(deltaSeconds * 1000 - deltaMs) >= 1e-8) {
    return {
      ok: false,
      error: "Shift supports at most 3 decimal places (0.001s).",
    };
  }
  const durationMs = Math.floor(sceneDuration * 1000 + 1e-8);
  const nextCues: CaptionCue[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i]!;
    const startMs = Math.round(cue.start * 1000) + deltaMs;
    const endMs = Math.round(cue.end * 1000) + deltaMs;
    if (startMs < 0) {
      return {
        ok: false,
        error: `Cue ${i + 1} would start before 0s. No cues were changed or dropped.`,
      };
    }
    if (endMs > durationMs) {
      return {
        ok: false,
        error: `Cue ${i + 1} would end past ${sceneDuration}s. Increase scene duration or reduce the shift.`,
      };
    }
    if (endMs <= startMs) {
      return {
        ok: false,
        error: `Cue ${i + 1} timing is invalid. Fix it before shifting.`,
      };
    }
    nextCues.push({
      start: startMs / 1000,
      end: endMs / 1000,
      text: cue.text,
    });
  }
  return { ok: true, nextCues };
}

/**
 * Estimates whether a caption cue may wrap to multiple lines or read quickly.
 * Clearly approximate (actual glyph wrap depends on configured render fonts).
 */
export function captionReadabilityHint(cue: CaptionCue): {
  chars: number;
  durationSeconds: number;
  charsPerSecond: number;
  warning: string | null;
} {
  const chars = Array.from(cue.text.trim()).length;
  const durationSeconds =
    Number.isFinite(cue.start) &&
    Number.isFinite(cue.end) &&
    cue.end > cue.start
      ? roundMs(cue.end - cue.start)
      : 0;
  const charsPerSecond =
    durationSeconds > 0 ? Math.round((chars / durationSeconds) * 10) / 10 : 0;
  if (chars > 84 && durationSeconds > 0 && charsPerSecond > 20) {
    return {
      chars,
      durationSeconds,
      charsPerSecond,
      warning: `Long cue (${chars} chars, ~${charsPerSecond} chars/s) — may wrap onto 3+ lines and read quickly.`,
    };
  }
  if (chars > 84) {
    return {
      chars,
      durationSeconds,
      charsPerSecond,
      warning: `Long cue (${chars} chars) — likely wraps onto multiple lines; verify in the rendered video.`,
    };
  }
  if (durationSeconds > 0 && charsPerSecond > 22) {
    return {
      chars,
      durationSeconds,
      charsPerSecond,
      warning: `Fast reading pace (~${charsPerSecond} chars/s) — consider extending cue duration or splitting.`,
    };
  }
  return { chars, durationSeconds, charsPerSecond, warning: null };
}

function snapPreviewBoundary(seconds: number) {
  const nearest = roundMs(seconds);
  return Math.abs(nearest - seconds) < 1e-10 ? nearest : seconds;
}

export function activeSceneAtPlayhead<T extends { duration: number }>(
  scenes: T[],
  playheadSeconds: number,
) {
  const entries = sceneTimeline(scenes);
  if (!entries.length) return null;
  const total = entries[entries.length - 1]!.end;
  const clamped = Math.max(0, Math.min(playheadSeconds, total));
  // At exact end of the video, keep the final scene active for frame review.
  if (clamped >= total) {
    const last = entries[entries.length - 1]!;
    return { ...last, localTime: Math.max(0, last.scene.duration) };
  }
  // Snap only floating-point noise around millisecond boundaries. A frame
  // just before a cue or cut still belongs to the previous interval.
  const position = snapPreviewBoundary(clamped);
  const hit =
    entries.find((entry) => position < snapPreviewBoundary(entry.end)) ??
    entries[entries.length - 1]!;
  return {
    ...hit,
    localTime: Math.max(0, snapPreviewBoundary(position - hit.start)),
  };
}

export function activeCueForScene(scene: StudioScene, localTime: number) {
  const cues = sceneCaptionCues({
    duration: scene.duration,
    caption: scene.caption ?? "",
    captionCues: scene.captionCues,
  });
  // Review the last frame at the endpoint, including any deliberate silence.
  return (
    cues.find(
      (cue) =>
        localTime >= cue.start &&
        (localTime < cue.end ||
          (localTime === scene.duration && cue.end === scene.duration)),
    ) ?? null
  );
}

export type FieldDiff = {
  field: string;
  label: string;
  before: string;
  after: string;
};

export type SceneDiffEntry = {
  id: string;
  status: "unchanged" | "changed" | "added" | "removed" | "reordered";
  oldIndex: number | null;
  newIndex: number | null;
  changedFields: string[];
};

export type DraftVersionDiff = {
  fieldDiffs: FieldDiff[];
  sceneDiffs: SceneDiffEntry[];
  totalChanges: number;
};

const COMPARED_FIELDS: Array<[string, string]> = [
  ["title", "Title"],
  ["platform", "Platform"],
  ["format", "Format"],
  ["hook", "Hook"],
  ["body", "Body / script"],
  ["cta", "Call to action"],
  ["campaignId", "Campaign"],
  ["plannedAt", "Planned date"],
];

const COMPARED_SCENE_FIELDS = [
  "purpose",
  "duration",
  "voiceover",
  "visual",
  "visualFit",
  "cameraMotion",
  "onScreenText",
  "caption",
  "captionCues",
  "transition",
  "music",
  "sfx",
  "cta",
  "visualAssetId",
  "audioAssetId",
  "audioVolume",
  "audioMuted",
  "audioStartOffset",
] as const;

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/**
 * Compares a historical persisted snapshot against the current saved revision.
 */
export function diffContentSnapshots(
  older: Record<string, unknown>,
  newer: Record<string, unknown>,
): DraftVersionDiff {
  const fieldDiffs: FieldDiff[] = [];
  for (const [field, label] of COMPARED_FIELDS) {
    const a = older[field] ?? null;
    const b = newer[field] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      fieldDiffs.push({
        field,
        label,
        before: displayValue(a),
        after: displayValue(b),
      });
    }
  }
  const olderScenes = Array.isArray(older.scenes)
    ? (older.scenes as StudioScene[])
    : [];
  const newerScenes = Array.isArray(newer.scenes)
    ? (newer.scenes as StudioScene[])
    : [];
  const oldById = new Map(
    olderScenes.map((s, idx) => [s.id, { scene: s, idx }]),
  );
  const newById = new Map(
    newerScenes.map((s, idx) => [s.id, { scene: s, idx }]),
  );
  const sceneDiffs: SceneDiffEntry[] = [];
  for (const [id, { scene: next, idx: newIndex }] of newById.entries()) {
    const prevEntry = oldById.get(id);
    if (!prevEntry) {
      sceneDiffs.push({
        id,
        status: "added",
        oldIndex: null,
        newIndex,
        changedFields: [],
      });
      continue;
    }
    const changedFields: string[] = [];
    for (const key of COMPARED_SCENE_FIELDS) {
      if (
        JSON.stringify(
          (prevEntry.scene as Record<string, unknown>)[key] ?? null,
        ) !== JSON.stringify((next as Record<string, unknown>)[key] ?? null)
      ) {
        changedFields.push(key);
      }
    }
    const moved = prevEntry.idx !== newIndex;
    sceneDiffs.push({
      id,
      status: changedFields.length
        ? "changed"
        : moved
          ? "reordered"
          : "unchanged",
      oldIndex: prevEntry.idx,
      newIndex,
      changedFields,
    });
  }
  for (const [id, { idx: oldIndex }] of oldById.entries()) {
    if (!newById.has(id)) {
      sceneDiffs.push({
        id,
        status: "removed",
        oldIndex,
        newIndex: null,
        changedFields: [],
      });
    }
  }
  const totalChanges =
    fieldDiffs.length +
    sceneDiffs.filter((entry) => entry.status !== "unchanged").length;
  return { fieldDiffs, sceneDiffs, totalChanges };
}

/**
 * Canonical content signature for detecting local edits to a scene between
 * submitting a rewrite request and reviewing/applying its output.
 */
export function sceneContentSignature(scene: Partial<StudioScene>): string {
  const cues = Array.isArray(scene.captionCues)
    ? scene.captionCues.map((cue) => ({
        start: Number.isFinite(cue?.start) ? cue.start : "NaN",
        end: Number.isFinite(cue?.end) ? cue.end : "NaN",
        text: typeof cue?.text === "string" ? cue.text : "",
      }))
    : [];
  return JSON.stringify({
    id: scene.id ?? "",
    purpose: scene.purpose ?? "",
    duration: Number.isFinite(scene.duration) ? scene.duration : "NaN",
    voiceover: scene.voiceover ?? "",
    visual: scene.visual ?? "",
    visualFit: scene.visualFit ?? "contain",
    cameraMotion: scene.cameraMotion ?? "static",
    onScreenText: scene.onScreenText ?? "",
    caption: scene.caption ?? "",
    captionCues: cues,
    transition: scene.transition ?? "",
    music: scene.music ?? "",
    sfx: scene.sfx ?? "",
    cta: scene.cta ?? "",
    visualAssetId: scene.visualAssetId ?? null,
    audioAssetId: scene.audioAssetId ?? null,
    audioVolume: scene.audioVolume ?? null,
    audioMuted: Boolean(scene.audioMuted),
    audioStartOffset: scene.audioStartOffset ?? null,
  });
}

/**
 * Exact binding key for ASR transcript review proposals. Paired with a
 * monotonic render-time epoch counter so A -> B -> A transitions can never
 * resurrect stale confirmation.
 */
export function asrSourceKey(input: {
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  audioAssetId: string | null;
  sceneDuration: number;
  voiceoverScript: string;
  contentRevision: number;
}): string {
  return JSON.stringify([
    input.workspaceScope,
    input.contentScopeKey,
    input.sceneId,
    input.audioAssetId ?? null,
    Number.isFinite(input.sceneDuration) ? input.sceneDuration : "NaN",
    input.voiceoverScript,
    input.contentRevision,
  ]);
}

export type ValidatedSceneSuggestion = {
  purpose: string;
  duration: number;
  voiceover: string;
  visual: string;
  onScreenText: string;
  caption: string;
  transition: string;
  music: string;
  sfx: string;
  cta: string;
};

/**
 * Strictly validates only the rewriteable text/timing fields of a scene AI
 * output against sceneSchema bounds. Rejects malformed types/durations and
 * intentionally drops IDs, asset references, motion/fit, audio settings, and
 * captionCues so untrusted output can never overwrite preserved fields.
 */
export function validateSceneSuggestionOutput(
  output: unknown,
): { ok: true; data: ValidatedSceneSuggestion } | { ok: false; error: string } {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return {
      ok: false,
      error: "Scene rewrite output is missing or malformed.",
    };
  }
  const obj = output as Record<string, unknown>;
  const duration = obj.duration;
  if (
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration < MIN_SCENE_DURATION ||
    duration > MAX_SCENE_DURATION ||
    Math.abs(duration * 1000 - Math.round(duration * 1000)) >= 1e-8
  ) {
    return {
      ok: false,
      error: `Scene rewrite returned an invalid duration (must be ${MIN_SCENE_DURATION}–${MAX_SCENE_DURATION}s with up to 3 decimal places).`,
    };
  }
  const strField = (
    key: Exclude<keyof ValidatedSceneSuggestion, "duration">,
    maxLen: number,
  ): string | null => {
    const val = obj[key];
    if (typeof val !== "string" || val.length > maxLen) return null;
    return val;
  };
  const purpose = strField("purpose", 1000);
  const voiceover = strField("voiceover", 2000);
  const visual = strField("visual", 2000);
  const onScreenText = strField("onScreenText", 500);
  const caption = strField("caption", 2000);
  const transition = strField("transition", 200);
  const music = strField("music", 300);
  const sfx = strField("sfx", 300);
  const cta = strField("cta", 500);
  if (
    purpose === null ||
    voiceover === null ||
    visual === null ||
    onScreenText === null ||
    caption === null ||
    transition === null ||
    music === null ||
    sfx === null ||
    cta === null
  ) {
    return {
      ok: false,
      error:
        "Scene rewrite returned invalid text fields or exceeded length limits.",
    };
  }
  return {
    ok: true,
    data: {
      purpose,
      duration,
      voiceover,
      visual,
      onScreenText,
      caption,
      transition,
      music,
      sfx,
      cta,
    },
  };
}
