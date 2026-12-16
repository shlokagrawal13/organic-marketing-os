import { useState } from "react";
import {
  activityRange,
  parseActivity,
  parseRenderActivity,
  recentDays,
  utcDay,
} from "../../../packages/core/platform-activity";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

function chart(
  raw: unknown,
  range: Parameters<typeof parseActivity>[1],
  renders: boolean,
) {
  if (renders) {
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
  const [renders, setRenders] = useState(false);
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
        <button
          type="button"
          aria-pressed={!renders}
          onClick={() => setRenders(false)}
        >
          New records
        </button>
        <button
          type="button"
          aria-pressed={renders}
          onClick={() => setRenders(true)}
        >
          Render outcomes
        </button>
      </div>
      {renders ? (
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
        path={
          (renders
            ? "/platform/overview/render-activity?"
            : "/platform/overview/activity?") + new URLSearchParams(range)
        }
        parse={(raw) => chart(raw, range, renders)}
        onDenied={onDenied}
      >
        {({ rows, headers, undatedAllTime }) => {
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
                  {renders ? "Render outcomes" : "New records"}: {range.start}{" "}
                  to {range.end} (UTC). Bars share one scale across all columns.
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
              </table>
            </>
          );
        }}
      </PlatformRead>
    </section>
  );
}
