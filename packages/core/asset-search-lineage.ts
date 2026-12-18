import { z } from "zod";
import { ASSET_CATEGORIES } from "./asset-intelligence";

export const searchAssetCapabilitiesSchema = z
  .object({
    canViewAssetIntelligence: z.boolean(),
  })
  .strict();

const assetKindSchema = z.enum(["IMAGE", "VIDEO", "AUDIO"]);
const assetCategorySchema = z.enum(ASSET_CATEGORIES);
const isoDateTimeSchema = z.string().datetime({ offset: true });

export const assetSearchLineageSchema = z
  .object({
    readOnly: z.literal(true),
    organizationId: z.string().uuid(),
    asset: z
      .object({
        id: z.string().uuid(),
        name: z.string().min(1).max(300),
        kind: assetKindSchema,
        mimeType: z.string().min(1).max(160),
        bytes: z.number().int().min(0),
        width: z.number().int().positive().nullable(),
        height: z.number().int().positive().nullable(),
        duration: z.number().finite().min(0).nullable(),
        tags: z.array(z.string().max(120)).max(100),
        rightsNotePresent: z.boolean(),
        archived: z.boolean(),
        archivedAt: isoDateTimeSchema.nullable(),
        createdAt: isoDateTimeSchema,
        provenance: z.enum(["AI_GENERATED", "UPLOADED"]),
        primaryCategory: assetCategorySchema,
        detectedCategories: z.array(assetCategorySchema),
        aspectProfile: z.string().min(1).max(80),
        compatiblePresets: z.array(z.string().max(40)),
      })
      .strict(),
    usageTotals: z
      .object({
        draftSceneCount: z.number().int().min(0),
        draftSceneTruncated: z.boolean(),
        renderUsageCount: z.number().int().min(0),
        renderUsageTruncated: z.boolean(),
        generationCount: z.number().int().min(0),
        generationTruncated: z.boolean(),
      })
      .strict(),
    draftSceneUsage: z.array(
      z
        .object({
          contentId: z.string().uuid(),
          contentTitle: z.string().max(300),
          contentStatus: z.string().min(1).max(80),
          platform: z.string().min(1).max(80),
          sceneId: z.string().min(1).max(160),
          sceneNumber: z.number().int().positive(),
          field: z.enum(["visualAssetId", "audioAssetId"]),
          assetId: z.string().uuid(),
        })
        .strict(),
    ),
    renderUsage: z.array(
      z
        .object({
          renderId: z.string().uuid(),
          status: z.string().min(1).max(80),
          contentId: z.string().uuid(),
          contentTitle: z.string().max(300),
          contentStatus: z.string().min(1).max(80),
          contentRevision: z.number().int().positive(),
          approved: z.boolean(),
          createdAt: isoDateTimeSchema,
        })
        .strict(),
    ),
    generationProvenance: z.array(
      z
        .object({
          id: z.string().uuid(),
          state: z.string().min(1).max(80),
          quotedCostUsd: z.number().finite().min(0),
          actualCostUsd: z.number().finite().min(0).nullable(),
          attachedRevision: z.number().int().positive().nullable(),
          createdAt: isoDateTimeSchema,
          completedAt: isoDateTimeSchema.nullable(),
        })
        .strict(),
    ),
  })
  .strict();

export type AssetSearchLineage = z.infer<typeof assetSearchLineageSchema>;

export const FORBIDDEN_ASSET_LINEAGE_KEYS = new Set([
  "objectKey",
  "sha256",
  "signedUrl",
  "presignedUrl",
  "downloadUrl",
  "uploadUrl",
  "url",
  "s3Endpoint",
  "bucket",
  "token",
  "secret",
  "prompt",
  "error",
  "rawError",
  "errorMessage",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
]);

const FORBIDDEN_ASSET_VALUE_PATTERNS = [
  /\bs3:\/\//i,
  /X-Amz-Signature/i,
  /X-Amz-Credential/i,
  /Bearer\s+/i,
  /\bya29\./,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

const USER_TEXT_KEYS = new Set(["name", "contentTitle", "tags", "sceneId"]);

export function findForbiddenAssetLineageFields(
  value: unknown,
  path = "$",
  keyName = "",
): string[] {
  const hits: string[] = [];
  if (typeof value === "string") {
    for (const pattern of FORBIDDEN_ASSET_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        hits.push(`${path}:pattern`);
        return hits;
      }
    }
    if (!USER_TEXT_KEYS.has(keyName) && /https?:\/\//i.test(value)) {
      hits.push(`${path}:url`);
    }
    return hits;
  }
  if (!value || typeof value !== "object") return hits;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(
        ...findForbiddenAssetLineageFields(item, `${path}[${index}]`, keyName),
      );
    });
    return hits;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_ASSET_LINEAGE_KEYS.has(key)) {
      hits.push(`${path}.${key}`);
      continue;
    }
    hits.push(...findForbiddenAssetLineageFields(entry, `${path}.${key}`, key));
  }
  return hits;
}

export function parseAssetSearchLineage(
  raw: unknown,
  expected: { organizationId: string; assetId: string },
): { ok: true; data: AssetSearchLineage } | { ok: false; reason: string } {
  if (findForbiddenAssetLineageFields(raw).length > 0) {
    return { ok: false, reason: "forbidden_field" };
  }
  const parsed = assetSearchLineageSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: "schema_mismatch" };
  }
  const data = parsed.data;
  if (
    data.organizationId !== expected.organizationId ||
    data.asset.id !== expected.assetId
  ) {
    return { ok: false, reason: "identity_mismatch" };
  }
  if (data.draftSceneUsage.some((item) => item.assetId !== expected.assetId)) {
    return { ok: false, reason: "scene_asset_mismatch" };
  }
  return { ok: true, data };
}
