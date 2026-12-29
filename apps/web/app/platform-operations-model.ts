import { textJobLimitsSchema } from "../../../packages/core/text-job-limits";
import { z } from "zod";
import {
  textRequestCapsSchema,
  renderFlagSchema,
  queueAgeReport,
  PUBLICATION_ATTEMPT_STATUSES,
  RESERVATION_STATES,
  JOB_STATUSES,
  MEDIA_GENERATION_STATES,
  textCreditPolicySchema,
  billingIntegrationStatusSchema,
  providerPricingSchema,
  PLATFORM_JOB_DOMAINS,
  PLATFORM_JOB_STATUS_MAP,
  STUCK_STATUS_BY_DOMAIN,
  type PlatformJobDomain,
} from "../../../packages/core/platform-operations";

// The UI requests 20 records. A continuation must name the final
// visible row and may never lead back to a previously visited anchor.
export function checkPlatformPage(
  items: readonly { id: string }[],
  next: string | null,
  cursors: readonly string[],
  take = 20,
) {
  const seen = new Set(cursors);
  if (
    items.length > take ||
    (next !== null && (items.length !== take || items.at(-1)?.id !== next))
  )
    throw new Error("Unexpected platform page boundary.");
  for (const { id } of items) {
    if (seen.has(id)) throw new Error("Repeated platform record.");
    seen.add(id);
  }
}

export type Section = "health" | "jobs" | "audit";
export const queues: Record<PlatformJobDomain, string> = {
  ai: "Text AI",
  renders: "Video renders",
  media: "Media generation",
  publications: "Publishing attempts",
  reservations: "Credit reservations",
};
export const defaults = {
  start: "",
  end: "",
  organizationId: "",
  actorId: "",
  action: "",
  domain: "ai" as PlatformJobDomain,
  status: "",
  onlyStuck: false,
};
export type Filters = typeof defaults;

export function jobStatuses(domain: PlatformJobDomain, onlyStuck: boolean) {
  return onlyStuck
    ? (STUCK_STATUS_BY_DOMAIN[domain] ?? [])
    : PLATFORM_JOB_STATUS_MAP[domain];
}

// Date-only controls describe whole UTC calendar days, including the end day.
export function platformScope({
  start,
  end,
  organizationId,
  actorId,
}: {
  start: string;
  end: string;
  organizationId?: string;
  actorId?: string;
}) {
  if ([start, end].some((d) => d && !z.iso.date().safeParse(d).success))
    return { error: "Choose valid calendar dates." };
  if (start && end && start > end)
    return { error: "The end date must be on or after the start date." };
  const params = new URLSearchParams();
  if (start) params.set("startDate", start + "T00:00:00.000Z");
  if (end) params.set("endDate", end + "T23:59:59.999Z");
  if (organizationId !== undefined) {
    params.set("take", "20");
    for (const [key, value] of Object.entries({ organizationId, actorId })) {
      const id = value?.trim();
      if (!id) continue;
      if (!z.uuid().safeParse(id).success)
        return {
          error:
            key === "actorId"
              ? "Enter a valid actor ID."
              : "Enter a valid organization ID.",
        };
      params.set(key, id);
    }
  }
  return { params };
}

export function operationsQuery(section: Section, values: Filters) {
  const { start, end, domain, onlyStuck, status } = values;
  const scope = platformScope({
    start,
    end,
    organizationId: section === "health" ? undefined : values.organizationId,
    actorId: section === "audit" ? values.actorId : undefined,
  });
  if (!scope.params) return { error: scope.error };
  const { params } = scope;
  if (section === "jobs") {
    params.set("domain", domain);
    if (onlyStuck && !STUCK_STATUS_BY_DOMAIN[domain])
      return { error: "This queue has no heartbeat filter." };
    if (status && !jobStatuses(domain, onlyStuck).includes(status))
      return { error: "Choose a status for this queue." };
    if (status) params.set("status", status);
    if (onlyStuck) params.set("onlyStuck", "true");
  }
  if (section === "audit" && values.action.trim())
    params.set("action", values.action.trim());
  return {
    path:
      "/platform/operations/" +
      section +
      (params.size ? "?" + params.toString() : ""),
  };
}

export const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});
export function estimatedCost(row: {
  estimatedCostUsd: number | null;
  unpricedEvents: number;
}) {
  return row.estimatedCostUsd === null || row.unpricedEvents > 0
    ? "Unknown"
    : money.format(row.estimatedCostUsd);
}

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const heartbeat = z.object({
  alive: z.boolean(),
  lastHeartbeatAt: timestamp.nullable(),
});
const spend = z.object({
  events: count,
  estimatedCostUsd: z.number().nonnegative().nullable(),
  unpricedEvents: count,
});
// These groupBy results omit statuses with no rows.
const sparseCounts = z.record(z.string().min(1), count);
function checkTotal(total: number, counts: Record<string, number>) {
  if (Object.values(counts).reduce((sum, n) => sum + n, 0) !== total)
    throw Error("Unexpected health status total.");
}

const jobCounts = z.record(z.enum(JOB_STATUSES), count);
const processing = z.object({
  total: count,
  byStatus: jobCounts,
  stuckRunning: count,
});

// Parse only the fields the screen uses. Unrecognized server properties never
// enter component state, including provider details and raw failure payloads.
const providerState = z.enum([
  "configured",
  "disabled",
  "invalid",
  "incomplete",
]);
const inactiveMediaPreset = z.strictObject({
  state: z.enum([
    "disabled",
    "invalid_switch",
    "missing_key",
    "missing_model",
    "invalid_preset",
  ]),
});
const activeMediaPreset = z.strictObject({
  state: z.literal("configured"),
  plans: z
    .array(z.enum(["free", "starter", "growth", "self_hosted"]))
    .min(1)
    .max(4),
});
const mediaPreset = z.union([inactiveMediaPreset, activeMediaPreset]);
export const mediaPresetsSchema = z.strictObject({
  image: z.union([
    inactiveMediaPreset,
    activeMediaPreset.extend({ editing: z.boolean() }),
  ]),
  video: mediaPreset,
  voice: mediaPreset,
});
export const routePolicySchema = z.object({
  qualityTier: z.enum(["economy", "standard", "premium"]),
  allowedPlans: z
    .array(z.enum(["free", "starter", "growth", "self_hosted"]))
    .min(1)
    .max(4)
    .refine((values) => new Set(values).size === values.length),
  capabilities: z
    .array(z.enum(["text", "json", "strategy", "content", "scene"]))
    .min(1)
    .max(5)
    .refine((values) => new Set(values).size === values.length),
});
export const healthSchema = z.object({
  queueAge: queueAgeReport.optional(),
  window: z.strictObject({
    startDate: timestamp.nullable(),
    endDate: timestamp.nullable(),
  }),
  readOnly: z.literal(true),
  liveProvidersVerified: z.literal(false),
  generatedAt: timestamp,
  staleJobCutoffSeconds: count,
  infrastructure: z.object({
    databaseReady: z.boolean(),
    redisReady: z.boolean(),
    workers: z.object({ ai: heartbeat, render: heartbeat, media: heartbeat }),
    billingIntegration: billingIntegrationStatusSchema.optional(),
    textRequestCaps: textRequestCapsSchema.optional(),
    renderFlags: renderFlagSchema.optional(),
    textJobLimits: textJobLimitsSchema.optional(),
    textCreditPolicy: textCreditPolicySchema.optional(),
    mediaPresets: mediaPresetsSchema.optional(),
    youtubeDispatch: z
      .strictObject({
        manual: z.enum(["enabled", "disabled", "invalid", "review_required"]),
        scheduled: z.enum([
          "enabled",
          "disabled",
          "invalid",
          "review_required",
          "live_required",
        ]),
        reconciliation: z.enum(["enabled", "disabled", "invalid"]),
      })
      .optional(),
    textProviderAvailability: z
      .strictObject({ primary: providerState, fallback: providerState })
      .optional(),
    configuredAiProviders: z.array(
      z.object({
        ...routePolicySchema.shape,
        aiProviderRole: z.string(),
        pricing: providerPricingSchema.optional(),
        model: z.string(),
        health: z
          .object({
            unavailableUntil: z.number(),
            attempts: count,
            failures: count,
          })
          .nullable(),
      }),
    ),
  }),
  queues: z.object({
    auditEventsInWindow: count,
    aiJobs: processing,
    renderJobs: processing,
    mediaGenerations: z.object({
      total: count,
      stuckActive: count,
      byState: z.record(z.enum(MEDIA_GENERATION_STATES), count),
    }),
    publishing: z.object({
      attemptsTotal: count,
      attemptsByStatus: z.record(z.enum(PUBLICATION_ATTEMPT_STATUSES), count),
      schedulesByStatus: sparseCounts,
      schedulesTotal: count,
    }),
    creditReservations: z.object({
      total: count,
      byState: z.record(z.enum(RESERVATION_STATES), count),
      openCreditsHeld: count,
    }),
    billing: z.object({
      subscriptionsTotal: count,
      subscriptionsByStatus: sparseCounts,
      eventsTotal: count,
      eventsByStatus: sparseCounts,
    }),
  }),
  aiSpend: z.object({
    totals: spend,
    byModel: z.array(
      spend.extend({
        aiProvider: z.string(),
        model: z.string(),
        qualityTier: z.string(),
        failed: count,
      }),
    ),
  }),
});
export type Health = z.infer<typeof healthSchema>;

export function queuedTotal(report: Health["queueAge"]) {
  return (
    report &&
    BigInt(report.ai.queued) +
      BigInt(report.renders.queued) +
      BigInt(report.media.queued)
  );
}

const record = z.object({
  id: z.string(),
  organizationId: z.string(),
  organizationName: z.string(),
  createdAt: timestamp,
});
const page = z.object({
  readOnly: z.literal(true),
  totalCount: count,
  nextCursor: z.uuid().nullable(),
});
const jobPage = page.extend({
  domain: z.enum(PLATFORM_JOB_DOMAINS),
  items: z.array(
    record.extend({
      status: z.string().optional(),
      state: z.string().optional(),
      stuck: z.boolean().optional(),
      hasError: z.boolean().optional(),
      heartbeatAt: timestamp.nullable().optional(),
    }),
  ),
});
const auditPage = page.extend({
  items: z.array(
    record.extend({
      action: z.string(),
      actorId: z.string(),
      entityId: z.string().nullable(),
      hasDetail: z.boolean(),
    }),
  ),
});
function checkOpsScope(
  page: {
    items: { id: string; organizationId: string; createdAt: string }[];
    nextCursor: string | null;
  },
  filters: Filters,
  cursors: readonly string[],
) {
  checkPlatformPage(page.items, page.nextCursor, cursors);
  const org = filters.organizationId.trim();
  for (const [index, row] of page.items.entries()) {
    const date = new Date(row.createdAt).toISOString().slice(0, 10);
    if (
      (org && row.organizationId !== org) ||
      (filters.start && date < filters.start) ||
      (filters.end && date > filters.end) ||
      (index > 0 &&
        Date.parse(row.createdAt) > Date.parse(page.items[index - 1].createdAt))
    )
      throw new Error("Unexpected operations scope.");
  }
}
export function parseOperations(
  section: Section,
  domain: PlatformJobDomain,
  raw: unknown,
  actorId = "",
  filters: Filters = defaults,
  cursors: readonly string[] = [],
) {
  if (section === "health") {
    const data = healthSchema.parse(raw);
    const { params } = platformScope({
      start: filters.start,
      end: filters.end,
    });
    const { startDate, endDate } = data.window;
    if (
      !params ||
      startDate !== params.get("startDate") ||
      endDate !== params.get("endDate")
    )
      throw Error("Unexpected health window.");
    const {
      aiJobs,
      renderJobs,
      mediaGenerations,
      publishing,
      creditReservations,
      billing,
    } = data.queues;
    checkTotal(publishing.attemptsTotal, publishing.attemptsByStatus);
    checkTotal(publishing.schedulesTotal, publishing.schedulesByStatus);
    checkTotal(creditReservations.total, creditReservations.byState);
    checkTotal(billing.subscriptionsTotal, billing.subscriptionsByStatus);
    checkTotal(billing.eventsTotal, billing.eventsByStatus);
    for (const [domain, queue] of [
      ["ai", aiJobs],
      ["renders", renderJobs],
      ["media", mediaGenerations],
    ] as const) {
      const counts = "byStatus" in queue ? queue.byStatus : queue.byState;
      const stuck =
        "byStatus" in queue ? queue.stuckRunning : queue.stuckActive;
      const active =
        "RUNNING" in counts
          ? counts.RUNNING
          : counts.SUBMITTING + counts.PENDING;
      const age = data.queueAge?.[domain];
      const oldest = age?.oldestCreatedAt;
      checkTotal(queue.total, counts);
      if (
        stuck > active ||
        (age && age.queued !== counts.QUEUED) ||
        (oldest &&
          ((startDate && Date.parse(oldest) < Date.parse(startDate)) ||
            (endDate && Date.parse(oldest) > Date.parse(endDate))))
      )
        throw Error("Unexpected queue counts or creation date.");
    }
    return { kind: "health" as const, data };
  }
  if (section === "audit") {
    const data = auditPage.parse(raw);
    checkOpsScope(data, filters, cursors);
    const prefix = filters.action.trim();
    if (prefix && data.items.some((row) => !row.action.startsWith(prefix)))
      throw new Error("Unexpected audit action.");
    const actor = actorId.trim();
    if (actor && data.items.some((row) => row.actorId !== actor))
      throw new Error("Unexpected audit actor.");
    return { kind: "audit" as const, data };
  }
  const data = jobPage.parse(raw);
  checkOpsScope(data, filters, cursors);
  if (
    data.domain !== domain ||
    data.items.some(
      (row) =>
        (filters.onlyStuck && row.stuck !== true) ||
        (filters.status && (row.status ?? row.state) !== filters.status) ||
        (row.status !== undefined && row.state !== undefined) ||
        !jobStatuses(domain, filters.onlyStuck).includes(
          row.status ?? row.state ?? "",
        ),
    )
  )
    throw new Error("Unexpected queue response.");
  return { kind: "jobs" as const, data };
}
export type OperationsResult = ReturnType<typeof parseOperations>;

// Audit actors can be system labels or former users. Never construct a
// directory request from an arbitrary audit string.
export function auditActorPath(actorId: string) {
  return z.uuid().safeParse(actorId).success
    ? "/platform/overview/users/" + actorId
    : null;
}

export function readAuditActor(actorId: string, raw: unknown) {
  const { user } = z
    .object({
      user: z.object({
        id: z.uuid(),
        name: z.string(),
        email: z.string(),
        verified: z.boolean(),
      }),
    })
    .parse(raw);
  if (user.id !== actorId) throw new Error("Unexpected audit user.");
  return user;
}
