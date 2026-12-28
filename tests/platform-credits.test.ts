import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  DEFAULT_PLATFORM_CREDITS_TAKE,
  MAX_PLATFORM_CREDITS_TAKE,
  classifyCreditEntrySource,
  classifyCreditReservationSource,
  evaluateCreditReservationResolution,
  findForbiddenPlatformCreditFields,
  parsePlatformCreditEntriesQuery,
  parsePlatformCreditReservationsQuery,
} from "../packages/core/platform-credits";
import {
  applyBillingCredits,
  grantCredits,
  reserveCredits,
  reviewCredits,
  settleCredits,
} from "../packages/core/credits";
import { hashPassword } from "../packages/core/security";
import { PlatformCreditsService } from "../apps/api/src/platform-credits";

describe("PLATFORM-CREDITS-01A Credit Review Queue & Ledger Overview - Unit & DB Contracts", () => {
  test("query parsers validate strict params, UUIDs, ISO offsets, resolution combos, and pagination limits", () => {
    const defaultRes = parsePlatformCreditReservationsQuery({});
    assert.equal(defaultRes.take, DEFAULT_PLATFORM_CREDITS_TAKE);
    assert.equal(defaultRes.onlyResolvable, undefined);
    assert.equal(defaultRes.state, undefined);

    const parsedRes = parsePlatformCreditReservationsQuery({
      organizationId: "00000000-0000-4000-8000-000000000001",
      state: "REVIEW",
      onlyResolvable: "true",
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-10T23:59:59.999Z",
      take: String(MAX_PLATFORM_CREDITS_TAKE),
    });
    assert.equal(parsedRes.onlyResolvable, true);
    assert.equal(parsedRes.take, MAX_PLATFORM_CREDITS_TAKE);

    const parsedEntries = parsePlatformCreditEntriesQuery({
      kind: "CONSUME",
      source: "ai",
      take: "10",
    });
    assert.equal(parsedEntries.kind, "CONSUME");
    assert.equal(parsedEntries.source, "ai");
    assert.equal(parsedEntries.take, 10);

    // Invalid inputs
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({ startDate: "2026-12-01" }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({
        startDate: "2026-12-10T00:00:00Z",
        endDate: "2026-12-01T00:00:00Z",
      }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({
        state: "SETTLED",
        onlyResolvable: "true",
      }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({
        state: "RESERVED",
        onlyResolvable: true,
      }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({ state: "INVALID" }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({ organizationId: "bad-id" }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({
        take: String(MAX_PLATFORM_CREDITS_TAKE + 1),
      }),
    );
    assert.throws(() =>
      parsePlatformCreditReservationsQuery({ reference: "leak" }),
    );
    assert.throws(() =>
      parsePlatformCreditEntriesQuery({ kind: "REFUND", operationKey: "x" }),
    );
    assert.throws(() => parsePlatformCreditEntriesQuery({ source: "stripe" }));
    assert.throws(() =>
      parsePlatformCreditEntriesQuery({ cursor: "not-uuid" }),
    );
  });

  test("source classifiers, resolution blocker evaluator, and sensitive-field guard enforce safety rules", () => {
    assert.equal(classifyCreditReservationSource("ai:job-1"), "ai");
    assert.equal(classifyCreditReservationSource("media:gen-1"), "media");
    assert.equal(classifyCreditReservationSource("manual:1"), "other");

    assert.equal(
      classifyCreditEntrySource("admin:req-1", "admin:req-1"),
      "admin",
    );
    assert.equal(
      classifyCreditEntrySource("billing:stripe:evt_1", "evt_1"),
      "billing",
    );
    assert.equal(classifyCreditEntrySource("reserve:r1", "ai:job-1"), "ai");
    assert.equal(classifyCreditEntrySource("settle:r2", "media:m1"), "media");
    assert.equal(classifyCreditEntrySource("other:x", "manual:y"), "other");

    assert.deepEqual(
      evaluateCreditReservationResolution({ state: "RESERVED" }),
      { resolvable: false, blockedReason: "RESERVED_STATE" },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({ state: "SETTLED" }),
      { resolvable: false, blockedReason: "ALREADY_RESOLVED" },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({ state: "RELEASED" }),
      { resolvable: false, blockedReason: "ALREADY_RESOLVED" },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({
        state: "REVIEW",
        jobStatus: "RUNNING",
      }),
      { resolvable: false, blockedReason: "LINKED_JOB_ACTIVE" },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({
        state: "REVIEW",
        mediaState: "OUTPUT_READY",
      }),
      { resolvable: false, blockedReason: "LINKED_MEDIA_ACTIVE" },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({
        state: "REVIEW",
        jobStatus: "FAILED",
      }),
      { resolvable: true, blockedReason: null },
    );
    assert.deepEqual(
      evaluateCreditReservationResolution({
        state: "REVIEW",
        mediaState: "UNKNOWN",
      }),
      { resolvable: true, blockedReason: null },
    );

    const hits = findForbiddenPlatformCreditFields({
      safe: "ok",
      nested: [{ reference: "admin:req-key", error: "raw error" }],
      ledgerEntries: [{ operationKey: "admin:1", requestHash: "abc" }],
      linked: { providerJobId: "pj_1", detail: { consumed: 1 } },
    });
    assert.equal(hits.length, 6);
  });

  describe("PGlite service contracts", () => {
    let pg: PGlite;
    let server: PGLiteSocketServer;
    let prisma: PrismaClient;
    let service: PlatformCreditsService;

    before(async () => {
      process.env.CREDITS_LOW_THRESHOLD = "20";
      pg = await PGlite.create();
      const repoRoot = fileURLToPath(new URL("..", import.meta.url));
      for (const migration of applicationMigrations(repoRoot)) {
        await pg.exec(migration.sql);
      }
      server = new PGLiteSocketServer({
        db: pg,
        host: "127.0.0.1",
        port: 0,
        maxConnections: 5,
      });
      await server.start();
      const port = (server.server?.address() as { port: number }).port;
      prisma = new PrismaClient({
        datasources: {
          db: {
            url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?schema=public&connection_limit=1&pgbouncer=true`,
          },
        },
      });
      await prisma.$connect();
      service = new PlatformCreditsService(prisma as any);
    });

    after(async () => {
      if (prisma) await prisma.$disconnect();
      if (server) await server.stop();
      if (pg) await pg.close();
    });

    test("queries REVIEW backlog, active blockers, ledger deltas, pagination, and strict secret redaction across tenants", async () => {
      const secretMarker = "SECRET_CREDIT_DO_NOT_LEAK";
      const externalBillingId = `evt_stripe_${secretMarker}`;
      const adminOpUuid = randomUUID();

      const actor = await prisma.user.create({
        data: {
          name: "Credit Actor",
          email: "credit-actor@example.test",
          passwordHash: await hashPassword("Credit-Unit-Password-123"),
          verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      });
      const adminUser = await prisma.user.create({
        data: {
          name: "Platform Reviewer",
          email: "credit-reviewer@example.test",
          passwordHash: await hashPassword("Credit-Unit-Password-123"),
          verifiedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      });

      const orgA = await prisma.organization.create({
        data: { name: "Credit Tenant Alpha" },
      });
      const orgB = await prisma.organization.create({
        data: { name: "Credit Tenant Beta" },
      });

      // Seed ledger entries + reservations via real credit primitives
      await prisma.$transaction(async (tx) => {
        await grantCredits(
          tx,
          orgA.id,
          50,
          adminOpUuid,
          "Initial support balance top-up",
          adminUser.id,
        );
        await grantCredits(
          tx,
          orgB.id,
          40,
          randomUUID(),
          "Beta workspace launch grant",
          adminUser.id,
        );
      });

      // Synthetic billing entry to verify billing reference stays redacted
      await prisma.creditEntry.create({
        data: {
          organizationId: orgA.id,
          operationKey: `billing:stripe:${externalBillingId}:monthly`,
          requestHash: `hash-${secretMarker}`,
          kind: "GRANT",
          availableDelta: 10,
          reservedDelta: 0,
          availableAfter: 60,
          reservedAfter: 0,
          sequence: 2,
          reference: externalBillingId,
          reason: "Monthly Starter plan credit grant",
        },
      });
      await prisma.creditAccount.update({
        where: { organizationId: orgA.id },
        data: { available: 60, revision: 2 },
      });

      // 1. Resolvable REVIEW reservation (FAILED AIJob with unknownOutcome + usage cost)
      const aiJob1Id = randomUUID();
      const resAiReviewReady = await prisma.$transaction(async (tx) => {
        const res = await reserveCredits(
          tx,
          orgA.id,
          `ai:${aiJob1Id}`,
          5,
          actor.id,
        );
        await tx.aIJob.create({
          data: {
            id: aiJob1Id,
            organizationId: orgA.id,
            actorId: actor.id,
            requestKey: `req-${secretMarker}-1`,
            task: "strategy",
            input: { prompt: secretMarker },
            output: { leak: secretMarker },
            brandContext: { dna: secretMarker },
            runToken: `run-${secretMarker}`,
            error: `RAW_PROVIDER_ERROR_${secretMarker}`,
            status: "FAILED",
            attempts: 2,
            creditReservationId: res.id,
            completedAt: new Date("2026-12-10T10:00:00.000Z"),
          },
        });
        await tx.aIUsage.create({
          data: {
            organizationId: orgA.id,
            jobId: aiJob1Id,
            provider: "openai",
            model: "gpt-4.1",
            estimatedCostUsd: 0.014,
            latencyMs: 850,
            success: false,
            unknownOutcome: true,
            providerRequestId: `prov_req_${secretMarker}`,
          },
        });
        await reviewCredits(tx, orgA.id, res.id);
        return res;
      });

      // 2. Blocked REVIEW reservation (RUNNING AIJob)
      const aiJob2Id = randomUUID();
      const resAiReviewBlocked = await prisma.$transaction(async (tx) => {
        const res = await reserveCredits(
          tx,
          orgA.id,
          `ai:${aiJob2Id}`,
          3,
          actor.id,
        );
        await tx.aIJob.create({
          data: {
            id: aiJob2Id,
            organizationId: orgA.id,
            actorId: actor.id,
            requestKey: randomUUID(),
            task: "content",
            input: { prompt: secretMarker },
            status: "RUNNING",
            attempts: 1,
            creditReservationId: res.id,
          },
        });
        await reviewCredits(tx, orgA.id, res.id);
        return res;
      });

      // 3. Resolvable REVIEW reservation (UNKNOWN MediaGeneration)
      const mediaId1 = randomUUID();
      const resMediaReviewReady = await prisma.$transaction(async (tx) => {
        const res = await reserveCredits(
          tx,
          orgB.id,
          `media:${mediaId1}`,
          4,
          actor.id,
        );
        await tx.mediaGeneration.create({
          data: {
            id: mediaId1,
            organizationId: orgB.id,
            actorId: actor.id,
            requestKey: `mreq-${secretMarker}`,
            requestHash: `mhash-${secretMarker}`,
            request: { prompt: secretMarker },
            configuration: { secretKey: secretMarker },
            state: "UNKNOWN",
            providerJobId: `pj_${secretMarker}`,
            providerRequestId: `pr_${secretMarker}`,
            outputKey: `obj/${secretMarker}.png`,
            error: `MEDIA_ERR_${secretMarker}`,
            creditReservationId: res.id,
            quotedCostUsd: 0.25,
            quotedCredits: 4,
            actualCostUsd: 0.22,
            completedAt: new Date("2026-12-10T11:00:00.000Z"),
          },
        });
        await reviewCredits(tx, orgB.id, res.id);
        return res;
      });

      // 4. SETTLED reservation with AuditLog resolution entry
      const aiJob3Id = randomUUID();
      const resSettled = await prisma.$transaction(async (tx) => {
        const res = await reserveCredits(
          tx,
          orgB.id,
          `ai:${aiJob3Id}`,
          2,
          actor.id,
        );
        await tx.aIJob.create({
          data: {
            id: aiJob3Id,
            organizationId: orgB.id,
            actorId: actor.id,
            requestKey: randomUUID(),
            task: "scene",
            input: { prompt: "scene prompt" },
            status: "SUCCEEDED",
            attempts: 1,
            creditReservationId: res.id,
          },
        });
        await reviewCredits(tx, orgB.id, res.id);
        const settled = await settleCredits(
          tx,
          orgB.id,
          res.id,
          1,
          "Partial usage billed after review",
          adminUser.id,
        );
        await tx.auditLog.create({
          data: {
            organizationId: orgB.id,
            actorId: adminUser.id,
            action: "credits.review_resolved",
            entityId: res.id,
            detail: { consumed: 1, secretDetail: secretMarker },
          },
        });
        return settled;
      });

      // 5. Active RESERVED reservation
      const resReserved = await prisma.$transaction(async (tx) => {
        return reserveCredits(tx, orgA.id, `ai:${randomUUID()}`, 1, actor.id);
      });

      // Platform-wide reservations overview
      const allReservations = await service.listReservations({});
      assert.equal(allReservations.readOnly, true);
      assert.deepEqual(allReservations.queueSummary, {
        totalReservations: 5,
        byState: {
          RESERVED: 1,
          REVIEW: 3,
          SETTLED: 1,
          RELEASED: 0,
        },
        heldCreditsByState: {
          RESERVED: 1,
          REVIEW: 12,
        },
        resolvableReviewCount: 2,
        blockedReviewCount: 1,
      });

      // Filter onlyResolvable=true
      const resolvableOnly = await service.listReservations({
        onlyResolvable: "true",
      });
      assert.equal(resolvableOnly.pagination.totalCount, 2);
      assert.deepEqual(
        new Set(resolvableOnly.items.map((item) => item.id)),
        new Set([resAiReviewReady.id, resMediaReviewReady.id]),
      );

      const aiReviewRow = resolvableOnly.items.find(
        (item) => item.id === resAiReviewReady.id,
      )!;
      assert.equal(aiReviewRow.organizationName, "Credit Tenant Alpha");
      assert.equal(aiReviewRow.referenceSource, "ai");
      assert.equal(aiReviewRow.resolvable, true);
      assert.equal(aiReviewRow.resolveBlockedReason, null);
      assert.equal(aiReviewRow.linkedWork.kind, "ai");
      assert.equal(aiReviewRow.linkedWork.hasError, true);
      assert.equal(aiReviewRow.linkedWork.hasUnknownProviderOutcome, true);
      assert.equal(aiReviewRow.linkedWork.estimatedCostUsd, 0.014);
      assert.deepEqual(aiReviewRow.accountBalance, {
        available: 51,
        reserved: 9,
      });

      const mediaReviewRow = resolvableOnly.items.find(
        (item) => item.id === resMediaReviewReady.id,
      )!;
      assert.equal(mediaReviewRow.linkedWork.kind, "media");
      assert.equal(mediaReviewRow.linkedWork.quotedCostUsd, 0.25);
      assert.equal(mediaReviewRow.linkedWork.actualCostUsd, 0.22);

      // Filter blocked REVIEW items (onlyResolvable=false & state=REVIEW)
      const blockedReview = await service.listReservations({
        state: "REVIEW",
        onlyResolvable: "false",
      });
      assert.equal(blockedReview.pagination.totalCount, 1);
      assert.equal(blockedReview.items[0].id, resAiReviewBlocked.id);
      assert.equal(blockedReview.items[0].resolvable, false);
      assert.equal(
        blockedReview.items[0].resolveBlockedReason,
        "LINKED_JOB_ACTIVE",
      );

      // Pagination & foreign cursor guard
      const page1 = await service.listReservations({ take: "2" });
      assert.equal(page1.items.length, 2);
      assert.equal(page1.pagination.hasMore, true);
      const page2 = await service.listReservations({
        take: "2",
        cursor: page1.pagination.nextCursor!,
      });
      assert.equal(page2.items.length, 2);
      const overlap = page2.items.filter((i) =>
        page1.items.some((p) => p.id === i.id),
      );
      assert.deepEqual(overlap, []);

      // Cursor from orgB queried under orgA filter yields empty items
      const mismatched = await service.listReservations({
        organizationId: orgA.id,
        cursor: resSettled.id,
      });
      assert.deepEqual(mismatched.items, []);
      assert.equal(mismatched.pagination.nextCursor, null);

      // Unknown organization throws NotFound
      await assert.rejects(
        () => service.listReservations({ organizationId: randomUUID() }),
        /Workspace not found/,
      );

      // Detail endpoint
      const settledDetail = await service.getReservationDetail(resSettled.id);
      assert.equal(settledDetail.reservation.state, "SETTLED");
      assert.equal(settledDetail.reservation.resolvable, false);
      assert.equal(
        settledDetail.reservation.resolveBlockedReason,
        "ALREADY_RESOLVED",
      );
      assert.equal(settledDetail.ledgerEntries.length, 2);
      assert.deepEqual(
        settledDetail.ledgerEntries.map((e) => e.kind),
        ["RESERVE", "CONSUME"],
      );
      assert.equal(settledDetail.resolutionAudits.length, 1);
      assert.equal(settledDetail.resolutionAudits[0].actorId, adminUser.id);

      await assert.rejects(
        () => service.getReservationDetail(randomUUID()),
        /Reservation not found/,
      );

      // Cross-workspace ledger entries + filters + net delta sums
      const adminEntries = await service.listEntries({
        source: "admin",
      });
      assert.equal(adminEntries.summary.totalEntriesInScope, 2);
      assert.equal(adminEntries.summary.netAvailableDelta, 90);
      assert.equal(adminEntries.summary.netReservedDelta, 0);
      assert.ok(adminEntries.items.every((e) => e.source === "admin"));

      const billingEntries = await service.listEntries({
        organizationId: orgA.id,
        source: "billing",
      });
      assert.equal(billingEntries.summary.totalEntriesInScope, 1);
      assert.equal(billingEntries.items[0].source, "billing");

      const allReservedEntries = await service.listEntries({
        kind: "RESERVE",
        take: "3",
      });
      assert.equal(allReservedEntries.summary.totalEntriesInScope, 5);
      assert.equal(allReservedEntries.items.length, 3);
      assert.equal(allReservedEntries.pagination.hasMore, true);

      // Verify zero forbidden fields & zero secret marker leaks across ALL responses
      const serialized = JSON.stringify([
        allReservations,
        resolvableOnly,
        blockedReview,
        settledDetail,
        adminEntries,
        billingEntries,
        allReservedEntries,
        resReserved.id,
      ]);
      assert.equal(serialized.includes(secretMarker), false);
      assert.equal(serialized.includes(adminOpUuid), false);
      assert.equal(serialized.includes(externalBillingId), false);
      for (const payload of [
        allReservations,
        resolvableOnly,
        blockedReview,
        settledDetail,
        adminEntries,
        billingEntries,
        allReservedEntries,
      ]) {
        assert.deepEqual(findForbiddenPlatformCreditFields(payload), []);
      }
    });

    test("Mixed AI prices keep list and detail costs unknown even with a known subtotal", async () => {
      const { id: organizationId } = await prisma.organization.create({
        data: { name: "Partial cost fixture" },
      });
      const actorId = randomUUID(),
        jobId = randomUUID();
      const reservation = await prisma.$transaction(async (tx) => {
        await grantCredits(
          tx,
          organizationId,
          20,
          randomUUID(),
          "Synthetic balance for cost checks",
          actorId,
        );
        return reserveCredits(tx, organizationId, "ai:" + jobId, 3, actorId);
      });
      await prisma.aIJob.create({
        data: {
          organizationId,
          id: jobId,
          actorId,
          task: "content",
          requestKey: randomUUID(),
          input: {},
          status: "FAILED",
          creditReservationId: reservation.id,
        },
      });
      async function checkCosts(expected: number | null) {
        const list = await service.listReservations({ organizationId });
        const detail = await service.getReservationDetail(reservation.id);
        assert.equal(list.items.length, 1);
        for (const row of [list.items[0], detail.reservation]) {
          assert.equal(row.linkedWork.kind, "ai");
          assert.equal(row.linkedWork.estimatedCostUsd, expected);
        }
      }
      const usage = {
        organizationId,
        jobId,
        provider: "fixture",
        model: "fixture",
        latencyMs: 12,
        success: false,
      };
      await checkCosts(null);
      await prisma.aIUsage.create({ data: { ...usage, estimatedCostUsd: 0 } });
      await checkCosts(0);
      await prisma.aIUsage.create({
        data: { ...usage, estimatedCostUsd: 0.014 },
      });
      await checkCosts(0.014);
      await prisma.aIUsage.create({
        data: { ...usage, estimatedCostUsd: null },
      });
      await checkCosts(null);
      const foreign = await prisma.organization.create({
        data: { name: "Foreign usage fixture" },
      });
      await prisma.aIUsage.create({
        data: { ...usage, organizationId: foreign.id, estimatedCostUsd: 1 },
      });
      await assert.rejects(
        service.getReservationDetail(reservation.id),
        /Reservation not found/,
      );
      await assert.rejects(
        service.listReservations({ organizationId }),
        /Reservation not found/,
      );
    });

    test("Billing references cannot mix with AI or media ledger filters and reservation details", async () => {
      const { id: organizationId } = await prisma.organization.create({
        data: { name: "Shared reference fixture" },
      });
      const actorId = randomUUID();
      await prisma.$transaction((tx) =>
        grantCredits(
          tx,
          organizationId,
          30,
          randomUUID(),
          "Shared reference fixture grant",
          actorId,
        ),
      );
      for (const source of ["ai", "media"] as const) {
        const reference = source + ":" + randomUUID();
        const reservation = await prisma.$transaction(async (tx) => {
          const held = await reserveCredits(
            tx,
            organizationId,
            reference,
            3,
            actorId,
          );
          await applyBillingCredits(
            tx,
            organizationId,
            -1,
            randomUUID(),
            reference,
            "Signed billing refund reverses unused credits",
          );
          return settleCredits(
            tx,
            organizationId,
            held.id,
            2,
            "Review confirmed fixture outcome",
            actorId,
          );
        });
        const detail = await service.getReservationDetail(reservation.id);
        assert.deepEqual(
          detail.ledgerEntries.map((entry) => entry.kind),
          ["RESERVE", "CONSUME"],
        );
        const entries = await service.listEntries({ organizationId, source });
        assert.equal(entries.pagination.totalCount, 2);
        assert.deepEqual(
          entries.items.map((entry) => entry.source),
          [source, source],
        );
        assert.equal(entries.summary.netAvailableDelta, -2);
        assert.equal(entries.summary.netReservedDelta, 0);
        const refunds = await service.listEntries({
          organizationId,
          source: "billing",
        });
        const cursor = refunds.items[0].id;
        const wrongCursor = await service.listEntries({
          organizationId,
          source,
          cursor,
        });
        assert.deepEqual(wrongCursor.items, []);
        assert.equal(wrongCursor.pagination.nextCursor, null);
      }
      const refunds = await service.listEntries({
        organizationId,
        source: "billing",
      });
      assert.deepEqual(
        refunds.items.map((entry) => entry.source),
        ["billing", "billing"],
      );
      assert.equal(refunds.summary.netAvailableDelta, -2);
      assert.equal(
        (await service.listEntries({ organizationId, source: "other" }))
          .pagination.totalCount,
        0,
      );
    });
  });
});
