import { BadRequestException, NotFoundException } from "@nestjs/common";
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Prisma } from "@prisma/client";
import { Db, idSchema, parse } from "./common";
import {
  ASSET_INTELLIGENCE_BASIS,
  assetRecommendQuerySchema,
  recommendReusableAssets,
  type AssetIntelSourceRecord,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import {
  ASSET_REUSE_CURSOR_TTL_MS,
  ASSET_REUSE_DEFAULT_SCAN_LIMIT,
  ASSET_REUSE_SNAPSHOT_MODE,
  buildAssetReuseDisclosure,
  buildAssetReuseGuidance,
  canonicalizeReuseFilterPayload,
  type AssetReuseCoverage,
} from "../../../packages/core/asset-reuse";

const EPHEMERAL_CURSOR_SECRET = randomBytes(32).toString("hex");

function defaultCursorSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.ENCRYPTION_KEY ||
    EPHEMERAL_CURSOR_SECRET
  );
}

type AssetReuseCursorPayload = {
  v: 1;
  org: string;
  fh: string;
  bTs: string;
  bId: string;
  cTs: string;
  cId: string;
  ev: number;
  act: number;
  arch: number;
  elig: number;
  mat: number;
  tot: number;
  exp: number;
};

export interface DecodedAssetReuseCursor {
  boundaryCreatedAt: Date;
  boundaryId: string;
  cursorCreatedAt: Date;
  cursorId: string;
  evaluatedAssets: number;
  activeInspectedAssets: number;
  archivedSkippedAssets: number;
  filterEligibleAssets: number;
  matchedAssets: number;
  totalAtStart: number;
}

function isSafeNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function parseIsoTimestamp(value: unknown): Date | null {
  if (typeof value !== "string" || value.length < 20 || value.length > 40) {
    return null;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  return date.toISOString() === value ? date : null;
}

export class AssetReuseCursorCodec {
  constructor(private readonly secret: string = defaultCursorSecret()) {}

  encode(
    input: {
      organizationId: string;
      filterHash: string;
      boundaryCreatedAt: Date;
      boundaryId: string;
      cursorCreatedAt: Date;
      cursorId: string;
      evaluatedAssets: number;
      activeInspectedAssets: number;
      archivedSkippedAssets: number;
      filterEligibleAssets: number;
      matchedAssets: number;
      totalAtStart: number;
    },
    nowMs = Date.now(),
    ttlMs = ASSET_REUSE_CURSOR_TTL_MS,
  ): string {
    const payload: AssetReuseCursorPayload = {
      v: 1,
      org: input.organizationId,
      fh: input.filterHash,
      bTs: input.boundaryCreatedAt.toISOString(),
      bId: input.boundaryId,
      cTs: input.cursorCreatedAt.toISOString(),
      cId: input.cursorId,
      ev: input.evaluatedAssets,
      act: input.activeInspectedAssets,
      arch: input.archivedSkippedAssets,
      elig: input.filterEligibleAssets,
      mat: input.matchedAssets,
      tot: input.totalAtStart,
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
  ): DecodedAssetReuseCursor {
    const invalid = () =>
      new BadRequestException(
        "Search cursor is invalid or does not match the current reuse filters.",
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
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw invalid();
    }
    const obj = parsed as Partial<AssetReuseCursorPayload>;
    const boundaryCreatedAt = parseIsoTimestamp(obj.bTs);
    const cursorCreatedAt = parseIsoTimestamp(obj.cTs);
    if (
      obj.v !== 1 ||
      typeof obj.org !== "string" ||
      typeof obj.fh !== "string" ||
      !boundaryCreatedAt ||
      !cursorCreatedAt ||
      typeof obj.bId !== "string" ||
      typeof obj.cId !== "string" ||
      !idSchema.safeParse(obj.bId).success ||
      !idSchema.safeParse(obj.cId).success ||
      !isSafeNonNegativeInt(obj.ev) ||
      !isSafeNonNegativeInt(obj.act) ||
      !isSafeNonNegativeInt(obj.arch) ||
      !isSafeNonNegativeInt(obj.elig) ||
      !isSafeNonNegativeInt(obj.mat) ||
      !isSafeNonNegativeInt(obj.tot) ||
      obj.act + obj.arch !== obj.ev ||
      typeof obj.exp !== "number" ||
      !Number.isFinite(obj.exp)
    ) {
      throw invalid();
    }
    if (obj.org !== expectedOrg || obj.fh !== expectedFilterHash) {
      throw invalid();
    }
    if (obj.exp <= nowMs) {
      throw new BadRequestException(
        "Search cursor has expired. Start a fresh asset reuse search.",
      );
    }
    return {
      boundaryCreatedAt,
      boundaryId: obj.bId,
      cursorCreatedAt,
      cursorId: obj.cId,
      evaluatedAssets: obj.ev,
      activeInspectedAssets: obj.act,
      archivedSkippedAssets: obj.arch,
      filterEligibleAssets: obj.elig,
      matchedAssets: obj.mat,
      totalAtStart: obj.tot,
    };
  }
}

export function hashAssetReuseFilters(
  query: Parameters<typeof canonicalizeReuseFilterPayload>[0],
  effectivePageSize: number,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify(canonicalizeReuseFilterPayload(query, effectivePageSize)),
    )
    .digest("hex")
    .slice(0, 32);
}

const DEFAULT_CURSOR_CODEC = new AssetReuseCursorCodec();

export interface AssetReuseQueryOptions {
  assetLimit?: number;
  cursorCodec?: AssetReuseCursorCodec;
  nowMs?: number;
}

export async function queryAssetReuseRecommendations(
  db: Db,
  organizationId: string,
  rawQuery: unknown,
  options?: AssetReuseQueryOptions,
): Promise<AssetRecommendationResult> {
  const query = parse(assetRecommendQuerySchema, rawQuery);
  const maxAllowedScan = Math.max(
    1,
    Math.min(
      ASSET_REUSE_DEFAULT_SCAN_LIMIT,
      options?.assetLimit ?? ASSET_REUSE_DEFAULT_SCAN_LIMIT,
    ),
  );
  const effectivePageSize =
    query.pageSize !== undefined
      ? Math.min(query.pageSize, maxAllowedScan)
      : maxAllowedScan;
  const filterHash = hashAssetReuseFilters(query, effectivePageSize);
  const codec = options?.cursorCodec ?? DEFAULT_CURSOR_CODEC;
  const nowMs = options?.nowMs ?? Date.now();

  const decoded = query.cursor
    ? codec.decode(query.cursor, organizationId, filterHash, nowMs)
    : null;

  // Keyset predicate matches ORDER BY "createdAt" DESC, "id" ASC strictly.
  // Asset.createdAt is TIMESTAMP(3) without timezone (UTC).
  const keysetWhere = decoded
    ? Prisma.sql`AND (a."createdAt" < (${decoded.cursorCreatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') OR (a."createdAt" = (${decoded.cursorCreatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND a."id" > ${decoded.cursorId}))`
    : Prisma.empty;

  const newerExpr = decoded
    ? Prisma.sql`COUNT(*) FILTER (WHERE a."createdAt" > (${decoded.boundaryCreatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') OR (a."createdAt" = (${decoded.boundaryCreatedAt.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND a."id" < ${decoded.boundaryId}))::int`
    : Prisma.sql`0::int`;

  // Keep org check, bounded asset page, live totals, and usage counts in one
  // read-only REPEATABLE READ snapshot so concurrent inserts/archives cannot
  // split a single page. Across separate HTTP pages, continuation remains
  // BOUNDED_NON_SNAPSHOT.
  const { org, assetRows, counts, generationCountByAsset, renderCountByAsset } =
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;

        const txOrg = await tx.organization.findUnique({
          where: { id: organizationId },
          select: { id: true },
        });
        if (!txOrg) throw new NotFoundException("Workspace not found.");

        const txAssetRows = await tx.$queryRaw<
          Array<{
            id: string;
            name: string;
            kind: "IMAGE" | "VIDEO" | "AUDIO";
            mimeType: string;
            bytes: number;
            width: number | null;
            height: number | null;
            duration: number | null;
            tags: string[];
            rightsNote: string;
            createdAt: Date;
            archivedAt: Date | null;
          }>
        >(Prisma.sql`
          SELECT
            a.id,
            a.name,
            a.kind::text AS "kind",
            a."mimeType",
            a.bytes,
            a.width,
            a.height,
            a.duration,
            a.tags,
            a."rightsNote",
            a."createdAt",
            a."archivedAt"
          FROM "Asset" a
          WHERE a."organizationId" = ${organizationId}
          ${keysetWhere}
          ORDER BY a."createdAt" DESC, a.id ASC
          LIMIT ${effectivePageSize + 1}
        `);

        const txCountRows = await tx.$queryRaw<
          Array<{
            totalTenantAssets: number;
            totalActiveAssets: number;
            newerAssetsSinceStart: number;
          }>
        >(Prisma.sql`
          SELECT
            COUNT(*)::int AS "totalTenantAssets",
            COUNT(*) FILTER (WHERE a."archivedAt" IS NULL)::int AS "totalActiveAssets",
            ${newerExpr} AS "newerAssetsSinceStart"
          FROM "Asset" a
          WHERE a."organizationId" = ${organizationId}
        `);

        const txPageRows =
          txAssetRows.length > effectivePageSize
            ? txAssetRows.slice(0, effectivePageSize)
            : txAssetRows;
        const txActiveIds = txPageRows
          .filter((row) => row.archivedAt === null)
          .map((row) => row.id);
        const txGenMap = new Map<string, number>();
        const txRenderMap = new Map<string, number>();

        if (txActiveIds.length > 0) {
          const txGenCounts = await tx.$queryRaw<
            Array<{ assetId: string; count: number }>
          >(Prisma.sql`
            SELECT "assetId", COUNT(*)::int AS "count"
            FROM "MediaGeneration"
            WHERE "organizationId" = ${organizationId}
              AND "assetId" IN (${Prisma.join(txActiveIds)})
            GROUP BY "assetId"
          `);
          const txRenderCounts = await tx.$queryRaw<
            Array<{ assetId: string; count: number }>
          >(Prisma.sql`
            SELECT ri."assetId", COUNT(*)::int AS "count"
            FROM "RenderInput" ri
            INNER JOIN "RenderJob" r
              ON r.id = ri."renderId"
             AND r."organizationId" = ${organizationId}
            INNER JOIN "ContentItem" rc
              ON rc.id = r."contentId"
             AND rc."organizationId" = ${organizationId}
            WHERE ri."assetId" IN (${Prisma.join(txActiveIds)})
            GROUP BY ri."assetId"
          `);
          for (const row of txGenCounts) {
            txGenMap.set(row.assetId, row.count);
          }
          for (const row of txRenderCounts) {
            txRenderMap.set(row.assetId, row.count);
          }
        }

        return {
          org: txOrg,
          assetRows: txAssetRows,
          counts: txCountRows[0] ?? {
            totalTenantAssets: 0,
            totalActiveAssets: 0,
            newerAssetsSinceStart: 0,
          },
          generationCountByAsset: txGenMap,
          renderCountByAsset: txRenderMap,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30000,
      },
    );

  const hasMore = assetRows.length > effectivePageSize;
  const pageRows = hasMore ? assetRows.slice(0, effectivePageSize) : assetRows;
  const activeAssetIds = pageRows
    .filter((row) => row.archivedAt === null)
    .map((row) => row.id);

  const pageAssets: AssetIntelSourceRecord[] = pageRows.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    mimeType: a.mimeType,
    bytes: a.bytes,
    width: a.width,
    height: a.height,
    duration: a.duration,
    tags: Array.isArray(a.tags) ? a.tags : [],
    rightsNote: a.rightsNote ?? "",
    createdAt:
      a.createdAt instanceof Date ? a.createdAt : new Date(a.createdAt),
    archivedAt:
      a.archivedAt === null
        ? null
        : a.archivedAt instanceof Date
          ? a.archivedAt
          : new Date(a.archivedAt),
    generationCount: generationCountByAsset.get(a.id) ?? 0,
    renderUsageCount: renderCountByAsset.get(a.id) ?? 0,
  }));

  const pageResult = recommendReusableAssets({
    organizationId: org.id,
    assets: pageAssets,
    query,
  });

  const pageEvaluatedAssets = pageAssets.length;
  const pageActiveInspected = activeAssetIds.length;
  const pageArchivedSkipped = pageEvaluatedAssets - pageActiveInspected;
  const pageFilterEligible = pageResult.coverage.filterEligibleAssets ?? 0;
  const pageMatched = pageResult.coverage.matchedAssets ?? 0;

  const evaluatedAssets = (decoded?.evaluatedAssets ?? 0) + pageEvaluatedAssets;
  const activeInspectedAssets =
    (decoded?.activeInspectedAssets ?? 0) + pageActiveInspected;
  const archivedSkippedAssets =
    (decoded?.archivedSkippedAssets ?? 0) + pageArchivedSkipped;
  const filterEligibleAssets =
    (decoded?.filterEligibleAssets ?? 0) + pageFilterEligible;
  const matchedAssets = (decoded?.matchedAssets ?? 0) + pageMatched;
  const totalAtStart = decoded?.totalAtStart ?? counts.totalTenantAssets;
  const newerAssetsSinceStart = counts.newerAssetsSinceStart;
  const exhausted = !hasMore;
  const inventoryChanged =
    newerAssetsSinceStart > 0 ||
    counts.totalTenantAssets !== totalAtStart ||
    evaluatedAssets > counts.totalTenantAssets;
  const complete = exhausted && !inventoryChanged;

  const firstRow = pageAssets[0];
  const lastRow = pageAssets[pageAssets.length - 1];
  const boundaryCreatedAt = decoded
    ? decoded.boundaryCreatedAt
    : (firstRow?.createdAt ?? null);
  const boundaryId = decoded ? decoded.boundaryId : (firstRow?.id ?? null);

  const nextCursor =
    hasMore && boundaryCreatedAt && boundaryId && lastRow
      ? codec.encode(
          {
            organizationId: org.id,
            filterHash,
            boundaryCreatedAt,
            boundaryId,
            cursorCreatedAt: lastRow.createdAt,
            cursorId: lastRow.id,
            evaluatedAssets,
            activeInspectedAssets,
            archivedSkippedAssets,
            filterEligibleAssets,
            matchedAssets,
            totalAtStart,
          },
          nowMs,
        )
      : null;

  const disclosure = buildAssetReuseDisclosure({
    exhausted,
    evaluatedAssets,
    totalTenantAssets: counts.totalTenantAssets,
    activeInspectedAssets,
    archivedSkippedAssets,
    inventoryChanged,
    newerAssetsSinceStart,
    totalAtStart,
  });

  const coverage: AssetReuseCoverage = {
    complete,
    evaluatedAssets,
    totalTenantAssets: counts.totalTenantAssets,
    disclosure,
    exhausted,
    pageEvaluatedAssets,
    activeInspectedAssets,
    archivedSkippedAssets,
    filterEligibleAssets,
    matchedAssets,
    totalActiveAssets: counts.totalActiveAssets,
    totalAtStart,
    boundaryCreatedAt: boundaryCreatedAt
      ? boundaryCreatedAt.toISOString()
      : null,
    newerAssetsSinceStart,
    inventoryChanged,
    snapshotMode: ASSET_REUSE_SNAPSHOT_MODE,
  };

  return {
    readOnly: true,
    organizationId: org.id,
    analysisBasis: ASSET_INTELLIGENCE_BASIS,
    query: query.q,
    shouldReuseExisting: pageResult.shouldReuseExisting,
    guidance: buildAssetReuseGuidance({
      shouldReuseExisting: pageResult.shouldReuseExisting,
      resultCount: pageResult.recommendations.length,
      complete,
      exhausted,
      inventoryChanged,
      evaluatedAssets,
      totalTenantAssets: counts.totalTenantAssets,
    }),
    coverage,
    nextCursor,
    recommendations: pageResult.recommendations,
  };
}
