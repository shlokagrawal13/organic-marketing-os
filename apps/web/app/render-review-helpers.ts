import {
  sceneCaptionCues,
  sceneTimeline,
  type CaptionCue,
} from "../../../packages/core/captions";

export type SavedRenderScene = {
  duration: number;
  purpose: string;
  caption: string;
  captionCues?: CaptionCue[];
};

export type RenderReviewMatch = {
  kind: "scene" | "caption";
  sceneIndex: number;
  cueIndex: number | null;
  start: number;
  end: number;
  label: string;
  text: string;
};

export const MAX_PREVIEW_RETRIES = 5;

export function normalizeSearchText(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase();
}

export function isValidVideoDuration(duration: number | undefined): boolean {
  return (
    typeof duration === "number" && Number.isFinite(duration) && duration > 0
  );
}

export function clampSeekSeconds(
  seconds: number,
  duration: number | undefined,
): number | null {
  if (!Number.isFinite(seconds) || !isValidVideoDuration(duration)) {
    return null;
  }
  return Math.min(Math.max(0, seconds), duration!);
}

export function stepMatchIndex(
  currentIndex: number,
  totalMatches: number,
  direction: 1 | -1,
): number {
  if (!Number.isInteger(totalMatches) || totalMatches <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= totalMatches) {
    return direction === 1 ? 0 : totalMatches - 1;
  }
  return (currentIndex + direction + totalMatches) % totalMatches;
}

export function buildRenderReviewMatches(
  scenes: SavedRenderScene[],
  rawQuery: string,
): RenderReviewMatch[] {
  const needle = normalizeSearchText(rawQuery.trim());
  if (!needle) return [];

  const matches: RenderReviewMatch[] = [];
  for (const { index, scene, start, end } of sceneTimeline(scenes)) {
    const rawPurpose = typeof scene.purpose === "string" ? scene.purpose : "";
    if (normalizeSearchText(rawPurpose).includes(needle)) {
      matches.push({
        kind: "scene",
        sceneIndex: index,
        cueIndex: null,
        start,
        end,
        label: `Scene ${index + 1}`,
        text: rawPurpose,
      });
    }
    const cues = sceneCaptionCues(scene);
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const cue = cues[cueIndex];
      const cueText = typeof cue.text === "string" ? cue.text : "";
      if (normalizeSearchText(cueText).includes(needle)) {
        matches.push({
          kind: "caption",
          sceneIndex: index,
          cueIndex,
          start: start + cue.start,
          end: start + cue.end,
          label: `Scene ${index + 1} caption ${cueIndex + 1}`,
          text: cueText,
        });
      }
    }
  }
  return matches;
}

export function filterTimelineForSearch(
  scenes: SavedRenderScene[],
  rawQuery: string,
): Array<{
  index: number;
  scene: SavedRenderScene;
  start: number;
  end: number;
  sceneMatched: boolean;
  matchedCueIndexes: number[];
}> {
  const timeline = sceneTimeline(scenes);
  const needle = normalizeSearchText(rawQuery.trim());
  if (!needle) {
    return timeline.map((entry) => ({
      ...entry,
      sceneMatched: false,
      matchedCueIndexes: sceneCaptionCues(entry.scene).map((_, i) => i),
    }));
  }

  const results = [];
  for (const entry of timeline) {
    const rawPurpose =
      typeof entry.scene.purpose === "string" ? entry.scene.purpose : "";
    const sceneMatched = normalizeSearchText(rawPurpose).includes(needle);
    const cues = sceneCaptionCues(entry.scene);
    const matchedCueIndexes: number[] = [];
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex += 1) {
      const cueText =
        typeof cues[cueIndex].text === "string" ? cues[cueIndex].text : "";
      if (normalizeSearchText(cueText).includes(needle)) {
        matchedCueIndexes.push(cueIndex);
      }
    }
    if (sceneMatched || matchedCueIndexes.length > 0) {
      results.push({
        ...entry,
        sceneMatched,
        matchedCueIndexes,
      });
    }
  }
  return results;
}
