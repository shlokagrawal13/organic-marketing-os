"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  formatScheduleStatusLabel,
  type ContentCalendarResponse,
} from "./content-calendar-helpers";
import {
  DEFAULT_COMPARISON_TIMEZONE,
  SUPPORTED_COMPARISON_TIMEZONES,
  buildTimezoneComparisonOptions,
  formatInstantInTimeZone,
  isSupportedComparisonTimeZone,
  isValidIanaTimeZone,
  type FormattedZoneInstant,
  type SupportedComparisonTimeZone,
} from "./calendar-timezone-helpers";
import styles from "./calendar-timezone-panel.module.css";

function formatDayRollover(delta: number): string {
  if (delta === 0) return "Same day as UTC";
  if (delta > 0) return `Next day (+${delta}d vs UTC)`;
  return `Previous day (${delta}d vs UTC)`;
}

/**
 * Strictly read-only timezone comparison helper for loaded calendar items.
 * Never infers workspace timezone from locale or browser zone, never fetches
 * per item, and never triggers scheduling or publishing writes.
 */
export function CalendarTimezoneComparisonPanel({
  base,
  scopeKey,
  data,
  needsRefresh = false,
  workspaceTimezone,
}: {
  base: string;
  scopeKey: string;
  data: ContentCalendarResponse;
  needsRefresh?: boolean;
  workspaceTimezone?: string | null;
}) {
  const itemSelectId = useId();
  const zoneSelectId = useId();
  const headingId = useId();
  const summaryRef = useRef<HTMLElement | null>(null);

  const [open, setOpen] = useState(false);
  const [tracked, setTracked] = useState(() => ({
    base,
    scopeKey,
    resultVersion: data.resultVersion ?? "",
  }));
  const [selectedOptionKey, setSelectedOptionKey] = useState<string>("");
  const [comparisonZone, setComparisonZone] =
    useState<SupportedComparisonTimeZone>(DEFAULT_COMPARISON_TIMEZONE);

  const currentResultVersion = data.resultVersion ?? "";
  if (
    tracked.base !== base ||
    tracked.scopeKey !== scopeKey ||
    tracked.resultVersion !== currentResultVersion
  ) {
    setTracked({ base, scopeKey, resultVersion: currentResultVersion });
    setSelectedOptionKey("");
    if (tracked.base !== base) {
      setComparisonZone(DEFAULT_COMPARISON_TIMEZONE);
    }
  }

  const effectiveSelectedKey =
    tracked.base === base &&
    tracked.scopeKey === scopeKey &&
    tracked.resultVersion === currentResultVersion
      ? selectedOptionKey
      : "";

  const built = useMemo(
    () => buildTimezoneComparisonOptions(data.items),
    [data.items],
  );
  const allOptions = useMemo(
    () => [...built.scheduledOptions, ...built.plannedOptions],
    [built.scheduledOptions, built.plannedOptions],
  );

  const selectedOption =
    allOptions.find((opt) => opt.optionKey === effectiveSelectedKey) ??
    built.scheduledOptions[0] ??
    built.plannedOptions[0] ??
    null;

  const browserZone = useMemo(() => {
    try {
      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return isValidIanaTimeZone(resolved) ? resolved : null;
    } catch {
      return null;
    }
  }, []);

  const authoritativeWorkspaceZone =
    workspaceTimezone && isValidIanaTimeZone(workspaceTimezone)
      ? workspaceTimezone.trim()
      : null;

  const partialPage =
    data.nextCursor !== null || data.items.length < data.summary.totalInWindow;

  const utcFormatted = selectedOption
    ? formatInstantInTimeZone(selectedOption.dueAt, "UTC")
    : null;
  const browserFormatted =
    selectedOption && browserZone
      ? formatInstantInTimeZone(selectedOption.dueAt, browserZone, {
          allowAnyValidIana: true,
        })
      : null;
  const selectedZoneFormatted = selectedOption
    ? formatInstantInTimeZone(selectedOption.dueAt, comparisonZone)
    : null;
  const workspaceFormatted =
    selectedOption && authoritativeWorkspaceZone
      ? formatInstantInTimeZone(
          selectedOption.dueAt,
          authoritativeWorkspaceZone,
          { allowAnyValidIana: true },
        )
      : null;

  function renderCard(
    label: string,
    formatted: FormattedZoneInstant | null,
    unavailableMessage: string,
  ) {
    return (
      <article className={styles.card} aria-label={label}>
        <h4 className={styles.cardLabel}>{label}</h4>
        {formatted ? (
          <>
            <div className={styles.cardValue}>
              {formatted.date} · {formatted.time}
            </div>
            <div className={styles.cardSub}>
              {formatted.weekday} · {formatted.timeZone} ·{" "}
              <strong>{formatted.offset}</strong>
            </div>
            <div className={styles.meta}>
              {formatDayRollover(formatted.dayDeltaFromUtc)}
            </div>
            {formatted.isRepeatedWallTime && (
              <div className={styles.notice}>
                Repeated local time during DST fallback — distinguished by
                offset ({formatted.offset}).
              </div>
            )}
          </>
        ) : (
          <p className={styles.meta}>{unavailableMessage}</p>
        )}
      </article>
    );
  }

  return (
    <details
      className={styles.panel}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary ref={summaryRef} className={styles.summary}>
        Compare scheduled times across timezones (
        {built.scheduledOptions.length} scheduled loaded)
      </summary>
      {open && (
        <div className={styles.body} role="region" aria-labelledby={headingId}>
          <span id={headingId} className="sr-only">
            Calendar timezone comparison
          </span>
          <p className={styles.meta}>
            Read-only converter for loaded current-revision schedules and
            planned dates. Does not fetch additional pages, infer workspace
            timezone from browser locale, or modify schedules.
          </p>

          {needsRefresh && (
            <p className={styles.notice} role="status">
              Calendar data needs refresh — timezone readouts are hidden until
              fresh results load.
            </p>
          )}

          {!needsRefresh && (partialPage || built.skippedInvalidCount > 0) && (
            <p className={styles.notice} role="status">
              {partialPage
                ? `Loaded items only: showing ${data.items.length} of ${data.summary.totalInWindow} matching items in this window.`
                : ""}
              {built.skippedInvalidCount > 0
                ? ` Skipped ${built.skippedInvalidCount} malformed or invalid timestamp record(s).`
                : ""}
            </p>
          )}

          {!needsRefresh && allOptions.length === 0 ? (
            <p className={styles.meta}>
              No valid loaded scheduled or planned timestamps are available in
              this view.
            </p>
          ) : !needsRefresh && selectedOption ? (
            <>
              <div className={styles.controls}>
                <div className={styles.field}>
                  <label htmlFor={itemSelectId}>
                    Loaded item &amp; schedule
                  </label>
                  <select
                    id={itemSelectId}
                    value={selectedOption.optionKey}
                    onChange={(e) => setSelectedOptionKey(e.target.value)}
                  >
                    {built.scheduledOptions.length > 0 && (
                      <optgroup label="Current-revision scheduled due instants">
                        {built.scheduledOptions.map((opt) => (
                          <option key={opt.optionKey} value={opt.optionKey}>
                            {opt.title} ({opt.platform}, Rev {opt.revision},{" "}
                            {formatScheduleStatusLabel(opt.scheduleStatus)}) —{" "}
                            {opt.dueAt}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {built.plannedOptions.length > 0 && (
                      <optgroup label="Planned dates (not scheduled publish times)">
                        {built.plannedOptions.map((opt) => (
                          <option key={opt.optionKey} value={opt.optionKey}>
                            {opt.title} ({opt.platform}, Rev {opt.revision}{" "}
                            planned) — {opt.dueAt}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div className={styles.field}>
                  <label htmlFor={zoneSelectId}>Comparison timezone</label>
                  <select
                    id={zoneSelectId}
                    value={comparisonZone}
                    onChange={(e) => {
                      if (isSupportedComparisonTimeZone(e.target.value)) {
                        setComparisonZone(e.target.value);
                      }
                    }}
                  >
                    {SUPPORTED_COMPARISON_TIMEZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={styles.notice} role="status">
                {selectedOption.kind === "scheduled" ? (
                  <>
                    <strong>
                      Scheduled due instant (Rev {selectedOption.revision}):
                    </strong>{" "}
                    {selectedOption.title} · {selectedOption.platform} ·{" "}
                    {formatScheduleStatusLabel(selectedOption.scheduleStatus)}
                  </>
                ) : (
                  <>
                    <strong>
                      Planned date (not a scheduled publish time):
                    </strong>{" "}
                    {selectedOption.title} · {selectedOption.platform} · Rev{" "}
                    {selectedOption.revision}
                  </>
                )}
              </div>

              <div className={styles.cardGrid}>
                {renderCard("UTC", utcFormatted, "Timestamp unavailable.")}
                {renderCard(
                  "Browser local time",
                  browserFormatted,
                  "Browser timezone could not be resolved.",
                )}
                {renderCard(
                  "Selected comparison timezone",
                  selectedZoneFormatted,
                  "Selected timezone is not supported.",
                )}
                {renderCard(
                  "Workspace timezone",
                  workspaceFormatted,
                  "Unavailable — not provided by this view",
                )}
              </div>
            </>
          ) : null}

          <div className={styles.footerRow}>
            <button
              type="button"
              className="button"
              onClick={() => {
                setOpen(false);
                requestAnimationFrame(() => {
                  summaryRef.current?.focus();
                });
              }}
            >
              Close comparison
            </button>
          </div>
        </div>
      )}
    </details>
  );
}
