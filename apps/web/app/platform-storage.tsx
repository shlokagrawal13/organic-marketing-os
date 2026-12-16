import {
  parseStorageReport,
  type StorageKind,
} from "../../../packages/core/platform-storage";
import { PlatformRead } from "./platform-read";
import styles from "./platform-operations.module.css";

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
        path="/platform/overview/storage"
        parse={parseStorageReport}
        onDenied={onDenied}
      >
        {({ rows, total }) => (
          <>
            <p role="status">
              <strong>{number.format(total.bytes)} known bytes</strong> across{" "}
              {number.format(total.references - total.unknown)} measured
              references. Missing sizes: {number.format(total.unknown)}.
            </p>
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
