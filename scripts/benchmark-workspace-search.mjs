// Reproducible, bounded workspace-search query-plan benchmark.
// Starts a brand-new disposable PostgreSQL cluster on a free loopback port
// (never connects to port 5432 or any populated/external service), seeds skewed
// synthetic multi-tenant rows across all 5 search sources, runs EXPLAIN
// (ANALYZE, BUFFERS, FORMAT JSON) over single-domain and combined queries, and
// shuts down and removes the temporary data directory on exit.
import { spawnSync } from "node:child_process";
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

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return String(value);
  if (value instanceof Date) {
    return `'${value.toISOString()}'::timestamptz`;
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function inlinePrismaSql(queryObj) {
  return queryObj.strings.reduce((acc, part, idx) => {
    if (idx === 0) return part;
    return `${acc}${sqlLiteral(queryObj.values[idx - 1])}${part}`;
  }, "");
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

  // Skewed distribution across 4 tenants to test index selectivity & tenant skew.
  const specs = [
    {
      org: heavyId,
      user: userId,
      label: "heavy",
      content: 2500,
      campaign: 900,
      asset: 1200,
      pub: 900,
      research: 900,
      term: "harbor launch",
    },
    {
      org: mediumId,
      user: userId,
      label: "medium",
      content: 400,
      campaign: 150,
      asset: 200,
      pub: 150,
      research: 150,
      term: "harbor launch",
    },
    {
      org: smallId,
      user: userId,
      label: "small",
      content: 30,
      campaign: 12,
      asset: 15,
      pub: 12,
      research: 12,
      term: "harbor launch",
    },
    {
      org: foreignId,
      user: foreignUserId,
      label: "foreign",
      content: 400,
      campaign: 150,
      asset: 150,
      pub: 150,
      research: 150,
      term: "harbor launch vaultonly",
    },
  ];

  const baseMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const ts = (i) => new Date(baseMs + i * 1800_000).toISOString();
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
      const words = i % 2 === 0 ? s.term : "routine cadence";
      const t = ts(i);
      lines.push(
        `INSERT INTO "ContentItem" (id, "organizationId", "createdBy", title, body, hook, platform, format, status, "createdAt", "updatedAt") VALUES (` +
          `'${id}','${s.org}','${s.user}','${words} ${s.label} content ${i}','body ${words} ${s.label} ${i}','hook ${i}','YouTube','Short','${status}','${t}','${t}');`,
      );
    }
    for (let i = 0; i < s.campaign; i++) {
      const words = i % 2 === 0 ? s.term : "seasonal plan";
      lines.push(
        `INSERT INTO "Campaign" (id, "organizationId", name, goal, audience, description, "createdAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${words} ${s.label} campaign ${i}','goal ${words}','creators','desc ${i}','${ts(i)}');`,
      );
    }
    for (let i = 0; i < s.asset; i++) {
      const kind = i % 3 === 0 ? "VIDEO" : i % 3 === 1 ? "IMAGE" : "AUDIO";
      const archivedAt = i % 10 === 0 ? `'${ts(i)}'` : "NULL";
      const tag = i % 2 === 0 ? "harbor" : "studio";
      const extraTag = s.label === "foreign" ? ",'vaultonly'" : "";
      lines.push(
        `INSERT INTO "Asset" (id, "organizationId", "createdBy", name, kind, "mimeType", bytes, sha256, "objectKey", tags, "archivedAt", "createdAt") VALUES (` +
          `'${randomUUID()}','${s.org}','${s.user}','${tag} ${s.label} asset ${i}','${kind}','application/octet-stream',1024,'${randomUUID()}','${s.label}/${i}',ARRAY['${tag}','launch'${extraTag}],${archivedAt},'${ts(i)}');`,
      );
    }
    for (let i = 0; i < s.pub; i++) {
      const status =
        i % 3 === 0 ? "PREPARED" : i % 3 === 1 ? "INVALIDATED" : "CANCELED";
      const words = i % 2 === 0 ? s.term : "archived memo";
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
      const words = i % 2 === 0 ? s.term : "topic sweep";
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

const pgBin = findPgBin();
if (!pgBin) {
  console.log(
    JSON.stringify(
      {
        engine: "unavailable",
        reason: "No local native PostgreSQL binaries found",
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "mos-search-bench-"));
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
  // Bind strictly to loopback on the dynamically allocated free port.
  writeFileSync(
    path.join(dataDir, "postgresql.conf"),
    `${readFileSync(path.join(dataDir, "postgresql.conf"), "utf8")}\nlisten_addresses = '127.0.0.1'\nport = ${port}\nmax_connections = 20\nshared_buffers = 64MB\ntimezone = 'UTC'\n`,
  );
  runChecked(pgBin.pgCtl, ["-D", dataDir, "-l", logFile, "-w", "start"], {
    stdio: "ignore",
  });
  started = true;

  const pgVersion = runChecked(pgBin.psql, [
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

  const cases = [
    {
      name: "heavy_all_relevance_page1",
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
      name: "heavy_all_newest_offset_1000",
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
      name: "medium_all_relevance_page1",
      org: ids.mediumId,
      params: {
        q: "harbor launch",
        kind: "all",
        sort: "relevance",
        take: 20,
        skip: 0,
      },
    },
    {
      name: "small_all_relevance_page1",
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
      name: "heavy_content_status_date_newest",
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
      name: "heavy_asset_video_relevance",
      org: ids.heavyId,
      params: {
        q: "harbor launch",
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
      name: "isolation_foreign_only_term",
      org: ids.heavyId,
      params: { q: "vaultonly", kind: "all", sort: "relevance" },
    },
  ];

  const results = [];
  for (const c of cases) {
    const parsed = workspaceSearchQuery.parse(c.params);
    const pgQuery = inlinePrismaSql(workspaceSearchSql(c.org, parsed));
    const explainRaw = runChecked(pgBin.psql, [
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      "bench",
      "-d",
      "postgres",
      "-tAc",
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${pgQuery}`,
    ]);
    const explainJson = JSON.parse(explainRaw)[0];
    const rowCheckRaw = runChecked(pgBin.psql, [
      "-h",
      "127.0.0.1",
      "-p",
      String(port),
      "-U",
      "bench",
      "-d",
      "postgres",
      "-tAc",
      `SELECT count(*), coalesce(bool_or(title LIKE '%foreign%'), false) FROM (${pgQuery}) AS r;`,
    ]).trim();
    const [countStr, leakStr] = rowCheckRaw.split("|");
    results.push({
      case: c.name,
      rowsReturned: Number(countStr),
      foreignLeak: leakStr === "t",
      ...summarizePlan(explainJson),
    });
  }

  console.log(
    JSON.stringify(
      {
        engine: `Native PostgreSQL ${pgVersion}`,
        portUsed: port,
        migrationsApplied: migrationNames.length,
        dataset: counts,
        totalRows: Object.values(counts).reduce(
          (sum, c) => sum + c.tenantTotal,
          0,
        ),
        results,
      },
      null,
      2,
    ),
  );
} finally {
  if (started) {
    spawnSync(pgBin.pgCtl, ["-D", dataDir, "-m", "immediate", "-w", "stop"], {
      encoding: "utf8",
    });
  }
  rmSync(tmpDir, { recursive: true, force: true });
}
