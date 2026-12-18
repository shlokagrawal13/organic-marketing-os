import { z } from "zod";
import { ANALYTICS_USAGE_ROLES, formatCsvRow, roundUsd } from "./analytics";

export const ALERT_SIGNAL_IDS = [
  "PUBLISHING_FAILED",
  "PROVIDER_UNAVAILABLE",
  "CREDITS_LOW",
  "PAYMENT_FAILED",
  "RENDERING_STUCK",
  "ANALYTICS_SYNC_FAILED",
  "UNUSUAL_API_SPEND",
  "SYSTEM_HEALTH_PROBLEM",
] as const;

export type AlertSignalId = (typeof ALERT_SIGNAL_IDS)[number];

export type AlertSeverity = "CRITICAL" | "WARNING" | "INFO";
export type AlertState = "ACTIVE" | "CLEAR" | "UNAVAILABLE" | "RESTRICTED";

export const DEFAULT_ALERT_LOOKBACK_HOURS = 24;
export const MAX_ALERT_LOOKBACK_HOURS = 168;

export const alertsQuerySchema = z
  .object({
    lookbackHours: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_ALERT_LOOKBACK_HOURS)
      .default(DEFAULT_ALERT_LOOKBACK_HOURS),
  })
  .strict();

export type AlertsQuery = z.output<typeof alertsQuerySchema>;

export interface WorkspaceAlertItem {
  id: AlertSignalId;
  title: string;
  severity: AlertSeverity;
  state: AlertState;
  financialRestricted: boolean;
  count: number | null;
  summary: string;
  remediation: string;
  source: string;
  checkedAt: string;
  details: Record<string, string | number | boolean | null>;
}

const FORBIDDEN_ALERT_FIELDS = new Set([
  "password",
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
  "apiKey",
  "secret",
  "clientSecret",
  "webhookSecret",
  "providerRequestId",
  "prompt",
  "rawPrompt",
  "email",
  "cookie",
  "authorization",
]);

export function findForbiddenAlertFields(value: unknown, path = "$"): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenAlertFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const next = `${path}.${k}`;
      if (FORBIDDEN_ALERT_FIELDS.has(k)) {
        hits.push(next);
      }
      hits.push(...findForbiddenAlertFields(v, next));
    }
  }
  return hits;
}

export function canViewFinancialAlerts(role: string): boolean {
  return (ANALYTICS_USAGE_ROLES as readonly string[]).includes(role);
}

export type SpendCoverageStatus =
  "KNOWN_ZERO" | "COMPLETE" | "PARTIAL" | "UNAVAILABLE";

export const SPEND_SPIKE_MIN_RATIO = 2;
export const SPEND_SPIKE_MIN_DELTA_USD = 0.25;

export function classifyCostWindowCoverage(
  events: number,
  pricedEvents: number,
  totalUsd: number | null,
): SpendCoverageStatus {
  if (events <= 0) return "KNOWN_ZERO";
  if (pricedEvents <= 0 || totalUsd === null || !Number.isFinite(totalUsd)) {
    return "UNAVAILABLE";
  }
  if (pricedEvents < events) return "PARTIAL";
  return totalUsd === 0 ? "KNOWN_ZERO" : "COMPLETE";
}

function isPricingComplete(status: SpendCoverageStatus): boolean {
  return status === "KNOWN_ZERO" || status === "COMPLETE";
}

function evaluateSingleSpendSource(input: {
  label: string;
  recentUsd: number | null;
  recentEvents: number;
  recentPricedEvents: number;
  baselineUsd: number | null;
  baselineEvents: number;
  baselinePricedEvents: number;
}): {
  recentCoverage: SpendCoverageStatus;
  baselineCoverage: SpendCoverageStatus;
  pricingComplete: boolean;
  comparableWithPositiveBaseline: boolean;
  zeroBaselineWithSpend: boolean;
  knownZeroBothWindows: boolean;
  spike: boolean;
  ratio: number | null;
} {
  const recentCoverage = classifyCostWindowCoverage(
    input.recentEvents,
    input.recentPricedEvents,
    input.recentUsd,
  );
  const baselineCoverage = classifyCostWindowCoverage(
    input.baselineEvents,
    input.baselinePricedEvents,
    input.baselineUsd,
  );
  const pricingComplete =
    isPricingComplete(recentCoverage) && isPricingComplete(baselineCoverage);

  const effectiveRecent = recentCoverage === "KNOWN_ZERO" ? 0 : input.recentUsd;
  const effectiveBaseline =
    baselineCoverage === "KNOWN_ZERO" ? 0 : input.baselineUsd;

  const zeroBaselineWithSpend =
    pricingComplete &&
    effectiveBaseline === 0 &&
    effectiveRecent !== null &&
    effectiveRecent > 0;

  const knownZeroBothWindows =
    pricingComplete && effectiveBaseline === 0 && effectiveRecent === 0;

  let ratio: number | null = null;
  let spike = false;
  let comparableWithPositiveBaseline = false;

  if (
    pricingComplete &&
    effectiveRecent !== null &&
    effectiveBaseline !== null &&
    effectiveBaseline > 0
  ) {
    const dailyBaseline = effectiveBaseline / 7;
    if (dailyBaseline > 0) {
      comparableWithPositiveBaseline = true;
      const unroundedRatio = effectiveRecent / dailyBaseline;
      const unroundedDelta = effectiveRecent - dailyBaseline;
      ratio = Math.round(unroundedRatio * 100) / 100;
      if (
        unroundedRatio >= SPEND_SPIKE_MIN_RATIO &&
        unroundedDelta >= SPEND_SPIKE_MIN_DELTA_USD
      ) {
        spike = true;
      }
    }
  }

  return {
    recentCoverage,
    baselineCoverage,
    pricingComplete,
    comparableWithPositiveBaseline,
    zeroBaselineWithSpend,
    knownZeroBothWindows,
    spike,
    ratio,
  };
}

/**
 * Evaluates recent 24h AI estimated spend and MediaGeneration actual settlement
 * spend separately against 7-day prior daily averages without mixing currency semantics,
 * pre-rounding comparison thresholds, or masking unknown/partial/zero-baseline gaps as CLEAR.
 */
export function evaluateSpendSpikeSignal(input: {
  recentAiUsd: number | null;
  recentAiEvents: number;
  recentAiPricedEvents: number;
  baseline7dAiUsd: number | null;
  baseline7dAiEvents?: number;
  baseline7dAiPricedEvents?: number;
  baseline7dAiDaysWithData: number;
  recentMediaActualUsd: number | null;
  recentMediaEvents: number;
  recentMediaPricedEvents?: number;
  baseline7dMediaActualUsd: number | null;
  baseline7dMediaEvents?: number;
  baseline7dMediaPricedEvents?: number;
}): {
  unusual: boolean;
  state: "ACTIVE" | "CLEAR" | "UNAVAILABLE";
  hasUnknownCost: boolean;
  recentAiCoverage: SpendCoverageStatus;
  baselineAiCoverage: SpendCoverageStatus;
  recentMediaCoverage: SpendCoverageStatus;
  baselineMediaCoverage: SpendCoverageStatus;
  aiRatio: number | null;
  mediaRatio: number | null;
  reason: string;
} {
  const baselineAiEvents =
    input.baseline7dAiEvents ?? (input.baseline7dAiUsd !== null ? 1 : 0);
  const baselineAiPricedEvents =
    input.baseline7dAiPricedEvents ??
    (input.baseline7dAiUsd !== null ? baselineAiEvents : 0);

  const recentMediaPricedEvents =
    input.recentMediaPricedEvents ??
    (input.recentMediaActualUsd !== null ? input.recentMediaEvents : 0);
  const baselineMediaEvents =
    input.baseline7dMediaEvents ??
    (input.baseline7dMediaActualUsd !== null ? 1 : 0);
  const baselineMediaPricedEvents =
    input.baseline7dMediaPricedEvents ??
    (input.baseline7dMediaActualUsd !== null ? baselineMediaEvents : 0);

  const ai = evaluateSingleSpendSource({
    label: "AI estimates",
    recentUsd: input.recentAiUsd,
    recentEvents: input.recentAiEvents,
    recentPricedEvents: input.recentAiPricedEvents,
    baselineUsd: input.baseline7dAiUsd,
    baselineEvents: baselineAiEvents,
    baselinePricedEvents: baselineAiPricedEvents,
  });

  const media = evaluateSingleSpendSource({
    label: "Media actuals",
    recentUsd: input.recentMediaActualUsd,
    recentEvents: input.recentMediaEvents,
    recentPricedEvents: recentMediaPricedEvents,
    baselineUsd: input.baseline7dMediaActualUsd,
    baselineEvents: baselineMediaEvents,
    baselinePricedEvents: baselineMediaPricedEvents,
  });

  const hasUnknownCost = !ai.pricingComplete || !media.pricingComplete;
  const unusual = ai.spike || media.spike;
  const zeroBaselineGap =
    ai.zeroBaselineWithSpend || media.zeroBaselineWithSpend;

  const state: "ACTIVE" | "CLEAR" | "UNAVAILABLE" = unusual
    ? "ACTIVE"
    : hasUnknownCost || zeroBaselineGap
      ? "UNAVAILABLE"
      : "CLEAR";

  const describeGap = (
    name: string,
    recentCov: SpendCoverageStatus,
    baseCov: SpendCoverageStatus,
    zeroBaseSpend: boolean,
  ): string | null => {
    const parts: string[] = [];
    if (recentCov === "PARTIAL" || recentCov === "UNAVAILABLE") {
      parts.push(`recent 24h=${recentCov.toLowerCase()}`);
    }
    if (baseCov === "PARTIAL" || baseCov === "UNAVAILABLE") {
      parts.push(`baseline 7d=${baseCov.toLowerCase()}`);
    }
    if (zeroBaseSpend) {
      parts.push("baseline 7d=known $0.00 (no positive baseline for 2x check)");
    }
    return parts.length > 0 ? `${name} (${parts.join(", ")})` : null;
  };

  const gapNotes = [
    describeGap(
      "AI estimated cost",
      ai.recentCoverage,
      ai.baselineCoverage,
      ai.zeroBaselineWithSpend,
    ),
    describeGap(
      "Media actual cost",
      media.recentCoverage,
      media.baselineCoverage,
      media.zeroBaselineWithSpend,
    ),
  ].filter((v): v is string => Boolean(v));

  let reason: string;
  if (unusual) {
    const spikeParts: string[] = [];
    if (ai.spike) {
      spikeParts.push(
        `Estimated AI spend reached ${ai.ratio}x the prior 7-day daily average (estimates only)`,
      );
    }
    if (media.spike) {
      spikeParts.push(
        `Billed media settlement spend reached ${media.ratio}x the prior 7-day daily average`,
      );
    }
    reason =
      gapNotes.length > 0
        ? `${spikeParts.join("; ")}. Incomplete/zero-baseline disclosure on other stream: ${gapNotes.join("; ")}.`
        : `${spikeParts.join("; ")}.`;
  } else if (state === "UNAVAILABLE") {
    reason = `Spend comparison unavailable (cannot assert clear or spike without complete baseline/recent pricing): ${gapNotes.join("; ")} (unknown/partial costs kept distinct from $0.00).`;
  } else if (ai.knownZeroBothWindows && media.knownZeroBothWindows) {
    reason =
      "Known $0.00 spend in both recent 24h and prior 7d windows across AI estimates and media actuals; no spend anomaly.";
  } else {
    reason =
      "No unusual spend spike detected against complete prior 7-day daily baselines.";
  }

  return {
    unusual,
    state,
    hasUnknownCost,
    recentAiCoverage: ai.recentCoverage,
    baselineAiCoverage: ai.baselineCoverage,
    recentMediaCoverage: media.recentCoverage,
    baselineMediaCoverage: media.baselineCoverage,
    aiRatio: ai.ratio,
    mediaRatio: media.ratio,
    reason,
  };
}

export const ALERTS_CSV_HEADERS = [
  "alert_id",
  "title",
  "severity",
  "state",
  "count",
  "financial_restricted",
  "checked_at",
  "source",
  "summary",
  "remediation",
] as const;

export interface AlertsCsvReportInput {
  generatedAt: string;
  role: string;
  lookbackHours: number;
  activeCount: number;
  restrictedCount: number;
  alerts: WorkspaceAlertItem[];
}

export function serializeAlertsCsvReport(report: AlertsCsvReportInput): string {
  const forbidden = findForbiddenAlertFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing alerts CSV export containing forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const rows: string[] = [formatCsvRow(ALERTS_CSV_HEADERS)];
  rows.push(
    formatCsvRow([
      "METADATA",
      "Workspace operational alerts snapshot",
      "INFO",
      `lookback=${report.lookbackHours}h`,
      report.activeCount,
      report.restrictedCount > 0,
      report.generatedAt,
      `role=${report.role}`,
      `Active alerts: ${report.activeCount}; Restricted signals: ${report.restrictedCount}`,
      "Live external metrics/provider probes remain explicitly disclosed where unavailable.",
    ]),
  );

  for (const alert of report.alerts) {
    rows.push(
      formatCsvRow([
        alert.id,
        alert.title,
        alert.severity,
        alert.state,
        alert.count === null ? "N/A" : alert.count,
        alert.financialRestricted,
        alert.checkedAt,
        alert.source,
        alert.summary,
        alert.remediation,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
