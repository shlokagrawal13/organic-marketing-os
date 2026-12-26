import {
  ASSET_REUSE_MAX_CURSOR_LENGTH,
  ASSET_REUSE_SNAPSHOT_MODE,
  type AssetReuseCoverage,
} from "../../../packages/core/asset-reuse";
import type { AssetRecommendationResult } from "../../../packages/core/asset-intelligence";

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

  if (
    !isValidOptionalInt(coverage.pageEvaluatedAssets) ||
    !isValidOptionalInt(coverage.activeInspectedAssets) ||
    !isValidOptionalInt(coverage.archivedSkippedAssets) ||
    !isValidOptionalInt(coverage.filterEligibleAssets) ||
    !isValidOptionalInt(coverage.matchedAssets) ||
    !isValidOptionalInt(coverage.totalActiveAssets) ||
    !isValidOptionalInt(coverage.totalAtStart) ||
    !isValidOptionalInt(coverage.newerAssetsSinceStart)
  ) {
    return false;
  }
  if (
    coverage.activeInspectedAssets !== undefined &&
    coverage.archivedSkippedAssets !== undefined &&
    (coverage.activeInspectedAssets as number) +
      (coverage.archivedSkippedAssets as number) !==
      coverage.evaluatedAssets
  ) {
    return false;
  }
  if (
    coverage.boundaryCreatedAt !== undefined &&
    coverage.boundaryCreatedAt !== null &&
    typeof coverage.boundaryCreatedAt !== "string"
  ) {
    return false;
  }
  if (
    coverage.inventoryChanged !== undefined &&
    typeof coverage.inventoryChanged !== "boolean"
  ) {
    return false;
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
  return items.every((item) => {
    if (!isRecord(item)) return false;
    if (!isStringList(item.matchReasons)) return false;
    // Raw rights notes must never appear on recommendation payloads.
    if ("rightsNote" in item) return false;
    if (item.assetId !== undefined && typeof item.assetId !== "string") {
      return false;
    }
    if (item.name !== undefined && typeof item.name !== "string") return false;
    if (
      item.score !== undefined &&
      (typeof item.score !== "number" || !Number.isFinite(item.score))
    ) {
      return false;
    }
    if (
      item.renderUsageCount !== undefined &&
      !isNonNegativeInt(item.renderUsageCount)
    ) {
      return false;
    }
    if (
      item.rightsNotePresent !== undefined &&
      typeof item.rightsNotePresent !== "boolean"
    ) {
      return false;
    }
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
