"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Download, Link2, RefreshCw, ShieldAlert } from "lucide-react";
import { accessDenied, readProtectedSnapshot } from "./protected-snapshot";
import { api, download } from "./api-client";
import {
  canReadInternalAnalytics,
  downloadCsvReport,
  formatDateRangeSummary,
  formatTimestamp,
  type AnalyticsCampaignItem,
} from "./analytics-helpers";
import {
  ATTRIBUTION_CRM_CONTRACT,
  ATTRIBUTION_READINESS_STATUSES,
  findForbiddenAttributionFields,
  serializeAttributionCsvReport,
  type AttributionReadinessStatus,
  type AttributionStageMetric,
} from "../../../packages/core/attribution";
import styles from "./attribution-panel.module.css";

type ReadinessFilter = "ALL" | AttributionReadinessStatus;

interface AttributionOverviewResponse {
  readOnly: boolean;
  organizationId: string;
  window: { startDate: string | null; endDate: string | null };
  filters: { campaignId: string | null; campaignName: string | null };
  availability: {
    availableStageCount: number;
    unavailableStageCount: number;
    totalStageCount: number;
    activeSocialConnections: number;
    externalAnalyticsConnected: false;
    externalCrmConnected: false;
    notice: string;
  };
  internalSummary: {
    contentCreated: number;
    approvedContent: number;
    succeededRenders: number;
    preparedIntents: number;
    confirmedPublications: number;
  };
  readinessSummary: {
    total: number;
    ready: number;
    partial: number;
    missingUtm: number;
    noDestinationUrl: number;
    confirmedPublications: number;
    rejectedUnsafeUrlCount: number;
    redactedItemCount: number;
  };
  coverage: {
    totalMatchingItems: number;
    scannedItems: number;
    truncated: boolean;
    scanLimit: number;
  };
  stages: AttributionStageMetric[];
  crmContract: typeof ATTRIBUTION_CRM_CONTRACT;
}

export interface AttributionItemRow {
  id: string;
  title: string;
  platform: string;
  format: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  createdAt: string;
  hasSucceededRender: boolean;
  confirmedPublicationCount: number;
  latestConfirmedAt: string | null;
  readinessStatus: AttributionReadinessStatus;
  detectedUrlCount: number;
  rejectedUnsafeUrlCount: number;
  hadSensitiveDataRedacted: boolean;
  sanitizedOrigins: string[];
  utmFieldsPresent: string[];
  missingUtmFields: string[];
  downstreamStagesAvailable: false;
  unavailableReason: string;
}

interface AttributionItemsResponse {
  readOnly: boolean;
  organizationId: string;
  window: { startDate: string | null; endDate: string | null };
  filters: {
    campaignId: string | null;
    campaignName: string | null;
    readiness: ReadinessFilter;
  };
  totalCount: number;
  take: number;
  nextCursor: string | null;
  coverage: {
    totalMatchingItems: number;
    scannedItems: number;
    truncated: boolean;
    scanLimit: number;
  };
  items: AttributionItemRow[];
}

interface UtmPreviewResponse {
  readOnly: boolean;
  contentId: string | null;
  contentTitle: string | null;
  campaignId: string | null;
  campaignName: string | null;
  url: string;
  sanitizedOrigin: string;
  utmFieldsApplied: string[];
  note: string;
}

const READINESS_LABELS: Record<ReadinessFilter, string> = {
  ALL: "All content",
  READY: "UTM ready",
  PARTIAL: "Partial UTM",
  MISSING_UTM: "Missing UTM",
  NO_DESTINATION_URL: "No URL",
};

const ATTRIBUTION_PAGE_TAKE = 15;

function buildAttributionQueryString(params: {
  startDate?: string;
  endDate?: string;
  campaignId?: string;
  readiness?: AttributionReadinessStatus;
  cursor?: string;
  take?: number;
}) {
  const qs = new URLSearchParams();
  if (params.startDate) qs.set("startDate", params.startDate);
  if (params.endDate) qs.set("endDate", params.endDate);
  if (params.campaignId) qs.set("campaignId", params.campaignId);
  if (params.readiness) qs.set("readiness", params.readiness);
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.take !== undefined) qs.set("take", String(params.take));
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

export default function AttributionPanel({
  base,
  role,
  startDate,
  endDate,
  campaignId,
  campaignOptions,
  externalAccessRevoked,
  refreshNonce,
  onAccessRevoked,
}: {
  base: string;
  role: string;
  startDate: string;
  endDate: string;
  campaignId: string;
  campaignOptions: AnalyticsCampaignItem[];
  externalAccessRevoked: boolean;
  refreshNonce: number;
  onAccessRevoked: (kind: "session" | "access") => void;
}) {
  const canRead = canReadInternalAnalytics(role) && !externalAccessRevoked;
  const [readinessFilter, setReadinessFilter] =
    useState<ReadinessFilter>("ALL");
  const [localCampaignId, setLocalCampaignId] = useState(campaignId);
  const [localReloadNonce, setLocalReloadNonce] = useState(0);

  const [snapshot, setSnapshot] = useState<{
    scopeKey: string;
    overview: AttributionOverviewResponse;
    itemsData: AttributionItemsResponse;
  } | null>(null);
  const [loading, setLoading] = useState(canRead);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [moreError, setMoreError] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const [showCrmContract, setShowCrmContract] = useState(false);

  // Interactive UTM link builder state
  const [destinationUrl, setDestinationUrl] = useState("");
  const [utmSource, setUtmSource] = useState("youtube");
  const [utmMedium, setUtmMedium] = useState("organic-social");
  const [utmCampaign, setUtmCampaign] = useState("");
  const [utmContent, setUtmContent] = useState("");
  const [utmTerm, setUtmTerm] = useState("");
  const [utmError, setUtmError] = useState("");
  const [utmBusy, setUtmBusy] = useState(false);
  const [utmPreview, setUtmPreview] = useState<{
    scopeKey: string;
    result: UtmPreviewResponse;
  } | null>(null);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  const exportSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const moreControllerRef = useRef<AbortController | null>(null);
  const exportControllerRef = useRef<AbortController | null>(null);
  const previewControllerRef = useRef<AbortController | null>(null);
  const previousBaseRef = useRef(base);

  const sectionHeadingId = useId();
  const readinessHeadingId = useId();
  const campaignSelectId = useId();
  const utmDestId = useId();
  const utmSourceId = useId();
  const utmMediumId = useId();
  const utmCampaignId = useId();
  const utmContentId = useId();
  const utmTermId = useId();
  const utmErrorId = useId();
  const utmBuilderHeadingId = useId();

  useEffect(() => {
    setLocalCampaignId(campaignId);
  }, [campaignId]);

  const activeCampaignId = localCampaignId;
  function checkReportScope(
    data: AttributionOverviewResponse | AttributionItemsResponse,
  ) {
    if (
      data?.readOnly !== true ||
      !data.organizationId ||
      base !== "/workspaces/" + data.organizationId ||
      data.window?.startDate !== (startDate || null) ||
      data.window?.endDate !== (endDate || null) ||
      data.filters?.campaignId !== (activeCampaignId || null)
    ) {
      throw new Error(
        "Attribution report does not match the selected workspace or filters.",
      );
    }
  }

  function checkOverview(data: AttributionOverviewResponse) {
    checkReportScope(data);
    const avail = data.availability;
    if (
      !avail ||
      avail.externalAnalyticsConnected !== false ||
      avail.externalCrmConnected !== false ||
      !Number.isSafeInteger(avail.activeSocialConnections) ||
      avail.activeSocialConnections < 0 ||
      typeof avail.notice !== "string" ||
      avail.notice.trim().length === 0 ||
      !Number.isSafeInteger(avail.availableStageCount) ||
      !Number.isSafeInteger(avail.unavailableStageCount) ||
      !Number.isSafeInteger(avail.totalStageCount) ||
      avail.availableStageCount < 0 ||
      avail.unavailableStageCount < 0 ||
      avail.availableStageCount + avail.unavailableStageCount !==
        avail.totalStageCount
    ) {
      throw new Error(
        "Attribution availability summary is invalid or contradicted external connector state.",
      );
    }
  }

  function checkItems(data: AttributionItemsResponse, take: number) {
    checkReportScope(data);
    if (
      data.filters.readiness !== readinessFilter ||
      data.take !== take ||
      !Array.isArray(data.items) ||
      data.items.length > take ||
      !Number.isSafeInteger(data.totalCount) ||
      data.totalCount < data.items.length ||
      data.items.some(
        (row) =>
          !row?.id ||
          (activeCampaignId && row.campaignId !== activeCampaignId) ||
          (readinessFilter !== "ALL" &&
            row.readinessStatus !== readinessFilter),
      )
    ) {
      throw new Error(
        "Attribution rows do not match the requested page or filters.",
      );
    }
  }

  const activeScopeKey = JSON.stringify([
    base,
    role,
    startDate,
    endDate,
    activeCampaignId,
    readinessFilter,
    refreshNonce,
    localReloadNonce,
  ]);
  const activeScopeRef = useRef(activeScopeKey);
  activeScopeRef.current = activeScopeKey;

  const cancelAllInFlight = useCallback(() => {
    seqRef.current += 1;
    exportSeqRef.current += 1;
    previewSeqRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    previewControllerRef.current?.abort();
    previewControllerRef.current = null;
    if (mountedRef.current) {
      setLoadingMore(false);
      setExportBusy(false);
      setUtmBusy(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAllInFlight();
    };
  }, [cancelAllInFlight]);

  useEffect(() => {
    const baseChanged = previousBaseRef.current !== base;
    previousBaseRef.current = base;
    cancelAllInFlight();
    setSnapshot(null);
    setError("");
    setMoreError("");
    setExportError("");
    setUtmPreview(null);
    setUtmError("");
    if (baseChanged) {
      setLocalCampaignId("");
      setReadinessFilter("ALL");
      setDestinationUrl("");
      setUtmCampaign("");
      setUtmContent("");
      setUtmTerm("");
    }
  }, [base, cancelAllInFlight, role]);

  const handlePermissionLoss = useCallback(
    (status?: number) => {
      cancelAllInFlight();
      if (!mountedRef.current) return;
      setSnapshot(null);
      setUtmPreview(null);
      setLoading(false);
      setError("");
      setMoreError("");
      setExportError("");
      onAccessRevoked(status === 401 ? "session" : "access");
    },
    [cancelAllInFlight, onAccessRevoked],
  );

  const loadAttribution = useCallback(async () => {
    if (!canRead) {
      cancelAllInFlight();
      setLoading(false);
      setSnapshot(null);
      return;
    }

    const requestSeq = ++seqRef.current;
    const expectedScope = activeScopeKey;
    controllerRef.current?.abort();
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setLoadingMore(false);
    setError("");
    setMoreError("");

    const overviewQuery = buildAttributionQueryString({
      startDate,
      endDate,
      campaignId: activeCampaignId || undefined,
    });
    const itemsQuery = buildAttributionQueryString({
      startDate,
      endDate,
      campaignId: activeCampaignId || undefined,
      readiness: readinessFilter === "ALL" ? undefined : readinessFilter,
      take: ATTRIBUTION_PAGE_TAKE,
    });

    try {
      const [overviewRes, itemsRes] = await readProtectedSnapshot([
        api(
          `${base}/analytics/attribution/overview${overviewQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
        api(
          `${base}/analytics/attribution/items${itemsQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ]);

      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        requestSeq !== seqRef.current ||
        activeScopeRef.current !== expectedScope
      ) {
        return;
      }

      checkOverview(overviewRes);
      checkItems(itemsRes, ATTRIBUTION_PAGE_TAKE);
      setSnapshot({
        scopeKey: expectedScope,
        overview: overviewRes as AttributionOverviewResponse,
        itemsData: itemsRes as AttributionItemsResponse,
      });
    } catch (err) {
      if (
        !mountedRef.current ||
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        requestSeq !== seqRef.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (accessDenied(err)) {
        handlePermissionLoss(status);
        return;
      }
      setError(
        (err as Error).message || "Unable to load attribution pipeline.",
      );
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      if (mountedRef.current && requestSeq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [
    activeCampaignId,
    activeScopeKey,
    base,
    canRead,
    cancelAllInFlight,
    endDate,
    handlePermissionLoss,
    readinessFilter,
    startDate,
  ]);

  useEffect(() => {
    void loadAttribution();
    return () => {
      cancelAllInFlight();
    };
  }, [cancelAllInFlight, loadAttribution]);

  const currentOverview =
    canRead && snapshot?.scopeKey === activeScopeKey ? snapshot.overview : null;
  const currentItems =
    canRead && snapshot?.scopeKey === activeScopeKey
      ? snapshot.itemsData
      : null;

  async function handleLoadMore() {
    if (!canRead || !currentItems?.nextCursor || loading || loadingMore) return;
    const expectedScope = activeScopeKey;
    const requestSeq = seqRef.current;
    moreControllerRef.current?.abort();
    const controller = new AbortController();
    moreControllerRef.current = controller;
    setLoadingMore(true);
    setMoreError("");

    const query = buildAttributionQueryString({
      startDate,
      endDate,
      campaignId: activeCampaignId || undefined,
      readiness: readinessFilter === "ALL" ? undefined : readinessFilter,
      cursor: currentItems.nextCursor,
      take: ATTRIBUTION_PAGE_TAKE,
    });

    try {
      const next = (await api(
        `${base}/analytics/attribution/items${query}`,
        "GET",
        undefined,
        controller.signal,
      )) as AttributionItemsResponse;

      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        requestSeq !== seqRef.current ||
        activeScopeRef.current !== expectedScope
      ) {
        return;
      }

      checkItems(next, ATTRIBUTION_PAGE_TAKE);
      setSnapshot((prev) => {
        if (!prev || prev.scopeKey !== expectedScope) return prev;
        const existingIds = new Set(prev.itemsData.items.map((r) => r.id));
        const appended = next.items.filter((r) => !existingIds.has(r.id));
        return {
          ...prev,
          itemsData: {
            ...next,
            items: [...prev.itemsData.items, ...appended],
          },
        };
      });
    } catch (err) {
      if (
        !mountedRef.current ||
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        requestSeq !== seqRef.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (accessDenied(err)) {
        handlePermissionLoss(status);
        return;
      }
      setMoreError(
        (err as Error).message || "Unable to load more attribution rows.",
      );
    } finally {
      if (moreControllerRef.current === controller) {
        moreControllerRef.current = null;
      }
      if (mountedRef.current) {
        setLoadingMore(false);
      }
    }
  }

  async function handleExport(format: "csv" | "json") {
    if (!canRead || !currentOverview || exportBusy) return;
    const expectedScope = activeScopeKey;
    const exportSeq = ++exportSeqRef.current;
    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;

    setExportBusy(true);
    setExportError("");

    const overviewQuery = buildAttributionQueryString({
      startDate,
      endDate,
      campaignId: activeCampaignId || undefined,
    });
    const itemsQuery = buildAttributionQueryString({
      startDate,
      endDate,
      campaignId: activeCampaignId || undefined,
      readiness: readinessFilter === "ALL" ? undefined : readinessFilter,
      take: 100,
    });

    try {
      const [freshOverview, freshItems] = (await readProtectedSnapshot([
        api(
          `${base}/analytics/attribution/overview${overviewQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
        api(
          `${base}/analytics/attribution/items${itemsQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
      ])) as [AttributionOverviewResponse, AttributionItemsResponse];

      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        exportSeq !== exportSeqRef.current ||
        activeScopeRef.current !== expectedScope ||
        externalAccessRevoked
      ) {
        return;
      }

      checkOverview(freshOverview);
      checkItems(freshItems, 100);
      const generatedAt = new Date().toISOString();
      const reportPayload = {
        readOnly: true,
        scope: activeCampaignId
          ? `workspace-attribution:${activeCampaignId}`
          : "workspace-attribution",
        generatedAt,
        role,
        window: freshOverview.window,
        campaignFilter: {
          id: freshOverview.filters.campaignId,
          name: freshOverview.filters.campaignName,
        },
        readinessFilter,
        availability: freshOverview.availability,
        internalSummary: freshOverview.internalSummary,
        coverage: freshOverview.coverage,
        stages: freshOverview.stages,
        readinessSummary: freshOverview.readinessSummary,
        crmContract: freshOverview.crmContract,
        items: {
          loadedCount: freshItems.items.length,
          totalCount: freshItems.totalCount,
          nextCursor: freshItems.nextCursor,
          rows: freshItems.items,
        },
      };

      const leaked = findForbiddenAttributionFields(reportPayload);
      if (leaked.length > 0) {
        throw new Error(
          `Blocked export containing sensitive fields: ${leaked.join(", ")}`,
        );
      }

      if (format === "json") {
        download("workspace-attribution-report.json", reportPayload);
      } else {
        const csv = serializeAttributionCsvReport(reportPayload);
        downloadCsvReport("workspace-attribution-report.csv", csv);
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        exportSeq !== exportSeqRef.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (accessDenied(err)) {
        handlePermissionLoss(status);
        return;
      }
      setExportError(
        (err as Error).message || "Unable to export attribution report.",
      );
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
      }
      if (mountedRef.current && exportSeq === exportSeqRef.current) {
        setExportBusy(false);
      }
    }
  }

  async function handleBuildUtmPreview(e: React.FormEvent) {
    e.preventDefault();
    if (!canRead || utmBusy) return;
    const expectedScope = activeScopeKey;
    const previewSeq = ++previewSeqRef.current;
    previewControllerRef.current?.abort();
    const controller = new AbortController();
    previewControllerRef.current = controller;

    setUtmBusy(true);
    setUtmError("");

    try {
      const result = (await api(
        `${base}/analytics/attribution/utm-preview`,
        "POST",
        {
          destinationUrl: destinationUrl.trim(),
          utmSource: utmSource.trim(),
          utmMedium: utmMedium.trim(),
          utmCampaign: utmCampaign.trim(),
          utmContent: utmContent.trim(),
          ...(utmTerm.trim() ? { utmTerm: utmTerm.trim() } : {}),
          ...(activeCampaignId ? { campaignId: activeCampaignId } : {}),
        },
        controller.signal,
      )) as UtmPreviewResponse;

      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        previewSeq !== previewSeqRef.current ||
        activeScopeRef.current !== expectedScope
      ) {
        return;
      }

      setUtmPreview({ scopeKey: expectedScope, result });
    } catch (err) {
      if (
        !mountedRef.current ||
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        previewSeq !== previewSeqRef.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (accessDenied(err)) {
        handlePermissionLoss(status);
        return;
      }
      setUtmPreview(null);
      setUtmError((err as Error).message || "Unable to generate tracked URL.");
    } finally {
      if (previewControllerRef.current === controller) {
        previewControllerRef.current = null;
      }
      if (mountedRef.current && previewSeq === previewSeqRef.current) {
        setUtmBusy(false);
      }
    }
  }

  if (!canRead) {
    return null;
  }

  const activePreview =
    utmPreview?.scopeKey === activeScopeKey ? utmPreview.result : null;

  return (
    <section
      className={`panel ${styles.attributionSection}`}
      aria-labelledby={sectionHeadingId}
    >
      <div className={styles.attributionHeader}>
        <div className={styles.attributionHeaderMeta}>
          <div className="analytics-section-head">
            <h2 id={sectionHeadingId}>Attribution pipeline & readiness</h2>
            {currentOverview && (
              <span className="pill">
                {currentOverview.availability.availableStageCount} of{" "}
                {currentOverview.availability.totalStageCount} stages available
              </span>
            )}
          </div>
          <p className={styles.attributionSubtitle}>
            Tracks verified internal content output and prepares UTM destination
            links across {formatDateRangeSummary(startDate, endDate)}.
            Downstream traffic and CRM stages stay unavailable until connected.
          </p>
        </div>

        <div className={styles.attributionActions}>
          <label htmlFor={campaignSelectId} className={styles.utmFormField}>
            <span>Attribution campaign</span>
            <select
              id={campaignSelectId}
              value={activeCampaignId}
              onChange={(e) => setLocalCampaignId(e.target.value)}
            >
              <option value="">All workspace campaigns</option>
              {campaignOptions.map((camp) => (
                <option key={camp.id} value={camp.id}>
                  {camp.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button"
            disabled={loading}
            onClick={() => setLocalReloadNonce((n) => n + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Refresh attribution
          </button>
          <button
            type="button"
            className="button"
            disabled={!currentOverview || loading || exportBusy}
            onClick={() => void handleExport("json")}
          >
            <Download size={15} aria-hidden="true" />
            Export attribution JSON
          </button>
          <button
            type="button"
            className="button"
            disabled={!currentOverview || loading || exportBusy}
            onClick={() => void handleExport("csv")}
          >
            <Download size={15} aria-hidden="true" />
            Export attribution CSV
          </button>
        </div>
      </div>

      {exportError && (
        <div className="alert error analytics-error-banner" role="alert">
          <span>{exportError}</span>
        </div>
      )}

      {error && (
        <div className="alert error analytics-error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="button"
            onClick={() => void loadAttribution()}
          >
            Retry attribution
          </button>
        </div>
      )}

      {loading && !currentOverview ? (
        <p className="muted" role="status">
          Loading attribution funnel and link readiness…
        </p>
      ) : (
        currentOverview && (
          <>
            <div className={styles.availabilityBanner} role="status">
              <ShieldAlert size={15} aria-hidden="true" />{" "}
              <strong>No unverified attribution claims:</strong>{" "}
              {currentOverview.availability.notice}{" "}
              <span>
                Linked social channels (non-revoked, all-time workspace count):{" "}
                {currentOverview.availability.activeSocialConnections} —
                readiness, sync, views, conversions, and revenue remain
                unverified/unavailable.
              </span>
            </div>

            {currentOverview.coverage.truncated && (
              <div className={styles.availabilityBanner} role="status">
                <strong>Bounded readiness scan disclosure:</strong> Audited{" "}
                {currentOverview.coverage.scannedItems} of{" "}
                {currentOverview.coverage.totalMatchingItems} content items in
                scope (scan cap {currentOverview.coverage.scanLimit}).
              </div>
            )}

            <ol
              className={styles.stageGrid}
              aria-label="Eight-stage marketing attribution funnel"
            >
              {currentOverview.stages.map((stage) => (
                <li
                  key={stage.id}
                  className={`${styles.stageCard} ${
                    stage.available
                      ? styles.stageCardAvailable
                      : styles.stageCardUnavailable
                  }`}
                >
                  <div className={styles.stageHeader}>
                    <span className={styles.stageOrder}>
                      Stage {stage.order}
                    </span>
                    <span className="pill">
                      {stage.available ? "Internal data" : "Unavailable"}
                    </span>
                  </div>
                  <h3 className={styles.stageTitle}>{stage.label}</h3>
                  <div className={styles.stageValue}>
                    {stage.available && stage.value !== null
                      ? `${stage.value}`
                      : "Unavailable"}
                  </div>
                  {stage.secondaryLabel && stage.secondaryValue !== null && (
                    <div className={styles.stageNote}>
                      {stage.secondaryLabel}: {stage.secondaryValue}
                    </div>
                  )}
                  <p className={styles.stageNote}>{stage.note}</p>
                </li>
              ))}
            </ol>

            <div className={styles.readinessSummaryGrid}>
              <div className={styles.readinessStat}>
                <span className={styles.readinessStatLabel}>UTM ready</span>
                <strong className={styles.readinessStatValue}>
                  {currentOverview.readinessSummary.ready}
                </strong>
              </div>
              <div className={styles.readinessStat}>
                <span className={styles.readinessStatLabel}>Partial UTM</span>
                <strong className={styles.readinessStatValue}>
                  {currentOverview.readinessSummary.partial}
                </strong>
              </div>
              <div className={styles.readinessStat}>
                <span className={styles.readinessStatLabel}>Missing UTM</span>
                <strong className={styles.readinessStatValue}>
                  {currentOverview.readinessSummary.missingUtm}
                </strong>
              </div>
              <div className={styles.readinessStat}>
                <span className={styles.readinessStatLabel}>
                  No destination URL
                </span>
                <strong className={styles.readinessStatValue}>
                  {currentOverview.readinessSummary.noDestinationUrl}
                </strong>
              </div>
              <div className={styles.readinessStat}>
                <span className={styles.readinessStatLabel}>
                  Unsafe URLs excluded
                </span>
                <strong className={styles.readinessStatValue}>
                  {currentOverview.readinessSummary.rejectedUnsafeUrlCount}
                </strong>
              </div>
            </div>

            <div className={styles.readinessBar}>
              <h3 id={readinessHeadingId}>Content destination readiness</h3>
              <div
                className="filter-tabs"
                role="group"
                aria-label="Filter attribution content by UTM readiness"
              >
                {(
                  [
                    "ALL",
                    ...ATTRIBUTION_READINESS_STATUSES,
                  ] as ReadinessFilter[]
                ).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={readinessFilter === key ? "selected" : undefined}
                    aria-pressed={readinessFilter === key}
                    onClick={() => setReadinessFilter(key)}
                  >
                    {READINESS_LABELS[key]}
                  </button>
                ))}
              </div>
            </div>

            {currentItems && currentItems.items.length > 0 ? (
              <>
                <div className={styles.tableWrap}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Content</th>
                        <th scope="col">Campaign</th>
                        <th scope="col">Confirmed posts</th>
                        <th scope="col">UTM readiness</th>
                        <th scope="col">Safe origins</th>
                        <th scope="col">Downstream stages</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentItems.items.map((item) => (
                        <tr key={item.id}>
                          <td className={styles.wrapCell}>
                            <strong>{item.title}</strong>
                            <div className="muted">
                              {item.platform} · {item.status.toLowerCase()}
                            </div>
                          </td>
                          <td>{item.campaignName ?? "—"}</td>
                          <td>
                            {item.confirmedPublicationCount}
                            {item.latestConfirmedAt && (
                              <div className="muted">
                                {formatTimestamp(item.latestConfirmedAt)}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className="pill">
                              {READINESS_LABELS[item.readinessStatus]}
                            </span>
                            {item.missingUtmFields.length > 0 && (
                              <div className="muted">
                                Missing: {item.missingUtmFields.join(", ")}
                              </div>
                            )}
                            {item.hadSensitiveDataRedacted && (
                              <div className="muted">
                                Sensitive query/handle redacted
                              </div>
                            )}
                          </td>
                          <td className={styles.wrapCell}>
                            {item.sanitizedOrigins.length > 0
                              ? item.sanitizedOrigins.join(", ")
                              : "None"}
                          </td>
                          <td>Unavailable (no web/CRM tracker)</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {moreError && (
                  <div
                    className="alert error analytics-error-banner"
                    role="alert"
                  >
                    <span>{moreError}</span>
                    <button
                      type="button"
                      className="button"
                      disabled={loadingMore}
                      onClick={() => void handleLoadMore()}
                    >
                      Retry attribution load more
                    </button>
                  </div>
                )}

                <p className="muted">
                  Showing {currentItems.items.length} of{" "}
                  {currentItems.totalCount} matching content items.
                </p>

                {currentItems.nextCursor && (
                  <div>
                    <button
                      type="button"
                      className="button"
                      disabled={loadingMore || loading}
                      onClick={() => void handleLoadMore()}
                    >
                      {loadingMore
                        ? "Loading more attribution rows…"
                        : "Load more attribution rows"}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="muted">
                No workspace content items match this attribution filter and
                window.
              </p>
            )}

            <form
              className="panel"
              onSubmit={(e) => void handleBuildUtmPreview(e)}
              aria-labelledby={utmBuilderHeadingId}
            >
              <div className="analytics-section-head">
                <h3 id={utmBuilderHeadingId}>
                  <Link2 size={15} aria-hidden="true" /> Tracked UTM link
                  builder
                </h3>
                <button
                  type="button"
                  className="button"
                  aria-expanded={showCrmContract}
                  onClick={() => setShowCrmContract((v) => !v)}
                >
                  {showCrmContract ? "Hide CRM contract" : "Show CRM contract"}
                </button>
              </div>
              <p className={styles.attributionSubtitle}>
                Validates public HTTPS destination URLs and attaches canonical
                UTM parameters for future click and CRM linkage. Localhost,
                private hosts, credentials, and PII query params are rejected.
              </p>

              <div className={styles.utmFormGrid}>
                <label htmlFor={utmDestId} className={styles.utmFormField}>
                  <span>Destination HTTPS URL</span>
                  <input
                    id={utmDestId}
                    type="url"
                    required
                    placeholder="https://example.com/offer"
                    value={destinationUrl}
                    aria-invalid={Boolean(utmError)}
                    aria-describedby={utmError ? utmErrorId : undefined}
                    onChange={(e) => setDestinationUrl(e.target.value)}
                  />
                </label>
                <label htmlFor={utmSourceId} className={styles.utmFormField}>
                  <span>utm_source</span>
                  <input
                    id={utmSourceId}
                    type="text"
                    required
                    value={utmSource}
                    onChange={(e) => setUtmSource(e.target.value)}
                  />
                </label>
                <label htmlFor={utmMediumId} className={styles.utmFormField}>
                  <span>utm_medium</span>
                  <input
                    id={utmMediumId}
                    type="text"
                    required
                    value={utmMedium}
                    onChange={(e) => setUtmMedium(e.target.value)}
                  />
                </label>
                <label htmlFor={utmCampaignId} className={styles.utmFormField}>
                  <span>utm_campaign</span>
                  <input
                    id={utmCampaignId}
                    type="text"
                    required
                    placeholder="launch-q1"
                    value={utmCampaign}
                    onChange={(e) => setUtmCampaign(e.target.value)}
                  />
                </label>
                <label htmlFor={utmContentId} className={styles.utmFormField}>
                  <span>utm_content (content/post key)</span>
                  <input
                    id={utmContentId}
                    type="text"
                    required
                    placeholder="hook-a"
                    value={utmContent}
                    onChange={(e) => setUtmContent(e.target.value)}
                  />
                </label>
                <label htmlFor={utmTermId} className={styles.utmFormField}>
                  <span>utm_term (optional)</span>
                  <input
                    id={utmTermId}
                    type="text"
                    value={utmTerm}
                    onChange={(e) => setUtmTerm(e.target.value)}
                  />
                </label>
              </div>

              <div className="button-row" style={{ marginTop: "10px" }}>
                <button
                  type="submit"
                  className="button primary"
                  disabled={utmBusy}
                >
                  {utmBusy ? "Validating URL…" : "Build tracked UTM URL"}
                </button>
              </div>

              {utmError && (
                <div
                  id={utmErrorId}
                  className="alert error"
                  role="alert"
                  style={{ marginTop: "10px" }}
                >
                  {utmError}
                </div>
              )}

              {activePreview && (
                <div className={styles.previewResult} role="status">
                  <strong>Tracked URL preview:</strong>
                  <code className={styles.previewUrl}>{activePreview.url}</code>
                  <span className="muted">{activePreview.note}</span>
                </div>
              )}
            </form>

            {showCrmContract && (
              <div className={styles.crmContractGrid}>
                <div className={styles.crmContractCard}>
                  <strong>CRM contract version</strong>
                  <p>{currentOverview.crmContract.version}</p>
                  <p>Status: {currentOverview.crmContract.status}</p>
                  <p>
                    Providers:{" "}
                    {currentOverview.crmContract.supportedProviders.join(", ")}
                  </p>
                </div>
                <div className={styles.crmContractCard}>
                  <strong>Causal & financial invariants</strong>
                  <p>
                    {currentOverview.crmContract.invariants.causalTimestampRule}
                  </p>
                  <p>
                    {
                      currentOverview.crmContract.invariants
                        .billingSeparationRule
                    }
                  </p>
                </div>
                <div className={styles.crmContractCard}>
                  <strong>Privacy & idempotency</strong>
                  <p>
                    Key: {currentOverview.crmContract.invariants.idempotencyKey}
                  </p>
                  <p>
                    {currentOverview.crmContract.invariants.piiExclusionPolicy}
                  </p>
                </div>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
