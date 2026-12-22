export type ActivityRow = {
  id: string;
  organizationId: string;
  action: string;
  createdAt: string;
  detail?: { revision: number };
};

export function parseWorkspaceActivity(
  raw: unknown,
  base: string,
): ActivityRow[] {
  const invalid = () => new Error("Invalid workspace activity response.");
  if (!Array.isArray(raw) || raw.length > 100) throw invalid();
  const seen = new Set<string>();
  return raw.map((row) => {
    if (
      typeof row?.organizationId !== "string" ||
      !row.organizationId ||
      base !== "/workspaces/" + row.organizationId ||
      typeof row.id !== "string" ||
      !row.id.trim() ||
      seen.has(row.id) ||
      typeof row.action !== "string" ||
      !row.action.trim() ||
      typeof row.createdAt !== "string" ||
      !Number.isFinite(Date.parse(row.createdAt))
    )
      throw invalid();
    seen.add(row.id);
    const { id, organizationId, action, createdAt } = row;
    const revision = row.detail?.revision;
    if (
      revision !== undefined &&
      (!Number.isSafeInteger(revision) || revision < 0)
    )
      throw invalid();
    return {
      id,
      organizationId,
      action,
      createdAt,
      ...(revision === undefined ? {} : { detail: { revision } }),
    };
  });
}
