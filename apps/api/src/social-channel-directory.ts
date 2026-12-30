import { BadRequestException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

export const SOCIAL_DIRECTORY_DEFAULT_TAKE = 50;
export const SOCIAL_DIRECTORY_MAX_TAKE = 100;
export const SOCIAL_DIRECTORY_MAX_INCLUDE_IDS = 10;
export const SOCIAL_DIRECTORY_CURSOR_MAX_LENGTH = 512;
const YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";

export function locallyEligibleYoutubeWhere(
  organizationId: string,
  evaluatedAt: Date,
): Prisma.SocialConnectionWhereInput {
  return {
    organizationId,
    provider: "YOUTUBE",
    revokedAt: null,
    refreshPendingAt: null,
    tokenExpiresAt: { gt: evaluatedAt },
    OR: [
      { refreshTokenExpiresAt: null },
      { refreshTokenExpiresAt: { gt: evaluatedAt } },
    ],
    scopes: { has: YOUTUBE_UPLOAD_SCOPE },
  };
}

export const socialConnectionMetadataSelect = {
  id: true,
  organizationId: true,
  provider: true,
  externalAccountId: true,
  accountLabel: true,
  scopes: true,
  tokenExpiresAt: true,
  refreshTokenExpiresAt: true,
  refreshPendingAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

const uuidSchema = z.string().uuid();
const allowedQueryKeys = new Set(["paged", "take", "cursor", "includeIds"]);
const strictIsoDateSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
  )
  .refine((v) => Number.isFinite(Date.parse(v)));

const cursorPayloadSchema = z
  .object({
    v: z.literal(1),
    o: uuidSchema,
    c: strictIsoDateSchema,
    id: uuidSchema,
  })
  .strict();

export type ParsedSocialDirectoryQuery =
  | { mode: "legacy" }
  | {
      mode: "paged";
      take: number;
      cursor: string | null;
      includeIds: string[];
    };

function singleStringParam(value: unknown, key: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new BadRequestException(`Invalid ${key} parameter.`);
  }
  return value;
}

export function parseSocialDirectoryQuery(
  rawQuery: unknown,
): ParsedSocialDirectoryQuery {
  if (rawQuery === undefined || rawQuery === null) return { mode: "legacy" };
  if (typeof rawQuery !== "object" || Array.isArray(rawQuery)) {
    throw new BadRequestException("Invalid query parameters.");
  }
  const query = rawQuery as Record<string, unknown>;
  const keys = Object.keys(query);
  if (keys.length === 0) return { mode: "legacy" };
  for (const key of keys) {
    if (!allowedQueryKeys.has(key)) {
      throw new BadRequestException("Unsupported query parameter.");
    }
  }

  const pagedRaw = singleStringParam(query.paged, "paged");
  const takeRaw = singleStringParam(query.take, "take");
  const cursorRaw = singleStringParam(query.cursor, "cursor");
  const includeIdsRaw = singleStringParam(query.includeIds, "includeIds");

  if (pagedRaw !== undefined && pagedRaw !== "1" && pagedRaw !== "true") {
    throw new BadRequestException("Invalid paged parameter.");
  }

  let take = SOCIAL_DIRECTORY_DEFAULT_TAKE;
  if (takeRaw !== undefined) {
    if (!/^[1-9]\d{0,2}$/.test(takeRaw)) {
      throw new BadRequestException("Invalid take parameter.");
    }
    take = Number(takeRaw);
    if (take < 1 || take > SOCIAL_DIRECTORY_MAX_TAKE) {
      throw new BadRequestException(
        `Page size must be between 1 and ${SOCIAL_DIRECTORY_MAX_TAKE}.`,
      );
    }
  }

  let cursor: string | null = null;
  if (cursorRaw !== undefined) {
    if (
      cursorRaw.length === 0 ||
      cursorRaw.length > SOCIAL_DIRECTORY_CURSOR_MAX_LENGTH ||
      !/^[A-Za-z0-9_-]+$/.test(cursorRaw)
    ) {
      throw new BadRequestException("Invalid pagination cursor.");
    }
    cursor = cursorRaw;
  }

  const includeIds: string[] = [];
  if (includeIdsRaw !== undefined) {
    if (includeIdsRaw.length === 0) {
      throw new BadRequestException("Invalid includeIds parameter.");
    }
    const seen = new Set<string>();
    for (const part of includeIdsRaw.split(",")) {
      const trimmed = part.trim();
      const parsedId = uuidSchema.safeParse(trimmed);
      if (!parsedId.success || part !== trimmed) {
        throw new BadRequestException("Invalid includeIds parameter.");
      }
      if (!seen.has(parsedId.data)) {
        seen.add(parsedId.data);
        includeIds.push(parsedId.data);
      }
    }
    if (includeIds.length > SOCIAL_DIRECTORY_MAX_INCLUDE_IDS) {
      throw new BadRequestException(
        `At most ${SOCIAL_DIRECTORY_MAX_INCLUDE_IDS} channel IDs may be requested.`,
      );
    }
  }

  return { mode: "paged", take, cursor, includeIds };
}

export function encodeSocialDirectoryCursor(
  organizationId: string,
  row: { id: string; createdAt: Date },
): string {
  const payload = JSON.stringify({
    v: 1,
    o: organizationId,
    c: row.createdAt.toISOString(),
    id: row.id,
  });
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeSocialDirectoryCursor(
  rawCursor: string,
  expectedOrganizationId: string,
): { id: string; createdAt: Date } {
  if (
    rawCursor.length === 0 ||
    rawCursor.length > SOCIAL_DIRECTORY_CURSOR_MAX_LENGTH ||
    !/^[A-Za-z0-9_-]+$/.test(rawCursor)
  ) {
    throw new BadRequestException("Invalid pagination cursor.");
  }
  let parsedJson: unknown;
  try {
    const decoded = Buffer.from(rawCursor, "base64url").toString("utf8");
    if (Buffer.from(decoded, "utf8").toString("base64url") !== rawCursor) {
      throw new Error("non-canonical");
    }
    parsedJson = JSON.parse(decoded);
  } catch {
    throw new BadRequestException("Invalid pagination cursor.");
  }
  const result = cursorPayloadSchema.safeParse(parsedJson);
  if (!result.success || result.data.o !== expectedOrganizationId) {
    throw new BadRequestException("Invalid pagination cursor.");
  }
  return { id: result.data.id, createdAt: new Date(result.data.c) };
}

export async function loadSocialDirectoryPage(
  db: PrismaClient,
  organizationId: string,
  query: Extract<ParsedSocialDirectoryQuery, { mode: "paged" }>,
) {
  const decodedCursor = query.cursor
    ? decodeSocialDirectoryCursor(query.cursor, organizationId)
    : null;

  return db.$transaction(
    async (tx) => {
      if (decodedCursor) {
        const anchor = await tx.socialConnection.findFirst({
          where: { id: decodedCursor.id, organizationId },
          select: { id: true, createdAt: true },
        });
        if (
          !anchor ||
          anchor.createdAt.getTime() !== decodedCursor.createdAt.getTime()
        ) {
          throw new BadRequestException(
            "Channel list cursor is no longer valid. Refresh the list.",
          );
        }
      }

      const evaluatedAt = new Date();
      const pageWhere: Prisma.SocialConnectionWhereInput = decodedCursor
        ? {
            organizationId,
            OR: [
              { createdAt: { lt: decodedCursor.createdAt } },
              {
                createdAt: decodedCursor.createdAt,
                id: { lt: decodedCursor.id },
              },
            ],
          }
        : { organizationId };

      const [
        rawRows,
        totalCount,
        nonRevokedCount,
        locallyEligibleCount,
        includedItems,
      ] = await Promise.all([
        tx.socialConnection.findMany({
          where: pageWhere,
          select: socialConnectionMetadataSelect,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: query.take + 1,
        }),
        tx.socialConnection.count({ where: { organizationId } }),
        tx.socialConnection.count({
          where: { organizationId, revokedAt: null },
        }),
        tx.socialConnection.count({
          where: locallyEligibleYoutubeWhere(organizationId, evaluatedAt),
        }),
        query.includeIds.length > 0
          ? tx.socialConnection.findMany({
              where: { organizationId, id: { in: query.includeIds } },
              select: socialConnectionMetadataSelect,
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            })
          : Promise.resolve([]),
      ]);

      const hasMore = rawRows.length > query.take;
      const items = rawRows.slice(0, query.take);
      const nextCursor =
        hasMore && items.length > 0
          ? encodeSocialDirectoryCursor(organizationId, items[items.length - 1])
          : null;
      const foundIncluded = new Set(includedItems.map((row) => row.id));
      const missingIncludedIds = query.includeIds.filter(
        (id) => !foundIncluded.has(id),
      );

      return {
        organizationId,
        items,
        includedItems,
        missingIncludedIds,
        totalCount,
        nonRevokedCount,
        locallyEligibleCount,
        take: query.take,
        nextCursor,
        hasMore,
        truncated: hasMore,
        evaluatedAt: evaluatedAt.toISOString(),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
