import { closeSocialFixture } from "./support/social-fixture";
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  YOUTUBE_UPLOAD_SCOPE,
  classifyChannelHealth,
  type SocialChannelItem,
} from "../apps/web/app/social-channel-helpers";
import {
  COMMAND_CENTER_INVALID_RESPONSE_MESSAGE,
  parseAndValidateCommandCenterResponse,
} from "../apps/web/app/command-center-helpers";
import {
  buildCommandCenterAlerts,
  computeWorkspaceOnboardingProgress,
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
} from "../packages/core/onboarding";
import { findForbiddenAlertFields } from "../packages/core/alerts";
import { AlertsService } from "../dist/apps/api/src/alerts";
import { ValueService } from "../dist/apps/api/src/value";
import {
  SOCIAL_EXPIRING_SOON_WINDOW_MS,
  SOCIAL_HEALTH_YOUTUBE_UPLOAD_SCOPE,
  querySocialHealthSummary,
} from "../dist/apps/api/src/social-health-summary";

const FIXED_NOW_MS = Date.parse("2026-12-30T12:00:00.000Z");
const FIXED_NOW = new Date(FIXED_NOW_MS);
const HOUR_MS = 60 * 60 * 1000;

function makeChannelRow(
  orgId: string,
  overrides: Partial<{
    accountLabel: string;
    externalAccountId: string;
    scopes: string[];
    tokenExpiresAt: Date | null;
    refreshTokenExpiresAt: Date | null;
    refreshPendingAt: Date | null;
    revokedAt: Date | null;
  }> = {},
) {
  return {
    organizationId: orgId,
    provider: "YOUTUBE" as const,
    externalAccountId: overrides.externalAccountId ?? `acct-${randomUUID()}`,
    accountLabel:
      overrides.accountLabel ?? `Channel ${randomUUID().slice(0, 6)}`,
    scopes: overrides.scopes ?? [YOUTUBE_UPLOAD_SCOPE],
    accessTokenCiphertext: `enc-access-${randomUUID()}`,
    refreshTokenCiphertext: `enc-refresh-${randomUUID()}`,
    tokenExpiresAt:
      overrides.tokenExpiresAt === undefined
        ? new Date(FIXED_NOW_MS + 72 * HOUR_MS)
        : overrides.tokenExpiresAt,
    refreshTokenExpiresAt:
      overrides.refreshTokenExpiresAt === undefined
        ? new Date(FIXED_NOW_MS + 30 * 24 * HOUR_MS)
        : overrides.refreshTokenExpiresAt,
    refreshPendingAt: overrides.refreshPendingAt ?? null,
    revokedAt: overrides.revokedAt ?? null,
  };
}

function toChannelItem(
  row: {
    organizationId: string;
    provider: string;
    externalAccountId: string;
    accountLabel: string;
    scopes: string[];
    tokenExpiresAt: Date | null;
    refreshTokenExpiresAt: Date | null;
    refreshPendingAt: Date | null;
    revokedAt: Date | null;
  },
  id: string,
): SocialChannelItem {
  return {
    id,
    organizationId: row.organizationId,
    provider: row.provider,
    accountLabel: row.accountLabel,
    externalAccountId: row.externalAccountId,
    scopes: [...row.scopes],
    tokenExpiresAt: row.tokenExpiresAt
      ? row.tokenExpiresAt.toISOString()
      : null,
    refreshTokenExpiresAt: row.refreshTokenExpiresAt
      ? row.refreshTokenExpiresAt.toISOString()
      : null,
    refreshPendingAt: row.refreshPendingAt
      ? row.refreshPendingAt.toISOString()
      : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
  };
}

function makeBaseCommandCenterPayload(orgId: string, socialHealth: unknown) {
  const onboarding = computeWorkspaceOnboardingProgress({
    profile: { name: "Org", industry: "SaaS", products: "OS" },
    creativeDna: null,
    activeConnectionCount: 1,
    succeededStrategyCount: 0,
    approvedStrategyCount: 0,
    inFlightStrategyCount: 0,
    contentCount: 0,
    approvedContentCount: 0,
    preparedIntentsCount: 0,
    scheduledCount: 0,
    confirmedPublicationCount: 0,
  });
  return {
    readOnly: true,
    organizationId: orgId,
    organizationName: "Org",
    today: { timezone: "UTC", localDate: "2026-12-30" },
    onboarding,
    todaysPlan: {
      scheduledTodayCount: 0,
      plannedTodayCount: 0,
      contentInReviewCount: 0,
      aiAwaitingReviewCount: 0,
      schedules: [],
    },
    contentReady: {
      approvedContentCount: 0,
      approvedRenderCount: 0,
      preparedIntentsCount: 0,
      items: [],
    },
    alerts: buildCommandCenterAlerts({
      role: "OWNER",
      unknownAttemptCount: 0,
      needsReviewScheduleCount: 0,
      failedAi7d: 0,
      failedMedia7d: 0,
      failedRender7d: 0,
      connectionAttentionCount: 0,
      creditMode: "self_hosted",
      creditAvailable: 100,
      creditLowThreshold: 5,
      onboarding,
    }),
    socialHealth,
    timeSaved: { availableForRole: false, reason: "Restricted for test." },
    externalMetrics: {
      available: false,
      reason: EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
    },
  };
}

describe("SOCIAL-HEALTH-01 Alerts & Command Center reporting parity", () => {
  let dbNode: PGlite;
  let server: PGLiteSocketServer;
  let prisma: PrismaClient;
  let alertsService: AlertsService;
  let valueService: ValueService;

  before(async () => {
    dbNode = await PGlite.create();
    for (const migration of applicationMigrations(
      fileURLToPath(new URL("..", import.meta.url)),
    )) {
      await dbNode.exec(migration.sql);
    }
    server = new PGLiteSocketServer({ db: dbNode, host: "127.0.0.1", port: 0 });
    await server.start();
    const rawUrl = server.getServerConn();
    const baseUrl = rawUrl.startsWith("postgresql://")
      ? rawUrl
      : `postgresql://postgres:postgres@${rawUrl}/postgres`;
    const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();

    const fakeCache = {
      client: {
        ping: async () => "PONG",
        get: async () => null,
      },
    };
    alertsService = new AlertsService(prisma as any, fakeCache as any);
    valueService = new ValueService(prisma as any);
  });

  after(() => closeSocialFixture(prisma, server, dbNode));

  test("upload scope constant matches social-channel-helpers", () => {
    assert.equal(SOCIAL_HEALTH_YOUTUBE_UPLOAD_SCOPE, YOUTUBE_UPLOAD_SCOPE);
  });

  test("alerts.ts never claims 'require no re-auth' across grant expiry, missing scope, shorthand scope, null/expired access, and pending refresh", async () => {
    const scenarios = [
      {
        name: "future access + expired refresh grant",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            tokenExpiresAt: new Date(Date.now() + 72 * HOUR_MS),
            refreshTokenExpiresAt: new Date(Date.now() - 1_000),
          }),
        expectedReasonKey: "socialGrantExpiredCount",
      },
      {
        name: "missing youtube.upload scope",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
            tokenExpiresAt: new Date(Date.now() + 72 * HOUR_MS),
          }),
        expectedReasonKey: "socialMissingUploadScopeCount",
      },
      {
        name: "shorthand youtube.upload scope is not eligible",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            scopes: ["youtube.upload"],
            tokenExpiresAt: new Date(Date.now() + 72 * HOUR_MS),
          }),
        expectedReasonKey: "socialMissingUploadScopeCount",
      },
      {
        name: "absent access token expiry",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            tokenExpiresAt: null,
            refreshTokenExpiresAt: new Date(Date.now() + 10 * 24 * HOUR_MS),
          }),
        expectedReasonKey: "socialAccessTokenExpiredCount",
      },
      {
        name: "expired access token with valid refresh grant",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            tokenExpiresAt: new Date(Date.now() - 1_000),
            refreshTokenExpiresAt: new Date(Date.now() + 10 * 24 * HOUR_MS),
          }),
        expectedReasonKey: "socialAccessTokenExpiredCount",
      },
      {
        name: "pending refresh uncertain",
        row: (orgId: string) =>
          makeChannelRow(orgId, {
            refreshPendingAt: new Date(Date.now() - 60_000),
          }),
        expectedReasonKey: "socialRefreshUncertainCount",
      },
    ];

    for (const scenario of scenarios) {
      const org = await prisma.organization.create({
        data: { name: `Mismatch ${scenario.name}` },
      });
      await prisma.socialConnection.create({ data: scenario.row(org.id) });

      const alerts = await alertsService.getAlerts(org.id, "OWNER", {});
      const providerAlert = alerts.alerts.find(
        (a) => a.id === "PROVIDER_UNAVAILABLE",
      )!;
      assert.equal(
        providerAlert.state,
        "ACTIVE",
        `${scenario.name}: PROVIDER_UNAVAILABLE must be ACTIVE`,
      );
      assert.equal(
        providerAlert.summary.includes("require no re-auth"),
        false,
        `${scenario.name}: must not say 'require no re-auth'`,
      );
      assert.equal(
        providerAlert.remediation.includes("in Settings"),
        false,
        `${scenario.name}: remediation must point to Connections, not Settings`,
      );
      assert.equal(
        providerAlert.remediation.includes("Connections"),
        true,
        `${scenario.name}: remediation must mention Connections`,
      );
      assert.equal(providerAlert.details.socialNeedsAttentionCount, 1);
      assert.equal(providerAlert.details.socialLocallyEligibleCount, 0);
      assert.equal(providerAlert.details[scenario.expectedReasonKey], 1);
      assert.equal(providerAlert.details.socialLiveVerified, false);
      assert.equal(providerAlert.details.socialHealthUnavailable, false);
      assert.deepEqual(findForbiddenAlertFields(alerts), []);

      const cmd = await valueService.getCommandCenter(org.id, "OWNER");
      const connAlert = cmd.alerts.find(
        (a) => a.code === "connection_attention",
      );
      assert.ok(connAlert, `${scenario.name}: connection_attention missing`);
      assert.equal(connAlert.count, 1);
      const socialHealth = (cmd as Record<string, any>).socialHealth;
      assert.equal(socialHealth.linkedCount, 1);
      assert.equal(socialHealth.locallyEligibleCount, 0);
      assert.equal(socialHealth.needsAttentionCount, 1);
      assert.equal(socialHealth.liveVerified, false);
    }
  });

  test("alerts.ts reports UNAVAILABLE (never CLEAR or 0) when social health query fails, and keeps AI outage separate when both happen", async () => {
    const org = await prisma.organization.create({
      data: { name: "Social Health Unavailable Org" },
    });
    const throwingDb = new Proxy(prisma as any, {
      get(target, prop) {
        if (prop === "$queryRaw") {
          return async (...args: unknown[]) => {
            const sqlObj = args[0] as { strings?: string[] };
            const text = Array.isArray(sqlObj?.strings)
              ? sqlObj.strings.join(" ")
              : String(args[0]);
            if (text.includes("SocialConnection")) {
              throw new Error("Simulated social health query outage");
            }
            return target.$queryRaw(...args);
          };
        }
        return target[prop];
      },
    });
    const fakeCache = {
      client: {
        ping: async () => "PONG",
        get: async () => null,
      },
    };
    const failingAlertsService = new AlertsService(
      throwingDb,
      fakeCache as any,
    );
    const res = await failingAlertsService.getAlerts(org.id, "OWNER", {});
    const providerAlert = res.alerts.find(
      (a) => a.id === "PROVIDER_UNAVAILABLE",
    )!;
    assert.equal(providerAlert.state, "UNAVAILABLE");
    assert.equal(providerAlert.count, null);
    assert.equal(providerAlert.details.socialHealthUnavailable, true);
    assert.equal(providerAlert.details.socialLinkedCount, null);
    assert.equal(providerAlert.details.socialLiveVerified, null);
    assert.equal(providerAlert.summary.includes("require no re-auth"), false);
    assert.equal(providerAlert.summary.includes("unavailable"), true);

    const analyticsSync = res.alerts.find(
      (a) => a.id === "ANALYTICS_SYNC_FAILED",
    )!;
    assert.equal(analyticsSync.state, "UNAVAILABLE");
    assert.equal(analyticsSync.count, null);
    assert.equal(analyticsSync.details.activeSocialConnections, null);
  });

  test("mixed 101+ tenant fixture matches classifyChannelHealth precedence, excludes revoked/other-tenant rows, avoids double-counting expiring soon, and enforces RBAC + zero leakage", async () => {
    const org = await prisma.organization.create({
      data: { name: "Mixed 101+ Org" },
    });
    const otherOrg = await prisma.organization.create({
      data: { name: "Unrelated Tenant Org" },
    });

    const nowMs = Date.now();
    const secretLabel = "PRIVATE_ACCOUNT_LABEL_DO_NOT_LEAK";
    const secretExtId = "UC_PRIVATE_EXT_ID_DO_NOT_LEAK";

    const fixtures = [
      // 30 revoked rows (must be excluded from linkedCount and all buckets)
      ...Array.from({ length: 30 }, (_, i) =>
        makeChannelRow(org.id, {
          accountLabel: `${secretLabel}-revoked-${i}`,
          externalAccountId: `${secretExtId}-rev-${i}`,
          revokedAt: new Date(nowMs - HOUR_MS),
          refreshPendingAt: new Date(nowMs - HOUR_MS),
          tokenExpiresAt: new Date(nowMs - HOUR_MS),
        }),
      ),
      // 12 YouTube refresh pending + expired grant + missing scope (precedence -> REFRESH_UNCERTAIN)
      ...Array.from({ length: 12 }, () =>
        makeChannelRow(org.id, {
          refreshPendingAt: new Date(nowMs - HOUR_MS),
          refreshTokenExpiresAt: new Date(nowMs - HOUR_MS),
          tokenExpiresAt: new Date(nowMs - HOUR_MS),
          scopes: [],
        }),
      ),
      // 15 YouTube grant expired + missing scope + future access (precedence -> GRANT_EXPIRED)
      ...Array.from({ length: 15 }, () =>
        makeChannelRow(org.id, {
          refreshTokenExpiresAt: new Date(nowMs - 1_000),
          tokenExpiresAt: new Date(nowMs + 72 * HOUR_MS),
          scopes: [],
        }),
      ),
      // 14 YouTube access expired or null with unknown/future grant + missing scope (precedence -> ACCESS_TOKEN_EXPIRED)
      ...Array.from({ length: 7 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: new Date(nowMs - 1_000),
          refreshTokenExpiresAt: null,
          scopes: [],
        }),
      ),
      ...Array.from({ length: 7 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: null,
          refreshTokenExpiresAt: new Date(nowMs + 10 * 24 * HOUR_MS),
          scopes: [],
        }),
      ),
      // 16 YouTube missing upload scope (precedence -> MISSING_UPLOAD_SCOPE)
      ...Array.from({ length: 16 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: new Date(nowMs + 12 * HOUR_MS),
          scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
        }),
      ),
      // 20 eligible far-future (NOT expiring soon), 10 with null refresh grant (unknown)
      ...Array.from({ length: 10 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: new Date(nowMs + 120 * HOUR_MS),
          refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * HOUR_MS),
        }),
      ),
      ...Array.from({ length: 10 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: new Date(nowMs + 120 * HOUR_MS),
          refreshTokenExpiresAt: null,
        }),
      ),
      // 25 eligible expiring soon within 48h (15 via access, 10 via grant — zero double count with needsAttention)
      ...Array.from({ length: 15 }, (_, i) =>
        makeChannelRow(org.id, {
          accountLabel: `${secretLabel}-expiring-${i}`,
          externalAccountId: `${secretExtId}-exp-${i}`,
          tokenExpiresAt: new Date(nowMs + 24 * HOUR_MS),
          refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * HOUR_MS),
        }),
      ),
      ...Array.from({ length: 10 }, () =>
        makeChannelRow(org.id, {
          tokenExpiresAt: new Date(nowMs + 120 * HOUR_MS),
          refreshTokenExpiresAt: new Date(nowMs + 24 * HOUR_MS),
        }),
      ),
    ];

    await prisma.socialConnection.createMany({ data: fixtures });
    await prisma.socialConnection.createMany({
      data: Array.from({ length: 5 }, () =>
        makeChannelRow(otherOrg.id, {
          refreshPendingAt: new Date(nowMs - HOUR_MS),
          accountLabel: "OTHER_TENANT_PRIVATE_LABEL",
        }),
      ),
    });

    const evalMs = Date.now();
    const expected = {
      linked: 0,
      eligible: 0,
      needsAttention: 0,
      refreshUncertain: 0,
      grantExpired: 0,
      accessExpired: 0,
      missingScope: 0,
    };
    for (let i = 0; i < fixtures.length; i += 1) {
      const f = fixtures[i]!;
      if (f.revokedAt) continue;
      expected.linked += 1;
      const health = classifyChannelHealth(toChannelItem(f, `id-${i}`), evalMs);
      if (health.state === "LOCALLY_ELIGIBLE") expected.eligible += 1;
      else expected.needsAttention += 1;
      if (health.state === "REFRESH_UNCERTAIN") expected.refreshUncertain += 1;
      if (health.state === "GRANT_EXPIRED") expected.grantExpired += 1;
      if (health.state === "ACCESS_TOKEN_EXPIRED") expected.accessExpired += 1;
      if (health.state === "MISSING_UPLOAD_SCOPE") expected.missingScope += 1;
    }

    assert.equal(expected.linked, 102);
    assert.equal(expected.eligible, 45);
    assert.equal(expected.needsAttention, 57);

    const alerts = await alertsService.getAlerts(org.id, "OWNER", {});
    const pAlert = alerts.alerts.find((a) => a.id === "PROVIDER_UNAVAILABLE")!;
    assert.equal(pAlert.details.socialLinkedCount, 102);
    assert.equal(pAlert.details.socialLocallyEligibleCount, 45);
    assert.equal(pAlert.details.socialNeedsAttentionCount, 57);
    assert.equal(pAlert.details.socialExpiringSoonCount, 25);
    assert.equal(pAlert.details.socialUnknownRefreshExpiryCount, 10);
    assert.equal(pAlert.details.socialUnsupportedProviderCount, 0);
    assert.equal(pAlert.details.socialRefreshUncertainCount, 12);
    assert.equal(pAlert.details.socialGrantExpiredCount, 15);
    assert.equal(pAlert.details.socialAccessTokenExpiredCount, 14);
    assert.equal(pAlert.details.socialMissingUploadScopeCount, 16);
    assert.equal(pAlert.count, 57); // NO double counting of 25 expiring-soon!
    assert.equal(pAlert.details.reauthSocialConnections, 27); // legacy: 12 refreshPending + 15 grantExpired

    const serializedAlerts = JSON.stringify(alerts);
    assert.equal(serializedAlerts.includes(secretLabel), false);
    assert.equal(serializedAlerts.includes(secretExtId), false);
    assert.equal(
      serializedAlerts.includes("OTHER_TENANT_PRIVATE_LABEL"),
      false,
    );
    assert.equal(serializedAlerts.includes("enc-access-"), false);
    assert.equal(serializedAlerts.includes("youtube.readonly"), false);

    const cmd = await valueService.getCommandCenter(org.id, "OWNER");
    const socialHealth = (cmd as Record<string, any>).socialHealth;
    assert.equal(socialHealth.linkedCount, 102);
    assert.equal(socialHealth.locallyEligibleCount, 45);
    assert.equal(socialHealth.needsAttentionCount, 57);
    assert.equal(socialHealth.expiringSoonCount, 25);
    assert.equal(socialHealth.unknownRefreshExpiryCount, 10);
    assert.deepEqual(socialHealth.reasons, {
      unsupportedProvider: 0,
      refreshUncertain: 12,
      grantExpired: 15,
      accessTokenExpired: 14,
      missingUploadScope: 16,
    });
    const connAlert = cmd.alerts.find(
      (a) => a.code === "connection_attention",
    )!;
    assert.equal(connAlert.count, 57);
    assert.equal(connAlert.actionLabel, "Open Connections");

    // CLIENT role must NOT receive granular socialHealth counts or connection_attention
    const clientCmd = await valueService.getCommandCenter(org.id, "CLIENT");
    assert.equal(
      (clientCmd as Record<string, any>).socialHealth.availableForRole,
      false,
    );
    assert.equal(
      clientCmd.alerts.some((a) => a.code === "connection_attention"),
      false,
    );
    assert.equal(JSON.stringify(clientCmd).includes("locally eligible"), false);
  });

  test("handles 0 links, disconnected-only links, expiring-only warning, and exact now / +/-1 ms boundaries", async () => {
    const emptyOrg = await prisma.organization.create({
      data: { name: "Zero Links Org" },
    });
    const revokedOnlyOrg = await prisma.organization.create({
      data: { name: "Revoked Only Org" },
    });
    const expiringOnlyOrg = await prisma.organization.create({
      data: { name: "Expiring Only Org" },
    });
    const boundaryOrg = await prisma.organization.create({
      data: { name: "Boundary Org" },
    });

    await prisma.socialConnection.create({
      data: makeChannelRow(revokedOnlyOrg.id, {
        revokedAt: new Date(FIXED_NOW_MS - 1_000),
      }),
    });
    await prisma.socialConnection.create({
      data: makeChannelRow(expiringOnlyOrg.id, {
        tokenExpiresAt: new Date(Date.now() + 12 * HOUR_MS),
        refreshTokenExpiresAt: new Date(Date.now() + 30 * 24 * HOUR_MS),
      }),
    });

    const boundaryRows = [
      // access === now -> ACCESS_TOKEN_EXPIRED
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 10 * 24 * HOUR_MS),
      }),
      // access === now - 1ms -> ACCESS_TOKEN_EXPIRED
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS - 1),
        refreshTokenExpiresAt: null,
      }),
      // access === now + 1ms -> LOCALLY_ELIGIBLE (and expiringSoon!)
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + 1),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 10 * 24 * HOUR_MS),
      }),
      // grant === now -> GRANT_EXPIRED (even with future access)
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + 72 * HOUR_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS),
      }),
      // grant === now - 1ms -> GRANT_EXPIRED
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + 72 * HOUR_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS - 1),
      }),
      // grant === now + 1ms -> LOCALLY_ELIGIBLE (and expiringSoon!)
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + 72 * HOUR_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 1),
      }),
      // access === now + 48h exact -> LOCALLY_ELIGIBLE + expiringSoon
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + SOCIAL_EXPIRING_SOON_WINDOW_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 10 * 24 * HOUR_MS),
      }),
      // access === now + 48h + 1ms -> LOCALLY_ELIGIBLE + NOT expiringSoon
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(
          FIXED_NOW_MS + SOCIAL_EXPIRING_SOON_WINDOW_MS + 1,
        ),
        refreshTokenExpiresAt: new Date(
          FIXED_NOW_MS + SOCIAL_EXPIRING_SOON_WINDOW_MS + 1,
        ),
      }),
      // SQL null element inside scopes array -> MISSING_UPLOAD_SCOPE
      makeChannelRow(boundaryOrg.id, {
        tokenExpiresAt: new Date(FIXED_NOW_MS + 72 * HOUR_MS),
        refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 10 * 24 * HOUR_MS),
        scopes: [],
      }),
    ];
    await prisma.socialConnection.createMany({ data: boundaryRows });

    const summary = await querySocialHealthSummary(
      prisma,
      boundaryOrg.id,
      FIXED_NOW,
      SOCIAL_EXPIRING_SOON_WINDOW_MS,
    );
    assert.equal(summary.linkedCount, 9);
    assert.equal(summary.locallyEligibleCount, 4);
    assert.equal(summary.needsAttentionCount, 5);
    assert.equal(summary.expiringSoonCount, 3);
    assert.deepEqual(summary.reasons, {
      unsupportedProvider: 0,
      refreshUncertain: 0,
      grantExpired: 2,
      accessTokenExpired: 2,
      missingUploadScope: 1,
    });

    // Cross-check every single boundary row against classifyChannelHealth
    let eligibleCheck = 0;
    for (let i = 0; i < boundaryRows.length; i += 1) {
      const state = classifyChannelHealth(
        toChannelItem(boundaryRows[i]!, `bnd-${i}`),
        FIXED_NOW_MS,
      ).state;
      if (state === "LOCALLY_ELIGIBLE") eligibleCheck += 1;
    }
    assert.equal(summary.locallyEligibleCount, eligibleCheck);

    // 0 links & revoked-only org
    const emptyAlerts = await alertsService.getAlerts(emptyOrg.id, "OWNER", {});
    const emptyProvider = emptyAlerts.alerts.find(
      (a) => a.id === "PROVIDER_UNAVAILABLE",
    )!;
    assert.equal(emptyProvider.details.socialLinkedCount, 0);
    assert.equal(emptyProvider.details.socialNeedsAttentionCount, 0);
    assert.equal(emptyProvider.state, "UNAVAILABLE");
    assert.equal(emptyProvider.count, null);

    const revCmd = await valueService.getCommandCenter(
      revokedOnlyOrg.id,
      "OWNER",
    );
    assert.equal((revCmd as Record<string, any>).socialHealth.linkedCount, 0);
    assert.equal(
      revCmd.onboarding.milestones.find((m) => m.id === "social_connections")!
        .done,
      false,
    );

    // Expiring-only org: alerts PROVIDER_UNAVAILABLE stays CLEAR (0 blocked), Command Center emits expiring warning
    const expAlerts = await alertsService.getAlerts(
      expiringOnlyOrg.id,
      "OWNER",
      {},
    );
    const expProvider = expAlerts.alerts.find(
      (a) => a.id === "PROVIDER_UNAVAILABLE",
    )!;
    assert.equal(expProvider.details.socialNeedsAttentionCount, 0);
    assert.equal(expProvider.details.socialExpiringSoonCount, 1);
    assert.equal(
      expProvider.summary.includes("1 eligible channel(s) expire"),
      true,
    );

    const expCmd = await valueService.getCommandCenter(
      expiringOnlyOrg.id,
      "OWNER",
    );
    const expConnAlert = expCmd.alerts.find(
      (a) => a.code === "connection_attention",
    );
    assert.ok(expConnAlert);
    assert.equal(expConnAlert.count, 1);
    assert.equal(expConnAlert.title.includes("expiring within 48h"), true);
  });

  test("unsupported provider SQL branch takes precedence over pending refresh, expired grant, null access, and missing scope (ephemeral PGlite enum)", async () => {
    const isoNode = await PGlite.create();
    let isoServer: PGLiteSocketServer | null = null;
    let isoPrisma: PrismaClient | null = null;
    try {
      for (const migration of applicationMigrations(
        fileURLToPath(new URL("..", import.meta.url)),
      )) {
        await isoNode.exec(migration.sql);
      }
      await isoNode.exec(
        `ALTER TYPE "SocialProvider" ADD VALUE IF NOT EXISTS 'INSTAGRAM'`,
      );
      isoServer = new PGLiteSocketServer({
        db: isoNode,
        host: "127.0.0.1",
        port: 0,
      });
      await isoServer.start();
      const rawUrl = isoServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const url = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      isoPrisma = new PrismaClient({ datasources: { db: { url } } });
      await isoPrisma.$connect();

      const org = await isoPrisma.organization.create({
        data: { name: "Unsupported Provider SQL Org" },
      });
      await isoNode.exec(
        `INSERT INTO "SocialConnection" (
          "id", "organizationId", "provider", "externalAccountId", "accountLabel",
          "scopes", "accessTokenCiphertext", "tokenExpiresAt", "refreshTokenExpiresAt",
          "refreshPendingAt", "revokedAt", "createdAt", "updatedAt"
        ) VALUES (
          '${randomUUID()}', '${org.id}', 'INSTAGRAM', 'ig-1', 'IG Test',
          ARRAY[]::text[], 'enc-ig', NULL, '2026-01-01T00:00:00Z',
          '2026-01-01T00:00:00Z', NULL, NOW(), NOW()
        )`,
      );

      const summary = await querySocialHealthSummary(
        isoPrisma,
        org.id,
        FIXED_NOW,
      );
      assert.equal(summary.linkedCount, 1);
      assert.equal(summary.locallyEligibleCount, 0);
      assert.equal(summary.needsAttentionCount, 1);
      assert.deepEqual(summary.reasons, {
        unsupportedProvider: 1,
        refreshUncertain: 0,
        grantExpired: 0,
        accessTokenExpired: 0,
        missingUploadScope: 0,
      });
    } finally {
      await isoPrisma?.$disconnect().catch(() => {});
      await isoServer?.stop().catch(() => {});
      await isoNode.close().catch(() => {});
    }
  });

  test("command-center-helpers strictly validates socialHealth invariants and role restrictions", () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const validHealth = {
      availableForRole: true,
      organizationId: orgId,
      evaluatedAt: FIXED_NOW.toISOString(),
      liveVerified: false,
      expiringWindowHours: 48,
      linkedCount: 3,
      locallyEligibleCount: 1,
      needsAttentionCount: 2,
      expiringSoonCount: 1,
      unknownRefreshExpiryCount: 0,
      reasons: {
        unsupportedProvider: 0,
        refreshUncertain: 1,
        grantExpired: 1,
        accessTokenExpired: 0,
        missingUploadScope: 0,
      },
    };

    const parsed = parseAndValidateCommandCenterResponse(
      makeBaseCommandCenterPayload(orgId, validHealth),
      { organizationId: orgId, role: "OWNER" },
    );
    assert.equal(parsed.socialHealth?.availableForRole, true);

    const invalidCases = [
      { ...validHealth, liveVerified: true },
      {
        ...validHealth,
        organizationId: "99999999-9999-4999-8999-999999999999",
      },
      { ...validHealth, linkedCount: 4 },
      { ...validHealth, expiringSoonCount: 2 },
      { ...validHealth, unknownRefreshExpiryCount: 2 },
      {
        ...validHealth,
        reasons: { ...validHealth.reasons, missingUploadScope: 1 },
      },
      { ...validHealth, accountLabel: "LEAK" },
      { availableForRole: false, reason: "Denied", linkedCount: 3 },
    ];
    for (const bad of invalidCases) {
      assert.throws(
        () =>
          parseAndValidateCommandCenterResponse(
            makeBaseCommandCenterPayload(orgId, bad),
            { organizationId: orgId, role: "OWNER" },
          ),
        new RegExp(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE),
      );
    }

    // CLIENT cannot accept availableForRole: true
    assert.throws(
      () =>
        parseAndValidateCommandCenterResponse(
          makeBaseCommandCenterPayload(orgId, validHealth),
          { organizationId: orgId, role: "CLIENT" },
        ),
      new RegExp(COMMAND_CENTER_INVALID_RESPONSE_MESSAGE),
    );
  });
});

test("social health requires one complete aggregate even for an empty workspace", async () => {
  const read = (rows: unknown[]) =>
    querySocialHealthSummary({ $queryRaw: async <T>() => rows as T }, "empty");
  const zero = {
    linked_count: 0,
    locally_eligible_count: 0n,
    needs_attention_count: "0",
    expiring_soon_count: 0,
    unknown_refresh_expiry_count: 0,
    unsupported_provider_count: 0,
    refresh_uncertain_count: 0,
    grant_expired_count: 0,
    access_token_expired_count: 0,
    missing_upload_scope_count: 0,
  };
  assert.equal((await read([zero])).linkedCount, 0);
  for (const rows of [[], [zero, zero], [{}]]) {
    await assert.rejects(read(rows), /social health aggregate/i);
  }
  for (const value of [null, undefined, "", "  ", "0e2", -1, 2 ** 53]) {
    await assert.rejects(
      read([{ ...zero, grant_expired_count: value }]),
      /grant_expired_count/,
    );
  }
});
