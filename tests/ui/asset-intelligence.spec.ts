import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: orgs } } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedBrowserSession(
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

    const heading = Array.from(document.querySelectorAll("h2")).find(
      (h) => h.textContent?.trim() === targetHeading,
    );
    const root = heading?.closest("section") ?? null;
    if (!root) return { checked: 0, failures: ["Missing section root"] };
    const candidates = Array.from(
      root.querySelectorAll("h2, h3, strong, button, th, td, span.pill"),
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

test("ASSET-INTEL-01A-D: asset intelligence KPIs, before-you-generate reuse finder, facets, lineage, pagination, CSV export, and a11y", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedBrowserSession(
    page,
    "Asset Intel UI Studio",
    "OWNER",
  );

  const productAsset = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "serum_bottle_portrait.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 14000,
      sha256: `ui-sha-1-${randomUUID()}`,
      objectKey: "secret/ui-product",
      width: 1080,
      height: 1920,
      tags: ["skincare", "serum", "product"],
      rightsNote: "Brand studio owned photo",
      createdBy: user.id,
    },
  });

  // Duplicate filename variant + 10 extra assets for pagination (>10 items)
  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "  Serum_Bottle_Portrait.PNG ",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 9000,
      sha256: `ui-sha-dup-${randomUUID()}`,
      objectKey: "secret/ui-dup",
      width: 1080,
      height: 1080,
      tags: ["skincare"],
      rightsNote: "Square crop",
      createdBy: user.id,
    },
  });

  const formulaAiAsset = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "=CMD('calc')",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 11000,
      sha256: `ui-sha-ai-${randomUUID()}`,
      objectKey: "secret/ui-ai",
      width: 1920,
      height: 1080,
      tags: ["Café 🚀", "background"],
      rightsNote: "Synthetic studio backdrop",
      createdBy: user.id,
    },
  });

  const archivedVoice = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "old_narration_vo.wav",
      kind: "AUDIO",
      mimeType: "audio/wav",
      bytes: 22000,
      sha256: `ui-sha-arch-${randomUUID()}`,
      objectKey: "secret/ui-archived",
      duration: 9.2,
      tags: ["voiceover"],
      rightsNote: "Old take",
      createdBy: user.id,
      archivedAt: new Date("2026-12-10T00:00:00.000Z"),
    },
  });

  for (let i = 0; i < 8; i += 1) {
    await db.asset.create({
      data: {
        organizationId: org.id,
        name: `broll_clip_${i}.mp4`,
        kind: "VIDEO",
        mimeType: "video/mp4",
        bytes: 32000,
        sha256: `ui-sha-extra-${i}-${randomUUID()}`,
        objectKey: `secret/ui-extra-${i}`,
        width: 1080,
        height: 1920,
        duration: 5.0,
        tags: ["broll"],
        rightsNote: "Stock clip",
        createdBy: user.id,
      },
    });
  }

  await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      requestHash: "ui-gen-hash-1",
      request: { prompt: "ui-secret-prompt-do-not-render" },
      configuration: { provider: "mock" },
      state: "SUCCEEDED",
      providerRequestId: "ui-secret-provider-req",
      assetId: formulaAiAsset.id,
      quotedCostUsd: 0.05,
      quotedCredits: 1,
      actualCostUsd: 0.05,
      runToken: "ui-secret-run-token",
      completedAt: new Date(),
    },
  });

  const draft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Morning Serum Launch Reel",
      platform: "Instagram",
      format: "Video",
      status: "DRAFT",
      revision: 1,
      scenes: [
        {
          id: "opening",
          visualAssetId: productAsset.id,
          audioAssetId: archivedVoice.id,
        },
      ],
      createdBy: user.id,
    },
  });

  const render = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: draft.id,
      contentRevision: 1,
      actorId: user.id,
      requestKey: randomUUID(),
      requestHash: "ui-render-hash-1",
      snapshot: { secret: "ui-snap" },
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      completedAt: new Date(),
      approvedAt: new Date(),
      approvedBy: user.id,
    },
  });
  await db.renderInput.create({
    data: { renderId: render.id, assetId: productAsset.id },
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Asset intelligence & reuse finder",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/METADATA_HEURISTIC/)).toBeVisible();
  await expect(panel.locator(".alert.error")).toHaveCount(0);

  // Archived-in-draft warning & duplicate filename notice
  await expect(
    panel.getByText(
      /Archived assets referenced in non-archived content drafts/i,
    ),
  ).toBeVisible();
  await expect(panel.getByText(/Duplicate filename candidates/i)).toBeVisible();

  // Inspect archived asset lineage from the warning banner
  await panel
    .getByRole("button", { name: "Inspect asset lineage" })
    .first()
    .click();
  const lineageRegion = panel.getByRole("region", {
    name: "Selected asset lineage",
  });
  await expect(lineageRegion).toContainText("old_narration_vo.wav");
  await expect(lineageRegion).toContainText("Morning Serum Launch Reel");
  await lineageRegion.getByRole("button", { name: "Close lineage" }).click();
  await expect(lineageRegion).toBeHidden();

  // Before-you-generate reuse recommendation flow + focus in upstream library
  await panel
    .getByLabel("Topic, tag, or scene description")
    .fill("serum skincare");
  await panel.getByLabel("Kind", { exact: true }).selectOption("IMAGE");
  await panel.getByLabel("Target aspect", { exact: true }).selectOption("9:16");
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();

  await expect(panel.getByText(/Reuse recommended:/i)).toBeVisible();
  await expect(
    panel.getByText("serum_bottle_portrait.png").first(),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Focus in library" }).first().click();
  await expect(
    page.getByRole("button", { name: "Show all assets", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Show all assets", exact: true })
    .click();

  // Category facet & provenance filter + AI generation lineage (no secret leakage)
  await panel
    .getByRole("button", { name: "AI generated only", exact: true })
    .click();
  await expect(panel.getByText("=CMD('calc')").first()).toBeVisible();
  await panel
    .getByRole("button", { name: "Lineage", exact: true })
    .first()
    .click();
  await expect(lineageRegion).toContainText("AI generation provenance");
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain("ui-secret-prompt-do-not-render");
  expect(bodyText).not.toContain("ui-secret-run-token");
  await lineageRegion.getByRole("button", { name: "Close lineage" }).click();

  // Reset AI filter and check pagination (> 10 assets)
  await panel
    .getByRole("button", { name: "AI generated only", exact: true })
    .click();
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Next assets page" }).click();
  await expect(panel.getByText("Showing 11–12 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Previous assets page" }).click();

  // Download safe UTF-8 BOM CSV and verify bytes + CWE-1236 escaping
  const [downloadEvent] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export inventory CSV" }).click(),
  ]);
  const csvPath = await downloadEvent.path();
  expect(csvPath).toBeTruthy();
  const csvBytes = await readFile(csvPath!);
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvText = csvBytes.subarray(3).toString("utf8");
  expect(csvText).toContain("'=CMD('calc')");
  expect(csvText).toContain("Café 🚀");

  // Contrast check in Light Mode and Dark Mode + Mobile 320px + Forced Colors
  await panel.scrollIntoViewIfNeeded();
  const lightContrast = await checkSectionContrast(
    page,
    "Asset intelligence & reuse finder",
  );
  expect(lightContrast.checked).toBeGreaterThan(5);
  expect(lightContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "dark" });
  const darkContrast = await checkSectionContrast(
    page,
    "Asset intelligence & reuse finder",
  );
  expect(darkContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(panel).toBeVisible();

  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("ASSET-INTEL-01: CLIENT role sees restriction notice and zero asset-intelligence API requests are sent", async ({
  page,
}) => {
  const assetIntelRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/asset-intelligence")) {
      assetIntelRequests.push(req.url());
    }
  });

  await seedBrowserSession(page, "Asset Intel Client Studio", "CLIENT");
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();

  await expect(
    page.getByRole("heading", {
      name: "Asset intelligence & reuse",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  expect(assetIntelRequests).toEqual([]);
});

test("ASSET-INTEL-01 regression: aborts delayed exports on filter switch and unmount, and withholds false absence claim on partial coverage", async ({
  page,
}) => {
  test.setTimeout(90000);
  await seedBrowserSession(page, "Asset Intel Race Studio", "OWNER");
  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  let firstOverview = true;
  await page.route("**/asset-intelligence/overview*", async (route) => {
    const resp = await route.fetch();
    const json = await resp.json();
    if (firstOverview) {
      firstOverview = false;
      json.summary.archivedInActiveDraftsCount = 0;
      json.warnings.archivedReferencedInDrafts = [];
      json.coverage = {
        complete: false,
        assetsComplete: false,
        contentsComplete: false,
        evaluatedAssets: 2,
        totalTenantAssets: 5,
        evaluatedContents: 1,
        totalTenantContents: 2,
        summaryExactAcrossAllAssets: false,
        warningsExactAcrossAllAssets: false,
        disclosure:
          "Partial scan covered 2 of 5 workspace assets; older archived links cannot be ruled out.",
      };
    }
    await route.fulfill({
      status: resp.status(),
      headers: resp.headers(),
      body: JSON.stringify(json),
    });
  });

  await page.route("**/asset-intelligence/export*", async (route) => {
    await new Promise((r) => setTimeout(r, 900));
    try {
      await route.continue();
    } catch {
      // Aborted by navigation/filter change
    }
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Asset intelligence & reuse finder",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/Partial catalog scan notice:/i)).toBeVisible();
  await expect(
    panel.getByText("No broken archived scene links", { exact: true }),
  ).toHaveCount(0);

  // Trigger delayed CSV export then immediately switch filter -> must cancel & produce 0 downloads
  await panel.getByRole("button", { name: "Export inventory CSV" }).click();
  await panel.getByRole("button", { name: "AI generated only" }).click();
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);
  await expect(
    panel.getByText(/Downloaded CSV asset intelligence report/i),
  ).toHaveCount(0);

  // Wait for reload to settle, then trigger delayed CSV export and unmount via tab navigation
  await panel.getByRole("button", { name: "AI generated only" }).click();
  const exportBtn = panel.getByRole("button", { name: "Export inventory CSV" });
  await expect(exportBtn).toBeEnabled();
  await exportBtn.click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);
});
