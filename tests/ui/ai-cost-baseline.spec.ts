import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: orgs } } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.aIUsage.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.aIJob.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.creditReservation.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedCostSession(page: Page, orgName: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "Asia/Kolkata" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, "OWNER");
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

  return { org, user };
}

async function checkSectionContrast(page: Page, headingText: string) {
  return page.evaluate((targetHeading) => {
    function parseRgba(value: string): [number, number, number, number] | null {
      const m = value
        .trim()
        .match(
          /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
        );
      if (!m) return null;
      return [
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        m[4] === undefined ? 1 : Number(m[4]),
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
      const ch = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    }
    function ratio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const top = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(top);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function bgColor(el: Element): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) chain.push(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        out = composite(chain[i], out);
      }
      return out;
    }

    const heading = Array.from(document.querySelectorAll("h2")).find(
      (h) => h.textContent?.trim() === targetHeading,
    );
    const root = heading?.closest("section") ?? null;
    if (!root) return { checked: 0, failures: ["Missing section root"] };
    const candidates = Array.from(
      root.querySelectorAll("h2, h3, strong, button, th, td"),
    );
    const failures: string[] = [];
    let checked = 0;

    for (const el of candidates) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const fg = parseRgba(style.color);
      if (!fg) continue;
      const bg = bgColor(el);
      const r = ratio(fg, bg);
      checked += 1;
      if (r < 4.5) {
        failures.push(
          `${el.tagName}("${(el.textContent || "").trim().slice(0, 30)}"): ${r}`,
        );
      }
    }
    return { checked, failures };
  }, headingText);
}

test("AI-COST-01A-C: credits view displays INR baseline bands, separated estimates vs actuals, failed ops, pagination, CSV BOM export, and a11y", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedCostSession(page, "AI Cost UI Studio");

  const aiJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "ui-cost-secret-prompt" },
      output: { secret: "ui-cost-secret-out" },
      runToken: "ui-cost-secret-run",
      status: "FAILED",
      createdAt: new Date("2026-12-15T10:00:00.000Z"),
    },
  });
  await db.aIUsage.create({
    data: {
      organizationId: org.id,
      jobId: aiJob.id,
      provider: "openai",
      model: "gpt-4.1",
      qualityTier: "standard",
      inputTokens: 1500,
      outputTokens: 350,
      estimatedCostUsd: 0.03,
      latencyMs: 700,
      success: false,
      unknownOutcome: true,
      providerRequestId: "ui-cost-secret-req",
      routingMetadata: { secret: "ui-cost-secret-route" },
      createdAt: new Date("2026-12-15T10:01:00.000Z"),
    },
  });

  // Seed 12 rendered production items so pagination (>10) is tested
  for (let i = 0; i < 12; i += 1) {
    const content = await db.contentItem.create({
      data: {
        organizationId: org.id,
        title: i === 0 ? "=CMD('calc') Video Café 🚀" : `Baseline Video ${i}`,
        platform: "YouTube",
        format: "Video",
        status: "APPROVED",
        revision: 1,
        scenes: [],
        createdBy: user.id,
      },
    });
    const asset = await db.asset.create({
      data: {
        organizationId: org.id,
        name: `cost-clip-${i}.png`,
        kind: "IMAGE",
        mimeType: "image/png",
        bytes: 4096,
        sha256: `ui-cost-sha-${i}-${randomUUID()}`,
        objectKey: `secret/ui-cost-${i}`,
        width: 1080,
        height: 1920,
        createdBy: user.id,
      },
    });
    await db.mediaGeneration.create({
      data: {
        organizationId: org.id,
        actorId: user.id,
        requestKey: randomUUID(),
        requestHash: `ui-mg-${i}`,
        request: {
          kind: "image",
          prompt: "ui-mg-secret-prompt",
          target: {
            contentId: content.id,
            revision: 1,
            sceneId: "s1",
            component: "visual",
          },
        },
        configuration: { provider: "openai" },
        state: i === 1 ? "FAILED" : "SUCCEEDED",
        providerRequestId: `ui-mg-secret-req-${i}`,
        assetId: asset.id,
        quotedCostUsd: 0.2,
        quotedCredits: 2,
        actualCostUsd: 0.2,
        runToken: `ui-mg-run-${i}`,
        createdAt: new Date(Date.now() - i * 60000),
      },
    });
    const render = await db.renderJob.create({
      data: {
        organizationId: org.id,
        contentId: content.id,
        contentRevision: 1,
        actorId: user.id,
        requestKey: randomUUID(),
        requestHash: `ui-r-${i}`,
        snapshot: { secret: "ui-snap" },
        options: { preset: "9:16" },
        status: "SUCCEEDED",
        totalScenes: 1,
        duration: i === 0 ? 25 : 42,
        completedAt: new Date(Date.now() - i * 60000),
        createdAt: new Date(Date.now() - i * 60000),
      },
    });
    await db.renderInput.create({
      data: { renderId: render.id, assetId: asset.id },
    });
  }

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "AI cost baseline & unit economics",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(panel.locator(".alert.error")).toHaveCount(0);

  // Verify Master Spec tier planning bands and disclosure are shown
  await expect(panel.getByText(/₹10–₹25/)).toBeVisible();
  await expect(panel.getByText(/₹25–₹60/)).toBeVisible();
  await expect(panel.getByText(/₹60–₹120/)).toBeVisible();
  await expect(panel.getByText(/₹120–₹250\+/)).toBeVisible();
  await expect(
    panel.getByText(/Failed & uncertain ops included/i),
  ).toBeVisible();

  // Verify secret redaction in rendered DOM
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain("ui-cost-secret-prompt");
  expect(bodyText).not.toContain("ui-mg-secret-prompt");
  expect(bodyText).not.toContain("ui-cost-secret-run");

  // Pagination & Tier filter
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Next production page" }).click();
  await expect(panel.getByText("Showing 11–12 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Previous production page" }).click();

  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("SIMPLE_20_30S");
  await expect(panel.getByText("=CMD('calc') Video Café 🚀")).toBeVisible();
  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("");

  // Download BOM CSV and verify CWE-1236 escaping
  const [downloadEvent] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export baseline CSV" }).click(),
  ]);
  const csvPath = await downloadEvent.path();
  expect(csvPath).toBeTruthy();
  const csvBytes = await readFile(csvPath!);
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvText = csvBytes.subarray(3).toString("utf8");
  expect(csvText).toContain("'=CMD('calc') Video Café 🚀");

  // Accessibility: Light/Dark contrast, forced-colors, and 320px mobile overflow
  await panel.scrollIntoViewIfNeeded();
  const lightContrast = await checkSectionContrast(
    page,
    "AI cost baseline & unit economics",
  );
  expect(lightContrast.checked).toBeGreaterThan(5);
  expect(lightContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "dark" });
  const darkContrast = await checkSectionContrast(
    page,
    "AI cost baseline & unit economics",
  );
  expect(darkContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(panel).toBeVisible();

  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("AI-COST-01 regression: freezes 30d window bounds across paging/export, aborts delayed export on scope change/unmount, and handles 403/unattributed renders", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedCostSession(
    page,
    "AI Cost Window & Abort Studio",
  );

  // Reused/uploaded render with zero MediaGeneration (NONE attribution)
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Uploaded Media Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [],
      createdBy: user.id,
    },
  });
  await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: user.id,
      requestKey: randomUUID(),
      requestHash: "ui-cost-none-media",
      snapshot: {},
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      duration: 30,
      completedAt: new Date(),
      createdAt: new Date(),
    },
  });

  const captured30dWindows: Array<{
    kind: string;
    startDate: string | null;
    endDate: string | null;
  }> = [];
  let delayExports = false;
  let forceForbidden = false;

  await page.route("**/ai-cost-baseline/**", async (route) => {
    const url = new URL(route.request().url());
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    if (forceForbidden) {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Forbidden for current workspace role." },
        }),
      });
      return;
    }
    if (startDate || endDate) {
      captured30dWindows.push({
        kind: url.pathname.endsWith("/export") ? "export" : "overview",
        startDate,
        endDate,
      });
    }
    if (url.pathname.endsWith("/export") && delayExports) {
      await new Promise((r) => setTimeout(r, 900));
      try {
        await route.continue();
      } catch {
        // Expected abort
      }
      return;
    }
    await route.continue();
  });

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "AI cost baseline & unit economics",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByText(/INSUFFICIENT_OR_PARTIAL_TELEMETRY/),
  ).toBeVisible();
  await expect(panel.getByText(/None attributed/)).toBeVisible();

  // Switch to Last 30 days and export both CSV and JSON -> verify frozen identical startDate/endDate
  await panel.getByLabel("Usage window", { exact: true }).selectOption("30d");
  await expect(panel.getByText("Uploaded Media Video")).toBeVisible();
  await page.waitForTimeout(25);
  await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export baseline CSV" }).click(),
  ]);
  await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export baseline JSON" }).click(),
  ]);
  expect(captured30dWindows.length).toBe(3);
  const firstWindow = captured30dWindows[0]!;
  expect(firstWindow.startDate).toBeTruthy();
  for (const call of captured30dWindows) {
    expect(call.startDate).toBe(firstWindow.startDate);
    expect(call.endDate).toBe(firstWindow.endDate);
  }

  // Delayed export aborted when filter changes or panel unmounts
  const countBeforeAbortTests = downloads.length;
  delayExports = true;
  await panel.getByRole("button", { name: "Export baseline CSV" }).click();
  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("SIMPLE_20_30S");
  await page.waitForTimeout(1100);
  expect(downloads.length).toBe(countBeforeAbortTests);

  await expect(
    panel.getByRole("button", { name: "Export baseline CSV" }),
  ).toBeEnabled();
  await panel.getByRole("button", { name: "Export baseline CSV" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.waitForTimeout(1100);
  expect(downloads.length).toBe(countBeforeAbortTests);

  // Return to Credits & usage and simulate access loss (403)
  forceForbidden = true;
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  await expect(
    page.getByText(/restricted to workspace OWNER, ADMIN, and ANALYST/i),
  ).toBeVisible();
});
