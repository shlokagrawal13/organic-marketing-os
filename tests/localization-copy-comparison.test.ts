import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { CONTENT_CALENDAR_PLATFORMS } from "../packages/core/content-calendar";
import {
  DEFAULT_LOCALIZATION_PLATFORM,
  LOCALIZATION_PLATFORM_CONTEXT_NOTE,
  LOCALIZATION_SUPPORTED_PLATFORMS,
  buildComparisonSnapshotKey,
  buildDraftComparisonDiff,
  buildSingleCheckSnapshotKey,
  canReusePrimaryCheckResult,
  getDistinctComparisonLocales,
  isDistinctComparisonLocale,
  validateScopedLocalizationCheckResponse,
  type ScopedLocalizationCheckResult,
} from "../apps/web/app/localization-copy-comparison-helpers";

function makeCheckResult(
  overrides: {
    organizationId?: string;
    workspaceTimezone?: string;
    targetLocale?: "IN_EN_HINGLISH" | "IN_HI" | "US_EN" | "UK_EN" | "JP_JA";
    label?: string;
    currencyCode?: string;
    currencySymbol?: string;
    timezoneDisplayLabel?: string;
    platform?: string;
    title?: string;
    readinessScore?: number;
    readinessTier?:
      "READY_FOR_NATIVE_REVIEW" | "NEEDS_ADAPTATION" | "HIGH_FRICTION";
    hasCta?: boolean;
    seasonalCueMatched?: boolean;
    detectedForeignCurrencies?: string[];
    detectedForeignTimezones?: string[];
    detectedTerminologyFlags?: string[];
    issues?: Array<{
      dimension:
        | "LANGUAGE"
        | "CURRENCY"
        | "TIMEZONE"
        | "TERMINOLOGY"
        | "CTA"
        | "CULTURAL_REFERENCES"
        | "SEASONAL_EVENTS";
      severity: "WARNING" | "INFO";
      message: string;
      suggestion: string;
    }>;
    recommendations?: string[];
    seasonalComplete?: boolean;
    evaluatedSeasonal?: number;
    totalRelevantSeasonal?: number;
    scanLimit?: number;
    disclosure?: string | null;
  } = {},
): ScopedLocalizationCheckResult {
  const targetLocale = overrides.targetLocale ?? "IN_EN_HINGLISH";
  const label = overrides.label ?? "India (English / Hinglish)";
  const currencyCode = overrides.currencyCode ?? "INR";
  const currencySymbol = overrides.currencySymbol ?? "₹";
  const timezoneDisplayLabel =
    overrides.timezoneDisplayLabel ?? "IST (Asia/Kolkata)";
  const seasonalComplete = overrides.seasonalComplete ?? true;
  const evaluatedSeasonal = overrides.evaluatedSeasonal ?? 1;
  const totalRelevantSeasonal = overrides.totalRelevantSeasonal ?? 1;
  const scanLimit = overrides.scanLimit ?? 100;
  return {
    readOnly: true,
    organizationId: overrides.organizationId ?? "org-1",
    workspaceTimezone: overrides.workspaceTimezone ?? "Asia/Kolkata",
    defaultTargetLocale: "IN_EN_HINGLISH",
    coverage: {
      complete: seasonalComplete,
      seasonalComplete,
      evaluatedSeasonal,
      totalRelevantSeasonal,
      scanLimit,
      disclosure:
        overrides.disclosure ??
        (seasonalComplete
          ? null
          : `Partial seasonal research notice: evaluated newest ${evaluatedSeasonal} of ${totalRelevantSeasonal} locale-relevant seasonal/audience records.`),
    },
    profileGuide: {
      code: targetLocale,
      label,
      currencyCode,
      currencySymbol,
      timezoneDisplayLabel,
      culturalGuidance: "Cultural note",
      humorGuidance: "Humor note",
      examplesGuidance: "Examples note",
      ctaGuidance: "CTA note",
      localTerminologyExamples: ["UPI"],
      seasonalMilestones: ["Diwali"],
    },
    evaluation: {
      contentId: "preview-draft",
      title: overrides.title ?? "Launch Draft",
      platform: overrides.platform ?? "Instagram",
      format: "Preview",
      status: "PREVIEW",
      targetLocale,
      readinessScore: overrides.readinessScore ?? 80,
      readinessTier: overrides.readinessTier ?? "READY_FOR_NATIVE_REVIEW",
      detectedForeignCurrencies: overrides.detectedForeignCurrencies ?? [],
      detectedForeignTimezones: overrides.detectedForeignTimezones ?? [],
      detectedTerminologyFlags: overrides.detectedTerminologyFlags ?? [],
      hasCta: overrides.hasCta ?? true,
      seasonalCueMatched: overrides.seasonalCueMatched ?? false,
      issues: overrides.issues ?? [],
      recommendations: overrides.recommendations ?? ["Confirm tone natively."],
      updatedAt: "2026-12-29T00:00:00.000Z",
    },
  };
}

describe("localization-copy-comparison-helpers", () => {
  test("reuses canonical supported platforms, preserves Instagram default, and states echoed-only semantics", () => {
    assert.deepEqual(
      [...LOCALIZATION_SUPPORTED_PLATFORMS],
      [...CONTENT_CALENDAR_PLATFORMS],
    );
    assert.equal(DEFAULT_LOCALIZATION_PLATFORM, "Instagram");
    assert.match(
      LOCALIZATION_PLATFORM_CONTEXT_NOTE,
      /do not vary by platform/i,
    );
  });

  test("filters distinct supported comparison locales safely", () => {
    const all = [
      { code: "IN_EN_HINGLISH" as const, label: "India (English / Hinglish)" },
      { code: "UK_EN" as const, label: "United Kingdom (English)" },
      { code: "JP_JA" as const, label: "Japan (Japanese)" },
    ];
    assert.deepEqual(
      getDistinctComparisonLocales(all, "IN_EN_HINGLISH").map((l) => l.code),
      ["UK_EN", "JP_JA"],
    );
    assert.equal(isDistinctComparisonLocale("UK_EN", "UK_EN"), false);
    assert.equal(isDistinctComparisonLocale("UK_EN", ""), false);
    assert.equal(isDistinctComparisonLocale("UK_EN", "XX_XX"), false);
    assert.equal(isDistinctComparisonLocale("UK_EN", "JP_JA"), true);
  });

  test("validates strict check response shape, workspace, locale, platform, enums, coverage bounds, forbidden fields, and duplicates", () => {
    const expected = {
      base: "/workspaces/org-1",
      targetLocale: "UK_EN" as const,
      platform: "YouTube",
    };
    const valid = makeCheckResult({
      organizationId: "org-1",
      targetLocale: "UK_EN",
      label: "United Kingdom (English)",
      currencyCode: "GBP",
      currencySymbol: "£",
      timezoneDisplayLabel: "GMT / BST (Europe/London)",
      platform: "YouTube",
      readinessScore: 60,
      readinessTier: "NEEDS_ADAPTATION",
      detectedForeignCurrencies: ["USD ($)"],
      detectedForeignTimezones: ["PST"],
      issues: [
        {
          dimension: "CURRENCY",
          severity: "WARNING",
          message: "Contains USD ($) pricing while targeting GBP (£).",
          suggestion: "Convert to GBP (£).",
        },
      ],
    });
    assert.deepEqual(
      validateScopedLocalizationCheckResponse(valid, expected)?.evaluation
        .platform,
      "YouTube",
    );

    // Wrong workspace
    assert.equal(
      validateScopedLocalizationCheckResponse(
        { ...valid, organizationId: "org-other" },
        expected,
      ),
      null,
    );
    // Non-readOnly
    assert.equal(
      validateScopedLocalizationCheckResponse(
        { ...valid, readOnly: false },
        expected,
      ),
      null,
    );
    // Wrong locale on profileGuide or evaluation
    assert.equal(
      validateScopedLocalizationCheckResponse(
        { ...valid, profileGuide: { ...valid.profileGuide, code: "US_EN" } },
        expected,
      ),
      null,
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: { ...valid.evaluation, targetLocale: "US_EN" },
        },
        expected,
      ),
      null,
    );
    // Wrong platform echoed
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: { ...valid.evaluation, platform: "Instagram" },
        },
        expected,
      ),
      null,
    );
    // Out-of-bounds score or unknown enum
    assert.equal(
      validateScopedLocalizationCheckResponse(
        { ...valid, evaluation: { ...valid.evaluation, readinessScore: 101 } },
        expected,
      ),
      null,
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: { ...valid.evaluation, readinessTier: "WINNER" },
        },
        expected,
      ),
      null,
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: {
            ...valid.evaluation,
            issues: [
              {
                dimension: "UNKNOWN_DIM",
                severity: "WARNING",
                message: "x",
                suggestion: "y",
              },
            ],
          },
        },
        expected,
      ),
      null,
    );
    // Duplicate issues or duplicate detected flags rejected
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: {
            ...valid.evaluation,
            issues: [valid.evaluation.issues[0]!, valid.evaluation.issues[0]!],
          },
        },
        expected,
      ),
      null,
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: {
            ...valid.evaluation,
            detectedForeignCurrencies: ["USD ($)", "USD ($)"],
          },
        },
        expected,
      ),
      null,
    );
    // Inconsistent coverage bounds rejected
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          coverage: {
            ...valid.coverage,
            evaluatedSeasonal: 5,
            totalRelevantSeasonal: 3,
          },
        },
        expected,
      ),
      null,
    );
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          coverage: {
            ...valid.coverage,
            complete: false,
            seasonalComplete: false,
            evaluatedSeasonal: 1,
            totalRelevantSeasonal: 2,
            disclosure: null,
          },
        },
        expected,
      ),
      null,
    );
    // Forbidden internal field rejected
    assert.equal(
      validateScopedLocalizationCheckResponse(
        { ...valid, passwordHash: "scrypt:leak" },
        expected,
      ),
      null,
    );
    // Bad updatedAt rejected
    assert.equal(
      validateScopedLocalizationCheckResponse(
        {
          ...valid,
          evaluation: { ...valid.evaluation, updatedAt: "not-a-date" },
        },
        expected,
      ),
      null,
    );
  });

  test("binds reuse strictly to workspace, role, revision, reload, primary locale, platform, and every draft field", () => {
    const baseCtx = {
      base: "/workspaces/org-1",
      role: "OWNER",
      savedRevision: 2,
      reloadNonce: 0,
      primaryLocale: "IN_EN_HINGLISH" as const,
      platform: "YouTube",
      title: "दिवाली Offer",
      hook: "₹499 में खास",
      body: "تفاصيل العرض بالعربية",
      cta: "DM NOW",
    };
    const key = buildSingleCheckSnapshotKey(baseCtx);
    const compareKey = buildComparisonSnapshotKey({
      ...baseCtx,
      secondaryLocale: "JP_JA",
    });
    assert.notEqual(key, compareKey);
    assert.equal(canReusePrimaryCheckResult(key, baseCtx), true);
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, role: "EDITOR" }),
      false,
    );
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, savedRevision: 3 }),
      false,
    );
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, reloadNonce: 1 }),
      false,
    );
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, platform: "Instagram" }),
      false,
    );
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, primaryLocale: "IN_HI" }),
      false,
    );
    assert.equal(
      canReusePrimaryCheckResult(key, { ...baseCtx, body: `${baseCtx.body}!` }),
      false,
    );
    assert.equal(canReusePrimaryCheckResult(null, baseCtx), false);
  });

  test("separates shared findings from market-specific differences with Unicode/RTL text and never claims a winner", () => {
    const primary = makeCheckResult({
      targetLocale: "IN_EN_HINGLISH",
      label: "India (English / Hinglish)",
      currencyCode: "INR",
      currencySymbol: "₹",
      timezoneDisplayLabel: "IST (Asia/Kolkata)",
      platform: "LinkedIn",
      title: "عرض رمضان | दिवाली Launch 日本語",
      readinessScore: 40,
      readinessTier: "HIGH_FRICTION",
      hasCta: false,
      seasonalCueMatched: true,
      detectedForeignCurrencies: ["USD ($)", "EUR (€)"],
      detectedForeignTimezones: ["PST"],
      detectedTerminologyFlags: ["zip code"],
      issues: [
        {
          dimension: "CURRENCY",
          severity: "WARNING",
          message: "Contains USD ($) pricing/currency while targeting INR (₹).",
          suggestion: "Convert to INR (₹).",
        },
        {
          dimension: "CURRENCY",
          severity: "WARNING",
          message: "Contains EUR (€) pricing/currency while targeting INR (₹).",
          suggestion: "Convert to INR (₹).",
        },
        {
          dimension: "TERMINOLOGY",
          severity: "WARNING",
          message: 'Detected "zip code" which can feel foreign in India.',
          suggestion: 'Consider replacing "zip code" with PIN code.',
        },
        {
          dimension: "CTA",
          severity: "WARNING",
          message: "Missing explicit CTA for localized conversion.",
          suggestion: "Use DM / WhatsApp CTA.",
        },
      ],
      recommendations: ["Shared note.", "India-specific seasonal note."],
    });

    const secondary = makeCheckResult({
      targetLocale: "JP_JA",
      label: "Japan (Japanese)",
      currencyCode: "JPY",
      currencySymbol: "¥",
      timezoneDisplayLabel: "JST (Asia/Tokyo)",
      platform: "LinkedIn",
      title: "عرض رمضان | दिवाली Launch 日本語",
      readinessScore: 60,
      readinessTier: "NEEDS_ADAPTATION",
      hasCta: false,
      seasonalCueMatched: false,
      detectedForeignCurrencies: ["USD ($)"],
      detectedForeignTimezones: ["PST"],
      detectedTerminologyFlags: ["zip code"],
      issues: [
        {
          dimension: "LANGUAGE",
          severity: "WARNING",
          message:
            "No Japanese kana/kanji script detected for Japan (JP_JA) target.",
          suggestion: "Adapt into natural Japanese.",
        },
        {
          dimension: "CURRENCY",
          severity: "WARNING",
          message: "Contains USD ($) pricing/currency while targeting JPY (¥).",
          suggestion: "Convert to JPY (¥).",
        },
        {
          dimension: "TERMINOLOGY",
          severity: "WARNING",
          message: 'Detected "zip code" which can feel foreign in Japan.',
          suggestion: 'Consider replacing "zip code" with 郵便番号.',
        },
        {
          dimension: "CTA",
          severity: "WARNING",
          message: "Missing explicit CTA for localized conversion.",
          suggestion: "Use respectful Japanese CTA.",
        },
      ],
      recommendations: ["Shared note.", "Japan-specific courtesy note."],
    });

    const diff = buildDraftComparisonDiff(primary, secondary);
    assert.equal(diff.scoreDelta, 20);
    assert.equal(diff.hasDifferences, true);

    // Signal sets accurately split shared vs market-specific
    assert.deepEqual(diff.signals.sharedCurrencies, ["USD ($)"]);
    assert.deepEqual(diff.signals.onlyPrimaryCurrencies, ["EUR (€)"]);
    assert.deepEqual(diff.signals.onlySecondaryCurrencies, []);
    assert.deepEqual(diff.signals.sharedTimezones, ["PST"]);
    assert.deepEqual(diff.signals.sharedTerminology, ["zip code"]);
    assert.equal(diff.signals.hasCtaDiffers, false);
    assert.equal(diff.signals.seasonalCueDiffers, true);

    // Shared both-markets issues keep both verbatim entries; unique issues stay isolated
    assert.equal(diff.sharedBothMarketsIssues.length, 3); // USD, zip code, CTA
    assert.equal(diff.onlyPrimaryIssues.length, 1); // EUR
    assert.equal(diff.onlyPrimaryIssues[0]?.message.includes("EUR"), true);
    assert.equal(diff.onlySecondaryIssues.length, 1); // LANGUAGE
    assert.equal(diff.onlySecondaryIssues[0]?.dimension, "LANGUAGE");

    assert.deepEqual(diff.sharedRecommendations, ["Shared note."]);
    assert.deepEqual(diff.onlyPrimaryRecommendations, [
      "India-specific seasonal note.",
    ]);
    assert.deepEqual(diff.onlySecondaryRecommendations, [
      "Japan-specific courtesy note.",
    ]);

    const serialized = JSON.stringify(diff).toLowerCase();
    assert.equal(serialized.includes("winner"), false);
    assert.equal(serialized.includes("winning"), false);
  });
});
