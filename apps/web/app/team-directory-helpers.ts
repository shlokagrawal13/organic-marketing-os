export const ALL_TEAM_ROLES = [
  "OWNER",
  "ADMIN",
  "EDITOR",
  "CREATOR",
  "ANALYST",
  "CLIENT",
] as const;

export const DEFAULT_TEAM_PAGE_SIZE = 50;

export type TeamRole = (typeof ALL_TEAM_ROLES)[number];
export type TeamRoleFilter = "ALL" | TeamRole;
export type TeamDirectorySection = "all" | "members" | "invitations";

export type TeamPageMeta = {
  take: number;
  totalCount: number;
  nextCursor: string | null;
  hasMore: boolean;
};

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

export function buildTeamListPath(
  base: string,
  options: {
    q?: string;
    role?: TeamRoleFilter;
    memberTake?: number;
    memberCursor?: string;
    invitationTake?: number;
    invitationCursor?: string;
    section?: TeamDirectorySection;
  } = {},
): string {
  const qs = new URLSearchParams();
  const trimmedQuery = options.q ? options.q.normalize("NFC").trim() : "";
  if (trimmedQuery) qs.set("q", trimmedQuery);
  if (options.role && options.role !== "ALL") qs.set("role", options.role);
  if (options.section && options.section !== "all") {
    qs.set("section", options.section);
  }
  if (
    options.memberTake !== undefined &&
    options.memberTake !== DEFAULT_TEAM_PAGE_SIZE
  ) {
    qs.set("memberTake", String(options.memberTake));
  }
  if (options.memberCursor) qs.set("memberCursor", options.memberCursor);
  if (
    options.invitationTake !== undefined &&
    options.invitationTake !== DEFAULT_TEAM_PAGE_SIZE
  ) {
    qs.set("invitationTake", String(options.invitationTake));
  }
  if (options.invitationCursor) {
    qs.set("invitationCursor", options.invitationCursor);
  }
  const encoded = qs.toString();
  return encoded ? `${base}/team?${encoded}` : `${base}/team`;
}

export function mergeUniqueMembers<T extends { userId: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map((item) => item.userId));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.userId)) {
      seen.add(item.userId);
      merged.push(item);
    }
  }
  return merged;
}

export function mergeUniqueInvitations<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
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

export function formatServerDirectorySummary(counts: {
  shownMembers: number;
  loadedMembers: number;
  totalMembers: number;
  shownInvitations: number;
  loadedInvitations: number;
  totalInvitations: number;
  hasUnappliedEdits: boolean;
  serverFiltered: boolean;
}): string {
  const memberNoun = counts.totalMembers === 1 ? "member" : "members";
  const inviteNoun =
    counts.totalInvitations === 1 ? "invitation" : "invitations";
  if (counts.hasUnappliedEdits) {
    return `Showing ${counts.shownMembers} matching among ${counts.loadedMembers} loaded (${counts.totalMembers} total ${memberNoun}) · ${counts.shownInvitations} matching among ${counts.loadedInvitations} loaded (${counts.totalInvitations} total ${inviteNoun}).`;
  }
  const suffix = counts.serverFiltered ? " (server-filtered)" : "";
  return `Showing ${counts.loadedMembers} of ${counts.totalMembers} ${memberNoun} · ${counts.loadedInvitations} of ${counts.totalInvitations} ${inviteNoun}${suffix}.`;
}
