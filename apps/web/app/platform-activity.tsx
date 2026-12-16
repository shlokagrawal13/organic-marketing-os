import { useState } from "react";
import {
  activityRange,
  parseActivity,
  parseRenderActivity,
  parsePublishingActivity,
  recentDays,
  utcDay,
} from "../../../packages/core/platform-activity";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

const metrics = {
  activity: "New records",
  "render-activity": "Render outcomes",
  "publishing-activity": "Publishing",
} as const;
type Metric = keyof typeof metrics;
function chart(
  raw: unknown,
  range: Parameters<typeof parseActivity>[1],
  metric: Metric,
) {
  if (metric === "publishing-activity") {
    const days = parsePublishingActivity(raw, range);
    return {
      headers: ["Confirmed", "Rejected", "Blocked"],
      undatedAllTime: null,
      rows: days.map(({ day, confirmed, rejected, blocked }) => ({
        day,
        values: [confirmed, rejected, blocked],
      })),
      pending: days.map(({ day, reserved, submitting, unknown }) => ({
        day,
        values: [reserved, submitting, unknown],
      })),
    };
  }
  if (metric === "render-activity") {
    const { days, undatedAllTime } = parseRenderActivity(raw, range);
    return {
      headers: ["Succeeded", "Failed", "Canceled"],
      undatedAllTime,
      rows: days.map(({ day, succeeded, failed, canceled }) => ({
        day,
        values: [succeeded, failed, canceled],
      })),
    };
  }
  return {
    headers: ["Users", "Orgs", "Content"],
    undatedAllTime: null,
    rows: parseActivity(raw, range).map(
      ({ day, users, organizations, content }) => ({
        day,
        values: [users, organizations, content],
      }),
    ),
  };
}
export function PlatformActivity({
  version,
  onDenied,
}: {
  version: number;
  onDenied: () => void;
}) {
  const [metric, setMetric] = useState<Metric>("activity");
  const [pending, showPending] = useState(false);
  const [range, apply] = useState(() => recentDays(7));
  const [draft, setDraft] = useState(range);
  const [error, setError] = useState("");
  function submit(next: typeof range) {
    if (!activityRange.safeParse(next).success) {
      setError("Select 1 to 90 UTC days in order, ending no later than today.");
      return;
    }
    setError("");
    setDraft(next);
    apply(next);
  }
  return (
    <section className={"panel " + styles.box} aria-labelledby="daily-activity">
      <h2 id="daily-activity">Daily activity</h2>

      <div role="group" aria-label="Activity metric" className={styles.tabs}>
        {(Object.keys(metrics) as Metric[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={metric === key}
            onClick={() => setMetric(key)}
          >
            {metrics[key]}
          </button>
        ))}
      </div>
      {metric === "publishing-activity" ? (
        <>
          <p>
            Current status by the UTC day each attempt was created. A new
            attempt counts separately. Checking an unknown result updates the
            same attempt. Today is incomplete.
          </p>
          <div className={styles.filters}>
            <label>
              Publishing status
              <select
                value={pending ? "pending" : "outcomes"}
                onChange={(e) => showPending(e.target.value === "pending")}
              >
                <option value="outcomes">Outcomes</option>
                <option value="pending">Unresolved attempts</option>
              </select>
            </label>
          </div>
          <p>
            {pending
              ? "Unknown means the provider result is uncertain. A post may already exist."
              : "Confirmed counts attempts with a recorded confirmation. Rejected and blocked attempts are shown separately."}
          </p>
        </>
      ) : metric === "render-activity" ? (
        <p>
          Finished render jobs by completion date. Each retry counts separately.
          Queued and running jobs are excluded. Today is incomplete.
        </p>
      ) : (
        <p>
          New users, organizations and content items by creation date. Counts
          include drafts and reflect records still stored. Today is incomplete.
        </p>
      )}
      <form
        className={styles.filters}
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        {(["start", "end"] as const).map((field) => (
          <label key={field}>
            {field === "start" ? "From (UTC)" : "Through (UTC)"}
            <input
              type="date"
              required
              max={utcDay()}
              value={draft[field]}
              onChange={(e) => {
                setError("");
                setDraft({ ...draft, [field]: e.target.value });
              }}
            />
          </label>
        ))}
        <button className="button" type="submit">
          Apply dates
        </button>
        {([7, 30, 90] as const).map((n) => (
          <button
            className={styles.link}
            type="button"
            key={n}
            onClick={() => submit(recentDays(n))}
          >
            Last {n} days
          </button>
        ))}
      </form>
      {error && <p role="alert">{error}</p>}
      <PlatformRead
        key={version}
        path={"/platform/overview/" + metric + "?" + new URLSearchParams(range)}
        parse={(raw) => chart(raw, range, metric)}
        onDenied={onDenied}
      >
        {(result) => {
          const unresolved = pending && result.pending;
          const rows = unresolved || result.rows;
          const headers = unresolved
            ? ["Reserved", "Submitting", "Unknown"]
            : result.headers;
          const { undatedAllTime } = result;
          const max = Math.max(1, ...rows.flatMap((row) => row.values));
          return (
            <>
              {undatedAllTime !== null && (
                <p role="status">
                  Finished jobs without a completion time (all dates):{" "}
                  {undatedAllTime}. Excluded from the chart.
                </p>
              )}
              <table className={styles.activity}>
                <caption>
                  {metric === "publishing-activity"
                    ? unresolved
                      ? "Unresolved attempts"
                      : "Publishing outcomes"
                    : metrics[metric]}
                  : {range.start} to {range.end} (UTC). Bars share one scale
                  across all columns.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    {headers.map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.day}>
                      <th scope="row">
                        <time dateTime={row.day}>{row.day}</time>
                      </th>
                      {row.values.map((value, i) => (
                        <td key={headers[i]}>
                          {value.toLocaleString("en-US")}
                          <span
                            aria-hidden="true"
                            style={{ width: (100 * value) / max + "%" }}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {metric === "publishing-activity" && (
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      {headers.map((header, i) => (
                        <td key={header}>
                          {rows
                            .reduce((sum, row) => sum + row.values[i], 0)
                            .toLocaleString("en-US")}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </>
          );
        }}
      </PlatformRead>
    </section>
  );
}
