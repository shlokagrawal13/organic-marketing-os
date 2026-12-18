import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  GROWTH_EXPERIMENT_TYPES,
  applyExperimentTypePreset,
  buildExperimentPayloadFromDraft,
  buildGrowthListQueryString,
  buildGrowthObservationsQueryString,
  buildObservationPayloadFromDraft,
  canApproveGrowth,
  canEditGrowth,
  canReadGrowth,
  canRecordGrowthObservations,
  computeChartBarPercent,
  createInitialExperimentDraft,
  createInitialObservationDraft,
  createInitialRecommendationDraft,
  formatComparisonConclusionLabel,
  formatComparisonDelta,
  formatComparisonMetricValue,
  formatObservationProvenanceLabel,
  formatObservationValue,
  formatRecommendationStatusLabel,
  getLifecycleActions,
  getRecommendationReviewActions,
  targetRequiresBrandApproval,
  validateExperimentDraft,
  validateObservationDraft,
  validateRecommendationDraft,
  type GrowthExperimentView,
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

  test("GROWTH-01C observation helpers distinguish manual vs verified provenance and validate ratios", () => {
    const exp: GrowthExperimentView = {
      id: "00000000-0000-4000-8000-000000000001",
      organizationId: "00000000-0000-4000-8000-000000000002",
      revision: 2,
      title: "Ratio Obs Exp",
      type: "HOOK_AB",
      status: "ACTIVE",
      hypothesis: "Question hooks perform better.",
      objective: "Track hold rates.",
      primaryMetric: "hookHoldRate",
      metricKind: "RATIO",
      secondaryMetrics: ["saveRate"],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "",
      createdBy: "00000000-0000-4000-8000-000000000003",
      activatedAt: "2026-12-01T00:00:00.000Z",
      pausedAt: null,
      completedAt: null,
      archivedAt: null,
      canceledAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      observationCount: 0,
      recommendationCount: 0,
      variants: [
        {
          id: "00000000-0000-4000-8000-000000000010",
          experimentId: "00000000-0000-4000-8000-000000000001",
          key: "a",
          label: "Control A",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
          sortOrder: 0,
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
    };

    const obsDraft = createInitialObservationDraft(
      exp,
      new Date("2026-12-16T12:00:00.000Z"),
    );
    obsDraft.windowEndLocal = "2026-12-15T00:00";
    obsDraft.sourceLabel = "Operator CSV";
    obsDraft.numerator = "60";
    obsDraft.denominator = "120";
    assert.equal(validateObservationDraft(obsDraft, exp), null);
    const payload = buildObservationPayloadFromDraft(obsDraft, exp, "key-1");
    assert.equal(payload.value, 0.5);
    assert.equal(payload.sampleSize, 120);

    obsDraft.numerator = "150";
    assert.match(
      validateObservationDraft(obsDraft, exp) ?? "",
      /cannot exceed denominator/,
    );

    assert.equal(
      formatObservationProvenanceLabel("MANUAL", false),
      "Manual (unverified)",
    );
    assert.equal(
      formatObservationProvenanceLabel("VERIFIED_INTERNAL", false),
      "Source-linked (counts unverified)",
    );
    assert.equal(
      formatObservationProvenanceLabel("VERIFIED_INTERNAL", true),
      "Verified internal",
    );
    assert.equal(
      formatObservationValue(
        { numerator: 30, denominator: 120, value: 0.25, sampleSize: 120 },
        "RATIO",
      ),
      "25.00% (30/120)",
    );
    assert.equal(
      buildGrowthObservationsQueryString({
        provenance: "VERIFIED_INTERNAL",
        take: 10,
      }),
      "?provenance=VERIFIED_INTERNAL&take=10",
    );
  });

  test("GROWTH-01D comparison formatting helpers handle zero baselines, missing data, and bar scaling cleanly", () => {
    assert.equal(
      formatComparisonConclusionLabel("ZERO_BASELINE"),
      "Zero baseline",
    );
    assert.equal(
      formatComparisonConclusionLabel("DUPLICATE_OR_OVERLAPPING_EVIDENCE"),
      "Duplicate / overlapping evidence",
    );
    assert.equal(formatComparisonMetricValue(null, "RATIO"), "Unavailable");
    assert.equal(formatComparisonMetricValue(0.325, "RATIO"), "32.50%");
    assert.equal(
      formatComparisonDelta(
        {
          isControl: false,
          baselineState: "ZERO_BASELINE",
          absoluteDelta: 0.2,
          percentDelta: null,
          observedValue: 0.2,
        },
        "RATIO",
      ),
      "+20.00 pp (Zero baseline)",
    );
    assert.equal(computeChartBarPercent(null, 0.5), 0);
    assert.equal(computeChartBarPercent(0.25, 0.5), 50);
  });

  test("GROWTH-01E recommendation helpers require evidence links and enforce brand approval indicators", () => {
    assert.equal(targetRequiresBrandApproval("BRAND_BRAIN_CHANGE"), true);
    assert.equal(targetRequiresBrandApproval("CREATIVE_DNA_CHANGE"), true);
    assert.equal(targetRequiresBrandApproval("HOOK_PLAYBOOK"), false);

    const draft = createInitialRecommendationDraft();
    draft.title = "Keep 30s pacing in playbook";
    draft.summary = "30s pacing showed higher retention.";
    draft.proposedRule = "Prefer 30s pacing for Shorts.";
    draft.evidenceSummary = "Backed by 2 verified observations.";
    assert.match(
      validateRecommendationDraft(draft) ?? "",
      /at least one recorded observation/,
    );
    draft.linkedObservationIds = ["00000000-0000-4000-8000-000000000001"];
    assert.equal(validateRecommendationDraft(draft), null);

    assert.equal(
      formatRecommendationStatusLabel("ACCEPTED"),
      "Accepted (separate learning)",
    );
    assert.deepEqual(
      getRecommendationReviewActions("PROPOSED", true).map((a) => a.decision),
      ["UNDER_REVIEW", "ACCEPTED", "REJECTED", "OVERRIDDEN"],
    );
    assert.deepEqual(getRecommendationReviewActions("PROPOSED", false), []);
  });
});
