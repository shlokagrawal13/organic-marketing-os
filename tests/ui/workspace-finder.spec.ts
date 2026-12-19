import { test, expect, type Page } from "@playwright/test";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function signInSession(page: Page, cookieHeader: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookieHeader.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

async function measureContrastFailures(page: Page, selectors: string[]) {
  return page.evaluate((targetSelectors) => {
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
    function lum([r, g, b]: [number, number, number, number]) {
      const ch = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    }
    function bgOf(el: Element): [number, number, number, number] {
      const layers: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) layers.unshift(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of layers) out = composite(layer, out);
      return out;
    }

    const failures: Array<{ selector: string; ratio: number; text: string }> =
      [];
    for (const sel of targetSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = bgOf(el);
        const l1 = lum(fg[3] < 1 ? composite(fg, bg) : fg);
        const l2 = lum(bg);
        const ratio = Number(
          ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
        );
        if (ratio < 4.5) {
          failures.push({
            selector: sel,
            ratio,
            text: (el.textContent || "").trim().slice(0, 60),
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("SEARCH-01F: filters authorized workspaces with Unicode/trim/overrides/duplicates, keeps active selection stable, never leaks foreign orgs or persists query, and passes 320px/zoom/contrast", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Aurora Original", timezone: "Asia/Kolkata" },
  });
  const orgB = await db.organization.create({
    data: { name: "Café नमस्ते", timezone: "Asia/Kolkata" },
  });
  const orgDup1 = await db.organization.create({
    data: { name: "Shared Studio", timezone: "Asia/Kolkata" },
  });
  const orgDup2 = await db.organization.create({
    data: { name: "Shared Studio", timezone: "UTC" },
  });
  const foreignOrg = await db.organization.create({
    data: { name: "Forbidden Vault", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id, orgDup1.id, orgDup2.id, foreignOrg.id);

  const primary = await actor(orgA.id, "OWNER");
  const foreignUser = await actor(foreignOrg.id, "OWNER");
  users.push(primary.id, foreignUser.id);

  await db.membership.createMany({
    data: [
      { userId: primary.id, organizationId: orgB.id, role: "EDITOR" },
      { userId: primary.id, organizationId: orgDup1.id, role: "OWNER" },
      { userId: primary.id, organizationId: orgDup2.id, role: "ANALYST" },
    ],
  });

  await signInSession(page, primary.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  const finder = page.getByLabel("Find my workspaces", { exact: true });
  await expect(select).toHaveValue(orgA.id);
  await expect(select).toHaveAttribute(
    "aria-describedby",
    "workspace-role-hint",
  );

  // Foreign workspace never appears; duplicate names disambiguate without UUIDs
  const optionTexts = await select.locator("option").allTextContents();
  expect(optionTexts.some((t) => t.includes("Forbidden Vault"))).toBe(false);
  expect(optionTexts).toContain("Shared Studio (owner)");
  expect(optionTexts).toContain("Shared Studio (analyst)");
  for (const label of optionTexts) {
    expect(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(
        label,
      ),
    ).toBe(false);
  }

  // Case-insensitive Unicode + trimmed filter never auto-switches & keeps active selected
  await finder.fill("  café   नमस्ते ");
  await expect(select).toHaveValue(orgA.id);
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "1 of 4 workspaces shown",
  );
  await expect(
    select.locator('optgroup[label="Current workspace (outside filter)"]'),
  ).toHaveCount(1);
  await expect(
    select.locator('optgroup[label="Matching workspaces"] option'),
  ).toHaveText(["Café नमस्ते"]);

  // Zero persistence in storage or URL
  expect(page.url().includes("caf")).toBe(false);
  const storageKeys = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect(
    storageKeys.local.some((k) => k.toLowerCase().includes("finder")),
  ).toBe(false);
  expect(
    storageKeys.session.some((k) => k.toLowerCase().includes("finder")),
  ).toBe(false);

  // No-match state keeps active workspace selected & clear restores focus
  await finder.fill("Forbidden Vault");
  await expect(select).toHaveValue(orgA.id);
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "No matching workspaces. Active workspace kept.",
  );
  expect(await select.locator("option").count()).toBe(1);

  // Check sidebar contrast before clearing while status & Clear button are visible
  const contrastFailures = await measureContrastFailures(page, [
    'label[for="workspace-finder-input"]',
    "#workspace-finder-input",
    'button[aria-label="Clear workspace filter"]',
    "#workspace-finder-status",
    ".workspace-switch small",
  ]);
  expect(contrastFailures).toEqual([]);

  // Clear button resets filter and restores focus
  await page.getByRole("button", { name: "Clear workspace filter" }).click();
  await expect(finder).toHaveValue("");
  await expect(finder).toBeFocused();
  await expect(select.locator("option")).toHaveCount(4);

  // Escape clears non-empty filter
  await finder.fill("Shared");
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "2 of 4 workspaces shown",
  );
  await finder.press("Escape");
  await expect(finder).toHaveValue("");

  // Rename active workspace via Settings -> finder matches new override name, not old name
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const detailsRegion = page.getByRole("region", { name: "Workspace details" });
  const nameInput = detailsRegion.getByLabel("Name", { exact: true });
  await expect(nameInput).toHaveValue("Aurora Original");
  await nameInput.fill("Solaris Renamed");
  await detailsRegion
    .getByRole("button", { name: "Save workspace", exact: true })
    .click();
  await expect(page.getByText("Workspace settings saved.")).toBeVisible();

  await finder.fill("solaris");
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "1 of 4 workspaces shown",
  );
  await finder.fill("Aurora Original");
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "No matching workspaces. Active workspace kept.",
  );
  await finder.press("Escape");

  // 320px mobile drawer reflow, Escape clears filter before closing drawer, 200% zoom, forced-colors
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(finder).toBeVisible();
  await finder.fill("Shared");
  await finder.press("Escape");
  await expect(finder).toHaveValue("");
  await expect(finder).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(finder).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await finder.press("Escape");
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeFocused();

  // 200% zoom equivalent viewport (640px CSS width)
  await page.setViewportSize({ width: 640, height: 720 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
});

test("SEARCH-01G/H: safe switching preserves dirty cancel, verifies membership before activation, isolates workspace data, handles delayed replies, errors, and logout/account switch", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Alpha Tenant", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Beta Tenant", timezone: "UTC" },
  });
  const orgC = await db.organization.create({
    data: { name: "Gamma Revoked", timezone: "UTC" },
  });
  const otherOnlyOrg = await db.organization.create({
    data: { name: "Second Account Org", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id, orgC.id, otherOnlyOrg.id);

  const user1 = await actor(orgA.id, "OWNER");
  const user2 = await actor(otherOnlyOrg.id, "OWNER");
  users.push(user1.id, user2.id);

  await db.membership.createMany({
    data: [
      { userId: user1.id, organizationId: orgB.id, role: "OWNER" },
      { userId: user1.id, organizationId: orgC.id, role: "OWNER" },
    ],
  });
  await db.brandBrain.createMany({
    data: [
      {
        organizationId: orgA.id,
        profile: { goals: "Alpha exclusive mission" },
        creativeDna: {},
      },
      {
        organizationId: orgB.id,
        profile: { goals: "Beta exclusive mission" },
        creativeDna: {},
      },
      {
        organizationId: orgC.id,
        profile: { goals: "Gamma forbidden secret" },
        creativeDna: {},
      },
    ],
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  const finder = page.getByLabel("Find my workspaces", { exact: true });
  await expect(page.getByText("Alpha exclusive mission")).toBeVisible();

  // Dirty edit + cancel confirmation blocks switch with zero target API requests
  let orgBChecks = 0;
  page.on("request", (req) => {
    if (req.url().includes(`/workspaces/${orgB.id}`)) orgBChecks += 1;
  });

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  const goalsInput = page.locator(
    'input[name="goals"], textarea[name="goals"]',
  );
  await goalsInput.fill("Unsaved Alpha edit");
  await finder.fill("Beta");

  page.once("dialog", (dialog) => dialog.dismiss());
  await select.selectOption(orgB.id);
  await expect(select).toHaveValue(orgA.id);
  await expect(goalsInput).toHaveValue("Unsaved Alpha edit");
  await expect(finder).toHaveValue("Beta");
  expect(orgBChecks).toBe(0);

  // Revoke orgC in DB while tab is open; selecting orgC fails closed with zero secret data
  await db.membership.delete({
    where: {
      userId_organizationId: { userId: user1.id, organizationId: orgC.id },
    },
  });
  await finder.fill("Gamma");
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgC.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "You no longer have access to that workspace.",
  );
  await expect(select).toHaveValue(orgA.id);
  await expect(finder).toHaveValue("");
  expect(
    (await page.locator("#main").innerText()).includes(
      "Gamma forbidden secret",
    ),
  ).toBe(false);
  await expect.poll(() => select.locator("option").count()).toBe(2);
  await expect(select).toBeFocused();
  // Wait for Brand Brain autosave so subsequent non-dirty switch tests proceed without a confirm prompt
  await expect(page.getByText("All brand changes saved.")).toBeVisible();

  // Transient 503 during verification keeps current workspace intact and Dismiss focuses select
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Unavailable" }),
      });
    } else {
      await route.continue();
    }
  });
  await finder.fill("Beta");
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "Your current workspace is unchanged.",
  );
  await expect(select).toHaveValue(orgA.id);
  await page
    .locator("#workspace-switch-error")
    .getByRole("button", { name: "Dismiss" })
    .click();
  await expect(select).toBeFocused();
  await page.unroute(`**/workspaces/${orgB.id}`);

  // Delayed verification shows status and prevents stale orgA data after switching to orgB
  let releaseBeta!: () => void;
  const betaGate = new Promise<void>((resolve) => {
    releaseBeta = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await betaGate;
      await route.continue();
    } else {
      await route.continue();
    }
  });
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "Checking workspace access…",
  );
  await expect(select).toBeDisabled();
  releaseBeta();
  await expect(select).toHaveValue(orgB.id);
  await expect(finder).toHaveValue("");
  await expect(page.getByText("Beta exclusive mission")).toBeVisible();
  expect(
    (await page.locator("#main").innerText()).includes(
      "Alpha exclusive mission",
    ),
  ).toBe(false);
  expect(
    (await page.locator("#main").innerText()).includes("Unsaved Alpha edit"),
  ).toBe(false);
  await page.unroute(`**/workspaces/${orgB.id}`);

  // Logout + sign in as second user clears filter and isolates workspaces
  await finder.fill("Beta");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();

  // Check user2 can sign in without leaking user1 workspaces or finder text
  await signInSession(page, user2.headers.cookie);
  await page.goto("/");
  await expect(
    page.getByRole("combobox", { name: "Active workspace", exact: true }),
  ).toHaveValue(otherOnlyOrg.id);
  expect(
    (await page.locator("#workspace-sidebar").innerText()).includes(
      "Beta Tenant",
    ),
  ).toBe(false);
});

test("SEARCH-01G regression 1: removing active workspace A on refresh finishes loading B without reload and ignores delayed A response", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Removed Org A", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Surviving Org B", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user1 = await actor(orgA.id, "OWNER");
  users.push(user1.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgB.id, role: "CLIENT" },
  });
  await db.brandBrain.createMany({
    data: [
      {
        organizationId: orgA.id,
        profile: { goals: "Org A stale mission" },
        creativeDna: {},
      },
      {
        organizationId: orgB.id,
        profile: { goals: "Org B verified mission" },
        creativeDna: {},
      },
    ],
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await expect(page.getByText("Org A stale mission")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toBeVisible();

  let releaseOrgABrand!: () => void;
  const orgABrandHeld = new Promise<void>((resolve) => {
    releaseOrgABrand = resolve;
  });
  await page.route(`**/workspaces/${orgA.id}/brand`, async (route) => {
    await orgABrandHeld;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        brain: {
          revision: 1,
          profile: { goals: "Org A delayed stale leak" },
          creativeDna: {},
        },
        progress: { percent: 99, steps: [] },
      }),
    });
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/organizations", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const resp = await route.fetch();
    const list = (await resp.json()) as Array<{ organizationId: string }>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(list.filter((m) => m.organizationId === orgB.id)),
    });
  });

  await select.selectOption(orgB.id);
  await expect(page.getByText("Org B verified mission")).toBeVisible({
    timeout: 8000,
  });
  await expect(select).toHaveValue(orgB.id);
  await expect(page.locator("#workspace-role-hint")).toContainText(
    "client workspace",
  );
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toHaveCount(0);
  releaseOrgABrand();
  await page.waitForTimeout(200);
  const mainText = await page.locator("#main").innerText();
  expect(mainText.includes("Org A stale mission")).toBe(false);
  expect(mainText.includes("Org A delayed stale leak")).toBe(false);
  expect(mainText.includes("Loading workspace…")).toBe(false);
});

test("SEARCH-01G regression 2: account switch sharing the same workspace ID via refresh finishes loading without stale user data", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await resetFixtureRateBudget();

  const sharedOrg = await db.organization.create({
    data: { name: "Shared Workspace", timezone: "UTC" },
  });
  const triggerOrg = await db.organization.create({
    data: { name: "Trigger Workspace", timezone: "UTC" },
  });
  orgs.push(sharedOrg.id, triggerOrg.id);

  const user1 = await actor(sharedOrg.id, "OWNER");
  const user2 = await actor(sharedOrg.id, "CLIENT");
  users.push(user1.id, user2.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: triggerOrg.id, role: "OWNER" },
  });
  await db.brandBrain.create({
    data: {
      organizationId: sharedOrg.id,
      profile: { goals: "Shared workspace mission" },
      creativeDna: {},
    },
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByText("Shared workspace mission")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toBeVisible();

  await page.getByLabel("Find my workspaces", { exact: true }).fill("Trigger");
  await page.route(`**/workspaces/${triggerOrg.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Session changed" } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/auth/me", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: {
          id: user2.id,
          name: "Switched Account",
          email: "switched@example.test",
          verifiedAt: new Date().toISOString(),
        },
      }),
    });
  });
  await page.route("**/organizations", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          organizationId: sharedOrg.id,
          role: "CLIENT",
          organization: {
            id: sharedOrg.id,
            name: "Shared Workspace",
            timezone: "UTC",
          },
        },
      ]),
    });
  });

  await signInSession(page, user2.headers.cookie);
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(triggerOrg.id);
  await expect(page.getByText("Switched Account")).toBeVisible({
    timeout: 8000,
  });
  await expect(page.getByText("Shared workspace mission")).toBeVisible({
    timeout: 8000,
  });
  await expect(page.locator("#workspace-role-hint")).toContainText(
    "client workspace",
  );
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toHaveCount(0);
});

test("SEARCH-01G regression 3: unrelated membership refresh preserves draft and zero memberships shows setup safely", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Primary Draft Org", timezone: "UTC" },
  });
  const orgC = await db.organization.create({
    data: { name: "Removed Other Org", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgC.id);

  const user1 = await actor(orgA.id, "OWNER");
  users.push(user1.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgC.id, role: "OWNER" },
  });
  await db.brandBrain.create({
    data: {
      organizationId: orgA.id,
      profile: { goals: "Primary org mission" },
      creativeDna: {},
    },
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByText("Primary org mission")).toBeVisible();

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const researchTitle = page
    .getByRole("region", { name: "Research detail" })
    .getByLabel("Research title");
  await researchTitle.fill("Keep my research draft");

  await page.route(`**/workspaces/${orgC.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/organizations", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const resp = await route.fetch();
    const list = (await resp.json()) as Array<{ organizationId: string }>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(list.filter((m) => m.organizationId !== orgC.id)),
    });
  });

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgC.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "Your workspace list has been refreshed.",
  );
  await expect(select).toHaveValue(orgA.id);
  await expect(researchTitle).toHaveValue("Keep my research draft");

  await page.unroute("**/organizations");
  await page.goto("/");
  await expect(page.getByText("Primary org mission")).toBeVisible();
  await page.route("**/organizations", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    });
  });
  await select.selectOption(orgC.id);
  await expect(
    page.getByRole("heading", { name: "Give your brand a home.", exact: true }),
  ).toBeVisible({ timeout: 8000 });
  expect(
    (await page.locator("body").innerText()).includes("Primary org mission"),
  ).toBe(false);
});

test("SEARCH-01G regression 4: delayed check protects post-confirm edits, timeout keeps workspace, and failed refresh reports truthfully", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Edit Guard Org A", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Edit Guard Org B", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user1 = await actor(orgA.id, "OWNER");
  users.push(user1.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgB.id, role: "OWNER" },
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const researchTitle = page
    .getByRole("region", { name: "Research detail" })
    .getByLabel("Research title");
  await researchTitle.fill("Initial draft");

  let releaseTarget!: () => void;
  const targetHeld = new Promise<void>((resolve) => {
    releaseTarget = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await targetHeld;
      await route.continue();
    } else {
      await route.continue();
    }
  });
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "Checking workspace access…",
  );
  await researchTitle.fill("Post-confirm edit");
  let postConfirmDialogSeen = false;
  page.once("dialog", (dialog) => {
    postConfirmDialogSeen = true;
    void dialog.dismiss();
  });
  releaseTarget();
  await expect.poll(() => postConfirmDialogSeen, { timeout: 5000 }).toBe(true);
  await expect(select).toHaveValue(orgA.id);
  await expect(researchTitle).toHaveValue("Post-confirm edit");
  await page.unroute(`**/workspaces/${orgB.id}`);

  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.abort("timedout");
    } else {
      await route.continue();
    }
  });
  await select.focus();
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "Your current workspace is unchanged.",
  );
  await expect(select).toHaveValue(orgA.id);
  await expect(select).toBeFocused();
  await page.unroute(`**/workspaces/${orgB.id}`);

  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/organizations", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Directory unavailable" } }),
      });
    } else {
      await route.continue();
    }
  });
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "could not be refreshed",
  );
  await expect(page.locator("#workspace-switch-error")).not.toContainText(
    "has been refreshed",
  );
});
