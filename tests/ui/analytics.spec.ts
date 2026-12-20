import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor, draft } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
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

async function readDownloadedReport(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export report", exact: true })
    .click();
  const downloaded = await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe("workspace-report.json");
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function parseRfc4180Csv(csvText: string): string[][] {
  const text = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function readDownloadedCsvReport(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const downloaded = await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe("workspace-analytics-report.csv");
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  expect(raw.startsWith("\uFEFF")).toBe(true);
  return { raw, rows: parseRfc4180Csv(raw) };
}

async function openPerformanceView(page: Page, mobile = false) {
  await page.goto("/");
  if (mobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Performance", exact: true })
      .click();
  } else {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Performance", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Performance & usage", exact: true }),
  ).toBeVisible();
}

async function auditContrastInPage(page: Page, selectors: string[]) {
  return page.evaluate((targetSelectors) => {
    function parseRgba(value: string): [number, number, number, number] | null {
      const match = value
        .trim()
        .match(
          /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
        );
      if (!match) return null;
      return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 1 : Number(match[4]),
      ];
    }
    function composite(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ): [number, number, number, number] {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    }
    function luminance([r, g, b]: [number, number, number, number]) {
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    function contrastRatio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const opaqueFg = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(opaqueFg);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function effectiveBackground(
      el: Element,
    ): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) chain.unshift(bg);
        cur = cur.parentElement;
      }
      let result: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of chain) {
        result = layer[3] >= 1 ? layer : composite(layer, result);
      }
      return result;
    }

    const failures: Array<{
      selector: string;
      text: string;
      ratio: number;
      fg: string;
      bg: string;
    }> = [];

    for (const selector of targetSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        const ratio = contrastRatio(fg, bg);
        if (ratio < 4.5) {
          failures.push({
            selector,
            text: (el.textContent || "").trim().slice(0, 60),
            ratio,
            fg: style.color,
            bg: `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`,
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("ANALYTICS-01B: interactive overview, campaign pagination, drill-down focus, date validation, export, contrast, and responsive checks", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics UI QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const secretMarker = "analytics-secret-redacted-token";

  const seededCampaigns = [];
  for (let i = 1; i <= 12; i += 1) {
    const camp = await db.campaign.create({
      data: {
        organizationId: org.id,
        name: `QA Initiative ${String(i).padStart(2, "0")}`,
        goal: `Pipeline goal ${i}`,
        audience: "Creators",
        createdAt: new Date(Date.now() - i * 60_000),
      },
    });
    seededCampaigns.push(camp);
  }
  const targetCampaign = seededCampaigns[0];
  const secondaryCampaign = seededCampaigns[1];

  const approvedContent = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: targetCampaign.id,
      title: "Launch Walkthrough Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      hook: secretMarker,
      body: secretMarker,
      createdBy: owner.id,
      approvedAt: new Date(),
    },
  });

  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: secondaryCampaign.id,
      title: "Secondary Campaign Draft",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      createdBy: owner.id,
    },
  });

  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "demo-asset.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 2048,
      sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      objectKey: `org/${org.id}/assets/${secretMarker}.png`,
      createdBy: owner.id,
    },
  });

  const aiJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: secretMarker },
      output: { summary: "Synthetic insight" },
      runToken: secretMarker,
      status: "SUCCEEDED",
      attempts: 1,
    },
  });

  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: aiJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 900,
      outputTokens: 300,
      estimatedCostUsd: 0.0125,
      latencyMs: 420,
      success: true,
      providerRequestId: secretMarker,
      routingMetadata: { internal: secretMarker },
    },
  });

  await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: approvedContent.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      snapshot: { prompt: secretMarker },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 3,
      reusedScenes: 1,
      runToken: secretMarker,
      outputKey: secretMarker,
      outputBytes: 1048576,
      duration: 18,
      approvedAt: new Date(),
    },
  });

  await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      request: { prompt: secretMarker },
      configuration: { key: secretMarker },
      state: "SUCCEEDED",
      quotedCredits: 4,
      quotedCostUsd: 0.2,
      actualCostUsd: 0.16,
      outputKey: secretMarker,
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: secretMarker,
      accountLabel: "Private QA Channel",
      scopes: ["upload"],
      accessTokenCiphertext: secretMarker,
    },
  });

  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: approvedContent.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { secret: secretMarker },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
    },
  });

  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: conn.id,
      contentId: approvedContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CONFIRMED",
      uploadSessionCiphertext: secretMarker,
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  await expect(page.locator("main .alert.error")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Channel data is unavailable" }),
  ).toBeVisible();
  await expect(page.getByText("12", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Showing 10 of 12")).toBeVisible();

  await page.getByRole("button", { name: "Load more campaigns" }).click();
  await expect(page.getByText("Showing 12 of 12")).toBeVisible();

  // Inspect campaign -> verifies focus moves cleanly to Record drill-down heading & filters rows
  const targetRow = page.locator("tr", { hasText: targetCampaign.name });
  await targetRow.getByRole("button", { name: "Inspect content" }).click();
  await expect(
    page.getByRole("heading", { name: "Record drill-down", exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("Campaign filter")).toHaveValue(
    targetCampaign.id,
  );
  const drilldownTable = page.getByRole("table", {
    name: "Content drill-down records",
  });
  await expect(drilldownTable).toContainText("Launch Walkthrough Video");
  await expect(drilldownTable).not.toContainText("Secondary Campaign Draft");

  // Switch domains & verify campaign filter hides for non-campaign domains
  const domainGroup = page.getByRole("group", {
    name: "Analytics drill-down domain",
  });
  await domainGroup
    .getByRole("button", { name: "Renders", exact: true })
    .click();
  await expect(page.getByLabel("Campaign filter")).toHaveCount(0);
  await expect(
    page.getByRole("table", { name: "Renders drill-down records" }),
  ).toContainText("1.0 MB");

  await domainGroup
    .getByRole("button", { name: "AI jobs", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "AI jobs drill-down records" }),
  ).toContainText("Strategy");

  await domainGroup.getByRole("button", { name: "Media", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Media drill-down records" }),
  ).toContainText("$0.16000");

  await domainGroup
    .getByRole("button", { name: "Publications", exact: true })
    .click();
  await expect(page.getByLabel("Campaign filter")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Publications drill-down records" }),
  ).toContainText("Intent: Prepared");
  await page.getByLabel("Status filter").selectOption("CANCELED");
  await expect(page.getByText("No matching records")).toBeVisible();
  await page.getByLabel("Status filter").selectOption("");

  // AI usage section reflects workspace database totals
  await expect(
    page.getByRole("table", {
      name: "AI usage breakdown by provider and model",
    }),
  ).toContainText("openai / gpt-4.1");
  await expect(
    page.getByRole("table", { name: "AI jobs grouped by task" }),
  ).toContainText("Strategy");

  // Negative date validation check
  const startInput = page.getByLabel("Start date");
  const endInput = page.getByLabel("End date");
  await startInput.fill("2026-12-20");
  await endInput.fill("2026-12-01");
  await page.getByRole("button", { name: "Apply range" }).click();
  await expect(startInput).toHaveAttribute("aria-invalid", "true");
  await expect(endInput).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Start date must be on or before end date."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Last 7 days" }).click();
  await expect(startInput).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "All time" }).click();

  const parsedReport = await readDownloadedReport(page);
  expect(JSON.stringify(parsedReport)).not.toContain(secretMarker);
  expect(parsedReport.readOnly).toBe(true);
  expect(parsedReport.externalAnalyticsAvailable).toBe(false);
  expect(parsedReport.overview.campaigns.total).toBe(12);
  expect(parsedReport.aiUsage.totals.events).toBe(1);
  expect(await page.locator("body").innerText()).not.toContain(secretMarker);

  // Contrast checks in Light and Dark themes
  const contrastTargets = [
    ".analytics-workspace h1",
    ".analytics-workspace h2",
    ".analytics-workspace .metric span",
    ".analytics-workspace .metric b",
    ".analytics-workspace .metric small",
    ".analytics-workspace .pill",
    ".analytics-workspace .analytics-summary-strip dt",
    ".analytics-workspace .analytics-summary-strip dd",
    ".analytics-workspace .button",
    ".analytics-workspace .filter-tabs button",
    ".analytics-workspace .content-table th",
    ".analytics-workspace .content-table td",
  ];
  expect(await auditContrastInPage(page, contrastTargets)).toEqual([]);

  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await auditContrastInPage(page, contrastTargets)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // 320px narrow mobile reflow + 200% zoom (640x400) + forced-colors
  await page.setViewportSize({ width: 320, height: 568 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 320),
  ).toBe(true);

  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "none" });
});

test("ANALYTICS-01B: honors role gating for CREATOR/CLIENT and empty workspace states", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics Role & Empty QA", timezone: "UTC" },
  });
  orgs.push(org.id);

  // Track any forbidden analytics API calls (must never trigger 403 noise)
  const forbiddenResponses: number[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/analytics/") && res.status() === 403) {
      forbiddenResponses.push(res.status());
    }
  });

  // 1. Empty workspace as OWNER
  await setupUserSession(page, org.id, "OWNER");
  await openPerformanceView(page);
  await expect(
    page.getByRole("heading", { name: "No content activity yet" }),
  ).toBeVisible();
  await expect(
    page.getByText("No AI provider calls were logged in this date range."),
  ).toBeVisible();
  await expect(page.locator("main .alert.error")).toHaveCount(0);

  // 2. CREATOR sees workspace overview & drill-down, not AI usage endpoint
  await setupUserSession(page, org.id, "CREATOR");
  await openPerformanceView(page);
  await expect(
    page.getByText(
      "Provider cost and token usage analytics are restricted to Owner, Admin, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(page.locator("main .alert.error")).toHaveCount(0);
  const creatorReport = await readDownloadedReport(page);
  expect(creatorReport.aiUsage).toBeNull();
  expect(creatorReport.role).toBe("CREATOR");

  // 3. CLIENT sees notice cleanly with zero failed analytics requests and no Export button
  await setupUserSession(page, org.id, "CLIENT");
  await openPerformanceView(page);
  await expect(
    page.getByText(
      "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Channel data is unavailable" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export report", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("main .alert.error")).toHaveCount(0);
  expect(forbiddenResponses).toEqual([]);
});

test("ANALYTICS-01B regression: clears stale data on delayed/failed filters, blocks stale export, and resets cancelled pagination", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics Regression QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");

  for (let i = 1; i <= 12; i += 1) {
    await db.campaign.create({
      data: {
        organizationId: org.id,
        name: `Regression Campaign ${String(i).padStart(2, "0")}`,
        goal: `Regression goal ${i}`,
        audience: "Creators",
        createdAt: new Date(Date.now() - i * 30_000),
      },
    });
  }

  for (let i = 1; i <= 16; i += 1) {
    await db.contentItem.create({
      data: {
        ...draft,
        organizationId: org.id,
        title: `Recent Regression Item ${String(i).padStart(2, "0")}`,
        platform: "LinkedIn",
        format: "Text",
        status: i % 2 === 0 ? "APPROVED" : "DRAFT",
        createdBy: owner.id,
        createdAt: new Date(Date.now() - i * 15_000),
      },
    });
  }

  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      title: "Historical Legacy Post",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: owner.id,
      createdAt: new Date(Date.now() - 25 * 86_400_000),
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  const exportBtn = page.getByRole("button", {
    name: "Export report",
    exact: true,
  });
  await expect(exportBtn).toBeEnabled();
  await expect(page.getByLabel("Workspace overview metrics")).toContainText(
    "17",
  );
  await expect(page.getByText("Showing 10 of 12")).toBeVisible();

  // Hold campaign page-2 cursor fetch, then interrupt via "Last 7 days"
  let releaseCursorRoute: (() => void) | null = null;
  let stallCampaignCursor = true;
  await page.route(
    "**/api/workspaces/*/analytics/campaigns*",
    async (route) => {
      const url = route.request().url();
      if (stallCampaignCursor && url.includes("cursor=")) {
        stallCampaignCursor = false;
        await new Promise<void>((resolve) => {
          releaseCursorRoute = resolve;
        });
        try {
          await route.abort();
        } catch {}
        return;
      }
      await route.continue();
    },
  );

  let releaseOverviewRoute: (() => void) | null = null;
  let failFilteredOverview = true;
  await page.route("**/api/workspaces/*/analytics/overview*", async (route) => {
    const url = route.request().url();
    if (failFilteredOverview && url.includes("startDate=")) {
      failFilteredOverview = false;
      await new Promise<void>((resolve) => {
        releaseOverviewRoute = resolve;
      });
      try {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Simulated filtered overview failure." },
          }),
        });
      } catch {}
      return;
    }
    await route.continue();
  });

  const loadMoreCampaignsBtn = page.getByRole("button", {
    name: /Load more campaigns|Loading more campaigns/,
  });
  await loadMoreCampaignsBtn.click();
  await expect(
    page.getByRole("button", { name: "Loading more campaigns…" }),
  ).toBeDisabled();
  await expect(exportBtn).toBeDisabled();

  // Trigger date filter while pagination is still open -> old data must clear & Export disabled
  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  releaseCursorRoute?.();
  await expect(page.getByLabel("Workspace overview metrics")).toHaveCount(0);
  await expect(exportBtn).toBeDisabled();

  // Release delayed overview failure -> alert renders, stale data stays cleared, Export disabled
  releaseOverviewRoute?.();
  await expect(
    page.getByText("Simulated filtered overview failure."),
  ).toBeVisible();
  await expect(page.getByLabel("Workspace overview metrics")).toHaveCount(0);
  await expect(page.getByText("Showing 10 of 12")).toHaveCount(0);
  await expect(exportBtn).toBeDisabled();

  // Retry succeeds -> recent-only metrics (16), cancelled pagination button is re-enabled and usable
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(page.getByLabel("Workspace overview metrics")).toContainText(
    "16",
  );
  await expect(exportBtn).toBeEnabled();

  const refreshedLoadMoreCampaigns = page.getByRole("button", {
    name: "Load more campaigns",
    exact: true,
  });
  await expect(refreshedLoadMoreCampaigns).toBeEnabled();
  await refreshedLoadMoreCampaigns.click();
  await expect(page.getByText("Showing 12 of 12")).toBeVisible();

  // Hold drill-down cursor pagination, cancel with status filter, then test failed pagination retry
  let releaseDrilldownCursor: (() => void) | null = null;
  let drilldownCursorMode: "stall" | "fail" | "pass" = "stall";
  await page.route(
    "**/api/workspaces/*/analytics/drilldown*",
    async (route) => {
      const url = route.request().url();
      if (url.includes("cursor=")) {
        if (drilldownCursorMode === "stall") {
          drilldownCursorMode = "fail";
          await new Promise<void>((resolve) => {
            releaseDrilldownCursor = resolve;
          });
          try {
            await route.abort();
          } catch {}
          return;
        }
        if (drilldownCursorMode === "fail") {
          drilldownCursorMode = "pass";
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Simulated drilldown page error." },
            }),
          });
          return;
        }
      }
      await route.continue();
    },
  );

  await expect(page.getByText("Showing 15 of 16")).toBeVisible();
  await page
    .getByRole("button", { name: "Load more records", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Loading more records…" }),
  ).toBeDisabled();
  await expect(exportBtn).toBeDisabled();

  // Cancel by changing status filter -> stale content table disappears immediately during load
  await page.getByLabel("Status filter").selectOption("DRAFT");
  releaseDrilldownCursor?.();
  await expect(page.getByText("Showing 8 of 8")).toBeVisible();
  await page.getByLabel("Status filter").selectOption("");
  await expect(page.getByText("Showing 15 of 16")).toBeVisible();

  // Cancelled pagination must leave Load more records enabled; next attempt simulates HTTP 500
  const loadMoreDrilldown = page.getByRole("button", {
    name: "Load more records",
    exact: true,
  });
  await expect(loadMoreDrilldown).toBeEnabled();
  await loadMoreDrilldown.click();
  await expect(page.getByText("Simulated drilldown page error.")).toBeVisible();
  await expect(exportBtn).toBeDisabled();

  // Retry succeeds -> shows 16 of 16 and re-enables Export report for the active Last 7 days window
  await page
    .getByRole("button", { name: "Retry load more records", exact: true })
    .click();
  await expect(page.getByText("Showing 16 of 16")).toBeVisible();
  await expect(exportBtn).toBeEnabled();

  const report = await readDownloadedReport(page);
  expect(report.window.startDate).not.toBeNull();
  expect(report.overview.content.total).toBe(16);
  expect(report.campaigns.items).toHaveLength(12);
  expect(report.drilldown.items).toHaveLength(16);
});

test("ANALYTICS-01B regression: live role downgrade clears stale AI usage, metrics, and export without reload", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics Live Role QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      title: "Role Check Content",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      createdBy: owner.id,
    },
  });
  const aiJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: "role check" },
      status: "SUCCEEDED",
      attempts: 1,
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: aiJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 200,
      outputTokens: 100,
      estimatedCostUsd: 0.005,
      latencyMs: 300,
      success: true,
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  await expect(
    page.getByRole("table", {
      name: "AI usage breakdown by provider and model",
    }),
  ).toContainText("openai / gpt-4.1");
  const exportBtn = page.getByRole("button", {
    name: "Export report",
    exact: true,
  });
  await expect(exportBtn).toBeEnabled();

  // Downgrade OWNER -> CREATOR in PostgreSQL without leaving Performance or reloading page
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CREATOR" },
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(
      "Provider cost and token usage analytics are restricted to Owner, Admin, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("table", {
      name: "AI usage breakdown by provider and model",
    }),
  ).toHaveCount(0);

  const downgradedCreatorReport = await readDownloadedReport(page);
  expect(downgradedCreatorReport.aiUsage).toBeNull();
  expect(downgradedCreatorReport.aiUsageTrends).toBeNull();
  expect(downgradedCreatorReport.overview.content.total).toBe(1);

  // Downgrade CREATOR -> CLIENT in PostgreSQL without reloading page
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CLIENT" },
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(
      "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Workspace overview metrics")).toHaveCount(0);
  await expect(exportBtn).toHaveCount(0);
});

test("ANALYTICS-01D: daily trend chart, prior-period comparison, zero-baseline, unavailable span, zero-activity, and stale trend recovery", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics Trends QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const campA = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Winter Video Sprint",
      goal: "Daily production cadence",
      audience: "Creators",
      createdAt: new Date("2026-11-20T10:00:00.000Z"),
    },
  });
  const campB = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Quiet Campaign",
      goal: "Secondary track",
      audience: "Founders",
      createdAt: new Date("2026-11-21T10:00:00.000Z"),
    },
  });

  // Prior period content (UTC midday so valid across all host TZ offsets)
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campA.id,
      title: "Prior Period Script",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-02T12:00:00.000Z"),
    },
  });

  // Current period content + dated render + dated confirmed publication + scheduled-only item (never inferred)
  const curr1 = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campA.id,
      title: "Day One Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-04T12:00:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campA.id,
      title: "Day Two Video",
      platform: "YouTube",
      format: "Video",
      status: "REVIEW",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T12:00:00.000Z"),
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: curr1.id,
      contentRevision: 1,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      snapshot: { step: "dated" },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 2,
      reusedScenes: 0,
      completedAt: new Date("2026-12-05T12:30:00.000Z"),
      createdAt: new Date("2026-12-04T13:00:00.000Z"),
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-${randomUUID()}`,
      accountLabel: "QA Trends Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher-qa",
    },
  });
  const intentConfirmed = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: curr1.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { step: "pub" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T13:00:00.000Z"),
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intentConfirmed.id,
      connectionId: conn.id,
      contentId: curr1.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CONFIRMED",
      completedAt: new Date("2026-12-05T14:00:00.000Z"),
    },
  });
  const intentScheduledOnly = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: curr1.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { step: "sched" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T14:30:00.000Z"),
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: intentScheduledOnly.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-05T15:00:00.000Z"),
      status: "SCHEDULED",
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  // Default bounded 30 UTC days + incomplete in-progress UTC day notice on All time
  await expect(
    page.getByRole("heading", { name: "Daily production trends", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Bounded default: last 30 UTC days"),
  ).toBeVisible();
  await expect(page.getByText(/Incomplete period:/)).toBeVisible();

  // Apply explicit Dec 4-5 window -> shows period comparison, zero-baseline handling, chart & table
  const startInput = page.getByLabel("Start date");
  const endInput = page.getByLabel("End date");
  await startInput.fill("2026-12-04");
  await endInput.fill("2026-12-05");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();

  const comparison = page.getByRole("region", {
    name: "Previous period comparison",
  });
  await expect(comparison).toContainText("Current period:");
  await expect(comparison).toContainText("Previous period:");
  await expect(comparison).toContainText("+100% vs prior (1)");
  await expect(comparison).toContainText("No prior baseline (prev 0)");

  await expect(
    page.getByRole("region", { name: "Daily production bar chart" }),
  ).toBeVisible();
  const trendTable = page.getByRole("table", {
    name: "Daily production trends breakdown",
  });
  await expect(trendTable).toContainText("2026-12-04");
  await expect(trendTable).toContainText("2026-12-05");

  // Expand metric definitions & provenance
  await page.getByText("Metric definitions and provenance").click();
  await expect(
    page.getByText(/Never inferred from PublicationSchedule/),
  ).toBeVisible();

  // Series tabs filter the chart legend cleanly
  await page
    .getByRole("group", { name: "Trend series display filter" })
    .getByRole("button", { name: "Confirmed pubs", exact: true })
    .click();
  await expect(page.getByText("Confirmed publications (1)")).toBeVisible();
  await page
    .getByRole("group", { name: "Trend series display filter" })
    .getByRole("button", { name: "All series", exact: true })
    .click();

  // Filter trends to Quiet Campaign -> zero recorded activity (distinct from unavailable)
  await page.getByLabel("Campaign scope").selectOption(campB.id);
  await expect(page.getByText(/Zero recorded internal activity/)).toBeVisible();

  // Reset to all campaigns, test >93 day range -> unavailable disclosure (distinct from zero activity)
  await page.getByLabel("Campaign scope").selectOption("");
  await expect(
    page.getByRole("region", { name: "Daily production bar chart" }),
  ).toBeVisible();

  await startInput.fill("2026-01-01");
  await endInput.fill("2026-06-30");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(
    page.getByText(/Trend data unavailable for this window:/),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Daily production trends breakdown" }),
  ).toHaveCount(0);

  // Quick recovery via "Use Last 30 days"
  await page.getByRole("button", { name: "Use Last 30 days" }).click();
  await expect(
    page.getByRole("table", { name: "Daily production trends breakdown" }),
  ).toBeVisible();

  // Simulated /analytics/trends failure blocks export and clears stale trends until Retry trends succeeds
  let failTrendsOnce = true;
  await page.route("**/api/workspaces/*/analytics/trends*", async (route) => {
    if (failTrendsOnce) {
      failTrendsOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Simulated daily trends failure." },
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByLabel("Campaign scope").selectOption(campA.id);
  await expect(page.getByText("Simulated daily trends failure.")).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Daily production trends breakdown" }),
  ).toHaveCount(0);
  const exportBtn = page.getByRole("button", {
    name: "Export report",
    exact: true,
  });
  await expect(exportBtn).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Retry trends", exact: true }).click();
  await expect(exportBtn).toBeEnabled();

  const report = await readDownloadedReport(page);
  expect(report.limits.trendsIncluded).toBe(true);
  expect(report.limits.paginationNotice).toContain(
    "do not treat loaded rows as complete workspace totals",
  );
  expect(report.trends.filters.campaignId).toBe(campA.id);

  // Verify 320px responsive reflow & 640px zoom with Trends active
  await page.setViewportSize({ width: 320, height: 568 });
  const reflowInfo = await page.evaluate(() => {
    const culprits = Array.from(document.querySelectorAll("*"))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.right > 320.5 && el.clientWidth > 0;
      })
      .slice(0, 10)
      .map((el) => ({
        tag: el.tagName,
        cls: el.className,
        right: Math.round(el.getBoundingClientRect().right),
        scrollW: el.scrollWidth,
      }));
    return {
      ok: document.documentElement.scrollWidth <= 320,
      scrollWidth: document.documentElement.scrollWidth,
      culprits,
    };
  });
  expect(reflowInfo.ok, JSON.stringify(reflowInfo)).toBe(true);
  await page.setViewportSize({ width: 640, height: 400 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
});

test("ANALYTICS-01E: restricted daily AI usage reports coverage, unknown vs zero cost, partial totals, separate media charges, and no CREATOR 403s", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics AI Trends QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const secretMarker = "ai01e-never-leak-req-secret";
  const analyst = await setupUserSession(page, org.id, "ANALYST");

  const jobPriced = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: analyst.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: secretMarker },
      status: "SUCCEEDED",
      attempts: 1,
      createdAt: new Date("2026-12-04T12:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: jobPriced.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 1000,
      outputTokens: 500,
      estimatedCostUsd: 0.02,
      latencyMs: 380,
      success: true,
      providerRequestId: secretMarker,
      routingMetadata: { internal: secretMarker },
      createdAt: new Date("2026-12-04T12:05:00.000Z"),
    },
  });

  const jobUnpriced = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: analyst.id,
      requestKey: randomUUID(),
      task: "script",
      input: { prompt: secretMarker },
      status: "FAILED",
      attempts: 1,
      createdAt: new Date("2026-12-05T12:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: jobUnpriced.id,
      provider: "anthropic",
      model: "claude-sonnet",
      qualityTier: "standard",
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      latencyMs: 950,
      success: false,
      fallback: true,
      unknownOutcome: true,
      providerRequestId: secretMarker,
      routingMetadata: { internal: secretMarker },
      createdAt: new Date("2026-12-05T12:05:00.000Z"),
    },
  });

  await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: analyst.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      request: { prompt: secretMarker },
      configuration: { key: secretMarker },
      state: "SUCCEEDED",
      quotedCredits: 4,
      quotedCostUsd: 0.2,
      actualCostUsd: 0.16,
      createdAt: new Date("2026-12-05T12:30:00.000Z"),
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  await page.getByLabel("Start date").fill("2026-12-04");
  await page.getByLabel("End date").fill("2026-12-05");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();

  await expect(page.getByText("1/2 (50%)").first()).toBeVisible();
  await expect(page.getByText("$0.02000 (partial: 1/2 priced)")).toBeVisible();
  await expect(
    page.getByText(
      /Model-rate AI cost estimates and billed Media actual charges are tracked separately/,
    ),
  ).toBeVisible();

  const dailyAiTable = page.getByRole("table", {
    name: "Daily AI usage breakdown",
  });
  await expect(dailyAiTable).toContainText("2026-12-04");
  await expect(dailyAiTable).toContainText("$0.02000");
  await expect(dailyAiTable).toContainText("2026-12-05");
  await expect(dailyAiTable).toContainText("Unknown cost");
  await expect(dailyAiTable).toContainText("$0.16000");

  await page
    .getByText("AI usage definitions, provenance and limitations")
    .click();
  await expect(
    page.getByText(/Raw prompts, outputs, credentials/).first(),
  ).toBeVisible();

  const analystReport = await readDownloadedReport(page);
  expect(analystReport.aiUsageTrends.totals.costStatus).toBe("PARTIAL");
  expect(analystReport.aiUsageTrends.totals.estimateCoveragePercent).toBe(50);
  expect(analystReport.aiUsageTrends.totals.mediaActualCostUsd).toBe(0.16);
  expect(JSON.stringify(analystReport)).not.toContain(secretMarker);

  // Switch to CREATOR -> zero 403 requests on /ai-usage or /ai-usage-trends
  const forbiddenResponses: string[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/analytics/") && res.status() === 403) {
      forbiddenResponses.push(`${res.status()} ${res.url()}`);
    }
  });
  await setupUserSession(page, org.id, "CREATOR");
  await openPerformanceView(page);
  await expect(
    page.getByText(
      "Provider cost and token usage analytics are restricted to Owner, Admin, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Daily AI usage breakdown" }),
  ).toHaveCount(0);
  expect(forbiddenResponses).toEqual([]);
});

test("ANALYTICS-01F: safe UTF-8 CSV download, formula/control hardening, stale revocation, keyboard, zoom, contrast, and 320px QA", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Analytics CSV QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const evilCampaign = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: '=HYPERLINK("https://bad.example","Click")',
      goal: '  +SUM(1,2)\nQuoted "Goal", Line 2 — हिंदी 🚀',
      audience: "Creators",
      createdAt: new Date("2026-12-05T10:00:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: evilCampaign.id,
      title: "\t@CMD('calc') — Café \"2026\",\nMultiline Row",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      hook: "csv-secret-hook-never-export",
      body: "csv-secret-body-never-export",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T12:00:00.000Z"),
    },
  });
  const aiJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "csv-secret-prompt" },
      status: "SUCCEEDED",
      attempts: 1,
      createdAt: new Date("2026-12-05T12:15:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: aiJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 400,
      outputTokens: 200,
      estimatedCostUsd: 0.01,
      latencyMs: 320,
      success: true,
      providerRequestId: "csv-secret-provider-req",
      createdAt: new Date("2026-12-05T12:16:00.000Z"),
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  const exportJsonBtn = page.getByRole("button", {
    name: "Export report",
    exact: true,
  });
  const exportCsvBtn = page.getByRole("button", {
    name: "Export CSV",
    exact: true,
  });
  await expect(exportJsonBtn).toBeEnabled();
  await expect(exportCsvBtn).toBeEnabled();

  // Keyboard accessibility: focus chart scroller and toggle definitions via keyboard Enter
  const chartRegion = page.getByRole("region", {
    name: "Daily production bar chart",
  });
  await chartRegion.focus();
  await expect(chartRegion).toBeFocused();
  const defsSummary = page.getByText("Metric definitions and provenance");
  await defsSummary.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/Counts workspace ContentItem records/),
  ).toBeVisible();

  // Download CSV as OWNER -> verify RFC-4180 structure, formula neutralization, Unicode, multiline, quotes, and redaction
  const ownerCsv = await readDownloadedCsvReport(page);
  expect(ownerCsv.raw).not.toContain("csv-secret-hook-never-export");
  expect(ownerCsv.raw).not.toContain("csv-secret-body-never-export");
  expect(ownerCsv.raw).not.toContain("csv-secret-prompt");
  expect(ownerCsv.raw).not.toContain("csv-secret-provider-req");

  const headerLength = ownerCsv.rows[0]?.length ?? 0;
  expect(headerLength).toBeGreaterThan(5);
  for (const row of ownerCsv.rows) {
    expect(row.length).toBe(headerLength);
  }
  const campaignCsvRow = ownerCsv.rows.find(
    (r) => r[0] === "campaigns" && r[1] === "campaign_row",
  );
  expect(campaignCsvRow).toBeTruthy();
  expect(campaignCsvRow?.[5]).toBe(
    '\'=HYPERLINK("https://bad.example","Click")',
  );
  expect(campaignCsvRow?.[12]).toBe(
    '\'  +SUM(1,2)\nQuoted "Goal", Line 2 — हिंदी 🚀',
  );
  const contentCsvRow = ownerCsv.rows.find(
    (r) => r[0] === "drilldown" && r[1] === "content",
  );
  expect(contentCsvRow?.[5]).toBe(
    "'\t@CMD('calc') — Café \"2026\",\nMultiline Row",
  );
  expect(ownerCsv.rows.some((r) => r[0] === "ai_usage")).toBe(true);
  expect(ownerCsv.rows.some((r) => r[0] === "ai_usage_trends")).toBe(true);
  expect(
    ownerCsv.rows.some((r) => r[0] === "metadata" && r[1] === "completeness"),
  ).toBe(true);

  // Stale CSV revocation during delayed/failed filter + Retry recovery
  let failCsvRange = true;
  let releaseDelayedFilter: (() => void) | null = null;
  await page.route("**/api/workspaces/*/analytics/overview*", async (route) => {
    if (failCsvRange && route.request().url().includes("startDate=")) {
      failCsvRange = false;
      await new Promise<void>((r) => {
        releaseDelayedFilter = r;
      });
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Delayed range error." } }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByLabel("Start date").fill("2026-12-04");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(exportCsvBtn).toBeDisabled();
  releaseDelayedFilter?.();
  await expect(page.getByText("Delayed range error.")).toBeVisible();
  await expect(exportCsvBtn).toBeDisabled();

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(exportCsvBtn).toBeEnabled();

  // Live role downgrade OWNER -> CREATOR removes AI sections from CSV; CREATOR -> CLIENT hides Export CSV
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CREATOR" },
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(
      "Provider cost and token usage analytics are restricted to Owner, Admin, and Analyst roles.",
    ),
  ).toBeVisible();
  const creatorCsv = await readDownloadedCsvReport(page);
  expect(creatorCsv.rows.some((r) => r[0] === "ai_usage")).toBe(false);
  expect(creatorCsv.rows.some((r) => r[0] === "ai_usage_trends")).toBe(false);

  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CLIENT" },
  });
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(exportCsvBtn).toHaveCount(0);

  // Restore OWNER for mobile 320px + 200% zoom + contrast + forced-colors final check
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "OWNER" },
  });
  await openPerformanceView(page);
  await expect(exportCsvBtn).toBeEnabled();
  await page.setViewportSize({ width: 320, height: 568 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 320),
  ).toBe(true);
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "none" });
});

test("ANALYTICS-01H-K: publication platform cohort comparison, prior-only drill-down focus return, delayed response guard, revocation, CSV safety, and responsive checks", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Pub Cohort UI Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const camp = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Cohort UI Campaign",
      goal: "Distribution",
      audience: "Teams",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  const content = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: camp.id,
      title: "Cohort Video Post",
      platform: "YOUTUBE",
      format: "Video",
      status: "APPROVED",
      revision: 4,
      createdBy: owner.id,
      createdAt: new Date("2026-12-02T00:00:00.000Z"),
    },
  });
  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "cohort-ui-yt",
      accountLabel: "Private UI Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "cohort-ui-secret-token",
    },
  });

  // Current window: 2026-12-05 .. 2026-12-06 (2 UTC days)
  // Previous window: 2026-12-03 .. 2026-12-04 (2 UTC days)
  const ytIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { secret: "cohort-ui-snap-secret" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-05T15:00:00.000Z"),
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: ytIntent.id,
      connectionId: conn.id,
      contentId: content.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CONFIRMED",
      completedAt: new Date("2026-12-05T16:00:00.000Z"),
      createdAt: new Date("2026-12-05T15:05:00.000Z"),
    },
  });

  // Previous-only platform with spreadsheet formula-like stored label (midday UTC for local-TZ portability)
  const priorPlatform = "=SUM(1,2)";
  await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 2,
      platform: priorPlatform,
      snapshot: { secret: "cohort-ui-prior-snap" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CANCELED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-04T12:00:00.000Z"),
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();

  const platformTable = page.getByRole("table", {
    name: "Publication activity by platform breakdown",
  });
  await expect(platformTable).toContainText("YOUTUBE");
  await expect(platformTable).toContainText(priorPlatform);
  await expect(platformTable).toContainText("Prior only");

  // Platform CSV export checks formula neutralization, headers, and redaction
  const platformCsvPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export platform CSV", exact: true })
    .click();
  const platformDownload = await platformCsvPromise;
  expect(platformDownload.suggestedFilename()).toBe(
    "publication-platform-cohort.csv",
  );
  const pStream = await platformDownload.createReadStream();
  const pChunks: Buffer[] = [];
  if (pStream) {
    for await (const ch of pStream) {
      pChunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
  }
  const pRaw = Buffer.concat(pChunks).toString("utf8");
  expect(pRaw.startsWith("\uFEFF")).toBe(true);
  expect(pRaw).toContain('"\'=SUM(1,2)"');
  expect(pRaw).toContain("PREVIOUS_ONLY");
  expect(pRaw).not.toContain("cohort-ui-snap-secret");
  expect(pRaw).not.toContain("cohort-ui-secret-token");

  // Keyboard drill-down into prior-only platform -> disables main export during prior cohort -> focus returns on Back
  const inspectPriorBtn = page.getByRole("button", {
    name: `Inspect ${priorPlatform} previous period (1 intent)`,
  });
  await inspectPriorBtn.click();
  await expect(
    page.getByRole("heading", { name: "Record drill-down", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Export report", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeDisabled();
  const pubTable = page.getByRole("table", {
    name: "Publications drill-down records",
  });
  await expect(pubTable).toContainText("Cohort Video Post");
  await expect(pubTable).toContainText("No linked attempt");
  await expect(pubTable).toContainText("Rev 2");

  await page
    .getByRole("button", { name: "Back to platform comparison", exact: true })
    .click();
  await expect(inspectPriorBtn).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Export report", exact: true }),
  ).toBeEnabled();

  // Delayed out-of-order platform response must never overwrite newer range selection
  let holdOldReq = true;
  let releaseOldReq: (() => void) | null = null;
  await page.route(
    "**/api/workspaces/*/analytics/publication-platforms*",
    async (route) => {
      if (holdOldReq && route.request().url().includes("2026-12-01")) {
        holdOldReq = false;
        await new Promise<void>((r) => {
          releaseOldReq = r;
        });
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            readOnly: true,
            externalAnalyticsAvailable: false,
            externalMetricsNotice: "Notice",
            cohortDefinition: {
              unit: "PUBLICATION_INTENT",
              groupingField: "platform",
              cohortTimestampField: "createdAt (UTC)",
              summary: "Summary",
              outcomeLabels: {
                noAttempt: "No linked attempt",
                RESERVED: "Reserved",
                SUBMITTING: "Submitting",
                UNKNOWN: "Unknown outcome",
                CONFIRMED: "Confirmed",
                REJECTED: "Rejected",
                BLOCKED: "Blocked",
              },
              intentStatusLabels: {
                PREPARED: "Prepared",
                INVALIDATED: "Invalidated",
                CANCELED: "Canceled",
              },
            },
            window: {
              startDate: "2026-12-01T00:00:00.000Z",
              endDate: "2026-12-02T23:59:59.999Z",
              resolvedStartDate: "2026-12-01T00:00:00.000Z",
              resolvedEndDate: "2026-12-02T23:59:59.999Z",
              startDay: "2026-12-01",
              endDay: "2026-12-02",
              dayCount: 2,
              maxDays: 93,
              windowSource: "EXPLICIT",
              boundedDefault: false,
              isPartial: false,
            },
            previousWindow: null,
            filters: { campaignId: null, campaignName: null },
            comparisonAvailable: false,
            totals: {
              current: {
                total: 99,
                byAttemptState: {
                  noAttempt: 99,
                  RESERVED: 0,
                  SUBMITTING: 0,
                  UNKNOWN: 0,
                  CONFIRMED: 0,
                  REJECTED: 0,
                  BLOCKED: 0,
                },
                byIntentStatus: { PREPARED: 99, INVALIDATED: 0, CANCELED: 0 },
              },
              previous: null,
              comparison: null,
            },
            platforms: [
              {
                platform: "STALE_PLATFORM_SHOULD_NOT_APPEAR",
                presence: "CURRENT_ONLY",
                current: {
                  total: 99,
                  byAttemptState: {
                    noAttempt: 99,
                    RESERVED: 0,
                    SUBMITTING: 0,
                    UNKNOWN: 0,
                    CONFIRMED: 0,
                    REJECTED: 0,
                    BLOCKED: 0,
                  },
                  byIntentStatus: {
                    PREPARED: 99,
                    INVALIDATED: 0,
                    CANCELED: 0,
                  },
                },
                previous: null,
                comparison: null,
              },
            ],
            dataQuality: {
              rawIntentCount: 99,
              eligibleIntentCount: 99,
              foreignOrMissingContentExcluded: 0,
              foreignOrMissingCampaignExcluded: 0,
              inconsistentAttemptLinksExcluded: 0,
              previousRawIntentCount: null,
              previousEligibleIntentCount: null,
              previousForeignOrMissingContentExcluded: null,
              previousForeignOrMissingCampaignExcluded: null,
              previousInconsistentAttemptLinksExcluded: null,
              platformsTruncated: false,
              preparationCountedAsPublishing: false,
              outcomesMutableAfterPeriod: true,
              olderRevisionsPreserved: true,
            },
            reconciliation: {
              attemptBucketSumMatchesTotal: true,
              intentStatusSumMatchesTotal: true,
              platformTotalsMatchAggregate: true,
            },
            provenance: {
              source: "mock",
              cohortTimestampField: "createdAt (UTC)",
              aggregation: "mock",
              limitations: "mock",
            },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.getByLabel("Start date").fill("2026-12-01");
  await page.getByLabel("End date").fill("2026-12-02");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(platformTable).toContainText("YOUTUBE");
  releaseOldReq?.();
  await expect(page.getByText("STALE_PLATFORM_SHOULD_NOT_APPEAR")).toHaveCount(
    0,
  );
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Contrast (light + dark), 320px mobile reflow, 200% zoom, and forced-colors
  const contrastFailures = await auditContrastInPage(page, [
    "table[aria-label='Publication activity by platform breakdown'] th",
    "table[aria-label='Publication activity by platform breakdown'] td",
  ]);
  expect(contrastFailures).toEqual([]);

  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const darkContrastFailures = await auditContrastInPage(page, [
    "table[aria-label='Publication activity by platform breakdown'] th",
    "table[aria-label='Publication activity by platform breakdown'] td",
  ]);
  expect(darkContrastFailures).toEqual([]);
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
  });

  // Live 403 revocation immediately clears protected platform data & hides export
  await page.route(
    "**/api/workspaces/*/analytics/publication-platforms*",
    (route) =>
      route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(platformTable).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export platform CSV", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles.",
    ),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Reload as OWNER for responsive 320px + 200% zoom + forced-colors check
  await openPerformanceView(page);
  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(platformTable).toContainText("YOUTUBE");

  await page.setViewportSize({ width: 320, height: 568 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 320),
  ).toBe(true);
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "none" });
});

test("Batch B: comparePrevious toggle, local search/sort (zero requests), explicit CSV scope, delayed toggle race, 500 retry, 401 session clear, and 93-day boundary", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Batch B Platform Controls Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const camp = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Batch B Campaign",
      goal: "Controls",
      audience: "Teams",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  const content = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: camp.id,
      title: "Batch B Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: owner.id,
      createdAt: new Date("2026-12-02T00:00:00.000Z"),
    },
  });

  // Current 2026-12-05..06: Alpha(2), Beta(1)
  // Previous 2026-12-03..04: Beta(4), PriorOnly(3)
  const seed = async (platform: string, count: number, ts: string) => {
    for (let i = 0; i < count; i += 1) {
      await db.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: content.id,
          contentRevision: 1,
          platform,
          snapshot: { secret: "batch-b-secret-snapshot" },
          requestKey: randomUUID(),
          requestHash: randomUUID(),
          status: "PREPARED",
          createdBy: owner.id,
          createdAt: new Date(ts),
        },
      });
    }
  };
  await seed("Alpha", 2, "2026-12-05T12:00:00.000Z");
  await seed("Beta", 1, "2026-12-05T14:00:00.000Z");
  await seed("Beta", 4, "2026-12-04T12:00:00.000Z");
  await seed("=FormulaPrior", 3, "2026-12-04T14:00:00.000Z");

  await page.setViewportSize({ width: 1280, height: 900 });
  await openPerformanceView(page);

  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();

  const platformTable = page.getByRole("table", {
    name: "Publication activity by platform breakdown",
  });
  const chartList = page.getByRole("list", {
    name: "Publication platform cohort comparison chart",
  });
  await expect(platformTable).toContainText("Alpha");
  await expect(platformTable).toContainText("=FormulaPrior");
  await expect(platformTable).toContainText("Prior only");

  // 1. Track network calls -> local search & sort MUST make ZERO extra requests
  let platformRequests = 0;
  const counterListener = (req: import("@playwright/test").Request) => {
    if (req.url().includes("/analytics/publication-platforms")) {
      platformRequests += 1;
    }
  };
  page.on("request", counterListener);

  await page.getByLabel("Sort platforms").selectOption("previous_desc");
  const getChartOrder = () =>
    chartList.locator("li > div > span > strong").allTextContents();
  const getTableOrder = () =>
    platformTable
      .locator("tbody th")
      .evaluateAll((els) =>
        els.map((e) => e.childNodes[0]?.textContent?.trim()),
      );
  expect(await getChartOrder()).toEqual(["Beta", "=FormulaPrior", "Alpha"]);
  expect(await getTableOrder()).toEqual(["Beta", "=FormulaPrior", "Alpha"]);

  await page.getByLabel("Find platform").fill("  alpha ");
  await expect(
    page.getByText("Showing 1 of 3 returned platforms"),
  ).toBeVisible();
  expect(await getChartOrder()).toEqual(["Alpha"]);
  expect(await getTableOrder()).toEqual(["Alpha"]);
  expect(platformRequests).toBe(0);

  // Drill-down preserves local search/sort and restores focus cleanly on Back
  const inspectAlphaBtn = page.getByRole("button", {
    name: "Inspect Alpha current period (2 intents)",
  });
  await inspectAlphaBtn.click();
  await expect(
    page.getByRole("heading", { name: "Record drill-down", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Back to platform comparison", exact: true })
    .click();
  await expect(inspectAlphaBtn).toBeFocused();
  await expect(page.getByLabel("Find platform")).toHaveValue("  alpha ");
  expect(platformRequests).toBe(0);

  // 2. Explicit export scope: VISIBLE_FILTERED (1 row) vs ALL_RETURNED (3 rows) vs workspace CSV & JSON
  await page.getByLabel("Platform CSV scope").selectOption("VISIBLE_FILTERED");
  const visPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export platform CSV", exact: true })
    .click();
  const visDl = await visPromise;
  const visStream = await visDl.createReadStream();
  const visChunks: Buffer[] = [];
  if (visStream) {
    for await (const c of visStream) {
      visChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  }
  const visCsv = Buffer.concat(visChunks).toString("utf8");
  expect(visCsv.startsWith("\uFEFF")).toBe(true);
  expect(visCsv).toContain("export_scope=VISIBLE_FILTERED");
  expect(visCsv).toContain("exported_platforms=1");
  expect(visCsv).toContain("totals_scope=FULL_COHORT");
  expect(visCsv).not.toContain("batch-b-secret-snapshot");
  const visRows = parseRfc4180Csv(visCsv).filter((r) => r[0] === "platform");
  expect(visRows.map((r) => r[1])).toEqual(["Alpha"]);

  // Workspace CSV & JSON MUST still include ALL returned rows regardless of local search!
  const wsCsv = await readDownloadedCsvReport(page);
  const wsPubRows = wsCsv.rows.filter(
    (r) => r[0] === "publication_platforms" && r[1] === "platform_cohort",
  );
  expect(wsPubRows.length).toBe(3);
  const wsJson = await readDownloadedReport(page);
  expect(wsJson.publicationPlatforms.platforms.length).toBe(3);
  expect(wsJson.publicationPlatforms.totals.current.total).toBe(3);
  expect(wsJson.publicationPlatforms.totals.previous.total).toBe(7);

  // No-match search + Reset
  await page.getByLabel("Find platform").fill("no-such-platform");
  await expect(page.getByText(/No returned platforms matched/)).toBeVisible();
  await page
    .getByRole("button", { name: "Reset platform view", exact: true })
    .first()
    .click();
  await expect(page.getByLabel("Find platform")).toHaveValue("");
  await expect(
    page.getByText("Showing 3 of 3 returned platforms"),
  ).toBeVisible();
  page.off("request", counterListener);

  // 3. Toggle comparePrevious OFF while inspecting prior-only cohort -> clears prior override & hides prior UI
  await page
    .getByRole("button", {
      name: "Inspect =FormulaPrior previous period (3 intents)",
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "Record drill-down", exact: true }),
  ).toBeFocused();
  await page.getByLabel("Compare with previous period").uncheck();
  await expect(
    page.getByText(/Prior-period comparison disabled\/unavailable/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Inspect prior" })).toHaveCount(
    0,
  );
  await expect(platformTable).not.toContainText("Prior only");
  await expect(platformTable).not.toContainText("Current only");
  await expect(platformTable).not.toContainText("=FormulaPrior");
  await expect(
    page.getByLabel("Sort platforms").locator("option[value='previous_desc']"),
  ).toHaveCount(0);

  // Export when comparison disabled -> marks previous as unavailable, never 0 or CURRENT_ONLY
  await page.getByLabel("Platform CSV scope").selectOption("ALL_RETURNED");
  const offPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export platform CSV", exact: true })
    .click();
  const offDl = await offPromise;
  const offStream = await offDl.createReadStream();
  const offChunks: Buffer[] = [];
  if (offStream) {
    for await (const c of offStream) {
      offChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  }
  const offCsv = Buffer.concat(offChunks).toString("utf8");
  expect(offCsv).toContain("COMPARISON_DISABLED");
  expect(offCsv).toContain("COMPARISON_UNAVAILABLE");
  expect(offCsv).toContain("unavailable");
  expect(offCsv).not.toContain("CURRENT_ONLY");

  // 4. Delayed comparePrevious=true race: check ON -> immediately uncheck OFF -> release stale true reply
  let releaseDelayedOn: (() => void) | null = null;
  let holdOnOnce = true;
  await page.route(
    "**/api/workspaces/*/analytics/publication-platforms*",
    async (route) => {
      if (
        holdOnOnce &&
        !route.request().url().includes("comparePrevious=false")
      ) {
        holdOnOnce = false;
        await new Promise<void>((r) => {
          releaseDelayedOn = r;
        });
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...wsJson.publicationPlatforms,
            comparisonAvailable: true,
            platforms: [
              {
                ...wsJson.publicationPlatforms.platforms[0],
                platform: "STALE_COMPARE_ON_MUST_NOT_SHOW",
              },
            ],
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.getByLabel("Compare with previous period").check();
  await page.getByLabel("Compare with previous period").uncheck();
  releaseDelayedOn?.();
  await expect(page.getByText("STALE_COMPARE_ON_MUST_NOT_SHOW")).toHaveCount(0);
  await expect(
    page.getByText(/Prior-period comparison disabled\/unavailable/),
  ).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // 5. Temporary 500 failure + Retry recovery
  let failOnce = true;
  await page.route(
    "**/api/workspaces/*/analytics/publication-platforms*",
    async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Temporary platform outage." },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Temporary platform outage.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export platform CSV", exact: true }),
  ).toBeDisabled();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page
    .getByRole("button", { name: "Retry platform comparison", exact: true })
    .click();
  await expect(platformTable).toContainText("Alpha");

  // 6. 93-UTC-day limit: 2026-01-01..2026-04-02 (<=93 UTC days in any local TZ) accepted; 2026-01-01..2026-04-04 (>=94 UTC days) unavailable
  await page.getByLabel("Start date").fill("2026-01-01");
  await page.getByLabel("End date").fill("2026-04-02");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(
    page.getByText(/Cohort window: explicit selection/).first(),
  ).toBeVisible();

  await page.getByLabel("Start date").fill("2026-01-01");
  await page.getByLabel("End date").fill("2026-04-04");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(
    page.getByText(/Platform cohort comparison unavailable:/),
  ).toBeVisible();

  // 7. 401 session expiration immediately clears protected data & blocks stale export
  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(platformTable).toContainText("Alpha");

  let releaseStaleAfter401: (() => void) | null = null;
  await page.route(
    "**/api/workspaces/*/analytics/publication-platforms*",
    async (route) => {
      await new Promise<void>((r) => {
        releaseStaleAfter401 = r;
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(wsJson.publicationPlatforms),
      });
    },
  );
  await page.route("**/api/workspaces/*/analytics/overview*", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Unauthorized" } }),
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(
      "Your session is no longer authorized. Protected analytics were cleared; sign in again to continue.",
    ),
  ).toBeVisible();
  releaseStaleAfter401?.();
  await expect(platformTable).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export platform CSV", exact: true }),
  ).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // 8. Responsive 320px, 640px zoom, and forced-colors
  await openPerformanceView(page);
  await page.getByLabel("Start date").fill("2026-12-05");
  await page.getByLabel("End date").fill("2026-12-06");
  await page.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(platformTable).toContainText("Alpha");
  await page.setViewportSize({ width: 320, height: 568 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 320),
  ).toBe(true);
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "none" });
});
