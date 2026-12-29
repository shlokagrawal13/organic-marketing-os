"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import { readProtectedSnapshot } from "./protected-snapshot";
import {
  buildSocialDirectoryPath,
  isInvalidChannelCursorError,
  mergeUniqueChannels,
  parseSocialChannelDirectoryPage,
  SOCIAL_DIRECTORY_PAGE_SIZE,
} from "./social-channel-directory-helpers";
import {
  classifyChannelHealth,
  extractWorkspaceIdFromBase,
  isSupportedYoutubeProvider,
  nextExpiryDelayMs,
} from "./social-channel-helpers";
import {
  AttemptItem,
  attemptNoticeForStatus,
  ChannelItem,
  collectConsistencyIssues,
  deniedMessageForError,
  IntentItem,
  isAttemptMissing,
  isChannelEligible,
  isConfirmedAccessDenial,
  isManualGuidanceExpired,
  isOptionalReviewMissing,
  isPreparationUnavailable,
  isPreviewIneligible,
  isReviewExpired,
  isScheduleMissing,
  isUncertainWriteError,
  ManualGuidanceItem,
  parseAttemptState,
  parseIntentList,
  parseManualGuidance,
  parsePostingGuidance,
  parsePreview,
  parsePublishAttemptConfirmation,
  parseReconcileAttemptConfirmation,
  parseRenderList,
  parseReview,
  parseScheduleCancelConfirmation,
  parseScheduleCreateConfirmation,
  parseScheduleState,
  PostingGuidanceItem,
  PreviewItem,
  reconcileNoticeForStatus,
  remainingManualGuidanceMs,
  RenderItem,
  ReviewItem,
  sanitizePublishingError,
  ScheduleItem,
} from "./youtube-policy-review-helpers";
import styles from "./youtube-policy-review.module.css";

type Choice = "" | "yes" | "no";

type PreviewResult =
  | { kind: "ok"; data: PreviewItem }
  | { kind: "ineligible"; message: string }
  | { kind: "error"; message: string }
  | { kind: "skipped" };

type ReviewResult =
  | { kind: "ok"; data: ReviewItem }
  | { kind: "missing" }
  | { kind: "error"; message: string };

export default function YoutubePolicyReview({
  base,
  contentId,
  revision,
  onNavigate,
}: {
  base: string;
  contentId: string;
  revision: number;
  onNavigate: (view: string) => void;
}) {
  const scopeKey = `${base}|${contentId}|${revision}`;
  const path = `${base}/publication-intents`;

  const [renders, setRenders] = useState<RenderItem[]>([]);
  const [intents, setIntents] = useState<IntentItem[]>([]);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [extraChannels, setExtraChannels] = useState<ChannelItem[]>([]);
  const [missingChannelIds, setMissingChannelIds] = useState<string[]>([]);
  const [channelTotalCount, setChannelTotalCount] = useState<number | null>(
    null,
  );
  const [channelNextCursor, setChannelNextCursor] = useState<string | null>(
    null,
  );
  const [channelHasMore, setChannelHasMore] = useState(false);
  const [loadingMoreChannels, setLoadingMoreChannels] = useState(false);
  const [channelLoadError, setChannelLoadError] = useState("");
  const [renderId, setRenderId] = useState("");
  const [intent, setIntent] = useState<IntentItem | null>(null);
  const [preview, setPreview] = useState<PreviewItem | null>(null);
  const [previewStatus, setPreviewStatus] = useState<
    "idle" | "ok" | "ineligible" | "error" | "skipped"
  >("idle");
  const [previewError, setPreviewError] = useState("");
  const [review, setReview] = useState<ReviewItem | null>(null);
  const [reviewStatus, setReviewStatus] = useState<
    "idle" | "ok" | "missing" | "error"
  >("idle");
  const [reviewError, setReviewError] = useState("");
  const [attempt, setAttempt] = useState<AttemptItem | null>(null);
  const [schedule, setSchedule] = useState<ScheduleItem | null>(null);
  const [canSchedule, setCanSchedule] = useState(false);
  const [scheduleTime, setScheduleTime] = useState("");
  const [schedulePhrase, setSchedulePhrase] = useState("");
  const [scheduleAck, setScheduleAck] = useState(false);
  const [postingGuidance, setPostingGuidance] =
    useState<PostingGuidanceItem | null>(null);
  const [manualGuidance, setManualGuidance] =
    useState<ManualGuidanceItem | null>(null);
  const [manualGuidanceAck, setManualGuidanceAck] = useState(false);
  const [guidanceTime, setGuidanceTime] = useState("");
  const [canPublish, setCanPublish] = useState(false);
  const [canReconcile, setCanReconcile] = useState(false);
  const [publishPhrase, setPublishPhrase] = useState("");
  const [publishAck, setPublishAck] = useState(false);
  const [connectionId, setConnectionId] = useState("");
  const [privacyStatus, setPrivacyStatus] = useState("");
  const [madeForKids, setMadeForKids] = useState<Choice>("");
  const [syntheticMedia, setSyntheticMedia] = useState<Choice>("");
  const [metadataAck, setMetadataAck] = useState(false);
  const [audienceAck, setAudienceAck] = useState(false);
  const [syntheticAck, setSyntheticAck] = useState(false);
  const [rightsAck, setRightsAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const channelSelectId = useId();
  const channelSelectRef = useRef<HTMLSelectElement | null>(null);
  const [publishOutcomeUncertain, setPublishOutcomeUncertain] = useState(false);
  const [scheduleOutcomeUncertain, setScheduleOutcomeUncertain] =
    useState(false);
  const [cancelOutcomeUncertain, setCancelOutcomeUncertain] = useState(false);
  const [reconcileOutcomeUncertain, setReconcileOutcomeUncertain] =
    useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const isMountedRef = useRef(true);
  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const openGenRef = useRef(0);
  const dirAbortRef = useRef<AbortController | null>(null);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const loadMoreLockRef = useRef(false);
  const channelsRef = useRef<ChannelItem[]>([]);
  const extraChannelsRef = useRef<ChannelItem[]>([]);
  const connectionIdRef = useRef("");
  const actionLockRef = useRef(false);
  const activeMutationCountRef = useRef(0);
  const activeScopeRef = useRef(scopeKey);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement | null>(null);
  activeScopeRef.current = scopeKey;
  channelsRef.current = channels;
  extraChannelsRef.current = extraChannels;
  connectionIdRef.current = connectionId;

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (activeMutationCountRef.current > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    if (
      denied ||
      (channels.length === 0 && extraChannels.length === 0 && !review)
    )
      return;
    const syncClock = () => setNowMs(Date.now());
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncClock();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", syncClock);
    const timestamps: Array<string | null> = [];
    for (const ch of [...channels, ...extraChannels]) {
      if (!ch.revokedAt && isSupportedYoutubeProvider(ch.provider)) {
        timestamps.push(ch.tokenExpiresAt, ch.refreshTokenExpiresAt);
      }
    }
    if (review) timestamps.push(review.expiresAt);
    const delay = nextExpiryDelayMs(timestamps, nowMs, 60_000);
    const timer =
      delay !== null ? window.setTimeout(syncClock, delay) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", syncClock);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [channels, extraChannels, denied, nowMs, review]);

  useEffect(() => {
    if (!manualGuidance) return;
    const remaining = remainingManualGuidanceMs(manualGuidance, Date.now());
    const timer = window.setTimeout(
      () => {
        setManualGuidance(null);
        setManualGuidanceAck(false);
        setPublishAck(false);
        setPublishPhrase("");
        setNotice(
          "Immediate posting guidance expired after two minutes. Review guidance again before publishing.",
        );
      },
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [manualGuidance]);

  const clearSelection = useCallback(() => {
    setIntent(null);
    setPreview(null);
    setPreviewStatus("idle");
    setPreviewError("");
    setReview(null);
    setReviewStatus("idle");
    setReviewError("");
    setConnectionId("");
    setPrivacyStatus("");
    setMadeForKids("");
    setSyntheticMedia("");
    setMetadataAck(false);
    setAudienceAck(false);
    setSyntheticAck(false);
    setRightsAck(false);
    setAttempt(null);
    setSchedule(null);
    setPostingGuidance(null);
    setManualGuidance(null);
    setManualGuidanceAck(false);
    setGuidanceTime("");
    setCanSchedule(false);
    setScheduleTime("");
    setSchedulePhrase("");
    setScheduleAck(false);
    setCanPublish(false);
    setCanReconcile(false);
    setPublishPhrase("");
    setPublishAck(false);
    setPublishOutcomeUncertain(false);
    setScheduleOutcomeUncertain(false);
    setCancelOutcomeUncertain(false);
    setReconcileOutcomeUncertain(false);
  }, []);

  const clearProtectedState = useCallback(() => {
    dirAbortRef.current?.abort();
    dirAbortRef.current = null;
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    loadMoreLockRef.current = false;
    channelsRef.current = [];
    extraChannelsRef.current = [];
    setRenders([]);
    setIntents([]);
    setChannels([]);
    setExtraChannels([]);
    setMissingChannelIds([]);
    setChannelTotalCount(null);
    setChannelNextCursor(null);
    setChannelHasMore(false);
    setLoadingMoreChannels(false);
    setChannelLoadError("");
    setRenderId("");
    clearSelection();
  }, [clearSelection]);

  const handleDenial = useCallback(
    (err: unknown) => {
      if (!isConfirmedAccessDenial(err)) return false;
      scopeGenRef.current += 1;
      loadGenRef.current += 1;
      openGenRef.current += 1;
      actionLockRef.current = false;
      activeMutationCountRef.current = 0;
      clearProtectedState();
      setNotice("");
      setLoading(false);
      setBusy(false);
      setDenied(true);
      setError(deniedMessageForError(err));
      headingRef.current?.focus();
      return true;
    },
    [clearProtectedState],
  );

  const load = useCallback(async () => {
    const scopeGen = scopeGenRef.current;
    const reqGen = ++loadGenRef.current;
    const reqScope = scopeKey;
    const reqOrgId = expectedOrgId;
    if (!reqOrgId) {
      clearProtectedState();
      setLoading(false);
      setError("Workspace identity is invalid. Reload and try again.");
      return;
    }
    dirAbortRef.current?.abort();
    const controller = new AbortController();
    dirAbortRef.current = controller;
    loadMoreLockRef.current = false;
    const savedId = connectionIdRef.current;
    const includeIds = savedId ? [savedId] : [];
    setLoading(true);
    setError("");
    setChannelLoadError("");
    setChannelNextCursor(null);
    setChannelHasMore(false);
    setLoadingMoreChannels(false);
    try {
      const [rawRenders, rawIntents, rawChannels] = await readProtectedSnapshot(
        [
          api(
            base + `/renders?contentId=${encodeURIComponent(contentId)}`,
            "GET",
            undefined,
            controller.signal,
          ),
          api(
            base +
              `/publication-intents?contentId=${encodeURIComponent(contentId)}`,
            "GET",
            undefined,
            controller.signal,
          ),
          api(
            buildSocialDirectoryPath(base, {
              take: SOCIAL_DIRECTORY_PAGE_SIZE,
              includeIds,
            }),
            "GET",
            undefined,
            controller.signal,
          ),
        ],
      );
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqScope !== activeScopeRef.current
      ) {
        return;
      }
      const eligible = parseRenderList(rawRenders, revision);
      const parsedIntents = parseIntentList(rawIntents, contentId);
      const channelPage = parseSocialChannelDirectoryPage(
        rawChannels,
        reqOrgId,
        {
          expectedTake: SOCIAL_DIRECTORY_PAGE_SIZE,
          requestedIncludeIds: includeIds,
        },
      );
      setNowMs(Date.now());
      setDenied(false);
      setRenders(eligible);
      setRenderId((old) =>
        eligible.some((item) => item.id === old) ? old : eligible[0]?.id || "",
      );
      setIntents(parsedIntents);
      channelsRef.current = channelPage.items;
      extraChannelsRef.current = channelPage.includedItems;
      setChannels(channelPage.items);
      setExtraChannels(channelPage.includedItems);
      setMissingChannelIds(channelPage.missingIncludedIds);
      setChannelTotalCount(channelPage.totalCount);
      setChannelNextCursor(channelPage.nextCursor);
      setChannelHasMore(channelPage.hasMore);
      setError("");
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err as { name?: unknown })?.name === "AbortError" ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqScope !== activeScopeRef.current
      ) {
        return;
      }
      if (handleDenial(err)) return;
      clearProtectedState();
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not load approved renders, preparations, or channels. Please try again.",
        ),
      );
    } finally {
      if (dirAbortRef.current === controller) {
        dirAbortRef.current = null;
      }
      if (
        scopeGen === scopeGenRef.current &&
        reqGen === loadGenRef.current &&
        reqScope === activeScopeRef.current
      ) {
        setLoading(false);
      }
    }
  }, [
    base,
    contentId,
    expectedOrgId,
    revision,
    scopeKey,
    handleDenial,
    clearProtectedState,
  ]);

  const loadMoreChannels = useCallback(async () => {
    if (
      denied ||
      !expectedOrgId ||
      !channelHasMore ||
      !channelNextCursor ||
      loading ||
      busy ||
      loadMoreLockRef.current
    ) {
      return;
    }
    loadMoreLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqGen = loadGenRef.current;
    const reqScope = scopeKey;
    const reqOrgId = expectedOrgId;
    const cursorToUse = channelNextCursor;
    const controller = new AbortController();
    dirAbortRef.current = controller;
    setLoadingMoreChannels(true);
    setChannelLoadError("");
    try {
      const raw = await api(
        buildSocialDirectoryPath(base, {
          take: SOCIAL_DIRECTORY_PAGE_SIZE,
          cursor: cursorToUse,
        }),
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqScope !== activeScopeRef.current
      ) {
        return;
      }
      const page = parseSocialChannelDirectoryPage(raw, reqOrgId, {
        expectedTake: SOCIAL_DIRECTORY_PAGE_SIZE,
      });
      let mergedRows: ChannelItem[];
      try {
        mergedRows = mergeUniqueChannels(
          channelsRef.current,
          page.items,
          reqOrgId,
          { requireNewRowWhenNonEmpty: true },
        ).merged;
      } catch {
        setChannelNextCursor(null);
        setChannelHasMore(false);
        setChannelLoadError(
          "Channel pagination returned invalid or repeated entries. Refresh to reload channels.",
        );
        return;
      }
      channelsRef.current = mergedRows;
      setNowMs(Date.now());
      setChannels(mergedRows);
      setChannelTotalCount(page.totalCount);
      setChannelNextCursor(page.nextCursor);
      setChannelHasMore(page.hasMore);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err as { name?: unknown })?.name === "AbortError" ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqScope !== activeScopeRef.current
      ) {
        return;
      }
      if (handleDenial(err)) return;
      if (isInvalidChannelCursorError(err)) {
        setChannelNextCursor(null);
        setChannelHasMore(false);
        setChannelLoadError(
          "The channel list changed while paging. Refresh to load the latest list.",
        );
      } else {
        setChannelLoadError(
          sanitizePublishingError(
            (err as Error)?.message,
            "Could not load more channels. Previously loaded channels remain available.",
          ),
        );
      }
    } finally {
      if (dirAbortRef.current === controller) {
        dirAbortRef.current = null;
      }
      if (
        scopeGen === scopeGenRef.current &&
        reqGen === loadGenRef.current &&
        reqScope === activeScopeRef.current
      ) {
        loadMoreLockRef.current = false;
        setLoadingMoreChannels(false);
      }
    }
  }, [
    base,
    busy,
    channelHasMore,
    channelNextCursor,
    denied,
    expectedOrgId,
    handleDenial,
    loading,
    scopeKey,
  ]);

  const lookupChannelsById = useCallback(
    async (ids: string[], isCurrent: () => boolean) => {
      const reqOrgId = expectedOrgId;
      if (!reqOrgId) return;
      const known = new Set([
        ...channelsRef.current.map((c) => c.id),
        ...extraChannelsRef.current.map((c) => c.id),
      ]);
      const needed = [...new Set(ids.filter((id) => id && !known.has(id)))];
      if (needed.length === 0) return;
      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;
      try {
        const raw = await api(
          buildSocialDirectoryPath(base, { take: 1, includeIds: needed }),
          "GET",
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted || !isCurrent()) return;
        const page = parseSocialChannelDirectoryPage(raw, reqOrgId, {
          expectedTake: 1,
          requestedIncludeIds: needed,
        });
        if (page.includedItems.length > 0) {
          const mergedExtras = mergeUniqueChannels(
            extraChannelsRef.current,
            page.includedItems,
            reqOrgId,
          ).merged;
          extraChannelsRef.current = mergedExtras;
          setExtraChannels(mergedExtras);
        }
        if (page.missingIncludedIds.length > 0) {
          setMissingChannelIds((prev) => [
            ...new Set([...prev, ...page.missingIncludedIds]),
          ]);
        }
        setChannelTotalCount(page.totalCount);
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err as { name?: unknown })?.name === "AbortError" ||
          !isCurrent()
        ) {
          return;
        }
        if (handleDenial(err)) return;
        setChannelLoadError(
          sanitizePublishingError(
            (err as Error)?.message,
            "Could not verify the saved channel details due to a temporary error.",
          ),
        );
      } finally {
        if (lookupAbortRef.current === controller) {
          lookupAbortRef.current = null;
        }
      }
    },
    [base, expectedOrgId, handleDenial],
  );

  useEffect(() => {
    isMountedRef.current = true;
    scopeGenRef.current += 1;
    loadGenRef.current += 1;
    openGenRef.current += 1;
    actionLockRef.current = false;
    activeMutationCountRef.current = 0;
    setDenied(false);
    setBusy(false);
    setError("");
    setNotice("");
    clearProtectedState();
    void load();
    return () => {
      isMountedRef.current = false;
      scopeGenRef.current += 1;
      loadGenRef.current += 1;
      openGenRef.current += 1;
      actionLockRef.current = false;
      activeMutationCountRef.current = 0;
    };
  }, [scopeKey, clearProtectedState, load]);

  async function open(saved: IntentItem) {
    if (denied || actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const openGen = ++openGenRef.current;
    const reqScope = scopeKey;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    clearSelection();

    const shouldLoadPreview =
      saved.contentRevision === revision && saved.status === "PREPARED";

    try {
      const previewPromise: Promise<PreviewResult> = shouldLoadPreview
        ? api(path + `/${saved.id}/youtube-policy-preview`)
            .then((raw): PreviewResult => {
              const parsed = parsePreview(
                raw,
                saved.id,
                saved.contentRevision,
                saved.renderId,
              );
              return { kind: "ok", data: parsed };
            })
            .catch((err): PreviewResult => {
              if (
                isConfirmedAccessDenial(err) ||
                isPreparationUnavailable(err)
              ) {
                throw err;
              }
              if (isPreviewIneligible(err)) {
                return {
                  kind: "ineligible",
                  message:
                    "This preparation is no longer eligible for a new upload. Its saved attempt status is still shown below.",
                };
              }
              return {
                kind: "error",
                message: sanitizePublishingError(
                  (err as Error)?.message,
                  "Could not load the upload preview due to a temporary error. Retry loading before starting a review.",
                ),
              };
            })
        : Promise.resolve<PreviewResult>({ kind: "skipped" });

      const reviewPromise: Promise<ReviewResult> = api(
        path + `/${saved.id}/youtube-policy-review`,
      )
        .then((raw): ReviewResult => {
          const parsed = parseReview(raw, saved.id, saved.contentRevision);
          return { kind: "ok", data: parsed };
        })
        .catch((err): ReviewResult => {
          if (isConfirmedAccessDenial(err) || isPreparationUnavailable(err)) {
            throw err;
          }
          if (isOptionalReviewMissing(err)) {
            return { kind: "missing" };
          }
          return {
            kind: "error",
            message: sanitizePublishingError(
              (err as Error)?.message,
              "Could not verify the saved policy review due to a temporary error. Retry loading before saving a review.",
            ),
          };
        });

      const [rawAttemptState, rawScheduleState, previewRes, reviewRes] =
        await readProtectedSnapshot([
          api(path + `/${saved.id}/youtube-attempt`),
          api(path + `/${saved.id}/youtube-schedule`),
          previewPromise,
          reviewPromise,
        ]);

      if (!currentSelection()) return;

      const attemptState = parseAttemptState(rawAttemptState, saved.id);
      const scheduleState = parseScheduleState(rawScheduleState, saved.id);

      setIntent(saved);
      setPreview(previewRes.kind === "ok" ? previewRes.data : null);
      setPreviewStatus(previewRes.kind);
      setPreviewError(previewRes.kind === "error" ? previewRes.message : "");
      if (previewRes.kind === "ineligible") {
        setNotice(previewRes.message);
      }
      setReview(reviewRes.kind === "ok" ? reviewRes.data : null);
      setReviewStatus(reviewRes.kind);
      setReviewError(reviewRes.kind === "error" ? reviewRes.message : "");
      setAttempt(attemptState.attempt);
      setSchedule(scheduleState.schedule);
      setCanSchedule(scheduleState.canSchedule);
      setCanPublish(attemptState.canPublish);
      setCanReconcile(attemptState.canReconcile);
      const referencedIds = [
        reviewRes.kind === "ok" ? reviewRes.data.connectionId : "",
        scheduleState.schedule?.connectionId ?? "",
      ].filter(Boolean);
      if (referencedIds.length > 0) {
        await lookupChannelsById(referencedIds, currentSelection);
      }
      if (!currentSelection()) return;
      requestAnimationFrame(() => detailHeadingRef.current?.focus());
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      if (isPreparationUnavailable(err)) {
        clearSelection();
        setIntents((rows) => rows.filter((row) => row.id !== saved.id));
        setError(
          "This publication preparation is no longer available. Reload preparations to verify the current list.",
        );
        return;
      }
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not load this publication preparation. Please try again.",
        ),
      );
    } finally {
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function prepare() {
    if (denied || !renderId || busy || actionLockRef.current) return;
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = ++openGenRef.current;
    const reqScope = scopeKey;
    const targetRenderId = renderId;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const savedRaw = await api(path, "POST", {
        contentId,
        revision,
        renderId: targetRenderId,
        requestKey: crypto.randomUUID(),
      });
      if (!currentSelection()) return;
      const [saved] = parseIntentList([savedRaw], contentId);
      if (!saved) {
        throw new Error("Preparation response was invalid.");
      }
      setIntents((rows) =>
        rows.some((row) => row.id === saved.id) ? rows : [saved, ...rows],
      );
      const nextPreviewRaw = await api(
        path + `/${saved.id}/youtube-policy-preview`,
      );
      if (!currentSelection()) return;
      const nextPreview = parsePreview(
        nextPreviewRaw,
        saved.id,
        saved.contentRevision,
        saved.renderId,
      );
      clearSelection();
      setIntent(saved);
      setPreview(nextPreview);
      setPreviewStatus("ok");
      setReviewStatus("missing");
      setNotice(
        "Preparation created for this approved revision and render. Nothing was posted.",
      );
      requestAnimationFrame(() => detailHeadingRef.current?.focus());
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not confirm this upload preparation. Reload preparations before creating another.",
        ),
      );
      if (isUncertainWriteError(err)) {
        try {
          const refreshed = await api(
            base +
              `/publication-intents?contentId=${encodeURIComponent(contentId)}`,
          );
          if (!currentSelection()) return;
          setIntents(parseIntentList(refreshed, contentId));
        } catch (readErr) {
          if (!currentSelection()) return;
          handleDenial(readErr);
        }
      }
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  const policyChoicesValid =
    !!preview?.rules.allowedPrivacyStatuses.includes(privacyStatus) &&
    (!preview.rules.requireSyntheticMediaDeclaration ||
      syntheticMedia === "yes");

  async function saveReview() {
    if (
      denied ||
      !policyChoicesValid ||
      !intent ||
      !preview ||
      reviewStatus !== "missing" ||
      !connectionId ||
      !privacyStatus ||
      !madeForKids ||
      !syntheticMedia ||
      !metadataAck ||
      !audienceAck ||
      !syntheticAck ||
      !rightsAck ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    const clickNowMs = Date.now();
    setNowMs(clickNowMs);
    const chosenChannel = allKnownChannels.find((c) => c.id === connectionId);
    if (!chosenChannel || !isChannelEligible(chosenChannel, clickNowMs)) {
      setError(
        "The selected channel is no longer locally eligible or available in this workspace. Choose an eligible YouTube channel before saving.",
      );
      channelSelectRef.current?.focus();
      return;
    }
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const savedRaw = await api(
        path + `/${targetIntent.id}/youtube-policy-review`,
        "POST",
        {
          connectionId,
          privacyStatus,
          workspacePolicyRevision: preview.workspacePolicyRevision,
          selfDeclaredMadeForKids: madeForKids === "yes",
          containsSyntheticMedia: syntheticMedia === "yes",
          metadataReviewed: true,
          audienceReviewed: true,
          syntheticMediaReviewed: true,
          rightsAndPlatformRulesReviewed: true,
        },
      );
      if (!currentSelection()) return;
      const saved = parseReview(
        savedRaw,
        targetIntent.id,
        targetIntent.contentRevision,
      );
      setReview(saved);
      setReviewStatus("ok");
      setReviewError("");
      setPostingGuidance(null);
      setManualGuidance(null);
      setManualGuidanceAck(false);
      setPublishPhrase("");
      setPublishAck(false);
      setSchedulePhrase("");
      setScheduleAck(false);
      setGuidanceTime("");
      setPublishOutcomeUncertain(false);
      setScheduleOutcomeUncertain(false);
      setCancelOutcomeUncertain(false);
      setReconcileOutcomeUncertain(false);
      const [rawAttemptState, rawScheduleState] = await readProtectedSnapshot([
        api(path + `/${targetIntent.id}/youtube-attempt`),
        api(path + `/${targetIntent.id}/youtube-schedule`),
      ]);
      if (!currentSelection()) return;
      const attemptState = parseAttemptState(rawAttemptState, targetIntent.id);
      const scheduleState = parseScheduleState(
        rawScheduleState,
        targetIntent.id,
      );
      setAttempt(attemptState.attempt);
      setCanPublish(attemptState.canPublish);
      setCanReconcile(attemptState.canReconcile);
      setSchedule(scheduleState.schedule);
      setCanSchedule(scheduleState.canSchedule);
      setNotice(
        "Policy review saved for this exact video, revision and channel. Nothing was posted.",
      );
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not save this policy review. Please try again.",
        ),
      );
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function refreshAttempt() {
    if (denied || !intent || busy || actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    try {
      const [rawAttemptState, rawScheduleState] = await readProtectedSnapshot([
        api(path + `/${targetIntent.id}/youtube-attempt`),
        api(path + `/${targetIntent.id}/youtube-schedule`),
      ]);
      if (!currentSelection()) return;
      const attemptState = parseAttemptState(rawAttemptState, targetIntent.id);
      const scheduleState = parseScheduleState(
        rawScheduleState,
        targetIntent.id,
      );
      setAttempt(attemptState.attempt);
      setCanPublish(attemptState.canPublish);
      setCanReconcile(attemptState.canReconcile);
      setSchedule(scheduleState.schedule);
      setCanSchedule(scheduleState.canSchedule);
      setPublishOutcomeUncertain(false);
      setScheduleOutcomeUncertain(false);
      setCancelOutcomeUncertain(false);
      setReconcileOutcomeUncertain(false);
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not refresh schedule and attempt status. Please try again.",
        ),
      );
    } finally {
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function publish() {
    if (
      denied ||
      !intent ||
      !review ||
      !canPublish ||
      attempt ||
      reviewExpired ||
      publishOutcomeUncertain ||
      scheduleOutcomeUncertain ||
      schedule?.status === "SCHEDULED" ||
      schedule?.status === "CLAIMED" ||
      !manualGuidance ||
      !manualGuidanceAck ||
      publishPhrase !== "PUBLISH TO YOUTUBE" ||
      !publishAck ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    if (isManualGuidanceExpired(manualGuidance, Date.now())) {
      setManualGuidance(null);
      setManualGuidanceAck(false);
      setPublishAck(false);
      setPublishPhrase("");
      setNotice(
        "Immediate posting guidance expired after two minutes. Review guidance again before publishing.",
      );
      return;
    }
    const clickNowMs = Date.now();
    setNowMs(clickNowMs);
    const reviewedChannel = allKnownChannels.find(
      (c) => c.id === review.connectionId,
    );
    if (!reviewedChannel || !isChannelEligible(reviewedChannel, clickNowMs)) {
      setError(
        "The reviewed YouTube channel is no longer locally eligible or available in this workspace. Reconnect or review an eligible channel before publishing.",
      );
      return;
    }
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const currentSelection = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const savedRaw = await api(
        path + `/${targetIntent.id}/youtube-dispatch`,
        "POST",
        {
          connectionId: review.connectionId,
          requestKey: crypto.randomUUID(),
          guidanceFingerprint: manualGuidance.fingerprint,
          guidanceCheckedAt: manualGuidance.checkedAt,
          guidanceAcknowledged: true,
          confirmation: "PUBLISH_TO_YOUTUBE",
        },
      );
      if (!currentSelection()) return;
      const published = parsePublishAttemptConfirmation(savedRaw, {
        intentId: targetIntent.id,
      });
      setAttempt(published);
      setPublishOutcomeUncertain(false);
      setReconcileOutcomeUncertain(false);
      setCanPublish(false);
      setCanReconcile(
        published.status === "UNKNOWN" && published.canCheckStatus,
      );
      setNotice(attemptNoticeForStatus(published.status));
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      const uncertain = isUncertainWriteError(err);
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not confirm the upload result. Refresh local status before taking any action.",
        ),
      );
      // A lost response may follow a successful external send. Read the ledger;
      // never replay a media POST automatically from the client.
      try {
        const [stateRaw, schedRaw] = await readProtectedSnapshot([
          api(path + `/${targetIntent.id}/youtube-attempt`),
          api(path + `/${targetIntent.id}/youtube-schedule`),
        ]);
        if (!currentSelection()) return;
        const state = parseAttemptState(stateRaw, targetIntent.id);
        const sched = parseScheduleState(schedRaw, targetIntent.id);
        setAttempt(state.attempt);
        setCanPublish(state.canPublish);
        setCanReconcile(state.canReconcile);
        setSchedule(sched.schedule);
        setCanSchedule(sched.canSchedule);
        setPublishOutcomeUncertain(false);
      } catch (readErr) {
        if (!currentSelection()) return;
        if (handleDenial(readErr)) return;
        if (uncertain) {
          setPublishOutcomeUncertain(true);
          setCanPublish(false);
          setError(
            "Upload outcome is unconfirmed and local status could not be refreshed. Do not submit another video; use Refresh local status first.",
          );
        }
      }
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
        setPublishPhrase("");
        setPublishAck(false);
        setManualGuidance(null);
        setManualGuidanceAck(false);
      }
    }
  }

  async function checkManualGuidance() {
    if (
      denied ||
      !intent ||
      !review ||
      !canPublish ||
      busy ||
      actionLockRef.current
    )
      return;
    const clickNowMs = Date.now();
    setNowMs(clickNowMs);
    const reviewedChannel = allKnownChannels.find(
      (c) => c.id === review.connectionId,
    );
    if (!reviewedChannel || !isChannelEligible(reviewedChannel, clickNowMs)) {
      setError(
        "The reviewed YouTube channel is no longer locally eligible or available in this workspace. Reconnect or review an eligible channel before checking guidance.",
      );
      return;
    }
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setManualGuidance(null);
    setManualGuidanceAck(false);
    setPublishAck(false);
    setPublishPhrase("");
    try {
      const query = new URLSearchParams({ connectionId: review.connectionId });
      const raw = await api(
        path + `/${targetIntent.id}/youtube-manual-posting-guidance?${query}`,
      );
      if (!currentSelection()) return;
      setManualGuidance(parseManualGuidance(raw));
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not load immediate posting guidance. Please try again.",
        ),
      );
    } finally {
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function createSchedule() {
    if (
      denied ||
      !intent ||
      !review ||
      !canSchedule ||
      attempt ||
      schedule ||
      reviewExpired ||
      scheduleOutcomeUncertain ||
      publishOutcomeUncertain ||
      schedulePhrase !== "SCHEDULE YOUTUBE UPLOAD" ||
      !scheduleAck ||
      !scheduleTime ||
      !postingGuidance ||
      guidanceTime !== scheduleTime ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    const clickNowMs = Date.now();
    setNowMs(clickNowMs);
    const reviewedChannel = allKnownChannels.find(
      (c) => c.id === review.connectionId,
    );
    if (!reviewedChannel || !isChannelEligible(reviewedChannel, clickNowMs)) {
      setError(
        "The reviewed YouTube channel is no longer locally eligible or available in this workspace. Reconnect or review an eligible channel before scheduling.",
      );
      return;
    }
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const currentSelection = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const when = new Date(scheduleTime);
      if (!Number.isFinite(when.getTime())) {
        throw new Error("Choose a valid future time.");
      }
      const savedRaw = await api(
        path + `/${targetIntent.id}/youtube-schedule`,
        "POST",
        {
          connectionId: review.connectionId,
          requestKey: crypto.randomUUID(),
          scheduledAt: when.toISOString(),
          confirmation: "SCHEDULE_YOUTUBE_UPLOAD",
          guidanceFingerprint: postingGuidance.fingerprint,
          guidanceAcknowledged: true,
        },
      );
      if (!currentSelection()) return;
      const saved = parseScheduleCreateConfirmation(savedRaw, {
        intentId: targetIntent.id,
        connectionId: review.connectionId,
        expectedDueAtMs: when.getTime(),
      });
      setSchedule(saved);
      setScheduleOutcomeUncertain(false);
      setCancelOutcomeUncertain(false);
      setNotice(
        "Schedule saved for this reviewed video. No upload has started.",
      );
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      const uncertain = isUncertainWriteError(err);
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not save this upload schedule. Refresh status before trying again.",
        ),
      );
      setPostingGuidance(null);
      setGuidanceTime("");
      try {
        const [schedRaw, attRaw] = await readProtectedSnapshot([
          api(path + `/${targetIntent.id}/youtube-schedule`),
          api(path + `/${targetIntent.id}/youtube-attempt`),
        ]);
        if (!currentSelection()) return;
        const sched = parseScheduleState(schedRaw, targetIntent.id);
        const att = parseAttemptState(attRaw, targetIntent.id);
        setSchedule(sched.schedule);
        setCanSchedule(sched.canSchedule);
        setAttempt(att.attempt);
        setCanPublish(att.canPublish);
        setCanReconcile(att.canReconcile);
        setScheduleOutcomeUncertain(false);
      } catch (readErr) {
        if (!currentSelection()) return;
        if (handleDenial(readErr)) return;
        if (uncertain) {
          setScheduleOutcomeUncertain(true);
          setError(
            "Schedule outcome is unconfirmed and local status could not be refreshed. Use Refresh schedule and attempt before trying again.",
          );
        }
      }
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
        setSchedulePhrase("");
        setScheduleAck(false);
      }
    }
  }

  async function checkPostingGuidance() {
    if (
      denied ||
      !intent ||
      !review ||
      !scheduleTime ||
      !canSchedule ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    const clickNowMs = Date.now();
    setNowMs(clickNowMs);
    const reviewedChannel = allKnownChannels.find(
      (c) => c.id === review.connectionId,
    );
    if (!reviewedChannel || !isChannelEligible(reviewedChannel, clickNowMs)) {
      setError(
        "The reviewed YouTube channel is no longer locally eligible or available in this workspace. Reconnect or review an eligible channel before checking guidance.",
      );
      return;
    }
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const targetTime = scheduleTime;
    const currentSelection = () =>
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setPostingGuidance(null);
    setGuidanceTime("");
    setScheduleAck(false);
    setSchedulePhrase("");
    try {
      const when = new Date(targetTime);
      if (!Number.isFinite(when.getTime())) {
        throw new Error("Choose a valid future time.");
      }
      const query = new URLSearchParams({
        connectionId: review.connectionId,
        scheduledAt: when.toISOString(),
      });
      const raw = await api(
        path + `/${targetIntent.id}/youtube-posting-guidance?${query}`,
      );
      if (!currentSelection()) return;
      setPostingGuidance(parsePostingGuidance(raw));
      setGuidanceTime(targetTime);
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not load posting guidance. Please try again.",
        ),
      );
    } finally {
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function cancelSchedule() {
    if (
      denied ||
      !intent ||
      schedule?.status !== "SCHEDULED" ||
      cancelOutcomeUncertain ||
      busy ||
      actionLockRef.current
    )
      return;
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const targetScheduleId = schedule.id;
    const targetConnectionId = schedule.connectionId;
    const currentSelection = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const savedRaw = await api(
        path + `/${targetIntent.id}/youtube-schedule/cancel`,
        "POST",
      );
      if (!currentSelection()) return;
      const saved = parseScheduleCancelConfirmation(savedRaw, {
        scheduleId: targetScheduleId,
        intentId: targetIntent.id,
        connectionId: targetConnectionId,
      });
      setSchedule(saved);
      setCancelOutcomeUncertain(false);
      setNotice(
        "Future upload canceled. No upload was started by this schedule.",
      );
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      const missing = isScheduleMissing(err);
      const uncertain = isUncertainWriteError(err);
      const fallbackError = sanitizePublishingError(
        (err as Error)?.message,
        "Could not cancel this schedule. Refresh status before trying again.",
      );
      setError(
        missing
          ? "This schedule is no longer available. Checking current status..."
          : fallbackError,
      );
      try {
        const [schedRaw, attRaw] = await readProtectedSnapshot([
          api(path + `/${targetIntent.id}/youtube-schedule`),
          api(path + `/${targetIntent.id}/youtube-attempt`),
        ]);
        if (!currentSelection()) return;
        const sched = parseScheduleState(schedRaw, targetIntent.id);
        const att = parseAttemptState(attRaw, targetIntent.id);
        setSchedule(sched.schedule);
        setCanSchedule(sched.canSchedule);
        setAttempt(att.attempt);
        setCanPublish(att.canPublish);
        setCanReconcile(att.canReconcile);
        setCancelOutcomeUncertain(false);
        if (missing) {
          setError(
            "This schedule is no longer available. Status has been refreshed.",
          );
        }
      } catch (readErr) {
        if (!currentSelection()) return;
        if (handleDenial(readErr)) return;
        if (missing) {
          setCancelOutcomeUncertain(true);
          setError(
            "This schedule may no longer be available, and local status could not be refreshed. Use Refresh schedule and attempt before trying again.",
          );
        } else if (uncertain) {
          setCancelOutcomeUncertain(true);
          setError(
            "Cancellation outcome is unconfirmed and local status could not be refreshed. Use Refresh schedule and attempt before trying again.",
          );
        }
      }
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  async function checkStatus() {
    if (
      denied ||
      !intent ||
      !attempt?.canCheckStatus ||
      !canReconcile ||
      reconcileOutcomeUncertain ||
      busy ||
      actionLockRef.current
    ) {
      return;
    }
    actionLockRef.current = true;
    activeMutationCountRef.current += 1;
    const scopeGen = scopeGenRef.current;
    const openGen = openGenRef.current;
    const reqScope = scopeKey;
    const targetIntent = intent;
    const targetAttemptId = attempt.id;
    const currentSelection = () =>
      isMountedRef.current &&
      scopeGen === scopeGenRef.current &&
      openGen === openGenRef.current &&
      reqScope === activeScopeRef.current;

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const stateRaw = await api(
        path +
          `/${targetIntent.id}/youtube-attempt/${targetAttemptId}/check-status`,
        "POST",
      );
      if (!currentSelection()) return;
      const reconciled = parseReconcileAttemptConfirmation(stateRaw, {
        attemptId: targetAttemptId,
        intentId: targetIntent.id,
      });
      setAttempt(reconciled);
      setCanReconcile(
        reconciled.status === "UNKNOWN" && reconciled.canCheckStatus,
      );
      setReconcileOutcomeUncertain(false);
      setNotice(reconcileNoticeForStatus(reconciled.status));
    } catch (err) {
      if (!currentSelection()) return;
      if (handleDenial(err)) return;
      const missing = isAttemptMissing(err);
      const uncertain = isUncertainWriteError(err);
      if (missing || uncertain) {
        setError(
          missing
            ? "This upload attempt is no longer available. Checking current status..."
            : sanitizePublishingError(
                (err as Error)?.message,
                "Could not confirm the upload status check. Checking current status...",
              ),
        );
        try {
          const [attRaw, schedRaw] = await readProtectedSnapshot([
            api(path + `/${targetIntent.id}/youtube-attempt`),
            api(path + `/${targetIntent.id}/youtube-schedule`),
          ]);
          if (!currentSelection()) return;
          const att = parseAttemptState(attRaw, targetIntent.id);
          const sched = parseScheduleState(schedRaw, targetIntent.id);
          setAttempt(att.attempt);
          setCanPublish(att.canPublish);
          setCanReconcile(att.canReconcile);
          setSchedule(sched.schedule);
          setCanSchedule(sched.canSchedule);
          setReconcileOutcomeUncertain(false);
          if (missing) {
            setError(
              "This upload attempt is no longer available. Status has been refreshed.",
            );
          }
        } catch (readErr) {
          if (!currentSelection()) return;
          if (handleDenial(readErr)) return;
          setReconcileOutcomeUncertain(true);
          setError(
            missing
              ? "This upload attempt may no longer be available, and local status could not be refreshed. Use Refresh local status before trying again."
              : "Upload status check outcome is unconfirmed and local status could not be refreshed. Do not submit another video; use Refresh local status first.",
          );
        }
        return;
      }
      setError(
        sanitizePublishingError(
          (err as Error)?.message,
          "Could not check the saved YouTube session status. Please try again.",
        ),
      );
    } finally {
      activeMutationCountRef.current = Math.max(
        0,
        activeMutationCountRef.current - 1,
      );
      if (currentSelection()) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
  }

  const allKnownChannels = useMemo(() => {
    const byId = new Map<string, ChannelItem>();
    for (const ch of channels) byId.set(ch.id, ch);
    for (const ch of extraChannels) {
      if (!byId.has(ch.id)) byId.set(ch.id, ch);
    }
    return [...byId.values()];
  }, [channels, extraChannels]);
  const activeChannels = allKnownChannels.filter((channel) =>
    isChannelEligible(channel, nowMs),
  );
  const selectedChannel = connectionId
    ? (allKnownChannels.find((channel) => channel.id === connectionId) ?? null)
    : null;
  const selectedChannelHealth = selectedChannel
    ? classifyChannelHealth(selectedChannel, nowMs)
    : null;
  const selectedChannelInvalid = Boolean(
    connectionId &&
    (!selectedChannel || selectedChannelHealth?.state !== "LOCALLY_ELIGIBLE"),
  );
  const reviewExpired = isReviewExpired(review, nowMs);
  const consistencyIssues = intent
    ? collectConsistencyIssues({
        intent,
        revision,
        renders,
        channels: allKnownChannels,
        preview,
        review,
        attempt,
        schedule,
        nowMs,
      })
    : [];

  return (
    <section
      id="youtube-upload-review"
      className={`panel policy-review ${styles.panel}`}
      aria-label="YouTube publication review"
      aria-busy={loading || busy}
    >
      <div className={styles.headerRow}>
        <div>
          <h3 ref={headingRef} tabIndex={-1} className={styles.heading}>
            YouTube upload review
          </h3>
          <p>
            Prepare the approved video and review its upload settings. Sending
            requires a separate explicit confirmation when live posting is
            enabled.
          </p>
        </div>
        {!denied && (
          <div className={styles.actionsRow}>
            <button
              className="button"
              type="button"
              disabled={loading || busy}
              onClick={() => void load()}
            >
              Reload preparations
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className={styles.alertBox}>
          <p className={`alert error ${styles.alertText}`} role="alert">
            {error}
          </p>
          {!denied && (
            <div className={styles.retryRow}>
              <button
                className="button"
                type="button"
                disabled={loading || busy}
                onClick={() => void load()}
              >
                Retry loading
              </button>
            </div>
          )}
        </div>
      )}
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}

      {denied ? null : loading ? (
        <p role="status">Loading approved renders and channels…</p>
      ) : (
        <>
          <label>
            Approved render for revision {revision}
            <select
              value={renderId}
              disabled={busy}
              onChange={(event) => {
                openGenRef.current += 1;
                setRenderId(event.target.value);
                setError("");
                setNotice("");
                clearSelection();
              }}
            >
              {renders.length === 0 && (
                <option value="">No approved render available</option>
              )}
              {renders.map((item) => (
                <option key={item.id} value={item.id}>
                  {new Date(item.createdAt).toLocaleString()} ·{" "}
                  {item.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {renders.length === 0 && (
            <p>
              Finish and approve a video render of this exact content revision
              first.
            </p>
          )}
          <button
            className="button"
            disabled={busy || !renderId}
            onClick={() => void prepare()}
          >
            Create new upload preparation
          </button>

          {intents.length > 0 && (
            <div className={`policy-saved ${styles.intentList}`}>
              <h4>Existing and historical preparations</h4>
              {intents.slice(0, 50).map((row) => (
                <button
                  key={row.id}
                  className={`button ${styles.intentButton}`}
                  disabled={busy}
                  onClick={() => void open(row)}
                >
                  Open {new Date(row.createdAt).toLocaleString()} · revision{" "}
                  {row.contentRevision} · {row.status} · {row.id.slice(0, 8)}
                </button>
              ))}
            </div>
          )}

          {intent &&
            (preview ||
              review ||
              attempt ||
              schedule ||
              previewStatus === "error" ||
              reviewStatus === "error") && (
              <div className="policy-saved">
                <h4
                  ref={detailHeadingRef}
                  tabIndex={-1}
                  className={styles.heading}
                >
                  Exact upload metadata
                </h4>
                <p className={styles.metaLine}>
                  Preparation {intent.id.slice(0, 8)} · revision{" "}
                  {intent.contentRevision} · {intent.status}
                </p>

                {consistencyIssues.length > 0 && (
                  <div
                    className={styles.consistencyAlert}
                    role="status"
                    aria-label="Publishing consistency warnings"
                  >
                    <b>Consistency check warning</b>
                    <ul>
                      {consistencyIssues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewStatus === "error" && (
                  <div className={styles.alertBox}>
                    <p
                      className={`alert error ${styles.alertText}`}
                      role="alert"
                    >
                      {previewError}
                    </p>
                    <div className={styles.retryRow}>
                      <button
                        className="button"
                        type="button"
                        disabled={busy}
                        onClick={() => void open(intent)}
                      >
                        Retry preview and review
                      </button>
                    </div>
                  </div>
                )}

                {reviewStatus === "error" && (
                  <div className={styles.alertBox}>
                    <p
                      className={`alert error ${styles.alertText}`}
                      role="alert"
                    >
                      {reviewError}
                    </p>
                    <div className={styles.retryRow}>
                      <button
                        className="button"
                        type="button"
                        disabled={busy}
                        onClick={() => void open(intent)}
                      >
                        Retry preview and review
                      </button>
                    </div>
                  </div>
                )}

                {preview ? (
                  <>
                    <p>Rule {preview.policyVersion}</p>
                    <label>
                      Title
                      <input readOnly value={preview.snippet.title} />
                    </label>
                    <label>
                      Description
                      <textarea
                        readOnly
                        rows={5}
                        value={preview.snippet.description}
                      />
                    </label>
                  </>
                ) : previewStatus === "error" ? (
                  <p>
                    Upload preview could not be loaded right now. Resolve the
                    temporary error and retry before creating a review.
                  </p>
                ) : (
                  <p>
                    This preparation is historical. Its current upload status
                    remains available below; it cannot start a new upload.
                  </p>
                )}

                {review ? (
                  <div className="alert" role="status">
                    <b>{reviewExpired ? "Review expired" : "Review saved"}</b>{" "}
                    for{" "}
                    {allKnownChannels.find((c) => c.id === review.connectionId)
                      ?.accountLabel ||
                      (missingChannelIds.includes(review.connectionId)
                        ? "unavailable channel (removed or not in this workspace)"
                        : "selected channel")}
                    .<br />
                    Privacy: {review.metadata.status.privacyStatus}; made for
                    kids:{" "}
                    {review.metadata.status.selfDeclaredMadeForKids
                      ? "yes"
                      : "no"}
                    ; realistic synthetic media:{" "}
                    {review.metadata.status.containsSyntheticMedia
                      ? "yes"
                      : "no"}
                    .<br />
                    {reviewExpired
                      ? "Create a new preparation and review to continue."
                      : `Expires ${new Date(review.expiresAt).toLocaleString()}.`}
                  </div>
                ) : preview && reviewStatus === "missing" ? (
                  <>
                    <label htmlFor={channelSelectId}>Channel</label>
                    <select
                      id={channelSelectId}
                      ref={channelSelectRef}
                      value={selectedChannelInvalid ? "" : connectionId}
                      disabled={busy}
                      aria-invalid={selectedChannelInvalid || undefined}
                      onChange={(event) => setConnectionId(event.target.value)}
                    >
                      <option value="">Select a connected channel</option>
                      {activeChannels.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {channel.accountLabel}
                        </option>
                      ))}
                    </select>
                    {selectedChannelInvalid && (
                      <div className={styles.consistencyAlert} role="status">
                        <p>
                          The previously selected channel is no longer locally
                          eligible or available in this workspace
                          {selectedChannelHealth
                            ? ` (${selectedChannelHealth.label}).`
                            : "."}{" "}
                          Choose another eligible YouTube channel before saving.
                        </p>
                        <button
                          className="button"
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setConnectionId("");
                            channelSelectRef.current?.focus();
                          }}
                        >
                          Clear selected channel
                        </button>
                      </div>
                    )}
                    {activeChannels.length === 0 && (
                      <p>
                        {channelHasMore
                          ? "No eligible channel is on the loaded page(s). Load more channels below or open Connections."
                          : "No eligible channel is connected."}{" "}
                        <button
                          className="text-button"
                          onClick={() => onNavigate("integrations")}
                        >
                          Open Connections
                        </button>
                      </p>
                    )}
                    {channelHasMore && channelTotalCount !== null && (
                      <div role="status">
                        <p>
                          Loaded {channels.length} of {channelTotalCount}{" "}
                          channels. Older eligible channels may be on later
                          pages.
                        </p>
                        <button
                          className="button"
                          type="button"
                          disabled={busy || loadingMoreChannels}
                          onClick={() => void loadMoreChannels()}
                        >
                          {loadingMoreChannels
                            ? "Loading more channels…"
                            : "Load more channels"}
                        </button>
                      </div>
                    )}
                    {channelLoadError && (
                      <div role="alert">
                        <p>{channelLoadError}</p>
                        {channelHasMore && channelNextCursor && (
                          <button
                            className="button"
                            type="button"
                            disabled={busy || loadingMoreChannels}
                            onClick={() => void loadMoreChannels()}
                          >
                            Retry loading more channels
                          </button>
                        )}
                      </div>
                    )}
                    <label>
                      Visibility
                      <select
                        value={privacyStatus}
                        disabled={busy}
                        onChange={(event) =>
                          setPrivacyStatus(event.target.value)
                        }
                      >
                        <option value="">Choose visibility</option>
                        {preview.rules.allowedPrivacyStatuses.map((status) => (
                          <option key={status} value={status}>
                            {status[0].toUpperCase() + status.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Is this video made for kids?
                      <select
                        value={madeForKids}
                        disabled={busy}
                        onChange={(event) =>
                          setMadeForKids(event.target.value as Choice)
                        }
                      >
                        <option value="">Choose yes or no</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </label>
                    <label>
                      Does it contain realistic synthetic or altered media?
                      <select
                        value={syntheticMedia}
                        disabled={busy}
                        onChange={(event) =>
                          setSyntheticMedia(event.target.value as Choice)
                        }
                      >
                        <option value="">Choose yes or no</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    </label>
                    {preview.rules.requireSyntheticMediaDeclaration && (
                      <p>
                        This upload policy accepts videos declared as containing
                        realistic synthetic or altered media. Only choose Yes if
                        that declaration is accurate.
                      </p>
                    )}
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={metadataAck}
                        onChange={(e) => setMetadataAck(e.target.checked)}
                      />
                      I checked the exact title and description above.
                    </label>
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={audienceAck}
                        onChange={(e) => setAudienceAck(e.target.checked)}
                      />
                      I checked the child-audience declaration.
                    </label>
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={syntheticAck}
                        onChange={(e) => setSyntheticAck(e.target.checked)}
                      />
                      I checked the realistic synthetic-media declaration.
                    </label>
                    <label className="review-ack">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={rightsAck}
                        onChange={(e) => setRightsAck(e.target.checked)}
                      />
                      I checked usage rights and current YouTube rules for this
                      video.
                    </label>
                    <button
                      className="button primary"
                      disabled={
                        busy ||
                        !policyChoicesValid ||
                        !connectionId ||
                        selectedChannelInvalid ||
                        !privacyStatus ||
                        !madeForKids ||
                        !syntheticMedia ||
                        !metadataAck ||
                        !audienceAck ||
                        !syntheticAck ||
                        !rightsAck
                      }
                      onClick={() => void saveReview()}
                    >
                      Save policy review
                    </button>
                  </>
                ) : null}

                {review && (
                  <div className="policy-saved">
                    <h4>Upload status</h4>
                    {(publishOutcomeUncertain ||
                      scheduleOutcomeUncertain ||
                      cancelOutcomeUncertain ||
                      reconcileOutcomeUncertain) && (
                      <div className={styles.alertBox}>
                        <p className="alert error" role="status">
                          {publishOutcomeUncertain || reconcileOutcomeUncertain
                            ? publishOutcomeUncertain
                              ? "Upload outcome is unconfirmed. Do not submit another video until Refresh local status succeeds."
                              : "Upload status check outcome is unconfirmed. Do not submit another video until Refresh local status succeeds."
                            : cancelOutcomeUncertain
                              ? "Cancellation outcome is unconfirmed. Refresh schedule and attempt before trying again."
                              : "Schedule outcome is unconfirmed. Refresh schedule and attempt before trying again."}
                        </p>
                        <div className={styles.retryRow}>
                          <button
                            className="button"
                            type="button"
                            disabled={busy}
                            onClick={() => void refreshAttempt()}
                          >
                            {publishOutcomeUncertain ||
                            reconcileOutcomeUncertain
                              ? "Refresh local status"
                              : "Refresh schedule and attempt"}
                          </button>
                        </div>
                      </div>
                    )}
                    {schedule && (
                      <div className="alert" role="status">
                        <p>
                          Scheduled upload:{" "}
                          <b>{schedule.status.replaceAll("_", " ")}</b> ·{" "}
                          {new Date(schedule.dueAt).toLocaleString()}
                          {schedule.outcomeCode
                            ? ` · ${schedule.outcomeCode}`
                            : ""}
                        </p>
                        {schedule.status === "CLAIMED" && (
                          <p>
                            The scheduled send may be in progress. Do not start
                            another upload.
                          </p>
                        )}
                        {schedule.status === "NEEDS_REVIEW" && (
                          <p>
                            The due send is uncertain or blocked. Review the
                            attempt and channel manually; it will not retry
                            automatically.
                          </p>
                        )}
                        {schedule.status === "SCHEDULED" && (
                          <button
                            className="button"
                            disabled={busy || cancelOutcomeUncertain}
                            onClick={() => void cancelSchedule()}
                          >
                            Cancel future upload
                          </button>
                        )}
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() => void refreshAttempt()}
                        >
                          Refresh schedule and attempt
                        </button>
                      </div>
                    )}
                    {attempt ? (
                      <>
                        <p>
                          Status: <b>{attempt.status}</b>
                          {attempt.providerPostId
                            ? ` · YouTube video ${attempt.providerPostId}`
                            : ""}
                        </p>
                        {attempt.status === "UNKNOWN" && (
                          <p>
                            The video may already exist. Do not create another
                            upload attempt.{" "}
                            {attempt.canCheckStatus
                              ? "Check the saved upload session for a receipt."
                              : "A manual channel review is needed."}
                          </p>
                        )}
                        {attempt.status === "SUBMITTING" && (
                          <p>
                            An upload is in progress or interrupted. Refresh the
                            status before taking any action.
                          </p>
                        )}
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() => void refreshAttempt()}
                        >
                          Refresh local status
                        </button>
                        {attempt.status === "UNKNOWN" &&
                          attempt.canCheckStatus &&
                          canReconcile && (
                            <button
                              className="button"
                              disabled={busy || reconcileOutcomeUncertain}
                              onClick={() => void checkStatus()}
                            >
                              Check saved YouTube session status
                            </button>
                          )}
                      </>
                    ) : schedule ? (
                      <p>
                        {schedule.status === "SCHEDULED"
                          ? "The reviewed upload is queued for the selected time."
                          : schedule.status === "CLAIMED"
                            ? "The scheduled upload is being checked or sent. Refresh its status before taking further action."
                            : "This preparation has a closed schedule. Prepare and review a new upload before scheduling again."}
                      </p>
                    ) : canPublish && preview && !reviewExpired ? (
                      <>
                        <p>
                          This sends the approved render to{" "}
                          {allKnownChannels.find(
                            (c) => c.id === review.connectionId,
                          )?.accountLabel || "the reviewed channel"}{" "}
                          (
                          {allKnownChannels.find(
                            (c) => c.id === review.connectionId,
                          )?.externalAccountId || "channel unavailable"}
                          ) with the visibility and declarations shown above.
                          YouTube publishing cannot be undone here.
                        </p>
                        <p
                          className={`youtube-upload-notice ${styles.termsNotice}`}
                        >
                          By clicking &apos;upload,&apos; you certify that the
                          content you are uploading complies with the YouTube
                          Terms of Service (including the YouTube Community
                          Guidelines) at{" "}
                          <a
                            className="youtube-terms-desktop"
                            href="https://www.youtube.com/t/terms"
                            target="_blank"
                            rel="noreferrer"
                          >
                            https://www.youtube.com/t/terms
                          </a>
                          <a
                            className="youtube-terms-mobile"
                            href="http://m.youtube.com/terms"
                            target="_blank"
                            rel="noreferrer"
                          >
                            http://m.youtube.com/terms
                          </a>
                          . Please be sure not to violate others&apos; copyright
                          or privacy rights.
                        </p>
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() => void checkManualGuidance()}
                        >
                          Review immediate posting guidance
                        </button>
                        {manualGuidance && (
                          <div className="alert" role="status">
                            <p>
                              Guidance for sending now:{" "}
                              {manualGuidance.guidance.dailyCount} uploads per
                              24-hour window and{" "}
                              {manualGuidance.guidance.gapMinutes} minutes
                              apart. These are workspace recommendations. Review
                              again if more than two minutes pass.
                            </p>
                            {manualGuidance.warnings.length ? (
                              <ul>
                                {manualGuidance.warnings.map((warning) => (
                                  <li key={warning.code}>{warning.message}</li>
                                ))}
                              </ul>
                            ) : (
                              <p>
                                No nearby upload or repeated title warning found
                                in this workspace/channel.
                              </p>
                            )}
                            <p>{manualGuidance.disclaimer}</p>
                          </div>
                        )}
                        <label>
                          Type PUBLISH TO YOUTUBE to confirm
                          <input
                            value={publishPhrase}
                            onChange={(event) =>
                              setPublishPhrase(event.target.value)
                            }
                            autoComplete="off"
                          />
                        </label>
                        <label className="review-ack">
                          <input
                            type="checkbox"
                            checked={publishAck}
                            onChange={(event) =>
                              setPublishAck(event.target.checked)
                            }
                          />
                          I approve sending this exact video to the reviewed
                          channel now.
                        </label>
                        <label className="review-ack">
                          <input
                            type="checkbox"
                            checked={manualGuidanceAck}
                            disabled={!manualGuidance}
                            onChange={(event) =>
                              setManualGuidanceAck(event.target.checked)
                            }
                          />
                          I reviewed the current immediate posting guidance for
                          this channel.
                        </label>
                        <button
                          className="button primary"
                          disabled={
                            busy ||
                            publishOutcomeUncertain ||
                            scheduleOutcomeUncertain ||
                            !manualGuidance ||
                            !manualGuidanceAck ||
                            publishPhrase !== "PUBLISH TO YOUTUBE" ||
                            !publishAck
                          }
                          onClick={() => void publish()}
                        >
                          Publish reviewed video to YouTube
                        </button>
                      </>
                    ) : (
                      <p>
                        Live YouTube posting is not available for this account
                        or deployment. The policy review remains saved; no video
                        was sent.
                      </p>
                    )}
                    {!attempt &&
                      !schedule &&
                      preview &&
                      !reviewExpired &&
                      canSchedule && (
                        <div className="policy-saved">
                          <h4>Schedule this reviewed upload</h4>
                          <p>
                            The reviewed channel, visibility and declarations
                            above will be used at the chosen time. The worker
                            rechecks approval, authorization and current policy
                            before sending. A canceled or uncertain schedule
                            will not retry automatically.
                          </p>
                          <label>
                            Local date and time (one minute to 24 hours ahead,
                            before review and channel access expire)
                            <input
                              type="datetime-local"
                              value={scheduleTime}
                              disabled={busy}
                              onChange={(event) => {
                                setScheduleTime(event.target.value);
                                setPostingGuidance(null);
                                setGuidanceTime("");
                                setScheduleAck(false);
                                setSchedulePhrase("");
                              }}
                            />
                          </label>
                          <button
                            className="button"
                            disabled={busy || !scheduleTime}
                            onClick={() => void checkPostingGuidance()}
                          >
                            Review posting guidance
                          </button>
                          {postingGuidance && guidanceTime === scheduleTime && (
                            <div className="alert" role="status">
                              <p>
                                Guidance: {postingGuidance.guidance.dailyCount}{" "}
                                uploads per 24-hour window and{" "}
                                {postingGuidance.guidance.gapMinutes} minutes
                                apart. These are workspace recommendations.
                              </p>
                              {postingGuidance.warnings.length ? (
                                <ul>
                                  {postingGuidance.warnings.map((warning) => (
                                    <li key={warning.code}>
                                      {warning.message}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p>
                                  No nearby schedule or repeated title warning
                                  found in this workspace/channel.
                                </p>
                              )}
                              <p>{postingGuidance.disclaimer}</p>
                            </div>
                          )}
                          <p
                            className={`youtube-upload-notice ${styles.termsNotice}`}
                          >
                            By scheduling this upload, you certify that this
                            content complies with the YouTube Terms of Service
                            (including the YouTube Community Guidelines) at{" "}
                            <a
                              href="https://www.youtube.com/t/terms"
                              target="_blank"
                              rel="noreferrer"
                            >
                              https://www.youtube.com/t/terms
                            </a>
                            , and does not violate others&apos; copyright or
                            privacy rights.
                          </p>
                          <label>
                            Type SCHEDULE YOUTUBE UPLOAD to confirm
                            <input
                              value={schedulePhrase}
                              onChange={(event) =>
                                setSchedulePhrase(event.target.value)
                              }
                              autoComplete="off"
                            />
                          </label>
                          <label className="review-ack">
                            <input
                              type="checkbox"
                              checked={scheduleAck}
                              disabled={
                                !postingGuidance ||
                                guidanceTime !== scheduleTime
                              }
                              onChange={(event) =>
                                setScheduleAck(event.target.checked)
                              }
                            />
                            I reviewed the current posting guidance and approve
                            sending this exact video to the reviewed channel at
                            the chosen time.
                          </label>
                          <button
                            className="button primary"
                            disabled={
                              busy ||
                              publishOutcomeUncertain ||
                              scheduleOutcomeUncertain ||
                              !scheduleTime ||
                              !postingGuidance ||
                              guidanceTime !== scheduleTime ||
                              schedulePhrase !== "SCHEDULE YOUTUBE UPLOAD" ||
                              !scheduleAck
                            }
                            onClick={() => void createSchedule()}
                          >
                            Schedule reviewed YouTube upload
                          </button>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}
        </>
      )}
    </section>
  );
}
