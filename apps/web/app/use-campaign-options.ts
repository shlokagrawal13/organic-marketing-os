"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { api } from "./api-client";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
type Any = Record<string, any>;
export function validateCampaignCursor(cursor: unknown, items: Any[]) {
  if (
    items.length > 25 ||
    new Set(items.map((row) => row.id)).size !== items.length ||
    (cursor !== null && (items.length !== 25 || cursor !== items.at(-1)?.id))
  )
    throw new Error("Invalid campaign page.");
}
export function validateCampaignRows(
  ca: unknown,
  base: string,
  initialCampaignId?: string,
): asserts ca is Any[] {
  if (
    !Array.isArray(ca) ||
    ca.some(
      (row) =>
        !row ||
        typeof row.organizationId !== "string" ||
        "/workspaces/" + row.organizationId !== base ||
        typeof row.id !== "string" ||
        !row.id.trim() ||
        (initialCampaignId && row.id !== initialCampaignId) ||
        typeof row.name !== "string" ||
        !Number.isSafeInteger(row._count?.content) ||
        row._count.content < 0 ||
        ![
          row.goal,
          row.description,
          row.audience,
          row.startsAt,
          row.endsAt,
        ].every((field) => field == null || typeof field === "string"),
    )
  )
    throw new Error("Could not verify campaign data.");
}

type CampaignOption = { id: string; name: string };
export function useCampaignOptions(
  base: string,
  itemId: string | null | undefined,
  selected: string | null,
) {
  const scope = itemId === undefined ? null : base + "/" + (itemId ?? "new");
  const [page, setPage] = useState<{
    scope: string;
    rows: CampaignOption[];
    cursor: string | null;
    linked: CampaignOption | null;
  } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const active = page?.scope === scope ? page : null;
  const rows = active?.rows ?? [];
  const options =
    active?.linked && !rows.some((row) => row.id === active.linked?.id)
      ? [active.linked, ...rows]
      : rows;
  const missing =
    selected && !options.some((row) => row.id === selected) ? selected : null;
  const selectedRef = useRef(selected);
  useLayoutEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  const read = useCallback(
    async (previous: typeof page, trigger?: HTMLButtonElement) => {
      if (!scope) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setError("");
      setLoading(true);
      const get = (path: string) =>
        api(base + "/campaigns/" + path, "GET", undefined, controller.signal);
      const linkedId = previous ? null : selectedRef.current;
      try {
        const [result, linked] = await readProtectedSnapshot([
          get(
            "directory/page" +
              (previous?.cursor
                ? "?after=" + encodeURIComponent(previous.cursor)
                : ""),
          ),
          linkedId ? get(encodeURIComponent(linkedId)) : Promise.resolve(null),
        ]);
        if (controller.signal.aborted) return;
        validateCampaignRows(result.items, base);
        validateCampaignCursor(result.nextCursor, result.items);
        if (linkedId) validateCampaignRows([linked], base, linkedId);
        const old = previous?.rows ?? [];
        const seen = new Set(old.map((row) => row.id));
        if (result.items.some((row: CampaignOption) => seen.has(row.id)))
          throw new Error("Repeated campaign");
        setPage({
          scope,
          rows: [...old, ...result.items],
          cursor: result.nextCursor,
          linked: previous?.linked ?? linked,
        });
        if (previous && trigger && document.activeElement === trigger) {
          const id = trigger.getAttribute("aria-controls");
          (id ? document.getElementById(id) : picker.current)?.focus();
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        if (
          accessDenied(e) ||
          !previous ||
          (e as { status?: number })?.status === 400
        ) {
          setPage(null);
          setError(
            accessDenied(e)
              ? "Campaign access is unavailable."
              : "Could not verify campaigns. Reload the list.",
          );
        } else setError("Could not load more campaigns. Try again.");
      } finally {
        if (request.current === controller) {
          request.current = null;
          setLoading(false);
        }
      }
    },
    [base, scope],
  );
  useEffect(() => {
    setPage(null);
    setError("");
    void read(null);
    return () => request.current?.abort();
  }, [read, retry]);
  useEffect(() => {
    if (active && missing && !loading && !error) void read(null);
  }, [active, missing, loading, error, read]);
  const deny = useCallback(() => {
    request.current?.abort();
    setPage(null);
    setError("Campaign access is unavailable.");
  }, []);
  return {
    deny,
    picker,
    moreButton,
    options,
    loading,
    error,
    missing,
    disabled: !active || Boolean(missing),
    cursor: active?.cursor,
    more: (event: React.MouseEvent<HTMLButtonElement>) => {
      if (active?.cursor && !request.current)
        void read(active, event.currentTarget);
    },
    reload: () => setRetry((n) => n + 1),
  };
}
