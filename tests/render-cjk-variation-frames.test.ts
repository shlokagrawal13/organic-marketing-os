import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create } from "fontkit";
import sharp from "sharp";
import { sceneSchema } from "../packages/core/ai";
import { glyphOverlaySvg } from "../packages/core/render-glyph-overlay";
import {
  createRenderFontPlan,
  readRenderFont,
} from "../packages/core/render-font";
import {
  renderOptions,
  runProcess,
  validateRenderScenes,
} from "../packages/core/media";
import { cjkFontPath } from "./fixtures/cjk-batch";

const width = 256;
const height = 256;
const options = renderOptions.parse({ cjkLanguage: "ja" });

test(
  "declared CJK selector outlines survive video encode and decoded frames",
  { timeout: 120000 },
  async (t) => {
    const bytes = await readRenderFont(cjkFontPath("jp"));
    const face = create(bytes) as any;
    const plan = createRenderFontPlan(bytes, [], options);
    const dir = await mkdtemp(join(tmpdir(), "mos-cjk-uvs-frames-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

    async function decodedFrame(text: string, name: string) {
      const svg = glyphOverlaySvg(text, plan, 0, 140, width, height, false);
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
      assert.equal(pixels.length, width * height);
      assert.ok(
        pixels.some((value) => value > 210),
        `${name}: glyph not visible`,
      );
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
    }
  },
);
