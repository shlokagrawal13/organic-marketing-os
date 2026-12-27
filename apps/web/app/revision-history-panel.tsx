"use client";

import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { diffContentSnapshots } from "../../../packages/core/video-studio";
import styles from "./revision-history-panel.module.css";

type VersionEntry = {
  id: string;
  revision: number;
  createdAt: string;
  snapshot: Record<string, unknown>;
};

export function RevisionHistoryPanel({
  versions,
  currentItem,
  currentRevision,
  editable,
  busy,
  dirty,
  onRestore,
}: {
  versions: VersionEntry[];
  currentItem: Record<string, unknown>;
  currentRevision: number;
  editable: boolean;
  busy: boolean;
  dirty: boolean;
  onRestore: (version: number) => void;
}) {
  const [inspectingVersion, setInspectingVersion] = useState<number | null>(
    null,
  );
  const [confirmingVersion, setConfirmingVersion] = useState<number | null>(
    null,
  );

  const inspected = useMemo(
    () =>
      inspectingVersion !== null
        ? (versions.find((v) => v.revision === inspectingVersion) ?? null)
        : null,
    [inspectingVersion, versions],
  );

  const diff = useMemo(() => {
    if (!inspected) return null;
    return diffContentSnapshots(inspected.snapshot || {}, currentItem || {});
  }, [inspected, currentItem]);

  if (!versions.length) return null;

  return (
    <section className="panel" aria-label="Persisted revision history">
      <div className="section-top">
        <h3>History</h3>
        <span className="muted">{versions.length} saved</span>
      </div>
      <p className="field-help">
        Saved revisions are separate from draft Undo/Redo. Restoring creates a
        new draft revision and resets prior approval.
      </p>
      <div className={styles.list}>
        {versions.map((v) => {
          const isCurrent = v.revision === currentRevision;
          const isOpen = inspectingVersion === v.revision;
          const isConfirming = confirmingVersion === v.revision;
          return (
            <div className={styles.row} key={v.id}>
              <div className={styles.rowTop}>
                <div>
                  <b>
                    Revision {v.revision}
                    {isCurrent ? " (current)" : ""}
                  </b>{" "}
                  <small className="muted">
                    {new Date(v.createdAt).toLocaleString()}
                  </small>
                </div>
                <div className={styles.rowActions}>
                  {!isCurrent && (
                    <button
                      type="button"
                      className="button secondary"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setInspectingVersion(isOpen ? null : v.revision)
                      }
                    >
                      {isOpen ? "Hide compare" : "Compare"}
                    </button>
                  )}
                  {editable && !isCurrent && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Restore content revision ${v.revision}`}
                      disabled={busy || dirty}
                      onClick={() => setConfirmingVersion(v.revision)}
                    >
                      <RotateCcw size={16} />
                    </button>
                  )}
                </div>
              </div>
              {isOpen && inspected && diff && (
                <div
                  className={styles.diffPanel}
                  aria-label={`Comparison for revision ${v.revision}`}
                >
                  <strong>
                    {diff.totalChanges === 0
                      ? "Identical to the current saved revision."
                      : `${diff.totalChanges} difference${diff.totalChanges === 1 ? "" : "s"} vs current saved revision ${currentRevision}:`}
                  </strong>
                  {diff.fieldDiffs.length > 0 && (
                    <ul className={styles.diffList}>
                      {diff.fieldDiffs.map((f) => (
                        <li key={f.field}>
                          <b>{f.label}:</b> {f.before.slice(0, 80)} →{" "}
                          {f.after.slice(0, 80)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {diff.sceneDiffs.filter((s) => s.status !== "unchanged")
                    .length > 0 && (
                    <ul className={styles.diffList}>
                      {diff.sceneDiffs
                        .filter((s) => s.status !== "unchanged")
                        .map((s) => (
                          <li key={s.id}>
                            <b>
                              Scene{" "}
                              {s.newIndex !== null
                                ? s.newIndex + 1
                                : (s.oldIndex ?? 0) + 1}{" "}
                              ({s.status}):
                            </b>{" "}
                            {s.changedFields.length
                              ? s.changedFields.join(", ")
                              : s.status === "reordered"
                                ? `moved from #${(s.oldIndex ?? 0) + 1} to #${(s.newIndex ?? 0) + 1}`
                                : s.status}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              )}
              {isConfirming && (
                <div
                  className={styles.confirmBox}
                  role="group"
                  aria-label={`Confirm restore revision ${v.revision}`}
                >
                  <span>
                    Restore revision {v.revision} as a new draft revision?
                    Current saved revision {currentRevision} stays in history,
                    and any approval will be cleared.
                  </span>
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className="button primary"
                      disabled={busy || dirty}
                      onClick={() => {
                        setConfirmingVersion(null);
                        onRestore(v.revision);
                      }}
                    >
                      Confirm restore revision {v.revision}
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setConfirmingVersion(null)}
                    >
                      Cancel restore
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
