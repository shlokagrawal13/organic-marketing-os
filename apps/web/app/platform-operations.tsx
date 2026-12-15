"use client";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Coins,
  Database,
  Layers3,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import { api } from "./api-client";
import {
  PLATFORM_JOB_DOMAINS,
  STUCK_STATUS_BY_DOMAIN,
  type PlatformJobDomain,
} from "../../../packages/core/platform-operations";
import {
  defaults,
  estimatedCost,
  jobStatuses,
  operationsQuery,
  parseOperations,
  queues,
  type Filters,
  type Health,
  type OperationsResult,
  type Section,
} from "./platform-operations-model";
import styles from "./platform-operations.module.css";

type Inspect = (
  domain: PlatformJobDomain,
  filter?: Partial<Pick<Filters, "status" | "onlyStuck">>,
) => void;
const formatDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});
function when(value: string) {
  return formatDate.format(new Date(value)) + " UTC";
}
const number = (value: number) => value.toLocaleString("en-US");
const calls = (count: number) =>
  number(count) + (count === 1 ? " call" : " calls");
const statusLabel = (value: string) =>
  value[0] + value.slice(1).toLowerCase().replaceAll("_", " ");

function Overview({ health, inspect }: { health: Health; inspect: Inspect }) {
  const {
    infrastructure: infra,
    queues: q,
    aiSpend: { totals, byModel },
  } = health;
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
        <section className={"panel " + styles.box} aria-label="AI providers">
          <h2>
            <Database size={18} />
            AI providers
          </h2>
          <p>
            Current configuration and recorded attempts. Live connectivity is
            unverified.
          </p>
          {!infra.configuredAiProviders.length && (
            <p>No AI providers configured.</p>
          )}
          {infra.configuredAiProviders.map((p) => (
            <div className={styles.line} key={p.aiProviderRole}>
              <div>
                <b>{p.aiProviderRole}</b>
                <small>{p.model}</small>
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
type RecordsResult = Exclude<OperationsResult, { kind: "health" }>;

function Records({
  result,
  page,
  previous,
  next,
}: {
  result: RecordsResult;
  page: number;
  previous: () => void;
  next: (id: string) => void;
}) {
  const { items, totalCount, nextCursor } = result.data;
  const label =
    result.kind === "jobs" ? queues[result.data.domain] : "Audit events";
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
      {items.map((row) => (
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
        </article>
      ))}
      {(page > 1 || nextCursor) && (
        <div className={styles.pages}>
          <button className="button" disabled={page === 1} onClick={previous}>
            <ChevronLeft size={16} />
            Previous
          </button>
          <button
            className="button"
            disabled={!nextCursor}
            onClick={() => nextCursor && next(nextCursor)}
          >
            Next page
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </section>
  );
}

// A new filter set remounts this boundary, discarding both data and cursors.
// A page or retry remounts the read, so stale rows never appear under a new URL.
function Results({ path, ...props }: ReadProps) {
  const [cursors, setCursors] = useState<string[]>([]);
  const [attempt, retry] = useState(0);
  const cursor = cursors.at(-1);
  const url = cursor ? path + "&cursor=" + encodeURIComponent(cursor) : path;
  return (
    <ReadPage
      key={url + "#" + attempt}
      {...props}
      path={url}
      page={cursors.length + 1}
      previous={() => setCursors((c) => c.slice(0, -1))}
      next={(id) => setCursors((c) => [...c, id])}
      retry={() => retry((n) => n + 1)}
    />
  );
}

type ReadProps = {
  path: string;
  section: Section;
  domain: PlatformJobDomain;
  onDenied: () => void;
  inspect: Inspect;
};

function ReadPage({
  path,
  section,
  domain,
  onDenied,
  inspect,
  retry,
  ...paging
}: ReadProps & {
  page: number;
  previous: () => void;
  next: (id: string) => void;
  retry: () => void;
}) {
  const [result, setResult] = useState<OperationsResult>();
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const raw = await api(path, "GET", undefined, request.signal);
        if (!request.signal.aborted)
          setResult(parseOperations(section, domain, raw));
      } catch (e) {
        if (request.signal.aborted) return;
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 403) {
          onDenied();
          return;
        }
        setError(
          status === 404
            ? "Organization not found. Check the organization ID."
            : "Could not load platform data. Try again.",
        );
      }
    }
    // Let a typed action prefix settle before querying the audit log.
    const timer = setTimeout(load, section === "audit" ? 250 : 0);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [path, section, domain, onDenied]);

  if (error)
    return (
      <div role="alert" className={"alert error " + styles.error}>
        {error}
        <button className="button" onClick={retry}>
          Retry
        </button>
        {paging.page > 1 && (
          <button className="button" onClick={paging.previous}>
            Previous page
          </button>
        )}
      </div>
    );
  if (!result) return <p role="status">Loading platform data…</p>;
  return result.kind === "health" ? (
    <Overview health={result.data} inspect={inspect} />
  ) : (
    <Records result={result} {...paging} />
  );
}

const sections = [
  { id: "health", label: "Overview", icon: Activity },
  { id: "jobs", label: "Jobs", icon: Layers3 },
  { id: "audit", label: "Audit log", icon: ClipboardList },
] as const;

export default function PlatformOperations({
  onDenied,
}: {
  onDenied: () => void;
}) {
  const [section, setSection] = useState<Section>("health");
  const [filters, setFilters] = useState<Filters>(defaults);
  const [version, refresh] = useState(0);
  const { domain, status, onlyStuck, start, end } = filters;
  const query = operationsQuery(section, filters);
  const update = (change: Partial<Filters>) =>
    setFilters((prev) => ({ ...prev, ...change }));
  function show(view: Section, selection: Partial<Filters> = {}) {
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
            aria-pressed={section === id}
            onClick={() => section !== id && show(id)}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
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
        <button className={styles.link} onClick={() => setFilters(defaults)}>
          Reset filters
        </button>
      </div>
      {query.path ? (
        <Results
          key={query.path + "#" + version}
          path={query.path}
          section={section}
          domain={domain}
          onDenied={onDenied}
          inspect={inspect}
        />
      ) : (
        <p className="alert error" role="alert">
          {query.error}
        </p>
      )}
    </div>
  );
}
