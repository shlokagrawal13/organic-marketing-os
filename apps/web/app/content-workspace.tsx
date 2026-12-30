"use client";
import {
  strategyResearchCategories,
  ResearchSelection,
} from "../../../packages/core/research-selection";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useRef,
} from "react";
import {
  Plus,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Copy,
  Sparkles,
  Search,
  Check,
  CheckCircle2,
  Clock3,
  MessageSquare,
  FileText,
  CalendarDays,
  FolderOpen,
  Download,
  Archive,
  TriangleAlert,
  X,
  Play,
  Layers3,
} from "lucide-react";
import { api, download } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import AnalyticsPanel from "./analytics-panel";
import ContentCalendarPanel, {
  type CalendarEditorTarget,
  type CalendarReturnState,
} from "./content-calendar-panel";
import { useDraftPersistence } from "./use-draft-persistence";
import { createWriteTracker } from "./workspace-switch-guards";
import { RenderPanel } from "./media-workspace";
import YoutubePolicyReview from "./youtube-policy-review";
import { CaptionEditor } from "./caption-editor";
import { serializeCueState } from "./caption-editor-helpers";
import type { SceneSubtitleBinding } from "./scene-subtitle-helpers";
import StrategyResearch from "./strategy-research";
import StrategyRecommendations from "./strategy-recommendations";
import {
  sceneTimeline as timeline,
  timelineTime,
} from "../../../packages/core/captions";
import { moveSceneRelative } from "../../../packages/core/scene-order";
import {
  createBlankScene,
  describeDurationImpact,
  duplicateSceneDeep,
  isSupportedTransitionValue,
  MAX_RENDER_SCENES,
  MAX_RENDER_TOTAL_SECONDS,
  parseSceneDurationDraft,
  sceneContentSignature,
  totalScenesDuration,
  type StudioScene,
} from "../../../packages/core/video-studio";
import {
  canRedo,
  canUndo,
  createEditorHistory,
  isHistoryDirty,
  markHistorySaved,
  recordHistoryEdit,
  redoHistory,
  undoHistory,
  type EditorHistoryState,
} from "../../../packages/core/editor-history";
import {
  evaluateVideoEditorChecks,
  type EditorCheckAction,
} from "../../../packages/core/video-editor-checks";
import {
  DEVICE_SAFE_TEXT_PLACEMENT,
  type RenderTextPlacement,
} from "../../../packages/core/render-text-placement";
import { SceneTimeline } from "./scene-timeline";
import { DraftPreviewPlayer } from "./draft-preview-player";
import { EditorHistoryBar } from "./editor-history-bar";
import { RevisionHistoryPanel } from "./revision-history-panel";
import { VideoEditorChecksPanel } from "./video-editor-checks-panel";
import { SceneAiPanel, type SceneJobBinding } from "./scene-ai-panel";
import { SceneAssetPicker } from "./scene-asset-picker";
import {
  AsrTranscriptPanel,
  type AsrExpectedSource,
} from "./asr-transcript-panel";
type Any = Record<string, any>;
import {
  useCampaignOptions,
  validateCampaignCursor,
  validateCampaignRows,
} from "./use-campaign-options";
type ClaimResolutionState = {
  disposition: "EVIDENCE" | "OWNER_OVERRIDE";
  sourceUrl?: string;
  sourceLabel?: string;
  checkedAt?: string;
  overrideReason?: string;
  acknowledged: boolean;
};
const draftFields = [
  "title",
  "platform",
  "format",
  "hook",
  "body",
  "cta",
  "scenes",
  "campaignId",
  "plannedAt",
];
const emptyDraft = {
  title: "",
  platform: "LinkedIn",
  format: "Text",
  hook: "",
  body: "",
  cta: "",
  scenes: [],
  campaignId: null,
  plannedAt: null,
};
const pick = (item: Any) =>
  Object.fromEntries(
    draftFields.map((k) => [
      k,
      item[k] ?? emptyDraft[k as keyof typeof emptyDraft],
    ]),
  );
const platforms = [
  "Instagram",
  "Facebook",
  "YouTube",
  "LinkedIn",
  "X",
  "Telegram",
  "Pinterest",
  "TikTok",
];
function Status({ value }: { value: string }) {
  return (
    <span className={`status status-${value.toLowerCase()}`}>
      {value.toLowerCase().replaceAll("_", " ")}
    </span>
  );
}
function Blank({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Layers3 size={23} />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
const inputTime = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
export default function ContentWorkspace({
  base,
  workspaceTimezone,
  view,
  role,
  onNavigate,
  onDirtyChange,
  onWritePendingChange,
  initialContentId,
  initialCampaignId,
  initialAiJobId,
}: {
  base: string;
  workspaceTimezone?: string | null;
  view: string;
  role: string;
  onNavigate: (v: string) => void;
  onDirtyChange: (v: boolean) => void;
  onWritePendingChange?: (pending: boolean) => void;
  initialContentId?: string;
  initialCampaignId?: string;
  initialAiJobId?: string;
}) {
  const [items, setItems] = useState<Any[]>([]),
    [assets, setAssets] = useState<Any[]>([]),
    [total, setTotal] = useState(0),
    [campaigns, setCampaigns] = useState<Any[]>([]),
    [campaignError, setCampaignError] = useState(""),
    [jobs, setJobs] = useState<Any[]>([]),
    [aiStatus, setAiStatus] = useState<Any>({ configured: false, usage: [] }),
    [loading, setLoading] = useState(true),
    [actionBusy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<Any | null>(null),
    [draft, setDraft] = useState<Any>(emptyDraft),
    [dirty, setDirty] = useState(false),
    [filter, setFilter] = useState("All"),
    [query, setQuery] = useState(""),
    [ack, setAck] = useState(false),
    [claimResolutions, setClaimResolutions] = useState<
      Record<string, ClaimResolutionState>
    >({}),
    [comment, setComment] = useState(""),
    [rejection, setRejection] = useState("");
  const [prompt, setPrompt] = useState(""),
    [task, setTask] = useState("content"),
    [scenePrompts, setScenePrompts] = useState<Record<string, string>>({}),
    [rejectedSceneJobIds, setRejectedSceneJobIds] = useState<
      Record<string, boolean>
    >({}),
    [sceneJobBindings, setSceneJobBindings] = useState<
      Record<string, SceneJobBinding>
    >({}),
    [draftInstanceId, setDraftInstanceId] = useState(() =>
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `draft-${Math.random().toString(36).slice(2)}`,
    ),
    [selectedSceneId, setSelectedSceneId] = useState<string | null>(null),
    [playhead, setPlayhead] = useState(0),
    [durationDrafts, setDurationDrafts] = useState<Record<string, string>>({}),
    [durationErrors, setDurationErrors] = useState<Record<string, string>>({}),
    [assetPickerTarget, setAssetPickerTarget] = useState<{
      sceneId: string;
      mode: "visual" | "audio";
    } | null>(null),
    [reconcileMessage, setReconcileMessage] = useState(""),
    [previewRenderOptions, setPreviewRenderOptions] = useState<{
      aspect: string;
      resolution: string;
      textPlacement?: RenderTextPlacement;
      captions: boolean;
      background: string;
      musicAssetId: string | null;
      musicVolume: number;
    }>({
      aspect: "9:16",
      resolution: "720",
      textPlacement: DEVICE_SAFE_TEXT_PLACEMENT,
      captions: true,
      background: "#183c2b",
      musicAssetId: null,
      musicVolume: 0.12,
    }),
    [historyState, setHistoryState] = useState<EditorHistoryState<Any>>(() =>
      createEditorHistory({
        scopeKey: "init",
        initialDraft: emptyDraft,
        isNewUnsaved: true,
      }),
    ),
    [month, setMonth] = useState(
      new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    );
  const editorFormRef = useRef<HTMLFormElement>(null);
  const hookInputRef = useRef<HTMLTextAreaElement>(null);
  const ctaInputRef = useRef<HTMLInputElement>(null);
  const baseRef = useRef(base);
  baseRef.current = base;
  const detailRef = useRef<Any | null>(detail);
  detailRef.current = detail;
  const draftInstanceIdRef = useRef(draftInstanceId);
  draftInstanceIdRef.current = draftInstanceId;
  const sceneJobScopeRef = useRef<Record<string, SceneJobBinding>>({});
  const inFlightQueueRef = useRef<Set<string>>(new Set());
  const jobsReqSeqRef = useRef(0);
  const nextDraftInstanceId = () => {
    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `draft-${Math.random().toString(36).slice(2)}`;
    draftInstanceIdRef.current = id;
    setDraftInstanceId(id);
    return id;
  };
  const clearAiSessionState = useCallback(() => {
    jobsReqSeqRef.current += 1;
    sceneJobScopeRef.current = {};
    inFlightQueueRef.current.clear();
    setJobs([]);
    setAiStatus({ configured: false, usage: [] });
    setSceneJobBindings({});
    setRejectedSceneJobIds({});
    setScenePrompts({});
  }, []);
  const refreshAiJobs = useCallback(
    async (reqBase: string, includeStatus = false) => {
      const seq = ++jobsReqSeqRef.current;
      try {
        const nextJobs = await api(reqBase + "/ai/jobs");
        if (seq !== jobsReqSeqRef.current || reqBase !== baseRef.current)
          return;
        setJobs(nextJobs);
        if (includeStatus) {
          const nextStatus = await api(reqBase + "/ai/status");
          if (seq !== jobsReqSeqRef.current || reqBase !== baseRef.current)
            return;
          setAiStatus(nextStatus);
        }
      } catch (e) {
        if (seq !== jobsReqSeqRef.current || reqBase !== baseRef.current)
          return;
        if (accessDenied(e)) {
          clearAiSessionState();
          setDetail(null);
          detailRef.current = null;
          setDirty(false);
          dirtyRef.current = false;
          setError("Workspace AI access is unavailable.");
        }
      }
    },
    [clearAiSessionState],
  );
  // Pointer previews must never enter the persisted draft or undo history.
  const [resizePreview, setResizePreview] = useState<{
    source: StudioScene[];
    scenes: StudioScene[];
  } | null>(null);
  const displayScenes =
    resizePreview && resizePreview.source === draft.scenes
      ? resizePreview.scenes
      : draft.scenes;
  const draftRef = useRef<Any>(draft);
  draftRef.current = draft;
  const selectedSceneIdRef = useRef<string | null>(selectedSceneId);
  selectedSceneIdRef.current = selectedSceneId;
  const historyStateRef = useRef(historyState);
  historyStateRef.current = historyState;
  const [researchSelection, setResearchSelection] = useState<ResearchSelection>(
    { categories: [], market: "", language: "" },
  );
  const campaignDialog = useRef<HTMLDialogElement>(null);
  const campaignFormRef = useRef<HTMLFormElement>(null);
  const campaignSubmitting = useRef(false);
  const campaignAttempt = useRef<{
    base: string;
    body: {
      name: string;
      goal: string;
      audience: string;
      description: string;
      startsAt: string | null;
      endsAt: string | null;
      requestKey: string;
    };
  } | null>(null);
  const [campaignCursor, setCampaignCursor] = useState<string | null>(null);
  const [moreError, setMoreError] = useState("");
  const [campaignSaveError, setCampaignSaveError] = useState("");
  const [creationUncertain, setCreationUncertain] = useState(false);
  const newCampaignBtnRef = useRef<HTMLButtonElement>(null);
  const addSceneBtnRef = useRef<HTMLButtonElement>(null);
  const sceneActionRefs = useRef<
    Record<
      string,
      {
        earlier?: HTMLButtonElement | null;
        later?: HTMLButtonElement | null;
        remove?: HTMLButtonElement | null;
      }
    >
  >({});
  const [calendarPending, setCalendarPending] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const calendarPendingRef = useRef(false);
  calendarPendingRef.current = calendarPending;
  const reportCalendarPending = useCallback(
    (value: boolean) => {
      calendarPendingRef.current = value;
      setCalendarPending(value);
      onDirtyChange(dirtyRef.current || value);
    },
    [onDirtyChange],
  );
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
  const persistenceWriteReleaseRef = useRef<(() => void) | null>(null);
  const calendarWriteReleaseRef = useRef<(() => void) | null>(null);
  const renderWriteReleaseRef = useRef<(() => void) | null>(null);
  const reportCalendarWritePending = useCallback((writing: boolean) => {
    if (writing) {
      if (!calendarWriteReleaseRef.current) {
        calendarWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (calendarWriteReleaseRef.current) {
      calendarWriteReleaseRef.current();
      calendarWriteReleaseRef.current = null;
    }
  }, []);
  const reportRenderWritePending = useCallback((writing: boolean) => {
    if (writing) {
      if (!renderWriteReleaseRef.current) {
        renderWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (renderWriteReleaseRef.current) {
      renderWriteReleaseRef.current();
      renderWriteReleaseRef.current = null;
    }
  }, []);
  useEffect(() => {
    const tracker = writeTrackerRef.current;
    return () => {
      persistenceWriteReleaseRef.current = null;
      calendarWriteReleaseRef.current = null;
      renderWriteReleaseRef.current = null;
      tracker?.clear();
    };
  }, [base]);
  const selectionGeneration = useRef(0);
  const draggedSceneId = useRef<string | null>(null);
  const scenePointerDrag = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const [sceneDragActive, setSceneDragActive] = useState(false);
  const [sceneDropTarget, setSceneDropTarget] = useState<{
    id: string;
    position: "before" | "after";
  } | null>(null);
  const [sceneReorderAnnouncement, setSceneReorderAnnouncement] = useState("");
  const [notificationAiJob, setNotificationAiJob] = useState<{
    base: string;
    id: string;
    job: Any;
  } | null>(null);
  const editable = ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role),
    approver = ["OWNER", "ADMIN", "EDITOR"].includes(role);
  const editorCampaigns = useCampaignOptions(
    base,
    detail?.item.id,
    draft.campaignId,
  );
  const persistence = useDraftPersistence({
    base,
    scope: `${base}:${view}:${selectionGeneration.current}:${detail?.item.id ?? "new"}`,
    item: detail?.item,
    draft,
    dirty,
    editable,
    busy: actionBusy,
    pauseAutomatic: sceneDragActive,
    onSaved(data, unchanged) {
      detailRef.current = data;
      setDetail(data);
      const savedPicked = pick(data.item);
      if (unchanged) {
        draftRef.current = savedPicked;
        setDraft(savedPicked);
        hydrateClaimResolutions(data);
        setDurationDrafts({});
        setDurationErrors({});
      }
      setHistoryState((prev) => markHistorySaved(prev, savedPicked));
      setReconcileMessage("");
      setDirty(!unchanged);
      setAck(false);
      setError("");
      setNotice(unchanged ? "Draft saved." : "");
      setItems((previous) => {
        const updated = {
          ...data.item,
          campaign:
            editorCampaigns.options.find(
              (campaign) => campaign.id === data.item.campaignId,
            ) || null,
        };
        const exists = previous.some((item) => item.id === data.item.id);
        const next = exists
          ? previous.map((item) =>
              item.id === data.item.id ? { ...item, ...updated } : item,
            )
          : [updated, ...previous];
        return next.sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        );
      });
      if (!detail?.item.id) setTotal((total) => total + 1);
    },
  });
  const busy = actionBusy || persistence.saving;
  useLayoutEffect(() => {
    if (persistence.saving) {
      if (!persistenceWriteReleaseRef.current) {
        persistenceWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (persistenceWriteReleaseRef.current) {
      persistenceWriteReleaseRef.current();
      persistenceWriteReleaseRef.current = null;
    }
  }, [persistence.saving]);
  const appendedHeading = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (appendedHeading.current) {
      document
        .getElementById("campaign-heading-" + appendedHeading.current)
        ?.focus();
      appendedHeading.current = null;
    }
  }, [campaigns]);
  async function loadMoreCampaigns() {
    if (!campaignCursor || pendingLoad.current || busy) return;
    const controller = new AbortController();
    pendingLoad.current = controller;
    setLoading(true);
    setMoreError("");
    try {
      const page = await api(
        base +
          "/campaigns/directory/page?after=" +
          encodeURIComponent(campaignCursor),
        "GET",
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      validateCampaignRows(page.items, base);
      validateCampaignCursor(page.nextCursor, page.items);
      const seen = new Set(campaigns.map((c) => c.id));
      if (page.items.some((c: Any) => seen.has(c.id)))
        throw new Error("Repeated campaign.");
      setCampaigns((previous) => [...previous, ...page.items]);
      setCampaignCursor(page.nextCursor);
      const first = page.items[0]?.id;
      appendedHeading.current = first ?? null;
    } catch (err) {
      if (controller.signal.aborted) return;
      if (accessDenied(err)) {
        setCampaigns([]);
        setCampaignCursor(null);
        setItems([]);
        setJobs([]);
        setAssets([]);
        setTotal(0);
        setAiStatus({ configured: false, usage: [] });
        setCampaignError("Campaign access is unavailable.");
      } else if ((err as { status?: number })?.status === 400) {
        setCampaignCursor(null);
        setCampaignError("Campaign list changed. Reload from the first page.");
      } else setMoreError("Could not load more campaigns. Try again.");
    } finally {
      if (pendingLoad.current === controller) {
        pendingLoad.current = null;
        setLoading(false);
      }
    }
  }
  const pendingLoad = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    pendingLoad.current?.abort();
    const controller = new AbortController();
    pendingLoad.current = controller;
    const get = (path: string) =>
      api(base + path, "GET", undefined, controller.signal);
    setLoading(true);
    setCampaignError("");
    setMoreError("");
    setCampaignCursor(null);
    try {
      const [c, page, j, s, a] = await readProtectedSnapshot([
        get("/content?take=100"),
        initialCampaignId
          ? get("/campaigns/" + encodeURIComponent(initialCampaignId)).then(
              (c) => ({ items: [c], nextCursor: null }),
            )
          : view === "campaigns"
            ? get("/campaigns/directory/page")
            : Promise.resolve({ items: [], nextCursor: null }),
        get("/ai/jobs"),
        get("/ai/status"),
        get("/assets?take=100"),
      ]);
      if (controller.signal.aborted) return;
      const ca = page.items;
      validateCampaignRows(ca, base, initialCampaignId);
      if (view === "campaigns") validateCampaignCursor(page.nextCursor, ca);
      setCampaignCursor(page.nextCursor);
      setItems(c.items);
      setTotal(c.total);
      setCampaigns(ca);
      setJobs(j);
      setAiStatus(s);
      setAssets(a.items);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (accessDenied(e)) {
        controller.abort();
        setCampaigns([]);
        setItems([]);
        setTotal(0);
        setAssets([]);
        clearAiSessionState();
        setDetail(null);
        detailRef.current = null;
        setDirty(false);
        dirtyRef.current = false;
      }
      if (view === "campaigns") {
        setCampaigns([]);
        setCampaignError(
          accessDenied(e)
            ? "Campaign access is unavailable."
            : "Could not load campaigns. Try again.",
        );
      } else setError((e as Error).message);
    } finally {
      if (pendingLoad.current === controller) {
        pendingLoad.current = null;
        setLoading(false);
      }
    }
  }, [base, initialCampaignId, view, clearAiSessionState]);
  useEffect(() => {
    setResearchSelection({ categories: [], market: "", language: "" });
    clearAiSessionState();
    nextDraftInstanceId();
    setSelectedSceneId(null);
    setPlayhead(0);
    setDurationDrafts({});
    setDurationErrors({});
    setAssetPickerTarget(null);
    setReconcileMessage("");
    setResizePreview(null);
    setHistoryState(
      createEditorHistory({
        scopeKey: `${base}:reset`,
        initialDraft: emptyDraft,
        isNewUnsaved: true,
      }),
    );
  }, [base, clearAiSessionState]);
  useEffect(() => {
    void load();
    return () => pendingLoad.current?.abort();
  }, [load]);
  useLayoutEffect(() => {
    onDirtyChange(dirty || calendarPending);
  }, [dirty, calendarPending, onDirtyChange]);
  useEffect(() => {
    selectionGeneration.current++;
    detailRef.current = null;
    setDetail(null);
    setDirty(false);
    setError("");
    setNotice("");
  }, [view]);
  useEffect(() => {
    if (!initialContentId) return;
    let active = true;
    const generation = ++selectionGeneration.current;
    api(base + "/content/" + initialContentId)
      .then((data) => {
        if (!active || generation !== selectionGeneration.current) return;
        setDetail(data);
        const loadedDraft = pick(data.item);
        setDraft(loadedDraft);
        setSelectedSceneId(loadedDraft.scenes?.[0]?.id ?? null);
        setPlayhead(0);
        setDurationDrafts({});
        setDurationErrors({});
        setReconcileMessage("");
        setHistoryState(
          createEditorHistory({
            scopeKey: `${base}:${data.item.id}:${generation}`,
            initialDraft: loadedDraft,
            selectedSceneId: loadedDraft.scenes?.[0]?.id ?? null,
          }),
        );
        hydrateClaimResolutions(data);
        setDirty(false);
      })
      .catch((e) => {
        if (active && generation === selectionGeneration.current)
          setError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [base, initialContentId]);
  useEffect(() => {
    if (!initialAiJobId) return;
    let active = true;
    api(base + "/ai/jobs/" + initialAiJobId)
      .then((job) => {
        if (active) setNotificationAiJob({ base, id: initialAiJobId, job });
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [base, initialAiJobId]);
  const hasNotificationAiJob =
    !!initialAiJobId &&
    (jobs.some((job) => job.id === initialAiJobId) ||
      (notificationAiJob?.base === base &&
        notificationAiJob.id === initialAiJobId));
  const historyJobs =
    initialAiJobId &&
    !jobs.some((job) => job.id === initialAiJobId) &&
    notificationAiJob?.base === base &&
    notificationAiJob.id === initialAiJobId
      ? [notificationAiJob.job, ...jobs]
      : jobs;
  useEffect(() => {
    if (!hasNotificationAiJob || !initialAiJobId) return;
    const card = document.getElementById(`ai-job-${initialAiJobId}`);
    card?.scrollIntoView({ block: "center" });
  }, [base, hasNotificationAiJob, initialAiJobId]);
  useEffect(() => {
    if (!jobs.some((j) => ["QUEUED", "RUNNING"].includes(j.status))) return;
    const reqBase = base;
    const timer = setInterval(() => {
      void refreshAiJobs(reqBase, true);
    }, 2000);
    return () => clearInterval(timer);
  }, [base, jobs, refreshAiJobs]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty || calendarPending) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, calendarPending]);
  async function run(fn: () => Promise<any>, message = "") {
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      releaseWrite();
      setBusy(false);
    }
  }
  function edit(
    k: string,
    v: any,
    options?: {
      coalesceKey?: string | null;
      label?: string;
      forceNewEntry?: boolean;
      selectedSceneId?: string | null;
    },
  ) {
    const nextDraft = { ...draftRef.current, [k]: v };
    draftRef.current = nextDraft;
    setDraft(nextDraft);
    const nextHistory = recordHistoryEdit(historyStateRef.current, nextDraft, {
      coalesceKey: options?.coalesceKey ?? null,
      label: options?.label ?? `Edit ${k}`,
      forceNewEntry: options?.forceNewEntry,
      selectedSceneId: options?.selectedSceneId,
    });
    historyStateRef.current = nextHistory;
    setHistoryState(nextHistory);
    const nextDirty = isHistoryDirty(nextHistory);
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
    onDirtyChange(nextDirty || calendarPendingRef.current);
    setAck(false);
    setReconcileMessage("");
  }
  const applyUndo = useCallback(() => {
    const next = undoHistory(historyStateRef.current);
    if (next === historyStateRef.current) return;
    historyStateRef.current = next;
    setHistoryState(next);
    draftRef.current = next.present.draft;
    setDraft(next.present.draft);
    setSelectedSceneId(next.present.selectedSceneId);
    setDurationDrafts({});
    setDurationErrors({});
    const nextDirty = isHistoryDirty(next);
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
    onDirtyChange(nextDirty || calendarPendingRef.current);
    setAck(false);
  }, [onDirtyChange]);
  const applyRedo = useCallback(() => {
    const next = redoHistory(historyStateRef.current);
    if (next === historyStateRef.current) return;
    historyStateRef.current = next;
    setHistoryState(next);
    draftRef.current = next.present.draft;
    setDraft(next.present.draft);
    setSelectedSceneId(next.present.selectedSceneId);
    setDurationDrafts({});
    setDurationErrors({});
    const nextDirty = isHistoryDirty(next);
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
    onDirtyChange(nextDirty || calendarPendingRef.current);
    setAck(false);
  }, [onDirtyChange]);
  const focusSceneInInspector = useCallback((sceneId: string, focus = true) => {
    setSelectedSceneId(sceneId);
    if (!focus) return;
    const trigger = document.activeElement;
    requestAnimationFrame(() => {
      // The trigger can become disabled at the last scene. Respect a user
      // who has already moved to the seek slider or another control.
      const current = document.activeElement;
      if (current !== trigger && current !== document.body) return;
      const card = document.getElementById(`scene-${sceneId}`);
      if (!card) return;
      card.scrollIntoView?.({ block: "nearest" });
      const purposeInput = card.querySelector<HTMLInputElement>(
        'input[data-scene-purpose="true"]',
      );
      if (purposeInput && !purposeInput.disabled) purposeInput.focus();
    });
  }, []);
  const handleTimelineResize = useCallback(
    (
      sceneIndex: number,
      nextDuration: number,
      phase: "move" | "commit" | "cancel",
      originalDuration: number,
    ) => {
      const currentScenes = draftRef.current.scenes as StudioScene[];
      if (phase !== "move") setResizePreview(null);
      const targetScene = currentScenes[sceneIndex];
      if (!targetScene || phase === "cancel") return;
      const scenes = currentScenes.map((scene, index) =>
        index === sceneIndex ? { ...scene, duration: nextDuration } : scene,
      );
      if (phase === "move") {
        setResizePreview({ source: currentScenes, scenes });
        return;
      }
      if (nextDuration === originalDuration) return;
      const finalDraft = { ...draftRef.current, scenes };
      const nextHistory = recordHistoryEdit(
        historyStateRef.current,
        finalDraft,
        {
          label: `Resize scene ${sceneIndex + 1} duration`,
          forceNewEntry: true,
          selectedSceneId: targetScene.id,
        },
      );
      historyStateRef.current = nextHistory;
      setHistoryState(nextHistory);
      draftRef.current = finalDraft;
      setDraft(finalDraft);
      setDurationDrafts((prev) => ({
        ...prev,
        [targetScene.id]: String(nextDuration),
      }));
      setDurationErrors((prev) => {
        const copy = { ...prev };
        delete copy[targetScene.id];
        return copy;
      });
      const nextDirty = isHistoryDirty(nextHistory);
      dirtyRef.current = nextDirty;
      setDirty(nextDirty);
      onDirtyChange(nextDirty || calendarPendingRef.current);
      setAck(false);
    },
    [onDirtyChange],
  );
  useEffect(() => {
    if (!detail || !editable || detail.item.status === "ARCHIVED") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const target = event.target as HTMLElement | null;
      const inEditorForm =
        !target ||
        target === document.body ||
        Boolean(editorFormRef.current?.contains(target));
      if (!inEditorForm) return;
      if (key === "z" && !event.shiftKey) {
        if (!canUndo(historyStateRef.current)) return;
        event.preventDefault();
        applyUndo();
      } else {
        if (!canRedo(historyStateRef.current)) return;
        event.preventDefault();
        applyRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detail, editable, applyUndo, applyRedo]);
  function reorderSceneAtDropTarget(
    targetId: string,
    position: "before" | "after",
  ) {
    const sourceId = draggedSceneId.current;
    scenePointerDrag.current = null;
    draggedSceneId.current = null;
    setSceneDragActive(false);
    setSceneDropTarget(null);
    if (
      !sourceId ||
      !detail ||
      busy ||
      !editable ||
      detail.item.status === "ARCHIVED"
    )
      return;

    const scenes = moveSceneRelative(
      draft.scenes,
      sourceId,
      targetId,
      position,
    );
    if (scenes === draft.scenes) return;
    edit("scenes", scenes);
    const nextPosition =
      scenes.findIndex((scene: Any) => scene.id === sourceId) + 1;
    setSceneReorderAnnouncement(
      `Scene moved to position ${nextPosition}. Save the draft to keep the new order.`,
    );
  }
  const reorderSceneAtDropTargetRef = useRef(reorderSceneAtDropTarget);
  reorderSceneAtDropTargetRef.current = reorderSceneAtDropTarget;
  useEffect(() => {
    function clearPointerDrag() {
      scenePointerDrag.current = null;
      draggedSceneId.current = null;
      setSceneDragActive(false);
      setSceneDropTarget(null);
    }
    function dropTargetAt(x: number, y: number, sourceId: string) {
      const target = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>(".scene-card");
      const targetId = target?.dataset.sceneId;
      if (!target || !targetId || targetId === sourceId) return null;
      const bounds = target.getBoundingClientRect();
      return {
        id: targetId,
        position: (y < bounds.top + bounds.height / 2 ? "before" : "after") as
          "before" | "after",
      };
    }
    function onPointerMove(event: PointerEvent) {
      const drag = scenePointerDrag.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.active) {
        if (
          Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <
          6
        )
          return;
        drag.active = true;
      }
      event.preventDefault();
      const target = dropTargetAt(event.clientX, event.clientY, drag.id);
      setSceneDropTarget((previous) =>
        previous?.id === target?.id && previous?.position === target?.position
          ? previous
          : target,
      );
    }
    function onPointerUp(event: PointerEvent) {
      const drag = scenePointerDrag.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const target = drag.active
        ? dropTargetAt(event.clientX, event.clientY, drag.id)
        : null;
      if (target)
        reorderSceneAtDropTargetRef.current(target.id, target.position);
      else clearPointerDrag();
    }
    function onPointerCancel(event: PointerEvent) {
      if (scenePointerDrag.current?.pointerId === event.pointerId)
        clearPointerDrag();
    }
    window.addEventListener("pointermove", onPointerMove, {
      capture: true,
      passive: false,
    });
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    window.addEventListener("blur", clearPointerDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      window.removeEventListener("blur", clearPointerDrag);
    };
  }, []);
  function hydrateClaimResolutions(data: Any) {
    const saved = new Map(
      (data.claimReview?.resolutions || []).map((resolution: Any) => [
        resolution.claimId,
        resolution,
      ]),
    );
    setClaimResolutions(
      Object.fromEntries(
        (data.claimPolicy?.claims || []).map((claim: Any) => [
          claim.id,
          saved.get(claim.id) || {
            disposition: "EVIDENCE",
            sourceUrl: "",
            sourceLabel: "",
            acknowledged: false,
          },
        ]),
      ),
    );
  }
  const [calendarReturn, setCalendarReturn] = useState<CalendarReturnState>();
  const planField = useRef<HTMLInputElement>(null);
  const reviewField = useRef<HTMLInputElement>(null);
  const focusTarget = useRef<"plan" | "review" | null>(null);
  useEffect(() => {
    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === "plan") planField.current?.focus();
    if (target === "review") reviewField.current?.focus();
  }, [detail]);
  async function open(
    id: string,
    target?: CalendarEditorTarget,
    signal = target?.signal,
  ) {
    const generation = ++selectionGeneration.current;
    const data = await api(
      base + `/content/${id}`,
      "GET",
      undefined,
      signal,
    ).catch((error) => {
      if (signal?.aborted || generation !== selectionGeneration.current) return;
      throw error;
    });
    if (generation !== selectionGeneration.current || signal?.aborted) return;
    if (target) {
      const { item } = target;
      if (
        data.item?.id !== item.id ||
        base !== "/workspaces/" + data.item.organizationId ||
        data.item.revision !== item.revision ||
        data.item.status !== item.status ||
        !(item.status === "DRAFT"
          ? editable
          : item.status === "REVIEW" && approver)
      ) {
        throw new Error(
          "This calendar entry changed. Refresh the calendar before continuing.",
        );
      }
      focusTarget.current = item.status === "DRAFT" ? "plan" : "review";
    }
    setRejection("");
    nextDraftInstanceId();
    detailRef.current = data;
    setDetail(data);
    const loadedDraft = pick(data.item);
    draftRef.current = loadedDraft;
    setDraft(loadedDraft);
    setSelectedSceneId(loadedDraft.scenes?.[0]?.id ?? null);
    setPlayhead(0);
    setDurationDrafts({});
    setDurationErrors({});
    setReconcileMessage("");
    setAssetPickerTarget(null);
    const nextHistory = createEditorHistory({
      scopeKey: `${base}:${data.item.id}:${generation}`,
      initialDraft: loadedDraft,
      selectedSceneId: loadedDraft.scenes?.[0]?.id ?? null,
    });
    historyStateRef.current = nextHistory;
    setHistoryState(nextHistory);
    hydrateClaimResolutions(data);
    setDirty(false);
    setAck(false);
  }
  function create(initial: Any = emptyDraft) {
    const generation = ++selectionGeneration.current;
    nextDraftInstanceId();
    const picked = pick(initial);
    draftRef.current = picked;
    setDraft(picked);
    setSelectedSceneId(picked.scenes?.[0]?.id ?? null);
    setPlayhead(0);
    setDurationDrafts({});
    setDurationErrors({});
    setReconcileMessage("");
    setAssetPickerTarget(null);
    const nextHistory = createEditorHistory({
      scopeKey: `${base}:new:${generation}`,
      initialDraft: picked,
      selectedSceneId: picked.scenes?.[0]?.id ?? null,
      isNewUnsaved: true,
    });
    historyStateRef.current = nextHistory;
    setHistoryState(nextHistory);
    const newDetail = {
      item: { id: null, status: "DRAFT", revision: 0 },
      versions: [],
      comments: [],
      quality: null,
    };
    detailRef.current = newDetail;
    setDetail(newDetail);
    dirtyRef.current = true;
    setDirty(true);
    onDirtyChange(true);
    setAck(false);
    setClaimResolutions({});
  }
  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    await persistence.save();
  }
  async function transition(action: string, extra: Any = {}) {
    await run(
      async () => {
        await api(base + `/content/${detail?.item.id}/${action}`, "POST", {
          revision: detail?.item.revision,
          ...extra,
        });
        await open(detail!.item.id);
        await load();
      },
      action === "approve"
        ? "Content approved."
        : action === "review"
          ? "Content sent for review."
          : action === "reject"
            ? "Draft returned with feedback."
            : "Content archived.",
    );
  }
  function setClaimResolution(
    claimId: string,
    patch: Partial<ClaimResolutionState>,
  ) {
    setClaimResolutions((current) => ({
      ...current,
      [claimId]: { ...current[claimId], ...patch },
    }));
  }
  const claimsReady = (detail?.claimPolicy?.claims || []).every(
    (claim: Any) => {
      const resolution = claimResolutions[claim.id];
      if (!resolution?.acknowledged) return false;
      if (resolution.disposition === "OWNER_OVERRIDE")
        return (resolution.overrideReason || "").trim().length >= 20;
      try {
        return (
          new URL(resolution.sourceUrl || "").protocol === "https:" &&
          (resolution.sourceLabel || "").trim().length >= 3
        );
      } catch {
        return false;
      }
    },
  );
  async function saveClaimReview() {
    if (!detail) return;
    const current = detail;
    await run(async () => {
      await api(base + `/content/${current.item.id}/claim-review`, "POST", {
        revision: current.item.revision,
        policyVersion: current.claimPolicy.policyVersion,
        claimSetFingerprint: current.claimPolicy.claimSetFingerprint,
        resolutions: current.claimPolicy.claims.map((claim: Any) => {
          const resolution = claimResolutions[claim.id];
          return resolution.disposition === "OWNER_OVERRIDE"
            ? {
                claimId: claim.id,
                disposition: "OWNER_OVERRIDE",
                overrideReason: resolution.overrideReason,
                acknowledged: true,
              }
            : {
                claimId: claim.id,
                disposition: "EVIDENCE",
                sourceUrl: resolution.sourceUrl,
                sourceLabel: resolution.sourceLabel,
                checkedAt: resolution.checkedAt || new Date().toISOString(),
                acknowledged: true,
              };
        }),
      });
      await open(current.item.id);
    }, "Claim evidence saved for this revision.");
  }
  async function generate(kind: string, text: string, scene?: Any) {
    // Capture exact workspace/item/draft/revision/scene scope synchronously
    // BEFORE any await so late responses can never bind to a different item.
    const reqBase = baseRef.current;
    const activeDetail = detailRef.current;
    const contentId: string | null = activeDetail?.item?.id ?? null;
    const contentRevision: number = activeDetail?.item?.revision ?? 0;
    const contentScopeKey = contentId
      ? `item:${contentId}`
      : `draft:${draftInstanceIdRef.current}`;
    const lockKey =
      kind === "scene" && scene?.id
        ? `${reqBase}:${contentScopeKey}:${scene.id}`
        : `${reqBase}:general:${kind}`;
    if (inFlightQueueRef.current.has(lockKey)) return;
    inFlightQueueRef.current.add(lockKey);
    const bindingTemplate: SceneJobBinding | null =
      kind === "scene" && scene?.id
        ? {
            base: reqBase,
            contentScopeKey,
            contentId,
            contentRevision,
            sceneId: String(scene.id),
            submittedSceneSignature: sceneContentSignature(scene),
            submittedPrompt: text,
          }
        : null;
    try {
      await run(async () => {
        const created = await api(reqBase + "/ai/jobs", "POST", {
          requestKey: crypto.randomUUID(),
          task: kind,
          prompt: text,
          ...(kind === "strategy" ? { researchSelection } : {}),
          ...(scene ? { scene } : {}),
          ...(aiStatus.credits?.mode === "credits"
            ? { maxCredits: aiStatus.credits.prices[kind] }
            : {}),
        });
        if (bindingTemplate && created?.id && reqBase === baseRef.current) {
          sceneJobScopeRef.current[created.id] = bindingTemplate;
          setSceneJobBindings((prev) => ({
            ...prev,
            [created.id]: bindingTemplate,
          }));
        }
        await refreshAiJobs(reqBase, true);
      }, "Generation queued. You can keep working while it runs.");
    } finally {
      inFlightQueueRef.current.delete(lockKey);
    }
  }
  async function reviewAgentJob(job: Any, decision: "approve" | "reject") {
    const note =
      decision === "reject"
        ? window.prompt("What should be corrected before generating again?")
        : "Human review completed in the workspace.";
    if (decision === "reject" && note === null) return;
    await run(
      async () => {
        await api(base + `/ai/jobs/${job.id}/review`, "POST", {
          decision,
          note: note || undefined,
        });
        await refreshAiJobs(baseRef.current, true);
      },
      decision === "approve"
        ? "Agent result approved."
        : "Agent result rejected.",
    );
  }
  const visible = items.filter(
    (i) =>
      (filter === "All" || i.status === filter) &&
      (!query ||
        `${i.title} ${i.body}`.toLowerCase().includes(query.toLowerCase())),
  );
  return (
    <div className="content-workspace">
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="inline-notice" role="status">
          <CheckCircle2 size={17} />
          {notice}
        </div>
      )}
      {detail ? (
        <>
          <div className="editor-top">
            <button
              className="text-button"
              onClick={() => {
                if (!dirty || confirm("Discard unsaved content changes?")) {
                  selectionGeneration.current++;
                  nextDraftInstanceId();
                  detailRef.current = null;
                  setDetail(null);
                  setDirty(false);
                }
              }}
            >
              <ArrowLeft size={17} />
              Back to content
            </button>
            <div>
              <Status value={detail.item.status} />
              <span className="muted">
                {dirty ? "Unsaved changes" : `Revision ${detail.item.revision}`}
              </span>
            </div>
          </div>
          <div className="page-heading">
            <div>
              <h1>
                {detail.item.id ? "Content editor" : "A new idea starts here."}
              </h1>
              <p>
                Shape the message, plan its timing and get it ready for review.
              </p>
            </div>
            <div className="button-row">
              <button
                className="button"
                onClick={() => download("content-draft.json", draft)}
              >
                <Download size={16} />
                Export
              </button>
              <button
                className="button primary"
                disabled={
                  busy ||
                  !editable ||
                  detail.item.status === "ARCHIVED" ||
                  persistence.failure?.kind === "conflict" ||
                  persistence.failure?.kind === "uncertain"
                }
                onClick={() => save()}
              >
                {busy ? "Saving…" : "Save draft"}
                <Check size={16} />
              </button>
            </div>
          </div>
          <div className="panel" aria-label="Draft save status">
            <p role="status" aria-live="polite">
              {persistence.saving
                ? "Saving draft…"
                : persistence.failure
                  ? "Autosave paused"
                  : persistence.eligible
                    ? dirty
                      ? "Unsaved changes — autosave in 2 seconds after editing stops."
                      : persistence.saved
                        ? "All changes saved."
                        : "Autosave is on for this saved draft."
                    : !editable
                      ? "Read-only access. Changes cannot be saved."
                      : !detail.item.id
                        ? "Save this new draft once to enable autosave."
                        : "Autosave is off outside Draft. Use Save draft to return edited content to Draft."}
            </p>
            {persistence.saving && (
              <p className="field-help">
                A save already in progress may still finish if you leave this
                editor.
              </p>
            )}
            {persistence.failure && (
              <div className="alert error" role="alert">
                {persistence.failure.message}
              </div>
            )}
            {persistence.failure && detail.item.id && (
              <div className="button-row">
                {persistence.failure.kind === "uncertain" && (
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        const server = await api(
                          base + `/content/${detail.item.id}`,
                          "GET",
                        );
                        const serverDraft = pick(server.item);
                        const matchesLocal =
                          JSON.stringify(serverDraft) ===
                          JSON.stringify(draftRef.current);
                        setReconcileMessage(
                          matchesLocal
                            ? `Server revision ${server.item.revision} already matches your local draft.`
                            : `Server is at revision ${server.item.revision} and differs from your local draft. Export local edits before reloading.`,
                        );
                      } catch {
                        setReconcileMessage(
                          "Could not reach the server to check saved state. Your local edits remain intact.",
                        );
                      }
                    }}
                  >
                    Check saved state
                  </button>
                )}
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Discard local edits and reload the latest saved revision? Export first if you need to keep them.",
                      )
                    ) {
                      void run(() => open(detail.item.id));
                    }
                  }}
                >
                  Reload latest saved revision
                </button>
              </div>
            )}
            {reconcileMessage && (
              <p role="status" className="field-help">
                {reconcileMessage}
              </p>
            )}
            <EditorHistoryBar
              canUndo={canUndo(historyState)}
              canRedo={canRedo(historyState)}
              undoCount={historyState.past.length}
              redoCount={historyState.future.length}
              lastUndoLabel={
                historyState.past[historyState.past.length - 1]?.label
              }
              lastRedoLabel={historyState.future[0]?.label}
              disabled={!editable || busy || detail.item.status === "ARCHIVED"}
              onUndo={applyUndo}
              onRedo={applyRedo}
            />
          </div>
          <div className="editor-layout">
            <form ref={editorFormRef} className="editor-fields" onSubmit={save}>
              <fieldset
                disabled={
                  !editable || actionBusy || detail.item.status === "ARCHIVED"
                }
              >
                <section className="panel">
                  <label>
                    Content title
                    <input
                      value={draft.title}
                      onChange={(e) =>
                        edit("title", e.target.value, {
                          coalesceKey: "title",
                          label: "Edit title",
                        })
                      }
                      maxLength={160}
                      required
                      placeholder="Give this idea a useful name"
                    />
                  </label>
                  <div className="form-grid">
                    <label>
                      Platform
                      <select
                        value={draft.platform}
                        onChange={(e) => edit("platform", e.target.value)}
                      >
                        {platforms.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Format
                      <select
                        value={draft.format}
                        onChange={(e) => edit("format", e.target.value)}
                      >
                        {["Text", "Image", "Carousel", "Video"].map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Hook
                    <textarea
                      ref={hookInputRef}
                      value={draft.hook}
                      onChange={(e) =>
                        edit("hook", e.target.value, {
                          coalesceKey: "hook",
                          label: "Edit hook",
                        })
                      }
                      maxLength={1000}
                      placeholder="The opening that earns attention"
                      rows={2}
                    />
                  </label>
                  <label>
                    Content / script
                    <textarea
                      className="copy-editor"
                      value={draft.body}
                      onChange={(e) => edit("body", e.target.value)}
                      maxLength={20000}
                      placeholder="Write the useful part. Be specific and stay true to your brand."
                    />
                  </label>
                  <label>
                    Call to action
                    <input
                      ref={ctaInputRef}
                      value={draft.cta}
                      onChange={(e) =>
                        edit("cta", e.target.value, {
                          coalesceKey: "cta",
                          label: "Edit call to action",
                        })
                      }
                      maxLength={1000}
                      placeholder="What should the reader do next?"
                    />
                  </label>
                  <div className="form-grid">
                    <div>
                      <label>
                        Campaign
                        <select
                          ref={editorCampaigns.picker}
                          disabled={editorCampaigns.disabled}
                          value={draft.campaignId || ""}
                          onChange={(e) =>
                            edit("campaignId", e.target.value || null)
                          }
                        >
                          <option value="">No campaign</option>
                          {editorCampaigns.missing && (
                            <option value={editorCampaigns.missing}>
                              {editorCampaigns.error
                                ? "Linked campaign unavailable"
                                : "Loading linked campaign…"}
                            </option>
                          )}
                          {editorCampaigns.options.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      {editorCampaigns.loading && (
                        <span role="status">Loading campaign options…</span>
                      )}
                      {editorCampaigns.error && (
                        <p role="alert">{editorCampaigns.error}</p>
                      )}
                      {editorCampaigns.cursor ? (
                        <button
                          type="button"
                          className="button"
                          ref={editorCampaigns.moreButton}
                          aria-disabled={editorCampaigns.loading}
                          onClick={editorCampaigns.more}
                        >
                          {editorCampaigns.error
                            ? "Retry more campaigns"
                            : "Load more campaigns"}
                        </button>
                      ) : (
                        editorCampaigns.error && (
                          <button
                            type="button"
                            className="button"
                            onClick={editorCampaigns.reload}
                          >
                            Retry campaign options
                          </button>
                        )
                      )}
                    </div>
                    <label>
                      Planned date and time
                      <input
                        type="datetime-local"
                        ref={planField}
                        value={inputTime(draft.plannedAt)}
                        onChange={(e) =>
                          edit(
                            "plannedAt",
                            e.target.value
                              ? new Date(e.target.value).toISOString()
                              : null,
                          )
                        }
                      />
                    </label>
                  </div>
                  <p className="field-help">
                    Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}
                    . Planning a date does not schedule a social publication.
                  </p>
                </section>
                {draft.format === "Video" && (
                  <section className="panel storyboard">
                    <div className="section-top">
                      <h3>Storyboard</h3>
                      <span className="pill">
                        {totalScenesDuration(draft.scenes)} seconds
                      </span>
                    </div>
                    <p className="small-copy">
                      Edit one scene at a time. Select uploaded media, save the
                      storyboard, then render your video below.
                    </p>
                    {draft.scenes.length > MAX_RENDER_SCENES && (
                      <div className="alert error" role="alert">
                        This draft has {draft.scenes.length} scenes; rendering
                        supports up to {MAX_RENDER_SCENES} scenes and{" "}
                        {MAX_RENDER_TOTAL_SECONDS} seconds.
                      </div>
                    )}
                    <p className="small-copy">
                      Drag scenes by their grip to reorder them. The Move
                      earlier and Move later buttons also work with a keyboard
                      or touch.
                    </p>
                    <p className="sr-only scene-reorder-status" role="status">
                      {sceneReorderAnnouncement}
                    </p>
                    <DraftPreviewPlayer
                      base={base}
                      scenes={displayScenes}
                      assets={
                        assets as Array<{
                          id: string;
                          kind: string;
                          name?: string;
                        }>
                      }
                      playhead={playhead}
                      previewOptions={previewRenderOptions}
                      onSeek={setPlayhead}
                      onSelectScene={(sceneId, focus) =>
                        focusSceneInInspector(sceneId, focus)
                      }
                    />
                    <SceneTimeline
                      resizeSource={draft.scenes}
                      scenes={displayScenes}
                      selectedSceneId={selectedSceneId}
                      playhead={playhead}
                      disabled={
                        !editable || busy || detail.item.status === "ARCHIVED"
                      }
                      onSelectScene={(sceneId, focus) =>
                        focusSceneInInspector(sceneId, focus)
                      }
                      onSeek={setPlayhead}
                      onResizeDuration={handleTimelineResize}
                      onAddFirstScene={() => {
                        const created = createBlankScene(crypto.randomUUID());
                        edit("scenes", [created], {
                          label: "Add first scene",
                          forceNewEntry: true,
                          selectedSceneId: created.id,
                        });
                        focusSceneInInspector(created.id, true);
                      }}
                    />
                    <div className="scene-timeline">
                      {timeline<Any & { duration: number }>(draft.scenes).map(
                        ({ scene, index, start, end }) => (
                          <a href={`#scene-${scene.id}`} key={scene.id}>
                            <span>{String(index + 1).padStart(2, "0")}</span>
                            {timelineTime(start)}–{timelineTime(end)}
                          </a>
                        ),
                      )}
                    </div>
                    {draft.scenes.map((s: Any, index: number) => {
                      const change = (
                        k: string,
                        v: any,
                        meta?: {
                          coalesce?: boolean;
                          label?: string;
                          forceNewEntry?: boolean;
                        },
                      ) =>
                        edit(
                          "scenes",
                          draftRef.current.scenes.map((sc: Any, i: number) =>
                            i === index ? { ...sc, [k]: v } : sc,
                          ),
                          {
                            coalesceKey: meta?.coalesce
                              ? `scene:${s.id}:${k}`
                              : null,
                            label:
                              meta?.label ?? `Edit scene ${index + 1} ${k}`,
                            forceNewEntry: meta?.forceNewEntry,
                            selectedSceneId: s.id,
                          },
                        );
                      const rawDurText =
                        durationDrafts[s.id] ??
                        (typeof s.duration === "number" &&
                        Number.isFinite(s.duration)
                          ? String(s.duration)
                          : "");
                      const audioMeta = s.audioAssetId
                        ? assets.find((a) => a.id === s.audioAssetId)
                        : undefined;
                      const timingImpact = describeDurationImpact(
                        draft.scenes,
                        index,
                        s.duration,
                        audioMeta?.duration ?? null,
                      );
                      return (
                        <div
                          className={`scene-card${
                            sceneDropTarget && sceneDropTarget.id === s.id
                              ? ` scene-drop-${sceneDropTarget.position}`
                              : ""
                          }`}
                          id={`scene-${s.id}`}
                          data-scene-id={s.id}
                          data-selected={
                            selectedSceneId === s.id ? "true" : undefined
                          }
                          key={s.id}
                          onFocus={() => setSelectedSceneId(s.id)}
                          onDragOver={(event) => {
                            if (
                              !draggedSceneId.current ||
                              draggedSceneId.current === s.id
                            )
                              return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                            const bounds =
                              event.currentTarget.getBoundingClientRect();
                            const position =
                              event.clientY < bounds.top + bounds.height / 2
                                ? "before"
                                : "after";
                            setSceneDropTarget((previous) =>
                              previous &&
                              previous.id === s.id &&
                              previous.position === position
                                ? previous
                                : { id: s.id, position },
                            );
                          }}
                          onDragLeave={(event) => {
                            if (
                              event.relatedTarget instanceof Node &&
                              event.currentTarget.contains(event.relatedTarget)
                            )
                              return;
                            setSceneDropTarget((previous) =>
                              previous?.id === s.id ? null : previous,
                            );
                          }}
                          onDrop={(event) => {
                            if (!draggedSceneId.current) return;
                            event.preventDefault();
                            const bounds =
                              event.currentTarget.getBoundingClientRect();
                            reorderSceneAtDropTarget(
                              s.id,
                              event.clientY < bounds.top + bounds.height / 2
                                ? "before"
                                : "after",
                            );
                          }}
                        >
                          <div className="section-top">
                            <div>
                              <h3>Scene {index + 1}</h3>
                              <small>
                                {timelineTime(
                                  draft.scenes
                                    .slice(0, index)
                                    .reduce(
                                      (total: number, scene: Any) =>
                                        total + (Number(scene.duration) || 0),
                                      0,
                                    ),
                                )}{" "}
                                start
                              </small>
                            </div>
                            <div className="scene-actions">
                              <button
                                type="button"
                                className="icon-button scene-drag-handle"
                                aria-label={`Drag scene ${index + 1} to reorder`}
                                title="Drag to reorder scenes"
                                draggable={
                                  editable &&
                                  !busy &&
                                  detail.item.status !== "ARCHIVED"
                                }
                                disabled={
                                  !editable ||
                                  busy ||
                                  detail.item.status === "ARCHIVED"
                                }
                                onPointerDown={(event) => {
                                  if (
                                    event.button !== 0 ||
                                    !event.isPrimary ||
                                    !editable ||
                                    busy ||
                                    detail.item.status === "ARCHIVED"
                                  )
                                    return;
                                  scenePointerDrag.current = {
                                    id: s.id,
                                    pointerId: event.pointerId,
                                    startX: event.clientX,
                                    startY: event.clientY,
                                    active: false,
                                  };
                                  draggedSceneId.current = s.id;
                                  setSceneDragActive(true);
                                  setSceneDropTarget(null);
                                  setSceneReorderAnnouncement("");
                                }}
                                onDragStart={(event) => {
                                  scenePointerDrag.current = null;
                                  draggedSceneId.current = s.id;
                                  setSceneDragActive(true);
                                  setSceneDropTarget(null);
                                  setSceneReorderAnnouncement("");
                                  event.dataTransfer.effectAllowed = "move";
                                  event.dataTransfer.setData(
                                    "text/plain",
                                    s.id,
                                  );
                                }}
                                onDragEnd={() => {
                                  draggedSceneId.current = null;
                                  setSceneDragActive(false);
                                  setSceneDropTarget(null);
                                }}
                              >
                                <GripVertical size={16} />
                              </button>
                              <button
                                ref={(el) => {
                                  sceneActionRefs.current[s.id] = {
                                    ...sceneActionRefs.current[s.id],
                                    earlier: el,
                                  };
                                }}
                                type="button"
                                className="icon-button"
                                aria-label={`Move scene ${index + 1} earlier`}
                                disabled={index === 0}
                                onClick={() => {
                                  const scenes = [...draft.scenes];
                                  [scenes[index - 1], scenes[index]] = [
                                    scenes[index],
                                    scenes[index - 1],
                                  ];
                                  edit("scenes", scenes);
                                  if (index - 1 === 0) {
                                    requestAnimationFrame(() =>
                                      sceneActionRefs.current[
                                        s.id
                                      ]?.later?.focus(),
                                    );
                                  }
                                }}
                              >
                                <ArrowUp size={16} />
                              </button>
                              <button
                                ref={(el) => {
                                  sceneActionRefs.current[s.id] = {
                                    ...sceneActionRefs.current[s.id],
                                    later: el,
                                  };
                                }}
                                type="button"
                                className="icon-button"
                                aria-label={`Move scene ${index + 1} later`}
                                disabled={index === draft.scenes.length - 1}
                                onClick={() => {
                                  const scenes = [...draft.scenes];
                                  [scenes[index], scenes[index + 1]] = [
                                    scenes[index + 1],
                                    scenes[index],
                                  ];
                                  edit("scenes", scenes);
                                  if (index + 1 === scenes.length - 1) {
                                    requestAnimationFrame(() =>
                                      sceneActionRefs.current[
                                        s.id
                                      ]?.earlier?.focus(),
                                    );
                                  }
                                }}
                              >
                                <ArrowDown size={16} />
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={`Duplicate scene ${index + 1}`}
                                disabled={draft.scenes.length >= 12}
                                onClick={() => {
                                  const scenes = [...draft.scenes];
                                  const clone = duplicateSceneDeep(
                                    s as StudioScene,
                                    crypto.randomUUID(),
                                  );
                                  scenes.splice(index + 1, 0, clone);
                                  edit("scenes", scenes, {
                                    label: `Duplicate scene ${index + 1}`,
                                    forceNewEntry: true,
                                    selectedSceneId: clone.id,
                                  });
                                  focusSceneInInspector(clone.id, true);
                                }}
                              >
                                <Copy size={16} />
                              </button>
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={`Insert scene after ${index + 1}`}
                                disabled={draft.scenes.length >= 12}
                                onClick={() => {
                                  const scenes = [...draft.scenes];
                                  const inserted = createBlankScene(
                                    crypto.randomUUID(),
                                  );
                                  scenes.splice(index + 1, 0, inserted);
                                  edit("scenes", scenes, {
                                    label: `Insert scene after ${index + 1}`,
                                    forceNewEntry: true,
                                    selectedSceneId: inserted.id,
                                  });
                                  focusSceneInInspector(inserted.id, true);
                                }}
                              >
                                <Plus size={16} />
                              </button>
                              <button
                                ref={(el) => {
                                  sceneActionRefs.current[s.id] = {
                                    ...sceneActionRefs.current[s.id],
                                    remove: el,
                                  };
                                }}
                                type="button"
                                className="icon-button"
                                aria-label={`Remove scene ${index + 1}`}
                                onClick={() => {
                                  const nextSceneId =
                                    draft.scenes[index + 1]?.id ??
                                    draft.scenes[index - 1]?.id;
                                  delete sceneActionRefs.current[s.id];
                                  edit(
                                    "scenes",
                                    draft.scenes.filter(
                                      (_: any, i: number) => i !== index,
                                    ),
                                  );
                                  requestAnimationFrame(() => {
                                    if (nextSceneId) {
                                      sceneActionRefs.current[
                                        nextSceneId
                                      ]?.remove?.focus();
                                    } else {
                                      addSceneBtnRef.current?.focus();
                                    }
                                  });
                                }}
                              >
                                <X size={16} />
                              </button>
                            </div>
                          </div>
                          <div className="form-grid">
                            <label>
                              Scene purpose
                              <input
                                data-scene-purpose="true"
                                value={s.purpose}
                                onChange={(e) =>
                                  change("purpose", e.target.value, {
                                    coalesce: true,
                                  })
                                }
                              />
                            </label>
                            <div>
                              <label>
                                Duration (seconds)
                                <input
                                  type="number"
                                  min={1}
                                  max={60}
                                  step="0.001"
                                  value={rawDurText}
                                  aria-invalid={
                                    durationErrors[s.id] ? true : undefined
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setDurationDrafts((prev) => ({
                                      ...prev,
                                      [s.id]: raw,
                                    }));
                                    const parsed = parseSceneDurationDraft(
                                      raw,
                                      e.target.validity?.badInput ?? false,
                                    );
                                    if (parsed.ok) {
                                      setDurationErrors((prev) => {
                                        const copy = { ...prev };
                                        delete copy[s.id];
                                        return copy;
                                      });
                                      change("duration", parsed.value, {
                                        coalesce: true,
                                        label: `Change scene ${index + 1} duration`,
                                      });
                                    } else {
                                      setDurationErrors((prev) => ({
                                        ...prev,
                                        [s.id]: parsed.message,
                                      }));
                                      change("duration", parsed.value, {
                                        coalesce: true,
                                        label: `Edit scene ${index + 1} duration`,
                                      });
                                    }
                                  }}
                                />
                              </label>
                              {durationErrors[s.id] && (
                                <p className="alert error" role="alert">
                                  {durationErrors[s.id]}
                                </p>
                              )}
                              {!durationErrors[s.id] && (
                                <p className="field-help">
                                  {timingImpact.summary}
                                </p>
                              )}
                            </div>
                          </div>
                          <label>
                            Voiceover
                            <textarea
                              value={s.voiceover}
                              onChange={(e) =>
                                change("voiceover", e.target.value)
                              }
                            />
                          </label>
                          <div className="form-grid scene-assets">
                            <label>
                              Visual asset
                              <select
                                value={s.visualAssetId || ""}
                                onChange={(e) =>
                                  change(
                                    "visualAssetId",
                                    e.target.value || null,
                                  )
                                }
                              >
                                <option value="">
                                  Colour background / text card
                                </option>
                                {assets
                                  .filter((a) => a.kind !== "AUDIO")
                                  .map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.name}
                                    </option>
                                  ))}
                                {s.visualAssetId &&
                                  !assets.some(
                                    (a) => a.id === s.visualAssetId,
                                  ) && (
                                    <option value={s.visualAssetId}>
                                      Unavailable / archived asset — replace it
                                    </option>
                                  )}
                              </select>
                            </label>
                            <label>
                              Narration audio
                              <select
                                value={s.audioAssetId || ""}
                                onChange={(e) =>
                                  change("audioAssetId", e.target.value || null)
                                }
                              >
                                <option value="">No narration audio</option>
                                {assets
                                  .filter((a) => a.kind === "AUDIO")
                                  .map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.name}
                                    </option>
                                  ))}
                                {s.audioAssetId &&
                                  !assets.some(
                                    (a) => a.id === s.audioAssetId,
                                  ) && (
                                    <option value={s.audioAssetId}>
                                      Unavailable / archived audio — replace it
                                    </option>
                                  )}
                              </select>
                            </label>
                          </div>
                          <div className="button-row">
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() =>
                                setAssetPickerTarget({
                                  sceneId: s.id,
                                  mode: "visual",
                                })
                              }
                            >
                              Browse / reuse visual
                            </button>
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() =>
                                setAssetPickerTarget({
                                  sceneId: s.id,
                                  mode: "audio",
                                })
                              }
                            >
                              Browse / reuse audio
                            </button>
                          </div>
                          {s.audioAssetId && (
                            <div className="form-grid">
                              <label>
                                Narration volume ·{" "}
                                {Math.round((s.audioVolume ?? 1) * 100)}%
                                <input
                                  type="range"
                                  min="0"
                                  max="1"
                                  step="0.05"
                                  value={s.audioVolume ?? 1}
                                  disabled={Boolean(s.audioMuted)}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    change(
                                      "audioVolume",
                                      v === 1 ? undefined : v,
                                      { coalesce: true },
                                    );
                                  }}
                                />
                              </label>
                              <label className="check-label">
                                <input
                                  type="checkbox"
                                  checked={Boolean(s.audioMuted)}
                                  onChange={(e) =>
                                    change(
                                      "audioMuted",
                                      e.target.checked ? true : undefined,
                                      { forceNewEntry: true },
                                    )
                                  }
                                />
                                Mute narration audio
                              </label>
                              <label>
                                Audio start offset (seconds)
                                <input
                                  type="number"
                                  min={0}
                                  max={180}
                                  step="0.001"
                                  value={s.audioStartOffset ?? 0}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    change(
                                      "audioStartOffset",
                                      Number.isFinite(v) && v > 0
                                        ? Math.min(
                                            180,
                                            Math.round(v * 1000) / 1000,
                                          )
                                        : undefined,
                                      { coalesce: true },
                                    );
                                  }}
                                />
                              </label>
                            </div>
                          )}
                          <label>
                            Visual framing
                            <select
                              value={s.visualFit || "contain"}
                              disabled={!s.visualAssetId}
                              onChange={(e) =>
                                change("visualFit", e.target.value)
                              }
                            >
                              <option value="contain">
                                Fit — show whole visual
                              </option>
                              <option value="cover">
                                Fill — crop to frame
                              </option>
                            </select>
                          </label>
                          <p className="field-help">
                            Fit keeps the whole image or video with background
                            borders. Fill crops from the center to fill the
                            frame. The preview below shows the original asset;
                            render to check framing.
                          </p>
                          <label>
                            Camera motion
                            <select
                              value={s.cameraMotion || "static"}
                              disabled={
                                assets.find((a) => a.id === s.visualAssetId)
                                  ?.kind !== "IMAGE"
                              }
                              onChange={(e) =>
                                change("cameraMotion", e.target.value)
                              }
                            >
                              <option value="static">Static</option>
                              <option value="slow-zoom">Slow zoom in</option>
                            </select>
                          </label>
                          <p className="field-help">
                            Images only. Slow zoom enlarges the framed image
                            from the center by up to 8%, including Fit borders.
                            Text stays fixed. Render to preview the motion.
                          </p>
                          {s.visualAssetId && (
                            <div className="scene-asset-preview">
                              {assets.find((a) => a.id === s.visualAssetId)
                                ?.kind === "IMAGE" ? (
                                <img
                                  src={`/api${base}/assets/${s.visualAssetId}/file`}
                                  alt={`Visual for scene ${index + 1}`}
                                />
                              ) : (
                                <video
                                  src={`/api${base}/assets/${s.visualAssetId}/file`}
                                  aria-label={`Visual video for scene ${index + 1}`}
                                  controls
                                  preload="metadata"
                                />
                              )}
                            </div>
                          )}
                          <p className="field-help">
                            Upload media in the Asset library first. The latest
                            100 active assets are listed. Narration audio is
                            trimmed or padded with silence to the scene
                            duration; voiceover text remains a script.
                          </p>
                          <label>
                            Visual direction
                            <textarea
                              value={s.visual}
                              onChange={(e) => change("visual", e.target.value)}
                            />
                          </label>
                          <div className="form-grid">
                            <label>
                              On-screen text
                              <input
                                value={s.onScreenText}
                                onChange={(e) =>
                                  change("onScreenText", e.target.value)
                                }
                              />
                            </label>
                            <label>
                              Caption
                              <input
                                value={s.caption}
                                disabled={Boolean(s.captionCues?.length)}
                                onChange={(e) =>
                                  change("caption", e.target.value)
                                }
                              />
                            </label>
                          </div>
                          <CaptionEditor
                            duration={s.duration}
                            cues={s.captionCues || []}
                            onChange={(cues) => change("captionCues", cues)}
                            subtitleContext={{
                              workspaceScope: base,
                              contentScopeKey: detail.item.id
                                ? `item:${detail.item.id}`
                                : `draft:${draftInstanceId}`,
                              sceneId: s.id,
                              sceneNumber: index + 1,
                              contentRevision: detail.item.revision ?? 0,
                              authorized:
                                editable && detail.item.status !== "ARCHIVED",
                              disabled:
                                !editable ||
                                busy ||
                                detail.item.status === "ARCHIVED",
                              onApplyImportedCues: (
                                cues,
                                expectedSource: SceneSubtitleBinding,
                              ) => {
                                const liveDetail = detailRef.current;
                                const liveScopeKey = liveDetail?.item?.id
                                  ? `item:${liveDetail.item.id}`
                                  : `draft:${draftInstanceIdRef.current}`;
                                const liveScene = draftRef.current.scenes.find(
                                  (item: Any) =>
                                    item.id === expectedSource.sceneId,
                                );
                                if (
                                  !expectedSource.authorized ||
                                  !editable ||
                                  expectedSource.workspaceScope !==
                                    baseRef.current ||
                                  expectedSource.contentScopeKey !==
                                    liveScopeKey ||
                                  expectedSource.contentRevision !==
                                    (liveDetail?.item?.revision ?? 0) ||
                                  !liveScene ||
                                  !Object.is(
                                    liveScene.duration,
                                    expectedSource.duration,
                                  ) ||
                                  serializeCueState(
                                    liveScene.duration,
                                    liveScene.captionCues || [],
                                  ) !== expectedSource.cuesSignature ||
                                  liveDetail?.item?.status === "ARCHIVED"
                                ) {
                                  setError(
                                    "Scene source changed before subtitle cues could be applied. Preview the subtitles again and confirm.",
                                  );
                                  return false;
                                }
                                edit(
                                  "scenes",
                                  draftRef.current.scenes.map((old: Any) =>
                                    old.id === expectedSource.sceneId
                                      ? { ...old, captionCues: cues }
                                      : old,
                                  ),
                                  {
                                    forceNewEntry: true,
                                    label: `Import timed subtitle cues into scene ${index + 1}`,
                                    selectedSceneId: expectedSource.sceneId,
                                  },
                                );
                                return true;
                              },
                            }}
                          />
                          <AsrTranscriptPanel
                            key={`asr:${base}:${detail.item.id ? `item:${detail.item.id}` : `draft:${draftInstanceId}`}:${s.id}`}
                            workspaceScope={base}
                            contentScopeKey={
                              detail.item.id
                                ? `item:${detail.item.id}`
                                : `draft:${draftInstanceId}`
                            }
                            sceneId={s.id}
                            contentRevision={detail.item.revision ?? 0}
                            audioAssetId={s.audioAssetId ?? null}
                            sceneDuration={
                              Number.isFinite(s.duration) && s.duration >= 1
                                ? s.duration
                                : 1
                            }
                            cuesSignature={serializeCueState(
                              s.duration,
                              s.captionCues || [],
                            )}
                            voiceoverScript={s.voiceover ?? ""}
                            authorized={
                              editable && detail.item.status !== "ARCHIVED"
                            }
                            disabled={
                              !editable ||
                              busy ||
                              detail.item.status === "ARCHIVED"
                            }
                            onApplyCues={(
                              cues,
                              expectedSource: AsrExpectedSource,
                            ) => {
                              const liveDetail = detailRef.current;
                              const liveScopeKey = liveDetail?.item?.id
                                ? `item:${liveDetail.item.id}`
                                : `draft:${draftInstanceIdRef.current}`;
                              const liveScene = draftRef.current.scenes.find(
                                (item: Any) =>
                                  item.id === expectedSource.sceneId,
                              );
                              if (
                                expectedSource.workspaceScope !==
                                  baseRef.current ||
                                expectedSource.contentScopeKey !==
                                  liveScopeKey ||
                                expectedSource.contentRevision !==
                                  (liveDetail?.item?.revision ?? 0) ||
                                !liveScene ||
                                serializeCueState(
                                  liveScene.duration,
                                  liveScene.captionCues || [],
                                ) !== expectedSource.cuesSignature ||
                                (liveScene.audioAssetId ?? null) !==
                                  expectedSource.audioAssetId ||
                                (Number.isFinite(liveScene.duration) &&
                                liveScene.duration >= 1
                                  ? liveScene.duration
                                  : 1) !== expectedSource.sceneDuration ||
                                (liveScene.voiceover ?? "") !==
                                  expectedSource.voiceoverScript
                              ) {
                                setError(
                                  "Scene source changed before transcript cues could be applied. Draft a fresh transcript and confirm again.",
                                );
                                return;
                              }
                              edit(
                                "scenes",
                                draftRef.current.scenes.map((old: Any) =>
                                  old.id === expectedSource.sceneId
                                    ? { ...old, captionCues: cues }
                                    : old,
                                ),
                                {
                                  forceNewEntry: true,
                                  label: `Apply reviewed transcript cues to scene ${index + 1}`,
                                  selectedSceneId: expectedSource.sceneId,
                                },
                              );
                            }}
                          />
                          <details>
                            <summary>Transitions, music and scene CTA</summary>
                            <div className="form-grid">
                              <label>
                                Transition
                                <select
                                  value={s.transition}
                                  onChange={(e) =>
                                    change("transition", e.target.value, {
                                      forceNewEntry: true,
                                    })
                                  }
                                >
                                  <option value="Cut">Cut</option>
                                  <option value="Fade">Fade</option>
                                  {!isSupportedTransitionValue(
                                    s.transition,
                                  ) && (
                                    <option value={s.transition}>
                                      Unsupported: {s.transition}
                                    </option>
                                  )}
                                </select>
                              </label>
                              {["music", "sfx", "cta"].map((k) => (
                                <label key={k}>
                                  {k === "sfx"
                                    ? "Sound effects"
                                    : k === "cta"
                                      ? "Scene CTA"
                                      : k[0].toUpperCase() + k.slice(1)}
                                  <input
                                    value={s[k]}
                                    onChange={(e) =>
                                      change(k, e.target.value, {
                                        coalesce: true,
                                      })
                                    }
                                  />
                                </label>
                              ))}
                            </div>
                            {!isSupportedTransitionValue(s.transition) && (
                              <p className="alert error" role="alert">
                                Only Cut and Fade transitions are supported by
                                the renderer. Select Cut or Fade before
                                rendering.
                              </p>
                            )}
                          </details>
                          <SceneAiPanel
                            key={`ai:${base}:${detail.item.id ? `item:${detail.item.id}` : `draft:${draftInstanceId}`}:${s.id}`}
                            workspaceBase={base}
                            contentScopeKey={
                              detail.item.id
                                ? `item:${detail.item.id}`
                                : `draft:${draftInstanceId}`
                            }
                            scene={s as StudioScene}
                            sceneNumber={index + 1}
                            promptValue={scenePrompts[s.id] ?? ""}
                            onPromptChange={(value) =>
                              setScenePrompts((prev) => ({
                                ...prev,
                                [s.id]: value,
                              }))
                            }
                            aiStatus={aiStatus}
                            contentId={detail.item.id ?? null}
                            contentRevision={detail.item.revision ?? 0}
                            jobs={jobs}
                            jobBindings={sceneJobBindings}
                            rejectedJobIds={rejectedSceneJobIds}
                            busy={busy}
                            editable={
                              editable && detail.item.status !== "ARCHIVED"
                            }
                            onQueueRewrite={(text, targetScene) =>
                              void generate("scene", text, targetScene)
                            }
                            onCancelJob={(jobId, binding) => {
                              const live = sceneJobScopeRef.current[jobId];
                              const liveDetail = detailRef.current;
                              const liveScope = liveDetail?.item?.id
                                ? `item:${liveDetail.item.id}`
                                : `draft:${draftInstanceIdRef.current}`;
                              if (
                                !live ||
                                live.base !== baseRef.current ||
                                live.contentScopeKey !== liveScope ||
                                live.contentId !==
                                  (liveDetail?.item?.id ?? null) ||
                                live.contentRevision !==
                                  (liveDetail?.item?.revision ?? 0) ||
                                live.sceneId !== binding.sceneId
                              ) {
                                setError(
                                  "Cannot cancel a scene rewrite that no longer belongs to this scene revision.",
                                );
                                return;
                              }
                              const reqBase = baseRef.current;
                              void run(async () => {
                                await api(
                                  reqBase + `/ai/jobs/${jobId}/cancel`,
                                  "POST",
                                );
                                await refreshAiJobs(reqBase, true);
                              }, "Queued scene rewrite canceled.");
                            }}
                            onRejectSuggestion={(jobId) =>
                              setRejectedSceneJobIds((prev) => ({
                                ...prev,
                                [jobId]: true,
                              }))
                            }
                            onAcceptSuggestion={(
                              nextScene,
                              jobId,
                              keepCues,
                              binding,
                            ) => {
                              const live = sceneJobScopeRef.current[jobId];
                              const liveDetail = detailRef.current;
                              const liveScope = liveDetail?.item?.id
                                ? `item:${liveDetail.item.id}`
                                : `draft:${draftInstanceIdRef.current}`;
                              if (
                                !live ||
                                live.base !== baseRef.current ||
                                live.contentScopeKey !== liveScope ||
                                live.contentId !==
                                  (liveDetail?.item?.id ?? null) ||
                                live.contentRevision !==
                                  (liveDetail?.item?.revision ?? 0) ||
                                live.sceneId !== binding.sceneId ||
                                !draftRef.current.scenes.some(
                                  (old: Any) => old.id === binding.sceneId,
                                )
                              ) {
                                setError(
                                  "Scene rewrite no longer matches the active editor item, revision, or scene.",
                                );
                                return;
                              }
                              edit(
                                "scenes",
                                draftRef.current.scenes.map((old: Any) =>
                                  old.id === binding.sceneId ? nextScene : old,
                                ),
                                {
                                  label: `Accept AI rewrite for scene ${index + 1}`,
                                  forceNewEntry: true,
                                  selectedSceneId: binding.sceneId,
                                },
                              );
                              setNotice(
                                keepCues
                                  ? `Applied rewrite to scene ${index + 1} (timed captions preserved).`
                                  : `Applied rewrite to scene ${index + 1} (timed captions cleared).`,
                              );
                            }}
                          />
                        </div>
                      );
                    })}
                    <button
                      ref={addSceneBtnRef}
                      className="button"
                      type="button"
                      onClick={() => {
                        const created = createBlankScene(crypto.randomUUID());
                        edit("scenes", [...draft.scenes, created], {
                          label: "Add scene",
                          forceNewEntry: true,
                          selectedSceneId: created.id,
                        });
                        focusSceneInInspector(created.id, false);
                      }}
                    >
                      <Plus size={17} />
                      Add scene
                    </button>
                  </section>
                )}
              </fieldset>
            </form>
            <aside className="editor-aside">
              <section className="panel">
                <div className="section-top">
                  <h3>Review & approval</h3>
                  <CheckCircle2 size={18} />
                </div>
                {dirty ? (
                  <p className="small-copy">
                    Save your changes to run the structural checks. Edits reset
                    previous approval.
                  </p>
                ) : (
                  detail.quality?.checks.map((c: Any) => (
                    <div className={`quality-row ${c.severity}`} key={c.label}>
                      {c.severity === "pass" ? (
                        <Check size={15} />
                      ) : (
                        <TriangleAlert size={15} />
                      )}
                      <span>{c.label}</span>
                    </div>
                  ))
                )}
                {!dirty && detail.claimPolicy?.overflowMessage && (
                  <p role="alert">{detail.claimPolicy.overflowMessage}</p>
                )}
                {!dirty &&
                  !detail.claimPolicy?.overflowMessage &&
                  detail.item.status === "REVIEW" &&
                  approver &&
                  detail.claimPolicy?.claims?.length > 0 && (
                    <div className="claim-review">
                      <h4>Claim evidence</h4>
                      <p className="small-copy">
                        Resolve every detected claim for this exact revision.
                        Evidence must use a public HTTPS source checked within
                        the last 30 days. Source links are saved in the
                        workspace but excluded from publication snapshots and
                        audit details.
                      </p>
                      {detail.claimPolicy.claims.map(
                        (claim: Any, index: number) => {
                          const resolution = claimResolutions[claim.id];
                          if (!resolution) return null;
                          const lockedOwnerOverride =
                            resolution.disposition === "OWNER_OVERRIDE" &&
                            role !== "OWNER";
                          return (
                            <div className="claim-card" key={claim.id}>
                              <div className="claim-card-heading">
                                <b>{claim.kind.replaceAll("_", " ")}</b>
                                <span>{claim.location}</span>
                              </div>
                              <blockquote>{claim.excerpt}</blockquote>
                              {lockedOwnerOverride ? (
                                <p className="small-copy">
                                  A workspace owner documented an override for
                                  this claim.
                                </p>
                              ) : (
                                <>
                                  <label>
                                    Resolution
                                    <select
                                      aria-label={`Resolution for claim ${index + 1}`}
                                      value={resolution.disposition}
                                      onChange={(event) =>
                                        setClaimResolution(claim.id, {
                                          disposition: event.target.value as
                                            "EVIDENCE" | "OWNER_OVERRIDE",
                                          acknowledged: false,
                                        })
                                      }
                                    >
                                      <option value="EVIDENCE">
                                        Link supporting evidence
                                      </option>
                                      {role === "OWNER" && (
                                        <option value="OWNER_OVERRIDE">
                                          Document owner override
                                        </option>
                                      )}
                                    </select>
                                  </label>
                                  {resolution.disposition === "EVIDENCE" ? (
                                    <>
                                      <label>
                                        Evidence URL
                                        <input
                                          type="url"
                                          inputMode="url"
                                          placeholder="https://example.com/source"
                                          value={resolution.sourceUrl || ""}
                                          onChange={(event) =>
                                            setClaimResolution(claim.id, {
                                              sourceUrl: event.target.value,
                                              acknowledged: false,
                                            })
                                          }
                                        />
                                      </label>
                                      <label>
                                        Evidence label
                                        <input
                                          placeholder="Study, report or first-party record"
                                          value={resolution.sourceLabel || ""}
                                          onChange={(event) =>
                                            setClaimResolution(claim.id, {
                                              sourceLabel: event.target.value,
                                              acknowledged: false,
                                            })
                                          }
                                        />
                                      </label>
                                    </>
                                  ) : (
                                    <label>
                                      Owner override reason
                                      <textarea
                                        placeholder="Explain why publication may proceed without linked evidence."
                                        value={resolution.overrideReason || ""}
                                        onChange={(event) =>
                                          setClaimResolution(claim.id, {
                                            overrideReason: event.target.value,
                                            acknowledged: false,
                                          })
                                        }
                                      />
                                    </label>
                                  )}
                                  <label className="review-ack">
                                    <input
                                      type="checkbox"
                                      checked={resolution.acknowledged}
                                      onChange={(event) =>
                                        setClaimResolution(claim.id, {
                                          acknowledged: event.target.checked,
                                        })
                                      }
                                    />
                                    I checked this resolution for claim{" "}
                                    {index + 1}.
                                  </label>
                                </>
                              )}
                            </div>
                          );
                        },
                      )}
                      <p className="small-copy claim-disclaimer">
                        {detail.claimPolicy.disclaimer}
                      </p>
                      <button
                        className="button wide"
                        disabled={busy || !claimsReady}
                        onClick={saveClaimReview}
                      >
                        Save claim evidence
                      </button>
                    </div>
                  )}
                {detail.item.id && detail.item.status === "DRAFT" && (
                  <button
                    className="button primary wide"
                    disabled={
                      busy ||
                      dirty ||
                      !editable ||
                      !!detail.claimPolicy?.overflowMessage ||
                      !detail.quality?.passed
                    }
                    onClick={() => transition("review")}
                  >
                    Request review
                  </button>
                )}
                {detail.item.status === "REVIEW" && approver && (
                  <>
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        ref={reviewField}
                        checked={ack}
                        onChange={(e) => setAck(e.target.checked)}
                      />
                      I reviewed the facts, usage rights, brand fit and platform
                      requirements.
                    </label>
                    <button
                      className="button primary wide"
                      disabled={
                        busy || dirty || !ack || !detail.claimPolicy?.complete
                      }
                      onClick={() =>
                        transition("approve", { factsAndRightsReviewed: true })
                      }
                    >
                      Approve this revision
                    </button>
                    <label className="reject-label">
                      Changes needed
                      <textarea
                        value={rejection}
                        onChange={(e) => setRejection(e.target.value)}
                        placeholder="Explain what should change"
                      />
                    </label>
                    <button
                      className="button wide"
                      disabled={busy || dirty || rejection.trim().length < 3}
                      onClick={() =>
                        transition("reject", { feedback: rejection })
                      }
                    >
                      Return with feedback
                    </button>
                  </>
                )}
                {detail.item.status === "APPROVED" && (
                  <div className="alert">
                    Approved for this revision.{" "}
                    {draft.platform === "YouTube" &&
                    draft.format === "Video" ? (
                      <span>
                        An upload review can be prepared after approving a
                        render. No video is posted automatically.{" "}
                        {approver && (
                          <a href="#youtube-upload-review">
                            Open YouTube upload review
                          </a>
                        )}
                      </span>
                    ) : (
                      "Export the content to publish manually. Automatic publishing is not connected."
                    )}
                  </div>
                )}
              </section>
              {detail.item.id && (
                <section className="panel">
                  <h3>Feedback</h3>
                  {detail.comments.map((c: Any) => (
                    <div className="comment" key={c.id}>
                      <b>{c.authorName}</b>
                      <p>{c.text}</p>
                      <small>{new Date(c.createdAt).toLocaleString()}</small>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(async () => {
                        await api(
                          base + `/content/${detail.item.id}/comments`,
                          "POST",
                          { text: comment },
                        );
                        setComment("");
                        await open(detail.item.id);
                      }, "Comment added.");
                    }}
                  >
                    <label>
                      <span className="sr-only">Add a comment</span>
                      <textarea
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        required
                        maxLength={4000}
                        placeholder="Add feedback for your team"
                      />
                    </label>
                    <button
                      disabled={busy || !comment.trim() || dirty}
                      className="button"
                    >
                      Add comment
                    </button>
                  </form>
                </section>
              )}
              {draft.format === "Video" && (
                <VideoEditorChecksPanel
                  checks={evaluateVideoEditorChecks({
                    hook: draft.hook ?? "",
                    cta: draft.cta ?? "",
                    scenes: draft.scenes ?? [],
                    assetsById: new Map(
                      assets.map((a) => [
                        a.id,
                        a as {
                          id: string;
                          kind: string;
                          width?: number | null;
                          height?: number | null;
                          duration?: number | null;
                          name?: string;
                        },
                      ]),
                    ),
                    renderOptions: previewRenderOptions,
                  })}
                  onAction={(action: EditorCheckAction) => {
                    if (action.kind === "select-scene") {
                      focusSceneInInspector(action.sceneId, true);
                    } else if (action.kind === "open-captions") {
                      focusSceneInInspector(action.sceneId, true);
                      requestAnimationFrame(() => {
                        const el = document.querySelector<HTMLDetailsElement>(
                          `#scene-${action.sceneId} details.caption-editor`,
                        );
                        if (el) el.open = true;
                      });
                    } else if (action.kind === "open-assets") {
                      setAssetPickerTarget({
                        sceneId: action.sceneId,
                        mode: "visual",
                      });
                    } else if (action.kind === "open-render") {
                      document.querySelector(".video-studio")?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                    } else if (action.kind === "focus-cta") {
                      ctaInputRef.current?.focus();
                    } else if (action.kind === "focus-hook") {
                      hookInputRef.current?.focus();
                    }
                  }}
                />
              )}
              <RevisionHistoryPanel
                versions={detail.versions}
                currentItem={detail.item}
                currentRevision={detail.item.revision}
                editable={editable}
                busy={busy}
                dirty={dirty}
                onRestore={(version) =>
                  void run(async () => {
                    await api(
                      base + `/content/${detail.item.id}/restore/${version}`,
                      "POST",
                      { revision: detail.item.revision },
                    );
                    await open(detail.item.id);
                    await load();
                  }, "Earlier revision restored as a draft.")
                }
              />
              {detail.item.id &&
                editable &&
                detail.item.status !== "ARCHIVED" && (
                  <button
                    className="text-button danger"
                    disabled={dirty || busy}
                    onClick={() => transition("archive")}
                  >
                    <Archive size={16} />
                    Archive content
                  </button>
                )}
            </aside>
          </div>
          {detail.item.id &&
            detail.item.status === "APPROVED" &&
            draft.platform === "YouTube" &&
            draft.format === "Video" &&
            approver &&
            !dirty && (
              <YoutubePolicyReview
                base={base}
                contentId={detail.item.id}
                revision={detail.item.revision}
                onNavigate={onNavigate}
              />
            )}
          {draft.format === "Video" && (
            <RenderPanel
              base={base}
              role={role}
              onWritePendingChange={reportRenderWritePending}
              onOptionsChange={setPreviewRenderOptions}
              content={
                detail.item.id
                  ? { ...detail.item, scenes: draft.scenes }
                  : { id: null, scenes: draft.scenes, revision: 0 }
              }
              dirty={dirty}
            />
          )}
          <SceneAssetPicker
            open={assetPickerTarget !== null}
            base={base}
            mode={assetPickerTarget?.mode ?? "visual"}
            aspect={
              (["9:16", "16:9", "1:1"] as const).includes(
                previewRenderOptions.aspect as "9:16" | "16:9" | "1:1",
              )
                ? (previewRenderOptions.aspect as "9:16" | "16:9" | "1:1")
                : undefined
            }
            title={
              assetPickerTarget?.mode === "audio"
                ? "Select or reuse scene audio"
                : "Select or reuse scene visual"
            }
            onSelect={(asset) => {
              if (!assetPickerTarget) return;
              setAssets((prev) =>
                prev.some((a) => a.id === asset.id) ? prev : [asset, ...prev],
              );
              const field =
                assetPickerTarget.mode === "audio"
                  ? "audioAssetId"
                  : "visualAssetId";
              edit(
                "scenes",
                draftRef.current.scenes.map((sc: Any) =>
                  sc.id === assetPickerTarget.sceneId
                    ? { ...sc, [field]: asset.id }
                    : sc,
                ),
                {
                  label: `Attach ${asset.name} to scene`,
                  forceNewEntry: true,
                  selectedSceneId: assetPickerTarget.sceneId,
                },
              );
            }}
            onClose={() => setAssetPickerTarget(null)}
            onAccessLost={() => {
              setAssets([]);
              setError("Asset library access is unavailable.");
            }}
          />
        </>
      ) : (
        <>
          {(view === "content" || view === "calendar") && (
            <>
              <div className="page-heading">
                <div>
                  <span className="eyebrow muted">FROM IDEA TO APPROVED</span>
                  <h1>
                    {view === "calendar"
                      ? "Your content calendar"
                      : "Content library"}
                  </h1>
                  <p>
                    {view === "calendar"
                      ? "A plan for what comes next. Dates here do not trigger publishing."
                      : "Create, refine and review the work behind your marketing."}
                  </p>
                </div>
                <div className="button-row">
                  <button
                    className="button"
                    onClick={() => onNavigate("create")}
                  >
                    <Sparkles size={16} />
                    Create with AI
                  </button>
                  <button
                    className="button primary"
                    disabled={!editable}
                    onClick={() => create()}
                  >
                    <Plus size={17} />
                    New draft
                  </button>
                </div>
              </div>
              {view === "content" ? (
                <section className="panel library-panel">
                  <div className="library-toolbar">
                    <div
                      className="filter-tabs"
                      role="group"
                      aria-label="Content status"
                    >
                      {["All", "DRAFT", "REVIEW", "APPROVED"].map((s) => (
                        <button
                          key={s}
                          className={filter === s ? "selected" : ""}
                          aria-pressed={filter === s}
                          onClick={() => setFilter(s)}
                        >
                          {s === "All"
                            ? "All content"
                            : s[0] + s.slice(1).toLowerCase()}
                        </button>
                      ))}
                    </div>
                    <label className="search-box">
                      <Search size={17} />
                      <span className="sr-only">Search content</span>
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search your content"
                      />
                    </label>
                  </div>
                  {loading ? (
                    <p className="page-loading" role="status">
                      Loading content…
                    </p>
                  ) : visible.length ? (
                    <div className="content-table-wrap">
                      <table
                        className="content-table"
                        aria-label="Content items"
                      >
                        <thead>
                          <tr>
                            <th scope="col">Content</th>
                            <th scope="col">Platform</th>
                            <th scope="col">Status</th>
                            <th scope="col">Planned for</th>
                            <th scope="col">
                              <span className="sr-only">Open</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <button
                                  onClick={() => run(() => open(item.id))}
                                >
                                  <span
                                    className={`format-icon ${item.format.toLowerCase()}`}
                                  >
                                    {item.format === "Video" ? (
                                      <Play size={17} />
                                    ) : (
                                      <FileText size={17} />
                                    )}
                                  </span>
                                  <span>
                                    <b>{item.title}</b>
                                    <small>
                                      {item.format}
                                      {item.campaign?.name
                                        ? ` · ${item.campaign.name}`
                                        : ""}
                                    </small>
                                  </span>
                                </button>
                              </td>
                              <td>{item.platform}</td>
                              <td>
                                <Status value={item.status} />
                              </td>
                              <td>
                                {item.plannedAt ? (
                                  new Date(item.plannedAt).toLocaleDateString()
                                ) : (
                                  <span className="muted">Not planned</span>
                                )}
                              </td>
                              <td>
                                <button
                                  className="icon-button"
                                  aria-label={`Open ${item.title}`}
                                  onClick={() => run(() => open(item.id))}
                                >
                                  <ArrowRight size={17} />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Blank
                      title={
                        query
                          ? "No matching content"
                          : "Your next great idea starts here"
                      }
                    >
                      Create your first draft or use your Brand Brain to
                      generate one with AI.
                    </Blank>
                  )}
                  <div className="table-foot">
                    {visible.length} shown · {total} total{" "}
                    {total > 100 && "· Showing the latest 100 items"}
                  </div>
                </section>
              ) : (
                <ContentCalendarPanel
                  base={base}
                  workspaceTimezone={workspaceTimezone}
                  role={role}
                  key={base + ":" + role}
                  returnState={calendarReturn}
                  onRemember={setCalendarReturn}
                  onPendingChange={reportCalendarPending}
                  onWritePendingChange={reportCalendarWritePending}
                  month={month}
                  onMonthChange={setMonth}
                  onEditItem={(target) =>
                    void run(() => open(target.item.id, target))
                  }
                  onOpenItem={(id, signal) =>
                    run(() => open(id, undefined, signal))
                  }
                />
              )}
            </>
          )}
          {view === "campaigns" && (
            <>
              <div className="page-heading">
                <div>
                  <h1>Campaigns</h1>
                  <p>
                    Give each group of content a purpose and a shared direction.
                  </p>
                </div>
                <button
                  ref={newCampaignBtnRef}
                  type="button"
                  className="button primary"
                  disabled={
                    !editable || busy || loading || Boolean(campaignError)
                  }
                  onClick={() => {
                    setCampaignSaveError("");
                    campaignAttempt.current = null;
                    setCreationUncertain(false);
                    campaignDialog.current?.showModal();
                  }}
                >
                  <Plus size={17} />
                  New campaign
                </button>
              </div>
              <div className="campaign-grid">
                {initialCampaignId && (
                  <button
                    className="button"
                    onClick={() => onNavigate("campaigns")}
                  >
                    Show all campaigns
                  </button>
                )}
                {campaigns.map((c) => (
                  <section className="panel campaign-card" key={c.id}>
                    <div className="section-top">
                      <span className="icon-tile">
                        <FolderOpen size={22} />
                      </span>
                      <span className="pill">
                        {c._count.content} content items
                      </span>
                    </div>
                    <h2 tabIndex={-1} id={"campaign-heading-" + c.id}>
                      {c.name}
                    </h2>
                    <p>{c.goal}</p>
                    {c.audience && (
                      <div className="campaign-detail">
                        <span>AUDIENCE</span>
                        {c.audience}
                      </div>
                    )}
                    {c.description && <p>{c.description}</p>}
                    <div className="campaign-dates">
                      {c.startsAt
                        ? new Date(c.startsAt).toLocaleDateString()
                        : "Start not set"}{" "}
                      —{" "}
                      {c.endsAt
                        ? new Date(c.endsAt).toLocaleDateString()
                        : "End not set"}
                    </div>
                    <button
                      className="text-button"
                      onClick={() =>
                        create({ ...emptyDraft, campaignId: c.id })
                      }
                    >
                      Add a draft <ArrowRight size={16} />
                    </button>
                  </section>
                ))}
              </div>
              {loading && <p role="status">Loading campaigns…</p>}
              {moreError && <p role="alert">{moreError}</p>}
              {campaignCursor && (
                <button
                  type="button"
                  className="button"
                  disabled={busy || loading}
                  onClick={() => void loadMoreCampaigns()}
                >
                  {moreError ? "Retry more campaigns" : "Load more campaigns"}
                </button>
              )}
              {campaignError && (
                <div className="alert error">
                  <span role="alert">{campaignError}</span>
                  <button
                    className="button"
                    type="button"
                    onClick={() => void load()}
                  >
                    Retry campaigns
                  </button>
                </div>
              )}
              {!campaigns.length && !loading && !campaignError && (
                <section className="panel">
                  <Blank title="Start with a shared goal">
                    Create a campaign, then link drafts to keep the work
                    connected.
                  </Blank>
                </section>
              )}
              <dialog
                ref={campaignDialog}
                className="modal"
                aria-labelledby="campaign-dialog-title"
                onCancel={(event) => {
                  if (campaignSubmitting.current) event.preventDefault();
                }}
                onClose={() => {
                  if (campaignDialog.current?.open) return;
                  campaignAttempt.current = null;
                  setCampaignSaveError("");
                  campaignFormRef.current?.reset();
                  requestAnimationFrame(() => {
                    if (
                      newCampaignBtnRef.current?.isConnected &&
                      !campaignDialog.current?.open &&
                      document.activeElement === document.body
                    ) {
                      newCampaignBtnRef.current.focus();
                    }
                  });
                }}
              >
                <div className="section-top">
                  <h2 id="campaign-dialog-title">Create a campaign</h2>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close campaign dialog"
                    disabled={busy}
                    onClick={() => campaignDialog.current?.close()}
                  >
                    <X size={20} />
                  </button>
                </div>
                <form
                  ref={campaignFormRef}
                  aria-busy={busy || undefined}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      campaignSubmitting.current ||
                      (creationUncertain &&
                        ((e.nativeEvent as SubmitEvent).submitter?.id !==
                          "retry-campaign" ||
                          campaignAttempt.current?.base !== base)) ||
                      busy ||
                      !editable ||
                      campaignError ||
                      !campaignDialog.current?.open
                    )
                      return;
                    campaignSubmitting.current = true;
                    const release = writeTrackerRef.current!.begin();
                    setBusy(true);
                    setNotice("");
                    setCampaignSaveError("");
                    try {
                      if (!creationUncertain) {
                        const form = new FormData(e.currentTarget);
                        const value = (key: string) =>
                          String(form.get(key) ?? "");
                        const date = (key: string) =>
                          value(key)
                            ? new Date(value(key)).toISOString()
                            : null;
                        campaignAttempt.current = {
                          base,
                          body: {
                            name: value("name").trim(),
                            goal: value("goal").trim(),
                            audience: value("audience"),
                            description: value("description"),
                            startsAt: date("startsAt"),
                            endsAt: date("endsAt"),
                            requestKey: crypto.randomUUID(),
                          },
                        };
                      }
                      const body = campaignAttempt.current!.body;
                      const saved = await api(
                        base + "/campaigns",
                        "POST",
                        body,
                      );
                      if (
                        !saved?.id ||
                        typeof saved.id !== "string" ||
                        "/workspaces/" + saved.organizationId !== base ||
                        saved.name !== body.name ||
                        saved.goal !== body.goal ||
                        saved.description !== body.description ||
                        saved.audience !== body.audience ||
                        saved.startsAt !== body.startsAt ||
                        saved.endsAt !== body.endsAt
                      )
                        throw new Error("Unconfirmed campaign");
                      campaignAttempt.current = null;
                      if (!campaignDialog.current?.isConnected) return;
                      campaignFormRef.current?.reset();
                      campaignDialog.current.close();
                      setNotice("Campaign created.");
                      await load();
                    } catch (err) {
                      if (!campaignDialog.current?.isConnected) return;
                      if (accessDenied(err)) {
                        campaignFormRef.current?.reset();
                        campaignDialog.current.close();
                        setCampaignCursor(null);
                        setMoreError("");
                        setCampaigns([]);
                        setCampaignError("Campaign access is unavailable.");
                      } else {
                        const status = (err as { status?: number })?.status;
                        const uncertain = creationUncertain || status !== 400;
                        if (!uncertain || status === 409)
                          campaignAttempt.current = null;
                        setCreationUncertain(uncertain);
                        setCampaignSaveError(
                          !uncertain
                            ? "Check the campaign details and date order, then try again."
                            : campaignAttempt.current
                              ? "Could not confirm creation. Retry the same request or check the campaign list."
                              : "Could not confirm creation. Check the campaign list before starting again.",
                        );
                      }
                    } finally {
                      campaignSubmitting.current = false;
                      setBusy(false);
                      release();
                    }
                  }}
                >
                  <label>
                    Campaign name
                    <input
                      disabled={busy || creationUncertain}
                      name="name"
                      required
                      minLength={2}
                      maxLength={160}
                    />
                  </label>
                  <label>
                    Goal
                    <textarea
                      name="goal"
                      disabled={busy || creationUncertain}
                      required
                      minLength={3}
                      maxLength={4000}
                    />
                  </label>
                  <label>
                    Audience
                    <input
                      disabled={busy || creationUncertain}
                      name="audience"
                      maxLength={4000}
                    />
                  </label>
                  <label>
                    Campaign brief
                    <textarea
                      disabled={busy || creationUncertain}
                      name="description"
                      maxLength={4000}
                    />
                  </label>
                  <div className="form-grid">
                    <label>
                      Start date
                      <input
                        disabled={busy || creationUncertain}
                        type="date"
                        name="startsAt"
                      />
                    </label>
                    <label>
                      End date
                      <input
                        disabled={busy || creationUncertain}
                        type="date"
                        name="endsAt"
                      />
                    </label>
                  </div>
                  {campaignSaveError && (
                    <div className="alert error" role="alert">
                      {campaignSaveError}
                    </div>
                  )}
                  {creationUncertain ? (
                    <>
                      {campaignAttempt.current && (
                        <button
                          id="retry-campaign"
                          className="button primary"
                          type="submit"
                          disabled={busy}
                        >
                          Retry same request
                        </button>
                      )}
                      <button
                        disabled={busy}
                        className="button"
                        type="button"
                        onClick={() => {
                          campaignDialog.current?.close();
                          onNavigate("campaigns");
                        }}
                      >
                        Check campaign list
                      </button>
                    </>
                  ) : (
                    <button
                      type="submit"
                      className="button primary"
                      disabled={busy}
                    >
                      {busy ? "Creating campaign…" : "Create campaign"}
                    </button>
                  )}
                </form>
              </dialog>
            </>
          )}
          {view === "create" && (
            <>
              <div className="page-heading">
                <div>
                  <span className="eyebrow muted">
                    YOUR BRAND CONTEXT, PUT TO WORK
                  </span>
                  <h1>Create with AI</h1>
                  <p>
                    Start with what you want to achieve. Review every result
                    before using it.
                  </p>
                </div>
              </div>
              <section className="panel ai-composer">
                <div className="section-top">
                  <span className="ai-label">
                    <Sparkles size={20} />
                    Marketing assistant
                  </span>
                  <span className="pill">
                    {aiStatus.configured
                      ? "Provider configured"
                      : "Provider not configured"}
                  </span>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    generate(task, prompt);
                  }}
                >
                  <label className="sr-only" htmlFor="ai-prompt">
                    What would you like to create?
                  </label>
                  <textarea
                    id="ai-prompt"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    minLength={10}
                    maxLength={4000}
                    required
                    placeholder="Create a 30-second Instagram Reel introducing our new product…"
                  />
                  {task === "strategy" && (
                    <fieldset
                      disabled={busy || !editable}
                      className="research-selection"
                    >
                      <legend>Research selection</legend>
                      <p className="field-help">
                        Blank filters include all values. Market and language
                        match whole labels, ignoring case. Up to 10 eligible
                        reviewed sources are captured from the latest 100
                        matching records; no matches means missing research.
                      </p>
                      <label>
                        Research categories
                        <select
                          multiple
                          aria-label="Research categories"
                          value={researchSelection.categories}
                          onChange={(e) =>
                            setResearchSelection({
                              ...researchSelection,
                              categories: Array.from(
                                e.target.selectedOptions,
                                (o) => o.value,
                              ) as ResearchSelection["categories"],
                            })
                          }
                        >
                          {strategyResearchCategories.map((category) => (
                            <option key={category} value={category}>
                              {category}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Research market
                        <input
                          maxLength={100}
                          value={researchSelection.market}
                          onChange={(e) =>
                            setResearchSelection({
                              ...researchSelection,
                              market: e.target.value,
                            })
                          }
                          placeholder="All markets"
                        />
                      </label>
                      <label>
                        Research language
                        <input
                          maxLength={80}
                          value={researchSelection.language}
                          onChange={(e) =>
                            setResearchSelection({
                              ...researchSelection,
                              language: e.target.value,
                            })
                          }
                          placeholder="All languages"
                        />
                      </label>
                      <button
                        type="button"
                        className="button"
                        onClick={() =>
                          setResearchSelection({
                            categories: [],
                            market: "",
                            language: "",
                          })
                        }
                      >
                        Clear research filters
                      </button>
                    </fieldset>
                  )}
                  <div className="ai-controls">
                    <label>
                      <span className="sr-only">Generation type</span>
                      <select
                        value={task}
                        onChange={(e) => setTask(e.target.value)}
                      >
                        <option value="content">Content & script</option>
                        <option value="strategy">Marketing strategy</option>
                      </select>
                    </label>
                    <button
                      disabled={busy || !editable || !aiStatus.configured}
                      className="button primary"
                    >
                      <Sparkles size={16} />
                      Generate
                      {aiStatus.credits?.mode === "credits"
                        ? ` · ${aiStatus.credits.prices[task]} credits`
                        : ""}
                    </button>
                  </div>
                  <p className="field-help">
                    {aiStatus.credits?.mode === "credits" &&
                      `${aiStatus.credits.available} credits available; ${aiStatus.credits.reserved} reserved. The displayed quote is reserved when queued; interrupted provider usage requires review. `}
                    Generation uses the configured provider account. Cost
                    depends on its model and usage. Generated claims and advice
                    need your review.
                  </p>
                </form>
                {!aiStatus.configured && (
                  <div className="alert">
                    Ask your administrator to configure an AI provider and
                    model. You can create and review drafts manually while this
                    is being connected.
                  </div>
                )}
                {aiStatus.configured && !aiStatus.workerActive && (
                  <div className="alert error" role="alert">
                    The generation worker is not responding. Queued requests
                    will wait until it restarts.
                  </div>
                )}
              </section>
              <div className="section-heading">
                <h2>Generation history</h2>
                <span className="muted">{historyJobs.length} requests</span>
              </div>
              <div className="job-list">
                {historyJobs
                  .filter((j) => j.task !== "scene" || j.id === initialAiJobId)
                  .map((j) => (
                    <section
                      className="panel job-card"
                      id={`ai-job-${j.id}`}
                      key={j.id}
                    >
                      <div className="section-top">
                        <div>
                          <h3>
                            {j.output?.title ||
                              (j.task === "strategy"
                                ? "Marketing strategy"
                                : j.task === "scene"
                                  ? "Scene generation"
                                  : "Content generation")}
                          </h3>
                          <small className="muted">
                            {new Date(j.createdAt).toLocaleString()} · {j.task}
                          </small>
                        </div>
                        <Status value={j.status} />
                      </div>
                      <p>{j.input.prompt}</p>
                      {j.task === "strategy" && (
                        <StrategyResearch
                          key={`${base}:${j.id}`}
                          base={base}
                          jobId={j.id}
                          available={!!j.agentRun}
                        />
                      )}
                      {j.agentRun && (
                        <div className="field-help">
                          Agent graph {j.agentRun.graphVersion} ·{" "}
                          {j.agentRun._count.steps} durable steps ·{" "}
                          <Status value={j.agentRun.state} />
                        </div>
                      )}
                      {j.error && (
                        <div className="alert error" role="alert">
                          {j.error}
                        </div>
                      )}
                      {j.status === "QUEUED" && editable && (
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await api(
                                base + `/ai/jobs/${j.id}/cancel`,
                                "POST",
                              );
                              setJobs(await api(base + "/ai/jobs"));
                            }, "Queued generation canceled.")
                          }
                        >
                          Cancel request
                        </button>
                      )}
                      {j.output && (
                        <>
                          {j.agentRun?.finalReview?.findings?.length > 0 && (
                            <details>
                              <summary>
                                Agent critique and compliance findings
                              </summary>
                              <ul>
                                {j.agentRun.finalReview.findings.map(
                                  (finding: Any, index: number) => (
                                    <li key={index}>
                                      <b>{finding.severity}:</b> {finding.label}
                                    </li>
                                  ),
                                )}
                              </ul>
                            </details>
                          )}
                          {j.task === "strategy" ? (
                            <div className="strategy-result">
                              <StrategyRecommendations
                                output={j.output}
                                review={j.agentRun?.finalReview}
                              />
                              <p>{j.output.positioning}</p>
                              <div className="pillar-grid">
                                {j.output.pillars.map((p: Any) => (
                                  <div key={p.name}>
                                    <h3>{p.name}</h3>
                                    <p>{p.purpose}</p>
                                  </div>
                                ))}
                              </div>
                              <h3>Content ideas</h3>
                              {j.output.ideas.map((idea: Any, i: number) => (
                                <div className="idea-row" key={i}>
                                  <div>
                                    <b>{idea.title}</b>
                                    <p>{idea.hook}</p>
                                    <small>
                                      {idea.platform} · {idea.purpose}
                                    </small>
                                  </div>
                                  <button
                                    className="button"
                                    disabled={
                                      !editable ||
                                      j.agentRun?.state !== "APPROVED" ||
                                      j.agentRun?.finalReview?.passed === false
                                    }
                                    onClick={() =>
                                      create({
                                        ...emptyDraft,
                                        title: idea.title,
                                        platform: platforms.includes(
                                          idea.platform,
                                        )
                                          ? idea.platform
                                          : "LinkedIn",
                                        hook: idea.hook,
                                        cta: idea.cta,
                                      })
                                    }
                                  >
                                    Use idea
                                  </button>
                                </div>
                              ))}
                              <p>
                                <b>Cadence:</b> {j.output.cadence}
                              </p>
                              <details>
                                <summary>Assumptions and experiments</summary>
                                <ul>
                                  {j.output.assumptions.map((s: string) => (
                                    <li key={s}>{s}</li>
                                  ))}
                                </ul>
                                <ul>
                                  {j.output.experiments.map((s: string) => (
                                    <li key={s}>{s}</li>
                                  ))}
                                </ul>
                              </details>
                            </div>
                          ) : (
                            <div className="generated-copy">
                              <b>{j.output.hook}</b>
                              <p>{j.output.body}</p>
                              <p>{j.output.cta}</p>
                              {j.output.scenes?.length > 0 && (
                                <span className="pill">
                                  {j.output.scenes.length} storyboard scenes
                                </span>
                              )}
                            </div>
                          )}
                          <div className="button-row">
                            {j.task === "content" && (
                              <button
                                className="button primary"
                                disabled={
                                  !editable ||
                                  (j.agentRun &&
                                    j.agentRun.state !== "APPROVED")
                                }
                                onClick={() =>
                                  create({ ...emptyDraft, ...j.output })
                                }
                              >
                                Review as a draft <ArrowRight size={16} />
                              </button>
                            )}
                            {j.agentRun?.state === "AWAITING_REVIEW" &&
                              approver && (
                                <>
                                  <button
                                    className="button primary"
                                    disabled={
                                      busy ||
                                      j.agentRun.finalReview?.passed === false
                                    }
                                    onClick={() => reviewAgentJob(j, "approve")}
                                  >
                                    <Check size={16} /> Approve agent result
                                  </button>
                                  <button
                                    className="button"
                                    disabled={busy}
                                    onClick={() => reviewAgentJob(j, "reject")}
                                  >
                                    <X size={16} /> Reject
                                  </button>
                                </>
                              )}
                            {j.agentRun && (
                              <button
                                className="button"
                                onClick={() =>
                                  run(async () => {
                                    const trace = await api(
                                      base + `/ai/jobs/${j.id}/trace`,
                                    );
                                    download(`agent-trace-${j.id}.json`, trace);
                                  }, "Agent trace exported.")
                                }
                              >
                                <Download size={16} /> Agent trace
                              </button>
                            )}
                            <button
                              className="button"
                              onClick={() =>
                                download(`${j.task}-${j.id}.json`, j.output)
                              }
                            >
                              <Download size={16} />
                              Export
                            </button>
                          </div>
                        </>
                      )}
                    </section>
                  ))}
              </div>
              {!jobs.length && !loading && (
                <Blank title="Your first request goes here">
                  Save your Brand Brain first so generated work reflects your
                  business.
                </Blank>
              )}
            </>
          )}
          {view === "analytics" && <AnalyticsPanel base={base} role={role} />}
        </>
      )}
    </div>
  );
}
