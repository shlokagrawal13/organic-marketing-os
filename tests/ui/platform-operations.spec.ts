import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest, token } from "../../packages/core/security";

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
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

suite(
  "platform access stays separate from workspace roles and email verification",
  async ({ page, fixture }) => {
    const users: string[] = [];
    const reads: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes(platform)) reads.push(request.url());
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
      }
      await db.user.update({
        where: { id: platformId },
        data: { verifiedAt: null },
      });
      await signIn(page, fixture.session);
      await expect(page.getByLabel("Workspace name")).toBeVisible();
      await expect(button(page, navName)).toHaveCount(0);
      expect((await page.request.get(platform + "audit")).status()).toBe(403);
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
    await button(page, "Next page").click();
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
