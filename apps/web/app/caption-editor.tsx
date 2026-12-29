"use client";
import {
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MAX_CAPTION_CUES,
  type CaptionCue,
} from "../../../packages/core/captions";
import {
  buildFieldDrafts,
  formatSecondsFromMs,
  getDefaultSplitOffset,
  getDefaultSplitTimeDraft,
  getSplitBoundaryOptions,
  MAX_CUE_TEXT_LENGTH,
  msToSeconds,
  parseDurationMs,
  parseTimeDraft,
  serializeCueState,
  suggestedCaptionEndMs,
  toMs,
  validateCaptionCues,
  validateMergeWithNext,
  validateSplitCue,
  type FieldDraft,
  type MergeSeparator,
} from "./caption-editor-helpers";
import {
  captionReadabilityHint,
  shiftCaptionCues,
} from "../../../packages/core/video-studio";
import { SceneSubtitlePanel } from "./scene-subtitle-panel";
import type { SceneSubtitleBinding } from "./scene-subtitle-helpers";
import styles from "./caption-editor.module.css";

export type CaptionEditorSubtitleContext = {
  workspaceScope: string;
  contentScopeKey: string;
  sceneId: string;
  sceneNumber: number;
  contentRevision: number;
  authorized: boolean;
  disabled: boolean;
  onApplyImportedCues: (
    cues: CaptionCue[],
    expectedSource: SceneSubtitleBinding,
  ) => boolean;
};

type PendingOp =
  | {
      kind: "split";
      index: number;
      timeDraft: string;
      splitOffset: number | null;
    }
  | {
      kind: "merge";
      index: number;
      separator: MergeSeparator;
    };

export function CaptionEditor({
  duration,
  cues,
  onChange,
  subtitleContext,
}: {
  duration: number;
  cues: CaptionCue[];
  onChange: (cues: CaptionCue[]) => void;
  subtitleContext?: CaptionEditorSubtitleContext;
}) {
  const errorId = useId();
  const opBaseId = useId();
  const fieldBaseId = useId();

  const cueRemoveRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const cueTextRefs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const splitTriggerRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const mergeTriggerRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const addCueRef = useRef<HTMLButtonElement>(null);
  const splitTimeInputRef = useRef<HTMLInputElement>(null);
  const mergeSeparatorRef = useRef<HTMLSelectElement>(null);
  const opCancelRef = useRef<HTMLButtonElement>(null);

  const propSig = serializeCueState(duration, cues);
  const lastEmittedRef = useRef<string | null>(null);
  const prevPropSigRef = useRef<string>(propSig);
  const pendingOpOpenRef = useRef(false);

  const [drafts, setDrafts] = useState<FieldDraft[]>(() =>
    buildFieldDrafts(cues),
  );
  const [pendingOp, setPendingOp] = useState<PendingOp | null>(null);
  const [opNotice, setOpNotice] = useState<string | null>(null);
  const [shiftDraft, setShiftDraft] = useState("0.5");

  useEffect(() => {
    pendingOpOpenRef.current = pendingOp !== null;
  }, [pendingOp]);

  // Synchronize string drafts on external changes (scene/revision/workspace switches)
  // and cancel any pending split/merge preview whenever inputs or duration change.
  useEffect(() => {
    if (prevPropSigRef.current === propSig) return;
    prevPropSigRef.current = propSig;

    const isOwnEmission = lastEmittedRef.current === propSig;
    lastEmittedRef.current = null;

    if (!isOwnEmission) {
      setDrafts(buildFieldDrafts(cues));
    } else if (drafts.length !== cues.length) {
      setDrafts(buildFieldDrafts(cues));
    }

    if (pendingOpOpenRef.current) {
      pendingOpOpenRef.current = false;
      setPendingOp(null);
      setOpNotice(
        "Pending split or merge was closed because caption inputs or scene duration changed.",
      );
    }
  }, [propSig, cues, drafts.length]);

  const effectiveDrafts =
    drafts.length === cues.length ? drafts : buildFieldDrafts(cues);

  const validation = useMemo(
    () => validateCaptionCues(duration, cues, effectiveDrafts),
    [duration, cues, effectiveDrafts],
  );

  const durationMs = parseDurationMs(duration);
  const lastCue = cues.at(-1);
  const lastEndMs = cues.length === 0 ? 0 : toMs(lastCue?.end);
  const canAddCue =
    cues.length < MAX_CAPTION_CUES &&
    durationMs !== null &&
    lastEndMs !== null &&
    lastEndMs < durationMs;

  function emitChange(nextCues: CaptionCue[]) {
    lastEmittedRef.current = serializeCueState(duration, nextCues);
    onChange(nextCues);
  }

  function handleTimeChange(
    index: number,
    key: "start" | "end",
    raw: string,
    badInput: boolean,
  ) {
    const parsed = parseTimeDraft(raw, badInput);
    const nextDrafts = effectiveDrafts.map((entry, i) =>
      i === index
        ? {
            ...entry,
            ...(key === "start"
              ? { startText: raw, startReason: parsed.reason }
              : { endText: raw, endReason: parsed.reason }),
          }
        : entry,
    );
    setDrafts(nextDrafts);
    setOpNotice(null);
    // Blank or unparseable inputs propagate NaN so JSON serialization sends null
    // and schema validation refuses to save a coerced 0 or prior valid time.
    const nextCues = cues.map((cue, i) =>
      i === index ? { ...cue, [key]: parsed.value } : cue,
    );
    emitChange(nextCues);
  }

  function handleTextChange(index: number, value: string) {
    setOpNotice(null);
    const nextCues = cues.map((cue, i) =>
      i === index ? { ...cue, text: value } : cue,
    );
    emitChange(nextCues);
  }

  // Focus the committed preview before the next input event. A queued frame
  // can otherwise take focus back from the duration field during an edit.
  useLayoutEffect(() => {
    if (!pendingOp) return;
    const target =
      pendingOp.kind === "split"
        ? splitTimeInputRef.current
        : mergeSeparatorRef.current;
    if (target && !target.disabled) target.focus();
    else opCancelRef.current?.focus();
  }, [pendingOp?.kind, pendingOp?.index]);

  function openSplit(index: number) {
    const cue = cues[index];
    if (!cue) return;
    setOpNotice(null);
    const defaultOffset =
      typeof cue.text === "string" ? getDefaultSplitOffset(cue.text) : null;
    const defaultTime = getDefaultSplitTimeDraft(cue);
    setPendingOp({
      kind: "split",
      index,
      timeDraft: defaultTime,
      splitOffset: defaultOffset,
    });
  }

  function openMerge(index: number) {
    setOpNotice(null);
    setPendingOp({
      kind: "merge",
      index,
      separator: " ",
    });
  }

  function cancelPendingOp() {
    const op = pendingOp;
    setPendingOp(null);
    requestAnimationFrame(() => {
      if (!op) return;
      if (op.kind === "split") {
        splitTriggerRefs.current[op.index]?.focus();
      } else {
        mergeTriggerRefs.current[op.index]?.focus();
      }
    });
  }

  function confirmSplit() {
    if (!pendingOp || pendingOp.kind !== "split") return;
    const result = validateSplitCue({
      cues,
      index: pendingOp.index,
      duration,
      splitOffset: pendingOp.splitOffset,
      splitTimeDraft: pendingOp.timeDraft,
    });
    if (!result.ok) {
      setOpNotice(result.error);
      return;
    }
    const targetIndex = pendingOp.index;
    setPendingOp(null);
    setOpNotice(
      `Split cue ${targetIndex + 1} into cues ${targetIndex + 1} and ${targetIndex + 2}. Save to keep changes.`,
    );
    setDrafts(buildFieldDrafts(result.nextCues));
    emitChange(result.nextCues);
    requestAnimationFrame(() => {
      cueTextRefs.current[targetIndex]?.focus();
    });
  }

  function confirmMerge() {
    if (!pendingOp || pendingOp.kind !== "merge") return;
    const result = validateMergeWithNext({
      cues,
      index: pendingOp.index,
      duration,
      separator: pendingOp.separator,
    });
    if (!result.ok) {
      setOpNotice(result.error);
      return;
    }
    const targetIndex = pendingOp.index;
    setPendingOp(null);
    setOpNotice(
      `Merged cues ${targetIndex + 1} and ${targetIndex + 2}. Save to keep changes.`,
    );
    setDrafts(buildFieldDrafts(result.nextCues));
    emitChange(result.nextCues);
    requestAnimationFrame(() => {
      cueTextRefs.current[targetIndex]?.focus();
    });
  }

  return (
    <details className="caption-editor">
      <summary>Timed captions ({cues.length})</summary>
      <p className="field-help">
        Manual timing in seconds from this scene's start. Cues replace the
        full-scene Caption; gaps stay blank. Listen and check the rendered
        video. This does not transcribe or automatically align speech. Up to{" "}
        {MAX_CAPTION_CUES} ordered, non-overlapping cues.
      </p>
      {cues.length > 0 && (
        <div
          className={styles.cueActions}
          role="group"
          aria-label="Shift all caption cues"
        >
          <label>
            Shift all cues (seconds)
            <input
              type="number"
              step="0.001"
              value={shiftDraft}
              onChange={(e) => setShiftDraft(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              const delta = Number(shiftDraft);
              const res = shiftCaptionCues(cues, delta, duration);
              if (!res.ok) {
                setOpNotice(res.error);
                return;
              }
              setPendingOp(null);
              setDrafts(buildFieldDrafts(res.nextCues));
              setOpNotice(
                `Shifted ${res.nextCues.length} cue(s) by ${delta > 0 ? "+" : ""}${delta}s. Save to keep changes.`,
              );
              emitChange(res.nextCues);
            }}
          >
            Apply shift
          </button>
        </div>
      )}
      {cues.map((cue, index) => {
        const draft = effectiveDrafts[index];
        const errs = validation.cueErrors[index] || {};
        const startErrId = `${fieldBaseId}-start-${index}`;
        const endErrId = `${fieldBaseId}-end-${index}`;
        const textErrId = `${fieldBaseId}-text-${index}`;

        const splitOpen =
          pendingOp?.kind === "split" && pendingOp.index === index;
        const mergeOpen =
          pendingOp?.kind === "merge" && pendingOp.index === index;

        const splitOptions =
          splitOpen && typeof cue.text === "string"
            ? getSplitBoundaryOptions(cue.text)
            : [];
        const splitValidation = splitOpen
          ? validateSplitCue({
              cues,
              index,
              duration,
              splitOffset: pendingOp.splitOffset,
              splitTimeDraft: pendingOp.timeDraft,
            })
          : null;
        const mergeValidation = mergeOpen
          ? validateMergeWithNext({
              cues,
              index,
              duration,
              separator: pendingOp.separator,
            })
          : null;

        return (
          <fieldset className="caption-cue" key={index}>
            <legend>Caption cue {index + 1}</legend>
            <div className="form-grid">
              <div className={styles.fieldGroup}>
                <label>
                  Start (seconds)
                  <input
                    type="number"
                    min={0}
                    max={duration}
                    step="0.001"
                    value={draft.startText}
                    aria-invalid={errs.start ? true : undefined}
                    aria-describedby={errs.start ? startErrId : undefined}
                    onChange={(event) =>
                      handleTimeChange(
                        index,
                        "start",
                        event.target.value,
                        event.target.validity?.badInput ?? false,
                      )
                    }
                  />
                </label>
                {errs.start && (
                  <p id={startErrId} className={styles.fieldError}>
                    {errs.start}
                  </p>
                )}
              </div>
              <div className={styles.fieldGroup}>
                <label>
                  End (seconds)
                  <input
                    type="number"
                    min={0.001}
                    max={duration}
                    step="0.001"
                    value={draft.endText}
                    aria-invalid={errs.end ? true : undefined}
                    aria-describedby={errs.end ? endErrId : undefined}
                    onChange={(event) =>
                      handleTimeChange(
                        index,
                        "end",
                        event.target.value,
                        event.target.validity?.badInput ?? false,
                      )
                    }
                  />
                </label>
                {errs.end && (
                  <p id={endErrId} className={styles.fieldError}>
                    {errs.end}
                  </p>
                )}
              </div>
            </div>
            <div className={styles.fieldGroup}>
              <label>
                Caption text
                <textarea
                  ref={(el) => {
                    cueTextRefs.current[index] = el;
                  }}
                  maxLength={MAX_CUE_TEXT_LENGTH}
                  value={typeof cue.text === "string" ? cue.text : ""}
                  aria-invalid={errs.text ? true : undefined}
                  aria-describedby={errs.text ? textErrId : undefined}
                  onChange={(event) =>
                    handleTextChange(index, event.target.value)
                  }
                />
              </label>
              {errs.text && (
                <p id={textErrId} className={styles.fieldError}>
                  {errs.text}
                </p>
              )}
              {!errs.text &&
                typeof cue.text === "string" &&
                cue.text.trim() &&
                (() => {
                  const hint = captionReadabilityHint(cue);
                  if (!hint.warning) return null;
                  const endMs =
                    validation.totalValid &&
                    !pendingOp &&
                    !subtitleContext?.disabled
                      ? suggestedCaptionEndMs(
                          cue,
                          duration,
                          cues[index + 1]?.start,
                        )
                      : null;
                  const endText =
                    endMs === null ? null : formatSecondsFromMs(endMs);
                  return (
                    <>
                      <p className="field-help">{hint.warning}</p>
                      {endText !== null && (
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => {
                            handleTimeChange(index, "end", endText, false);
                            setOpNotice(
                              `Extended cue ${index + 1} to ${endText}s. Save to keep changes.`,
                            );
                            cueTextRefs.current[index]?.focus();
                          }}
                        >
                          Extend cue {index + 1} to {endText}s (20 chars/s)
                        </button>
                      )}
                    </>
                  );
                })()}
            </div>
            <div className={styles.cueActions}>
              <button
                ref={(el) => {
                  splitTriggerRefs.current[index] = el;
                }}
                type="button"
                className="button secondary"
                aria-expanded={splitOpen}
                onClick={() =>
                  splitOpen ? cancelPendingOp() : openSplit(index)
                }
              >
                Split cue {index + 1}
              </button>
              {index < cues.length - 1 && (
                <button
                  ref={(el) => {
                    mergeTriggerRefs.current[index] = el;
                  }}
                  type="button"
                  className="button secondary"
                  aria-expanded={mergeOpen}
                  onClick={() =>
                    mergeOpen ? cancelPendingOp() : openMerge(index)
                  }
                >
                  Merge cue {index + 1} with next
                </button>
              )}
              <button
                ref={(el) => {
                  cueRemoveRefs.current[index] = el;
                }}
                type="button"
                className="button"
                onClick={() => {
                  setPendingOp(null);
                  setOpNotice(null);
                  const nextCues = cues.filter((_, i) => i !== index);
                  const nextFocusIndex = Math.min(index, nextCues.length - 1);
                  setDrafts(effectiveDrafts.filter((_, i) => i !== index));
                  emitChange(nextCues);
                  requestAnimationFrame(() => {
                    if (nextCues.length > 0 && nextFocusIndex >= 0) {
                      cueRemoveRefs.current[nextFocusIndex]?.focus();
                    } else {
                      addCueRef.current?.focus();
                    }
                  });
                }}
              >
                Remove caption cue {index + 1}
              </button>
            </div>

            {splitOpen && (
              <div
                className={styles.operationPanel}
                role="group"
                aria-label={`Split preview for caption cue ${index + 1}`}
              >
                <h4>Split caption cue {index + 1}</h4>
                <div className={styles.operationGrid}>
                  <label htmlFor={`${opBaseId}-split-time-${index}`}>
                    Split time (seconds)
                    <input
                      ref={splitTimeInputRef}
                      id={`${opBaseId}-split-time-${index}`}
                      type="number"
                      step="0.001"
                      min={
                        toMs(cue.start) !== null
                          ? msToSeconds(toMs(cue.start)! + 1)
                          : undefined
                      }
                      max={
                        toMs(cue.end) !== null
                          ? msToSeconds(toMs(cue.end)! - 1)
                          : undefined
                      }
                      value={pendingOp.timeDraft}
                      onChange={(event) =>
                        setPendingOp({
                          ...pendingOp,
                          timeDraft: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label htmlFor={`${opBaseId}-split-pos-${index}`}>
                    Text split boundary
                    <select
                      id={`${opBaseId}-split-pos-${index}`}
                      value={
                        pendingOp.splitOffset !== null
                          ? String(pendingOp.splitOffset)
                          : ""
                      }
                      disabled={splitOptions.length === 0}
                      onChange={(event) =>
                        setPendingOp({
                          ...pendingOp,
                          splitOffset: event.target.value
                            ? Number.parseInt(event.target.value, 10)
                            : null,
                        })
                      }
                    >
                      {splitOptions.length === 0 ? (
                        <option value="">
                          No valid interior text boundary
                        </option>
                      ) : (
                        splitOptions.map((opt) => (
                          <option key={opt.offset} value={String(opt.offset)}>
                            {opt.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                </div>
                {splitValidation?.ok ? (
                  <div className={styles.previewBox}>
                    <p className={styles.previewMeta}>
                      Proposed split (not applied until confirmed):
                    </p>
                    <p className={styles.previewItem}>
                      <strong>Part 1:</strong>{" "}
                      {formatSecondsFromMs(
                        toMs(splitValidation.leftCue.start)!,
                      )}
                      s–
                      {formatSecondsFromMs(toMs(splitValidation.leftCue.end)!)}s
                      {" · "}
                      {splitValidation.leftCue.text}
                    </p>
                    <p className={styles.previewItem}>
                      <strong>Part 2:</strong>{" "}
                      {formatSecondsFromMs(
                        toMs(splitValidation.rightCue.start)!,
                      )}
                      s–
                      {formatSecondsFromMs(toMs(splitValidation.rightCue.end)!)}
                      s{" · "}
                      {splitValidation.rightCue.text}
                    </p>
                  </div>
                ) : (
                  <p className={styles.fieldError}>
                    {splitValidation?.error ||
                      "Choose a valid split time and text boundary."}
                  </p>
                )}
                <div className={styles.cueActions}>
                  <button
                    type="button"
                    className="button"
                    disabled={!splitValidation?.ok}
                    onClick={confirmSplit}
                  >
                    Confirm split
                  </button>
                  <button
                    ref={opCancelRef}
                    type="button"
                    className="button secondary"
                    onClick={cancelPendingOp}
                  >
                    Cancel split
                  </button>
                </div>
              </div>
            )}

            {mergeOpen && (
              <div
                className={styles.operationPanel}
                role="group"
                aria-label={`Merge preview for caption cues ${index + 1} and ${index + 2}`}
              >
                <h4>
                  Merge caption cue {index + 1} with cue {index + 2}
                </h4>
                <div className={styles.operationGrid}>
                  <label htmlFor={`${opBaseId}-merge-sep-${index}`}>
                    Join separator
                    <select
                      ref={mergeSeparatorRef}
                      id={`${opBaseId}-merge-sep-${index}`}
                      value={pendingOp.separator}
                      onChange={(event) =>
                        setPendingOp({
                          ...pendingOp,
                          separator: event.target.value as MergeSeparator,
                        })
                      }
                    >
                      <option value=" ">Single space</option>
                      <option value={"\n"}>Line break</option>
                      <option value="">No separator</option>
                    </select>
                  </label>
                </div>
                {mergeValidation?.ok ? (
                  <div className={styles.previewBox}>
                    <p className={styles.previewMeta}>
                      Proposed merge ({mergeValidation.mergedCue.text.length}/
                      {MAX_CUE_TEXT_LENGTH} characters, not applied until
                      confirmed):
                    </p>
                    <p className={styles.previewItem}>
                      <strong>Merged cue:</strong>{" "}
                      {formatSecondsFromMs(
                        toMs(mergeValidation.mergedCue.start)!,
                      )}
                      s–
                      {formatSecondsFromMs(
                        toMs(mergeValidation.mergedCue.end)!,
                      )}
                      s{" · "}
                      {mergeValidation.mergedCue.text}
                    </p>
                  </div>
                ) : (
                  <p className={styles.fieldError}>
                    {mergeValidation?.error ||
                      "These cues cannot be merged safely."}
                  </p>
                )}
                <div className={styles.cueActions}>
                  <button
                    type="button"
                    className="button"
                    disabled={!mergeValidation?.ok}
                    onClick={confirmMerge}
                  >
                    Confirm merge
                  </button>
                  <button
                    ref={opCancelRef}
                    type="button"
                    className="button secondary"
                    onClick={cancelPendingOp}
                  >
                    Cancel merge
                  </button>
                </div>
              </div>
            )}
          </fieldset>
        );
      })}
      {opNotice && (
        <p className={styles.notice} role="status" aria-live="polite">
          {opNotice}
        </p>
      )}
      {validation.globalError && (
        <p id={errorId} className="alert error" role="alert">
          {validation.globalError}
        </p>
      )}
      <button
        ref={addCueRef}
        type="button"
        className="button"
        disabled={!canAddCue}
        onClick={() => {
          if (!canAddCue || durationMs === null || lastEndMs === null) return;
          setPendingOp(null);
          setOpNotice(null);
          const nextCue: CaptionCue = {
            start: msToSeconds(lastEndMs),
            end: msToSeconds(Math.min(durationMs, lastEndMs + 1000)),
            text: "",
          };
          const nextCues = [...cues, nextCue];
          setDrafts([...effectiveDrafts, ...buildFieldDrafts([nextCue])]);
          emitChange(nextCues);
        }}
      >
        Add caption cue
      </button>
      {!cues.length && (
        <p className="field-help">
          No timed cues: the full-scene Caption is used.
        </p>
      )}
      {subtitleContext && (
        <SceneSubtitlePanel
          key={`subtitle:${subtitleContext.workspaceScope}:${subtitleContext.contentScopeKey}:${subtitleContext.sceneId}`}
          workspaceScope={subtitleContext.workspaceScope}
          contentScopeKey={subtitleContext.contentScopeKey}
          sceneId={subtitleContext.sceneId}
          sceneNumber={subtitleContext.sceneNumber}
          contentRevision={subtitleContext.contentRevision}
          duration={duration}
          cues={cues}
          cuesSignature={propSig}
          hasValidationErrors={
            Boolean(validation.globalError) ||
            validation.cueErrors.some(
              (entry) =>
                Boolean(entry.start) ||
                Boolean(entry.end) ||
                Boolean(entry.text),
            )
          }
          authorized={subtitleContext.authorized}
          disabled={subtitleContext.disabled}
          onApplyCues={(nextCues, expectedSource) => {
            const applied = subtitleContext.onApplyImportedCues(
              nextCues,
              expectedSource,
            );
            if (!applied) return false;
            lastEmittedRef.current = serializeCueState(duration, nextCues);
            setPendingOp(null);
            setDrafts(buildFieldDrafts(nextCues));
            setOpNotice(
              `Imported ${nextCues.length} caption cue(s) into scene ${subtitleContext.sceneNumber}. Save to keep changes.`,
            );
            return true;
          }}
        />
      )}
    </details>
  );
}
