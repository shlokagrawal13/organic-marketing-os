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

/**
 * Evaluates recent 24h AI estimated spend and MediaGeneration actual settlement
 * spend separately against 7-day prior daily averages without mixing currency semantics
 * or masking unknown costs as $0.00.
 */
export function evaluateSpendSpikeSignal(input: {
  recentAiUsd: number | null;
  recentAiEvents: number;
  recentAiPricedEvents: number;
  baseline7dAiUsd: number | null;
  baseline7dAiDaysWithData: number;
  recentMediaActualUsd: number | null;
  recentMediaEvents: number;
  baseline7dMediaActualUsd: number | null;
}): {
  unusual: boolean;
  hasUnknownCost: boolean;
  aiRatio: number | null;
  mediaRatio: number | null;
  reason: string;
} {
  const hasUnknownCost =
    input.recentAiEvents > input.recentAiPricedEvents ||
    (input.recentAiEvents > 0 && input.recentAiUsd === null);

  let aiRatio: number | null = null;
  let aiSpike = false;
  if (
    input.recentAiUsd !== null &&
    input.baseline7dAiUsd !== null &&
    input.baseline7dAiUsd > 0
  ) {
    const dailyBaseline = input.baseline7dAiUsd / 7;
    if (dailyBaseline > 0) {
      aiRatio = Math.round((input.recentAiUsd / dailyBaseline) * 100) / 100;
      if (aiRatio >= 2 && roundUsd(input.recentAiUsd - dailyBaseline) >= 0.25) {
        aiSpike = true;
      }
    }
  }

  let mediaRatio: number | null = null;
  let mediaSpike = false;
  if (
    input.recentMediaActualUsd !== null &&
    input.baseline7dMediaActualUsd !== null &&
    input.baseline7dMediaActualUsd > 0
  ) {
    const mediaDailyBaseline = input.baseline7dMediaActualUsd / 7;
    if (mediaDailyBaseline > 0) {
      mediaRatio =
        Math.round((input.recentMediaActualUsd / mediaDailyBaseline) * 100) /
        100;
      if (
        mediaRatio >= 2 &&
        roundUsd(input.recentMediaActualUsd - mediaDailyBaseline) >= 0.25
      ) {
        mediaSpike = true;
      }
    }
  }

  const unusual = aiSpike || mediaSpike;
  let reason =
    "No unusual spend spike detected against the prior 7-day daily baseline.";
  if (unusual) {
    reason =
      aiSpike && mediaSpike
        ? `Both estimated AI spend (${aiRatio}x) and actual media charges (${mediaRatio}x) exceeded 2x their prior 7-day daily averages.`
        : aiSpike
          ? `Estimated AI spend reached ${aiRatio}x the prior 7-day daily average (estimates only).`
          : `Billed media settlement spend reached ${mediaRatio}x the prior 7-day daily average.`;
  } else if (hasUnknownCost) {
    reason =
      "Some recent AI attempts lack estimated cost telemetry (unknown cost kept distinct from $0.00).";
  }

  return {
    unusual,
    hasUnknownCost,
    aiRatio,
    mediaRatio,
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
