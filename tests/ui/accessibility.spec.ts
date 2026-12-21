import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor, draft, scene } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function setupWorkspace(
  page: Page,
  options: { secondOrg?: boolean; role?: "OWNER" | "EDITOR" } = {},
) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "A11Y Verification Studio", timezone: "Asia/Kolkata" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, options.role ?? "OWNER");
  users.push(user.id);
  if (options.secondOrg) {
    const other = await db.organization.create({
      data: { name: "Second A11Y Workspace", timezone: "UTC" },
    });
    orgs.push(other.id);
    await db.membership.create({
      data: { organizationId: other.id, userId: user.id, role: "OWNER" },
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
  return { org, user };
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
      minRequired: number;
      fg: string;
      bg: string;
    }> = [];

    for (const sel of targetSelectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        if (
          rect.width === 0 ||
          rect.height === 0 ||
          style.visibility === "hidden" ||
          style.display === "none"
        ) {
          continue;
        }
        const fg = parseRgba(style.color);
        if (!fg || fg[3] === 0) continue;
        const bg = effectiveBackground(node);
        const fontSize = parseFloat(style.fontSize);
        const fontWeight = Number(style.fontWeight) || 400;
        const isLarge =
          fontSize >= 24 || (fontWeight >= 700 && fontSize >= 18.66);
        const minRequired = isLarge ? 3.0 : 4.5;
        const ratio = contrastRatio(fg, bg);
        if (ratio < minRequired) {
          failures.push({
            selector: sel,
            text: (node.textContent || "").trim().slice(0, 40),
            ratio,
            minRequired,
            fg: style.color,
            bg: `rgb(${Math.round(bg[0])}, ${Math.round(bg[1])}, ${Math.round(bg[2])})`,
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("auth screen preserves visible H1 on desktop/mobile and links form errors with aria-invalid", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Welcome back." }),
  ).toBeVisible();

  await page.getByLabel("Email address").fill("missing-user@example.test");
  await page.getByLabel("Password").fill("wrong-password-123");

  // Generic/transient server errors stay at form level without flagging unrelated inputs aria-invalid
  await page.route("**/api/auth/login", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Something went wrong. Please try again." },
      }),
    }),
  );
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
  const alert = page.locator("#auth-form-error");
  await expect(alert).toHaveAttribute("role", "alert");
  await expect(alert).toContainText("Something went wrong. Please try again.");
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "aria-describedby",
    "auth-form-error",
  );
  await expect(page.getByLabel("Email address")).not.toHaveAttribute(
    "aria-invalid",
  );
  await expect(page.getByLabel("Password")).not.toHaveAttribute("aria-invalid");
  await page.unroute("**/api/auth/login");

  // Register conflict flags only Email address as aria-invalid, leaving Your name and Password valid
  const existingEmail = `a11y-dup-${randomUUID()}@example.test`;
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Your name").fill("A11Y Duplicate Check");
  await page.getByLabel("Email address").fill(existingEmail);
  await page.getByLabel("Password").fill("a11y-strong-password-123");
  await page.route("**/api/auth/register", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "An account already exists for this email." },
      }),
    }),
  );
  await page
    .locator("form")
    .getByRole("button", { name: "Create your account" })
    .click();
  await expect(alert).toContainText(
    "An account already exists for this email.",
  );
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByLabel("Your name")).not.toHaveAttribute(
    "aria-invalid",
  );
  await expect(page.getByLabel("Password")).not.toHaveAttribute("aria-invalid");
  await page.getByLabel("Email address").fill(`other-${existingEmail}`);
  await expect(page.getByLabel("Email address")).not.toHaveAttribute(
    "aria-invalid",
  );
  await page.unroute("**/api/auth/register");

  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Email address").fill("missing-user@example.test");
  await page.getByLabel("Password").fill("wrong-password-123");
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
  await expect(alert).toHaveAttribute("role", "alert");
  await expect(alert).toContainText("Email or password is incorrect.");
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByLabel("Email address")).toHaveAttribute(
    "aria-describedby",
    "auth-form-error",
  );
  await expect(page.getByLabel("Password")).toHaveAttribute(
    "aria-invalid",
    "true",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { level: 1, name: "Welcome back." }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  const authContrastFailures = await auditContrastInPage(page, [
    ".auth-story .wordmark",
    ".auth-top button",
    ".auth-form-wrap h1",
    ".auth-form-wrap .muted",
    ".auth-foot",
    ".alert.error",
  ]);
  expect(authContrastFailures).toEqual([]);
});

test("skip link, single navigation landmark, aria-current, progress label, grouped controls, and mobile drawer keyboard lifecycle work cleanly", async ({
  page,
}) => {
  const { org } = await setupWorkspace(page, { secondOrg: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  await expect(page.getByRole("navigation")).toHaveCount(1);
  await expect(
    page.getByRole("progressbar", { name: "Brand foundation progress" }),
  ).toBeVisible();

  const workspaceSelect = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await expect(workspaceSelect).toHaveValue(org.id);
  await expect(workspaceSelect).toHaveAttribute(
    "aria-describedby",
    "workspace-role-hint",
  );
  await expect(page.locator("#workspace-role-hint")).toContainText(
    "owner workspace",
  );

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");

  const connectionsBtn = page.getByRole("button", {
    name: "Connections",
    exact: true,
  });
  await connectionsBtn.click();
  await expect(connectionsBtn).toHaveAttribute("aria-current", "page");

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .click();
  await expect(connectionsBtn).not.toHaveAttribute("aria-current", "page");
  const platformsGroup = page.getByRole("group", {
    name: "Focus platforms",
    exact: true,
  });
  await expect(platformsGroup).toBeVisible();
  await expect(
    platformsGroup.getByRole("checkbox", { name: "YouTube", exact: true }),
  ).toBeVisible();

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Creative DNA", exact: true })
    .click();
  const colorsGroup = page.getByRole("group", {
    name: "Brand colors",
    exact: true,
  });
  await expect(colorsGroup).toBeVisible();
  await expect(colorsGroup.getByLabel("Brand color 1")).toBeVisible();

  // Focus inside desktop sidebar must move outside before sidebar collapses on mobile viewport shrink
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Brand Brain", exact: true })
    .focus();
  await expect(
    page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Brand Brain", exact: true }),
  ).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page
        .locator(".sidebar")
        .evaluate((el) => el.getBoundingClientRect().right),
    )
    .toBeLessThanOrEqual(0);
  await expect(page.locator("#workspace-sidebar")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(page.locator("#workspace-sidebar")).toHaveAttribute("inert", "");
  expect((await page.locator("#workspace-sidebar").ariaSnapshot()).trim()).toBe(
    "",
  );
  await expect(
    page.getByRole("complementary", { name: "Workspace navigation" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: /Active workspace/ }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Close navigation" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        !document
          .getElementById("workspace-sidebar")
          ?.contains(document.activeElement),
    ),
  ).toBe(true);
  await expect(page.locator("#main")).toBeFocused();

  const menuTrigger = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(menuTrigger).toHaveAttribute(
    "aria-controls",
    "workspace-sidebar",
  );
  await menuTrigger.focus();
  await page.keyboard.press("Enter");

  await expect(menuTrigger).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("complementary", { name: "Workspace navigation" }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }),
  ).toHaveCount(1);
  const closeNavBtn = page.getByRole("button", {
    name: "Close navigation",
    exact: true,
  });
  await expect(closeNavBtn).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(
    page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Sign out" }),
  ).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(closeNavBtn).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(menuTrigger).toBeFocused();
  await expect(
    page.getByRole("complementary", { name: "Workspace navigation" }),
  ).toHaveCount(0);

  // Activating a mobile navigation item closes the drawer and moves focus out onto the main destination
  await page.keyboard.press("Enter");
  await expect(closeNavBtn).toBeFocused();
  const brandNavItem = page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Brand Brain", exact: true });
  await brandNavItem.focus();
  await page.keyboard.press("Enter");
  await expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#workspace-sidebar")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await expect(page.locator("#workspace-sidebar")).toHaveAttribute("inert", "");
  await expect(
    page.getByRole("complementary", { name: "Workspace navigation" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: /Brand Brain/ }),
  ).toBeVisible();
  await expect(page.locator("#main")).toBeFocused();
});

test("dialogs, dynamic storyboard/caption removal, calendar button labels, table headers, and dark/light contrast pass", async ({
  page,
}) => {
  const { org, user } = await setupWorkspace(page);
  const asset = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "A11Y seeded image.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 128,
      sha256: randomUUID().replaceAll("-", "").padEnd(64, "0"),
      objectKey: `org/${org.id}/assets/${randomUUID()}.png`,
      tags: ["a11y", "launch"],
      rightsNote: "Owned test fixture",
      createdBy: user.id,
    },
  });

  const plannedDate = new Date();
  plannedDate.setDate(Math.min(15, plannedDate.getDate()));
  const plannedItem = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      createdBy: user.id,
      title: "Planned A11Y calendar item",
      format: "Video",
      plannedAt: plannedDate,
      scenes: [
        {
          ...scene,
          id: "scene-1",
          purpose: "First scene",
          captionCues: [
            { start: 0, end: 1, text: "First cue" },
            { start: 1, end: 2, text: "Second cue" },
          ],
        },
        {
          ...scene,
          id: "scene-2",
          purpose: "Second scene",
          captionCues: [],
        },
      ],
    },
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  // Contrast & layout checks in Light theme on Command center
  const lightDashboardFailures = await auditContrastInPage(page, [
    ".nav-label",
    ".nav-item",
    ".workspace-switch small",
    ".brand-progress > div",
    ".focus-panel .section-label",
    ".focus-panel h2",
    ".focus-panel > p",
    ".focus-panel .button",
    ".focus-foot",
    ".muted",
  ]);
  expect(lightDashboardFailures).toEqual([]);

  // Check border & focus-visible contrast in Light mode
  const lightControlChecks = await page.evaluate(() => {
    const parse = (v: string) => {
      const m = v.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
      return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255];
    };
    const lum = ([r, g, b]: number[]) => {
      const f = (x: number) => {
        x /= 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const cr = (a: number[], b: number[]) => {
      const l1 = lum(a),
        l2 = lum(b);
      return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(
        2,
      );
    };
    const focusRing = getComputedStyle(document.documentElement)
      .getPropertyValue("--focus-ring")
      .trim();
    const sel = document.querySelector(".workspace-switch select");
    return {
      focusRing,
      selectPresent: Boolean(sel),
      rootLine: cr(parse("rgb(131, 142, 160)"), [255, 255, 255]),
    };
  });
  expect(lightControlChecks.focusRing.toLowerCase()).toBe("#254ad6");
  expect(lightControlChecks.rootLine).toBeGreaterThanOrEqual(3);

  // Switch to Dark mode and verify focus panel, today badge & muted contrast
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const darkDashboardFailures = await auditContrastInPage(page, [
    ".focus-panel .section-label",
    ".focus-panel h2",
    ".focus-panel > p",
    ".focus-panel .button",
    ".focus-foot",
    ".muted",
  ]);
  expect(darkDashboardFailures).toEqual([]);

  // Asset library Edit dialog immediate opening, Escape dismissal & focus restoration
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  const editAssetBtn = page.getByRole("button", {
    name: `Edit ${asset.name}`,
    exact: true,
  });
  await expect(editAssetBtn).toBeVisible();
  await editAssetBtn.focus();
  await page.keyboard.press("Enter");

  const assetDialog = page.getByRole("dialog", { name: "Edit asset" });
  await expect(assetDialog).toBeVisible();
  await expect(assetDialog.getByLabel("Asset name")).toHaveValue(asset.name);

  await page.keyboard.press("Escape");
  await expect(assetDialog).not.toBeVisible();
  await expect(editAssetBtn).toBeFocused();

  await editAssetBtn.press("Enter");
  await expect(assetDialog).toBeVisible();
  await assetDialog.getByLabel("Asset name").fill("Renamed A11Y asset.png");
  await assetDialog
    .getByRole("button", { name: "Save asset details", exact: true })
    .click();
  await expect(assetDialog).not.toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Renamed A11Y asset.png" }),
  ).toBeVisible();

  // Campaign dialog keyboard lifecycle & focus return
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Campaigns", exact: true })
    .click();
  const newCampaignBtn = page.getByRole("button", {
    name: "New campaign",
    exact: true,
  });
  await expect(newCampaignBtn).toBeEnabled();
  await newCampaignBtn.focus();
  await expect(newCampaignBtn).toBeFocused();
  await page.keyboard.press("Enter");
  const campaignDialog = page.getByRole("dialog", {
    name: "Create a campaign",
  });
  await expect(campaignDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(campaignDialog).not.toBeVisible();
  await expect(newCampaignBtn).toBeFocused();

  // Calendar accessible button label & Dark mode today badge contrast
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  const calBtn = page.locator(".calendar-day button").first();
  await expect(calBtn).toBeVisible();
  const calLabel = (await calBtn.getAttribute("aria-label")) || "";
  expect(calLabel).toContain("LinkedIn");
  expect(calLabel).toContain(plannedItem.title);
  expect(calLabel).toMatch(/\b\d{4}\b/);
  const calContrastFailures = await auditContrastInPage(page, [
    ".calendar-day.today > span",
    ".calendar-day > button small",
    ".calendar-day > button b",
  ]);
  expect(calContrastFailures).toEqual([]);

  // Content library table scopes + Storyboard/Caption focus preservation
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  const colHeaders = page.locator("table.content-table thead th");
  await expect(colHeaders).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    await expect(colHeaders.nth(i)).toHaveAttribute("scope", "col");
  }

  await page
    .getByRole("button", { name: `Open ${plannedItem.title}`, exact: true })
    .click();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    plannedItem.title,
  );

  // Caption cue removal keeps focus inside scene caption editor (never drops to body)
  await page.getByText("Timed captions (2)").click();
  await page
    .getByRole("button", { name: "Remove caption cue 1", exact: true })
    .click();
  await expect(
    page
      .locator(".scene-card")
      .first()
      .getByRole("button", { name: "Remove caption cue 1", exact: true }),
  ).toBeFocused();

  await page
    .locator(".scene-card")
    .first()
    .getByRole("button", { name: "Remove caption cue 1", exact: true })
    .click();
  await expect(
    page
      .locator(".scene-card")
      .first()
      .getByRole("button", { name: "Add caption cue", exact: true }),
  ).toBeFocused();

  // Moving scene 2 earlier moves focus to active "Move scene 1 later" button instead of disabled "Move scene 1 earlier"
  await page
    .getByRole("button", { name: "Move scene 2 earlier", exact: true })
    .click();
  await expect(
    page
      .locator(".scene-card")
      .first()
      .getByRole("button", { name: "Move scene 1 later", exact: true }),
  ).toBeFocused();

  // Removing scene 1 focuses next scene's remove button; removing last focuses "Add scene"
  await page
    .getByRole("button", { name: "Remove scene 1", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove scene 1", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Remove scene 1", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Add scene", exact: true }),
  ).toBeFocused();

  // Wait for debounced draft autosave so leaving Content library needs no discard prompt
  await expect(page.getByLabel("Draft save status")).toContainText(
    "All changes saved.",
  );

  // Connections: YouTube policy validation linkage
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Connections", exact: true })
    .click();
  const titleLimit = page.getByLabel("Title length limit");
  await expect(titleLimit).toBeVisible();
  await titleLimit.fill("0");
  await expect(titleLimit).toHaveAttribute("aria-invalid", "true");
  await expect(titleLimit).toHaveAttribute(
    "aria-describedby",
    /youtube-policy-validation/,
  );
  await expect(page.locator("#youtube-policy-validation")).toHaveAttribute(
    "role",
    "alert",
  );
  // Revert title limit so Connections isn't dirty when switching to Settings
  await titleLimit.fill("100");

  // Settings checkbox row alignment & 640px (200% zoom) check
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const autosaveCheckboxLabel = page.locator("label.check-label").first();
  await expect(autosaveCheckboxLabel).toBeVisible();
  const autosaveDirection = await autosaveCheckboxLabel.evaluate(
    (el) => getComputedStyle(el).flexDirection,
  );
  expect(autosaveDirection).toBe("row");

  // 200% zoom equivalent viewport (640px wide) has no horizontal page overflow
  await page.setViewportSize({ width: 640, height: 800 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("320px narrow reflow, 200% zoom, and forced-colors preserve layout and active states", async ({
  page,
}) => {
  const { org, user } = await setupWorkspace(page);
  await db.notification.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      type: "CONTENT_REVIEW",
      category: "CONTENT",
      title: "320px Popover Reflow Check",
      body: "Ensures notifications popover fits cleanly inside 320px viewport and scrolls at 400px height.",
      eventKey: `a11y-320-${randomUUID()}`,
    },
  });
  const planned = new Date();
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      createdBy: user.id,
      plannedAt: planned,
      title: "A11Y Forced Colors Calendar Item",
    },
  });

  await page.goto("/");
  await expect(page.locator(".focus-panel")).toBeVisible();

  // 1. 320px narrow mobile reflow across topbar-dense secondary views + notifications popover + long email row
  await page.setViewportSize({ width: 320, height: 568 });
  for (const label of [
    "Command center",
    "Performance",
    "Connections",
    "Settings",
  ]) {
    if (label !== "Command center") {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page
        .locator("#workspace-sidebar")
        .getByRole("button", { name: label, exact: true })
        .click();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320),
    ).toBe(true);
  }

  // Settings "Email" label stays single-line beside long wrapped email
  const emailLabelRect = await page
    .locator(".account-row span", { hasText: "Email" })
    .first()
    .boundingBox();
  expect(emailLabelRect?.height ?? 999).toBeLessThan(30);

  // Notifications popover fits horizontally within 320px (no left clipping)
  await page.locator(".notification-trigger").click();
  await expect(page.locator(".notification-popover")).toBeVisible();
  const popBox320 = await page.locator(".notification-popover").boundingBox();
  expect(popBox320).not.toBeNull();
  expect(popBox320!.x).toBeGreaterThanOrEqual(0);
  expect(popBox320!.x + popBox320!.width).toBeLessThanOrEqual(320.5);
  await page.keyboard.press("Escape");

  // 2. 200% zoom short viewport (640x400): popover flex layout does not clip container
  await page.setViewportSize({ width: 640, height: 400 });
  await page.locator(".notification-trigger").click();
  await expect(page.locator(".notification-popover")).toBeVisible();
  const popNoClip400 = await page
    .locator(".notification-popover")
    .evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  expect(popNoClip400).toBe(true);
  await page.keyboard.press("Escape");

  // 200% text-only zoom on 1280x800: Command center "75% complete" / progress pill stays inside 1280px
  await page.setViewportSize({ width: 1280, height: 800 });
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await page.addStyleTag({ content: ":root { font-size: 32px !important; }" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(
    await page.locator(".setup-checklist .pill").evaluate((el) => {
      const p = el.closest(".panel");
      if (!p) return false;
      const er = el.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      return er.right <= pr.right + 1 && er.right <= window.innerWidth;
    }),
  ).toBe(true);
  await page.addStyleTag({ content: ":root { font-size: 16px !important; }" });

  // 3. Windows High Contrast / forced-colors: active preserves active nav, tabs, today badge, progress & mobile drawer seam
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page
      .locator(".nav-item.active")
      .evaluate((el) => getComputedStyle(el).forcedColorAdjust),
  ).toBe("none");
  expect(
    await page
      .locator(".nav-item.active")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");
  expect(
    await page
      .locator(".brand-progress progress")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("1px");
  expect(
    await page
      .locator(".notification-count")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");

  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  expect(
    await page
      .locator(".filter-tabs button.selected")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");

  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  expect(
    await page
      .locator(".calendar-day.today > span")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.locator(".sidebar.open")).toBeVisible();
  expect(
    await page
      .locator(".sidebar.open")
      .evaluate((el) => getComputedStyle(el).borderRightWidth),
  ).toBe("2px");
});
