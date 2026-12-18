import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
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

async function openSearch(page: Page) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace search", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Workspace search", exact: true }),
  ).toBeVisible();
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
        const size = Number.parseFloat(style.fontSize);
        const weight = Number.parseInt(style.fontWeight, 10) || 400;
        const large = size >= 24 || (size >= 18.66 && weight >= 700);
        if (ratio < (large ? 3 : 4.5)) {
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

test("SEARCH-01A/B: filters by UTC date, domain status, asset media type, sorts deterministically, and preserves filters on detail return", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Search Filter UI Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "ZephyrOlder Draft",
      body: "Zephyr shared body",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      updatedAt: new Date("2026-12-05T10:00:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "ZephyrNewer Approved",
      body: "Zephyr shared body",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      updatedAt: new Date("2026-12-10T10:00:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "ZephyrArchived Entry",
      body: "Zephyr shared body",
      platform: "LinkedIn",
      format: "Text",
      status: "ARCHIVED",
      updatedAt: new Date("2026-12-12T10:00:00.000Z"),
    },
  });
  await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      name: "ZephyrClip Video.mp4",
      kind: "VIDEO",
      mimeType: "video/mp4",
      bytes: 1024,
      sha256: randomUUID(),
      objectKey: `${org.id}/zephyr-vid.mp4`,
      tags: ["zephyr"],
    },
  });
  await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      name: "ZephyrClip Still.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 512,
      sha256: randomUUID(),
      objectKey: `${org.id}/zephyr-img.png`,
      tags: ["zephyr"],
    },
  });

  const capCalls: string[] = [];
  page.on("request", (req) => {
    if (
      req.url().includes("/search/capabilities") ||
      req.url().includes("/search/asset-capabilities")
    ) {
      capCalls.push(req.url());
    }
  });

  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openSearch(page);

  await page.getByLabel("Search this workspace").fill("Zephyr");
  await page.getByLabel("Search type").selectOption("content");
  await page.getByLabel("Sort order").selectOption("oldest");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();

  const items = page.locator(".workspace-search-results li h2 button");
  await expect(items).toHaveText(["ZephyrOlder Draft", "ZephyrNewer Approved"]);
  expect(capCalls).toEqual([]);

  // Sort newest first
  await page.getByLabel("Sort order").selectOption("newest");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(items).toHaveText(["ZephyrNewer Approved", "ZephyrOlder Draft"]);

  // Invalid date range shows linked alert and aria-invalid
  await page.getByLabel("From date (UTC)").fill("2026-12-12");
  await page.getByLabel("To date (UTC)").fill("2026-12-08");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  const alert = page.locator("#workspace-search-error");
  await expect(alert).toContainText("End date must be on or after start date.");
  await expect(page.getByLabel("To date (UTC)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByLabel("To date (UTC)")).toHaveAttribute(
    "aria-describedby",
    "workspace-search-error",
  );

  // Valid UTC date range narrows to exact day
  await page.getByLabel("From date (UTC)").fill("2026-12-10");
  await page.getByLabel("To date (UTC)").fill("2026-12-10");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(items).toHaveText(["ZephyrNewer Approved"]);

  // Selecting ARCHIVED status auto-enables Include archived
  await page
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await page.getByLabel("Status filter").selectOption("ARCHIVED");
  await expect(
    page.getByLabel("Include archived content and assets"),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(items).toHaveText(["ZephyrArchived Entry"]);

  // Asset media-type filter
  await page.getByLabel("Search type").selectOption("asset");
  await page.getByLabel("Media type").selectOption("VIDEO");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(items).toHaveText(["ZephyrClip Video.mp4"]);

  // Opening and returning from asset usage detail preserves active filters
  const lineageBtn = page.getByRole("button", {
    name: "View usage & lineage",
    exact: true,
  });
  await lineageBtn.click();
  await expect(
    page.getByRole("heading", { name: "Asset usage and lineage", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(lineageBtn).toBeFocused();
  await expect(page.getByLabel("Search type")).toHaveValue("asset");
  await expect(page.getByLabel("Media type")).toHaveValue("VIDEO");
  await expect(items).toHaveText(["ZephyrClip Video.mp4"]);
});

test("SEARCH-01C/D: asset lineage excludes secrets, respects CLIENT role, handles contrast/320px/zoom/forced-colors, stale replies, retry, and revocation", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Search Asset Lineage Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  const client = await actor(org.id, "CLIENT");
  users.push(owner.id, client.id);

  const assetA = await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      name: "PrismShot Alpha.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 2048,
      width: 1080,
      height: 1920,
      sha256: "prism-secret-sha-a",
      objectKey: `${org.id}/prism-private-key-a.png`,
      tags: ["prism"],
    },
  });
  const assetB = await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      name: "PrismShot Beta.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 4096,
      width: 1920,
      height: 1080,
      sha256: "prism-secret-sha-b",
      objectKey: `${org.id}/prism-private-key-b.png`,
      tags: ["prism"],
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Prism Draft Consumer",
      body: "Uses alpha asset",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      scenes: [
        {
          id: "scene-1",
          purpose: "Opening",
          duration: 3,
          voiceover: "",
          visual: "Hero",
          onScreenText: "Hi",
          caption: "",
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: assetA.id,
          audioAssetId: null,
        },
      ],
    },
  });

  // CLIENT must NOT see View usage & lineage or emit 403 calls
  let lineage403 = 0;
  page.on("response", (res) => {
    if (res.url().includes("/asset-intelligence/") && res.status() === 403) {
      lineage403 += 1;
    }
  });
  await signInSession(page, client.headers.cookie);
  await page.goto("/");
  await openSearch(page);
  await page.getByLabel("Search this workspace").fill("PrismShot");
  await page.getByLabel("Search type").selectOption("asset");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "PrismShot Alpha.png", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View usage & lineage" }),
  ).toHaveCount(0);
  expect(lineage403).toBe(0);

  // OWNER inspects usage & lineage with contrast/320px/zoom/forced-colors checks
  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openSearch(page);
  await page.getByLabel("Search this workspace").fill("PrismShot");
  await page.getByLabel("Search type").selectOption("asset");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  const alphaLineageBtn = page
    .locator(".workspace-search-results li")
    .filter({ hasText: "PrismShot Alpha.png" })
    .getByRole("button", { name: "View usage & lineage", exact: true });
  await alphaLineageBtn.click();

  const detail = page.getByRole("region", {
    name: "Asset usage and lineage details",
  });
  await expect(
    detail.getByRole("heading", {
      name: "Asset usage and lineage",
      exact: true,
    }),
  ).toBeFocused();
  await expect(detail).toContainText("Prism Draft Consumer");
  await expect(detail).toContainText("1 draft · 0 render");
  const visible = await detail.innerText();
  expect(visible.includes("prism-private-key-a.png")).toBe(false);
  expect(visible.includes("prism-secret-sha-a")).toBe(false);

  const contrastSelectors = [
    '[aria-label="Asset usage and lineage details"] h1',
    '[aria-label="Asset usage and lineage details"] h2',
    '[aria-label="Asset usage and lineage details"] h3',
    '[aria-label="Asset usage and lineage details"] p',
    '[aria-label="Asset usage and lineage details"] dt',
    '[aria-label="Asset usage and lineage details"] dd',
  ];
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });

  await page.setViewportSize({ width: 640, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(detail).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.keyboard.press("Escape");
  await expect(alphaLineageBtn).toBeFocused();

  // Delayed Alpha reply ignored after switching to Beta
  let releaseAlpha!: () => void;
  const alphaHeld = new Promise<void>((res) => {
    releaseAlpha = res;
  });
  await page.route(
    `**/asset-intelligence/${assetA.id}/lineage`,
    async (route) => {
      await alphaHeld;
      await route.fulfill({ status: 503, body: "{}" });
    },
  );
  await alphaLineageBtn.click();
  await page.getByRole("button", { name: "Back to search results" }).click();
  await page
    .locator(".workspace-search-results li")
    .filter({ hasText: "PrismShot Beta.png" })
    .getByRole("button", { name: "View usage & lineage", exact: true })
    .click();
  await expect(detail).toContainText("PrismShot Beta.png");
  releaseAlpha();
  await page.waitForTimeout(250);
  await expect(detail).toContainText("PrismShot Beta.png");
  await page.unroute(`**/asset-intelligence/${assetA.id}/lineage`);

  // Malformed response containing private objectKey is rejected cleanly
  await page.route(
    `**/asset-intelligence/${assetB.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: org.id,
          objectKey: "must-not-render-key",
        }),
      });
    },
  );
  await page
    .getByRole("button", { name: "Refresh usage & lineage", exact: true })
    .click();
  const errAlert = page.locator('.workspace-search-panel [role="alert"]');
  await expect(errAlert).toContainText(
    "Could not verify usage and lineage for this asset.",
  );
  expect((await detail.innerText()).includes("must-not-render-key")).toBe(
    false,
  );
  await page.unroute(`**/asset-intelligence/${assetB.id}/lineage`);

  await page
    .getByRole("button", { name: "Retry usage & lineage", exact: true })
    .click();
  await expect(detail).toContainText("PrismShot Beta.png");

  // Live role downgrade OWNER -> CLIENT clears lineage & hides button
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CLIENT" },
  });
  await page
    .getByRole("button", { name: "Refresh usage & lineage", exact: true })
    .click();
  await expect(errAlert).toContainText(
    "Your workspace role does not allow viewing asset usage.",
  );
  await expect(
    page.getByRole("button", { name: "View usage & lineage" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Search this workspace")).toBeFocused();
});
