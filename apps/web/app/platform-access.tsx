"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api-client";

const PlatformOperations = dynamic(() => import("./platform-operations"), {
  loading: () => <p role="status">Opening platform operations…</p>,
});

// Workspace membership neither grants nor limits platform authority. The API
// checks the verified allowlist again on every read.
export function usePlatformPanel(verifiedUserId?: string) {
  const [granted, setGranted] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const revoke = useCallback(() => {
    pending.current?.abort();
    setGranted(null);
  }, []);

  useEffect(() => {
    if (!verifiedUserId) {
      revoke();
      return;
    }
    function check() {
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      api("/platform/access", "GET", undefined, request.signal)
        .then((access) => {
          if (!request.signal.aborted)
            setGranted(access?.allowed === true ? verifiedUserId! : null);
        })
        .catch(() => {
          if (!request.signal.aborted) setGranted(null);
        });
    }
    check();
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    return () => {
      pending.current?.abort();
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [verifiedUserId, revoke]);

  return verifiedUserId && granted === verifiedUserId ? (
    <PlatformOperations key={verifiedUserId} onDenied={revoke} />
  ) : null;
}
