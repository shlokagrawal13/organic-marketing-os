"use client";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "./api-client";
import {
  DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE,
  PLATFORM_SUPPORT_JOB_KINDS,
  buildSupportReference,
  type PlatformSupportGap,
  type PlatformSupportJobKind,
  type PlatformSupportTrace,
} from "../../../packages/core/platform-support";
import {
  SUPPORT_KIND_LABELS,
  formatSupportBytes,
  formatSupportGapSeverity,
  formatSupportLinkType,
  formatSupportStatus,
  formatSupportUsd,
  parseSupportTraceForTarget,
  supportTracePath,
  supportTraceTargetKey,
  validateSupportTraceTarget,
  type SupportTraceTarget,
} from "./platform-support-model";
import { platformTime as when } from "./platform-time";
import styles from "./platform-support.module.css";

function badgeClassForSeverity(severity: PlatformSupportGap["severity"]) {
  switch (severity) {
    case "missing":
      return styles.badgeMissing;
    case "partial":
      return styles.badgePartial;
    case "notice":
      return styles.badgeNotice;
  }
}

function evidenceBadgeClass(
  status: PlatformSupportTrace["correlation"]["evidenceStatus"],
) {
  switch (status) {
    case "complete":
      return styles.badgeComplete;
    case "partial":
      return styles.badgePartial;
    case "missing":
      return styles.badgeMissing;
  }
}

function evidenceStatusLabel(
  status: PlatformSupportTrace["correlation"]["evidenceStatus"],
) {
  switch (status) {
    case "complete":
      return "Complete correlated evidence";
    case "partial":
      return "Partial history";
    case "missing":
      return "Missing linked evidence";
  }
}

type TraceState =
  | { status: "loading" }
  | { status: "missing"; message: string }
  | { status: "error"; message: string }
  | { status: "ready"; trace: PlatformSupportTrace };

export function PlatformSupportTrace({
  target,
  refreshVersion = 0,
  focusNonce = 0,
  onClose,
  onDenied,
  renderReferenceActions,
}: {
  target: SupportTraceTarget;
  refreshVersion?: number;
  focusNonce?: number;
  onClose: () => void;
  onDenied: () => void;
  renderReferenceActions?: (
    trace: PlatformSupportTrace,
    activeTargetKey: string,
  ) => ReactNode;
}) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const targetKey = supportTraceTargetKey(target);

  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: false });
  }, [focusNonce]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
    }
  }

  return (
    <section
      className={"panel " + styles.tracePanel}
      aria-labelledby={headingId}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.traceHeader}>
        <div className={styles.traceHeadingGroup}>
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>
            <Activity size={18} aria-hidden="true" />
            Job trace · {SUPPORT_KIND_LABELS[target.kind]}
          </h2>
          <p className={styles.metaBanner}>
            Read-only support trace · Explicit tenant and ID correlation only ·
            Live providers unverified
          </p>
        </div>
        <div className={styles.traceActions}>
          <button
            type="button"
            className="button"
            onClick={() => setRetryCount((n) => n + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Retry trace
          </button>
          <button type="button" className="button" onClick={onClose}>
            <X size={15} aria-hidden="true" />
            Close trace
          </button>
        </div>
      </div>

      <dl className={styles.factsGrid}>
        <div>
          <dt>Job kind</dt>
          <dd>{SUPPORT_KIND_LABELS[target.kind]}</dd>
        </div>
        <div>
          <dt>Organization ID</dt>
          <dd className={styles.mono}>{target.organizationId}</dd>
        </div>
        <div>
          <dt>Job ID</dt>
          <dd className={styles.mono}>{target.jobId}</dd>
        </div>
      </dl>

      <PlatformSupportTraceContent
        key={targetKey}
        target={target}
        targetKey={targetKey}
        refreshVersion={refreshVersion}
        retryCount={retryCount}
        onRetry={() => setRetryCount((n) => n + 1)}
        onClose={onClose}
        onDenied={onDenied}
        renderReferenceActions={renderReferenceActions}
      />
    </section>
  );
}

function PlatformSupportTraceContent({
  target,
  targetKey,
  refreshVersion,
  retryCount,
  onRetry,
  onClose,
  onDenied,
  renderReferenceActions,
}: {
  target: SupportTraceTarget;
  targetKey: string;
  refreshVersion: number;
  retryCount: number;
  onRetry: () => void;
  onClose: () => void;
  onDenied: () => void;
  renderReferenceActions?: (
    trace: PlatformSupportTrace,
    activeTargetKey: string,
  ) => ReactNode;
}) {
  const [cursors, setCursors] = useState<string[]>([]);
  const [state, setState] = useState<TraceState>({ status: "loading" });
  const activeCursor = cursors.at(-1) ?? null;

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setState({ status: "loading" });

    async function load() {
      const path = supportTracePath(
        target,
        activeCursor,
        DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE,
      );
      try {
        const raw = await api(path, "GET", undefined, controller.signal);
        if (!active || controller.signal.aborted) {
          return;
        }
        const parsed = parseSupportTraceForTarget(target, raw);
        if (!active || controller.signal.aborted) {
          return;
        }
        setState({ status: "ready", trace: parsed });
      } catch (err) {
        if (!active || controller.signal.aborted) {
          return;
        }
        const status = (err as { status?: number }).status;
        if (status === 401 || status === 403) {
          setState({ status: "loading" });
          onDenied();
          return;
        }
        if (status === 404) {
          setState({
            status: "missing",
            message:
              "No matching job record was found for this exact kind, organization UUID, and job UUID. No cross-tenant fallback was used.",
          });
          return;
        }
        setState({
          status: "error",
          message: "Could not load the job trace. Try again.",
        });
      }
    }

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    target.kind,
    target.organizationId,
    target.jobId,
    activeCursor,
    refreshVersion,
    retryCount,
    onDenied,
  ]);

  const page = cursors.length + 1;

  return (
    <>
      {state.status === "loading" && (
        <p role="status" className={styles.sectionBlock}>
          Loading job trace…
        </p>
      )}

      {state.status === "missing" && (
        <div role="status" className={styles.sectionBlock}>
          <p className={styles.badgeMissing}>Job target not found</p>
          <p>{state.message}</p>
          <div className={styles.stateActions}>
            <button type="button" className="button" onClick={onRetry}>
              Retry
            </button>
            <button type="button" className="button" onClick={onClose}>
              Return to list
            </button>
          </div>
        </div>
      )}

      {state.status === "error" && (
        <div role="alert" className={"alert error " + styles.sectionBlock}>
          <p>
            <CircleAlert size={16} aria-hidden="true" /> {state.message}
          </p>
          <div className={styles.stateActions}>
            <button type="button" className="button" onClick={onRetry}>
              Retry
            </button>
            {activeCursor && (
              <button
                type="button"
                className="button"
                onClick={() => setCursors((prev) => prev.slice(0, -1))}
              >
                Previous audit page
              </button>
            )}
          </div>
        </div>
      )}

      {state.status === "ready" && (
        <ReadyTraceBody
          trace={state.trace}
          activeTargetKey={targetKey}
          page={page}
          onPrevious={() => setCursors((prev) => prev.slice(0, -1))}
          onNext={(cursor) => setCursors((prev) => [...prev, cursor])}
          onResetPagination={() => setCursors([])}
          renderReferenceActions={renderReferenceActions}
        />
      )}
    </>
  );
}

function SupportReferenceCard({
  trace,
  activeTargetKey,
}: {
  trace: PlatformSupportTrace;
  activeTargetKey: string;
}) {
  const mountedRef = useRef(true);
  const currentKeyRef = useRef(activeTargetKey);
  currentKeyRef.current = activeTargetKey;

  const [copyResult, setCopyResult] = useState<
    | { status: "idle" }
    | { status: "copied"; reference: string }
    | { status: "denied"; reference: string }
  >({ status: "idle" });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function handleCopyReference() {
    const capturedKey = currentKeyRef.current;
    const reference = buildSupportReference(trace);
    const clipboard =
      typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      if (mountedRef.current && currentKeyRef.current === capturedKey) {
        setCopyResult({ status: "denied", reference });
      }
      return;
    }
    try {
      await clipboard.writeText(reference);
      if (mountedRef.current && currentKeyRef.current === capturedKey) {
        setCopyResult({ status: "copied", reference });
      }
    } catch {
      if (mountedRef.current && currentKeyRef.current === capturedKey) {
        setCopyResult({ status: "denied", reference });
      }
    }
  }

  return (
    <div className={styles.sectionBlock}>
      <h3>Support reference</h3>
      <div className={styles.referenceBox}>
        <p className={styles.metaBanner}>
          Copies a short allowlisted identifier summary on explicit request
          only. No automatic clipboard writes or external sharing are performed.
        </p>
        <div className={styles.stateActions}>
          <button
            type="button"
            className="button"
            onClick={() => void handleCopyReference()}
          >
            <Copy size={15} aria-hidden="true" />
            Copy support reference
          </button>
        </div>
        {copyResult.status === "copied" && (
          <>
            <p role="status">Copied allowlisted support reference.</p>
            <code className={styles.referenceCode}>{copyResult.reference}</code>
          </>
        )}
        {copyResult.status === "denied" && (
          <>
            <p role="alert" className="alert error">
              Clipboard permission was denied or unavailable. No external
              sharing occurred; copy the allowlisted reference below manually if
              needed.
            </p>
            <code className={styles.referenceCode}>{copyResult.reference}</code>
          </>
        )}
      </div>
    </div>
  );
}

function ReadyTraceBody({
  trace,
  activeTargetKey,
  page,
  onPrevious,
  onNext,
  onResetPagination,
  renderReferenceActions,
}: {
  trace: PlatformSupportTrace;
  activeTargetKey: string;
  page: number;
  onPrevious: () => void;
  onNext: (cursor: string) => void;
  onResetPagination: () => void;
  renderReferenceActions?: (
    trace: PlatformSupportTrace,
    activeTargetKey: string,
  ) => ReactNode;
}) {
  const { job, related, correlation, auditTrail, target } = trace;
  const currentStatus =
    job.kind === "media" || job.kind === "reservations"
      ? job.state
      : job.status;

  return (
    <>
      <div className={styles.sectionBlock}>
        <div className={styles.badgeRow}>
          <span className={evidenceBadgeClass(correlation.evidenceStatus)}>
            <ShieldCheck size={14} aria-hidden="true" />
            {evidenceStatusLabel(correlation.evidenceStatus)}
          </span>
          <span className={styles.badgeNotice}>
            Status: {formatSupportStatus(currentStatus)}
          </span>
          {"stuck" in job && job.stuck && (
            <span className={styles.badgeMissing}>Stalled</span>
          )}
          {"hasError" in job && job.hasError && (
            <span className={styles.badgeNotice}>
              Error recorded (raw message withheld)
            </span>
          )}
        </div>

        <dl className={styles.factsGrid}>
          <div>
            <dt>Organization</dt>
            <dd>{target.organizationName}</dd>
          </div>
          {"actorId" in job && (
            <div>
              <dt>Actor ID</dt>
              <dd className={styles.mono}>{job.actorId}</dd>
            </div>
          )}
          <div>
            <dt>Created (UTC)</dt>
            <dd>{when(job.createdAt)}</dd>
          </div>
          {"startedAt" in job && (
            <div>
              <dt>Started (UTC)</dt>
              <dd>{job.startedAt ? when(job.startedAt) : "Not started"}</dd>
            </div>
          )}
          {"heartbeatAt" in job && (
            <div>
              <dt>Last heartbeat (UTC)</dt>
              <dd>
                {job.heartbeatAt ? when(job.heartbeatAt) : "None recorded"}
              </dd>
            </div>
          )}
          {"completedAt" in job && (
            <div>
              <dt>Completed (UTC)</dt>
              <dd>
                {job.completedAt ? when(job.completedAt) : "Not completed"}
              </dd>
            </div>
          )}
          {job.kind === "renders" && (
            <>
              <div>
                <dt>Content / Revision</dt>
                <dd className={styles.mono}>
                  {job.contentId
                    ? job.contentId + " · rev " + job.contentRevision
                    : "Content unavailable"}
                </dd>
              </div>
              <div>
                <dt>Pipeline stage</dt>
                <dd>
                  {job.stage ?? "None"} ({job.progress}% · {job.reusedScenes}/
                  {job.totalScenes} scenes reused)
                </dd>
              </div>
              <div>
                <dt>Output artifacts</dt>
                <dd>
                  Video: {job.hasOutputVideo ? "Recorded" : "None"} · Thumbnail:{" "}
                  {job.hasThumbnail ? "Recorded" : "None"} · Captions:{" "}
                  {job.hasCaptions ? "Recorded" : "None"} (
                  {formatSupportBytes(job.outputBytes)})
                </dd>
              </div>
            </>
          )}
          {job.kind === "ai" && (
            <>
              <div>
                <dt>Task</dt>
                <dd>{job.task}</dd>
              </div>
              <div>
                <dt>Attempts</dt>
                <dd>{job.attempts}</dd>
              </div>
              <div>
                <dt>Dispatched (UTC)</dt>
                <dd>
                  {job.dispatchedAt ? when(job.dispatchedAt) : "Not dispatched"}
                </dd>
              </div>
            </>
          )}
          {job.kind === "media" && (
            <>
              <div>
                <dt>Quoted / Actual cost</dt>
                <dd>
                  {formatSupportUsd(job.quotedCostUsd)} ({job.quotedCredits}{" "}
                  credits) · Actual:{" "}
                  {job.costStatus === "unknown"
                    ? "Unknown"
                    : formatSupportUsd(job.actualCostUsd)}
                </dd>
              </div>
              <div>
                <dt>Attached revision</dt>
                <dd>
                  {job.attachedRevision !== null
                    ? `Revision ${job.attachedRevision}`
                    : "Not attached"}
                </dd>
              </div>
              <div>
                <dt>Retained private output</dt>
                <dd>
                  {job.hasRetainedOutput
                    ? "Present (object key withheld)"
                    : "None"}
                </dd>
              </div>
            </>
          )}
          {job.kind === "publications" && (
            <>
              <div>
                <dt>Attempt version</dt>
                <dd>v{job.version}</dd>
              </div>
              <div>
                <dt>Outcome code</dt>
                <dd>{job.outcomeCode ?? "None recorded"}</dd>
              </div>
              <div>
                <dt>Verified intent ID</dt>
                <dd className={styles.mono}>
                  {job.intentId ?? "Unverified or missing"}
                </dd>
              </div>
              <div>
                <dt>Verified connection ID</dt>
                <dd className={styles.mono}>
                  {job.connectionId ?? "Unverified or missing"}
                </dd>
              </div>
              <div>
                <dt>Historical content target</dt>
                <dd className={styles.mono}>
                  {job.contentId
                    ? `${job.contentId} · rev ${job.contentRevision}`
                    : `Content unverified · rev ${job.contentRevision}`}
                </dd>
              </div>
              <div>
                <dt>Payload & provider artifacts</dt>
                <dd>
                  Media: {formatSupportBytes(job.mediaBytes)}
                  {job.hasMediaDigest ? " (digest recorded)" : ""} · Policy
                  snapshot: {job.hasPolicySnapshot ? "Recorded" : "None"} ·
                  Upload session: {job.hasUploadSession ? "Encrypted" : "None"}{" "}
                  · Provider IDs:{" "}
                  {job.hasProviderRequestId || job.hasProviderPostId
                    ? "Recorded (withheld)"
                    : "None"}
                </dd>
              </div>
            </>
          )}
          {job.kind === "reservations" && (
            <>
              <div>
                <dt>Credits breakdown</dt>
                <dd>
                  {job.credits} reserved · {job.consumed} consumed ·{" "}
                  {job.remainingHeldCredits} held
                </dd>
              </div>
              <div>
                <dt>Reference source</dt>
                <dd>{job.referenceSource}</dd>
              </div>
              <div>
                <dt>Resolution eligibility</dt>
                <dd>
                  {job.resolvable
                    ? "Resolvable in credit review queue"
                    : `Blocked (${job.resolveBlockedReason ?? "Not resolvable"})`}
                </dd>
              </div>
              <div>
                <dt>Resolved (UTC)</dt>
                <dd>{job.resolvedAt ? when(job.resolvedAt) : "Unresolved"}</dd>
              </div>
            </>
          )}
        </dl>
      </div>

      <SupportReferenceCard
        key={`${activeTargetKey}:${trace.generatedAt}`}
        trace={trace}
        activeTargetKey={activeTargetKey}
      />

      {renderReferenceActions && renderReferenceActions(trace, activeTargetKey)}

      <div className={styles.sectionBlock}>
        <h3>Evidence completeness & redactions</h3>
        <p className={styles.metaBanner}>
          Trace generated {when(trace.generatedAt)} · Withheld sensitive fields:{" "}
          {correlation.withheldFields.join(", ")}
        </p>
        {correlation.gaps.length === 0 ? (
          <p role="status">
            No missing links or partial history gaps detected for explicit ID
            correlations.
          </p>
        ) : (
          <ul className={styles.gapList}>
            {correlation.gaps.map((gap) => (
              <li key={gap.code} className={styles.gapItem}>
                <span className={badgeClassForSeverity(gap.severity)}>
                  {formatSupportGapSeverity(gap.severity)}
                </span>
                <span>{gap.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {related.kind === "renders" && (
        <div className={styles.sectionBlock}>
          <h3>Related render evidence</h3>
          {related.content ? (
            <dl className={styles.factsGrid}>
              <div>
                <dt>Owned content ID</dt>
                <dd className={styles.mono}>{related.content.id}</dd>
              </div>
              <div>
                <dt>Content status & revision</dt>
                <dd>
                  {formatSupportStatus(related.content.status)} · current rev{" "}
                  {related.content.revision} (
                  {related.content.revisionMatchesJob
                    ? "matches render job"
                    : "revision changed since render"}
                  )
                </dd>
              </div>
              <div>
                <dt>Platform / format</dt>
                <dd>
                  {related.content.platform} · {related.content.format}
                </dd>
              </div>
              <div>
                <dt>Content version snapshot</dt>
                <dd>
                  {related.contentVersion ? (
                    <span className={styles.mono}>
                      {related.contentVersion.id} (rev{" "}
                      {related.contentVersion.revision})
                    </span>
                  ) : (
                    "No matching content version found"
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <p role="status">
              No same-organization content record is linked to this render job.
            </p>
          )}

          <h3>Input assets ({related.inputsTotalCount})</h3>
          {related.inputs.length === 0 ? (
            <p>No verified input assets linked to this render.</p>
          ) : (
            <ul className={styles.listStack}>
              {related.inputs.map((asset) => (
                <li key={asset.assetId} className={styles.cardItem}>
                  <div className={styles.cardLine}>
                    <strong>
                      {asset.kind} · {asset.mimeType}
                    </strong>
                    <span>
                      {formatSupportBytes(asset.bytes)}
                      {asset.archivedAt ? " · Archived" : ""}
                    </span>
                  </div>
                  <small className={styles.mono}>Asset {asset.assetId}</small>
                </li>
              ))}
            </ul>
          )}

          <h3>Linked publications ({related.publicationsTotalCount})</h3>
          {related.publications.length === 0 ? (
            <p>No publication intents linked to this exact content revision.</p>
          ) : (
            <ul className={styles.listStack}>
              {related.publications.map((pub) => (
                <li key={pub.intentId} className={styles.cardItem}>
                  <div className={styles.cardLine}>
                    <strong>
                      {pub.platform} · {formatSupportStatus(pub.status)}
                    </strong>
                    <span>
                      {pub.attempt
                        ? `Attempt v${pub.attempt.version}: ${formatSupportStatus(pub.attempt.status)}${pub.attempt.outcomeCode ? ` (${pub.attempt.outcomeCode})` : ""}`
                        : "No attempt recorded"}
                    </span>
                  </div>
                  <small className={styles.mono}>
                    Intent {pub.intentId} · rev {pub.contentRevision}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {related.kind === "ai" && (
        <div className={styles.sectionBlock}>
          <h3>Provider usage attempts ({related.usageTotalCount})</h3>
          {related.usageAttempts.length === 0 ? (
            <p>No provider usage attempts recorded for this job.</p>
          ) : (
            <ul className={styles.listStack}>
              {related.usageAttempts.map((u) => (
                <li key={u.id} className={styles.cardItem}>
                  <div className={styles.cardLine}>
                    <strong>
                      {u.aiProvider} · {u.model} ({u.qualityTier})
                    </strong>
                    <span>
                      {u.unknownOutcome
                        ? "Outcome unknown"
                        : u.success
                          ? "Succeeded"
                          : "Failed"}
                      {u.failureCode ? ` · ${u.failureCode}` : ""}
                    </span>
                  </div>
                  <small>
                    {when(u.createdAt)} · {u.latencyMs}ms · Cost:{" "}
                    {formatSupportUsd(u.estimatedCostUsd)}
                    {u.fallback ? " · Fallback" : ""}
                  </small>
                </li>
              ))}
            </ul>
          )}

          <h3>Workflow agent run</h3>
          {!related.agentRun ? (
            <p>No verified workflow agent run linked to this job.</p>
          ) : (
            <div className={styles.cardItem}>
              <div className={styles.cardLine}>
                <strong>
                  {related.agentRun.graphVersion} ·{" "}
                  {formatSupportStatus(related.agentRun.state)}
                </strong>
                <span>{related.agentRun.stepsTotalCount} steps</span>
              </div>
              <small className={styles.mono}>Run {related.agentRun.id}</small>
              <ul className={styles.listStack}>
                {related.agentRun.steps.map((step) => (
                  <li key={step.id} className={styles.cardLine}>
                    <span>
                      #{step.sequence + 1} {step.key} ({step.role}/{step.kind})
                    </span>
                    <strong>{formatSupportStatus(step.state)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <CreditSection
            reservation={related.creditReservation}
            entries={related.creditEntries}
            totalEntries={related.creditEntriesTotalCount}
          />
        </div>
      )}

      {related.kind === "media" && (
        <div className={styles.sectionBlock}>
          <h3>Linked generated asset</h3>
          {!related.asset ? (
            <p>No verified generated asset is attached to this job.</p>
          ) : (
            <dl className={styles.factsGrid}>
              <div>
                <dt>Asset ID</dt>
                <dd className={styles.mono}>{related.asset.id}</dd>
              </div>
              <div>
                <dt>Kind / MIME</dt>
                <dd>
                  {related.asset.kind} · {related.asset.mimeType}
                </dd>
              </div>
              <div>
                <dt>Size</dt>
                <dd>{formatSupportBytes(related.asset.bytes)}</dd>
              </div>
              <div>
                <dt>Created (UTC)</dt>
                <dd>{when(related.asset.createdAt)}</dd>
              </div>
            </dl>
          )}

          <CreditSection
            reservation={related.creditReservation}
            entries={related.creditEntries}
            totalEntries={related.creditEntriesTotalCount}
          />
        </div>
      )}

      {related.kind === "publications" && job.kind === "publications" && (
        <div className={styles.sectionBlock}>
          <h3>Publication preparation & target evidence</h3>
          <dl className={styles.factsGrid}>
            <div>
              <dt>Preparation intent</dt>
              <dd>
                {related.intent ? (
                  <span className={styles.mono}>
                    {related.intent.id} · {related.intent.platform} ·{" "}
                    {formatSupportStatus(related.intent.status)} (rev{" "}
                    {related.intent.contentRevision})
                  </span>
                ) : related.intentMismatched ? (
                  "Mismatched intent withheld"
                ) : (
                  "Intent missing or foreign"
                )}
              </dd>
            </div>
            <div>
              <dt>Social connection</dt>
              <dd>
                {related.connection ? (
                  <span className={styles.mono}>
                    {related.connection.id} ·{" "}
                    {related.connection.socialProvider} ·{" "}
                    {related.connection.revokedAt
                      ? `Revoked (${when(related.connection.revokedAt)})`
                      : "Active"}
                  </span>
                ) : (
                  "Connection missing or foreign (tokens withheld)"
                )}
              </dd>
            </div>
            <div>
              <dt>Historical content version</dt>
              <dd>
                {related.contentVersion ? (
                  <span className={styles.mono}>
                    {related.contentVersion.id} (rev{" "}
                    {related.contentVersion.revision} · actor{" "}
                    {related.contentVersion.actorId})
                  </span>
                ) : (
                  `No matching historical ContentVersion for rev ${job.contentRevision}`
                )}
              </dd>
            </div>
            <div>
              <dt>Current content item (reference only)</dt>
              <dd>
                {related.content ? (
                  <span className={styles.mono}>
                    {related.content.id} ·{" "}
                    {formatSupportStatus(related.content.status)} · current rev{" "}
                    {related.content.revision} (
                    {related.content.revisionMatchesAttempt
                      ? "matches attempt revision"
                      : `superseded attempt rev ${job.contentRevision}; current content not substituted`}
                    )
                  </span>
                ) : (
                  "No owned content item verified"
                )}
              </dd>
            </div>
            <div>
              <dt>Policy review</dt>
              <dd>
                {related.policyReview ? (
                  <span className={styles.mono}>
                    {related.policyReview.id} ·{" "}
                    {related.policyReview.policyVersion} (rev{" "}
                    {related.policyReview.contentRevision}
                    {related.policyReview.expiredAtAttemptCreation
                      ? " · Expired at attempt creation"
                      : ""}
                    )
                  </span>
                ) : related.policyReviewMissingOrMismatched ? (
                  "Mismatched policy review withheld"
                ) : (
                  "None recorded"
                )}
              </dd>
            </div>
            <div>
              <dt>Linked render job</dt>
              <dd>
                {related.render ? (
                  <span className={styles.mono}>
                    {related.render.id} ·{" "}
                    {formatSupportStatus(related.render.status)} · rev{" "}
                    {related.render.contentRevision}
                  </span>
                ) : related.renderMissingOrMismatched ? (
                  "Missing or mismatched render withheld"
                ) : (
                  "None linked"
                )}
              </dd>
            </div>
            <div>
              <dt>Publication schedule</dt>
              <dd>
                {related.schedule ? (
                  <span className={styles.mono}>
                    {related.schedule.id} ·{" "}
                    {formatSupportStatus(related.schedule.status)} · due{" "}
                    {when(related.schedule.dueAt)} (
                    {related.schedule.linkBasis === "attempt_and_intent"
                      ? "matched by attempt & intent"
                      : "matched by intent"}
                    )
                  </span>
                ) : related.scheduleMismatchedOrAmbiguous ? (
                  "Mismatched or ambiguous schedule withheld"
                ) : (
                  "None linked"
                )}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {related.kind === "reservations" && (
        <div className={styles.sectionBlock}>
          <h3>Linked job & ownership check</h3>
          {!related.linkedJob ? (
            <p role="status">
              {related.ambiguousJobLinksExcluded
                ? "Both AI and media job links referenced this reservation; ambiguous links and their IDs were excluded."
                : related.foreignOrMismatchedJobExcludedCount > 0
                  ? "Linked AI or media job failed workspace ownership or writer reference checks and was excluded with its ID."
                  : related.linkStatus === "unlinked"
                    ? "Reservation source is neither text AI nor media generation; no linked job exists."
                    : "No matching verified AI or media job record was found."}
            </p>
          ) : related.linkedJob.kind === "ai" ? (
            <dl className={styles.factsGrid}>
              <div>
                <dt>Linked text AI job</dt>
                <dd className={styles.mono}>{related.linkedJob.id}</dd>
              </div>
              <div>
                <dt>Task & job status</dt>
                <dd>
                  {related.linkedJob.task} ·{" "}
                  {formatSupportStatus(related.linkedJob.status)} (
                  {related.linkedJob.attempts} attempts)
                  {related.linkedJob.hasError
                    ? " · Error recorded (raw withheld)"
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Usage & estimated cost</dt>
                <dd>
                  {related.linkedJob.usageTotalCount} attempts · Est.:{" "}
                  {formatSupportUsd(related.linkedJob.estimatedCostUsd)}
                  {related.linkedJob.hasUnknownProviderOutcome
                    ? " · Unknown provider outcome"
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Job timestamps (UTC)</dt>
                <dd>
                  {when(related.linkedJob.createdAt)} ·{" "}
                  {related.linkedJob.completedAt
                    ? when(related.linkedJob.completedAt)
                    : "Not completed"}
                </dd>
              </div>
            </dl>
          ) : (
            <dl className={styles.factsGrid}>
              <div>
                <dt>Linked media job</dt>
                <dd className={styles.mono}>{related.linkedJob.id}</dd>
              </div>
              <div>
                <dt>Media state</dt>
                <dd>
                  {formatSupportStatus(related.linkedJob.state)}
                  {related.linkedJob.hasError
                    ? " · Error recorded (raw withheld)"
                    : ""}
                  {related.linkedJob.hasRetainedOutput
                    ? " · Output retained (key withheld)"
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Quoted / Actual cost</dt>
                <dd>
                  {formatSupportUsd(related.linkedJob.quotedCostUsd)} (
                  {related.linkedJob.quotedCredits} quoted credits) · Actual:{" "}
                  {related.linkedJob.costStatus === "unknown"
                    ? "Unknown"
                    : formatSupportUsd(related.linkedJob.actualCostUsd)}
                </dd>
              </div>
              <div>
                <dt>Job timestamps (UTC)</dt>
                <dd>
                  {when(related.linkedJob.createdAt)} ·{" "}
                  {related.linkedJob.completedAt
                    ? when(related.linkedJob.completedAt)
                    : "Not completed"}
                </dd>
              </div>
            </dl>
          )}

          <h3>Current workspace credit balance (current state)</h3>
          {!related.currentAccountBalance ? (
            <p>No workspace credit account record found.</p>
          ) : (
            <dl className={styles.factsGrid}>
              <div>
                <dt>Available balance</dt>
                <dd>{related.currentAccountBalance.available} credits</dd>
              </div>
              <div>
                <dt>Reserved balance</dt>
                <dd>{related.currentAccountBalance.reserved} credits</dd>
              </div>
              <div>
                <dt>Account revision</dt>
                <dd>
                  v{related.currentAccountBalance.revision} · updated{" "}
                  {when(related.currentAccountBalance.updatedAt)}
                </dd>
              </div>
            </dl>
          )}

          <h3>
            Verified reservation ledger entries ({related.entriesTotalCount})
          </h3>
          <p className={styles.metaBanner}>
            Reserve entry: {related.hasReserveEntry ? "Present" : "Missing"} ·
            Settlement entry:{" "}
            {related.hasSettlementEntry ? "Present" : "Missing"}
            {related.mismatchedEntriesExcludedCount > 0
              ? ` · ${related.mismatchedEntriesExcludedCount} mismatched entries excluded`
              : ""}{" "}
            (ledger reason free text withheld)
          </p>
          <CreditLedgerList entries={related.ledgerEntries} />
        </div>
      )}

      <div className={styles.sectionBlock}>
        <h3>Correlated audit events ({auditTrail.totalCount})</h3>
        <p role="status" className={styles.metaBanner}>
          Page {page} · Chronological explicit entity-linked events only (event
          payloads withheld)
        </p>

        {auditTrail.cursorInvalidOrOutOfScope ? (
          <div role="status">
            <p>
              The requested audit cursor did not match an entry in this job
              trace.
            </p>
            <button
              type="button"
              className="button"
              onClick={onResetPagination}
            >
              Return to first audit page
            </button>
          </div>
        ) : auditTrail.items.length === 0 ? (
          <p>
            {page > 1
              ? "No more correlated audit entries on this page."
              : "No explicit job-linked audit log entries exist."}
          </p>
        ) : (
          <ul className={styles.listStack}>
            {auditTrail.items.map((item) => (
              <li key={item.id} className={styles.cardItem}>
                <div className={styles.cardLine}>
                  <strong>{item.action}</strong>
                  <span className={styles.badgeNotice}>
                    {formatSupportLinkType(item.linkType)}
                  </span>
                </div>
                <small>
                  {when(item.createdAt)} · Actor{" "}
                  <span className={styles.mono}>{item.actorId}</span> · Details{" "}
                  {item.hasDetail ? "Withheld" : "None"}
                </small>
                <small className={styles.mono}>
                  Audit {item.id}
                  {item.entityId ? ` · Entity ${item.entityId}` : ""}
                </small>
              </li>
            ))}
          </ul>
        )}

        {(page > 1 || auditTrail.hasMore) && (
          <div className={styles.stateActions}>
            <button
              type="button"
              className="button"
              disabled={page <= 1}
              onClick={onPrevious}
            >
              <ChevronLeft size={15} aria-hidden="true" />
              Previous audit page
            </button>
            <button
              type="button"
              className="button"
              disabled={!auditTrail.hasMore || !auditTrail.nextCursor}
              onClick={() =>
                auditTrail.nextCursor && onNext(auditTrail.nextCursor)
              }
            >
              Next audit page
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function CreditLedgerList({
  entries,
}: {
  entries: Array<{
    id: string;
    kind: string;
    sequence: number;
    availableDelta: number;
    reservedDelta: number;
    availableAfter: number;
    reservedAfter: number;
    actorId: string | null;
    createdAt: string;
  }>;
}) {
  if (entries.length === 0) {
    return <small>No matching credit ledger entries recorded.</small>;
  }
  return (
    <ul className={styles.listStack}>
      {entries.map((entry) => (
        <li key={entry.id} className={styles.cardLine}>
          <span>
            #{entry.sequence} · {entry.kind} ({when(entry.createdAt)})
          </span>
          <span>
            Avail {entry.availableDelta >= 0 ? "+" : ""}
            {entry.availableDelta} · Reserved{" "}
            {entry.reservedDelta >= 0 ? "+" : ""}
            {entry.reservedDelta}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CreditSection({
  reservation,
  entries,
  totalEntries,
}: {
  reservation: {
    id: string;
    state: string;
    credits: number;
    consumed: number;
    referenceSource: string;
    createdAt: string;
    resolvedAt: string | null;
  } | null;
  entries: Array<{
    id: string;
    kind: string;
    sequence: number;
    availableDelta: number;
    reservedDelta: number;
    availableAfter: number;
    reservedAfter: number;
    actorId: string | null;
    createdAt: string;
  }>;
  totalEntries: number;
}) {
  return (
    <>
      <h3>Credit reservation & ledger ({totalEntries})</h3>
      {!reservation ? (
        <p>No credit reservation recorded for this job.</p>
      ) : (
        <div className={styles.cardItem}>
          <div className={styles.cardLine}>
            <strong>
              Reservation {formatSupportStatus(reservation.state)}
            </strong>
            <span>
              {reservation.credits} quoted · {reservation.consumed} consumed
            </span>
          </div>
          <small className={styles.mono}>
            Reservation {reservation.id} · source {reservation.referenceSource}
          </small>
          <CreditLedgerList entries={entries} />
        </div>
      )}
    </>
  );
}

export function PlatformSupportLookup({
  defaultKind,
  defaultOrganizationId,
  onOpenTrace,
}: {
  defaultKind?: PlatformSupportJobKind;
  defaultOrganizationId?: string;
  onOpenTrace: (
    target: SupportTraceTarget,
    trigger: HTMLButtonElement | null,
  ) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<string>(defaultKind ?? "ai");
  const [organizationId, setOrganizationId] = useState(
    defaultOrganizationId ?? "",
  );
  const [jobId, setJobId] = useState("");
  const [error, setError] = useState("");
  const submitRef = useRef<HTMLButtonElement>(null);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const checked = validateSupportTraceTarget({ kind, organizationId, jobId });
    if (!checked.target) {
      setError(checked.error);
      return;
    }
    setError("");
    onOpenTrace(checked.target, submitRef.current);
  }

  return (
    <div className={styles.lookupWrapper}>
      <button
        type="button"
        className={styles.lookupToggle}
        aria-expanded={open}
        onClick={() => {
          setOpen((was) => {
            const next = !was;
            if (next) {
              if (defaultKind) setKind(defaultKind);
              if (!organizationId.trim() && defaultOrganizationId) {
                setOrganizationId(defaultOrganizationId);
              }
            }
            return next;
          });
          setError("");
        }}
      >
        <Search size={15} aria-hidden="true" />
        Investigate job by ID
      </button>
      {open && (
        <form
          className={styles.lookupForm}
          aria-label="Job trace lookup"
          onSubmit={handleSubmit}
        >
          <label>
            Job kind
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {PLATFORM_SUPPORT_JOB_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SUPPORT_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Organization UUID
            <input
              autoComplete="off"
              spellCheck={false}
              placeholder="Workspace UUID"
              value={organizationId}
              onChange={(e) => setOrganizationId(e.target.value)}
            />
          </label>
          <label>
            Job UUID
            <input
              autoComplete="off"
              spellCheck={false}
              placeholder="Exact job UUID"
              value={jobId}
              onChange={(e) => setJobId(e.target.value)}
            />
          </label>
          <button ref={submitRef} type="submit" className="button">
            Load trace
          </button>
          {error && (
            <p role="alert" className="alert error">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
