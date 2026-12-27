export const DEFAULT_MAX_HISTORY_ENTRIES = 100;
export const DEFAULT_COALESCE_WINDOW_MS = 800;

export type HistorySnapshot<T> = {
  draft: T;
  selectedSceneId: string | null;
  label: string;
  coalesceKey: string | null;
  timestamp: number;
};

export type EditorHistoryState<T> = {
  scopeKey: string;
  past: HistorySnapshot<T>[];
  present: HistorySnapshot<T>;
  future: HistorySnapshot<T>[];
  savedSignature: string;
  maxEntries: number;
};

function cloneValue<T>(value: T): T {
  // Handle NaN safely without collapsing NaN to null during history snapshots
  // (JSON.stringify turns NaN into null, which would corrupt blank-draft validation).
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = cloneValue(v);
  }
  return out as T;
}

/**
 * Deterministic signature that preserves NaN distinctly from null so blank
 * numeric fields remain accurately dirty and distinguishable from saved values.
 */
export function draftSignature(value: unknown): string {
  if (typeof value === "number") {
    if (Number.isNaN(value)) return '"__NAN__"';
    if (!Number.isFinite(value)) return value > 0 ? '"__INF__"' : '"__NINF__"';
    return JSON.stringify(value);
  }
  if (value === null || value === undefined || typeof value !== "object") {
    return value === undefined ? "undefined" : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => draftSignature(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${draftSignature(v)}`).join(",")}}`;
}

export function createEditorHistory<T>(options: {
  scopeKey: string;
  initialDraft: T;
  selectedSceneId?: string | null;
  maxEntries?: number;
  now?: number;
  isNewUnsaved?: boolean;
}): EditorHistoryState<T> {
  const present: HistorySnapshot<T> = {
    draft: cloneValue(options.initialDraft),
    selectedSceneId: options.selectedSceneId ?? null,
    label: "Initial state",
    coalesceKey: null,
    timestamp: options.now ?? Date.now(),
  };
  return {
    scopeKey: options.scopeKey,
    past: [],
    present,
    future: [],
    savedSignature: options.isNewUnsaved
      ? "__UNSAVED_NEW__"
      : draftSignature(present.draft),
    maxEntries: Math.max(1, options.maxEntries ?? DEFAULT_MAX_HISTORY_ENTRIES),
  };
}

export function isHistoryDirty<T>(state: EditorHistoryState<T>): boolean {
  return draftSignature(state.present.draft) !== state.savedSignature;
}

export function canUndo<T>(state: EditorHistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: EditorHistoryState<T>): boolean {
  return state.future.length > 0;
}

/**
 * Records a reversible draft mutation. Invalidates redo branch on every new edit.
 * Coalesces rapid typing/drag gestures sharing a non-null coalesceKey within the window.
 * Never triggers API calls, renders, charges, uploads, or approvals.
 */
export function recordHistoryEdit<T>(
  state: EditorHistoryState<T>,
  nextDraft: T,
  meta: {
    selectedSceneId?: string | null;
    label?: string;
    coalesceKey?: string | null;
    coalesceWindowMs?: number;
    now?: number;
    forceNewEntry?: boolean;
  } = {},
): EditorHistoryState<T> {
  const now = meta.now ?? Date.now();
  const nextSig = draftSignature(nextDraft);
  const currentSig = draftSignature(state.present.draft);
  const nextSelection =
    meta.selectedSceneId !== undefined
      ? meta.selectedSceneId
      : state.present.selectedSceneId;
  if (nextSig === currentSig) {
    if (nextSelection === state.present.selectedSceneId) return state;
    return {
      ...state,
      present: { ...state.present, selectedSceneId: nextSelection },
    };
  }
  const windowMs = meta.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS;
  const shouldCoalesce =
    !meta.forceNewEntry &&
    Boolean(meta.coalesceKey) &&
    state.present.coalesceKey === meta.coalesceKey &&
    now - state.present.timestamp <= windowMs &&
    state.past.length > 0;

  const nextPresent: HistorySnapshot<T> = {
    draft: cloneValue(nextDraft),
    selectedSceneId: nextSelection,
    label: meta.label ?? "Edit draft",
    coalesceKey: meta.coalesceKey ?? null,
    timestamp: now,
  };

  if (shouldCoalesce) {
    return {
      ...state,
      present: nextPresent,
      future: [],
    };
  }
  const past = [...state.past, state.present];
  const trimmedPast =
    past.length > state.maxEntries
      ? past.slice(past.length - state.maxEntries)
      : past;
  return {
    ...state,
    past: trimmedPast,
    present: nextPresent,
    future: [],
  };
}

export function undoHistory<T>(
  state: EditorHistoryState<T>,
): EditorHistoryState<T> {
  if (!state.past.length) return state;
  const previous = state.past[state.past.length - 1]!;
  return {
    ...state,
    past: state.past.slice(0, -1),
    present: {
      ...cloneValue(previous),
      coalesceKey: null,
    },
    future: [{ ...state.present, coalesceKey: null }, ...state.future],
  };
}

export function redoHistory<T>(
  state: EditorHistoryState<T>,
): EditorHistoryState<T> {
  if (!state.future.length) return state;
  const next = state.future[0]!;
  return {
    ...state,
    past: [...state.past, { ...state.present, coalesceKey: null }].slice(
      -state.maxEntries,
    ),
    present: {
      ...cloneValue(next),
      coalesceKey: null,
    },
    future: state.future.slice(1),
  };
}

/**
 * Updates the confirmed saved signature after a server save succeeds without
 * discarding undo history — so undoing after a save returns to the pre-save
 * draft and correctly marks dirty=true again.
 */
export function markHistorySaved<T>(
  state: EditorHistoryState<T>,
  savedDraft: T,
): EditorHistoryState<T> {
  return {
    ...state,
    savedSignature: draftSignature(savedDraft),
  };
}
