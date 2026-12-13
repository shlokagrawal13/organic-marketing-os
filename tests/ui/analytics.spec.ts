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

  // Report download & zero-secret DOM/export assertion
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export report" }).click();
  const downloaded = await downloadPromise;
  expect(downloaded.suggestedFilename()).toBe("workspace-report.json");
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const reportJson = Buffer.concat(chunks).toString("utf8");
  expect(reportJson).not.toContain(secretMarker);
  const parsedReport = JSON.parse(reportJson);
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

  // 3. CLIENT sees notice cleanly with zero failed analytics requests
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
  await expect(page.locator("main .alert.error")).toHaveCount(0);
  expect(forbiddenResponses).toEqual([]);
});
