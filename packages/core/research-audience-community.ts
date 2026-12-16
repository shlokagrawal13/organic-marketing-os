import { z } from "zod";
import {
  evaluateResearchRecordView,
  isValidCalendarDateString,
  type EvaluableResearchRow,
  type ResearchTemporalScope,
} from "./research-explorer";
import { communitySignals } from "./research-insight";
import { canonicalTrendSourceIdentity } from "./research-trends";

export const AUDIENCE_COMMUNITY_CATEGORIES = ["AUDIENCE", "COMMUNITY"] as const;
export type AudienceCommunityCategory =
  (typeof AUDIENCE_COMMUNITY_CATEGORIES)[number];

export const COMMUNITY_SIGNALS = communitySignals;
export type CommunitySignalType = (typeof COMMUNITY_SIGNALS)[number];

export const MAX_AUDIENCE_COMMUNITY_SCAN = 1000;

export interface ResearchAudienceCommunityFilters {
  category: AudienceCommunityCategory | "";
  signal: CommunitySignalType | "";
  topic: string;
  market: string;
  language: string;
  observedFrom: string;
  observedTo: string;
}

export const EMPTY_AUDIENCE_COMMUNITY_FILTERS: ResearchAudienceCommunityFilters =
  {
    category: "",
    signal: "",
    topic: "",
    market: "",
    language: "",
    observedFrom: "",
    observedTo: "",
  };

const optionalTrimmedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .optional()
    .transform((value) => (value ? value : undefined));

const optionalCalendarDate = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value ? value : undefined))
  .refine(
    (value) => value === undefined || isValidCalendarDateString(value),
    "Use a real Gregorian calendar date in YYYY-MM-DD format.",
  );

const optionalAcCategory = z
  .union([z.literal(""), z.enum(AUDIENCE_COMMUNITY_CATEGORIES)])
  .optional()
  .transform((value) => (value ? value : undefined));

const optionalSignal = z
  .union([z.literal(""), z.enum(COMMUNITY_SIGNALS)])
  .optional()
  .transform((value) => (value ? value : undefined));

export const researchAudienceCommunityQuerySchema = z
  .object({
    category: optionalAcCategory,
    signal: optionalSignal,
    topic: optionalTrimmedText(200),
    market: optionalTrimmedText(100),
    language: optionalTrimmedText(80),
    observedFrom: optionalCalendarDate,
    observedTo: optionalCalendarDate,
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      val.observedFrom &&
      val.observedTo &&
      val.observedFrom > val.observedTo
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["observedFrom"],
        message: "Start observation date cannot be later than end date.",
      });
    }
  });

export type ResearchAudienceCommunityQuery = z.infer<
  typeof researchAudienceCommunityQuerySchema
>;

export function buildAudienceCommunityQueryString(
  filters: ResearchAudienceCommunityFilters,
): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.signal) params.set("signal", filters.signal);
  if (filters.topic.trim()) params.set("topic", filters.topic.trim());
  if (filters.market.trim()) params.set("market", filters.market.trim());
  if (filters.language.trim()) params.set("language", filters.language.trim());
  if (filters.observedFrom.trim())
    params.set("observedFrom", filters.observedFrom.trim());
  if (filters.observedTo.trim())
    params.set("observedTo", filters.observedTo.trim());
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "accesstoken",
  "idtoken",
  "refreshtoken",
  "authtoken",
  "auth",
  "authorization",
  "apikey",
  "key",
  "secret",
  "clientsecret",
  "password",
  "passwd",
  "pwd",
  "pass",
  "passphrase",
  "session",
  "sessionid",
  "sid",
  "jsessionid",
  "phpsessid",
  "sig",
  "signature",
  "hmac",
  "code",
  "otp",
  "pin",
  "jwt",
  "bearer",
  "cookie",
  "cookies",
  "credential",
  "credentials",
  "email",
  "emailaddress",
  "mail",
  "mailto",
  "e",
  "phone",
  "phonenumber",
  "telephone",
  "tel",
  "mobile",
  "cell",
  "fax",
  "contact",
  "ssn",
  "socialsecurity",
  "taxid",
  "tin",
  "ein",
  "dob",
  "birthdate",
  "address",
  "street",
  "postal",
  "zip",
  "zipcode",
  "user",
  "username",
  "userid",
  "useremail",
  "handle",
  "screenname",
  "account",
  "member",
  "memberid",
  "authorhandle",
  "authoremail",
  "replyto",
  "assignee",
  "owner",
  "reviewer",
  "actor",
  "privatekey",
  "webhook",
  "utmemail",
  "subscriber",
  "subscriberid",
  "recipient",
  "to",
  "from",
  "cc",
  "bcc",
]);

const SENSITIVE_KEY_PART_RE =
  /(^|[_.-])(token|secret|password|passwd|pwd|auth|apikey|api_key|email|mail|phone|tel|mobile|handle|credential|session|sid|sig|signature|jwt|bearer|ssn|private)([_.-]|$)/i;

function decodeUriLayers(raw: string, maxDepth = 3): string[] {
  const layers = [raw];
  let current = raw;
  for (let i = 0; i < maxDepth; i += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      layers.push(next);
      current = next;
    } catch {
      break;
    }
  }
  return layers;
}

function isSensitiveQueryKey(key: string): boolean {
  const layers = decodeUriLayers(key);
  for (const candidate of layers) {
    const normalized = candidate
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (SENSITIVE_QUERY_KEYS.has(normalized)) return true;
    if (SENSITIVE_KEY_PART_RE.test(candidate.trim())) return true;
  }
  return false;
}

function containsFormattedPhone(text: string): boolean {
  const matches = text.match(
    /(?<![\d-])(?:\+\d[\d\s().-]{7,}\d|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})(?![\d-])/g,
  );
  if (!matches) return false;
  return matches.some((match) => {
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(match.trim())) return false;
    const digits = match.replace(/\D/g, "");
    return digits.length >= 9 && digits.length <= 15;
  });
}

function scrubTextTokensInternal(value: string): {
  cleaned: string;
  redactedCount: number;
} {
  let redactedCount = 0;
  let cleaned = value;

  // Strip mailto/tel URIs (including encoded %40 / %3A forms)
  cleaned = cleaned.replace(/(?:mailto|tel)(?::|%3a)[^\s<>)"']+/gi, (m) => {
    redactedCount++;
    return m.toLowerCase().startsWith("tel")
      ? "[redacted phone]"
      : "[redacted email]";
  });

  // Bearer tokens & JWT payloads
  cleaned = cleaned.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, () => {
    redactedCount++;
    return "[redacted token]";
  });
  cleaned = cleaned.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    () => {
      redactedCount++;
      return "[redacted token]";
    },
  );

  // Email addresses (raw & percent-encoded @)
  cleaned = cleaned.replace(
    /[A-Za-z0-9._%+-]+(?:@|%40|%2540)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi,
    () => {
      redactedCount++;
      return "[redacted email]";
    },
  );

  // Social @handles (raw & percent-encoded @ preceded by start, whitespace, or delimiters)
  cleaned = cleaned.replace(
    /(^|[\s(/~:,=])(?:@|%40|%2540)[A-Za-z0-9_.-]{2,}/gi,
    (_, prefix) => {
      redactedCount++;
      return `${prefix}[redacted handle]`;
    },
  );

  // Phone-like patterns with >= 9 digits overall while leaving YYYY-MM-DD dates intact
  cleaned = cleaned.replace(
    /(?<![\d-])(?:\+?\d[\d\s().-]{7,}\d)(?![\d-])/g,
    (match) => {
      if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(match.trim())) {
        return match;
      }
      const digits = match.replace(/\D/g, "");
      if (digits.length >= 9 && digits.length <= 15) {
        redactedCount++;
        return "[redacted phone]";
      }
      return match;
    },
  );

  return { cleaned, redactedCount };
}

function containsSensitiveValue(value: string): boolean {
  const layers = decodeUriLayers(value);
  for (const layer of layers) {
    const tokenScan = scrubTextTokensInternal(layer);
    if (tokenScan.redactedCount > 0) return true;
    if (containsFormattedPhone(layer)) return true;
    if (/^[A-Za-z0-9_-]{0,8}https?:\/\//i.test(layer.trim())) {
      const inner = layer.trim().match(/https?:\/\/\S+/i)?.[0];
      if (inner) {
        const innerCheck = projectPrivacySafeUrl(inner, {
          allowHttp: true,
          depth: 1,
        });
        if (innerCheck.redactedCount > 0 || !innerCheck.url) return true;
      }
    }
    try {
      if (/^https?:\/\//i.test(layer.trim())) {
        const nested = new URL(layer.trim());
        if (nested.username || nested.password) return true;
      }
    } catch {}
  }
  return false;
}

function scrubPathSegment(segment: string): {
  segment: string;
  redactedCount: number;
} {
  if (!segment) return { segment, redactedCount: 0 };
  const layers = decodeUriLayers(segment);
  let count = 0;

  // Inspect deeply decoded text first, falling back to cleaned placeholder segments
  const deepest = layers[layers.length - 1]!;
  if (
    /(?:^|\/)mailto:/i.test(deepest) ||
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/i.test(deepest)
  ) {
    return { segment: "redacted-email", redactedCount: 1 };
  }
  if (/^~?@[A-Za-z0-9_.-]{2,}$/.test(deepest.trim())) {
    return { segment: "redacted-handle", redactedCount: 1 };
  }
  if (containsFormattedPhone(deepest) || /^tel:/i.test(deepest)) {
    return { segment: "redacted-phone", redactedCount: 1 };
  }

  let updated = deepest;
  const emailInSeg = updated.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    () => {
      count += 1;
      return "redacted-email";
    },
  );
  const handleInSeg = emailInSeg.replace(
    /(^|[\s~:=_-])@[A-Za-z0-9_.-]{2,}/g,
    (_, prefix) => {
      count += 1;
      return `${prefix}redacted-handle`;
    },
  );
  if (count > 0) {
    return {
      segment: encodeURIComponent(handleInSeg),
      redactedCount: count,
    };
  }
  if (
    layers.some((layer) => scrubTextTokensInternal(layer).redactedCount > 0)
  ) {
    return { segment: "redacted", redactedCount: 1 };
  }
  return { segment, redactedCount: 0 };
}

function projectPrivacySafeUrl(
  value: string | null,
  options: { allowHttp?: boolean; depth?: number } = {},
): { url: string | null; redactedCount: number } {
  if (!value) return { url: null, redactedCount: 0 };
  const depth = options.depth ?? 0;
  try {
    const parsed = new URL(value.trim());
    if (
      parsed.protocol !== "https:" &&
      !(options.allowHttp && parsed.protocol === "http:")
    ) {
      return { url: null, redactedCount: 0 };
    }
    let redactedCount = 0;

    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      redactedCount += 1;
    }

    if (parsed.pathname && parsed.pathname !== "/") {
      const segments = parsed.pathname.split("/");
      const nextSegments = segments.map((seg) => {
        const res = scrubPathSegment(seg);
        redactedCount += res.redactedCount;
        return res.segment;
      });
      parsed.pathname = nextSegments.join("/");
    }

    const originalParams = Array.from(parsed.searchParams.entries());
    if (originalParams.length > 0) {
      const nextSearch = new URLSearchParams();
      for (const [key, rawVal] of originalParams) {
        if (isSensitiveQueryKey(key)) {
          redactedCount += 1;
          continue;
        }
        const valLayers = decodeUriLayers(rawVal);
        const nestedHttpLayer = valLayers.find((layer) =>
          /^https?:\/\//i.test(layer.trim()),
        );
        if (nestedHttpLayer && depth < 2) {
          const nested = projectPrivacySafeUrl(nestedHttpLayer, {
            allowHttp: true,
            depth: depth + 1,
          });
          redactedCount += nested.redactedCount;
          if (nested.url) {
            nextSearch.append(key, nested.url);
          } else {
            redactedCount += 1;
          }
          continue;
        }
        if (containsSensitiveValue(rawVal)) {
          redactedCount += 1;
          continue;
        }
        nextSearch.append(key, rawVal);
      }
      const encodedSearch = nextSearch.toString();
      parsed.search = encodedSearch ? `?${encodedSearch}` : "";
    }

    if (parsed.hash) {
      const rawFrag = parsed.hash.slice(1);
      const fragLayers = decodeUriLayers(rawFrag);
      const hasSensitiveParamInHash = fragLayers.some((layer) => {
        if (
          /(?:^|[&?;])(token|access_token|id_token|refresh_token|auth|authorization|api_key|apikey|secret|password|passwd|pwd|session|sid|email|mail|phone|handle|jwt|bearer)=/i.test(
            layer,
          )
        ) {
          return true;
        }
        return containsSensitiveValue(layer);
      });
      if (hasSensitiveParamInHash) {
        parsed.hash = "";
        redactedCount += 1;
      }
    }

    return { url: parsed.href, redactedCount };
  } catch {
    return { url: null, redactedCount: 0 };
  }
}

/**
 * Redacts personal contact identifiers (emails, phone numbers, social @handles),
 * credentials/tokens, encoded variants, and sensitive inline URL query/path segments
 * before surfacing team-recorded insights in Q&A summaries.
 */
export function scrubPersonalDetails(value: string): {
  cleaned: string;
  redactedCount: number;
} {
  let redactedCount = 0;
  let cleaned = value.replace(/https?:\/\/[^\s<>"')]+/gi, (rawMatch) => {
    const trailing = rawMatch.match(/[.,;!?]+$/)?.[0] ?? "";
    const matchedUrl = trailing
      ? rawMatch.slice(0, rawMatch.length - trailing.length)
      : rawMatch;
    const projected = projectPrivacySafeUrl(matchedUrl, { allowHttp: true });
    if (projected.url && projected.url !== matchedUrl) {
      redactedCount += Math.max(1, projected.redactedCount);
      return `${projected.url}${trailing}`;
    }
    return rawMatch;
  });

  const tokenRes = scrubTextTokensInternal(cleaned);
  cleaned = tokenRes.cleaned;
  redactedCount += tokenRes.redactedCount;

  return { cleaned, redactedCount };
}

export function scrubHttpsUrlDetailed(value: string | null): {
  url: string | null;
  redactedCount: number;
} {
  return projectPrivacySafeUrl(value, { allowHttp: false, depth: 0 });
}

export function scrubHttpsUrl(value: string | null): string | null {
  return scrubHttpsUrlDetailed(value).url;
}

export type AudienceCommunityBucket =
  | "COMPARABLE"
  | "UNREVIEWED_OR_REJECTED"
  | "HISTORICAL"
  | "STALE_OR_INCOMPLETE";

export interface PrivacySafeEvidenceRef {
  id: string;
  revision: number;
  title: string;
  category: AudienceCommunityCategory;
  temporalScope: ResearchTemporalScope;
  reviewStatus: "UNREVIEWED" | "ACCEPTED" | "REJECTED";
  freshness: "MISSING" | "STALE" | "CURRENT";
  observedDate: string | null;
  market: string;
  language: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  sourceKey: string | null;
  eligibilityBucket: AudienceCommunityBucket;
  exclusionReasons: string[];
  /** Note: creator/reviewer actor IDs are intentionally omitted for privacy. */
}

export interface RecurringQaGroup {
  id: string;
  kind: "QUESTION" | "OBJECTION" | "NEED";
  subSignal: string;
  label: string;
  observationCount: number;
  distinctSourceCount: number;
  /** Strictly null because workspace observations do not measure distinct individuals. */
  uniquePeopleCount: null;
  latestObservedDate: string | null;
  contexts: string[];
  proposedResponses: string[];
  assumptions: string[];
  suggestedFaqIdea: string;
  evidenceRefs: PrivacySafeEvidenceRef[];
}

export interface AudienceCommunityFaqIdea {
  id: string;
  sourceKind: "QUESTION" | "OBJECTION" | "NEED";
  promptQuestion: string;
  draftAnswerDirection: string;
  assumptions: string;
  observationCount: number;
  distinctSourceCount: number;
  uniquePeopleCount: null;
  suggestionNotice: string;
  evidenceRefs: PrivacySafeEvidenceRef[];
}

export interface ResearchAudienceCommunityResponse {
  readOnly: true;
  checkedAt: string;
  filters: {
    category: AudienceCommunityCategory | null;
    signal: CommunitySignalType | null;
    topic: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  summary: {
    reviewedObservationCount: number;
    structuredObservationCount: number;
    unstructuredAcceptedCount: number;
    distinctSourceCount: number;
    /** Explicitly null so observation counts are never conflated with unique people. */
    uniquePeopleCount: null;
    peopleCountStatus: "NOT_MEASURED";
    recurringQuestionCount: number;
    recurringObjectionCount: number;
    recurringNeedCount: number;
    faqIdeaCount: number;
    isolatedCount: number;
    redactedPersonalTokenCount: number;
  };
  recurringQuestions: RecurringQaGroup[];
  recurringObjections: RecurringQaGroup[];
  recurringNeeds: RecurringQaGroup[];
  faqIdeas: AudienceCommunityFaqIdea[];
  unstructuredAccepted: PrivacySafeEvidenceRef[];
  isolated: {
    unreviewedOrRejected: PrivacySafeEvidenceRef[];
    historical: PrivacySafeEvidenceRef[];
    staleOrIncomplete: PrivacySafeEvidenceRef[];
  };
  coverage: {
    totalWorkspaceRecords: number;
    totalCategoryRecords: number;
    totalSqlMatches: number;
    scannedCount: number;
    scanLimit: number;
    scanWindowTruncated: boolean;
    scopeLabel: string;
  };
  countDistinctionNotice: string;
  privacyNotice: string;
}

interface InternalClassifiedAcRecord {
  ref: PrivacySafeEvidenceRef;
  category: AudienceCommunityCategory;
  updatedAt: string;
  observedAt: string | null;
  searchableText: string;
  structured: boolean;
  contextLabel: string | null;
  signal: CommunitySignalType | null;
  questions: string[];
  objectionTopic: string | null;
  needStatements: Array<{ text: string; subSignal: string }>;
  proposedResponse: string | null;
  assumptions: string | null;
  redactions: number;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function cleanAndScrubString(
  raw: unknown,
  counter: { total: number },
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const res = scrubPersonalDetails(trimmed);
  counter.total += res.redactedCount;
  return res.cleaned;
}

function cleanAndScrubList(raw: unknown, counter: { total: number }): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = cleanAndScrubString(item, counter);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function classifyAudienceCommunityRecord(
  record: EvaluableResearchRow,
  now = new Date(),
): InternalClassifiedAcRecord | null {
  if (record.category !== "AUDIENCE" && record.category !== "COMMUNITY") {
    return null;
  }

  const counter = { total: 0 };
  const view = evaluateResearchRecordView(record, now);
  const observedIso = toIsoOrNull(view.observedAt);
  const observedDate = observedIso ? observedIso.slice(0, 10) : null;
  const scrubbedUrlResult = scrubHttpsUrlDetailed(view.sourceUrl);
  counter.total += scrubbedUrlResult.redactedCount;
  const scrubbedUrl = scrubbedUrlResult.url;
  const scrubbedLabel = cleanAndScrubString(view.sourceLabel, counter);
  const scrubbedMarket = cleanAndScrubString(view.market, counter) ?? "";
  const scrubbedLanguage = cleanAndScrubString(view.language, counter) ?? "";
  const { sourceKey } = canonicalTrendSourceIdentity(
    scrubbedUrl,
    scrubbedLabel,
  );
  const scrubbedTitle =
    cleanAndScrubString(view.title, counter) ?? "Untitled observation";
  const scrubbedSummary = cleanAndScrubString(view.summary, counter) ?? "";

  const exclusionReasons: string[] = [];
  if (view.reviewStatus === "UNREVIEWED") {
    exclusionReasons.push("Unreviewed observation is isolated until accepted.");
  } else if (view.reviewStatus === "REJECTED") {
    exclusionReasons.push(
      "Rejected observation is excluded from Q&A grouping.",
    );
  }
  if (view.temporalScope === "HISTORICAL") {
    exclusionReasons.push(
      "Historical context evidence is isolated from current Q&A guidance.",
    );
  }
  if (view.temporalScope === "EXPIRED") {
    exclusionReasons.push(
      "Expired observation is isolated from current Q&A guidance.",
    );
  }
  if (view.freshness !== "CURRENT") {
    exclusionReasons.push(view.freshnessReason);
  }
  if (view.insightIssue) {
    exclusionReasons.push(view.insightIssue);
  }

  const comparable =
    view.authorizedSource &&
    view.reviewStatus === "ACCEPTED" &&
    view.freshness === "CURRENT" &&
    view.temporalScope !== "HISTORICAL" &&
    view.temporalScope !== "EXPIRED" &&
    !view.insightIssue;

  let eligibilityBucket: AudienceCommunityBucket;
  if (comparable) {
    eligibilityBucket = "COMPARABLE";
  } else if (
    view.reviewStatus === "UNREVIEWED" ||
    view.reviewStatus === "REJECTED"
  ) {
    eligibilityBucket = "UNREVIEWED_OR_REJECTED";
  } else if (view.temporalScope === "HISTORICAL") {
    eligibilityBucket = "HISTORICAL";
  } else {
    eligibilityBucket = "STALE_OR_INCOMPLETE";
  }

  const ref: PrivacySafeEvidenceRef = {
    id: view.id,
    revision: view.revision,
    title: scrubbedTitle,
    category: view.category as AudienceCommunityCategory,
    temporalScope: view.temporalScope,
    reviewStatus: view.reviewStatus,
    freshness: view.freshness,
    observedDate,
    market: scrubbedMarket,
    language: scrubbedLanguage,
    sourceUrl: scrubbedUrl,
    sourceLabel: scrubbedLabel,
    sourceKey,
    eligibilityBucket,
    exclusionReasons,
  };

  const insightObj =
    view.insight &&
    typeof view.insight === "object" &&
    (view.insight as Record<string, unknown>).kind === view.category
      ? (view.insight as Record<string, unknown>)
      : null;

  let structured = false;
  let contextLabel: string | null = null;
  let signal: CommunitySignalType | null = null;
  let questions: string[] = [];
  let objectionTopic: string | null = null;
  const needStatements: Array<{ text: string; subSignal: string }> = [];
  let proposedResponse: string | null = null;
  let assumptions: string | null = null;

  if (insightObj && view.category === "AUDIENCE") {
    structured = true;
    contextLabel = cleanAndScrubString(insightObj.segment, counter);
    questions = cleanAndScrubList(insightObj.questions, counter);
    const observedNeed = cleanAndScrubString(insightObj.observedNeed, counter);
    if (observedNeed) {
      needStatements.push({ text: observedNeed, subSignal: "AUDIENCE_NEED" });
    }
    for (const pain of cleanAndScrubList(insightObj.painPoints, counter)) {
      needStatements.push({ text: pain, subSignal: "PAIN_POINT" });
    }
    proposedResponse = cleanAndScrubString(
      insightObj.proposedResponse,
      counter,
    );
    assumptions = cleanAndScrubString(insightObj.assumptions, counter);
  } else if (insightObj && view.category === "COMMUNITY") {
    structured = true;
    contextLabel = cleanAndScrubString(insightObj.channelContext, counter);
    signal =
      typeof insightObj.signal === "string" &&
      (COMMUNITY_SIGNALS as readonly string[]).includes(insightObj.signal)
        ? (insightObj.signal as CommunitySignalType)
        : null;
    const topic = cleanAndScrubString(insightObj.topic, counter);
    const observation = cleanAndScrubString(insightObj.observation, counter);
    proposedResponse = cleanAndScrubString(
      insightObj.proposedResponse,
      counter,
    );
    assumptions = cleanAndScrubString(insightObj.assumptions, counter);

    const combinedText = topic || observation;
    if (signal === "QUESTION" && combinedText) {
      questions = [observation ?? topic!];
    } else if (signal === "OBJECTION" && combinedText) {
      objectionTopic =
        topic && observation ? `${topic}: ${observation}` : combinedText;
    } else if (signal && combinedText) {
      needStatements.push({
        text: topic && observation ? `${topic}: ${observation}` : combinedText,
        subSignal: signal,
      });
    }
  }

  const searchableText = [
    scrubbedTitle,
    scrubbedSummary,
    contextLabel ?? "",
    objectionTopic ?? "",
    ...questions,
    ...needStatements.map((n) => n.text),
  ]
    .join(" ")
    .toLowerCase();

  return {
    ref,
    category: view.category as AudienceCommunityCategory,
    updatedAt: toIsoOrNull(view.updatedAt) ?? now.toISOString(),
    observedAt: observedIso,
    searchableText,
    structured,
    contextLabel,
    signal,
    questions,
    objectionTopic,
    needStatements,
    proposedResponse,
    assumptions,
    redactions: counter.total,
  };
}

function normalizeGroupKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[?!.,;:'"()\[\]]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sortEvidenceRefs(
  items: InternalClassifiedAcRecord[],
): PrivacySafeEvidenceRef[] {
  return [...items]
    .sort((a, b) => {
      const obsA = a.observedAt ?? "";
      const obsB = b.observedAt ?? "";
      if (obsA !== obsB) return obsB.localeCompare(obsA);
      if (a.updatedAt !== b.updatedAt)
        return b.updatedAt.localeCompare(a.updatedAt);
      return b.ref.id.localeCompare(a.ref.id);
    })
    .map((item) => item.ref);
}

function finalizeGroups(
  bucketMap: Map<
    string,
    {
      kind: "QUESTION" | "OBJECTION" | "NEED";
      subSignal: string;
      label: string;
      records: Map<string, InternalClassifiedAcRecord>;
      contexts: Set<string>;
      responses: Set<string>;
      assumptions: Set<string>;
    }
  >,
): RecurringQaGroup[] {
  return [...bucketMap.entries()]
    .map(([normKey, entry]) => {
      const recs = [...entry.records.values()];
      const srcKeys = new Set<string>();
      const dates: string[] = [];
      for (const r of recs) {
        if (r.ref.sourceKey) srcKeys.add(r.ref.sourceKey);
        if (r.ref.observedDate) dates.push(r.ref.observedDate);
      }
      dates.sort();
      const responses = [...entry.responses];
      const faqAnswer =
        responses[0] ??
        `Address "${entry.label}" directly with cited workspace evidence before publishing.`;

      return {
        id: `${entry.kind.toLowerCase()}:${normKey}`,
        kind: entry.kind,
        subSignal: entry.subSignal,
        label: entry.label,
        observationCount: recs.length,
        distinctSourceCount: srcKeys.size,
        uniquePeopleCount: null,
        latestObservedDate: dates[dates.length - 1] ?? null,
        contexts: [...entry.contexts].sort((a, b) => a.localeCompare(b)),
        proposedResponses: responses,
        assumptions: [...entry.assumptions],
        suggestedFaqIdea:
          entry.kind === "QUESTION"
            ? `FAQ Q: ${entry.label} — Suggested angle: ${faqAnswer}`
            : `FAQ Q: How should we address "${entry.label}"? — Suggested angle: ${faqAnswer}`,
        evidenceRefs: sortEvidenceRefs(recs),
      };
    })
    .sort((a, b) => {
      if (a.observationCount !== b.observationCount) {
        return b.observationCount - a.observationCount;
      }
      return a.label.localeCompare(b.label);
    });
}

export function buildAudienceCommunityReport(params: {
  filters: {
    category: AudienceCommunityCategory | null;
    signal: CommunitySignalType | null;
    topic: string | null;
    market: string | null;
    language: string | null;
    observedFrom: string | null;
    observedTo: string | null;
  };
  now?: Date;
  totalWorkspaceRecords: number;
  totalCategoryRecords: number;
  totalSqlMatches: number;
  scanLimit?: number;
  scanWindowTruncated: boolean;
  rows: EvaluableResearchRow[];
}): ResearchAudienceCommunityResponse {
  const now = params.now ?? new Date();
  const scanLimit = params.scanLimit ?? MAX_AUDIENCE_COMMUNITY_SCAN;
  const { filters } = params;

  const classified = params.rows
    .map((row) => classifyAudienceCommunityRecord(row, now))
    .filter((item): item is InternalClassifiedAcRecord => item !== null)
    .filter((item) => {
      if (filters.signal && item.signal !== filters.signal) return false;
      if (
        filters.topic &&
        !item.searchableText.includes(filters.topic.toLowerCase())
      ) {
        return false;
      }
      return true;
    });

  let redactedPersonalTokenCount = 0;
  const comparable: InternalClassifiedAcRecord[] = [];
  const unreviewedOrRejected: InternalClassifiedAcRecord[] = [];
  const historical: InternalClassifiedAcRecord[] = [];
  const staleOrIncomplete: InternalClassifiedAcRecord[] = [];

  for (const item of classified) {
    redactedPersonalTokenCount += item.redactions;
    switch (item.ref.eligibilityBucket) {
      case "COMPARABLE":
        comparable.push(item);
        break;
      case "UNREVIEWED_OR_REJECTED":
        unreviewedOrRejected.push(item);
        break;
      case "HISTORICAL":
        historical.push(item);
        break;
      case "STALE_OR_INCOMPLETE":
        staleOrIncomplete.push(item);
        break;
    }
  }

  const structuredComparable: InternalClassifiedAcRecord[] = [];
  const unstructuredAccepted: InternalClassifiedAcRecord[] = [];
  const distinctSources = new Set<string>();

  for (const item of comparable) {
    if (item.ref.sourceKey) distinctSources.add(item.ref.sourceKey);
    if (item.structured) structuredComparable.push(item);
    else unstructuredAccepted.push(item);
  }

  const questionMap = new Map<
    string,
    Parameters<typeof finalizeGroups>[0] extends Map<string, infer V>
      ? V
      : never
  >();
  const objectionMap = new Map<
    string,
    Parameters<typeof finalizeGroups>[0] extends Map<string, infer V>
      ? V
      : never
  >();
  const needMap = new Map<
    string,
    Parameters<typeof finalizeGroups>[0] extends Map<string, infer V>
      ? V
      : never
  >();

  function addToBucket(
    targetMap: typeof questionMap,
    kind: "QUESTION" | "OBJECTION" | "NEED",
    subSignal: string,
    label: string,
    rec: InternalClassifiedAcRecord,
  ) {
    const key = normalizeGroupKey(label);
    if (!key) return;
    const entry = targetMap.get(key) ?? {
      kind,
      subSignal,
      label,
      records: new Map(),
      contexts: new Set(),
      responses: new Set(),
      assumptions: new Set(),
    };
    entry.records.set(rec.ref.id, rec);
    if (rec.contextLabel) entry.contexts.add(rec.contextLabel);
    if (rec.proposedResponse) entry.responses.add(rec.proposedResponse);
    if (rec.assumptions) entry.assumptions.add(rec.assumptions);
    targetMap.set(key, entry);
  }

  for (const rec of structuredComparable) {
    for (const q of rec.questions) {
      addToBucket(
        questionMap,
        "QUESTION",
        rec.category === "COMMUNITY"
          ? "COMMUNITY_QUESTION"
          : "AUDIENCE_QUESTION",
        q,
        rec,
      );
    }
    if (rec.objectionTopic) {
      addToBucket(
        objectionMap,
        "OBJECTION",
        "OBJECTION",
        rec.objectionTopic,
        rec,
      );
    }
    for (const need of rec.needStatements) {
      addToBucket(needMap, "NEED", need.subSignal, need.text, rec);
    }
  }

  const recurringQuestions = finalizeGroups(questionMap);
  const recurringObjections = finalizeGroups(objectionMap);
  const recurringNeeds = finalizeGroups(needMap);

  const faqIdeas: AudienceCommunityFaqIdea[] = [
    ...recurringQuestions,
    ...recurringObjections,
    ...recurringNeeds,
  ].map((group) => ({
    id: `faq:${group.id}`,
    sourceKind: group.kind,
    promptQuestion:
      group.kind === "QUESTION"
        ? group.label
        : `How should we respond to: ${group.label}?`,
    draftAnswerDirection:
      group.proposedResponses[0] ??
      "No proposed response recorded yet; review linked evidence before drafting.",
    assumptions:
      group.assumptions.join(" · ") ||
      "Analyst assumptions recorded in source record.",
    observationCount: group.observationCount,
    distinctSourceCount: group.distinctSourceCount,
    uniquePeopleCount: null,
    suggestionNotice:
      "Suggested FAQ idea linked to reviewed observations (observation counts do not measure unique people).",
    evidenceRefs: group.evidenceRefs,
  }));

  const isolatedCount =
    unreviewedOrRejected.length + historical.length + staleOrIncomplete.length;

  const scopeLabel = params.scanWindowTruncated
    ? `Sample limited to newest ${params.rows.length} of ${params.totalSqlMatches} matching Audience/Community records (max ${scanLimit}); older records are excluded.`
    : `Evaluated all ${params.rows.length} matching Audience/Community records (${params.totalCategoryRecords} total Audience/Community records in workspace).`;

  return {
    readOnly: true,
    checkedAt: now.toISOString(),
    filters,
    summary: {
      reviewedObservationCount: comparable.length,
      structuredObservationCount: structuredComparable.length,
      unstructuredAcceptedCount: unstructuredAccepted.length,
      distinctSourceCount: distinctSources.size,
      uniquePeopleCount: null,
      peopleCountStatus: "NOT_MEASURED",
      recurringQuestionCount: recurringQuestions.length,
      recurringObjectionCount: recurringObjections.length,
      recurringNeedCount: recurringNeeds.length,
      faqIdeaCount: faqIdeas.length,
      isolatedCount,
      redactedPersonalTokenCount,
    },
    recurringQuestions,
    recurringObjections,
    recurringNeeds,
    faqIdeas,
    unstructuredAccepted: sortEvidenceRefs(unstructuredAccepted),
    isolated: {
      unreviewedOrRejected: sortEvidenceRefs(unreviewedOrRejected),
      historical: sortEvidenceRefs(historical),
      staleOrIncomplete: sortEvidenceRefs(staleOrIncomplete),
    },
    coverage: {
      totalWorkspaceRecords: params.totalWorkspaceRecords,
      totalCategoryRecords: params.totalCategoryRecords,
      totalSqlMatches: params.totalSqlMatches,
      scannedCount: params.rows.length,
      scanLimit,
      scanWindowTruncated: params.scanWindowTruncated,
      scopeLabel,
    },
    countDistinctionNotice:
      "Observation counts and distinct manual source counts reflect saved workspace records only. Unique people count is NOT measured (multiple observations may originate from one person or community thread).",
    privacyNotice:
      "Actor identifiers (creator/reviewer IDs) are omitted and detected personal emails, phone numbers, and @handles are scrubbed in Q&A summaries.",
  };
}
