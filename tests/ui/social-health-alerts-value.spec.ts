import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { YOUTUBE_UPLOAD_SCOPE } from "../../apps/web/app/social-channel-helpers";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  try {
    if (orgs.length > 0) {
      await db.organization.deleteMany({ where: { id: { in: orgs } } });
    }
    if (users.length > 0) {
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
  } finally {
    await db.$disconnect();
  }
});

async function setupMultiOrgSession(
  page: Page,
  specs: Array<{
    name: string;
    role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
  }>,
) {
  await resetFixtureRateBudget();
  const created = [];
  for (const spec of specs) {
    const org = await db.organization.create({
      data: { name: spec.name, timezone: "Asia/Kolkata" },
    });
    orgs.push(org.id);
    created.push({ org, role: spec.role });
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

test("SOCIAL-HEALTH-01 UI: mixed health, 0 connections, expired-only, separated AI/channel pills, keyboard Connections nav, and 320px multilingual layout", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { orgs: createdOrgs } = await setupMultiOrgSession(page, [
    { name: "日本語 & हिन्दी Social Health Alpha", role: "OWNER" },
    { name: "Zero Connections Org", role: "OWNER" },
    { name: "Expired Only Org", role: "OWNER" },
  ]);
  const [mixedOrg, zeroOrg, expiredOrg] = createdOrgs;
  const nowMs = Date.now();
  const h = 60 * 60 * 1000;

  await db.socialConnection.createMany({
    data: [
      {
        organizationId: mixedOrg!.id,
        provider: "YOUTUBE",
        externalAccountId: `ui-ext-1-${randomUUID()}`,
        accountLabel: "UI_PRIVATE_LABEL_1",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-ui-1",
        tokenExpiresAt: new Date(nowMs + 12 * h),
        refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
      },
      {
        organizationId: mixedOrg!.id,
        provider: "YOUTUBE",
        externalAccountId: `ui-ext-2-${randomUUID()}`,
        accountLabel: "UI_PRIVATE_LABEL_2",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-ui-2",
        tokenExpiresAt: new Date(nowMs + 72 * h),
        refreshTokenExpiresAt: new Date(nowMs - 1_000),
      },
      {
        organizationId: mixedOrg!.id,
        provider: "YOUTUBE",
        externalAccountId: `ui-ext-3-${randomUUID()}`,
        accountLabel: "UI_PRIVATE_LABEL_3",
        scopes: ["https://www.googleapis.com/auth/youtube.readonly"],
        accessTokenCiphertext: "enc-ui-3",
        tokenExpiresAt: new Date(nowMs + 72 * h),
      },
      {
        organizationId: expiredOrg!.id,
        provider: "YOUTUBE",
        externalAccountId: `ui-exp-${randomUUID()}`,
        accountLabel: "UI_EXPIRED_ONLY_LABEL",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-ui-exp",
        tokenExpiresAt: new Date(nowMs - 1_000),
        refreshTokenExpiresAt: new Date(nowMs + 10 * 24 * h),
      },
    ],
  });

  await page.goto("/");
  const readinessCard = page.locator("section", {
    has: page.getByRole("heading", { name: "Channel readiness" }),
  });
  await expect(readinessCard).toBeVisible();
  await expect(readinessCard).toContainText("Linked: 3");
  await expect(readinessCard).toContainText("Locally eligible: 1");
  await expect(readinessCard).toContainText("Needs attention: 2");
  await expect(readinessCard).toContainText("Expiring within 48h: 1");
  await expect(readinessCard).toContainText("1 grant expired");
  await expect(readinessCard).toContainText(
    "1 missing YouTube upload permission",
  );
  await expect(readinessCard).not.toContainText("UI_PRIVATE_LABEL_");

  // Alerts panel shows separated AI circuits vs channel readiness
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: "Workspace alerts" }).click();
  const providerCard = page
    .getByRole("list", { name: "Workspace operational alert signals" })
    .locator("li", { hasText: "Provider unavailable" });
  await expect(providerCard).toBeVisible();
  await expect(providerCard).toContainText("AI circuits:");
  await expect(providerCard).toContainText("Channels linked: 3");
  await expect(providerCard).toContainText("Locally eligible: 1");
  await expect(providerCard).toContainText("Needs attention: 2");
  await expect(providerCard).toContainText("Expiring within 48h: 1");
  await expect(providerCard).not.toContainText("require no re-auth");
  await expect(providerCard).not.toContainText("in Settings");
  await page.keyboard.press("Escape");

  // Keyboard navigation to Connections from Command Center
  const openBtn = readinessCard.getByRole("button", {
    name: /Open Connections/,
  });
  await openBtn.focus();
  await expect(openBtn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Connections", exact: true }),
  ).toBeVisible();

  // Switch back to Command center and check 320px multilingual + forced-colors
  await page
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(readinessCard).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.emulateMedia({ forcedColors: "active" });
  const borderStyle = await readinessCard.evaluate(
    (el) => getComputedStyle(el).borderTopStyle,
  );
  expect(borderStyle).not.toBe("none");
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Switch to Zero Connections Org
  const switcher = page.getByRole("combobox", { name: "Active workspace" });
  await switcher.selectOption(zeroOrg!.id);
  await expect(readinessCard).toContainText("Linked: 0");
  await expect(readinessCard).toContainText("No channel linked");

  // Switch to Expired Only Org
  await switcher.selectOption(expiredOrg!.id);
  await expect(readinessCard).toContainText("Linked: 1");
  await expect(readinessCard).toContainText("Locally eligible: 0");
  await expect(readinessCard).toContainText("Needs attention: 1");
  await expect(readinessCard).toContainText(
    "1 access token expired or missing",
  );
  await expect(readinessCard).toContainText(
    "Expired access does not confirm provider revocation",
  );
});

test("SOCIAL-HEALTH-01 UI: retry recovery, 401/403/404 access loss clearing, and stale workspace switch protection", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { orgs: createdOrgs } = await setupMultiOrgSession(page, [
    { name: "Alpha Switch Org", role: "OWNER" },
    { name: "Beta Switch Org", role: "OWNER" },
  ]);
  const [alphaOrg, betaOrg] = createdOrgs;

  // 1. Transient 500 -> Retry -> Success with focus restored to onboarding heading
  let alphaCalls = 0;
  await page.route(
    `**/workspaces/${alphaOrg!.id}/command-center`,
    async (route) => {
      alphaCalls += 1;
      if (alphaCalls === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ message: "raw internal stack leak" }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.goto("/");
  await expect(
    page.getByText(
      "Could not load workspace readiness and time saved summary.",
    ),
  ).toBeVisible();
  await expect(page.getByText("raw internal stack leak")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "Channel readiness" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toBeFocused();
  await page.unroute(`**/workspaces/${alphaOrg!.id}/command-center`);

  // 2. Stale delayed Alpha response never overwrites Beta
  let markAlphaArrived!: () => void;
  let releaseAlpha!: () => void;
  let markAlphaFulfilled!: () => void;
  const alphaArrived = new Promise<void>((resolve) => {
    markAlphaArrived = resolve;
  });
  const alphaGate = new Promise<void>((resolve) => {
    releaseAlpha = resolve;
  });
  const alphaFulfilled = new Promise<void>((resolve) => {
    markAlphaFulfilled = resolve;
  });
  await page.route(
    `**/workspaces/${alphaOrg!.id}/command-center`,
    async (route) => {
      markAlphaArrived();
      await alphaGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: alphaOrg!.id,
          organizationName: "Alpha Stale",
          today: { timezone: "UTC", localDate: "2026-12-30" },
          onboarding: {
            completedCount: 0,
            totalCount: 0,
            percent: 0,
            nextMilestone: null,
            milestones: [],
          },
          todaysPlan: {
            scheduledTodayCount: 0,
            plannedTodayCount: 0,
            contentInReviewCount: 0,
            aiAwaitingReviewCount: 0,
            schedules: [],
          },
          contentReady: {
            approvedContentCount: 0,
            approvedRenderCount: 0,
            preparedIntentsCount: 0,
            items: [],
          },
          alerts: [],
          socialHealth: {
            availableForRole: true,
            organizationId: alphaOrg!.id,
            evaluatedAt: new Date().toISOString(),
            liveVerified: false,
            expiringWindowHours: 48,
            linkedCount: 99,
            locallyEligibleCount: 99,
            needsAttentionCount: 0,
            expiringSoonCount: 0,
            unknownRefreshExpiryCount: 0,
            reasons: {
              unsupportedProvider: 0,
              refreshUncertain: 0,
              grantExpired: 0,
              accessTokenExpired: 0,
              missingUploadScope: 0,
            },
          },
          timeSaved: { availableForRole: false, reason: "n/a" },
          externalMetrics: { available: false, reason: "n/a" },
        }),
      });
      markAlphaFulfilled();
    },
  );
  await page.goto("/");
  await alphaArrived;
  await page
    .getByRole("combobox", { name: "Active workspace" })
    .selectOption(betaOrg!.id);
  const readinessCard = page.locator("section", {
    has: page.getByRole("heading", { name: "Channel readiness" }),
  });
  await expect(readinessCard).toContainText("Linked: 0");
  releaseAlpha();
  await alphaFulfilled;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(readinessCard).toContainText("Linked: 0");
  await expect(readinessCard).not.toContainText("Linked: 99");
  await page.unroute(`**/workspaces/${alphaOrg!.id}/command-center`);

  // 3. 401/403/404 access loss clears Channel readiness and hides Retry button
  for (const [status, expectedText] of [
    [403, "You do not have access to this workspace summary."],
    [404, "This workspace is no longer available."],
    [401, "Session expired. Please sign in again."],
  ] as const) {
    await page.route(
      `**/workspaces/${betaOrg!.id}/command-center`,
      async (route) => {
        await route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ message: "secret" }),
        });
      },
    );
    await page.goto("/");
    await page
      .getByRole("combobox", { name: "Active workspace" })
      .selectOption(betaOrg!.id);
    await expect(page.getByText(expectedText)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Channel readiness" }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(
      0,
    );
    await page.unroute(`**/workspaces/${betaOrg!.id}/command-center`);
  }
});
