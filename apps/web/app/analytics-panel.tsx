"use client";
import { readProtectedSnapshot } from "./protected-snapshot";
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
import AnalyticsContentOutcomesPanel from "./analytics-content-outcomes";
import AnalyticsReviewQueuePanel from "./analytics-review-queue";
import PerformanceAiCostSection from "./performance-ai-cost-section";
import styles from "./analytics-panel.module.css";
import {
  ANALYTICS_AI_USAGE_DEFINITIONS,
  ANALYTICS_DOMAINS,
  ANALYTICS_DOMAIN_LABELS,
  ANALYTICS_TREND_METRIC_DEFINITIONS,
  EXTERNAL_ANALYTICS_UNAVAILABLE_NOTICE,
  PUBLICATION_OUTCOME_FILTERS,
  PUBLICATION_OUTCOME_LABELS,
  PUBLICATION_PLATFORM_SORT_OPTIONS,
  PUBLICATION_PRESENCE_LABELS,
  buildAnalyticsCsvReport,
  buildAnalyticsQueryString,
  buildAnalyticsReportPayload,
  buildCoreAnalyticsScopeKey,
  buildDrilldownAnalyticsScopeKey,
  buildPresetDateRange,
  buildPublicationPlatformsCsvReport,
  buildPublicationPlatformsScopeKey,
  buildTrendsAnalyticsScopeKey,
  canExportAnalyticsReport,
  canExportPublicationPlatformsCsv,
  canReadAiUsageAnalytics,
  canReadInternalAnalytics,
  checkAnalyticsTrendsWindowSupport,
  downloadCsvReport,
  filterAndSortPublicationPlatforms,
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
  resolveEffectivePlatformSort,
  supportsCampaignFilter,
  validateAnalyticsDateRange,
  type AnalyticsAiUsageResponse,
  type AnalyticsAiUsageTrendsResponse,
  type AnalyticsCampaignItem,
  type AnalyticsCampaignsResponse,
  type AnalyticsDomain,
  type AnalyticsDrilldownResponse,
  type AnalyticsOverview,
  type AnalyticsPublicationPlatformsResponse,
  type AnalyticsTrendsResponse,
  validateAnalyticsOverview,
  type PublicationPlatformExportScope,
  type PublicationPlatformSort,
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

function PublicationPlatformsSection({
  headingId,
  headingRef,
  comparePrevious,
  onToggleComparePrevious,
  searchQuery,
  onChangeSearchQuery,
  sortOrder,
  onChangeSortOrder,
  onResetView,
  exportScope,
  onChangeExportScope,
  data,
  loading,
  error,
  unavailableReason,
  canExportCsv,
  onExportCsv,
  onRetry,
  onSwitchTo30Days,
  onInspectPlatform,
}: {
  headingId: string;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  comparePrevious: boolean;
  onToggleComparePrevious: (enabled: boolean) => void;
  searchQuery: string;
  onChangeSearchQuery: (value: string) => void;
  sortOrder: PublicationPlatformSort;
  onChangeSortOrder: (sort: PublicationPlatformSort) => void;
  onResetView: () => void;
  exportScope: PublicationPlatformExportScope;
  onChangeExportScope: (scope: PublicationPlatformExportScope) => void;
  data: AnalyticsPublicationPlatformsResponse | null;
  loading: boolean;
  error: string;
  unavailableReason: string | null;
  canExportCsv: boolean;
  onExportCsv: () => void;
  onRetry: () => void;
  onSwitchTo30Days: () => void;
  onInspectPlatform: (
    platform: string,
    period: "current" | "previous",
    triggerEl: HTMLButtonElement | null,
  ) => void;
}) {
  const searchInputId = useId();
  const sortSelectId = useId();
  const exportScopeSelectId = useId();
  const compareToggleId = useId();

  const comparisonEnabled = Boolean(data?.comparisonAvailable);
  const effectiveSort = resolveEffectivePlatformSort(
    sortOrder,
    comparisonEnabled,
  );
  const visiblePlatforms = data
    ? filterAndSortPublicationPlatforms(data.platforms, {
        search: searchQuery,
        sort: effectiveSort,
        comparisonAvailable: comparisonEnabled,
      })
    : [];
  const totalReturnedPlatforms = data?.platforms.length ?? 0;
  const maxPlatformValue = visiblePlatforms.length
    ? Math.max(
        1,
        ...visiblePlatforms.map((entry) =>
          Math.max(
            entry.current.total,
            comparisonEnabled ? (entry.previous?.total ?? 0) : 0,
          ),
        ),
      )
    : 1;

  const hasExclusions = Boolean(
    data &&
    (data.dataQuality.foreignOrMissingContentExcluded > 0 ||
      data.dataQuality.foreignOrMissingCampaignExcluded > 0 ||
      data.dataQuality.inconsistentAttemptLinksExcluded > 0 ||
      data.dataQuality.platformsTruncated ||
      (data.dataQuality.previousForeignOrMissingContentExcluded ?? 0) > 0 ||
      (data.dataQuality.previousForeignOrMissingCampaignExcluded ?? 0) > 0 ||
      (data.dataQuality.previousInconsistentAttemptLinksExcluded ?? 0) > 0),
  );
  const hasLocalViewFilters =
    searchQuery.trim().length > 0 || sortOrder !== "current_desc";

  return (
    <section
      className={`panel usage-panel analytics-panel ${styles.trendSection}`}
      aria-labelledby={headingId}
    >
      <div className={styles.trendHeader}>
        <div className={styles.trendTitleGroup}>
          <div className="analytics-section-head">
            <h2 id={headingId} ref={headingRef} tabIndex={-1}>
              Publication activity by platform
            </h2>
            <span className="pill">Publication intents (UTC)</span>
          </div>
          <p className={styles.trendSubtitle}>
            One unit is one publication preparation intent created during the
            selected UTC window, grouped by its stored platform. Attempt states
            reflect current linked records and may change after the period ends.
            Preparation alone does not prove publication.
          </p>
        </div>

        <div className={styles.platformExportGroup}>
          <label
            htmlFor={exportScopeSelectId}
            className={styles.trendSelectLabel}
          >
            Platform CSV scope
            <select
              id={exportScopeSelectId}
              value={exportScope}
              disabled={!canExportCsv}
              onChange={(e) =>
                onChangeExportScope(
                  e.target.value as PublicationPlatformExportScope,
                )
              }
            >
              <option value="ALL_RETURNED">
                All returned rows ({totalReturnedPlatforms})
              </option>
              <option value="VISIBLE_FILTERED">
                Visible filtered rows ({visiblePlatforms.length})
              </option>
            </select>
          </label>
          <button
            type="button"
            className="button"
            disabled={!canExportCsv}
            onClick={onExportCsv}
          >
            <Download size={16} aria-hidden="true" />
            Export platform CSV
          </button>
        </div>
      </div>

      <div className={styles.platformToolbar}>
        <label
          htmlFor={compareToggleId}
          className={styles.platformCompareToggle}
        >
          <input
            id={compareToggleId}
            type="checkbox"
            checked={comparePrevious}
            disabled={Boolean(unavailableReason)}
            onChange={(e) => onToggleComparePrevious(e.target.checked)}
          />
          Compare with previous period
        </label>

        <label htmlFor={searchInputId} className={styles.trendSelectLabel}>
          Find platform
          <input
            id={searchInputId}
            type="search"
            className={styles.platformFilterInput}
            placeholder="Filter returned platforms…"
            value={searchQuery}
            disabled={
              Boolean(unavailableReason) || totalReturnedPlatforms === 0
            }
            onChange={(e) => onChangeSearchQuery(e.target.value)}
          />
        </label>

        <label htmlFor={sortSelectId} className={styles.trendSelectLabel}>
          Sort platforms
          <select
            id={sortSelectId}
            value={effectiveSort}
            disabled={
              Boolean(unavailableReason) || totalReturnedPlatforms === 0
            }
            onChange={(e) =>
              onChangeSortOrder(e.target.value as PublicationPlatformSort)
            }
          >
            {PUBLICATION_PLATFORM_SORT_OPTIONS.filter(
              (opt) => !opt.requiresComparison || comparisonEnabled,
            ).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {hasLocalViewFilters && (
          <button type="button" className="button" onClick={onResetView}>
            Reset platform view
          </button>
        )}
      </div>

      {unavailableReason ? (
        <div className={styles.disclosureNote} role="status">
          <strong>Platform cohort comparison unavailable:</strong>{" "}
          {unavailableReason}{" "}
          <button type="button" className="button" onClick={onSwitchTo30Days}>
            Reset cohort window to 30 days
          </button>
        </div>
      ) : error ? (
        <div className="alert error analytics-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="button" onClick={onRetry}>
            Retry platform comparison
          </button>
        </div>
      ) : loading && !data ? (
        <p className="muted" role="status">
          Loading publication platform comparison…
        </p>
      ) : (
        data && (
          <>
            <div className={styles.statusStrip}>
              <span className="pill">
                Cohort window:{" "}
                {data.window.windowSource === "DEFAULT_LAST_30_UTC_DAYS"
                  ? "default last 30 UTC days"
                  : data.window.windowSource === "START_BOUNDED_30_UTC_DAYS"
                    ? "forward 30 UTC days from start"
                    : data.window.windowSource === "END_BOUNDED_30_UTC_DAYS"
                      ? "back 30 UTC days from end"
                      : "explicit selection"}
              </span>
              {data.window.isPartial && (
                <span className="pill">
                  Partial cohort: includes current UTC day or boundary cut
                </span>
              )}
              {data.filters.campaignName && (
                <span className="pill">
                  Campaign: {data.filters.campaignName}
                </span>
              )}
              <span className="pill">
                Showing {visiblePlatforms.length} of {totalReturnedPlatforms}{" "}
                returned platform{totalReturnedPlatforms === 1 ? "" : "s"}
                {data.dataQuality.platformsTruncated
                  ? ` (${data.dataQuality.totalPlatformCount ?? "100+"} total in window)`
                  : ""}
              </span>
            </div>

            {!comparisonEnabled && (
              <div className={styles.disclosureNote} role="status">
                <strong>Prior-period comparison disabled/unavailable.</strong>{" "}
                Showing current UTC cohort totals only; previous values are
                marked unavailable in reports rather than zero.
              </div>
            )}

            {hasExclusions && (
              <p className={styles.disclosureNote} role="status">
                <strong>Workspace window integrity diagnostics</strong> (
                {data.filters.campaignId
                  ? "not attributed to the selected campaign"
                  : "current UTC window"}
                ): excluded {data.dataQuality.foreignOrMissingContentExcluded}{" "}
                intent
                {data.dataQuality.foreignOrMissingContentExcluded === 1
                  ? ""
                  : "s"}{" "}
                with missing/foreign content and{" "}
                {data.dataQuality.foreignOrMissingCampaignExcluded} with
                missing/foreign campaign links
                {data.filters.campaignId &&
                (data.dataQuality.otherCampaignOrUnassignedExcluded ?? 0) > 0
                  ? `; ${data.dataQuality.otherCampaignOrUnassignedExcluded} eligible workspace intent${data.dataQuality.otherCampaignOrUnassignedExcluded === 1 ? "" : "s"} outside this campaign`
                  : ""}
                . <strong>Selected cohort:</strong>{" "}
                {data.dataQuality.inconsistentAttemptLinksExcluded} inconsistent
                linked attempt
                {data.dataQuality.inconsistentAttemptLinksExcluded === 1
                  ? ""
                  : "s"}{" "}
                withheld (counted under no linked attempt so bucket sums match
                distinct intents).
                {data.dataQuality.platformsTruncated &&
                  ` Platform rows show the top ${data.dataQuality.returnedPlatformCount ?? data.platforms.length} of ${data.dataQuality.totalPlatformCount ?? "100+"} distinct stored platforms (${data.dataQuality.omittedPlatformCount ?? 0} omitted: ${data.dataQuality.omittedCurrentIntentCount ?? 0} current intent${(data.dataQuality.omittedCurrentIntentCount ?? 0) === 1 ? "" : "s"}${comparisonEnabled && data.dataQuality.omittedPreviousIntentCount !== null && data.dataQuality.omittedPreviousIntentCount !== undefined ? `, ${data.dataQuality.omittedPreviousIntentCount} previous intent${data.dataQuality.omittedPreviousIntentCount === 1 ? "" : "s"}` : ""}). Local search and sorting apply only to these returned rows; full cohort totals above include omitted platforms.`}
              </p>
            )}

            <div
              className={styles.comparisonWrap}
              role="region"
              aria-label="Publication platform cohort period summary"
            >
              <div className={styles.comparisonRanges}>
                <span>
                  <strong>Current period:</strong> {data.window.startDay} to{" "}
                  {data.window.endDay} ({data.window.dayCount} UTC day
                  {data.window.dayCount === 1 ? "" : "s"}
                  {data.window.isPartial ? ", partial" : ""})
                </span>
                {comparisonEnabled && data.previousWindow ? (
                  <span>
                    <strong>Previous period:</strong>{" "}
                    {data.previousWindow.startDay} to{" "}
                    {data.previousWindow.endDay} ({data.previousWindow.dayCount}{" "}
                    UTC day{data.previousWindow.dayCount === 1 ? "" : "s"}
                    {data.previousWindow.isPartial ? ", partial" : ""})
                  </span>
                ) : (
                  <span>
                    <strong>Previous period:</strong> Unavailable (comparison
                    disabled)
                  </span>
                )}
              </div>

              <div className={styles.comparisonGrid}>
                <div className={styles.comparisonCard}>
                  <span className={styles.comparisonLabel}>
                    Distinct publication intents (full cohort)
                  </span>
                  <div className={styles.comparisonValueRow}>
                    <b>{data.totals.current.total}</b>
                    {comparisonEnabled && data.totals.comparison && (
                      <span className={styles.comparisonDelta}>
                        Delta{" "}
                        {formatSignedDelta(data.totals.comparison.total.delta)}
                      </span>
                    )}
                  </div>
                  <p className={styles.comparisonBaseline}>
                    {comparisonEnabled && data.totals.comparison
                      ? formatComparisonPercent(data.totals.comparison.total)
                      : "Previous period unavailable"}
                  </p>
                </div>

                <div className={styles.comparisonCard}>
                  <span className={styles.comparisonLabel}>
                    Confirmed attempts (full cohort)
                  </span>
                  <div className={styles.comparisonValueRow}>
                    <b>{data.totals.current.byAttemptState.CONFIRMED}</b>
                    {comparisonEnabled && data.totals.comparison && (
                      <span className={styles.comparisonDelta}>
                        Delta{" "}
                        {formatSignedDelta(
                          data.totals.comparison.confirmed.delta,
                        )}
                      </span>
                    )}
                  </div>
                  <p className={styles.comparisonBaseline}>
                    {comparisonEnabled && data.totals.comparison
                      ? formatComparisonPercent(
                          data.totals.comparison.confirmed,
                        )
                      : "Previous period unavailable"}
                  </p>
                </div>

                <div className={styles.comparisonCard}>
                  <span className={styles.comparisonLabel}>
                    No linked attempt / uncertain
                  </span>
                  <div className={styles.comparisonValueRow}>
                    <b>{data.totals.current.byAttemptState.noAttempt}</b>
                    <span className={styles.comparisonDelta}>
                      {data.totals.current.byAttemptState.UNKNOWN} unknown
                    </span>
                  </div>
                  <p className={styles.comparisonBaseline}>
                    {data.totals.current.byAttemptState.REJECTED} rejected ·{" "}
                    {data.totals.current.byAttemptState.BLOCKED} blocked
                  </p>
                </div>
              </div>
            </div>

            {data.platforms.length === 0 ? (
              <div className={styles.disclosureNote} role="status">
                <strong>Zero publication intents recorded</strong> across{" "}
                {data.window.startDay} to {data.window.endDay}
                {comparisonEnabled && data.previousWindow
                  ? ` and previous period ${data.previousWindow.startDay} to ${data.previousWindow.endDay}`
                  : ""}
                {data.filters.campaignName
                  ? ` for campaign ${data.filters.campaignName}`
                  : ""}
                . This reflects zero logged database intents, not unavailable
                external reach or engagement metrics.
              </div>
            ) : visiblePlatforms.length === 0 ? (
              <div className={styles.disclosureNote} role="status">
                <strong>No returned platforms matched</strong>{" "}
                <code>{searchQuery.trim()}</code>. Full cohort totals above
                remain unchanged.{" "}
                <button type="button" className="button" onClick={onResetView}>
                  Reset platform view
                </button>
              </div>
            ) : (
              <>
                <figure className={styles.chartFigure}>
                  <figcaption className={styles.chartCaption}>
                    <span>
                      Publication intents by stored platform (
                      {data.window.startDay} to {data.window.endDay}
                      {comparisonEnabled && data.previousWindow
                        ? ` vs ${data.previousWindow.startDay} to ${data.previousWindow.endDay}`
                        : " — prior comparison unavailable"}
                      )
                    </span>
                    <ul className={styles.chartLegend}>
                      <li className={styles.legendItem}>
                        <span
                          aria-hidden="true"
                          className={`${styles.swatch} ${styles.swatchCurrentPeriod}`}
                        />
                        Current period ({data.totals.current.total} full cohort)
                      </li>
                      {comparisonEnabled &&
                        data.previousWindow &&
                        data.totals.previous && (
                          <li className={styles.legendItem}>
                            <span
                              aria-hidden="true"
                              className={`${styles.swatch} ${styles.swatchPreviousPeriod}`}
                            />
                            Previous period ({data.totals.previous.total} full
                            cohort)
                          </li>
                        )}
                    </ul>
                  </figcaption>

                  <ul
                    className={styles.platformChartList}
                    aria-label="Publication platform cohort comparison chart"
                  >
                    {visiblePlatforms.map((entry) => {
                      const currPct =
                        entry.current.total > 0
                          ? Math.max(
                              4,
                              Math.round(
                                (entry.current.total / maxPlatformValue) * 100,
                              ),
                            )
                          : 0;
                      const prevCount = comparisonEnabled
                        ? (entry.previous?.total ?? 0)
                        : 0;
                      const prevPct =
                        comparisonEnabled && prevCount > 0
                          ? Math.max(
                              4,
                              Math.round((prevCount / maxPlatformValue) * 100),
                            )
                          : 0;
                      const srSummary = comparisonEnabled
                        ? `${entry.platform} (${PUBLICATION_PRESENCE_LABELS[entry.presence]}): ${entry.current.total} current intents (${entry.current.byAttemptState.CONFIRMED} confirmed, ${entry.current.byAttemptState.noAttempt} no linked attempt)${entry.previous ? `, ${entry.previous.total} previous intents (${entry.previous.byAttemptState.CONFIRMED} confirmed)` : ""}.`
                        : `${entry.platform}: ${entry.current.total} current intents (${entry.current.byAttemptState.CONFIRMED} confirmed, ${entry.current.byAttemptState.noAttempt} no linked attempt). Prior comparison unavailable.`;
                      return (
                        <li
                          key={entry.platform}
                          className={styles.platformBarRow}
                        >
                          <div className={styles.platformBarHeader}>
                            <span>
                              <strong>{entry.platform}</strong>
                              {comparisonEnabled && (
                                <span
                                  className={`${styles.presenceTag}${entry.presence === "PREVIOUS_ONLY" ? ` ${styles.presencePriorOnly}` : ""}`}
                                >
                                  {PUBLICATION_PRESENCE_LABELS[entry.presence]}
                                </span>
                              )}
                            </span>
                            <span className={styles.platformBarMeta}>
                              {comparisonEnabled && entry.comparison
                                ? formatComparisonPercent(
                                    entry.comparison.total,
                                  )
                                : "Prior comparison disabled"}
                            </span>
                          </div>
                          <div
                            className={styles.platformBarTracks}
                            aria-hidden="true"
                          >
                            <div className={styles.platformTrackRow}>
                              <span className={styles.platformTrackLabel}>
                                Current
                              </span>
                              <div className={styles.platformTrackBg}>
                                {currPct > 0 && (
                                  <div
                                    className={styles.platformFillCurrent}
                                    style={{ width: `${currPct}%` }}
                                  />
                                )}
                              </div>
                              <span className={styles.platformTrackCount}>
                                {entry.current.total}
                              </span>
                            </div>
                            {comparisonEnabled &&
                              data.previousWindow &&
                              entry.previous && (
                                <div className={styles.platformTrackRow}>
                                  <span className={styles.platformTrackLabel}>
                                    Previous
                                  </span>
                                  <div className={styles.platformTrackBg}>
                                    {prevPct > 0 && (
                                      <div
                                        className={styles.platformFillPrevious}
                                        style={{ width: `${prevPct}%` }}
                                      />
                                    )}
                                  </div>
                                  <span className={styles.platformTrackCount}>
                                    {prevCount}
                                  </span>
                                </div>
                              )}
                          </div>
                          <span className="sr-only">{srSummary}</span>
                        </li>
                      );
                    })}
                  </ul>
                </figure>

                <div className={styles.trendTableWrap}>
                  <table
                    className="content-table"
                    aria-label="Publication activity by platform breakdown"
                  >
                    <thead>
                      <tr>
                        <th scope="col">Platform</th>
                        <th scope="col">
                          {comparisonEnabled
                            ? "Intents (current / prior)"
                            : "Intents (current)"}
                        </th>
                        <th scope="col">Linked attempt states (current)</th>
                        <th scope="col">Intent statuses (current)</th>
                        <th scope="col">Inspect cohort</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePlatforms.map((entry) => (
                        <tr key={entry.platform}>
                          <th scope="row">
                            {entry.platform}
                            {comparisonEnabled && (
                              <span
                                className={`${styles.presenceTag}${entry.presence === "PREVIOUS_ONLY" ? ` ${styles.presencePriorOnly}` : ""}`}
                              >
                                {PUBLICATION_PRESENCE_LABELS[entry.presence]}
                              </span>
                            )}
                          </th>
                          <td>
                            <b>
                              {entry.current.total}
                              {comparisonEnabled && entry.previous
                                ? ` / ${entry.previous.total}`
                                : ""}
                            </b>
                            <small>
                              {comparisonEnabled && entry.comparison
                                ? `Delta ${formatSignedDelta(entry.comparison.total.delta)} · ${formatComparisonPercent(entry.comparison.total)}`
                                : "Prior comparison disabled"}
                            </small>
                          </td>
                          <td>
                            <ul className={styles.stateSummaryList}>
                              <li>
                                No attempt:{" "}
                                {entry.current.byAttemptState.noAttempt}
                              </li>
                              <li>
                                Reserved:{" "}
                                {entry.current.byAttemptState.RESERVED}
                              </li>
                              <li>
                                Submitting:{" "}
                                {entry.current.byAttemptState.SUBMITTING}
                              </li>
                              <li>
                                Unknown: {entry.current.byAttemptState.UNKNOWN}
                              </li>
                              <li>
                                Confirmed:{" "}
                                {entry.current.byAttemptState.CONFIRMED}
                              </li>
                              <li>
                                Rejected:{" "}
                                {entry.current.byAttemptState.REJECTED}
                              </li>
                              <li>
                                Blocked: {entry.current.byAttemptState.BLOCKED}
                              </li>
                            </ul>
                          </td>
                          <td>
                            <ul className={styles.stateSummaryList}>
                              <li>
                                Prepared:{" "}
                                {entry.current.byIntentStatus.PREPARED}
                              </li>
                              <li>
                                Invalidated:{" "}
                                {entry.current.byIntentStatus.INVALIDATED}
                              </li>
                              <li>
                                Canceled:{" "}
                                {entry.current.byIntentStatus.CANCELED}
                              </li>
                            </ul>
                          </td>
                          <td>
                            <div className={styles.platformActions}>
                              <button
                                type="button"
                                className="button"
                                aria-label={`Inspect ${entry.platform} current period (${entry.current.total} intent${entry.current.total === 1 ? "" : "s"})`}
                                onClick={(e) =>
                                  onInspectPlatform(
                                    entry.platform,
                                    "current",
                                    e.currentTarget,
                                  )
                                }
                              >
                                Inspect current
                              </button>
                              {comparisonEnabled &&
                                data.previousWindow &&
                                entry.previous && (
                                  <button
                                    type="button"
                                    className="button"
                                    aria-label={`Inspect ${entry.platform} previous period (${entry.previous.total} intent${entry.previous.total === 1 ? "" : "s"})`}
                                    onClick={(e) =>
                                      onInspectPlatform(
                                        entry.platform,
                                        "previous",
                                        e.currentTarget,
                                      )
                                    }
                                  >
                                    Inspect prior
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <details className={styles.definitionsBox}>
              <summary>
                Publication cohort definitions, provenance and limitations
              </summary>
              <dl className={styles.definitionsList}>
                <div>
                  <dt>Cohort unit ({data.cohortDefinition.unit})</dt>
                  <dd>{data.cohortDefinition.summary}</dd>
                </div>
                <div>
                  <dt>Attempt states vs intent statuses</dt>
                  <dd>
                    Attempt states are tracked separately from intent statuses (
                    {Object.values(
                      data.cohortDefinition.intentStatusLabels,
                    ).join(", ")}
                    ). Never treat a prepared intent as published output.
                  </dd>
                </div>
                <div>
                  <dt>Source &amp; aggregation</dt>
                  <dd>
                    {data.provenance.source} — {data.provenance.aggregation}
                  </dd>
                </div>
                <div>
                  <dt>Limitations</dt>
                  <dd>{data.provenance.limitations}</dd>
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
                <th scope="col">Content &amp; intent date</th>
                <th scope="col">Platform &amp; revision</th>
                <th scope="col">Intent / schedule</th>
                <th scope="col">Attempt state</th>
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
                  <small>
                    {item.id.slice(0, 8)} · Created{" "}
                    {formatTimestamp(item.createdAt)}
                  </small>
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
                  {item.attemptStatus
                    ? formatEnumLabel(item.attemptStatus)
                    : "No linked attempt"}
                  {item.attemptOutcomeCode && (
                    <small>{item.attemptOutcomeCode}</small>
                  )}
                </td>
                <td>
                  {formatTimestamp(
                    item.attemptCompletedAt ||
                      item.scheduleDueAt ||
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
  const [accessDenialKind, setAccessDenialKind] = useState<
    "access" | "session" | null
  >(null);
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
  const [pubPlatformsSnapshot, setPubPlatformsSnapshot] = useState<{
    scopeKey: string;
    data: AnalyticsPublicationPlatformsResponse;
  } | null>(null);
  const [drilldownSnapshot, setDrilldownSnapshot] = useState<{
    scopeKey: string;
    data: AnalyticsDrilldownResponse;
  } | null>(null);

  const [trendCampaignId, setTrendCampaignId] = useState("");
  const [pubComparePrevious, setPubComparePrevious] = useState(true);
  const [platformSearch, setPlatformSearch] = useState("");
  const [platformSort, setPlatformSort] =
    useState<PublicationPlatformSort>("current_desc");
  const [platformExportScope, setPlatformExportScope] =
    useState<PublicationPlatformExportScope>("ALL_RETURNED");
  const [drilldownDomain, setDrilldownDomain] =
    useState<AnalyticsDomain>("content");
  const [drilldownStatus, setDrilldownStatus] = useState("");
  const [drilldownCampaignId, setDrilldownCampaignId] = useState("");
  const [drilldownPlatform, setDrilldownPlatform] = useState("");
  const [drilldownOutcome, setDrilldownOutcome] = useState("");
  const [pubCohortOverride, setPubCohortOverride] = useState<{
    platform: string;
    period: "current" | "previous";
    periodLabel: "Current period" | "Previous period";
    startDate: string;
    endDate: string;
    startDay: string;
    endDay: string;
    campaignId: string;
    campaignName: string | null;
  } | null>(null);

  const [loadingCore, setLoadingCore] = useState(canRead);
  const [loadingTrends, setLoadingTrends] = useState(canRead);
  const [loadingPubPlatforms, setLoadingPubPlatforms] = useState(canRead);
  const [loadingDrilldown, setLoadingDrilldown] = useState(canRead);
  const [loadingMoreCampaigns, setLoadingMoreCampaigns] = useState(false);
  const [loadingMoreDrilldown, setLoadingMoreDrilldown] = useState(false);

  const [coreError, setCoreError] = useState("");
  const [trendsError, setTrendsError] = useState("");
  const [pubPlatformsError, setPubPlatformsError] = useState("");
  const [drilldownError, setDrilldownError] = useState("");
  const [campaignMoreError, setCampaignMoreError] = useState("");
  const [drilldownMoreError, setDrilldownMoreError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [attributionRefreshNonce, setAttributionRefreshNonce] = useState(0);

  const coreGeneration = useRef(0);
  const trendsGeneration = useRef(0);
  const pubPlatformsGeneration = useRef(0);
  const drilldownGeneration = useRef(0);
  const coreController = useRef<AbortController | null>(null);
  const trendsController = useRef<AbortController | null>(null);
  const pubPlatformsController = useRef<AbortController | null>(null);
  const drilldownController = useRef<AbortController | null>(null);
  const campaignMoreController = useRef<AbortController | null>(null);
  const drilldownMoreController = useRef<AbortController | null>(null);
  const previousBase = useRef(base);

  const drilldownHeadingRef = useRef<HTMLHeadingElement>(null);
  const pubPlatformsHeadingRef = useRef<HTMLHeadingElement>(null);
  const lastPlatformTriggerRef = useRef<HTMLButtonElement | null>(null);

  const startInputId = useId();
  const endInputId = useId();
  const dateErrorId = useId();
  const workflowHeadingId = useId();
  const externalHeadingId = useId();
  const trendsHeadingId = useId();
  const pubPlatformsHeadingId = useId();
  const trendCampaignFilterId = useId();
  const campaignsHeadingId = useId();
  const drilldownHeadingId = useId();
  const drilldownStatusId = useId();
  const drilldownCampaignFilterId = useId();
  const drilldownPlatformFilterId = useId();
  const drilldownOutcomeFilterId = useId();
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
  const currentPubPlatformsScopeKey = buildPublicationPlatformsScopeKey({
    base,
    role,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    campaignId: trendCampaignId,
    comparePrevious: pubComparePrevious,
  });
  const cohortStartDate =
    drilldownDomain === "publications"
      ? pubCohortOverride?.startDate
      : undefined;
  const cohortEndDate =
    drilldownDomain === "publications" ? pubCohortOverride?.endDate : undefined;
  const currentDrilldownScopeKey = buildDrilldownAnalyticsScopeKey({
    base,
    role,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    domain: drilldownDomain,
    status: drilldownStatus,
    campaignId: drilldownCampaignId,
    platform: drilldownPlatform,
    outcome: drilldownOutcome,
    exactStartDate: cohortStartDate,
    exactEndDate: cohortEndDate,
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
  const pubPlatforms =
    canRead &&
    !trendsUnavailableReason &&
    pubPlatformsSnapshot?.scopeKey === currentPubPlatformsScopeKey
      ? pubPlatformsSnapshot.data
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
    pubPlatformsController.current?.abort();
    pubPlatformsController.current = null;
    drilldownController.current?.abort();
    drilldownController.current = null;
    campaignMoreController.current?.abort();
    campaignMoreController.current = null;
    drilldownMoreController.current?.abort();
    drilldownMoreController.current = null;
    setLoadingMoreCampaigns(false);
    setLoadingMoreDrilldown(false);
  }, []);

  const revokeAccessState = useCallback(
    (kind: "access" | "session" = "access") => {
      coreGeneration.current++;
      trendsGeneration.current++;
      pubPlatformsGeneration.current++;
      drilldownGeneration.current++;
      cancelAllInFlight();
      setAccessRevoked(true);
      setAccessDenialKind(kind);
      setAiUsageRevoked(true);
      setCoreSnapshot(null);
      setTrendsSnapshot(null);
      setPubPlatformsSnapshot(null);
      setDrilldownSnapshot(null);
      setPubCohortOverride(null);
      lastPlatformTriggerRef.current = null;
      setLoadingCore(false);
      setLoadingTrends(false);
      setLoadingPubPlatforms(false);
      setLoadingDrilldown(false);
      setCoreError("");
      setTrendsError("");
      setPubPlatformsError("");
      setDrilldownError("");
      setCampaignMoreError("");
      setDrilldownMoreError("");
    },
    [cancelAllInFlight],
  );

  useEffect(() => {
    const baseChanged = previousBase.current !== base;
    previousBase.current = base;
    cancelAllInFlight();
    setAccessRevoked(false);
    setAccessDenialKind(null);
    setAiUsageRevoked(false);
    setCoreSnapshot(null);
    setTrendsSnapshot(null);
    setPubPlatformsSnapshot(null);
    setDrilldownSnapshot(null);
    setPubCohortOverride(null);
    lastPlatformTriggerRef.current = null;
    setCoreError("");
    setTrendsError("");
    setPubPlatformsError("");
    setDrilldownError("");
    setCampaignMoreError("");
    setDrilldownMoreError("");
    if (baseChanged) {
      setDraftRange({ startDate: "", endDate: "" });
      setAppliedRange({ startDate: "", endDate: "" });
      setActivePreset("all");
      setDateError("");
      setTrendCampaignId("");
      setPubComparePrevious(true);
      setPlatformSearch("");
      setPlatformSort("current_desc");
      setPlatformExportScope("ALL_RETURNED");
      setDrilldownDomain("content");
      setDrilldownStatus("");
      setDrilldownCampaignId("");
      setDrilldownPlatform("");
      setDrilldownOutcome("");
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

    let usageForbiddenDuringFetch = false;
    try {
      const [
        nextOverview,
        nextCampaigns,
        allCampaignsPage,
        nextAiUsage,
        nextAiUsageTrends,
      ] = await readProtectedSnapshot([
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
                (err as { status?: number })?.status === 401 ||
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
      validateAnalyticsOverview(nextOverview);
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
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
      if (status === 403 || status === 404) {
        revokeAccessState();
        return;
      }
      if (usageForbiddenDuringFetch) setAiUsageRevoked(true);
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
      platform: drilldownPlatform,
      outcome: drilldownOutcome,
      exactStartDate: cohortStartDate,
      exactEndDate: cohortEndDate,
    });

    setLoadingMoreDrilldown(false);
    setDrilldownMoreError("");
    setDrilldownSnapshot(null);
    setLoadingDrilldown(true);
    setDrilldownError("");

    const query = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      exactStartDate: cohortStartDate,
      exactEndDate: cohortEndDate,
      domain: drilldownDomain,
      status: drilldownStatus || undefined,
      campaignId: drilldownCampaignId || undefined,
      platform: drilldownPlatform || undefined,
      outcome: drilldownOutcome || undefined,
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
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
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
    cohortEndDate,
    cohortStartDate,
    drilldownCampaignId,
    drilldownDomain,
    drilldownOutcome,
    drilldownPlatform,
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
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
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
    pubComparePrevious,
    revokeAccessState,
    role,
    roleCanRead,
    trendCampaignId,
    trendsUnavailableReason,
  ]);

  const loadPublicationPlatforms = useCallback(async () => {
    if (!roleCanRead || accessRevoked || trendsUnavailableReason) {
      pubPlatformsGeneration.current++;
      pubPlatformsController.current?.abort();
      pubPlatformsController.current = null;
      setLoadingPubPlatforms(false);
      setPubPlatformsSnapshot(null);
      setPubPlatformsError("");
      return;
    }

    const generation = ++pubPlatformsGeneration.current;
    pubPlatformsController.current?.abort();
    const controller = new AbortController();
    pubPlatformsController.current = controller;

    const scopeKey = buildPublicationPlatformsScopeKey({
      base,
      role,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      campaignId: trendCampaignId,
      comparePrevious: pubComparePrevious,
    });

    setPubPlatformsSnapshot(null);
    setLoadingPubPlatforms(true);
    setPubPlatformsError("");

    const query = buildAnalyticsQueryString({
      startDate: appliedStartDate,
      endDate: appliedEndDate,
      campaignId: trendCampaignId || undefined,
      comparePrevious: pubComparePrevious,
    });

    try {
      const next = await api(
        `${base}/analytics/publication-platforms${query}`,
        "GET",
        undefined,
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        generation !== pubPlatformsGeneration.current
      ) {
        return;
      }
      setPubPlatformsSnapshot({ scopeKey, data: next });
    } catch (err) {
      if (
        (err as Error)?.name === "AbortError" ||
        controller.signal.aborted ||
        generation !== pubPlatformsGeneration.current
      ) {
        return;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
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
      setPubPlatformsError(
        (err as Error).message ||
          "Unable to load publication platform comparison.",
      );
    } finally {
      if (pubPlatformsController.current === controller) {
        pubPlatformsController.current = null;
      }
      if (generation === pubPlatformsGeneration.current) {
        setLoadingPubPlatforms(false);
      }
    }
  }, [
    accessRevoked,
    appliedEndDate,
    appliedStartDate,
    base,
    pubComparePrevious,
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
    void loadPublicationPlatforms();
    return () => {
      pubPlatformsGeneration.current++;
      pubPlatformsController.current?.abort();
      pubPlatformsController.current = null;
    };
  }, [loadPublicationPlatforms]);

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
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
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
        exactStartDate: cohortStartDate,
        exactEndDate: cohortEndDate,
        domain: drilldownDomain,
        status: drilldownStatus || undefined,
        campaignId: drilldownCampaignId || undefined,
        platform: drilldownPlatform || undefined,
        outcome: drilldownOutcome || undefined,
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
      if (status === 401) {
        revokeAccessState("session");
        return;
      }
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
    setPubCohortOverride(null);
    lastPlatformTriggerRef.current = null;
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
    setPubCohortOverride(null);
    lastPlatformTriggerRef.current = null;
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
    if (domain !== "publications") {
      setDrilldownPlatform("");
      setDrilldownOutcome("");
      setPubCohortOverride(null);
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
    setDrilldownPlatform("");
    setDrilldownOutcome("");
    setPubCohortOverride(null);
    setAnnouncement(
      `Filtered ${ANALYTICS_DOMAIN_LABELS[domain].toLowerCase()} drill-down to campaign ${campaignName}.`,
    );
    requestAnimationFrame(() => {
      drilldownHeadingRef.current?.focus();
    });
  }

  function inspectPlatformCohort(
    platform: string,
    period: "current" | "previous",
    triggerEl: HTMLButtonElement | null,
  ) {
    if (!pubPlatforms) return;
    const windowBounds =
      period === "previous" && pubPlatforms.previousWindow
        ? {
            periodLabel: "Previous period" as const,
            startDate: pubPlatforms.previousWindow.startDate,
            endDate: pubPlatforms.previousWindow.endDate,
            startDay: pubPlatforms.previousWindow.startDay,
            endDay: pubPlatforms.previousWindow.endDay,
          }
        : {
            periodLabel: "Current period" as const,
            startDate: pubPlatforms.window.resolvedStartDate,
            endDate: pubPlatforms.window.resolvedEndDate,
            startDay: pubPlatforms.window.startDay,
            endDay: pubPlatforms.window.endDay,
          };
    lastPlatformTriggerRef.current = triggerEl;
    setDrilldownDomain("publications");
    setDrilldownStatus("");
    setDrilldownOutcome("");
    setDrilldownPlatform(platform);
    setDrilldownCampaignId(pubPlatforms.filters.campaignId ?? "");
    setPubCohortOverride({
      platform,
      period,
      ...windowBounds,
      campaignId: pubPlatforms.filters.campaignId ?? "",
      campaignName: pubPlatforms.filters.campaignName ?? null,
    });
    setAnnouncement(
      `Opened ${platform} publication intents for ${windowBounds.periodLabel.toLowerCase()} (${windowBounds.startDay} to ${windowBounds.endDay}).`,
    );
    requestAnimationFrame(() => {
      drilldownHeadingRef.current?.focus();
    });
  }

  function backToPlatformComparison() {
    const returnTarget = lastPlatformTriggerRef.current;
    setPubCohortOverride(null);
    setDrilldownPlatform("");
    setDrilldownOutcome("");
    setDrilldownStatus("");
    setAnnouncement("Returned to publication activity by platform.");
    requestAnimationFrame(() => {
      if (returnTarget && returnTarget.isConnected) {
        returnTarget.focus();
      } else {
        pubPlatformsHeadingRef.current?.focus();
      }
    });
  }

  function resetPublicationFilters() {
    setPubCohortOverride(null);
    setDrilldownPlatform("");
    setDrilldownOutcome("");
    setDrilldownStatus("");
    setDrilldownCampaignId(trendCampaignId);
    setAnnouncement("Reset publication drill-down filters.");
  }

  const availableStatuses = getDomainStatuses(drilldownDomain);
  const campaignFilterEnabled = supportsCampaignFilter(drilldownDomain);
  const platformOptions = (() => {
    const set = new Set<string>();
    for (const row of pubPlatforms?.platforms ?? []) {
      set.add(row.platform);
    }
    if (drilldownPlatform) {
      set.add(drilldownPlatform);
    }
    return Array.from(set);
  })();
  const workflowTotal = overview?.content.total ?? 0;
  const canExportPlatformCsv = canExportPublicationPlatformsCsv({
    role,
    accessRevoked,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    campaignId: trendCampaignId,
    comparePrevious: pubComparePrevious,
    loading: loadingPubPlatforms,
    error: pubPlatformsError,
    unavailableReason: trendsUnavailableReason,
    dateError,
    data: pubPlatforms,
  });
  const canExport = canExportAnalyticsReport({
    role,
    accessRevoked,
    aiUsagePermitted: canViewUsage,
    appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
    drilldownDomain,
    trendCampaignId,
    pubComparePrevious,
    loadingCore,
    loadingTrends,
    loadingPublicationPlatforms: loadingPubPlatforms,
    loadingDrilldown,
    loadingMoreCampaigns,
    loadingMoreDrilldown,
    coreError,
    trendsError,
    publicationPlatformsError: pubPlatformsError,
    drilldownError,
    campaignMoreError,
    drilldownMoreError,
    trendsUnavailableReason,
    dateError,
    overview,
    trends,
    publicationPlatforms: pubPlatforms,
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
      pubComparePrevious,
      trendsUnavailableReason,
      overview,
      trends,
      publicationPlatforms: pubPlatforms,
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
      pubComparePrevious,
      trendsUnavailableReason,
      overview,
      trends,
      publicationPlatforms: pubPlatforms,
      campaigns,
      aiUsage,
      aiUsageTrends,
      drilldown,
    });
    downloadCsvReport("workspace-analytics-report.csv", csv);
  }

  function handleExportPlatformCsv() {
    if (!canExportPlatformCsv || !pubPlatforms) return;
    const effectiveSort = resolveEffectivePlatformSort(
      platformSort,
      pubPlatforms.comparisonAvailable,
    );
    const visibleRows = filterAndSortPublicationPlatforms(
      pubPlatforms.platforms,
      {
        search: platformSearch,
        sort: effectiveSort,
        comparisonAvailable: pubPlatforms.comparisonAvailable,
      },
    );
    const csv = buildPublicationPlatformsCsvReport({
      role,
      accessRevoked,
      appliedRange: { startDate: appliedStartDate, endDate: appliedEndDate },
      campaignId: trendCampaignId,
      comparePrevious: pubComparePrevious,
      data: pubPlatforms,
      exportScope: platformExportScope,
      rowsOverride:
        platformExportScope === "VISIBLE_FILTERED"
          ? visibleRows
          : pubPlatforms.platforms,
      searchFilter:
        platformExportScope === "VISIBLE_FILTERED" ? platformSearch : "",
      sortOrder: effectiveSort,
    });
    downloadCsvReport("publication-platform-cohort.csv", csv);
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
                void loadPublicationPlatforms();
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
            {accessDenialKind === "session"
              ? "Your session is no longer authorized. Protected analytics were cleared; sign in again to continue."
              : "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles."}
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
                      {overview.publishing.activeConnections} linked channel
                      {overview.publishing.activeConnections === 1
                        ? ""
                        : "s"}{" "}
                      (non-revoked, all-time, readiness unverified)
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
              setPubCohortOverride(null);
              lastPlatformTriggerRef.current = null;
              const matched = campaignOptions.find((c) => c.id === id);
              setAnnouncement(
                id
                  ? `Filtered daily trends and platform cohort to campaign ${matched?.name ?? "selected campaign"}.`
                  : "Showing daily trends and platform cohort across all workspace campaigns.",
              );
            }}
            trends={trends}
            loading={loadingTrends}
            error={trendsError}
            unavailableReason={trendsUnavailableReason}
            onRetry={() => void loadTrends()}
            onSwitchTo30Days={() => selectPreset("30d")}
          />

          <AnalyticsContentOutcomesPanel
            base={base}
            role={role}
            appliedStartDate={appliedStartDate}
            appliedEndDate={appliedEndDate}
            draftDirty={
              draftRange.startDate !== appliedRange.startDate ||
              draftRange.endDate !== appliedRange.endDate
            }
            campaignId={trendCampaignId}
            accessRevoked={accessRevoked}
            onAccessRevoked={revokeAccessState}
          />

          <AnalyticsReviewQueuePanel
            base={base}
            role={role}
            appliedStartDate={appliedStartDate}
            appliedEndDate={appliedEndDate}
            draftDirty={
              draftRange.startDate !== appliedRange.startDate ||
              draftRange.endDate !== appliedRange.endDate
            }
            campaignId={trendCampaignId}
            accessRevoked={accessRevoked}
            onAccessRevoked={revokeAccessState}
          />

          <PublicationPlatformsSection
            headingId={pubPlatformsHeadingId}
            headingRef={pubPlatformsHeadingRef}
            comparePrevious={pubComparePrevious}
            onToggleComparePrevious={(enabled) => {
              setPubComparePrevious(enabled);
              if (!enabled) {
                setPlatformSort((prev) =>
                  prev === "previous_desc" || prev === "previous_asc"
                    ? "current_desc"
                    : prev,
                );
                if (pubCohortOverride?.period === "previous") {
                  setPubCohortOverride(null);
                  setDrilldownPlatform("");
                  setDrilldownOutcome("");
                  setDrilldownStatus("");
                  lastPlatformTriggerRef.current = null;
                  requestAnimationFrame(() => {
                    pubPlatformsHeadingRef.current?.focus();
                  });
                }
              }
              setAnnouncement(
                enabled
                  ? "Enabled previous-period comparison for publication platforms."
                  : "Disabled previous-period comparison for publication platforms; previous values are unavailable.",
              );
            }}
            searchQuery={platformSearch}
            onChangeSearchQuery={setPlatformSearch}
            sortOrder={platformSort}
            onChangeSortOrder={setPlatformSort}
            onResetView={() => {
              setPlatformSearch("");
              setPlatformSort("current_desc");
              setAnnouncement("Reset publication platform search and sort.");
            }}
            exportScope={platformExportScope}
            onChangeExportScope={setPlatformExportScope}
            data={pubPlatforms}
            loading={loadingPubPlatforms}
            error={pubPlatformsError}
            unavailableReason={trendsUnavailableReason}
            canExportCsv={canExportPlatformCsv}
            onExportCsv={handleExportPlatformCsv}
            onRetry={() => void loadPublicationPlatforms()}
            onSwitchTo30Days={() => selectPreset("30d")}
            onInspectPlatform={inspectPlatformCohort}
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

            {drilldownDomain === "publications" &&
              (pubCohortOverride || drilldownPlatform || drilldownOutcome) && (
                <div className={styles.cohortBanner} role="status">
                  <span>
                    <strong>Cohort filter:</strong>{" "}
                    {pubCohortOverride
                      ? `${pubCohortOverride.platform} · ${pubCohortOverride.periodLabel} (${pubCohortOverride.startDay} to ${pubCohortOverride.endDay})`
                      : drilldownPlatform || "All platforms"}
                    {drilldownOutcome
                      ? ` · ${PUBLICATION_OUTCOME_LABELS[drilldownOutcome as keyof typeof PUBLICATION_OUTCOME_LABELS] ?? drilldownOutcome}`
                      : ""}
                    {pubCohortOverride?.campaignName
                      ? ` · Campaign: ${pubCohortOverride.campaignName}`
                      : ""}
                    {pubCohortOverride?.period === "previous"
                      ? " · Workspace JSON/CSV export is paused while inspecting a prior-period cohort."
                      : ""}
                  </span>
                  <div className={styles.platformActions}>
                    {pubCohortOverride && (
                      <button
                        type="button"
                        className="button"
                        onClick={backToPlatformComparison}
                      >
                        Back to platform comparison
                      </button>
                    )}
                    <button
                      type="button"
                      className="button"
                      onClick={resetPublicationFilters}
                    >
                      Reset publication filters
                    </button>
                  </div>
                </div>
              )}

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

              {drilldownDomain === "publications" && (
                <>
                  <label htmlFor={drilldownPlatformFilterId}>
                    Platform filter
                    <select
                      id={drilldownPlatformFilterId}
                      value={drilldownPlatform}
                      onChange={(e) => {
                        const nextPlatform = e.target.value;
                        setDrilldownPlatform(nextPlatform);
                        setPubCohortOverride((prev) =>
                          prev
                            ? nextPlatform
                              ? { ...prev, platform: nextPlatform }
                              : null
                            : null,
                        );
                      }}
                    >
                      <option value="">All platforms</option>
                      {platformOptions.map((platformName) => (
                        <option key={platformName} value={platformName}>
                          {platformName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label htmlFor={drilldownOutcomeFilterId}>
                    Attempt outcome filter
                    <select
                      id={drilldownOutcomeFilterId}
                      value={drilldownOutcome}
                      onChange={(e) => setDrilldownOutcome(e.target.value)}
                    >
                      <option value="">All outcomes</option>
                      {PUBLICATION_OUTCOME_FILTERS.map((outcomeOption) => (
                        <option key={outcomeOption} value={outcomeOption}>
                          {PUBLICATION_OUTCOME_LABELS[outcomeOption]}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}

              {campaignFilterEnabled && (
                <label htmlFor={drilldownCampaignFilterId}>
                  Campaign filter
                  <select
                    id={drilldownCampaignFilterId}
                    value={drilldownCampaignId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setDrilldownCampaignId(nextId);
                      setPubCohortOverride((prev) =>
                        prev
                          ? {
                              ...prev,
                              campaignId: nextId,
                              campaignName:
                                campaignOptions.find((c) => c.id === nextId)
                                  ?.name ?? null,
                            }
                          : null,
                      );
                    }}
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
          <PerformanceAiCostSection
            base={base}
            role={role}
            accessRevoked={accessRevoked}
            aiUsageRevoked={aiUsageRevoked}
            onSessionExpired={() => revokeAccessState("session")}
            onWorkspaceMissing={() => revokeAccessState()}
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
