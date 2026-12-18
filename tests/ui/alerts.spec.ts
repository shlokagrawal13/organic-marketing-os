import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const organizations: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  try {
    if (organizations.length > 0) {
      await db.creditAccount.deleteMany({
        where: { organizationId: { in: organizations } },
      });
      await db.organization.deleteMany({
        where: { id: { in: organizations } },
      });
    }
    if (users.length > 0) {
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
  } finally {
    await db.$disconnect();
  }
});

async function setupUserSession(
  page: Page,
  orgId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT",
) {
  const user = await actor(orgId, role);
  users.push(user.id);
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
  return user;
}

test("ALERTS-01B: renders all 8 workspace alert signals, protects CREATOR financial data, exports CWE-1236 CSV, and preserves keyboard/a11y", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Alerts UI Workspace" },
  });
  organizations.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  await db.creditAccount.create({
    data: { organizationId: org.id, available: 0, reserved: 0 },
  });
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Alerts Video",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      createdBy: owner.id,
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: `rend-${randomUUID()}`,
      requestHash: "hash-ui-r",
      snapshot: {},
      options: {},
      status: "RUNNING",
      totalScenes: 1,
      heartbeatAt: new Date(Date.now() - 180_000),
    },
  });

  await page.goto("/");
  const bellTrigger = page.getByRole("button", { name: /Notifications/ });
  await expect(bellTrigger).toBeVisible();
  await bellTrigger.click();

  await expect(page.locator(".notification-stream-status")).toHaveText(
    "Live updates",
  );
  await page.getByRole("button", { name: "Workspace alerts" }).click();

  await expect(
    page.getByRole("heading", { name: "Workspace alerts", exact: true }),
  ).toBeVisible();
  const alertList = page.getByRole("list", {
    name: "Workspace operational alert signals",
  });
  await expect(alertList.locator("li")).toHaveCount(8);
  await expect(alertList).toContainText("Publishing failed");
  await expect(alertList).toContainText("Provider unavailable");
  await expect(alertList).toContainText("Credits low");
  await expect(alertList).toContainText("Payment failed");
  await expect(alertList).toContainText("Rendering stuck");
  await expect(alertList).toContainText("Analytics sync status");
  await expect(alertList).toContainText("Unusual API spend");
  await expect(alertList).toContainText("System health problem");

  // CSV export
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export alerts CSV", exact: true })
    .click();
  const downloaded = await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe("workspace-alerts.csv");
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const csvText = Buffer.concat(chunks).toString("utf8");
  expect(csvText.startsWith("\uFEFF")).toBe(true);
  expect(csvText).toContain("PUBLISHING_FAILED");
  expect(csvText).toContain("SYSTEM_HEALTH_PROBLEM");

  // Escape closes and restores focus cleanly to trigger
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Workspace alerts", exact: true }),
  ).toHaveCount(0);
  await expect(bellTrigger).toBeFocused();

  // Forced-colors & mobile 320px width check
  await page.setViewportSize({ width: 320, height: 720 });
  await bellTrigger.click();
  await page.getByRole("button", { name: "Workspace alerts" }).click();
  await expect(alertList.locator("li")).toHaveCount(8);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(mobileOverflow).toBeLessThanOrEqual(0);

  await page.emulateMedia({ forcedColors: "active" });
  const forcedBorder = await alertList
    .locator("li")
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopStyle);
  expect(forcedBorder).not.toBe("none");
  await page.emulateMedia({ forcedColors: "none" });

  // CREATOR sees RESTRICTED financial alerts
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupUserSession(page, org.id, "CREATOR");
  await page.goto("/");
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: "Workspace alerts" }).click();
  await expect(page.getByText("Restricted: 3", { exact: true })).toBeVisible();
});

test("ALERTS-01B-SEC: UI shows UNAVAILABLE on nullable/partial spend telemetry, preserves complete media spike, and hides details from EDITOR", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Alerts Spend Coverage UI Org" },
  });
  organizations.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const nowMs = Date.now();
  const gapJob = randomUUID();
  await db.aIJob.create({
    data: {
      id: gapJob,
      organizationId: org.id,
      actorId: owner.id,
      task: "SCRIPT",
      input: {},
      requestKey: `ui-gap-${randomUUID()}`,
      status: "SUCCEEDED",
      createdAt: new Date(nowMs - 30 * 60 * 1000),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: gapJob,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      estimatedCostUsd: null,
      latencyMs: 100,
      success: true,
      createdAt: new Date(nowMs - 30 * 60 * 1000),
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: `ui-mg-null-${randomUUID()}`,
      requestHash: "ui-m1",
      request: { kind: "image" },
      configuration: {},
      state: "SUCCEEDED",
      quotedCostUsd: 2.0,
      actualCostUsd: null,
      quotedCredits: 1,
      createdAt: new Date(nowMs - 30 * 60 * 1000),
    },
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: "Workspace alerts" }).click();

  const spendCard = page
    .getByRole("list", { name: "Workspace operational alert signals" })
    .locator("li", { hasText: "Unusual API spend" });
  await expect(spendCard).toContainText("UNAVAILABLE");
  await expect(spendCard).toContainText("AI coverage: 24h UNAVAILABLE (0/1)");
  await expect(spendCard).toContainText(
    "Media coverage: 24h UNAVAILABLE (0/1)",
  );

  // Add complete Media spike -> state flips to WARNING while still disclosing AI gap
  await db.mediaGeneration.deleteMany({ where: { organizationId: org.id } });
  await db.mediaGeneration.createMany({
    data: [
      {
        organizationId: org.id,
        actorId: owner.id,
        requestKey: `ui-mg-rec-${randomUUID()}`,
        requestHash: "ui-mr",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 4.0,
        actualCostUsd: 4.0,
        quotedCredits: 2,
        createdAt: new Date(nowMs - 30 * 60 * 1000),
      },
      {
        organizationId: org.id,
        actorId: owner.id,
        requestKey: `ui-mg-base-${randomUUID()}`,
        requestHash: "ui-mb",
        request: { kind: "image" },
        configuration: {},
        state: "SUCCEEDED",
        quotedCostUsd: 7.0,
        actualCostUsd: 7.0,
        quotedCredits: 2,
        createdAt: new Date(nowMs - 3 * 24 * 60 * 60 * 1000),
      },
    ],
  });

  await page
    .getByRole("button", { name: "Refresh alerts", exact: true })
    .click();
  await expect(spendCard).toContainText("WARNING");
  await expect(spendCard).toContainText("4x the prior 7-day daily average");

  // EDITOR role sees RESTRICTED with zero coverage or cost details exposed
  await setupUserSession(page, org.id, "EDITOR");
  await page.goto("/");
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: "Workspace alerts" }).click();
  await expect(spendCard).toContainText("RESTRICTED");
  await expect(spendCard).not.toContainText("4x");
  await expect(spendCard).not.toContainText("AI coverage:");
});
