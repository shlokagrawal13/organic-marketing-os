"use client";
import { useRef, useState } from "react";
import {
  Activity,
  ChartNoAxesColumn,
  ReceiptText,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Building2,
  Users,
  ClipboardList,
  Coins,
  Database,
  Layers3,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import {
  PlatformRead,
  PlatformPages,
  PageControls,
  type Paging,
} from "./platform-read";
import { PlatformStorage } from "./platform-storage";
import { PlatformActivity } from "./platform-activity";
import { PlatformBilling } from "./platform-billing";
import { PlatformSummary } from "./platform-summary";
import { PlatformDirectory } from "./platform-directory";
import { PlatformCreditReview } from "./platform-credit-review";
import type { Directory } from "./platform-directory-model";
import {
  PLATFORM_JOB_DOMAINS,
  STUCK_STATUS_BY_DOMAIN,
  type PlatformJobDomain,
} from "../../../packages/core/platform-operations";
import {
  defaults,
  estimatedCost,
  queuedTotal,
  jobStatuses,
  operationsQuery,
  parseOperations,
  auditActorPath,
  readAuditActor,
  queues,
  type Filters,
  type Health,
  type OperationsResult,
  type Section,
} from "./platform-operations-model";
import { platformTime as when } from "./platform-time";
import {
  PlatformSupportLookup,
  PlatformSupportTrace,
} from "./platform-support";
import {
  auditRowTraceTarget,
  jobRowTraceTarget,
  supportTraceTargetKey,
  type SupportTraceTarget,
} from "./platform-support-model";
import styles from "./platform-operations.module.css";

type Inspect = (
  domain: PlatformJobDomain,
  filter?: Partial<Pick<Filters, "status" | "onlyStuck">>,
) => void;
const number = (value: number) => value.toLocaleString("en-US");
const calls = (count: number) =>
  number(count) + (count === 1 ? " call" : " calls");
const statusLabel = (value: string) =>
  value[0] + value.slice(1).toLowerCase().replaceAll("_", " ");

function TextCreditPolicy({
  policy,
}: {
  policy: NonNullable<Health["infrastructure"]["textCreditPolicy"]>;
}) {
  const active = policy.mode === "credits";
  return (
    <section
      className={"panel " + styles.box}
      aria-label="Text AI credit settings"
    >
      <h2>Text AI credits</h2>
      <p>
        {active
          ? "Credit billing. New jobs reserve the listed credits."
          : "Self-hosted. These rates are inactive. Provider costs may still apply."}
      </p>
      {(["strategy", "content", "scene"] as const).map((task) => (
        <div className={styles.line} key={task}>
          <b>{statusLabel(task)}</b>
          <span>
            {number(policy.prices[task])}{" "}
            {policy.prices[task] === 1 ? "credit" : "credits"}
          </span>
        </div>
      ))}
      {active && (
        <div className={styles.line}>
          <b>Low balance alert</b>
          <span>
            {policy.lowBalanceThreshold === 0
              ? "At zero balance"
              : number(policy.lowBalanceThreshold) + " credits or less"}
          </span>
        </div>
      )}
    </section>
  );
}
function MediaPresets({
  presets,
}: {
  presets: NonNullable<Health["infrastructure"]["mediaPresets"]>;
}) {
  return (
    <section
      className={"panel " + styles.box}
      aria-label="Media generation settings"
    >
      <h2>Media generation</h2>
      <p>
        API configuration only. Generation also depends on workspace access,
        storage and worker availability. No live request was sent.
      </p>
      {(["image", "video", "voice"] as const).map((kind) => {
        const preset = presets[kind];
        return (
          <div className={styles.line} key={kind}>
            <b>{{ image: "Image", video: "Video", voice: "Voice" }[kind]}</b>
            {preset.state === "configured" ? (
              <div>
                <span>Configured</span>
                <small>
                  Plans:{" "}
                  {preset.plans
                    .map(
                      (plan) =>
                        ({
                          free: "Free",
                          starter: "Starter",
                          growth: "Growth",
                          self_hosted: "Self-hosted",
                        })[plan],
                    )
                    .join(", ")}
                </small>
                {"editing" in preset && (
                  <small>
                    Image editing: {preset.editing ? "Configured" : "Off"}
                  </small>
                )}
              </div>
            ) : (
              <span>
                {
                  {
                    disabled: "Disabled",
                    invalid_switch: "Disabled (invalid switch)",
                    missing_key: "Missing provider key",
                    missing_model: "Model not set",
                    invalid_preset: "Invalid preset",
                  }[preset.state]
                }
              </span>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Overview({ health, inspect }: { health: Health; inspect: Inspect }) {
  const {
    infrastructure: infra,
    queues: q,
    aiSpend: { totals, byModel },
  } = health;
  const depth = queuedTotal(health.queueAge);
  const workers = infra.workers;
  const services = [
    { label: "PostgreSQL", ok: infra.databaseReady },
    { label: "Redis", ok: infra.redisReady },
    {
      label: "Text AI worker",
      ok: workers.ai.alive,
      beat: workers.ai.lastHeartbeatAt,
    },
    {
      label: "Render worker",
      ok: workers.render.alive,
      beat: workers.render.lastHeartbeatAt,
    },
    {
      label: "Media worker",
      ok: workers.media.alive,
      beat: workers.media.lastHeartbeatAt,
    },
  ];
  const rows = [
    {
      domain: "ai",
      total: q.aiJobs.total,
      attention: q.aiJobs.byStatus.FAILED,
      status: "FAILED",
      stale: q.aiJobs.stuckRunning,
    },
    {
      domain: "renders",
      total: q.renderJobs.total,
      attention: q.renderJobs.byStatus.FAILED,
      status: "FAILED",
      stale: q.renderJobs.stuckRunning,
    },
    {
      domain: "media",
      total: q.mediaGenerations.total,
      attention: q.mediaGenerations.byState.FAILED,
      status: "FAILED",
      stale: q.mediaGenerations.stuckActive,
    },
    {
      domain: "publications",
      total: q.publishing.attemptsTotal,
      attention: q.publishing.attemptsByStatus.BLOCKED,
      status: "BLOCKED",
    },
    {
      domain: "reservations",
      total: q.creditReservations.total,
      attention: q.creditReservations.byState.REVIEW,
      status: "REVIEW",
    },
  ] as const;
  const stale =
    q.aiJobs.stuckRunning +
    q.renderJobs.stuckRunning +
    q.mediaGenerations.stuckActive;
  const failed =
    q.aiJobs.byStatus.FAILED +
    q.renderJobs.byStatus.FAILED +
    q.mediaGenerations.byState.FAILED;
  return (
    <>
      <div className={styles.metrics}>
        <div>
          <span>
            <CircleAlert size={16} /> Failed jobs
          </span>
          <strong className={failed ? styles.danger : undefined}>
            {number(failed)}
          </strong>
          <small>Text AI, video and media</small>
        </div>
        <div>
          <span>
            <Activity size={16} /> Stalled jobs
          </span>
          <strong className={stale ? styles.danger : undefined}>
            {number(stale)}
          </strong>
          <small>No heartbeat for over {health.staleJobCutoffSeconds}s</small>
        </div>
        <div>
          <span>
            <Coins size={16} /> Estimated AI cost
          </span>
          <strong>{estimatedCost(totals)}</strong>
          <small>
            {calls(totals.events)} · {number(totals.unpricedEvents)} unpriced
          </small>
        </div>
        <div>
          <span>
            <ClipboardList size={16} /> Audit events
          </span>
          <strong>{number(q.auditEventsInWindow)}</strong>
          <small>Across all workspaces</small>
        </div>
      </div>
      {health.queueAge && depth !== undefined ? (
        <section className={"panel " + styles.box} aria-label="Queued jobs">
          <h2>Queued jobs</h2>
          <p>
            <strong>Still queued: {depth.toLocaleString("en-US")}</strong>{" "}
            across the three queues for jobs created in the selected dates. Bars
            show each queue’s share.
          </p>
          <p>
            <strong>Queue age report available.</strong> Oldest creation time
            among jobs still queued in the selected dates. A retry keeps the
            original creation time. These counts come from the database.
          </p>
          <div className={styles.metrics}>
            {(["ai", "renders", "media"] as const).map((domain) => {
              const entry = health.queueAge![domain];
              return (
                <div key={domain}>
                  <button
                    className={styles.link}
                    onClick={() => inspect(domain, { status: "QUEUED" })}
                  >
                    {queues[domain]} queued ({number(entry.queued)})
                  </button>
                  {depth > BigInt(0) && (
                    <meter
                      className={styles.share}
                      aria-label={queues[domain] + " share of queued jobs"}
                      value={entry.queued / Number(depth)}
                      aria-valuetext={
                        number(entry.queued) +
                        " of " +
                        depth.toLocaleString("en-US")
                      }
                    />
                  )}
                  <small>
                    {entry.oldestCreatedAt ? (
                      <time dateTime={entry.oldestCreatedAt}>
                        Oldest created {when(entry.oldestCreatedAt)}
                      </time>
                    ) : (
                      "No queued jobs"
                    )}
                  </small>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section
          className={"panel " + styles.box}
          aria-label="Queue report access"
        >
          <h2>Queue age report unavailable</h2>
          <p>
            This account can still inspect queued jobs for the selected dates.
            Open a queue to see individual records.
          </p>
          <div className={styles.line}>
            {(["ai", "renders", "media"] as const).map((domain) => (
              <button
                type="button"
                className={styles.link}
                key={domain}
                onClick={() => inspect(domain, { status: "QUEUED" })}
              >
                {queues[domain]} queued jobs
              </button>
            ))}
          </div>
        </section>
      )}
      <div className={styles.grid}>
        <section className={"panel " + styles.box} aria-label="Job queues">
          <h2>
            <Layers3 size={18} />
            Job queues
          </h2>
          <p>Open a queue or select a count to inspect matching records.</p>
          {rows.map((row) => (
            <div className={styles.line} key={row.domain}>
              <button
                className={styles.link}
                onClick={() => inspect(row.domain)}
              >
                {queues[row.domain]}{" "}
                <ArrowUpRight size={15} aria-hidden="true" />
              </button>
              <div className={styles.counts}>
                <span>{number(row.total)} total</span>
                <button
                  className={styles.link}
                  aria-label={
                    queues[row.domain] +
                    " " +
                    row.status.toLowerCase() +
                    " (" +
                    row.attention +
                    ")"
                  }
                  onClick={() => inspect(row.domain, { status: row.status })}
                >
                  {number(row.attention)}{" "}
                  {row.status === "REVIEW"
                    ? "for review"
                    : row.status.toLowerCase()}
                </button>
                {"stale" in row && (
                  <button
                    className={styles.link}
                    aria-label={
                      queues[row.domain] + " stalled (" + row.stale + ")"
                    }
                    onClick={() => inspect(row.domain, { onlyStuck: true })}
                  >
                    {number(row.stale)} stalled
                  </button>
                )}
              </div>
            </div>
          ))}
          <p className={styles.foot}>
            {number(q.publishing.schedulesTotal)} publishing schedules ·{" "}
            {number(q.billing.eventsTotal)} billing events
          </p>
        </section>
        <section className={"panel " + styles.box} aria-label="Service health">
          <h2>
            <Server size={18} />
            Service health
          </h2>
          <p>Checked {when(health.generatedAt)}</p>
          {services.map((s) => (
            <div className={styles.line} key={s.label}>
              <div>
                <b>{s.label}</b>
                {"beat" in s && (
                  <small>
                    {s.beat ? when(s.beat) : "No recorded heartbeat"}
                  </small>
                )}
              </div>
              <span className={s.ok ? styles.healthy : styles.danger}>
                {s.ok ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}
                {s.ok ? "Available" : "Needs attention"}
              </span>
            </div>
          ))}
          <p className={styles.foot}>
            Current balances across all dates ·{" "}
            {number(q.creditReservations.openCreditsHeld)} credits held ·{" "}
            {number(q.billing.subscriptionsTotal)} subscriptions
          </p>
        </section>
      </div>
      <div className={styles.grid}>
        <section className={"panel " + styles.box} aria-label="AI usage">
          <h2>
            <Coins size={18} />
            AI usage by model
          </h2>
          <p>
            Estimates in USD. Any missing price makes the affected total
            unknown.
          </p>
          {!byModel.length && <p>No AI usage in this period.</p>}
          {byModel.map((m) => (
            <div
              className={styles.line}
              key={JSON.stringify([m.aiProvider, m.model, m.qualityTier])}
            >
              <div>
                <b>{m.model}</b>
                <small>
                  {m.aiProvider} · {m.qualityTier}
                </small>
              </div>
              <div className={styles.amount}>
                <b>{estimatedCost(m)}</b>
                <small>
                  {calls(m.events)} · {number(m.failed)} failed ·{" "}
                  {number(m.unpricedEvents)} unpriced
                </small>
              </div>
            </div>
          ))}
        </section>
        <section
          className={"panel " + styles.box}
          aria-label="Render feature flags"
        >
          <h2>Render feature flags</h2>
          <p>
            Text script settings on this API instance. Enabling a script still
            requires compatible text, fonts and a configured render worker. This
            check does not test rendering.
          </p>
          {infra.renderFlags ? (
            <details>
              <summary>
                {
                  Object.values(infra.renderFlags).filter(
                    (flag) => flag === "enabled",
                  ).length
                }{" "}
                of {Object.keys(infra.renderFlags).length} scripts enabled ·{" "}
                {
                  Object.values(infra.renderFlags).filter(
                    (flag) => flag === "invalid",
                  ).length
                }{" "}
                invalid settings
              </summary>
              <dl>
                {Object.entries(infra.renderFlags).map(([name, state]) => (
                  <div key={name} className={styles.line}>
                    <dt>{name}</dt>
                    <dd>
                      {state === "enabled"
                        ? "Enabled"
                        : state === "invalid"
                          ? "Disabled (invalid setting)"
                          : "Disabled"}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ) : (
            <p>Script settings unavailable.</p>
          )}
        </section>
        <section
          className={"panel " + styles.box}
          aria-label="Billing configuration"
        >
          <h2>Billing configuration</h2>
          {infra.billingIntegration ? (
            <>
              <dl>
                <div className={styles.line}>
                  <dt>Stripe mode</dt>
                  <dd>
                    {
                      {
                        disabled: "Disabled",
                        test: "Test",
                        live: "Live",
                        invalid: "Invalid settings",
                      }[infra.billingIntegration.stripe]
                    }
                  </dd>
                </div>
                {infra.billingIntegration.loopback && (
                  <div className={styles.line}>
                    <dt>API destination</dt>
                    <dd>Local override</dd>
                  </div>
                )}
                <div className={styles.line}>
                  <dt>Signed test webhook</dt>
                  <dd>
                    {
                      {
                        disabled: "Disabled",
                        invalid: "Invalid settings",
                        configured: "Configured",
                      }[infra.billingIntegration.testWebhook]
                    }
                  </dd>
                </div>
              </dl>
              <p>
                Settings on this API instance. Provider connectivity and webhook
                delivery are unverified.
              </p>
            </>
          ) : (
            <p>Billing settings unavailable.</p>
          )}
        </section>
        <section
          className={"panel " + styles.box}
          aria-label="Text AI request caps"
        >
          <h2>Text AI request caps</h2>
          <p>
            Maximum estimated cost per provider attempt in USD, using this API
            instance’s settings. A cap excludes routes without an estimate.
            Worker settings can differ. These limits do not cap total spending.
          </p>
          {infra.textRequestCaps ? (
            <dl>
              {Object.entries(infra.textRequestCaps).map(([plan, cap]) => (
                <div className={styles.line} key={plan}>
                  <dt>
                    {plan === "self_hosted"
                      ? "Self-hosted"
                      : plan.charAt(0).toUpperCase() + plan.slice(1)}
                  </dt>
                  <dd>
                    {"amount" in cap
                      ? "USD " +
                        String(cap.amount) +
                        (cap.source === "plan"
                          ? " (plan override)"
                          : " (global)")
                      : cap.source === "invalid"
                        ? "Invalid setting"
                        : "No cap configured"}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>Request caps unavailable.</p>
          )}
        </section>
        {infra.textJobLimits && (
          <section
            className={"panel " + styles.box}
            aria-label="Text AI job limits"
          >
            <h2>Text AI job limits</h2>
            <p>
              Per workspace. The daily count includes all text jobs created
              since midnight UTC, including failures.
            </p>
            <div className={styles.line}>
              <b>Daily limit</b>
              <span>
                {number(infra.textJobLimits.dailyJobs)} (
                {infra.textJobLimits.source})
              </span>
            </div>
            <div className={styles.line}>
              <b>Queued and running combined</b>
              <span>{number(infra.textJobLimits.pendingJobs)}</span>
            </div>
            {infra.textJobLimits.dailyJobs === 0 && (
              <p>
                {infra.textJobLimits.source === "invalid"
                  ? "Invalid daily limit. New text jobs are blocked."
                  : "New text jobs are disabled by configuration."}
              </p>
            )}
          </section>
        )}
        {infra.textCreditPolicy && (
          <TextCreditPolicy policy={infra.textCreditPolicy} />
        )}
        {infra.mediaPresets && <MediaPresets presets={infra.mediaPresets} />}
        {infra.youtubeDispatch && (
          <section
            className={"panel " + styles.box}
            aria-label="YouTube publishing"
          >
            <h2>YouTube publishing</h2>
            <p>
              API settings only. Uploads still require workspace approval and a
              connected channel. Live connectivity and scheduler health are
              unverified.
            </p>
            {(["manual", "scheduled", "reconciliation"] as const).map((key) => (
              <div className={styles.line} key={key}>
                <b>
                  {
                    {
                      manual: "Manual uploads",
                      scheduled: "Scheduled uploads",
                      reconciliation: "Upload status checks",
                    }[key]
                  }
                </b>
                <span>
                  {
                    {
                      enabled: "Enabled",
                      disabled: "Disabled",
                      invalid: "Disabled (invalid switch)",
                      review_required: "Policy review required",
                      live_required: "Live uploads disabled",
                    }[infra.youtubeDispatch![key]]
                  }
                </span>
              </div>
            ))}
          </section>
        )}
        <section className={"panel " + styles.box} aria-label="AI providers">
          <h2>
            <Database size={18} />
            AI providers
          </h2>
          <p>
            Current configuration and recorded attempts. Plan access alone does
            not guarantee selection. Live connectivity is unverified.
          </p>
          {infra.textProviderAvailability && (
            <div role="group" aria-label="Text AI routing">
              {(["primary", "fallback"] as const).map((role) => (
                <div key={role} className={styles.line}>
                  <b>
                    {role === "primary" ? "Primary route" : "Fallback route"}
                  </b>
                  <span>
                    {
                      {
                        configured: "Configured",
                        disabled: "Disabled",
                        invalid: "Disabled (invalid switch)",
                        incomplete: "Setup incomplete",
                      }[infra.textProviderAvailability![role]]
                    }
                  </span>
                </div>
              ))}
            </div>
          )}
          {!infra.configuredAiProviders.length && (
            <p>No text AI routes are available.</p>
          )}
          {infra.configuredAiProviders.map((p) => (
            <div className={styles.line} key={p.aiProviderRole}>
              <div>
                <b>{p.aiProviderRole}</b>
                <small>{p.model}</small>
                <small>Quality tier: {p.qualityTier}</small>
                <small>
                  Allowed plans:{" "}
                  {p.allowedPlans
                    .map(
                      (plan) =>
                        ({
                          free: "Free",
                          starter: "Starter",
                          growth: "Growth",
                          self_hosted: "Self-hosted",
                        })[plan],
                    )
                    .join(", ")}
                </small>
                <small>
                  Capabilities:{" "}
                  {p.capabilities
                    .map((c) => (c === "json" ? "JSON" : c))
                    .join(", ")}
                </small>
                {p.pricing && (
                  <small>
                    {
                      {
                        complete: "Input and output rates set",
                        missing_input: "Input rate missing",
                        missing_output: "Output rate missing",
                        missing_both: "Input and output rates missing",
                      }[p.pricing]
                    }
                  </small>
                )}
              </div>
              <span>
                {!p.health
                  ? "Health unavailable"
                  : p.health.unavailableUntil > Date.parse(health.generatedAt)
                    ? "Cooling down"
                    : p.health.attempts === 0
                      ? "No attempts recorded"
                      : number(p.health.failures) +
                        " failures in " +
                        number(p.health.attempts) +
                        " attempts"}
              </span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
function AuditActor({
  actorId,
  open,
  toggle,
  onDenied,
}: {
  actorId: string;
  open: boolean;
  toggle: () => void;
  onDenied: () => void;
}) {
  const path = auditActorPath(actorId);
  if (!path) return <small>No user account ID recorded.</small>;
  return (
    <>
      <button className={styles.link} aria-expanded={open} onClick={toggle}>
        Actor details
      </button>
      {open && (
        <section aria-label="Current actor account">
          <PlatformRead
            path={path}
            parse={(raw) => readAuditActor(actorId, raw)}
            onDenied={onDenied}
            missing="User unavailable. The audit event is still recorded."
          >
            {(user) => (
              <>
                <p>
                  Current account details may differ from when the event
                  occurred.
                </p>
                <dl>
                  <div>
                    <dt>Name</dt>
                    <dd>{user.name}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{user.email}</dd>
                  </div>
                  <div>
                    <dt>Email verified</dt>
                    <dd>{user.verified ? "Yes" : "No"}</dd>
                  </div>
                  <div>
                    <dt>User ID</dt>
                    <dd>{user.id}</dd>
                  </div>
                </dl>
              </>
            )}
          </PlatformRead>
        </section>
      )}
    </>
  );
}
type RecordsResult = Exclude<OperationsResult, { kind: "health" }>;

function Records({
  onDenied,
  result,
  page,
  previous,
  next,
  activeTrace,
  onInspectTrace,
}: {
  result: RecordsResult;
  onDenied: () => void;
  activeTrace: SupportTraceTarget | null;
  onInspectTrace: (
    target: SupportTraceTarget,
    trigger: HTMLButtonElement | null,
  ) => void;
} & Paging) {
  const [actorRow, setActorRow] = useState<string>();
  const { items, totalCount, nextCursor } = result.data;
  const label =
    result.kind === "jobs" ? queues[result.data.domain] : "Audit events";
  const activeKey = activeTrace ? supportTraceTargetKey(activeTrace) : "";
  return (
    <section className={"panel " + styles.box} aria-label={label}>
      <h2>{label}</h2>
      <p role="status">
        {number(totalCount)} matching {totalCount === 1 ? "record" : "records"}{" "}
        · Page {page}
      </p>
      {items.length === 0 && (
        <p>
          {page > 1
            ? "No more records on this page. Go back or refresh to check for changes."
            : "No records match these filters."}
        </p>
      )}
      {items.map((row) => {
        const traceTarget =
          "action" in row
            ? auditRowTraceTarget(row)
            : result.kind === "jobs"
              ? jobRowTraceTarget(result.data.domain, row)
              : null;
        const traceSelected =
          Boolean(traceTarget) &&
          supportTraceTargetKey(traceTarget!) === activeKey;
        return (
          <article key={row.id} className={styles.record}>
            <div className={styles.line}>
              <div>
                <b>{row.organizationName}</b>
                <small>{when(row.createdAt)}</small>
              </div>
              {"action" in row ? (
                <strong>{row.action}</strong>
              ) : (
                <div className={styles.counts}>
                  {row.stuck && <span className={styles.danger}>Stalled</span>}
                  {row.hasError && (
                    <span className={styles.danger}>Error recorded</span>
                  )}
                  <strong>{statusLabel(row.status ?? row.state!)}</strong>
                </div>
              )}
            </div>
            <details>
              <summary>Record details</summary>
              <dl>
                <div>
                  <dt>Record ID</dt>
                  <dd>{row.id}</dd>
                </div>
                <div>
                  <dt>Organization ID</dt>
                  <dd>{row.organizationId}</dd>
                </div>
                {"action" in row ? (
                  <>
                    <div>
                      <dt>Actor ID</dt>
                      <dd>{row.actorId}</dd>
                    </div>
                    {row.entityId && (
                      <div>
                        <dt>Entity ID</dt>
                        <dd>{row.entityId}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Event details</dt>
                      <dd>{row.hasDetail ? "Withheld" : "None"}</dd>
                    </div>
                  </>
                ) : (
                  row.heartbeatAt && (
                    <div>
                      <dt>Last heartbeat</dt>
                      <dd>{when(row.heartbeatAt)}</dd>
                    </div>
                  )
                )}
              </dl>
            </details>
            {("action" in row || traceTarget) && (
              <div className={styles.counts}>
                {"action" in row && (
                  <AuditActor
                    actorId={row.actorId}
                    open={actorRow === row.id}
                    toggle={() =>
                      setActorRow(actorRow === row.id ? undefined : row.id)
                    }
                    onDenied={onDenied}
                  />
                )}
                {traceTarget && (
                  <button
                    type="button"
                    className={styles.link}
                    aria-pressed={traceSelected}
                    onClick={(e) =>
                      onInspectTrace(traceTarget, e.currentTarget)
                    }
                  >
                    Inspect trace
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
      <PageControls {...{ page, previous, next, nextCursor }} />
    </section>
  );
}

type View =
  | Section
  | Directory
  | "credit"
  | "summary"
  | "billing"
  | "activity"
  | "storage";
const sections = [
  { id: "health", label: "Overview", icon: Activity },
  { id: "activity", label: "Activity", icon: ChartNoAxesColumn },
  { id: "storage", label: "Storage", icon: Database },
  { id: "summary", label: "Totals", icon: ChartNoAxesColumn },
  { id: "jobs", label: "Jobs", icon: Layers3 },
  { id: "audit", label: "Audit log", icon: ClipboardList },
  { id: "organizations", label: "Organizations", icon: Building2 },
  { id: "users", label: "Users", icon: Users },
  { id: "billing", label: "Billing", icon: ReceiptText },
  { id: "credit", label: "Credit review", icon: Coins },
] as const;

export default function PlatformOperations({
  onDenied,
}: {
  onDenied: () => void;
}) {
  const tabs = useRef<Partial<Record<View, HTMLButtonElement | null>>>({});
  const [directoryFilter, setDirectoryFilter] = useState("");
  const [section, setSection] = useState<View>("health");
  const [filters, setFilters] = useState<Filters>(defaults);
  const [version, refresh] = useState(0);
  const { start, end } = filters;
  const directory = section === "organizations" || section === "users";
  function show(
    view: View,
    selection: Partial<Filters> = {},
    directoryStatus = "",
  ) {
    setDirectoryFilter(directoryStatus);
    if (section === "summary" || selection.organizationId || selection.actorId)
      tabs.current[view]?.focus();
    setFilters({ ...defaults, start, end, ...selection });
    setSection(view);
  }
  const inspect: Inspect = (queue, scope) =>
    show("jobs", { domain: queue, ...scope });

  return (
    <div className={styles.dashboard}>
      <div className="page-heading">
        <div>
          <span className="eyebrow muted">
            <ShieldCheck size={14} aria-hidden="true" /> Platform admin · Read
            only
          </span>
          <h1>Platform operations</h1>
          <p>
            Monitor services and investigate activity across all workspaces.
          </p>
        </div>
        <button className="button" onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      <div className={styles.tabs} role="group" aria-label="Platform views">
        {sections.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            ref={(node) => {
              tabs.current[id] = node;
            }}
            aria-pressed={section === id}
            onClick={() => section !== id && show(id)}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      {section === "summary" ? (
        <PlatformSummary
          key={version}
          onDenied={onDenied}
          openDirectory={(kind, filter) => show(kind, {}, String(filter))}
          openJobs={(domain) => show("jobs", { ...defaults, domain })}
        />
      ) : section === "storage" ? (
        <PlatformStorage key={version} onDenied={onDenied} />
      ) : section === "activity" ? (
        <PlatformActivity version={version} onDenied={onDenied} />
      ) : section === "billing" ? (
        <PlatformBilling
          initialOrganizationId={filters.organizationId}
          version={version}
          onDenied={onDenied}
        />
      ) : section === "credit" ? (
        <PlatformCreditReview
          initialOrganizationId={filters.organizationId}
          version={version}
          onDenied={onDenied}
        />
      ) : directory ? (
        <PlatformDirectory
          key={section}
          kind={section}
          initialFilter={directoryFilter}
          openRecords={(view, id) =>
            view === "actorAudit"
              ? show("audit", { ...defaults, actorId: id })
              : show(view, { ...defaults, organizationId: id })
          }
          version={version}
          onDenied={onDenied}
        />
      ) : (
        <FilteredOperations
          section={section}
          version={version}
          onDenied={onDenied}
          inspect={inspect}
          filters={filters}
          setFilters={setFilters}
        />
      )}
    </div>
  );
}

function FilteredOperations({
  section,
  version,
  onDenied,
  inspect,
  filters,
  setFilters,
}: {
  section: Section;
  version: number;
  onDenied: () => void;
  inspect: Inspect;
  filters: Filters;
  setFilters: React.Dispatch<React.SetStateAction<Filters>>;
}) {
  const { domain, status, onlyStuck, start, end } = filters;
  const query = operationsQuery(section, filters);
  const [activeTrace, setActiveTrace] = useState<SupportTraceTarget | null>(
    null,
  );
  const [traceSection, setTraceSection] = useState<Section>(section);
  const [traceFocusNonce, setTraceFocusNonce] = useState(0);
  const traceOriginRef = useRef<HTMLButtonElement | null>(null);

  if (section !== traceSection) {
    setTraceSection(section);
    setActiveTrace(null);
    traceOriginRef.current = null;
  }

  const update = (change: Partial<Filters>) => {
    if ("domain" in change || "organizationId" in change) {
      setActiveTrace(null);
      traceOriginRef.current = null;
    }
    setFilters((prev) => ({ ...prev, ...change }));
  };

  function handleInspectTrace(
    target: SupportTraceTarget,
    trigger: HTMLButtonElement | null,
  ) {
    traceOriginRef.current = trigger;
    setActiveTrace(target);
    setTraceFocusNonce((n) => n + 1);
  }

  function handleCloseTrace() {
    const origin = traceOriginRef.current;
    traceOriginRef.current = null;
    setActiveTrace(null);
    if (origin && origin.isConnected) {
      requestAnimationFrame(() => origin.focus());
    }
  }

  function handleDenied() {
    traceOriginRef.current = null;
    setActiveTrace(null);
    onDenied();
  }
  return (
    <>
      <div
        className={styles.filters}
        role="group"
        aria-label="Platform filters"
      >
        {section === "jobs" && (
          <>
            <label>
              Job queue
              <select
                value={domain}
                onChange={(e) =>
                  update({
                    domain: e.target.value as PlatformJobDomain,
                    status: "",
                    onlyStuck: false,
                  })
                }
              >
                {PLATFORM_JOB_DOMAINS.map((key) => (
                  <option key={key} value={key}>
                    {queues[key]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Job status
              <select
                value={status}
                onChange={(e) => update({ status: e.target.value })}
              >
                <option value="">All statuses</option>
                {jobStatuses(domain, onlyStuck).map((value) => (
                  <option key={value} value={value}>
                    {statusLabel(value)}
                  </option>
                ))}
              </select>
            </label>
            {STUCK_STATUS_BY_DOMAIN[domain] && (
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={onlyStuck}
                  onChange={(e) =>
                    update({
                      onlyStuck: e.target.checked,
                      status: jobStatuses(domain, e.target.checked).includes(
                        status,
                      )
                        ? status
                        : "",
                    })
                  }
                />
                Stalled only
              </label>
            )}
          </>
        )}
        {section !== "health" && (
          <label>
            Organization ID
            <input
              autoComplete="off"
              spellCheck={false}
              placeholder="All organizations"
              value={filters.organizationId}
              onChange={(e) => update({ organizationId: e.target.value })}
            />
          </label>
        )}
        {section === "audit" && (
          <>
            <label>
              Actor ID
              <input
                autoComplete="off"
                spellCheck={false}
                placeholder="All actors"
                value={filters.actorId}
                onChange={(e) => update({ actorId: e.target.value })}
              />
            </label>
            <label>
              Action prefix
              <input
                autoComplete="off"
                spellCheck={false}
                placeholder="All actions"
                maxLength={120}
                value={filters.action}
                onChange={(e) => update({ action: e.target.value })}
              />
            </label>
          </>
        )}
        <label>
          From (UTC)
          <input
            type="date"
            value={start}
            onChange={(e) => update({ start: e.target.value })}
          />
        </label>
        <label>
          Through (UTC)
          <input
            type="date"
            value={end}
            onChange={(e) => update({ end: e.target.value })}
          />
        </label>
        <button
          className={styles.link}
          onClick={() => {
            setActiveTrace(null);
            traceOriginRef.current = null;
            setFilters(defaults);
          }}
        >
          Reset filters
        </button>
      </div>
      {(section === "jobs" || section === "audit") && (
        <PlatformSupportLookup
          defaultKind={domain}
          defaultOrganizationId={filters.organizationId}
          onOpenTrace={handleInspectTrace}
        />
      )}
      {activeTrace && (section === "jobs" || section === "audit") && (
        <PlatformSupportTrace
          target={activeTrace}
          refreshVersion={version}
          focusNonce={traceFocusNonce}
          onClose={handleCloseTrace}
          onDenied={handleDenied}
        />
      )}
      {query.path ? (
        <PlatformPages
          key={query.path + "#" + version}
          path={query.path}
          parse={(raw, cursors) =>
            parseOperations(
              section,
              domain,
              raw,
              filters.actorId,
              filters,
              cursors,
            )
          }
          onDenied={handleDenied}
          missing="Organization not found. Check the organization ID."
          delay={section === "audit" ? 250 : 0}
        >
          {(result, paging) =>
            result.kind === "health" ? (
              <Overview health={result.data} inspect={inspect} />
            ) : (
              <Records
                onDenied={handleDenied}
                result={result}
                activeTrace={activeTrace}
                onInspectTrace={handleInspectTrace}
                {...paging}
              />
            )
          }
        </PlatformPages>
      ) : (
        <p className="alert error" role="alert">
          {query.error}
        </p>
      )}
    </>
  );
}
