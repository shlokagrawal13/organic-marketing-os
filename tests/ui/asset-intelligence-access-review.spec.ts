import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.asset.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function openAssets(page: Page): Promise<Locator> {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: /Asset intelligence & reuse/,
    }),
  });
  await expect(panel).toBeVisible();
  return panel;
}

test("Inventory scope: missing workspace and deeply nested private fields prevent JSON downloads", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Inventory scope", timezone: "UTC" },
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
  const panel = await openAssets(page);
  const save = panel.getByRole("button", { name: "Export inventory JSON" });
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  for (const mode of ["missing", "deep"]) {
    await page.route(
      `**/api/workspaces/${org.id}/asset-intelligence/export*`,
      async (route) => {
        const response = await route.fetch();
        const report = await response.json();
        if (mode === "missing") delete report.organizationId;
        else report.extra = [[[[[[[{ signedUrl: "private" }]]]]]]];
        await route.fulfill({ json: report });
      },
      { times: 1 },
    );
    await Promise.all([
      page.waitForResponse((r) =>
        r.url().includes("/asset-intelligence/export?"),
      ),
      save.click(),
    ]);
    await expect(save).toBeEnabled();
    await expect(panel.getByRole("alert")).toHaveText(
      "Asset inventory JSON export failed.",
    );
    expect(downloads).toEqual([]);
  }
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    save.click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^asset-intelligence-.*\.json$/);
});

test("ASSET-INTEL-ACCESS: deleted asset 404 vs workspace 404, 401/403 denial, stale lineage/filter/export guards, private field redaction, 503 retry, long filename 320px, keyboard focus", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Asset Access Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Asset Access Beta", timezone: "UTC" },
  });
  orgIds.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  userIds.push(user.id);
  await db.membership.create({
    data: { organizationId: orgB.id, userId: user.id, role: "OWNER" },
  });

  const longFilename = `serum-${"ultra-long-unbroken-segment-name".repeat(3)}.png`;
  const seededAssets = await Promise.all(
    Array.from({ length: 11 }, (_, idx) =>
      db.asset.create({
        data: {
          organizationId: orgA.id,
          name: idx === 0 ? longFilename : `asset_access_${idx}.png`,
          kind: "IMAGE",
          mimeType: "image/png",
          bytes: 8000,
          sha256: `ai-acc-sha-${idx}-${randomUUID()}`,
          objectKey: `secret/ai-acc-${idx}`,
          width: 1080,
          height: 1920,
          tags: ["serum"],
          rightsNote: "Synthetic QA",
          createdBy: user.id,
          createdAt: new Date(Date.now() - idx * 60000),
        },
      }),
    ),
  );
  const firstAsset = seededAssets[0]!;
  const secondAsset = seededAssets[1]!;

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

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  const panel = await openAssets(page);
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();

  // 320px narrow mobile layout with long unbroken filename
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.innerWidth + 1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Individual deleted asset 404 ("Asset not found.") keeps workspace overview intact and hides Retry lineage
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Asset not found." } }),
      });
    },
  );
  await panel
    .getByRole("row", { name: new RegExp(longFilename) })
    .getByRole("button", { name: "Lineage", exact: true })
    .click();
  const lineageRegion = panel.getByRole("region", {
    name: "Selected asset lineage",
  });
  await expect(lineageRegion.getByRole("alert")).toHaveText("Asset not found.");
  await expect(
    lineageRegion.getByRole("button", { name: "Retry lineage" }),
  ).toHaveCount(0);
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await lineageRegion.getByRole("button", { name: "Dismiss" }).click();
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
  );

  // Mid-request asset lineage switch A -> B suppresses delayed A response and restores focus on Close lineage
  let releaseLineageA: (() => void) | null = null;
  let lineageAHit = false;
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
    async (route) => {
      lineageAHit = true;
      await new Promise<void>((resolve) => {
        releaseLineageA = resolve;
      });
      await route.continue().catch(() => {});
    },
  );
  await panel
    .getByRole("row", { name: new RegExp(longFilename) })
    .getByRole("button", { name: "Lineage", exact: true })
    .click();
  await expect.poll(() => lineageAHit).toBe(true);
  const rowBLineageBtn = panel
    .getByRole("row", { name: /asset_access_1\.png/ })
    .getByRole("button", { name: "Lineage", exact: true });
  await rowBLineageBtn.click();
  await expect(lineageRegion).toContainText(secondAsset.name);
  if (releaseLineageA) (releaseLineageA as () => void)();
  await expect(lineageRegion).toContainText(secondAsset.name);
  await expect(lineageRegion).not.toContainText(longFilename);
  await lineageRegion.getByRole("button", { name: "Close lineage" }).click();
  expect(
    await page.evaluate(() => document.activeElement?.textContent?.trim()),
  ).toBe("Lineage");
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
  );

  // Forbidden private field (signedUrl / providerRequestId) fails closed
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: orgA.id,
          asset: {
            id: firstAsset.id,
            name: firstAsset.name,
            signedUrl: "https://private.example.test?sig=secret",
          },
          draftSceneUsage: [],
          renderUsage: [],
          generationProvenance: [],
        }),
      });
    },
  );
  await panel
    .getByRole("row", { name: new RegExp(longFilename) })
    .getByRole("button", { name: "Lineage", exact: true })
    .click();
  await expect(lineageRegion.getByRole("alert")).toHaveText(
    "Invalid asset lineage response.",
  );
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    "private.example.test",
  );
  await lineageRegion.getByRole("button", { name: "Dismiss" }).click();
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
  );

  // Temporary 503 on lineage allows Retry lineage; synthetic marker never leaks
  const marker = "AI_PRIVATE_ERR_MARKER_8d1f";
  let linCount = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${secondAsset.id}/lineage`,
    async (route) => {
      linCount += 1;
      if (linCount === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: `${marker} sk-secret-abc`,
            },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await rowBLineageBtn.click();
  await expect(lineageRegion.getByRole("alert")).toHaveText(
    "Could not load asset usage lineage.",
  );
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    marker,
  );
  await lineageRegion.getByRole("button", { name: "Retry lineage" }).focus();
  await page.keyboard.press("Enter");
  await expect(lineageRegion).toContainText(secondAsset.name);
  await lineageRegion.getByRole("button", { name: "Close lineage" }).click();
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${secondAsset.id}/lineage`,
  );

  // Reuse search clears immediately on input edit; duplicate export clicks fire once
  await panel.getByLabel("Topic, tag, or scene description").fill("serum");
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();
  await expect(panel.getByText(/Reuse recommended:/)).toBeVisible();
  await panel
    .getByLabel("Topic, tag, or scene description")
    .fill("serum edited");
  await expect(panel.getByText(/Reuse recommended:/)).toHaveCount(0);

  let exportHits = 0;
  let releaseExport: (() => void) | null = null;
  const holdExportRoute = async (route: Route) => {
    exportHits += 1;
    await new Promise<void>((resolve) => {
      releaseExport = resolve;
    });
    await route
      .fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      })
      .catch(() => {});
  };
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/export*`,
    holdExportRoute,
  );
  await panel
    .getByRole("button", { name: "Export inventory JSON" })
    .evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
  await expect.poll(() => exportHits).toBe(1);

  // Switch Org A -> Org B mid-export: Org A's filter/query cleared, late Org A 403 does NOT deny Org B
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await expect(
    panel.getByText("No assets match the selected intelligence filters yet."),
  ).toBeVisible();
  expect(
    await panel.getByLabel("Topic, tag, or scene description").inputValue(),
  ).toBe("");
  if (releaseExport) (releaseExport as () => void)();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toHaveCount(0);
  expect(downloads).toEqual([]);
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/export*`,
    holdExportRoute,
  );

  // Switch back to Org A -> 404 workspace missing on lineage clears entire panel
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    },
  );
  await panel
    .getByRole("row", { name: new RegExp(longFilename) })
    .getByRole("button", { name: "Lineage", exact: true })
    .click();
  await expect(
    panel.getByText("This workspace is no longer available."),
  ).toBeVisible();
  await expect(panel.getByText("Showing 1–10 of 11")).toHaveCount(0);
  await page.unroute(
    `**/api/workspaces/${orgA.id}/asset-intelligence/${firstAsset.id}/lineage`,
  );

  // Fresh open -> 401 session expired on CSV export clears panel and downloads nothing
  const panel2 = await openAssets(page);
  await expect(panel2.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/export*`,
    async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Please sign in." } }),
      });
    },
  );
  await panel2.getByRole("button", { name: "Export inventory CSV" }).click();
  await expect(
    panel2.getByText("Session expired. Please sign in again."),
  ).toBeVisible();
  await expect(panel2.getByText("Showing 1–10 of 11")).toHaveCount(0);
  expect(downloads).toEqual([]);
  await page.unroute(`**/api/workspaces/${orgA.id}/asset-intelligence/export*`);

  // Fresh open -> 503 then delayed 403 on JSON export clears panel cleanly
  const panel3 = await openAssets(page);
  await expect(panel3.getByText("Showing 1–10 of 11")).toBeVisible();
  let expStage = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/asset-intelligence/export*`,
    async (route) => {
      expStage += 1;
      if (expStage === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "The service is temporarily unavailable. Please try again shortly.",
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Your role does not allow this action." },
        }),
      });
    },
  );
  await panel3.getByRole("button", { name: "Export inventory JSON" }).click();
  await expect(panel3.getByRole("alert")).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  await panel3.getByRole("button", { name: "Export inventory JSON" }).click();
  await expect(
    panel3.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(panel3.getByRole("alert")).toHaveCount(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/asset-intelligence/export*`);
});
