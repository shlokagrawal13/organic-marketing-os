"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Download,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { api } from "./api-client";
import {
  AUDIT_PAGE_TAKE,
  buildAuditExportExpectation,
  buildAuditExportQuery,
  buildAuditQuery,
  buildAuditScopeKey,
  buildGovernanceScopeKey,
  canExportAuditLogs,
  formatAuditDetailSummary,
  formatBytesHuman,
  mergeAuditPages,
  parseNdjsonDownloadFilename,
  validateGovernanceDateRange,
  validateLegalHoldEnableInput,
  validateLegalHoldReleaseInput,
  type AssetReconcileExecutedResponse,
  type AssetReconcilePreviewResponse,
  type AuditFilterState,
  type AuditLogPageResponse,
  type LegalHoldStatusResponse,
  type RetentionPruneExecutedResponse,
  type RetentionPrunePreviewResponse,
} from "./operations-governance-helpers";
import {
  triggerVerifiedBlobDownload,
  verifyAuditExportResponse,
} from "./ndjson-export-verifier";
import { RetentionReviewPanel } from "./retention-review-panel";
import styles from "./operations-governance.module.css";

interface ScopedState<T> {
  scopeKey: string;
  data: T;
}

const EMPTY_AUDIT_FILTERS: AuditFilterState = {
  action: "",
  startDate: "",
  endDate: "",
};

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function getHttpStatus(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "status" in err) {
    const status = (err as { status?: unknown }).status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

export function OperationsGovernancePanel({
  base,
  onDenied,
  onMutated,
}: {
  base: string;
  onDenied: () => void;
  onMutated?: () => void | Promise<void>;
}) {
  const request = useCallback(
    async (...args: Parameters<typeof api>) => {
      try {
        const value = await api(...args);
        if (
          !value?.organizationId ||
          "/workspaces/" + value.organizationId !== base ||
          (value.items &&
            (!Array.isArray(value.items) ||
              value.items.some(
                (row: AuditLogPageResponse["items"][number]) =>
                  row.organizationId !== value.organizationId,
              )))
        ) {
          throw new Error(
            "Unexpected workspace response. Reload workspace health.",
          );
        }
        return value;
      } catch (err) {
        if (getHttpStatus(err) === 401 || getHttpStatus(err) === 403)
          onDenied();
        throw err;
      }
    },
    [base, onDenied],
  );

  const holdHeadingId = useId();
  const retentionHeadingId = useId();
  const reconcileHeadingId = useId();
  const auditHeadingId = useId();
  const holdReasonInputId = useId();
  const holdCaseInputId = useId();
  const holdReleaseInputId = useId();
  const holdFormErrorId = useId();
  const auditActionInputId = useId();
  const auditStartInputId = useId();
  const auditEndInputId = useId();
  const auditDateErrorId = useId();

  const currentGovScopeKey = buildGovernanceScopeKey(base);
  const govScopeRef = useRef(currentGovScopeKey);
  govScopeRef.current = currentGovScopeKey;

  const [holdState, setHoldState] =
    useState<ScopedState<LegalHoldStatusResponse> | null>(null);
  const [loadingHold, setLoadingHold] = useState(false);
  const [holdLoadError, setHoldLoadError] = useState("");
  const [holdFormError, setHoldFormError] = useState("");
  const [holdBanner, setHoldBanner] = useState("");
  const [submittingHold, setSubmittingHold] = useState(false);
  const [reason, setReason] = useState("");
  const [caseReference, setCaseReference] = useState("");
  const [releaseReason, setReleaseReason] = useState("");

  const [retentionPreview, setRetentionPreview] =
    useState<ScopedState<RetentionPrunePreviewResponse> | null>(null);
  const [retentionResult, setRetentionResult] =
    useState<ScopedState<RetentionPruneExecutedResponse> | null>(null);
  const [confirmRetentionPrune, setConfirmRetentionPrune] = useState(false);
  const [busyRetention, setBusyRetention] = useState(false);
  const [retentionError, setRetentionError] = useState("");

  const [reconcilePreview, setReconcilePreview] =
    useState<ScopedState<AssetReconcilePreviewResponse> | null>(null);
  const [reconcileResult, setReconcileResult] =
    useState<ScopedState<AssetReconcileExecutedResponse> | null>(null);
  const [confirmAssetReconcile, setConfirmAssetReconcile] = useState(false);
  const [busyReconcile, setBusyReconcile] = useState(false);
  const [reconcileError, setReconcileError] = useState("");

  const [draftFilters, setDraftFilters] =
    useState<AuditFilterState>(EMPTY_AUDIT_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<AuditFilterState>(EMPTY_AUDIT_FILTERS);
  const [auditDateError, setAuditDateError] = useState("");
  const [auditState, setAuditState] =
    useState<ScopedState<AuditLogPageResponse> | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [loadingMoreAudit, setLoadingMoreAudit] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [auditMoreError, setAuditMoreError] = useState("");
  const [auditExportError, setAuditExportError] = useState("");
  const [exportingAudit, setExportingAudit] = useState(false);
  const [auditBanner, setAuditBanner] = useState("");
  const [reviewRefreshKey, setReviewRefreshKey] = useState(0);

  const currentAuditScopeKey = buildAuditScopeKey({
    base,
    action: appliedFilters.action,
    startDate: appliedFilters.startDate,
    endDate: appliedFilters.endDate,
  });
  const pendingFilters =
    buildAuditScopeKey({ base, ...draftFilters }) !== currentAuditScopeKey;
  const pendingFiltersRef = useRef(pendingFilters);
  pendingFiltersRef.current = pendingFilters;
  const auditScopeRef = useRef(currentAuditScopeKey);
  auditScopeRef.current = currentAuditScopeKey;

  const holdControllerRef = useRef<AbortController | null>(null);
  const holdGenerationRef = useRef(0);
  const auditControllerRef = useRef<AbortController | null>(null);
  const auditMoreControllerRef = useRef<AbortController | null>(null);
  const auditGenerationRef = useRef(0);
  const exportControllerRef = useRef<AbortController | null>(null);

  const loadLegalHold = useCallback(async () => {
    holdControllerRef.current?.abort();
    const controller = new AbortController();
    holdControllerRef.current = controller;
    const generation = ++holdGenerationRef.current;
    const requestedScopeKey = buildGovernanceScopeKey(base);

    setHoldState(null);
    setReleaseReason("");
    setRetentionPreview(null);
    setReconcilePreview(null);
    setLoadingHold(true);
    setHoldLoadError("");
    try {
      const response = (await request(
        `${base}/operations/legal-hold`,
        "GET",
        undefined,
        controller.signal,
      )) as LegalHoldStatusResponse;
      if (
        controller.signal.aborted ||
        generation !== holdGenerationRef.current ||
        requestedScopeKey !== govScopeRef.current
      ) {
        return;
      }
      if (
        typeof response.active !== "boolean" ||
        response.active !== Boolean(response.hold?.id)
      )
        throw new Error("Invalid legal hold status.");
      setHoldState({ scopeKey: requestedScopeKey, data: response });
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        generation !== holdGenerationRef.current ||
        requestedScopeKey !== govScopeRef.current
      ) {
        return;
      }
      setHoldLoadError(
        (err as Error).message || "Unable to load legal hold status.",
      );
    } finally {
      if (holdControllerRef.current === controller) {
        holdControllerRef.current = null;
        setLoadingHold(false);
      }
    }
  }, [base, request]);

  const loadAuditLogs = useCallback(async () => {
    auditControllerRef.current?.abort();
    auditMoreControllerRef.current?.abort();
    auditMoreControllerRef.current = null;

    const controller = new AbortController();
    auditControllerRef.current = controller;
    const generation = ++auditGenerationRef.current;
    const requestedAuditScopeKey = buildAuditScopeKey({
      base,
      action: appliedFilters.action,
      startDate: appliedFilters.startDate,
      endDate: appliedFilters.endDate,
    });

    setLoadingMoreAudit(false);
    setLoadingAudit(true);
    setAuditError("");
    setAuditMoreError("");
    setAuditExportError("");

    try {
      const query = buildAuditQuery({
        action: appliedFilters.action,
        startDate: appliedFilters.startDate,
        endDate: appliedFilters.endDate,
        take: AUDIT_PAGE_TAKE,
      });
      const page = (await request(
        `${base}/operations/audit${query}`,
        "GET",
        undefined,
        controller.signal,
      )) as AuditLogPageResponse;
      if (
        controller.signal.aborted ||
        generation !== auditGenerationRef.current ||
        requestedAuditScopeKey !== auditScopeRef.current
      ) {
        return;
      }
      setAuditState({ scopeKey: requestedAuditScopeKey, data: page });
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        generation !== auditGenerationRef.current ||
        requestedAuditScopeKey !== auditScopeRef.current
      ) {
        return;
      }
      setAuditError(
        (err as Error).message || "Unable to load workspace audit logs.",
      );
    } finally {
      if (auditControllerRef.current === controller) {
        auditControllerRef.current = null;
        setLoadingAudit(false);
      }
    }
  }, [
    base,
    request,
    appliedFilters.action,
    appliedFilters.startDate,
    appliedFilters.endDate,
  ]);

  useEffect(() => {
    setHoldState(null);
    setHoldLoadError("");
    setHoldFormError("");
    setHoldBanner("");
    setReason("");
    setCaseReference("");
    setReleaseReason("");
    setRetentionPreview(null);
    setRetentionResult(null);
    setConfirmRetentionPrune(false);
    setRetentionError("");
    setReconcilePreview(null);
    setReconcileResult(null);
    setConfirmAssetReconcile(false);
    setReconcileError("");
    setDraftFilters(EMPTY_AUDIT_FILTERS);
    setAppliedFilters(EMPTY_AUDIT_FILTERS);
    setAuditDateError("");
    setAuditState(null);
    setAuditError("");
    setAuditMoreError("");
    setAuditExportError("");
    setAuditBanner("");
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    setExportingAudit(false);
    void loadLegalHold();
  }, [base, loadLegalHold]);

  useEffect(() => {
    void loadAuditLogs();
  }, [loadAuditLogs]);

  useEffect(() => {
    return () => {
      holdControllerRef.current?.abort();
      auditControllerRef.current?.abort();
      auditMoreControllerRef.current?.abort();
      exportControllerRef.current?.abort();
    };
  }, []);

  const activeHold =
    holdState && holdState.scopeKey === currentGovScopeKey
      ? holdState.data
      : null;
  const holdActive = activeHold?.active === true;

  const activeRetentionPreview =
    retentionPreview && retentionPreview.scopeKey === currentGovScopeKey
      ? retentionPreview.data
      : null;
  const activeRetentionResult =
    retentionResult && retentionResult.scopeKey === currentGovScopeKey
      ? retentionResult.data
      : null;

  const activeReconcilePreview =
    reconcilePreview && reconcilePreview.scopeKey === currentGovScopeKey
      ? reconcilePreview.data
      : null;
  const activeReconcileResult =
    reconcileResult && reconcileResult.scopeKey === currentGovScopeKey
      ? reconcileResult.data
      : null;

  const activeAudit =
    auditState && auditState.scopeKey === currentAuditScopeKey
      ? auditState.data
      : null;

  async function handleEnableLegalHold(e: React.FormEvent) {
    e.preventDefault();
    const validation = validateLegalHoldEnableInput({
      reason,
      caseReference,
    });
    if (validation) {
      setHoldFormError(validation);
      return;
    }

    const requestScopeKey = currentGovScopeKey;
    setHoldFormError("");
    setHoldBanner("");
    setSubmittingHold(true);
    try {
      const payload: { reason: string; caseReference?: string } = {
        reason: reason.trim(),
      };
      if (caseReference.trim()) {
        payload.caseReference = caseReference.trim();
      }
      const res = (await request(
        `${base}/operations/legal-hold`,
        "POST",
        payload,
      )) as LegalHoldStatusResponse;
      if (requestScopeKey !== govScopeRef.current) return;
      setHoldState({ scopeKey: requestScopeKey, data: res });
      setReason("");
      setCaseReference("");
      setRetentionPreview(null);
      setReconcilePreview(null);
      setConfirmRetentionPrune(false);
      setConfirmAssetReconcile(false);
      setHoldBanner(
        "Legal hold enabled. Retention pruning and orphaned-asset deletion are now frozen.",
      );
      setReviewRefreshKey((k) => k + 1);
      void loadAuditLogs();
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setHoldFormError(
        (err as Error).message || "Unable to enable legal hold.",
      );
      if (getHttpStatus(err) === 409) {
        void loadLegalHold();
      }
    } finally {
      setSubmittingHold(false);
    }
  }

  async function handleReleaseLegalHold(e: React.FormEvent) {
    e.preventDefault();
    if (!activeHold?.hold?.id) return;
    const validation = validateLegalHoldReleaseInput(releaseReason);
    if (validation) {
      setHoldFormError(validation);
      return;
    }

    const requestScopeKey = currentGovScopeKey;
    setHoldFormError("");
    setHoldBanner("");
    setSubmittingHold(true);
    try {
      const res = (await request(`${base}/operations/legal-hold`, "DELETE", {
        expectedHoldId: activeHold.hold.id,
        releaseReason: releaseReason.trim(),
      })) as {
        organizationId: string;
        active: false;
        releasedAt: string;
        releasedBy: string;
      };
      if (requestScopeKey !== govScopeRef.current) return;
      setHoldState({
        scopeKey: requestScopeKey,
        data: {
          organizationId: res.organizationId,
          active: false,
          hold: null,
        },
      });
      setReleaseReason("");
      setHoldBanner(
        "Legal hold released. Retention pruning and asset reconciliation are unlocked.",
      );
      setReviewRefreshKey((k) => k + 1);
      void loadAuditLogs();
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setHoldFormError(
        (err as Error).message || "Unable to release legal hold.",
      );
      if (getHttpStatus(err) === 409) {
        void loadLegalHold();
      }
    } finally {
      setSubmittingHold(false);
    }
  }

  async function runRetentionPreview() {
    const requestScopeKey = currentGovScopeKey;
    setBusyRetention(true);
    setRetentionError("");
    setRetentionResult(null);
    setRetentionPreview(null);
    setConfirmRetentionPrune(false);
    try {
      const preview = (await request(
        `${base}/operations/retention-review`,
        "POST",
        { dryRun: true },
      )) as RetentionPrunePreviewResponse;
      if (requestScopeKey !== govScopeRef.current) return;
      const {
        expiredInvitations,
        invalidatedIntents,
        canceledSchedules,
        staleRenders,
        total,
      } = preview.candidates;
      const counts = [
        expiredInvitations,
        invalidatedIntents,
        canceledSchedules,
        staleRenders,
      ];
      if (
        preview.dryRun !== true ||
        preview.pruned !== false ||
        !/^[0-9a-f]{64}$/.test(preview.previewHash) ||
        counts.some((n) => !Number.isInteger(n) || n < 0 || n > 100) ||
        counts.reduce((a, b) => a + b, 0) !== total
      )
        throw new Error("Invalid retention preview. Try again.");
      setRetentionPreview({ scopeKey: requestScopeKey, data: preview });
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setRetentionError(
        (err as Error).message || "Unable to preview retention pruning.",
      );
      if (getHttpStatus(err) === 423) {
        void loadLegalHold();
      }
    } finally {
      setBusyRetention(false);
    }
  }

  async function executeRetentionPrune() {
    if (
      !activeRetentionPreview ||
      !confirmRetentionPrune ||
      !activeHold ||
      holdActive ||
      busyRetention ||
      submittingHold
    )
      return;
    setRetentionPreview(null);
    setConfirmRetentionPrune(false);
    const requestScopeKey = currentGovScopeKey;
    setBusyRetention(true);
    setRetentionError("");
    try {
      const executed = (await request(
        `${base}/operations/retention-review`,
        "POST",
        { dryRun: false, previewHash: activeRetentionPreview.previewHash },
      )) as RetentionPruneExecutedResponse;
      if (requestScopeKey !== govScopeRef.current) return;
      setRetentionResult({ scopeKey: requestScopeKey, data: executed });
      setRetentionPreview(null);
      setConfirmRetentionPrune(false);
      setReviewRefreshKey((k) => k + 1);
      await onMutated?.();
      void loadAuditLogs();
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setRetentionError(
        (err as Error).message || "Unable to prune expired retention records.",
      );
      if (getHttpStatus(err) === 423) {
        setConfirmRetentionPrune(false);
        void loadLegalHold();
      }
    } finally {
      setBusyRetention(false);
    }
  }

  async function runReconcilePreview() {
    const requestScopeKey = currentGovScopeKey;
    setBusyReconcile(true);
    setReconcileError("");
    setReconcileResult(null);
    setReconcilePreview(null);
    setConfirmAssetReconcile(false);
    try {
      const preview = (await request(
        `${base}/operations/reconcile-archived-assets`,
        "POST",
        { dryRun: true },
      )) as AssetReconcilePreviewResponse;
      if (requestScopeKey !== govScopeRef.current) return;
      if (
        preview.dryRun !== true ||
        preview.organizationId !== activeHold?.organizationId ||
        !/^[0-9a-f]{64}$/.test(preview.previewHash) ||
        !Array.isArray(preview.candidates) ||
        preview.candidates.length !== preview.totalCandidates ||
        preview.candidates.some((item) => !item.archivedAt)
      )
        throw new Error("Invalid archived asset preview. Try again.");
      setReconcilePreview({ scopeKey: requestScopeKey, data: preview });
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setReconcileError(
        (err as Error).message || "Unable to preview orphaned archived assets.",
      );
      if (getHttpStatus(err) === 423) {
        void loadLegalHold();
      }
    } finally {
      setBusyReconcile(false);
    }
  }

  async function executeAssetReconcile() {
    if (
      !confirmAssetReconcile ||
      !activeReconcilePreview ||
      !activeHold ||
      holdActive ||
      busyReconcile ||
      submittingHold
    )
      return;
    setReconcilePreview(null);
    setConfirmAssetReconcile(false);
    const requestScopeKey = currentGovScopeKey;
    setBusyReconcile(true);
    setReconcileError("");
    try {
      const executed = (await request(
        `${base}/operations/reconcile-archived-assets`,
        "POST",
        { dryRun: false, previewHash: activeReconcilePreview.previewHash },
      )) as AssetReconcileExecutedResponse;
      if (requestScopeKey !== govScopeRef.current) return;
      setReconcileResult({ scopeKey: requestScopeKey, data: executed });
      setReconcilePreview(null);
      setConfirmAssetReconcile(false);
      setReviewRefreshKey((k) => k + 1);
      await onMutated?.();
      void loadAuditLogs();
    } catch (err) {
      if (requestScopeKey !== govScopeRef.current) return;
      setReconcileError(
        (err as Error).message || "Unable to reconcile archived assets.",
      );
      if (getHttpStatus(err) === 423) {
        setConfirmAssetReconcile(false);
        void loadLegalHold();
      }
    } finally {
      setBusyReconcile(false);
    }
  }

  async function loadMoreAuditLogs() {
    if (!activeAudit?.nextCursor || loadingAudit || loadingMoreAudit) return;

    auditMoreControllerRef.current?.abort();
    const controller = new AbortController();
    auditMoreControllerRef.current = controller;
    const generation = auditGenerationRef.current;
    const requestedAuditScopeKey = currentAuditScopeKey;

    setLoadingMoreAudit(true);
    setAuditMoreError("");

    try {
      const query = buildAuditQuery({
        action: appliedFilters.action,
        startDate: appliedFilters.startDate,
        endDate: appliedFilters.endDate,
        cursor: activeAudit.nextCursor,
        take: AUDIT_PAGE_TAKE,
      });
      const nextPage = (await request(
        `${base}/operations/audit${query}`,
        "GET",
        undefined,
        controller.signal,
      )) as AuditLogPageResponse;
      if (
        controller.signal.aborted ||
        generation !== auditGenerationRef.current ||
        requestedAuditScopeKey !== auditScopeRef.current
      ) {
        return;
      }
      setAuditState((prev) => {
        if (!prev || prev.scopeKey !== requestedAuditScopeKey) return prev;
        return {
          scopeKey: requestedAuditScopeKey,
          data: mergeAuditPages(prev.data, nextPage),
        };
      });
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        generation !== auditGenerationRef.current ||
        requestedAuditScopeKey !== auditScopeRef.current
      ) {
        return;
      }
      setAuditMoreError(
        (err as Error).message || "Unable to load more audit entries.",
      );
    } finally {
      if (auditMoreControllerRef.current === controller) {
        auditMoreControllerRef.current = null;
        setLoadingMoreAudit(false);
      }
    }
  }

  useEffect(() => {
    if (pendingFilters) exportControllerRef.current?.abort();
  }, [pendingFilters]);

  function applyAuditFilters(e: React.FormEvent) {
    e.preventDefault();
    const validation = validateGovernanceDateRange(
      draftFilters.startDate,
      draftFilters.endDate,
    );
    if (validation) {
      auditControllerRef.current?.abort();
      auditMoreControllerRef.current?.abort();
      setLoadingMoreAudit(false);
      setAuditDateError(validation);
      setAuditBanner("");
      return;
    }

    const nextFilters = {
      action: draftFilters.action.trim(),
      startDate: draftFilters.startDate.trim(),
      endDate: draftFilters.endDate.trim(),
    };
    const unchanged =
      nextFilters.action === appliedFilters.action &&
      nextFilters.startDate === appliedFilters.startDate &&
      nextFilters.endDate === appliedFilters.endDate;

    setAuditDateError("");
    setAuditBanner("");
    setAuditMoreError("");
    setAuditExportError("");
    setAuditState(null);
    if (unchanged) {
      void loadAuditLogs();
      return;
    }
    setAppliedFilters(nextFilters);
  }

  function resetAuditFilters() {
    setAuditDateError("");
    setAuditBanner("");
    setAuditMoreError("");
    setAuditExportError("");
    setDraftFilters(EMPTY_AUDIT_FILTERS);
    setAppliedFilters(EMPTY_AUDIT_FILTERS);
  }

  async function handleExportAuditNdjson() {
    if (
      pendingFiltersRef.current ||
      !canExportAuditLogs({
        loadingAudit,
        loadingMoreAudit,
        exportingAudit,
        auditError,
        dateError: auditDateError,
        hasActiveData: Boolean(activeAudit),
      })
    ) {
      return;
    }

    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const requestedAuditScopeKey = currentAuditScopeKey;
    const expectation = buildAuditExportExpectation({
      base,
      action: appliedFilters.action,
      startDate: appliedFilters.startDate,
      endDate: appliedFilters.endDate,
    });

    setExportingAudit(true);
    setAuditExportError("");
    setAuditBanner("");
    try {
      const query = buildAuditExportQuery({
        action: appliedFilters.action,
        startDate: appliedFilters.startDate,
        endDate: appliedFilters.endDate,
      });
      const response = await fetch(
        `/api${base}/operations/audit-export${query}`,
        {
          credentials: "include",
          signal: controller.signal,
          headers: {
            "X-Requested-With": "MarketingOS",
          },
        },
      );
      if (
        controller.signal.aborted ||
        requestedAuditScopeKey !== auditScopeRef.current ||
        pendingFiltersRef.current
      ) {
        return;
      }
      if (response.status === 401 || response.status === 403) {
        onDenied();
        return;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(
          body.error?.message || "Audit compliance export failed.",
        );
      }
      const verified = await verifyAuditExportResponse(response, {
        ...expectation,
        signal: controller.signal,
        shouldContinue: () =>
          !controller.signal.aborted &&
          requestedAuditScopeKey === auditScopeRef.current &&
          !pendingFiltersRef.current,
      });
      if (
        controller.signal.aborted ||
        requestedAuditScopeKey !== auditScopeRef.current ||
        pendingFiltersRef.current
      ) {
        return;
      }
      const filename = parseNdjsonDownloadFilename(
        response.headers.get("content-disposition"),
      );
      triggerVerifiedBlobDownload(verified.blob, filename);
      setAuditBanner(
        `Downloaded verified audit NDJSON (${filename}) with ${verified.meta.count} event${verified.meta.count === 1 ? "" : "s"}. SHA-256 verification detects transfer corruption or tampering and does not authenticate the sender.`,
      );
    } catch (err) {
      if (
        isAbortError(err) ||
        controller.signal.aborted ||
        requestedAuditScopeKey !== auditScopeRef.current
      ) {
        return;
      }
      setAuditExportError(
        (err as Error).message || "Audit compliance export failed.",
      );
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        setExportingAudit(false);
      }
    }
  }

  const exportAllowed =
    !pendingFilters &&
    canExportAuditLogs({
      loadingAudit,
      loadingMoreAudit,
      exportingAudit,
      auditError,
      dateError: auditDateError,
      hasActiveData: Boolean(activeAudit),
    });

  const hasActiveAuditFilter = Boolean(
    appliedFilters.action || appliedFilters.startDate || appliedFilters.endDate,
  );

  return (
    <div
      className={styles.governance}
      aria-label="Data governance and compliance"
    >
      <section
        className={`panel ${styles.panelWrap}`}
        aria-labelledby={holdHeadingId}
      >
        <div className={styles.headerRow}>
          <div>
            <h2 id={holdHeadingId}>Legal hold &amp; data freeze</h2>
            <p className="small-copy">
              Place a workspace-wide freeze on retention pruning and asset
              reconciliation while preserving an audited trail.
            </p>
          </div>
          {activeHold ? (
            <span
              className={`pill ${
                holdActive ? styles.activeHoldPill : "connected"
              }`}
            >
              {holdActive ? <Lock size={14} /> : <LockOpen size={14} />}
              {holdActive ? "Legal hold active" : "No active hold"}
            </span>
          ) : (
            <span className="pill" role="status">
              {loadingHold ? "Checking hold…" : "Hold status unavailable"}
            </span>
          )}
        </div>

        {holdLoadError && (
          <div className="alert error" role="alert">
            <span>{holdLoadError}</span>
            <button
              type="button"
              className="button"
              onClick={() => void loadLegalHold()}
            >
              Retry hold check
            </button>
          </div>
        )}

        {holdBanner && (
          <div className="inline-notice" role="status">
            {holdBanner}
          </div>
        )}

        {activeHold && holdActive && (
          <>
            <div className="inline-notice" role="status">
              <ShieldAlert size={16} aria-hidden="true" /> Active legal hold
              blocks permanent retention pruning and archived-asset deletion
              until formally released.
            </div>
            <dl className={styles.facts}>
              <div>
                <dt>Hold status</dt>
                <dd>Frozen</dd>
              </div>
              <div>
                <dt>Case reference</dt>
                <dd>{activeHold.hold?.caseReference || "None specified"}</dd>
              </div>
              <div>
                <dt>Enabled at</dt>
                <dd>{formatDateTime(activeHold.hold?.enabledAt)}</dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{activeHold.hold?.reason || "—"}</dd>
              </div>
            </dl>
            <form
              className={styles.formGrid}
              onSubmit={handleReleaseLegalHold}
              noValidate
            >
              <label htmlFor={holdReleaseInputId}>
                Release reason
                <input
                  id={holdReleaseInputId}
                  type="text"
                  maxLength={500}
                  placeholder="Document closure or written legal clearance"
                  value={releaseReason}
                  aria-invalid={holdFormError ? "true" : undefined}
                  aria-describedby={holdFormError ? holdFormErrorId : undefined}
                  onChange={(e) => {
                    setHoldFormError("");
                    setReleaseReason(e.target.value);
                  }}
                />
              </label>
              {holdFormError && (
                <p id={holdFormErrorId} className="alert error" role="alert">
                  {holdFormError}
                </p>
              )}
              <div className={styles.actions}>
                <button
                  type="submit"
                  className="button primary"
                  disabled={submittingHold || busyRetention || busyReconcile}
                >
                  <LockOpen size={16} aria-hidden="true" />
                  {submittingHold ? "Releasing…" : "Release legal hold"}
                </button>
              </div>
            </form>
          </>
        )}

        {activeHold && !holdActive && (
          <form
            className={styles.formGrid}
            onSubmit={handleEnableLegalHold}
            noValidate
          >
            <div className={styles.inlineFields}>
              <label htmlFor={holdReasonInputId}>
                Hold reason
                <input
                  id={holdReasonInputId}
                  type="text"
                  maxLength={500}
                  placeholder="Pending regulatory or contract preservation"
                  value={reason}
                  aria-invalid={holdFormError ? "true" : undefined}
                  aria-describedby={holdFormError ? holdFormErrorId : undefined}
                  onChange={(e) => {
                    setHoldFormError("");
                    setReason(e.target.value);
                  }}
                />
              </label>
              <label htmlFor={holdCaseInputId}>
                Case reference (optional)
                <input
                  id={holdCaseInputId}
                  type="text"
                  maxLength={100}
                  placeholder="e.g. CASE-2026-041"
                  value={caseReference}
                  onChange={(e) => {
                    setHoldFormError("");
                    setCaseReference(e.target.value);
                  }}
                />
              </label>
            </div>
            {holdFormError && (
              <p id={holdFormErrorId} className="alert error" role="alert">
                {holdFormError}
              </p>
            )}
            <div className={styles.actions}>
              <button
                type="submit"
                className="button primary"
                disabled={submittingHold || busyRetention || busyReconcile}
              >
                <Lock size={16} aria-hidden="true" />
                {submittingHold ? "Applying hold…" : "Enable legal hold"}
              </button>
            </div>
          </form>
        )}
      </section>

      <div className="ops-grid">
        <section
          className={`panel ${styles.panelWrap}`}
          aria-labelledby={retentionHeadingId}
        >
          <div className={styles.headerRow}>
            <div>
              <h2 id={retentionHeadingId}>Retention pruning</h2>
              <p className="small-copy">
                Dry-run and prune expired invitations, terminal publish intents,
                canceled schedules, and stale failed/canceled renders.
              </p>
            </div>
          </div>

          {holdActive && (
            <div className="inline-notice" role="status">
              Disabled while legal hold is active. Release the hold first to
              preview or prune retention records.
            </div>
          )}

          {retentionError && (
            <div className="alert error" role="alert">
              {retentionError}
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className="button"
              disabled={
                busyRetention || holdActive || !activeHold || submittingHold
              }
              onClick={() => void runRetentionPreview()}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {busyRetention
                ? "Checking candidates…"
                : "Preview pruning candidates"}
            </button>
          </div>

          {activeRetentionPreview && (
            <div className={styles.previewBox}>
              <h3>
                Dry-run summary ({activeRetentionPreview.candidates.total}{" "}
                eligible record
                {activeRetentionPreview.candidates.total === 1 ? "" : "s"})
              </h3>
              <ul className={styles.previewList}>
                <li>
                  Expired invitations:{" "}
                  {activeRetentionPreview.candidates.expiredInvitations}
                </li>
                <li>
                  Terminal publish intents:{" "}
                  {activeRetentionPreview.candidates.invalidatedIntents}
                </li>
                <li>
                  Canceled schedules:{" "}
                  {activeRetentionPreview.candidates.canceledSchedules}
                </li>
                <li>
                  Stale failed/canceled renders:{" "}
                  {activeRetentionPreview.candidates.staleRenders}
                </li>
              </ul>
              {activeRetentionPreview.hasMore && (
                <p>
                  Only this batch will be pruned. Preview again for remaining
                  records.
                </p>
              )}
              {activeRetentionPreview.candidates.total === 0 ? (
                <p className="small-copy">
                  No expired records match the workspace retention thresholds.
                </p>
              ) : !confirmRetentionPrune ? (
                <div className={styles.actions}>
                  <button
                    type="button"
                    className="button danger"
                    disabled={
                      busyRetention ||
                      holdActive ||
                      !activeHold ||
                      submittingHold
                    }
                    onClick={() => setConfirmRetentionPrune(true)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    Prune expired records
                  </button>
                </div>
              ) : (
                <>
                  <p className="small-copy">
                    Confirm permanent deletion of{" "}
                    {activeRetentionPreview.candidates.total} expired record
                    {activeRetentionPreview.candidates.total === 1 ? "" : "s"}?
                    This action cannot be undone.
                  </p>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="button danger"
                      disabled={
                        busyRetention ||
                        holdActive ||
                        !activeHold ||
                        submittingHold
                      }
                      onClick={() => void executeRetentionPrune()}
                    >
                      {busyRetention ? "Pruning…" : "Confirm permanent prune"}
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={busyRetention}
                      onClick={() => setConfirmRetentionPrune(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {activeRetentionResult && (
            <div className="inline-notice" role="status">
              Pruned {activeRetentionResult.summary.total} expired record
              {activeRetentionResult.summary.total === 1 ? "" : "s"} (
              {activeRetentionResult.summary.expiredInvitations} invitations,{" "}
              {activeRetentionResult.summary.invalidatedIntents} intents,{" "}
              {activeRetentionResult.summary.canceledSchedules} schedules,{" "}
              {activeRetentionResult.summary.staleRenders} stale renders).
            </div>
          )}
        </section>

        <section
          className={`panel ${styles.panelWrap}`}
          aria-labelledby={reconcileHeadingId}
        >
          <div className={styles.headerRow}>
            <div>
              <h2 id={reconcileHeadingId}>Archived asset reconciliation</h2>
              <p className="small-copy">
                Review up to 100 archived records with no render or generation
                links. Deleting records does not remove stored files.
              </p>
            </div>
          </div>

          {holdActive && (
            <div className="inline-notice" role="status">
              Disabled while legal hold is active. Release the hold first to
              preview or remove archived assets.
            </div>
          )}

          {reconcileError && (
            <div className="alert error" role="alert">
              {reconcileError}
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className="button"
              disabled={
                busyReconcile || holdActive || !activeHold || submittingHold
              }
              onClick={() => void runReconcilePreview()}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {busyReconcile
                ? "Scanning archived assets…"
                : "Preview orphaned assets"}
            </button>
          </div>

          {activeReconcilePreview && (
            <div className={styles.previewBox}>
              <h3>
                Dry-run summary ({activeReconcilePreview.totalCandidates}{" "}
                archived asset
                {activeReconcilePreview.totalCandidates === 1 ? "" : "s"} ·{" "}
                {formatBytesHuman(activeReconcilePreview.estimatedBytes)} in
                this batch)
              </h3>
              {activeReconcilePreview.hasMore && (
                <p>
                  Only the listed records will be deleted. Preview again to
                  inspect the next batch.
                </p>
              )}
              {activeReconcilePreview.candidates.length > 0 ? (
                <ul className={styles.previewList}>
                  {activeReconcilePreview.candidates.map((asset) => (
                    <li key={asset.id}>
                      {asset.name} · {formatBytesHuman(asset.bytes)} ·{" "}
                      {asset.mimeType}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="small-copy">
                  No archived unreferenced assets qualify for reconciliation.
                </p>
              )}

              {activeReconcilePreview.totalCandidates > 0 &&
                (!confirmAssetReconcile ? (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="button danger"
                      disabled={
                        busyReconcile ||
                        holdActive ||
                        !activeHold ||
                        submittingHold
                      }
                      onClick={() => setConfirmAssetReconcile(true)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      Delete orphaned assets
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="small-copy">
                      Confirm permanent deletion of{" "}
                      {activeReconcilePreview.totalCandidates} orphaned archived
                      asset
                      {activeReconcilePreview.totalCandidates === 1
                        ? ""
                        : "s"}{" "}
                      ({formatBytesHuman(activeReconcilePreview.estimatedBytes)}
                      )? This cannot be undone.
                    </p>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className="button danger"
                        disabled={
                          busyReconcile ||
                          holdActive ||
                          !activeHold ||
                          submittingHold
                        }
                        onClick={() => void executeAssetReconcile()}
                      >
                        {busyReconcile ? "Deleting…" : "Confirm asset deletion"}
                      </button>
                      <button
                        type="button"
                        className="button"
                        disabled={busyReconcile}
                        onClick={() => setConfirmAssetReconcile(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </>
                ))}
            </div>
          )}

          {activeReconcileResult && (
            <div className="inline-notice" role="status">
              Deleted {activeReconcileResult.prunedCount} orphaned archived
              asset{activeReconcileResult.prunedCount === 1 ? "" : "s"} from the
              library. Stored files remain unchanged.
            </div>
          )}
        </section>
      </div>

      <RetentionReviewPanel
        base={base}
        onDenied={onDenied}
        refreshKey={reviewRefreshKey}
      />

      <section
        className={`panel ${styles.panelWrap}`}
        aria-labelledby={auditHeadingId}
      >
        <div className={styles.headerRow}>
          <div>
            <h2 id={auditHeadingId}>Audit trail &amp; compliance export</h2>
            <p className="small-copy">
              Inspect tenant-scoped audit events by action or UTC date window
              and download a SHA-256 checksummed NDJSON compliance export.
            </p>
          </div>
          <button
            type="button"
            className="button"
            disabled={!exportAllowed}
            onClick={() => void handleExportAuditNdjson()}
          >
            <Download size={16} aria-hidden="true" />
            {exportingAudit ? "Exporting NDJSON…" : "Export audit NDJSON"}
          </button>
        </div>

        <form
          className={styles.formGrid}
          onSubmit={applyAuditFilters}
          noValidate
        >
          <div className={styles.inlineFields}>
            <label htmlFor={auditActionInputId}>
              Action filter
              <input
                id={auditActionInputId}
                type="text"
                maxLength={120}
                placeholder="e.g. data.legal_hold"
                value={draftFilters.action}
                onChange={(e) => {
                  setAuditExportError("");
                  setDraftFilters((prev) => ({
                    ...prev,
                    action: e.target.value,
                  }));
                }}
              />
            </label>
            <label htmlFor={auditStartInputId}>
              Start date (UTC)
              <input
                id={auditStartInputId}
                type="date"
                value={draftFilters.startDate}
                aria-invalid={auditDateError ? "true" : undefined}
                aria-describedby={auditDateError ? auditDateErrorId : undefined}
                onChange={(e) => {
                  setAuditDateError("");
                  setAuditExportError("");
                  setDraftFilters((prev) => ({
                    ...prev,
                    startDate: e.target.value,
                  }));
                }}
              />
            </label>
            <label htmlFor={auditEndInputId}>
              End date (UTC)
              <input
                id={auditEndInputId}
                type="date"
                value={draftFilters.endDate}
                aria-invalid={auditDateError ? "true" : undefined}
                aria-describedby={auditDateError ? auditDateErrorId : undefined}
                onChange={(e) => {
                  setAuditDateError("");
                  setAuditExportError("");
                  setDraftFilters((prev) => ({
                    ...prev,
                    endDate: e.target.value,
                  }));
                }}
              />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="button primary">
                Apply audit filters
              </button>
              {(hasActiveAuditFilter ||
                draftFilters.action ||
                draftFilters.startDate ||
                draftFilters.endDate) && (
                <button
                  type="button"
                  className="button"
                  onClick={resetAuditFilters}
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {pendingFilters && (
            <p className="small-copy">
              Apply the edited filters before exporting.
            </p>
          )}
          {auditDateError && (
            <p id={auditDateErrorId} className="alert error" role="alert">
              {auditDateError}
            </p>
          )}
        </form>

        {auditBanner && (
          <div className="inline-notice" role="status">
            {auditBanner}
          </div>
        )}

        {auditExportError && (
          <div className="alert error" role="alert">
            <span>{auditExportError}</span>
            <button
              type="button"
              className="button"
              disabled={!exportAllowed}
              onClick={() => void handleExportAuditNdjson()}
            >
              Retry audit export
            </button>
          </div>
        )}

        {auditError && (
          <div className="alert error" role="alert">
            <span>{auditError}</span>
            <button
              type="button"
              className="button"
              onClick={() => void loadAuditLogs()}
            >
              Retry audit load
            </button>
          </div>
        )}

        {loadingAudit && !activeAudit && (
          <p role="status">Loading workspace audit log…</p>
        )}

        {activeAudit && !auditError && (
          <>
            <div className={styles.tableMeta}>
              <span role="status">
                Showing {activeAudit.items.length} of {activeAudit.totalCount}{" "}
                audit event{activeAudit.totalCount === 1 ? "" : "s"}
              </span>
              {loadingAudit && <span>Refreshing audit log…</span>}
            </div>

            {activeAudit.items.length === 0 ? (
              <div className="empty">
                <h3>No matching audit events</h3>
                <p>
                  No workspace audit log records matched the current filters.
                </p>
              </div>
            ) : (
              <div
                className={"content-table-wrap " + styles.auditScroll}
                role="region"
                aria-label="Scroll audit events"
                tabIndex={0}
              >
                <table
                  className="content-table"
                  aria-label="Workspace audit log events"
                >
                  <thead>
                    <tr>
                      <th scope="col">Timestamp</th>
                      <th scope="col">Action</th>
                      <th scope="col">Actor</th>
                      <th scope="col">Entity</th>
                      <th scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeAudit.items.map((entry) => (
                      <tr key={entry.id}>
                        <td>{formatDateTime(entry.createdAt)}</td>
                        <td>
                          <b>{entry.action}</b>
                          <small>{entry.id.slice(0, 8)}</small>
                        </td>
                        <td>{entry.actorId || "System"}</td>
                        <td>{entry.entityId || "—"}</td>
                        <td>{formatAuditDetailSummary(entry.detail)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {auditMoreError && (
              <div className="alert error" role="alert">
                <span>{auditMoreError}</span>
                <button
                  type="button"
                  className="button"
                  onClick={() => void loadMoreAuditLogs()}
                >
                  Retry load more
                </button>
              </div>
            )}

            {activeAudit.nextCursor && (
              <div className={styles.tableMeta}>
                <button
                  type="button"
                  className="button"
                  disabled={loadingMoreAudit || loadingAudit}
                  onClick={() => void loadMoreAuditLogs()}
                >
                  {loadingMoreAudit
                    ? "Loading more events…"
                    : "Load more audit events"}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
