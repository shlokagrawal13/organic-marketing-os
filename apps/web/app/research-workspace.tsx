"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BookOpen, ExternalLink, Plus } from "lucide-react";
import { api } from "./api-client";
import { createWriteTracker } from "./workspace-switch-guards";
import {
  parseResearchInsight,
  ResearchInsight,
  seasonalWindowElapsed,
} from "../../../packages/core/research-insight";
import {
  DEFAULT_RESEARCH_EXPLORER_TAKE,
  EMPTY_RESEARCH_EXPLORER_FILTERS,
  buildExplorerScopeKey,
  buildResearchExplorerQueryString,
  hasActiveExplorerFilters,
  validateExplorerDateRange,
  type ResearchCategory,
  type ResearchExplorerFilters,
  type ResearchExplorerResponse,
  type ResearchTemporalScope,
} from "../../../packages/core/research-explorer";
import { ResearchInsightEditor, ResearchInsightView } from "./research-insight";
import {
  ResearchExplorerFiltersForm,
  ResearchReadOnlyPreviewCard,
  type ResearchRecordViewModel,
} from "./research-explorer-filters";
import { isAbortError } from "./research-intelligence-shared";
import { ResearchAudienceCommunityQa } from "./research-audience-community";
import {
  ResearchContentBriefs,
  loadSavedBriefDraftFromStorage,
  removeBriefDraftFromStorage,
} from "./research-briefs";
import {
  briefDraftScopeKey,
  briefDraftStorageKeyForScope,
  createInitialBriefDraftState,
  isBriefDraftDirty,
  type ResearchBriefDraftState,
} from "../../../packages/core/research-brief-storage";
import { ResearchCitations } from "./research-citations";
import { ResearchCompetitorComparison } from "./research-competitor-comparison";
import { ResearchQualityAssessment } from "./research-quality";
import { ResearchReporting } from "./research-reporting";
import { ResearchSeasonalOpportunities } from "./research-seasonal-opportunities";
import {
  ResearchSearchPlanner,
  createInitialPlannerState,
  isPlannerDraftDirty,
  loadSavedPlannerStateFromStorage,
  plannerScopeKey,
  plannerStorageKeyForScope,
  removePlannerDraftFromStorage,
  type SearchPlannerWorkspaceState,
} from "./research-search-planner";
import { ResearchStrategyInsights } from "./research-strategy-insights";
import { ResearchTrendReview } from "./research-trend-review";
import styles from "./research-intelligence.module.css";

type ResearchWorkspaceView =
  | "EXPLORER"
  | "TRENDS"
  | "COMPETITORS"
  | "SEARCH_PLANNER"
  | "AUDIENCE_COMMUNITY"
  | "QUALITY"
  | "CITATIONS"
  | "BRIEFS"
  | "STRATEGY_INSIGHTS"
  | "REPORTING"
  | "SEASONAL_OPPORTUNITIES";

type ResearchRecord = ResearchRecordViewModel;
type Draft = {
  title: string;
  category: ResearchCategory;
  temporalScope: ResearchTemporalScope;
  summary: string;
  sourceUrl: string;
  sourceLabel: string;
  observedAt: string;
  market: string;
  language: string;
  authorizedSource: boolean;
  insight: ResearchInsight | null;
};
const categories: ResearchCategory[] = [
  "INDUSTRY",
  "AUDIENCE",
  "COMPETITOR",
  "SEARCH",
  "SEASONAL",
  "COMMUNITY",
];
const scopes: ResearchTemporalScope[] = [
  "CURRENT",
  "HISTORICAL",
  "EVERGREEN",
  "EMERGING",
  "EXPIRED",
];
const emptyDraft: Draft = {
  title: "",
  category: "INDUSTRY",
  temporalScope: "CURRENT",
  summary: "",
  sourceUrl: "",
  sourceLabel: "",
  observedAt: "",
  market: "",
  language: "",
  authorizedSource: false,
  insight: null,
};
function label(value: string) {
  return value[0] + value.slice(1).toLowerCase();
}
function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Not supplied";
}
function currentEvidence(item: ResearchRecord, now: number): ResearchRecord {
  if (
    item.freshness === "CURRENT" &&
    item.expiresAt &&
    new Date(item.expiresAt).getTime() <= now
  ) {
    return {
      ...item,
      freshness: "STALE",
      eligibleForStrategy: false,
      freshnessReason:
        "The 30-day observation window has ended. Reload or update the evidence before accepting it.",
    };
  }
  if (item.category === "SEASONAL" && item.insight) {
    try {
      if (seasonalWindowElapsed(item.insight, new Date(now)))
        return {
          ...item,
          freshness: "STALE",
          eligibleForStrategy: false,
          freshnessReason:
            "The declared event window has ended in its named time zone; review cannot renew it.",
        };
    } catch {
      return {
        ...item,
        eligibleForStrategy: false,
        insightIssue:
          "Correct the structured calendar insight before using this evidence.",
      };
    }
  }
  return item;
}
function sourceLink(value: string | null) {
  try {
    const url = new URL(value || "");
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
function localDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
function draftFrom(item: ResearchRecord): Draft {
  return {
    title: item.title,
    category: item.category,
    temporalScope: item.temporalScope,
    summary: item.summary,
    sourceUrl: item.sourceUrl || "",
    sourceLabel: item.sourceLabel || "",
    observedAt: localDate(item.observedAt),
    market: item.market,
    language: item.language,
    authorizedSource: false,
    insight: item.insight ?? null,
  };
}
export default function ResearchWorkspace({
  base,
  role,
  onDirtyChange,
  onWritePendingChange,
  initialRecordId,
}: {
  base: string;
  role: string;
  onDirtyChange: (dirty: boolean) => void;
  onWritePendingChange?: (pending: boolean) => void;
  initialRecordId?: string;
}) {
  const [activeView, setActiveView] =
    useState<ResearchWorkspaceView>("EXPLORER");
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [plannerDraftsByScope, setPlannerDraftsByScope] = useState<
    Record<string, SearchPlannerWorkspaceState>
  >({});
  const [hydratedPlannerScopes, setHydratedPlannerScopes] = useState<
    Record<string, true>
  >({});
  const [briefDraftsByScope, setBriefDraftsByScope] = useState<
    Record<string, ResearchBriefDraftState>
  >({});
  const [hydratedBriefScopes, setHydratedBriefScopes] = useState<
    Record<string, true>
  >({});
  const [items, setItems] = useState<ResearchRecord[]>([]);
  const [selectedRecord, setSelected] = useState<ResearchRecord | null>(null);
  const [inspectedPreview, setInspectedPreview] = useState<{
    record: ResearchRecord;
    listedRevision?: number;
  } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(true);
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }
  useEffect(() => {
    const tracker = writeTrackerRef.current;
    return () => {
      tracker?.clear();
    };
  }, [base]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [writeDenied, setWriteDenied] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [draftFilters, setDraftFilters] = useState<ResearchExplorerFilters>(
    EMPTY_RESEARCH_EXPLORER_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] = useState<ResearchExplorerFilters>(
    EMPTY_RESEARCH_EXPLORER_FILTERS,
  );
  const [explorerDateError, setExplorerDateError] = useState("");
  const [explorerMeta, setExplorerMeta] = useState<{
    nextCursor: string | null;
    hasMore: boolean;
    scanWindowTruncated: boolean;
    scannedCount: number;
    exactTotalMatching: number | null;
    totalSqlMatches: number;
    totalWorkspaceRecords: number;
    observedDateFilterApplied: boolean;
    checkedAt: string;
    notice: string;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const request = useRef(0);
  const explorerRequest = useRef(0);
  const explorerControllerRef = useRef<AbortController | null>(null);
  const explorerMoreControllerRef = useRef<AbortController | null>(null);
  const authRequestRef = useRef(0);
  const authControllerRef = useRef<AbortController | null>(null);
  const authUserRef = useRef<string | null>(null);
  authUserRef.current = authUserId;

  const selected = selectedRecord ? currentEvidence(selectedRecord, now) : null;
  const visibleItems = items.map((item) => currentEvidence(item, now));
  const previewRecord = inspectedPreview
    ? {
        ...inspectedPreview,
        record: currentEvidence(inspectedPreview.record, now),
      }
    : null;
  const canEdit =
    !writeDenied && ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
  const canReview = !writeDenied && ["OWNER", "ADMIN", "EDITOR"].includes(role);
  const draftDirty =
    !!draft &&
    JSON.stringify(draft) !==
      JSON.stringify(creating || !selected ? emptyDraft : draftFrom(selected));
  const dirty = draftDirty || !!reviewNote || reviewAcknowledged;
  const activePlannerScope = plannerScopeKey(base, authUserId);
  const currentPlannerState =
    (activePlannerScope && hydratedPlannerScopes[activePlannerScope]
      ? plannerDraftsByScope[activePlannerScope]
      : undefined) ?? createInitialPlannerState();
  const plannerDirty = isPlannerDraftDirty(currentPlannerState);
  const activeBriefScope = briefDraftScopeKey(base, authUserId);
  const currentBriefDraft =
    (activeBriefScope && hydratedBriefScopes[activeBriefScope]
      ? briefDraftsByScope[activeBriefScope]
      : undefined) ?? createInitialBriefDraftState();
  const briefDirty = isBriefDraftDirty(currentBriefDraft);
  const canAssembleBrief =
    !writeDenied &&
    ["OWNER", "ADMIN", "EDITOR", "CREATOR", "ANALYST"].includes(role);
  const anyWorkspaceDirty = dirty || plannerDirty || briefDirty;
  const explorerScopeKey = buildExplorerScopeKey(base, appliedFilters);
  const explorerScopeRef = useRef(explorerScopeKey);
  explorerScopeRef.current = explorerScopeKey;
  const appliedFiltersRef = useRef(appliedFilters);
  appliedFiltersRef.current = appliedFilters;

  const clearForms = useCallback(() => {
    setDraft(null);
    setCreating(false);
    setConflict(false);
    setReviewNote("");
    setReviewAcknowledged(false);
  }, []);

  const clearIdentityScopedState = useCallback(
    (authErrorMessage: string) => {
      setPlannerDraftsByScope({});
      setHydratedPlannerScopes({});
      setBriefDraftsByScope({});
      setHydratedBriefScopes({});
      clearForms();
      setInspectedPreview(null);
      setSelected(null);
      setItems([]);
      setExplorerMeta(null);
      setLoaded(false);
      setNotice("");
      setError(authErrorMessage);
    },
    [clearForms],
  );

  useLayoutEffect(() => {
    onDirtyChange(anyWorkspaceDirty);
  }, [anyWorkspaceDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => {
    const refreshTime = () => setNow(Date.now());
    const timer = setInterval(refreshTime, 15000);
    window.addEventListener("focus", refreshTime);
    document.addEventListener("visibilitychange", refreshTime);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refreshTime);
      document.removeEventListener("visibilitychange", refreshTime);
    };
  }, []);

  useEffect(() => {
    return () => {
      explorerControllerRef.current?.abort();
      explorerMoreControllerRef.current?.abort();
      authControllerRef.current?.abort();
    };
  }, []);

  function fail(err: unknown) {
    const failure = err as Error & { status?: number };
    setReviewAcknowledged(false);
    if (failure.status === 409) {
      setConflict(true);
      setError(
        "Another update changed this research record. Your edits are still shown. Discard edits and reload the current record before saving or reviewing again.",
      );
    } else {
      if (
        failure.status === 401 ||
        failure.status === 403 ||
        failure.status === 404
      ) {
        setWriteDenied(true);
        clearForms();
        setInspectedPreview(null);
        if (failure.status === 401 || failure.status === 404) {
          setSelected(null);
          setItems([]);
          setExplorerMeta(null);
          setLoaded(false);
        }
        if (failure.status === 401) {
          authUserRef.current = null;
          setAuthUserId(null);
          setPlannerDraftsByScope({});
          setHydratedPlannerScopes({});
          setBriefDraftsByScope({});
          setHydratedBriefScopes({});
        } else if (failure.status === 403 || failure.status === 404) {
          const uid = authUserRef.current;
          removePlannerDraftFromStorage(base, uid);
          removeBriefDraftFromStorage(base, uid);
          const scope = plannerScopeKey(base, uid);
          if (scope) {
            setPlannerDraftsByScope((current) => {
              const next = { ...current };
              delete next[scope];
              return next;
            });
            setHydratedPlannerScopes((current) => {
              const next = { ...current };
              delete next[scope];
              return next;
            });
          }
          const briefScope = briefDraftScopeKey(base, uid);
          if (briefScope) {
            setBriefDraftsByScope((current) => {
              const next = { ...current };
              delete next[briefScope];
              return next;
            });
            setHydratedBriefScopes((current) => {
              const next = { ...current };
              delete next[briefScope];
              return next;
            });
          }
        }
      }
      setError(failure.message);
    }
  }

  const loadExplorer = useCallback(
    async (
      filters: ResearchExplorerFilters,
      options: { preferredId?: string; selectFirst?: boolean } = {},
    ) => {
      explorerControllerRef.current?.abort();
      explorerMoreControllerRef.current?.abort();
      const controller = new AbortController();
      explorerControllerRef.current = controller;
      const sequence = ++explorerRequest.current;
      const scope = buildExplorerScopeKey(base, filters);
      setBusy(true);
      setLoadingMore(false);
      setError("");
      if (options.selectFirst) {
        setNotice("");
        setSelected(null);
        setInspectedPreview(null);
        clearForms();
      }
      try {
        const qs = buildResearchExplorerQueryString(filters, {
          take: DEFAULT_RESEARCH_EXPLORER_TAKE,
        });
        const page = (await api(
          `${base}/research/explorer${qs}`,
          "GET",
          undefined,
          controller.signal,
        )) as ResearchExplorerResponse<ResearchRecord>;
        if (
          controller.signal.aborted ||
          sequence !== explorerRequest.current ||
          scope !== explorerScopeRef.current
        ) {
          return;
        }
        setItems(page.items);
        setExplorerMeta({
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          scanWindowTruncated: page.scanWindowTruncated,
          scannedCount: page.scannedCount,
          exactTotalMatching: page.exactTotalMatching,
          totalSqlMatches: page.totalSqlMatches,
          totalWorkspaceRecords: page.totalWorkspaceRecords,
          observedDateFilterApplied: page.observedDateFilterApplied,
          checkedAt: page.checkedAt,
          notice: page.notice,
        });
        setLoaded(true);
        if (options.selectFirst) {
          const targetId = options.preferredId || page.items[0]?.id;
          if (targetId) {
            const detail: ResearchRecord = await api(
              `${base}/research/${targetId}`,
              "GET",
              undefined,
              controller.signal,
            );
            if (
              controller.signal.aborted ||
              sequence !== explorerRequest.current ||
              scope !== explorerScopeRef.current
            ) {
              return;
            }
            if (!page.items.some((item) => item.id === detail.id)) {
              setItems((current) => [detail, ...current]);
            }
            setSelected(detail);
          }
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        if (sequence !== explorerRequest.current) return;
        setItems([]);
        setExplorerMeta(null);
        setLoaded(false);
        fail(err);
      } finally {
        if (explorerControllerRef.current === controller) {
          explorerControllerRef.current = null;
          setBusy(false);
        }
      }
    },
    [base],
  );

  const load = useCallback(
    async (preferredId?: string) => {
      request.current++;
      await loadExplorer(appliedFilters, {
        preferredId,
        selectFirst: true,
      });
    },
    [appliedFilters, loadExplorer],
  );

  const verifyAuthIdentity = useCallback(
    async (options: { triggerReloadOnSwitch?: boolean } = {}) => {
      authControllerRef.current?.abort();
      const controller = new AbortController();
      authControllerRef.current = controller;
      const sequence = ++authRequestRef.current;
      try {
        const me = (await api(
          "/auth/me",
          "GET",
          undefined,
          controller.signal,
        )) as { user?: { id?: string } };
        if (controller.signal.aborted || sequence !== authRequestRef.current) {
          return null;
        }
        const nextUserId =
          typeof me?.user?.id === "string" && me.user.id ? me.user.id : null;
        if (!nextUserId) {
          clearIdentityScopedState("");
          authUserRef.current = null;
          setAuthUserId(null);
          return null;
        }
        const previousUserId = authUserRef.current;
        if (previousUserId && previousUserId !== nextUserId) {
          clearIdentityScopedState("");
          authUserRef.current = nextUserId;
          setAuthUserId(nextUserId);
          if (options.triggerReloadOnSwitch) {
            void loadExplorer(appliedFiltersRef.current, { selectFirst: true });
          }
          return nextUserId;
        }
        authUserRef.current = nextUserId;
        setAuthUserId(nextUserId);
        return nextUserId;
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return null;
        const failure = err as Error & { status?: number };
        if (failure.status === 401) {
          clearIdentityScopedState(failure.message);
          authUserRef.current = null;
          setAuthUserId(null);
        }
        return null;
      } finally {
        if (authControllerRef.current === controller) {
          authControllerRef.current = null;
        }
      }
    },
    [clearIdentityScopedState, loadExplorer],
  );

  useEffect(() => {
    void verifyAuthIdentity({ triggerReloadOnSwitch: false });

    const onSignout = () => {
      authControllerRef.current?.abort();
      authUserRef.current = null;
      setAuthUserId(null);
      clearIdentityScopedState("");
    };
    const onFocusCheck = () => {
      void verifyAuthIdentity({ triggerReloadOnSwitch: true });
    };
    const onVisibilityCheck = () => {
      if (document.visibilityState === "visible") {
        void verifyAuthIdentity({ triggerReloadOnSwitch: true });
      }
    };
    const onStorageSync = (event: StorageEvent) => {
      if (
        typeof window === "undefined" ||
        event.storageArea !== window.localStorage
      ) {
        return;
      }
      const uid = authUserRef.current;
      const scope = plannerScopeKey(base, uid);
      const plannerKey = plannerStorageKeyForScope(base, uid);
      if (
        uid &&
        scope &&
        plannerKey &&
        (event.key === null || event.key === plannerKey)
      ) {
        const nextFromStorage = loadSavedPlannerStateFromStorage(base, uid);
        setPlannerDraftsByScope((current) => {
          const existing = current[scope];
          if (existing && isPlannerDraftDirty(existing)) return current;
          return { ...current, [scope]: nextFromStorage };
        });
      }
      const briefScope = briefDraftScopeKey(base, uid);
      const briefKey = briefDraftStorageKeyForScope(base, uid);
      if (
        uid &&
        briefScope &&
        briefKey &&
        (event.key === null || event.key === briefKey)
      ) {
        const nextBriefFromStorage = loadSavedBriefDraftFromStorage(base, uid);
        setBriefDraftsByScope((current) => {
          const existing = current[briefScope];
          if (existing && isBriefDraftDirty(existing)) return current;
          return { ...current, [briefScope]: nextBriefFromStorage };
        });
      }
    };

    window.addEventListener("organic-settings-signout", onSignout);
    window.addEventListener("focus", onFocusCheck);
    document.addEventListener("visibilitychange", onVisibilityCheck);
    window.addEventListener("storage", onStorageSync);
    return () => {
      window.removeEventListener("organic-settings-signout", onSignout);
      window.removeEventListener("focus", onFocusCheck);
      document.removeEventListener("visibilitychange", onVisibilityCheck);
      window.removeEventListener("storage", onStorageSync);
    };
  }, [base, clearIdentityScopedState, verifyAuthIdentity]);

  useEffect(() => {
    void loadExplorer(appliedFilters, {
      preferredId: initialRecordId,
      selectFirst: !dirty,
    });
    // Re-run only when base, appliedFilters, or initialRecordId changes cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, explorerScopeKey, initialRecordId]);

  async function loadMoreExplorer() {
    if (
      busy ||
      loadingMore ||
      !explorerMeta?.hasMore ||
      !explorerMeta.nextCursor
    ) {
      return;
    }
    explorerMoreControllerRef.current?.abort();
    const controller = new AbortController();
    explorerMoreControllerRef.current = controller;
    const sequence = explorerRequest.current;
    const scope = explorerScopeKey;
    setLoadingMore(true);
    setError("");
    try {
      const qs = buildResearchExplorerQueryString(appliedFilters, {
        cursor: explorerMeta.nextCursor,
        take: DEFAULT_RESEARCH_EXPLORER_TAKE,
      });
      const page = (await api(
        `${base}/research/explorer${qs}`,
        "GET",
        undefined,
        controller.signal,
      )) as ResearchExplorerResponse<ResearchRecord>;
      if (
        controller.signal.aborted ||
        sequence !== explorerRequest.current ||
        scope !== explorerScopeRef.current
      ) {
        return;
      }
      setItems((current) => {
        const seen = new Set(current.map((entry) => entry.id));
        const next = [...current];
        for (const row of page.items) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            next.push(row);
          }
        }
        return next;
      });
      setExplorerMeta({
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        scanWindowTruncated: page.scanWindowTruncated,
        scannedCount: explorerMeta.scannedCount + page.scannedCount,
        exactTotalMatching: page.exactTotalMatching,
        totalSqlMatches: page.totalSqlMatches,
        totalWorkspaceRecords: page.totalWorkspaceRecords,
        observedDateFilterApplied: page.observedDateFilterApplied,
        checkedAt: page.checkedAt,
        notice: page.notice,
      });
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      if (sequence !== explorerRequest.current) return;
      fail(err);
    } finally {
      if (explorerMoreControllerRef.current === controller) {
        explorerMoreControllerRef.current = null;
        setLoadingMore(false);
      }
    }
  }

  function applyExplorerFilters(event: FormEvent) {
    event.preventDefault();
    const validation = validateExplorerDateRange(
      draftFilters.observedFrom,
      draftFilters.observedTo,
    );
    if (validation) {
      setExplorerDateError(validation);
      return;
    }
    setExplorerDateError("");
    const normalized: ResearchExplorerFilters = {
      ...draftFilters,
      market: draftFilters.market.trim(),
      language: draftFilters.language.trim(),
      observedFrom: draftFilters.observedFrom.trim(),
      observedTo: draftFilters.observedTo.trim(),
    };
    const nextScope = buildExplorerScopeKey(base, normalized);
    if (nextScope === explorerScopeKey) {
      void loadExplorer(normalized, { selectFirst: !dirty });
      return;
    }
    setAppliedFilters(normalized);
  }

  function resetExplorerFilters() {
    setExplorerDateError("");
    setDraftFilters(EMPTY_RESEARCH_EXPLORER_FILTERS);
    const resetScope = buildExplorerScopeKey(
      base,
      EMPTY_RESEARCH_EXPLORER_FILTERS,
    );
    if (resetScope === explorerScopeKey) {
      void loadExplorer(EMPTY_RESEARCH_EXPLORER_FILTERS, {
        selectFirst: !dirty,
      });
      return;
    }
    setAppliedFilters(EMPTY_RESEARCH_EXPLORER_FILTERS);
  }

  function discardAllowed() {
    return !dirty || confirm("Discard unsaved research changes?");
  }

  async function select(id: string, listedRevision?: number): Promise<boolean> {
    if (busy) return false;
    const sequence = ++request.current;
    const preservingUnsaved = dirty;
    setBusy(true);
    setError("");
    setNotice("");
    if (!preservingUnsaved) {
      setSelected(null);
      setInspectedPreview(null);
      clearForms();
    }
    try {
      const detail: ResearchRecord = await api(`${base}/research/${id}`);
      if (sequence !== request.current) return false;
      if (preservingUnsaved) {
        setInspectedPreview({ record: detail, listedRevision });
        setNotice(
          `Opened read-only preview at revision ${detail.revision}; unsaved edits were preserved.`,
        );
      } else {
        setSelected(detail);
        setInspectedPreview(null);
        if (
          listedRevision !== undefined &&
          detail.revision !== listedRevision
        ) {
          setNotice(
            `Opened live revision ${detail.revision} (updated from listed revision ${listedRevision}).`,
          );
        }
      }
      return true;
    } catch (err) {
      if (sequence === request.current) fail(err);
      return false;
    } finally {
      if (sequence === request.current) setBusy(false);
    }
  }

  async function openRecordFromSubView(id: string, listedRevision?: number) {
    const preservingUnsaved = dirty;
    const opened = await select(id, listedRevision);
    if (opened && !preservingUnsaved) {
      setActiveView("EXPLORER");
    }
  }

  function create() {
    if (!canEdit || busy || !discardAllowed()) return;
    request.current++;
    clearForms();
    setInspectedPreview(null);
    setActiveView("EXPLORER");
    setCreating(true);
    setDraft({ ...emptyDraft });
    setError("");
    setNotice("");
  }
  function edit(change: Partial<Draft>) {
    if (draft) {
      const nextDraft: Draft = {
        ...draft,
        ...change,
        ...(change.category && change.category !== draft.category
          ? { insight: null }
          : {}),
        ...(Object.keys(change).some((key) => key !== "authorizedSource")
          ? { authorizedSource: false }
          : {}),
      };
      const nextDraftDirty =
        JSON.stringify(nextDraft) !==
        JSON.stringify(
          creating || !selected ? emptyDraft : draftFrom(selected),
        );
      setDraft(nextDraft);
      onDirtyChange(
        nextDraftDirty ||
          !!reviewNote ||
          reviewAcknowledged ||
          plannerDirty ||
          briefDirty,
      );
    }
    setNotice("");
  }
  function keepSaved(saved: ResearchRecord) {
    setSelected(saved);
    setInspectedPreview(null);
    const wasCreating = creating;
    setItems((current) => {
      const exists = current.some((item) => item.id === saved.id);
      if (!exists && hasActiveExplorerFilters(appliedFilters)) {
        return current;
      }
      return [saved, ...current.filter((item) => item.id !== saved.id)];
    });
    if (wasCreating) {
      const filtersActive = hasActiveExplorerFilters(appliedFilters);
      setExplorerMeta((prev) =>
        prev
          ? {
              ...prev,
              totalWorkspaceRecords: prev.totalWorkspaceRecords + 1,
              totalSqlMatches: filtersActive
                ? prev.totalSqlMatches
                : prev.totalSqlMatches + 1,
              exactTotalMatching:
                !filtersActive && prev.exactTotalMatching !== null
                  ? prev.exactTotalMatching + 1
                  : prev.exactTotalMatching,
            }
          : prev,
      );
    }
    clearForms();
  }
  let observedInvalid = false;
  let validation = "";
  if (draft?.observedAt) {
    const observed = new Date(draft.observedAt).getTime();
    if (!Number.isFinite(observed) || observed > Date.now()) {
      observedInvalid = true;
      validation = "Observed time must be a valid time in the past.";
    }
  }
  if (draft?.insight) {
    try {
      parseResearchInsight(draft.insight, draft.category);
    } catch {
      validation =
        "Complete required insight fields and valid ordered calendar dates/IANA time zone within their limits; structured insights must fit within 6,000 UTF-8 bytes.";
    }
  }
  const unchanged =
    !!draft &&
    !creating &&
    !!selected &&
    JSON.stringify({ ...draft, authorizedSource: false }) ===
      JSON.stringify(draftFrom(selected));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      !draft ||
      !canEdit ||
      !draft.authorizedSource ||
      validation ||
      conflict ||
      busy ||
      unchanged
    )
      return;
    const sequence = ++request.current;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = {
        ...draft,
        sourceUrl: draft.sourceUrl.trim() || null,
        sourceLabel: draft.sourceLabel.trim() || null,
        observedAt: draft.observedAt
          ? new Date(draft.observedAt).toISOString()
          : null,
      };
      const saved: ResearchRecord = creating
        ? await api(base + "/research", "POST", data)
        : await api(`${base}/research/${selected!.id}`, "PUT", {
            ...data,
            expectedRevision: selected!.revision,
          });
      releaseWrite();
      if (sequence !== request.current) return;
      keepSaved(saved);
      setNotice(
        `Research saved at revision ${saved.revision}. Review is required before this evidence can be accepted.`,
      );
    } catch (err) {
      if (sequence === request.current) fail(err);
    } finally {
      releaseWrite();
      if (sequence === request.current) setBusy(false);
    }
  }
  async function review(decision: "ACCEPTED" | "REJECTED") {
    if (
      !selected ||
      !canReview ||
      !reviewAcknowledged ||
      !reviewNote.trim() ||
      draft ||
      busy ||
      conflict
    )
      return;
    const sequence = ++request.current;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved: ResearchRecord = await api(
        `${base}/research/${selected.id}/review`,
        "POST",
        {
          expectedRevision: selected.revision,
          decision,
          note: reviewNote,
          sourcesReviewed: true,
        },
      );
      releaseWrite();
      if (sequence !== request.current) return;
      keepSaved(saved);
      setNotice(
        `Review saved: ${label(saved.reviewStatus).toLowerCase()} at revision ${saved.revision}.`,
      );
    } catch (err) {
      if (sequence === request.current) fail(err);
    } finally {
      releaseWrite();
      if (sequence === request.current) setBusy(false);
    }
  }

  const activeFilters = hasActiveExplorerFilters(appliedFilters);
  const canResetFilters =
    hasActiveExplorerFilters(draftFilters) || activeFilters;

  function renderSubsetSummary(): string {
    if (!loaded || !explorerMeta) return "Workspace research";
    const total = explorerMeta.totalWorkspaceRecords;
    if (explorerMeta.exactTotalMatching !== null) {
      if (!activeFilters && !explorerMeta.hasMore) {
        return `Showing all ${items.length} saved workspace ${items.length === 1 ? "record" : "records"}`;
      }
      return `Showing ${items.length} of ${explorerMeta.exactTotalMatching} matching ${explorerMeta.exactTotalMatching === 1 ? "record" : "records"} (${total} workspace total${explorerMeta.hasMore ? " · load more for older evidence" : ""})`;
    }
    return `Showing ${items.length} loaded matching ${items.length === 1 ? "record" : "records"} (scanned ${explorerMeta.scannedCount} of ${explorerMeta.totalSqlMatches} SQL candidates${explorerMeta.hasMore ? " · older matching evidence may exist" : ""})`;
  }

  return (
    <div className="research-workspace" aria-busy={busy || loadingMore}>
      <div className="page-heading">
        <div>
          <span className="eyebrow muted">SOURCE-BACKED KNOWLEDGE</span>
          <h1>Research</h1>
          <p>
            Collect source references, record what you observed, and review the
            evidence with your team.
          </p>
        </div>
        {canEdit && (
          <button className="button primary" onClick={create} disabled={busy}>
            <Plus size={16} />
            Add research
          </button>
        )}
      </div>
      <div className="research-intro">
        <BookOpen size={20} aria-hidden="true" />
        <p>
          Manual evidence intake. Sources and observation times are entered by
          your team; links are not fetched or independently verified. New
          strategies can use up to 10 current, accepted observations. Changed or
          expired evidence is excluded before generation.
        </p>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
      <div className="research-toolbar">
        <p>{renderSubsetSummary()}</p>
        <button
          className="button"
          disabled={busy}
          onClick={() => void load(selected?.id)}
        >
          {dirty || conflict ? "Discard edits and reload" : "Reload research"}
        </button>
      </div>
      {(busy || loadingMore) && (
        <p role="status">
          {loadingMore
            ? "Loading older matching research…"
            : "Loading research…"}
        </p>
      )}
      <div
        className={styles.subNav}
        role="group"
        aria-label="Research workflows"
      >
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "EXPLORER"}
          onClick={() => setActiveView("EXPLORER")}
        >
          Evidence explorer
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "TRENDS"}
          onClick={() => setActiveView("TRENDS")}
        >
          Trend review
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "COMPETITORS"}
          onClick={() => setActiveView("COMPETITORS")}
        >
          Competitor comparison
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "SEARCH_PLANNER"}
          onClick={() => setActiveView("SEARCH_PLANNER")}
        >
          Search &amp; answer planning
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "AUDIENCE_COMMUNITY"}
          onClick={() => setActiveView("AUDIENCE_COMMUNITY")}
        >
          Audience &amp; community Q&amp;A
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "QUALITY"}
          onClick={() => setActiveView("QUALITY")}
        >
          Quality &amp; confidence
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "CITATIONS"}
          onClick={() => setActiveView("CITATIONS")}
        >
          Citations &amp; traceability
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "BRIEFS"}
          onClick={() => setActiveView("BRIEFS")}
        >
          Content brief prep
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "STRATEGY_INSIGHTS"}
          onClick={() => setActiveView("STRATEGY_INSIGHTS")}
        >
          Comparison &amp; strategy insights
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "REPORTING"}
          onClick={() => setActiveView("REPORTING")}
        >
          Reporting &amp; exports
        </button>
        <button
          type="button"
          className={`button ${styles.subNavButton}`}
          aria-pressed={activeView === "SEASONAL_OPPORTUNITIES"}
          onClick={() => setActiveView("SEASONAL_OPPORTUNITIES")}
        >
          Seasonal opportunities
        </button>
        {dirty && (
          <span className={styles.warningBadge}>
            Unsaved edits preserved in Evidence explorer
          </span>
        )}
        {plannerDirty && (
          <span className={styles.warningBadge}>
            Unsaved edits preserved in Search planner
          </span>
        )}
        {briefDirty && (
          <span className={styles.warningBadge}>
            Unsaved edits preserved in Content brief prep
          </span>
        )}
      </div>
      {activeView !== "EXPLORER" && (
        <div className={styles.panelStack}>
          {previewRecord && (
            <ResearchReadOnlyPreviewCard
              record={previewRecord.record}
              listedRevision={previewRecord.listedRevision}
              canEdit={canEdit}
              onClose={() => setInspectedPreview(null)}
              onSwitchToEdit={(record) => {
                if (!discardAllowed()) return;
                clearForms();
                setSelected(record);
                setInspectedPreview(null);
                setActiveView("EXPLORER");
              }}
            />
          )}
          {activeView === "TRENDS" && (
            <ResearchTrendReview
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "COMPETITORS" && (
            <ResearchCompetitorComparison
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "SEARCH_PLANNER" && (
            <ResearchSearchPlanner
              key={authUserId ?? "anon"}
              base={base}
              viewerUserId={authUserId}
              explorerDirty={dirty}
              plannerState={currentPlannerState}
              onPlannerStateChange={(next) => {
                if (!activePlannerScope) return;
                setPlannerDraftsByScope((current) => ({
                  ...current,
                  [activePlannerScope]: next,
                }));
                onDirtyChange(dirty || isPlannerDraftDirty(next) || briefDirty);
              }}
              onVerifiedScope={(serverUserId) => {
                const targetScope = plannerScopeKey(base, serverUserId);
                if (!targetScope) return;
                const previousUser = authUserRef.current;
                if (previousUser && previousUser !== serverUserId) {
                  clearIdentityScopedState("");
                  authUserRef.current = serverUserId;
                  setAuthUserId(serverUserId);
                  setPlannerDraftsByScope({
                    [targetScope]: loadSavedPlannerStateFromStorage(
                      base,
                      serverUserId,
                    ),
                  });
                  setHydratedPlannerScopes({ [targetScope]: true });
                  void verifyAuthIdentity({ triggerReloadOnSwitch: true });
                  return;
                }
                if (!previousUser) {
                  authUserRef.current = serverUserId;
                  setAuthUserId(serverUserId);
                }
                setHydratedPlannerScopes((hydrated) => {
                  if (hydrated[targetScope]) return hydrated;
                  return { ...hydrated, [targetScope]: true };
                });
                setPlannerDraftsByScope((current) => {
                  if (current[targetScope]) return current;
                  return {
                    ...current,
                    [targetScope]: loadSavedPlannerStateFromStorage(
                      base,
                      serverUserId,
                    ),
                  };
                });
              }}
              onScopeUnauthorized={(status) => {
                const uid = authUserRef.current;
                if (status === 401) {
                  authUserRef.current = null;
                  setAuthUserId(null);
                  setPlannerDraftsByScope({});
                  setHydratedPlannerScopes({});
                  return;
                }
                if (status === 403 || status === 404) {
                  removePlannerDraftFromStorage(base, uid);
                  const scope = plannerScopeKey(base, uid);
                  if (scope) {
                    setPlannerDraftsByScope((current) => {
                      const next = { ...current };
                      delete next[scope];
                      return next;
                    });
                    setHydratedPlannerScopes((current) => {
                      const next = { ...current };
                      delete next[scope];
                      return next;
                    });
                  }
                }
              }}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "AUDIENCE_COMMUNITY" && (
            <ResearchAudienceCommunityQa
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "QUALITY" && (
            <ResearchQualityAssessment
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "CITATIONS" && (
            <ResearchCitations
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "BRIEFS" && (
            <ResearchContentBriefs
              key={authUserId ?? "anon"}
              base={base}
              viewerUserId={authUserId}
              explorerDirty={dirty}
              canAssemble={canAssembleBrief}
              briefDraft={currentBriefDraft}
              onBriefDraftChange={(next) => {
                if (!activeBriefScope) return;
                setBriefDraftsByScope((current) => ({
                  ...current,
                  [activeBriefScope]: next,
                }));
                onDirtyChange(dirty || plannerDirty || isBriefDraftDirty(next));
              }}
              onVerifiedScope={(serverUserId) => {
                const targetBriefScope = briefDraftScopeKey(base, serverUserId);
                if (!targetBriefScope) return;
                const previousUser = authUserRef.current;
                if (previousUser && previousUser !== serverUserId) {
                  clearIdentityScopedState("");
                  authUserRef.current = serverUserId;
                  setAuthUserId(serverUserId);
                  setBriefDraftsByScope({
                    [targetBriefScope]: loadSavedBriefDraftFromStorage(
                      base,
                      serverUserId,
                    ),
                  });
                  setHydratedBriefScopes({ [targetBriefScope]: true });
                  void verifyAuthIdentity({ triggerReloadOnSwitch: true });
                  return;
                }
                if (!previousUser) {
                  authUserRef.current = serverUserId;
                  setAuthUserId(serverUserId);
                }
                setHydratedBriefScopes((hydrated) => {
                  if (hydrated[targetBriefScope]) return hydrated;
                  return { ...hydrated, [targetBriefScope]: true };
                });
                setBriefDraftsByScope((current) => {
                  if (current[targetBriefScope]) return current;
                  return {
                    ...current,
                    [targetBriefScope]: loadSavedBriefDraftFromStorage(
                      base,
                      serverUserId,
                    ),
                  };
                });
              }}
              onScopeUnauthorized={(status) => {
                const uid = authUserRef.current;
                if (status === 401) {
                  authUserRef.current = null;
                  setAuthUserId(null);
                  setBriefDraftsByScope({});
                  setHydratedBriefScopes({});
                  return;
                }
                if (status === 403 || status === 404) {
                  removeBriefDraftFromStorage(base, uid);
                  const briefScope = briefDraftScopeKey(base, uid);
                  if (briefScope) {
                    setBriefDraftsByScope((current) => {
                      const next = { ...current };
                      delete next[briefScope];
                      return next;
                    });
                    setHydratedBriefScopes((current) => {
                      const next = { ...current };
                      delete next[briefScope];
                      return next;
                    });
                  }
                }
              }}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "STRATEGY_INSIGHTS" && (
            <ResearchStrategyInsights
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "REPORTING" && (
            <ResearchReporting
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
          {activeView === "SEASONAL_OPPORTUNITIES" && (
            <ResearchSeasonalOpportunities
              base={base}
              dirty={dirty}
              onOpenRecord={(id, listedRevision) =>
                void openRecordFromSubView(id, listedRevision)
              }
            />
          )}
        </div>
      )}
      {activeView === "EXPLORER" && (
        <div className="research-layout">
          <section
            className="panel research-list"
            aria-label="Research records"
          >
            <h2>Evidence library</h2>
            <ResearchExplorerFiltersForm
              draftFilters={draftFilters}
              canReset={canResetFilters}
              dateError={explorerDateError}
              onChange={(next) => {
                setExplorerDateError("");
                setDraftFilters(next);
              }}
              onApply={applyExplorerFilters}
              onReset={resetExplorerFilters}
            />
            {loaded && explorerMeta && (
              <p className={styles.subsetStatus}>
                {explorerMeta.hasMore
                  ? `Loaded ${items.length} matching records; older matching records remain unloaded.`
                  : explorerMeta.notice}
                {explorerMeta.observedDateFilterApplied &&
                  " Date filtering excludes records without a declared observation date."}
              </p>
            )}
            {loaded &&
              !items.length &&
              (!explorerMeta || explorerMeta.totalWorkspaceRecords === 0) && (
                <div className="research-empty">
                  <BookOpen size={26} aria-hidden="true" />
                  <h3>No research yet</h3>
                  <p>
                    Add an observation with an authorized source. Missing
                    sources or dates stay visible as incomplete evidence.
                  </p>
                </div>
              )}
            {loaded &&
              !items.length &&
              explorerMeta &&
              explorerMeta.totalWorkspaceRecords > 0 && (
                <div className="research-empty">
                  <BookOpen size={26} aria-hidden="true" />
                  <h3>No matching research records</h3>
                  <p>
                    No saved observations matched your active explorer filters
                    {explorerMeta.hasMore
                      ? " in the scanned slice."
                      : " in this workspace."}
                  </p>
                </div>
              )}
            {visibleItems.length > 0 && (
              <ul>
                {visibleItems.map((item) => (
                  <li key={item.id}>
                    <button
                      disabled={busy}
                      aria-pressed={selected?.id === item.id && !creating}
                      className="research-record"
                      onClick={() => void select(item.id, item.revision)}
                    >
                      <span className="research-record-category">
                        {label(item.category)} · {label(item.temporalScope)} · r
                        {item.revision}
                      </span>
                      <strong>{item.title}</strong>
                      <span className="research-record-status">
                        {label(item.reviewStatus)} ·{" "}
                        {item.temporalScope === "HISTORICAL"
                          ? "Historical context only"
                          : `${label(item.freshness)} evidence`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {loaded && explorerMeta?.hasMore && (
              <div className={styles.paginationRow}>
                <button
                  type="button"
                  className="button"
                  disabled={busy || loadingMore}
                  onClick={() => void loadMoreExplorer()}
                >
                  {loadingMore ? "Loading more…" : "Load more evidence"}
                </button>
              </div>
            )}
          </section>
          <section
            className="panel research-detail"
            aria-label="Research detail"
          >
            {previewRecord && (
              <ResearchReadOnlyPreviewCard
                record={previewRecord.record}
                listedRevision={previewRecord.listedRevision}
                canEdit={canEdit}
                onClose={() => setInspectedPreview(null)}
                onSwitchToEdit={(record) => {
                  if (!discardAllowed()) return;
                  clearForms();
                  setSelected(record);
                  setInspectedPreview(null);
                }}
              />
            )}
            {draft && canEdit ? (
              <form onSubmit={(event) => void save(event)}>
                <div className="research-section-heading">
                  <h2>{creating ? "Add research" : "Edit research"}</h2>
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (discardAllowed()) {
                        clearForms();
                        setConflict(conflict);
                      }
                    }}
                  >
                    Cancel editing
                  </button>
                </div>
                <p>
                  Save one observation and one source reference. Editing a
                  record clears its previous review.
                </p>
                <fieldset
                  disabled={busy || conflict}
                  className="research-fields"
                >
                  <legend className="sr-only">Research information</legend>
                  <label>
                    Research title
                    <input
                      required
                      maxLength={160}
                      value={draft.title}
                      onChange={(event) => edit({ title: event.target.value })}
                    />
                  </label>
                  <div className="form-grid">
                    <label>
                      Research category
                      <select
                        value={draft.category}
                        onChange={(event) =>
                          edit({
                            category: event.target.value as ResearchCategory,
                          })
                        }
                      >
                        {categories.map((value) => (
                          <option key={value} value={value}>
                            {label(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Topic time scope
                      <select
                        value={draft.temporalScope}
                        onChange={(event) =>
                          edit({
                            temporalScope: event.target
                              .value as ResearchTemporalScope,
                          })
                        }
                      >
                        {scopes.map((value) => (
                          <option key={value} value={value}>
                            {label(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Observation summary
                    <textarea
                      required
                      maxLength={5000}
                      rows={5}
                      value={draft.summary}
                      onChange={(event) =>
                        edit({ summary: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Source URL
                    <input
                      type="url"
                      maxLength={2048}
                      value={draft.sourceUrl}
                      placeholder="https://…"
                      onChange={(event) =>
                        edit({ sourceUrl: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Source label
                    <input
                      maxLength={200}
                      value={draft.sourceLabel}
                      placeholder="Publisher, report or page name"
                      onChange={(event) =>
                        edit({ sourceLabel: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Observed at (your local time)
                    <input
                      type="datetime-local"
                      step={1}
                      value={draft.observedAt}
                      aria-invalid={observedInvalid || undefined}
                      aria-describedby={
                        observedInvalid
                          ? "research-observed-help research-form-validation"
                          : "research-observed-help"
                      }
                      onChange={(event) =>
                        edit({ observedAt: event.target.value })
                      }
                    />
                    <small id="research-observed-help">
                      When you observed this evidence. The server separately
                      records when it was collected.
                    </small>
                  </label>
                  <div className="form-grid">
                    <label>
                      Market
                      <input
                        maxLength={100}
                        value={draft.market}
                        onChange={(event) =>
                          edit({ market: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      Language
                      <input
                        maxLength={80}
                        value={draft.language}
                        onChange={(event) =>
                          edit({ language: event.target.value })
                        }
                      />
                    </label>
                  </div>
                  <p className="small-copy">
                    A source URL, source label and observed time are required
                    for acceptance. Evidence needs a fresh observation after 30
                    days; historical records remain historical context.
                  </p>
                  <ResearchInsightEditor
                    category={draft.category}
                    value={draft.insight}
                    onChange={(insight) => edit({ insight })}
                  />
                  {validation && (
                    <p
                      id="research-form-validation"
                      className="alert error"
                      role="alert"
                    >
                      {validation}
                    </p>
                  )}
                  <label className="review-ack">
                    <input
                      type="checkbox"
                      checked={draft.authorizedSource}
                      onChange={(event) =>
                        edit({ authorizedSource: event.target.checked })
                      }
                    />
                    I am authorized to record this information and source.
                  </label>
                  <button
                    className="button primary"
                    type="submit"
                    disabled={
                      !draft.authorizedSource || !!validation || unchanged
                    }
                  >
                    Save research
                  </button>
                </fieldset>
              </form>
            ) : selected && !creating ? (
              <>
                <div className="research-section-heading">
                  <div>
                    <span className="eyebrow muted">
                      {label(selected.category)} · Revision {selected.revision}
                    </span>
                    <h2>{selected.title}</h2>
                  </div>
                  {canEdit && (
                    <button
                      className="button"
                      disabled={busy || conflict}
                      onClick={() => {
                        if (!discardAllowed()) return;
                        clearForms();
                        setInspectedPreview(null);
                        setDraft(draftFrom(selected));
                        setError("");
                        setNotice("");
                      }}
                    >
                      Edit research
                    </button>
                  )}
                </div>
                <div className="tag-row">
                  <span className="pill">
                    Review: {label(selected.reviewStatus)}
                  </span>
                  <span className="pill">
                    {selected.temporalScope === "HISTORICAL"
                      ? `Observation: ${selected.freshness === "CURRENT" ? "Fresh" : label(selected.freshness)}`
                      : `Evidence: ${label(selected.freshness)}`}
                  </span>
                  <span className="pill">{label(selected.temporalScope)}</span>
                </div>
                <p className="research-summary">{selected.summary}</p>
                <ResearchInsightView
                  value={selected.insight}
                  category={selected.category}
                />
                {selected.insightIssue && (
                  <p role="alert" className="alert error">
                    {selected.insightIssue}
                  </p>
                )}
                <div className="research-evidence-state" role="note">
                  <strong>
                    {selected.eligibleForStrategy
                      ? "Evidence accepted and current"
                      : selected.temporalScope === "HISTORICAL"
                        ? "Historical context only"
                        : "Evidence needs review or refresh"}
                  </strong>
                  <p>{selected.freshnessReason}</p>
                  <p>
                    Acceptance records a team review and does not establish
                    source accuracy. Eligible observations can be selected for a
                    new strategy; previously queued jobs keep their captured
                    versions.
                  </p>
                </div>
                <dl className="research-facts">
                  <div>
                    <dt>Provenance</dt>
                    <dd>Manual · operator-entered source</dd>
                  </div>
                  <div>
                    <dt>Source reference</dt>
                    <dd>
                      {sourceLink(selected.sourceUrl) ? (
                        <a
                          href={sourceLink(selected.sourceUrl)!}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {selected.sourceLabel || selected.sourceUrl}
                          <ExternalLink
                            size={13}
                            aria-label="opens in a new tab"
                          />
                        </a>
                      ) : selected.sourceUrl ? (
                        "Source URL requires correction"
                      ) : (
                        "No source URL supplied"
                      )}
                      {selected.sourceLabel &&
                        !sourceLink(selected.sourceUrl) && (
                          <span>{selected.sourceLabel}</span>
                        )}
                    </dd>
                  </div>
                  <div>
                    <dt>Observed at · user declared</dt>
                    <dd>{dateLabel(selected.observedAt)}</dd>
                  </div>
                  <div>
                    <dt>Collected at · server recorded</dt>
                    <dd>{dateLabel(selected.collectedAt)}</dd>
                  </div>
                  <div>
                    <dt>Freshness window ends</dt>
                    <dd>{dateLabel(selected.expiresAt)}</dd>
                  </div>
                  <div>
                    <dt>Market / language</dt>
                    <dd>
                      {selected.market || "Market not supplied"} /{" "}
                      {selected.language || "Language not supplied"}
                    </dd>
                  </div>
                </dl>
                {selected.reviewedAt && (
                  <div className="research-review-receipt">
                    <h3>Last review</h3>
                    <p>
                      {label(selected.reviewStatus)} ·{" "}
                      {dateLabel(selected.reviewedAt)}
                    </p>
                    <p className="research-summary">{selected.reviewNote}</p>
                  </div>
                )}
                {canReview && (
                  <fieldset
                    className="research-review research-fields"
                    disabled={busy || conflict}
                  >
                    <legend>Review this evidence</legend>
                    <p>
                      Check the source, summary, observation time and any
                      structured insight, including its assumptions and proposed
                      differentiation. Acceptance requires complete evidence
                      observed within the last 30 days and a topic that is not
                      expired.
                    </p>
                    <label>
                      Review note
                      <textarea
                        maxLength={2000}
                        rows={3}
                        value={reviewNote}
                        onChange={(event) => {
                          const nextNote = event.target.value;
                          setReviewNote(nextNote);
                          setReviewAcknowledged(false);
                          onDirtyChange(
                            draftDirty ||
                              !!nextNote ||
                              plannerDirty ||
                              briefDirty,
                          );
                        }}
                      />
                    </label>
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        checked={reviewAcknowledged}
                        onChange={(event) => {
                          const nextAck = event.target.checked;
                          setReviewAcknowledged(nextAck);
                          onDirtyChange(
                            draftDirty ||
                              !!reviewNote ||
                              nextAck ||
                              plannerDirty ||
                              briefDirty,
                          );
                        }}
                      />
                      I reviewed the source, observation time and summary for
                      this record.
                    </label>
                    <div className="research-actions">
                      <button
                        className="button primary"
                        disabled={
                          !reviewAcknowledged ||
                          !reviewNote.trim() ||
                          selected.freshness !== "CURRENT" ||
                          selected.temporalScope === "EXPIRED" ||
                          !!selected.insightIssue
                        }
                        onClick={() => void review("ACCEPTED")}
                      >
                        Accept evidence
                      </button>
                      <button
                        className="button"
                        disabled={!reviewAcknowledged || !reviewNote.trim()}
                        onClick={() => void review("REJECTED")}
                      >
                        Reject evidence
                      </button>
                    </div>
                  </fieldset>
                )}
                {!canReview && (
                  <p className="small-copy">
                    Owners, admins and editors can review evidence.
                  </p>
                )}
              </>
            ) : (
              !busy &&
              !draft && (
                <div className="research-empty">
                  <BookOpen size={28} aria-hidden="true" />
                  <h2>Your research, with context</h2>
                  <p>
                    Select a record to inspect its source, observation time and
                    review status.
                  </p>
                </div>
              )
            )}
          </section>
        </div>
      )}
    </div>
  );
}
