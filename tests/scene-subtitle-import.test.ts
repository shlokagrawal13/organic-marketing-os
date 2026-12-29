import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MAX_CAPTION_CUES,
  MAX_SUBTITLE_FILE_BYTES,
  MAX_SUBTITLE_TEXT_LENGTH,
  decodeSubtitleBytes,
  exportSceneSubtitles,
  formatSrtTimestamp,
  formatVttTimestamp,
  isSubtitleBindingCurrent,
  parseSceneSubtitles,
  safeSceneSubtitleFilename,
  subtitleSourceKey,
  type SceneSubtitleBinding,
} from "../apps/web/app/scene-subtitle-helpers";

describe("Batch A — Scene subtitle import/export helpers & regression contracts", () => {
  it("caption-editor.tsx mounts SceneSubtitlePanel and preserves existing shift/split/merge controls", () => {
    const source = readFileSync(
      resolve("apps/web/app/caption-editor.tsx"),
      "utf8",
    );
    assert.match(source, /SceneSubtitlePanel/);
    assert.match(source, /Apply shift/);
    assert.match(source, /Split cue/);
    assert.match(source, /Merge cue/);
  });

  it("decodes UTF-8 bytes safely, strips single leading BOM, and rejects oversized or invalid UTF-8 bytes before parsing", () => {
    const okBytes = new TextEncoder().encode(
      "\uFEFF1\r\n00:00:00,000 --> 00:00:01,500\r\nनमस्ते 日本語 🎬\r\n",
    );
    const ok = decodeSubtitleBytes(okBytes);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.text.startsWith("\uFEFF"), false);
      assert.match(ok.text, /नमस्ते 日本語 🎬/);
    }

    // Invalid UTF-8 byte sequence (0xFF 0xFE) must fail instead of inserting U+FFFD
    const badUtf8 = decodeSubtitleBytes(new Uint8Array([0xff, 0xfe, 0x41]));
    assert.equal(badUtf8.ok, false);

    // Oversized bytes rejected strictly before decoding
    const oversized = new Uint8Array(MAX_SUBTITLE_FILE_BYTES + 1);
    const tooBig = decodeSubtitleBytes(oversized);
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) {
      assert.match(tooBig.error, /exceeds/i);
    }
  });

  it("parses valid UTF-8 SRT and plain WebVTT with CRLF, BOM, multiline text, Hindi, Japanese, emoji, and exact ms precision", () => {
    const srt =
      "\uFEFF1\r\n00:00:00,125 --> 00:00:01,500\r\nनमस्ते दुनिया\r\nदूसरी पंक्ति\r\n\r\n2\r\n00:00:01,500 --> 00:00:03,005\r\n日本語テスト 👨‍👩‍👧‍👦\r\n";
    const parsedSrt = parseSceneSubtitles(srt, { format: "auto", duration: 4 });
    assert.equal(parsedSrt.ok, true);
    if (parsedSrt.ok) {
      assert.equal(parsedSrt.format, "srt");
      assert.equal(parsedSrt.cues.length, 2);
      assert.deepEqual(parsedSrt.cues[0], {
        start: 0.125,
        end: 1.5,
        text: "नमस्ते दुनिया\nदूसरी पंक्ति",
      });
      assert.deepEqual(parsedSrt.cues[1], {
        start: 1.5,
        end: 3.005,
        text: "日本語テスト 👨‍👩‍👧‍👦",
      });
    }

    const vtt =
      "\uFEFFWEBVTT\r\n\r\nintro-1\r\n00:00.250 --> 00:01.750\r\nLine one\r\nLine two\r\n\r\n00:00:02.000 --> 00:00:03.999\r\nCafé 🚀\r\n";
    const parsedVtt = parseSceneSubtitles(vtt, { format: "vtt", duration: 4 });
    assert.equal(parsedVtt.ok, true);
    if (parsedVtt.ok) {
      assert.equal(parsedVtt.format, "vtt");
      assert.equal(parsedVtt.cues.length, 2);
      assert.deepEqual(parsedVtt.cues[0], {
        start: 0.25,
        end: 1.75,
        text: "Line one\nLine two",
      });
      assert.deepEqual(parsedVtt.cues[1], {
        start: 2,
        end: 3.999,
        text: "Café 🚀",
      });
    }
  });

  it("rejects markup, entities, cue settings, NOTE/STYLE/REGION blocks, corrupt timestamps, controls, excessive input, empty/over-limit/overlapping/out-of-order/out-of-duration cues", () => {
    const cases: Array<{
      label: string;
      text: string;
      format: "auto" | "srt" | "vtt";
      duration: number;
      match: RegExp;
    }> = [
      {
        label: "SRT HTML markup",
        text: "1\n00:00:00,000 --> 00:00:01,000\n<i>Italic</i>",
        format: "srt",
        duration: 5,
        match: /markup|line 3/i,
      },
      {
        label: "VTT voice/timestamp tag",
        text: "WEBVTT\n\n00:00.000 --> 00:01.000\n<v Speaker>Hello</v>",
        format: "vtt",
        duration: 5,
        match: /markup|line 4/i,
      },
      {
        label: "HTML entity",
        text: "1\n00:00:00,000 --> 00:00:01,000\nA &amp; B",
        format: "srt",
        duration: 5,
        match: /entit/i,
      },
      {
        label: "VTT cue settings",
        text: "WEBVTT\n\n00:00.000 --> 00:01.000 align:start position:10%\nHello",
        format: "vtt",
        duration: 5,
        match: /settings/i,
      },
      {
        label: "SRT cue settings",
        text: "1\n00:00:00,000 --> 00:00:01,000 X1:0 Y1:0\nHello",
        format: "srt",
        duration: 5,
        match: /settings/i,
      },
      {
        label: "VTT STYLE block",
        text: "WEBVTT\n\nSTYLE\n::cue { color: red; }\n\n00:00.000 --> 00:01.000\nHi",
        format: "vtt",
        duration: 5,
        match: /STYLE/i,
      },
      {
        label: "VTT NOTE block",
        text: "WEBVTT\n\nNOTE internal comment\n\n00:00.000 --> 00:01.000\nHi",
        format: "vtt",
        duration: 5,
        match: /NOTE/i,
      },
      {
        label: "VTT REGION block",
        text: "WEBVTT\n\nREGION\nid:r1\n\n00:00.000 --> 00:01.000\nHi",
        format: "vtt",
        duration: 5,
        match: /REGION/i,
      },
      {
        label: "VTT header metadata",
        text: "WEBVTT\nKind: captions\n\n00:00.000 --> 00:01.000\nHi",
        format: "vtt",
        duration: 5,
        match: /header|metadata/i,
      },
      {
        label: "Corrupt timestamp (dot in SRT)",
        text: "1\n00:00:00.000 --> 00:00:01.000\nHi",
        format: "srt",
        duration: 5,
        match: /timestamp/i,
      },
      {
        label: "Corrupt timestamp (seconds 60)",
        text: "1\n00:00:60,000 --> 00:01:01,000\nHi",
        format: "srt",
        duration: 60,
        match: /timestamp/i,
      },
      {
        label: "Invalid scene duration (>60)",
        text: "1\n00:00:00,000 --> 00:00:01,000\nHi",
        format: "srt",
        duration: 65,
        match: /duration/i,
      },
      {
        label: "Control character",
        text: "1\n00:00:00,000 --> 00:00:01,000\nHello\u0007World",
        format: "srt",
        duration: 5,
        match: /control/i,
      },
      {
        label: "Empty cue text",
        text: "1\n00:00:00,000 --> 00:00:01,000\n   ",
        format: "srt",
        duration: 5,
        match: /empty/i,
      },
      {
        label: "End <= Start",
        text: "1\n00:00:01,500 --> 00:00:01,500\nHi",
        format: "srt",
        duration: 5,
        match: /after.*start/i,
      },
      {
        label: "Out-of-order cues",
        text: "1\n00:00:02,000 --> 00:00:03,000\nSecond\n\n2\n00:00:00,000 --> 00:00:01,000\nFirst",
        format: "srt",
        duration: 5,
        match: /order|overlap/i,
      },
      {
        label: "Overlapping cues",
        text: "1\n00:00:00,000 --> 00:00:02,000\nFirst\n\n2\n00:00:01,500 --> 00:00:03,000\nSecond",
        format: "srt",
        duration: 5,
        match: /overlap/i,
      },
      {
        label: "Exceeds scene duration",
        text: "1\n00:00:00,000 --> 00:00:05,001\nToo late",
        format: "srt",
        duration: 5,
        match: /duration/i,
      },
      {
        label: "Cue text > 300 chars",
        text: `1\n00:00:00,000 --> 00:00:01,000\n${"a".repeat(301)}`,
        format: "srt",
        duration: 5,
        match: /300/,
      },
      {
        label: "Non-numeric SRT index",
        text: "abc\n00:00:00,000 --> 00:00:01,000\nHello",
        format: "srt",
        duration: 5,
        match: /index|number/i,
      },
      {
        label: "Excessive text length",
        text: "a".repeat(MAX_SUBTITLE_TEXT_LENGTH + 1),
        format: "auto",
        duration: 5,
        match: /exceeds/i,
      },
      {
        label: "Embedded timing arrow inside body",
        text: "1\n00:00:00,000 --> 00:00:01,000\n00:00:01,000 --> 00:00:02,000",
        format: "srt",
        duration: 5,
        match: /blank line|timing|-->/i,
      },
      {
        label:
          "Duplicate SRT index numbers allowed? Reject corrupted negative index",
        text: "0\n00:00:00,000 --> 00:00:01,000\nZero index",
        format: "srt",
        duration: 5,
        match: /index|positive/i,
      },
    ];

    for (const tc of cases) {
      const res = parseSceneSubtitles(tc.text, {
        format: tc.format,
        duration: tc.duration,
      });
      assert.equal(res.ok, false, `Expected failure for case: ${tc.label}`);
      if (!res.ok) {
        assert.ok(res.errors.length > 0, `Expected errors for ${tc.label}`);
        assert.match(
          res.errors.map((e) => e.message).join(" | "),
          tc.match,
          `Unexpected error message for ${tc.label}: ${JSON.stringify(res.errors)}`,
        );
      }
    }

    // >60 cues rejected with no silent dropping
    const sixtyOne = Array.from(
      { length: MAX_CAPTION_CUES + 1 },
      (_, i) =>
        `${i + 1}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i).padStart(2, "0")},500\nCue ${i + 1}`,
    ).join("\n\n");
    const overCues = parseSceneSubtitles(sixtyOne, {
      format: "srt",
      duration: 60,
    });
    assert.equal(overCues.ok, false);
    if (!overCues.ok) {
      assert.match(overCues.errors[0]!.message, /60/);
    }
  });

  it("exports safe round-trippable scene SRT and VTT, rejects non-round-trippable text, and uses safe filenames without private metadata", () => {
    assert.equal(formatSrtTimestamp(3723456), "01:02:03,456");
    assert.equal(formatVttTimestamp(3723456), "01:02:03.456");
    assert.equal(safeSceneSubtitleFilename(3, "srt"), "scene-03-captions.srt");
    assert.equal(safeSceneSubtitleFilename(12, "vtt"), "scene-12-captions.vtt");

    const cues = [
      { start: 0.1, end: 1.45, text: "नमस्ते\nदूसरी पंक्ति" },
      { start: 1.45, end: 3.999, text: "日本語 🎬 café" },
    ];
    for (const format of ["srt", "vtt"] as const) {
      const exp = exportSceneSubtitles(cues, 4, format, 2);
      assert.equal(exp.ok, true);
      if (exp.ok) {
        assert.equal(exp.filename, `scene-02-captions.${format}`);
        const reimported = parseSceneSubtitles(exp.content, {
          format,
          duration: 4,
        });
        assert.equal(reimported.ok, true);
        if (reimported.ok) {
          assert.deepEqual(reimported.cues, cues);
        }
      }
    }

    // Blank line inside cue text cannot round-trip in SRT/VTT without splitting cue blocks
    const blankLine = exportSceneSubtitles(
      [{ start: 0, end: 2, text: "Top\n\nBottom" }],
      4,
      "srt",
      1,
    );
    assert.equal(blankLine.ok, false);

    // Arrow or tag-like markup or entity or untrimmed text rejected rather than silently mutated
    for (const badText of [
      "a --> b",
      "<b>bold</b>",
      "AT &amp; T",
      " leading space",
      "NOTE comment",
    ]) {
      const res = exportSceneSubtitles(
        [{ start: 0, end: 2, text: badText }],
        4,
        "vtt",
        1,
      );
      assert.equal(res.ok, false, `Expected export rejection for ${badText}`);
    }

    // Invalid draft rejected
    assert.equal(
      exportSceneSubtitles([{ start: 2, end: 1, text: "Bad" }], 4, "srt", 1).ok,
      false,
    );
    assert.equal(exportSceneSubtitles([], 4, "srt", 1).ok, false);
  });

  it("binds preview confirmation strictly to workspace, content, scene, revision, duration, cues signature, permission, and epoch", () => {
    const base: SceneSubtitleBinding = {
      workspaceScope: "/workspaces/org-1",
      contentScopeKey: "item:content-1",
      sceneId: "scene-1",
      contentRevision: 2,
      duration: 5,
      cuesSignature: '5|0,1,"hi"',
      authorized: true,
      epoch: 3,
    };
    assert.equal(isSubtitleBindingCurrent(base, { ...base }), true);
    assert.notEqual(
      subtitleSourceKey(base),
      subtitleSourceKey({ ...base, sceneId: "scene-2" }),
    );
    for (const override of [
      { workspaceScope: "/workspaces/org-2" },
      { contentScopeKey: "item:content-2" },
      { sceneId: "scene-2" },
      { contentRevision: 3 },
      { duration: 4 },
      { cuesSignature: '5|0,2,"hi"' },
      { authorized: false },
      { epoch: 4 },
    ]) {
      assert.equal(
        isSubtitleBindingCurrent(base, { ...base, ...override }),
        false,
      );
    }
  });
});
