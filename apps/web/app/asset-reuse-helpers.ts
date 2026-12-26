import {
  ASSET_CATEGORIES,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import {
  ASSET_REUSE_MAX_CURSOR_LENGTH,
  ASSET_REUSE_SNAPSHOT_MODE,
  type AssetReuseCoverage,
} from "../../../packages/core/asset-reuse";

const VALID_KINDS = new Set(["IMAGE", "VIDEO", "AUDIO"]);
const VALID_CATEGORIES = new Set<string>(ASSET_CATEGORIES);
const VALID_ASPECT_PROFILES = new Set([
  "PORTRAIT_9_16",
  "LANDSCAPE_16_9",
  "SQUARE_1_1",
  "CUSTOM",
  "AUDIO",
]);
const VALID_PRESETS = new Set(["9:16", "16:9", "1:1"]);
const VALID_PROVENANCES = new Set(["AI_GENERATED", "UPLOADED"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isValidOptionalInt(value: unknown): boolean {
  return value === undefined || isNonNegativeInt(value);
}

export function isValidAssetReuseCoverage(
  coverage: unknown,
  nextCursor: unknown,
): coverage is AssetReuseCoverage {
  if (!isRecord(coverage)) return false;
  if (typeof coverage.complete !== "boolean") return false;
  if (
    !isNonNegativeInt(coverage.evaluatedAssets) ||
    !isNonNegativeInt(coverage.totalTenantAssets)
  ) {
    return false;
  }
  if (coverage.disclosure !== null && typeof coverage.disclosure !== "string") {
    return false;
  }

  const exhausted = coverage.exhausted;
  if (exhausted !== undefined && typeof exhausted !== "boolean") return false;
  if (coverage.complete && exhausted === false) return false;

  if (nextCursor !== undefined && nextCursor !== null) {
    if (
      typeof nextCursor !== "string" ||
      nextCursor.trim().length === 0 ||
      nextCursor.length > ASSET_REUSE_MAX_CURSOR_LENGTH
    ) {
      return false;
    }
  }
  if (typeof nextCursor === "string") {
    if (coverage.complete || exhausted === true) return false;
  }
  if (exhausted === false && nextCursor === null) return false;

  const pageEvaluatedAssets = coverage.pageEvaluatedAssets;
  const activeInspectedAssets = coverage.activeInspectedAssets;
  const archivedSkippedAssets = coverage.archivedSkippedAssets;
  const filterEligibleAssets = coverage.filterEligibleAssets;
  const matchedAssets = coverage.matchedAssets;
  const totalActiveAssets = coverage.totalActiveAssets;
  const totalAtStart = coverage.totalAtStart;
  const newerAssetsSinceStart = coverage.newerAssetsSinceStart;
  const evaluatedAssets = coverage.evaluatedAssets;
  const totalTenantAssets = coverage.totalTenantAssets;

  if (
    !isValidOptionalInt(pageEvaluatedAssets) ||
    !isValidOptionalInt(activeInspectedAssets) ||
    !isValidOptionalInt(archivedSkippedAssets) ||
    !isValidOptionalInt(filterEligibleAssets) ||
    !isValidOptionalInt(matchedAssets) ||
    !isValidOptionalInt(totalActiveAssets) ||
    !isValidOptionalInt(totalAtStart) ||
    !isValidOptionalInt(newerAssetsSinceStart)
  ) {
    return false;
  }
  if (
    typeof activeInspectedAssets === "number" &&
    typeof archivedSkippedAssets === "number" &&
    activeInspectedAssets + archivedSkippedAssets !== evaluatedAssets
  ) {
    return false;
  }
  if (
    typeof pageEvaluatedAssets === "number" &&
    pageEvaluatedAssets > evaluatedAssets
  ) {
    return false;
  }
  if (
    typeof activeInspectedAssets === "number" &&
    activeInspectedAssets > evaluatedAssets
  ) {
    return false;
  }
  if (
    typeof archivedSkippedAssets === "number" &&
    archivedSkippedAssets > evaluatedAssets
  ) {
    return false;
  }
  if (
    typeof filterEligibleAssets === "number" &&
    typeof activeInspectedAssets === "number" &&
    filterEligibleAssets > activeInspectedAssets
  ) {
    return false;
  }
  if (
    typeof matchedAssets === "number" &&
    typeof filterEligibleAssets === "number" &&
    matchedAssets > filterEligibleAssets
  ) {
    return false;
  }
  if (
    typeof totalActiveAssets === "number" &&
    totalActiveAssets > totalTenantAssets
  ) {
    return false;
  }
  if (
    coverage.boundaryCreatedAt !== undefined &&
    coverage.boundaryCreatedAt !== null &&
    (typeof coverage.boundaryCreatedAt !== "string" ||
      !Number.isFinite(Date.parse(coverage.boundaryCreatedAt)))
  ) {
    return false;
  }
  if (
    coverage.inventoryChanged !== undefined &&
    typeof coverage.inventoryChanged !== "boolean"
  ) {
    return false;
  }
  if (coverage.inventoryChanged === false) {
    if (
      typeof newerAssetsSinceStart === "number" &&
      newerAssetsSinceStart > 0
    ) {
      return false;
    }
    if (
      typeof totalAtStart === "number" &&
      totalAtStart !== totalTenantAssets
    ) {
      return false;
    }
    if (evaluatedAssets > totalTenantAssets) {
      return false;
    }
  }
  if (
    coverage.snapshotMode !== undefined &&
    coverage.snapshotMode !== ASSET_REUSE_SNAPSHOT_MODE
  ) {
    return false;
  }
  return true;
}

export function isValidRecommendationItems(items: unknown): boolean {
  if (!Array.isArray(items)) return false;
  const seenAssetIds = new Set<string>();
  return items.every((item) => {
    if (!isRecord(item)) return false;
    // Raw rights notes must never appear on recommendation payloads.
    if ("rightsNote" in item) return false;
    if (typeof item.assetId !== "string" || item.assetId.trim().length === 0) {
      return false;
    }
    if (seenAssetIds.has(item.assetId)) return false;
    seenAssetIds.add(item.assetId);
    if (typeof item.name !== "string") return false;
    if (typeof item.kind !== "string" || !VALID_KINDS.has(item.kind)) {
      return false;
    }
    if (
      typeof item.primaryCategory !== "string" ||
      !VALID_CATEGORIES.has(item.primaryCategory)
    ) {
      return false;
    }
    if (
      typeof item.aspectProfile !== "string" ||
      !VALID_ASPECT_PROFILES.has(item.aspectProfile)
    ) {
      return false;
    }
    if (
      !Array.isArray(item.compatiblePresets) ||
      !item.compatiblePresets.every(
        (preset) => typeof preset === "string" && VALID_PRESETS.has(preset),
      )
    ) {
      return false;
    }
    if (
      typeof item.provenance !== "string" ||
      !VALID_PROVENANCES.has(item.provenance)
    ) {
      return false;
    }
    if (!isStringList(item.tags)) return false;
    if (
      typeof item.score !== "number" ||
      !Number.isFinite(item.score) ||
      item.score < 0 ||
      item.score > 100
    ) {
      return false;
    }
    if (!isStringList(item.matchReasons)) return false;
    if (!isNonNegativeInt(item.renderUsageCount)) return false;
    if (typeof item.rightsNotePresent !== "boolean") return false;
    return true;
  });
}

export function formatReuseStatusLabel(
  coverage: AssetReuseCoverage | undefined,
): string {
  if (!coverage) return "Search coverage unavailable";
  const exhausted = coverage.exhausted ?? coverage.complete;
  const changed = coverage.inventoryChanged ?? false;
  if (!exhausted) return "Partial scan";
  if (changed) return "Library changed during search";
  return "Older history exhausted";
}

export function formatReuseCoverageSummary(
  coverage: AssetReuseCoverage | undefined,
): string {
  if (!coverage) return "";
  const parts: string[] = [
    `Searched ${coverage.evaluatedAssets.toLocaleString("en-US")} of ${coverage.totalTenantAssets.toLocaleString("en-US")} workspace assets`,
  ];
  if (
    coverage.activeInspectedAssets !== undefined &&
    coverage.archivedSkippedAssets !== undefined
  ) {
    parts.push(
      `${coverage.activeInspectedAssets.toLocaleString("en-US")} active inspected · ${coverage.archivedSkippedAssets.toLocaleString("en-US")} archived skipped`,
    );
  }
  if (coverage.filterEligibleAssets !== undefined) {
    parts.push(
      `${coverage.filterEligibleAssets.toLocaleString("en-US")} filter-eligible`,
    );
  }
  if (coverage.matchedAssets !== undefined) {
    parts.push(
      `${coverage.matchedAssets.toLocaleString("en-US")} match(es) across searched pages`,
    );
  }
  return parts.join(" · ");
}

export function formatReusePageAnnouncement(input: {
  isContinuation: boolean;
  page: AssetRecommendationResult;
  mergedCount: number;
}): string {
  const { isContinuation, page, mergedCount } = input;
  const cov = page.coverage;
  const exhausted = cov?.exhausted ?? cov?.complete ?? true;
  const pageCount = cov?.pageEvaluatedAssets ?? page.recommendations.length;
  const tail = exhausted
    ? cov?.inventoryChanged
      ? "Reached start boundary, but library changed; start a fresh search for newest assets."
      : "Older history exhausted."
    : "More older assets remain unsearched.";
  if (!isContinuation) {
    return `Found ${mergedCount} match(es) after searching ${cov?.evaluatedAssets ?? 0} of ${cov?.totalTenantAssets ?? 0} workspace assets. ${tail}`;
  }
  if (page.recommendations.length === 0) {
    return `Checked ${pageCount} older asset(s); no new matches found on that page. ${cov?.evaluatedAssets ?? 0} of ${cov?.totalTenantAssets ?? 0} workspace assets searched. ${tail}`;
  }
  return `Checked ${pageCount} older asset(s); keeping top ${mergedCount} match(es) across ${cov?.evaluatedAssets ?? 0} of ${cov?.totalTenantAssets ?? 0} workspace assets searched. ${tail}`;
}
