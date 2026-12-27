import { sceneCaptionCues } from "./captions";
import {
  hasIndicOutlineText,
  sha256,
  type RenderOptions,
  type Scene,
} from "./media";

type RenderSegmentCacheInput = {
  scene: Scene;
  options: RenderOptions;
  fontHashes: string[];
  shapingRuntime?: string;
  width: number;
  height: number;
  overlays: readonly { text: string }[];
  visual?: { sha256: string; kind: string };
  audioSha?: string;
};

// Preserve the existing serialized cache identity while making its text and
// selector boundaries independently verifiable before variation rendering.
export function renderSegmentCacheKey(input: RenderSegmentCacheInput) {
  const {
    scene,
    options,
    fontHashes,
    shapingRuntime,
    width,
    height,
    overlays,
    visual,
    audioSha,
  } = input;
  const hasOutline = overlays.some((overlay) =>
    hasIndicOutlineText(overlay.text),
  );
  return sha256(
    JSON.stringify({
      version: "mos-render-10-joiner-controls",
      fonts: fontHashes,
      shapingRuntime: hasOutline ? shapingRuntime : undefined,
      width,
      height,
      background: options.background,
      textPlacement: overlays.length ? options.textPlacement : undefined,
      textBackdrop: overlays.length ? "black-0.85-v1" : undefined,
      captions: options.captions ? sceneCaptionCues(scene) : [],
      cjkLanguage: hasOutline ? options.cjkLanguage : undefined,
      text: scene.onScreenText,
      duration: scene.duration,
      transition: scene.transition.toLowerCase().trim(),
      visual: visual?.sha256 || null,
      visualFit: visual ? scene.visualFit || "contain" : null,
      cameraMotion:
        visual?.kind === "IMAGE" ? scene.cameraMotion || "static" : null,
      audio: audioSha || null,
      ...(scene.audioMuted ? { audioMuted: true } : {}),
      ...(scene.audioVolume !== undefined && scene.audioVolume !== 1
        ? { audioVolume: scene.audioVolume }
        : {}),
      ...(scene.audioStartOffset !== undefined && scene.audioStartOffset > 0
        ? { audioStartOffset: scene.audioStartOffset }
        : {}),
    }),
  );
}
