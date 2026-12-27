"use client";

import { Undo2, Redo2 } from "lucide-react";
import styles from "./editor-history.module.css";

export function EditorHistoryBar({
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  lastUndoLabel,
  lastRedoLabel,
  disabled = false,
  onUndo,
  onRedo,
}: {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  lastUndoLabel?: string;
  lastRedoLabel?: string;
  disabled?: boolean;
  onUndo: () => void;
  onRedo: () => void;
}) {
  return (
    <div className={styles.bar} role="group" aria-label="Draft undo and redo">
      <button
        type="button"
        className="button secondary"
        disabled={disabled || !canUndo}
        title={
          canUndo && lastUndoLabel
            ? `Undo: ${lastUndoLabel} (Ctrl/Cmd+Z)`
            : "Nothing to undo (Ctrl/Cmd+Z)"
        }
        onClick={onUndo}
      >
        <Undo2 size={15} />
        Undo
      </button>
      <button
        type="button"
        className="button secondary"
        disabled={disabled || !canRedo}
        title={
          canRedo && lastRedoLabel
            ? `Redo: ${lastRedoLabel} (Ctrl/Cmd+Shift+Z)`
            : "Nothing to redo (Ctrl/Cmd+Shift+Z)"
        }
        onClick={onRedo}
      >
        <Redo2 size={15} />
        Redo
      </button>
      <span className={styles.meta} aria-live="polite">
        Draft history: {undoCount} back · {redoCount} forward
      </span>
    </div>
  );
}
