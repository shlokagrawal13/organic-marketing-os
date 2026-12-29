import { useState } from "react";
import {
  utcDay,
  reportEndQuery,
} from "../../../packages/core/platform-activity";
import {
  parseStorageReport,
  parseAssetMonths,
  assetMonthsCsv,
  storageCsv,
  type StorageKind,
} from "../../../packages/core/platform-storage";
import { VerifiedExport } from "./platform-verified-export";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

const storagePath = "/platform/overview/storage";
const labels: Record<StorageKind, string> = {
  assets: "Active assets",
  archived: "Archived assets",
  renders: "Render outputs",
  cache: "Scene cache",
  thumbnails: "Thumbnails",
  captions: "Captions",
  staged: "Staged media",
};
const number = new Intl.NumberFormat("en-US");
export function PlatformStorage({ onDenied }: { onDenied: () => void }) {
  return (
    <section className={"panel " + styles.box} aria-labelledby="media-storage">
      <h2 id="media-storage">Recorded media storage</h2>
      <p>
        Current file references across all workspaces. References may share an
        object. This report does not measure S3 usage or include untracked
        objects and older versions.
      </p>
      <PlatformRead
        path={storagePath}
        parse={(raw) => ({
          ...parseStorageReport(raw),
          displayed: storageCsv(raw),
        })}
        onDenied={onDenied}
      >
        {({ rows, total, displayed }) => (
          <>
            <p role="status">
              <strong>{number.format(total.bytes)} known bytes</strong> across{" "}
              {number.format(total.references - total.unknown)} measured
              references. Missing sizes: {number.format(total.unknown)}.
            </p>
            <VerifiedExport
              label="Export storage CSV"
              filename="recorded-media-storage.csv"
              path={storagePath}
              displayed={displayed}
              serialize={storageCsv}
              onDenied={onDenied}
            />
            <p>
              Blank byte counts mean all sizes are missing. Import known_bytes
              as text to preserve large integers in spreadsheets.
            </p>
            <details>
              <summary>
                Size coverage: {number.format(total.references - total.unknown)}{" "}
                of {number.format(total.references)} references measured
              </summary>
              <div className={styles.metrics}>
                {rows.map(({ kind, references, unknown }) => {
                  const measured = references - unknown;
                  const counts =
                    number.format(measured) +
                    " of " +
                    number.format(references);
                  return (
                    <div key={kind}>
                      <b>{labels[kind]}</b>
                      {references ? (
                        <>
                          <small>{counts} measured</small>
                          <meter
                            className={styles.share}
                            aria-label={labels[kind] + " size coverage"}
                            max={references}
                            value={measured}
                            aria-valuetext={counts + " measured"}
                          />
                        </>
                      ) : (
                        <small>No references</small>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
            <table className={styles.activity + " " + styles.storage}>
              <caption>
                Retained media by type. Bars show the share of known bytes.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Refs</th>
                  <th scope="col">Missing sizes</th>
                  <th scope="col">Known bytes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.kind}>
                    <th scope="row">{labels[r.kind]}</th>
                    <td>{number.format(r.references)}</td>
                    <td>{number.format(r.unknown)}</td>
                    <td>
                      {r.references > 0 && r.references === r.unknown
                        ? "Unknown"
                        : number.format(r.bytes)}
                      {r.bytes > 0 && (
                        <span
                          aria-hidden="true"
                          style={{
                            width:
                              (100 * Number(r.bytes)) / Number(total.bytes) +
                              "%",
                          }}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Archived assets still count. Generated files move from staged
              media to assets when attached. Thumbnails and captions have no
              recorded size.
            </p>
          </>
        )}
      </PlatformRead>
      <AssetHistory onDenied={onDenied} />
    </section>
  );
}

function AssetHistory({ onDenied }: { onDenied: () => void }) {
  const [date, setDate] = useState(() => utcDay());
  const [end, setEnd] = useState("");
  const path =
    "/platform/overview/storage-months?" + new URLSearchParams({ end });
  const serialize = (raw: unknown) => assetMonthsCsv(raw, end);
  return (
    <section aria-label="Asset creation history">
      <h3>Retained assets by creation month</h3>
      <p>
        Up to 12 UTC months through the selected date. Counts include assets
        archived since creation. Deleted assets are absent. This shows current
        records grouped by creation date, not past storage balances.
      </p>
      <form
        className={styles.filters}
        onSubmit={(event) => {
          event.preventDefault();
          if (reportEndQuery.safeParse({ end: date }).success) setEnd(date);
        }}
      >
        <label>
          Assets through (UTC)
          <input
            type="date"
            min="0001-01-01"
            max={utcDay()}
            required
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setEnd("");
            }}
          />
        </label>
        <button type="submit" className="button" disabled={!!end}>
          Show asset history
        </button>
      </form>
      {end && (
        <PlatformRead
          key={end}
          path={path}
          onDenied={onDenied}
          parse={(raw) => {
            const months = parseAssetMonths(raw, end);
            return {
              months,
              displayed: serialize(raw),
              peak: Math.max(...months.map((row) => Number(row.bytes))),
            };
          }}
        >
          {({ months, displayed, peak }) => (
            <>
              <VerifiedExport
                label="Export asset history CSV"
                path={path}
                displayed={displayed}
                serialize={serialize}
                onDenied={onDenied}
                filename={"asset-history-" + end + ".csv"}
              />
              <p>
                Bars compare known bytes with the largest month shown. Archived
                assets are included in the total. A blank byte count in the CSV
                means all sizes are unknown.
              </p>
              <div
                role="region"
                tabIndex={0}
                aria-label="Monthly asset table"
                style={{ overflowX: "auto" }}
              >
                <table
                  className={styles.activity}
                  style={{ tableLayout: "auto", minWidth: "42rem" }}
                >
                  <caption>Retained assets through {end} UTC</caption>
                  <thead>
                    <tr>
                      {[
                        "Created",
                        "Total assets",
                        "Archived now",
                        "Missing sizes",
                        "Known bytes",
                      ].map((label) => (
                        <th scope="col" key={label}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...months].reverse().map((row) => (
                      <tr key={row.month}>
                        <th scope="row">{row.month.slice(0, 7)}</th>
                        <td>{number.format(row.references)}</td>
                        <td>{number.format(row.archived)}</td>
                        <td>{number.format(row.unknown)}</td>
                        <td>
                          {row.references > 0 && row.references === row.unknown
                            ? "Unknown"
                            : number.format(BigInt(row.bytes))}
                          {Number(row.bytes) > 0 && (
                            <span
                              aria-hidden="true"
                              style={{
                                width: (100 * Number(row.bytes)) / peak + "%",
                              }}
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </PlatformRead>
      )}
    </section>
  );
}
