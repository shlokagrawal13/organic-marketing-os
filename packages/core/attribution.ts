import { z } from "zod";
import {
  ANALYTICS_ROLES,
  analyticsWindowQuerySchema,
  formatCsvRow,
} from "./analytics";

export const ATTRIBUTION_ROLES = ANALYTICS_ROLES;

export const ATTRIBUTION_STAGE_ORDER = [
  "CONTENT",
  "ENGAGEMENT",
  "PROFILE_VISIT",
  "WEBSITE",
  "LEAD",
  "CRM",
  "CONVERSION",
  "REVENUE",
] as const;

export type AttributionStageId = (typeof ATTRIBUTION_STAGE_ORDER)[number];

export type AttributionUnavailableReasonCode =
  | "NO_EXTERNAL_METRICS_SYNC"
  | "NO_WEB_TRACKING_CONNECTED"
  | "NO_CRM_INTEGRATION_CONNECTED";

export interface AttributionStageMetric {
  id: AttributionStageId;
  order: number;
  label: string;
  description: string;
  available: boolean;
  status: "AVAILABLE_INTERNAL" | "UNAVAILABLE";
  value: number | null;
  secondaryLabel: string | null;
  secondaryValue: number | null;
  unit: string;
  source: string;
  reasonCode: AttributionUnavailableReasonCode | null;
  note: string;
}

export const ATTRIBUTION_REQUIRED_UTM_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
] as const;

export type RequiredUtmParam = (typeof ATTRIBUTION_REQUIRED_UTM_PARAMS)[number];

export const ATTRIBUTION_OPTIONAL_UTM_PARAMS = ["utm_term"] as const;

export const ATTRIBUTION_READINESS_STATUSES = [
  "READY",
  "PARTIAL",
  "MISSING_UTM",
  "NO_DESTINATION_URL",
] as const;

export type AttributionReadinessStatus =
  (typeof ATTRIBUTION_READINESS_STATUSES)[number];

export const DEFAULT_ATTRIBUTION_TAKE = 15;
export const MAX_ATTRIBUTION_TAKE = 100;
export const MAX_ATTRIBUTION_SCAN_ITEMS = 5000;

export const attributionOverviewQuerySchema = analyticsWindowQuerySchema
  .extend({
    campaignId: z.string().uuid().optional(),
  })
  .strict();

export const attributionItemsQuerySchema = attributionOverviewQuerySchema
  .extend({
    readiness: z.enum(["ALL", ...ATTRIBUTION_READINESS_STATUSES]).optional(),
    cursor: z.string().uuid().optional(),
    take: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_ATTRIBUTION_TAKE)
      .default(DEFAULT_ATTRIBUTION_TAKE),
  })
  .strict();

const utmTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(
    /^[a-zA-Z0-9._:/-]+$/,
    "UTM parameters may only contain letters, digits, ., _, :, /, and -.",
  );

export const attributionUtmPreviewBodySchema = z
  .object({
    destinationUrl: z.string().trim().min(1).max(2048),
    utmSource: utmTokenSchema,
    utmMedium: utmTokenSchema,
    utmCampaign: utmTokenSchema,
    utmContent: utmTokenSchema,
    utmTerm: utmTokenSchema.optional(),
    contentId: z.string().uuid().optional(),
    campaignId: z.string().uuid().optional(),
  })
  .strict();

export type AttributionOverviewQuery = z.output<
  typeof attributionOverviewQuerySchema
>;
export type AttributionItemsQuery = z.output<
  typeof attributionItemsQuerySchema
>;
export type AttributionUtmPreviewBody = z.output<
  typeof attributionUtmPreviewBodySchema
>;

export const CRM_PROVIDERS = [
  "HUBSPOT",
  "SALESFORCE",
  "PIPEDRIVE",
  "WEBHOOK_CRM",
] as const;

export type AttributionCrmProvider = (typeof CRM_PROVIDERS)[number];

export const CRM_LIFECYCLE_STAGES = [
  "LEAD",
  "CRM",
  "CONVERSION",
  "REVENUE",
] as const;

export type CrmLifecycleStage = (typeof CRM_LIFECYCLE_STAGES)[number];

export const ATTRIBUTION_MODELS = [
  "FIRST_TOUCH",
  "LAST_TOUCH",
  "LINEAR",
] as const;

export type AttributionModelType = (typeof ATTRIBUTION_MODELS)[number];

export const ATTRIBUTION_CRM_CONTRACT = {
  version: "2026-12-attribution-crm-v1",
  status: "ARCHITECTURE_READY_NOT_CONNECTED" as const,
  externalCrmConnected: false as const,
  supportedProviders: [...CRM_PROVIDERS],
  stageMapping: [
    {
      stage: "LEAD" as const,
      expectedExternalState: "lead_created",
      requiresCausalPostTimestamp: true,
    },
    {
      stage: "CRM" as const,
      expectedExternalState: "opportunity_or_lifecycle_qualified",
      requiresCausalPostTimestamp: true,
    },
    {
      stage: "CONVERSION" as const,
      expectedExternalState: "deal_closed_won",
      requiresCausalPostTimestamp: true,
    },
    {
      stage: "REVENUE" as const,
      expectedExternalState: "verified_payment_minor_units",
      requiresCausalPostTimestamp: true,
    },
  ],
  supportedModels: [...ATTRIBUTION_MODELS],
  requiredEventFields: [
    "organizationId",
    "provider",
    "externalEventId",
    "stage",
    "occurredAt",
    "currency",
    "amountMinorUnits",
  ],
  invariants: {
    idempotencyKey: "organizationId + provider + externalEventId",
    webhookSignatureHeader: "x-attribution-signature-sha256",
    causalTimestampRule:
      "CRM events occurring before confirmed content publication are classified as INVALID_CAUSAL_ORDER and remain unattributed.",
    currencyIsolationRule:
      "Attributed revenue totals must never be summed across distinct ISO-4217 currencies.",
    piiExclusionPolicy:
      "Raw contact email, phone, fullName, street address, IP address, bearer tokens, and raw credentials are excluded from attribution analytics and exports.",
    billingSeparationRule:
      "Workspace SaaS billing (BillingInvoice / BillingSubscription) is excluded from customer marketing revenue attribution.",
  },
} as const;

const SENSITIVE_QUERY_KEYS = new Set([
  "email",
  "e-mail",
  "mail",
  "phone",
  "mobile",
  "tel",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth",
  "authorization",
  "api_key",
  "apikey",
  "key",
  "secret",
  "client_secret",
  "webhook_secret",
  "password",
  "passwd",
  "pwd",
  "sig",
  "signature",
  "session",
  "session_id",
  "sid",
  "code",
  "state",
  "bearer",
  "cookie",
  "ssn",
]);

const FORBIDDEN_ATTRIBUTION_FIELDS = new Set([
  "email",
  "phone",
  "mobile",
  "fullName",
  "ipAddress",
  "address",
  "authorization",
  "cookie",
  "apiKey",
  "accessToken",
  "refreshToken",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "uploadSessionCiphertext",
  "password",
  "passwordHash",
  "clientSecret",
  "webhookSecret",
  "signature",
  "tokenHash",
  "rawQuery",
  "ctaRaw",
]);

export function findForbiddenAttributionFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenAttributionFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (FORBIDDEN_ATTRIBUTION_FIELDS.has(key)) {
        hits.push(nextPath);
      }
      hits.push(...findForbiddenAttributionFields(nested, nextPath));
    }
  }
  return hits;
}

function normalizeHostname(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, "")
    .trim()
    .toLowerCase();
}

function isDisallowedAttributionHost(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // Reject mapped IPv6 loopback/private or ULA/link-local IPv6
  if (host.includes(":")) {
    if (
      host.startsWith("fe80:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("::ffff:127.") ||
      host.startsWith("::ffff:10.") ||
      host.startsWith("::ffff:192.168.")
    ) {
      return true;
    }
    const mapped172 = /^::ffff:172\.(\d+)\./.exec(host);
    if (mapped172) {
      const oct2 = Number(mapped172[1]);
      if (oct2 >= 16 && oct2 <= 31) return true;
    }
    return false;
  }

  // Reject IPv4 loopback, RFC-1918 private, link-local / cloud metadata, and CGNAT
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

function containsSensitiveParamKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (SENSITIVE_QUERY_KEYS.has(normalized)) return true;
  return (
    normalized.includes("token") ||
    normalized.includes("secret") ||
    normalized.includes("password") ||
    normalized.includes("passwd") ||
    normalized.includes("email") ||
    normalized.includes("phone") ||
    normalized.includes("signature")
  );
}

function sanitizeUrlPathSummary(pathname: string): {
  pathSummary: string;
  redactedPath: boolean;
} {
  let redacted = false;
  const cleanedSegments = pathname.split("/").map((segment) => {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      decoded = segment;
    }
    if (
      decoded.startsWith("@") ||
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(decoded)
    ) {
      redacted = true;
      return "[redacted]";
    }
    return segment;
  });
  return {
    pathSummary: cleanedSegments.join("/") || "/",
    redactedPath: redacted,
  };
}

export interface SanitizedDestinationUrlSummary {
  origin: string;
  pathSummary: string;
  isHttps: boolean;
  utmFieldsPresent: RequiredUtmParam[];
  missingUtmFields: RequiredUtmParam[];
  utmValues: Partial<Record<RequiredUtmParam | "utm_term", string>>;
  hadSensitiveParamsRedacted: boolean;
}

export interface ContentAttributionLinkAudit {
  readinessStatus: AttributionReadinessStatus;
  detectedUrlCount: number;
  rejectedUnsafeUrlCount: number;
  hadSensitiveDataRedacted: boolean;
  sanitizedLinks: SanitizedDestinationUrlSummary[];
  utmFieldsPresent: RequiredUtmParam[];
  missingUtmFields: RequiredUtmParam[];
}

function collectStringsFromJson(
  value: unknown,
  out: string[],
  depth = 0,
): void {
  if (depth > 5 || out.length >= 64) return;
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStringsFromJson(item, out, depth + 1);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectStringsFromJson(val, out, depth + 1);
    }
  }
}

function extractRawUrlCandidates(texts: readonly string[]): string[] {
  const seen = new Set<string>();
  const urlRegex = /\bhttps?:\/\/[^\s"'<>`)\]]+/gi;
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(urlRegex)) {
      const cleaned = match[0].replace(/[.,;!?]+$/, "");
      if (cleaned.length <= 2048) {
        seen.add(cleaned);
      }
      if (seen.size >= 20) break;
    }
    if (seen.size >= 20) break;
  }
  return Array.from(seen);
}

/**
 * Extracts public HTTPS/HTTP destination URLs from content CTA/body/snapshots,
 * rejecting local/private SSRF targets and stripping credentials, emails, @handles,
 * and sensitive query params before projecting UTM readiness metadata.
 */
export function inspectContentAttributionReadiness(input: {
  cta?: string | null;
  body?: string | null;
  snapshot?: unknown;
  policySnapshot?: unknown;
}): ContentAttributionLinkAudit {
  const candidateStrings: string[] = [];
  if (typeof input.cta === "string" && input.cta.trim()) {
    candidateStrings.push(input.cta);
  }
  if (typeof input.body === "string" && input.body.trim()) {
    candidateStrings.push(input.body);
  }
  collectStringsFromJson(input.snapshot, candidateStrings);
  collectStringsFromJson(input.policySnapshot, candidateStrings);

  const rawUrls = extractRawUrlCandidates(candidateStrings);
  const sanitizedLinks: SanitizedDestinationUrlSummary[] = [];
  let rejectedUnsafeUrlCount = 0;
  let hadSensitiveDataRedacted = false;

  for (const rawUrl of rawUrls) {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      rejectedUnsafeUrlCount += 1;
      continue;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      rejectedUnsafeUrlCount += 1;
      continue;
    }
    if (isDisallowedAttributionHost(parsed.hostname)) {
      rejectedUnsafeUrlCount += 1;
      continue;
    }

    let redactedThisUrl = false;
    if (parsed.username || parsed.password) {
      redactedThisUrl = true;
    }

    const { pathSummary, redactedPath } = sanitizeUrlPathSummary(
      parsed.pathname,
    );
    if (redactedPath) {
      redactedThisUrl = true;
    }

    const utmValues: Partial<Record<RequiredUtmParam | "utm_term", string>> =
      {};
    const utmFieldsPresent: RequiredUtmParam[] = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      const lowerKey = k.trim().toLowerCase();
      if (containsSensitiveParamKey(lowerKey)) {
        redactedThisUrl = true;
        continue;
      }
      const trimmedVal = v.trim();
      if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(trimmedVal)) {
        redactedThisUrl = true;
        continue;
      }
      if (
        (ATTRIBUTION_REQUIRED_UTM_PARAMS as readonly string[]).includes(
          lowerKey,
        ) &&
        trimmedVal.length > 0 &&
        trimmedVal.length <= 120
      ) {
        const paramKey = lowerKey as RequiredUtmParam;
        if (!utmFieldsPresent.includes(paramKey)) {
          utmFieldsPresent.push(paramKey);
        }
        utmValues[paramKey] = trimmedVal;
      } else if (
        lowerKey === "utm_term" &&
        trimmedVal.length > 0 &&
        trimmedVal.length <= 120
      ) {
        utmValues.utm_term = trimmedVal;
      }
    }

    if (redactedThisUrl) {
      hadSensitiveDataRedacted = true;
    }

    const missingUtmFields = ATTRIBUTION_REQUIRED_UTM_PARAMS.filter(
      (param) => !utmFieldsPresent.includes(param),
    );

    sanitizedLinks.push({
      origin: `${parsed.protocol}//${parsed.host.toLowerCase()}`,
      pathSummary,
      isHttps: parsed.protocol === "https:",
      utmFieldsPresent,
      missingUtmFields,
      utmValues,
      hadSensitiveParamsRedacted: redactedThisUrl,
    });
  }

  const unionUtms = new Set<RequiredUtmParam>();
  for (const link of sanitizedLinks) {
    if (link.isHttps) {
      for (const utm of link.utmFieldsPresent) {
        unionUtms.add(utm);
      }
    }
  }

  const bestHttpsLink = sanitizedLinks.find(
    (link) =>
      link.isHttps &&
      link.utmFieldsPresent.length === ATTRIBUTION_REQUIRED_UTM_PARAMS.length,
  );
  const bestAnyHttps = sanitizedLinks.find((link) => link.isHttps);

  const utmFieldsPresent = bestHttpsLink
    ? [...bestHttpsLink.utmFieldsPresent]
    : bestAnyHttps
      ? ATTRIBUTION_REQUIRED_UTM_PARAMS.filter((p) => unionUtms.has(p))
      : [];
  const missingUtmFields = ATTRIBUTION_REQUIRED_UTM_PARAMS.filter(
    (p) => !utmFieldsPresent.includes(p),
  );

  let readinessStatus: AttributionReadinessStatus = "NO_DESTINATION_URL";
  if (bestHttpsLink) {
    readinessStatus = "READY";
  } else if (bestAnyHttps) {
    readinessStatus = utmFieldsPresent.length > 0 ? "PARTIAL" : "MISSING_UTM";
  } else if (sanitizedLinks.some((link) => !link.isHttps)) {
    // Plain HTTP URLs cannot be promoted as HTTPS attribution-ready destinations
    readinessStatus = "MISSING_UTM";
  }

  return {
    readinessStatus,
    detectedUrlCount: sanitizedLinks.length,
    rejectedUnsafeUrlCount,
    hadSensitiveDataRedacted,
    sanitizedLinks,
    utmFieldsPresent,
    missingUtmFields,
  };
}

export function buildTrackedAttributionUrl(
  rawInput: AttributionUtmPreviewBody,
): {
  url: string;
  sanitizedOrigin: string;
  utmFieldsApplied: string[];
  note: string;
} {
  const input = attributionUtmPreviewBodySchema.parse(rawInput);
  let parsed: URL;
  try {
    parsed = new URL(input.destinationUrl);
  } catch {
    throw new Error("Destination URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Destination URL must use https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Destination URL must not embed credentials.");
  }
  if (isDisallowedAttributionHost(parsed.hostname)) {
    throw new Error(
      "Destination URL cannot target localhost or private/internal network hosts.",
    );
  }

  const { redactedPath } = sanitizeUrlPathSummary(parsed.pathname);
  if (redactedPath) {
    throw new Error(
      "Destination URL path cannot contain @handles or email addresses.",
    );
  }

  for (const [k, v] of parsed.searchParams.entries()) {
    if (
      containsSensitiveParamKey(k) ||
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(v)
    ) {
      throw new Error(
        `Destination URL contains a disallowed sensitive or PII query parameter ("${k}").`,
      );
    }
  }

  parsed.searchParams.set("utm_source", input.utmSource);
  parsed.searchParams.set("utm_medium", input.utmMedium);
  parsed.searchParams.set("utm_campaign", input.utmCampaign);
  parsed.searchParams.set("utm_content", input.utmContent);
  const utmFieldsApplied = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
  ];
  if (input.utmTerm) {
    parsed.searchParams.set("utm_term", input.utmTerm);
    utmFieldsApplied.push("utm_term");
  }
  parsed.hash = "";

  const rendered = parsed.toString();
  if (rendered.length > 2048) {
    throw new Error("Tracked attribution URL exceeds 2048 character limit.");
  }

  return {
    url: rendered,
    sanitizedOrigin: `${parsed.protocol}//${parsed.host.toLowerCase()}`,
    utmFieldsApplied,
    note: "Preview only. Clicks and downstream leads are still unavailable until web tracking and a CRM connector are configured.",
  };
}

export function buildAttributionStages(internal: {
  contentCreated: number;
  approvedContent: number;
  succeededRenders: number;
  preparedIntents: number;
  confirmedPublications: number;
}): AttributionStageMetric[] {
  return [
    {
      id: "CONTENT",
      order: 1,
      label: "Content",
      description:
        "Workspace content items and confirmed platform publication records inside the selected scope.",
      available: true,
      status: "AVAILABLE_INTERNAL",
      value: internal.confirmedPublications,
      secondaryLabel: "Content items in scope",
      secondaryValue: internal.contentCreated,
      unit: "confirmed_posts",
      source:
        "PostgreSQL ContentItem, RenderJob, PublicationIntent, PublicationAttempt (CONFIRMED)",
      reasonCode: null,
      note: `${internal.approvedContent} approved, ${internal.succeededRenders} rendered, ${internal.preparedIntents} prepared intents, ${internal.confirmedPublications} confirmed publications (schedules never counted as published).`,
    },
    {
      id: "ENGAGEMENT",
      order: 2,
      label: "Engagement",
      description:
        "External views, likes, comments, shares, watch time, and saves synced from connected platforms.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "events",
      source: "External platform analytics sync (not connected)",
      reasonCode: "NO_EXTERNAL_METRICS_SYNC",
      note: "Unavailable: no external platform analytics sync is connected.",
    },
    {
      id: "PROFILE_VISIT",
      order: 3,
      label: "Profile Visit",
      description:
        "Account and channel profile visits originating from published content.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "visits",
      source: "External channel insights API (not connected)",
      reasonCode: "NO_EXTERNAL_METRICS_SYNC",
      note: "Unavailable: platform profile-visit telemetry is not connected.",
    },
    {
      id: "WEBSITE",
      order: 4,
      label: "Website",
      description:
        "Attributed landing-page sessions and outbound UTM clicks on campaign links.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "sessions",
      source: "External web / UTM tracker (not connected)",
      reasonCode: "NO_WEB_TRACKING_CONNECTED",
      note: "Unavailable: website referral analytics are not connected. See UTM readiness below for destination-link preparation.",
    },
    {
      id: "LEAD",
      order: 5,
      label: "Lead",
      description:
        "Captured marketing leads linked to attributed content or UTM touchpoints.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "leads",
      source: "Future CRM integration (not connected)",
      reasonCode: "NO_CRM_INTEGRATION_CONNECTED",
      note: "Unavailable: no CRM lead capture connector is enabled.",
    },
    {
      id: "CRM",
      order: 6,
      label: "CRM",
      description:
        "CRM contact/opportunity qualification stages associated with prior attributed touchpoints.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "opportunities",
      source: "Future CRM integration (not connected)",
      reasonCode: "NO_CRM_INTEGRATION_CONNECTED",
      note: "Unavailable: CRM lifecycle synchronization is pending integration.",
    },
    {
      id: "CONVERSION",
      order: 7,
      label: "Conversion",
      description:
        "Closed-won conversions linked causally to workspace content published prior to conversion.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "conversions",
      source: "Future CRM integration (not connected)",
      reasonCode: "NO_CRM_INTEGRATION_CONNECTED",
      note: "Unavailable: CRM conversion events are not connected.",
    },
    {
      id: "REVENUE",
      order: 8,
      label: "Revenue",
      description:
        "Attributed customer revenue isolated by ISO currency, strictly separate from SaaS workspace billing.",
      available: false,
      status: "UNAVAILABLE",
      value: null,
      secondaryLabel: null,
      secondaryValue: null,
      unit: "minor_units",
      source: "Future CRM integration (not connected)",
      reasonCode: "NO_CRM_INTEGRATION_CONNECTED",
      note: "Unavailable: attributed revenue cannot be claimed without connected CRM conversion data.",
    },
  ];
}

export interface AttributionContentTouchpointCandidate {
  id: string;
  organizationId: string;
  confirmedAt: Date | null;
  providerPostIds?: readonly string[];
}

export interface CrmAttributionEventCandidate {
  organizationId: string;
  provider: AttributionCrmProvider;
  externalEventId: string;
  stage: CrmLifecycleStage;
  occurredAt: Date;
  currency: string;
  amountMinorUnits: number;
  contentId?: string | null;
  utmContent?: string | null;
  providerPostId?: string | null;
}

export type CrmMatchResult =
  | {
      matched: true;
      matchedBy: "contentId" | "utmContent" | "providerPostId";
      contentId: string;
    }
  | {
      matched: false;
      reason:
        | "TENANT_MISMATCH"
        | "UNCONFIRMED_PUBLICATION"
        | "INVALID_CAUSAL_ORDER"
        | "INVALID_AMOUNT"
        | "UNATTRIBUTED";
    };

/**
 * Pure deterministic matcher enforcing tenant isolation, confirmed publication status,
 * non-negative amounts, and causal ordering (CRM event timestamp >= confirmed publication).
 */
export function matchCrmTouchpointToContent(
  event: CrmAttributionEventCandidate,
  candidates: readonly AttributionContentTouchpointCandidate[],
): CrmMatchResult {
  if (!Number.isInteger(event.amountMinorUnits) || event.amountMinorUnits < 0) {
    return { matched: false, reason: "INVALID_AMOUNT" };
  }

  let matchedCandidate: AttributionContentTouchpointCandidate | undefined;
  let matchedBy: "contentId" | "utmContent" | "providerPostId" | undefined;

  if (event.contentId) {
    matchedCandidate = candidates.find((c) => c.id === event.contentId);
    matchedBy = "contentId";
  }
  if (!matchedCandidate && event.utmContent) {
    matchedCandidate = candidates.find((c) => c.id === event.utmContent);
    matchedBy = "utmContent";
  }
  if (!matchedCandidate && event.providerPostId) {
    matchedCandidate = candidates.find((c) =>
      c.providerPostIds?.includes(event.providerPostId!),
    );
    matchedBy = "providerPostId";
  }

  if (!matchedCandidate || !matchedBy) {
    return { matched: false, reason: "UNATTRIBUTED" };
  }
  if (matchedCandidate.organizationId !== event.organizationId) {
    return { matched: false, reason: "TENANT_MISMATCH" };
  }
  if (!matchedCandidate.confirmedAt) {
    return { matched: false, reason: "UNCONFIRMED_PUBLICATION" };
  }
  if (event.occurredAt.getTime() < matchedCandidate.confirmedAt.getTime()) {
    return { matched: false, reason: "INVALID_CAUSAL_ORDER" };
  }

  return {
    matched: true,
    matchedBy,
    contentId: matchedCandidate.id,
  };
}

/**
 * Allocates integer minor-unit attributed revenue across ordered causal touchpoints
 * using exact remainder assignment so totals reconcile cleanly without float drift.
 */
export function allocateMultiTouchRevenue(input: {
  totalMinorUnits: number;
  currency: string;
  model: AttributionModelType;
  orderedTouchContentIds: readonly string[];
}): Array<{
  contentId: string;
  currency: string;
  allocatedMinorUnits: number;
}> {
  if (
    !Number.isInteger(input.totalMinorUnits) ||
    input.totalMinorUnits < 0 ||
    !/^[A-Z]{3}$/.test(input.currency)
  ) {
    throw new Error(
      "Attribution revenue allocation requires a non-negative integer minor-unit amount and 3-letter ISO currency.",
    );
  }
  const touches = input.orderedTouchContentIds.filter(
    (id) => typeof id === "string" && id.trim().length > 0,
  );
  if (touches.length === 0) {
    return [];
  }
  if (input.model === "FIRST_TOUCH") {
    return touches.map((contentId, idx) => ({
      contentId,
      currency: input.currency,
      allocatedMinorUnits: idx === 0 ? input.totalMinorUnits : 0,
    }));
  }
  if (input.model === "LAST_TOUCH") {
    const lastIdx = touches.length - 1;
    return touches.map((contentId, idx) => ({
      contentId,
      currency: input.currency,
      allocatedMinorUnits: idx === lastIdx ? input.totalMinorUnits : 0,
    }));
  }

  const baseShare = Math.floor(input.totalMinorUnits / touches.length);
  const remainder = input.totalMinorUnits % touches.length;
  return touches.map((contentId, idx) => ({
    contentId,
    currency: input.currency,
    allocatedMinorUnits: baseShare + (idx < remainder ? 1 : 0),
  }));
}

export const ATTRIBUTION_CSV_HEADERS = [
  "section",
  "record_type",
  "scope_or_id",
  "window_or_timestamp",
  "status_or_role",
  "title_or_label",
  "readiness_or_availability",
  "metric_1_label",
  "metric_1_value",
  "metric_2_label",
  "metric_2_value",
  "notes",
] as const;

export interface AttributionCsvReportInput {
  readOnly: boolean;
  scope: string;
  generatedAt: string;
  role: string;
  window: { startDate: string | null; endDate: string | null };
  campaignFilter: { id: string | null; name: string | null };
  readinessFilter: string;
  availability?: {
    activeSocialConnections?: number;
    externalAnalyticsConnected?: boolean;
    externalCrmConnected?: boolean;
  };
  coverage: {
    totalMatchingItems: number;
    scannedItems: number;
    truncated: boolean;
    scanLimit: number;
  };
  stages: AttributionStageMetric[];
  readinessSummary: {
    total: number;
    ready: number;
    partial: number;
    missingUtm: number;
    noDestinationUrl: number;
    confirmedPublications: number;
    rejectedUnsafeUrlCount: number;
  };
  items: {
    loadedCount: number;
    totalCount: number;
    nextCursor: string | null;
    rows: Array<{
      id: string;
      title: string;
      platform: string;
      status: string;
      campaignName: string | null;
      createdAt: string;
      confirmedPublicationCount: number;
      latestConfirmedAt: string | null;
      readinessStatus: AttributionReadinessStatus;
      sanitizedOrigins: string[];
      utmFieldsPresent: string[];
      missingUtmFields: string[];
      downstreamStagesAvailable: boolean;
    }>;
  };
}

export function serializeAttributionCsvReport(
  report: AttributionCsvReportInput,
): string {
  const forbidden = findForbiddenAttributionFields(report);
  if (forbidden.length > 0) {
    throw new Error(
      `Refusing attribution CSV export with forbidden fields: ${forbidden.join(", ")}`,
    );
  }

  const windowLabel =
    report.window.startDate || report.window.endDate
      ? `${report.window.startDate ?? "beginning"} to ${report.window.endDate ?? "now"}`
      : "all-recorded-activity";
  const rows: string[] = [formatCsvRow(ATTRIBUTION_CSV_HEADERS)];

  rows.push(
    formatCsvRow([
      "metadata",
      "attribution_report",
      report.scope,
      windowLabel,
      report.role,
      `Generated ${report.generatedAt}`,
      report.coverage.truncated ? "PARTIAL_SCAN" : "COMPLETE_SCAN",
      "scanned_of_total",
      `${report.coverage.scannedItems}/${report.coverage.totalMatchingItems}`,
      "items_loaded_of_total",
      `${report.items.loadedCount}/${report.items.totalCount}`,
      `campaign=${report.campaignFilter.name || report.campaignFilter.id || "all"}; readiness_filter=${report.readinessFilter}; next_cursor=${report.items.nextCursor ?? "none"}`,
    ]),
  );

  for (const stage of report.stages) {
    rows.push(
      formatCsvRow([
        "stages",
        "funnel_stage",
        stage.id,
        windowLabel,
        stage.status,
        stage.label,
        stage.available ? "AVAILABLE" : "UNAVAILABLE",
        stage.unit,
        stage.value === null ? "Unavailable" : stage.value,
        stage.secondaryLabel ?? "reason_code",
        stage.secondaryValue ?? stage.reasonCode ?? "",
        stage.note,
      ]),
    );
  }

  const linkedChannelNote = (() => {
    const avail = report.availability;
    if (!avail) return "";
    if (
      avail.externalAnalyticsConnected !== undefined &&
      avail.externalAnalyticsConnected !== false
    ) {
      throw new Error(
        "Refusing attribution CSV export with contradictory externalAnalyticsConnected value.",
      );
    }
    if (
      avail.externalCrmConnected !== undefined &&
      avail.externalCrmConnected !== false
    ) {
      throw new Error(
        "Refusing attribution CSV export with contradictory externalCrmConnected value.",
      );
    }
    if (avail.activeSocialConnections !== undefined) {
      if (
        avail.externalAnalyticsConnected !== false ||
        avail.externalCrmConnected !== false
      ) {
        throw new Error(
          "Attribution CSV requires explicit external availability for linked channel counts.",
        );
      }
      if (
        !Number.isSafeInteger(avail.activeSocialConnections) ||
        avail.activeSocialConnections < 0
      ) {
        throw new Error(
          "Refusing attribution CSV export with invalid activeSocialConnections count.",
        );
      }
      return ` linked_non_revoked_channels=${avail.activeSocialConnections} (all-time workspace count; readiness_unverified; external_analytics=false; external_crm=false).`;
    }
    return "";
  })();

  rows.push(
    formatCsvRow([
      "readiness_summary",
      "utm_audit",
      report.campaignFilter.id ?? "workspace",
      windowLabel,
      report.coverage.truncated ? "PARTIAL_SCAN" : "COMPLETE_SCAN",
      "Workspace destination link & UTM readiness",
      `READY=${report.readinessSummary.ready}; PARTIAL=${report.readinessSummary.partial}; MISSING_UTM=${report.readinessSummary.missingUtm}; NO_URL=${report.readinessSummary.noDestinationUrl}`,
      "confirmed_publications",
      report.readinessSummary.confirmedPublications,
      "rejected_unsafe_urls",
      report.readinessSummary.rejectedUnsafeUrlCount,
      `External engagement, web clicks, leads, CRM stages, conversions, and revenue remain Unavailable without connected tracking.${linkedChannelNote}`,
    ]),
  );

  rows.push(
    formatCsvRow([
      "crm_contract",
      "architecture_spec",
      ATTRIBUTION_CRM_CONTRACT.version,
      windowLabel,
      ATTRIBUTION_CRM_CONTRACT.status,
      "Future CRM integration contract",
      "externalCrmConnected=false",
      "supported_providers",
      ATTRIBUTION_CRM_CONTRACT.supportedProviders.join("; "),
      "supported_models",
      ATTRIBUTION_CRM_CONTRACT.supportedModels.join("; "),
      `${ATTRIBUTION_CRM_CONTRACT.invariants.causalTimestampRule} ${ATTRIBUTION_CRM_CONTRACT.invariants.billingSeparationRule}`,
    ]),
  );

  const pageCompleteness = report.items.nextCursor
    ? `partial_cursor_page (${report.items.loadedCount}/${report.items.totalCount})`
    : `complete_page_set (${report.items.loadedCount}/${report.items.totalCount})`;
  for (const item of report.items.rows) {
    rows.push(
      formatCsvRow([
        "content_items",
        "attribution_row",
        item.id,
        item.latestConfirmedAt ?? item.createdAt,
        item.status,
        item.title,
        item.readinessStatus,
        "confirmed_publications",
        item.confirmedPublicationCount,
        "downstream_available",
        item.downstreamStagesAvailable,
        `platform=${item.platform}; campaign=${item.campaignName ?? "none"}; origins=${item.sanitizedOrigins.join(" | ") || "none"}; utm_present=${item.utmFieldsPresent.join(",") || "none"}; utm_missing=${item.missingUtmFields.join(",") || "none"}; completeness=${pageCompleteness}`,
      ]),
    );
  }

  return `\uFEFF${rows.join("\r\n")}\r\n`;
}
