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
  "Workspace settings changed. Refresh the localization audit before checking or exporting.",
  "Your session or workspace role changed. Refreshing your workspace access.",
  "Localization request identity could not be verified.",
]);

const OPAQUE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function createOpaqueLocalizationRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid && OPAQUE_REQUEST_ID_PATTERN.test(randomUuid)) {
    return randomUuid;
  }
  return `loc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export type LocalizationHeaderCheckResult =
  | { ok: true; serverSettingsRevision: number | null }
  | { ok: false; reason: "identity" | "revision" | "scope" };

export function validateLocalizationResponseHeaders(
  headers: Headers,
  expected: {
    organizationId: string;
    targetLocale?: string;
    settingsRevision?: number | null;
    userId?: string;
    role?: string;
    requestId?: string;
    requireAll?: boolean;
  },
): LocalizationHeaderCheckResult {
  const orgHeader = headers.get("x-localization-organization-id");
  const localeHeader = headers.get("x-localization-target-locale");
  const revHeader = headers.get("x-localization-settings-revision");
  const actorHeader = headers.get("x-localization-actor-id");
  const roleHeader = headers.get("x-localization-role");
  const reqIdHeader = headers.get("x-localization-request-id");

  if (expected.requireAll) {
    if (
      !orgHeader ||
      !localeHeader ||
      revHeader === null ||
      !actorHeader ||
      !roleHeader ||
      !reqIdHeader
    ) {
      return { ok: false, reason: "scope" };
    }
  }

  if (orgHeader !== null && orgHeader !== expected.organizationId) {
    return { ok: false, reason: "scope" };
  }
  if (
    expected.targetLocale &&
    localeHeader !== null &&
    localeHeader !== expected.targetLocale
  ) {
    return { ok: false, reason: "scope" };
  }
  if (
    expected.requestId &&
    reqIdHeader !== null &&
    reqIdHeader !== expected.requestId
  ) {
    return { ok: false, reason: "scope" };
  }
  if (
    expected.userId &&
    actorHeader !== null &&
    actorHeader !== expected.userId
  ) {
    return { ok: false, reason: "identity" };
  }
  if (expected.role && roleHeader !== null && roleHeader !== expected.role) {
    return { ok: false, reason: "identity" };
  }

  let serverSettingsRevision: number | null = null;
  if (revHeader !== null) {
    if (!/^\d+$/.test(revHeader.trim())) {
      return { ok: false, reason: "revision" };
    }
    const parsed = Number(revHeader.trim());
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return { ok: false, reason: "revision" };
    }
    serverSettingsRevision = parsed;
    if (
      typeof expected.settingsRevision === "number" &&
      parsed !== expected.settingsRevision
    ) {
      return { ok: false, reason: "revision" };
    }
  }

  return { ok: true, serverSettingsRevision };
}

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
  expectedRevision?: number | null,
): value is LocalizationAuditReport {
  if (
    !isValidLocalizationAuditReport(value) ||
    !matchesLocalizationScope(value, base, locale)
  )
    return false;
  if (value.settingsRevision !== undefined) {
    if (
      typeof value.settingsRevision !== "number" ||
      !Number.isSafeInteger(value.settingsRevision) ||
      value.settingsRevision < 0
    ) {
      return false;
    }
  }
  if (
    typeof expectedRevision === "number" &&
    value.settingsRevision !== expectedRevision
  ) {
    return false;
  }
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
