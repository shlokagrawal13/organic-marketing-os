import { test } from "node:test";
import assert from "node:assert/strict";
import { unsupportedRenderFields } from "../apps/web/app/render-text-warnings";
import { cjkTextIssue } from "../packages/core/render-cjk";

const title = { duration: 2, onScreenText: "\u4fae\ufe00", caption: "" };
const caption = { duration: 2, caption: "\u5026\u{e0100}" };
const first = { start: 0, end: 1, text: "Plain caption" };

test("render warnings follow scene order and effective cue positions without changing text", () => {
  const timed = {
    ...caption,
    captionCues: [first, { start: 1, end: 2, text: caption.caption }],
  };
  const scenes = [title, timed, caption];
  const before = structuredClone(scenes);
  assert.deepEqual(unsupportedRenderFields(scenes, true), [
    "Scene 1 · On-screen text",
    "Scene 2 · Caption cue 2",
    "Scene 3 · Caption",
  ]);
  assert.deepEqual(unsupportedRenderFields([timed, title], false), [
    "Scene 2 · On-screen text",
  ]);
  assert.deepEqual(
    unsupportedRenderFields([{ ...caption, captionCues: [first] }], true),
    [],
  );
  assert.deepEqual(
    unsupportedRenderFields([{ ...caption, captionCues: [] }], true),
    ["Scene 1 · Caption"],
  );
  assert.deepEqual(scenes, before);
});

test("render warnings match CJK variation rejection without blocking ordinary text or emoji", () => {
  for (const text of [
    "",
    "Studio",
    "\u2764\ufe0f",
    "\u9aa8",
    "\u9aa8\ufe00",
    "\u9aa8\ufe0f",
    "\u9aa8\u{e0100}",
    "\u9aa8\u{e01ef}",
  ]) {
    const fields = unsupportedRenderFields(
      [{ ...title, onScreenText: text }],
      true,
    );
    assert.equal(fields.length, cjkTextIssue(text, "title", "ja") ? 1 : 0);
  }
});
