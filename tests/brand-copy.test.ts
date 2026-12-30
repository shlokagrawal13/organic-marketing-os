import { test } from "node:test";
import assert from "node:assert/strict";
import { brandCopyWarning } from "../apps/api/src/brand-copy";
const draft = {
  title: "Our offer",
  hook: "Save today",
  body: "New products",
  cta: "Explore",
  scenes: [],
};
test("brand copy checks normalize case, compatibility characters, whitespace and Unicode words", () => {
  const words = { avoid: "other; flash SALE,जल्दी\nC++" };
  for (const body of ["ＦＬＡＳＨ  \n sale!", "जल्दी करें", "Try C++ now."]) {
    assert.deepEqual(brandCopyWarning({ ...draft, body }, words), {
      severity: "warning",
      label:
        "Review the body. It matches your brand’s “Words and claims to avoid” list.",
    });
  }
  for (const body of [
    "flash sales",
    "जल्दीबाज़ी",
    "myother",
    "C+",
    "Other_name",
  ]) {
    assert.equal(brandCopyWarning({ ...draft, body }, words), null);
  }
});
test("brand exclusions are literal and do not cross fields or match production notes", () => {
  const dna = { avoid: "offer save; (offer.*); hidden; .*" };
  const draftWithNotes = {
    ...draft,
    scenes: [{ visual: "hidden", caption: "" }],
  };
  assert.equal(brandCopyWarning(draftWithNotes, dna), null);
  assert.equal(
    brandCopyWarning({ ...draft, body: "literal .*" }, dna)?.severity,
    "warning",
  );
  for (const settings of [null, {}, { avoid: " ;,\n " }])
    assert.equal(brandCopyWarning(draft, settings), null);
});
test("brand warnings name the first visible field without exposing brand data", () => {
  const dna = { avoid: "sentinel,hidden" };
  for (const [key, name] of [
    ["title", "title"],
    ["hook", "hook"],
    ["body", "body"],
    ["cta", "call to action"],
  ]) {
    assert.equal(
      brandCopyWarning({ ...draft, [key]: "sentinel" }, dna)?.label,
      "Review the " +
        name +
        ". It matches your brand’s “Words and claims to avoid” list.",
    );
  }
  for (const field of ["voiceover", "onScreenText", "caption", "cta"]) {
    assert.match(
      brandCopyWarning(
        { ...draft, scenes: [{}, { [field]: "sentinel" }] },
        dna,
      )!.label,
      /scene 2/,
    );
  }
  const warning = brandCopyWarning(
    {
      ...draft,
      scenes: [{ captionCues: [{ text: "Intro" }, { text: "sentinel" }] }],
    },
    dna,
  );
  assert.match(warning!.label, /scene 1, timed caption 2/);
  assert.doesNotMatch(JSON.stringify(warning), /sentinel|hidden/);
});
