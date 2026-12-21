"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Download, RefreshCw, CheckCircle2, CircleAlert } from "lucide-react";
import { api } from "./api-client";
import { parseNdjsonDownloadFilename } from "./operations-governance-helpers";
import {
  triggerVerifiedBlobDownload,
  verifyWorkspaceExportResponse,
} from "./ndjson-export-verifier";
import { OperationsGovernancePanel } from "./operations-governance-panel";
import WebhooksPanel from "./webhooks-panel";
const size = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MiB`;
export default function OperationsWorkspace({ base }: { base: string }) {
  return <WorkspaceHealth key={base} base={base} />;
}
function WorkspaceHealth({ base }: { base: string }) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [exporting, setExporting] = useState(false),
    [exportError, setExportError] = useState(""),
    [exportBanner, setExportBanner] = useState("");
  const [denied, deny] = useState(false);

  const mountedRef = useRef(true);
  const scopeRef = useRef(base);
  scopeRef.current = base;
  const deniedRef = useRef(denied);
  const exportingRef = useRef(false);
  const exportControllerRef = useRef<AbortController | null>(null);
  const statusControllerRef = useRef<AbortController | null>(null);

  const onDenied = useCallback(() => {
    if (!mountedRef.current || deniedRef.current) return;
    deniedRef.current = true;
    statusControllerRef.current?.abort();
    statusControllerRef.current = null;
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    exportingRef.current = false;
    setExporting(false);
    setData(null);
    setError("");
    setExportError("");
    setExportBanner("");
    deny(true);
  }, []);

  const load = useCallback(async () => {
    statusControllerRef.current?.abort();
    const controller = new AbortController();
    statusControllerRef.current = controller;
    setBusy(true);
    setError("");
    try {
      const next = await api(
        base + "/operations/status",
        "GET",
        undefined,
        controller.signal,
      );
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        scopeRef.current !== base ||
        deniedRef.current
      ) {
        return;
      }
      setData(next);
    } catch (e) {
      if (
        !mountedRef.current ||
        controller.signal.aborted ||
        (e instanceof Error && e.name === "AbortError")
      ) {
        return;
      }
      if ([401, 403, 404].includes((e as { status: number }).status))
        return onDenied();
      setError("Could not refresh workspace health. Try again.");
    } finally {
      if (statusControllerRef.current === controller) {
        statusControllerRef.current = null;
        if (mountedRef.current) setBusy(false);
      }
    }
  }, [base, onDenied]);

  useEffect(() => {
    void load();
  }, [load]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      statusControllerRef.current?.abort();
      statusControllerRef.current = null;
      exportControllerRef.current?.abort();
      exportControllerRef.current = null;
      exportingRef.current = false;
    };
  }, []);

  async function exportData() {
    if (exportingRef.current || deniedRef.current) return;

    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;
    const requestedBase = base;
    const expectedOrgId = requestedBase.startsWith("/workspaces/")
      ? requestedBase.slice("/workspaces/".length)
      : requestedBase;

    exportingRef.current = true;
    setExporting(true);
    setExportError("");
    setExportBanner("");

    try {
      const response = await fetch(`/api${requestedBase}/operations/export`, {
        cache: "no-store",
        credentials: "include",
        signal: controller.signal,
        headers: {
          "X-Requested-With": "MarketingOS",
        },
      });
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        deniedRef.current ||
        scopeRef.current !== requestedBase
      ) {
        return;
      }
      if ([401, 403, 404].includes(response.status)) {
        onDenied();
        return;
      }
      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "Export cooldown active. Wait one minute before trying again."
            : "Workspace export failed. Try again.",
        );
      }

      const verified = await verifyWorkspaceExportResponse(response, {
        organizationId: expectedOrgId,
        signal: controller.signal,
        shouldContinue: () =>
          mountedRef.current &&
          !deniedRef.current &&
          scopeRef.current === requestedBase &&
          !controller.signal.aborted,
      });

      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        deniedRef.current ||
        scopeRef.current !== requestedBase
      ) {
        return;
      }

      const filename = parseNdjsonDownloadFilename(
        response.headers.get("content-disposition"),
        "workspace-data.ndjson",
      );
      triggerVerifiedBlobDownload(verified.blob, filename);
      setExportBanner(
        `Downloaded verified workspace NDJSON (${filename}) with ${verified.meta.totalRecords} record${verified.meta.totalRecords === 1 ? "" : "s"}. SHA-256 verification detects transfer corruption or tampering and does not authenticate the sender.`,
      );
    } catch (e) {
      if (
        (e instanceof Error && e.name === "AbortError") ||
        controller.signal.aborted ||
        !mountedRef.current ||
        deniedRef.current ||
        scopeRef.current !== requestedBase
      ) {
        return;
      }
      const message =
        e instanceof TypeError
          ? "Workspace export failed due to a network interruption. Retry workspace export."
          : (e as Error).message || "Workspace export failed.";
      setExportError(message);
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        exportingRef.current = false;
        if (mountedRef.current) setExporting(false);
      }
    }
  }
  if (denied)
    return <p role="alert">Workspace health access is unavailable.</p>;
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow muted">KNOW WHAT IS READY</span>
          <h1>Workspace health</h1>
          <p>Check availability, review usage and keep a copy of your work.</p>
        </div>
        <button className="button" disabled={busy} onClick={load}>
          <RefreshCw size={16} />
          {busy ? "Checking…" : "Refresh status"}
        </button>
      </div>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {!data && !error && <p role="status">Checking workspace services…</p>}
      {data && (
        <>
          <section className="panel ops-services">
            <div className="section-top">
              <h2>Service availability</h2>
              <span className="small-copy">
                Checked {new Date(data.checkedAt).toLocaleTimeString()}
              </span>
            </div>
            {data.services.map((s: any) => (
              <div className="ops-service" key={s.name}>
                <span>
                  {s.ready ? (
                    <CheckCircle2 size={18} />
                  ) : (
                    <CircleAlert size={18} />
                  )}{" "}
                  {s.name}
                </span>
                <span className={`pill ${s.ready ? "connected" : ""}`}>
                  {s.ready ? "Available" : "Needs attention"}
                </span>
              </div>
            ))}
            <p className="small-copy">
              Availability shows the current service checks. It does not certify
              provider quality or production readiness.
            </p>
          </section>
          <div className="ops-grid">
            <section className="panel">
              <h2>Media storage</h2>
              <p className="small-copy">
                {data.storage.assets} uploaded or generated assets, including
                archived files.
              </p>
              <label className="ops-storage-label" htmlFor="source-usage">
                Originals: {size(data.storage.sourceBytes)} of{" "}
                {size(data.storage.sourceLimitBytes)}
              </label>
              <progress
                id="source-usage"
                max={data.storage.sourceLimitBytes}
                value={data.storage.sourceBytes}
              />
              <dl className="ops-totals">
                <div>
                  <dt>Rendered MP4s</dt>
                  <dd>{size(data.storage.renderBytes)}</dd>
                </div>
                <div>
                  <dt>Reusable scenes</dt>
                  <dd>{size(data.storage.sceneCacheBytes)}</dd>
                </div>
              </dl>
              <p className="small-copy">
                Tracked file sizes only; thumbnails, captions and orphan files
                are excluded. Automatic cleanup is not available yet.
              </p>
            </section>
            <section className="panel">
              <h2>Generation services</h2>
              {data.providers.length ? (
                data.providers.map((p: any) => (
                  <p className="ops-provider" key={p.name}>
                    <strong>
                      {p.name}: {p.model}
                    </strong>
                    <span className="small-copy">
                      {p.qualityTier || "standard"} quality · {p.state}
                      {p.health && (
                        <>
                          {" "}
                          · {p.health.attempts} attempts · {p.health.failures}{" "}
                          failures
                        </>
                      )}
                      . Live output is not verified by this check.
                    </span>
                  </p>
                ))
              ) : (
                <p>
                  No text AI provider configured. Manual drafting and
                  uploaded-media rendering remain available.
                </p>
              )}
              <p className="small-copy">
                Email:{" "}
                {data.emailConfigured
                  ? "configured; delivery requires a separate check"
                  : "not configured"}
                .
              </p>
            </section>
          </div>
          <section className="panel">
            <h2>Job history</h2>
            <p className="small-copy">
              Generated media:{" "}
              {data.jobs.media?.length
                ? data.jobs.media
                    .map(
                      (row: any) =>
                        `${row.state.toLowerCase().replaceAll("_", " ")}: ${row._count}`,
                    )
                    .join(" · ")
                : "no requests yet"}
              . Review individual jobs in Asset library → Generate with AI.
            </p>
            <div className="content-table-wrap">
              <table
                className="content-table"
                aria-label="Workflow status counts"
              >
                <thead>
                  <tr>
                    <th scope="col">Workflow</th>
                    <th scope="col">Queued</th>
                    <th scope="col">Running</th>
                    <th scope="col">Succeeded</th>
                    <th scope="col">Failed</th>
                    <th scope="col">Canceled</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["Text AI", data.jobs.ai],
                    ["Video renders", data.jobs.renders],
                  ].map(([label, rows]: any) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {[
                        "QUEUED",
                        "RUNNING",
                        "SUCCEEDED",
                        "FAILED",
                        "CANCELED",
                      ].map((state) => (
                        <td key={state}>
                          {rows.find((r: any) => r.status === state)?._count ||
                            0}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small-copy">
              Counts belong to this workspace. Open Create with AI or Video
              studio to inspect individual jobs.
            </p>
          </section>
          <div className="ops-grid">
            <section className="panel">
              <h2>Export workspace data</h2>
              <p>
                Download all workspace records, including brand versions,
                content, campaigns, comments, media metadata and job history.
              </p>
              <p className="small-copy">
                The NDJSON file includes a completion record and checksum. Media
                files use private download references. Passwords, sessions and
                credentials are excluded. This data export is not a database
                restore backup. Limit: 64 MiB, one export per minute.
              </p>
              <button
                type="button"
                className="button primary"
                onClick={() => void exportData()}
                disabled={exporting}
              >
                <Download size={16} aria-hidden="true" />
                {exporting ? "Preparing export…" : "Export workspace data"}
              </button>
              {exportBanner && (
                <div className="inline-notice" role="status">
                  {exportBanner}
                </div>
              )}
              {exportError && (
                <div className="alert error" role="alert">
                  <span>{exportError}</span>
                  <button
                    type="button"
                    className="button"
                    disabled={exporting}
                    onClick={() => void exportData()}
                  >
                    Retry workspace export
                  </button>
                </div>
              )}
            </section>
            <section className="panel">
              <h2>Still to come</h2>
              <p className="small-copy">
                These capabilities require additional development and
                verification.
              </p>
              <ul className="ops-pending">
                {data.unavailable.map((name: string) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </section>
          </div>
          <OperationsGovernancePanel
            onDenied={onDenied}
            base={base}
            onMutated={load}
          />
          <WebhooksPanel onDenied={onDenied} base={base} />
        </>
      )}
    </>
  );
}
