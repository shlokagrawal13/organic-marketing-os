import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  ANALYTICS_CONTENT_UNKNOWN_LABEL,
  CONTENT_OUTCOME_DEFINITION,
  buildContentOutcomeBucket,
  buildContentOutcomesExportJson,
  compareContentOutcomeMetric,
  resolveContentOutcomeWindow,
  serializeContentOutcomesCsv,
  type ContentOutcomeGroup,
  type ContentOutcomesResponse,
} from "../packages/core/analytics-content";
import {
  validateExportedContentCsv,
  validateExportedContentJson,
} from "../apps/web/app/analytics-content-helpers";
import {
  DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE,
  buildExplorerCountSummary,
  deriveExplorerGroups,
  getContentOutcomeGroupKey,
} from "../apps/web/app/analytics-content-explorer";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const CAMP_ID = "22222222-2222-4222-8222-222222222222";
const GENERATED_AT = "2026-12-25T12:00:00.000Z";
const SNAPSHOT_AT = "2026-12-25T12:00:00.000Z";
const START_DATE = "2026-12-01T00:00:00.000Z";
const END_DATE = "2026-12-07T23:59:59.999Z";

function makeGroup(opts: {
  platform: string;
  format: string;
  isUnknownPlatform?: boolean;
  isUnknownFormat?: boolean;
  curr?: { DRAFT: number; REVIEW: number; APPROVED: number; ARCHIVED: number };
  prev?: {
    DRAFT: number;
    REVIEW: number;
    APPROVED: number;
    ARCHIVED: number;
  } | null;
  comparePrevious: boolean;
}): ContentOutcomeGroup {
  const isUnknownPlatform = Boolean(opts.isUnknownPlatform);
  const isUnknownFormat = Boolean(opts.isUnknownFormat);
  const current = buildContentOutcomeBucket(
    opts.curr ?? { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
  );
  if (!opts.comparePrevious) {
    return {
      platform: opts.platform,
      format: opts.format,
      platformLabel: isUnknownPlatform
        ? ANALYTICS_CONTENT_UNKNOWN_LABEL
        : opts.platform,
      formatLabel: isUnknownFormat
        ? ANALYTICS_CONTENT_UNKNOWN_LABEL
        : opts.format,
      isUnknownPlatform,
      isUnknownFormat,
      presence: "COMPARISON_UNAVAILABLE",
      current,
      previous: null,
      comparison: null,
    };
  }
  const previous = buildContentOutcomeBucket(
    opts.prev ?? { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
  );
  const presence =
    current.total > 0 && previous.total > 0
      ? "BOTH"
      : current.total > 0
        ? "CURRENT_ONLY"
        : "PREVIOUS_ONLY";
  return {
    platform: opts.platform,
    format: opts.format,
    platformLabel: isUnknownPlatform
      ? ANALYTICS_CONTENT_UNKNOWN_LABEL
      : opts.platform,
    formatLabel: isUnknownFormat
      ? ANALYTICS_CONTENT_UNKNOWN_LABEL
      : opts.format,
    isUnknownPlatform,
    isUnknownFormat,
    presence,
    current,
    previous,
    comparison: {
      total: compareContentOutcomeMetric(current.total, previous.total),
      approved: compareContentOutcomeMetric(
        current.byStatus.APPROVED,
        previous.byStatus.APPROVED,
      ),
    },
  };
}

function makePayload(opts: {
  startDate?: string | null;
  endDate?: string | null;
  comparePrevious?: boolean;
  campaignId?: string | null;
  campaignName?: string | null;
  groups: ContentOutcomeGroup[];
}): ContentOutcomesResponse {
  const win = resolveContentOutcomeWindow({
    startDate: opts.startDate ?? undefined,
    endDate: opts.endDate ?? undefined,
    comparePrevious: opts.comparePrevious === false ? "false" : "true",
  });
  const currCounts = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  const prevCounts = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  for (const g of opts.groups) {
    currCounts.DRAFT += g.current.byStatus.DRAFT;
    currCounts.REVIEW += g.current.byStatus.REVIEW;
    currCounts.APPROVED += g.current.byStatus.APPROVED;
    currCounts.ARCHIVED += g.current.byStatus.ARCHIVED;
    if (g.previous) {
      prevCounts.DRAFT += g.previous.byStatus.DRAFT;
      prevCounts.REVIEW += g.previous.byStatus.REVIEW;
      prevCounts.APPROVED += g.previous.byStatus.APPROVED;
      prevCounts.ARCHIVED += g.previous.byStatus.ARCHIVED;
    }
  }
  const current = buildContentOutcomeBucket(currCounts);
  const previous = win.comparisonAvailable
    ? buildContentOutcomeBucket(prevCounts)
    : null;
  const comparison =
    win.comparisonAvailable && previous
      ? {
          total: compareContentOutcomeMetric(current.total, previous.total),
          approved: compareContentOutcomeMetric(
            current.byStatus.APPROVED,
            previous.byStatus.APPROVED,
          ),
        }
      : null;

  return {
    organizationId: ORG_ID,
    readOnly: true,
    externalAnalyticsAvailable: false,
    definition: CONTENT_OUTCOME_DEFINITION,
    window: {
      startDate: opts.startDate ?? null,
      endDate: opts.endDate ?? null,
      windowSource: win.windowSource,
      dayCount: win.dayCount,
    },
    previousWindow: win.previousWindow
      ? {
          startDate: win.previousWindow.startAt.toISOString(),
          endDate: win.previousWindow.endAt.toISOString(),
          dayCount: win.previousWindow.dayCount,
        }
      : null,
    comparisonAvailable: win.comparisonAvailable,
    filters: {
      campaignId: opts.campaignId ?? null,
      campaignName: opts.campaignName ?? null,
    },
    totals: { current, previous, comparison },
    groups: opts.groups,
    dataQuality: {
      totalGroupCount: opts.groups.length,
      returnedGroupCount: opts.groups.length,
      omittedGroupCount: 0,
      groupsTruncated: false,
      omittedCurrentItemCount: 0,
      omittedPreviousItemCount: win.comparisonAvailable ? 0 : null,
      foreignOrMissingCampaignExcluded: 0,
      previousForeignOrMissingCampaignExcluded: win.comparisonAvailable
        ? 0
        : null,
      maxGroups: 100,
      maxExportGroups: 500,
    },
    reconciliation: {
      statusSumsMatchTotal: true,
      totalsMatchGroupsOrOmitted: true,
      approvalRatesConsistent: true,
    },
    provenance: {
      source: "ContentItem",
      cohortTimestampField: "ContentItem.createdAt (UTC)",
      statusSemantics: "CURRENT_WORKFLOW_STATUS",
      snapshotReadAt: SNAPSHOT_AT,
    },
  };
}

function makeNGroups(n: number, comparePrevious: boolean) {
  return Array.from({ length: n }, (_, i) =>
    makeGroup({
      platform: `Platform-${i + 1}`,
      format: "Video",
      curr: { DRAFT: 1, REVIEW: 0, APPROVED: i % 2, ARCHIVED: 0 },
      prev: comparePrevious
        ? { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 }
        : null,
      comparePrevious,
    }),
  );
}

describe("CSV & JSON strict export validators (genuine serializer fixtures)", () => {
  const boundedScope = {
    organizationId: ORG_ID,
    startDate: START_DATE,
    endDate: END_DATE,
    campaignId: null,
    comparePrevious: true,
  };

  test("round-trips empty, 100, 101, and 500 group boundaries and rejects 501 in both CSV and JSON", () => {
    for (const count of [0, 100, 101, 500]) {
      const payload = makePayload({
        startDate: START_DATE,
        endDate: END_DATE,
        comparePrevious: true,
        groups: makeNGroups(count, true),
      });
      const csv = serializeContentOutcomesCsv({
        payload,
        generatedAt: GENERATED_AT,
        role: "ANALYST",
      });
      const json = JSON.stringify(
        buildContentOutcomesExportJson({
          payload,
          generatedAt: GENERATED_AT,
          role: "ANALYST",
        }),
      );
      assert.equal(
        validateExportedContentCsv(csv, boundedScope).ok,
        true,
        `CSV valid for ${count} groups`,
      );
      assert.equal(
        validateExportedContentJson(json, boundedScope).ok,
        true,
        `JSON valid for ${count} groups`,
      );
    }

    const overflow = makePayload({
      startDate: START_DATE,
      endDate: END_DATE,
      comparePrevious: true,
      groups: makeNGroups(501, true),
    });
    const csv501 = serializeContentOutcomesCsv({
      payload: overflow,
      generatedAt: GENERATED_AT,
      role: "ANALYST",
    });
    const json501 = JSON.stringify(
      buildContentOutcomesExportJson({
        payload: overflow,
        generatedAt: GENERATED_AT,
        role: "ANALYST",
      }),
    );
    assert.equal(validateExportedContentCsv(csv501, boundedScope).ok, false);
    assert.equal(validateExportedContentJson(json501, boundedScope).ok, false);
  });

  test("accepts ALL_TIME, START_ONLY, END_ONLY, comparison-disabled, quotes, embedded LF, Hindi/Japanese, negative deltas, literal UNKNOWN vs blank, and formula collisions", () => {
    for (const winOpts of [
      {
        startDate: null,
        endDate: null,
        comparePrevious: false,
      },
      {
        startDate: START_DATE,
        endDate: null,
        comparePrevious: false,
      },
      {
        startDate: null,
        endDate: END_DATE,
        comparePrevious: false,
      },
      {
        startDate: START_DATE,
        endDate: END_DATE,
        comparePrevious: false,
      },
    ]) {
      const p = makePayload({ ...winOpts, groups: makeNGroups(2, false) });
      const scope = {
        organizationId: ORG_ID,
        startDate: winOpts.startDate,
        endDate: winOpts.endDate,
        campaignId: null,
        comparePrevious: winOpts.comparePrevious,
      };
      assert.equal(
        validateExportedContentCsv(
          serializeContentOutcomesCsv({
            payload: p,
            generatedAt: GENERATED_AT,
            role: "OWNER",
          }),
          scope,
        ).ok,
        true,
      );
      assert.equal(
        validateExportedContentJson(
          JSON.stringify(
            buildContentOutcomesExportJson({
              payload: p,
              generatedAt: GENERATED_AT,
              role: "OWNER",
            }),
          ),
          scope,
        ).ok,
        true,
      );
    }

    // Rich tricky edge cases: formula-neutralized collision, quotes/LF/comma/Unicode, literal UNKNOWN vs blank, PREVIOUS_ONLY negative delta & pct, all-archived previous rate ""
    const trickyGroups: ContentOutcomeGroup[] = [
      makeGroup({
        platform: "",
        format: "",
        isUnknownPlatform: true,
        isUnknownFormat: true,
        curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 2 },
        prev: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 1 },
        comparePrevious: true,
      }),
      makeGroup({
        platform: ANALYTICS_CONTENT_UNKNOWN_LABEL,
        format: "UNKNOWN",
        isUnknownPlatform: false,
        isUnknownFormat: false,
        curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        prev: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 1 },
        comparePrevious: true,
      }),
      makeGroup({
        platform: '  =HYPERLINK("https://evil.test"), "हिंदी"\n日本語',
        format: "Carousel, Short",
        curr: { DRAFT: 1, REVIEW: 0, APPROVED: 2, ARCHIVED: 0 },
        prev: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        comparePrevious: true,
      }),
      makeGroup({
        platform: "=Foo",
        format: "Text",
        curr: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        prev: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        comparePrevious: true,
      }),
      makeGroup({
        platform: "'=Foo",
        format: "Text",
        curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        prev: { DRAFT: 2, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
        comparePrevious: true,
      }),
    ];
    const campPayload = makePayload({
      startDate: START_DATE,
      endDate: END_DATE,
      comparePrevious: true,
      campaignId: CAMP_ID,
      campaignName: '  =1+1, "Q1"\nLaunch हिंदी',
      groups: trickyGroups,
    });
    const campScope = {
      organizationId: ORG_ID,
      startDate: START_DATE,
      endDate: END_DATE,
      campaignId: CAMP_ID,
      comparePrevious: true,
    };

    const trickyCsv = serializeContentOutcomesCsv({
      payload: campPayload,
      generatedAt: GENERATED_AT,
      role: "ADMIN",
    });
    assert.equal(
      validateExportedContentCsv(trickyCsv, campScope).ok,
      true,
      "Complex CSV with formula collisions, Unicode, negative delta, and unknown labels must pass",
    );

    const trickyJson = JSON.stringify(
      buildContentOutcomesExportJson({
        payload: campPayload,
        generatedAt: GENERATED_AT,
        role: "ADMIN",
      }),
    );
    assert.equal(
      validateExportedContentJson(trickyJson, campScope).ok,
      true,
      "Complex JSON must pass",
    );
  });

  test("rejects malformed CSV cases with fixed safe errors", () => {
    const validPayload = makePayload({
      startDate: START_DATE,
      endDate: END_DATE,
      comparePrevious: true,
      groups: [
        makeGroup({
          platform: "YouTube",
          format: "Video",
          curr: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
          prev: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 2 },
          comparePrevious: true,
        }),
      ],
    });
    const validCsv = serializeContentOutcomesCsv({
      payload: validPayload,
      generatedAt: GENERATED_AT,
      role: "ANALYST",
    });
    const lines = validCsv.slice(1).trimEnd().split("\r\n");

    const cases: Array<[string, string]> = [
      ["missing BOM", validCsv.slice(1)],
      [
        "wrong header",
        `\uFEFFwrong_col,${lines[0]}\r\n${lines.slice(1).join("\r\n")}\r\n`,
      ],
      ["short row width", `${validCsv}group,Bad,Row\r\n`],
      ["unclosed quote", `${validCsv}group,"Unclosed,Video,CURRENT_ONLY\r\n`],
      ["stray quote mid field", validCsv.replace("YouTube", 'You"Tube')],
      [
        "trailing chars after quote",
        validCsv.replace("YouTube", '"YouTube"extra'),
      ],
      [
        "bare CR",
        validCsv.replace("YouTube\r\n", "YouTube\r\n").replace("\r\n", "\r"),
      ],
      ["bare LF delimiter", `\uFEFF${lines.join("\n")}\n`],
      ["control char", validCsv.replace("YouTube", "You\u0007Tube")],
      ["formula =", validCsv.replace("YouTube", "=CMD|' /C calc'!A0")],
      ["formula +", validCsv.replace("YouTube", "+SUM(1,2)")],
      ["formula nbsp =", validCsv.replace("YouTube", "\u00A0=1+1")],
      [
        "declared vs actual groups",
        validCsv.replace("groups=1/1;", "groups=5/5;"),
      ],
      [
        "omitted groups nonzero",
        validCsv.replace("omitted_groups=0;", "omitted_groups=1;"),
      ],
      [
        "PARTIAL_GROUPS",
        validCsv.replaceAll("COMPLETE_ALL_GROUPS", "PARTIAL_GROUPS"),
      ],
      ["duplicate plain group", `${validCsv}${lines[3]}\r\n`],
      [
        "non-numeric count",
        validCsv.replace(",2,2,1,0,1,0,50,", ",abc,2,1,0,1,0,50,"),
      ],
      [
        "leading zero count",
        validCsv.replace(",2,2,1,0,1,0,50,", ",02,2,1,0,1,0,50,"),
      ],
      [
        "wrong previous rate lower bound",
        validCsv.replaceAll(",3,1,100,", ",3,1,10,"),
      ],
      ["wrong presence flag", validCsv.replace(",BOTH,", ",CURRENT_ONLY,")],
      [
        "bad record order",
        `\uFEFF${lines[0]}\r\n${lines[2]}\r\n${lines[1]}\r\n${lines[3]}\r\n`,
      ],
      [
        "altered definition",
        validCsv.replace("UNIT_AND_SEMANTICS", "TAMPERED"),
      ],
      [
        "unknown label mismatch",
        validCsv.replace("unknownPlatform=false", "unknownPlatform=true"),
      ],
      ["workspace UUID leak", validCsv.replace("YouTube", ORG_ID)],
      ["campaign UUID leak", validCsv.replace("YouTube", CAMP_ID)],
      ["negative zero pct", validCsv.replace(",100,", ",-0,")],
    ];

    for (const [label, csv] of cases) {
      assert.notEqual(csv, validCsv, `CSV mutation must alter input: ${label}`);
      assert.equal(
        validateExportedContentCsv(csv, {
          ...boundedScope,
          campaignId: label === "campaign UUID leak" ? CAMP_ID : null,
        }).ok,
        false,
        `CSV case must fail: ${label}`,
      );
    }

    // Wrong window vs requested scope
    const allTimeCsv = serializeContentOutcomesCsv({
      payload: makePayload({
        startDate: null,
        endDate: null,
        comparePrevious: false,
        groups: [],
      }),
      generatedAt: GENERATED_AT,
      role: "ANALYST",
    });
    assert.equal(
      validateExportedContentCsv(allTimeCsv, boundedScope).ok,
      false,
    );
  });

  test("rejects malformed JSON cases including extra keys, forbidden fields, sums, nulls, duplicates, and scope mismatches", () => {
    const validObj = buildContentOutcomesExportJson({
      payload: makePayload({
        startDate: START_DATE,
        endDate: END_DATE,
        comparePrevious: true,
        groups: [
          makeGroup({
            platform: "YouTube",
            format: "Video",
            curr: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
            prev: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
            comparePrevious: true,
          }),
        ],
      }),
      generatedAt: GENERATED_AT,
      role: "ANALYST",
    });

    const mutate = (fn: (obj: any) => void) => {
      const copy = structuredClone(validObj) as any;
      fn(copy);
      return JSON.stringify(copy);
    };

    const badCases: Array<[string, string]> = [
      ["invalid json", "{nope"],
      ["array root", "[]"],
      ["extra top key", mutate((o) => (o.extra = true))],
      ["forbidden field", mutate((o) => (o.groups[0].providerPostId = "x"))],
      [
        "inconsistent status sum",
        mutate((o) => (o.groups[0].current.byStatus.DRAFT = 99)),
      ],
      [
        "bad activeDenominator",
        mutate((o) => (o.groups[0].current.activeDenominator = 99)),
      ],
      [
        "0 instead of null rate",
        mutate((o) => {
          o.groups[0].current = {
            total: 0,
            activeDenominator: 0,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
            approvalRatePercent: 0,
          };
        }),
      ],
      [
        "duplicate group tuple",
        mutate((o) => o.groups.push(structuredClone(o.groups[0]))),
      ],
      [
        "wrong presence",
        mutate((o) => (o.groups[0].presence = "CURRENT_ONLY")),
      ],
      [
        "unknown wrong label",
        mutate((o) => (o.groups[0].isUnknownPlatform = true)),
      ],
      ["wrong delta", mutate((o) => (o.groups[0].comparison.total.delta = 99))],
      [
        "groupsTruncated true",
        mutate((o) => (o.dataQuality.groupsTruncated = true)),
      ],
      [
        "omittedGroupCount 1",
        mutate((o) => (o.dataQuality.omittedGroupCount = 1)),
      ],
      ["maxGroups altered", mutate((o) => (o.dataQuality.maxGroups = 50))],
      [
        "maxExportGroups altered",
        mutate((o) => (o.dataQuality.maxExportGroups = 100)),
      ],
      [
        "reconciliation false",
        mutate((o) => (o.reconciliation.statusSumsMatchTotal = false)),
      ],
      [
        "bad snapshotReadAt",
        mutate((o) => (o.provenance.snapshotReadAt = "not-a-date")),
      ],
      [
        "wrong campaignScope",
        mutate((o) => (o.campaignScope = "Foreign Campaign")),
      ],
      ["workspace UUID leak", mutate((o) => (o.groups[0].platform = ORG_ID))],
      [
        "wrong window source",
        mutate((o) => (o.window.windowSource = "ALL_TIME")),
      ],
      [
        "unexpected prior window",
        mutate((o) => (o.previousWindow.dayCount = 99)),
      ],
      ["bad totals sum", mutate((o) => (o.totals.current.total = 5))],
    ];

    for (const [label, json] of badCases) {
      assert.equal(
        validateExportedContentJson(json, boundedScope).ok,
        false,
        `JSON case must fail: ${label}`,
      );
    }

    // Fresh export differing legitimately from prior screen snapshot is accepted
    const freshObj = buildContentOutcomesExportJson({
      payload: makePayload({
        startDate: START_DATE,
        endDate: END_DATE,
        comparePrevious: true,
        groups: makeNGroups(4, true),
      }),
      generatedAt: "2026-12-25T12:05:00.000Z",
      role: "ANALYST",
    });
    assert.equal(
      validateExportedContentJson(JSON.stringify(freshObj), boundedScope).ok,
      true,
    );
  });
});

describe("Group Explorer pure helpers (search, presence, sort, collision-safe keys, counts)", () => {
  const gA = makeGroup({
    platform: "YouTube",
    format: "Video",
    curr: { DRAFT: 0, REVIEW: 0, APPROVED: 2, ARCHIVED: 0 }, // 100%
    prev: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 }, // +1 (+100%)
    comparePrevious: true,
  });
  const gB = makeGroup({
    platform: "LinkedIn",
    format: "Carousel",
    curr: { DRAFT: 2, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // 0% (measured zero!)
    prev: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // ZERO_BASELINE (pct null!)
    comparePrevious: true,
  });
  const gC = makeGroup({
    platform: "X",
    format: "Post",
    curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 1 }, // null rate (all archived)
    prev: { DRAFT: 4, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // delta -3 (-75%)
    comparePrevious: true,
  });
  const gPrevOnly = makeGroup({
    platform: "",
    format: "हिंदी रील्स",
    isUnknownPlatform: true,
    curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // null rate
    prev: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // PREVIOUS_ONLY, delta -1 (-100%)
    comparePrevious: true,
  });
  const gLiteralUnknown = makeGroup({
    platform: ANALYTICS_CONTENT_UNKNOWN_LABEL,
    format: "हिंदी रील्स",
    isUnknownPlatform: false,
    curr: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 1 }, // 50%? No, active=1, approved=1 -> 100%
    prev: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // 0% delta
    comparePrevious: true,
  });

  const groups = [gB, gC, gA, gPrevOnly, gLiteralUnknown];

  test("preserves server order by default and uses collision-safe keys", () => {
    const res = deriveExplorerGroups(
      groups,
      DEFAULT_CONTENT_OUTCOME_EXPLORER_STATE,
      true,
    );
    assert.deepEqual(res.visibleGroups, groups);
    assert.equal(res.isDefault, true);
    assert.notEqual(
      getContentOutcomeGroupKey(gPrevOnly),
      getContentOutcomeGroupKey(gLiteralUnknown),
    );
  });

  test("NFKC case-insensitive trimmed search handles Unicode and fullwidth queries", () => {
    assert.deepEqual(
      deriveExplorerGroups(
        groups,
        { query: "  ＹＯＵＴＵＢＥ  ", presence: "ALL", sort: "server" },
        true,
      ).visibleGroups,
      [gA],
    );
    assert.deepEqual(
      deriveExplorerGroups(
        groups,
        { query: "हिंदी", presence: "ALL", sort: "server" },
        true,
      ).visibleGroups,
      [gPrevOnly, gLiteralUnknown],
    );
  });

  test("sorts nulls LAST distinct from measured 0% and falls back cleanly when comparison disabled", () => {
    const byApprovalDesc = deriveExplorerGroups(
      groups,
      { query: "", presence: "ALL", sort: "approval_desc" },
      true,
    ).visibleGroups;
    assert.deepEqual(byApprovalDesc.slice(0, 3), [gLiteralUnknown, gA, gB]); // 100%, 100%, 0%
    assert.equal(byApprovalDesc[3].current.approvalRatePercent, null);
    assert.equal(byApprovalDesc[4].current.approvalRatePercent, null);

    const byApprovalAsc = deriveExplorerGroups(
      groups,
      { query: "", presence: "ALL", sort: "approval_asc" },
      true,
    ).visibleGroups;
    assert.equal(byApprovalAsc[0], gB); // 0% comes first!
    assert.equal(byApprovalAsc[3].current.approvalRatePercent, null);
    assert.equal(byApprovalAsc[4].current.approvalRatePercent, null);

    const byPctDesc = deriveExplorerGroups(
      groups,
      { query: "", presence: "ALL", sort: "pct_desc" },
      true,
    ).visibleGroups;
    assert.equal(byPctDesc.at(-1), gB); // ZERO_BASELINE (null) sorted LAST!

    const byDeltaAsc = deriveExplorerGroups(
      groups,
      { query: "", presence: "ALL", sort: "delta_asc" },
      true,
    ).visibleGroups;
    assert.equal(byDeltaAsc[0], gC); // -3 first

    // Presence filter works with comparison, resets to ALL when unavailable
    assert.deepEqual(
      deriveExplorerGroups(
        groups,
        { query: "", presence: "PREVIOUS_ONLY", sort: "delta_desc" },
        true,
      ).visibleGroups,
      [gPrevOnly],
    );
    const noCmp = deriveExplorerGroups(
      groups,
      { query: "", presence: "PREVIOUS_ONLY", sort: "delta_desc" },
      false,
    );
    assert.equal(noCmp.effectivePresence, "ALL");
    assert.equal(noCmp.effectiveSort, "server");
    assert.deepEqual(noCmp.visibleGroups, groups);
  });

  test("count summary discloses omitted groups honestly without implying they were searched", () => {
    assert.equal(
      buildExplorerCountSummary({
        visibleCount: 3,
        loadedCount: 100,
        totalGroupCount: 103,
        omittedGroupCount: 3,
      }),
      "Showing 3 of 100 loaded groups (103 total in period; 3 omitted from this preview — search and filters apply to loaded rows only, not omitted groups).",
    );
    assert.equal(
      buildExplorerCountSummary({
        visibleCount: 2,
        loadedCount: 2,
        totalGroupCount: 2,
        omittedGroupCount: 0,
      }),
      "Showing 2 of 2 loaded groups.",
    );
  });
});
