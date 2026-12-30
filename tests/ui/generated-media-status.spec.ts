import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

async function setup(page: Page) {
  const headers = { "X-Requested-With": "MarketingOS" };
  const signup = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Settings QA",
      email: `settings-${randomUUID()}@example.test`,
      password: "Isolated browser password 123",
    },
  });
  expect(signup.status()).toBe(201);
  const created = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Generation settings", timezone: "Asia/Kolkata" },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  return id as string;
}

async function openForm(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  const prompt = page.getByLabel("Describe your media");
  await prompt.fill("Preserve this draft");
  await page.getByLabel("Generation rights note").fill("Synthetic rights note");
  await page
    .getByLabel("I have the rights and consent needed for this generation.")
    .check();
  const consent = page.getByLabel(
    "I accept this estimate and the credit charge shown above.",
  );
  await consent.check();
  const start = page.getByRole("button", {
    name: "Start generation",
    exact: true,
  });
  await expect(start).toBeEnabled();

  return { prompt, consent, start };
}

test("unverified generation settings withdraw consent and recover without submitting", async ({
  page,
}) => {
  const id = await setup(page);
  let malformed = false;
  let writes = 0;
  await page.route(
    `**/workspaces/${id}/media-generations/status`,
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (malformed) json.workerOnline = "false";
      await route.fulfill({ response, json });
    },
  );
  await page.route(`**/workspaces/${id}/media-generations`, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    return route.fulfill({ status: 409, json: {} });
  });
  const { prompt, consent, start } = await openForm(page);
  const refresh = page.getByRole("button", { name: "Refresh generations" });
  malformed = true;
  await refresh.click();
  const warning = page.getByText(
    "Generation settings could not be verified. Refresh generations to try again.",
    { exact: true },
  );
  await expect(warning).toBeVisible();
  await expect(start).toHaveCount(0);
  malformed = false;
  await refresh.press("Enter");
  await expect(prompt).toHaveValue("Preserve this draft");
  await expect(warning).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(writes).toBe(0);
});

test("a price change while checking the target cancels submission and requires fresh consent", async ({
  page,
}) => {
  const id = await setup(page);
  const root = `**/workspaces/${id}`;
  const target = {
    id: randomUUID(),
    organizationId: id,
    title: "Price check",
    revision: 1,
    status: "DRAFT",
    scenes: [{ id: "opening", purpose: "Opening" }],
  };
  await page.route(`${root}/content?take=100`, (route) =>
    route.fulfill({ json: { items: [target], total: 1 } }),
  );
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let changed = false;
  await page.route(`${root}/content/${target.id}`, async (route) => {
    changed = true;
    await held;
    await route.fulfill({ json: { item: target } });
  });
  await page.route(`${root}/media-generations/status`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (changed)
      json.models.find(
        (m: { kind: string }) => m.kind === "image",
      ).estimatedCostUsd = 7.1234;
    await route.fulfill({ response, json });
  });
  let writes = 0;
  await page.route(`${root}/media-generations`, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    return route.fulfill({ status: 409, json: {} });
  });
  const { start, consent } = await openForm(page);
  await page.getByLabel("Target content (optional)").selectOption(target.id);
  await page
    .getByRole("combobox", { name: "Target scene", exact: true })
    .selectOption("opening");
  try {
    await start.click();
    await expect(page.getByText(/7\.1234/)).toBeVisible({ timeout: 15000 });
  } finally {
    release();
  }
  await expect(
    page.getByText(
      "Generation settings changed. Review the updated estimate before starting.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(writes).toBe(0);
});

test("a foreign target on the initial page cannot reach the form", async ({
  page,
}) => {
  const id = await setup(page);
  let foreign = true;
  const target = {
    id: randomUUID(),
    revision: 1,
    status: "DRAFT",
    scenes: [{ id: "opening", purpose: "Opening" }],
  };
  await page.route(`**/workspaces/${id}/content?take=100`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...target,
            organizationId: foreign ? randomUUID() : id,
            title: foreign ? "FOREIGN_TARGET_SENTINEL" : "Verified scene",
          },
        ],
        total: 1,
      },
    }),
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  const warning = page.getByText(
    "Generation references could not be verified. Refresh generations to try again.",
    { exact: true },
  );
  await expect(warning).toBeVisible();
  await expect(
    page.getByText("FOREIGN_TARGET_SENTINEL", { exact: false }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Target content (optional)")).toHaveCount(0);
  foreign = false;
  await page.getByRole("button", { name: "Refresh generations" }).click();
  await expect(page.getByLabel("Target content (optional)")).toContainText(
    "Verified scene",
  );
  await expect(warning).toHaveCount(0);
});

test("a duplicate scene in the fresh draft stops the generation before submission", async ({
  page,
}) => {
  const id = await setup(page);
  const root = `**/workspaces/${id}`;
  const scene = { id: "opening", purpose: "Opening" };
  const target = {
    id: randomUUID(),
    organizationId: id,
    title: "Draft check",
    revision: 1,
    status: "DRAFT",
    scenes: [scene],
  };
  await page.route(`${root}/content?take=100`, (route) =>
    route.fulfill({ json: { items: [target], total: 1 } }),
  );
  await page.route(`${root}/content/${target.id}`, (route) =>
    route.fulfill({
      json: {
        item: {
          ...target,
          scenes: [scene, { ...scene, purpose: "Duplicate" }],
        },
      },
    }),
  );
  let writes = 0;
  await page.route(`${root}/media-generations`, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    return route.fulfill({ status: 409, json: {} });
  });
  const { start, prompt } = await openForm(page);
  await page.getByLabel("Target content (optional)").selectOption(target.id);
  await page
    .getByRole("combobox", { name: "Target scene", exact: true })
    .selectOption(scene.id);
  await start.click();
  await expect(
    page
      .getByText(
        "The draft contains duplicate scene identifiers. Fix the draft before continuing.",
        { exact: true },
      )
      .first(),
  ).toBeVisible();
  await expect(start).toBeDisabled();
  await expect(prompt).toHaveValue("Preserve this draft");
  expect(writes).toBe(0);
});
