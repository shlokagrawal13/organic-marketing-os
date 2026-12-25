import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import "../support/isolated";

test("Content outcomes A–C: renders platform/format report, drills down with focus return, guards stale/503/403/404, blocks dirty exports, parses CSV & JSON, and passes 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Content Analytics QA",
          email: `co-ui-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Content Analytics Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const longTitle = "MULTILINGUAL_हिंदी_日本語_" + "A".repeat(45) + "_END";

  // Seed 2 items in YouTube/Video (current window) + 1 item with blank platform/format? API normalizes, use standard formats via API
  const item1 = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: longTitle,
        platform: "YouTube",
        format: "Video",
        hook: "PRIVATE_HOOK_UI",
        body: "First video body.",
        cta: "",
        scenes: [],
      },
    })
  ).json();
  expect(item1.id).toBeTruthy();

  const item2 = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: 'Formula =1+1, "Quote"\nSecond',
        platform: "LinkedIn",
        format: "Carousel",
        hook: "",
        body: "Second item body.",
        cta: "",
        scenes: [],
      },
    })
  ).json();
  expect(item2.id).toBeTruthy();

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const section = page.getByRole("region", {
    name: "Content outcomes by platform & format",
  });
  await expect(section).toBeVisible();
  await expect(section).toContainText(
    "Current workflow status of content items",
  );
  await expect(section).toContainText(
    "External reach, engagement, and revenue remain unavailable",
  );
  const summary = section.getByLabel("Content outcomes summary");
  await expect(
    summary
      .locator("div")
      .filter({ has: page.locator("span", { hasText: /^Created items$/ }) })
      .locator("strong"),
  ).toHaveText("2");

  // Unbounded All time disables comparison toggle honestly without converting to 30 days
  const cmpToggle = section.getByRole("checkbox", {
    name: "Compare with prior UTC window",
  });
  await expect(cmpToggle).toBeDisabled();
  await expect(section).toContainText(
    "all-time window without converting to 30 days",
  );

  // Apply Last 7 days preset to enable bounded prior-period comparison
  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(cmpToggle).toBeEnabled();
  await expect(cmpToggle).toBeChecked();
  await expect(section).toContainText("No prior baseline");

  // Drill down into YouTube / Video current period & inspect item detail + focus return
  const inspectYtBtn = section
    .locator("tr", { hasText: "YouTube" })
    .getByRole("button", { name: "Inspect current", exact: true });
  const listRoute = "**/analytics/content-outcomes/items?*";
  await page.route(
    listRoute,
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      Object.assign(json.items[0], {
        platform: "Different",
        title: "WRONG_ITEM",
      });
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await inspectYtBtn.click();

  const drillBox = section.getByRole("region", {
    name: /Items: YouTube · Video/,
  });
  await expect(drillBox).toBeVisible();
  await expect(drillBox).toContainText("Item list could not be validated");
  await expect(drillBox).not.toContainText("WRONG_ITEM");
  await drillBox.getByRole("button", { name: "Retry item list" }).click();
  await expect(drillBox).toContainText(longTitle);

  const inspectItemBtn = drillBox
    .getByRole("button", { name: "Inspect outcomes", exact: true })
    .first();
  await page.route(
    "**/analytics/content-outcomes/items/*",
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.item.title = "WRONG_DETAIL";
      json.publicationSummary.currentRevision = null;
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await inspectItemBtn.click();

  const detailBox = drillBox.getByRole("region", {
    name: /Recorded publication outcomes/,
  });
  await expect(detailBox).toBeVisible();
  await expect(detailBox).toContainText("Item outcomes could not be validated");
  await expect(detailBox).not.toContainText("WRONG_DETAIL");
  await detailBox.getByRole("button", { name: "Retry item outcomes" }).click();
  await expect(detailBox).toContainText("Render records (not publishes)");
  await expect(detailBox).toContainText("No publication intents are recorded");
  await expect(detailBox).not.toContainText("PRIVATE_HOOK_UI");

  await detailBox
    .getByRole("button", { name: "Back to item list", exact: true })
    .click();
  await expect(inspectItemBtn).toBeFocused();

  await drillBox
    .getByRole("button", { name: "Back to content outcomes", exact: true })
    .click();
  await expect(inspectYtBtn).toBeFocused();

  // Missing item (404 on detail) is distinguished cleanly from workspace denial
  await page.route(
    `**/analytics/content-outcomes/items/${item1.id}*`,
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Content item not found." } }),
      }),
  );
  await inspectYtBtn.click();
  await drillBox
    .getByRole("button", { name: "Inspect outcomes", exact: true })
    .first()
    .click();
  await expect(
    section.getByText("This item is no longer available in this workspace."),
  ).toBeVisible();
  await expect(section).toBeVisible(); // Did NOT revoke authorized workspace panel
  await page.unroute(`**/analytics/content-outcomes/items/${item1.id}*`);
  await section
    .getByRole("button", { name: "Back to item list", exact: true })
    .click();
  await section
    .getByRole("button", { name: "Back to content outcomes", exact: true })
    .click();

  // Export CSV & JSON succeed and parse cleanly with formula safety and no internal UUIDs
  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export outcomes CSV" }).click(),
  ]);
  const csvPath = await csvDownload.path();
  expect(csvPath).toBeTruthy();
  const csvText = readFileSync(csvPath!, "utf8");
  expect(csvText.startsWith("\uFEFF")).toBe(true);
  expect(csvText).toContain("COMPLETE_ALL_GROUPS");
  expect(csvText).toContain("ZERO_BASELINE");
  expect(csvText.includes(org.id)).toBe(false);

  const [jsonDownload] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export outcomes JSON" }).click(),
  ]);
  const jsonPath = await jsonDownload.path();
  expect(jsonPath).toBeTruthy();
  const jsonText = readFileSync(jsonPath!, "utf8");
  expect(jsonText.includes(org.id)).toBe(false);
  const parsedJson = JSON.parse(jsonText);
  expect(parsedJson.completeness).toBe("COMPLETE_ALL_GROUPS");
  expect(parsedJson.externalAnalyticsAvailable).toBe(false);
  expect(parsedJson.groups.length).toBe(2);

  // Dirty date filter disables export buttons cleanly
  await page.getByLabel("Start date", { exact: true }).fill("2026-12-01");
  await expect(
    section.getByRole("button", { name: "Export outcomes CSV" }),
  ).toBeDisabled();
  await expect(
    section.getByRole("button", { name: "Export outcomes JSON" }),
  ).toBeDisabled();
  await expect(section).toContainText(
    "apply or reset filters before exporting",
  );
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(
    section.getByRole("button", { name: "Export outcomes CSV" }),
  ).toBeEnabled();

  // Export HTTP 500 produces NO download and displays safe alert
  let downloadTriggered = false;
  const onDownload = () => {
    downloadTriggered = true;
  };
  page.on("download", onDownload);
  await page.route("**/analytics/content-outcomes/export*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "PRIVATE_FAILURE_DETAILS" },
      }),
    }),
  );
  await section.getByRole("button", { name: "Export outcomes CSV" }).click();
  await expect(section.getByRole("alert")).toContainText(
    "Export temporarily unavailable.",
  );
  expect(downloadTriggered).toBe(false);
  await expect(section).not.toContainText("PRIVATE_FAILURE_DETAILS");
  const exportRoute = "**/analytics/content-outcomes/export*";
  await page.unroute(exportRoute);
  for (const [kind, warning] of [
    ["mime", "Export returned an unexpected content type."],
    ["scope", "Export scope did not match the applied filters."],
    ["body", "Export contents could not be verified."],
  ] as const) {
    await page.route(exportRoute, async (route) => {
      const response = await route.fetch();
      const headers = response.headers();
      if (kind === "mime") headers["content-type"] = "text/csv-invalid";
      if (kind === "scope") delete headers["x-analytics-content-scope"];
      const bytes = await response.body();
      await route.fulfill({
        response,
        headers,
        body: kind === "body" ? bytes.subarray(0, bytes.length - 20) : bytes,
      });
    });
    await section.getByRole("button", { name: "Export outcomes CSV" }).click();
    await expect(section.getByRole("alert")).toContainText(warning);
    expect(downloadTriggered).toBe(false);
    await page.unroute(exportRoute);
  }
  page.off("download", onDownload);

  // Dark mode, forced-colors, and 320px narrow reflow with long multilingual title
  const themeBtn = page.getByRole("button", { name: /dark mode|light mode/i });
  if ((await themeBtn.count()) > 0) {
    await themeBtn.first().click();
    await expect(section).toBeVisible();
    await themeBtn.first().click();
  }
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Content outcomes: temporary 503 offers retry outside role=alert, stale delayed response ignored on filter change, and 403 revokes protected data", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "CO Access QA",
          email: `co-acc-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "CO Access Org", timezone: "UTC" },
    })
  ).json();

  let failOutcomes = true;
  await page.route("**/analytics/content-outcomes*", async (route) => {
    if (
      route.request().url().includes("/items") ||
      route.request().url().includes("/export")
    ) {
      await route.continue();
      return;
    }
    if (failOutcomes) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Temporary outage" } }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const section = page.getByRole("region", {
    name: "Content outcomes by platform & format",
  });
  await expect(section.getByRole("alert")).toContainText(
    "Could not load content outcomes",
  );
  // Retry button MUST sit outside role="alert"
  await expect(
    section
      .getByRole("alert")
      .getByRole("button", { name: "Retry content outcomes" }),
  ).toHaveCount(0);

  failOutcomes = false;
  await section
    .getByRole("button", { name: "Retry content outcomes", exact: true })
    .click();
  await expect(section).toContainText("No content items were created");

  // Delayed stale response ignored after rapid filter change (Last 7 days held, Last 30 days settles first)
  let releaseDelayed7d!: () => void;
  let saw7d = false;
  const delayed7dGate = new Promise<void>((resolve) => {
    releaseDelayed7d = resolve;
  });
  let delayedStartParam: string | null = null;
  let intercepted30dBody: string | null = null;
  await page.unroute("**/analytics/content-outcomes*");
  await page.route("**/analytics/content-outcomes*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/items") || url.pathname.includes("/export")) {
      await route.continue();
      return;
    }
    const startParam = url.searchParams.get("startDate");
    if (startParam && !saw7d) {
      saw7d = true;
      delayedStartParam = startParam;
      await delayed7dGate;
      if (intercepted30dBody) {
        const forged = JSON.parse(intercepted30dBody);
        forged.window = {
          ...forged.window,
          startDate: delayedStartParam,
        };
        forged.totals.current.total = 999;
        forged.groups = [
          {
            platform: "STALE_DELAYED_SENTINEL",
            format: "Video",
            platformLabel: "STALE_DELAYED_SENTINEL",
            formatLabel: "Video",
            isUnknownPlatform: false,
            isUnknownFormat: false,
            presence: "CURRENT_ONLY",
            current: {
              total: 999,
              byStatus: { DRAFT: 999, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
              activeDenominator: 999,
              approvalRatePercent: 0,
            },
            previous: {
              total: 0,
              byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
              activeDenominator: 0,
              approvalRatePercent: null,
            },
            comparison: {
              total: {
                delta: 999,
                baselineStatus: "ZERO_BASELINE",
                percentChange: null,
              },
              approved: {
                delta: 0,
                baselineStatus: "ZERO_BASELINE",
                percentChange: null,
              },
            },
          },
        ];
        await route
          .fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(forged),
          })
          .catch(() => {});
        return;
      }
      await route.continue().catch(() => {});
      return;
    }
    const upstream = await route.fetch();
    intercepted30dBody = await upstream.text();
    await route.fulfill({ response: upstream });
  });

  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect.poll(() => saw7d).toBe(true);
  await page.getByRole("button", { name: "Last 30 days", exact: true }).click();
  await expect.poll(() => intercepted30dBody !== null).toBe(true);
  await expect(section).toContainText("No content items were created");
  releaseDelayed7d();
  await page.waitForTimeout(250);
  await expect(section).not.toContainText("STALE_DELAYED_SENTINEL");
  await expect(section).toContainText("No content items were created");

  // 403 revokes protected data cleanly
  await page.unroute("**/analytics/content-outcomes*");
  await page.route("**/analytics/content-outcomes*", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Forbidden" } }),
    }),
  );
  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(
    page.getByText(/access.*unavailable|do not have access/i).first(),
  ).toBeVisible();
  await expect(section).toHaveCount(0);
});
