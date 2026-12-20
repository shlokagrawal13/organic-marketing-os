export type SessionReloadResult =
  "authenticated" | "unauthorized" | "error" | "stale";

export function createSessionRefreshGuard() {
  let latestGeneration = 0;
  return {
    begin() {
      const generation = ++latestGeneration;
      return () => generation === latestGeneration;
    },
    invalidate() {
      latestGeneration += 1;
    },
  };
}

export function createWriteTracker(onChange: (pending: boolean) => void) {
  const tokens = new Set<symbol>();
  return {
    begin() {
      const token = Symbol("write");
      const wasEmpty = tokens.size === 0;
      tokens.add(token);
      if (wasEmpty) onChange(true);
      return () => {
        if (!tokens.delete(token)) return;
        if (tokens.size === 0) onChange(false);
      };
    },
    clear() {
      if (tokens.size === 0) return;
      tokens.clear();
      onChange(false);
    },
    isPending() {
      return tokens.size > 0;
    },
  };
}

const RAW_SECRET_OR_PROVIDER_PATTERN =
  /\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{6,}|\bAIza[A-Za-z0-9_-]{10,}|\bya29\.[A-Za-z0-9_-]{10,}|\bX-Amz-(?:Signature|Credential|Security-Token)=|\breq_[A-Za-z0-9]{6,}|\b(?:access_token|refresh_token|client_secret|oauth_token|api_key)\s*[=:]|\n\s+at\s+\S+\s*\(/i;

const SIGNED_QUERY_URL_PATTERN =
  /https?:\/\/\S+[?&](?:token|sig|signature|key|code|state|access_token|refresh_token)=/i;

export function sanitizeUserFacingError(
  message: unknown,
  fallback = "Could not complete this request. Please try again.",
): string {
  if (typeof message !== "string") return fallback;
  const trimmed = message.trim();
  if (!trimmed) return fallback;
  if (
    RAW_SECRET_OR_PROVIDER_PATTERN.test(trimmed) ||
    SIGNED_QUERY_URL_PATTERN.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export function validateSafeAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
