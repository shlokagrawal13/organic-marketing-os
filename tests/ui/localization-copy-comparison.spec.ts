import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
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

async function openLocalizationPanel(page: Page): Promise<Locator> {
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

async function seedUser(page: Page, orgName: string, timezone: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone },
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
  return { org, user };
}

test("Batch E: platform selection, distinct opt-in comparison, single-check reuse, shared vs unique findings, Unicode/RTL, exports separation, and responsive/a11y", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, user } = await seedUser(
    page,
    "Loc Compare Alpha",
    "Asia/Kolkata",
  );

  await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Saved Workspace Draft Only",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      hook: "₹499 saved draft",
      body: "Saved copy for export check",
      cta: "Comment SAVE",
      scenes: [],
      createdBy: user.id,
    },
  });

  const sentBodies: Array<{ targetLocale: string; platform: string }> = [];
  await page.route(
    `**/api/workspaces/${org.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as {
        targetLocale: string;
        platform: string;
      };
      sentBodies.push({
        targetLocale: body.targetLocale,
        platform: body.platform,
      });
      await route.continue();
    },
  );

  const panel = await openLocalizationPanel(page);
  await expect(panel.getByText("Saved Workspace Draft Only")).toBeVisible();

  // Default platform is Instagram, with honest echoed-only disclosure
  const platformSelect = panel.getByLabel("Platform context", { exact: true });
  await expect(platformSelect).toHaveValue("Instagram");
  await expect(panel.getByText(/do not vary by platform/i)).toBeVisible();
  await expect(
    panel.getByText(/exports contain saved workspace drafts only/i),
  ).toBeVisible();

  // Change platform and enter Unicode/RTL/long Hindi & Japanese draft; NO requests on typing
  const privateMarker = "PRIVATE_UNSAVED_COMPARE_COPY_7391";
  const unicodeTitle = `عرض رمضان | दीवाली Launch 日本語プロモーション ${privateMarker}`;
  await platformSelect.selectOption("YouTube");
  await panel.getByLabel("Draft title", { exact: true }).fill(unicodeTitle);
  await panel
    .getByLabel("Hook line", { exact: true })
    .fill(
      "Only $49 and €20 at 8pm PST — लंबी हिंदी पंक्ति और 長い日本語テキスト",
    );
  await panel
    .getByLabel("Body / script excerpt", { exact: true })
    .fill("Enter your zip code today. مرحبا بكم في العرض");
  await panel.getByLabel("Call to action (CTA)", { exact: true }).fill("");
  expect(sentBodies).toEqual([]);

  // Single-market check still works unchanged and propagates chosen platform
  await panel
    .getByRole("button", { name: "Analyze localization fit", exact: true })
    .click();
  await expect(panel.getByText(/Preview score:/)).toBeVisible();
  expect(sentBodies).toEqual([
    { targetLocale: "IN_EN_HINGLISH", platform: "YouTube" },
  ]);

  // Opt-in comparison reuses the exact verified primary result -> only 1 request for the second locale
  await panel
    .getByRole("checkbox", { name: /Compare with a second market/i })
    .check();
  const secondLocale = panel.getByLabel("Second market locale", {
    exact: true,
  });
  // Primary locale (IN_EN_HINGLISH) must not be offered as second locale
  const secondOptionValues = await secondLocale
    .locator("option")
    .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
  expect(secondOptionValues).not.toContain("IN_EN_HINGLISH");
  await secondLocale.selectOption("JP_JA");

  await panel
    .getByRole("button", { name: "Compare two markets", exact: true })
    .click();
  const comparisonRegion = panel.getByRole("region", {
    name: "Two-market copy comparison",
  });
  await expect(
    comparisonRegion.getByText(/Platform context: YouTube/i),
  ).toBeVisible();
  expect(sentBodies).toEqual([
    { targetLocale: "IN_EN_HINGLISH", platform: "YouTube" },
    { targetLocale: "JP_JA", platform: "YouTube" },
  ]);

  // Both market labels visible, no winner wording, shared vs market-specific shown
  await expect(
    comparisonRegion.getByRole("article", {
      name: "India (English / Hinglish)",
    }),
  ).toBeVisible();
  await expect(
    comparisonRegion.getByRole("article", { name: "Japan (Japanese)" }),
  ).toBeVisible();
  await expect(
    comparisonRegion.getByText(/Reused verified single-market check/i),
  ).toBeVisible();
  const cmpText = await comparisonRegion.innerText();
  expect(cmpText.toLowerCase()).not.toContain("winning");
  expect(cmpText.toLowerCase()).not.toContain("winner");
  await expect(
    comparisonRegion.getByRole("heading", { name: /Shared findings/i }),
  ).toBeVisible();
  await expect(
    comparisonRegion.getByRole("heading", { name: /Only in India/i }),
  ).toBeVisible();

  // Differences-only toggle hides exact shared recommendation list
  const diffOnlyToggle = comparisonRegion.getByRole("checkbox", {
    name: /Show differences only/i,
  });
  await diffOnlyToggle.check();
  await expect(
    comparisonRegion.getByRole("heading", { name: /Shared findings/i }),
  ).toHaveCount(0);
  await diffOnlyToggle.uncheck();

  // Exports remain unchanged and NEVER contain unsaved test copy
  const [csvDl] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export localization CSV" }).click(),
  ]);
  const csvContent = (await readFile((await csvDl.path())!)).toString("utf8");
  expect(csvContent).toContain("Saved Workspace Draft Only");
  expect(csvContent).not.toContain(privateMarker);

  const [jsonDl] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export localization JSON" }).click(),
  ]);
  const jsonContent = (await readFile((await jsonDl.path())!)).toString("utf8");
  expect(jsonContent).toContain("Saved Workspace Draft Only");
  expect(jsonContent).not.toContain(privateMarker);

  // Storage & URL contain no raw draft copy
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
        url: location.href,
      }),
    ),
  ).not.toContain(privateMarker);

  // 320px narrow layout, dark mode, forced-colors
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(comparisonRegion).toBeVisible();
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(comparisonRegion).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Unchecking comparison closes it cleanly
  await panel
    .getByRole("checkbox", { name: /Compare with a second market/i })
    .uncheck();
  await expect(comparisonRegion).toHaveCount(0);
});

test("Batch E: delayed reversed responses, duplicate-click suppression, one-sided failure with keyboard retry, malformed 200 rejection, workspace switch, and 403 access loss", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org: orgA, user } = await seedUser(
    page,
    "Loc Compare Race A",
    "Asia/Kolkata",
  );
  const orgB = await db.organization.create({
    data: { name: "Loc Compare Race B", timezone: "America/New_York" },
  });
  orgIds.push(orgB.id);
  await db.membership.create({
    data: { organizationId: orgB.id, userId: user.id, role: "OWNER" },
  });

  const panel = await openLocalizationPanel(page);
  await panel
    .getByLabel("Draft title", { exact: true })
    .fill("Race Check Copy");
  await panel
    .getByLabel("Hook line", { exact: true })
    .fill("Only $25 at 9am PST");
  await panel
    .getByRole("checkbox", { name: /Compare with a second market/i })
    .check();
  await panel
    .getByLabel("Second market locale", { exact: true })
    .selectOption("UK_EN");

  // Reversed delayed responses + double-click suppression: primary resolves AFTER secondary; only 2 requests sent
  const hits: Record<string, number> = {};
  let releasePrimary: (() => void) | null = null;
  let primaryHeld = false;
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as { targetLocale: string };
      hits[body.targetLocale] = (hits[body.targetLocale] ?? 0) + 1;
      if (
        body.targetLocale === "IN_EN_HINGLISH" &&
        hits[body.targetLocale] === 1
      ) {
        primaryHeld = true;
        await new Promise<void>((resolve) => {
          releasePrimary = resolve;
        });
      }
      await route.continue().catch(() => {});
    },
  );

  const compareBtn = panel.getByRole("button", {
    name: "Compare two markets",
    exact: true,
  });
  await compareBtn.evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await expect.poll(() => primaryHeld).toBe(true);
  const comparisonRegion = panel.getByRole("region", {
    name: "Two-market copy comparison",
  });
  await expect(
    comparisonRegion.getByText(/Incomplete — 1 of 2/i),
  ).toBeVisible();
  await expect(
    comparisonRegion.getByText(/Checking India \(English \/ Hinglish\)…/i),
  ).toBeVisible();
  await expect(
    comparisonRegion
      .getByRole("article", { name: "United Kingdom (English)" })
      .getByText(/%/),
  ).toBeVisible();
  if (releasePrimary) (releasePrimary as () => void)();
  await expect(
    comparisonRegion
      .getByRole("article", { name: "India (English / Hinglish)" })
      .getByText(/%/),
  ).toBeVisible();
  await expect(comparisonRegion.getByText(/Incomplete/i)).toHaveCount(0);
  expect(hits).toEqual({ IN_EN_HINGLISH: 1, UK_EN: 1 });
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/check`);

  // One-sided failure (503 on UK_EN) keeps IN_EN_HINGLISH, marks incomplete, retry sends ONLY UK_EN and restores focus
  const retryHits: Record<string, number> = {};
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as { targetLocale: string };
      retryHits[body.targetLocale] = (retryHits[body.targetLocale] ?? 0) + 1;
      if (body.targetLocale === "UK_EN" && retryHits.UK_EN === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "PRIVATE_CMP_ERR_8842 upstream detail" },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await panel.getByLabel("Hook line", { exact: true }).fill("Updated $30 PST");
  await compareBtn.click();
  await expect(
    comparisonRegion.getByText(/Incomplete — 1 of 2/i),
  ).toBeVisible();
  await expect(
    comparisonRegion
      .getByRole("article", { name: "India (English / Hinglish)" })
      .getByText(/%/),
  ).toBeVisible();
  const sideAlert = comparisonRegion.getByRole("alert");
  await expect(sideAlert).toHaveText(
    "Could not evaluate localization readiness.",
  );
  await expect(sideAlert.getByRole("button")).toHaveCount(0);
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    "PRIVATE_CMP_ERR_8842",
  );
  const retrySecond = comparisonRegion.getByRole("button", {
    name: /Retry United Kingdom/i,
  });
  await expect(retrySecond).toBeVisible();
  await retrySecond.focus();
  await page.keyboard.press("Enter");
  await expect(comparisonRegion.getByText(/Incomplete/i)).toHaveCount(0);
  expect(retryHits).toEqual({ IN_EN_HINGLISH: 1, UK_EN: 2 });
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    "BODY",
  );
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/check`);

  // Malformed 200 on second locale (wrong platform echoed) fails closed
  await page.route(
    `**/api/workspaces/${orgA.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as { targetLocale: string };
      if (body.targetLocale === "UK_EN") {
        const res = await route.fetch();
        const json = await res.json();
        await route.fulfill({
          json: {
            ...json,
            evaluation: { ...json.evaluation, platform: "LinkedIn" },
          },
        });
        return;
      }
      await route.continue();
    },
  );
  await panel.getByLabel("Hook line", { exact: true }).fill("Malformed $35");
  await compareBtn.click();
  await expect(comparisonRegion.getByRole("alert")).toHaveText(
    "Invalid localization check response.",
  );
  await expect(comparisonRegion.getByText(/Incomplete/i)).toBeVisible();
  await page.unroute(`**/api/workspaces/${orgA.id}/localization/check`);

  // Workspace switch clears drafts, platform, comparison toggle, and results
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgB.id);
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(panel.getByLabel("Draft title", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    panel.getByLabel("Platform context", { exact: true }),
  ).toHaveValue("Instagram");
  await expect(
    panel.getByRole("checkbox", { name: /Compare with a second market/i }),
  ).not.toBeChecked();
  await expect(comparisonRegion).toHaveCount(0);

  // 403 access loss on one comparison side aborts sibling and prevents late 200 from restoring data
  await panel
    .getByLabel("Draft title", { exact: true })
    .fill("Access Loss Copy");
  await panel
    .getByRole("checkbox", { name: /Compare with a second market/i })
    .check();
  await panel
    .getByLabel("Second market locale", { exact: true })
    .selectOption("IN_EN_HINGLISH");
  let releaseLateOk: (() => void) | null = null;
  await page.route(
    `**/api/workspaces/${orgB.id}/localization/check`,
    async (route) => {
      const body = route.request().postDataJSON() as { targetLocale: string };
      if (body.targetLocale === "IN_EN_HINGLISH") {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
        return;
      }
      await new Promise<void>((resolve) => {
        releaseLateOk = resolve;
      });
      await route.continue().catch(() => {});
    },
  );
  await panel
    .getByRole("button", { name: "Compare two markets", exact: true })
    .click();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  if (releaseLateOk) (releaseLateOk as () => void)();
  await expect(panel.getByLabel("Draft title", { exact: true })).toHaveCount(0);
  await expect(comparisonRegion).toHaveCount(0);
});
