"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, LoaderCircle, RotateCcw } from "lucide-react";
import { api } from "./api-client";
import { downloadCsvReport } from "./analytics-helpers";
import {
  findForbiddenAlertFields,
  serializeAlertsCsvReport,
  type WorkspaceAlertItem,
} from "../../../packages/core/alerts";
import styles from "./workspace-alerts.module.css";

interface AlertsResponse {
  readOnly: boolean;
  checkedAt: string;
  lookbackHours: number;
  role: string;
  includeFinancial: boolean;
  summary: {
    totalSignals: number;
    activeCount: number;
    criticalCount: number;
    warningCount: number;
    restrictedCount: number;
    unavailableCount: number;
  };
  alerts: WorkspaceAlertItem[];
}

export default function WorkspaceAlertsView({
  base,
  active,
}: {
  base: string;
  active: boolean;
}) {
  const [lookbackHours, setLookbackHours] = useState<number>(24);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    scopeKey: string;
    data: AlertsResponse;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [restrictedNotice, setRestrictedNotice] = useState("");

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const lookbackSelectId = useId();

  const scopeKey = JSON.stringify([base, lookbackHours, reloadNonce]);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;

  const cancelInFlight = useCallback(() => {
    seqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelInFlight();
    };
  }, [cancelInFlight]);

  useEffect(() => {
    if (!active) {
      cancelInFlight();
      setSnapshot(null);
      setLoading(false);
      setError("");
      setRestrictedNotice("");
      return;
    }

    const requestSeq = ++seqRef.current;
    const expectedScope = scopeKey;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setError("");
    setRestrictedNotice("");

    void (async () => {
      try {
        const res = (await api(
          `${base}/alerts?lookbackHours=${lookbackHours}`,
          "GET",
          undefined,
          controller.signal,
        )) as AlertsResponse;

        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          requestSeq !== seqRef.current ||
          scopeRef.current !== expectedScope
        ) {
          return;
        }

        const leaked = findForbiddenAlertFields(res);
        if (leaked.length > 0) {
          throw new Error(
            `Blocked alerts response with sensitive fields: ${leaked.join(", ")}`,
          );
        }

        setSnapshot({ scopeKey: expectedScope, data: res });
      } catch (err) {
        if (
          !mountedRef.current ||
          (err as Error)?.name === "AbortError" ||
          controller.signal.aborted ||
          requestSeq !== seqRef.current
        ) {
          return;
        }
        const status = (err as { status?: number })?.status;
        if (status === 403 || status === 404) {
          setSnapshot(null);
          setRestrictedNotice(
            "Workspace operational alerts are unavailable for this role or workspace.",
          );
          return;
        }
        setSnapshot(null);
        setError((err as Error).message || "Unable to load workspace alerts.");
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
        if (mountedRef.current && requestSeq === seqRef.current) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelInFlight();
    };
  }, [active, base, cancelInFlight, lookbackHours, scopeKey]);

  const currentData =
    snapshot?.scopeKey === scopeKey && !restrictedNotice ? snapshot.data : null;

  function handleExportCsv() {
    if (!currentData) return;
    const csv = serializeAlertsCsvReport({
      generatedAt: new Date().toISOString(),
      role: currentData.role,
      lookbackHours: currentData.lookbackHours,
      activeCount: currentData.summary.activeCount,
      restrictedCount: currentData.summary.restrictedCount,
      alerts: currentData.alerts,
    });
    downloadCsvReport("workspace-alerts.csv", csv);
  }

  return (
    <div className={styles.alertsContainer}>
      <div className={styles.alertsHeaderBar}>
        <label htmlFor={lookbackSelectId} className="notification-filter">
          <span>Window</span>
          <select
            id={lookbackSelectId}
            value={String(lookbackHours)}
            onChange={(e) => setLookbackHours(Number(e.target.value))}
          >
            <option value="24">Last 24h</option>
            <option value="72">Last 72h</option>
            <option value="168">Last 7d</option>
          </select>
        </label>

        <div className={styles.alertsActions}>
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            <RotateCcw size={14} aria-hidden="true" />
            Refresh alerts
          </button>
          <button
            type="button"
            className="button"
            disabled={!currentData || loading}
            onClick={handleExportCsv}
          >
            <Download size={14} aria-hidden="true" />
            Export alerts CSV
          </button>
        </div>
      </div>

      {restrictedNotice && (
        <div className="notification-empty" role="status">
          {restrictedNotice}
        </div>
      )}

      {error && (
        <p className="notification-error" role="alert">
          {error}
        </p>
      )}

      {loading && !currentData ? (
        <div className="notification-empty" role="status">
          <LoaderCircle className="spin" size={18} aria-hidden="true" />{" "}
          Evaluating workspace operational alerts…
        </div>
      ) : (
        currentData && (
          <>
            <div className={styles.alertsPills} role="status">
              <span className="pill">
                Active: {currentData.summary.activeCount} /{" "}
                {currentData.summary.totalSignals}
              </span>
              {currentData.summary.criticalCount > 0 && (
                <span className="pill">
                  Critical: {currentData.summary.criticalCount}
                </span>
              )}
              {currentData.summary.restrictedCount > 0 && (
                <span className="pill">
                  Restricted: {currentData.summary.restrictedCount}
                </span>
              )}
              {currentData.summary.unavailableCount > 0 && (
                <span className="pill">
                  Unavailable: {currentData.summary.unavailableCount}
                </span>
              )}
            </div>

            <ul
              className={styles.alertsList}
              aria-label="Workspace operational alert signals"
            >
              {currentData.alerts.map((item) => {
                const isActiveCritical =
                  item.state === "ACTIVE" && item.severity === "CRITICAL";
                const isActiveWarning =
                  item.state === "ACTIVE" && item.severity === "WARNING";
                return (
                  <li
                    key={item.id}
                    className={`${styles.alertCard} ${
                      isActiveCritical
                        ? styles.alertCardActiveCritical
                        : isActiveWarning
                          ? styles.alertCardActiveWarning
                          : ""
                    }`}
                  >
                    <div className={styles.alertCardTitleRow}>
                      <h3 className={styles.alertTitle}>{item.title}</h3>
                      <span className="pill">
                        {item.state === "ACTIVE"
                          ? `${item.severity}`
                          : item.state}
                      </span>
                    </div>
                    <p className={styles.alertSummary}>{item.summary}</p>
                    {item.id === "PROVIDER_UNAVAILABLE" &&
                      typeof item.details.aiProblemCount === "number" && (
                        <div className={styles.detailGroups}>
                          <div className={styles.detailGroup}>
                            <span className="pill">
                              AI circuits:{" "}
                              {String(item.details.configuredProviders ?? 0)}{" "}
                              configured · {String(item.details.aiProblemCount)}{" "}
                              issue(s)
                            </span>
                            {item.details.socialHealthUnavailable === true ? (
                              <span className="pill">
                                Channel readiness: unavailable
                              </span>
                            ) : (
                              <>
                                <span className="pill">
                                  Channels linked:{" "}
                                  {String(item.details.socialLinkedCount ?? 0)}
                                </span>
                                <span className="pill">
                                  Locally eligible:{" "}
                                  {String(
                                    item.details.socialLocallyEligibleCount ??
                                      0,
                                  )}
                                </span>
                                <span className="pill">
                                  Needs attention:{" "}
                                  {String(
                                    item.details.socialNeedsAttentionCount ?? 0,
                                  )}
                                </span>
                                {typeof item.details.socialExpiringSoonCount ===
                                  "number" &&
                                  item.details.socialExpiringSoonCount > 0 && (
                                    <span className="pill">
                                      Expiring within{" "}
                                      {String(
                                        item.details
                                          .socialExpiringWindowHours ?? 48,
                                      )}
                                      h: {item.details.socialExpiringSoonCount}
                                    </span>
                                  )}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    {currentData.includeFinancial &&
                      item.state !== "RESTRICTED" &&
                      typeof item.details.recentAiCoverage === "string" && (
                        <p className={styles.alertMeta}>
                          AI coverage: 24h{" "}
                          {String(item.details.recentAiCoverage)} (
                          {String(item.details.recentAiPricedEvents24h ?? 0)}/
                          {String(item.details.recentAiEvents24h ?? 0)}) · 7d{" "}
                          {String(item.details.baseline7dAiCoverage)} (
                          {String(item.details.baseline7dAiPricedEvents ?? 0)}/
                          {String(item.details.baseline7dAiEvents ?? 0)}) ·
                          Media coverage: 24h{" "}
                          {String(item.details.recentMediaCoverage)} (
                          {String(item.details.recentMediaPricedEvents24h ?? 0)}
                          /{String(item.details.recentMediaEvents24h ?? 0)}) ·
                          7d {String(item.details.baseline7dMediaCoverage)} (
                          {String(
                            item.details.baseline7dMediaPricedEvents ?? 0,
                          )}
                          /{String(item.details.baseline7dMediaEvents ?? 0)})
                        </p>
                      )}
                    <p className={styles.alertMeta}>
                      Source: {item.source} · Action: {item.remediation}
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        )
      )}
    </div>
  );
}
