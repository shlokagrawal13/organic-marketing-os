import { captionReadabilityHint } from "../../../packages/core/video-studio";
import {
  captionCueSchema,
  captionTimingError,
  MAX_CAPTION_CUES,
  type CaptionCue,
} from "../../../packages/core/captions";

export const MAX_CUE_TEXT_LENGTH = 300;
export const MAX_CUE_SECONDS = 60;
export const MAX_CUE_MS = MAX_CUE_SECONDS * 1000;

export type TimeDraftReason =
  "blank" | "invalid" | "negative" | "max" | "precision" | null;

export type ParsedTimeDraft = {
  ok: boolean;
  value: number;
  ms: number | null;
  reason: TimeDraftReason;
};

export type FieldDraft = {
  startText: string;
  endText: string;
  startReason: TimeDraftReason;
  endReason: TimeDraftReason;
};

export type CueFieldErrors = {
  start?: string;
  end?: string;
  text?: string;
};

export type CaptionValidationResult = {
  globalError: string | null;
  cueErrors: CueFieldErrors[];
  cueValid: boolean[];
  totalValid: boolean;
};

export type SplitBoundaryOption = {
  offset: number;
  label: string;
};

export type SplitValidationResult =
  | {
      ok: true;
      leftCue: CaptionCue;
      rightCue: CaptionCue;
      nextCues: CaptionCue[];
      splitMs: number;
      error: null;
    }
  | {
      ok: false;
      leftCue: null;
      rightCue: null;
      nextCues: null;
      splitMs: number | null;
      error: string;
    };

export type MergeSeparator = " " | "\n" | "";

export type MergeValidationResult =
  | {
      ok: true;
      mergedCue: CaptionCue;
      nextCues: CaptionCue[];
      error: null;
    }
  | {
      ok: false;
      mergedCue: null;
      nextCues: null;
      error: string;
    };

const PLAIN_DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b-\x1f\x7f]/;

export function toMs(seconds: unknown): number | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  const scaled = seconds * 1000;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) >= 1e-8) return null;
  return rounded;
}

export function msToSeconds(ms: number): number {
  return Math.round(ms) / 1000;
}

export function formatSecondsFromMs(ms: number): string {
  const safe = Math.round(ms);
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 1000);
  const frac = abs % 1000;
  if (frac === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
}

export function parseDurationMs(duration: unknown): number | null {
  if (typeof duration !== "number" || !Number.isFinite(duration)) return null;
  if (duration <= 0 || duration > MAX_CUE_SECONDS) return null;
  // Floor so generated integer-ms cue bounds never exceed a fractional duration.
  const ms = Math.floor(duration * 1000 + 1e-8);
  return ms > 0 ? ms : null;
}

// Target 20 characters per second only when the existing hint flags speed.
export function suggestedCaptionEndMs(
  cue: CaptionCue,
  duration: number,
  nextStart?: number,
): number | null {
  const startMs = toMs(cue.start);
  if (
    startMs === null ||
    !captionCueSchema.safeParse(cue).success ||
    parseDurationMs(duration) === null
  )
    return null;
  const hint = captionReadabilityHint(cue);
  if (!hint.warning || hint.charsPerSecond <= 20) return null;
  const targetMs = startMs + hint.chars * 50;
  const limit =
    nextStart === undefined ? duration : Math.min(duration, nextStart);
  return targetMs / 1000 <= limit && targetMs / 1000 > cue.end
    ? targetMs
    : null;
}

export function parseTimeDraft(raw: string, badInput = false): ParsedTimeDraft {
  if (badInput) {
    return { ok: false, value: Number.NaN, ms: null, reason: "invalid" };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, value: Number.NaN, ms: null, reason: "blank" };
  }
  if (!PLAIN_DECIMAL_RE.test(trimmed)) {
    return { ok: false, value: Number.NaN, ms: null, reason: "invalid" };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { ok: false, value: Number.NaN, ms: null, reason: "invalid" };
  }
  if (value < 0) {
    return { ok: false, value, ms: null, reason: "negative" };
  }
  if (value > MAX_CUE_SECONDS) {
    return { ok: false, value, ms: null, reason: "max" };
  }
  const unsigned = trimmed.replace(/^[+-]/, "");
  const [wholePart, fracPart = ""] = unsigned.split(".");
  const significantFrac = fracPart.replace(/0+$/, "");
  if (significantFrac.length > 3) {
    return { ok: false, value, ms: null, reason: "precision" };
  }
  const ms = Number(wholePart) * 1000 + Number(significantFrac.padEnd(3, "0"));
  return { ok: true, value: msToSeconds(ms), ms, reason: null };
}

export function formatInitialTimeValue(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  const ms = toMs(value);
  return ms !== null ? formatSecondsFromMs(ms) : String(value);
}

export function buildFieldDrafts(cues: CaptionCue[]): FieldDraft[] {
  return cues.map((cue) => ({
    startText: formatInitialTimeValue(cue?.start),
    endText: formatInitialTimeValue(cue?.end),
    startReason: null,
    endReason: null,
  }));
}

export function serializeCueValue(value: unknown): string {
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "Inf" : "-Inf";
    return String(value);
  }
  if (value === null) return "null";
  if (value === undefined) return "undef";
  return JSON.stringify(value);
}

export function serializeCueState(
  duration: unknown,
  cues: CaptionCue[],
): string {
  const cueParts = cues.map((cue) =>
    [
      serializeCueValue(cue?.start),
      serializeCueValue(cue?.end),
      serializeCueValue(cue?.text),
    ].join(","),
  );
  return `${serializeCueValue(duration)}|${cueParts.join(";")}`;
}

function describeTimeValueError(
  cueNumber: number,
  label: "start" | "end",
  value: unknown,
  explicitReason: TimeDraftReason | undefined,
  durationMs: number | null,
): string | undefined {
  const durHint =
    durationMs !== null ? ` (0–${formatSecondsFromMs(durationMs)}s)` : "";
  if (explicitReason === "blank") {
    return `Cue ${cueNumber} ${label} time is required${durHint}.`;
  }
  if (explicitReason === "invalid") {
    return `Cue ${cueNumber} ${label} time must be a valid number.`;
  }
  if (explicitReason === "negative") {
    return `Cue ${cueNumber} ${label} time must be 0 or greater.`;
  }
  if (explicitReason === "max") {
    return `Cue ${cueNumber} ${label} time cannot exceed ${MAX_CUE_SECONDS} seconds.`;
  }
  if (explicitReason === "precision") {
    return `Cue ${cueNumber} ${label} time supports at most 3 decimal places (0.001s).`;
  }
  if (typeof value !== "number" || Number.isNaN(value)) {
    return `Cue ${cueNumber} ${label} time is required${durHint}.`;
  }
  if (!Number.isFinite(value)) {
    return `Cue ${cueNumber} ${label} time must be a valid number.`;
  }
  if (value < 0) {
    return `Cue ${cueNumber} ${label} time must be 0 or greater.`;
  }
  if (value > MAX_CUE_SECONDS) {
    return `Cue ${cueNumber} ${label} time cannot exceed ${MAX_CUE_SECONDS} seconds.`;
  }
  if (toMs(value) === null) {
    return `Cue ${cueNumber} ${label} time supports at most 3 decimal places (0.001s).`;
  }
  return undefined;
}

export function validateCaptionCues(
  duration: number,
  cues: CaptionCue[],
  drafts?: Array<Pick<FieldDraft, "startReason" | "endReason">>,
): CaptionValidationResult {
  const durationMs = parseDurationMs(duration);
  const cueErrors: CueFieldErrors[] = cues.map(() => ({}));
  const cueValid: boolean[] = cues.map(() => false);

  let previousValidEndMs: number | null = null;
  let previousValidIndex = -1;

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    const cueNumber = i + 1;
    const errs = cueErrors[i];
    const draft = drafts?.[i];

    const startErr = describeTimeValueError(
      cueNumber,
      "start",
      cue?.start,
      draft?.startReason,
      durationMs,
    );
    const endErr = describeTimeValueError(
      cueNumber,
      "end",
      cue?.end,
      draft?.endReason,
      durationMs,
    );
    if (startErr) errs.start = startErr;
    if (endErr) errs.end = endErr;

    const rawText = typeof cue?.text === "string" ? cue.text : "";
    const trimmedText = rawText.trim();
    if (typeof cue?.text !== "string" || trimmedText.length === 0) {
      errs.text = `Cue ${cueNumber} caption text is required (1–${MAX_CUE_TEXT_LENGTH} characters).`;
    } else if (trimmedText.length > MAX_CUE_TEXT_LENGTH) {
      errs.text = `Cue ${cueNumber} caption text exceeds ${MAX_CUE_TEXT_LENGTH} characters (${trimmedText.length}/${MAX_CUE_TEXT_LENGTH}).`;
    } else if (CONTROL_CHAR_RE.test(trimmedText)) {
      errs.text = `Cue ${cueNumber} caption text cannot include control characters.`;
    }

    const startMs = !startErr ? toMs(cue.start) : null;
    const endMs = !endErr ? toMs(cue.end) : null;

    if (startMs !== null && durationMs !== null && startMs > durationMs) {
      errs.start = `Cue ${cueNumber} start time (${formatSecondsFromMs(startMs)}s) exceeds scene duration (${formatSecondsFromMs(durationMs)}s).`;
    }
    if (endMs !== null && durationMs !== null && endMs > durationMs) {
      errs.end = `Cue ${cueNumber} end time (${formatSecondsFromMs(endMs)}s) exceeds scene duration (${formatSecondsFromMs(durationMs)}s).`;
    }
    if (startMs !== null && endMs !== null && endMs <= startMs) {
      errs.end = `Cue ${cueNumber} end time (${formatSecondsFromMs(endMs)}s) must be after start time (${formatSecondsFromMs(startMs)}s).`;
    }
    if (
      startMs !== null &&
      previousValidEndMs !== null &&
      startMs < previousValidEndMs
    ) {
      errs.start =
        errs.start ||
        `Cue ${cueNumber} start time (${formatSecondsFromMs(startMs)}s) overlaps cue ${previousValidIndex + 1} ending at ${formatSecondsFromMs(previousValidEndMs)}s.`;
    }

    if (startMs !== null && endMs !== null && endMs > startMs) {
      if (previousValidEndMs === null || endMs > previousValidEndMs) {
        previousValidEndMs = endMs;
        previousValidIndex = i;
      }
    }

    cueValid[i] =
      !errs.start &&
      !errs.end &&
      !errs.text &&
      captionCueSchema.safeParse(cue).success;
  }

  // Keep globalError authoritative with the exact existing schema and timing strings.
  let globalError: string | null = null;
  if (cues.length > MAX_CAPTION_CUES) {
    globalError = `Use at most ${MAX_CAPTION_CUES} caption cues per scene.`;
  } else if (cues.some((cue) => !captionCueSchema.safeParse(cue).success)) {
    globalError =
      "Each cue needs text (1–300 characters) and valid times with up to three decimal places.";
  } else {
    globalError = captionTimingError({
      duration,
      caption: "",
      captionCues: cues,
    });
  }

  const totalValid =
    globalError === null &&
    cueErrors.every((e) => !e.start && !e.end && !e.text);
  return { globalError, cueErrors, cueValid, totalValid };
}

export function getGraphemeBoundaries(text: string): number[] {
  if (!text) return [0];
  const boundaries: number[] = [0];
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: "grapheme",
    });
    for (const seg of segmenter.segment(text)) {
      const end = seg.index + seg.segment.length;
      if (end > boundaries[boundaries.length - 1]) boundaries.push(end);
    }
  } else if (/^[ -~]+$/.test(text)) {
    // Without grapheme segmentation only printable ASCII has safe boundaries
    // at every code unit. Keep other text intact for manual editing.
    for (let offset = 1; offset < text.length; offset++)
      boundaries.push(offset);
  }
  if (boundaries[boundaries.length - 1] !== text.length) {
    boundaries.push(text.length);
  }
  return boundaries;
}

function previewSnippet(
  text: string,
  maxLen: number,
  fromEnd: boolean,
): string {
  const flat = text.replace(/\n/g, "↵");
  if (flat.length <= maxLen) return flat;
  return fromEnd ? `…${flat.slice(-maxLen)}` : `${flat.slice(0, maxLen)}…`;
}

export function getSplitBoundaryOptions(text: string): SplitBoundaryOption[] {
  const boundaries = getGraphemeBoundaries(text);
  const options: SplitBoundaryOption[] = [];
  for (let i = 1; i < boundaries.length - 1; i += 1) {
    const offset = boundaries[i];
    const left = text.slice(0, offset);
    const right = text.slice(offset);
    if (!left.trim() || !right.trim()) continue;
    options.push({
      offset,
      label: `Position ${i}: "${previewSnippet(left, 18, true)}" | "${previewSnippet(right, 18, false)}"`,
    });
  }
  return options;
}

export function getDefaultSplitOffset(text: string): number | null {
  const options = getSplitBoundaryOptions(text);
  if (options.length === 0) return null;
  const midChar = text.length / 2;
  const whitespaceOptions = options.filter((opt) => {
    const prev = text[opt.offset - 1];
    const next = text[opt.offset];
    return /\s/.test(prev || "") || /\s/.test(next || "");
  });
  const pool = whitespaceOptions.length > 0 ? whitespaceOptions : options;
  let best = pool[0];
  let bestDist = Math.abs(best.offset - midChar);
  for (const opt of pool) {
    const dist = Math.abs(opt.offset - midChar);
    if (dist < bestDist) {
      best = opt;
      bestDist = dist;
    }
  }
  return best.offset;
}

export function getDefaultSplitTimeDraft(cue: CaptionCue): string {
  const startMs = toMs(cue?.start);
  const endMs = toMs(cue?.end);
  if (startMs === null || endMs === null || endMs - startMs < 2) return "";
  return formatSecondsFromMs(Math.floor((startMs + endMs) / 2));
}

export function validateSplitCue(params: {
  cues: CaptionCue[];
  index: number;
  duration: number;
  splitOffset: number | null;
  splitTimeDraft: string;
}): SplitValidationResult {
  const { cues, index, duration, splitOffset, splitTimeDraft } = params;
  const fail = (error: string): SplitValidationResult => ({
    ok: false,
    leftCue: null,
    rightCue: null,
    nextCues: null,
    splitMs: null,
    error,
  });

  if (index < 0 || index >= cues.length) {
    return fail("Selected caption cue no longer exists.");
  }
  if (cues.length >= MAX_CAPTION_CUES) {
    return fail(
      `Cannot split: maximum of ${MAX_CAPTION_CUES} caption cues reached.`,
    );
  }
  const durationMs = parseDurationMs(duration);
  if (durationMs === null) {
    return fail("Scene duration is invalid; fix duration before splitting.");
  }
  const cue = cues[index];
  if (!captionCueSchema.safeParse(cue).success) {
    return fail(`Fix validation errors in cue ${index + 1} before splitting.`);
  }
  const startMs = toMs(cue.start);
  const endMs = toMs(cue.end);
  if (startMs === null || endMs === null || endMs <= startMs) {
    return fail(`Cue ${index + 1} timing is invalid.`);
  }
  if (endMs > durationMs) {
    return fail(
      `Cue ${index + 1} exceeds scene duration (${formatSecondsFromMs(durationMs)}s).`,
    );
  }
  if (endMs - startMs < 2) {
    return fail(
      `Cue ${index + 1} is too short to split (minimum duration 0.002s).`,
    );
  }

  const parsedTime = parseTimeDraft(splitTimeDraft);
  if (!parsedTime.ok || parsedTime.ms === null) {
    if (parsedTime.reason === "precision") {
      return fail("Split time supports at most 3 decimal places (0.001s).");
    }
    return fail(
      `Enter a split time strictly between ${formatSecondsFromMs(startMs)}s and ${formatSecondsFromMs(endMs)}s.`,
    );
  }
  const splitMs = parsedTime.ms;
  if (splitMs <= startMs || splitMs >= endMs) {
    return fail(
      `Split time (${formatSecondsFromMs(splitMs)}s) must be strictly between ${formatSecondsFromMs(startMs)}s and ${formatSecondsFromMs(endMs)}s.`,
    );
  }

  if (
    typeof splitOffset !== "number" ||
    !Number.isInteger(splitOffset) ||
    splitOffset <= 0 ||
    splitOffset >= cue.text.length
  ) {
    return fail("Choose a valid text boundary inside the cue.");
  }

  const boundaries = getGraphemeBoundaries(cue.text);
  if (!boundaries.includes(splitOffset)) {
    return fail(
      "Cannot split inside a multi-code-unit character, combining mark, or emoji sequence.",
    );
  }

  const leftText = cue.text.slice(0, splitOffset);
  const rightText = cue.text.slice(splitOffset);
  if (!leftText.trim() || !rightText.trim()) {
    return fail("Both split cues must contain non-empty text.");
  }

  const splitSeconds = msToSeconds(splitMs);
  const leftCue: CaptionCue = {
    start: msToSeconds(startMs),
    end: splitSeconds,
    text: leftText,
  };
  const rightCue: CaptionCue = {
    start: splitSeconds,
    end: msToSeconds(endMs),
    text: rightText,
  };

  if (
    !captionCueSchema.safeParse(leftCue).success ||
    !captionCueSchema.safeParse(rightCue).success
  ) {
    return fail("Both split cues must satisfy caption text and timing limits.");
  }

  const nextCues = [
    ...cues.slice(0, index),
    leftCue,
    rightCue,
    ...cues.slice(index + 1),
  ];

  // Check ordering relative to immediate neighbors so split never creates overlaps.
  const prevEndMs = index > 0 ? toMs(cues[index - 1]?.end) : 0;
  const nextStartMs =
    index + 1 < cues.length ? toMs(cues[index + 1]?.start) : durationMs;
  if (prevEndMs !== null && startMs < prevEndMs) {
    return fail(
      `Cue ${index + 1} overlaps cue ${index}; resolve overlap before splitting.`,
    );
  }
  if (nextStartMs !== null && endMs > nextStartMs) {
    return fail(
      `Cue ${index + 1} overlaps cue ${index + 2}; resolve overlap before splitting.`,
    );
  }

  return { ok: true, leftCue, rightCue, nextCues, splitMs, error: null };
}

export function validateMergeWithNext(params: {
  cues: CaptionCue[];
  index: number;
  duration: number;
  separator: MergeSeparator;
}): MergeValidationResult {
  const { cues, index, duration, separator } = params;
  const fail = (error: string): MergeValidationResult => ({
    ok: false,
    mergedCue: null,
    nextCues: null,
    error,
  });

  if (index < 0 || index >= cues.length - 1) {
    return fail("There is no next cue to merge with.");
  }
  const durationMs = parseDurationMs(duration);
  if (durationMs === null) {
    return fail("Scene duration is invalid; fix duration before merging.");
  }
  const first = cues[index];
  const second = cues[index + 1];
  if (!captionCueSchema.safeParse(first).success) {
    return fail(`Fix validation errors in cue ${index + 1} before merging.`);
  }
  if (!captionCueSchema.safeParse(second).success) {
    return fail(`Fix validation errors in cue ${index + 2} before merging.`);
  }
  const firstStartMs = toMs(first.start);
  const firstEndMs = toMs(first.end);
  const secondStartMs = toMs(second.start);
  const secondEndMs = toMs(second.end);
  if (
    firstStartMs === null ||
    firstEndMs === null ||
    secondStartMs === null ||
    secondEndMs === null
  ) {
    return fail("Both cues must have valid millisecond timestamps.");
  }
  if (firstEndMs <= firstStartMs) {
    return fail(`Cue ${index + 1} end time must be after its start time.`);
  }
  if (secondEndMs <= secondStartMs) {
    return fail(`Cue ${index + 2} end time must be after its start time.`);
  }
  if (firstEndMs > durationMs || secondEndMs > durationMs) {
    return fail(
      `Both cues must stay within the scene duration (${formatSecondsFromMs(durationMs)}s).`,
    );
  }
  if (secondStartMs > firstEndMs) {
    return fail(
      `Cannot merge cues ${index + 1} and ${index + 2}: there is a gap from ${formatSecondsFromMs(firstEndMs)}s to ${formatSecondsFromMs(secondStartMs)}s.`,
    );
  }
  if (secondStartMs < firstEndMs) {
    return fail(
      `Cannot merge cues ${index + 1} and ${index + 2}: timings overlap (${formatSecondsFromMs(secondStartMs)}s < ${formatSecondsFromMs(firstEndMs)}s).`,
    );
  }

  const mergedText = `${first.text}${separator}${second.text}`;
  // Check raw length too so textarea maxLength={300} can never silently truncate.
  if (mergedText.length > MAX_CUE_TEXT_LENGTH) {
    return fail(
      `Cannot merge cues ${index + 1} and ${index + 2}: combined text is ${mergedText.length} characters (maximum ${MAX_CUE_TEXT_LENGTH}). No text was truncated.`,
    );
  }

  const mergedCue: CaptionCue = {
    start: msToSeconds(firstStartMs),
    end: msToSeconds(secondEndMs),
    text: mergedText,
  };
  if (!captionCueSchema.safeParse(mergedCue).success) {
    return fail(
      "Merged cue failed caption validation. No changes were applied.",
    );
  }

  const nextCues = [
    ...cues.slice(0, index),
    mergedCue,
    ...cues.slice(index + 2),
  ];
  return { ok: true, mergedCue, nextCues, error: null };
}
