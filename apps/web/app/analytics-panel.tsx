"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CalendarDays,
  Download,
  Layers3,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { api, download } from "./api-client";
import AttributionPanel from "./attribution-panel";
import styles from "./analytics-panel.module.css";
import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_DOMAINS,
  ANALYTICS_DOMAIN_LABELS,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  buildAnalyticsCsvReport,
  buildAnalyticsQueryString,
  buildAnalyticsReportPayload,
  buildCoreAnalyticsScopeKey,
  buildDrilldownAnalyticsScopeKey,
  buildPresetDateRange,
  buildTrendsAnalyticsScopeKey,
  canExportAnalyticsReport,
  canReadAiUsageAnalytics,
  canReadInternalAnalytics,
  checkAnalyticsTrendsWindowSupport,
  downloadCsvReport,
  formatAiCostLabel,
  formatBytes,
  formatComparisonPercent,
  formatDateRangeSummary,
  formatDurationSeconds,
  formatEnumLabel,
  formatEstimateCoverage,
  formatLatencyMs,
  formatPercent,
  formatSignedDelta,
  formatTimestamp,
  formatTrendPartialLabel,
  formatTrendWindowSourceLabel,
  formatUsd,
  getDomainStatuses,
  supportsCampaignFilter,
  validateAnalyticsDateRange,
  type AnalyticsAiUsageResponse,
  type AnalyticsAiUsageTrendsResponse,
  type AnalyticsCampaignItem,
  type AnalyticsCampaignsResponse,
  type AnalyticsDomain,
  type AnalyticsDrilldownResponse,
  type AnalyticsOverview,
  type AnalyticsTrendsResponse,
} from "./analytics-helpers";

const CAMPAIGNS_PAGE_TAKE = 10;
const DRILLDOWN_PAGE_TAKE = 15;

function EmptyCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">
        <Layers3 size={23} />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

type TrendMetricFilter =
  "all" | "contentCreated" | "rendersSucceeded" | "confirmedPublications";

const TREND_METRIC_VIEW_OPTIONS: Array<{
  key: TrendMetricFilter;
  label: string;
}> = [
  { key: "all", label: "All series" },
  { key: "contentCreated", label: "Content" },
  { key: "rendersSucceeded", label: "Renders" },
  { key: "confirmedPublications", label: "Confirmed pubs" },
];

function TrendsSection({
  headingId,
  campaignSelectId,
  campaignOptions,
  trendCampaignId,
  onChangeCampaign,
  trends,
  loading,
  error,
  unavailableReason,
  onRetry,
  onSwitchTo30Days,
}: {
  headingId: string;
  campaignSelectId: string;
  campaignOptions: AnalyticsCampaignItem[];
  trendCampaignId: string;
  onChangeCampaign: (campaignId: string) => void;
  trends: AnalyticsTrendsResponse | null;
  loading: boolean;
  error: string;
  unavailableReason: string | null;
  onRetry: () => void;
  onSwitchTo30Days: () => void;
}) {
  const [metricView, setMetricView] = useState<TrendMetricFilter>("all");

  const showContent = metricView === "all" || metricView === "contentCreated";
  const showRenders = metricView === "all" || metricView === "rendersSucceeded";
  const showPubs =
    metricView === "all" || metricView === "confirmedPublications";

  const hasZeroActivity = Boolean(
    trends &&
    trends.totals.contentCreated === 0 &&
    trends.totals.rendersSucceeded === 0 &&
    trends.totals.confirmedPublications === 0,
  );

  const maxDayValue = trends
    ? Math.max(
        1,
        ...trends.days.map((d) =>
          Math.max(
            showContent ? d.contentCreated : 0,
            showRenders ? d.rendersSucceeded : 0,
            showPubs ? d.confirmedPublications : 0,
          ),
        ),
      )
    : 1;

  const campaignInList =
    !trendCampaignId || campaignOptions.some((c) => c.id === trendCampaignId);

  return (
    <section
      className={`panel usage-panel analytics-panel ${styles.trendSection}`}
      aria-labelledby={headingId}
    >
      <div className={styles.trendHeader}>
        <div className={styles.trendTitleGroup}>
          <div className="analytics-section-head">
            <h2 id={headingId}>Daily production trends</h2>
            {trends && (
              <span className="pill">
                <TrendingUp size={14} aria-hidden="true" />
                {trends.window.dayCount} UTC day
                {trends.window.dayCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <p className={styles.trendSubtitle}>
            Database-grouped UTC daily totals with equal-length prior-period
            comparison. External social reach and engagement remain unavailable.
          </p>
        </div>

        <div className={styles.trendControls}>
          <label htmlFor={campaignSelectId} className={styles.trendSelectLabel}>
            Campaign scope
            <select
              id={campaignSelectId}
              value={trendCampaignId}
              disabled={Boolean(unavailableReason)}
              onChange={(e) => onChangeCampaign(e.target.value)}
            >
              <option value="">All workspace campaigns</option>
              {campaignOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {!campaignInList && trendCampaignId && (
                <option value={trendCampaignId}>
                  {trends?.filters.campaignName || "Selected campaign"}
                </option>
              )}
            </select>
          </label>

          <div
            className="filter-tabs"
            role="group"
            aria-label="Trend series display filter"
          >
            {TREND_METRIC_VIEW_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={metricView === opt.key ? "selected" : undefined}
                aria-pressed={metricView === opt.key}
                onClick={() => setMetricView(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {unavailableReason ? (
        <div className={styles.disclosureNote} role="status">
          <strong>Trend data unavailable for this window:</strong>{" "}
          {unavailableReason}{" "}
          <button type="button" className="button" onClick={onSwitchTo30Days}>
            Use Last 30 days
          </button>
        </div>
      ) : error ? (
        <div className="alert error analytics-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="button" onClick={onRetry}>
            Retry trends
          </button>
        </div>
      ) : loading && !trends ? (
        <p className="muted" role="status">
          Loading daily trend series…
        </p>
      ) : (
        trends && (
          <>
            <div className={styles.statusStrip}>
              <span className="pill">
                {formatTrendWindowSourceLabel(trends.window.windowSource)}
              </span>
              {trends.window.isPartial && (
                <span className="pill">
                  Incomplete period: includes current UTC day or boundary cut
                </span>
              )}
              {trends.filters.campaignName && (
                <span className="pill">
                  Campaign: {trends.filters.campaignName}
                </span>
              )}
            </div>

            {(trends.dataQuality.undatedSucceededRendersExcluded > 0 ||
              trends.dataQuality.undatedConfirmedAttemptsExcluded > 0) && (
              <p className={styles.disclosureNote}>
                Data completeness note:{" "}
                {trends.dataQuality.undatedSucceededRendersExcluded} succeeded
                render
                {trends.dataQuality.undatedSucceededRendersExcluded === 1
                  ? ""
                  : "s"}{" "}
                and {trends.dataQuality.undatedConfirmedAttemptsExcluded}{" "}
                confirmed publication attempt
                {trends.dataQuality.undatedConfirmedAttemptsExcluded === 1
                  ? ""
                  : "s"}{" "}
                created in range lacked <code>completedAt</code> and are
                excluded from daily buckets. Schedules alone are never counted
                as confirmed publications.
              </p>
            )}

            {hasZeroActivity && (
              <div className={styles.disclosureNote} role="status">
                <strong>Zero recorded internal activity</strong> across{" "}
                {trends.window.startDay} to {trends.window.endDay} (
                {trends.window.dayCount} UTC days)
                {trends.filters.campaignName
                  ? ` for campaign ${trends.filters.campaignName}`
                  : ""}
                . Counts reflect zero logged database events, not unavailable
                connectors.
              </div>
            )}

            {trends.comparison && (
              <div
                className={styles.comparisonWrap}
                role="region"
                aria-label="Previous period comparison"
              >
                <div className={styles.comparisonRanges}>
                  <span>
                    <strong>Current period:</strong> {trends.window.startDay} to{" "}
                    {trends.window.endDay} ({trends.window.dayCount} UTC days
                    {trends.window.isPartial ? ", partial" : ""})
                  </span>
                  <span>
                    <strong>Previous period:</strong>{" "}
                    {trends.comparison.previousWindow.startDay} to{" "}
                    {trends.comparison.previousWindow.endDay} (
                    {trends.comparison.previousWindow.dayCount} UTC days
                    {trends.comparison.previousWindow.isPartial
                      ? ", partial"
                      : ""}
                    )
                  </span>
                </div>
                <div className={styles.comparisonGrid}>
                  {(
                    [
                      {
                        key: "contentCreated",
                        label: "Content created",
                        metric: trends.comparison.metrics.contentCreated,
                      },
                      {
                        key: "rendersSucceeded",
                        label: "Completed renders",
                        metric: trends.comparison.metrics.rendersSucceeded,
                      },
                      {
                        key: "confirmedPublications",
                        label: "Confirmed publications",
                        metric: trends.comparison.metrics.confirmedPublications,
                      },
                    ] as const
                  ).map((entry) => (
                    <div key={entry.key} className={styles.comparisonCard}>
                      <span className={styles.comparisonLabel}>
                        {entry.label}
                      </span>
                      <div className={styles.comparisonValueRow}>
                        <b>{entry.metric.current}</b>
                        <span className={styles.comparisonDelta}>
                          Delta {formatSignedDelta(entry.metric.delta)}
                        </span>
                      </div>
                      <p className={styles.comparisonBaseline}>
                        {formatComparisonPercent(entry.metric)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <figure className={styles.chartFigure}>
              <figcaption className={styles.chartCaption}>
                <span>
                  Daily UTC counts ({trends.window.startDay} to{" "}
                  {trends.window.endDay}
                  {hasZeroActivity ? " — all days 0" : ""})
                </span>
                <ul className={styles.chartLegend}>
                  {showContent && (
                    <li className={styles.legendItem}>
                      <span
                        aria-hidden="true"
                        className={`${styles.swatch} ${styles.swatchContent}`}
                      />
                      Content created ({trends.totals.contentCreated})
                    </li>
                  )}
                  {showRenders && (
                    <li className={styles.legendItem}>
                      <span
                        aria-hidden="true"
                        className={`${styles.swatch} ${styles.swatchRenders}`}
                      />
                      Completed renders ({trends.totals.rendersSucceeded})
                    </li>
                  )}
                  {showPubs && (
                    <li className={styles.legendItem}>
                      <span
                        aria-hidden="true"
                        className={`${styles.swatch} ${styles.swatchPubs}`}
                      />
                      Confirmed publications (
                      {trends.totals.confirmedPublications})
                    </li>
                  )}
                </ul>
              </figcaption>

              <div
                className={styles.chartViewport}
                role="region"
                tabIndex={0}
                aria-label="Daily production bar chart"
              >
                <ul className={styles.barList}>
                  {trends.days.map((day) => {
                    const contentPct =
                      day.contentCreated > 0
                        ? Math.max(
                            6,
                            Math.round(
                              (day.contentCreated / maxDayValue) * 100,
                            ),
                          )
                        : 0;
                    const renderPct =
                      day.rendersSucceeded > 0
                        ? Math.max(
                            6,
                            Math.round(
                              (day.rendersSucceeded / maxDayValue) * 100,
                            ),
                          )
                        : 0;
                    const pubPct =
                      day.confirmedPublications > 0
                        ? Math.max(
                            6,
                            Math.round(
                              (day.confirmedPublications / maxDayValue) * 100,
                            ),
                          )
                        : 0;
                    const shortLabel = `${day.date.slice(5)}${day.isPartial ? "*" : ""}`;
                    const summaryTitle = `${day.date}: ${day.contentCreated} content, ${day.rendersSucceeded} completed renders, ${day.confirmedPublications} confirmed publications (${formatTrendPartialLabel(day.isPartial, day.partialReason)})`;
                    return (
                      <li
                        key={day.date}
                        title={summaryTitle}
                        className={`${styles.barGroup}${day.isPartial ? ` ${styles.barGroupPartial}` : ""}`}
                      >
                        <div className={styles.barColumns} aria-hidden="true">
                          {showContent && (
                            <span className={styles.barTrack}>
                              {contentPct > 0 && (
                                <span
                                  className={`${styles.barFill} ${styles.barContent}`}
                                  style={{ height: `${contentPct}%` }}
                                />
                              )}
                            </span>
                          )}
                          {showRenders && (
                            <span className={styles.barTrack}>
                              {renderPct > 0 && (
                                <span
                                  className={`${styles.barFill} ${styles.barRenders}`}
                                  style={{ height: `${renderPct}%` }}
                                />
                              )}
                            </span>
                          )}
                          {showPubs && (
                            <span className={styles.barTrack}>
                              {pubPct > 0 && (
                                <span
                                  className={`${styles.barFill} ${styles.barPubs}`}
                                  style={{ height: `${pubPct}%` }}
                                />
                              )}
                            </span>
                          )}
                        </div>
                        <span
                          aria-hidden="true"
                          className={styles.barDateLabel}
                        >
                          {shortLabel}
                        </span>
                        <span className="sr-only">{summaryTitle}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </figure>

            <div className={styles.trendTableWrap}>
              <table
                className="content-table"
                aria-label="Daily production trends breakdown"
              >
                <thead>
                  <tr>
                    <th scope="col">UTC date</th>
                    <th scope="col">Content created</th>
                    <th scope="col">Completed renders</th>
                    <th scope="col">Confirmed publications</th>
                    <th scope="col">Period status</th>
                  </tr>
                </thead>
                <tbody>
                  {trends.days.map((day) => (
                    <tr key={day.date}>
                      <th scope="row">
                        {day.date}
                        {day.isPartial && (
                          <span className={styles.partialCellTag}>Partial</span>
                        )}
                      </th>
                      <td>{day.contentCreated}</td>
                      <td>{day.rendersSucceeded}</td>
                      <td>{day.confirmedPublications}</td>
                      <td>
                        {formatTrendPartialLabel(
                          day.isPartial,
                          day.partialReason,
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <details className={styles.definitionsBox}>
              <summary>Metric definitions and provenance</summary>
              <dl className={styles.definitionsList}>
                {Object.entries(
                  trends.definitions ?? ANALYTICS_TREND_METRIC_DEFINITIONS,
                ).map(([key, def]) => (
                  <div key={key}>
                    <dt>
                      {def.label} ({def.sourceTable}.{def.timestampField})
                    </dt>
                    <dd>{def.rule}</dd>
                  </div>
                ))}
                <div>
                  <dt>Source &amp; aggregation</dt>
                  <dd>
                    {trends.provenance.source} — {trends.provenance.aggregation}
                  </dd>
                </div>
                <div>
                  <dt>Limitations</dt>
                  <dd>{trends.provenance.limitations}</dd>
                </div>
              </dl>
            </details>
          </>
        )
      )}
    </section>
  );
}

function DrilldownTable({
  domain,
  items,
}: {
  domain: AnalyticsDomain;
  items: Array<Record<string, any>>;
}) {
  if (!items.length) {
    return (
      <EmptyCard title="No matching records">
        No {ANALYTICS_DOMAIN_LABELS[domain].toLowerCase()} records matched the
        selected filters.
      </EmptyCard>
    );
  }

  return (
    <div className="content-table-wrap">
      <table
        className="content-table"
        aria-label={`${ANALYTICS_DOMAIN_LABELS[domain]} drill-down records`}
      >
        <thead>
          <tr>
            {domain === "content" && (
              <>
                <th scope="col">Title</th>
                <th scope="col">Platform & format</th>
                <th scope="col">Campaign</th>
                <th scope="col">Status</th>
                <th scope="col">Planned / updated</th>
              </>
            )}
            {domain === "renders" && (
              <>
                <th scope="col">Content</th>
                <th scope="col">Revision & scenes</th>
                <th scope="col">Status</th>
                <th scope="col">Output & duration</th>
                <th scope="col">Approved / completed</th>
              </>
            )}
            {domain === "ai" && (
              <>
                <th scope="col">Task</th>
                <th scope="col">Status</th>
                <th scope="col">Attempts</th>
                <th scope="col">Created / completed</th>
              </>
            )}
            {domain === "media" && (
              <>
                <th scope="col">Generation</th>
                <th scope="col">State</th>
                <th scope="col">Quoted credits</th>
                <th scope="col">Quoted / actual cost</th>
                <th scope="col">Created / completed</th>
              </>
            )}
            {domain === "publications" && (
              <>
                <th scope="col">Content</th>
                <th scope="col">Platform & revision</th>
                <th scope="col">Intent / schedule</th>
                <th scope="col">Attempt outcome</th>
                <th scope="col">Due / completed</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            if (domain === "content") {
              return (
                <tr key={item.id}>
                  <td>
                    <b>{item.title}</b>
                    <small>Revision {item.revision}</small>
                  </td>
                  <td>
                    {item.platform}
                    <small>{item.format}</small>
                  </td>
                  <td>{item.campaignName || "Unassigned"}</td>
                  <td>{formatEnumLabel(item.status)}</td>
                  <td>
                    {formatTimestamp(item.plannedAt || item.updatedAt)}
                    <small>Created {formatTimestamp(item.createdAt)}</small>
                  </td>
                </tr>
              );
            }
            if (domain === "renders") {
              return (
                <tr key={item.id}>
                  <td>
                    <b>{item.contentTitle}</b>
                    <small>{item.contentPlatform}</small>
                  </td>
                  <td>
                    Rev {item.contentRevision}
                    <small>
                      {item.totalScenes} scenes ({item.reusedScenes} reused)
                    </small>
                  </td>
                  <td>{formatEnumLabel(item.status)}</td>
                  <td>
                    {formatBytes(item.outputBytes)}
                    <small>{formatDurationSeconds(item.durationSeconds)}</small>
                  </td>
                  <td>
                    {formatTimestamp(item.approvedAt || item.completedAt)}
                    <small>Created {formatTimestamp(item.createdAt)}</small>
                  </td>
                </tr>
              );
            }
            if (domain === "ai") {
              return (
                <tr key={item.id}>
                  <td>
                    <b>{formatEnumLabel(item.task)}</b>
                    <small>{item.id.slice(0, 8)}</small>
                  </td>
                  <td>{formatEnumLabel(item.status)}</td>
                  <td>{item.attempts}</td>
                  <td>
                    {formatTimestamp(item.createdAt)}
                    <small>
                      {item.completedAt
                        ? `Completed ${formatTimestamp(item.completedAt)}`
                        : item.startedAt
                          ? `Started ${formatTimestamp(item.startedAt)}`
                          : "Not started"}
                    </small>
                  </td>
                </tr>
              );
            }
            if (domain === "media") {
              return (
                <tr key={item.id}>
                  <td>
                    <b>Asset job {item.id.slice(0, 8)}</b>
                    <small>
                      {item.attachedRevision !== null &&
                      item.attachedRevision !== undefined
                        ? `Attached rev ${item.attachedRevision}`
                        : "Unattached"}
                    </small>
                  </td>
                  <td>{formatEnumLabel(item.state)}</td>
                  <td>{item.quotedCredits}</td>
                  <td>
                    {formatUsd(item.quotedCostUsd)}
                    <small>Actual: {formatUsd(item.actualCostUsd)}</small>
                  </td>
                  <td>
                    {formatTimestamp(item.createdAt)}
                    <small>
                      {item.completedAt
                        ? `Completed ${formatTimestamp(item.completedAt)}`
                        : "In progress"}
                    </small>
                  </td>
                </tr>
              );
            }
            return (
              <tr key={item.id}>
                <td>
                  <b>{item.contentTitle}</b>
                  <small>{item.id.slice(0, 8)}</small>
                </td>
                <td>
                  {item.platform}
                  <small>Rev {item.contentRevision}</small>
                </td>
                <td>
                  Intent: {formatEnumLabel(item.status)}
                  <small>
                    Schedule: {formatEnumLabel(item.scheduleStatus)}
                  </small>
                </td>
                <td>
                  {formatEnumLabel(item.attemptStatus)}
                  {item.attemptOutcomeCode && (
                    <small>{item.attemptOutcomeCode}</small>
                  )}
                </td>
                <td>
                  {formatTimestamp(
                    item.scheduleDueAt ||
                      item.attemptCompletedAt ||
                      item.createdAt,
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AiUsageSection({
  headingId,
  canViewUsage,
  aiUsage,
  aiUsageTrends,
  trendsUnavailableReason,
  loading,
}: {
  headingId: string;
  canViewUsage: boolean;
  aiUsage: AnalyticsAiUsageResponse | null;
  aiUsageTrends: AnalyticsAiUsageTrendsResponse | null;
  trendsUnavailableReason: string | null;
  loading: boolean;
}) {
  const aiEstimatedLabel = aiUsage
    ? formatAiCostLabel({
        costUsd: aiUsage.totals.estimatedCostUsd,
        costStatus: aiUsage.totals.costStatus,
        pricedCount: aiUsage.totals.pricedEvents,
        totalCount: aiUsage.totals.events,
      })
    : "$0.00";
  const mediaActualLabel = aiUsage
    ? formatAiCostLabel({
        costUsd: aiUsage.totals.mediaActualCostUsd,
        costStatus: aiUsage.totals.mediaActualCostStatus,
        pricedCount: aiUsage.totals.mediaActualPricedCount,
        totalCount: aiUsage.totals.mediaGenerations,
      })
    : "$0.00";
  const coverageText = aiUsage
    ? formatEstimateCoverage(
        aiUsage.totals.pricedEvents,
        aiUsage.totals.events,
        aiUsage.totals.estimateCoveragePercent,
      )
    : "0/0 (N/A)";
  const unreportedTokens = aiUsage?.totals.tokensUnreportedEvents ?? 0;

  return (
    <section
      className={`panel usage-panel analytics-panel ${styles.trendSection}`}
      aria-labelledby={headingId}
    >
      <div className="analytics-section-head">
        <h2 id={headingId}>AI & media usage</h2>
        {aiUsage && (
          <span className="pill">
            {aiUsage.totals.events} AI call
            {aiUsage.totals.events === 1 ? "" : "s"} ·{" "}
            {aiUsage.totals.mediaGenerations} media job
            {aiUsage.totals.mediaGenerations === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {!canViewUsage ? (
        <div className="inline-notice" role="status">
          Provider cost and token usage analytics are restricted to Owner,
          Admin, and Analyst roles.
        </div>
      ) : loading && !aiUsage ? (
        <p className="muted" role="status">
          Loading AI and media usage rollups…
        </p>
      ) : aiUsage ? (
        <>
          <dl className="analytics-summary-strip">
            <div>
              <dt>Logged calls</dt>
              <dd>{aiUsage.totals.events}</dd>
            </div>
            <div>
              <dt>Succeeded / failed / unknown</dt>
              <dd>
                {aiUsage.totals.succeeded} / {aiUsage.totals.failed} /{" "}
                {aiUsage.totals.unknownOutcomeCount}
              </dd>
            </div>
            <div>
              <dt>Tokens (in / out)</dt>
              <dd>
                {aiUsage.totals.inputTokens} / {aiUsage.totals.outputTokens}
                {unreportedTokens > 0
                  ? ` (${unreportedTokens} missing telemetry)`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Estimate coverage</dt>
              <dd>{coverageText}</dd>
            </div>
            <div>
              <dt>Estimated AI cost (rates)</dt>
              <dd>{aiEstimatedLabel}</dd>
            </div>
            <div>
              <dt>Average latency</dt>
              <dd>{formatLatencyMs(aiUsage.totals.avgLatencyMs)}</dd>
            </div>
            <div>
              <dt>Media credits / actual charges</dt>
              <dd>
                {aiUsage.totals.mediaQuotedCredits} cr · {mediaActualLabel}
              </dd>
            </div>
          </dl>

          <p className={styles.disclosureNote}>
            Model-rate AI cost estimates and billed Media actual charges are
            tracked separately and never combined.
            {aiUsage.totals.costStatus === "UNKNOWN" &&
              " No AI calls in this range carried cost estimates; cost is Unknown rather than $0.00."}
            {aiUsage.totals.costStatus === "PARTIAL" &&
              ` Partial total: ${aiUsage.totals.unpricedEvents} of ${aiUsage.totals.events} AI calls lacked estimates.`}
          </p>

          {aiUsage.byProviderModel.length ? (
            <div className="content-table-wrap">
              <table
                className="content-table"
                aria-label="AI usage breakdown by provider and model"
              >
                <thead>
                  <tr>
                    <th scope="col">Provider / model</th>
                    <th scope="col">Quality tier</th>
                    <th scope="col">Calls (ok / fail)</th>
                    <th scope="col">Tokens (in / out)</th>
                    <th scope="col">Estimate coverage</th>
                    <th scope="col">Avg latency</th>
                    <th scope="col">Estimated cost</th>
                  </tr>
                </thead>
                <tbody>
                  {aiUsage.byProviderModel.map((row) => (
                    <tr key={`${row.provider}:${row.model}:${row.qualityTier}`}>
                      <td>
                        <b>
                          {row.provider} / {row.model}
                        </b>
                        {row.fallbackCount > 0 && (
                          <small>{row.fallbackCount} fallback</small>
                        )}
                      </td>
                      <td>{row.qualityTier || "default"}</td>
                      <td>
                        {row.events} ({row.succeeded} / {row.failed})
                        {row.unknownOutcomeCount > 0 && (
                          <small>
                            {row.unknownOutcomeCount} unknown outcome
                          </small>
                        )}
                      </td>
                      <td>
                        {row.inputTokens} / {row.outputTokens}
                      </td>
                      <td>
                        {formatEstimateCoverage(
                          row.pricedEvents,
                          row.events,
                          row.estimateCoveragePercent,
                        )}
                      </td>
                      <td>{formatLatencyMs(row.avgLatencyMs)}</td>
                      <td>
                        {formatAiCostLabel({
                          costUsd: row.estimatedCostUsd,
                          costStatus: row.costStatus,
                          pricedCount: row.pricedEvents,
                          totalCount: row.events,
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">
              No AI provider calls were logged in this date range.
            </p>
          )}

          <div className="analytics-subsection">
            <h3>Daily AI &amp; media usage</h3>
            {trendsUnavailableReason ? (
              <p className={styles.disclosureNote}>
                Daily AI usage breakdown unavailable for this window:{" "}
                {trendsUnavailableReason}
              </p>
            ) : aiUsageTrends ? (
              <div className={styles.trendTableWrap}>
                <table
                  className="content-table"
                  aria-label="Daily AI usage breakdown"
                >
                  <thead>
                    <tr>
                      <th scope="col">UTC date</th>
                      <th scope="col">Calls (ok / fail / unknown)</th>
                      <th scope="col">Tokens (in / out)</th>
                      <th scope="col">Estimate coverage</th>
                      <th scope="col">Estimated AI cost</th>
                      <th scope="col">Media jobs &amp; actual charges</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiUsageTrends.days.map((day) => (
                      <tr key={day.date}>
                        <th scope="row">
                          {day.date}
                          {day.isPartial && (
                            <span className={styles.partialCellTag}>
                              Partial
                            </span>
                          )}
                        </th>
                        <td>
                          {day.events} ({day.succeeded} / {day.failed} /{" "}
                          {day.unknownOutcomeCount})
                        </td>
                        <td>
                          {day.inputTokens} / {day.outputTokens}
                          {day.tokensUnreportedEvents > 0 && (
                            <small>
                              {day.tokensUnreportedEvents} unreported
                            </small>
                          )}
                        </td>
                        <td>
                          {formatEstimateCoverage(
                            day.pricedEvents,
                            day.events,
                            day.estimateCoveragePercent,
                          )}
                        </td>
                        <td>
                          {formatAiCostLabel({
                            costUsd: day.estimatedCostUsd,
                            costStatus: day.costStatus,
                            pricedCount: day.pricedEvents,
                            totalCount: day.events,
                          })}
                        </td>
                        <td>
                          {day.mediaGenerations} ({day.mediaQuotedCredits} cr) ·{" "}
                          {formatAiCostLabel({
                            costUsd: day.mediaActualCostUsd,
                            costStatus: day.mediaActualCostStatus,
                            pricedCount: day.mediaActualPricedCount,
                            totalCount: day.mediaGenerations,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">
                No daily AI usage breakdown available for this selection.
              </p>
            )}
          </div>

          {aiUsage.byTask.length > 0 && (
            <div className="analytics-subsection">
              <h3>AI jobs by task</h3>
              <div className="content-table-wrap">
                <table
                  className="content-table"
                  aria-label="AI jobs grouped by task"
                >
                  <thead>
                    <tr>
                      <th scope="col">Task</th>
                      <th scope="col">Total</th>
                      <th scope="col">Succeeded</th>
                      <th scope="col">Failed</th>
                      <th scope="col">Queued / running</th>
                      <th scope="col">Completion rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiUsage.byTask.map((row) => (
                      <tr key={row.task}>
                        <td>
                          <b>{formatEnumLabel(row.task)}</b>
                        </td>
                        <td>{row.total}</td>
                        <td>{row.succeeded}</td>
                        <td>{row.failed}</td>
                        <td>
                          {row.queued} / {row.running}
                        </td>
                        <td>{formatPercent(row.completionRatePercent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <details className={styles.definitionsBox}>
            <summary>AI usage definitions, provenance and limitations</summary>
            <dl className={styles.definitionsList}>
              {Object.entries(
                aiUsage.definitions ??
                  aiUsageTrends?.definitions ??
                  ANALYTICS_AI_USAGE_DEFINITIONS,
              ).map(([key, def]) => (
                <div key={key}>
                  <dt>
                    {def.label} ({def.sourceTable}.{def.timestampField})
                  </dt>
                  <dd>{def.rule}</dd>
                </div>
              ))}
              <div>
                <dt>Source, event timestamps &amp; redaction</dt>
                <dd>
                  {aiUsage.provenance?.source ??
                    "PostgreSQL AIUsage, AIJob, and MediaGeneration tables"}{" "}
                  (timestamp:{" "}
                  {aiUsage.provenance?.eventTimestampField ?? "createdAt (UTC)"}
                  ). Raw prompts, outputs, credentials, routing metadata, and
                  provider request IDs are never exposed.
                </dd>
              </div>
              <div>
                <dt>Cost semantics &amp; limitations</dt>
                <dd>
                  {aiUsage.provenance?.limitations ??
                    "Cost estimates use configured model rates and returned token counts. Your provider invoice is authoritative. External reach, growth, revenue, and attribution remain unavailable."}
                </dd>
              </div>
            </dl>
          </details>
        </>
      ) : (
        <p className="muted">No AI usage summary is available yet.</p>
      )}
    </section>
  );
}

export default function AnalyticsPanel({
  base,
  role,
}: {
  base: string;
  role: string;
}) {
  const roleCanRead = canReadInternalAnalytics(role);
  const roleCanViewUsage = canReadAiUsageAnalytics(role);

  const [accessRevoked, setAccessRevoked] = useState(false);
  const [aiUsageRevoked, setAiUsageRevoked] = useState(false);
  const canRead = roleCanRead && !accessRevoked;
  const canViewUsage = roleCanViewUsage && !aiUsageRevoked && canRead;

  const [draftRange, setDraftRange] = useState({ startDate: "", endDate: "" });
  const [appliedRange, setAppliedRange] = useState({
    startDate: "",
    endDate: "",
  });
  const [activePreset, setActivePreset] = useState<
    "all" | "7d" | "30d" | "custom"
  >("all");
  const [dateError, setDateError] = useState("");

  const [coreSnapshot, setCoreSnapshot] = useState<{
    scopeKey: string;
    overview: AnalyticsOverview;
    campaigns: AnalyticsCampaignsResponse;
    campaignOptions: AnalyticsCampaignItem[];
    aiUsage: AnalyticsAiUsageResponse | null;
    aiUsageTrends: AnalyticsAiUsageTrendsResponse | null;
  } | null>(null);
  const [trendsSnapshot, setTrendsSnapshot] = useState<{
    scopeKey: string;
    data: AnalyticsTrendsResponse;
  } | null>(null);
  const [drilldownSnapshot, setDrilldownSnapshot] = useState<{
    scopeKey: string;
    data: AnalyticsDrilldownResponse;
  } | null>(null);

  const [trendCampaignId, setTrendCampaignId] = useState("");
  const [drilldownDomain, setDrilldownDomain] =
    useState<AnalyticsDomain>("content");
  const [drilldownStatus, setDrilldownStatus] = useState("");
  const [drilldownCampaignId, setDrilldownCampaignId] = useState("");

  const [loadingCore, setLoadingCore] = useState(canRead);
  const [loadingTrends, setLoadingTrends] = useState(canRead);
  const [loadingDrilldown, setLoadingDrilldown] = useState(canRead);
  const [loadingMoreCampaigns, setLoadingMoreCampaigns] = useState(false);
  const [loadingMoreDrilldown, setLoadingMoreDrilldown] = useState(false);

  const [coreError, setCoreError] = useState("");
  const [trendsError, setTrendsError] = useState("");
  const [drilldownError, setDrilldownError] = useState("");
  const [campaignMoreError, setCampaignMoreError] = useState("");
  const [drilldownMoreError, setDrilldownMoreError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [attributionRefreshNonce, setAttributionRefreshNonce] = useState(0);

  const coreGeneration = useRef(0);
  const trendsGeneration = useRef(0);
  const drilldownGeneration = useRef(0);
  const coreController = useRef<AbortController | null>(null);
  const trendsController = useRef<AbortController | null>(null);
  const drilldownController = useRef<AbortController | null>(null);
  const campaignMoreController = useRef<AbortController | null>(null);
  const drilldownMoreController = useRef<AbortController | null>(null);
  const previousBase = useRef(base);

  const drilldownHeadingRef = useRef<HTMLHeadingElement>(null);

  const startInputId = useId();
  const endInputId = useId();
  const dateErrorId = useId();
  const workflowHeadingId = useId();
  const externalHeadingId = useId();
  const trendsHeadingId = useId();
  const trendCampaignFilterId = useId();
  const campaignsHeadingId = useId();
  const drilldownHeadingId = useId();
  const drilldownStatusId = useId();
  const drilldownCampaignFilterId = useId();
  const aiUsageHeadingId = useId();

  const appliedStartDate = appliedRange.startDate;
  const appliedEndDate = appliedRange.endDate;
  const trendsSupport = checkAnalyticsTrendsWindowSupport({
    startDate: appliedStartDate,
    endDate: appliedEndDate,
  });
  const trendsUnavailableReason = trendsSupport.reason;

  const currentCoreScopeKey = buildCoreAnalyticsScopeKey(base, role, {
    startDate: appliedStartDate,
    endDate: appliedEndDate,
  });
  const currentTrendsScopeKey = buildTrendsAnalyticsScopeKey({
    base,
    role,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    campaignId: trendCampaignId,
  });
  const currentDrilldownScopeKey = buildDrilldownAnalyticsScopeKey({
    base,
    role,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    domain: drilldownDomain,
    status: drilldownStatus,
    campaignId: drilldownCampaignId,
  });

  const overview =
    canRead && coreSnapshot?.scopeKey === currentCoreScopeKey
      ? coreSnapshot.overview
      : null;
  const campaigns =
    canRead && coreSnapshot?.scopeKey === currentCoreScopeKey
      ? coreSnapshot.campaigns
      : null;
  const campaignOptions = (() => {
    const merged = new Map<string, AnalyticsCampaignItem>();
    for (const item of coreSnapshot?.scopeKey === currentCoreScopeKey
      ? coreSnapshot.campaignOptions
      : []) {
      merged.set(item.id, item);
    }
    for (const item of campaigns?.items ?? []) {
      merged.set(item.id, item);
    }
    return Array.from(merged.values());
  })();
  const aiUsage =
    canViewUsage && coreSnapshot?.scopeKey === currentCoreScopeKey
      ? coreSnapshot.aiUsage
      : null;
  const aiUsageTrends =
    canViewUsage &&
    !trendsUnavailableReason &&
    coreSnapshot?.scopeKey === currentCoreScopeKey
      ? coreSnapshot.aiUsageTrends
      : null;
  const trends =
    canRead &&
    !trendsUnavailableReason &&
    trendsSnapshot?.scopeKey === currentTrendsScopeKey
      ? trendsSnapshot.data
      : null;
  const drilldown =
    canRead && drilldownSnapshot?.scopeKey === currentDrilldownScopeKey
      ? drilldownSnapshot.data
      : null;

  const cancelAllInFlight = useCallback(() => {
    coreController.current?.abort();
    coreController.current = null;
    trendsController.current?.abort();
    trendsController.current = null;
    drilldownController.current?.abort();
    drilldownController.current = null;
    campaignMoreController.current?.abort();
    campaignMoreController.current = null;
    drilldownMoreController.current?.abort();
    drilldownMoreController.current = null;
    setLoadingMoreCampaigns(false);
    setLoadingMoreDrilldown(false);
  }, []);

  const revokeAccessState = useCallback(() => {
    coreGeneration.current++;
    trendsGeneration.current++;
    drilldownGeneration.current++;
    cancelAllInFlight();
    setAccessRevoked(true);
    setAiUsageRevoked(true);
    setCoreSnapshot(null);
    setTrendsSnapshot(null);
    setDrilldownSnapshot(null);
    setLoadingCore(false);
    setLoadingTrends(false);
    setLoadingDrilldown(false);
    setCoreError("");
    setTrendsError("");
    setDrilldownError("");
    setCampaignMoreError("");
    setDrilldownMoreError("");
  }, [cancelAllInFlight]);

  useEffect(() => {
    const baseChanged = previousBase.current !== base;
    previousBase.current = base;
    cancelAllInFlight();
    setAccessRevoked(false);
    setAiUsageRevoked(false);
    setCoreSnapshot(null);
    setTrendsSnapshot(null);
    setDrilldownSnapshot(null);
    setCoreError("");
    setTrendsError("");
    setDrilldownError("");
    setCampaignMoreError("");
    setDrilldownMoreError("");
    if (baseChanged) {
      setDraftRange({ startDate: "", endDate: "" });
      setAppliedRange({ startDate: "", endDate: "" });
      setActivePreset("all");
      setDateError("");
      setTrendCampaignId("");
      setDrilldownDomain("content");
      setDrilldownStatus("");
      setDrilldownCampaignId("");
      setAnnouncement("");
    }
  }, [base, cancelAllInFlight, role]);

  const loadCoreAnalytics = useCallback(async () => {
    if (!roleCanRead || accessRevoked) {
      campaignMoreController.current?.abort();
      campaignMoreController.current = null;
      setLoadingMoreCampaigns(false);
      setLoadingCore(false);
      setCoreSnapshot(null);
      return;
    }
    const generation = ++coreGeneration.current;
    coreController.current?.abort();
    campaignMoreController.current?.abort();
    campaignMoreController.current = null;
    const controller = new AbortController();
    coreController.current = controller;

    const scopeKey = buildCoreAnalyticsScopeKey(base, role, {
      startDate: appliedStartDate,
      endDate: appliedEndDate,
    });
    const fetchUsage = roleCanViewUsage && !aiUsageRevoked;

    setLoadingMoreCampaigns(false);
    setCampaignMoreError("");
    setCoreSnapshot(null);
    setLoadingCore(true);
    setCoreError("");

    const windowQuery = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
    });
    const campaignsQuery = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      take: CAMPAIGNS_PAGE_TAKE,
    });

    try {
      let usageForbiddenDuringFetch = false;
      const [
        nextOverview,
        nextCampaigns,
        allCampaignsPage,
        nextAiUsage,
        nextAiUsageTrends,
      ] = await Promise.all([
        api(
          `${base}/analytics/overview${windowQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
        api(
          `${base}/analytics/campaigns${campaignsQuery}`,
          "GET",
          undefined,
          controller.signal,
        ),
        windowQuery
          ? api(
              `${base}/analytics/campaigns?take=100`,
              "GET",
              undefined,
              controller.signal,
            ).catch((err) => {
              if (
                (err as { status?: number })?.status === 403 ||
                (err as { status?: number })?.status === 404
              ) {
                throw err;
              }
              return null;
            })
          : Promise.resolve(null),
        fetchUsage
          ? api(
              `${base}/analytics/ai-usage${windowQuery}`,
              "GET",
              undefined,
              controller.signal,
            ).catch((err) => {
              if ((err as { status?: number })?.status === 403) {
                usageForbiddenDuringFetch = true;
                return null;
              }
              throw err;
            })
          : Promise.resolve(null),
        fetchUsage && !trendsUnavailableReason
          ? api(
              `${base}/analytics/ai-usage-trends${windowQuery}`,
              "GET",
              undefined,
              controller.signal,
            ).catch((err) => {
              if ((err as { status?: number })?.status === 403) {
                usageForbiddenDuringFetch = true;
                return null;
              }
              throw err;
            })
          : Promise.resolve(null),
      ]);
      if (controller.signal.aborted || generation !== coreGeneration.current) {
        return;
      }
      if (usageForbiddenDuringFetch) {
        setAiUsageRevoked(true);
      }
      const optionsMap = new Map<string, AnalyticsCampaignItem>();
      for (const item of allCampaignsPage?.items ?? []) {
        optionsMap.set(item.id, item);
      }
      for (const item of nextCampaigns.items) {
        optionsMap.set(item.id, item);
      }
      setCoreSnapshot({
        scopeKey,
        overview: nextOverview,
        campaigns: nextCampaigns,
        campaignOptions: Array.from(optionsMap.values()),
        aiUsage: usageForbiddenDuringFetch ? null : nextAiUsage,
        aiUsageTrends: usageForbiddenDuringFetch ? null : nextAiUsageTrends,
      });
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== coreGeneration.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 404) {
        revokeAccessState();
        return;
      }
      setCoreError(
        (err as Error).message || "Unable to load internal analytics.",
      );
    } finally {
      if (coreController.current === controller) {
        coreController.current = null;
      }
      if (generation === coreGeneration.current) {
        setLoadingCore(false);
      }
    }
  }, [
    accessRevoked,
    aiUsageRevoked,
    appliedEndDate,
    appliedStartDate,
    base,
    revokeAccessState,
    role,
    roleCanRead,
    roleCanViewUsage,
    trendsUnavailableReason,
  ]);

  const loadDrilldown = useCallback(async () => {
    if (!roleCanRead || accessRevoked) {
      drilldownMoreController.current?.abort();
      drilldownMoreController.current = null;
      setLoadingMoreDrilldown(false);
      setLoadingDrilldown(false);
      setDrilldownSnapshot(null);
      return;
    }
    const generation = ++drilldownGeneration.current;
    drilldownController.current?.abort();
    drilldownMoreController.current?.abort();
    drilldownMoreController.current = null;
    const controller = new AbortController();
    drilldownController.current = controller;

    const scopeKey = buildDrilldownAnalyticsScopeKey({
      base,
      role,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      domain: drilldownDomain,
      status: drilldownStatus,
      campaignId: drilldownCampaignId,
    });

    setLoadingMoreDrilldown(false);
    setDrilldownMoreError("");
    setDrilldownSnapshot(null);
    setLoadingDrilldown(true);
    setDrilldownError("");

    const query = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      domain: drilldownDomain,
      status: drilldownStatus || undefined,
      campaignId: drilldownCampaignId || undefined,
      take: DRILLDOWN_PAGE_TAKE,
    });

    try {
      const next = await api(
        `${base}/analytics/drilldown${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        generation !== drilldownGeneration.current
      ) {
        return;
      }
      setDrilldownSnapshot({ scopeKey, data: next });
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== drilldownGeneration.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 404) {
        revokeAccessState();
        return;
      }
      setDrilldownError(
        (err as Error).message || "Unable to load drill-down records.",
      );
    } finally {
      if (drilldownController.current === controller) {
        drilldownController.current = null;
      }
      if (generation === drilldownGeneration.current) {
        setLoadingDrilldown(false);
      }
    }
  }, [
    accessRevoked,
    appliedEndDate,
    appliedStartDate,
    base,
    drilldownCampaignId,
    drilldownDomain,
    drilldownStatus,
    revokeAccessState,
    role,
    roleCanRead,
  ]);

  const loadTrends = useCallback(async () => {
    if (!roleCanRead || accessRevoked || trendsUnavailableReason) {
      trendsGeneration.current++;
      trendsController.current?.abort();
      trendsController.current = null;
      setLoadingTrends(false);
      setTrendsSnapshot(null);
      setTrendsError("");
      return;
    }

    const generation = ++trendsGeneration.current;
    trendsController.current?.abort();
    const controller = new AbortController();
    trendsController.current = controller;

    const scopeKey = buildTrendsAnalyticsScopeKey({
      base,
      role,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      campaignId: trendCampaignId,
    });

    setTrendsSnapshot(null);
    setLoadingTrends(true);
    setTrendsError("");

    const trendsQuery = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      campaignId: trendCampaignId || undefined,
    });

    try {
      const nextTrends = await api(
        `${base}/analytics/trends${trendsQuery}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        generation !== trendsGeneration.current
      ) {
        return;
      }
      setTrendsSnapshot({
        scopeKey,
        data: nextTrends,
      });
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== trendsGeneration.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 403) {
        revokeAccessState();
        return;
      }
      if (status === 404) {
        if (trendCampaignId) {
          setTrendCampaignId("");
          return;
        }
        revokeAccessState();
        return;
      }
      setTrendsError(
        (err as Error).message || "Unable to load daily trend series.",
      );
    } finally {
      if (trendsController.current === controller) {
        trendsController.current = null;
      }
      if (generation === trendsGeneration.current) {
        setLoadingTrends(false);
      }
    }
  }, [
    accessRevoked,
    appliedEndDate,
    appliedStartDate,
    base,
    revokeAccessState,
    role,
    roleCanRead,
    trendCampaignId,
    trendsUnavailableReason,
  ]);

  useEffect(() => {
    void loadCoreAnalytics();
    return () => {
      coreGeneration.current++;
      coreController.current?.abort();
      coreController.current = null;
      campaignMoreController.current?.abort();
      campaignMoreController.current = null;
      setLoadingMoreCampaigns(false);
    };
  }, [loadCoreAnalytics]);

  useEffect(() => {
    void loadTrends();
    return () => {
      trendsGeneration.current++;
      trendsController.current?.abort();
      trendsController.current = null;
    };
  }, [loadTrends]);

  useEffect(() => {
    void loadDrilldown();
    return () => {
      drilldownGeneration.current++;
      drilldownController.current?.abort();
      drilldownController.current = null;
      drilldownMoreController.current?.abort();
      drilldownMoreController.current = null;
      setLoadingMoreDrilldown(false);
    };
  }, [loadDrilldown]);

  async function loadMoreCampaigns() {
    if (
      !canRead ||
      !campaigns?.nextCursor ||
      loadingMoreCampaigns ||
      loadingCore
    )
      return;
    const generation = coreGeneration.current;
    const expectedScopeKey = currentCoreScopeKey;
    campaignMoreController.current?.abort();
    const controller = new AbortController();
    campaignMoreController.current = controller;
    setLoadingMoreCampaigns(true);
    setCampaignMoreError("");
    try {
      const query = buildAnalyticsQueryString({
        startDate: appliedStartDate,
        endDate: appliedEndDate,
        cursor: campaigns.nextCursor,
        take: CAMPAIGNS_PAGE_TAKE,
      });
      const next: AnalyticsCampaignsResponse = await api(
        `${base}/analytics/campaigns${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        generation !== coreGeneration.current ||
        campaignMoreController.current !== controller
      ) {
        return;
      }
      setCoreSnapshot((previous) =>
        previous && previous.scopeKey === expectedScopeKey
          ? {
              ...previous,
              campaigns: {
                ...next,
                items: [...previous.campaigns.items, ...next.items],
              },
            }
          : previous,
      );
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== coreGeneration.current ||
        campaignMoreController.current !== controller
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 404) {
        revokeAccessState();
        return;
      }
      setCampaignMoreError(
        (err as Error).message || "Unable to load more campaigns.",
      );
    } finally {
      if (campaignMoreController.current === controller) {
        campaignMoreController.current = null;
        setLoadingMoreCampaigns(false);
      }
    }
  }

  async function loadMoreDrilldown() {
    if (
      !canRead ||
      !drilldown?.nextCursor ||
      loadingMoreDrilldown ||
      loadingDrilldown
    )
      return;
    const generation = drilldownGeneration.current;
    const expectedScopeKey = currentDrilldownScopeKey;
    drilldownMoreController.current?.abort();
    const controller = new AbortController();
    drilldownMoreController.current = controller;
    setLoadingMoreDrilldown(true);
    setDrilldownMoreError("");
    try {
      const query = buildAnalyticsQueryString({
        startDate: appliedStartDate,
        endDate: appliedEndDate,
        domain: drilldownDomain,
        status: drilldownStatus || undefined,
        campaignId: drilldownCampaignId || undefined,
        cursor: drilldown.nextCursor,
        take: DRILLDOWN_PAGE_TAKE,
      });
      const next: AnalyticsDrilldownResponse = await api(
        `${base}/analytics/drilldown${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        generation !== drilldownGeneration.current ||
        drilldownMoreController.current !== controller
      ) {
        return;
      }
      setDrilldownSnapshot((previous) =>
        previous && previous.scopeKey === expectedScopeKey
          ? {
              ...previous,
              data: {
                ...next,
                items: [...previous.data.items, ...next.items],
              },
            }
          : previous,
      );
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== drilldownGeneration.current ||
        drilldownMoreController.current !== controller
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 404) {
        revokeAccessState();
        return;
      }
      setDrilldownMoreError(
        (err as Error).message || "Unable to load more records.",
      );
    } finally {
      if (drilldownMoreController.current === controller) {
        drilldownMoreController.current = null;
        setLoadingMoreDrilldown(false);
      }
    }
  }

  function applyDateWindow(e: React.FormEvent) {
    e.preventDefault();
    const validation = validateAnalyticsDateRange(
      draftRange.startDate,
      draftRange.endDate,
    );
    if (validation) {
      setDateError(validation);
      return;
    }
    setDateError("");
    setActivePreset(
      !draftRange.startDate && !draftRange.endDate ? "all" : "custom",
    );
    setAppliedRange({
      startDate: draftRange.startDate,
      endDate: draftRange.endDate,
    });
    setAnnouncement(
      `Applied date filter: ${formatDateRangeSummary(draftRange.startDate, draftRange.endDate)}.`,
    );
  }

  function selectPreset(preset: "all" | "7d" | "30d") {
    setDateError("");
    setActivePreset(preset);
    if (preset === "all") {
      const empty = { startDate: "", endDate: "" };
      setDraftRange(empty);
      setAppliedRange(empty);
      setAnnouncement("Showing all recorded workspace activity.");
      return;
    }
    const next = buildPresetDateRange(preset === "7d" ? 7 : 30);
    setDraftRange(next);
    setAppliedRange(next);
    setAnnouncement(
      `Applied preset range: ${formatDateRangeSummary(next.startDate, next.endDate)}.`,
    );
  }

  function selectDrilldownDomain(domain: AnalyticsDomain) {
    setDrilldownDomain(domain);
    setDrilldownStatus("");
    if (!supportsCampaignFilter(domain)) {
      setDrilldownCampaignId("");
    }
  }

  function inspectCampaign(
    campaignId: string,
    campaignName: string,
    domain: "content" | "publications",
  ) {
    setDrilldownDomain(domain);
    setDrilldownStatus("");
    setDrilldownCampaignId(campaignId);
    setAnnouncement(
      `Filtered ${ANALYTICS_DOMAIN_LABELS[domain].toLowerCase()} drill-down to campaign ${campaignName}.`,
    );
    requestAnimationFrame(() => {
      drilldownHeadingRef.current?.focus();
    });
  }

  const availableStatuses = getDomainStatuses(drilldownDomain);
  const campaignFilterEnabled = supportsCampaignFilter(drilldownDomain);
  const workflowTotal = overview?.content.total ?? 0;
  const canExport = canExportAnalyticsReport({
    role,
    accessRevoked,
    aiUsagePermitted: canViewUsage,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    drilldownDomain,
    trendCampaignId,
    loadingCore,
    loadingTrends,
    loadingDrilldown,
    loadingMoreCampaigns,
    loadingMoreDrilldown,
    coreError,
    trendsError,
    drilldownError,
    campaignMoreError,
    drilldownMoreError,
    trendsUnavailableReason,
    dateError,
    overview,
    trends,
    campaigns,
    aiUsage,
    aiUsageTrends,
    drilldown,
  });

  function handleExportReport() {
    if (!canExport) return;
    const payload = buildAnalyticsReportPayload({
      role,
      accessRevoked,
      aiUsagePermitted: canViewUsage,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      drilldownDomain,
      trendCampaignId,
      trendsUnavailableReason,
      overview,
      trends,
      campaigns,
      aiUsage,
      aiUsageTrends,
      drilldown,
    });
    download("workspace-report.json", payload);
  }

  function handleExportCsv() {
    if (!canExport) return;
    const csv = buildAnalyticsCsvReport({
      role,
      accessRevoked,
      aiUsagePermitted: canViewUsage,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      drilldownDomain,
      trendCampaignId,
      trendsUnavailableReason,
      overview,
      trends,
      campaigns,
      aiUsage,
      aiUsageTrends,
      drilldown,
    });
    downloadCsvReport("workspace-analytics-report.csv", csv);
  }

  return (
    <div className="analytics-workspace">
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>

      <div className="page-heading">
        <div>
          <h1>Performance & usage</h1>
          <p>
            Internal workspace production metrics across content, campaigns,
            renders, AI jobs, and publication state. External channel
            performance appears only when a source is connected.
          </p>
        </div>
        {canRead && (
          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={loadingCore}
              onClick={() => {
                void loadCoreAnalytics();
                void loadTrends();
                void loadDrilldown();
                setAttributionRefreshNonce((n) => n + 1);
              }}
            >
              <RefreshCw size={16} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              className="button"
              disabled={!canExport}
              onClick={handleExportReport}
            >
              <Download size={16} aria-hidden="true" />
              Export report
            </button>
            <button
              type="button"
              className="button"
              disabled={!canExport}
              onClick={handleExportCsv}
            >
              <Download size={16} aria-hidden="true" />
              Export CSV
            </button>
          </div>
        )}
      </div>

      {!canRead ? (
        <>
          <div className="inline-notice" role="status">
            Internal workspace production analytics are restricted to Owner,
            Admin, Editor, Creator, and Analyst roles.
          </div>
          <section className="panel analytics-panel">
            <EmptyCard title="Channel data is unavailable">
              {EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE}
            </EmptyCard>
          </section>
        </>
      ) : (
        <>
          <section
            className="panel analytics-filters"
            aria-label="Date range filter"
          >
            <div className="analytics-section-head">
              <div className="analytics-window-label">
                <CalendarDays size={16} aria-hidden="true" />
                <span>
                  Window:{" "}
                  <strong>
                    {formatDateRangeSummary(
                      appliedRange.startDate,
                      appliedRange.endDate,
                    )}
                  </strong>
                </span>
              </div>
              <div
                className="filter-tabs"
                role="group"
                aria-label="Quick date range presets"
              >
                <button
                  type="button"
                  className={activePreset === "all" ? "selected" : undefined}
                  aria-pressed={activePreset === "all"}
                  onClick={() => selectPreset("all")}
                >
                  All time
                </button>
                <button
                  type="button"
                  className={activePreset === "7d" ? "selected" : undefined}
                  aria-pressed={activePreset === "7d"}
                  onClick={() => selectPreset("7d")}
                >
                  Last 7 days
                </button>
                <button
                  type="button"
                  className={activePreset === "30d" ? "selected" : undefined}
                  aria-pressed={activePreset === "30d"}
                  onClick={() => selectPreset("30d")}
                >
                  Last 30 days
                </button>
              </div>
            </div>

            <form
              className="analytics-date-form"
              onSubmit={applyDateWindow}
              noValidate
            >
              <div className="analytics-date-grid">
                <label htmlFor={startInputId}>
                  Start date
                  <input
                    id={startInputId}
                    type="date"
                    value={draftRange.startDate}
                    aria-invalid={dateError ? "true" : undefined}
                    aria-describedby={dateError ? dateErrorId : undefined}
                    onChange={(e) => {
                      setDateError("");
                      setDraftRange((prev) => ({
                        ...prev,
                        startDate: e.target.value,
                      }));
                    }}
                  />
                </label>
                <label htmlFor={endInputId}>
                  End date
                  <input
                    id={endInputId}
                    type="date"
                    value={draftRange.endDate}
                    aria-invalid={dateError ? "true" : undefined}
                    aria-describedby={dateError ? dateErrorId : undefined}
                    onChange={(e) => {
                      setDateError("");
                      setDraftRange((prev) => ({
                        ...prev,
                        endDate: e.target.value,
                      }));
                    }}
                  />
                </label>
                <div className="button-row">
                  <button type="submit" className="button">
                    Apply range
                  </button>
                  {(appliedRange.startDate || appliedRange.endDate) && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => selectPreset("all")}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
              {dateError && (
                <p id={dateErrorId} className="alert error" role="alert">
                  {dateError}
                </p>
              )}
            </form>
          </section>

          {coreError && (
            <div className="alert error analytics-error-banner" role="alert">
              <span>{coreError}</span>
              <button
                type="button"
                className="button"
                onClick={() => void loadCoreAnalytics()}
              >
                Retry analytics
              </button>
            </div>
          )}

          {loadingCore && !overview ? (
            <p className="muted" role="status">
              Loading internal workspace analytics…
            </p>
          ) : (
            overview && (
              <>
                <div
                  className="metrics"
                  aria-label="Workspace overview metrics"
                >
                  <section className="metric">
                    <span>Total content</span>
                    <b>{overview.content.total}</b>
                    <small>
                      Approval rate:{" "}
                      {formatPercent(overview.content.approvalRatePercent)} ·{" "}
                      {overview.content.byStatus.ARCHIVED} archived
                    </small>
                  </section>
                  <section className="metric">
                    <span>Campaigns</span>
                    <b>{overview.campaigns.total}</b>
                    <small>Internal rollout plans in window</small>
                  </section>
                  <section className="metric">
                    <span>Active assets</span>
                    <b>{overview.assets.active}</b>
                    <small>
                      {overview.assets.total} total ·{" "}
                      {formatBytes(overview.assets.totalBytes)}
                    </small>
                  </section>
                  <section className="metric">
                    <span>Renders approved</span>
                    <b>{overview.production.renderJobs.approved}</b>
                    <small>
                      {overview.production.renderJobs.succeeded} succeeded of{" "}
                      {overview.production.renderJobs.total} (
                      {formatPercent(
                        overview.production.renderJobs.completionRatePercent,
                      )}
                      )
                    </small>
                  </section>
                  <section className="metric">
                    <span>AI generation jobs</span>
                    <b>{overview.production.aiJobs.total}</b>
                    <small>
                      {overview.production.aiJobs.succeeded} succeeded ·{" "}
                      {formatPercent(
                        overview.production.aiJobs.completionRatePercent,
                      )}{" "}
                      completion
                    </small>
                  </section>
                  <section className="metric">
                    <span>Publishing pipeline</span>
                    <b>{overview.publishing.intents.total}</b>
                    <small>
                      {overview.publishing.schedules.total} scheduled ·{" "}
                      {overview.publishing.attempts.confirmed} confirmed ·{" "}
                      {overview.publishing.activeConnections} connection
                      {overview.publishing.activeConnections === 1 ? "" : "s"}
                    </small>
                  </section>
                </div>

                <div className="dashboard-grid">
                  <section
                    className="panel analytics-panel"
                    aria-labelledby={workflowHeadingId}
                  >
                    <h2 id={workflowHeadingId}>Content workflow</h2>
                    {workflowTotal > 0 ? (
                      <>
                        <div className="workflow-chart">
                          {(
                            ["DRAFT", "REVIEW", "APPROVED", "ARCHIVED"] as const
                          ).map((statusKey) => {
                            const count = overview.content.byStatus[statusKey];
                            const pct = Math.round(
                              (count / workflowTotal) * 100,
                            );
                            return (
                              <div key={statusKey}>
                                <span>{statusKey.toLowerCase()}</span>
                                <div aria-hidden="true">
                                  <i style={{ width: `${pct}%` }} />
                                </div>
                                <b>{count}</b>
                              </div>
                            );
                          })}
                        </div>
                        {overview.content.byPlatform.length > 0 && (
                          <div className="analytics-subsection">
                            <h3>Content by platform</h3>
                            <ul className="analytics-platform-list">
                              {overview.content.byPlatform.map((entry) => (
                                <li key={entry.platform}>
                                  <span className="pill">
                                    {entry.platform}: {entry.count}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </>
                    ) : (
                      <EmptyCard title="No content activity yet">
                        Create your first draft to see your workflow here.
                      </EmptyCard>
                    )}
                  </section>

                  <section
                    className="panel analytics-panel"
                    aria-labelledby={externalHeadingId}
                  >
                    <div className="analytics-section-head">
                      <h2 id={externalHeadingId}>External channels</h2>
                      <span className="pill">Not connected</span>
                    </div>
                    <EmptyCard title="Channel data is unavailable">
                      {overview.externalMetricsNotice ||
                        EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE}
                    </EmptyCard>
                  </section>
                </div>
              </>
            )
          )}

          <TrendsSection
            headingId={trendsHeadingId}
            campaignSelectId={trendCampaignFilterId}
            campaignOptions={campaignOptions}
            trendCampaignId={trendCampaignId}
            onChangeCampaign={(id) => {
              setTrendCampaignId(id);
              const matched = campaignOptions.find((c) => c.id === id);
              setAnnouncement(
                id
                  ? `Filtered daily trends to campaign ${matched?.name ?? "selected campaign"}.`
                  : "Showing daily trends across all workspace campaigns.",
              );
            }}
            trends={trends}
            loading={loadingTrends}
            error={trendsError}
            unavailableReason={trendsUnavailableReason}
            onRetry={() => void loadTrends()}
            onSwitchTo30Days={() => selectPreset("30d")}
          />

          <section
            className="panel usage-panel analytics-panel"
            aria-labelledby={campaignsHeadingId}
          >
            <div className="analytics-section-head">
              <h2 id={campaignsHeadingId}>Campaign performance</h2>
              {campaigns && (
                <span className="pill">
                  Showing {campaigns.items.length} of {campaigns.totalCount}
                </span>
              )}
            </div>
            {campaigns?.items.length ? (
              <>
                <div className="content-table-wrap">
                  <table
                    className="content-table"
                    aria-label="Campaign rollout breakdown"
                  >
                    <thead>
                      <tr>
                        <th scope="col">Campaign</th>
                        <th scope="col">Content items</th>
                        <th scope="col">Approval rate</th>
                        <th scope="col">Publishing</th>
                        <th scope="col">Drill-down</th>
                      </tr>
                    </thead>
                    <tbody>
                      {campaigns.items.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <b>{c.name}</b>
                            <small>{c.goal}</small>
                          </td>
                          <td>
                            {c.contentTotal}
                            <small>
                              {c.statusCounts.DRAFT} draft ·{" "}
                              {c.statusCounts.REVIEW} review ·{" "}
                              {c.statusCounts.APPROVED} approved
                            </small>
                          </td>
                          <td>{formatPercent(c.approvalRatePercent)}</td>
                          <td>
                            {c.publicationIntentCount} intent
                            {c.publicationIntentCount === 1 ? "" : "s"}
                            <small>
                              {c.confirmedPublicationCount} confirmed
                            </small>
                          </td>
                          <td>
                            <div className="button-row">
                              <button
                                type="button"
                                className="button"
                                onClick={() =>
                                  inspectCampaign(c.id, c.name, "content")
                                }
                              >
                                Inspect content
                              </button>
                              <button
                                type="button"
                                className="button"
                                onClick={() =>
                                  inspectCampaign(c.id, c.name, "publications")
                                }
                              >
                                Inspect publishing
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {campaignMoreError && (
                  <div
                    className="alert error analytics-error-banner"
                    role="alert"
                  >
                    <span>{campaignMoreError}</span>
                    <button
                      type="button"
                      className="button"
                      disabled={loadingMoreCampaigns}
                      onClick={() => void loadMoreCampaigns()}
                    >
                      Retry load more campaigns
                    </button>
                  </div>
                )}
                {campaigns.nextCursor && (
                  <>
                    <p className={styles.paginationNote}>
                      Loaded rows are a partial cursor page (
                      {campaigns.items.length} of {campaigns.totalCount}{" "}
                      campaigns); workspace totals above reflect all matching
                      campaigns.
                    </p>
                    <div className="analytics-load-more">
                      <button
                        type="button"
                        className="button"
                        disabled={loadingMoreCampaigns || loadingCore}
                        onClick={() => void loadMoreCampaigns()}
                      >
                        {loadingMoreCampaigns
                          ? "Loading more campaigns…"
                          : "Load more campaigns"}
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <p className="muted">
                No campaigns recorded in the selected window.
              </p>
            )}
          </section>

          <section
            className="panel usage-panel analytics-panel"
            aria-labelledby={drilldownHeadingId}
          >
            <div className="analytics-section-head">
              <h2
                id={drilldownHeadingId}
                ref={drilldownHeadingRef}
                tabIndex={-1}
              >
                Record drill-down
              </h2>
              {drilldown && (
                <span className="pill">
                  Showing {drilldown.items.length} of {drilldown.totalCount}
                </span>
              )}
            </div>

            <div
              className="filter-tabs"
              role="group"
              aria-label="Analytics drill-down domain"
            >
              {ANALYTICS_DOMAINS.map((domainKey) => (
                <button
                  key={domainKey}
                  type="button"
                  className={
                    drilldownDomain === domainKey ? "selected" : undefined
                  }
                  aria-pressed={drilldownDomain === domainKey}
                  onClick={() => selectDrilldownDomain(domainKey)}
                >
                  {ANALYTICS_DOMAIN_LABELS[domainKey]}
                </button>
              ))}
            </div>

            <div className="analytics-drilldown-filters">
              <label htmlFor={drilldownStatusId}>
                Status filter
                <select
                  id={drilldownStatusId}
                  value={drilldownStatus}
                  onChange={(e) => setDrilldownStatus(e.target.value)}
                >
                  <option value="">All statuses</option>
                  {availableStatuses.map((statusOption) => (
                    <option key={statusOption} value={statusOption}>
                      {formatEnumLabel(statusOption)}
                    </option>
                  ))}
                </select>
              </label>

              {campaignFilterEnabled && (
                <label htmlFor={drilldownCampaignFilterId}>
                  Campaign filter
                  <select
                    id={drilldownCampaignFilterId}
                    value={drilldownCampaignId}
                    onChange={(e) => setDrilldownCampaignId(e.target.value)}
                  >
                    <option value="">All campaigns</option>
                    {campaignOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {drilldownError && (
              <div className="alert error analytics-error-banner" role="alert">
                <span>{drilldownError}</span>
                <button
                  type="button"
                  className="button"
                  onClick={() => void loadDrilldown()}
                >
                  Retry drill-down
                </button>
              </div>
            )}

            {loadingDrilldown && !drilldown ? (
              <p className="muted" role="status">
                Loading {ANALYTICS_DOMAIN_LABELS[drilldownDomain].toLowerCase()}{" "}
                records…
              </p>
            ) : (
              drilldown && (
                <>
                  <DrilldownTable
                    domain={drilldownDomain}
                    items={drilldown.items}
                  />
                  {drilldownMoreError && (
                    <div
                      className="alert error analytics-error-banner"
                      role="alert"
                    >
                      <span>{drilldownMoreError}</span>
                      <button
                        type="button"
                        className="button"
                        disabled={loadingMoreDrilldown}
                        onClick={() => void loadMoreDrilldown()}
                      >
                        Retry load more records
                      </button>
                    </div>
                  )}
                  {drilldown.nextCursor && (
                    <>
                      <p className={styles.paginationNote}>
                        Showing partial page ({drilldown.items.length} of{" "}
                        {drilldown.totalCount} matching rows); load more to
                        inspect additional records.
                      </p>
                      <div className="analytics-load-more">
                        <button
                          type="button"
                          className="button"
                          disabled={loadingMoreDrilldown || loadingDrilldown}
                          onClick={() => void loadMoreDrilldown()}
                        >
                          {loadingMoreDrilldown
                            ? "Loading more records…"
                            : "Load more records"}
                        </button>
                      </div>
                    </>
                  )}
                </>
              )
            )}
          </section>

          <AiUsageSection
            headingId={aiUsageHeadingId}
            canViewUsage={canViewUsage}
            aiUsage={aiUsage}
            aiUsageTrends={aiUsageTrends}
            trendsUnavailableReason={trendsUnavailableReason}
            loading={loadingCore}
          />
          <AttributionPanel
            base={base}
            role={role}
            startDate={appliedStartDate}
            endDate={appliedEndDate}
            campaignId={trendCampaignId}
            campaignOptions={campaignOptions}
            externalAccessRevoked={accessRevoked}
            refreshNonce={attributionRefreshNonce}
            onAccessRevoked={revokeAccessState}
          />
        </>
      )}
    </div>
  );
}
