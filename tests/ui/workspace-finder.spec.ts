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
  // Focus the finder as soon as the drawer opens, before the next paint.
  // A deferred default focus must not take the user's selection away.
  const openDrawer = page.getByRole("button", { name: "Open navigation" });
  await openDrawer.evaluate((trigger) => {
    const observer = new MutationObserver(() => {
      if (trigger.getAttribute("aria-expanded") !== "true") return;
      observer.disconnect();
      document.getElementById("workspace-finder-input")?.focus();
    });
    observer.observe(trigger, { attributeFilter: ["aria-expanded"] });
  });
  await openDrawer.click();
  await expect(finder).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await expect(finder).toBeFocused();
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
  const waitForDirtyGuard = () =>
    expect
      .poll(() =>
        page.evaluate(
          () =>
            !window.dispatchEvent(
              new Event("beforeunload", { cancelable: true }),
            ),
        ),
      )
      .toBe(true);
  await researchTitle.fill("Initial draft");
  await waitForDirtyGuard();

  let releaseTarget!: () => void;
  let targetArrived!: () => void;
  const targetHeld = new Promise<void>((resolve) => {
    releaseTarget = resolve;
  });
  const targetGate = new Promise<void>((resolve) => {
    targetArrived = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      targetArrived();
      await targetHeld;
      await route.continue();
    } else {
      await route.continue();
    }
  });
  let confirm1 = 0;
  page.once("dialog", (dialog) => {
    confirm1 += 1;
    return dialog.accept();
  });
  await select.selectOption(orgB.id);
  await targetGate;
  expect(confirm1).toBe(1);
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "Checking workspace access…",
  );
  // Old editing surface is inert while verification is pending so edits cannot slip in silently.
  await expect(page.locator("#main")).toHaveAttribute("inert", "");
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "true");
  expect(
    await researchTitle.evaluate((el) => el.closest("[inert]") !== null),
  ).toBe(true);
  await page.keyboard.type("Blocked edit");
  await expect(researchTitle).toHaveValue("Initial draft");
  releaseTarget();
  await expect(select).toHaveValue(orgB.id);
  await page.unroute(`**/workspaces/${orgB.id}`);

  // Return to Alpha Research with a draft for timeout and failed-refresh checks.
  await select.selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  await researchTitle.fill("Timeout draft");
  await waitForDirtyGuard();

  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.abort("timedout");
    } else {
      await route.continue();
    }
  });
  await select.focus();
  let confirm2 = 0;
  page.once("dialog", (dialog) => {
    confirm2 += 1;
    return dialog.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirm2).toBe(1);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "Your current workspace is unchanged.",
  );
  await expect(select).toHaveValue(orgA.id);
  await expect(researchTitle).toHaveValue("Timeout draft");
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
  let confirm3 = 0;
  page.once("dialog", (dialog) => {
    confirm3 += 1;
    return dialog.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirm3).toBe(1);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "could not be refreshed",
  );
  await expect(page.locator("#workspace-switch-error")).not.toContainText(
    "has been refreshed",
  );
});

test("SEARCH-01G pending-switch review: Brand Brain surface locks during verification, pending save blocks switch, failed check keeps draft and retry succeeds", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Alpha Brand Switch", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Beta Brand Switch", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user1 = await actor(orgA.id, "OWNER");
  users.push(user1.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgB.id, role: "OWNER" },
  });
  await db.brandBrain.createMany({
    data: [
      {
        organizationId: orgA.id,
        revision: 1,
        profile: { name: "Alpha Saved Brand", goals: "Alpha saved mission" },
        creativeDna: {},
      },
      {
        organizationId: orgB.id,
        revision: 1,
        profile: { name: "Beta Saved Brand", goals: "Beta saved mission" },
        creativeDna: {},
      },
    ],
  });

  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  const brandName = page.getByRole("textbox", {
    name: "Brand name",
    exact: true,
  });
  const saveBrand = page.getByRole("button", {
    name: "Save brand",
    exact: true,
  });
  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await expect(brandName).toHaveValue("Alpha Saved Brand");

  // Track writes to Alpha and Beta so nothing saves into Beta or silently on Alpha during verification.
  const brandWrites: Array<{ orgId: string; name: string }> = [];
  page.on("request", (req) => {
    if (req.method() !== "PUT") return;
    if (req.url().includes(`/workspaces/${orgA.id}/brand`)) {
      brandWrites.push({
        orgId: orgA.id,
        name: String(req.postDataJSON()?.profile?.name ?? ""),
      });
    }
    if (req.url().includes(`/workspaces/${orgB.id}/brand`)) {
      brandWrites.push({
        orgId: orgB.id,
        name: String(req.postDataJSON()?.profile?.name ?? ""),
      });
    }
  });

  // 1) Clean editable Alpha -> switch to Beta -> hold verification GET.
  let releaseVerify!: () => void;
  let verifyStarted!: () => void;
  const verifyGate = new Promise<void>((resolve) => {
    releaseVerify = resolve;
  });
  const verifyArrived = new Promise<void>((resolve) => {
    verifyStarted = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      verifyStarted();
      await verifyGate;
      await route.continue();
    } else {
      await route.continue();
    }
  });

  await select.selectOption(orgB.id);
  await verifyArrived;
  const status = page.locator("#workspace-finder-status");
  await expect(status).toContainText("Checking workspace access…");
  await expect(select).toHaveAttribute(
    "aria-describedby",
    /workspace-finder-status/,
  );

  // Old editing surface MUST be locked while verification is pending (preventing edits and writes).
  await expect(page.locator("#main")).toHaveAttribute("inert", "");
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "true");
  expect(await status.evaluate((el) => el.closest("[inert]") === null)).toBe(
    true,
  );
  await expect(brandName).toBeDisabled();
  await expect(saveBrand).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeDisabled();
  await page.keyboard.type("Blocked pending edit");
  await expect(brandName).toHaveValue("Alpha Saved Brand");

  releaseVerify();
  await expect(select).toHaveValue(orgB.id);
  await expect(page.getByText("Beta saved mission")).toBeVisible();
  expect(brandWrites).toEqual([]);
  await page.unroute(`**/workspaces/${orgB.id}`);

  // Switch back to Alpha Brand Brain for remaining checks.
  await select.selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  await expect(brandName).toHaveValue("Alpha Saved Brand");

  // 2) Failed verification (503) keeps Alpha draft intact, restores focus, and retry succeeds.
  await brandName.fill("Alpha Draft Preserved");
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Temporary outage" } }),
      });
    } else {
      await route.continue();
    }
  });
  await select.focus();
  page.once("dialog", (dialog) => dialog.dismiss());
  await select.selectOption(orgB.id);
  await expect(select).toHaveValue(orgA.id);
  await expect(brandName).toHaveValue("Alpha Draft Preserved");

  await select.focus();
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgB.id);
  await expect(page.locator("#workspace-switch-error")).toContainText(
    "Your current workspace is unchanged.",
  );
  await expect(select).toHaveValue(orgA.id);
  await expect(brandName).toHaveValue("Alpha Draft Preserved");
  await expect(select).toBeFocused();
  await page.unroute(`**/workspaces/${orgB.id}`);

  // Retry succeeds cleanly and does not write Alpha's discarded draft into Beta.
  page.once("dialog", (dialog) => dialog.accept());
  await select.selectOption(orgB.id);
  await expect(select).toHaveValue(orgB.id);
  await expect(page.getByText("Beta saved mission")).toBeVisible();
  expect(
    brandWrites.some(
      (w) => w.orgId === orgB.id && w.name === "Alpha Draft Preserved",
    ),
  ).toBe(false);

  // 3) Already pending Brand Brain save blocks workspace switching until acknowledged.
  await select.selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  await expect(brandName).toHaveValue("Alpha Saved Brand");

  let releaseSave!: () => void;
  let saveStarted!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  const saveArrived = new Promise<void>((resolve) => {
    saveStarted = resolve;
  });
  await page.route(`**/workspaces/${orgA.id}/brand`, async (route) => {
    if (route.request().method() === "PUT") {
      saveStarted();
      const response = await route.fetch();
      await saveGate;
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });

  await brandName.fill("Alpha Saving Name");
  await saveBrand.click();
  await saveArrived;
  await expect(
    page.getByRole("region", { name: "Brand save status" }),
  ).toContainText("Saving brand knowledge…");
  await expect(select).toBeDisabled();
  // Switching between Brand Brain and Creative DNA remains allowed during Brand autosave/save.
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Creative DNA", exact: true }),
  ).toBeEnabled();

  releaseSave();
  await expect(
    page.getByRole("region", { name: "Brand save status" }),
  ).toContainText("All brand changes saved.");
  await expect(select).toBeEnabled();
  await page.unroute(`**/workspaces/${orgA.id}/brand`);

  const betaRow = await db.brandBrain.findUniqueOrThrow({
    where: { organizationId: orgB.id },
  });
  expect((betaRow.profile as { name?: string }).name).toBe("Beta Saved Brand");
  const alphaRow = await db.brandBrain.findUniqueOrThrow({
    where: { organizationId: orgA.id },
  });
  expect((alphaRow.profile as { name?: string }).name).toBe(
    "Alpha Saving Name",
  );
});

test("SEARCH-01G pending-switch review: delayed verification 401 logout and shared-org account switch never activate wrong workspace", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Delayed Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Delayed Shared Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user1 = await actor(orgA.id, "OWNER");
  const user2 = await actor(orgB.id, "CLIENT");
  users.push(user1.id, user2.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgB.id, role: "OWNER" },
  });
  await db.brandBrain.createMany({
    data: [
      {
        organizationId: orgA.id,
        revision: 1,
        profile: { name: "Delayed Alpha Brand", goals: "Delayed Alpha secret" },
        creativeDna: {},
      },
      {
        organizationId: orgB.id,
        revision: 1,
        profile: { name: "Delayed Beta Brand", goals: "Delayed Beta mission" },
        creativeDna: {},
      },
    ],
  });

  // 1) Delayed verification returns 401 after session logout -> sign-in screen, no stale Alpha/Beta data.
  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByText("Delayed Alpha secret")).toBeVisible();

  let releaseVerify401!: () => void;
  let verify401Arrived!: () => void;
  const verify401Gate = new Promise<void>((resolve) => {
    releaseVerify401 = resolve;
  });
  const verify401Started = new Promise<void>((resolve) => {
    verify401Arrived = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      verify401Arrived();
      await verify401Gate;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Session expired" } }),
      });
    } else {
      await route.continue();
    }
  });

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await select.selectOption(orgB.id);
  await verify401Started;
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "Checking workspace access…",
  );
  await page.context().clearCookies();
  releaseVerify401();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const loggedOutText = await page.locator("body").innerText();
  expect(loggedOutText.includes("Delayed Alpha secret")).toBe(false);
  expect(loggedOutText.includes("Delayed Beta mission")).toBe(false);
  await page.unroute(`**/workspaces/${orgB.id}`);

  // 2) Delayed verification returns 401 after session switched to user2 (sharing orgB with CLIENT role).
  await signInSession(page, user1.headers.cookie);
  await page.goto("/");
  await expect(page.getByText("Delayed Alpha secret")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toBeVisible();

  let releaseVerifySwitch!: () => void;
  let verifySwitchArrived!: () => void;
  const verifySwitchGate = new Promise<void>((resolve) => {
    releaseVerifySwitch = resolve;
  });
  const verifySwitchStarted = new Promise<void>((resolve) => {
    verifySwitchArrived = resolve;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      verifySwitchArrived();
      await verifySwitchGate;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Session replaced" } }),
      });
    } else {
      await route.continue();
    }
  });

  await select.selectOption(orgB.id);
  await verifySwitchStarted;
  await signInSession(page, user2.headers.cookie);
  releaseVerifySwitch();

  await expect(page.locator("#workspace-role-hint")).toContainText(
    "client workspace",
  );
  await expect(page.getByText("Delayed Beta mission")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toHaveCount(0);
  const switchedText = await page.locator("#main").innerText();
  expect(switchedText.includes("Delayed Alpha secret")).toBe(false);
  await page.unroute(`**/workspaces/${orgB.id}`);
});

test("Task A: 401 refresh keeps workspace locked until /auth/me and /organizations resolve, handles 503 recovery, and drops stale older refresh", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Reval Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Reval Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user1 = await actor(orgA.id, "OWNER");
  const user2 = await actor(orgB.id, "CLIENT");
  users.push(user1.id, user2.id);
  await db.membership.create({
    data: { userId: user1.id, organizationId: orgB.id, role: "OWNER" },
  });
  await db.brandBrain.createMany({
    data: [
      {
        organizationId: orgA.id,
        revision: 1,
        profile: { name: "Reval Alpha Brand", goals: "Reval Alpha secret" },
        creativeDna: {},
      },
      {
        organizationId: orgB.id,
        revision: 1,
        profile: { name: "Reval Beta Brand", goals: "Reval Beta mission" },
        creativeDna: {},
      },
    ],
  });

  // 1) Gated /auth/me and /organizations after 401 must keep #main inert and select disabled until both finish.
  await signInSession(page, user1.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByText("Reval Alpha secret")).toBeVisible();

  let meStarted!: () => void;
  let releaseMe!: () => void;
  const meArrived = new Promise<void>((r) => {
    meStarted = r;
  });
  const meGate = new Promise<void>((r) => {
    releaseMe = r;
  });
  let orgsStarted!: () => void;
  let releaseOrgs!: () => void;
  const orgsArrived = new Promise<void>((r) => {
    orgsStarted = r;
  });
  const orgsGate = new Promise<void>((r) => {
    releaseOrgs = r;
  });
  let meCall = 0;

  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Session expired" } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/auth/me", async (route) => {
    meCall += 1;
    const n = meCall;
    if (n === 1) {
      meStarted();
      await meGate;
      // Replacement user2 shares orgB with lower role CLIENT.
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: user2.id,
            name: "Reval Replacement",
            email: "reval2@example.test",
            verifiedAt: new Date().toISOString(),
          },
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.route("**/organizations", async (route) => {
    orgsStarted();
    await orgsGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          organizationId: orgB.id,
          role: "CLIENT",
          organization: {
            id: orgB.id,
            name: "Reval Beta",
            timezone: "UTC",
          },
        },
      ]),
    });
  });

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await signInSession(page, user2.headers.cookie);
  await select.selectOption(orgB.id);
  await meArrived;

  // Still revalidating /auth/me -> workspace MUST remain locked and stale text absent.
  await expect(page.locator("#main")).toHaveAttribute("inert", "");
  await expect(page.locator("#workspace-finder-status")).toContainText(
    "Checking your session…",
  );
  await expect(select).toBeDisabled();
  expect(
    (await page.locator("#main").innerText()).includes("Reval Alpha secret"),
  ).toBe(false);

  releaseMe();
  await orgsArrived;
  // Still revalidating /organizations -> workspace MUST remain locked.
  await expect(page.locator("#main")).toHaveAttribute("inert", "");
  await expect(select).toBeDisabled();

  releaseOrgs();
  await expect(page.getByText("Reval Replacement")).toBeVisible();
  await expect(page.getByText("Reval Beta mission")).toBeVisible();
  await expect(page.locator("#workspace-role-hint")).toContainText(
    "client workspace",
  );
  await expect(
    page.getByRole("button", { name: "Credits & usage", exact: true }),
  ).toHaveCount(0);

  await page.unroute("**/auth/me");
  await page.unroute("**/organizations");
  await page.unroute(`**/workspaces/${orgB.id}`);

  // 2) Failed refresh (503 on /auth/me) shows Workspace unavailable + Try again recovers cleanly.
  await signInSession(page, user1.headers.cookie);
  await page.goto("/");
  await expect(page.getByText("Reval Alpha secret")).toBeVisible();
  let failMeOnce = true;
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Expired" } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/auth/me", async (route) => {
    if (failMeOnce) {
      failMeOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Auth outage" } }),
      });
      return;
    }
    await route.continue();
  });
  await select.selectOption(orgB.id);
  await expect(
    page.getByRole("heading", { name: "Workspace unavailable", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Auth outage")).toBeVisible();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText("Reval Alpha secret")).toBeVisible();
  await page.unroute("**/auth/me");
  await page.unroute(`**/workspaces/${orgB.id}`);

  // 3) 401 followed by gated /auth/me returning 401 (logout) keeps #main locked until Sign in renders.
  let logoutMeStarted!: () => void;
  let releaseLogoutMe!: () => void;
  const logoutMeArrived = new Promise<void>((r) => {
    logoutMeStarted = r;
  });
  const logoutMeGate = new Promise<void>((r) => {
    releaseLogoutMe = r;
  });
  await page.route(`**/workspaces/${orgB.id}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Expired" } }),
      });
    } else {
      await route.continue();
    }
  });
  await page.route("**/auth/me", async (route) => {
    logoutMeStarted();
    await logoutMeGate;
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Logged out" } }),
    });
  });
  await select.selectOption(orgB.id);
  await logoutMeArrived;
  await expect(page.locator("#main")).toHaveAttribute("inert", "");
  await expect(select).toBeDisabled();
  releaseLogoutMe();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  expect(
    (await page.locator("body").innerText()).includes("Reval Alpha secret"),
  ).toBe(false);
  await page.unroute("**/auth/me");
  await page.unroute(`**/workspaces/${orgB.id}`);
});

test("Task B: immediate edit then synchronous switch protects Research, Content, Growth, and YouTube Policy without waiting for beforeunload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Immediate Edit Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Immediate Edit Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });
  await db.brandBrain.create({
    data: {
      organizationId: orgB.id,
      revision: 1,
      profile: { name: "Beta Immediate", goals: "Beta Immediate target" },
      creativeDna: {},
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Clean Seeded Draft",
      body: "Original body",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
    },
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  let orgBRequests = 0;
  page.on("request", (req) => {
    if (req.url().includes(`/workspaces/${orgB.id}`)) orgBRequests += 1;
  });

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // Helper: type via native value setter + input event AND immediately change <select>
  // in the exact same JS turn (zero microtask/effect/rAF/sleep gap).
  async function typeAndSwitchSync(
    fieldLocator: ReturnType<Page["locator"]>,
    nextValue: string,
    dialogAction: "dismiss" | "accept",
    inputEventType: "input" | "change" = "input",
  ) {
    let dialogCount = 0;
    const onDialog = (d: {
      dismiss(): Promise<void>;
      accept(): Promise<void>;
    }) => {
      dialogCount += 1;
      return dialogAction === "dismiss" ? d.dismiss() : d.accept();
    };
    page.on("dialog", onDialog);
    try {
      await fieldLocator.evaluate(
        (field, { val, targetOrg, evType }) => {
          const combo = document.querySelector(
            'select[aria-describedby*="workspace-role-hint"]',
          ) as HTMLSelectElement | null;
          if (!combo) throw new Error("Missing Active workspace select");
          const proto =
            field instanceof HTMLTextAreaElement
              ? HTMLTextAreaElement.prototype
              : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
          setter.call(field, val);
          field.dispatchEvent(new Event(evType, { bubbles: true }));
          const selectSetter = Object.getOwnPropertyDescriptor(
            HTMLSelectElement.prototype,
            "value",
          )!.set!;
          selectSetter.call(combo, targetOrg);
          combo.dispatchEvent(new Event("change", { bubbles: true }));
        },
        { val: nextValue, targetOrg: orgB.id, evType: inputEventType },
      );
      await expect.poll(() => dialogCount, { timeout: 3000 }).toBe(1);
    } finally {
      page.off("dialog", onDialog);
    }
  }

  // 1) Research
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const researchTitle = page
    .getByRole("region", { name: "Research detail" })
    .getByLabel("Research title");
  await expect(researchTitle).toBeVisible();
  const beforeResearch = orgBRequests;
  await typeAndSwitchSync(researchTitle, "Sync Research Edit", "dismiss");
  await expect(select).toHaveValue(orgA.id);
  await expect(researchTitle).toHaveValue("Sync Research Edit");
  expect(orgBRequests).toBe(beforeResearch);

  let confirmResearch = 0;
  page.once("dialog", (d) => {
    confirmResearch += 1;
    return d.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirmResearch).toBe(1);
  await expect(page.getByText("Beta Immediate target")).toBeVisible();
  await select.selectOption(orgA.id);

  // 2) Content (clean seeded item -> sync edit -> sync switch)
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Clean Seeded Draft", { exact: true }).click();
  const contentTitle = page.getByLabel("Content title", { exact: true });
  await expect(contentTitle).toHaveValue("Clean Seeded Draft");
  const beforeContent = orgBRequests;
  await typeAndSwitchSync(contentTitle, "Sync Content Edit", "dismiss");
  await expect(select).toHaveValue(orgA.id);
  await expect(contentTitle).toHaveValue("Sync Content Edit");
  expect(orgBRequests).toBe(beforeContent);
  let confirmContent = 0;
  page.once("dialog", (d) => {
    confirmContent += 1;
    return d.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirmContent).toBe(1);
  await expect(page.getByText("Beta Immediate target")).toBeVisible();
  await select.selectOption(orgA.id);

  // 3) Growth
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Growth & experiments", exact: true })
    .click();
  await page
    .getByRole("button", { name: "New experiment", exact: true })
    .click();
  const growthTitle = page.getByPlaceholder(
    "e.g., Q4 YouTube Shorts 30s vs 45s pacing test",
  );
  await expect(growthTitle).toBeVisible();
  const gBefore = orgBRequests;
  await typeAndSwitchSync(growthTitle, "Sync Growth Edit", "dismiss");
  await expect(select).toHaveValue(orgA.id);
  await expect(growthTitle).toHaveValue("Sync Growth Edit");
  expect(orgBRequests).toBe(gBefore);
  let confirmGrowth = 0;
  page.once("dialog", (d) => {
    confirmGrowth += 1;
    return d.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirmGrowth).toBe(1);
  await expect(page.getByText("Beta Immediate target")).toBeVisible();
  await select.selectOption(orgA.id);

  // 4) YouTube Policy (under Connections)
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const ytRegion = page.getByRole("region", {
    name: "Workspace YouTube policy",
  });
  const titleLimit = ytRegion.getByLabel("Title length limit");
  await expect(titleLimit).toBeVisible();
  const ytBefore = orgBRequests;
  await typeAndSwitchSync(titleLimit, "55", "dismiss");
  await expect(select).toHaveValue(orgA.id);
  await expect(titleLimit).toHaveValue("55");
  expect(orgBRequests).toBe(ytBefore);
  let confirmYt = 0;
  page.once("dialog", (d) => {
    confirmYt += 1;
    return d.accept();
  });
  await select.selectOption(orgB.id);
  expect(confirmYt).toBe(1);
  await expect(page.getByText("Beta Immediate target")).toBeVisible();
});

test("Task C: in-flight writes across Research, Content, Calendar, Growth, and YouTube Policy block switching while read-only loads and nav stay usable", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Write Guard Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Write Guard Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });
  const seededContent = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Guard Content Item",
      body: "Original body",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      plannedAt: new Date("2026-12-20T10:00:00.000Z"),
    },
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // Helper to create a deterministic request gate.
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

  // 1) Read-only Research GET does NOT block workspace selector.
  await expect(select).toBeVisible();
  const researchLoadGate = makeGate();
  let rGetSeen = false;
  await page.route(
    `**/workspaces/${orgA.id}/research/explorer*`,
    async (route) => {
      if (!rGetSeen && route.request().method() === "GET") {
        rGetSeen = true;
        researchLoadGate.arrived();
        const resp = await route.fetch();
        await researchLoadGate.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          researchLoadGate.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await researchLoadGate.started;
  await expect(select).toBeEnabled();
  researchLoadGate.release();
  await researchLoadGate.completed;
  await page.unroute(`**/workspaces/${orgA.id}/research/explorer*`);

  // 2) Held Research POST write blocks switcher, ordinary nav stays enabled, 503 unlocks for retry, retry succeeds and unlocks.
  const researchPost1 = makeGate();
  const researchPost2 = makeGate();
  let rPostCount = 0;
  await page.route(`**/workspaces/${orgA.id}/research`, async (route) => {
    if (route.request().method() === "POST") {
      rPostCount += 1;
      if (rPostCount === 1) {
        researchPost1.arrived();
        await researchPost1.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Research write outage" },
            }),
          });
        } finally {
          researchPost1.finish();
        }
      } else {
        researchPost2.arrived();
        const resp = await route.fetch();
        await researchPost2.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          researchPost2.finish();
        }
      }
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const rDetail = page.getByRole("region", { name: "Research detail" });
  const rSourceAck = "I am authorized to record this information and source.";
  const observedLocal = await page.evaluate(() => {
    const d = new Date(Date.now() - 60000);
    d.setSeconds(0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  });
  await rDetail.getByLabel("Research title").fill("Guard Research Entry");
  await rDetail
    .getByLabel("Observation summary")
    .fill("Synthetic observation summary for write guard check.");
  await rDetail.getByLabel("Source URL").fill("https://public.org/research");
  await rDetail.getByLabel("Source label").fill("Synthetic source publication");
  await rDetail.getByLabel("Observed at (your local time)").fill(observedLocal);
  await rDetail.getByLabel("Market", { exact: true }).fill("Global");
  await rDetail.getByLabel("Language", { exact: true }).fill("English");
  await rDetail.getByRole("checkbox", { name: rSourceAck }).check();
  await rDetail
    .getByRole("button", { name: "Save research", exact: true })
    .click();
  await researchPost1.started;
  await expect(select).toBeDisabled();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Command center", exact: true }),
  ).toBeEnabled();
  researchPost1.release();
  await researchPost1.completed;
  await expect(page.getByText("Research write outage")).toBeVisible();
  await expect(select).toBeEnabled();

  await rDetail.getByRole("checkbox", { name: rSourceAck }).check();
  await rDetail
    .getByRole("button", { name: "Save research", exact: true })
    .click();
  await researchPost2.started;
  await expect(select).toBeDisabled();
  researchPost2.release();
  await researchPost2.completed;
  await expect(select).toBeEnabled();
  await expect(
    rDetail.getByRole("heading", { name: "Guard Research Entry", exact: true }),
  ).toBeVisible();
  await page.unroute(`**/workspaces/${orgA.id}/research`);

  // 3) Held Content PUT write blocks switcher, nav stays enabled, completes and unlocks.
  const contentSave = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/content/${seededContent.id}`,
    async (route) => {
      if (route.request().method() === "PUT") {
        contentSave.arrived();
        const resp = await route.fetch();
        await contentSave.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          contentSave.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Guard Content Item", { exact: true }).click();
  await page
    .getByLabel("Content title", { exact: true })
    .fill("Guard Content Updated");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await contentSave.started;
  await expect(select).toBeDisabled();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Calendar", exact: true }),
  ).toBeEnabled();
  contentSave.release();
  await contentSave.completed;
  await expect(select).toBeEnabled();
  await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    "Guard Content Updated",
  );
  await page.unroute(`**/workspaces/${orgA.id}/content/${seededContent.id}`);

  // 4) Held Calendar PATCH /plan mutation blocks switcher, nav stays enabled, unlocks on finish.
  const planSave = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/content/${seededContent.id}/plan`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        planSave.arrived();
        const resp = await route.fetch();
        await planSave.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          planSave.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  const readinessTable = page.getByRole("table", {
    name: "Calendar items readiness",
  });
  await readinessTable
    .getByRole("button", { name: "Plan or review Guard Content Updated" })
    .click();
  const planDrawer = page.getByRole("region", {
    name: "Planning and workflow controls for Guard Content Updated",
  });
  await expect(planDrawer).toBeVisible();
  await planDrawer
    .getByLabel("Planned date & time (UTC)")
    .fill("2026-12-21T11:30");
  await planDrawer
    .getByRole("button", { name: "Save plan", exact: true })
    .click();
  await planSave.started;
  await expect(select).toBeDisabled();
  planSave.release();
  await planSave.completed;
  await expect(select).toBeEnabled();
  await page.unroute(
    `**/workspaces/${orgA.id}/content/${seededContent.id}/plan`,
  );

  // 5) Held Growth POST write blocks switcher and unlocks on finish;
  //    unmounting GrowthObservationsPanel while POST /observations is held clears its write lock.
  const growthSave = makeGate();
  const detailReads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    const prefix = `/workspaces/${orgA.id}/growth/experiments/`;
    if (request.method() === "GET" && path.includes(prefix)) {
      const id = path.split(prefix)[1];
      if (id && !id.includes("/")) detailReads.push(id);
    }
  });
  await page.route(
    `**/workspaces/${orgA.id}/growth/experiments`,
    async (route) => {
      if (route.request().method() === "POST") {
        growthSave.arrived();
        const resp = await route.fetch();
        await growthSave.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          growthSave.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Growth & experiments", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create first experiment", exact: true })
    .click();
  await page.getByLabel("Experiment title").fill("Guard Experiment");
  await page
    .getByLabel("Hypothesis")
    .fill("If we tighten the opening hook then completion improves.");
  await page
    .getByLabel("Objective")
    .fill("Verify write guard behavior during experiment creation.");
  await page
    .getByRole("button", { name: "Create experiment", exact: true })
    .click();
  await growthSave.started;
  await expect(select).toBeDisabled();
  growthSave.release();
  await growthSave.completed;
  await expect(select).toBeEnabled();
  await expect(
    page.getByRole("status").filter({ hasText: "created in Draft" }),
  ).toBeVisible();
  await page.unroute(`**/workspaces/${orgA.id}/growth/experiments`);

  const activate = page.getByRole("button", {
    name: "Activate experiment",
    exact: true,
  });
  await expect(activate).toBeEnabled();
  expect(detailReads).toHaveLength(1);
  await activate.click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Updated experiment status to Active" }),
  ).toBeVisible();
  const obsGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/growth/experiments/*/observations`,
    async (route) => {
      if (route.request().method() === "POST") {
        obsGate.arrived();
        await obsGate.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Observation aborted" } }),
          });
        } finally {
          obsGate.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await page.getByLabel("Source identity / label").fill("Held obs write");
  await page.getByLabel("Numerator count (events / holds / clicks)").fill("10");
  await page
    .getByLabel("Denominator count (sample impressions / views)")
    .fill("50");
  await page
    .getByRole("button", { name: "Record observation", exact: true })
    .click();
  await obsGate.started;
  await expect(select).toBeDisabled();
  await page
    .getByRole("tab", { name: "Comparison dashboard", exact: true })
    .click();
  await expect(select).toBeEnabled();
  obsGate.release();
  await obsGate.completed;
  await page.unroute(
    `**/workspaces/${orgA.id}/growth/experiments/*/observations`,
  );

  // 6) Held YouTube Policy PUT write blocks switcher, fails 503 to unlock, then retry succeeds and unlocks.
  const ytPut1 = makeGate();
  const ytPut2 = makeGate();
  let ytPutCount = 0;
  await page.route(`**/workspaces/${orgA.id}/youtube-policy`, async (route) => {
    if (route.request().method() === "PUT") {
      ytPutCount += 1;
      if (ytPutCount === 1) {
        ytPut1.arrived();
        await ytPut1.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Policy write outage" } }),
          });
        } finally {
          ytPut1.finish();
        }
      } else {
        ytPut2.arrived();
        const resp = await route.fetch();
        await ytPut2.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          ytPut2.finish();
        }
      }
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const ytRegion = page.getByRole("region", {
    name: "Workspace YouTube policy",
  });
  const ytAck =
    "I reviewed these rules and understand existing upload reviews and scheduled posts may need review again.";
  await ytRegion
    .getByRole("spinbutton", { name: /Title length limit/ })
    .fill("60");
  await ytRegion.getByRole("checkbox", { name: ytAck }).check();
  await ytRegion
    .getByRole("button", { name: "Save upload rules", exact: true })
    .click();
  await ytPut1.started;
  await expect(select).toBeDisabled();
  ytPut1.release();
  await ytPut1.completed;
  await expect(ytRegion.getByText("Policy write outage")).toBeVisible();
  await expect(select).toBeEnabled();

  await ytRegion.getByRole("checkbox", { name: ytAck }).check();
  await ytRegion
    .getByRole("button", { name: "Save upload rules", exact: true })
    .click();
  await ytPut2.started;
  await expect(select).toBeDisabled();
  ytPut2.release();
  await ytPut2.completed;
  await expect(select).toBeEnabled();
  await page.unroute(`**/workspaces/${orgA.id}/youtube-policy`);
});
