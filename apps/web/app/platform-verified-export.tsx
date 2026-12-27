import { useLayoutEffect, useRef, useState } from "react";
import { api } from "./api-client";

export function VerifiedExport({
  label = "Export CSV",
  path,
  filename,
  displayed,
  serialize,
  onDenied,
}: {
  path: string;
  filename: string;
  label?: string;
  displayed: string;
  serialize: (raw: unknown) => string;
  onDenied: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // PlatformRead remounts this child on a filter change or refresh.
  useLayoutEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const raw = await api(
        path,
        "GET",
        undefined,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      );
      if (controller.signal.aborted) return;
      if (serialize(raw) !== displayed) {
        setError("Report changed. Refresh before exporting.");
        return;
      }
      const url = URL.createObjectURL(
        new Blob([displayed], { type: "text/csv;charset=utf-8" }),
      );
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes((e as { status?: number }).status ?? 0)) {
        onDenied();
        return;
      }
      setError("Could not verify this report. Try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button"
        aria-disabled={busy}
        onClick={download}
      >
        {busy ? "Verifying report…" : label}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
