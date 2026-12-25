import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

function utcDaysAgo(days: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - days,
      12,
      0,
      0,
      0,
    ),
  );
}

function calDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function openResearchAs(
  page: Page,
  orgId: string,
  role: Parameters<typeof actor>[1] = "OWNER",
) {
  await resetFixtureRateBudget();
  const user = await actor(orgId, role);
  users.push(user.id);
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
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Research", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".research-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  return user;
}

test("RESEARCH-01L browser: compares windows, distinguishes missing vs zero, isolates seasonalElapsed/historical/unreviewed, preserves unsaved edits on drill-down, rejects stale responses, supports 320px dark mode & retry", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Trend UI Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const currDate = utcDaysAgo(3);
  const baseDate = utcDaysAgo(18);
  const activeSeasonEnd = calDate(utcDaysAgo(-5));
  const elapsedSeasonStart = calDate(utcDaysAgo(8));
  const elapsedSeasonEnd = calDate(utcDaysAgo(4));

  await db.researchRecord.createMany({
    data: [
      {
        organizationId: org.id,
        createdBy: user.id,
        revision: 2,
        title: "UI Comparable Industry Current 1",
        category: "INDUSTRY",
        temporalScope: "EMERGING",
        summary: "Verified current documentation change.",
        insight: {
          kind: "INDUSTRY",
          topic: "Onboarding speed",
          observedPattern: "Published self-serve guides.",
          businessRelevance: "Faster time to first draft.",
          proposedOpportunity: "Add onboarding walkthrough.",
          counterSignals: ["Small sample size."],
          assumptions: "Manual review note.",
        },
        sourceUrl: "https://example.org/onboarding#p1",
        sourceLabel: "Onboarding Study",
        observedAt: currDate,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: currDate,
        reviewedBy: user.id,
        reviewNote: "Verified guide.",
      },
      {
        organizationId: org.id,
        createdBy: user.id,
        revision: 4,
        title: "UI Comparable Seasonal Baseline",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Active annual planning window.",
        insight: {
          kind: "SEASONAL",
          eventName: "Annual Planning Cycle",
          eventType: "BUSINESS_EVENT",
          dateStatus: "DECLARED",
          startDate: calDate(utcDaysAgo(20)),
          endDate: activeSeasonEnd,
          timeZone: "UTC",
          culturalContext: "Budget cycle planning.",
          businessRelevance: "High planning activity.",
          proposedOpportunity: "Prepare planning checklist.",
          assumptions: "Team calendar note.",
        },
        sourceUrl: "https://example.org/seasonal-plan",
        sourceLabel: "Planning Calendar",
        observedAt: baseDate,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: baseDate,
        reviewedBy: user.id,
        reviewNote: "Verified active seasonal window.",
      },
      {
        organizationId: org.id,
        createdBy: user.id,
        title: "UI Elapsed Seasonal Observation",
        category: "SEASONAL",
        temporalScope: "CURRENT",
        summary: "Conference ended 4 days ago.",
        insight: {
          kind: "SEASONAL",
          eventName: "Finished Summit",
          eventType: "INDUSTRY_EVENT",
          dateStatus: "DECLARED",
          startDate: elapsedSeasonStart,
          endDate: elapsedSeasonEnd,
          timeZone: "UTC",
          culturalContext: "Yearly conference.",
          businessRelevance: "Post-event recap only.",
          proposedOpportunity: "Summarize takeaways.",
          assumptions: "Ended already.",
        },
        sourceUrl: "https://example.org/summit",
        sourceLabel: "Summit Notes",
        observedAt: currDate,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "ACCEPTED",
        reviewedAt: currDate,
        reviewedBy: user.id,
        reviewNote: "Reviewed while active.",
      },
      {
        organizationId: org.id,
        createdBy: user.id,
        title: "UI Unreviewed Baseline Signal",
        category: "INDUSTRY",
        temporalScope: "CURRENT",
        summary: "Needs reviewer approval.",
        sourceUrl: "https://example.org/unreviewed",
        sourceLabel: "Pending Source",
        observedAt: baseDate,
        market: "US",
        language: "English",
        authorizedSource: true,
        reviewStatus: "UNREVIEWED",
      },
    ],
  });

  // 1. Start creating an unsaved draft in Evidence explorer so dirty state is tested
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const titleInput = page.getByLabel("Research title");
  await titleInput.fill("KEEP UNSAVED TREND DRAFT TITLE");

  // Switch to Trend review via keyboard / click
  const trendTab = page.getByRole("button", {
    name: "Trend review",
    exact: true,
  });
  await trendTab.focus();
  await page.keyboard.press("Enter");

  const trendRegion = page.getByRole("region", { name: "Trend review" });
  await expect(trendRegion).toBeVisible();
  await expect(trendRegion).toHaveAttribute("aria-busy", "false");

  // Exact zero delta (1 comparable baseline Seasonal vs 1 comparable current Industry) + isolated buckets
  await expect(trendRegion).toContainText("0 observations delta (unchanged)");
  await expect(trendRegion).toContainText(
    "does not measure search demand, audience interest, click volume, or market popularity",
  );
  await expect(trendRegion).toContainText(
    "Analyst-entered EMERGING scope (unmeasured)",
  );
  await expect(trendRegion).toContainText("UI Elapsed Seasonal Observation");
  await expect(trendRegion).toContainText("seasonalWindowElapsed");
  await expect(trendRegion).toContainText("UI Unreviewed Baseline Signal");

  // 2. Drill-down while dirty opens read-only preview without losing draft
  const seasonalCard = trendRegion
    .locator("li")
    .filter({ hasText: "UI Comparable Seasonal Baseline" });
  await seasonalCard
    .getByRole("button", { name: "Open source & revision" })
    .click();

  const previewCard = page.getByRole("region", {
    name: "Read-only source preview",
  });
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("REVISION 4");
  await previewCard.getByRole("button", { name: "Close preview" }).click();

  // Switch back to Evidence explorer to verify unsaved draft stayed intact
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(titleInput).toHaveValue("KEEP UNSAVED TREND DRAFT TITLE");

  // Discard edits so clean drill-down can be verified later
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();
  await trendTab.click();
  await expect(trendRegion).toHaveAttribute("aria-busy", "false");

  // 3. Category=INDUSTRY has 0 comparable baseline & 1 comparable current -> "Missing baseline" (not 0)
  await trendRegion.getByLabel("Trend category").selectOption("INDUSTRY");
  await trendRegion
    .getByRole("button", { name: "Apply trend windows" })
    .click();
  await expect(trendRegion).toContainText("Missing baseline");

  // 4. Stale late response must not overwrite newer Reset windows query
  let releaseDelayed: (() => void) | null = null;
  let hits = 0;
  await page.route("**/research/trend-review**", async (route) => {
    hits += 1;
    if (hits === 1) {
      await new Promise<void>((resolve) => {
        releaseDelayed = resolve;
      });
    }
    await route.continue().catch(() => {});
  });
  await trendRegion.getByLabel("Trend market").fill("Canada");
  await trendRegion
    .getByRole("button", { name: "Apply trend windows" })
    .click();
  await trendRegion.getByRole("button", { name: "Reset windows" }).click();
  releaseDelayed?.();
  await page.unroute("**/research/trend-review**");
  await expect(trendRegion).toContainText("0 observations delta (unchanged)");

  // 5. Inverted range client validation + server 500 error & Retry recovery
  await trendRegion.getByLabel("Baseline from").fill("2026-12-20");
  await trendRegion.getByLabel("Baseline to").fill("2026-12-10");
  await trendRegion
    .getByRole("button", { name: "Apply trend windows" })
    .click();
  await expect(trendRegion.getByRole("alert")).toContainText(
    "Baseline start date must be on or before baseline end date.",
  );
  await trendRegion.getByRole("button", { name: "Reset windows" }).click();

  let failOnce = true;
  await page.route("**/research/trend-review**", async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated trend backend outage" }),
      });
      return;
    }
    await route.continue().catch(() => {});
  });
  await trendRegion
    .getByRole("button", { name: "Refresh trend review" })
    .click();
  await expect(trendRegion.getByRole("alert")).toContainText(
    "Cannot connect. Please try again.",
  );
  await trendRegion.getByRole("button", { name: "Retry trend review" }).click();
  await expect(trendRegion).toContainText("UI Comparable Industry Current 1");
  await page.unroute("**/research/trend-review**");

  for (const mismatch of ["organization", "dates", "filters"]) {
    await page.route("**/research/trend-review**", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      if (mismatch === "organization")
        body.organizationId = "another-workspace";
      if (mismatch === "dates") body.windows.currentTo = "1999-01-01";
      if (mismatch === "filters") body.filters.market = "unrequested";
      await route.fulfill({ response, json: body });
    });
    await trendRegion
      .getByRole("button", { name: "Refresh trend review" })
      .click();
    await expect(trendRegion.getByRole("alert")).toContainText(
      "Trend results could not be verified",
    );
    await expect(trendRegion).not.toContainText(
      "UI Comparable Industry Current 1",
    );
    await page.unroute("**/research/trend-review**");
    await trendRegion
      .getByRole("button", { name: "Retry trend review" })
      .click();
    await expect(trendRegion).toContainText("UI Comparable Industry Current 1");
  }

  // 6. Clean drill-down opens record in Evidence explorer at live revision
  const cleanCard = trendRegion
    .locator("li")
    .filter({ hasText: "UI Comparable Industry Current 1" });
  await cleanCard
    .getByRole("button", { name: "Open source & revision" })
    .click();
  await expect(
    page
      .locator(".research-detail")
      .getByRole("heading", { name: "UI Comparable Industry Current 1" }),
  ).toBeVisible();
  await expect(page.locator(".research-detail")).toContainText("Revision 2");

  // Switch back to Trend review for dark-mode + 320px reflow + permission loss
  await trendTab.click();
  await expect(trendRegion).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(trendRegion.getByLabel("Baseline from")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await db.membership.deleteMany({
    where: { userId: user.id, organizationId: org.id },
  });
  await trendRegion
    .getByRole("button", { name: "Refresh trend review" })
    .click();
  await expect(trendRegion.getByRole("alert")).toContainText(
    "Workspace not found.",
  );
  await expect(trendRegion.getByRole("button")).toHaveCount(0);
  await expect(trendRegion).not.toContainText(
    "UI Comparable Industry Current 1",
  );
});
