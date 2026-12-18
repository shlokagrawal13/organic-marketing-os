import { z } from "zod";
import {
  isValidCalendarDate,
  utcDayEndExclusive,
  utcDayStart,
  type SearchPageFilters,
} from "../../../packages/core/workspace-search";

// PostgreSQL left(..., 240) counts Unicode code points, not UTF-16 units.
const excerpt = z
  .string()
  .max(480)
  .refine((value) => Array.from(value).length <= 240);
const match = z.strictObject({
  kind: z.enum(["content", "campaign", "asset", "publication", "research"]),
  id: z.uuid(),
  title: excerpt,
  summary: excerpt,
  status: z.string().min(1).max(100),
  archived: z.boolean(),
  updatedAt: z.iso.datetime(),
});
const page = z.strictObject({
  items: z.array(match).max(20),
  nextSkip: z.int().positive().max(1000).nullable(),
  truncated: z.boolean(),
});
export type SearchResult = Omit<z.infer<typeof match>, "updatedAt">;
export function parseSearchPage(
  raw: unknown,
  skip: number,
  kind: string,
  includeArchived: boolean,
  filters?: SearchPageFilters,
) {
  const parsed = page.safeParse(raw);
  if (!parsed.success) return null;
  const { items, nextSkip, truncated } = parsed.data;
  if (nextSkip !== null && (nextSkip !== skip + 20 || items.length !== 20))
    return null;
  if (truncated && (skip !== 1000 || items.length !== 20 || nextSkip !== null))
    return null;
  const fromMs =
    filters?.from && isValidCalendarDate(filters.from)
      ? utcDayStart(filters.from).getTime()
      : null;
  const toExclusiveMs =
    filters?.to && isValidCalendarDate(filters.to)
      ? utcDayEndExclusive(filters.to).getTime()
      : null;
  if (
    (filters?.from && fromMs === null) ||
    (filters?.to && toExclusiveMs === null)
  ) {
    return null;
  }
  const seen = new Set<string>();
  let prevTs: number | null = null;
  for (const item of items) {
    const key = item.kind + ":" + item.id;
    if (seen.has(key) || (kind !== "all" && kind !== item.kind)) return null;
    if (
      item.archived &&
      (!includeArchived || !["asset", "content"].includes(item.kind))
    )
      return null;
    if (
      item.kind === "content" &&
      item.archived !== (item.status === "ARCHIVED")
    )
      return null;
    if (filters?.status && item.status !== filters.status) return null;
    if (
      filters?.assetKind &&
      (item.kind !== "asset" || item.status !== filters.assetKind)
    )
      return null;
    const ts = Date.parse(item.updatedAt);
    if (fromMs !== null || toExclusiveMs !== null) {
      if (!Number.isFinite(ts)) return null;
      if (fromMs !== null && ts < fromMs) return null;
      if (toExclusiveMs !== null && ts >= toExclusiveMs) return null;
    }
    if (
      prevTs !== null &&
      Number.isFinite(ts) &&
      ((filters?.sort === "newest" && ts > prevTs) ||
        (filters?.sort === "oldest" && ts < prevTs))
    ) {
      return null;
    }
    if (Number.isFinite(ts)) prevTs = ts;
    seen.add(key);
  }
  return parsed.data;
}
