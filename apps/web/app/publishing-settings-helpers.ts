import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";

export type SocialConnectionItem = {
  id: string;
  provider: string;
  accountLabel: string;
  externalAccountId: string;
  scopes: string[];
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  refreshPendingAt: string | null;
  revokedAt: string | null;
};

export type YoutubeRulesConfig = {
  revision: string;
  platform: "YouTube";
  format: "Video";
  titleMaxCharacters: number;
  descriptionMaxUtf8Bytes: number;
  allowedPrivacyStatuses: string[];
  requireSyntheticMediaDeclaration: boolean;
};

export type WorkspaceYoutubePolicyItem = {
  revision: number;
  rules: YoutubeRulesConfig;
  deploymentRules: YoutubeRulesConfig;
  needsReview: boolean;
  policyVersion: string | null;
  updatedAt: string | null;
};

export const VALID_POLICY_VISIBILITY = [
  "private",
  "unlisted",
  "public",
] as const;

const RAW_SECRET_OR_STACK =
  /\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{6,}|\bAIza[A-Za-z0-9_-]{10,}|\bya29\.[A-Za-z0-9_-]{10,}|\bX-Amz-(?:Signature|Credential|Security-Token)=|\breq_[A-Za-z0-9]{6,}|\b(?:access_token|refresh_token|client_secret|oauth_token|api_key)\s*[=:]|https?:\/\/\S+[?&](?:token|sig|signature|key|code|state|access_token|refresh_token)=|\n\s+at\s+\S+\s*\(/i;

const FORBIDDEN_SOCIAL_KEYS = new Set([
  "accessToken",
  "refreshToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "clientSecret",
  "oauthState",
  "verifier",
  "authorizationCode",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNullableIsoDate(value: unknown): value is string | null {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && Number.isFinite(Date.parse(value)))
  );
}

function hasForbiddenKeys(
  value: unknown,
  keys: ReadonlySet<string>,
  depth = 0,
): boolean {
  if (depth > 5 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, keys, depth + 1));
  }
  for (const [k, v] of Object.entries(value)) {
    if (keys.has(k)) return true;
    if (hasForbiddenKeys(v, keys, depth + 1)) return true;
  }
  return false;
}

export function isWorkspaceAccessDenial(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const message =
    typeof (err as { message?: unknown })?.message === "string"
      ? (err as { message: string }).message.trim()
      : "";
  if (status === 401 || status === 403) return true;
  if (status === 404 && message === "Workspace not found.") return true;
  return false;
}

export function isSocialConnectionMissing(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const message =
    typeof (err as { message?: unknown })?.message === "string"
      ? (err as { message: string }).message.trim()
      : "";
  return status === 404 && message === "Social connection not found.";
}

export function accessDenialMessage(
  err: unknown,
  surface: "social" | "policy" = "social",
): string {
  const status = (err as { status?: unknown })?.status;
  if (status === 401) return "Session expired. Sign in again.";
  if (status === 404) {
    return "This workspace is unavailable or access was revoked.";
  }
  return surface === "policy"
    ? "Your role does not allow this action. Reload the workspace to check your permissions."
    : "Access denied. Reload the workspace to check your permissions.";
}

export function sanitizePolicyMessage(
  message: unknown,
  fallback = "Could not complete this policy request. Please try again.",
): string {
  if (typeof message !== "string") return fallback;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 240) return fallback;
  if (RAW_SECRET_OR_STACK.test(trimmed)) return fallback;
  if (
    /[<>]/.test(trimmed) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)
  ) {
    return fallback;
  }
  // Known safe shared errors always pass through unchanged.
  if (COMMON_SAFE_UI_ERRORS.has(trimmed)) return trimmed;
  return trimmed;
}

export function sanitizeSocialMessage(
  message: unknown,
  fallback: string,
  allowlist: ReadonlySet<string>,
): string {
  return sanitizeUserFacingError(message, fallback, allowlist);
}

export function parseSocialConnections(raw: unknown): SocialConnectionItem[] {
  if (!Array.isArray(raw) || hasForbiddenKeys(raw, FORBIDDEN_SOCIAL_KEYS)) {
    throw new Error("Channel list response was invalid.");
  }
  const rows: SocialConnectionItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error("Channel list response was invalid.");
    }
    if (
      !isNonEmptyString(item.id) ||
      (item.provider !== undefined && !isNonEmptyString(item.provider)) ||
      typeof item.accountLabel !== "string" ||
      typeof item.externalAccountId !== "string" ||
      !Array.isArray(item.scopes) ||
      !item.scopes.every((s) => typeof s === "string") ||
      !isNullableIsoDate(item.tokenExpiresAt) ||
      !isNullableIsoDate(item.refreshTokenExpiresAt) ||
      !isNullableIsoDate(item.refreshPendingAt) ||
      !isNullableIsoDate(item.revokedAt)
    ) {
      throw new Error("Channel list response was invalid.");
    }
    rows.push({
      id: item.id,
      provider: typeof item.provider === "string" ? item.provider : "YOUTUBE",
      accountLabel: item.accountLabel,
      externalAccountId: item.externalAccountId,
      scopes: item.scopes,
      tokenExpiresAt: item.tokenExpiresAt ?? null,
      refreshTokenExpiresAt: item.refreshTokenExpiresAt ?? null,
      refreshPendingAt: item.refreshPendingAt ?? null,
      revokedAt: item.revokedAt ?? null,
    });
  }
  return rows;
}

function isValidRules(raw: unknown): raw is YoutubeRulesConfig {
  if (!isPlainObject(raw)) return false;
  return (
    isNonEmptyString(raw.revision) &&
    raw.platform === "YouTube" &&
    raw.format === "Video" &&
    typeof raw.titleMaxCharacters === "number" &&
    Number.isInteger(raw.titleMaxCharacters) &&
    raw.titleMaxCharacters >= 1 &&
    typeof raw.descriptionMaxUtf8Bytes === "number" &&
    Number.isInteger(raw.descriptionMaxUtf8Bytes) &&
    raw.descriptionMaxUtf8Bytes >= 1 &&
    Array.isArray(raw.allowedPrivacyStatuses) &&
    raw.allowedPrivacyStatuses.length > 0 &&
    raw.allowedPrivacyStatuses.every(
      (s) =>
        typeof s === "string" &&
        (VALID_POLICY_VISIBILITY as readonly string[]).includes(s),
    ) &&
    typeof raw.requireSyntheticMediaDeclaration === "boolean"
  );
}

export function parseWorkspaceYoutubePolicy(
  raw: unknown,
): WorkspaceYoutubePolicyItem {
  if (!isPlainObject(raw) || hasForbiddenKeys(raw, FORBIDDEN_SOCIAL_KEYS)) {
    throw new Error("Workspace YouTube policy response was invalid.");
  }
  if (
    typeof raw.revision !== "number" ||
    !Number.isInteger(raw.revision) ||
    raw.revision < 0 ||
    typeof raw.needsReview !== "boolean" ||
    !isValidRules(raw.deploymentRules) ||
    !isNullableIsoDate(raw.updatedAt)
  ) {
    throw new Error("Workspace YouTube policy response was invalid.");
  }
  // When needsReview is true, stored rules may intentionally be invalid/empty (e.g. {}).
  if (!raw.needsReview && !isValidRules(raw.rules)) {
    throw new Error("Workspace YouTube policy response was invalid.");
  }
  return {
    revision: raw.revision,
    rules: (raw.needsReview
      ? raw.deploymentRules
      : raw.rules) as YoutubeRulesConfig,
    deploymentRules: raw.deploymentRules,
    needsReview: raw.needsReview,
    policyVersion: isNonEmptyString(raw.policyVersion)
      ? raw.policyVersion
      : null,
    updatedAt: raw.updatedAt ?? null,
  };
}

export function policyRulesMatchSubmitted(
  actual: YoutubeRulesConfig,
  submitted: YoutubeRulesConfig,
): boolean {
  const normalizedSubmitted = [
    ...new Set(submitted.allowedPrivacyStatuses),
  ].sort();
  return (
    actual.revision === submitted.revision &&
    actual.platform === submitted.platform &&
    actual.format === submitted.format &&
    actual.titleMaxCharacters === submitted.titleMaxCharacters &&
    actual.descriptionMaxUtf8Bytes === submitted.descriptionMaxUtf8Bytes &&
    actual.requireSyntheticMediaDeclaration ===
      submitted.requireSyntheticMediaDeclaration &&
    actual.allowedPrivacyStatuses.length === normalizedSubmitted.length &&
    actual.allowedPrivacyStatuses.every(
      (status, index) => status === normalizedSubmitted[index],
    )
  );
}

export function parseWorkspaceYoutubePolicySaveConfirmation(
  raw: unknown,
  expected: {
    expectedRevision: number;
    submittedRules: YoutubeRulesConfig;
  },
): WorkspaceYoutubePolicyItem {
  const saved = parseWorkspaceYoutubePolicy(raw);
  if (
    saved.revision !== expected.expectedRevision + 1 ||
    saved.needsReview ||
    !isNonEmptyString(saved.policyVersion) ||
    !policyRulesMatchSubmitted(saved.rules, expected.submittedRules)
  ) {
    throw new Error("Policy save confirmation did not match this request.");
  }
  return saved;
}

export function isUncertainPolicyWriteError(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (typeof status !== "number") return true;
  if (status >= 500 || status === 408 || status === 429) return true;
  const msg =
    typeof (err as { message?: unknown })?.message === "string"
      ? (err as { message: string }).message
      : "";
  return (
    msg.includes("response was invalid") ||
    msg.includes("did not match") ||
    msg.includes("confirmation")
  );
}
