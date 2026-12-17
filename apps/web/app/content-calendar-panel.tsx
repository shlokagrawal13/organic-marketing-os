"use client";

import {
  useCallback,
  useEffect,
  useId,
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
  localDateKey,
  mergeCalendarPages,
  normalizeMonthAnchor,
  parseUtcDateKey,
  shiftMonth,
  shiftUtcDateKey,
  summarizeCalendarPublicationState,
  summarizeReadinessCounts,
  utcDateKey,
  utcDateKeyToMonthAnchor,
  type ContentCalendarApprovalFilter,
  type ContentCalendarFilters,
  type ContentCalendarItem,
  type ContentCalendarFormat,
  type ContentCalendarPlatform,
  type ContentCalendarReadinessFilter,
  type ContentCalendarResponse,
  type ContentCalendarStatus,
  type ContentCalendarViewMode,
} from "./content-calendar-helpers";
import {
  CampaignCalendarView,
  DailyCalendarView,
  PlatformCalendarView,
  WeeklyCalendarView,
} from "./content-calendar-views";
import styles from "./content-calendar-panel.module.css";

export interface ContentCalendarCampaignOption {
  id: string;
  name: string;
  status?: string;
}

export interface CalendarEditorTarget {
  item: Pick<ContentCalendarItem, "id" | "revision" | "status">;
  signal: AbortSignal;
}

export interface ContentCalendarPanelProps {
  onEditItem: (target: CalendarEditorTarget) => void;
  base: string;
  role: string;
  campaigns: ContentCalendarCampaignOption[];
  onOpenItem: (id: string) => void | Promise<void>;
  month?: Date;
  onMonthChange?: (month: Date) => void;
}

interface CalendarSnapshot {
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
  campaigns,
  onOpenItem,
  onEditItem,
  month: controlledMonth,
  onMonthChange,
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

  const [viewMode, setViewMode] = useState<ContentCalendarViewMode>("month");
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    alignSelectedDateForMonth(
      normalizeMonthAnchor(controlledMonth ?? new Date()),
      utcDateKey(new Date()),
      utcDateKey(new Date()),
    ),
  );
  const [filters, setFilters] = useState<ContentCalendarFilters>(EMPTY_FILTERS);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<CalendarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [announcement, setAnnouncement] = useState("");

  const previousBase = useRef(base);
  const fetchGeneration = useRef(0);
  const fetchController = useRef<AbortController | null>(null);
  const loadMoreController = useRef<AbortController | null>(null);

  const statusFilterId = useId();
  const platformFilterId = useId();
  const formatFilterId = useId();
  const approvalFilterId = useId();
  const readinessFilterId = useId();
  const campaignFilterId = useId();
  const datePickerId = useId();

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
    editorRequest.current?.abort();
    const request = new AbortController();
    editorRequest.current = request;
    onEditItem({ item, signal: request.signal });
  }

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
    setSnapshot(null);
    setError("");
    setFilters(EMPTY_FILTERS);
    const resetMonth = normalizeMonthAnchor(new Date());
    setMonth(resetMonth);
    setSelectedDate(
      alignSelectedDateForMonth(resetMonth, todayUtcKey, todayUtcKey),
    );
    setAnnouncement("");
  }, [base, cancelAllInFlight, setMonth, todayUtcKey]);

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
    };
  }, [cancelAllInFlight]);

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
            <span className="pill">Read-only readiness</span>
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
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={styles.viewTabButton}
                aria-pressed={viewMode === mode}
                onClick={() => setViewMode(mode)}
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
                if (parseUtcDateKey(e.target.value)) {
                  selectDateAndSyncMonth(e.target.value);
                }
              }}
            />
          </label>
        </div>

        <p className="field-help calendar-boundary-note">
          Planned dates and schedule targets shown here are read-only and do not
          trigger publishing. Open any item to edit copy, claims, renders, or
          publication intent.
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
                setFilters((prev) => ({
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
                setFilters((prev) => ({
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
                setFilters((prev) => ({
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
                setFilters((prev) => ({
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
                setFilters((prev) => ({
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
              value={filters.campaignId}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  campaignId: e.target.value,
                }))
              }
            >
              <option value="">All campaigns</option>
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
            </select>
          </label>

          <div className="button-row calendar-filter-actions">
            <button
              type="button"
              className="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Refresh
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                className="button"
                onClick={() => setFilters(EMPTY_FILTERS)}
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
                  onClick={() => setFilters(EMPTY_FILTERS)}
                >
                  Reset filters
                </button>
              )}
              <button
                type="button"
                className="button"
                onClick={() => setReloadNonce((n) => n + 1)}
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
                onSelectDate={selectDateAndSyncMonth}
                onOpenDay={(dateKey) => {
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
              />
            )}

            {viewMode === "platform" && (
              <PlatformCalendarView
                items={activeData.items}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
              />
            )}

            {viewMode === "campaign" && (
              <CampaignCalendarView
                items={activeData.items}
                campaigns={campaigns}
                hasActiveFilters={hasActiveFilters}
                onOpenItem={onOpenItem}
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
                          className="calendar-row-action"
                          style={{ flexWrap: "wrap", gap: "0.5rem" }}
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

          {activeData.nextCursor && (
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
          )}
        </section>
      )}
    </div>
  );
}
