"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { api } from "./api-client";
import PublicationSearchDetail from "./publication-search-detail";
import CampaignSearchAnalyticsDetail from "./campaign-search-analytics";
import { searchCapabilitiesSchema } from "../../../packages/core/analytics";
import styles from "./campaign-search-analytics.module.css";

import { parseSearchPage, type SearchResult } from "./search-page";
export type { SearchResult } from "./search-page";
const SEARCH_INPUT_FOCUS = "__search_input__";
const CAMPAIGN_ANALYTICS_FOCUS_PREFIX = "campaign-analytics:";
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
  const [kind, setKind] = useState("all");
  const [archived, setArchived] = useState(false);
  const [result, setResult] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [publicationId, setPublicationId] = useState<string | null>(null);
  const [analyticsCampaign, setAnalyticsCampaign] =
    useState<SearchResult | null>(null);
  const [canViewCampaignAnalytics, setCanViewCampaignAnalytics] =
    useState(false);
  const generation = useRef(0);
  const moreButton = useRef<HTMLButtonElement>(null);
  const appendedFocus = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const returnFocusId = useRef<string | null>(null);
  const resultButtons = useRef(new Map<string, HTMLButtonElement>());
  const analyticsButtons = useRef(new Map<string, HTMLButtonElement>());
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setAnalyticsCampaign(null);
    setCanViewCampaignAnalytics(false);
    setPublicationId(null);
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, [base]);
  useEffect(() => {
    if (
      publicationId !== null ||
      analyticsCampaign !== null ||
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
    (resultButtons.current.get(id) || searchInput.current)?.focus();
  }, [publicationId, analyticsCampaign]);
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
    setCanViewCampaignAnalytics(false);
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
  async function search(skip = 0) {
    if (request.current || query.trim().length < 2) return;
    const current = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    if (!skip) {
      setResult(null);
      setCanViewCampaignAnalytics(false);
    }
    setBusy(true);
    setError("");
    try {
      const raw: unknown = await api(
        `${base}/search?q=${encodeURIComponent(query.trim())}&kind=${kind}&includeArchived=${archived}&skip=${skip}`,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (current !== generation.current) return;
      const next = parseSearchPage(raw, skip, kind, archived);
      if (!next) throw new Error("Search results unavailable. Try again.");
      const hasCampaigns = next.items.some((item) => item.kind === "campaign");
      const nextCapability = hasCampaigns
        ? await resolveCampaignAnalyticsCapability(controller.signal)
        : null;
      if (current !== generation.current) return;
      if (nextCapability !== null) {
        setCanViewCampaignAnalytics(nextCapability);
      } else if (!skip) {
        setCanViewCampaignAnalytics(false);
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
          setAnalyticsCampaign(null);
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
    setResult(null);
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
      <section className="panel workspace-search-panel">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label>
            Search this workspace
            <input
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
            <label>
              Search type
              <select
                value={kind}
                onChange={(e) => {
                  reset();
                  setKind(e.target.value);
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
            <label className="check-label">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  reset();
                  setArchived(e.target.checked);
                }}
              />
              Include archived content and assets
            </label>
          </div>
          <button
            className="button primary"
            disabled={busy || query.trim().length < 2}
          >
            <Search size={17} />
            {busy ? "Searching…" : "Search workspace"}
          </button>
        </form>
        <p className="field-help">
          Enter whole words; all entered words must match. Results show saved
          records. Publication results include every preparation state; they do
          not indicate a successful external post.
        </p>
        {error && (
          <div className="alert error" role="alert">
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
