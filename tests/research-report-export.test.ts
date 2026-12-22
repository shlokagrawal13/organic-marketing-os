import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvaluableResearchRow } from "../packages/core/research-explorer";
import {
  buildPrivacySafeResearchReport,
  neutralizeCsvCell,
  researchReportExportQuerySchema,
  researchReportQuerySchema,
  serializeResearchReportCsv,
  countResearchCsvRows,
  serializeResearchReportMarkdown,
} from "../packages/core/research-report-export";

function makeExportRow(
  overrides: Partial<EvaluableResearchRow> & { id: string },
): EvaluableResearchRow {
  const now = new Date("2026-12-16T12:00:00.000Z");
  return {
    organizationId: "11111111-1111-4111-8111-111111111111",
    revision: 2,
    title: '=HYPERLINK("https://evil.example","Click @alice") lead@private.org',
    category: "AUDIENCE",
    temporalScope: "CURRENT",
    summary: "+SUM(1,2) Phone +1 415-555-0188 noted in feedback.",
    insight: null,
    sourceUrl:
      "https://example.org/profile/@demo_user?token=secret&email=demo@example.org",
    sourceLabel: "@MOD_USER Support Thread",
    observedAt: new Date("2026-12-14T10:00:00.000Z"),
    market: "US",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: "22222222-2222-4222-8222-222222222222",
    reviewNote: "Reviewed by @internal_reviewer.",
    ...overrides,
  };
}

test("researchReportExportQuerySchema validates format enum and strict filters", () => {
  assert.ok(researchReportQuerySchema.safeParse({}).success);
  assert.equal(
    researchReportExportQuerySchema.parse({ format: "csv" }).format,
    "csv",
  );
  assert.equal(
    researchReportExportQuerySchema.safeParse({ format: "xlsx" }).success,
    false,
  );
  assert.equal(
    researchReportQuerySchema.safeParse({ extra: "1" }).success,
    false,
  );
});

test("neutralizeCsvCell prefixes spreadsheet formula triggers safely before quoting", () => {
  assert.equal(neutralizeCsvCell("=1+1"), '"\'=1+1"');
  assert.equal(
    neutralizeCsvCell("+cmd|'/C calc'!A0"),
    "\"'+cmd|'/C calc'!A0\"",
  );
  assert.equal(neutralizeCsvCell("-1+2"), '"\'-1+2"');
  assert.equal(neutralizeCsvCell("@SUM(A1:A2)"), '"\'@SUM(A1:A2)"');
  assert.equal(neutralizeCsvCell("  =IMPORTXML()"), '"\'  =IMPORTXML()"');
  assert.equal(neutralizeCsvCell("\t=1+1"), '"\'\t=1+1"');
  assert.equal(
    neutralizeCsvCell('Normal "quoted" text'),
    '"Normal ""quoted"" text"',
  );
});

test("buildPrivacySafeResearchReport and serializers strip PII, actor IDs, sensitive URLs, and formula triggers across JSON/CSV/Markdown", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const eligible = makeExportRow({ id: "row-1" });
  const unreviewed = makeExportRow({
    id: "row-2",
    title: "Unreviewed Draft",
    reviewStatus: "UNREVIEWED",
    sourceUrl: "https://omitted.example.org/unreviewed",
    sourceLabel: "Draft Note",
    summary: "Pending review.",
  });

  const report = buildPrivacySafeResearchReport({
    filters: {
      category: null,
      confidenceTier: null,
      market: "filter@example.org",
      language: "@filter_user",
      observedFrom: null,
      observedTo: null,
      eligibleOnly: false,
    },
    now,
    totalWorkspaceRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [eligible, unreviewed],
    sourceJobRefsByRecordId: new Map(),
    lineageJobs: [],
  });

  assert.equal(report.executiveSummary.totalEvaluated, 2);
  assert.equal(report.executiveSummary.strategyEligibleCount, 1);
  assert.ok(report.executiveSummary.redactedPersonalTokensTotal >= 4);

  const jsonStr = JSON.stringify(report);
  assert.ok(!jsonStr.includes("filter@example.org"));
  assert.ok(!jsonStr.includes("@filter_user"));
  const csvStr = serializeResearchReportCsv(report);

  assert.equal(countResearchCsvRows(csvStr), report.records.length);
  const [header, row] = csvStr.split("\r\n");
  assert.equal(countResearchCsvRows(header), 0);
  const quoted = row.replace(
    /^"[^"]*"/,
    neutralizeCsvCell('नमस्ते, "team"\nnext'),
  );
  assert.equal(
    countResearchCsvRows("\uFEFF" + header + "\r\n" + quoted + "\r\n"),
    1,
  );
  for (const bad of [
    header + ',"actorId"',
    header.replace('"sourceUrl"', '"passwordHash"'),
    header + "\r\n" + row + ',"extra"',
    header + "\r\n" + row.slice(0, -1),
    header + "\r\n" + row.replace(/^"[^"]*"/, '"=1+1"'),
    header + "\r\n" + row.replace(/^"[^"]*"/, '"a\nb"'),
    header + "\r\n" + '"too","short"',
  ])
    assert.throws(() => countResearchCsvRows(bad), /valid research CSV/);
  const mdStr = serializeResearchReportMarkdown(report);

  for (const serialized of [jsonStr, csvStr, mdStr]) {
    assert.equal(serialized.includes("lead@private.org"), false);
    assert.equal(serialized.includes("demo@example.org"), false);
    assert.equal(serialized.includes("@alice"), false);
    assert.equal(serialized.includes("@demo_user"), false);
    assert.equal(serialized.includes("@MOD_USER"), false);
    assert.equal(serialized.includes("555-0188"), false);
    assert.equal(serialized.includes("token=secret"), false);
    assert.equal(
      serialized.includes("22222222-2222-4222-8222-222222222222"),
      false,
    );
  }

  // Verify CSV neutralized formula cells start with "'" inside quotes
  assert.ok(csvStr.includes("\"'=HYPERLINK("));
  assert.ok(csvStr.includes("\"'+SUM(1,2)"));

  // Eligible-only filter omits unreviewed record
  const eligibleOnly = buildPrivacySafeResearchReport({
    filters: {
      category: null,
      confidenceTier: null,
      market: null,
      language: null,
      observedFrom: null,
      observedTo: null,
      eligibleOnly: true,
    },
    now,
    totalWorkspaceRecords: 2,
    totalSqlMatches: 2,
    scanLimit: 100,
    scanWindowTruncated: false,
    rows: [eligible, unreviewed],
    sourceJobRefsByRecordId: new Map(),
    lineageJobs: [],
  });
  assert.equal(
    eligibleOnly.categoryBreakdown.reduce((sum, c) => sum + c.total, 0),
    1,
  );
  assert.ok(!JSON.stringify(eligibleOnly).includes("omitted.example.org"));
  assert.equal(eligibleOnly.domainIndex[0]?.totalRecords, 1);
  assert.equal(eligibleOnly.records.length, 1);
  assert.equal(eligibleOnly.records[0]!.id, "row-1");

  const literal = serializeResearchReportMarkdown({
    ...eligibleOnly,
    records: [
      {
        ...eligibleOnly.records[0]!,
        title: "[test](relative)",
        summary: "Line\n# Heading <strong>",
      },
    ],
  });
  assert.ok(!literal.includes("[test](relative)"));
  assert.ok(!literal.includes("\n# Heading"));
  assert.ok(!literal.includes("<strong>"));
});
