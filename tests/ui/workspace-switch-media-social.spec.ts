import { test, expect, type Page } from "@playwright/test";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

function makeGate() {
  let arrived!: () => void;
  let release!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const completed = new Promise<void>((r) => {
    finish = r;
  });
  return { arrived, release, finish, started, held, completed };
}

async function signInSession(page: Page, cookieHeader: string) {
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookieHeader.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

function pngBuffer(): Buffer {
  // Valid minimal 1x1 PNG
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
}

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test("Task A1: AssetLibrary upload, metadata edit, and archive lock switching while reads stay usable and raw secrets are redacted", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Media Guard Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Media Guard Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });
  const asset = await db.asset.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      name: "Alpha Seed Image",
      kind: "IMAGE",
      mimeType: "image/png",
      objectKey: `synthetic/${orgA.id}/alpha-seed.png`,
      sha256: "a".repeat(64),
      bytes: 68,
      width: 1,
      height: 1,
      tags: ["seed"],
      rightsNote: "Synthetic owned image",
    },
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await expect(select).toBeVisible();

  // 1) Read-only GET /assets stays unlocked.
  const assetsGetGate = makeGate();
  let getSeen = false;
  await page.route(`**/workspaces/${orgA.id}/assets?*`, async (route) => {
    if (!getSeen && route.request().method() === "GET") {
      getSeen = true;
      assetsGetGate.arrived();
      const resp = await route.fetch();
      await assetsGetGate.held;
      try {
        await route.fulfill({ response: resp });
      } finally {
        assetsGetGate.finish();
      }
    } else {
      await route.continue();
    }
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await assetsGetGate.started;
  await expect(select).toBeEnabled();
  assetsGetGate.release();
  await assetsGetGate.completed;
  await page.unroute(`**/workspaces/${orgA.id}/assets?*`);
  await expect(
    page.getByRole("heading", { name: "Alpha Seed Image", exact: true }),
  ).toBeVisible();

  // 2) Held POST /assets upload locks switcher; 503 with raw secret unlocks & redacts & preserves form.
  const upload1 = makeGate();
  const upload2 = makeGate();
  const upload3 = makeGate();
  let postCount = 0;
  await page.route(`**/workspaces/${orgA.id}/assets`, async (route) => {
    if (route.request().method() === "POST") {
      postCount += 1;
      if (postCount === 1) {
        upload1.arrived();
        await upload1.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                message:
                  "S3 failure Bearer sk-secret-upload-token X-Amz-Signature=deadbeef",
              },
            }),
          });
        } finally {
          upload1.finish();
        }
      } else if (postCount === 2) {
        upload2.arrived();
        await upload2.held;
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({}),
          });
        } finally {
          upload2.finish();
        }
      } else {
        upload3.arrived();
        await upload3.held;
        try {
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              deduplicated: false,
              asset: {
                id: asset.id,
                name: "Uploaded Synthetic",
                kind: "IMAGE",
                bytes: 68,
                width: 1,
                height: 1,
                tags: ["alpha"],
                archivedAt: null,
              },
            }),
          });
        } finally {
          upload3.finish();
        }
      }
    } else {
      await route.continue();
    }
  });
  await page.getByLabel("Choose media").setInputFiles({
    name: "pixel.png",
    mimeType: "image/png",
    buffer: pngBuffer(),
  });
  await page.getByLabel("Tags", { exact: true }).fill("alpha");
  await page
    .getByRole("checkbox", { name: "I have permission to use this media." })
    .check();
  await page.getByRole("button", { name: "Upload asset", exact: true }).click();
  await upload1.started;
  await expect(select).toBeDisabled();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Command center", exact: true }),
  ).toBeEnabled();
  upload1.release();
  await upload1.completed;
  await expect(select).toBeEnabled();
  const alertText = await page.getByRole("alert").first().textContent();
  expect(alertText || "").not.toContain("sk-secret-upload-token");
  expect(alertText || "").not.toContain("X-Amz-Signature");
  await expect(page.getByLabel("Tags", { exact: true })).toHaveValue("alpha");

  // Malformed 200 {} is handled as uncertain/error rather than false success.
  await page.getByRole("button", { name: "Upload asset", exact: true }).click();
  await upload2.started;
  await expect(select).toBeDisabled();
  upload2.release();
  await upload2.completed;
  await expect(select).toBeEnabled();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByLabel("Tags", { exact: true })).toHaveValue("alpha");

  // Valid retry succeeds and unlocks.
  await page.getByRole("button", { name: "Upload asset", exact: true }).click();
  await upload3.started;
  await expect(select).toBeDisabled();
  upload3.release();
  await upload3.completed;
  await expect(select).toBeEnabled();
  await expect(page.getByText("Asset uploaded and checked.")).toBeVisible();
  await page.unroute(`**/workspaces/${orgA.id}/assets`);

  // 3) Held PATCH /assets/:id (metadata edit) locks switcher; 503 keeps dialog & draft intact; retry succeeds.
  const patch1 = makeGate();
  const patch2 = makeGate();
  const archiveGate = makeGate();
  let patchCount = 0;
  await page.route(
    `**/workspaces/${orgA.id}/assets/${asset.id}`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        patchCount += 1;
        if (patchCount === 1) {
          patch1.arrived();
          await patch1.held;
          try {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({
                error: { message: "Asset edit outage" },
              }),
            });
          } finally {
            patch1.finish();
          }
        } else if (patchCount === 2) {
          patch2.arrived();
          const resp = await route.fetch();
          await patch2.held;
          try {
            await route.fulfill({ response: resp });
          } finally {
            patch2.finish();
          }
        } else {
          archiveGate.arrived();
          const resp = await route.fetch();
          await archiveGate.held;
          try {
            await route.fulfill({ response: resp });
          } finally {
            archiveGate.finish();
          }
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("button", { name: "Edit Alpha Seed Image", exact: true })
    .click();
  const dlg = page.getByRole("dialog", { name: "Edit asset" });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel("Asset name").fill("Alpha Renamed Asset");
  await dlg
    .getByRole("button", { name: "Save asset details", exact: true })
    .click();
  await patch1.started;
  await expect(select).toBeDisabled();
  patch1.release();
  await patch1.completed;
  await expect(select).toBeEnabled();
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel("Asset name")).toHaveValue("Alpha Renamed Asset");

  await dlg
    .getByRole("button", { name: "Save asset details", exact: true })
    .click();
  await patch2.started;
  await expect(select).toBeDisabled();
  patch2.release();
  await patch2.completed;
  await expect(select).toBeEnabled();
  await expect(
    page.getByRole("heading", { name: "Alpha Renamed Asset", exact: true }),
  ).toBeVisible();

  // 4) Archive PATCH locks switcher and unlocks on finish.
  await page
    .getByRole("button", { name: "Archive Alpha Renamed Asset", exact: true })
    .click();
  await archiveGate.started;
  await expect(select).toBeDisabled();
  archiveGate.release();
  await archiveGate.completed;
  await expect(select).toBeEnabled();
  await page.unroute(`**/workspaces/${orgA.id}/assets/${asset.id}`);
});

test("Task A2: GeneratedMediaPanel POST/cancel/attach lock switching, reuse requestKey on retry, clear on mode unmount, and redact raw provider errors", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "GenMedia Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "GenMedia Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });

  const queuedId = "11111111-1111-4111-8111-111111111111";
  const doneId = "22222222-2222-4222-8222-222222222222";
  const failedId = "33333333-3333-4333-8333-333333333333";

  await page.route(
    `**/workspaces/${orgA.id}/media-generations/status`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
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
          ],
        }),
      }),
  );
  await page.route(
    `**/workspaces/${orgA.id}/media-generations?take=50`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: queuedId,
              state: "QUEUED",
              request: {
                kind: "image",
                model: "synthetic-image-1",
                prompt: "Queued synthetic shot",
              },
              createdAt: "2026-12-20T00:00:00.000Z",
              quotedCredits: 4,
              actualCostUsd: null,
              assetId: null,
              attachedRevision: null,
              cancellationRequestedAt: null,
              error: null,
            },
            {
              id: doneId,
              state: "SUCCEEDED",
              request: {
                kind: "image",
                model: "synthetic-image-1",
                prompt: "Succeeded synthetic shot",
                target: {
                  contentId: "44444444-4444-4444-8444-444444444444",
                  revision: 1,
                  sceneId: "s1",
                  component: "visual",
                },
              },
              createdAt: "2026-12-20T00:01:00.000Z",
              quotedCredits: 4,
              actualCostUsd: 0.04,
              assetId: null,
              attachedRevision: null,
              cancellationRequestedAt: null,
              error: null,
            },
            {
              id: failedId,
              state: "FAILED",
              request: {
                kind: "image",
                model: "synthetic-image-1",
                prompt: "Failed synthetic shot",
              },
              createdAt: "2026-12-20T00:02:00.000Z",
              quotedCredits: 4,
              actualCostUsd: null,
              assetId: null,
              attachedRevision: null,
              cancellationRequestedAt: null,
              error:
                "Upstream error Bearer sk-proj-never-show-this req_secret999",
            },
          ],
        }),
      }),
  );

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  await expect(page.getByText("Queued synthetic shot")).toBeVisible();

  // Raw provider secret in job.error must not appear verbatim.
  const failedCard = page.getByRole("article", {
    name: "Generation: Failed synthetic shot",
  });
  const errText = await failedCard.getByRole("alert").textContent();
  expect(errText || "").not.toContain("sk-proj-never-show-this");

  // Held POST /media-generations: 503 unlocks & preserves requestKey on retry; 200 unlocks immediately even while job is QUEUED.
  const gen1 = makeGate();
  const gen2 = makeGate();
  const keys: string[] = [];
  let genCount = 0;
  await page.route(
    `**/workspaces/${orgA.id}/media-generations`,
    async (route) => {
      if (route.request().method() === "POST") {
        genCount += 1;
        const body = route.request().postDataJSON();
        keys.push(body.requestKey);
        if (genCount === 1) {
          gen1.arrived();
          await gen1.held;
          try {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ error: { message: "Temp media outage" } }),
            });
          } finally {
            gen1.finish();
          }
        } else {
          gen2.arrived();
          await gen2.held;
          try {
            await route.fulfill({
              status: 201,
              contentType: "application/json",
              body: JSON.stringify({
                id: "55555555-5555-4555-8555-555555555555",
                state: "QUEUED",
                organizationId: orgA.id,
                requestKey: body.requestKey,
                request: { sourceAssetIds: [], options: {}, ...body.request },
                quotedCredits: body.maxCredits,
              }),
            });
          } finally {
            gen2.finish();
          }
        }
      } else {
        await route.continue();
      }
    },
  );
  await page.getByLabel("Describe your media").fill("Clean studio desk");
  await page
    .getByLabel("Generation rights note")
    .fill("Owned synthetic prompt");
  await page
    .getByRole("checkbox", {
      name: "I have the rights and consent needed for this generation.",
    })
    .check();
  await page
    .getByRole("checkbox", {
      name: "I accept this estimate and the credit charge shown above.",
    })
    .check();
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await gen1.started;
  await expect(select).toBeDisabled();
  gen1.release();
  await gen1.completed;
  await expect(select).toBeEnabled();
  await expect(page.getByLabel("Describe your media")).toHaveValue(
    "Clean studio desk",
  );
  await page
    .getByRole("button", { name: "Start generation", exact: true })
    .click();
  await gen2.started;
  await expect(select).toBeDisabled();
  gen2.release();
  await gen2.completed;
  await expect(select).toBeEnabled();
  expect(keys.length).toBe(2);
  expect(keys[1]).toBe(keys[0]);

  // Attach locks switcher and unlocks on finish.
  const attachGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/media-generations/${doneId}/attach`,
    async (route) => {
      attachGate.arrived();
      await attachGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            organizationId: orgA.id,
            generationId: doneId,
            contentId: "44444444-4444-4444-8444-444444444444",
            revision: 2,
            alreadyAttached: false,
          }),
        });
      } finally {
        attachGate.finish();
      }
    },
  );
  await page
    .getByRole("article", { name: "Generation: Succeeded synthetic shot" })
    .getByRole("button", { name: "Attach to saved scene", exact: true })
    .click();
  await attachGate.started;
  await expect(select).toBeDisabled();
  attachGate.release();
  await attachGate.completed;
  await expect(select).toBeEnabled();

  // Switching mode to Upload media unmounts GeneratedMediaPanel while cancel POST is held and releases the write lock.
  const cancelGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/media-generations/${queuedId}/cancel`,
    async (route) => {
      cancelGate.arrived();
      await cancelGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ state: "CANCELED" }),
        });
      } finally {
        cancelGate.finish();
      }
    },
  );
  await page
    .getByRole("article", { name: "Generation: Queued synthetic shot" })
    .getByRole("button", { name: "Cancel generation", exact: true })
    .click();
  await cancelGate.started;
  await expect(select).toBeDisabled();
  await page.getByRole("button", { name: "Upload media", exact: true }).click();
  await expect(select).toBeEnabled();
  cancelGate.release();
  await cancelGate.completed;
});

test("Task B: RenderPanel create/cancel/retry/approve lock switching, keep reads usable, and reject malformed responses", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Render Guard Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Render Guard Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });

  const video = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Render Guard Video",
      body: "Video script",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [
        {
          id: "scene-1",
          duration: 4,
          purpose: "Intro",
          caption: "Hello world",
          visual: "Studio",
          transition: "Cut",
        },
      ],
    },
  });

  const failedRender = await db.renderJob.create({
    data: {
      organizationId: orgA.id,
      contentId: video.id,
      contentRevision: 1,
      actorId: user.id,
      requestKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      requestHash: "b".repeat(64),
      snapshot: {
        title: video.title,
        scenes: video.scenes,
      },
      options: {
        aspect: "9:16",
        resolution: "720",
        captions: true,
        textPlacement: "device-safe-v1",
        background: "#183c2b",
        musicVolume: 0.12,
      },
      status: "FAILED",
      stage: "Failed",
      progress: 10,
      totalScenes: 1,
      reusedScenes: 0,
      error: "Encoder crashed sk-render-secret-abc",
    },
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // The initial workspace list can race the selected video's list. Hold the
  // latter and let the browser issue the real GET with its session cookie.
  const rendersGetGate = makeGate();
  const isVideoList = (url: URL) =>
    url.pathname === "/api/workspaces/" + orgA.id + "/renders" &&
    url.searchParams.get("contentId") === video.id;
  await page.route(
    isVideoList,
    async (route) => {
      rendersGetGate.arrived();
      await rendersGetGate.held;
      await route.continue();
    },
    { times: 1 },
  );
  const videoList = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      isVideoList(new URL(response.url())),
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();
  await rendersGetGate.started;
  try {
    await expect(select).toBeEnabled();
  } finally {
    rendersGetGate.release();
  }
  const response = await videoList;
  expect(response.ok()).toBe(true);
  expect(await response.json()).toContainEqual(
    expect.objectContaining({ id: failedRender.id, status: "FAILED" }),
  );

  await expect(
    page.getByRole("button", { name: "Retry render", exact: true }),
  ).toBeVisible();
  const errEl = await page
    .locator(".render-placeholder [role='alert']")
    .textContent();
  expect(errEl || "").not.toContain("sk-render-secret-abc");

  // Retry render: held POST locks switcher; 503 unlocks; valid retry succeeds and unlocks.
  const retry1 = makeGate();
  const retry2 = makeGate();
  let retryCount = 0;
  await page.route(
    `**/workspaces/${orgA.id}/renders/${failedRender.id}/retry`,
    async (route) => {
      retryCount += 1;
      if (retryCount === 1) {
        retry1.arrived();
        await retry1.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Render queue outage" } }),
          });
        } finally {
          retry1.finish();
        }
      } else {
        retry2.arrived();
        await retry2.held;
        try {
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({ id: failedRender.id, status: "QUEUED" }),
          });
        } finally {
          retry2.finish();
        }
      }
    },
  );
  await page.getByRole("button", { name: "Retry render", exact: true }).click();
  await retry1.started;
  await expect(select).toBeDisabled();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Content library", exact: true }),
  ).toBeEnabled();
  retry1.release();
  await retry1.completed;
  await expect(select).toBeEnabled();

  await page.getByRole("button", { name: "Retry render", exact: true }).click();
  await retry2.started;
  await expect(select).toBeDisabled();
  retry2.release();
  await retry2.completed;
  await expect(select).toBeEnabled();
});

test("Task C: SocialConnectionsPanel locks switching only during authorize/revoke POST, blocks unsafe URLs and stale redirects, and keeps list GET usable", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Social Guard Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Social Guard Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });

  const connId = "66666666-6666-4666-8666-666666666666";
  let listGate = makeGate();
  let gateNextList = false;
  await page.route(
    new RegExp(`/workspaces/${orgA.id}/social-connections(?:\\?|$)`),
    async (route) => {
      if (gateNextList) {
        gateNextList = false;
        listGate.arrived();
        await listGate.held;
      }
      try {
        const items = [
          {
            id: connId,
            organizationId: orgA.id,
            provider: "YOUTUBE",
            accountLabel: "Synthetic Alpha Channel",
            externalAccountId: "UC-SYNTH-001",
            scopes: ["https://www.googleapis.com/auth/youtube.upload"],
            tokenExpiresAt: null,
            refreshTokenExpiresAt: null,
            refreshPendingAt: null,
            revokedAt: null,
          },
        ];
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            organizationId: orgA.id,
            items,
            includedItems: [],
            missingIncludedIds: [],
            totalCount: 1,
            nonRevokedCount: 1,
            locallyEligibleCount: 0,
            take: 50,
            nextCursor: null,
            hasMore: false,
            truncated: false,
            evaluatedAt: new Date().toISOString(),
          }),
        });
      } finally {
        listGate.finish();
      }
    },
  );

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // Read-only GET stays unlocked.
  gateNextList = true;
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await listGate.started;
  await expect(select).toBeEnabled();
  listGate.release();
  await listGate.completed;
  await expect(page.getByText("Synthetic Alpha Channel")).toBeVisible();

  // Cancel confirm dialog on disconnect sends 0 POSTs.
  let revokeCalls = 0;
  const revokeGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/social-connections/${connId}/revoke-provider`,
    async (route) => {
      revokeCalls += 1;
      revokeGate.arrived();
      await revokeGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, providerRevocation: "CONFIRMED" }),
        });
      } finally {
        revokeGate.finish();
      }
    },
  );
  page.once("dialog", (d) => d.dismiss());
  await page
    .getByRole("button", { name: "Disconnect and revoke", exact: true })
    .click();
  expect(revokeCalls).toBe(0);

  // Confirm disconnect locks switcher ONLY during POST, and unlocks even while follow-up GET refresh is still held.
  listGate = makeGate();
  gateNextList = true;
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Disconnect and revoke", exact: true })
    .click();
  await revokeGate.started;
  await expect(select).toBeDisabled();
  revokeGate.release();
  await revokeGate.completed;
  await listGate.started;
  await expect(select).toBeEnabled();
  listGate.release();
  await listGate.completed;
  expect(revokeCalls).toBe(1);

  // Intercept all synthetic Google OAuth navigations locally — never send OAuth traffic.
  const interceptedNavUrls: string[] = [];
  await page.route("https://accounts.google.com/**", async (route) => {
    interceptedNavUrls.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>Synthetic OAuth Intercept</title><p>Intercepted locally</p>",
    });
  });

  // Invalid authorize URLs (foreign HTTPS, lookalike host, wrong path, port, javascript:)
  // are rejected without navigation; unfamiliar upstream error collapses to safe generic copy.
  const authInvalidUrls = [
    "javascript:alert(1)",
    "https://accounts.example.invalid/o/oauth2/v2/auth?state=synthetic",
    "https://accounts.google.com.evil.example/o/oauth2/v2/auth?state=synthetic",
    "https://accounts.google.com/o/oauth2/v1/auth?state=synthetic",
    "https://accounts.google.com:8443/o/oauth2/v2/auth?state=synthetic",
  ];
  const validSyntheticGoogleAuthUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-client&response_type=code&state=synthetic-state";
  let authCall = 0;
  let staleAuthGate = makeGate();
  let nextAuthMode: "invalid" | "secret" | "unknown" | "stale-valid" | "valid" =
    "invalid";
  let nextInvalidUrl = authInvalidUrls[0];
  let authGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/social-connections/youtube/authorize`,
    async (route) => {
      authCall += 1;
      const mode = nextAuthMode;
      const invalidUrl = nextInvalidUrl;
      const gate = mode === "stale-valid" ? staleAuthGate : authGate;
      gate.arrived();
      await gate.held;
      try {
        if (mode === "invalid") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ authorizationUrl: invalidUrl }),
          });
        } else if (mode === "secret") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "OAuth error Bearer oauth-secret-xyz" },
            }),
          });
        } else if (mode === "unknown") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                message: "Upstream edge proxy node google-gw-09 disconnected",
              },
            }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              authorizationUrl: validSyntheticGoogleAuthUrl,
            }),
          });
        }
      } finally {
        gate.finish();
      }
    },
  );

  for (const badUrl of authInvalidUrls) {
    authGate = makeGate();
    nextAuthMode = "invalid";
    nextInvalidUrl = badUrl;
    await page
      .getByRole("button", {
        name: "Connect or reconnect YouTube",
        exact: true,
      })
      .click();
    await authGate.started;
    await expect(select).toBeDisabled();
    authGate.release();
    await authGate.completed;
    await expect(select).toBeEnabled();
    expect(page.url()).toMatch(/localhost|127\.0\.0\.1/);
    expect(interceptedNavUrls).toHaveLength(0);
    await expect(page.locator(".social-panel [role='alert']")).toContainText(
      "redirect URL was invalid",
    );
  }

  authGate = makeGate();
  nextAuthMode = "secret";
  await page
    .getByRole("button", { name: "Connect or reconnect YouTube", exact: true })
    .click();
  await authGate.started;
  await expect(select).toBeDisabled();
  authGate.release();
  await authGate.completed;
  await expect(select).toBeEnabled();
  const socialErr = await page
    .locator(".social-panel [role='alert']")
    .textContent();
  expect(socialErr || "").not.toContain("oauth-secret-xyz");

  authGate = makeGate();
  nextAuthMode = "unknown";
  await page
    .getByRole("button", { name: "Connect or reconnect YouTube", exact: true })
    .click();
  await authGate.started;
  await expect(select).toBeDisabled();
  authGate.release();
  await authGate.completed;
  await expect(select).toBeEnabled();
  await expect(page.locator(".social-panel [role='alert']")).toHaveText(
    "Could not start YouTube authorization. Please try again.",
  );

  // Navigating away while a VALID synthetic Google authorize POST is held:
  // the stale-scope guard itself must prevent navigation.
  staleAuthGate = makeGate();
  nextAuthMode = "stale-valid";
  await page
    .getByRole("button", { name: "Connect or reconnect YouTube", exact: true })
    .click();
  await staleAuthGate.started;
  await expect(select).toBeDisabled();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await expect(select).toBeEnabled();
  staleAuthGate.release();
  await staleAuthGate.completed;
  expect(page.url()).toMatch(/localhost|127\.0\.0\.1/);
  expect(interceptedNavUrls).toHaveLength(0);

  // Control: when NOT stale, the exact same valid synthetic Google URL passes the guard
  // and hits our local interceptor (confirming the stale guard blocked the earlier attempt).
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByText("Synthetic Alpha Channel")).toBeVisible();
  authGate = makeGate();
  nextAuthMode = "valid";
  await page
    .getByRole("button", { name: "Connect or reconnect YouTube", exact: true })
    .click();
  await authGate.started;
  authGate.release();
  await authGate.completed;
  await expect.poll(() => interceptedNavUrls.length).toBe(1);
  expect(interceptedNavUrls[0]).toContain(
    "https://accounts.google.com/o/oauth2/v2/auth?",
  );
  expect(authCall).toBe(9);
});

test("Task D: overlapping Content PUT + RenderPanel retry release in forward and reverse order, and stale orgA completion cannot unlock orgB", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Overlap Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Overlap Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });

  const video = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Overlap Video Draft",
      body: "Original script",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      revision: 1,
      scenes: [
        {
          id: "scene-1",
          purpose: "Hook",
          duration: 4,
          voiceover: "Welcome",
          visual: "Desk",
          visualFit: "contain",
          cameraMotion: "static",
          onScreenText: "Welcome",
          caption: "Opening line",
          captionCues: [],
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
  const failedRender = await db.renderJob.create({
    data: {
      organizationId: orgA.id,
      contentId: video.id,
      contentRevision: 1,
      actorId: user.id,
      requestKey: "77777777-7777-4777-8777-777777777777",
      requestHash: "c".repeat(64),
      snapshot: { title: video.title, scenes: video.scenes },
      options: {
        aspect: "9:16",
        resolution: "720",
        captions: true,
        textPlacement: "device-safe-v1",
        background: "#183c2b",
        musicVolume: 0.12,
      },
      status: "FAILED",
      stage: "Failed",
      progress: 10,
      totalScenes: 1,
      reusedScenes: 0,
      error: "Failed test render",
    },
  });
  const orgBAsset = await db.asset.create({
    data: {
      organizationId: orgB.id,
      createdBy: user.id,
      name: "Beta Seed Image",
      kind: "IMAGE",
      mimeType: "image/png",
      objectKey: `synthetic/${orgB.id}/beta-seed.png`,
      sha256: "d".repeat(64),
      bytes: 68,
      width: 1,
      height: 1,
      tags: ["beta"],
      rightsNote: "Synthetic owned image",
    },
  });
  const orgAAsset = await db.asset.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      name: "Alpha Stale Asset",
      kind: "IMAGE",
      mimeType: "image/png",
      objectKey: `synthetic/${orgA.id}/alpha-stale.png`,
      sha256: "e".repeat(64),
      bytes: 68,
      width: 1,
      height: 1,
      tags: ["alpha"],
      rightsNote: "Synthetic owned image",
    },
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // Case 1: Forward release (PUT finishes first while RenderPanel retry stays held -> switcher stays disabled).
  let putGate = makeGate();
  let retryGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/content/${video.id}`,
    async (route) => {
      if (route.request().method() === "PUT") {
        putGate.arrived();
        const resp = await route.fetch();
        await putGate.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          putGate.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page.route(
    `**/workspaces/${orgA.id}/renders/${failedRender.id}/retry`,
    async (route) => {
      retryGate.arrived();
      await retryGate.held;
      try {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ id: failedRender.id, status: "FAILED" }),
        });
      } finally {
        retryGate.finish();
      }
    },
  );

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Overlap Video Draft", { exact: true }).click();
  await page
    .getByLabel("Content title", { exact: true })
    .fill("Overlap Video Draft v2");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await putGate.started;
  await expect(select).toBeDisabled();
  await page.getByRole("button", { name: "Retry render", exact: true }).click();
  await retryGate.started;

  // Release PUT first -> Retry render is still active!
  putGate.release();
  await putGate.completed;
  await expect(select).toBeDisabled();

  // Release Retry render -> now unlocked!
  retryGate.release();
  await retryGate.completed;
  await expect(select).toBeEnabled();

  // Case 2: Reverse release (Retry finishes first while PUT stays held -> switcher stays disabled).
  putGate = makeGate();
  retryGate = makeGate();
  await page
    .getByLabel("Content title", { exact: true })
    .fill("Overlap Video Draft v3");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await putGate.started;
  await expect(select).toBeDisabled();
  await page.getByRole("button", { name: "Retry render", exact: true }).click();
  await retryGate.started;

  retryGate.release();
  await retryGate.completed;
  await expect(select).toBeDisabled();

  putGate.release();
  await putGate.completed;
  await expect(select).toBeEnabled();
  await page.unroute(`**/workspaces/${orgA.id}/content/${video.id}`);
  await page.unroute(
    `**/workspaces/${orgA.id}/renders/${failedRender.id}/retry`,
  );

  // Case 3: Stale orgA completion cannot unlock orgB's active lock.
  const stalePatch = makeGate();
  const betaPatch = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/assets/${orgAAsset.id}`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        stalePatch.arrived();
        await stalePatch.held;
        try {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { message: "Late orgA failure" } }),
          });
        } finally {
          stalePatch.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page.route(
    `**/workspaces/${orgB.id}/assets/${orgBAsset.id}`,
    async (route) => {
      if (route.request().method() === "PATCH") {
        betaPatch.arrived();
        const resp = await route.fetch();
        await betaPatch.held;
        try {
          await route.fulfill({ response: resp });
        } finally {
          betaPatch.finish();
        }
      } else {
        await route.continue();
      }
    },
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Archive Alpha Stale Asset", exact: true })
    .click();
  await stalePatch.started;
  await expect(select).toBeDisabled();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await expect(select).toBeEnabled();
  await select.selectOption(orgB.id);
  await expect(select).toHaveValue(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Archive Beta Seed Image", exact: true })
    .click();
  await betaPatch.started;
  await expect(select).toBeDisabled();

  // Releasing stale orgA PATCH must NOT unlock orgB!
  stalePatch.release();
  await stalePatch.completed;
  await expect(select).toBeDisabled();

  betaPatch.release();
  await betaPatch.completed;
  await expect(select).toBeEnabled();

  // 320px narrow mobile sanity check with drawer closed.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
});

test("Task B2: RenderPanel create (malformed + valid), cancel, and approve lock switching only during the HTTP POST", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Render Actions Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Render Actions Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  users.push(user.id);
  await db.membership.create({
    data: { userId: user.id, organizationId: orgB.id, role: "OWNER" },
  });

  const validScene = {
    id: "scene-1",
    purpose: "Hook",
    duration: 4,
    voiceover: "Welcome",
    visual: "Desk",
    visualFit: "contain",
    cameraMotion: "static",
    onScreenText: "Welcome",
    caption: "Opening line",
    captionCues: [],
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
    visualAssetId: null,
    audioAssetId: null,
  };
  const video = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: user.id,
      title: "Action Video",
      body: "Script",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [validScene],
    },
  });

  const queuedId = "88888888-8888-4888-8888-888888888888";
  const succeededId = "99999999-9999-4999-8999-999999999999";
  let currentRenders: Array<Record<string, unknown>> = [
    {
      id: queuedId,
      contentId: video.id,
      contentRevision: 1,
      status: "QUEUED",
      stage: "Waiting for render worker",
      progress: 5,
      totalScenes: 1,
      reusedScenes: 0,
      createdAt: "2026-12-20T00:00:00.000Z",
      snapshot: { title: video.title, scenes: [validScene] },
      options: { aspect: "9:16", resolution: "720", captions: true },
      content: { title: video.title, revision: 1, status: "APPROVED" },
      stale: false,
      hasOutput: false,
      approvedAt: null,
      error: null,
    },
    {
      id: succeededId,
      contentId: video.id,
      contentRevision: 1,
      status: "SUCCEEDED",
      stage: "Ready",
      progress: 100,
      totalScenes: 1,
      reusedScenes: 0,
      width: 720,
      height: 1280,
      duration: 4,
      outputBytes: 1024,
      createdAt: "2026-12-20T00:01:00.000Z",
      snapshot: { title: video.title, scenes: [validScene] },
      options: { aspect: "9:16", resolution: "720", captions: true },
      content: { title: video.title, revision: 1, status: "APPROVED" },
      stale: false,
      hasOutput: true,
      approvedAt: null,
      error: null,
    },
  ];
  await page.route(`**/workspaces/${orgA.id}/assets/status`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ available: true, renderWorkerOnline: true }),
    }),
  );
  await page.route(`**/workspaces/${orgA.id}/renders*`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(currentRenders),
      });
    } else {
      await route.continue();
    }
  });

  await signInSession(page, user.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();

  // 1) POST /renders malformed 200 {} -> alert & unlock; valid 201 -> unlocks while QUEUED.
  const create1 = makeGate();
  const create2 = makeGate();
  let createCount = 0;
  await page.route(`**/workspaces/${orgA.id}/renders`, async (route) => {
    if (route.request().method() === "POST") {
      createCount += 1;
      if (createCount === 1) {
        create1.arrived();
        await create1.held;
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({}),
          });
        } finally {
          create1.finish();
        }
      } else {
        create2.arrived();
        await create2.held;
        try {
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({ id: queuedId, status: "QUEUED" }),
          });
        } finally {
          create2.finish();
        }
      }
    } else {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(currentRenders),
      });
    }
  });
  await page.getByRole("button", { name: "Render video", exact: true }).click();
  await create1.started;
  await expect(select).toBeDisabled();
  create1.release();
  await create1.completed;
  await expect(select).toBeEnabled();
  await expect(page.locator(".render-composer [role='alert']")).toContainText(
    "incomplete",
  );

  await page.getByRole("button", { name: "Render video", exact: true }).click();
  await create2.started;
  await expect(select).toBeDisabled();
  create2.release();
  await create2.completed;
  await expect(select).toBeEnabled();

  // 2) Cancel render locks switcher during POST.
  const cancelGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/renders/${queuedId}/cancel`,
    async (route) => {
      cancelGate.arrived();
      await cancelGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
      } finally {
        cancelGate.finish();
      }
    },
  );
  await page
    .getByRole("button", { name: "Cancel render", exact: true })
    .click();
  await cancelGate.started;
  await expect(select).toBeDisabled();
  cancelGate.release();
  await cancelGate.completed;
  await expect(select).toBeEnabled();

  // 3) Approve rendered video locks switcher during POST.
  await page.locator(".render-history-item").nth(1).click();
  const approveGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/renders/${succeededId}/approve`,
    async (route) => {
      approveGate.arrived();
      await approveGate.held;
      try {
        currentRenders = currentRenders.map((r) =>
          r.id === succeededId
            ? { ...r, approvedAt: "2026-12-20T00:05:00.000Z" }
            : r,
        );
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
      } finally {
        approveGate.finish();
      }
    },
  );
  await page
    .getByRole("checkbox", {
      name: /I watched this video and checked its visuals/i,
    })
    .check();
  await page
    .getByRole("button", { name: "Approve rendered video", exact: true })
    .click();
  await approveGate.started;
  await expect(select).toBeDisabled();
  approveGate.release();
  await approveGate.completed;
  await expect(select).toBeEnabled();
});

test("Task C2: SocialConnectionsPanel enforces read/manage roles and hides connection details from CLIENT", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Social Role Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  // EDITOR can view connections, cannot connect or disconnect.
  const editor = await actor(org.id, "EDITOR");
  users.push(editor.id);
  await page.route(
    new RegExp(`/workspaces/${org.id}/social-connections(?:\\?|$)`),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          organizationId: org.id,
          items: [
            {
              id: "66666666-6666-4666-8666-666666666667",
              organizationId: org.id,
              provider: "YOUTUBE",
              accountLabel: "Editor Visible Channel",
              externalAccountId: "UC-EDITOR-1",
              scopes: ["https://www.googleapis.com/auth/youtube.upload"],
              tokenExpiresAt: null,
              refreshTokenExpiresAt: null,
              refreshPendingAt: null,
              revokedAt: null,
            },
          ],
          includedItems: [],
          missingIncludedIds: [],
          totalCount: 1,
          nonRevokedCount: 1,
          locallyEligibleCount: 0,
          take: 50,
          nextCursor: null,
          hasMore: false,
          truncated: false,
          evaluatedAt: new Date().toISOString(),
        }),
      }),
  );
  await signInSession(page, editor.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(page.getByText("Editor Visible Channel")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect or reconnect YouTube" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Disconnect and revoke/i }),
  ).toHaveCount(0);

  // CLIENT cannot view connection details at all.
  const client = await actor(org.id, "CLIENT");
  users.push(client.id);
  await page.context().clearCookies();
  await signInSession(page, client.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(
    page.getByText(
      "Only workspace owners, admins, editors and creators can view connected accounts.",
    ),
  ).toBeVisible();
  await expect(page.getByText("Editor Visible Channel")).toHaveCount(0);
});

test("Task B-Team: Team guards writes, deduplicates submits, preserves success on refresh failure, isolates stale scopes, enforces roles, and reflows at 320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Team Guard Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Team Guard Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  users.push(owner.id);
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const alphaMemberId = "aaaa1111-1111-4111-8111-111111111111";
  const betaMemberId = "bbbb2222-2222-4222-8222-222222222222";
  const alphaInviteId = "cccc3333-3333-4333-8333-333333333333";

  let alphaMembers = [
    {
      userId: owner.id,
      role: "OWNER",
      user: { name: "Alpha Owner", email: "owner@alpha.example.test" },
    },
    {
      userId: alphaMemberId,
      role: "EDITOR",
      user: { name: "Alpha Editor", email: "editor@alpha.example.test" },
    },
  ];
  let alphaInvites: Array<{ id: string; email: string; role: string }> = [];
  let alphaGetGate = makeGate();
  let gateAlphaGet = false;
  let alphaGetMode: "ok" | "fail-unknown" | "403" | "401" = "ok";
  let alphaGetCount = 0;

  await page.route(`**/workspaces/${orgA.id}/team`, async (route) => {
    if (route.request().method() === "GET") {
      alphaGetCount += 1;
      const shouldGate = gateAlphaGet;
      const mode = alphaGetMode;
      const gate = alphaGetGate;
      if (shouldGate) {
        gateAlphaGet = false;
        gate.arrived();
        await gate.held;
      }
      try {
        if (mode === "fail-unknown") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Replica pool team-db-04 unreachable" },
            }),
          });
        } else if (mode === "403") {
          await route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Your role does not allow this action." },
            }),
          });
        } else if (mode === "401") {
          await route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({
              error: { message: "Please sign in." },
            }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              members: alphaMembers,
              invitations: alphaInvites,
            }),
          });
        }
      } finally {
        if (shouldGate) gate.finish();
      }
    } else {
      await route.continue();
    }
  });

  let alphaInviteCalls = 0;
  let alphaInviteGate = makeGate();
  let alphaInviteMode: "ok" | "safe-error" | "unknown-error" = "ok";
  await page.route(`**/workspaces/${orgA.id}/team/invite`, async (route) => {
    alphaInviteCalls += 1;
    const gate = alphaInviteGate;
    const mode = alphaInviteMode;
    gate.arrived();
    await gate.held;
    try {
      if (mode === "safe-error") {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: "Configure email delivery before inviting teammates.",
            },
          }),
        });
      } else if (mode === "unknown-error") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: "SMTP relay node mail-eu-west-7 refused socket",
            },
          }),
        });
      } else {
        alphaInvites = [
          {
            id: alphaInviteId,
            email: "newbie@alpha.example.test",
            role: "CREATOR",
          },
        ];
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify(alphaInvites[0]),
        });
      }
    } finally {
      gate.finish();
    }
  });

  let alphaDeleteCalls = 0;
  let alphaDeleteGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/team/${alphaMemberId}`,
    async (route) => {
      if (route.request().method() === "DELETE") {
        alphaDeleteCalls += 1;
        alphaDeleteGate.arrived();
        await alphaDeleteGate.held;
        try {
          alphaMembers = alphaMembers.filter((m) => m.userId !== alphaMemberId);
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ ok: true }),
          });
        } finally {
          alphaDeleteGate.finish();
        }
      } else {
        await route.continue();
      }
    },
  );

  // Beta mocks for stale orgA -> orgB isolation test
  await page.route(`**/workspaces/${orgB.id}/team`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        members: [
          {
            userId: betaMemberId,
            role: "OWNER",
            user: { name: "Beta Owner", email: "owner@beta.example.test" },
          },
        ],
        invitations: [],
      }),
    }),
  );
  let betaInviteGate = makeGate();
  await page.route(`**/workspaces/${orgB.id}/team/invite`, async (route) => {
    betaInviteGate.arrived();
    await betaInviteGate.held;
    try {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: "dddd4444-4444-4444-8444-444444444444",
          email: "beta@beta.example.test",
          role: "CREATOR",
        }),
      });
    } finally {
      betaInviteGate.finish();
    }
  });

  await signInSession(page, owner.headers.cookie);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");

  const select = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });

  // 1) Read-only GET /team does NOT lock workspace switcher.
  alphaGetGate = makeGate();
  gateAlphaGet = true;
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await alphaGetGate.started;
  await expect(select).toBeEnabled();
  alphaGetGate.release();
  await alphaGetGate.completed;
  const teamPanel = page.getByRole("region", { name: "Team management" });
  await expect(teamPanel.getByText("Alpha Editor")).toBeVisible();

  // 2) Unknown upstream error collapses to generic text; known safe error is preserved.
  alphaInviteGate = makeGate();
  alphaInviteMode = "unknown-error";
  await teamPanel.getByLabel("Email address").fill("bad@alpha.example.test");
  await teamPanel
    .getByRole("button", { name: "Send invitation", exact: true })
    .click();
  await alphaInviteGate.started;
  await expect(select).toBeDisabled();
  alphaInviteGate.release();
  await alphaInviteGate.completed;
  await expect(select).toBeEnabled();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Could not send invitation. Please try again.",
  );

  alphaInviteGate = makeGate();
  alphaInviteMode = "safe-error";
  await teamPanel
    .getByRole("button", { name: "Send invitation", exact: true })
    .click();
  await alphaInviteGate.started;
  alphaInviteGate.release();
  await alphaInviteGate.completed;
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Configure email delivery before inviting teammates.",
  );

  // 3) Synchronous duplicate submit fires POST once; imperative switch while held is blocked;
  //    write lock releases BEFORE follow-up GET finishes; refresh failure preserves notice + read-only Retry refresh.
  alphaInviteCalls = 0;
  alphaInviteGate = makeGate();
  alphaInviteMode = "ok";
  alphaGetGate = makeGate();
  gateAlphaGet = true;
  alphaGetMode = "fail-unknown";
  await teamPanel.getByLabel("Email address").fill("newbie@alpha.example.test");
  await teamPanel.evaluate((panel, orgBId) => {
    const form = panel.querySelector("form")!;
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
    const sel = document.querySelector(
      'select[aria-label="Active workspace"], select[aria-describedby*="workspace-role-hint"]',
    ) as HTMLSelectElement | null;
    if (sel) {
      sel.value = orgBId;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, orgB.id);
  await alphaInviteGate.started;
  await expect(select).toBeDisabled();
  expect(alphaInviteCalls).toBe(1);
  alphaInviteGate.release();
  await alphaInviteGate.completed;
  await alphaGetGate.started;
  await expect(select).toBeEnabled();
  await expect(select).toHaveValue(orgA.id);
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Invitation sent.");
  alphaGetGate.release();
  await alphaGetGate.completed;
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Invitation sent.");
  await expect(teamPanel.getByRole("alert")).toContainText(
    "Your change was saved, but the team list could not be refreshed.",
  );
  await expect(teamPanel.getByRole("alert")).not.toContainText("team-db-04");

  const getsBeforeRetry = alphaGetCount;
  alphaGetMode = "ok";
  await teamPanel
    .getByRole("button", { name: "Retry refresh", exact: true })
    .click();
  await expect.poll(() => alphaGetCount).toBe(getsBeforeRetry + 1);
  expect(alphaInviteCalls).toBe(1);
  await expect(teamPanel.getByText("newbie@alpha.example.test")).toBeVisible();

  // 4) Remove cancel sends 0 DELETEs; confirm locks switcher and preserves success on refresh failure.
  page.once("dialog", (d) => d.dismiss());
  await teamPanel.getByRole("button", { name: "Remove", exact: true }).click();
  expect(alphaDeleteCalls).toBe(0);

  alphaDeleteGate = makeGate();
  alphaGetGate = makeGate();
  gateAlphaGet = true;
  alphaGetMode = "fail-unknown";
  page.once("dialog", (d) => d.accept());
  await teamPanel.getByRole("button", { name: "Remove", exact: true }).click();
  await alphaDeleteGate.started;
  await expect(select).toBeDisabled();
  alphaDeleteGate.release();
  await alphaDeleteGate.completed;
  await alphaGetGate.started;
  await expect(select).toBeEnabled();
  alphaGetGate.release();
  await alphaGetGate.completed;
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Member removed.");
  await expect(teamPanel.getByText("Alpha Editor")).toHaveCount(0);
  expect(alphaDeleteCalls).toBe(1);

  // 5) Delayed orgA invite after navigating away & switching to orgB cannot unlock orgB's active write lock.
  alphaInviteGate = makeGate();
  alphaInviteMode = "ok";
  await teamPanel.getByLabel("Email address").fill("stale@alpha.example.test");
  await teamPanel
    .getByRole("button", { name: "Send invitation", exact: true })
    .click();
  await alphaInviteGate.started;
  await expect(select).toBeDisabled();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await expect(select).toBeEnabled();
  await select.selectOption(orgB.id);
  await expect(select).toHaveValue(orgB.id);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(teamPanel.getByText("Beta Owner")).toBeVisible();

  betaInviteGate = makeGate();
  await teamPanel.getByLabel("Email address").fill("beta@beta.example.test");
  await teamPanel
    .getByRole("button", { name: "Send invitation", exact: true })
    .click();
  await betaInviteGate.started;
  await expect(select).toBeDisabled();

  // Releasing stale orgA write must NOT unlock orgB or overwrite Beta's list/form!
  alphaInviteGate.release();
  await alphaInviteGate.completed;
  await expect(select).toBeDisabled();
  await expect(teamPanel.getByText("Beta Owner")).toBeVisible();
  await expect(teamPanel.getByLabel("Email address")).toHaveValue(
    "beta@beta.example.test",
  );
  betaInviteGate.release();
  await betaInviteGate.completed;
  await expect(select).toBeEnabled();

  // 6) 320px narrow mobile check on Team settings view.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 7) 403 clears stale team list & hides invite form; ADMIN sees no Remove button.
  await select.selectOption(orgA.id);
  alphaGetMode = "403";
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Your role does not allow this action.",
  );
  await expect(teamPanel.getByText("Alpha Owner")).toHaveCount(0);
  await expect(
    teamPanel.getByRole("button", { name: "Send invitation" }),
  ).toHaveCount(0);

  // ADMIN role: read list works, Remove button hidden.
  const adminUser = await actor(orgA.id, "ADMIN");
  users.push(adminUser.id);
  alphaMembers = [
    {
      userId: owner.id,
      role: "OWNER",
      user: { name: "Alpha Owner", email: "owner@alpha.example.test" },
    },
    {
      userId: alphaMemberId,
      role: "EDITOR",
      user: { name: "Alpha Editor", email: "editor@alpha.example.test" },
    },
  ];
  alphaGetMode = "ok";
  await page.context().clearCookies();
  await signInSession(page, adminUser.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(teamPanel.getByText("Alpha Editor")).toBeVisible();
  await expect(teamPanel.getByRole("button", { name: "Remove" })).toHaveCount(
    0,
  );

  // 401 on refresh clears stale members and triggers session reload.
  let meAfter401 = false;
  await page.route("**/auth/me", async (route) => {
    if (alphaGetMode === "401") {
      meAfter401 = true;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Please sign in." } }),
      });
    } else {
      await route.continue();
    }
  });
  alphaGetMode = "401";
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect.poll(() => meAfter401).toBe(true);
  await expect(teamPanel.getByText("Alpha Editor")).toHaveCount(0);
});

test("Task C-Errors: unfamiliar upstream provider text collapses to generic copy on AssetLibrary, GeneratedMedia, and RenderPanel", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Safe Copy Org", timezone: "UTC" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);

  await page.route(`**/workspaces/${org.id}/assets?*`, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "S3 replica cluster s3-ap-south-2 timed out" },
      }),
    }),
  );
  await page.route(
    `**/workspaces/${org.id}/media-generations/status`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          workerOnline: true,
          storageConfigured: true,
          billingMode: "credits",
          models: [],
        }),
      }),
  );
  await page.route(
    `**/workspaces/${org.id}/media-generations?take=50`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              id: "11111111-1111-4111-8111-111111111199",
              state: "FAILED",
              request: {
                kind: "image",
                model: "synthetic-image-1",
                prompt: "Unfamiliar error test",
              },
              createdAt: "2026-12-20T00:00:00.000Z",
              quotedCredits: 4,
              actualCostUsd: null,
              assetId: null,
              attachedRevision: null,
              cancellationRequestedAt: null,
              error: "Upstream vendor fault code E_MEDIA_QUOTA_SHARD_12",
            },
          ],
        }),
      }),
  );
  await page.route(`**/workspaces/${org.id}/renders*`, (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "FFmpeg worker pod render-west-09 crashed" },
      }),
    }),
  );

  await signInSession(page, user.headers.cookie);
  await page.goto("/");

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await expect(page.getByRole("alert").first()).toHaveText(
    "Could not load assets. Please try again.",
  );
  await page.unroute(`**/workspaces/${org.id}/assets?*`);

  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  await expect(
    page
      .getByRole("article", { name: "Generation: Unfamiliar error test" })
      .getByRole("alert"),
  ).toHaveText("Generation failed. Review status and credits before retrying.");

  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();
  await expect(page.locator(".render-composer [role='alert']")).toHaveText(
    "Could not load renders. Please try again.",
  );
});

for (const action of ["authorize", "disconnect", "refresh"] as const) {
  test(`Social access denial on ${action} removes cached channels and actions`, async ({
    page,
  }) => {
    await resetFixtureRateBudget();
    const org = await db.organization.create({
      data: { name: "Channel permissions", timezone: "UTC" },
    });
    orgs.push(org.id);
    const user = await actor(org.id, "OWNER");
    users.push(user.id);
    const panel = page.locator(".social-panel");
    const path = `**/workspaces/${org.id}/social-connections`;
    const denial = {
      status: action === "authorize" ? 401 : 403,
      json: { error: { message: "private-denial-detail" } },
    };
    const listRe = new RegExp(
      `/workspaces/${org.id}/social-connections(?:\\?|$)`,
    );
    let reads = 0;
    await page.route(listRe, (route) =>
      route.fulfill(
        ++reads === 1
          ? {
              json: {
                organizationId: org.id,
                items: [
                  {
                    id: "channel",
                    organizationId: org.id,
                    provider: "YOUTUBE",
                    accountLabel: "Private channel",
                    externalAccountId: "private-id",
                    scopes: [],
                    tokenExpiresAt: null,
                    refreshTokenExpiresAt: null,
                    refreshPendingAt: null,
                    revokedAt: null,
                  },
                ],
                includedItems: [],
                missingIncludedIds: [],
                totalCount: 1,
                nonRevokedCount: 1,
                locallyEligibleCount: 0,
                take: 50,
                nextCursor: null,
                hasMore: false,
                truncated: false,
                evaluatedAt: new Date().toISOString(),
              },
            }
          : denial,
      ),
    );
    await page.route(path + "/youtube/authorize", (route) =>
      route.fulfill(denial),
    );
    await page.route(path + "/channel/revoke-provider", (route) =>
      route.fulfill(
        action === "refresh"
          ? { json: { providerRevocation: "CONFIRMED" } }
          : denial,
      ),
    );
    await signInSession(page, user.headers.cookie);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
    await expect(panel).toContainText("Private channel");
    if (action === "authorize") {
      await panel
        .getByRole("button", { name: "Connect or reconnect YouTube" })
        .click();
    } else {
      page.once("dialog", (dialog) => dialog.accept());
      await panel
        .getByRole("button", { name: "Disconnect and revoke" })
        .click();
    }
    await expect(panel.getByRole("alert")).toContainText(
      action === "authorize" ? "Session expired" : "Access denied",
    );
    await expect(panel).not.toContainText(
      /Private channel|private-id|private-denial-detail|revocation confirmed/,
    );
    await expect(panel.getByRole("button")).toHaveCount(0);
    expect(reads).toBe(action === "refresh" ? 2 : 1);
  });
}
