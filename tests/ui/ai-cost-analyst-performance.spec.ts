import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
} from "../../packages/core/ai-cost-baseline";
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

async function seedUserInOrgs(
  page: Page,
  orgSpecs: Array<{
    name: string;
    role: "OWNER" | "ADMIN" | "ANALYST" | "EDITOR" | "CREATOR" | "CLIENT";
  }>,
) {
  await resetFixtureRateBudget();
  const createdOrgs = [];
  for (const spec of orgSpecs) {
    const org = await db.organization.create({
      data: { name: spec.name, timezone: "UTC" },
    });
    orgs.push(org.id);
    createdOrgs.push({ org, role: spec.role });
  }
  const primary = createdOrgs[0]!;
  const user = await actor(primary.org.id, primary.role);
  users.push(user.id);
  for (let i = 1; i < createdOrgs.length; i += 1) {
    await db.membership.create({
      data: {
        organizationId: createdOrgs[i]!.org.id,
        userId: user.id,
        role: createdOrgs[i]!.role,
      },
    });
  }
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
  return { user, orgs: createdOrgs.map((x) => x.org) };
}

async function seedProductions(
  orgId: string,
  userId: string,
  prefix: string,
  count: number,
) {
  const baseMs = Date.UTC(2026, 11, 20, 12, 0, 0);
  for (let i = 0; i < count; i += 1) {
    const content = await db.contentItem.create({
      data: {
        organizationId: orgId,
        title: `${prefix} Prod ${String(i + 1).padStart(2, "0")}`,
        platform: "YouTube",
        format: "Video",
        status: "APPROVED",
        revision: 1,
        scenes: [],
        createdBy: userId,
      },
    });
    const asset = await db.asset.create({
      data: {
        organizationId: orgId,
        name: `${prefix}-asset-${i}.png`,
        kind: "IMAGE",
        mimeType: "image/png",
        bytes: 1024,
        sha256: `${prefix}-${i}-${randomUUID()}`,
        objectKey: `secret/${prefix}-${i}`,
        width: 1080,
        height: 1920,
        createdBy: userId,
      },
    });
    await db.mediaGeneration.create({
      data: {
        organizationId: orgId,
        actorId: userId,
        requestKey: randomUUID(),
        requestHash: `${prefix}-mg-${i}-${randomUUID()}`,
        request: {
          kind: "image",
          prompt: "secret-prompt",
          target: {
            contentId: content.id,
            revision: 1,
            sceneId: "s1",
            component: "visual",
          },
        },
        configuration: { provider: "openai", model: "gpt-image-1" },
        state: "SUCCEEDED",
        assetId: asset.id,
        quotedCostUsd: 0.15,
        quotedCredits: 2,
        actualCostUsd: 0.15,
        createdAt: new Date(baseMs - i * 60_000),
      },
    });
    const render = await db.renderJob.create({
      data: {
        organizationId: orgId,
        contentId: content.id,
        contentRevision: 1,
        actorId: userId,
        requestKey: randomUUID(),
        requestHash: `${prefix}-r-${i}-${randomUUID()}`,
        snapshot: {},
        options: { preset: "9:16" },
        status: "SUCCEEDED",
        totalScenes: 1,
        duration: 24,
        completedAt: new Date(baseMs - i * 60_000),
        createdAt: new Date(baseMs - i * 60_000),
      },
    });
    await db.renderInput.create({
      data: { renderId: render.id, assetId: asset.id },
    });
  }
}

async function openPerformance(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Performance & usage", exact: true }),
  ).toBeVisible();
}

function buildSyntheticOverview(
  orgId: string,
  orgName: string,
  itemCount: number,
  options?: {
    skip?: number;
    take?: number;
    tier?: "SIMPLE_20_30S" | "PREMIUM_HEAVY";
    partialScan?: boolean;
  },
) {
  const skip = options?.skip ?? 0;
  const take = options?.take ?? 10;
  const now = new Date("2026-12-20T12:00:00.000Z");
  const renders = Array.from({ length: itemCount }, (_, i) => ({
    id: `r-${i + 1}`,
    contentId: `c-${i + 1}`,
    contentTitle: `Synthetic Item ${String(i + 1).padStart(2, "0")}`,
    platform: "YouTube",
    format: "Video",
    status: "SUCCEEDED",
    durationSec: options?.tier === "PREMIUM_HEAVY" ? 90 : 25,
    totalScenes: 1,
    inputAssetIds: [],
    hasExtraMargins: false,
    createdAt: new Date(now.getTime() - i * 60_000),
    completedAt: new Date(now.getTime() - i * 60_000),
  }));
  const query =
    take > 50
      ? aiCostBaselineExportQuerySchema.parse({
          format: "json",
          skip,
          take,
          ...(options?.tier ? { tier: options.tier } : {}),
        })
      : aiCostBaselineQuerySchema.parse({
          skip,
          take,
          ...(options?.tier ? { tier: options.tier } : {}),
        });
  const baseReport = buildAiCostBaselineReport({
    organizationId: orgId,
    organizationName: orgName,
    aiUsages: [],
    mediaGenerations: [],
    renders,
    creditReservations: [],
    query,
    now,
    coverage: options?.partialScan
      ? {
          complete: false,
          usagesComplete: false,
          mediaComplete: true,
          rendersComplete: true,
          reservationsComplete: true,
          evaluatedUsages: 2000,
          totalUsages: 2400,
          evaluatedMedia: 10,
          totalMedia: 10,
          evaluatedRenders: itemCount,
          totalRenders: itemCount,
          evaluatedReservations: 5,
          totalReservations: 5,
          summaryExactAcrossWindow: true,
          disclosure:
            "Partial attribution notice: per-production scan reached limit on text AI (2000/2400). Summary totals and model routes aggregate the full window in SQL, while optimization target verification requires complete production attribution.",
        }
      : undefined,
  });
  return baseReport;
}

const FORBIDDEN_BILLING_PATH =
  /\/(credits|billing|invoices|checkout|adjustments|reservations|settlement)(\/|\?|$)/i;

test("ANALYST accesses AI cost baseline on demand under Performance with keyboard entry, CSV/JSON counts, zero billing calls, and clean workspace switch", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { user, orgs: createdOrgs } = await seedUserInOrgs(page, [
    { name: "Analyst Alpha Studio", role: "ANALYST" },
    { name: "Analyst Beta Studio", role: "ANALYST" },
  ]);
  const orgA = createdOrgs[0]!;
  const orgB = createdOrgs[1]!;
  await seedProductions(orgA.id, user.id, "Alpha", 12);
  await seedProductions(orgB.id, user.id, "Beta", 2);

  const costRequests: string[] = [];
  const billingRequests: string[] = [];
  let holdExport = false;
  page.on("request", (req) => {
    const u = req.url();
    if (u.includes("/ai-cost-baseline/")) costRequests.push(u);
    if (u.includes("/api/workspaces/") && FORBIDDEN_BILLING_PATH.test(u)) {
      billingRequests.push(u);
    }
  });

  await page.route(
    `**/workspaces/${orgA.id}/ai-cost-baseline/export*`,
    async (route) => {
      if (holdExport) {
        await new Promise((r) => setTimeout(r, 900));
        try {
          await route.continue();
        } catch {
          // Expected abort on switch
        }
        return;
      }
      await route.continue();
    },
  );

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  await openPerformance(page);

  // Credits & usage stays strictly admin-only
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Credits & usage", exact: true }),
  ).toHaveCount(0);

  // Zero AI cost requests before explicit disclosure toggle
  const toggleBtn = page.getByRole("button", {
    name: "Open AI cost baseline",
    exact: true,
  });
  await expect(toggleBtn).toBeVisible();
  await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
  expect(costRequests.length).toBe(0);
  expect(billingRequests.length).toBe(0);

  // Keyboard Enter opens on-demand read-only view
  await toggleBtn.focus();
  await page.keyboard.press("Enter");

  const panel = page.getByRole("region", {
    name: "AI cost baseline & unit economics",
    exact: true,
  });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Alpha Prod 01")).toBeVisible();
  await expect(
    panel.getByText(/Exports include up to 100 matching production items/i),
  ).toBeVisible();
  expect(costRequests.length).toBeGreaterThanOrEqual(1);
  expect(billingRequests.length).toBe(0);

  // CSV & JSON exports both disclose X of Y production items
  await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export baseline CSV" }).click(),
  ]);
  await expect(
    panel.getByText(
      /Downloaded CSV AI cost baseline report \(12 of 12 production items\)\./,
    ),
  ).toBeVisible();

  await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export baseline JSON" }).click(),
  ]);
  await expect(
    panel.getByText(
      /Downloaded JSON AI cost baseline report \(12 of 12 production items\)\./,
    ),
  ).toBeVisible();

  // Keyboard collapse returns focus to toggle button
  const hideBtn = page.getByRole("button", {
    name: "Hide AI cost baseline",
    exact: true,
  });
  await hideBtn.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Open AI cost baseline", exact: true }),
  ).toBeFocused();

  // Reopen, start delayed export, then switch workspace -> aborts download & collapses
  await page
    .getByRole("button", { name: "Open AI cost baseline", exact: true })
    .click();
  await expect(panel.getByText("Alpha Prod 01")).toBeVisible();
  const countBeforeSwitch = downloads.length;
  holdExport = true;
  await panel.getByRole("button", { name: "Export baseline CSV" }).click();
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  await page.waitForTimeout(1050);
  expect(downloads.length).toBe(countBeforeSwitch);

  // In Beta, navigate to Performance if reset to dashboard, confirm collapsed and zero Alpha leakage
  const perfNav = page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true });
  await perfNav.click();
  await expect(
    page.getByRole("button", { name: "Open AI cost baseline", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open AI cost baseline", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  await page
    .getByRole("button", { name: "Open AI cost baseline", exact: true })
    .click();
  await expect(panel.getByText("Beta Prod 01")).toBeVisible();
  await expect(panel.getByText("Alpha Prod 01")).toHaveCount(0);
  expect(billingRequests.length).toBe(0);

  // Confirm direct overview & export APIs succeed (200) for ANALYST in Beta
  const analystOverview = await page.request.get(
    `/api/workspaces/${orgB.id}/ai-cost-baseline/overview`,
    { headers: { "X-Requested-With": "MarketingOS" } },
  );
  expect(analystOverview.status()).toBe(200);
  const analystExport = await page.request.get(
    `/api/workspaces/${orgB.id}/ai-cost-baseline/export?format=json`,
    { headers: { "X-Requested-With": "MarketingOS" } },
  );
  expect(analystExport.status()).toBe(200);

  // 320px responsive reflow + no horizontal overflow
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(panel).toBeVisible();
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("Batch 2 & 3: EDITOR/CREATOR/CLIENT see no AI cost control, and pagination/stale-page/partial-scan/filter-abort/focus/role-downgrade behave safely", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgs: createdOrgs } = await seedUserInOrgs(page, [
    { name: "Consistency Studio", role: "ANALYST" },
  ]);
  const org = createdOrgs[0]!;

  let mode:
    "twelve" | "shrunk8" | "partial" | "error503" | "deny403" | "session401" =
    "twelve";
  let delaySkip10 = false;
  let holdExport = false;
  const overviewSkips: number[] = [];

  await page.route(
    `**/workspaces/${org.id}/ai-cost-baseline/overview*`,
    async (route) => {
      const url = new URL(route.request().url());
      const skip = Number(url.searchParams.get("skip") ?? "0");
      const tier = url.searchParams.get("tier") as
        "SIMPLE_20_30S" | "PREMIUM_HEAVY" | null;
      overviewSkips.push(skip);

      if (mode === "error503") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Temporary outage" } }),
        });
        return;
      }
      if (mode === "deny403") {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
        return;
      }
      if (mode === "session401") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Unauthorized" } }),
        });
        return;
      }
      if (skip === 10 && delaySkip10) {
        await new Promise((r) => setTimeout(r, 850));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            buildSyntheticOverview(org.id, org.name, 12, { skip: 10 }),
          ),
        });
        return;
      }
      const total = mode === "shrunk8" ? 8 : 12;
      const body = buildSyntheticOverview(org.id, org.name, total, {
        skip,
        tier: tier ?? undefined,
        partialScan: mode === "partial",
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    },
  );

  await page.route(
    `**/workspaces/${org.id}/ai-cost-baseline/export*`,
    async (route) => {
      if (holdExport) {
        await new Promise((r) => setTimeout(r, 900));
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(
              buildSyntheticOverview(org.id, org.name, 12, {
                skip: 0,
                take: 100,
              }),
            ),
          });
        } catch {
          // Expected abort on page change
        }
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          buildSyntheticOverview(org.id, org.name, 12, { skip: 0, take: 100 }),
        ),
      });
    },
  );

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  await openPerformance(page);
  await page
    .getByRole("button", { name: "Open AI cost baseline", exact: true })
    .click();

  const panel = page.getByRole("region", {
    name: "AI cost baseline & unit economics",
    exact: true,
  });
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();

  // Focus moves to production heading after paging
  await panel.getByRole("button", { name: "Next production page" }).click();
  await expect(panel.getByText("Showing 11–12 of 12")).toBeVisible();
  await expect(
    panel.getByRole("heading", {
      name: "Per-video / content production unit costs",
      exact: true,
    }),
  ).toBeFocused();

  // Stale last page recovery: backend shrinks from 12 -> 8 while on skip=10
  mode = "shrunk8";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(
    panel.getByText(/This page is no longer available.*8 total/i),
  ).toBeVisible();
  await expect(panel.getByText(/Showing 11–/)).toHaveCount(0);
  await panel.getByRole("button", { name: "Return to first page" }).click();
  await expect(panel.getByText("Synthetic Item 01")).toBeVisible();
  await expect(panel.getByText("Synthetic Item 08")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Return to first page" }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("heading", {
      name: "Per-video / content production unit costs",
      exact: true,
    }),
  ).toBeFocused();

  // Changing tier while page 2 is delayed aborts stale page 2 and loads skip=0
  mode = "twelve";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  delaySkip10 = true;
  await panel.getByRole("button", { name: "Next production page" }).click();
  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("SIMPLE_20_30S");
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  await page.waitForTimeout(950);
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  delaySkip10 = false;
  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("");
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();

  // Changing page during delayed export aborts obsolete export download
  holdExport = true;
  const beforePageExport = downloads.length;
  await panel.getByRole("button", { name: "Export baseline JSON" }).click();
  await panel.getByRole("button", { name: "Next production page" }).click();
  await page.waitForTimeout(1000);
  expect(downloads.length).toBe(beforePageExport);
  holdExport = false;

  // Partial attribution notice has NO duplicated prefix and shows structured counts
  mode = "partial";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(
    panel.getByText("Text AI: 2000/2400", { exact: true }),
  ).toBeVisible();
  const panelText = await panel.innerText();
  expect(panelText).not.toContain(
    "Partial attribution notice: Partial attribution notice:",
  );

  // Temporary 503 offers read-only Retry outside role=alert and recovers current page (skip=10)
  mode = "error503";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  const retryBtn = panel.getByRole("button", { name: "Retry", exact: true });
  await expect(retryBtn).toBeVisible();
  await expect(
    panel
      .getByRole("alert")
      .getByRole("button", { name: "Retry", exact: true }),
  ).toHaveCount(0);
  mode = "twelve";
  await retryBtn.click();
  await expect(panel.getByText("Showing 11–12 of 12")).toBeVisible();

  // 403 inside panel clears protected data and shows exact role denial
  mode = "deny403";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(
    panel.getByText(/restricted to workspace OWNER, ADMIN, and ANALYST/i),
  ).toBeVisible();
  await expect(panel.getByText("Synthetic Item 01")).toHaveCount(0);
  await expect(panel.getByText("Synthetic Item 11")).toHaveCount(0);

  // 401 notifies Performance to clear session state
  mode = "session401";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText(/Session expired|sign in again/i)).toBeVisible();

  // Confirm real DB role downgrade (ANALYST -> EDITOR) + reload removes control & makes zero requests
  const member = await db.membership.findFirstOrThrow({
    where: { organizationId: org.id, role: "ANALYST" },
  });
  await db.membership.update({
    where: {
      userId_organizationId: {
        userId: member.userId,
        organizationId: member.organizationId,
      },
    },
    data: { role: "EDITOR" },
  });
  const downgradedCostRequests: string[] = [];
  const downgradeListener = (req: import("@playwright/test").Request) => {
    if (req.url().includes("/ai-cost-baseline/")) {
      downgradedCostRequests.push(req.url());
    }
  };
  page.on("request", downgradeListener);
  await openPerformance(page);
  await expect(
    page.getByRole("button", { name: "Open AI cost baseline" }),
  ).toHaveCount(0);
  expect(downgradedCostRequests.length).toBe(0);
  page.off("request", downgradeListener);

  // Also verify direct API authorization for downgraded user (403) and re-check allowed ANALYST in Beta
  const downgradedApiOverview = await page.request.get(
    `/api/workspaces/${org.id}/ai-cost-baseline/overview`,
    { headers: { "X-Requested-With": "MarketingOS" } },
  );
  expect(downgradedApiOverview.status()).toBe(403);
  const downgradedApiExport = await page.request.get(
    `/api/workspaces/${org.id}/ai-cost-baseline/export?format=json`,
    { headers: { "X-Requested-With": "MarketingOS" } },
  );
  expect(downgradedApiExport.status()).toBe(403);

  // Confirm EDITOR, CREATOR, and CLIENT see zero AI cost controls and zero requests
  for (const deniedRole of ["EDITOR", "CREATOR", "CLIENT"] as const) {
    const seenCost: string[] = [];
    const listener = (req: import("@playwright/test").Request) => {
      if (req.url().includes("/ai-cost-baseline/")) seenCost.push(req.url());
    };
    page.on("request", listener);
    const deniedUser = await actor(org.id, deniedRole);
    users.push(deniedUser.id);
    await page.context().addCookies([
      {
        name: "mos_session",
        value: deniedUser.headers.cookie.split("=")[1],
        domain: "localhost",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await page.goto("/");
    await expect(
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Credits & usage", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Performance", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Open AI cost baseline" }),
    ).toHaveCount(0);
    expect(seenCost.length).toBe(0);
    const directOverview = await page.request.get(
      `/api/workspaces/${org.id}/ai-cost-baseline/overview`,
      { headers: { "X-Requested-With": "MarketingOS" } },
    );
    expect(directOverview.status()).toBe(403);
    const directExport = await page.request.get(
      `/api/workspaces/${org.id}/ai-cost-baseline/export?format=csv`,
      { headers: { "X-Requested-With": "MarketingOS" } },
    );
    expect(directExport.status()).toBe(403);
    page.off("request", listener);
  }
});
