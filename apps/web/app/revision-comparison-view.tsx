"use client";

import { useMemo, useRef, useState } from "react";
import { buildRevisionComparison } from "./revision-comparison-helpers";
import styles from "./revision-comparison-view.module.css";

type NavItem =
  | { kind: "field"; key: string; label: string }
  | { kind: "scene"; key: string; label: string };

export function RevisionComparisonView({
  olderRevision,
  olderSnapshot,
  currentRevision,
  currentSavedItem,
  dirty,
}: {
  olderRevision: number;
  olderSnapshot: unknown;
  currentRevision: number;
  currentSavedItem: unknown;
  dirty: boolean;
}) {
  const [changedOnly, setChangedOnly] = useState(true);
  const [activeNavIndex, setActiveNavIndex] = useState(-1);
  const focusTargetRefs = useRef<Map<string, HTMLElement | null>>(new Map());

  const comparison = useMemo(
    () => buildRevisionComparison(olderSnapshot, currentSavedItem),
    [olderSnapshot, currentSavedItem],
  );

  const visibleScenes = useMemo(() => {
    if (!comparison.available) return [];
    return changedOnly
      ? comparison.sceneEntries.filter((entry) => entry.status !== "unchanged")
      : comparison.sceneEntries;
  }, [comparison, changedOnly]);

  const navItems: NavItem[] = useMemo(() => {
    if (!comparison.available) return [];
    const items: NavItem[] = comparison.fieldDiffs.map((f) => ({
      kind: "field",
      key: `field:${f.field}`,
      label: f.label,
    }));
    for (const s of comparison.sceneEntries) {
      if (s.status !== "unchanged") {
        items.push({
          kind: "scene",
          key: `scene:${s.key}`,
          label: `${s.displayLabel} (${s.status})`,
        });
      }
    }
    return items;
  }, [comparison]);

  const activeNav =
    activeNavIndex >= 0 && activeNavIndex < navItems.length
      ? navItems[activeNavIndex]
      : null;

  function stepNav(direction: 1 | -1) {
    if (navItems.length === 0) return;
    const nextIndex =
      activeNavIndex < 0 || activeNavIndex >= navItems.length
        ? direction === 1
          ? 0
          : navItems.length - 1
        : (activeNavIndex + direction + navItems.length) % navItems.length;
    setActiveNavIndex(nextIndex);
    const target = navItems[nextIndex];
    if (target) {
      requestAnimationFrame(() => {
        const el = focusTargetRefs.current.get(target.key);
        el?.focus();
      });
    }
  }

  return (
    <div
      className={styles.panel}
      aria-label={`Comparison for revision ${olderRevision}`}
    >
      <p className={styles.headerLabel}>
        Historical revision {olderRevision} vs current saved revision{" "}
        {currentRevision}. Saved revisions only — unsaved local edits are
        separate.
      </p>
      {dirty && (
        <p className={styles.warningNote}>
          Unsaved local draft changes exist and are excluded from this
          comparison. Save or discard draft edits before restoring.
        </p>
      )}

      {!comparison.available ? (
        <p className={styles.warningNote}>{comparison.unavailableReason}</p>
      ) : (
        <>
          <p className={styles.summary}>
            {comparison.totalChanges === 0 &&
            comparison.scenesStatus === "available"
              ? "Identical to the current saved revision."
              : `${comparison.totalChanges} difference${comparison.totalChanges === 1 ? "" : "s"} vs current saved revision ${currentRevision}`}
            {comparison.scenesStatus !== "unavailable" && (
              <>
                {" · "}
                {comparison.counts.changed} changed,{" "}
                {comparison.counts.reordered} reordered only
                {comparison.counts.moved > 0
                  ? ` (${comparison.counts.moved} moved)`
                  : ""}
                , {comparison.counts.added} added, {comparison.counts.removed}{" "}
                removed, {comparison.counts.unchanged} unchanged
                {comparison.counts.unavailable > 0
                  ? `, ${comparison.counts.unavailable} unavailable`
                  : ""}
              </>
            )}
          </p>

          {comparison.scenesStatus !== "available" &&
            comparison.scenesUnavailableReason && (
              <p className={styles.warningNote}>
                {comparison.scenesUnavailableReason}
              </p>
            )}

          <div className={styles.toolbar}>
            <div
              className={styles.navGroup}
              role="group"
              aria-label="Step through revision changes"
            >
              <button
                type="button"
                className="button secondary"
                disabled={navItems.length === 0}
                onClick={() => stepNav(-1)}
              >
                Previous change
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={navItems.length === 0}
                onClick={() => stepNav(1)}
              >
                Next change
              </button>
              {navItems.length > 0 && (
                <span className={styles.meta} aria-live="polite">
                  {activeNav
                    ? `Change ${activeNavIndex + 1} of ${navItems.length}`
                    : `${navItems.length} navigable change${navItems.length === 1 ? "" : "s"}`}
                </span>
              )}
            </div>

            {comparison.scenesStatus !== "unavailable" && (
              <label className={styles.filterToggle}>
                <input
                  type="checkbox"
                  checked={changedOnly}
                  onChange={(event) => setChangedOnly(event.target.checked)}
                />
                <span>Changed scenes only</span>
              </label>
            )}
          </div>

          {comparison.fieldDiffs.length > 0 && (
            <ul className={styles.list} aria-label="Content field differences">
              {comparison.fieldDiffs.map((f) => {
                const key = `field:${f.field}`;
                const isActive = activeNav?.key === key;
                return (
                  <li
                    key={key}
                    className={`${styles.entryCard} ${isActive ? styles.entryCardActive : ""}`}
                    data-active-change={isActive ? "true" : undefined}
                  >
                    <p
                      ref={(el) => {
                        if (el) focusTargetRefs.current.set(key, el);
                        else focusTargetRefs.current.delete(key);
                      }}
                      tabIndex={-1}
                      className={styles.entryHeading}
                    >
                      {f.label}
                    </p>
                    <div className={styles.beforeAfter}>
                      <span>
                        <strong>Before (rev {olderRevision}):</strong>{" "}
                        {f.before}
                      </span>
                      <span>
                        <strong>After (rev {currentRevision}):</strong>{" "}
                        {f.after}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {comparison.scenesStatus !== "unavailable" && (
            <>
              {visibleScenes.length === 0 ? (
                <p className={styles.meta}>
                  No scene-level differences. Uncheck &quot;Changed scenes
                  only&quot; to inspect unchanged scenes.
                </p>
              ) : (
                <ul className={styles.list} aria-label="Scene differences">
                  {visibleScenes.map((scene) => {
                    const key = `scene:${scene.key}`;
                    const isActive = activeNav?.key === key;
                    return (
                      <li
                        key={scene.key}
                        className={`${styles.entryCard} ${isActive ? styles.entryCardActive : ""}`}
                        data-active-change={isActive ? "true" : undefined}
                      >
                        <details>
                          <summary
                            ref={(el) => {
                              if (el) focusTargetRefs.current.set(key, el);
                              else focusTargetRefs.current.delete(key);
                            }}
                            className={styles.sceneSummary}
                          >
                            {scene.displayLabel}
                            <span className={styles.badge}>{scene.status}</span>
                            {scene.moved && scene.orderChange && (
                              <span className={styles.badge}>
                                moved #{scene.orderChange.from} → #
                                {scene.orderChange.to}
                              </span>
                            )}
                            {scene.audioChanged && (
                              <span className={styles.badge}>audio</span>
                            )}
                          </summary>
                          <div className={styles.detailBody}>
                            {scene.status === "unavailable" && (
                              <p className={styles.warningNote}>
                                {scene.unavailableReason}
                              </p>
                            )}
                            {scene.status === "added" && (
                              <p className={styles.meta}>
                                Added in current saved revision{" "}
                                {currentRevision}
                                {scene.newOrder !== null
                                  ? ` at position #${scene.newOrder}.`
                                  : "."}
                              </p>
                            )}
                            {scene.status === "removed" && (
                              <p className={styles.meta}>
                                Present in historical revision {olderRevision}
                                {scene.oldOrder !== null
                                  ? ` at position #${scene.oldOrder}`
                                  : ""}
                                ; removed from current saved revision{" "}
                                {currentRevision}.
                              </p>
                            )}
                            {scene.status === "reordered" &&
                              scene.orderChange && (
                                <p className={styles.meta}>
                                  No field edits; moved from position #
                                  {scene.orderChange.from} to #
                                  {scene.orderChange.to}.
                                </p>
                              )}
                            {scene.status === "unchanged" && (
                              <p className={styles.meta}>
                                Identical across historical revision{" "}
                                {olderRevision} and current saved revision{" "}
                                {currentRevision}.
                              </p>
                            )}
                            {scene.fieldChanges.map((fc) => (
                              <div
                                key={fc.field}
                                className={styles.beforeAfter}
                              >
                                <strong>{fc.label}</strong>
                                <span>
                                  <strong>Before:</strong> {fc.before}
                                </span>
                                <span>
                                  <strong>After:</strong> {fc.after}
                                </span>
                              </div>
                            ))}
                            {scene.captionCueChanges.length > 0 && (
                              <div className={styles.beforeAfter}>
                                <strong>
                                  Timed captions (
                                  {scene.captionCueChanges.length} cue diff
                                  {scene.captionCueChanges.length === 1
                                    ? ""
                                    : "s"}
                                  )
                                </strong>
                                {scene.captionCueChanges.map((cueDiff) => (
                                  <div key={cueDiff.index}>
                                    <span>
                                      <strong>
                                        Cue {cueDiff.index + 1} (
                                        {cueDiff.status}):
                                      </strong>{" "}
                                      {cueDiff.before} → {cueDiff.after}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
