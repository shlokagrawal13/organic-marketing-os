import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "./api-client";
import styles from "./platform-operations.module.css";

type RequestProps<T> = {
  path: string;
  parse: (raw: unknown) => T;
  onDenied: () => void;
  delay?: number;
  missing?: string;
};
type ReadProps<T> = RequestProps<T> & {
  previous?: () => void;
  onRetry?: () => void;
  children: (result: T) => ReactNode;
};

// Mount a separate read for every URL. A late response must never appear
// under a new filter, page or selected account.
export function PlatformRead<T>(props: ReadProps<T>) {
  return <Read key={props.path} {...props} />;
}

function Read<T>({
  path,
  parse,
  onDenied,
  delay = 0,
  missing,
  previous,
  onRetry,
  children,
}: ReadProps<T>) {
  const [result, setResult] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const project = useEffectEvent((raw: unknown) => parse(raw));
  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const raw = await api(path, "GET", undefined, request.signal);
        if (!request.signal.aborted) setResult(project(raw));
      } catch (e) {
        if (request.signal.aborted) return;
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403) {
          onDenied();
          return;
        }
        setError(
          status === 404 && missing
            ? missing
            : "Could not load platform data. Try again.",
        );
      }
    }
    const timer = setTimeout(load, delay);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [path, attempt, delay, missing, onDenied]);

  if (error)
    return (
      <div className={"alert error " + styles.error}>
        <span role="alert">{error}</span>
        <button
          className="button"
          onClick={() => {
            onRetry?.();
            setError("");
            retry((n) => n + 1);
          }}
        >
          Retry
        </button>
        {previous && (
          <button className="button" onClick={previous}>
            Previous page
          </button>
        )}
      </div>
    );
  if (result === undefined) return <p role="status">Loading platform data…</p>;
  return children(result);
}

export type Paging = {
  page: number;
  previous: () => void;
  next: (id: string) => void;
};

// The owner keys this boundary by the filters and refresh number. A retry
// keeps the same cursor, while a new query starts at the first page.
export function PlatformPages<T>({
  path,
  parse,
  children,
  ...props
}: Omit<RequestProps<T>, "parse"> & {
  parse: (raw: unknown, cursors: readonly string[]) => T;
  children: (result: T, paging: Paging) => ReactNode;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const results = useRef<HTMLDivElement>(null);
  // The pager disappears while loading. Move focus on explicit navigation
  // only, so a late response cannot steal focus from the search input.
  function focusResults() {
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: "start" });
  }
  function changePage(history: string[]) {
    focusResults();
    setCursors(history);
  }
  const cursor = cursors.at(-1);
  const url = cursor ? path + "&cursor=" + encodeURIComponent(cursor) : path;
  const paging: Paging = {
    page: cursors.length + 1,
    previous: () => changePage(cursors.slice(0, -1)),
    next: (id) => changePage([...cursors, id]),
  };
  return (
    <div
      ref={results}
      className={styles.results}
      role="group"
      aria-label="Platform results"
      tabIndex={-1}
    >
      <PlatformRead
        {...props}
        path={url}
        parse={(raw) => parse(raw, cursors)}
        onRetry={focusResults}
        previous={cursor ? paging.previous : undefined}
      >
        {(result) => children(result, paging)}
      </PlatformRead>
    </div>
  );
}

export function PageControls({
  page,
  previous,
  next,
  nextCursor,
}: Paging & { nextCursor: string | null }) {
  if (page === 1 && !nextCursor) return null;
  return (
    <div className={styles.pages}>
      <button className="button" disabled={page === 1} onClick={previous}>
        <ChevronLeft size={16} aria-hidden="true" /> Previous
      </button>
      <button
        className="button"
        disabled={!nextCursor}
        onClick={() => nextCursor && next(nextCursor)}
      >
        Next page <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
