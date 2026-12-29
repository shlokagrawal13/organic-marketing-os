import { expect, test, type Locator, type Page } from "@playwright/test";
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

test("Batch A: binds requests with opaque IDs, rejects mismatched settingsRevision from a second tab, blocks bad CSV downloads, detects same-org actor/role switch, and preserves drafts on normal busy state", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Loc Ctx UI Org", timezone: "Asia/Kolkata" },
  });
  orgIds.push(org.id);

  const owner = await actor(org.id, "OWNER");
  const editor = await actor(org.id, "EDITOR");
  userIds.push(owner.id, editor.id);

  await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Ctx Saved Draft",
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      hook: "₹499 offer",
      body: "Saved body",
      cta: "DM NOW",
      scenes: [],
      createdBy: owner.id,
    },
  });

  await page.context().addCookies([
    {
      name: "mos_session",
      value: owner.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  const seenReqIds: string[] = [];
  const draftMarker = "PRIVATE_CTX_DRAFT_MARKER_9123";
  await page.route(
    `**/api/workspaces/${org.id}/localization/**`,
    async (route) => {
      const reqId = route.request().headers()["x-localization-request-id"];
      if (reqId) seenReqIds.push(reqId);
      expect(route.request().url()).not.toContain(draftMarker);
      expect(reqId ?? "").not.toContain(draftMarker);
      await route.continue();
    },
  );

  const panel = await openSettings(page);
  await expect(panel.getByText("Ctx Saved Draft")).toBeVisible();
  // Opaque correlation ID must be sent on localization requests
  expect(seenReqIds.length).toBeGreaterThan(0);
  for (const id of seenReqIds) {
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  }

  // User types draft copy; verify no raw text leaks to browser storage or URL
  await panel
    .getByLabel("Draft title", { exact: true })
    .fill(`Local Title ${draftMarker}`);
  await panel.getByLabel("Hook line", { exact: true }).fill("Only $20 today");
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
        url: location.href,
      }),
    ),
  ).not.toContain(draftMarker);

  // Second-tab saved settings update (revision 0 -> 1): check rejects mismatched revision safely until audit refresh
  const tab2Patch = await owner.call(`/workspaces/${org.id}`, "PATCH", {
    name: "Loc Ctx UI Org Tab2",
    timezone: "Europe/London",
    expectedRevision: 0,
  });
  expect(tab2Patch.status).toBe(200);
  expect(tab2Patch.body.settingsRevision).toBe(1);

  await panel
    .getByRole("button", { name: "Analyze localization fit", exact: true })
    .click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Workspace settings changed. Refresh the localization audit before checking or exporting.",
  );
  // Draft preserved across revision mismatch notice
  await expect(panel.getByLabel("Draft title", { exact: true })).toHaveValue(
    `Local Title ${draftMarker}`,
  );

  // CSV export must NOT download when revision changed in Tab 2
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await panel.getByRole("button", { name: "Export localization CSV" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Workspace settings changed. Refresh the localization audit before checking or exporting.",
  );
  expect(downloads).toEqual([]);

  // Explicit Refresh adopts server revision 1 cleanly and notes form mismatch
  await panel
    .getByRole("button", { name: "Refresh localization audit", exact: true })
    .click();
  await expect(
    panel.getByText(/Audit reflects saved settings revision 1/i),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Analyze localization fit", exact: true })
    .click();
  await expect(panel.getByText(/Preview score:/)).toBeVisible();

  // Mid-comparison revision drift between side A and side B fails the drifted side honestly
  await panel
    .getByRole("checkbox", { name: /Compare with a second market/i })
    .check();
  await panel
    .getByLabel("Second market locale", { exact: true })
    .selectOption("US_EN");
  await page.route(
    `**/api/workspaces/${org.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as { targetLocale: string };
      if (body.targetLocale === "US_EN") {
        const res = await route.fetch();
        const json = await res.json();
        const headers = { ...res.headers() };
        delete headers["content-length"];
        headers["x-localization-settings-revision"] = "2";
        await route.fulfill({
          status: 200,
          headers,
          json: { ...json, settingsRevision: 2 },
        });
        return;
      }
      await route.continue();
    },
  );
  await panel
    .getByRole("button", { name: "Compare two markets", exact: true })
    .click();
  const cmp = panel.getByRole("region", { name: "Two-market copy comparison" });
  await expect(cmp.getByText(/Incomplete — 1 of 2/i)).toBeVisible();
  await expect(cmp.getByRole("alert")).toHaveText(
    "Workspace settings changed. Refresh the localization audit before checking or exporting.",
  );
  await page.unroute(`**/api/workspaces/${org.id}/localization/check`);

  // Same-org actor/role switch mid-session (cookie replaced with EDITOR user in same org) clears private state before keeping stale data
  await page.context().addCookies([
    {
      name: "mos_session",
      value: editor.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await panel.getByRole("button", { name: "Export localization CSV" }).click();
  await expect(
    panel.getByText(/session or workspace role changed/i),
  ).toBeVisible();
  await expect(panel.getByLabel("Draft title", { exact: true })).toHaveCount(0);
  expect(downloads).toEqual([]);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H3");
});
