"use client";

import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api-client";

export function formatEnumLabel(value: string): string {
  if (!value) return "";
  return value[0] + value.slice(1).toLowerCase();
}

export function safeHttpsUrl(value: string | null): string | null {
  try {
    const parsed = new URL(value || "");
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || /abort/i.test(err.message))
  );
}

/**
 * Fetch hook for read-only workspace intelligence views.
 * Ties every payload to its request URL so stale or failed loads never render
 * metrics under mismatched filter/window criteria.
 */
export function useWorkspaceReport<TResponse>(url: string | null) {
  const [state, setState] = useState<{
    scope: string | null;
    payload: TResponse | null;
    loading: boolean;
    error: string;
    errorStatus: number | null;
  }>({
    scope: null,
    payload: null,
    loading: Boolean(url),
    error: "",
    errorStatus: null,
  });

  const [refreshTick, setRefreshTick] = useState(0);
  const seqRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    setRefreshTick((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!url) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setState({
        scope: null,
        payload: null,
        loading: false,
        error: "",
        errorStatus: null,
      });
      return;
    }

    const sequence = ++seqRef.current;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setState((current) => ({
      scope: current.scope === url ? current.scope : null,
      payload: current.scope === url ? current.payload : null,
      loading: true,
      error: "",
      errorStatus: null,
    }));

    void (async () => {
      try {
        const result = (await api(
          url,
          "GET",
          undefined,
          controller.signal,
        )) as TResponse;
        if (controller.signal.aborted || sequence !== seqRef.current) return;
        setState({
          scope: url,
          payload: result,
          loading: false,
          error: "",
          errorStatus: null,
        });
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        if (sequence !== seqRef.current) return;
        const rawStatus = (err as Error & { status?: unknown }).status;
        setState({
          scope: null,
          payload: null,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
          errorStatus: typeof rawStatus === "number" ? rawStatus : null,
        });
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [url, refreshTick]);

  const data = url && state.scope === url ? state.payload : null;
  return {
    data,
    loading: state.loading,
    error: state.error,
    errorStatus: state.errorStatus,
    refresh,
  };
}

export function ResearchSourceReference({
  sourceUrl,
  sourceLabel,
  fallback = "No verified source supplied",
}: {
  sourceUrl: string | null;
  sourceLabel: string | null;
  fallback?: string;
}) {
  const validLink = safeHttpsUrl(sourceUrl);
  if (validLink) {
    return (
      <a href={validLink} target="_blank" rel="noopener noreferrer">
        {sourceLabel || validLink}{" "}
        <ExternalLink size={13} aria-label="opens in a new tab" />
      </a>
    );
  }
  return <>{sourceLabel || fallback}</>;
}
