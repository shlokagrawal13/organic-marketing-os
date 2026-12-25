import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildRenderReviewMatches,
  clampSeekSeconds,
  isValidVideoDuration,
  normalizeSearchText,
  stepMatchIndex,
  MAX_PREVIEW_RETRIES,
} from "../apps/web/app/render-review-helpers";

describe("Batch A — Render Review Navigation Helpers & Regression Contracts", () => {
  const sampleScenes = [
    {
      duration: 2,
      purpose: "Opening hook 100%_Literal\\Path",
      caption: "Scene-wide fallback 日本語 café",
    },
    {
      duration: 3,
      purpose: "Deep dive",
      caption: "UNUSED_FALLBACK_MUST_NOT_MATCH",
      captionCues: [
        { start: 0.5, end: 1.5, text: "First timed cue हिंदी" },
        { start: 2, end: 2.8, text: "Second Cafe\u0301 cue .*+?[]" },
      ],
    },
    {
      duration: 1,
      purpose: "Silent gap scene",
      caption: "   ",
    },
  ];

  test("normalizes Unicode NFC and matches literal multilingual & regex-special text across purposes and effective cues only", () => {
    assert.equal(
      normalizeSearchText("Cafe\u0301"),
      normalizeSearchText("café"),
    );

    // Unused fallback caption on scene 2 must NOT match when captionCues exist
    assert.deepEqual(
      buildRenderReviewMatches(sampleScenes, "UNUSED_FALLBACK"),
      [],
    );

    // Literal combining accent match matches BOTH fallback "café" (scene 1) and decomposed "Cafe\u0301" (scene 2 cue 2)
    const cafeHits = buildRenderReviewMatches(sampleScenes, "café");
    assert.equal(cafeHits.length, 2);
    assert.equal(cafeHits[0].kind, "caption");
    assert.equal(cafeHits[0].sceneIndex, 0);
    assert.equal(cafeHits[0].cueIndex, 0);
    assert.equal(cafeHits[0].start, 0);
    assert.equal(cafeHits[0].end, 2);
    assert.equal(cafeHits[1].kind, "caption");
    assert.equal(cafeHits[1].sceneIndex, 1);
    assert.equal(cafeHits[1].cueIndex, 1);
    assert.equal(cafeHits[1].start, 4);
    assert.equal(cafeHits[1].end, 4.8);

    // Literal Hindi, Japanese, and regex metacharacters
    assert.equal(buildRenderReviewMatches(sampleScenes, "हिंदी").length, 1);
    assert.equal(buildRenderReviewMatches(sampleScenes, "日本語").length, 1);
    assert.equal(buildRenderReviewMatches(sampleScenes, ".*+?[]").length, 1);
    assert.equal(
      buildRenderReviewMatches(sampleScenes, "100%_Literal\\Path").length,
      1,
    );

    // Empty purpose must NOT match "untitled"
    assert.deepEqual(
      buildRenderReviewMatches(
        [{ duration: 2, purpose: "", caption: "" }],
        "untitled",
      ),
      [],
    );

    // Blank / whitespace query returns zero active search matches
    assert.deepEqual(buildRenderReviewMatches(sampleScenes, "   "), []);
  });

  test("validates real video duration bounds and clamps seek positions safely", () => {
    assert.equal(isValidVideoDuration(NaN), false);
    assert.equal(isValidVideoDuration(Infinity), false);
    assert.equal(isValidVideoDuration(0), false);
    assert.equal(isValidVideoDuration(-3), false);
    assert.equal(isValidVideoDuration(6.25), true);

    assert.equal(clampSeekSeconds(2, NaN), null);
    assert.equal(clampSeekSeconds(2, 0), null);
    assert.equal(clampSeekSeconds(NaN, 6), null);
    assert.equal(clampSeekSeconds(-1, 6), 0);
    assert.equal(clampSeekSeconds(2.5, 6), 2.5);
    assert.equal(clampSeekSeconds(9.9, 6), 6);
  });

  test("steps match index deterministically for previous/next wrapping", () => {
    assert.equal(stepMatchIndex(-1, 0, 1), -1);
    assert.equal(stepMatchIndex(-1, 3, 1), 0);
    assert.equal(stepMatchIndex(-1, 3, -1), 2);
    assert.equal(stepMatchIndex(0, 3, 1), 1);
    assert.equal(stepMatchIndex(2, 3, 1), 0);
    assert.equal(stepMatchIndex(0, 3, -1), 2);
    assert.ok(MAX_PREVIEW_RETRIES >= 3 && MAX_PREVIEW_RETRIES <= 10);
  });

  test("render-review.tsx exposes bounded explicit retry and local search controls", () => {
    const source = readFileSync(
      resolve("apps/web/app/render-review.tsx"),
      "utf8",
    );
    assert.match(source, /Retry preview/);
    assert.match(source, /Search scenes and captions/);
    assert.match(source, /Previous match/);
    assert.match(source, /Next match/);
  });
});
