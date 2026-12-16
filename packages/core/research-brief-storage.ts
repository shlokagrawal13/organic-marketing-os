import { scrubPersonalDetails } from "./research-audience-community";

export const BRIEF_DRAFT_FORMATS = [
  "ARTICLE",
  "VIDEO",
  "THREAD",
  "NEWSLETTER",
  "LANDING_PAGE",
  "CAROUSEL",
] as const;

export type ResearchBriefFormat = (typeof BRIEF_DRAFT_FORMATS)[number];

export interface ResearchBriefDraftState {
  topic: string;
  format: ResearchBriefFormat;
  targetAudience: string;
  goal: string;
  market: string;
  language: string;
  keyAngle: string;
  callToAction: string;
  selectedSourceIds: string[];
}

export const EMPTY_RESEARCH_BRIEF_DRAFT: ResearchBriefDraftState = {
  topic: "",
  format: "ARTICLE",
  targetAudience: "",
  goal: "",
  market: "",
  language: "",
  keyAngle: "",
  callToAction: "",
  selectedSourceIds: [],
};

const BRIEF_DRAFT_KEY_PREFIX = "mos.research.contentBriefDraft.v2.";
const MAX_STORED_BRIEF_SOURCES = 12;

export function createInitialBriefDraftState(): ResearchBriefDraftState {
  return {
    ...EMPTY_RESEARCH_BRIEF_DRAFT,
    selectedSourceIds: [],
  };
}

export function briefWorkspaceIdFromBase(base: string): string {
  const match = /^\/workspaces\/([^/]+)$/.exec(base);
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

export function normalizeBriefUserId(
  userId: string | null | undefined,
): string {
  return typeof userId === "string" ? userId.trim() : "";
}

export function briefDraftScopeKey(
  base: string,
  userId: string | null | undefined,
): string | null {
  const workspaceId = briefWorkspaceIdFromBase(base);
  const uid = normalizeBriefUserId(userId);
  if (!workspaceId || !uid) return null;
  return `${workspaceId}::${uid}`;
}

export function briefDraftStorageKeyForScope(
  base: string,
  userId: string | null | undefined,
): string | null {
  const workspaceId = briefWorkspaceIdFromBase(base);
  const uid = normalizeBriefUserId(userId);
  if (!workspaceId || !uid) return null;
  return `${BRIEF_DRAFT_KEY_PREFIX}${encodeURIComponent(workspaceId)}.${encodeURIComponent(uid)}`;
}

export function sanitizeBriefDraftForState(
  raw: unknown,
): ResearchBriefDraftState {
  if (!raw || typeof raw !== "object") {
    return createInitialBriefDraftState();
  }
  const obj = raw as Record<string, unknown>;
  const cleanStr = (val: unknown, maxLen: number) =>
    typeof val === "string"
      ? scrubPersonalDetails(val).cleaned.slice(0, maxLen)
      : "";
  const formatRaw =
    typeof obj.format === "string" ? obj.format.toUpperCase() : "ARTICLE";
  const format: ResearchBriefFormat = (
    BRIEF_DRAFT_FORMATS as readonly string[]
  ).includes(formatRaw)
    ? (formatRaw as ResearchBriefFormat)
    : "ARTICLE";

  const seen = new Set<string>();
  const selectedSourceIds: string[] = [];
  if (Array.isArray(obj.selectedSourceIds)) {
    for (const id of obj.selectedSourceIds) {
      if (
        typeof id === "string" &&
        /^[0-9a-f-]{36}$/i.test(id) &&
        !seen.has(id)
      ) {
        seen.add(id);
        selectedSourceIds.push(id);
        if (selectedSourceIds.length >= MAX_STORED_BRIEF_SOURCES) break;
      }
    }
  }

  return {
    topic: cleanStr(obj.topic, 160),
    format,
    targetAudience: cleanStr(obj.targetAudience, 200),
    goal: cleanStr(obj.goal, 300),
    market: cleanStr(obj.market, 100),
    language: cleanStr(obj.language, 80),
    keyAngle: cleanStr(obj.keyAngle, 500),
    callToAction: cleanStr(obj.callToAction, 200),
    selectedSourceIds,
  };
}

export function isBriefDraftDirty(state: ResearchBriefDraftState): boolean {
  return Boolean(
    state.topic.trim() ||
    state.format !== "ARTICLE" ||
    state.targetAudience.trim() ||
    state.goal.trim() ||
    state.market.trim() ||
    state.language.trim() ||
    state.keyAngle.trim() ||
    state.callToAction.trim() ||
    state.selectedSourceIds.length > 0,
  );
}

export interface BriefDraftEnvelopeV2 {
  version: 2;
  workspaceId: string;
  userId: string;
  draft: ResearchBriefDraftState;
  savedAt: string;
}

export interface MinimalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function parseBriefDraftEnvelopeForScope(
  rawJson: string | null,
  base: string,
  userId: string | null | undefined,
): ResearchBriefDraftState | null {
  if (!rawJson) return null;
  const workspaceId = briefWorkspaceIdFromBase(base);
  const uid = normalizeBriefUserId(userId);
  if (!workspaceId || !uid) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<BriefDraftEnvelopeV2> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== 2 ||
      parsed.workspaceId !== workspaceId ||
      parsed.userId !== uid ||
      !parsed.draft
    ) {
      return null;
    }
    return sanitizeBriefDraftForState(parsed.draft);
  } catch {
    return null;
  }
}

export function readBriefDraftFromStorage(
  storage: MinimalStorageLike | null | undefined,
  base: string,
  userId: string | null | undefined,
): ResearchBriefDraftState {
  const key = briefDraftStorageKeyForScope(base, userId);
  if (!key || !storage) return createInitialBriefDraftState();
  try {
    const parsed = parseBriefDraftEnvelopeForScope(
      storage.getItem(key),
      base,
      userId,
    );
    return parsed ?? createInitialBriefDraftState();
  } catch {
    return createInitialBriefDraftState();
  }
}

export function writeBriefDraftToStorage(
  storage: MinimalStorageLike | null | undefined,
  base: string,
  userId: string | null | undefined,
  draft: ResearchBriefDraftState,
  now = new Date(),
): boolean {
  const workspaceId = briefWorkspaceIdFromBase(base);
  const uid = normalizeBriefUserId(userId);
  const key = briefDraftStorageKeyForScope(base, uid);
  if (!storage || !key || !workspaceId || !uid) return false;
  try {
    if (!isBriefDraftDirty(draft)) {
      storage.removeItem(key);
      return true;
    }
    const envelope: BriefDraftEnvelopeV2 = {
      version: 2,
      workspaceId,
      userId: uid,
      draft: sanitizeBriefDraftForState(draft),
      savedAt: now.toISOString(),
    };
    storage.setItem(key, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function deleteBriefDraftFromStorage(
  storage: MinimalStorageLike | null | undefined,
  base: string,
  userId: string | null | undefined,
): void {
  const key = briefDraftStorageKeyForScope(base, userId);
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {}
}
