"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Check, Clock3, ShieldAlert } from "lucide-react";
import { api } from "./api-client";
import styles from "./command-center-cards.module.css";
import {
  COMMAND_CENTER_INVALID_RESPONSE_MESSAGE,
  canAccessCommandCenterTarget,
  extractWorkspaceIdFromBase,
  filterAuthorizedCommandCenterAlerts,
  getCommandCenterErrorMessage,
  isCommandCenterAccessLossStatus,
  parseAndValidateCommandCenterResponse,
  type CommandCenterAccessLossStatus,
} from "./command-center-helpers";
import {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
  canReadTimeSaved,
  formatLocalTimeInZone,
  formatMinutesHuman,
  formatTimeSavedDelta,
  type CommandCenterResponse,
  type CommandCenterTargetView,
} from "./value-helpers";

export default function CommandCenterCards({
  base,
  role,
  refreshKey,
  onNavigate,
  onOpenContent,
}: {
  base: string;
  role: string;
  refreshKey: string;
  onNavigate: (view: CommandCenterTargetView) => void;
  onOpenContent: (contentId: string) => void;
}) {
  const onboardingHeadingId = useId();
  const todaysPlanHeadingId = useId();
  const contentReadyHeadingId = useId();
  const timeSavedHeadingId = useId();
  const channelReadinessHeadingId = useId();
  const alertsHeadingId = useId();

  const expectedOrgId = extractWorkspaceIdFromBase(base);
  const [retryCount, setRetryCount] = useState(0);

  const activeScopeKey = `${base}|${role}|${refreshKey}`;
  const requestKey = `${activeScopeKey}|${retryCount}`;

  const [snapshot, setSnapshot] = useState<{
    scopeKey: string;
    data: CommandCenterResponse;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [deniedStatus, setDeniedStatus] =
    useState<CommandCenterAccessLossStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [errorScopeKey, setErrorScopeKey] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;
  const retryLockRef = useRef(false);
  const manualRetryPendingFocusRef = useRef(false);
  const onboardingHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const retryButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      retryLockRef.current = false;
    };
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const scopeAtStart = activeScopeKey;

    setSnapshot(null);
    setDeniedStatus(null);
    setErrorMessage("");
    setErrorScopeKey(null);
    setLoading(true);

    api(`${base}/command-center`, "GET", undefined, controller.signal)
      .then((raw: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          scopeAtStart !== latestScopeRef.current
        ) {
          return;
        }
        let validated: CommandCenterResponse;
        try {
          validated = parseAndValidateCommandCenterResponse(raw, {
            organizationId: expectedOrgId,
            role,
          });
        } catch {
          setSnapshot(null);
          setDeniedStatus(null);
          setErrorMessage(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE);
          setErrorScopeKey(scopeAtStart);
          setLoading(false);
          retryLockRef.current = false;
          return;
        }
        setSnapshot({ scopeKey: scopeAtStart, data: validated });
        setDeniedStatus(null);
        setErrorMessage("");
        setErrorScopeKey(null);
        setLoading(false);
        retryLockRef.current = false;
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          scopeAtStart !== latestScopeRef.current
        ) {
          return;
        }
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as { status?: number })?.status;
        setSnapshot(null);
        if (isCommandCenterAccessLossStatus(status)) {
          setDeniedStatus(status);
          setErrorMessage(getCommandCenterErrorMessage(status));
        } else {
          setDeniedStatus(null);
          setErrorMessage(getCommandCenterErrorMessage(status));
        }
        setErrorScopeKey(scopeAtStart);
        setLoading(false);
        retryLockRef.current = false;
      });

    return () => {
      controller.abort();
    };
  }, [activeScopeKey, base, expectedOrgId, requestKey, role]);

  const data =
    snapshot &&
    snapshot.scopeKey === activeScopeKey &&
    !loading &&
    !errorMessage
      ? snapshot.data
      : null;
  const activeError =
    !loading && errorScopeKey === activeScopeKey ? errorMessage : "";
  const activeDenied =
    !loading && errorScopeKey === activeScopeKey ? deniedStatus : null;

  useEffect(() => {
    if (!manualRetryPendingFocusRef.current || loading) return;
    manualRetryPendingFocusRef.current = false;
    requestAnimationFrame(() => {
      if (data) {
        onboardingHeadingRef.current?.focus();
      } else if (activeError && activeDenied === null) {
        retryButtonRef.current?.focus();
      }
    });
  }, [activeDenied, activeError, data, loading]);

  const handleRetry = () => {
    if (loading || retryLockRef.current || activeDenied !== null) return;
    retryLockRef.current = true;
    manualRetryPendingFocusRef.current = true;
    setRetryCount((n) => n + 1);
  };

  const visibleAlerts = data
    ? filterAuthorizedCommandCenterAlerts(data.alerts, role)
    : [];
  const timeSavedRoleAllowed = canReadTimeSaved(role);

  return (
    <div className={styles.commandSection} aria-busy={loading}>
      {loading && (
        <section className="panel" role="status">
          Loading workspace readiness, today&apos;s plan, and time saved…
        </section>
      )}

      {activeError && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            {activeError}
          </div>
          {activeDenied === null && (
            <button
              ref={retryButtonRef}
              type="button"
              className="button"
              disabled={loading}
              onClick={handleRetry}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {data && (
        <>
          <section className="panel" aria-labelledby={onboardingHeadingId}>
            <div className="section-top">
              <div>
                <h2
                  id={onboardingHeadingId}
                  ref={onboardingHeadingRef}
                  tabIndex={-1}
                >
                  Workspace onboarding journey
                </h2>
                <p className="muted">
                  End-to-end progress from business foundation through first
                  confirmed publication.
                </p>
              </div>
              <span className="pill">
                {data.onboarding.completedCount} of {data.onboarding.totalCount}{" "}
                stages ({data.onboarding.percent}%)
              </span>
            </div>

            <progress
              className={styles.progressBar}
              aria-label="Workspace onboarding stages completed"
              max={data.onboarding.totalCount}
              value={data.onboarding.completedCount}
            />

            <div className={styles.milestoneGrid}>
              {data.onboarding.milestones.map((m) => (
                <article key={m.id} className={styles.milestoneCard}>
                  <div className={styles.milestoneHead}>
                    <span>
                      {m.order}. {m.label}
                    </span>
                    <span className="pill">
                      {m.done ? (
                        <>
                          <Check size={12} aria-hidden="true" /> Done
                        </>
                      ) : m.status === "IN_PROGRESS" ? (
                        "In progress"
                      ) : (
                        "Next"
                      )}
                    </span>
                  </div>
                  <small className="muted">{m.detail}</small>
                  {canAccessCommandCenterTarget(m.targetView, role) && (
                    <button
                      type="button"
                      className={`text-button ${styles.milestoneAction}`}
                      onClick={() => onNavigate(m.targetView)}
                    >
                      {m.actionLabel}{" "}
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>

          <div className={styles.commandDualGrid}>
            <section className="panel" aria-labelledby={todaysPlanHeadingId}>
              <div className="section-top">
                <h2 id={todaysPlanHeadingId}>Today&apos;s plan</h2>
                <span className="pill">
                  {data.today.localDate} ({data.today.timezone})
                </span>
              </div>
              <p className="muted">
                {data.todaysPlan.scheduledTodayCount} scheduled publish item(s)
                due today
                {data.todaysPlan.scheduledTodayCount >
                data.todaysPlan.schedules.length
                  ? ` (showing next ${data.todaysPlan.schedules.length})`
                  : ""}{" "}
                · {data.todaysPlan.plannedTodayCount} planned draft(s) ·{" "}
                {data.todaysPlan.contentInReviewCount} content item(s) in review
                · {data.todaysPlan.aiAwaitingReviewCount} AI output(s) awaiting
                review
              </p>
              {data.todaysPlan.schedules.length === 0 ? (
                <p className="muted">
                  No scheduled dispatches due today in {data.today.timezone}.
                </p>
              ) : (
                <ul className={styles.listCompact}>
                  {data.todaysPlan.schedules.map((item) => (
                    <li key={item.id} className={styles.listRow}>
                      <div className={styles.rowBody}>
                        <strong>{item.contentTitle}</strong>
                        <div className="muted">
                          {item.platform} ·{" "}
                          {formatLocalTimeInZone(
                            item.dueAt,
                            data.today.timezone,
                          )}{" "}
                          · {item.status}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="text-button"
                        aria-label={`Open ${item.contentTitle}`}
                        onClick={() => onOpenContent(item.contentId)}
                      >
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className={styles.cardFooter}>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onNavigate("calendar")}
                >
                  Open Calendar <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </section>

            <section className="panel" aria-labelledby={contentReadyHeadingId}>
              <div className="section-top">
                <h2 id={contentReadyHeadingId}>Content ready</h2>
                <span className="pill">
                  {data.contentReady.approvedContentCount} approved
                </span>
              </div>
              <p className="muted">
                {data.contentReady.approvedRenderCount} approved render(s) ·{" "}
                {data.contentReady.preparedIntentsCount} prepared publication
                intent(s)
              </p>
              {data.contentReady.items.length === 0 ? (
                <p className="muted">
                  No approved content items yet. Approve a draft in Content
                  library to prepare renders and publishing.
                </p>
              ) : (
                <ul className={styles.listCompact}>
                  {data.contentReady.items.map((item) => (
                    <li key={item.id} className={styles.listRow}>
                      <div className={styles.rowBody}>
                        <strong>{item.title}</strong>
                        <div className="muted">
                          {item.platform} · rev {item.revision}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="text-button"
                        aria-label={`Inspect ${item.title}`}
                        onClick={() => onOpenContent(item.id)}
                      >
                        Inspect
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className={styles.cardFooter}>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onNavigate("content")}
                >
                  Open Content library{" "}
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </section>

            <section className="panel" aria-labelledby={timeSavedHeadingId}>
              <div className="section-top">
                <h2 id={timeSavedHeadingId}>Time saved</h2>
                <Clock3 size={18} aria-hidden="true" />
              </div>
              {data.timeSaved.availableForRole && timeSavedRoleAllowed ? (
                <>
                  <strong className={styles.kpiValue}>
                    {formatMinutesHuman(
                      data.timeSaved.current.netTimeSavedMinutes,
                    )}
                  </strong>
                  <p className="muted">
                    Last 30 days net saved (Measured manual{" "}
                    {formatMinutesHuman(
                      data.timeSaved.current.measuredEstimatedManualMinutes,
                    )}{" "}
                    minus measured OS{" "}
                    {formatMinutesHuman(
                      data.timeSaved.current.measuredOsMinutes,
                    )}
                    , coverage {data.timeSaved.current.measuredTimingItems}/
                    {data.timeSaved.current.itemCount}) · Historical all-time:{" "}
                    {formatMinutesHuman(
                      data.timeSaved.historical.netTimeSavedMinutes,
                    )}
                  </p>
                  <p className="muted">
                    {formatTimeSavedDelta(data.timeSaved.comparison)}
                  </p>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onNavigate("time-saved")}
                  >
                    Open Time Saved engine{" "}
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </>
              ) : (
                <p className="muted">
                  {!data.timeSaved.availableForRole
                    ? data.timeSaved.reason
                    : "Time saved operational telemetry is available to workspace staff roles only."}
                </p>
              )}
            </section>

            {data.socialHealth && (
              <section
                className="panel"
                aria-labelledby={channelReadinessHeadingId}
              >
                <div className="section-top">
                  <h2 id={channelReadinessHeadingId}>Channel readiness</h2>
                  {data.socialHealth.availableForRole &&
                    timeSavedRoleAllowed && (
                      <span className="pill">
                        {data.socialHealth.needsAttentionCount > 0
                          ? `${data.socialHealth.needsAttentionCount} need attention`
                          : data.socialHealth.expiringSoonCount > 0
                            ? `${data.socialHealth.expiringSoonCount} expiring soon`
                            : data.socialHealth.linkedCount === 0
                              ? "No channel linked"
                              : "Locally eligible"}
                      </span>
                    )}
                </div>
                {data.socialHealth.availableForRole && timeSavedRoleAllowed ? (
                  <>
                    <div className={styles.readinessStats}>
                      <span className="pill">
                        Linked: {data.socialHealth.linkedCount}
                      </span>
                      <span className="pill">
                        Locally eligible:{" "}
                        {data.socialHealth.locallyEligibleCount}
                      </span>
                      <span className="pill">
                        Needs attention: {data.socialHealth.needsAttentionCount}
                      </span>
                      {data.socialHealth.expiringSoonCount > 0 && (
                        <span className="pill">
                          Expiring within{" "}
                          {data.socialHealth.expiringWindowHours}h:{" "}
                          {data.socialHealth.expiringSoonCount}
                        </span>
                      )}
                    </div>
                    {data.socialHealth.needsAttentionCount > 0 && (
                      <ul
                        className={styles.reasonList}
                        aria-label="Channel readiness issues"
                      >
                        {data.socialHealth.reasons.unsupportedProvider > 0 && (
                          <li>
                            {data.socialHealth.reasons.unsupportedProvider}{" "}
                            unsupported provider
                          </li>
                        )}
                        {data.socialHealth.reasons.refreshUncertain > 0 && (
                          <li>
                            {data.socialHealth.reasons.refreshUncertain} refresh
                            uncertain (reconnect required)
                          </li>
                        )}
                        {data.socialHealth.reasons.grantExpired > 0 && (
                          <li>
                            {data.socialHealth.reasons.grantExpired} grant
                            expired (reconnect required)
                          </li>
                        )}
                        {data.socialHealth.reasons.accessTokenExpired > 0 && (
                          <li>
                            {data.socialHealth.reasons.accessTokenExpired}{" "}
                            access token expired or missing
                          </li>
                        )}
                        {data.socialHealth.reasons.missingUploadScope > 0 && (
                          <li>
                            {data.socialHealth.reasons.missingUploadScope}{" "}
                            missing YouTube upload permission
                          </li>
                        )}
                      </ul>
                    )}
                    <p className="muted">
                      {data.socialHealth.linkedCount === 0
                        ? "Link a YouTube channel in Connections before upload review."
                        : "Having a linked account does not guarantee upload review readiness. Expired access does not confirm provider revocation; live provider status is not verified here."}
                      {data.socialHealth.unknownRefreshExpiryCount > 0
                        ? ` ${data.socialHealth.unknownRefreshExpiryCount} eligible channel(s) have unknown refresh expiry.`
                        : ""}
                    </p>
                    <div className={styles.cardFooter}>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onNavigate("integrations")}
                      >
                        Open Connections{" "}
                        <ArrowRight size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="muted">
                    {!data.socialHealth.availableForRole
                      ? data.socialHealth.reason
                      : "Social channel readiness counts are restricted to workspace staff."}
                  </p>
                )}
              </section>
            )}
          </div>

          <section className="panel" aria-labelledby={alertsHeadingId}>
            <div className="section-top">
              <h2 id={alertsHeadingId}>
                Important alerts &amp; growth telemetry
              </h2>
              <ShieldAlert size={18} aria-hidden="true" />
            </div>
            <div className={styles.listCompact}>
              {visibleAlerts.length === 0 ? (
                <p className="muted">
                  All onboarding stages are complete and no workspace alerts
                  require attention.
                </p>
              ) : (
                visibleAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={styles.alertCard}
                    data-severity={alert.severity}
                  >
                    <div className={styles.rowBody}>
                      <strong>{alert.title}</strong>{" "}
                      {alert.severity === "critical" && (
                        <span className={styles.badgeCritical}>Critical</span>
                      )}
                      <div className="muted">{alert.detail}</div>
                    </div>
                    <button
                      type="button"
                      className="button"
                      onClick={() => onNavigate(alert.targetView)}
                    >
                      {alert.actionLabel}
                    </button>
                  </div>
                ))
              )}
            </div>
            <p className={`muted ${styles.externalNote}`}>
              <strong>Growth &amp; external performance:</strong>{" "}
              {data.externalMetrics.reason ||
                EXTERNAL_GROWTH_UNAVAILABLE_NOTICE}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
