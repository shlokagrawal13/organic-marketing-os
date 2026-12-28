"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  formatCalendarStatusLabel,
  formatScheduleStatusLabel,
  type ContentCalendarFilters,
  type ContentCalendarResponse,
} from "./content-calendar-helpers";
import {
  analyzeCalendarScheduleOverlaps,
  formatOverlapLocalInstant,
  formatOverlapUtcInstant,
} from "./calendar-schedule-overlap-helpers";
import styles from "./calendar-schedule-overlap-panel.module.css";

/**
 * Optional, strictly read-only "Same-time posts" planning hint inside Calendar.
 * Inspects validated current-revision active schedule evidence on the loaded
 * snapshot only — never infers account sharing, never blocks scheduling, and
 * issues zero network requests or writes.
 */
export function CalendarScheduleOverlapPanel({
  base,
  scopeKey,
  data,
  needsRefresh = false,
  appliedFilters,
  displayTimeZone,
  onOpenItem,
}: {
  base: string;
  scopeKey: string;
  data: ContentCalendarResponse;
  needsRefresh?: boolean;
  appliedFilters: ContentCalendarFilters;
  displayTimeZone: string;
  onOpenItem: (id: string) => void | Promise<void>;
}) {
  const platformSelectId = useId();
  const platformSelectRef = useRef<HTMLSelectElement>(null);
  const groupHeadingRefs = useRef<Map<string, HTMLHeadingElement | null>>(
    new Map(),
  );

  // React-documented synchronous derived-state reset so changing workspace,
  // window, role, or calendar filters clears stale selection cleanly.
  const [tracked, setTracked] = useState(() => ({ base, scopeKey }));
  const [platformFilter, setPlatformFilter] = useState("");
  const [activeGroupIndex, setActiveGroupIndex] = useState(-1);

  if (tracked.base !== base) {
    setTracked({ base, scopeKey });
    setPlatformFilter("");
    setActiveGroupIndex(-1);
  } else if (tracked.scopeKey !== scopeKey) {
    setTracked({ base, scopeKey });
    setActiveGroupIndex(-1);
  }

  const effectivePlatformFilter = tracked.base === base ? platformFilter : "";
  const effectiveActiveIndex =
    tracked.scopeKey === scopeKey ? activeGroupIndex : -1;

  const report = useMemo(
    () =>
      analyzeCalendarScheduleOverlaps(data, {
        needsRefresh,
        appliedFilters,
      }),
    [data, needsRefresh, appliedFilters],
  );

  const visiblePlatformFilter =
    effectivePlatformFilter &&
    report.availablePlatforms.includes(effectivePlatformFilter)
      ? effectivePlatformFilter
      : "";

  const filteredGroups = useMemo(() => {
    if (!visiblePlatformFilter) return report.groups;
    return report.groups.filter(
      (group) => group.platform === visiblePlatformFilter,
    );
  }, [report.groups, visiblePlatformFilter]);

  const filteredDistinctPostCount = useMemo(() => {
    if (!visiblePlatformFilter) return report.distinctAffectedPostCount;
    const ids = new Set<string>();
    for (const group of filteredGroups) {
      for (const post of group.posts) ids.add(post.id);
    }
    return ids.size;
  }, [filteredGroups, report.distinctAffectedPostCount, visiblePlatformFilter]);

  const activeGroup =
    effectiveActiveIndex >= 0 && effectiveActiveIndex < filteredGroups.length
      ? filteredGroups[effectiveActiveIndex]
      : null;

  function stepGroup(direction: 1 | -1) {
    if (filteredGroups.length === 0) return;
    const nextIndex =
      effectiveActiveIndex < 0 || effectiveActiveIndex >= filteredGroups.length
        ? direction === 1
          ? 0
          : filteredGroups.length - 1
        : (effectiveActiveIndex + direction + filteredGroups.length) %
          filteredGroups.length;
    setActiveGroupIndex(nextIndex);
    const target = filteredGroups[nextIndex];
    if (target) {
      requestAnimationFrame(() => {
        groupHeadingRefs.current.get(target.key)?.focus();
      });
    }
  }

  function handleReset() {
    setPlatformFilter("");
    setActiveGroupIndex(-1);
    requestAnimationFrame(() => {
      platformSelectRef.current?.focus();
    });
  }

  const summarySuffix =
    report.coverageStatus === "unknown"
      ? "coverage unknown"
      : report.coverageStatus === "partial"
        ? `${report.groups.length} group${report.groups.length === 1 ? "" : "s"} · loaded items only`
        : `${report.groups.length} group${report.groups.length === 1 ? "" : "s"} · ${report.distinctAffectedPostCount} post${report.distinctAffectedPostCount === 1 ? "" : "s"}`;

  return (
    <details
      className={styles.panel}
      data-overlap-coverage={report.coverageStatus}
    >
      <summary className={styles.summary}>
        Same-time posts ({summarySuffix})
      </summary>
      <div className={styles.body}>
        <p className={styles.meta}>
          Read-only planning hint — highlights distinct posts with active
          current-revision schedules on the same platform at the exact same
          instant (UTC normalized; display timezone: {displayTimeZone}). This
          does not verify whether posts share an account, never blocks
          scheduling, and triggers no writes.
        </p>

        <p className={styles.coverageBanner}>
          {report.coverageStatus === "unknown" ? (
            "Coverage unknown — calendar results need refresh or window timestamps are unavailable. Zero overlaps cannot be confirmed."
          ) : report.coverageStatus === "partial" ? (
            <>
              <strong>Loaded items only (incomplete coverage):</strong> checked{" "}
              {report.loadedItemCount} of {report.totalInWindow} matching items
              in this window.
              {report.truncatedScheduleItemCount > 0 &&
                ` ${report.truncatedScheduleItemCount} item(s) have more than 10 current schedules in window (truncated).`}
              {(report.malformedItemCount > 0 ||
                report.malformedEvidenceCount > 0) &&
                ` ${report.malformedItemCount + report.malformedEvidenceCount} item/evidence record(s) skipped due to missing or invalid fields.`}{" "}
              Unseen pages or incomplete evidence may contain additional
              same-time posts.
            </>
          ) : (
            <>
              Complete window coverage: checked {report.loadedItemCount} of{" "}
              {report.totalInWindow} matching items ({report.eligiblePostCount}{" "}
              eligible active scheduled post
              {report.eligiblePostCount === 1 ? "" : "s"}). Historical,
              canceled, failed, completed, archived, and planned-only entries
              are excluded.
            </>
          )}
        </p>

        {report.coverageStatus !== "unknown" && (
          <>
            <p className={styles.meta}>
              {filteredGroups.length === 0
                ? report.coverageStatus === "complete"
                  ? "0 same-time post groups found across all matching items in this window."
                  : "0 same-time post groups found among loaded items only (unseen pages or skipped records not checked)."
                : `Showing ${filteredGroups.length} group${filteredGroups.length === 1 ? "" : "s"} affecting ${filteredDistinctPostCount} distinct post${filteredDistinctPostCount === 1 ? "" : "s"}${visiblePlatformFilter ? ` on ${visiblePlatformFilter}` : ""}.`}
            </p>

            {report.groups.length > 0 && (
              <div className={styles.toolbar}>
                <label
                  htmlFor={platformSelectId}
                  className={styles.filterField}
                >
                  Filter same-time platform
                  <select
                    ref={platformSelectRef}
                    id={platformSelectId}
                    value={visiblePlatformFilter}
                    onChange={(event) => {
                      setPlatformFilter(event.target.value);
                      setActiveGroupIndex(-1);
                    }}
                  >
                    <option value="">
                      All overlapping platforms (
                      {report.availablePlatforms.length})
                    </option>
                    {report.availablePlatforms.map((platform) => (
                      <option key={platform} value={platform}>
                        {platform}
                      </option>
                    ))}
                  </select>
                </label>

                <div
                  className={styles.actions}
                  role="group"
                  aria-label="Step through same-time post groups"
                >
                  <button
                    type="button"
                    className="button secondary"
                    disabled={filteredGroups.length === 0}
                    onClick={() => stepGroup(-1)}
                  >
                    Previous group
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={filteredGroups.length === 0}
                    onClick={() => stepGroup(1)}
                  >
                    Next group
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={
                      !visiblePlatformFilter && effectiveActiveIndex < 0
                    }
                    onClick={handleReset}
                  >
                    Reset review
                  </button>
                </div>
              </div>
            )}

            {activeGroup && (
              <p className={styles.meta}>
                Group {effectiveActiveIndex + 1} of {filteredGroups.length}:{" "}
                {activeGroup.platform} at{" "}
                {formatOverlapUtcInstant(
                  activeGroup.instantMs,
                  activeGroup.canonicalKey,
                )}
              </p>
            )}

            {filteredGroups.length > 0 && (
              <ol
                className={styles.groupList}
                aria-label="Same-time post groups"
              >
                {filteredGroups.map((group) => {
                  const isActive = activeGroup?.key === group.key;
                  return (
                    <li
                      key={group.key}
                      className={`${styles.groupCard} ${isActive ? styles.groupCardActive : ""}`}
                      data-active-overlap-group={isActive ? "true" : undefined}
                    >
                      <h4
                        ref={(el) => {
                          if (el) groupHeadingRefs.current.set(group.key, el);
                          else groupHeadingRefs.current.delete(group.key);
                        }}
                        tabIndex={-1}
                        className={styles.groupHeading}
                      >
                        {group.platform} · {group.posts.length} distinct posts ·{" "}
                        {formatOverlapUtcInstant(
                          group.instantMs,
                          group.canonicalKey,
                        )}
                      </h4>
                      <p className={styles.meta}>
                        Local display:{" "}
                        {formatOverlapLocalInstant(
                          group.instantMs,
                          displayTimeZone,
                        )}
                      </p>
                      <ul className={styles.postList}>
                        {group.posts.map((post) => (
                          <li key={post.id} className={styles.postItem}>
                            <button
                              type="button"
                              className={styles.postLink}
                              onClick={() => void onOpenItem(post.id)}
                            >
                              {post.title}
                            </button>
                            <span className={styles.postMeta}>
                              {post.format} · Rev {post.revision} ·{" "}
                              {formatCalendarStatusLabel(post.status)} ·{" "}
                              {formatScheduleStatusLabel(post.scheduleStatus)}
                              {post.campaignName
                                ? ` · ${post.campaignName}`
                                : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ol>
            )}
          </>
        )}
      </div>
    </details>
  );
}
