"use client";

import { ExternalLink } from "lucide-react";
import { useId } from "react";
import { researchCategories } from "../../../packages/core/research";
import {
  RESEARCH_FRESHNESS_STATES,
  RESEARCH_REVIEW_STATUSES,
  hasActiveExplorerFilters,
  type ResearchCategory,
  type ResearchExplorerFilters,
  type ResearchFreshnessFilter,
  type ResearchReviewFilter,
} from "../../../packages/core/research-explorer";
import type { ResearchInsight } from "../../../packages/core/research-insight";
import { ResearchInsightView } from "./research-insight";
import styles from "./research-intelligence.module.css";

export type ResearchRecordViewModel = {
  id: string;
  organizationId: string;
  revision: number;
  title: string;
  category: ResearchCategory;
  temporalScope:
    "CURRENT" | "HISTORICAL" | "EVERGREEN" | "EMERGING" | "EXPIRED";
  summary: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  observedAt: string | null;
  market: string;
  language: string;
  provenance: "MANUAL";
  collectedAt: string;
  updatedAt: string;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  freshness: "MISSING" | "STALE" | "CURRENT";
  freshnessReason: string;
  expiresAt: string | null;
  eligibleForStrategy: boolean;
  insight: ResearchInsight | null;
  insightIssue: string | null;
};

function labelCase(value: string) {
  return value[0] + value.slice(1).toLowerCase();
}

function safeHttpsUrl(value: string | null) {
  try {
    const parsed = new URL(value || "");
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

export function ResearchExplorerFiltersForm({
  draftFilters,
  canReset,
  dateError,
  onChange,
  onApply,
  onReset,
}: {
  draftFilters: ResearchExplorerFilters;
  canReset: boolean;
  dateError: string;
  onChange: (next: ResearchExplorerFilters) => void;
  onApply: (event: React.FormEvent) => void;
  onReset: () => void;
}) {
  const categoryId = useId();
  const reviewId = useId();
  const freshnessId = useId();
  const marketId = useId();
  const languageId = useId();
  const fromId = useId();
  const toId = useId();
  const errorId = useId();

  return (
    <form className={styles.filterBox} onSubmit={onApply} noValidate>
      <div className={styles.filterGrid}>
        <label htmlFor={categoryId}>
          Filter category
          <select
            id={categoryId}
            value={draftFilters.category}
            onChange={(e) =>
              onChange({
                ...draftFilters,
                category: e.target.value as ResearchCategory | "",
              })
            }
          >
            <option value="">All categories</option>
            {researchCategories.map((cat) => (
              <option key={cat} value={cat}>
                {labelCase(cat)}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor={reviewId}>
          Filter review status
          <select
            id={reviewId}
            value={draftFilters.reviewStatus}
            onChange={(e) =>
              onChange({
                ...draftFilters,
                reviewStatus: e.target.value as ResearchReviewFilter | "",
              })
            }
          >
            <option value="">All reviews</option>
            {RESEARCH_REVIEW_STATUSES.map((status) => (
              <option key={status} value={status}>
                {labelCase(status)}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor={freshnessId}>
          Filter freshness
          <select
            id={freshnessId}
            value={draftFilters.freshness}
            onChange={(e) =>
              onChange({
                ...draftFilters,
                freshness: e.target.value as ResearchFreshnessFilter | "",
              })
            }
          >
            <option value="">All freshness</option>
            {RESEARCH_FRESHNESS_STATES.map((state) => (
              <option key={state} value={state}>
                {labelCase(state)}
              </option>
            ))}
          </select>
        </label>

        <label htmlFor={marketId}>
          Filter market
          <input
            id={marketId}
            type="text"
            maxLength={100}
            placeholder="Exact market, e.g. India"
            value={draftFilters.market}
            onChange={(e) =>
              onChange({ ...draftFilters, market: e.target.value })
            }
          />
        </label>

        <label htmlFor={languageId}>
          Filter language
          <input
            id={languageId}
            type="text"
            maxLength={80}
            placeholder="Exact language, e.g. English"
            value={draftFilters.language}
            onChange={(e) =>
              onChange({ ...draftFilters, language: e.target.value })
            }
          />
        </label>

        <label htmlFor={fromId}>
          Observed from (UTC)
          <input
            id={fromId}
            type="date"
            value={draftFilters.observedFrom}
            aria-invalid={dateError ? "true" : undefined}
            aria-describedby={dateError ? errorId : undefined}
            onChange={(e) =>
              onChange({ ...draftFilters, observedFrom: e.target.value })
            }
          />
        </label>

        <label htmlFor={toId}>
          Observed to (UTC)
          <input
            id={toId}
            type="date"
            value={draftFilters.observedTo}
            aria-invalid={dateError ? "true" : undefined}
            aria-describedby={dateError ? errorId : undefined}
            onChange={(e) =>
              onChange({ ...draftFilters, observedTo: e.target.value })
            }
          />
        </label>
      </div>

      {dateError && (
        <p id={errorId} className="alert error" role="alert">
          {dateError}
        </p>
      )}

      <div className={styles.filterActions}>
        <button className="button primary" type="submit">
          Apply evidence filters
        </button>
        <button
          className="button"
          type="button"
          disabled={!canReset}
          onClick={onReset}
        >
          Reset evidence filters
        </button>
      </div>
    </form>
  );
}

export function ResearchReadOnlyPreviewCard({
  record,
  listedRevision,
  canEdit,
  onClose,
  onSwitchToEdit,
}: {
  record: ResearchRecordViewModel;
  listedRevision?: number;
  canEdit: boolean;
  onClose: () => void;
  onSwitchToEdit: (record: ResearchRecordViewModel) => void;
}) {
  const validLink = safeHttpsUrl(record.sourceUrl);
  return (
    <section
      className={styles.previewCard}
      aria-label="Read-only source preview"
    >
      <div className={styles.previewHeader}>
        <div>
          <span className="eyebrow muted">
            UNSAVED EDITS PRESERVED · {labelCase(record.category)} · REVISION{" "}
            {record.revision}
          </span>
          <h3>{record.title}</h3>
        </div>
        <div className={styles.filterActions}>
          {canEdit && (
            <button
              className="button"
              type="button"
              onClick={() => onSwitchToEdit(record)}
            >
              Discard edits and open in editor
            </button>
          )}
          <button className="button" type="button" onClick={onClose}>
            Close preview
          </button>
        </div>
      </div>

      {listedRevision !== undefined && listedRevision !== record.revision && (
        <p className="inline-notice" role="status">
          Refreshed live record at revision {record.revision} (listed at
          revision {listedRevision}).
        </p>
      )}

      <div className="tag-row">
        <span className="pill">Review: {labelCase(record.reviewStatus)}</span>
        <span className="pill">
          {record.temporalScope === "HISTORICAL"
            ? `Observation: ${record.freshness === "CURRENT" ? "Fresh" : labelCase(record.freshness)}`
            : `Evidence: ${labelCase(record.freshness)}`}
        </span>
        <span className="pill">{labelCase(record.temporalScope)}</span>
      </div>

      <p className="research-summary">{record.summary}</p>
      <ResearchInsightView value={record.insight} category={record.category} />

      <dl className="research-facts">
        <div>
          <dt>Source reference</dt>
          <dd>
            {validLink ? (
              <a href={validLink} target="_blank" rel="noopener noreferrer">
                {record.sourceLabel || validLink}{" "}
                <ExternalLink size={13} aria-label="opens in a new tab" />
              </a>
            ) : (
              record.sourceLabel || "No valid HTTPS source supplied"
            )}
          </dd>
        </div>
        <div>
          <dt>Observed at · user declared</dt>
          <dd>
            {record.observedAt
              ? new Date(record.observedAt).toLocaleString()
              : "Not supplied"}
          </dd>
        </div>
        <div>
          <dt>Market / language</dt>
          <dd>
            {record.market || "Market not supplied"} /{" "}
            {record.language || "Language not supplied"}
          </dd>
        </div>
      </dl>
    </section>
  );
}
