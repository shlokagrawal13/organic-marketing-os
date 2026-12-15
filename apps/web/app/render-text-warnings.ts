import {
  sceneCaptionCues,
  type CaptionCue,
} from "../../../packages/core/captions";
import { hasCjkVariationSequence } from "../../../packages/core/render-cjk";

type RenderTextScene = {
  duration: number;
  onScreenText?: string;
  caption?: string;
  captionCues?: CaptionCue[];
};

// Scene positions match the editor even after a reorder. Never rewrite draft text.
export function unsupportedRenderFields(
  scenes: readonly RenderTextScene[],
  burnCaptions: boolean,
) {
  const fields: string[] = [];
  scenes.forEach((scene, index) => {
    const label = `Scene ${index + 1}`;
    if (hasCjkVariationSequence(scene.onScreenText ?? ""))
      fields.push(`${label} · On-screen text`);
    if (!burnCaptions) return;
    const cues = sceneCaptionCues({ ...scene, caption: scene.caption ?? "" });
    cues.forEach((cue, position) => {
      if (hasCjkVariationSequence(cue.text)) {
        fields.push(
          scene.captionCues?.length
            ? `${label} · Caption cue ${position + 1}`
            : `${label} · Caption`,
        );
      }
    });
  });
  return fields;
}
