// Opt-in native PostgreSQL performance, oracle, and concurrency benchmark for
// Workspace Content Calendar (`queryWorkspaceContentCalendar`).
//
// Safety guarantees:
// - Refuses any supplied DATABASE_URL / PG* env vars or URL CLI flags.
// - Refuses occupied ports, port 5432, non-loopback hosts, and populated dirs.
// - Starts a brand-new disposable PostgreSQL cluster under os.tmpdir() with
//   fixture-only loopback credentials, applies all repo migrations, and runs
//   the real Prisma/Nest calendar read path (`dist/apps/api/src/content-calendar.js`).
// - Cleans up only resources created by this run on success or failure.
// - Never emits raw SQL parameters, credentials, or private content copy.
//
// Usage:
//   npm run build:api
//   node scripts/benchmark-content-calendar.mjs --profile=all --samples=7 --warmup=2 --out=docs/qa/calendar-scale-native-bench.json
//
// Note: This script is intentionally opt-in and NOT executed automatically by CI.
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaClient } from "@prisma/client";
import {
  BENCHMARK_FIXED_NOW_ISO,
  BENCHMARK_PROFILES,
  BENCHMARK_WINDOW_END_ISO,
  BENCHMARK_WINDOW_START_ISO,
  assertEmptyOrNewTempDir,
  assertNoExternalDatabaseConfig,
  assertPortAvailable,
  buildCalendarDataset,
  cleanupOwnedTempDir,
  computeOracleExpectation,
  findNativePgBin,
  getFreeLoopbackPort,
  sanitizeExplainPlan,
  seedCalendarDataset,
  summarizeTimings,
} from "./content-calendar-benchmark-helpers.mjs";

const root = process.cwd();
const args = process.argv.slice(2);

assertNoExternalDatabaseConfig(args, process.env);

function getArgValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const profileArg = getArgValue("profile", "all");
const samples = Math.max(1, Number(getArgValue("samples", "5")));
const warmup = Math.max(0, Number(getArgValue("warmup", "1")));
const poolSize = Math.max(
  1,
  Math.min(8, Number(getArgValue("pool-size", "4"))),
);
const concurrencyLevels = getArgValue("concurrency", "1,2,4")
  .split(",")
  .map((n) => Number(n.trim()))
  .filter((n) => Number.isInteger(n) && n >= 1 && n <= poolSize);
const skipConcurrency = args.includes("--skip-concurrency");
const skipExplain = args.includes("--skip-explain");
const outArg = getArgValue("out", null);
const outPath = outArg ? path.resolve(root, outArg) : null;

const requestedProfiles =
  profileArg === "all"
    ? ["99", "100", "101", "1k", "10k"]
    : profileArg === "small"
      ? ["99", "100", "101"]
      : profileArg
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean);

for (const key of requestedProfiles) {
  if (!BENCHMARK_PROFILES[key]) {
    throw new Error(
      `Unsupported profile "${key}". Choose from: ${Object.keys(BENCHMARK_PROFILES).join(", ")}, small, all.`,
    );
  }
}

const pgBin = findNativePgBin(process.env);
if (!pgBin) {
  console.log(
    JSON.stringify(
      {
        engine: "unavailable",
        reason:
          "No local native PostgreSQL binaries found (set PG_BIN_DIR or install PostgreSQL 15/16/17). Use tests/content-calendar-scale.test.ts on PGlite for functional checks; native performance, locking, and pool capacity remain pending.",
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const apiCalendarPath = path.join(
  root,
  "dist/apps/api/src/content-calendar.js",
);
const claimReviewsPath = path.join(root, "dist/apps/api/src/claim-reviews.js");
const coreCalendarPath = path.join(
  root,
  "dist/packages/core/content-calendar.js",
);
for (const reqPath of [apiCalendarPath, claimReviewsPath, coreCalendarPath]) {
  try {
    readFileSync(reqPath);
  } catch {
    throw new Error(
      `Missing compiled build output (${path.relative(root, reqPath)}). Run "npm run build:api" first.`,
    );
  }
}

const { queryWorkspaceContentCalendar } = await import(
  pathToFileURL(apiCalendarPath).href
);
const { claimPolicyForContent } = await import(
  pathToFileURL(claimReviewsPath).href
);
const { findForbiddenContentCalendarFields } = await import(
  pathToFileURL(coreCalendarPath).href
);

function runChecked(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(
      `Command failed (${res.status}): ${path.basename(cmd)} ${cmdArgs.join(" ")}\n${res.stderr || res.stdout}`,
    );
  }
  return res.stdout;
}

function assertEqualJson(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`Oracle mismatch [${label}]: expected ${e}, got ${a}`);
  }
}

function makeInstrumentedPrisma(baseUrl, options = {}) {
  const log = [];
  const client = new PrismaClient({
    datasources: { db: { url: baseUrl } },
    log: [{ emit: "event", level: "query" }],
  });
  client.$on("query", (evt) => {
    // Capture only duration and coarse statement verb/table hint (never params/values).
    const sqlHead = String(evt.query ?? "")
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join(" ")
      .replaceAll(/"/g, "")
      .slice(0, 48);
    log.push({
      durationMs: Number(evt.duration ?? 0),
      kind: sqlHead,
      atMs: performance.now(),
    });
  });
  if (options.maxConnections) {
    // Informative only; actual pool size comes from connection_limit in baseUrl.
  }
  return {
    client,
    resetMetrics() {
      log.length = 0;
    },
    snapshotMetrics() {
      const totalDbMs = log.reduce((acc, e) => acc + e.durationMs, 0);
      const dataQueries = log.filter(
        (e) =>
          !/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION|DEALLOCATE)/i.test(e.kind),
      );
      return {
        totalEvents: log.length,
        dataQueryCount: dataQueries.length,
        totalDbDurationMs: Number(totalDbMs.toFixed(3)),
        kinds: dataQueries.reduce((acc, e) => {
          acc[e.kind] = (acc[e.kind] ?? 0) + 1;
          return acc;
        }, {}),
      };
    },
  };
}

async function fetchAllPages(db, orgId, baseQuery, now) {
  const collected = [];
  let cursor = undefined;
  let firstResponse = null;
  let pageCount = 0;
  const seenVersions = new Set();
  while (true) {
    const res = await queryWorkspaceContentCalendar(
      db,
      orgId,
      { ...baseQuery, ...(cursor ? { cursor } : {}) },
      now,
    );
    if (!firstResponse) firstResponse = res;
    if (res.resultVersion) seenVersions.add(res.resultVersion);
    const forbidden = findForbiddenContentCalendarFields(res);
    if (forbidden.length > 0) {
      throw new Error(
        `Forbidden fields leaked in calendar response: ${forbidden.join(", ")}`,
      );
    }
    const serialized = JSON.stringify(res);
    if (
      serialized.includes("SYNTHETIC_HOOK_MUST_NOT_LEAK") ||
      serialized.includes("FOREIGN_BETA_SECRET_HOOK") ||
      serialized.includes("SECRET_SNAPSHOT_BODY") ||
      serialized.includes("cipher:bench:")
    ) {
      throw new Error("Sensitive payload marker leaked in calendar response.");
    }
    collected.push(...res.items);
    pageCount++;
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
    if (pageCount > 2000) {
      throw new Error(
        "Pagination safety bound exceeded (possible cursor loop).",
      );
    }
  }
  return {
    collected,
    firstResponse,
    pageCount,
    seenVersions: [...seenVersions],
  };
}

function createBarrier() {
  let releaseFn;
  let reachedFn;
  const reached = new Promise((r) => {
    reachedFn = r;
  });
  const released = new Promise((r) => {
    releaseFn = r;
  });
  return { reached, reachedFn, released, releaseFn };
}

async function runConcurrencyTests(baseUrl, pgMigrationsMeta) {
  const now = new Date("2026-12-10T12:00:00.000Z");
  const windowQuery = {
    startDate: "2026-12-10T00:00:00.000Z",
    endDate: "2026-12-31T23:59:59.999Z",
    readiness: "BLOCKED",
    take: 2,
  };
  const connA = new PrismaClient({
    datasources: { db: { url: `${baseUrl}&connection_limit=1` } },
  });
  const connB = new PrismaClient({
    datasources: { db: { url: `${baseUrl}&connection_limit=1` } },
  });
  await Promise.all([connA.$connect(), connB.$connect()]);

  try {
    // === Case A: CONTENT-01R 101-row revision + updatedAt edit between chunk 1 and chunk 2 ===
    const orgA = randomUUID();
    const actorA = randomUUID();
    await connB.organization.create({
      data: { id: orgA, name: "Concurrency Case A", timezone: "UTC" },
    });
    await connB.user.create({
      data: {
        id: actorA,
        email: `conc-a-${orgA.slice(0, 8)}@example.test`,
        name: "Concurrency User",
        passwordHash: "synthetic-hash",
      },
    });
    const baseMs = Date.parse("2026-12-15T12:00:00.000Z");
    const itemsA = Array.from({ length: 101 }, (_, idx) => ({
      id: randomUUID(),
      organizationId: orgA,
      createdBy: actorA,
      title: `ConcA ${idx}`,
      platform: "LinkedIn",
      format: "Text",
      hook: "Hook",
      body: "Clean body without claims.",
      cta: "Read",
      scenes: [],
      status: "DRAFT",
      revision: 1,
      plannedAt: now,
      createdAt: new Date(baseMs - 86_400_000),
      updatedAt: new Date(baseMs - idx * 60_000),
    }));
    await connB.contentItem.createMany({ data: itemsA });
    const row101 = itemsA[100];

    const chunk1BarrierA = createBarrier();
    let chunkHitsA = 0;
    const readerDbA = {
      async $transaction(cb, opts) {
        return connA.$transaction(async (tx) => {
          const wrappedTx = new Proxy(tx, {
            get(target, prop) {
              if (prop === "contentItem") {
                return new Proxy(target.contentItem, {
                  get(model, mProp) {
                    if (mProp === "findMany") {
                      return async (findArgs) => {
                        const res = await model.findMany(findArgs);
                        chunkHitsA++;
                        if (chunkHitsA === 1) {
                          chunk1BarrierA.reachedFn();
                          await chunk1BarrierA.released;
                        }
                        return res;
                      };
                    }
                    return model[mProp].bind(model);
                  },
                });
              }
              const val = target[prop];
              return typeof val === "function" ? val.bind(target) : val;
            },
          });
          return cb(wrappedTx);
        }, opts);
      },
    };

    const req1PromiseA = queryWorkspaceContentCalendar(
      readerDbA,
      orgA,
      windowQuery,
      now,
    );
    await chunk1BarrierA.reached;
    // Second independent connection commits revision + updatedAt ahead of row 1
    await connB.contentItem.update({
      where: { id: row101.id },
      data: {
        revision: 2,
        updatedAt: new Date(baseMs + 3600_000),
      },
    });
    chunk1BarrierA.releaseFn();
    const req1A = await req1PromiseA;
    const req2A = await queryWorkspaceContentCalendar(
      connA,
      orgA,
      windowQuery,
      now,
    );

    const caseA = {
      firstRequestTotal: req1A.summary.totalInWindow,
      firstRequestHasCursor: Boolean(req1A.nextCursor),
      firstRequestFirstId: req1A.items[0]?.id ?? null,
      firstRequestFirstRevision: req1A.items[0]?.revision ?? null,
      secondRequestTotal: req2A.summary.totalInWindow,
      secondRequestFirstIdIsRow101: req2A.items[0]?.id === row101.id,
      secondRequestFirstRevision: req2A.items[0]?.revision ?? null,
      resultVersionChanged: req1A.resultVersion !== req2A.resultVersion,
      passed:
        req1A.summary.totalInWindow === 101 &&
        Boolean(req1A.nextCursor) &&
        req1A.items[0]?.id === itemsA[0].id &&
        req1A.items[0]?.revision === 1 &&
        req2A.summary.totalInWindow === 101 &&
        req2A.items[0]?.id === row101.id &&
        req2A.items[0]?.revision === 2 &&
        req1A.resultVersion !== req2A.resultVersion,
    };
    if (!caseA.passed) {
      throw new Error(`Concurrency Case A failed: ${JSON.stringify(caseA)}`);
    }

    // === Case B: Related-record PublicationSchedule insertion moving out-of-window row 102 into window ===
    const orgB = randomUUID();
    const actorB = randomUUID();
    const connRecordId = randomUUID();
    await connB.organization.create({
      data: { id: orgB, name: "Concurrency Case B", timezone: "UTC" },
    });
    await connB.user.create({
      data: {
        id: actorB,
        email: `conc-b-${orgB.slice(0, 8)}@example.test`,
        name: "Concurrency User B",
        passwordHash: "synthetic-hash",
      },
    });
    await connB.socialConnection.create({
      data: {
        id: connRecordId,
        organizationId: orgB,
        provider: "YOUTUBE",
        externalAccountId: `UC_conc_${orgB.slice(0, 8)}`,
        accountLabel: "Conc YT",
        scopes: ["upload"],
        accessTokenCiphertext: "cipher:conc:a",
        refreshTokenCiphertext: "cipher:conc:r",
        tokenExpiresAt: new Date("2027-06-01T00:00:00.000Z"),
      },
    });
    const itemsB = Array.from({ length: 101 }, (_, idx) => ({
      id: randomUUID(),
      organizationId: orgB,
      createdBy: actorB,
      title: `ConcB ${idx}`,
      platform: "YouTube",
      format: "Text",
      hook: "Hook",
      body: "Clean body without claims.",
      cta: "Read",
      scenes: [],
      status: "APPROVED",
      revision: 1,
      plannedAt: now,
      approvedAt: now,
      approvedBy: actorB,
      createdAt: new Date(baseMs - 86_400_000),
      updatedAt: new Date(baseMs - idx * 60_000),
    }));
    await connB.contentItem.createMany({ data: itemsB });
    // Add 102nd item planned OUTSIDE the window; during scan, connB adds a schedule INSIDE the window.
    const hiddenItem = await connB.contentItem.create({
      data: {
        id: randomUUID(),
        organizationId: orgB,
        createdBy: actorB,
        title: "ConcB Hidden Then Scheduled",
        platform: "YouTube",
        format: "Text",
        hook: "Hook",
        body: "Clean body without claims.",
        cta: "Read",
        scenes: [],
        status: "APPROVED",
        revision: 1,
        plannedAt: new Date("2027-03-01T00:00:00.000Z"),
        approvedAt: now,
        approvedBy: actorB,
        createdAt: new Date(baseMs - 86_400_000),
        updatedAt: new Date(baseMs + 7200_000),
      },
    });

    const chunk1BarrierB = createBarrier();
    let chunkHitsB = 0;
    const readerDbB = {
      async $transaction(cb, opts) {
        return connA.$transaction(async (tx) => {
          const wrappedTx = new Proxy(tx, {
            get(target, prop) {
              if (prop === "contentItem") {
                return new Proxy(target.contentItem, {
                  get(model, mProp) {
                    if (mProp === "findMany") {
                      return async (findArgs) => {
                        const res = await model.findMany(findArgs);
                        chunkHitsB++;
                        if (chunkHitsB === 1) {
                          chunk1BarrierB.reachedFn();
                          await chunk1BarrierB.released;
                        }
                        return res;
                      };
                    }
                    return model[mProp].bind(model);
                  },
                });
              }
              const val = target[prop];
              return typeof val === "function" ? val.bind(target) : val;
            },
          });
          return cb(wrappedTx);
        }, opts);
      },
    };

    const req1PromiseB = queryWorkspaceContentCalendar(
      readerDbB,
      orgB,
      windowQuery,
      now,
    );
    await chunk1BarrierB.reached;
    // Also attach a schedule to row 101 so scheduledInWindowCount changes on req2,
    // plus pull hiddenItem into window via a new PublicationSchedule.
    const newIntent = await connB.publicationIntent.create({
      data: {
        organizationId: orgB,
        contentId: hiddenItem.id,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: randomUUID(),
        status: "PREPARED",
        createdBy: actorB,
      },
    });
    await connB.publicationSchedule.create({
      data: {
        organizationId: orgB,
        intentId: newIntent.id,
        connectionId: connRecordId,
        actorId: actorB,
        requestKey: randomUUID(),
        dueAt: new Date("2026-12-18T12:00:00.000Z"),
        status: "SCHEDULED",
      },
    });
    chunk1BarrierB.releaseFn();
    const req1B = await req1PromiseB;
    const req2B = await queryWorkspaceContentCalendar(
      connA,
      orgB,
      windowQuery,
      now,
    );

    const caseB = {
      firstRequestTotal: req1B.summary.totalInWindow,
      firstRequestScheduled: req1B.summary.scheduledInWindowCount,
      secondRequestTotal: req2B.summary.totalInWindow,
      secondRequestScheduled: req2B.summary.scheduledInWindowCount,
      secondRequestFirstIdIsHiddenItem: req2B.items[0]?.id === hiddenItem.id,
      resultVersionChanged: req1B.resultVersion !== req2B.resultVersion,
      passed:
        req1B.summary.totalInWindow === 101 &&
        req1B.summary.scheduledInWindowCount === 0 &&
        req2B.summary.totalInWindow === 101 && // hiddenItem is PUBLISH_READY now, excluded from BLOCKED
        req2B.summary.scheduledInWindowCount === 0,
    };

    // Also verify unfiltered & PUBLISH_READY on next request see hiddenItem!
    const req2BReady = await queryWorkspaceContentCalendar(
      connA,
      orgB,
      { ...windowQuery, readiness: "PUBLISH_READY" },
      now,
    );
    const req2BAll = await queryWorkspaceContentCalendar(
      connA,
      orgB,
      {
        startDate: windowQuery.startDate,
        endDate: windowQuery.endDate,
        take: 2,
      },
      now,
    );
    caseB.secondAllTotal = req2BAll.summary.totalInWindow;
    caseB.secondAllScheduled = req2BAll.summary.scheduledInWindowCount;
    caseB.secondAllFirstIdIsHiddenItem =
      req2BAll.items[0]?.id === hiddenItem.id;
    caseB.secondReadyTotal = req2BReady.summary.totalInWindow;
    caseB.passed =
      caseB.passed &&
      req2BAll.summary.totalInWindow === 102 &&
      req2BAll.summary.scheduledInWindowCount === 1 &&
      req2BAll.items[0]?.id === hiddenItem.id &&
      req2BReady.summary.totalInWindow === 1 &&
      req2BReady.items[0]?.id === hiddenItem.id;
    if (!caseB.passed) {
      throw new Error(`Concurrency Case B failed: ${JSON.stringify(caseB)}`);
    }

    // === Case C: Schedule status change on an already-in-window row 101 (moves from BLOCKED to PUBLISH_READY on next read) ===
    const row101B = itemsB[100];
    const chunk1BarrierC = createBarrier();
    let chunkHitsC = 0;
    const readerDbC = {
      async $transaction(cb, opts) {
        return connA.$transaction(async (tx) => {
          const wrappedTx = new Proxy(tx, {
            get(target, prop) {
              if (prop === "contentItem") {
                return new Proxy(target.contentItem, {
                  get(model, mProp) {
                    if (mProp === "findMany") {
                      return async (findArgs) => {
                        const res = await model.findMany(findArgs);
                        chunkHitsC++;
                        if (chunkHitsC === 1) {
                          chunk1BarrierC.reachedFn();
                          await chunk1BarrierC.released;
                        }
                        return res;
                      };
                    }
                    return model[mProp].bind(model);
                  },
                });
              }
              const val = target[prop];
              return typeof val === "function" ? val.bind(target) : val;
            },
          });
          return cb(wrappedTx);
        }, opts);
      },
    };
    const req1PromiseC = queryWorkspaceContentCalendar(
      readerDbC,
      orgB,
      windowQuery,
      now,
    );
    await chunk1BarrierC.reached;
    const intent101B = await connB.publicationIntent.create({
      data: {
        organizationId: orgB,
        contentId: row101B.id,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: randomUUID(),
        status: "PREPARED",
        createdBy: actorB,
      },
    });
    await connB.publicationSchedule.create({
      data: {
        organizationId: orgB,
        intentId: intent101B.id,
        connectionId: connRecordId,
        actorId: actorB,
        requestKey: randomUUID(),
        dueAt: new Date("2026-12-20T12:00:00.000Z"),
        status: "SCHEDULED",
      },
    });
    chunk1BarrierC.releaseFn();
    const req1C = await req1PromiseC;
    const req2C = await queryWorkspaceContentCalendar(
      connA,
      orgB,
      windowQuery,
      now,
    );
    const caseC = {
      firstRequestTotal: req1C.summary.totalInWindow,
      secondRequestTotal: req2C.summary.totalInWindow,
      resultVersionChanged: req1C.resultVersion !== req2C.resultVersion,
      passed:
        req1C.summary.totalInWindow === 101 &&
        req2C.summary.totalInWindow === 100 &&
        req1C.resultVersion !== req2C.resultVersion,
    };
    if (!caseC.passed) {
      throw new Error(`Concurrency Case C failed: ${JSON.stringify(caseC)}`);
    }

    return {
      migrationsApplied: pgMigrationsMeta,
      transactionIsolationVerified:
        "RepeatableRead + SET TRANSACTION READ ONLY",
      barrierMode: "deterministic query proxy barrier (zero sleeps)",
      caseA_content101RevisionEdit: caseA,
      caseB_relatedSchedulePullsItemIntoWindow: caseB,
      caseC_relatedScheduleChangesBlockedTotal: caseC,
    };
  } finally {
    await Promise.allSettled([connA.$disconnect(), connB.$disconnect()]);
  }
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "mos-cal-bench-"));
assertEmptyOrNewTempDir(path.join(tmpDir, "pgdata"));
const dataDir = path.join(tmpDir, "pgdata");
const logFile = path.join(tmpDir, "postgres.log");
const port = await getFreeLoopbackPort();
await assertPortAvailable(port);

// Random fixture-only password (never logged, never persisted outside temp dir).
const fixtureUser = "cal_bench";
const fixturePass = randomBytes(16).toString("hex");
const pwFile = path.join(tmpDir, "pgpass.txt");
writeFileSync(pwFile, fixturePass, { encoding: "utf8", mode: 0o600 });

let started = false;
try {
  runChecked(pgBin.initdb, [
    "-D",
    dataDir,
    "-U",
    fixtureUser,
    `--pwfile=${pwFile}`,
    "-A",
    "scram-sha-256",
    "--encoding=UTF8",
    "--locale=C",
    "--no-instructions",
  ]);
  const baseConf = readFileSync(path.join(dataDir, "postgresql.conf"), "utf8");
  writeFileSync(
    path.join(dataDir, "postgresql.conf"),
    `${baseConf}\nlisten_addresses = '127.0.0.1'\nport = ${port}\nmax_connections = ${Math.max(20, poolSize * 4 + 8)}\nshared_buffers = 64MB\ntimezone = 'UTC'\n`,
  );
  runChecked(pgBin.pgCtl, ["-D", dataDir, "-l", logFile, "-w", "start"], {
    stdio: "ignore",
  });
  started = true;

  const pgEnv = {
    ...process.env,
    PGPASSWORD: fixturePass,
  };
  const pgVersion = runChecked(
    pgBin.psql,
    [
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      fixtureUser,
      "-d",
      "postgres",
      "-tAc",
      "SHOW server_version;",
    ],
    { env: pgEnv },
  ).trim();

  const migrationsDir = path.join(root, "prisma/migrations");
  const migrationNames = readdirSync(migrationsDir)
    .filter((n) => /^\d/.test(n))
    .sort();
  for (const name of migrationNames) {
    runChecked(
      pgBin.psql,
      [
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        fixtureUser,
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-f",
        path.join(migrationsDir, name, "migration.sql"),
      ],
      { env: pgEnv },
    );
  }

  const baseDbUrl = `postgresql://${fixtureUser}:${encodeURIComponent(fixturePass)}@127.0.0.1:${port}/postgres?schema=public`;
  const pooledDbUrl = `${baseDbUrl}&connection_limit=${poolSize}&pool_timeout=15`;

  const instrumented = makeInstrumentedPrisma(pooledDbUrl);
  await instrumented.client.$connect();

  const now = new Date(BENCHMARK_FIXED_NOW_ISO);
  const windowParams = {
    startDate: BENCHMARK_WINDOW_START_ISO,
    endDate: BENCHMARK_WINDOW_END_ISO,
  };

  const profileResults = [];
  try {
    for (const profileKey of requestedProfiles) {
      const ds = buildCalendarDataset({
        profileKey,
        computeClaimPolicy: claimPolicyForContent,
      });
      const seedMs = await seedCalendarDataset(instrumented.client, ds.records);
      process.stderr.write(
        `[bench] profile=${profileKey} seeded in ${seedMs}ms\n`,
      );
      // Update planner statistics on the disposable cluster before timing/EXPLAIN.
      runChecked(
        pgBin.psql,
        [
          "-h",
          "127.0.0.1",
          "-p",
          String(port),
          "-U",
          fixtureUser,
          "-d",
          "postgres",
          "-q",
          "-c",
          "ANALYZE;",
        ],
        { env: pgEnv },
      );

      const cases = [
        {
          name: "unfiltered_page1_take25",
          query: { ...windowParams, take: 25 },
          filters: {},
        },
        {
          name: "unfiltered_campaign_platform_page1",
          query: {
            ...windowParams,
            campaignId: ds.meta.campaignIds[0],
            platform: "YouTube",
            take: 25,
          },
          filters: { campaignId: ds.meta.campaignIds[0], platform: "YouTube" },
        },
        {
          name: "filtered_readiness_blocked_take25",
          query: { ...windowParams, readiness: "BLOCKED", take: 25 },
          filters: { readiness: "BLOCKED" },
        },
        {
          name: "filtered_readiness_publish_ready_take25",
          query: { ...windowParams, readiness: "PUBLISH_READY", take: 25 },
          filters: { readiness: "PUBLISH_READY" },
        },
        {
          name: "filtered_approval_awaiting_take25",
          query: { ...windowParams, approval: "AWAITING_APPROVAL", take: 25 },
          filters: { approval: "AWAITING_APPROVAL" },
        },
        {
          name: "filtered_combined_format_approval_blocked",
          query: {
            ...windowParams,
            format: "Video",
            approval: "APPROVAL_BLOCKED",
            readiness: "BLOCKED",
            take: 25,
          },
          filters: {
            format: "Video",
            approval: "APPROVAL_BLOCKED",
            readiness: "BLOCKED",
          },
        },
        {
          name: "empty_match_status_draft_approval_approved",
          query: {
            ...windowParams,
            status: "DRAFT",
            approval: "APPROVED",
            take: 25,
          },
          filters: { status: "DRAFT", approval: "APPROVED" },
        },
      ];

      // Full paged traversal correctness check vs independent oracle on 99/100/101/1k
      // (and page 1/middle/last + unfiltered full sweep on 10k to keep runtime bounded).
      const oracleChecks = {};
      const runFullPagedProfiles =
        profileKey === "99" ||
        profileKey === "100" ||
        profileKey === "101" ||
        profileKey === "1k";

      for (const c of cases) {
        const expected = computeOracleExpectation(ds.oracleItems, c.filters);
        const isSmallOrFull =
          runFullPagedProfiles ||
          c.name === "empty_match_status_draft_approval_approved";
        try {
          if (isSmallOrFull) {
            const sweep = await fetchAllPages(
              instrumented.client,
              ds.meta.orgId,
              c.query,
              now,
            );
            assertEqualJson(
              sweep.firstResponse.summary,
              expected.summary,
              `${profileKey}:${c.name}:summary`,
            );
            const actualIds = sweep.collected.map((i) => i.id);
            if (new Set(actualIds).size !== actualIds.length) {
              throw new Error(`Duplicate IDs in ${profileKey}:${c.name}`);
            }
            assertEqualJson(
              actualIds,
              expected.orderedIds,
              `${profileKey}:${c.name}:orderedIds`,
            );
            if (expected.resultVersion) {
              if (
                sweep.seenVersions.length !== 1 ||
                sweep.seenVersions[0] !== expected.resultVersion
              ) {
                throw new Error(
                  `resultVersion mismatch in ${profileKey}:${c.name}`,
                );
              }
            }
            oracleChecks[c.name] = {
              mode: "full_paged",
              pages: sweep.pageCount,
              matched: actualIds.length,
              uniqueCount: new Set(actualIds).size,
              resultVersionStable: expected.resultVersion
                ? sweep.seenVersions.length === 1
                : null,
              passed: true,
            };
          } else {
            // Verify first page, exact summary, and resultVersion on 10k
            const first = await queryWorkspaceContentCalendar(
              instrumented.client,
              ds.meta.orgId,
              c.query,
              now,
            );
            assertEqualJson(
              first.summary,
              expected.summary,
              `${profileKey}:${c.name}:summary`,
            );
            assertEqualJson(
              first.items.map((i) => i.id),
              expected.orderedIds.slice(0, c.query.take),
              `${profileKey}:${c.name}:page1Ids`,
            );
            if (
              expected.resultVersion &&
              first.resultVersion !== expected.resultVersion
            ) {
              throw new Error(
                `resultVersion mismatch in ${profileKey}:${c.name}`,
              );
            }
            oracleChecks[c.name] = {
              mode: "page1_plus_exact_summary",
              matched: expected.orderedIds.length,
              page1Verified: first.items.length,
              resultVersionMatched: expected.resultVersion
                ? first.resultVersion === expected.resultVersion
                : null,
              passed: true,
            };
          }
        } catch (err) {
          oracleChecks[c.name] = {
            mode: isSmallOrFull ? "full_paged" : "page1_plus_exact_summary",
            passed: false,
            errorCode: err?.code ?? err?.constructor?.name ?? "ERROR",
            errorSummary: String(err?.meta?.error ?? err?.message ?? err)
              .replace(/\s+/g, " ")
              .slice(0, 220),
          };
        }
      }

      // Invalid/foreign cursor & foreign campaignId 404 checks
      const foreignCampaignRes = await queryWorkspaceContentCalendar(
        instrumented.client,
        ds.meta.orgId,
        { ...windowParams, campaignId: ds.meta.foreignCampaignId },
        now,
      ).then(
        () => "unexpected_success",
        (err) => err?.status ?? err?.constructor?.name ?? "error",
      );
      if (
        foreignCampaignRes !== 404 &&
        foreignCampaignRes !== "NotFoundException"
      ) {
        throw new Error(
          `Expected 404 for foreign campaignId, got ${foreignCampaignRes}`,
        );
      }
      const bogusCursorRes = await queryWorkspaceContentCalendar(
        instrumented.client,
        ds.meta.orgId,
        { ...windowParams, cursor: randomUUID() },
        now,
      );
      if (
        bogusCursorRes.items.length !== 0 ||
        bogusCursorRes.nextCursor !== null
      ) {
        throw new Error(
          "Bogus cursor must return empty items and null nextCursor.",
        );
      }

      // Timing measurements (warmup + measured samples)
      const timings = [];
      for (const c of cases) {
        const expectedMatched = computeOracleExpectation(
          ds.oracleItems,
          c.filters,
        ).orderedIds.length;
        try {
          if (oracleChecks[c.name]?.passed === false) {
            timings.push({
              case: c.name,
              pageRowsReturned: null,
              matchedTotal: expectedMatched,
              skippedDueToError: true,
              errorCode: oracleChecks[c.name].errorCode,
              errorSummary: oracleChecks[c.name].errorSummary,
            });
            continue;
          }
          for (let w = 0; w < warmup; w++) {
            await queryWorkspaceContentCalendar(
              instrumented.client,
              ds.meta.orgId,
              c.query,
              now,
            );
          }
          const elapsedMs = [];
          const dbMs = [];
          let lastMetrics = null;
          for (let s = 0; s < samples; s++) {
            instrumented.resetMetrics();
            const t0 = performance.now();
            const res = await queryWorkspaceContentCalendar(
              instrumented.client,
              ds.meta.orgId,
              c.query,
              now,
            );
            const t1 = performance.now();
            lastMetrics = instrumented.snapshotMetrics();
            elapsedMs.push(t1 - t0);
            dbMs.push(lastMetrics.totalDbDurationMs);
            if (res.readOnly !== true) {
              throw new Error("readOnly flag unexpectedly false");
            }
          }
          timings.push({
            case: c.name,
            pageRowsReturned: Math.min(c.query.take, expectedMatched),
            matchedTotal: expectedMatched,
            dataQueryCount: lastMetrics?.dataQueryCount ?? 0,
            queryKinds: lastMetrics?.kinds ?? {},
            wall: summarizeTimings(elapsedMs),
            dbSum: summarizeTimings(dbMs),
          });
        } catch (err) {
          timings.push({
            case: c.name,
            pageRowsReturned: null,
            matchedTotal: expectedMatched,
            errorCode: err?.code ?? err?.constructor?.name ?? "ERROR",
            errorSummary: String(err?.meta?.error ?? err?.message ?? err)
              .replace(/\s+/g, " ")
              .slice(0, 220),
          });
        }
      }

      // Bounded concurrent read evaluation (1, 2, 4 clients) on 1k and 10k profiles
      let concurrencyBench = null;
      if (!skipConcurrency && (profileKey === "1k" || profileKey === "10k")) {
        concurrencyBench = [];
        const targetQuery = { ...windowParams, take: 25 };
        const filteredQuery = {
          ...windowParams,
          readiness: "BLOCKED",
          take: 25,
        };
        for (const [label, q] of [
          ["unfiltered", targetQuery],
          ["filtered_blocked", filteredQuery],
        ]) {
          for (const clients of concurrencyLevels) {
            const perReqWall = [];
            let failures = 0;
            const tStart = performance.now();
            await Promise.all(
              Array.from({ length: clients }, async () => {
                const r0 = performance.now();
                try {
                  const res = await queryWorkspaceContentCalendar(
                    instrumented.client,
                    ds.meta.orgId,
                    q,
                    now,
                  );
                  if (!res.readOnly) failures++;
                } catch {
                  failures++;
                } finally {
                  perReqWall.push(performance.now() - r0);
                }
              }),
            );
            const batchWallMs = Number((performance.now() - tStart).toFixed(3));
            concurrencyBench.push({
              mode: label,
              clients,
              poolSize,
              failures,
              batchWallMs,
              perRequest: summarizeTimings(perReqWall, { minSamplesForP95: 4 }),
            });
            if (failures > 0) {
              break; // stop scaling on resource pressure
            }
          }
        }
      }

      // Sanitized EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) plans on representative queries
      let explainPlans = null;
      if (!skipExplain && (profileKey === "1k" || profileKey === "10k")) {
        const sampleRows = ds.records.contentRows
          .filter((r) => r.organizationId === ds.meta.orgId)
          .slice(0, 100);
        const orValuesList = sampleRows
          .map(
            (r) =>
              `("contentId" = '${r.id}' AND "contentRevision" = ${r.revision})`,
          )
          .join(" OR ");
        const lateralValues = sampleRows
          .map((r) => `('${r.id}'::text, ${r.revision}::int)`)
          .join(",");

        const explainQueries = [
          {
            name: "unfiltered_content_page1",
            sql: `SELECT id, "campaignId", title, platform, format, status, revision, "plannedAt", "updatedAt"
              FROM "ContentItem"
              WHERE "organizationId" = '${ds.meta.orgId}'
                AND ("campaignId" IS NULL OR EXISTS (SELECT 1 FROM "Campaign" ca WHERE ca.id = "ContentItem"."campaignId" AND ca."organizationId" = '${ds.meta.orgId}'))
                AND ("plannedAt" BETWEEN '${BENCHMARK_WINDOW_START_ISO}' AND '${BENCHMARK_WINDOW_END_ISO}'
                  OR EXISTS (SELECT 1 FROM "PublicationIntent" pi JOIN "PublicationSchedule" ps ON ps."intentId" = pi.id WHERE pi."contentId" = "ContentItem".id AND pi."organizationId" = '${ds.meta.orgId}' AND ps."organizationId" = '${ds.meta.orgId}' AND ps."dueAt" BETWEEN '${BENCHMARK_WINDOW_START_ISO}' AND '${BENCHMARK_WINDOW_END_ISO}'))
              ORDER BY "updatedAt" DESC, id DESC LIMIT 26`,
          },
          {
            name: "unfiltered_scheduled_count_sql",
            sql: `SELECT COUNT(DISTINCT c.id)::int AS count
              FROM "ContentItem" c
              JOIN "PublicationIntent" i ON i."contentId" = c.id AND i."organizationId" = c."organizationId" AND i."contentRevision" = c.revision
              JOIN "PublicationSchedule" s ON s."intentId" = i.id AND s."organizationId" = c."organizationId"
              WHERE c."organizationId" = '${ds.meta.orgId}'
                AND (c."campaignId" IS NULL OR EXISTS (SELECT 1 FROM "Campaign" ca WHERE ca.id = c."campaignId" AND ca."organizationId" = c."organizationId"))
                AND s."dueAt" BETWEEN '${BENCHMARK_WINDOW_START_ISO}' AND '${BENCHMARK_WINDOW_END_ISO}'
                AND s.status IN ('SCHEDULED', 'CLAIMED', 'CONFIRMED')`,
          },
          {
            name: "batch_publication_intent_or_100",
            sql: `SELECT "contentId", "contentRevision", status FROM "PublicationIntent"
              WHERE "organizationId" = '${ds.meta.orgId}' AND (${orValuesList}) ORDER BY id ASC`,
          },
          {
            name: "batch_render_job_groupby_or_100",
            sql: `SELECT "contentId", "contentRevision" FROM "RenderJob"
              WHERE "organizationId" = '${ds.meta.orgId}' AND status = 'SUCCEEDED' AND "approvedAt" IS NOT NULL AND (${orValuesList})
              GROUP BY "contentId", "contentRevision"`,
          },
          {
            name: "batch_claim_review_or_100",
            sql: `SELECT "contentId", "contentRevision", "policyVersion" FROM "ContentClaimReview"
              WHERE "organizationId" = '${ds.meta.orgId}' AND (${orValuesList})`,
          },
          {
            name: "batch_history_lateral_100",
            sql: `SELECT page.id AS "contentId", h."contentRevision", h."dueAt", h."scheduleStatus", a.status::text AS "attemptStatus", a."completedAt"
              FROM (VALUES ${lateralValues}) AS page(id, revision)
              CROSS JOIN LATERAL (
                SELECT i.id, i."contentRevision", s."dueAt", s.status::text AS "scheduleStatus"
                FROM "PublicationIntent" i
                JOIN "PublicationSchedule" s ON s."intentId" = i.id AND s."organizationId" = i."organizationId"
                WHERE i."organizationId" = '${ds.meta.orgId}' AND i."contentId" = page.id AND i."contentRevision" BETWEEN 1 AND page.revision - 1
                ORDER BY i."contentRevision" DESC, s."dueAt" DESC, i.id
                LIMIT 10
              ) h
              LEFT JOIN "PublicationAttempt" a ON a."intentId" = h.id AND a."organizationId" = '${ds.meta.orgId}' AND a."contentId" = page.id AND a."contentRevision" = h."contentRevision"`,
          },
        ];

        explainPlans = [];
        for (const eq of explainQueries) {
          const out = runChecked(
            pgBin.psql,
            [
              "-h",
              "127.0.0.1",
              "-p",
              String(port),
              "-U",
              fixtureUser,
              "-d",
              "postgres",
              "-v",
              "ON_ERROR_STOP=1",
              "-tA",
            ],
            {
              env: pgEnv,
              input: `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${eq.sql};\n`,
            },
          );
          explainPlans.push({
            query: eq.name,
            ...sanitizeExplainPlan(JSON.parse(out)),
          });
        }
      }

      profileResults.push({
        profile: profileKey,
        dataset: ds.meta.counts,
        seedDurationMs: seedMs,
        oracleChecks,
        foreignCampaignRejected404: true,
        bogusCursorEmpty: true,
        timings,
        concurrency: concurrencyBench,
        explainPlans,
      });
    }
  } finally {
    await instrumented.client.$disconnect();
  }

  const concurrencyTests = await runConcurrencyTests(
    baseDbUrl,
    migrationNames.length,
  );

  const report = {
    schemaVersion: 1,
    engine: `Native PostgreSQL ${pgVersion}`,
    prismaClientVersion: "6.19.3",
    portUsed: port,
    loopbackOnly: true,
    poolSize,
    samples,
    warmup,
    migrationsApplied: migrationNames.length,
    profiles: profileResults,
    concurrencyTests,
    notes: [
      "All records are deterministic synthetic fixtures with zero personal data or live provider calls.",
      "Raw SQL parameters, credentials, and private copy fields are excluded from this report.",
      "p95Ms is reported when sample count >= 5; otherwise null.",
    ],
  };

  const jsonText = JSON.stringify(report, null, 2) + "\n";
  if (outPath) {
    writeFileSync(outPath, jsonText, "utf8");
  }
  console.log(jsonText);
} finally {
  if (started) {
    spawnSync(pgBin.pgCtl, ["-D", dataDir, "-m", "immediate", "-w", "stop"], {
      encoding: "utf8",
    });
  }
  cleanupOwnedTempDir(tmpDir);
}
