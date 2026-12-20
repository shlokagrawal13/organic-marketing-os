import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  PLATFORM_CREDIT_ENTRY_KINDS,
  PLATFORM_CREDIT_ENTRY_SOURCES,
  PLATFORM_CREDIT_RESERVATION_STATES,
} from "../../../packages/core/platform-credits";
import { PageControls, PlatformPages, PlatformRead } from "./platform-read";
import { platformTime } from "./platform-time";
import {
  blocked,
  checkCreditPage,
  creditDefaults,
  creditQuery,
  delta,
  ledger,
  parseCreditDetail,
  reservations,
  usd,
  type Entry,
  type Reservation,
  type CreditMode,
} from "./platform-credit-model";
import styles from "./platform-operations.module.css";

export function PlatformCreditReview({
  initialOrganizationId,
  version,
  onDenied,
}: {
  initialOrganizationId: string;
  version: number;
  onDenied: () => void;
}) {
  const [mode, setMode] = useState<CreditMode>("reservations");
  const [filters, set] = useState({
    ...creditDefaults,
    organizationId: initialOrganizationId,
  });
  const { path, error } = creditQuery(mode, filters);
  const queue = mode === "reservations";
  const read = {
    onDenied,
    missing: "Organization not found.",
    delay: filters.organizationId ? 200 : 0,
  };
  return (
    <>
      <div className={styles.filters} role="group" aria-label="Credit filters">
        <label>
          Credit view
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as CreditMode)}
          >
            <option value="reservations">Reservations</option>
            <option value="entries">Ledger</option>
          </select>
        </label>
        {queue ? (
          <>
            <label>
              Reservation state
              <select
                value={filters.state}
                onChange={(e) =>
                  set({ ...filters, state: e.target.value, ready: "" })
                }
              >
                <option value="">All states</option>
                {PLATFORM_CREDIT_RESERVATION_STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {filters.state === "REVIEW" && (
              <label>
                Review status
                <select
                  value={filters.ready}
                  onChange={(e) => set({ ...filters, ready: e.target.value })}
                >
                  <option value="">All reviews</option>
                  <option value="true">Ready</option>
                  <option value="false">Blocked</option>
                </select>
              </label>
            )}
          </>
        ) : (
          <>
            <label>
              Entry kind
              <select
                value={filters.kind}
                onChange={(e) => set({ ...filters, kind: e.target.value })}
              >
                <option value="">All kinds</option>
                {PLATFORM_CREDIT_ENTRY_KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Entry source
              <select
                value={filters.source}
                onChange={(e) => set({ ...filters, source: e.target.value })}
              >
                <option value="">All sources</option>
                {PLATFORM_CREDIT_ENTRY_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s === "ai" ? "AI" : s}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label className={styles.search}>
          Organization ID
          <input
            autoComplete="off"
            spellCheck={false}
            placeholder="All organizations"
            value={filters.organizationId}
            onChange={(e) =>
              set({ ...filters, organizationId: e.target.value })
            }
          />
        </label>
        <label>
          From (UTC)
          <input
            type="date"
            value={filters.start}
            onChange={(e) => set({ ...filters, start: e.target.value })}
          />
        </label>
        <label>
          Through (UTC)
          <input
            type="date"
            value={filters.end}
            onChange={(e) => set({ ...filters, end: e.target.value })}
          />
        </label>
        <button className={styles.link} onClick={() => set(creditDefaults)}>
          Reset filters
        </button>
      </div>
      {!path ? (
        <p role="alert">{error}</p>
      ) : queue ? (
        <PlatformPages
          {...read}
          key={path + "#" + version}
          path={path}
          parse={(raw, cursors) =>
            checkCreditPage(reservations.parse(raw), filters, cursors)
          }
        >
          {({ queueSummary: q, items, pagination }, paging) => (
            <>
              <p>
                Totals include all states for the selected organizations and
                dates.
              </p>
              <div className={styles.metrics}>
                <div>
                  <span>Reservations</span>
                  <strong>{q.totalReservations}</strong>
                  <small>
                    {q.byState.SETTLED} settled · {q.byState.RELEASED} released
                  </small>
                </div>
                <div>
                  <span>Reserved credits</span>
                  <strong>{q.heldCreditsByState.RESERVED}</strong>
                  <small>
                    {q.byState.RESERVED}{" "}
                    {q.byState.RESERVED === 1 ? "reservation" : "reservations"}
                  </small>
                </div>
                <div>
                  <span>Credits in review</span>
                  <strong>{q.heldCreditsByState.REVIEW}</strong>
                  <small>
                    {q.byState.REVIEW}{" "}
                    {q.byState.REVIEW === 1 ? "review" : "reviews"}
                  </small>
                </div>
                <div>
                  <span>Ready for review</span>
                  <strong>{q.resolvableReviewCount}</strong>
                  <small>{q.blockedReviewCount} blocked</small>
                </div>
              </div>
              <section
                className={"panel " + styles.box}
                aria-label="Reservations"
              >
                <h2>Reservations ({pagination.totalCount})</h2>
                <p>
                  Page {paging.page} · Open a reservation to inspect its
                  history. Credits cannot be changed here.
                </p>
                {!items.length && (
                  <p role="status">No reservations on this page.</p>
                )}
                {items.map((row) => (
                  <ReservationRow key={row.id} row={row} onDenied={onDenied} />
                ))}
                <PageControls {...paging} nextCursor={pagination.nextCursor} />
              </section>
            </>
          )}
        </PlatformPages>
      ) : (
        <PlatformPages
          {...read}
          key={path + "#" + version}
          path={path}
          parse={(raw, cursors) =>
            checkCreditPage(ledger.parse(raw), filters, cursors)
          }
        >
          {({ items, summary, pagination }, paging) => (
            <section
              className={"panel " + styles.box}
              aria-label="Credit ledger"
            >
              <h2>Credit ledger ({pagination.totalCount})</h2>
              <p>
                Page {paging.page} · Net change across all matching entries ·
                Available {delta(summary.netAvailableDelta)} · Reserved{" "}
                {delta(summary.netReservedDelta)}
              </p>
              {!items.length && (
                <p role="status">No ledger entries on this page.</p>
              )}
              {items.map((row) => (
                <LedgerLine key={row.id} row={row} organization={row} />
              ))}
              <PageControls {...paging} nextCursor={pagination.nextCursor} />
            </section>
          )}
        </PlatformPages>
      )}
    </>
  );
}

function LedgerLine({
  row,
  organization,
}: {
  row: Entry;
  organization?: Pick<Reservation, "organizationName" | "organizationId">;
}) {
  return (
    <div className={styles.line}>
      <div>
        {organization && (
          <>
            <strong>{organization.organizationName}</strong>
            <small>{organization.organizationId}</small>
          </>
        )}
        #{row.sequence} · {row.kind} · {row.source}
        <small>{platformTime(row.createdAt)}</small>
      </div>
      <div className={styles.amount}>
        Available {delta(row.availableDelta)} · Reserved{" "}
        {delta(row.reservedDelta)}
        <small>
          Balance after entry · {row.availableAfter} available ·{" "}
          {row.reservedAfter} reserved
        </small>
      </div>
    </div>
  );
}

function readiness(row: Reservation) {
  return row.resolveBlockedReason
    ? blocked[row.resolveBlockedReason]
    : "Ready for review";
}
function ReservationRow({
  row,
  onDenied,
}: {
  row: Reservation;
  onDenied: () => void;
}) {
  const [open, toggle] = useState(false);
  return (
    <div className={styles.entry}>
      <button
        className={styles.summary}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span className={styles.identity}>
          <strong>{row.organizationName}</strong>
          <small>
            {platformTime(row.createdAt)} · {row.referenceSource} ·{" "}
            {readiness(row)}
          </small>
        </span>
        <span className={styles.tags}>
          <span>{row.state}</span>
        </span>
        <small>
          {row.remainingHeldCredits} held · {row.consumed} used
        </small>
        <ChevronDown aria-hidden="true" size={18} />
      </button>
      {open && (
        <div className={styles.detail}>
          <PlatformRead
            path={"/platform/credits/reservations/" + row.id}
            onDenied={onDenied}
            missing="Reservation not found."
            parse={(raw) => parseCreditDetail(raw, row)}
          >
            {({ reservation: r, ledgerEntries, resolutionAudits }) => {
              const work = r.linkedWork;
              return (
                <>
                  {r.state !== row.state && (
                    <p role="status">
                      The state changed. Refresh the list to update totals.
                    </p>
                  )}
                  <dl className={styles.facts}>
                    <div>
                      <dt>Organization ID</dt>
                      <dd>{r.organizationId}</dd>
                    </div>
                    <div>
                      <dt>Reservation ID</dt>
                      <dd>{r.id}</dd>
                    </div>
                    <div>
                      <dt>Current state</dt>
                      <dd>
                        {r.state} · {readiness(r)}
                        {r.resolvedAt && " · " + platformTime(r.resolvedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt>Original amount</dt>
                      <dd>
                        {r.credits} credits · {r.consumed} used ·{" "}
                        {r.remainingHeldCredits} held
                      </dd>
                    </div>
                    <div>
                      <dt>Current account balance</dt>
                      <dd>
                        {r.accountBalance
                          ? r.accountBalance.available +
                            " available · " +
                            r.accountBalance.reserved +
                            " reserved"
                          : "Unknown"}
                      </dd>
                    </div>
                    <div>
                      <dt>Linked work</dt>
                      <dd>
                        {work.kind === "unlinked" ? (
                          "No linked work"
                        ) : (
                          <>
                            {work.kind === "ai" ? "AI" : "Media"} ·{" "}
                            {work.status} {work.hasError && " · Error recorded"}
                            <small>{work.id}</small>
                          </>
                        )}
                      </dd>
                    </div>
                    {work.kind === "ai" && (
                      <div>
                        <dt>Estimated cost</dt>
                        <dd>{usd(work.estimatedCostUsd)}</dd>
                      </div>
                    )}
                    {work.kind === "media" && (
                      <div>
                        <dt>Quoted / actual cost</dt>
                        <dd>
                          {usd(work.quotedCostUsd)} / {usd(work.actualCostUsd)}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {work.hasUnknownProviderOutcome && (
                    <p className={styles.danger}>Provider outcome unknown</p>
                  )}
                  <h3>Reservation ledger</h3>
                  {!ledgerEntries.length && <p>No matching entries.</p>}
                  {ledgerEntries.map((entry) => (
                    <LedgerLine key={entry.id} row={entry} />
                  ))}
                  <h3>Review history</h3>
                  {!resolutionAudits.length && (
                    <p>No review decisions recorded.</p>
                  )}
                  {resolutionAudits.map((a) => (
                    <div className={styles.line} key={a.id}>
                      Resolved {platformTime(a.createdAt)}
                      <small>Actor {a.actorId ?? "unknown"}</small>
                    </div>
                  ))}
                </>
              );
            }}
          </PlatformRead>
        </div>
      )}
    </div>
  );
}
