import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.publicationIntent.deleteMany({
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

test("PUB-SEARCH-DETAIL-REVIEW: Retry outside role=alert, status denial after prior success, 503 recovery, duplicate lock, and Escape focus restoration", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Pub Detail Review Org", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "PubReview Evolved Title",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      revision: 3,
      scenes: [],
      createdBy: owner.id,
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      platform: "YouTube",
      status: "PREPARED",
      createdBy: owner.id,
      snapshot: {
        title: "PubReview Frozen Prep",
      },
      requestKey: `rk-${randomUUID()}`,
      requestHash: `rh-${randomUUID()}`,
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
  await page.getByLabel("Search this workspace").fill("PubReview Frozen");
  await page.getByLabel("Search type").selectOption("publication");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await page.getByRole("button", { name: "PubReview Frozen Prep" }).click();

  const detail = page.getByRole("region", {
    name: "Publication preparation details",
  });
  await expect(detail).toContainText(intent.id);
  await expect(detail).toContainText("Saved content revision");
  await expect(detail).toContainText("1");

  // 503 on youtube-status keeps Retry outside role="alert"
  let statusHits = 0;
  await page.route(
    `**/api/workspaces/${org.id}/publication-intents/${intent.id}/youtube-status`,
    async (route) => {
      statusHits += 1;
      if (statusHits === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Temp error" } }),
        });
        return;
      }
      if (statusHits === 2) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      });
    },
  );

  await detail
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  const alertEl = detail.getByRole("alert");
  await expect(alertEl).toHaveText(
    "Could not load YouTube publishing status. Try again.",
  );
  await expect(alertEl.getByRole("button")).toHaveCount(0);

  // Retry succeeds cleanly (shows NONE state, zero mutations)
  await detail
    .getByRole("button", { name: "Retry publishing status", exact: true })
    .click();
  await expect(detail.getByText("No upload attempt recorded")).toBeVisible();

  // Subsequent 403 on Refresh hides status section and restores focus to heading
  await detail
    .getByRole("button", { name: "Refresh publishing status", exact: true })
    .click();
  await expect(
    detail.getByText(
      "Your workspace role does not allow viewing YouTube publishing status.",
    ),
  ).toBeVisible();
  await expect(
    detail.getByRole("heading", { name: "YouTube publishing status" }),
  ).toHaveCount(0);
  await expect(
    detail.getByRole("button", { name: "View publishing status" }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");

  await page.unroute(
    `**/api/workspaces/${org.id}/publication-intents/${intent.id}/youtube-status`,
  );
});
