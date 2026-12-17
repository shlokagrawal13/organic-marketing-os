import { z } from "zod";

export const DEFAULT_CONTENT_CALENDAR_WINDOW_DAYS = 30;
export const MAX_CONTENT_CALENDAR_WINDOW_DAYS = 93;
export const DEFAULT_CONTENT_CALENDAR_TAKE = 25;
export const MAX_CONTENT_CALENDAR_TAKE = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const CONTENT_CALENDAR_STATUSES = [
  "DRAFT",
  "REVIEW",
  "APPROVED",
  "ARCHIVED",
] as const;

export const CONTENT_CALENDAR_FORMATS = [
  "Text",
  "Image",
  "Carousel",
  "Video",
] as const;

export const CONTENT_CALENDAR_APPROVAL_FILTERS = [
  "APPROVED",
  "AWAITING_APPROVAL",
  "APPROVAL_READY",
  "APPROVAL_BLOCKED",
] as const;

export const CONTENT_CALENDAR_READINESS_FILTERS = [
  "PUBLISH_READY",
  "APPROVAL_READY",
  "BLOCKED",
] as const;

export const CONTENT_CALENDAR_PLATFORMS = [
  "Instagram",
  "Facebook",
  "YouTube",
  "LinkedIn",
  "X",
  "Telegram",
  "Pinterest",
  "TikTok",
] as const;

export type ContentCalendarStatus = (typeof CONTENT_CALENDAR_STATUSES)[number];
export type ContentCalendarFormat = (typeof CONTENT_CALENDAR_FORMATS)[number];
export type ContentCalendarApprovalFilter =
  (typeof CONTENT_CALENDAR_APPROVAL_FILTERS)[number];
export type ContentCalendarReadinessFilter =
  (typeof CONTENT_CALENDAR_READINESS_FILTERS)[number];
export type ContentCalendarPlatform =
  (typeof CONTENT_CALENDAR_PLATFORMS)[number];

export type ContentCalendarClaimStatus =
  "NO_CLAIMS" | "COMPLETE" | "REQUIRED_MISSING" | "EXPIRED_OR_INVALID";

export type ContentCalendarBlockingReason =
  | "ARCHIVED_CONTENT"
  | "STRUCTURAL_CHECKS_FAILED"
  | "CLAIM_REVIEW_REQUIRED"
  | "CONTENT_NOT_APPROVED"
  | "NO_PREPARED_PUBLICATION_INTENT"
  | "NO_ACTIVE_SCHEDULE";

export interface ContentCalendarScheduleEvidence {
  contentRevision: number;
  dueAt: string;
  scheduleStatus: string;
  attemptStatus: string | null;
  attemptCompletedAt: string | null;
  matchesWindow: boolean;
  evidenceScope: "CURRENT_REVISION" | "HISTORICAL_REVISION";
}

export type ContentCalendarPublicationEvidenceState =
  | "CONFIRMED"
  | "FAILED_OR_BLOCKED"
  | "NEEDS_REVIEW"
  | "IN_PROGRESS"
  | "SCHEDULED_NOT_DISPATCHED"
  | "NO_CURRENT_EVIDENCE_HISTORICAL_ONLY"
  | "NO_PUBLICATION_EVIDENCE";

export interface ContentCalendarPublicationEvidenceSummary {
  state: ContentCalendarPublicationEvidenceState;
  label: string;
  inferred: false;
}

/** Fields that must never leak into calendar overview responses. */
export const FORBIDDEN_CONTENT_CALENDAR_FIELDS = new Set([
  "hook",
  "body",
  "cta",
  "scenes",
  "snapshot",
  "requestKey",
  "requestHash",
  "uploadSessionCiphertext",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "passwordHash",
  "tokenHash",
  "runToken",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "resolutions",
]);

export const contentCalendarQuerySchema = z
  .object({
    startDate: z.string().datetime({ offset: true }).optional(),
    endDate: z.string().datetime({ offset: true }).optional(),
    campaignId: z.string().uuid().optional(),
    status: z.enum(CONTENT_CALENDAR_STATUSES).optional(),
    platform: z.enum(CONTENT_CALENDAR_PLATFORMS).optional(),
    format: z.enum(CONTENT_CALENDAR_FORMATS).optional(),
    approval: z.enum(CONTENT_CALENDAR_APPROVAL_FILTERS).optional(),
    readiness: z.enum(CONTENT_CALENDAR_READINESS_FILTERS).optional(),
    cursor: z.string().uuid().optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_CONTENT_CALENDAR_TAKE)
      .default(DEFAULT_CONTENT_CALENDAR_TAKE),
  })
  .strict()
  .superRefine((query, ctx) => {
    if (!query.startDate || !query.endDate) return;
    const startMs = Date.parse(query.startDate);
    const endMs = Date.parse(query.endDate);
    if (startMs > endMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "endDate must be on or after startDate.",
      });
      return;
    }
    if (endMs - startMs > MAX_CONTENT_CALENDAR_WINDOW_DAYS * MS_PER_DAY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: `Calendar window cannot exceed ${MAX_CONTENT_CALENDAR_WINDOW_DAYS} days.`,
      });
    }
  });

export type ContentCalendarQuery = z.infer<typeof contentCalendarQuerySchema>;

export function resolveContentCalendarWindow(
  query: Pick<ContentCalendarQuery, "startDate" | "endDate">,
  now = new Date(),
) {
  let startAt: Date;
  let endAt: Date;

  if (query.startDate && query.endDate) {
    startAt = new Date(query.startDate);
    endAt = new Date(query.endDate);
  } else if (query.startDate) {
    startAt = new Date(query.startDate);
    endAt = new Date(
      startAt.getTime() + DEFAULT_CONTENT_CALENDAR_WINDOW_DAYS * MS_PER_DAY,
    );
  } else if (query.endDate) {
    endAt = new Date(query.endDate);
    startAt = new Date(
      endAt.getTime() - DEFAULT_CONTENT_CALENDAR_WINDOW_DAYS * MS_PER_DAY,
    );
  } else {
    startAt = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    endAt = new Date(
      startAt.getTime() + DEFAULT_CONTENT_CALENDAR_WINDOW_DAYS * MS_PER_DAY,
    );
  }

  return {
    startAt,
    endAt,
    startDate: startAt.toISOString(),
    endDate: endAt.toISOString(),
  };
}

export function summarizeContentCalendarReadiness(input: {
  status: ContentCalendarStatus;
  structuralChecksPassed: boolean;
  detectedClaimCount: number;
  claimReviewComplete: boolean;
  hasClaimReviewRow: boolean;
  hasPreparedIntent: boolean;
  activeScheduleCount: number;
  confirmedScheduleCount: number;
}) {
  const claimReviewStatus: ContentCalendarClaimStatus =
    input.detectedClaimCount === 0
      ? "NO_CLAIMS"
      : input.claimReviewComplete
        ? "COMPLETE"
        : input.hasClaimReviewRow
          ? "EXPIRED_OR_INVALID"
          : "REQUIRED_MISSING";

  if (input.status === "ARCHIVED") {
    return {
      claimReviewStatus,
      approvalReady: false,
      publishReady: false,
      blockingReasons: ["ARCHIVED_CONTENT"] as ContentCalendarBlockingReason[],
    };
  }

  const blockingReasons: ContentCalendarBlockingReason[] = [];
  if (!input.structuralChecksPassed) {
    blockingReasons.push("STRUCTURAL_CHECKS_FAILED");
  }
  if (input.detectedClaimCount > 0 && !input.claimReviewComplete) {
    blockingReasons.push("CLAIM_REVIEW_REQUIRED");
  }
  if (input.status !== "APPROVED") {
    blockingReasons.push("CONTENT_NOT_APPROVED");
  }
  if (!input.hasPreparedIntent) {
    blockingReasons.push("NO_PREPARED_PUBLICATION_INTENT");
  }
  if (input.activeScheduleCount === 0 && input.confirmedScheduleCount === 0) {
    blockingReasons.push("NO_ACTIVE_SCHEDULE");
  }

  const approvalReady =
    input.structuralChecksPassed &&
    (input.detectedClaimCount === 0 || input.claimReviewComplete);
  const publishReady = blockingReasons.length === 0;

  return {
    claimReviewStatus,
    approvalReady,
    publishReady,
    blockingReasons,
  };
}

export function matchesContentCalendarFilters(
  item: {
    format: string;
    status: ContentCalendarStatus;
    approvalReady: boolean;
    publishReady: boolean;
  },
  filters: {
    format?: ContentCalendarFormat;
    approval?: ContentCalendarApprovalFilter;
    readiness?: ContentCalendarReadinessFilter;
  },
): boolean {
  if (filters.format && item.format !== filters.format) {
    return false;
  }

  if (filters.approval) {
    switch (filters.approval) {
      case "APPROVED":
        if (item.status !== "APPROVED") return false;
        break;
      case "AWAITING_APPROVAL":
        if (
          item.status === "APPROVED" ||
          item.status === "ARCHIVED" ||
          !item.approvalReady
        ) {
          return false;
        }
        break;
      case "APPROVAL_READY":
        if (!item.approvalReady) return false;
        break;
      case "APPROVAL_BLOCKED":
        if (item.approvalReady) return false;
        break;
    }
  }

  if (filters.readiness) {
    switch (filters.readiness) {
      case "PUBLISH_READY":
        if (!item.publishReady) return false;
        break;
      case "APPROVAL_READY":
        if (!item.approvalReady) return false;
        break;
      case "BLOCKED":
        if (item.publishReady) return false;
        break;
    }
  }

  return true;
}

/**
 * Classifies current-revision publication evidence explicitly from persisted
 * schedule/attempt records without ever inferring "published" or "failed" from
 * absent records, past timestamps, or superseded historical revisions.
 */
export function summarizeCalendarPublicationState(item: {
  revision: number;
  scheduledFor?: string | null;
  scheduleStatus?: string | null;
  currentAttemptStatus?: string | null;
  historicalSchedules?: Array<{ contentRevision: number }>;
}): ContentCalendarPublicationEvidenceSummary {
  const attempt = item.currentAttemptStatus ?? null;
  const schedule = item.scheduleStatus ?? null;

  if (attempt === "CONFIRMED" || schedule === "CONFIRMED") {
    return {
      state: "CONFIRMED",
      label: `Confirmed on Rev ${item.revision}`,
      inferred: false,
    };
  }
  if (
    attempt === "REJECTED" ||
    attempt === "BLOCKED" ||
    schedule === "REJECTED"
  ) {
    return {
      state: "FAILED_OR_BLOCKED",
      label: `Recorded ${attempt ?? schedule} on Rev ${item.revision}`,
      inferred: false,
    };
  }
  if (attempt === "UNKNOWN" || schedule === "NEEDS_REVIEW") {
    return {
      state: "NEEDS_REVIEW",
      label: `Outcome unconfirmed (${attempt ?? schedule}) on Rev ${item.revision} — review required`,
      inferred: false,
    };
  }
  if (
    attempt === "SUBMITTING" ||
    attempt === "RESERVED" ||
    schedule === "CLAIMED"
  ) {
    return {
      state: "IN_PROGRESS",
      label: `Dispatch in progress (${attempt ?? schedule}) on Rev ${item.revision} — outcome not recorded`,
      inferred: false,
    };
  }
  if (schedule === "SCHEDULED" && item.scheduledFor) {
    return {
      state: "SCHEDULED_NOT_DISPATCHED",
      label: `Scheduled on Rev ${item.revision} — outcome not recorded (not inferred)`,
      inferred: false,
    };
  }
  if (item.historicalSchedules && item.historicalSchedules.length > 0) {
    return {
      state: "NO_CURRENT_EVIDENCE_HISTORICAL_ONLY",
      label: `No Rev ${item.revision} schedule or attempt record (historical revisions only — not inferred)`,
      inferred: false,
    };
  }
  return {
    state: "NO_PUBLICATION_EVIDENCE",
    label: `No Rev ${item.revision} schedule or attempt record (outcome not inferred)`,
    inferred: false,
  };
}

/** Walks serialized calendar payloads to verify no draft copy or secret fields leak. */
export function findForbiddenContentCalendarFields(
  value: unknown,
  prefix = "",
): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      findForbiddenContentCalendarFields(entry, `${prefix}[${index}]`),
    );
  }
  if (!value || typeof value !== "object") return [];

  const found: string[] = [];
  for (const [key, nested] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_CONTENT_CALENDAR_FIELDS.has(key)) {
      found.push(path);
      continue;
    }
    found.push(...findForbiddenContentCalendarFields(nested, path));
  }
  return found;
}

export const contentCalendarPlanSchema = z
  .object({
    revision: z.number().int().positive(),
    expectedStatus: z.enum(CONTENT_CALENDAR_STATUSES).optional(),
    plannedAt: z.string().datetime({ offset: true }).nullable().optional(),
    campaignId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.plannedAt === undefined && input.campaignId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide plannedAt or campaignId to update content planning.",
      });
    }
  });

export type ContentCalendarPlanInput = z.infer<
  typeof contentCalendarPlanSchema
>;
