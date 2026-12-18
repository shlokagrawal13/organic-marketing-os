import { z } from "zod";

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
) {
  const parsed = page.safeParse(raw);
  if (!parsed.success) return null;
  const { items, nextSkip, truncated } = parsed.data;
  if (nextSkip !== null && (nextSkip !== skip + 20 || items.length !== 20))
    return null;
  if (truncated && (skip !== 1000 || items.length !== 20 || nextSkip !== null))
    return null;
  const seen = new Set<string>();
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
    seen.add(key);
  }
  return parsed.data;
}
