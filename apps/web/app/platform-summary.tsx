import {
  ArrowUpRight,
  Building2,
  Coins,
  CreditCard,
  Layers3,
  Users,
  UsersRound,
} from "lucide-react";
import type { Directory } from "./platform-directory-model";
import { queues } from "./platform-operations-model";
import { PlatformRead } from "./platform-read";
import { parsePlatformSummary } from "./platform-summary-model";
import { platformTime } from "./platform-time";
import styles from "./platform-operations.module.css";

type Props = {
  onDenied: () => void;
  openDirectory: (kind: Directory, filter: boolean) => void;
  openJobs: (domain: "ai" | "renders" | "media") => void;
};

const format = (value: number) => value.toLocaleString("en-US");

function Detail({
  label,
  value,
  open,
}: {
  label: string;
  value: number;
  open?: () => void;
}) {
  return (
    <div className={styles.line}>
      {open ? (
        <button className={styles.link} onClick={open}>
          {label} <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      ) : (
        <span>{label}</span>
      )}
      <strong>{format(value)}</strong>
    </div>
  );
}

export function PlatformSummary({ onDenied, openDirectory, openJobs }: Props) {
  return (
    <PlatformRead
      path="/platform/overview/summary"
      parse={parsePlatformSummary}
      onDenied={onDenied}
    >
      {({ generatedAt, totals: t }) => (
        <section aria-label="Platform totals">
          <p className={styles.snapshot}>
            All workspaces, across all dates. Updated{" "}
            <time dateTime={generatedAt}>{platformTime(generatedAt)}</time>.
          </p>
          <div className={styles.metrics}>
            <div>
              <span>
                <Building2 size={16} aria-hidden="true" /> Organizations
              </span>
              <strong>{format(t.organizations)}</strong>
              <small>Includes erased workspaces</small>
            </div>
            <div>
              <span>
                <Users size={16} aria-hidden="true" /> Users
              </span>
              <strong>{format(t.users)}</strong>
              <small>Active memberships: {format(t.activeMemberships)}</small>
            </div>
            <div>
              <span>
                <CreditCard size={16} aria-hidden="true" /> Subscriptions
              </span>
              <strong>{format(t.subscriptions.total)}</strong>
              <small>
                Active or trialing: {format(t.subscriptions.active)}
              </small>
            </div>
            <div>
              <span>
                <Coins size={16} aria-hidden="true" /> Available credits
              </span>
              <strong>{format(t.credits.totalAvailable)}</strong>
              <small>Reserved credits: {format(t.credits.totalReserved)}</small>
            </div>
          </div>
          <div className={styles.grid}>
            <section
              className={"panel " + styles.box}
              aria-label="Account status"
            >
              <h2>
                <UsersRound size={18} aria-hidden="true" />
                Account status
              </h2>
              <p>Open a directory to review matching accounts.</p>
              <Detail
                label="Verified users"
                value={t.verifiedUsers}
                open={() => openDirectory("users", true)}
              />
              <Detail
                label="Unverified users"
                value={t.unverifiedUsers}
                open={() => openDirectory("users", false)}
              />
              <Detail
                label="Erased organizations"
                value={t.erasedOrganizations}
                open={() => openDirectory("organizations", true)}
              />
              <Detail
                label="Organizations on legal hold"
                value={t.organizationsWithActiveLegalHold}
              />
            </section>
            <section className={"panel " + styles.box} aria-label="Job totals">
              <h2>
                <Layers3 size={18} aria-hidden="true" />
                Job totals
              </h2>
              <p>Open a queue to see all recorded jobs in every status.</p>
              <Detail
                label={queues.ai}
                value={t.jobs.ai}
                open={() => openJobs("ai")}
              />
              <Detail
                label={queues.renders}
                value={t.jobs.render}
                open={() => openJobs("renders")}
              />
              <Detail
                label={queues.media}
                value={t.jobs.media}
                open={() => openJobs("media")}
              />
            </section>
          </div>
        </section>
      )}
    </PlatformRead>
  );
}
