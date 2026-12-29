import { CONTENT_CALENDAR_PLATFORMS } from "../../../packages/core/content-calendar";
import {
  TARGET_LOCALES,
  findForbiddenLocalizationFields,
  type ContentLocalizationEvaluation,
  type LocalizationIssue,
  type TargetLocale,
} from "../../../packages/core/localization";

export const LOCALIZATION_SUPPORTED_PLATFORMS = CONTENT_CALENDAR_PLATFORMS;
export const DEFAULT_LOCALIZATION_PLATFORM = "Instagram" as const;

export const LOCALIZATION_PLATFORM_CONTEXT_NOTE =
  "Platform context is echoed with the check result for planning reference. Scoring rules do not vary by platform.";

export const LOCALIZATION_EXPORT_SEPARATION_NOTE =
  "CSV and JSON exports contain saved workspace drafts only — never unsaved test copy or comparison results.";

export const LOCALIZATION_HEURISTIC_COMPARISON_NOTE =
  "Heuristic comparison only — no preferred market, translation, seasonal date, or business outcome is inferred.";

const VALID_READINESS_TIERS = new Set([
  "READY_FOR_NATIVE_REVIEW",
  "NEEDS_ADAPTATION",
  "HIGH_FRICTION",
]);

const VALID_ISSUE_DIMENSIONS = new Set([
  "LANGUAGE",
  "CURRENCY",
  "TIMEZONE",
  "TERMINOLOGY",
  "CTA",
  "CULTURAL_REFERENCES",
  "SEASONAL_EVENTS",
]);

const VALID_ISSUE_SEVERITIES = new Set(["WARNING", "INFO"]);

const MAX_ARRAY_LEN = 200;
const MAX_GUIDE_ARRAY_LEN = 100;
const MAX_TEXT_LEN = 2000;
const MAX_TIMEZONE_LEN = 256;

export interface LocalizationCheckCoverage {
  complete: boolean;
  seasonalComplete: boolean;
  evaluatedSeasonal: number;
  totalRelevantSeasonal: number;
  scanLimit: number;
  disclosure: string | null;
}

export interface LocalizationCheckProfileGuide {
  code: TargetLocale;
  label: string;
  currencyCode: string;
  currencySymbol: string;
  timezoneDisplayLabel: string;
  culturalGuidance: string;
  humorGuidance: string;
  examplesGuidance: string;
  ctaGuidance: string;
  localTerminologyExamples: string[];
  seasonalMilestones: string[];
}

export interface ScopedLocalizationCheckResult {
  readOnly: true;
  organizationId: string;
  settingsRevision?: number;
  workspaceTimezone: string;
  defaultTargetLocale: TargetLocale;
  coverage: LocalizationCheckCoverage;
  profileGuide: LocalizationCheckProfileGuide;
  evaluation: ContentLocalizationEvaluation;
}

export interface LocalizationDraftContext {
  base: string;
  userId?: string;
  role: string;
  savedRevision: number | null;
  reloadNonce: number;
  primaryLocale: TargetLocale | "";
  platform: string;
  title: string;
  hook: string;
  body: string;
  cta: string;
}

export interface LocalizationComparisonContext extends LocalizationDraftContext {
  secondaryLocale: TargetLocale | "";
}

export interface EvaluatedFieldSummary {
  field: "Title" | "Hook" | "Body" | "CTA";
  status: "Provided" | "Empty";
  length: number;
}

export interface SharedBothMarketsIssue {
  signalKey: string;
  dimension: LocalizationIssue["dimension"];
  severity: LocalizationIssue["severity"];
  primaryIssue: LocalizationIssue;
  secondaryIssue: LocalizationIssue;
  guidanceDiffers: boolean;
}

export interface DraftComparisonDiff {
  scoreDelta: number;
  signals: {
    sharedCurrencies: string[];
    onlyPrimaryCurrencies: string[];
    onlySecondaryCurrencies: string[];
    sharedTimezones: string[];
    onlyPrimaryTimezones: string[];
    onlySecondaryTimezones: string[];
    sharedTerminology: string[];
    onlyPrimaryTerminology: string[];
    onlySecondaryTerminology: string[];
    hasCtaDiffers: boolean;
    seasonalCueDiffers: boolean;
  };
  sharedExactIssues: LocalizationIssue[];
  sharedBothMarketsIssues: SharedBothMarketsIssue[];
  onlyPrimaryIssues: LocalizationIssue[];
  onlySecondaryIssues: LocalizationIssue[];
  sharedRecommendations: string[];
  onlyPrimaryRecommendations: string[];
  onlySecondaryRecommendations: string[];
  hasSharedFindings: boolean;
  hasDifferences: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTargetLocale(value: unknown): value is TargetLocale {
  return (
    typeof value === "string" &&
    (TARGET_LOCALES as readonly string[]).includes(value)
  );
}

function isBoundedString(
  value: unknown,
  maxLen: number,
  allowEmpty = true,
): value is string {
  if (typeof value !== "string" || value.length > maxLen) return false;
  return allowEmpty || value.trim().length > 0;
}

function isBoundedStringArray(
  value: unknown,
  maxItems: number,
  maxItemLen = MAX_TEXT_LEN,
): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxItems &&
    value.every((entry) => isBoundedString(entry, maxItemLen, true))
  );
}

function hasDuplicates(values: string[]): boolean {
  return new Set(values).size !== values.length;
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function getDistinctComparisonLocales<
  T extends { code: TargetLocale; label: string },
>(availableLocales: readonly T[], primaryLocale: TargetLocale | ""): T[] {
  return availableLocales.filter((loc) => loc.code !== primaryLocale);
}

export function isDistinctComparisonLocale(
  primaryLocale: string,
  secondaryLocale: string,
): secondaryLocale is TargetLocale {
  return (
    isTargetLocale(primaryLocale) &&
    isTargetLocale(secondaryLocale) &&
    primaryLocale !== secondaryLocale
  );
}

export function validateScopedLocalizationCheckResponse(
  value: unknown,
  expected: {
    base: string;
    targetLocale: TargetLocale;
    platform: string;
    settingsRevision?: number | null;
  },
): ScopedLocalizationCheckResult | null {
  if (!isRecord(value)) return null;
  if (value.readOnly !== true) return null;
  if (!isBoundedString(value.organizationId, 128, false)) return null;
  if (expected.base !== `/workspaces/${value.organizationId}`) return null;
  if (value.settingsRevision !== undefined) {
    if (!isSafeNonNegativeInt(value.settingsRevision)) return null;
  }
  if (
    typeof expected.settingsRevision === "number" &&
    value.settingsRevision !== expected.settingsRevision
  ) {
    return null;
  }
  if (!isBoundedString(value.workspaceTimezone, MAX_TIMEZONE_LEN, false))
    return null;
  if (!isTargetLocale(value.defaultTargetLocale)) return null;
  if (findForbiddenLocalizationFields(value).length > 0) return null;

  // Coverage validation
  const cov = value.coverage;
  if (!isRecord(cov)) return null;
  if (typeof cov.complete !== "boolean") return null;
  if (typeof cov.seasonalComplete !== "boolean") return null;
  if (cov.complete !== cov.seasonalComplete) return null;
  if (
    !isSafeNonNegativeInt(cov.evaluatedSeasonal) ||
    !isSafeNonNegativeInt(cov.totalRelevantSeasonal) ||
    !isSafeNonNegativeInt(cov.scanLimit) ||
    cov.scanLimit < 1
  ) {
    return null;
  }
  if (cov.evaluatedSeasonal > cov.scanLimit) return null;
  if (cov.evaluatedSeasonal > cov.totalRelevantSeasonal) return null;
  if (
    cov.seasonalComplete &&
    cov.evaluatedSeasonal !== cov.totalRelevantSeasonal
  )
    return null;
  if (cov.seasonalComplete) {
    if (
      cov.disclosure !== null &&
      !isBoundedString(cov.disclosure, MAX_TEXT_LEN)
    )
      return null;
  } else if (!isBoundedString(cov.disclosure, MAX_TEXT_LEN, false)) {
    return null;
  }

  // Profile guide validation
  const guide = value.profileGuide;
  if (!isRecord(guide)) return null;
  if (guide.code !== expected.targetLocale) return null;
  if (
    !isBoundedString(guide.label, 200, false) ||
    !isBoundedString(guide.currencyCode, 16, false) ||
    !isBoundedString(guide.currencySymbol, 16, false) ||
    !isBoundedString(guide.timezoneDisplayLabel, 128, false) ||
    !isBoundedString(guide.culturalGuidance, MAX_TEXT_LEN) ||
    !isBoundedString(guide.humorGuidance, MAX_TEXT_LEN) ||
    !isBoundedString(guide.examplesGuidance, MAX_TEXT_LEN) ||
    !isBoundedString(guide.ctaGuidance, MAX_TEXT_LEN) ||
    !isBoundedStringArray(
      guide.localTerminologyExamples,
      MAX_GUIDE_ARRAY_LEN,
    ) ||
    !isBoundedStringArray(guide.seasonalMilestones, MAX_GUIDE_ARRAY_LEN)
  ) {
    return null;
  }

  // Evaluation validation
  const ev = value.evaluation;
  if (!isRecord(ev)) return null;
  if (ev.targetLocale !== expected.targetLocale) return null;
  if (ev.platform !== expected.platform) return null;
  if (
    !isBoundedString(ev.contentId, 128, false) ||
    !isBoundedString(ev.title, 400, true) ||
    !isBoundedString(ev.format, 64, false) ||
    !isBoundedString(ev.status, 64, false)
  ) {
    return null;
  }
  if (
    typeof ev.readinessScore !== "number" ||
    !Number.isFinite(ev.readinessScore) ||
    ev.readinessScore < 0 ||
    ev.readinessScore > 100
  ) {
    return null;
  }
  if (
    typeof ev.readinessTier !== "string" ||
    !VALID_READINESS_TIERS.has(ev.readinessTier)
  ) {
    return null;
  }
  if (typeof ev.hasCta !== "boolean") return null;
  if (typeof ev.seasonalCueMatched !== "boolean") return null;

  if (
    !isBoundedStringArray(ev.detectedForeignCurrencies, MAX_ARRAY_LEN, 128) ||
    !isBoundedStringArray(ev.detectedForeignTimezones, MAX_ARRAY_LEN, 128) ||
    !isBoundedStringArray(ev.detectedTerminologyFlags, MAX_ARRAY_LEN, 128) ||
    !isBoundedStringArray(ev.recommendations, MAX_ARRAY_LEN, MAX_TEXT_LEN)
  ) {
    return null;
  }
  if (
    hasDuplicates(ev.detectedForeignCurrencies) ||
    hasDuplicates(ev.detectedForeignTimezones) ||
    hasDuplicates(ev.detectedTerminologyFlags)
  ) {
    return null;
  }

  if (!Array.isArray(ev.issues) || ev.issues.length > MAX_ARRAY_LEN) {
    return null;
  }
  const seenIssues = new Set<string>();
  for (const issue of ev.issues) {
    if (!isRecord(issue)) return null;
    if (
      typeof issue.dimension !== "string" ||
      !VALID_ISSUE_DIMENSIONS.has(issue.dimension)
    ) {
      return null;
    }
    if (
      typeof issue.severity !== "string" ||
      !VALID_ISSUE_SEVERITIES.has(issue.severity)
    ) {
      return null;
    }
    if (
      !isBoundedString(issue.message, MAX_TEXT_LEN, false) ||
      !isBoundedString(issue.suggestion, MAX_TEXT_LEN, true)
    ) {
      return null;
    }
    const issueKey = JSON.stringify([
      issue.dimension,
      issue.severity,
      issue.message,
      issue.suggestion,
    ]);
    if (seenIssues.has(issueKey)) return null;
    seenIssues.add(issueKey);
  }

  if (
    !isBoundedString(ev.updatedAt, 64, false) ||
    !Number.isFinite(Date.parse(ev.updatedAt))
  ) {
    return null;
  }

  return value as unknown as ScopedLocalizationCheckResult;
}

export function buildSingleCheckSnapshotKey(
  ctx: LocalizationDraftContext,
): string {
  return JSON.stringify([
    ctx.base,
    ctx.userId ?? "",
    ctx.role,
    ctx.savedRevision ?? "pending",
    ctx.reloadNonce,
    ctx.primaryLocale,
    ctx.platform,
    ctx.title,
    ctx.hook,
    ctx.body,
    ctx.cta,
  ]);
}

export function buildComparisonSnapshotKey(
  ctx: LocalizationComparisonContext,
): string {
  return JSON.stringify([
    ctx.base,
    ctx.userId ?? "",
    ctx.role,
    ctx.savedRevision ?? "pending",
    ctx.reloadNonce,
    ctx.primaryLocale,
    ctx.secondaryLocale,
    ctx.platform,
    ctx.title,
    ctx.hook,
    ctx.body,
    ctx.cta,
  ]);
}

export function canReusePrimaryCheckResult(
  cachedKey: string | null,
  ctx: LocalizationDraftContext,
): boolean {
  if (!cachedKey) return false;
  return cachedKey === buildSingleCheckSnapshotKey(ctx);
}

export function buildEvaluatedFieldsSummary(draft: {
  title: string;
  hook: string;
  body: string;
  cta: string;
}): EvaluatedFieldSummary[] {
  return [
    {
      field: "Title",
      status: draft.title.trim().length > 0 ? "Provided" : "Empty",
      length: draft.title.trim().length,
    },
    {
      field: "Hook",
      status: draft.hook.trim().length > 0 ? "Provided" : "Empty",
      length: draft.hook.trim().length,
    },
    {
      field: "Body",
      status: draft.body.trim().length > 0 ? "Provided" : "Empty",
      length: draft.body.trim().length,
    },
    {
      field: "CTA",
      status: draft.cta.trim().length > 0 ? "Provided" : "Empty",
      length: draft.cta.trim().length,
    },
  ];
}

function splitSets(primary: string[], secondary: string[]) {
  const pSet = new Set(primary);
  const sSet = new Set(secondary);
  return {
    shared: primary.filter((item) => sSet.has(item)),
    onlyPrimary: primary.filter((item) => !sSet.has(item)),
    onlySecondary: secondary.filter((item) => !pSet.has(item)),
  };
}

function deriveIssueSignalKey(
  issue: LocalizationIssue,
  evaluation: ContentLocalizationEvaluation,
): string {
  if (issue.dimension === "CURRENCY") {
    const matched = evaluation.detectedForeignCurrencies.find((code) =>
      issue.message.includes(code),
    );
    if (matched) return `CURRENCY:${issue.severity}:${matched}`;
  }
  if (issue.dimension === "TIMEZONE") {
    const matched = evaluation.detectedForeignTimezones.find((tz) =>
      issue.message.toLowerCase().includes(tz.toLowerCase()),
    );
    if (matched) return `TIMEZONE:${issue.severity}:${matched.toLowerCase()}`;
  }
  if (issue.dimension === "TERMINOLOGY") {
    const matched = evaluation.detectedTerminologyFlags.find(
      (term) =>
        issue.message.includes(`"${term}"`) ||
        issue.message.toLowerCase().includes(term.toLowerCase()),
    );
    if (matched)
      return `TERMINOLOGY:${issue.severity}:${matched.toLowerCase()}`;
  }
  if (issue.dimension === "CTA" || issue.dimension === "LANGUAGE") {
    return `${issue.dimension}:${issue.severity}`;
  }
  return `${issue.dimension}:${issue.severity}:${issue.message.trim().toLowerCase()}`;
}

function exactIssueKey(issue: LocalizationIssue): string {
  return JSON.stringify([
    issue.dimension,
    issue.severity,
    issue.message,
    issue.suggestion,
  ]);
}

export function buildDraftComparisonDiff(
  primary: ScopedLocalizationCheckResult,
  secondary: ScopedLocalizationCheckResult,
): DraftComparisonDiff {
  const pEval = primary.evaluation;
  const sEval = secondary.evaluation;

  const currencies = splitSets(
    pEval.detectedForeignCurrencies,
    sEval.detectedForeignCurrencies,
  );
  const timezones = splitSets(
    pEval.detectedForeignTimezones,
    sEval.detectedForeignTimezones,
  );
  const terminology = splitSets(
    pEval.detectedTerminologyFlags,
    sEval.detectedTerminologyFlags,
  );

  const hasCtaDiffers = pEval.hasCta !== sEval.hasCta;
  const seasonalCueDiffers =
    pEval.seasonalCueMatched !== sEval.seasonalCueMatched;

  const sExactMap = new Map<string, LocalizationIssue>();
  for (const iss of sEval.issues) {
    sExactMap.set(exactIssueKey(iss), iss);
  }

  const sharedExactIssues: LocalizationIssue[] = [];
  const matchedSecondaryExact = new Set<string>();
  const pRemaining: LocalizationIssue[] = [];
  for (const iss of pEval.issues) {
    const key = exactIssueKey(iss);
    if (sExactMap.has(key)) {
      sharedExactIssues.push(iss);
      matchedSecondaryExact.add(key);
    } else {
      pRemaining.push(iss);
    }
  }
  const sRemaining = sEval.issues.filter(
    (iss) => !matchedSecondaryExact.has(exactIssueKey(iss)),
  );

  const sSignalBuckets = new Map<string, LocalizationIssue[]>();
  for (const iss of sRemaining) {
    const sig = deriveIssueSignalKey(iss, sEval);
    const list = sSignalBuckets.get(sig);
    if (list) list.push(iss);
    else sSignalBuckets.set(sig, [iss]);
  }

  const sharedBothMarketsIssues: SharedBothMarketsIssue[] = [];
  const onlyPrimaryIssues: LocalizationIssue[] = [];
  for (const pIss of pRemaining) {
    const sig = deriveIssueSignalKey(pIss, pEval);
    const bucket = sSignalBuckets.get(sig);
    if (bucket && bucket.length > 0) {
      const sIss = bucket.shift()!;
      sharedBothMarketsIssues.push({
        signalKey: sig,
        dimension: pIss.dimension,
        severity: pIss.severity,
        primaryIssue: pIss,
        secondaryIssue: sIss,
        guidanceDiffers:
          pIss.message !== sIss.message || pIss.suggestion !== sIss.suggestion,
      });
    } else {
      onlyPrimaryIssues.push(pIss);
    }
  }

  const onlySecondaryIssues: LocalizationIssue[] = [];
  for (const bucket of sSignalBuckets.values()) {
    for (const iss of bucket) {
      onlySecondaryIssues.push(iss);
    }
  }

  const recDiff = splitSets(
    [...new Set(pEval.recommendations)],
    [...new Set(sEval.recommendations)],
  );

  const scoreDelta = Math.abs(pEval.readinessScore - sEval.readinessScore);
  const hasSharedFindings =
    sharedExactIssues.length > 0 ||
    sharedBothMarketsIssues.length > 0 ||
    recDiff.shared.length > 0 ||
    currencies.shared.length > 0 ||
    timezones.shared.length > 0 ||
    terminology.shared.length > 0;

  const hasDifferences =
    scoreDelta > 0 ||
    hasCtaDiffers ||
    seasonalCueDiffers ||
    onlyPrimaryIssues.length > 0 ||
    onlySecondaryIssues.length > 0 ||
    recDiff.onlyPrimary.length > 0 ||
    recDiff.onlySecondary.length > 0 ||
    currencies.onlyPrimary.length > 0 ||
    currencies.onlySecondary.length > 0 ||
    timezones.onlyPrimary.length > 0 ||
    timezones.onlySecondary.length > 0 ||
    terminology.onlyPrimary.length > 0 ||
    terminology.onlySecondary.length > 0 ||
    sharedBothMarketsIssues.some((entry) => entry.guidanceDiffers);

  return {
    scoreDelta,
    signals: {
      sharedCurrencies: currencies.shared,
      onlyPrimaryCurrencies: currencies.onlyPrimary,
      onlySecondaryCurrencies: currencies.onlySecondary,
      sharedTimezones: timezones.shared,
      onlyPrimaryTimezones: timezones.onlyPrimary,
      onlySecondaryTimezones: timezones.onlySecondary,
      sharedTerminology: terminology.shared,
      onlyPrimaryTerminology: terminology.onlyPrimary,
      onlySecondaryTerminology: terminology.onlySecondary,
      hasCtaDiffers,
      seasonalCueDiffers,
    },
    sharedExactIssues,
    sharedBothMarketsIssues,
    onlyPrimaryIssues,
    onlySecondaryIssues,
    sharedRecommendations: recDiff.shared,
    onlyPrimaryRecommendations: recDiff.onlyPrimary,
    onlySecondaryRecommendations: recDiff.onlySecondary,
    hasSharedFindings,
    hasDifferences,
  };
}
