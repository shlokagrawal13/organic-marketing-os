// Reproducible native PostgreSQL query-plan benchmark for Workspace Search (SEARCH-01J..M).
// Creates a fresh disposable cluster on a free loopback port (never port 5432 or any
// populated/external database), seeds skewed synthetic multi-tenant rows across all 5
// search sources, measures warm-up + repeated EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
// latencies (min/median/p95/max), checks CTE materialization & inlined-query variants,
// verifies PostgreSQL immutability for candidate GIN expressions, measures index size and
// write overhead inside the disposable DB only, proves ordered-result parity, runs bounded
// concurrent reads (1/4/8 workers), and deletes the temporary cluster on exit.
//
// Zero migrations, zero schema changes, zero production DDL.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const outJsonArgIdx = process.argv.indexOf("--out");
const outJsonPath =
  outJsonArgIdx !== -1 && process.argv[outJsonArgIdx + 1]
    ? path.resolve(root, process.argv[outJsonArgIdx + 1])
    : null;

const { workspaceSearchQuery, workspaceSearchSql } = await import(
  pathToFileURL(path.join(root, "dist/apps/api/src/search-query.js")).href
);

function findPgBin() {
  const candidates = [
    process.env.PG_BIN_DIR,
    "C:\\Program Files\\PostgreSQL\\17\\bin",
    "C:\\Program Files\\PostgreSQL\\16\\bin",
    "C:\\Program Files\\PostgreSQL\\15\\bin",
    "/usr/lib/postgresql/17/bin",
    "/usr/lib/postgresql/16/bin",
    "/usr/lib/postgresql/15/bin",
  ].filter(Boolean);
  const ext = process.platform === "win32" ? ".exe" : "";
  for (const dir of candidates) {
    if (
      existsSync(path.join(dir, `initdb${ext}`)) &&
      existsSync(path.join(dir, `pg_ctl${ext}`)) &&
      existsSync(path.join(dir, `psql${ext}`))
    ) {
      return {
        dir,
        initdb: path.join(dir, `initdb${ext}`),
        pgCtl: path.join(dir, `pg_ctl${ext}`),
        psql: path.join(dir, `psql${ext}`),
      };
    }
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else if (port === 5432 || port === 0)
          reject(new Error(`Refusing unsafe port ${port}`));
        else resolve(port);
      });
    });
    server.on("error", reject);
  });
}

function runChecked(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(
      `Command failed (${res.status}): ${path.basename(cmd)} ${args.join(" ")}\n${res.stderr || res.stdout}`,
    );
  }
  return res.stdout;
}

function runPsqlAsync(pgBin, port, sqlText) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      pgBin.psql,
      [
        "-X",
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "bench",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-tA",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`psql exited ${code}: ${stderr || stdout}`));
    });
    child.stdin.end(sqlText);
  });
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  if (value instanceof Date) return `'${value.toISOString()}'::timestamptz`;
  return `'${String(value).replaceAll("'", "''")}'`;
}

function inlinePrismaSql(queryObj) {
  return queryObj.strings.reduce((acc, part, idx) => {
    if (idx === 0) return part;
    return `${acc}${sqlLiteral(queryObj.values[idx - 1])}${part}`;
  }, "");
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Number(sorted[idx].toFixed(3));
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(3)),
    medianMs: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

function summarizePlan(planObj) {
  const nodeTypes = new Set();
  const indexesUsed = new Set();
  const seqScanTables = new Set();
  const walk = (node) => {
    if (!node) return;
    if (node["Node Type"]) {
      nodeTypes.add(node["Node Type"]);
      if (node["Node Type"] === "Seq Scan" && node["Relation Name"]) {
        seqScanTables.add(node["Relation Name"]);
      }
    }
    if (node["Index Name"]) indexesUsed.add(node["Index Name"]);
    for (const child of node["Plans"] || []) walk(child);
  };
  walk(planObj.Plan);
  return {
    planningTimeMs: Number(planObj["Planning Time"].toFixed(3)),
    executionTimeMs: Number(planObj["Execution Time"].toFixed(3)),
    sharedHitBlocks: planObj.Plan?.["Shared Hit Blocks"] ?? 0,
    sharedReadBlocks: planObj.Plan?.["Shared Read Blocks"] ?? 0,
    nodeTypes: [...nodeTypes].sort(),
    indexesUsed: [...indexesUsed].sort(),
    seqScanTables: [...seqScanTables].sort(),
  };
}

// Builds CTE NOT MATERIALIZED and inline plainto_tsquery variants from the
// exact production SQL string without changing any predicate or projection.
function buildVariants(baseSql, qLiteral) {
  const notMaterialized = baseSql.replace(
    "WITH needle AS (SELECT plainto_tsquery('simple',",
    "WITH needle AS NOT MATERIALIZED (SELECT plainto_tsquery('simple',",
  );
  const inlineNeedle = baseSql
    .replace(
      /WITH needle AS \(SELECT plainto_tsquery\('simple', (?:'(?:''|[^'])*')\)\s+AS query\),\s*/s,
      "WITH ",
    )
    .replaceAll('FROM "ContentItem", needle', 'FROM "ContentItem"')
    .replaceAll('FROM "Campaign", needle', 'FROM "Campaign"')
    .replaceAll('FROM "Asset", needle', 'FROM "Asset"')
    .replaceAll('FROM "PublicationIntent", needle', 'FROM "PublicationIntent"')
    .replaceAll('FROM "ResearchRecord", needle', 'FROM "ResearchRecord"')
    .replaceAll("needle.query", `plainto_tsquery('simple', ${qLiteral})`);
  return {
    current: baseSql,
    not_materialized: notMaterialized,
    inline_tsquery: inlineNeedle,
  };
}

function buildSeedSql(ids) {
  const lines = [];
  const { heavyId, mediumId, smallId, foreignId, userId, foreignUserId } = ids;
  lines.push("BEGIN;");
  lines.push(
    `INSERT INTO "Organization" (id, name, timezone) VALUES ` +
      `('${heavyId}', 'Bench Heavy Tenant', 'UTC'),` +
      `('${mediumId}', 'Bench Medium Tenant', 'UTC'),` +
      `('${smallId}', 'Bench Small Tenant', 'UTC'),` +
      `('${foreignId}', 'Bench Foreign Tenant', 'UTC');`,
  );
  lines.push(
    `INSERT INTO "User" (id, email, name, "passwordHash") VALUES ` +
      `('${userId}', 'bench-owner@example.test', 'Bench Owner', 'synthetic-hash'),` +
      `('${foreignUserId}', 'bench-foreign@example.test', 'Bench Foreign', 'synthetic-hash');`,
  );

  // Skewed synthetic distribution: heavy tenant accounts for ~80% of rows.
  const specs = [
    {
      org: heavyId,
      user: userId,
      label: "heavy",
      content: 4000,
      campaign: 1200,
      asset: 1800,
      pub: 1200,
      research: 1200,
    },
    {
      org: mediumId,
      user: userId,
      label: "medium",
      content: 500,
      campaign: 150,
      asset: 200,
      pub: 150,
      research: 150,
    },
    {
      org: smallId,
      user: userId,
      label: "small",
      content: 40,
      campaign: 12,
      asset: 15,
      pub: 12,
      research: 12,
    },
    {
      org: foreignId,
      user: foreignUserId,
      label: "foreign",
      content: 500,
      campaign: 150,
      asset: 200,
      pub: 150,
      research: 150,
    },
  ];

  const baseMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const tiedTs = new Date(Date.UTC(2026, 0, 15, 0, 0, 0)).toISOString();
  const ts = (i) => new Date(baseMs + i * 900_000).toISOString();
  const counts = {};

  for (const s of specs) {
    let firstContentId = null;
    for (let i = 0; i < s.content; i++) {
      const id = randomUUID();
      if (!firstContentId) firstContentId = id;
      const status =
        i % 10 === 0
          ? "ARCHIVED"
          : i % 3 === 0
            ? "APPROVED"
            : i % 5 === 0
              ? "REVIEW"
              : "DRAFT";
      const isRare = s.label === "heavy" && i < 4;
      const isForeignOnly = s.label === "foreign" && i % 5 === 0;
      const isTie = s.label === "heavy" && i >= 100 && i < 160;
      const words = isForeignOnly
        ? "harbor launch vaultonly"
        : isRare
          ? "rarebeacon signal"
          : isTie
            ? "tiepulse launch"
            : i % 2 === 0
              ? "harbor launch"
              : "routine cadence";
      const t = isTie ? tiedTs : ts(i);
      lines.push(
        `INSERT INTO "ContentItem" (id, "organizationId", "createdBy", title, body, hook, platform, format, status, "createdAt", "updatedAt") VALUES (` +
          `'${id}','${s.org}','${s.user}','${words} ${s.label} content ${i}','body ${words} ${s.label} ${i}','hook ${i}','YouTube','Short','${status}','${t}','${t}');`,
      );
    }
    for (let i = 0; i < s.campaign; i++) {
      const isRare = s.label === "heavy" && i < 2;
      const words = isRare
        ? "rarebeacon signal"
        : s.label === "foreign" && i % 5 === 0
          ? "harbor launch vaultonly"
          : i % 2 === 0
            ? "harbor launch"
            : "seasonal plan";
      lines.push(
        `INSERT INTO "Campaign" (id, "organizationId", name, goal, audience, description, "createdAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${words} ${s.label} campaign ${i}','goal ${words}','creators','desc ${i}','${ts(i)}');`,
      );
    }
    for (let i = 0; i < s.asset; i++) {
      const kind = i % 3 === 0 ? "VIDEO" : i % 3 === 1 ? "IMAGE" : "AUDIO";
      const archivedAt = i % 10 === 0 ? `'${ts(i)}'` : "NULL";
      const isRare = s.label === "heavy" && i < 2;
      const nameToken = isRare
        ? "rarebeacon"
        : i % 2 === 0
          ? "harbor"
          : "studio";
      const tags =
        s.label === "foreign"
          ? `ARRAY['${nameToken}','launch','vaultonly']`
          : isRare
            ? `ARRAY['rarebeacon','signal']`
            : `ARRAY['${nameToken}','launch']`;
      lines.push(
        `INSERT INTO "Asset" (id, "organizationId", "createdBy", name, kind, "mimeType", bytes, sha256, "objectKey", tags, "archivedAt", "createdAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${s.user}','${nameToken} ${s.label} asset ${i}','${kind}','application/octet-stream',1024,'${randomUUID()}','${s.label}/${i}',${tags},${archivedAt},'${ts(i)}');`,
      );
    }
    for (let i = 0; i < s.pub; i++) {
      const status =
        i % 3 === 0 ? "PREPARED" : i % 3 === 1 ? "INVALIDATED" : "CANCELED";
      const isRare = s.label === "heavy" && i < 2;
      const words = isRare
        ? "rarebeacon signal"
        : s.label === "foreign" && i % 5 === 0
          ? "harbor launch vaultonly"
          : i % 2 === 0
            ? "harbor launch"
            : "archived memo";
      const snapshot = JSON.stringify({
        title: `${words} ${s.label} prep ${i}`,
        body: `frozen ${words}`,
        hook: `h${i}`,
      }).replaceAll("'", "''");
      lines.push(
        `INSERT INTO "PublicationIntent" (id, "organizationId", "contentId", "createdBy", "contentRevision", platform, status, snapshot, "requestKey", "requestHash", "createdAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${firstContentId}','${s.user}',1,'YouTube','${status}','${snapshot}'::jsonb,'rk-${s.label}-${i}','rh-${s.label}-${i}','${ts(i)}');`,
      );
    }
    for (let i = 0; i < s.research; i++) {
      const review =
        i % 3 === 0 ? "ACCEPTED" : i % 3 === 1 ? "UNREVIEWED" : "REJECTED";
      const isRare = s.label === "heavy" && i < 2;
      const words = isRare
        ? "rarebeacon signal"
        : s.label === "foreign" && i % 5 === 0
          ? "harbor launch vaultonly"
          : i % 2 === 0
            ? "harbor launch"
            : "topic sweep";
      const reviewedAt = review === "UNREVIEWED" ? "NULL" : `'${ts(i)}'`;
      const reviewedBy = review === "UNREVIEWED" ? "NULL" : `'${s.user}'`;
      const reviewNote =
        review === "UNREVIEWED" ? "NULL" : "'synthetic review'";
      lines.push(
        `INSERT INTO "ResearchRecord" (id, "organizationId", "createdBy", title, summary, category, "temporalScope", provenance, "reviewStatus", "reviewedAt", "reviewedBy", "reviewNote", "authorizedSource", market, language, "createdAt", "updatedAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${s.user}','${words} ${s.label} research ${i}','summary ${words} ${i}','INDUSTRY','CURRENT','MANUAL','${review}',${reviewedAt},${reviewedBy},${reviewNote},TRUE,'IN','en','${ts(i)}','${ts(i)}');`,
      );
    }
    counts[s.label] = {
      content: s.content,
      campaign: s.campaign,
      asset: s.asset,
      publicationIntent: s.pub,
      researchRecord: s.research,
      tenantTotal: s.content + s.campaign + s.asset + s.pub + s.research,
    };
  }
  lines.push("COMMIT;");
  lines.push("ANALYZE;");
  return { sql: lines.join("\n"), counts };
}

function buildWriteBatchSql(orgId, userId, contentId, prefix, count) {
  const lines = ["BEGIN;"];
  const nowIso = new Date(Date.UTC(2026, 5, 1, 12, 0, 0)).toISOString();
  for (let i = 0; i < count; i++) {
    lines.push(
      `INSERT INTO "Campaign" (id, "organizationId", name, goal, audience, description, "createdAt") VALUES ('${randomUUID()}','${orgId}','${prefix} camp ${i}','goal text','audience','desc','${nowIso}');`,
    );
    lines.push(
      `INSERT INTO "Asset" (id, "organizationId", "createdBy", name, kind, "mimeType", bytes, sha256, "objectKey", tags, "createdAt") VALUES ('${randomUUID()}','${orgId}','${userId}','${prefix} asset ${i}','IMAGE','image/png',512,'${randomUUID()}','${prefix}/${i}',ARRAY['${prefix}','write'],'${nowIso}');`,
    );
    lines.push(
      `INSERT INTO "PublicationIntent" (id, "organizationId", "contentId", "createdBy", "contentRevision", platform, status, snapshot, "requestKey", "requestHash", "createdAt") VALUES ('${randomUUID()}','${orgId}','${contentId}','${userId}',1,'YouTube','PREPARED','{"title":"${prefix} prep ${i}","body":"write test","hook":"h"}'::jsonb,'wk-${prefix}-${i}','wh-${prefix}-${i}','${nowIso}');`,
    );
    lines.push(
      `INSERT INTO "ResearchRecord" (id, "organizationId", "createdBy", title, summary, category, "temporalScope", provenance, "reviewStatus", "authorizedSource", market, language, "createdAt", "updatedAt") VALUES ('${randomUUID()}','${orgId}','${userId}','${prefix} res ${i}','write summary','INDUSTRY','CURRENT','MANUAL','UNREVIEWED',TRUE,'IN','en','${nowIso}','${nowIso}');`,
    );
  }
  lines.push("COMMIT;");
  return lines.join("\n");
}

const pgBin = findPgBin();
if (!pgBin) {
  console.log(
    JSON.stringify(
      {
        engine: "unavailable",
        reason: "No local native PostgreSQL binaries found.",
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "mos-search-plans-"));
const dataDir = path.join(tmpDir, "pgdata");
const logFile = path.join(tmpDir, "postgres.log");
const port = await getFreePort();
let started = false;

try {
  runChecked(pgBin.initdb, [
    "-D",
    dataDir,
    "-U",
    "bench",
    "-A",
    "trust",
    "--encoding=UTF8",
    "--locale=C",
    "--no-instructions",
  ]);
  writeFileSync(
    path.join(dataDir, "postgresql.conf"),
    `${readFileSync(path.join(dataDir, "postgresql.conf"), "utf8")}\nlisten_addresses = '127.0.0.1'\nport = ${port}\nmax_connections = 24\nshared_buffers = 64MB\ntimezone = 'UTC'\n`,
  );
  runChecked(pgBin.pgCtl, ["-D", dataDir, "-l", logFile, "-w", "start"], {
    stdio: "ignore",
  });
  started = true;

  const pgVersion = runChecked(pgBin.psql, [
    "-X",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "bench",
    "-d",
    "postgres",
    "-tAc",
    "SHOW server_version;",
  ]).trim();

  const migrationsDir = path.join(root, "prisma/migrations");
  const migrationNames = readdirSync(migrationsDir)
    .filter((n) => /^\d/.test(n))
    .sort();
  for (const name of migrationNames) {
    runChecked(pgBin.psql, [
      "-X",
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      "bench",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-f",
      path.join(migrationsDir, name, "migration.sql"),
    ]);
  }

  const ids = {
    heavyId: randomUUID(),
    mediumId: randomUUID(),
    smallId: randomUUID(),
    foreignId: randomUUID(),
    userId: randomUUID(),
    foreignUserId: randomUUID(),
  };
  const { sql: seedSql, counts } = buildSeedSql(ids);
  const seedFile = path.join(tmpDir, "seed.sql");
  writeFileSync(seedFile, seedSql, "utf8");
  runChecked(pgBin.psql, [
    "-X",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "bench",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-q",
    "-f",
    seedFile,
  ]);

  const sampleContentId = runChecked(pgBin.psql, [
    "-X",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "bench",
    "-d",
    "postgres",
    "-tAc",
    `SELECT id FROM "ContentItem" WHERE "organizationId" = '${ids.heavyId}' LIMIT 1;`,
  ]).trim();

  const cases = [
    {
      name: "heavy_all_common_page1",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "heavy_all_common_newest_offset_1000",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "all",
        sort: "newest",
        take: 20,
        skip: 1000,
      },
    },
    {
      name: "heavy_all_rare_term",
      org: ids.heavyId,
      params: {
        q: "rarebeacon",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "heavy_all_empty_zero_match",
      org: ids.heavyId,
      params: {
        q: "zzznomatchtoken",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "heavy_all_archived_included",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "all",
        includeArchived: "true",
        sort: "newest",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "heavy_content_tie_order",
      org: ids.heavyId,
      params: {
        q: "tiepulse",
        kind: "content",
        sort: "newest",
        take: 50,
        skip: 0,
      },
    },
    {
      name: "heavy_content_status_date",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "content",
        status: "APPROVED",
        from: "2026-01-01",
        to: "2026-02-01",
        sort: "newest",
      },
    },
    {
      name: "heavy_campaign_oldest_offset_400",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "campaign",
        sort: "oldest",
        take: 20,
        skip: 400,
      },
    },
    {
      name: "heavy_asset_video_rare",
      org: ids.heavyId,
      params: {
        q: "rarebeacon",
        kind: "asset",
        assetKind: "VIDEO",
        sort: "relevance",
      },
    },
    {
      name: "heavy_publication_prepared_newest",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "publication",
        status: "PREPARED",
        sort: "newest",
      },
    },
    {
      name: "heavy_research_accepted_date_newest",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
        kind: "research",
        status: "ACCEPTED",
        from: "2026-01-01",
        to: "2026-02-01",
        sort: "newest",
      },
    },
    {
      name: "small_all_common_page1",
      org: ids.smallId,
      params: {
        q: "harbor launch",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "small_all_rare_term",
      org: ids.smallId,
      params: {
        q: "rarebeacon",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "isolation_foreign_only_term",
      org: ids.heavyId,
      params: {
        q: "vaultonly",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
  ];

  const REPEATS = 5;
  function psqlExec(sql) {
    return runChecked(pgBin.psql, [
      "-X",
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      "bench",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tAc",
      sql,
    ]);
  }

  function runSuite(phaseLabel) {
    // Read fixture ownership outside the timed queries. Titles are not ownership evidence.
    const owners = new Map(
      JSON.parse(
        psqlExec(`
      SELECT json_agg(json_build_array(kind || ':' || id, "organizationId")) FROM (
        SELECT 'content' AS kind, id, "organizationId" FROM "ContentItem"
        UNION ALL SELECT 'asset', id, "organizationId" FROM "Asset"
        UNION ALL SELECT 'publication', id, "organizationId" FROM "PublicationIntent"
        UNION ALL SELECT 'campaign', id, "organizationId" FROM "Campaign"
        UNION ALL SELECT 'research', id, "organizationId" FROM "ResearchRecord"
      ) AS fixture
    `),
      ),
    );
    const out = [];
    for (const c of cases) {
      const parsed = workspaceSearchQuery.parse(c.params);
      const baseSql = inlinePrismaSql(workspaceSearchSql(c.org, parsed));
      const variants = buildVariants(baseSql, sqlLiteral(parsed.q));
      const variantResults = {};
      let baselineOrderedIds = null;

      for (const [variantName, querySql] of Object.entries(variants)) {
        // 1 warm-up execution
        psqlExec(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${querySql}`);
        const execMs = [];
        const planMs = [];
        let lastSummary = null;
        for (let i = 0; i < REPEATS; i++) {
          const raw = psqlExec(
            `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${querySql}`,
          );
          const plan = JSON.parse(raw)[0];
          lastSummary = summarizePlan(plan);
          execMs.push(lastSummary.executionTimeMs);
          planMs.push(lastSummary.planningTimeMs);
        }
        const rowsRaw = psqlExec(
          `SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT kind, id, title, summary, status, archived, "updatedAt" FROM (${querySql}) AS r) AS t;`,
        ).trim();
        const rows = JSON.parse(rowsRaw);
        const foreignLeak = rows.some(
          (r) => owners.get(r.kind + ":" + r.id) !== c.org,
        );
        if (
          foreignLeak ||
          (c.name === "isolation_foreign_only_term" && rows.length !== 0)
        ) {
          throw new Error(
            "Tenant isolation failed for " + c.name + " / " + variantName,
          );
        }
        const signature = JSON.stringify(rows);
        if (baselineOrderedIds === null) baselineOrderedIds = signature;
        const parityWithCurrent = signature === baselineOrderedIds;

        variantResults[variantName] = {
          rowsReturned: rows.length,
          foreignLeak,
          parityWithCurrent,
          execution: stats(execMs),
          planningMedianMs: percentile(planMs, 50),
          sharedHitBlocks: lastSummary.sharedHitBlocks,
          sharedReadBlocks: lastSummary.sharedReadBlocks,
          nodeTypes: lastSummary.nodeTypes,
          indexesUsed: lastSummary.indexesUsed,
          seqScanTables: lastSummary.seqScanTables,
          orderedSignature: signature,
        };
      }

      out.push({
        phase: phaseLabel,
        case: c.name,
        params: c.params,
        variants: variantResults,
      });
    }
    return out;
  }

  // K: Inspect immutability of actual PostgreSQL functions used in search expressions
  const volatilityChecks = JSON.parse(
    psqlExec(`
      SELECT json_agg(row_to_json(t)) FROM (
        SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.provolatile
        FROM pg_proc p
        WHERE (p.proname = 'array_to_string' AND pg_get_function_identity_arguments(p.oid) = 'anyarray, text')
           OR (p.proname = 'to_tsvector' AND pg_get_function_identity_arguments(p.oid) = 'regconfig, text')
           OR (p.proname = 'array_to_tsvector' AND pg_get_function_identity_arguments(p.oid) = 'text[]')
        ORDER BY p.proname, args
      ) t;
    `).trim(),
  );

  const baselineWriteFile = path.join(tmpDir, "write-before.sql");
  writeFileSync(
    baselineWriteFile,
    buildWriteBatchSql(ids.heavyId, ids.userId, sampleContentId, "basew", 100),
    "utf8",
  );
  const w0Start = performance.now();
  runChecked(pgBin.psql, [
    "-X",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "bench",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-q",
    "-f",
    baselineWriteFile,
  ]);
  const writeBeforeMs = Number((performance.now() - w0Start).toFixed(3));
  psqlExec("ANALYZE;");

  // Baseline suite (J)
  const baseline = runSuite("baseline_no_extra_indexes");

  // Disposable candidate GIN index checks (K) — never persisted outside this temp cluster
  const candidateDdls = [
    {
      name: "Campaign_search_gin_candidate",
      table: "Campaign",
      sql: `CREATE INDEX "Campaign_search_gin_candidate" ON "Campaign" USING GIN (to_tsvector('simple', name || ' ' || goal || ' ' || audience || ' ' || description));`,
    },
    {
      name: "Asset_exact_expr_probe",
      table: "Asset",
      sql: `CREATE INDEX "Asset_exact_expr_probe" ON "Asset" USING GIN (to_tsvector('simple', name || ' ' || array_to_string(tags, ' ')));`,
    },
    {
      name: "Asset_name_gin_candidate",
      table: "Asset",
      sql: `CREATE INDEX "Asset_name_gin_candidate" ON "Asset" USING GIN (to_tsvector('simple', name));`,
    },
    {
      name: "PublicationIntent_search_gin_candidate",
      table: "PublicationIntent",
      sql: `CREATE INDEX "PublicationIntent_search_gin_candidate" ON "PublicationIntent" USING GIN (to_tsvector('simple', coalesce(snapshot->>'title', '') || ' ' || coalesce(snapshot->>'body', '') || ' ' || coalesce(snapshot->>'hook', '') || ' ' || platform));`,
    },
    {
      name: "ResearchRecord_search_gin_candidate",
      table: "ResearchRecord",
      sql: `CREATE INDEX "ResearchRecord_search_gin_candidate" ON "ResearchRecord" USING GIN (to_tsvector('simple', title || ' ' || summary || ' ' || coalesce("sourceLabel", '') || ' ' || market || ' ' || language));`,
    },
  ];

  const indexResults = [];
  for (const ddl of candidateDdls) {
    const start = performance.now();
    const res = spawnSync(
      pgBin.psql,
      [
        "-X",
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-U",
        "bench",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        ddl.sql,
      ],
      { encoding: "utf8" },
    );
    const buildMs = Number((performance.now() - start).toFixed(3));
    if (res.status !== 0) {
      indexResults.push({
        name: ddl.name,
        table: ddl.table,
        created: false,
        error: (res.stderr || res.stdout).trim().split("\n")[0],
      });
    } else {
      const sizeBytes = Number(
        psqlExec(`SELECT pg_relation_size('"${ddl.name}"');`).trim(),
      );
      indexResults.push({
        name: ddl.name,
        table: ddl.table,
        created: true,
        buildMs,
        sizeBytes,
      });
    }
  }
  psqlExec("ANALYZE;");

  const tableSizes = JSON.parse(
    psqlExec(`
      SELECT json_agg(row_to_json(t)) FROM (
        SELECT relname AS table_name,
               pg_relation_size(relid) AS heap_bytes,
               pg_indexes_size(relid) AS indexes_bytes
        FROM pg_stat_user_tables
        WHERE relname IN ('ContentItem','Campaign','Asset','PublicationIntent','ResearchRecord')
        ORDER BY relname
      ) t;
    `).trim(),
  );

  const afterWriteFile = path.join(tmpDir, "write-after.sql");
  writeFileSync(
    afterWriteFile,
    buildWriteBatchSql(ids.heavyId, ids.userId, sampleContentId, "idxw", 100),
    "utf8",
  );
  const w1Start = performance.now();
  runChecked(pgBin.psql, [
    "-X",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "bench",
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-q",
    "-f",
    afterWriteFile,
  ]);
  const writeAfterMs = Number((performance.now() - w1Start).toFixed(3));
  psqlExec("ANALYZE;");

  const indexed = runSuite("with_disposable_gin_candidates");

  // L: Compare baseline vs indexed ordered signatures (only exact parity counts;
  // note write-batch rows use prefixes basew/idxw that do not match benchmark terms).
  const crossPhaseParity = baseline.map((bRow, i) => {
    const iRow = indexed[i];
    const baseSig = bRow.variants.current.orderedSignature;
    const idxSig = iRow.variants.current.orderedSignature;
    return {
      case: bRow.case,
      currentMatchesIndexed: baseSig === idxSig,
      allVariantsMatchCurrentBaseline:
        bRow.variants.not_materialized.parityWithCurrent &&
        bRow.variants.inline_tsquery.parityWithCurrent &&
        iRow.variants.current.parityWithCurrent &&
        iRow.variants.not_materialized.parityWithCurrent &&
        iRow.variants.inline_tsquery.parityWithCurrent,
      foreignLeakAny: [bRow, iRow].some((row) =>
        Object.values(row.variants).some((v) => v.foreignLeak),
      ),
    };
  });

  // Strip bulky signature strings before serializing evidence
  for (const row of [...baseline, ...indexed]) {
    for (const v of Object.values(row.variants)) {
      delete v.orderedSignature;
    }
  }

  // M: Bounded concurrent reads (1, 4, 8 workers) over owned loopback cluster
  const concurrentMix = [
    cases[0], // heavy all common
    cases[2], // heavy all rare
    cases[6], // heavy content filter
    cases[11], // small all common
    cases[13], // isolation foreign-only
  ].map((c) => {
    const parsed = workspaceSearchQuery.parse(c.params);
    return {
      name: c.name,
      sql: inlinePrismaSql(workspaceSearchSql(c.org, parsed)),
    };
  });

  const concurrencyResults = [];
  for (const workers of [1, 4, 8]) {
    const opsPerWorker = 4;
    const latencies = [];
    let errors = 0;
    const t0 = performance.now();
    await Promise.all(
      Array.from({ length: workers }, async (_, w) => {
        for (let k = 0; k < opsPerWorker; k++) {
          const item = concurrentMix[(w + k) % concurrentMix.length];
          const opStart = performance.now();
          try {
            await runPsqlAsync(
              pgBin,
              port,
              `SELECT count(*) FROM (${item.sql}) AS r;\n`,
            );
            latencies.push(performance.now() - opStart);
          } catch {
            errors += 1;
          }
        }
      }),
    );
    const totalMs = Number((performance.now() - t0).toFixed(3));
    const totalOps = workers * opsPerWorker;
    concurrencyResults.push({
      workers,
      totalOps,
      errors,
      totalMs,
      approxOpsPerSec: Number(((totalOps / totalMs) * 1000).toFixed(2)),
      latency: stats(latencies),
    });
  }

  const report = {
    engine: `Native PostgreSQL ${pgVersion}`,
    portUsed: port,
    migrationsApplied: migrationNames.length,
    repeatsPerVariant: REPEATS,
    warmupPerVariant: 1,
    dataset: counts,
    totalSeededRows: Object.values(counts).reduce(
      (sum, c) => sum + c.tenantTotal,
      0,
    ),
    volatilityChecks,
    writeOverhead400RowsBatch: {
      beforeExtraIndexesMs: writeBeforeMs,
      afterCandidateIndexesMs: writeAfterMs,
      deltaMs: Number((writeAfterMs - writeBeforeMs).toFixed(3)),
    },
    tableSizesAfterCandidateIndexes: tableSizes,
    candidateIndexes: indexResults,
    baseline,
    indexed,
    crossPhaseParity,
    concurrency: concurrencyResults,
  };

  if (
    crossPhaseParity.some(
      (row) =>
        !row.currentMatchesIndexed ||
        !row.allVariantsMatchCurrentBaseline ||
        row.foreignLeakAny,
    ) ||
    concurrencyResults.some((row) => row.errors !== 0)
  ) {
    throw new Error(
      "Search result parity or concurrent read verification failed",
    );
  }
  const jsonText = JSON.stringify(report, null, 2);
  if (outJsonPath) {
    writeFileSync(outJsonPath, jsonText, "utf8");
  }
  console.log(jsonText);
} finally {
  if (started) {
    runChecked(pgBin.pgCtl, ["-D", dataDir, "-m", "fast", "-w", "stop"], {
      encoding: "utf8",
    });
  }
  rmSync(tmpDir, { recursive: true, force: true });
}
