export const ALL_TEAM_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
  "CLIENT",
] as const;

export type TeamRole = (typeof ALL_TEAM_ROLES)[number];
export type TeamRoleFilter = "ALL" | TeamRole;

export type FilterableTeamMember = {
  userId: string;
  role: string;
  user: { id?: string; name: string; email: string };
};

export type FilterableTeamInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt?: string;
};

export function normalizeDirectoryQuery(raw: string): string {
  return raw.normalize("NFC").trim().toLocaleLowerCase();
}

export function isTeamRoleFilter(value: string): value is TeamRoleFilter {
  return (
    value === "ALL" || (ALL_TEAM_ROLES as readonly string[]).includes(value)
  );
}

export function filterTeamMembers<T extends FilterableTeamMember>(
  members: readonly T[],
  rawQuery: string,
  roleFilter: TeamRoleFilter,
): T[] {
  const query = normalizeDirectoryQuery(rawQuery);
  return members.filter((member) => {
    if (roleFilter !== "ALL" && member.role !== roleFilter) {
      return false;
    }
    if (!query) return true;
    const name = normalizeDirectoryQuery(member.user?.name ?? "");
    const email = normalizeDirectoryQuery(member.user?.email ?? "");
    return name.includes(query) || email.includes(query);
  });
}

export function filterTeamInvitations<T extends FilterableTeamInvitation>(
  invitations: readonly T[],
  rawQuery: string,
  roleFilter: TeamRoleFilter,
): T[] {
  const query = normalizeDirectoryQuery(rawQuery);
  return invitations.filter((invitation) => {
    if (roleFilter !== "ALL" && invitation.role !== roleFilter) {
      return false;
    }
    if (!query) return true;
    const email = normalizeDirectoryQuery(invitation.email ?? "");
    return email.includes(query);
  });
}

export function formatTeamDirectorySummary(counts: {
  shownMembers: number;
  loadedMembers: number;
  shownInvitations: number;
  loadedInvitations: number;
}): string {
  const memberNoun = counts.loadedMembers === 1 ? "member" : "members";
  const inviteNoun =
    counts.loadedInvitations === 1 ? "invitation" : "invitations";
  return `Showing ${counts.shownMembers} of ${counts.loadedMembers} loaded ${memberNoun} · ${counts.shownInvitations} of ${counts.loadedInvitations} loaded ${inviteNoun}.`;
}
