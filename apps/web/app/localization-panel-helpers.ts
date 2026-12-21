import { TARGET_LOCALES } from "../../../packages/core/localization";
import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";
import type {
  ContentLocalizationEvaluation,
  LocalizationAuditReport,
} from "../../../packages/core/localization";

export type LocalizationAccessLossStatus = 401 | 403 | 404;

export const LOCALIZATION_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Could not load localization audit.",
  "Could not export localization readiness report.",
  "Localization CSV export failed.",
  "Localization JSON export failed.",
  "Could not evaluate localization readiness.",
  "Invalid localization audit response.",
  "Invalid localization check response.",
]);

export function isLocalizationAccessLossStatus(
  status: unknown,
): status is LocalizationAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getLocalizationAccessLossMessage(
  status: LocalizationAccessLossStatus,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 404) {
    return "This workspace is no longer available.";
  }
  return "Localization audits and adaptation tools are restricted to workspace staff roles.";
}

export function formatLocalizationError(
  err: unknown,
  fallback: string,
): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return sanitizeUserFacingError(message, fallback, LOCALIZATION_SAFE_ERRORS);
}

export function isCsvContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.split(";", 1)[0].trim().toLowerCase() === "text/csv";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function validIssues(value: unknown) {
  return (
    Array.isArray(value) &&
    value.every(
      (issue) =>
        isRecord(issue) &&
        strings([issue.dimension, issue.message, issue.suggestion]),
    )
  );
}

// The API envelope alone does not guarantee safe renderable fields or the requested tenant.
export function matchesLocalizationScope(
  value: unknown,
  base: string,
  locale: string,
) {
  return (
    isRecord(value) &&
    typeof value.organizationId === "string" &&
    base === "/workspaces/" + value.organizationId &&
    (!locale || locale === value.targetLocale)
  );
}

export function isScopedLocalizationReport(
  value: unknown,
  base: string,
  locale: string,
): value is LocalizationAuditReport {
  if (
    !isValidLocalizationAuditReport(value) ||
    !matchesLocalizationScope(value, base, locale)
  )
    return false;
  const { profileGuide: g, brandContext: b, summary: s, targetLocale } = value;
  return (
    TARGET_LOCALES.includes(targetLocale) &&
    g.code === targetLocale &&
    strings(g.localTerminologyExamples) &&
    strings(g.seasonalMilestones) &&
    strings([
      value.workspaceTimezone,
      value.analysisBasis,
      value.methodologyNotice,
      g.label,
      g.currencyCode,
      g.timezoneDisplayLabel,
      g.culturalGuidance,
      g.humorGuidance,
      g.examplesGuidance,
      g.ctaGuidance,
      b.declaredMarket,
      b.declaredLanguages,
    ]) &&
    (value.coverage?.disclosure == null ||
      typeof value.coverage.disclosure === "string") &&
    (s.avgReadinessScore === null || Number.isFinite(s.avgReadinessScore)) &&
    [
      s.auditedDraftCount,
      s.currencyMismatchCount,
      s.timezoneMismatchCount,
      s.terminologyFlagCount,
      s.matchingSeasonalRecordsCount,
      value.pagination.totalCount,
    ].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    value.items.every(
      (item) =>
        item != null &&
        item.targetLocale === targetLocale &&
        strings([
          item.contentId,
          item.title,
          item.format,
          item.platform,
          item.readinessTier,
        ]) &&
        Number.isFinite(item.readinessScore) &&
        validIssues(item.issues) &&
        strings(item.recommendations),
    )
  );
}

export function isValidLocalizationAuditReport(
  value: unknown,
): value is LocalizationAuditReport {
  if (!isRecord(value)) return false;
  if (typeof value.targetLocale !== "string" || !value.targetLocale)
    return false;
  if (!isRecord(value.summary) || !isRecord(value.profileGuide)) return false;
  if (!isRecord(value.brandContext) || !isRecord(value.pagination))
    return false;
  if (!Array.isArray(value.items)) return false;
  if (typeof value.pagination.totalCount !== "number") return false;
  if (typeof value.pagination.hasMore !== "boolean") return false;
  return true;
}

export function isValidLocalizationCheckResponse(
  value: unknown,
): value is { evaluation: ContentLocalizationEvaluation } {
  if (!isRecord(value) || !isRecord(value.evaluation)) return false;
  if (typeof value.evaluation.readinessScore !== "number") return false;
  if (typeof value.evaluation.readinessTier !== "string") return false;
  if (!validIssues(value.evaluation.issues)) return false;
  return true;
}

export function isValidLocalizationExportJson(
  value: unknown,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  return isRecord(value.summary) && Array.isArray(value.items);
}
