import {
  MAX_CAPTION_CUES,
  type CaptionCue,
} from "../../../packages/core/captions";
import { msToSeconds, parseDurationMs, toMs } from "./caption-editor-helpers";

export { MAX_CAPTION_CUES };

/** Maximum raw byte length accepted from a local subtitle file before decoding. */
export const MAX_SUBTITLE_FILE_BYTES = 64 * 1024;

/** Maximum character length accepted for pasted or decoded subtitle text before parsing. */
export const MAX_SUBTITLE_TEXT_LENGTH = 32_768;

/** Maximum cue text length matching packages/core/captions.ts. */
export const MAX_SUBTITLE_CUE_TEXT_LENGTH = 300;

const MAX_REPORTED_ERRORS = 40;
const CONTROL_CHAR_RE = /[\x00-\x08\x0b-\x1f\x7f]/;
const MARKUP_RE = /<\/?[a-zA-Z!]|<\d{2}:\d{2}/;
const ENTITY_RE = /&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/;
const VTT_RESERVED_LINE_RE = /^(?:NOTE|STYLE|REGION)(?:\s|$)/;
const SRT_INDEX_RE = /^[1-9]\d*$/;
const SRT_TIMESTAMP_RE = /^(\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/;
const VTT_TIMESTAMP_RE = /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;
const BLANK_LINE_INSIDE_RE = /\n[ \t]*\n/;

export type SubtitleFormat = "auto" | "srt" | "vtt";
export type ResolvedSubtitleFormat = "srt" | "vtt";

export type SubtitleParseError = {
  cue: number | null;
  line: number | null;
  message: string;
};

export type SceneSubtitleBinding = {
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  contentRevision: number;
  duration: number;
  cuesSignature: string;
  authorized: boolean;
  epoch: number;
};

export type SubtitleDecodeResult =
  { ok: true; text: string } | { ok: false; error: string };

export type SubtitleParseResult =
  | {
      ok: true;
      format: ResolvedSubtitleFormat;
      cues: CaptionCue[];
      errors: [];
    }
  | {
      ok: false;
      format: ResolvedSubtitleFormat | null;
      cues: [];
      errors: SubtitleParseError[];
    };

export type SubtitleExportResult =
  | {
      ok: true;
      format: ResolvedSubtitleFormat;
      filename: string;
      mimeType: string;
      content: string;
      cueCount: number;
    }
  | {
      ok: false;
      error: string;
    };

export function subtitleSourceKey(binding: SceneSubtitleBinding): string {
  return JSON.stringify([
    binding.workspaceScope,
    binding.contentScopeKey,
    binding.sceneId,
    binding.contentRevision,
    binding.duration,
    binding.cuesSignature,
    binding.authorized,
    binding.epoch,
  ]);
}

export function subtitleIdentityKey(
  binding: Pick<
    SceneSubtitleBinding,
    "workspaceScope" | "contentScopeKey" | "sceneId"
  >,
): string {
  return JSON.stringify([
    binding.workspaceScope,
    binding.contentScopeKey,
    binding.sceneId,
  ]);
}

export function isSubtitleBindingCurrent(
  expected: SceneSubtitleBinding,
  current: SceneSubtitleBinding,
): boolean {
  return (
    expected.authorized === true &&
    current.authorized === true &&
    expected.workspaceScope === current.workspaceScope &&
    expected.contentScopeKey === current.contentScopeKey &&
    expected.sceneId === current.sceneId &&
    Object.is(expected.contentRevision, current.contentRevision) &&
    Object.is(expected.duration, current.duration) &&
    expected.cuesSignature === current.cuesSignature &&
    expected.epoch === current.epoch
  );
}

export function formatSrtTimestamp(ms: number): string {
  return formatTimestamp(ms, ",");
}

export function formatVttTimestamp(ms: number): string {
  return formatTimestamp(ms, ".");
}

function formatTimestamp(ms: number, msSeparator: "," | "."): string {
  const safeMs = Math.max(0, Math.round(ms));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;
  return (
    `${String(hours).padStart(2, "0")}:` +
    `${String(minutes).padStart(2, "0")}:` +
    `${String(seconds).padStart(2, "0")}` +
    `${msSeparator}${String(millis).padStart(3, "0")}`
  );
}

export function safeSceneSubtitleFilename(
  sceneNumber: number,
  format: ResolvedSubtitleFormat,
): string {
  const safeNum = Number.isFinite(sceneNumber)
    ? Math.max(1, Math.min(999, Math.trunc(sceneNumber)))
    : 1;
  const padded = String(safeNum).padStart(2, "0");
  return `scene-${padded}-captions.${format}`;
}

export function decodeSubtitleBytes(bytes: Uint8Array): SubtitleDecodeResult {
  if (bytes.byteLength > MAX_SUBTITLE_FILE_BYTES) {
    return {
      ok: false,
      error: `Subtitle file exceeds the ${MAX_SUBTITLE_FILE_BYTES.toLocaleString("en-US")} byte limit (got ${bytes.byteLength.toLocaleString("en-US")} bytes). Nothing was imported.`,
    };
  }
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      error:
        "Subtitle file is not valid UTF-8 text. Save the file as UTF-8 and try again.",
    };
  }
  const text = decoded.startsWith("\uFEFF") ? decoded.slice(1) : decoded;
  if (text.length > MAX_SUBTITLE_TEXT_LENGTH) {
    return {
      ok: false,
      error: `Subtitle text exceeds the ${MAX_SUBTITLE_TEXT_LENGTH.toLocaleString("en-US")} character limit. Nothing was imported.`,
    };
  }
  return { ok: true, text };
}

function parseTimestampMs(
  raw: string,
  format: ResolvedSubtitleFormat,
): number | null {
  const match =
    format === "srt" ? SRT_TIMESTAMP_RE.exec(raw) : VTT_TIMESTAMP_RE.exec(raw);
  if (!match) return null;
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const minutes = Number.parseInt(match[2]!, 10);
  const seconds = Number.parseInt(match[3]!, 10);
  const millis = Number.parseInt(match[4]!, 10);
  const total = hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis;
  return Number.isSafeInteger(total) ? total : null;
}

type LineEntry = {
  lineNo: number;
  text: string;
};

type ParsedBlock = {
  startLine: number;
  lines: LineEntry[];
};

function groupBlocks(lines: string[], startIndex: number): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  let current: LineEntry[] = [];
  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line === "") {
      if (current.length > 0) {
        blocks.push({ startLine: current[0]!.lineNo, lines: current });
        current = [];
      }
    } else {
      current.push({ lineNo: i + 1, text: line });
    }
  }
  if (current.length > 0) {
    blocks.push({ startLine: current[0]!.lineNo, lines: current });
  }
  return blocks;
}

function validateCueTextLines(
  cueNumber: number,
  textLines: LineEntry[],
  errors: SubtitleParseError[],
): string | null {
  if (textLines.length === 0) {
    errors.push({
      cue: cueNumber,
      line: null,
      message: `Cue ${cueNumber} text is empty.`,
    });
    return null;
  }

  let hasLineError = false;
  for (const entry of textLines) {
    if (CONTROL_CHAR_RE.test(entry.text) || entry.text.includes("\uFEFF")) {
      errors.push({
        cue: cueNumber,
        line: entry.lineNo,
        message: `Cue ${cueNumber} (line ${entry.lineNo}) contains unsupported control characters.`,
      });
      hasLineError = true;
    }
    if (entry.text.includes("-->")) {
      errors.push({
        cue: cueNumber,
        line: entry.lineNo,
        message: `Cue ${cueNumber} (line ${entry.lineNo}) contains "-->". Separate cues with a blank line.`,
      });
      hasLineError = true;
    }
    if (MARKUP_RE.test(entry.text)) {
      errors.push({
        cue: cueNumber,
        line: entry.lineNo,
        message: `Cue ${cueNumber} (line ${entry.lineNo}) contains unsupported markup. Plain text cues only.`,
      });
      hasLineError = true;
    }
    if (ENTITY_RE.test(entry.text)) {
      errors.push({
        cue: cueNumber,
        line: entry.lineNo,
        message: `Cue ${cueNumber} (line ${entry.lineNo}) contains an HTML entity. Use plain UTF-8 characters instead.`,
      });
      hasLineError = true;
    }
  }

  const joined = textLines.map((entry) => entry.text).join("\n");
  if (joined.trim().length === 0) {
    errors.push({
      cue: cueNumber,
      line: textLines[0]!.lineNo,
      message: `Cue ${cueNumber} (line ${textLines[0]!.lineNo}) text is empty.`,
    });
    return null;
  }
  if (joined.length > MAX_SUBTITLE_CUE_TEXT_LENGTH) {
    errors.push({
      cue: cueNumber,
      line: textLines[0]!.lineNo,
      message: `Cue ${cueNumber} (line ${textLines[0]!.lineNo}) has ${joined.length} characters, exceeding the ${MAX_SUBTITLE_CUE_TEXT_LENGTH}-character limit.`,
    });
    return null;
  }
  return hasLineError ? null : joined;
}

export function parseSceneSubtitles(
  rawText: string,
  options: { format: SubtitleFormat; duration: number },
): SubtitleParseResult {
  const errors: SubtitleParseError[] = [];
  const pushError = (err: SubtitleParseError) => {
    if (errors.length < MAX_REPORTED_ERRORS) {
      errors.push(err);
    }
  };

  if (rawText.length > MAX_SUBTITLE_TEXT_LENGTH) {
    return {
      ok: false,
      format: options.format === "auto" ? null : options.format,
      cues: [],
      errors: [
        {
          cue: null,
          line: null,
          message: `Subtitle text exceeds the ${MAX_SUBTITLE_TEXT_LENGTH.toLocaleString("en-US")} character limit. Nothing was imported.`,
        },
      ],
    };
  }

  const durationMs = parseDurationMs(options.duration);
  if (durationMs === null) {
    return {
      ok: false,
      format: options.format === "auto" ? null : options.format,
      cues: [],
      errors: [
        {
          cue: null,
          line: null,
          message:
            "Scene duration must be a valid number between 1 and 60 seconds before importing subtitles.",
        },
      ],
    };
  }

  const withoutBom = rawText.startsWith("\uFEFF") ? rawText.slice(1) : rawText;
  const normalized = withoutBom.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.trim().length === 0) {
    return {
      ok: false,
      format: options.format === "auto" ? null : options.format,
      cues: [],
      errors: [
        {
          cue: null,
          line: 1,
          message:
            "No caption cues found. Choose a local .srt/.vtt file or paste timed cues.",
        },
      ],
    };
  }

  const lines = normalized.split("\n");
  const firstLine = lines[0] ?? "";
  const looksLikeVtt =
    firstLine === "WEBVTT" ||
    firstLine.startsWith("WEBVTT ") ||
    firstLine.startsWith("WEBVTT\t");

  let resolvedFormat: ResolvedSubtitleFormat;
  if (options.format === "auto") {
    resolvedFormat = looksLikeVtt ? "vtt" : "srt";
  } else {
    resolvedFormat = options.format;
  }

  let bodyStartLineIndex = 0;
  if (resolvedFormat === "vtt") {
    if (!looksLikeVtt) {
      return {
        ok: false,
        format: "vtt",
        cues: [],
        errors: [
          {
            cue: null,
            line: 1,
            message:
              'WebVTT input must start with "WEBVTT" on line 1 (or switch format to Auto/SRT).',
          },
        ],
      };
    }
    if (firstLine.trim() !== "WEBVTT") {
      pushError({
        cue: null,
        line: 1,
        message:
          "Unsupported WebVTT header metadata on line 1. Use a plain WEBVTT header line only.",
      });
    }
    // Check header lines before the first blank line.
    let i = 1;
    while (i < lines.length && lines[i] !== "") {
      pushError({
        cue: null,
        line: i + 1,
        message: `Unsupported WebVTT header metadata on line ${i + 1}. Leave a blank line after WEBVTT.`,
      });
      i += 1;
    }
    bodyStartLineIndex = i;
  } else if (looksLikeVtt) {
    return {
      ok: false,
      format: "srt",
      cues: [],
      errors: [
        {
          cue: null,
          line: 1,
          message:
            'Input starts with a "WEBVTT" header. Switch format to Auto or WebVTT to import it.',
        },
      ],
    };
  }

  const blocks = groupBlocks(lines, bodyStartLineIndex);
  if (blocks.length === 0) {
    return {
      ok: false,
      format: resolvedFormat,
      cues: [],
      errors:
        errors.length > 0
          ? errors
          : [
              {
                cue: null,
                line: bodyStartLineIndex + 1,
                message: "No caption cues found in subtitle input.",
              },
            ],
    };
  }

  const cues: CaptionCue[] = [];
  let prevEndMs: number | null = null;
  let cueCount = 0;

  for (const block of blocks) {
    const first = block.lines[0]!;
    if (resolvedFormat === "vtt") {
      if (/^STYLE(?:\s|$)/.test(first.text)) {
        pushError({
          cue: null,
          line: first.lineNo,
          message: `Unsupported WebVTT STYLE block at line ${first.lineNo}. Remove styling blocks before importing.`,
        });
        continue;
      }
      if (/^REGION(?:\s|$)/.test(first.text)) {
        pushError({
          cue: null,
          line: first.lineNo,
          message: `Unsupported WebVTT REGION block at line ${first.lineNo}. Remove region blocks before importing.`,
        });
        continue;
      }
      if (/^NOTE(?:\s|$)/.test(first.text)) {
        pushError({
          cue: null,
          line: first.lineNo,
          message: `Unsupported WebVTT NOTE block at line ${first.lineNo}. Remove comments before importing.`,
        });
        continue;
      }
    }

    cueCount += 1;
    let timingLine: LineEntry | null = null;
    let textLines: LineEntry[] = [];

    if (resolvedFormat === "srt") {
      if (first.text.includes("-->")) {
        pushError({
          cue: cueCount,
          line: first.lineNo,
          message: `Cue ${cueCount} (line ${first.lineNo}) is missing a positive numeric SRT index before the timing line.`,
        });
        timingLine = first;
        textLines = block.lines.slice(1);
      } else {
        if (!SRT_INDEX_RE.test(first.text)) {
          pushError({
            cue: cueCount,
            line: first.lineNo,
            message: `Cue ${cueCount} (line ${first.lineNo}) has an invalid SRT index "${first.text.slice(0, 24)}". Use a positive whole number.`,
          });
        }
        if (block.lines.length < 2 || !block.lines[1]!.text.includes("-->")) {
          pushError({
            cue: cueCount,
            line: block.lines[1]?.lineNo ?? first.lineNo,
            message: `Cue ${cueCount} (line ${block.lines[1]?.lineNo ?? first.lineNo}) is missing a valid timing line with "-->".`,
          });
          continue;
        }
        timingLine = block.lines[1]!;
        textLines = block.lines.slice(2);
      }
    } else if (first.text.includes("-->")) {
      timingLine = first;
      textLines = block.lines.slice(1);
    } else if (
      block.lines.length >= 2 &&
      block.lines[1]!.text.includes("-->")
    ) {
      if (CONTROL_CHAR_RE.test(first.text) || first.text.includes("\uFEFF")) {
        pushError({
          cue: cueCount,
          line: first.lineNo,
          message: `Cue ${cueCount} identifier (line ${first.lineNo}) contains unsupported control characters.`,
        });
      }
      timingLine = block.lines[1]!;
      textLines = block.lines.slice(2);
    } else {
      pushError({
        cue: cueCount,
        line: first.lineNo,
        message: `Cue ${cueCount} (line ${first.lineNo}) is missing a WebVTT timing line with "-->".`,
      });
      continue;
    }

    const parts = timingLine.text.split("-->");
    if (parts.length !== 2) {
      pushError({
        cue: cueCount,
        line: timingLine.lineNo,
        message: `Cue ${cueCount} (line ${timingLine.lineNo}) has a malformed timing line.`,
      });
      continue;
    }

    const startPart = parts[0]!.trim();
    const afterArrow = parts[1]!.trim();
    const rightMatch = /^(\S+)([\s\S]*)$/.exec(afterArrow);
    const endPart = rightMatch ? rightMatch[1]! : "";
    const trailingSettings = rightMatch ? rightMatch[2]!.trim() : "";

    if (trailingSettings.length > 0) {
      pushError({
        cue: cueCount,
        line: timingLine.lineNo,
        message: `Cue ${cueCount} (line ${timingLine.lineNo}) contains unsupported cue settings ("${trailingSettings.slice(0, 32)}"). Remove positioning or styling settings.`,
      });
    }

    const startMs = parseTimestampMs(startPart, resolvedFormat);
    const endMs = parseTimestampMs(endPart, resolvedFormat);
    const expectedFmt =
      resolvedFormat === "srt" ? "HH:MM:SS,mmm" : "MM:SS.mmm or HH:MM:SS.mmm";

    if (startMs === null || endMs === null) {
      pushError({
        cue: cueCount,
        line: timingLine.lineNo,
        message: `Cue ${cueCount} (line ${timingLine.lineNo}) has an invalid timestamp. Expected ${expectedFmt}.`,
      });
    } else {
      if (endMs <= startMs) {
        pushError({
          cue: cueCount,
          line: timingLine.lineNo,
          message: `Cue ${cueCount} (line ${timingLine.lineNo}) end time must be after start time.`,
        });
      }
      if (endMs > durationMs) {
        pushError({
          cue: cueCount,
          line: timingLine.lineNo,
          message: `Cue ${cueCount} (line ${timingLine.lineNo}) ends at ${msToSeconds(endMs).toFixed(3)}s, exceeding the scene duration of ${msToSeconds(durationMs).toFixed(3)}s.`,
        });
      }
      if (prevEndMs !== null && startMs < prevEndMs) {
        pushError({
          cue: cueCount,
          line: timingLine.lineNo,
          message: `Cue ${cueCount} (line ${timingLine.lineNo}) starts at ${msToSeconds(startMs).toFixed(3)}s before cue ${cueCount - 1} ends at ${msToSeconds(prevEndMs).toFixed(3)}s (out of order or overlapping).`,
        });
      }
      prevEndMs = Math.max(prevEndMs ?? endMs, endMs);
    }

    const cueErrors: SubtitleParseError[] = [];
    const cueText = validateCueTextLines(cueCount, textLines, cueErrors);
    for (const err of cueErrors) pushError(err);

    if (startMs !== null && endMs !== null && cueText !== null) {
      cues.push({
        start: msToSeconds(startMs),
        end: msToSeconds(endMs),
        text: cueText,
      });
    }
  }

  if (cueCount > MAX_CAPTION_CUES) {
    errors.unshift({
      cue: null,
      line: null,
      message: `Found ${cueCount} cues, which exceeds the maximum of ${MAX_CAPTION_CUES} timed caption cues per scene. No cues were dropped.`,
    });
  }

  if (errors.length > 0 || cues.length === 0) {
    return {
      ok: false,
      format: resolvedFormat,
      cues: [],
      errors:
        errors.length > 0
          ? errors
          : [
              {
                cue: null,
                line: 1,
                message: "No valid caption cues were found.",
              },
            ],
    };
  }

  return {
    ok: true,
    format: resolvedFormat,
    cues,
    errors: [],
  };
}

export function exportSceneSubtitles(
  cues: CaptionCue[],
  duration: number,
  format: ResolvedSubtitleFormat,
  sceneNumber: number,
): SubtitleExportResult {
  if (!Array.isArray(cues) || cues.length === 0) {
    return {
      ok: false,
      error: "Add at least one valid timed caption cue before exporting.",
    };
  }
  if (cues.length > MAX_CAPTION_CUES) {
    return {
      ok: false,
      error: `Cannot export more than ${MAX_CAPTION_CUES} timed caption cues per scene.`,
    };
  }
  const durationMs = parseDurationMs(duration);
  if (durationMs === null) {
    return {
      ok: false,
      error:
        "Scene duration must be a valid number between 1 and 60 seconds before exporting.",
    };
  }

  let prevEndMs: number | null = null;
  const serializedBlocks: string[] = [];

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i]!;
    const cueNum = i + 1;
    const startMs = toMs(cue.start);
    const endMs = toMs(cue.end);
    if (startMs === null || endMs === null) {
      return {
        ok: false,
        error: `Cue ${cueNum} has an invalid timestamp. Fix timed captions before exporting.`,
      };
    }
    if (endMs <= startMs) {
      return {
        ok: false,
        error: `Cue ${cueNum} end time must be after start time before exporting.`,
      };
    }
    if (endMs > durationMs) {
      return {
        ok: false,
        error: `Cue ${cueNum} exceeds the scene duration. Fix timing before exporting.`,
      };
    }
    if (prevEndMs !== null && startMs < prevEndMs) {
      return {
        ok: false,
        error: `Cue ${cueNum} overlaps or is out of order with cue ${cueNum - 1}. Fix timing before exporting.`,
      };
    }
    prevEndMs = endMs;

    if (typeof cue.text !== "string") {
      return {
        ok: false,
        error: `Cue ${cueNum} text is invalid.`,
      };
    }
    if (cue.text.length === 0 || cue.text.trim().length === 0) {
      return {
        ok: false,
        error: `Cue ${cueNum} text is empty. Fix it before exporting.`,
      };
    }
    if (cue.text !== cue.text.trim()) {
      return {
        ok: false,
        error: `Cue ${cueNum} has leading or trailing whitespace that cannot be preserved cleanly by the plain subtitle subset. Trim it before exporting.`,
      };
    }
    if (cue.text.length > MAX_SUBTITLE_CUE_TEXT_LENGTH) {
      return {
        ok: false,
        error: `Cue ${cueNum} exceeds the ${MAX_SUBTITLE_CUE_TEXT_LENGTH}-character limit.`,
      };
    }
    if (
      cue.text.includes("\r") ||
      cue.text.includes("\uFEFF") ||
      CONTROL_CHAR_RE.test(cue.text)
    ) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains control characters or CR/BOM that cannot be exported losslessly.`,
      };
    }
    if (BLANK_LINE_INSIDE_RE.test(cue.text)) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains a blank line, which would split the cue in ${format.toUpperCase()}. Remove the blank line before exporting.`,
      };
    }
    if (cue.text.includes("-->")) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains "-->", which conflicts with ${format.toUpperCase()} timing lines.`,
      };
    }
    if (MARKUP_RE.test(cue.text)) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains tag-like markup that cannot round-trip in the plain subtitle subset.`,
      };
    }
    if (ENTITY_RE.test(cue.text)) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains an HTML entity that cannot round-trip in the plain subtitle subset.`,
      };
    }
    const textLines = cue.text.split("\n");
    if (textLines.some((line) => VTT_RESERVED_LINE_RE.test(line))) {
      return {
        ok: false,
        error: `Cue ${cueNum} contains a line starting with NOTE, STYLE, or REGION, which cannot round-trip safely in WebVTT.`,
      };
    }

    const startStamp =
      format === "srt"
        ? formatSrtTimestamp(startMs)
        : formatVttTimestamp(startMs);
    const endStamp =
      format === "srt" ? formatSrtTimestamp(endMs) : formatVttTimestamp(endMs);
    serializedBlocks.push(
      `${cueNum}\n${startStamp} --> ${endStamp}\n${cue.text}`,
    );
  }

  const content =
    format === "vtt"
      ? `WEBVTT\n\n${serializedBlocks.join("\n\n")}\n`
      : `${serializedBlocks.join("\n\n")}\n`;

  // Confirm exact round-trip fidelity before offering the download.
  const recheck = parseSceneSubtitles(content, { format, duration });
  if (!recheck.ok || recheck.cues.length !== cues.length) {
    return {
      ok: false,
      error: `Scene captions could not round-trip cleanly as ${format.toUpperCase()}. Adjust the highlighted text or timing and try again.`,
    };
  }
  for (let i = 0; i < cues.length; i += 1) {
    const a = cues[i]!;
    const b = recheck.cues[i]!;
    if (
      toMs(a.start) !== toMs(b.start) ||
      toMs(a.end) !== toMs(b.end) ||
      a.text !== b.text
    ) {
      return {
        ok: false,
        error: `Scene captions could not preserve exact text and timing in ${format.toUpperCase()}. Nothing was exported.`,
      };
    }
  }

  return {
    ok: true,
    format,
    filename: safeSceneSubtitleFilename(sceneNumber, format),
    mimeType:
      format === "vtt" ? "text/vtt;charset=utf-8" : "text/plain;charset=utf-8",
    content,
    cueCount: cues.length,
  };
}
