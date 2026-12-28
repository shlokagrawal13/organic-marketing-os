import {
  type AssetRecommendationItem,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import { isValidAssetRecommendations } from "./asset-intelligence-panel-helpers";
import {
  COMMON_SAFE_UI_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";

export const SCENE_PICKER_PAGE_SIZE = 24;
export const SCENE_PICKER_REUSE_TAKE = 10;

export type SceneAssetKind = "IMAGE" | "VIDEO" | "AUDIO";
export type ScenePickerMode = "visual" | "audio";
export type ScenePickerKindFilter = "" | "IMAGE" | "VIDEO";

export type SceneAssetRow = {
  id: string;
  organizationId?: string;
  name: string;
  kind: SceneAssetKind;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  tags?: string[];
  rightsNote?: string | null;
  archivedAt?: string | null;
};

export const SCENE_PICKER_SAFE_ERRORS: ReadonlySet<string> = new Set([
  ...COMMON_SAFE_UI_ERRORS,
  "Asset not found.",
  "Workspace not found.",
  "Could not load workspace assets. Try again.",
  "Could not verify the selected asset. Try again.",
  "This asset is no longer available or was archived. Reload assets to update the list.",
  "Could not load reuse recommendations. Try again.",
  "Could not search older assets. Try again or start a fresh search.",
  "Search cursor is invalid or does not match the current reuse filters.",
  "Search cursor has expired. Start a fresh asset reuse search.",
  "Invalid workspace asset response received.",
  "Invalid recommendation response.",
]);

const FORBIDDEN_LIBRARY_FIELDS = new Set([
  "objectKey",
  "sha256",
  "signedUrl",
  "downloadUrl",
  "presignedUrl",
  "providerRequestId",
  "providerJobId",
  "runToken",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenLibraryField(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object") return false;
  if (depth > 6) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenLibraryField(item, depth + 1));
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_LIBRARY_FIELDS.has(k)) return true;
    if (hasForbiddenLibraryField(v, depth + 1)) return true;
  }
  return false;
}

export function isKindCompatibleWithPicker(
  kind: unknown,
  mode: ScenePickerMode,
  kindFilter: "" | SceneAssetKind,
): kind is SceneAssetKind {
  if (kind !== "IMAGE" && kind !== "VIDEO" && kind !== "AUDIO") return false;
  if (mode === "audio") return kind === "AUDIO";
  if (kind === "AUDIO") return false;
  if (kindFilter === "IMAGE" || kindFilter === "VIDEO") {
    return kind === kindFilter;
  }
  return true;
}

export function buildSceneAssetLibraryQuery(params: {
  mode: ScenePickerMode;
  kindFilter: "" | SceneAssetKind;
  q: string;
  skip: number;
  take?: number;
}): string {
  const qs = new URLSearchParams();
  qs.set("take", String(params.take ?? SCENE_PICKER_PAGE_SIZE));
  qs.set("skip", String(params.skip));
  qs.set("archived", "false");
  if (params.mode === "audio") {
    qs.set("kind", "AUDIO");
  } else if (params.kindFilter === "IMAGE" || params.kindFilter === "VIDEO") {
    qs.set("kind", params.kindFilter);
  } else {
    qs.set("visualOnly", "true");
  }
  const trimmed = params.q.trim();
  if (trimmed) qs.set("q", trimmed);
  return qs.toString();
}

export function buildSceneAssetReuseQuery(params: {
  mode: ScenePickerMode;
  kindFilter: "" | SceneAssetKind;
  aspect?: "9:16" | "16:9" | "1:1";
  q: string;
  cursor?: string | null;
  take?: number;
}): string {
  const qs = new URLSearchParams();
  qs.set("take", String(params.take ?? SCENE_PICKER_REUSE_TAKE));
  const trimmed = params.q.trim();
  if (trimmed) qs.set("q", trimmed);
  if (params.mode === "audio") {
    qs.set("kind", "AUDIO");
  } else if (params.kindFilter === "IMAGE" || params.kindFilter === "VIDEO") {
    qs.set("kind", params.kindFilter);
  }
  if (params.mode === "visual" && params.aspect) {
    qs.set("aspect", params.aspect);
  }
  if (params.cursor) qs.set("cursor", params.cursor);
  return qs.toString();
}

function parseAssetRow(
  row: unknown,
  expectedOrgId: string | null,
  mode: ScenePickerMode,
  kindFilter: "" | SceneAssetKind,
): SceneAssetRow {
  if (!isPlainObject(row)) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (hasForbiddenLibraryField(row)) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (typeof row.id !== "string" || !row.id.trim()) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (typeof row.name !== "string" || !row.name.trim()) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (
    expectedOrgId &&
    row.organizationId !== undefined &&
    row.organizationId !== expectedOrgId
  ) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (row.archivedAt !== undefined && row.archivedAt !== null) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (!isKindCompatibleWithPicker(row.kind, mode, kindFilter)) {
    throw new Error("Invalid workspace asset response received.");
  }
  return {
    id: row.id,
    ...(typeof row.organizationId === "string"
      ? { organizationId: row.organizationId }
      : {}),
    name: row.name,
    kind: row.kind,
    width:
      typeof row.width === "number" && Number.isFinite(row.width)
        ? row.width
        : null,
    height:
      typeof row.height === "number" && Number.isFinite(row.height)
        ? row.height
        : null,
    duration:
      typeof row.duration === "number" && Number.isFinite(row.duration)
        ? row.duration
        : null,
    tags: Array.isArray(row.tags)
      ? row.tags.filter((t): t is string => typeof t === "string")
      : [],
    rightsNote: typeof row.rightsNote === "string" ? row.rightsNote : null,
    archivedAt: null,
  };
}

export function validateSceneAssetLibraryPage(params: {
  raw: unknown;
  expectedOrgId: string | null;
  mode: ScenePickerMode;
  kindFilter: "" | SceneAssetKind;
  skip: number;
  take?: number;
}): {
  items: SceneAssetRow[];
  total: number;
  pastEndAfterChange: boolean;
} {
  const { raw, expectedOrgId, mode, kindFilter, skip } = params;
  const take = params.take ?? SCENE_PICKER_PAGE_SIZE;
  if (
    !Number.isInteger(skip) ||
    !Number.isSafeInteger(skip) ||
    skip < 0 ||
    !Number.isInteger(take) ||
    !Number.isSafeInteger(take) ||
    take <= 0
  ) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
    throw new Error("Invalid workspace asset response received.");
  }
  if (
    typeof raw.total !== "number" ||
    !Number.isInteger(raw.total) ||
    !Number.isSafeInteger(raw.total) ||
    raw.total < 0
  ) {
    throw new Error("Invalid workspace asset response received.");
  }
  const expectedLength =
    skip >= raw.total ? 0 : Math.min(take, raw.total - skip);
  if (raw.items.length !== expectedLength) {
    throw new Error("Invalid workspace asset response received.");
  }

  const seen = new Set<string>();
  const items: SceneAssetRow[] = [];
  for (const row of raw.items) {
    const parsed = parseAssetRow(row, expectedOrgId, mode, kindFilter);
    if (seen.has(parsed.id)) {
      throw new Error("Invalid workspace asset response received.");
    }
    seen.add(parsed.id);
    items.push(parsed);
  }
  return {
    items,
    total: raw.total,
    pastEndAfterChange: skip > 0 && items.length === 0,
  };
}

export function validateSingleSceneAsset(params: {
  raw: unknown;
  expectedOrgId: string | null;
  expectedAssetId: string;
  mode: ScenePickerMode;
  kindFilter: "" | SceneAssetKind;
}): SceneAssetRow {
  const parsed = parseAssetRow(
    params.raw,
    params.expectedOrgId,
    params.mode,
    params.kindFilter,
  );
  if (parsed.id !== params.expectedAssetId) {
    throw new Error("Invalid workspace asset response received.");
  }
  return parsed;
}

export function validateSceneAssetReusePage(params: {
  raw: unknown;
  expectedOrgId: string | null;
  mode: ScenePickerMode;
  kindFilter: "" | SceneAssetKind;
}): AssetRecommendationResult {
  if (!isValidAssetRecommendations(params.raw, params.expectedOrgId)) {
    throw new Error("Invalid recommendation response.");
  }
  const seen = new Set<string>();
  for (const rec of params.raw.recommendations) {
    if (seen.has(rec.assetId)) {
      throw new Error("Invalid recommendation response.");
    }
    seen.add(rec.assetId);
    if (!isKindCompatibleWithPicker(rec.kind, params.mode, params.kindFilter)) {
      throw new Error("Invalid recommendation response.");
    }
  }
  return params.raw;
}

export function toSceneAssetRowFromRec(
  item: AssetRecommendationItem,
): SceneAssetRow {
  return {
    id: item.assetId,
    name: item.name,
    kind: item.kind,
    width: null,
    height: null,
    duration: null,
    tags: item.tags,
    rightsNote: item.rightsNotePresent
      ? "Rights note recorded in workspace"
      : null,
    archivedAt: null,
  };
}

export function isSingleAssetUnavailableError(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const msg =
    err instanceof Error
      ? err.message.trim()
      : typeof (err as { message?: unknown })?.message === "string"
        ? String((err as { message: string }).message).trim()
        : "";
  return status === 404 && msg === "Asset not found.";
}

export function sanitizeScenePickerError(
  err: unknown,
  fallback: string,
): string {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return sanitizeUserFacingError(message, fallback, SCENE_PICKER_SAFE_ERRORS);
}
