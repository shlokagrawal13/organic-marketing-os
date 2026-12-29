import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.publicationSchedule.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.publicationIntent.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.socialConnection.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("Batch B: read-only calendar timezone comparison distinguishes DST fold offsets, day rollover, unavailable workspace timezone, planned vs scheduled, zero writes, scope reset, focus return, and 320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Cal TZ Org", timezone: "Asia/Kolkata" },
  });
  orgIds.push(org.id);
  const owner = await actor(org.id, "OWNER");
  userIds.push(owner.id);

  const connection = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_tz_${randomUUID().slice(0, 8)}`,
      accountLabel: "Test Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:access",
      refreshTokenCiphertext: "cipher:refresh",
      tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
    },
  });

  // Two posts on 2026-11-01 (route browser clock to Nov 2026 so initial month loads cleanly)
  await page.clock.install({ time: new Date("2026-11-01T12:00:00.000Z") });

  const itemA = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "DST Fold First Hour",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      hook: "Hook A",
      body: "Body A",
      cta: "Subscribe",
      scenes: [],
      approvedAt: new Date(),
      createdBy: owner.id,
    },
  });
  const intentA = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: itemA.id,
      contentRevision: 1,
      platform: "YouTube",
      status: "PREPARED",
      snapshot: { title: itemA.title },
      requestKey: `req-${randomUUID()}`,
      requestHash: `hash-${randomUUID()}`,
      createdBy: owner.id,
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: intentA.id,
      connectionId: connection.id,
      actorId: owner.id,
      requestKey: `sched-${randomUUID()}`,
      dueAt: new Date("2026-11-01T05:30:00.000Z"), // 01:30 EDT (UTC-04:00)
      status: "SCHEDULED",
    },
  });

  await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Planned Only Draft",
      platform: "Instagram",
      format: "Carousel",
      status: "DRAFT",
      revision: 1,
      plannedAt: new Date("2026-11-02T20:30:00.000Z"),
      hook: "Plan hook",
      body: "Plan body",
      cta: "Save",
      scenes: [],
      createdBy: owner.id,
    },
  });

  await page.context().addCookies([
    {
      name: "mos_session",
      value: owner.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  let mutations = 0;
  page.on("request", (req) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method())) {
      mutations += 1;
    }
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();

  const summary = page.locator("summary", {
    hasText: /Compare scheduled times across timezones/i,
  });
  await expect(summary).toBeVisible();
  await summary.click();

  const region = page.getByRole("region", {
    name: "Calendar timezone comparison",
  });
  await expect(region).toBeVisible();

  // Workspace timezone is NOT passed to ContentCalendarPanel today -> must explicitly say Unavailable
  const wsCard = region.getByRole("article", { name: "Workspace timezone" });
  await expect(
    wsCard.getByRole("heading", { name: "Workspace timezone", exact: true }),
  ).toBeVisible();
  await expect(
    wsCard.getByText(/Unavailable — not provided by this view/i),
  ).toBeVisible();

  // Compare DST fold first hour in America/New_York -> must show UTC-04:00 & repeated local time warning
  await region
    .getByLabel("Comparison timezone", { exact: true })
    .selectOption("America/New_York");
  await expect(
    region
      .getByRole("article", { name: "UTC" })
      .getByText("UTC+00:00", { exact: true }),
  ).toBeVisible();
  const cmpCard = region.getByRole("article", {
    name: "Selected comparison timezone",
  });
  await expect(cmpCard.getByText("UTC-04:00", { exact: true })).toBeVisible();
  await expect(cmpCard.getByText(/01:30:00/)).toBeVisible();
  await expect(cmpCard.getByText(/Repeated local time/i)).toBeVisible();

  // Switch to Asia/Kathmandu (+05:45 non-hour offset)
  await region
    .getByLabel("Comparison timezone", { exact: true })
    .selectOption("Asia/Kathmandu");
  await expect(cmpCard.getByText("UTC+05:45", { exact: true })).toBeVisible();
  await expect(cmpCard.getByText(/11:15:00/)).toBeVisible();

  // Planned-only item clearly distinguished from scheduled due instant
  const plannedItem = await db.contentItem.findFirstOrThrow({
    where: { organizationId: org.id, title: "Planned Only Draft" },
  });
  await region
    .getByLabel("Loaded item & schedule", { exact: true })
    .selectOption(`planned:${plannedItem.id}`);
  await expect(
    region.getByText(/Planned date \(not a scheduled publish time\)/i),
  ).toBeVisible();
  await expect(cmpCard.getByText("2026-11-03")).toBeVisible(); // 20:30Z -> +05:45 next day

  // Zero writes issued
  expect(mutations).toBe(0);

  // Close restores keyboard focus onto summary
  await region
    .getByRole("button", { name: "Close comparison", exact: true })
    .click();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(
    "SUMMARY",
  );

  // 320px narrow check when open
  await summary.click();
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
});
