import { z } from "zod";
import {
  MAX_CAPTION_CUES,
  captionCueSchema,
  captionTimingError,
  type CaptionCue,
} from "./captions";

/**
 * Honest ASR / forced-alignment adapter contract. No live ASR provider is
 * wired in this repository; unconfigured environments disclose unavailability
 * and NEVER fabricate speech transcripts as real output.
 */
export const asrSegmentSchema = z
  .object({
    start: z.number().finite().min(0).max(60),
    end: z.number().finite().min(0).max(60),
    text: z.string().trim().min(1).max(300),
    confidence: z.number().finite().min(0).max(1).optional(),
  })
  .strict();

export type AsrSegment = z.infer<typeof asrSegmentSchema>;

export const asrTranscriptResultSchema = z
  .object({
    provider: z.enum(["fixture", "configured"]),
    label: z.string().min(1).max(160),
    language: z.string().min(1).max(32),
    syntheticFixture: z.boolean(),
    audioAssetId: z.string().uuid(),
    sceneDuration: z.number().finite().min(1).max(60),
    segments: z.array(asrSegmentSchema).min(1).max(MAX_CAPTION_CUES),
  })
  .strict();

export type AsrTranscriptResult = z.infer<typeof asrTranscriptResultSchema>;

export interface AsrAdapter {
  readonly configured: boolean;
  readonly providerName: string;
  transcribe(input: {
    organizationId: string;
    audioAssetId: string;
    sceneDuration: number;
    language?: string;
    signal?: AbortSignal;
  }): Promise<AsrTranscriptResult>;
}

/**
 * Validates edited ASR cues before explicit user-confirmed replacement of a
 * scene's caption cues. Never drops or clamps overflowing text silently.
 */
export function validateTranscriptForScene(
  segments: ReadonlyArray<AsrSegment>,
  sceneDuration: number,
): { ok: true; cues: CaptionCue[] } | { ok: false; error: string } {
  if (
    !Number.isFinite(sceneDuration) ||
    sceneDuration < 1 ||
    sceneDuration > 60
  )
    return {
      ok: false,
      error: "Use a scene duration between 1 and 60 seconds.",
    };
  if (segments.length > MAX_CAPTION_CUES)
    return {
      ok: false,
      error: `Use at most ${MAX_CAPTION_CUES} transcript cues per scene.`,
    };
  if (!segments.length) {
    return {
      ok: false,
      error: "Add at least one transcript cue before applying to this scene.",
    };
  }
  const cues: CaptionCue[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    const parsed = captionCueSchema.safeParse({
      start: seg.start,
      end: seg.end,
      text: seg.text,
    });
    if (!parsed.success) {
      return {
        ok: false,
        error: `Transcript cue ${i + 1} is invalid: ${parsed.error.issues[0]?.message ?? "check start, end, and text."}`,
      };
    }
    cues.push(parsed.data);
  }
  const timingErr = captionTimingError({
    duration: sceneDuration,
    caption: "",
    captionCues: cues,
  });
  if (timingErr) return { ok: false, error: timingErr };
  return { ok: true, cues };
}

/**
 * Deterministic local fixture contract for UI/unit verification ONLY.
 * Always flags syntheticFixture=true so callers must display a clear notice
 * that this is a fixture example, never a real speech transcription.
 */
export function buildSyntheticAsrFixture(input: {
  audioAssetId: string;
  sceneDuration: number;
  voiceoverScript: string;
  language?: string;
}): AsrTranscriptResult {
  const duration = Math.min(60, Math.max(1, input.sceneDuration));
  // Multiplication can put an exact millisecond just below its integer.
  // Compare in seconds before moving the final cue back one millisecond.
  const nearestMs = Math.round(duration * 1000);
  const totalMs = nearestMs / 1000 > duration ? nearestMs - 1 : nearestMs;
  const safeDuration = totalMs / 1000;
  const raw = input.voiceoverScript.trim();
  const parts = raw
    ? raw
        .split(/(?<=[.!?।])\s+/)
        .map((part) => part.trim())
        .filter(Boolean)
    : ["[Sample cue — replace with verified transcript]"];
  if (
    parts.length > MAX_CAPTION_CUES ||
    parts.some((part) => part.length > 300)
  )
    throw new RangeError("Script exceeds the caption cue limits.");
  const segments: AsrSegment[] = parts.map((text, idx) => {
    const startMs = Math.round((idx * totalMs) / parts.length);
    const endMs = Math.round(((idx + 1) * totalMs) / parts.length);
    return {
      start: startMs / 1000,
      end: endMs / 1000,
      text,
    };
  });
  return {
    provider: "fixture",
    label: "Deterministic script-timed fixture (not live speech recognition)",
    language: input.language || "und",
    syntheticFixture: true,
    audioAssetId: input.audioAssetId,
    sceneDuration: safeDuration,
    segments,
  };
}
