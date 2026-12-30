import { useState } from "react";
import { Building2, ChevronDown, UserRound } from "lucide-react";
import {
  PageControls,
  PlatformPages,
  PlatformRead,
  type Paging,
} from "./platform-read";
import { platformTime } from "./platform-time";
import {
  directoryPath,
  parseDirectoryDetail,
  parseDirectoryPage,
  searchLimit,
  type Directory,
  type DirectoryPage,
  type DirectoryDetail,
} from "./platform-directory-model";
import styles from "./platform-operations.module.css";

const labels = {
  organizations: {
    title: "Organizations",
    search: "Organization name",
    filter: "Workspace status",
  },
  users: {
    title: "Users",
    search: "Name or email",
    filter: "Email verification",
  },
};

type OpenRecords = (
  view: "billing" | "credit" | "jobs" | "audit" | "actorAudit",
  id: string,
) => void;
export function PlatformDirectory({
  openRecords,
  initialFilter,
  kind,
  version,
  onDenied,
}: {
  kind: Directory;
  initialFilter: string;
  openRecords: OpenRecords;
  version: number;
  onDenied: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const path = directoryPath(kind, search, filter);
  const label = labels[kind];
  return (
    <>
      <div
        className={styles.filters}
        role="group"
        aria-label="Directory filters"
      >
        <label className={styles.search}>
          Search {kind}
          <input
            type="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={searchLimit}
            placeholder={label.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          {label.filter}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All {kind}</option>
            {kind === "organizations" ? (
              <>
                <option value="false">Not erased</option>
                <option value="true">Erased</option>
              </>
            ) : (
              <>
                <option value="true">Verified</option>
                <option value="false">Unverified</option>
              </>
            )}
          </select>
        </label>
        <button
          className={styles.link}
          onClick={() => {
            setSearch("");
            setFilter("");
          }}
        >
          Reset filters
        </button>
      </div>
      <PlatformPages
        key={path + "#" + version}
        path={path}
        delay={search.trim() ? 250 : 0}
        parse={(raw, cursors) =>
          parseDirectoryPage(kind, raw, filter, cursors, 20)
        }
        onDenied={onDenied}
      >
        {(data, paging) => (
          <DirectoryRows
            openRecords={openRecords}
            {...paging}
            data={data}
            kind={kind}
            onDenied={onDenied}
          />
        )}
      </PlatformPages>
    </>
  );
}

function DirectoryRows({
  openRecords,
  data,
  kind,
  onDenied,
  ...paging
}: Paging & {
  data: DirectoryPage;
  openRecords: OpenRecords;
  kind: Directory;
  onDenied: () => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const { items, totalCount, nextCursor } = data;
  const Icon = kind === "organizations" ? Building2 : UserRound;
  const title = labels[kind].title;
  return (
    <section className={"panel " + styles.box} aria-label={title}>
      <h2>
        <Icon size={18} aria-hidden="true" />
        {title}
      </h2>
      <p role="status">
        {totalCount.toLocaleString("en-US")} matching{" "}
        {totalCount === 1 ? "record" : "records"} · Page {paging.page}
      </p>
      {items.length === 0 && (
        <p>
          {paging.page > 1
            ? "No more records on this page. Go back or refresh to check for changes."
            : "No " + kind + " match these filters."}
        </p>
      )}
      {items.map((item) => {
        const open = expanded === item.id;
        const org = "erased" in item;
        const count = org ? item.counts.members : item.membershipCount;
        return (
          <article key={item.id} className={styles.entry}>
            <button
              className={styles.summary}
              aria-expanded={open}
              onClick={() => setExpanded(open ? undefined : item.id)}
            >
              <span className={styles.identity}>
                <strong>{item.name}</strong>
                <small>{org ? item.timezone : item.email}</small>
              </span>
              <span className={styles.tags}>
                {org && item.activeLegalHold && (
                  <span className={styles.hold}>Legal hold</span>
                )}
                {org ? (
                  item.erased ? (
                    <span>Erased</span>
                  ) : null
                ) : (
                  <span className={item.verified ? styles.healthy : undefined}>
                    {item.verified ? "Verified" : "Unverified"}
                  </span>
                )}
              </span>
              <small>
                {count}{" "}
                {org
                  ? count === 1
                    ? "member"
                    : "members"
                  : count === 1
                    ? "workspace"
                    : "workspaces"}
              </small>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
            {open && (
              <div
                className={styles.detail}
                role="region"
                aria-label={"Details for " + item.name}
              >
                <PlatformRead
                  path={"/platform/overview/" + kind + "/" + item.id}
                  parse={(raw) => parseDirectoryDetail(kind, item.id, raw)}
                  onDenied={onDenied}
                  missing="Record unavailable. Refresh the directory to see current results."
                >
                  {(detail) => (
                    <RecordDetail
                      detail={detail}
                      openRecords={openRecords}
                      onDenied={onDenied}
                    />
                  )}
                </PlatformRead>
              </div>
            )}
          </article>
        );
      })}
      <PageControls {...paging} nextCursor={nextCursor} />
    </section>
  );
}

function Facts({ values }: { values: Record<string, string | number> }) {
  return (
    <dl className={styles.facts}>
      {Object.entries(values).map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RecordDetail({
  onDenied,
  detail,
  openRecords,
}: {
  detail: DirectoryDetail;
  onDenied: () => void;
  openRecords: OpenRecords;
}) {
  const [selected, setSelected] = useState<string>();
  if (detail.kind === "organizations") {
    const org = detail.data;
    const counts = org.counts;
    return (
      <>
        <Facts
          values={{
            "Organization ID": org.id,
            Created: platformTime(org.createdAt),
            Status: org.erased ? "Erased" : "Not erased",
            "Time zone": org.timezone,
            "Legal hold": org.activeLegalHold ? "Active" : "Inactive",
            ...(org.legalHold.updatedAt
              ? { "Hold last updated": platformTime(org.legalHold.updatedAt) }
              : {}),
            Subscription: org.subscription
              ? org.subscription.planName + " · " + org.subscription.status
              : "No subscription",
            "Available credits": org.credits.available,
            "Reserved credits": org.credits.reserved,
            "Content items": counts.contentItems,
            Campaigns: counts.campaigns,
            Assets: counts.assets,
            "Render jobs": counts.renderJobs,
            "Text AI jobs": counts.aiJobs,
            "Media generations": counts.mediaGenerations,
            "Linked social accounts": counts.activeSocialConnections,
            "Locally eligible YouTube accounts":
              counts.locallyEligibleYoutubeConnections,
            "Pending invitations": org.pendingInvitationCount,
          }}
        />
        <p>
          Linked accounts can include expired grants. Local eligibility checks
          stored permissions and expiry dates. Live upload access has not been
          checked.
        </p>
        <div
          className={styles.counts}
          role="group"
          aria-label={"Records for " + org.name}
        >
          {(
            [
              ["billing", "View billing"],
              ["credit", "Review credits"],
              ["jobs", "View text AI jobs"],
              ["audit", "View audit log"],
            ] as const
          ).map(([view, label]) => (
            <button
              key={view}
              className={styles.link}
              onClick={() => openRecords(view, org.id)}
            >
              {label}
            </button>
          ))}
        </div>
        <h3>Members ({counts.members})</h3>
        {org.memberListTruncated && (
          <p>
            Showing {org.members.length} of {counts.members} members.
          </p>
        )}
        {counts.members === 0 && <p>No members.</p>}
        <ul>
          {org.members.map((member) => (
            <li key={member.userId} className={styles.line}>
              <div>
                <b>{member.name}</b>
                <small>
                  {member.email} · {member.verified ? "Verified" : "Unverified"}
                </small>
              </div>
              <div>
                {member.role}
                <small>Joined {platformTime(member.joinedAt)}</small>
              </div>
            </li>
          ))}
        </ul>
      </>
    );
  }
  const user = detail.data;
  return (
    <>
      <Facts
        values={{
          "User ID": user.id,
          Created: platformTime(user.createdAt),
          Email: user.email,
          "Email verified": user.verifiedAt
            ? platformTime(user.verifiedAt)
            : "Unverified",
          "Platform administrator": user.platformAdminEligible
            ? "Yes"
            : user.platformAdminConfigured
              ? "Pending email verification"
              : "No",
          "Active sessions": user.activeSessionCount,
        }}
      />
      <button
        className={styles.link}
        onClick={() => openRecords("actorAudit", user.id)}
      >
        View user audit log
      </button>
      <h3>Workspace memberships ({user.membershipCount})</h3>
      {user.membershipsTruncated && (
        <p>
          Showing {user.memberships.length} of {user.membershipCount}{" "}
          memberships.
        </p>
      )}
      {user.membershipCount === 0 && <p>No workspace memberships.</p>}
      <ul>
        {user.memberships.map((m) => (
          <li key={m.organizationId}>
            <div className={styles.line}>
              <div>
                <b>{m.organizationName}</b>
                {m.organizationErased && " · Erased"}
                <small>{m.organizationId}</small>
              </div>
              <div>
                {m.role}
                <small>Joined {platformTime(m.joinedAt)}</small>
              </div>
              <button
                className={styles.link}
                aria-expanded={selected === m.organizationId}
                aria-label={"Organization details for " + m.organizationName}
                onClick={() =>
                  setSelected(
                    selected === m.organizationId
                      ? undefined
                      : m.organizationId,
                  )
                }
              >
                Organization details
              </button>
            </div>
            {selected === m.organizationId && (
              <section
                aria-label={"Organization record for " + m.organizationName}
              >
                <PlatformRead
                  path={"/platform/overview/organizations/" + m.organizationId}
                  parse={(raw) =>
                    parseDirectoryDetail("organizations", m.organizationId, raw)
                  }
                  onDenied={onDenied}
                  missing="Organization unavailable. Refresh the directory to check current memberships."
                >
                  {(org) => (
                    <>
                      <h3>{org.data.name}</h3>
                      <RecordDetail
                        detail={org}
                        openRecords={openRecords}
                        onDenied={onDenied}
                      />
                    </>
                  )}
                </PlatformRead>
              </section>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
