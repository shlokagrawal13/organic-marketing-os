import { useState } from "react";
import {
  activityRange,
  parseActivity,
  recentDays,
  utcDay,
} from "../../../packages/core/platform-activity";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

const series = ["users", "organizations", "content"] as const;
export function PlatformActivity({
  version,
  onDenied,
}: {
  version: number;
  onDenied: () => void;
}) {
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
      <p>
        New users, organizations and content items by creation date. Counts
        include drafts and reflect records still stored. Today is incomplete.
      </p>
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
        path={"/platform/overview/activity?" + new URLSearchParams(range)}
        parse={(raw) => parseActivity(raw, range)}
        onDenied={onDenied}
      >
        {(days) => {
          const max = Math.max(
            1,
            ...days.flatMap((row) => series.map((field) => row[field])),
          );
          return (
            <table className={styles.activity}>
              <caption>
                {range.start} to {range.end} (UTC). Bars share one scale across
                all columns.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Users</th>
                  <th scope="col">Orgs</th>
                  <th scope="col">Content</th>
                </tr>
              </thead>
              <tbody>
                {days.map((row) => (
                  <tr key={row.day}>
                    <th scope="row">
                      <time dateTime={row.day}>{row.day}</time>
                    </th>
                    {series.map((field) => (
                      <td key={field}>
                        {row[field].toLocaleString("en-US")}
                        <span
                          aria-hidden="true"
                          style={{ width: (100 * row[field]) / max + "%" }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }}
      </PlatformRead>
    </section>
  );
}
