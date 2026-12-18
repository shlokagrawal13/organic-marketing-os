import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.researchRecord.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.brandBrain.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedLocaleSession(
  page: Page,
  orgName: string,
  role: "OWNER" | "CLIENT" = "OWNER",
) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "Asia/Kolkata" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, role);
  users.push(user.id);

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

async function checkSectionContrast(page: Page, headingText: string) {
  return page.evaluate((targetHeading) => {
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
    function luminance([r, g, b]: [number, number, number, number]) {
      const ch = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    }
    function ratio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const top = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(top);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function bgColor(el: Element): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) chain.push(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        out = composite(chain[i], out);
      }
      return out;
    }

    const heading = Array.from(document.querySelectorAll("h3")).find(
      (h) => h.textContent?.trim() === targetHeading,
    );
    const root = heading?.closest("section") ?? null;
    if (!root) return { checked: 0, failures: ["Missing section root"] };
    const candidates = Array.from(
      root.querySelectorAll("h3, h4, strong, button, th, td"),
    );
    const failures: string[] = [];
    let checked = 0;

    for (const el of candidates) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const fg = parseRgba(style.color);
      if (!fg) continue;
      const bg = bgColor(el);
      const r = ratio(fg, bg);
      checked += 1;
      if (r < 4.5) {
        failures.push(
          `${el.tagName}("${(el.textContent || "").trim().slice(0, 30)}"): ${r}`,
        );
      }
    }
    return { checked, failures };
  }, headingText);
}

test("LOCALIZATION-01A-C: Settings renders market localization intelligence, interactive copy checker, pagination, CSV BOM export, and a11y", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedLocaleSession(page, "Loc UI Studio", "OWNER");

  await db.brandBrain.create({
    data: {
      organizationId: org.id,
      profile: {
        name: "Loc Studio",
        market: "India",
        languages: "English, Hindi",
      },
      creativeDna: { humor: "Friendly chai banter", ctaStyle: "DM START" },
    },
  });

  await db.researchRecord.create({
    data: {
      organizationId: org.id,
      title: "IPL Summer Hydration Boom",
      category: "SEASONAL",
      temporalScope: "CURRENT",
      summary: "Evening match-time shopping spike",
      market: "India",
      language: "English",
      authorizedSource: true,
      createdBy: user.id,
      reviewStatus: "ACCEPTED",
      reviewedBy: user.id,
      reviewedAt: new Date(),
      reviewNote: "Verified seasonal fixture",
    },
  });

  // Seed 12 active drafts so pagination (>10 items) works cleanly
  for (let i = 0; i < 12; i += 1) {
    await db.contentItem.create({
      data: {
        organizationId: org.id,
        title: i === 0 ? "=CMD('calc') Diwali Café 🚀" : `Localized Draft ${i}`,
        platform: "Instagram",
        format: "Video",
        status: "DRAFT",
        hook: i === 0 ? "Only $19 before PST!" : "Save ₹200 with UPI today",
        body: i === 0 ? "Check zip code delivery" : "Available across India",
        cta: "Comment START",
        scenes: [],
        createdBy: user.id,
      },
    });
  }

  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  // Workspace details panel remains untouched alongside Localization panel
  await expect(
    page.getByRole("region", { name: "Workspace details", exact: true }),
  ).toBeVisible();

  const locPanel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Localization & cultural readiness",
      exact: true,
    }),
  });
  await expect(locPanel).toBeVisible();
  await expect(locPanel.locator(".alert.error")).toHaveCount(0);
  await expect(locPanel.getByText(/STRUCTURAL_LOCALE_HEURISTIC/)).toBeVisible();
  await expect(locPanel.getByText(/TZ matched/)).toBeVisible();
  await expect(
    locPanel.getByText(/Cultural references & humor/i),
  ).toBeVisible();

  // Test interactive copy adaptation checker
  await locPanel
    .getByLabel("Draft title", { exact: true })
    .fill("Festive Webinar");
  await locPanel
    .getByLabel("Hook line", { exact: true })
    .fill("Only $39 at 8pm PST");
  await locPanel
    .getByLabel("Body / script excerpt", { exact: true })
    .fill("Enter your zip code");
  await locPanel
    .getByLabel("Call to action (CTA)", { exact: true })
    .fill("DM GLOW");
  await locPanel
    .getByRole("button", { name: "Analyze localization fit" })
    .click();
  await expect(locPanel.getByText(/Preview score:/)).toBeVisible();
  await expect(locPanel.getByText(/USD \(\$\)/)).toBeVisible();
  await expect(locPanel.getByText(/PIN code/)).toBeVisible();

  // Pagination & CSV BOM download
  await expect(locPanel.getByText("Showing 1–10 of 12")).toBeVisible();
  await locPanel.getByRole("button", { name: "Next drafts page" }).click();
  await expect(locPanel.getByText("Showing 11–12 of 12")).toBeVisible();
  await locPanel.getByRole("button", { name: "Previous drafts page" }).click();

  const [downloadEvent] = await Promise.all([
    page.waitForEvent("download"),
    locPanel.getByRole("button", { name: "Export localization CSV" }).click(),
  ]);
  const csvPath = await downloadEvent.path();
  expect(csvPath).toBeTruthy();
  const csvBytes = await readFile(csvPath!);
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvText = csvBytes.subarray(3).toString("utf8");
  expect(csvText).toContain("'=CMD('calc') Diwali Café 🚀");

  // Accessibility: Light/Dark contrast >= 4.5:1, forced-colors, and 320px overflow
  await locPanel.scrollIntoViewIfNeeded();
  const lightContrast = await checkSectionContrast(
    page,
    "Localization & cultural readiness",
  );
  expect(lightContrast.checked).toBeGreaterThan(5);
  expect(lightContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "dark" });
  const darkContrast = await checkSectionContrast(
    page,
    "Localization & cultural readiness",
  );
  expect(darkContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(locPanel).toBeVisible();

  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("LOCALIZATION-01: CLIENT role sees restriction notice in Settings without error alerts", async ({
  page,
}) => {
  await seedLocaleSession(page, "Loc Client Studio", "CLIENT");
  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  await expect(
    page.getByRole("heading", {
      name: "Localization & cultural fit",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(page.locator("main .alert.error")).toHaveCount(0);
});

test("LOCALIZATION-01 regression: aborts delayed exports cleanly on locale switch and unmount", async ({
  page,
}) => {
  test.setTimeout(90000);
  await seedLocaleSession(page, "Loc Export Abort Studio", "OWNER");
  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  await page.route("**/localization/export*", async (route) => {
    await new Promise((r) => setTimeout(r, 900));
    try {
      await route.continue();
    } catch {
      // Expected abort on navigation/filter change
    }
  });

  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  const locPanel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Localization & cultural readiness",
      exact: true,
    }),
  });
  await expect(locPanel).toBeVisible();

  await locPanel
    .getByRole("button", { name: "Export localization CSV" })
    .click();
  await locPanel
    .getByLabel("Target market locale", { exact: true })
    .selectOption("US_EN");
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);

  await expect(
    locPanel.getByRole("button", { name: "Export localization CSV" }),
  ).toBeEnabled();
  await locPanel
    .getByRole("button", { name: "Export localization CSV" })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);
});

test("LOCALIZATION-01 regression: invalidates preview on every draft edit and suppresses delayed A->B->A, 403 denial, and unmount responses", async ({
  page,
}) => {
  test.setTimeout(90000);
  await seedLocaleSession(page, "Loc Preview Race Studio", "OWNER");

  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  const locPanel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Localization & cultural readiness",
      exact: true,
    }),
  });
  await expect(locPanel).toBeVisible();

  const titleInput = locPanel.getByLabel("Draft title");
  const hookInput = locPanel.getByLabel("Hook line");
  const bodyInput = locPanel.getByLabel("Body / script excerpt");
  const ctaInput = locPanel.getByLabel("Call to action (CTA)");
  const analyzeBtn = locPanel.getByRole("button", {
    name: "Analyze localization fit",
  });

  await titleInput.fill("Draft A Title");
  await hookInput.fill("Only $20 today");
  await analyzeBtn.click();
  await expect(locPanel.getByText(/Preview score:/)).toBeVisible();

  // Editing any field (title, hook, body, cta) invalidates stale Preview score immediately
  await bodyInput.fill("Editing body clears previous result");
  await expect(locPanel.getByText(/Preview score:/)).toHaveCount(0);

  await analyzeBtn.click();
  await expect(locPanel.getByText(/Preview score:/)).toBeVisible();
  await ctaInput.fill("Editing CTA clears previous result");
  await expect(locPanel.getByText(/Preview score:/)).toHaveCount(0);

  // Delayed A -> B -> A race: request #1 started on draft A, user edits A -> B -> A while #1 is in flight
  await hookInput.fill("Race hook A");
  let firstRequestSeen = false;
  let releaseDelayedCheck: (() => void) | null = null;
  await page.route("**/localization/check", async (route) => {
    if (!firstRequestSeen) {
      firstRequestSeen = true;
      await new Promise<void>((resolve) => {
        releaseDelayedCheck = resolve;
      });
      await route.continue().catch(() => {});
      return;
    }
    await route.continue();
  });

  await analyzeBtn.click();
  await expect.poll(() => firstRequestSeen).toBe(true);
  await hookInput.fill("Intermediate hook B");
  await hookInput.fill("Race hook A");
  if (releaseDelayedCheck) (releaseDelayedCheck as () => void)();
  await page.waitForTimeout(250);
  await expect(locPanel.getByText(/Preview score:/)).toHaveCount(0);
  await expect(analyzeBtn).toBeEnabled();
  await page.unroute("**/localization/check");

  // Fresh submit for current A works cleanly
  await analyzeBtn.click();
  await expect(locPanel.getByText(/Preview score:/)).toBeVisible();

  // 403 denial on check hides preview and shows staff restriction cleanly
  await page.route("**/localization/check", async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ message: "Forbidden" }),
    });
  });
  await analyzeBtn.click();
  await expect(
    page.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(locPanel.getByText(/Preview score:/)).toHaveCount(0);
  await page.unroute("**/localization/check");

  // Reload Settings and verify clean unmount during delayed /localization/check
  await page.goto("/");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(locPanel).toBeVisible();
  let unmountDelayed = false;
  await page.route("**/localization/check", async (route) => {
    unmountDelayed = true;
    await new Promise((r) => setTimeout(r, 700));
    await route.continue().catch(() => {});
  });
  await locPanel.getByLabel("Draft title").fill("Unmount Check Title");
  await locPanel
    .getByRole("button", { name: "Analyze localization fit" })
    .click();
  await expect.poll(() => unmountDelayed).toBe(true);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Content library" }),
  ).toBeVisible();
  await page.waitForTimeout(800);
  await page.unroute("**/localization/check");
});
