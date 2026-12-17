"use client";

import { CalendarDays } from "lucide-react";
import {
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
  parseUtcDateKey,
  type CalendarDayEntry,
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
}: {
  dateKey: string;
  items: ContentCalendarItem[];
  hasActiveFilters: boolean;
  onOpenItem: (id: string) => void | Promise<void>;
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
        entries.map((entry) => {
          const { item } = entry;
          return (
            <article
              key={`${item.id}-${entry.kind}`}
              className={`${styles.agendaCard} ${getReadinessTierClass(item)}`}
              data-day-item-id={item.id}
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
                  <span
                    className={`status status-${item.status.toLowerCase()}`}
                  >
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
                <strong>{formatEntryTimingLabel(entry.kind)}:</strong>{" "}
                {item.scheduledFor
                  ? `Scheduled ${formatCalendarUtcTimestamp(item.scheduledFor)} (${formatCalendarTimestamp(item.scheduledFor)})`
                  : "No active schedule"}
                {item.plannedAt
                  ? ` · Planned ${formatCalendarUtcTimestamp(item.plannedAt)}`
                  : ""}
              </p>

              <p className={styles.metaText}>
                Claims: {formatClaimReviewStatusLabel(item.claimReviewStatus)} ·
                Schedule: {formatScheduleStatusLabel(item.scheduleStatus)} ·
                Intent: {item.hasPreparedIntent ? "Prepared" : "Not prepared"}
              </p>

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
              </div>
            </article>
          );
        })
      )}
    </div>
  );
}
