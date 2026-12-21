"use client";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import {
  ALL_TEAM_ROLES,
  filterTeamInvitations,
  filterTeamMembers,
  formatTeamDirectorySummary,
  isTeamRoleFilter,
  type TeamRoleFilter,
} from "./team-directory-helpers";
import styles from "./team.module.css";
import {
  createWriteTracker,
  sanitizeUserFacingError,
  TEAM_SAFE_ERRORS,
} from "./workspace-switch-guards";

type TeamMember = {
  userId: string;
  role: string;
  user: { id?: string; name: string; email: string };
};
type TeamInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt?: string;
};
type TeamState = {
  members: TeamMember[];
  invitations: TeamInvitation[];
};

const EMPTY_TEAM: TeamState = { members: [], invitations: [] };
const INVITABLE_ROLES = ["ADMIN", "EDITOR", "CREATOR", "ANALYST", "CLIENT"];

export default function Team({
  base,
  owner,
  onWritePendingChange,
  onSessionExpired,
}: {
  base: string;
  owner: boolean;
  onWritePendingChange?: (pending: boolean) => void;
  onSessionExpired?: () => void | Promise<unknown>;
}) {
  const [team, setTeam] = useState<TeamState>(EMPTY_TEAM),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [refreshError, setRefreshError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [denied, setDenied] = useState(false),
    [inviteEmail, setInviteEmail] = useState(""),
    [inviteRole, setInviteRole] = useState("CREATOR"),
    [searchQuery, setSearchQuery] = useState(""),
    [roleFilter, setRoleFilter] = useState<TeamRoleFilter>("ALL");

  const searchInputId = useId();
  const roleFilterId = useId();
  const scopeNoteId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const activeBaseRef = useRef(base);
  const activeOwnerRef = useRef(owner);
  const actionLockRef = useRef(false);
  const loadControllerRef = useRef<AbortController | null>(null);
  const sessionExpiredCbRef = useRef(onSessionExpired);
  activeBaseRef.current = base;
  activeOwnerRef.current = owner;
  sessionExpiredCbRef.current = onSessionExpired;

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

  const handleAuthFailure = useCallback((status?: number) => {
    if (status === 401 || status === 403) {
      setTeam(EMPTY_TEAM);
      setInviteEmail("");
      setInviteRole("CREATOR");
      setSearchQuery("");
      setRoleFilter("ALL");
      setNotice("");
      setRefreshError("");
      setDenied(true);
      setError(
        status === 401
          ? "Session expired. Please sign in again."
          : "Your role does not allow this action.",
      );
      if (status === 401) {
        void sessionExpiredCbRef.current?.();
      }
      return true;
    }
    return false;
  }, []);

  const load = useCallback(
    async ({ preserveNotice = false }: { preserveNotice?: boolean } = {}) => {
      const scopeGen = scopeGenRef.current;
      const reqGen = ++loadGenRef.current;
      const reqBase = base;
      loadControllerRef.current?.abort();
      const controller = new AbortController();
      loadControllerRef.current = controller;
      setLoading(true);
      if (!preserveNotice) {
        setError("");
      }
      try {
        const next = (await api(
          reqBase + "/team",
          "GET",
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        )) as Partial<TeamState>;
        if (
          controller.signal.aborted ||
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current
        )
          return false;
        if (
          !Array.isArray(next?.members) ||
          !Array.isArray(next?.invitations)
        ) {
          throw new Error("Invalid team response.");
        }
        setTeam({ members: next.members, invitations: next.invitations });
        setDenied(false);
        setRefreshError("");
        return true;
      } catch (e) {
        if (
          controller.signal.aborted ||
          scopeGen !== scopeGenRef.current ||
          reqGen !== loadGenRef.current ||
          reqBase !== activeBaseRef.current
        )
          return false;
        const status = (e as { status?: number })?.status;
        if (handleAuthFailure(status)) return false;
        const safeMessage = sanitizeUserFacingError(
          (e as Error).message,
          "Could not load the team list. Please try again.",
          TEAM_SAFE_ERRORS,
        );
        if (preserveNotice) {
          setRefreshError(
            "Your change was saved, but the team list could not be refreshed. Refresh the list without repeating the action.",
          );
        } else {
          setError(safeMessage);
        }
        return false;
      } finally {
        if (loadControllerRef.current === controller) {
          loadControllerRef.current = null;
        }
        if (
          scopeGen === scopeGenRef.current &&
          reqGen === loadGenRef.current &&
          reqBase === activeBaseRef.current
        ) {
          setLoading(false);
        }
      }
    },
    [base, handleAuthFailure],
  );

  useEffect(() => {
    scopeGenRef.current += 1;
    actionLockRef.current = false;
    setTeam(EMPTY_TEAM);
    setSearchQuery("");
    setRoleFilter("ALL");
    setError("");
    setRefreshError("");
    setNotice("");
    setDenied(false);
    setBusy(false);
    setInviteEmail("");
    setInviteRole("CREATOR");
    void load();
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      actionLockRef.current = false;
      loadControllerRef.current?.abort();
      loadControllerRef.current = null;
      tracker?.clear();
    };
  }, [base, owner, load]);

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (denied || actionLockRef.current) return;
    const email = inviteEmail.trim();
    if (!email || !INVITABLE_ROLES.includes(inviteRole)) return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqOwner = owner;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setRefreshError("");
    setNotice("");
    let succeeded = false;
    try {
      const result = (await api(
        reqBase + "/team/invite",
        "POST",
        { email, role: inviteRole },
        AbortSignal.timeout(15000),
      )) as { id?: string; email?: string; role?: string };
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqOwner !== activeOwnerRef.current
      )
        return;
      if (
        !result ||
        typeof result !== "object" ||
        typeof result.id !== "string" ||
        typeof result.email !== "string" ||
        typeof result.role !== "string"
      ) {
        setError(
          "Team invitation response was incomplete. Refresh the team list before retrying.",
        );
        return;
      }
      succeeded = true;
      setInviteEmail("");
      setInviteRole("CREATOR");
      setNotice("Invitation sent.");
      setTeam((prev) => ({
        ...prev,
        invitations: [
          ...prev.invitations.filter(
            (i) => i.id !== result.id && i.email !== result.email,
          ),
          { id: result.id!, email: result.email!, role: result.role! },
        ],
      }));
    } catch (err) {
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      const status = (err as { status?: number })?.status;
      if (!handleAuthFailure(status)) {
        setError(
          sanitizeUserFacingError(
            (err as Error).message,
            "Could not send invitation. Please try again.",
            TEAM_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
    if (
      succeeded &&
      scopeGen === scopeGenRef.current &&
      reqBase === activeBaseRef.current
    ) {
      await load({ preserveNotice: true });
    }
  }

  async function remove(member: TeamMember) {
    if (!owner || member.role === "OWNER" || denied || actionLockRef.current)
      return;
    if (!window.confirm(`Remove ${member.user.name} from this workspace?`))
      return;
    if (
      !activeOwnerRef.current ||
      actionLockRef.current ||
      activeBaseRef.current !== base
    )
      return;
    actionLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqBase = base;
    const reqOwner = owner;
    const releaseWrite = writeTrackerRef.current!.begin();
    setBusy(true);
    setError("");
    setRefreshError("");
    setNotice("");
    let succeeded = false;
    try {
      await api(
        reqBase + `/team/${encodeURIComponent(member.userId)}`,
        "DELETE",
        undefined,
        AbortSignal.timeout(15000),
      );
      releaseWrite();
      if (
        scopeGen !== scopeGenRef.current ||
        reqBase !== activeBaseRef.current ||
        reqOwner !== activeOwnerRef.current
      )
        return;
      succeeded = true;
      setNotice("Member removed.");
      setTeam((prev) => ({
        ...prev,
        members: prev.members.filter((m) => m.userId !== member.userId),
      }));
    } catch (err) {
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      const status = (err as { status?: number })?.status;
      if (!handleAuthFailure(status)) {
        setError(
          sanitizeUserFacingError(
            (err as Error).message,
            "Could not remove this member. Please try again.",
            TEAM_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      releaseWrite();
      if (scopeGen === scopeGenRef.current) {
        actionLockRef.current = false;
        setBusy(false);
      }
    }
    if (
      succeeded &&
      scopeGen === scopeGenRef.current &&
      reqBase === activeBaseRef.current
    ) {
      await load({ preserveNotice: true });
    }
  }

  const filteredMembers = useMemo(
    () => filterTeamMembers(team.members, searchQuery, roleFilter),
    [team.members, searchQuery, roleFilter],
  );
  const filteredInvitations = useMemo(
    () => filterTeamInvitations(team.invitations, searchQuery, roleFilter),
    [team.invitations, searchQuery, roleFilter],
  );
  const hasActiveFilters =
    searchQuery.trim().length > 0 || roleFilter !== "ALL";
  const directorySummary = formatTeamDirectorySummary({
    shownMembers: filteredMembers.length,
    loadedMembers: team.members.length,
    shownInvitations: filteredInvitations.length,
    loadedInvitations: team.invitations.length,
  });

  function clearDirectoryFilters() {
    setSearchQuery("");
    setRoleFilter("ALL");
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  return (
    <section className="panel team-panel" aria-label="Team management">
      <div className="section-top">
        <h3>People in this workspace</h3>
        <button
          type="button"
          className="button"
          disabled={loading || busy}
          onClick={() => void load({ preserveNotice: Boolean(notice) })}
        >
          Refresh team list
        </button>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {refreshError && (
        <div className="alert error" role="alert">
          <span>{refreshError}</span>{" "}
          <button
            type="button"
            className="text-button"
            disabled={loading || busy}
            onClick={() => void load({ preserveNotice: true })}
          >
            Retry refresh
          </button>
        </div>
      )}
      {notice && (
        <p className="inline-notice" role="status">
          {notice}
        </p>
      )}
      {loading && (
        <p className="field-help" role="status">
          Loading team list…
        </p>
      )}
      {!denied && (
        <div className={styles.directoryControls}>
          <div className={styles.filterRow}>
            <label htmlFor={searchInputId} className={styles.searchField}>
              Find members or invitations
              <input
                ref={searchInputRef}
                id={searchInputId}
                type="search"
                autoComplete="off"
                spellCheck={false}
                placeholder="Search loaded name or email"
                aria-describedby={scopeNoteId}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <label htmlFor={roleFilterId} className={styles.roleField}>
              Filter by role
              <select
                id={roleFilterId}
                value={roleFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  if (isTeamRoleFilter(next)) setRoleFilter(next);
                }}
              >
                <option value="ALL">All roles</option>
                {ALL_TEAM_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`button ${styles.clearButton}`}
              disabled={!hasActiveFilters}
              onClick={clearDirectoryFilters}
            >
              Clear filters
            </button>
          </div>
          {!loading && (
            <p className={styles.summaryRow} role="status" aria-live="polite">
              <span>{directorySummary}</span>
            </p>
          )}
          <p id={scopeNoteId} className={styles.scopeNote}>
            Filters only the authorized workspace directory rows already loaded.
            Nothing is saved to URLs or browser storage.
          </p>
        </div>
      )}
      <div
        className="team-list"
        role={filteredMembers.length > 0 ? "list" : undefined}
        aria-label={
          filteredMembers.length > 0 ? "Workspace members" : undefined
        }
        aria-busy={loading || undefined}
      >
        {filteredMembers.map((m) => (
          <div
            key={m.userId}
            role="listitem"
            data-member-id={m.userId}
            aria-label={`${m.user.name}, ${m.user.email}, ${m.role}`}
          >
            <div>
              <b>{m.user.name}</b>
              <small>{m.user.email}</small>
            </div>
            <span className="pill">{m.role}</span>
            {owner && !denied && m.role !== "OWNER" && (
              <button
                type="button"
                className="text-button danger"
                disabled={busy}
                onClick={() => void remove(m)}
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      {!loading && !denied && team.members.length === 0 && (
        <p className={styles.emptyState}>
          No members loaded in this workspace.
        </p>
      )}
      {!loading &&
        !denied &&
        team.members.length > 0 &&
        filteredMembers.length === 0 && (
          <p className={styles.emptyState}>
            No members match the current filters.
          </p>
        )}
      {!denied && (
        <form onSubmit={(e) => void invite(e)}>
          <h3>Invite a teammate</h3>
          <div className="form-grid">
            <label>
              Email address
              <input
                type="email"
                name="email"
                required
                disabled={busy}
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
            </label>
            <label>
              Workspace role
              <select
                name="role"
                disabled={busy}
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
              >
                {INVITABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="button primary" disabled={busy}>
            {busy ? "Sending…" : "Send invitation"}
          </button>
          <p className="field-help">
            The recipient must sign in with the invited email address. Email
            delivery must be configured.
          </p>
        </form>
      )}
      {!denied && team.invitations.length > 0 && (
        <>
          <h3>Pending invitations</h3>
          {filteredInvitations.length === 0 ? (
            <p className={styles.emptyState}>
              No pending invitations match the current filters.
            </p>
          ) : (
            filteredInvitations.map((i) => (
              <div className="account-row" key={i.id} data-invitation-id={i.id}>
                <span className={styles.invitationEmail}>{i.email}</span>
                <b>{i.role}</b>
              </div>
            ))
          )}
        </>
      )}
    </section>
  );
}
