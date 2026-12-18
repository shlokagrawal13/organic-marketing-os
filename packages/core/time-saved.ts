import { z } from "zod";
import { ANALYTICS_ROLES, formatCsvRow, toUtcDateKey } from "./analytics";

export const TIME_SAVED_ROLES = ANALYTICS_ROLES;
export const TIME_SAVED_BENCHMARK_VERSION = "2026-12-18.v1";
export const DEFAULT_TIME_SAVED_DAYS = 30;
export const MAX_TIME_SAVED_DAYS = 366;
export const DEFAULT_TIME_SAVED_TAKE = 10;
export const MAX_TIME_SAVED_TAKE = 50;
export const MAX_TIME_SAVED_EXPORT_TAKE = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_RECORD_OS_DURATION_MS = 24 * 60 * 60 * 1000;

export const TIME_SAVED_METHODOLOGY_NOTICE =
  "Estimated manual minutes use versioned product benchmark assumptions minus recorded server execution durations (completedAt minus startedAt). Net saved minutes aggregate comparable records with measured durations (signed net computed before flooring at 0m); items missing start or completion timestamps are excluded from net savings and reported separately under timing coverage. External time-motion tracking is not claimed.";

export type TimeSavedAutomationCategory =
  "AI_WRITING" | "MEDIA_GENERATION" | "VIDEO_RENDER" | "PUBLISHING_AUTOMATION";

export type TimeSavedEventKind =
  | "ai_strategy"
  | "ai_content"
  | "ai_scene"
  | "media_image"
  | "media_voice"
  | "media_video"
  | "video_render"
  | "scheduled_publish";

export type TimeSavedBenchmarkDefinition = {
  kind: TimeSavedEventKind;
  category: TimeSavedAutomationCategory;
  categoryLabel: string;
  label: string;
  sourceTable: string;
  baseManualMinutes: number;
  perSceneManualMinutes?: number;
  perReusedSceneBonusMinutes?: number;
  assumption: string;
};

export const TIME_SAVED_BENCHMARKS: Record<
  TimeSavedEventKind,
  TimeSavedBenchmarkDefinition
> = {
  ai_strategy: {
    kind: "ai_strategy",
    category: "AI_WRITING",
    categoryLabel: "AI Strategy & Copy",
    label: "Marketing strategy generation",
    sourceTable: "AIJob (task=strategy, SUCCEEDED)",
    baseManualMinutes: 120,
    assumption:
      "Assumes 120 manual minutes for research synthesis, positioning, and strategic brief preparation per completed strategy run.",
  },
  ai_content: {
    kind: "ai_content",
    category: "AI_WRITING",
    categoryLabel: "AI Strategy & Copy",
    label: "Content draft & script generation",
    sourceTable: "AIJob (task=content, SUCCEEDED)",
    baseManualMinutes: 90,
    assumption:
      "Assumes 90 manual minutes for hooks, copy, calls to action, and structured storyboard drafting per completed script run.",
  },
  ai_scene: {
    kind: "ai_scene",
    category: "AI_WRITING",
    categoryLabel: "AI Strategy & Copy",
    label: "Targeted scene rewrite",
    sourceTable: "AIJob (task=scene, SUCCEEDED)",
    baseManualMinutes: 20,
    assumption:
      "Assumes 20 manual minutes per completed targeted scene revision and copy rewrite.",
  },
  media_image: {
    kind: "media_image",
    category: "MEDIA_GENERATION",
    categoryLabel: "AI Media Generation",
    label: "AI visual asset generation",
    sourceTable: "MediaGeneration (kind=image, SUCCEEDED)",
    baseManualMinutes: 45,
    assumption:
      "Assumes 45 manual minutes for concept sourcing, cropping, and bespoke visual asset creation per generated image.",
  },
  media_voice: {
    kind: "media_voice",
    category: "MEDIA_GENERATION",
    categoryLabel: "AI Media Generation",
    label: "AI narration / voiceover generation",
    sourceTable: "MediaGeneration (kind=voice, SUCCEEDED)",
    baseManualMinutes: 30,
    assumption:
      "Assumes 30 manual minutes for recording, retakes, and audio cleanup per generated narration track.",
  },
  media_video: {
    kind: "media_video",
    category: "MEDIA_GENERATION",
    categoryLabel: "AI Media Generation",
    label: "AI video clip generation",
    sourceTable: "MediaGeneration (kind=video, SUCCEEDED)",
    baseManualMinutes: 90,
    assumption:
      "Assumes 90 manual minutes for bespoke B-roll production and clip formatting per generated video asset.",
  },
  video_render: {
    kind: "video_render",
    category: "VIDEO_RENDER",
    categoryLabel: "Automated Video Rendering",
    label: "FFmpeg timeline render & scene cache reuse",
    sourceTable: "RenderJob (SUCCEEDED)",
    baseManualMinutes: 35,
    perSceneManualMinutes: 8,
    perReusedSceneBonusMinutes: 5,
    assumption:
      "Assumes 35 base minutes plus 8 minutes per timeline scene (capped 1-50) for manual video editing, subtitles, and export, plus 5 minutes saved per cached reused scene.",
  },
  scheduled_publish: {
    kind: "scheduled_publish",
    category: "PUBLISHING_AUTOMATION",
    categoryLabel: "Scheduled Publishing",
    label: "Automated scheduled publish dispatch",
    sourceTable: "PublicationSchedule (CONFIRMED)",
    baseManualMinutes: 15,
    assumption:
      "Assumes 15 manual minutes for manual asset upload, metadata entry, checklist review, and timed publishing wait.",
  },
};

const isoOffsetDatetime = z.string().datetime({
  offset: true,
  message: "Expected an ISO-8601 datetime with timezone offset.",
});

const boundedInt = (min: number, max: number) =>
  z.coerce.number().int().min(min).max(max);

export const timeSavedQuerySchema = z
  .object({
    days: boundedInt(1, MAX_TIME_SAVED_DAYS).optional(),
    startDate: isoOffsetDatetime.optional(),
    endDate: isoOffsetDatetime.optional(),
    q: z.string().trim().max(100).optional(),
    contentSkip: boundedInt(0, 10000).default(0),
    contentTake: boundedInt(1, MAX_TIME_SAVED_TAKE).default(
      DEFAULT_TIME_SAVED_TAKE,
    ),
    campaignSkip: boundedInt(0, 10000).default(0),
    campaignTake: boundedInt(1, MAX_TIME_SAVED_TAKE).default(
      DEFAULT_TIME_SAVED_TAKE,
    ),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ((val.startDate && !val.endDate) || (!val.startDate && val.endDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide both startDate and endDate when specifying a custom range.",
      });
    }
    if (val.startDate && val.endDate && val.days !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Specify either days or startDate/endDate, not both.",
      });
    }
    if (val.startDate && val.endDate) {
      const s = new Date(val.startDate);
      const e = new Date(val.endDate);
      if (s > e) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "startDate must be before or equal to endDate.",
        });
      }
      const spanDays =
        Math.floor(
          (Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()) -
            Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate())) /
            MS_PER_DAY,
        ) + 1;
      if (spanDays > MAX_TIME_SAVED_DAYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Date range cannot exceed ${MAX_TIME_SAVED_DAYS} days.`,
        });
      }
    }
  });

export const timeSavedExportQuerySchema = z
  .object({
    days: boundedInt(1, MAX_TIME_SAVED_DAYS).optional(),
    startDate: isoOffsetDatetime.optional(),
    endDate: isoOffsetDatetime.optional(),
    q: z.string().trim().max(100).optional(),
    format: z.enum(["csv", "json"]).default("csv"),
    scope: z.enum(["all", "automation", "content", "campaign"]).default("all"),
    contentSkip: boundedInt(0, 10000).default(0),
    contentTake: boundedInt(1, MAX_TIME_SAVED_EXPORT_TAKE).default(50),
    campaignSkip: boundedInt(0, 10000).default(0),
    campaignTake: boundedInt(1, MAX_TIME_SAVED_EXPORT_TAKE).default(50),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ((val.startDate && !val.endDate) || (!val.startDate && val.endDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide both startDate and endDate when specifying a custom range.",
      });
    }
    if (val.startDate && val.endDate && val.days !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Specify either days or startDate/endDate, not both.",
      });
    }
    if (val.startDate && val.endDate) {
      const s = new Date(val.startDate);
      const e = new Date(val.endDate);
      if (s > e) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "startDate must be before or equal to endDate.",
        });
      }
      const spanDays =
        Math.floor(
          (Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate()) -
            Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate())) /
            MS_PER_DAY,
        ) + 1;
      if (spanDays > MAX_TIME_SAVED_DAYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Date range cannot exceed ${MAX_TIME_SAVED_DAYS} days.`,
        });
      }
    }
  });

export type TimeSavedQuery = z.output<typeof timeSavedQuerySchema>;
export type TimeSavedExportQuery = z.output<typeof timeSavedExportQuerySchema>;

export interface ResolvedTimeSavedWindow {
  startAt: Date;
  endAt: Date;
  startDay: string;
  endDay: string;
  dayCount: number;
  previousStartAt: Date;
  previousEndAt: Date;
  previousStartDay: string;
  previousEndDay: string;
  source: "default" | "days" | "custom";
}

export function resolveTimeSavedWindow(
  query: Pick<TimeSavedQuery, "days" | "startDate" | "endDate">,
  now = new Date(),
): ResolvedTimeSavedWindow {
  let startAt: Date;
  let endAt: Date;
  let source: ResolvedTimeSavedWindow["source"] = "default";

  if (query.startDate && query.endDate) {
    const rawStart = new Date(query.startDate);
    const rawEnd = new Date(query.endDate);
    startAt = new Date(
      Date.UTC(
        rawStart.getUTCFullYear(),
        rawStart.getUTCMonth(),
        rawStart.getUTCDate(),
        0,
        0,
        0,
        0,
      ),
    );
    const endDayStart = new Date(
      Date.UTC(
        rawEnd.getUTCFullYear(),
        rawEnd.getUTCMonth(),
        rawEnd.getUTCDate(),
        0,
        0,
        0,
        0,
      ),
    );
    const exclusiveNext = new Date(endDayStart.getTime() + MS_PER_DAY);
    endAt = exclusiveNext > now ? now : exclusiveNext;
    source = "custom";
  } else {
    const days = query.days ?? DEFAULT_TIME_SAVED_DAYS;
    source = query.days !== undefined ? "days" : "default";
    const todayStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        0,
        0,
        0,
        0,
      ),
    );
    startAt = new Date(todayStart.getTime() - (days - 1) * MS_PER_DAY);
    endAt = now;
  }

  const startDay = toUtcDateKey(startAt);
  const inclusiveEndRef =
    endAt.getTime() > startAt.getTime()
      ? new Date(endAt.getTime() - 1)
      : startAt;
  const endDay = toUtcDateKey(inclusiveEndRef);
  const startMidnight = Date.parse(`${startDay}T00:00:00.000Z`);
  const endMidnight = Date.parse(`${endDay}T00:00:00.000Z`);
  const dayCount = Math.max(
    1,
    Math.floor((endMidnight - startMidnight) / MS_PER_DAY) + 1,
  );
  const previousEndAt = startAt;
  const previousStartAt = new Date(startAt.getTime() - dayCount * MS_PER_DAY);
  const previousStartDay = toUtcDateKey(previousStartAt);
  const previousEndDay = toUtcDateKey(new Date(previousEndAt.getTime() - 1));

  return {
    startAt,
    endAt,
    startDay,
    endDay,
    dayCount,
    previousStartAt,
    previousEndAt,
    previousStartDay,
    previousEndDay,
    source,
  };
}

export function roundMinutes(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function computeMeasuredOsMinutes(
  startedAt: Date | null | undefined,
  completedAt: Date | null | undefined,
): number | null {
  if (!startedAt || !completedAt) return null;
  const deltaMs = completedAt.getTime() - startedAt.getTime();
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return null;
  const clampedMs = Math.min(deltaMs, MAX_RECORD_OS_DURATION_MS);
  return roundMinutes(clampedMs / 60000);
}

export function computeManualMinutesForRender(
  totalScenes: number,
  reusedScenes: number,
): number {
  const def = TIME_SAVED_BENCHMARKS.video_render;
  const safeScenes = Math.max(1, Math.min(50, Math.trunc(totalScenes || 1)));
  const safeReused = Math.max(
    0,
    Math.min(safeScenes, Math.trunc(reusedScenes || 0)),
  );
  return (
    def.baseManualMinutes +
    safeScenes * (def.perSceneManualMinutes ?? 0) +
    safeReused * (def.perReusedSceneBonusMinutes ?? 0)
  );
}

export interface TimeSavedTotals {
  estimatedManualMinutes: number;
  measuredEstimatedManualMinutes: number;
  unmeasuredEstimatedManualMinutes: number;
  measuredOsMinutes: number;
  signedMeasuredNetMinutes: number;
  netTimeSavedMinutes: number;
  positiveOnlySavedMinutes: number;
  itemCount: number;
  measuredTimingItems: number;
  missingTimingItems: number;
  timingCoveragePercent: number;
  incompleteTiming: boolean;
  reusedSceneCount: number;
}

export interface TimeSavedReportCoverage {
  complete: boolean;
  truncatedSources: string[];
  metadataTruncated: boolean;
  disclosure: string | null;
}

export interface TimeSavedComparison {
  currentMinutes: number;
  previousMinutes: number;
  deltaMinutes: number;
  deltaPercent: number | null;
  direction: "NO_BASELINE" | "UP" | "DOWN" | "FLAT";
  incompleteCoverage?: boolean;
}

export function compareTimeSavedMinutes(
  currentMinutes: number,
  previousMinutes: number,
): TimeSavedComparison {
  const cur = roundMinutes(currentMinutes);
  const prev = roundMinutes(previousMinutes);
  const deltaMinutes = roundMinutes(cur - prev);
  if (prev <= 0) {
    return {
      currentMinutes: cur,
      previousMinutes: prev,
      deltaMinutes,
      deltaPercent: null,
      direction: "NO_BASELINE",
    };
  }
  const deltaPercent = roundMinutes((deltaMinutes / prev) * 100);
  const direction =
    deltaMinutes > 0 ? "UP" : deltaMinutes < 0 ? "DOWN" : "FLAT";
  return {
    currentMinutes: cur,
    previousMinutes: prev,
    deltaMinutes,
    deltaPercent,
    direction,
  };
}

export interface RawTimeSavedEvent {
  kind: TimeSavedEventKind;
  occurredAt: Date;
  estimatedManualMinutes: number;
  measuredOsMinutes: number | null;
  reusedScenes?: number;
  contentId?: string | null;
  campaignId?: string | null;
}

export interface TimeSavedContentMetadata {
  id: string;
  title: string;
  platform: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  archivedAt: Date | null;
}

export interface TimeSavedCampaignMetadata {
  id: string;
  name: string;
  goal: string;
}

export interface TimeSavedAutomationRow extends TimeSavedTotals {
  kind: TimeSavedEventKind;
  category: TimeSavedAutomationCategory;
  categoryLabel: string;
  label: string;
  sourceTable: string;
  assumption: string;
  historicalEstimatedManualMinutes: number;
  historicalMeasuredOsMinutes: number;
  historicalNetTimeSavedMinutes: number;
  historicalItemCount: number;
}

export interface TimeSavedContentRow extends TimeSavedTotals {
  contentId: string;
  title: string;
  platform: string;
  status: string;
  campaignId: string | null;
  campaignName: string | null;
  archived: boolean;
}

export interface TimeSavedCampaignRow extends TimeSavedTotals {
  campaignId: string;
  name: string;
  goal: string;
  contentItemsWithActivity: number;
}

export interface TimeSavedReport {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  timezone: string;
  benchmarkVersion: string;
  methodologyNotice: string;
  generatedAt: string;
  coverage: TimeSavedReportCoverage;
  window: {
    startDay: string;
    endDay: string;
    dayCount: number;
    previousStartDay: string;
    previousEndDay: string;
    source: ResolvedTimeSavedWindow["source"];
  };
  summary: {
    current: TimeSavedTotals;
    previousPeriod: TimeSavedTotals;
    comparison: TimeSavedComparison;
    historical: TimeSavedTotals;
  };
  byAutomation: TimeSavedAutomationRow[];
  byContent: {
    items: TimeSavedContentRow[];
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
    unassignedCurrent: TimeSavedTotals;
  };
  byCampaign: {
    items: TimeSavedCampaignRow[];
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
    unassignedCurrent: TimeSavedTotals;
  };
  benchmarks: TimeSavedBenchmarkDefinition[];
}

export function emptyTimeSavedTotals(): TimeSavedTotals {
  return {
    estimatedManualMinutes: 0,
    measuredEstimatedManualMinutes: 0,
    unmeasuredEstimatedManualMinutes: 0,
    measuredOsMinutes: 0,
    signedMeasuredNetMinutes: 0,
    netTimeSavedMinutes: 0,
    positiveOnlySavedMinutes: 0,
    itemCount: 0,
    measuredTimingItems: 0,
    missingTimingItems: 0,
    timingCoveragePercent: 0,
    incompleteTiming: false,
    reusedSceneCount: 0,
  };
}

function addEventToTotals(target: TimeSavedTotals, event: RawTimeSavedEvent) {
  target.estimatedManualMinutes = roundMinutes(
    target.estimatedManualMinutes + event.estimatedManualMinutes,
  );
  if (event.measuredOsMinutes !== null) {
    target.measuredEstimatedManualMinutes = roundMinutes(
      target.measuredEstimatedManualMinutes + event.estimatedManualMinutes,
    );
    target.measuredOsMinutes = roundMinutes(
      target.measuredOsMinutes + event.measuredOsMinutes,
    );
    const perEventPositive = Math.max(
      0,
      roundMinutes(event.estimatedManualMinutes - event.measuredOsMinutes),
    );
    target.positiveOnlySavedMinutes = roundMinutes(
      target.positiveOnlySavedMinutes + perEventPositive,
    );
    target.measuredTimingItems += 1;
  } else {
    target.unmeasuredEstimatedManualMinutes = roundMinutes(
      target.unmeasuredEstimatedManualMinutes + event.estimatedManualMinutes,
    );
    target.missingTimingItems += 1;
    target.incompleteTiming = true;
  }
  target.signedMeasuredNetMinutes = roundMinutes(
    target.measuredEstimatedManualMinutes - target.measuredOsMinutes,
  );
  target.netTimeSavedMinutes = Math.max(0, target.signedMeasuredNetMinutes);
  target.itemCount += 1;
  target.timingCoveragePercent =
    target.itemCount > 0
      ? Math.round((target.measuredTimingItems / target.itemCount) * 100)
      : 0;
  target.reusedSceneCount += event.reusedScenes ?? 0;
}

export function buildTimeSavedReport(input: {
  organizationId: string;
  organizationName: string;
  timezone: string;
  events: RawTimeSavedEvent[];
  contents: Map<string, TimeSavedContentMetadata>;
  campaigns: Map<string, TimeSavedCampaignMetadata>;
  window: ResolvedTimeSavedWindow;
  pagination: {
    q?: string;
    contentSkip: number;
    contentTake: number;
    campaignSkip: number;
    campaignTake: number;
  };
  coverage?: TimeSavedReportCoverage;
  historicalOverride?: {
    totals: TimeSavedTotals;
    byKind: Map<TimeSavedEventKind, TimeSavedTotals>;
  };
  now?: Date;
}): TimeSavedReport {
  const now = input.now ?? new Date();
  const { window } = input;
  const current = emptyTimeSavedTotals();
  const previousPeriod = emptyTimeSavedTotals();
  const historical = input.historicalOverride
    ? { ...input.historicalOverride.totals }
    : emptyTimeSavedTotals();

  const autoCurrent = new Map<TimeSavedEventKind, TimeSavedTotals>();
  const autoHist = new Map<TimeSavedEventKind, TimeSavedTotals>();
  for (const kind of Object.keys(
    TIME_SAVED_BENCHMARKS,
  ) as TimeSavedEventKind[]) {
    autoCurrent.set(kind, emptyTimeSavedTotals());
    autoHist.set(
      kind,
      input.historicalOverride?.byKind.get(kind) ?? emptyTimeSavedTotals(),
    );
  }

  const contentMap = new Map<string, TimeSavedTotals>();
  const unassignedContent = emptyTimeSavedTotals();
  const campaignMap = new Map<
    string,
    TimeSavedTotals & { contentIds: Set<string> }
  >();
  const unassignedCampaign = emptyTimeSavedTotals();

  for (const event of input.events) {
    const t = event.occurredAt.getTime();
    if (!input.historicalOverride && t <= now.getTime()) {
      addEventToTotals(historical, event);
      addEventToTotals(autoHist.get(event.kind)!, event);
    }

    if (
      t >= window.previousStartAt.getTime() &&
      t < window.previousEndAt.getTime()
    ) {
      addEventToTotals(previousPeriod, event);
    }

    if (t >= window.startAt.getTime() && t < window.endAt.getTime()) {
      addEventToTotals(current, event);
      addEventToTotals(autoCurrent.get(event.kind)!, event);

      const contentMeta = event.contentId
        ? input.contents.get(event.contentId)
        : undefined;
      if (contentMeta) {
        let bucket = contentMap.get(contentMeta.id);
        if (!bucket) {
          bucket = emptyTimeSavedTotals();
          contentMap.set(contentMeta.id, bucket);
        }
        addEventToTotals(bucket, event);
      } else {
        addEventToTotals(unassignedContent, event);
      }

      const resolvedCampaignId =
        contentMeta?.campaignId ?? event.campaignId ?? null;
      const campaignMeta = resolvedCampaignId
        ? input.campaigns.get(resolvedCampaignId)
        : undefined;
      if (campaignMeta) {
        let cBucket = campaignMap.get(campaignMeta.id);
        if (!cBucket) {
          cBucket = {
            ...emptyTimeSavedTotals(),
            contentIds: new Set<string>(),
          };
          campaignMap.set(campaignMeta.id, cBucket);
        }
        addEventToTotals(cBucket, event);
        if (contentMeta) cBucket.contentIds.add(contentMeta.id);
      } else {
        addEventToTotals(unassignedCampaign, event);
      }
    }
  }

  const byAutomation: TimeSavedAutomationRow[] = (
    Object.values(TIME_SAVED_BENCHMARKS) as TimeSavedBenchmarkDefinition[]
  ).map((def) => {
    const cur = autoCurrent.get(def.kind)!;
    const hist = autoHist.get(def.kind)!;
    return {
      kind: def.kind,
      category: def.category,
      categoryLabel: def.categoryLabel,
      label: def.label,
      sourceTable: def.sourceTable,
      assumption: def.assumption,
      ...cur,
      historicalEstimatedManualMinutes: hist.estimatedManualMinutes,
      historicalMeasuredOsMinutes: hist.measuredOsMinutes,
      historicalNetTimeSavedMinutes: hist.netTimeSavedMinutes,
      historicalItemCount: hist.itemCount,
    };
  });

  const qLower = input.pagination.q?.trim().toLowerCase() || "";

  const allContentRows: TimeSavedContentRow[] = [];
  for (const [contentId, totals] of contentMap.entries()) {
    const meta = input.contents.get(contentId)!;
    const haystack =
      `${meta.title} ${meta.platform} ${meta.campaignName ?? ""}`.toLowerCase();
    if (qLower && !haystack.includes(qLower)) continue;
    allContentRows.push({
      contentId,
      title: meta.title,
      platform: meta.platform,
      status: meta.status,
      campaignId: meta.campaignId,
      campaignName: meta.campaignName,
      archived: meta.archivedAt !== null,
      ...totals,
    });
  }
  allContentRows.sort(
    (a, b) =>
      b.netTimeSavedMinutes - a.netTimeSavedMinutes ||
      b.estimatedManualMinutes - a.estimatedManualMinutes ||
      a.contentId.localeCompare(b.contentId),
  );

  const pagedContent = allContentRows.slice(
    input.pagination.contentSkip,
    input.pagination.contentSkip + input.pagination.contentTake,
  );

  const allCampaignRows: TimeSavedCampaignRow[] = [];
  for (const [campaignId, totals] of campaignMap.entries()) {
    const meta = input.campaigns.get(campaignId)!;
    const haystack = `${meta.name} ${meta.goal}`.toLowerCase();
    if (qLower && !haystack.includes(qLower)) continue;
    const { contentIds, ...pureTotals } = totals;
    allCampaignRows.push({
      campaignId,
      name: meta.name,
      goal: meta.goal,
      contentItemsWithActivity: contentIds.size,
      ...pureTotals,
    });
  }
  allCampaignRows.sort(
    (a, b) =>
      b.netTimeSavedMinutes - a.netTimeSavedMinutes ||
      b.estimatedManualMinutes - a.estimatedManualMinutes ||
      a.campaignId.localeCompare(b.campaignId),
  );

  const pagedCampaigns = allCampaignRows.slice(
    input.pagination.campaignSkip,
    input.pagination.campaignSkip + input.pagination.campaignTake,
  );

  const coverage: TimeSavedReportCoverage = input.coverage ?? {
    complete: true,
    truncatedSources: [],
    metadataTruncated: false,
    disclosure: null,
  };

  return {
    readOnly: true,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    timezone: input.timezone,
    benchmarkVersion: TIME_SAVED_BENCHMARK_VERSION,
    methodologyNotice: TIME_SAVED_METHODOLOGY_NOTICE,
    generatedAt: now.toISOString(),
    coverage,
    window: {
      startDay: window.startDay,
      endDay: window.endDay,
      dayCount: window.dayCount,
      previousStartDay: window.previousStartDay,
      previousEndDay: window.previousEndDay,
      source: window.source,
    },
    summary: {
      current,
      previousPeriod,
      comparison: {
        ...compareTimeSavedMinutes(
          current.netTimeSavedMinutes,
          previousPeriod.netTimeSavedMinutes,
        ),
        incompleteCoverage: !coverage.complete,
      },
      historical,
    },
    byAutomation,
    byContent: {
      items: pagedContent,
      totalCount: allContentRows.length,
      skip: input.pagination.contentSkip,
      take: input.pagination.contentTake,
      hasMore:
        input.pagination.contentSkip + pagedContent.length <
        allContentRows.length,
      truncated:
        allContentRows.length >
        input.pagination.contentSkip + pagedContent.length,
      unassignedCurrent: unassignedContent,
    },
    byCampaign: {
      items: pagedCampaigns,
      totalCount: allCampaignRows.length,
      skip: input.pagination.campaignSkip,
      take: input.pagination.campaignTake,
      hasMore:
        input.pagination.campaignSkip + pagedCampaigns.length <
        allCampaignRows.length,
      truncated:
        allCampaignRows.length >
        input.pagination.campaignSkip + pagedCampaigns.length,
      unassignedCurrent: unassignedCampaign,
    },
    benchmarks: Object.values(TIME_SAVED_BENCHMARKS),
  };
}

const FORBIDDEN_VALUE_EXPORT_KEYS = new Set([
  "prompt",
  "providerrequestid",
  "runtoken",
  "passwordhash",
  "tokenhash",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "objectkey",
  "webhooksecret",
]);

export function findForbiddenTimeSavedFields(
  value: unknown,
  path = "",
): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, idx) =>
      findForbiddenTimeSavedFields(entry, `${path}[${idx}]`),
    );
  }
  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (FORBIDDEN_VALUE_EXPORT_KEYS.has(key.toLowerCase())) {
      hits.push(nextPath);
    }
    if (child && typeof child === "object") {
      hits.push(...findForbiddenTimeSavedFields(child, nextPath));
    }
  }
  return hits;
}

export const TIME_SAVED_CSV_HEADERS = [
  "section",
  "scope_type",
  "record_id",
  "title_or_label",
  "window_utc",
  "category_or_platform",
  "status_or_completeness",
  "item_count",
  "estimated_manual_minutes",
  "measured_manual_minutes",
  "measured_os_minutes",
  "signed_net_minutes",
  "net_time_saved_minutes",
  "missing_timing_items",
  "timing_coverage_pct",
  "notes",
] as const;

export function serializeTimeSavedCsvReport(
  report: TimeSavedReport,
  scope: TimeSavedExportQuery["scope"] = "all",
): string {
  const forbidden = findForbiddenTimeSavedFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing CSV export containing forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const windowLabel = `${report.window.startDay} to ${report.window.endDay}`;
  const rows: string[] = [formatCsvRow([...TIME_SAVED_CSV_HEADERS])];

  rows.push(
    formatCsvRow([
      "metadata",
      "report_info",
      report.organizationId,
      report.organizationName,
      windowLabel,
      report.timezone,
      `generated=${report.generatedAt}; benchmark=${report.benchmarkVersion}; source_coverage=${report.coverage.complete ? "COMPLETE" : "PARTIAL"}`,
      report.summary.current.itemCount,
      report.summary.current.estimatedManualMinutes,
      report.summary.current.measuredEstimatedManualMinutes,
      report.summary.current.measuredOsMinutes,
      report.summary.current.signedMeasuredNetMinutes,
      report.summary.current.netTimeSavedMinutes,
      report.summary.current.missingTimingItems,
      report.summary.current.timingCoveragePercent,
      report.coverage.disclosure
        ? `${report.methodologyNotice} Coverage note: ${report.coverage.disclosure}`
        : report.methodologyNotice,
    ]),
  );

  rows.push(
    formatCsvRow([
      "metadata",
      "completeness",
      report.benchmarkVersion,
      `scope=${scope}`,
      windowLabel,
      report.window.source,
      `content=${report.byContent.items.length}/${report.byContent.totalCount} (truncated=${report.byContent.truncated}); campaigns=${report.byCampaign.items.length}/${report.byCampaign.totalCount} (truncated=${report.byCampaign.truncated}); truncated_sources=${report.coverage.truncatedSources.join("|") || "none"}; metadata_truncated=${report.coverage.metadataTruncated}`,
      report.summary.historical.itemCount,
      report.summary.historical.estimatedManualMinutes,
      report.summary.historical.measuredEstimatedManualMinutes,
      report.summary.historical.measuredOsMinutes,
      report.summary.historical.signedMeasuredNetMinutes,
      report.summary.historical.netTimeSavedMinutes,
      report.summary.historical.missingTimingItems,
      report.summary.historical.timingCoveragePercent,
      `prior_window=${report.window.previousStartDay}..${report.window.previousEndDay}; delta_min=${report.summary.comparison.deltaMinutes}; delta_pct=${report.summary.comparison.deltaPercent ?? "NO_BASELINE"}; incomplete_coverage=${!report.coverage.complete}`,
    ]),
  );

  rows.push(
    formatCsvRow([
      "summary",
      "current_window",
      "workspace",
      "Current period time saved",
      windowLabel,
      "all_automations",
      `${report.summary.current.incompleteTiming ? "PARTIAL_TIMESTAMPS" : "COMPLETE"}${report.coverage.complete ? "" : "|PARTIAL_SOURCE_COVERAGE"}`,
      report.summary.current.itemCount,
      report.summary.current.estimatedManualMinutes,
      report.summary.current.measuredEstimatedManualMinutes,
      report.summary.current.measuredOsMinutes,
      report.summary.current.signedMeasuredNetMinutes,
      report.summary.current.netTimeSavedMinutes,
      report.summary.current.missingTimingItems,
      report.summary.current.timingCoveragePercent,
      `reused_scenes=${report.summary.current.reusedSceneCount}; positive_only_min=${report.summary.current.positiveOnlySavedMinutes}`,
    ]),
  );

  rows.push(
    formatCsvRow([
      "summary",
      "historical_all_time",
      "workspace",
      "Historical all-time time saved",
      `up_to_${report.window.endDay}`,
      "all_automations",
      report.summary.historical.incompleteTiming
        ? "PARTIAL_TIMESTAMPS"
        : "COMPLETE",
      report.summary.historical.itemCount,
      report.summary.historical.estimatedManualMinutes,
      report.summary.historical.measuredEstimatedManualMinutes,
      report.summary.historical.measuredOsMinutes,
      report.summary.historical.signedMeasuredNetMinutes,
      report.summary.historical.netTimeSavedMinutes,
      report.summary.historical.missingTimingItems,
      report.summary.historical.timingCoveragePercent,
      `reused_scenes=${report.summary.historical.reusedSceneCount}; positive_only_min=${report.summary.historical.positiveOnlySavedMinutes}`,
    ]),
  );

  if (scope === "all" || scope === "automation") {
    for (const row of report.byAutomation) {
      rows.push(
        formatCsvRow([
          "by_automation",
          row.kind,
          row.category,
          row.label,
          windowLabel,
          row.categoryLabel,
          row.incompleteTiming ? "PARTIAL_TIMESTAMPS" : "COMPLETE",
          row.itemCount,
          row.estimatedManualMinutes,
          row.measuredEstimatedManualMinutes,
          row.measuredOsMinutes,
          row.signedMeasuredNetMinutes,
          row.netTimeSavedMinutes,
          row.missingTimingItems,
          row.timingCoveragePercent,
          `historical_saved_min=${row.historicalNetTimeSavedMinutes}; ${row.assumption}`,
        ]),
      );
    }
  }

  if (scope === "all" || scope === "content") {
    for (const row of report.byContent.items) {
      rows.push(
        formatCsvRow([
          "by_content",
          "content_item",
          row.contentId,
          row.title,
          windowLabel,
          row.platform,
          `${row.status}${row.archived ? " (ARCHIVED)" : ""}`,
          row.itemCount,
          row.estimatedManualMinutes,
          row.measuredEstimatedManualMinutes,
          row.measuredOsMinutes,
          row.signedMeasuredNetMinutes,
          row.netTimeSavedMinutes,
          row.missingTimingItems,
          row.timingCoveragePercent,
          row.campaignName ? `campaign=${row.campaignName}` : "no_campaign",
        ]),
      );
    }
    if (report.byContent.unassignedCurrent.itemCount > 0) {
      const u = report.byContent.unassignedCurrent;
      rows.push(
        formatCsvRow([
          "by_content",
          "unassigned",
          "workspace_level",
          "Workspace-level or unlinked deliverables",
          windowLabel,
          "ALL",
          u.incompleteTiming ? "PARTIAL_TIMESTAMPS" : "COMPLETE",
          u.itemCount,
          u.estimatedManualMinutes,
          u.measuredEstimatedManualMinutes,
          u.measuredOsMinutes,
          u.signedMeasuredNetMinutes,
          u.netTimeSavedMinutes,
          u.missingTimingItems,
          u.timingCoveragePercent,
          "Includes strategy runs and jobs without a content item link",
        ]),
      );
    }
  }

  if (scope === "all" || scope === "campaign") {
    for (const row of report.byCampaign.items) {
      rows.push(
        formatCsvRow([
          "by_campaign",
          "campaign",
          row.campaignId,
          row.name,
          windowLabel,
          "campaign",
          `content_items=${row.contentItemsWithActivity}`,
          row.itemCount,
          row.estimatedManualMinutes,
          row.measuredEstimatedManualMinutes,
          row.measuredOsMinutes,
          row.signedMeasuredNetMinutes,
          row.netTimeSavedMinutes,
          row.missingTimingItems,
          row.timingCoveragePercent,
          row.goal,
        ]),
      );
    }
    if (report.byCampaign.unassignedCurrent.itemCount > 0) {
      const u = report.byCampaign.unassignedCurrent;
      rows.push(
        formatCsvRow([
          "by_campaign",
          "unassigned",
          "no_campaign",
          "Deliverables outside a campaign",
          windowLabel,
          "unassigned",
          u.incompleteTiming ? "PARTIAL_TIMESTAMPS" : "COMPLETE",
          u.itemCount,
          u.estimatedManualMinutes,
          u.measuredEstimatedManualMinutes,
          u.measuredOsMinutes,
          u.signedMeasuredNetMinutes,
          u.netTimeSavedMinutes,
          u.missingTimingItems,
          u.timingCoveragePercent,
          "Includes content not assigned to a campaign and workspace strategy runs",
        ]),
      );
    }
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
