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
    data: { name: `GM Polish ${randomUUID().slice(0, 6)}` },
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

test("Generated Media workflow polish: confirm revision recovery, focus restoration, off-page indicator, history alert buttons outside alert, uncertain requestKey notice, busy labels, safe prompt reuse, and 320px multilingual reflow", async ({
  page,
}) => {
  const { org, owner, openGeneratePanel } = await setup(page);

  const imgA = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Alpha Studio 参考画像",
      mimeType: "image/png",
      bytes: 14000,
      sha256: `a-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/alpha.png`,
      createdBy: owner.id,
    },
  });
  const imgB = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Beta Studio उत्पाद",
      mimeType: "image/png",
      bytes: 15000,
      sha256: `b-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/beta.png`,
      createdBy: owner.id,
    },
  });
  const attachedImg = await db.asset.create({
    data: {
      organizationId: org.id,
      kind: "IMAGE",
      name: "Ready output image",
      mimeType: "image/png",
      bytes: 18000,
      sha256: `r-${randomUUID().replaceAll("-", "")}`.slice(0, 64),
      objectKey: `org/${org.id}/ready.png`,
      createdBy: owner.id,
    },
  });
  const draft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Polish Draft नमस्ते 日本語",
      platform: "Instagram",
      format: "Video",
      hook: "Hook",
      body: "Body",
      cta: "CTA",
      revision: 1,
      scenes: [
        {
          id: "scene-1",
          purpose: "Opening scene",
          duration: 3,
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
      createdBy: owner.id,
    },
  });

  const failedJob = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "FAILED",
      error: "Provider timed out safely",
      quotedCostUsd: 0.02,
      quotedCredits: 2,
      configuration: {},
      request: {
        kind: "voice",
        model: "synthetic-voice-1",
        prompt: "पुनः उपयोग करने योग्य वॉयस प्रॉम्प्ट 日本語",
        rightsConfirmed: true,
        rightsNote: "Synthetic",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
      },
    },
  });
  const succeededJob = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "SUCCEEDED",
      assetId: attachedImg.id,
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      configuration: {},
      request: {
        kind: "image",
        model: "synthetic-image-edit-1",
        prompt: "Attachable output card",
        rightsConfirmed: true,
        rightsNote: "Synthetic",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
        target: {
          contentId: draft.id,
          revision: 1,
          sceneId: "scene-1",
          component: "visual",
        },
      },
    },
  });
  const queuedJob = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "QUEUED",
      // Keep this cancellation fixture out of the live test dispatcher.
      nextAttemptAt: new Date(Date.now() + 60 * 60 * 1000),
      quotedCostUsd: 0.04,
      quotedCredits: 4,
      configuration: {},
      request: {
        kind: "image",
        model: "synthetic-image-edit-1",
        prompt: "Cancelable queued card",
        rightsConfirmed: true,
        rightsNote: "Synthetic",
        sourceAssetIds: [],
        options: {},
        maxCostUsd: 1,
      },
    },
  });

  await openGeneratePanel();

  // 1) Reference images: select two, search away to trigger off-page indicator, verify Up/Down/Remove focus restoration
  await page.getByRole("button", { name: `Select ${imgA.name}` }).click();
  await page.getByRole("button", { name: `Select ${imgB.name}` }).click();
  await page.getByLabel("Search reference images").fill("Beta Studio");
  await page.getByRole("button", { name: "Search images" }).click();
  await expect(
    page
      .getByRole("list", { name: "Selected reference images" })
      .getByText(/Selected from another page or search/),
  ).toBeVisible();

  await page.getByRole("button", { name: `Move ${imgB.name} earlier` }).click();
  await expect(
    page.getByRole("button", { name: `Move ${imgB.name} later` }),
  ).toBeFocused();
  await page.getByRole("button", { name: `Move ${imgB.name} later` }).click();
  await expect(
    page.getByRole("button", { name: `Move ${imgB.name} earlier` }),
  ).toBeFocused();

  await page.getByRole("button", { name: `Remove ${imgA.name}` }).click();
  await expect(
    page.getByRole("button", { name: `Remove ${imgB.name}` }),
  ).toBeFocused();
  await page.getByRole("button", { name: `Remove ${imgB.name}` }).click();
  await expect(page.getByLabel("Search reference images")).toBeFocused();
  await page.getByRole("button", { name: "Clear image search" }).click();

  // 2) Clear target restores focus to Target content select
  await page.getByLabel("Target content (optional)").selectOption(draft.id);
  await page
    .getByRole("combobox", { name: "Target scene" })
    .selectOption("scene-1");
  await expect(page.getByText(/Targets revision 1\./)).toBeVisible();
  await page.getByRole("button", { name: "Clear target" }).click();
  await expect(page.getByLabel("Target content (optional)")).toBeFocused();

  // 3) Stale target explicit "Confirm revision X" button lives OUTSIDE role="alert" and re-reads honestly if bumped again
  await page.getByLabel("Target content (optional)").selectOption(draft.id);
  await page
    .getByRole("combobox", { name: "Target scene" })
    .selectOption("scene-1");
  await db.contentItem.update({
    where: { id: draft.id },
    data: { revision: 2 },
  });
  await page.getByRole("button", { name: "Verify target" }).click();
  const staleAlert = page
    .locator("form")
    .getByRole("alert")
    .filter({ hasText: /updated to revision 2/i });
  await expect(staleAlert).toBeVisible();
  await expect(staleAlert.getByRole("button")).toHaveCount(0);
  // Concurrent bump 2 -> 3 before clicking Confirm revision 2
  await db.contentItem.update({
    where: { id: draft.id },
    data: { revision: 3 },
  });
  await page.getByRole("button", { name: "Confirm revision 2" }).click();
  await expect(
    page
      .locator("form")
      .getByRole("alert")
      .filter({ hasText: /updated to revision 3 \(was revision 1\)/i }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Confirm revision 3" }).click();
  await expect(page.getByText(/Targets revision 3\./)).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: /updated to revision 3/i }),
  ).toHaveCount(0);

  // 4) Uncertain POST displays preserved requestKey notice + read-only Check saved generations + key reuse
  const postKeys: string[] = [];
  let failPost = true;
  await page.route(`**/workspaces/${org.id}/media-generations`, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const body = r.request().postDataJSON();
    postKeys.push(body.requestKey);
    if (failPost) {
      failPost = false;
      return r.fulfill({ status: 500, json: { message: "Temporary error" } });
    }
    return r.fulfill({
      status: 201,
      json: {
        id: randomUUID(),
        organizationId: org.id,
        requestKey: postKeys.length === 2 ? randomUUID() : body.requestKey,
        request: { options: {}, sourceAssetIds: [], ...body.request },
        quotedCredits: body.maxCredits,
        state: "SUCCEEDED",
      },
    });
  });
  await page.getByRole("button", { name: "Clear target" }).click();
  await page.getByLabel("Describe your media").fill("Uncertain retry prompt");
  await page.getByLabel("Generation rights note").fill("Synthetic QA rights");
  await page
    .getByRole("checkbox", { name: /I have the rights and consent/ })
    .check();
  await page.getByRole("checkbox", { name: /I accept this estimate/ }).check();
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await expect(
    page.getByText(/idempotency key is preserved for this exact prompt/i),
  ).toBeVisible();
  let checkHistoryCalls = 0;
  const countGet = (req: import("@playwright/test").Request) => {
    if (
      req.method() === "GET" &&
      req.url().includes(`/workspaces/${org.id}/media-generations?`)
    ) {
      checkHistoryCalls += 1;
    }
  };
  page.on("request", countGet);
  await page.getByRole("button", { name: "Check saved generations" }).click();
  await expect.poll(() => checkHistoryCalls).toBe(1);
  page.off("request", countGet);
  expect(postKeys.length).toBe(1);
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await expect.poll(() => postKeys.length).toBe(2);
  expect(postKeys[1]).toBe(postKeys[0]);
  await expect(
    page.getByText(
      "Generation response was incomplete. Retry safely using the same request key.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Describe your media")).toHaveValue(
    "Uncertain retry prompt",
  );
  await expect(
    page.getByText(/idempotency key is preserved for this exact prompt/i),
  ).toBeVisible();
  expect(postKeys).toHaveLength(2);
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await expect(
    page.getByText("Saved generation found. Status: Ready.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Describe your media")).toHaveValue("");
  expect(postKeys).toEqual([postKeys[0], postKeys[0], postKeys[0]]);
  await expect(
    page.getByText(/idempotency key is preserved for this exact prompt/i),
  ).toHaveCount(0);
  await page.unroute(`**/workspaces/${org.id}/media-generations`);

  // 5) historyError buttons live OUTSIDE role="alert"
  await page.route(`**/workspaces/${org.id}/media-generations?*`, async (r) => {
    await r.fulfill({
      status: 500,
      json: { message: "Temporary history outage" },
    });
  });
  await page.getByLabel("Generation status").selectOption("FAILED");
  const historyAlert = page
    .locator(".generation-history")
    .getByRole("alert")
    .first();
  await expect(historyAlert).toBeVisible();
  await expect(historyAlert.getByRole("button")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Retry history" }),
  ).toBeVisible();
  await page.unroute(`**/workspaces/${org.id}/media-generations?*`);
  await page.getByRole("button", { name: "Retry history" }).click();
  await expect(
    page.getByRole("article", {
      name: `Generation: ${"पुनः उपयोग करने योग्य वॉयस प्रॉम्प्ट 日本語"}`,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Reset history filters" }).click();

  // 6) Safe prompt reuse only on FAILED/CANCELED, resets consents & focuses prompt
  const failedCard = page.getByRole("article", {
    name: "Generation: पुनः उपयोग करने योग्य वॉयस प्रॉम्प्ट 日本語",
  });
  const readyCard = page.getByRole("article", {
    name: "Generation: Attachable output card",
  });
  const queuedCard = page.getByRole("article", {
    name: "Generation: Cancelable queued card",
  });
  await expect(readyCard).toBeVisible();
  await expect(
    queuedCard.getByRole("button", { name: "Cancel generation" }),
  ).toBeVisible();
  await expect(
    readyCard.getByRole("button", { name: "Reuse prompt in form" }),
  ).toHaveCount(0);
  await expect(
    queuedCard.getByRole("button", { name: "Reuse prompt in form" }),
  ).toHaveCount(0);
  await failedCard
    .getByRole("button", { name: "Reuse prompt in form" })
    .click();
  await expect(page.getByLabel("Media to generate")).toHaveValue("voice");
  await expect(page.getByLabel("Narration text")).toHaveValue(
    "पुनः उपयोग करने योग्य वॉयस प्रॉम्प्ट 日本語",
  );
  await expect(page.getByLabel("Narration text")).toBeFocused();
  await expect(
    page.getByRole("checkbox", { name: /I have the rights and consent/ }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: /I accept this estimate/ }),
  ).not.toBeChecked();
  expect(failedJob.id).toBeTruthy();

  // 7) Per-job "Attaching…" and "Canceling…" busy labels while gated
  let releaseAttach!: () => void;
  const attachGate = new Promise<void>((res) => {
    releaseAttach = res;
  });
  await page.route(
    `**/workspaces/${org.id}/media-generations/${succeededJob.id}/attach`,
    async (r) => {
      await attachGate;
      await r.fulfill({
        status: 409,
        json: { message: "Target changed before attach" },
      });
    },
  );
  await readyCard
    .getByRole("button", { name: "Attach to saved scene" })
    .click();
  await expect(
    readyCard.getByRole("button", { name: "Attaching…" }),
  ).toBeDisabled();
  await expect(
    queuedCard.getByRole("button", { name: "Cancel generation" }),
  ).toBeDisabled();
  releaseAttach();
  await expect(
    readyCard.getByRole("button", { name: "Attach to saved scene" }),
  ).toBeEnabled();

  let releaseCancel!: () => void;
  const cancelButton = queuedCard.getByRole("button", {
    name: "Cancel generation",
  });
  const cancelPath =
    "**/workspaces/" +
    org.id +
    "/media-generations/" +
    queuedJob.id +
    "/cancel";
  await page.route(
    cancelPath,
    (r) =>
      r.fulfill({
        json: {
          id: randomUUID(),
          organizationId: org.id,
          state: "CANCELED",
          cancellationRequestedAt: new Date().toISOString(),
        },
      }),
    { times: 1 },
  );
  await cancelButton.click();
  await expect(
    page.getByText(
      "Could not confirm cancellation. Refresh generations to check the saved status.",
    ),
  ).toBeVisible();
  await expect(page.getByText(/Reserved credits were released/i)).toHaveCount(
    0,
  );
  await page.route(
    cancelPath,
    (r) =>
      r.fulfill({
        json: {
          id: queuedJob.id,
          organizationId: org.id,
          state: "SUCCEEDED",
          cancellationRequestedAt: null,
        },
      }),
    { times: 1 },
  );
  await cancelButton.click();
  await expect(
    page.getByText("Generation status: Ready. Cancellation was not confirmed."),
  ).toBeVisible();
  const cancelGate = new Promise<void>((res) => {
    releaseCancel = res;
  });
  await page.route(
    `**/workspaces/${org.id}/media-generations/${queuedJob.id}/cancel`,
    async (r) => {
      await cancelGate;
      await r.fulfill({
        status: 200,
        json: {
          id: queuedJob.id,
          organizationId: org.id,
          cancellationRequestedAt: new Date().toISOString(),
          creditReservationId: randomUUID(),
          state: "CANCELED",
        },
      });
    },
  );
  await queuedCard.getByRole("button", { name: "Cancel generation" }).click();
  await expect(
    queuedCard.getByRole("button", { name: "Canceling…" }),
  ).toBeDisabled();
  releaseCancel();
  await expect(
    page.getByText(
      /Canceled before submission\. Reserved credits were released\./i,
    ),
  ).toBeVisible();

  // 8) 320px responsive reflow with multilingual text
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
