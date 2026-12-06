import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  copyFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { runProcess } from "../packages/core/media";
import { readRenderFont } from "../packages/core/render-font";
import { cjkFontPath } from "./fixtures/cjk-batch";

test("Fontkit postinstall is idempotent and rejects partial/unknown/version inputs without modifying another export", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mos-fontkit-patch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "node_modules/fontkit"),
    script = join(dir, "scripts/patch-fontkit.mjs");
  await mkdir(join(root, "dist"), { recursive: true });
  await mkdir(join(dir, "scripts"));
  await copyFile("scripts/patch-fontkit.mjs", script);
  for (const name of [
    "fontkit-controls.mjs",
    "fontkit-southeast.mjs",
    "fontkit-myanmar-data.json",
  ])
    await copyFile(`scripts/${name}`, join(dir, "scripts", name));
  const originals = await Promise.all(
    ["main.cjs", "module.mjs"].map((name) =>
      readFile(`node_modules/fontkit/dist/${name}`, "utf8"),
    ),
  );
  const paths = [join(root, "dist/main.cjs"), join(root, "dist/module.mjs")];
  for (let i = 0; i < 2; i++) await writeFile(paths[i], originals[i]);
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ version: "2.0.4" }),
  );
  for (let i = 0; i < 2; i++) await runProcess(process.execPath, [script]);
  assert.deepEqual(
    await Promise.all(paths.map((path) => readFile(path, "utf8"))),
    originals,
  );
  for (const modified of [
    originals[1] + "\n// unreviewed mutation\n",
    originals[1].replace(
      "                    if (!baseAnchor || !markRecord.markAnchor) return false;\n",
      "",
    ),
  ]) {
    assert.notEqual(modified, originals[1]);
    await writeFile(paths[1], modified);
    await assert.rejects(
      runProcess(process.execPath, [script]),
      /input differs|unexpected partial patch/,
    );
    assert.equal(await readFile(paths[0], "utf8"), originals[0]);
    assert.equal(await readFile(paths[1], "utf8"), modified);
  }
  await writeFile(paths[1], originals[1]);
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ version: "2.0.5" }),
  );
  await assert.rejects(
    runProcess(process.execPath, [script]),
    /Review the Fontkit shaping patch/,
  );
  assert.deepEqual(
    await Promise.all(paths.map((path) => readFile(path, "utf8"))),
    originals,
  );
});

test("Fontkit Cmap 14 resolves non-default BMP and supplementary glyphs while preserving default UVS in CJS/ESM", async () => {
  const bytes = await readRenderFont(cjkFontPath("jp"));
  const { create } = await import("fontkit");
  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    for (const selectorCodePoint of [0xfe00, 0xe0100]) {
      const selector = face._cmapProcessor.uvs.varSelectors
        .toArray()
        .find((record: any) => record.varSelector === selectorCodePoint);
      assert.ok(
        selector,
        `pinned Japanese font covers U+${selectorCodePoint.toString(16)}`,
      );
      const alternate = selector.nonDefaultUVS.find((entry: any) => {
        const baseGlyph = face.glyphForCodePoint(entry.unicodeValue);
        return (
          entry.glyphID > 0 &&
          baseGlyph.id > 0 &&
          entry.glyphID !== baseGlyph.id
        );
      });
      assert.ok(
        alternate,
        "fixture provides a non-default glyph distinct from the base",
      );
      const sequence = String.fromCodePoint(
        alternate.unicodeValue,
        selectorCodePoint,
      );
      assert.deepEqual(
        face.glyphsForString(sequence).map((glyph: any) => glyph.id),
        [alternate.glyphID],
      );
      assert.deepEqual(
        face.layout(sequence).glyphs.map((glyph: any) => glyph.id),
        [alternate.glyphID],
      );

      let defaultCodePoint: number | undefined;
      for (const range of selector.defaultUVS || []) {
        for (
          let codePoint = range.startUnicodeValue;
          codePoint <= range.startUnicodeValue + range.additionalCount;
          codePoint++
        ) {
          if (face.glyphForCodePoint(codePoint).id > 0) {
            defaultCodePoint = codePoint;
            break;
          }
        }
        if (defaultCodePoint !== undefined) break;
      }
      assert.notEqual(
        defaultCodePoint,
        undefined,
        "fixture provides a default UVS",
      );
      const defaultSequence = String.fromCodePoint(
        defaultCodePoint!,
        selectorCodePoint,
      );
      const defaultGlyph = face.glyphForCodePoint(defaultCodePoint!).id;
      assert.deepEqual(
        face.glyphsForString(defaultSequence).map((glyph: any) => glyph.id),
        [defaultGlyph],
      );
      assert.deepEqual(
        face.layout(defaultSequence).glyphs.map((glyph: any) => glyph.id),
        [defaultGlyph],
      );
    }
  }
});

test("Fontkit Cmap 14 rejects missing BMP and supplementary UVS instead of falling back to the base glyph in CJS/ESM", async () => {
  const bytes = await readRenderFont(cjkFontPath("jp"));
  const { create } = await import("fontkit");
  const cases = [
    {
      baseCodePoint: 0x4e00,
      selectorCodePoint: 0xfe00,
      selectorRecordPresent: true,
    },
    {
      baseCodePoint: 0x4e06,
      selectorCodePoint: 0xe0100,
      selectorRecordPresent: true,
    },
    {
      baseCodePoint: 0x4e00,
      selectorCodePoint: 0xfe0f,
      selectorRecordPresent: false,
    },
  ];

  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    const selectors = face._cmapProcessor.uvs.varSelectors.toArray();
    for (const {
      baseCodePoint,
      selectorCodePoint,
      selectorRecordPresent,
    } of cases) {
      const selector = selectors.find(
        (record: any) => record.varSelector === selectorCodePoint,
      );
      assert.equal(Boolean(selector), selectorRecordPresent);
      if (selector) {
        const isDefaultSequence = (selector.defaultUVS || []).some(
          (range: any) =>
            baseCodePoint >= range.startUnicodeValue &&
            baseCodePoint <= range.startUnicodeValue + range.additionalCount,
        );
        const isNonDefaultSequence = (selector.nonDefaultUVS || []).some(
          (entry: any) => entry.unicodeValue === baseCodePoint,
        );
        assert.equal(isDefaultSequence || isNonDefaultSequence, false);
      }
      assert.ok(face.glyphForCodePoint(baseCodePoint).id > 0);

      const sequence = String.fromCodePoint(baseCodePoint, selectorCodePoint);
      assert.equal(
        face._cmapProcessor.lookup(baseCodePoint, selectorCodePoint),
        0,
        "an unlisted base-selector pair must resolve to .notdef",
      );
      assert.deepEqual(
        face.glyphsForString(sequence).map((glyph: any) => glyph.id),
        [0],
      );
      assert.deepEqual(
        face.layout(sequence).glyphs.map((glyph: any) => glyph.id),
        [0],
      );
    }
  }
});

test("Fontkit Cmap 14 default and non-default BMP/supplementary shaping matches independent HarfBuzz", async (t) => {
  const path = cjkFontPath("jp");
  const bytes = await readRenderFont(path);
  const { create } = await import("fontkit");
  const faces = [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[];
  const cases: { text: string; label: string }[] = [];
  const face = faces[0];

  for (const selectorCodePoint of [0xfe00, 0xe0100]) {
    const selector = face._cmapProcessor.uvs.varSelectors
      .toArray()
      .find((record: any) => record.varSelector === selectorCodePoint);
    assert.ok(
      selector,
      `pinned font includes selector U+${selectorCodePoint.toString(16)}`,
    );
    const nonDefault = selector.nonDefaultUVS.find((entry: any) => {
      const base = face.glyphForCodePoint(entry.unicodeValue);
      return entry.glyphID > 0 && base.id > 0 && entry.glyphID !== base.id;
    });
    assert.ok(
      nonDefault,
      "pinned font includes a mapped alternate distinct from its base glyph",
    );
    cases.push({
      text: String.fromCodePoint(nonDefault.unicodeValue, selectorCodePoint),
      label: `non-default U+${selectorCodePoint.toString(16)}`,
    });

    let defaultCodePoint: number | undefined;
    for (const range of selector.defaultUVS || []) {
      for (
        let codePoint = range.startUnicodeValue;
        codePoint <= range.startUnicodeValue + range.additionalCount;
        codePoint++
      ) {
        if (face.glyphForCodePoint(codePoint).id > 0) {
          defaultCodePoint = codePoint;
          break;
        }
      }
      if (defaultCodePoint !== undefined) break;
    }
    assert.notEqual(
      defaultCodePoint,
      undefined,
      "pinned font includes a default UVS mapping",
    );
    cases.push({
      text: String.fromCodePoint(defaultCodePoint!, selectorCodePoint),
      label: `default U+${selectorCodePoint.toString(16)}`,
    });
  }

  const previousScript = process.env.TEST_HB_SCRIPT;
  const previousLanguage = process.env.TEST_HB_LANGUAGE;
  process.env.TEST_HB_SCRIPT = "hani";
  process.env.TEST_HB_LANGUAGE = "ja";
  let reference: {
    engine: string;
    version: string;
    unitsPerEm: number;
    runs: any[];
  };
  try {
    reference = JSON.parse(
      await runProcess(
        process.env.TEST_HARFBUZZ_PYTHON || "python3",
        [
          "tests/fixtures/shaping-reference.py",
          path,
          ...cases.map((item) => item.text),
        ],
        { timeout: 30000 },
      ),
    );
  } finally {
    if (previousScript === undefined) delete process.env.TEST_HB_SCRIPT;
    else process.env.TEST_HB_SCRIPT = previousScript;
    if (previousLanguage === undefined) delete process.env.TEST_HB_LANGUAGE;
    else process.env.TEST_HB_LANGUAGE = previousLanguage;
  }

  assert.equal(reference.engine, "HarfBuzz");
  assert.ok(reference.version);
  assert.equal(reference.unitsPerEm, face.unitsPerEm);
  assert.equal(reference.runs.length, cases.length);
  for (const shapedFace of faces) {
    for (let index = 0; index < cases.length; index++) {
      const sample = cases[index];
      const expected = reference.runs[index];
      const actual = shapedFace.layout(sample.text, undefined, "hani", "JAN");
      assert.deepEqual(
        actual.glyphs.map((glyph: any) => glyph.id),
        expected.glyphs.map((glyph: any) => glyph.id),
        `${sample.label} glyph IDs match HarfBuzz ${reference.version}`,
      );
      assert.deepEqual(
        actual.positions.map((position: any) => ({
          xAdvance: position.xAdvance,
          xOffset: position.xOffset,
          yOffset: position.yOffset,
        })),
        expected.glyphs.map((glyph: any) => ({
          xAdvance: glyph.advance,
          xOffset: glyph.xOffset,
          yOffset: glyph.yOffset,
        })),
        `${sample.label} advances and offsets match HarfBuzz ${reference.version}`,
      );
      assert.equal(
        actual.advanceWidth,
        expected.glyphs.reduce(
          (sum: number, glyph: any) => sum + glyph.advance,
          0,
        ),
        `${sample.label} total advance matches HarfBuzz ${reference.version}`,
      );
    }
  }
  t.diagnostic(
    `Cmap 14 matched HarfBuzz ${reference.version}: ${cases.map((item) => item.label).join(", ")} in CJS and ESM.`,
  );
});

test("OpenType mark filtering supports both coverage formats, supersedes attachment class and respects IgnoreMarks in CJS/ESM", async () => {
  const path =
    process.env.TEST_KANNADA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKannada-Regular.ttf";
  const bytes = await readRenderFont(path);
  const { create } = await import("fontkit");
  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    face.layout("ಕ್ಷಿ");
    const Iterator =
      face._layoutEngine.engine.GSUBProcessor.glyphIterator.constructor;
    for (const coverage of [
      { version: 1, glyphs: [50] },
      { version: 2, rangeRecords: [{ start: 49, end: 51 }] },
    ]) {
      const font = { GDEF: { markGlyphSetsDef: { coverage: [coverage] } } };
      const glyph = {
        id: 50,
        codePoints: [],
        isMark: true,
        isBase: false,
        isLigature: false,
        markAttachmentType: 1,
        _font: font,
      };
      const options = {
        flags: { useMarkFilteringSet: true },
        markAttachmentType: 99,
        markFilteringSet: 0,
      };
      const iterator = new Iterator([glyph], options);
      assert.equal(
        Boolean(iterator.shouldIgnore(glyph)),
        false,
        "included mark overrides different attachment class",
      );
      assert.equal(
        Boolean(iterator.shouldIgnore({ ...glyph, id: 70 })),
        true,
        "mark outside the set is skipped",
      );
      assert.equal(
        Boolean(
          iterator.shouldIgnore({ ...glyph, isMark: false, isBase: true }),
        ),
        false,
      );
      iterator.reset({
        ...options,
        flags: { useMarkFilteringSet: true, ignoreMarks: true },
      });
      assert.equal(
        Boolean(iterator.shouldIgnore({ ...glyph, _font: {} })),
        true,
        "IgnoreMarks supersedes filtering even without mark-set data",
      );
      iterator.reset({ ...options, markFilteringSet: 1 });
      assert.throws(
        () => iterator.shouldIgnore(glyph),
        /Invalid OpenType mark filtering set/,
      );
      iterator.reset({ flags: {}, markAttachmentType: 99 });
      assert.equal(
        Boolean(iterator.shouldIgnore(glyph)),
        true,
        "attachment class remains active without a filtering set",
      );
    }
  }
});

test("Mark-to-base accepts unmultiplied bases and covered multiple outputs while preserving contiguous uncovered-output boundaries in CJS/ESM", async () => {
  const path =
    process.env.TEST_KANNADA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKannada-Regular.ttf";
  const bytes = await readRenderFont(path);
  const { create } = await import("fontkit");
  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    face.layout("ಕ್ಷಿ");
    const processor = face._layoutEngine.engine.GPOSProcessor;
    const Iterator = processor.glyphIterator.constructor;
    const table = {
      markCoverage: { version: 1, glyphs: [40] },
      baseCoverage: { version: 1, glyphs: [20] },
      markArray: [
        {
          class: 0,
          markAnchor: { version: 1, xCoordinate: 20, yCoordinate: 30 },
        },
      ],
      baseArray: [[{ version: 1, xCoordinate: 100, yCoordinate: 200 }]],
    };
    const glyph = (id: number, properties: object = {}) => ({
      id,
      codePoints: [],
      isMark: false,
      isMultiplied: false,
      ligatureID: null,
      ligatureComponent: 0,
      ...properties,
    });
    const mark = glyph(40, { isMark: true });
    const cases = [
      {
        bases: [glyph(10), glyph(20, { ligatureID: 1, ligatureComponent: 1 })],
        attach: 1,
      },
      {
        bases: [
          glyph(10, { isMultiplied: true }),
          glyph(20, { isMultiplied: true, ligatureComponent: 1 }),
        ],
        attach: 1,
      },
      {
        bases: [
          glyph(20, { isMultiplied: true }),
          glyph(30, { isMultiplied: true, ligatureComponent: 1 }),
        ],
        attach: 0,
      },
      {
        bases: [
          glyph(20),
          glyph(30, { isMultiplied: true, ligatureComponent: 1 }),
        ],
        attach: null,
      },
      {
        bases: [
          glyph(20, { isMark: true, isMultiplied: true }),
          glyph(30, { isMultiplied: true, ligatureComponent: 1 }),
        ],
        attach: null,
      },
    ];
    for (const sample of cases) {
      processor.glyphs = [...sample.bases, { ...mark, markAttachment: null }];
      processor.positions = processor.glyphs.map(() => ({
        xAdvance: 0,
        yAdvance: 0,
        xOffset: 0,
        yOffset: 0,
      }));
      processor.glyphIterator = new Iterator(processor.glyphs);
      processor.glyphIterator.reset({ flags: {} }, 2);
      assert.equal(processor.applyLookup(4, table), sample.attach !== null);
      assert.equal(processor.glyphs[2].markAttachment, sample.attach);
      assert.deepEqual(
        [processor.positions[2].xOffset, processor.positions[2].yOffset],
        sample.attach === null ? [0, 0] : [80, 170],
      );
    }
  }
});

test("OpenType chained backtrack arrays are nearest-first in glyph/class/coverage formats, including skipped marks, without mutating font tables", async () => {
  const path =
    process.env.TEST_KANNADA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKannada-Regular.ttf";
  const bytes = await readRenderFont(path);
  const { create } = await import("fontkit");
  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    face.layout("ಕ್ಷಿ");
    const processor = face._layoutEngine.engine.GSUBProcessor;
    const Iterator = processor.glyphIterator.constructor;
    const coverage = (id: number) => ({ version: 1, glyphs: [id] });
    const classes = {
      version: 1,
      startGlyph: 10,
      classValueArray: Array.from({ length: 31 }, (_, i) => i + 10),
    };
    const rule = {
      backtrack: [20, 10],
      input: [],
      lookahead: [40],
      lookupRecords: [],
    };
    const tables = [
      { version: 1, coverage: coverage(30), chainRuleSets: [[rule]] },
      {
        version: 2,
        coverage: coverage(30),
        inputClassDef: classes,
        backtrackClassDef: classes,
        lookaheadClassDef: classes,
        chainClassSet: Object.assign([], { 30: [rule] }),
      },
      {
        version: 3,
        backtrackGlyphCount: 2,
        backtrackCoverage: [coverage(20), coverage(10)],
        inputGlyphCount: 1,
        inputCoverage: [coverage(30)],
        lookaheadCoverage: [coverage(40)],
        lookupRecords: [],
      },
    ];
    let applied = 0;
    processor.applyLookupList = () => {
      applied++;
      return true;
    };
    for (const table of tables) {
      const snapshot = JSON.stringify(table);
      for (const ids of [
        [10, 99, 20, 99, 30, 40],
        [20, 99, 10, 99, 30, 40],
      ]) {
        processor.glyphs = ids.map((id) => ({
          id,
          codePoints: [],
          isMark: id === 99,
          features: { ccmp: true },
        }));
        processor.glyphIterator = new Iterator(processor.glyphs, {
          flags: { ignoreMarks: true },
        });
        processor.glyphIterator.index = 4;
        assert.equal(processor.applyChainingContext(table), ids[0] === 10);
        assert.equal(processor.glyphIterator.index, 4);
      }
      assert.equal(JSON.stringify(table), snapshot);
    }
    assert.equal(applied, 3);
  }
});

test("nested contextual lookups keep outer matched indices around controls and inserted multiple outputs", async () => {
  const path =
    process.env.TEST_KANNADA_FONT_PATH ||
    "/usr/share/fonts/truetype/noto/NotoSansKannada-Regular.ttf";
  const bytes = await readRenderFont(path);
  const { create } = await import("fontkit");
  for (const face of [
    create(bytes),
    createRequire(import.meta.url)("fontkit").create(bytes),
  ] as any[]) {
    face.layout("ಕ್ಷಿ");
    const processor = face._layoutEngine.engine.GSUBProcessor;
    const Iterator = processor.glyphIterator.constructor;
    processor.glyphs = [10, 99, 20].map((id) => ({
      id,
      codePoints: [id === 99 ? 0x2060 : 0x0915],
      features: { ccmp: true },
    }));
    processor.glyphIterator = new Iterator(processor.glyphs, {});
    processor.mosInputIndices = [0, 2];
    processor.table = {
      lookupList: {
        get: (i: number) => ({ lookupType: i, flags: {}, subTables: [{}] }),
      },
    };
    const visits: number[] = [];
    processor.applyLookup = (kind: number) => {
      visits.push(processor.glyphIterator.cur.id);
      if (kind === 0) {
        processor.glyphs.splice(1, 0, {
          id: 11,
          codePoints: [],
          features: { ccmp: true },
        });
        // A recursive input matcher must not replace the outer context map.
        processor.mosInputIndices = [0, 1];
      }
      return true;
    };
    processor.applyLookupList([
      { sequenceIndex: 0, lookupListIndex: 0 },
      { sequenceIndex: 2, lookupListIndex: 1 },
    ]);
    assert.deepEqual(visits, [10, 20]);
    assert.equal(processor.glyphIterator.index, 1);
  }
});
