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

test("RESEARCH-01S browser: renders category/market matrix, paired counter-signals & objections, preserves dirty Explorer drafts, handles validation/errors/320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Strategy Insights UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 2,
      title: "Corroborated Insight One by @mod_user",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Structured proof guides perform better.",
      insight: {
        kind: "INDUSTRY",
        topic: "Verification Badges",
        observedPattern: "Cited guides gain bookmarks",
        businessRelevance: "Trust multiplier",
        proposedOpportunity: "Add transparent verification callouts.",
        counterSignals: ["Minimal impact on casual skimmers"],
        assumptions: "Two independent articles.",
      },
      sourceUrl: "https://one.example.org/profile/@demo_user?token=abc",
      sourceLabel: "Source One (qa@private.org)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Corroborated Insight Two",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Benchmark notes lift completion.",
      insight: {
        kind: "INDUSTRY",
        topic: "Verification Badges",
        observedPattern: "Readers validate dates first",
        businessRelevance: "Authority positioning",
        proposedOpportunity: "Highlight observed dates clearly.",
        counterSignals: ["Extra editing step"],
        assumptions: "Two independent articles.",
      },
      sourceUrl: "https://two.example.org/study",
      sourceLabel: "Source Two",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "UK Community Objection",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Turnaround questions.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Community forum",
        signal: "OBJECTION",
        topic: "Turnaround delay",
        observation: "Why does verification add 24 hours?",
        proposedResponse: "Publish turnaround SLA clearly.",
        assumptions: "Thread digest.",
      },
      sourceUrl: "https://uk.example.org/forum",
      sourceLabel: "UK Forum",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "UK",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  await page.getByRole("button", { name: "Add research", exact: true }).click();
  await page.getByLabel("Research title").fill("UNSAVED_INSIGHTS_EXPLORER");

  await page
    .getByRole("button", { name: "Comparison & strategy insights" })
    .click();
  const section = page.getByRole("region", {
    name: "Research comparison and actionable strategy insights",
  });
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("3 active records")).toBeVisible();
  await expect(section.getByText("2/6 covered · 1 corroborated")).toBeVisible();
  await expect(
    section.getByText(/Minimal impact on casual skimmers/i).first(),
  ).toBeVisible();
  await expect(
    section.getByText(/Why does verification add 24 hours/i).first(),
  ).toBeVisible();

  const text = await section.innerText();
  expect(text).not.toContain("@mod_user");
  expect(text).not.toContain("@demo_user");
  expect(text).not.toContain("qa@private.org");
  expect(text).not.toContain("token=abc");

  // Date validation error
  await section.getByLabel("Observed from").fill("2026-12-20");
  await section.getByLabel("Observed to").fill("2026-12-01");
  await section.getByRole("button", { name: "Apply insights filters" }).click();
  await expect(
    section.getByText("Observed from date must be on or before the end date."),
  ).toBeVisible();
  await section.getByRole("button", { name: "Reset insights filters" }).click();

  // Filtered 500 error + Retry recovery
  let failOnce = true;
  await page.route(
    "**/research/strategy-insights*market=UK*",
    async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Simulated insights fetch error" },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await section.getByLabel("Insights market").fill("UK");
  await section.getByRole("button", { name: "Apply insights filters" }).click();
  const fetchAlert = section.getByRole("alert");
  await expect(fetchAlert).toContainText(
    "Could not load strategy insights right now. Please try again.",
  );
  expect(await section.innerText()).not.toContain(
    "Simulated insights fetch error",
  );
  expect(await fetchAlert.getByRole("button").count()).toBe(0);
  await section.getByRole("button", { name: "Retry insights view" }).click();
  await expect(section.getByText("1 active records")).toBeVisible();
  await page.unroute("**/research/strategy-insights*market=UK*");

  // Dirty Explorer preservation on Open source & revision
  await section
    .getByRole("button", { name: "Open source & revision" })
    .first()
    .click();
  await expect(
    page.getByRole("region", { name: "Read-only source preview" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(page.getByLabel("Research title")).toHaveValue(
    "UNSAVED_INSIGHTS_EXPLORER",
  );

  await page
    .getByRole("button", { name: "Comparison & strategy insights" })
    .click();
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("3 active records")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
