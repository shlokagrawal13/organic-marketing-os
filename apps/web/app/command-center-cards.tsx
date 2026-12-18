"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, Clock3, ShieldAlert } from "lucide-react";
import { api } from "./api-client";
import styles from "./value-workspace.module.css";
import {
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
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
  const [data, setData] = useState<CommandCenterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    setData(null);
    setError("");
  }, [base, role]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError("");

    api(`${base}/command-center`, "GET", undefined, controller.signal)
      .then((res: CommandCenterResponse) => {
        if (!active || controller.signal.aborted) return;
        setData(res);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setData(null);
        setError(
          err instanceof Error
            ? err.message
            : "Could not load workspace readiness and time saved summary.",
        );
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [base, role, refreshKey, retryCount]);

  return (
    <div className={styles.commandSection}>
      {loading && (
        <section className="panel" aria-live="polite" role="status">
          Loading workspace readiness, today&apos;s plan, and time saved…
        </section>
      )}

      {error && (
        <div className="alert error" role="alert">
          <span>{error}</span>{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => setRetryCount((n) => n + 1)}
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && data && (
        <>
          <section
            className="panel"
            aria-labelledby="onboarding-journey-heading"
          >
            <div className="section-top">
              <div>
                <h2 id="onboarding-journey-heading">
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
              aria-label="Workspace onboarding stages completed"
              max={data.onboarding.totalCount}
              value={data.onboarding.completedCount}
              style={{ width: "100%", marginBottom: "0.75rem" }}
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
                  <button
                    type="button"
                    className={`text-button ${styles.milestoneAction}`}
                    onClick={() => onNavigate(m.targetView)}
                  >
                    {m.actionLabel} <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </article>
              ))}
            </div>
          </section>

          <div className={styles.commandDualGrid}>
            <section className="panel" aria-labelledby="todays-plan-heading">
              <div className="section-top">
                <h2 id="todays-plan-heading">Today&apos;s plan</h2>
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
                      <div>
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
                        onClick={() => onOpenContent(item.contentId)}
                      >
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div style={{ marginTop: "0.75rem" }}>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onNavigate("calendar")}
                >
                  Open Calendar <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
            </section>

            <section className="panel" aria-labelledby="content-ready-heading">
              <div className="section-top">
                <h2 id="content-ready-heading">Content ready</h2>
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
                      <div>
                        <strong>{item.title}</strong>
                        <div className="muted">
                          {item.platform} · rev {item.revision}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => onOpenContent(item.id)}
                      >
                        Inspect
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div style={{ marginTop: "0.75rem" }}>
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

            <section
              className="panel"
              aria-labelledby="time-saved-summary-heading"
            >
              <div className="section-top">
                <h2 id="time-saved-summary-heading">Time saved</h2>
                <Clock3 size={18} aria-hidden="true" />
              </div>
              {data.timeSaved.availableForRole ? (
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
                <p className="muted">{data.timeSaved.reason}</p>
              )}
            </section>
          </div>

          <section className="panel" aria-labelledby="important-alerts-heading">
            <div className="section-top">
              <h2 id="important-alerts-heading">
                Important alerts &amp; growth telemetry
              </h2>
              <ShieldAlert size={18} aria-hidden="true" />
            </div>
            <div className={styles.listCompact}>
              {data.alerts.length === 0 ? (
                <p className="muted">
                  All onboarding stages are complete and no workspace alerts
                  require attention.
                </p>
              ) : (
                data.alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={styles.alertCard}
                    data-severity={alert.severity}
                  >
                    <div>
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
            <p className="muted" style={{ marginTop: "0.75rem" }}>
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
