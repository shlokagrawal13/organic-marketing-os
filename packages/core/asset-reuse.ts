import type {
  AssetRecommendationItem,
  AssetRecommendationResult,
  AssetRecommendQuery,
} from "./asset-intelligence";

export const ASSET_REUSE_DEFAULT_SCAN_LIMIT = 2000;
export const ASSET_REUSE_CURSOR_TTL_MS = 15 * 60 * 1000;
export const ASSET_REUSE_MAX_CURSOR_LENGTH = 1024;
export const ASSET_REUSE_SNAPSHOT_MODE = "BOUNDED_NON_SNAPSHOT" as const;

export type AssetReuseSnapshotMode = typeof ASSET_REUSE_SNAPSHOT_MODE;

export interface AssetReuseCoverage {
  complete: boolean;
  evaluatedAssets: number;
  totalTenantAssets: number;
  disclosure: string | null;
  exhausted?: boolean;
  pageEvaluatedAssets?: number;
  activeInspectedAssets?: number;
  archivedSkippedAssets?: number;
  filterEligibleAssets?: number;
  matchedAssets?: number;
  totalActiveAssets?: number;
  totalAtStart?: number;
  boundaryCreatedAt?: string | null;
  newerAssetsSinceStart?: number;
  inventoryChanged?: boolean;
  snapshotMode?: AssetReuseSnapshotMode;
}

export interface AssetReuseFilterSignatureInput {
  q: string;
  kind: AssetRecommendQuery["kind"] | null;
  category: AssetRecommendQuery["category"] | null;
  aspect: AssetRecommendQuery["aspect"] | null;
  take: number;
  pageSize: number;
}

export function normalizeReuseQueryText(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export function canonicalizeReuseFilterPayload(
  query: Pick<
    AssetRecommendQuery,
    "q" | "kind" | "category" | "aspect" | "take"
  >,
  effectivePageSize: number,
): AssetReuseFilterSignatureInput {
  return {
    q: normalizeReuseQueryText(query.q),
    kind: query.kind ?? null,
    category: query.category ?? null,
    aspect: query.aspect ?? null,
    take: query.take,
    pageSize: effectivePageSize,
  };
}

export function compareAssetRecommendations(
  a: AssetRecommendationItem,
  b: AssetRecommendationItem,
): number {
  return (
    b.score - a.score ||
    b.renderUsageCount - a.renderUsageCount ||
    a.name.localeCompare(b.name) ||
    (a.assetId < b.assetId ? -1 : a.assetId > b.assetId ? 1 : 0)
  );
}

export function buildAssetReuseGuidance(input: {
  shouldReuseExisting: boolean;
  resultCount: number;
  complete: boolean;
  exhausted: boolean;
  inventoryChanged: boolean;
  evaluatedAssets: number;
  totalTenantAssets: number;
}): string {
  if (input.shouldReuseExisting) {
    if (input.inventoryChanged && input.exhausted) {
      return "Existing active assets match your query, though the workspace library changed since this search started. Start a fresh search if you want to check newly added items before generating media.";
    }
    if (!input.exhausted) {
      return "Existing active assets match your query. Reuse an existing asset to avoid duplicate AI generation cost and clutter. More older assets remain unsearched if you want to check for stronger matches.";
    }
    return "Existing active assets match your query. Reuse an existing asset to avoid duplicate AI generation cost and clutter.";
  }
  if (input.resultCount > 0) {
    if (!input.exhausted) {
      return "Partial matches found in the assets searched so far. Search older assets to inspect the remaining library before generating new media.";
    }
    if (input.inventoryChanged) {
      return "Partial matches found in the searched assets, though the workspace library changed since this search started. Start a fresh search before generating new media.";
    }
    return "Partial matches found in your workspace library. Review before generating new media.";
  }
  if (input.exhausted && input.inventoryChanged) {
    return "No active match found in the older assets searched, and the workspace library changed since this search started. Start a fresh search before generating new media.";
  }
  if (input.complete) {
    return "No close active asset match found in workspace metadata. Uploading or generating a new asset may be appropriate.";
  }
  return `Partial reuse scan checked only ${input.evaluatedAssets} of ${input.totalTenantAssets} workspace assets; absence of older matching assets cannot be confirmed.`;
}

export function buildAssetReuseDisclosure(input: {
  exhausted: boolean;
  evaluatedAssets: number;
  totalTenantAssets: number;
  activeInspectedAssets: number;
  archivedSkippedAssets: number;
  inventoryChanged: boolean;
  newerAssetsSinceStart: number;
  totalAtStart: number;
}): string | null {
  if (!input.exhausted) {
    const changedNote = input.inventoryChanged
      ? ` Workspace library changed since this search started (${input.newerAssetsSinceStart} newer asset(s); total ${input.totalAtStart} to ${input.totalTenantAssets}).`
      : "";
    return `Partial reuse search evaluated newest ${input.evaluatedAssets} of ${input.totalTenantAssets} workspace assets (${input.activeInspectedAssets} active inspected, ${input.archivedSkippedAssets} archived skipped). Older matching assets beyond the searched window are not included yet.${changedNote} Each page uses a read-only snapshot, but across pages counts and boundary checks cannot detect every edit, rename, tag change, rights-note change, or archive.`;
  }
  if (input.inventoryChanged) {
    return `Reached the oldest boundary from when this search started (${input.evaluatedAssets} asset rows inspected), but the workspace library changed (${input.newerAssetsSinceStart} newer asset(s); total ${input.totalAtStart} to ${input.totalTenantAssets}). Counts and boundary checks cannot detect every edit or archive; start a fresh search before assuming completeness.`;
  }
  return null;
}

export function mergeAssetRecommendationPages(input: {
  prior: AssetRecommendationResult;
  page: AssetRecommendationResult;
  take: number;
}): AssetRecommendationResult {
  if (input.prior.organizationId !== input.page.organizationId) {
    throw new Error("Cannot merge recommendations from different workspaces.");
  }
  if (
    normalizeReuseQueryText(input.prior.query) !==
    normalizeReuseQueryText(input.page.query)
  ) {
    throw new Error("Cannot merge recommendations from different queries.");
  }

  // Deduplicate by assetId so concurrent shifts or re-reads never emit duplicates;
  // keep the latest page observation when the same ID appears again.
  const byId = new Map<string, AssetRecommendationItem>();
  for (const item of input.prior.recommendations) {
    byId.set(item.assetId, item);
  }
  for (const item of input.page.recommendations) {
    byId.set(item.assetId, item);
  }

  const merged = [...byId.values()]
    .sort(compareAssetRecommendations)
    .slice(0, Math.max(1, input.take));
  const shouldReuseExisting = merged.some((item) => item.score >= 35);
  const coverage = input.page.coverage;
  const exhausted = coverage.exhausted ?? coverage.complete;
  const inventoryChanged = coverage.inventoryChanged ?? false;

  return {
    readOnly: true,
    organizationId: input.page.organizationId,
    analysisBasis: input.page.analysisBasis,
    query: input.prior.query,
    shouldReuseExisting,
    guidance: buildAssetReuseGuidance({
      shouldReuseExisting,
      resultCount: merged.length,
      complete: coverage.complete,
      exhausted,
      inventoryChanged,
      evaluatedAssets: coverage.evaluatedAssets,
      totalTenantAssets: coverage.totalTenantAssets,
    }),
    coverage,
    nextCursor: input.page.nextCursor ?? null,
    recommendations: merged,
  };
}
