import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  analyzeCalendarScheduleOverlaps,
  formatOverlapUtcInstant,
  parseExactIsoInstantMs,
} from "../apps/web/app/calendar-schedule-overlap-helpers";
import type {
  ContentCalendarItem,
  ContentCalendarResponse,
} from "../apps/web/app/content-calendar-helpers";

function makeItem(
  id: string,
  overrides: Partial<ContentCalendarItem> = {},
): ContentCalendarItem {
  return {
    id,
    title: `Post ${id}`,
    platform: "YouTube",
    format: "Video",
    status: "APPROVED",
    revision: 2,
    campaignId: null,
    campaignName: null,
    plannedAt: null,
    scheduledFor: "2026-12-20T10:00:00.000Z",
    scheduleStatus: "SCHEDULED",
    approvedAt: "2026-12-10T00:00:00.000Z",
    structuralChecksPassed: true,
    detectedClaimCount: 0,
    hasApprovedRenderForRevision: true,
    hasPreparedIntent: true,
    claimReviewStatus: "NO_CLAIMS",
    approvalReady: true,
    publishReady: true,
    blockingReasons: [],
    currentScheduleCount: 1,
    currentSchedules: [
      {
        contentRevision: 2,
        dueAt: "2026-12-20T10:00:00.000Z",
        scheduleStatus: "SCHEDULED",
        attemptStatus: null,
        attemptCompletedAt: null,
        matchesWindow: true,
        evidenceScope: "CURRENT_REVISION",
      },
    ],
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-15T00:00:00.000Z",
    ...overrides,
  };
}

function makeResponse(
  items: ContentCalendarItem[],
  overrides: Partial<ContentCalendarResponse> = {},
): ContentCalendarResponse {
  return {
    readOnly: true,
    window: {
      startDate: "2026-12-01T00:00:00.000Z",
      endDate: "2026-12-31T23:59:59.999Z",
    },
    summary: {
      totalInWindow: items.length,
      scheduledInWindowCount: items.length,
      byStatus: {
        DRAFT: 0,
        REVIEW: 0,
        APPROVED: items.length,
        ARCHIVED: 0,
      },
    },
    take: 25,
    nextCursor: null,
    items,
    ...overrides,
  };
}

describe("Batch D — Calendar schedule overlap review helpers", () => {
  it("content-calendar-panel.tsx mounts CalendarScheduleOverlapPanel and preserves existing calendar controls", () => {
    const source = readFileSync(
      resolve("apps/web/app/content-calendar-panel.tsx"),
      "utf8",
    );
    assert.match(source, /CalendarScheduleOverlapPanel/);
    assert.match(source, /Approval &amp; publish readiness/);
    assert.match(source, /Reset filters/);
  });

  it("normalizes exact ISO timestamps with offsets, DST transitions, midnight crossings, and distinguishes seconds/milliseconds", () => {
    const utc = parseExactIsoInstantMs("2026-12-20T04:30:00.000Z");
    const ist = parseExactIsoInstantMs("2026-12-20T10:00:00+05:30");
    assert.ok(utc && ist);
    assert.equal(utc.canonicalKey, ist.canonicalKey);

    // Midnight crossing equals same UTC instant
    const lateOffset = parseExactIsoInstantMs("2026-12-19T23:30:00-02:00");
    const nextUtc = parseExactIsoInstantMs("2026-12-20T01:30:00Z");
    assert.ok(lateOffset && nextUtc);
    assert.equal(lateOffset.canonicalKey, nextUtc.canonicalKey);

    // DST fall-back: same wall clock in -04:00 vs -05:00 are 1 hour apart!
    const edt = parseExactIsoInstantMs("2026-11-01T01:30:00-04:00");
    const est = parseExactIsoInstantMs("2026-11-01T01:30:00-05:00");
    assert.ok(edt && est);
    assert.notEqual(edt.canonicalKey, est.canonicalKey);
    assert.equal(est.instantMs - edt.instantMs, 3_600_000);

    // Same minute, different seconds or milliseconds must NOT collide
    const s0 = parseExactIsoInstantMs("2026-12-20T10:00:00.000Z");
    const s1 = parseExactIsoInstantMs("2026-12-20T10:00:01.000Z");
    const ms500 = parseExactIsoInstantMs("2026-12-20T10:00:00.500Z");
    assert.ok(s0 && s1 && ms500);
    assert.notEqual(s0.canonicalKey, s1.canonicalKey);
    assert.notEqual(s0.canonicalKey, ms500.canonicalKey);

    // Naive timestamp without timezone offset or impossible calendar date rejected
    assert.equal(parseExactIsoInstantMs("2026-12-20T10:00:00"), null);
    assert.equal(parseExactIsoInstantMs("2026-02-30T10:00:00Z"), null);
    assert.equal(parseExactIsoInstantMs("not-a-date"), null);

    assert.equal(
      formatOverlapUtcInstant(utc.instantMs, utc.canonicalKey),
      "2026-12-20 04:30:00 UTC",
    );
    assert.equal(
      formatOverlapUtcInstant(ms500.instantMs, ms500.canonicalKey),
      "2026-12-20 10:00:00.500 UTC",
    );
  });

  it("groups distinct active current-revision posts at the same platform & instant and excludes historical, canceled, failed, completed, stale, archived, planned-only, and self-duplicate schedules", () => {
    const items: ContentCalendarItem[] = [
      // Included pair #1: YouTube at 2026-12-20T10:00:00Z (one specified with +05:30 offset!)
      makeItem("yt-a", {
        title: "Launch Hindi नमस्ते",
        platform: "YouTube",
        currentScheduleCount: 2,
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
          // Duplicate schedule on same post at same instant must NOT create self-overlap
          {
            contentRevision: 2,
            dueAt: "2026-12-20T15:30:00+05:30",
            scheduleStatus: "CLAIMED",
            attemptStatus: "RESERVED",
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      makeItem("yt-b", {
        title: "Launch Japanese 日本語",
        platform: "YouTube",
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T15:30:00+05:30",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Duplicate item row in list (deduped)
      makeItem("yt-b", {
        title: "Launch Japanese 日本語",
        platform: "YouTube",
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T15:30:00+05:30",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Excluded: different platform at same instant
      makeItem("ig-other-platform", {
        platform: "Instagram",
      }),
      // Excluded: same minute, 1 second later
      makeItem("yt-diff-sec", {
        platform: "YouTube",
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:01.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Excluded: single post with 2 schedules at a different instant (no second post)
      makeItem("yt-self-only", {
        platform: "YouTube",
        currentScheduleCount: 2,
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-22T12:00:00Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
          {
            contentRevision: 2,
            dueAt: "2026-12-22T12:00:00.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Excluded: historical revision scope
      makeItem("yt-hist", {
        platform: "YouTube",
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "HISTORICAL_REVISION",
          },
        ],
      }),
      // Excluded: stale contentRevision
      makeItem("yt-stale-rev", {
        platform: "YouTube",
        revision: 3,
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Excluded: CONFIRMED (completed), CANCELED, REJECTED, NEEDS_REVIEW, attempt completed
      makeItem("yt-confirmed", {
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "CONFIRMED",
            attemptStatus: "CONFIRMED",
            attemptCompletedAt: "2026-12-20T10:00:05.000Z",
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      makeItem("yt-canceled", {
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "CANCELED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      makeItem("yt-failed-attempt", {
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: "REJECTED",
            attemptCompletedAt: "2026-12-20T10:00:02.000Z",
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      makeItem("yt-needs-review", {
        currentSchedules: [
          {
            contentRevision: 2,
            dueAt: "2026-12-20T10:00:00.000Z",
            scheduleStatus: "NEEDS_REVIEW",
            attemptStatus: "UNKNOWN",
            attemptCompletedAt: null,
            matchesWindow: true,
            evidenceScope: "CURRENT_REVISION",
          },
        ],
      }),
      // Excluded: archived item
      makeItem("yt-archived", {
        status: "ARCHIVED",
      }),
      // Excluded: planned-only item (no active current schedule)
      makeItem("yt-planned-only", {
        plannedAt: "2026-12-20T10:00:00.000Z",
        scheduledFor: null,
        scheduleStatus: null,
        currentScheduleCount: 0,
        currentSchedules: [],
      }),
    ];

    const res = makeResponse(items, {
      summary: {
        totalInWindow: items.length - 1, // deduped yt-b
        scheduledInWindowCount: items.length - 1,
        byStatus: {
          DRAFT: 0,
          REVIEW: 0,
          APPROVED: items.length - 2,
          ARCHIVED: 1,
        },
      },
    });
    const report = analyzeCalendarScheduleOverlaps(res);
    assert.equal(report.coverageStatus, "complete");
    assert.equal(report.groups.length, 1);
    assert.equal(report.distinctAffectedPostCount, 2);
    assert.deepEqual(
      report.groups[0]!.posts.map((p) => p.id),
      ["yt-a", "yt-b"],
    );
    assert.equal(report.groups[0]!.platform, "YouTube");
  });

  it("reports honest partial/unknown coverage on paged results, needsRefresh, truncated schedules, missing/malformed evidence, and bad windows", () => {
    // Paged response -> partial (loaded items only)
    const paged = analyzeCalendarScheduleOverlaps(
      makeResponse([makeItem("a")], {
        nextCursor: "cursor-2",
        summary: {
          totalInWindow: 10,
          scheduledInWindowCount: 10,
          byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 10, ARCHIVED: 0 },
        },
      }),
    );
    assert.equal(paged.coverageStatus, "partial");
    assert.equal(paged.isComplete, false);
    assert.equal(paged.groups.length, 0);

    // needsRefresh -> unknown coverage
    const stale = analyzeCalendarScheduleOverlaps(
      makeResponse([makeItem("a")]),
      {
        needsRefresh: true,
      },
    );
    assert.equal(stale.coverageStatus, "unknown");

    // Truncated currentSchedules (currentScheduleCount > currentSchedules.length) -> partial
    const truncated = analyzeCalendarScheduleOverlaps(
      makeResponse([makeItem("a", { currentScheduleCount: 12 })]),
    );
    assert.equal(truncated.coverageStatus, "partial");
    assert.equal(truncated.truncatedScheduleItemCount, 1);

    // Malformed timestamp / missing currentSchedules -> partial
    const bad = analyzeCalendarScheduleOverlaps(
      makeResponse([
        makeItem("missing-arr", { currentSchedules: undefined }),
        makeItem("bad-ts", {
          currentSchedules: [
            {
              contentRevision: 2,
              dueAt: "invalid-date",
              scheduleStatus: "SCHEDULED",
              attemptStatus: null,
              attemptCompletedAt: null,
              matchesWindow: true,
              evidenceScope: "CURRENT_REVISION",
            },
          ],
        }),
      ]),
    );
    assert.equal(bad.coverageStatus, "partial");
    assert.ok(bad.malformedEvidenceCount >= 1);
    assert.ok(bad.malformedItemCount >= 1);
  });

  it("handles large synthetic input (10,000 items) deterministically without pairwise blowup", () => {
    const items: ContentCalendarItem[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      const hour = String(Math.floor(i / 3600) % 24).padStart(2, "0");
      const min = String(Math.floor((i % 3600) / 60)).padStart(2, "0");
      const sec = String(i % 60).padStart(2, "0");
      // Pair every 500th item with its predecessor so we get exact deterministic overlap groups
      const pairIdx = i % 500 === 1 ? i - 1 : i;
      const pHour = String(Math.floor(pairIdx / 3600) % 24).padStart(2, "0");
      const pMin = String(Math.floor((pairIdx % 3600) / 60)).padStart(2, "0");
      const pSec = String(pairIdx % 60).padStart(2, "0");
      const dueAt = `2026-12-20T${pHour}:${pMin}:${pSec}.000Z`;
      items.push(
        makeItem(`item-${i}`, {
          platform: "YouTube",
          scheduledFor: dueAt,
          currentSchedules: [
            {
              contentRevision: 2,
              dueAt,
              scheduleStatus: "SCHEDULED",
              attemptStatus: null,
              attemptCompletedAt: null,
              matchesWindow: true,
              evidenceScope: "CURRENT_REVISION",
            },
          ],
        }),
      );
      void hour;
      void min;
      void sec;
    }
    const report = analyzeCalendarScheduleOverlaps(makeResponse(items));
    assert.equal(report.coverageStatus, "complete");
    assert.equal(report.groups.length, 20);
    assert.equal(report.distinctAffectedPostCount, 40);
  });
});
