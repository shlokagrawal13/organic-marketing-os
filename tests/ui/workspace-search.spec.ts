import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
const orgs: string[] = [],
  users: string[] = [];
test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});
async function setup(page: Page) {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Search browser workspace" },
  });
  orgs.push(org.id);
  const user = await actor(org.id);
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
  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: user.id,
      title: "Synthetic launch draft",
      body: "Search browser fixture",
      platform: "LinkedIn",
      format: "Text",
    },
  });
  await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Synthetic launch campaign",
      goal: "Browser fixture",
      audience: "Test audience",
    },
  });
  const asset = await db.asset.create({
    data: {
      organizationId: org.id,
      createdBy: user.id,
      name: "Synthetic launch image.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 3,
      sha256: randomUUID(),
      objectKey: `${org.id}/synthetic-metadata-only.png`,
      tags: ["launch"],
    },
  });
  const open = async () => {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Workspace search", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Workspace search" }),
    ).toBeVisible();
  };
  const search = async () => {
    await page.getByLabel("Search this workspace").fill("launch");
    await page
      .getByRole("button", { name: "Search workspace", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "3 results shown" }),
    ).toBeVisible();
  };
  return { org, user, content, asset, open, search };
}

async function savedPreparation(w: Awaited<ReturnType<typeof setup>>) {
  return db.publicationIntent.create({
    data: {
      organizationId: w.org.id,
      contentId: w.content.id,
      contentRevision: 1,
      platform: "YouTube",
      createdBy: w.user.id,
      requestKey: randomUUID(),
      requestHash: "synthetic-internal-hash",
      status: "INVALIDATED",
      snapshot: {
        title: "Saved aurora preparation",
        body: "Frozen browser fixture",
      },
    },
  });
}

test("publication search opens the exact frozen preparation without publishing and links to current content", async ({
  page,
}) => {
  const w = await setup(page),
    intent = await savedPreparation(w);
  await db.contentItem.update({
    where: { id: w.content.id },
    data: { title: "Current changed title", revision: 2 },
  });
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      request.url().includes("/publication-intents")
    )
      mutations.push(request.method());
  });
  await page.goto("/");
  await w.open();
  await page.getByLabel("Search this workspace").fill("aurora");
  await page.getByLabel("Search type").selectOption("publication");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 results shown" }),
  ).toBeVisible();
  const preparationResult = page.getByRole("button", {
    name: "Saved aurora preparation",
    exact: true,
  });
  await preparationResult.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Publication preparation", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Publication preparation", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("heading", {
      name: "Saved aurora preparation",
      exact: true,
    }),
  ).toBeVisible();
  const panel = page.getByRole("region", {
    name: "Publication preparation details",
  });
  await expect(panel).toContainText(intent.id);
  await expect(panel).toContainText("INVALIDATED");
  await expect(panel).toContainText(
    "not evidence of a successful external post",
  );
  await page.screenshot({
    path: "test-results/publication-search-detail.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".sidebar")).not.toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/publication-search-mobile.png",
    fullPage: true,
  });
  await page.keyboard.press("Shift+Tab");
  await expect(
    page.getByRole("button", { name: "Back to search results" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Saved aurora preparation", exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("Search this workspace")).toHaveValue("aurora");
  await expect(page.getByLabel("Search type")).toHaveValue("publication");
  await page
    .getByRole("button", { name: "Saved aurora preparation", exact: true })
    .click();
  await page.getByRole("button", { name: "Open current content" }).click();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    "Current changed title",
    { timeout: 20000 },
  );
  expect(mutations).toEqual([]);
  expect(
    await db.publicationAttempt.count({ where: { organizationId: w.org.id } }),
  ).toBe(0);
});

test("delayed publication detail cannot reappear after returning to results or switching workspace", async ({
  page,
}) => {
  const w = await setup(page),
    intent = await savedPreparation(w);
  const other = await db.organization.create({
    data: { name: "Empty publication search workspace" },
  });
  orgs.push(other.id);
  await db.membership.create({
    data: { userId: w.user.id, organizationId: other.id, role: "ANALYST" },
  });
  await page.goto("/");
  await page.getByLabel("Active workspace").selectOption(w.org.id);
  await w.open();
  await page.getByLabel("Search this workspace").fill("aurora");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 results shown" }),
  ).toBeVisible();
  const pattern = `**/api/workspaces/${w.org.id}/publication-intents/${intent.id}`;
  for (const leave of ["back", "workspace"]) {
    let release!: () => void, started!: () => void, finished!: () => void;
    const held = new Promise<void>((r) => {
        release = r;
      }),
      requested = new Promise<void>((r) => {
        started = r;
      }),
      fulfilled = new Promise<void>((r) => {
        finished = r;
      });
    await page.route(pattern, async (route) => {
      const response = await route.fetch();
      started();
      await held;
      await route.fulfill({ response });
      finished();
    });
    try {
      await page
        .getByRole("button", { name: "Saved aurora preparation", exact: true })
        .click();
      await requested;
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "Loading publication preparation" }),
      ).toBeVisible();
      if (leave === "back")
        await page
          .getByRole("button", { name: "Back to search results" })
          .click();
      else {
        await page.getByLabel("Active workspace").selectOption(other.id);
        await w.open();
      }
      release();
      await fulfilled;
      await page.unroute(pattern);
      await expect(
        page.getByRole("heading", {
          name: "Publication preparation",
          exact: true,
        }),
      ).toHaveCount(0);
      if (leave === "back")
        await expect(page.getByLabel("Search this workspace")).toHaveValue(
          "aurora",
        );
      else {
        await expect(page.getByLabel("Search this workspace")).toHaveValue("");
        await expect(
          page.getByRole("button", {
            name: "Saved aurora preparation",
            exact: true,
          }),
        ).toHaveCount(0);
      }
    } finally {
      release();
    }
  }
});
test("Campaign creation: one pending write, validation retry, uncertain result and denied draft clearing", async ({
  page,
}) => {
  const w = await setup(page);
  await db.campaign.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      organizationId: w.org.id,
      name: "Creation fixture " + i,
      audience: "Test audience",
      goal: "Fixture",
    })),
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Campaigns", exact: true })
    .click();
  const open = page.getByRole("button", { name: "New campaign", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Create a campaign" });
  const name = dialog.getByLabel("Campaign name");
  const goal = dialog.getByLabel("Goal", { exact: true });
  const submit = dialog.getByRole("button", {
    name: "Create campaign",
    exact: true,
  });
  await name.fill("Sensitive draft");
  await goal.fill("Test campaign");
  let posts = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/workspaces/${w.org.id}/campaigns`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    if (posts === 1) await gate;
    await route.fulfill({
      status: posts === 1 ? 400 : posts === 2 ? 503 : 403,
      json: { error: { message: "Hidden error" } },
    });
  });
  await submit.click();
  try {
    await expect.poll(() => posts).toBe(1);
    await expect(name).toBeDisabled();
    await expect(goal).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Close campaign dialog" }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await dialog
      .locator("form")
      .evaluate((f) => (f as HTMLFormElement).requestSubmit());
  } finally {
    release();
  }
  await expect(dialog.getByRole("alert")).toContainText(
    "Check the campaign details",
  );
  await expect(name).toHaveValue("Sensitive draft");
  expect(posts).toBe(1);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Could not confirm creation",
  );
  await expect(submit).toHaveCount(0);
  await dialog.getByRole("button", { name: "Check campaign list" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Load more campaigns" }),
  ).toBeVisible();
  await open.click();
  await expect(name).toHaveValue("");
  expect(posts).toBe(2);
  await name.fill("Denied draft");
  await goal.fill("No access");
  await submit.click();
  await expect(page.getByText("Campaign access is unavailable.")).toBeVisible();
  await expect(page.locator('input[name="name"]')).toHaveValue("");
  await expect(page.getByText("Hidden error")).toHaveCount(0);
  await expect(open).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Load more campaigns" }),
  ).toHaveCount(0);
  expect(posts).toBe(3);
});

test("Direct campaign: reject unrelated results, distinguish denial from empty, and retry only reads", async ({
  page,
}) => {
  const w = await setup(page);
  await page.goto("/");
  await w.open();
  await w.search();
  const endpoint = `**/api/workspaces/${w.org.id}/campaigns/*`;
  let reads = 0;
  await page.route(endpoint, async (route) => {
    expect(route.request().method()).toBe("GET");
    reads++;
    if (reads === 3)
      return route.fulfill({
        status: 404,
        json: { error: { message: "hidden campaign diagnostic" } },
      });
    if (reads > 3) return route.continue();
    const response = await route.fetch();
    const campaign = await response.json();
    return route.fulfill({
      json: {
        ...campaign,
        ...(reads === 1 ? { organizationId: "another" } : { id: "another" }),
        name: "Other private campaign",
      },
    });
  });
  await page
    .getByRole("button", { name: "Synthetic launch campaign", exact: true })
    .click();
  const retry = page.getByRole("button", { name: "Retry campaigns" });
  const campaignAlert = page.locator(".content-workspace").getByRole("alert");
  for (let count = 1; count <= 2; count++) {
    await expect(campaignAlert).toHaveText(
      "Could not load campaigns. Try again.",
    );
    await expect(page.getByText("Other private campaign")).toHaveCount(0);
    await expect(page.getByText("Start with a shared goal")).toHaveCount(0);
    expect(reads).toBe(count);
    await retry.click();
  }
  await expect(campaignAlert).toHaveText("Campaign access is unavailable.");
  await expect(page.getByText("hidden campaign diagnostic")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "New campaign", exact: true }),
  ).toBeDisabled();
  await retry.click();
  await expect(
    page.getByRole("heading", {
      name: "Synthetic launch campaign",
      exact: true,
    }),
  ).toBeVisible();
  expect(reads).toBe(4);
  await expect(retry).toHaveCount(0);
});

test("workspace search opens saved content, campaigns and assets and preserves unsaved-change confirmation", async ({
  page,
}) => {
  const w = await setup(page);
  await page.goto("/");
  await w.open();
  await w.search();
  await page.screenshot({
    path: "test-results/workspace-search-desktop.png",
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Synthetic launch draft", exact: true })
    .click();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    "Synthetic launch draft",
  );
  await page
    .getByLabel("Content title", { exact: true })
    .fill("Unsaved search draft");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace search", exact: true })
    .click();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    "Unsaved search draft",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await w.open();
  await w.search();
  await page
    .getByRole("button", { name: "Synthetic launch campaign", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Synthetic launch campaign",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Show all campaigns" }),
  ).toBeVisible();
  await w.open();
  await w.search();
  // The card waits for both protected reads. Verify each before checking the DOM.
  const reads = [w.asset.id, "status"].map((id) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname ===
          "/api/workspaces/" + w.org.id + "/assets/" + id,
    ),
  );
  await page
    .getByRole("button", { name: "Synthetic launch image.png", exact: true })
    .click();
  const [asset, status] = await Promise.all(reads);
  expect(asset.status()).toBe(200);
  expect(status.status()).toBe(200);
  expect((await asset.json()).id).toBe(w.asset.id);
  await expect(page.locator(".asset-card")).toHaveCount(1);
  await expect(page.locator(".asset-card")).toContainText(
    "Synthetic launch image.png",
  );
  await expect(
    page.getByRole("button", { name: "Show all assets" }),
  ).toBeVisible();
  await w.open();
  await page.getByLabel("Search this workspace").fill("unmatchedneedle");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByText(
      "No matching records. Try different words or include archived items.",
    ),
  ).toBeVisible();
  await w.search();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".sidebar")).not.toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/workspace-search-mobile.png",
    fullPage: true,
  });
});
test("search ignores delayed responses after workspace switch and recovers from request errors", async ({
  page,
}) => {
  const w = await setup(page);
  const other = await db.organization.create({
    data: { name: "Empty search workspace" },
  });
  orgs.push(other.id);
  await db.membership.create({
    data: { userId: w.user.id, organizationId: other.id, role: "ANALYST" },
  });
  await page.goto("/");
  await page.getByLabel("Active workspace").selectOption(w.org.id);
  await w.open();
  let release!: () => void, started!: () => void, finished!: () => void;
  const fulfilled = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  const pattern = `**/api/workspaces/${w.org.id}/search?*`;
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    started();
    await held;
    await route.fulfill({ response });
    finished();
  });
  try {
    await page.getByLabel("Search this workspace").fill("launch");
    await page
      .getByRole("button", { name: "Search workspace", exact: true })
      .click();
    await requested;
    await page.getByLabel("Active workspace").selectOption(other.id);
    await w.open();
    release();
    await fulfilled;
    await page.unroute(pattern);
    await expect(page.getByLabel("Search this workspace")).toHaveValue("");
    await expect(
      page.getByText("Synthetic launch draft", { exact: true }),
    ).toHaveCount(0);
    await page.route(`**/api/workspaces/${other.id}/search?*`, (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Synthetic search unavailable" },
        }),
      }),
    );
    await page.getByLabel("Search this workspace").fill("launch");
    await page
      .getByRole("button", { name: "Search workspace", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Synthetic search unavailable" }),
    ).toContainText("Synthetic search unavailable");
    await page.unroute(`**/api/workspaces/${other.id}/search?*`);
    await page
      .getByRole("button", { name: "Search workspace", exact: true })
      .click();
    await expect(
      page.getByText(
        "No matching records. Try different words or include archived items.",
      ),
    ).toBeVisible();
  } finally {
    release();
  }
});

test("delayed searched content cannot replace a newer unsaved draft", async ({
  page,
}) => {
  const w = await setup(page);
  await page.goto("/");
  await w.open();
  await w.search();
  let release!: () => void, started!: () => void, finished!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  const fulfilled = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const pattern = `**/api/workspaces/${w.org.id}/content/${w.content.id}`;
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    started();
    await held;
    await route.fulfill({ response });
    finished();
  });
  try {
    await page
      .getByRole("button", { name: "Synthetic launch draft", exact: true })
      .click();
    await requested;
    await page.getByRole("button", { name: "New draft", exact: true }).click();
    await page
      .getByLabel("Content title", { exact: true })
      .fill("Keep my new draft");
    release();
    await fulfilled;
    await page.unroute(pattern);
    await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
      "Keep my new draft",
    );
    await expect(
      page.getByText("Unsaved changes", { exact: true }),
    ).toBeVisible();
    page.once("dialog", (dialog) => dialog.dismiss());
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Workspace search", exact: true })
      .click();
    await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
      "Keep my new draft",
    );
  } finally {
    release();
  }
});

test("research search opens an exact older record without writing and respects workspace changes", async ({
  page,
}) => {
  const w = await setup(page);
  const older = await db.researchRecord.create({
    data: {
      organizationId: w.org.id,
      createdBy: w.user.id,
      title: "Synthetic aurora observation",
      category: "AUDIENCE",
      temporalScope: "HISTORICAL",
      summary: "Saved observation with a unique nebula term",
      authorizedSource: true,
      updatedAt: new Date("2020-01-01"),
    },
  });
  await db.researchRecord.createMany({
    data: Array.from({ length: 101 }, (_, i) => ({
      organizationId: w.org.id,
      createdBy: w.user.id,
      title: `Newer observation ${i}`,
      category: "AUDIENCE" as const,
      temporalScope: "HISTORICAL" as const,
      summary: "Unrelated research",
      authorizedSource: true,
    })),
  });
  const other = await db.organization.create({
    data: { name: "Other research workspace" },
  });
  orgs.push(other.id);
  await db.membership.create({
    data: { userId: w.user.id, organizationId: other.id, role: "ANALYST" },
  });
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/research") && request.method() !== "GET")
      writes.push(request.method());
  });
  await page.goto("/");
  await w.open();
  await page.getByLabel("Search this workspace").fill("aurora");
  await page.getByLabel("Search type").selectOption("research");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 results shown" }),
  ).toBeVisible();
  await page.getByRole("button", { name: older.title, exact: true }).click();
  const detail = page.getByRole("region", { name: "Research detail" });
  await expect(
    detail.getByRole("heading", { name: older.title }),
  ).toBeVisible();
  await expect(detail).toContainText(
    "Saved observation with a unique nebula term",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByLabel("Active workspace").selectOption(other.id);
  await expect(detail.getByRole("heading", { name: older.title })).toHaveCount(
    0,
  );
  expect(writes).toEqual([]);
});

async function pagedSearch(page: Page) {
  const w = await setup(page);
  await db.contentItem.createMany({
    data: Array.from({ length: 22 }, (_, index) => ({
      organizationId: w.org.id,
      createdBy: w.user.id,
      title: "Paginated " + index,
      body: "Workspace fixture",
      platform: "LinkedIn",
      format: "Text",
    })),
  });
  await page.goto("/");
  await w.open();
  const input = page.getByLabel("Search this workspace");
  await input.fill("Paginated");
  await input.press("Enter");
  const buttons = page.locator(".workspace-search-results button");
  await expect(buttons).toHaveCount(20);
  const more = page.getByRole("button", { name: "Load more results" });
  await more.focus();
  return { w, buttons, more, input };
}
test("UX-01M: keyboard pagination keeps results on temporary failure and focuses the first new match", async ({
  page,
}) => {
  const { w, buttons, more } = await pagedSearch(page);
  const pattern = "**/api/workspaces/" + w.org.id + "/search?*skip=20";
  await page.route(
    pattern,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "Try this page again" } },
      }),
    { times: 1 },
  );
  await more.press("Enter");
  await expect(page.getByText("Try this page again")).toBeVisible();
  await expect(buttons).toHaveCount(20);
  await expect(more).toBeFocused();
  await db.contentItem.create({
    data: {
      organizationId: w.org.id,
      createdBy: w.user.id,
      title: "Paginated newer",
      body: "Workspace fixture",
      platform: "LinkedIn",
      format: "Text",
    },
  });
  await more.press("Enter");
  await expect(buttons).toHaveCount(22);
  await expect(buttons.nth(20)).toBeFocused();
  expect(new Set(await buttons.allTextContents()).size).toBe(22);
  await expect(more).toHaveCount(0);
});
test("UX-01M: losing membership during pagination clears previously loaded matches", async ({
  page,
}) => {
  const { w, buttons, more, input } = await pagedSearch(page);
  await db.membership.deleteMany({
    where: { organizationId: w.org.id, userId: w.user.id },
  });
  const response = page.waitForResponse(
    (r) =>
      r.url().includes("/" + w.org.id + "/search?") &&
      r.url().endsWith("skip=20"),
  );
  await more.press("Enter");
  expect([401, 403, 404]).toContain((await response).status());
  await expect(buttons).toHaveCount(0);
  await expect(more).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(
    page.locator(".workspace-search-panel [role=alert]"),
  ).toBeVisible();
});

async function publicationMatch(page: Page) {
  const w = await setup(page);
  const intent = await savedPreparation(w);
  await page.goto("/");
  await w.open();
  const input = page.getByLabel("Search this workspace");
  await input.fill("aurora");
  await input.press("Enter");
  const match = page.getByRole("button", {
    name: "Saved aurora preparation",
    exact: true,
  });
  await expect(match).toBeVisible();
  return { w, intent, input, match };
}

test("UX-01N: revoked preparation access clears cached search matches and restores input focus", async ({
  page,
}) => {
  const { w, input, match } = await publicationMatch(page);
  await db.membership.deleteMany({
    where: { organizationId: w.org.id, userId: w.user.id },
  });
  await match.press("Enter");
  await expect(
    page.locator(".workspace-search-panel [role=alert]"),
  ).toContainText("no longer available");
  await expect(match).toHaveCount(0);
  await expect(page.locator(".workspace-search-results li")).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("aurora");
  await expect(
    page.getByRole("button", { name: "Retry preparation" }),
  ).toHaveCount(0);
});

test("UX-01N: preparation retry only opens the requested workspace record after valid reads", async ({
  page,
}) => {
  const { w, intent, match } = await publicationMatch(page);
  const path =
    "**/api/workspaces/" + w.org.id + "/publication-intents/" + intent.id;
  const requests: string[] = [];
  const invalid = [
    { organizationId: randomUUID() },
    { id: randomUUID() },
    { contentId: "../other" },
    { contentRevision: 0 },
  ];
  await page.route(path, async (route) => {
    requests.push(route.request().method());
    if (requests.length === 1) return route.fulfill({ status: 503, json: {} });
    const patch = invalid[requests.length - 2];
    if (!patch) return route.continue();
    return route.fulfill({
      json: {
        ...intent,
        ...patch,
        snapshot: { title: "Do not display this record" },
      },
    });
  });
  await match.press("Enter");
  const retry = page.getByRole("button", { name: "Retry preparation" });
  const open = page.getByRole("button", { name: "Open current content" });
  const panel = page.getByRole("region", {
    name: "Publication preparation details",
  });
  await expect(panel).toContainText("Could not load");
  for (const _ of invalid) {
    await retry.press("Enter");
    await expect(retry).toBeVisible();
    await expect(panel).toContainText("Could not verify");
    await expect(panel).not.toContainText("Do not display this record");
    await expect(open).toHaveCount(0);
  }
  await retry.press("Enter");
  await expect(open).toBeVisible();
  await expect(panel).toContainText(intent.id);
  await expect(
    panel.getByRole("heading", {
      name: "Publication preparation",
      exact: true,
    }),
  ).toBeFocused();
  expect(requests).toEqual(Array(invalid.length + 2).fill("GET"));
});

test("UX-01O: malformed search pages preserve verified matches and keyboard retry", async ({
  page,
}) => {
  const { w, buttons, more } = await pagedSearch(page);
  await page.route(
    "**/api/workspaces/" + w.org.id + "/search?*skip=20",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.items[0].status = null;
      await route.fulfill({ response, json: data });
    },
    { times: 1 },
  );
  await more.press("Enter");
  await expect(
    page.getByText("Search results unavailable. Try again."),
  ).toBeVisible();
  await expect(buttons).toHaveCount(20);
  await expect(more).toBeFocused();
  await more.press("Enter");
  await expect(buttons).toHaveCount(22);
  await expect(buttons.nth(20)).toBeFocused();
});

test("Campaign directory: retry keeps rows, focus follows append and denial clears private results", async ({
  page,
}) => {
  const w = await setup(page);
  await db.campaign.createMany({
    data: Array.from({ length: 50 }, (_, i) => ({
      organizationId: w.org.id,
      name: "Directory item " + i,
      audience: "Test audience",
      goal: "Fixture",
      createdAt: new Date(2020, 0, 1, 0, i),
    })),
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Campaigns", exact: true })
    .click();
  const rows = page.locator(".campaign-grid h2");
  await expect(rows).toHaveCount(25);
  let requests = 0;
  await page.route("**/campaigns/directory/page?after=*", async (route) => {
    requests++;
    if (requests === 2) return route.continue();
    await route.fulfill({
      status: requests === 1 ? 503 : 403,
      json: { message: "Unavailable" },
    });
  });
  const more = page.getByRole("button", { name: "Load more campaigns" });
  await more.click();
  await expect(
    page.getByText("Could not load more campaigns. Try again."),
  ).toBeVisible();
  await expect(rows).toHaveCount(25);
  await page.getByRole("button", { name: "Retry more campaigns" }).click();
  await expect(rows).toHaveCount(50);
  await expect(rows.nth(25)).toBeFocused();
  await expect(rows.nth(25)).toHaveText("Directory item 25");
  await more.click();
  await expect(page.getByText("Campaign access is unavailable.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await expect(more).toHaveCount(0);
  await page.getByRole("button", { name: "Retry campaigns" }).click();
  await expect(rows).toHaveCount(25);
});

test("Editor campaign: preserve a linked campaign beyond 100, page without duplicates and save a different older link", async ({
  page,
}) => {
  const w = await setup(page);
  const ids = Array.from({ length: 102 }, () => randomUUID());
  await db.campaign.createMany({
    data: ids.map((id, i) => ({
      id,
      organizationId: w.org.id,
      name: "Archive " + i,
      goal: "Fixture",
      audience: "Test",
      createdAt: new Date(2020, 0, 1, 0, i),
    })),
  });
  await db.contentItem.update({
    where: { id: w.content.id },
    data: { campaignId: ids[0] },
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Synthetic launch draft", exact: true })
    .click();
  const picker = page.getByRole("combobox", { name: "Campaign", exact: true });
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue(ids[0]!);
  await expect(picker.locator("option:checked")).toHaveText("Archive 0");
  const more = page.getByRole("button", { name: "Load more campaigns" });
  await page.route(
    "**/campaigns/directory/page?after=*",
    (route) => route.fulfill({ status: 503, json: { message: "Unavailable" } }),
    { times: 1 },
  );
  await more.click();
  await expect(picker).toHaveValue(ids[0]!);
  await page.getByRole("button", { name: "Retry more campaigns" }).click();
  await expect(picker.locator("option")).toHaveCount(52);
  await expect(picker).toBeFocused();
  for (let i = 0; i < 3; i++) await more.click();
  await expect(more).toHaveCount(0);
  await expect(picker.locator("option")).toHaveCount(104);
  await expect(picker.locator("option:checked")).toHaveText("Archive 0");
  await picker.selectOption(ids[1]!);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Draft saved.", { exact: true })).toBeVisible();
  expect(
    (await db.contentItem.findUniqueOrThrow({ where: { id: w.content.id } }))
      .campaignId,
  ).toBe(ids[1]);
});

test("Editor campaign: denial clears names, retry verifies the saved link without writing", async ({
  page,
}) => {
  const w = await setup(page);
  const linked = await db.campaign.findFirstOrThrow({
    where: { organizationId: w.org.id },
  });
  await db.contentItem.update({
    where: { id: w.content.id },
    data: { campaignId: linked.id },
  });
  await db.campaign.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      organizationId: w.org.id,
      name: "Private option " + i,
      goal: "Fixture",
      audience: "Test",
    })),
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Synthetic launch draft", exact: true })
    .click();
  const picker = page.getByRole("combobox", { name: "Campaign", exact: true });
  await expect(picker).toBeEnabled();
  await page.route("**/campaigns/directory/page?after=*", (route) =>
    route.fulfill({ status: 403, json: { message: "Private error" } }),
  );
  await page.getByRole("button", { name: "Load more campaigns" }).click();
  await expect(page.getByText("Campaign access is unavailable.")).toBeVisible();
  await expect(picker).toBeDisabled();
  await expect(picker).not.toContainText("Private option");
  await expect(picker.locator("option:checked")).toHaveText(
    "Linked campaign unavailable",
  );
  await page.getByRole("button", { name: "Retry campaign options" }).click();
  await expect(picker).toBeEnabled();
  await expect(picker).toHaveValue(linked.id);
  expect(
    (await db.contentItem.findUniqueOrThrow({ where: { id: w.content.id } }))
      .revision,
  ).toBe(w.content.revision);
});

test("Campaign retry after a lost response creates one campaign and one audit entry", async ({
  page,
}) => {
  const w = await setup(page);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Campaigns", exact: true })
    .click();
  await page.getByRole("button", { name: "New campaign", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create a campaign" });
  const name = dialog.getByLabel("Campaign name");
  await name.fill("Retry delivery");
  await dialog
    .getByLabel("Goal", { exact: true })
    .fill("Recover one submission");
  const bodies: string[] = [];
  await page.route(`**/api/workspaces/${w.org.id}/campaigns`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    bodies.push(route.request().postData()!);
    if (bodies.length !== 1) return route.continue();
    const saved = await route.fetch();
    expect(saved.status()).toBe(201);
    await route.fulfill({
      status: 503,
      json: { error: { message: "Private server detail" } },
    });
  });
  await dialog
    .getByRole("button", { name: "Create campaign", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Could not confirm creation",
  );
  await expect(name).toBeDisabled();
  await expect(dialog.getByText("Private server detail")).toHaveCount(0);
  expect(bodies).toHaveLength(1);
  await dialog.getByRole("button", { name: "Retry same request" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Retry delivery", { exact: true }).first(),
  ).toBeVisible();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  expect(JSON.parse(bodies[0]!).requestKey).toBeTruthy();
  const rows = await db.campaign.findMany({
    where: { organizationId: w.org.id, name: "Retry delivery" },
  });
  expect(rows).toHaveLength(1);
  expect(
    await db.auditLog.count({
      where: {
        organizationId: w.org.id,
        entityId: rows[0]!.id,
        action: "campaign.created",
      },
    }),
  ).toBe(1);
});

test("Campaign retry blocks conflicting and mismatched confirmations", async ({
  page,
}) => {
  const w = await setup(page);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Campaigns", exact: true })
    .click();
  await page.getByRole("button", { name: "New campaign", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create a campaign" });
  await dialog.getByLabel("Campaign name").fill("Conflicting campaign");
  await dialog.getByLabel("Goal", { exact: true }).fill("Check response");
  let posts = 0;
  await page.route(`**/api/workspaces/${w.org.id}/campaigns`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    if (posts === 1)
      return route.fulfill({
        status: 201,
        json: {
          ...route.request().postDataJSON(),
          id: randomUUID(),
          organizationId: randomUUID(),
        },
      });
    await route.fulfill({
      status: 409,
      json: { error: { message: "Private conflict" } },
    });
  });
  await dialog
    .getByRole("button", { name: "Create campaign", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Could not confirm creation",
  );
  const retry = dialog.getByRole("button", { name: "Retry same request" });
  await retry.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Check the campaign list before starting again",
  );
  await expect(retry).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Check campaign list" }),
  ).toBeEnabled();
  await expect(dialog.getByText("Private conflict")).toHaveCount(0);
  expect(posts).toBe(2);
});
