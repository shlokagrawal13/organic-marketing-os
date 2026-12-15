import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { NotFoundException } from "@nestjs/common";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  CONTENT_CALENDAR_PLATFORMS,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_WINDOW_DAYS,
  contentCalendarQuerySchema,
  findForbiddenContentCalendarFields,
  resolveContentCalendarWindow,
  summarizeContentCalendarReadiness,
} from "../packages/core/content-calendar";
import { claimPolicyForContent } from "../apps/api/src/claim-reviews";
import { queryWorkspaceContentCalendar } from "../apps/api/src/content-calendar";

describe("CONTENT-01A Workspace Content Calendar - Unit & DB Contracts", () => {
  test("query schema validates strict params, ISO-8601 offsets, 93-day window cap, platforms, statuses, and pagination bounds", () => {
    const empty = contentCalendarQuerySchema.parse({});
    assert.equal(empty.take, DEFAULT_CONTENT_CALENDAR_TAKE);
    assert.equal(empty.startDate, undefined);
    assert.equal(empty.endDate, undefined);
    assert.equal(empty.campaignId, undefined);
    assert.equal(empty.status, undefined);
    assert.equal(empty.platform, undefined);
    assert.equal(empty.cursor, undefined);

    const parsed = contentCalendarQuerySchema.parse({
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-20T23:59:59.000Z",
      campaignId: "00000000-0000-4000-8000-000000000001",
      status: "APPROVED",
      platform: CONTENT_CALENDAR_PLATFORMS[2],
      cursor: "00000000-0000-4000-8000-000000000002",
      take: String(MAX_CONTENT_CALENDAR_TAKE),
    });
    assert.equal(parsed.take, MAX_CONTENT_CALENDAR_TAKE);
    assert.equal(parsed.status, "APPROVED");
    assert.equal(parsed.platform, "YouTube");

    const invalidInputs = [
      { startDate: "2026-12-01" },
      { endDate: "2026-12-20" },
      {
        startDate: "2026-12-20T00:00:00.000Z",
        endDate: "2026-12-01T00:00:00.000Z",
      },
      {
        startDate: "2026-01-01T00:00:00.000Z",
        endDate: "2026-06-01T00:00:00.000Z",
      },
      {
        startDate: "2026-01-01T00:00:00.000Z",
        endDate: new Date(
          Date.parse("2026-01-01T00:00:00.000Z") +
            (MAX_CONTENT_CALENDAR_WINDOW_DAYS + 1) * 24 * 60 * 60 * 1000,
        ).toISOString(),
      },
      { campaignId: "not-a-uuid" },
      { cursor: "bad-cursor" },
      { status: "PUBLISHED" },
      { platform: "Mastodon" },
      { take: "0" },
      { take: "-5" },
      { take: String(MAX_CONTENT_CALENDAR_TAKE + 1) },
      { take: "1.5" },
      { organizationId: "00000000-0000-4000-8000-000000000001" },
      { extra: "unexpected" },
    ];
    for (const candidate of invalidInputs) {
      assert.equal(
        contentCalendarQuerySchema.safeParse(candidate).success,
        false,
        `Expected invalid query rejected: ${JSON.stringify(candidate)}`,
      );
    }
  });

  test("window resolver produces deterministic bounded 30-day defaults from reference time", () => {
    const fixedNow = new Date("2026-12-12T15:45:00.000Z");
    const defaultWindow = resolveContentCalendarWindow({}, fixedNow);
    assert.equal(defaultWindow.startDate, "2026-12-12T00:00:00.000Z");
    assert.equal(defaultWindow.endDate, "2027-01-11T00:00:00.000Z");

    const fromStartOnly = resolveContentCalendarWindow(
      { startDate: "2026-12-01T06:00:00.000Z" },
      fixedNow,
    );
    assert.equal(fromStartOnly.startDate, "2026-12-01T06:00:00.000Z");
    assert.equal(fromStartOnly.endDate, "2026-12-31T06:00:00.000Z");

    const fromEndOnly = resolveContentCalendarWindow(
      { endDate: "2026-12-31T06:00:00.000Z" },
      fixedNow,
    );
    assert.equal(fromEndOnly.startDate, "2026-12-01T06:00:00.000Z");
    assert.equal(fromEndOnly.endDate, "2026-12-31T06:00:00.000Z");
  });

  test("readiness summary and forbidden-field guard classify blocking states and protect copy/secrets", () => {
    const blockedDraft = summarizeContentCalendarReadiness({
      status: "DRAFT",
      structuralChecksPassed: true,
      detectedClaimCount: 2,
      claimReviewComplete: false,
      hasClaimReviewRow: false,
      hasPreparedIntent: false,
      activeScheduleCount: 0,
      confirmedScheduleCount: 0,
    });
    assert.equal(blockedDraft.claimReviewStatus, "REQUIRED_MISSING");
    assert.equal(blockedDraft.approvalReady, false);
    assert.equal(blockedDraft.publishReady, false);
    assert.deepEqual(blockedDraft.blockingReasons, [
      "CLAIM_REVIEW_REQUIRED",
      "CONTENT_NOT_APPROVED",
      "NO_PREPARED_PUBLICATION_INTENT",
      "NO_ACTIVE_SCHEDULE",
    ]);

    const staleOrExpired = summarizeContentCalendarReadiness({
      status: "REVIEW",
      structuralChecksPassed: true,
      detectedClaimCount: 1,
      claimReviewComplete: false,
      hasClaimReviewRow: true,
      hasPreparedIntent: false,
      activeScheduleCount: 0,
      confirmedScheduleCount: 0,
    });
    assert.equal(staleOrExpired.claimReviewStatus, "EXPIRED_OR_INVALID");
    assert.equal(staleOrExpired.approvalReady, false);

    const archived = summarizeContentCalendarReadiness({
      status: "ARCHIVED",
      structuralChecksPassed: true,
      detectedClaimCount: 0,
      claimReviewComplete: true,
      hasClaimReviewRow: false,
      hasPreparedIntent: true,
      activeScheduleCount: 1,
      confirmedScheduleCount: 0,
    });
    assert.equal(archived.approvalReady, false);
    assert.equal(archived.publishReady, false);
    assert.deepEqual(archived.blockingReasons, ["ARCHIVED_CONTENT"]);

    const ready = summarizeContentCalendarReadiness({
      status: "APPROVED",
      structuralChecksPassed: true,
      detectedClaimCount: 1,
      claimReviewComplete: true,
      hasClaimReviewRow: true,
      hasPreparedIntent: true,
      activeScheduleCount: 1,
      confirmedScheduleCount: 0,
    });
    assert.equal(ready.claimReviewStatus, "COMPLETE");
    assert.equal(ready.approvalReady, true);
    assert.equal(ready.publishReady, true);
    assert.deepEqual(ready.blockingReasons, []);
    for (const structuralChecksPassed of [true, false]) {
      const incomplete = summarizeContentCalendarReadiness({
        status: "APPROVED",
        structuralChecksPassed,
        detectedClaimCount: 0,
        claimReviewComplete: true,
        hasClaimReviewRow: false,
        hasPreparedIntent: true,
        activeScheduleCount: structuralChecksPassed ? 0 : 1,
        confirmedScheduleCount: 0,
      });
      assert.equal(incomplete.publishReady, false);
      assert.deepEqual(incomplete.blockingReasons, [
        structuralChecksPassed
          ? "NO_ACTIVE_SCHEDULE"
          : "STRUCTURAL_CHECKS_FAILED",
      ]);
    }

    assert.deepEqual(
      findForbiddenContentCalendarFields({
        items: [
          {
            id: "1",
            title: "Safe",
            nested: { body: "secret body", requestHash: "abc" },
          },
        ],
      }),
      ["items[0].nested.body", "items[0].nested.requestHash"],
    );
  });

  describe("PGlite workspace calendar queries and isolation", () => {
    let pg: PGlite;
    let socketServer: PGLiteSocketServer;
    let prisma: PrismaClient;

    before(async () => {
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
    });

    after(async () => {
      await prisma?.$disconnect();
      await new Promise((resolve) => setTimeout(resolve, 100));
      await socketServer?.stop();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await pg?.close();
    });

    test("matches plannedAt and PublicationSchedule.dueAt in window, enforces claim review currency, paginates deterministically, and isolates tenants", async () => {
      const now = new Date("2026-12-10T12:00:00.000Z");
      const windowStart = "2026-12-10T00:00:00.000Z";
      const windowEnd = "2026-12-20T23:59:59.000Z";

      const owner = await prisma.user.create({
        data: {
          name: "Calendar Owner",
          email: "calendar-owner@example.test",
          passwordHash: "scrypt:test:owner",
          verifiedAt: now,
        },
      });
      const orgA = await prisma.organization.create({
        data: { name: "Calendar Workspace Alpha" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Calendar Workspace Beta" },
      });

      const campA = await prisma.campaign.create({
        data: {
          organizationId: orgA.id,
          name: "Winter Launch",
          goal: "Drive signups",
          audience: "Founders",
        },
      });
      const campB = await prisma.campaign.create({
        data: {
          organizationId: orgB.id,
          name: "Beta Secret Campaign",
          goal: "Private",
          audience: "Beta",
        },
      });

      const scene = {
        id: "scene-1",
        purpose: "Hook",
        duration: 5,
        voiceover: "Clear educational script without exaggerated promises.",
        visual: "Diagram",
        visualFit: "contain",
        cameraMotion: "static",
        onScreenText: "Key points",
        caption: "Key points",
        captionCues: [],
        transition: "cut",
        music: "subtle",
        sfx: "none",
        cta: "Read the guide.",
        visualAssetId: null,
        audioAssetId: null,
      };

      // 1. Draft planned in window with unreviewed numeric claim
      const draftWithClaim = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: campA.id,
          title: "Claim Draft In Window",
          platform: "LinkedIn",
          format: "Text",
          hook: "PRIVATE_HOOK_TEXT_SHOULD_NOT_LEAK",
          body: "Trusted by 50% more teams in Q4.",
          cta: "Learn more",
          scenes: [],
          status: "DRAFT",
          revision: 1,
          plannedAt: new Date("2026-12-12T10:00:00.000Z"),
          createdBy: owner.id,
          updatedAt: new Date("2026-12-10T10:00:00.000Z"),
        },
      });

      // 2. Approved item with plannedAt: null, matched ONLY via PublicationSchedule.dueAt in window + valid claim review
      const scheduledContentSeed = {
        title: "Approved Scheduled Video",
        platform: "YouTube" as const,
        format: "Video" as const,
        hook: "PRIVATE_APPROVED_HOOK",
        body: "Our fastest workflow checklist for busy creators.",
        cta: "Subscribe for weekly breakdowns",
        scenes: [scene],
      };
      const approvedScheduled = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          campaignId: campA.id,
          ...scheduledContentSeed,
          status: "APPROVED",
          revision: 1,
          plannedAt: null,
          approvedAt: new Date("2026-12-10T09:00:00.000Z"),
          approvedBy: owner.id,
          createdBy: owner.id,
          updatedAt: new Date("2026-12-10T11:30:00.000Z"),
        },
      });
      const policyForScheduled = claimPolicyForContent(scheduledContentSeed);
      assert.equal(policyForScheduled.claims.length, 1);
      await prisma.contentClaimReview.create({
        data: {
          organizationId: orgA.id,
          contentId: approvedScheduled.id,
          contentRevision: 1,
          policyVersion: policyForScheduled.policyVersion,
          claimSetFingerprint: policyForScheduled.claimSetFingerprint,
          resolutions: [
            {
              claimId: policyForScheduled.claims[0]!.id,
              disposition: "EVIDENCE",
              sourceUrl: "https://example.org/benchmark-2026",
              sourceLabel: "Annual Benchmark Study",
              checkedAt: now.toISOString(),
              acknowledged: true,
            },
          ],
          reviewedBy: owner.id,
          reviewedAt: now,
        },
      });
      const connA = await prisma.socialConnection.create({
        data: {
          organizationId: orgA.id,
          provider: "YOUTUBE",
          externalAccountId: "UC_alpha_calendar_channel",
          accountLabel: "Alpha YT",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:access:secret",
          refreshTokenCiphertext: "cipher:refresh:secret",
          tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      });
      const intentA = await prisma.publicationIntent.create({
        data: {
          organizationId: orgA.id,
          contentId: approvedScheduled.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: { body: "SECRET_SNAPSHOT_BODY" },
          requestKey: `req-${randomUUID()}`,
          requestHash: "hash-secret-value",
          status: "PREPARED",
          createdBy: owner.id,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: orgA.id,
          intentId: intentA.id,
          connectionId: connA.id,
          actorId: owner.id,
          requestKey: `sched-${randomUUID()}`,
          dueAt: new Date("2026-12-15T14:00:00.000Z"),
          status: "SCHEDULED",
        },
      });

      // 3. Item in REVIEW with expired claim evidence (> 180 days old)
      const expiredSeed = {
        title: "Expired Evidence Review",
        platform: "X" as const,
        format: "Text" as const,
        hook: "Hook",
        body: "Scientifically proven process for onboarding.",
        cta: "Read more",
        scenes: [],
      };
      const expiredClaimItem = await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          ...expiredSeed,
          status: "REVIEW",
          revision: 1,
          plannedAt: new Date("2026-12-16T09:00:00.000Z"),
          createdBy: owner.id,
          updatedAt: new Date("2026-12-10T11:00:00.000Z"),
        },
      });
      const expiredPolicy = claimPolicyForContent(expiredSeed);
      await prisma.contentClaimReview.create({
        data: {
          organizationId: orgA.id,
          contentId: expiredClaimItem.id,
          contentRevision: 1,
          policyVersion: expiredPolicy.policyVersion,
          claimSetFingerprint: expiredPolicy.claimSetFingerprint,
          resolutions: [
            {
              claimId: expiredPolicy.claims[0]!.id,
              disposition: "EVIDENCE",
              sourceUrl: "https://example.org/old-study",
              sourceLabel: "Old Study",
              checkedAt: "2025-01-01T00:00:00.000Z",
              acknowledged: true,
            },
          ],
          reviewedBy: owner.id,
          reviewedAt: new Date("2025-01-01T00:00:00.000Z"),
        },
      });

      // 4. Out-of-window item in Org A & in-window item in Org B (both must be excluded)
      await prisma.contentItem.create({
        data: {
          organizationId: orgA.id,
          title: "Next Month Item",
          platform: "LinkedIn",
          format: "Text",
          hook: "Future",
          body: "Planned outside the query window.",
          cta: "Soon",
          scenes: [],
          status: "DRAFT",
          revision: 1,
          plannedAt: new Date("2027-01-25T10:00:00.000Z"),
          createdBy: owner.id,
        },
      });
      await prisma.contentItem.create({
        data: {
          organizationId: orgB.id,
          campaignId: campB.id,
          title: "Beta Tenant Item",
          platform: "YouTube",
          format: "Text",
          hook: "BETA_SECRET_HOOK",
          body: "Should never appear in Alpha calendar.",
          cta: "Beta",
          scenes: [],
          status: "APPROVED",
          revision: 1,
          plannedAt: new Date("2026-12-14T10:00:00.000Z"),
          createdBy: owner.id,
        },
      });

      const full = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd },
        now,
      );

      assert.equal(full.readOnly, true);
      assert.equal(full.summary.totalInWindow, 3);
      assert.equal(full.summary.scheduledInWindowCount, 1);
      assert.deepEqual(full.summary.byStatus, {
        DRAFT: 1,
        REVIEW: 1,
        APPROVED: 1,
        ARCHIVED: 0,
      });
      assert.equal(full.items.length, 3);
      assert.equal(full.nextCursor, null);
      assert.deepEqual(findForbiddenContentCalendarFields(full), []);
      const serialized = JSON.stringify(full);
      assert.equal(
        serialized.includes("PRIVATE_HOOK_TEXT_SHOULD_NOT_LEAK"),
        false,
      );
      assert.equal(serialized.includes("BETA_SECRET_HOOK"), false);
      assert.equal(serialized.includes("cipher:access:secret"), false);
      assert.equal(serialized.includes("SECRET_SNAPSHOT_BODY"), false);

      const approvedRow = full.items.find((i) => i.id === approvedScheduled.id);
      assert.ok(approvedRow);
      assert.equal(approvedRow.claimReviewStatus, "COMPLETE");
      assert.equal(approvedRow.approvalReady, true);
      assert.equal(approvedRow.publishReady, true);
      assert.equal(approvedRow.scheduleStatus, "SCHEDULED");
      assert.equal(approvedRow.scheduledFor, "2026-12-15T14:00:00.000Z");
      assert.deepEqual(approvedRow.blockingReasons, []);

      const draftRow = full.items.find((i) => i.id === draftWithClaim.id);
      assert.ok(draftRow);
      assert.equal(draftRow.claimReviewStatus, "REQUIRED_MISSING");
      assert.equal(draftRow.approvalReady, false);
      assert.equal(draftRow.publishReady, false);
      assert.equal(
        draftRow.blockingReasons.includes("CLAIM_REVIEW_REQUIRED"),
        true,
      );

      const expiredRow = full.items.find((i) => i.id === expiredClaimItem.id);
      assert.ok(expiredRow);
      assert.equal(expiredRow.claimReviewStatus, "EXPIRED_OR_INVALID");
      assert.equal(expiredRow.approvalReady, false);

      // Filters & pagination
      const filtered = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          campaignId: campA.id,
          platform: "YouTube",
        },
        now,
      );
      assert.equal(filtered.items.length, 1);
      assert.equal(filtered.items[0]!.id, approvedScheduled.id);
      assert.equal(filtered.summary.scheduledInWindowCount, 1);
      const drafts = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd, status: "DRAFT" },
        now,
      );
      assert.equal(drafts.summary.scheduledInWindowCount, 0);

      const page1 = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd, take: 2 },
        now,
      );
      assert.equal(page1.items.length, 2);
      assert.ok(page1.nextCursor);
      const page2 = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          take: 2,
          cursor: page1.nextCursor!,
        },
        now,
      );
      assert.equal(page2.items.length, 1);
      assert.equal(page2.nextCursor, null);
      const combinedIds = new Set([
        ...page1.items.map((i) => i.id),
        ...page2.items.map((i) => i.id),
      ]);
      assert.equal(combinedIds.size, 3);

      // Missing/cross-tenant cursor safely yields empty items without leakage
      const bogusCursor = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd, cursor: randomUUID() },
        now,
      );
      assert.deepEqual(bogusCursor.items, []);
      assert.equal(bogusCursor.nextCursor, null);

      // Cross-tenant campaignId throws 404 NotFoundException
      await assert.rejects(
        () =>
          queryWorkspaceContentCalendar(
            prisma as any,
            orgA.id,
            {
              startDate: windowStart,
              endDate: windowEnd,
              campaignId: campB.id,
            },
            now,
          ),
        NotFoundException,
      );

      // A schedule from an older content revision remains historical context,
      // but cannot make the current revision appear scheduled or publish-ready.
      await prisma.contentItem.update({
        where: { id: approvedScheduled.id },
        data: { revision: 2 },
      });
      const revised = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd },
        now,
      );
      const revisedRow = revised.items.find(
        (item) => item.id === approvedScheduled.id,
      );
      assert.ok(revisedRow);
      assert.equal(revised.summary.scheduledInWindowCount, 0);
      assert.equal(revisedRow.scheduledFor, null);
      assert.equal(revisedRow.scheduleStatus, null);
      assert.equal(revisedRow.hasPreparedIntent, false);
      assert.equal(revisedRow.publishReady, false);
      assert.equal(
        revisedRow.blockingReasons.includes("NO_ACTIVE_SCHEDULE"),
        true,
      );
    });
  });
});
