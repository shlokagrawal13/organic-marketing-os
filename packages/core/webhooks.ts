import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { formatCsvRow } from "./analytics";

export const WEBHOOKS_ROLES = ["OWNER", "ADMIN"] as const;
export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;
export const WEBHOOKS_METHODOLOGY_NOTICE =
  "Reports existing tenant-scoped BillingEvent webhook inbox deliveries alongside internal idempotent transition keys across RenderJob, PublicationAttempt, and MediaGeneration records. Outbound webhook HTTP push endpoints remain unconfigured until explicit subscriber URL storage and async retry workers are added; signature & SSRF destination verification is provided as a dry-run security validator only.";

export const WEBHOOK_VERIFY_DOMAINS = [
  "PAYMENT",
  "RENDERING",
  "PUBLISHING",
  "AI_MEDIA",
  "SOCIAL",
] as const;

export type WebhookVerifyDomain = (typeof WEBHOOK_VERIFY_DOMAINS)[number];

export const SUPPORTED_BILLING_WEBHOOK_PROVIDERS = ["stripe", "test"] as const;

export const WEBHOOK_DOMAINS = ["ALL", ...WEBHOOK_VERIFY_DOMAINS] as const;

export type WebhookDomainFilter = (typeof WEBHOOK_DOMAINS)[number];

export interface WebhookDomainStatus {
  domain: Exclude<WebhookDomainFilter, "ALL">;
  label: string;
  specRequirement: string;
  inboundMechanism: string;
  outboundPushStatus: "NOT_IMPLEMENTED_OUTBOUND_PUSH" | "INBOUND_SIGNED_ONLY";
  idempotencyGuarantee: string;
  recordedEventsCount: number;
  failedOrUnknownCount: number;
}

export const webhooksOverviewQuerySchema = z
  .object({
    domain: z.enum(WEBHOOK_DOMAINS).default("ALL"),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const webhooksVerifyInputSchema = z
  .object({
    domain: z.enum(WEBHOOK_VERIFY_DOMAINS),
    provider: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .transform((value) => value.toLowerCase())
      .optional(),
    destinationUrl: z.string().trim().min(1).max(500).optional(),
    idempotencyKey: z.string().trim().min(1).max(200),
    timestampUnix: z.coerce.number().int().min(0).max(9999999999),
    rawPayload: z.string().min(2).max(32000),
    signingSecret: z.string().min(16).max(256),
    signatureHex: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/)
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.domain === "PAYMENT" && !value.provider) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["provider"],
        message: "Billing provider is required when domain is PAYMENT.",
      });
    }
  });

export const webhooksExportQuerySchema = z
  .object({
    format: z.enum(["csv", "json"]).default("csv"),
    domain: z.enum(WEBHOOK_DOMAINS).default("ALL"),
    skip: z.coerce.number().int().min(0).max(10000).default(0),
    take: z.coerce.number().int().min(1).max(100).default(100),
  })
  .strict();

export type WebhooksOverviewQuery = z.output<
  typeof webhooksOverviewQuerySchema
>;
export type WebhooksVerifyInput = z.output<typeof webhooksVerifyInputSchema>;
export type WebhooksExportQuery = z.output<typeof webhooksExportQuerySchema>;

function isPrivateOrBlockedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast/reserved
  return false;
}

export function validateWebhookDestinationUrl(rawUrl: string): {
  valid: boolean;
  reason: string | null;
  normalizedOrigin: string | null;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      valid: false,
      reason: "Invalid URL syntax.",
      normalizedOrigin: null,
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      valid: false,
      reason: "Webhook destinations must use HTTPS.",
      normalizedOrigin: null,
    };
  }
  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: "URLs with embedded credentials are rejected.",
      normalizedOrigin: null,
    };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "::" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("::ffff:") ||
    isPrivateOrBlockedIpv4(host)
  ) {
    return {
      valid: false,
      reason:
        "Private, loopback, metadata, or internal hostnames are blocked (SSRF protection).",
      normalizedOrigin: null,
    };
  }
  return {
    valid: true,
    reason: null,
    normalizedOrigin: parsed.origin,
  };
}

export type WebhookIdempotencyOutcome =
  "NEW_EVENT" | "IDEMPOTENT_REPLAY" | "PAYLOAD_CONFLICT_409" | "UNVERIFIED";

export type WebhookVerifyEvidenceStatus =
  | "NONE"
  | "MATCHED"
  | "UNSUPPORTED_DOMAIN"
  | "UNSUPPORTED_PROVIDER"
  | "AMBIGUOUS"
  | "INCOMPATIBLE_HASH";

export function verifyWebhookSignatureAndReplay(input: {
  domain?: WebhookVerifyDomain;
  provider?: string | null;
  idempotencyKey: string;
  timestampUnix: number;
  rawPayload: string;
  signingSecret: string;
  signatureHex?: string;
  destinationUrl?: string;
  existingPayloadHash?: string | null;
  evidenceStatus?: WebhookVerifyEvidenceStatus;
  nowSeconds?: number;
}) {
  const domain: WebhookVerifyDomain = input.domain ?? "PAYMENT";
  const provider = input.provider ? input.provider.trim().toLowerCase() : null;
  const nowSec = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ageSeconds = Math.abs(nowSec - input.timestampUnix);
  const withinReplayWindow = ageSeconds <= WEBHOOK_REPLAY_WINDOW_SECONDS;

  const signedString = `${input.timestampUnix}.${input.rawPayload}`;
  const expectedHmac = createHmac("sha256", input.signingSecret)
    .update(signedString)
    .digest("hex");
  const payloadHash = createHash("sha256")
    .update(input.rawPayload)
    .digest("hex");

  const signatureSupplied = Boolean(input.signatureHex);
  let signatureValid = false;
  if (input.signatureHex) {
    const a = Buffer.from(input.signatureHex.toLowerCase(), "hex");
    const b = Buffer.from(expectedHmac, "hex");
    signatureValid = a.length === b.length && timingSafeEqual(a, b);
  }

  const signatureStatus = !signatureSupplied
    ? ("MISSING_SIGNATURE" as const)
    : !signatureValid
      ? ("INVALID_SIGNATURE" as const)
      : !withinReplayWindow
        ? ("EXPIRED_TIMESTAMP" as const)
        : ("VALID" as const);

  let idempotencyOutcome: WebhookIdempotencyOutcome = "NEW_EVENT";
  let idempotencyVerified = true;
  let idempotencyReason =
    "No existing payment inbox event found for this tenant and provider.";

  if (domain !== "PAYMENT" || input.evidenceStatus === "UNSUPPORTED_DOMAIN") {
    idempotencyOutcome = "UNVERIFIED";
    idempotencyVerified = false;
    idempotencyReason = `Domain ${domain} uses internal request/state keys rather than raw-body HTTP webhook SHA-256 hashes; stored replay verification stays unverified.`;
  } else if (
    input.evidenceStatus === "UNSUPPORTED_PROVIDER" ||
    (provider !== null &&
      !(SUPPORTED_BILLING_WEBHOOK_PROVIDERS as readonly string[]).includes(
        provider,
      ))
  ) {
    idempotencyOutcome = "UNVERIFIED";
    idempotencyVerified = false;
    idempotencyReason =
      "Unsupported billing webhook provider for raw-body SHA-256 hash comparison; replay verification stays unverified.";
  } else if (input.evidenceStatus === "AMBIGUOUS") {
    idempotencyOutcome = "UNVERIFIED";
    idempotencyVerified = false;
    idempotencyReason =
      "Ambiguous tenant event records prevent deterministic replay verification; stays unverified.";
  } else if (
    input.evidenceStatus === "INCOMPATIBLE_HASH" ||
    (input.existingPayloadHash &&
      !/^[a-f0-9]{64}$/i.test(input.existingPayloadHash))
  ) {
    idempotencyOutcome = "UNVERIFIED";
    idempotencyVerified = false;
    idempotencyReason =
      "Stored record hash is incompatible with raw-body SHA-256 verification; stays unverified.";
  } else if (input.existingPayloadHash) {
    idempotencyOutcome =
      input.existingPayloadHash.toLowerCase() === payloadHash.toLowerCase()
        ? "IDEMPOTENT_REPLAY"
        : "PAYLOAD_CONFLICT_409";
    idempotencyReason =
      idempotencyOutcome === "IDEMPOTENT_REPLAY"
        ? "Matches recorded raw-body SHA-256 digest for this tenant and billing provider."
        : "Conflict (409 semantics): raw payload SHA-256 differs from recorded event for this tenant and billing provider.";
  }

  const urlCheck = input.destinationUrl
    ? validateWebhookDestinationUrl(input.destinationUrl)
    : null;

  // SECURITY: signingSecret is intentionally never returned or logged.
  return {
    readOnly: true,
    simulationOnly: true,
    domain,
    provider,
    withinReplayWindow,
    replayToleranceSeconds: WEBHOOK_REPLAY_WINDOW_SECONDS,
    timestampAgeSeconds: ageSeconds,
    payloadHash,
    signatureSupplied,
    signatureValid,
    signatureStatus,
    idempotencyKey: input.idempotencyKey,
    idempotencyOutcome,
    idempotencyVerified,
    idempotencyReason,
    destinationCheck: urlCheck,
  };
}

export interface WebhookSourceEventItem {
  id: string;
  domain: Exclude<WebhookDomainFilter, "ALL">;
  eventType: string;
  providerOrSource: string;
  status: string;
  idempotencyKeyOrHash: string;
  appliedOrConfirmed: boolean;
  failedOrUnknown: boolean;
  occurredAt: string;
}

export interface WebhooksCoverage {
  complete: boolean;
  evaluatedPerDomainLimit: number;
  evaluatedSocialLimit: number;
  totalPaymentEvents: number;
  totalRenderEvents: number;
  totalPublishEvents: number;
  totalMediaEvents: number;
  totalSocialConnections: number;
  summaryExactAcrossTenant: boolean;
  disclosure: string | null;
}

export interface WebhooksFullDomainTotals {
  payment: { total: number; failed: number };
  rendering: { total: number; failed: number };
  publishing: { total: number; failed: number };
  aiMedia: { total: number; failed: number };
  social: { total: number; active: number };
}

export interface WebhooksOverviewReport {
  readOnly: true;
  organizationId: string;
  organizationName: string;
  methodologyNotice: string;
  generatedAt: string;
  coverage: WebhooksCoverage;
  domainMatrix: WebhookDomainStatus[];
  summary: {
    totalRecordedEvents: number;
    paymentInboxEvents: number;
    renderingCompletionEvents: number;
    publishingAttemptEvents: number;
    aiMediaCallbackEvents: number;
    activeSocialConnections: number;
    failedOrUnknownEvents: number;
    outboundDeliveryConfigured: false;
  };
  pagination: {
    totalCount: number;
    skip: number;
    take: number;
    hasMore: boolean;
    truncated: boolean;
  };
  events: WebhookSourceEventItem[];
}

export function buildWebhooksOverviewReport(input: {
  organizationId: string;
  organizationName: string;
  billingEvents: Array<{
    id: string;
    provider: string;
    type: string;
    status: string;
    applied: boolean;
    payloadHash: string;
    providerCreatedAt: Date;
    receivedAt: Date;
  }>;
  renderJobs: Array<{
    id: string;
    status: string;
    requestKey: string;
    contentRevision: number;
    completedAt: Date | null;
    createdAt: Date;
  }>;
  publicationAttempts: Array<{
    id: string;
    status: string;
    requestKey: string;
    contentRevision: number;
    outcomeCode: string | null;
    completedAt: Date | null;
    createdAt: Date;
  }>;
  mediaGenerations: Array<{
    id: string;
    state: string;
    requestKey: string;
    provider?: string | null;
    completedAt: Date | null;
    createdAt: Date;
  }>;
  socialConnections: Array<{
    id: string;
    provider: string;
    revokedAt: Date | null;
    createdAt: Date;
  }>;
  query: WebhooksOverviewQuery;
  now?: Date;
  coverage?: WebhooksCoverage;
  fullTotals?: WebhooksFullDomainTotals;
}): WebhooksOverviewReport {
  const allEvents: WebhookSourceEventItem[] = [];

  for (const b of input.billingEvents) {
    allEvents.push({
      id: b.id,
      domain: "PAYMENT",
      eventType: b.type,
      providerOrSource: b.provider,
      status: b.status,
      idempotencyKeyOrHash: b.payloadHash.slice(0, 16),
      appliedOrConfirmed: b.applied,
      failedOrUnknown: b.status === "FAILED",
      occurredAt: b.providerCreatedAt.toISOString(),
    });
  }

  for (const r of input.renderJobs) {
    allEvents.push({
      id: r.id,
      domain: "RENDERING",
      eventType: `render.job.${r.status.toLowerCase()} (rev ${r.contentRevision})`,
      providerOrSource: "internal-render-worker",
      status: r.status,
      idempotencyKeyOrHash: r.requestKey,
      appliedOrConfirmed: r.status === "SUCCEEDED",
      failedOrUnknown: r.status === "FAILED",
      occurredAt: (r.completedAt ?? r.createdAt).toISOString(),
    });
  }

  for (const p of input.publicationAttempts) {
    allEvents.push({
      id: p.id,
      domain: "PUBLISHING",
      eventType: `publication.attempt.${p.status.toLowerCase()}${p.outcomeCode ? ` (${p.outcomeCode})` : ""}`,
      providerOrSource: "youtube-dispatch",
      status: p.status,
      idempotencyKeyOrHash: p.requestKey,
      appliedOrConfirmed: p.status === "CONFIRMED",
      failedOrUnknown:
        p.status === "REJECTED" ||
        p.status === "UNKNOWN" ||
        p.status === "BLOCKED",
      occurredAt: (p.completedAt ?? p.createdAt).toISOString(),
    });
  }

  for (const m of input.mediaGenerations) {
    allEvents.push({
      id: m.id,
      domain: "AI_MEDIA",
      eventType: `media.generation.${m.state.toLowerCase()}`,
      providerOrSource: m.provider
        ? `media-worker:${m.provider}`
        : "internal-media-worker",
      status: m.state,
      idempotencyKeyOrHash: m.requestKey,
      appliedOrConfirmed: m.state === "SUCCEEDED",
      failedOrUnknown: m.state === "FAILED" || m.state === "UNKNOWN",
      occurredAt: (m.completedAt ?? m.createdAt).toISOString(),
    });
  }

  for (const s of input.socialConnections) {
    allEvents.push({
      id: s.id,
      domain: "SOCIAL",
      eventType: s.revokedAt
        ? "social.connection.revoked"
        : "social.connection.oauth_callback",
      providerOrSource: s.provider,
      status: s.revokedAt ? "REVOKED" : "CONNECTED",
      idempotencyKeyOrHash: `conn:${s.id.slice(0, 8)}`,
      appliedOrConfirmed: !s.revokedAt,
      failedOrUnknown: false,
      occurredAt: (s.revokedAt ?? s.createdAt).toISOString(),
    });
  }

  allEvents.sort(
    (a, b) =>
      b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id),
  );

  const countDomain = (d: Exclude<WebhookDomainFilter, "ALL">) =>
    allEvents.filter((e) => e.domain === d);
  const full = input.fullTotals;
  const activeSocial =
    full?.social.active ??
    input.socialConnections.filter((s) => !s.revokedAt).length;
  const paymentCount = full?.payment.total ?? input.billingEvents.length;
  const paymentFailed =
    full?.payment.failed ??
    countDomain("PAYMENT").filter((e) => e.failedOrUnknown).length;
  const renderCount = full?.rendering.total ?? input.renderJobs.length;
  const renderFailed =
    full?.rendering.failed ??
    countDomain("RENDERING").filter((e) => e.failedOrUnknown).length;
  const publishCount =
    full?.publishing.total ?? input.publicationAttempts.length;
  const publishFailed =
    full?.publishing.failed ??
    countDomain("PUBLISHING").filter((e) => e.failedOrUnknown).length;
  const mediaCount = full?.aiMedia.total ?? input.mediaGenerations.length;
  const mediaFailed =
    full?.aiMedia.failed ??
    countDomain("AI_MEDIA").filter((e) => e.failedOrUnknown).length;
  const socialCount = full?.social.total ?? input.socialConnections.length;

  const domainMatrix: WebhookDomainStatus[] = [
    {
      domain: "PAYMENT",
      label: "Payment events",
      specRequirement: "Payment events (Stripe & signed test webhook inbox)",
      inboundMechanism:
        "Raw-body HMAC-SHA256 / Stripe SDK signature + 5m replay window",
      outboundPushStatus: "INBOUND_SIGNED_ONLY",
      idempotencyGuarantee:
        "BillingEvent unique (provider, externalId) + payloadHash conflict 409",
      recordedEventsCount: paymentCount,
      failedOrUnknownCount: paymentFailed,
    },
    {
      domain: "SOCIAL",
      label: "Social platform events",
      specRequirement: "Social platform events where supported",
      inboundMechanism:
        "PKCE + single-use state OAuth callbacks; live push subscriptions pending",
      outboundPushStatus: "NOT_IMPLEMENTED_OUTBOUND_PUSH",
      idempotencyGuarantee:
        "Single-use auth state token + per-account AES-GCM connection",
      recordedEventsCount: socialCount,
      failedOrUnknownCount: 0,
    },
    {
      domain: "AI_MEDIA",
      label: "AI provider callbacks",
      specRequirement: "AI provider callbacks where supported",
      inboundMechanism:
        "Durable worker state machine & runToken ledger (async HTTP callback pending)",
      outboundPushStatus: "NOT_IMPLEMENTED_OUTBOUND_PUSH",
      idempotencyGuarantee:
        "MediaGeneration unique (organizationId, requestKey) + hash guard",
      recordedEventsCount: mediaCount,
      failedOrUnknownCount: mediaFailed,
    },
    {
      domain: "RENDERING",
      label: "Rendering completion",
      specRequirement: "Rendering completion hooks & status updates",
      inboundMechanism:
        "Internal worker completion + Notification eventKey deduplication",
      outboundPushStatus: "NOT_IMPLEMENTED_OUTBOUND_PUSH",
      idempotencyGuarantee:
        "RenderJob unique (organizationId, requestKey) + snapshot revision",
      recordedEventsCount: renderCount,
      failedOrUnknownCount: renderFailed,
    },
    {
      domain: "PUBLISHING",
      label: "Publishing events",
      specRequirement: "Publishing events & dispatch outcomes",
      inboundMechanism:
        "Single-attempt dispatch ledger with explicit UNKNOWN non-replay guard",
      outboundPushStatus: "NOT_IMPLEMENTED_OUTBOUND_PUSH",
      idempotencyGuarantee:
        "PublicationAttempt unique (organizationId, requestKey) + policy snapshot",
      recordedEventsCount: publishCount,
      failedOrUnknownCount: publishFailed,
    },
  ];

  const filtered =
    input.query.domain === "ALL"
      ? allEvents
      : allEvents.filter((e) => e.domain === input.query.domain);
  const paged = filtered.slice(
    input.query.skip,
    input.query.skip + input.query.take,
  );
  const coverage: WebhooksCoverage = input.coverage ?? {
    complete: true,
    evaluatedPerDomainLimit: Math.max(
      input.billingEvents.length,
      input.renderJobs.length,
      input.publicationAttempts.length,
      input.mediaGenerations.length,
    ),
    evaluatedSocialLimit: input.socialConnections.length,
    totalPaymentEvents: paymentCount,
    totalRenderEvents: renderCount,
    totalPublishEvents: publishCount,
    totalMediaEvents: mediaCount,
    totalSocialConnections: socialCount,
    summaryExactAcrossTenant: true,
    disclosure: null,
  };
  const totalEventsAllDomains =
    paymentCount + renderCount + publishCount + mediaCount + socialCount;
  const totalFailedAllDomains =
    paymentFailed + renderFailed + publishFailed + mediaFailed;

  return {
    readOnly: true,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    methodologyNotice: coverage.disclosure
      ? `${WEBHOOKS_METHODOLOGY_NOTICE} ${coverage.disclosure}`
      : WEBHOOKS_METHODOLOGY_NOTICE,
    generatedAt: (input.now ?? new Date()).toISOString(),
    coverage,
    domainMatrix,
    summary: {
      totalRecordedEvents: totalEventsAllDomains,
      paymentInboxEvents: paymentCount,
      renderingCompletionEvents: renderCount,
      publishingAttemptEvents: publishCount,
      aiMediaCallbackEvents: mediaCount,
      activeSocialConnections: activeSocial,
      failedOrUnknownEvents: totalFailedAllDomains,
      outboundDeliveryConfigured: false,
    },
    pagination: {
      totalCount: filtered.length,
      skip: input.query.skip,
      take: input.query.take,
      hasMore: input.query.skip + paged.length < filtered.length,
      truncated:
        !coverage.complete ||
        filtered.length > paged.length ||
        input.query.skip + paged.length < filtered.length,
    },
    events: paged,
  };
}

const FORBIDDEN_WEBHOOK_KEYS = new Set([
  "signingsecret",
  "passwordhash",
  "accesstokenciphertext",
  "refreshtokenciphertext",
  "uploadsessionciphertext",
  "runtoken",
  "providerrequestid",
  "outputkey",
  "tokenhash",
  "payload",
  "externalid",
]);

export function findForbiddenWebhookFields(
  value: unknown,
  path = "$",
): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((entry, idx) =>
      findForbiddenWebhookFields(entry, `${path}[${idx}]`),
    );
  }
  const hits: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = `${path}.${key}`;
    if (FORBIDDEN_WEBHOOK_KEYS.has(key.toLowerCase())) hits.push(next);
    if (child && typeof child === "object") {
      hits.push(...findForbiddenWebhookFields(child, next));
    }
  }
  return hits;
}

export const WEBHOOKS_CSV_HEADERS = [
  "record_type",
  "id",
  "domain",
  "event_type",
  "source",
  "status",
  "idempotency_key_or_hash",
  "confirmed_or_applied",
  "failed_or_unknown",
  "occurred_at",
] as const;

export function serializeWebhooksCsv(report: WebhooksOverviewReport): string {
  const forbidden = findForbiddenWebhookFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing webhooks CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const rows: string[] = [formatCsvRow([...WEBHOOKS_CSV_HEADERS])];
  rows.push(
    formatCsvRow([
      "metadata",
      report.organizationId,
      report.organizationName,
      `outbound_push=${report.summary.outboundDeliveryConfigured}`,
      "webhook-architecture",
      `events=${report.summary.totalRecordedEvents}`,
      `showing=${report.events.length}/${report.pagination.totalCount} (truncated=${report.pagination.truncated}; coverage_complete=${report.coverage.complete})`,
      report.summary.paymentInboxEvents,
      report.summary.failedOrUnknownEvents,
      report.generatedAt,
    ]),
  );

  for (const ev of report.events) {
    rows.push(
      formatCsvRow([
        "webhook_event",
        ev.id,
        ev.domain,
        ev.eventType,
        ev.providerOrSource,
        ev.status,
        ev.idempotencyKeyOrHash,
        ev.appliedOrConfirmed,
        ev.failedOrUnknown,
        ev.occurredAt,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
