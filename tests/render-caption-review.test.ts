import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildCaptionMatches,
  buildCaptionReviewSummary,
  findActiveCaptionAtPosition,
  hasValidSceneTimeline,
} from "../apps/web/app/render-caption-helpers";

describe("Batch B — Saved render caption review & navigation helpers", () => {
  const scenes = [
    {
      duration: 0.1,
      purpose: "Opening hook 日本語",
      caption: "Repeat line",
    },
    {
      duration: 0.2,
      purpose: "Second scene only MATCH_PURPOSE",
      caption: "UNUSED_FALLBACK",
      captionCues: [
        { start: 0, end: 0.1, text: "Repeat line" },
        {
          start: 0.1,
          end: 0.2,
          text: "A".repeat(95),
        },
      ],
    },
    {
      duration: 3,
      purpose: "Third scene",
      caption: "",
      captionCues: [
        { start: 0.5, end: 1.5, text: "नमस्ते हिंदी Cafe\u0301" },
        {
          start: 2,
          end: 2.3,
          text: "Super fast cue text!",
        },
      ],
    },
  ];

  it("render-review.tsx wires follow playback, caption-only match navigation, and read-only RenderCaptionSummary", () => {
    const source = readFileSync(
      resolve("apps/web/app/render-review.tsx"),
      "utf8",
    );
    assert.match(source, /RenderCaptionSummary/);
    assert.match(source, /Previous caption match/);
    assert.match(source, /Next caption match/);
    assert.match(source, /Follow playback/);
  });

  it("validates scene durations strictly without inventing timings", () => {
    assert.equal(hasValidSceneTimeline(scenes), true);
    assert.equal(hasValidSceneTimeline([]), false);
    assert.equal(
      hasValidSceneTimeline([{ duration: 0, purpose: "Zero", caption: "" }]),
      false,
    );
    assert.equal(
      hasValidSceneTimeline([
        { duration: Number.NaN, purpose: "Bad", caption: "" },
      ]),
      false,
    );
    assert.equal(
      hasValidSceneTimeline([{ duration: -1, purpose: "Neg", caption: "" }]),
      false,
    );
  });

  it("matches repeated identical captions distinctly with exact cumulative offsets, preserves scene-only search exclusion, and tags SRT-only vs burned-in", () => {
    const repeatedSrt = buildCaptionMatches(scenes, "Repeat line", false);
    assert.equal(repeatedSrt.length, 2);
    assert.equal(repeatedSrt[0]!.key, "0:0");
    assert.equal(repeatedSrt[0]!.captionSource, "srt-only");
    assert.equal(repeatedSrt[1]!.key, "1:0");
    assert.equal(repeatedSrt[1]!.captionSource, "srt-only");
    assert.ok(Math.abs(repeatedSrt[1]!.start - 0.1) < 1e-6);

    const burned = buildCaptionMatches(scenes, "café", true);
    assert.equal(burned.length, 1);
    assert.equal(burned[0]!.captionSource, "burned-in");
    assert.ok(Math.abs(burned[0]!.start - 0.8) < 1e-6);

    // Scene-only purpose match produces 0 caption matches (while generic matches keeps it)
    assert.deepEqual(buildCaptionMatches(scenes, "MATCH_PURPOSE", false), []);
    // Unused fallback never matches
    assert.deepEqual(buildCaptionMatches(scenes, "UNUSED_FALLBACK", false), []);
    // Invalid scene timeline returns empty without inventing offsets
    assert.deepEqual(
      buildCaptionMatches(
        [{ duration: Number.NaN, purpose: "Bad", caption: "Repeat line" }],
        "Repeat line",
        false,
      ),
      [],
    );
  });

  it("evaluates active cue strictly on half-open [start, end) boundaries avoiding float accumulation drift and returning null in gaps", () => {
    // 0.1 + 0.2 = 0.30000000000000004 in JS floats; exact boundary at 0.3 must be null (gap before 0.8)
    assert.equal(findActiveCaptionAtPosition(scenes, 0)?.key, "0:0");
    assert.equal(findActiveCaptionAtPosition(scenes, 0.0999)?.key, "0:0");
    assert.equal(findActiveCaptionAtPosition(scenes, 0.1)?.key, "1:0");
    assert.equal(findActiveCaptionAtPosition(scenes, 0.2)?.key, "1:1");
    assert.equal(findActiveCaptionAtPosition(scenes, 0.3), null);
    assert.equal(findActiveCaptionAtPosition(scenes, 0.7999), null);
    assert.equal(findActiveCaptionAtPosition(scenes, 0.8)?.key, "2:0");
    assert.equal(findActiveCaptionAtPosition(scenes, 1.7999)?.key, "2:0");
    assert.equal(findActiveCaptionAtPosition(scenes, 1.8), null);
    assert.equal(findActiveCaptionAtPosition(scenes, 2.3)?.key, "2:1");
    assert.equal(findActiveCaptionAtPosition(scenes, 2.6), null);
    assert.equal(findActiveCaptionAtPosition(scenes, -0.5), null);
    assert.equal(findActiveCaptionAtPosition(scenes, Number.NaN), null);
  });

  it("builds read-only readability hints using captionReadabilityHint and counts unavailable cue timings honestly", () => {
    const summary = buildCaptionReviewSummary(scenes, false);
    assert.equal(summary.timelineValid, true);
    assert.equal(summary.totalScenes, 3);
    assert.equal(summary.totalCues, 5);
    assert.equal(summary.fallbackCueCount, 1);
    assert.equal(summary.timedCueCount, 4);
    assert.equal(summary.captionSource, "srt-only");
    assert.ok(summary.hints.length >= 2);
    assert.ok(
      summary.hints.some((h) => h.key === "1:1" && /Long cue/i.test(h.warning)),
    );
    assert.ok(
      summary.hints.some(
        (h) => h.key === "2:1" && /Fast reading pace/i.test(h.warning),
      ),
    );

    const badCueSummary = buildCaptionReviewSummary(
      [
        {
          duration: 3,
          purpose: "Bad cue",
          caption: "",
          captionCues: [
            { start: Number.NaN, end: 1, text: "Invalid timing" },
            { start: 1, end: 2, text: "Valid short" },
          ],
        },
      ],
      true,
    );
    assert.equal(badCueSummary.unavailableTimingCount, 1);
    assert.equal(badCueSummary.hints.length, 0);
  });
});
