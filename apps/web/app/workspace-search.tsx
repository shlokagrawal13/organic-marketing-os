"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { api } from "./api-client";
import PublicationSearchDetail from "./publication-search-detail";
import CampaignSearchAnalyticsDetail from "./campaign-search-analytics";
import AssetSearchLineageDetail from "./asset-search-lineage";
import { searchCapabilitiesSchema } from "../../../packages/core/analytics";
import { searchAssetCapabilitiesSchema } from "../../../packages/core/asset-search-lineage";
import {
  ASSET_SEARCH_MEDIA_TYPES,
  SEARCH_SORT_OPTIONS,
  isValidCalendarDate,
  statusesForSearchKind,
  type SearchKind,
  type SearchSort,
} from "../../../packages/core/workspace-search";
import styles from "./campaign-search-analytics.module.css";
import searchStyles from "./workspace-search.module.css";

import { parseSearchPage, type SearchResult } from "./search-page";
export type { SearchResult } from "./search-page";
const SEARCH_INPUT_FOCUS = "__search_input__";
const CAMPAIGN_ANALYTICS_FOCUS_PREFIX = "campaign-analytics:";
const ASSET_LINEAGE_FOCUS_PREFIX = "asset-lineage:";
type Results = {
  items: SearchResult[];
  nextSkip: number | null;
  truncated: boolean;
};
export default function WorkspaceSearch({
  base,
  onOpen,
}: {
  base: string;
  onOpen: (result: SearchResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SearchKind>("all");
  const [archived, setArchived] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [assetKindFilter, setAssetKindFilter] = useState("");
  const [sortOrder, setSortOrder] = useState<SearchSort>("relevance");
  const [result, setResult] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [publicationId, setPublicationId] = useState<string | null>(null);
  const [analyticsCampaign, setAnalyticsCampaign] =
    useState<SearchResult | null>(null);
  const [lineageAsset, setLineageAsset] = useState<SearchResult | null>(null);
  const [canViewCampaignAnalytics, setCanViewCampaignAnalytics] =
    useState(false);
  const [canViewAssetIntelligence, setCanViewAssetIntelligence] =
    useState(false);
  const generation = useRef(0);
  const moreButton = useRef<HTMLButtonElement>(null);
  const appendedFocus = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const returnFocusId = useRef<string | null>(null);
  const resultButtons = useRef(new Map<string, HTMLButtonElement>());
  const analyticsButtons = useRef(new Map<string, HTMLButtonElement>());
  const assetLineageButtons = useRef(new Map<string, HTMLButtonElement>());
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setResult(null);
    setBusy(false);
    setError("");
    setAnalyticsCampaign(null);
    setLineageAsset(null);
    setCanViewCampaignAnalytics(false);
    setCanViewAssetIntelligence(false);
    setPublicationId(null);
    setFromDate("");
    setToDate("");
    setStatusFilter("");
    setAssetKindFilter("");
    setSortOrder("relevance");
    returnFocusId.current = null;
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, [base]);
  useEffect(() => {
    if (
      publicationId !== null ||
      analyticsCampaign !== null ||
      lineageAsset !== null ||
      returnFocusId.current === null
    ) {
      return;
    }
    const id = returnFocusId.current;
    returnFocusId.current = null;
    if (id === SEARCH_INPUT_FOCUS) {
      searchInput.current?.focus();
      return;
    }
    if (id.startsWith(CAMPAIGN_ANALYTICS_FOCUS_PREFIX)) {
      const campId = id.slice(CAMPAIGN_ANALYTICS_FOCUS_PREFIX.length);
      (
        analyticsButtons.current.get(campId) ||
        resultButtons.current.get(`campaign:${campId}`) ||
        searchInput.current
      )?.focus();
      return;
    }
    if (id.startsWith(ASSET_LINEAGE_FOCUS_PREFIX)) {
      const assetId = id.slice(ASSET_LINEAGE_FOCUS_PREFIX.length);
      (
        assetLineageButtons.current.get(assetId) ||
        resultButtons.current.get(`asset:${assetId}`) ||
        searchInput.current
      )?.focus();
      return;
    }
    (resultButtons.current.get(id) || searchInput.current)?.focus();
  }, [publicationId, analyticsCampaign, lineageAsset]);
  useEffect(() => {
    const key = appendedFocus.current;
    appendedFocus.current = null;
    if (key) resultButtons.current.get(key)?.focus();
  }, [result]);
  function reset() {
    request.current?.abort();
    request.current = null;
    appendedFocus.current = null;
    generation.current++;
    setResult(null);
    setBusy(false);
    setError("");
    setAnalyticsCampaign(null);
    setLineageAsset(null);
    setCanViewCampaignAnalytics(false);
    setCanViewAssetIntelligence(false);
  }
  async function resolveCampaignAnalyticsCapability(
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      const raw: unknown = await api(
        `${base}/search/capabilities`,
        "GET",
        undefined,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      );
      const parsed = searchCapabilitiesSchema.safeParse(raw);
      return parsed.success ? parsed.data.canViewCampaignAnalytics : false;
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 401 || status === 403 || status === 404) throw e;
      return false;
    }
  }
  async function resolveAssetIntelligenceCapability(
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      const raw: unknown = await api(
        `${base}/search/asset-capabilities`,
        "GET",
        undefined,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      );
      const parsed = searchAssetCapabilitiesSchema.safeParse(raw);
      return parsed.success ? parsed.data.canViewAssetIntelligence : false;
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 401 || status === 403 || status === 404) throw e;
      return false;
    }
  }
  function buildSearchParams(skip: number): URLSearchParams {
    const params = new URLSearchParams({
      q: query.trim(),
      kind,
      includeArchived: String(archived),
      skip: String(skip),
    });
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    if (statusFilter) params.set("status", statusFilter);
    if (kind === "asset" && assetKindFilter) {
      params.set("assetKind", assetKindFilter);
    }
    if (sortOrder !== "relevance") {
      params.set("sort", sortOrder);
    }
    return params;
  }
  async function search(skip = 0) {
    if (request.current || query.trim().length < 2) return;
    if (fromDate && !isValidCalendarDate(fromDate)) {
      setError("Enter a valid start date in YYYY-MM-DD format.");
      return;
    }
    if (toDate && !isValidCalendarDate(toDate)) {
      setError("Enter a valid end date in YYYY-MM-DD format.");
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      setError("End date must be on or after start date.");
      return;
    }
    const current = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    if (!skip) {
      setResult(null);
      setCanViewCampaignAnalytics(false);
      setCanViewAssetIntelligence(false);
    }
    setBusy(true);
    setError("");
    const activeFilters = {
      ...(fromDate ? { from: fromDate } : {}),
      ...(toDate ? { to: toDate } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(kind === "asset" && assetKindFilter
        ? { assetKind: assetKindFilter }
        : {}),
      sort: sortOrder,
    };
    try {
      const raw: unknown = await api(
        `${base}/search?${buildSearchParams(skip).toString()}`,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (current !== generation.current) return;
      const next = parseSearchPage(raw, skip, kind, archived, activeFilters);
      if (!next) throw new Error("Search results unavailable. Try again.");
      const hasCampaigns = next.items.some((item) => item.kind === "campaign");
      const hasAssets = next.items.some((item) => item.kind === "asset");
      const [nextCapability, nextAssetCapability] = await Promise.all([
        hasCampaigns
          ? resolveCampaignAnalyticsCapability(controller.signal)
          : Promise.resolve(null),
        hasAssets
          ? resolveAssetIntelligenceCapability(controller.signal)
          : Promise.resolve(null),
      ]);
      if (current !== generation.current) return;
      if (nextCapability !== null) {
        setCanViewCampaignAnalytics(nextCapability);
      } else if (!skip) {
        setCanViewCampaignAnalytics(false);
      }
      if (nextAssetCapability !== null) {
        setCanViewAssetIntelligence(nextAssetCapability);
      } else if (!skip) {
        setCanViewAssetIntelligence(false);
      }
      if (!skip || !result) {
        setResult(next);
        return;
      }
      const key = (item: SearchResult) => item.kind + ":" + item.id;
      const seen = new Set(result.items.map(key));
      const added = next.items.filter((item) => !seen.has(key(item)));
      if (document.activeElement === moreButton.current) {
        if (added.length) appendedFocus.current = key(added[0]);
        else if (next.nextSkip === null) searchInput.current?.focus();
      }
      setResult({ ...next, items: [...result.items, ...added] });
    } catch (e) {
      if (current === generation.current) {
        setError((e as Error).message);
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) {
          if (document.activeElement === moreButton.current)
            searchInput.current?.focus();
          setResult(null);
          setCanViewCampaignAnalytics(false);
          setCanViewAssetIntelligence(false);
          setAnalyticsCampaign(null);
          setLineageAsset(null);
        }
      }
    } finally {
      if (current === generation.current) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  const clearUnavailablePreparation = useCallback(() => {
    returnFocusId.current = SEARCH_INPUT_FOCUS;
    setResult(null);
    setCanViewCampaignAnalytics(false);
    setCanViewAssetIntelligence(false);
    setError(
      "This preparation is no longer available. Search again to refresh your results.",
    );
    setPublicationId(null);
  }, []);
  const clearUnavailableAnalytics = useCallback(() => {
    returnFocusId.current = SEARCH_INPUT_FOCUS;
    setResult(null);
    setCanViewCampaignAnalytics(false);
    setError(
      "This campaign analytics view is no longer available. Search again to refresh your results.",
    );
    setAnalyticsCampaign(null);
  }, []);
  const handleDeniedAnalyticsRole = useCallback(() => {
    returnFocusId.current = SEARCH_INPUT_FOCUS;
    setCanViewCampaignAnalytics(false);
    setError("Your workspace role does not allow viewing campaign analytics.");
    setAnalyticsCampaign(null);
  }, []);
  const clearUnavailableAssetLineage = useCallback(() => {
    returnFocusId.current = SEARCH_INPUT_FOCUS;
    setResult(null);
    setCanViewAssetIntelligence(false);
    setError(
      "This asset usage view is no longer available. Search again to refresh your results.",
    );
    setLineageAsset(null);
  }, []);
  const handleDeniedAssetLineageRole = useCallback(() => {
    returnFocusId.current = SEARCH_INPUT_FOCUS;
    setCanViewAssetIntelligence(false);
    setError("Your workspace role does not allow viewing asset usage.");
    setLineageAsset(null);
  }, []);
  if (publicationId)
    return (
      <PublicationSearchDetail
        key={`${base}:${publicationId}`}
        base={base}
        id={publicationId}
        onBack={() => setPublicationId(null)}
        onUnavailable={clearUnavailablePreparation}
        onOpenContent={onOpen}
      />
    );
  if (analyticsCampaign)
    return (
      <CampaignSearchAnalyticsDetail
        key={`${base}:analytics:${analyticsCampaign.id}`}
        base={base}
        campaignId={analyticsCampaign.id}
        campaignTitle={analyticsCampaign.title}
        onBack={() => setAnalyticsCampaign(null)}
        onOpenCampaign={() => onOpen(analyticsCampaign)}
        onUnavailable={clearUnavailableAnalytics}
        onDeniedRole={handleDeniedAnalyticsRole}
      />
    );
  if (lineageAsset)
    return (
      <AssetSearchLineageDetail
        key={`${base}:lineage:${lineageAsset.id}`}
        base={base}
        assetId={lineageAsset.id}
        assetTitle={lineageAsset.title}
        onBack={() => setLineageAsset(null)}
        onOpenAsset={() => onOpen(lineageAsset)}
        onUnavailable={clearUnavailableAssetLineage}
        onDeniedRole={handleDeniedAssetLineageRole}
      />
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">FIND YOUR WORK</p>
          <h1>Workspace search</h1>
          <p>
            Search content, campaigns, assets, research and saved publication
            preparations in this workspace.
          </p>
        </div>
      </div>
      <section
        className={`panel workspace-search-panel ${searchStyles.searchPanel}`}
      >
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label htmlFor="workspace-search-input">
            Search this workspace
            <input
              id="workspace-search-input"
              name="q"
              ref={searchInput}
              value={query}
              minLength={2}
              maxLength={200}
              required
              onChange={(e) => {
                reset();
                setQuery(e.target.value);
              }}
              placeholder="Try a title, topic or asset tag"
            />
          </label>
          <div className="form-grid">
            <label htmlFor="workspace-search-kind">
              Search type
              <select
                id="workspace-search-kind"
                name="kind"
                value={kind}
                onChange={(e) => {
                  reset();
                  const nextKind = e.target.value as SearchKind;
                  setKind(nextKind);
                  setStatusFilter("");
                  setAssetKindFilter("");
                }}
              >
                <option value="all">All types</option>
                <option value="content">Content</option>
                <option value="campaign">Campaigns</option>
                <option value="asset">Assets</option>
                <option value="publication">Publication preparations</option>
                <option value="research">Research</option>
              </select>
            </label>
            <label className="check-label" htmlFor="workspace-search-archived">
              <input
                id="workspace-search-archived"
                name="includeArchived"
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  reset();
                  const checked = e.target.checked;
                  setArchived(checked);
                  if (
                    !checked &&
                    kind === "content" &&
                    statusFilter === "ARCHIVED"
                  ) {
                    setStatusFilter("");
                  }
                }}
              />
              Include archived content and assets
            </label>
          </div>
          <div className={searchStyles.filtersGrid}>
            <label
              className={searchStyles.filterField}
              htmlFor="workspace-search-sort"
            >
              Sort order
              <select
                id="workspace-search-sort"
                name="sort"
                value={sortOrder}
                onChange={(e) => {
                  reset();
                  setSortOrder(e.target.value as SearchSort);
                }}
              >
                {SEARCH_SORT_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option === "relevance"
                      ? "Relevance"
                      : option === "newest"
                        ? "Newest first"
                        : "Oldest first"}
                  </option>
                ))}
              </select>
            </label>
            <label
              className={searchStyles.filterField}
              htmlFor="workspace-search-from"
            >
              From date (UTC)
              <input
                id="workspace-search-from"
                name="from"
                type="date"
                value={fromDate}
                max={toDate || undefined}
                aria-invalid={
                  Boolean(fromDate && !isValidCalendarDate(fromDate)) ||
                  undefined
                }
                aria-describedby={
                  fromDate && !isValidCalendarDate(fromDate) && error
                    ? "workspace-search-error"
                    : undefined
                }
                onChange={(e) => {
                  reset();
                  setFromDate(e.target.value);
                }}
              />
            </label>
            <label
              className={searchStyles.filterField}
              htmlFor="workspace-search-to"
            >
              To date (UTC)
              <input
                id="workspace-search-to"
                name="to"
                type="date"
                value={toDate}
                min={fromDate || undefined}
                aria-invalid={
                  Boolean(
                    (toDate && !isValidCalendarDate(toDate)) ||
                    (fromDate && toDate && fromDate > toDate),
                  ) || undefined
                }
                aria-describedby={
                  ((toDate && !isValidCalendarDate(toDate)) ||
                    (fromDate && toDate && fromDate > toDate)) &&
                  error
                    ? "workspace-search-error"
                    : undefined
                }
                onChange={(e) => {
                  reset();
                  setToDate(e.target.value);
                }}
              />
            </label>
            {statusesForSearchKind(kind).length > 0 && (
              <label
                className={searchStyles.filterField}
                htmlFor="workspace-search-status"
              >
                Status filter
                <select
                  id="workspace-search-status"
                  name="status"
                  value={statusFilter}
                  onChange={(e) => {
                    reset();
                    const nextStatus = e.target.value;
                    setStatusFilter(nextStatus);
                    if (kind === "content" && nextStatus === "ARCHIVED") {
                      setArchived(true);
                    }
                  }}
                >
                  <option value="">All statuses</option>
                  {statusesForSearchKind(kind).map((value) => (
                    <option key={value} value={value}>
                      {value.toLowerCase().replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "asset" && (
              <label
                className={searchStyles.filterField}
                htmlFor="workspace-search-asset-kind"
              >
                Media type
                <select
                  id="workspace-search-asset-kind"
                  name="assetKind"
                  value={assetKindFilter}
                  onChange={(e) => {
                    reset();
                    setAssetKindFilter(e.target.value);
                  }}
                >
                  <option value="">All media types</option>
                  {ASSET_SEARCH_MEDIA_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {value.toLowerCase()}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className={searchStyles.filterActions}>
            <button
              className="button primary"
              disabled={busy || query.trim().length < 2}
            >
              <Search size={17} />
              {busy ? "Searching…" : "Search workspace"}
            </button>
            {(fromDate ||
              toDate ||
              statusFilter ||
              assetKindFilter ||
              archived ||
              sortOrder !== "relevance") && (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => {
                  reset();
                  setFromDate("");
                  setToDate("");
                  setStatusFilter("");
                  setAssetKindFilter("");
                  setArchived(false);
                  setSortOrder("relevance");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        </form>
        <p className="field-help">
          Enter whole words; all entered words must match. Date bounds apply in
          UTC (updated date for content and research; created date for
          campaigns, assets, and publication preparations). Results show saved
          records. Publication results include every preparation state; they do
          not indicate a successful external post.
        </p>
        {error && (
          <div id="workspace-search-error" className="alert error" role="alert">
            {error}
          </div>
        )}
        <div role="status" aria-live="polite">
          {busy
            ? "Searching this workspace…"
            : result
              ? result.items.length
                ? `${result.items.length} results shown`
                : "No matching records. Try different words or include archived items."
              : "Enter at least two characters to search."}
        </div>
        <ul className="workspace-search-results">
          {result?.items.map((item) => {
            const titleId = `search-result-title-${item.kind}-${item.id}`;
            return (
              <li key={`${item.kind}:${item.id}`}>
                <span className="pill">
                  {item.kind === "publication"
                    ? "publication preparation"
                    : item.kind}
                  {item.archived ? " · archived" : ""}
                </span>
                <h2 id={titleId}>
                  <button
                    className="text-button"
                    ref={(button) => {
                      const key = `${item.kind}:${item.id}`;
                      if (button) resultButtons.current.set(key, button);
                      else resultButtons.current.delete(key);
                    }}
                    aria-disabled={busy}
                    onClick={() => {
                      if (request.current) return;
                      if (item.kind === "publication") {
                        returnFocusId.current = `${item.kind}:${item.id}`;
                        setPublicationId(item.id);
                      } else onOpen(item);
                    }}
                  >
                    {item.title || "Untitled record"}
                  </button>
                </h2>
                <p>{item.summary}</p>
                <small>{item.status.toLowerCase().replaceAll("_", " ")}</small>
                {item.kind === "campaign" && canViewCampaignAnalytics && (
                  <div className={styles.resultActions}>
                    <button
                      type="button"
                      className={`button ${styles.analyticsAction}`}
                      aria-describedby={titleId}
                      aria-disabled={busy}
                      ref={(button) => {
                        if (button)
                          analyticsButtons.current.set(item.id, button);
                        else analyticsButtons.current.delete(item.id);
                      }}
                      onClick={() => {
                        if (request.current) return;
                        returnFocusId.current = `${CAMPAIGN_ANALYTICS_FOCUS_PREFIX}${item.id}`;
                        setAnalyticsCampaign(item);
                      }}
                    >
                      View analytics
                    </button>
                  </div>
                )}
                {item.kind === "asset" && canViewAssetIntelligence && (
                  <div className={styles.resultActions}>
                    <button
                      type="button"
                      className={`button ${styles.analyticsAction}`}
                      aria-describedby={titleId}
                      aria-disabled={busy}
                      ref={(button) => {
                        if (button)
                          assetLineageButtons.current.set(item.id, button);
                        else assetLineageButtons.current.delete(item.id);
                      }}
                      onClick={() => {
                        if (request.current) return;
                        returnFocusId.current = `${ASSET_LINEAGE_FOCUS_PREFIX}${item.id}`;
                        setLineageAsset(item);
                      }}
                    >
                      View usage &amp; lineage
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {result?.nextSkip !== null && result?.nextSkip !== undefined && (
          <button
            className="button"
            ref={moreButton}
            aria-disabled={busy}
            onClick={() => void search(result.nextSkip!)}
          >
            Load more results
          </button>
        )}
        {result?.truncated && (
          <p role="status">Narrow your search to see more specific results.</p>
        )}
      </section>
    </>
  );
}
