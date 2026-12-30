import { DUPLICATE_TARGET_SCENES } from "../../../packages/core/generation-target";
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

export const YOUTUBE_AUTHORIZATION_ORIGIN = "https://accounts.google.com";
export const YOUTUBE_AUTHORIZATION_PATH = "/o/oauth2/v2/auth";

export const COMMON_SAFE_UI_ERRORS: ReadonlySet<string> = new Set([
  "Please sign in.",
  "Session expired. Please sign in again.",
  "Workspace not found.",
  "Your role does not allow this action.",
  "Request origin is not allowed.",
  "Missing request verification header.",
  "Too many requests. Please wait a minute.",
  "The service is temporarily unavailable. Please try again shortly.",
  "Cannot connect. Please try again.",
]);

export const MEDIA_ASSET_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Choose a file to upload.",
  "Media validation is unavailable. Check the FFprobe installation.",
  "Invalid or unsupported media. Use valid JPEG/PNG/WebP images, H.264 MP4 video, or MP3/WAV audio up to 180 seconds.",
  "Media storage is unavailable.",
  "Media storage is unavailable. Try again shortly.",
  "Media storage is unavailable. Check its configuration and try again.",
  "The workspace upload allowance of 2 GB is full. Contact your administrator.",
  "Stored file is unavailable.",
  "Asset not found.",
  "Scene visuals must be images or videos.",
  "Scene narration must be an audio asset.",
  "Background music must be an audio asset.",
  "Requested range is unavailable.",
  "Upload failed. Please try again.",
  "Cannot connect to the upload service.",
  "Upload timed out. Check your connection and try again.",
  "Upload response was incomplete. Check the asset library before retrying.",
]);

export const GENERATED_MEDIA_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Source assets must be unique.",
  "Source asset not found.",
  "Only active image assets can be used as generation references.",
  "Generation not found.",
  "This request key belongs to a different generation.",
  "Media generation configuration is invalid.",
  "This media provider is not configured.",
  "Accept the current credit quote before generation.",
  "Private media storage is unavailable.",
  "Generation limit reached: four active jobs and twenty requests per 24 hours.",
  "Target content not found.",
  "Target content changed. Refresh it before generating.",
  DUPLICATE_TARGET_SCENES,
  "Target scene not found.",
  "A completed generation with a saved scene target is required.",
  "Use the generation's saved target revision. Select its asset manually if content has changed.",
  "Content changed after generation. The asset remains in your library; no scene was overwritten.",
  "The target scene no longer exists.",
  "Content changed. Refresh before attaching media.",
  "Generation response was incomplete. Retry safely using the same request key.",
  "Provider output was written to private storage, but the worker lost the database claim before ingestion. Review the retained private output before resolving credits.",
  "Worker interrupted at provider submission. Reconcile provider evidence; this request will not be resubmitted.",
  "Provider polling or private ingestion is temporarily unavailable. Retrying the saved result only.",
]);

export const RENDER_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Render not found.",
  "This workspace already has 3 active renders. Wait for one to finish or cancel it.",
  "The workspace limit of 60 renders per 24 hours has been reached.",
  "This request key belongs to a different render.",
  "Media storage is unavailable.",
  "Media storage is unavailable. Start the storage service before rendering.",
  "Content not found.",
  "The content changed or was archived. Reload it before rendering.",
  "Choose Video as the content format first.",
  "This render has already finished.",
  "Only failed or canceled renders can be retried.",
  "Request key already used.",
  "Approve the matching content revision first. Changed content requires a new render.",
  "This render is not ready for approval or has already been approved.",
  "This render has no finished file.",
  "File unavailable.",
  "Stored file unavailable.",
  "Render canceled.",
  "The render was interrupted or exceeded 10 minutes. Retry to reuse completed scenes.",
  "Media processing failed. Check the selected files and render-worker logs, then retry.",
  "The configured render font must be a font file between 12 bytes and 16 MiB. Ask an administrator to check the render font configuration.",
  "The configured render font changed while being loaded. Retry after the administrator finishes updating it.",
  "The configured render font could not be read. Ask an administrator to check the render font configuration.",
  "The configured render font must be a single TrueType or OpenType font, at most 16 MiB. Font collections and web fonts are not supported.",
  "The shaped text has glyphs missing from the configured render font. Configure a font covering the complete shaping cluster.",
  "The configured render font could not shape the text. Ask an administrator to configure a valid TrueType or OpenType font.",
  "The configured render font could not be measured. Ask an administrator to configure a valid TrueType or OpenType font.",
  "The configured render font could not be inspected. Ask an administrator to configure a valid TrueType or OpenType font.",
  "The shaped render text does not fit the output frame. Shorten the text or choose another font.",
  "The configured render font has invalid glyph positions.",
  "Render response was incomplete. Refresh render history before trying again.",
]);

export const SOCIAL_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "YouTube connection is not configured.",
  "Complete provider revocation before reconnecting.",
  "Could not start YouTube connection.",
  "Social connection not found.",
  "Connection already revoked.",
  "Provider revocation was not confirmed.",
  "Connection changed during revocation.",
  "Refresh outcome is uncertain. Reconnect the channel.",
  "Connection requires reconnect or revocation.",
  "Workspace authorization changed.",
  "Connection changed during token refresh.",
  "YouTube token refresh was not completed.",
]);

export const TEAM_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Configure email delivery before inviting teammates.",
  "You cannot remove your own owner membership.",
  "Non-owner member not found.",
  "Team invitation response was incomplete. Refresh the team list before retrying.",
]);

export const ALL_SAFE_UI_ERRORS: ReadonlySet<string> = new Set([
  ...MEDIA_ASSET_SAFE_ERRORS,
  ...GENERATED_MEDIA_SAFE_ERRORS,
  ...RENDER_SAFE_ERRORS,
  ...SOCIAL_SAFE_ERRORS,
  ...TEAM_SAFE_ERRORS,
]);

export function sanitizeUserFacingError(
  message: unknown,
  fallback = "Could not complete this request. Please try again.",
  allowlist: ReadonlySet<string> = ALL_SAFE_UI_ERRORS,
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
  return allowlist.has(trimmed) ? trimmed : fallback;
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

export function validateYoutubeAuthorizationUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("#") || trimmed.includes("\\")) return null;
  const authorityMatch = trimmed.match(/^https:\/\/([^/?#]+)(\/[^#]*)?$/i);
  if (!authorityMatch) return null;
  if (authorityMatch[1].toLowerCase() !== "accounts.google.com") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.origin !== YOUTUBE_AUTHORIZATION_ORIGIN) return null;
    if (parsed.pathname !== YOUTUBE_AUTHORIZATION_PATH) return null;
    if (parsed.username || parsed.password || parsed.port || parsed.hash)
      return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
