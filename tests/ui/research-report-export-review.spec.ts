import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

function makeGate() {
  let arrived!: () => void;
  let release!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const completed = new Promise<void>((r) => {
    finish = r;
  });
  return { arrived, release, finish, started, held, completed };
}

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function openReporting(page: Page, orgId: string, extraOrgId?: string) {
  await resetFixtureRateBudget();
  const user = await actor(orgId, "OWNER");
  users.push(user.id);
  if (extraOrgId) {
    await db.membership.create({
      data: { userId: user.id, organizationId: extraOrgId, role: "OWNER" },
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
  await page.goto("/");
  if (extraOrgId) {
    await page.getByLabel("Active workspace").selectOption(orgId);
  }
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Reporting & exports" }).click();
  const section = page.getByRole("region", {
    name: "Research reporting and privacy-safe exports",
  });
  await expect(section).toHaveAttribute("aria-busy", "false");
  return { user, section };
}

test("Batch C: delayed exports abort cleanly on filter change, workspace switch, and unmount with zero stale downloads", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const orgA = await db.organization.create({
    data: { name: `ExportReview A ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `ExportReview B ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);
  const { user, section } = await openReporting(page, orgA.id, orgB.id);

  await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Scoped Export Alpha",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Summary alpha.",
      sourceUrl: "https://alpha.example.org/a",
      sourceLabel: "Alpha",
      observedAt: new Date(),
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: new Date(),
      reviewedBy: user.id,
      reviewNote: "ok",
    },
  });
  await section.getByRole("button", { name: "Refresh report view" }).click();
  await expect(section.getByText("1 observations")).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __downloads: number }).__downloads = 0;
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (...args) {
      if (this.hasAttribute("download")) {
        (window as unknown as { __downloads: number }).__downloads += 1;
        return;
      }
      return origClick.apply(this, args);
    };
  });

  // 1. Delayed export aborted on filter change never downloads.
  const filterGate = makeGate();
  let exportCalls = 0;
  await page.route(
    `**/workspaces/${orgA.id}/research/report/export?*`,
    async (route) => {
      exportCalls += 1;
      filterGate.arrived();
      await filterGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "text/csv;charset=utf-8",
          body: '"id","revision","title","category"\r\n"1","1","Alpha","AUDIENCE"',
        });
      } finally {
        filterGate.finish();
      }
    },
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  await filterGate.started;
  await section.getByLabel("Eligible for active strategy only").check();
  await section.getByRole("button", { name: "Apply report filters" }).click();
  filterGate.release();
  await filterGate.completed;
  await expect(section).toHaveAttribute("aria-busy", "false");
  expect(
    await page.evaluate(
      () => (window as unknown as { __downloads: number }).__downloads,
    ),
  ).toBe(0);
  expect(exportCalls).toBe(1);

  // 2. Delayed export aborted on workspace switch never downloads into org B.
  const switchGate = makeGate();
  await page.unroute(`**/workspaces/${orgA.id}/research/report/export?*`);
  await page.route(
    `**/workspaces/${orgA.id}/research/report/export?*`,
    async (route) => {
      switchGate.arrived();
      await switchGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "text/csv;charset=utf-8",
          body: '"id","revision","title","category"\r\n"1","1","Alpha","AUDIENCE"',
        });
      } finally {
        switchGate.finish();
      }
    },
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  await switchGate.started;
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  switchGate.release();
  await switchGate.completed;
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __downloads: number }).__downloads,
      ),
    )
    .toBe(0);

  // 3. Delayed export aborted on tab unmount never downloads.
  await page.getByLabel("Active workspace").selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Reporting & exports" }).click();
  await expect(section).toHaveAttribute("aria-busy", "false");
  const unmountGate = makeGate();
  await page.unroute(`**/workspaces/${orgA.id}/research/report/export?*`);
  await page.route(
    `**/workspaces/${orgA.id}/research/report/export?*`,
    async (route) => {
      unmountGate.arrived();
      await unmountGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "text/csv;charset=utf-8",
          body: '"id","revision","title","category"\r\n"1","1","Alpha","AUDIENCE"',
        });
      } finally {
        unmountGate.finish();
      }
    },
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  await unmountGate.started;
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  unmountGate.release();
  await unmountGate.completed;
  expect(
    await page.evaluate(
      () => (window as unknown as { __downloads: number }).__downloads,
    ),
  ).toBe(0);
});

test("Batch C: rejects malformed/unsafe export 2xx, separates transient retry outside role=alert, locks duplicate clicks, and clears preview on 403/401 denial", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const org = await db.organization.create({
    data: { name: `ExportGuard ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const { user, section } = await openReporting(page, org.id);

  await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: user.id,
      title: "Protected Research Row",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Private summary.",
      sourceUrl: "https://guard.example.org/item",
      sourceLabel: "Guard",
      observedAt: new Date(),
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: new Date(),
      reviewedBy: user.id,
      reviewNote: "ok",
    },
  });
  await section.getByRole("button", { name: "Refresh report view" }).click();
  await expect(section.getByText("Protected Research Row")).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __downloads: number }).__downloads = 0;
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (...args) {
      if (this.hasAttribute("download")) {
        (window as unknown as { __downloads: number }).__downloads += 1;
        return;
      }
      return origClick.apply(this, args);
    };
  });

  // 1. Malformed wrong content-type / unsafe JSON with actor ID never downloads.
  let exportCalls = 0;
  let exportMode:
    "html-200" | "unsafe-json" | "secret-503" | "valid-json" | "deny-403" =
    "html-200";
  await page.route(
    `**/workspaces/${org.id}/research/report/export?*`,
    (route) => {
      exportCalls += 1;
      if (exportMode === "html-200") {
        return route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<html>login</html>",
        });
      }
      if (exportMode === "unsafe-json") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            reportVersion: 1,
            readOnly: true,
            executiveSummary: {},
            coverage: {},
            records: [{ id: "1", createdBy: "leaked-actor" }],
          }),
        });
      }
      if (exportMode === "secret-503") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: "Upstream Bearer sk-secret1234567890 failed",
            },
          }),
        });
      }
      if (exportMode === "deny-403") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
      }
      return route.continue();
    },
  );

  await section.getByRole("button", { name: "Export CSV" }).click();
  await expect(section.getByRole("alert")).toContainText(/did not match CSV/i);

  await page.route(
    "**/research/report/export?*",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/csv-extra",
        body: '"id","revision","title","category","actorId"',
      }),
    { times: 1 },
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  await expect(section.getByRole("alert")).toContainText(/did not match CSV/i);
  await page.route(
    "**/research/report/export?*",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/csv",
        body: '"id","revision","title","category","actorId"',
      }),
    { times: 1 },
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  await expect(section.getByRole("alert")).toContainText(/valid research CSV/i);
  exportMode = "unsafe-json";
  await section.getByRole("button", { name: "Export JSON" }).click();
  await expect(section.getByRole("alert")).toContainText(/invalid or unsafe/i);
  exportMode = "secret-503";
  await section.getByRole("button", { name: "Export JSON" }).click();
  await expect(section.getByRole("alert")).not.toContainText("sk-secret");
  await expect(section.getByRole("alert")).toContainText(
    /Could not export research report/i,
  );
  expect(
    await page.evaluate(
      () => (window as unknown as { __downloads: number }).__downloads,
    ),
  ).toBe(0);

  // 2. Valid JSON export locks duplicate click while pending and announces row count via role=status.
  const dupGate = makeGate();
  await page.unroute(`**/workspaces/${org.id}/research/report/export?*`);
  await page.route(
    `**/workspaces/${org.id}/research/report/export?*`,
    async (route) => {
      exportCalls += 1;
      if (exportMode === "deny-403") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
      }
      dupGate.arrived();
      await dupGate.held;
      try {
        await route.continue();
      } finally {
        dupGate.finish();
      }
    },
  );
  exportMode = "valid-json";
  await section.getByRole("button", { name: "Export JSON" }).click();
  await dupGate.started;
  await expect(
    section.getByRole("button", { name: /Exporting JSON/i }),
  ).toBeDisabled();
  dupGate.release();
  await dupGate.completed;
  await expect(
    section
      .getByRole("status")
      .filter({ hasText: /Prepared privacy-safe JSON export \(1 rows\)/i }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { __downloads: number }).__downloads,
    ),
  ).toBe(1);
  expect(exportCalls).toBe(4);

  // 3. Transient report failure keeps Retry report view outside role=alert and keyboard-accessible.
  await page.route(`**/workspaces/${org.id}/research/report`, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Temporary report outage" } }),
    }),
  );
  await section.getByRole("button", { name: "Refresh report view" }).click();
  await expect(section.getByRole("alert")).toHaveText(
    "Temporary report outage",
  );
  expect(await section.getByRole("alert").getByRole("button").count()).toBe(0);
  await page.unroute(`**/workspaces/${org.id}/research/report`);
  const retryBtn = section.getByRole("button", { name: "Retry report view" });
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByText("Protected Research Row")).toBeVisible();

  // 4. Role downgrade (403 on export) clears cached preview, hides exports, and focuses heading.
  exportMode = "deny-403";
  await section.getByRole("button", { name: "Export JSON" }).click();
  await expect(section.getByRole("alert")).toContainText(/Access denied/i);
  await expect(section.getByText("Protected Research Row")).toHaveCount(0);
  await expect(
    section.getByRole("group", { name: "Export research report" }),
  ).toHaveCount(0);
  await expect(
    section.getByRole("heading", { name: "Reporting & privacy-safe exports" }),
  ).toBeFocused();
});
