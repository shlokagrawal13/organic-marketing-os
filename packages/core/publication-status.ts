import { z } from "zod";

export const publicationIntentStatusSchema = z.enum([
  "PREPARED",
  "INVALIDATED",
  "CANCELED",
]);
export const publicationScheduleStatusSchema = z.enum([
  "SCHEDULED",
  "CLAIMED",
  "CANCELED",
  "NEEDS_REVIEW",
  "CONFIRMED",
  "REJECTED",
]);
export const publicationAttemptStatusSchema = z.enum([
  "RESERVED",
  "SUBMITTING",
  "UNKNOWN",
  "CONFIRMED",
  "REJECTED",
  "BLOCKED",
]);

export type PublicationIntentStatus = z.infer<
  typeof publicationIntentStatusSchema
>;
export type PublicationScheduleStatus = z.infer<
  typeof publicationScheduleStatusSchema
>;
export type PublicationAttemptStatus = z.infer<
  typeof publicationAttemptStatusSchema
>;

const isoDateTimeSchema = z.string().datetime({ offset: true });

export const youtubeScheduleRecordSchema = z
  .object({
    id: z.string().uuid(),
    status: publicationScheduleStatusSchema,
    dueAt: isoDateTimeSchema,
    createdAt: isoDateTimeSchema,
    claimedAt: isoDateTimeSchema.nullable(),
    completedAt: isoDateTimeSchema.nullable(),
  })
  .strict();

export const youtubeAttemptRecordSchema = z
  .object({
    id: z.string().uuid(),
    status: publicationAttemptStatusSchema,
    createdAt: isoDateTimeSchema,
    startedAt: isoDateTimeSchema.nullable(),
    completedAt: isoDateTimeSchema.nullable(),
  })
  .strict();

export const youtubeScheduleSummarySchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("NONE"), record: z.null() }).strict(),
  z.object({ state: z.literal("UNAVAILABLE"), record: z.null() }).strict(),
  z
    .object({
      state: z.literal("RECORDED"),
      record: youtubeScheduleRecordSchema,
    })
    .strict(),
]);

export const youtubeAttemptSummarySchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("NONE"), record: z.null() }).strict(),
  z.object({ state: z.literal("UNAVAILABLE"), record: z.null() }).strict(),
  z
    .object({
      state: z.literal("RECORDED"),
      record: youtubeAttemptRecordSchema,
    })
    .strict(),
]);

export const youtubePublishingStatusSchema = z
  .object({
    intentId: z.string().uuid(),
    organizationId: z.string().uuid(),
    contentId: z.string().uuid(),
    contentRevision: z.number().int().positive(),
    platform: z.literal("YouTube"),
    intentStatus: publicationIntentStatusSchema,
    historicalContentChanged: z.boolean(),
    schedule: youtubeScheduleSummarySchema,
    attempt: youtubeAttemptSummarySchema,
  })
  .strict();

export type YoutubePublishingStatus = z.infer<
  typeof youtubePublishingStatusSchema
>;

export const FORBIDDEN_PUBLICATION_STATUS_KEYS = new Set([
  "requestHash",
  "requestKey",
  "providerPostId",
  "providerRequestId",
  "uploadSessionCiphertext",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "policySnapshot",
  "guidanceFingerprint",
  "outcomeCode",
  "error",
  "rawError",
  "errorMessage",
  "payload",
  "token",
  "secret",
  "url",
  "uploadUrl",
  "mediaSha256",
  "mediaBytes",
  "connectionId",
  "actorId",
  "canCheckStatus",
  "canPublish",
  "canSchedule",
  "canReconcile",
  "snapshot",
  "externalAccountId",
  "accountLabel",
]);

const FORBIDDEN_VALUE_PATTERNS = [
  /https?:\/\//i,
  /Bearer\s+/i,
  /\bya29\./,
  /\bsk-[A-Za-z0-9_-]{8,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
];

export function findForbiddenPublicationStatusFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (typeof value === "string") {
    for (const pattern of FORBIDDEN_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        hits.push(`${path}:pattern`);
        break;
      }
    }
    return hits;
  }
  if (!value || typeof value !== "object") return hits;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(
        ...findForbiddenPublicationStatusFields(item, `${path}[${index}]`),
      );
    });
    return hits;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_PUBLICATION_STATUS_KEYS.has(key)) {
      hits.push(`${path}.${key}`);
      continue;
    }
    hits.push(...findForbiddenPublicationStatusFields(entry, `${path}.${key}`));
  }
  return hits;
}

export type ExpectedYoutubeStatusIdentity = {
  organizationId: string;
  intentId: string;
  contentId: string;
  contentRevision: number;
};

export function parseYoutubePublishingStatus(
  raw: unknown,
  expected: ExpectedYoutubeStatusIdentity,
): { ok: true; data: YoutubePublishingStatus } | { ok: false; reason: string } {
  if (findForbiddenPublicationStatusFields(raw).length > 0) {
    return { ok: false, reason: "forbidden_field" };
  }
  const parsed = youtubePublishingStatusSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: "schema_mismatch" };
  }
  const data = parsed.data;
  if (
    data.organizationId !== expected.organizationId ||
    data.intentId !== expected.intentId ||
    data.contentId !== expected.contentId ||
    data.contentRevision !== expected.contentRevision
  ) {
    return { ok: false, reason: "identity_mismatch" };
  }
  return { ok: true, data };
}

export type StatusPresentation = {
  category: "pending" | "failed" | "unknown" | "confirmed" | "canceled";
  label: string;
  guidance: string;
};

export function describeScheduleStatus(
  status: PublicationScheduleStatus,
): StatusPresentation {
  switch (status) {
    case "SCHEDULED":
      return {
        category: "pending",
        label: "Scheduled (pending)",
        guidance:
          "Queued for the recorded due time; no external upload is confirmed.",
      };
    case "CLAIMED":
      return {
        category: "pending",
        label: "Claimed (in progress)",
        guidance:
          "The scheduled send was claimed internally and may be in progress.",
      };
    case "CANCELED":
      return {
        category: "canceled",
        label: "Canceled",
        guidance: "This schedule was canceled before completion.",
      };
    case "NEEDS_REVIEW":
      return {
        category: "unknown",
        label: "Needs review (uncertain)",
        guidance:
          "Outcome is uncertain or paused for review; it will not retry automatically.",
      };
    case "CONFIRMED":
      return {
        category: "confirmed",
        label: "Confirmed (internal record)",
        guidance:
          "Recorded internally as confirmed. Live YouTube status is not verified here.",
      };
    case "REJECTED":
      return {
        category: "failed",
        label: "Rejected (failed)",
        guidance: "The scheduled upload was recorded as rejected.",
      };
  }
}

export function describeAttemptStatus(
  status: PublicationAttemptStatus,
): StatusPresentation {
  switch (status) {
    case "RESERVED":
      return {
        category: "pending",
        label: "Reserved (pending)",
        guidance: "An internal upload attempt was reserved but not confirmed.",
      };
    case "SUBMITTING":
      return {
        category: "pending",
        label: "Submitting (in progress)",
        guidance:
          "An upload attempt started or may have been interrupted before completion.",
      };
    case "UNKNOWN":
      return {
        category: "unknown",
        label: "Unknown (uncertain outcome)",
        guidance:
          "The video may already exist on YouTube. Do not start another upload attempt without separate review.",
      };
    case "CONFIRMED":
      return {
        category: "confirmed",
        label: "Confirmed (internal record)",
        guidance:
          "Recorded internally as confirmed. Live YouTube playback and reach are not verified here.",
      };
    case "REJECTED":
      return {
        category: "failed",
        label: "Rejected (failed)",
        guidance: "The upload attempt was recorded as rejected.",
      };
    case "BLOCKED":
      return {
        category: "failed",
        label: "Blocked (failed)",
        guidance:
          "The upload attempt was blocked internally before completion.",
      };
  }
}
