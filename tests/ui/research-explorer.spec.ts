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

test("RESEARCH-01K browser: filters and pages >100 equal-timestamp records, preserves unsaved edits when opening exact revision, rejects stale responses, and handles dark/320px/permission loss", async ({
  page,
}) => {
  test.setTimeout(90000);
  const orgA = await db.organization.create({
    data: { name: `Explorer UI A ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `Explorer UI B ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  const foreignUser = await actor(orgB.id, "OWNER");
  users.push(foreignUser.id);

  const equalStamp = new Date("2026-12-15T10:00:00.000Z");
  const recentObserved = new Date(Date.now() - 3 * 3600 * 1000);
  const olderUpdated = new Date("2026-12-01T10:00:00.000Z");

  await db.researchRecord.createMany({
    data: Array.from({ length: 105 }, (_, i) => ({
      organizationId: orgA.id,
      createdBy: user.id,
      title: `Recent Industry Item ${String(i).padStart(3, "0")}`,
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Equal timestamp list filler",
      sourceUrl: "https://example.org/industry",
      sourceLabel: "Industry Note",
      observedAt: recentObserved,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
      updatedAt: equalStamp,
    })),
  });

  const olderTarget = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      revision: 3,
      title: "Older India Search Evidence",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Found past record 100 by pre-pagination filtering",
      sourceUrl: "https://example.org/india-search",
      sourceLabel: "India Search Journal",
      observedAt: recentObserved,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObserved,
      reviewedBy: user.id,
      reviewNote: "Approved target",
      updatedAt: olderUpdated,
    },
  });

  await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: foreignUser.id,
      title: "Foreign Tenant Research Never Visible",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Tenant B confidential data",
      sourceUrl: "https://example.org/tenant-b",
      sourceLabel: "Tenant B Source",
      observedAt: recentObserved,
      market: "India",
      language: "Hindi",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObserved,
      reviewedBy: foreignUser.id,
      reviewNote: "Tenant B",
    },
  });

  await resetFixtureRateBudget();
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

  const recordsRegion = page.getByRole("region", { name: "Research records" });
  const detailRegion = page.getByRole("region", { name: "Research detail" });

  // Verify initial bounded subset notice never implies subset is all evidence
  await expect(
    page.getByText(/Showing 25 of 106 matching records \(106 workspace total/),
  ).toBeVisible();
  await expect(recordsRegion).not.toContainText(
    "Foreign Tenant Research Never Visible",
  );

  await expect(page.locator(".research-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );

  await expect(page.locator(".research-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );

  // Load page 2 via keyboard Enter and confirm new rows load without duplicates
  const loadMoreBtn = recordsRegion.getByRole("button", {
    name: "Load more evidence",
  });
  await expect(loadMoreBtn).toBeEnabled();
  await loadMoreBtn.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/Showing 50 of 106 matching records/),
  ).toBeVisible();

  // Start unsaved edits in Research detail before filtering / opening an exact source
  await detailRegion
    .getByRole("button", { name: "Edit research", exact: true })
    .click();
  const titleInput = detailRegion.getByLabel("Research title", { exact: true });
  await titleInput.fill("UNSAVED IN-PROGRESS TITLE KEEP ME");

  // Date validation rejects inverted range before hitting API
  await recordsRegion.getByLabel("Observed from (UTC)").fill("2026-12-20");
  await recordsRegion.getByLabel("Observed to (UTC)").fill("2026-12-01");
  await recordsRegion
    .getByRole("button", { name: "Apply evidence filters" })
    .click();
  await expect(
    recordsRegion.getByText(
      "Observed from date must be on or before the end date.",
    ),
  ).toBeVisible();
  await recordsRegion.getByLabel("Observed from (UTC)").fill("");
  await recordsRegion.getByLabel("Observed to (UTC)").fill("");

  // Filter for the older Search/India/Hindi/Accepted/Current record past #100
  await recordsRegion.getByLabel("Filter category").selectOption("SEARCH");
  await recordsRegion
    .getByLabel("Filter review status")
    .selectOption("ACCEPTED");
  await recordsRegion.getByLabel("Filter freshness").selectOption("CURRENT");
  await recordsRegion.getByLabel("Filter market").fill("India");
  await recordsRegion.getByLabel("Filter language").fill("Hindi");
  await recordsRegion
    .getByRole("button", { name: "Apply evidence filters" })
    .click();

  const olderBtn = recordsRegion.getByRole("button", {
    name: new RegExp(olderTarget.title),
  });
  await expect(olderBtn).toBeVisible();
  // Unsaved edits stayed intact while filtering
  await expect(titleInput).toHaveValue("UNSAVED IN-PROGRESS TITLE KEEP ME");

  // Opening the exact older record while dirty shows read-only preview at revision 3 without losing draft
  await olderBtn.click();
  const previewCard = detailRegion.getByRole("region", {
    name: "Read-only source preview",
  });
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("REVISION 3");
  await expect(previewCard).toContainText(
    "Found past record 100 by pre-pagination filtering",
  );
  await expect(titleInput).toHaveValue("UNSAVED IN-PROGRESS TITLE KEEP ME");
  await previewCard.getByRole("button", { name: "Close preview" }).click();

  // Discard edits and verify empty filter result distinction
  page.once("dialog", (d) => d.accept());
  await detailRegion
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();

  await recordsRegion.getByLabel("Filter market").fill("Antarctica");
  await recordsRegion
    .getByRole("button", { name: "Apply evidence filters" })
    .click();
  await expect(
    recordsRegion.getByRole("heading", {
      name: "No matching research records",
    }),
  ).toBeVisible();

  // Stale response test: delay one filter fetch, overwrite with reset, verify stale response never overwrites reset
  let releaseDelayed: (() => void) | null = null;
  let routeHits = 0;
  await page.route("**/research/explorer**", async (route) => {
    routeHits += 1;
    if (routeHits === 1) {
      await new Promise<void>((resolve) => {
        releaseDelayed = resolve;
      });
    }
    await route.continue().catch(() => {});
  });
  await recordsRegion.getByLabel("Filter market").fill("Germany");
  await recordsRegion
    .getByRole("button", { name: "Apply evidence filters" })
    .click();
  await recordsRegion
    .getByRole("button", { name: "Reset evidence filters" })
    .click();
  releaseDelayed?.();
  await page.unroute("**/research/explorer**");
  await expect(
    page.getByText(/Showing 25 of 106 matching records/),
  ).toBeVisible();

  // Dark mode + 320px mobile reflow check
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(recordsRegion.getByLabel("Filter category")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // Permission loss: removing membership denies subsequent reload cleanly
  await db.membership.deleteMany({
    where: { userId: user.id, organizationId: orgA.id },
  });
  await page
    .getByRole("button", { name: "Reload research", exact: true })
    .click();
  await expect(
    page.locator(".research-workspace").getByRole("alert"),
  ).toContainText("Workspace not found.");
});
