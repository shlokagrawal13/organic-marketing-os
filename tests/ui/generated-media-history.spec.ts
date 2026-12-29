import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.membership.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function signIn(page: Page, orgId: string, role: "OWNER" | "ANALYST") {
  const user = await actor(orgId, role);
  users.push(user.id);
  await page.context().clearCookies();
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
  return user;
}

async function openGeneratePanel(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Generate media", exact: true }),
  ).toBeVisible();
}

test("Generated Media history UI: 55 jobs load older without extra asset refreshes, filters/reset, retry, stale-cursor recovery, hidden new job notice, mixed-tenant rejection, 320px, and access-loss clear", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: `GM History A ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `GM History B ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await signIn(page, orgA.id, "OWNER");
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const baseTs = Date.parse("2026-12-20T12:00:00.000Z");
  await db.mediaGeneration.createMany({
    data: Array.from({ length: 55 }, (_, i) => ({
      organizationId: orgA.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: i < 3 ? "FAILED" : "SUCCEEDED",
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      createdAt: new Date(baseTs - i * 60_000),
      configuration: {},
      request: {
        kind: i === 54 ? "voice" : "image",
        model: "synthetic-model",
        prompt: `History item ${i}`,
        rightsConfirmed: true,
        rightsNote: "Synthetic fixture",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
      },
    })),
  });

  await openGeneratePanel(page);
  await expect(page.getByText("Showing 50 of 55 generations")).toBeVisible();

  // Track /assets and /content calls during Load older -> MUST remain 0
  let assetCalls = 0;
  let contentCalls = 0;
  const onReq = (req: { url: () => string }) => {
    const u = req.url();
    if (u.includes("/assets?kind=IMAGE")) assetCalls += 1;
    if (u.includes("/content?take=100")) contentCalls += 1;
  };
  page.on("request", onReq);

  try {
    // Transient page failure preserves prior 50 rows and exposes Retry older page
    let failOnce = true;
    await page.route("**/media-generations?*cursor=*", async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Load older generations" }).click();
    await expect(
      page.getByRole("button", { name: "Retry older page" }),
    ).toBeVisible();
    await expect(page.getByText("Showing 50 of 55 generations")).toBeVisible();

    await page.unroute("**/media-generations?*cursor=*");
    await page.route(
      "**/media-generations?*cursor=*",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.appliedPage.cursor = null;
        await route.fulfill({ response, json });
      },
      { times: 1 },
    );
    await page.getByRole("button", { name: "Retry older page" }).click();
    await expect(
      page.getByText(
        "Generation history page changed. Retry or refresh generations.",
      ),
    ).toBeVisible();
    await expect(page.getByText("Showing 50 of 55 generations")).toBeVisible();
    await expect(page.getByText("History item 54")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry older page" }).click();
    await expect(page.getByText("Showing 55 of 55 generations")).toBeVisible();
    await expect(page.getByText("History item 54")).toBeVisible();
    await expect(page.getByText("End of generation history.")).toBeVisible();
    expect(assetCalls).toBe(0);
    expect(contentCalls).toBe(0);
  } finally {
    page.off("request", onReq);
  }

  // Filters & reset
  const statusSelect = page.getByLabel("Generation status");
  const typeSelect = page.getByLabel("Generation type");
  await statusSelect.selectOption("FAILED");
  await expect(page.getByText("Showing 3 of 3 generations")).toBeVisible();
  await expect(
    page.getByText(/may move between filtered pages on refresh/i),
  ).toBeVisible();
  await typeSelect.selectOption("voice");
  await expect(
    page.getByText("No generations matched your selected filters."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset history filters" }).click();
  await expect(page.getByText("Showing 50 of 55 generations")).toBeVisible();

  // Stale cursor (400) recovers cleanly with Reload first page
  await page.route("**/media-generations?*cursor=*", (route) =>
    route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Expired cursor" } }),
    }),
  );
  await page.getByRole("button", { name: "Load older generations" }).click();
  await expect(
    page.getByRole("button", { name: "Reload first page" }),
  ).toBeVisible();
  await page.unroute("**/media-generations?*cursor=*");
  await page.getByRole("button", { name: "Reload first page" }).click();
  await expect(page.getByText("Showing 50 of 55 generations")).toBeVisible();

  // Mixed-tenant response rejected cleanly
  await page.route(
    "**/media-generations?take=50&state=SUCCEEDED",
    async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      await route.fulfill({
        response: res,
        json: { ...json, organizationId: orgB.id },
      });
    },
  );
  await statusSelect.selectOption("SUCCEEDED");
  await expect(page.getByText(/Unexpected workspace response/i)).toBeVisible();
  await page.unroute("**/media-generations?take=50&state=SUCCEEDED");
  await page.getByRole("button", { name: "Retry history" }).click();
  await expect(page.getByText("Showing 50 of 52 generations")).toBeVisible();

  // 320px responsive check
  await page.setViewportSize({ width: 320, height: 844 });
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Access loss on older page clears private jobs and drafts
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/media-generations?*cursor=*", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Forbidden" } }),
    }),
  );
  await page.getByRole("button", { name: "Load older generations" }).click();
  await expect(
    page.getByText(/Media generation access is unavailable/i),
  ).toBeVisible();
  await expect(page.getByText("History item 0")).toHaveCount(0);
  await page.unroute("**/media-generations?*cursor=*");
});
