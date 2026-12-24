import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCommandCenterAlerts,
  computeWorkspaceOnboardingProgress,
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
} from "../packages/core/onboarding";
import {
  canAccessCommandCenterTarget,
  extractWorkspaceIdFromBase,
  filterAuthorizedCommandCenterAlerts,
  getCommandCenterErrorMessage,
  isCommandCenterAccessLossStatus,
  parseAndValidateCommandCenterResponse,
} from "../apps/web/app/command-center-helpers";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "99999999-9999-4999-8999-999999999999";

function makeValidPayload(overrides?: Record<string, unknown>) {
  const onboarding = computeWorkspaceOnboardingProgress({
    profile: {
      name: "Studio Café",
      industry: "Software",
      products: "Video OS",
      audience: "Creators",
      problems: "Slow edits",
      usp: "Unified flow",
      goals: "Steady growth",
      platforms: ["YouTube"],
    },
    creativeDna: { voice: "Clear", visualStyle: "Clean" },
    activeConnectionCount: 1,
    succeededStrategyCount: 1,
    approvedStrategyCount: 1,
    inFlightStrategyCount: 0,
    contentCount: 2,
    approvedContentCount: 1,
    preparedIntentsCount: 1,
    scheduledCount: 1,
    confirmedPublicationCount: 0,
  });

  const alerts = buildCommandCenterAlerts({
    role: "OWNER",
    unknownAttemptCount: 0,
    needsReviewScheduleCount: 0,
    failedAi7d: 1,
    failedMedia7d: 0,
    failedRender7d: 0,
    connectionAttentionCount: 1,
    creditMode: "credits",
    creditAvailable: 2,
    creditLowThreshold: 5,
    onboarding,
  });

  return {
    readOnly: true,
    organizationId: ORG_ID,
    organizationName: "Studio Café",
    today: {
      timezone: "Asia/Kolkata",
      localDate: "2026-12-23",
    },
    onboarding,
    todaysPlan: {
      scheduledTodayCount: 1,
      plannedTodayCount: 0,
      contentInReviewCount: 0,
      aiAwaitingReviewCount: 0,
      schedules: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          dueAt: "2026-12-23T09:00:00.000Z",
          status: "SCHEDULED",
          platform: "YouTube",
          contentId: "33333333-3333-4333-8333-333333333333",
          contentTitle: "日本語 & हिन्दी लॉन्च =SUM(A1:A2)",
        },
      ],
    },
    contentReady: {
      approvedContentCount: 1,
      approvedRenderCount: 1,
      preparedIntentsCount: 1,
      items: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          title: "Ready Video 🚀",
          platform: "YouTube",
          revision: 2,
          updatedAt: "2026-12-22T15:30:00.000Z",
        },
      ],
    },
    alerts,
    timeSaved: {
      availableForRole: true,
      benchmarkVersion: "2026-12-18.v1",
      coverage: {
        complete: false,
        truncatedSources: ["ai_jobs"],
        metadataTruncated: false,
        disclosure: "Window coverage is incomplete.",
      },
      window: {
        days: 30,
        startDay: "2026-11-24",
        endDay: "2026-12-23",
      },
      current: {
        estimatedManualMinutes: 120,
        measuredEstimatedManualMinutes: 90,
        unmeasuredEstimatedManualMinutes: 30,
        measuredOsMinutes: 10,
        signedMeasuredNetMinutes: 80,
        netTimeSavedMinutes: 80,
        positiveOnlySavedMinutes: 80,
        itemCount: 2,
        measuredTimingItems: 1,
        missingTimingItems: 1,
        timingCoveragePercent: 50,
        incompleteTiming: true,
        reusedSceneCount: 1,
      },
      comparison: {
        currentMinutes: 80,
        previousMinutes: 0,
        deltaMinutes: 80,
        deltaPercent: null,
        direction: "NO_BASELINE",
        incompleteCoverage: true,
      },
      historical: {
        estimatedManualMinutes: 120,
        measuredEstimatedManualMinutes: 90,
        unmeasuredEstimatedManualMinutes: 30,
        measuredOsMinutes: 10,
        signedMeasuredNetMinutes: 80,
        netTimeSavedMinutes: 80,
        positiveOnlySavedMinutes: 80,
        itemCount: 2,
        measuredTimingItems: 1,
        missingTimingItems: 1,
        timingCoveragePercent: 50,
        incompleteTiming: true,
        reusedSceneCount: 1,
      },
    },
    externalMetrics: {
      available: false,
      reason: EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
    },
    ...overrides,
  };
}

test("extractWorkspaceIdFromBase and fixed error mapping never leak raw errors", () => {
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}`), ORG_ID);
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/${ORG_ID}/extra`), null);
  assert.equal(extractWorkspaceIdFromBase(`/workspaces/../etc`), null);
  assert.equal(extractWorkspaceIdFromBase(`/other/${ORG_ID}`), null);

  assert.equal(isCommandCenterAccessLossStatus(401), true);
  assert.equal(isCommandCenterAccessLossStatus(403), true);
  assert.equal(isCommandCenterAccessLossStatus(404), true);
  assert.equal(isCommandCenterAccessLossStatus(500), false);
  assert.equal(isCommandCenterAccessLossStatus(undefined), false);

  assert.equal(
    getCommandCenterErrorMessage(401),
    "Session expired. Please sign in again.",
  );
  assert.equal(
    getCommandCenterErrorMessage(403),
    "You do not have access to this workspace summary.",
  );
  assert.equal(
    getCommandCenterErrorMessage(404),
    "This workspace is no longer available.",
  );
  assert.equal(
    getCommandCenterErrorMessage(503),
    "Could not load workspace readiness and time saved summary.",
  );
});

test("parseAndValidateCommandCenterResponse accepts valid responses (including zero, null, multilingual, partial coverage) and rejects mismatched/malformed/private payloads", () => {
  const valid = parseAndValidateCommandCenterResponse(makeValidPayload(), {
    organizationId: ORG_ID,
    role: "OWNER",
  });
  assert.equal(valid.organizationId, ORG_ID);
  assert.equal(valid.timeSaved.availableForRole, true);
  if (valid.timeSaved.availableForRole) {
    assert.equal(valid.timeSaved.comparison.deltaPercent, null);
  }
  assert.equal(valid.externalMetrics.available, false);

  // CLIENT with availableForRole=false and zero counts passes cleanly
  const clientPayload = makeValidPayload({
    timeSaved: {
      availableForRole: false,
      reason:
        "Time saved operational telemetry is available to workspace staff roles only.",
    },
    alerts: [],
  });
  const parsedClient = parseAndValidateCommandCenterResponse(clientPayload, {
    organizationId: ORG_ID,
    role: "CLIENT",
  });
  assert.equal(parsedClient.timeSaved.availableForRole, false);

  // All-done onboarding with nextMilestone=null passes
  const allDoneOnboarding = computeWorkspaceOnboardingProgress({
    profile: {
      name: "Studio",
      industry: "Software",
      products: "OS",
      audience: "Creators",
      problems: "Time",
      usp: "Unified",
      goals: "Growth",
      platforms: ["YouTube"],
    },
    creativeDna: { voice: "Calm", visualStyle: "Crisp" },
    activeConnectionCount: 1,
    succeededStrategyCount: 1,
    approvedStrategyCount: 1,
    inFlightStrategyCount: 0,
    contentCount: 1,
    approvedContentCount: 1,
    preparedIntentsCount: 1,
    scheduledCount: 1,
    confirmedPublicationCount: 1,
  });
  assert.equal(allDoneOnboarding.nextMilestone, null);
  const parsedDone = parseAndValidateCommandCenterResponse(
    makeValidPayload({ onboarding: allDoneOnboarding, alerts: [] }),
    { organizationId: ORG_ID, role: "OWNER" },
  );
  assert.equal(parsedDone.onboarding.nextMilestone, null);

  // Negative cases: each must fail closed
  const base = makeValidPayload();
  const badCases: Array<[string, unknown, string]> = [
    [
      "wrong organizationId",
      { ...base, organizationId: OTHER_ORG_ID },
      "OWNER",
    ],
    ["readOnly false", { ...base, readOnly: false }, "OWNER"],
    [
      "mixed workspace preview",
      {
        ...base,
        contentReady: {
          ...base.contentReady,
          items: [
            { ...base.contentReady.items[0], organizationId: OTHER_ORG_ID },
          ],
        },
      },
      "OWNER",
    ],
    [
      "too many ready items",
      {
        ...base,
        contentReady: {
          ...base.contentReady,
          approvedContentCount: 6,
          items: Array.from({ length: 6 }, (_, i) => ({
            ...base.contentReady.items[0],
            id: "ready-" + i,
          })),
        },
      },
      "OWNER",
    ],
    [
      "too many schedules",
      {
        ...base,
        todaysPlan: {
          ...base.todaysPlan,
          scheduledTodayCount: 7,
          schedules: Array.from({ length: 7 }, (_, i) => ({
            ...base.todaysPlan.schedules[0],
            id: "scheduled-" + i,
          })),
        },
      },
      "OWNER",
    ],
    ["missing organizationName", { ...base, organizationName: "" }, "OWNER"],
    [
      "invalid timezone",
      { ...base, today: { timezone: "Mars/Olympus", localDate: "2026-12-23" } },
      "OWNER",
    ],
    [
      "invalid calendar localDate",
      { ...base, today: { timezone: "UTC", localDate: "2026-02-31" } },
      "OWNER",
    ],
    [
      "onboarding completed > total",
      {
        ...base,
        onboarding: { ...base.onboarding, completedCount: 99 },
      },
      "OWNER",
    ],
    [
      "milestone invalid targetView",
      {
        ...base,
        onboarding: {
          ...base.onboarding,
          milestones: [
            { ...base.onboarding.milestones[0]!, targetView: "platform" },
            ...base.onboarding.milestones.slice(1),
          ],
        },
      },
      "OWNER",
    ],
    [
      "duplicate milestone id",
      {
        ...base,
        onboarding: {
          ...base.onboarding,
          milestones: [
            base.onboarding.milestones[0]!,
            base.onboarding.milestones[0]!,
          ],
        },
      },
      "OWNER",
    ],
    [
      "schedules exceed scheduledTodayCount",
      {
        ...base,
        todaysPlan: { ...base.todaysPlan, scheduledTodayCount: 0 },
      },
      "OWNER",
    ],
    [
      "schedule unsafe contentId traversal",
      {
        ...base,
        todaysPlan: {
          ...base.todaysPlan,
          schedules: [
            { ...base.todaysPlan.schedules[0]!, contentId: "../secret" },
          ],
        },
      },
      "OWNER",
    ],
    [
      "schedule invalid dueAt",
      {
        ...base,
        todaysPlan: {
          ...base.todaysPlan,
          schedules: [
            { ...base.todaysPlan.schedules[0]!, dueAt: "not-a-date" },
          ],
        },
      },
      "OWNER",
    ],
    [
      "contentReady revision zero",
      {
        ...base,
        contentReady: {
          ...base.contentReady,
          items: [{ ...base.contentReady.items[0]!, revision: 0 }],
        },
      },
      "OWNER",
    ],
    [
      "alert invalid severity",
      {
        ...base,
        alerts: [{ ...base.alerts[0]!, severity: "emergency" }],
      },
      "OWNER",
    ],
    [
      "alert invalid targetView",
      {
        ...base,
        alerts: [{ ...base.alerts[0]!, targetView: "https://evil.test" }],
      },
      "OWNER",
    ],
    ["CLIENT receiving timeSaved availableForRole=true", base, "CLIENT"],
    [
      "timeSaved non-finite metric",
      {
        ...base,
        timeSaved: {
          ...base.timeSaved,
          current: { ...base.timeSaved.current, netTimeSavedMinutes: Infinity },
        },
      },
      "OWNER",
    ],
    [
      "timeSaved measuredTimingItems + missingTimingItems !== itemCount",
      {
        ...base,
        timeSaved: {
          ...base.timeSaved,
          current: { ...base.timeSaved.current, measuredTimingItems: 2 },
        },
      },
      "OWNER",
    ],
    [
      "forbidden private key leaked anywhere",
      {
        ...base,
        alerts: [{ ...base.alerts[0]!, accessTokenCiphertext: "secret" }],
      },
      "OWNER",
    ],
    ["null payload", null, "OWNER"],
    ["array payload", [], "OWNER"],
  ];

  for (const [label, payload, role] of badCases) {
    assert.throws(
      () =>
        parseAndValidateCommandCenterResponse(payload, {
          organizationId: ORG_ID,
          role,
        }),
      undefined,
      `Expected rejection for: ${label}`,
    );
  }
});

test("filterAuthorizedCommandCenterAlerts and target role guards block credits/connections/telemetry leaks", () => {
  const payload = makeValidPayload();
  // Seed all alert types directly
  const allAlerts = [
    {
      id: "a-unknown",
      code: "publication_unknown" as const,
      severity: "critical" as const,
      title: "Unknown attempt",
      detail: "Check calendar",
      count: 1,
      targetView: "calendar" as const,
      actionLabel: "Inspect calendar",
    },
    {
      id: "a-failed",
      code: "failed_jobs_recent" as const,
      severity: "warning" as const,
      title: "Failed job",
      detail: "Inspect",
      count: 1,
      targetView: "video" as const,
      actionLabel: "Review jobs",
    },
    {
      id: "a-conn",
      code: "connection_attention" as const,
      severity: "warning" as const,
      title: "Connection expiring",
      detail: "Reconnect",
      count: 1,
      targetView: "integrations" as const,
      actionLabel: "Open connections",
    },
    {
      id: "a-credits",
      code: "low_credits" as const,
      severity: "warning" as const,
      title: "Low credits",
      detail: "2 left",
      count: 2,
      targetView: "credits" as const,
      actionLabel: "View credits",
    },
    {
      id: "a-onboard",
      code: "onboarding_next_step" as const,
      severity: "info" as const,
      title: "Next step",
      detail: "Complete profile",
      count: 1,
      targetView: "brand" as const,
      actionLabel: "Set up business",
    },
  ];
  assert.ok(payload.alerts.length >= 1);

  assert.deepEqual(
    filterAuthorizedCommandCenterAlerts(allAlerts, "OWNER").map((a) => a.id),
    ["a-unknown", "a-failed", "a-conn", "a-credits", "a-onboard"],
  );
  assert.deepEqual(
    filterAuthorizedCommandCenterAlerts(allAlerts, "ADMIN").map((a) => a.id),
    ["a-unknown", "a-failed", "a-conn", "a-credits", "a-onboard"],
  );
  // ANALYST cannot open Credits & usage (workspace.tsx admin-only) or connection_attention
  assert.deepEqual(
    filterAuthorizedCommandCenterAlerts(allAlerts, "ANALYST").map((a) => a.id),
    ["a-unknown", "a-failed", "a-onboard"],
  );
  assert.deepEqual(
    filterAuthorizedCommandCenterAlerts(allAlerts, "EDITOR").map((a) => a.id),
    ["a-unknown", "a-failed", "a-onboard"],
  );
  assert.deepEqual(
    filterAuthorizedCommandCenterAlerts(allAlerts, "CLIENT").map((a) => a.id),
    ["a-onboard"],
  );

  assert.equal(canAccessCommandCenterTarget("credits", "OWNER"), true);
  assert.equal(canAccessCommandCenterTarget("credits", "ADMIN"), true);
  assert.equal(canAccessCommandCenterTarget("credits", "ANALYST"), false);
  assert.equal(canAccessCommandCenterTarget("credits", "CLIENT"), false);
  assert.equal(canAccessCommandCenterTarget("time-saved", "ANALYST"), true);
  assert.equal(canAccessCommandCenterTarget("time-saved", "CLIENT"), false);
});
