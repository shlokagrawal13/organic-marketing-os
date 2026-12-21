"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { api } from "./api-client";
import type { SearchResult } from "./workspace-search";
import {
  describeAttemptStatus,
  describeScheduleStatus,
  parseYoutubePublishingStatus,
  type YoutubePublishingStatus,
} from "../../../packages/core/publication-status";
import styles from "./publication-search-detail.module.css";

const preparationSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  contentId: z.string().uuid(),
  contentRevision: z.number().int().positive(),
  platform: z.string().min(1),
  status: z.enum(["PREPARED", "INVALIDATED", "CANCELED"]),
  snapshot: z.object({ title: z.unknown().optional() }),
  canViewYoutubePublishingStatus: z.boolean().optional(),
});
type Preparation = z.infer<typeof preparationSchema>;

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString()
    : "Unavailable";
}

function badgeModifier(category: string): string {
  switch (category) {
    case "pending":
      return styles.statusBadgePending;
    case "unknown":
      return styles.statusBadgeUnknown;
    case "confirmed":
      return styles.statusBadgeConfirmed;
    case "failed":
      return styles.statusBadgeFailed;
    case "canceled":
      return styles.statusBadgeCanceled;
    case "unavailable":
      return styles.statusBadgeUnavailable;
    default:
      return styles.statusBadgeNone;
  }
}

export default function PublicationSearchDetail({
  base,
  id,
  onBack,
  onUnavailable,
  onOpenContent,
}: {
  base: string;
  id: string;
  onBack: () => void;
  onUnavailable: () => void;
  onOpenContent: (result: SearchResult) => void;
}) {
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [statusDenied, setStatusDenied] = useState(false);
  const [publishingStatus, setPublishingStatus] =
    useState<YoutubePublishingStatus | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const statusToggle = useRef<HTMLButtonElement>(null);
  const prepGeneration = useRef(0);
  const statusGeneration = useRef(0);
  const statusController = useRef<AbortController | null>(null);
  const statusLockRef = useRef(false);
  const activeScope = useRef(`${base}|${id}`);
  activeScope.current = `${base}|${id}`;
  const [prepLoading, setPrepLoading] = useState(true);
  const returnFocusToToggle = useRef(false);
  const focusStatusOnOpen = useRef(false);

  const abortStatusRequest = useCallback(() => {
    statusGeneration.current += 1;
    statusLockRef.current = false;
    statusController.current?.abort();
    statusController.current = null;
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, [base, id]);

  useEffect(() => {
    const scopeAtStart = `${base}|${id}`;
    const currentPrep = ++prepGeneration.current;
    const controller = new AbortController();
    setPrepLoading(true);
    setPreparation(null);
    setError("");
    setStatusOpen(false);
    setStatusBusy(false);
    setStatusError("");
    setStatusDenied(false);
    setPublishingStatus(null);
    abortStatusRequest();

    api(
      `${base}/publication-intents/${id}`,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
      .then((data) => {
        if (
          controller.signal.aborted ||
          currentPrep !== prepGeneration.current ||
          scopeAtStart !== activeScope.current
        )
          return;
        const parsed = preparationSchema.safeParse(data);
        if (
          !parsed.success ||
          parsed.data.id !== id ||
          base !== "/workspaces/" + parsed.data.organizationId
        ) {
          setPreparation(null);
          setError("Could not verify this publication preparation.");
          setPrepLoading(false);
          return;
        }
        setPreparation(parsed.data);
        setPrepLoading(false);
      })
      .catch((e) => {
        if (
          controller.signal.aborted ||
          currentPrep !== prepGeneration.current ||
          scopeAtStart !== activeScope.current
        )
          return;
        if ([401, 403, 404].includes(e?.status)) {
          setPreparation(null);
          setError("");
          setPrepLoading(false);
          onUnavailable();
          return;
        }
        setPreparation(null);
        setError("Could not load this publication preparation.");
        setPrepLoading(false);
      });
    return () => {
      prepGeneration.current += 1;
      controller.abort();
      abortStatusRequest();
    };
  }, [base, id, attempt, onUnavailable, abortStatusRequest]);

  useEffect(() => {
    if (statusOpen && focusStatusOnOpen.current) {
      focusStatusOnOpen.current = false;
      statusHeading.current?.focus();
      return;
    }
    if (!statusOpen && returnFocusToToggle.current) {
      returnFocusToToggle.current = false;
      if (!statusDenied && statusToggle.current) {
        statusToggle.current.focus();
      } else {
        heading.current?.focus();
      }
    }
  }, [statusOpen, statusDenied]);

  const loadPublishingStatus = useCallback(
    async (target: Preparation) => {
      if (
        statusLockRef.current ||
        target.id !== id ||
        base !== "/workspaces/" + target.organizationId
      ) {
        return;
      }
      abortStatusRequest();
      statusLockRef.current = true;
      const scopeAtStart = `${base}|${id}`;
      const current = ++statusGeneration.current;
      const controller = new AbortController();
      statusController.current = controller;
      setStatusBusy(true);
      setStatusError("");
      setPublishingStatus(null);
      try {
        const raw: unknown = await api(
          `${base}/publication-intents/${encodeURIComponent(target.id)}/youtube-status`,
          "GET",
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        );
        if (
          controller.signal.aborted ||
          current !== statusGeneration.current ||
          scopeAtStart !== activeScope.current
        ) {
          return;
        }
        const parsed = parseYoutubePublishingStatus(raw, {
          organizationId: target.organizationId,
          intentId: target.id,
          contentId: target.contentId,
          contentRevision: target.contentRevision,
        });
        if (!parsed.ok) {
          setStatusError(
            "Could not verify YouTube publishing status for this preparation.",
          );
          return;
        }
        setPublishingStatus(parsed.data);
      } catch (e) {
        if (
          controller.signal.aborted ||
          current !== statusGeneration.current ||
          scopeAtStart !== activeScope.current
        ) {
          return;
        }
        const statusCode = (e as { status?: number })?.status;
        if (statusCode === 403) {
          setStatusDenied(true);
          setStatusOpen(false);
          setPublishingStatus(null);
          setStatusError(
            "Your workspace role does not allow viewing YouTube publishing status.",
          );
          heading.current?.focus();
          return;
        }
        if (statusCode === 401 || statusCode === 404) {
          setStatusOpen(false);
          setPublishingStatus(null);
          setStatusError("");
          onUnavailable();
          return;
        }
        setStatusError("Could not load YouTube publishing status. Try again.");
      } finally {
        if (current === statusGeneration.current) {
          statusLockRef.current = false;
          statusController.current = null;
          setStatusBusy(false);
        }
      }
    },
    [abortStatusRequest, base, id, onUnavailable],
  );

  const hidePublishingStatus = useCallback(() => {
    abortStatusRequest();
    setStatusBusy(false);
    setStatusError("");
    setPublishingStatus(null);
    returnFocusToToggle.current = true;
    setStatusOpen(false);
  }, [abortStatusRequest]);

  const canViewStatus = Boolean(
    preparation &&
    preparation.platform === "YouTube" &&
    preparation.canViewYoutubePublishingStatus === true &&
    !statusDenied,
  );

  const title =
    typeof preparation?.snapshot?.title === "string"
      ? preparation.snapshot.title
      : "Untitled preparation";

  const scheduleSummary = publishingStatus?.schedule ?? null;
  const attemptSummary = publishingStatus?.attempt ?? null;
  const scheduleMeta =
    scheduleSummary?.state === "RECORDED"
      ? describeScheduleStatus(scheduleSummary.record.status)
      : null;
  const attemptMeta =
    attemptSummary?.state === "RECORDED"
      ? describeAttemptStatus(attemptSummary.record.status)
      : null;

  return (
    <section
      className={`panel workspace-search-panel ${styles.detailSection}`}
      aria-label="Publication preparation details"
      aria-busy={prepLoading || undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        if (statusOpen) {
          hidePublishingStatus();
        } else {
          abortStatusRequest();
          onBack();
        }
      }}
    >
      <button
        className="text-button"
        type="button"
        onClick={() => {
          abortStatusRequest();
          onBack();
        }}
      >
        Back to search results
      </button>
      <h1 ref={heading} tabIndex={-1}>
        Publication preparation
      </h1>
      <p>
        This saved preparation is not evidence of a successful external post.
        Upload attempts and schedules require their separate review.
      </p>
      {error ? (
        <div className="alert error">
          <span role="alert">{error}</span>{" "}
          <button
            className="button"
            type="button"
            disabled={prepLoading}
            onClick={() => {
              heading.current?.focus();
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Retry preparation
          </button>
        </div>
      ) : prepLoading || !preparation ? (
        <p role="status">Loading publication preparation…</p>
      ) : (
        <>
          <h2>{title}</h2>
          <dl>
            <dt>Preparation ID</dt>
            <dd>{preparation.id}</dd>
            <dt>Preparation status</dt>
            <dd>{preparation.status}</dd>
            <dt>Saved content revision</dt>
            <dd>{preparation.contentRevision}</dd>
            <dt>Platform</dt>
            <dd>{preparation.platform}</dd>
          </dl>
          <p>
            The linked content may have changed since this preparation was
            saved.
          </p>
          <div className={styles.actionRow}>
            <button
              className="button"
              type="button"
              onClick={() => {
                abortStatusRequest();
                onOpenContent({
                  kind: "content",
                  id: preparation.contentId,
                  title,
                  summary: "",
                  status: preparation.status,
                  archived: false,
                });
              }}
            >
              Open current content
            </button>
            {canViewStatus && (
              <button
                ref={statusToggle}
                className="button"
                type="button"
                aria-expanded={statusOpen}
                onClick={() => {
                  if (statusOpen) {
                    hidePublishingStatus();
                    return;
                  }
                  focusStatusOnOpen.current = true;
                  setStatusOpen(true);
                  void loadPublishingStatus(preparation);
                }}
              >
                {statusOpen
                  ? "Hide publishing status"
                  : "View publishing status"}
              </button>
            )}
          </div>
          {statusDenied && statusError && (
            <div className="alert error" role="alert">
              {statusError}
            </div>
          )}
          {statusOpen && canViewStatus && (
            <section
              className={styles.statusSection}
              aria-label="YouTube publishing status"
            >
              <h3
                ref={statusHeading}
                className={styles.statusHeading}
                tabIndex={-1}
              >
                YouTube publishing status
              </h3>
              <p className={styles.scopeNotice}>
                Read-only internal ledger status for saved revision{" "}
                {preparation.contentRevision}. Live YouTube status is not
                checked here, and no upload or schedule action is performed.
              </p>
              {statusBusy ? (
                <p role="status">Loading YouTube publishing status…</p>
              ) : statusError ? (
                <div className="alert error">
                  <p role="alert">{statusError}</p>
                  <div className={styles.actionRow}>
                    <button
                      className="button"
                      type="button"
                      disabled={statusBusy}
                      onClick={() => void loadPublishingStatus(preparation)}
                    >
                      Retry publishing status
                    </button>
                    <button
                      className="button"
                      type="button"
                      onClick={hidePublishingStatus}
                    >
                      Hide publishing status
                    </button>
                  </div>
                </div>
              ) : publishingStatus ? (
                <>
                  {publishingStatus.historicalContentChanged && (
                    <p className={styles.scopeNotice} role="status">
                      The linked draft has moved past saved revision{" "}
                      {publishingStatus.contentRevision}. Showing preserved
                      historical publishing records for that revision.
                    </p>
                  )}
                  <div className={styles.statusGrid}>
                    <article
                      className={styles.statusCard}
                      aria-label="Scheduled upload status"
                    >
                      <div className={styles.cardHeader}>
                        <h4 className={styles.cardTitle}>Scheduled upload</h4>
                        <span
                          className={`${styles.statusBadge} ${badgeModifier(
                            scheduleSummary?.state === "RECORDED" &&
                              scheduleMeta
                              ? scheduleMeta.category
                              : scheduleSummary?.state === "UNAVAILABLE"
                                ? "unavailable"
                                : "none",
                          )}`}
                        >
                          {scheduleSummary?.state === "RECORDED"
                            ? scheduleSummary.record.status
                            : scheduleSummary?.state === "UNAVAILABLE"
                              ? "UNAVAILABLE"
                              : "NONE"}
                        </span>
                      </div>
                      {scheduleSummary?.state === "NONE" && (
                        <p className={styles.statusGuidance}>
                          No scheduled upload recorded for this preparation.
                        </p>
                      )}
                      {scheduleSummary?.state === "UNAVAILABLE" && (
                        <p className={styles.statusGuidance}>
                          Schedule status is unavailable or could not be
                          verified for this preparation.
                        </p>
                      )}
                      {scheduleSummary?.state === "RECORDED" &&
                        scheduleMeta && (
                          <>
                            <p className={styles.statusLabel}>
                              {scheduleMeta.label}
                            </p>
                            <p className={styles.statusGuidance}>
                              {scheduleMeta.guidance}
                            </p>
                            <dl className={styles.metaList}>
                              <div className={styles.metaRow}>
                                <dt>Schedule ID</dt>
                                <dd>{scheduleSummary.record.id}</dd>
                              </div>
                              <div className={styles.metaRow}>
                                <dt>Due at</dt>
                                <dd>
                                  {formatTimestamp(
                                    scheduleSummary.record.dueAt,
                                  )}
                                </dd>
                              </div>
                              <div className={styles.metaRow}>
                                <dt>Recorded at</dt>
                                <dd>
                                  {formatTimestamp(
                                    scheduleSummary.record.createdAt,
                                  )}
                                </dd>
                              </div>
                              {scheduleSummary.record.claimedAt && (
                                <div className={styles.metaRow}>
                                  <dt>Claimed at</dt>
                                  <dd>
                                    {formatTimestamp(
                                      scheduleSummary.record.claimedAt,
                                    )}
                                  </dd>
                                </div>
                              )}
                              {scheduleSummary.record.completedAt && (
                                <div className={styles.metaRow}>
                                  <dt>Completed at</dt>
                                  <dd>
                                    {formatTimestamp(
                                      scheduleSummary.record.completedAt,
                                    )}
                                  </dd>
                                </div>
                              )}
                            </dl>
                          </>
                        )}
                    </article>

                    <article
                      className={styles.statusCard}
                      aria-label="Upload attempt status"
                    >
                      <div className={styles.cardHeader}>
                        <h4 className={styles.cardTitle}>Upload attempt</h4>
                        <span
                          className={`${styles.statusBadge} ${badgeModifier(
                            attemptSummary?.state === "RECORDED" && attemptMeta
                              ? attemptMeta.category
                              : attemptSummary?.state === "UNAVAILABLE"
                                ? "unavailable"
                                : "none",
                          )}`}
                        >
                          {attemptSummary?.state === "RECORDED"
                            ? attemptSummary.record.status
                            : attemptSummary?.state === "UNAVAILABLE"
                              ? "UNAVAILABLE"
                              : "NONE"}
                        </span>
                      </div>
                      {attemptSummary?.state === "NONE" && (
                        <p className={styles.statusGuidance}>
                          No upload attempt recorded for this preparation.
                        </p>
                      )}
                      {attemptSummary?.state === "UNAVAILABLE" && (
                        <p className={styles.statusGuidance}>
                          Upload attempt status is unavailable or could not be
                          verified for this preparation.
                        </p>
                      )}
                      {attemptSummary?.state === "RECORDED" && attemptMeta && (
                        <>
                          <p className={styles.statusLabel}>
                            {attemptMeta.label}
                          </p>
                          <p className={styles.statusGuidance}>
                            {attemptMeta.guidance}
                          </p>
                          <dl className={styles.metaList}>
                            <div className={styles.metaRow}>
                              <dt>Attempt ID</dt>
                              <dd>{attemptSummary.record.id}</dd>
                            </div>
                            <div className={styles.metaRow}>
                              <dt>Recorded at</dt>
                              <dd>
                                {formatTimestamp(
                                  attemptSummary.record.createdAt,
                                )}
                              </dd>
                            </div>
                            {attemptSummary.record.startedAt && (
                              <div className={styles.metaRow}>
                                <dt>Started at</dt>
                                <dd>
                                  {formatTimestamp(
                                    attemptSummary.record.startedAt,
                                  )}
                                </dd>
                              </div>
                            )}
                            {attemptSummary.record.completedAt && (
                              <div className={styles.metaRow}>
                                <dt>Completed at</dt>
                                <dd>
                                  {formatTimestamp(
                                    attemptSummary.record.completedAt,
                                  )}
                                </dd>
                              </div>
                            )}
                          </dl>
                        </>
                      )}
                    </article>
                  </div>
                  <div className={styles.actionRow}>
                    <button
                      className="button"
                      type="button"
                      disabled={statusBusy}
                      onClick={() => void loadPublishingStatus(preparation)}
                    >
                      Refresh publishing status
                    </button>
                    <button
                      className="button"
                      type="button"
                      onClick={hidePublishingStatus}
                    >
                      Hide publishing status
                    </button>
                  </div>
                </>
              ) : null}
            </section>
          )}
        </>
      )}
    </section>
  );
}
