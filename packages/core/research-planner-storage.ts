export interface SearchPlannerDraftFields {
  targetQuery: string;
  seoTitle: string;
  metaDescription: string;
  answerOutline: string;
  selectedFaqIds: string[];
  manualBoundaryConfirmed: boolean;
  seedProvenanceNote: string;
}

export interface SearchPlannerWorkspaceState {
  draft: SearchPlannerDraftFields;
  saved: SearchPlannerDraftFields;
  savedAt: string | null;
}

export interface StoredPlannerDraftV2 {
  version: 2;
  workspaceId: string;
  userId: string;
  saved: SearchPlannerDraftFields;
  savedAt: string | null;
}

export interface PlannerStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const EMPTY_SEARCH_PLANNER_DRAFT: SearchPlannerDraftFields = {
  targetQuery: "",
  seoTitle: "",
  metaDescription: "",
  answerOutline: "",
  selectedFaqIds: [],
  manualBoundaryConfirmed: false,
  seedProvenanceNote: "",
};

export function createInitialPlannerState(): SearchPlannerWorkspaceState {
  return {
    draft: { ...EMPTY_SEARCH_PLANNER_DRAFT, selectedFaqIds: [] },
    saved: { ...EMPTY_SEARCH_PLANNER_DRAFT, selectedFaqIds: [] },
    savedAt: null,
  };
}

export function isPlannerDraftDirty(
  state: SearchPlannerWorkspaceState | undefined,
): boolean {
  if (!state) return false;
  return JSON.stringify(state.draft) !== JSON.stringify(state.saved);
}

export function extractWorkspaceIdFromBase(base: string): string | null {
  const match = base.match(/\/workspaces\/([^/?#]+)/);
  return match?.[1] ? match[1] : null;
}

export function plannerScopeKey(
  base: string,
  userId: string | null | undefined,
): string | null {
  const workspaceId = extractWorkspaceIdFromBase(base);
  if (!workspaceId || !userId) return null;
  return `${workspaceId}::${userId}`;
}

export function plannerStorageKeyForScope(
  base: string,
  userId: string | null | undefined,
): string | null {
  const workspaceId = extractWorkspaceIdFromBase(base);
  if (!workspaceId || !userId) return null;
  return `mos.research.searchPlannerDraft.v2.${encodeURIComponent(workspaceId)}.${encodeURIComponent(userId)}`;
}

function sanitizeDraftFields(
  raw: Partial<SearchPlannerDraftFields> | null | undefined,
): SearchPlannerDraftFields {
  return {
    targetQuery: typeof raw?.targetQuery === "string" ? raw.targetQuery : "",
    seoTitle: typeof raw?.seoTitle === "string" ? raw.seoTitle : "",
    metaDescription:
      typeof raw?.metaDescription === "string" ? raw.metaDescription : "",
    answerOutline:
      typeof raw?.answerOutline === "string" ? raw.answerOutline : "",
    selectedFaqIds: Array.isArray(raw?.selectedFaqIds)
      ? raw.selectedFaqIds.filter((id): id is string => typeof id === "string")
      : [],
    manualBoundaryConfirmed: Boolean(raw?.manualBoundaryConfirmed),
    seedProvenanceNote:
      typeof raw?.seedProvenanceNote === "string" ? raw.seedProvenanceNote : "",
  };
}

function defaultBrowserStorage(): PlannerStorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Loads ONLY v2 workspace+user-scoped drafts whose stored identifiers strictly
 * match the verified session user and workspace. Legacy v1 unscoped keys are
 * intentionally ignored so prior drafts are never auto-assigned to another user.
 */
export function loadSavedPlannerStateFromStorage(
  base: string,
  userId: string | null | undefined,
  storage: PlannerStorageLike | null = defaultBrowserStorage(),
): SearchPlannerWorkspaceState {
  const initial = createInitialPlannerState();
  if (!storage) return initial;
  const workspaceId = extractWorkspaceIdFromBase(base);
  const storageKey = plannerStorageKeyForScope(base, userId);
  if (!workspaceId || !userId || !storageKey) return initial;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return initial;
    const parsed = JSON.parse(raw) as Partial<StoredPlannerDraftV2> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== 2 ||
      parsed.workspaceId !== workspaceId ||
      parsed.userId !== userId ||
      !parsed.saved ||
      typeof parsed.saved !== "object" ||
      Array.isArray(parsed.saved)
    ) {
      return initial;
    }
    const saved = sanitizeDraftFields(parsed.saved);
    return {
      draft: { ...saved, selectedFaqIds: [...saved.selectedFaqIds] },
      saved,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
    };
  } catch {
    return initial;
  }
}

export function savePlannerDraftToStorage(
  base: string,
  userId: string | null | undefined,
  draft: SearchPlannerDraftFields,
  savedAt: string,
  storage: PlannerStorageLike | null = defaultBrowserStorage(),
): boolean {
  if (!storage) return false;
  const workspaceId = extractWorkspaceIdFromBase(base);
  const storageKey = plannerStorageKeyForScope(base, userId);
  if (!workspaceId || !userId || !storageKey) return false;
  const payload: StoredPlannerDraftV2 = {
    version: 2,
    workspaceId,
    userId,
    saved: sanitizeDraftFields(draft),
    savedAt,
  };
  try {
    storage.setItem(storageKey, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function removePlannerDraftFromStorage(
  base: string,
  userId: string | null | undefined,
  storage: PlannerStorageLike | null = defaultBrowserStorage(),
): void {
  if (!storage) return;
  const storageKey = plannerStorageKeyForScope(base, userId);
  if (!storageKey) return;
  try {
    storage.removeItem(storageKey);
  } catch {}
}
