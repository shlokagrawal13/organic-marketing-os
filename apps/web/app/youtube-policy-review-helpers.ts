import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";

export type RenderItem = {
  id: string;
  contentRevision: number;
  status: string;
  approvedAt: string | null;
  hasOutput: boolean;
  createdAt: string;
};

export type IntentItem = {
  id: string;
  contentId?: string;
  contentRevision: number;
  renderId: string | null;
  platform?: string;
  status: string;
  createdAt: string;
  externallySubmitted: false;
};

export type ChannelItem = {
  id: string;
  provider: string;
  accountLabel: string;
  externalAccountId: string;
  scopes: string[];
  revokedAt: string | null;
  refreshPendingAt: string | null;
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
};

export type PreviewItem = {
  intentId: string;
  contentRevision?: number;
  renderId?: string | null;
  snippet: { title: string; description: string };
  policyVersion: string;
  externallySubmitted: false;
  workspacePolicyRevision: number;
  rules: {
    allowedPrivacyStatuses: string[];
    requireSyntheticMediaDeclaration: boolean;
  };
};

export type ReviewItem = {
  id: string;
  intentId?: string;
  contentRevision?: number;
  connectionId: string;
  metadata: {
    snippet: { title: string; description: string };
    status: {
      privacyStatus: string;
      selfDeclaredMadeForKids: boolean;
      containsSyntheticMedia: boolean;
    };
  };
  expiresAt: string;
  reviewedAt: string;
  policyVersion: string;
};

export type AttemptItem = {
  id: string;
  intentId?: string;
  status:
    | "RESERVED"
    | "SUBMITTING"
    | "UNKNOWN"
    | "CONFIRMED"
    | "REJECTED"
    | "BLOCKED";
  outcomeCode: string | null;
  providerPostId: string | null;
  canCheckStatus: boolean;
  createdAt: string;
  completedAt: string | null;
};

export type ScheduleItem = {
  id: string;
  intentId?: string;
  connectionId?: string;
  status:
    | "SCHEDULED"
    | "CLAIMED"
    | "CONFIRMED"
    | "REJECTED"
    | "CANCELED"
    | "NEEDS_REVIEW";
  dueAt: string;
  outcomeCode: string | null;
  attemptId: string | null;
  createdAt?: string;
  completedAt: string | null;
};

export type PostingGuidanceItem = {
  fingerprint: string;
  warnings: { code: string; message: string }[];
  guidance: { dailyCount: number; gapMinutes: number; window: string };
  disclaimer: string;
};

export type ManualGuidanceItem = PostingGuidanceItem & { checkedAt: string };

export const YOUTUBE_UPLOAD_SCOPE =
  "https://www.googleapis.com/auth/youtube.upload";

export const VALID_PRIVACY_STATUSES = [
  "private",
  "unlisted",
  "public",
] as const;
export const VALID_ATTEMPT_STATUSES = [
  "RESERVED",
  "SUBMITTING",
  "UNKNOWN",
  "CONFIRMED",
  "REJECTED",
  "BLOCKED",
] as const;
export const VALID_SCHEDULE_STATUSES = [
  "SCHEDULED",
  "CLAIMED",
  "CONFIRMED",
  "REJECTED",
  "CANCELED",
  "NEEDS_REVIEW",
] as const;
export const VALID_INTENT_STATUSES = [
  "PREPARED",
  "CANCELED",
  "INVALIDATED",
  "SUBMITTED",
] as const;

const FORBIDDEN_PRIVATE_KEYS = new Set([
  "accessToken",
  "refreshToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
  "uploadSessionUrl",
  "requestHash",
  "snapshotHash",
  "objectKey",
  "signedUrl",
  "downloadUrl",
  "presignedUrl",
  "providerRequestId",
  "clientSecret",
  "runToken",
  "authorizationUrl",
  "passwordHash",
  "secret",
  "token",
]);

export const YOUTUBE_PUBLISHING_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Publication preparation not found.",
  "Publication preparation is no longer active.",
  "YouTube policy review not found.",
  "Invalid YouTube metadata.",
  "Social connection not found.",
  "Workspace policy changed. Reload the upload preview before reviewing.",
  "The policy review is immutable or expired. Prepare a new publication.",
  "Private video storage is not configured.",
  "YouTube dispatch is not available.",
  "Review the existing upload attempt or schedule first.",
  "YouTube dispatch requires an enabled deployment and current platform policy review.",
  "Cancel or review the existing schedule before a manual send.",
  "YouTube status checks are not enabled.",
  "Publication attempt not found.",
  "This request key belongs to another preparation.",
  "Content not found.",
  "Approve the current content revision before preparing publication.",
  "Approve the current content revision before submission.",
  "Content did not pass structural checks.",
  "Choose an approved render of this content revision.",
  "A render can only accompany video content.",
  "Choose an approved, finished render for this content revision.",
  "The exact approved video render is unavailable.",
  "Only approved YouTube video preparations are supported by this ledger.",
  "A current authorized YouTube upload connection is required.",
  "A verified video digest and size are required.",
  "Attempt key belongs to different input.",
  "The approved video output changed before reservation.",
  "This preparation already has an attempt. Review its outcome first.",
  "Choose a time from one minute to 24 hours in the future.",
  "Choose a valid scheduled time.",
  "Choose a valid future time.",
  "A current workspace owner or admin is required.",
  "Reconnect the channel closer to the chosen time; the current access token expires first.",
  "A reviewed policy snapshot must remain current through the scheduled time.",
  "Scheduled YouTube dispatch is not available.",
  "Scheduled YouTube dispatch requires enabled deployment and current platform policy review.",
  "Schedule key belongs to different input.",
  "Posting guidance changed. Review and acknowledge the current warnings before scheduling.",
  "This preparation already has an attempt or schedule.",
  "Schedule not found.",
  "The schedule was already claimed or closed.",
  "Only a current workspace owner or admin can dispatch a post.",
  "Authorized YouTube connection is unavailable.",
  "The connected YouTube channel ID is invalid.",
  "The approved video size is unavailable.",
  "Approved private media is unavailable.",
  "The approved video size changed.",
  "YouTube video preparation not found.",
  "The approved video output is unavailable.",
  "A previous upload attempt needs review before any new send.",
  "YouTube authorization changed during the upload.",
  "The upload attempt changed before sending media.",
  "Only an uncertain upload can be reconciled.",
  "Posting guidance configuration needs review.",
  "A current reviewed YouTube upload policy and metadata snapshot is required.",
  "Workspace YouTube policy needs review against the current deployment rules.",
  "Link evidence for every detected claim, or have an owner document an override, before approval.",
  "The claim policy changed. Reload and review again.",
  "The detected claims changed. Reload and review this revision again.",
]);

export function sanitizePublishingError(
  message: unknown,
  fallback = "Could not complete this publishing request. Please try again.",
): string {
  return sanitizeUserFacingError(
    message,
    fallback,
    YOUTUBE_PUBLISHING_SAFE_ERRORS,
  );
}

function errorStatus(err: unknown): number | undefined {
  const s = (err as { status?: unknown })?.status;
  return typeof s === "number" ? s : undefined;
}

function errorMessage(err: unknown): string {
  const m = (err as { message?: unknown })?.message;
  return typeof m === "string" ? m.trim() : "";
}

export function isConfirmedAccessDenial(err: unknown): boolean {
  const status = errorStatus(err);
  if (status === 401 || status === 403) return true;
  if (status === 404 && errorMessage(err) === "Workspace not found.") {
    return true;
  }
  return false;
}

export function deniedMessageForError(err: unknown): string {
  const status = errorStatus(err);
  if (status === 401) return "Session expired. Sign in again.";
  if (status === 404) {
    return "This workspace is unavailable or access was revoked.";
  }
  return "Access denied. Reload the workspace to check your permissions.";
}

export function isOptionalReviewMissing(err: unknown): boolean {
  return (
    errorStatus(err) === 404 &&
    errorMessage(err) === "YouTube policy review not found."
  );
}

export function isPreparationUnavailable(err: unknown): boolean {
  const msg = errorMessage(err);
  return (
    errorStatus(err) === 404 &&
    (msg === "Publication preparation not found." ||
      msg === "Content not found.")
  );
}

export function isPreviewIneligible(err: unknown): boolean {
  const status = errorStatus(err);
  return status === 409 || status === 400;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isNullableIsoDate(value: unknown): value is string | null {
  return value === null || value === undefined || isValidIsoDate(value);
}

export function hasForbiddenPrivateFields(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((entry) => hasForbiddenPrivateFields(entry, depth + 1));
  }
  for (const [key, nested] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (FORBIDDEN_PRIVATE_KEYS.has(key)) return true;
    if (hasForbiddenPrivateFields(nested, depth + 1)) return true;
  }
  return false;
}

export function parseRenderList(raw: unknown, revision: number): RenderItem[] {
  if (!Array.isArray(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Render list response was invalid.");
  }
  const results: RenderItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error("Render list response was invalid.");
    }
    if (
      !isNonEmptyString(item.id) ||
      typeof item.contentRevision !== "number" ||
      !Number.isInteger(item.contentRevision) ||
      typeof item.status !== "string" ||
      typeof item.hasOutput !== "boolean" ||
      !isValidIsoDate(item.createdAt) ||
      !isNullableIsoDate(item.approvedAt)
    ) {
      throw new Error("Render list response was invalid.");
    }
    if (
      item.contentRevision === revision &&
      item.status === "SUCCEEDED" &&
      item.approvedAt &&
      item.hasOutput
    ) {
      results.push({
        id: item.id,
        contentRevision: item.contentRevision,
        status: item.status,
        approvedAt: item.approvedAt ?? null,
        hasOutput: item.hasOutput,
        createdAt: item.createdAt,
      });
    }
  }
  return results;
}

export function parseIntentList(
  raw: unknown,
  expectedContentId: string,
): IntentItem[] {
  if (!Array.isArray(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Preparation list response was invalid.");
  }
  const results: IntentItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error("Preparation list response was invalid.");
    }
    if (
      !isNonEmptyString(item.id) ||
      typeof item.contentRevision !== "number" ||
      !Number.isInteger(item.contentRevision) ||
      item.contentRevision <= 0 ||
      (item.renderId !== null && !isNonEmptyString(item.renderId)) ||
      !isNonEmptyString(item.status) ||
      !isValidIsoDate(item.createdAt) ||
      item.externallySubmitted !== false
    ) {
      throw new Error("Preparation list response was invalid.");
    }
    if (item.contentId !== undefined && item.contentId !== expectedContentId) {
      throw new Error("Preparation list did not match the selected content.");
    }
    if (item.platform !== undefined && item.platform !== "YouTube") {
      continue;
    }
    results.push({
      id: item.id,
      contentId:
        typeof item.contentId === "string" ? item.contentId : undefined,
      contentRevision: item.contentRevision,
      renderId: item.renderId === null ? null : item.renderId,
      platform: typeof item.platform === "string" ? item.platform : undefined,
      status: item.status,
      createdAt: item.createdAt,
      externallySubmitted: false,
    });
  }
  return results;
}

export function parseChannelList(raw: unknown): ChannelItem[] {
  if (!Array.isArray(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Channel list response was invalid.");
  }
  const results: ChannelItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error("Channel list response was invalid.");
    }
    if (
      !isNonEmptyString(item.id) ||
      !isNonEmptyString(item.provider) ||
      typeof item.accountLabel !== "string" ||
      typeof item.externalAccountId !== "string" ||
      !Array.isArray(item.scopes) ||
      !item.scopes.every((s) => typeof s === "string") ||
      !isNullableIsoDate(item.revokedAt) ||
      !isNullableIsoDate(item.refreshPendingAt) ||
      !isNullableIsoDate(item.tokenExpiresAt) ||
      !isNullableIsoDate(item.refreshTokenExpiresAt)
    ) {
      throw new Error("Channel list response was invalid.");
    }
    results.push({
      id: item.id,
      provider: item.provider,
      accountLabel: item.accountLabel,
      externalAccountId: item.externalAccountId,
      scopes: item.scopes,
      revokedAt: item.revokedAt ?? null,
      refreshPendingAt: item.refreshPendingAt ?? null,
      tokenExpiresAt: item.tokenExpiresAt ?? null,
      refreshTokenExpiresAt: item.refreshTokenExpiresAt ?? null,
    });
  }
  return results;
}

export function parsePreview(
  raw: unknown,
  expectedIntentId: string,
  expectedRevision: number,
  expectedRenderId: string | null,
): PreviewItem {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload preview response was invalid.");
  }
  const snippet = raw.snippet;
  const rules = raw.rules;
  if (
    raw.intentId !== expectedIntentId ||
    raw.externallySubmitted !== false ||
    !isNonEmptyString(raw.policyVersion) ||
    typeof raw.workspacePolicyRevision !== "number" ||
    !Number.isInteger(raw.workspacePolicyRevision) ||
    raw.workspacePolicyRevision < 0 ||
    !isPlainObject(snippet) ||
    typeof snippet.title !== "string" ||
    typeof snippet.description !== "string" ||
    !isPlainObject(rules) ||
    !Array.isArray(rules.allowedPrivacyStatuses) ||
    rules.allowedPrivacyStatuses.length === 0 ||
    !rules.allowedPrivacyStatuses.every(
      (s) =>
        typeof s === "string" &&
        (VALID_PRIVACY_STATUSES as readonly string[]).includes(s),
    ) ||
    typeof rules.requireSyntheticMediaDeclaration !== "boolean"
  ) {
    throw new Error("Upload preview response was invalid.");
  }
  if (
    raw.contentRevision !== undefined &&
    raw.contentRevision !== expectedRevision
  ) {
    throw new Error(
      "Upload preview revision did not match the selected preparation.",
    );
  }
  if (raw.renderId !== undefined && raw.renderId !== expectedRenderId) {
    throw new Error(
      "Upload preview render did not match the selected preparation.",
    );
  }
  return {
    intentId: raw.intentId,
    contentRevision:
      typeof raw.contentRevision === "number" ? raw.contentRevision : undefined,
    renderId:
      raw.renderId === null || typeof raw.renderId === "string"
        ? raw.renderId
        : undefined,
    snippet: { title: snippet.title, description: snippet.description },
    policyVersion: raw.policyVersion,
    externallySubmitted: false,
    workspacePolicyRevision: raw.workspacePolicyRevision,
    rules: {
      allowedPrivacyStatuses: rules.allowedPrivacyStatuses as string[],
      requireSyntheticMediaDeclaration: rules.requireSyntheticMediaDeclaration,
    },
  };
}

export function parseReview(
  raw: unknown,
  expectedIntentId: string,
  expectedRevision: number,
): ReviewItem {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Saved policy review response was invalid.");
  }
  const metadata = raw.metadata;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.connectionId) ||
    !isNonEmptyString(raw.policyVersion) ||
    !isValidIsoDate(raw.expiresAt) ||
    !isValidIsoDate(raw.reviewedAt) ||
    !isPlainObject(metadata) ||
    !isPlainObject(metadata.snippet) ||
    typeof metadata.snippet.title !== "string" ||
    typeof metadata.snippet.description !== "string" ||
    !isPlainObject(metadata.status) ||
    typeof metadata.status.privacyStatus !== "string" ||
    !(VALID_PRIVACY_STATUSES as readonly string[]).includes(
      metadata.status.privacyStatus,
    ) ||
    typeof metadata.status.selfDeclaredMadeForKids !== "boolean" ||
    typeof metadata.status.containsSyntheticMedia !== "boolean"
  ) {
    throw new Error("Saved policy review response was invalid.");
  }
  if (raw.intentId !== undefined && raw.intentId !== expectedIntentId) {
    throw new Error(
      "Saved policy review did not match the selected preparation.",
    );
  }
  if (
    raw.contentRevision !== undefined &&
    raw.contentRevision !== expectedRevision
  ) {
    throw new Error(
      "Saved policy review revision did not match the selected preparation.",
    );
  }
  return {
    id: raw.id,
    intentId: typeof raw.intentId === "string" ? raw.intentId : undefined,
    contentRevision:
      typeof raw.contentRevision === "number" ? raw.contentRevision : undefined,
    connectionId: raw.connectionId,
    metadata: {
      snippet: {
        title: metadata.snippet.title,
        description: metadata.snippet.description,
      },
      status: {
        privacyStatus: metadata.status.privacyStatus,
        selfDeclaredMadeForKids: metadata.status.selfDeclaredMadeForKids,
        containsSyntheticMedia: metadata.status.containsSyntheticMedia,
      },
    },
    expiresAt: raw.expiresAt,
    reviewedAt: raw.reviewedAt,
    policyVersion: raw.policyVersion,
  };
}

export function parseAttemptItem(
  raw: unknown,
  expectedIntentId: string,
): AttemptItem | null {
  if (raw === null || raw === undefined) return null;
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload attempt response was invalid.");
  }
  if (
    !isNonEmptyString(raw.id) ||
    typeof raw.status !== "string" ||
    !(VALID_ATTEMPT_STATUSES as readonly string[]).includes(raw.status) ||
    (raw.outcomeCode !== null &&
      raw.outcomeCode !== undefined &&
      typeof raw.outcomeCode !== "string") ||
    (raw.providerPostId !== null &&
      raw.providerPostId !== undefined &&
      typeof raw.providerPostId !== "string") ||
    typeof raw.canCheckStatus !== "boolean" ||
    !isValidIsoDate(raw.createdAt) ||
    !isNullableIsoDate(raw.completedAt)
  ) {
    throw new Error("Upload attempt response was invalid.");
  }
  if (raw.intentId !== undefined && raw.intentId !== expectedIntentId) {
    throw new Error("Upload attempt did not match the selected preparation.");
  }
  return {
    id: raw.id,
    intentId: typeof raw.intentId === "string" ? raw.intentId : undefined,
    status: raw.status as AttemptItem["status"],
    outcomeCode: typeof raw.outcomeCode === "string" ? raw.outcomeCode : null,
    providerPostId:
      raw.status === "CONFIRMED" && typeof raw.providerPostId === "string"
        ? raw.providerPostId
        : null,
    canCheckStatus: raw.canCheckStatus,
    createdAt: raw.createdAt,
    completedAt: typeof raw.completedAt === "string" ? raw.completedAt : null,
  };
}

export function parseAttemptState(
  raw: unknown,
  expectedIntentId: string,
): {
  attempt: AttemptItem | null;
  canPublish: boolean;
  canReconcile: boolean;
} {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload attempt response was invalid.");
  }
  if (
    typeof raw.canPublish !== "boolean" ||
    typeof raw.canReconcile !== "boolean"
  ) {
    throw new Error("Upload attempt response was invalid.");
  }
  return {
    attempt: parseAttemptItem(raw.attempt, expectedIntentId),
    canPublish: raw.canPublish,
    canReconcile: raw.canReconcile,
  };
}

export function parseScheduleItem(
  raw: unknown,
  expectedIntentId: string,
): ScheduleItem | null {
  if (raw === null || raw === undefined) return null;
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload schedule response was invalid.");
  }
  if (
    !isNonEmptyString(raw.id) ||
    typeof raw.status !== "string" ||
    !(VALID_SCHEDULE_STATUSES as readonly string[]).includes(raw.status) ||
    !isValidIsoDate(raw.dueAt) ||
    (raw.outcomeCode !== null &&
      raw.outcomeCode !== undefined &&
      typeof raw.outcomeCode !== "string") ||
    (raw.attemptId !== null &&
      raw.attemptId !== undefined &&
      typeof raw.attemptId !== "string") ||
    !isNullableIsoDate(raw.createdAt) ||
    !isNullableIsoDate(raw.completedAt)
  ) {
    throw new Error("Upload schedule response was invalid.");
  }
  if (raw.intentId !== undefined && raw.intentId !== expectedIntentId) {
    throw new Error("Upload schedule did not match the selected preparation.");
  }
  return {
    id: raw.id,
    intentId: typeof raw.intentId === "string" ? raw.intentId : undefined,
    connectionId:
      typeof raw.connectionId === "string" ? raw.connectionId : undefined,
    status: raw.status as ScheduleItem["status"],
    dueAt: raw.dueAt,
    outcomeCode: typeof raw.outcomeCode === "string" ? raw.outcomeCode : null,
    attemptId: typeof raw.attemptId === "string" ? raw.attemptId : null,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : undefined,
    completedAt: typeof raw.completedAt === "string" ? raw.completedAt : null,
  };
}

export function parseScheduleState(
  raw: unknown,
  expectedIntentId: string,
): { schedule: ScheduleItem | null; canSchedule: boolean } {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload schedule response was invalid.");
  }
  if (typeof raw.canSchedule !== "boolean") {
    throw new Error("Upload schedule response was invalid.");
  }
  return {
    schedule: parseScheduleItem(raw.schedule, expectedIntentId),
    canSchedule: raw.canSchedule,
  };
}

export function isChannelEligible(
  channel: ChannelItem,
  nowMs = Date.now(),
): boolean {
  if (channel.provider !== "YOUTUBE") return false;
  if (channel.revokedAt || channel.refreshPendingAt) return false;
  const tokenExp = channel.tokenExpiresAt
    ? Date.parse(channel.tokenExpiresAt)
    : Number.NaN;
  if (!Number.isFinite(tokenExp) || tokenExp <= nowMs) return false;
  if (channel.refreshTokenExpiresAt) {
    const refreshExp = Date.parse(channel.refreshTokenExpiresAt);
    if (!Number.isFinite(refreshExp) || refreshExp <= nowMs) return false;
  }
  return channel.scopes.includes(YOUTUBE_UPLOAD_SCOPE);
}

export function isReviewExpired(
  review: ReviewItem | null,
  nowMs = Date.now(),
): boolean {
  if (!review) return false;
  const exp = Date.parse(review.expiresAt);
  return !Number.isFinite(exp) || exp <= nowMs;
}

export function collectConsistencyIssues(input: {
  intent: IntentItem;
  revision: number;
  renders: RenderItem[];
  channels: ChannelItem[];
  preview: PreviewItem | null;
  review: ReviewItem | null;
  attempt: AttemptItem | null;
  schedule: ScheduleItem | null;
  nowMs?: number;
}): string[] {
  const {
    intent,
    revision,
    renders,
    channels,
    preview,
    review,
    attempt,
    schedule,
  } = input;
  const nowMs = input.nowMs ?? Date.now();
  const issues: string[] = [];
  const activePrep =
    intent.status === "PREPARED" && intent.contentRevision === revision;

  if (activePrep) {
    if (!intent.renderId || !renders.some((r) => r.id === intent.renderId)) {
      issues.push(
        "The approved render linked to this preparation is unavailable for the current content revision.",
      );
    }
  }
  if (preview) {
    if (preview.intentId !== intent.id) {
      issues.push("The upload preview does not match this preparation.");
    }
    if (
      preview.contentRevision !== undefined &&
      preview.contentRevision !== intent.contentRevision
    ) {
      issues.push(
        "The upload preview revision does not match this preparation.",
      );
    }
    if (
      preview.renderId !== undefined &&
      preview.renderId !== intent.renderId
    ) {
      issues.push("The upload preview render does not match this preparation.");
    }
  }
  if (review) {
    const channel = channels.find((c) => c.id === review.connectionId);
    if (!channel) {
      issues.push(
        "The reviewed YouTube channel is not available in this workspace.",
      );
    } else if (!isChannelEligible(channel, nowMs) && activePrep && !attempt) {
      issues.push(
        "The reviewed YouTube channel is disconnected, expired, pending refresh, or missing upload permission.",
      );
    }
    if (
      preview &&
      !preview.rules.allowedPrivacyStatuses.includes(
        review.metadata.status.privacyStatus,
      )
    ) {
      issues.push(
        "The saved review visibility is no longer allowed by the current upload policy.",
      );
    }
    if (
      preview &&
      preview.rules.requireSyntheticMediaDeclaration &&
      !review.metadata.status.containsSyntheticMedia
    ) {
      issues.push(
        "The current upload policy requires an affirmative synthetic-media declaration.",
      );
    }
    if (
      schedule?.connectionId &&
      schedule.connectionId !== review.connectionId
    ) {
      issues.push(
        "The saved schedule references a different channel than the policy review.",
      );
    }
  }
  if (attempt && schedule?.attemptId && schedule.attemptId !== attempt.id) {
    issues.push(
      "The saved schedule references a different upload attempt than the current status record.",
    );
  }
  return issues;
}

export const MANUAL_GUIDANCE_TTL_MS = 2 * 60 * 1000;

export function isUncertainWriteError(err: unknown): boolean {
  const status = errorStatus(err);
  if (status === undefined) return true;
  if (status >= 500 || status === 408 || status === 429) return true;
  const msg = errorMessage(err);
  return (
    msg.includes("response was invalid") ||
    msg.includes("did not match") ||
    msg.includes("confirmation")
  );
}

// Action-specific confirmation checks (separated from read-only shape parsers).
// These validate exact IDs, statuses, instants, and non-contradictory fields
// returned by publication-scheduler.ts and publications.ts.
export function parseScheduleCreateConfirmation(
  raw: unknown,
  expected: {
    intentId: string;
    connectionId: string;
    expectedDueAtMs: number;
  },
): ScheduleItem {
  const item = parseScheduleItem(raw, expected.intentId);
  if (!item) {
    throw new Error("Schedule confirmation response was invalid.");
  }
  if (
    item.intentId !== expected.intentId ||
    item.connectionId !== expected.connectionId ||
    item.status !== "SCHEDULED" ||
    !Number.isFinite(expected.expectedDueAtMs) ||
    Date.parse(item.dueAt) !== expected.expectedDueAtMs ||
    item.attemptId !== null ||
    item.completedAt !== null ||
    item.outcomeCode !== null ||
    !isValidIsoDate(item.createdAt)
  ) {
    throw new Error("Schedule confirmation did not match this request.");
  }
  return item;
}

export function parseScheduleCancelConfirmation(
  raw: unknown,
  expected: {
    scheduleId: string;
    intentId: string;
    connectionId?: string;
  },
): ScheduleItem {
  const item = parseScheduleItem(raw, expected.intentId);
  if (!item) {
    throw new Error("Schedule cancellation confirmation response was invalid.");
  }
  if (
    item.id !== expected.scheduleId ||
    item.intentId !== expected.intentId ||
    !isNonEmptyString(item.connectionId) ||
    (expected.connectionId !== undefined &&
      item.connectionId !== expected.connectionId) ||
    item.status !== "CANCELED" ||
    item.outcomeCode !== "USER_CANCELED" ||
    !isValidIsoDate(item.completedAt) ||
    item.attemptId !== null ||
    !isValidIsoDate(item.createdAt)
  ) {
    throw new Error(
      "Schedule cancellation confirmation did not match this schedule.",
    );
  }
  return item;
}

function validateStrictAttemptFields(
  raw: unknown,
  expectedIntentId: string,
): AttemptItem {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload attempt confirmation response was invalid.");
  }
  if (
    !isNonEmptyString(raw.id) ||
    raw.intentId !== expectedIntentId ||
    typeof raw.status !== "string" ||
    !(VALID_ATTEMPT_STATUSES as readonly string[]).includes(raw.status) ||
    (raw.outcomeCode !== null &&
      raw.outcomeCode !== undefined &&
      typeof raw.outcomeCode !== "string") ||
    typeof raw.canCheckStatus !== "boolean" ||
    !isValidIsoDate(raw.createdAt) ||
    !isNullableIsoDate(raw.completedAt)
  ) {
    throw new Error("Upload attempt confirmation did not match this request.");
  }
  const hasPostId =
    typeof raw.providerPostId === "string" &&
    raw.providerPostId.trim().length > 0;
  const nonNullPostId =
    raw.providerPostId !== null && raw.providerPostId !== undefined;
  const hasCompleted = typeof raw.completedAt === "string";

  if (raw.status === "CONFIRMED") {
    if (!hasPostId || !hasCompleted || raw.canCheckStatus) {
      throw new Error("Upload attempt confirmation response was invalid.");
    }
  } else if (raw.status === "REJECTED" || raw.status === "BLOCKED") {
    if (nonNullPostId || !hasCompleted || raw.canCheckStatus) {
      throw new Error("Upload attempt confirmation response was invalid.");
    }
  } else if (raw.status === "UNKNOWN") {
    if (nonNullPostId) {
      throw new Error("Upload attempt confirmation response was invalid.");
    }
  } else {
    // RESERVED / SUBMITTING
    if (nonNullPostId || hasCompleted || raw.canCheckStatus) {
      throw new Error("Upload attempt confirmation response was invalid.");
    }
  }
  return {
    id: raw.id,
    intentId: expectedIntentId,
    status: raw.status as AttemptItem["status"],
    outcomeCode: typeof raw.outcomeCode === "string" ? raw.outcomeCode : null,
    providerPostId:
      raw.status === "CONFIRMED" ? (raw.providerPostId as string) : null,
    canCheckStatus: raw.canCheckStatus,
    createdAt: raw.createdAt,
    completedAt: hasCompleted ? (raw.completedAt as string) : null,
  };
}

export function parsePublishAttemptConfirmation(
  raw: unknown,
  expected: { intentId: string },
): AttemptItem {
  return validateStrictAttemptFields(raw, expected.intentId);
}

export function parseReconcileAttemptConfirmation(
  raw: unknown,
  expected: { attemptId: string; intentId: string },
): AttemptItem {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Upload status confirmation response was invalid.");
  }
  const attempt = validateStrictAttemptFields(raw.attempt, expected.intentId);
  if (
    attempt.id !== expected.attemptId ||
    attempt.status === "RESERVED" ||
    attempt.status === "SUBMITTING"
  ) {
    throw new Error("Upload status confirmation did not match this attempt.");
  }
  return attempt;
}

export function isScheduleMissing(err: unknown): boolean {
  return (
    errorStatus(err) === 404 && errorMessage(err) === "Schedule not found."
  );
}

export function isAttemptMissing(err: unknown): boolean {
  return (
    errorStatus(err) === 404 &&
    errorMessage(err) === "Publication attempt not found."
  );
}

export function parsePostingGuidance(raw: unknown): PostingGuidanceItem {
  if (!isPlainObject(raw) || hasForbiddenPrivateFields(raw)) {
    throw new Error("Posting guidance response was invalid.");
  }
  const g = raw.guidance;
  if (
    typeof raw.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/u.test(raw.fingerprint) ||
    !Array.isArray(raw.warnings) ||
    !raw.warnings.every(
      (w) =>
        isPlainObject(w) &&
        isNonEmptyString(w.code) &&
        typeof w.message === "string",
    ) ||
    !isPlainObject(g) ||
    typeof g.dailyCount !== "number" ||
    !Number.isFinite(g.dailyCount) ||
    typeof g.gapMinutes !== "number" ||
    !Number.isFinite(g.gapMinutes) ||
    typeof g.window !== "string" ||
    typeof raw.disclaimer !== "string"
  ) {
    throw new Error("Posting guidance response was invalid.");
  }
  return {
    fingerprint: raw.fingerprint,
    warnings: raw.warnings.map((w) => ({
      code: (w as { code: string }).code,
      message: (w as { message: string }).message,
    })),
    guidance: {
      dailyCount: g.dailyCount,
      gapMinutes: g.gapMinutes,
      window: g.window,
    },
    disclaimer: raw.disclaimer,
  };
}

export function parseManualGuidance(raw: unknown): ManualGuidanceItem {
  const base = parsePostingGuidance(raw);
  const checkedAt = (raw as Record<string, unknown>).checkedAt;
  if (!isValidIsoDate(checkedAt)) {
    throw new Error("Immediate posting guidance response was invalid.");
  }
  return { ...base, checkedAt };
}

export function remainingManualGuidanceMs(
  guidance: ManualGuidanceItem | null,
  nowMs = Date.now(),
): number {
  if (!guidance) return 0;
  const checkedMs = Date.parse(guidance.checkedAt);
  if (!Number.isFinite(checkedMs)) return 0;
  return checkedMs + MANUAL_GUIDANCE_TTL_MS - nowMs;
}

export function isManualGuidanceExpired(
  guidance: ManualGuidanceItem | null,
  nowMs = Date.now(),
): boolean {
  return remainingManualGuidanceMs(guidance, nowMs) <= 0;
}

export function attemptNoticeForStatus(status: AttemptItem["status"]): string {
  switch (status) {
    case "CONFIRMED":
      return "YouTube confirmed this upload.";
    case "REJECTED":
      return "YouTube rejected this upload before confirmation. Review the error and channel before preparing another video.";
    case "BLOCKED":
      return "This upload was blocked before sending to YouTube. Check channel access and policy review.";
    case "RESERVED":
    case "SUBMITTING":
      return "An upload is reserved or in progress. Refresh local status before taking any action.";
    case "UNKNOWN":
    default:
      return "Upload outcome needs review. Do not submit another video.";
  }
}

export function reconcileNoticeForStatus(
  status: AttemptItem["status"],
): string {
  switch (status) {
    case "CONFIRMED":
      return "YouTube confirmed this upload.";
    case "REJECTED":
      return "YouTube confirmed this upload did not complete (rejected).";
    case "BLOCKED":
      return "This upload was blocked before completion.";
    case "UNKNOWN":
    default:
      return "The upload is still uncertain. Do not submit another video.";
  }
}
