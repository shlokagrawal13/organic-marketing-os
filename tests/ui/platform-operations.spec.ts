import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { seedProviderActivity } from "../support/platform-providers";
import {
  seedPublishedActivity,
  seedPublishingActivity,
} from "../support/platform-publishing";
import {
  seedCancellationHistory,
  seedPlanHistory,
  seedPaymentFailures,
  seedPlatformInvoices,
} from "../support/platform-billing";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, token } from "../../packages/core/security";
import {
  grantCredits,
  reserveCredits,
  settleCredits,
  reviewCredits,
  applyBillingCredits,
} from "../../packages/core/credits";

const platformId = process.env.MOS_TEST_PLATFORM_USER_ID!;
const platform = "/api/platform/operations/";
const secret = "withheld-" + randomUUID();
const navName = "Platform operations";

async function signIn(page: Page, cookie: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookie,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto("/");
}

const suite = test.extend<{
  fixture: { org: string; other: string; session: string };
}>({
  fixture: async ({}, use) => {
    expect(platformId).toMatch(/^[0-9a-f-]{36}$/);
    await resetFixtureRateBudget();
    const session = token();
    const org = randomUUID(),
      other = randomUUID();
    await db.user.create({
      data: {
        id: platformId,
        name: "Platform reviewer",
        email: randomUUID() + "@example.test",
        passwordHash: "no-login",
        verifiedAt: new Date(),
        sessions: {
          create: {
            tokenHash: digest(session),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
    try {
      await db.organization.createMany({
        data: [
          { id: org, name: "North Studio" },
          { id: other, name: "South Studio" },
        ],
      });
      await use({ org, other, session });
    } finally {
      await db.organization.deleteMany({ where: { id: { in: [org, other] } } });
      await db.user.delete({ where: { id: platformId } });
      await db.$disconnect();
    }
  },
});
async function activityCsv(page: Page, filename: string, label = "Export CSV") {
  const download = page.waitForEvent("download");
  await button(page, label).press("Enter");
  const file = await download;
  expect(file.suggestedFilename()).toBe(filename);
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream())
    chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

suite(
  "platform access stays separate from workspace roles and email verification",
  async ({ page, fixture }) => {
    const users: string[] = [];
    const reads: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(platform) || request.url().includes(overview))
        reads.push(request.url());
    });
    try {
      for (const role of ["OWNER", "ADMIN"] as const) {
        const user = await actor(fixture.org, role);
        users.push(user.id);
        await db.user.update({
          where: { id: user.id },
          data: { verifiedAt: new Date() },
        });
        const decision = page.waitForResponse((r) =>
          r.url().endsWith("/api/platform/access"),
        );
        await signIn(page, user.headers.cookie.split("=")[1]);
        expect(await (await decision).json()).toEqual({ allowed: false });
        await expect(button(page, "Workspace health")).toBeVisible();
        await expect(button(page, navName)).toHaveCount(0);
        expect((await page.request.get(platform + "health")).status()).toBe(
          403,
        );
        expect((await page.request.get(overview + "summary")).status()).toBe(
          403,
        );
        expect(
          (await page.request.get("/api/platform/billing/invoices")).status(),
        ).toBe(403);
        expect((await page.request.get(overview + "users")).status()).toBe(403);
        expect(
          (
            await page.request.get(overview + "organizations/" + fixture.other)
          ).status(),
        ).toBe(403);
      }
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await signIn(page, fixture.session);
      await expect(page.getByLabel("Workspace name")).toBeVisible();
      await expect(button(page, navName)).toHaveCount(0);
      expect((await page.request.get(platform + "audit")).status()).toBe(403);
      expect(
        (await page.request.get(overview + "users/" + platformId)).status(),
      ).toBe(403);
      expect(reads).toEqual([]);
    } finally {
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
  },
);

suite(
  "verified analyst inspects real queues, unpriced usage and audit pages without writing or revealing secrets",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const { org, other, session } = fixture;
    await db.membership.create({
      data: { organizationId: org, userId: platformId, role: "ANALYST" },
    });
    const jobs = Array.from({ length: 21 }, (_, i) => ({
      id: randomUUID(),
      organizationId: other,
      actorId: platformId,
      task: "content",
      requestKey: randomUUID(),
      input: { prompt: secret },
      error: secret,
      runToken: secret,
      status: "FAILED" as const,
      createdAt: new Date(Date.UTC(2024, 1, 29, 23, 59, i)),
    }));
    await db.aIJob.createMany({ data: jobs });
    await db.aIUsage.createMany({
      data: [null, 0].map((estimatedCostUsd, i) => ({
        organizationId: other,
        jobId: jobs[i].id,
        provider: "primary",
        model: i ? "Zero price" : "Missing price",
        estimatedCostUsd,
        latencyMs: 220,
        success: true,
        providerRequestId: secret,
        createdAt: jobs[i].createdAt,
      })),
    });
    await db.auditLog.createMany({
      data: jobs.map((j, i) => ({
        organizationId: other,
        actorId: platformId,
        action: "review.fixture." + i,
        entityId: j.id,
        detail: { key: secret },
        createdAt: j.createdAt,
      })),
    });
    const calls: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(platform)) calls.push(r.method());
    });
    await signIn(page, session);
    await expect(button(page, "Workspace health")).toHaveCount(0);
    await button(page, navName).click();
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Service health" }),
    ).toBeVisible();
    const routing = main.getByRole("group", { name: "Text AI routing" });
    await expect(routing.getByText("Configured", { exact: true })).toHaveCount(
      2,
    );
    await expect(routing).not.toContainText("test-fixture");
    await page.getByLabel("Through (UTC)").fill("2024-02-29");
    await page.getByLabel("From (UTC)").fill("2024-03-01");
    await expect(main.getByRole("alert")).toContainText("end date");
    await expect(main.getByText("AI usage by model")).toHaveCount(0);
    await page.getByLabel("From (UTC)").fill("2024-02-29");
    await expect(
      main.getByText("Missing price", { exact: true }),
    ).toBeVisible();
    await expect(main.getByText("Unknown", { exact: true })).toHaveCount(2);
    await expect(main.getByText("$0.00", { exact: true })).toBeVisible();
    await expect(
      main.getByText("1 call · 0 failed · 1 unpriced"),
    ).toBeVisible();
    await expect(
      main.getByText("Live connectivity is unverified.", { exact: false }),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/platform-overview.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: /Text AI failed \(/ }).click();
    await expect(page.getByLabel("Job status")).toHaveValue("FAILED");
    await expect(page.getByLabel("Through (UTC)")).toHaveValue("2024-02-29");
    await page.getByLabel("Organization ID").fill("bad");
    await expect(main.getByRole("alert")).toContainText("valid organization");
    await expect(main.getByRole("article")).toHaveCount(0);
    await page.getByLabel("Organization ID").fill(other);
    await expect(main.getByRole("article")).toHaveCount(20);
    const nextJobs = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith("/platform/operations/jobs") &&
        url.searchParams.has("cursor")
      );
    });
    await button(page, "Next page").click();
    const response = await nextJobs;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get("organizationId")).toBe(
      other,
    );
    const nextPage = await response.json();
    expect(nextPage.items.map((item: { id: string }) => item.id)).toEqual([
      jobs[0].id,
    ]);
    await expect(main.getByRole("article")).toHaveCount(1);
    await main.getByText("Record details").first().click();
    await expect(main.getByText(jobs[0].id, { exact: true })).toBeVisible();
    await expect(main).not.toContainText(secret);
    await button(page, "Previous").click();
    await expect(main.getByRole("article")).toHaveCount(20);
    await page.getByLabel("Stalled only").check();
    await expect(page.getByLabel("Job status")).toHaveValue("");
    await expect(
      main.getByText("No records match these filters."),
    ).toBeVisible();
    for (const domain of ["renders", "media", "publications", "reservations"]) {
      const read = page.waitForResponse(
        (r) =>
          r.url().includes("operations/jobs?") &&
          new URL(r.url()).searchParams.get("domain") === domain,
      );
      await page.getByLabel("Job queue").selectOption(domain);
      const res = await read;
      expect(res.status()).toBe(200);
      expect(res.url()).not.toContain("onlyStuck");
      await expect(
        main.getByText("No records match these filters."),
      ).toBeVisible();
    }
    await expect(page.getByLabel("Stalled only")).toHaveCount(0);
    await button(page, "Audit log").click();
    await page.getByLabel("Actor ID").fill(platformId);
    await page.getByLabel("Action prefix").fill("review.fixture.");
    await expect(main.getByRole("article")).toHaveCount(20);
    await button(page, "Next page").click();
    await expect(
      main.getByText("review.fixture.0", { exact: true }),
    ).toBeVisible();
    await main.getByText("Record details").first().click();
    await expect(main.getByText("Withheld", { exact: true })).toBeVisible();
    await expect(main).not.toContainText(secret);
    await page.getByLabel("Action prefix").fill("review.fixture._");
    await expect(
      main.getByText("No records match these filters."),
    ).toBeVisible();
    await expect(main.getByRole("article")).toHaveCount(0);
    await page.getByLabel("Action prefix").fill("review.fixture.20");
    await expect(
      main.getByText("review.fixture.20", { exact: true }),
    ).toBeVisible();
    await expect(main.getByText(/1 matching record .*Page 1/)).toBeVisible();
    await expect(button(page, "Previous")).toHaveCount(0);
    await button(page, "Switch to dark mode").click();
    await page.setViewportSize({ width: 320, height: 760 });
    await expect(page.locator(".sidebar")).toBeHidden();
    const width = () =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await expect.poll(width).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: "test-results/platform-audit-mobile.png",
      fullPage: true,
    });
    await button(page, "Overview").click();
    await expect(main.getByText("AI usage by model")).toBeVisible();
    await expect.poll(width).toBeLessThanOrEqual(1);
    await page.emulateMedia({ forcedColors: "active" });
    await expect(button(page, "Jobs")).toBeVisible();
    expect(calls.length).toBeGreaterThan(6);
    expect(calls.every((m) => m === "GET")).toBeTruthy();
    expect(await db.auditLog.count({ where: { organizationId: other } })).toBe(
      21,
    );
  },
);

suite(
  "verified platform account without membership retries safely and loses the panel on revocation",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    const fail = "**/api/platform/operations/health";
    await page.route(
      fail,
      (route) =>
        route.fulfill({ status: 503, json: { error: { message: secret } } }),
      { times: 1 },
    );
    await button(page, navName).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Could not load",
    );
    await expect(page.getByRole("main").getByRole("alert")).not.toContainText(
      secret,
    );
    await button(page, "Retry").click();
    await expect(
      page.getByText("Service health", { exact: true }),
    ).toBeVisible();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url().endsWith(platform + "health") && r.status() === 403,
    );
    await button(page, "Refresh").click();
    await denied;
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(page.getByText("Service health", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole("region", { name: "Queued jobs" })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("region", { name: "Queue report access" }),
    ).toHaveCount(0);
    await button(page, "Back to workspace setup").click();
    await expect(button(page, navName)).toHaveCount(0);
    await expect(page.getByLabel("Workspace name")).toBeVisible();
  },
);

suite(
  "a delayed list cannot repopulate a different queue and expired sessions clear the dashboard",
  async ({ page, fixture }) => {
    await db.membership.create({
      data: { organizationId: fixture.org, userId: platformId, role: "OWNER" },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await expect(
      page.getByText("Service health", { exact: true }),
    ).toBeVisible();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await page.route("**/api/platform/operations/jobs?*", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("domain") !== "ai") {
        await route.continue();
        return;
      }
      await wait;
      try {
        await route.fulfill({
          json: {
            readOnly: true,
            domain: "ai",
            totalCount: 1,
            nextCursor: null,
            items: [
              {
                id: randomUUID(),
                organizationName: "Late record",
                organizationId: fixture.org,
                status: "FAILED",
                createdAt: new Date().toISOString(),
              },
            ],
          },
        });
      } finally {
        finish();
      }
    });
    const first = page.waitForRequest((r) => r.url().includes("domain=ai"));
    await button(page, "Jobs").click();
    await first;
    try {
      await page.getByLabel("Job queue").selectOption("media");
      await expect(
        page.getByRole("heading", { name: "Media generation" }),
      ).toBeVisible();
    } finally {
      release();
    }
    await done;
    await expect(page.getByRole("main")).not.toContainText("Late record");
    await page.context().clearCookies();
    await button(page, "Audit log").click();
    await expect(
      page.getByText("Platform access is unavailable."),
    ).toBeVisible();
    await expect(button(page, navName)).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(0);
  },
);

const overview = "/api/platform/overview/";

suite(
  "daily platform activity supports UTC dates, narrow screens and revocation",
  async ({ page, fixture }) => {
    await db.organization.update({
      where: { id: fixture.org },
      data: { createdAt: new Date("2019-04-02T00:00:00Z") },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    const table = page.getByRole("table", { name: /Bars share/ });
    await expect(table.getByRole("row")).toHaveCount(8);
    await expect(button(page, "Next period")).toBeDisabled();
    await button(page, "Last 90 days").click();
    await expect(table.getByRole("row")).toHaveCount(91);
    await page.getByLabel("From (UTC)").fill("2019-04-02");
    await page.getByLabel("Through (UTC)").fill("2019-04-01");
    await button(page, "Apply dates").click();
    await expect(page.getByText(/Select 1 to 90 UTC/)).toBeVisible();
    await expect(button(page, "Previous period")).toBeDisabled();
    await expect(button(page, "Compare previous period")).toHaveCount(0);
    await expect(button(page, "Export CSV")).toBeDisabled();
    await expect(
      page.getByText("Apply or discard date edits before exporting."),
    ).toBeVisible();
    await button(page, "Discard date edits").click();
    await expect(button(page, "Compare previous period")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(button(page, "Export CSV")).toBeEnabled();
    await expect(page.getByText(/Select 1 to 90 UTC/)).toHaveCount(0);
    await page.getByLabel("From (UTC)").fill("2019-04-02");
    await page.getByLabel("Through (UTC)").fill("2019-04-03");
    await button(page, "Apply dates").press("Enter");
    await expect(table.getByRole("row")).toHaveCount(3);
    await button(page, "Previous period").press("Enter");
    await expect(table.getByRole("row", { name: /2019-03-31/ })).toBeVisible();
    await expect(page.getByLabel("Through (UTC)")).toHaveValue("2019-04-01");
    await button(page, "Next period").click();
    await expect(
      table.getByRole("row", { name: /2019-04-02/ }).getByRole("cell"),
    ).toHaveText(["0", "1", "0"]);
    const comparison = page.getByRole("region", {
      name: "New records comparison",
    });
    await comparison
      .getByRole("button", { name: "Compare previous period" })
      .press("Enter");
    await expect(comparison).toContainText("previous 2019-03-31 to 2019-04-01");
    await expect(
      comparison.getByRole("row", { name: /Content/ }).getByRole("cell"),
    ).toHaveCount(3);
    await expect(comparison).toContainText("includes drafts");
    await page.setViewportSize({ width: 320, height: 700 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await button(page, "Refresh").click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(table).toHaveCount(0);
  },
);

suite(
  "daily render outcomes preserve applied dates and separate undated jobs",
  async ({ page, fixture }) => {
    const content = await db.contentItem.create({
      data: {
        organizationId: fixture.org,
        title: "Render test",
        platform: "YOUTUBE",
        format: "SHORT",
        hook: "test",
        body: "test",
        createdBy: platformId,
      },
    });
    const job = {
      organizationId: fixture.org,
      contentId: content.id,
      actorId: platformId,
      contentRevision: 1,
      snapshot: {},
      options: {},
      totalScenes: 1,
      requestHash: "fixture",
    };
    await db.renderJob.createMany({
      data: [
        {
          ...job,
          status: "SUCCEEDED",
          requestKey: randomUUID(),
          completedAt: new Date("2019-04-02T10:00Z"),
        },
        { ...job, status: "FAILED", requestKey: randomUUID() },
        {
          ...job,
          status: "FAILED",
          requestKey: randomUUID(),
          completedAt: new Date("2019-04-01T23:59:59.999Z"),
        },
        {
          ...job,
          status: "CANCELED",
          requestKey: randomUUID(),
          completedAt: new Date("2019-04-01T00:00:00Z"),
        },
      ],
    });
    const missing = await db.renderJob.count({
      where: {
        status: { in: ["SUCCEEDED", "FAILED", "CANCELED"] },
        completedAt: null,
      },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await page.getByLabel("From (UTC)").fill("2019-04-02");
    await page.getByLabel("Through (UTC)").fill("2019-04-02");
    await button(page, "Apply dates").click();
    await button(page, "Render outcomes").press("Enter");
    const table = page.getByRole("table", {
      name: /Render outcomes: 2019-04-02/,
    });
    await expect(table.getByRole("columnheader")).toHaveText([
      "Date",
      "Succeeded",
      "Failed",
      "Canceled",
    ]);
    await expect(table.getByRole("cell")).toHaveText(["1", "0", "0"]);
    await expect(
      page.getByText(
        "Finished jobs without a completion time (all dates): " +
          missing +
          ". Excluded from the chart.",
      ),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 700 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const comparison = page.getByRole("region", { name: "Render comparison" });
    await comparison
      .getByRole("button", { name: "Compare previous period" })
      .press("Enter");
    await expect(comparison).toContainText("previous 2019-04-01 to 2019-04-01");
    await expect(comparison.getByRole("cell")).toHaveText([
      "0",
      "1",
      "+1",
      "1",
      "0",
      "-1",
      "1",
      "0",
      "-1",
    ]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const csv = await activityCsv(
      page,
      "render-activity-2019-04-02-2019-04-02.csv",
    );
    expect(csv).toContain("range,,1,0,0," + missing);
    expect(csv).not.toContain("2019-04-01");
    await button(page, "New records").click();
    await expect(comparison).toHaveCount(0);
    await expect(table).toHaveCount(0);
    await expect(
      page.getByRole("table", { name: /New records: 2019-04-02/ }),
    ).toBeVisible();
  },
);

suite(
  "publishing activity separates uncertain attempts, updates totals and clears on denial",
  async ({ page, fixture }) => {
    const publishing = await seedPublishingActivity(fixture.org, platformId);
    try {
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Activity").click();
      await button(page, "Publishing").press("Enter");
      await page.getByLabel("From (UTC)").fill("2016-01-01");
      await page.getByLabel("Through (UTC)").fill("2016-01-03");
      await button(page, "Apply dates").click();
      const table = page.getByRole("table", {
        name: /2016-01-01 to 2016-01-03/,
      });
      const total = table.getByRole("row", { name: /Total/ }).getByRole("cell");
      await expect(table.getByRole("columnheader")).toHaveText([
        "Date",
        "Confirmed",
        "Rejected",
        "Blocked",
      ]);
      await expect(total).toHaveText(["1", "1", "1"]);
      const comparison = page.getByRole("region", {
        name: "Publishing comparison",
      });
      const compare = comparison.getByRole("button", {
        name: "Compare previous period",
      });
      await compare.press("Enter");
      // The final millisecond of December 31 belongs to the prior UTC period.
      await expect(comparison.getByRole("cell")).toHaveText([
        "1",
        "1",
        "0",
        "0",
        "1",
        "+1",
        "0",
        "1",
        "+1",
      ]);
      await expect(comparison).toContainText(
        "previous 2015-12-29 to 2015-12-31",
      );
      const outcomes = await activityCsv(
        page,
        "publishing-activity-2016-01-01-2016-01-03.csv",
      );
      expect(outcomes).toContain("scope,day_utc,confirmed,rejected,blocked");
      expect(outcomes).toContain("range,,1,1,1");
      await page.getByLabel("Publishing status").selectOption("pending");
      await expect(compare).toHaveAttribute("aria-expanded", "false");
      await compare.click();
      await expect(
        comparison.getByRole("row", { name: /Unknown/ }).getByRole("cell"),
      ).toHaveText(["0", "1", "+1"]);
      await expect(
        comparison.getByRole("row", { name: /Confirmed/ }),
      ).toHaveCount(0);
      await comparison.getByRole("button", { name: "Hide comparison" }).click();
      await expect(button(page, "Export CSV")).toHaveCount(1);
      const attempts = await activityCsv(
        page,
        "publishing-unresolved-2016-01-01-2016-01-03.csv",
      );
      expect(attempts).toContain("scope,day_utc,reserved,submitting,unknown");
      expect(attempts).toContain("day,2016-01-03,1,0,1");
      await expect(table.getByRole("columnheader")).toHaveText([
        "Date",
        "Reserved",
        "Submitting",
        "Unknown",
      ]);
      await expect(
        table.getByRole("row", { name: /2016-01-03/ }).getByRole("cell"),
      ).toHaveText(["1", "0", "1"]);
      await page.setViewportSize({ width: 320, height: 700 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await db.publicationAttempt.update({
        where: { id: publishing.unknownId },
        data: { status: "CONFIRMED", completedAt: new Date() },
      });
      await button(page, "Refresh").click();
      await expect(total).toHaveText(["1", "1", "0"]);
      await page.getByLabel("Publishing status").selectOption("outcomes");
      await expect(total).toHaveText(["2", "1", "1"]);
      await compare.click();
      await expect(
        comparison.getByRole("row", { name: /Confirmed/ }).getByRole("cell"),
      ).toHaveText(["1", "2", "+1"]);
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await button(page, "Refresh").click();
      await expect(
        page.getByText(/Platform access is unavailable/),
      ).toBeVisible();
      await expect(table).toHaveCount(0);
    } finally {
      await publishing.cleanup();
    }
  },
);

suite(
  "platform billing scopes invoice history, preserves zero, and removes data on denial",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const org = fixture.org;
    const planId = randomUUID();
    const reads: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/platform/billing/")) reads.push(r.method());
    });
    await db.billingPlan.create({
      data: { id: planId, name: "Studio monthly", entitlements: { secret } },
    });
    try {
      const sub = await db.billingSubscription.create({
        data: {
          organizationId: org,
          planId,
          status: "PAST_DUE",
          cancelAtPeriodEnd: true,
          provider: "fixture",
          externalCustomerId: secret,
          externalSubscriptionId: secret,
        },
      });
      const rows = await seedPlatformInvoices(org, sub.id, secret);
      await db.billingEvent.update({
        where: { id: rows[1].billingEventId },
        data: { applied: false },
      });
      await db.billingAttempt.create({
        data: { eventId: rows[21].billingEventId, outcome: "APPLIED" },
      });
      await db.billingAttempt.create({
        data: { eventId: rows[0].billingEventId, outcome: "FAILED" },
      });
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Billing").click();
      const main = page.getByRole("main");
      const records = main.getByRole("article");
      const organization = page.getByLabel("Organization ID");
      await organization.fill("invalid");
      await expect(main.getByRole("alert")).toContainText("valid organization");
      await organization.fill(org);
      await page.getByLabel("Subscription status").selectOption("PAST_DUE");
      await page.getByLabel("Created from (UTC)").fill("2025-02-04");
      await expect(records).toHaveCount(1);
      await expect(records).toContainText("Studio monthly");
      await expect(records).toContainText("Past due");
      await records.locator("summary").click();
      await expect(records.getByText("Yes", { exact: true })).toBeVisible();
      await expect(main).not.toContainText(secret);
      await button(page, "View invoices for North Studio").press("Enter");
      await expect(page.getByLabel("Billing view")).toBeFocused();
      await expect(organization).toHaveValue(org);
      await expect(page.getByLabel("Created from (UTC)")).toHaveValue("");
      const status = page.getByLabel("Invoice status");
      await expect(status).toHaveValue("");
      await status.selectOption("PAID");
      await page.getByLabel("Created from (UTC)").fill("2025-02-03");
      await page.getByLabel("Created through (UTC)").fill("2025-02-03");
      await expect(records).toHaveCount(20);
      const ids = rows
        .slice(0, 21)
        .map((r) => r.id)
        .sort()
        .reverse();
      await expect(records.first()).toContainText(ids[0]);
      await records.first().locator("summary").click();
      await expect(records.first().getByText("Amount due")).toBeVisible();
      await page.screenshot({ path: "test-results/platform-billing.png" });
      await page.route(
        "**/api/platform/billing/invoices?*cursor=*",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          json.items[0].id = ids[19];
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
      await button(page, "Next page").click();
      await expect(main.getByRole("alert")).toContainText(
        "Could not load platform data",
      );
      await expect(records).toHaveCount(0);
      await button(page, "Retry").click();
      await expect(records).toHaveCount(1);
      await expect(records).toContainText(ids[20]);
      await button(page, "Previous").click();
      await expect(records).toHaveCount(20);
      await button(page, "Next page").click();
      await expect(records).toContainText(ids[20]);
      await button(page, "Refresh").click();
      await expect(records).toHaveCount(20);
      await expect(status).toHaveValue("PAID");
      await expect(organization).toHaveValue(org);
      const onLastPage = ids.indexOf(rows[1].id) === 20;
      if (onLastPage) await button(page, "Next page").click();
      const incomplete = records.filter({ hasText: rows[1].id });
      await expect(incomplete).toContainText("Payment evidence incomplete");
      await incomplete.locator("summary").click();
      await expect(incomplete.getByText("Amount due")).toBeVisible();
      await expect(
        incomplete.getByRole("button", { name: "View event timeline" }),
      ).toHaveCount(0);
      if (onLastPage) await button(page, "Previous").click();
      if (ids.indexOf(rows[0].id) === 20)
        await button(page, "Next page").click();
      await expect(
        main.getByText("Paid 0 US cents", { exact: true }),
      ).toBeVisible();
      await status.selectOption("OTHER");
      await expect(records).toHaveCount(1);
      await expect(records).toContainText("Amount paid unknown");
      await expect(main).not.toContainText(secret);
      await expect(button(page, "Next page")).toHaveCount(0);
      await page.setViewportSize({ width: 320, height: 800 });
      await records.locator("summary").click();
      await expect(records.getByText("Amount due")).toBeVisible();
      const timeline = records.getByRole("region", { name: "Event timeline" });
      await records
        .getByRole("button", { name: "View event timeline" })
        .press("Enter");
      await expect(timeline.getByRole("listitem")).toHaveCount(1);
      await expect(timeline.getByRole("listitem")).toContainText("Applied");
      await expect(timeline).not.toContainText(secret);
      await expect(timeline).toContainText(
        "Processing does not confirm payment.",
      );
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.screenshot({
        path: "test-results/platform-billing-mobile.png",
        fullPage: true,
      });
      await page.route(
        "**/api/platform/billing/invoices?*",
        (route) => route.fulfill({ status: 503, json: { message: secret } }),
        { times: 1 },
      );
      await button(page, "Refresh").click();
      await expect(main.getByRole("alert")).toContainText("Could not load");
      await expect(records).toHaveCount(0);
      await expect(main).not.toContainText(secret);
      await button(page, "Retry").click();
      await expect(records).toContainText("Amount paid unknown");
      await page.route(
        "**/api/platform/billing/invoices?**",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          json.appliedFilters.organizationId = randomUUID();
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
      await status.selectOption("OPEN");
      await expect(main.getByRole("alert")).toContainText("Could not load");
      await expect(main.getByText("No matching invoices.")).toHaveCount(0);
      await button(page, "Retry").press("Enter");
      await expect(main.getByText("No matching invoices.")).toBeVisible();
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      const denied = page.waitForResponse(
        (r) =>
          r.url().includes("/api/platform/billing/invoices") &&
          r.status() === 403,
      );
      await button(page, "Refresh").click();
      await denied;
      await expect(button(page, "Billing")).toHaveCount(0);
      await expect(main.getByRole("alert")).toContainText(
        "Platform access is unavailable",
      );
      expect(reads.length).toBeGreaterThan(4);
      expect(new Set(reads)).toEqual(new Set(["GET"]));
      expect(
        await db.billingInvoice.count({ where: { organizationId: org } }),
      ).toBe(22);
    } finally {
      const where = { organizationId: org };
      await db.billingAttempt.deleteMany({
        where: { event: { organizationId: org } },
      });
      await db.billingInvoice.deleteMany({ where });
      await db.billingEvent.deleteMany({ where });
      await db.billingSubscription.deleteMany({ where });
      await db.billingPlan.delete({ where: { id: planId } });
    }
  },
);

suite(
  "platform totals match the guarded summary and open the correct directories and all-date jobs",
  async ({ page, fixture }) => {
    await db.auditLog.createMany({
      data: [
        {
          organizationId: fixture.org,
          actorId: platformId,
          action: "data.legal_hold.enabled",
          detail: { reason: secret },
        },
        {
          organizationId: fixture.other,
          actorId: platformId,
          action: "data.workspace.erased",
        },
      ],
    });
    await db.aIJob.createMany({
      data: Array.from({ length: 3 }, () => ({
        organizationId: fixture.org,
        actorId: platformId,
        task: "content",
        requestKey: randomUUID(),
        input: { prompt: secret },
        status: "FAILED" as const,
        createdAt: new Date("2024-12-01T00:00:00Z"),
      })),
    });
    const reads: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(overview + "summary"))
        reads.push(r.method() + " " + new URL(r.url()).search);
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await page.getByLabel("From (UTC)").fill("2025-01-01");
    expect(reads).toHaveLength(0);
    const response = page.waitForResponse((r) =>
      r.url().endsWith(overview + "summary"),
    );
    const tab = button(page, "Totals");
    await tab.focus();
    await page.keyboard.press("Enter");
    const result = await response;
    expect(result.status()).toBe(200);
    const { generatedAt, totals } = await result.json();
    expect(totals.organizationsWithActiveLegalHold).toBeGreaterThanOrEqual(1);
    expect(totals.erasedOrganizations).toBeGreaterThanOrEqual(1);
    expect(totals.jobs.ai).toBeGreaterThanOrEqual(3);
    const panel = page.getByRole("region", { name: "Platform totals" });
    await expect(panel.locator("time")).toHaveAttribute(
      "datetime",
      generatedAt,
    );
    await expect(page.getByLabel("From (UTC)")).toHaveCount(0);
    const number = (value: number) => value.toLocaleString("en-US");
    await expect(panel.locator("strong")).toHaveText(
      [
        totals.organizations,
        totals.users,
        totals.subscriptions.total,
        totals.credits.totalAvailable,
        totals.verifiedUsers,
        totals.unverifiedUsers,
        totals.erasedOrganizations,
        totals.organizationsWithActiveLegalHold,
        totals.jobs.ai,
        totals.jobs.render,
        totals.jobs.media,
      ].map(number),
    );
    await expect(panel).toContainText(
      "Active memberships: " + number(totals.activeMemberships),
    );
    await expect(panel).toContainText(
      "Active or trialing: " + number(totals.subscriptions.active),
    );
    await expect(panel).toContainText(
      "Reserved credits: " + number(totals.credits.totalReserved),
    );
    await expect(panel).not.toContainText(secret);
    await page.screenshot({
      path: "test-results/platform-totals.png",
      fullPage: true,
    });

    for (const [label, view, filter, expected] of [
      ["Unverified users", "Users", "Email verification", "false"],
      ["Verified users", "Users", "Email verification", "true"],
      ["Erased organizations", "Organizations", "Workspace status", "true"],
    ]) {
      await button(page, label).click();
      await expect(button(page, view)).toBeFocused();
      await expect(page.getByLabel(filter)).toHaveValue(expected);
      if (view === "Organizations") {
        await expect(
          page.getByRole("article").filter({ hasText: "South Studio" }).first(),
        ).toBeVisible();
      }
      await tab.click();
    }
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(panel).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.screenshot({
      path: "test-results/platform-totals-mobile.png",
      fullPage: true,
    });
    const request = page.waitForRequest((r) =>
      r.url().includes(platform + "jobs?"),
    );
    await button(page, "Video renders").click();
    const params = new URL((await request).url()).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      take: "20",
      domain: "renders",
    });
    await expect(page.getByLabel("From (UTC)")).toHaveValue("");
    await expect(page.getByLabel("Job queue")).toHaveValue("renders");
    await tab.click();
    await button(page, "Text AI").click();
    await expect(page.getByLabel("Job queue")).toHaveValue("ai");
    await expect(page.getByLabel("From (UTC)")).toHaveValue("");
    await page.getByLabel("Organization ID").fill(fixture.org);
    await expect(page.getByRole("main").getByRole("article")).toHaveCount(3);
    await expect(page.getByRole("main")).not.toContainText(secret);
    expect(reads).toEqual(Array(5).fill("GET "));
  },
);

suite(
  "platform totals discard stale data on refresh, retry safely and clear on revocation",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Totals").click();
    const panel = page.getByRole("region", { name: "Platform totals" });
    await expect(panel).toBeVisible();
    const path = overview + "summary";
    await page.route(
      "**" + path,
      (route) => route.fulfill({ json: { readOnly: false, token: secret } }),
      { times: 1 },
    );
    await button(page, "Refresh").click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Could not load",
    );
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText(secret);
    await button(page, "Retry").click();
    await expect(panel).toBeVisible();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.status() === 403,
    );
    await button(page, "Refresh").click();
    await denied;
    await expect(panel).toHaveCount(0);
    await expect(button(page, "Totals")).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
  },
);

suite(
  "credit review keeps mixed costs unknown and separates billing from reservation history",
  async ({ page, fixture }) => {
    // This independent workspace has immutable entries and lives only until fixture teardown.
    const { id: organizationId } = await db.organization.create({
      data: { name: "Credit review studio" },
    });
    const jobId = randomUUID(),
      ref = "ai:" + jobId;
    // Split 30 credits across 19 grants to exercise a second ledger page.
    for (let i = 0; i < 18; i++) {
      await db.$transaction((tx) =>
        grantCredits(tx, organizationId, 1, randomUUID(), secret, platformId),
      );
    }
    const held = await db.$transaction(async (tx) => {
      await grantCredits(
        tx,
        organizationId,
        12,
        randomUUID(),
        secret,
        platformId,
      );
      const held = await reserveCredits(tx, organizationId, ref, 3, platformId);
      await reviewCredits(tx, organizationId, held.id);
      await applyBillingCredits(
        tx,
        organizationId,
        -1,
        randomUUID(),
        ref,
        secret,
      );
      return held;
    });
    await db.aIJob.create({
      data: {
        id: jobId,
        organizationId,
        actorId: platformId,
        task: "content",
        requestKey: randomUUID(),
        status: "FAILED",
        error: secret,
        input: { secret },
        creditReservationId: held.id,
      },
    });
    await db.aIUsage.createMany({
      data: [0.014, null].map((estimatedCostUsd) => ({
        organizationId,
        jobId,
        provider: "fixture",
        model: "fixture",
        success: false,
        latencyMs: 12,
        estimatedCostUsd,
        unknownOutcome: estimatedCostUsd === null,
      })),
    });
    const methods: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/platform/credits/")) methods.push(r.method());
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Credit review").click();
    const org = page.getByLabel("Organization ID", { exact: true });
    await org.fill("bad");
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Enter a valid organization ID",
    );
    await org.fill(organizationId);
    await page.getByLabel("Review status").selectOption("false");
    await expect(page.getByText("No reservations on this page.")).toBeVisible();
    await page.getByLabel("Review status").selectOption("true");
    const row = page.getByRole("button", { name: /Credit review studio/ });
    await expect(row).toContainText("3 held");
    const detail = "/api/platform/credits/reservations/" + held.id;
    await page.route(
      "**" + detail,
      (route) => route.fulfill({ status: 503, json: { message: secret } }),
      { times: 1 },
    );
    await row.click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Could not load",
    );
    await expect(page.locator("body")).not.toContainText(secret);
    await page.route(
      "**" + detail,
      async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.ledgerEntries[0].reservationId = randomUUID();
        body.reservation.organizationName = secret;
        await route.fulfill({ response, json: body });
      },
      { times: 1 },
    );
    const rejected = page.waitForResponse((r) => r.url().endsWith(detail));
    await button(page, "Retry").click();
    await rejected;
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Could not load",
    );
    await expect(page.locator("body")).not.toContainText(secret);
    await expect(page.getByText("Estimated cost", { exact: true })).toHaveCount(
      0,
    );
    await button(page, "Retry").click();
    const results = page.getByRole("group", { name: "Platform results" });
    await expect(
      results.getByText("Estimated cost").locator("+ dd"),
    ).toHaveText("Unknown");
    await expect(results).toContainText("Provider outcome unknown");
    await expect(results).toContainText("26 available");
    await expect(results).toContainText("RESERVE · ai");
    await expect(results).not.toContainText("ADJUSTMENT");
    await expect(results).not.toContainText(secret);
    await page.screenshot({
      path: "test-results/platform-credit-review.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(360);
    await page.screenshot({
      path: "test-results/platform-credit-mobile.png",
      fullPage: true,
    });
    await page.route(
      "**/api/platform/credits/entries?*",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.items[0].organizationId = randomUUID();
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await page.getByLabel("Credit view").selectOption("entries");
    await expect(results.getByRole("alert")).toContainText(
      "Could not load platform data",
    );
    await expect(results).not.toContainText("Available +26");
    await button(page, "Retry").click();
    await expect(results).toContainText("Credit ledger (21)");
    await expect(results).toContainText("Available +26 · Reserved +3");
    await expect(results).not.toContainText("#1 · GRANT");
    await button(page, "Next page").click();
    await expect(results).toContainText("Page 2");
    await expect(results).toContainText("#1 · GRANT");
    await expect(results).toContainText("Available +26 · Reserved +3");
    await page.getByLabel("Entry source").selectOption("ai");
    await expect(results).toContainText("Credit ledger (1)");
    await expect(results).toContainText("Page 1");
    await expect(results).toContainText("Available -3 · Reserved +3");
    await expect(results).not.toContainText("ADJUSTMENT");
    await page.getByLabel("Entry source").selectOption("billing");
    await expect(results).toContainText("ADJUSTMENT · billing");
    await expect(results).toContainText("Available -1 · Reserved 0");
    await page.route(
      "**/platform/credits/entries?**",
      async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.appliedFilters.organizationId = randomUUID();
        await route.fulfill({ response, json: body });
      },
      { times: 1 },
    );
    await page.getByLabel("Entry kind").selectOption("GRANT");
    await expect(results.getByRole("alert")).toContainText("Could not load");
    await expect(results).not.toContainText("No ledger entries");
    await button(page, "Retry").click();
    await expect(results).toContainText("No ledger entries");
    await page.getByLabel("Credit view").selectOption("reservations");
    await expect(row).toBeVisible();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url().endsWith(detail) && r.status() === 403,
    );
    await row.click();
    await denied;
    await expect(page.getByRole("main")).toContainText(
      "Platform access is unavailable",
    );
    await expect(results).toHaveCount(0);
    expect([...new Set(methods)]).toEqual(["GET"]);
    expect(await db.creditEntry.count({ where: { organizationId } })).toBe(21);
    expect(
      await db.creditAccount.findUnique({ where: { organizationId } }),
    ).toMatchObject({ available: 26, reserved: 3 });
  },
);

suite(
  "directory filters and pages both lists, reads only selected details and keeps private fields hidden",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const key = randomUUID().slice(0, 8);
    const group = "Cedar " + key;
    const email = "support_" + key + "+ops@example.test";
    const special = "Studio_50%\\East";
    const orgs = Array.from({ length: 21 }, (_, i) => ({
      id: randomUUID(),
      name: group + " · " + (i === 0 ? special : "Studio " + i),
      createdAt: new Date(Date.UTC(2024, 0, 1, 1, 0, i)),
    }));
    const people = orgs.map((org, i) => ({
      id: randomUUID(),
      name: group + " reviewer " + i,
      email: i === 0 ? email : "reviewer-" + i + "-" + key + "@example.test",
      passwordHash: secret,
      createdAt: org.createdAt,
      verifiedAt: i === 0 ? null : org.createdAt,
    }));
    const requests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(overview)) requests.push(r.method() + " " + r.url());
    });
    try {
      await db.organization.createMany({ data: orgs });
      await db.user.createMany({ data: people });
      await db.membership.create({
        data: {
          organizationId: orgs[0].id,
          userId: people[0].id,
          role: "ADMIN",
        },
      });
      await db.invitation.create({
        data: {
          organizationId: orgs[0].id,
          email: secret + "@example.test",
          role: "EDITOR",
          tokenHash: token(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await db.auditLog.createMany({
        data: [
          {
            organizationId: orgs[0].id,
            actorId: platformId,
            action: "data.legal_hold.enabled",
            detail: { value: secret },
          },
          {
            organizationId: orgs[1].id,
            actorId: platformId,
            action: "data.workspace.erased",
            detail: { value: secret },
          },
        ],
      });
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Organizations").click();
      const main = page.getByRole("main");
      const rows = main.getByRole("article");
      const search = main.getByRole("searchbox");
      await search.fill(group.toUpperCase());
      await expect(
        main.getByText(/21 matching records .* Page 1/),
      ).toBeVisible();
      await expect(rows).toHaveCount(20);
      await expect(rows.first()).toContainText(orgs[20].name);
      await button(page, "Next page").press("Enter");
      await expect(rows).toHaveCount(1);
      await expect(
        main.getByRole("group", { name: "Platform results" }),
      ).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(rows.first().getByRole("button")).toBeFocused();
      await expect(rows.first()).toContainText(special);
      await expect(button(page, "Next page")).toBeDisabled();
      expect(
        requests.some((r) => r.includes("/organizations/" + orgs[0].id)),
      ).toBe(false);
      await rows.first().getByRole("button").press("Enter");
      const info = main.getByRole("region", {
        name: "Details for " + orgs[0].name,
      });
      await expect(info.getByText(email, { exact: false })).toBeVisible();
      await expect(info).toContainText("ADMIN");
      await expect(info).toContainText(orgs[0].id);
      await expect(
        info.getByText("Pending invitations", { exact: true }).locator("+ dd"),
      ).toHaveText("1");
      for (const label of [
        "Linked social accounts",
        "Locally eligible YouTube accounts",
      ]) {
        await expect(
          info.getByText(label, { exact: true }).locator("+ dd"),
        ).toHaveText("0");
      }
      await expect(info).toContainText(
        "Live upload access has not been checked.",
      );
      await expect(
        rows.first().getByText("Legal hold", { exact: true }).first(),
      ).toBeVisible();
      await expect(main).not.toContainText(secret);
      await button(page, "Previous").click();
      await expect(rows).toHaveCount(20);
      await expect(info).toHaveCount(0);
      await page.getByLabel("Workspace status").selectOption("true");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(orgs[1].name);
      await expect(button(page, "Previous")).toHaveCount(0);
      await page.getByLabel("Workspace status").selectOption("false");
      await expect(rows).toHaveCount(20);
      await expect(main.getByText(orgs[1].name, { exact: true })).toHaveCount(
        0,
      );
      await search.fill(group + " no match");
      await expect(
        main.getByText("No organizations match these filters."),
      ).toBeVisible();
      await expect(search).toBeFocused();
      await search.fill(group + " · " + special);
      await expect(rows).toHaveCount(1);
      await rows.first().getByRole("button").click();
      await expect(info.getByText(email, { exact: false })).toBeVisible();
      await page.screenshot({
        path: "test-results/directory-organization.png",
        fullPage: true,
      });
      await button(page, "Users").click();
      await expect(search).toHaveValue("");
      await expect(info).toHaveCount(0);
      await search.fill(group);
      await expect(
        main.getByText(/21 matching records .* Page 1/),
      ).toBeVisible();
      await button(page, "Next page").click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(email);
      await page.getByLabel("Email verification").selectOption("true");
      await expect(rows).toHaveCount(20);
      await expect(button(page, "Previous")).toHaveCount(0);
      await expect(main).not.toContainText(email);
      await page.getByLabel("Email verification").selectOption("false");
      await search.fill(email.toUpperCase());
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("Unverified");
      await rows.first().getByRole("button").click();
      await expect(rows.first()).toContainText("Workspace memberships (1)");
      await expect(rows.first()).toContainText(special);
      await expect(rows.first()).toContainText(people[0].id);
      await expect(rows.first()).toContainText("Active sessions");
      await expect(main).not.toContainText(secret);
      await button(page, "Refresh").click();
      await expect(search).toHaveValue(email.toUpperCase());
      await expect(rows.first().getByRole("button")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await button(page, "Reset filters").click();
      await expect(search).toHaveValue("");
      await expect(page.getByLabel("Email verification")).toHaveValue("");
      expect(requests.some((r) => r.includes("/users/" + people[0].id))).toBe(
        true,
      );
      expect(requests.every((r) => r.startsWith("GET "))).toBe(true);
      expect(
        await db.auditLog.count({ where: { organizationId: orgs[0].id } }),
      ).toBe(1);
    } finally {
      await db.organization.deleteMany({
        where: { id: { in: orgs.map((o) => o.id) } },
      });
      await db.user.deleteMany({
        where: { id: { in: people.map((u) => u.id) } },
      });
    }
  },
);

suite(
  "directory retries without exposing error text and denies details after administrator access is revoked",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Users").click();
    const main = page.getByRole("main");
    const row = main
      .getByRole("article")
      .filter({ hasText: "Platform reviewer" });
    await main.getByRole("searchbox").fill("Platform reviewer");
    await page.route(
      "**" + overview + "users/" + platformId,
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: { message: secret } },
        }),
      { times: 1 },
    );
    await row.getByRole("button").click();
    await expect(row.getByRole("alert")).toContainText("Could not load");
    await expect(main).not.toContainText(secret);
    await button(page, "Retry").click();
    await expect(row).toContainText("No workspace memberships.");
    await expect(
      row.getByText("Platform administrator", { exact: true }).locator("+ dd"),
    ).toHaveText("Yes");
    await expect(
      row.getByText("Active sessions", { exact: true }).locator("+ dd"),
    ).toHaveText("1");
    await row.getByRole("button", { expanded: true }).click();
    await expect(row.getByRole("region")).toHaveCount(0);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) =>
        r.url().endsWith(overview + "users/" + platformId) &&
        r.status() === 403,
    );
    await row.getByRole("button").click();
    await denied;
    await expect(main.getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(main.getByRole("article")).toHaveCount(0);
    await expect(main.getByRole("searchbox")).toHaveCount(0);
  },
);

suite(
  "a delayed directory response cannot replace another view and mobile details reflow",
  async ({ page, fixture }) => {
    await db.membership.create({
      data: {
        organizationId: fixture.org,
        userId: platformId,
        role: "ANALYST",
      },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Organizations").click();
    const main = page.getByRole("main");
    await main.getByRole("searchbox").fill("South Studio");
    const row = main.getByRole("article").filter({ hasText: "South Studio" });
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const path = overview + "organizations/" + fixture.other;
    await page.route("**" + path, async (route) => {
      try {
        await gate;
        await route.fulfill({
          status: 404,
          json: { error: { message: secret } },
        });
      } finally {
        finish();
      }
    });
    const started = page.waitForRequest((r) => r.url().endsWith(path));
    await row.getByRole("button").click();
    await started;
    try {
      await button(page, "Users").click();
      await main.getByRole("searchbox").fill("Platform reviewer");
      await main
        .getByRole("article")
        .filter({ hasText: "Platform reviewer" })
        .getByRole("button")
        .click();
      await expect(main.getByText("Workspace memberships (1)")).toBeVisible();
    } finally {
      resume();
    }
    await done;
    await expect(main.getByRole("alert")).toHaveCount(0);
    await expect(main).not.toContainText("South Studio");
    await expect(main.getByText("North Studio", { exact: true })).toBeVisible();
    await button(page, "Switch to dark mode").click();
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(page.locator(".sidebar")).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      )
      .toBeLessThanOrEqual(1);
    await page.screenshot({
      path: "test-results/directory-user-mobile.png",
      fullPage: true,
    });
    await page.emulateMedia({ forcedColors: "active" });
    await expect(button(page, "Users")).toHaveAttribute("aria-pressed", "true");
    await page.context().clearCookies();
    await button(page, "Organizations").click();
    await expect(main.getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(main.getByRole("article")).toHaveCount(0);
    await expect(main).not.toContainText("Platform reviewer");
  },
);

suite(
  "recorded payments isolate currencies, retain dates and clear on denial",
  async ({ page, fixture }) => {
    const invoices = await seedPlatformInvoices(
      fixture.org,
      null,
      randomUUID(),
    );
    const ids = invoices.map((i) => i.id);
    try {
      await db.billingInvoice.updateMany({
        where: { id: { in: ids } },
        data: { createdAt: new Date("2014-05-01T12:00:00Z") },
      });
      await db.billingInvoice.update({
        where: { id: ids[1] },
        data: { currency: "inr" },
      });
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Activity").click();
      await button(page, "Payments").press("Enter");
      await page.getByLabel("From (UTC)").fill("2014-05-01");
      await page.getByLabel("Through (UTC)").fill("2014-05-02");
      await button(page, "Apply dates").click();
      const table = page.getByRole("table", {
        name: /Payments: 2014-05-01 to 2014-05-02/,
      });
      const totals = table
        .getByRole("row", { name: /Total/ })
        .getByRole("cell");
      await expect(totals).toHaveText(["20", "20,900"]);
      const history = page.getByRole("region", {
        name: "Monthly payment history",
      });
      await history
        .getByRole("button", { name: "Show monthly history" })
        .press("Enter");
      await expect(
        page.getByText(
          /without a matching processed and applied payment event for the same workspace and provider/,
        ),
      ).toBeVisible();
      const monthly = history.getByRole("table");
      await expect(monthly).toHaveAccessibleName(/USD.*2014-05-02/);
      await expect(
        monthly.getByRole("row", { name: /2014-05/ }).getByRole("cell"),
      ).toHaveText(["20", "20,900", "1", "0"]);
      await expect(history).toContainText("2014-05 is partial");
      await expect(history).toContainText(
        "Across 2013-06-01 to 2014-05-02 UTC (including any partial month), 20 of 21 paid invoices contribute to the USD total. Other currencies: 1. Incomplete: 0.",
      );
      await expect(history).toContainText(
        "Recorded total: 20,900 USD minor units across 1 of 12 months. Average per included invoice: 1,045.00 minor units.",
      );
      await expect(history).toContainText("2014-04 compared with 2014-03");
      await expect(history).toContainText("0 USD minor units and 0 invoices");
      await expect(
        monthly
          .getByRole("row", { name: /2014-05/ })
          .locator("span[aria-hidden=true]"),
      ).toHaveCSS("width", /^[1-9]\d*(?:\.\d+)?px$/);
      const monthlyFile = await activityCsv(
        page,
        "monthly-payments-USD-2014-05-02.csv",
        "Export monthly CSV",
      );
      expect(monthlyFile.split("\r\n")).toHaveLength(14);
      expect(monthlyFile.split("\r\n")[1]).toBe(
        "2014-05,2014-05-02,USD,20,20900,1,0",
      );
      const downloads: string[] = [];
      page.on("download", (file) => downloads.push(file.suggestedFilename()));
      await page.route(
        "**/platform/overview/monthly-payments?*",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          json.months[0].other += 1;
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
      await button(page, "Export monthly CSV").click();
      await expect(history.getByRole("alert")).toHaveText(
        "Report changed. Refresh before exporting.",
      );
      expect(downloads).toEqual([]);
      await page.getByLabel("From (UTC)").fill("2014-04-30");
      await expect(history).toHaveCount(0);
      await page.getByLabel("From (UTC)").fill("2014-05-01");
      await expect(
        history.getByRole("button", { name: "Show monthly history" }),
      ).toHaveAttribute("aria-expanded", "false");
      const breakdown = page.getByRole("region", {
        name: "Payments by currency",
      });
      const showCurrencies = button(page, "Show all currencies");
      await showCurrencies.press("Enter");
      await expect(breakdown.getByRole("cell")).toHaveText([
        "1",
        "100",
        "20",
        "20,900",
      ]);
      await button(page, "Show daily payments in INR").press("Enter");
      await expect(page.getByLabel("Currency code")).toBeFocused();
      await expect(totals).toHaveText(["1", "100"]);
      await expect(showCurrencies).toHaveAttribute("aria-expanded", "false");
      await showCurrencies.click();
      await button(page, "Show daily payments in USD").click();
      await expect(totals).toHaveText(["20", "20,900"]);
      const compare = button(page, "Compare previous period");
      const comparison = page.getByRole("region", {
        name: "Payment comparison",
      });
      await page.route(
        "**/platform/overview/payment-activity?*start=2014-04-29*",
        (route) => route.fulfill({ status: 503, json: {} }),
        { times: 1 },
      );
      await compare.press("Enter");
      await comparison.getByRole("button", { name: "Retry" }).click();
      await expect(
        comparison
          .getByRole("row", { name: /USD minor units/ })
          .getByRole("cell"),
      ).toHaveText(["0", "20,900", "+20,900"]);
      await expect(comparison).toContainText(
        "previous 2014-04-29 to 2014-04-30",
      );
      await expect(
        comparison
          .getByRole("row", { name: /Average per invoice/ })
          .getByRole("cell"),
      ).toHaveText(["Unavailable", "1,045.00", "Unavailable"]);
      await expect(
        page
          .locator("p")
          .filter({ hasText: "Average per invoice (USD minor units)" }),
      ).toContainText("Days with payments: 1 of 2");
      await button(page, "Hide comparison").click();
      await expect(comparison.getByRole("table")).toHaveCount(0);
      await compare.click();
      await expect(comparison.getByRole("table")).toBeVisible();
      await page.setViewportSize({ width: 320, height: 800 });
      await showCurrencies.click();
      await expect(button(page, "Show daily payments in INR")).toBeVisible();
      await page.getByLabel("Currency code").fill("EUR");
      await expect(breakdown).toHaveCount(0);
      await expect(comparison).toHaveCount(0);
      await expect(page.getByLabel("Currency code")).toHaveValue("EUR");
      await button(page, "Discard currency edits").press("Enter");
      await expect(page.getByLabel("Currency code")).toBeFocused();
      await expect(page.getByLabel("Currency code")).toHaveValue("USD");
      await expect(showCurrencies).toHaveAttribute("aria-expanded", "false");
      await expect(compare).toHaveAttribute("aria-expanded", "false");
      await page.getByLabel("Currency code").fill("inr");
      await expect(table.getByText("USD minor units")).toBeVisible();
      await expect(button(page, "Export CSV")).toBeDisabled();
      await expect(
        page.getByText("Apply the currency or restore USD before exporting."),
      ).toBeVisible();
      await button(page, "Apply currency").click();
      await expect(table.getByText("INR minor units")).toBeVisible();
      await expect(totals).toHaveText(["1", "100"]);
      await expect(compare).toHaveAttribute("aria-expanded", "false");
      await compare.click();
      await expect(
        comparison
          .getByRole("row", { name: /INR minor units/ })
          .getByRole("cell"),
      ).toHaveText(["0", "100", "+100"]);
      await expect(
        comparison
          .getByRole("row", { name: /other currencies/ })
          .getByRole("cell"),
      ).toHaveText(["0", "20", "+20"]);
      await expect(
        comparison
          .getByRole("row", { name: /Average per invoice/ })
          .getByRole("cell"),
      ).toHaveText(["Unavailable", "100.00", "Unavailable"]);
      await expect(
        page
          .locator("p")
          .filter({ hasText: "Average per invoice (USD minor units)" }),
      ).toHaveCount(0);
      const file = await activityCsv(
        page,
        "payments-INR-2014-05-01-2014-05-02.csv",
      );
      expect(file.split("\r\n").slice(1)).toEqual([
        "2014-05-01,INR,1,100,20,0",
        "2014-05-02,INR,0,0,0,0",
        "",
      ]);
      const extra: string[] = [];
      page.on("download", (file) => extra.push(file.suggestedFilename()));
      await db.billingInvoice.update({
        where: { id: ids[1] },
        data: { amountPaid: 200 },
      });
      await showCurrencies.click();
      await expect(breakdown.getByRole("alert")).toContainText(
        "Payments changed",
      );
      await expect(breakdown.getByRole("table")).toHaveCount(0);
      await button(page, "Export CSV").click();
      await expect(
        page.getByText("Report changed. Refresh before exporting."),
      ).toBeVisible();
      expect(extra).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await button(page, "Refresh").click();
      await expect(
        page.getByText(/Platform access is unavailable/),
      ).toBeVisible();
      await expect(table).toHaveCount(0);
    } finally {
      await db.billingInvoice.deleteMany({ where: { id: { in: ids } } });
      await db.billingEvent.deleteMany({
        where: { id: { in: invoices.map((i) => i.billingEventId) } },
      });
    }
  },
);

suite(
  "cancellations distinguish schedule changes, churn and reactivation",
  async ({ page, fixture }) => {
    const history = await seedCancellationHistory(fixture.org);
    try {
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Activity").click();
      await button(page, "Cancellations").press("Enter");
      await page.getByLabel("From (UTC)").fill("2001-02-01");
      await page.getByLabel("Through (UTC)").fill("2001-02-03");
      await button(page, "Apply dates").click();
      const table = page.getByRole("table", {
        name: /Cancellations: 2001-02-01 to 2001-02-03/,
      });
      await expect(
        table.getByRole("row", { name: /Total/ }).getByRole("cell"),
      ).toHaveText(["2", "1", "1"]);
      const activePrices = page.getByRole("region", {
        name: "Active monthly list prices",
      });
      await page.route(
        "**/platform/overview/active-prices?*",
        (route) =>
          route.fulfill({
            json: {
              readOnly: true,
              end: "2001-02-04",
              active: 1,
              unpriced: 0,
              items: [{ currency: "USD", workspaces: 1, monthlyMinor: 9999 }],
            },
          }),
        { times: 1 },
      );
      await button(page, "Show active prices").click();
      await expect(activePrices.getByRole("alert")).toBeVisible();
      await expect(activePrices).not.toContainText("9999");
      await activePrices.getByRole("button", { name: "Retry" }).press("Enter");
      await expect(activePrices).toContainText(
        "Active subscriptions through 2001-02-03 UTC",
      );
      await expect(activePrices).toContainText(
        "No active workspaces in recorded subscription history.",
      );
      await button(page, "Hide active prices").click();
      await button(page, "Show opening prices").click();
      const prices = page.getByRole("region", {
        name: "Subscription price history",
      });
      await expect(prices).toContainText("USD monthly list price");
      await expect(prices).toContainText("Canceled at close (1): 2500");
      await expect(prices).toContainText(
        "Past due: 0. Unpaid: 0. Paused: 0. Trialing: 0.",
      );
      await expect(prices).toContainText("100.00%");
      const comparison = page.getByRole("region", {
        name: "Cancellation comparison",
      });
      const compare = comparison.getByRole("button", {
        name: "Compare previous period",
      });
      await page.route(
        "**/platform/overview/cancellation-activity?*start=2001-01-29*",
        (route) => route.fulfill({ status: 503, json: {} }),
        { times: 1 },
      );
      await compare.click();
      await comparison.getByRole("button", { name: "Retry" }).click();
      const rate = comparison
        .getByRole("row", { name: /Churn rate/ })
        .getByRole("cell");
      await expect(rate).toHaveText(["Unavailable", "100%", "Unavailable"]);
      await expect(
        comparison
          .getByRole("row", { name: /Active at start/ })
          .getByRole("cell"),
      ).toHaveText(["0", "1", "+1"]);
      await expect(
        page.getByText("Workspace churn 1 of 1 (100%)"),
      ).toBeVisible();
      await page.setViewportSize({ width: 320, height: 800 });
      await page.getByLabel("Through (UTC)").fill("2001-02-04");
      await expect(prices).toHaveCount(0);
      await button(page, "Apply dates").click();
      await expect(page.getByText("Workspace churn 0 of 1 (0%)")).toBeVisible();
      await button(page, "Show opening prices").click();
      await expect(prices).toContainText("Higher (1): +500");
      await button(page, "Show active prices").click();
      await expect(activePrices).toContainText("USD 3000 minor units");
      const monthlyPrices = page.getByRole("region", {
        name: "Monthly list price history",
      });
      await button(page, "Show monthly prices").click();
      await expect(monthlyPrices).toContainText("USD 2500 minor units");
      await expect(monthlyPrices).toContainText("USD 3000 minor units");
      const seriesExport = await activityCsv(
        page,
        "monthly-prices-2001-02-04.csv",
        "Export monthly prices CSV",
      );
      expect(seriesExport).toContain("2001-01-31,USD,1,2500");
      expect(seriesExport).toContain("2001-02-04,USD,1,3000");
      const activeCsv = await activityCsv(
        page,
        "active-prices-2001-02-04.csv",
        "Export active prices CSV",
      );
      expect(activeCsv.split("\r\n").slice(1, 3)).toEqual([
        "2001-02-04,USD,1,3000",
        "2001-02-04,UNPRICED,0,",
      ]);

      const exported = await activityCsv(
        page,
        "subscription-prices-2001-02-01-2001-02-04.csv",
        "Export price CSV",
      );
      expect(exported.split("\r\n")[1]).toBe(
        "2001-02-01,2001-02-04,USD,1,2500,0,0,1,1,0,0,0,0,0,1,0,0,500,0,2500,3000,0,0,0,0,0",
      );
      const lateDownloads: string[] = [];
      page.on("download", (file) =>
        lateDownloads.push(file.suggestedFilename()),
      );
      await page.route(
        "**/platform/overview/opening-prices?*",
        async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          body.items[0].movement.upgrades = 0;
          await route.fulfill({ response, json: body });
        },
        { times: 1 },
      );
      await button(page, "Export price CSV").click();
      await expect(prices.getByRole("alert")).toHaveText(
        "Report changed. Refresh before exporting.",
      );
      expect(lateDownloads).toEqual([]);
      await expect(prices).toContainText(
        "Comparable monthly totals: 2500 to 3000 USD minor units. Change: 20.00%.",
      );
      await expect(prices).toContainText(
        "Missing or invalid prices: 0. Different currencies: 0.",
      );
      await expect(prices).toContainText(
        "Starter to Growth: 1. Growth to Starter: 0. Same plan: 0. Unclassified: 0.",
      );
      await expect(prices).toContainText(
        "Net list price change: 500 USD minor units",
      );
      await expect(
        page.locator("p").filter({ hasText: "Opening cohort outcomes" }),
      ).toContainText("Active at close: 1. Canceled: 0");
      await expect(
        page.locator("p").filter({ hasText: "Opening cohort outcomes" }),
      ).toContainText("Unknown at close: 0");
      await expect(compare).toHaveAttribute("aria-expanded", "false");
      await compare.click();
      await expect(rate).toHaveText(["Unavailable", "0%", "Unavailable"]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.getByLabel("Through (UTC)").fill("2001-02-02");
      await button(page, "Apply dates").click();
      await button(page, "Show opening prices").click();
      await expect(prices).toContainText(
        "Missing or invalid prices: 1. Different currencies: 0.",
      );
      await expect(monthlyPrices).not.toContainText("USD 3000");
      await expect(activePrices).not.toContainText("USD 3000");
      await expect(prices).not.toContainText("Net list price change");
      await expect(prices).not.toContainText("Comparable monthly totals");
      const missingCsv = await activityCsv(
        page,
        "subscription-prices-2001-02-01-2001-02-02.csv",
        "Export price CSV",
      );
      expect(missingCsv.split("\r\n")[1].split(",").slice(19, 21)).toEqual([
        "",
        "",
      ]);

      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      const paused = history.event(18, "2001-02-05T00:00:00", "PAUSED");
      await db.billingEvent.create({ data: paused });
      try {
        await page.getByLabel("Through (UTC)").fill("2001-02-05");
        await button(page, "Apply dates").click();
        await button(page, "Show opening prices").click();
        await expect(prices).toContainText(
          "Past due: 0. Unpaid: 0. Paused: 1. Trialing: 0.",
        );
        await expect(prices).toContainText(
          "Combined opening list price for these statuses: 2500 USD minor units.",
        );
        await expect(prices).not.toContainText("Active at both dates");
        const pausedCsv = await activityCsv(
          page,
          "subscription-prices-2001-02-01-2001-02-05.csv",
          "Export price CSV",
        );
        expect(pausedCsv.split("\r\n")[1].split(",").slice(21)).toEqual([
          "0",
          "0",
          "1",
          "0",
          "2500",
        ]);
      } finally {
        await db.billingEvent.delete({ where: { id: paused.id } });
      }
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await button(page, "Refresh").click();
      await expect(
        page.getByText(/Platform access is unavailable/),
      ).toBeVisible();
      await expect(page.getByText(/Workspace churn/)).toHaveCount(0);
      await expect(
        page.locator("p").filter({ hasText: "Opening cohort outcomes" }),
      ).toHaveCount(0);
    } finally {
      await history.cleanup();
    }
  },
);

suite(
  "storage shows exact totals, refreshes retained records and clears on denial",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Storage").press("Enter");
    const history = page.getByRole("region", {
      name: "Asset creation history",
    });
    const through = history.getByLabel("Assets through (UTC)");
    await through.fill("2002-02-14");
    await page.route(
      "**/platform/overview/storage-months?*",
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), end: "2002-02-15" },
        });
      },
      { times: 1 },
    );
    await button(page, "Show asset history").press("Enter");
    await expect(history.getByRole("alert")).toBeVisible();
    await expect(history.getByRole("table")).toHaveCount(0);
    await history.getByRole("button", { name: "Retry" }).press("Enter");
    await expect(history.getByRole("table")).toHaveAccessibleName(/2002-02-14/);
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 800 });
    const scrollArea = history.getByRole("region", {
      name: "Monthly asset table",
    });
    await expect(scrollArea).toBeVisible();
    expect(
      await scrollArea.evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    if (originalViewport) await page.setViewportSize(originalViewport);
    const exportText = await activityCsv(
      page,
      "asset-history-2002-02-14.csv",
      "Export asset history CSV",
    );
    expect(exportText.split("\r\n")).toHaveLength(14);
    expect(exportText).toContain("2002-02,2002-02-14,0,0,0,0");
    await through.fill("2002-02-13");
    await expect(history.getByRole("table")).toHaveCount(0);
    await expect(
      history.getByRole("button", { name: "Export asset history CSV" }),
    ).toHaveCount(0);
    const table = page.getByRole("table", { name: /Retained media by type/ });
    const cache = table
      .getByRole("row", { name: /Scene cache/ })
      .getByRole("cell");
    await expect(cache).toHaveCount(3);
    const initial = (await cache.allTextContents()).map((value) =>
      BigInt(value.replaceAll(",", "").replace("Unknown", "0")),
    );
    const key = randomUUID();
    await db.mediaGeneration.create({
      data: {
        organizationId: fixture.org,
        actorId: platformId,
        requestKey: randomUUID(),
        requestHash: key,
        request: {},
        configuration: {},
        outputKey: key + "-staged",
        quotedCostUsd: 0,
        quotedCredits: 1,
      },
    });
    await db.renderSegment.create({
      data: {
        organizationId: fixture.org,
        cacheKey: key,
        objectKey: key,
        bytes: 123456789,
      },
    });
    await button(page, "Refresh").click();
    await expect(cache).toHaveText([
      (initial[0] + BigInt(1)).toLocaleString("en-US"),
      initial[1].toLocaleString("en-US"),
      (initial[2] + BigInt(123456789)).toLocaleString("en-US"),
    ]);
    await expect(
      table
        .getByRole("row", { name: /Staged media/ })
        .getByRole("cell")
        .last(),
    ).toHaveText("Unknown");
    await expect(table).not.toContainText(key);
    const csv = await activityCsv(
      page,
      "recorded-media-storage.csv",
      "Export storage CSV",
    );
    expect(csv.split("\r\n")).toHaveLength(9);
    expect(csv).toContain(
      "cache," +
        (initial[0] + BigInt(1)) +
        "," +
        (initial[0] + BigInt(1) - initial[1]) +
        "," +
        initial[1] +
        "," +
        (initial[2] + BigInt(123456789)) +
        "\r\n",
    );
    expect(csv).not.toContain(key);
    const unexpectedDownloads: string[] = [];
    page.on("download", (file) =>
      unexpectedDownloads.push(file.suggestedFilename()),
    );
    await page.route(
      "**/api/platform/overview/storage",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.groups.staged.references++;
        json.groups.staged.unknown++;
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await button(page, "Export storage CSV").click();
    await expect(
      page.getByText("Report changed. Refresh before exporting."),
    ).toBeVisible();
    expect(unexpectedDownloads).toEqual([]);
    await page.getByText(/^Size coverage:/).click();
    await expect(
      page.getByRole("meter", { name: "Staged media size coverage" }),
    ).toHaveAttribute("value", "0");
    await expect(
      page.getByRole("meter", { name: "Scene cache size coverage" }),
    ).toHaveAttribute("max", String(initial[0] + BigInt(1)));
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.route(
      "**/api/platform/overview/storage",
      (route) =>
        route.fulfill({ json: { readOnly: true, groups: { objectKey: key } } }),
      { times: 1 },
    );
    await button(page, "Refresh").click();
    await expect(page.getByText(/Could not load platform data/)).toBeVisible();
    await expect(table).toHaveCount(0);
    await button(page, "Retry").click();
    await expect(table).toBeVisible();
    await page.route(
      "**/api/platform/overview/storage",
      (route) => route.fulfill({ status: 403, json: { message: key } }),
      { times: 1 },
    );
    await button(page, "Export storage CSV").click();
    await expect(table).toHaveCount(0);
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    expect(unexpectedDownloads).toEqual([]);
    await page.reload();
    await button(page, navName).click();
    await button(page, "Storage").click();
    await expect(table).toBeVisible();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await button(page, "Refresh").click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(table).toHaveCount(0);
  },
);

suite(
  "provider activity separates attempts and jobs and preserves unknown costs",
  async ({ page, fixture }) => {
    const { secret, missingId } = await seedProviderActivity(
      fixture.org,
      fixture.other,
      platformId,
    );
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Providers").press("Enter");
    await page.getByLabel("From (UTC)").fill("2011-02-01");
    await page.getByLabel("Through (UTC)").fill("2011-02-03");
    await button(page, "Apply dates").click();
    const overview = page.getByRole("table", {
      name: "Provider outcomes by workload",
    });
    await expect(
      overview.getByRole("row", { name: /Text AI attempts/ }).getByRole("cell"),
    ).toHaveText(["1 of 3 (33.33%)", "3 of 4 (75%)"]);
    await expect(
      overview.getByRole("row", { name: /Media jobs/ }).getByRole("cell"),
    ).toHaveText(["1 of 2 (50%)", "2 of 6 (33.33%)"]);
    await expect(overview.locator("span[aria-hidden=true]")).toHaveCount(4);
    const media = page.getByRole("region", { name: "Media jobs / OpenAI" });
    await expect(media).toContainText(
      "Failure rate: 50%. Success or failure recorded for 2 of 5.",
    );
    await expect(
      page.getByRole("region", { name: "Text AI attempts / Primary" }),
    ).toContainText(
      "Failure rate: 100%. Success or failure recorded for 1 of 2.",
    );
    await expect(
      page.getByRole("region", { name: "Text AI attempts / Fallback" }),
    ).toContainText("Failure rate: 0%.");
    await expect(
      page.getByRole("region", { name: "Media jobs / Other media" }),
    ).toContainText("Failure rate unavailable.");
    await expect(media.locator("dd")).toHaveText([
      "5",
      "1",
      "1",
      "1",
      "1",
      "1",
      "1",
      "Unknown",
    ]);
    await expect(
      page
        .getByRole("region", { name: "Text AI attempts / Primary" })
        .locator("dd"),
    ).toHaveText(["2", "0", "1", "1", "1", "Unknown"]);
    await expect(
      page
        .getByRole("region", { name: "Text AI attempts / Fallback" })
        .locator("dd")
        .last(),
    ).toHaveText("$0");
    await expect(page.locator("body")).not.toContainText(secret);
    await page.setViewportSize({ width: 320, height: 800 });
    const comparison = page.getByRole("region", {
      name: "Provider cost comparison",
    });
    const compare = comparison.getByRole("button", {
      name: "Compare previous period",
    });
    await page.route(
      "**/platform/overview/provider-activity?*start=2011-01-29*",
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await compare.press("Enter");
    await comparison.getByRole("button", { name: "Retry" }).click();
    const failures = comparison.getByRole("row", {
      name: /Text AI \/ Primary \/ Failure rate/,
    });
    await expect(failures.getByRole("cell")).toHaveText([
      "No records",
      "100%",
      "Unavailable",
    ]);
    await expect(
      comparison
        .getByRole("row", { name: /Media \/ OpenAI \/ Resolved/ })
        .getByRole("cell"),
    ).toHaveText(["No records", "2", "Unavailable"]);
    await expect(
      comparison
        .getByRole("row", { name: /Media \/ Other media \/ Failure rate/ })
        .getByRole("cell"),
    ).toHaveText(["No records", "Unavailable", "Unavailable"]);
    const reported = comparison
      .getByRole("row", { name: /Reported media \/ OpenAI/ })
      .getByRole("cell");
    await expect(reported).toHaveText(["No records", "Unknown", "Unavailable"]);
    await expect(
      comparison
        .getByRole("row", { name: /Estimated text \/ Fallback/ })
        .getByRole("cell"),
    ).toHaveText(["No records", "$0", "Unavailable"]);
    const priorJob = await db.aIJob.create({
      data: {
        organizationId: fixture.org,
        actorId: platformId,
        task: "content",
        requestKey: randomUUID(),
        input: {},
        status: "SUCCEEDED",
      },
    });
    await db.aIUsage.create({
      data: {
        organizationId: fixture.org,
        jobId: priorJob.id,
        provider: "primary",
        model: secret,
        latencyMs: 10,
        success: true,
        estimatedCostUsd: 0,
        createdAt: new Date("2011-01-31T23:59:59.999Z"),
      },
    });
    await db.mediaGeneration.update({
      where: { id: missingId },
      data: { actualCostUsd: 0 },
    });
    await button(page, "Refresh").click();
    await expect(media.locator("dd").last()).toHaveText("$0.3");
    await expect(compare).toHaveAttribute("aria-expanded", "false");
    await compare.click();
    await expect(reported).toHaveText(["No records", "$0.3", "Unavailable"]);
    await expect(failures.getByRole("cell")).toHaveText([
      "0%",
      "100%",
      "+100 pp",
    ]);
    await expect(
      comparison
        .getByRole("row", { name: /Text AI \/ Primary \/ Failures/ })
        .getByRole("cell"),
    ).toHaveText(["0", "1", "+1"]);
    const csv = await activityCsv(page, "providers-2011-02-01-2011-02-03.csv");
    expect(csv).toContain("media_job,openai,5,1,1,1,1,1,0,,0.3");
    expect(csv).toContain("text_attempt,primary,2,0,1,1,0,0,1,,");
    expect(csv).not.toContain(secret);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await button(page, "Refresh").click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(media).toHaveCount(0);
    await expect(comparison).toHaveCount(0);
  },
);

suite(
  "published content deduplicates revisions across days and refreshes after confirmation",
  async ({ page, fixture }) => {
    const seed = await seedPublishedActivity(
      fixture.org,
      fixture.other,
      platformId,
    );
    try {
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Activity").click();
      await button(page, "Published content").press("Enter");
      await page.getByLabel("From (UTC)").fill("2016-02-01");
      await page.getByLabel("Through (UTC)").fill("2016-02-03");
      await button(page, "Apply dates").click();
      const table = page.getByRole("table", {
        name: /Published content: 2016-02-01 to 2016-02-03/,
      });
      const total = table.getByRole("row", { name: /Total/ }).getByRole("cell");
      await expect(total).toHaveText(["2", "3", "5"]);
      const comparison = page.getByRole("region", {
        name: "Published content comparison",
      });
      const compare = button(page, "Compare previous period");
      await compare.press("Enter");
      await expect(comparison.getByRole("cell")).toHaveText([
        "0",
        "2",
        "+2",
        "0",
        "3",
        "+3",
        "0",
        "5",
        "+5",
      ]);
      await expect(comparison).toContainText(
        "previous 2016-01-29 to 2016-01-31",
      );
      await button(page, "Next period").click();
      await expect(compare).toHaveAttribute("aria-expanded", "false");
      await compare.click();
      await expect(comparison.getByRole("cell")).toHaveText([
        "2",
        "1",
        "-1",
        "3",
        "1",
        "-2",
        "5",
        "1",
        "-4",
      ]);
      await button(page, "Previous period").click();
      await expect(total).toHaveText(["2", "3", "5"]);
      await expect(button(page, "Export CSV")).toHaveCount(1);
      expect(
        await activityCsv(page, "published-activity-2016-02-01-2016-02-03.csv"),
      ).toContain("range,,2,3,5");
      await page.setViewportSize({ width: 320, height: 800 });
      await db.publicationAttempt.update({
        where: { id: seed.unknownId },
        data: {
          status: "CONFIRMED",
          completedAt: new Date("2016-02-02T00:00Z"),
        },
      });
      await button(page, "Refresh").click();
      await expect(total).toHaveText(["2", "3", "6"]);
      await compare.click();
      await expect(comparison.getByRole("cell")).toHaveText([
        "0",
        "2",
        "+2",
        "0",
        "3",
        "+3",
        "0",
        "6",
        "+6",
      ]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await button(page, "Refresh").click();
      await expect(
        page.getByText(/Platform access is unavailable/),
      ).toBeVisible();
      await expect(table).toHaveCount(0);
    } finally {
      await seed.cleanup();
    }
  },
);

suite(
  "credit reversal amounts stay on the selected page and clear when organization changes",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Billing").click();
    const org = page.getByLabel("Organization ID");
    await org.fill(fixture.org);
    const items = Array.from({ length: 11 }, (_, i) => ({
      id: randomUUID(),
      receivedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 20 - i)).toISOString(),
      kind: i === 0 ? "credits.refunded" : "credits.expired",
      creditsRemoved: i === 0 ? 12 : i === 1 ? 7 : i === 10 ? 23 : null,
    }));
    let laterReads = 0;
    await page.route(
      "**/platform/billing/credit-reversals?*",
      async (route) => {
        const params = new URL(route.request().url()).searchParams;
        expect(params.get("organizationId")).toBe(fixture.org);
        const cursor = params.get("cursor");
        const kind = params.get("kind");
        if (kind) {
          expect(cursor).toBeNull();
          await route.fulfill({
            json: {
              organizationId: fixture.org,
              kind,
              take: 10,
              items: items.filter((row) => row.kind === kind),
              nextCursor: null,
            },
          });
          return;
        }
        if (cursor) {
          expect(cursor).toBe(items[9].id);
          if (++laterReads === 1) {
            await route.fulfill({
              json: {
                organizationId: fixture.org,
                take: 10,
                items: [],
                nextCursor: null,
              },
            });
            return;
          }
        }
        await route.fulfill({
          json: {
            organizationId: fixture.org,
            cursor: cursor ?? undefined,
            take: 10,
            items: cursor ? items.slice(10) : items.slice(0, 10),
            nextCursor: cursor ? null : items[9].id,
          },
        });
      },
    );
    const panel = page.getByRole("region", { name: "Credit reversals" });
    await panel.getByRole("button").click();
    const summary = panel.getByRole("group", {
      name: "Credit reversals on this page",
    });
    await expect(summary).toContainText("2 of 10");
    await expect(summary).toContainText("refund adjustments: 12");
    await expect(summary).toContainText("expiry: 7");
    await expect(summary).toContainText("unverified amounts: 8");
    await expect(panel.getByRole("article").first()).toContainText(
      "Refund adjustment",
    );
    await panel.getByRole("button", { name: "Next page" }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(summary).toHaveCount(0);
    await panel.getByRole("button", { name: "Retry" }).press("Enter");
    await expect(summary).toContainText("1 of 1");
    expect(laterReads).toBe(2);
    await expect(summary).toContainText("expiry: 23");
    await expect(summary).toContainText("refund adjustments: 0");
    await expect(summary).not.toContainText("unverified amounts");
    const filter = panel.getByLabel("Reversal type");
    await filter.selectOption("credits.refunded");
    await expect(summary).toContainText("refund adjustments: 12");
    await expect(summary).not.toContainText("expiry:");
    await expect(panel.getByRole("article")).toHaveCount(1);
    await expect(panel.getByRole("button", { name: "Previous" })).toHaveCount(
      0,
    );
    await filter.selectOption("credits.expired");
    await expect(summary).toContainText("expiry: 30");
    await expect(summary).not.toContainText("refund adjustments:");
    await filter.selectOption("");
    await expect(summary).toContainText("2 of 10");
    await panel.getByRole("button", { name: "Next page" }).click();
    await expect(summary).toContainText("1 of 1");
    await panel.getByRole("button", { name: "Previous" }).click();
    await expect(summary).toContainText("2 of 10");
    await org.fill(fixture.other);
    await expect(summary).toHaveCount(0);
    await expect(panel.getByRole("article")).toHaveCount(0);
  },
);
suite(
  "payment failures are visible without invoices and cleared on access loss",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const organizationId = fixture.org;
    try {
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Billing").click();
      const org = page.getByLabel("Organization ID");
      await org.fill(organizationId);
      const toggle = button(page, "Payment failures");
      await toggle.press("Enter");
      const region = page.getByRole("region", { name: "Payment failures" });
      await expect(region).toContainText("No recorded payment failures.");
      await toggle.press("Space");
      const reversals = page.getByRole("region", { name: "Credit reversals" });
      await reversals.getByRole("button").press("Enter");
      await expect(reversals).toContainText("No recorded credit reversals.");
      await reversals.getByRole("button").press("Space");
      const events = await seedPaymentFailures(organizationId, secret);
      const reversal = await db.billingEvent.create({
        data: {
          ...events[0],
          id: randomUUID(),
          externalId: randomUUID(),
          type: "credits.expired",
          provider: "test",
        },
      });
      await reversals.getByRole("button").press("Enter");
      await expect(reversals).toContainText(reversal.id);
      await expect(reversals).toContainText("Ledger match unavailable");
      await expect(reversals).toContainText(
        "Ledger matches on this page: 0 of 1",
      );
      await expect(reversals).not.toContainText("Matched credits removed");
      await expect(reversals).not.toContainText(secret);
      await reversals
        .getByRole("button", { name: "View event timeline" })
        .click();
      await expect(reversals).toContainText("No attempts recorded");

      const webhooks = page.getByRole("region", {
        name: "Webhook failures for this organization",
      });
      await webhooks.getByRole("button").press("Enter");
      await expect(webhooks).toContainText(events[12].id);
      await expect(webhooks).not.toContainText(secret);
      await expect(webhooks.getByRole("article")).toHaveCount(1);
      await db.billingAttempt.create({
        data: { eventId: events[12].id, outcome: "FAILED" },
      });
      const viewTimeline = webhooks.getByRole("button", {
        name: "View event timeline",
      });
      await page.route(
        "**/api/platform/billing/webhook-attempts?**",
        async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          body.items = [];
          body.eventId = randomUUID();
          await route.fulfill({ response, json: body });
        },
        { times: 1 },
      );
      await viewTimeline.press("Enter");
      const timeline = webhooks.getByRole("region", { name: "Event timeline" });
      await expect(timeline.getByRole("alert")).toContainText("Could not load");
      await expect(timeline).not.toContainText("No attempts recorded");
      await timeline.getByRole("button", { name: "Retry" }).press("Enter");
      await expect(
        timeline.getByRole("group", { name: "Platform results" }),
      ).toBeFocused();
      await expect(timeline.getByRole("listitem")).toHaveCount(1);
      await expect(timeline.getByRole("listitem")).toContainText("Failed");
      await expect(timeline).not.toContainText(secret);
      await webhooks
        .getByRole("button", { name: "Hide event timeline" })
        .press("Space");
      await expect(viewTimeline).toBeFocused();
      await expect(timeline).toHaveCount(0);
      const history = page.getByRole("region", {
        name: "Webhook history for this organization",
      });
      await history.getByRole("button").press("Enter");
      await expect(history).toContainText(events[12].id);
      await expect(history).toContainText("Failed");
      await expect(history).not.toContainText(secret);
      await history
        .getByRole("button", { name: "View event timeline" })
        .click();
      await expect(history.getByRole("listitem")).toContainText("Failed");
      const outcome = history.getByLabel("Processing outcome");
      await outcome.selectOption("IGNORED");
      await expect(history).toContainText("No recorded attempts in this view.");
      await expect(history).not.toContainText(events[12].id);
      await expect(history.getByRole("listitem")).toHaveCount(0);
      await outcome.selectOption("FAILED");
      await expect(history.getByRole("article")).toContainText(events[12].id);
      await expect(history.getByRole("article")).toContainText("Failed");
      await expect(history.getByRole("listitem")).toHaveCount(0);
      await outcome.selectOption("");
      await expect(history.getByRole("article")).toContainText(events[12].id);
      await toggle.click();
      await expect(region.getByRole("article")).toHaveCount(10);
      await expect(region).not.toContainText(secret);
      await page.setViewportSize({ width: 320, height: 800 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.route(
        "**/api/platform/billing/payment-failures?*cursor=*",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          json.items = [];
          json.cursor = randomUUID();
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
      await region.getByRole("button", { name: "Next page" }).click();
      await expect(region.getByRole("alert")).toContainText("Could not load");
      await expect(region).not.toContainText("No recorded payment failures.");
      await region.getByRole("button", { name: "Retry" }).press("Enter");
      await expect(region.getByRole("article")).toHaveCount(1);
      await region.getByRole("button", { name: "Previous" }).click();
      await expect(region.getByRole("article")).toHaveCount(10);
      await org.press("ControlOrMeta+a");
      await org.press("Backspace");
      await expect(org).toHaveValue("");
      await expect(webhooks).toHaveCount(0);
      await expect(reversals).toHaveCount(0);
      await expect(history).toHaveCount(0);
      await expect(button(page, "Unassigned webhook failures")).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await expect(region).toHaveCount(0);
      await org.fill(organizationId);
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await toggle.click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "Platform access is unavailable",
      );
      await expect(region).toHaveCount(0);
    } finally {
      await db.billingAttempt.deleteMany({
        where: { event: { organizationId } },
      });
      await db.billingEvent.deleteMany({ where: { organizationId } });
    }
  },
);
suite(
  "platform plan history distinguishes missing records and clears on access loss",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const organizationId = fixture.org;
    const planId = randomUUID(),
      team = randomUUID();
    await db.billingPlan.createMany({
      data: [
        { id: planId, name: "Starter", entitlements: {} },
        { id: team, name: "Team", entitlements: {} },
      ],
    });
    try {
      await db.billingSubscription.create({
        data: {
          organizationId,
          planId: team,
          status: "ACTIVE",
          provider: "fixture",
          externalCustomerId: secret,
          externalSubscriptionId: secret,
        },
      });
      await signIn(page, fixture.session);
      await button(page, navName).click();
      await button(page, "Billing").click();
      await page.getByLabel("Organization ID").fill(organizationId);
      const toggle = button(page, "Plan history for North Studio");
      await toggle.press("Enter");
      const region = page.getByRole("region", {
        name: "Plan history for North Studio",
      });
      await expect(region).toContainText("No recorded plan history available.");
      await toggle.press("Space");
      await expect(region).toHaveCount(0);
      await seedPlanHistory(organizationId, planId, team, secret);
      await toggle.press("Enter");
      await expect(region.locator("dd")).toHaveText([
        "Starter to Team",
        "After missing history: Starter",
        "Plan unavailable",
        "Starter to Team",
        "First recorded plan: Starter",
      ]);
      await expect(region).not.toContainText(secret);
      await page.setViewportSize({ width: 320, height: 800 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.screenshot({
        path: "test-results/platform-plan-history.png",
        fullPage: true,
      });
      await toggle.click();
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await toggle.click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText(
        "Platform access is unavailable",
      );
      await expect(toggle).toHaveCount(0);
    } finally {
      await db.billingEvent.deleteMany({ where: { organizationId } });
      await db.billingSubscription.deleteMany({ where: { organizationId } });
      await db.billingPlan.deleteMany({
        where: { id: { in: [planId, team] } },
      });
    }
  },
);

suite(
  "organization shortcuts scope the first read, refresh and reset across platform views",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    await signIn(page, fixture.session);
    await button(page, navName).click();
    const main = page.getByRole("main");
    await page.getByLabel("From (UTC)").fill("2024-01-01");
    const org = page.getByLabel("Organization ID", { exact: true });
    for (const [action, tab, path, name, id] of [
      [
        "View billing",
        "Billing",
        "billing/subscriptions",
        "North Studio",
        fixture.org,
      ],
      [
        "Review credits",
        "Credit review",
        "credits/reservations",
        "South Studio",
        fixture.other,
      ],
      [
        "View text AI jobs",
        "Jobs",
        "operations/jobs",
        "North Studio",
        fixture.org,
      ],
      [
        "View audit log",
        "Audit log",
        "operations/audit",
        "South Studio",
        fixture.other,
      ],
    ] as const) {
      await button(page, "Organizations").click();
      await main.getByRole("searchbox").fill(name);
      await main
        .getByRole("button", { name: new RegExp("^" + name) })
        .press("Enter");
      const group = main.getByRole("group", { name: "Records for " + name });
      await expect(group.getByRole("button")).toHaveCount(4);
      if (tab === "Billing") {
        await page.setViewportSize({ width: 320, height: 800 });
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(320);
        await page.screenshot({
          path: "test-results/platform-organization-links.png",
          fullPage: true,
        });
      }
      const read = () =>
        page.waitForResponse(
          (r) => new URL(r.url()).pathname === "/api/platform/" + path,
        );
      for (const control of [action, "Refresh"]) {
        const response = read();
        await button(page, control).press("Enter");
        const result = await response;
        expect(result.status()).toBe(200);
        expect(result.request().method()).toBe("GET");
        const params = new URL(result.url()).searchParams;
        expect(params.getAll("organizationId")).toEqual([id]);
        expect(params.has("startDate")).toBe(false);
        if (tab === "Jobs") expect(params.get("domain")).toBe("ai");
        if (tab === "Credit review") expect(params.get("state")).toBe("REVIEW");
        await expect(org).toHaveValue(id);
        if (control === action) await expect(button(page, tab)).toBeFocused();
      }
      const reset = read();
      await button(page, "Reset filters").click();
      expect(
        new URL((await reset).url()).searchParams.has("organizationId"),
      ).toBe(false);
      await expect(org).toHaveValue("");
    }
  },
);
suite(
  "organization shortcut discards directory data when platform access is revoked",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Organizations").click();
    const main = page.getByRole("main");
    await main.getByRole("searchbox").fill("North Studio");
    await main.getByRole("button", { name: /^North Studio/ }).click();
    await expect(button(page, "View audit log")).toBeVisible();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url().includes(platform + "audit") && r.status() === 403,
    );
    await button(page, "View audit log").click();
    await denied;
    await expect(main.getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(main).not.toContainText("North Studio");
    await expect(button(page, "Audit log")).toHaveCount(0);
  },
);

async function openReviewer(page: Page, session: string) {
  await signIn(page, session);
  await button(page, navName).click();
  await button(page, "Users").click();
  const main = page.getByRole("main");
  await main.getByRole("searchbox").fill("Platform reviewer");
  await main.getByRole("button", { name: /^Platform reviewer/ }).press("Enter");
  await expect(button(page, "View user audit log")).toBeVisible();
  return main;
}
suite(
  "user audit opens all dates for the exact actor and clears on reset",
  async ({ page, fixture }) => {
    await db.auditLog.create({
      data: {
        organizationId: fixture.other,
        actorId: platformId,
        action: "user.audit.example",
        detail: { secret },
        createdAt: new Date("2020-02-01T00:00:00Z"),
      },
    });
    const main = await openReviewer(page, fixture.session);
    const read = page.waitForResponse((r) =>
      r.url().includes(platform + "audit"),
    );
    await button(page, "View user audit log").press("Enter");
    const response = await read;
    expect(response.status()).toBe(200);
    expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({
      take: "20",
      actorId: platformId,
    });
    await expect(button(page, "Audit log")).toBeFocused();
    await expect(main).toContainText("user.audit.example");
    await expect(main).not.toContainText(secret);
    await button(page, "Refresh").click();
    await expect(page.getByLabel("Actor ID")).toHaveValue(platformId);
    await button(page, "Reset filters").click();
    await expect(page.getByLabel("Actor ID")).toHaveValue("");
  },
);
suite(
  "membership reads reject a different organization, ignore stale results and honor revocation",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    await db.membership.createMany({
      data: [fixture.org, fixture.other].map((organizationId) => ({
        organizationId,
        userId: platformId,
        role: "ANALYST" as const,
      })),
    });
    const main = await openReviewer(page, fixture.session);
    const north = button(page, "Organization details for North Studio"),
      south = button(page, "Organization details for South Studio");
    const path = overview + "organizations/" + fixture.org;
    await page.route(
      "**" + path,
      async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        data.organization.id = fixture.other;
        data.organization.name = secret;
        await route.fulfill({ response, json: data });
      },
      { times: 1 },
    );
    await north.press("Enter");
    await expect(main.getByRole("alert")).toContainText("Could not load");
    await expect(main).not.toContainText(secret);
    let release!: () => void, finish!: () => void;
    const gate = new Promise<void>((r) => (release = r)),
      done = new Promise<void>((r) => (finish = r));
    await page.route(
      "**" + path,
      async (route) => {
        try {
          await gate;
          await route.fulfill({ status: 404, json: {} });
        } finally {
          finish();
        }
      },
      { times: 1 },
    );
    const started = page.waitForRequest((r) => r.url().endsWith(path));
    await button(page, "Retry").click();
    await started;
    try {
      await south.press("Enter");
      const region = main.getByRole("region", {
        name: "Organization record for South Studio",
      });
      await expect(
        region.getByText(fixture.other, { exact: true }),
      ).toBeVisible();
      await expect(north).toHaveAttribute("aria-expanded", "false");
      await page.setViewportSize({ width: 320, height: 800 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.screenshot({
        path: "test-results/user-membership-details.png",
        fullPage: true,
      });
    } finally {
      release();
    }
    await done;
    await expect(main.getByRole("alert")).toHaveCount(0);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.status() === 403,
    );
    await north.click();
    await denied;
    await expect(main.getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(main).not.toContainText("South Studio");
  },
);

suite(
  "audit actors load on demand, distinguish non-user and unavailable records and clear on denial",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const missing = randomUUID();
    const prefix = "actor." + randomUUID() + ".";
    await db.auditLog.createMany({
      data: [platformId, missing, "system"].map((actorId, index) => ({
        actorId,
        organizationId: fixture.org,
        action: prefix + index,
        detail: { secret },
      })),
    });
    const reads: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(overview + "users/"))
        reads.push(request.method() + " " + new URL(request.url()).pathname);
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Audit log").click();
    await page.getByLabel("Action prefix").fill(prefix);
    const records = page.getByRole("main").getByRole("article");
    await expect(records).toHaveCount(3);
    const event = (index: number) =>
      records.filter({ hasText: prefix + index });
    const actor = (index: number) =>
      event(index).getByRole("button", { name: "Actor details" });
    await expect(event(2)).toContainText("No user account ID recorded.");
    await expect(actor(2)).toHaveCount(0);
    expect(reads).toEqual([]);
    await actor(0).press("Enter");
    const region = page.getByRole("region", { name: "Current actor account" });
    await expect(
      region.getByText("Platform reviewer", { exact: true }),
    ).toBeVisible();
    await expect(region).toContainText(platformId);
    await expect(region).not.toContainText("Active sessions");
    await expect(page.getByRole("main")).not.toContainText(secret);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.screenshot({
      path: "test-results/platform-audit-actor.png",
      fullPage: true,
    });
    await actor(1).click();
    await expect(region.getByRole("alert")).toContainText("User unavailable");
    await expect(actor(0)).toHaveAttribute("aria-expanded", "false");
    await expect(records).toHaveCount(3);
    expect(reads).toEqual(
      [platformId, missing].map((id) => "GET " + overview + "users/" + id),
    );
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) =>
        r.url().endsWith(overview + "users/" + platformId) &&
        r.status() === 403,
    );
    await actor(0).click();
    await denied;
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(records).toHaveCount(0);
  },
);
suite(
  "audit actor rejects mismatched identity and drops a late retry on filter change",
  async ({ page, fixture }) => {
    const action = "actor.lookup." + randomUUID();
    await db.auditLog.create({
      data: { organizationId: fixture.org, actorId: platformId, action },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Audit log").click();
    const filter = page.getByLabel("Action prefix");
    await filter.fill(action);
    const path = overview + "users/" + platformId;
    await page.route(
      "**" + path,
      (route) =>
        route.fulfill({
          json: {
            user: {
              id: randomUUID(),
              name: secret,
              email: "wrong@example.test",
              verified: true,
            },
          },
        }),
      { times: 1 },
    );
    const row = page.getByRole("article").filter({ hasText: action });
    await row.getByRole("button", { name: "Actor details" }).click();
    await expect(row.getByRole("alert")).toContainText("Could not load");
    await expect(row).not.toContainText(secret);
    let release!: () => void, finish!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve)),
      done = new Promise<void>((resolve) => (finish = resolve));
    await page.route(
      "**" + path,
      async (route) => {
        try {
          await gate;
          await route.fulfill({
            json: {
              user: {
                id: platformId,
                name: secret,
                email: "late@example.test",
                verified: true,
              },
            },
          });
        } finally {
          finish();
        }
      },
      { times: 1 },
    );
    const started = page.waitForRequest((r) => r.url().endsWith(path));
    await button(page, "Retry").click();
    await started;
    try {
      await filter.fill(action + ".missing");
      await expect(
        page.getByText("No records match these filters."),
      ).toBeVisible();
    } finally {
      release();
    }
    await done;
    await expect(page.getByRole("main")).not.toContainText(secret);
    await expect(
      page.getByRole("region", { name: "Current actor account" }),
    ).toHaveCount(0);
  },
);

suite(
  "credit chart counts partial settlement once and preserves immutable entries",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const { id } = await db.organization.create({
      data: { name: "Credit activity fixture" },
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Credit usage").press("Enter");
    const total = page
      .getByRole("table", { name: /Credit usage:/ })
      .getByRole("row", { name: /Total/ })
      .getByRole("cell");
    await expect(total).toHaveCount(4);
    const before = (await total.allTextContents()).map((value) =>
      Number(value.replaceAll(",", "")),
    );
    await db.$transaction(async (tx) => {
      await grantCredits(tx, id, 50, randomUUID(), secret, platformId);
      await grantCredits(tx, id, -8, randomUUID(), secret, platformId);
      const hold = await reserveCredits(
        tx,
        id,
        "ai:" + randomUUID(),
        10,
        platformId,
      );
      await settleCredits(tx, id, hold.id, 6, secret, platformId);
      await settleCredits(tx, id, hold.id, 6, secret, platformId);
      const released = await reserveCredits(
        tx,
        id,
        "ai:" + randomUUID(),
        5,
        platformId,
      );
      await settleCredits(tx, id, released.id, 0, secret, platformId);
    });
    await button(page, "Refresh").click();
    await expect(total).toHaveText([
      (before[0] + 6).toLocaleString("en-US"),
      (before[1] + 9).toLocaleString("en-US"),
      (before[2] + 50).toLocaleString("en-US"),
      (before[3] + 8).toLocaleString("en-US"),
    ]);
    await expect(page.getByRole("main")).not.toContainText(secret);
    const comparison = page.getByRole("region", {
      name: "Credit usage comparison",
    });
    await comparison
      .getByRole("button", { name: "Compare previous period" })
      .click();
    const applied = await total.allTextContents();
    for (const [index, label] of [
      "Consumed",
      "Released",
      "Granted",
      "Removed",
    ].entries()) {
      const cells = comparison
        .getByRole("row", { name: new RegExp(label) })
        .getByRole("cell");
      await expect(cells.nth(1)).toHaveText(applied[index]);
    }
    expect(await db.creditEntry.count({ where: { organizationId: id } })).toBe(
      6,
    );
  },
);
suite(
  "failed jobs and audited users share dates, refresh after recovery and clear on revocation",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const createdAt = new Date("2007-01-01T00:00:00Z");
    const failed = await db.aIJob.create({
      data: {
        organizationId: fixture.org,
        actorId: platformId,
        createdAt,
        status: "FAILED",
        task: "content",
        input: { secret },
        requestKey: randomUUID(),
      },
    });
    await db.auditLog.createMany({
      data: [fixture.org, fixture.other].map((organizationId, index) => ({
        organizationId,
        actorId: platformId,
        action: "test.aggregate",
        detail: { secret },
        createdAt: new Date(createdAt.getTime() + index * 86400000),
      })),
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Failed jobs").press("Enter");
    await page.getByLabel("From (UTC)").fill("2007-01-01");
    await page.getByLabel("Through (UTC)").fill("2007-01-02");
    await button(page, "Apply dates").click();
    const table = page.getByRole("table", {
      name: /Failed jobs: 2007-01-01 to 2007-01-02/,
    });
    const total = table.getByRole("row", { name: /Total/ }).getByRole("cell");
    await expect(total).toHaveText(["1", "0", "0"]);
    const failures = page.getByRole("region", {
      name: "Failed job comparison",
    });
    await page.route(
      "**/platform/overview/failure-activity?*start=2006-12-30*",
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await button(page, "Compare previous period").press("Enter");
    await failures.getByRole("button", { name: "Retry" }).click();
    await expect(failures.getByRole("cell")).toHaveText([
      "0",
      "1",
      "+1",
      "0",
      "0",
      "0",
      "0",
      "0",
      "0",
    ]);
    await db.aIJob.update({
      where: { id: failed.id },
      data: { status: "SUCCEEDED" },
    });
    await button(page, "Refresh").click();
    await expect(total).toHaveText(["0", "0", "0"]);
    await expect(failures.getByRole("table")).toHaveCount(0);
    await button(page, "Compare previous period").click();
    await expect(failures.getByRole("cell")).toHaveText(Array(9).fill("0"));
    await button(page, "Audited users").press("Enter");
    await expect(failures).toHaveCount(0);
    const people = page.getByRole("table", {
      name: /Audited users: 2007-01-01 to 2007-01-02/,
    });
    await expect(people.getByRole("cell")).toHaveText(["1", "1", "1"]);
    const comparison = page.getByRole("region", {
      name: "Audited user comparison",
    });
    const compare = button(page, "Compare previous period");
    await page.route(
      "**/platform/overview/user-activity?*start=2006-12-30*",
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await compare.press("Enter");
    await comparison.getByRole("button", { name: "Retry" }).click();
    await expect(comparison.getByRole("cell")).toHaveText(["0", "1", "+1"]);
    await expect(comparison).toContainText("previous 2006-12-30 to 2006-12-31");
    await button(page, "Next period").click();
    await expect(compare).toHaveAttribute("aria-expanded", "false");
    await compare.click();
    await expect(comparison.getByRole("cell")).toHaveText(["1", "0", "-1"]);
    await button(page, "Previous period").click();
    await expect(people).toBeVisible();
    await compare.click();
    await expect(comparison.getByRole("cell")).toHaveText(["0", "1", "+1"]);
    expect(
      await activityCsv(page, "user-activity-2007-01-01-2007-01-02.csv"),
    ).toContain("range,,1");
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await page.screenshot({
      path: "test-results/platform-audited-users.png",
      fullPage: true,
    });
    await button(page, "Refresh").click();
    await expect(compare).toHaveAttribute("aria-expanded", "false");
    await expect(comparison.getByRole("table")).toHaveCount(0);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await button(page, "Refresh").click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(people).toHaveCount(0);
  },
);

suite(
  "queued job analytics respect dates, open the exact queue and refresh on completion",
  async ({ page, fixture }) => {
    test.setTimeout(90000);
    const first = new Date("2008-02-01T00:00:00Z");
    const base = {
      organizationId: fixture.org,
      actorId: platformId,
      request: { secret },
      requestHash: secret,
      configuration: {},
      quotedCostUsd: 1,
      quotedCredits: 1,
      nextAttemptAt: new Date("2099-01-01T00:00:00Z"),
    };
    const id = randomUUID();
    await db.mediaGeneration.createMany({
      data: [
        {
          ...base,
          id,
          requestKey: randomUUID(),
          createdAt: first,
          state: "QUEUED",
        },
        {
          ...base,
          requestKey: randomUUID(),
          createdAt: new Date("2008-02-02T00:00:00Z"),
          state: "QUEUED",
        },
        {
          ...base,
          requestKey: randomUUID(),
          createdAt: first,
          state: "FAILED",
        },
      ],
    });
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await page.getByLabel("Through (UTC)").fill("2008-02-01");
    await page.getByLabel("From (UTC)").fill("2008-02-01");
    const section = page.getByRole("region", { name: "Queued jobs" });
    const open = button(page, "Media generation queued (1)");
    await expect(open).toBeVisible();
    await expect(section.locator("time")).toHaveAttribute(
      "datetime",
      first.toISOString(),
    );
    await expect(section.getByText("No queued jobs")).toHaveCount(2);
    await expect(section).toContainText("Still queued: 1");
    for (const mismatch of [
      "window",
      "oldest",
      "queued",
      "billing",
      "publishing",
      "credits",
    ]) {
      await page.route(
        "**/platform/operations/health?*",
        async (route) => {
          const response = await route.fetch();
          const json = await response.json();
          if (mismatch === "window") json.window.startDate = null;
          else if (mismatch === "oldest")
            json.queueAge.media.oldestCreatedAt = "2008-02-02T00:00:00.000Z";
          else if (mismatch === "billing") json.queues.billing.eventsTotal++;
          else if (mismatch === "publishing")
            json.queues.publishing.schedulesTotal++;
          else if (mismatch === "credits")
            json.queues.creditReservations.total++;
          else json.queueAge.media.queued = 2;
          await route.fulfill({ response, json });
        },
        { times: 1 },
      );
      await button(page, "Refresh").click();
      await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
      await expect(section).toHaveCount(0);
      await button(page, "Retry").press("Enter");
      await expect(section).toContainText("Still queued: 1");
    }
    await expect(
      section.getByRole("meter", {
        name: "Media generation share of queued jobs",
      }),
    ).toHaveAttribute("aria-valuetext", "1 of 1");
    await expect(section).not.toContainText(secret);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await open.press("Enter");
    await expect(page.getByLabel("Job queue")).toHaveValue("media");
    await expect(page.getByLabel("Job status")).toHaveValue("QUEUED");
    await expect(page.getByLabel("Through (UTC)")).toHaveValue("2008-02-01");
    await expect(page.getByRole("article")).toHaveCount(1);
    await button(page, "Overview").click();
    await expect(open).toBeVisible();
    await db.mediaGeneration.update({
      where: { id },
      data: { state: "SUCCEEDED", completedAt: new Date() },
    });
    await button(page, "Refresh").click();
    await expect(button(page, "Media generation queued (0)")).toBeVisible();
    await expect(section.locator("time")).toHaveCount(0);
    await expect(section).toContainText("Queue age report available.");
    await expect(section.getByText("No queued jobs")).toHaveCount(3);
    await expect(section).toContainText("Still queued: 0");
    await expect(section.getByRole("meter")).toHaveCount(0);
  },
);

suite(
  "queue report availability follows refresh and keeps existing job filters usable",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    const report = page.getByRole("region", { name: "Queued jobs" });
    const fallback = page.getByRole("region", { name: "Queue report access" });
    const flags = page.getByRole("region", { name: "Render feature flags" });
    await flags.locator("summary").press("Enter");
    await expect(flags.getByText("Devanagari", { exact: true })).toBeVisible();
    await expect(
      flags.locator("div").filter({ hasText: "Devanagari" }),
    ).toContainText("Enabled");
    await expect(report).toBeVisible();
    await page.getByLabel("Through (UTC)").fill("2008-02-01");
    await page.getByLabel("From (UTC)").fill("2008-02-01");
    await expect(report).toBeVisible();
    const routePattern = "**/api/platform/operations/health**";
    await page.route(routePattern, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      delete json.queueAge;
      delete json.infrastructure.renderFlags;
      json.infrastructure.textProviderAvailability = {
        primary: "disabled",
        fallback: "invalid",
      };
      json.infrastructure.configuredAiProviders = [];
      await route.fulfill({ response, json });
    });
    await button(page, "Refresh").click();
    await expect(fallback).toBeVisible();
    await expect(report).toHaveCount(0);
    await expect(flags).toContainText("Script settings unavailable.");
    await expect(flags.locator("summary")).toHaveCount(0);
    const routing = page.getByRole("group", { name: "Text AI routing" });
    await expect(routing.getByText("Disabled", { exact: true })).toBeVisible();
    await expect(routing).toContainText("Disabled (invalid switch)");
    await expect(
      page.getByText("No text AI routes are available."),
    ).toBeVisible();
    await expect(fallback).not.toContainText("No queued jobs");
    await expect(fallback).not.toContainText("Still queued:");
    await expect(fallback).not.toContainText(platformId);
    await expect(fallback.getByRole("button")).toHaveCount(3);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await fallback
      .getByRole("button", { name: "Media generation queued jobs" })
      .press("Enter");
    await expect(page.getByLabel("Job queue")).toHaveValue("media");
    await expect(page.getByLabel("Job status")).toHaveValue("QUEUED");
    await expect(page.getByLabel("From (UTC)")).toHaveValue("2008-02-01");
    await expect(page.getByLabel("Through (UTC)")).toHaveValue("2008-02-01");
    await button(page, "Overview").click();
    await expect(fallback).toBeVisible();
    await page.unroute(routePattern);
    await button(page, "Refresh").click();
    await expect(report).toBeVisible();
    await expect(fallback).toHaveCount(0);
  },
);

suite(
  "YouTube deployment controls distinguish disabled uploads, policy holds and status checks",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    const card = page.getByRole("region", { name: "YouTube publishing" });
    await expect(card.getByText("Disabled", { exact: true })).toHaveCount(3);
    await expect(card.getByRole("button")).toHaveCount(0);
    await page.route(
      "**/api/platform/operations/health**",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.infrastructure.youtubeDispatch = {
          manual: "review_required",
          scheduled: "review_required",
          reconciliation: "enabled",
        };
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await button(page, "Refresh").click();
    await expect(card.getByText("Policy review required")).toHaveCount(2);
    await expect(card.getByText("Enabled", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await button(page, "Refresh").click();
    await expect(card.getByText("Disabled", { exact: true })).toHaveCount(3);
    await expect(card).not.toContainText("Policy review required");
  },
);

suite(
  "media generation settings show plan limits, isolate invalid presets and clear on access loss",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    const card = page.getByRole("region", {
      name: "Media generation settings",
    });
    await expect(card.getByText("Configured", { exact: true })).toHaveCount(3);
    await expect(card.getByText("Image editing: Configured")).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
    await page.route(
      "**/api/platform/operations/health**",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.infrastructure.mediaPresets = {
          image: {
            state: "configured",
            plans: ["starter", "growth"],
            editing: false,
          },
          video: { state: "invalid_preset" },
          voice: { state: "missing_model" },
        };
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await button(page, "Refresh").click();
    await expect(
      card.getByText("Plans: Starter, Growth", { exact: true }),
    ).toBeVisible();
    await expect(card).toContainText("Image editing: Off");
    await expect(card).toContainText("Invalid preset");
    await expect(card).toContainText("Model not set");
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await button(page, "Refresh").click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Platform access is unavailable",
    );
    await expect(card).toHaveCount(0);
  },
);

suite(
  "text AI settings distinguish inactive rates, zero balance alerts and missing input costs",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    const limits = page.getByRole("region", { name: "Text AI job limits" });
    await expect(limits).toContainText("midnight UTC");
    await expect(limits).toContainText("50 (default)");
    await expect(limits.getByText("5", { exact: true })).toBeVisible();
    await expect(limits.getByRole("button")).toHaveCount(0);
    const card = page.getByRole("region", { name: "Text AI credit settings" });
    await expect(card).toContainText("Self-hosted. These rates are inactive.");
    const caps = page.getByRole("region", { name: "Text AI request caps" });
    await expect(caps.locator("dd")).toHaveCount(4);
    const providers = page.getByRole("region", { name: "AI providers" });
    const plans = providers.getByText(/^Allowed plans:/).first();
    await expect(plans).toBeVisible();
    const originalPlans = await plans.innerText();
    const billing = page.getByRole("region", { name: "Billing configuration" });
    await expect(billing.getByText("Stripe mode")).toBeVisible();
    await expect(billing.getByRole("button")).toHaveCount(0);
    const originalBilling = await billing.locator("dd").allTextContents();
    const initialCaps = await caps.locator("dd").allTextContents();
    await expect(card.getByText("1 credit", { exact: true })).toBeVisible();
    await expect(card).not.toContainText("Low balance alert");
    await expect(card.getByRole("button")).toHaveCount(0);
    await page.route(
      "**/api/platform/operations/health**",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.infrastructure.billingIntegration = {
          stripe: "test",
          loopback: true,
          testWebhook: "invalid",
        };
        json.infrastructure.textRequestCaps = {
          free: { source: "plan", amount: 0 },
          starter: { source: "global", amount: 0.012 },
          growth: { source: "invalid" },
          self_hosted: { source: "unset" },
        };
        json.infrastructure.textJobLimits = {
          source: "invalid",
          dailyJobs: 0,
          pendingJobs: 5,
        };
        json.infrastructure.textCreditPolicy = {
          mode: "credits",
          prices: { strategy: 21, content: 8, scene: 2 },
          lowBalanceThreshold: 0,
        };
        Object.assign(json.infrastructure.configuredAiProviders[0], {
          pricing: "missing_input",
          allowedPlans: ["starter", "self_hosted"],
          qualityTier: "premium",
          capabilities: ["text", "json", "scene"],
        });
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await button(page, "Refresh").click();
    await expect(card).toContainText("Credit billing.");
    await expect(billing.locator("dd")).toHaveText([
      "Test",
      "Local override",
      "Invalid settings",
    ]);

    await expect(caps.locator("dd")).toHaveText([
      "USD 0 (plan override)",
      "USD 0.012 (global)",
      "Invalid setting",
      "No cap configured",
    ]);
    await expect(card).toContainText("21 credits");
    await expect(card).toContainText("At zero balance");
    await expect(limits).toContainText(
      "Invalid daily limit. New text jobs are blocked.",
    );
    await expect(
      page.getByRole("region", { name: "AI providers" }),
    ).toContainText("Input rate missing");
    await expect(plans).toHaveText("Allowed plans: Starter, Self-hosted");
    await expect(providers).toContainText("Quality tier: premium");
    await expect(providers).toContainText("Capabilities: text, JSON, scene");
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await button(page, "Refresh").click();
    await expect(card).toContainText("Self-hosted.");
    await expect(card).not.toContainText("21 credits");
    await expect(caps.locator("dd")).toHaveText(initialCaps);
    await expect(plans).toHaveText(originalPlans);
    await expect(billing.locator("dd")).toHaveText(originalBilling);
    await expect(limits).toContainText("50 (default)");
    await expect(limits).not.toContainText("blocked");
  },
);

suite(
  "ADMIN-01AC: export rechecks platform access and clears revoked data without a file",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Payments").click();
    const exportButton = button(page, "Export CSV");
    await expect(exportButton).toBeVisible();
    const files: string[] = [];
    page.on("download", (file) => files.push(file.suggestedFilename()));
    const pattern = "**/platform/overview/payment-activity?*";
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      pattern,
      async (route) => {
        const response = await route.fetch();
        await hold;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const started = page.waitForRequest(pattern);
    await exportButton.click();
    const downloadRead = await started;
    const canceled = page.waitForEvent(
      "requestfailed",
      (req) => req === downloadRead,
    );
    try {
      await page.getByLabel("Currency code").fill("EUR");
      await expect(exportButton).toBeDisabled();
    } finally {
      release();
    }
    await canceled;
    await page.getByLabel("Currency code").fill("usd");
    await expect(exportButton).toBeEnabled();
    expect(files).toEqual([]);
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await exportButton.click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(exportButton).toHaveCount(0);
    expect(files).toEqual([]);
  },
);

suite(
  "audited user comparison discards delayed reads and rechecks platform access",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Audited users").click();
    await page.getByLabel("From (UTC)").fill("2011-02-01");
    await page.getByLabel("Through (UTC)").fill("2011-02-01");
    await button(page, "Apply dates").click();
    await expect(
      page.getByRole("table", { name: /Audited users: 2011-02-01/ }),
    ).toBeVisible();
    const compare = button(page, "Compare previous period");
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const pattern = "**/platform/overview/user-activity?*start=2011-01-31*";
    await page.route(
      pattern,
      async (route) => {
        await wait;
        try {
          await route.fulfill({
            json: {
              readOnly: true,
              days: [{ day: "2011-01-31", users: 987 }],
              uniqueUsers: 987,
            },
          });
        } finally {
          finish();
        }
      },
      { times: 1 },
    );
    const started = page.waitForRequest(pattern);
    await compare.click();
    await started;
    await button(page, "Next period").click();
    await expect(
      page.getByRole("table", { name: /Audited users: 2011-02-02/ }),
    ).toBeVisible();
    release();
    await done;
    await compare.click();
    const comparison = page.getByRole("region", {
      name: "Audited user comparison",
    });
    await expect(comparison.getByRole("cell")).toHaveText(["0", "0", "0"]);
    await button(page, "Hide comparison").click();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await compare.click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(comparison).toHaveCount(0);
  },
);

suite(
  "date edits cancel payment details and comparisons without replaying reads",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Payments").click();
    const currencies = button(page, "Show all currencies");
    const compare = button(page, "Compare previous period");
    await expect(currencies).toBeVisible();
    const paths = [
      "**/platform/overview/payment-currencies?*",
      "**/platform/overview/payment-activity?*",
    ];
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    for (const path of paths) {
      await page.route(
        path,
        async (route) => {
          await hold;
          await route.continue();
        },
        { times: 1 },
      );
    }
    const requests = paths.map((path) => page.waitForRequest(path));
    try {
      await currencies.click();
      await compare.click();
      const pending = await Promise.all(requests);
      const aborted = pending.map((request) =>
        page.waitForEvent("requestfailed", (req) => req === request),
      );
      await page.getByLabel("Through (UTC)").fill("");
      await expect(
        page.getByRole("region", { name: "Payments by currency" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: "Payment comparison" }),
      ).toHaveCount(0);
      release();
      await Promise.all(aborted);
    } finally {
      release();
    }
    await button(page, "Discard date edits").click();
    await expect(currencies).toHaveAttribute("aria-expanded", "false");
    await expect(compare).toHaveAttribute("aria-expanded", "false");
  },
);

suite(
  "failed job comparison separates job types and removes both reports on denial",
  async ({ page, fixture }) => {
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Activity").click();
    await button(page, "Failed jobs").click();
    await page.getByLabel("From (UTC)").fill("2010-01-03");
    await page.getByLabel("Through (UTC)").fill("2010-01-04");
    await button(page, "Apply dates").click();
    const table = page.getByRole("table", { name: /Failed jobs: 2010-01-03/ });
    await expect(table).toBeVisible();
    const compare = button(page, "Compare previous period");
    await page.route(
      "**/platform/overview/failure-activity?*start=2010-01-01*",
      (route) =>
        route.fulfill({
          json: {
            readOnly: true,
            days: [
              { day: "2010-01-01", text: 1, media: 2, renders: 4 },
              { day: "2010-01-02", text: 1, media: 1, renders: 1 },
            ],
          },
        }),
      { times: 1 },
    );
    await compare.click();
    const comparison = page.getByRole("region", {
      name: "Failed job comparison",
    });
    await expect(comparison.getByRole("cell")).toHaveText([
      "2",
      "0",
      "-2",
      "3",
      "0",
      "-3",
      "5",
      "0",
      "-5",
    ]);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await button(page, "Hide comparison").click();
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await compare.click();
    await expect(
      page.getByText(/Platform access is unavailable/),
    ).toBeVisible();
    await expect(comparison).toHaveCount(0);
    await expect(table).toHaveCount(0);
  },
);

suite(
  "credit pagination restores keyboard focus on retry and clears history on revoked access",
  async ({ page, fixture }) => {
    const org = randomUUID();
    await db.organization.create({
      data: { id: org, name: "Paged review studio" },
    });
    for (let i = 0; i < 21; i++) {
      await db.$transaction((tx) =>
        grantCredits(tx, org, 1, randomUUID(), secret, platformId),
      );
    }
    await signIn(page, fixture.session);
    await button(page, navName).click();
    await button(page, "Credit review").click();
    await page.getByLabel("Organization ID", { exact: true }).fill(org);
    await page.getByLabel("Credit view").selectOption("entries");
    const results = page.getByRole("group", { name: "Platform results" });
    await expect(results).toContainText("Credit ledger (21)");
    await expect(results).toContainText("Paged review studio");
    const reads: string[] = [];
    await page.route("**/api/platform/credits/entries?**", async (route) => {
      const request = route.request();
      reads.push(request.url());
      if (reads.length === 1)
        await route.fulfill({ status: 503, json: { message: secret } });
      else await route.continue();
    });
    await button(page, "Next page").press("Enter");
    const alert = results.getByRole("alert");
    await expect(alert).toContainText("Could not load");
    await expect(alert.getByRole("button")).toHaveCount(0);
    await expect(results).not.toContainText(secret);
    await expect(results).not.toContainText("Paged review studio");
    await expect(button(page, "Previous page")).toBeVisible();
    await button(page, "Retry").press("Enter");
    await expect(results).toBeFocused();
    await expect(results).toContainText("Page 2");
    await expect(results).toContainText("#1 · GRANT");
    expect(new URL(reads[0]).searchParams.get("cursor")).toBeTruthy();
    expect(reads).toEqual([reads[0], reads[0]]);
    await button(page, "Previous").press("Enter");
    await expect(results).toContainText("Page 1");
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    const denied = page.waitForResponse(
      (r) => r.url() === reads[0] && r.status() === 403,
    );
    await button(page, "Next page").press("Enter");
    await denied;
    await expect(page.getByRole("main")).toContainText(
      "Platform access is unavailable",
    );
    await expect(results).toHaveCount(0);
    await expect(
      page.getByRole("group", { name: "Credit filters" }),
    ).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText(
      "Paged review studio",
    );
    await expect(button(page, "Retry")).toHaveCount(0);
    expect(reads).toHaveLength(4);
  },
);
