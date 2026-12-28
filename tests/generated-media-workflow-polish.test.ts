import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractReusablePromptJob,
  reconcileTargetAfterSelfAttach,
  reconcileTargetSelection,
  type MediaPickerTargetSelection,
} from "../apps/web/app/generated-media-picker-helpers";

describe("generated-media-workflow-polish helpers", () => {
  const baseTarget: MediaPickerTargetSelection = {
    contentId: "c1",
    title: "Launch video",
    revision: 1,
    sceneId: "s1",
    sceneLabel: "1. Opening",
    staleReason: null,
  };

  it("populates latestRevision and latestScenePresent only for valid non-archived bumps", () => {
    const bumpedSameScene = reconcileTargetSelection(
      baseTarget,
      {
        item: {
          id: "c1",
          organizationId: "org-1",
          title: "Launch video v2",
          revision: 2,
          status: "DRAFT",
          scenes: [{ id: "s1", purpose: "Opening" }],
        },
      },
      "org-1",
    );
    assert.equal(bumpedSameScene.latestRevision, 2);
    assert.equal(bumpedSameScene.latestScenePresent, true);
    assert.match(bumpedSameScene.staleReason ?? "", /revision 2/i);

    const bumpedSceneGone = reconcileTargetSelection(
      baseTarget,
      {
        item: {
          id: "c1",
          organizationId: "org-1",
          title: "Launch video v2",
          revision: 2,
          status: "DRAFT",
          scenes: [{ id: "other", purpose: "Other" }],
        },
      },
      "org-1",
    );
    assert.equal(bumpedSceneGone.latestRevision, 2);
    assert.equal(bumpedSceneGone.latestScenePresent, false);

    const clearedOnClean = reconcileTargetSelection(
      bumpedSameScene,
      {
        item: {
          id: "c1",
          organizationId: "org-1",
          title: "Launch video",
          revision: 1,
          status: "DRAFT",
          scenes: [{ id: "s1", purpose: "Opening" }],
        },
      },
      "org-1",
    );
    assert.equal(clearedOnClean.staleReason, null);
    assert.equal(clearedOnClean.latestRevision, null);
    assert.equal(clearedOnClean.latestScenePresent, false);

    const concurrentAttachBump = reconcileTargetAfterSelfAttach({
      currentSelection: baseTarget,
      attachTargetContentId: "c1",
      attachExpectedPriorRevision: 1,
      attachResult: { contentId: "c1", revision: 2, alreadyAttached: false },
      freshRaw: {
        item: {
          id: "c1",
          organizationId: "org-1",
          title: "Launch video",
          revision: 3,
          status: "DRAFT",
          scenes: [{ id: "s1", purpose: "Opening" }],
        },
      },
      expectedOrgId: "org-1",
    });
    assert.equal(concurrentAttachBump.updated, false);
    assert.equal(concurrentAttachBump.selection.latestRevision, 3);
    assert.equal(concurrentAttachBump.selection.latestScenePresent, true);
  });

  it("extracts reusable prompts only for FAILED and CANCELED jobs with valid kind and prompt", () => {
    assert.deepEqual(
      extractReusablePromptJob({
        state: "FAILED",
        request: { kind: "image", prompt: "Warm studio shot" },
      }),
      { kind: "image", prompt: "Warm studio shot" },
    );
    assert.deepEqual(
      extractReusablePromptJob({
        state: "CANCELED",
        request: { kind: "voice", prompt: "नमस्ते दुनिया — 日本語テスト" },
      }),
      { kind: "voice", prompt: "नमस्ते दुनिया — 日本語テスト" },
    );
    for (const state of [
      "QUEUED",
      "SUBMITTING",
      "PENDING",
      "OUTPUT_READY",
      "SUCCEEDED",
      "UNKNOWN",
    ]) {
      assert.equal(
        extractReusablePromptJob({
          state,
          request: { kind: "image", prompt: "Valid prompt" },
        }),
        null,
      );
    }
    assert.equal(
      extractReusablePromptJob({
        state: "FAILED",
        request: { kind: "audio", prompt: "Invalid kind" },
      }),
      null,
    );
    assert.equal(
      extractReusablePromptJob({
        state: "FAILED",
        request: { kind: "image", prompt: "   " },
      }),
      null,
    );
    assert.equal(
      extractReusablePromptJob({
        state: "FAILED",
        request: { kind: "image", prompt: "x".repeat(4001) },
      }),
      null,
    );
  });
});
