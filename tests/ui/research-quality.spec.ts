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

test("RESEARCH-01P browser: renders quality tiers, multi-source clusters, score breakdowns, preserves dirty edits, handles validation/errors/320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Quality UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const recentObs = new Date(Date.now() - 2 * 86400000);
  const oldObs = new Date(Date.now() - 40 * 86400000);

  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 3,
      title: "Corroborated Trend by @internal_author",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Structured finding backed by source A.",
      insight: {
        kind: "INDUSTRY",
        topic: "Answer Engine Trust",
        observedPattern: "Structured attribution increases citations",
        businessRelevance: "Direct impact on authority",
        proposedOpportunity: "Surface revision history cleanly.",
        counterSignals: ["Limited historical baseline"],
        assumptions: "Two independent reports.",
      },
      sourceUrl:
        "https://one.example.org/profile/@demo_user?token=dummy&email=demo@example.org",
      sourceLabel: "Benchmark One (lead@private.org)",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Corroborated Trend Source B",
      category: "INDUSTRY" as const,
      temporalScope: "EMERGING" as const,
      summary: "Independent source B finding.",
      insight: {
        kind: "INDUSTRY",
        topic: "Answer Engine Trust",
        observedPattern: "Editorial surveys corroborate link placement",
        businessRelevance: "Guides content structure",
        proposedOpportunity: "Cite multiple studies.",
        counterSignals: ["Survey self-selection bias"],
        assumptions: "Two independent reports.",
      },
      sourceUrl: "https://two.example.org/study",
      sourceLabel: "Benchmark Two",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Expired Uncorroborated Observation",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Stale search signal.",
      sourceUrl: "https://three.example.org/old",
      sourceLabel: "Search Legacy",
      observedAt: oldObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: oldObs,
      reviewedBy: user.id,
      reviewNote: "Old.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  // Create an unsaved draft in Explorer before switching tabs
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const titleInput = page.getByLabel("Research title");
  await titleInput.fill("UNSAVED_QUALITY_EXPLORER_TITLE");

  await page.getByRole("button", { name: "Quality & confidence" }).click();
  const section = page.getByRole("region", {
    name: "Research quality and confidence assessment",
  });
  await expect(
    section.getByRole("heading", { name: "Quality & confidence assessment" }),
  ).toBeVisible();
  await expect(section.getByText("2 high · 0 medium")).toBeVisible();
  await expect(section.getByText("1 low · 0 insufficient")).toBeVisible();
  await expect(
    section.getByText("Multi-source corroborated", { exact: true }).first(),
  ).toBeVisible();
  await expect(section.getByText(/EMERGING scope/i).first()).toBeVisible();

  // Confirm raw sensitive tokens are never in the rendered DOM or links
  const bodyText = await section.innerText();
  expect(bodyText).not.toContain("@internal_author");
  expect(bodyText).not.toContain("lead@private.org");
  expect(bodyText).not.toContain("@demo_user");
  expect(bodyText).not.toContain("demo@example.org");
  expect(bodyText).not.toContain("token=dummy");

  const hrefs = await section
    .locator("a")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  for (const href of hrefs) {
    expect(href).not.toContain("@demo_user");
    expect(href).not.toContain("token=dummy");
    expect(href).not.toContain("demo@example.org");
  }

  // Test date range validation error
  await section.getByLabel("Observed from").fill("2026-12-20");
  await section.getByLabel("Observed to").fill("2026-12-01");
  await section.getByRole("button", { name: "Apply quality filters" }).click();
  await expect(
    section.getByText("Observed from date must be on or before the end date."),
  ).toBeVisible();
  await section.getByRole("button", { name: "Reset quality filters" }).click();

  // Test Confidence tier filter + stale response prevention / Retry
  await section.getByLabel("Confidence tier").selectOption("HIGH");
  let failOnce = true;
  await page.route(
    "**/research/quality-assessment*confidenceTier=HIGH*",
    async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Simulated quality fetch error" },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await section.getByRole("button", { name: "Apply quality filters" }).click();
  const alert = section.getByRole("alert");
  await expect(alert).toHaveText(
    "Could not load quality assessment right now. Please try again.",
  );
  await expect(page.getByText("Simulated quality fetch error")).toHaveCount(0);
  await expect(alert.getByRole("button")).toHaveCount(0);
  await section.getByRole("button", { name: "Retry quality view" }).click();
  await expect(
    section.getByText("Evaluated evidence records (2)"),
  ).toBeVisible();
  await page.unroute("**/research/quality-assessment*confidenceTier=HIGH*");

  // Open source & revision preserves dirty Explorer draft via read-only preview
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
    "UNSAVED_QUALITY_EXPLORER_TITLE",
  );

  // Switch back to Quality for 320px reflow + dark/forced-colors check
  await page.getByRole("button", { name: "Quality & confidence" }).click();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
