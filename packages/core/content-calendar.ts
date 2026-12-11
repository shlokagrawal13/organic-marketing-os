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
  const publishReady =
    input.status === "APPROVED" &&
    (input.detectedClaimCount === 0 || input.claimReviewComplete) &&
    input.hasPreparedIntent;

  return {
    claimReviewStatus,
    approvalReady,
    publishReady,
    blockingReasons,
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
