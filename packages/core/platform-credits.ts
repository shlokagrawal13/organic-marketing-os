import { z } from "zod";
import { SENSITIVE_PLATFORM_OVERVIEW_FIELDS } from "./platform-admin";

export const DEFAULT_PLATFORM_CREDITS_TAKE = 25;
export const MAX_PLATFORM_CREDITS_TAKE = 100;
export const MAX_PLATFORM_CREDIT_DETAIL_ENTRIES = 50;
export const MAX_PLATFORM_CREDIT_DETAIL_AUDITS = 20;

export const PLATFORM_CREDIT_RESERVATION_STATES = [
  "RESERVED",
  "REVIEW",
  "SETTLED",
  "RELEASED",
] as const;

export const PLATFORM_CREDIT_ENTRY_KINDS = [
  "GRANT",
  "ADJUSTMENT",
  "RESERVE",
  "CONSUME",
  "RELEASE",
] as const;

export const PLATFORM_CREDIT_RESERVATION_SOURCES = [
  "ai",
  "media",
  "other",
] as const;

export const PLATFORM_CREDIT_ENTRY_SOURCES = [
  "ai",
  "media",
  "admin",
  "billing",
  "other",
] as const;

export type PlatformCreditReservationState =
  (typeof PLATFORM_CREDIT_RESERVATION_STATES)[number];
export type PlatformCreditEntryKind =
  (typeof PLATFORM_CREDIT_ENTRY_KINDS)[number];
export type PlatformCreditReservationSource =
  (typeof PLATFORM_CREDIT_RESERVATION_SOURCES)[number];
export type PlatformCreditEntrySource =
  (typeof PLATFORM_CREDIT_ENTRY_SOURCES)[number];

export type PlatformCreditResolveBlockedReason =
  | "RESERVED_STATE"
  | "ALREADY_RESOLVED"
  | "LINKED_JOB_ACTIVE"
  | "LINKED_MEDIA_ACTIVE";

const ACTIVE_MEDIA_STATES = new Set([
  "QUEUED",
  "SUBMITTING",
  "PENDING",
  "OUTPUT_READY",
]);

/** Strict forbidden keys that must never appear in serialized platform credit responses. */
export const SENSITIVE_PLATFORM_CREDIT_FIELDS = new Set<string>([
  ...SENSITIVE_PLATFORM_OVERVIEW_FIELDS,
  "reference",
  "reason",
  "operationKey",
  "requestHash",
  "error",
  "input",
  "output",
  "request",
  "configuration",
  "providerJobId",
  "providerRequestId",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "objectKey",
  "routingMetadata",
  "payloadHash",
  "policySnapshot",
  "uploadSessionCiphertext",
]);

const optionalBooleanFlagSchema = z.preprocess(
  (value) => (value === undefined ? undefined : value),
  z.union([
    z.undefined(),
    z.boolean(),
    z.enum(["true", "false"]).transform((value) => value === "true"),
  ]),
);

const isoDatetimeOptional = z
  .string()
  .datetime({
    offset: true,
    message: "Expected an ISO-8601 datetime with timezone offset.",
  })
  .optional();

const takeQuerySchema = z
  .preprocess(
    (value) => (value === undefined ? undefined : value),
    z.union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "take must be a positive integer.")
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1).max(MAX_PLATFORM_CREDITS_TAKE)),
      z.number().int().min(1).max(MAX_PLATFORM_CREDITS_TAKE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_PLATFORM_CREDITS_TAKE);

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

export const platformCreditReservationsQuerySchema = z
  .object({
    organizationId: z.string().uuid().optional(),
    state: z.enum(PLATFORM_CREDIT_RESERVATION_STATES).optional(),
    onlyResolvable: optionalBooleanFlagSchema,
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    validateDateOrder(value, ctx);
    if (
      value.onlyResolvable === true &&
      value.state !== undefined &&
      value.state !== "REVIEW"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["onlyResolvable"],
        message:
          'onlyResolvable filtering can only be combined with state "REVIEW" or omitted state.',
      });
    }
  });

export const platformCreditEntriesQuerySchema = z
  .object({
    organizationId: z.string().uuid().optional(),
    kind: z.enum(PLATFORM_CREDIT_ENTRY_KINDS).optional(),
    source: z.enum(PLATFORM_CREDIT_ENTRY_SOURCES).optional(),
    startDate: isoDatetimeOptional,
    endDate: isoDatetimeOptional,
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
  })
  .strict()
  .superRefine(validateDateOrder);

export type PlatformCreditReservationsQuery = z.output<
  typeof platformCreditReservationsQuerySchema
>;
export type PlatformCreditEntriesQuery = z.output<
  typeof platformCreditEntriesQuerySchema
>;

export function parsePlatformCreditReservationsQuery(
  raw: unknown,
): PlatformCreditReservationsQuery {
  return platformCreditReservationsQuerySchema.parse(raw ?? {});
}

export function parsePlatformCreditEntriesQuery(
  raw: unknown,
): PlatformCreditEntriesQuery {
  return platformCreditEntriesQuerySchema.parse(raw ?? {});
}

export function buildCreditCreatedAtFilter(query: {
  startDate?: string;
  endDate?: string;
}): { gte?: Date; lte?: Date } | undefined {
  if (!query.startDate && !query.endDate) return undefined;
  return {
    ...(query.startDate ? { gte: new Date(query.startDate) } : {}),
    ...(query.endDate ? { lte: new Date(query.endDate) } : {}),
  };
}

export function roundCreditUsd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function classifyCreditReservationSource(
  reference: string,
): PlatformCreditReservationSource {
  if (reference.startsWith("ai:")) return "ai";
  if (reference.startsWith("media:")) return "media";
  return "other";
}

export function classifyCreditEntrySource(
  operationKey: string,
  reference: string,
): PlatformCreditEntrySource {
  if (operationKey.startsWith("admin:")) return "admin";
  if (operationKey.startsWith("billing:")) return "billing";
  if (reference.startsWith("ai:")) return "ai";
  if (reference.startsWith("media:")) return "media";
  return "other";
}

export function evaluateCreditReservationResolution(params: {
  state: string;
  jobStatus?: string | null;
  mediaState?: string | null;
}): {
  resolvable: boolean;
  blockedReason: PlatformCreditResolveBlockedReason | null;
} {
  if (params.state === "RESERVED") {
    return { resolvable: false, blockedReason: "RESERVED_STATE" };
  }
  if (params.state === "SETTLED" || params.state === "RELEASED") {
    return { resolvable: false, blockedReason: "ALREADY_RESOLVED" };
  }
  if (params.jobStatus === "QUEUED" || params.jobStatus === "RUNNING") {
    return { resolvable: false, blockedReason: "LINKED_JOB_ACTIVE" };
  }
  if (ACTIVE_MEDIA_STATES.has(params.mediaState ?? "")) {
    return { resolvable: false, blockedReason: "LINKED_MEDIA_ACTIVE" };
  }
  return { resolvable: true, blockedReason: null };
}

export function findForbiddenPlatformCreditFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(
        ...findForbiddenPlatformCreditFields(item, `${path}[${index}]`),
      );
    });
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = `${path}.${key}`;
      if (SENSITIVE_PLATFORM_CREDIT_FIELDS.has(key)) {
        hits.push(nextPath);
      }
      hits.push(...findForbiddenPlatformCreditFields(nested, nextPath));
    }
  }
  return hits;
}
