import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";
import { NotFoundException } from "@nestjs/common";
import { applicationMigrations } from "../scripts/application-pitr-fixture.mjs";
import {
  BENCHMARK_FIXED_NOW_ISO,
  BENCHMARK_WINDOW_END_ISO,
  BENCHMARK_WINDOW_START_ISO,
  assertEmptyOrNewTempDir,
  assertNoExternalDatabaseConfig,
  assertPortAvailable,
  buildCalendarDataset,
  cleanupOwnedTempDir,
  computeOracleExpectation,
  sanitizeExplainPlan,
  seedCalendarDataset,
  summarizeTimings,
} from "../scripts/content-calendar-benchmark-helpers.mjs";
import { findForbiddenContentCalendarFields } from "../packages/core/content-calendar";
import {
  claimPolicyForContent,
  readCalendarDraft,
} from "../apps/api/src/claim-reviews";
import { queryWorkspaceContentCalendar } from "../apps/api/src/content-calendar";

describe("CONTENT-01S..U Calendar benchmark guards, independent oracle, and query-count regressions", () => {
  test("calendar validates stored drafts without changing claim fingerprints or retaining storage fields", () => {
    const { records } = buildCalendarDataset({
      profileKey: "99",
      computeClaimPolicy: claimPolicyForContent,
    });
    const row = {
      ...records.contentRows[0],
      hook: "Grow leads by 35% in 3 months",
      internalNote: "private",
    };
    const before = structuredClone(row);
    const parsed = readCalendarDraft(row);
    assert.ok(parsed);
    assert.ok(parsed.policy.claims.length > 0);
    assert.deepEqual(parsed.policy, claimPolicyForContent(row));
    assert.equal("internalNote" in parsed.draft, false);
    assert.equal("organizationId" in parsed.draft, false);
    assert.deepEqual(row, before);
    assert.equal(readCalendarDraft({ ...row, scenes: "invalid" }), null);
    assert.throws(() => claimPolicyForContent({ ...row, scenes: "invalid" }));
  });

  test("refuses supplied database URLs, PG* env vars, populated dirs, unsafe/occupied ports, and unsafe cleanup paths", async () => {
    assert.throws(
      () =>
        assertNoExternalDatabaseConfig(
          ["--database-url=postgresql://user:pass@localhost:5432/db"],
          {},
        ),
      /Refusing supplied database URL/,
    );
    assert.throws(
      () => assertNoExternalDatabaseConfig(["postgres://example/test"], {}),
      /Refusing supplied database URL/,
    );
    assert.throws(
      () =>
        assertNoExternalDatabaseConfig([], {
          DATABASE_URL: "postgresql://example/test",
        }),
      /DATABASE_URL/,
    );
    assert.throws(
      () => assertNoExternalDatabaseConfig([], { PGHOST: "127.0.0.1" }),
      /PGHOST/,
    );
    assert.doesNotThrow(() =>
      assertNoExternalDatabaseConfig(["--profile=99"], {}),
    );

    const populated = mkdtempSync(path.join(os.tmpdir(), "mos-cal-bench-"));
    try {
      writeFileSync(path.join(populated, "keep.txt"), "data", "utf8");
      assert.throws(
        () => assertEmptyOrNewTempDir(populated),
        /Refusing populated directory/,
      );
      assert.equal(cleanupOwnedTempDir(populated), true);
      assert.equal(existsSync(populated), false);
    } finally {
      if (existsSync(populated)) cleanupOwnedTempDir(populated);
    }

    assert.throws(
      () => cleanupOwnedTempDir(path.join(os.tmpdir(), "unrelated-dir")),
      /Refusing to remove directory outside owned benchmark prefix/,
    );

    await assert.rejects(() => assertPortAvailable(5432), /5432/);
    await assert.rejects(
      () => assertPortAvailable(5433, "0.0.0.0"),
      /non-loopback/,
    );

    const blocker = net.createServer();
    await new Promise<void>((resolve) =>
      blocker.listen(0, "127.0.0.1", () => resolve()),
    );
    try {
      const addr = blocker.address();
      assert.ok(addr && typeof addr === "object");
      await assert.rejects(
        () => assertPortAvailable(addr.port, "127.0.0.1"),
        /occupied port/,
      );
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  test("sanitizer strips raw SQL parameters, credentials, and copy payloads while summarizeTimings gates p95 on sample count", () => {
    const sanitized = sanitizeExplainPlan([
      {
        "Planning Time": 0.4126,
        "Execution Time": 2.8391,
        Plan: {
          "Node Type": "Limit",
          "Shared Hit Blocks": 42,
          "Shared Read Blocks": 3,
          Filter: "(body = 'SECRET_COPY_PAYLOAD' AND token = 'secret-tok')",
          Plans: [
            {
              "Node Type": "Seq Scan",
              "Relation Name": "ContentItem",
              "Index Cond": "(organizationId = 'secret-org-uuid')",
              "Actual Rows": 100,
              "Actual Loops": 1,
              "Rows Removed by Filter": 25,
            },
          ],
        },
      },
    ]);
    const text = JSON.stringify(sanitized);
    assert.equal(text.includes("SECRET_COPY_PAYLOAD"), false);
    assert.equal(text.includes("secret-tok"), false);
    assert.equal(text.includes("secret-org-uuid"), false);
    assert.deepEqual(sanitized.seqScanTables, ["ContentItem"]);
    assert.equal(sanitized.planningTimeMs, 0.413);
    assert.equal(sanitized.executionTimeMs, 2.839);

    const small = summarizeTimings([10, 20, 30]);
    assert.equal(small.samples, 3);
    assert.equal(small.medianMs, 20);
    assert.equal(small.p95Ms, null);

    const enough = summarizeTimings([5, 10, 15, 20, 25]);
    assert.equal(enough.samples, 5);
    assert.equal(enough.p95Ms, 25);
  });

  describe("PGlite deterministic 99/100/101 oracle, ties, edges, isolation, and query-count bounds", () => {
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
      prisma = new PrismaClient({
        datasources: {
          db: {
            url: `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}connection_limit=1&schema=public`,
          },
        },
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

    for (const profileKey of ["99", "100", "101"] as const) {
      test(`profile ${profileKey}: full paged sequence, ties across chunk edge, combined filters, edges, redaction, and query counts match independent oracle`, async () => {
        const now = new Date(BENCHMARK_FIXED_NOW_ISO);
        const windowParams = {
          startDate: BENCHMARK_WINDOW_START_ISO,
          endDate: BENCHMARK_WINDOW_END_ISO,
        };
        const ds = buildCalendarDataset({
          profileKey,
          computeClaimPolicy: claimPolicyForContent,
        });
        await seedCalendarDataset(prisma, ds.records);

        const cases: Array<{
          name: string;
          filters: Record<string, string>;
          take: number;
        }> = [
          { name: "unfiltered_take25", filters: {}, take: 25 },
          {
            name: "unfiltered_campaign_youtube",
            filters: {
              campaignId: ds.meta.campaignIds[0]!,
              platform: "YouTube",
            },
            take: 10,
          },
          {
            name: "filtered_blocked_take25",
            filters: { readiness: "BLOCKED" },
            take: 25,
          },
          {
            name: "filtered_publish_ready_take10",
            filters: { readiness: "PUBLISH_READY" },
            take: 10,
          },
          {
            name: "filtered_awaiting_approval_take10",
            filters: { approval: "AWAITING_APPROVAL" },
            take: 10,
          },
          {
            name: "filtered_combined_video_blocked",
            filters: {
              format: "Video",
              approval: "APPROVAL_BLOCKED",
              readiness: "BLOCKED",
            },
            take: 10,
          },
          {
            name: "empty_draft_approved",
            filters: { status: "DRAFT", approval: "APPROVED" },
            take: 25,
          },
        ];

        for (const c of cases) {
          const expected = computeOracleExpectation(ds.oracleItems, c.filters);
          const collectedIds: string[] = [];
          let cursor: string | undefined;
          let firstSummary: unknown = null;
          const versions = new Set<string>();

          while (true) {
            const page = await queryWorkspaceContentCalendar(
              prisma as any,
              ds.meta.orgId,
              {
                ...windowParams,
                ...c.filters,
                take: c.take,
                ...(cursor ? { cursor } : {}),
              },
              now,
            );
            if (!firstSummary) firstSummary = page.summary;
            assert.deepEqual(
              page.summary,
              expected.summary,
              `${profileKey}:${c.name}`,
            );
            assert.deepEqual(findForbiddenContentCalendarFields(page), []);
            const serialized = JSON.stringify(page);
            assert.equal(
              serialized.includes("SYNTHETIC_HOOK_MUST_NOT_LEAK"),
              false,
            );
            assert.equal(
              serialized.includes("FOREIGN_BETA_SECRET_HOOK"),
              false,
            );
            assert.equal(serialized.includes("SECRET_SNAPSHOT_BODY"), false);
            assert.equal(serialized.includes("cipher:bench:"), false);
            if (
              "resultVersion" in page &&
              typeof page.resultVersion === "string"
            ) {
              versions.add(page.resultVersion);
            }
            for (const item of page.items) {
              collectedIds.push(item.id);
              const expectedItem = expected.byId.get(item.id);
              assert.ok(expectedItem);
              assert.equal(
                item.hasApprovedRenderForRevision,
                expectedItem.hasApprovedRenderForRevision,
                `${profileKey}:${c.name}:render:${item.id}`,
              );
              assert.equal(
                item.historicalSchedules.length,
                expectedItem.expectedHistoryCount,
                `${profileKey}:${c.name}:hist:${item.id}`,
              );
            }
            if (!page.nextCursor) break;
            cursor = page.nextCursor;
          }

          assert.equal(
            new Set(collectedIds).size,
            collectedIds.length,
            `Duplicate IDs in ${profileKey}:${c.name}`,
          );
          assert.deepEqual(
            collectedIds,
            expected.orderedIds,
            `Ordered IDs mismatch in ${profileKey}:${c.name}`,
          );
          if (expected.resultVersion) {
            assert.deepEqual([...versions], [expected.resultVersion]);
          } else {
            assert.equal(versions.size, 0);
          }
        }

        // Foreign campaign throws 404; foreign/bogus cursor returns empty page.
        await assert.rejects(
          () =>
            queryWorkspaceContentCalendar(
              prisma as any,
              ds.meta.orgId,
              { ...windowParams, campaignId: ds.meta.foreignCampaignId },
              now,
            ),
          NotFoundException,
        );
        const foreignCursor = await queryWorkspaceContentCalendar(
          prisma as any,
          ds.meta.orgId,
          { ...windowParams, cursor: randomUUID() },
          now,
        );
        assert.deepEqual(foreignCursor.items, []);
        assert.equal(foreignCursor.nextCursor, null);

        // Query-count regression check (no per-item N+1 reads) on 101-row profile.
        if (profileKey === "101") {
          const counts = {
            contentFindMany: 0,
            intentFindMany: 0,
            renderGroupBy: 0,
            claimFindMany: 0,
          };
          let originalScope: unknown;
          let boundary: { id: string; updatedAt: Date } | undefined;
          const counted = prisma.$extends({
            query: {
              contentItem: {
                async findMany({ args, query }) {
                  counts.contentFindMany++;
                  if (args.take === 100) {
                    assert.equal(args.cursor, undefined);
                    assert.equal(args.skip, undefined);
                    if (!boundary) {
                      assert.equal(args.where?.organizationId, ds.meta.orgId);
                      originalScope = args.where;
                    }
                    if (boundary) {
                      assert.deepEqual(args.where?.AND, [
                        originalScope,
                        {
                          OR: [
                            { updatedAt: { lt: boundary.updatedAt } },
                            {
                              updatedAt: boundary.updatedAt,
                              id: { lt: boundary.id },
                            },
                          ],
                        },
                      ]);
                    }
                    const rows = await query(args);
                    boundary = rows.at(-1);
                    return rows;
                  }
                  return query(args);
                },
              },
              publicationIntent: {
                async findMany({ args, query }) {
                  counts.intentFindMany++;
                  return query(args);
                },
              },
              renderJob: {
                async groupBy({ args, query }) {
                  counts.renderGroupBy++;
                  assert.equal(args.where?.OR?.length, 25);
                  return query(args);
                },
              },
              contentClaimReview: {
                async findMany({ args, query }) {
                  counts.claimFindMany++;
                  return query(args);
                },
                async findUnique() {
                  throw new Error("Unexpected per-item claim review lookup");
                },
              },
            },
          });

          const unfiltered = await queryWorkspaceContentCalendar(
            counted as any,
            ds.meta.orgId,
            { ...windowParams, take: 25 },
            now,
          );
          assert.equal(unfiltered.summary.totalInWindow, 101);
          assert.equal(counts.contentFindMany, 1);
          assert.equal(counts.intentFindMany, 0);
          assert.equal(counts.renderGroupBy, 1);
          assert.ok(counts.claimFindMany <= 1);

          counts.contentFindMany = 0;
          counts.intentFindMany = 0;
          counts.renderGroupBy = 0;
          counts.claimFindMany = 0;

          const filtered = await queryWorkspaceContentCalendar(
            counted as any,
            ds.meta.orgId,
            { ...windowParams, readiness: "BLOCKED", take: 25 },
            now,
          );
          assert.equal(filtered.items.length, 25);
          // 101 rows -> 2 bounded chunks of 100 and 1 (never 101 per-item queries).
          assert.equal(counts.contentFindMany, 2);
          assert.equal(counts.intentFindMany, 0);
          assert.equal(counts.renderGroupBy, 1);
          assert.ok(counts.claimFindMany <= 2);
        }
      });
    }
  });
});
