import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSeasonalOpportunitiesReport,
  researchSeasonalQuerySchema,
  type SeasonalCandidateRow,
} from "../packages/core/research-seasonal-opportunities";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

function makeSeasonalRow(
  overrides: Partial<SeasonalCandidateRow> & { id: string },
): SeasonalCandidateRow {
  const now = new Date("2026-12-30T01:00:00.000Z");
  return {
    organizationId: ORG_A,
    revision: 1,
    title: "Winter Planning Window",
    category: "SEASONAL",
    temporalScope: "CURRENT",
    summary: "Observed recurring year-end campaign planning note.",
    insight: {
      kind: "SEASONAL",
      eventName: "Year-End Planning",
      eventType: "SEASONAL_DEMAND",
      dateStatus: "DECLARED",
      startDate: "2026-12-28",
      endDate: "2027-01-05",
      timeZone: "UTC",
      culturalContext: "End-of-year budget reset across small businesses.",
      businessRelevance: "Buyers plan Q1 content calendars.",
      proposedOpportunity: "Publish a practical Q1 checklist.",
      assumptions: "Analyst note only.",
    },
    sourceUrl: "https://example.org/seasonal-report",
    sourceLabel: "Example Seasonal Report",
    observedAt: new Date("2026-12-20T12:00:00.000Z"),
    market: "India",
    language: "English",
    authorizedSource: true,
    provenance: "MANUAL",
    collectedAt: now,
    updatedAt: now,
    reviewStatus: "ACCEPTED",
    reviewedAt: now,
    reviewedBy: USER_ID,
    reviewNote: "PRIVATE_INTERNAL_REVIEW_NOTE",
    createdBy: USER_ID,
    ...overrides,
  };
}

test("researchSeasonalQuerySchema validates bounds and rejects unknown keys", () => {
  const parsed = researchSeasonalQuerySchema.parse({
    market: "  India ",
    language: " English ",
    verifiedPage: "2",
    reviewPage: "3",
    pageSize: "15",
  });
  assert.equal(parsed.market, "India");
  assert.equal(parsed.language, "English");
  assert.equal(parsed.verifiedPage, 2);
  assert.equal(parsed.reviewPage, 3);
  assert.equal(parsed.pageSize, 15);

  assert.throws(() => researchSeasonalQuerySchema.parse({ extra: "nope" }));
  assert.throws(() => researchSeasonalQuerySchema.parse({ pageSize: 0 }));
  assert.throws(() => researchSeasonalQuerySchema.parse({ pageSize: 51 }));
  assert.throws(() => researchSeasonalQuerySchema.parse({ verifiedPage: 0 }));
  assert.throws(() =>
    researchSeasonalQuerySchema.parse({ market: "x".repeat(101) }),
  );
  assert.throws(() =>
    researchSeasonalQuerySchema.parse({ language: "x".repeat(81) }),
  );
});

test("enforces fixed-clock 30-day age boundary and IANA timezone endDate boundary", () => {
  const now = new Date("2026-12-30T01:00:00.000Z");
  // At 2026-12-30T01:00:00Z:
  // - Asia/Kolkata is 2026-12-30 06:30 -> endDate 2026-12-29 has ELAPSED
  // - America/New_York is 2026-12-29 20:00 -> endDate 2026-12-29 is STILL ACTIVE
  const rows: SeasonalCandidateRow[] = [
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000001",
      title: "Just Under 30d",
      observedAt: new Date(now.getTime() - (30 * 86400000 - 1000)),
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Exact 30d Stale",
      observedAt: new Date(now.getTime() - 30 * 86400000),
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Kolkata Elapsed",
      insight: {
        kind: "SEASONAL",
        eventName: "Kolkata Festival",
        eventType: "FESTIVAL",
        dateStatus: "DECLARED",
        startDate: "2026-12-27",
        endDate: "2026-12-29",
        timeZone: "Asia/Kolkata",
        culturalContext: "Regional date test.",
        businessRelevance: "Timezone boundary.",
        proposedOpportunity: "Verify clock logic.",
        assumptions: "Fixed clock.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000004",
      title: "New York Active",
      insight: {
        kind: "SEASONAL",
        eventName: "NY Event",
        eventType: "HOLIDAY",
        dateStatus: "DECLARED",
        startDate: "2026-12-27",
        endDate: "2026-12-29",
        timeZone: "America/New_York",
        culturalContext: "Regional date test.",
        businessRelevance: "Timezone boundary.",
        proposedOpportunity: "Verify clock logic.",
        assumptions: "Fixed clock.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000005",
      title: "Unknown Timing",
      insight: {
        kind: "SEASONAL",
        eventName: "Spring Trade Show",
        eventType: "INDUSTRY_EVENT",
        dateStatus: "UNKNOWN",
        startDate: "",
        endDate: "",
        timeZone: "",
        culturalContext: "Annual trade show timing not announced yet.",
        businessRelevance: "Potential thought-leadership moment.",
        proposedOpportunity: "Watch for official schedule before planning.",
        assumptions: "Date intentionally unknown.",
      },
    }),
  ];

  const report = buildSeasonalOpportunitiesReport({
    organizationId: ORG_A,
    rows,
    now,
    totalWorkspaceRecords: 5,
    totalSeasonalRecords: 5,
    totalMatchingScopeRecords: 5,
    scanLimit: 1000,
    scanTruncated: false,
  });

  const verifiedTitles = report.verified.items.map((item) => item.title);
  assert.deepEqual(verifiedTitles, [
    "New York Active",
    "Just Under 30d",
    "Unknown Timing",
  ]);
  assert.equal(report.excludedCounts.expiredOrStale, 1);
  assert.equal(report.excludedCounts.elapsedEventWindow, 1);

  const unknownItem = report.verified.items.find(
    (item) => item.title === "Unknown Timing",
  )!;
  assert.equal(unknownItem.eventTimingStatus, "UNKNOWN");
  assert.equal(unknownItem.declaredStartDate, null);
  assert.equal(unknownItem.declaredEndDate, null);
  assert.equal(unknownItem.observedDate, "2026-12-20");
});

test("separates exact vs ambiguous market matches, excludes unauthorized/rejected/historical/cross-tenant, detects duplicates, and scrubs privacy markers", () => {
  const now = new Date("2026-12-30T01:00:00.000Z");
  const rows: SeasonalCandidateRow[] = [
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000010",
      title: "Exact India Deal contact demo@example.org",
      market: "india",
      sourceUrl:
        "https://example.org/profile/@private_handle/campaign?token=SUPER_SECRET_TOKEN&email=demo@example.org#frag",
      sourceLabel: "Campaign Source +1 555 234 5678",
      insight: {
        kind: "SEASONAL",
        eventName: "Republic Day Week",
        eventType: "HOLIDAY",
        dateStatus: "DECLARED",
        startDate: "2027-01-20",
        endDate: "2027-01-27",
        timeZone: "Asia/Kolkata",
        culturalContext: "Ask @private_editor for context.",
        businessRelevance: "Email sales@example.org for decks.",
        proposedOpportunity: "Prepare neutral educational post.",
        assumptions: "Suggestion only.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000011",
      title: "Duplicate India Entry",
      market: "India",
      sourceUrl: "https://example.org/profile/@private_handle/campaign",
      sourceLabel: "Campaign Source",
      insight: {
        kind: "SEASONAL",
        eventName: "Republic Day Week",
        eventType: "HOLIDAY",
        dateStatus: "DECLARED",
        startDate: "2027-01-20",
        endDate: "2027-01-27",
        timeZone: "Asia/Kolkata",
        culturalContext: "Duplicate record citing same event.",
        businessRelevance: "Should stay visible with duplicate note.",
        proposedOpportunity: "Review before double-counting demand.",
        assumptions: "Duplicate test.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000012",
      title: "Unspecified Market Record",
      market: "",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000013",
      title: "Global Ambiguous Market Record",
      market: "Global",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000014",
      title: "Unreviewed Missing Source",
      market: "India",
      reviewStatus: "UNREVIEWED",
      sourceUrl: null,
      sourceLabel: null,
      observedAt: null,
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000015",
      title: "Rejected Record",
      market: "India",
      reviewStatus: "REJECTED",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000016",
      title: "Unauthorized Record",
      market: "India",
      authorizedSource: false,
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000017",
      title: "Historical Record",
      market: "India",
      temporalScope: "HISTORICAL",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000018",
      title: "Expired Scope Record",
      market: "India",
      temporalScope: "EXPIRED",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000019",
      title: "Wrong Org Record",
      organizationId: ORG_B,
      market: "India",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000020",
      title: "Non Seasonal Category",
      category: "INDUSTRY",
      market: "India",
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000021",
      title: "Unrelated Market Japan",
      market: "Japan",
    }),
  ];

  const report = buildSeasonalOpportunitiesReport({
    organizationId: ORG_A,
    rows,
    market: "India",
    language: "English",
    now,
    totalWorkspaceRecords: 12,
    totalSeasonalRecords: 11,
    totalMatchingScopeRecords: 10,
    scanLimit: 1000,
    scanTruncated: true,
  });

  // Only exact-market verified records enter verified section
  assert.equal(report.verified.total, 2);
  assert.equal(report.verified.distinctSourceCount, 1);
  assert.ok(report.verified.items.every((i) => i.marketMatch === "EXACT"));
  assert.ok(
    report.verified.items.every(
      (i) => i.isDuplicateCandidate && i.duplicateGroupSize === 2,
    ),
  );

  // Ambiguous (unspecified/global) and unreviewed/missing-evidence enter needsReview
  assert.equal(report.needsReview.total, 3);
  const byTitle = new Map(report.needsReview.items.map((i) => [i.title, i]));
  assert.equal(
    byTitle.get("Unspecified Market Record")?.marketMatch,
    "UNSPECIFIED_MARKET",
  );
  assert.equal(
    byTitle.get("Global Ambiguous Market Record")?.marketMatch,
    "GLOBAL_AMBIGUOUS",
  );
  assert.ok(
    byTitle
      .get("Unreviewed Missing Source")
      ?.reviewReasons.some((r) => /review|citation|observation/i.test(r)),
  );

  // Exclusions accurately tracked without exposing private titles
  assert.equal(report.excludedCounts.rejected, 1);
  assert.equal(report.excludedCounts.unauthorized, 1);
  assert.equal(report.excludedCounts.historical, 1);
  assert.equal(report.excludedCounts.expiredOrStale, 1);
  assert.equal(report.excludedCounts.crossTenantOrCategory, 2);
  assert.equal(report.excludedCounts.otherMarketOrLanguage, 1);

  // Truncation notice never claims completeness
  assert.equal(report.coverage.scanTruncated, true);
  assert.match(report.coverage.notice, /bounded|partial|not complete|only/i);

  // Privacy invariant across entire serialized JSON payload
  const json = JSON.stringify(report);
  for (const forbidden of [
    "PRIVATE_INTERNAL_REVIEW_NOTE",
    USER_ID,
    "SUPER_SECRET_TOKEN",
    "demo@example.org",
    "sales@example.org",
    "@private_handle",
    "@private_editor",
    "555 234 5678",
    "Wrong Org Record",
    "Rejected Record",
    "Unauthorized Record",
    "Non Seasonal Category",
  ]) {
    assert.ok(!json.includes(forbidden), `Leaked ${forbidden}`);
  }
});

test("deterministic ordering and bounded section pagination", () => {
  const now = new Date("2026-12-30T01:00:00.000Z");
  const rows: SeasonalCandidateRow[] = [
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000101",
      title: "Event B Later",
      insight: {
        kind: "SEASONAL",
        eventName: "Event B",
        eventType: "PROMOTION",
        dateStatus: "DECLARED",
        startDate: "2027-02-01",
        endDate: "2027-02-05",
        timeZone: "UTC",
        culturalContext: "Later event.",
        businessRelevance: "Order test.",
        proposedOpportunity: "Plan ahead.",
        assumptions: "Test.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000102",
      title: "Event A Tie Lower ID",
      insight: {
        kind: "SEASONAL",
        eventName: "Event A",
        eventType: "PROMOTION",
        dateStatus: "DECLARED",
        startDate: "2027-01-10",
        endDate: "2027-01-15",
        timeZone: "UTC",
        culturalContext: "Earlier event.",
        businessRelevance: "Tie test.",
        proposedOpportunity: "Plan ahead.",
        assumptions: "Test.",
      },
    }),
    makeSeasonalRow({
      id: "00000000-0000-4000-8000-000000000103",
      title: "Event A Tie Higher ID",
      insight: {
        kind: "SEASONAL",
        eventName: "Event A2",
        eventType: "PROMOTION",
        dateStatus: "DECLARED",
        startDate: "2027-01-10",
        endDate: "2027-01-15",
        timeZone: "UTC",
        culturalContext: "Earlier event.",
        businessRelevance: "Tie test.",
        proposedOpportunity: "Plan ahead.",
        assumptions: "Test.",
      },
    }),
  ];

  const page1 = buildSeasonalOpportunitiesReport({
    organizationId: ORG_A,
    rows,
    now,
    verifiedPage: 1,
    pageSize: 2,
    totalWorkspaceRecords: 3,
    totalSeasonalRecords: 3,
    totalMatchingScopeRecords: 3,
    scanLimit: 1000,
    scanTruncated: false,
  });
  const page2 = buildSeasonalOpportunitiesReport({
    organizationId: ORG_A,
    rows,
    now,
    verifiedPage: 2,
    pageSize: 2,
    totalWorkspaceRecords: 3,
    totalSeasonalRecords: 3,
    totalMatchingScopeRecords: 3,
    scanLimit: 1000,
    scanTruncated: false,
  });

  assert.equal(page1.verified.total, 3);
  assert.equal(page1.verified.hasMore, true);
  assert.deepEqual(
    page1.verified.items.map((i) => i.title),
    ["Event A Tie Higher ID", "Event A Tie Lower ID"],
  );
  assert.equal(page2.verified.hasMore, false);
  assert.deepEqual(
    page2.verified.items.map((i) => i.title),
    ["Event B Later"],
  );
});
