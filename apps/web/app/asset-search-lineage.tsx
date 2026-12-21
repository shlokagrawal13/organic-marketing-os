"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import {
  ASSET_CATEGORY_LABELS,
  ASSET_INTELLIGENCE_NOTICE,
} from "../../../packages/core/asset-intelligence";
import {
  parseAssetSearchLineage,
  type AssetSearchLineage,
} from "../../../packages/core/asset-search-lineage";
import styles from "./asset-search-lineage.module.css";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

function formatDate(iso: string): string {
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString()
    : "Unavailable";
}

export default function AssetSearchLineageDetail({
  base,
  assetId,
  assetTitle,
  onBack,
  onOpenAsset,
  onUnavailable,
  onDeniedRole,
}: {
  base: string;
  assetId: string;
  assetTitle: string;
  onBack: () => void;
  onOpenAsset: () => void;
  onUnavailable: () => void;
  onDeniedRole: () => void;
}) {
  const [lineage, setLineage] = useState<AssetSearchLineage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const generation = useRef(0);
  const activeScope = useRef(`${base}|${assetId}`);
  activeScope.current = `${base}|${assetId}`;

  useEffect(() => {
    heading.current?.focus();
  }, [base, assetId]);

  useEffect(() => {
    const scopeAtStart = `${base}|${assetId}`;
    const organizationId = base.startsWith("/workspaces/")
      ? base.slice("/workspaces/".length)
      : "";
    const current = ++generation.current;
    const controller = new AbortController();
    setLineage(null);
    setError("");
    setLoading(true);

    api(
      `${base}/asset-intelligence/${encodeURIComponent(assetId)}/lineage`,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
      .then((raw) => {
        if (
          controller.signal.aborted ||
          current !== generation.current ||
          scopeAtStart !== activeScope.current
        )
          return;
        const parsed = parseAssetSearchLineage(raw, {
          organizationId,
          assetId,
        });
        if (!parsed.ok) {
          setLineage(null);
          setError("Could not verify usage and lineage for this asset.");
          setLoading(false);
          return;
        }
        setLineage(parsed.data);
        setLoading(false);
      })
      .catch((e) => {
        if (
          controller.signal.aborted ||
          current !== generation.current ||
          scopeAtStart !== activeScope.current
        )
          return;
        const status = (e as { status?: number })?.status;
        if (status === 403) {
          setLineage(null);
          setError("");
          setLoading(false);
          onDeniedRole();
          return;
        }
        if (status === 401 || status === 404) {
          setLineage(null);
          setError("");
          setLoading(false);
          onUnavailable();
          return;
        }
        setLineage(null);
        setError("Could not load asset usage and lineage. Try again.");
        setLoading(false);
      });

    return () => {
      generation.current += 1;
      controller.abort();
    };
  }, [base, assetId, attempt, onUnavailable, onDeniedRole]);

  const asset = lineage?.asset ?? null;

  return (
    <section
      className={`panel workspace-search-panel ${styles.detailSection}`}
      aria-label="Asset usage and lineage details"
      aria-busy={loading || undefined}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      <button className="text-button" type="button" onClick={onBack}>
        Back to search results
      </button>
      <h1 ref={heading} className={styles.detailHeading} tabIndex={-1}>
        Asset usage and lineage
      </h1>
      <p className={styles.scopeNotice}>
        Read-only metadata summary. Private storage keys and signed media URLs
        are excluded from search results. {ASSET_INTELLIGENCE_NOTICE}
      </p>
      {error ? (
        <div className="alert error">
          <p role="alert">{error}</p>
          <div className={styles.actionRow}>
            <button
              className="button"
              type="button"
              disabled={loading}
              onClick={() => {
                heading.current?.focus();
                setAttempt((n) => n + 1);
              }}
            >
              Retry usage &amp; lineage
            </button>
          </div>
        </div>
      ) : loading || !lineage || !asset ? (
        <p role="status">Loading asset usage and lineage…</p>
      ) : (
        <>
          <h2>{asset.name || assetTitle || "Untitled asset"}</h2>
          <dl className={styles.statsGrid}>
            <div className={styles.statCard}>
              <dt>Media &amp; size</dt>
              <dd>{asset.kind}</dd>
              <span className={styles.statSubtext}>
                {asset.mimeType} · {formatBytes(asset.bytes)}
                {asset.width && asset.height
                  ? ` · ${asset.width}x${asset.height}`
                  : ""}
                {asset.duration !== null
                  ? ` · ${asset.duration.toFixed(1)}s`
                  : ""}
              </span>
            </div>
            <div className={styles.statCard}>
              <dt>Provenance</dt>
              <dd>
                {asset.provenance === "AI_GENERATED"
                  ? "AI generated"
                  : "Uploaded"}
              </dd>
              <span className={styles.statSubtext}>
                {asset.archived ? "Archived" : "Active"} · Rights note{" "}
                {asset.rightsNotePresent ? "recorded" : "missing"}
              </span>
            </div>
            <div className={styles.statCard}>
              <dt>Classification</dt>
              <dd>{ASSET_CATEGORY_LABELS[asset.primaryCategory]}</dd>
              <span className={styles.statSubtext}>
                Aspect: {asset.aspectProfile.replaceAll("_", " ").toLowerCase()}
                {asset.compatiblePresets.length > 0
                  ? ` · ${asset.compatiblePresets.join(", ")}`
                  : ""}
              </span>
            </div>
            <div className={styles.statCard}>
              <dt>Usage totals</dt>
              <dd>
                {lineage.usageTotals.draftSceneCount} draft ·{" "}
                {lineage.usageTotals.renderUsageCount} render
              </dd>
              <span className={styles.statSubtext}>
                {lineage.usageTotals.generationCount} AI generation record
                {lineage.usageTotals.generationCount === 1 ? "" : "s"}
              </span>
            </div>
          </dl>

          <section
            className={styles.lineageBlock}
            aria-label="Draft scene usage"
          >
            <h3>Draft scene usage</h3>
            {lineage.usageTotals.draftSceneTruncated && (
              <p className={styles.lineageMeta} role="status">
                Showing {lineage.draftSceneUsage.length} of{" "}
                {lineage.usageTotals.draftSceneCount} active draft scene
                references.
              </p>
            )}
            {lineage.draftSceneUsage.length === 0 ? (
              <p className={styles.lineageMeta}>
                No active draft scene references recorded for this asset.
              </p>
            ) : (
              <ul className={styles.lineageList}>
                {lineage.draftSceneUsage.map((item) => (
                  <li
                    key={`${item.contentId}:${item.sceneId}:${item.field}`}
                    className={styles.lineageItem}
                  >
                    <strong>{item.contentTitle || "Untitled content"}</strong>
                    <span className={styles.lineageMeta}>
                      {item.platform} ·{" "}
                      {item.contentStatus.toLowerCase().replaceAll("_", " ")} ·
                      Scene {item.sceneNumber} (
                      {item.field === "audioAssetId" ? "audio" : "visual"})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.lineageBlock} aria-label="Render usage">
            <h3>Render usage</h3>
            {lineage.usageTotals.renderUsageTruncated && (
              <p className={styles.lineageMeta} role="status">
                Showing {lineage.renderUsage.length} of{" "}
                {lineage.usageTotals.renderUsageCount} render references.
              </p>
            )}
            {lineage.renderUsage.length === 0 ? (
              <p className={styles.lineageMeta}>
                No render jobs recorded using this asset.
              </p>
            ) : (
              <ul className={styles.lineageList}>
                {lineage.renderUsage.map((item) => (
                  <li key={item.renderId} className={styles.lineageItem}>
                    <strong>{item.contentTitle || "Untitled content"}</strong>
                    <span className={styles.lineageMeta}>
                      Rev {item.contentRevision} · Render{" "}
                      {item.status.toLowerCase()} ·{" "}
                      {item.approved ? "Approved" : "Not approved"} ·{" "}
                      {formatDate(item.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className={styles.lineageBlock}
            aria-label="Generation lineage"
          >
            <h3>Generation lineage</h3>
            {lineage.usageTotals.generationTruncated && (
              <p className={styles.lineageMeta} role="status">
                Showing {lineage.generationProvenance.length} of{" "}
                {lineage.usageTotals.generationCount} generation records.
              </p>
            )}
            {lineage.generationProvenance.length === 0 ? (
              <p className={styles.lineageMeta}>
                No AI generation records linked to this asset.
              </p>
            ) : (
              <ul className={styles.lineageList}>
                {lineage.generationProvenance.map((gen) => (
                  <li key={gen.id} className={styles.lineageItem}>
                    <strong>{gen.state}</strong>
                    <span className={styles.lineageMeta}>
                      Recorded {formatDate(gen.createdAt)}
                      {gen.attachedRevision !== null
                        ? ` · Attached rev ${gen.attachedRevision}`
                        : ""}
                      {gen.completedAt
                        ? ` · Completed ${formatDate(gen.completedAt)}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className={styles.actionRow}>
            <button className="button" type="button" onClick={onOpenAsset}>
              Open asset library
            </button>
            <button
              className="button"
              type="button"
              disabled={loading}
              onClick={() => {
                heading.current?.focus();
                setAttempt((n) => n + 1);
              }}
            >
              Refresh usage &amp; lineage
            </button>
          </div>
        </>
      )}
    </section>
  );
}
