"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import { isAbortError } from "./research-intelligence-shared";
import {
  getBriefInsightsErrorMessage,
  getBriefInsightsInvalidMessage,
  isAccessLossStatus,
  type AccessLossStatus,
  type BriefInsightsSurfaceKind,
} from "./research-briefs-insights-helpers";

/**
 * Scope-bound, validated read hook dedicated to Research Content Briefs
 * and Strategy Insights.
 * - Immediately hides stale payloads when request scope changes.
 * - Aborts obsolete requests on scope change, refresh, access loss, and unmount.
 * - Never exposes raw server error messages.
 */
export function useValidatedBriefInsightsReport<T>({
  url,
  kind,
  parse,
  onAccessLoss,
  onManualRetrySettled,
}: {
  url: string | null;
  kind: Exclude<BriefInsightsSurfaceKind, "brief_assemble">;
  parse: (raw: unknown) => T;
  onAccessLoss?: (status: AccessLossStatus) => void;
  onManualRetrySettled?: (outcome: "success" | "transient_error") => void;
}) {
  const [state, setState] = useState<{
    scope: string | null;
    payload: T | null;
    version: number;
    loading: boolean;
    error: string;
    accessLossStatus: AccessLossStatus | null;
  }>({
    scope: null,
    payload: null,
    version: 0,
    loading: Boolean(url),
    error: "",
    accessLossStatus: null,
  });

  const [refreshTick, setRefreshTick] = useState(0);
  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const versionRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const latestUrlRef = useRef(url);
  latestUrlRef.current = url;
  const parseRef = useRef(parse);
  parseRef.current = parse;
  const onAccessLossRef = useRef(onAccessLoss);
  onAccessLossRef.current = onAccessLoss;
  const onRetrySettledRef = useRef(onManualRetrySettled);
  onRetrySettledRef.current = onManualRetrySettled;
  const manualRetryPendingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      manualRetryPendingRef.current = false;
    };
  }, []);

  const refresh = useCallback((options?: { fromRetryButton?: boolean }) => {
    manualRetryPendingRef.current = Boolean(options?.fromRetryButton);
    setRefreshTick((current) => current + 1);
  }, []);

  const clearForAccessLoss = useCallback(
    (status: AccessLossStatus) => {
      seqRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      manualRetryPendingRef.current = false;
      const nextVersion = ++versionRef.current;
      if (!mountedRef.current) return;
      setState({
        scope: latestUrlRef.current,
        payload: null,
        version: nextVersion,
        loading: false,
        error: getBriefInsightsErrorMessage(kind, status),
        accessLossStatus: status,
      });
    },
    [kind],
  );

  useEffect(() => {
    const sequence = ++seqRef.current;
    controllerRef.current?.abort();
    controllerRef.current = null;

    if (!url) {
      manualRetryPendingRef.current = false;
      versionRef.current += 1;
      setState({
        scope: null,
        payload: null,
        version: versionRef.current,
        loading: false,
        error: "",
        accessLossStatus: null,
      });
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    const isManualRetry = manualRetryPendingRef.current;
    manualRetryPendingRef.current = false;
    const nextVersion = ++versionRef.current;

    setState({
      scope: null,
      payload: null,
      version: nextVersion,
      loading: true,
      error: "",
      accessLossStatus: null,
    });

    void (async () => {
      try {
        const raw = await api(url, "GET", undefined, controller.signal);
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          sequence !== seqRef.current ||
          url !== latestUrlRef.current
        ) {
          return;
        }
        let validated: T;
        try {
          validated = parseRef.current(raw);
        } catch {
          setState({
            scope: url,
            payload: null,
            version: nextVersion,
            loading: false,
            error: getBriefInsightsInvalidMessage(kind),
            accessLossStatus: null,
          });
          if (isManualRetry) onRetrySettledRef.current?.("transient_error");
          return;
        }
        setState({
          scope: url,
          payload: validated,
          version: nextVersion,
          loading: false,
          error: "",
          accessLossStatus: null,
        });
        if (isManualRetry) onRetrySettledRef.current?.("success");
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          isAbortError(err) ||
          controller.signal.aborted ||
          sequence !== seqRef.current ||
          url !== latestUrlRef.current
        ) {
          return;
        }
        const status = (err as { status?: unknown })?.status;
        const matchedLoss = isAccessLossStatus(status) ? status : null;
        setState({
          scope: url,
          payload: null,
          version: nextVersion,
          loading: false,
          error: getBriefInsightsErrorMessage(kind, status),
          accessLossStatus: matchedLoss,
        });
        if (matchedLoss !== null) {
          onAccessLossRef.current?.(matchedLoss);
        } else if (isManualRetry) {
          onRetrySettledRef.current?.("transient_error");
        }
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [kind, refreshTick, url]);

  const matchesScope = Boolean(url) && state.scope === url;
  return {
    data: matchesScope ? state.payload : null,
    version: state.version,
    loading: Boolean(url) && (state.loading || state.scope !== url),
    error: matchesScope ? state.error : "",
    accessLossStatus: matchesScope ? state.accessLossStatus : null,
    refresh,
    clearForAccessLoss,
  };
}
