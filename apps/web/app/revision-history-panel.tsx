"use client";

import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  buildRevisionScopeKey,
  matchesRevisionHistory,
} from "./revision-comparison-helpers";
import { RevisionComparisonView } from "./revision-comparison-view";
import styles from "./revision-history-panel.module.css";

type VersionEntry = {
  id: string;
  contentId: string;
  revision: number;
  createdAt: string;
  snapshot: Record<string, unknown>;
};

type HistoryProps = {
  versions: VersionEntry[];
  currentItem: Record<string, unknown>;
  currentRevision: number;
  editable: boolean;
  busy: boolean;
  dirty: boolean;
  onRestore: (version: number) => void;
};

export function RevisionHistoryPanel(props: HistoryProps) {
  if (
    !matchesRevisionHistory(
      props.versions,
      props.currentItem,
      props.currentRevision,
    )
  )
    return (
      <section className="panel" aria-label="Persisted revision history">
        <p role="alert">
          Revision history could not be verified. Reload the item before
          comparing or restoring.
        </p>
      </section>
    );
  return <VerifiedHistory {...props} />;
}

function VerifiedHistory({
  versions,
  currentItem,
  currentRevision,
  editable,
  busy,
  dirty,
  onRestore,
}: HistoryProps) {
  const scopeKey = useMemo(
    () =>
      buildRevisionScopeKey({
        organizationId: currentItem?.organizationId,
        itemId: currentItem?.id,
        itemStatus: currentItem?.status,
        currentRevision,
        versionKeys: versions.map((v) => `${v.id}:${v.revision}`),
      }),
    [currentItem, currentRevision, versions],
  );

  // React-documented synchronous derived-state reset so workspace/item/revision
  // replacement or mid-session edit-access loss clears stale comparisons and
  // restore confirmations immediately without changing content-workspace.tsx.
  const [trackedScope, setTrackedScope] = useState(() => ({
    scopeKey,
    editable,
  }));
  const [inspectingVersion, setInspectingVersion] = useState<number | null>(
    null,
  );
  const [confirmingVersion, setConfirmingVersion] = useState<number | null>(
    null,
  );

  if (
    trackedScope.scopeKey !== scopeKey ||
    (trackedScope.editable && !editable)
  ) {
    setTrackedScope({ scopeKey, editable });
    if (inspectingVersion !== null) setInspectingVersion(null);
    if (confirmingVersion !== null) setConfirmingVersion(null);
  } else if (!trackedScope.editable && editable) {
    setTrackedScope({ scopeKey, editable });
  }

  const effectiveInspecting =
    trackedScope.scopeKey === scopeKey && !(trackedScope.editable && !editable)
      ? inspectingVersion
      : null;
  const effectiveConfirming =
    editable && !dirty && trackedScope.scopeKey === scopeKey
      ? confirmingVersion
      : null;

  const inspected = useMemo(
    () =>
      effectiveInspecting !== null
        ? (versions.find((v) => v.revision === effectiveInspecting) ?? null)
        : null,
    [effectiveInspecting, versions],
  );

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
          const isOpen = effectiveInspecting === v.revision;
          const isConfirming = effectiveConfirming === v.revision;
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
              {isOpen && inspected && (
                <RevisionComparisonView
                  key={`${scopeKey}:${v.id}`}
                  olderRevision={v.revision}
                  olderSnapshot={inspected.snapshot}
                  currentRevision={currentRevision}
                  currentSavedItem={currentItem}
                  dirty={dirty}
                />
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
