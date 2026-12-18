"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "./api-client";
import {
  parseCampaignAnalyticsLookup,
  type AnalyticsCampaignLookupResult,
} from "../../../packages/core/analytics";
import { formatPercent, formatTimestamp } from "./analytics-helpers";
import styles from "./campaign-search-analytics.module.css";

function formatScheduleWindow(
  startsAt: string | null,
  endsAt: string | null,
): string {
  if (!startsAt && !endsAt) return "No schedule dates recorded";
  if (startsAt && endsAt) {
    return `${formatTimestamp(startsAt)} to ${formatTimestamp(endsAt)}`;
  }
  if (startsAt) return `Starts ${formatTimestamp(startsAt)}`;
  return `Ends ${formatTimestamp(endsAt)}`;
}

export default function CampaignSearchAnalyticsDetail({
  base,
  campaignId,
  campaignTitle,
  onBack,
  onOpenCampaign,
  onUnavailable,
  onDeniedRole,
}: {
  base: string;
  campaignId: string;
  campaignTitle: string;
  onBack: () => void;
  onOpenCampaign: () => void;
  onUnavailable: () => void;
  onDeniedRole: () => void;
}) {
  const [lookup, setLookup] = useState<Extract<
    AnalyticsCampaignLookupResult,
    { status: "ok" }
  > | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const generation = useRef(0);

  useEffect(() => {
    heading.current?.focus();
  }, [campaignId]);

  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    setLookup(null);
    setError("");

    api(
      `${base}/analytics/campaigns?campaignId=${encodeURIComponent(campaignId)}&take=1`,
      "GET",
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    )
      .then((raw) => {
        if (controller.signal.aborted || current !== generation.current) return;
        const parsed = parseCampaignAnalyticsLookup(raw, campaignId);
        if (parsed.status !== "ok") {
          setError("Could not verify analytics for this campaign.");
          return;
        }
        setLookup(parsed);
      })
      .catch((e) => {
        if (controller.signal.aborted || current !== generation.current) return;
        const status = (e as { status?: number })?.status;
        if (status === 403) {
          onDeniedRole();
          return;
        }
        if (status === 401 || status === 404) {
          onUnavailable();
          return;
        }
        setError("Could not load campaign analytics. Try again.");
      });

    return () => {
      generation.current += 1;
      controller.abort();
    };
  }, [base, campaignId, attempt, onUnavailable, onDeniedRole]);

  const campaign = lookup?.campaign ?? null;

  return (
    <section
      className={`panel workspace-search-panel ${styles.detailSection}`}
      aria-label="Campaign analytics details"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onBack();
        }
      }}
    >
      <div>
        <button type="button" className="text-button" onClick={onBack}>
          Back to search results
        </button>
      </div>
      <h1 ref={heading} tabIndex={-1}>
        Campaign analytics
      </h1>
      <p className={styles.scopeNotice}>
        Internal workspace production counts across all recorded campaign
        activity (no date filter). Live social reach, clicks, impressions, and
        revenue remain unavailable without connected external platform
        analytics.
      </p>

      {error ? (
        <div className="alert error" role="alert">
          <span>{error}</span>
          <div className={styles.actionRow}>
            <button
              type="button"
              className="button"
              onClick={() => {
                heading.current?.focus();
                setError("");
                setAttempt((n) => n + 1);
              }}
            >
              Retry analytics
            </button>
          </div>
        </div>
      ) : !lookup ? (
        <p role="status">
          Loading campaign analytics for {campaignTitle || "selected campaign"}…
        </p>
      ) : !campaign ? (
        <div role="status" className={styles.scopeNotice}>
          <strong>No recorded analytics found</strong>
          <p>
            No campaign matching <span className="mono">{campaignId}</span> was
            found in this workspace.
          </p>
          <div className={styles.actionRow}>
            <button
              type="button"
              className="button"
              onClick={() => {
                heading.current?.focus();
                setError("");
                setAttempt((n) => n + 1);
              }}
            >
              Retry analytics
            </button>
          </div>
        </div>
      ) : (
        <>
          <h2 className={styles.campaignTitle}>{campaign.name}</h2>
          <dl className={styles.statsGrid}>
            <div className={styles.statCard}>
              <dt>Campaign ID</dt>
              <dd>{campaign.id}</dd>
            </div>
            <div className={styles.statCard}>
              <dt>Goal</dt>
              <dd>{campaign.goal || "Not specified"}</dd>
            </div>
            <div className={styles.statCard}>
              <dt>Audience</dt>
              <dd>{campaign.audience || "Not specified"}</dd>
            </div>
            <div className={styles.statCard}>
              <dt>Schedule &amp; created</dt>
              <dd>
                {formatScheduleWindow(campaign.startsAt, campaign.endsAt)}
                <span className={styles.statSubtext}>
                  Created {formatTimestamp(campaign.createdAt)}
                </span>
              </dd>
            </div>
            <div className={styles.statCard}>
              <dt>Content items</dt>
              <dd>
                {campaign.contentTotal}
                <span className={styles.statSubtext}>
                  {campaign.contentTotal === 0
                    ? "0 recorded content items"
                    : `${campaign.statusCounts.DRAFT} draft · ${campaign.statusCounts.REVIEW} review · ${campaign.statusCounts.APPROVED} approved · ${campaign.statusCounts.ARCHIVED} archived`}
                </span>
              </dd>
            </div>
            <div className={styles.statCard}>
              <dt>Approval rate</dt>
              <dd>
                {campaign.approvalRatePercent === null
                  ? "Unavailable"
                  : formatPercent(campaign.approvalRatePercent)}
                <span className={styles.statSubtext}>
                  {campaign.approvalRatePercent === null
                    ? "No active non-archived content items recorded"
                    : "Approved out of active non-archived content"}
                </span>
              </dd>
            </div>
            <div className={styles.statCard}>
              <dt>Publication preparations</dt>
              <dd>
                {campaign.publicationIntentCount}
                <span className={styles.statSubtext}>
                  Saved workspace intents (not external posts)
                </span>
              </dd>
            </div>
            <div className={styles.statCard}>
              <dt>Confirmed publications</dt>
              <dd>
                {campaign.confirmedPublicationCount}
                <span className={styles.statSubtext}>
                  Internal confirmed upload attempts; live reach unavailable
                </span>
              </dd>
            </div>
          </dl>
          <div className={styles.actionRow}>
            <button type="button" className="button" onClick={onOpenCampaign}>
              Open campaign
            </button>
          </div>
        </>
      )}
    </section>
  );
}
