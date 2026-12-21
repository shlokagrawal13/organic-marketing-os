"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { KeyRound, RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "./api-client";
import {
  DEFAULT_UI_SESSIONS_TAKE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  formatSessionTimestamp,
  isAccessLossStatus,
  mergeUniqueSessions,
  sanitizeAccountSecurityError,
  validateChangePasswordForm,
  type ActiveSessionItem,
  type PasswordFieldErrors,
  type SessionListResponse,
} from "./account-security-helpers";

type ServerFieldIssues = {
  fieldErrors?: Record<string, string[] | undefined>;
};

type LoadSessionsResult = "ok" | "denied" | "error" | "aborted";

const POST_MUTATION_REFRESH_ERROR =
  "Your change was saved, but active sessions could not be refreshed. Retry refresh without repeating the action.";

export default function AccountSecurityPanel({
  onSessionExpired,
}: {
  onSessionExpired?: () => void;
}) {
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [retryCursor, setRetryCursor] = useState<string | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [sessionsStale, setSessionsStale] = useState(false);
  const [sessionsAccessDenied, setSessionsAccessDenied] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionsRefreshError, setSessionsRefreshError] = useState("");
  const [sessionsNotice, setSessionsNotice] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");
  const [passwordFields, setPasswordFields] = useState<PasswordFieldErrors>({});

  const mountedRef = useRef(true);
  const loadGenRef = useRef(0);
  const loadControllerRef = useRef<AbortController | null>(null);
  const actionLockRef = useRef(false);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const retryRefreshRef = useRef<HTMLButtonElement>(null);
  const onSessionExpiredRef = useRef(onSessionExpired);
  onSessionExpiredRef.current = onSessionExpired;

  const clearOnAccessLoss = useCallback((status: 401 | 403) => {
    loadGenRef.current += 1;
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    actionLockRef.current = false;
    setSessions([]);
    setTotalCount(0);
    setNextCursor(null);
    setRetryCursor(null);
    setSessionsStale(false);
    setSessionsAccessDenied(true);
    setSessionsLoading(false);
    setSessionsBusy(false);
    setSessionsNotice("");
    setSessionsRefreshError("");
    setSessionsError(
      status === 401
        ? "Session expired. Please sign in again."
        : "Your role does not allow this action.",
    );
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordBusy(false);
    setPasswordNotice("");
    setPasswordError("");
    setPasswordFields({});
    if (status === 401) {
      onSessionExpiredRef.current?.();
    }
  }, []);

  const loadSessions = useCallback(
    async (
      cursor?: string,
      options: { afterMutation?: boolean } = {},
    ): Promise<LoadSessionsResult> => {
      const reqGen = ++loadGenRef.current;
      loadControllerRef.current?.abort();
      const controller = new AbortController();
      loadControllerRef.current = controller;

      if (!cursor) {
        setSessionsLoading(true);
      } else {
        setSessionsBusy(true);
      }
      setSessionsError("");
      if (!options.afterMutation) {
        setSessionsRefreshError("");
      }

      const qs = new URLSearchParams({
        take: String(DEFAULT_UI_SESSIONS_TAKE),
        ...(cursor ? { cursor } : {}),
      });
      try {
        const data = (await api(
          `/auth/sessions?${qs.toString()}`,
          "GET",
          undefined,
          controller.signal,
        )) as SessionListResponse;
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          reqGen !== loadGenRef.current
        ) {
          return "aborted";
        }
        if (
          !data ||
          typeof data.totalCount !== "number" ||
          !Array.isArray(data.items)
        ) {
          throw new Error("Invalid session response.");
        }
        setTotalCount(data.totalCount);
        setNextCursor(data.nextCursor ?? null);
        setRetryCursor(null);
        setSessionsStale(false);
        setSessionsAccessDenied(false);
        setSessionsRefreshError("");
        setSessionsError("");
        setSessions((prev) =>
          cursor ? mergeUniqueSessions(prev, data.items) : data.items,
        );
        return "ok";
      } catch (error) {
        if (
          controller.signal.aborted ||
          (error as Error).name === "AbortError" ||
          !mountedRef.current ||
          reqGen !== loadGenRef.current
        ) {
          return "aborted";
        }
        const err = error as Error & { status?: number };
        if (isAccessLossStatus(err.status)) {
          clearOnAccessLoss(err.status);
          return "denied";
        }
        if (options.afterMutation) {
          // Hide stale actionable rows and counts after a confirmed mutation
          // whose follow-up read failed; offer a read-only Retry refresh.
          setSessions([]);
          setTotalCount(0);
          setNextCursor(null);
          setRetryCursor(null);
          setSessionsStale(true);
          setSessionsRefreshError(POST_MUTATION_REFRESH_ERROR);
          return "error";
        }
        if (cursor) {
          // Preserve verified page(s) on transient load-more errors so retry
          // replays the same cursor without wiping or duplicating rows.
          setRetryCursor(cursor);
          setSessionsError(
            sanitizeAccountSecurityError(
              err.message,
              "Could not load more sessions. Please try again.",
            ),
          );
          return "error";
        }
        setSessionsError(
          sanitizeAccountSecurityError(
            err.message,
            "Could not load active sessions. Please try again.",
          ),
        );
        return "error";
      } finally {
        if (loadControllerRef.current === controller) {
          loadControllerRef.current = null;
        }
        if (mountedRef.current && reqGen === loadGenRef.current) {
          setSessionsLoading(false);
          setSessionsBusy(false);
        }
      }
    },
    [clearOnAccessLoss],
  );

  useEffect(() => {
    mountedRef.current = true;
    actionLockRef.current = false;
    void loadSessions();
    return () => {
      mountedRef.current = false;
      loadGenRef.current += 1;
      loadControllerRef.current?.abort();
      loadControllerRef.current = null;
      actionLockRef.current = false;
    };
  }, [loadSessions]);

  // Restore focus after React commits the refreshed list or read-only retry
  // control and enables buttons. Respect focus moved elsewhere while pending.
  useLayoutEffect(() => {
    if (sessionsLoading || sessionsBusy || passwordBusy) return;
    if (!document.activeElement || document.activeElement === document.body) {
      if (sessionsRefreshError && retryRefreshRef.current) {
        retryRefreshRef.current.focus();
      } else if (sessionsNotice && refreshButtonRef.current) {
        refreshButtonRef.current.focus();
      }
    }
  }, [
    sessionsNotice,
    sessionsRefreshError,
    sessionsLoading,
    sessionsBusy,
    passwordBusy,
  ]);

  async function revokeSingleSession(sessionId: string) {
    if (sessionsAccessDenied || sessionsStale || actionLockRef.current) return;
    actionLockRef.current = true;
    setSessionsBusy(true);
    setSessionsError("");
    setSessionsRefreshError("");
    setSessionsNotice("");
    let mutationConfirmed = false;
    const confirmedNotice = `Signed out session ending ${sessionId.slice(-6)}.`;
    try {
      await api(`/auth/sessions/${encodeURIComponent(sessionId)}`, "DELETE");
      if (!mountedRef.current) return;
      mutationConfirmed = true;
      setSessionsNotice(confirmedNotice);
      const reloadStatus = await loadSessions(undefined, {
        afterMutation: true,
      });
      if (!mountedRef.current || reloadStatus === "denied") return;
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & { status?: number };
      if (isAccessLossStatus(err.status)) {
        clearOnAccessLoss(err.status);
        return;
      }
      if (!mutationConfirmed) {
        setSessionsError(
          sanitizeAccountSecurityError(
            err.message,
            "Could not sign out that session. Please try again.",
          ),
        );
      }
    } finally {
      actionLockRef.current = false;
      if (mountedRef.current) setSessionsBusy(false);
    }
  }

  async function revokeOtherSessions() {
    if (sessionsAccessDenied || sessionsStale || actionLockRef.current) return;
    actionLockRef.current = true;
    setSessionsBusy(true);
    setSessionsError("");
    setSessionsRefreshError("");
    setSessionsNotice("");
    let mutationConfirmed = false;
    try {
      const result = (await api("/auth/sessions/revoke-others", "POST")) as {
        ok: boolean;
        revokedCount: number;
      };
      if (!mountedRef.current) return;
      mutationConfirmed = true;
      setSessionsNotice(
        result.revokedCount === 0
          ? "No other active sessions were signed in."
          : result.revokedCount === 1
            ? "Signed out 1 other active session."
            : `Signed out ${result.revokedCount} other active sessions.`,
      );
      const reloadStatus = await loadSessions(undefined, {
        afterMutation: true,
      });
      if (!mountedRef.current || reloadStatus === "denied") return;
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & { status?: number };
      if (isAccessLossStatus(err.status)) {
        clearOnAccessLoss(err.status);
        return;
      }
      if (!mutationConfirmed) {
        setSessionsError(
          sanitizeAccountSecurityError(
            err.message,
            "Could not sign out other sessions. Please try again.",
          ),
        );
      }
    } finally {
      actionLockRef.current = false;
      if (mountedRef.current) setSessionsBusy(false);
    }
  }

  async function handleChangePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sessionsAccessDenied || actionLockRef.current) return;
    setPasswordError("");
    setPasswordNotice("");
    setPasswordFields({});

    const validation = validateChangePasswordForm({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!validation.valid) {
      setPasswordError(validation.message);
      setPasswordFields(validation.fieldErrors);
      return;
    }

    actionLockRef.current = true;
    setPasswordBusy(true);
    setSessionsRefreshError("");
    let mutationConfirmed = false;
    try {
      const result = (await api("/auth/change-password", "POST", {
        currentPassword,
        newPassword,
      })) as {
        ok: boolean;
        rotatedCurrentSession: boolean;
        revokedOtherSessions: number;
      };
      if (!mountedRef.current) return;
      mutationConfirmed = true;
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordFields({});
      setSessionsNotice("");
      setPasswordNotice(
        result.revokedOtherSessions > 0
          ? `Password updated and current session rotated. Signed out ${result.revokedOtherSessions} other active session${result.revokedOtherSessions === 1 ? "" : "s"}.`
          : "Password updated and current session rotated.",
      );
      const reloadStatus = await loadSessions(undefined, {
        afterMutation: true,
      });
      if (!mountedRef.current || reloadStatus === "denied") return;
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & {
        status?: number;
        issues?: ServerFieldIssues;
      };
      if (mutationConfirmed) return;
      if (
        err.status === 401 &&
        /current password is incorrect/iu.test(err.message)
      ) {
        setPasswordError("Current password is incorrect.");
        setPasswordFields({ currentPassword: true });
        return;
      }
      if (isAccessLossStatus(err.status)) {
        clearOnAccessLoss(err.status);
        return;
      }
      setPasswordError(
        sanitizeAccountSecurityError(
          err.message,
          "Could not update password. Please try again.",
        ),
      );
      const serverFields = err.issues?.fieldErrors;
      if (serverFields) {
        setPasswordFields({
          currentPassword: Boolean(serverFields.currentPassword?.length),
          newPassword: Boolean(serverFields.newPassword?.length),
        });
      } else if (err.status === 400) {
        setPasswordFields({ newPassword: true });
      }
    } finally {
      actionLockRef.current = false;
      if (mountedRef.current) setPasswordBusy(false);
    }
  }

  const otherSessionCount = Math.max(0, totalCount - 1);
  const sessionCountLabel = sessionsAccessDenied
    ? "Unavailable"
    : sessionsStale
      ? "Refresh required"
      : `${totalCount} active ${totalCount === 1 ? "session" : "sessions"}`;

  return (
    <section
      className="panel security-panel"
      aria-labelledby="account-security-heading"
    >
      <div className="security-header">
        <div>
          <h3 id="account-security-heading">Account security</h3>
          <p className="small-copy muted">
            Review active sessions, sign out other devices, or rotate your
            password. Only server session timestamps and current-browser status
            are recorded.
          </p>
        </div>
        <span className="pill">{sessionCountLabel}</span>
      </div>

      <div className="security-split">
        <section aria-labelledby="active-sessions-heading">
          <div className="security-sessions-head">
            <h4 id="active-sessions-heading">Active sessions</h4>
            <div className="button-row">
              <button
                ref={refreshButtonRef}
                type="button"
                className="button"
                disabled={
                  sessionsLoading ||
                  sessionsBusy ||
                  passwordBusy ||
                  sessionsAccessDenied
                }
                onClick={() => {
                  if (!sessionsStale) setSessionsNotice("");
                  void loadSessions(undefined, {
                    afterMutation: sessionsStale,
                  });
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Refresh sessions
              </button>
              <button
                type="button"
                className="button danger"
                disabled={
                  sessionsLoading ||
                  sessionsBusy ||
                  passwordBusy ||
                  sessionsStale ||
                  sessionsAccessDenied ||
                  otherSessionCount === 0
                }
                onClick={() => void revokeOtherSessions()}
              >
                <ShieldAlert size={15} aria-hidden="true" />
                Revoke all other sessions
              </button>
            </div>
          </div>

          {sessionsError && (
            <div
              className="alert error"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span role="alert">{sessionsError}</span>
              {retryCursor && !sessionsAccessDenied && (
                <button
                  type="button"
                  className="button"
                  disabled={sessionsLoading || sessionsBusy || passwordBusy}
                  onClick={() => void loadSessions(retryCursor)}
                >
                  Retry load more
                </button>
              )}
            </div>
          )}
          {sessionsRefreshError && (
            <div
              className="alert error"
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span role="alert">{sessionsRefreshError}</span>
              {!sessionsAccessDenied && (
                <button
                  ref={retryRefreshRef}
                  type="button"
                  className="button"
                  disabled={sessionsLoading || sessionsBusy || passwordBusy}
                  onClick={() =>
                    void loadSessions(undefined, { afterMutation: true })
                  }
                >
                  Retry refresh
                </button>
              )}
            </div>
          )}
          {sessionsNotice && (
            <div className="inline-notice" role="status">
              {sessionsNotice}
            </div>
          )}

          {sessionsAccessDenied ? (
            <p className="small-copy muted">
              Active sessions are unavailable for this session.
            </p>
          ) : sessionsStale ? (
            <p className="small-copy muted">
              Active sessions are hidden until the latest list is refreshed.
            </p>
          ) : sessionsLoading && sessions.length === 0 ? (
            <p className="small-copy muted" role="status">
              Loading active sessions…
            </p>
          ) : sessions.length === 0 ? (
            <p className="small-copy muted">No active sessions found.</p>
          ) : (
            <div className="security-session-list" role="list">
              {sessions.map((session) => {
                const suffix = session.id.slice(-6);
                return (
                  <div
                    key={session.id}
                    role="listitem"
                    className="account-row security-session-row"
                  >
                    <div className="security-session-main">
                      <div className="security-session-title-row">
                        <b>
                          {session.current
                            ? "Current session"
                            : "Signed-in session"}
                        </b>
                        <span className="pill">ID …{suffix}</span>
                        {session.current && (
                          <span className="pill">This browser</span>
                        )}
                      </div>
                      <small className="security-session-meta muted">
                        Signed in {formatSessionTimestamp(session.createdAt)} ·
                        Expires {formatSessionTimestamp(session.expiresAt)}
                      </small>
                    </div>
                    {!session.current && (
                      <button
                        type="button"
                        className="button danger"
                        disabled={sessionsBusy || passwordBusy}
                        aria-label={`Revoke session ending ${suffix}`}
                        onClick={() => void revokeSingleSession(session.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!sessionsAccessDenied && !sessionsStale && nextCursor && (
            <div className="button-row security-load-more">
              <button
                type="button"
                className="button"
                disabled={sessionsBusy || passwordBusy}
                onClick={() => void loadSessions(nextCursor)}
              >
                Load more sessions
              </button>
            </div>
          )}
        </section>

        <section aria-labelledby="change-password-heading">
          <h4 id="change-password-heading">Change password</h4>
          <p id="password-policy-hint" className="field-help">
            Use {MIN_PASSWORD_LENGTH}–{MAX_PASSWORD_LENGTH} characters,
            different from your current password. Rotating your password signs
            out all other sessions.
          </p>
          <form
            className="security-form"
            onSubmit={(event) => void handleChangePassword(event)}
            noValidate
          >
            <label>
              Current password
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                disabled={passwordBusy || sessionsAccessDenied}
                maxLength={MAX_PASSWORD_LENGTH}
                value={currentPassword}
                aria-invalid={passwordFields.currentPassword || undefined}
                aria-describedby={
                  passwordError
                    ? "security-password-error password-policy-hint"
                    : "password-policy-hint"
                }
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  setPasswordFields((prev) =>
                    prev.currentPassword
                      ? { ...prev, currentPassword: false }
                      : prev,
                  );
                }}
              />
            </label>

            <label>
              New password
              <input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                required
                disabled={passwordBusy || sessionsAccessDenied}
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                value={newPassword}
                aria-invalid={passwordFields.newPassword || undefined}
                aria-describedby={
                  passwordError
                    ? "security-password-error password-policy-hint"
                    : "password-policy-hint"
                }
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setPasswordFields((prev) =>
                    prev.newPassword ? { ...prev, newPassword: false } : prev,
                  );
                }}
              />
            </label>

            <label>
              Confirm new password
              <input
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                disabled={passwordBusy || sessionsAccessDenied}
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                value={confirmPassword}
                aria-invalid={passwordFields.confirmPassword || undefined}
                aria-describedby={
                  passwordError
                    ? "security-password-error password-policy-hint"
                    : "password-policy-hint"
                }
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setPasswordFields((prev) =>
                    prev.confirmPassword
                      ? { ...prev, confirmPassword: false }
                      : prev,
                  );
                }}
              />
            </label>

            {passwordError && (
              <div
                id="security-password-error"
                className="alert error"
                role="alert"
              >
                {passwordError}
              </div>
            )}
            {passwordNotice && (
              <div className="inline-notice" role="status">
                {passwordNotice}
              </div>
            )}

            <div className="button-row">
              <button
                type="submit"
                className="button primary"
                disabled={passwordBusy || sessionsBusy || sessionsAccessDenied}
              >
                <KeyRound size={15} aria-hidden="true" />
                {passwordBusy ? "Updating password…" : "Update password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </section>
  );
}
