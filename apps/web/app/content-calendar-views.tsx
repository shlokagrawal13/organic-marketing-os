"use client";

import { CalendarDays } from "lucide-react";
import {
  formatAttemptStatusLabel,
  formatBlockingReasonLabel,
  formatCalendarButtonAriaLabel,
  formatCalendarStatusLabel,
  formatCalendarTimestamp,
  formatCalendarUtcTime,
  formatCalendarUtcTimestamp,
  formatClaimReviewStatusLabel,
  formatScheduleStatusLabel,
  formatUtcDateHeading,
  getUtcDayCalendarEntries,
  groupCalendarItemsByCampaign,
  groupCalendarItemsByFormat,
  groupCalendarItemsByPlatform,
  parseUtcDateKey,
  summarizeCalendarPublicationState,
  type CalendarDayEntry,
  type ContentCalendarGroupSummary,
  type ContentCalendarItem,
} from "./content-calendar-helpers";
import styles from "./content-calendar-panel.module.css";

function getReadinessTierClass(item: ContentCalendarItem): string {
  if (item.publishReady) return styles.agendaCardReady;
  if (item.approvalReady) return styles.agendaCardApproval;
  return styles.agendaCardBlocked;
}

function getWeekEntryTierClass(item: ContentCalendarItem): string {
  if (item.publishReady) return styles.weekEntryButtonReady;
  if (item.approvalReady) return styles.weekEntryButtonApproval;
  return styles.weekEntryButtonBlocked;
}

function formatEntryTimingLabel(kind: CalendarDayEntry["kind"]): string {
  if (kind === "both") return "Planned & scheduled";
  if (kind === "scheduled") return "Scheduled";
  return "Planned";
}

function GroupSummaryBadges({
  summary,
}: {
  summary: ContentCalendarGroupSummary;
}) {
  return (
    <div className={styles.badgeRow}>
      <span className="pill">{summary.total} items</span>
      <span className="pill">
        {summary.scheduledCurrentCount} current scheduled
      </span>
      <span className="pill">{summary.publishReadyCount} publish ready</span>
      <span className="pill">{summary.blockedCount} blocked</span>
      {summary.historicalOnlyCount > 0 && (
        <span className="pill">
          {summary.historicalOnlyCount} historical-only schedule
        </span>
      )}
    </div>
  );
}

export function CalendarReadOnlyItemCard({
  item,
  timingLabel,
  onOpenItem,
  canPlan = false,
  activePlanItemId = null,
  onSelectPlanItem,
  dataAttribute,
}: {
  item: ContentCalendarItem;
  timingLabel?: string;
  onOpenItem: (id: string) => void | Promise<void>;
  canPlan?: boolean;
  activePlanItemId?: string | null;
  onSelectPlanItem?: (item: ContentCalendarItem) => void;
  dataAttribute?: Record<string, string>;
}) {
  const evidence =
    item.publicationEvidence ?? summarizeCalendarPublicationState(item);
  const currentSchedules = item.currentSchedules ?? [];
  const historicalSchedules = item.historicalSchedules ?? [];

  return (
    <article
      className={`${styles.agendaCard} ${getReadinessTierClass(item)}`}
      {...(dataAttribute ?? {})}
    >
      <div className={styles.agendaHeader}>
        <div>
          <h3 className={styles.agendaTitle}>{item.title}</h3>
          <p className={styles.metaText}>
            {item.platform} · {item.format} · Rev {item.revision}
            {item.campaignName ? ` · ${item.campaignName}` : ""}
          </p>
        </div>
        <div className={styles.badgeRow}>
          <span className={`status status-${item.status.toLowerCase()}`}>
            {formatCalendarStatusLabel(item.status)}
          </span>
          <span
            className={`status ${item.publishReady ? "status-approved" : "status-review"}`}
          >
            {item.publishReady
              ? "Publish ready"
              : item.approvalReady
                ? "Approval ready"
                : "Blocked"}
          </span>
        </div>
      </div>

      <p className={styles.metaText}>
        {timingLabel ? <strong>{timingLabel}: </strong> : null}
        {item.scheduledFor
          ? `Scheduled (Rev ${item.revision}): ${formatCalendarUtcTimestamp(item.scheduledFor)} (${formatCalendarTimestamp(item.scheduledFor)}) · ${formatScheduleStatusLabel(item.scheduleStatus)}`
          : `No active Rev ${item.revision} schedule`}
        {item.plannedAt
          ? ` · Planned: ${formatCalendarUtcTimestamp(item.plannedAt)}`
          : ""}
      </p>

      {currentSchedules.length > 1 && (
        <p className={styles.metaText}>
          Current revision has {currentSchedules.length} schedules in window:{" "}
          {currentSchedules
            .map(
              (sched) =>
                `${formatCalendarUtcTimestamp(sched.dueAt)} (${formatScheduleStatusLabel(sched.scheduleStatus)})`,
            )
            .join(", ")}
        </p>
      )}

      <p className={styles.evidenceNote}>
        <strong>Current evidence (Rev {item.revision}):</strong>{" "}
        {evidence.label}
        {item.currentAttemptStatus
          ? ` · Attempt: ${formatAttemptStatusLabel(item.currentAttemptStatus)}`
          : ""}
      </p>

      <p className={styles.metaText}>
        Claims: {formatClaimReviewStatusLabel(item.claimReviewStatus)} · Render:{" "}
        {item.hasApprovedRenderForRevision
          ? "Approved for revision"
          : "Pending / none"}{" "}
        · Intent: {item.hasPreparedIntent ? "Prepared" : "Not prepared"}
      </p>

      {historicalSchedules.length > 0 && (
        <div className={styles.historicalBox}>
          <strong>
            Historical schedules (prior revisions — superseded by Rev{" "}
            {item.revision}, does not schedule or confirm current revision):
          </strong>
          <ul className={styles.historicalList}>
            {historicalSchedules.map((hist, idx) => (
              <li key={`${hist.contentRevision}-${hist.dueAt}-${idx}`}>
                Rev {hist.contentRevision}:{" "}
                {formatCalendarUtcTimestamp(hist.dueAt)} · Schedule{" "}
                {formatScheduleStatusLabel(hist.scheduleStatus)} · Attempt{" "}
                {formatAttemptStatusLabel(hist.attemptStatus)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {item.blockingReasons.length > 0 && (
        <ul className={styles.blockerList}>
          {item.blockingReasons.map((reason) => (
            <li key={reason}>{formatBlockingReasonLabel(reason)}</li>
          ))}
        </ul>
      )}

      <div className={styles.badgeRow}>
        <button
          type="button"
          className="button"
          aria-label={`Inspect ${item.title} in editor`}
          onClick={() => void onOpenItem(item.id)}
        >
          Open draft
        </button>
        {canPlan && onSelectPlanItem && (
          <button
            type="button"
            className="button"
            aria-label={`Plan or review ${item.title}`}
            aria-expanded={activePlanItemId === item.id}
            onClick={() => onSelectPlanItem(item)}
          >
            Plan &amp; review
          </button>
        )}
      </div>
    </article>
  );
}

export function WeeklyCalendarView({
  dateKeys,
  selectedDate,
  todayKey,
  items,
  onSelectDate,
  onOpenDay,
  onOpenItem,
}: {
  dateKeys: string[];
  selectedDate: string;
  todayKey: string;
  items: ContentCalendarItem[];
  onSelectDate: (dateKey: string) => void;
  onOpenDay: (dateKey: string) => void;
  onOpenItem: (id: string) => void | Promise<void>;
}) {
  return (
    <div
      className={styles.weekScroll}
      role="region"
      aria-label="Weekly calendar view"
    >
      <div className={styles.weekGrid}>
        {dateKeys.map((dateKey) => {
          const dayDate = parseUtcDateKey(dateKey) ?? new Date();
          const entries = getUtcDayCalendarEntries(items, dateKey);
          const isSelected = dateKey === selectedDate;
          const isToday = dateKey === todayKey;
          const dayTitle = formatUtcDateHeading(dateKey, {
            weekday: "short",
            month: "short",
            day: "numeric",
          });

          return (
            <div
              key={dateKey}
              data-utc-date={dateKey}
              className={`${styles.weekDayColumn} ${isSelected ? styles.weekDaySelected : ""} ${isToday ? styles.weekDayToday : ""}`}
            >
              <div className={styles.weekDayHeader}>
                <button
                  type="button"
                  className={styles.weekDayButton}
                  aria-pressed={isSelected}
                  aria-label={`Select ${formatUtcDateHeading(dateKey)} (UTC)`}
                  onClick={() => onSelectDate(dateKey)}
                >
                  {dayTitle}
                </button>
                <button
                  type="button"
                  className={styles.weekDayAction}
                  aria-label={`Open day view for ${dateKey}`}
                  onClick={() => onOpenDay(dateKey)}
                >
                  Day
                </button>
              </div>
              <div className={styles.dayCountMeta}>
                {dateKey} UTC · {entries.length}{" "}
                {entries.length === 1 ? "item" : "items"}
              </div>
              {entries.length === 0 ? (
                <p className={styles.emptyInline}>No entries on {dateKey}</p>
              ) : (
                entries.map((entry) => {
                  const relevantTimestamp =
                    entry.kind === "planned"
                      ? entry.item.plannedAt
                      : (entry.item.scheduledFor ?? entry.item.plannedAt);
                  return (
                    <button
                      key={`${entry.item.id}-${entry.kind}`}
                      type="button"
                      className={`${styles.weekEntryButton} ${getWeekEntryTierClass(entry.item)}`}
                      aria-label={formatCalendarButtonAriaLabel(dayDate, entry)}
                      onClick={() => void onOpenItem(entry.item.id)}
                    >
                      <span className={styles.weekEntryPlatform}>
                        {entry.item.platform} · {entry.item.format}
                      </span>
                      <span className={styles.weekEntryTitle}>
                        {entry.item.title}
                      </span>
                      <span className={styles.weekEntryTime}>
                        {formatCalendarUtcTime(relevantTimestamp)} ·{" "}
                        {formatEntryTimingLabel(entry.kind)}
                      </span>
                      <span className={styles.weekEntryTime}>
                        {entry.item.publishReady
                          ? "Publish ready"
                          : entry.item.approvalReady
                            ? "Approval ready"
                            : formatCalendarStatusLabel(entry.item.status)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DailyCalendarView({
  dateKey,
  items,
  hasActiveFilters,
  onOpenItem,
  canPlan = false,
  activePlanItemId = null,
  onSelectPlanItem,
}: {
  dateKey: string;
  items: ContentCalendarItem[];
  hasActiveFilters: boolean;
  onOpenItem: (id: string) => void | Promise<void>;
  canPlan?: boolean;
  activePlanItemId?: string | null;
  onSelectPlanItem?: (item: ContentCalendarItem) => void;
}) {
  const entries = getUtcDayCalendarEntries(items, dateKey);

  return (
    <div
      className={styles.dayList}
      role="region"
      aria-label="Daily calendar view"
      data-utc-date={dateKey}
    >
      {entries.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <CalendarDays size={23} />
          </div>
          <h3>No entries on {dateKey} (UTC)</h3>
          <p>
            {hasActiveFilters
              ? "No planned or scheduled items matched the selected filters on this UTC date."
              : "No planned dates or active current-revision schedules fall inside this UTC day boundary."}
          </p>
        </div>
      ) : (
        entries.map((entry) => (
          <CalendarReadOnlyItemCard
            key={`${entry.item.id}-${entry.kind}`}
            item={entry.item}
            timingLabel={formatEntryTimingLabel(entry.kind)}
            onOpenItem={onOpenItem}
            canPlan={canPlan}
            activePlanItemId={activePlanItemId}
            onSelectPlanItem={onSelectPlanItem}
            dataAttribute={{ "data-day-item-id": entry.item.id }}
          />
        ))
      )}
    </div>
  );
}

export function PlatformCalendarView({
  items,
  hasActiveFilters,
  onOpenItem,
  canPlan = false,
  activePlanItemId = null,
  onSelectPlanItem,
}: {
  items: ContentCalendarItem[];
  hasActiveFilters: boolean;
  onOpenItem: (id: string) => void | Promise<void>;
  canPlan?: boolean;
  activePlanItemId?: string | null;
  onSelectPlanItem?: (item: ContentCalendarItem) => void;
}) {
  const groups = groupCalendarItemsByPlatform(items);

  return (
    <div
      className={styles.groupStack}
      role="region"
      aria-label="Read-only platform calendar view"
    >
      <p className={styles.metaText}>
        Read-only breakdown by platform across the active calendar window.
        Missing schedule or attempt records never infer a published or failed
        outcome.
      </p>
      {groups.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <CalendarDays size={23} />
          </div>
          <h3>No platform items in this window</h3>
          <p>
            {hasActiveFilters
              ? "No items matched the selected filters across platforms in this window."
              : "Add a planned date or active schedule to inspect platform readiness here."}
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.platform}
            className={styles.groupCard}
            aria-label={`${group.platform} schedule and readiness`}
          >
            <div className={styles.groupHeader}>
              <h3 className={styles.groupTitle}>{group.platform}</h3>
              <GroupSummaryBadges summary={group.summary} />
            </div>
            <div className={styles.dayList}>
              {group.items.map((item) => (
                <CalendarReadOnlyItemCard
                  key={item.id}
                  item={item}
                  onOpenItem={onOpenItem}
                  canPlan={canPlan}
                  activePlanItemId={activePlanItemId}
                  onSelectPlanItem={onSelectPlanItem}
                  dataAttribute={{ "data-platform-item-id": item.id }}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

export function CampaignCalendarView({
  items,
  campaigns,
  hasActiveFilters,
  onOpenItem,
  canPlan = false,
  activePlanItemId = null,
  onSelectPlanItem,
}: {
  items: ContentCalendarItem[];
  campaigns: Array<{ id: string; name: string }>;
  hasActiveFilters: boolean;
  onOpenItem: (id: string) => void | Promise<void>;
  canPlan?: boolean;
  activePlanItemId?: string | null;
  onSelectPlanItem?: (item: ContentCalendarItem) => void;
}) {
  const groups = groupCalendarItemsByCampaign(items, campaigns);

  return (
    <div
      className={styles.groupStack}
      role="region"
      aria-label="Read-only campaign calendar view"
    >
      <p className={styles.metaText}>
        Read-only breakdown by campaign across the active calendar window.
        Historical schedules are separated from current-revision evidence, and
        absent records never infer published or failed outcomes.
      </p>
      {groups.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <CalendarDays size={23} />
          </div>
          <h3>No campaign items in this window</h3>
          <p>
            {hasActiveFilters
              ? "No campaign items matched the selected filters in this window."
              : "Add a planned date or active schedule to inspect campaign readiness here."}
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.key}
            className={styles.groupCard}
            aria-label={`${group.campaignName} schedule and readiness`}
          >
            <div className={styles.groupHeader}>
              <h3 className={styles.groupTitle}>{group.campaignName}</h3>
              <GroupSummaryBadges summary={group.summary} />
            </div>
            <div className={styles.dayList}>
              {group.items.map((item) => (
                <CalendarReadOnlyItemCard
                  key={item.id}
                  item={item}
                  onOpenItem={onOpenItem}
                  canPlan={canPlan}
                  activePlanItemId={activePlanItemId}
                  onSelectPlanItem={onSelectPlanItem}
                  dataAttribute={{ "data-campaign-item-id": item.id }}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

export function FormatCalendarView({
  items,
  hasActiveFilters,
  onOpenItem,
  canPlan = false,
  activePlanItemId = null,
  onSelectPlanItem,
}: {
  items: ContentCalendarItem[];
  hasActiveFilters: boolean;
  onOpenItem: (id: string) => void | Promise<void>;
  canPlan?: boolean;
  activePlanItemId?: string | null;
  onSelectPlanItem?: (item: ContentCalendarItem) => void;
}) {
  const groups = groupCalendarItemsByFormat(items);

  return (
    <div
      className={styles.groupStack}
      role="region"
      aria-label="Content type calendar view"
    >
      <p className={styles.metaText}>
        Breakdown by content format (Text, Image, Carousel, Video) across the
        active calendar window. Historical schedules stay separate from current
        evidence, and absent records never infer published or failed outcomes.
      </p>
      {groups.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden="true">
            <CalendarDays size={23} />
          </div>
          <h3>No content types in this window</h3>
          <p>
            {hasActiveFilters
              ? "No items matched the selected filters across content types in this window."
              : "Add a planned date or active schedule to inspect content types here."}
          </p>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.format}
            className={styles.groupCard}
            data-format-group={group.format}
            aria-label={`${group.format} content type readiness`}
          >
            <div className={styles.groupHeader}>
              <h3 className={styles.groupTitle}>{group.format}</h3>
              <GroupSummaryBadges summary={group.summary} />
            </div>
            <div className={styles.dayList}>
              {group.items.map((item) => (
                <CalendarReadOnlyItemCard
                  key={item.id}
                  item={item}
                  onOpenItem={onOpenItem}
                  canPlan={canPlan}
                  activePlanItemId={activePlanItemId}
                  onSelectPlanItem={onSelectPlanItem}
                  dataAttribute={{ "data-format-item-id": item.id }}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
