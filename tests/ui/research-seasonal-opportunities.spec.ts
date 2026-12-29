import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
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

async function openSeasonalView(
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
  await page
    .getByRole("button", { name: "Seasonal opportunities", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Seasonal opportunity review",
      exact: true,
    }),
  ).toBeVisible();
  return user;
}

test("seasonal opportunities browser: renders verified vs needs review, filters cleanly, handles race/wrong-workspace/403 retry/deleted detail, and supports 320px dark forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Seasonal UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);

  const recentObs = utcDaysAgo(2);
  const activeStart = calDate(utcDaysAgo(-3));
  const activeEnd = calDate(utcDaysAgo(-9));

  await resetFixtureRateBudget();
  const seeder = await actor(org.id, "OWNER");
  users.push(seeder.id);

  const verifiedRow = await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: seeder.id,
      revision: 1,
      title: "UI Monsoon Guide Opportunity",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary: "Verified seasonal planning observation.",
      insight: {
        kind: "SEASONAL",
        eventName: "Monsoon Prep Week",
        eventType: "SEASONAL_DEMAND",
        dateStatus: "DECLARED",
        startDate: activeStart,
        endDate: activeEnd,
        timeZone: "Asia/Kolkata",
        culturalContext: "Regional planning window.",
        businessRelevance: "Helpful product-care checklist.",
        proposedOpportunity: "Publish plain-language prep guide.",
        assumptions: "Suggestion only — no live demand data.",
      },
      sourceUrl:
        "https://example.org/monsoon?token=UI_SECRET_TOKEN&email=demo@example.org",
      sourceLabel: "Monsoon Source @private_user",
      observedAt: recentObs,
      market: "India",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: seeder.id,
      reviewNote: "PRIVATE_UI_REVIEW_NOTE",
    },
  });

  await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: seeder.id,
      revision: 1,
      title: "UI Unspecified Market Note",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary: "Missing market scope.",
      sourceUrl: "https://example.org/global-note",
      sourceLabel: "General Note",
      observedAt: recentObs,
      market: "",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
    },
  });

  await openSeasonalView(page, org.id, "OWNER");

  const verifiedSection = page.getByRole("region", {
    name: "Verified current evidence",
  });
  const reviewSection = page.getByRole("region", {
    name: "Needs review",
  });
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  await expect(verifiedSection).toContainText("Observed (not event date)");
  await expect(verifiedSection).not.toContainText("UI_SECRET_TOKEN");
  await expect(verifiedSection).not.toContainText("PRIVATE_UI_REVIEW_NOTE");
  await expect(verifiedSection).not.toContainText("@private_user");
  await expect(reviewSection).toContainText("UI Unspecified Market Note");

  // Exact market filter moves unspecified market into needs-review with explicit ambiguity label
  await page.getByLabel("Market", { exact: true }).fill("India");
  await page.getByLabel("Language", { exact: true }).fill("English");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  await expect(reviewSection).toContainText("Market unspecified");

  // Wrong-workspace response fails closed
  const routePattern = `**/workspaces/${org.id}/research/seasonal-opportunities*`;
  await page.route(routePattern, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        organizationId: "99999999-9999-4999-8999-999999999999",
        checkedAt: new Date().toISOString(),
        appliedFilters: { market: null, language: null },
        verified: {
          items: [],
          total: 0,
          page: 1,
          pageSize: 20,
          hasMore: false,
          distinctSourceCount: 0,
        },
        needsReview: {
          items: [],
          total: 0,
          page: 1,
          pageSize: 20,
          hasMore: false,
          distinctSourceCount: 0,
        },
        excludedCounts: {
          rejected: 0,
          unauthorized: 0,
          expiredOrStale: 0,
          elapsedEventWindow: 0,
          historical: 0,
          otherMarketOrLanguage: 0,
          crossTenantOrCategory: 0,
        },
        coverage: {
          totalWorkspaceRecords: 0,
          totalSeasonalRecords: 0,
          totalMatchingScopeRecords: 0,
          scannedCount: 0,
          scanLimit: 1000,
          scanTruncated: false,
          notice: "Spoofed workspace payload.",
        },
      }),
    });
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  const seasonalAlert = page.locator(".research-workspace").getByRole("alert");
  await expect(seasonalAlert).toContainText(/could not be verified|invalid/i);
  await expect(verifiedSection).toHaveCount(0);
  await page.unroute(routePattern);

  // Partial bounded scan notice must never imply completeness
  await page.route(routePattern, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.coverage.scanTruncated = true;
    json.coverage.totalMatchingScopeRecords = 1250;
    json.coverage.notice =
      "Partial bounded scan: inspected the newest 2 of 1250 matching seasonal records (limit 1000). This shortlist is not complete; apply narrower market or language filters.";
    await route.fulfill({ response, json });
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(/Partial bounded scan:.*not complete/i),
  ).toBeVisible();
  await page.unroute(routePattern);

  // 403 access loss clears protected data and offers keyboard-accessible Retry
  let denyOnce = true;
  await page.route(routePattern, async (route) => {
    if (denyOnce) {
      denyOnce = false;
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_BACKEND_STACK" } }),
      });
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(seasonalAlert).toContainText(/do not have access/i);
  await expect(seasonalAlert).not.toContainText("PRIVATE_BACKEND_STACK");
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  await page.unroute(routePattern);

  // Out-of-order delayed response: older request must never overwrite newer applied filter
  let releaseOld: (() => void) | null = null;
  const oldGate = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  await page.route(routePattern, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("market") === "SlowMarket") {
      await oldGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          organizationId: org.id,
          checkedAt: new Date().toISOString(),
          appliedFilters: { market: "SlowMarket", language: null },
          verified: {
            items: [],
            total: 0,
            page: 1,
            pageSize: 20,
            hasMore: false,
            distinctSourceCount: 0,
          },
          needsReview: {
            items: [],
            total: 0,
            page: 1,
            pageSize: 20,
            hasMore: false,
            distinctSourceCount: 0,
          },
          excludedCounts: {
            rejected: 0,
            unauthorized: 0,
            expiredOrStale: 0,
            elapsedEventWindow: 0,
            historical: 0,
            otherMarketOrLanguage: 0,
            crossTenantOrCategory: 0,
          },
          coverage: {
            totalWorkspaceRecords: 2,
            totalSeasonalRecords: 2,
            totalMatchingScopeRecords: 0,
            scannedCount: 0,
            scanLimit: 1000,
            scanTruncated: false,
            notice: "Stale SlowMarket payload.",
          },
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.getByLabel("Market", { exact: true }).fill("SlowMarket");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await page.getByLabel("Market", { exact: true }).fill("India");
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  releaseOld?.();
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  await page.unroute(routePattern);

  // Deleted detail revalidation surfaces safe error without switching away blindly
  const detailRoute = `**/workspaces/${org.id}/research/${verifiedRow.id}`;
  await page.route(detailRoute, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Research record not found." },
      }),
    });
  });
  await verifiedSection
    .getByRole("button", { name: "Inspect original evidence", exact: true })
    .click();
  await expect(seasonalAlert).toContainText(/not found/i);
  await page.unroute(detailRoute);

  // Stale revision detection when opening original evidence
  await db.researchRecord.update({
    where: { id: verifiedRow.id },
    data: { revision: 2 },
  });
  await verifiedSection
    .getByRole("button", { name: "Inspect original evidence", exact: true })
    .click();
  await expect(page.getByText(/Opened live revision 2/i)).toBeVisible();

  // Switch back and check 320px dark mode + forced colors overflow
  await page
    .getByRole("button", { name: "Seasonal opportunities", exact: true })
    .click();
  await expect(verifiedSection).toContainText("UI Monsoon Guide Opportunity");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
