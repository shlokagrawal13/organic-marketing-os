"use client";
import { parseMediaStatus } from "./generated-media-status";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles, RefreshCw, Download, CheckCircle2 } from "lucide-react";
import { api } from "./api-client";
import {
  createWriteTracker,
  GENERATED_MEDIA_SAFE_ERRORS,
  sanitizeUserFacingError,
} from "./workspace-switch-guards";
import {
  EMPTY_MEDIA_HISTORY_FILTERS,
  MediaHistoryClientError,
  appendMediaOlderPage,
  buildMediaHistoryQuery,
  buildMediaHistoryScopeKey,
  confirmedGenerationState,
  matchesMediaAttachment,
  mediaCancellationOutcome,
  formatMediaStateLabel,
  jobMatchesHistoryFilters,
  mergeMediaHeadPage,
  orgIdFromBase,
  validateMediaHistoryPage,
  type MediaHistoryFilters,
} from "./generated-media-history-helpers";
import {
  MEDIA_GENERATION_KINDS,
  MEDIA_GENERATION_STATES,
  type MediaGenerationKindFilter,
  type MediaGenerationStateFilter,
} from "../../../packages/core/generated-media-history";
import historyStyles from "./generated-media-history.module.css";
import {
  extractReusablePromptJob,
  validatePickerAssetPage,
  validatePickerContentPage,
  PickerClientError,
  reconcileSourceSelection,
  reconcileTargetAfterSelfAttach,
  reconcileTargetSelection,
  type MediaPickerSourceSelection,
  type MediaPickerTargetSelection,
  type PickerAssetItem,
  type PickerContentItem,
} from "./generated-media-picker-helpers";
import {
  ReferenceImagePicker,
  TargetContentScenePicker,
} from "./generated-media-source-picker";
const INVALID_REFERENCES =
  "Generation references could not be verified. Refresh generations to try again.";
const INVALID_SETTINGS =
  "Generation settings could not be verified. Refresh generations to try again.";
type RecordData = Record<string, any>;
const stateLabels: Record<string, string> = {
  QUEUED: "Queued",
  SUBMITTING: "Sending to provider",
  PENDING: "Generating",
  OUTPUT_READY: "Checking media",
  SUCCEEDED: "Ready",
  CANCELED: "Canceled before submission",
  FAILED: "Failed — check cost review",
  UNKNOWN: "Outcome unknown — needs review",
};
const active = ["QUEUED", "SUBMITTING", "PENDING", "OUTPUT_READY"];
export default function GeneratedMediaPanel({
  base,
  role,
  onAssetsChanged,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  onAssetsChanged: () => Promise<void>;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const [status, setStatus] = useState<RecordData | null>(null),
    [jobs, setJobs] = useState<RecordData[]>([]),
    [content, setContent] = useState<PickerContentItem[]>([]),
    [contentTotal, setContentTotal] = useState<number | null>(null),
    [images, setImages] = useState<PickerAssetItem[]>([]),
    [imagesTotal, setImagesTotal] = useState<number | null>(null);
  const [kind, setKind] = useState("image"),
    [selectedSources, setSelectedSources] = useState<
      MediaPickerSourceSelection[]
    >([]),
    [imageSize, setImageSize] = useState("1024x1024"),
    [imageQuality, setImageQuality] = useState("medium"),
    [imageBackground, setImageBackground] = useState("opaque"),
    [voice, setVoice] = useState("alloy"),
    [voiceFormat, setVoiceFormat] = useState("wav"),
    [voiceSpeed, setVoiceSpeed] = useState(1),
    [prompt, setPrompt] = useState(""),
    [rightsNote, setRightsNote] = useState(""),
    [rights, setRights] = useState(false),
    [acceptedCost, setAcceptedCost] = useState(false);
  const [targetSelection, setTargetSelection] =
    useState<MediaPickerTargetSelection | null>(null);
  const [busy, setBusy] = useState(false),
    [activeJobAction, setActiveJobAction] = useState<{
      jobId: string;
      action: "attach" | "cancel";
    } | null>(null),
    [uncertainPending, setUncertainPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [historyFilters, setHistoryFilters] = useState<MediaHistoryFilters>(
    EMPTY_MEDIA_HISTORY_FILTERS,
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [totalHistoryCount, setTotalHistoryCount] = useState<number | null>(
    null,
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [staleCursorError, setStaleCursorError] = useState(false);
  const [hiddenCreatedNotice, setHiddenCreatedNotice] = useState(false);
  const mounted = useRef(true),
    scopeGenRef = useRef(0),
    settingsRef = useRef<ReturnType<typeof parseMediaStatus>>(null),
    loadGenRef = useRef(0),
    historyGenRef = useRef(0),
    historyCtrlRef = useRef<AbortController | null>(null),
    olderCtrlRef = useRef<AbortController | null>(null),
    activeBaseRef = useRef(base),
    activeFiltersRef = useRef<MediaHistoryFilters>(EMPTY_MEDIA_HISTORY_FILTERS),
    loadedOlderRef = useRef(false),
    historyFailedRef = useRef(false),
    targetSelectionRef = useRef<MediaPickerTargetSelection | null>(null),
    targetEditGenRef = useRef(0),
    promptRef = useRef<HTMLTextAreaElement | null>(null),
    errorRef = useRef(""),
    lock = useRef(false),
    pending = useRef<{ payload: string; key: string } | null>(null),
    seenAssets = useRef(new Set<string>());
  activeBaseRef.current = base;
  activeFiltersRef.current = historyFilters;
  targetSelectionRef.current = targetSelection;
  errorRef.current = error;
  const updateTargetSelection = useCallback(
    (next: MediaPickerTargetSelection | null) => {
      const prevStale = targetSelectionRef.current?.staleReason;
      targetEditGenRef.current += 1;
      targetSelectionRef.current = next;
      setTargetSelection(next);
      if (
        prevStale &&
        prevStale !== next?.staleReason &&
        errorRef.current === prevStale
      ) {
        errorRef.current = "";
        setError("");
      }
    },
    [],
  );
  const onAssetsChangedRef = useRef(onAssetsChanged);
  onAssetsChangedRef.current = onAssetsChanged;
  const expectedOrgId = orgIdFromBase(base);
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
  const canWrite = ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
  const sourceAssetIds = selectedSources.map((s) => s.id);
  const sourceIdsKey = sourceAssetIds.join(",");
  const hasStaleSelection =
    (kind === "image" && selectedSources.some((s) => Boolean(s.staleReason))) ||
    Boolean(targetSelection?.staleReason);
  const model = status?.models.find((m: RecordData) => m.kind === kind);
  const pricing =
    sourceAssetIds.length && kind === "image" ? model?.imageEdit : model;
  const denied = useRef(false);
  const clearPrivateData = useCallback(() => {
    loadGenRef.current++;
    historyGenRef.current++;
    historyCtrlRef.current?.abort();
    historyCtrlRef.current = null;
    olderCtrlRef.current?.abort();
    olderCtrlRef.current = null;
    loadedOlderRef.current = false;
    historyFailedRef.current = false;
    pending.current = null;
    setUncertainPending(false);
    setActiveJobAction(null);
    seenAssets.current.clear();
    settingsRef.current = null;
    setStatus(null);
    setJobs([]);
    setNextCursor(null);
    setHasMoreHistory(false);
    setTotalHistoryCount(null);
    setLoadingOlder(false);
    setHistoryError("");
    setStaleCursorError(false);
    setHiddenCreatedNotice(false);
    setHistoryFilters(EMPTY_MEDIA_HISTORY_FILTERS);
    activeFiltersRef.current = EMPTY_MEDIA_HISTORY_FILTERS;
    setContent([]);
    setContentTotal(null);
    setImages([]);
    setImagesTotal(null);
    setPrompt("");
    setRightsNote("");
    setRights(false);
    setAcceptedCost(false);
    targetEditGenRef.current += 1;
    targetSelectionRef.current = null;
    setTargetSelection(null);
    setSelectedSources([]);
    setNotice("");
  }, []);
  const denyAccess = useCallback(() => {
    denied.current = true;
    clearPrivateData();
    setError(
      "Media generation access is unavailable. Refresh generations to check your access.",
    );
  }, [clearPrivateData]);
  const load = useCallback(
    async (retry = false) => {
      if (denied.current && !retry) return;
      const scopeGen = scopeGenRef.current;
      const reqGen = ++loadGenRef.current;
      const reqBase = base;
      const reqFilters = activeFiltersRef.current;
      const reqFilterKey = buildMediaHistoryScopeKey(reqBase, reqFilters);
      const historyQuery = buildMediaHistoryQuery({ filters: reqFilters });
      try {
        const [configuration, rawHistory, drafts, assets] =
          await readProtectedSnapshot([
            api(`${reqBase}/media-generations/status`),
            api(`${reqBase}/media-generations${historyQuery}`),
            api(`${reqBase}/content?take=100`),
            api(`${reqBase}/assets?kind=IMAGE&take=100`),
          ]);
        if (
          !mounted.current ||
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current
        )
          return;
        const validated = validateMediaHistoryPage<RecordData>(
          rawHistory,
          orgIdFromBase(reqBase),
          reqFilters,
        );
        if (
          reqFilterKey !==
          buildMediaHistoryScopeKey(
            activeBaseRef.current,
            activeFiltersRef.current,
          )
        )
          return;
        if (denied.current) setError("");
        denied.current = false;
        const organizationId = orgIdFromBase(reqBase);
        let referencesValid = true;
        try {
          const contentPage = validatePickerContentPage(
            drafts,
            organizationId,
            0,
          );
          const assetPage = validatePickerAssetPage(assets, organizationId, 0);
          setContent(contentPage.items);
          setContentTotal(contentPage.total);
          setImages(assetPage.items);
          setImagesTotal(assetPage.total);
        } catch (error) {
          if (!(error instanceof PickerClientError)) throw error;
          referencesValid = false;
          setContent([]);
          setContentTotal(null);
          setImages([]);
          setImagesTotal(null);
        }
        const settings = referencesValid
          ? parseMediaStatus(configuration)
          : null;
        // Keep the same reference across identical polls. A changed quote
        // must invalidate any source/scene checks already in progress.
        if (JSON.stringify(settingsRef.current) !== JSON.stringify(settings)) {
          settingsRef.current = settings;
          setStatus(settings);
          setAcceptedCost(false);
        }
        if (!settings) {
          setError(referencesValid ? INVALID_SETTINGS : INVALID_REFERENCES);
        } else {
          setError((previous) =>
            previous === INVALID_SETTINGS || previous === INVALID_REFERENCES
              ? ""
              : previous,
          );
        }
        if (retry) {
          historyFailedRef.current = false;
          setHistoryError("");
          setStaleCursorError(false);
        }
        if (!historyFailedRef.current || retry) {
          setJobs((prev) =>
            loadedOlderRef.current
              ? mergeMediaHeadPage(prev, validated.items, reqFilters)
              : validated.items,
          );
          if (!loadedOlderRef.current) {
            setNextCursor(validated.nextCursor);
            setHasMoreHistory(validated.hasMore);
          }
          setTotalHistoryCount(validated.totalCount);
        }
        const newAssets = validated.items.filter(
          (j: RecordData) => j.assetId && !seenAssets.current.has(j.assetId),
        );
        validated.items.forEach((j: RecordData) => {
          if (j.assetId) seenAssets.current.add(j.assetId);
        });
        if (newAssets.length) await onAssetsChangedRef.current();
      } catch (e) {
        if (
          mounted.current &&
          scopeGen === scopeGenRef.current &&
          reqGen === loadGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          if (accessDenied(e)) return denyAccess();
          setError(
            e instanceof MediaHistoryClientError
              ? e.message
              : sanitizeUserFacingError(
                  (e as Error).message,
                  "Could not load media generations. Please try again.",
                  GENERATED_MEDIA_SAFE_ERRORS,
                ),
          );
        }
      }
    },
    [base, denyAccess],
  );
  const reloadHistoryPage = useCallback(
    async (filtersOverride?: MediaHistoryFilters) => {
      if (denied.current) return;
      const targetFilters = filtersOverride ?? activeFiltersRef.current;
      historyCtrlRef.current?.abort();
      olderCtrlRef.current?.abort();
      olderCtrlRef.current = null;
      const controller = new AbortController();
      historyCtrlRef.current = controller;
      const scopeGen = scopeGenRef.current;
      const hGen = ++historyGenRef.current;
      const reqBase = base;
      loadedOlderRef.current = false;
      historyFailedRef.current = false;
      setNextCursor(null);
      setHasMoreHistory(false);
      setLoadingOlder(false);
      setHistoryError("");
      setStaleCursorError(false);
      try {
        const query = buildMediaHistoryQuery({ filters: targetFilters });
        const raw = await api(
          `${reqBase}/media-generations${query}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (
          !mounted.current ||
          controller.signal.aborted ||
          scopeGen !== scopeGenRef.current ||
          hGen !== historyGenRef.current ||
          reqBase !== activeBaseRef.current
        ) {
          return;
        }
        const validated = validateMediaHistoryPage<RecordData>(
          raw,
          orgIdFromBase(reqBase),
          targetFilters,
        );
        setJobs(validated.items);
        setNextCursor(validated.nextCursor);
        setHasMoreHistory(validated.hasMore);
        setTotalHistoryCount(validated.totalCount);
        if (!targetFilters.state && !targetFilters.kind) {
          setHiddenCreatedNotice(false);
        }
      } catch (e) {
        if (
          !mounted.current ||
          controller.signal.aborted ||
          (e instanceof Error && e.name === "AbortError") ||
          scopeGen !== scopeGenRef.current ||
          hGen !== historyGenRef.current ||
          reqBase !== activeBaseRef.current
        ) {
          return;
        }
        if (accessDenied(e)) return denyAccess();
        historyFailedRef.current = true;
        setHistoryError(
          e instanceof MediaHistoryClientError
            ? e.message
            : sanitizeUserFacingError(
                (e as Error).message,
                "Could not load generation history. Please try again.",
                GENERATED_MEDIA_SAFE_ERRORS,
              ),
        );
      } finally {
        if (historyCtrlRef.current === controller) {
          historyCtrlRef.current = null;
        }
      }
    },
    [base, denyAccess],
  );
  const loadOlderHistory = useCallback(async () => {
    if (denied.current || !hasMoreHistory || !nextCursor || loadingOlder)
      return;
    olderCtrlRef.current?.abort();
    const controller = new AbortController();
    olderCtrlRef.current = controller;
    const scopeGen = scopeGenRef.current;
    const hGen = historyGenRef.current;
    const reqBase = base;
    const reqFilters = activeFiltersRef.current;
    setLoadingOlder(true);
    setHistoryError("");
    setStaleCursorError(false);
    try {
      const query = buildMediaHistoryQuery({
        filters: reqFilters,
        cursor: nextCursor,
      });
      const raw = await api(
        `${reqBase}/media-generations${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mounted.current ||
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        hGen !== historyGenRef.current ||
        reqBase !== activeBaseRef.current
      ) {
        return;
      }
      const validated = validateMediaHistoryPage<RecordData>(
        raw,
        expectedOrgId,
        reqFilters,
        nextCursor,
      );
      loadedOlderRef.current = true;
      setJobs((prev) => appendMediaOlderPage(prev, validated.items));
      setNextCursor(validated.nextCursor);
      setHasMoreHistory(validated.hasMore);
      if (validated.totalCount !== null) {
        setTotalHistoryCount(validated.totalCount);
      }
    } catch (e) {
      if (
        !mounted.current ||
        controller.signal.aborted ||
        (e instanceof Error && e.name === "AbortError") ||
        scopeGen !== scopeGenRef.current ||
        hGen !== historyGenRef.current ||
        reqBase !== activeBaseRef.current
      ) {
        return;
      }
      if (accessDenied(e)) return denyAccess();
      const httpStatus =
        typeof e === "object" && e !== null && "status" in e
          ? (e as { status?: unknown }).status
          : undefined;
      if (httpStatus === 400) {
        setNextCursor(null);
        setHasMoreHistory(false);
        setStaleCursorError(true);
        setHistoryError(
          "This history page expired or no longer matches your filters. Reload the first page.",
        );
        return;
      }
      if (e instanceof MediaHistoryClientError) {
        setHistoryError(e.message);
        return;
      }
      setHistoryError(
        "Could not load older generations. Previous results are kept; retry when ready.",
      );
    } finally {
      if (olderCtrlRef.current === controller) {
        olderCtrlRef.current = null;
        if (mounted.current) setLoadingOlder(false);
      }
    }
  }, [
    base,
    expectedOrgId,
    hasMoreHistory,
    nextCursor,
    loadingOlder,
    denyAccess,
  ]);
  useEffect(() => {
    scopeGenRef.current += 1;
    lock.current = false;
    denied.current = false;
    clearPrivateData();
    setError("");
    setBusy(false);
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      lock.current = false;
      tracker?.clear();
    };
  }, [base, clearPrivateData]);
  useEffect(() => {
    mounted.current = true;
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    setAcceptedCost(false);
  }, [
    kind,
    sourceIdsKey,
    pricing?.estimatedCostUsd,
    pricing?.credits,
    model?.model,
  ]);
  async function generate(event: React.FormEvent) {
    event.preventDefault();
    if (
      denied.current ||
      lock.current ||
      !status?.workerOnline ||
      !status.storageConfigured ||
      !model ||
      !pricing ||
      !rights ||
      !acceptedCost ||
      hasStaleSelection
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    if (
      (kind === "image" && selectedSources.length > 0) ||
      (targetSelection && targetSelection.sceneId)
    ) {
      let blocked = false;
      try {
        if (kind === "image" && selectedSources.length > 0) {
          const checkedSources: MediaPickerSourceSelection[] = [];
          for (const sel of selectedSources) {
            try {
              const fresh = await api(`${reqBase}/assets/${sel.id}`);
              checkedSources.push(
                reconcileSourceSelection(sel, fresh, orgIdFromBase(reqBase)),
              );
            } catch (err) {
              const statusCode = (err as { status?: number })?.status;
              if (statusCode === 404) {
                checkedSources.push({
                  ...sel,
                  staleReason:
                    "This reference image is no longer available. Remove or reselect it.",
                });
                continue;
              }
              throw err;
            }
          }
          if (
            !mounted.current ||
            scopeGen !== scopeGenRef.current ||
            reqBase !== activeBaseRef.current
          ) {
            lock.current = false;
            return;
          }
          setSelectedSources(checkedSources);
          const staleSource = checkedSources.find((s) => s.staleReason);
          if (staleSource) {
            setError(staleSource.staleReason!);
            blocked = true;
          }
        }
        if (targetSelection && targetSelection.sceneId) {
          try {
            const freshTarget = await api(
              `${reqBase}/content/${targetSelection.contentId}`,
            );
            if (
              !mounted.current ||
              scopeGen !== scopeGenRef.current ||
              reqBase !== activeBaseRef.current
            ) {
              lock.current = false;
              return;
            }
            const nextTarget = reconcileTargetSelection(
              targetSelection,
              freshTarget,
              orgIdFromBase(reqBase),
            );
            targetSelectionRef.current = nextTarget;
            setTargetSelection(nextTarget);
            if (nextTarget.staleReason) {
              if (!blocked) {
                errorRef.current = nextTarget.staleReason;
                setError(nextTarget.staleReason);
              }
              blocked = true;
            }
          } catch (err) {
            const statusCode = (err as { status?: number })?.status;
            if (statusCode === 404) {
              const msg =
                "Target content is no longer available. Clear or reselect it before generating.";
              const next = { ...targetSelection, staleReason: msg };
              targetSelectionRef.current = next;
              setTargetSelection(next);
              if (!blocked) {
                errorRef.current = msg;
                setError(msg);
              }
              blocked = true;
            } else {
              throw err;
            }
          }
        }
      } catch (e) {
        if (
          mounted.current &&
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          if (accessDenied(e)) {
            lock.current = false;
            setBusy(false);
            denyAccess();
            return;
          }
          setError(
            "Could not verify selected source or target before submitting. No generation was started.",
          );
        }
        lock.current = false;
        if (mounted.current) setBusy(false);
        return;
      }
      if (blocked) {
        lock.current = false;
        if (mounted.current) setBusy(false);
        return;
      }
    }
    if (
      !mounted.current ||
      scopeGen !== scopeGenRef.current ||
      reqBase !== activeBaseRef.current
    )
      return;
    if (status !== settingsRef.current || denied.current) {
      lock.current = false;
      setBusy(false);
      if (!denied.current && settingsRef.current) {
        setError(
          "Generation settings changed. Review the updated estimate before starting.",
        );
      }
      return;
    }
    const request = {
      kind,
      model: model.model,
      prompt,
      rightsConfirmed: true,
      rightsNote,
      maxCostUsd: pricing.estimatedCostUsd,
      ...(kind === "image"
        ? {
            options: {
              image: {
                size: imageSize,
                quality: imageQuality,
                background: imageBackground,
              },
            },
          }
        : kind === "voice"
          ? {
              options: {
                voice: {
                  voice,
                  responseFormat: voiceFormat,
                  speed: voiceSpeed,
                },
              },
            }
          : {}),
      ...(sourceAssetIds.length && kind === "image" ? { sourceAssetIds } : {}),
      ...(targetSelection && targetSelection.sceneId
        ? {
            target: {
              contentId: targetSelection.contentId,
              revision: targetSelection.revision,
              sceneId: targetSelection.sceneId,
              component: kind === "voice" ? "narration" : "visual",
            },
          }
        : {}),
    };
    const payload = JSON.stringify({ request, maxCredits: pricing.credits });
    if (pending.current?.payload !== payload)
      pending.current = { payload, key: crypto.randomUUID() };
    const releaseWrite = writeTrackerRef.current!.begin();
    try {
      const requestKey = pending.current.key;
      const created = await api(`${reqBase}/media-generations`, "POST", {
        requestKey,
        ...JSON.parse(payload),
      });
      releaseWrite();
      const confirmedState = confirmedGenerationState(
        created,
        orgIdFromBase(reqBase),
        requestKey,
        request,
        pricing.credits,
      );
      if (!confirmedState) {
        throw new Error(
          "Generation response was incomplete. Retry safely using the same request key.",
        );
      }
      if (
        denied.current ||
        !mounted.current ||
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      pending.current = null;
      setUncertainPending(false);
      const excludedByFilter = !jobMatchesHistoryFilters(
        { state: confirmedState, kind },
        activeFiltersRef.current,
      );
      setHiddenCreatedNotice(excludedByFilter);
      setNotice(
        confirmedState === "QUEUED"
          ? "Generation queued. You can leave this page; progress is saved."
          : "Saved generation found. Status: " +
              stateLabels[confirmedState] +
              ".",
      );
      setPrompt("");
      setAcceptedCost(false);
      await load();
    } catch (e) {
      releaseWrite();
      if (
        !denied.current &&
        mounted.current &&
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        if (accessDenied(e)) return denyAccess();
        setUncertainPending(true);
        setError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Could not start generation. Please try again.",
            GENERATED_MEDIA_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        lock.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  }
  async function act(job: RecordData, action: "cancel" | "attach") {
    if (denied.current || lock.current) return;
    lock.current = true;
    setBusy(true);
    setActiveJobAction({ jobId: String(job.id), action });
    setError("");
    setNotice("");
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const attachStartTargetGen = targetEditGenRef.current;
    const attachStartTarget = targetSelectionRef.current;
    const jobTargetContentId =
      action === "attach" && typeof job.request?.target?.contentId === "string"
        ? job.request.target.contentId
        : null;
    const jobTargetRevision =
      action === "attach" &&
      typeof job.request?.target?.revision === "number" &&
      Number.isInteger(job.request.target.revision)
        ? job.request.target.revision
        : null;
    const releaseWrite = writeTrackerRef.current!.begin();
    try {
      const result = (await api(
        `${reqBase}/media-generations/${job.id}/${action}`,
        "POST",
        action === "attach" ? { revision: job.request.target.revision } : {},
      )) as RecordData;
      releaseWrite();
      if (
        denied.current ||
        !mounted.current ||
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      const organizationId = orgIdFromBase(reqBase);
      const cancellation =
        action === "cancel"
          ? mediaCancellationOutcome(result, organizationId, job.id)
          : null;
      if (action === "cancel" && !cancellation) {
        setError(
          "Could not confirm cancellation. Refresh generations to check the saved status.",
        );
        return;
      }
      if (
        action === "attach" &&
        !matchesMediaAttachment(
          result,
          organizationId,
          job.id,
          jobTargetContentId,
          jobTargetRevision,
        )
      ) {
        setError(
          "Could not confirm attachment. Refresh generations and check the saved scene.",
        );
        return;
      }
      if (
        action === "attach" &&
        result?.alreadyAttached === false &&
        jobTargetContentId &&
        jobTargetRevision !== null &&
        attachStartTarget &&
        attachStartTarget.contentId === jobTargetContentId &&
        attachStartTarget.revision === jobTargetRevision &&
        attachStartTargetGen === targetEditGenRef.current
      ) {
        try {
          const freshTarget = await api(
            `${reqBase}/content/${jobTargetContentId}`,
          );
          if (
            denied.current ||
            !mounted.current ||
            scopeGen !== scopeGenRef.current ||
            reqBase !== activeBaseRef.current
          ) {
            return;
          }
          if (attachStartTargetGen === targetEditGenRef.current) {
            const reconciled = reconcileTargetAfterSelfAttach({
              currentSelection: attachStartTarget,
              attachTargetContentId: jobTargetContentId,
              attachExpectedPriorRevision: jobTargetRevision,
              attachResult: result,
              freshRaw: freshTarget,
              expectedOrgId: orgIdFromBase(reqBase),
            });
            if (
              reconciled.updated ||
              reconciled.selection.staleReason !== attachStartTarget.staleReason
            ) {
              targetSelectionRef.current = reconciled.selection;
              setTargetSelection(reconciled.selection);
            }
          }
        } catch (verifyErr) {
          if (
            denied.current ||
            !mounted.current ||
            scopeGen !== scopeGenRef.current ||
            reqBase !== activeBaseRef.current
          ) {
            return;
          }
          if (accessDenied(verifyErr)) {
            const statusCode = (verifyErr as { status?: number })?.status;
            if (statusCode === 404) {
              if (attachStartTargetGen === targetEditGenRef.current) {
                const next = {
                  ...attachStartTarget,
                  staleReason:
                    "Target content is no longer available. Clear or reselect it before generating.",
                };
                targetSelectionRef.current = next;
                setTargetSelection(next);
              }
            } else {
              return denyAccess();
            }
          }
          // Transient verify failure leaves prior revision frozen so pre-submit check still protects.
        }
      }
      if (action === "attach") {
        setNotice(
          result.alreadyAttached
            ? "Media was already attached to the saved scene."
            : "Media attached to the saved scene. Review and approve the new draft revision.",
        );
      } else if (cancellation === "CANCELED") {
        setNotice(
          typeof result.creditReservationId === "string" &&
            result.creditReservationId.trim()
            ? "Canceled before submission. Reserved credits were released."
            : "Canceled before submission.",
        );
      } else if (cancellation === "REQUESTED") {
        setNotice(
          "Cancellation requested. The provider may still finish and charge for this job.",
        );
      } else if (cancellation) {
        setNotice(
          "Generation status: " +
            stateLabels[cancellation] +
            ". Cancellation was not confirmed.",
        );
      }
      await load();
    } catch (e) {
      releaseWrite();
      if (
        !denied.current &&
        mounted.current &&
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        if (accessDenied(e)) return denyAccess();
        setError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Could not update generation. Please try again.",
            GENERATED_MEDIA_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        lock.current = false;
        if (mounted.current) {
          setBusy(false);
          setActiveJobAction(null);
        }
      }
    }
  }
  function reusePrompt(job: RecordData) {
    const reusable = extractReusablePromptJob(job);
    if (!reusable || busy || denied.current) return;
    if (!status?.models?.some((m: RecordData) => m.kind === reusable.kind)) {
      return;
    }
    setKind(reusable.kind);
    setPrompt(reusable.prompt);
    setSelectedSources([]);
    updateTargetSelection(null);
    setRights(false);
    setAcceptedCost(false);
    setError("");
    setNotice(
      "Prompt loaded into the form. Review target, reference images, rights, and cost before starting a new generation.",
    );
    promptRef.current?.focus();
  }
  return (
    <section
      className="panel generated-panel"
      aria-labelledby="generated-media-heading"
    >
      <div className="section-top">
        <div>
          <p className="eyebrow">MAKE YOUR NEXT ASSET</p>
          <h2 id="generated-media-heading">Generate media</h2>
          <p className="muted">
            Create an image, short clip or AI voice, then review it in your
            private library.
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => void load(true)}
          disabled={busy}
          aria-label="Refresh generations"
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {error && (
        <div role="alert" className="alert error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="alert success">
          {notice}
        </div>
      )}
      {!status && error ? null : !status ? (
        <p role="status">Loading generation settings…</p>
      ) : !status.models.length ? (
        <div className="alert">
          Media generation is not configured. Ask your administrator to enable a
          provider, model and price. You can still upload your own assets.
        </div>
      ) : (
        <>
          {(!status.workerOnline || !status.storageConfigured) && (
            <div className="alert">
              Generation is temporarily unavailable. Your administrator needs to
              check the media worker and private storage.
            </div>
          )}
          {canWrite ? (
            <form onSubmit={generate} className="generation-form">
              <div className="form-grid">
                <label>
                  Media to generate
                  <select
                    value={kind}
                    disabled={busy}
                    onChange={(e) => {
                      setKind(e.target.value);
                      setSelectedSources([]);
                    }}
                  >
                    <option
                      value="image"
                      disabled={
                        !status.models.some(
                          (m: RecordData) => m.kind === "image",
                        )
                      }
                    >
                      Image
                    </option>
                    <option
                      value="video"
                      disabled={
                        !status.models.some(
                          (m: RecordData) => m.kind === "video",
                        )
                      }
                    >
                      Video clip
                    </option>
                    <option
                      value="voice"
                      disabled={
                        !status.models.some(
                          (m: RecordData) => m.kind === "voice",
                        )
                      }
                    >
                      AI voice
                    </option>
                  </select>
                </label>
                <div className="generation-preset">
                  <span className="field-help">Provider preset</span>
                  <strong>
                    {model?.model || "Choose an available media type"}
                  </strong>
                  <span className="muted">
                    {kind === "image"
                      ? `One ${imageSize.replace("x", " × ")} PNG · ${imageQuality} quality · ${imageBackground} background`
                      : kind === "video"
                        ? "One 4-second portrait clip · 720 × 1280"
                        : `${voice} voice · ${voiceFormat.toUpperCase()} · ${voiceSpeed}× speed · label shared audio as AI-generated`}
                  </span>
                </div>
              </div>
              {kind === "image" && model?.options && (
                <div className="form-grid">
                  <label>
                    Image size
                    <select
                      value={imageSize}
                      onChange={(e) => setImageSize(e.target.value)}
                      disabled={busy}
                    >
                      {model.options.sizes.map((value: string) => (
                        <option key={value} value={value}>
                          {value.replace("x", " × ")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quality
                    <select
                      value={imageQuality}
                      onChange={(e) => setImageQuality(e.target.value)}
                      disabled={busy}
                    >
                      {model.options.qualities.map((value: string) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Background
                    <select
                      value={imageBackground}
                      onChange={(e) => setImageBackground(e.target.value)}
                      disabled={busy}
                    >
                      {model.options.backgrounds.map((value: string) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {kind === "voice" && model?.options && (
                <div className="form-grid">
                  <label>
                    Voice
                    <select
                      value={voice}
                      onChange={(e) => setVoice(e.target.value)}
                      disabled={busy}
                    >
                      {model.options.voices.map((value: string) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Audio format
                    <select
                      value={voiceFormat}
                      onChange={(e) => setVoiceFormat(e.target.value)}
                      disabled={busy}
                    >
                      {model.options.responseFormats.map((value: string) => (
                        <option key={value} value={value}>
                          {value.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Speed ({voiceSpeed}×)
                    <input
                      type="range"
                      min={model.options.speed.min}
                      max={model.options.speed.max}
                      step={model.options.speed.step}
                      value={voiceSpeed}
                      onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                      disabled={busy}
                    />
                  </label>
                </div>
              )}
              {kind === "image" && model?.imageEdit && (
                <ReferenceImagePicker
                  base={base}
                  expectedOrgId={expectedOrgId}
                  maxSourceImages={model.imageEdit.maxSourceImages}
                  initialItems={images}
                  initialTotal={imagesTotal}
                  selectedSources={selectedSources}
                  onChangeSelected={setSelectedSources}
                  onAccessDenied={denyAccess}
                  disabled={busy}
                />
              )}
              <label>
                {kind === "voice" ? "Narration text" : "Describe your media"}
                <textarea
                  ref={promptRef}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  required
                  maxLength={4000}
                  rows={4}
                  disabled={busy}
                  placeholder={
                    kind === "voice"
                      ? "Write the exact words to speak…"
                      : "Describe the subject, setting, style and composition…"
                  }
                />
              </label>
              <TargetContentScenePicker
                base={base}
                expectedOrgId={expectedOrgId}
                kind={kind}
                initialItems={content}
                initialTotal={contentTotal}
                targetSelection={targetSelection}
                onChangeTarget={updateTargetSelection}
                onAccessDenied={denyAccess}
                disabled={busy}
              />
              <label>
                Generation rights note
                <input
                  value={rightsNote}
                  onChange={(e) => setRightsNote(e.target.value)}
                  required
                  maxLength={1000}
                  disabled={busy}
                  placeholder="Record ownership, licenses and any required consent"
                />
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={rights}
                  onChange={(e) => setRights(e.target.checked)}
                  disabled={busy}
                />
                I have the rights and consent needed for this generation.
              </label>
              {model && pricing && (
                <div className="generation-cost">
                  <strong>
                    Estimated provider cost: $
                    {pricing.estimatedCostUsd.toFixed(4)}
                  </strong>
                  <p>
                    {status.billingMode === "credits"
                      ? `${pricing.credits} credits reserved now; charged when validated media is delivered.`
                      : "Self-hosted: provider charges are billed to your configured provider account."}{" "}
                    USD estimates are set by your administrator and do not
                    enforce a provider spending cap.
                  </p>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={acceptedCost}
                      onChange={(e) => setAcceptedCost(e.target.checked)}
                      disabled={busy}
                    />
                    I accept this estimate and the credit charge shown above.
                  </label>
                  <p className="field-help">
                    An uncertain provider outcome keeps reserved credits under
                    review. Canceling after submission does not guarantee a
                    refund.
                  </p>
                </div>
              )}
              {uncertainPending && pending.current && (
                <div className={historyStyles.pendingKeyNotice} role="status">
                  <span>
                    Your last generation request may or may not have been saved.
                    Its idempotency key is preserved for this exact prompt and
                    options. Check saved generations before retrying.
                  </span>
                  <div className={historyStyles.actions}>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={() => void reloadHistoryPage()}
                    >
                      Check saved generations
                    </button>
                  </div>
                </div>
              )}
              <div className="upload-action">
                <button
                  className="button primary"
                  disabled={
                    busy ||
                    !model ||
                    !pricing ||
                    !rights ||
                    !acceptedCost ||
                    !prompt.trim() ||
                    !rightsNote.trim() ||
                    !status.workerOnline ||
                    !status.storageConfigured ||
                    hasStaleSelection
                  }
                >
                  <Sparkles size={17} />
                  {busy ? "Saving request…" : "Start generation"}
                </button>
                <span className="muted">
                  Review generated media before publishing.
                </span>
              </div>
            </form>
          ) : (
            <p className="muted">
              Your role can view generation history. A creator or editor can
              generate media.
            </p>
          )}
        </>
      )}
      <div className="generation-history">
        <h3>Recent generations</h3>
        <div className={historyStyles.filterBar}>
          <label>
            Generation status
            <select
              value={historyFilters.state}
              disabled={busy}
              onChange={(e) => {
                const next: MediaHistoryFilters = {
                  ...historyFilters,
                  state: e.target.value as MediaGenerationStateFilter | "",
                };
                activeFiltersRef.current = next;
                setHistoryFilters(next);
                setHiddenCreatedNotice(false);
                void reloadHistoryPage(next);
              }}
            >
              <option value="">All statuses</option>
              {MEDIA_GENERATION_STATES.map((state) => (
                <option key={state} value={state}>
                  {formatMediaStateLabel(state)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Generation type
            <select
              value={historyFilters.kind}
              disabled={busy}
              onChange={(e) => {
                const next: MediaHistoryFilters = {
                  ...historyFilters,
                  kind: e.target.value as MediaGenerationKindFilter | "",
                };
                activeFiltersRef.current = next;
                setHistoryFilters(next);
                setHiddenCreatedNotice(false);
                void reloadHistoryPage(next);
              }}
            >
              <option value="">All types</option>
              {MEDIA_GENERATION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k === "image"
                    ? "Image"
                    : k === "video"
                      ? "Video clip"
                      : "AI voice"}
                </option>
              ))}
            </select>
          </label>
          {(historyFilters.state || historyFilters.kind) && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                activeFiltersRef.current = EMPTY_MEDIA_HISTORY_FILTERS;
                setHistoryFilters(EMPTY_MEDIA_HISTORY_FILTERS);
                setHiddenCreatedNotice(false);
                void reloadHistoryPage(EMPTY_MEDIA_HISTORY_FILTERS);
              }}
            >
              Reset history filters
            </button>
          )}
        </div>
        <div className={historyStyles.metaRow}>
          <span role="status" aria-live="polite">
            {totalHistoryCount !== null
              ? `Showing ${jobs.length} of ${totalHistoryCount} generation${totalHistoryCount === 1 ? "" : "s"}`
              : `Showing ${jobs.length} generation${jobs.length === 1 ? "" : "s"}`}
          </span>
          {(historyFilters.state || historyFilters.kind) && (
            <span>
              Items that change status may move between filtered pages on
              refresh.
            </span>
          )}
        </div>
        {hiddenCreatedNotice && (
          <div className="inline-notice" role="status">
            <span>
              Saved generation hidden by your current history filters.
            </span>{" "}
            <button
              type="button"
              className="button"
              onClick={() => {
                activeFiltersRef.current = EMPTY_MEDIA_HISTORY_FILTERS;
                setHistoryFilters(EMPTY_MEDIA_HISTORY_FILTERS);
                setHiddenCreatedNotice(false);
                void reloadHistoryPage(EMPTY_MEDIA_HISTORY_FILTERS);
              }}
            >
              Show all generations
            </button>
          </div>
        )}
        {historyError && (
          <div className={historyStyles.alertRow}>
            <div className="alert error" role="alert">
              <span>{historyError}</span>
            </div>
            <div className={historyStyles.actions}>
              {staleCursorError ? (
                <button
                  type="button"
                  className="button"
                  onClick={() => void reloadHistoryPage()}
                >
                  Reload first page
                </button>
              ) : nextCursor ? (
                <button
                  type="button"
                  className="button"
                  disabled={loadingOlder}
                  onClick={() => void loadOlderHistory()}
                >
                  Retry older page
                </button>
              ) : (
                <button
                  type="button"
                  className="button"
                  onClick={() => void reloadHistoryPage()}
                >
                  Retry history
                </button>
              )}
            </div>
          </div>
        )}
        {!jobs.length ? (
          <p className="muted">
            {historyFilters.state || historyFilters.kind
              ? "No generations matched your selected filters."
              : "No generations yet. Your saved jobs will appear here."}
          </p>
        ) : (
          jobs.map((job) => (
            <article
              key={job.id}
              className="generation-job"
              aria-label={`Generation: ${job.request.prompt}`}
            >
              <div className="section-top">
                <span className="pill">{job.request.kind}</span>
                <strong role="status">
                  {stateLabels[job.state] || job.state}
                </strong>
              </div>
              <p className="generation-prompt">{job.request.prompt}</p>
              <p className="field-help">
                {job.request.model} · {new Date(job.createdAt).toLocaleString()}{" "}
                · {job.quotedCredits} credits quoted · provider cost{" "}
                {job.actualCostUsd === null
                  ? "not reported"
                  : `$${job.actualCostUsd.toFixed(4)}`}
              </p>
              {job.state === "UNKNOWN" ? (
                <p className="alert error">
                  Charges may apply. Check the provider outcome and credits
                  before starting another request.
                </p>
              ) : (
                job.error && (
                  <p className="alert error" role="alert">
                    {sanitizeUserFacingError(
                      job.error,
                      "Generation failed. Review status and credits before retrying.",
                      GENERATED_MEDIA_SAFE_ERRORS,
                    )}
                  </p>
                )
              )}
              {job.cancellationNotice && (
                <p className="field-help">{job.cancellationNotice}</p>
              )}
              {job.assetId && (
                <div className="generated-preview">
                  {job.request.kind === "image" ? (
                    <img
                      src={`/api${base}/assets/${job.assetId}/file`}
                      alt={`Generated image: ${job.request.prompt}`}
                      loading="lazy"
                    />
                  ) : job.request.kind === "video" ? (
                    <video
                      controls
                      preload="metadata"
                      aria-label="Generated video preview"
                      src={`/api${base}/assets/${job.assetId}/file`}
                    />
                  ) : (
                    <>
                      <p className="field-help">AI-generated voice</p>
                      <audio
                        controls
                        preload="metadata"
                        aria-label="Generated voice preview"
                        src={`/api${base}/assets/${job.assetId}/file`}
                      />
                    </>
                  )}
                </div>
              )}
              <div className="upload-action">
                {job.assetId && (
                  <a
                    className="button"
                    href={`/api${base}/assets/${job.assetId}/file?download=1`}
                  >
                    <Download size={16} />
                    Download generated media
                  </a>
                )}
                {canWrite &&
                  job.state === "SUCCEEDED" &&
                  job.request.target &&
                  !job.attachedRevision && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => act(job, "attach")}
                    >
                      <CheckCircle2 size={16} />
                      {activeJobAction?.jobId === job.id &&
                      activeJobAction?.action === "attach"
                        ? "Attaching…"
                        : "Attach to saved scene"}
                    </button>
                  )}
                {job.attachedRevision && (
                  <span className="muted">
                    Attached at revision {job.attachedRevision}
                  </span>
                )}
                {canWrite &&
                  active.includes(job.state) &&
                  !job.cancellationRequestedAt && (
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => act(job, "cancel")}
                    >
                      {activeJobAction?.jobId === job.id &&
                      activeJobAction?.action === "cancel"
                        ? "Canceling…"
                        : job.state === "QUEUED"
                          ? "Cancel generation"
                          : "Request cancellation"}
                    </button>
                  )}
                {canWrite &&
                  (() => {
                    const reusable = extractReusablePromptJob(job);
                    if (
                      !reusable ||
                      !status?.models?.some(
                        (m: RecordData) => m.kind === reusable.kind,
                      )
                    ) {
                      return null;
                    }
                    return (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={() => reusePrompt(job)}
                      >
                        Reuse prompt in form
                      </button>
                    );
                  })()}
              </div>
            </article>
          ))
        )}
        {hasMoreHistory && nextCursor && (
          <div className={historyStyles.pagerRow}>
            <button
              type="button"
              className="button"
              disabled={loadingOlder || busy}
              onClick={() => void loadOlderHistory()}
            >
              {loadingOlder ? "Loading older…" : "Load older generations"}
            </button>
          </div>
        )}
        {!hasMoreHistory && jobs.length > 0 && totalHistoryCount !== null && (
          <p className="field-help">End of generation history.</p>
        )}
      </div>
    </section>
  );
}
