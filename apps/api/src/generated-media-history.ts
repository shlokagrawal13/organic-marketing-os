import { BadRequestException, NotFoundException } from "@nestjs/common";
import { MediaGeneration, Prisma } from "@prisma/client";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Db } from "./common";
import {
  MEDIA_HISTORY_CURSOR_TTL_MS,
  MediaHistoryValidationError,
  isPlainObject,
  isUuidString,
  parseMediaHistoryQuery,
  type MediaGenerationKindFilter,
  type MediaGenerationStateFilter,
} from "../../../packages/core/generated-media-history";

const EPHEMERAL_SECRET = randomBytes(32).toString("hex");

function defaultCursorSecret(): string {
  return (
    process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY || EPHEMERAL_SECRET
  );
}

export function hashMediaHistoryFilters(filters: {
  state?: MediaGenerationStateFilter;
  kind?: MediaGenerationKindFilter;
}): string {
  return createHash("sha256")
    .update(JSON.stringify([filters.state ?? "", filters.kind ?? ""]))
    .digest("hex");
}

interface MediaHistoryCursorPayload {
  v: 1;
  org: string;
  fh: string;
  ts: string;
  id: string;
  exp: number;
}

export class MediaHistoryCursorCodec {
  constructor(private readonly secret: string = defaultCursorSecret()) {}

  encode(
    input: {
      organizationId: string;
      filterHash: string;
      createdAt: Date;
      id: string;
    },
    nowMs = Date.now(),
    ttlMs = MEDIA_HISTORY_CURSOR_TTL_MS,
  ): string {
    const payload: MediaHistoryCursorPayload = {
      v: 1,
      org: input.organizationId,
      fh: input.filterHash,
      ts: input.createdAt.toISOString(),
      id: input.id,
      exp: nowMs + ttlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
    );
    const sigB64 = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest("base64url");
    return `${payloadB64}.${sigB64}`;
  }

  decode(
    token: string,
    expectedOrg: string,
    expectedFilterHash: string,
    nowMs = Date.now(),
  ): { createdAt: Date; id: string } {
    const invalid = () =>
      new BadRequestException(
        "History cursor is invalid or does not match the current filters.",
      );
    const dot = token.indexOf(".");
    if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) throw invalid();
    const payloadB64 = token.slice(0, dot);
    const sigB64 = token.slice(dot + 1);
    if (!payloadB64 || !sigB64) throw invalid();

    const expectedSig = createHmac("sha256", this.secret)
      .update(payloadB64)
      .digest();
    let actualSig: Buffer;
    try {
      actualSig = Buffer.from(sigB64, "base64url");
    } catch {
      throw invalid();
    }
    if (
      actualSig.length !== expectedSig.length ||
      !timingSafeEqual(actualSig, expectedSig)
    ) {
      throw invalid();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(
        Buffer.from(payloadB64, "base64url").toString("utf8"),
      );
    } catch {
      throw invalid();
    }
    if (!isPlainObject(parsed)) throw invalid();
    if (parsed.v !== 1) throw invalid();
    if (parsed.org !== expectedOrg) throw invalid();
    if (parsed.fh !== expectedFilterHash) throw invalid();
    if (
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp) ||
      nowMs > parsed.exp
    ) {
      throw invalid();
    }
    if (!isUuidString(parsed.id) || typeof parsed.ts !== "string") {
      throw invalid();
    }
    const tsMs = Date.parse(parsed.ts);
    if (!Number.isFinite(tsMs)) throw invalid();
    const createdAt = new Date(tsMs);
    if (createdAt.toISOString() !== parsed.ts) throw invalid();
    return { createdAt, id: parsed.id };
  }
}

const DEFAULT_CODEC = new MediaHistoryCursorCodec();

export async function listMediaGenerationsPage<T>(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  options: {
    project: (row: MediaGeneration) => T;
    cursorCodec?: MediaHistoryCursorCodec;
    nowMs?: number;
  },
): Promise<{
  organizationId: string;
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
  appliedPage: { take: number; skip: number; cursor: string | null };
  appliedFilters: {
    state: MediaGenerationStateFilter | null;
    kind: MediaGenerationKindFilter | null;
  };
}> {
  let q;
  try {
    q = parseMediaHistoryQuery(
      isPlainObject(rawQuery) ? rawQuery : ({} as Record<string, unknown>),
    );
  } catch (err) {
    if (err instanceof MediaHistoryValidationError) {
      throw new BadRequestException(err.message);
    }
    throw err;
  }

  const codec = options.cursorCodec ?? DEFAULT_CODEC;
  const nowMs = options.nowMs ?? Date.now();
  const filterHash = hashMediaHistoryFilters(q);
  const decoded = q.cursor
    ? codec.decode(q.cursor, organizationId, filterHash, nowMs)
    : null;

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const org = await tx.organization.findUnique({
        where: { id: organizationId },
        select: { id: true },
      });
      if (!org) throw new NotFoundException("Workspace not found.");

      const baseWhere: Prisma.MediaGenerationWhereInput = {
        organizationId,
        ...(q.state ? { state: q.state } : {}),
        ...(q.kind ? { request: { path: ["kind"], equals: q.kind } } : {}),
      };
      const pageWhere: Prisma.MediaGenerationWhereInput = decoded
        ? {
            AND: [
              baseWhere,
              {
                OR: [
                  { createdAt: { lt: decoded.createdAt } },
                  {
                    AND: [
                      { createdAt: decoded.createdAt },
                      { id: { lt: decoded.id } },
                    ],
                  },
                ],
              },
            ],
          }
        : baseWhere;

      const [totalCount, rows] = await Promise.all([
        tx.mediaGeneration.count({ where: baseWhere }),
        tx.mediaGeneration.findMany({
          where: pageWhere,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...(decoded ? {} : { skip: q.skip }),
          take: q.take + 1,
        }),
      ]);

      const hasMore = rows.length > q.take;
      const slice = hasMore ? rows.slice(0, q.take) : rows;
      const last = slice[slice.length - 1];
      const nextCursor =
        hasMore && last
          ? codec.encode(
              {
                organizationId,
                filterHash,
                createdAt: last.createdAt,
                id: last.id,
              },
              nowMs,
            )
          : null;

      return {
        organizationId,
        items: slice.map(options.project),
        nextCursor,
        hasMore,
        totalCount,
        appliedPage: { take: q.take, skip: q.skip, cursor: q.cursor ?? null },
        appliedFilters: {
          state: q.state ?? null,
          kind: q.kind ?? null,
        },
      };
    },
    { isolationLevel: "RepeatableRead", maxWait: 5000, timeout: 30000 },
  );
}
