import assert from "node:assert/strict";
import { test } from "node:test";
import { create } from "fontkit";
import { sceneSchema } from "../packages/core/ai";
import { renderSegmentCacheKey } from "../packages/core/render-cache";
import {
  createRenderFontPlan,
  readRenderFont,
} from "../packages/core/render-font";
import { layoutRenderText } from "../packages/core/render-text-layout";
import { renderOptions, sha256 } from "../packages/core/media";
import { cjkFontPath } from "./fixtures/cjk-batch";

const options = renderOptions.parse({ captions: true, cjkLanguage: "ja" });
const scene = sceneSchema.parse({
  id: "selector-layout-cache",
  purpose: "",
  duration: 1,
  voiceover: "",
  visual: "",
  onScreenText: "骨",
  caption: "",
  transition: "Cut",
  music: "",
  sfx: "",
  cta: "",
});

test("scene cache retains exact BMP/supplementary selector text and caption identity", () => {
  const key = (
    onScreenText: string,
    caption = "",
    fontHash = "font-a",
    cjkLanguage: "ja" | "zh-Hans" = "ja",
    shapingRuntime = "runtime-a",
  ) => {
    const current = { ...scene, onScreenText, caption };
    return renderSegmentCacheKey({
      scene: current,
      options: { ...options, cjkLanguage },
      fontHashes: [fontHash],
      shapingRuntime,
      width: 720,
      height: 1280,
      overlays: [onScreenText, caption]
        .filter(Boolean)
        .map((text) => ({ text })),
    });
  };
  const base = key("骨");
  const selectors = ["\ufe00", "\ufe0f", "\u{e0100}", "\u{e01ef}"];
  const titleKeys = selectors.map((selector) => key(`骨${selector}`));
  assert.equal(new Set([base, ...titleKeys]).size, 5);
  assert.equal(
    new Set(selectors.map((selector) => key("骨", `骨${selector}`))).size,
    4,
  );
  assert.notEqual(key("骨", "骨\ufe00"), key("骨", "骨\u{e0100}"));
  assert.notEqual(base, key("骨", "", "font-b"));
  assert.notEqual(base, key("骨", "", "font-a", "zh-Hans"));
  assert.notEqual(base, key("骨", "", "font-a", "ja", "runtime-b"));
  assert.equal(base, key("骨"), "unchanged scene reuses the same cache key");

  const plain = { ...scene, onScreenText: "A" };
  const unchangedPlainKey = sha256(
    JSON.stringify({
      version: "mos-render-10-joiner-controls",
      fonts: ["font-a"],
      shapingRuntime: undefined,
      width: 720,
      height: 1280,
      background: options.background,
      textPlacement: options.textPlacement,
      textBackdrop: "black-0.85-v1",
      captions: [],
      cjkLanguage: undefined,
      text: "A",
      duration: plain.duration,
      transition: "cut",
      visual: null,
      visualFit: null,
      cameraMotion: null,
      audio: null,
    }),
  );
  assert.equal(
    renderSegmentCacheKey({
      scene: plain,
      options,
      fontHashes: ["font-a"],
      shapingRuntime: "runtime-a",
      width: 720,
      height: 1280,
      overlays: [{ text: "A" }],
    }),
    unchangedPlainKey,
    "ordinary scene cache identity is unchanged",
  );
});

test("CJK layout keeps declared selector graphemes and rejects missing pairs", async () => {
  const bytes = await readRenderFont(cjkFontPath("jp"));
  const face = create(bytes) as any;
  const plan = createRenderFontPlan(bytes, [], options);
  for (const selectorCodePoint of [0xfe00, 0xe0100]) {
    const record = face._cmapProcessor.uvs.varSelectors
      .toArray()
      .find((item: any) => item.varSelector === selectorCodePoint);
    assert.ok(record);
    const mapped = record.nonDefaultUVS.find(
      (item: any) =>
        item.glyphID > 0 &&
        item.glyphID !== face.glyphForCodePoint(item.unicodeValue).id,
    );
    assert.ok(mapped, "fixture provides an alternate glyph");
    const text = String.fromCodePoint(mapped.unicodeValue, selectorCodePoint);
    const shaped = plan.shapeText(text, 0, "hani");
    assert.equal(shaped.paths.length, 1);
    const measured = plan.measureText(text, 0, "hani");
    assert.ok(Number.isFinite(measured.width) && measured.width > 0);
    assert.equal(
      layoutRenderText(text, "selector", plan, 1080, 1080, 32).text,
      text,
    );

    const defaultRange = record.defaultUVS.find((range: any) =>
      Array.from(
        { length: range.additionalCount + 1 },
        (_, offset) =>
          face.glyphForCodePoint(range.startUnicodeValue + offset).id,
      ).some((id) => id > 0),
    );
    assert.ok(defaultRange, "fixture provides a declared default pair");
    const defaultBase = Array.from(
      { length: defaultRange.additionalCount + 1 },
      (_, offset) => defaultRange.startUnicodeValue + offset,
    ).find((point) => face.glyphForCodePoint(point).id > 0)!;
    const defaultText = String.fromCodePoint(defaultBase, selectorCodePoint);
    assert.equal(plan.shapeText(defaultText, 0, "hani").paths.length, 1);
  }
  for (const text of ["一\ufe00", "\u4e06\u{e0100}", "一\ufe0f"]) {
    assert.throws(
      () => plan.measureText(text, 0, "hani"),
      /shaped text has glyphs missing/,
    );
  }
});
