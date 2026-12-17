"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { api } from "./api-client";
import PublicationSearchDetail from "./publication-search-detail";

export type SearchResult = {
  kind: "content" | "campaign" | "asset" | "publication" | "research";
  id: string;
  title: string;
  summary: string;
  status: string;
  archived: boolean;
};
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
  const generation = useRef(0);
  const moreButton = useRef<HTMLButtonElement>(null);
  const appendedFocus = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const returnFocusId = useRef<string | null>(null);
  const resultButtons = useRef(new Map<string, HTMLButtonElement>());
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      generation.current++;
      request.current?.abort();
    },
    [base],
  );
  useEffect(() => {
    if (publicationId !== null || returnFocusId.current === null) return;
    const id = returnFocusId.current;
    returnFocusId.current = null;
    (resultButtons.current.get(id) || searchInput.current)?.focus();
  }, [publicationId]);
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
  }
  async function search(skip = 0) {
    if (request.current || query.trim().length < 2) return;
    const current = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    if (!skip) setResult(null);
    setBusy(true);
    setError("");
    try {
      const next: Results = await api(
        `${base}/search?q=${encodeURIComponent(query.trim())}&kind=${kind}&includeArchived=${archived}&skip=${skip}`,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (current !== generation.current) return;
      if (!Array.isArray(next?.items))
        throw new Error("Search results unavailable. Try again.");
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
          {result?.items.map((item) => (
            <li key={`${item.kind}:${item.id}`}>
              <span className="pill">
                {item.kind === "publication"
                  ? "publication preparation"
                  : item.kind}
                {item.archived ? " · archived" : ""}
              </span>
              <h2>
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
            </li>
          ))}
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
