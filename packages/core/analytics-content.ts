import { z } from "zod";
import {
  FORBIDDEN_ANALYTICS_FIELDS,
  compareTrendMetric,
  formatCsvRow,
  type PeriodMetricComparison,
} from "./analytics";

export const ANALYTICS_CONTENT_MAX_GROUPS = 100;
export const ANALYTICS_CONTENT_MAX_EXPORT_GROUPS = 500;
export const ANALYTICS_CONTENT_DEFAULT_ITEMS_TAKE = 25;
export const ANALYTICS_CONTENT_MAX_ITEMS_TAKE = 100;
export const ANALYTICS_CONTENT_MAX_DETAIL_INTENTS = 100;
export const ANALYTICS_CONTENT_UNKNOWN_LABEL = "Unknown (unspecified)";
export const ANALYTICS_CONTENT_UNKNOWN_KEY = "UNKNOWN_UNSPECIFIED";
export const ANALYTICS_CONTENT_CURSOR_TTL_MS = 15 * 60 * 1000;

export const CONTENT_WORKFLOW_STATUSES = [
  "DRAFT",
  "REVIEW",
  "APPROVED",
  "ARCHIVED",
] as const;

export type ContentWorkflowStatus = (typeof CONTENT_WORKFLOW_STATUSES)[number];

export type ContentOutcomeWindowSource =
  "ALL_TIME" | "START_ONLY" | "END_ONLY" | "EXPLICIT_BOUNDED";

export type ContentOutcomePresence =
  "CURRENT_ONLY" | "PREVIOUS_ONLY" | "BOTH" | "COMPARISON_UNAVAILABLE";

export const CONTENT_OUTCOME_DEFINITION = {
  unit: "CONTENT_ITEM",
  groupingFields: ["platform", "format"],
  cohortTimestampField: "ContentItem.createdAt (UTC)",
  statusSemantics: "CURRENT_WORKFLOW_STATUS",
  approvalDenominator: "total - ARCHIVED",
  summary:
    "Each saved ContentItem is counted once by its UTC creation window and grouped by normalized platform and content format. Status counts (Draft, Review, Approved, Archived) and approval share reflect the CURRENT workflow status of items created in each period — not status as of that historical date, approval events, or audience engagement.",
  unknownHandling:
    "Missing or blank platform/format values are grouped separately under Unknown (unspecified) and never merged with literal stored strings such as 'UNKNOWN'.",
  externalMetricsNotice:
    "External reach, impressions, clicks, engagement, conversions, and revenue remain unavailable until authorized platform analytics sources are connected.",
} as const;

export const EXTRA_FORBIDDEN_CONTENT_FIELDS = new Set<string>([
  "providerPostId",
  "providerRequestId",
  "requestKey",
  "requestHash",
  "uploadSessionCiphertext",
  "policySnapshot",
  "mediaSha256",
  "mediaBytes",
  "createdBy",
  "approvedBy",
  "actorId",
  "rawError",
  "errorMessage",
  "stack",
  "signedUrl",
  "externalUrl",
  "webhookUrl",
  "url",
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
]);

export function findForbiddenContentOutcomeFields(
  value: unknown,
  path = "",
  visited = new WeakSet<object>(),
): string[] {
  const hits: string[] = [];
  if (value === null || typeof value !== "object") return hits;
  if (visited.has(value as object)) return hits;
  visited.add(value as object);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(
        ...findForbiddenContentOutcomeFields(
          value[i],
          `${path}[${i}]`,
          visited,
        ),
      );
    }
    return hits;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (
      FORBIDDEN_ANALYTICS_FIELDS.has(key) ||
      EXTRA_FORBIDDEN_CONTENT_FIELDS.has(key)
    ) {
      hits.push(nextPath);
    }
    hits.push(...findForbiddenContentOutcomeFields(entry, nextPath, visited));
  }
  return hits;
}

const isoDatetimeOptional = z
  .string()
  .datetime({
    offset: true,
    message: "Expected an ISO-8601 datetime with timezone offset.",
  })
  .optional();

function validateDateOrder(
  value: { startDate?: string; endDate?: string },
  ctx: z.RefinementCtx,
) {
  if (!value.startDate || !value.endDate) return;
  if (new Date(value.startDate) > new Date(value.endDate)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["startDate"],
      message: "startDate must be before or equal to endDate.",
    });
  }
}

const positiveIntParam = (max: number, fallback: number) =>
  z
    .union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "Expected a positive integer.")
        .transform((v) => Number(v))
        .pipe(z.number().int().min(1).max(max)),
      z.number().int().min(1).max(max),
    ])
    .optional()
    .transform((v) => v ?? fallback);

export const analyticsContentOutcomesQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    comparePrevious: z.enum(["true", "false"]).optional(),
    limit: positiveIntParam(
      ANALYTICS_CONTENT_MAX_GROUPS,
      ANALYTICS_CONTENT_MAX_GROUPS,
    ),
  })
  .strict()
  .superRefine(validateDateOrder);

export const analyticsContentItemsQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    platform: z.string().max(120).optional(),
    unknownPlatform: z.enum(["true", "false"]).optional(),
    format: z.string().max(120).optional(),
    unknownFormat: z.enum(["true", "false"]).optional(),
    status: z.enum(CONTENT_WORKFLOW_STATUSES).optional(),
    period: z.enum(["current", "previous", "all"]).default("current"),
    cursor: z.string().min(1).max(1024).optional(),
    take: positiveIntParam(
      ANALYTICS_CONTENT_MAX_ITEMS_TAKE,
      ANALYTICS_CONTENT_DEFAULT_ITEMS_TAKE,
    ),
  })
  .strict()
  .superRefine((val, ctx) => {
    validateDateOrder(val, ctx);
    const isUnknownP = val.unknownPlatform === "true";
    const isUnknownF = val.unknownFormat === "true";
    if (!isUnknownP && (!val.platform || val.platform.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["platform"],
        message: "platform is required unless unknownPlatform is true.",
      });
    }
    if (!isUnknownF && (!val.format || val.format.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["format"],
        message: "format is required unless unknownFormat is true.",
      });
    }
    if (val.period === "previous" && (!val.startDate || !val.endDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["period"],
        message:
          "period=previous requires both startDate and endDate to define a bounded UTC window.",
      });
    }
  });

export const analyticsContentDetailQuerySchema = z
  .object({
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    period: z.enum(["current", "previous", "all"]).optional(),
  })
  .strict()
  .superRefine(validateDateOrder);

export const analyticsContentExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]),
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    campaignId: z.string().uuid().optional(),
    comparePrevious: z.enum(["true", "false"]).optional(),
  })
  .strict()
  .superRefine(validateDateOrder);

export type AnalyticsContentOutcomesQuery = z.output<
  typeof analyticsContentOutcomesQuerySchema
>;
export type AnalyticsContentItemsQuery = z.output<
  typeof analyticsContentItemsQuerySchema
>;
export type AnalyticsContentDetailQuery = z.output<
  typeof analyticsContentDetailQuerySchema
>;
export type AnalyticsContentExportQuery = z.output<
  typeof analyticsContentExportQuerySchema
>;

export interface ContentOutcomeStatusCounts {
  DRAFT: number;
  REVIEW: number;
  APPROVED: number;
  ARCHIVED: number;
}

export interface ContentOutcomeBucket {
  total: number;
  activeDenominator: number;
  byStatus: ContentOutcomeStatusCounts;
  approvalRatePercent: number | null;
}

export interface ContentOutcomeComparison {
  total: PeriodMetricComparison;
  approved: PeriodMetricComparison;
}

export interface ContentOutcomeGroup {
  platform: string;
  format: string;
  platformLabel: string;
  formatLabel: string;
  isUnknownPlatform: boolean;
  isUnknownFormat: boolean;
  presence: ContentOutcomePresence;
  current: ContentOutcomeBucket;
  previous: ContentOutcomeBucket | null;
  comparison: ContentOutcomeComparison | null;
}

export interface ContentOutcomesResponse {
  organizationId: string;
  readOnly: true;
  externalAnalyticsAvailable: false;
  definition: typeof CONTENT_OUTCOME_DEFINITION;
  window: {
    startDate: string | null;
    endDate: string | null;
    windowSource: ContentOutcomeWindowSource;
    dayCount: number | null;
  };
  previousWindow: {
    startDate: string;
    endDate: string;
    dayCount: number;
  } | null;
  comparisonAvailable: boolean;
  filters: {
    campaignId: string | null;
    campaignName: string | null;
  };
  totals: {
    current: ContentOutcomeBucket;
    previous: ContentOutcomeBucket | null;
    comparison: ContentOutcomeComparison | null;
  };
  groups: ContentOutcomeGroup[];
  dataQuality: {
    totalGroupCount: number;
    returnedGroupCount: number;
    omittedGroupCount: number;
    groupsTruncated: boolean;
    omittedCurrentItemCount: number;
    omittedPreviousItemCount: number | null;
    foreignOrMissingCampaignExcluded: number;
    previousForeignOrMissingCampaignExcluded: number | null;
    maxGroups: number;
    maxExportGroups: number;
  };
  reconciliation: {
    statusSumsMatchTotal: boolean;
    totalsMatchGroupsOrOmitted: boolean;
    approvalRatesConsistent: boolean;
  };
  provenance: {
    source: string;
    cohortTimestampField: string;
    statusSemantics: "CURRENT_WORKFLOW_STATUS";
    snapshotReadAt: string;
  };
}

export interface ContentOutcomeGroupItem {
  id: string;
  title: string;
  platform: string;
  format: string;
  status: ContentWorkflowStatus;
  revision: number;
  campaignId: string | null;
  campaignName: string | null;
  plannedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  intentCount: number;
  confirmedAttemptCount: number;
  failedAttemptCount: number;
  uncertainAttemptCount: number;
  noAttemptIntentCount: number;
  renderSucceededCount: number;
}

export interface ContentOutcomeItemsResponse {
  organizationId: string;
  readOnly: true;
  externalAnalyticsAvailable: false;
  filterContext: {
    period: "current" | "previous" | "all";
    startDate: string | null;
    endDate: string | null;
    platform: string | null;
    unknownPlatform: boolean;
    format: string | null;
    unknownFormat: boolean;
    status: ContentWorkflowStatus | null;
    campaignId: string | null;
  };
  totalCount: number;
  take: number;
  nextCursor: string | null;
  items: ContentOutcomeGroupItem[];
  snapshotReadAt: string;
  snapshotLimitation: string;
}

export type PublicationEvidenceCategory =
  "CONFIRMED" | "FAILED" | "UNCERTAIN" | "ABSENT";

export interface ContentOutcomeIntentRecord {
  id: string;
  contentRevision: number;
  revisionScope: "CURRENT" | "EARLIER";
  platform: string;
  intentStatus: string;
  scheduleStatus: string | null;
  scheduleDueAt: string | null;
  attemptStatus: string | null;
  evidenceCategory: PublicationEvidenceCategory;
  attemptOutcomeCode: string | null;
  attemptCompletedAt: string | null;
  createdAt: string;
}

export interface ContentOutcomeEvidenceCounts {
  total: number;
  confirmed: number;
  failed: number;
  uncertain: number;
  absent: number;
}

export interface ContentItemOutcomesDetailResponse {
  organizationId: string;
  readOnly: true;
  externalAnalyticsAvailable: false;
  item: {
    id: string;
    title: string;
    platform: string;
    format: string;
    status: ContentWorkflowStatus;
    revision: number;
    campaignId: string | null;
    campaignName: string | null;
    plannedAt: string | null;
    approvedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  publicationSummary: {
    allRevisions: ContentOutcomeEvidenceCounts;
    currentRevision: ContentOutcomeEvidenceCounts;
    earlierRevisions: ContentOutcomeEvidenceCounts;
    totalIntentCount: number;
    returnedIntentCount: number;
    intentsTruncated: boolean;
  };
  renderSummary: {
    total: number;
    succeeded: number;
    failed: number;
    approved: number;
    currentRevisionSucceeded: number;
    note: string;
  };
  intents: ContentOutcomeIntentRecord[];
  dataQuality: {
    inconsistentAttemptLinksExcluded: number;
    inconsistentScheduleLinksExcluded: number;
    anomalousRevisionCount: number;
  };
  snapshotReadAt: string;
  snapshotLimitation: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function computeContentApprovalRate(
  approved: number,
  activeDenominator: number,
): number | null {
  if (activeDenominator <= 0) return null;
  return Math.round((approved / activeDenominator) * 1000) / 10;
}

export function createEmptyContentOutcomeBucket(): ContentOutcomeBucket {
  return {
    total: 0,
    activeDenominator: 0,
    byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
    approvalRatePercent: null,
  };
}

export function buildContentOutcomeBucket(
  counts: ContentOutcomeStatusCounts,
): ContentOutcomeBucket {
  const total =
    counts.DRAFT + counts.REVIEW + counts.APPROVED + counts.ARCHIVED;
  const activeDenominator = Math.max(0, total - counts.ARCHIVED);
  return {
    total,
    activeDenominator,
    byStatus: { ...counts },
    approvalRatePercent: computeContentApprovalRate(
      counts.APPROVED,
      activeDenominator,
    ),
  };
}

export function compareContentOutcomeMetric(
  current: number,
  previous: number,
): PeriodMetricComparison {
  return compareTrendMetric(current, previous);
}

export function resolveContentOutcomeWindow(query: {
  startDate?: string;
  endDate?: string;
  comparePrevious?: "true" | "false";
}): {
  windowSource: ContentOutcomeWindowSource;
  startAt: Date | null;
  endAt: Date | null;
  dayCount: number | null;
  comparisonAvailable: boolean;
  previousWindow: {
    startAt: Date;
    endAt: Date;
    dayCount: number;
  } | null;
} {
  const startAt = query.startDate ? new Date(query.startDate) : null;
  const endAt = query.endDate ? new Date(query.endDate) : null;

  if (!startAt && !endAt) {
    return {
      windowSource: "ALL_TIME",
      startAt: null,
      endAt: null,
      dayCount: null,
      comparisonAvailable: false,
      previousWindow: null,
    };
  }
  if (startAt && !endAt) {
    return {
      windowSource: "START_ONLY",
      startAt,
      endAt: null,
      dayCount: null,
      comparisonAvailable: false,
      previousWindow: null,
    };
  }
  if (!startAt && endAt) {
    return {
      windowSource: "END_ONLY",
      startAt: null,
      endAt,
      dayCount: null,
      comparisonAvailable: false,
      previousWindow: null,
    };
  }

  const boundedStart = startAt!;
  const boundedEnd = endAt!;
  const durationMs = boundedEnd.getTime() - boundedStart.getTime();
  const dayCount = Math.max(1, Math.floor(durationMs / MS_PER_DAY) + 1);
  const comparisonAvailable = query.comparePrevious !== "false";

  if (!comparisonAvailable) {
    return {
      windowSource: "EXPLICIT_BOUNDED",
      startAt: boundedStart,
      endAt: boundedEnd,
      dayCount,
      comparisonAvailable: false,
      previousWindow: null,
    };
  }

  const previousEndAt = new Date(boundedStart.getTime() - 1);
  const previousStartAt = new Date(previousEndAt.getTime() - durationMs);
  return {
    windowSource: "EXPLICIT_BOUNDED",
    startAt: boundedStart,
    endAt: boundedEnd,
    dayCount,
    comparisonAvailable: true,
    previousWindow: {
      startAt: previousStartAt,
      endAt: previousEndAt,
      dayCount,
    },
  };
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function checkBucket(raw: unknown): raw is ContentOutcomeBucket {
  if (!raw || typeof raw !== "object") return false;
  const b = raw as Record<string, unknown>;
  const st = b.byStatus as Record<string, unknown> | undefined;
  if (!st || typeof st !== "object") return false;
  if (
    !isNonNegativeInt(b.total) ||
    !isNonNegativeInt(b.activeDenominator) ||
    !isNonNegativeInt(st.DRAFT) ||
    !isNonNegativeInt(st.REVIEW) ||
    !isNonNegativeInt(st.APPROVED) ||
    !isNonNegativeInt(st.ARCHIVED)
  ) {
    return false;
  }
  const sum = st.DRAFT + st.REVIEW + st.APPROVED + st.ARCHIVED;
  if (sum !== b.total) return false;
  if (b.activeDenominator !== b.total - st.ARCHIVED) return false;
  const expectedRate = computeContentApprovalRate(
    st.APPROVED,
    b.activeDenominator,
  );
  if (b.approvalRatePercent !== expectedRate) return false;
  return true;
}

export function validateContentOutcomesResponse(
  raw: unknown,
  expected: {
    organizationId: string;
    campaignId: string | null;
    startDate: string | null;
    endDate: string | null;
    comparePrevious: boolean;
  },
): { ok: true; data: ContentOutcomesResponse } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid content outcomes response." };
  }
  if (findForbiddenContentOutcomeFields(raw).length > 0) {
    return { ok: false, error: "Response contained disallowed fields." };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.organizationId !== expected.organizationId) {
    return { ok: false, error: "Response workspace mismatch." };
  }
  if (obj.readOnly !== true || obj.externalAnalyticsAvailable !== false) {
    return { ok: false, error: "Invalid read-only response metadata." };
  }
  const win = obj.window as Record<string, unknown> | undefined;
  const filters = obj.filters as Record<string, unknown> | undefined;
  const totals = obj.totals as Record<string, unknown> | undefined;
  const dq = obj.dataQuality as Record<string, unknown> | undefined;
  const recon = obj.reconciliation as Record<string, unknown> | undefined;
  if (!win || !filters || !totals || !dq || !recon) {
    return { ok: false, error: "Missing response sections." };
  }
  if (
    (win.startDate ?? null) !== expected.startDate ||
    (win.endDate ?? null) !== expected.endDate ||
    (filters.campaignId ?? null) !== expected.campaignId
  ) {
    return { ok: false, error: "Response filter scope mismatch." };
  }
  const canCompare =
    Boolean(expected.startDate && expected.endDate) && expected.comparePrevious;
  if (Boolean(obj.comparisonAvailable) !== canCompare) {
    return { ok: false, error: "Response comparison mode mismatch." };
  }
  if (!checkBucket(totals.current)) {
    return { ok: false, error: "Invalid current totals bucket." };
  }
  if (canCompare && !checkBucket(totals.previous)) {
    return { ok: false, error: "Invalid previous totals bucket." };
  }
  if (!canCompare && totals.previous !== null) {
    return { ok: false, error: "Unexpected previous totals when disabled." };
  }
  if (
    !Array.isArray(obj.groups) ||
    obj.groups.length > ANALYTICS_CONTENT_MAX_GROUPS
  ) {
    return { ok: false, error: "Invalid groups collection." };
  }

  let returnedCurrSum = 0;
  let returnedPrevSum = 0;
  for (const g of obj.groups) {
    if (!g || typeof g !== "object") {
      return { ok: false, error: "Malformed group entry." };
    }
    const gr = g as Record<string, unknown>;
    if (
      typeof gr.platform !== "string" ||
      typeof gr.format !== "string" ||
      typeof gr.platformLabel !== "string" ||
      typeof gr.formatLabel !== "string" ||
      typeof gr.isUnknownPlatform !== "boolean" ||
      typeof gr.isUnknownFormat !== "boolean" ||
      !checkBucket(gr.current)
    ) {
      return { ok: false, error: "Malformed group counts." };
    }
    if (canCompare) {
      if (!checkBucket(gr.previous)) {
        return { ok: false, error: "Malformed previous group counts." };
      }
      returnedPrevSum += gr.previous.total;
    } else if (gr.previous !== null) {
      return { ok: false, error: "Unexpected previous group bucket." };
    }
    returnedCurrSum += gr.current.total;
  }

  if (
    !isNonNegativeInt(dq.totalGroupCount) ||
    !isNonNegativeInt(dq.returnedGroupCount) ||
    !isNonNegativeInt(dq.omittedGroupCount) ||
    !isNonNegativeInt(dq.omittedCurrentItemCount) ||
    dq.returnedGroupCount !== obj.groups.length ||
    dq.returnedGroupCount + dq.omittedGroupCount !== dq.totalGroupCount ||
    returnedCurrSum + dq.omittedCurrentItemCount !== totals.current.total
  ) {
    return { ok: false, error: "Group totals do not reconcile." };
  }
  if (
    canCompare &&
    (!isNonNegativeInt(dq.omittedPreviousItemCount) ||
      returnedPrevSum + dq.omittedPreviousItemCount !==
        (totals.previous as ContentOutcomeBucket).total)
  ) {
    return { ok: false, error: "Previous group totals do not reconcile." };
  }
  if (
    recon.statusSumsMatchTotal !== true ||
    recon.totalsMatchGroupsOrOmitted !== true ||
    recon.approvalRatesConsistent !== true
  ) {
    return { ok: false, error: "Response reconciliation failed." };
  }
  return { ok: true, data: raw as ContentOutcomesResponse };
}

export const CONTENT_OUTCOMES_CSV_HEADERS = [
  "record_type",
  "platform",
  "format",
  "presence",
  "current_period_utc",
  "previous_period_utc",
  "campaign_scope",
  "current_total_items",
  "current_active_denominator",
  "current_draft",
  "current_review",
  "current_approved",
  "current_archived",
  "current_approval_share_pct",
  "previous_total_items",
  "previous_approved",
  "previous_approval_share_pct",
  "delta_created",
  "delta_created_baseline",
  "delta_created_pct",
  "completeness",
  "notes",
] as const;

export function serializeContentOutcomesCsv(input: {
  payload: ContentOutcomesResponse;
  generatedAt: string;
  role: string;
}): string {
  const { payload, generatedAt, role } = input;
  const forbidden = findForbiddenContentOutcomeFields(payload);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing content outcomes CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }
  const currentPeriod =
    payload.window.startDate || payload.window.endDate
      ? `${payload.window.startDate ?? "unbounded"}..${payload.window.endDate ?? "unbounded"} (${payload.window.windowSource})`
      : "ALL_TIME";
  const previousPeriod =
    payload.comparisonAvailable && payload.previousWindow
      ? `${payload.previousWindow.startDate}..${payload.previousWindow.endDate} (${payload.previousWindow.dayCount} UTC days)`
      : "comparison-unavailable";
  const campaignScope = payload.filters.campaignName
    ? payload.filters.campaignName
    : payload.filters.campaignId
      ? "selected-campaign"
      : "all-campaigns";
  const completeness = payload.dataQuality.groupsTruncated
    ? "PARTIAL_GROUPS"
    : "COMPLETE_ALL_GROUPS";

  const rows: string[] = [formatCsvRow(CONTENT_OUTCOMES_CSV_HEADERS)];
  rows.push(
    formatCsvRow([
      "metadata",
      "ALL",
      "ALL",
      payload.comparisonAvailable
        ? "COMPARISON_ENABLED"
        : "COMPARISON_DISABLED",
      currentPeriod,
      previousPeriod,
      campaignScope,
      payload.totals.current.total,
      payload.totals.current.activeDenominator,
      payload.totals.current.byStatus.DRAFT,
      payload.totals.current.byStatus.REVIEW,
      payload.totals.current.byStatus.APPROVED,
      payload.totals.current.byStatus.ARCHIVED,
      payload.totals.current.approvalRatePercent ?? "",
      payload.comparisonAvailable
        ? (payload.totals.previous?.total ?? "")
        : "unavailable",
      payload.comparisonAvailable
        ? (payload.totals.previous?.byStatus.APPROVED ?? "")
        : "unavailable",
      payload.comparisonAvailable
        ? (payload.totals.previous?.approvalRatePercent ?? "")
        : "unavailable",
      payload.comparisonAvailable
        ? (payload.totals.comparison?.total.delta ?? "")
        : "unavailable",
      payload.comparisonAvailable
        ? (payload.totals.comparison?.total.baselineStatus ?? "UNAVAILABLE")
        : "UNAVAILABLE",
      payload.comparisonAvailable
        ? (payload.totals.comparison?.total.percentChange ?? "")
        : "unavailable",
      completeness,
      `generatedAt=${generatedAt}; role=${role}; unit=CONTENT_ITEM; status_semantics=CURRENT_WORKFLOW_STATUS; approval_denominator=total-ARCHIVED; groups=${payload.dataQuality.returnedGroupCount}/${payload.dataQuality.totalGroupCount}; omitted_groups=${payload.dataQuality.omittedGroupCount}; excluded_foreign_or_missing_campaign=${payload.dataQuality.foreignOrMissingCampaignExcluded}; external_analytics_available=false`,
    ]),
  );
  rows.push(
    formatCsvRow([
      "definition",
      "UNIT_AND_SEMANTICS",
      "",
      "",
      currentPeriod,
      previousPeriod,
      campaignScope,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      completeness,
      `${CONTENT_OUTCOME_DEFINITION.summary} ${CONTENT_OUTCOME_DEFINITION.unknownHandling} ${CONTENT_OUTCOME_DEFINITION.externalMetricsNotice}`,
    ]),
  );

  for (const group of payload.groups) {
    rows.push(
      formatCsvRow([
        "group",
        group.platformLabel,
        group.formatLabel,
        payload.comparisonAvailable ? group.presence : "COMPARISON_UNAVAILABLE",
        currentPeriod,
        previousPeriod,
        campaignScope,
        group.current.total,
        group.current.activeDenominator,
        group.current.byStatus.DRAFT,
        group.current.byStatus.REVIEW,
        group.current.byStatus.APPROVED,
        group.current.byStatus.ARCHIVED,
        group.current.approvalRatePercent ?? "",
        payload.comparisonAvailable
          ? (group.previous?.total ?? "")
          : "unavailable",
        payload.comparisonAvailable
          ? (group.previous?.byStatus.APPROVED ?? "")
          : "unavailable",
        payload.comparisonAvailable
          ? (group.previous?.approvalRatePercent ?? "")
          : "unavailable",
        payload.comparisonAvailable
          ? (group.comparison?.total.delta ?? "")
          : "unavailable",
        payload.comparisonAvailable
          ? (group.comparison?.total.baselineStatus ?? "UNAVAILABLE")
          : "UNAVAILABLE",
        payload.comparisonAvailable
          ? (group.comparison?.total.percentChange ?? "")
          : "unavailable",
        completeness,
        `unknownPlatform=${group.isUnknownPlatform}; unknownFormat=${group.isUnknownFormat}; current_status_of_created_items=true`,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function buildContentOutcomesExportJson(input: {
  payload: ContentOutcomesResponse;
  generatedAt: string;
  role: string;
}) {
  const { payload, generatedAt, role } = input;
  const forbidden = findForbiddenContentOutcomeFields(payload);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing content outcomes JSON export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }
  const completeness = payload.dataQuality.groupsTruncated
    ? "PARTIAL_GROUPS"
    : "COMPLETE_ALL_GROUPS";
  return {
    schemaVersion: 1,
    report: "content_outcomes_by_platform_and_format",
    readOnly: true as const,
    externalAnalyticsAvailable: false as const,
    generatedAt,
    role,
    completeness,
    definition: payload.definition,
    window: payload.window,
    previousWindow: payload.previousWindow,
    comparisonAvailable: payload.comparisonAvailable,
    campaignScope: payload.filters.campaignName
      ? payload.filters.campaignName
      : payload.filters.campaignId
        ? "selected-campaign"
        : "all-campaigns",
    totals: payload.totals,
    groups: payload.groups.map((g) => ({
      platform: g.platformLabel,
      format: g.formatLabel,
      isUnknownPlatform: g.isUnknownPlatform,
      isUnknownFormat: g.isUnknownFormat,
      presence: g.presence,
      current: g.current,
      previous: g.previous,
      comparison: g.comparison,
    })),
    dataQuality: payload.dataQuality,
    reconciliation: payload.reconciliation,
    provenance: payload.provenance,
  };
}
