import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";
import type {
  AssetIntelligenceOverview,
  AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";

export type AssetIntelAccessLossStatus = 401 | 403 | 404;

export const ASSET_INTEL_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Asset not found.",
  "Could not load asset intelligence metrics.",
  "Could not search reusable assets.",
  "Could not load asset usage lineage.",
  "Could not export asset intelligence report.",
  "Asset inventory CSV export failed.",
  "Asset inventory JSON export failed.",
  "Invalid asset intelligence overview response.",
  "Invalid asset recommendation response.",
  "Invalid asset lineage response.",
]);

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/\/workspaces\/([^/?#]+)$/);
  return match ? match[1]! : null;
}

export function isAssetIntelAccessLossStatus(
  status: unknown,
): status is AssetIntelAccessLossStatus {
  return status === 401 || status === 403 || status === 404;
}

// Distinguishes individual deleted asset 404 ("Asset not found.") from a
// missing workspace 404 ("Workspace not found." or TenantGuard refusal).
export function isWorkspaceAccessLossError(
  status: unknown,
  message: unknown,
  endpoint: "overview" | "recommendations" | "export" | "lineage",
): status is AssetIntelAccessLossStatus {
  if (status === 401 || status === 403) return true;
  if (status !== 404) return false;
  if (endpoint !== "lineage") return true;
  const normalized = typeof message === "string" ? message.trim() : "";
  return normalized !== "Asset not found.";
}

export function getAssetIntelAccessLossMessage(
  status: AssetIntelAccessLossStatus,
): string {
  if (status === 401) {
    return "Session expired. Please sign in again.";
  }
  if (status === 404) {
    return "This workspace is no longer available.";
  }
  return "Asset reuse diagnostics, usage lineage, and inventory exports are restricted to workspace staff roles.";
}

export function formatAssetIntelError(err: unknown, fallback: string): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return sanitizeUserFacingError(message, fallback, ASSET_INTEL_SAFE_ERRORS);
}

export function isCsvContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return contentType.toLowerCase().includes("text/csv");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FORBIDDEN_FIELDS = new Set([
  "objectKey",
  "sha256",
  "prompt",
  "providerRequestId",
  "runToken",
  "signedUrl",
  "downloadUrl",
  "presignedUrl",
]);

export function hasForbiddenPrivateAssetField(
  value: unknown,
  depth = 0,
): boolean {
  if (depth > 6 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenPrivateAssetField(item, depth + 1));
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_FIELDS.has(k)) return true;
    if (hasForbiddenPrivateAssetField(v, depth + 1)) return true;
  }
  return false;
}

export function isValidAssetOverview(
  value: unknown,
  expectedOrgId: string | null,
): value is AssetIntelligenceOverview {
  if (!isRecord(value)) return false;
  if (
    expectedOrgId &&
    typeof value.organizationId === "string" &&
    value.organizationId !== expectedOrgId
  ) {
    return false;
  }
  if (
    !isRecord(value.summary) ||
    !isRecord(value.warnings) ||
    !isRecord(value.pagination)
  ) {
    return false;
  }
  if (!Array.isArray(value.items) || !Array.isArray(value.categoryBreakdown)) {
    return false;
  }
  if (
    typeof value.pagination.totalCount !== "number" ||
    typeof value.pagination.hasMore !== "boolean"
  ) {
    return false;
  }
  if (hasForbiddenPrivateAssetField(value)) return false;
  return true;
}

export function isValidAssetRecommendations(
  value: unknown,
  expectedOrgId: string | null,
): value is AssetRecommendationResult {
  if (!isRecord(value)) return false;
  if (
    expectedOrgId &&
    typeof value.organizationId === "string" &&
    value.organizationId !== expectedOrgId
  ) {
    return false;
  }
  if (
    typeof value.shouldReuseExisting !== "boolean" ||
    typeof value.guidance !== "string" ||
    !Array.isArray(value.recommendations)
  ) {
    return false;
  }
  if (hasForbiddenPrivateAssetField(value)) return false;
  return true;
}

export function isValidAssetLineage(
  value: unknown,
  expectedOrgId: string | null,
  expectedAssetId: string,
): boolean {
  if (!isRecord(value)) return false;
  if (expectedOrgId && value.organizationId !== expectedOrgId) return false;
  if (!isRecord(value.asset) || value.asset.id !== expectedAssetId)
    return false;
  if (
    !Array.isArray(value.draftSceneUsage) ||
    !Array.isArray(value.renderUsage) ||
    !Array.isArray(value.generationProvenance)
  ) {
    return false;
  }
  if (hasForbiddenPrivateAssetField(value)) return false;
  return true;
}

export function isValidAssetExportJson(
  value: unknown,
  expectedOrgId: string | null,
): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  if (
    expectedOrgId &&
    typeof value.organizationId === "string" &&
    value.organizationId !== expectedOrgId
  ) {
    return false;
  }
  if (!isRecord(value.summary) || !Array.isArray(value.items)) return false;
  if (hasForbiddenPrivateAssetField(value)) return false;
  return true;
}
