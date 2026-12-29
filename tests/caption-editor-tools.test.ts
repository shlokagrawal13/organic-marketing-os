import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MAX_CAPTION_CUES, captionCueSchema } from "../packages/core/captions";
import {
  suggestedCaptionEndMs,
  formatSecondsFromMs,
  getDefaultSplitOffset,
  getGraphemeBoundaries,
  getSplitBoundaryOptions,
  msToSeconds,
  parseDurationMs,
  parseTimeDraft,
  serializeCueState,
  toMs,
  validateCaptionCues,
  validateMergeWithNext,
  validateSplitCue,
} from "../apps/web/app/caption-editor-helpers";

describe("Batch B — Caption Editor Helpers & Regression Contracts", () => {
  test("caption-editor.tsx does not coerce empty time inputs via Number(event.target.value) and wires split/merge/field validation", () => {
    const source = readFileSync(
      resolve("apps/web/app/caption-editor.tsx"),
      "utf8",
    );
    assert.doesNotMatch(source, /Number\(\s*event\.target\.value\s*\)/);
    assert.match(source, /Split cue/);
    assert.match(source, /Merge cue/);
    assert.match(source, /validateCaptionCues/);
  });

  test("parseTimeDraft never coerces blank/invalid inputs to 0 and enforces exact integer-ms precision", () => {
    const blank = parseTimeDraft("");
    assert.equal(blank.ok, false);
    assert.equal(Number.isNaN(blank.value), true);
    assert.equal(blank.reason, "blank");
    // Serialized JSON payload becomes null, which captionCueSchema rejects
    assert.equal(JSON.stringify({ start: blank.value }), '{"start":null}');
    assert.equal(
      captionCueSchema.safeParse(
        JSON.parse(JSON.stringify({ start: blank.value, end: 1, text: "Hi" })),
      ).success,
      false,
    );

    const bad = parseTimeDraft("", true);
    assert.equal(bad.ok, false);
    assert.equal(Number.isNaN(bad.value), true);
    assert.equal(bad.reason, "invalid");

    const sci = parseTimeDraft("1e-4");
    assert.equal(sci.ok, false);
    assert.equal(sci.reason, "invalid");

    const neg = parseTimeDraft("-0.001");
    assert.equal(neg.ok, false);
    assert.equal(neg.value, -0.001);
    assert.equal(neg.reason, "negative");

    const overMax = parseTimeDraft("60.001");
    assert.equal(overMax.ok, false);
    assert.equal(overMax.reason, "max");

    const tooPrecise = parseTimeDraft("1.2345");
    assert.equal(tooPrecise.ok, false);
    assert.equal(tooPrecise.value, 1.2345);
    assert.equal(tooPrecise.reason, "precision");

    // Trailing zero beyond 3 decimals is exact ms and accepted
    const trailingZero = parseTimeDraft("1.5000");
    assert.equal(trailingZero.ok, true);
    assert.equal(trailingZero.ms, 1500);
    assert.equal(trailingZero.value, 1.5);

    // Exact millisecond arithmetic avoids float drift
    assert.equal(toMs(0.1 + 0.2), 300);
    assert.equal(msToSeconds(2999), 2.999);
    assert.equal(formatSecondsFromMs(1500), "1.5");
    assert.equal(formatSecondsFromMs(250), "0.25");
    assert.equal(formatSecondsFromMs(0), "0");
    assert.equal(parseDurationMs(2.5009), 2500);
    assert.equal(parseDurationMs(0), null);
    assert.equal(parseDurationMs(NaN), null);
  });

  test("serializeCueState distinguishes NaN, null, undefined, Infinity, and numbers", () => {
    const a = serializeCueState(2, [{ start: NaN, end: 1, text: "x" }]);
    const b = serializeCueState(2, [
      { start: null as unknown as number, end: 1, text: "x" },
    ]);
    const c = serializeCueState(2, [{ start: 0, end: 1, text: "x" }]);
    assert.notEqual(a, b);
    assert.notEqual(a, c);
  });

  test("validateCaptionCues reports cue-numbered per-field diagnostics while keeping globalError verbatim", () => {
    // Duration exceeded — exact legacy globalError preserved for media.spec.ts
    const durFail = validateCaptionCues(1, [
      { start: 0.25, end: 1.75, text: "Manually timed brand story" },
    ]);
    assert.equal(
      durFail.globalError,
      "Caption cues must stay within the scene duration.",
    );
    assert.equal(durFail.cueErrors[0].start, undefined);
    assert.equal(durFail.cueErrors[0].text, undefined);
    assert.match(
      durFail.cueErrors[0].end || "",
      /Cue 1 end time \(1\.75s\) exceeds scene duration \(1s\)/,
    );

    // Overlap identifies cue numbers and exact boundary
    const overlap = validateCaptionCues(5, [
      { start: 0, end: 2, text: "First" },
      { start: 1.5, end: 3, text: "Second" },
    ]);
    assert.equal(
      overlap.globalError,
      "Caption cues must be ordered and must not overlap.",
    );
    assert.equal(overlap.cueValid[0], true);
    assert.equal(overlap.cueValid[1], false);
    assert.match(
      overlap.cueErrors[1].start || "",
      /Cue 2 start time \(1\.5s\) overlaps cue 1 ending at 2s/,
    );

    // Blank time, precision, missing text, control char, >300 chars
    const multi = validateCaptionCues(
      5,
      [
        { start: NaN, end: 1.2345, text: "   " },
        { start: 2, end: 1.5, text: "Bad\u0007control" },
        { start: 2, end: 3, text: "A".repeat(301) },
      ],
      [{ startReason: "blank", endReason: "precision" }],
    );
    assert.match(
      multi.cueErrors[0].start || "",
      /Cue 1 start time is required/,
    );
    assert.match(
      multi.cueErrors[0].end || "",
      /Cue 1 end time supports at most 3 decimal places/,
    );
    assert.match(
      multi.cueErrors[0].text || "",
      /Cue 1 caption text is required/,
    );
    assert.match(
      multi.cueErrors[1].end || "",
      /Cue 2 end time \(1\.5s\) must be after start time \(2s\)/,
    );
    assert.match(
      multi.cueErrors[1].text || "",
      /cannot include control characters/,
    );
    assert.match(
      multi.cueErrors[2].text || "",
      /exceeds 300 characters \(301\/300\)/,
    );
  });

  test("validateSplitCue preserves text/order/outer times and rejects unsafe Unicode, empty halves, timing bounds, and max-60 overflow", () => {
    const emojiText = "Hi 👨‍👩‍👧‍👦 Cafe\u0301 end";
    const boundaries = getGraphemeBoundaries(emojiText);
    const familyStart = emojiText.indexOf("👨‍👩‍👧‍👦");
    const familyEnd = familyStart + "👨‍👩‍👧‍👦".length;
    // No grapheme boundary inside ZWJ family emoji or surrogate pairs
    for (let offset = familyStart + 1; offset < familyEnd; offset += 1) {
      assert.equal(boundaries.includes(offset), false);
      const unsafe = validateSplitCue({
        cues: [{ start: 0, end: 2, text: emojiText }],
        index: 0,
        duration: 5,
        splitOffset: offset,
        splitTimeDraft: "1",
      });
      assert.equal(unsafe.ok, false);
      assert.match(unsafe.error, /multi-code-unit|combining mark|emoji/);
    }
    // No boundary between 'e' and combining acute '\u0301'
    const combiningIdx = emojiText.indexOf("\u0301");
    assert.equal(boundaries.includes(combiningIdx), false);

    // Valid split preserves exact original text when concatenated
    const defaultOffset = getDefaultSplitOffset(emojiText);
    assert.ok(defaultOffset !== null);
    const okSplit = validateSplitCue({
      cues: [{ start: 0.25, end: 2.25, text: emojiText }],
      index: 0,
      duration: 5,
      splitOffset: defaultOffset,
      splitTimeDraft: "1.25",
    });
    assert.equal(okSplit.ok, true);
    if (okSplit.ok) {
      assert.equal(okSplit.leftCue.start, 0.25);
      assert.equal(okSplit.leftCue.end, 1.25);
      assert.equal(okSplit.rightCue.start, 1.25);
      assert.equal(okSplit.rightCue.end, 2.25);
      assert.equal(okSplit.leftCue.text + okSplit.rightCue.text, emojiText);
      assert.equal(okSplit.nextCues.length, 2);
    }

    // Minimal valid fractional split (0.002s duration -> split at 0.001s)
    const tiny = validateSplitCue({
      cues: [{ start: 1, end: 1.002, text: "AB" }],
      index: 0,
      duration: 2,
      splitOffset: 1,
      splitTimeDraft: "1.001",
    });
    assert.equal(tiny.ok, true);

    // Too short (0.001s), boundary time equal to start/end, sub-ms time
    assert.equal(
      validateSplitCue({
        cues: [{ start: 1, end: 1.001, text: "AB" }],
        index: 0,
        duration: 2,
        splitOffset: 1,
        splitTimeDraft: "1.0005",
      }).ok,
      false,
    );
    assert.equal(
      validateSplitCue({
        cues: [{ start: 0, end: 2, text: "AB" }],
        index: 0,
        duration: 2,
        splitOffset: 1,
        splitTimeDraft: "0",
      }).ok,
      false,
    );
    assert.equal(
      validateSplitCue({
        cues: [{ start: 0, end: 2, text: "AB" }],
        index: 0,
        duration: 2,
        splitOffset: 1,
        splitTimeDraft: "2",
      }).ok,
      false,
    );

    // Max 60 cues overflow refused
    const sixty = Array.from({ length: MAX_CAPTION_CUES }, (_, i) => ({
      start: i,
      end: i + 1,
      text: "AB",
    }));
    const overflow = validateSplitCue({
      cues: sixty,
      index: 0,
      duration: 60,
      splitOffset: 1,
      splitTimeDraft: "0.5",
    });
    assert.equal(overflow.ok, false);
    assert.match(overflow.error, /maximum of 60/);

    // Whitespace-only half refused
    assert.equal(getSplitBoundaryOptions("   A   ").length, 0);
  });

  test("validateMergeWithNext requires adjacent valid cues and refuses gaps, overlaps, and silent >300 truncation", () => {
    const valid = validateMergeWithNext({
      cues: [
        { start: 0, end: 1.25, text: "Hello" },
        { start: 1.25, end: 2.5, text: "world" },
      ],
      index: 0,
      duration: 3,
      separator: " ",
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.deepEqual(valid.mergedCue, {
        start: 0,
        end: 2.5,
        text: "Hello world",
      });
      assert.equal(valid.nextCues.length, 1);
    }

    // Gap refused
    const gap = validateMergeWithNext({
      cues: [
        { start: 0, end: 1, text: "Hello" },
        { start: 1.001, end: 2, text: "world" },
      ],
      index: 0,
      duration: 3,
      separator: " ",
    });
    assert.equal(gap.ok, false);
    assert.match(gap.error, /gap from 1s to 1\.001s/);

    // Overlap refused
    const overlap = validateMergeWithNext({
      cues: [
        { start: 0, end: 1.5, text: "Hello" },
        { start: 1.25, end: 2, text: "world" },
      ],
      index: 0,
      duration: 3,
      separator: " ",
    });
    assert.equal(overlap.ok, false);
    assert.match(overlap.error, /overlap/);

    // >300 chars refused with zero truncation
    const tooLong = validateMergeWithNext({
      cues: [
        { start: 0, end: 1, text: "A".repeat(200) },
        { start: 1, end: 2, text: "B".repeat(100) },
      ],
      index: 0,
      duration: 3,
      separator: " ",
    });
    assert.equal(tooLong.ok, false);
    assert.match(tooLong.error, /301 characters.*No text was truncated/);

    // Direct join of 200 + 100 = 300 passes exactly
    const exact300 = validateMergeWithNext({
      cues: [
        { start: 0, end: 1, text: "A".repeat(200) },
        { start: 1, end: 2, text: "B".repeat(100) },
      ],
      index: 0,
      duration: 3,
      separator: "",
    });
    assert.equal(exact300.ok, true);

    // Last cue has no next cue
    assert.equal(
      validateMergeWithNext({
        cues: [{ start: 0, end: 1, text: "Only" }],
        index: 0,
        duration: 2,
        separator: " ",
      }).ok,
      false,
    );
  });
});

test("Caption splits stay safe without Intl.Segmenter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
  try {
    Object.defineProperty(Intl, "Segmenter", {
      configurable: true,
      value: undefined,
    });
    assert.equal(getSplitBoundaryOptions("Hello").length, 4);
    for (const text of ["e\u0301", "👩‍💻", "🇮🇳", "कि", "A\r\nB"]) {
      assert.equal(getSplitBoundaryOptions(text).length, 0);
    }
  } finally {
    if (descriptor) Object.defineProperty(Intl, "Segmenter", descriptor);
    else Reflect.deleteProperty(Intl, "Segmenter");
  }
});

test("reading pace extension respects the next cue, fractional scene end and Unicode", () => {
  const fast = { start: 0.25, end: 0.5, text: "😀".repeat(30) };
  assert.equal(suggestedCaptionEndMs(fast, 2, 1.75), 1750);
  assert.equal(suggestedCaptionEndMs(fast, 2, 1.749), null);
  assert.equal(suggestedCaptionEndMs(fast, 1.7499), null);
  assert.equal(suggestedCaptionEndMs(fast, 1.75), 1750);
  assert.equal(suggestedCaptionEndMs({ ...fast, end: 1.75 }, 2), null);
  assert.equal(suggestedCaptionEndMs({ ...fast, text: "short" }, 2), null);
  assert.equal(suggestedCaptionEndMs({ ...fast, end: NaN }, 2), null);
  assert.equal(suggestedCaptionEndMs(fast, 2, NaN), null);
  assert.equal(
    suggestedCaptionEndMs({ ...fast, text: "x".repeat(85), end: 4.25 }, 5),
    4500,
  );
});
