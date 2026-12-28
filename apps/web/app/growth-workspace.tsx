"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FlaskConical, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { accessDenied } from "./protected-snapshot";
import { api as request } from "./api-client";
import { createWriteTracker } from "./workspace-switch-guards";
import { toSafeGrowthError } from "./growth-recovery-helpers";
import styles from "./growth-workspace.module.css";
import GrowthObservationsPanel from "./growth-observations";
import GrowthComparisonPanel from "./growth-comparison";
import GrowthRecommendationsPanel from "./growth-recommendations";
import GrowthAuditHistory from "./growth-audit-history";
import {
  DEFAULT_GROWTH_TAKE,
  EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  GROWTH_CONFIDENCE_LEVELS,
  GROWTH_EXPERIMENT_STATUSES,
  GROWTH_EXPERIMENT_TYPES,
  GROWTH_EXPERIMENT_TYPE_METADATA,
  GROWTH_METRIC_KINDS,
  applyExperimentTypePreset,
  buildExperimentPayloadFromDraft,
  buildGrowthListQueryString,
  canApproveGrowth,
  canEditGrowth,
  canReadGrowth,
  createInitialExperimentDraft,
  experimentToDraft,
  formatGrowthStatusLabel,
  formatGrowthTypeLabel,
  getLifecycleActions,
  isAbortError,
  primaryConfigLabelForType,
  validateExperimentDraft,
  type GrowthExperimentDraft,
  type GrowthExperimentListResponse,
  type GrowthExperimentStatus,
  type GrowthExperimentType,
  type GrowthExperimentView,
  type GrowthMetricKind,
} from "./growth-helpers";

type CampaignOption = { id: string; name: string };
type ContentOption = { id: string; title: string; platform: string };

type GrowthProps = {
  base: string;
  role: string;
  onDirtyChange?: (dirty: boolean) => void;
  onWritePendingChange?: (pending: boolean) => void;
  initialExperimentId?: string;
};

// The workspace shell keys this boundary by tenant, role and navigation.
// Unmount the whole private view on denial, including unsaved form state.
export default function GrowthWorkspace(props: GrowthProps) {
  const [denied, setDenied] = useState(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const api = useCallback<typeof request>(
    async (path, method, body, signal) => {
      if (!active.current) throw new DOMException("View closed", "AbortError");
      try {
        return await request(path, method, body, signal);
      } catch (error) {
        if (active.current && !signal?.aborted && accessDenied(error)) {
          active.current = false;
          setDenied(true);
        }
        throw error;
      }
    },
    [],
  );
  if (denied)
    return (
      <div className="inline-notice" role="alert">
        Growth data is no longer available. Check your access and reopen Growth
        &amp; experiments.
      </div>
    );
  return <GrowthView {...props} api={api} />;
}

function GrowthView({
  api,
  base,
  role,
  onDirtyChange,
  onWritePendingChange,
  initialExperimentId,
}: GrowthProps & { api: typeof request }) {
  const readable = canReadGrowth(role);
  const editable = canEditGrowth(role);
  const approvable = canApproveGrowth(role);

  const [statusFilter, setStatusFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");

  const [items, setItems] = useState<GrowthExperimentView[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState("");
  const [listCursorExpired, setListCursorExpired] = useState(false);
  const [failedListCursor, setFailedListCursor] = useState<string | null>(null);
  const [externalNotice, setExternalNotice] = useState(
    EXTERNAL_GROWTH_METRICS_UNAVAILABLE_NOTICE,
  );

  const [selectedId, setSelectedId] = useState<string | null>(
    initialExperimentId ?? null,
  );
  const [mode, setMode] = useState<"VIEW_OR_EDIT" | "CREATE">("VIEW_OR_EDIT");
  const [detailTab, setDetailTab] = useState<
    "SETUP" | "OBSERVATIONS" | "COMPARISON" | "RECOMMENDATIONS"
  >("SETUP");
  const [selectedExperiment, setSelectedExperiment] =
    useState<GrowthExperimentView | null>(null);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [draft, setDraft] = useState<GrowthExperimentDraft>(() =>
    createInitialExperimentDraft("HOOK_AB"),
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionUncertain, setActionUncertain] = useState(false);
  const [actionNotice, setActionNotice] = useState("");
  const [transitionNote, setTransitionNote] = useState("");

  const [campaigns, setCampaigns] = useState<CampaignOption[]>([]);
  const [contentItems, setContentItems] = useState<ContentOption[]>([]);

  const headingId = useId();
  const statusFilterId = useId();
  const typeFilterId = useId();
  const detailHeadingId = useId();
  const controlRadioGroupName = useId();

  const activeScopeRef = useRef("");
  const loadedListScopeRef = useRef("");
  const selectedExperimentIdRef = useRef<string | null>(null);
  selectedExperimentIdRef.current = selectedExperiment?.id ?? null;
  const submitLockRef = useRef(false);
  const optionsGenRef = useRef(0);
  const modeRef = useRef<"VIEW_OR_EDIT" | "CREATE">("VIEW_OR_EDIT");
  modeRef.current = mode;
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const listGenRef = useRef(0);
  const detailGenRef = useRef(0);
  const writePendingCbRef = useRef(onWritePendingChange);
  writePendingCbRef.current = onWritePendingChange;
  const writeTrackerRef = useRef<ReturnType<typeof createWriteTracker> | null>(
    null,
  );
  if (!writeTrackerRef.current) {
    writeTrackerRef.current = createWriteTracker((writing) => {
      writePendingCbRef.current?.(writing);
    });
  }
  const obsWriteReleaseRef = useRef<(() => void) | null>(null);
  const recWriteReleaseRef = useRef<(() => void) | null>(null);
  const reportObsWritePending = useCallback((writing: boolean) => {
    if (writing) {
      if (!obsWriteReleaseRef.current) {
        obsWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (obsWriteReleaseRef.current) {
      obsWriteReleaseRef.current();
      obsWriteReleaseRef.current = null;
    }
  }, []);
  const reportRecWritePending = useCallback((writing: boolean) => {
    if (writing) {
      if (!recWriteReleaseRef.current) {
        recWriteReleaseRef.current = writeTrackerRef.current!.begin();
      }
    } else if (recWriteReleaseRef.current) {
      recWriteReleaseRef.current();
      recWriteReleaseRef.current = null;
    }
  }, []);
  useEffect(() => {
    const tracker = writeTrackerRef.current;
    return () => {
      obsWriteReleaseRef.current = null;
      recWriteReleaseRef.current = null;
      tracker?.clear();
    };
  }, [base]);

  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [onDirtyChange]);

  const loadWorkspaceOptions = useCallback(async () => {
    if (!readable) return;
    const gen = ++optionsGenRef.current;
    try {
      const [campaignRes, contentRes] = await Promise.all([
        api(
          `${base}/campaigns`,
          "GET",
          undefined,
          AbortSignal.timeout(10000),
        ).catch(() => []),
        api(
          `${base}/content?take=50`,
          "GET",
          undefined,
          AbortSignal.timeout(10000),
        ).catch(() => ({ items: [] })),
      ]);
      if (gen !== optionsGenRef.current) return;
      const campList = Array.isArray(campaignRes)
        ? campaignRes
        : Array.isArray(campaignRes?.items)
          ? campaignRes.items
          : [];
      setCampaigns(
        campList.map((c: any) => ({ id: String(c.id), name: String(c.name) })),
      );
      const rawContent = Array.isArray(contentRes)
        ? contentRes
        : Array.isArray(contentRes?.items)
          ? contentRes.items
          : [];
      setContentItems(
        rawContent.map((c: any) => ({
          id: String(c.id),
          title: String(c.title),
          platform: String(c.platform || ""),
        })),
      );
    } catch {
      // Optional reference lists degrade cleanly without blocking experiment creation.
    }
  }, [api, base, readable]);

  const loadExperiments = useCallback(
    async (cursor?: string | null) => {
      if (!readable) return;
      const scope = `${base}|${statusFilter}|${typeFilter}`;
      activeScopeRef.current = scope;
      const generation = ++listGenRef.current;

      if (!cursor) {
        listAbortRef.current?.abort();
        const controller = new AbortController();
        listAbortRef.current = controller;
        setLoadingList(true);
        setListError("");
        setListCursorExpired(false);
        setFailedListCursor(null);
        try {
          const qs = buildGrowthListQueryString({
            status: statusFilter || undefined,
            type: typeFilter || undefined,
            take: DEFAULT_GROWTH_TAKE,
          });
          const res = (await api(
            `${base}/growth/experiments${qs}`,
            "GET",
            undefined,
            controller.signal,
          )) as GrowthExperimentListResponse;
          if (
            generation !== listGenRef.current ||
            activeScopeRef.current !== scope
          ) {
            return;
          }
          loadedListScopeRef.current = scope;
          setItems(res.items);
          setHasMore(Boolean(res.hasMore));
          setNextCursor(res.nextCursor ?? null);
          setFailedListCursor(null);
          if (res.externalAnalyticsNotice) {
            setExternalNotice(res.externalAnalyticsNotice);
          }
          setSelectedId((prev) => {
            if (modeRef.current === "CREATE") return prev;
            if (prev && res.items.some((i) => i.id === prev)) return prev;
            if (
              initialExperimentId &&
              res.items.some((i) => i.id === initialExperimentId)
            ) {
              return initialExperimentId;
            }
            return res.items[0]?.id ?? null;
          });
        } catch (error) {
          if (isAbortError(error)) return;
          if (
            generation !== listGenRef.current ||
            activeScopeRef.current !== scope
          ) {
            return;
          }
          setListError(toSafeGrowthError(error, "list").message);
          setFailedListCursor(null);
          if (loadedListScopeRef.current !== scope) {
            setItems([]);
            setHasMore(false);
            setNextCursor(null);
          }
        } finally {
          if (
            generation === listGenRef.current &&
            activeScopeRef.current === scope
          ) {
            setLoadingList(false);
          }
        }
      } else {
        setLoadingMore(true);
        setListError("");
        setListCursorExpired(false);
        setFailedListCursor(null);
        try {
          const qs = buildGrowthListQueryString({
            status: statusFilter || undefined,
            type: typeFilter || undefined,
            cursor,
            take: DEFAULT_GROWTH_TAKE,
          });
          const res = (await api(
            `${base}/growth/experiments${qs}`,
            "GET",
            undefined,
            AbortSignal.timeout(15000),
          )) as GrowthExperimentListResponse;
          if (
            generation !== listGenRef.current ||
            activeScopeRef.current !== scope
          ) {
            return;
          }
          loadedListScopeRef.current = scope;
          setItems((current) => {
            const seen = new Set(current.map((e) => e.id));
            return [...current, ...res.items.filter((e) => !seen.has(e.id))];
          });
          setHasMore(Boolean(res.hasMore));
          setNextCursor(res.nextCursor ?? null);
          setFailedListCursor(null);
        } catch (error) {
          if (isAbortError(error)) return;
          if (
            generation !== listGenRef.current ||
            activeScopeRef.current !== scope
          ) {
            return;
          }
          const safe = toSafeGrowthError(error, "listMore");
          if (safe.expiredCursor) {
            setListCursorExpired(true);
            setFailedListCursor(null);
            setHasMore(false);
            setNextCursor(null);
          } else {
            setFailedListCursor(cursor);
          }
          setListError(safe.message);
        } finally {
          if (
            generation === listGenRef.current &&
            activeScopeRef.current === scope
          ) {
            setLoadingMore(false);
          }
        }
      }
    },
    [api, base, initialExperimentId, readable, statusFilter, typeFilter],
  );

  const loadExperimentDetail = useCallback(
    async (id: string) => {
      if (!readable) return;
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      const generation = ++detailGenRef.current;
      setLoadingDetail(true);
      setDetailError("");
      try {
        const res = await api(
          `${base}/growth/experiments/${id}`,
          "GET",
          undefined,
          controller.signal,
        );
        if (generation !== detailGenRef.current) return;
        if (res.experiment?.id !== id) throw new Error("Unexpected experiment");
        setActionError("");
        setSelectedExperiment(res.experiment);
        setHistoryRefreshKey((n) => n + 1);
        setDraft(experimentToDraft(res.experiment));
        setDirty(false);
        setActionUncertain(false);
        if (res.externalAnalyticsNotice) {
          setExternalNotice(res.externalAnalyticsNotice);
        }
      } catch (error) {
        if (isAbortError(error)) return;
        if (generation !== detailGenRef.current) return;
        setDetailError(toSafeGrowthError(error, "detail").message);
        if (selectedExperimentIdRef.current !== id) {
          setSelectedExperiment(null);
        }
      } finally {
        if (generation === detailGenRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [api, base, readable],
  );

  useEffect(() => {
    loadedListScopeRef.current = "";
    submitLockRef.current = false;
    setItems([]);
    setSelectedExperiment(null);
    setSelectedId(initialExperimentId ?? null);
    setMode("VIEW_OR_EDIT");
    setDetailTab("SETUP");
    setDirty(false);
    setListError("");
    setListCursorExpired(false);
    setFailedListCursor(null);
    setDetailError("");
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    if (readable) {
      void loadWorkspaceOptions();
    }
  }, [base, initialExperimentId, loadWorkspaceOptions, readable]);

  useEffect(() => {
    if (readable) {
      void loadExperiments();
    }
  }, [loadExperiments, readable]);

  useEffect(() => {
    if (!readable || mode === "CREATE") return;
    if (!selectedId) {
      setSelectedExperiment(null);
      return;
    }
    void loadExperimentDetail(selectedId);
  }, [loadExperimentDetail, mode, readable, selectedId]);

  if (!readable) {
    return (
      <section
        className={`${styles.growthRoot} growth-workspace`}
        aria-labelledby={headingId}
        aria-busy="false"
      >
        <div className={styles.detailCard}>
          <div className={styles.cardHeader}>
            <h2 id={headingId}>
              Growth &amp; experimentation access restricted
            </h2>
            <span className={styles.statusBadge}>Role: {role}</span>
          </div>
          <p className={styles.mutedText}>
            Client viewers cannot view internal workspace experiments, raw
            hypothesis drafts, or conversion comparisons. Ask a workspace owner,
            admin, editor, creator, or analyst to share approved experiment
            summaries.
          </p>
        </div>
      </section>
    );
  }

  function startNewExperiment(presetType: GrowthExperimentType = "HOOK_AB") {
    if (dirty && !confirm("Discard unsaved experiment edits?")) return;
    setMode("CREATE");
    setSelectedExperiment(null);
    setTransitionNote("");
    setActionUncertain(false);
    setActionError("");
    setActionNotice("");
    setDraft(createInitialExperimentDraft(presetType));
    setDirty(false);
  }

  function selectExistingExperiment(id: string) {
    if (mode !== "CREATE" && selectedId === id) return;
    if (dirty && !confirm("Discard unsaved experiment edits?")) return;
    setMode("VIEW_OR_EDIT");
    setSelectedId(id);
    setTransitionNote("");
    setActionUncertain(false);
    setActionError("");
    setActionNotice("");
    setDirty(false);
  }

  function markDirty() {
    setDirty(true);
    onDirtyChange?.(true);
  }

  function updateDraftField<K extends keyof GrowthExperimentDraft>(
    field: K,
    value: GrowthExperimentDraft[K],
  ) {
    setDraft((prev) => ({ ...prev, [field]: value }));
    markDirty();
    setActionError("");
  }

  function handleTypeChange(nextType: GrowthExperimentType) {
    if (mode === "CREATE") {
      setDraft((prev) => applyExperimentTypePreset(prev, nextType));
    } else {
      setDraft((prev) => ({ ...prev, type: nextType }));
    }
    markDirty();
    setActionError("");
  }

  function addVariant() {
    if (draft.variants.length >= 6) return;
    const index = draft.variants.length + 1;
    let key = `variant_${index}`;
    while (draft.variants.some((v) => v.key === key)) {
      key = `variant_${index}_${Date.now().toString().slice(-3)}`;
    }
    setDraft((prev) => ({
      ...prev,
      variants: [
        ...prev.variants,
        {
          key,
          label: `Variant ${String.fromCharCode(64 + index)}`,
          isControl: false,
          summary: "",
          primaryConfigValue: "",
          contentId: "",
        },
      ],
    }));
    markDirty();
  }

  function removeVariant(index: number) {
    if (draft.variants.length <= 2) return;
    const target = draft.variants[index];
    if (target?.isControl) {
      setActionError(
        "Assign another variant as Control before removing this variant.",
      );
      return;
    }
    setDraft((prev) => ({
      ...prev,
      variants: prev.variants.filter((_, idx) => idx !== index),
    }));
    markDirty();
  }

  function setControlVariant(index: number) {
    setDraft((prev) => ({
      ...prev,
      variants: prev.variants.map((v, idx) => ({
        ...v,
        isControl: idx === index,
      })),
    }));
    markDirty();
  }

  function updateVariantField(
    index: number,
    field: "key" | "label" | "summary" | "primaryConfigValue" | "contentId",
    value: string,
  ) {
    setDraft((prev) => ({
      ...prev,
      variants: prev.variants.map((v, idx) =>
        idx === index ? { ...v, [field]: value } : v,
      ),
    }));
    markDirty();
    setActionError("");
  }

  const needsRefresh = mode === "VIEW_OR_EDIT" && actionUncertain;
  const writeBlocked =
    saving ||
    needsRefresh ||
    (mode === "VIEW_OR_EDIT" &&
      (loadingDetail || selectedExperiment?.id !== selectedId));

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!editable || writeBlocked || submitLockRef.current) return;
    const validationError = validateExperimentDraft(draft);
    if (validationError) {
      setActionError(validationError);
      return;
    }

    submitLockRef.current = true;
    const releaseWrite = writeTrackerRef.current!.begin();
    setSaving(true);
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    try {
      const payload = buildExperimentPayloadFromDraft(draft);
      if (mode === "CREATE" || !selectedExperiment) {
        const created = (await api(
          `${base}/growth/experiments`,
          "POST",
          payload,
          AbortSignal.timeout(15000),
        )) as GrowthExperimentView;
        releaseWrite();
        setDirty(false);
        setMode("VIEW_OR_EDIT");
        setSelectedId(created.id);
        setActionNotice(
          `Experiment "${created.title}" created in Draft (rev ${created.revision}).`,
        );
        // Leaving CREATE triggers the selection effect. A second detail read
        // here would cancel it and could replace a newer selection.
        await loadExperiments();
      } else {
        const updated = (await api(
          `${base}/growth/experiments/${selectedExperiment.id}`,
          "PUT",
          {
            ...payload,
            expectedRevision: selectedExperiment.revision,
          },
          AbortSignal.timeout(15000),
        )) as GrowthExperimentView;
        releaseWrite();
        setDirty(false);
        setSelectedExperiment(updated);
        setDraft(experimentToDraft(updated));
        setActionNotice(
          `Saved "${updated.title}" at revision ${updated.revision}.`,
        );
        await loadExperiments();
        await loadExperimentDetail(updated.id);
      }
    } catch (error) {
      const safe = toSafeGrowthError(error, "save");
      setActionError(safe.message);
      setActionUncertain(safe.uncertainWrite);
    } finally {
      submitLockRef.current = false;
      releaseWrite();
      setSaving(false);
    }
  }

  async function handleTransition(nextStatus: GrowthExperimentStatus) {
    if (
      !selectedExperiment ||
      !approvable ||
      writeBlocked ||
      submitLockRef.current
    ) {
      return;
    }
    submitLockRef.current = true;
    const releaseWrite = writeTrackerRef.current!.begin();
    setSaving(true);
    setActionError("");
    setActionUncertain(false);
    setActionNotice("");
    try {
      const updated = (await api(
        `${base}/growth/experiments/${selectedExperiment.id}/transition`,
        "POST",
        {
          expectedRevision: selectedExperiment.revision,
          nextStatus,
          note: transitionNote.trim(),
        },
        AbortSignal.timeout(15000),
      )) as GrowthExperimentView;
      releaseWrite();
      setTransitionNote("");
      setSelectedExperiment(updated);
      setDraft(experimentToDraft(updated));
      setDirty(false);
      setActionNotice(
        `Updated experiment status to ${formatGrowthStatusLabel(updated.status)} (rev ${updated.revision}).`,
      );
      await loadExperiments();
      await loadExperimentDetail(updated.id);
    } catch (error) {
      const safe = toSafeGrowthError(error, "transition");
      setActionError(safe.message);
      setActionUncertain(safe.uncertainWrite);
    } finally {
      submitLockRef.current = false;
      releaseWrite();
      setSaving(false);
    }
  }

  const expStatus = selectedExperiment?.status ?? "DRAFT";
  const isTerminal =
    mode === "VIEW_OR_EDIT" &&
    selectedExperiment !== null &&
    ["COMPLETED", "ARCHIVED", "CANCELED"].includes(expStatus);
  const structureLocked =
    mode === "VIEW_OR_EDIT" &&
    selectedExperiment !== null &&
    expStatus !== "DRAFT";
  const formDisabled = !editable || isTerminal || writeBlocked;
  const lifecycleActions =
    mode === "VIEW_OR_EDIT" && selectedExperiment
      ? getLifecycleActions(selectedExperiment.status, approvable)
      : [];

  return (
    <div
      className={`${styles.growthRoot} growth-workspace`}
      aria-busy={loadingList || loadingDetail || saving ? "true" : "false"}
    >
      <h2 id={headingId} className="sr-only">
        Growth &amp; experimentation workspace
      </h2>

      <p className={styles.disclosureBanner} role="note">
        {externalNotice}
      </p>

      <div
        className={styles.toolbar}
        role="region"
        aria-label="Experiment filters and actions"
      >
        <div className={styles.filtersGroup}>
          <label className={styles.fieldLabel} htmlFor={statusFilterId}>
            <span>Status filter</span>
            <select
              id={statusFilterId}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              {GROWTH_EXPERIMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {formatGrowthStatusLabel(status)}
                </option>
              ))}
            </select>
          </label>

          <label className={styles.fieldLabel} htmlFor={typeFilterId}>
            <span>Comparison type</span>
            <select
              id={typeFilterId}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
            >
              <option value="">All comparison types</option>
              {GROWTH_EXPERIMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {formatGrowthTypeLabel(type)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className={styles.actionsGroup}>
          <button
            type="button"
            className="button secondary"
            disabled={loadingList}
            onClick={() => void loadExperiments()}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refresh
          </button>
          {editable && (
            <button
              type="button"
              className="button"
              onClick={() => startNewExperiment("HOOK_AB")}
            >
              <Plus size={16} aria-hidden="true" />
              New experiment
            </button>
          )}
        </div>
      </div>

      {listError && (
        <div className={styles.alertRow}>
          <div className="alert error" role="alert">
            <span>{listError}</span>
          </div>
          <div className={styles.actionsGroup}>
            <button
              type="button"
              className="button secondary"
              disabled={loadingList || loadingMore}
              onClick={() =>
                void loadExperiments(
                  listCursorExpired ? null : failedListCursor,
                )
              }
            >
              {listCursorExpired ? "Reload first page" : "Retry"}
            </button>
          </div>
        </div>
      )}

      <div className={styles.workbenchGrid}>
        <section className={styles.listCard} aria-label="Experiments list">
          <div className={styles.cardHeader}>
            <h2>Experiments</h2>
            <span className={styles.statusBadge}>{items.length} loaded</span>
          </div>

          {loadingList ? (
            <p className={styles.mutedText} role="status">
              Loading experiments…
            </p>
          ) : items.length === 0 ? (
            <div className="empty">
              <div className="empty-icon" aria-hidden="true">
                <FlaskConical size={22} />
              </div>
              <h3>No matching experiments</h3>
              <p>
                Create a structured A/B experiment to compare hooks, 30s vs 45s
                duration, story vs education formats, thumbnails, CTAs, or
                visual styles.
              </p>
              {editable && (
                <button
                  type="button"
                  className="button"
                  onClick={() => startNewExperiment("HOOK_AB")}
                >
                  Create first experiment
                </button>
              )}
            </div>
          ) : (
            <>
              <ul className={styles.experimentList}>
                {items.map((item) => {
                  const selected =
                    mode === "VIEW_OR_EDIT" && selectedId === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={selected ? "true" : undefined}
                        className={`${styles.experimentItemButton} ${
                          selected ? styles.experimentItemButtonActive : ""
                        }`}
                        onClick={() => selectExistingExperiment(item.id)}
                      >
                        <span className={styles.itemTitle}>{item.title}</span>
                        <div className={styles.badgeRow}>
                          <span className={styles.typeBadge}>
                            {formatGrowthTypeLabel(item.type)}
                          </span>
                          <span className={styles.statusBadge}>
                            {formatGrowthStatusLabel(item.status)}
                          </span>
                        </div>
                        <span className={styles.mutedText}>
                          Primary: {item.primaryMetric} · {item.variants.length}{" "}
                          variants · {item.observationCount} observations · rev{" "}
                          {item.revision}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {hasMore && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={loadingMore || !nextCursor}
                  onClick={() => void loadExperiments(nextCursor)}
                >
                  {loadingMore ? "Loading more…" : "Load more experiments"}
                </button>
              )}
              <p className={styles.mutedText}>
                {hasMore
                  ? "Showing the latest loaded page only; load more to inspect older experiments."
                  : `Showing all ${items.length} matching experiment${items.length === 1 ? "" : "s"}.`}
              </p>
            </>
          )}
        </section>

        <section
          className={styles.detailCard}
          aria-label="Growth experiment detail"
        >
          <div className={styles.cardHeader}>
            <h2 id={detailHeadingId}>
              {mode === "CREATE"
                ? "New experiment"
                : selectedExperiment
                  ? selectedExperiment.title
                  : "Experiment detail"}
            </h2>
            {mode === "VIEW_OR_EDIT" && selectedExperiment && (
              <div className={styles.badgeRow}>
                <span className={styles.typeBadge}>
                  {formatGrowthTypeLabel(selectedExperiment.type)}
                </span>
                <span className={styles.statusBadge}>
                  {formatGrowthStatusLabel(selectedExperiment.status)}
                </span>
                <span className={styles.statusBadge}>
                  rev {selectedExperiment.revision}
                </span>
              </div>
            )}
          </div>

          {actionError && (
            <div className={styles.alertRow}>
              <div className="alert error" role="alert">
                <ShieldAlert size={16} aria-hidden="true" />
                <span>{actionError}</span>
              </div>
              {mode === "VIEW_OR_EDIT" && selectedId ? (
                <div className={styles.actionsGroup}>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={loadingDetail}
                    onClick={() => {
                      if (!actionUncertain) setActionError("");
                      void loadExperimentDetail(selectedId);
                    }}
                  >
                    {actionUncertain
                      ? "Refresh latest status"
                      : "Reload latest"}
                  </button>
                </div>
              ) : actionUncertain ? (
                <div className={styles.actionsGroup}>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={loadingList}
                    onClick={() => {
                      setActionError("");
                      setActionUncertain(false);
                      void loadExperiments(null);
                    }}
                  >
                    Refresh latest status
                  </button>
                </div>
              ) : null}
            </div>
          )}

          {actionNotice && (
            <div className="alert success" role="status">
              <span>{actionNotice}</span>
            </div>
          )}

          {detailError && mode === "VIEW_OR_EDIT" && (
            <div className={styles.alertRow}>
              <div className="alert error" role="alert">
                <span>{detailError}</span>
              </div>
              {selectedId && !needsRefresh && (
                <div className={styles.actionsGroup}>
                  <button
                    type="button"
                    className="button secondary"
                    disabled={loadingDetail}
                    onClick={() => void loadExperimentDetail(selectedId)}
                  >
                    Reload detail
                  </button>
                </div>
              )}
            </div>
          )}

          {loadingDetail &&
          mode === "VIEW_OR_EDIT" &&
          selectedExperiment?.id !== selectedId ? (
            <p className={styles.mutedText} role="status">
              Loading experiment detail…
            </p>
          ) : mode === "VIEW_OR_EDIT" && !selectedExperiment ? (
            <p className={styles.mutedText}>
              Select an experiment from the list or start a new experiment to
              define a hypothesis, control baseline, and measurement window.
            </p>
          ) : (
            <>
              {mode === "VIEW_OR_EDIT" && selectedExperiment && (
                <div
                  className={styles.sectionNav}
                  role="tablist"
                  aria-label="Experiment detail sections"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "SETUP"}
                    className={`${styles.tabButton} ${
                      detailTab === "SETUP" ? styles.tabButtonActive : ""
                    }`}
                    onClick={() => setDetailTab("SETUP")}
                  >
                    Setup &amp; variants
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "OBSERVATIONS"}
                    className={`${styles.tabButton} ${
                      detailTab === "OBSERVATIONS" ? styles.tabButtonActive : ""
                    }`}
                    onClick={() => setDetailTab("OBSERVATIONS")}
                  >
                    Results &amp; evidence (
                    {selectedExperiment.observationCount})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "COMPARISON"}
                    className={`${styles.tabButton} ${
                      detailTab === "COMPARISON" ? styles.tabButtonActive : ""
                    }`}
                    onClick={() => setDetailTab("COMPARISON")}
                  >
                    Comparison dashboard
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "RECOMMENDATIONS"}
                    className={`${styles.tabButton} ${
                      detailTab === "RECOMMENDATIONS"
                        ? styles.tabButtonActive
                        : ""
                    }`}
                    onClick={() => setDetailTab("RECOMMENDATIONS")}
                  >
                    Recommendations ({selectedExperiment.recommendationCount})
                  </button>
                </div>
              )}

              {mode === "VIEW_OR_EDIT" &&
              selectedExperiment &&
              detailTab === "OBSERVATIONS" ? (
                <GrowthObservationsPanel
                  api={api}
                  base={base}
                  role={role}
                  experiment={selectedExperiment}
                  onWritePendingChange={reportObsWritePending}
                  onObservationRecorded={async () => {
                    await loadExperiments();
                    await loadExperimentDetail(selectedExperiment.id);
                  }}
                />
              ) : mode === "VIEW_OR_EDIT" &&
                selectedExperiment &&
                detailTab === "COMPARISON" ? (
                <GrowthComparisonPanel
                  api={api}
                  base={base}
                  experiment={selectedExperiment}
                />
              ) : mode === "VIEW_OR_EDIT" &&
                selectedExperiment &&
                detailTab === "RECOMMENDATIONS" ? (
                <GrowthRecommendationsPanel
                  api={api}
                  base={base}
                  role={role}
                  experiment={selectedExperiment}
                  onWritePendingChange={reportRecWritePending}
                  onRecommendationChanged={async () => {
                    await loadExperiments();
                    await loadExperimentDetail(selectedExperiment.id);
                  }}
                />
              ) : (
                <>
                  {mode === "CREATE" && editable && (
                    <div
                      className={styles.badgeRow}
                      role="group"
                      aria-label="Comparison type presets"
                    >
                      {GROWTH_EXPERIMENT_TYPES.map((presetType) => (
                        <button
                          key={presetType}
                          type="button"
                          className={`button secondary`}
                          aria-pressed={draft.type === presetType}
                          onClick={() => handleTypeChange(presetType)}
                        >
                          {formatGrowthTypeLabel(presetType)}
                        </button>
                      ))}
                    </div>
                  )}

                  {structureLocked && !isTerminal && (
                    <p className={styles.disclosureBanner} role="note">
                      Experiment type, primary metric, metric kind, window
                      start, and variant keys are locked because status is{" "}
                      {formatGrowthStatusLabel(expStatus)}. Metadata, notes,
                      window end, and variant labels remain editable.
                    </p>
                  )}

                  {isTerminal && (
                    <p className={styles.disclosureBanner} role="note">
                      Completed, archived, and canceled experiments are
                      read-only audit records and cannot be edited.
                    </p>
                  )}

                  {!editable && (
                    <p className={styles.disclosureBanner} role="note">
                      Read-only role ({role}). You can inspect experiment
                      definitions and record observations, while experiment
                      setup changes require Creator, Editor, Admin, or Owner
                      access.
                    </p>
                  )}

                  <form
                    onSubmit={handleSave}
                    className={styles.formGrid}
                    noValidate
                  >
                    <label
                      className={`${styles.fieldLabel} ${styles.fullSpan}`}
                    >
                      <span>Experiment title</span>
                      <input
                        type="text"
                        value={draft.title}
                        disabled={formDisabled}
                        required
                        maxLength={160}
                        placeholder="e.g., Q4 YouTube Shorts 30s vs 45s pacing test"
                        onChange={(e) =>
                          updateDraftField("title", e.target.value)
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Comparison type</span>
                      <select
                        value={draft.type}
                        disabled={formDisabled || structureLocked}
                        onChange={(e) =>
                          handleTypeChange(
                            e.target.value as GrowthExperimentType,
                          )
                        }
                      >
                        {GROWTH_EXPERIMENT_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {formatGrowthTypeLabel(type)}
                          </option>
                        ))}
                      </select>
                      <span className={styles.fieldHint}>
                        {
                          GROWTH_EXPERIMENT_TYPE_METADATA[draft.type]
                            .comparisonFocus
                        }
                      </span>
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Platform scope (optional)</span>
                      <input
                        type="text"
                        value={draft.platform}
                        disabled={formDisabled}
                        maxLength={60}
                        placeholder="YouTube, Instagram, LinkedIn..."
                        onChange={(e) =>
                          updateDraftField("platform", e.target.value)
                        }
                      />
                    </label>

                    <label
                      className={`${styles.fieldLabel} ${styles.fullSpan}`}
                    >
                      <span>Hypothesis</span>
                      <textarea
                        value={draft.hypothesis}
                        disabled={formDisabled}
                        required
                        maxLength={1500}
                        placeholder="State the measurable causal expectation and direction before testing."
                        onChange={(e) =>
                          updateDraftField("hypothesis", e.target.value)
                        }
                      />
                    </label>

                    <label
                      className={`${styles.fieldLabel} ${styles.fullSpan}`}
                    >
                      <span>Objective</span>
                      <textarea
                        value={draft.objective}
                        disabled={formDisabled}
                        required
                        maxLength={600}
                        placeholder="What decision will this experiment inform?"
                        onChange={(e) =>
                          updateDraftField("objective", e.target.value)
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Primary metric key</span>
                      <input
                        type="text"
                        value={draft.primaryMetric}
                        disabled={formDisabled || structureLocked}
                        required
                        maxLength={120}
                        onChange={(e) =>
                          updateDraftField("primaryMetric", e.target.value)
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Metric scale</span>
                      <select
                        value={draft.metricKind}
                        disabled={formDisabled || structureLocked}
                        onChange={(e) =>
                          updateDraftField(
                            "metricKind",
                            e.target.value as GrowthMetricKind,
                          )
                        }
                      >
                        {GROWTH_METRIC_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {kind}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Secondary metrics (comma-separated)</span>
                      <input
                        type="text"
                        value={draft.secondaryMetricsText}
                        disabled={formDisabled}
                        placeholder="saveRate, shareRate"
                        onChange={(e) =>
                          updateDraftField(
                            "secondaryMetricsText",
                            e.target.value,
                          )
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Campaign link (optional)</span>
                      <select
                        value={draft.campaignId}
                        disabled={formDisabled}
                        onChange={(e) =>
                          updateDraftField("campaignId", e.target.value)
                        }
                      >
                        <option value="">No linked campaign</option>
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Observation window start (UTC)</span>
                      <input
                        type="datetime-local"
                        value={draft.windowStartLocal}
                        disabled={formDisabled || structureLocked}
                        onChange={(e) =>
                          updateDraftField("windowStartLocal", e.target.value)
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Observation window end (UTC)</span>
                      <input
                        type="datetime-local"
                        value={draft.windowEndLocal}
                        disabled={formDisabled}
                        onChange={(e) =>
                          updateDraftField("windowEndLocal", e.target.value)
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Min sample per variant</span>
                      <input
                        type="number"
                        min={10}
                        max={1000000}
                        step={1}
                        value={draft.minimumSamplePerVariant}
                        disabled={formDisabled}
                        onChange={(e) =>
                          updateDraftField(
                            "minimumSamplePerVariant",
                            e.target.value,
                          )
                        }
                      />
                    </label>

                    <label className={styles.fieldLabel}>
                      <span>Confidence level &amp; minimum lift</span>
                      <div className={styles.formGrid}>
                        <select
                          aria-label="Confidence level"
                          value={draft.confidenceLevel}
                          disabled={formDisabled}
                          onChange={(e) =>
                            updateDraftField("confidenceLevel", e.target.value)
                          }
                        >
                          {GROWTH_CONFIDENCE_LEVELS.map((lvl) => (
                            <option key={lvl} value={String(lvl)}>
                              {Math.round(lvl * 100)}%
                            </option>
                          ))}
                        </select>
                        <input
                          aria-label="Minimum practical lift"
                          type="number"
                          step="0.005"
                          min="0.001"
                          value={draft.minimumLiftAbsolute}
                          disabled={formDisabled}
                          onChange={(e) =>
                            updateDraftField(
                              "minimumLiftAbsolute",
                              e.target.value,
                            )
                          }
                        />
                      </div>
                    </label>

                    <label
                      className={`${styles.fieldLabel} ${styles.fullSpan}`}
                    >
                      <span>Methodology notes</span>
                      <textarea
                        value={draft.notes}
                        disabled={formDisabled}
                        maxLength={2000}
                        placeholder="Optional posting cadence, audience parity controls, or caveats."
                        onChange={(e) =>
                          updateDraftField("notes", e.target.value)
                        }
                      />
                    </label>

                    <fieldset
                      className={`${styles.fieldsetBox} ${styles.fullSpan}`}
                    >
                      <legend>Variants ({draft.variants.length})</legend>
                      {draft.variants.map((variant, index) => (
                        <div
                          key={`${index}:${variant.key}`}
                          className={styles.variantCard}
                        >
                          <div className={styles.variantHeader}>
                            <div className={styles.badgeRow}>
                              <strong>Variant {index + 1}</strong>
                              {variant.isControl && (
                                <span className={styles.controlBadge}>
                                  Control baseline
                                </span>
                              )}
                            </div>
                            <div className={styles.actionsGroup}>
                              <label className={styles.inlineControl}>
                                <input
                                  type="radio"
                                  name={controlRadioGroupName}
                                  checked={variant.isControl}
                                  disabled={formDisabled || structureLocked}
                                  onChange={() => setControlVariant(index)}
                                />
                                <span>Control baseline</span>
                              </label>
                              {!formDisabled &&
                                !structureLocked &&
                                draft.variants.length > 2 &&
                                !variant.isControl && (
                                  <button
                                    type="button"
                                    className="button secondary"
                                    onClick={() => removeVariant(index)}
                                  >
                                    Remove
                                  </button>
                                )}
                            </div>
                          </div>

                          <div className={styles.formGrid}>
                            <label className={styles.fieldLabel}>
                              <span>Variant key</span>
                              <input
                                type="text"
                                value={variant.key}
                                disabled={formDisabled || structureLocked}
                                onChange={(e) =>
                                  updateVariantField(
                                    index,
                                    "key",
                                    e.target.value,
                                  )
                                }
                              />
                            </label>
                            <label className={styles.fieldLabel}>
                              <span>Variant label</span>
                              <input
                                type="text"
                                value={variant.label}
                                disabled={formDisabled}
                                onChange={(e) =>
                                  updateVariantField(
                                    index,
                                    "label",
                                    e.target.value,
                                  )
                                }
                              />
                            </label>
                            <label className={styles.fieldLabel}>
                              <span>
                                {primaryConfigLabelForType(draft.type)}
                              </span>
                              <input
                                type="text"
                                value={variant.primaryConfigValue}
                                disabled={formDisabled}
                                onChange={(e) =>
                                  updateVariantField(
                                    index,
                                    "primaryConfigValue",
                                    e.target.value,
                                  )
                                }
                              />
                            </label>
                            <label className={styles.fieldLabel}>
                              <span>Linked workspace content (optional)</span>
                              <select
                                value={variant.contentId}
                                disabled={formDisabled}
                                onChange={(e) =>
                                  updateVariantField(
                                    index,
                                    "contentId",
                                    e.target.value,
                                  )
                                }
                              >
                                <option value="">No linked content item</option>
                                {contentItems.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.title}
                                    {c.platform ? ` (${c.platform})` : ""}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label
                              className={`${styles.fieldLabel} ${styles.fullSpan}`}
                            >
                              <span>Variant summary</span>
                              <input
                                type="text"
                                value={variant.summary}
                                disabled={formDisabled}
                                onChange={(e) =>
                                  updateVariantField(
                                    index,
                                    "summary",
                                    e.target.value,
                                  )
                                }
                              />
                            </label>
                          </div>
                        </div>
                      ))}

                      {!formDisabled &&
                        !structureLocked &&
                        draft.variants.length < 6 && (
                          <div>
                            <button
                              type="button"
                              className="button secondary"
                              onClick={addVariant}
                            >
                              Add challenger variant
                            </button>
                          </div>
                        )}
                    </fieldset>

                    {editable && !isTerminal && (
                      <div
                        className={`${styles.actionsGroup} ${styles.fullSpan}`}
                      >
                        <button
                          type="submit"
                          className="button"
                          disabled={writeBlocked}
                        >
                          {saving
                            ? "Saving…"
                            : mode === "CREATE"
                              ? "Create experiment"
                              : "Save experiment changes"}
                        </button>
                        {dirty && selectedExperiment && (
                          <button
                            type="button"
                            className="button secondary"
                            disabled={writeBlocked}
                            onClick={() => {
                              setDraft(experimentToDraft(selectedExperiment));
                              setDirty(false);
                              setActionError("");
                            }}
                          >
                            Discard edits
                          </button>
                        )}
                      </div>
                    )}
                  </form>

                  {mode === "VIEW_OR_EDIT" && selectedExperiment && (
                    <div
                      className={styles.lifecycleBar}
                      role="region"
                      aria-label="Experiment lifecycle governance"
                    >
                      <label
                        className={styles.fieldLabel}
                        style={{ flex: "1 1 220px" }}
                      >
                        <span>Lifecycle transition note (optional)</span>
                        <input
                          type="text"
                          value={transitionNote}
                          disabled={
                            !approvable ||
                            saving ||
                            lifecycleActions.length === 0
                          }
                          maxLength={1000}
                          placeholder="Reason for activating, pausing, completing, or canceling"
                          onChange={(e) => setTransitionNote(e.target.value)}
                        />
                      </label>
                      <div className={styles.actionsGroup}>
                        {approvable ? (
                          lifecycleActions.length > 0 ? (
                            lifecycleActions.map((act) => (
                              <button
                                key={act.nextStatus}
                                type="button"
                                className={`button ${act.variant === "secondary" ? "secondary" : ""}`}
                                disabled={writeBlocked}
                                onClick={() =>
                                  void handleTransition(act.nextStatus)
                                }
                              >
                                {act.label}
                              </button>
                            ))
                          ) : (
                            <span className={styles.mutedText}>
                              Terminal status (
                              {formatGrowthStatusLabel(
                                selectedExperiment.status,
                              )}
                              ).
                            </span>
                          )
                        ) : (
                          <span className={styles.mutedText}>
                            Approver role (Owner, Admin, or Editor) is required
                            to transition experiment status.
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {mode === "VIEW_OR_EDIT" && selectedExperiment && (
                    <GrowthAuditHistory
                      api={api}
                      base={base}
                      experimentId={selectedExperiment.id}
                      refreshKey={historyRefreshKey}
                    />
                  )}
                </>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
