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

test("Self-initiated attach advances target revision only for matching draft/revision while external edits, deleted scenes, rapid selection changes, and late responses stay protected", async ({
  page,
}) => {
  const { org, owner, openGeneratePanel } = await setup(page);
  await page.route(`**/workspaces/${org.id}/media-generations/status`, (r) =>
    r.fulfill({
      json: {
        workerOnline: true,
        storageConfigured: true,
        billingMode: "credits",
        models: [
          {
            kind: "image",
            model: "synthetic-image-1",
            estimatedCostUsd: 0.04,
            credits: 4,
            options: {
              sizes: ["1024x1024"],
              qualities: ["medium"],
              backgrounds: ["opaque"],
            },
          },
          {
            kind: "voice",
            model: "synthetic-voice-1",
            estimatedCostUsd: 0.02,
            credits: 2,
            options: {
              voices: ["alloy"],
              responseFormats: ["wav"],
              speed: { min: 0.5, max: 2, step: 0.25 },
            },
          },
        ],
      },
    }),
  );

  const draft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Attach Chain Draft",
      platform: "Instagram",
      format: "Video",
      hook: "Chain hook",
      body: "Chain body",
      cta: "Learn more",
      createdBy: owner.id,
      scenes: [
        {
          id: "opening",
          purpose: "Introduce idea",
          duration: 2,
          voiceover: "Line 1",
          visual: "Visual 1",
          onScreenText: "Text 1",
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
  const otherDraft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Other Draft Rapid Switch",
      platform: "Instagram",
      format: "Video",
      hook: "Other hook",
      body: "Other body",
      cta: "Learn more",
      createdBy: owner.id,
      scenes: [
        {
          id: "other-scene",
          purpose: "Other scene",
          duration: 2,
          voiceover: "Line 2",
          visual: "Visual 2",
          onScreenText: "Text 2",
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
  const asset = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Generated image ready",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `chain-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/chain-img.png`,
      createdBy: owner.id,
    },
  });
  const imageJob = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "SUCCEEDED",
      assetId: asset.id,
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      configuration: {},
      request: {
        kind: "image",
        model: "synthetic-image-1",
        prompt: "Chain image job",
        rightsConfirmed: true,
        rightsNote: "Synthetic fixture",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
        target: {
          contentId: draft.id,
          revision: 1,
          sceneId: "opening",
          component: "visual",
        },
      },
    },
  });

  const postedTargets: Array<{ contentId: string; revision: number }> = [];
  await page.route(`**/workspaces/${org.id}/media-generations`, async (r) => {
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      if (body?.request?.target) {
        postedTargets.push({
          contentId: body.request.target.contentId,
          revision: body.request.target.revision,
        });
      }
      await r.fulfill({
        status: 201,
        json: {
          id: randomUUID(),
          state: "QUEUED",
          organizationId: org.id,
          requestKey: body.requestKey,
          actualCostUsd: null,
          quotedCredits: body.maxCredits,
          createdAt: new Date().toISOString(),
          request: { sourceAssetIds: [], options: {}, ...body.request },
        },
      });
      return;
    }
    await r.continue();
  });

  await openGeneratePanel();
  await page.getByLabel("Target content (optional)").selectOption(draft.id);
  await page.getByLabel("Target scene").selectOption("opening");
  await expect(page.getByText(/Targets revision 1\./)).toBeVisible();

  // Attach succeeds -> DB moves revision 1 -> 2. Target MUST advance to revision 2 cleanly!
  await page.getByRole("button", { name: "Attach to saved scene" }).click();
  await expect(page.getByText("Attached at revision 2")).toBeVisible();
  await expect(page.getByText(/Targets revision 2\./)).toBeVisible();

  // Switch to voice and submit -> MUST send POST with revision 2 (no false stale block!)
  await page.getByLabel("Media to generate").selectOption("voice");
  await page.getByLabel("Narration text").fill("Chain voice narration");
  await page
    .getByLabel("Generation rights note")
    .fill("Synthetic chain test rights");
  await page
    .getByRole("checkbox", { name: /I have the rights and consent/ })
    .check();
  await page.getByRole("checkbox", { name: /I accept this estimate/ }).check();
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await expect.poll(() => postedTargets.length).toBe(1);
  expect(postedTargets[0]).toEqual({ contentId: draft.id, revision: 2 });

  // External revision bump 2 -> 3 MUST still block voice submit with 0 additional POSTs!
  await db.contentItem.update({
    where: { id: draft.id },
    data: { revision: 3 },
  });
  await page.getByLabel("Narration text").fill("Blocked after external edit");
  await page.getByRole("checkbox", { name: /I accept this estimate/ }).check();
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await expect(
    page
      .locator("form")
      .getByRole("alert")
      .filter({ hasText: /updated to revision 3/i }),
  ).toBeVisible();
  expect(postedTargets.length).toBe(1);

  // Rapid selection switch to otherDraft clears stale alert & stays pinned on otherDraft
  await page
    .getByLabel("Target content (optional)")
    .selectOption(otherDraft.id);
  await page.getByLabel("Target scene").selectOption("other-scene");
  await expect(page.getByText(/Targets revision 1\./)).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: /updated to revision 3/i }),
  ).toHaveCount(0);

  // Concurrent external edit right after self-attach keeps stale protection armed & locks dropdown during attach
  const lateAsset = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Late attach image",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `late-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/late-img.png`,
      createdBy: owner.id,
    },
  });
  const lateJob = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "SUCCEEDED",
      assetId: lateAsset.id,
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      configuration: {},
      request: {
        kind: "image",
        model: "synthetic-image-1",
        prompt: "Late attach job",
        rightsConfirmed: true,
        rightsNote: "Synthetic fixture",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
        target: {
          contentId: otherDraft.id,
          revision: 1,
          sceneId: "other-scene",
          component: "visual",
        },
      },
    },
  });
  let releaseLateAttach!: () => void;
  const lateGate = new Promise<void>((res) => {
    releaseLateAttach = res;
  });
  await page.route(
    `**/workspaces/${org.id}/media-generations/${lateJob.id}/attach`,
    async (r) => {
      await lateGate;
      // Simulate external edit bumping revision 2 -> 3 concurrently before post-attach verify completes
      await db.contentItem.update({
        where: { id: otherDraft.id },
        data: { revision: 3 },
      });
      await r.fulfill({
        status: 201,
        json: {
          organizationId: org.id,
          generationId: lateJob.id,
          contentId: otherDraft.id,
          revision: 2,
          alreadyAttached: false,
        },
      });
    },
  );
  await page.getByRole("button", { name: "Refresh generations" }).click();
  const lateCard = page.getByRole("article", {
    name: "Generation: Late attach job",
    exact: true,
  });
  await expect(lateCard).toBeVisible();
  await lateCard.getByRole("button", { name: "Attach to saved scene" }).click();
  // Target controls remain locked while attach is pending so selection cannot race
  await expect(page.getByLabel("Target content (optional)")).toBeDisabled();
  releaseLateAttach();
  await expect(
    page
      .locator("form")
      .getByRole("alert")
      .filter({ hasText: /updated to revision 3/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start generation", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText(/Targets revision 1\./)).toBeVisible();
  await page.unroute(
    `**/workspaces/${org.id}/media-generations/${lateJob.id}/attach`,
  );
  expect(imageJob.id).toBeTruthy();
});
