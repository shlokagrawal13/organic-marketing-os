import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "fontkit";
import sharp from "sharp";
import { sceneSchema } from "../packages/core/ai";
import { glyphOverlaySvg } from "../packages/core/render-glyph-overlay";
import { layoutRenderText } from "../packages/core/render-text-layout";
import {
  renderTextAreas,
  type RenderTextArea,
} from "../packages/core/render-text-placement";
import {
  createRenderFontPlan,
  readRenderFont,
} from "../packages/core/render-font";
import {
  captionSrt,
  renderOptions,
  runProcess,
  validateRenderScenes,
} from "../packages/core/media";
import { cjkFontPath } from "./fixtures/cjk-batch";

const width = 256;
const height = 256;
const options = renderOptions.parse({ cjkLanguage: "ja" });
const captionWidth = 720;
const captionHeight = 1280;
const captionOptions = renderOptions.parse({
  aspect: "9:16",
  captions: true,
  cjkLanguage: "ja",
  textPlacement: "device-safe-v1",
});

function checkCaptionBounds(
  pixels: Buffer,
  area: RenderTextArea,
  name: string,
) {
  let inside = 0;
  let outside = 0;
  for (let index = 0; index < pixels.length; index++) {
    if (pixels[index] <= 210) continue;
    const y = Math.floor(index / captionWidth);
    const x = index % captionWidth;
    if (x >= area.left && x < area.right && y >= area.top && y < area.bottom)
      inside++;
    else outside++;
  }
  assert.ok(inside > 0, `${name}: caption glyph not visible in its area`);
  assert.equal(outside, 0, `${name}: caption glyph escaped its area`);
}

test(
  "declared CJK selector outlines survive video encode and decoded frames",
  { timeout: 180000 },
  async (t) => {
    const bytes = await readRenderFont(cjkFontPath("jp"));
    const face = create(bytes) as any;
    const plan = createRenderFontPlan(bytes, [], options);
    const dir = await mkdtemp(join(tmpdir(), "mos-cjk-uvs-frames-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

    async function decodedFrame(
      text: string,
      name: string,
      placement: "title" | "caption" = "title",
    ) {
      const isCaption = placement === "caption";
      const frameWidth = isCaption ? captionWidth : width;
      const frameHeight = isCaption ? captionHeight : height;
      const area = isCaption
        ? renderTextAreas(captionOptions, frameWidth, frameHeight)?.caption
        : undefined;
      if (isCaption) assert.ok(area, "Device-safe caption area is required");
      const fontSize = isCaption
        ? layoutRenderText(
            text,
            "CJK caption fixture",
            plan,
            frameWidth,
            frameHeight,
            Math.round(Math.min(frameWidth, frameHeight) / 25),
            area,
          ).fontSize
        : 140;
      const svg = glyphOverlaySvg(
        text,
        plan,
        0,
        fontSize,
        frameWidth,
        frameHeight,
        isCaption,
        area,
      );
      const png = join(dir, `${name}.png`);
      const video = join(dir, `${name}.mp4`);
      const frame = join(dir, `${name}.gray`);
      await sharp(Buffer.from(svg)).png().toFile(png);
      await runProcess(
        ffmpeg,
        [
          "-v",
          "error",
          "-y",
          "-loop",
          "1",
          "-framerate",
          "2",
          "-i",
          png,
          "-t",
          "1",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          video,
        ],
        { timeout: 30000 },
      );
      await runProcess(
        ffmpeg,
        [
          "-v",
          "error",
          "-y",
          "-i",
          video,
          "-frames:v",
          "1",
          "-pix_fmt",
          "gray",
          "-f",
          "rawvideo",
          frame,
        ],
        { timeout: 30000 },
      );
      const pixels = await readFile(frame);
      assert.equal(pixels.length, frameWidth * frameHeight);
      assert.ok(
        pixels.some((value) => value > 210),
        `${name}: glyph not visible`,
      );
      if (area) checkCaptionBounds(pixels, area, name);
      return pixels;
    }

    for (const selector of [0xfe00, 0xe0100]) {
      const record = face._cmapProcessor.uvs.varSelectors
        .toArray()
        .find((item: any) => item.varSelector === selector);
      assert.ok(record, "pinned font provides the selector record");
      const mapped = record.nonDefaultUVS.find((item: any) => {
        const base = face.glyphForCodePoint(item.unicodeValue);
        return (
          item.glyphID > 0 &&
          item.glyphID !== base.id &&
          face.getGlyph(item.glyphID).path.toSVG() !== base.path.toSVG()
        );
      });
      assert.ok(
        mapped,
        "pinned font provides a visibly different mapped glyph",
      );
      const baseText = String.fromCodePoint(mapped.unicodeValue);
      const alternateText = String.fromCodePoint(mapped.unicodeValue, selector);
      assert.equal(
        plan.shapeText(alternateText, 0, "hani").paths[0].path,
        face.getGlyph(mapped.glyphID).path.toSVG(),
        "the alternate outline is the declared Cmap 14 glyph",
      );
      const plain = await decodedFrame(baseText, `base-${selector}`);
      const alternate = await decodedFrame(alternateText, `mapped-${selector}`);
      const differentPixels = plain.reduce(
        (count, value, index) =>
          count + Number(Math.abs(value - alternate[index]) > 24),
        0,
      );
      assert.ok(
        differentPixels > 80,
        `U+${selector.toString(16)}: decoded alternate silently reused the base glyph`,
      );
      const plainCaption = await decodedFrame(
        baseText,
        `caption-base-${selector}`,
        "caption",
      );
      const alternateCaption = await decodedFrame(
        alternateText,
        `caption-mapped-${selector}`,
        "caption",
      );
      const differentCaptionPixels = plainCaption.reduce(
        (count, value, index) =>
          count + Number(Math.abs(value - alternateCaption[index]) > 24),
        0,
      );
      assert.ok(
        differentCaptionPixels > 20,
        `U+${selector.toString(16)}: decoded caption silently reused the base glyph`,
      );

      const range = record.defaultUVS.find((item: any) =>
        Array.from(
          { length: item.additionalCount + 1 },
          (_, offset) =>
            face.glyphForCodePoint(item.startUnicodeValue + offset).id,
        ).some((id) => id > 0),
      );
      assert.ok(range, "pinned font provides a declared default pair");
      const defaultBase = Array.from(
        { length: range.additionalCount + 1 },
        (_, offset) => range.startUnicodeValue + offset,
      ).find((point) => face.glyphForCodePoint(point).id > 0)!;
      const defaultText = String.fromCodePoint(defaultBase);
      const defaultVariant = String.fromCodePoint(defaultBase, selector);
      assert.equal(
        plan.shapeText(defaultVariant, 0, "hani").paths[0].path,
        plan.shapeText(defaultText, 0, "hani").paths[0].path,
        "declared default pair retains the base outline",
      );
      assert.deepEqual(
        await decodedFrame(defaultVariant, `default-${selector}`),
        await decodedFrame(defaultText, `default-base-${selector}`),
        "declared default pair has the same decoded frame",
      );
      assert.deepEqual(
        await decodedFrame(
          defaultVariant,
          `caption-default-${selector}`,
          "caption",
        ),
        await decodedFrame(
          defaultText,
          `caption-default-base-${selector}`,
          "caption",
        ),
        "declared default pair has the same decoded caption frame",
      );
      const blockedScene = sceneSchema.parse({
        id: `selector-${selector}`,
        purpose: "",
        duration: 1,
        voiceover: "",
        visual: "",
        onScreenText: alternateText,
        caption: "",
        transition: "Cut",
        music: "",
        sfx: "",
        cta: "",
      });
      assert.throws(
        () => validateRenderScenes([blockedScene], options),
        /CJK variation sequences outside current font acceptance/,
      );
      for (const caption of [alternateText, defaultVariant]) {
        assert.throws(
          () =>
            validateRenderScenes(
              [{ ...blockedScene, onScreenText: "", caption }],
              captionOptions,
            ),
          /CJK variation sequences outside current font acceptance/,
          "product caption preflight remains fail-closed",
        );
      }
    }
  },
);

test("timed Japanese captions preserve mapped and default outlines in decoded frames", async (t) => {
  const bytes = await readRenderFont(cjkFontPath("jp"));
  const face = create(bytes);
  assert.ok("getGlyph" in face);
  const plan = createRenderFontPlan(bytes, [], captionOptions);
  const area = renderTextAreas(
    captionOptions,
    captionWidth,
    captionHeight,
  )!.caption;
  // Pinned Noto Sans CJK JP 2.004 Cmap 14. The first glyph changes and
  // the second retains its base outline, even within the same shaping run.
  const bmp = "\u4fae\ufe00\u3001\ufe00";
  const supplementary = "\u5026\u{e0100}\u3402\u{e0100}";
  const scene = sceneSchema.parse({
    id: "timed-selectors",
    purpose: "",
    duration: 2,
    voiceover: "",
    visual: "",
    onScreenText: "",
    caption: "Fallback",
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
    captionCues: [
      { start: 0.125, end: 0.5, text: bmp },
      { start: 0.5, end: 0.875, text: "\u4fae\u3001" },
      { start: 1.125, end: 1.5, text: supplementary },
      { start: 1.5, end: 1.875, text: "\u5026\u3402" },
    ],
  });
  assert.equal(
    captionSrt([scene]),
    [
      "1\n00:00:00,125 --> 00:00:00,500\n" + bmp,
      "2\n00:00:00,500 --> 00:00:00,875\n\u4fae\u3001",
      "3\n00:00:01,125 --> 00:00:01,500\n" + supplementary,
      "4\n00:00:01,500 --> 00:00:01,875\n\u5026\u3402\n",
    ].join("\n\n"),
  );
  for (const [index, glyphId] of [
    [0, 58912],
    [2, 61896],
  ] as const) {
    const cues = scene.captionCues.slice(index, index + 2);
    assert.throws(
      () =>
        validateRenderScenes([{ ...scene, captionCues: cues }], captionOptions),
      /caption cue 1 contains CJK variation sequences outside current font acceptance/,
    );
    const base = plan.shapeText(cues[1].text, 0).paths;
    const mapped = face.getGlyph(glyphId).path.toSVG();
    assert.notEqual(mapped, base[0].path);
    assert.deepEqual(
      plan.shapeText(cues[0].text, 0).paths.map((p) => p.path),
      [mapped, base[1].path],
    );
  }

  // Test-only compositor. Keep product preflight intact. Lossless H.264
  // isolates glyph changes from quantization across adjacent frames.
  const dir = await mkdtemp(join(tmpdir(), "mos-cjk-timed-selectors-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
  const inputs = [
    "-f",
    "lavfi",
    "-i",
    `color=black:s=${captionWidth}x${captionHeight}:r=8:d=${scene.duration}`,
  ];
  const graph: string[] = [];
  const references: Buffer[] = [];
  for (const [i, cue] of scene.captionCues.entries()) {
    const layout = layoutRenderText(
      cue.text,
      "Timed caption",
      plan,
      captionWidth,
      captionHeight,
      Math.round(captionWidth / 25),
      area,
    );
    assert.equal(layout.text, cue.text);
    const svg = glyphOverlaySvg(
      layout.text,
      plan,
      layout.fontIndex,
      layout.fontSize,
      captionWidth,
      captionHeight,
      true,
      area,
    );
    const png = `cue-${i}.png`;
    await sharp(Buffer.from(svg)).png().toFile(join(dir, png));
    references.push(
      await sharp(join(dir, png))
        .flatten({ background: "black" })
        .greyscale()
        .raw()
        .toBuffer(),
    );
    inputs.push("-i", png);
    const previous = i === 0 ? "0:v" : "layer" + i;
    graph.push(
      `[${previous}][${i + 1}:v]overlay=0:0:eof_action=repeat:enable='gte(t,${cue.start})*lt(t,${cue.end})'[layer${i + 1}]`,
    );
  }
  await runProcess(
    ffmpeg,
    [
      "-v",
      "error",
      ...inputs,
      "-filter_complex",
      graph.join(";"),
      "-map",
      `[layer${graph.length}]`,
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-crf",
      "0",
      "-pix_fmt",
      "yuv420p",
      "timed.mp4",
    ],
    { cwd: dir, timeout: 30000 },
  );
  await runProcess(
    ffmpeg,
    [
      "-v",
      "error",
      "-i",
      "timed.mp4",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      "frames.gray",
    ],
    { cwd: dir, timeout: 30000 },
  );
  const raw = await readFile(join(dir, "frames.gray"));
  const size = captionWidth * captionHeight;
  // Independent frame indices cover each inclusive start, exclusive end,
  // immediate switch to plain glyphs, and all four blank frames.
  const timeline = [-1, 0, 0, 0, 1, 1, 1, -1, -1, 2, 2, 2, 3, 3, 3, -1];
  assert.equal(raw.length, timeline.length * size);
  const frame = (n: number) => raw.subarray(n * size, (n + 1) * size);
  for (const [n, cue] of timeline.entries()) {
    const pixels = frame(n);
    if (cue < 0) {
      assert.ok(
        pixels.every((v) => v < 5),
        "caption leaked into frame " + n,
      );
      continue;
    }
    const reference = references[cue];
    assert.equal(reference.length, size);
    checkCaptionBounds(pixels, area, `frame ${n}`);
    // Allow rounding during RGB to video-range YUV and back.
    assert.ok(
      pixels.every((v, i) => Math.abs(v - reference[i]) <= 5),
      "wrong glyphs at frame " + n,
    );
  }
  for (const cue of [0, 2]) {
    const variant = frame(timeline.indexOf(cue));
    const plain = frame(timeline.indexOf(cue + 1));
    let changed = 0;
    let defaultPixels = 0;
    const center = (area.left + area.right) / 2;
    for (let i = 0; i < size; i++) {
      const x = i % captionWidth;
      if (x < center) {
        if (Math.abs(variant[i] - plain[i]) > 24) changed++;
      } else {
        if (variant[i] > 210) defaultPixels++;
        if (variant[i] !== plain[i]) assert.fail("default glyph changed");
      }
    }
    assert.ok(changed > 20, "mapped glyph silently reused the base");
    assert.ok(defaultPixels > 0, "default glyph disappeared");
  }
});
