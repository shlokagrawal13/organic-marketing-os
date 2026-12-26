"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Download, Layers3, RefreshCw, Search, Sparkles } from "lucide-react";
import { api, download } from "./api-client";
import {
  extractWorkspaceIdFromBase,
  formatAssetIntelError,
  getAssetIntelAccessLossMessage,
  isCsvContentType,
  isValidAssetExportJson,
  isValidAssetLineage,
  isValidAssetOverview,
  isValidAssetRecommendations,
  isWorkspaceAccessLossError,
  type AssetIntelAccessLossStatus,
} from "./asset-intelligence-panel-helpers";
import {
  formatReuseCoverageSummary,
  formatReusePageAnnouncement,
  formatReuseStatusLabel,
} from "./asset-reuse-helpers";
import styles from "./asset-intelligence.module.css";
import {
  ASSET_CATEGORY_LABELS,
  ASSET_INTELLIGENCE_NOTICE,
  ASSET_INTELLIGENCE_ROLES,
  type AssetCategory,
  type AssetIntelligenceOverview,
  type AssetRecommendationResult,
} from "../../../packages/core/asset-intelligence";
import { mergeAssetRecommendationPages } from "../../../packages/core/asset-reuse";

const PAGE_TAKE = 10;

export function canReadAssetIntelligence(
  role: string | null | undefined,
): boolean {
  return Boolean(
    role && (ASSET_INTELLIGENCE_ROLES as readonly string[]).includes(role),
  );
}

export function formatAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

type AssetLineageResponse = {
  readOnly: true;
  organizationId: string;
  asset: {
    id: string;
    name: string;
    kind: "IMAGE" | "VIDEO" | "AUDIO";
    mimeType: string;
    bytes: number;
    width: number | null;
    height: number | null;
    duration: number | null;
    tags: string[];
    rightsNotePresent: boolean;
    archived: boolean;
    provenance: "AI_GENERATED" | "UPLOADED";
    primaryCategory: AssetCategory;
    detectedCategories: AssetCategory[];
    aspectProfile: string;
    compatiblePresets: string[];
  };
  draftSceneUsage: Array<{
    contentId: string;
    contentTitle: string;
    contentStatus: string;
    platform: string;
    sceneId: string;
    sceneNumber: number;
    field: "visualAssetId" | "audioAssetId";
  }>;
  usageTotals?: {
    draftSceneCount: number;
    draftSceneTruncated: boolean;
    renderUsageCount: number;
    renderUsageTruncated: boolean;
    generationCount: number;
    generationTruncated: boolean;
  };
  renderUsage: Array<{
    renderId: string;
    status: string;
    contentId: string;
    contentTitle: string;
    contentStatus: string;
    contentRevision: number;
    approved: boolean;
    createdAt: string;
  }>;
  generationProvenance: Array<{
    id: string;
    state: string;
    quotedCostUsd: number;
    actualCostUsd: number | null;
    attachedRevision: number | null;
    createdAt: string;
    completedAt: string | null;
  }>;
};

export default function AssetIntelligencePanel({
  base,
  role,
  refreshNonce,
  onFocusAsset,
}: {
  base: string;
  role: string;
  refreshNonce: number;
  onFocusAsset: (assetId: string) => void;
}) {
  const headingId = useId();
  const reuseRegionId = useId();
  const reuseQueryId = useId();
  const reuseKindId = useId();
  const reuseAspectId = useId();

  const roleAllowed = canReadAssetIntelligence(role);

  const [selectedCategory, setSelectedCategory] = useState<AssetCategory | "">(
    "",
  );
  const [selectedProvenance, setSelectedProvenance] = useState<
    "" | "AI_GENERATED" | "UPLOADED"
  >("");
  const [skip, setSkip] = useState(0);

  const [overview, setOverview] = useState<AssetIntelligenceOverview | null>(
    null,
  );
  const [overviewScopeKey, setOverviewScopeKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const [accessLostStatus, setAccessLostStatus] =
    useState<AssetIntelAccessLossStatus | null>(null);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [reuseExpanded, setReuseExpanded] = useState(true);
  const [reuseQuery, setReuseQuery] = useState("");
  const [reuseKind, setReuseKind] = useState<"" | "IMAGE" | "VIDEO" | "AUDIO">(
    "",
  );
  const [reuseAspect, setReuseAspect] = useState<"" | "9:16" | "16:9" | "1:1">(
    "",
  );
  const [reuseResult, setReuseResult] =
    useState<AssetRecommendationResult | null>(null);
  const [reuseResultScopeKey, setReuseResultScopeKey] = useState<string | null>(
    null,
  );
  const [reuseCursor, setReuseCursor] = useState<string | null>(null);
  const [reuseLoading, setReuseLoading] = useState(false);
  const [reuseLoadingMore, setReuseLoadingMore] = useState(false);
  const [reuseError, setReuseError] = useState("");
  const [reuseContinuationError, setReuseContinuationError] = useState("");
  const [reuseCursorExpired, setReuseCursorExpired] = useState(false);
  const [reuseInvalidatedNotice, setReuseInvalidatedNotice] = useState("");
  const [reuseAnnouncement, setReuseAnnouncement] = useState("");

  const [lineage, setLineage] = useState<AssetLineageResponse | null>(null);
  const [lineageAssetId, setLineageAssetId] = useState<string | null>(null);
  const [lineageLoading, setLineageLoading] = useState(false);
  const [lineageError, setLineageError] = useState("");
  const [lineageMissing, setLineageMissing] = useState(false);

  const allowed = roleAllowed && !accessLost;

  const panelRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const prevBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const refreshBtnRef = useRef<HTMLButtonElement | null>(null);
  const searchOlderBtnRef = useRef<HTMLButtonElement | null>(null);
  const freshSearchBtnRef = useRef<HTMLButtonElement | null>(null);
  const retryOlderBtnRef = useRef<HTMLButtonElement | null>(null);
  const lineageTriggerRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<
    | "prev"
    | "next"
    | "refresh"
    | "denied"
    | "lineage-close"
    | "reuse-older"
    | "reuse-fresh"
    | "reuse-retry-older"
    | null
  >(null);

  const mountedRef = useRef(true);
  const allowedRef = useRef(allowed);
  allowedRef.current = allowed;
  const activeBaseRef = useRef(base);
  activeBaseRef.current = base;

  const overviewSeq = useRef(0);
  const overviewAbort = useRef<AbortController | null>(null);
  const reuseSeq = useRef(0);
  const reuseAbort = useRef<AbortController | null>(null);
  const reuseLoadingRef = useRef(false);
  const reuseLoadingMoreRef = useRef(false);
  const reuseHasStateRef = useRef(false);
  const lineageSeq = useRef(0);
  const lineageAbort = useRef<AbortController | null>(null);
  const exportSeq = useRef(0);
  const exportAbort = useRef<AbortController | null>(null);
  const exportLockRef = useRef(false);

  const overviewQueryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set("archived", "all");
    params.set("skip", String(skip));
    params.set("take", String(PAGE_TAKE));
    if (selectedCategory) params.set("category", selectedCategory);
    if (selectedProvenance) params.set("provenance", selectedProvenance);
    return params.toString();
  }, [skip, selectedCategory, selectedProvenance]);

  const activeScopeKey = `${base}|${role}|${refreshNonce}|${reloadNonce}|${overviewQueryString}`;
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;
  const tenantRoleKey = `${base}|${role}`;
  const latestTenantRoleRef = useRef(tenantRoleKey);
  latestTenantRoleRef.current = tenantRoleKey;
  const prevTenantRoleRef = useRef(tenantRoleKey);
  const inventoryNonceKey = `${refreshNonce}|${reloadNonce}`;
  const prevInventoryNonceRef = useRef(inventoryNonceKey);
  const reuseContextKey = JSON.stringify([
    tenantRoleKey,
    reuseQuery,
    reuseKind,
    reuseAspect,
  ]);
  const latestReuseContextRef = useRef(reuseContextKey);
  latestReuseContextRef.current = reuseContextKey;
  reuseHasStateRef.current =
    Boolean(reuseResult) || reuseLoading || reuseLoadingMore;

  const invalidateReuse = useCallback((options?: { notice?: string }) => {
    reuseSeq.current += 1;
    reuseAbort.current?.abort();
    reuseAbort.current = null;
    reuseLoadingRef.current = false;
    reuseLoadingMoreRef.current = false;
    if (mountedRef.current) {
      setReuseLoading(false);
      setReuseLoadingMore(false);
      setReuseResult(null);
      setReuseResultScopeKey(null);
      setReuseCursor(null);
      setReuseError("");
      setReuseContinuationError("");
      setReuseCursorExpired(false);
      setReuseInvalidatedNotice(options?.notice ?? "");
      setReuseAnnouncement("");
    }
  }, []);

  const clearLineage = useCallback(() => {
    lineageSeq.current += 1;
    lineageAbort.current?.abort();
    lineageAbort.current = null;
    if (mountedRef.current) {
      setLineageLoading(false);
      setLineage(null);
      setLineageAssetId(null);
      setLineageError("");
      setLineageMissing(false);
    }
  }, []);

  const enterAccessLost = useCallback(
    (status: AssetIntelAccessLossStatus, reqTenantRole: string) => {
      if (
        !mountedRef.current ||
        reqTenantRole !== latestTenantRoleRef.current
      ) {
        return;
      }
      allowedRef.current = false;
      overviewSeq.current += 1;
      reuseSeq.current += 1;
      lineageSeq.current += 1;
      exportSeq.current += 1;
      overviewAbort.current?.abort();
      overviewAbort.current = null;
      reuseAbort.current?.abort();
      reuseAbort.current = null;
      reuseLoadingRef.current = false;
      reuseLoadingMoreRef.current = false;
      lineageAbort.current?.abort();
      lineageAbort.current = null;
      exportAbort.current?.abort();
      exportAbort.current = null;
      exportLockRef.current = false;

      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        panelRef.current?.contains(active)
      ) {
        pendingFocusRef.current = "denied";
      }

      setAccessLost(true);
      setAccessLostStatus(status);
      setOverview(null);
      setOverviewScopeKey(null);
      setLoading(false);
      setError("");
      setExportError("");
      setExportNotice("");
      setExporting(false);
      setReuseQuery("");
      setReuseKind("");
      setReuseAspect("");
      setReuseResult(null);
      setReuseResultScopeKey(null);
      setReuseCursor(null);
      setReuseLoading(false);
      setReuseLoadingMore(false);
      setReuseError("");
      setReuseContinuationError("");
      setReuseCursorExpired(false);
      setReuseInvalidatedNotice("");
      setReuseAnnouncement("");
      setLineage(null);
      setLineageAssetId(null);
      setLineageLoading(false);
      setLineageError("");
      setLineageMissing(false);
      setSelectedCategory("");
      setSelectedProvenance("");
      setSkip(0);
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      overviewSeq.current += 1;
      reuseSeq.current += 1;
      lineageSeq.current += 1;
      exportSeq.current += 1;
      exportLockRef.current = false;
      reuseLoadingRef.current = false;
      reuseLoadingMoreRef.current = false;
      overviewAbort.current?.abort();
      reuseAbort.current?.abort();
      lineageAbort.current?.abort();
      exportAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    const scopeChanged = prevTenantRoleRef.current !== tenantRoleKey;
    const inventoryChanged =
      prevInventoryNonceRef.current !== inventoryNonceKey;
    prevInventoryNonceRef.current = inventoryNonceKey;
    if (scopeChanged) {
      prevTenantRoleRef.current = tenantRoleKey;
      allowedRef.current = roleAllowed;
      setAccessLost(false);
      setAccessLostStatus(null);
      setSelectedCategory("");
      setSelectedProvenance("");
      setSkip(0);
      setReuseQuery("");
      setReuseKind("");
      setReuseAspect("");
      reuseSeq.current += 1;
      reuseAbort.current?.abort();
      reuseAbort.current = null;
      reuseLoadingRef.current = false;
      reuseLoadingMoreRef.current = false;
      lineageSeq.current += 1;
      lineageAbort.current?.abort();
      exportSeq.current += 1;
      exportAbort.current?.abort();
      exportLockRef.current = false;
      setReuseLoading(false);
      setReuseLoadingMore(false);
      setLineageLoading(false);
      setExporting(false);
      setOverview(null);
      setOverviewScopeKey(null);
      setReuseResult(null);
      setReuseResultScopeKey(null);
      setReuseCursor(null);
      setReuseError("");
      setReuseContinuationError("");
      setReuseCursorExpired(false);
      setReuseInvalidatedNotice("");
      setReuseAnnouncement("");
      setLineage(null);
      setLineageAssetId(null);
      setLineageError("");
      setLineageMissing(false);
      setExportError("");
      setExportNotice("");
      if (selectedCategory !== "" || selectedProvenance !== "" || skip !== 0) {
        return;
      }
    } else if (inventoryChanged) {
      const hadReuse = reuseHasStateRef.current;
      invalidateReuse(
        hadReuse
          ? {
              notice:
                "Workspace inventory refreshed. Start a fresh search to check updated assets.",
            }
          : undefined,
      );
    }

    exportSeq.current += 1;
    exportAbort.current?.abort();
    exportAbort.current = null;
    exportLockRef.current = false;
    setExporting(false);
    lineageSeq.current += 1;
    lineageAbort.current?.abort();
    lineageAbort.current = null;
    setLineageLoading(false);
    setLineage(null);
    setLineageAssetId(null);
    setLineageError("");
    setLineageMissing(false);

    if (!roleAllowed || (!scopeChanged && accessLost)) {
      overviewSeq.current += 1;
      overviewAbort.current?.abort();
      reuseSeq.current += 1;
      reuseAbort.current?.abort();
      reuseLoadingRef.current = false;
      reuseLoadingMoreRef.current = false;
      setOverview(null);
      setOverviewScopeKey(null);
      setReuseResult(null);
      setReuseResultScopeKey(null);
      setReuseCursor(null);
      setReuseError("");
      setReuseContinuationError("");
      setReuseCursorExpired(false);
      setReuseInvalidatedNotice("");
      setReuseAnnouncement("");
      setReuseLoading(false);
      setReuseLoadingMore(false);
      setLoading(false);
      return;
    }

    overviewAbort.current?.abort();
    const controller = new AbortController();
    overviewAbort.current = controller;
    const seq = ++overviewSeq.current;
    const scopeAtStart = activeScopeKey;
    const tenantRoleAtStart = tenantRoleKey;
    const expectedOrgId = extractWorkspaceIdFromBase(base);

    setLoading(true);
    setError("");
    setExportError("");
    setExportNotice("");

    api(
      `${base}/asset-intelligence/overview?${overviewQueryString}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data: unknown) => {
        if (
          !mountedRef.current ||
          !allowedRef.current ||
          controller.signal.aborted ||
          seq !== overviewSeq.current ||
          scopeAtStart !== latestScopeRef.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        if (!isValidAssetOverview(data, expectedOrgId)) {
          throw new Error("Invalid asset intelligence overview response.");
        }
        setOverview(data);
        setOverviewScopeKey(scopeAtStart);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== overviewSeq.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (
          isWorkspaceAccessLossError(
            status,
            err instanceof Error ? err.message : "",
            "overview",
          )
        ) {
          enterAccessLost(status, tenantRoleAtStart);
          return;
        }
        setOverview(null);
        setOverviewScopeKey(null);
        setError(
          formatAssetIntelError(
            err,
            "Could not load asset intelligence metrics.",
          ),
        );
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    roleAllowed,
    accessLost,
    base,
    tenantRoleKey,
    activeScopeKey,
    overviewQueryString,
    refreshNonce,
    reloadNonce,
    inventoryNonceKey,
    selectedCategory,
    selectedProvenance,
    skip,
    enterAccessLost,
    invalidateReuse,
  ]);

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    if (target === "denied") {
      if (!accessLost && roleAllowed) return;
      pendingFocusRef.current = null;
      headingRef.current?.focus();
      return;
    }
    if (target === "lineage-close") {
      if (lineage) return;
      pendingFocusRef.current = null;
      const trigger = lineageTriggerRef.current;
      lineageTriggerRef.current = null;
      if (trigger && trigger.isConnected) {
        trigger.focus();
      } else {
        headingRef.current?.focus();
      }
      return;
    }
    if (target === "reuse-older") {
      if (reuseLoadingMore) return;
      pendingFocusRef.current = null;
      if (searchOlderBtnRef.current && !searchOlderBtnRef.current.disabled) {
        searchOlderBtnRef.current.focus();
      } else if (
        freshSearchBtnRef.current &&
        !freshSearchBtnRef.current.disabled
      ) {
        freshSearchBtnRef.current.focus();
      }
      return;
    }
    if (target === "reuse-fresh") {
      if (reuseLoading) return;
      pendingFocusRef.current = null;
      if (freshSearchBtnRef.current && !freshSearchBtnRef.current.disabled) {
        freshSearchBtnRef.current.focus();
      }
      return;
    }
    if (target === "reuse-retry-older") {
      if (reuseLoadingMore) return;
      pendingFocusRef.current = null;
      if (retryOlderBtnRef.current && !retryOlderBtnRef.current.disabled) {
        retryOlderBtnRef.current.focus();
      }
      return;
    }
    if (loading) return;
    pendingFocusRef.current = null;
    if (target === "next") {
      if (nextBtnRef.current && !nextBtnRef.current.disabled) {
        nextBtnRef.current.focus();
      } else if (prevBtnRef.current && !prevBtnRef.current.disabled) {
        prevBtnRef.current.focus();
      } else {
        headingRef.current?.focus();
      }
      return;
    }
    if (target === "prev") {
      if (prevBtnRef.current && !prevBtnRef.current.disabled) {
        prevBtnRef.current.focus();
      } else if (nextBtnRef.current && !nextBtnRef.current.disabled) {
        nextBtnRef.current.focus();
      } else {
        headingRef.current?.focus();
      }
      return;
    }
    if (target === "refresh") {
      if (refreshBtnRef.current && !refreshBtnRef.current.disabled) {
        refreshBtnRef.current.focus();
      } else {
        headingRef.current?.focus();
      }
    }
  }, [
    accessLost,
    roleAllowed,
    loading,
    overview,
    error,
    lineage,
    reuseLoading,
    reuseLoadingMore,
    reuseResult,
    reuseCursor,
    reuseContinuationError,
  ]);

  const findReusableAssets = useCallback(
    async (e?: React.FormEvent, options?: { forceRestart?: boolean }) => {
      if (e) e.preventDefault();
      if (!allowedRef.current) return;
      if (reuseLoadingRef.current && !options?.forceRestart) return;
      reuseAbort.current?.abort();
      const controller = new AbortController();
      reuseAbort.current = controller;
      const seq = ++reuseSeq.current;
      const tenantRoleAtStart = tenantRoleKey;
      const reuseContextAtStart = reuseContextKey;
      const expectedOrgId = extractWorkspaceIdFromBase(base);

      reuseLoadingRef.current = true;
      reuseLoadingMoreRef.current = false;
      setReuseLoading(true);
      setReuseLoadingMore(false);
      setReuseError("");
      setReuseContinuationError("");
      setReuseCursorExpired(false);
      setReuseInvalidatedNotice("");
      setReuseCursor(null);
      setReuseResult(null);
      setReuseResultScopeKey(null);
      setReuseAnnouncement("Searching newest workspace assets…");
      try {
        const params = new URLSearchParams();
        if (reuseQuery.trim()) params.set("q", reuseQuery.trim());
        if (reuseKind) params.set("kind", reuseKind);
        if (reuseAspect) params.set("aspect", reuseAspect);
        params.set("take", "10");

        const result = await api(
          `${base}/asset-intelligence/recommendations?${params.toString()}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (
          !mountedRef.current ||
          !allowedRef.current ||
          controller.signal.aborted ||
          seq !== reuseSeq.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current ||
          reuseContextAtStart !== latestReuseContextRef.current
        )
          return;
        if (!isValidAssetRecommendations(result, expectedOrgId)) {
          throw new Error("Invalid asset recommendation response.");
        }
        reuseLoadingRef.current = false;
        setReuseResult(result);
        setReuseResultScopeKey(reuseContextAtStart);
        setReuseCursor(result.nextCursor ?? null);
        setReuseAnnouncement(
          formatReusePageAnnouncement({
            isContinuation: false,
            page: result,
            mergedCount: result.recommendations.length,
          }),
        );
        setReuseLoading(false);
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== reuseSeq.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        reuseLoadingRef.current = false;
        const status = (err as Error & { status?: number })?.status;
        if (
          isWorkspaceAccessLossError(
            status,
            err instanceof Error ? err.message : "",
            "recommendations",
          )
        ) {
          enterAccessLost(status, tenantRoleAtStart);
          return;
        }
        setReuseResult(null);
        setReuseResultScopeKey(null);
        setReuseCursor(null);
        setReuseAnnouncement("");
        setReuseError(
          formatAssetIntelError(err, "Could not search reusable assets."),
        );
        setReuseLoading(false);
      }
    },
    [
      base,
      tenantRoleKey,
      reuseContextKey,
      reuseQuery,
      reuseKind,
      reuseAspect,
      enterAccessLost,
    ],
  );

  const searchOlderAssets = useCallback(async () => {
    if (
      !allowedRef.current ||
      !reuseCursor ||
      !reuseResult ||
      reuseResultScopeKey !== reuseContextKey ||
      reuseLoadingRef.current ||
      reuseLoadingMoreRef.current
    ) {
      return;
    }
    reuseAbort.current?.abort();
    const controller = new AbortController();
    reuseAbort.current = controller;
    const seq = ++reuseSeq.current;
    const tenantRoleAtStart = tenantRoleKey;
    const reuseContextAtStart = reuseContextKey;
    const expectedOrgId = extractWorkspaceIdFromBase(base);
    const priorResult = reuseResult;
    const cursorAtStart = reuseCursor;

    reuseLoadingMoreRef.current = true;
    setReuseLoadingMore(true);
    setReuseContinuationError("");
    setReuseCursorExpired(false);
    setReuseAnnouncement("Searching older workspace assets…");
    try {
      const params = new URLSearchParams();
      if (reuseQuery.trim()) params.set("q", reuseQuery.trim());
      if (reuseKind) params.set("kind", reuseKind);
      if (reuseAspect) params.set("aspect", reuseAspect);
      params.set("take", "10");
      params.set("cursor", cursorAtStart);

      const page = await api(
        `${base}/asset-intelligence/recommendations?${params.toString()}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        !allowedRef.current ||
        controller.signal.aborted ||
        seq !== reuseSeq.current ||
        tenantRoleAtStart !== latestTenantRoleRef.current ||
        reuseContextAtStart !== latestReuseContextRef.current
      )
        return;
      if (!isValidAssetRecommendations(page, expectedOrgId)) {
        throw new Error("Invalid asset recommendation response.");
      }
      const merged = mergeAssetRecommendationPages({
        prior: priorResult,
        page,
        take: 10,
      });
      reuseLoadingMoreRef.current = false;
      setReuseResult(merged);
      setReuseResultScopeKey(reuseContextAtStart);
      setReuseCursor(merged.nextCursor ?? null);
      setReuseAnnouncement(
        formatReusePageAnnouncement({
          isContinuation: true,
          page,
          mergedCount: merged.recommendations.length,
        }),
      );
      pendingFocusRef.current = merged.nextCursor
        ? "reuse-older"
        : "reuse-fresh";
      setReuseLoadingMore(false);
    } catch (err: unknown) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        seq !== reuseSeq.current ||
        tenantRoleAtStart !== latestTenantRoleRef.current ||
        reuseContextAtStart !== latestReuseContextRef.current
      )
        return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      reuseLoadingMoreRef.current = false;
      const status = (err as Error & { status?: number })?.status;
      if (
        isWorkspaceAccessLossError(
          status,
          err instanceof Error ? err.message : "",
          "recommendations",
        )
      ) {
        enterAccessLost(status, tenantRoleAtStart);
        return;
      }
      if (status === 400) {
        setReuseCursor(null);
        setReuseCursorExpired(true);
        setReuseContinuationError(
          formatAssetIntelError(
            err,
            "Search cursor is invalid or does not match the current reuse filters.",
          ),
        );
        pendingFocusRef.current = "reuse-fresh";
      } else {
        setReuseContinuationError(
          formatAssetIntelError(err, "Could not search older assets."),
        );
        pendingFocusRef.current = "reuse-retry-older";
      }
      setReuseAnnouncement("");
      setReuseLoadingMore(false);
    }
  }, [
    base,
    tenantRoleKey,
    reuseContextKey,
    reuseResultScopeKey,
    reuseResult,
    reuseCursor,
    reuseQuery,
    reuseKind,
    reuseAspect,
    enterAccessLost,
  ]);

  const inspectAssetLineage = useCallback(
    async (assetId: string, trigger?: HTMLElement | null) => {
      if (!allowedRef.current) return;
      if (trigger) lineageTriggerRef.current = trigger;
      lineageAbort.current?.abort();
      const controller = new AbortController();
      lineageAbort.current = controller;
      const seq = ++lineageSeq.current;
      const tenantRoleAtStart = tenantRoleKey;
      const scopeAtStart = activeScopeKey;
      const expectedOrgId = extractWorkspaceIdFromBase(base);

      setLineageAssetId(assetId);
      setLineage(null);
      setLineageLoading(true);
      setLineageError("");
      setLineageMissing(false);
      try {
        const data = await api(
          `${base}/asset-intelligence/${encodeURIComponent(assetId)}/lineage`,
          "GET",
          undefined,
          controller.signal,
        );
        if (
          !mountedRef.current ||
          !allowedRef.current ||
          controller.signal.aborted ||
          seq !== lineageSeq.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current ||
          scopeAtStart !== latestScopeRef.current
        )
          return;
        if (!isValidAssetLineage(data, expectedOrgId, assetId)) {
          throw new Error("Invalid asset lineage response.");
        }
        setLineage(data as AssetLineageResponse);
        setLineageLoading(false);
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== lineageSeq.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        const rawMsg = err instanceof Error ? err.message : "";
        if (isWorkspaceAccessLossError(status, rawMsg, "lineage")) {
          enterAccessLost(status, tenantRoleAtStart);
          return;
        }
        setLineage(null);
        setLineageMissing(status === 404);
        setLineageError(
          formatAssetIntelError(err, "Could not load asset usage lineage."),
        );
        setLineageLoading(false);
      }
    },
    [base, tenantRoleKey, activeScopeKey, enterAccessLost],
  );

  const canExport =
    allowed &&
    !loading &&
    !error &&
    !exporting &&
    Boolean(overview) &&
    overviewScopeKey === activeScopeKey;

  const visibleReuseResult =
    reuseResult && reuseResultScopeKey === reuseContextKey ? reuseResult : null;
  const visibleReuseCursor = visibleReuseResult ? reuseCursor : null;

  const handleExport = useCallback(
    async (format: "csv" | "json") => {
      if (!canExport || exportLockRef.current || !allowedRef.current) return;
      exportLockRef.current = true;
      exportAbort.current?.abort();
      const controller = new AbortController();
      exportAbort.current = controller;
      const seq = ++exportSeq.current;
      const scopeSnapshot = activeScopeKey;
      const tenantRoleAtStart = tenantRoleKey;
      const expectedOrgId = extractWorkspaceIdFromBase(base);
      setExporting(true);
      setExportError("");
      setExportNotice("");
      try {
        const params = new URLSearchParams();
        params.set("format", format);
        params.set("archived", "all");
        params.set("take", "100");
        if (selectedCategory) params.set("category", selectedCategory);
        if (selectedProvenance) params.set("provenance", selectedProvenance);

        if (format === "csv") {
          const res = await fetch(
            `/api${base}/asset-intelligence/export?${params.toString()}`,
            {
              method: "GET",
              credentials: "include",
              headers: { "X-Requested-With": "MarketingOS" },
              signal: controller.signal,
            },
          );
          if (
            !mountedRef.current ||
            !allowedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeq.current ||
            scopeSnapshot !== latestScopeRef.current ||
            tenantRoleAtStart !== latestTenantRoleRef.current
          )
            return;
          if (isWorkspaceAccessLossError(res.status, "", "export")) {
            enterAccessLost(res.status, tenantRoleAtStart);
            return;
          }
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            const rawMsg =
              typeof payload?.error?.message === "string"
                ? payload.error.message
                : "";
            throw new Error(
              formatAssetIntelError(
                rawMsg,
                "Asset inventory CSV export failed.",
              ),
            );
          }
          if (!isCsvContentType(res.headers.get("content-type"))) {
            throw new Error("Asset inventory CSV export failed.");
          }
          const rawBytes = await res.arrayBuffer();
          if (
            !mountedRef.current ||
            !allowedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeq.current ||
            scopeSnapshot !== latestScopeRef.current ||
            tenantRoleAtStart !== latestTenantRoleRef.current
          )
            return;
          const blob = new Blob([rawBytes], {
            type: "text/csv;charset=utf-8;",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `asset-intelligence-${new Date().toISOString().slice(0, 10)}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          const payload = await api(
            `${base}/asset-intelligence/export?${params.toString()}`,
            "GET",
            undefined,
            controller.signal,
          );
          if (
            !mountedRef.current ||
            !allowedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeq.current ||
            scopeSnapshot !== latestScopeRef.current ||
            tenantRoleAtStart !== latestTenantRoleRef.current
          )
            return;
          if (
            !isValidAssetExportJson(payload, expectedOrgId) ||
            !isValidAssetOverview(payload, expectedOrgId)
          ) {
            throw new Error("Asset inventory JSON export failed.");
          }
          download(
            `asset-intelligence-${new Date().toISOString().slice(0, 10)}.json`,
            payload,
          );
        }
        if (
          !mountedRef.current ||
          !allowedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeq.current ||
          scopeSnapshot !== latestScopeRef.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        setExportNotice(
          `Downloaded ${format.toUpperCase()} asset intelligence report.`,
        );
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeq.current ||
          scopeSnapshot !== latestScopeRef.current ||
          tenantRoleAtStart !== latestTenantRoleRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (
          isWorkspaceAccessLossError(
            status,
            err instanceof Error ? err.message : "",
            "export",
          )
        ) {
          enterAccessLost(status, tenantRoleAtStart);
          return;
        }
        setExportError(
          formatAssetIntelError(
            err,
            "Could not export asset intelligence report.",
          ),
        );
      } finally {
        if (exportAbort.current === controller) {
          exportAbort.current = null;
        }
        if (seq === exportSeq.current) {
          exportLockRef.current = false;
          if (mountedRef.current) {
            setExporting(false);
          }
        }
      }
    },
    [
      canExport,
      activeScopeKey,
      tenantRoleKey,
      selectedCategory,
      selectedProvenance,
      base,
      enterAccessLost,
    ],
  );

  if (!allowed) {
    return (
      <section
        ref={panelRef}
        className={`panel ${styles.panelSection}`}
        aria-labelledby={headingId}
      >
        <div className="section-top">
          <h2 ref={headingRef} id={headingId} tabIndex={-1}>
            Asset intelligence &amp; reuse
          </h2>
        </div>
        <p className="muted" role="status">
          {getAssetIntelAccessLossMessage(accessLostStatus ?? 403)}
        </p>
      </section>
    );
  }

  return (
    <section
      ref={panelRef}
      className={`panel ${styles.panelSection}`}
      aria-labelledby={headingId}
      aria-busy={loading || undefined}
    >
      <div className="section-top">
        <div>
          <span className="eyebrow muted">32 · ASSET INTELLIGENCE</span>
          <h2 ref={headingRef} id={headingId} tabIndex={-1}>
            Asset intelligence &amp; reuse finder
          </h2>
          <p className="muted">
            Discover existing media before generating duplicates, track asset
            versions &amp; render usage, and spot archived references in active
            drafts.
          </p>
        </div>
        <div className={styles.chipRow}>
          <button
            ref={refreshBtnRef}
            type="button"
            className="button"
            disabled={loading}
            onClick={() => {
              pendingFocusRef.current = "refresh";
              setReloadNonce((n) => n + 1);
            }}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh intelligence
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("csv")}
          >
            <Download size={15} aria-hidden="true" />
            Export inventory CSV
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("json")}
          >
            <Download size={15} aria-hidden="true" />
            Export inventory JSON
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="inline-notice" role="status">
          {exportNotice}
        </div>
      )}
      {exportError && (
        <div className="alert error">
          <span role="alert">{exportError}</span>
        </div>
      )}
      {error && (
        <div className="alert error">
          <span role="alert">{error}</span>{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => {
              pendingFocusRef.current = "refresh";
              setReloadNonce((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}

      {loading && (
        <p className="muted" role="status">
          Analyzing workspace asset catalog and draft references…
        </p>
      )}

      {!loading && !error && overview && (
        <>
          <div className={styles.statGrid}>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Active assets</span>
              <strong className={styles.statValue}>
                {overview.summary.activeCount}
              </strong>
              <small className="muted">
                {formatAssetBytes(overview.summary.totalActiveBytes)} ·{" "}
                {overview.summary.archivedCount} archived
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Uploaded vs AI generated</span>
              <strong className={styles.statValue}>
                {overview.summary.uploadedCount} /{" "}
                {overview.summary.aiGeneratedCount}
              </strong>
              <small className="muted">
                Active originals vs generated assets
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Untagged / unused active</span>
              <strong className={styles.statValue}>
                {overview.summary.untaggedActiveCount} /{" "}
                {overview.summary.unusedActiveCount}
              </strong>
              <small className="muted">
                {overview.summary.duplicateNameGroupsCount} duplicate filename
                group(s)
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Archived refs in drafts</span>
              <strong className={styles.statValue}>
                {overview.summary.archivedInActiveDraftsCount}
              </strong>
              <small className="muted">
                {overview.summary.archivedInActiveDraftsCount > 0
                  ? "Replace archived scenes before rendering"
                  : overview.coverage &&
                      !overview.coverage.warningsExactAcrossAllAssets
                    ? "Partial scan: older archived links may not be inspected"
                    : "No broken archived scene links"}
              </small>
            </article>
          </div>

          <div className={styles.disclosureNote}>
            <strong>Analysis basis ({overview.analysisBasis}):</strong>{" "}
            {ASSET_INTELLIGENCE_NOTICE}
          </div>

          {overview.coverage?.disclosure && (
            <div className={styles.warningCard} role="status">
              <strong>Partial catalog scan notice:</strong>{" "}
              {overview.coverage.disclosure}
            </div>
          )}

          {overview.warnings.archivedReferencedInDrafts.length > 0 && (
            <div className={styles.warningCard} role="status">
              <strong>
                Archived assets referenced in non-archived content drafts:
              </strong>
              <ul>
                {overview.warnings.archivedReferencedInDrafts.map((w, idx) => (
                  <li key={`${w.contentId}:${w.sceneId}:${idx}`}>
                    <strong>{w.contentTitle}</strong> (Scene {w.sceneNumber},{" "}
                    {w.field}) references archived asset{" "}
                    <strong>{w.assetName}</strong>.{" "}
                    <button
                      type="button"
                      className="text-button"
                      onClick={(e) =>
                        void inspectAssetLineage(w.assetId, e.currentTarget)
                      }
                    >
                      Inspect asset lineage
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {overview.warnings.duplicateFilenameGroups.length > 0 && (
            <div className={styles.disclosureNote}>
              <strong>Duplicate filename candidates:</strong>{" "}
              {overview.warnings.duplicateFilenameGroups
                .map((g) => `${g.normalizedName} (${g.count} versions)`)
                .join("; ")}
            </div>
          )}

          {/* Before-You-Generate Reuse Recommender */}
          <div>
            <div className={styles.reuseHeader}>
              <h3>Find existing assets before generating</h3>
              <button
                type="button"
                className="text-button"
                aria-expanded={reuseExpanded}
                aria-controls={reuseRegionId}
                onClick={() => {
                  setReuseExpanded((open) => {
                    const next = !open;
                    if (!next) {
                      reuseSeq.current += 1;
                      reuseAbort.current?.abort();
                      reuseAbort.current = null;
                      reuseLoadingRef.current = false;
                      reuseLoadingMoreRef.current = false;
                      setReuseLoading(false);
                      setReuseLoadingMore(false);
                    }
                    return next;
                  });
                }}
              >
                {reuseExpanded ? "Hide reuse finder" : "Show reuse finder"}
              </button>
            </div>
            {reuseExpanded && (
              <div id={reuseRegionId}>
                <form
                  className={styles.reuseForm}
                  onSubmit={(e) => void findReusableAssets(e)}
                >
                  <div className={styles.reuseField}>
                    <label htmlFor={reuseQueryId}>
                      Topic, tag, or scene description
                    </label>
                    <input
                      id={reuseQueryId}
                      type="search"
                      value={reuseQuery}
                      onChange={(e) => {
                        setReuseQuery(e.target.value);
                        invalidateReuse();
                      }}
                      placeholder="e.g. product bottle portrait background 9:16..."
                      maxLength={300}
                    />
                  </div>
                  <div className={styles.reuseSelect}>
                    <label htmlFor={reuseKindId}>Kind</label>
                    <select
                      id={reuseKindId}
                      value={reuseKind}
                      onChange={(e) => {
                        setReuseKind(
                          e.target.value as "" | "IMAGE" | "VIDEO" | "AUDIO",
                        );
                        invalidateReuse();
                      }}
                    >
                      <option value="">All kinds</option>
                      <option value="IMAGE">Image</option>
                      <option value="VIDEO">Video</option>
                      <option value="AUDIO">Audio</option>
                    </select>
                  </div>
                  <div className={styles.reuseSelect}>
                    <label htmlFor={reuseAspectId}>Target aspect</label>
                    <select
                      id={reuseAspectId}
                      value={reuseAspect}
                      onChange={(e) => {
                        setReuseAspect(
                          e.target.value as "" | "9:16" | "16:9" | "1:1",
                        );
                        invalidateReuse();
                      }}
                    >
                      <option value="">Any aspect</option>
                      <option value="9:16">9:16 Reels/Shorts</option>
                      <option value="16:9">16:9 Landscape</option>
                      <option value="1:1">1:1 Square</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="button primary"
                    disabled={reuseLoading}
                  >
                    <Search size={15} aria-hidden="true" />
                    Recommend existing assets
                  </button>
                </form>

                <p className="sr-only" role="status" aria-live="polite">
                  {reuseAnnouncement}
                </p>

                {reuseInvalidatedNotice && (
                  <div className={styles.disclosureNote} role="status">
                    {reuseInvalidatedNotice}{" "}
                    <button
                      type="button"
                      className="text-button"
                      disabled={reuseLoading}
                      onClick={() =>
                        void findReusableAssets(undefined, {
                          forceRestart: true,
                        })
                      }
                    >
                      Start fresh search
                    </button>
                  </div>
                )}

                {reuseError && (
                  <div className="alert error">
                    <span role="alert">{reuseError}</span>{" "}
                    <button
                      type="button"
                      className="text-button"
                      disabled={reuseLoading}
                      onClick={() =>
                        void findReusableAssets(undefined, {
                          forceRestart: true,
                        })
                      }
                    >
                      Retry search
                    </button>
                  </div>
                )}

                {visibleReuseResult && (
                  <div
                    className={styles.recommendationList}
                    aria-busy={reuseLoadingMore || undefined}
                  >
                    <div className="inline-notice" role="status">
                      <Sparkles size={15} aria-hidden="true" />{" "}
                      <strong>
                        {visibleReuseResult.shouldReuseExisting
                          ? "Reuse recommended:"
                          : "Search guidance:"}
                      </strong>{" "}
                      {visibleReuseResult.guidance}
                    </div>

                    <div className={styles.reuseCoverageBar}>
                      <div className={styles.reuseCoverageMeta}>
                        <span className={styles.reuseStatusBadge}>
                          {formatReuseStatusLabel(visibleReuseResult.coverage)}
                        </span>
                        <span>
                          {formatReuseCoverageSummary(
                            visibleReuseResult.coverage,
                          )}
                        </span>
                        {visibleReuseResult.coverage?.disclosure && (
                          <span className="muted">
                            {visibleReuseResult.coverage.disclosure}
                          </span>
                        )}
                        <span className={styles.reuseCaveat}>
                          Each page uses a read-only snapshot; across pages,
                          counts and boundary checks cannot detect every edit,
                          rename, tag change, rights-note change, or archive.
                        </span>
                      </div>
                      <div className={styles.reuseCoverageActions}>
                        {visibleReuseCursor && (
                          <button
                            ref={searchOlderBtnRef}
                            type="button"
                            className="button"
                            disabled={reuseLoadingMore || reuseLoading}
                            onClick={() => void searchOlderAssets()}
                          >
                            {reuseLoadingMore
                              ? "Searching older assets…"
                              : "Search older assets"}
                          </button>
                        )}
                        <button
                          ref={freshSearchBtnRef}
                          type="button"
                          className="text-button"
                          disabled={reuseLoading}
                          onClick={() =>
                            void findReusableAssets(undefined, {
                              forceRestart: true,
                            })
                          }
                        >
                          Start fresh search
                        </button>
                      </div>
                    </div>

                    {reuseContinuationError && (
                      <div className="alert error">
                        <span role="alert">{reuseContinuationError}</span>{" "}
                        {!reuseCursorExpired && visibleReuseCursor && (
                          <button
                            ref={retryOlderBtnRef}
                            type="button"
                            className="text-button"
                            disabled={reuseLoadingMore || reuseLoading}
                            onClick={() => void searchOlderAssets()}
                          >
                            Retry older assets
                          </button>
                        )}
                      </div>
                    )}

                    {visibleReuseResult.recommendations.map((rec) => (
                      <div
                        key={rec.assetId}
                        className={styles.recommendationCard}
                      >
                        <div>
                          <strong>{rec.name}</strong>{" "}
                          <span className="pill">
                            {ASSET_CATEGORY_LABELS[rec.primaryCategory]}
                          </span>{" "}
                          <span className="pill">{rec.provenance}</span>{" "}
                          <span className="pill">Score {rec.score}</span>
                          <div className="muted">
                            {rec.matchReasons.join(" · ")} · Used in{" "}
                            {rec.renderUsageCount} render(s)
                            {rec.rightsNotePresent
                              ? " · Rights note on file (not verified clearance)"
                              : ""}
                          </div>
                        </div>
                        <div className={styles.chipRow}>
                          <button
                            type="button"
                            className="button"
                            onClick={() => onFocusAsset(rec.assetId)}
                          >
                            Focus in library
                          </button>
                          <button
                            type="button"
                            className="text-button"
                            onClick={(e) =>
                              void inspectAssetLineage(
                                rec.assetId,
                                e.currentTarget,
                              )
                            }
                          >
                            Inspect lineage
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Category Facets & Provenance Filter */}
          <div>
            <h3>Catalog breakdown</h3>
            <div
              className={styles.chipRow}
              role="group"
              aria-label="Filter asset intelligence by category"
            >
              <button
                type="button"
                className={styles.chipButton}
                aria-pressed={selectedCategory === ""}
                onClick={() => {
                  setSelectedCategory("");
                  setSkip(0);
                }}
              >
                All active &amp; archived (
                {overview.summary.activeCount + overview.summary.archivedCount})
              </button>
              {overview.categoryBreakdown
                .filter(
                  (c) => c.activeCount > 0 || selectedCategory === c.category,
                )
                .map((cat) => (
                  <button
                    key={cat.category}
                    type="button"
                    className={styles.chipButton}
                    aria-pressed={selectedCategory === cat.category}
                    onClick={() => {
                      setSelectedCategory(cat.category);
                      setSkip(0);
                    }}
                  >
                    {cat.label} ({cat.activeCount})
                  </button>
                ))}
              <button
                type="button"
                className={styles.chipButton}
                aria-pressed={selectedProvenance === "AI_GENERATED"}
                onClick={() => {
                  setSelectedProvenance((p) =>
                    p === "AI_GENERATED" ? "" : "AI_GENERATED",
                  );
                  setSkip(0);
                }}
              >
                AI generated only
              </button>
            </div>
          </div>

          {/* Catalog Intelligence Table */}
          {overview.items.length === 0 ? (
            <div className="empty">
              <div className="empty-icon" aria-hidden="true">
                <Layers3 size={22} />
              </div>
              <p className="muted">
                {skip > 0
                  ? "No asset records remain on this page."
                  : "No assets match the selected intelligence filters yet."}
              </p>
              {skip > 0 && (
                <button
                  ref={prevBtnRef}
                  type="button"
                  className="button"
                  disabled={loading}
                  onClick={() => {
                    pendingFocusRef.current = "prev";
                    setSkip((s) => Math.max(0, s - PAGE_TAKE));
                  }}
                >
                  Previous assets page
                </button>
              )}
            </div>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table>
                  <caption className="sr-only">
                    Asset classification, provenance, preset fit, and usage
                    summary
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Asset</th>
                      <th scope="col">Category</th>
                      <th scope="col">Provenance</th>
                      <th scope="col">Aspect fit</th>
                      <th scope="col">Render / draft uses</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.name}</strong>{" "}
                          {item.archived && (
                            <span className="pill">Archived</span>
                          )}
                          <div className="muted">
                            {item.kind} · {formatAssetBytes(item.bytes)}
                            {item.tags.length > 0
                              ? ` · Tags: ${item.tags.join(", ")}`
                              : " · Untagged"}
                          </div>
                        </td>
                        <td>{ASSET_CATEGORY_LABELS[item.primaryCategory]}</td>
                        <td>{item.provenance}</td>
                        <td>
                          {item.aspectProfile}
                          {item.compatiblePresets.length > 0
                            ? ` (${item.compatiblePresets.join(", ")})`
                            : ""}
                        </td>
                        <td>
                          {item.renderUsageCount} render /{" "}
                          {item.draftSceneUsageCount} draft scene
                        </td>
                        <td>
                          <div className={styles.chipRow}>
                            <button
                              type="button"
                              className="text-button"
                              onClick={(e) =>
                                void inspectAssetLineage(
                                  item.id,
                                  e.currentTarget,
                                )
                              }
                            >
                              Lineage
                            </button>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => onFocusAsset(item.id)}
                            >
                              Focus
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(skip > 0 || overview.pagination.totalCount > PAGE_TAKE) && (
                <div className={styles.paginationRow}>
                  <button
                    ref={prevBtnRef}
                    type="button"
                    className="button"
                    disabled={skip === 0 || loading}
                    onClick={() => {
                      pendingFocusRef.current = "prev";
                      setSkip((s) => Math.max(0, s - PAGE_TAKE));
                    }}
                  >
                    Previous assets page
                  </button>
                  <span className="muted">
                    Showing {skip + 1}–{skip + overview.items.length} of{" "}
                    {overview.pagination.totalCount}
                  </span>
                  <button
                    ref={nextBtnRef}
                    type="button"
                    className="button"
                    disabled={!overview.pagination.hasMore || loading}
                    onClick={() => {
                      pendingFocusRef.current = "next";
                      setSkip((s) => s + PAGE_TAKE);
                    }}
                  >
                    Next assets page
                  </button>
                </div>
              )}
            </>
          )}

          {/* Selected Asset Usage & Version Lineage */}
          {(lineageLoading || lineageError || lineage) && (
            <div
              className={styles.lineagePanel}
              role="region"
              aria-label="Selected asset lineage"
              aria-busy={lineageLoading || undefined}
            >
              {lineageLoading && (
                <p className="muted" role="status">
                  Loading asset usage &amp; version lineage…
                </p>
              )}
              {lineageError && (
                <div className="alert error">
                  <span role="alert">{lineageError}</span>{" "}
                  {!lineageMissing && lineageAssetId && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={lineageLoading}
                      onClick={() => void inspectAssetLineage(lineageAssetId)}
                    >
                      Retry lineage
                    </button>
                  )}{" "}
                  <button
                    type="button"
                    className="text-button"
                    onClick={clearLineage}
                  >
                    Dismiss
                  </button>
                </div>
              )}
              {!lineageLoading && !lineageError && lineage && (
                <>
                  <div className="section-top">
                    <h3>Lineage: {lineage.asset.name}</h3>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        pendingFocusRef.current = "lineage-close";
                        clearLineage();
                      }}
                    >
                      Close lineage
                    </button>
                  </div>
                  <p className="muted">
                    Provenance: {lineage.asset.provenance} · Category:{" "}
                    {ASSET_CATEGORY_LABELS[lineage.asset.primaryCategory]} ·
                    Aspect: {lineage.asset.aspectProfile}
                  </p>
                  <div>
                    <strong>
                      Active draft scene references (
                      {lineage.usageTotals?.draftSceneTruncated
                        ? `showing ${lineage.draftSceneUsage.length} of ${lineage.usageTotals.draftSceneCount}`
                        : (lineage.usageTotals?.draftSceneCount ??
                          lineage.draftSceneUsage.length)}
                      ):
                    </strong>
                    {lineage.draftSceneUsage.length === 0 ? (
                      <p className="muted">
                        Not currently attached to any active draft scene.
                      </p>
                    ) : (
                      <ul>
                        {lineage.draftSceneUsage.map((d, idx) => (
                          <li key={`${d.contentId}:${d.sceneId}:${idx}`}>
                            {d.contentTitle} ({d.contentStatus}) — Scene{" "}
                            {d.sceneNumber} ({d.field})
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <strong>
                      Render jobs using this asset (
                      {lineage.usageTotals?.renderUsageTruncated
                        ? `showing ${lineage.renderUsage.length} of ${lineage.usageTotals.renderUsageCount}`
                        : (lineage.usageTotals?.renderUsageCount ??
                          lineage.renderUsage.length)}
                      ):
                    </strong>
                    {lineage.renderUsage.length === 0 ? (
                      <p className="muted">
                        No render jobs reference this asset yet.
                      </p>
                    ) : (
                      <ul>
                        {lineage.renderUsage.map((r) => (
                          <li key={r.renderId}>
                            {r.contentTitle} (rev {r.contentRevision}) —{" "}
                            {r.status}
                            {r.approved ? " · Approved" : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {lineage.generationProvenance.length > 0 && (
                    <div>
                      <strong>
                        AI generation provenance (
                        {lineage.usageTotals?.generationTruncated
                          ? `showing ${lineage.generationProvenance.length} of ${lineage.usageTotals.generationCount}`
                          : (lineage.usageTotals?.generationCount ??
                            lineage.generationProvenance.length)}
                        ):
                      </strong>
                      <ul>
                        {lineage.generationProvenance.map((g) => (
                          <li key={g.id}>
                            State {g.state} · Quoted $
                            {g.quotedCostUsd.toFixed(4)}
                            {g.actualCostUsd !== null
                              ? ` · Actual $${g.actualCostUsd.toFixed(4)}`
                              : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
