import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  confirmedPlanResponse,
  reconcileCalendarPlan,
  reconcileCalendarWorkflow,
  type WorkflowTarget,
  DEFAULT_CONTENT_CALENDAR_TAKE,
  MAX_CONTENT_CALENDAR_WINDOW_DAYS,
  alignSelectedDateForMonth,
  buildCalendarScopeKey,
  buildContentCalendarQuery,
  canRoleApproveCalendarContent,
  canRolePlanCalendarContent,
  formatApprovalFilterLabel,
  formatAttemptStatusLabel,
  formatBlockingReasonLabel,
  formatCalendarButtonAriaLabel,
  formatCalendarStatusLabel,
  formatCalendarUtcTime,
  formatCalendarUtcTimestamp,
  formatClaimReviewStatusLabel,
  formatReadinessFilterLabel,
  formatScheduleStatusLabel,
  getDayCalendarEntries,
  getDayWindow,
  getMonthGridCells,
  getMonthGridWindow,
  getUtcDayCalendarEntries,
  getWeekGridWindow,
  groupCalendarItemsByCampaign,
  groupCalendarItemsByFormat,
  groupCalendarItemsByPlatform,
  hasActiveCurrentSchedule,
  localDateKey,
  canAppendCalendarPage,
  mergeCalendarPages,
  parseUtcDateKey,
  parseUtcDateTimeInputValue,
  shiftMonth,
  shiftUtcDateKey,
  summarizeCalendarGroup,
  summarizeReadinessCounts,
  toUtcDateTimeInputValue,
  utcDateKey,
  validateCalendarWindow,
  type ContentCalendarItem,
  type ContentCalendarResponse,
} from "../apps/web/app/content-calendar-helpers";

function makeItem(
  overrides: Partial<ContentCalendarItem> = {},
): ContentCalendarItem {
  return {
    id: "item-1",
    title: "Q4 Launch Thread",
    platform: "LinkedIn",
    format: "Carousel",
    status: "APPROVED",
    revision: 2,
    campaignId: null,
    campaignName: null,
    plannedAt: "2026-06-15T12:00:00.000Z",
    scheduledFor: null,
    scheduleStatus: null,
    approvedAt: "2026-06-10T12:00:00.000Z",
    structuralChecksPassed: true,
    detectedClaimCount: 0,
    hasApprovedRenderForRevision: true,
    hasPreparedIntent: true,
    claimReviewStatus: "NO_CLAIMS",
    approvalReady: true,
    publishReady: false,
    blockingReasons: ["NO_ACTIVE_SCHEDULE"],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-10T12:00:00.000Z",
    ...overrides,
  };
}

describe("content calendar UI helpers", () => {
  test("month grid windows stay aligned to weeks and within max API days", () => {
    const months = [
      new Date(2026, 0, 1),
      new Date(2026, 1, 1),
      new Date(2026, 7, 1),
      new Date(2024, 1, 1),
    ];

    for (const month of months) {
      const cells = getMonthGridCells(month);
      assert.equal(cells.length % 7, 0);
      assert.ok(cells.length >= 28 && cells.length <= 42);
      assert.equal(cells[0].getDay(), 0);
      assert.equal(cells[cells.length - 1].getDay(), 6);

      const window = getMonthGridWindow(month);
      assert.equal(
        validateCalendarWindow(window.startDate, window.endDate),
        null,
      );
      const spanDays =
        (Date.parse(window.endDate) - Date.parse(window.startDate)) /
        (24 * 60 * 60 * 1000);
      assert.ok(spanDays <= MAX_CONTENT_CALENDAR_WINDOW_DAYS);
    }

    const prevDec = shiftMonth(new Date(2026, 0, 15), -1);
    assert.equal(prevDec.getFullYear(), 2025);
    assert.equal(prevDec.getMonth(), 11);
    assert.equal(prevDec.getDate(), 1);
  });

  test("validateCalendarWindow rejects malformed, inverted, and oversized ranges", () => {
    assert.match(
      validateCalendarWindow("bad", "2026-06-10T00:00:00.000Z") ?? "",
      /valid/,
    );
    assert.match(
      validateCalendarWindow(
        "2026-06-15T00:00:00.000Z",
        "2026-06-10T00:00:00.000Z",
      ) ?? "",
      /on or before/,
    );
    assert.match(
      validateCalendarWindow(
        "2026-01-01T00:00:00.000Z",
        "2026-05-01T00:00:00.000Z",
      ) ?? "",
      new RegExp(String(MAX_CONTENT_CALENDAR_WINDOW_DAYS)),
    );
  });

  test("getDayCalendarEntries classifies planned, scheduled, and combined items accurately", () => {
    const dayTen = new Date(2026, 5, 10, 12, 0, 0, 0);
    const dayFifteen = new Date(2026, 5, 15, 12, 0, 0, 0);
    const dayTwenty = new Date(2026, 5, 20, 12, 0, 0, 0);

    const items: ContentCalendarItem[] = [
      makeItem({
        id: "planned-only",
        title: "Planned Draft",
        plannedAt: dayTen.toISOString(),
        scheduledFor: null,
      }),
      makeItem({
        id: "both-same-day",
        title: "Ready On Same Day",
        plannedAt: dayFifteen.toISOString(),
        scheduledFor: dayFifteen.toISOString(),
        publishReady: true,
        blockingReasons: [],
      }),
      makeItem({
        id: "split-dates",
        title: "Moved Schedule",
        plannedAt: dayTen.toISOString(),
        scheduledFor: dayTwenty.toISOString(),
        scheduleStatus: "SCHEDULED",
        publishReady: true,
        blockingReasons: [],
      }),
    ];

    const entriesDay10 = getDayCalendarEntries(items, dayTen);
    assert.deepEqual(
      entriesDay10.map((entry) => [entry.item.id, entry.kind]),
      [
        ["planned-only", "planned"],
        ["split-dates", "planned"],
      ],
    );

    const entriesDay15 = getDayCalendarEntries(items, dayFifteen);
    assert.deepEqual(
      entriesDay15.map((entry) => [entry.item.id, entry.kind]),
      [["both-same-day", "both"]],
    );

    const entriesDay20 = getDayCalendarEntries(items, dayTwenty);
    assert.deepEqual(
      entriesDay20.map((entry) => [entry.item.id, entry.kind]),
      [["split-dates", "scheduled"]],
    );

    const label = formatCalendarButtonAriaLabel(dayFifteen, entriesDay15[0]);
    assert.ok(label.includes("LinkedIn"));
    assert.ok(label.includes("Ready On Same Day"));
    assert.match(label, /\b2026\b/);
    assert.ok(label.includes("Publish ready"));
  });

  test("query builders, scope keys, and cursor pagination preserve isolation", () => {
    const query = buildContentCalendarQuery({
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-30T23:59:59.999Z",
      status: "REVIEW",
      platform: "YouTube",
      format: "Video",
      approval: "AWAITING_APPROVAL",
      readiness: "BLOCKED",
      campaignId: "camp-1",
      cursor: "cursor-1",
    });
    const parsed = new URLSearchParams(query);
    assert.equal(parsed.get("startDate"), "2026-06-01T00:00:00.000Z");
    assert.equal(parsed.get("endDate"), "2026-06-30T23:59:59.999Z");
    assert.equal(parsed.get("status"), "REVIEW");
    assert.equal(parsed.get("platform"), "YouTube");
    assert.equal(parsed.get("format"), "Video");
    assert.equal(parsed.get("approval"), "AWAITING_APPROVAL");
    assert.equal(parsed.get("readiness"), "BLOCKED");
    assert.equal(parsed.get("campaignId"), "camp-1");
    assert.equal(parsed.get("cursor"), "cursor-1");
    assert.equal(parsed.get("take"), String(DEFAULT_CONTENT_CALENDAR_TAKE));
    assert.equal(
      formatApprovalFilterLabel("AWAITING_APPROVAL"),
      "Awaiting approval (ready)",
    );
    assert.equal(formatReadinessFilterLabel("PUBLISH_READY"), "Publish ready");

    const k1 = buildCalendarScopeKey({
      base: "/workspaces/org-a",
      role: "OWNER",
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-30T23:59:59.999Z",
      status: "",
      platform: "",
      campaignId: "",
    });
    const k2 = buildCalendarScopeKey({
      base: "/workspaces/org-b",
      role: "OWNER",
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-30T23:59:59.999Z",
      status: "",
      platform: "",
      campaignId: "",
    });
    const k3 = buildCalendarScopeKey({
      base: "/workspaces/org-a",
      role: "CLIENT",
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-30T23:59:59.999Z",
      status: "",
      platform: "",
      campaignId: "",
    });
    assert.notEqual(k1, k2);
    assert.notEqual(k1, k3);

    const page1: ContentCalendarResponse = {
      readOnly: true,
      window: {
        startDate: "2026-06-01T00:00:00.000Z",
        endDate: "2026-06-30T23:59:59.999Z",
      },
      summary: {
        totalInWindow: 3,
        scheduledInWindowCount: 1,
        byStatus: { DRAFT: 1, REVIEW: 1, APPROVED: 1, ARCHIVED: 0 },
      },
      take: 2,
      nextCursor: "c2",
      items: [makeItem({ id: "a" }), makeItem({ id: "b" })],
    };
    const page2: ContentCalendarResponse = {
      ...page1,
      nextCursor: null,
      items: [
        makeItem({ id: "b" }),
        makeItem({ id: "c", publishReady: true, blockingReasons: [] }),
      ],
    };
    const clean = {
      ...page2,
      items: [page2.items[1]!],
      resultVersion: "first",
    };
    const initial = { ...page1, resultVersion: "first" };
    assert.ok(canAppendCalendarPage(initial, clean));
    assert.equal(mergeCalendarPages(initial, clean).resultVersion, "first");
    assert.equal(
      canAppendCalendarPage(initial, { ...clean, resultVersion: "edited" }),
      false,
    );
    assert.equal(canAppendCalendarPage(page1, page2), false);
    assert.equal(canAppendCalendarPage(page1, { ...page2, items: [] }), false);
    assert.equal(
      canAppendCalendarPage(initial, { ...clean, nextCursor: "loop" }),
      false,
    );
    assert.equal(
      canAppendCalendarPage(initial, {
        ...clean,
        summary: { ...clean.summary, totalInWindow: 4 },
      }),
      false,
    );
    const merged = mergeCalendarPages(page1, page2);
    assert.deepEqual(
      merged.items.map((item) => item.id),
      ["a", "b", "c"],
    );
    assert.equal(merged.nextCursor, null);
  });

  test("readiness labels and localDateKey format domain values safely", () => {
    assert.equal(formatCalendarStatusLabel("REVIEW"), "In review");
    assert.equal(
      formatClaimReviewStatusLabel("EXPIRED_OR_INVALID"),
      "Claim review expired or stale",
    );
    assert.equal(formatScheduleStatusLabel("NEEDS_REVIEW"), "Needs review");
    assert.equal(
      formatBlockingReasonLabel("CLAIM_REVIEW_REQUIRED"),
      "Claim review required before approval",
    );
    assert.equal(localDateKey("not-a-date"), "");

    const counts = summarizeReadinessCounts([
      makeItem({
        id: "1",
        approvalReady: false,
        publishReady: false,
        blockingReasons: ["STRUCTURAL_CHECKS_FAILED"],
      }),
      makeItem({
        id: "2",
        approvalReady: true,
        publishReady: false,
        blockingReasons: ["NO_ACTIVE_SCHEDULE"],
      }),
      makeItem({
        id: "3",
        approvalReady: true,
        publishReady: true,
        blockingReasons: [],
      }),
    ]);
    assert.deepEqual(counts, {
      loadedCount: 3,
      approvalReadyCount: 2,
      publishReadyCount: 1,
      blockedCount: 2,
    });
  });

  test("CONTENT-01C UTC week/day windows, date selection alignment, cross-month & leap dates, and chronological sorting", () => {
    // Leap day vs non-leap day parsing
    assert.ok(parseUtcDateKey("2024-02-29"));
    assert.equal(parseUtcDateKey("2025-02-29"), null);
    assert.equal(parseUtcDateKey("2026-04-31"), null);

    // Cross-month / leap-day week window (Sun Feb 25 .. Sat Mar 2, 2024 UTC)
    const leapWeek = getWeekGridWindow("2024-02-29");
    assert.equal(leapWeek.startDate, "2024-02-25T00:00:00.000Z");
    assert.equal(leapWeek.endDate, "2024-03-02T23:59:59.999Z");
    assert.deepEqual(leapWeek.dateKeys, [
      "2024-02-25",
      "2024-02-26",
      "2024-02-27",
      "2024-02-28",
      "2024-02-29",
      "2024-03-01",
      "2024-03-02",
    ]);

    // Cross-year week shift
    assert.equal(shiftUtcDateKey("2026-01-01", -1), "2025-12-31");
    assert.equal(shiftUtcDateKey("2024-02-28", 1), "2024-02-29");
    assert.equal(shiftUtcDateKey("2024-02-29", 1), "2024-03-01");

    const dayWin = getDayWindow("2024-02-29");
    assert.equal(dayWin.startDate, "2024-02-29T00:00:00.000Z");
    assert.equal(dayWin.endDate, "2024-02-29T23:59:59.999Z");
    assert.equal(dayWin.dateKey, "2024-02-29");

    // Date selection stays within shifted month or preserves valid day inside target month
    assert.equal(
      alignSelectedDateForMonth(
        new Date(2024, 1, 1),
        "2024-02-29",
        "2026-12-17",
      ),
      "2024-02-29",
    );
    assert.equal(
      alignSelectedDateForMonth(
        new Date(2026, 2, 1),
        "2024-02-29",
        "2026-03-10",
      ),
      "2026-03-10",
    );
    assert.equal(
      alignSelectedDateForMonth(
        new Date(2026, 4, 1),
        "2024-02-29",
        "2026-03-10",
      ),
      "2026-05-01",
    );

    // UTC boundary matching near midnight + chronological ordering
    const lateUtcItem = makeItem({
      id: "late-utc",
      title: "Late UTC Scheduled",
      plannedAt: null,
      scheduledFor: "2024-02-29T23:55:00.000Z",
      scheduleStatus: "SCHEDULED",
      publishReady: true,
      blockingReasons: [],
    });
    const earlyUtcItem = makeItem({
      id: "early-utc",
      title: "Early UTC Planned",
      plannedAt: "2024-02-29T00:15:00.000Z",
      scheduledFor: null,
    });
    const nextDayItem = makeItem({
      id: "next-day",
      title: "March 1 UTC Item",
      plannedAt: "2024-03-01T00:00:00.000Z",
      scheduledFor: null,
    });

    assert.equal(utcDateKey("2024-02-29T23:55:00.000Z"), "2024-02-29");
    assert.equal(
      formatCalendarUtcTime("2024-02-29T23:55:00.000Z"),
      "23:55 UTC",
    );
    assert.equal(
      formatCalendarUtcTimestamp("2024-02-29T23:55:00.000Z"),
      "2024-02-29 23:55 UTC",
    );

    const leapDayEntries = getUtcDayCalendarEntries(
      [lateUtcItem, earlyUtcItem, nextDayItem],
      "2024-02-29",
    );
    assert.deepEqual(
      leapDayEntries.map((entry) => entry.item.id),
      ["early-utc", "late-utc"],
    );
  });

  test("CONTENT-01E platform and campaign grouping distinguish historical schedules and absent attempt evidence", () => {
    const items: ContentCalendarItem[] = [
      makeItem({
        id: "yt-1",
        title: "YT Current Scheduled",
        platform: "YouTube",
        campaignId: "camp-a",
        campaignName: "Launch Alpha",
        scheduledFor: "2026-06-14T15:00:00.000Z",
        scheduleStatus: "SCHEDULED",
        publishReady: true,
        blockingReasons: [],
      }),
      makeItem({
        id: "li-hist",
        title: "LI Historical Only",
        platform: "LinkedIn",
        campaignId: null,
        campaignName: null,
        scheduledFor: null,
        hasHistoricalSchedules: true,
        historicalSchedules: [
          {
            contentRevision: 1,
            dueAt: "2026-06-05T10:00:00.000Z",
            scheduleStatus: "CONFIRMED",
            attemptStatus: "CONFIRMED",
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "HISTORICAL_REVISION",
          },
        ],
        publishReady: false,
        blockingReasons: ["NO_ACTIVE_SCHEDULE"],
      }),
    ];

    const byPlatform = groupCalendarItemsByPlatform(items);
    assert.deepEqual(
      byPlatform.map((g) => g.platform),
      ["YouTube", "LinkedIn"],
    );
    assert.equal(byPlatform[0]!.summary.scheduledCurrentCount, 1);
    assert.equal(byPlatform[1]!.summary.historicalOnlyCount, 1);
    assert.equal(byPlatform[1]!.summary.scheduledCurrentCount, 0);

    const byCampaign = groupCalendarItemsByCampaign(items, [
      { id: "camp-a", name: "Launch Alpha" },
    ]);
    assert.deepEqual(
      byCampaign.map((g) => g.campaignName),
      ["Launch Alpha", "Unassigned (no campaign)"],
    );
    assert.equal(byCampaign[0]!.summary.publishReadyCount, 1);
    assert.equal(byCampaign[1]!.summary.blockedCount, 1);
    assert.equal(formatAttemptStatusLabel(null), "Not recorded");
    assert.equal(formatAttemptStatusLabel("UNKNOWN"), "Outcome unknown");
    assert.equal(summarizeCalendarGroup(items).total, 2);
  });

  test("CONTENT-01H format grouping, role gates, active-schedule guards, and UTC datetime input helpers", () => {
    const items: ContentCalendarItem[] = [
      makeItem({
        id: "vid-1",
        title: "Video Explainer",
        format: "Video",
        plannedAt: "2026-06-20T10:00:00.000Z",
        publishReady: true,
        blockingReasons: [],
      }),
      makeItem({
        id: "txt-1",
        title: "Text Thread",
        format: "Text",
        plannedAt: "2026-06-18T09:00:00.000Z",
      }),
      makeItem({
        id: "car-1",
        title: "Carousel Guide",
        format: "Carousel",
        scheduledFor: "2026-06-19T12:00:00.000Z",
        scheduleStatus: "SCHEDULED",
      }),
    ];

    const grouped = groupCalendarItemsByFormat(items);
    assert.deepEqual(
      grouped.map((g) => g.format),
      ["Text", "Carousel", "Video"],
    );
    assert.equal(grouped[1]!.summary.scheduledCurrentCount, 1);
    assert.equal(grouped[2]!.summary.publishReadyCount, 1);

    assert.equal(canRolePlanCalendarContent("OWNER"), true);
    assert.equal(canRolePlanCalendarContent("CREATOR"), true);
    assert.equal(canRolePlanCalendarContent("ANALYST"), false);
    assert.equal(canRolePlanCalendarContent("CLIENT"), false);

    assert.equal(canRoleApproveCalendarContent("EDITOR"), true);
    assert.equal(canRoleApproveCalendarContent("CREATOR"), false);
    assert.equal(canRoleApproveCalendarContent("CLIENT"), false);

    assert.equal(hasActiveCurrentSchedule(items[2]!), true);
    assert.equal(
      hasActiveCurrentSchedule(
        makeItem({
          scheduleStatus: null,
          currentSchedules: [
            {
              contentRevision: 2,
              dueAt: "2026-06-15T12:00:00.000Z",
              scheduleStatus: "CLAIMED",
              attemptStatus: "RESERVED",
              attemptCompletedAt: null,
              matchesWindow: true,
              evidenceScope: "CURRENT_REVISION",
            },
          ],
        }),
      ),
      true,
    );
    assert.equal(hasActiveCurrentSchedule(items[1]!), false);

    assert.equal(
      toUtcDateTimeInputValue("2024-02-29T23:45:00.000Z"),
      "2024-02-29T23:45",
    );
    assert.equal(toUtcDateTimeInputValue(null), "");
    assert.equal(
      parseUtcDateTimeInputValue("2024-02-29T23:45"),
      "2024-02-29T23:45:00.000Z",
    );
    assert.equal(parseUtcDateTimeInputValue(""), null);
    assert.equal(parseUtcDateTimeInputValue("2025-02-29T10:00"), undefined);
  });
});

test("CONTENT-01K: accept only matching plan responses and verified persisted values", () => {
  const before = {
    id: "post",
    status: "APPROVED" as const,
    revision: 7,
    campaignId: "old",
    plannedAt: "2026-12-17T10:30:00.456Z",
  };
  const desired = { plannedAt: null, campaignId: "new" };
  const saved = {
    ...before,
    ...desired,
    revision: 8,
    status: "DRAFT",
    changed: true,
    approvalInvalidated: true,
  };
  assert.ok(confirmedPlanResponse(saved, before, desired));
  for (const invalid of [
    null,
    {},
    { ...saved, approvalInvalidated: false },
    { ...saved, changed: false },
    { ...saved, id: "other" },
    { ...saved, revision: 7 },
    { ...saved, campaignId: null },
    { ...saved, status: "REVIEW" },
  ]) {
    assert.equal(confirmedPlanResponse(invalid, before, desired), false);
  }
  assert.ok(
    confirmedPlanResponse(
      { ...before, changed: false, approvalInvalidated: false },
      before,
      before,
    ),
  );
  const check = (row: unknown) =>
    reconcileCalendarPlan("/workspaces/one", before, desired, row);
  const server = { ...before, organizationId: "one" };
  assert.equal(check(server), "retry");
  assert.equal(check({ ...saved, organizationId: "one" }), "matched");
  assert.equal(
    reconcileCalendarPlan("/workspaces/one", before, before, server),
    "matched",
  );
  for (const other of [
    { ...server, revision: 9 },
    { ...server, status: "REVIEW" },
    { ...server, plannedAt: "2026-12-17T10:30:00.000Z" },
    { ...server, campaignId: null },
  ])
    assert.equal(check(other), "conflict");
  for (const unknown of [
    null,
    {},
    saved,
    { ...server, organizationId: "two" },
    { ...server, id: "other" },
    { ...server, plannedAt: undefined },
  ])
    assert.equal(check(unknown), "unknown");
});

test("CONTENT-01L: workflow checks require the same workspace, item, plan, revision and target status", () => {
  for (const target of [
    "REVIEW",
    "APPROVED",
    "DRAFT",
  ] as const satisfies readonly WorkflowTarget[]) {
    const before = {
      id: "a",
      revision: 3,
      status: target === "REVIEW" ? ("DRAFT" as const) : ("REVIEW" as const),
      plannedAt: null,
      campaignId: null,
    };
    const row = { ...before, organizationId: "one", status: target };
    const check = (value: unknown) =>
      reconcileCalendarWorkflow("/workspaces/one", before, target, value);
    assert.equal(check(row), "matched");
    for (const value of [
      null,
      {},
      { ...row, id: "b" },
      { ...row, organizationId: "two" },
    ])
      assert.equal(check(value), "unknown");
    for (const value of [
      { ...row, status: before.status },
      { ...row, revision: 4 },
      { ...row, campaignId: "b" },
    ])
      assert.equal(check(value), "conflict");
  }
});
