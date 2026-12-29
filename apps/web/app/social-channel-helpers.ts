export const YOUTUBE_UPLOAD_SCOPE =
  "https://www.googleapis.com/auth/youtube.upload";

export const SUPPORTED_SOCIAL_PROVIDERS = ["YOUTUBE"] as const;
export type SupportedSocialProvider =
  (typeof SUPPORTED_SOCIAL_PROVIDERS)[number];

export type SocialChannelItem = {
  id: string;
  organizationId: string;
  provider: string;
  accountLabel: string;
  externalAccountId: string;
  scopes: string[];
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  refreshPendingAt: string | null;
  revokedAt: string | null;
  createdAt?: string | null;
};

export type ChannelHealthState =
  | "REVOKED"
  | "UNSUPPORTED_PROVIDER"
  | "REFRESH_UNCERTAIN"
  | "GRANT_EXPIRED"
  | "ACCESS_TOKEN_EXPIRED"
  | "MISSING_UPLOAD_SCOPE"
  | "LOCALLY_ELIGIBLE";

export type ChannelHealthFilter =
  | "ALL"
  | "NEEDS_ATTENTION"
  | "LOCALLY_ELIGIBLE"
  | Exclude<ChannelHealthState, "LOCALLY_ELIGIBLE">;

export type ChannelHealthDetail = {
  state: ChannelHealthState;
  label: string;
  reason: string;
  needsAttention: boolean;
  hasUnexpiredRefreshGrant: boolean;
};

export type ChannelHealthSummary = {
  total: number;
  needsAttention: number;
  locallyEligible: number;
  byState: Record<ChannelHealthState, number>;
};

export const FORBIDDEN_CHANNEL_KEYS: ReadonlySet<string> = new Set([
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
  "oauthState",
  "verifier",
  "authorizationCode",
  "runToken",
  "authorizationUrl",
  "password",
  "passwordHash",
  "secret",
  "token",
]);

const PROVIDER_TOKEN_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
const STRICT_ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const NON_WHITESPACE_TOKEN_RE = /^\S+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrictToken(value: unknown, maxLen: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLen &&
    NON_WHITESPACE_TOKEN_RE.test(value) &&
    !CONTROL_CHARS_RE.test(value)
  );
}

function isValidExternalAccountId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value === value.trim() &&
    !CONTROL_CHARS_RE.test(value)
  );
}

function isValidAccountLabel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 300 &&
    !CONTROL_CHARS_RE.test(value)
  );
}

function isValidScopeList(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > 50) return false;
  return value.every((entry) => isStrictToken(entry, 256));
}

export function isValidStrictIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = STRICT_ISO_TIMESTAMP_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isNullableStrictIsoTimestamp(value: unknown): value is string | null {
  return value === null || isValidStrictIsoTimestamp(value);
}

export function hasForbiddenChannelKeys(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenChannelKeys(item, depth + 1));
  }
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_CHANNEL_KEYS.has(key)) return true;
    if (hasForbiddenChannelKeys(nested, depth + 1)) return true;
  }
  return false;
}

export function extractWorkspaceIdFromBase(base: string): string | null {
  if (typeof base !== "string") return null;
  const match = /^\/workspaces\/([^/?#]+)$/.exec(base);
  if (!match) return null;
  const id = match[1];
  return isStrictToken(id, 128) ? id : null;
}

/**
 * Shared browser-safe parser for GET /workspaces/:organizationId/social-connections.
 * - Rejects forbidden credential/private fields anywhere in the payload.
 * - Requires an explicit expectedOrganizationId and enforces exact match per row.
 * - Never infers YOUTUBE from an absent provider.
 * - Rejects duplicate row IDs, duplicate (provider, externalAccountId) identities,
 *   whitespace-padded IDs, malformed scopes, invalid/offsetless dates, and
 *   undefined nullable timestamp fields.
 * - Preserves valid empty arrays ([]), though an empty array alone never proves
 *   server workspace identity.
 */
export function parseSocialChannelList(
  raw: unknown,
  expectedOrganizationId: string,
): SocialChannelItem[] {
  if (!isStrictToken(expectedOrganizationId, 128)) {
    throw new Error("Expected workspace identity was missing or invalid.");
  }
  if (!Array.isArray(raw) || hasForbiddenChannelKeys(raw)) {
    throw new Error("Channel list response was invalid.");
  }

  const rows: SocialChannelItem[] = [];
  const seenIds = new Set<string>();
  const seenExternal = new Set<string>();

  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error("Channel list response was invalid.");
    }
    const hasCreatedAt = "createdAt" in item;
    const rawCreatedAt = hasCreatedAt ? item.createdAt : undefined;
    if (
      !isStrictToken(item.id, 128) ||
      !isStrictToken(item.organizationId, 128) ||
      item.organizationId !== expectedOrganizationId ||
      typeof item.provider !== "string" ||
      !PROVIDER_TOKEN_RE.test(item.provider) ||
      !isValidExternalAccountId(item.externalAccountId) ||
      !isValidAccountLabel(item.accountLabel) ||
      !isValidScopeList(item.scopes) ||
      !isNullableStrictIsoTimestamp(item.tokenExpiresAt) ||
      !isNullableStrictIsoTimestamp(item.refreshTokenExpiresAt) ||
      !isNullableStrictIsoTimestamp(item.refreshPendingAt) ||
      !isNullableStrictIsoTimestamp(item.revokedAt) ||
      (hasCreatedAt && !isNullableStrictIsoTimestamp(rawCreatedAt))
    ) {
      throw new Error("Channel list response was invalid.");
    }

    const externalKey = `${item.provider}:${item.externalAccountId}`;
    if (seenIds.has(item.id) || seenExternal.has(externalKey)) {
      throw new Error("Channel list response contained duplicate channels.");
    }
    seenIds.add(item.id);
    seenExternal.add(externalKey);

    rows.push({
      id: item.id,
      organizationId: item.organizationId,
      provider: item.provider,
      externalAccountId: item.externalAccountId,
      accountLabel: item.accountLabel,
      scopes: [...item.scopes],
      tokenExpiresAt: item.tokenExpiresAt,
      refreshTokenExpiresAt: item.refreshTokenExpiresAt,
      refreshPendingAt: item.refreshPendingAt,
      revokedAt: item.revokedAt,
      ...(hasCreatedAt ? { createdAt: rawCreatedAt as string | null } : {}),
    });
  }

  return rows;
}

export function isSupportedYoutubeProvider(provider: string): boolean {
  return provider === "YOUTUBE";
}

export function classifyChannelHealth(
  channel: SocialChannelItem,
  nowMs = Date.now(),
): ChannelHealthDetail {
  const refreshExpMs = channel.refreshTokenExpiresAt
    ? Date.parse(channel.refreshTokenExpiresAt)
    : Number.NaN;
  const hasUnexpiredRefreshGrant =
    Number.isFinite(refreshExpMs) && refreshExpMs > nowMs;

  if (channel.revokedAt) {
    return {
      state: "REVOKED",
      label: "Disconnected",
      reason:
        "Locally disconnected. Provider grant revocation is not live-verified here.",
      needsAttention: true,
      hasUnexpiredRefreshGrant: false,
    };
  }

  if (!isSupportedYoutubeProvider(channel.provider)) {
    return {
      state: "UNSUPPORTED_PROVIDER",
      label: "Unsupported provider",
      reason: `Provider ${channel.provider} is not supported for YouTube review or upload selection.`,
      needsAttention: true,
      hasUnexpiredRefreshGrant: false,
    };
  }

  if (channel.refreshPendingAt) {
    return {
      state: "REFRESH_UNCERTAIN",
      label: "Refresh uncertain — reconnect required",
      reason:
        "A previous token refresh has an uncertain outcome. Reconnect the same channel; the old grant will not be retried.",
      needsAttention: true,
      hasUnexpiredRefreshGrant: false,
    };
  }

  if (
    channel.refreshTokenExpiresAt &&
    (!Number.isFinite(refreshExpMs) || refreshExpMs <= nowMs)
  ) {
    return {
      state: "GRANT_EXPIRED",
      label: "Grant expired — reconnect required",
      reason:
        "The stored refresh grant expired. An owner or admin must reconnect before future uploads.",
      needsAttention: true,
      hasUnexpiredRefreshGrant: false,
    };
  }

  const tokenExpMs = channel.tokenExpiresAt
    ? Date.parse(channel.tokenExpiresAt)
    : Number.NaN;
  if (!Number.isFinite(tokenExpMs) || tokenExpMs <= nowMs) {
    return {
      state: "ACCESS_TOKEN_EXPIRED",
      label: "Access token expired",
      reason: hasUnexpiredRefreshGrant
        ? "The stored access token expired (refresh grant expiry has not passed). Local review and upload remain blocked until refreshed or reconnected."
        : "The stored access token is expired or missing. An owner or admin must reconnect before review or future uploads.",
      needsAttention: true,
      hasUnexpiredRefreshGrant,
    };
  }

  if (!channel.scopes.includes(YOUTUBE_UPLOAD_SCOPE)) {
    return {
      state: "MISSING_UPLOAD_SCOPE",
      label: "Upload permission missing",
      reason:
        "YouTube upload permission scope is missing. Reconnect with upload permission before review or publishing.",
      needsAttention: true,
      hasUnexpiredRefreshGrant,
    };
  }

  return {
    state: "LOCALLY_ELIGIBLE",
    label: "Locally eligible for review",
    reason:
      "Stored timestamps and upload scope pass local checks. Live provider availability, grant validity, and upload readiness are not verified.",
    needsAttention: false,
    hasUnexpiredRefreshGrant,
  };
}

export function isYoutubeChannelEligible(
  channel: SocialChannelItem,
  nowMs = Date.now(),
): boolean {
  return classifyChannelHealth(channel, nowMs).state === "LOCALLY_ELIGIBLE";
}

export function summarizeChannelHealth(
  channels: SocialChannelItem[],
  nowMs = Date.now(),
): ChannelHealthSummary {
  const byState: Record<ChannelHealthState, number> = {
    REVOKED: 0,
    UNSUPPORTED_PROVIDER: 0,
    REFRESH_UNCERTAIN: 0,
    GRANT_EXPIRED: 0,
    ACCESS_TOKEN_EXPIRED: 0,
    MISSING_UPLOAD_SCOPE: 0,
    LOCALLY_ELIGIBLE: 0,
  };
  let needsAttention = 0;
  let locallyEligible = 0;

  for (const channel of channels) {
    const detail = classifyChannelHealth(channel, nowMs);
    byState[detail.state] += 1;
    if (detail.needsAttention) {
      needsAttention += 1;
    } else {
      locallyEligible += 1;
    }
  }

  return {
    total: channels.length,
    needsAttention,
    locallyEligible,
    byState,
  };
}

export function matchesChannelHealthFilter(
  detail: ChannelHealthDetail,
  filter: ChannelHealthFilter,
): boolean {
  if (filter === "ALL") return true;
  if (filter === "NEEDS_ATTENTION") return detail.needsAttention;
  return detail.state === filter;
}

/**
 * Returns a bounded positive millisecond delay until the earliest upcoming
 * channel or review expiry strictly after nowMs, or null if none exist.
 * Capped at maxDelayMs so long-lived tabs recheck safely without unbounded waits.
 */
export function nextExpiryDelayMs(
  timestamps: Array<string | null | undefined>,
  nowMs: number,
  maxDelayMs = 60_000,
): number | null {
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(maxDelayMs) ||
    maxDelayMs < 1
  ) {
    return null;
  }
  let earliest = Number.POSITIVE_INFINITY;
  for (const raw of timestamps) {
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > nowMs && ms < earliest) {
      earliest = ms;
    }
  }
  if (!Number.isFinite(earliest)) return null;
  return Math.max(1, Math.min(earliest - nowMs, maxDelayMs));
}

export function nextChannelExpiryDelayMs(
  channels: SocialChannelItem[],
  nowMs: number,
  maxDelayMs = 60_000,
): number | null {
  const timestamps: Array<string | null> = [];
  for (const channel of channels) {
    if (channel.revokedAt || !isSupportedYoutubeProvider(channel.provider)) {
      continue;
    }
    timestamps.push(channel.tokenExpiresAt, channel.refreshTokenExpiresAt);
  }
  return nextExpiryDelayMs(timestamps, nowMs, maxDelayMs);
}
