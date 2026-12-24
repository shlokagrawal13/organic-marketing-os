import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  buildCommandCenterAlerts,
  computeWorkspaceOnboardingProgress,
  EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
} from "../../packages/core/onboarding";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedMultiOrgSession(
  page: Page,
  specs: Array<{
    name: string;
    role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
  }>,
) {
  await resetFixtureRateBudget();
  const created = [];
  for (const s of specs) {
    const org = await db.organization.create({
      data: { name: s.name, timezone: "Asia/Kolkata" },
    });
    orgs.push(org.id);
    created.push({ org, role: s.role });
  }
  const user = await actor(created[0]!.org.id, created[0]!.role);
  users.push(user.id);
  for (let i = 1; i < created.length; i += 1) {
    await db.membership.create({
      data: {
        organizationId: created[i]!.org.id,
        userId: user.id,
        role: created[i]!.role,
      },
    });
  }
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: user.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return { user, orgs: created.map((c) => c.org) };
}

function buildSyntheticCommandCenter(
  orgId: string,
  orgName: string,
  options?: {
    role?: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
    contentId?: string;
    title?: string;
    includeLowCredits?: boolean;
    includeConnectionAlert?: boolean;
    includeFailedJob?: boolean;
    includeUnknownPub?: boolean;
    partialCoverage?: boolean;
    zeroCounts?: boolean;
  },
) {
  const role = options?.role ?? "OWNER";
  const contentId =
    options?.contentId ?? "33333333-3333-4333-8333-333333333333";
  const title =
    options?.title ??
    "日本語 & हिन्दी launching superlongunbrokentokenidentifier0123456789abcdefghijklmnopqrstuvwxyz";
  const zero = Boolean(options?.zeroCounts);
  const onboarding = computeWorkspaceOnboardingProgress({
    profile: zero ? {} : { name: orgName, industry: "SaaS", products: "OS" },
    creativeDna: null,
    activeConnectionCount: zero ? 0 : 1,
    succeededStrategyCount: 0,
    approvedStrategyCount: 0,
    inFlightStrategyCount: 0,
    contentCount: zero ? 0 : 1,
    approvedContentCount: zero ? 0 : 1,
    preparedIntentsCount: 0,
    scheduledCount: 0,
    confirmedPublicationCount: 0,
  });
  const alerts = buildCommandCenterAlerts({
    role: options?.includeLowCredits && role === "ANALYST" ? "OWNER" : role,
    unknownAttemptCount: options?.includeUnknownPub ? 1 : 0,
    needsReviewScheduleCount: 0,
    failedAi7d: options?.includeFailedJob ? 1 : 0,
    failedMedia7d: 0,
    failedRender7d: 0,
    connectionAttentionCount: options?.includeConnectionAlert ? 1 : 0,
    creditMode: options?.includeLowCredits ? "credits" : "self_hosted",
    creditAvailable: options?.includeLowCredits ? 1 : 100,
    creditLowThreshold: 5,
    onboarding,
  });
  return {
    readOnly: true,
    organizationId: orgId,
    organizationName: orgName,
    today: { timezone: "Asia/Kolkata", localDate: "2026-12-23" },
    onboarding,
    todaysPlan: {
      scheduledTodayCount: zero ? 0 : 1,
      plannedTodayCount: 0,
      contentInReviewCount: 0,
      aiAwaitingReviewCount: 0,
      schedules: zero
        ? []
        : [
            {
              id: "22222222-2222-4222-8222-222222222222",
              dueAt: "2026-12-23T09:00:00.000Z",
              status: "SCHEDULED",
              platform: "YouTube",
              contentId,
              contentTitle: title,
            },
          ],
    },
    contentReady: {
      approvedContentCount: zero ? 0 : 1,
      approvedRenderCount: zero ? 0 : 1,
      preparedIntentsCount: 0,
      items: zero
        ? []
        : [
            {
              id: contentId,
              title,
              platform: "YouTube",
              revision: 1,
              updatedAt: "2026-12-22T15:30:00.000Z",
            },
          ],
    },
    alerts,
    timeSaved:
      role === "CLIENT"
        ? {
            availableForRole: false,
            reason:
              "Time saved operational telemetry is available to workspace staff roles only.",
          }
        : {
            availableForRole: true,
            benchmarkVersion: "2026-12-18.v1",
            ...(options?.partialCoverage
              ? {
                  coverage: {
                    complete: false,
                    truncatedSources: ["ai_jobs"],
                    metadataTruncated: false,
                    disclosure: "Window coverage is incomplete.",
                  },
                }
              : {}),
            window: { days: 30, startDay: "2026-11-24", endDay: "2026-12-23" },
            current: {
              estimatedManualMinutes: zero ? 0 : 120,
              measuredEstimatedManualMinutes: zero ? 0 : 90,
              unmeasuredEstimatedManualMinutes: zero ? 0 : 30,
              measuredOsMinutes: zero ? 0 : 10,
              signedMeasuredNetMinutes: zero ? 0 : 80,
              netTimeSavedMinutes: zero ? 0 : 80,
              positiveOnlySavedMinutes: zero ? 0 : 80,
              itemCount: zero ? 0 : 2,
              measuredTimingItems: zero ? 0 : 1,
              missingTimingItems: zero ? 0 : 1,
              timingCoveragePercent: zero ? 0 : 50,
              incompleteTiming: !zero,
              reusedSceneCount: 0,
            },
            comparison: {
              currentMinutes: zero ? 0 : 80,
              previousMinutes: 0,
              deltaMinutes: zero ? 0 : 80,
              deltaPercent: null,
              direction: "NO_BASELINE",
              incompleteCoverage: Boolean(options?.partialCoverage),
            },
            historical: {
              estimatedManualMinutes: zero ? 0 : 120,
              measuredEstimatedManualMinutes: zero ? 0 : 90,
              unmeasuredEstimatedManualMinutes: zero ? 0 : 30,
              measuredOsMinutes: zero ? 0 : 10,
              signedMeasuredNetMinutes: zero ? 0 : 80,
              netTimeSavedMinutes: zero ? 0 : 80,
              positiveOnlySavedMinutes: zero ? 0 : 80,
              itemCount: zero ? 0 : 2,
              measuredTimingItems: zero ? 0 : 1,
              missingTimingItems: zero ? 0 : 1,
              timingCoveragePercent: zero ? 0 : 50,
              incompleteTiming: !zero,
              reusedSceneCount: 0,
            },
          },
    externalMetrics: {
      available: false,
      reason: EXTERNAL_GROWTH_UNAVAILABLE_NOTICE,
    },
  };
}

test("Batch A, B & D: rejects mismatched/malformed 200s, redacts raw errors, keeps Retry outside role=alert with focus recovery, isolates delayed switch/401/403/404, and fits 320/375/768/desktop", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgs: createdOrgs } = await seedMultiOrgSession(page, [
    { name: "CC Alpha Studio", role: "OWNER" },
    { name: "CC Beta Studio", role: "OWNER" },
  ]);
  const orgA = createdOrgs[0]!;
  const orgB = createdOrgs[1]!;

  let alphaMode:
    | "wrongOrg"
    | "badError"
    | "deny403"
    | "deny401"
    | "missing404"
    | "valid"
    | "delayedValid" = "wrongOrg";
  let releaseDelayedAlpha: (() => void) | null = null;
  let alphaCalls = 0;

  await page.route(
    `**/api/workspaces/${orgA.id}/command-center`,
    async (route) => {
      alphaCalls += 1;
      if (alphaMode === "wrongOrg") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            buildSyntheticCommandCenter(orgB.id, "FOREIGN_ORG_LEAK", {
              title: "FOREIGN_CONTENT_SHOULD_NOT_SHOW",
            }),
          ),
        });
        return;
      }
      if (alphaMode === "badError") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "<b>Bearer sk-secret123456</b>\n    at ValueService.getCommandCenter (value.ts:900:1)",
            },
          }),
        });
        return;
      }
      if (alphaMode === "deny403") {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden secret" } }),
        });
        return;
      }
      if (alphaMode === "deny401") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Unauthorized" } }),
        });
        return;
      }
      if (alphaMode === "missing404") {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Workspace missing" } }),
        });
        return;
      }
      if (alphaMode === "delayedValid") {
        await new Promise<void>((resolve) => {
          releaseDelayedAlpha = resolve;
        });
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(
              buildSyntheticCommandCenter(orgA.id, orgA.name, {
                title: "STALE_ALPHA_RESPONSE",
              }),
            ),
          });
        } catch {
          // Expected abort on switch
        }
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          buildSyntheticCommandCenter(orgA.id, orgA.name, {
            partialCoverage: true,
            includeFailedJob: true,
            includeConnectionAlert: true,
            includeLowCredits: true,
          }),
        ),
      });
    },
  );

  await page.route(
    `**/api/workspaces/${orgB.id}/command-center`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          buildSyntheticCommandCenter(orgB.id, orgB.name, {
            title: "BETA_CURRENT_ITEM",
            zeroCounts: true,
          }),
        ),
      });
    },
  );

  // 1. Wrong organizationId in 200 response is rejected with zero partial leak
  await page.goto("/");
  await expect(
    page.getByText(
      "Workspace summary response was invalid and was not displayed.",
    ),
  ).toBeVisible();
  await expect(page.getByText("FOREIGN_CONTENT_SHOULD_NOT_SHOW")).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toHaveCount(0);

  // 2. Raw server error secrets, markup, and stack trace are sanitized; Retry is outside role=alert
  alphaMode = "badError";
  const retryBtn = page.getByRole("button", { name: "Try again", exact: true });
  await retryBtn.click();
  const errAlert = page
    .locator("main")
    .getByRole("alert")
    .filter({ hasText: "Could not load workspace readiness" });
  await expect(errAlert).toBeVisible();
  await expect(
    errAlert.getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(0);
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain("sk-secret123456");
  expect(bodyText).not.toContain("ValueService.getCommandCenter");
  expect(bodyText).not.toContain("<b>");

  // 3. Explicit Retry recovers cleanly and moves focus to onboarding heading (partial coverage shown!)
  alphaMode = "valid";
  await retryBtn.click();
  const onboardingHeading = page.getByRole("heading", {
    name: "Workspace onboarding journey",
    exact: true,
  });
  await expect(onboardingHeading).toBeVisible();
  await expect(onboardingHeading).toBeFocused();
  await expect(
    page.getByText(/Partial source coverage · No prior-period baseline/),
  ).toBeVisible();
  await expect(page.getByText(/Channel reach.*unavailable/i)).toBeVisible();

  // Check responsive reflow across 320, 375, 768, 1280 + dark mode + forced-colors + reduced motion
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(onboardingHeading).toBeVisible();
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(onboardingHeading).toBeVisible();
  await page.emulateMedia({
    forcedColors: "none",
    reducedMotion: "no-preference",
  });
  await page.setViewportSize({ width: 1280, height: 800 });

  // 4. Delayed Alpha response cannot overwrite Beta after workspace switch (zero counts on Beta verified)
  alphaMode = "delayedValid";
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  await expect(
    page.getByText(/No scheduled dispatches due today/i),
  ).toBeVisible();
  if (releaseDelayedAlpha) (releaseDelayedAlpha as () => void)();
  await page.waitForTimeout(200);
  await expect(page.getByText("STALE_ALPHA_RESPONSE")).toHaveCount(0);
  await expect(
    page.getByText(/No scheduled dispatches due today/i),
  ).toBeVisible();

  // 5. Access-loss 403, 404, 401 clear cards and omit Retry
  for (const [modeName, expectedText] of [
    ["deny403", "You do not have access to this workspace summary."],
    ["missing404", "This workspace is no longer available."],
    ["deny401", "Session expired. Please sign in again."],
  ] as const) {
    alphaMode = modeName;
    await page.getByLabel("Active workspace").selectOption(orgA.id);
    await expect(page.getByText(expectedText)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Workspace onboarding journey" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Try again", exact: true }),
    ).toHaveCount(0);
    await page.getByLabel("Active workspace").selectOption(orgB.id);
    await expect(
      page.getByText(/No scheduled dispatches due today/i),
    ).toBeVisible();
  }
  expect(alphaCalls).toBeGreaterThanOrEqual(5);
});

test("Batch C: suppresses restricted low-credits alert for ANALYST and operational alerts/time-saved for CLIENT; allows authorized keyboard navigation", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { user, orgs: createdOrgs } = await seedMultiOrgSession(page, [
    { name: "CC Role Studio", role: "ANALYST" },
  ]);
  const org = createdOrgs[0]!;

  // Seed one real content item so clicking Open navigates to real Content library item
  const realContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Authorized Content Target",
      platform: "YouTube",
      format: "video",
      status: "APPROVED",
      createdBy: user.id,
    },
  });

  // Simulate an older server sending an ANALYST a low_credits alert -> UI MUST hide it (credits is admin-only in shell)
  await page.route(
    `**/api/workspaces/${org.id}/command-center`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          buildSyntheticCommandCenter(org.id, org.name, {
            role: "ANALYST",
            contentId: realContent.id,
            title: realContent.title,
            includeLowCredits: true,
            includeFailedJob: true,
          }),
        ),
      });
    },
  );

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View credits", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText(/Low workspace credit balance/i)).toHaveCount(0);
  await expect(
    page.getByText(/1 failed job in the last 7 days/i),
  ).toBeVisible();

  // Keyboard Enter on unique aria-label opens real content in Content library
  const openBtn = page.getByRole("button", {
    name: `Open ${realContent.title}`,
    exact: true,
  });
  await openBtn.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "Content library" }),
  ).toBeVisible();

  // CLIENT: zero operational alerts, zero time-saved CTA, zero credits alert
  const clientUser = await actor(org.id, "CLIENT");
  users.push(clientUser.id);
  await page.unroute(`**/api/workspaces/${org.id}/command-center`);
  await page.route(
    `**/api/workspaces/${org.id}/command-center`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          buildSyntheticCommandCenter(org.id, org.name, {
            role: "CLIENT",
            contentId: realContent.id,
            title: realContent.title,
            includeLowCredits: false,
            includeFailedJob: false,
          }),
        ),
      });
    },
  );
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: clientUser.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open Time Saved engine" }),
  ).toHaveCount(0);
  await expect(
    page.getByText(/Time saved operational telemetry is available/i),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "View credits" })).toHaveCount(
    0,
  );
  await expect(page.getByText(/failed job/i)).toHaveCount(0);
});
