export type WorkspaceMembershipItem = {
  organizationId: string;
  role: string;
  organization: {
    id?: string;
    name: string;
    timezone?: string | null;
  };
};

export type WorkspaceDisplayOverride = {
  id?: string;
  name?: string;
  timezone?: string | null;
};

export type WorkspaceFinderOption = {
  organizationId: string;
  role: string;
  displayName: string;
  timezone: string | null;
  label: string;
  isDuplicateName: boolean;
};

export type WorkspaceFilterResult = {
  queryActive: boolean;
  normalizedQuery: string;
  matches: WorkspaceFinderOption[];
  activeOption: WorkspaceFinderOption | null;
  activeFilteredOut: boolean;
  totalCount: number;
};

/**
 * Normalizes workspace names and filter text consistently across Unicode scripts
 * (preserving combining marks such as Devanagari matras) without locale drift.
 */
export function normalizeWorkspaceQuery(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

export function formatWorkspaceRole(role: string): string {
  const cleaned = role.trim().toLowerCase();
  return cleaned || "member";
}

function cleanDisplayName(
  membership: WorkspaceMembershipItem,
  overrides: Record<string, WorkspaceDisplayOverride>,
): string {
  const raw =
    overrides[membership.organizationId]?.name ??
    membership.organization?.name ??
    "";
  return raw.replace(/\s+/g, " ").trim() || "Untitled workspace";
}

function cleanTimezone(
  membership: WorkspaceMembershipItem,
  overrides: Record<string, WorkspaceDisplayOverride>,
): string | null {
  const raw =
    overrides[membership.organizationId]?.timezone ??
    membership.organization?.timezone ??
    null;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/**
 * Builds switcher option labels from already-authorized memberships only.
 * Duplicate displayed names are disambiguated with safe authorized context
 * (role, timezone, and deterministic ordinal) — never organization UUIDs.
 */
export function buildWorkspaceOptions(
  memberships: readonly WorkspaceMembershipItem[],
  overrides: Record<string, WorkspaceDisplayOverride> = {},
): WorkspaceFinderOption[] {
  const base = memberships.map((membership) => {
    const displayName = cleanDisplayName(membership, overrides);
    const timezone = cleanTimezone(membership, overrides);
    const role = formatWorkspaceRole(membership.role);
    return {
      organizationId: membership.organizationId,
      role,
      displayName,
      timezone,
      key: normalizeWorkspaceQuery(displayName),
    };
  });

  const groups = new Map<string, typeof base>();
  for (const item of base) {
    const group = groups.get(item.key);
    if (group) group.push(item);
    else groups.set(item.key, [item]);
  }

  const groupMeta = new Map<
    string,
    { distinctRoles: boolean; distinctRoleTz: boolean; seen: number }
  >();
  for (const [key, items] of groups.entries()) {
    if (items.length <= 1) continue;
    const roles = new Set(items.map((item) => item.role));
    const roleTz = new Set(
      items.map((item) => `${item.role}\u0000${item.timezone ?? ""}`),
    );
    groupMeta.set(key, {
      distinctRoles: roles.size === items.length,
      distinctRoleTz: roleTz.size === items.length,
      seen: 0,
    });
  }

  // A literal workspace name can already contain a role or ordinal suffix.
  // Reserve every real name before generating labels, regardless of list order.
  const reserved = new Set(groups.keys());
  return base.map((item) => {
    const meta = groupMeta.get(item.key);
    if (!meta) {
      return {
        organizationId: item.organizationId,
        role: item.role,
        displayName: item.displayName,
        timezone: item.timezone,
        label: item.displayName,
        isDuplicateName: false,
      };
    }

    meta.seen += 1;
    const tzLabel = item.timezone ?? "timezone unset";
    const candidate = meta.distinctRoles
      ? `${item.displayName} (${item.role})`
      : meta.distinctRoleTz
        ? `${item.displayName} (${item.role} · ${tzLabel})`
        : `${item.displayName} (${item.role} · ${tzLabel} · #${meta.seen})`;

    let label = candidate;
    let suffix = 1;
    while (reserved.has(normalizeWorkspaceQuery(label))) {
      label = candidate + " #" + suffix++;
    }
    reserved.add(normalizeWorkspaceQuery(label));
    return {
      organizationId: item.organizationId,
      role: item.role,
      displayName: item.displayName,
      timezone: item.timezone,
      label,
      isDuplicateName: true,
    };
  });
}

/**
 * Filters already-authorized workspace options by displayed name only.
 * Never mutates selection; callers keep `activeOption` rendered in the select
 * when `activeFilteredOut` is true so browsers never jump selection on typing.
 */
export function filterWorkspaceOptions(
  options: readonly WorkspaceFinderOption[],
  rawQuery: string,
  activeOrgId: string,
): WorkspaceFilterResult {
  const normalizedQuery = normalizeWorkspaceQuery(rawQuery);
  const activeOption =
    options.find((opt) => opt.organizationId === activeOrgId) ?? null;

  if (!normalizedQuery) {
    return {
      queryActive: false,
      normalizedQuery: "",
      matches: [...options],
      activeOption,
      activeFilteredOut: false,
      totalCount: options.length,
    };
  }

  const matches = options.filter((opt) =>
    normalizeWorkspaceQuery(opt.displayName).includes(normalizedQuery),
  );
  const activeFilteredOut =
    activeOption !== null &&
    !matches.some((opt) => opt.organizationId === activeOrgId);

  return {
    queryActive: true,
    normalizedQuery,
    matches,
    activeOption,
    activeFilteredOut,
    totalCount: options.length,
  };
}
