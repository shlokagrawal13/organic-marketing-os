import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Guarded helper utilities for scripts/benchmark-content-calendar.mjs.
 * Strictly refuses externally supplied DB URLs, populated directories,
 * port 5432, and occupied ports so benchmarks only ever touch disposable,
 * run-owned clusters on loopback.
 */

export const BENCHMARK_PROFILES = Object.freeze({
  99: { tenantRows: 99, foreignRows: 25, label: "99" },
  100: { tenantRows: 100, foreignRows: 25, label: "100" },
  101: { tenantRows: 101, foreignRows: 30, label: "101" },
  "1k": { tenantRows: 1000, foreignRows: 200, label: "1k" },
  "10k": { tenantRows: 10000, foreignRows: 1000, label: "10k" },
});

export const BENCHMARK_FIXED_NOW_ISO = "2026-12-15T12:00:00.000Z";
export const BENCHMARK_WINDOW_START_ISO = "2026-12-01T00:00:00.000Z";
export const BENCHMARK_WINDOW_END_ISO = "2026-12-31T23:59:59.999Z";

const FORBIDDEN_URL_ENV_KEYS = [
  "DATABASE_URL",
  "DIRECT_URL",
  "SHADOW_DATABASE_URL",
  "PGHOST",
  "PGPORT",
  "PGUSER",
  "PGPASSWORD",
  "PGDATABASE",
  "PGSERVICE",
];

/**
 * Refuses any user-supplied database connection string or PG* environment
 * variables unless explicitly cleared by the caller.
 */
export function assertNoExternalDatabaseConfig(argv = [], env = {}) {
  for (const arg of argv) {
    if (
      arg === "--database-url" ||
      arg.startsWith("--database-url=") ||
      arg === "--url" ||
      arg.startsWith("--url=") ||
      arg === "--dsn" ||
      arg.startsWith("--dsn=") ||
      /postgres(?:ql)?:\/\//i.test(arg)
    ) {
      throw new Error(
        "Refusing supplied database URL argument. This benchmark only creates its own disposable cluster.",
      );
    }
  }
  const present = FORBIDDEN_URL_ENV_KEYS.filter(
    (key) => typeof env[key] === "string" && env[key].trim().length > 0,
  );
  if (present.length > 0) {
    throw new Error(
      `Refusing to run with database environment variable(s) set: ${present.join(", ")}. Unset them so the benchmark uses only its owned disposable cluster.`,
    );
  }
}

/**
 * Refuses any existing non-empty directory or non-directory path.
 */
export function assertEmptyOrNewTempDir(dirPath) {
  if (!dirPath || typeof dirPath !== "string") {
    throw new Error("Temporary cluster directory path is required.");
  }
  const resolved = path.resolve(dirPath);
  if (!existsSync(resolved)) return resolved;
  const st = statSync(resolved);
  if (!st.isDirectory()) {
    throw new Error(`Refusing non-directory path: ${resolved}`);
  }
  const entries = readdirSync(resolved);
  if (entries.length > 0) {
    throw new Error(
      `Refusing populated directory (${entries.length} entries): ${resolved}`,
    );
  }
  return resolved;
}

/**
 * Verifies a port is non-privileged, not 5432, and currently unbound on 127.0.0.1.
 */
export function assertPortAvailable(port, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    if (host !== "127.0.0.1") {
      reject(new Error(`Refusing non-loopback host: ${host}`));
      return;
    }
    if (!Number.isInteger(port) || port <= 1024 || port > 65535) {
      reject(new Error(`Refusing unsafe port: ${port}`));
      return;
    }
    if (port === 5432) {
      reject(new Error("Refusing default PostgreSQL port 5432."));
      return;
    }
    const server = net.createServer();
    server.once("error", (err) => {
      reject(
        new Error(
          `Refusing occupied port ${host}:${port} (${err?.code || "ERROR"}).`,
        ),
      );
    });
    server.listen(port, host, () => {
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

export function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else if (!port || port === 5432 || port <= 1024) {
          reject(new Error(`Refusing allocated port ${port}`));
        } else {
          resolve(port);
        }
      });
    });
  });
}

/**
 * Removes only a directory known to be created by this run inside tempRoot.
 */
export function cleanupOwnedTempDir(ownedDir, tempRoot = os.tmpdir()) {
  if (!ownedDir) return false;
  const resolvedOwned = path.resolve(ownedDir);
  const resolvedRoot = path.resolve(tempRoot);
  const rel = path.relative(resolvedRoot, resolvedOwned);
  if (
    !rel ||
    rel.startsWith("..") ||
    path.isAbsolute(rel) ||
    !path.basename(resolvedOwned).startsWith("mos-cal-bench-")
  ) {
    throw new Error(
      `Refusing to remove directory outside owned benchmark prefix: ${resolvedOwned}`,
    );
  }
  if (!existsSync(resolvedOwned)) return false;
  rmSync(resolvedOwned, { recursive: true, force: true });
  return true;
}

export function findNativePgBin(env = process.env) {
  const candidates = [
    env.PG_BIN_DIR,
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

/**
 * Deterministic UUIDv4-formatted identifier derived from SHA-256(seedKey).
 * Zero randomness and zero real personal identifiers.
 */
export function deterministicUuid(seedKey) {
  const hex = createHash("sha256").update(seedKey).digest("hex");
  const p1 = hex.slice(0, 8);
  const p2 = hex.slice(8, 12);
  const p3 = `4${hex.slice(13, 16)}`;
  const variantNibble = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const p4 = `${variantNibble}${hex.slice(17, 20)}`;
  const p5 = hex.slice(20, 32);
  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

export function computePercentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Number(sorted[idx].toFixed(3));
}

export function summarizeTimings(values, { minSamplesForP95 = 5 } = {}) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    minMs: sorted.length ? Number(sorted[0].toFixed(3)) : null,
    medianMs: computePercentile(sorted, 50),
    p95Ms:
      sorted.length >= minSamplesForP95 ? computePercentile(sorted, 95) : null,
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(3)) : null,
  };
}

/**
 * Strips any raw parameter values, SQL text, filter values, or copy payloads
 * from PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) output.
 */
export function sanitizeExplainPlan(planWrapper) {
  const rootPlan = Array.isArray(planWrapper) ? planWrapper[0] : planWrapper;
  const nodeTypes = new Set();
  const indexesUsed = new Set();
  const seqScanTables = new Set();
  const relationScans = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const nodeType =
      typeof node["Node Type"] === "string" ? node["Node Type"] : null;
    if (nodeType) {
      nodeTypes.add(nodeType);
      if (
        nodeType === "Seq Scan" &&
        typeof node["Relation Name"] === "string"
      ) {
        seqScanTables.add(node["Relation Name"]);
      }
      if (typeof node["Relation Name"] === "string") {
        relationScans.push({
          nodeType,
          relation: node["Relation Name"],
          index:
            typeof node["Index Name"] === "string" ? node["Index Name"] : null,
          actualRows:
            typeof node["Actual Rows"] === "number"
              ? node["Actual Rows"]
              : null,
          actualLoops:
            typeof node["Actual Loops"] === "number"
              ? node["Actual Loops"]
              : null,
          rowsRemovedByFilter:
            typeof node["Rows Removed by Filter"] === "number"
              ? node["Rows Removed by Filter"]
              : null,
        });
      }
    }
    if (typeof node["Index Name"] === "string") {
      indexesUsed.add(node["Index Name"]);
    }
    if (Array.isArray(node.Plans)) {
      for (const child of node.Plans) walk(child);
    }
  };
  walk(rootPlan?.Plan);
  return {
    planningTimeMs:
      typeof rootPlan?.["Planning Time"] === "number"
        ? Number(rootPlan["Planning Time"].toFixed(3))
        : null,
    executionTimeMs:
      typeof rootPlan?.["Execution Time"] === "number"
        ? Number(rootPlan["Execution Time"].toFixed(3))
        : null,
    sharedHitBlocks: rootPlan?.Plan?.["Shared Hit Blocks"] ?? 0,
    sharedReadBlocks: rootPlan?.Plan?.["Shared Read Blocks"] ?? 0,
    nodeTypes: [...nodeTypes].sort(),
    indexesUsed: [...indexesUsed].sort(),
    seqScanTables: [...seqScanTables].sort(),
    relationScans,
  };
}

const VALID_SCENE = Object.freeze({
  id: "scene-1",
  purpose: "Hook",
  duration: 5,
  voiceover: "Calm educational walkthrough without exaggerated promises.",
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
});

const PLATFORMS = [
  "YouTube",
  "LinkedIn",
  "Instagram",
  "X",
  "Facebook",
  "Telegram",
  "Pinterest",
  "TikTok",
];
const FORMATS = ["Text", "Image", "Carousel", "Video"];

/**
 * Generates deterministic multi-tenant synthetic calendar dataset descriptors
 * plus raw database row records and an independent expected oracle.
 *
 * Intentionally covers:
 * - Tied updatedAt clusters crossing page and 100-row scan chunk boundaries
 * - Multiple campaigns + unassigned items + 1 foreign-campaign corrupted link
 * - Items with plannedAt=null matched only via PublicationSchedule.dueAt
 * - Exact window edge timestamps (start-1ms, start, end, end+1ms)
 * - Sparse/dense claims (none, valid review, expired review, missing review)
 * - Current & historical revisions (including >10 prior schedules, rev 0, future rev)
 * - Approved renders (multiple on same revision, stale rev, foreign org, unapproved, failed)
 * - Duplicate active schedules & mismatched attempt revisions
 * - Unrelated second tenant with similar titles/timestamps
 */
export function buildCalendarDataset({
  profileKey,
  nowIso = BENCHMARK_FIXED_NOW_ISO,
  windowStartIso = BENCHMARK_WINDOW_START_ISO,
  windowEndIso = BENCHMARK_WINDOW_END_ISO,
  computeClaimPolicy,
}) {
  const profile = BENCHMARK_PROFILES[profileKey];
  if (!profile) {
    throw new Error(`Unknown benchmark profile: ${profileKey}`);
  }
  const nowMs = Date.parse(nowIso);
  const startMs = Date.parse(windowStartIso);
  const endMs = Date.parse(windowEndIso);
  const tag = `cal-${profile.label}`;

  const orgId = deterministicUuid(`${tag}:org:alpha`);
  const foreignOrgId = deterministicUuid(`${tag}:org:beta`);
  const actorId = deterministicUuid(`${tag}:user:alpha`);
  const foreignActorId = deterministicUuid(`${tag}:user:beta`);
  const campaignIds = [
    deterministicUuid(`${tag}:campaign:0`),
    deterministicUuid(`${tag}:campaign:1`),
    deterministicUuid(`${tag}:campaign:2`),
  ];
  const foreignCampaignId = deterministicUuid(`${tag}:campaign:foreign`);
  const connId = deterministicUuid(`${tag}:conn:alpha:0`);
  const conn2Id = deterministicUuid(`${tag}:conn:alpha:1`);
  const foreignConnId = deterministicUuid(`${tag}:conn:beta:0`);

  const baseUpdatedMs = Date.parse("2026-12-14T18:00:00.000Z");

  const contentRows = [];
  const claimReviewRows = [];
  const renderJobRows = [];
  const intentRows = [];
  const scheduleRows = [];
  const attemptRows = [];
  const oracleItems = [];

  const cleanBody =
    "Step-by-step walkthrough covering ordinary workflow setup.";
  const claimBody = "Trusted by 50% more teams during quarterly planning.";
  const cleanHook = "SYNTHETIC_HOOK_MUST_NOT_LEAK";

  // Precompute claim policy only once per distinct template shape for speed
  // (10k rows otherwise re-hashes identical copy 10k times).
  const policyCache = new Map();
  const getClaimPolicy = (sample) => {
    const key = `${sample.platform}|${sample.format}|${sample.body}|${sample.scenes.length}`;
    if (!policyCache.has(key)) {
      policyCache.set(key, computeClaimPolicy(sample));
    }
    return policyCache.get(key);
  };

  for (let i = 0; i < profile.tenantRows; i++) {
    const id = deterministicUuid(`${tag}:alpha:item:${i}`);
    const platform = PLATFORMS[i % PLATFORMS.length];
    const format = FORMATS[i % FORMATS.length];
    // Deterministic campaign mix: ~1/4 unassigned, rest across 3 campaigns.
    const campaignSlot = i % 4;
    const campaignId =
      campaignSlot === 0 ? null : campaignIds[campaignSlot - 1];

    // Clusters of tied updatedAt timestamps, including across index 99/100 chunk edge
    // and page boundaries.
    const tieBucket =
      i >= 95 && i <= 104
        ? 95
        : i >= 20 && i <= 29
          ? 20
          : Math.floor(i / 3) * 3;
    const updatedAt = new Date(baseUpdatedMs - tieBucket * 60_000);
    const createdAt = new Date(updatedAt.getTime() - 3600_000);

    // Status distribution: DRAFT (45%), REVIEW (20%), APPROVED (25%), ARCHIVED (10%)
    const mod20 = i % 20;
    const status =
      mod20 < 9
        ? "DRAFT"
        : mod20 < 13
          ? "REVIEW"
          : mod20 < 18
            ? "APPROVED"
            : "ARCHIVED";

    // Window & edge coverage
    let plannedAt = new Date(
      startMs + ((i * 7 + 3) % 29) * 86_400_000 + 3600_000,
    );
    let inWindowByScheduleOnly = false;
    if (i === 0) {
      plannedAt = new Date(startMs); // exact inclusive start edge
    } else if (i === 1) {
      plannedAt = new Date(endMs); // exact inclusive end edge
    } else if (i % 17 === 0) {
      plannedAt = null;
      inWindowByScheduleOnly = true;
    }

    // Claims & structural check variation
    const hasClaim = i % 7 === 0;
    const structuralFail = format === "Video" && i % 12 === 3;
    const scenes = format === "Video" && !structuralFail ? [VALID_SCENE] : [];
    const body = hasClaim ? claimBody : cleanBody;
    const title = `Synthetic ${profile.label} Item ${String(i).padStart(5, "0")}`;
    const revision = i === 5 ? 14 : i % 11 === 0 ? 3 : i % 5 === 0 ? 2 : 1;

    const row = {
      id,
      organizationId: orgId,
      campaignId,
      title,
      platform,
      format,
      hook: cleanHook,
      body,
      cta: "Read more.",
      scenes,
      status,
      revision,
      plannedAt,
      approvedAt: status === "APPROVED" ? new Date(nowMs - 86_400_000) : null,
      approvedBy: status === "APPROVED" ? actorId : null,
      createdBy: actorId,
      createdAt,
      updatedAt,
    };
    contentRows.push(row);

    const policy = getClaimPolicy({
      title,
      platform,
      format,
      hook: cleanHook,
      body,
      cta: "Read more.",
      scenes,
    });
    const detectedClaimCount = policy.claims.length;
    let hasClaimReviewRow = false;
    let claimReviewComplete = detectedClaimCount === 0;

    if (detectedClaimCount > 0) {
      const claimMode = i % 3; // 0: missing, 1: valid complete, 2: expired
      if (claimMode === 1 || claimMode === 2) {
        hasClaimReviewRow = true;
        const checkedAt =
          claimMode === 1
            ? new Date(nowMs - 2 * 86_400_000).toISOString()
            : "2024-01-01T00:00:00.000Z";
        claimReviewComplete = claimMode === 1;
        claimReviewRows.push({
          id: deterministicUuid(`${tag}:alpha:claim:${i}`),
          organizationId: orgId,
          contentId: id,
          contentRevision: revision,
          policyVersion: policy.policyVersion,
          claimSetFingerprint: policy.claimSetFingerprint,
          resolutions: policy.claims.map((claim) => ({
            claimId: claim.id,
            disposition: "EVIDENCE",
            sourceUrl: "https://example.org/synthetic-study",
            sourceLabel: "Synthetic Benchmark Source",
            checkedAt,
            acknowledged: true,
          })),
          reviewedBy: actorId,
          reviewedAt: new Date(checkedAt),
        });
      }
    }

    // Approved renders (multiple on revision for item 0, stale rev on item 1, foreign/unapproved/failed noise)
    let hasApprovedRenderForRevision = false;
    if (i === 0) {
      hasApprovedRenderForRevision = true;
      for (let r = 0; r < 5; r++) {
        renderJobRows.push({
          id: deterministicUuid(`${tag}:alpha:render:${i}:${r}`),
          organizationId: orgId,
          actorId,
          contentId: id,
          contentRevision: revision,
          requestKey: `rk-r-${i}-${r}`,
          requestHash: `rh-r-${i}-${r}`,
          snapshot: {},
          options: {},
          totalScenes: 1,
          status: "SUCCEEDED",
          approvedAt: new Date(nowMs - 3600_000),
          approvedBy: actorId,
        });
      }
    } else if (i % 9 === 0) {
      hasApprovedRenderForRevision = true;
      renderJobRows.push({
        id: deterministicUuid(`${tag}:alpha:render:${i}:cur`),
        organizationId: orgId,
        actorId,
        contentId: id,
        contentRevision: revision,
        requestKey: `rk-r-${i}-cur`,
        requestHash: `rh-r-${i}-cur`,
        snapshot: {},
        options: {},
        totalScenes: 1,
        status: "SUCCEEDED",
        approvedAt: new Date(nowMs - 3600_000),
        approvedBy: actorId,
      });
    } else if (i % 9 === 1 && revision > 1) {
      // Stale approved render must NOT count for current revision
      renderJobRows.push({
        id: deterministicUuid(`${tag}:alpha:render:${i}:stale`),
        organizationId: orgId,
        actorId,
        contentId: id,
        contentRevision: revision - 1,
        requestKey: `rk-r-${i}-stale`,
        requestHash: `rh-r-${i}-stale`,
        snapshot: {},
        options: {},
        totalScenes: 1,
        status: "SUCCEEDED",
        approvedAt: new Date(nowMs - 3600_000),
        approvedBy: actorId,
      });
    } else if (i % 9 === 2) {
      // Unapproved or failed render noise
      renderJobRows.push({
        id: deterministicUuid(`${tag}:alpha:render:${i}:noise`),
        organizationId: i === 2 ? foreignOrgId : orgId,
        actorId: i === 2 ? foreignActorId : actorId,
        contentId: id,
        contentRevision: revision,
        requestKey: `rk-r-${i}-noise`,
        requestHash: `rh-r-${i}-noise`,
        snapshot: {},
        options: {},
        totalScenes: 1,
        status: i === 2 ? "SUCCEEDED" : i % 2 === 0 ? "FAILED" : "SUCCEEDED",
        approvedAt: i === 2 ? new Date(nowMs - 3600_000) : null,
        approvedBy: i === 2 ? foreignActorId : null,
      });
    }

    // Current intents, schedules (including duplicate schedules), and attempts
    let hasPreparedIntent = false;
    let activeScheduleCount = 0;
    let confirmedScheduleCount = 0;
    let countsAsScheduledInWindow = false;
    let matchedByCurrentSchedule = false;
    let matchedByHistoricalSchedule = false;

    const wantsCurrentSchedule =
      inWindowByScheduleOnly || (status === "APPROVED" && i % 2 === 0);
    if (wantsCurrentSchedule) {
      const dupCount = i % 34 === 0 ? 2 : 1;
      for (let d = 0; d < dupCount; d++) {
        const intentId = deterministicUuid(`${tag}:alpha:intent:${i}:cur:${d}`);
        const schedId = deterministicUuid(`${tag}:alpha:sched:${i}:cur:${d}`);
        const dueAt = new Date(
          startMs + ((i * 5 + d + 1) % 28) * 86_400_000 + 7200_000,
        );
        const schedStatus =
          i % 10 === 0 ? "CONFIRMED" : i % 10 === 5 ? "CLAIMED" : "SCHEDULED";
        hasPreparedIntent = true;
        if (schedStatus === "SCHEDULED" || schedStatus === "CLAIMED") {
          activeScheduleCount++;
        } else if (schedStatus === "CONFIRMED") {
          confirmedScheduleCount++;
        }
        countsAsScheduledInWindow = true;
        matchedByCurrentSchedule = true;
        intentRows.push({
          id: intentId,
          organizationId: orgId,
          contentId: id,
          contentRevision: revision,
          platform,
          snapshot: { body: "SECRET_SNAPSHOT_BODY" },
          requestKey: `rk-i-${i}-c-${d}`,
          requestHash: `rh-i-${i}-c-${d}`,
          status: "PREPARED",
          createdBy: actorId,
        });
        scheduleRows.push({
          id: schedId,
          organizationId: orgId,
          intentId,
          connectionId: d === 0 ? connId : conn2Id,
          actorId,
          requestKey: `rk-s-${i}-c-${d}`,
          dueAt,
          status: schedStatus,
          completedAt: schedStatus === "CONFIRMED" ? dueAt : null,
        });
        if (schedStatus === "CONFIRMED") {
          attemptRows.push({
            id: deterministicUuid(`${tag}:alpha:attempt:${i}:cur:${d}`),
            organizationId: orgId,
            intentId,
            connectionId: d === 0 ? connId : conn2Id,
            contentId: id,
            contentRevision: revision,
            requestKey: `rk-a-${i}-c-${d}`,
            requestHash: `rh-a-${i}-c-${d}`,
            status: "CONFIRMED",
            providerPostId: `secret-post-${i}-${d}`,
            completedAt: dueAt,
          });
        }
      }
    } else if (status === "APPROVED" && i % 4 === 1) {
      // Prepared intent with NO schedule
      hasPreparedIntent = true;
      intentRows.push({
        id: deterministicUuid(`${tag}:alpha:intent:${i}:nosched`),
        organizationId: orgId,
        contentId: id,
        contentRevision: revision,
        platform,
        snapshot: { body: "SECRET_SNAPSHOT_BODY" },
        requestKey: `rk-i-${i}-ns`,
        requestHash: `rh-i-${i}-ns`,
        status: "PREPARED",
        createdBy: actorId,
      });
    }

    // Historical schedules (including item with >10 historical schedules, rev 0, future rev)
    let expectedHistoryCount = 0;
    if (revision > 1 && i % 5 === 0) {
      const priorRevs =
        i === 5 ? Array.from({ length: 12 }, (_, k) => k + 1) : [1];
      // For i===5, make revision=14 so 1..12 are valid historical (<14), plus add rev 0 and rev 15 noise
      if (i === 5) {
        const extraRevs = [0, 15];
        for (const rev of [...priorRevs, ...extraRevs]) {
          const hIntentId = deterministicUuid(
            `${tag}:alpha:intent:${i}:h:${rev}`,
          );
          const hDue = new Date("2026-11-15T10:00:00.000Z");
          intentRows.push({
            id: hIntentId,
            organizationId: orgId,
            contentId: id,
            contentRevision: rev,
            platform,
            snapshot: { body: "SECRET_HIST_SNAPSHOT" },
            requestKey: `rk-i-${i}-h-${rev}`,
            requestHash: `rh-i-${i}-h-${rev}`,
            status: "INVALIDATED",
            createdBy: actorId,
          });
          scheduleRows.push({
            id: deterministicUuid(`${tag}:alpha:sched:${i}:h:${rev}`),
            organizationId: orgId,
            intentId: hIntentId,
            connectionId: connId,
            actorId,
            requestKey: `rk-s-${i}-h-${rev}`,
            dueAt: hDue,
            status: "CANCELED",
          });
        }
        expectedHistoryCount = 10;
      } else {
        const hIntentId = deterministicUuid(`${tag}:alpha:intent:${i}:h:1`);
        const hDue = new Date(startMs + 2 * 86_400_000);
        matchedByHistoricalSchedule = true;
        expectedHistoryCount = 1;
        intentRows.push({
          id: hIntentId,
          organizationId: orgId,
          contentId: id,
          contentRevision: 1,
          platform,
          snapshot: { body: "SECRET_HIST_SNAPSHOT" },
          requestKey: `rk-i-${i}-h-1`,
          requestHash: `rh-i-${i}-h-1`,
          status: "INVALIDATED",
          createdBy: actorId,
        });
        scheduleRows.push({
          id: deterministicUuid(`${tag}:alpha:sched:${i}:h:1`),
          organizationId: orgId,
          intentId: hIntentId,
          connectionId: connId,
          actorId,
          requestKey: `rk-s-${i}-h-1`,
          dueAt: hDue,
          status: "CANCELED",
        });
        // Add mismatched-revision attempt on item 10 to prove exclusion
        if (i === 10) {
          attemptRows.push({
            id: deterministicUuid(`${tag}:alpha:attempt:${i}:h:mismatch`),
            organizationId: orgId,
            intentId: hIntentId,
            connectionId: connId,
            contentId: id,
            contentRevision: 99,
            requestKey: `rk-a-${i}-h-mm`,
            requestHash: `rh-a-${i}-h-mm`,
            status: "CONFIRMED",
            providerPostId: `secret-mismatch-${i}`,
            completedAt: hDue,
          });
        }
      }
    }

    // Independent readiness computation (does NOT import summarizeContentCalendarReadiness).
    const structuralChecksPassed = !structuralFail;
    let approvalReady = false;
    let publishReady = false;
    if (status !== "ARCHIVED") {
      approvalReady =
        structuralChecksPassed &&
        (detectedClaimCount === 0 || claimReviewComplete);
      publishReady =
        structuralChecksPassed &&
        (detectedClaimCount === 0 || claimReviewComplete) &&
        status === "APPROVED" &&
        hasPreparedIntent &&
        (activeScheduleCount > 0 || confirmedScheduleCount > 0);
    }

    const inWindowByPlanned =
      plannedAt !== null &&
      plannedAt.getTime() >= startMs &&
      plannedAt.getTime() <= endMs;
    const inWindow =
      inWindowByPlanned ||
      matchedByCurrentSchedule ||
      matchedByHistoricalSchedule;

    oracleItems.push({
      id,
      organizationId: orgId,
      foreignCampaignLink: false,
      campaignId,
      platform,
      format,
      status,
      revision: row.revision,
      updatedAt: updatedAt.toISOString(),
      updatedAtMs: updatedAt.getTime(),
      inWindow,
      countsAsScheduledInWindow,
      approvalReady,
      publishReady,
      hasApprovedRenderForRevision,
      expectedHistoryCount,
    });
  }

  // Add 2 out-of-window exact-edge items (start - 1ms and end + 1ms) + 1 foreign-campaign corrupted row
  const edgeRows = [
    {
      id: deterministicUuid(`${tag}:alpha:edge:before`),
      plannedAt: new Date(startMs - 1),
      campaignId: campaignIds[0],
      title: "Edge Before Window",
    },
    {
      id: deterministicUuid(`${tag}:alpha:edge:after`),
      plannedAt: new Date(endMs + 1),
      campaignId: campaignIds[0],
      title: "Edge After Window",
    },
    {
      id: deterministicUuid(`${tag}:alpha:edge:foreign-camp`),
      plannedAt: new Date(startMs + 5 * 86_400_000),
      campaignId: foreignCampaignId,
      title: "Corrupted Foreign Campaign Link",
    },
  ];
  for (let e = 0; e < edgeRows.length; e++) {
    const er = edgeRows[e];
    const updatedAt = new Date(baseUpdatedMs + (e + 1) * 60_000);
    contentRows.push({
      id: er.id,
      organizationId: orgId,
      campaignId: er.campaignId,
      title: er.title,
      platform: "LinkedIn",
      format: "Text",
      hook: cleanHook,
      body: cleanBody,
      cta: "Read more.",
      scenes: [],
      status: "APPROVED",
      revision: 1,
      plannedAt: er.plannedAt,
      approvedAt: new Date(nowMs - 86_400_000),
      approvedBy: actorId,
      createdBy: actorId,
      createdAt: new Date(updatedAt.getTime() - 3600_000),
      updatedAt,
    });
  }

  // Unrelated foreign tenant with similar records inside the same window
  for (let f = 0; f < profile.foreignRows; f++) {
    const fId = deterministicUuid(`${tag}:beta:item:${f}`);
    const updatedAt = new Date(baseUpdatedMs - f * 30_000);
    contentRows.push({
      id: fId,
      organizationId: foreignOrgId,
      campaignId: foreignCampaignId,
      title: `Foreign Secret Beta Item ${f}`,
      platform: PLATFORMS[f % PLATFORMS.length],
      format: FORMATS[f % FORMATS.length],
      hook: "FOREIGN_BETA_SECRET_HOOK",
      body: "Foreign tenant body that must never leak.",
      cta: "Beta",
      scenes: [],
      status: f % 2 === 0 ? "APPROVED" : "DRAFT",
      revision: 1,
      plannedAt: new Date(startMs + ((f * 3 + 1) % 28) * 86_400_000),
      approvedAt: f % 2 === 0 ? new Date(nowMs - 86_400_000) : null,
      approvedBy: f % 2 === 0 ? foreignActorId : null,
      createdBy: foreignActorId,
      createdAt: new Date(updatedAt.getTime() - 3600_000),
      updatedAt,
    });
  }

  // Sort oracle strictly by (updatedAt DESC, id DESC) matching PostgreSQL C/UTF-8 UUID order.
  oracleItems.sort((a, b) => {
    if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
    return b.id < a.id ? -1 : b.id > a.id ? 1 : 0;
  });

  return {
    meta: {
      profileKey: profile.label,
      nowIso,
      windowStartIso,
      windowEndIso,
      orgId,
      foreignOrgId,
      actorId,
      foreignActorId,
      campaignIds,
      foreignCampaignId,
      connId,
      conn2Id,
      foreignConnId,
      counts: {
        alphaWindowItems: profile.tenantRows,
        alphaNoiseEdgeItems: edgeRows.length,
        foreignItems: profile.foreignRows,
        totalContentItems: contentRows.length,
        claimReviews: claimReviewRows.length,
        renderJobs: renderJobRows.length,
        intents: intentRows.length,
        schedules: scheduleRows.length,
        attempts: attemptRows.length,
      },
    },
    records: {
      organizations: [
        {
          id: orgId,
          name: `Bench Calendar Alpha ${profile.label}`,
          timezone: "UTC",
        },
        {
          id: foreignOrgId,
          name: `Bench Calendar Beta ${profile.label}`,
          timezone: "UTC",
        },
      ],
      users: [
        {
          id: actorId,
          email: `cal-alpha-${profile.label}@example.test`,
          name: "Alpha Bench User",
          passwordHash: "synthetic-hash",
        },
        {
          id: foreignActorId,
          email: `cal-beta-${profile.label}@example.test`,
          name: "Beta Bench User",
          passwordHash: "synthetic-hash",
        },
      ],
      campaigns: [
        ...campaignIds.map((id, idx) => ({
          id,
          organizationId: orgId,
          name: `Bench Campaign ${idx + 1}`,
          goal: "Synthetic goal",
          audience: "Synthetic audience",
        })),
        {
          id: foreignCampaignId,
          organizationId: foreignOrgId,
          name: "Foreign Bench Campaign",
          goal: "Private",
          audience: "Foreign",
        },
      ],
      connections: [
        {
          id: connId,
          organizationId: orgId,
          provider: "YOUTUBE",
          externalAccountId: `UC_bench_a0_${profile.label}`,
          accountLabel: "Bench Alpha YT 0",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:bench:a0",
          refreshTokenCiphertext: "cipher:bench:r0",
          tokenExpiresAt: new Date("2027-06-01T00:00:00.000Z"),
        },
        {
          id: conn2Id,
          organizationId: orgId,
          provider: "YOUTUBE",
          externalAccountId: `UC_bench_a1_${profile.label}`,
          accountLabel: "Bench Alpha YT 1",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:bench:a1",
          refreshTokenCiphertext: "cipher:bench:r1",
          tokenExpiresAt: new Date("2027-06-01T00:00:00.000Z"),
        },
        {
          id: foreignConnId,
          organizationId: foreignOrgId,
          provider: "YOUTUBE",
          externalAccountId: `UC_bench_b0_${profile.label}`,
          accountLabel: "Bench Beta YT 0",
          scopes: ["upload"],
          accessTokenCiphertext: "cipher:bench:b0",
          refreshTokenCiphertext: "cipher:bench:br0",
          tokenExpiresAt: new Date("2027-06-01T00:00:00.000Z"),
        },
      ],
      contentRows,
      claimReviewRows,
      renderJobRows,
      intentRows,
      scheduleRows,
      attemptRows,
    },
    oracleItems,
  };
}

/**
 * Computes independent expected ordered IDs, summary totals, and resultVersion
 * for a given filter object against oracleItems.
 */
export function computeOracleExpectation(oracleItems, filters = {}) {
  const matched = oracleItems.filter((item) => {
    if (!item.inWindow || item.foreignCampaignLink) return false;
    if (filters.campaignId && item.campaignId !== filters.campaignId) {
      return false;
    }
    if (filters.status && item.status !== filters.status) return false;
    if (filters.platform && item.platform !== filters.platform) return false;
    if (filters.format && item.format !== filters.format) return false;
    if (filters.approval) {
      if (filters.approval === "APPROVED" && item.status !== "APPROVED") {
        return false;
      }
      if (
        filters.approval === "AWAITING_APPROVAL" &&
        (item.status === "APPROVED" ||
          item.status === "ARCHIVED" ||
          !item.approvalReady)
      ) {
        return false;
      }
      if (filters.approval === "APPROVAL_READY" && !item.approvalReady) {
        return false;
      }
      if (filters.approval === "APPROVAL_BLOCKED" && item.approvalReady) {
        return false;
      }
    }
    if (filters.readiness) {
      if (filters.readiness === "PUBLISH_READY" && !item.publishReady) {
        return false;
      }
      if (filters.readiness === "APPROVAL_READY" && !item.approvalReady) {
        return false;
      }
      if (filters.readiness === "BLOCKED" && item.publishReady) {
        return false;
      }
    }
    return true;
  });

  const byStatus = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  let scheduledInWindowCount = 0;
  let approvalReadyInWindowCount = 0;
  let publishReadyInWindowCount = 0;
  const hasFilteredScan = Boolean(filters.approval || filters.readiness);
  const hash = hasFilteredScan ? createHash("sha256") : null;

  for (const item of matched) {
    byStatus[item.status]++;
    if (item.countsAsScheduledInWindow) scheduledInWindowCount++;
    if (item.approvalReady) approvalReadyInWindowCount++;
    if (item.publishReady) publishReadyInWindowCount++;
    if (hash) {
      hash.update(
        JSON.stringify([item.id, item.revision, item.status, item.updatedAt]),
      );
    }
  }

  return {
    orderedIds: matched.map((item) => item.id),
    byId: new Map(matched.map((item) => [item.id, item])),
    summary: hasFilteredScan
      ? {
          totalInWindow: matched.length,
          scheduledInWindowCount,
          approvalReadyInWindowCount,
          publishReadyInWindowCount,
          byStatus,
        }
      : {
          totalInWindow: matched.length,
          scheduledInWindowCount,
          byStatus,
        },
    resultVersion: hash ? hash.digest("hex") : null,
  };
}

/**
 * Inserts a dataset into a disposable Prisma client in bounded batches.
 * Keeps seed time explicitly separate from query timing.
 */
export async function seedCalendarDataset(prisma, records, batchSize = 500) {
  const start = process.hrtime.bigint();
  await prisma.organization.createMany({ data: records.organizations });
  await prisma.user.createMany({ data: records.users });
  await prisma.campaign.createMany({ data: records.campaigns });
  await prisma.socialConnection.createMany({ data: records.connections });

  const insertBatched = async (model, rows) => {
    for (let i = 0; i < rows.length; i += batchSize) {
      await model.createMany({ data: rows.slice(i, i + batchSize) });
    }
  };

  await insertBatched(prisma.contentItem, records.contentRows);
  await insertBatched(prisma.contentClaimReview, records.claimReviewRows);
  await insertBatched(prisma.renderJob, records.renderJobRows);
  await insertBatched(prisma.publicationIntent, records.intentRows);
  await insertBatched(prisma.publicationSchedule, records.scheduleRows);
  await insertBatched(prisma.publicationAttempt, records.attemptRows);

  const end = process.hrtime.bigint();
  return Number((end - start) / 1_000_000n);
}
