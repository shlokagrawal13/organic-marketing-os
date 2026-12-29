"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from "lucide-react";
import { useCampaignOptions } from "./use-campaign-options";
import { accessDenied } from "./protected-snapshot";
import { api } from "./api-client";
import {
  CONTENT_CALENDAR_APPROVAL_FILTERS,
  CONTENT_CALENDAR_FORMATS,
  CONTENT_CALENDAR_PLATFORMS,
  CONTENT_CALENDAR_READINESS_FILTERS,
  CONTENT_CALENDAR_STATUSES,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  alignSelectedDateForMonth,
  buildCalendarScopeKey,
  buildContentCalendarQuery,
  confirmedPlanResponse,
  reconcileCalendarPlan,
  reconcileCalendarWorkflow,
  type WorkflowTarget,
  type PlanValues,
  canRoleApproveCalendarContent,
  canRolePlanCalendarContent,
  formatApprovalFilterLabel,
  formatAttemptStatusLabel,
  formatBlockingReasonLabel,
  formatCalendarButtonAriaLabel,
  formatCalendarStatusLabel,
  formatCalendarTimestamp,
  formatCalendarUtcTimestamp,
  formatClaimReviewStatusLabel,
  formatReadinessFilterLabel,
  formatScheduleStatusLabel,
  getDayCalendarEntries,
  getDayWindow,
  getMonthGridWindow,
  getWeekGridWindow,
  hasActiveCurrentSchedule,
  localDateKey,
  canAppendCalendarPage,
  mergeCalendarPages,
  normalizeMonthAnchor,
  parseUtcDateKey,
  parseUtcDateTimeInputValue,
  shiftMonth,
  shiftUtcDateKey,
  summarizeCalendarPublicationState,
  summarizeReadinessCounts,
  toUtcDateTimeInputValue,
  utcDateKey,
  utcDateKeyToMonthAnchor,
  type ContentCalendarApprovalFilter,
  type ContentCalendarFilters,
  type ContentCalendarFormat,
  type ContentCalendarItem,
  type ContentCalendarPlatform,
  type ContentCalendarReadinessFilter,
  type ContentCalendarResponse,
  type ContentCalendarStatus,
  type ContentCalendarViewMode,
} from "./content-calendar-helpers";
import {
  CampaignCalendarView,
  DailyCalendarView,
  FormatCalendarView,
  PlatformCalendarView,
  WeeklyCalendarView,
} from "./content-calendar-views";
import { CalendarScheduleOverlapPanel } from "./calendar-schedule-overlap-panel";
import { CalendarTimezoneComparisonPanel } from "./calendar-timezone-panel";
import { createWriteTracker } from "./workspace-switch-guards";
import styles from "./content-calendar-panel.module.css";

export interface CalendarEditorTarget {
  item: Pick<ContentCalendarItem, "id" | "revision" | "status">;
  signal: AbortSignal;
}

export interface CalendarReturnState {
  base: string;
  role: string;
  selectedDate: string;
  viewMode: ContentCalendarViewMode;
  filters: ContentCalendarFilters;
}

export interface ContentCalendarPanelProps {
  returnState?: CalendarReturnState;
  onRemember?: (state: CalendarReturnState) => void;
  onPendingChange: (pending: boolean) => void;
  onWritePendingChange?: (pending: boolean) => void;
  onEditItem?: (target: CalendarEditorTarget) => void;
  base: string;
  role: string;

  onOpenItem: (id: string, signal: AbortSignal) => void | Promise<void>;
  month?: Date;
  onMonthChange?: (month: Date) => void;
  workspaceTimezone?: string | null;
}

interface CalendarSnapshot {
  needsRefresh?: boolean;
  scopeKey: string;
  data: ContentCalendarResponse;
}

const EMPTY_FILTERS: ContentCalendarFilters = {
  status: "",
  platform: "",
  format: "",
  approval: "",
  readiness: "",
  campaignId: "",
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function ContentCalendarPanel({
  base,
  role,
  onPendingChange,
  onWritePendingChange,
  onOpenItem: openItem,
  onEditItem,
  returnState,
  onRemember,
  month: controlledMonth,
  onMonthChange,
  workspaceTimezone,
}: ContentCalendarPanelProps) {
  const [uncontrolledMonth, setUncontrolledMonth] = useState(() =>
    normalizeMonthAnchor(new Date()),
  );
  const activeMonth = normalizeMonthAnchor(
    controlledMonth ?? uncontrolledMonth,
  );
  const setMonth = useCallback(
    (nextMonth: Date) => {
      const normalized = normalizeMonthAnchor(nextMonth);
      if (onMonthChange) {
        onMonthChange(normalized);
      } else {
        setUncontrolledMonth(normalized);
      }
    },
    [onMonthChange],
  );

  // Only remember navigation. Rows, cursors and workflow decisions start fresh.
  const restored =
    returnState?.base === base && returnState.role === role
      ? returnState
      : undefined;
  const [viewMode, setViewMode] = useState<ContentCalendarViewMode>(
    restored?.viewMode ?? "month",
  );
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    alignSelectedDateForMonth(
      normalizeMonthAnchor(controlledMonth ?? new Date()),
      restored?.selectedDate ?? utcDateKey(new Date()),
      utcDateKey(new Date()),
    ),
  );
  const [filters, setFilters] = useState<ContentCalendarFilters>(
    restored?.filters ?? EMPTY_FILTERS,
  );
  useEffect(() => {
    onRemember?.({ base, role, selectedDate, viewMode, filters });
  }, [base, role, selectedDate, viewMode, filters, onRemember]);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [announcement, setAnnouncement] = useState("");

  const canPlan = canRolePlanCalendarContent(role);
  const canApprove = canRoleApproveCalendarContent(role);
  const [selectedPlanItemId, setSelectedPlanItemId] = useState<string | null>(
    null,
  );
  const [planDateInput, setPlanDateInput] = useState("");
  const [planCampaignId, setPlanCampaignId] = useState("");
  const [factsAck, setFactsAck] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [planBusy, setPlanBusy] = useState(false);
  const [recovery, setRecovery] = useState<
    | {
        values: PlanValues;
        target?: never;
        state: "unknown" | "retry" | "conflict";
      }
    | { target: WorkflowTarget; values?: never; state: "unknown" | "conflict" }
    | null
  >(null);
  const [planError, setPlanError] = useState("");
  const [planNotice, setPlanNotice] = useState("");

  const previousBase = useRef(base);
  const fetchGeneration = useRef(0);
  const fetchController = useRef<AbortController | null>(null);
  const loadMoreController = useRef<AbortController | null>(null);
  const mutationGeneration = useRef(0);
  const mutationController = useRef<AbortController | null>(null);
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
  const planDrawerRef = useRef<HTMLElement | null>(null);

  const statusFilterId = useId();
  const platformFilterId = useId();
  const formatFilterId = useId();
  const approvalFilterId = useId();
  const readinessFilterId = useId();
  const campaignFilterId = useId();
  const datePickerId = useId();
  const planDateInputId = useId();
  const planCampaignInputId = useId();
  const planRejectInputId = useId();
  const planAckInputId = useId();

  const monthHeading = activeMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  const todayKey = localDateKey(new Date());
  const todayUtcKey = utcDateKey(new Date());
  const currentMonthKey = localDateKey(normalizeMonthAnchor(new Date()));
  const activeMonthKey = localDateKey(activeMonth);
  const timezoneLabel = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const selectDateAndSyncMonth = useCallback(
    (nextDateKey: string) => {
      if (!parseUtcDateKey(nextDateKey)) return;
      setSelectedDate(nextDateKey);
      const nextMonth = utcDateKeyToMonthAnchor(nextDateKey);
      if (nextMonth && localDateKey(nextMonth) !== activeMonthKey) {
        setMonth(nextMonth);
      }
    },
    [activeMonthKey, setMonth],
  );

  const selectMonthAndAlignDate = useCallback(
    (nextMonth: Date) => {
      const normalized = normalizeMonthAnchor(nextMonth);
      setMonth(normalized);
      setSelectedDate((current) =>
        alignSelectedDateForMonth(normalized, current, todayUtcKey),
      );
    },
    [setMonth, todayUtcKey],
  );

  const monthWindow = useMemo(
    () => getMonthGridWindow(activeMonth),
    [activeMonthKey],
  );
  const weekWindow = useMemo(
    () => getWeekGridWindow(selectedDate),
    [selectedDate],
  );
  const dayWindow = useMemo(() => getDayWindow(selectedDate), [selectedDate]);

  const activeWindow =
    viewMode === "week"
      ? { startDate: weekWindow.startDate, endDate: weekWindow.endDate }
      : viewMode === "day"
        ? { startDate: dayWindow.startDate, endDate: dayWindow.endDate }
        : { startDate: monthWindow.startDate, endDate: monthWindow.endDate };

  const activeHeading =
    viewMode === "week"
      ? weekWindow.heading
      : viewMode === "day"
        ? dayWindow.heading
        : monthHeading;

  const scopeKey = buildCalendarScopeKey({
    base,
    role,
    startDate: activeWindow.startDate,
    endDate: activeWindow.endDate,
    status: filters.status,
    platform: filters.platform,
    format: filters.format,
    approval: filters.approval,
    readiness: filters.readiness,
    campaignId: filters.campaignId,
  });

  const activeData =
    snapshot && snapshot.scopeKey === scopeKey ? snapshot.data : null;

  const editorRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => editorRequest.current?.abort(),
    [scopeKey, viewMode, activeData],
  );
  function openEditorTarget(item: ContentCalendarItem) {
    if (!allowLeave()) return;
    setSelectedPlanItemId(null);
    editorRequest.current?.abort();
    const request = new AbortController();
    editorRequest.current = request;
    onEditItem?.({ item, signal: request.signal });
  }

  const selectedPlanItem = useMemo(() => {
    if (!canPlan || !selectedPlanItemId || !activeData) return null;
    return (
      activeData.items.find((item) => item.id === selectedPlanItemId) ?? null
    );
  }, [canPlan, selectedPlanItemId, activeData]);

  const choices = useCampaignOptions(
    base,
    "calendar",
    filters.campaignId,
    selectedPlanItem && selectedPlanItem.campaignId !== planCampaignId
      ? planCampaignId
      : undefined,
  );
  const denyCampaigns = choices.deny;
  const campaigns = choices.options;
  const linked = selectedPlanItem?.campaignId;
  const planOptions =
    linked &&
    selectedPlanItem.campaignName &&
    !choices.disabled &&
    !campaigns.some((row) => row.id === linked)
      ? [{ id: linked, name: selectedPlanItem.campaignName }, ...campaigns]
      : campaigns;
  const missingPlan =
    !!planCampaignId && !planOptions.some((row) => row.id === planCampaignId);
  const blockPlan = choices.disabled || missingPlan;
  function campaignPaging(id: string) {
    return (
      <>
        {choices.loading && (
          <span role="status">Loading campaign options…</span>
        )}
        {choices.cursor ? (
          <button
            type="button"
            className="button"
            aria-controls={id}
            aria-disabled={choices.loading}
            onClick={choices.more}
          >
            {choices.error ? "Retry more campaigns" : "Load more campaigns"}
          </button>
        ) : (
          choices.error && (
            <button type="button" className="button" onClick={choices.reload}>
              Retry campaign options
            </button>
          )
        )}
      </>
    );
  }
  const planChanged =
    !!selectedPlanItem &&
    (planDateInput !== toUtcDateTimeInputValue(selectedPlanItem.plannedAt) ||
      planCampaignId !== (selectedPlanItem.campaignId ?? ""));
  const feedbackChanged = !!selectedPlanItem && rejectFeedback.length > 0;
  const pending = planChanged || feedbackChanged || !!recovery;
  useLayoutEffect(() => {
    onPendingChange(pending || planBusy);
  }, [pending, planBusy, onPendingChange]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  function resetInputs(item: ContentCalendarItem) {
    if (recovery) setPlanError("");
    setRecovery(null);
    setPlanDateInput(toUtcDateTimeInputValue(item.plannedAt));
    setPlanCampaignId(item.campaignId ?? "");
    setFactsAck(false);
    setRejectFeedback("");
  }
  function allowLeave() {
    if (planBusy) return false;
    if (pending && !window.confirm("Discard unsaved calendar changes?"))
      return false;
    if (selectedPlanItem) resetInputs(selectedPlanItem);
    return true;
  }
  function onOpenItem(id: string) {
    if (!allowLeave()) return;
    setSelectedPlanItemId(null);
    editorRequest.current?.abort();
    const request = new AbortController();
    editorRequest.current = request;
    return openItem(id, request.signal);
  }
  function changeFilters(next: Parameters<typeof setFilters>[0]) {
    if (allowLeave()) setFilters(next);
  }
  useEffect(() => {
    if (pending) setFactsAck(false);
  }, [pending]);
  const abortMutations = useCallback(() => {
    mutationController.current?.abort();
    mutationController.current = null;
    setRecovery(null);
    setPlanBusy(false);
  }, []);

  const cancelAllInFlight = useCallback(() => {
    fetchController.current?.abort();
    fetchController.current = null;
    loadMoreController.current?.abort();
    loadMoreController.current = null;
    setLoadingMore(false);
    setLoadMoreError("");
  }, []);

  useEffect(() => {
    const baseChanged = previousBase.current !== base;
    previousBase.current = base;
    if (!baseChanged) return;

    cancelAllInFlight();
    abortMutations();
    setSnapshot(null);
    setSelectedPlanItemId(null);
    setPlanError("");
    setPlanNotice("");
    setError("");
    setFilters(EMPTY_FILTERS);
    const resetMonth = normalizeMonthAnchor(new Date());
    setMonth(resetMonth);
    setSelectedDate(
      alignSelectedDateForMonth(resetMonth, todayUtcKey, todayUtcKey),
    );
    setAnnouncement("");
  }, [base, cancelAllInFlight, abortMutations, setMonth, todayUtcKey]);

  useEffect(() => {
    if (!canPlan) {
      abortMutations();
      setSelectedPlanItemId(null);
      setPlanError("");
      setPlanNotice("");
    }
  }, [canPlan, abortMutations]);

  useEffect(() => {
    if (!selectedPlanItem) return;
    resetInputs(selectedPlanItem);
  }, [
    selectedPlanItem?.id,
    selectedPlanItem?.revision,
    selectedPlanItem?.status,
    selectedPlanItem?.plannedAt,
    selectedPlanItem?.campaignId,
  ]);

  useEffect(() => {
    const generation = ++fetchGeneration.current;
    cancelAllInFlight();
    const controller = new AbortController();
    fetchController.current = controller;

    setSnapshot(null);
    setError("");
    setLoading(true);

    const query = buildContentCalendarQuery({
      startDate: activeWindow.startDate,
      endDate: activeWindow.endDate,
      status: filters.status,
      platform: filters.platform,
      format: filters.format,
      approval: filters.approval,
      readiness: filters.readiness,
      campaignId: filters.campaignId,
      take: DEFAULT_CONTENT_CALENDAR_TAKE,
    });

    void api(
      `${base}/content/calendar${query}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((response) => {
        if (
          controller.signal.aborted ||
          generation !== fetchGeneration.current
        ) {
          return;
        }
        const data = response as ContentCalendarResponse;
        setSnapshot({ scopeKey, data });
        setAnnouncement(
          `Loaded ${data.items.length} of ${data.summary.totalInWindow} calendar items for ${activeHeading}.`,
        );
      })
      .catch((err) => {
        if (
          controller.signal.aborted ||
          generation !== fetchGeneration.current ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        if (accessDenied(err)) denyCampaigns();
        setSnapshot(null);
        setError(
          err instanceof Error
            ? err.message
            : "Could not load content calendar.",
        );
      })
      .finally(() => {
        if (fetchController.current === controller) {
          fetchController.current = null;
        }
        if (generation === fetchGeneration.current) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    base,
    role,
    activeWindow.startDate,
    activeWindow.endDate,
    activeHeading,
    filters.status,
    filters.platform,
    filters.format,
    filters.approval,
    filters.readiness,
    filters.campaignId,
    reloadNonce,
    scopeKey,
    cancelAllInFlight,
  ]);

  useEffect(() => {
    return () => {
      cancelAllInFlight();
      abortMutations();
    };
  }, [cancelAllInFlight, abortMutations]);

  function openPlanDrawer(item: ContentCalendarItem) {
    if (item.id !== selectedPlanItemId) {
      if (!allowLeave()) return;
      editorRequest.current?.abort();
      setSelectedPlanItemId(item.id);
      resetInputs(item);
      setPlanError("");
      setPlanNotice("");
    }
    requestAnimationFrame(() => planDrawerRef.current?.focus());
  }

  const executeCalendarMutation = useCallback(
    async (
      path: string,
      method: "PATCH" | "POST",
      body: unknown,
      buildSuccessMessage: (result: Record<string, unknown>) => string,
      intent: PlanValues | WorkflowTarget,
    ) => {
      if (mutationController.current) return;
      const generation = ++mutationGeneration.current;
      const controller = new AbortController();
      mutationController.current = controller;

      const targetBase = base;
      const targetRole = role;
      const releaseWrite = writeTrackerRef.current!.begin();
      setPlanBusy(true);
      setPlanError("");
      setPlanNotice("");

      try {
        const result = (await api(
          `${targetBase}${path}`,
          method,
          body,
          AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        )) as Record<string, unknown>;
        releaseWrite();

        if (
          controller.signal.aborted ||
          generation !== mutationGeneration.current ||
          targetBase !== base ||
          targetRole !== role
        ) {
          return;
        }

        if (typeof intent === "string" && result?.ok !== true)
          throw new Error("Unconfirmed workflow response");
        const message = buildSuccessMessage(result);
        setRecovery(null);
        setPlanNotice(message);
        setReloadNonce((n) => n + 1);
      } catch (err) {
        if (
          controller.signal.aborted ||
          generation !== mutationGeneration.current
        ) {
          return;
        }
        const status = (err as { status?: number })?.status;
        if (!status || status >= 500 || status === 408) {
          setRecovery(
            typeof intent === "string"
              ? { target: intent, state: "unknown" }
              : { values: intent, state: "unknown" },
          );
          return;
        }
        setRecovery(null);
        if (status === 401 || status === 403 || status === 404) {
          denyCampaigns();
          cancelAllInFlight();
          setSnapshot(null);
          setSelectedPlanItemId(null);
          setError(
            err instanceof Error
              ? err.message
              : "Calendar access is no longer available.",
          );
          return;
        }
        setPlanError(
          err instanceof Error
            ? err.message
            : "Calendar action could not be completed.",
        );
      } finally {
        releaseWrite();
        if (mutationController.current === controller) {
          mutationController.current = null;
        }
        if (generation === mutationGeneration.current) {
          setPlanBusy(false);
        }
      }
    },
    [base, role, cancelAllInFlight],
  );

  const handleSavePlan = useCallback(async () => {
    if (
      !selectedPlanItem ||
      !canPlan ||
      blockPlan ||
      (recovery && recovery.state !== "retry")
    )
      return;
    const parsedDate = parseUtcDateTimeInputValue(planDateInput);
    if (parsedDate === undefined) {
      setPlanError(
        "Enter a valid UTC date and time (YYYY-MM-DD HH:MM) or clear the planned date.",
      );
      return;
    }

    const values = recovery?.values ?? {
      plannedAt:
        planDateInput === toUtcDateTimeInputValue(selectedPlanItem.plannedAt)
          ? selectedPlanItem.plannedAt
          : parsedDate,
      campaignId: planCampaignId || null,
    };
    await executeCalendarMutation(
      "/content/" + selectedPlanItem.id + "/plan",
      "PATCH",
      {
        revision: selectedPlanItem.revision,
        expectedStatus: selectedPlanItem.status,
        ...values,
      },
      (result) => {
        if (!confirmedPlanResponse(result, selectedPlanItem, values))
          throw new Error("Unconfirmed plan response");
        if (result.changed === false) {
          return `No planning changes needed for "${selectedPlanItem.title}".`;
        }
        const nextRev = result.revision;
        return `Saved Rev ${nextRev} plan for "${selectedPlanItem.title}".${
          result.approvalInvalidated
            ? " Approval reset to Draft; review claims and approve again."
            : ""
        }`;
      },
      values,
    );
  }, [
    recovery,
    selectedPlanItem,
    canPlan,
    planDateInput,
    planCampaignId,
    blockPlan,
    executeCalendarMutation,
  ]);

  async function checkCalendarAction() {
    if (!selectedPlanItem || !recovery || mutationController.current) return;
    const controller = new AbortController();
    mutationController.current = controller;
    setPlanBusy(true);
    setPlanError("");
    try {
      const result = await api(
        base + "/content/" + selectedPlanItem.id,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (controller.signal.aborted) return;
      if (recovery.target) {
        const state = reconcileCalendarWorkflow(
          base,
          selectedPlanItem,
          recovery.target,
          result?.item,
        );
        if (state === "matched") {
          setRecovery(null);
          setPlanNotice(
            "Current status confirmed: " +
              recovery.target +
              ". No action was repeated." +
              (recovery.target === "DRAFT"
                ? " Feedback delivery could not be verified."
                : ""),
          );
          setReloadNonce((n) => n + 1);
        } else {
          setRecovery({ ...recovery, state });
          if (state === "unknown")
            setPlanError("Could not verify this item. Check again.");
        }
        return;
      }
      const state = reconcileCalendarPlan(
        base,
        selectedPlanItem,
        recovery.values,
        result?.item,
      );
      if (state === "matched") {
        setRecovery(null);
        setPlanNotice("The saved plan matches your changes.");
        setReloadNonce((n) => n + 1);
      } else {
        setRecovery({ ...recovery, state });
        if (state === "unknown")
          setPlanError("Could not verify this item. Check again.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes((err as { status?: number }).status ?? 0)) {
        denyCampaigns();
        cancelAllInFlight();
        setSnapshot(null);
        setSelectedPlanItemId(null);
        setRecovery(null);
        setError("Calendar access is no longer available.");
        return;
      }
      setPlanError(
        recovery.target
          ? "Unable to check the workflow status. Try again."
          : "Unable to check the saved plan. Check your connection and try again.",
      );
    } finally {
      if (mutationController.current === controller) {
        mutationController.current = null;
        setPlanBusy(false);
      }
    }
  }
  const handleSendToReview = useCallback(async () => {
    if (!selectedPlanItem || !canPlan) return;
    await executeCalendarMutation(
      `/content/${selectedPlanItem.id}/review`,
      "POST",
      { revision: selectedPlanItem.revision },
      () =>
        `Moved "${selectedPlanItem.title}" (Rev ${selectedPlanItem.revision}) to review.`,
      "REVIEW",
    );
  }, [selectedPlanItem, canPlan, executeCalendarMutation]);

  const handleApproveRevision = useCallback(async () => {
    if (!selectedPlanItem || !canApprove) return;
    if (!factsAck) {
      setPlanError(
        "Confirm facts, rights, brand fit, and claims before approving.",
      );
      return;
    }
    await executeCalendarMutation(
      `/content/${selectedPlanItem.id}/approve`,
      "POST",
      {
        revision: selectedPlanItem.revision,
        factsAndRightsReviewed: true,
      },
      () =>
        `Approved "${selectedPlanItem.title}" (Rev ${selectedPlanItem.revision}). Prepare intent and schedule separately when ready to publish.`,
      "APPROVED",
    );
  }, [selectedPlanItem, canApprove, factsAck, executeCalendarMutation]);

  const handleReturnToDraft = useCallback(async () => {
    if (!selectedPlanItem || !canApprove) return;
    const trimmed = rejectFeedback.trim();
    if (trimmed.length < 3) {
      setPlanError(
        "Enter at least 3 characters of feedback before returning to draft.",
      );
      return;
    }
    await executeCalendarMutation(
      `/content/${selectedPlanItem.id}/reject`,
      "POST",
      {
        revision: selectedPlanItem.revision,
        feedback: trimmed,
      },
      () =>
        `Returned "${selectedPlanItem.title}" (Rev ${selectedPlanItem.revision}) to draft with review feedback.`,
      "DRAFT",
    );
  }, [selectedPlanItem, canApprove, rejectFeedback, executeCalendarMutation]);

  const handleLoadMore = useCallback(async () => {
    if (!activeData?.nextCursor || loadingMore || loading) return;

    const currentSnapshotData = activeData;
    const targetScopeKey = scopeKey;
    const generation = fetchGeneration.current;
    loadMoreController.current?.abort();
    const controller = new AbortController();
    loadMoreController.current = controller;

    setLoadingMore(true);
    setLoadMoreError("");

    const query = buildContentCalendarQuery({
      startDate: activeWindow.startDate,
      endDate: activeWindow.endDate,
      status: filters.status,
      platform: filters.platform,
      format: filters.format,
      approval: filters.approval,
      readiness: filters.readiness,
      campaignId: filters.campaignId,
      cursor: currentSnapshotData.nextCursor,
      take: DEFAULT_CONTENT_CALENDAR_TAKE,
    });

    try {
      const nextPage = (await api(
        `${base}/content/calendar${query}`,
        "GET",
        undefined,
        controller.signal,
      )) as ContentCalendarResponse;

      if (controller.signal.aborted || generation !== fetchGeneration.current) {
        return;
      }

      if (!canAppendCalendarPage(currentSnapshotData, nextPage)) {
        setSnapshot({
          scopeKey: targetScopeKey,
          data: currentSnapshotData,
          needsRefresh: true,
        });
        return;
      }
      const merged = mergeCalendarPages(currentSnapshotData, nextPage);
      setSnapshot({ scopeKey: targetScopeKey, data: merged });
      setAnnouncement(
        `Loaded ${merged.items.length} of ${merged.summary.totalInWindow} calendar items.`,
      );
    } catch (err) {
      if (
        controller.signal.aborted ||
        generation !== fetchGeneration.current ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403 || status === 404) {
        denyCampaigns();
        abortMutations();
        setSelectedPlanItemId(null);
        setPlanNotice("");
        setPlanError("");
        setSnapshot(null);
        setLoadMoreError("");
        setError(
          err instanceof Error
            ? err.message
            : "Calendar access is no longer available.",
        );
        return;
      }
      setLoadMoreError(
        err instanceof Error
          ? err.message
          : "Could not load additional calendar items.",
      );
    } finally {
      if (loadMoreController.current === controller) {
        loadMoreController.current = null;
        setLoadingMore(false);
      }
    }
  }, [
    abortMutations,
    activeData,
    loadingMore,
    loading,
    scopeKey,
    activeWindow.startDate,
    activeWindow.endDate,
    filters.status,
    filters.platform,
    filters.format,
    filters.approval,
    filters.readiness,
    filters.campaignId,
    base,
  ]);

  const hasActiveFilters = Boolean(
    filters.status ||
    filters.platform ||
    filters.format ||
    filters.approval ||
    filters.readiness ||
    filters.campaignId,
  );
  const readinessStats = summarizeReadinessCounts(activeData?.items ?? []);

  return (
    <div className="calendar-workspace">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <section className="panel calendar-panel">
        <div className="section-top calendar-header-row">
          <div className="button-row calendar-month-nav">
            <button
              type="button"
              className="icon-button"
              aria-label={
                viewMode === "week"
                  ? "Previous week"
                  : viewMode === "day"
                    ? "Previous day"
                    : "Previous month"
              }
              onClick={() => {
                if (!allowLeave()) return;
                if (viewMode === "week") {
                  selectDateAndSyncMonth(shiftUtcDateKey(selectedDate, -7));
                } else if (viewMode === "day") {
                  selectDateAndSyncMonth(shiftUtcDateKey(selectedDate, -1));
                } else {
                  selectMonthAndAlignDate(shiftMonth(activeMonth, -1));
                }
              }}
            >
              <ChevronLeft size={19} aria-hidden="true" />
            </button>
            <h2>{activeHeading}</h2>
            <button
              type="button"
              className="icon-button"
              aria-label={
                viewMode === "week"
                  ? "Next week"
                  : viewMode === "day"
                    ? "Next day"
                    : "Next month"
              }
              onClick={() => {
                if (!allowLeave()) return;
                if (viewMode === "week") {
                  selectDateAndSyncMonth(shiftUtcDateKey(selectedDate, 7));
                } else if (viewMode === "day") {
                  selectDateAndSyncMonth(shiftUtcDateKey(selectedDate, 1));
                } else {
                  selectMonthAndAlignDate(shiftMonth(activeMonth, 1));
                }
              }}
            >
              <ChevronRight size={19} aria-hidden="true" />
            </button>
            {(viewMode === "month"
              ? activeMonthKey !== currentMonthKey
              : selectedDate !== todayUtcKey) && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  if (!allowLeave()) return;
                  const nowMonth = normalizeMonthAnchor(new Date());
                  setMonth(nowMonth);
                  setSelectedDate(todayUtcKey);
                }}
              >
                Today
              </button>
            )}
          </div>
          <div className="button-row calendar-meta-pills">
            <span className="pill">
              {viewMode === "month" ? timezoneLabel : "UTC boundary"}
            </span>
            <span className="pill">
              {canPlan ? "Planning & review" : "Read-only readiness"}
            </span>
          </div>
        </div>

        <div className={styles.viewBar}>
          <div
            className={styles.viewTabs}
            role="group"
            aria-label="Calendar views"
          >
            {(
              [
                ["month", "Month"],
                ["week", "Week"],
                ["day", "Day"],
                ["platform", "Platform view"],
                ["campaign", "Campaign view"],
                ["format", "Content type view"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={styles.viewTabButton}
                aria-pressed={viewMode === mode}
                onClick={() => {
                  if (mode !== viewMode && allowLeave()) setViewMode(mode);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <label htmlFor={datePickerId} className={styles.datePickerLabel}>
            Selected date
            <input
              id={datePickerId}
              type="date"
              className={styles.datePickerInput}
              value={selectedDate}
              onChange={(e) => {
                if (parseUtcDateKey(e.target.value) && allowLeave()) {
                  selectDateAndSyncMonth(e.target.value);
                }
              }}
            />
          </label>
        </div>

        <p className="field-help calendar-boundary-note">
          {canPlan
            ? "Schedule targets and live publishing stay separate and are never triggered from calendar controls. Open an item to edit copy, claims, renders, or publication schedules."
            : "Planned dates and schedule targets shown here are read-only and do not trigger publishing. Open any item to inspect copy, claims, renders, or publication intent."}
        </p>

        <div
          className="calendar-filters-grid"
          role="group"
          aria-label="Calendar filters"
        >
          <label htmlFor={statusFilterId}>
            Status
            <select
              id={statusFilterId}
              value={filters.status}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  status: e.target.value as ContentCalendarStatus | "",
                }))
              }
            >
              <option value="">All statuses</option>
              {CONTENT_CALENDAR_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {formatCalendarStatusLabel(status)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={platformFilterId}>
            Platform
            <select
              id={platformFilterId}
              value={filters.platform}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  platform: e.target.value as ContentCalendarPlatform | "",
                }))
              }
            >
              <option value="">All platforms</option>
              {CONTENT_CALENDAR_PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {platform}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={formatFilterId}>
            Format
            <select
              id={formatFilterId}
              value={filters.format}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  format: e.target.value as ContentCalendarFormat | "",
                }))
              }
            >
              <option value="">All formats</option>
              {CONTENT_CALENDAR_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {format}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={approvalFilterId}>
            Approval state
            <select
              id={approvalFilterId}
              value={filters.approval}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  approval: e.target.value as
                    ContentCalendarApprovalFilter | "",
                }))
              }
            >
              <option value="">All approval states</option>
              {CONTENT_CALENDAR_APPROVAL_FILTERS.map((approval) => (
                <option key={approval} value={approval}>
                  {formatApprovalFilterLabel(approval)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={readinessFilterId}>
            Readiness state
            <select
              id={readinessFilterId}
              value={filters.readiness}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  readiness: e.target.value as
                    ContentCalendarReadinessFilter | "",
                }))
              }
            >
              <option value="">All readiness states</option>
              {CONTENT_CALENDAR_READINESS_FILTERS.map((readiness) => (
                <option key={readiness} value={readiness}>
                  {formatReadinessFilterLabel(readiness)}
                </option>
              ))}
            </select>
          </label>

          <label htmlFor={campaignFilterId}>
            Campaign
            <select
              id={campaignFilterId}
              disabled={choices.disabled}
              value={filters.campaignId}
              onChange={(e) =>
                changeFilters((prev) => ({
                  ...prev,
                  campaignId: e.target.value,
                }))
              }
            >
              <option value="">All campaigns</option>
              {choices.missing && (
                <option value={choices.missing}>
                  Selected campaign unavailable
                </option>
              )}
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
            </select>
          </label>

          {choices.error && <p role="alert">{choices.error}</p>}
          <div className="button-row calendar-filter-actions">
            {campaignPaging(campaignFilterId)}
            <button
              type="button"
              className="button"
              onClick={() => {
                if (allowLeave()) setReloadNonce((n) => n + 1);
              }}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                className="button"
                onClick={() => changeFilters(EMPTY_FILTERS)}
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        {loading && !activeData && (
          <p className="page-loading" role="status">
            Loading calendar overview…
          </p>
        )}

        {error && !loading && (
          <div className="analytics-error-banner" role="alert">
            <div className="alert">{error}</div>
            <div className="button-row">
              {hasActiveFilters && (
                <button
                  type="button"
                  className="button"
                  onClick={() => changeFilters(EMPTY_FILTERS)}
                >
                  Reset filters
                </button>
              )}
              <button
                type="button"
                className="button"
                onClick={() => {
                  if (allowLeave()) setReloadNonce((n) => n + 1);
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Retry
              </button>
            </div>
          </div>
        )}

        {activeData && (
          <>
            <dl
              className="analytics-summary-strip"
              aria-label="Calendar window summary"
            >
              <div>
                <dt>In window</dt>
                <dd>{activeData.summary.totalInWindow}</dd>
                <span className="calendar-summary-sub">
                  Approved {activeData.summary.byStatus.APPROVED} · Review{" "}
                  {activeData.summary.byStatus.REVIEW} · Draft{" "}
                  {activeData.summary.byStatus.DRAFT} · Archived{" "}
                  {activeData.summary.byStatus.ARCHIVED}
                </span>
              </div>
              <div>
                <dt>Scheduled in window</dt>
                <dd>{activeData.summary.scheduledInWindowCount}</dd>
                <span className="calendar-summary-sub">
                  Active schedule targets in this grid
                </span>
              </div>
              <div>
                <dt>
                  Approval ready
                  {activeData.summary.approvalReadyInWindowCount ===
                    undefined && activeData.nextCursor
                    ? " (loaded)"
                    : ""}
                </dt>
                <dd>
                  {activeData.summary.approvalReadyInWindowCount !== undefined
                    ? `${activeData.summary.approvalReadyInWindowCount} / ${activeData.summary.totalInWindow}`
                    : `${readinessStats.approvalReadyCount} / ${readinessStats.loadedCount}`}
                </dd>
                <span className="calendar-summary-sub">
                  Structural checks and claims satisfied
                </span>
              </div>
              <div>
                <dt>
                  Publish ready
                  {activeData.summary.publishReadyInWindowCount === undefined &&
                  activeData.nextCursor
                    ? " (loaded)"
                    : ""}
                </dt>
                <dd>
                  {activeData.summary.publishReadyInWindowCount !== undefined
                    ? `${activeData.summary.publishReadyInWindowCount} / ${activeData.summary.totalInWindow}`
                    : `${readinessStats.publishReadyCount} / ${readinessStats.loadedCount}`}
                </dd>
                <span className="calendar-summary-sub">
                  {activeData.summary.publishReadyInWindowCount !== undefined
                    ? `${activeData.summary.totalInWindow - activeData.summary.publishReadyInWindowCount} matching items have blockers`
                    : `${readinessStats.blockedCount} loaded items have blockers`}
                </span>
              </div>
            </dl>

            {!error && (
              <>
                <CalendarScheduleOverlapPanel
                  base={base}
                  scopeKey={scopeKey}
                  data={activeData}
                  needsRefresh={Boolean(snapshot?.needsRefresh)}
                  appliedFilters={filters}
                  displayTimeZone={viewMode === "month" ? timezoneLabel : "UTC"}
                  onOpenItem={onOpenItem}
                />
                <CalendarTimezoneComparisonPanel
                  base={base}
                  scopeKey={scopeKey}
                  data={activeData}
                  needsRefresh={Boolean(snapshot?.needsRefresh)}
                  workspaceTimezone={workspaceTimezone}
                />
              </>
            )}

            {viewMode === "month" && (
              <div className="calendar-scroll">
                <div className="calendar-grid">
                  {WEEKDAY_LABELS.map((dayLabel) => (
                    <div className="day-label" key={dayLabel}>
                      {dayLabel}
                    </div>
                  ))}
                  {monthWindow.days.map((day) => {
                    const key = localDateKey(day);
                    const sameMonth = day.getMonth() === activeMonth.getMonth();
                    const isToday = key === todayKey;
                    const entries = getDayCalendarEntries(
                      activeData.items,
                      day,
                    );

                    return (
                      <div
                        className={`calendar-day ${sameMonth ? "" : "outside"} ${isToday ? "today" : ""}`}
                        key={key}
                      >
                        <span>{day.getDate()}</span>
                        {entries.map((entry) => (
                          <button
                            type="button"
                            key={`${entry.item.id}-${entry.kind}`}
                            className={
                              entry.item.publishReady
                                ? "calendar-entry-ready"
                                : entry.item.approvalReady
                                  ? "calendar-entry-approval"
                                  : "calendar-entry-blocked"
                            }
                            aria-label={formatCalendarButtonAriaLabel(
                              day,
                              entry,
                            )}
                            onClick={() => void onOpenItem(entry.item.id)}
                          >
                            <small>{entry.item.platform}</small>
                            <b>{entry.item.title}</b>
                            <span className="calendar-entry-meta">
                              {entry.kind === "scheduled"
                                ? "Scheduled"
                                : entry.kind === "both"
                                  ? "Planned · Scheduled"
                                  : "Planned"}
                              {" · "}
                              {entry.item.publishReady
                                ? "Publish ready"
                                : entry.item.approvalReady
                                  ? "Approval ready"
                                  : formatCalendarStatusLabel(
                                      entry.item.status,
                                    )}
                            </span>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {viewMode === "week" && (
              <WeeklyCalendarView
                dateKeys={weekWindow.dateKeys}
                selectedDate={selectedDate}
                todayKey={todayUtcKey}
                items={activeData.items}
                onSelectDate={(date) => {
                  if (date !== selectedDate && allowLeave())
                    selectDateAndSyncMonth(date);
                }}
                onOpenDay={(dateKey) => {
                  if (!allowLeave()) return;
                  selectDateAndSyncMonth(dateKey);
                  setViewMode("day");
                }}
                onOpenItem={onOpenItem}
              />
            )}

            {viewMode === "day" && (
              <DailyCalendarView
                dateKey={dayWindow.dateKey}
                items={activeData.items}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
                canPlan={canPlan}
                activePlanItemId={selectedPlanItem?.id ?? null}
                onSelectPlanItem={openPlanDrawer}
              />
            )}

            {viewMode === "platform" && (
              <PlatformCalendarView
                items={activeData.items}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
                canPlan={canPlan}
                activePlanItemId={selectedPlanItem?.id ?? null}
                onSelectPlanItem={openPlanDrawer}
              />
            )}

            {viewMode === "campaign" && (
              <CampaignCalendarView
                items={activeData.items}
                campaigns={campaigns}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
                canPlan={canPlan}
                activePlanItemId={selectedPlanItem?.id ?? null}
                onSelectPlanItem={openPlanDrawer}
              />
            )}

            {viewMode === "format" && (
              <FormatCalendarView
                items={activeData.items}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
                canPlan={canPlan}
                activePlanItemId={selectedPlanItem?.id ?? null}
                onSelectPlanItem={openPlanDrawer}
              />
            )}
          </>
        )}
      </section>

      {activeData && (
        <section
          className="panel calendar-readiness-panel"
          aria-label="Approval and publish readiness"
        >
          <div className="analytics-section-head">
            <div>
              <h2>Approval &amp; publish readiness</h2>
              <p className="field-help">
                Showing {activeData.items.length} of{" "}
                {activeData.summary.totalInWindow} items matching{" "}
                {viewMode === "week"
                  ? "this UTC week window."
                  : viewMode === "day"
                    ? "this UTC day window."
                    : "this month grid window."}
              </p>
            </div>
          </div>

          {planNotice && (
            <div className={styles.planNoticeBanner} role="status">
              {planNotice}
            </div>
          )}

          {canPlan && selectedPlanItem && (
            <section
              ref={planDrawerRef}
              tabIndex={-1}
              className={styles.planDrawer}
              aria-label={`Planning and workflow controls for ${selectedPlanItem.title}`}
            >
              <div className={styles.planHeader}>
                <div>
                  <h3 className={styles.planTitle}>
                    Plan &amp; review: {selectedPlanItem.title}
                  </h3>
                  <p className={styles.metaText}>
                    {selectedPlanItem.platform} · {selectedPlanItem.format} ·
                    Rev {selectedPlanItem.revision} ·{" "}
                    {formatCalendarStatusLabel(selectedPlanItem.status)}
                  </p>
                </div>
                <div className={styles.badgeRow}>
                  <button
                    type="button"
                    className="button"
                    onClick={() => void onOpenItem(selectedPlanItem.id)}
                  >
                    Open in editor
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      if (!allowLeave()) return;
                      setSelectedPlanItemId(null);
                      setPlanError("");
                    }}
                  >
                    Close panel
                  </button>
                </div>
              </div>

              {recovery && (
                <div className={styles.badgeRow}>
                  <p role="status">
                    {recovery.target
                      ? recovery.state === "unknown"
                        ? "Workflow action unconfirmed. Check the current status before proceeding."
                        : "The current revision or status differs from the expected result. Reload before taking another action."
                      : recovery.state === "unknown"
                        ? "Save unconfirmed. Check the saved plan before retrying."
                        : recovery.state === "retry"
                          ? "The original plan is still on the server. You can retry this save."
                          : "The server has a different revision or plan. Reload before editing."}
                  </p>
                  {recovery.state === "unknown" && (
                    <button
                      type="button"
                      className="button"
                      disabled={planBusy}
                      onClick={() => void checkCalendarAction()}
                    >
                      {recovery.target
                        ? "Check workflow status"
                        : "Check saved plan"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button"
                    disabled={planBusy}
                    onClick={() => {
                      if (allowLeave()) {
                        setPlanError("");
                        setReloadNonce((n) => n + 1);
                      }
                    }}
                  >
                    Reload calendar
                  </button>
                </div>
              )}
              {recovery && planError && <p role="alert">{planError}</p>}
              {!recovery && pending && (
                <div className={styles.badgeRow}>
                  <span role="status">
                    {planChanged
                      ? "Unsaved plan. Save or discard before review."
                      : "Unsaved feedback. Return to draft or discard before other actions."}
                  </span>
                  <button
                    type="button"
                    className="button"
                    disabled={planBusy}
                    onClick={() => resetInputs(selectedPlanItem)}
                  >
                    Discard changes
                  </button>
                </div>
              )}
              {!recovery && planError && (
                <div className="analytics-error-banner" role="alert">
                  <div className="alert error">{planError}</div>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      if (!allowLeave()) return;
                      setPlanError("");
                      setReloadNonce((n) => n + 1);
                    }}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    Reload calendar
                  </button>
                </div>
              )}

              {selectedPlanItem.status === "ARCHIVED" && (
                <p className={styles.evidenceNote}>
                  Archived content cannot be planned or transitioned from the
                  calendar. Restore a prior version in the editor first.
                </p>
              )}

              {hasActiveCurrentSchedule(selectedPlanItem) && (
                <p className={styles.evidenceNote}>
                  Active Rev {selectedPlanItem.revision} publication schedule (
                  {formatScheduleStatusLabel(selectedPlanItem.scheduleStatus)})
                  is in place. Planning updates here are disabled so live
                  schedules and publishing stay separate.
                </p>
              )}

              <div className={styles.planGrid}>
                <div className={styles.planCard}>
                  <h4 className={styles.planTitle}>Editorial planning</h4>
                  <p className={styles.metaText}>
                    Updates planned timing and campaign metadata for future work
                    without mutating publication schedules. Saving changes on a
                    Review or Approved item creates the next Draft revision and
                    invalidates prepared intents.
                  </p>

                  <label htmlFor={planDateInputId} className={styles.planField}>
                    Planned date &amp; time (UTC)
                    <input
                      id={planDateInputId}
                      type="datetime-local"
                      className={styles.planInput}
                      value={planDateInput}
                      disabled={
                        planBusy ||
                        !!recovery ||
                        feedbackChanged ||
                        selectedPlanItem.status === "ARCHIVED" ||
                        hasActiveCurrentSchedule(selectedPlanItem)
                      }
                      onChange={(e) => {
                        const nextDate = e.target.value;
                        setPlanDateInput(nextDate);
                        if (selectedPlanItem) {
                          const nextChanged =
                            nextDate !==
                              toUtcDateTimeInputValue(
                                selectedPlanItem.plannedAt,
                              ) ||
                            planCampaignId !==
                              (selectedPlanItem.campaignId ?? "");
                          onPendingChange(
                            nextChanged ||
                              feedbackChanged ||
                              !!recovery ||
                              planBusy,
                          );
                        }
                      }}
                    />
                  </label>

                  <label
                    htmlFor={planCampaignInputId}
                    className={styles.planField}
                  >
                    Campaign assignment
                    <select
                      id={planCampaignInputId}
                      className={styles.planSelect}
                      value={planCampaignId}
                      disabled={
                        blockPlan ||
                        planBusy ||
                        !!recovery ||
                        feedbackChanged ||
                        selectedPlanItem.status === "ARCHIVED" ||
                        hasActiveCurrentSchedule(selectedPlanItem)
                      }
                      onChange={(e) => {
                        const nextCampaign = e.target.value;
                        setPlanCampaignId(nextCampaign);
                        if (selectedPlanItem) {
                          const nextChanged =
                            planDateInput !==
                              toUtcDateTimeInputValue(
                                selectedPlanItem.plannedAt,
                              ) ||
                            nextCampaign !==
                              (selectedPlanItem.campaignId ?? "");
                          onPendingChange(
                            nextChanged ||
                              feedbackChanged ||
                              !!recovery ||
                              planBusy,
                          );
                        }
                      }}
                    >
                      <option value="">No campaign assigned</option>
                      {missingPlan && (
                        <option value={planCampaignId}>
                          Linked campaign unavailable
                        </option>
                      )}
                      {planOptions.map((campaign) => (
                        <option key={campaign.id} value={campaign.id}>
                          {campaign.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {campaignPaging(planCampaignInputId)}

                  <div className={styles.badgeRow}>
                    <button
                      type="button"
                      className="button primary"
                      disabled={
                        blockPlan ||
                        planBusy ||
                        (!!recovery && recovery.state !== "retry") ||
                        feedbackChanged ||
                        selectedPlanItem.status === "ARCHIVED" ||
                        hasActiveCurrentSchedule(selectedPlanItem)
                      }
                      onClick={() => void handleSavePlan()}
                    >
                      {recovery?.state === "retry"
                        ? "Retry save"
                        : planBusy && !recovery
                          ? "Saving…"
                          : "Save plan"}
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={
                        planBusy ||
                        !!recovery ||
                        feedbackChanged ||
                        !planDateInput ||
                        selectedPlanItem.status === "ARCHIVED" ||
                        hasActiveCurrentSchedule(selectedPlanItem)
                      }
                      onClick={() => {
                        setPlanDateInput("");
                        if (selectedPlanItem) {
                          const nextChanged =
                            "" !==
                              toUtcDateTimeInputValue(
                                selectedPlanItem.plannedAt,
                              ) ||
                            planCampaignId !==
                              (selectedPlanItem.campaignId ?? "");
                          onPendingChange(
                            nextChanged ||
                              feedbackChanged ||
                              !!recovery ||
                              planBusy,
                          );
                        }
                      }}
                    >
                      Clear date
                    </button>
                  </div>
                </div>

                <div className={styles.planWorkflowCard}>
                  <h4 className={styles.planTitle}>Workflow review</h4>
                  {selectedPlanItem.status === "DRAFT" && (
                    <>
                      <p className={styles.metaText}>
                        {selectedPlanItem.structuralChecksPassed
                          ? "Structural checks pass on this revision. Request editorial review without bypassing claims or publication checks."
                          : "Structural checks are incomplete. Open draft in editor to fix missing copy, title, or scenes before requesting review."}
                      </p>
                      <div className={styles.badgeRow}>
                        <button
                          type="button"
                          className="button primary"
                          disabled={
                            planBusy ||
                            !!recovery ||
                            planChanged ||
                            !selectedPlanItem.structuralChecksPassed
                          }
                          onClick={() => void handleSendToReview()}
                        >
                          Send to review
                        </button>
                      </div>
                    </>
                  )}

                  {selectedPlanItem.status === "REVIEW" && (
                    <>
                      {!canApprove ? (
                        <p className={styles.metaText}>
                          Only an Owner, Admin, or Editor can approve or return
                          a revision currently in review.
                        </p>
                      ) : (
                        <>
                          <p className={styles.metaText}>
                            {selectedPlanItem.approvalReady
                              ? "Structural checks and current claim review pass for this revision."
                              : `Approval blocked: claim review (${formatClaimReviewStatusLabel(selectedPlanItem.claimReviewStatus)}) or structural checks must be resolved in the editor before approving.`}
                          </p>
                          <label
                            htmlFor={planAckInputId}
                            className={styles.planCheckboxRow}
                          >
                            <input
                              id={planAckInputId}
                              type="checkbox"
                              checked={factsAck}
                              disabled={
                                planBusy ||
                                !!recovery ||
                                planChanged ||
                                feedbackChanged ||
                                !selectedPlanItem.approvalReady
                              }
                              onChange={(e) => setFactsAck(e.target.checked)}
                            />
                            <span>
                              Facts, rights, brand fit, and claims reviewed for
                              Rev {selectedPlanItem.revision}
                            </span>
                          </label>
                          <div className={styles.badgeRow}>
                            <button
                              type="button"
                              className="button primary"
                              disabled={
                                planBusy ||
                                !!recovery ||
                                planChanged ||
                                feedbackChanged ||
                                !selectedPlanItem.approvalReady ||
                                !factsAck
                              }
                              onClick={() => void handleApproveRevision()}
                            >
                              Approve revision
                            </button>
                          </div>

                          <label
                            htmlFor={planRejectInputId}
                            className={styles.planField}
                          >
                            Return-to-draft feedback
                            <textarea
                              id={planRejectInputId}
                              className={styles.planTextarea}
                              placeholder="Explain what needs revision before approval (min 3 characters)…"
                              value={rejectFeedback}
                              disabled={planBusy || !!recovery || planChanged}
                              onChange={(e) => {
                                const nextFeedback = e.target.value;
                                setRejectFeedback(nextFeedback);
                                onPendingChange(
                                  planChanged ||
                                    nextFeedback.length > 0 ||
                                    !!recovery ||
                                    planBusy,
                                );
                              }}
                            />
                          </label>
                          <div className={styles.badgeRow}>
                            <button
                              type="button"
                              className="button"
                              disabled={
                                planBusy ||
                                !!recovery ||
                                planChanged ||
                                rejectFeedback.trim().length < 3
                              }
                              onClick={() => void handleReturnToDraft()}
                            >
                              Return to draft
                            </button>
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {selectedPlanItem.status === "APPROVED" && (
                    <p className={styles.metaText}>
                      Approved at Rev {selectedPlanItem.revision}. Publication
                      intents, scheduling, and live dispatch stay in the Publish
                      workspace inside the editor.
                    </p>
                  )}

                  {selectedPlanItem.status === "ARCHIVED" && (
                    <p className={styles.metaText}>
                      Archived revisions cannot transition status from the
                      calendar.
                    </p>
                  )}
                </div>
              </div>
            </section>
          )}

          {!activeData.items.length ? (
            <div className="empty">
              <div className="empty-icon" aria-hidden="true">
                <CalendarDays size={23} />
              </div>
              <h3>No items in this window</h3>
              <p>
                {hasActiveFilters
                  ? "No planned or scheduled items matched the selected filters in this month grid."
                  : "Add a planned date or active schedule in a content draft to review its timing and readiness here."}
              </p>
            </div>
          ) : (
            <div className="content-table-wrap">
              <table
                className="content-table calendar-readiness-table"
                aria-label="Calendar items readiness"
              >
                <thead>
                  <tr>
                    <th scope="col">Content</th>
                    <th scope="col">Timing</th>
                    <th scope="col">Status</th>
                    <th scope="col">Checks &amp; intent</th>
                    <th scope="col">Readiness &amp; blockers</th>
                    <th scope="col">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {activeData.items.map((item) => (
                    <tr key={item.id} data-calendar-item-id={item.id}>
                      <td>
                        <div className="calendar-item-title-cell">
                          <button
                            type="button"
                            className="calendar-title-link"
                            onClick={() => void onOpenItem(item.id)}
                          >
                            {item.title}
                          </button>
                          <small>
                            {item.platform} · {item.format} · Rev{" "}
                            {item.revision}
                            {item.campaignName ? ` · ${item.campaignName}` : ""}
                          </small>
                        </div>
                      </td>
                      <td>
                        <div className="calendar-timing-cell">
                          <div>
                            <strong>Planned:</strong>{" "}
                            {formatCalendarTimestamp(item.plannedAt)}
                          </div>
                          <div>
                            <strong>Scheduled (Rev {item.revision}):</strong>{" "}
                            {formatCalendarTimestamp(item.scheduledFor)}
                          </div>
                          <small>
                            Schedule:{" "}
                            {formatScheduleStatusLabel(item.scheduleStatus)} ·{" "}
                            {
                              (
                                item.publicationEvidence ??
                                summarizeCalendarPublicationState(item)
                              ).label
                            }
                            {item.currentAttemptStatus
                              ? ` (${formatAttemptStatusLabel(item.currentAttemptStatus)})`
                              : ""}
                          </small>
                          {(item.historicalSchedules?.length ?? 0) > 0 && (
                            <small>
                              Historical schedule (superseded): Rev{" "}
                              {item.historicalSchedules![0]!.contentRevision} on{" "}
                              {formatCalendarUtcTimestamp(
                                item.historicalSchedules![0]!.dueAt,
                              )}{" "}
                              (
                              {formatScheduleStatusLabel(
                                item.historicalSchedules![0]!.scheduleStatus,
                              )}
                              )
                            </small>
                          )}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`status status-${item.status.toLowerCase()}`}
                        >
                          {formatCalendarStatusLabel(item.status)}
                        </span>
                      </td>
                      <td>
                        <ul className="calendar-checks-list">
                          <li>
                            Structural:{" "}
                            {item.structuralChecksPassed
                              ? "Passed"
                              : "Incomplete"}
                          </li>
                          <li>
                            Claims:{" "}
                            {formatClaimReviewStatusLabel(
                              item.claimReviewStatus,
                            )}
                            {item.detectedClaimCount > 0
                              ? ` (${item.detectedClaimCount})`
                              : ""}
                          </li>
                          <li>
                            Render:{" "}
                            {item.hasApprovedRenderForRevision
                              ? "Approved for revision"
                              : "Pending / none"}
                          </li>
                          <li>
                            Intent:{" "}
                            {item.hasPreparedIntent
                              ? "Prepared"
                              : "Not prepared"}
                          </li>
                        </ul>
                      </td>
                      <td>
                        <div className="calendar-readiness-cell">
                          <div className="button-row calendar-readiness-pills">
                            <span
                              className={`status ${item.approvalReady ? "status-approved" : "status-review"}`}
                            >
                              {item.approvalReady
                                ? "Approval ready"
                                : "Approval blocked"}
                            </span>
                            <span
                              className={`status ${item.publishReady ? "status-approved" : "status-failed"}`}
                            >
                              {item.publishReady
                                ? "Publish ready"
                                : "Publish blocked"}
                            </span>
                          </div>
                          {item.blockingReasons.length > 0 ? (
                            <ul className="calendar-blockers-list">
                              {item.blockingReasons.map((reason) => (
                                <li key={reason}>
                                  {formatBlockingReasonLabel(reason)}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="calendar-ready-note">
                              Ready with an active schedule target.
                            </p>
                          )}
                        </div>
                      </td>
                      <td>
                        <div
                          className={`calendar-row-action ${styles.rowActionGroup}`}
                        >
                          <button
                            type="button"
                            className="button"
                            aria-label={`Open ${item.title}`}
                            onClick={() => void onOpenItem(item.id)}
                          >
                            Open
                          </button>
                          {((item.status === "DRAFT" &&
                            ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(
                              role,
                            )) ||
                            (item.status === "REVIEW" &&
                              ["OWNER", "ADMIN", "EDITOR"].includes(role))) && (
                            <button
                              type="button"
                              className="button"
                              onClick={() => openEditorTarget(item)}
                            >
                              {item.status === "DRAFT"
                                ? "Plan date"
                                : "Review revision"}
                              <span className="sr-only"> {item.title}</span>
                            </button>
                          )}
                          {canPlan && (
                            <button
                              type="button"
                              className="button"
                              aria-label={`Plan or review ${item.title}`}
                              aria-expanded={selectedPlanItem?.id === item.id}
                              onClick={() => openPlanDrawer(item)}
                            >
                              Plan &amp; review
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {loadMoreError && (
            <div className="analytics-error-banner" role="alert">
              <div className="alert">{loadMoreError}</div>
              <button
                type="button"
                className="button"
                onClick={() => void handleLoadMore()}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Retry load more
              </button>
            </div>
          )}

          {snapshot?.needsRefresh ? (
            <div className="analytics-error-banner" role="alert">
              <div className="alert">
                Calendar changed. Refresh to load the latest items.
              </div>
              <button
                type="button"
                className="button"
                disabled={loading || planBusy}
                onClick={() => {
                  if (allowLeave()) setReloadNonce((n) => n + 1);
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Refresh calendar results
              </button>
            </div>
          ) : (
            activeData.nextCursor && (
              <div className="analytics-load-more">
                <button
                  type="button"
                  className="button"
                  disabled={loadingMore || loading}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? "Loading more…" : "Load more items"}
                </button>
              </div>
            )
          )}
        </section>
      )}
    </div>
  );
}
