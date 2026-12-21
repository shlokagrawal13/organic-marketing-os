"use client";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import {
  ALL_TEAM_ROLES,
  buildTeamListPath,
  filterTeamInvitations,
  filterTeamMembers,
  formatServerDirectorySummary,
  formatTeamDirectorySummary,
  isTeamRoleFilter,
  mergeUniqueInvitations,
  mergeUniqueMembers,
  type TeamPageMeta,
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
  createdAt?: string;
  user: { id?: string; name: string; email: string };
};
type TeamInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt?: string;
  createdAt?: string;
};
type TeamState = {
  members: TeamMember[];
  invitations: TeamInvitation[];
};
type TeamApiResponse = Partial<TeamState> & {
  memberPage?: TeamPageMeta | null;
  invitationPage?: TeamPageMeta | null;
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
    [memberPage, setMemberPage] = useState<TeamPageMeta | null>(null),
    [invitationPage, setInvitationPage] = useState<TeamPageMeta | null>(null),
    [appliedQuery, setAppliedQuery] = useState(""),
    [appliedRole, setAppliedRole] = useState<TeamRoleFilter>("ALL"),
    [loading, setLoading] = useState(true),
    [loadingMoreMembers, setLoadingMoreMembers] = useState(false),
    [loadingMoreInvitations, setLoadingMoreInvitations] = useState(false),
    [error, setError] = useState(""),
    [refreshError, setRefreshError] = useState(""),
    [memberPageError, setMemberPageError] = useState(""),
    [retryMemberCursor, setRetryMemberCursor] = useState<string | null>(null),
    [memberCursorInvalid, setMemberCursorInvalid] = useState(false),
    [invitationPageError, setInvitationPageError] = useState(""),
    [retryInvitationCursor, setRetryInvitationCursor] = useState<string | null>(
      null,
    ),
    [invitationCursorInvalid, setInvitationCursorInvalid] = useState(false),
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
  const summaryId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const refreshButtonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<
    | { kind: "member"; id: string }
    | { kind: "invitation"; id: string }
    | { kind: "after-remove" }
    | { kind: "fallback" }
    | null
  >(null);

  const scopeGenRef = useRef(0);
  const loadGenRef = useRef(0);
  const appliedQueryRef = useRef("");
  const appliedRoleRef = useRef<TeamRoleFilter>("ALL");
  const activeBaseRef = useRef(base);
  const activeOwnerRef = useRef(owner);
  const actionLockRef = useRef(false);
  const memberMoreLockRef = useRef(false);
  const invitationMoreLockRef = useRef(false);
  const loadControllerRef = useRef<AbortController | null>(null);
  const memberMoreControllerRef = useRef<AbortController | null>(null);
  const invitationMoreControllerRef = useRef<AbortController | null>(null);
  const sessionExpiredCbRef = useRef(onSessionExpired);
  activeBaseRef.current = base;
  activeOwnerRef.current = owner;
  appliedQueryRef.current = appliedQuery;
  appliedRoleRef.current = appliedRole;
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

  const abortAllReads = useCallback(() => {
    loadControllerRef.current?.abort();
    loadControllerRef.current = null;
    memberMoreControllerRef.current?.abort();
    memberMoreControllerRef.current = null;
    invitationMoreControllerRef.current?.abort();
    invitationMoreControllerRef.current = null;
    memberMoreLockRef.current = false;
    invitationMoreLockRef.current = false;
  }, []);

  const clearPaginationErrors = useCallback(() => {
    setMemberPageError("");
    setRetryMemberCursor(null);
    setMemberCursorInvalid(false);
    setInvitationPageError("");
    setRetryInvitationCursor(null);
    setInvitationCursorInvalid(false);
  }, []);

  const handleAuthFailure = useCallback(
    (status?: number) => {
      if (status === 401 || status === 403 || status === 404) {
        scopeGenRef.current += 1;
        loadGenRef.current += 1;
        abortAllReads();
        actionLockRef.current = false;
        setTeam(EMPTY_TEAM);
        setMemberPage(null);
        setInvitationPage(null);
        setAppliedQuery("");
        setAppliedRole("ALL");
        appliedQueryRef.current = "";
        appliedRoleRef.current = "ALL";
        setInviteEmail("");
        setInviteRole("CREATOR");
        setSearchQuery("");
        setRoleFilter("ALL");
        setLoading(false);
        setBusy(false);
        setLoadingMoreMembers(false);
        setLoadingMoreInvitations(false);
        clearPaginationErrors();
        setNotice("");
        setRefreshError("");
        setDenied(true);
        setError(
          status === 401
            ? "Session expired. Please sign in again."
            : status === 404
              ? "Workspace access is no longer available."
              : "Your role does not allow this action.",
        );
        if (status === 401) {
          void sessionExpiredCbRef.current?.();
        }
        return true;
      }
      return false;
    },
    [abortAllReads, clearPaginationErrors],
  );

  const load = useCallback(
    async ({
      preserveNotice = false,
      q,
      role,
    }: {
      preserveNotice?: boolean;
      q?: string;
      role?: TeamRoleFilter;
    } = {}) => {
      const scopeGen = scopeGenRef.current;
      const reqGen = ++loadGenRef.current;
      const reqBase = base;
      const targetQuery = q !== undefined ? q : appliedQueryRef.current;
      const targetRole = role !== undefined ? role : appliedRoleRef.current;
      abortAllReads();
      const controller = new AbortController();
      loadControllerRef.current = controller;
      setLoading(true);
      setLoadingMoreMembers(false);
      setLoadingMoreInvitations(false);
      clearPaginationErrors();
      if (!preserveNotice) {
        setError("");
      }
      try {
        const path = buildTeamListPath(reqBase, {
          q: targetQuery,
          role: targetRole,
        });
        const next = (await api(
          path,
          "GET",
          undefined,
          AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        )) as TeamApiResponse;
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
        setMemberPage(next.memberPage ?? null);
        setInvitationPage(next.invitationPage ?? null);
        const normalizedApplied = targetQuery.normalize("NFC").trim();
        setAppliedQuery(normalizedApplied);
        setAppliedRole(targetRole);
        appliedQueryRef.current = normalizedApplied;
        appliedRoleRef.current = targetRole;
        setDenied(false);
        setRefreshError("");
        setError("");
        return true;
      } catch (e) {
        if (
          controller.signal.aborted ||
          (e as Error).name === "AbortError" ||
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
          // Preserve currently displayed verified results on temporary read failures.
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
    [abortAllReads, base, clearPaginationErrors, handleAuthFailure],
  );

  async function loadMoreMembers(explicitCursor?: string) {
    const cursor = explicitCursor ?? memberPage?.nextCursor ?? null;
    if (
      denied ||
      loading ||
      busy ||
      Boolean(refreshError) ||
      memberCursorInvalid ||
      memberMoreLockRef.current ||
      !cursor ||
      (!explicitCursor && !memberPage?.hasMore)
    ) {
      return;
    }
    memberMoreLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqGen = loadGenRef.current;
    const reqBase = base;
    memberMoreControllerRef.current?.abort();
    const controller = new AbortController();
    memberMoreControllerRef.current = controller;
    setLoadingMoreMembers(true);
    setMemberPageError("");
    try {
      const path = buildTeamListPath(reqBase, {
        q: appliedQueryRef.current,
        role: appliedRoleRef.current,
        section: "members",
        memberCursor: cursor,
      });
      const next = (await api(
        path,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )) as TeamApiResponse;
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      if (!Array.isArray(next?.members)) {
        throw new Error("Invalid team response.");
      }
      setTeam((prev) => {
        const prevIds = new Set(prev.members.map((m) => m.userId));
        const firstNew = next.members!.find((m) => !prevIds.has(m.userId));
        if (firstNew) {
          pendingFocusRef.current = { kind: "member", id: firstNew.userId };
        } else if (!next.memberPage?.hasMore) {
          pendingFocusRef.current = { kind: "fallback" };
        }
        return {
          ...prev,
          members: mergeUniqueMembers(prev.members, next.members!),
        };
      });
      if (next.memberPage) setMemberPage(next.memberPage);
      setRetryMemberCursor(null);
      setMemberCursorInvalid(false);
      setMemberPageError("");
    } catch (e) {
      if (
        controller.signal.aborted ||
        (e as Error).name === "AbortError" ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      const status = (e as { status?: number })?.status;
      if (status === 404 && (e as Error).message === "Team cursor not found.") {
        setRetryMemberCursor(null);
        setMemberCursorInvalid(true);
        setMemberPageError(
          "The member page cursor is no longer valid because the directory changed. Refresh the team list to load the latest pages.",
        );
      } else if (!handleAuthFailure(status)) {
        setRetryMemberCursor(cursor);
        setMemberPageError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Could not load more members. Please try again.",
            TEAM_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      if (memberMoreControllerRef.current === controller) {
        memberMoreControllerRef.current = null;
      }
      if (scopeGen === scopeGenRef.current && reqGen === loadGenRef.current) {
        memberMoreLockRef.current = false;
        setLoadingMoreMembers(false);
      }
    }
  }

  async function loadMoreInvitations(explicitCursor?: string) {
    const cursor = explicitCursor ?? invitationPage?.nextCursor ?? null;
    if (
      denied ||
      loading ||
      busy ||
      Boolean(refreshError) ||
      invitationCursorInvalid ||
      invitationMoreLockRef.current ||
      !cursor ||
      (!explicitCursor && !invitationPage?.hasMore)
    ) {
      return;
    }
    invitationMoreLockRef.current = true;
    const scopeGen = scopeGenRef.current;
    const reqGen = loadGenRef.current;
    const reqBase = base;
    invitationMoreControllerRef.current?.abort();
    const controller = new AbortController();
    invitationMoreControllerRef.current = controller;
    setLoadingMoreInvitations(true);
    setInvitationPageError("");
    try {
      const path = buildTeamListPath(reqBase, {
        q: appliedQueryRef.current,
        role: appliedRoleRef.current,
        section: "invitations",
        invitationCursor: cursor,
      });
      const next = (await api(
        path,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      )) as TeamApiResponse;
      if (
        controller.signal.aborted ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      if (!Array.isArray(next?.invitations)) {
        throw new Error("Invalid team response.");
      }
      setTeam((prev) => {
        const prevIds = new Set(prev.invitations.map((i) => i.id));
        const firstNew = next.invitations!.find((i) => !prevIds.has(i.id));
        if (firstNew) {
          pendingFocusRef.current = { kind: "invitation", id: firstNew.id };
        } else if (!next.invitationPage?.hasMore) {
          pendingFocusRef.current = { kind: "fallback" };
        }
        return {
          ...prev,
          invitations: mergeUniqueInvitations(
            prev.invitations,
            next.invitations!,
          ),
        };
      });
      if (next.invitationPage) setInvitationPage(next.invitationPage);
      setRetryInvitationCursor(null);
      setInvitationCursorInvalid(false);
      setInvitationPageError("");
    } catch (e) {
      if (
        controller.signal.aborted ||
        (e as Error).name === "AbortError" ||
        scopeGen !== scopeGenRef.current ||
        reqGen !== loadGenRef.current ||
        reqBase !== activeBaseRef.current
      )
        return;
      const status = (e as { status?: number })?.status;
      if (status === 404 && (e as Error).message === "Team cursor not found.") {
        setRetryInvitationCursor(null);
        setInvitationCursorInvalid(true);
        setInvitationPageError(
          "The invitation page cursor is no longer valid because the directory changed. Refresh the team list to load the latest pages.",
        );
      } else if (!handleAuthFailure(status)) {
        setRetryInvitationCursor(cursor);
        setInvitationPageError(
          sanitizeUserFacingError(
            (e as Error).message,
            "Could not load more invitations. Please try again.",
            TEAM_SAFE_ERRORS,
          ),
        );
      }
    } finally {
      if (invitationMoreControllerRef.current === controller) {
        invitationMoreControllerRef.current = null;
      }
      if (scopeGen === scopeGenRef.current && reqGen === loadGenRef.current) {
        invitationMoreLockRef.current = false;
        setLoadingMoreInvitations(false);
      }
    }
  }

  useEffect(() => {
    scopeGenRef.current += 1;
    actionLockRef.current = false;
    setTeam(EMPTY_TEAM);
    setMemberPage(null);
    setInvitationPage(null);
    setAppliedQuery("");
    setAppliedRole("ALL");
    appliedQueryRef.current = "";
    appliedRoleRef.current = "ALL";
    setSearchQuery("");
    setRoleFilter("ALL");
    setLoadingMoreMembers(false);
    setLoadingMoreInvitations(false);
    clearPaginationErrors();
    setError("");
    setRefreshError("");
    setNotice("");
    setDenied(false);
    setBusy(false);
    setInviteEmail("");
    setInviteRole("CREATOR");
    void load({ q: "", role: "ALL" });
    const tracker = writeTrackerRef.current;
    return () => {
      scopeGenRef.current += 1;
      actionLockRef.current = false;
      abortAllReads();
      tracker?.clear();
    };
  }, [abortAllReads, base, clearPaginationErrors, owner, load]);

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
    clearPaginationErrors();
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
    clearPaginationErrors();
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
      pendingFocusRef.current = { kind: "after-remove" };
      setNotice("Member removed.");
      setTeam((prev) => ({
        ...prev,
        members: prev.members.filter((m) => m.userId !== member.userId),
      }));
      setMemberPage((prev) =>
        prev
          ? {
              ...prev,
              totalCount: Math.max(0, prev.totalCount - 1),
            }
          : prev,
      );
    } catch (err) {
      releaseWrite();
      if (scopeGen !== scopeGenRef.current || reqBase !== activeBaseRef.current)
        return;
      const status = (err as { status?: number })?.status;
      if (
        (status === 404 &&
          (err as Error).message === "Non-owner member not found.") ||
        !handleAuthFailure(status)
      ) {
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

  const hasServerPaging = memberPage !== null && invitationPage !== null;
  const serverHasMore = Boolean(memberPage?.hasMore || invitationPage?.hasMore);
  const serverFiltered = appliedQuery.length > 0 || appliedRole !== "ALL";
  const normalizedInputQuery = searchQuery.normalize("NFC").trim();
  const hasUnappliedEdits =
    hasServerPaging &&
    (normalizedInputQuery !== appliedQuery || roleFilter !== appliedRole);

  const filteredMembers = useMemo(
    () =>
      hasUnappliedEdits || !hasServerPaging
        ? filterTeamMembers(team.members, searchQuery, roleFilter)
        : team.members,
    [team.members, searchQuery, roleFilter, hasServerPaging, hasUnappliedEdits],
  );
  const filteredInvitations = useMemo(
    () =>
      hasUnappliedEdits || !hasServerPaging
        ? filterTeamInvitations(team.invitations, searchQuery, roleFilter)
        : team.invitations,
    [
      team.invitations,
      searchQuery,
      roleFilter,
      hasServerPaging,
      hasUnappliedEdits,
    ],
  );
  const hasActiveFilters =
    normalizedInputQuery.length > 0 || roleFilter !== "ALL" || serverFiltered;
  const directorySummary = hasServerPaging
    ? formatServerDirectorySummary({
        shownMembers: filteredMembers.length,
        loadedMembers: team.members.length,
        totalMembers: memberPage.totalCount,
        shownInvitations: filteredInvitations.length,
        loadedInvitations: team.invitations.length,
        totalInvitations: invitationPage.totalCount,
        hasUnappliedEdits,
        serverFiltered,
      })
    : formatTeamDirectorySummary({
        shownMembers: filteredMembers.length,
        loadedMembers: team.members.length,
        shownInvitations: filteredInvitations.length,
        loadedInvitations: team.invitations.length,
      });

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (!target || loadingMoreMembers || loadingMoreInvitations) {
      return;
    }
    if (target.kind === "after-remove") {
      if (busy) return;
    } else if (loading) {
      return;
    }
    const active = document.activeElement;
    const focusDropped = !active || active === document.body;
    if (!focusDropped && target.kind !== "after-remove") {
      pendingFocusRef.current = null;
      return;
    }
    if (target.kind === "member") {
      const el = panelRef.current?.querySelector<HTMLElement>(
        `[data-member-id="${CSS.escape(target.id)}"]`,
      );
      if (el) {
        pendingFocusRef.current = null;
        el.focus();
        return;
      }
    } else if (target.kind === "invitation") {
      const el = panelRef.current?.querySelector<HTMLElement>(
        `[data-invitation-id="${CSS.escape(target.id)}"]`,
      );
      if (el) {
        pendingFocusRef.current = null;
        el.focus();
        return;
      }
    } else if (target.kind === "after-remove") {
      const nextRemoveBtn = panelRef.current?.querySelector<HTMLButtonElement>(
        "[data-member-id] button:not([disabled])",
      );
      if (nextRemoveBtn) {
        pendingFocusRef.current = null;
        nextRemoveBtn.focus();
        return;
      }
    }
    pendingFocusRef.current = null;
    if (focusDropped) {
      if (searchInputRef.current && !denied) {
        searchInputRef.current.focus();
      } else if (!loading) {
        refreshButtonRef.current?.focus();
      }
    }
  }, [
    busy,
    denied,
    loading,
    loadingMoreInvitations,
    loadingMoreMembers,
    team.invitations,
    team.members,
  ]);

  function applyServerSearch() {
    if (denied || loading || busy) return;
    void load({ q: searchQuery, role: roleFilter });
  }

  function clearDirectoryFilters() {
    setSearchQuery("");
    setRoleFilter("ALL");
    if (serverFiltered) {
      void load({ q: "", role: "ALL" });
    }
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  return (
    <section
      ref={panelRef}
      className="panel team-panel"
      aria-label="Team management"
    >
      <div className="section-top">
        <h3>People in this workspace</h3>
        <button
          ref={refreshButtonRef}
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
        <div className="alert error">
          <span role="alert">{refreshError}</span>{" "}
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
        <div className={styles.directoryControls} role="search">
          <div className={styles.filterRow}>
            <label htmlFor={searchInputId} className={styles.searchField}>
              Find members or invitations
              <input
                ref={searchInputRef}
                id={searchInputId}
                type="search"
                autoComplete="off"
                spellCheck={false}
                placeholder="Search name or email"
                aria-describedby={scopeNoteId}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && hasServerPaging) {
                    e.preventDefault();
                    applyServerSearch();
                  }
                }}
              />
            </label>
            <label htmlFor={roleFilterId} className={styles.roleField}>
              Filter by role
              <select
                id={roleFilterId}
                value={roleFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!isTeamRoleFilter(next)) return;
                  setRoleFilter(next);
                  if (hasServerPaging && (serverHasMore || serverFiltered)) {
                    void load({ q: searchQuery, role: next });
                  }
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
            <div className={styles.actionRow}>
              {hasServerPaging && (
                <button
                  type="button"
                  className={`button ${styles.clearButton}`}
                  disabled={loading || busy || !hasUnappliedEdits}
                  onClick={applyServerSearch}
                >
                  Search directory
                </button>
              )}
              <button
                type="button"
                className={`button ${styles.clearButton}`}
                disabled={!hasActiveFilters}
                onClick={clearDirectoryFilters}
              >
                Clear filters
              </button>
            </div>
          </div>
          {!loading && (
            <p
              id={summaryId}
              className={styles.summaryRow}
              role="status"
              aria-live="polite"
            >
              <span>{directorySummary}</span>
            </p>
          )}
          <p id={scopeNoteId} className={styles.scopeNote}>
            {hasServerPaging && serverHasMore
              ? "Press Enter or select Search directory to search across all authorized workspace records. Nothing is saved to URLs or browser storage."
              : "Filters only the authorized workspace directory rows already loaded. Nothing is saved to URLs or browser storage."}
          </p>
        </div>
      )}
      {denied && (
        <p className={styles.emptyState}>
          Team directory access is unavailable for your current role or session.
        </p>
      )}
      <div
        className="team-list"
        role={filteredMembers.length > 0 ? "list" : undefined}
        aria-label={
          filteredMembers.length > 0 ? "Workspace members" : undefined
        }
        aria-busy={loading || loadingMoreMembers || undefined}
      >
        {filteredMembers.map((m) => (
          <div
            key={m.userId}
            role="listitem"
            tabIndex={-1}
            className={styles.memberRow}
            data-member-id={m.userId}
            aria-label={`${m.user.name}, ${m.user.email}, ${m.role}`}
          >
            <div className={styles.memberIdentity}>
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
          {serverFiltered
            ? "No members match the current filters."
            : "No members loaded in this workspace."}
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
      {!denied && memberPageError && (
        <div className={`alert error ${styles.loadMoreRow}`}>
          <span role="alert">{memberPageError}</span>
          {retryMemberCursor && !memberCursorInvalid && (
            <button
              type="button"
              className="button"
              disabled={loading || busy || loadingMoreMembers}
              onClick={() => void loadMoreMembers(retryMemberCursor)}
            >
              Retry load more members
            </button>
          )}
        </div>
      )}
      {!denied && memberPage?.hasMore && !memberCursorInvalid && (
        <div className={styles.loadMoreRow}>
          <button
            type="button"
            className="button"
            aria-describedby={!loading ? summaryId : undefined}
            disabled={
              loading || busy || Boolean(refreshError) || loadingMoreMembers
            }
            onClick={() => void loadMoreMembers()}
          >
            {loadingMoreMembers ? "Loading more members…" : "Load more members"}
          </button>
        </div>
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
      {!denied &&
        (team.invitations.length > 0 ||
          (invitationPage !== null && invitationPage.totalCount > 0) ||
          (serverFiltered && invitationPage !== null)) && (
          <>
            <h3>Pending invitations</h3>
            {team.invitations.length === 0 ||
            filteredInvitations.length === 0 ? (
              <p className={styles.emptyState}>
                No pending invitations match the current filters.
              </p>
            ) : (
              <div
                role="list"
                aria-label="Pending workspace invitations"
                aria-busy={loading || loadingMoreInvitations || undefined}
              >
                {filteredInvitations.map((i) => (
                  <div
                    className={`account-row ${styles.invitationRow}`}
                    role="listitem"
                    tabIndex={-1}
                    key={i.id}
                    data-invitation-id={i.id}
                    aria-label={`${i.email}, ${i.role}`}
                  >
                    <span className={styles.invitationEmail}>{i.email}</span>
                    <b>{i.role}</b>
                  </div>
                ))}
              </div>
            )}
            {invitationPageError && (
              <div className={`alert error ${styles.loadMoreRow}`}>
                <span role="alert">{invitationPageError}</span>
                {retryInvitationCursor && !invitationCursorInvalid && (
                  <button
                    type="button"
                    className="button"
                    disabled={loading || busy || loadingMoreInvitations}
                    onClick={() =>
                      void loadMoreInvitations(retryInvitationCursor)
                    }
                  >
                    Retry load more invitations
                  </button>
                )}
              </div>
            )}
            {invitationPage?.hasMore && !invitationCursorInvalid && (
              <div className={styles.loadMoreRow}>
                <button
                  type="button"
                  className="button"
                  aria-describedby={!loading ? summaryId : undefined}
                  disabled={
                    loading ||
                    busy ||
                    Boolean(refreshError) ||
                    loadingMoreInvitations
                  }
                  onClick={() => void loadMoreInvitations()}
                >
                  {loadingMoreInvitations
                    ? "Loading more invitations…"
                    : "Load more invitations"}
                </button>
              </div>
            )}
          </>
        )}
    </section>
  );
}
