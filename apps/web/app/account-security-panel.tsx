"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "./api-client";
import {
  DEFAULT_UI_SESSIONS_TAKE,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  formatSessionTimestamp,
  mergeUniqueSessions,
  validateChangePasswordForm,
  type ActiveSessionItem,
  type PasswordFieldErrors,
  type SessionListResponse,
} from "./account-security-helpers";

type ServerFieldIssues = {
  fieldErrors?: Record<string, string[] | undefined>;
};

export default function AccountSecurityPanel({
  onSessionExpired,
}: {
  onSessionExpired?: () => void;
}) {
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionsNotice, setSessionsNotice] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");
  const [passwordFields, setPasswordFields] = useState<PasswordFieldErrors>({});

  const mountedRef = useRef(true);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);

  const loadSessions = useCallback(async (cursor?: string) => {
    if (!cursor) {
      setSessionsLoading(true);
    } else {
      setSessionsBusy(true);
    }
    setSessionsError("");
    const qs = new URLSearchParams({
      take: String(DEFAULT_UI_SESSIONS_TAKE),
      ...(cursor ? { cursor } : {}),
    });
    try {
      const data = (await api(
        `/auth/sessions?${qs.toString()}`,
      )) as SessionListResponse;
      if (!mountedRef.current) return;
      setTotalCount(data.totalCount);
      setNextCursor(data.nextCursor);
      setSessions((prev) =>
        cursor ? mergeUniqueSessions(prev, data.items) : data.items,
      );
    } catch (error) {
      if (!mountedRef.current) return;
      setSessionsError((error as Error).message);
    } finally {
      if (!mountedRef.current) return;
      setSessionsLoading(false);
      setSessionsBusy(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSessions();
    return () => {
      mountedRef.current = false;
    };
  }, [loadSessions]);

  async function revokeSingleSession(sessionId: string) {
    setSessionsBusy(true);
    setSessionsError("");
    setSessionsNotice("");
    try {
      await api(`/auth/sessions/${encodeURIComponent(sessionId)}`, "DELETE");
      if (!mountedRef.current) return;
      await loadSessions();
      if (!mountedRef.current) return;
      setSessionsNotice(`Signed out session ending ${sessionId.slice(-6)}.`);
      requestAnimationFrame(() => {
        if (
          document.activeElement === document.body ||
          !document.activeElement
        ) {
          refreshButtonRef.current?.focus();
        }
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & { status?: number };
      if (err.status === 401 && onSessionExpired) {
        onSessionExpired();
        return;
      }
      setSessionsError(err.message);
    } finally {
      if (mountedRef.current) setSessionsBusy(false);
    }
  }

  async function revokeOtherSessions() {
    setSessionsBusy(true);
    setSessionsError("");
    setSessionsNotice("");
    try {
      const result = (await api("/auth/sessions/revoke-others", "POST")) as {
        ok: boolean;
        revokedCount: number;
      };
      if (!mountedRef.current) return;
      await loadSessions();
      if (!mountedRef.current) return;
      setSessionsNotice(
        result.revokedCount === 0
          ? "No other active sessions were signed in."
          : result.revokedCount === 1
            ? "Signed out 1 other active session."
            : `Signed out ${result.revokedCount} other active sessions.`,
      );
      requestAnimationFrame(() => {
        if (
          document.activeElement === document.body ||
          !document.activeElement
        ) {
          refreshButtonRef.current?.focus();
        }
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & { status?: number };
      if (err.status === 401 && onSessionExpired) {
        onSessionExpired();
        return;
      }
      setSessionsError(err.message);
    } finally {
      if (mountedRef.current) setSessionsBusy(false);
    }
  }

  async function handleChangePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

    setPasswordBusy(true);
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
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordFields({});
      await loadSessions();
      if (!mountedRef.current) return;
      setPasswordNotice(
        result.revokedOtherSessions > 0
          ? `Password updated and current session rotated. Signed out ${result.revokedOtherSessions} other active session${result.revokedOtherSessions === 1 ? "" : "s"}.`
          : "Password updated and current session rotated.",
      );
    } catch (error) {
      if (!mountedRef.current) return;
      const err = error as Error & {
        status?: number;
        issues?: ServerFieldIssues;
      };
      setPasswordError(err.message);
      const serverFields = err.issues?.fieldErrors;
      if (serverFields) {
        setPasswordFields({
          currentPassword: Boolean(serverFields.currentPassword?.length),
          newPassword: Boolean(serverFields.newPassword?.length),
        });
      } else if (err.status === 401) {
        if (/current password is incorrect/iu.test(err.message)) {
          setPasswordFields({ currentPassword: true });
        } else if (onSessionExpired) {
          onSessionExpired();
        }
      } else if (err.status === 400) {
        setPasswordFields({ newPassword: true });
      }
    } finally {
      if (mountedRef.current) setPasswordBusy(false);
    }
  }

  const otherSessionCount = Math.max(0, totalCount - 1);
  const sessionCountLabel = `${totalCount} active ${totalCount === 1 ? "session" : "sessions"}`;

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
                disabled={sessionsLoading || sessionsBusy || passwordBusy}
                onClick={() => {
                  setSessionsNotice("");
                  void loadSessions();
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
            <div className="alert error" role="alert">
              {sessionsError}
            </div>
          )}
          {sessionsNotice && (
            <div className="inline-notice" role="status">
              {sessionsNotice}
            </div>
          )}

          {sessionsLoading && sessions.length === 0 ? (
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

          {nextCursor && (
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
                disabled={passwordBusy || sessionsBusy}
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
