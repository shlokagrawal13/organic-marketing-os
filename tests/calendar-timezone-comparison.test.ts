import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_COMPARISON_TIMEZONE,
  SUPPORTED_COMPARISON_TIMEZONES,
  buildTimezoneComparisonOptions,
  formatInstantInTimeZone,
  isSupportedComparisonTimeZone,
  parseStrictOffsetIsoInstant,
} from "../apps/web/app/calendar-timezone-helpers";
import type { ContentCalendarItem } from "../apps/web/app/content-calendar-helpers";

function makeItem(
  overrides: Partial<ContentCalendarItem> = {},
): ContentCalendarItem {
  return {
    id: overrides.id ?? "item-1",
    title: overrides.title ?? "Scheduled Video",
    platform: overrides.platform ?? "YouTube",
    format: overrides.format ?? "Video",
    status: overrides.status ?? "APPROVED",
    revision: overrides.revision ?? 2,
    campaignId: overrides.campaignId ?? null,
    campaignName: overrides.campaignName ?? null,
    plannedAt: overrides.plannedAt ?? null,
    scheduledFor: overrides.scheduledFor ?? null,
    scheduleStatus: overrides.scheduleStatus ?? null,
    currentSchedules: overrides.currentSchedules ?? [],
    historicalSchedules: overrides.historicalSchedules ?? [],
    approvedAt: overrides.approvedAt ?? "2026-10-30T10:00:00.000Z",
    structuralChecksPassed: true,
    detectedClaimCount: 0,
    hasApprovedRenderForRevision: true,
    hasPreparedIntent: true,
    claimReviewStatus: "NO_CLAIMS",
    approvalReady: true,
    publishReady: true,
    blockingReasons: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-30T10:00:00.000Z",
  };
}

describe("calendar-timezone-helpers", () => {
  test("validates supported IANA zones and defaults cleanly without locale inference", () => {
    assert.ok(SUPPORTED_COMPARISON_TIMEZONES.includes("UTC"));
    assert.ok(SUPPORTED_COMPARISON_TIMEZONES.includes("Asia/Kolkata"));
    assert.ok(SUPPORTED_COMPARISON_TIMEZONES.includes("America/New_York"));
    assert.ok(SUPPORTED_COMPARISON_TIMEZONES.includes("Asia/Kathmandu"));
    assert.equal(
      isSupportedComparisonTimeZone(DEFAULT_COMPARISON_TIMEZONE),
      true,
    );
    assert.equal(isSupportedComparisonTimeZone("Mars/Olympus"), false);
    assert.equal(isSupportedComparisonTimeZone("PST"), false);
    assert.equal(isSupportedComparisonTimeZone(""), false);
  });

  test("rejects malformed, naive, and impossible calendar instants", () => {
    assert.equal(parseStrictOffsetIsoInstant(null), null);
    assert.equal(parseStrictOffsetIsoInstant(""), null);
    assert.equal(parseStrictOffsetIsoInstant("2026-11-01T05:30:00"), null);
    assert.equal(parseStrictOffsetIsoInstant("2026-02-30T10:00:00Z"), null);
    assert.equal(parseStrictOffsetIsoInstant("2026-13-01T10:00:00Z"), null);
    assert.equal(parseStrictOffsetIsoInstant("not-a-date"), null);
    const parsed = parseStrictOffsetIsoInstant("2026-11-01T11:00:00+05:30");
    assert.ok(parsed);
    assert.equal(new Date(parsed.ms).toISOString(), "2026-11-01T05:30:00.000Z");
  });

  test("formats UTC, Asia/Kolkata (+05:30), non-hour offset (+05:45), day rollover, and New York DST gap/fold with distinct offsets", () => {
    // Day rollover: 2026-12-20T20:30:00Z -> next day 02:00:00 in Asia/Kolkata (+05:30), 02:15:00 in Asia/Kathmandu (+05:45)
    const utc = formatInstantInTimeZone("2026-12-20T20:30:00Z", "UTC");
    assert.ok(utc);
    assert.equal(utc.date, "2026-12-20");
    assert.equal(utc.time, "20:30:00");
    assert.equal(utc.offset, "UTC+00:00");
    assert.equal(utc.dayDeltaFromUtc, 0);

    const ist = formatInstantInTimeZone("2026-12-20T20:30:00Z", "Asia/Kolkata");
    assert.ok(ist);
    assert.equal(ist.date, "2026-12-21");
    assert.equal(ist.time, "02:00:00");
    assert.equal(ist.offset, "UTC+05:30");
    assert.equal(ist.dayDeltaFromUtc, 1);

    const npt = formatInstantInTimeZone(
      "2026-12-20T20:30:00Z",
      "Asia/Kathmandu",
    );
    assert.ok(npt);
    assert.equal(npt.date, "2026-12-21");
    assert.equal(npt.time, "02:15:00");
    assert.equal(npt.offset, "UTC+05:45");
    assert.equal(npt.dayDeltaFromUtc, 1);

    // Previous day rollover: 2026-12-20T02:00:00Z -> 2026-12-19 21:00:00 in New York (EST, UTC-05:00)
    const nyPrev = formatInstantInTimeZone(
      "2026-12-20T02:00:00Z",
      "America/New_York",
    );
    assert.ok(nyPrev);
    assert.equal(nyPrev.date, "2026-12-19");
    assert.equal(nyPrev.time, "21:00:00");
    assert.equal(nyPrev.offset, "UTC-05:00");
    assert.equal(nyPrev.dayDeltaFromUtc, -1);

    // New York DST spring-forward gap: 01:59:59 EST (UTC-05:00) jumps straight to 03:00:00 EDT (UTC-04:00)
    const beforeGap = formatInstantInTimeZone(
      "2026-03-08T06:59:59Z",
      "America/New_York",
    );
    const afterGap = formatInstantInTimeZone(
      "2026-03-08T07:00:00Z",
      "America/New_York",
    );
    assert.ok(beforeGap && afterGap);
    assert.equal(beforeGap.time, "01:59:59");
    assert.equal(beforeGap.offset, "UTC-05:00");
    assert.equal(afterGap.time, "03:00:00");
    assert.equal(afterGap.offset, "UTC-04:00");

    // New York DST fall-back fold: SAME wall time 01:30:00 appears TWICE with distinct offsets
    const foldFirst = formatInstantInTimeZone(
      "2026-11-01T05:30:00Z",
      "America/New_York",
    );
    const foldSecond = formatInstantInTimeZone(
      "2026-11-01T06:30:00Z",
      "America/New_York",
    );
    assert.ok(foldFirst && foldSecond);
    assert.equal(foldFirst.date, "2026-11-01");
    assert.equal(foldSecond.date, "2026-11-01");
    assert.equal(foldFirst.time, "01:30:00");
    assert.equal(foldSecond.time, "01:30:00");
    assert.equal(foldFirst.offset, "UTC-04:00");
    assert.equal(foldSecond.offset, "UTC-05:00");
    assert.equal(foldFirst.isRepeatedWallTime, true);
    assert.equal(foldSecond.isRepeatedWallTime, true);

    // Unsupported timezone rejected cleanly
    assert.equal(
      formatInstantInTimeZone("2026-12-20T20:30:00Z", "Invalid/Zone"),
      null,
    );
  });

  test("extracts current-revision schedule evidence only, distinguishes planned dates, and skips malformed or historical rows", () => {
    const items = [
      makeItem({
        id: "sched-1",
        title: "DST Fold Post",
        revision: 2,
        plannedAt: "2026-11-01T01:00:00Z",
        scheduledFor: "2026-11-01T05:30:00Z",
        scheduleStatus: "SCHEDULED",
        currentSchedules: [
          {
            evidenceScope: "CURRENT_REVISION",
            contentRevision: 2,
            dueAt: "2026-11-01T05:30:00Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
          },
          {
            evidenceScope: "CURRENT_REVISION",
            contentRevision: 2,
            dueAt: "2026-11-01T06:30:00Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
          },
          {
            // Stale revision must be excluded
            evidenceScope: "CURRENT_REVISION",
            contentRevision: 1,
            dueAt: "2026-11-01T07:30:00Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
          },
          {
            // Malformed instant must be skipped and counted
            evidenceScope: "CURRENT_REVISION",
            contentRevision: 2,
            dueAt: "2026-02-30T10:00:00Z",
            scheduleStatus: "SCHEDULED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
          },
        ],
        historicalSchedules: [
          {
            evidenceScope: "HISTORICAL_REVISION",
            contentRevision: 1,
            dueAt: "2026-10-25T10:00:00Z",
            scheduleStatus: "CANCELED",
            attemptStatus: null,
            attemptCompletedAt: null,
            matchesWindow: true,
          },
        ],
      }),
      makeItem({
        id: "plan-only",
        title: "Planned Draft Only",
        revision: 1,
        plannedAt: "2026-11-02T14:00:00Z",
        scheduledFor: null,
        scheduleStatus: null,
      }),
    ];

    const built = buildTimezoneComparisonOptions(items);
    assert.equal(built.scheduledOptions.length, 2);
    assert.equal(built.plannedOptions.length, 1);
    assert.equal(built.skippedInvalidCount, 1);
    assert.equal(built.scheduledOptions[0]?.dueAt, "2026-11-01T05:30:00Z");
    assert.equal(built.scheduledOptions[1]?.dueAt, "2026-11-01T06:30:00Z");
    assert.equal(built.plannedOptions[0]?.kind, "planned");
    assert.equal(built.scheduledOptions[0]?.kind, "scheduled");
  });
});
