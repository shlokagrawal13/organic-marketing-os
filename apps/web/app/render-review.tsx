"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  sceneCaptionCues,
  sceneTimeline,
  timelineTime,
} from "../../../packages/core/captions";
import {
  MAX_PREVIEW_RETRIES,
  buildRenderReviewMatches,
  clampSeekSeconds,
  filterTimelineForSearch,
  isValidVideoDuration,
  stepMatchIndex,
  type SavedRenderScene,
} from "./render-review-helpers";
import {
  buildCaptionMatches,
  findActiveCaptionAtPosition,
  hasValidSceneTimeline,
} from "./render-caption-helpers";
import { RenderCaptionSummary } from "./render-caption-summary";
import styles from "./render-review.module.css";

// The parent keys this component by job ID, and this component also resets
// defensively on base/jobId changes so readiness, position, search, and errors
// never carry over to another render. Only the immutable snapshot supplies timings.
export function RenderReview({
  base,
  jobId,
  scenes,
  captions,
}: {
  base: string;
  jobId: string;
  scenes: SavedRenderScene[];
  captions: boolean;
}) {
  const scope = `${base}|${jobId}`;
  const player = useRef<HTMLVideoElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstSceneRef = useRef<HTMLButtonElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const retryLimitNoticeRef = useRef<HTMLParagraphElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const cueButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(
    new Map(),
  );
  const lastScrolledCueKeyRef = useRef<string | null>(null);

  const mountedRef = useRef(true);
  const activeScopeRef = useRef(scope);
  const attemptGenRef = useRef(0);
  const retryLockRef = useRef(false);
  const pendingFocusAfterRetryRef = useRef(false);

  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [invalidDuration, setInvalidDuration] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [position, setPosition] = useState(0);
  const [focusAfterRetry, setFocusAfterRetry] = useState<
    "scene" | "retry" | "limit" | null
  >(null);

  const [query, setQuery] = useState("");
  const [activeMatchIndex, setActiveMatchIndex] = useState(-1);
  const [activeCaptionMatchIndex, setActiveCaptionMatchIndex] = useState(-1);
  const [followPlayback, setFollowPlayback] = useState(false);

  const searchInputId = useId();
  const videoSrc = `/api${base}/renders/${jobId}/file/video`;
  const posterSrc = `/api${base}/renders/${jobId}/file/thumbnail`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingFocusAfterRetryRef.current = false;
      lastScrolledCueKeyRef.current = null;
      cueButtonRefs.current.clear();
    };
  }, []);

  useEffect(() => {
    activeScopeRef.current = scope;
    attemptGenRef.current += 1;
    retryLockRef.current = false;
    pendingFocusAfterRetryRef.current = false;
    lastScrolledCueKeyRef.current = null;
    cueButtonRefs.current.clear();
    setAttempt(attemptGenRef.current);
    setReady(false);
    setFailed(false);
    setInvalidDuration(false);
    setRetrying(false);
    setRetryCount(0);
    setPosition(0);
    setFocusAfterRetry(null);
    setQuery("");
    setActiveMatchIndex(-1);
    setActiveCaptionMatchIndex(-1);
    setFollowPlayback(false);
  }, [scope]);

  useEffect(() => {
    if (!focusAfterRetry) return;
    if (focusAfterRetry === "scene" && ready && !failed && !invalidDuration) {
      setFocusAfterRetry(null);
      if (firstSceneRef.current && !firstSceneRef.current.disabled) {
        firstSceneRef.current.focus();
      } else {
        headingRef.current?.focus();
      }
    } else if (
      focusAfterRetry === "retry" &&
      (failed || invalidDuration) &&
      !retrying
    ) {
      setFocusAfterRetry(null);
      if (retryButtonRef.current && !retryButtonRef.current.disabled) {
        retryButtonRef.current.focus();
      } else {
        retryLimitNoticeRef.current?.focus();
      }
    } else if (focusAfterRetry === "limit" && (failed || invalidDuration)) {
      setFocusAfterRetry(null);
      retryLimitNoticeRef.current?.focus();
    }
  }, [focusAfterRetry, ready, failed, invalidDuration, retrying]);

  const timelineValid = useMemo(() => hasValidSceneTimeline(scenes), [scenes]);
  const timeline = useMemo(
    () => (timelineValid ? sceneTimeline(scenes) : []),
    [scenes, timelineValid],
  );
  const trimmedQuery = query.trim();
  const matches = useMemo(
    () => (timelineValid ? buildRenderReviewMatches(scenes, trimmedQuery) : []),
    [scenes, trimmedQuery, timelineValid],
  );
  const captionMatches = useMemo(
    () =>
      timelineValid ? buildCaptionMatches(scenes, trimmedQuery, captions) : [],
    [scenes, trimmedQuery, captions, timelineValid],
  );
  const filteredTimeline = useMemo(
    () => (timelineValid ? filterTimelineForSearch(scenes, trimmedQuery) : []),
    [scenes, trimmedQuery, timelineValid],
  );

  const current = timeline.find(
    ({ start, end }) => position >= start && position < end,
  );
  const activeCue = useMemo(
    () =>
      timelineValid ? findActiveCaptionAtPosition(scenes, position) : null,
    [scenes, position, timelineValid],
  );
  const activeMatch =
    activeMatchIndex >= 0 && activeMatchIndex < matches.length
      ? matches[activeMatchIndex]
      : null;
  const activeCaptionMatch =
    activeCaptionMatchIndex >= 0 &&
    activeCaptionMatchIndex < captionMatches.length
      ? captionMatches[activeCaptionMatchIndex]
      : null;
  const selectedMatchKey = activeCaptionMatch
    ? `caption:${activeCaptionMatch.key}`
    : activeMatch
      ? activeMatch.kind === "caption" && activeMatch.cueIndex !== null
        ? `caption:${activeMatch.sceneIndex}:${activeMatch.cueIndex}`
        : `scene:${activeMatch.sceneIndex}`
      : null;

  const canSeek = ready && !failed && !invalidDuration && timelineValid;
  const retriesExhausted = retryCount >= MAX_PREVIEW_RETRIES;
  const captionSourceBadge = captions ? "Burned-in" : "SRT-only";

  // Optional follow-playback scrolling triggers only when the active cue identity
  // changes (never on every timeupdate frame) and never steals keyboard focus.
  useEffect(() => {
    if (!followPlayback || !canSeek || !activeCue) {
      if (!activeCue) lastScrolledCueKeyRef.current = null;
      return;
    }
    if (lastScrolledCueKeyRef.current === activeCue.key) return;
    lastScrolledCueKeyRef.current = activeCue.key;
    const el = cueButtonRefs.current.get(activeCue.key);
    if (el && typeof el.scrollIntoView === "function") {
      const reduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
    }
  }, [followPlayback, canSeek, activeCue]);

  function isCurrentPlayerEvent(
    target: HTMLVideoElement,
    eventScope: string,
    eventAttempt: number,
  ): boolean {
    return (
      mountedRef.current &&
      activeScopeRef.current === eventScope &&
      attemptGenRef.current === eventAttempt &&
      player.current === target
    );
  }

  function readPosition(target: HTMLVideoElement | null) {
    if (!target || !Number.isFinite(target.currentTime)) return;
    setPosition(Math.max(0, target.currentTime));
  }

  function seek(seconds: number) {
    const video = player.current;
    if (!canSeek || !video) return;
    const target = clampSeekSeconds(seconds, video.duration);
    if (target === null) return;
    // Setting currentTime preserves the user's playing/paused state.
    video.currentTime = target;
    readPosition(video);
  }

  function handleRetry() {
    if (retrying || retryLockRef.current || retriesExhausted) return;
    retryLockRef.current = true;
    const nextGen = attemptGenRef.current + 1;
    attemptGenRef.current = nextGen;
    pendingFocusAfterRetryRef.current = true;
    setFocusAfterRetry(null);
    setAttempt(nextGen);
    setRetryCount((count) => count + 1);
    setRetrying(true);
    setFailed(false);
    setInvalidDuration(false);
    setReady(false);
    setPosition(0);
  }

  function handleQueryChange(nextValue: string) {
    // Local search never seeks while typing.
    setQuery(nextValue);
    setActiveMatchIndex(-1);
    setActiveCaptionMatchIndex(-1);
  }

  function handleClearSearch() {
    setQuery("");
    setActiveMatchIndex(-1);
    setActiveCaptionMatchIndex(-1);
    searchInputRef.current?.focus();
  }

  function handleStepMatch(direction: 1 | -1) {
    if (!canSeek || matches.length === 0) return;
    const nextIndex = stepMatchIndex(
      activeMatchIndex,
      matches.length,
      direction,
    );
    if (nextIndex < 0) return;
    setActiveMatchIndex(nextIndex);
    setActiveCaptionMatchIndex(-1);
    seek(matches[nextIndex].start);
  }

  function handleStepCaptionMatch(direction: 1 | -1) {
    if (!canSeek || captionMatches.length === 0) return;
    const nextIndex = stepMatchIndex(
      activeCaptionMatchIndex,
      captionMatches.length,
      direction,
    );
    if (nextIndex < 0) return;
    setActiveCaptionMatchIndex(nextIndex);
    setActiveMatchIndex(-1);
    seek(captionMatches[nextIndex].start);
  }

  const eventScope = scope;
  const eventAttempt = attempt;

  return (
    <>
      <video
        key={`${scope}:${attempt}`}
        ref={player}
        aria-label="Rendered video preview"
        className="render-player"
        controls
        preload="metadata"
        poster={posterSrc}
        src={videoSrc}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          if (!isCurrentPlayerEvent(video, eventScope, eventAttempt)) return;
          retryLockRef.current = false;
          setRetrying(false);
          if (!isValidVideoDuration(video.duration)) {
            setReady(false);
            setFailed(false);
            setInvalidDuration(true);
            if (pendingFocusAfterRetryRef.current) {
              pendingFocusAfterRetryRef.current = false;
              setFocusAfterRetry(retriesExhausted ? "limit" : "retry");
            }
            return;
          }
          setReady(true);
          setFailed(false);
          setInvalidDuration(false);
          setRetryCount(0);
          readPosition(video);
          if (pendingFocusAfterRetryRef.current) {
            pendingFocusAfterRetryRef.current = false;
            setFocusAfterRetry("scene");
          }
        }}
        onTimeUpdate={(event) => {
          const video = event.currentTarget;
          if (!isCurrentPlayerEvent(video, eventScope, eventAttempt)) return;
          readPosition(video);
        }}
        onSeeked={(event) => {
          const video = event.currentTarget;
          if (!isCurrentPlayerEvent(video, eventScope, eventAttempt)) return;
          readPosition(video);
        }}
        onEnded={(event) => {
          const video = event.currentTarget;
          if (!isCurrentPlayerEvent(video, eventScope, eventAttempt)) return;
          readPosition(video);
        }}
        onError={(event) => {
          const video = event.currentTarget;
          if (!isCurrentPlayerEvent(video, eventScope, eventAttempt)) return;
          retryLockRef.current = false;
          setRetrying(false);
          setFailed(true);
          setReady(false);
          setInvalidDuration(false);
          if (pendingFocusAfterRetryRef.current) {
            pendingFocusAfterRetryRef.current = false;
            setFocusAfterRetry(
              retryCount >= MAX_PREVIEW_RETRIES ? "limit" : "retry",
            );
          }
        }}
      />
      <section className="render-review" aria-label="Saved render navigation">
        <div className="section-top">
          <h3 ref={headingRef} tabIndex={-1}>
            Review scenes and captions
          </h3>
          <span className="muted" aria-label="Playback position">
            {timelineTime(position)}
            {current ? ` · Scene ${current.index + 1}` : ""}
          </span>
        </div>
        <p className={`field-help ${styles.wrapText}`}>
          Jump to a scene or caption in this saved render. Playback keeps its
          current playing or paused state.
          {!captions &&
            " Captions are in the SRT only; they are not burned into this video."}
        </p>

        {failed || invalidDuration ? (
          <div className={styles.alertBox}>
            <p role="alert">
              {invalidDuration
                ? "Video duration is unavailable or invalid. Retry the preview or inspect the saved file."
                : "Video could not load. Retry the preview to try again."}
            </p>
            <div className={styles.actionRow}>
              <button
                ref={retryButtonRef}
                type="button"
                className="button secondary"
                disabled={retrying || retriesExhausted}
                onClick={handleRetry}
              >
                {retrying ? "Retrying preview…" : "Retry preview"}
              </button>
              {retriesExhausted && (
                <p
                  ref={retryLimitNoticeRef}
                  tabIndex={-1}
                  className={styles.matchMeta}
                >
                  Retry limit reached for this preview. Switch renders or reopen
                  Video studio after checking your connection.
                </p>
              )}
            </div>
          </div>
        ) : !ready ? (
          <p className="field-help" role="status">
            Loading video timings…
          </p>
        ) : null}

        <div className={styles.reviewToolbar}>
          <div className={styles.searchRow}>
            <label className={styles.searchField} htmlFor={searchInputId}>
              <span>Search scenes and captions</span>
              <input
                ref={searchInputRef}
                id={searchInputId}
                type="search"
                value={query}
                maxLength={120}
                placeholder="Literal match across saved purposes and cues"
                onChange={(event) => handleQueryChange(event.target.value)}
              />
            </label>
            <div className={styles.actionRow}>
              <button
                type="button"
                className="button secondary"
                disabled={!canSeek || matches.length === 0}
                onClick={() => handleStepMatch(-1)}
              >
                Previous match
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={!canSeek || matches.length === 0}
                onClick={() => handleStepMatch(1)}
              >
                Next match
              </button>
              {trimmedQuery.length > 0 && (
                <button
                  type="button"
                  className="button secondary"
                  onClick={handleClearSearch}
                >
                  Clear search
                </button>
              )}
            </div>
          </div>
          {trimmedQuery.length > 0 && (
            <>
              <p className={styles.matchMeta} aria-live="polite">
                {matches.length === 0
                  ? "No matching scenes or captions."
                  : activeMatch
                    ? `Match ${activeMatchIndex + 1} of ${matches.length}: ${activeMatch.label} (${timelineTime(activeMatch.start)}–${timelineTime(activeMatch.end)})`
                    : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`}
              </p>
              <div
                className={styles.captionNavRow}
                role="group"
                aria-label="Matching caption navigation"
              >
                <button
                  type="button"
                  className="button secondary"
                  disabled={!canSeek || captionMatches.length === 0}
                  onClick={() => handleStepCaptionMatch(-1)}
                >
                  Previous caption match
                </button>
                <button
                  type="button"
                  className="button secondary"
                  disabled={!canSeek || captionMatches.length === 0}
                  onClick={() => handleStepCaptionMatch(1)}
                >
                  Next caption match
                </button>
                <span className={styles.sourceBadge}>{captionSourceBadge}</span>
                <span className={styles.matchMeta}>
                  {captionMatches.length === 0
                    ? matches.length > 0
                      ? "0 caption matches (scene-only match preserved)."
                      : "0 caption matches."
                    : activeCaptionMatch
                      ? `Caption match ${activeCaptionMatchIndex + 1} of ${captionMatches.length}: ${activeCaptionMatch.label} (${timelineTime(activeCaptionMatch.start)}–${timelineTime(activeCaptionMatch.end)})`
                      : `${captionMatches.length} caption ${captionMatches.length === 1 ? "match" : "matches"}`}
                </span>
              </div>
            </>
          )}
          <div className={styles.followRow}>
            <label className={styles.followToggle}>
              <input
                type="checkbox"
                checked={followPlayback}
                disabled={!canSeek}
                onChange={(event) => {
                  lastScrolledCueKeyRef.current = null;
                  setFollowPlayback(event.target.checked);
                }}
              />
              <span>Follow playback</span>
            </label>
            <span className={styles.sourceBadge}>
              {captions ? "Burned-in captions" : "SRT-only captions"}
            </span>
          </div>
          {followPlayback && (
            <p
              className={styles.activeBanner}
              data-active-caption-banner="true"
            >
              {activeCue ? (
                <>
                  <strong>Active caption:</strong> Scene{" "}
                  {activeCue.sceneIndex + 1} caption {activeCue.cueIndex + 1} (
                  {timelineTime(activeCue.start)}–{timelineTime(activeCue.end)})
                  {" · "}
                  {activeCue.text}
                </>
              ) : (
                "No active caption at this playback time (gap)."
              )}
            </p>
          )}
        </div>

        {!timelineValid ? (
          <p className={styles.matchMeta}>
            Timing unavailable for one or more scenes in this saved snapshot. No
            offsets were invented.
          </p>
        ) : trimmedQuery.length > 0 && filteredTimeline.length === 0 ? (
          <p className={styles.matchMeta}>
            Clear search to return to all saved scenes and captions.
          </p>
        ) : (
          <ol className="render-review-scenes">
            {filteredTimeline.map(
              (
                { index, scene, start, end, sceneMatched, matchedCueIndexes },
                visiblePos,
              ) => {
                const cues = sceneCaptionCues(scene);
                const isSelectedSceneMatch =
                  selectedMatchKey === `scene:${index}`;
                return (
                  <li key={index}>
                    <button
                      ref={visiblePos === 0 ? firstSceneRef : undefined}
                      className={`button review-scene ${sceneMatched ? styles.matchItem : ""} ${isSelectedSceneMatch ? styles.activeMatch : ""}`}
                      data-active-match={
                        isSelectedSceneMatch ? "true" : undefined
                      }
                      disabled={!canSeek}
                      aria-label={`Jump to scene ${index + 1}`}
                      aria-current={
                        current?.index === index ? "true" : undefined
                      }
                      onClick={() => seek(start)}
                    >
                      <b className={styles.wrapText}>
                        Scene {index + 1} · {scene.purpose || "Untitled scene"}
                      </b>
                      <small>
                        {timelineTime(start)}–{timelineTime(end)}
                      </small>
                    </button>
                    {matchedCueIndexes.length > 0 && (
                      <ul className="render-review-captions">
                        {matchedCueIndexes.map((cueIndex) => {
                          const cue = cues[cueIndex];
                          if (!cue) return null;
                          const cueKey = `${index}:${cueIndex}`;
                          const cueStart = start + cue.start;
                          const cueEnd = start + cue.end;
                          const isMatchedCue =
                            trimmedQuery.length > 0 &&
                            matchedCueIndexes.includes(cueIndex);
                          const isSelectedCaptionMatch =
                            selectedMatchKey === `caption:${cueKey}`;
                          const isPlaybackActive = activeCue?.key === cueKey;
                          return (
                            <li key={cueIndex}>
                              <button
                                ref={(el) => {
                                  if (el) cueButtonRefs.current.set(cueKey, el);
                                  else cueButtonRefs.current.delete(cueKey);
                                }}
                                className={`button review-caption ${isMatchedCue ? styles.matchItem : ""} ${isSelectedCaptionMatch ? styles.activeMatch : ""} ${followPlayback && isPlaybackActive ? styles.activePlaybackCue : ""}`}
                                data-active-match={
                                  isSelectedCaptionMatch ? "true" : undefined
                                }
                                data-playback-active={
                                  followPlayback && isPlaybackActive
                                    ? "true"
                                    : undefined
                                }
                                disabled={!canSeek}
                                aria-label={`Jump to scene ${index + 1} caption ${cueIndex + 1}`}
                                aria-current={
                                  isPlaybackActive ? "true" : undefined
                                }
                                onClick={() => seek(cueStart)}
                              >
                                <span className={styles.wrapText}>
                                  {cue.text}
                                </span>
                                <small>
                                  {timelineTime(cueStart)}–
                                  {timelineTime(cueEnd)}
                                </small>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              },
            )}
          </ol>
        )}
        <RenderCaptionSummary
          scenes={scenes}
          captions={captions}
          canSeek={canSeek}
          onJump={seek}
        />
      </section>
    </>
  );
}
