import { z } from "zod";
import { JOB_STATUSES, MEDIA_STATES } from "./analytics";
import {
  PLATFORM_CREDIT_ENTRY_KINDS,
  PLATFORM_CREDIT_RESERVATION_SOURCES,
  PLATFORM_CREDIT_RESERVATION_STATES,
} from "./platform-credits";
import { SENSITIVE_PLATFORM_OPS_FIELDS } from "./platform-operations";

export const PLATFORM_SUPPORT_JOB_KINDS = ["renders", "ai", "media"] as const;
export type PlatformSupportJobKind =
  (typeof PLATFORM_SUPPORT_JOB_KINDS)[number];

export const SUPPORT_ASSET_KINDS = ["IMAGE", "VIDEO", "AUDIO"] as const;

export const DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE = 20;
export const MAX_PLATFORM_SUPPORT_AUDIT_TAKE = 50;
export const MAX_PLATFORM_SUPPORT_RELATED_ITEMS = 50;

export const SUPPORT_TRACE_WITHHELD_FIELDS = [
  "error",
  "prompt",
  "input",
  "output",
  "snapshot",
  "frozenContext",
  "finalReview",
  "reviewNote",
  "inputContext",
  "options",
  "request",
  "configuration",
  "brandContext",
  "routingMetadata",
  "objectKey",
  "outputKey",
  "thumbnailKey",
  "captionsKey",
  "providerJobId",
  "providerRequestId",
  "providerPostId",
  "policySnapshot",
  "uploadSessionCiphertext",
  "runToken",
  "requestKey",
  "requestHash",
  "auditDetail",
] as const;

export const SENSITIVE_SUPPORT_TRACE_FIELDS = new Set<string>([
  ...SENSITIVE_PLATFORM_OPS_FIELDS,
  "detail",
  "prompt",
  "snapshot",
  "frozenContext",
  "finalReview",
  "reviewNote",
  "inputContext",
  "options",
  "requestKey",
  "requestHash",
  "runToken",
  "accessToken",
  "refreshToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "passwordHash",
  "title",
  "hook",
  "body",
  "cta",
  "scenes",
  "rightsNote",
  "sha256",
  "assetName",
  "externalUrl",
  "webhookUrl",
  "errorMessage",
  "rawError",
  "stack",
  "reason",
  "responsibility",
]);

const singleTakeSchema = z
  .preprocess(
    (value) => (value === undefined ? undefined : value),
    z.union([
      z.undefined(),
      z
        .string()
        .trim()
        .regex(/^\d+$/, "auditTake must be a positive integer.")
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1).max(MAX_PLATFORM_SUPPORT_AUDIT_TAKE)),
      z.number().int().min(1).max(MAX_PLATFORM_SUPPORT_AUDIT_TAKE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_PLATFORM_SUPPORT_AUDIT_TAKE);

export const platformSupportTraceQuerySchema = z.strictObject({
  kind: z.enum(PLATFORM_SUPPORT_JOB_KINDS),
  organizationId: z.string().uuid(),
  jobId: z.string().uuid(),
  auditCursor: z.string().uuid().optional(),
  auditTake: singleTakeSchema,
});

export type PlatformSupportTraceQuery = z.output<
  typeof platformSupportTraceQuerySchema
>;

const isoDatetimeSchema = z.string().datetime({ offset: true });
const uuidSchema = z.string().uuid();
const nonNegativeInt = z.number().int().nonnegative();
const safeCodeSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
const safeShortLabelSchema = z.string().min(1).max(160);

export const platformSupportGapCodeSchema = z.enum([
  "missing_audit_history",
  "missing_terminal_audit",
  "cursor_invalid_or_out_of_scope",
  "error_payload_withheld",
  "missing_or_foreign_content",
  "content_revision_superseded",
  "missing_content_version",
  "foreign_asset_link_excluded",
  "archived_input_asset",
  "mismatched_publication_link",
  "no_provider_usage_recorded",
  "partial_usage_evidence",
  "foreign_usage_link_excluded",
  "provider_outcome_or_cost_incomplete",
  "missing_agent_run",
  "foreign_agent_run_excluded",
  "missing_or_foreign_credit_reservation",
  "credit_reservation_unresolved",
  "missing_credit_ledger_entries",
  "missing_or_foreign_asset",
  "missing_linked_asset",
  "retained_private_output_unattached",
  "actual_cost_unknown",
  "related_records_truncated",
]);
export type PlatformSupportGapCode = z.infer<
  typeof platformSupportGapCodeSchema
>;

export const platformSupportGapSchema = z.strictObject({
  code: platformSupportGapCodeSchema,
  severity: z.enum(["missing", "partial", "notice"]),
  target: z.string().min(1).max(64),
  message: z.string().min(1).max(300),
});
export type PlatformSupportGap = z.infer<typeof platformSupportGapSchema>;

const creditReservationSummarySchema = z.strictObject({
  id: uuidSchema,
  state: z.enum(PLATFORM_CREDIT_RESERVATION_STATES),
  credits: nonNegativeInt,
  consumed: nonNegativeInt,
  referenceSource: z.enum(PLATFORM_CREDIT_RESERVATION_SOURCES),
  createdAt: isoDatetimeSchema,
  resolvedAt: isoDatetimeSchema.nullable(),
});

const creditEntrySummarySchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(PLATFORM_CREDIT_ENTRY_KINDS),
  sequence: nonNegativeInt,
  availableDelta: z.number().int(),
  reservedDelta: z.number().int(),
  availableAfter: nonNegativeInt,
  reservedAfter: nonNegativeInt,
  actorId: z.string().max(120).nullable(),
  createdAt: isoDatetimeSchema,
});

const assetSummarySchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(SUPPORT_ASSET_KINDS),
  mimeType: z.string().min(1).max(120),
  bytes: nonNegativeInt,
  width: nonNegativeInt.nullable(),
  height: nonNegativeInt.nullable(),
  durationSeconds: z.number().nonnegative().nullable(),
  archivedAt: isoDatetimeSchema.nullable(),
  createdBy: z.string().min(1).max(120),
  createdAt: isoDatetimeSchema,
});

const renderJobSchema = z.strictObject({
  kind: z.literal("renders"),
  id: uuidSchema,
  organizationId: uuidSchema,
  contentId: uuidSchema.nullable(),
  contentRevision: z.number().int().positive(),
  actorId: z.string().min(1).max(120),
  status: z.enum(JOB_STATUSES),
  progress: z.number().int().min(0).max(100),
  stage: safeShortLabelSchema.nullable(),
  totalScenes: nonNegativeInt,
  reusedScenes: nonNegativeInt,
  outputBytes: nonNegativeInt.nullable(),
  width: nonNegativeInt.nullable(),
  height: nonNegativeInt.nullable(),
  durationSeconds: z.number().nonnegative().nullable(),
  hasError: z.boolean(),
  hasOutputVideo: z.boolean(),
  hasThumbnail: z.boolean(),
  hasCaptions: z.boolean(),
  stuck: z.boolean(),
  heartbeatAt: isoDatetimeSchema.nullable(),
  startedAt: isoDatetimeSchema.nullable(),
  completedAt: isoDatetimeSchema.nullable(),
  approvedAt: isoDatetimeSchema.nullable(),
  approvedBy: z.string().max(120).nullable(),
  createdAt: isoDatetimeSchema,
});

const aiJobSchema = z.strictObject({
  kind: z.literal("ai"),
  id: uuidSchema,
  organizationId: uuidSchema,
  actorId: z.string().min(1).max(120),
  task: z.string().min(1).max(64),
  status: z.enum(JOB_STATUSES),
  attempts: nonNegativeInt,
  creditReservationId: uuidSchema.nullable(),
  hasError: z.boolean(),
  stuck: z.boolean(),
  dispatchedAt: isoDatetimeSchema.nullable(),
  startedAt: isoDatetimeSchema.nullable(),
  heartbeatAt: isoDatetimeSchema.nullable(),
  completedAt: isoDatetimeSchema.nullable(),
  createdAt: isoDatetimeSchema,
});

const mediaJobSchema = z.strictObject({
  kind: z.literal("media"),
  id: uuidSchema,
  organizationId: uuidSchema,
  actorId: z.string().min(1).max(120),
  state: z.enum(MEDIA_STATES),
  quotedCredits: nonNegativeInt,
  quotedCostUsd: z.number().nonnegative(),
  actualCostUsd: z.number().nonnegative().nullable(),
  costStatus: z.enum(["unknown", "reported"]),
  assetId: uuidSchema.nullable(),
  creditReservationId: uuidSchema.nullable(),
  attachedRevision: z.number().int().positive().nullable(),
  cancellationRequestedAt: isoDatetimeSchema.nullable(),
  hasError: z.boolean(),
  hasRetainedOutput: z.boolean(),
  stuck: z.boolean(),
  startedAt: isoDatetimeSchema.nullable(),
  heartbeatAt: isoDatetimeSchema.nullable(),
  nextAttemptAt: isoDatetimeSchema,
  completedAt: isoDatetimeSchema.nullable(),
  createdAt: isoDatetimeSchema,
  updatedAt: isoDatetimeSchema,
});

const renderRelatedSchema = z.strictObject({
  kind: z.literal("renders"),
  content: z
    .strictObject({
      ownershipVerified: z.literal(true),
      id: uuidSchema,
      organizationId: uuidSchema,
      status: z.string().min(1).max(64),
      revision: z.number().int().positive(),
      platform: z.string().min(1).max(64),
      format: z.string().min(1).max(64),
      campaignId: uuidSchema.nullable(),
      approvedAt: isoDatetimeSchema.nullable(),
      approvedBy: z.string().max(120).nullable(),
      createdAt: isoDatetimeSchema,
      updatedAt: isoDatetimeSchema,
      revisionMatchesJob: z.boolean(),
    })
    .nullable(),
  contentMissingOrForeign: z.boolean(),
  contentVersion: z
    .strictObject({
      id: uuidSchema,
      contentId: uuidSchema,
      revision: z.number().int().positive(),
      actorId: z.string().min(1).max(120),
      createdAt: isoDatetimeSchema,
    })
    .nullable(),
  inputsTotalCount: nonNegativeInt,
  inputsTruncated: z.boolean(),
  foreignInputExcludedCount: nonNegativeInt,
  inputs: z.array(
    assetSummarySchema
      .extend({
        assetId: uuidSchema,
      })
      .omit({ id: true, createdBy: true }),
  ),
  publicationsTotalCount: nonNegativeInt,
  publicationsTruncated: z.boolean(),
  mismatchedPublicationCount: nonNegativeInt,
  publications: z.array(
    z.strictObject({
      intentId: uuidSchema,
      platform: z.string().min(1).max(64),
      status: z.string().min(1).max(64),
      contentId: uuidSchema,
      contentRevision: z.number().int().positive(),
      createdAt: isoDatetimeSchema,
      invalidatedAt: isoDatetimeSchema.nullable(),
      canceledAt: isoDatetimeSchema.nullable(),
      attempt: z
        .strictObject({
          id: uuidSchema,
          status: z.string().min(1).max(64),
          version: z.number().int().positive(),
          outcomeCode: safeCodeSchema.nullable(),
          mediaBytes: nonNegativeInt.nullable(),
          startedAt: isoDatetimeSchema.nullable(),
          completedAt: isoDatetimeSchema.nullable(),
          createdAt: isoDatetimeSchema,
        })
        .nullable(),
    }),
  ),
});

const aiRelatedSchema = z.strictObject({
  kind: z.literal("ai"),
  usageTotalCount: nonNegativeInt,
  usageTruncated: z.boolean(),
  foreignUsageExcludedCount: nonNegativeInt,
  usageAttempts: z.array(
    z.strictObject({
      id: uuidSchema,
      agentStepId: uuidSchema.nullable(),
      aiProvider: z.string().min(1).max(64),
      model: z.string().min(1).max(120),
      qualityTier: z.string().min(1).max(64),
      success: z.boolean(),
      fallback: z.boolean(),
      retryCount: nonNegativeInt,
      failureCode: safeCodeSchema.nullable(),
      unknownOutcome: z.boolean(),
      latencyMs: nonNegativeInt,
      inputTokens: nonNegativeInt.nullable(),
      outputTokens: nonNegativeInt.nullable(),
      estimatedCostUsd: z.number().nonnegative().nullable(),
      createdAt: isoDatetimeSchema,
    }),
  ),
  agentRun: z
    .strictObject({
      id: uuidSchema,
      graphVersion: z.string().min(1).max(64),
      task: z.string().min(1).max(64),
      state: z.string().min(1).max(64),
      reviewedBy: z.string().max(120).nullable(),
      reviewedAt: isoDatetimeSchema.nullable(),
      createdAt: isoDatetimeSchema,
      completedAt: isoDatetimeSchema.nullable(),
      stepsTotalCount: nonNegativeInt,
      stepsTruncated: z.boolean(),
      steps: z.array(
        z.strictObject({
          id: uuidSchema,
          key: z.string().min(1).max(120),
          sequence: nonNegativeInt,
          role: z.string().min(1).max(64),
          kind: z.string().min(1).max(64),
          state: z.string().min(1).max(64),
          startedAt: isoDatetimeSchema.nullable(),
          completedAt: isoDatetimeSchema.nullable(),
        }),
      ),
    })
    .nullable(),
  foreignAgentRunExcluded: z.boolean(),
  creditReservation: creditReservationSummarySchema.nullable(),
  creditReservationMissingOrForeign: z.boolean(),
  creditEntriesTotalCount: nonNegativeInt,
  creditEntriesTruncated: z.boolean(),
  creditEntries: z.array(creditEntrySummarySchema),
});

const mediaRelatedSchema = z.strictObject({
  kind: z.literal("media"),
  asset: assetSummarySchema.nullable(),
  assetMissingOrForeign: z.boolean(),
  creditReservation: creditReservationSummarySchema.nullable(),
  creditReservationMissingOrForeign: z.boolean(),
  creditEntriesTotalCount: nonNegativeInt,
  creditEntriesTruncated: z.boolean(),
  creditEntries: z.array(creditEntrySummarySchema),
});

export const platformSupportAuditItemSchema = z.strictObject({
  id: uuidSchema,
  organizationId: uuidSchema,
  action: z.string().min(1).max(120),
  actorId: z.string().min(1).max(120),
  entityId: uuidSchema.nullable(),
  linkType: z.enum(["job", "agent_run", "credit_reservation", "retry_source"]),
  hasDetail: z.boolean(),
  createdAt: isoDatetimeSchema,
});
export type PlatformSupportAuditItem = z.infer<
  typeof platformSupportAuditItemSchema
>;

export const platformSupportTraceSchema = z.strictObject({
  readOnly: z.literal(true),
  liveProvidersVerified: z.literal(false),
  generatedAt: isoDatetimeSchema,
  staleJobCutoffSeconds: nonNegativeInt,
  target: z.strictObject({
    kind: z.enum(PLATFORM_SUPPORT_JOB_KINDS),
    organizationId: uuidSchema,
    organizationName: z.string().min(1).max(200),
    jobId: uuidSchema,
  }),
  correlation: z.strictObject({
    mode: z.literal("explicit_id_and_tenant_only"),
    liveProbesPerformed: z.literal(false),
    inferredLinksUsed: z.literal(false),
    partialHistory: z.boolean(),
    evidenceStatus: z.enum(["complete", "partial", "missing"]),
    withheldFields: z.array(z.string().min(1).max(64)),
    gaps: z.array(platformSupportGapSchema),
  }),
  job: z.discriminatedUnion("kind", [
    renderJobSchema,
    aiJobSchema,
    mediaJobSchema,
  ]),
  related: z.discriminatedUnion("kind", [
    renderRelatedSchema,
    aiRelatedSchema,
    mediaRelatedSchema,
  ]),
  auditTrail: z.strictObject({
    readOnly: z.literal(true),
    totalCount: nonNegativeInt,
    take: z.number().int().min(1).max(MAX_PLATFORM_SUPPORT_AUDIT_TAKE),
    nextCursor: uuidSchema.nullable(),
    hasMore: z.boolean(),
    cursorInvalidOrOutOfScope: z.boolean(),
    items: z.array(platformSupportAuditItemSchema),
  }),
});

export type PlatformSupportTrace = z.infer<typeof platformSupportTraceSchema>;

export function parsePlatformSupportTraceQuery(
  raw: unknown,
): PlatformSupportTraceQuery {
  return platformSupportTraceQuerySchema.parse(raw ?? {});
}

export function parsePlatformSupportTrace(raw: unknown): PlatformSupportTrace {
  return platformSupportTraceSchema.parse(raw);
}

const KNOWN_RENDER_STAGES = new Set<string>([
  "Waiting for render worker",
  "Canceled",
  "Preparing media",
  "Worker interrupted",
  "Render failed",
  "Ready for review",
  "Assembling video and audio",
  "Checking output and creating thumbnail",
]);

export function sanitizeRenderStage(
  stage: string | null | undefined,
): string | null {
  if (!stage) return null;
  const trimmed = stage.trim();
  if (KNOWN_RENDER_STAGES.has(trimmed)) return trimmed;
  if (
    /^Rendering scene \d{1,4} of \d{1,4}$/.test(trimmed) ||
    /^Scene \d{1,4} of \d{1,4} (?:reused|rendered)$/.test(trimmed)
  ) {
    return trimmed;
  }
  return "Stage withheld";
}

export function sanitizeSafeCode(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^[A-Za-z0-9_.-]{1,64}$/.test(trimmed) ? trimmed : "REDACTED_CODE";
}

export function inferTraceKindFromAuditAction(
  action: string,
  entityId: string | null,
): PlatformSupportJobKind | null {
  if (!entityId || !uuidSchema.safeParse(entityId).success) return null;
  if (action.startsWith("render.")) return "renders";
  if (action.startsWith("ai.") && !action.startsWith("ai.agent_run.")) {
    return "ai";
  }
  if (action.startsWith("media_generation.")) return "media";
  return null;
}

export function findForbiddenSupportTraceFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenSupportTraceFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (SENSITIVE_SUPPORT_TRACE_FIELDS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenSupportTraceFields(nested, nextPath));
    }
  }
  return hits;
}

export function buildSupportReference(trace: PlatformSupportTrace): string {
  const valid = platformSupportTraceSchema.parse(trace);
  const status =
    valid.job.kind === "media" ? valid.job.state : valid.job.status;
  const parts = [
    "MOS-SUPPORT-REF v1",
    `kind=${valid.target.kind}`,
    `org=${valid.target.organizationId}`,
    `job=${valid.target.jobId}`,
  ];
  if (valid.job.kind === "renders" && valid.job.contentId) {
    parts.push(`content=${valid.job.contentId}`);
    parts.push(`rev=${valid.job.contentRevision}`);
  } else if (valid.job.kind === "ai") {
    parts.push(`task=${sanitizeSafeCode(valid.job.task) ?? "REDACTED_CODE"}`);
  } else if (valid.job.kind === "media") {
    parts.push(`cost=${valid.job.costStatus}`);
    if (valid.job.attachedRevision !== null) {
      parts.push(`attached_rev=${valid.job.attachedRevision}`);
    }
  }
  parts.push(
    `status=${status}`,
    `evidence=${valid.correlation.evidenceStatus}`,
    `error_recorded=${valid.job.hasError ? "yes" : "no"}`,
    `trace_at=${valid.generatedAt}`,
  );
  const reference = parts.join(" | ");
  if (/[\r\n\u0000-\u001f\u007f]/.test(reference)) {
    throw new Error("Support reference contained invalid control characters.");
  }
  return reference;
}
