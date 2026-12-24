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

test("RESEARCH-01M browser: side-by-side subject/theme comparison, explicit missing fields, facts vs interpretation separation, dirty preview preservation, stale cancel, 320px/dark mode & permission loss", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Comp UI Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const recentObs = new Date(Date.now() - 2 * 86400000);
  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 3,
      title: "Alpha Docs Side-by-Side",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Factual observation of public onboarding page.",
      insight: {
        kind: "COMPETITOR",
        subject: "Alpha Competitor",
        contentTheme: "Pricing clarity",
        format: "Comparison guide",
        positioning: "Flat tier table.",
        opportunity: "Highlight transparent usage guardrails.",
        differentiation: "Explain methodology and review sign-off steps.",
        assumptions: "Manual observation only.",
      },
      sourceUrl: "https://example.org/alpha-pricing",
      sourceLabel: "Alpha Pricing",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified source.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 2,
      title: "Legacy Accepted Unstructured Competitor",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Legacy plain note without structured insight fields.",
      sourceUrl: "https://example.org/legacy-comp",
      sourceLabel: "Legacy Comp",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Legacy verified record.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Unreviewed Rival Isolation Check",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Should stay isolated from comparable matrix.",
      sourceUrl: "https://example.org/unrev-comp",
      sourceLabel: "Unrev Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  // 1. Preserve unsaved edits across tab switch + read-only preview drill-down
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const titleInput = page.getByLabel("Research title");
  await titleInput.fill("KEEP UNSAVED COMPETITOR DRAFT");

  const compTab = page.getByRole("button", {
    name: "Competitor comparison",
    exact: true,
  });
  await compTab.focus();
  await page.keyboard.press("Enter");

  const compRegion = page.getByRole("region", {
    name: "Competitor comparison",
  });
  await expect(compRegion).toBeVisible();
  await expect(compRegion).toHaveAttribute("aria-busy", "false");

  await expect(compRegion).toContainText("Alpha Competitor");
  await expect(compRegion).toContainText("Recorded facts & source");
  await expect(compRegion).toContainText(
    "Analyst interpretation (not verified performance or copy)",
  );
  await expect(compRegion).toContainText(
    "Structured competitor insight missing",
  );
  await expect(compRegion).toContainText("Unreviewed Rival Isolation Check");

  const alphaCard = compRegion
    .locator("article")
    .filter({ hasText: "Alpha Competitor" })
    .first();
  await alphaCard
    .getByRole("button", { name: "Open source & revision" })
    .click();

  const previewCard = page.getByRole("region", {
    name: "Read-only source preview",
  });
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("REVISION 3");
  await previewCard.getByRole("button", { name: "Close preview" }).click();

  // Unsaved draft remained intact
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(titleInput).toHaveValue("KEEP UNSAVED COMPETITOR DRAFT");

  // Discard edits and verify clean drill-down + filtering + stale cancel + error retry
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();
  await compTab.click();
  await expect(compRegion).toHaveAttribute("aria-busy", "false");

  // Filter by subject
  let releaseDelayed: (() => void) | null = null;
  let hits = 0;
  await page.route("**/research/competitor-comparison**", async (route) => {
    hits += 1;
    if (hits === 1) {
      await new Promise<void>((resolve) => {
        releaseDelayed = resolve;
      });
    }
    await route.continue().catch(() => {});
  });
  await compRegion.getByLabel("Competitor market").fill("Canada");
  await compRegion
    .getByRole("button", { name: "Apply competitor filters" })
    .click();
  await compRegion
    .getByRole("button", { name: "Reset competitor filters" })
    .click();
  releaseDelayed?.();
  await page.unroute("**/research/competitor-comparison**");
  await expect(compRegion).toContainText("Alpha Competitor");

  // Date validation check
  await compRegion.getByLabel("Observed from").fill("2026-12-20");
  await compRegion.getByLabel("Observed to").fill("2026-12-01");
  await compRegion
    .getByRole("button", { name: "Apply competitor filters" })
    .click();
  await expect(compRegion.getByRole("alert")).toContainText(
    "Observed from date must be on or before the end date.",
  );
  await compRegion
    .getByRole("button", { name: "Reset competitor filters" })
    .click();

  // Error & retry
  let failOnce = true;
  await page.route("**/research/competitor-comparison**", async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Outage" }),
      });
      return;
    }
    await route.continue().catch(() => {});
  });
  await compRegion
    .getByRole("button", { name: "Refresh competitor comparison" })
    .click();
  await expect(compRegion.getByRole("alert")).toContainText(
    "Could not load competitor comparison right now. Please try again.",
  );
  expect(await compRegion.getByRole("alert").getByRole("button").count()).toBe(
    0,
  );
  await compRegion
    .getByRole("button", { name: "Retry competitor comparison" })
    .click();
  await expect(compRegion).toContainText("Alpha Competitor");
  await page.unroute("**/research/competitor-comparison**");

  // Clean drill-down opens record in Evidence explorer detail
  await compRegion
    .locator("article")
    .filter({ hasText: "Alpha Competitor" })
    .first()
    .getByRole("button", { name: "Open source & revision" })
    .click();
  await expect(
    page
      .locator(".research-detail")
      .getByRole("heading", { name: "Alpha Docs Side-by-Side" }),
  ).toBeVisible();
  await expect(page.locator(".research-detail")).toContainText("Revision 3");

  // Dark mode + 320px reflow + permission loss
  await compTab.click();
  await expect(compRegion).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(
    compRegion.getByRole("textbox", { name: "Competitor subject" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await db.membership.deleteMany({
    where: { userId: user.id, organizationId: org.id },
  });
  await compRegion
    .getByRole("button", { name: "Refresh competitor comparison" })
    .click();
  await expect(compRegion.getByRole("alert")).toContainText(
    "This workspace competitor comparison is no longer available.",
  );
  await expect(
    compRegion.getByRole("button", { name: "Retry competitor comparison" }),
  ).toHaveCount(0);
});
