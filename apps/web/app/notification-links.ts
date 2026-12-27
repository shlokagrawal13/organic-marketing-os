export type NotificationLinkTarget =
  | { kind: "content"; id: string }
  | { kind: "ai"; id: string }
  | { kind: "render"; id: string }
  | { kind: "review"; id: string }
  | { kind: "publications" }
  | { kind: "media" }
  | { kind: "growth" }
  | { kind: "billing" };

/** Resolve a persisted link into a same-workspace UI target. */
export function resolveNotificationLink(
  base: string,
  link: string | null | undefined,
): NotificationLinkTarget | null {
  // Match the persisted relative path literally before any URL normalization.
  const normalizedBase = base.replace(/\/+$/, "");
  if (!/^\/workspaces\/[A-Za-z0-9_-]+$/.test(normalizedBase)) return null;
  const prefix = normalizedBase + "/";
  if (typeof link !== "string" || !link.startsWith(prefix)) return null;
  const segments = link.slice(prefix.length).split("/");
  if (segments.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  if (segments.length === 1 && segments[0] === "growth")
    return { kind: "growth" };

  if (segments.length === 2 && segments[0] === "content")
    return { kind: "content", id: segments[1] };
  if (segments.length === 3 && segments[0] === "ai" && segments[1] === "jobs")
    return { kind: "ai", id: segments[2] };
  if (segments.length === 2 && segments[0] === "renders")
    return { kind: "render", id: segments[1] };
  if (segments.length === 2 && segments[0] === "reviews")
    return { kind: "review", id: segments[1] };
  if (segments.length === 1 && segments[0] === "publications")
    return { kind: "publications" };
  if (segments.length === 1 && segments[0] === "media")
    return { kind: "media" };
  if (segments.length === 1 && segments[0] === "billing")
    return { kind: "billing" };
  return null;
}
