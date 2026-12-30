import {
  canReadTimeSaved,
  type CommandCenterAlert,
  type CommandCenterResponse,
  type CommandCenterTargetView,
  type OnboardingMilestone,
} from "./value-helpers";

const VALID_MILESTONE_IDS = new Set([
  "business_setup",
  "brand_identity",
  "social_connections",
  "audience",
  "goals",
  "first_strategy",
  "first_content",
  "first_publication",
]);

const VALID_MILESTONE_STATUSES = new Set(["DONE", "IN_PROGRESS", "PENDING"]);

const VALID_TARGET_VIEWS = new Set<string>([
  "brand",
  "dna",
  "integrations",
  "create",
  "content",
  "video",
  "calendar",
  "assets",
  "credits",
  "time-saved",
]);

const VALID_ALERT_CODES = new Set([
  "publication_unknown",
  "schedule_needs_review",
  "failed_jobs_recent",
  "connection_attention",
  "low_credits",
  "onboarding_next_step",
]);

const VALID_ALERT_SEVERITIES = new Set(["critical", "warning", "info"]);
const VALID_COMPARISON_DIRECTIONS = new Set([
  "NO_BASELINE",
  "UP",
  "DOWN",
  "FLAT",
]);

const FORBIDDEN_PRIVATE_KEYS = new Set([
  "prompt",
  "input",
  "output",
  "runtoken",
  "providerrequestid",
  "providerjobid",
  "accesstoken",
  "refreshtoken",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "routingmetadata",
  "error",
  "password",
  "passwordhash",
  "secret",
  "token",
  "apikey",
  "clientsecret",
  "oauthstate",
  "authorizationcode",
  "objectkey",
  "brandcontext",
  "signedurl",
  "presignedurl",
  "downloadurl",
  "cookie",
  "authorization",
  "actorid",
  "createdby",
  "reviewedby",
]);

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_INSPECTION_DEPTH = 8;

export type CommandCenterAccessLossStatus = 401 | 403 | 404;

export const COMMAND_CENTER_INVALID_RESPONSE_MESSAGE =
  "Workspace summary response was invalid and was not displayed.";
export const COMMAND_CENTER_TRANSIENT_ERROR_MESSAGE =
  "Could not load workspace readiness and time saved summary.";

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/^\/workspaces\/([A-Za-z0-9_-]+)$/);
  return match ? match[1]! : null;
}

export function isCommandCenterAccessLossStatus(
  status: unknown,
): status is CommandCenterAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

export function getCommandCenterErrorMessage(status: unknown): string {
  if (status === 401) return "Session expired. Please sign in again.";
  if (status === 403)
    return "You do not have access to this workspace summary.";
  if (status === 404) return "This workspace is no longer available.";
  return COMMAND_CENTER_TRANSIENT_ERROR_MESSAGE;
}

export function canAccessCommandCenterTarget(
  targetView: CommandCenterTargetView,
  role: string,
): boolean {
  if (!VALID_TARGET_VIEWS.has(targetView)) return false;
  if (targetView === "credits") {
    return role === "OWNER" || role === "ADMIN";
  }
  if (targetView === "time-saved") {
    return canReadTimeSaved(role);
  }
  return true;
}

export function filterAuthorizedCommandCenterAlerts(
  alerts: readonly CommandCenterAlert[],
  role: string,
): CommandCenterAlert[] {
  const isAdmin = role === "OWNER" || role === "ADMIN";
  const operationalAllowed = canReadTimeSaved(role);
  return alerts.filter((alert) => {
    if (!canAccessCommandCenterTarget(alert.targetView, role)) return false;
    if (alert.code === "low_credits" || alert.targetView === "credits") {
      return isAdmin;
    }
    if (alert.code === "connection_attention") {
      return isAdmin;
    }
    if (
      alert.code === "publication_unknown" ||
      alert.code === "schedule_needs_review" ||
      alert.code === "failed_jobs_recent"
    ) {
      return operationalAllowed;
    }
    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isSafeId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID_RE.test(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isValidIsoDatetime(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 10 &&
    Number.isFinite(Date.parse(value))
  );
}

function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = value.match(ISO_DAY_RE);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidTimeZone(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function hasForbiddenPrivateField(
  value: unknown,
  organizationId: string | null,
  depth = 0,
  ancestors: WeakSet<object> = new WeakSet(),
): boolean {
  if (!value || typeof value !== "object") return false;
  if (depth > MAX_INSPECTION_DEPTH) return true;
  if (ancestors.has(value)) return true;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.some((entry) =>
        hasForbiddenPrivateField(entry, organizationId, depth + 1, ancestors),
      );
    }
    for (const [key, child] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (FORBIDDEN_PRIVATE_KEYS.has(key.toLowerCase())) return true;
      if (key === "organizationId" && child !== organizationId) return true;
      if (hasForbiddenPrivateField(child, organizationId, depth + 1, ancestors))
        return true;
    }
    return false;
  } finally {
    ancestors.delete(value);
  }
}

function isValidMilestone(value: unknown): value is OnboardingMilestone {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== "string" ||
    !VALID_MILESTONE_IDS.has(value.id) ||
    !isNonNegativeInt(value.order) ||
    value.order < 1 ||
    !isNonEmptyString(value.label) ||
    !isNonEmptyString(value.description) ||
    typeof value.done !== "boolean" ||
    typeof value.status !== "string" ||
    !VALID_MILESTONE_STATUSES.has(value.status) ||
    value.done !== (value.status === "DONE") ||
    !isNonEmptyString(value.detail) ||
    typeof value.targetView !== "string" ||
    !VALID_TARGET_VIEWS.has(value.targetView) ||
    !isNonEmptyString(value.actionLabel)
  ) {
    return false;
  }
  return true;
}

function isValidTimeSavedTotals(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    !isNonNegativeFinite(value.estimatedManualMinutes) ||
    !isNonNegativeFinite(value.measuredEstimatedManualMinutes) ||
    !isNonNegativeFinite(value.unmeasuredEstimatedManualMinutes) ||
    !isNonNegativeFinite(value.measuredOsMinutes) ||
    !isFiniteNumber(value.signedMeasuredNetMinutes) ||
    !isNonNegativeFinite(value.netTimeSavedMinutes) ||
    !isNonNegativeFinite(value.positiveOnlySavedMinutes) ||
    !isNonNegativeInt(value.itemCount) ||
    !isNonNegativeInt(value.measuredTimingItems) ||
    !isNonNegativeInt(value.missingTimingItems) ||
    value.measuredTimingItems + value.missingTimingItems !== value.itemCount ||
    !isNonNegativeFinite(value.timingCoveragePercent) ||
    value.timingCoveragePercent > 100 ||
    typeof value.incompleteTiming !== "boolean" ||
    !isNonNegativeInt(value.reusedSceneCount)
  ) {
    return false;
  }
  return true;
}

export function parseAndValidateCommandCenterResponse(
  raw: unknown,
  expected: { organizationId: string | null; role: string },
): CommandCenterResponse {
  if (
    !isRecord(raw) ||
    hasForbiddenPrivateField(raw, expected.organizationId)
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  if (
    raw.readOnly !== true ||
    !expected.organizationId ||
    raw.organizationId !== expected.organizationId ||
    !isNonEmptyString(raw.organizationName)
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }

  const today = raw.today;
  if (
    !isRecord(today) ||
    !isValidTimeZone(today.timezone) ||
    !isValidCalendarDate(today.localDate)
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }

  const onboarding = raw.onboarding;
  if (
    !isRecord(onboarding) ||
    !isNonNegativeInt(onboarding.completedCount) ||
    !isNonNegativeInt(onboarding.totalCount) ||
    onboarding.completedCount > onboarding.totalCount ||
    !isNonNegativeInt(onboarding.percent) ||
    onboarding.percent > 100 ||
    !Array.isArray(onboarding.milestones) ||
    onboarding.milestones.length !== onboarding.totalCount
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  const seenMilestoneIds = new Set<string>();
  for (const m of onboarding.milestones) {
    if (!isValidMilestone(m) || seenMilestoneIds.has(m.id)) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    seenMilestoneIds.add(m.id);
  }
  if (
    onboarding.nextMilestone !== null &&
    (!isValidMilestone(onboarding.nextMilestone) ||
      !seenMilestoneIds.has(onboarding.nextMilestone.id))
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }

  const todaysPlan = raw.todaysPlan;
  if (
    !isRecord(todaysPlan) ||
    !isNonNegativeInt(todaysPlan.scheduledTodayCount) ||
    !isNonNegativeInt(todaysPlan.plannedTodayCount) ||
    !isNonNegativeInt(todaysPlan.contentInReviewCount) ||
    !isNonNegativeInt(todaysPlan.aiAwaitingReviewCount) ||
    !Array.isArray(todaysPlan.schedules) ||
    todaysPlan.schedules.length > 6 ||
    todaysPlan.schedules.length > todaysPlan.scheduledTodayCount
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  const seenScheduleIds = new Set<string>();
  for (const item of todaysPlan.schedules) {
    if (
      !isRecord(item) ||
      !isSafeId(item.id) ||
      seenScheduleIds.has(item.id) ||
      !isValidIsoDatetime(item.dueAt) ||
      !isNonEmptyString(item.status) ||
      !isNonEmptyString(item.platform) ||
      !isSafeId(item.contentId) ||
      !isNonEmptyString(item.contentTitle)
    ) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    seenScheduleIds.add(item.id);
  }

  const contentReady = raw.contentReady;
  if (
    !isRecord(contentReady) ||
    !isNonNegativeInt(contentReady.approvedContentCount) ||
    !isNonNegativeInt(contentReady.approvedRenderCount) ||
    !isNonNegativeInt(contentReady.preparedIntentsCount) ||
    !Array.isArray(contentReady.items) ||
    contentReady.items.length > 5 ||
    contentReady.items.length > contentReady.approvedContentCount
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  const seenReadyIds = new Set<string>();
  for (const item of contentReady.items) {
    if (
      !isRecord(item) ||
      !isSafeId(item.id) ||
      seenReadyIds.has(item.id) ||
      !isNonEmptyString(item.title) ||
      !isNonEmptyString(item.platform) ||
      !isNonNegativeInt(item.revision) ||
      item.revision < 1 ||
      !isValidIsoDatetime(item.updatedAt)
    ) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    seenReadyIds.add(item.id);
  }

  if (!Array.isArray(raw.alerts)) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  const seenAlertIds = new Set<string>();
  for (const alert of raw.alerts) {
    if (
      !isRecord(alert) ||
      !isNonEmptyString(alert.id) ||
      seenAlertIds.has(alert.id) ||
      typeof alert.code !== "string" ||
      !VALID_ALERT_CODES.has(alert.code) ||
      typeof alert.severity !== "string" ||
      !VALID_ALERT_SEVERITIES.has(alert.severity) ||
      !isNonEmptyString(alert.title) ||
      !isNonEmptyString(alert.detail) ||
      !isNonNegativeInt(alert.count) ||
      typeof alert.targetView !== "string" ||
      !VALID_TARGET_VIEWS.has(alert.targetView) ||
      !isNonEmptyString(alert.actionLabel)
    ) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    seenAlertIds.add(alert.id);
  }

  const timeSaved = raw.timeSaved;
  if (!isRecord(timeSaved) || typeof timeSaved.availableForRole !== "boolean") {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }
  if (timeSaved.availableForRole === false) {
    if (!isNonEmptyString(timeSaved.reason)) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
  } else {
    if (!canReadTimeSaved(expected.role)) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    if (
      !isNonEmptyString(timeSaved.benchmarkVersion) ||
      !isRecord(timeSaved.window) ||
      !isValidTimeSavedTotals(timeSaved.current) ||
      !isValidTimeSavedTotals(timeSaved.historical)
    ) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    if (timeSaved.coverage !== undefined) {
      const cov = timeSaved.coverage;
      if (
        !isRecord(cov) ||
        typeof cov.complete !== "boolean" ||
        !Array.isArray(cov.truncatedSources) ||
        !cov.truncatedSources.every((s) => typeof s === "string") ||
        typeof cov.metadataTruncated !== "boolean" ||
        !(cov.disclosure === null || typeof cov.disclosure === "string")
      ) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
    }
    const cmp = timeSaved.comparison;
    if (
      !isRecord(cmp) ||
      !isFiniteNumber(cmp.currentMinutes) ||
      !isFiniteNumber(cmp.previousMinutes) ||
      !isFiniteNumber(cmp.deltaMinutes) ||
      !(cmp.deltaPercent === null || isFiniteNumber(cmp.deltaPercent)) ||
      typeof cmp.direction !== "string" ||
      !VALID_COMPARISON_DIRECTIONS.has(cmp.direction) ||
      (cmp.incompleteCoverage !== undefined &&
        typeof cmp.incompleteCoverage !== "boolean")
    ) {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
  }

  const externalMetrics = raw.externalMetrics;
  if (
    !isRecord(externalMetrics) ||
    typeof externalMetrics.available !== "boolean" ||
    !isNonEmptyString(externalMetrics.reason)
  ) {
    throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
  }

  if (raw.socialHealth !== undefined) {
    const sh = raw.socialHealth;
    if (!isRecord(sh) || typeof sh.availableForRole !== "boolean") {
      throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
    }
    if (sh.availableForRole === false) {
      const restrictedKeys = Object.keys(sh);
      if (
        !isNonEmptyString(sh.reason) ||
        restrictedKeys.some((k) => k !== "availableForRole" && k !== "reason")
      ) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
    } else {
      if (!canReadTimeSaved(expected.role)) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
      const allowedKeys = new Set([
        "availableForRole",
        "organizationId",
        "evaluatedAt",
        "liveVerified",
        "expiringWindowHours",
        "linkedCount",
        "locallyEligibleCount",
        "needsAttentionCount",
        "expiringSoonCount",
        "unknownRefreshExpiryCount",
        "reasons",
      ]);
      if (Object.keys(sh).some((k) => !allowedKeys.has(k))) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
      if (
        sh.organizationId !== expected.organizationId ||
        !isValidIsoDatetime(sh.evaluatedAt) ||
        sh.liveVerified !== false ||
        !isNonNegativeInt(sh.expiringWindowHours) ||
        sh.expiringWindowHours < 1 ||
        !isNonNegativeInt(sh.linkedCount) ||
        !isNonNegativeInt(sh.locallyEligibleCount) ||
        !isNonNegativeInt(sh.needsAttentionCount) ||
        !isNonNegativeInt(sh.expiringSoonCount) ||
        !isNonNegativeInt(sh.unknownRefreshExpiryCount) ||
        sh.linkedCount !== sh.locallyEligibleCount + sh.needsAttentionCount ||
        sh.expiringSoonCount > sh.locallyEligibleCount ||
        sh.unknownRefreshExpiryCount > sh.locallyEligibleCount
      ) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
      const reasons = sh.reasons;
      if (!isRecord(reasons)) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
      const reasonKeys = [
        "unsupportedProvider",
        "refreshUncertain",
        "grantExpired",
        "accessTokenExpired",
        "missingUploadScope",
      ] as const;
      if (
        Object.keys(reasons).length !== reasonKeys.length ||
        reasonKeys.some((k) => !isNonNegativeInt(reasons[k]))
      ) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
      const reasonSum =
        (reasons.unsupportedProvider as number) +
        (reasons.refreshUncertain as number) +
        (reasons.grantExpired as number) +
        (reasons.accessTokenExpired as number) +
        (reasons.missingUploadScope as number);
      if (reasonSum !== sh.needsAttentionCount) {
        throw new Error(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
      }
    }
  }

  return raw as unknown as CommandCenterResponse;
}
