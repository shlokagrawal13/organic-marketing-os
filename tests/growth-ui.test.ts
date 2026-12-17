import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  GROWTH_EXPERIMENT_TYPES,
  applyExperimentTypePreset,
  buildExperimentPayloadFromDraft,
  buildGrowthListQueryString,
  canApproveGrowth,
  canEditGrowth,
  canReadGrowth,
  canRecordGrowthObservations,
  createInitialExperimentDraft,
  getLifecycleActions,
  validateExperimentDraft,
} from "../apps/web/app/growth-helpers";

describe("GROWTH-01B UI Helpers - Presets, Permissions, and Validation", () => {
  test("role permissions enforce read, writer, observation, and approver boundaries", () => {
    assert.equal(canReadGrowth("CLIENT"), false);
    assert.equal(canReadGrowth("ANALYST"), true);
    assert.equal(canEditGrowth("ANALYST"), false);
    assert.equal(canRecordGrowthObservations("ANALYST"), true);
    assert.equal(canEditGrowth("CREATOR"), true);
    assert.equal(canApproveGrowth("CREATOR"), false);
    assert.equal(canApproveGrowth("EDITOR"), true);
    assert.equal(canApproveGrowth("ADMIN"), true);
    assert.equal(canApproveGrowth("OWNER"), true);
  });

  test("experiment presets cover Hook A/B, Duration 30s vs 45s, Format Story vs Education, Thumbnail, CTA, and Visual Style", () => {
    const fixedNow = new Date("2026-12-10T00:00:00.000Z");
    for (const type of GROWTH_EXPERIMENT_TYPES) {
      const draft = createInitialExperimentDraft(type, fixedNow);
      draft.title = `Test ${type}`;
      draft.objective = "Evaluate comparative engagement.";
      draft.hypothesis = "Challenger treatment outperforms control.";
      assert.equal(draft.variants.length, 2);
      assert.equal(draft.variants[0].isControl, true);
      assert.equal(draft.variants[1].isControl, false);
      assert.equal(validateExperimentDraft(draft), null);

      const payload = buildExperimentPayloadFromDraft(draft);
      assert.equal(payload.type, type);
      assert.equal(payload.variants.length, 2);
      if (type === "DURATION") {
        assert.match(payload.variants[0].label, /30s/);
        assert.match(payload.variants[1].label, /45s/);
      }
      if (type === "FORMAT") {
        assert.match(payload.variants[0].label, /Story/);
        assert.match(payload.variants[1].label, /Education/);
      }
    }

    const hookDraft = createInitialExperimentDraft("HOOK_AB", fixedNow);
    hookDraft.title = "Keep custom title";
    const switched = applyExperimentTypePreset(hookDraft, "THUMBNAIL");
    assert.equal(switched.title, "Keep custom title");
    assert.equal(switched.primaryMetric, "clickThroughRate");

    // Validation catches unsafe credentials & missing controls
    const unsafe = createInitialExperimentDraft("CTA", fixedNow);
    unsafe.title = "Token leak test";
    unsafe.objective = "Test objective";
    unsafe.hypothesis = "Test sk-secretkey12345678";
    assert.match(
      validateExperimentDraft(unsafe) ?? "",
      /tokens, passwords, or URL credentials/,
    );

    const noControl = createInitialExperimentDraft("CTA", fixedNow);
    noControl.title = "Missing control";
    noControl.objective = "Obj";
    noControl.hypothesis = "Hyp";
    noControl.variants[0].isControl = false;
    assert.match(
      validateExperimentDraft(noControl) ?? "",
      /exactly one variant/,
    );
  });

  test("query string builder and lifecycle action helpers obey status rules", () => {
    assert.equal(
      buildGrowthListQueryString({
        status: "ACTIVE",
        type: "HOOK_AB",
        take: 25,
      }),
      "?status=ACTIVE&type=HOOK_AB&take=25",
    );
    assert.deepEqual(
      getLifecycleActions("DRAFT", true).map((a) => a.nextStatus),
      ["ACTIVE", "CANCELED"],
    );
    assert.deepEqual(getLifecycleActions("DRAFT", false), []);
    assert.deepEqual(getLifecycleActions("ARCHIVED", true), []);
  });
});
