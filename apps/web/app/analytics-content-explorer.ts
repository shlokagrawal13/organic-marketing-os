import type {
  ContentOutcomeGroup,
  ContentOutcomePresence,
} from "../../../packages/core/analytics-content";

export type ContentOutcomePresenceFilter =
  "ALL" | Exclude<ContentOutcomePresence, "COMPARISON_UNAVAILABLE">;

export type ContentOutcomeSortOrder =
  | "server"
  | "current_desc"
  | "current_asc"
  | "approval_desc"
  | "approval_asc"
  | "delta_desc"
  | "delta_asc"
  | "pct_desc"
  | "pct_asc";

export interface ContentOutcomeExplorerState {
  query: string;
  presence: ContentOutcomePresenceFilter;
  sort: ContentOutcomeSortOrder;
}

export const DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE: ContentOutcomeExplorerState =
  {
    query: "",
    presence: "ALL",
    sort: "server",
  };

export const COMPARISON_ONLY_SORT_ORDERS = new Set<ContentOutcomeSortOrder>([
  "delta_desc",
  "delta_asc",
  "pct_desc",
  "pct_asc",
]);

export function getContentOutcomeGroupKey(group: {
  isUnknownPlatform: boolean;
  platform: string;
  isUnknownFormat: boolean;
  format: string;
}): string {
  return JSON.stringify([
    group.isUnknownPlatform,
    group.platform,
    group.isUnknownFormat,
    group.format,
  ]);
}

export function normalizeExplorerQuery(raw: string): string {
  return raw.normalize("NFKC").trim().toLowerCase();
}

function compareNullableNumbers(
  a: number | null,
  b: number | null,
  direction: "asc" | "desc",
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // Always sort unavailable (null) values last, distinct from 0.
  if (b === null) return -1;
  return direction === "desc" ? b - a : a - b;
}

function compareGroupsTieBreak(
  a: { group: ContentOutcomeGroup; index: number },
  b: { group: ContentOutcomeGroup; index: number },
): number {
  const p = a.group.platformLabel.localeCompare(
    b.group.platformLabel,
    undefined,
    { sensitivity: "variant" },
  );
  if (p !== 0) return p;
  const f = a.group.formatLabel.localeCompare(b.group.formatLabel, undefined, {
    sensitivity: "variant",
  });
  if (f !== 0) return f;
  if (a.group.isUnknownPlatform !== b.group.isUnknownPlatform) {
    return a.group.isUnknownPlatform ? 1 : -1;
  }
  if (a.group.isUnknownFormat !== b.group.isUnknownFormat) {
    return a.group.isUnknownFormat ? 1 : -1;
  }
  return a.index - b.index;
}

export function deriveExplorerGroups(
  groups: readonly ContentOutcomeGroup[],
  state: ContentOutcomeExplorerState,
  comparisonAvailable: boolean,
): {
  visibleGroups: ContentOutcomeGroup[];
  effectivePresence: ContentOutcomePresenceFilter;
  effectiveSort: ContentOutcomeSortOrder;
  normalizedQuery: string;
  activeFilterCount: number;
  isDefault: boolean;
} {
  const normalizedQuery = normalizeExplorerQuery(state.query);
  const effectivePresence: ContentOutcomePresenceFilter = comparisonAvailable
    ? state.presence
    : "ALL";
  const effectiveSort: ContentOutcomeSortOrder =
    !comparisonAvailable && COMPARISON_ONLY_SORT_ORDERS.has(state.sort)
      ? "server"
      : state.sort;

  const indexed = groups.map((group, index) => ({ group, index }));
  const filtered = indexed.filter(({ group }) => {
    if (effectivePresence !== "ALL" && group.presence !== effectivePresence) {
      return false;
    }
    if (normalizedQuery) {
      const pLabel = group.platformLabel.normalize("NFKC").toLowerCase();
      const fLabel = group.formatLabel.normalize("NFKC").toLowerCase();
      if (
        !pLabel.includes(normalizedQuery) &&
        !fLabel.includes(normalizedQuery)
      ) {
        return false;
      }
    }
    return true;
  });

  if (effectiveSort !== "server") {
    filtered.sort((a, b) => {
      let diff = 0;
      switch (effectiveSort) {
        case "current_desc":
          diff = b.group.current.total - a.group.current.total;
          break;
        case "current_asc":
          diff = a.group.current.total - b.group.current.total;
          break;
        case "approval_desc":
          diff = compareNullableNumbers(
            a.group.current.approvalRatePercent,
            b.group.current.approvalRatePercent,
            "desc",
          );
          break;
        case "approval_asc":
          diff = compareNullableNumbers(
            a.group.current.approvalRatePercent,
            b.group.current.approvalRatePercent,
            "asc",
          );
          break;
        case "delta_desc":
          diff = compareNullableNumbers(
            a.group.comparison?.total.delta ?? null,
            b.group.comparison?.total.delta ?? null,
            "desc",
          );
          break;
        case "delta_asc":
          diff = compareNullableNumbers(
            a.group.comparison?.total.delta ?? null,
            b.group.comparison?.total.delta ?? null,
            "asc",
          );
          break;
        case "pct_desc":
          diff = compareNullableNumbers(
            a.group.comparison?.total.percentChange ?? null,
            b.group.comparison?.total.percentChange ?? null,
            "desc",
          );
          break;
        case "pct_asc":
          diff = compareNullableNumbers(
            a.group.comparison?.total.percentChange ?? null,
            b.group.comparison?.total.percentChange ?? null,
            "asc",
          );
          break;
      }
      return diff !== 0 ? diff : compareGroupsTieBreak(a, b);
    });
  }

  let activeFilterCount = 0;
  if (normalizedQuery) activeFilterCount += 1;
  if (effectivePresence !== "ALL") activeFilterCount += 1;
  if (effectiveSort !== "server") activeFilterCount += 1;

  return {
    visibleGroups: filtered.map((entry) => entry.group),
    effectivePresence,
    effectiveSort,
    normalizedQuery,
    activeFilterCount,
    isDefault: activeFilterCount === 0,
  };
}

export function buildExplorerCountSummary(params: {
  visibleCount: number;
  loadedCount: number;
  totalGroupCount: number;
  omittedGroupCount: number;
}): string {
  const { visibleCount, loadedCount, totalGroupCount, omittedGroupCount } =
    params;
  const loadedWord = loadedCount === 1 ? "loaded group" : "loaded groups";
  if (omittedGroupCount > 0) {
    return `Showing ${visibleCount} of ${loadedCount} ${loadedWord} (${totalGroupCount} total in period; ${omittedGroupCount} omitted from this preview — search and filters apply to loaded rows only, not omitted groups).`;
  }
  return `Showing ${visibleCount} of ${loadedCount} ${loadedWord}.`;
}
