import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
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

async function openSettings(page: Page): Promise<Locator> {
  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: /Localization & cultural (readiness|fit)/,
    }),
  });
  await expect(panel).toBeVisible();
  return panel;
}

test("Localization scope: malformed lists and foreign JSON fail closed, locale reset never retries denial", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Locale validation", timezone: "Asia/Kolkata" },
  });
  orgIds.push(org.id);
  const user = await actor(org.id, "OWNER");
  userIds.push(user.id);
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
  const endpoint = `**/api/workspaces/${org.id}/localization`;
  await page.route(
    endpoint + "/audit*",
    async (route) => {
      const response = await route.fetch();
      const report = await response.json();
      await route.fulfill({
        json: {
          ...report,
          profileGuide: { ...report.profileGuide, seasonalMilestones: null },
        },
      });
    },
    { times: 1 },
  );
  const panel = await openSettings(page);
  await expect(panel.getByRole("alert")).toHaveText(
    "Invalid localization audit response.",
  );
  await panel.getByRole("button", { name: "Retry" }).click();
  const save = panel.getByRole("button", { name: "Export localization JSON" });
  await expect(save).toBeEnabled();
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.route(
    endpoint + "/export*",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), organizationId: "unrelated" },
      });
    },
    { times: 1 },
  );
  await save.click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Localization JSON export failed.",
  );
  expect(downloads).toEqual([]);
  const changed = page.waitForResponse(
    (r) =>
      r.url().includes("/localization/audit?") &&
      r.url().includes("targetLocale=US_EN"),
  );
  await panel.getByLabel("Target market locale").selectOption("US_EN");
  await changed;
  await expect(save).toBeEnabled();
  let reloads = 0;
  await page.route(endpoint + "/audit*", (route) => {
    reloads++;
    return route.continue();
  });
  await page.route(endpoint + "/export*", (route) =>
    route.fulfill({ status: 403, json: {} }),
  );
  await save.click();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(save).toHaveCount(0);
  expect(reloads).toBe(0);
});

test("LOCALIZATION-ACCESS: 401/403/404 clear drafts/results on audit, check, CSV/JSON export; held export guards; 503 retry; sanitization; keyboard/320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Loc Access Alpha", timezone: "Asia/Kolkata" },
  });
  const orgB = await db.organization.create({
    data: { name: "Loc Access Beta", timezone: "America/New_York" },
  });
  orgIds.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  userIds.push(user.id);
  await db.membership.create({
    data: { organizationId: orgB.id, userId: user.id, role: "OWNER" },
  });

  // 11 drafts in orgA for pagination; 0 drafts in orgB for zero-results state
  await db.contentItem.createMany({
    data: Array.from({ length: 11 }, (_, idx) => ({
      organizationId: orgA.id,
      title: `Alpha Loc Draft ${idx + 1}`,
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      hook: "Only $19 today",
      body: "Enter zip code",
      cta: "Comment NOW",
      scenes: [],
      createdBy: user.id,
    })),
  });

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

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  const panel = await openSettings(page);
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();

  // Keyboard focus retained across pagination
  const nextBtn = panel.getByRole("button", { name: "Next drafts page" });
  await nextBtn.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Showing 11–11 of 11")).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    "BODY",
  );

  // Stranded skip>0 recovery: simulate server returning 0 items while totalCount=10
  let strandOnce = false;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/audit*`,
    async (route) => {
      const url = new URL(route.request().url());
      if (!strandOnce && url.searchParams.get("skip") === "10") {
        strandOnce = true;
        const upstream = await route.fetch();
        const json = await upstream.json();
        await route.fulfill({
          response: upstream,
          contentType: "application/json",
          body: JSON.stringify({
            ...json,
            items: [],
            pagination: { ...json.pagination, totalCount: 10, hasMore: false },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  await expect(
    panel.getByText("No localization draft records remain on this page."),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Previous drafts page" }).click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/audit*`);

  // Non-CSV 200 proxy HTML fails closed without downloading
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<html><body>Sign in</body></html>",
      });
    },
  );
  await panel.getByRole("button", { name: "Export localization CSV" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Localization CSV export failed.",
  );
  expect(downloads).toEqual([]);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/export*`);

  // Synthetic marker string never renders on 500 error (audit, check, export)
  const marker = "LOC_PRIVATE_ERR_MARKER_9f2a";
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: `${marker} sk-secret-123` } }),
      });
    },
  );
  await panel.getByRole("button", { name: "Export localization JSON" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Could not export localization readiness report.",
  );
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    marker,
  );
  expect(page.url()).not.toContain(marker);
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    ),
  ).not.toContain(marker);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/export*`);

  // A valid body without the authenticated actor binding cannot be displayed.
  await page.route(
    "**/api/workspaces/" + orgA.id + "/localization/audit*",
    async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      expect(headers["x-localization-actor-id"]).toBeTruthy();
      delete headers["x-localization-actor-id"];
      await route.fulfill({ response, headers });
    },
    { times: 1 },
  );
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Invalid localization audit response.",
  );
  await expect(panel.getByText("Showing 1–10 of 11")).toHaveCount(0);
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();

  // Malformed 200 audit response fails closed
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/audit*`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ unexpected: true }),
      });
    },
  );
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Invalid localization audit response.",
  );
  await expect(panel.getByText("Showing 1–10 of 11")).toHaveCount(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/audit*`);

  // Duplicate rapid export clicks issue only 1 request while held, and held export during savedRevision change never downloads
  let heldExportCount = 0;
  let releaseExport: (() => void) | null = null;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    async (route) => {
      heldExportCount += 1;
      await new Promise<void>((resolve) => {
        releaseExport = resolve;
      });
      await route.continue().catch(() => {});
    },
  );
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();

  await panel
    .getByRole("button", { name: "Export localization JSON" })
    .evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
  await expect.poll(() => heldExportCount).toBe(1);

  // Trigger a real Workspace Settings save to bump savedRevision mid-export
  const settingsRegion = page.getByRole("region", {
    name: "Workspace details",
    exact: true,
  });
  await settingsRegion
    .getByLabel("Name", { exact: true })
    .fill("Loc Access Alpha Rev2");
  await settingsRegion.getByRole("button", { name: "Save workspace" }).click();
  await expect(
    settingsRegion.getByLabel("Workspace settings status"),
  ).toContainText(/saved/i);
  if (releaseExport) (releaseExport as () => void)();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  expect(downloads).toEqual([]);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/export*`);

  // Held export during workspace switch + Org A draft inputs cleared and late Org A 403 does NOT deny Org B
  await panel.getByLabel("Draft title").fill("Alpha Secret Copy");
  await panel.getByLabel("Hook line").fill("Only for Alpha");
  await panel.getByLabel("Body / script excerpt").fill("Private body");
  await panel.getByLabel("Call to action (CTA)").fill("Alpha CTA");
  await panel.getByRole("button", { name: "Analyze localization fit" }).click();
  await expect(panel.getByText(/Preview score:/)).toBeVisible();

  let releaseStale403: (() => void) | null = null;
  let staleRouteHit = false;
  const staleExportRoute = async (route: Route) => {
    staleRouteHit = true;
    await new Promise<void>((resolve) => {
      releaseStale403 = resolve;
    });
    await route
      .fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      })
      .catch(() => {});
  };
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    staleExportRoute,
  );
  await panel.getByRole("button", { name: "Export localization CSV" }).click();
  await expect.poll(() => staleRouteHit).toBe(true);

  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgB.id);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(
    panel.getByText("No active workspace drafts found to audit yet."),
  ).toBeVisible();
  expect(await panel.getByLabel("Draft title").inputValue()).toBe("");
  expect(await panel.getByLabel("Hook line").inputValue()).toBe("");
  expect(await panel.getByLabel("Body / script excerpt").inputValue()).toBe("");
  expect(await panel.getByLabel("Call to action (CTA)").inputValue()).toBe("");
  if (releaseStale403) (releaseStale403 as () => void)();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toHaveCount(0);
  await expect(
    panel.getByText("No active workspace drafts found to audit yet."),
  ).toBeVisible();
  expect(downloads).toEqual([]);
  await page.unroute(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    staleExportRoute,
  );

  // Switch back to Org A -> 320px narrow layout reflow check
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgA.id);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    panelScroll:
      document.querySelector("[aria-labelledby]")?.closest("section")
        ?.scrollWidth ?? 0,
    docScroll: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.innerWidth + 1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Temporary 503 on check preserves draft inputs; Retry on audit 503 replays ONLY audit (never check)
  let checkCount = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/check`,
    async (route) => {
      checkCount += 1;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            message:
              "The service is temporarily unavailable. Please try again shortly.",
          },
        }),
      });
    },
  );
  await panel.getByLabel("Draft title").fill("Persist Across 503");
  await panel.getByRole("button", { name: "Analyze localization fit" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  expect(await panel.getByLabel("Draft title").inputValue()).toBe(
    "Persist Across 503",
  );
  expect(checkCount).toBe(1);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/check`);

  let audit503Count = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/audit*`,
    async (route) => {
      audit503Count += 1;
      if (audit503Count === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "The service is temporarily unavailable. Please try again shortly.",
            },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  const auditAlert = panel.getByRole("alert");
  await expect(auditAlert).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  // role="alert" excludes Retry button
  await expect(auditAlert.getByRole("button")).toHaveCount(0);
  const retryBtn = panel.getByRole("button", { name: "Retry", exact: true });
  await retryBtn.click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  expect(checkCount).toBe(1);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/audit*`);

  // Delayed 401 on CSV export after earlier success clears report, drafts, notice, and focuses heading
  const [okDl] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export localization CSV" }).click(),
  ]);
  expect(okDl.suggestedFilename()).toContain(".csv");
  await expect(
    panel.getByText("Downloaded CSV localization readiness audit."),
  ).toBeVisible();

  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Please sign in." } }),
      });
    },
  );
  await panel.getByRole("button", { name: "Export localization CSV" }).click();
  await expect(
    panel.getByText("Session expired. Please sign in again."),
  ).toBeVisible();
  await expect(panel.getByLabel("Draft title")).toHaveCount(0);
  await expect(
    panel.getByText("Downloaded CSV localization readiness audit."),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H3");
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/export*`);

  // Fresh open -> 404 workspace missing on JSON export clears everything
  await openSettings(page);
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await panel.getByLabel("Draft title").fill("Clear On 404");
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/export*`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    },
  );
  await panel.getByRole("button", { name: "Export localization JSON" }).click();
  await expect(
    panel.getByText("This workspace is no longer available."),
  ).toBeVisible();
  await expect(panel.getByLabel("Draft title")).toHaveCount(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/export*`);

  // Delayed 403 after temporary 503 on audit + real role downgrade to CLIENT
  await openSettings(page);
  await expect(
    page
      .getByRole("region", { name: "Workspace details", exact: true })
      .getByLabel("Workspace settings status"),
  ).toContainText("No unsaved settings changes.");
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  let stage = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/audit*`,
    async (route) => {
      stage += 1;
      if (stage === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "The service is temporarily unavailable. Please try again shortly.",
            },
          }),
        });
        return;
      }
      await db.membership.update({
        where: {
          userId_organizationId: { userId: user.id, organizationId: orgA.id },
        },
        data: { role: "CLIENT" },
      });
      await route.continue();
    },
  );
  await panel
    .getByRole("button", { name: "Refresh localization audit" })
    .click();
  await expect(panel.getByRole("alert")).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/audit*`);
});
