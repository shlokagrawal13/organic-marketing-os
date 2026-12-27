import { sceneCaptionCues } from "./captions";
import { renderDimensions } from "./render-presets";
import {
  isSupportedTransitionValue,
  MAX_RENDER_SCENES,
  MAX_RENDER_TOTAL_SECONDS,
  totalScenesDuration,
  type StudioScene,
} from "./video-studio";

export type EditorCheckBasis = "MEASURED" | "HEURISTIC" | "UNAVAILABLE_AI";
export type EditorCheckStatus = "pass" | "warning" | "block" | "unavailable";

export type EditorCheckAction =
  | { label: string; kind: "select-scene"; sceneId: string }
  | { label: string; kind: "open-captions"; sceneId: string }
  | { label: string; kind: "open-assets"; sceneId: string }
  | { label: string; kind: "open-render" }
  | { label: string; kind: "focus-cta" }
  | { label: string; kind: "focus-hook" };

export type EditorCheckItem = {
  id:
    | "hook-strength"
    | "scene-length"
    | "pacing"
    | "visual-quality"
    | "caption-timing"
    | "voice-energy"
    | "product-timing"
    | "cta"
    | "transitions"
    | "audio-balance";
  label: string;
  basis: EditorCheckBasis;
  status: EditorCheckStatus;
  evidence: string;
  limitation: string;
  action?: EditorCheckAction;
};

export type AssetSummaryForChecks = {
  id: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO" | string;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  name?: string;
};

export type EditorChecksInput = {
  hook: string;
  cta: string;
  scenes: ReadonlyArray<StudioScene>;
  assetsById: ReadonlyMap<string, AssetSummaryForChecks>;
  renderOptions: {
    aspect: string;
    resolution: string;
    captions: boolean;
    musicAssetId: string | null;
    musicVolume: number;
  };
};

/**
 * Evaluates all 10 MASTER_SPEC Section 31 AI Video Editor dimensions honestly.
 * Distinguishes MEASURED invariants, HEURISTIC checks, and UNAVAILABLE_AI signals.
 * Never invents numeric scores or claims semantic video understanding from filenames.
 */
export function evaluateVideoEditorChecks(
  input: EditorChecksInput,
): EditorCheckItem[] {
  const { hook, cta, scenes, assetsById, renderOptions } = input;
  const totalSeconds = totalScenesDuration(scenes);
  const firstScene = scenes[0];
  const lastScene = scenes[scenes.length - 1];
  const [targetW, targetH] = renderDimensions(renderOptions);

  // 1. Hook strength (HEURISTIC)
  const hookText = hook.trim() || firstScene?.onScreenText?.trim() || "";
  const hookWords = hookText ? hookText.split(/\s+/).length : 0;
  const openingLong = firstScene && firstScene.duration > 6;
  const hookCheck: EditorCheckItem = !hookText
    ? {
        id: "hook-strength",
        label: "Hook strength",
        basis: "HEURISTIC",
        status: "warning",
        evidence: "No hook or opening on-screen text is set yet.",
        limitation:
          "Heuristic presence/length check only; viewer retention cannot be predicted before publishing.",
        action: { label: "Edit hook", kind: "focus-hook" },
      }
    : openingLong
      ? {
          id: "hook-strength",
          label: "Hook strength",
          basis: "HEURISTIC",
          status: "warning",
          evidence: `Hook has ${hookWords} words, but Scene 1 runs ${firstScene.duration}s (>6s opening).`,
          limitation:
            "Heuristic timing check only; real audience drop-off requires post-publish analytics.",
          action: {
            label: "Inspect Scene 1",
            kind: "select-scene",
            sceneId: firstScene.id,
          },
        }
      : {
          id: "hook-strength",
          label: "Hook strength",
          basis: "HEURISTIC",
          status: "pass",
          evidence: `Hook text present (${hookWords} words)${firstScene ? `, opening scene ${firstScene.duration}s` : ""}.`,
          limitation:
            "Heuristic presence/length check only; not a semantic hook quality score.",
          action: { label: "Edit hook", kind: "focus-hook" },
        };

  // 2. Scene length (MEASURED)
  const invalidScene = scenes.find(
    (s) => !Number.isFinite(s.duration) || s.duration < 1 || s.duration > 60,
  );
  const longScene = scenes.find(
    (s) => Number.isFinite(s.duration) && s.duration > 15,
  );
  const sceneLengthCheck: EditorCheckItem = !scenes.length
    ? {
        id: "scene-length",
        label: "Scene length",
        basis: "MEASURED",
        status: "block",
        evidence: "0 scenes defined.",
        limitation: "At least 1 scene is required to render.",
      }
    : invalidScene
      ? {
          id: "scene-length",
          label: "Scene length",
          basis: "MEASURED",
          status: "block",
          evidence: `Scene ${scenes.indexOf(invalidScene) + 1} duration is outside 1–60 seconds.`,
          limitation: "Measured directly from draft duration fields.",
          action: {
            label: `Fix Scene ${scenes.indexOf(invalidScene) + 1}`,
            kind: "select-scene",
            sceneId: invalidScene.id,
          },
        }
      : totalSeconds > MAX_RENDER_TOTAL_SECONDS ||
          scenes.length > MAX_RENDER_SCENES
        ? {
            id: "scene-length",
            label: "Scene length",
            basis: "MEASURED",
            status: "block",
            evidence: `${scenes.length} scenes / ${totalSeconds}s exceeds render limits (${MAX_RENDER_SCENES} scenes, ${MAX_RENDER_TOTAL_SECONDS}s).`,
            limitation: "Measured directly against render worker limits.",
          }
        : longScene
          ? {
              id: "scene-length",
              label: "Scene length",
              basis: "HEURISTIC",
              status: "warning",
              evidence: `Scene ${scenes.indexOf(longScene) + 1} lasts ${longScene.duration}s (>15s single shot); total ${totalSeconds}s.`,
              limitation: "Long-form shots can be intentional; check pacing.",
              action: {
                label: `Inspect Scene ${scenes.indexOf(longScene) + 1}`,
                kind: "select-scene",
                sceneId: longScene.id,
              },
            }
          : {
              id: "scene-length",
              label: "Scene length",
              basis: "MEASURED",
              status: "pass",
              evidence: `${scenes.length} scenes, total ${totalSeconds}s (within ${MAX_RENDER_SCENES} scenes / ${MAX_RENDER_TOTAL_SECONDS}s).`,
              limitation: "Measured directly from draft scene durations.",
            };

  // 3. Pacing (MEASURED)
  const avgDuration = scenes.length
    ? Math.round((totalSeconds / scenes.length) * 10) / 10
    : 0;
  const cutsPerMin =
    totalSeconds > 0
      ? Math.round(((scenes.length - 1) / totalSeconds) * 600) / 10
      : 0;
  const pacingCheck: EditorCheckItem =
    scenes.length < 2
      ? {
          id: "pacing",
          label: "Pacing",
          basis: "MEASURED",
          status: "warning",
          evidence: `Single scene (${totalSeconds}s, 0 cuts).`,
          limitation:
            "Cut cadence is descriptive only, not a universal target.",
        }
      : {
          id: "pacing",
          label: "Pacing",
          basis: "MEASURED",
          status: "pass",
          evidence: `Average scene ${avgDuration}s · ${cutsPerMin} scene transitions/min across ${scenes.length} scenes.`,
          limitation:
            "Descriptive rhythm metric; optimal pacing depends on audience and format.",
        };

  // 4. Visual quality (MEASURED + UNAVAILABLE_AI)
  let missingVisualId: string | null = null;
  let lowResScene: { id: string; index: number; detail: string } | null = null;
  let cardOnlyCount = 0;
  scenes.forEach((s, idx) => {
    if (!s.visualAssetId) {
      cardOnlyCount += 1;
      return;
    }
    const asset = assetsById.get(s.visualAssetId);
    if (!asset) {
      missingVisualId ??= s.id;
      return;
    }
    if (
      asset.width &&
      asset.height &&
      (asset.width < targetW * 0.5 || asset.height < targetH * 0.5)
    ) {
      lowResScene ??= {
        id: s.id,
        index: idx + 1,
        detail: `${asset.width}×${asset.height}px vs ${targetW}×${targetH}px export`,
      };
    }
  });
  const visualCheck: EditorCheckItem = missingVisualId
    ? {
        id: "visual-quality",
        label: "Visual quality",
        basis: "MEASURED",
        status: "block",
        evidence:
          "One or more scenes reference an archived, unavailable, or unloaded visual asset.",
        limitation:
          "Checks active asset metadata only; automated visual/aesthetic frame scoring is unavailable.",
        action: {
          label: "Replace visual",
          kind: "open-assets",
          sceneId: missingVisualId,
        },
      }
    : lowResScene
      ? {
          id: "visual-quality",
          label: "Visual quality",
          basis: "MEASURED",
          status: "warning",
          evidence: `Scene ${(lowResScene as { index: number; detail: string }).index} visual (${(lowResScene as { index: number; detail: string }).detail}) may upscale noticeably.`,
          limitation:
            "Metadata resolution check only; blur, lighting, and framing require visual review.",
          action: {
            label: "Choose asset",
            kind: "open-assets",
            sceneId: (lowResScene as { id: string }).id,
          },
        }
      : {
          id: "visual-quality",
          label: "Visual quality",
          basis: "UNAVAILABLE_AI",
          status:
            cardOnlyCount === scenes.length && scenes.length > 0
              ? "warning"
              : "unavailable",
          evidence:
            cardOnlyCount > 0
              ? `${cardOnlyCount}/${scenes.length} scene(s) use solid colour/text cards; attached visuals meet minimum pixel metadata.`
              : `All ${scenes.length} scene visuals are attached with active workspace metadata.`,
          limitation:
            "Automated computer-vision sharpness, composition, and brand-consistency scoring is not connected.",
          ...(firstScene
            ? {
                action: {
                  label: "Browse assets",
                  kind: "open-assets" as const,
                  sceneId: firstScene.id,
                },
              }
            : {}),
        };

  // 5. Caption timing (MEASURED + HEURISTIC)
  let fastCueSceneId: string | null = null;
  let fastCueDetail = "";
  let cueCount = 0;
  let blankCaptionScenes = 0;
  for (let idx = 0; idx < scenes.length; idx += 1) {
    const s = scenes[idx]!;
    const effective = sceneCaptionCues({
      duration: s.duration,
      caption: s.caption ?? "",
      captionCues: s.captionCues,
    });
    if (!effective.length) {
      blankCaptionScenes += 1;
      continue;
    }
    cueCount += effective.length;
    for (const cue of effective) {
      const dur = cue.end - cue.start;
      const cps = dur > 0 ? Array.from(cue.text.trim()).length / dur : 999;
      if (cps > 22 && !fastCueSceneId) {
        fastCueSceneId = s.id;
        fastCueDetail = `Scene ${idx + 1} cue reads at ~${Math.round(cps)} chars/s.`;
      }
    }
  }
  const captionCheck: EditorCheckItem = !renderOptions.captions
    ? {
        id: "caption-timing",
        label: "Caption timing",
        basis: "MEASURED",
        status: "warning",
        evidence: `Burned captions are OFF (${cueCount} cue(s) will export in SRT only).`,
        limitation:
          "Silent mobile viewers rely on burned or platform captions.",
        action: { label: "Open render options", kind: "open-render" },
      }
    : fastCueSceneId
      ? {
          id: "caption-timing",
          label: "Caption timing",
          basis: "HEURISTIC",
          status: "warning",
          evidence: fastCueDetail,
          limitation:
            "Character-per-second heuristic; does not verify speech-to-caption alignment.",
          action: {
            label: "Adjust cues",
            kind: "open-captions",
            sceneId: fastCueSceneId,
          },
        }
      : blankCaptionScenes === scenes.length && scenes.length > 0
        ? {
            id: "caption-timing",
            label: "Caption timing",
            basis: "MEASURED",
            status: "warning",
            evidence: "No scene captions or timed cues are configured.",
            limitation: "Checks text presence and cue durations only.",
            action: {
              label: "Add captions",
              kind: "open-captions",
              sceneId: firstScene!.id,
            },
          }
        : {
            id: "caption-timing",
            label: "Caption timing",
            basis: "MEASURED",
            status: "pass",
            evidence: `${cueCount} caption cue(s) across ${scenes.length - blankCaptionScenes}/${scenes.length} scene(s).`,
            limitation:
              "Does not verify actual spoken alignment without a connected ASR model or human playback.",
          };

  // 6. Voice energy (UNAVAILABLE_AI + MEASURED attachment)
  const narratedScenes = scenes.filter((s) => s.audioAssetId && !s.audioMuted);
  const voiceCheck: EditorCheckItem = !narratedScenes.length
    ? {
        id: "voice-energy",
        label: "Voice energy",
        basis: "UNAVAILABLE_AI",
        status: "unavailable",
        evidence:
          "No active narration audio tracks are attached (script text is not synthesized automatically).",
        limitation:
          "Automated vocal prosody and energy scoring is unavailable in this workspace.",
        ...(firstScene
          ? {
              action: {
                label: "Attach narration",
                kind: "open-assets" as const,
                sceneId: firstScene.id,
              },
            }
          : {}),
      }
    : {
        id: "voice-energy",
        label: "Voice energy",
        basis: "UNAVAILABLE_AI",
        status: "unavailable",
        evidence: `${narratedScenes.length}/${scenes.length} scene(s) have active narration audio attached.`,
        limitation:
          "Automated vocal energy/emotion analysis is not connected; listen in playback review.",
      };

  // 7. Product timing (HEURISTIC — never claims visual frame recognition)
  const productSceneIdx = scenes.findIndex((s) =>
    /\b(product|demo|app|offer|unbox|feature|showcase|प्रोडक्ट|उत्पाद)\b/i.test(
      `${s.purpose} ${s.visual} ${s.onScreenText}`,
    ),
  );
  const productCheck: EditorCheckItem =
    productSceneIdx < 0
      ? {
          id: "product-timing",
          label: "Product timing",
          basis: "HEURISTIC",
          status: "unavailable",
          evidence:
            "No scene purpose, visual note, or on-screen text explicitly mentions product/demo keywords.",
          limitation:
            "Text-metadata check only; never infers product appearances from filenames or video pixels.",
        }
      : {
          id: "product-timing",
          label: "Product timing",
          basis: "HEURISTIC",
          status: "pass",
          evidence: `First product/demo mention is in Scene ${productSceneIdx + 1} (script/note metadata).`,
          limitation:
            "Based strictly on written scene notes, not visual frame recognition.",
          action: {
            label: `Inspect Scene ${productSceneIdx + 1}`,
            kind: "select-scene",
            sceneId: scenes[productSceneIdx]!.id,
          },
        };

  // 8. CTA (MEASURED)
  const hasCta = Boolean(cta.trim() || lastScene?.cta?.trim());
  const ctaCheck: EditorCheckItem = hasCta
    ? {
        id: "cta",
        label: "CTA",
        basis: "MEASURED",
        status: "pass",
        evidence: cta.trim()
          ? "Primary call to action is present."
          : `Closing scene includes a CTA: "${lastScene!.cta.trim().slice(0, 60)}".`,
        limitation:
          "Presence check only; conversion effectiveness requires real audience metrics.",
      }
    : {
        id: "cta",
        label: "CTA",
        basis: "MEASURED",
        status: "warning",
        evidence:
          "Neither the draft CTA nor the closing scene CTA is filled in.",
        limitation: "Presence check only.",
        action: { label: "Add CTA", kind: "focus-cta" },
      };

  // 9. Transitions (MEASURED)
  const badTransitionIdx = scenes.findIndex(
    (s) => !isSupportedTransitionValue(s.transition),
  );
  const fadeCount = scenes.filter(
    (s) => s.transition.trim().toLowerCase() === "fade",
  ).length;
  const transitionCheck: EditorCheckItem =
    badTransitionIdx >= 0
      ? {
          id: "transitions",
          label: "Transitions",
          basis: "MEASURED",
          status: "block",
          evidence: `Scene ${badTransitionIdx + 1} uses unsupported transition "${scenes[badTransitionIdx]!.transition}". Only Cut and Fade render.`,
          limitation: "Measured directly against FFmpeg renderer contract.",
          action: {
            label: `Fix Scene ${badTransitionIdx + 1}`,
            kind: "select-scene",
            sceneId: scenes[badTransitionIdx]!.id,
          },
        }
      : {
          id: "transitions",
          label: "Transitions",
          basis: "MEASURED",
          status: "pass",
          evidence: `All transitions supported (${scenes.length - fadeCount} Cut, ${fadeCount} Fade).`,
          limitation:
            "Checks renderer compatibility only; review boundary frames after rendering.",
        };

  // 10. Audio balance (HEURISTIC + MEASURED config)
  const hasMusic = Boolean(renderOptions.musicAssetId);
  const highMusic = hasMusic && renderOptions.musicVolume > 0.3;
  const audioCheck: EditorCheckItem =
    !narratedScenes.length && !hasMusic
      ? {
          id: "audio-balance",
          label: "Audio balance",
          basis: "MEASURED",
          status: "warning",
          evidence:
            "Both narration and background music are absent (output audio will be silence).",
          limitation:
            "Configuration check only; final AAC mix is checked post-render.",
          action: { label: "Open render audio", kind: "open-render" },
        }
      : highMusic && narratedScenes.length > 0
        ? {
            id: "audio-balance",
            label: "Audio balance",
            basis: "HEURISTIC",
            status: "warning",
            evidence: `Background music volume is ${Math.round(renderOptions.musicVolume * 100)}% alongside narration (>30% may compete with speech).`,
            limitation:
              "Configured gain ratio only; subjective loudness (LUFS) / true peak requires listening review.",
            action: { label: "Adjust music volume", kind: "open-render" },
          }
        : {
            id: "audio-balance",
            label: "Audio balance",
            basis: "HEURISTIC",
            status: "pass",
            evidence: `${narratedScenes.length} narrated scene(s), ${hasMusic ? `music at ${Math.round(renderOptions.musicVolume * 100)}%` : "no music"}. Final limiter caps output headroom.`,
            limitation:
              "Subjective loudness balance (LUFS) is not measured automatically; listen to the rendered MP4.",
          };

  return [
    hookCheck,
    sceneLengthCheck,
    pacingCheck,
    visualCheck,
    captionCheck,
    voiceCheck,
    productCheck,
    ctaCheck,
    transitionCheck,
    audioCheck,
  ];
}
