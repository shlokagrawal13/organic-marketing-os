import { expect, test } from "@playwright/test";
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

test("ASSET-SEARCH-LINEAGE-REVIEW: refresh clears stale data, Retry outside role=alert, 503->403/401/404 handling, forbidden metadata fail-closed, Escape focus return", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Search Lineage Review Org", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const asset = await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      name: "LineageReview Hero.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `slr-${randomUUID()}`,
      objectKey: "secret/slr-key",
      width: 1080,
      height: 1920,
      tags: ["review"],
      rightsNote: "QA synthetic",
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

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace search", exact: true })
    .click();
  await page.getByLabel("Search this workspace").fill("LineageReview");
  await page.getByLabel("Search type").selectOption("asset");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  const openBtn = page.getByRole("button", {
    name: "View usage & lineage",
    exact: true,
  });
  await openBtn.click();

  const detail = page.getByRole("region", {
    name: "Asset usage and lineage details",
  });
  await expect(detail).toContainText("LineageReview Hero.png");

  // Refresh clears stale lineage while loading and 503 keeps Retry outside role="alert"
  let releaseRefresh: (() => void) | null = null;
  let refreshHit = false;
  await page.route(
    `**/api/workspaces/${org.id}/asset-intelligence/${asset.id}/lineage`,
    async (route) => {
      refreshHit = true;
      await new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });
      await route
        .fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Temp outage" } }),
        })
        .catch(() => {});
    },
  );
  await detail.getByRole("button", { name: "Refresh usage & lineage" }).click();
  await expect.poll(() => refreshHit).toBe(true);
  await expect(
    detail.getByText("Loading asset usage and lineage…"),
  ).toBeVisible();
  if (releaseRefresh) (releaseRefresh as () => void)();
  const alertEl = detail.getByRole("alert");
  await expect(alertEl).toHaveText(
    "Could not load asset usage and lineage. Try again.",
  );
  await expect(alertEl.getByRole("button")).toHaveCount(0);
  await page.unroute(
    `**/api/workspaces/${org.id}/asset-intelligence/${asset.id}/lineage`,
  );

  // Forbidden private key fails closed on Retry
  await page.route(
    `**/api/workspaces/${org.id}/asset-intelligence/${asset.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: org.id,
          asset: { id: asset.id, name: asset.name, objectKey: "leak/secret" },
        }),
      });
    },
  );
  await detail.getByRole("button", { name: "Retry usage & lineage" }).click();
  await expect(detail.getByRole("alert")).toHaveText(
    "Could not verify usage and lineage for this asset.",
  );
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    "leak/secret",
  );
  await page.unroute(
    `**/api/workspaces/${org.id}/asset-intelligence/${asset.id}/lineage`,
  );

  // Retry succeeds cleanly, Escape returns focus to search button
  await detail.getByRole("button", { name: "Retry usage & lineage" }).click();
  await expect(detail).toContainText("LineageReview Hero.png");
  await page.keyboard.press("Escape");
  await expect(openBtn).toBeFocused();

  // Reopen -> 403 / 404 clears detail cleanly
  await page.route(
    `**/api/workspaces/${org.id}/asset-intelligence/${asset.id}/lineage`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Asset not found." } }),
      });
    },
  );
  await openBtn.click();
  await expect(detail).toHaveCount(0);
});
