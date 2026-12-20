"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import {
  createWriteTracker,
  sanitizeUserFacingError,
  SOCIAL_SAFE_ERRORS,
  validateYoutubeAuthorizationUrl,
} from "./workspace-switch-guards";

type Connection = {
  id: string;
  provider: string;
  accountLabel: string;
  externalAccountId: string;
  scopes: string[];
  tokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  refreshPendingAt: string | null;
  revokedAt: string | null;
};

export default function SocialConnectionsPanel({
  base,
  role,
  onWritePendingChange,
}: {
  base: string;
  role: string;
  onWritePendingChange?: (pending: boolean) => void;
}) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [denied, setDenied] = useState(false);
  const canRead = ["OWNER", "ADMIN", "EDITOR", "CREATOR"].includes(role);
  const canManage = ["OWNER", "ADMIN"].includes(role);
  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const activeBaseRef = useRef(base);
  const activeRoleRef = useRef(role);
  const actionLockRef = useRef(false);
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
    actionLockRef.current = false;
    setDenied(false);
    setConnections([]);
    setError("");
    setNotice("");
    setBusy(false);
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      actionLockRef.current = false;
      tracker?.clear();
    };
  }, [base, role]);
  const handleDenial = useCallback((err: unknown) => {
    const status = (err as { status?: number })?.status;
    if (status !== 401 && status !== 403) return false;
    // Invalidate overlapping reads and writes, including pending OAuth redirects.
    scopeGenRef.current += 1;
    setConnections([]);
    setNotice("");
    setDenied(true);
    setLoading(false);
    setBusy(false);
    setError(
      status === 401
        ? "Session expired. Sign in again."
        : "Access denied. Reload the workspace to check your permissions.",
    );
    return true;
  }, []);
  const load = useCallback(async () => {
    const scopeGen = scopeGenRef.current;
    const reqGen = ++loadGenRef.current;
    const reqBase = base;
    if (!canRead) {
      setConnections([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await api(reqBase + "/social-connections");
      if (
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      setConnections(Array.isArray(next) ? next : []);
      setError("");
    } catch (err) {
      if (
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      if (handleDenial(err)) return;
      setError(
        sanitizeUserFacingError(
          (err as Error).message,
          "Could not load channel connections. Please try again.",
          SOCIAL_SAFE_ERRORS,
        ),
      );
    } finally {
      if (
        scopeGen === scopeGenRef.current &&
        reqGen === loadGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        setLoading(false);
      }
    }
  }, [base, role, canRead, handleDenial]);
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
      )
        return;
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
        reqBase === activeBaseRef.current
      ) {
        if (handleDenial(err)) return;
        setError(
          sanitizeUserFacingError(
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

  async function revoke(connection: Connection) {
    if (denied || !canManage || actionLockRef.current) return;
    if (
      !window.confirm(
        `Disconnect ${connection.accountLabel} and revoke its Google grant? Pending submissions will be blocked.`,
      )
    )
      return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setNotice("");
    let failure = "";
    try {
      const result = await api(
        reqBase + `/social-connections/${connection.id}/revoke-provider`,
        "POST",
      );
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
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
        handleDenial(err)
      )
        return;
      failure = sanitizeUserFacingError(
        (err as Error).message,
        "Could not revoke this connection. Please try again.",
        SOCIAL_SAFE_ERRORS,
      );
    } finally {
      releaseWrite();
      if (
        scopeGen === scopeGenRef.current &&
        reqBase === activeBaseRef.current
      ) {
        await load();
        if (
          scopeGen === scopeGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          if (failure) setError(failure);
          actionLockRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  return (
    <section className="panel social-panel" aria-label="YouTube connections">
      <div className="social-panel-heading">
        <div>
          <h2>YouTube channels</h2>
          <p>
            Connect an owned channel for review. An account connection does not
            publish a video.
          </p>
        </div>
        {canManage && !denied && (
          <button
            className="button primary"
            disabled={busy}
            onClick={authorize}
          >
            Connect or reconnect YouTube
          </button>
        )}
      </div>
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
      {error && (
        <div className="alert error" role="alert">
          {error}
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
      ) : connections.length === 0 ? (
        <p>No YouTube channel is connected to this workspace.</p>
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
            <div className="social-account" key={connection.id}>
              <div>
                <b>{connection.accountLabel}</b>
                <small>YouTube channel {connection.externalAccountId}</small>
                <span className="pill">{state}</span>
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
