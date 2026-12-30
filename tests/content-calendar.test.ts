import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { type Prisma, PrismaClient } from "@prisma/client";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  CONTENT_CALENDAR_FORMATS,
  CONTENT_CALENDAR_PLATFORMS,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_WINDOW_DAYS,
  contentCalendarPlanSchema,
  contentCalendarQuerySchema,
  findForbiddenContentCalendarFields,
  matchesContentCalendarFilters,
  resolveContentCalendarWindow,
  summarizeCalendarPublicationState,
  summarizeContentCalendarReadiness,
} from "../packages/core/content-calendar";
import { claimPolicyForContent } from "../apps/api/src/claim-reviews";
import {
  queryWorkspaceContentCalendar,
  updateContentCalendarPlan,
} from "../apps/api/src/content-calendar";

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
      format: CONTENT_CALENDAR_FORMATS[3],
      approval: "AWAITING_APPROVAL",
      readiness: "PUBLISH_READY",
      cursor: "00000000-0000-4000-8000-000000000002",
      take: String(MAX_CONTENT_CALENDAR_TAKE),
    });
    assert.equal(parsed.take, MAX_CONTENT_CALENDAR_TAKE);
    assert.equal(parsed.status, "APPROVED");
    assert.equal(parsed.platform, "YouTube");
    assert.equal(parsed.format, "Video");
    assert.equal(parsed.approval, "AWAITING_APPROVAL");
    assert.equal(parsed.readiness, "PUBLISH_READY");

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
      { format: "Audio" },
      { approval: "FORCE_APPROVED" },
      { readiness: "LIVE" },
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

    assert.equal(
      matchesContentCalendarFilters(
        {
          format: "Video",
          status: "REVIEW",
          approvalReady: true,
          publishReady: false,
        },
        {
          format: "Video",
          approval: "AWAITING_APPROVAL",
          readiness: "BLOCKED",
        },
      ),
      true,
    );
    assert.equal(
      matchesContentCalendarFilters(
        {
          format: "Video",
          status: "APPROVED",
          approvalReady: true,
          publishReady: true,
        },
        {
          approval: "AWAITING_APPROVAL",
        },
      ),
      false,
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

    test("CONTENT-01R: one read-only repeatable snapshot per ordinary or filtered calendar request", async () => {
      const org = await prisma.organization.create({
        data: { name: "Snapshot scope" },
      });
      const now = new Date("2026-12-10T12:00:00Z");
      await prisma.contentItem.createMany({
        data: Array.from({ length: 101 }, (_, i) => ({
          organizationId: org.id,
          createdBy: randomUUID(),
          title: "Snapshot " + i,
          platform: "LinkedIn",
          format: "Text",
          scenes: [],
          plannedAt: now,
        })),
      });
      let transactions = 0;
      // Only expose the transaction entry point. Reads on the root client would
      // escape the snapshot, including evidence fetched after the first chunk.
      const calendarDb = {
        async $transaction<T>(
          callback: (tx: Prisma.TransactionClient) => Promise<T>,
          options: { isolationLevel: Prisma.TransactionIsolationLevel },
        ) {
          transactions++;
          return prisma.$transaction(async (tx) => {
            const result = await callback(tx);
            const [settings] = await tx.$queryRaw<
              Array<{ isolation: string; mode: string }>
            >`
              SELECT current_setting('transaction_isolation') AS isolation,
              current_setting('transaction_read_only') AS mode
            `;
            assert.deepEqual(settings, {
              isolation: "repeatable read",
              mode: "on",
            });
            return result;
          }, options);
        },
      };
      for (const filters of [{}, { readiness: "BLOCKED" }]) {
        const page = await queryWorkspaceContentCalendar(
          calendarDb as any,
          org.id,
          {
            startDate: "2026-12-10T00:00:00Z",
            endDate: "2026-12-11T00:00:00Z",
            take: 2,
            ...filters,
          },
          now,
        );
        assert.equal(page.summary.totalInWindow, 101);
        assert.equal(page.items.length, 2);
        assert.ok(page.nextCursor);
      }
      assert.equal(transactions, 2);
    });

    test("CONTENT-01P: batch approved renders by workspace, item and revision without loading render history", async () => {
      const org = await prisma.organization.create({
        data: { name: "Calendar render approvals" },
      });
      const other = await prisma.organization.create({
        data: { name: "Foreign renders" },
      });
      const actorId = randomUUID();
      const now = new Date("2026-12-10T12:00:00Z");
      const items = Array.from({ length: 101 }, (_, i) => ({
        id: randomUUID(),
        organizationId: org.id,
        createdBy: actorId,
        title: "Demo " + i,
        platform: "YouTube",
        format: "Video",
        hook: "Intro",
        body: "A walkthrough",
        cta: "Learn more",
        scenes: [],
        revision: i === 1 ? 3 : 2,
        plannedAt: now,
        updatedAt: new Date(now.getTime() - i),
      }));
      await prisma.contentItem.createMany({ data: items });
      const render = (index: number, revision: number) => ({
        organizationId: org.id,
        actorId,
        contentId: items[index]!.id,
        contentRevision: revision,
        requestKey: randomUUID(),
        requestHash: randomUUID(),
        snapshot: {},
        options: {},
        totalScenes: 1,
        status: "SUCCEEDED" as const,
        approvedAt: now,
      });
      await prisma.renderJob.createMany({
        data: [
          ...Array.from({ length: 40 }, () => render(0, 2)),
          render(1, 2),
          render(2, 3),
          { ...render(3, 2), organizationId: other.id },
          { ...render(4, 2), approvedAt: null },
          { ...render(5, 2), status: "FAILED" },
        ],
      });
      const batches: number[] = [],
        returned: number[] = [];
      const measured = prisma.$extends({
        query: {
          contentItem: {
            async findMany({ args, query }) {
              assert.ok(
                !args.select?.renders,
                "Calendar should not load render history",
              );
              return query(args);
            },
          },
          renderJob: {
            async groupBy({ args, query }) {
              assert.equal(args.where?.organizationId, org.id);
              batches.push(args.where?.OR?.length ?? 0);
              const groups = await query(args);
              returned.push(groups.length);
              return groups;
            },
          },
        },
      });
      const range = {
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-11T00:00:00Z",
      };
      const page = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        { ...range, take: 2, readiness: "BLOCKED" },
        now,
      );
      assert.equal(page.summary.totalInWindow, 101);
      assert.deepEqual(batches, [2]);
      assert.deepEqual(
        page.items.map((item) => [item.id, item.hasApprovedRenderForRevision]),
        [
          [items[0]!.id, true],
          [items[1]!.id, false],
        ],
      );
      const next = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        { ...range, take: 2, readiness: "BLOCKED", cursor: page.nextCursor },
        now,
      );
      assert.equal(next.resultVersion, page.resultVersion);
      assert.deepEqual(
        next.items.map((item) => [item.id, item.hasApprovedRenderForRevision]),
        [
          [items[2]!.id, false],
          [items[3]!.id, false],
        ],
      );
      const empty = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        { ...range, take: 2, approval: "APPROVAL_READY" },
        now,
      );
      assert.equal(empty.items.length, 0);
      assert.deepEqual(batches, [2, 2]);
      assert.equal(
        returned.reduce((a, b) => a + b, 0),
        1,
      );
      const plain = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        { ...range, take: 100 },
        now,
      );
      assert.deepEqual(batches, [2, 2, 100]);
      const last = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        { ...range, cursor: plain.nextCursor },
        now,
      );
      assert.deepEqual(batches, [2, 2, 100, 1]);
      assert.deepEqual(
        [...plain.items, ...last.items]
          .filter((item) => item.hasApprovedRenderForRevision)
          .map((item) => item.id),
        [items[0]!.id],
      );
    });

    test("CONTENT-01M: batches current claim evidence across filtered scan chunks", async () => {
      const org = await prisma.organization.create({
        data: { name: "Batch calendar" },
      });
      const owner = await prisma.user.create({
        data: {
          name: "Reviewer",
          email: "batch-reviewer@example.test",
          passwordHash: "scrypt:test:batch",
        },
      });
      const now = new Date("2026-12-10T12:00:00Z");
      await prisma.contentItem.createMany({
        data: Array.from({ length: 101 }, (_, i) => ({
          organizationId: org.id,
          createdBy: owner.id,
          title: "Claim " + i,
          platform: "LinkedIn",
          format: "Text",
          hook: "See the numbers",
          body: "Trusted by 50% more teams in Q4.",
          cta: "Learn more",
          scenes: [],
          status: "DRAFT" as const,
          revision: 2,
          plannedAt: now,
          updatedAt: now,
        })),
      });
      const sizes: number[] = [];
      const measured = prisma.$extends({
        query: {
          contentClaimReview: {
            async findMany({ args, query }) {
              assert.equal(args.where?.organizationId, org.id);
              const pairs = args.where?.OR ?? [];
              assert.ok(
                pairs.every(
                  (pair) => pair.contentRevision === 2 && !!pair.contentId,
                ),
              );
              sizes.push(pairs.length);
              return query(args);
            },
            async findUnique() {
              throw Error("Unexpected per-row claim lookup");
            },
          },
        },
      });
      const result = await queryWorkspaceContentCalendar(
        measured as any,
        org.id,
        {
          startDate: "2026-12-10T00:00:00Z",
          endDate: "2026-12-11T00:00:00Z",
          approval: "APPROVAL_BLOCKED",
          take: 2,
        },
        now,
      );
      assert.deepEqual(sizes, [100, 1]);
      assert.equal(result.summary.totalInWindow, 101);
      assert.equal(result.items.length, 2);
      assert.ok(result.nextCursor);
      assert.ok(
        result.items.every(
          (item) => item.detectedClaimCount > 0 && !item.approvalReady,
        ),
      );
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

      // A foreign campaign must also exclude a scheduled row from raw SQL totals.
      await prisma.contentItem.update({
        where: { id: approvedScheduled.id },
        data: { campaignId: campB.id },
      });
      const guarded = await queryWorkspaceContentCalendar(
        prisma as any,
        orgA.id,
        { startDate: windowStart, endDate: windowEnd },
        now,
      );
      assert.equal(guarded.summary.totalInWindow, 2);
      assert.equal(guarded.summary.byStatus.APPROVED, 0);
      assert.equal(guarded.summary.scheduledInWindowCount, 0);
      assert.ok(
        !guarded.items.some((item) => item.id === approvedScheduled.id),
      );
      await prisma.contentItem.update({
        where: { id: approvedScheduled.id },
        data: { campaignId: campA.id },
      });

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

    test("CONTENT-01D pre-pagination format, approval, and readiness filters compute exact totals before slicing and preserve duplicate-schedule deduplication", async () => {
      const now = new Date("2026-12-10T12:00:00.000Z");
      const windowStart = "2026-12-01T00:00:00.000Z";
      const windowEnd = "2026-12-31T23:59:59.000Z";

      const owner = await prisma.user.create({
        data: {
          name: "Filter Owner",
          email: `cal-filter-${randomUUID().slice(0, 6)}@example.test`,
          passwordHash: "scrypt:test:filter",
          verifiedAt: now,
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Calendar Filter Workspace" },
      });
      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_filter_${randomUUID().slice(0, 8)}`,
          accountLabel: "Filter YT",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:filter:a",
          refreshTokenCiphertext: "cipher:filter:r",
          tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
        },
      });
      const scene = {
        id: "scene-1",
        purpose: "Hook",
        duration: 5,
        voiceover: "Clean educational walkthrough.",
        visual: "Diagram",
        visualFit: "contain",
        cameraMotion: "static",
        onScreenText: "Key points",
        caption: "Key points",
        captionCues: [],
        transition: "cut",
        music: "subtle",
        sfx: "none",
        cta: "Read docs.",
        visualAssetId: null,
        audioAssetId: null,
      };

      // Create 3 Video items: 2 publish-ready (one with 2 duplicate schedules), 1 blocked draft;
      // plus 2 Text items: 1 awaiting-approval clean review, 1 claim-blocked draft
      const readyVideoIds: string[] = [];
      for (let idx = 0; idx < 2; idx += 1) {
        const video = await prisma.contentItem.create({
          data: {
            organizationId: org.id,
            title: `Ready Video ${idx + 1}`,
            platform: "YouTube",
            format: "Video",
            hook: "Clear overview",
            body: "Detailed step-by-step tutorial with no claims.",
            cta: "Subscribe",
            scenes: [scene],
            status: "APPROVED",
            revision: 1,
            plannedAt: new Date(`2026-12-1${idx + 1}T10:00:00.000Z`),
            approvedAt: now,
            approvedBy: owner.id,
            createdBy: owner.id,
            updatedAt: new Date(now.getTime() - idx * 60_000),
          },
        });
        readyVideoIds.push(video.id);

        const schedCount = idx === 0 ? 2 : 1;
        for (let s = 0; s < schedCount; s += 1) {
          const intent = await prisma.publicationIntent.create({
            data: {
              organizationId: org.id,
              contentId: video.id,
              contentRevision: 1,
              platform: "YouTube",
              snapshot: { body: "SECRET_BODY" },
              requestKey: randomUUID(),
              requestHash: randomUUID(),
              status: "PREPARED",
              createdBy: owner.id,
            },
          });
          await prisma.publicationSchedule.create({
            data: {
              organizationId: org.id,
              intentId: intent.id,
              connectionId: conn.id,
              actorId: owner.id,
              requestKey: randomUUID(),
              dueAt: new Date(`2026-12-2${s + 1}T14:00:00.000Z`),
              status: "SCHEDULED",
            },
          });
        }
      }

      // Blocked Video (no scenes -> structural check fails, no intent/schedule)
      await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Blocked Video Missing Scenes",
          platform: "YouTube",
          format: "Video",
          hook: "Intro",
          body: "Needs scenes.",
          cta: "Learn more",
          scenes: [],
          status: "DRAFT",
          revision: 1,
          plannedAt: new Date("2026-12-14T10:00:00.000Z"),
          createdBy: owner.id,
          updatedAt: new Date(now.getTime() - 120_000),
        },
      });

      // Clean Text item in REVIEW (awaiting approval, structural checks pass, no claims)
      const awaitingText = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Awaiting Approval Text",
          platform: "LinkedIn",
          format: "Text",
          hook: "Helpful summary",
          body: "Practical lessons from shipping deterministic tests.",
          cta: "Read more",
          scenes: [],
          status: "REVIEW",
          revision: 1,
          plannedAt: new Date("2026-12-15T10:00:00.000Z"),
          createdBy: owner.id,
          updatedAt: new Date(now.getTime() - 180_000),
        },
      });

      // Blocked Text draft with unreviewed numeric claim
      await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Claim Blocked Text",
          platform: "LinkedIn",
          format: "Text",
          hook: "Case study",
          body: "Improved output by 40% in 2 weeks.",
          cta: "Read more",
          scenes: [],
          status: "DRAFT",
          revision: 1,
          plannedAt: new Date("2026-12-16T10:00:00.000Z"),
          createdBy: owner.id,
          updatedAt: new Date(now.getTime() - 240_000),
        },
      });

      // Pre-pagination format + readiness filter with take=1 must still report totalInWindow=2 & paginate cleanly
      const videoReadyP1 = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          format: "Video",
          readiness: "PUBLISH_READY",
          take: 1,
        },
        now,
      );
      assert.equal(videoReadyP1.summary.totalInWindow, 2);
      assert.equal(videoReadyP1.summary.scheduledInWindowCount, 2);
      assert.equal(videoReadyP1.summary.byStatus.APPROVED, 2);
      assert.equal(videoReadyP1.summary.byStatus.DRAFT, 0);
      assert.equal(videoReadyP1.items.length, 1);
      assert.equal(videoReadyP1.items[0]!.currentScheduleCount, 2);
      assert.ok(videoReadyP1.nextCursor);

      const videoReadyP2 = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          format: "Video",
          readiness: "PUBLISH_READY",
          cursor: videoReadyP1.nextCursor!,
          take: 1,
        },
        now,
      );
      assert.equal(videoReadyP2.summary.totalInWindow, 2);
      assert.equal(videoReadyP2.items.length, 1);
      assert.equal(videoReadyP2.nextCursor, null);
      assert.ok(
        "resultVersion" in videoReadyP1 && "resultVersion" in videoReadyP2,
      );
      assert.match(String(videoReadyP1.resultVersion), /^[a-f0-9]{64}$/);
      assert.equal(videoReadyP1.resultVersion, videoReadyP2.resultVersion);
      // A change to an already displayed row must invalidate the next page even
      // if the cursor location, remaining IDs and total all stay the same.
      await prisma.contentItem.update({
        where: { id: videoReadyP1.items[0]!.id },
        data: { updatedAt: new Date(now.getTime() + 60000) },
      });
      const edited = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          format: "Video",
          readiness: "PUBLISH_READY",
          cursor: videoReadyP1.nextCursor!,
          take: 1,
        },
        now,
      );
      assert.deepEqual(edited.items, videoReadyP2.items);
      assert.deepEqual(edited.summary, videoReadyP2.summary);
      assert.ok("resultVersion" in edited);
      assert.notEqual(edited.resultVersion, videoReadyP1.resultVersion);
      assert.notEqual(videoReadyP2.items[0]!.id, videoReadyP1.items[0]!.id);

      // Awaiting approval filter returns only ready-but-unapproved items across pages
      const awaiting = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          approval: "AWAITING_APPROVAL",
        },
        now,
      );
      assert.equal(awaiting.summary.totalInWindow, 1);
      assert.equal(awaiting.summary.byStatus.REVIEW, 1);
      assert.equal(awaiting.items.length, 1);
      assert.equal(awaiting.items[0]!.id, awaitingText.id);

      // Approval blocked filter returns structurally blocked Video + claim-blocked Text
      const approvalBlocked = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          approval: "APPROVAL_BLOCKED",
        },
        now,
      );
      assert.equal(approvalBlocked.summary.totalInWindow, 2);
      assert.equal(approvalBlocked.summary.byStatus.DRAFT, 2);
      assert.equal(approvalBlocked.summary.scheduledInWindowCount, 0);

      // Cursor belonging to an excluded item (wrong filter) returns empty items safely
      const mismatchedCursor = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: windowStart,
          endDate: windowEnd,
          approval: "APPROVAL_BLOCKED",
          cursor: readyVideoIds[0],
        },
        now,
      );
      assert.deepEqual(mismatchedCursor.items, []);
      assert.equal(mismatchedCursor.nextCursor, null);
    });

    test("CONTENT-01E publication evidence separates historical schedules from current revision evidence and never infers published or failed from absent data", async () => {
      // Pure helper boundary assertions
      assert.equal(
        summarizeCalendarPublicationState({
          revision: 2,
          scheduledFor: null,
          scheduleStatus: null,
          currentAttemptStatus: null,
          historicalSchedules: [{ contentRevision: 1 }],
        }).state,
        "NO_CURRENT_EVIDENCE_HISTORICAL_ONLY",
      );
      assert.equal(
        summarizeCalendarPublicationState({
          revision: 1,
          scheduledFor: "2020-01-01T00:00:00.000Z",
          scheduleStatus: "SCHEDULED",
          currentAttemptStatus: null,
          historicalSchedules: [],
        }).state,
        "SCHEDULED_NOT_DISPATCHED",
      );
      assert.equal(
        summarizeCalendarPublicationState({
          revision: 1,
          scheduledFor: null,
          scheduleStatus: null,
          currentAttemptStatus: null,
          historicalSchedules: [],
        }).state,
        "NO_PUBLICATION_EVIDENCE",
      );

      const now = new Date("2026-12-10T12:00:00.000Z");
      const windowStart = "2026-12-01T00:00:00.000Z";
      const windowEnd = "2026-12-31T23:59:59.000Z";

      const owner = await prisma.user.create({
        data: {
          name: "Evidence Owner",
          email: `cal-evidence-${randomUUID().slice(0, 6)}@example.test`,
          passwordHash: "scrypt:test:evidence",
          verifiedAt: now,
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Calendar Evidence Workspace" },
      });
      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_ev_${randomUUID().slice(0, 8)}`,
          accountLabel: "Evidence YT",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:ev:a",
          refreshTokenCiphertext: "cipher:ev:r",
          tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
        },
      });
      const scene = {
        id: "scene-ev",
        purpose: "Hook",
        duration: 5,
        voiceover: "Calm factual walkthrough.",
        visual: "Diagram",
        visualFit: "contain",
        cameraMotion: "static",
        onScreenText: "Facts",
        caption: "Facts",
        captionCues: [],
        transition: "cut",
        music: "subtle",
        sfx: "none",
        cta: "Learn more.",
        visualAssetId: null,
        audioAssetId: null,
      };

      // Rev 1 had CONFIRMED schedule & attempt; item was then edited to Rev 2 without new intent/schedule
      const revisedItem = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Superseded Rev 1 Confirmed Video",
          platform: "YouTube",
          format: "Video",
          hook: "Intro",
          body: "Walkthrough without unverified claims.",
          cta: "Learn more",
          scenes: [scene],
          status: "APPROVED",
          revision: 2,
          plannedAt: new Date("2026-12-18T10:00:00.000Z"),
          approvedAt: now,
          approvedBy: owner.id,
          createdBy: owner.id,
        },
      });
      const rev1Intent = await prisma.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: revisedItem.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: { body: "SECRET_REV1_SNAPSHOT" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "INVALIDATED",
          createdBy: owner.id,
        },
      });
      await prisma.publicationAttempt.create({
        data: {
          organizationId: org.id,
          intentId: rev1Intent.id,
          connectionId: conn.id,
          contentId: revisedItem.id,
          contentRevision: 1,
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "CONFIRMED",
          providerPostId: "yt-secret-post-id",
          completedAt: now,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: org.id,
          intentId: rev1Intent.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-12-12T10:00:00.000Z"),
          status: "CONFIRMED",
          completedAt: now,
        },
      });

      // Item with past scheduled dueAt and NO PublicationAttempt row -> must stay SCHEDULED_NOT_DISPATCHED
      const pastScheduled = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Past Due Scheduled No Attempt",
          platform: "YouTube",
          format: "Video",
          hook: "Intro",
          body: "Factual checklist.",
          cta: "Learn more",
          scenes: [scene],
          status: "APPROVED",
          revision: 1,
          plannedAt: null,
          approvedAt: now,
          approvedBy: owner.id,
          createdBy: owner.id,
        },
      });
      const pastIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: pastScheduled.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: { body: "SECRET_PAST_SNAPSHOT" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: org.id,
          intentId: pastIntent.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-12-05T09:00:00.000Z"),
          status: "SCHEDULED",
        },
      });

      const res = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        { startDate: windowStart, endDate: windowEnd },
        now,
      );

      assert.equal(res.summary.totalInWindow, 2);
      assert.equal(res.summary.scheduledInWindowCount, 1);
      assert.deepEqual(findForbiddenContentCalendarFields(res), []);
      assert.equal(JSON.stringify(res).includes("yt-secret-post-id"), false);

      const supRow = res.items.find((i) => i.id === revisedItem.id);
      assert.ok(supRow);
      assert.equal(supRow.scheduledFor, null);
      assert.equal(supRow.scheduleStatus, null);
      assert.equal(supRow.currentAttemptStatus, null);
      assert.equal(supRow.hasHistoricalSchedules, true);
      assert.equal(supRow.historicalSchedules.length, 1);
      assert.equal(supRow.historicalSchedules[0]!.contentRevision, 1);
      assert.equal(supRow.historicalSchedules[0]!.scheduleStatus, "CONFIRMED");
      assert.equal(supRow.historicalSchedules[0]!.attemptStatus, "CONFIRMED");
      assert.equal(
        supRow.publicationEvidence.state,
        "NO_CURRENT_EVIDENCE_HISTORICAL_ONLY",
      );

      const pastRow = res.items.find((i) => i.id === pastScheduled.id);
      assert.ok(pastRow);
      assert.equal(pastRow.currentAttemptStatus, null);
      assert.equal(pastRow.scheduleStatus, "SCHEDULED");
      assert.equal(
        pastRow.publicationEvidence.state,
        "SCHEDULED_NOT_DISPATCHED",
      );

      await prisma.publicationAttempt.update({
        where: { intentId: rev1Intent.id },
        data: { contentRevision: 2 },
      });
      const mismatch = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        { startDate: windowStart, endDate: windowEnd },
        now,
      );
      const historical = mismatch.items.find((i) => i.id === revisedItem.id)!
        .historicalSchedules[0]!;
      assert.equal(historical.attemptStatus, null);
      assert.equal(historical.attemptCompletedAt, null);

      // Multiple items must each retain their own ten newest prior schedules.
      // Neither a future revision nor a zero revision is historical evidence.
      const intents = [revisedItem, pastScheduled].flatMap((item) =>
        [0, ...Array.from({ length: 12 }, (_, i) => i + 2), 15].map(
          (contentRevision) => ({
            id: randomUUID(),
            organizationId: org.id,
            contentId: item.id,
            contentRevision,
            platform: "YouTube",
            snapshot: {},
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            createdBy: owner.id,
          }),
        ),
      );
      await prisma.contentItem.updateMany({
        where: { organizationId: org.id },
        data: { revision: 14 },
      });
      await prisma.publicationIntent.createMany({ data: intents });
      await prisma.publicationSchedule.createMany({
        data: intents.map((intent) => ({
          organizationId: org.id,
          intentId: intent.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-11-10T10:00:00.000Z"),
        })),
      });
      for (const filter of [{}, { readiness: "BLOCKED" }]) {
        const page = await queryWorkspaceContentCalendar(
          prisma as any,
          org.id,
          { startDate: windowStart, endDate: windowEnd, ...filter },
          now,
        );
        assert.equal(page.items.length, 2);
        assert.equal(page.summary.scheduledInWindowCount, 0);
        for (const item of page.items) {
          assert.deepEqual(
            item.historicalSchedules.map((s) => s.contentRevision),
            [13, 12, 11, 10, 9, 8, 7, 6, 5, 4],
          );
          assert.ok(item.historicalSchedules.every((s) => !s.matchesWindow));
          assert.equal(item.hasPreparedIntent, false);
          assert.equal(item.currentScheduleCount, 0);
        }
      }
    });

    test("CONTENT-01F cross-month, leap-day, timezone-offset UTC boundaries, and duplicate current-revision schedule deduplication", async () => {
      const now = new Date("2024-02-29T12:00:00.000Z");
      const owner = await prisma.user.create({
        data: {
          name: "Leap Owner",
          email: `cal-leap-${randomUUID().slice(0, 6)}@example.test`,
          passwordHash: "scrypt:test:leap",
          verifiedAt: now,
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Calendar Leap Workspace" },
      });
      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_leap_${randomUUID().slice(0, 8)}`,
          accountLabel: "Leap YT",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:leap:a",
          refreshTokenCiphertext: "cipher:leap:r",
          tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
        },
      });
      const conn2 = await prisma.socialConnection.create({
        data: {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_leap2_${randomUUID().slice(0, 8)}`,
          accountLabel: "Leap YT 2",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:leap2:a",
          refreshTokenCiphertext: "cipher:leap2:r",
          tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
        },
      });
      const scene = {
        id: "scene-leap",
        purpose: "Hook",
        duration: 5,
        voiceover: "Clean leap day guide.",
        visual: "Diagram",
        visualFit: "contain",
        cameraMotion: "static",
        onScreenText: "Guide",
        caption: "Guide",
        captionCues: [],
        transition: "cut",
        music: "subtle",
        sfx: "none",
        cta: "Subscribe.",
        visualAssetId: null,
        audioAssetId: null,
      };

      // Leap-day item with 2 duplicate active schedules inside 2024-02-29 UTC
      const leapDup = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Leap Day Duplicate Schedules",
          platform: "YouTube",
          format: "Video",
          hook: "Leap hook",
          body: "Factual guide on leap-day scheduling.",
          cta: "Subscribe",
          scenes: [scene],
          status: "APPROVED",
          revision: 2,
          plannedAt: null,
          approvedAt: now,
          approvedBy: owner.id,
          createdBy: owner.id,
        },
      });

      // Historical Rev 1 schedule on 2024-02-28 plus 2 active Rev 2 schedules on 2024-02-29
      const rev1Intent = await prisma.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: leapDup.id,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: { body: "SECRET_REV1" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "INVALIDATED",
          createdBy: owner.id,
        },
      });
      await prisma.publicationSchedule.create({
        data: {
          organizationId: org.id,
          intentId: rev1Intent.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date("2024-02-28T23:59:59.000Z"),
          status: "CANCELED",
        },
      });

      for (const [connectionId, dueIso] of [
        [conn.id, "2024-02-29T23:30:00.000Z"],
        [conn2.id, "2024-02-29T01:00:00.000Z"],
      ] as const) {
        const intent = await prisma.publicationIntent.create({
          data: {
            organizationId: org.id,
            contentId: leapDup.id,
            contentRevision: 2,
            platform: "YouTube",
            snapshot: { body: "SECRET_CUR" },
            requestKey: randomUUID(),
            requestHash: randomUUID(),
            status: "PREPARED",
            createdBy: owner.id,
          },
        });
        await prisma.publicationSchedule.create({
          data: {
            organizationId: org.id,
            intentId: intent.id,
            connectionId,
            actorId: owner.id,
            requestKey: randomUUID(),
            dueAt: new Date(dueIso),
            status: "SCHEDULED",
          },
        });
      }

      // Cross-year item on 2026-01-01T00:00:00.000Z
      await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "New Year UTC Midnight Item",
          platform: "LinkedIn",
          format: "Text",
          hook: "New Year",
          body: "Factual roadmap update.",
          cta: "Read more",
          scenes: [],
          status: "REVIEW",
          revision: 1,
          plannedAt: new Date("2026-01-01T00:00:00.000Z"),
          createdBy: owner.id,
        },
      });

      // Query exact UTC leap day normalized from +05:30 offset timestamps
      const leapRes = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: "2024-02-29T05:30:00.000+05:30",
          endDate: "2024-03-01T05:29:59.999+05:30",
        },
        now,
      );
      assert.equal(leapRes.window.startDate, "2024-02-29T00:00:00.000Z");
      assert.equal(leapRes.window.endDate, "2024-02-29T23:59:59.999Z");
      assert.equal(leapRes.summary.totalInWindow, 1);
      assert.equal(leapRes.summary.scheduledInWindowCount, 1);
      assert.equal(leapRes.items.length, 1);
      assert.equal(leapRes.items[0]!.currentScheduleCount, 2);
      assert.equal(leapRes.items[0]!.scheduledFor, "2024-02-29T01:00:00.000Z");
      assert.deepEqual(
        leapRes.items[0]!.currentSchedules.map((s) => s.dueAt),
        ["2024-02-29T01:00:00.000Z", "2024-02-29T23:30:00.000Z"],
      );
      assert.equal(leapRes.items[0]!.historicalSchedules.length, 1);
      assert.equal(
        leapRes.items[0]!.historicalSchedules[0]!.contentRevision,
        1,
      );

      // Cross-year boundary Dec 31 -> Jan 1 excludes 2026-01-01 when ending Dec 31 23:59:59.999Z
      const dec31Only = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: "2025-12-31T00:00:00.000Z",
          endDate: "2025-12-31T23:59:59.999Z",
        },
        now,
      );
      assert.equal(dec31Only.summary.totalInWindow, 0);

      const decToJan = await queryWorkspaceContentCalendar(
        prisma as any,
        org.id,
        {
          startDate: "2025-12-31T00:00:00.000Z",
          endDate: "2026-01-01T00:00:00.000Z",
        },
        now,
      );
      assert.equal(decToJan.summary.totalInWindow, 1);
      assert.equal(decToJan.items[0]!.title, "New Year UTC Midnight Item");
    });

    test("CONTENT-01H planning schema and PGlite updateContentCalendarPlan enforce revisions, approval invalidation, and schedule separation", async () => {
      assert.throws(() => contentCalendarPlanSchema.parse({ revision: 1 }));
      assert.throws(() =>
        contentCalendarPlanSchema.parse({
          revision: 1,
          plannedAt: "2026-06-15",
        }),
      );
      assert.throws(() =>
        contentCalendarPlanSchema.parse({
          revision: 1,
          plannedAt: null,
          status: "APPROVED",
        }),
      );

      const validPlan = contentCalendarPlanSchema.parse({
        revision: 2,
        plannedAt: "2026-06-15T14:30:00+05:30",
        campaignId: null,
      });
      assert.equal(validPlan.revision, 2);
      assert.equal(validPlan.campaignId, null);

      const now = new Date("2026-06-10T12:00:00.000Z");
      const actorUser = await prisma.user.create({
        data: {
          name: "Plan Owner",
          email: `plan-owner-${randomUUID().slice(0, 6)}@example.test`,
          passwordHash: "scrypt:test:plan",
          verifiedAt: now,
        },
      });
      const org = await prisma.organization.create({
        data: { name: "Calendar Plan Workspace" },
      });
      const otherOrg = await prisma.organization.create({
        data: { name: "Calendar Plan Other Workspace" },
      });
      const camp1 = await prisma.campaign.create({
        data: {
          organizationId: org.id,
          name: "Plan Campaign 1",
          goal: "Launch",
          audience: "Creators",
        },
      });
      const campOther = await prisma.campaign.create({
        data: {
          organizationId: otherOrg.id,
          name: "Outsider Campaign",
          goal: "Private",
          audience: "Other",
        },
      });
      const conn = await prisma.socialConnection.create({
        data: {
          organizationId: org.id,
          provider: "YOUTUBE",
          externalAccountId: `UC_plan_${randomUUID().slice(0, 8)}`,
          accountLabel: "Plan YouTube",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:plan:a",
          refreshTokenCiphertext: "cipher:plan:r",
          tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
        },
      });

      const draftItem = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Plan Draft Item",
          platform: "LinkedIn",
          format: "Carousel",
          hook: "SECRET_DRAFT_HOOK",
          body: "SECRET_DRAFT_BODY",
          cta: "Learn more",
          scenes: [],
          status: "DRAFT",
          revision: 1,
          plannedAt: new Date("2026-06-12T10:00:00.000Z"),
          createdBy: actorUser.id,
        },
      });

      // No-op preserves revision and audit log cleanly
      const noopRes = await updateContentCalendarPlan(
        prisma as any,
        org.id,
        actorUser.id,
        draftItem.id,
        {
          revision: 1,
          plannedAt: "2026-06-12T10:00:00.000Z",
          campaignId: null,
        },
      );
      assert.equal(noopRes.changed, false);
      assert.equal(noopRes.revision, 1);

      // Update plannedAt + campaignId increments revision, records ContentVersion + AuditLog, omits copy
      const updatedRes = await updateContentCalendarPlan(
        prisma as any,
        org.id,
        actorUser.id,
        draftItem.id,
        {
          revision: 1,
          plannedAt: "2026-06-18T16:00:00.000Z",
          campaignId: camp1.id,
        },
      );
      assert.equal(updatedRes.changed, true);
      assert.equal(updatedRes.revision, 2);
      assert.equal(updatedRes.campaignId, camp1.id);
      assert.equal(updatedRes.campaignName, "Plan Campaign 1");
      assert.equal(updatedRes.plannedAt, "2026-06-18T16:00:00.000Z");
      assert.deepEqual(findForbiddenContentCalendarFields(updatedRes), []);

      const version2 = await prisma.contentVersion.findUnique({
        where: {
          contentId_revision: { contentId: draftItem.id, revision: 2 },
        },
      });
      assert.ok(version2);

      // Stale revision rejected cleanly with ConflictException
      await assert.rejects(
        () =>
          updateContentCalendarPlan(
            prisma as any,
            org.id,
            actorUser.id,
            draftItem.id,
            { revision: 1, plannedAt: null },
          ),
        ConflictException,
      );

      // Cross-tenant campaign & cross-tenant content ID rejected cleanly
      await assert.rejects(
        () =>
          updateContentCalendarPlan(
            prisma as any,
            org.id,
            actorUser.id,
            draftItem.id,
            { revision: 2, campaignId: campOther.id },
          ),
        BadRequestException,
      );
      await assert.rejects(
        () =>
          updateContentCalendarPlan(
            prisma as any,
            otherOrg.id,
            actorUser.id,
            draftItem.id,
            { revision: 2, plannedAt: null },
          ),
        NotFoundException,
      );

      // Replanning an APPROVED item without active schedule resets status to DRAFT & invalidates PREPARED intents
      const approvedNoSched = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Approved Replan Item",
          platform: "LinkedIn",
          format: "Text",
          hook: "Hook",
          body: "Educational note",
          cta: "Share",
          scenes: [],
          status: "APPROVED",
          revision: 1,
          approvedAt: now,
          approvedBy: actorUser.id,
          plannedAt: new Date("2026-06-14T10:00:00.000Z"),
          createdBy: actorUser.id,
        },
      });
      const preparedIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: approvedNoSched.id,
          contentRevision: 1,
          platform: "LinkedIn",
          snapshot: { body: "SECRET" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: actorUser.id,
        },
      });
      const approvedReplan = await updateContentCalendarPlan(
        prisma as any,
        org.id,
        actorUser.id,
        approvedNoSched.id,
        { revision: 1, plannedAt: "2026-06-21T12:00:00.000Z" },
      );
      assert.equal(approvedReplan.approvalInvalidated, true);
      assert.equal(approvedReplan.status, "DRAFT");
      assert.equal(approvedReplan.revision, 2);
      const invalidatedIntent =
        await prisma.publicationIntent.findUniqueOrThrow({
          where: { id: preparedIntent.id },
        });
      assert.equal(invalidatedIntent.status, "INVALIDATED");

      // Active SCHEDULED schedule on current revision blocks calendar replanning with 409
      const scheduledItem = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Active Scheduled Protected",
          platform: "LinkedIn",
          format: "Text",
          hook: "Hook",
          body: "Scheduled editorial update",
          cta: "Read",
          scenes: [],
          status: "APPROVED",
          revision: 1,
          approvedAt: now,
          approvedBy: actorUser.id,
          createdBy: actorUser.id,
        },
      });
      const schedIntent = await prisma.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: scheduledItem.id,
          contentRevision: 1,
          platform: "LinkedIn",
          snapshot: { body: "SECRET" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: actorUser.id,
        },
      });
      const sched = await prisma.publicationSchedule.create({
        data: {
          organizationId: org.id,
          intentId: schedIntent.id,
          connectionId: conn.id,
          actorId: actorUser.id,
          requestKey: randomUUID(),
          dueAt: new Date("2026-06-25T10:00:00.000Z"),
          status: "SCHEDULED",
        },
      });
      await assert.rejects(
        () =>
          updateContentCalendarPlan(
            prisma as any,
            org.id,
            actorUser.id,
            scheduledItem.id,
            { revision: 1, plannedAt: "2026-06-28T10:00:00.000Z" },
          ),
        ConflictException,
      );
      const unchangedSched = await prisma.publicationSchedule.findUniqueOrThrow(
        {
          where: { id: sched.id },
        },
      );
      assert.equal(unchangedSched.status, "SCHEDULED");
      assert.equal(
        unchangedSched.dueAt.toISOString(),
        "2026-06-25T10:00:00.000Z",
      );

      // Archived content rejected cleanly
      const archived = await prisma.contentItem.create({
        data: {
          organizationId: org.id,
          title: "Archived Plan Protected",
          platform: "LinkedIn",
          format: "Text",
          status: "ARCHIVED",
          revision: 1,
          createdBy: actorUser.id,
        },
      });
      await assert.rejects(
        () =>
          updateContentCalendarPlan(
            prisma as any,
            org.id,
            actorUser.id,
            archived.id,
            { revision: 1, plannedAt: "2026-06-28T10:00:00.000Z" },
          ),
        ConflictException,
      );
    });
  });
});
