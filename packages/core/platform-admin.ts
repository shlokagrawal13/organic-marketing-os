import { z } from "zod";

export const ERASED_WORKSPACE_NAME = "[ERASED WORKSPACE]";
export const LEGAL_HOLD_ENABLED_ACTION = "data.legal_hold.enabled";
export const LEGAL_HOLD_RELEASED_ACTION = "data.legal_hold.released";
export const WORKSPACE_ERASED_ACTION = "data.workspace.erased";

export const DEFAULT_PLATFORM_OVERVIEW_TAKE = 25;
export const MAX_PLATFORM_OVERVIEW_TAKE = 100;
export const MAX_MEMBER_OVERVIEW_ITEMS = 100;
export const MAX_USER_MEMBERSHIP_PREVIEW = 25;

export const SENSITIVE_PLATFORM_OVERVIEW_FIELDS = new Set<string>([
  "passwordHash",
  "tokenHash",
  "accessTokenCiphertext",
  "refreshTokenCiphertext",
  "externalCustomerId",
  "externalSubscriptionId",
  "externalInvoiceId",
  "lastEventId",
  "hostedInvoiceUrl",
  "invoicePdfUrl",
  "requestKey",
  "requestHash",
  "runToken",
  "operationKey",
  "secret",
  "sessionId",
  "sessions",
  "tokens",
  "invitations",
  "brand",
  "brandVersions",
  "creativeDna",
  "payload",
  "hook",
  "body",
  "scenes",
  "snapshot",
  "prompt",
  "detail",
  "provider",
  "externalAccountId",
  "accountLabel",
]);

const optionalBooleanFlagSchema = z.preprocess(
  (value) => (value === undefined ? undefined : value),
  z.union([
    z.undefined(),
    z.boolean(),
    z.enum(["true", "false"]).transform((value) => value === "true"),
  ]),
);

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
        .pipe(z.number().int().min(1).max(MAX_PLATFORM_OVERVIEW_TAKE)),
      z.number().int().min(1).max(MAX_PLATFORM_OVERVIEW_TAKE),
    ]),
  )
  .transform((value) => value ?? DEFAULT_PLATFORM_OVERVIEW_TAKE);

const searchQuerySchema = z.preprocess((value) => {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}, z.string().max(120, "search must be at most 120 characters.").optional());

export const platformOrgOverviewQuerySchema = z
  .object({
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
    search: searchQuerySchema,
    erased: optionalBooleanFlagSchema,
  })
  .strict();

export const platformUserOverviewQuerySchema = z
  .object({
    cursor: z.string().uuid().optional(),
    take: takeQuerySchema,
    search: searchQuerySchema,
    verified: optionalBooleanFlagSchema,
  })
  .strict();

export type PlatformOrgOverviewQuery = z.output<
  typeof platformOrgOverviewQuerySchema
>;
export type PlatformUserOverviewQuery = z.output<
  typeof platformUserOverviewQuerySchema
>;

export function parsePlatformOrgOverviewQuery(
  raw: unknown,
): PlatformOrgOverviewQuery {
  return platformOrgOverviewQuerySchema.parse(raw ?? {});
}

export function parsePlatformUserOverviewQuery(
  raw: unknown,
): PlatformUserOverviewQuery {
  return platformUserOverviewQuerySchema.parse(raw ?? {});
}

export function parseConfiguredPlatformAdminIds(raw = ""): string[] {
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function isPlatformAdminEligible(
  user: { id: string; verifiedAt: Date | null },
  configuredIds: readonly string[],
): boolean {
  return configuredIds.includes(user.id) && user.verifiedAt !== null;
}

export function isWorkspaceErased(
  org: { name: string },
  hasErasedAudit = false,
): boolean {
  return hasErasedAudit || org.name === ERASED_WORKSPACE_NAME;
}

export interface LegalHoldAuditSnapshot {
  organizationId: string;
  action: string;
  createdAt: Date;
}

export interface ResolvedLegalHoldState {
  active: boolean;
  updatedAt: Date | null;
}

/**
 * Resolves the latest legal hold state per organization from newest-first
 * `data.legal_hold.*` audit events without reading arbitrary free-text detail.
 */
export function resolveLegalHoldMap(
  audits: readonly LegalHoldAuditSnapshot[],
): Map<string, ResolvedLegalHoldState> {
  const map = new Map<string, ResolvedLegalHoldState>();
  for (const audit of audits) {
    if (map.has(audit.organizationId)) continue;
    map.set(audit.organizationId, {
      active: audit.action === LEGAL_HOLD_ENABLED_ACTION,
      updatedAt: audit.createdAt,
    });
  }
  return map;
}

export interface PlatformOrganizationSummaryInput {
  id: string;
  name: string;
  timezone: string;
  settingsRevision: number;
  createdAt: Date;
  hasErasedAudit?: boolean;
  legalHold?: ResolvedLegalHoldState | null;
  counts: {
    members: number;
    contentItems: number;
    campaigns: number;
    assets: number;
    renderJobs: number;
    aiJobs: number;
    mediaGenerations: number;
    activeSocialConnections: number;
  };
  credits: {
    available: number;
    reserved: number;
    revision: number;
  } | null;
  subscription: {
    planId: string;
    planName: string;
    status: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
  } | null;
}

export interface PlatformOrganizationSummaryDto {
  id: string;
  name: string;
  timezone: string;
  settingsRevision: number;
  createdAt: string;
  erased: boolean;
  activeLegalHold: boolean;
  counts: {
    members: number;
    contentItems: number;
    campaigns: number;
    assets: number;
    renderJobs: number;
    aiJobs: number;
    mediaGenerations: number;
    activeSocialConnections: number;
  };
  credits: {
    available: number;
    reserved: number;
    revision: number;
  };
  subscription: {
    planId: string;
    planName: string;
    status: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
  } | null;
}

export function sanitizePlatformOrganizationSummary(
  input: PlatformOrganizationSummaryInput,
): PlatformOrganizationSummaryDto {
  return {
    id: input.id,
    name: input.name,
    timezone: input.timezone,
    settingsRevision: input.settingsRevision,
    createdAt: input.createdAt.toISOString(),
    erased: isWorkspaceErased(
      { name: input.name },
      Boolean(input.hasErasedAudit),
    ),
    activeLegalHold: Boolean(input.legalHold?.active),
    counts: {
      members: input.counts.members,
      contentItems: input.counts.contentItems,
      campaigns: input.counts.campaigns,
      assets: input.counts.assets,
      renderJobs: input.counts.renderJobs,
      aiJobs: input.counts.aiJobs,
      mediaGenerations: input.counts.mediaGenerations,
      activeSocialConnections: input.counts.activeSocialConnections,
    },
    credits: {
      available: input.credits?.available ?? 0,
      reserved: input.credits?.reserved ?? 0,
      revision: input.credits?.revision ?? 0,
    },
    subscription: input.subscription
      ? {
          planId: input.subscription.planId,
          planName: input.subscription.planName,
          status: input.subscription.status,
          cancelAtPeriodEnd: Boolean(input.subscription.cancelAtPeriodEnd),
          currentPeriodStart: input.subscription.currentPeriodStart
            ? input.subscription.currentPeriodStart.toISOString()
            : null,
          currentPeriodEnd: input.subscription.currentPeriodEnd
            ? input.subscription.currentPeriodEnd.toISOString()
            : null,
        }
      : null,
  };
}

export interface PlatformOrganizationMemberInput {
  userId: string;
  name: string;
  email: string;
  verifiedAt: Date | null;
  role: string;
  joinedAt: Date;
}

export interface PlatformOrganizationDetailInput extends PlatformOrganizationSummaryInput {
  counts: PlatformOrganizationSummaryInput["counts"] & {
    locallyEligibleYoutubeConnections: number;
  };
  pendingInvitationCount: number;
  members: readonly PlatformOrganizationMemberInput[];
}

export interface PlatformOrganizationDetailDto extends PlatformOrganizationSummaryDto {
  counts: PlatformOrganizationSummaryDto["counts"] & {
    locallyEligibleYoutubeConnections: number;
  };
  legalHold: {
    active: boolean;
    updatedAt: string | null;
  };
  pendingInvitationCount: number;
  memberListTruncated: boolean;
  members: Array<{
    userId: string;
    name: string;
    email: string;
    verified: boolean;
    verifiedAt: string | null;
    role: string;
    joinedAt: string;
  }>;
}

export function sanitizePlatformOrganizationDetail(
  input: PlatformOrganizationDetailInput,
): PlatformOrganizationDetailDto {
  const base = sanitizePlatformOrganizationSummary(input);
  const boundedMembers = input.members.slice(0, MAX_MEMBER_OVERVIEW_ITEMS);
  return {
    ...base,
    counts: {
      ...base.counts,
      locallyEligibleYoutubeConnections: input.counts.locallyEligibleYoutubeConnections,
    },
    legalHold: {
      active: Boolean(input.legalHold?.active),
      updatedAt: input.legalHold?.updatedAt
        ? input.legalHold.updatedAt.toISOString()
        : null,
    },
    pendingInvitationCount: input.pendingInvitationCount,
    memberListTruncated: boundedMembers.length < input.counts.members,
    members: boundedMembers.map((member) => ({
      userId: member.userId,
      name: member.name,
      email: member.email,
      verified: member.verifiedAt !== null,
      verifiedAt: member.verifiedAt ? member.verifiedAt.toISOString() : null,
      role: member.role,
      joinedAt: member.joinedAt.toISOString(),
    })),
  };
}

export interface PlatformUserMembershipInput {
  organizationId: string;
  organizationName: string;
  organizationErased?: boolean;
  role: string;
  joinedAt: Date;
}

export interface PlatformUserSummaryInput {
  id: string;
  name: string;
  email: string;
  verifiedAt: Date | null;
  createdAt: Date;
  platformAdminConfigured: boolean;
  membershipCount: number;
  memberships: readonly PlatformUserMembershipInput[];
}

export interface PlatformUserSummaryDto {
  id: string;
  name: string;
  email: string;
  verified: boolean;
  verifiedAt: string | null;
  createdAt: string;
  platformAdminConfigured: boolean;
  platformAdminEligible: boolean;
  membershipCount: number;
  membershipsTruncated: boolean;
  memberships: Array<{
    organizationId: string;
    organizationName: string;
    organizationErased: boolean;
    role: string;
    joinedAt: string;
  }>;
}

export function sanitizePlatformUserSummary(
  input: PlatformUserSummaryInput,
): PlatformUserSummaryDto {
  return {
    id: input.id,
    name: input.name,
    email: input.email,
    verified: input.verifiedAt !== null,
    verifiedAt: input.verifiedAt ? input.verifiedAt.toISOString() : null,
    createdAt: input.createdAt.toISOString(),
    platformAdminConfigured: input.platformAdminConfigured,
    platformAdminEligible:
      input.platformAdminConfigured && input.verifiedAt !== null,
    membershipCount: input.membershipCount,
    membershipsTruncated: input.memberships.length < input.membershipCount,
    memberships: input.memberships.map((membership) => ({
      organizationId: membership.organizationId,
      organizationName: membership.organizationName,
      organizationErased: Boolean(
        membership.organizationErased ||
        membership.organizationName === ERASED_WORKSPACE_NAME,
      ),
      role: membership.role,
      joinedAt: membership.joinedAt.toISOString(),
    })),
  };
}

export interface PlatformUserDetailInput extends PlatformUserSummaryInput {
  activeSessionCount: number;
}

export interface PlatformUserDetailDto extends PlatformUserSummaryDto {
  activeSessionCount: number;
}

export function sanitizePlatformUserDetail(
  input: PlatformUserDetailInput,
): PlatformUserDetailDto {
  return {
    ...sanitizePlatformUserSummary(input),
    activeSessionCount: input.activeSessionCount,
  };
}

/**
 * Recursively finds any forbidden sensitive field key paths in a response payload.
 * Used as a structural safety assertion for platform admin projections.
 */
export function findForbiddenPlatformFields(
  value: unknown,
  path = "$",
): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenPlatformFields(value[i], `${path}[${i}]`));
    }
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextPath = `${path}.${key}`;
      if (SENSITIVE_PLATFORM_OVERVIEW_FIELDS.has(key)) hits.push(nextPath);
      hits.push(...findForbiddenPlatformFields(nested, nextPath));
    }
  }
  return hits;
}
