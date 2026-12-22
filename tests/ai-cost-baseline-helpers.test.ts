import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AI_COST_CSV_HEADERS,
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
  serializeAiCostBaselineCsv,
  type AiCostBaselineReport,
} from "../packages/core/ai-cost-baseline";
import {
  canReadAiCostBaseline,
  extractWorkspaceIdFromBase,
  formatCoverageDisclosure,
  getAiCostAccessLossMessage,
  hasForbiddenAiCostPrivateField,
  isAiCostAccessLossError,
  isExactMediaType,
  parseAndValidateAiCostCsv,
  parseAndValidateAiCostJsonExport,
  parseAndValidateAiCostReport,
  sanitizeAiCostError,
} from "../apps/web/app/ai-cost-baseline-helpers";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";
const NOW = new Date("2026-12-22T12:00:00.000Z");

function makeReport(
  overrides: {
    window?: { startDate?: string; endDate?: string };
    tier?:
      | "SIMPLE_20_30S"
      | "NORMAL_30_60S"
      | "HIGH_QUALITY_30_60S"
      | "PREMIUM_HEAVY"
      | "TEXT_ONLY";
    skip?: number;
    take?: number;
    unpriced?: boolean;
    title?: string;
  } = {},
): AiCostBaselineReport {
  return buildAiCostBaselineReport({
    organizationId: ORG_ID,
    organizationName: 'Studio "Alpha", Inc.\nHindi हिंदी',
    aiUsages: [
      {
        id: "u1",
        jobId: "j1",
        task: "strategy",
        jobStatus: "SUCCEEDED",
        provider: "openai",
        model: "gpt-4.1",
        qualityTier: "standard",
        inputTokens: 1000,
        outputTokens: 500,
        estimatedCostUsd: overrides.unpriced ? null : 0.02,
        latencyMs: 600,
        success: true,
        fallback: false,
        unknownOutcome: false,
        createdAt: NOW,
      },
    ],
    mediaGenerations: [
      {
        id: "m1",
        state: "SUCCEEDED",
        kind: "image",
        provider: "openai",
        model: "gpt-image-1",
        targetContentId: "c1",
        assetId: "a1",
        quotedCostUsd: 0.15,
        quotedCredits: 2,
        actualCostUsd: overrides.unpriced ? null : 0.15,
        createdAt: NOW,
      },
    ],
    renders: [
      {
        id: "r1",
        contentId: "c1",
        contentTitle: overrides.title ?? '=CMD("calc") Video, Line1\nLine2 🚀',
        platform: "YouTube",
        format: "Video",
        status: "SUCCEEDED",
        durationSec: 25,
        totalScenes: 1,
        inputAssetIds: ["a1"],
        hasExtraMargins: false,
        createdAt: NOW,
        completedAt: NOW,
      },
    ],
    creditReservations: [
      { id: "cr1", credits: 2, consumed: 2, state: "SETTLED" },
    ],
    query:
      (overrides.take ?? 10) > 50
        ? aiCostBaselineExportQuerySchema.parse({
            format: "json",
            startDate: overrides.window?.startDate,
            endDate: overrides.window?.endDate,
            tier: overrides.tier,
            skip: overrides.skip ?? 0,
            take: overrides.take ?? 100,
          })
        : aiCostBaselineQuerySchema.parse({
            startDate: overrides.window?.startDate,
            endDate: overrides.window?.endDate,
            tier: overrides.tier,
            skip: overrides.skip ?? 0,
            take: overrides.take ?? 10,
          }),
    inrPerUsdRaw: "85",
    now: NOW,
  });
}

test("Batch A helpers classify 401/403/404 access loss, parse workspace IDs, and redact raw server errors", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}`), ORG_ID);
  assert.equal(extractWorkspaceIdFromBase("/workspaces/a/b"), null);
  assert.equal(extractWorkspaceIdFromBase("/other/123"), null);

  assert.equal(isAiCostAccessLossError(401), true);
  assert.equal(isAiCostAccessLossError(403), true);
  assert.equal(isAiCostAccessLossError(404, "Workspace not found."), true);
  assert.equal(isAiCostAccessLossError(404), true);
  assert.equal(isAiCostAccessLossError(503), false);
  assert.equal(isAiCostAccessLossError(400), false);

  assert.match(getAiCostAccessLossMessage(401), /Session expired/i);
  assert.match(getAiCostAccessLossMessage(403), /OWNER, ADMIN, and ANALYST/);
  assert.match(getAiCostAccessLossMessage(404), /no longer available/i);

  assert.equal(
    sanitizeAiCostError(new Error("Please sign in."), "Fallback."),
    "Please sign in.",
  );
  for (const leaked of [
    "PrismaClientKnownRequestError at /srv/app.js:12",
    "Bearer sk-supersecret1234567890",
    "<script>alert(1)</script>",
    "Internal DB host postgres://secret failed",
    "x".repeat(300),
    "Line 1\n  at foo (bar.ts:1:2)",
  ]) {
    assert.equal(
      sanitizeAiCostError(new Error(leaked), "Safe fallback."),
      "Safe fallback.",
    );
  }
});

test("Batch B overview and JSON export validation accepts real server payloads, preserves unknown vs zero, and rejects invalid/contradictory/private data", () => {
  const start = "2026-11-23T00:00:00.000Z";
  const end = "2026-12-22T23:59:59.999Z";
  const startOffset = "2026-11-23T05:30:00+05:30"; // same instant as start
  const validOverview = makeReport({
    window: { startDate: start, endDate: end },
    tier: "SIMPLE_20_30S",
    skip: 0,
    take: 10,
  });
  const parsed = parseAndValidateAiCostReport(validOverview, {
    organizationId: ORG_ID,
    windowPreset: "30d",
    startDate: startOffset,
    endDate: end,
    tier: "SIMPLE_20_30S",
    skip: 0,
    take: 10,
    mode: "overview",
  });
  assert.equal(parsed.organizationId, ORG_ID);

  // Unknown cost stays null (never coerced to 0)
  const unpriced = makeReport({ unpriced: true, skip: 0, take: 10 });
  const parsedUnpriced = parseAndValidateAiCostReport(unpriced, {
    organizationId: ORG_ID,
    windowPreset: "all",
    skip: 0,
    take: 10,
    mode: "overview",
  });
  assert.equal(parsedUnpriced.summary.textAi.costStatus, "UNKNOWN");
  assert.equal(parsedUnpriced.summary.textAi.estimatedCostUsd, null);
  assert.equal(parsedUnpriced.summary.mediaGeneration.actualCostUsd, null);

  // Zero-activity NONE report stays valid with $0.00 summary and null item cost
  const emptyReport = buildAiCostBaselineReport({
    organizationId: ORG_ID,
    organizationName: "Empty Studio",
    aiUsages: [],
    mediaGenerations: [],
    renders: [],
    creditReservations: [],
    query: aiCostBaselineQuerySchema.parse({ skip: 0, take: 10 }),
    now: NOW,
  });
  assert.equal(
    parseAndValidateAiCostReport(emptyReport, {
      organizationId: ORG_ID,
      windowPreset: "all",
      skip: 0,
      take: 10,
      mode: "overview",
    }).summary.textAi.costStatus,
    "NONE",
  );

  // JSON export uses take=100 independent of overview take=10
  const exportPayload = makeReport({ skip: 0, take: 100 });
  const exportBytes = new TextEncoder().encode(JSON.stringify(exportPayload));
  assert.equal(
    parseAndValidateAiCostJsonExport(
      exportBytes,
      "application/json; charset=utf-8",
      {
        organizationId: ORG_ID,
        windowPreset: "all",
      },
    ).pagination.take,
    100,
  );

  // Deep nesting fails closed
  let deep: Record<string, unknown> = { prompt: "hidden" };
  for (let i = 0; i < 10; i += 1) deep = { child: deep };
  assert.equal(hasForbiddenAiCostPrivateField(deep), true);

  // Contradictions, private keys, non-finite numbers, wrong org/window/tier/pagination
  const badCases: Array<() => unknown> = [
    () => ({ ...validOverview, organizationId: OTHER_ORG_ID }),
    () => ({ ...validOverview, readOnly: false }),
    () => ({ ...validOverview, window: { startDate: null, endDate: null } }),
    () => ({
      ...validOverview,
      window: {
        startDate: "2026-11-24T00:00:00.000Z",
        endDate: end,
      },
    }),
    () => ({
      ...validOverview,
      items: [{ ...validOverview.items[0]!, tier: "PREMIUM_HEAVY" }],
    }),
    () => ({
      ...validOverview,
      summary: {
        ...validOverview.summary,
        textAi: {
          ...validOverview.summary.textAi,
          estimatedCostUsd: Number.NaN,
        },
      },
    }),
    () => ({
      ...validOverview,
      summary: {
        ...validOverview.summary,
        textAi: { ...validOverview.summary.textAi, estimatedCostUsd: -1 },
      },
    }),
    () => ({
      ...validOverview,
      summary: {
        ...validOverview.summary,
        textAi: {
          ...validOverview.summary.textAi,
          costStatus: "UNKNOWN",
          estimatedCostUsd: 0, // coerced zero MUST fail
          knownEstimatedCostUsd: null,
          estimatedCostInrBenchmark: null,
          estimateCoveragePercent: 0,
        },
      },
    }),
    () => ({
      ...validOverview,
      summary: {
        ...validOverview.summary,
        mediaGeneration: {
          ...validOverview.summary.mediaGeneration,
          succeededJobs: 5,
          totalJobs: 1,
        },
      },
    }),
    () => ({
      ...validOverview,
      summary: {
        ...validOverview.summary,
        videoUnitEconomics: {
          ...validOverview.summary.videoUnitEconomics,
          optimizationStatus: "MEETS_OPTIMIZED_TARGET",
          measuredMediaActualPerVideoUsd: null,
        },
      },
    }),
    () => ({
      ...validOverview,
      pagination: { ...validOverview.pagination, hasMore: true },
    }),
    () => ({
      ...validOverview,
      pagination: { ...validOverview.pagination, take: 20 },
    }),
    () => ({
      ...validOverview,
      byModel: [{ ...validOverview.byModel[0]!, prompt: "leak" }],
    }),
    () => ({
      ...validOverview,
      coverage: { ...validOverview.coverage, complete: false },
    }),
    () => ({ ...validOverview, extraSecret: { accessToken: "tok" } }),
    () => ({ ...validOverview, extraKey: { actorId: "user-1" } }),
    () => null,
    () => [],
  ];
  for (const makeBad of badCases) {
    assert.throws(() =>
      parseAndValidateAiCostReport(makeBad(), {
        organizationId: ORG_ID,
        windowPreset: "30d",
        startDate: start,
        endDate: end,
        tier: "SIMPLE_20_30S",
        skip: 0,
        take: 10,
        mode: "overview",
      }),
    );
  }

  // Wrong MIME header rejected on JSON export
  assert.throws(() =>
    parseAndValidateAiCostJsonExport(exportBytes, "text/html; charset=utf-8", {
      organizationId: ORG_ID,
      windowPreset: "all",
    }),
  );
  assert.throws(() =>
    parseAndValidateAiCostJsonExport(exportBytes, "application/json+evil", {
      organizationId: ORG_ID,
      windowPreset: "all",
    }),
  );
});

test("Batch C CSV validation preserves quoted commas/newlines, Unicode, BOM, and formula escaping while rejecting MIME tricks, HTML/JSON, private columns, bad quoting, and uneven rows", () => {
  assert.equal(isExactMediaType("text/csv; charset=utf-8", "text/csv"), true);
  assert.equal(isExactMediaType("text/csv", "text/csv"), true);
  assert.equal(isExactMediaType("text/csv+html", "text/csv"), false);
  assert.equal(isExactMediaType("text/csv, text/html", "text/csv"), false);
  assert.equal(isExactMediaType("text/html; charset=utf-8", "text/csv"), false);
  assert.equal(isExactMediaType("application/json", "text/csv"), false);
  assert.equal(isExactMediaType(null, "text/csv"), false);

  const report = makeReport({ tier: "SIMPLE_20_30S" });
  const csv = serializeAiCostBaselineCsv(report);
  const bytes = new TextEncoder().encode(csv);
  const ok = parseAndValidateAiCostCsv(bytes, "text/csv; charset=utf-8", {
    organizationId: ORG_ID,
    tier: "SIMPLE_20_30S",
  });
  assert.equal(ok.metadataRow[1], ORG_ID);
  assert.equal(ok.productionItemCount, 1);
  assert.equal(ok.totalProductionCount, 1);
  assert.equal(ok.modelRouteCount, 2);
  assert.ok(ok.rows.some((r) => r[2].includes("Line1\nLine2 🚀")));
  assert.ok(ok.rows.some((r) => r[2].startsWith("'=CMD(")));

  // Role allowlist & duplicate partial-notice prefix stripping
  assert.equal(canReadAiCostBaseline("OWNER"), true);
  assert.equal(canReadAiCostBaseline("ADMIN"), true);
  assert.equal(canReadAiCostBaseline("ANALYST"), true);
  assert.equal(canReadAiCostBaseline("EDITOR"), false);
  assert.equal(canReadAiCostBaseline("CREATOR"), false);
  assert.equal(canReadAiCostBaseline("CLIENT"), false);
  assert.equal(canReadAiCostBaseline(""), false);
  assert.equal(canReadAiCostBaseline(undefined), false);
  assert.equal(
    formatCoverageDisclosure(
      "Partial attribution notice: per-production scan reached limit on text AI (2000/2400).",
    ),
    "per-production scan reached limit on text AI (2000/2400).",
  );
  assert.equal(
    formatCoverageDisclosure("scan reached limit on renders (1000/1200)."),
    "scan reached limit on renders (1000/1200).",
  );

  // CSV metadata showing=X/Y validation rejects mismatched shown/total counts
  const showingMismatchCsv = `${AI_COST_CSV_HEADERS.join(",")}\r\nmetadata,${ORG_ID},"Studio",1 USD = 85 INR,1,0,text=COMPLETE; media=COMPLETE,0.02,0.15,12.75,showing=2/5\r\nproduction_item,c1,Title,Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`;
  assert.throws(() =>
    parseAndValidateAiCostCsv(
      new TextEncoder().encode(showingMismatchCsv),
      "text/csv",
      { organizationId: ORG_ID, tier: "SIMPLE_20_30S" },
    ),
  );
  const showingGreaterThanTotalCsv = `${AI_COST_CSV_HEADERS.join(",")}\r\nmetadata,${ORG_ID},"Studio",1 USD = 85 INR,1,0,text=COMPLETE; media=COMPLETE,0.02,0.15,12.75,showing=1/0\r\nproduction_item,c1,Title,Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`;
  assert.throws(() =>
    parseAndValidateAiCostCsv(
      new TextEncoder().encode(showingGreaterThanTotalCsv),
      "text/csv",
      { organizationId: ORG_ID, tier: "SIMPLE_20_30S" },
    ),
  );
  const showingManyTotalCsv = `${AI_COST_CSV_HEADERS.join(",")}\r\nmetadata,${ORG_ID},"Studio",1 USD = 85 INR,1,0,text=COMPLETE; media=COMPLETE,0.02,0.15,12.75,showing=1/12\r\nproduction_item,c1,Title,Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`;
  const parsedMany = parseAndValidateAiCostCsv(
    new TextEncoder().encode(showingManyTotalCsv),
    "text/csv",
    { organizationId: ORG_ID, tier: "SIMPLE_20_30S" },
  );
  assert.equal(parsedMany.productionItemCount, 1);
  assert.equal(parsedMany.totalProductionCount, 12);

  const enc = (s: string) => new TextEncoder().encode(s);
  const header = AI_COST_CSV_HEADERS.join(",");
  const validMeta = `metadata,${ORG_ID},"Studio",1 USD = 85 INR,1,0,text=COMPLETE; media=COMPLETE,0.02,0.15,12.75,showing=1/1`;

  for (const [label, body, mime] of [
    [
      "html sniffed",
      "<!DOCTYPE html><html><body>login</body></html>",
      "text/csv",
    ],
    ["json sniffed", '{"organizationId":"x"}', "text/csv"],
    ["mime prefix trick", csv, "text/csv+html; charset=utf-8"],
    ["mime comma trick", csv, "text/csv, text/html"],
    ["empty body", "", "text/csv"],
    ["wrong header", `wrong,col\r\n${validMeta}\r\n`, "text/csv"],
    [
      "private column",
      `${header},prompt\r\n${validMeta},secret\r\n`,
      "text/csv",
    ],
    ["header only no metadata", `${header}\r\n`, "text/csv"],
    [
      "wrong org in metadata",
      `${header}\r\n${validMeta.replace(ORG_ID, OTHER_ORG_ID)}\r\n`,
      "text/csv",
    ],
    [
      "unclosed quote",
      `${header}\r\nmetadata,${ORG_ID},"unclosed\r\n`,
      "text/csv",
    ],
    [
      "quote inside unquoted field",
      `${header}\r\nmetadata,${ORG_ID},bad"value,a,1,0,s,0,0,0,n\r\n`,
      "text/csv",
    ],
    [
      "trailing chars after closing quote",
      `${header}\r\nmetadata,${ORG_ID},"ok"garbage,a,1,0,s,0,0,0,n\r\n`,
      "text/csv",
    ],
    ["uneven row width", `${header}\r\n${validMeta},extra\r\n`, "text/csv"],
    [
      "unescaped formula cell",
      `${header}\r\n${validMeta}\r\nproduction_item,c1,=CMD(1),Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`,
      "text/csv",
    ],
    [
      "wrong tier in csv",
      `${header}\r\n${validMeta}\r\nproduction_item,c1,Title,Premium / heavy,1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=120-250+ INR\r\n`,
      "text/csv",
    ],
    [
      "raw secret token",
      `${header}\r\n${validMeta}\r\nproduction_item,c1,Bearer sk-supersecret123456,Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`,
      "text/csv",
    ],
    [
      "invalid record_type",
      `${header}\r\n${validMeta}\r\nunknown_row,c1,Title,Simple (20-30s),1/1 renders,0,COMPLETE,0.1,0.1,8.5,band=10-25 INR\r\n`,
      "text/csv",
    ],
  ] as const) {
    assert.throws(
      () =>
        parseAndValidateAiCostCsv(enc(body), mime, {
          organizationId: ORG_ID,
          tier: "SIMPLE_20_30S",
        }),
      undefined,
      `Expected CSV failure for: ${label}`,
    );
  }
});
