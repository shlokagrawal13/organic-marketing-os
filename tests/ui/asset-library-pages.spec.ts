import { refreshWithDelayedDenial } from "../support/mixed-denial";
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedSession(page: Page, orgName: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "UTC" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, "OWNER");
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

async function seedAssets(orgId: string, userId: string, count: number) {
  const baseMs = Date.parse("2026-12-10T12:00:00.000Z");
  const rows = Array.from({ length: count }, (_, i) => {
    const id = randomUUID();
    return {
      id,
      organizationId: orgId,
      createdBy: userId,
      name: `paged-asset-${String(i).padStart(3, "0")}.wav`,
      kind: "AUDIO" as const,
      mimeType: "audio/wav",
      bytes: 2048 + i,
      sha256: `ui-sha-${orgId.slice(0, 8)}-${i}-${id.slice(0, 8)}`,
      objectKey: `private/${orgId}/assets/${id}.wav`,
      tags: i % 2 === 0 ? ["synth", "even"] : ["synth", "odd"],
      createdAt: new Date(baseMs - i * 1_000),
      archivedAt: null,
    };
  });
  await db.asset.createMany({ data: rows });
  return rows;
}

async function openAssetLibrary(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Asset library", exact: true }),
  ).toBeVisible();
}

test("ASSET-PAGES: paginates past 100 items, resets on filter, handles delayed responses, transient retry, post-archive clamp, dirty edit confirm, access loss, and 320px reflow", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedSession(page, "Asset Paging QA");
  const seeded = await seedAssets(org.id, user.id, 101);

  await openAssetLibrary(page);

  // Page 1 shows 1–50 of 101 (never loads all 101 previews at once)
  await expect(
    page.getByText("Showing 1–50 of 101 matching assets · Page 1 of 3"),
  ).toBeVisible();
  await expect(page.locator(".asset-card")).toHaveCount(50);
  await expect(
    page.getByRole("heading", { name: seeded[0]!.name }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: seeded[100]!.name }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Previous page" }),
  ).toBeDisabled();

  // Transient page-2 failure retains verified page 1 and Retry replays skip=50
  let failPage2Once = true;
  await page.route(`**/api/workspaces/${org.id}/assets?*`, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("skip") === "50" && failPage2Once) {
      failPage2Once = false;
      await route.fulfill({
        status: 503,
        json: { error: { message: "Temporary storage hiccup" } },
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.locator("main .alert.error [role='alert']")).toBeVisible();
  // Verified page 1 stays on screen while Retry button appears
  await expect(page.locator(".asset-card")).toHaveCount(50);
  await expect(
    page.getByRole("heading", { name: seeded[0]!.name }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByText("Showing 51–100 of 101 matching assets · Page 2 of 3"),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: seeded[50]!.name }),
  ).toBeVisible();

  // Page 3 reaches the 101st asset cleanly with end-of-results indicator
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(
    page.getByText(
      "Showing 101–101 of 101 matching assets · Page 3 of 3 (end of results)",
    ),
  ).toBeVisible();
  await expect(page.locator(".asset-card")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: seeded[100]!.name }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();

  // Dirty Edit dialog confirms discard; Cancel keeps edits; clean Escape closes immediately & returns focus
  const editBtn = page.getByRole("button", {
    name: `Edit ${seeded[100]!.name}`,
  });
  await editBtn.click();
  const dialog = page.getByRole("dialog", { name: "Edit asset" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Asset name").fill("unsaved-name.wav");
  page.once("dialog", (d) => d.dismiss());
  await dialog.getByRole("button", { name: "Close asset editor" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Asset name")).toHaveValue("unsaved-name.wav");
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Close asset editor" }).click();
  await expect(dialog).toBeHidden();
  await expect(editBtn).toBeFocused();

  // Reopen clean & Escape closes immediately with zero confirm dialog
  let unexpectedConfirm = false;
  const onDialog = (d: { dismiss: () => Promise<void> }) => {
    unexpectedConfirm = true;
    return d.dismiss();
  };
  page.on("dialog", onDialog);
  await editBtn.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(editBtn).toBeFocused();
  page.off("dialog", onDialog);
  expect(unexpectedConfirm).toBe(false);

  // Archiving the sole 101st asset on page 3 clamps cleanly back to page 2 (51–100 of 100)
  await page
    .getByRole("button", { name: `Archive ${seeded[100]!.name}` })
    .click();
  await expect(
    page.getByText(
      "Showing 51–100 of 100 matching assets · Page 2 of 2 (end of results)",
    ),
  ).toBeVisible();
  await expect(page.locator(".asset-card")).toHaveCount(50);

  // Delayed previous response after search filter reset must never overwrite newer filtered result
  let releaseOld: (() => void) | null = null;
  let heldOnce = false;
  const staleGate = (route: import("@playwright/test").Route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams.get("q") ?? "";
    if (q === "even" && !heldOnce) {
      heldOnce = true;
      new Promise<void>((resolve) => {
        releaseOld = resolve;
      }).then(() => route.continue().catch(() => {}));
      return;
    }
    return route.continue();
  };
  await page.route(`**/api/workspaces/${org.id}/assets?*`, staleGate);
  const search = page.getByLabel("Search assets");
  await search.fill("even");
  await expect.poll(() => releaseOld !== null).toBe(true);
  await search.fill("paged-asset-000");
  await expect(
    page.getByText(
      "Showing 1–1 of 1 matching assets · Page 1 of 1 (end of results)",
    ),
  ).toBeVisible();
  releaseOld!();
  // Give any stale completion a turn to settle and verify newer 1-item result remains intact
  await page.waitForTimeout(200);
  await expect(page.locator(".asset-card")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: seeded[0]!.name }),
  ).toBeVisible();
  await page.unroute(`**/api/workspaces/${org.id}/assets?*`, staleGate);

  // 320px mobile reflow check (zero horizontal overflow)
  await search.fill("");
  await expect(
    page.getByText("Showing 1–50 of 100 matching assets · Page 1 of 2"),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Workspace access denial (403) clears protected cards, previews, and actions
  await page.route(`**/api/workspaces/${org.id}/assets?*`, (route) =>
    route.fulfill({
      status: 403,
      json: { error: { message: "Forbidden" } },
    }),
  );
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator("main .alert.error [role='alert']")).toContainText(
    "Asset library access is no longer available",
  );
  await expect(page.locator(".asset-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload asset" })).toHaveCount(
    0,
  );
});

test("ASSET-PAGES: missing individual focused asset (404) stays distinct from workspace denial, and post-edit refresh updates card", async ({
  page,
}) => {
  const { org, user } = await seedSession(page, "Asset Missing Focus QA");
  const seeded = await seedAssets(org.id, user.id, 3);
  await openAssetLibrary(page);
  await expect(page.locator(".asset-card")).toHaveCount(3);

  // Edit first item and confirm post-edit refresh shows updated name cleanly
  await page.getByRole("button", { name: `Edit ${seeded[0]!.name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Edit asset" });
  await dialog.getByLabel("Asset name").fill("renamed-asset-000.wav");
  await dialog.getByRole("button", { name: "Save asset details" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "renamed-asset-000.wav" }),
  ).toBeVisible();

  // Trigger real focused asset lookup via Asset intelligence panel "Focus" button,
  // simulate a missing individual asset (404), and verify user can return to full list
  await page.route(
    `**/api/workspaces/${org.id}/assets/${seeded[1]!.id}`,
    (route) =>
      route.fulfill({
        status: 404,
        json: { error: { message: "Asset not found." } },
      }),
  );
  const focusBtn = page
    .locator("tr", { hasText: seeded[1]!.name })
    .getByRole("button", { name: "Focus", exact: true });
  await expect(focusBtn).toBeVisible();
  await focusBtn.click();
  await expect(page.locator("main .alert.error [role='alert']")).toContainText(
    "This asset could not be found in this workspace.",
  );
  const showAll = page.getByRole("button", {
    name: "Show all assets",
    exact: true,
  });
  await expect(showAll).toBeVisible();
  await showAll.click();
  await expect(
    page.getByText(
      "Showing 1–3 of 3 matching assets · Page 1 of 1 (end of results)",
    ),
  ).toBeVisible();
  await expect(page.locator(".asset-card")).toHaveCount(3);
});
test("an asset status outage cannot mask a later workspace denial", async ({
  page,
}) => {
  const { org, user } = await seedSession(page, "Mixed asset reads");
  await seedAssets(org.id, user.id, 1);
  await openAssetLibrary(page);
  await expect(page.locator(".asset-card")).toHaveCount(1);
  const path = "/api/workspaces/" + org.id + "/assets";
  await refreshWithDelayedDenial(
    page,
    page.getByRole("button", { name: "Refresh", exact: true }),
    path,
    path + "/status",
  );
  await expect(
    page.getByText(/Asset library access is no longer available/),
  ).toBeVisible();
  await expect(page.locator(".asset-card")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload asset" })).toHaveCount(
    0,
  );
});
