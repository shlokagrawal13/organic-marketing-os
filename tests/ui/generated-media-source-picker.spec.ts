import { test, expect, type Page } from "@playwright/test";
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
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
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

async function setup(page: Page) {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `GM Picker ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);
  await page.context().clearCookies();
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

  // Mock /media-generations/status so imageEdit is enabled cleanly without paid provider calls
  await page.route(`**/workspaces/${org.id}/media-generations/status`, (r) =>
    r.fulfill({
      json: {
        workerOnline: true,
        storageConfigured: true,
        billingMode: "credits",
        models: [
          {
            kind: "image",
            model: "synthetic-image-edit-1",
            estimatedCostUsd: 0.04,
            credits: 4,
            options: {
              sizes: ["1024x1024"],
              qualities: ["medium"],
              backgrounds: ["opaque"],
            },
            imageEdit: {
              estimatedCostUsd: 0.08,
              credits: 8,
              maxSourceImages: 4,
            },
          },
        ],
      },
    }),
  );

  async function openGeneratePanel() {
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

  return { org, owner, openGeneratePanel };
}

test("Generated Media source & target pickers reach 101+ records across zero-match pages, keep selections stable, block stale revisions & archived sources with 0 mutation POSTs, and reflow at 320px", async ({
  page,
}) => {
  const { org, owner, openGeneratePanel } = await setup(page);
  const baseTs = Date.parse("2026-12-20T12:00:00.000Z");

  // Seed 100 newer OVERSIZED (>8 MiB) images + 1 older eligible image (#101)
  const oldestImage = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Oldest Eligible Hero 101",
      mimeType: "image/png",
      bytes: 120_000,
      sha256: randomUUID().replaceAll("-", ""),
      objectKey: `org/${org.id}/oldest-hero.png`,
      createdBy: owner.id,
      createdAt: new Date(baseTs - 200_000),
    },
  });
  await db.asset.createMany({
    data: Array.from({ length: 100 }, (_, i) => ({
      organizationId: org.id,
      kind: "IMAGE",
      name: `Newer Oversized ${i}`,
      mimeType: "image/png",
      bytes: 9 * 1024 * 1024,
      sha256: `${i}-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/big-${i}.png`,
      createdBy: owner.id,
      createdAt: new Date(baseTs + i * 1000),
    })),
  });

  // Seed 100 newer sceneless drafts + 1 older draft with scene (#101)
  const oldestDraft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Oldest Scene Target 101",
      platform: "Instagram",
      format: "Video",
      hook: "Deep archive hook",
      body: "Deep archive synthetic story",
      cta: "Learn more",
      createdBy: owner.id,
      updatedAt: new Date(baseTs - 200_000),
      scenes: [
        {
          id: "scene-101",
          purpose: "Deep archive scene",
          duration: 2,
          voiceover: "Test narration line",
          visual: "Test visual",
          onScreenText: "Archive 101",
          caption: "",
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
    },
  });
  await db.contentItem.createMany({
    data: Array.from({ length: 100 }, (_, i) => ({
      organizationId: org.id,
      title: `Newer Sceneless Draft ${i}`,
      platform: "Instagram",
      format: "Post",
      createdBy: owner.id,
      updatedAt: new Date(baseTs + i * 1000),
      scenes: [],
    })),
  });

  let createPosts = 0;
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      req.url().includes(`/workspaces/${org.id}/media-generations`)
    ) {
      createPosts += 1;
    }
  });

  await openGeneratePanel();

  // First page has 100 oversized images -> zero eligible matches with continuing cursor!
  await expect(
    page.getByText(/No eligible images.*on this page/i),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load more images" }).click();
  await expect(page.getByText("Oldest Eligible Hero 101")).toBeVisible();
  await page
    .getByRole("button", { name: "Select Oldest Eligible Hero 101" })
    .click();
  await expect(
    page
      .getByRole("list", { name: "Selected reference images" })
      .getByText("Oldest Eligible Hero 101"),
  ).toBeVisible();

  // First page has 100 sceneless drafts -> zero matching drafts with continuing cursor!
  await expect(
    page.getByText(/No drafts with scenes on this page/i),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load more content" }).click();
  await page
    .getByLabel("Target content (optional)")
    .selectOption(oldestDraft.id);
  await page.getByLabel("Target scene").selectOption("scene-101");

  // Search images to something unrelated -> selected off-page image remains selected!
  await page.getByLabel("Search reference images").fill("NonexistentTokenXYZ");
  await page.getByRole("button", { name: "Search images" }).click();
  await expect(
    page
      .getByRole("list", { name: "Selected reference images" })
      .getByText("Oldest Eligible Hero 101"),
  ).toBeVisible();

  // Archive image and bump content revision behind the scenes -> submit MUST block with 0 POST mutations!
  await db.asset.update({
    where: { id: oldestImage.id },
    data: { archivedAt: new Date() },
  });
  await db.contentItem.update({
    where: { id: oldestDraft.id },
    data: { revision: 2 },
  });
  await page.getByLabel("Describe your media").fill("Should stay blocked");
  await page.getByLabel("Generation rights note").fill("Synthetic test rights");
  await page
    .getByRole("checkbox", { name: /I have the rights and consent/ })
    .check();
  await page.getByRole("checkbox", { name: /I accept this estimate/ }).check();
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();

  await expect(
    page
      .getByRole("list", { name: "Selected reference images" })
      .getByRole("alert")
      .filter({ hasText: /archived and can no longer be used/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: /updated to revision 2/i }),
  ).toBeVisible();
  expect(createPosts).toBe(0);

  // Verify 320px responsive layout with zero horizontal overflow
  await page.setViewportSize({ width: 320, height: 844 });
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Verify access-loss clears selected sources & target cleanly
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(`**/workspaces/${org.id}/assets?*`, (r) =>
    r.fulfill({ status: 403, json: { error: { message: "Forbidden" } } }),
  );
  await page.getByRole("button", { name: "Clear image search" }).click();
  await expect(
    page.getByText(/Media generation access is unavailable/i),
  ).toBeVisible();
  await expect(page.getByText("Oldest Eligible Hero 101")).toHaveCount(0);
});
