import { stableJson } from "../../../packages/core/requests";
import {
  FORBIDDEN_GENERATION_KEYS,
  MEDIA_HISTORY_DEFAULT_TAKE,
  isMediaGenerationKind,
  isMediaGenerationState,
  isPlainObject,
  type MediaGenerationKindFilter,
  type MediaGenerationStateFilter,
} from "../../../packages/core/generated-media-history";

export interface MediaHistoryFilters {
  state: MediaGenerationStateFilter | "";
  kind: MediaGenerationKindFilter | "";
}

export interface ValidatedMediaHistoryPage<T extends Record<string, any>> {
  organizationId: string;
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number | null;
  appliedFilters: {
    state: MediaGenerationStateFilter | null;
    kind: MediaGenerationKindFilter | null;
  };
}

export const EMPTY_MEDIA_HISTORY_FILTERS: MediaHistoryFilters = {
  state: "",
  kind: "",
};

export function buildMediaHistoryScopeKey(
  base: string,
  filters: MediaHistoryFilters,
): string {
  return JSON.stringify([base, filters.state, filters.kind]);
}

export function buildMediaHistoryQuery(params: {
  filters: MediaHistoryFilters;
  cursor?: string | null;
  take?: number;
}): string {
  const query = new URLSearchParams();
  query.set("take", String(params.take ?? MEDIA_HISTORY_DEFAULT_TAKE));
  if (params.filters.state) query.set("state", params.filters.state);
  if (params.filters.kind) query.set("kind", params.filters.kind);
  if (params.cursor) query.set("cursor", params.cursor);
  return `?${query.toString()}`;
}

export function orgIdFromBase(base: string): string {
  return base.startsWith("/workspaces/")
    ? base.slice("/workspaces/".length)
    : base;
}

function hasForbiddenGenerationKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasForbiddenGenerationKey);
  if (!isPlainObject(value)) return false;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_GENERATION_KEYS.has(k)) return true;
    if (hasForbiddenGenerationKey(v)) return true;
  }
  return false;
}

export class MediaHistoryClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaHistoryClientError";
  }
}

export function matchesMediaAttachment(
  raw: unknown,
  organizationId: string,
  generationId: string,
  contentId: string | null,
  revision: number | null,
) {
  return (
    isPlainObject(raw) &&
    raw.organizationId === organizationId &&
    raw.generationId === generationId &&
    !!contentId &&
    raw.contentId === contentId &&
    revision !== null &&
    revision > 0 &&
    Number.isSafeInteger(revision + 1) &&
    raw.revision === revision + 1 &&
    typeof raw.alreadyAttached === "boolean"
  );
}

export function mediaCancellationOutcome(
  raw: unknown,
  organizationId: string,
  generationId: string,
) {
  if (
    !isPlainObject(raw) ||
    raw.organizationId !== organizationId ||
    raw.id !== generationId ||
    !isMediaGenerationState(raw.state)
  )
    return null;
  switch (raw.state) {
    case "SUCCEEDED":
    case "FAILED":
    case "UNKNOWN":
      return raw.state;
    case "QUEUED":
      return null;
    default:
      if (
        typeof raw.cancellationRequestedAt !== "string" ||
        !Number.isFinite(Date.parse(raw.cancellationRequestedAt))
      )
        return null;
      return raw.state === "CANCELED" ? "CANCELED" : "REQUESTED";
  }
}

// A request-key replay may return a job that has already finished.
export function confirmedGenerationState(
  raw: unknown,
  organizationId: string,
  requestKey: string,
  request: { model: string; prompt: string; rightsNote: string },
  maxCredits: number,
): MediaGenerationStateFilter | null {
  if (
    !isPlainObject(raw) ||
    typeof raw.id !== "string" ||
    !raw.id.trim() ||
    raw.organizationId !== organizationId ||
    raw.requestKey !== requestKey ||
    !isMediaGenerationState(raw.state) ||
    typeof raw.quotedCredits !== "number" ||
    !Number.isSafeInteger(raw.quotedCredits) ||
    raw.quotedCredits < 0 ||
    raw.quotedCredits > maxCredits ||
    !isPlainObject(raw.request)
  )
    return null;
  // Match the API's trimmed fields and defaults after JSONB reorders keys.
  const expected = {
    sourceAssetIds: [],
    options: {},
    ...request,
    model: request.model.trim(),
    prompt: request.prompt.trim(),
    rightsNote: request.rightsNote.trim(),
  };
  return stableJson(raw.request) === stableJson(expected) ? raw.state : null;
}

export function validateMediaHistoryPage<T extends Record<string, any>>(
  raw: unknown,
  expectedOrgId: string,
  expectedFilters: MediaHistoryFilters,
  requestedCursor: string | null = null,
): ValidatedMediaHistoryPage<T> {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
    throw new MediaHistoryClientError(
      "Could not load media generations. Please try again.",
    );
  }
  // Only the original unfiltered, unpaged response has no request metadata.
  const legacy =
    Object.keys(raw).length === 1 &&
    requestedCursor === null &&
    !expectedFilters.state &&
    !expectedFilters.kind;
  if (!legacy && raw.organizationId !== expectedOrgId) {
    throw new MediaHistoryClientError(
      "Unexpected workspace response. Refresh generations.",
    );
  }
  if (
    !legacy &&
    (!isPlainObject(raw.appliedFilters) ||
      raw.appliedFilters.state !== (expectedFilters.state || null) ||
      raw.appliedFilters.kind !== (expectedFilters.kind || null))
  ) {
    throw new MediaHistoryClientError(
      "Generation history filters changed. Refresh generations.",
    );
  }
  if (hasForbiddenGenerationKey(raw)) {
    throw new MediaHistoryClientError(
      "Unexpected private generation field. Refresh generations.",
    );
  }

  const seen = new Set<string>();
  for (const item of raw.items) {
    if (!isPlainObject(item)) {
      throw new MediaHistoryClientError(
        "Malformed generation record received.",
      );
    }
    if (typeof item.id !== "string" || !item.id.trim()) {
      throw new MediaHistoryClientError(
        "Malformed generation record received.",
      );
    }
    if (seen.has(item.id)) {
      throw new MediaHistoryClientError(
        "Duplicate generation record received.",
      );
    }
    seen.add(item.id);
    if (
      (!legacy || item.organizationId !== undefined) &&
      item.organizationId !== expectedOrgId
    ) {
      throw new MediaHistoryClientError(
        "Unexpected workspace response. Refresh generations.",
      );
    }
    if (!isMediaGenerationState(item.state)) {
      throw new MediaHistoryClientError(
        "Unsupported generation status received.",
      );
    }
    if (
      !isPlainObject(item.request) ||
      !isMediaGenerationKind(item.request.kind) ||
      typeof item.request.prompt !== "string"
    ) {
      throw new MediaHistoryClientError(
        "Malformed generation request details received.",
      );
    }
    if (
      typeof item.createdAt !== "string" ||
      !Number.isFinite(Date.parse(item.createdAt))
    ) {
      throw new MediaHistoryClientError(
        "Malformed generation timestamp received.",
      );
    }
    if (expectedFilters.state && item.state !== expectedFilters.state) {
      throw new MediaHistoryClientError(
        "Generation record does not match active status filter.",
      );
    }
    if (expectedFilters.kind && item.request.kind !== expectedFilters.kind) {
      throw new MediaHistoryClientError(
        "Generation record does not match active type filter.",
      );
    }
  }

  if (legacy)
    return {
      organizationId: expectedOrgId,
      items: raw.items as T[],
      nextCursor: null,
      hasMore: false,
      totalCount: null,
      appliedFilters: { state: null, kind: null },
    };
  const take = MEDIA_HISTORY_DEFAULT_TAKE;
  if (
    !isPlainObject(raw.appliedPage) ||
    raw.appliedPage.take !== take ||
    raw.appliedPage.skip !== 0 ||
    raw.appliedPage.cursor !== requestedCursor
  ) {
    throw new MediaHistoryClientError(
      "Generation history page changed. Retry or refresh generations.",
    );
  }
  const { nextCursor, hasMore, totalCount } = raw;
  if (
    (nextCursor !== null && typeof nextCursor !== "string") ||
    typeof totalCount !== "number" ||
    !Number.isSafeInteger(totalCount) ||
    totalCount < raw.items.length ||
    raw.items.length > take ||
    typeof hasMore !== "boolean" ||
    (hasMore
      ? typeof nextCursor !== "string" ||
        !nextCursor.trim() ||
        nextCursor === requestedCursor ||
        raw.items.length !== take ||
        totalCount <= take
      : nextCursor !== null) ||
    (requestedCursor === null &&
      (raw.items.length !== Math.min(take, totalCount) ||
        hasMore !== totalCount > take))
  ) {
    throw new MediaHistoryClientError(
      "Invalid generation pagination metadata.",
    );
  }
  return {
    organizationId: expectedOrgId,
    items: raw.items as T[],
    nextCursor,
    hasMore,
    totalCount,
    appliedFilters: {
      state: expectedFilters.state || null,
      kind: expectedFilters.kind || null,
    },
  };
}

export function mergeMediaHeadPage<T extends Record<string, any>>(
  existing: T[],
  headItems: T[],
  filters: MediaHistoryFilters,
): T[] {
  const byId = new Map<string, T>();
  const orderedIds: string[] = [];
  for (const item of headItems) {
    byId.set(item.id, item);
    orderedIds.push(item.id);
  }
  for (const item of existing) {
    if (byId.has(item.id)) continue;
    // Drop existing rows only if they no longer match active filters isn't possible here since headItems only contains first page.
    if (filters.state && item.state !== filters.state) continue;
    if (filters.kind && item.request?.kind !== filters.kind) continue;
    byId.set(item.id, item);
    orderedIds.push(item.id);
  }
  return orderedIds.map((id) => byId.get(id)!);
}

export function appendMediaOlderPage<T extends Record<string, any>>(
  existing: T[],
  olderItems: T[],
): T[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of olderItems) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function jobMatchesHistoryFilters(
  job: { state?: string; kind?: string },
  filters: MediaHistoryFilters,
): boolean {
  if (filters.state && job.state !== filters.state) return false;
  if (filters.kind && job.kind !== filters.kind) return false;
  return true;
}

export function formatMediaStateLabel(state: string): string {
  switch (state) {
    case "QUEUED":
      return "Queued";
    case "SUBMITTING":
      return "Sending to provider";
    case "PENDING":
      return "Generating";
    case "OUTPUT_READY":
      return "Checking media";
    case "SUCCEEDED":
      return "Ready";
    case "CANCELED":
      return "Canceled before submission";
    case "FAILED":
      return "Failed — check cost review";
    case "UNKNOWN":
      return "Outcome unknown — needs review";
    default:
      return state;
  }
}
