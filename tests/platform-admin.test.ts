import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  DEFAULT_PLATFORM_OVERVIEW_TAKE,
  ERASED_WORKSPACE_NAME,
  LEGAL_HOLD_ENABLED_ACTION,
  LEGAL_HOLD_RELEASED_ACTION,
  MAX_PLATFORM_OVERVIEW_TAKE,
  WORKSPACE_ERASED_ACTION,
  findForbiddenPlatformFields,
  isPlatformAdminEligible,
  isWorkspaceErased,
  parseConfiguredPlatformAdminIds,
  parsePlatformOrgOverviewQuery,
  parsePlatformUserOverviewQuery,
  resolveLegalHoldMap,
  sanitizePlatformOrganizationDetail,
  sanitizePlatformOrganizationSummary,
  sanitizePlatformUserDetail,
  sanitizePlatformUserSummary,
} from "../packages/core/platform-admin";
import { PlatformGuard } from "../dist/apps/api/src/credits";
import { PlatformAdminService } from "../dist/apps/api/src/platform-admin";

describe("ADMIN-01A Platform Admin Overview - Unit & DB Contracts", () => {
  test("query parsers enforce bounded pagination, strict booleans, UUID cursors, and unknown-key rejection", () => {
    const orgDefault = parsePlatformOrgOverviewQuery({});
    assert.equal(orgDefault.take, DEFAULT_PLATFORM_OVERVIEW_TAKE);
    assert.equal(orgDefault.cursor, undefined);
    assert.equal(orgDefault.search, undefined);
    assert.equal(orgDefault.erased, undefined);

    const orgFiltered = parsePlatformOrgOverviewQuery({
      take: "10",
      search: "  Alpha Org  ",
      erased: "false",
      cursor: "00000000-0000-4000-8000-000000000001",
    });
    assert.equal(orgFiltered.take, 10);
    assert.equal(orgFiltered.search, "Alpha Org");
    assert.equal(orgFiltered.erased, false);
    assert.equal(orgFiltered.cursor, "00000000-0000-4000-8000-000000000001");

    const userFiltered = parsePlatformUserOverviewQuery({
      take: String(MAX_PLATFORM_OVERVIEW_TAKE),
      verified: "true",
      search: "   ",
    });
    assert.equal(userFiltered.take, MAX_PLATFORM_OVERVIEW_TAKE);
    assert.equal(userFiltered.verified, true);
    assert.equal(userFiltered.search, undefined);

    assert.throws(() => parsePlatformOrgOverviewQuery({ take: "0" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ take: "-2" }));
    assert.throws(() =>
      parsePlatformOrgOverviewQuery({
        take: String(MAX_PLATFORM_OVERVIEW_TAKE + 1),
      }),
    );
    assert.throws(() => parsePlatformOrgOverviewQuery({ take: "1.5" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ take: "abc" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ take: "" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ cursor: "bad-id" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ erased: "yes" }));
    assert.throws(() => parsePlatformOrgOverviewQuery({ unknown: "1" }));
    assert.throws(() => parsePlatformUserOverviewQuery({ verified: "1" }));
    assert.throws(() =>
      parsePlatformUserOverviewQuery({ passwordHash: "leak" }),
    );
  });

  test("platform authority parser requires explicit allowlisted ID AND verified email", () => {
    const ids = parseConfiguredPlatformAdminIds(" id-a , , id-b,id-c ");
    assert.deepEqual(ids, ["id-a", "id-b", "id-c"]);
    assert.equal(
      isPlatformAdminEligible({ id: "id-a", verifiedAt: new Date() }, ids),
      true,
    );
    assert.equal(
      isPlatformAdminEligible({ id: "id-a", verifiedAt: null }, ids),
      false,
    );
    assert.equal(
      isPlatformAdminEligible(
        { id: "tenant-owner", verifiedAt: new Date() },
        ids,
      ),
      false,
    );
  });

  test("legal hold and erasure helpers track latest hold state and erased workspaces", () => {
    const now = new Date("2026-12-01T00:00:00.000Z");
    const earlier = new Date("2026-11-30T00:00:00.000Z");
    const holds = resolveLegalHoldMap([
      {
        organizationId: "org-released",
        action: LEGAL_HOLD_RELEASED_ACTION,
        createdAt: now,
      },
      {
        organizationId: "org-released",
        action: LEGAL_HOLD_ENABLED_ACTION,
        createdAt: earlier,
      },
      {
        organizationId: "org-held",
        action: LEGAL_HOLD_ENABLED_ACTION,
        createdAt: earlier,
      },
    ]);
    assert.equal(holds.get("org-released")?.active, false);
    assert.equal(holds.get("org-held")?.active, true);
    assert.equal(isWorkspaceErased({ name: ERASED_WORKSPACE_NAME }), true);
    assert.equal(isWorkspaceErased({ name: "Active Org" }, false), false);
    assert.equal(isWorkspaceErased({ name: "Active Org" }, true), true);
  });

  test("sanitizers drop extra sensitive fields and produce zero forbidden key paths", () => {
    const orgInput = {
      id: "00000000-0000-4000-8000-000000000010",
      name: "Sanitized Workspace",
      timezone: "UTC",
      settingsRevision: 3,
      createdAt: new Date("2026-12-01T10:00:00.000Z"),
      hasErasedAudit: false,
      legalHold: {
        active: true,
        updatedAt: new Date("2026-12-02T10:00:00.000Z"),
      },
      pendingInvitationCount: 2,
      counts: {
        members: 2,
        contentItems: 4,
        campaigns: 1,
        assets: 3,
        renderJobs: 2,
        aiJobs: 5,
        mediaGenerations: 1,
        activeSocialConnections: 1,
        locallyEligibleYoutubeConnections: 0,
      },
      credits: { available: 40, reserved: 3, revision: 2 },
      subscription: {
        planId: "growth",
        planName: "Growth",
        status: "active",
        cancelAtPeriodEnd: false,
        currentPeriodStart: new Date("2026-12-01T00:00:00.000Z"),
        currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
        externalCustomerId: "cus_secret_123",
        externalSubscriptionId: "sub_secret_123",
        provider: "stripe",
      },
      members: [
        {
          userId: "00000000-0000-4000-8000-000000000020",
          name: "Owner",
          email: "owner@example.test",
          verifiedAt: new Date("2026-11-01T00:00:00.000Z"),
          role: "OWNER",
          joinedAt: new Date("2026-11-01T00:00:00.000Z"),
          passwordHash: "scrypt:salt:hash",
        },
      ],
      accessTokenCiphertext: "secret-cipher",
    } as any;

    const summary = sanitizePlatformOrganizationSummary(orgInput);
    const detail = sanitizePlatformOrganizationDetail(orgInput);
    assert.equal(detail.counts.locallyEligibleYoutubeConnections, 0);
    assert.equal("locallyEligibleYoutubeConnections" in summary.counts, false);
    assert.deepEqual(findForbiddenPlatformFields(summary), []);
    assert.deepEqual(findForbiddenPlatformFields(detail), []);
    assert.equal("accessTokenCiphertext" in summary, false);
    assert.equal("externalCustomerId" in (summary.subscription || {}), false);
    assert.equal("passwordHash" in detail.members[0], false);

    const userInput = {
      id: "00000000-0000-4000-8000-000000000030",
      name: "Admin User",
      email: "admin@example.test",
      verifiedAt: new Date("2026-11-01T00:00:00.000Z"),
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      platformAdminConfigured: true,
      membershipCount: 2,
      activeSessionCount: 1,
      passwordHash: "scrypt:secret",
      tokens: [{ tokenHash: "tok" }],
      memberships: [
        {
          organizationId: orgInput.id,
          organizationName: "Sanitized Workspace",
          role: "OWNER",
          joinedAt: new Date("2026-11-01T00:00:00.000Z"),
        },
      ],
    } as any;
    const userSummary = sanitizePlatformUserSummary(userInput);
    const userDetail = sanitizePlatformUserDetail(userInput);
    assert.deepEqual(findForbiddenPlatformFields(userSummary), []);
    assert.deepEqual(findForbiddenPlatformFields(userDetail), []);
    assert.equal(userSummary.membershipsTruncated, true);
    assert.equal(userDetail.activeSessionCount, 1);
    assert.equal("passwordHash" in userDetail, false);
  });

  describe("PostgreSQL Service & Guard Contracts (PGlite)", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: PlatformAdminService;
    let guard: PlatformGuard;
    let originalAdminIds: string | undefined;

    before(async () => {
      originalAdminIds = process.env.PLATFORM_ADMIN_USER_IDS;
      pg = await PGlite.create();
      for (const migration of applicationMigrations(
        fileURLToPath(new URL("..", import.meta.url)),
      )) {
        await pg.exec(migration.sql);
      }
      socketServer = new PGLiteSocketServer({
        db: pg,
        host: "127.0.0.1",
        port: 0,
      });
      await socketServer.start();
      const rawUrl = socketServer.getServerConn();
      const baseUrl = rawUrl.startsWith("postgresql://")
        ? rawUrl
        : `postgresql://postgres:postgres@${rawUrl}/postgres`;
      const connUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`;
      prisma = new PrismaClient({
        datasources: { db: { url: connUrl } },
      });
      await prisma.$connect();
      service = new PlatformAdminService(prisma as any);
      guard = new PlatformGuard(prisma as any);
    });

    after(async () => {
      if (originalAdminIds === undefined) {
        delete process.env.PLATFORM_ADMIN_USER_IDS;
      } else {
        process.env.PLATFORM_ADMIN_USER_IDS = originalAdminIds;
      }
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("PlatformGuard enforces allowlist + verifiedAt and service projects cross-tenant overview without sensitive leakage", async () => {
      const verifiedAdmin = await prisma.user.create({
        data: {
          name: "Verified Admin",
          email: "verified-admin@example.test",
          passwordHash: "scrypt:admin:secret-hash",
          verifiedAt: new Date(),
        },
      });
      const unverifiedAdmin = await prisma.user.create({
        data: {
          name: "Unverified Admin",
          email: "unverified-admin@example.test",
          passwordHash: "scrypt:unverified:secret-hash",
          verifiedAt: null,
        },
      });
      const tenantOwner = await prisma.user.create({
        data: {
          name: "Tenant Owner",
          email: "tenant-owner@example.test",
          passwordHash: "scrypt:owner:secret-hash",
          verifiedAt: new Date(),
        },
      });

      process.env.PLATFORM_ADMIN_USER_IDS = `${verifiedAdmin.id},${unverifiedAdmin.id}`;

      const mockContext = (userId: string) =>
        ({
          switchToHttp: () => ({
            getRequest: () => ({ userId }),
          }),
        }) as any;

      assert.equal(
        await guard.canActivate(mockContext(verifiedAdmin.id)),
        true,
      );
      await assert.rejects(
        () => guard.canActivate(mockContext(unverifiedAdmin.id)),
        /Verified platform administrator access is required/,
      );
      await assert.rejects(
        () => guard.canActivate(mockContext(tenantOwner.id)),
        /Verified platform administrator access is required/,
      );

      const qaPlanId = "admin-qa-starter";
      await prisma.billingPlan.create({
        data: { id: qaPlanId, name: "QA Starter Plan", monthlyCredits: 100 },
      });
      const orgAlpha = await prisma.organization.create({
        data: {
          name: "Alpha Co",
          timezone: "UTC",
          createdAt: new Date("2026-12-01T12:00:00.000Z"),
        },
      });
      const orgBeta = await prisma.organization.create({
        data: {
          name: ERASED_WORKSPACE_NAME,
          timezone: "America/New_York",
          createdAt: new Date("2026-12-01T11:00:00.000Z"),
        },
      });
      await prisma.membership.createMany({
        data: [
          {
            userId: tenantOwner.id,
            organizationId: orgAlpha.id,
            role: "OWNER",
          },
          { userId: tenantOwner.id, organizationId: orgBeta.id, role: "ADMIN" },
        ],
      });
      await prisma.creditAccount.create({
        data: {
          organizationId: orgAlpha.id,
          available: 45,
          reserved: 5,
          revision: 3,
        },
      });
      await prisma.billingSubscription.create({
        data: {
          organizationId: orgAlpha.id,
          planId: qaPlanId,
          provider: "stripe",
          externalCustomerId: "cus_never_expose",
          externalSubscriptionId: "sub_never_expose",
          status: "ACTIVE",
        },
      });
      await prisma.socialConnection.create({
        data: {
          organizationId: orgAlpha.id,
          provider: "YOUTUBE",
          externalAccountId: "yt_chan_secret",
          accountLabel: "Private Channel",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher_access_never_leak",
          refreshTokenCiphertext: "cipher_refresh_never_leak",
        },
      });
      await prisma.invitation.create({
        data: {
          organizationId: orgAlpha.id,
          email: "hidden-invitee@example.test",
          role: "EDITOR",
          tokenHash: "invite_hash_never_leak",
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      await prisma.session.create({
        data: {
          userId: tenantOwner.id,
          tokenHash: "session_hash_never_leak",
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      await prisma.auditLog.createMany({
        data: [
          {
            organizationId: orgAlpha.id,
            actorId: tenantOwner.id,
            action: LEGAL_HOLD_ENABLED_ACTION,
            detail: { reason: "Confidential legal note" },
          },
          {
            organizationId: orgBeta.id,
            actorId: tenantOwner.id,
            action: WORKSPACE_ERASED_ACTION,
            detail: { erasedBy: tenantOwner.id },
          },
        ],
      });

      const summary = await service.getSummary();
      assert.equal(summary.readOnly, true);
      assert.equal(summary.totals.organizations, 2);
      assert.equal(summary.totals.erasedOrganizations, 1);
      assert.equal(summary.totals.organizationsWithActiveLegalHold, 1);
      assert.equal(summary.totals.users, 3);
      assert.equal(summary.totals.verifiedUsers, 2);
      assert.equal(summary.totals.unverifiedUsers, 1);
      assert.equal(summary.totals.credits.totalAvailable, 45);
      assert.equal(summary.totals.credits.totalReserved, 5);
      assert.equal(summary.totals.subscriptions.active, 1);

      const page1 = await service.listOrganizations({ take: "1" });
      assert.equal(page1.totalCount, 2);
      assert.equal(page1.items.length, 1);
      assert.equal(page1.items[0].id, orgAlpha.id);
      assert.equal(page1.items[0].activeLegalHold, true);
      assert.equal(page1.items[0].counts.activeSocialConnections, 1);
      assert.ok(page1.nextCursor);

      const page2 = await service.listOrganizations({
        take: "1",
        cursor: page1.nextCursor,
      });
      assert.equal(page2.items.length, 1);
      assert.equal(page2.items[0].id, orgBeta.id);
      assert.equal(page2.items[0].erased, true);
      assert.equal(page2.nextCursor, null);

      const future = new Date(Date.now() + 3_600_000);
      const past = new Date(Date.now() - 3_600_000);
      const variants = [
        {},
        { refreshTokenExpiresAt: future },
        { refreshTokenExpiresAt: past },
        { refreshPendingAt: past },
        { tokenExpiresAt: past },
        { scopes: ["upload"] },
        { revokedAt: past },
        { organizationId: orgBeta.id },
      ];
      await prisma.socialConnection.createMany({
        data: variants.map((variant, i) => ({
          organizationId: orgAlpha.id,
          provider: "YOUTUBE" as const,
          externalAccountId: "channel-" + i,
          accountLabel: "Private Channel",
          accessTokenCiphertext: "private",
          refreshTokenCiphertext: "private",
          scopes: ["https://www.googleapis.com/auth/youtube.upload"],
          tokenExpiresAt: future,
          ...variant,
        })),
      });
      const orgDetail = await service.getOrganization(orgAlpha.id);
      assert.equal(orgDetail.organization.counts.activeSocialConnections, 7);
      assert.equal(orgDetail.organization.counts.locallyEligibleYoutubeConnections, 2);
      assert.equal(orgDetail.organization.pendingInvitationCount, 1);
      assert.equal(orgDetail.organization.members.length, 1);
      assert.equal(orgDetail.organization.members[0].userId, tenantOwner.id);

      const usersFiltered = await service.listUsers({ verified: "false" });
      assert.equal(usersFiltered.totalCount, 1);
      assert.equal(usersFiltered.items[0].id, unverifiedAdmin.id);
      assert.equal(usersFiltered.items[0].platformAdminConfigured, true);
      assert.equal(usersFiltered.items[0].platformAdminEligible, false);

      const userDetail = await service.getUser(tenantOwner.id);
      assert.equal(userDetail.user.activeSessionCount, 1);
      assert.equal(userDetail.user.membershipCount, 2);

      await assert.rejects(
        () => service.getOrganization("not-a-uuid"),
        /Invalid UUID/i,
      );
      await assert.rejects(
        () => service.getOrganization(randomUUID()),
        /Organization not found/,
      );
      await assert.rejects(
        () => service.getUser(randomUUID()),
        /User not found/,
      );

      const serialized = JSON.stringify({
        summary,
        page1,
        page2,
        orgDetail,
        usersFiltered,
        userDetail,
      });
      for (const secret of [
        "scrypt:admin:secret-hash",
        "scrypt:owner:secret-hash",
        "cus_never_expose",
        "sub_never_expose",
        "yt_chan_secret",
        "Private Channel",
        "cipher_access_never_leak",
        "cipher_refresh_never_leak",
        "invite_hash_never_leak",
        "hidden-invitee@example.test",
        "session_hash_never_leak",
        "Confidential legal note",
      ]) {
        assert.equal(
          serialized.includes(secret),
          false,
          `Unexpected secret exposure: ${secret}`,
        );
      }
      assert.deepEqual(
        findForbiddenPlatformFields({
          summary,
          page1,
          page2,
          orgDetail,
          usersFiltered,
          userDetail,
        }),
        [],
      );
    });
  });
});
