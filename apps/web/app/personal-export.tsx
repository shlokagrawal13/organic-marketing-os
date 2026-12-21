"use client";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import {
  streamAndVerifyNdjsonResponse,
  triggerVerifiedBlobDownload,
} from "./ndjson-export-verifier";

const cap = 1024 * 1024;
const date = z.iso.datetime();
const text = z.string();
const record = z.strictObject({
  type: text,
  data: z.record(text, z.unknown()),
});
const membership = z.strictObject({
  organizationId: text,
  organizationName: text,
  organizationCreatedAt: date,
  role: text,
  joinedAt: date,
});

export function verifyPersonalDownload(
  response: Response,
  userId: string,
  signal: AbortSignal,
) {
  const identity = {
    scope: z.literal("personal-account"),
    schemaVersion: z.literal(1),
    userId: z.literal(userId),
  };
  const organizations = new Set<string>();
  let complete = false;
  return streamAndVerifyNdjsonResponse(response, {
    maxBytes: cap,
    signal,
    validateRecord({ lineIndex, record: row, sha256HexBeforeComplete }) {
      const { type, data } = record.parse(row);
      if (lineIndex === 0 && type === "manifest") {
        z.strictObject({
          ...identity,
          exportedAt: date,
          maxBytes: z.literal(cap),
          checksumNote: text,
        }).parse(data);
      } else if (lineIndex === 1 && type === "account") {
        z.strictObject({
          id: z.literal(userId),
          name: text,
          email: text,
          verifiedAt: date,
          createdAt: date,
        }).parse(data);
      } else if (lineIndex >= 2 && type === "membership") {
        const member = membership.parse(data);
        if (
          organizations.has(member.organizationId) ||
          organizations.size >= 500
        )
          throw Error("Invalid membership");
        organizations.add(member.organizationId);
      } else if (lineIndex >= 2 && type === "complete") {
        z.strictObject({
          ...identity,
          count: z.literal(1 + organizations.size),
          counts: z.strictObject({
            manifest: z.literal(1),
            account: z.literal(1),
            membership: z.literal(organizations.size),
          }),
          sha256: z.literal(sha256HexBeforeComplete()),
        }).parse(data);
        complete = true;
        return "complete";
      } else throw Error("Invalid personal export");
      return "hash";
    },
    finalize() {
      if (!complete) throw Error("Incomplete personal export");
      return true;
    },
  });
}

export function PersonalExport({
  userId,
  onExpired,
}: {
  userId: string;
  onExpired: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useLayoutEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [userId],
  );
  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const currentPassword = new FormData(event.currentTarget).get(
      "exportPassword",
    );
    event.currentTarget.reset();
    setBusy(true);
    setDone(false);
    setError("");
    try {
      const response = await fetch("/api/auth/personal-export", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "MarketingOS",
        },
        body: JSON.stringify({ currentPassword }),
        cache: "no-store",
        signal,
      });
      if (signal.aborted) return;
      if (response.status === 401) {
        onExpired();
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 429
            ? "Wait one minute before retrying."
            : response.status === 403
              ? "Check your password and email verification. Retry in one minute."
              : "Could not prepare your account export. Try again later.",
        );
        return;
      }
      const { blob } = await verifyPersonalDownload(response, userId, signal);
      if (signal.aborted || controller !== request.current) return;
      triggerVerifiedBlobDownload(blob, "personal-account.ndjson");
      setDone(true);
    } catch {
      if (!signal.aborted)
        setError(
          "Download failed or could not be verified. Retry in one minute.",
        );
    } finally {
      if (controller === request.current) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <section className="panel" aria-labelledby="account-export-title">
      <h3 id="account-export-title">Export my account</h3>
      <p>
        Your profile and active workspace memberships in NDJSON format.
        Workspace content and other users are excluded. Keep this file private.
      </p>
      <form onSubmit={download}>
        <label>
          Confirm password to export
          <input
            required
            type="password"
            autoComplete="current-password"
            name="exportPassword"
            maxLength={128}
            disabled={busy}
          />
        </label>
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Preparing download..." : "Download account data"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {done && <p role="status">Account file verified. Download started.</p>}
    </section>
  );
}
