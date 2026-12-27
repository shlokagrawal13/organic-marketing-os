import {
  parseStorageReport,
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
    </section>
  );
}
