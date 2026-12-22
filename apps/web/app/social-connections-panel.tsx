"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import {
  accessDenialMessage,
  isSocialConnectionMissing,
  isWorkspaceAccessDenial,
  parseSocialConnections,
  sanitizeSocialMessage,
  SocialConnectionItem,
} from "./publishing-settings-helpers";
import {
  createWriteTracker,
  SOCIAL_SAFE_ERRORS,
  validateYoutubeAuthorizationUrl,
} from "./workspace-switch-guards";
import styles from "./social-connections-panel.module.css";

export default function SocialConnectionsPanel({
  base,
  role,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const [connections, setConnections] = useState<SocialConnectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const [staleAfterWrite, setStaleAfterWrite] = useState(false);
  const canRead = ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
  const canManage = ["OWNER", "ADMIN"].includes(role);
  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const activeBaseRef = useRef(base);
  const activeRoleRef = useRef(role);
  const actionLockRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  activeBaseRef.current = base;
  activeRoleRef.current = role;
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }

  useEffect(() => {
    scopeGenRef.current += 1;
    loadGenRef.current += 1;
    actionLockRef.current = false;
    setDenied(false);
    setStaleAfterWrite(false);
    setConnections([]);
    setError("");
    setNotice("");
    setBusy(false);
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      loadGenRef.current += 1;
      actionLockRef.current = false;
      tracker?.clear();
    };
  }, [base, role]);

  const handleDenial = useCallback((err: unknown) => {
    if (!isWorkspaceAccessDenial(err)) return false;
    // Invalidate overlapping reads and writes, including pending OAuth redirects.
    scopeGenRef.current += 1;
    loadGenRef.current += 1;
    actionLockRef.current = false;
    setConnections([]);
    setStaleAfterWrite(false);
    setNotice("");
    setDenied(true);
    setLoading(false);
    setBusy(false);
    setError(accessDenialMessage(err, "social"));
    headingRef.current?.focus();
    return true;
  }, []);

  const load = useCallback(
    async (options?: { hideOnError?: boolean }): Promise<boolean> => {
      const scopeGen = scopeGenRef.current;
      const reqGen = ++loadGenRef.current;
      const reqBase = base;
      const reqRole = role;
      if (!canRead) {
        setConnections([]);
        setStaleAfterWrite(false);
        setLoading(false);
        return false;
      }
      setLoading(true);
      try {
        const next = await api(reqBase + "/social-connections");
        if (
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current ||
          reqRole !== activeRoleRef.current
        ) {
          return false;
        }
        const parsed = parseSocialConnections(next);
        setConnections(parsed);
        setStaleAfterWrite(false);
        setError("");
        return true;
      } catch (err) {
        if (
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current ||
          reqRole !== activeRoleRef.current
        ) {
          return false;
        }
        if (handleDenial(err)) return false;
        if (options?.hideOnError) {
          // After a confirmed revocation, never leave stale pre-revocation rows
          // or actionable revoke buttons on screen if the refresh fails.
          setConnections([]);
          setStaleAfterWrite(true);
        }
        setError(
          sanitizeSocialMessage(
            (err as Error).message,
            "Could not load channel connections. Please try again.",
            SOCIAL_SAFE_ERRORS,
          ),
        );
        return false;
      } finally {
        if (
          scopeGen === scopeGenRef.current &&
          reqGen === loadGenRef.current &&
          reqBase === activeBaseRef.current &&
          reqRole === activeRoleRef.current
        ) {
          setLoading(false);
        }
      }
    },
    [base, role, canRead, handleDenial],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function authorize() {
    if (denied || !canManage || actionLockRef.current) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqRole = role;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api(
        reqBase + "/social-connections/youtube/authorize",
        "POST",
      );
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      const safeUrl = validateYoutubeAuthorizationUrl(result?.authorizationUrl);
      if (!safeUrl) {
        setError(
          "Authorization could not be started because the redirect URL was invalid.",
        );
        actionLockRef.current = false;
        setBusy(false);
        return;
      }
      window.location.assign(safeUrl);
    } catch (err) {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        if (handleDenial(err)) return;
        setError(
          sanitizeSocialMessage(
            (err as Error).message,
            "Could not start YouTube authorization. Please try again.",
            SOCIAL_SAFE_ERRORS,
          ),
        );
        actionLockRef.current = false;
        setBusy(false);
      }
    } finally {
      releaseWrite();
    }
  }

  async function revoke(connection: SocialConnectionItem) {
    if (denied || !canManage || actionLockRef.current) return;
    if (
      !window.confirm(
        `Disconnect ${connection.accountLabel} and revoke its Google grant? Pending submissions will be blocked.`,
      )
    ) {
      return;
    }
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqRole = role;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    let failure = "";
    let confirmedRevoke = false;
    try {
      const result = await api(
        reqBase + `/social-connections/${connection.id}/revoke-provider`,
        "POST",
      );
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current
      ) {
        return;
      }
      confirmedRevoke = true;
      setNotice(
        result?.providerRevocation === "CONFIRMED"
          ? "Google grant revocation confirmed."
          : "Local connection blocked; provider revocation remains unconfirmed.",
      );
    } catch (err) {
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqRole !== activeRoleRef.current ||
        handleDenial(err)
      ) {
        return;
      }
      if (isSocialConnectionMissing(err)) {
        failure =
          "This channel connection is no longer available. The list has been refreshed.";
      } else {
        failure = sanitizeSocialMessage(
          (err as Error).message,
          "Could not revoke this connection. Please try again.",
          SOCIAL_SAFE_ERRORS,
        );
      }
    } finally {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current &&
        reqRole === activeRoleRef.current
      ) {
        const refreshed = await load({ hideOnError: confirmedRevoke });
        if (
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current &&
          reqRole === activeRoleRef.current
        ) {
          if (failure) {
            setError(failure);
          } else if (confirmedRevoke && !refreshed) {
            setError(
              "Connection state changed, but the channel list could not be refreshed. Retry loading before taking another action.",
            );
          }
          actionLockRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  return (
    <section
      className={`panel social-panel ${styles.panel}`}
      aria-label="YouTube connections"
      aria-busy={loading || busy}
    >
      <div className={`social-panel-heading ${styles.headingRow}`}>
        <div>
          <h2 ref={headingRef} tabIndex={-1} className={styles.heading}>
            YouTube channels
          </h2>
          <p>
            Connect an owned channel for review. An account connection does not
            publish a video.
          </p>
        </div>
        {canRead && !denied && (
          <div className={styles.actions}>
            <button
              className="button"
              type="button"
              disabled={busy || loading}
              onClick={() => void load()}
            >
              Refresh channels
            </button>
            {canManage && (
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() => void authorize()}
              >
                Connect or reconnect YouTube
              </button>
            )}
          </div>
        )}
      </div>
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className={styles.alertBox}>
          <p className={`alert error ${styles.alertText}`} role="alert">
            {error}
          </p>
          {canRead && !denied && (
            <div className={styles.retryRow}>
              <button
                className="button"
                type="button"
                disabled={busy || loading}
                onClick={() => void load()}
              >
                Retry loading channels
              </button>
            </div>
          )}
        </div>
      )}
      {denied ? null : !canRead ? (
        <p>
          Only workspace owners, admins, editors and creators can view connected
          accounts.
        </p>
      ) : loading ? (
        <p className="page-loading" role="status">
          Loading channel status…
        </p>
      ) : staleAfterWrite ? (
        <p role="status">
          Channel rows are hidden until the refreshed list loads. No action was
          repeated.
        </p>
      ) : connections.length === 0 ? (
        error ? null : (
          <p>No YouTube channel is connected to this workspace.</p>
        )
      ) : (
        connections.map((connection) => {
          const revoked = Boolean(connection.revokedAt);
          const uncertain = Boolean(connection.refreshPendingAt);
          const expired = Boolean(
            connection.tokenExpiresAt &&
            Date.parse(connection.tokenExpiresAt) <= Date.now(),
          );
          const grantExpired = Boolean(
            connection.refreshTokenExpiresAt &&
            Date.parse(connection.refreshTokenExpiresAt) <= Date.now(),
          );
          const uploadScope = connection.scopes.includes(
            "https://www.googleapis.com/auth/youtube.upload",
          );
          const state = revoked
            ? "Disconnected"
            : uncertain
              ? "Refresh uncertain — reconnect required"
              : grantExpired
                ? "Grant expired — reconnect required"
                : expired
                  ? "Access token expired"
                  : uploadScope
                    ? "Connected for review"
                    : "Upload permission missing";
          return (
            <div
              className={`social-account ${styles.accountRow}`}
              key={connection.id}
            >
              <div className={styles.accountInfo}>
                <b className={styles.accountLabel}>{connection.accountLabel}</b>
                <small className={styles.accountMeta}>
                  YouTube channel {connection.externalAccountId}
                </small>
                <span className={`pill ${styles.statusPill}`}>{state}</span>
                {uncertain && !revoked && (
                  <p>
                    A previous token refresh has an uncertain outcome. Reconnect
                    the same channel; the old grant will not be retried.
                  </p>
                )}
                {expired && !uncertain && !revoked && (
                  <p>
                    The access token has expired. An owner or admin can
                    reconnect the channel before a future upload.
                  </p>
                )}
              </div>
              {canManage && (
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => void revoke(connection)}
                >
                  {revoked
                    ? "Confirm provider revocation"
                    : "Disconnect and revoke"}
                </button>
              )}
            </div>
          );
        })
      )}
    </section>
  );
}
