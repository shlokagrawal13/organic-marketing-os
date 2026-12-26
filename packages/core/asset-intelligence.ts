import { z } from "zod";
import { ANALYTICS_ROLES, formatCsvRow } from "./analytics";
import {
  ASSET_REUSE_DEFAULT_SCAN_LIMIT,
  ASSET_REUSE_MAX_CURSOR_LENGTH,
  buildAssetReuseGuidance,
  compareAssetRecommendations,
  type AssetReuseCoverage,
} from "./asset-reuse";

export const ASSET_INTELLIGENCE_ROLES = ANALYTICS_ROLES;
export const ASSET_INTELLIGENCE_BASIS = "METADATA_HEURISTIC" as const;
export const ASSET_INTELLIGENCE_NOTICE =
  "Categorization, duplicate-name grouping, and reuse matching inspect asset filenames, tags, rights notes, dimensions, duration, AI generation lineage, and render/content usage. Automated computer-vision frame recognition and audio speech transcripts remain unavailable.";

export const ASSET_CATEGORIES = [
  "PRODUCT",
  "PEOPLE",
  "SCENE",
  "LOGO",
  "OBJECT",
  "BACKGROUND",
  "AUDIO_BED",
  "VOICEOVER",
  "UNCATEGORIZED",
] as const;

export type AssetCategory = (typeof ASSET_CATEGORIES)[number];

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  PRODUCT: "Products",
  PEOPLE: "People",
  SCENE: "Scenes & B-roll",
  LOGO: "Logos & Marks",
  OBJECT: "Objects & Props",
  BACKGROUND: "Backgrounds",
  AUDIO_BED: "Music & SFX",
  VOICEOVER: "Voiceover",
  UNCATEGORIZED: "Uncategorized",
};

export type AspectProfile =
  "PORTRAIT_9_16" | "LANDSCAPE_16_9" | "SQUARE_1_1" | "CUSTOM" | "AUDIO";

export type PresetKey = "9:16" | "16:9" | "1:1";

export type AssetProvenance = "AI_GENERATED" | "UPLOADED";

const CATEGORY_KEYWORDS: Array<{
  category: AssetCategory;
  kinds?: Array<"IMAGE" | "VIDEO" | "AUDIO">;
  terms: string[];
}> = [
  {
    category: "LOGO",
    kinds: ["IMAGE", "VIDEO"],
    terms: [
      "logo",
      "wordmark",
      "logotype",
      "brandmark",
      "emblem",
      "monogram",
      "icon",
      "badge",
    ],
  },
  {
    category: "PEOPLE",
    kinds: ["IMAGE", "VIDEO"],
    terms: [
      "person",
      "people",
      "founder",
      "host",
      "speaker",
      "portrait",
      "headshot",
      "face",
      "team",
      "creator",
      "testimonial",
      "human",
      "avatar",
    ],
  },
  {
    category: "PRODUCT",
    kinds: ["IMAGE", "VIDEO"],
    terms: [
      "product",
      "sku",
      "unboxing",
      "packaging",
      "bottle",
      "demo",
      "screenshot",
      "interface",
      "app",
      "merch",
      "device",
      "showcase",
    ],
  },
  {
    category: "BACKGROUND",
    kinds: ["IMAGE", "VIDEO"],
    terms: [
      "background",
      "backdrop",
      "texture",
      "gradient",
      "wallpaper",
      "canvas",
      "studio",
      "abstract",
      "bg",
    ],
  },
  {
    category: "OBJECT",
    kinds: ["IMAGE", "VIDEO"],
    terms: [
      "object",
      "prop",
      "graphic",
      "overlay",
      "cutout",
      "sticker",
      "illustration",
    ],
  },
  {
    category: "VOICEOVER",
    kinds: ["AUDIO"],
    terms: [
      "voice",
      "voiceover",
      "narration",
      "narrator",
      "speech",
      "dialogue",
      "vo",
      "podcast",
    ],
  },
  {
    category: "AUDIO_BED",
    kinds: ["AUDIO"],
    terms: [
      "music",
      "bgm",
      "soundtrack",
      "beat",
      "loop",
      "ambient",
      "sfx",
      "tone",
      "track",
      "tune",
    ],
  },
  {
    category: "SCENE",
    kinds: ["VIDEO"],
    terms: [
      "scene",
      "broll",
      "b-roll",
      "clip",
      "footage",
      "intro",
      "outro",
      "shot",
      "transition",
      "sequence",
    ],
  },
];

export function tokenizeText(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[^a-z0-9\u00c0-\u024f\u0900-\u097f]+/gi, " ")
    .trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);
  const expanded = new Set<string>(rawTokens);
  for (const t of rawTokens) {
    if (t === "bg") expanded.add("background");
    if (t === "vo") expanded.add("voiceover");
    if (t === "broll") expanded.add("scene");
  }
  return [...expanded];
}

export function normalizeAssetFilename(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export function classifyAspectFit(input: {
  kind: "IMAGE" | "VIDEO" | "AUDIO";
  width: number | null;
  height: number | null;
}): {
  aspectProfile: AspectProfile;
  aspectRatio: number | null;
  compatiblePresets: PresetKey[];
} {
  if (input.kind === "AUDIO") {
    return {
      aspectProfile: "AUDIO",
      aspectRatio: null,
      compatiblePresets: ["9:16", "16:9", "1:1"],
    };
  }
  if (!input.width || !input.height || input.width <= 0 || input.height <= 0) {
    return {
      aspectProfile: "CUSTOM",
      aspectRatio: null,
      compatiblePresets: [],
    };
  }
  const ratio = Math.round((input.width / input.height) * 1000) / 1000;
  if (ratio <= 0.72) {
    return {
      aspectProfile: "PORTRAIT_9_16",
      aspectRatio: ratio,
      compatiblePresets: ["9:16"],
    };
  }
  if (ratio >= 1.45) {
    return {
      aspectProfile: "LANDSCAPE_16_9",
      aspectRatio: ratio,
      compatiblePresets: ["16:9"],
    };
  }
  if (ratio >= 0.85 && ratio <= 1.18) {
    return {
      aspectProfile: "SQUARE_1_1",
      aspectRatio: ratio,
      compatiblePresets: ["1:1"],
    };
  }
  return {
    aspectProfile: "CUSTOM",
    aspectRatio: ratio,
    compatiblePresets: [],
  };
}

export function classifyAssetMetadata(input: {
  name: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO";
  tags: string[];
  rightsNote: string;
  width: number | null;
  height: number | null;
}): {
  primaryCategory: AssetCategory;
  detectedCategories: AssetCategory[];
  aspectProfile: AspectProfile;
  aspectRatio: number | null;
  compatiblePresets: PresetKey[];
  tokens: string[];
} {
  const tokenSet = new Set<string>([
    ...tokenizeText(input.name),
    ...input.tags.flatMap((t) => tokenizeText(t)),
    ...tokenizeText(input.rightsNote),
  ]);
  const detected: AssetCategory[] = [];

  for (const rule of CATEGORY_KEYWORDS) {
    if (rule.kinds && !rule.kinds.includes(input.kind)) continue;
    const matched = rule.terms.some((term) => tokenSet.has(term));
    if (matched) detected.push(rule.category);
  }

  if (detected.length === 0) {
    if (input.kind === "AUDIO") {
      detected.push("AUDIO_BED");
    } else if (input.kind === "VIDEO") {
      detected.push("SCENE");
    } else {
      detected.push("UNCATEGORIZED");
    }
  }

  const aspect = classifyAspectFit({
    kind: input.kind,
    width: input.width,
    height: input.height,
  });

  return {
    primaryCategory: detected[0],
    detectedCategories: detected,
    aspectProfile: aspect.aspectProfile,
    aspectRatio: aspect.aspectRatio,
    compatiblePresets: aspect.compatiblePresets,
    tokens: [...tokenSet],
  };
}

const boundedInt = (min: number, max: number) =>
  z.coerce.number().int().min(min).max(max);

export const assetOverviewQuerySchema = z
  .object({
    category: z.enum(ASSET_CATEGORIES).optional(),
    kind: z.enum(["IMAGE", "VIDEO", "AUDIO"]).optional(),
    archived: z.enum(["true", "false", "all"]).default("false"),
    provenance: z.enum(["AI_GENERATED", "UPLOADED"]).optional(),
    q: z.string().trim().max(200).optional(),
    skip: boundedInt(0, 10000).default(0),
    take: boundedInt(1, 50).default(20),
  })
  .strict();

export const assetRecommendQuerySchema = z
  .object({
    q: z.string().trim().max(300).default(""),
    kind: z.enum(["IMAGE", "VIDEO", "AUDIO"]).optional(),
    category: z.enum(ASSET_CATEGORIES).optional(),
    aspect: z.enum(["9:16", "16:9", "1:1"]).optional(),
    take: boundedInt(1, 20).default(10),
    pageSize: boundedInt(1, ASSET_REUSE_DEFAULT_SCAN_LIMIT).optional(),
    cursor: z
      .string()
      .trim()
      .min(1)
      .max(ASSET_REUSE_MAX_CURSOR_LENGTH)
      .optional(),
  })
  .strict();

export const assetExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]).default("csv"),
    archived: z.enum(["true", "false", "all"]).default("all"),
    category: z.enum(ASSET_CATEGORIES).optional(),
    kind: z.enum(["IMAGE", "VIDEO", "AUDIO"]).optional(),
    provenance: z.enum(["AI_GENERATED", "UPLOADED"]).optional(),
    take: boundedInt(1, 100).default(100),
    skip: boundedInt(0, 10000).default(0),
  })
  .strict();

export type AssetOverviewQuery = z.output<typeof assetOverviewQuerySchema>;
export type AssetRecommendQuery = z.output<typeof assetRecommendQuerySchema>;
export type AssetExportQuery = z.output<typeof assetExportQuerySchema>;

export interface AssetIntelSourceRecord {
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
  generationCount: number;
  renderUsageCount: number;
}

export interface ContentSceneReferenceInput {
  id: string;
  title: string;
  status: string;
  platform: string;
  scenes: unknown;
}

export interface DraftSceneAssetLink {
  contentId: string;
  contentTitle: string;
  contentStatus: string;
  platform: string;
  sceneId: string;
  sceneNumber: number;
  field: "visualAssetId" | "audioAssetId";
  assetId: string;
}

export interface EnrichedAssetIntelItem {
  id: string;
  name: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO";
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  tags: string[];
  rightsNotePresent: boolean;
  createdAt: string;
  archived: boolean;
  archivedAt: string | null;
  provenance: AssetProvenance;
  primaryCategory: AssetCategory;
  detectedCategories: AssetCategory[];
  aspectProfile: AspectProfile;
  compatiblePresets: PresetKey[];
  renderUsageCount: number;
  draftSceneUsageCount: number;
}

export interface ArchivedAssetWarning {
  assetId: string;
  assetName: string;
  contentId: string;
  contentTitle: string;
  contentStatus: string;
  sceneId: string;
  sceneNumber: number;
  field: "visualAssetId" | "audioAssetId";
}

export interface DuplicateNameGroup {
  normalizedName: string;
  count: number;
  assets: Array<{
    id: string;
    name: string;
    kind: "IMAGE" | "VIDEO" | "AUDIO";
    archived: boolean;
  }>;
}

export interface AssetIntelligenceCoverage {
  complete: boolean;
  assetsComplete: boolean;
  contentsComplete: boolean;
  evaluatedAssets: number;
  totalTenantAssets: number;
  evaluatedContents: number;
  totalTenantContents: number;
  summaryExactAcrossAllAssets: boolean;
  warningsExactAcrossAllAssets: boolean;
  disclosure: string | null;
}

export interface AssetIntelligenceFullMetrics {
  summary: AssetIntelligenceOverview["summary"];
  archivedReferencedInDrafts: ArchivedAssetWarning[];
  duplicateFilenameGroups?: DuplicateNameGroup[];
  draftSceneUsageCountByAsset?: ReadonlyMap<string, number>;
}

export interface AssetIntelligenceOverview {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  analysisBasis: typeof ASSET_INTELLIGENCE_BASIS;
  methodologyNotice: string;
  generatedAt: string;
  coverage: AssetIntelligenceCoverage;
  summary: {
    activeCount: number;
    archivedCount: number;
    uploadedCount: number;
    aiGeneratedCount: number;
    totalActiveBytes: number;
    totalArchivedBytes: number;
    untaggedActiveCount: number;
    unusedActiveCount: number;
    duplicateNameGroupsCount: number;
    archivedInActiveDraftsCount: number;
  };
  categoryBreakdown: Array<{
    category: AssetCategory;
    label: string;
    activeCount: number;
    aiGeneratedCount: number;
    uploadedCount: number;
  }>;
  warnings: {
    archivedReferencedInDrafts: ArchivedAssetWarning[];
    duplicateFilenameGroups: DuplicateNameGroup[];
    untaggedSample: Array<{
      id: string;
      name: string;
      kind: "IMAGE" | "VIDEO" | "AUDIO";
    }>;
  };
  pagination: {
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
  };
  items: EnrichedAssetIntelItem[];
}

export function extractContentSceneLinks(
  contents: ContentSceneReferenceInput[],
): {
  linksByAsset: Map<string, DraftSceneAssetLink[]>;
  allLinks: DraftSceneAssetLink[];
} {
  const linksByAsset = new Map<string, DraftSceneAssetLink[]>();
  const allLinks: DraftSceneAssetLink[] = [];

  for (const content of contents) {
    if (content.status === "ARCHIVED") continue;
    const scenes = Array.isArray(content.scenes) ? content.scenes : [];
    scenes.forEach((rawScene, index) => {
      if (!rawScene || typeof rawScene !== "object") return;
      const scene = rawScene as Record<string, unknown>;
      const sceneId =
        typeof scene.id === "string" ? scene.id : `scene-${index + 1}`;
      for (const field of ["visualAssetId", "audioAssetId"] as const) {
        const assetId = scene[field];
        if (typeof assetId !== "string" || !assetId) continue;
        const link: DraftSceneAssetLink = {
          contentId: content.id,
          contentTitle: content.title,
          contentStatus: content.status,
          platform: content.platform,
          sceneId,
          sceneNumber: index + 1,
          field,
          assetId,
        };
        allLinks.push(link);
        const list = linksByAsset.get(assetId) ?? [];
        list.push(link);
        linksByAsset.set(assetId, list);
      }
    });
  }

  return { linksByAsset, allLinks };
}

export function buildAssetIntelligenceOverview(input: {
  organizationId: string;
  organizationName: string;
  assets: AssetIntelSourceRecord[];
  contents: ContentSceneReferenceInput[];
  query: AssetOverviewQuery;
  now?: Date;
  coverage?: AssetIntelligenceCoverage;
  fullMetrics?: AssetIntelligenceFullMetrics;
}): AssetIntelligenceOverview {
  const now = input.now ?? new Date();
  const { linksByAsset, allLinks } = extractContentSceneLinks(input.contents);
  const draftCountOverrides = input.fullMetrics?.draftSceneUsageCountByAsset;
  const assetById = new Map<string, AssetIntelSourceRecord>(
    input.assets.map((a) => [a.id, a]),
  );

  let activeCount = 0;
  let archivedCount = 0;
  let uploadedCount = 0;
  let aiGeneratedCount = 0;
  let totalActiveBytes = 0;
  let totalArchivedBytes = 0;
  let untaggedActiveCount = 0;
  let unusedActiveCount = 0;

  const categoryCounts = new Map<
    AssetCategory,
    { activeCount: number; aiGeneratedCount: number; uploadedCount: number }
  >();
  for (const cat of ASSET_CATEGORIES) {
    categoryCounts.set(cat, {
      activeCount: 0,
      aiGeneratedCount: 0,
      uploadedCount: 0,
    });
  }

  const nameGroups = new Map<
    string,
    Array<{
      id: string;
      name: string;
      kind: "IMAGE" | "VIDEO" | "AUDIO";
      archived: boolean;
    }>
  >();
  const untaggedSample: Array<{
    id: string;
    name: string;
    kind: "IMAGE" | "VIDEO" | "AUDIO";
  }> = [];

  const enrichedAll: EnrichedAssetIntelItem[] = [];

  for (const asset of input.assets) {
    const isArchived = asset.archivedAt !== null;
    const provenance: AssetProvenance =
      asset.generationCount > 0 ? "AI_GENERATED" : "UPLOADED";
    const meta = classifyAssetMetadata({
      name: asset.name,
      kind: asset.kind,
      tags: asset.tags,
      rightsNote: asset.rightsNote,
      width: asset.width,
      height: asset.height,
    });
    const draftLinks = linksByAsset.get(asset.id) ?? [];

    if (isArchived) {
      archivedCount += 1;
      totalArchivedBytes += asset.bytes;
    } else {
      activeCount += 1;
      totalActiveBytes += asset.bytes;
      if (provenance === "AI_GENERATED") aiGeneratedCount += 1;
      else uploadedCount += 1;
      if (asset.tags.length === 0) {
        untaggedActiveCount += 1;
        if (untaggedSample.length < 10) {
          untaggedSample.push({
            id: asset.id,
            name: asset.name,
            kind: asset.kind,
          });
        }
      }
      if (asset.renderUsageCount === 0 && draftLinks.length === 0) {
        unusedActiveCount += 1;
      }
      const bucket = categoryCounts.get(meta.primaryCategory)!;
      bucket.activeCount += 1;
      if (provenance === "AI_GENERATED") bucket.aiGeneratedCount += 1;
      else bucket.uploadedCount += 1;
    }

    const norm = normalizeAssetFilename(asset.name);
    const group = nameGroups.get(norm) ?? [];
    group.push({
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      archived: isArchived,
    });
    nameGroups.set(norm, group);

    enrichedAll.push({
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      mimeType: asset.mimeType,
      bytes: asset.bytes,
      width: asset.width,
      height: asset.height,
      duration: asset.duration,
      tags: asset.tags,
      rightsNotePresent: asset.rightsNote.trim().length > 0,
      createdAt: asset.createdAt.toISOString(),
      archived: isArchived,
      archivedAt: asset.archivedAt ? asset.archivedAt.toISOString() : null,
      provenance,
      primaryCategory: meta.primaryCategory,
      detectedCategories: meta.detectedCategories,
      aspectProfile: meta.aspectProfile,
      compatiblePresets: meta.compatiblePresets,
      renderUsageCount: asset.renderUsageCount,
      draftSceneUsageCount:
        draftCountOverrides?.get(asset.id) ?? draftLinks.length,
    });
  }

  const archivedReferencedInDrafts: ArchivedAssetWarning[] = [];
  if (input.fullMetrics) {
    archivedReferencedInDrafts.push(
      ...input.fullMetrics.archivedReferencedInDrafts,
    );
  } else {
    for (const link of allLinks) {
      const asset = assetById.get(link.assetId);
      if (asset && asset.archivedAt !== null) {
        archivedReferencedInDrafts.push({
          assetId: asset.id,
          assetName: asset.name,
          contentId: link.contentId,
          contentTitle: link.contentTitle,
          contentStatus: link.contentStatus,
          sceneId: link.sceneId,
          sceneNumber: link.sceneNumber,
          field: link.field,
        });
      }
    }
  }

  const duplicateFilenameGroups: DuplicateNameGroup[] = [];
  if (input.fullMetrics?.duplicateFilenameGroups) {
    duplicateFilenameGroups.push(...input.fullMetrics.duplicateFilenameGroups);
  } else {
    for (const [normalizedName, members] of nameGroups.entries()) {
      if (members.length > 1) {
        duplicateFilenameGroups.push({
          normalizedName,
          count: members.length,
          assets: members,
        });
      }
    }
    duplicateFilenameGroups.sort((a, b) => b.count - a.count);
  }

  const summary = input.fullMetrics?.summary ?? {
    activeCount,
    archivedCount,
    uploadedCount,
    aiGeneratedCount,
    totalActiveBytes,
    totalArchivedBytes,
    untaggedActiveCount,
    unusedActiveCount,
    duplicateNameGroupsCount: duplicateFilenameGroups.length,
    archivedInActiveDraftsCount: archivedReferencedInDrafts.length,
  };

  const coverage: AssetIntelligenceCoverage = input.coverage ?? {
    complete: true,
    assetsComplete: true,
    contentsComplete: true,
    evaluatedAssets: input.assets.length,
    totalTenantAssets: input.assets.length,
    evaluatedContents: input.contents.length,
    totalTenantContents: input.contents.length,
    summaryExactAcrossAllAssets: true,
    warningsExactAcrossAllAssets: true,
    disclosure: null,
  };

  const qLower = input.query.q?.toLowerCase() ?? "";
  const filtered = enrichedAll.filter((item) => {
    if (input.query.archived === "true" && !item.archived) return false;
    if (input.query.archived === "false" && item.archived) return false;
    if (input.query.kind && item.kind !== input.query.kind) return false;
    if (input.query.provenance && item.provenance !== input.query.provenance)
      return false;
    if (
      input.query.category &&
      !item.detectedCategories.includes(input.query.category)
    )
      return false;
    if (qLower) {
      const hay =
        `${item.name} ${item.tags.join(" ")} ${ASSET_CATEGORY_LABELS[item.primaryCategory]}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const paged = filtered.slice(
    input.query.skip,
    input.query.skip + input.query.take,
  );

  return {
    readOnly: true,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    analysisBasis: ASSET_INTELLIGENCE_BASIS,
    methodologyNotice: coverage.disclosure
      ? `${ASSET_INTELLIGENCE_NOTICE} ${coverage.disclosure}`
      : ASSET_INTELLIGENCE_NOTICE,
    generatedAt: now.toISOString(),
    coverage,
    summary,
    categoryBreakdown: ASSET_CATEGORIES.map((cat) => ({
      category: cat,
      label: ASSET_CATEGORY_LABELS[cat],
      ...categoryCounts.get(cat)!,
    })),
    warnings: {
      archivedReferencedInDrafts: archivedReferencedInDrafts.slice(0, 20),
      duplicateFilenameGroups: duplicateFilenameGroups.slice(0, 15),
      untaggedSample,
    },
    pagination: {
      totalCount: filtered.length,
      skip: input.query.skip,
      take: input.query.take,
      hasMore: input.query.skip + paged.length < filtered.length,
      truncated:
        !coverage.assetsComplete ||
        filtered.length > input.query.skip + paged.length,
    },
    items: paged,
  };
}

export interface AssetRecommendationItem {
  assetId: string;
  name: string;
  kind: "IMAGE" | "VIDEO" | "AUDIO";
  primaryCategory: AssetCategory;
  aspectProfile: AspectProfile;
  compatiblePresets: PresetKey[];
  provenance: AssetProvenance;
  tags: string[];
  score: number;
  matchReasons: string[];
  renderUsageCount: number;
  rightsNotePresent: boolean;
}

export interface AssetRecommendationResult {
  readOnly: true;
  organizationId: string;
  analysisBasis: typeof ASSET_INTELLIGENCE_BASIS;
  query: string;
  shouldReuseExisting: boolean;
  guidance: string;
  coverage: AssetReuseCoverage;
  nextCursor?: string | null;
  recommendations: AssetRecommendationItem[];
}

export function recommendReusableAssets(input: {
  organizationId: string;
  assets: AssetIntelSourceRecord[];
  query: AssetRecommendQuery;
  coverage?: AssetReuseCoverage;
}): AssetRecommendationResult {
  const queryTokens = tokenizeText(input.query.q);
  const scored: AssetRecommendationItem[] = [];
  let activeInspectedAssets = 0;
  let archivedSkippedAssets = 0;
  let filterEligibleAssets = 0;

  for (const asset of input.assets) {
    if (asset.archivedAt !== null) {
      archivedSkippedAssets += 1;
      continue;
    }
    activeInspectedAssets += 1;
    if (input.query.kind && asset.kind !== input.query.kind) continue;

    const meta = classifyAssetMetadata({
      name: asset.name,
      kind: asset.kind,
      tags: asset.tags,
      rightsNote: asset.rightsNote,
      width: asset.width,
      height: asset.height,
    });
    if (
      input.query.category &&
      !meta.detectedCategories.includes(input.query.category)
    )
      continue;
    filterEligibleAssets += 1;

    const tagTokens = new Set(asset.tags.flatMap((t) => tokenizeText(t)));
    const nameTokens = new Set(tokenizeText(asset.name));
    const rightsTokens = new Set(tokenizeText(asset.rightsNote));

    let score = 0;
    const matchReasons: string[] = [];

    if (queryTokens.length > 0) {
      const matchedTags = queryTokens.filter((t) => tagTokens.has(t));
      const matchedName = queryTokens.filter((t) => nameTokens.has(t));
      const matchedRights = queryTokens.filter((t) => rightsTokens.has(t));

      if (matchedTags.length > 0) {
        score += Math.min(45, matchedTags.length * 25);
        matchReasons.push(`Tag match: ${matchedTags.slice(0, 3).join(", ")}`);
      }
      if (matchedName.length > 0) {
        score += Math.min(35, matchedName.length * 20);
        matchReasons.push(
          `Filename match: ${matchedName.slice(0, 3).join(", ")}`,
        );
      }
      if (matchedRights.length > 0) {
        score += 10;
        matchReasons.push("Rights note text match (not clearance)");
      }
    } else if (input.query.category || input.query.kind || input.query.aspect) {
      score += 20;
      matchReasons.push(
        `Matches ${ASSET_CATEGORY_LABELS[meta.primaryCategory]} filter`,
      );
    }

    if (
      input.query.aspect &&
      meta.compatiblePresets.includes(input.query.aspect)
    ) {
      score += 15;
      matchReasons.push(`Compatible with ${input.query.aspect} frame`);
    }

    if (input.query.category && meta.primaryCategory === input.query.category) {
      score += 15;
      if (!matchReasons.some((r) => r.includes("filter"))) {
        matchReasons.push(
          `Category match: ${ASSET_CATEGORY_LABELS[meta.primaryCategory]}`,
        );
      }
    }

    // If user typed a query and zero query tokens or filters matched metadata, skip unrelated assets.
    if (queryTokens.length > 0 && score === 0) continue;

    if (asset.renderUsageCount > 0) {
      score += 8;
      matchReasons.push(
        `Already validated in ${asset.renderUsageCount} render(s)`,
      );
    }
    const rightsNotePresent = asset.rightsNote.trim().length > 0;
    if (rightsNotePresent) {
      score += 5;
    }

    const provenance: AssetProvenance =
      asset.generationCount > 0 ? "AI_GENERATED" : "UPLOADED";

    if (score > 0 || queryTokens.length === 0) {
      scored.push({
        assetId: asset.id,
        name: asset.name,
        kind: asset.kind,
        primaryCategory: meta.primaryCategory,
        aspectProfile: meta.aspectProfile,
        compatiblePresets: meta.compatiblePresets,
        provenance,
        tags: asset.tags,
        score: Math.min(100, score),
        matchReasons: matchReasons.length
          ? matchReasons
          : ["Active workspace asset"],
        renderUsageCount: asset.renderUsageCount,
        rightsNotePresent,
      });
    }
  }

  scored.sort(compareAssetRecommendations);

  const top = scored.slice(0, input.query.take);
  const shouldReuseExisting = top.some((r) => r.score >= 35);
  const coverage: AssetReuseCoverage = input.coverage ?? {
    complete: true,
    evaluatedAssets: input.assets.length,
    totalTenantAssets: input.assets.length,
    disclosure: null,
    exhausted: true,
    pageEvaluatedAssets: input.assets.length,
    activeInspectedAssets,
    archivedSkippedAssets,
    filterEligibleAssets,
    matchedAssets: scored.length,
  };

  return {
    readOnly: true,
    organizationId: input.organizationId,
    analysisBasis: ASSET_INTELLIGENCE_BASIS,
    query: input.query.q,
    shouldReuseExisting,
    guidance: buildAssetReuseGuidance({
      shouldReuseExisting,
      resultCount: top.length,
      complete: coverage.complete,
      exhausted: coverage.exhausted ?? coverage.complete,
      inventoryChanged: coverage.inventoryChanged ?? false,
      evaluatedAssets: coverage.evaluatedAssets,
      totalTenantAssets: coverage.totalTenantAssets,
    }),
    coverage,
    nextCursor: null,
    recommendations: top,
  };
}

const FORBIDDEN_ASSET_INTEL_KEYS = new Set([
  "objectkey",
  "sha256",
  "runtoken",
  "providerrequestid",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "passwordhash",
  "prompt",
]);

export function findForbiddenAssetIntelFields(
  value: unknown,
  path = "",
): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, idx) =>
      findForbiddenAssetIntelFields(entry, `${path}[${idx}]`),
    );
  }
  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = path ? `${path}.${key}` : key;
    if (FORBIDDEN_ASSET_INTEL_KEYS.has(key.toLowerCase())) hits.push(next);
    if (child && typeof child === "object") {
      hits.push(...findForbiddenAssetIntelFields(child, next));
    }
  }
  return hits;
}

export const ASSET_INTEL_CSV_HEADERS = [
  "record_type",
  "asset_id",
  "name",
  "kind",
  "category",
  "provenance",
  "aspect_profile",
  "status",
  "bytes",
  "tags",
  "render_uses",
  "draft_scene_uses",
  "notes",
] as const;

export function serializeAssetIntelligenceCsv(
  overview: AssetIntelligenceOverview,
): string {
  const forbidden = findForbiddenAssetIntelFields(overview);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing asset CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const rows: string[] = [formatCsvRow([...ASSET_INTEL_CSV_HEADERS])];
  rows.push(
    formatCsvRow([
      "metadata",
      overview.organizationId,
      overview.organizationName,
      overview.analysisBasis,
      `generated=${overview.generatedAt}`,
      `active=${overview.summary.activeCount}`,
      `archived=${overview.summary.archivedCount}`,
      `showing=${overview.items.length}/${overview.pagination.totalCount} (truncated=${overview.pagination.truncated}; complete=${overview.coverage.complete}; evaluated=${overview.coverage.evaluatedAssets}/${overview.coverage.totalTenantAssets})`,
      overview.summary.totalActiveBytes,
      `untagged=${overview.summary.untaggedActiveCount}`,
      `unused=${overview.summary.unusedActiveCount}`,
      `archived_in_drafts=${overview.summary.archivedInActiveDraftsCount}`,
      overview.methodologyNotice,
    ]),
  );

  for (const item of overview.items) {
    rows.push(
      formatCsvRow([
        "asset",
        item.id,
        item.name,
        item.kind,
        ASSET_CATEGORY_LABELS[item.primaryCategory],
        item.provenance,
        item.aspectProfile,
        item.archived ? "ARCHIVED" : "ACTIVE",
        item.bytes,
        item.tags.join(", "),
        item.renderUsageCount,
        item.draftSceneUsageCount,
        `presets=${item.compatiblePresets.join("/") || "CUSTOM"}; rights_documented=${item.rightsNotePresent}`,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
