import assert from "node:assert/strict";
import { test } from "node:test";
import { renderFontUnits } from "../packages/core/render-controls";
import { renderLineBreakUnits } from "../packages/core/render-text-layout";

test("CJK line breaking preserves BMP and supplementary variation-selector graphemes", () => {
  const selectors = ["\ufe00", "\ufe0f", "\u{e0100}", "\u{e01ef}"];
  const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

  for (const selector of selectors) {
    const cluster = "骨" + selector;
    const text = cluster + "直羽";
    const fontUnits = renderFontUnits(text);

    assert.deepEqual(fontUnits, [cluster, "直", "羽"]);

    const lineUnits = renderLineBreakUnits(text);
    assert.ok(lineUnits, "CJK line-breaking units are selected");
    assert.equal(
      lineUnits.join(""),
      text,
      "all original code points are preserved",
    );

    const graphemeEnds = new Set(
      Array.from(
        graphemes.segment(text),
        (item) => item.index + item.segment.length,
      ),
    );
    let offset = 0;
    for (const unit of lineUnits) {
      offset += unit.length;
      assert.ok(
        graphemeEnds.has(offset),
        "line breaking never splits a variation-selector grapheme",
      );
    }
  }
});
