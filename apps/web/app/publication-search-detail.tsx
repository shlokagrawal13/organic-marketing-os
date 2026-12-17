"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import type { SearchResult } from "./workspace-search";

import { z } from "zod";

const preparationSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  contentId: z.string().uuid(),
  contentRevision: z.number().int().positive(),
  platform: z.string().min(1),
  status: z.enum(["PREPARED", "INVALIDATED", "CANCELED"]),
  snapshot: z.object({ title: z.unknown().optional() }),
});
type Preparation = z.infer<typeof preparationSchema>;

export default function PublicationSearchDetail({
  base,
  id,
  onBack,
  onUnavailable,
  onOpenContent,
}: {
  base: string;
  id: string;
  onBack: () => void;
  onUnavailable: () => void;
  onOpenContent: (result: SearchResult) => void;
}) {
  const [preparation, setPreparation] = useState<Preparation | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    api(
      `${base}/publication-intents/${id}`,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const parsed = preparationSchema.safeParse(data);
        if (
          !parsed.success ||
          parsed.data.id !== id ||
          base !== "/workspaces/" + parsed.data.organizationId
        ) {
          setError("Could not verify this publication preparation.");
          return;
        }
        setPreparation(parsed.data);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(e?.status)) {
          onUnavailable();
          return;
        }
        setError("Could not load this publication preparation.");
      });
    return () => controller.abort();
  }, [base, id, attempt, onUnavailable]);
  const title =
    typeof preparation?.snapshot?.title === "string"
      ? preparation.snapshot.title
      : "Untitled preparation";
  return (
    <section
      className="panel workspace-search-panel"
      aria-label="Publication preparation details"
    >
      <button className="text-button" onClick={onBack}>
        Back to search results
      </button>
      <h1 ref={heading} tabIndex={-1}>
        Publication preparation
      </h1>
      <p>
        This saved preparation is not evidence of a successful external post.
        Upload attempts and schedules require their separate review.
      </p>
      {error ? (
        <div className="alert error" role="alert">
          {error}
          <button
            className="button"
            type="button"
            onClick={() => {
              heading.current?.focus();
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Retry preparation
          </button>
        </div>
      ) : !preparation ? (
        <p role="status">Loading publication preparation…</p>
      ) : (
        <>
          <h2>{title}</h2>
          <dl>
            <dt>Preparation ID</dt>
            <dd>{preparation.id}</dd>
            <dt>Preparation status</dt>
            <dd>{preparation.status}</dd>
            <dt>Saved content revision</dt>
            <dd>{preparation.contentRevision}</dd>
            <dt>Platform</dt>
            <dd>{preparation.platform}</dd>
          </dl>
          <p>
            The linked content may have changed since this preparation was
            saved.
          </p>
          <button
            className="button"
            onClick={() =>
              onOpenContent({
                kind: "content",
                id: preparation.contentId,
                title,
                summary: "",
                status: preparation.status,
                archived: false,
              })
            }
          >
            Open current content
          </button>
        </>
      )}
    </section>
  );
}
