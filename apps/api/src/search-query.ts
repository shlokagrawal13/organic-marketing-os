import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  ALL_SEARCH_STATUSES,
  ASSET_SEARCH_MEDIA_TYPES,
  SEARCH_KINDS,
  SEARCH_SORT_OPTIONS,
  calendarDateSchema,
  statusesForSearchKind,
  utcDayEndExclusive,
  utcDayStart,
} from "../../../packages/core/workspace-search";

export const workspaceSearchQuery = z
  .object({
    q: z.string().trim().min(2).max(200),
    kind: z.enum(SEARCH_KINDS).default("all"),
    includeArchived: z.enum(["true", "false"]).default("false"),
    from: calendarDateSchema.optional(),
    to: calendarDateSchema.optional(),
    status: z.enum(ALL_SEARCH_STATUSES).optional(),
    assetKind: z.enum(ASSET_SEARCH_MEDIA_TYPES).optional(),
    sort: z.enum(SEARCH_SORT_OPTIONS).default("relevance"),
    skip: z.coerce.number().int().min(0).max(1000).default(0),
    take: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "End date must be on or after start date.",
      });
    }
    if (value.status) {
      const allowed = statusesForSearchKind(value.kind);
      if (allowed.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["status"],
          message:
            "Status filter requires content, publication, or research search type.",
        });
      } else if (!allowed.includes(value.status)) {
        ctx.addIssue({
          code: "custom",
          path: ["status"],
          message: `Status ${value.status} is not valid for ${value.kind} search.`,
        });
      }
    }
    if (value.assetKind && value.kind !== "asset") {
      ctx.addIssue({
        code: "custom",
        path: ["assetKind"],
        message: "Media type filter requires asset search type.",
      });
    }
  });

export type SearchRow = {
  kind: "content" | "campaign" | "asset" | "publication" | "research";
  id: string;
  title: string;
  summary: string;
  status: string;
  archived: boolean;
  updatedAt: Date;
};

function dateRangePredicate(
  column: Prisma.Sql,
  from: string | undefined,
  to: string | undefined,
): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (from) {
    parts.push(
      Prisma.sql`AND ${column} >= (${utcDayStart(from).toISOString()}::timestamptz AT TIME ZONE 'UTC')`,
    );
  }
  if (to) {
    parts.push(
      Prisma.sql`AND ${column} < (${utcDayEndExclusive(to).toISOString()}::timestamptz AT TIME ZONE 'UTC')`,
    );
  }
  return parts.length ? Prisma.join(parts, " ") : Prisma.empty;
}

// Every branch constrains the tenant before ranking. Values are bound by Prisma;
// result projections deliberately exclude storage keys, credentials and full bodies.
export function workspaceSearchSql(
  organizationId: string,
  input: z.output<typeof workspaceSearchQuery>,
) {
  const { q, kind, skip, take, from, to, status, assetKind, sort } = input;
  const archived = input.includeArchived === "true";
  const updatedRange = dateRangePredicate(Prisma.sql`"updatedAt"`, from, to);
  const createdRange = dateRangePredicate(Prisma.sql`"createdAt"`, from, to);
  const contentStatusClause =
    kind === "content" && status
      ? Prisma.sql`AND status::text = ${status}`
      : Prisma.empty;
  const publicationStatusClause =
    kind === "publication" && status
      ? Prisma.sql`AND status::text = ${status}`
      : Prisma.empty;
  const researchStatusClause =
    kind === "research" && status
      ? Prisma.sql`AND "reviewStatus"::text = ${status}`
      : Prisma.empty;
  const assetKindClause =
    kind === "asset" && assetKind
      ? Prisma.sql`AND kind::text = ${assetKind}`
      : Prisma.empty;

  // Only static SQL fragments enter the union. A single-domain query never
  // references other tables. Explicit CTE columns keep every projection stable.
  const sources = {
    content: Prisma.sql`
      SELECT 'content'::text AS kind, id, left(title, 240) AS title,
        left(body, 240) AS summary, status::text AS status,
        (status = 'ARCHIVED') AS archived, "updatedAt",
        ts_rank(to_tsvector('simple', title || ' ' || body || ' ' || hook), needle.query) AS rank
      FROM "ContentItem", needle
      WHERE "organizationId" = ${organizationId}
        AND (${archived} OR status <> 'ARCHIVED')
        ${contentStatusClause}
        ${updatedRange}
        AND to_tsvector('simple', title || ' ' || body || ' ' || hook) @@ needle.query`,
    campaign: Prisma.sql`
      SELECT 'campaign', id, left(name, 240), left(goal || ' ' || description, 240),
        'CAMPAIGN', false, "createdAt",
        ts_rank(to_tsvector('simple', name || ' ' || goal || ' ' || audience || ' ' || description), needle.query)
      FROM "Campaign", needle
      WHERE "organizationId" = ${organizationId}
        ${createdRange}
        AND to_tsvector('simple', name || ' ' || goal || ' ' || audience || ' ' || description) @@ needle.query`,
    asset: Prisma.sql`
      SELECT 'asset', id, left(name, 240), left(array_to_string(tags, ', '), 240),
        kind::text, ("archivedAt" IS NOT NULL), "createdAt",
        ts_rank(to_tsvector('simple', name || ' ' || array_to_string(tags, ' ')), needle.query)
      FROM "Asset", needle
      WHERE "organizationId" = ${organizationId}
        AND (${archived} OR "archivedAt" IS NULL)
        ${assetKindClause}
        ${createdRange}
        AND to_tsvector('simple', name || ' ' || array_to_string(tags, ' ')) @@ needle.query`,
    publication: Prisma.sql`
      SELECT 'publication', id, left(coalesce(snapshot->>'title', ''), 240),
        left(coalesce(snapshot->>'body', ''), 240), status::text, false, "createdAt",
        ts_rank(to_tsvector('simple', coalesce(snapshot->>'title', '') || ' ' ||
          coalesce(snapshot->>'body', '') || ' ' || coalesce(snapshot->>'hook', '') || ' ' || platform), needle.query)
      FROM "PublicationIntent", needle
      WHERE "organizationId" = ${organizationId}
        ${publicationStatusClause}
        ${createdRange}
        AND to_tsvector('simple', coalesce(snapshot->>'title', '') || ' ' ||
          coalesce(snapshot->>'body', '') || ' ' || coalesce(snapshot->>'hook', '') || ' ' || platform) @@ needle.query`,
    research: Prisma.sql`
      SELECT 'research', id, left(title, 240), left(summary, 240),
        "reviewStatus"::text, false, "updatedAt",
        ts_rank(to_tsvector('simple', title || ' ' || summary || ' ' ||
          coalesce("sourceLabel", '') || ' ' || market || ' ' || language), needle.query)
      FROM "ResearchRecord", needle
      WHERE "organizationId" = ${organizationId}
        ${researchStatusClause}
        ${updatedRange}
        AND to_tsvector('simple', title || ' ' || summary || ' ' ||
          coalesce("sourceLabel", '') || ' ' || market || ' ' || language) @@ needle.query`,
  };
  const matches =
    kind === "all"
      ? Prisma.join(Object.values(sources), " UNION ALL ")
      : sources[kind];
  const orderBy =
    sort === "newest"
      ? Prisma.sql`ORDER BY "updatedAt" DESC, rank DESC, kind ASC, id ASC`
      : sort === "oldest"
        ? Prisma.sql`ORDER BY "updatedAt" ASC, rank DESC, kind ASC, id ASC`
        : Prisma.sql`ORDER BY rank DESC, "updatedAt" DESC, kind ASC, id ASC`;
  return Prisma.sql`
    WITH needle AS (SELECT plainto_tsquery('simple', ${q}) AS query),
    matches(kind, id, title, summary, status, archived, "updatedAt", rank) AS (
      ${matches}
    )
    SELECT kind, id, title, summary, status, archived, "updatedAt"
    FROM matches ${orderBy}
    LIMIT ${take + 1} OFFSET ${skip}`;
}
