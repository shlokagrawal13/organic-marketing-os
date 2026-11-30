import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldAutomaticallySave } from "../apps/web/app/use-revision-persistence";

const idleDirtyDraft = {
  automatic: true,
  dirty: true,
  busy: false,
  saving: false,
  failed: false,
};

test("autosaves an eligible dirty draft after edits stop", () => {
  assert.equal(shouldAutomaticallySave(idleDirtyDraft), true);
});

test("pauses autosave while a scene drag is active", () => {
  assert.equal(
    shouldAutomaticallySave({ ...idleDirtyDraft, pauseAutomatic: true }),
    false,
  );
});

test("does not schedule autosave for clean, busy, saving, failed, or manual drafts", () => {
  for (const change of [
    { dirty: false },
    { busy: true },
    { saving: true },
    { failed: true },
    { automatic: false },
  ])
    assert.equal(
      shouldAutomaticallySave({ ...idleDirtyDraft, ...change }),
      false,
    );
});
