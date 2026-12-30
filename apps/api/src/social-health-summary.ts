import { Prisma } from "@prisma/client";

/**
 * Exact YouTube upload scope required for local upload review/eligibility.
 * Kept aligned with apps/web/app/social-channel-helpers.ts and
 * apps/api/src/publication-attempts.ts without crossing build root boundaries.
 */
export const SOCIAL_HEALTH_YOUTUBE_UPLOAD_SCOPE =
  "https://www.googleapis.com/auth/youtube.upload";

export const SOCIAL_EXPIRING_SOON_WINDOW_HOURS = 48;
export const SOCIAL_EXPIRING_SOON_WINDOW_MS =
  SOCIAL_EXPIRING_SOON_WINDOW_HOURS * 60 * 60 * 1000;

export interface SocialHealthReasons {
  unsupportedProvider: number;
  refreshUncertain: number;
  grantExpired: number;
  accessTokenExpired: number;
  missingUploadScope: number;
}

export interface SocialHealthSummary {
  organizationId: string;
  evaluatedAt: string;
  liveVerified: false;
  expiringWindowHours: number;
  linkedCount: number;
  locallyEligibleCount: number;
  needsAttentionCount: number;
  expiringSoonCount: number;
  unknownRefreshExpiryCount: number;
  reasons: SocialHealthReasons;
}

type RawSqlQueryable = {
  $queryRaw: <T = unknown>(query: Prisma.Sql) => Promise<T>;
};

type SocialHealthSqlRow = {
  linked_count: number | bigint | string;
  locally_eligible_count: number | bigint | string;
  needs_attention_count: number | bigint | string;
  expiring_soon_count: number | bigint | string;
  unknown_refresh_expiry_count: number | bigint | string;
  unsupported_provider_count: number | bigint | string;
  refresh_uncertain_count: number | bigint | string;
  grant_expired_count: number | bigint | string;
  access_token_expired_count: number | bigint | string;
  missing_upload_scope_count: number | bigint | string;
};

function toSafeNonNegInt(value: unknown, field: string): number {
  const num =
    typeof value === "bigint"
      ? Number(value)
      : typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)
        ? Number(value)
        : value;
  if (
    typeof num !== "number" ||
    !Number.isFinite(num) ||
    !Number.isSafeInteger(num) ||
    num < 0
  ) {
    throw new Error(
      `Invalid social health aggregate count for ${field}: ${String(value)}`,
    );
  }
  return num;
}

/**
 * Computes a single bounded, parameterized, tenant-scoped aggregate over all
 * non-revoked SocialConnection rows using one server evaluation instant.
 *
 * Precedence matches classifyChannelHealth (apps/web/app/social-channel-helpers.ts)
 * and activeConnection (apps/api/src/publication-attempts.ts):
 *   1. revokedAt IS NOT NULL -> excluded from linkedCount and all buckets
 *   2. provider != YOUTUBE -> unsupportedProvider
 *   3. refreshPendingAt IS NOT NULL -> refreshUncertain
 *   4. refreshTokenExpiresAt IS NOT NULL AND <= now -> grantExpired
 *   5. tokenExpiresAt IS NULL OR <= now -> accessTokenExpired
 *   6. exact upload scope missing -> missingUploadScope
 *   7. otherwise -> locallyEligible
 *
 * Null refreshTokenExpiresAt means unknown refresh expiry (not expired and not
 * automatically blocking eligibility if access token and scope pass local checks).
 * Equality with `now` is treated as expired. `expiringSoonCount` is an
 * overlapping subset of `locallyEligibleCount` and is never added to `needsAttentionCount`.
 */
export async function querySocialHealthSummary(
  client: RawSqlQueryable,
  organizationId: string,
  now: Date = new Date(),
  expiringWindowMs: number = SOCIAL_EXPIRING_SOON_WINDOW_MS,
): Promise<SocialHealthSummary> {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("Invalid evaluation instant for social health summary.");
  }
  if (!Number.isFinite(expiringWindowMs) || expiringWindowMs <= 0) {
    throw new Error("Invalid expiring window for social health summary.");
  }

  const nowIso = now.toISOString();
  const expiringCutoffIso = new Date(
    now.getTime() + expiringWindowMs,
  ).toISOString();
  const expiringWindowHours = Math.max(
    1,
    Math.round(expiringWindowMs / (60 * 60 * 1000)),
  );
  const scope = SOCIAL_HEALTH_YOUTUBE_UPLOAD_SCOPE;

  const rows = await client.$queryRaw<SocialHealthSqlRow[]>(Prisma.sql`
    WITH eval_bounds AS (
      SELECT
        (${nowIso}::timestamptz AT TIME ZONE 'UTC') AS now_utc,
        (${expiringCutoffIso}::timestamptz AT TIME ZONE 'UTC') AS expiring_utc
    ),
    classified AS (
      SELECT
        CASE
          WHEN sc.provider::text <> 'YOUTUBE' THEN 'UNSUPPORTED_PROVIDER'
          WHEN sc."refreshPendingAt" IS NOT NULL THEN 'REFRESH_UNCERTAIN'
          WHEN sc."refreshTokenExpiresAt" IS NOT NULL AND sc."refreshTokenExpiresAt" <= b.now_utc THEN 'GRANT_EXPIRED'
          WHEN sc."tokenExpiresAt" IS NULL OR sc."tokenExpiresAt" <= b.now_utc THEN 'ACCESS_TOKEN_EXPIRED'
          WHEN NOT COALESCE(${scope} = ANY(sc."scopes"), FALSE) THEN 'MISSING_UPLOAD_SCOPE'
          ELSE 'LOCALLY_ELIGIBLE'
        END AS bucket,
        (
          sc."tokenExpiresAt" <= b.expiring_utc
          OR (sc."refreshTokenExpiresAt" IS NOT NULL AND sc."refreshTokenExpiresAt" <= b.expiring_utc)
        ) AS is_expiring_soon,
        (sc."refreshTokenExpiresAt" IS NULL) AS is_refresh_unknown
      FROM "SocialConnection" sc
      CROSS JOIN eval_bounds b
      WHERE sc."organizationId" = ${organizationId}
        AND sc."revokedAt" IS NULL
    )
    SELECT
      COUNT(*)::int AS linked_count,
      COUNT(*) FILTER (WHERE bucket = 'LOCALLY_ELIGIBLE')::int AS locally_eligible_count,
      COUNT(*) FILTER (WHERE bucket <> 'LOCALLY_ELIGIBLE')::int AS needs_attention_count,
      COUNT(*) FILTER (WHERE bucket = 'LOCALLY_ELIGIBLE' AND is_expiring_soon)::int AS expiring_soon_count,
      COUNT(*) FILTER (WHERE bucket = 'LOCALLY_ELIGIBLE' AND is_refresh_unknown)::int AS unknown_refresh_expiry_count,
      COUNT(*) FILTER (WHERE bucket = 'UNSUPPORTED_PROVIDER')::int AS unsupported_provider_count,
      COUNT(*) FILTER (WHERE bucket = 'REFRESH_UNCERTAIN')::int AS refresh_uncertain_count,
      COUNT(*) FILTER (WHERE bucket = 'GRANT_EXPIRED')::int AS grant_expired_count,
      COUNT(*) FILTER (WHERE bucket = 'ACCESS_TOKEN_EXPIRED')::int AS access_token_expired_count,
      COUNT(*) FILTER (WHERE bucket = 'MISSING_UPLOAD_SCOPE')::int AS missing_upload_scope_count
    FROM classified
  `);

  // COUNT without GROUP BY returns exactly one row even for an empty tenant.
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]) {
    throw new Error("Invalid social health aggregate result.");
  }
  const row = rows[0];
  const linkedCount = toSafeNonNegInt(row.linked_count, "linked_count");
  const locallyEligibleCount = toSafeNonNegInt(
    row.locally_eligible_count,
    "locally_eligible_count",
  );
  const needsAttentionCount = toSafeNonNegInt(
    row.needs_attention_count,
    "needs_attention_count",
  );
  const expiringSoonCount = toSafeNonNegInt(
    row.expiring_soon_count,
    "expiring_soon_count",
  );
  const unknownRefreshExpiryCount = toSafeNonNegInt(
    row.unknown_refresh_expiry_count,
    "unknown_refresh_expiry_count",
  );
  const reasons: SocialHealthReasons = {
    unsupportedProvider: toSafeNonNegInt(
      row.unsupported_provider_count,
      "unsupported_provider_count",
    ),
    refreshUncertain: toSafeNonNegInt(
      row.refresh_uncertain_count,
      "refresh_uncertain_count",
    ),
    grantExpired: toSafeNonNegInt(
      row.grant_expired_count,
      "grant_expired_count",
    ),
    accessTokenExpired: toSafeNonNegInt(
      row.access_token_expired_count,
      "access_token_expired_count",
    ),
    missingUploadScope: toSafeNonNegInt(
      row.missing_upload_scope_count,
      "missing_upload_scope_count",
    ),
  };

  const reasonSum =
    reasons.unsupportedProvider +
    reasons.refreshUncertain +
    reasons.grantExpired +
    reasons.accessTokenExpired +
    reasons.missingUploadScope;

  if (linkedCount !== locallyEligibleCount + needsAttentionCount) {
    throw new Error(
      `Social health invariant failed: linked (${linkedCount}) != eligible (${locallyEligibleCount}) + needsAttention (${needsAttentionCount}).`,
    );
  }
  if (reasonSum !== needsAttentionCount) {
    throw new Error(
      `Social health invariant failed: reasonSum (${reasonSum}) != needsAttention (${needsAttentionCount}).`,
    );
  }
  if (expiringSoonCount > locallyEligibleCount) {
    throw new Error(
      `Social health invariant failed: expiringSoon (${expiringSoonCount}) > eligible (${locallyEligibleCount}).`,
    );
  }
  if (unknownRefreshExpiryCount > locallyEligibleCount) {
    throw new Error(
      `Social health invariant failed: unknownRefreshExpiry (${unknownRefreshExpiryCount}) > eligible (${locallyEligibleCount}).`,
    );
  }

  return {
    organizationId,
    evaluatedAt: nowIso,
    liveVerified: false,
    expiringWindowHours,
    linkedCount,
    locallyEligibleCount,
    needsAttentionCount,
    expiringSoonCount,
    unknownRefreshExpiryCount,
    reasons,
  };
}

export function formatSocialHealthReasons(
  reasons: SocialHealthReasons,
): string {
  const parts: string[] = [];
  if (reasons.unsupportedProvider > 0) {
    parts.push(`${reasons.unsupportedProvider} unsupported provider`);
  }
  if (reasons.refreshUncertain > 0) {
    parts.push(`${reasons.refreshUncertain} refresh uncertain`);
  }
  if (reasons.grantExpired > 0) {
    parts.push(`${reasons.grantExpired} grant expired`);
  }
  if (reasons.accessTokenExpired > 0) {
    parts.push(`${reasons.accessTokenExpired} access token expired`);
  }
  if (reasons.missingUploadScope > 0) {
    parts.push(`${reasons.missingUploadScope} missing upload permission`);
  }
  return parts.join(", ");
}

export function formatSocialHealthMilestoneDetail(
  summary: SocialHealthSummary,
  includeBreakdown: boolean,
): string {
  if (summary.linkedCount === 0) {
    return "No social channel linked yet.";
  }
  if (!includeBreakdown) {
    return `${summary.linkedCount} linked channel connection${summary.linkedCount === 1 ? "" : "s"} (readiness details available to workspace staff).`;
  }
  const expiringSuffix =
    summary.expiringSoonCount > 0
      ? `, ${summary.expiringSoonCount} eligible expiring within ${summary.expiringWindowHours}h`
      : "";
  return `${summary.linkedCount} linked (${summary.locallyEligibleCount} locally eligible for YouTube upload review, ${summary.needsAttentionCount} need attention${expiringSuffix}; live status unverified).`;
}
