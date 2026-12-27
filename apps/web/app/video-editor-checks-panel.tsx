"use client";

import type {
  EditorCheckAction,
  EditorCheckItem,
} from "../../../packages/core/video-editor-checks";
import styles from "./video-editor-checks-panel.module.css";

const BASIS_LABELS = {
  MEASURED: "Measured",
  HEURISTIC: "Heuristic",
  UNAVAILABLE_AI: "AI unavailable",
} as const;

export function VideoEditorChecksPanel({
  checks,
  onAction,
}: {
  checks: EditorCheckItem[];
  onAction: (action: EditorCheckAction) => void;
}) {
  return (
    <section className="panel" aria-label="AI video editor checks">
      <div className="section-top">
        <h3>Video editor checks (10)</h3>
      </div>
      <p className="field-help">
        Evaluates all ten editorial checks without inventing AI scores. Measured
        rules read your draft directly; unavailable AI signals require human
        playback review.
      </p>
      <div className={styles.list}>
        {checks.map((item) => {
          const statusClass =
            item.status === "pass"
              ? styles.rowPass
              : item.status === "block"
                ? styles.rowBlock
                : item.status === "warning"
                  ? styles.rowWarning
                  : styles.rowUnavailable;
          return (
            <div
              key={item.id}
              className={`${styles.row} ${statusClass}`}
              data-check-id={item.id}
            >
              <div className={styles.rowTop}>
                <strong>{item.label}</strong>
                <span className={styles.basis}>{BASIS_LABELS[item.basis]}</span>
              </div>
              <span>{item.evidence}</span>
              <span className={styles.limitation}>{item.limitation}</span>
              {item.action && (
                <div>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => onAction(item.action!)}
                  >
                    {item.action.label}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
