"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Download, Globe2, RefreshCw } from "lucide-react";
import { api, download } from "./api-client";
import { accessDenied } from "./protected-snapshot";
import {
  formatLocalizationError,
  getLocalizationAccessLossMessage,
  isCsvContentType,
  isLocalizationAccessLossStatus,
  isScopedLocalizationReport,
  matchesLocalizationScope,
  isValidLocalizationCheckResponse,
  isValidLocalizationExportJson,
  type LocalizationAccessLossStatus,
} from "./localization-panel-helpers";
import styles from "./localization-panel.module.css";
import type {
  ContentLocalizationEvaluation,
  LocalizationAuditReport,
  TargetLocale,
} from "../../../packages/core/localization";

const PAGE_TAKE = 10;

export default function LocalizationPanel({
  base,
  savedRevision,
}: {
  base: string;
  savedRevision: number;
}) {
  const headingId = useId();
  const localeSelectId = useId();
  const titleInputId = useId();
  const hookInputId = useId();
  const bodyInputId = useId();
  const ctaInputId = useId();

  const [targetLocale, setTargetLocale] = useState<TargetLocale | "">("");
  const [skip, setSkip] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [report, setReport] = useState<LocalizationAuditReport | null>(null);
  const [reportScopeKey, setReportScopeKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [denied, setDenied] = useState(false);
  const [deniedStatus, setDeniedStatus] =
    useState<LocalizationAccessLossStatus | null>(null);
  const [error, setError] = useState("");
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftHook, setDraftHook] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [draftCta, setDraftCta] = useState("");
  const [previewEval, setPreviewEval] =
    useState<ContentLocalizationEvaluation | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");

  const panelRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const prevBtnRef = useRef<HTMLButtonElement | null>(null);
  const nextBtnRef = useRef<HTMLButtonElement | null>(null);
  const refreshBtnRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<"prev" | "next" | "refresh" | "denied" | null>(
    null,
  );

  const mountedRef = useRef(true);
  const deniedRef = useRef(denied);
  deniedRef.current = denied;
  const activeBaseRef = useRef(base);
  activeBaseRef.current = base;
  const prevBaseRef = useRef(base);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportSeqRef = useRef(0);
  const exportLockRef = useRef(false);
  const checkAbortRef = useRef<AbortController | null>(null);
  const checkSeqRef = useRef(0);

  const activeScopeKey = `${base}|${targetLocale}|${skip}|${savedRevision}|${reloadNonce}`;
  const latestScopeRef = useRef(activeScopeKey);
  latestScopeRef.current = activeScopeKey;

  const previewTargetLocale = report?.targetLocale ?? targetLocale;
  const draftContextKey = JSON.stringify([
    base,
    previewTargetLocale,
    savedRevision,
    draftTitle,
    draftHook,
    draftBody,
    draftCta,
  ]);
  const latestDraftContextRef = useRef(draftContextKey);
  latestDraftContextRef.current = draftContextKey;

  const invalidatePreviewCheck = useCallback(() => {
    checkSeqRef.current += 1;
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    if (mountedRef.current) {
      setChecking(false);
      setPreviewEval(null);
      setCheckError("");
    }
  }, []);

  const enterAccessLost = useCallback(
    (status: LocalizationAccessLossStatus, reqBase: string) => {
      if (!mountedRef.current || reqBase !== activeBaseRef.current) return;
      deniedRef.current = true;
      seqRef.current += 1;
      exportSeqRef.current += 1;
      checkSeqRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
      checkAbortRef.current?.abort();
      checkAbortRef.current = null;
      exportLockRef.current = false;

      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        panelRef.current?.contains(active)
      ) {
        pendingFocusRef.current = "denied";
      }

      setDenied(true);
      setDeniedStatus(status);
      setReport(null);
      setReportScopeKey(null);
      setLoading(false);
      setExporting(false);
      setChecking(false);
      setError("");
      setExportError("");
      setExportNotice("");
      setPreviewEval(null);
      setCheckError("");
      setDraftTitle("");
      setDraftHook("");
      setDraftBody("");
      setDraftCta("");
      setTargetLocale("");
      setSkip(0);
    },
    [],
  );

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      seqRef.current += 1;
      exportSeqRef.current += 1;
      checkSeqRef.current += 1;
      exportLockRef.current = false;
      abortRef.current?.abort();
      exportAbortRef.current?.abort();
      checkAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const baseChanged = prevBaseRef.current !== base;
    // Resetting pagination and locale on denial must not reload the same tenant.
    if (!baseChanged && deniedRef.current) return;
    if (baseChanged) {
      prevBaseRef.current = base;
      deniedRef.current = false;
      setDenied(false);
      setDeniedStatus(null);
      setDraftTitle("");
      setDraftHook("");
      setDraftBody("");
      setDraftCta("");
      if (targetLocale !== "" || skip !== 0) {
        seqRef.current += 1;
        exportSeqRef.current += 1;
        checkSeqRef.current += 1;
        exportLockRef.current = false;
        abortRef.current?.abort();
        exportAbortRef.current?.abort();
        checkAbortRef.current?.abort();
        setReport(null);
        setReportScopeKey(null);
        setError("");
        setExportError("");
        setExportNotice("");
        setPreviewEval(null);
        setCheckError("");
        setExporting(false);
        setChecking(false);
        setTargetLocale("");
        setSkip(0);
        return;
      }
    }

    exportSeqRef.current += 1;
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    exportLockRef.current = false;
    setExporting(false);
    checkSeqRef.current += 1;
    checkAbortRef.current?.abort();
    checkAbortRef.current = null;
    setChecking(false);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const reqBase = base;
    const scopeAtStart = activeScopeKey;

    deniedRef.current = false;
    setReport(null);
    setReportScopeKey(null);
    setDenied(false);
    setDeniedStatus(null);
    setError("");
    setExportError("");
    setExportNotice("");
    setPreviewEval(null);
    setCheckError("");
    setLoading(true);

    const params = new URLSearchParams();
    params.set("skip", String(skip));
    params.set("take", String(PAGE_TAKE));
    if (targetLocale) params.set("targetLocale", targetLocale);

    void api(
      `${reqBase}/localization/audit?${params.toString()}`,
      "GET",
      undefined,
      controller.signal,
    )
      .then((data: unknown) => {
        if (
          !mountedRef.current ||
          deniedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          reqBase !== activeBaseRef.current ||
          scopeAtStart !== latestScopeRef.current
        )
          return;
        if (!isScopedLocalizationReport(data, reqBase, targetLocale)) {
          throw new Error("Invalid localization audit response.");
        }
        setReport(data);
        setReportScopeKey(scopeAtStart);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== seqRef.current ||
          reqBase !== activeBaseRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (accessDenied(err) && isLocalizationAccessLossStatus(status)) {
          enterAccessLost(status, reqBase);
          return;
        }
        setReport(null);
        setReportScopeKey(null);
        setError(
          formatLocalizationError(err, "Could not load localization audit."),
        );
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    activeScopeKey,
    base,
    targetLocale,
    skip,
    savedRevision,
    reloadNonce,
    enterAccessLost,
  ]);

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    if (target === "denied") {
      if (!denied) return;
      pendingFocusRef.current = null;
      headingRef.current?.focus();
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
  }, [denied, loading, report, error]);

  const canExport =
    !denied &&
    !loading &&
    !error &&
    !exporting &&
    Boolean(report) &&
    reportScopeKey === activeScopeKey;

  const handleExport = useCallback(
    async (format: "csv" | "json") => {
      if (!canExport || !report || exportLockRef.current || deniedRef.current) {
        return;
      }
      exportLockRef.current = true;
      exportAbortRef.current?.abort();
      const controller = new AbortController();
      exportAbortRef.current = controller;
      const seq = ++exportSeqRef.current;
      const reqBase = base;
      const scopeSnapshot = activeScopeKey;
      const targetLocaleSnapshot = report.targetLocale;
      setExporting(true);
      setExportError("");
      setExportNotice("");
      try {
        const params = new URLSearchParams();
        params.set("format", format);
        params.set("take", "100");
        params.set("targetLocale", targetLocaleSnapshot);

        if (format === "csv") {
          const res = await fetch(
            `/api${reqBase}/localization/export?${params.toString()}`,
            {
              method: "GET",
              credentials: "include",
              headers: { "X-Requested-With": "MarketingOS" },
              signal: controller.signal,
            },
          );
          if (
            !mountedRef.current ||
            deniedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeqRef.current ||
            reqBase !== activeBaseRef.current ||
            scopeSnapshot !== latestScopeRef.current
          )
            return;
          if (isLocalizationAccessLossStatus(res.status)) {
            enterAccessLost(res.status, reqBase);
            return;
          }
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            const rawMsg =
              typeof payload?.error?.message === "string"
                ? payload.error.message
                : "";
            throw new Error(
              formatLocalizationError(
                rawMsg,
                "Localization CSV export failed.",
              ),
            );
          }
          if (!isCsvContentType(res.headers.get("content-type"))) {
            throw new Error("Localization CSV export failed.");
          }
          const rawBytes = await res.arrayBuffer();
          if (
            !mountedRef.current ||
            deniedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeqRef.current ||
            reqBase !== activeBaseRef.current ||
            scopeSnapshot !== latestScopeRef.current
          )
            return;
          const blob = new Blob([rawBytes], {
            type: "text/csv;charset=utf-8;",
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `localization-audit-${targetLocaleSnapshot.toLowerCase()}.csv`;
          a.click();
          URL.revokeObjectURL(url);
        } else {
          const payload = await api(
            `${reqBase}/localization/export?${params.toString()}`,
            "GET",
            undefined,
            controller.signal,
          );
          if (
            !mountedRef.current ||
            deniedRef.current ||
            controller.signal.aborted ||
            seq !== exportSeqRef.current ||
            reqBase !== activeBaseRef.current ||
            scopeSnapshot !== latestScopeRef.current
          )
            return;
          if (
            !isValidLocalizationExportJson(payload) ||
            !isScopedLocalizationReport(payload, reqBase, targetLocaleSnapshot)
          ) {
            throw new Error("Localization JSON export failed.");
          }
          download(
            `localization-audit-${targetLocaleSnapshot.toLowerCase()}.json`,
            payload,
          );
        }
        if (
          !mountedRef.current ||
          deniedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeqRef.current ||
          reqBase !== activeBaseRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        setExportNotice(
          `Downloaded ${format.toUpperCase()} localization readiness audit.`,
        );
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== exportSeqRef.current ||
          reqBase !== activeBaseRef.current ||
          scopeSnapshot !== latestScopeRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (accessDenied(err) && isLocalizationAccessLossStatus(status)) {
          enterAccessLost(status, reqBase);
          return;
        }
        setExportError(
          formatLocalizationError(
            err,
            "Could not export localization readiness report.",
          ),
        );
      } finally {
        if (exportAbortRef.current === controller) {
          exportAbortRef.current = null;
        }
        if (seq === exportSeqRef.current) {
          exportLockRef.current = false;
          if (mountedRef.current) {
            setExporting(false);
          }
        }
      }
    },
    [canExport, report, activeScopeKey, base, enterAccessLost],
  );

  const runPreviewCheck = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!report || !draftTitle.trim() || deniedRef.current) return;
      checkAbortRef.current?.abort();
      const controller = new AbortController();
      checkAbortRef.current = controller;
      const seq = ++checkSeqRef.current;
      const reqBase = base;
      const scopeSnapshot = activeScopeKey;
      const draftSnapshot = draftContextKey;
      setChecking(true);
      setPreviewEval(null);
      setCheckError("");
      try {
        const res = await api(
          `${reqBase}/localization/check`,
          "POST",
          {
            targetLocale: report.targetLocale,
            platform: "Instagram",
            title: draftTitle,
            hook: draftHook,
            body: draftBody,
            cta: draftCta,
          },
          controller.signal,
        );
        if (
          !mountedRef.current ||
          deniedRef.current ||
          controller.signal.aborted ||
          seq !== checkSeqRef.current ||
          reqBase !== activeBaseRef.current ||
          scopeSnapshot !== latestScopeRef.current ||
          draftSnapshot !== latestDraftContextRef.current
        )
          return;
        if (
          !isValidLocalizationCheckResponse(res) ||
          !matchesLocalizationScope(res, reqBase, "") ||
          res.evaluation.targetLocale !== report.targetLocale
        ) {
          throw new Error("Invalid localization check response.");
        }
        setPreviewEval(res.evaluation);
      } catch (err: unknown) {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          seq !== checkSeqRef.current ||
          reqBase !== activeBaseRef.current ||
          scopeSnapshot !== latestScopeRef.current ||
          draftSnapshot !== latestDraftContextRef.current
        )
          return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        const status = (err as Error & { status?: number })?.status;
        if (accessDenied(err) && isLocalizationAccessLossStatus(status)) {
          enterAccessLost(status, reqBase);
          return;
        }
        setPreviewEval(null);
        setCheckError(
          formatLocalizationError(
            err,
            "Could not evaluate localization readiness.",
          ),
        );
      } finally {
        if (checkAbortRef.current === controller) {
          checkAbortRef.current = null;
        }
        if (
          mountedRef.current &&
          seq === checkSeqRef.current &&
          reqBase === activeBaseRef.current &&
          scopeSnapshot === latestScopeRef.current &&
          draftSnapshot === latestDraftContextRef.current
        ) {
          setChecking(false);
        }
      }
    },
    [
      report,
      activeScopeKey,
      draftContextKey,
      base,
      draftTitle,
      draftHook,
      draftBody,
      draftCta,
      enterAccessLost,
    ],
  );

  if (denied) {
    return (
      <section
        ref={panelRef}
        className={`panel ${styles.panelSection}`}
        aria-labelledby={headingId}
      >
        <h3 ref={headingRef} id={headingId} tabIndex={-1}>
          Localization &amp; cultural fit
        </h3>
        <p className="muted" role="status">
          {getLocalizationAccessLossMessage(deniedStatus ?? 403)}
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
          <span className="eyebrow muted">22 · LOCALIZATION INTELLIGENCE</span>
          <h3 ref={headingRef} id={headingId} tabIndex={-1}>
            Localization &amp; cultural readiness
          </h3>
          <p className="muted">
            Adapt messaging beyond literal translation across currency,
            timezone, cultural examples, humor, terminology, CTAs, and seasonal
            events.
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
            Refresh localization audit
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("csv")}
          >
            <Download size={15} aria-hidden="true" />
            Export localization CSV
          </button>
          <button
            type="button"
            className="button"
            disabled={!canExport}
            onClick={() => void handleExport("json")}
          >
            <Download size={15} aria-hidden="true" />
            Export localization JSON
          </button>
        </div>
      </div>

      <div className={styles.fieldGroup}>
        <label htmlFor={localeSelectId}>Target market locale</label>
        <select
          id={localeSelectId}
          value={targetLocale || report?.targetLocale || "IN_EN_HINGLISH"}
          onChange={(e) => {
            setTargetLocale(e.target.value as TargetLocale);
            setSkip(0);
          }}
        >
          {(
            report?.availableLocales ?? [
              { code: "IN_EN_HINGLISH", label: "India (English / Hinglish)" },
              { code: "IN_HI", label: "India (Hindi / Devanagari)" },
              { code: "US_EN", label: "United States (English)" },
              { code: "UK_EN", label: "United Kingdom (English)" },
              { code: "UAE_EN", label: "UAE & GCC (English)" },
              { code: "SG_EN", label: "Singapore (English)" },
              { code: "EU_DE", label: "Germany / DACH (German)" },
              { code: "JP_JA", label: "Japan (Japanese)" },
            ]
          ).map((loc) => (
            <option key={loc.code} value={loc.code}>
              {loc.label}
            </option>
          ))}
        </select>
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
          Evaluating workspace drafts and seasonal context for target market…
        </p>
      )}

      {!loading && !error && report && (
        <>
          <div className={styles.statGrid}>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Average readiness</span>
              <strong className={styles.statValue}>
                {report.summary.avgReadinessScore !== null
                  ? `${report.summary.avgReadinessScore}%`
                  : "No drafts"}
              </strong>
              <small className="muted">
                {report.summary.auditedDraftCount} active content item(s)
                audited
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>
                Currency &amp; TZ alignment
              </span>
              <strong className={styles.statValue}>
                {report.profileGuide.currencyCode} ·{" "}
                {report.profileGuide.timezoneMatchesWorkspace
                  ? "TZ matched"
                  : "TZ differs"}
              </strong>
              <small className="muted">
                Workspace: {report.workspaceTimezone} · Target:{" "}
                {report.profileGuide.timezoneDisplayLabel}
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Friction flags</span>
              <strong className={styles.statValue}>
                {report.summary.currencyMismatchCount +
                  report.summary.timezoneMismatchCount +
                  report.summary.terminologyFlagCount}
              </strong>
              <small className="muted">
                {report.summary.currencyMismatchCount} currency ·{" "}
                {report.summary.timezoneMismatchCount} timezone ·{" "}
                {report.summary.terminologyFlagCount} idiom
              </small>
            </article>
            <article className={styles.statCard}>
              <span className={styles.statLabel}>Seasonal context records</span>
              <strong className={styles.statValue}>
                {report.summary.matchingSeasonalRecordsCount}
              </strong>
              <small className="muted">
                {report.summary.matchingSeasonalRecordsCount > 0
                  ? "Matched workspace Research records"
                  : "Using locale festival baseline only"}
              </small>
            </article>
          </div>

          <div className={styles.disclosureNote} role="status">
            <strong>Methodology ({report.analysisBasis}):</strong>{" "}
            {report.methodologyNotice}
          </div>

          {report.coverage?.disclosure && (
            <div className={styles.disclosureNote} role="status">
              <strong>Partial scan notice:</strong> {report.coverage.disclosure}
            </div>
          )}

          <div className={styles.guideGrid}>
            <div className={styles.guideCard}>
              <strong>Cultural references &amp; humor</strong>
              <span>{report.profileGuide.culturalGuidance}</span>
              <span className="muted">{report.profileGuide.humorGuidance}</span>
            </div>
            <div className={styles.guideCard}>
              <strong>Examples, CTA &amp; local terminology</strong>
              <span>{report.profileGuide.examplesGuidance}</span>
              <span>{report.profileGuide.ctaGuidance}</span>
              <span className="muted">
                Key terms:{" "}
                {report.profileGuide.localTerminologyExamples.join(", ")}
              </span>
            </div>
            <div className={styles.guideCard}>
              <strong>Seasonal events &amp; Brand Brain fit</strong>
              <span>
                Locale events:{" "}
                {report.profileGuide.seasonalMilestones.slice(0, 4).join(", ")}
              </span>
              <span className="muted">
                Brand market:{" "}
                {report.brandContext.declaredMarket || "Not specified"} ·
                Languages:{" "}
                {report.brandContext.declaredLanguages || "Not specified"}
              </span>
            </div>
          </div>

          {/* Interactive Adaptation Evaluator */}
          <form
            className={styles.formGrid}
            onSubmit={(e) => void runPreviewCheck(e)}
          >
            <h4>Test copy adaptation for {report.profileGuide.label}</h4>
            <div className={styles.fieldGroup}>
              <label htmlFor={titleInputId}>Draft title</label>
              <input
                id={titleInputId}
                type="text"
                required
                value={draftTitle}
                onChange={(e) => {
                  setDraftTitle(e.target.value);
                  invalidatePreviewCheck();
                }}
                placeholder="e.g. Festive skincare bundle launch"
                maxLength={200}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={hookInputId}>Hook line</label>
              <input
                id={hookInputId}
                type="text"
                value={draftHook}
                onChange={(e) => {
                  setDraftHook(e.target.value);
                  invalidatePreviewCheck();
                }}
                placeholder="e.g. Only $49 if you join our PST webinar!"
                maxLength={500}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={bodyInputId}>Body / script excerpt</label>
              <textarea
                id={bodyInputId}
                rows={2}
                value={draftBody}
                onChange={(e) => {
                  setDraftBody(e.target.value);
                  invalidatePreviewCheck();
                }}
                placeholder="Enter caption or voiceover lines to scan currency, timezone, idioms, and seasonal fit..."
                maxLength={4000}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label htmlFor={ctaInputId}>Call to action (CTA)</label>
              <input
                id={ctaInputId}
                type="text"
                value={draftCta}
                onChange={(e) => {
                  setDraftCta(e.target.value);
                  invalidatePreviewCheck();
                }}
                placeholder="e.g. Comment GUIDE below"
                maxLength={300}
              />
            </div>
            <div className={styles.chipRow}>
              <button
                type="submit"
                className="button primary"
                disabled={checking || !draftTitle.trim()}
              >
                <Globe2 size={15} aria-hidden="true" />
                Analyze localization fit
              </button>
            </div>
            {checkError && (
              <div className="alert error">
                <span role="alert">{checkError}</span>
              </div>
            )}
            {previewEval && (
              <div className={styles.disclosureNote} role="status">
                <strong>
                  Preview score: {previewEval.readinessScore}% (
                  {previewEval.readinessTier})
                </strong>
                {previewEval.issues.length > 0 ? (
                  <ul>
                    {previewEval.issues.map((iss, idx) => (
                      <li key={idx}>
                        <strong>{iss.dimension}:</strong> {iss.message}{" "}
                        <em>{iss.suggestion}</em>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    No structural currency, timezone, or idiom mismatches found.
                  </p>
                )}
              </div>
            )}
          </form>

          {/* Audited Workspace Drafts Table */}
          <div>
            <h4>Workspace draft localization readiness</h4>
            {report.items.length === 0 ? (
              <>
                <p className="muted">
                  {skip > 0
                    ? "No localization draft records remain on this page."
                    : "No active workspace drafts found to audit yet."}
                </p>
                {skip > 0 && (
                  <div className={styles.paginationRow}>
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
                      Previous drafts page
                    </button>
                    <span className="muted">
                      {report.pagination.totalCount} total draft(s)
                    </span>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className={styles.tableWrap}>
                  <table>
                    <caption className="sr-only">
                      Per-draft localization score and detected cultural,
                      currency, timezone, and CTA issues
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Content draft</th>
                        <th scope="col">Readiness</th>
                        <th scope="col">Flags detected</th>
                        <th scope="col">Primary recommendation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item) => (
                        <tr key={item.contentId}>
                          <td>
                            <strong>{item.title}</strong>
                            <div className="muted">
                              {item.platform} · {item.format}
                            </div>
                          </td>
                          <td>
                            {item.readinessScore}% ({item.readinessTier})
                          </td>
                          <td>
                            {item.issues.length === 0
                              ? "None"
                              : item.issues.map((i) => i.dimension).join(", ")}
                          </td>
                          <td>
                            {item.issues[0]?.suggestion ||
                              item.recommendations[0] ||
                              "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(skip > 0 || report.pagination.totalCount > PAGE_TAKE) && (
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
                      Previous drafts page
                    </button>
                    <span className="muted">
                      Showing {skip + 1}–{skip + report.items.length} of{" "}
                      {report.pagination.totalCount}
                    </span>
                    <button
                      ref={nextBtnRef}
                      type="button"
                      className="button"
                      disabled={!report.pagination.hasMore || loading}
                      onClick={() => {
                        pendingFocusRef.current = "next";
                        setSkip((s) => s + PAGE_TAKE);
                      }}
                    >
                      Next drafts page
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
