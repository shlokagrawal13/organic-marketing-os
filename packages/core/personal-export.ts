import { createHash } from "node:crypto";
import { z } from "zod";
import { FORBIDDEN_AUTH_FIELDS } from "./security";

export const PERSONAL_EXPORT_SCHEMA_VERSION = 1 as const;
export const MAX_PERSONAL_EXPORT_BYTES = 1024 * 1024;
export const MAX_PERSONAL_MEMBERSHIPS = 500;
export const PERSONAL_EXPORT_THROTTLE_WINDOW_SECONDS = 60;
export const MAX_STEP_UP_REAUTH_AGE_MS = 5 * 60 * 1000;
export const PERSONAL_EXPORT_CACHE_CONTROL = "private, no-store";

export const PERSONAL_EXPORT_SPEC_EXCLUSIONS = [
  "Workspace payloads (Campaign, ContentItem, Asset, BrandBrain, Analytics, AIUsage, SocialConnection, CreditEntry, BillingInvoice, AuditLog) — handled separately by GET /api/workspaces/:organizationId/operations/export",
  "Deleted or revoked memberships, pending invitations authored for other identities, and other users",
  "Credentials, password hashes, auth tokens, OAuth secrets, webhook keys, encryption material, and active session IDs or token hashes",
] as const;

export const FORBIDDEN_PERSONAL_EXPORT_FIELDS = new Set<string>([
  ...FORBIDDEN_AUTH_FIELDS,
  "token",
  "accessToken",
  "refreshToken",
  "idToken",
  "sessionId",
  "sessions",
  "authTokens",
  "oauth",
  "apiKey",
  "webhookSecret",
  "encryptionKey",
  "campaigns",
  "contentItems",
  "assets",
  "renderJobs",
  "brandBrain",
  "brandVersions",
  "auditLogs",
  "socialConnections",
  "creditAccount",
  "creditEntries",
  "creditReservations",
  "billingSubscriptions",
  "billingInvoices",
  "notifications",
  "invitations",
  "researchRecords",
  "aiJobs",
  "aiUsage",
  "otherUsers",
]);

const personalExportRequestSchema = z.object({}).strict();

export interface PersonalExportSessionContext {
  userId?: string | null;
  sessionId?: string | null;
  verifiedAt?: Date | string | null;
  reauthenticatedAt?: Date | string | null;
}

export interface RawPersonalUserRecord {
  id: string;
  email: string;
  name: string;
  verifiedAt: Date | null;
  createdAt: Date;
  [extraKey: string]: unknown;
}

export interface RawPersonalMembershipRecord {
  userId: string;
  organizationId: string;
  role: string;
  createdAt: Date;
  revokedAt?: Date | null;
  deletedAt?: Date | null;
  active?: boolean;
  organization: {
    id: string;
    name: string;
    createdAt: Date;
    deletedAt?: Date | null;
    [extraKey: string]: unknown;
  } | null;
  [extraKey: string]: unknown;
}

export interface AllowlistedPersonalAccountProfile {
  id: string;
  email: string;
  name: string;
  verifiedAt: string;
  createdAt: string;
}

export interface AllowlistedPersonalMembership {
  organizationId: string;
  organizationName: string;
  organizationCreatedAt: string;
  role: string;
  joinedAt: string;
}

export interface PersonalAccountExportProjection {
  user: AllowlistedPersonalAccountProfile;
  memberships: AllowlistedPersonalMembership[];
}

export interface PersonalExportSerializationOptions {
  signal?: AbortSignal;
  maxBytes?: number;
  now?: Date;
  onCleanup?: () => Promise<void> | void;
}

export class PersonalExportContractError extends Error {
  readonly code:
    | "UNAUTHENTICATED"
    | "UNVERIFIED"
    | "REAUTH_REQUIRED"
    | "FORBIDDEN_PARAMETER"
    | "ISOLATION_VIOLATION"
    | "FORBIDDEN_FIELD"
    | "LIMIT_EXCEEDED"
    | "ABORTED";

  constructor(code: PersonalExportContractError["code"], message: string) {
    super(message);
    this.name = "PersonalExportContractError";
    this.code = code;
  }
}

function toTimestampMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Rejects any forged or override query/body parameters (for example userId,
 * actorId, organizationId, or includeRevoked) so export identity remains bound
 * exclusively to the authenticated server session.
 */
export function parsePersonalExportRequestParams(
  raw: unknown,
): Record<string, never> {
  const parsed = personalExportRequestSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new PersonalExportContractError(
      "FORBIDDEN_PARAMETER",
      "Personal account export rejects caller-supplied identity, tenant, or expansion parameters.",
    );
  }
  return {};
}

/**
 * Enforces session identity, email verification, step-up reauthentication, and
 * cancellation before assembling or serializing personal account data.
 */
export function assertPersonalExportPreconditions(
  context: PersonalExportSessionContext,
  options: { now?: Date; maxReauthAgeMs?: number; signal?: AbortSignal } = {},
): { userId: string; sessionId: string; verifiedAt: string } {
  if (options.signal?.aborted) {
    throw new PersonalExportContractError(
      "ABORTED",
      "Personal account export was cancelled before start.",
    );
  }
  const userId = context.userId?.trim();
  const sessionId = context.sessionId?.trim();
  if (!userId || !sessionId) {
    throw new PersonalExportContractError(
      "UNAUTHENTICATED",
      "Authenticated session is required for personal account export.",
    );
  }
  const verifiedMs = toTimestampMs(context.verifiedAt);
  if (verifiedMs === null) {
    throw new PersonalExportContractError(
      "UNVERIFIED",
      "Verify your email address before exporting personal account data.",
    );
  }
  const reauthMs = toTimestampMs(context.reauthenticatedAt);
  const nowMs = (options.now ?? new Date()).getTime();
  const maxAge = options.maxReauthAgeMs ?? MAX_STEP_UP_REAUTH_AGE_MS;
  if (reauthMs === null || reauthMs > nowMs || nowMs - reauthMs > maxAge) {
    throw new PersonalExportContractError(
      "REAUTH_REQUIRED",
      "Recent password reauthentication is required before exporting personal account data.",
    );
  }
  return {
    userId,
    sessionId,
    verifiedAt: new Date(verifiedMs).toISOString(),
  };
}

export function findForbiddenPersonalExportFields(
  value: unknown,
  path = "root",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(
        ...findForbiddenPersonalExportFields(item, `${path}[${index}]`),
      );
    });
    return hits;
  }
  if (!value || typeof value !== "object") {
    return hits;
  }
  for (const [key, nested] of Object.entries(
    value as Record<string, unknown>,
  )) {
    const nextPath = `${path}.${key}`;
    if (FORBIDDEN_PERSONAL_EXPORT_FIELDS.has(key)) {
      hits.push(nextPath);
    }
    hits.push(...findForbiddenPersonalExportFields(nested, nextPath));
  }
  return hits;
}

/**
 * Projects strictly allowlisted MASTER_SPEC §146 Account data for the caller,
 * dropping secrets, foreign user rows, deleted/revoked memberships, and all
 * workspace-owned payloads.
 */
export function projectPersonalAccountExport(input: {
  sessionUserId: string;
  user: RawPersonalUserRecord;
  memberships: RawPersonalMembershipRecord[];
  maxMemberships?: number;
}): PersonalAccountExportProjection {
  if (input.user.id !== input.sessionUserId) {
    throw new PersonalExportContractError(
      "ISOLATION_VIOLATION",
      "Loaded user record does not match authenticated session user.",
    );
  }
  if (!input.user.verifiedAt) {
    throw new PersonalExportContractError(
      "UNVERIFIED",
      "Personal account export requires verified email identity.",
    );
  }

  const maxMemberships = input.maxMemberships ?? MAX_PERSONAL_MEMBERSHIPS;
  const activeMemberships: AllowlistedPersonalMembership[] = [];

  for (const membership of input.memberships) {
    if (membership.userId !== input.sessionUserId) {
      throw new PersonalExportContractError(
        "ISOLATION_VIOLATION",
        "Foreign user membership detected inside personal account export query.",
      );
    }
    if (
      membership.active === false ||
      membership.revokedAt != null ||
      membership.deletedAt != null ||
      !membership.organization ||
      membership.organization.deletedAt != null
    ) {
      continue;
    }
    if (membership.organizationId !== membership.organization.id) {
      throw new PersonalExportContractError(
        "ISOLATION_VIOLATION",
        "Membership does not match the linked organization.",
      );
    }
    activeMemberships.push({
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      organizationCreatedAt: membership.organization.createdAt.toISOString(),
      role: membership.role,
      joinedAt: membership.createdAt.toISOString(),
    });
  }

  activeMemberships.sort(
    (a, b) =>
      a.joinedAt.localeCompare(b.joinedAt) ||
      a.organizationId.localeCompare(b.organizationId),
  );

  if (activeMemberships.length > maxMemberships) {
    throw new PersonalExportContractError(
      "LIMIT_EXCEEDED",
      `Active membership count exceeds the ${maxMemberships}-record export cap.`,
    );
  }

  const projection: PersonalAccountExportProjection = {
    user: {
      id: input.user.id,
      email: input.user.email,
      name: input.user.name,
      verifiedAt: input.user.verifiedAt.toISOString(),
      createdAt: input.user.createdAt.toISOString(),
    },
    memberships: activeMemberships,
  };

  const leaked = findForbiddenPersonalExportFields(projection);
  if (leaked.length > 0) {
    throw new PersonalExportContractError(
      "FORBIDDEN_FIELD",
      `Personal export projection contains forbidden field(s): ${leaked.join(", ")}`,
    );
  }

  return projection;
}

/**
 * Serializes an allowlisted projection into bounded, SHA-256 checksummed NDJSON
 * compatible with client streaming integrity verification, guaranteeing cleanup
 * on cancellation or overflow.
 */
export async function serializePersonalAccountNdjson(
  projection: PersonalAccountExportProjection,
  options: PersonalExportSerializationOptions = {},
): Promise<{
  ndjson: string;
  bytes: number;
  sha256: string;
  count: number;
  headers: Record<string, string>;
}> {
  const maxBytes = options.maxBytes ?? MAX_PERSONAL_EXPORT_BYTES;
  const exportedAt = (options.now ?? new Date()).toISOString();
  const leaked = findForbiddenPersonalExportFields(projection);
  if (leaked.length > 0) {
    throw new PersonalExportContractError(
      "FORBIDDEN_FIELD",
      `Personal export serialization blocked forbidden field(s): ${leaked.join(", ")}`,
    );
  }

  try {
    if (options.signal?.aborted) {
      throw new PersonalExportContractError(
        "ABORTED",
        "Personal account export aborted before serialization.",
      );
    }

    const totalRecords = 1 + projection.memberships.length;
    const bodyLines: string[] = [
      JSON.stringify({
        type: "manifest",
        data: {
          schemaVersion: PERSONAL_EXPORT_SCHEMA_VERSION,
          scope: "personal-account",
          userId: projection.user.id,
          exportedAt,
          maxBytes,
          checksumNote:
            "SHA-256 detects transfer corruption or tampering and does not authenticate the sender.",
        },
      }),
      JSON.stringify({
        type: "account",
        data: projection.user,
      }),
    ];

    for (const membership of projection.memberships) {
      if (options.signal?.aborted) {
        throw new PersonalExportContractError(
          "ABORTED",
          "Personal account export aborted mid-stream.",
        );
      }
      bodyLines.push(
        JSON.stringify({
          type: "membership",
          data: membership,
        }),
      );
    }

    const prefix = `${bodyLines.join("\n")}\n`;
    const sha256 = createHash("sha256").update(prefix, "utf8").digest("hex");
    const completeLine = `${JSON.stringify({
      type: "complete",
      data: {
        schemaVersion: PERSONAL_EXPORT_SCHEMA_VERSION,
        scope: "personal-account",
        userId: projection.user.id,
        count: totalRecords,
        counts: {
          manifest: 1,
          account: 1,
          membership: projection.memberships.length,
        },
        sha256,
      },
    })}\n`;

    const ndjson = `${prefix}${completeLine}`;
    const bytes = Buffer.byteLength(ndjson, "utf8");
    if (bytes > maxBytes) {
      throw new PersonalExportContractError(
        "LIMIT_EXCEEDED",
        `Personal account export exceeds ${maxBytes}-byte limit (${bytes} bytes).`,
      );
    }
    if (options.signal?.aborted) {
      throw new PersonalExportContractError(
        "ABORTED",
        "Personal account export aborted after serialization.",
      );
    }

    return {
      ndjson,
      bytes,
      sha256,
      count: totalRecords,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": PERSONAL_EXPORT_CACHE_CONTROL,
        Pragma: "no-cache",
        "X-Export-Scope": "personal-account",
      },
    };
  } finally {
    await options.onCleanup?.();
  }
}
