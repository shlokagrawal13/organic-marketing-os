import {
  DUPLICATE_TARGET_SCENES,
  hasDuplicateSceneIds,
} from "../../../packages/core/generation-target";
export const PICKER_PAGE_SIZE = 100;
export const MAX_SOURCE_IMAGE_BYTES = 8 * 1024 * 1024;

export class PickerClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PickerClientError";
  }
}

export interface PickerAssetItem {
  id: string;
  organizationId?: string;
  name: string;
  kind: string;
  bytes: number;
  archivedAt?: string | null;
}

export interface PickerSceneItem {
  id: string;
  purpose?: string;
}

export interface PickerContentItem {
  id: string;
  organizationId?: string;
  title: string;
  revision: number;
  status?: string;
  scenes: PickerSceneItem[];
}

export interface PickerPageResult<T> {
  items: T[];
  total: number | null;
  nextSkip: number;
  hasMore: boolean;
}

export interface MediaPickerSourceSelection {
  id: string;
  name: string;
  bytes: number;
  staleReason: string | null;
}

export interface MediaPickerTargetSelection {
  contentId: string;
  title: string;
  revision: number;
  sceneId: string;
  sceneLabel: string;
  staleReason: string | null;
  latestRevision?: number | null;
  latestScenePresent?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isEligibleReferenceImage(
  asset: unknown,
): asset is PickerAssetItem {
  if (!isPlainObject(asset)) return false;
  if (typeof asset.id !== "string" || !asset.id.trim()) return false;
  if (typeof asset.name !== "string" || !asset.name.trim()) return false;
  if (asset.kind !== "IMAGE") return false;
  if (asset.archivedAt !== undefined && asset.archivedAt !== null) return false;
  if (
    typeof asset.bytes !== "number" ||
    !Number.isFinite(asset.bytes) ||
    asset.bytes <= 0 ||
    asset.bytes > MAX_SOURCE_IMAGE_BYTES
  ) {
    return false;
  }
  return true;
}

export function hasSelectableScenes(item: unknown): item is PickerContentItem {
  if (!isPlainObject(item)) return false;
  if (typeof item.id !== "string" || !item.id.trim()) return false;
  if (typeof item.title !== "string") return false;
  if (
    typeof item.revision !== "number" ||
    !Number.isInteger(item.revision) ||
    item.revision < 1
  ) {
    return false;
  }
  if (item.status === "ARCHIVED") return false;
  if (!Array.isArray(item.scenes) || item.scenes.length === 0) return false;
  if (hasDuplicateSceneIds(item.scenes)) return false;
  return item.scenes.every(
    (s) =>
      isPlainObject(s) && typeof s.id === "string" && s.id.trim().length > 0,
  );
}

export function buildAssetPickerQuery(params: {
  q?: string;
  skip: number;
  take?: number;
}): string {
  const qs = new URLSearchParams();
  qs.set("kind", "IMAGE");
  qs.set("archived", "false");
  qs.set("take", String(params.take ?? PICKER_PAGE_SIZE));
  if (params.skip > 0) qs.set("skip", String(params.skip));
  const q = (params.q ?? "").trim();
  if (q) qs.set("q", q);
  return `?${qs.toString()}`;
}

export function buildContentPickerQuery(params: {
  q?: string;
  skip: number;
  take?: number;
}): string {
  const qs = new URLSearchParams();
  qs.set("take", String(params.take ?? PICKER_PAGE_SIZE));
  if (params.skip > 0) qs.set("skip", String(params.skip));
  const q = (params.q ?? "").trim();
  if (q) qs.set("q", q);
  return `?${qs.toString()}`;
}

export function validatePickerAssetPage(
  raw: unknown,
  expectedOrgId: string,
  requestedSkip: number,
  take = PICKER_PAGE_SIZE,
): PickerPageResult<PickerAssetItem> {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
    throw new PickerClientError(
      "Could not load reference images. Please try again.",
    );
  }
  const seen = new Set<string>();
  const items: PickerAssetItem[] = [];
  for (const row of raw.items) {
    if (
      !isPlainObject(row) ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      typeof row.name !== "string"
    ) {
      throw new PickerClientError("Malformed image asset record received.");
    }
    if (
      row.organizationId !== undefined &&
      row.organizationId !== expectedOrgId
    ) {
      throw new PickerClientError(
        "Unexpected workspace asset response. Refresh generations.",
      );
    }
    if (seen.has(row.id)) {
      throw new PickerClientError("Duplicate image asset record received.");
    }
    seen.add(row.id);
    items.push({
      id: row.id,
      ...(typeof row.organizationId === "string"
        ? { organizationId: row.organizationId }
        : {}),
      name: row.name,
      kind: typeof row.kind === "string" ? row.kind : "",
      bytes: typeof row.bytes === "number" ? row.bytes : 0,
      archivedAt:
        typeof row.archivedAt === "string" || row.archivedAt === null
          ? row.archivedAt
          : undefined,
    });
  }
  const total =
    raw.total === undefined || raw.total === null
      ? null
      : typeof raw.total === "number" &&
          Number.isInteger(raw.total) &&
          raw.total >= 0
        ? raw.total
        : (() => {
            throw new PickerClientError("Invalid image asset count received.");
          })();
  const nextSkip = requestedSkip + raw.items.length;
  const hasMore = total !== null ? nextSkip < total : raw.items.length === take;
  return { items, total, nextSkip, hasMore: raw.items.length > 0 && hasMore };
}

export function validatePickerContentPage(
  raw: unknown,
  expectedOrgId: string,
  requestedSkip: number,
  take = PICKER_PAGE_SIZE,
): PickerPageResult<PickerContentItem> {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
    throw new PickerClientError(
      "Could not load target content. Please try again.",
    );
  }
  const seen = new Set<string>();
  const items: PickerContentItem[] = [];
  for (const row of raw.items) {
    if (
      !isPlainObject(row) ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      typeof row.title !== "string"
    ) {
      throw new PickerClientError("Malformed content record received.");
    }
    if (
      row.organizationId !== undefined &&
      row.organizationId !== expectedOrgId
    ) {
      throw new PickerClientError(
        "Unexpected workspace content response. Refresh generations.",
      );
    }
    if (seen.has(row.id)) {
      throw new PickerClientError("Duplicate content record received.");
    }
    seen.add(row.id);
    const scenes = Array.isArray(row.scenes)
      ? row.scenes
          .filter(
            (s): s is Record<string, unknown> =>
              isPlainObject(s) &&
              typeof s.id === "string" &&
              s.id.trim().length > 0,
          )
          .map((s) => ({
            id: s.id as string,
            purpose: typeof s.purpose === "string" ? s.purpose : undefined,
          }))
      : [];
    items.push({
      id: row.id,
      ...(typeof row.organizationId === "string"
        ? { organizationId: row.organizationId }
        : {}),
      title: row.title,
      revision:
        typeof row.revision === "number" && Number.isInteger(row.revision)
          ? row.revision
          : 1,
      status: typeof row.status === "string" ? row.status : undefined,
      scenes,
    });
  }
  const total =
    raw.total === undefined || raw.total === null
      ? null
      : typeof raw.total === "number" &&
          Number.isInteger(raw.total) &&
          raw.total >= 0
        ? raw.total
        : (() => {
            throw new PickerClientError("Invalid content count received.");
          })();
  const nextSkip = requestedSkip + raw.items.length;
  const hasMore = total !== null ? nextSkip < total : raw.items.length === take;
  return { items, total, nextSkip, hasMore: raw.items.length > 0 && hasMore };
}

export function appendUniqueById<T extends { id: string }>(
  existing: T[],
  incoming: T[],
): T[] {
  const byId = new Map(existing.map((item) => [item.id, item]));
  const result = [...existing];
  for (const item of incoming) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
      result.push(item);
    }
  }
  return result;
}

export function reconcileSourceSelection(
  selection: MediaPickerSourceSelection,
  freshRaw: unknown,
  expectedOrgId: string,
): MediaPickerSourceSelection {
  if (!isPlainObject(freshRaw)) {
    return {
      ...selection,
      staleReason:
        "This reference image could not be verified. Remove or reselect it.",
    };
  }
  if (
    freshRaw.organizationId !== undefined &&
    freshRaw.organizationId !== expectedOrgId
  ) {
    return {
      ...selection,
      staleReason:
        "This reference image does not belong to the active workspace. Remove it before generating.",
    };
  }
  if (freshRaw.id !== selection.id) {
    return {
      ...selection,
      staleReason:
        "Reference image response mismatched. Remove or reselect it.",
    };
  }
  if (freshRaw.archivedAt !== undefined && freshRaw.archivedAt !== null) {
    return {
      ...selection,
      staleReason:
        "This reference image was archived and can no longer be used. Remove or reselect another image.",
    };
  }
  if (freshRaw.kind !== "IMAGE") {
    return {
      ...selection,
      staleReason:
        "This asset is no longer an eligible image source. Remove it before generating.",
    };
  }
  if (
    typeof freshRaw.bytes !== "number" ||
    !Number.isFinite(freshRaw.bytes) ||
    freshRaw.bytes <= 0 ||
    freshRaw.bytes > MAX_SOURCE_IMAGE_BYTES
  ) {
    return {
      ...selection,
      staleReason:
        "This reference image exceeds the 8 MiB limit or is invalid. Remove it before generating.",
    };
  }
  return {
    id: selection.id,
    name: typeof freshRaw.name === "string" ? freshRaw.name : selection.name,
    bytes: freshRaw.bytes,
    staleReason: null,
  };
}

export function reconcileTargetSelection(
  selection: MediaPickerTargetSelection,
  freshRaw: unknown,
  expectedOrgId: string,
): MediaPickerTargetSelection {
  const item =
    isPlainObject(freshRaw) && isPlainObject(freshRaw.item)
      ? freshRaw.item
      : freshRaw;
  if (!isPlainObject(item) || item.id !== selection.contentId) {
    return {
      ...selection,
      staleReason:
        "Target content could not be verified. Clear or reselect it before generating.",
    };
  }
  if (
    item.organizationId !== undefined &&
    item.organizationId !== expectedOrgId
  ) {
    return {
      ...selection,
      staleReason:
        "Target content does not belong to the active workspace. Clear or reselect it.",
    };
  }
  if (item.status === "ARCHIVED") {
    return {
      ...selection,
      staleReason:
        "Target content was archived. Clear or choose another draft before generating.",
    };
  }
  if (hasDuplicateSceneIds(item.scenes)) {
    return {
      ...selection,
      staleReason: DUPLICATE_TARGET_SCENES,
      latestRevision: null,
      latestScenePresent: false,
    };
  }
  if (
    typeof item.revision !== "number" ||
    !Number.isInteger(item.revision) ||
    item.revision !== selection.revision
  ) {
    const scenes = Array.isArray(item.scenes) ? item.scenes : [];
    const latestRevision =
      typeof item.revision === "number" &&
      Number.isInteger(item.revision) &&
      item.revision >= 1
        ? item.revision
        : null;
    const latestScenePresent =
      Boolean(latestRevision) &&
      (!selection.sceneId ||
        scenes.some((s) => isPlainObject(s) && s.id === selection.sceneId));
    return {
      ...selection,
      staleReason: `Target content updated to revision ${String(item.revision ?? "unknown")} (was revision ${selection.revision}). Reselect the target scene to confirm the latest revision.`,
      latestRevision,
      latestScenePresent,
    };
  }
  const scenes = Array.isArray(item.scenes) ? item.scenes : [];
  if (
    selection.sceneId &&
    !scenes.some((s) => isPlainObject(s) && s.id === selection.sceneId)
  ) {
    return {
      ...selection,
      staleReason:
        "The selected scene was removed from this draft. Reselect a current scene or clear the target.",
      latestRevision: null,
      latestScenePresent: false,
    };
  }
  return {
    ...selection,
    title: typeof item.title === "string" ? item.title : selection.title,
    staleReason: null,
    latestRevision: null,
    latestScenePresent: false,
  };
}

export function reconcileTargetAfterSelfAttach(params: {
  currentSelection: MediaPickerTargetSelection;
  attachTargetContentId: string;
  attachExpectedPriorRevision: number;
  attachResult: unknown;
  freshRaw: unknown;
  expectedOrgId: string;
}): { updated: boolean; selection: MediaPickerTargetSelection } {
  const {
    currentSelection,
    attachTargetContentId,
    attachExpectedPriorRevision,
    attachResult,
    freshRaw,
    expectedOrgId,
  } = params;
  if (!isPlainObject(attachResult)) {
    return { updated: false, selection: currentSelection };
  }
  if (attachResult.alreadyAttached !== false) {
    return { updated: false, selection: currentSelection };
  }
  if (attachResult.contentId !== attachTargetContentId) {
    return { updated: false, selection: currentSelection };
  }
  if (
    currentSelection.contentId !== attachTargetContentId ||
    currentSelection.revision !== attachExpectedPriorRevision
  ) {
    return { updated: false, selection: currentSelection };
  }
  if (
    typeof attachResult.revision !== "number" ||
    !Number.isInteger(attachResult.revision) ||
    attachResult.revision !== attachExpectedPriorRevision + 1
  ) {
    return { updated: false, selection: currentSelection };
  }

  const item =
    isPlainObject(freshRaw) && isPlainObject(freshRaw.item)
      ? freshRaw.item
      : freshRaw;
  if (!isPlainObject(item) || item.id !== attachTargetContentId) {
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason:
          "Target content could not be verified after attachment. Clear or reselect it before generating.",
      },
    };
  }
  if (
    item.organizationId !== undefined &&
    item.organizationId !== expectedOrgId
  ) {
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason:
          "Target content does not belong to the active workspace. Clear or reselect it.",
      },
    };
  }
  if (item.status === "ARCHIVED") {
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason:
          "Target content was archived. Clear or choose another draft before generating.",
      },
    };
  }
  if (hasDuplicateSceneIds(item.scenes)) {
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason: DUPLICATE_TARGET_SCENES,
        latestRevision: null,
        latestScenePresent: false,
      },
    };
  }
  if (
    typeof item.revision !== "number" ||
    !Number.isInteger(item.revision) ||
    item.revision !== attachResult.revision
  ) {
    const scenes = Array.isArray(item.scenes) ? item.scenes : [];
    const latestRevision =
      typeof item.revision === "number" &&
      Number.isInteger(item.revision) &&
      item.revision >= 1
        ? item.revision
        : null;
    const latestScenePresent =
      Boolean(latestRevision) &&
      (!currentSelection.sceneId ||
        scenes.some(
          (s) => isPlainObject(s) && s.id === currentSelection.sceneId,
        ));
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason: `Target content updated to revision ${String(item.revision ?? "unknown")} (was revision ${currentSelection.revision}). Reselect the target scene to confirm the latest revision.`,
        latestRevision,
        latestScenePresent,
      },
    };
  }
  const scenes = Array.isArray(item.scenes) ? item.scenes : [];
  if (
    currentSelection.sceneId &&
    !scenes.some((s) => isPlainObject(s) && s.id === currentSelection.sceneId)
  ) {
    return {
      updated: false,
      selection: {
        ...currentSelection,
        staleReason:
          "The selected scene was removed from this draft. Reselect a current scene or clear the target.",
        latestRevision: null,
        latestScenePresent: false,
      },
    };
  }

  return {
    updated: true,
    selection: {
      ...currentSelection,
      title:
        typeof item.title === "string" ? item.title : currentSelection.title,
      revision: item.revision,
      staleReason: null,
      latestRevision: null,
      latestScenePresent: false,
    },
  };
}

export function extractReusablePromptJob(
  job: unknown,
): { kind: "image" | "video" | "voice"; prompt: string } | null {
  if (!isPlainObject(job)) return null;
  if (job.state !== "FAILED" && job.state !== "CANCELED") return null;
  if (!isPlainObject(job.request)) return null;
  const kind = job.request.kind;
  if (kind !== "image" && kind !== "video" && kind !== "voice") return null;
  const prompt = job.request.prompt;
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 4000) {
    return null;
  }
  return { kind, prompt };
}

export function formatPickerBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function moveItem<T>(items: T[], index: number, delta: -1 | 1): T[] {
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= items.length) return items;
  const copy = [...items];
  const [moved] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, moved);
  return copy;
}
