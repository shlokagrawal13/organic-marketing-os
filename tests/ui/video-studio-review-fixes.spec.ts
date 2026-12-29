import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import "../support/isolated";

const headers = { "X-Requested-With": "MarketingOS" };

async function bootstrapWorkspace(
  page: import("@playwright/test").Page,
  tag: string,
) {
  const email = `${tag}-${randomUUID()}@example.test`;
  const password = "Isolated browser password 123";
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: { name: `QA ${tag}`, email, password },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: `Org ${tag}`, timezone: "UTC" },
    })
  ).json();
  return { email, password, org, root: `/api/workspaces/${org.id}` };
}

async function uploadFixture(
  page: import("@playwright/test").Page,
  root: string,
  relPath: string,
  name: string,
  mime: string,
) {
  const r = await page.request.post(`${root}/assets`, {
    headers,
    multipart: {
      file: { name, mimeType: mime, buffer: fs.readFileSync(relPath) },
      rightsConfirmed: "true",
      tags: "review-fix",
      rightsNote: "Synthetic fixture for automated review regression test",
    },
  });
  expect(r.status()).toBe(201);
  return (await r.json()).asset;
}

test("B: ASR transcript confirmation clears on every edit, invalidates synchronously on source/revision changes, blocks A->B->A resurrection, enforces undo/focus/read-only safety", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { root, org } = await bootstrapWorkspace(page, "asr-stale");
  const wavA = await uploadFixture(
    page,
    root,
    ".local/media-fixtures/tone.wav",
    "voice-a.wav",
    "audio/wav",
  );
  const wavB = await uploadFixture(
    page,
    root,
    ".local/media-fixtures/tone.wav",
    "voice-b.wav",
    "audio/wav",
  );

  const created = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: "ASR Review Video",
        platform: "YouTube",
        format: "Video",
        hook: "ASR hook",
        body: "Body copy",
        cta: "CTA",
        scenes: [
          {
            id: "asr-s1",
            purpose: "Opening",
            duration: 4,
            voiceover: "Hello friends. Try this today!",
            visual: "Hero",
            visualFit: "contain",
            cameraMotion: "static",
            onScreenText: "Hi",
            caption: "Original fallback",
            captionCues: [{ start: 0.2, end: 1.4, text: "Original cue" }],
            transition: "Cut",
            music: "",
            sfx: "",
            cta: "",
            visualAssetId: null,
            audioAssetId: wavA.id,
          },
        ],
      },
    })
  ).json();

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("ASR Review Video", { exact: true }).click();
  const card = page.locator('[data-scene-id="asr-s1"]');
  await expect(card).toBeVisible();
  await expect(card.locator("[data-asr-panel]")).toHaveCount(1);
  await card.getByText("Transcript & caption alignment (ASR)").click();

  const reviewCheck = card.getByLabel(
    "I reviewed and edited these cues before replacing the scene captions.",
  );
  const applyBtn = card.getByRole("button", {
    name: "Replace scene caption cues",
  });
  const draftBtn = card.getByRole("button", {
    name: "Draft timed cues from script (fixture)",
  });
  const discardBtn = card.getByRole("button", { name: "Discard draft cues" });
  const cue1Text = card.getByLabel("Transcript cue 1 text");
  const cue1Start = card.getByLabel("Transcript cue 1 start");
  const cue1End = card.getByLabel("Transcript cue 1 end");

  await draftBtn.click();
  await reviewCheck.check();
  const timed = card.getByText("Timed captions (1)", { exact: true });
  await timed.click();
  const existingCue = card.getByRole("textbox", {
    name: "Caption text",
    exact: true,
  });
  await existingCue.fill("Manual caption edit");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();
  await existingCue.fill("Original cue");
  await expect(applyBtn).toBeDisabled();
  await timed.click();
  await discardBtn.click();

  const script = card.getByLabel("Voiceover");
  await script.fill("a".repeat(301));
  await draftBtn.click();
  await expect(
    card.locator("[data-asr-panel]").getByRole("alert"),
  ).toContainText("No captions were replaced.");
  await expect(applyBtn).toHaveCount(0);
  await script.fill("One. Two. Three. Four. Five. Six. Seven.");
  await draftBtn.click();
  await expect(card.getByLabel("Transcript cue 7 text")).toHaveValue("Seven.");
  await discardBtn.click();
  await script.fill("Hello friends. Try this today!");

  // 1. Editing text after checking reviewed MUST clear checkbox and disable apply.
  await draftBtn.click();
  await expect(card).toContainText("NOT live speech transcription");
  await reviewCheck.check();
  await expect(applyBtn).toBeEnabled();
  await cue1Text.fill("Edited after review");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();

  // 2. Editing start time after checking reviewed MUST clear checkbox and disable apply.
  await reviewCheck.check();
  await cue1Start.fill("0.25");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();

  // 3. Editing end time after checking reviewed MUST clear checkbox and disable apply.
  await reviewCheck.check();
  await cue1End.fill("1.5");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();

  // 4. Changing scene duration after review MUST mark stale and block apply.
  await reviewCheck.check();
  await card.getByLabel("Duration (seconds)", { exact: true }).fill("5");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();
  await expect(card).toContainText(/stale/i);

  // 5. Changing voiceover script invalidates confirmation.
  await draftBtn.click();
  await reviewCheck.check();
  await card.getByLabel("Voiceover").fill("Updated script sentence.");
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();

  // 6. Audio A -> B -> A MUST NOT resurrect prior confirmation or apply eligibility.
  await draftBtn.click();
  await reviewCheck.check();
  const audioSelect = card.getByRole("combobox", { name: "Narration audio" });
  await audioSelect.selectOption(wavB.id);
  await expect(reviewCheck).not.toBeChecked();
  await expect(applyBtn).toBeDisabled();
  await audioSelect.selectOption(wavA.id);
  await expect(applyBtn).toBeDisabled();
  await expect(card).toContainText(/stale/i);

  // 7. Undo invalidates confirmation synchronously.
  await draftBtn.click();
  await reviewCheck.check();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(applyBtn).toBeDisabled();

  // 8. Revision bump (Save draft -> newer revision) marks proposal stale and blocks apply.
  const revBefore = await page.locator(".editor-top").textContent();
  await audioSelect.selectOption(wavA.id);
  await draftBtn.click();
  await reviewCheck.check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/content/${created.id}`),
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  await expect(page.locator(".editor-top")).toContainText(/Revision [2-9]\d*/);
  expect(await page.locator(".editor-top").textContent()).not.toBe(revBefore);
  await expect(applyBtn).toBeDisabled();
  await expect(card).toContainText(/stale/i);

  // 9. Discard restores focus to draftBtn.
  await discardBtn.click();
  await expect(draftBtn).toBeFocused();

  // 10. Removing audio disables draft & hides/clears stale proposal.
  await draftBtn.click();
  await reviewCheck.check();
  await audioSelect.selectOption("");
  await expect(draftBtn).toBeDisabled();
  await expect(applyBtn).toBeHidden();

  // 11. Fresh draft -> apply -> focus restored -> atomic Undo with ZERO server writes.
  await audioSelect.selectOption(wavA.id);
  await draftBtn.click();
  await reviewCheck.check();
  let writes = 0;
  const onReq = (req: import("@playwright/test").Request) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) &&
      req.url().includes(`/api/workspaces/${org.id}/content/${created.id}`)
    ) {
      writes += 1;
    }
  };
  page.on("request", onReq);
  await applyBtn.click();
  await expect(draftBtn).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  page.off("request", onReq);
  expect(writes).toBe(0);
  await card.getByText("Timed captions (1)", { exact: true }).click();
  await expect(
    card.getByRole("textbox", { name: "Caption text", exact: true }),
  ).toHaveValue("Original cue");

  // 12. While saving (busy), every ASR mutation control is disabled.
  await draftBtn.click();
  await reviewCheck.check();
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((r) => {
    releaseSave = r;
  });
  await page.route(
    `**/api/workspaces/${org.id}/content/${created.id}`,
    async (route) => {
      if (route.request().method() === "PUT") {
        await saveGate;
        await route.continue().catch(() => {});
      } else {
        await route.continue();
      }
    },
  );
  const saveDone = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      r.url().includes(`/content/${created.id}`),
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(cue1Text).toBeDisabled();
  await expect(cue1Start).toBeDisabled();
  await expect(cue1End).toBeDisabled();
  await expect(reviewCheck).toBeDisabled();
  await expect(applyBtn).toBeDisabled();
  await expect(discardBtn).toBeDisabled();
  await expect(draftBtn).toBeDisabled();
  releaseSave();
  await saveDone;
  await page.unroute(`**/api/workspaces/${org.id}/content/${created.id}`);
  await expect(page.locator(".editor-top")).toContainText(/Revision [2-9]\d*/);
});

test("C & D: Scene AI fails closed without binding, isolates shared scene IDs/unsaved drafts/revisions/workspaces/access-loss, deduplicates rapid clicks, validates output, handles cue overflow & manual edits, preserves unrelated assets, and restores focus", async ({
  browser,
}) => {
  test.setTimeout(180000);
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await ctx.newPage();
  const { email, password, org, root } = await bootstrapWorkspace(
    page,
    "scene-ai",
  );
  const orgB = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Org scene-ai B", timezone: "UTC" },
    })
  ).json();

  const img = await uploadFixture(
    page,
    root,
    ".local/media-fixtures/product.png",
    "ai-img.png",
    "image/png",
  );
  const wav = await uploadFixture(
    page,
    root,
    ".local/media-fixtures/tone.wav",
    "ai-wav.wav",
    "audio/wav",
  );

  const sharedScene = {
    id: "shared-s1",
    purpose: "Hook opening",
    duration: 5,
    voiceover: "Initial voiceover.",
    visual: "Hero frame",
    visualFit: "cover",
    cameraMotion: "slow-zoom",
    onScreenText: "Original text",
    caption: "Original caption",
    captionCues: [{ start: 0.5, end: 4.5, text: "Long cue to test shrink" }],
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
    visualAssetId: img.id,
    audioAssetId: wav.id,
    audioVolume: 0.65,
    audioMuted: false,
    audioStartOffset: 0.25,
  };
  const item1 = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: "AI Item One",
        platform: "YouTube",
        format: "Video",
        hook: "Hook 1",
        body: "Body 1",
        cta: "CTA 1",
        scenes: [
          sharedScene,
          {
            ...sharedScene,
            id: "other-s2",
            purpose: "Second scene untouched",
            captionCues: [],
          },
        ],
      },
    })
  ).json();
  await page.request.post(`${root}/content`, {
    headers,
    data: {
      title: "AI Item Two",
      platform: "YouTube",
      format: "Video",
      hook: "Hook 2",
      body: "Body 2",
      cta: "CTA 2",
      scenes: [{ ...sharedScene, purpose: "Item 2 purpose" }],
    },
  });
  const orgBContent = await page.request.post(
    `/api/workspaces/${orgB.id}/content`,
    {
      headers,
      data: {
        title: "Org B Same Scene",
        platform: "YouTube",
        format: "Video",
        hook: "Hook B",
        body: "Body B",
        cta: "CTA B",
        scenes: [
          {
            ...sharedScene,
            purpose: "Org B purpose",
            visualAssetId: null,
            audioAssetId: null,
          },
        ],
      },
    },
  );
  expect(orgBContent.status()).toBe(201);

  // Mock AI status & controlled jobs list/create/cancel.
  let serverJobs: any[] = [];
  let postCount = 0;
  let releasePost: (() => void) | null = null;
  let nextJobsStatus = 200;
  let nextStatusPayload = {
    configured: true,
    workerActive: true,
    providers: [],
    usage: [],
    credits: { mode: "off", prices: {} },
  };
  let cancelCount = 0;

  await page.route(`**/api/workspaces/${org.id}/ai/status`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(nextStatusPayload),
    }),
  );
  await page.route(`**/api/workspaces/${org.id}/ai/jobs`, async (route) => {
    if (route.request().method() === "POST") {
      postCount += 1;
      const body = route.request().postDataJSON();
      if (releasePost) {
        await new Promise<void>((resolve) => {
          const prev = releasePost;
          releasePost = () => {
            prev?.();
            resolve();
          };
        });
      }
      const createdJob = {
        id: randomUUID(),
        task: body.task,
        status: "QUEUED",
        createdAt: new Date().toISOString(),
        input: { prompt: body.prompt, scene: body.scene },
        output: null,
      };
      serverJobs = [createdJob, ...serverJobs];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(createdJob),
      });
      return;
    }
    if (nextJobsStatus !== 200) {
      await route.fulfill({
        status: nextJobsStatus,
        contentType: "application/json",
        body: JSON.stringify({ message: "Forbidden" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(serverJobs),
    });
  });
  await page.route(
    `**/api/workspaces/${org.id}/ai/jobs/*/cancel`,
    async (route) => {
      cancelCount += 1;
      const jobId = route.request().url().split("/ai/jobs/")[1]?.split("/")[0];
      serverJobs = serverJobs.map((j) =>
        j.id === jobId ? { ...j, status: "CANCELED" } : j,
      );
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    },
  );
  await page.route(`**/api/workspaces/${orgB.id}/ai/status`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(nextStatusPayload),
    }),
  );
  await page.route(`**/api/workspaces/${orgB.id}/ai/jobs`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(serverJobs),
    }),
  );

  // Seed legacy unbound SUCCEEDED scene job sharing id="shared-s1".
  serverJobs = [
    {
      id: randomUUID(),
      task: "scene",
      status: "SUCCEEDED",
      createdAt: new Date().toISOString(),
      input: { prompt: "Unbound legacy rewrite prompt", scene: sharedScene },
      output: {
        id: "evil-id",
        purpose: "LEGACY LEAK SHOULD NEVER SHOW",
        duration: 3,
        voiceover: "Wrong item text",
        visual: "Wrong visual",
        onScreenText: "Wrong overlay",
        caption: "Wrong caption",
        transition: "Cut",
        music: "",
        sfx: "",
        cta: "",
      },
    },
  ];

  await page.goto("/");
  const jobsLoaded = page.waitForResponse(
    (r) =>
      r.request().method() === "GET" &&
      r.url().includes(`/api/workspaces/${org.id}/ai/jobs`),
  );
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await jobsLoaded;
  await page.getByText("AI Item One", { exact: true }).click();

  const s1Panel = page.locator('[data-scene-ai-panel="shared-s1"]');
  await expect(
    s1Panel.getByLabel("Rewrite direction for Scene 1"),
  ).toBeVisible();
  // 1. FAIL CLOSED: Unbound legacy job must NOT show "Review latest scene rewrite" or "Dismiss suggestion"!
  await expect(
    s1Panel.getByRole("button", { name: "Review latest scene rewrite" }),
  ).toBeHidden();
  await expect(
    s1Panel.getByRole("button", { name: "Dismiss suggestion" }),
  ).toBeHidden();

  // 2. Duplicate rapid click test: hold POST and click Rewrite twice synchronously -> exactly 1 POST.
  let resolveHold!: () => void;
  releasePost = () => resolveHold?.();
  const holdPromise = new Promise<void>((r) => {
    resolveHold = r;
  });
  await s1Panel
    .getByLabel("Rewrite direction for Scene 1")
    .fill("Make opening punchier for launch day");
  const rewriteBtn = s1Panel.getByRole("button", {
    name: /Rewrite this scene/,
  });
  await rewriteBtn.evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await expect.poll(() => postCount).toBe(1);
  releasePost?.();
  releasePost = null;
  await holdPromise;
  await expect(s1Panel).toContainText("queued");
  const queuedJobId = serverJobs[0].id;

  // 3. Item Two sharing scene ID "shared-s1" MUST NOT see Item One's queued job or Cancel!
  await page.getByRole("button", { name: "Back to content" }).click();
  await page.getByText("AI Item Two", { exact: true }).click();
  await expect(
    s1Panel.getByRole("button", { name: "Cancel queued rewrite" }),
  ).toBeHidden();
  await expect(s1Panel).not.toContainText("queued");

  // 4. Org B sharing scene ID "shared-s1" MUST NOT see Org A's queued job!
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await expect(
    page.getByText("Org B Same Scene", { exact: true }),
  ).toBeVisible();
  await page.getByText("Org B Same Scene", { exact: true }).click();
  await expect(
    s1Panel.getByRole("button", { name: "Cancel queued rewrite" }),
  ).toBeHidden();
  await page.getByLabel("Active workspace").selectOption(org.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await expect(page.getByText("AI Item One", { exact: true })).toBeVisible();

  // 5. Return to Item One -> after switching workspace, session binding was cleared (fail closed).
  await page.getByText("AI Item One", { exact: true }).click();
  await expect(
    s1Panel.getByRole("button", { name: "Cancel queued rewrite" }),
  ).toBeHidden();
  expect(cancelCount).toBe(0);

  // 6. Queue fresh rewrite on Item One, complete via polling with MALFORMED output -> rejected safely!
  await s1Panel
    .getByLabel("Rewrite direction for Scene 1")
    .fill("Queue malformed validation test");
  await rewriteBtn.click();
  await expect(s1Panel).toContainText("queued");
  const badJobId = serverJobs[0].id;
  serverJobs = serverJobs.map((j) =>
    j.id === badJobId
      ? {
          ...j,
          status: "SUCCEEDED",
          output: {
            id: "evil-override",
            visualAssetId: null,
            purpose: "Bad output",
            duration: 0,
            voiceover: "Bad",
            visual: "Bad",
            onScreenText: "Bad",
            caption: "Bad",
            transition: "Cut",
            music: "",
            sfx: "",
            cta: "",
          },
        }
      : j,
  );
  await expect(
    s1Panel.getByRole("button", { name: "Review latest scene rewrite" }),
  ).toBeVisible({ timeout: 8000 });
  await s1Panel
    .getByRole("button", { name: "Review latest scene rewrite" })
    .click();
  await expect(s1Panel).toContainText("invalid duration");
  await expect(
    s1Panel.getByRole("button", { name: "Accept suggestion" }),
  ).toBeDisabled();
  await s1Panel
    .getByRole("button", { name: "Dismiss suggestion" })
    .or(s1Panel.getByRole("button", { name: "Reject suggestion" }))
    .click();
  await expect(rewriteBtn).toBeFocused();

  // 7. Queue fresh rewrite, reorder scene 1 -> scene 2, edit locally, complete with SHRINKING duration (3s < 4.5s cue), verify warning + disabled cue checkbox + untouched scene 2 + Undo + focus!
  await s1Panel
    .getByLabel("Rewrite direction for Scene 1")
    .fill("Queue duration shrink and reorder test");
  await rewriteBtn.click();
  await expect(s1Panel).toContainText("queued");
  const shrinkJobId = serverJobs[0].id;

  // Pause autosave PUT during step 7 so local edits stay at Revision 1 until step 8 explicitly saves Revision 2.
  const holdAutosave = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "PUT") {
      await route.abort("failed");
      return;
    }
    await route.continue();
  };
  await page.route(
    `**/api/workspaces/${org.id}/content/${item1.id}`,
    holdAutosave,
  );
  // Flip job to SUCCEEDED, reorder scene 1 -> scene 2, and edit locally at same Rev 1.
  serverJobs = serverJobs.map((j) =>
    j.id === shrinkJobId
      ? {
          ...j,
          status: "SUCCEEDED",
          output: {
            id: "evil-id-2",
            visualAssetId: null,
            audioAssetId: null,
            purpose: "Shortened punchy hook",
            duration: 3,
            voiceover: "Short VO.",
            visual: "Tight hero",
            onScreenText: "Quick launch",
            caption: "Short caption",
            transition: "Fade",
            music: "",
            sfx: "",
            cta: "Go",
          },
        }
      : j,
  );
  // Move scene 1 later -> now Scene 2, and make a local edit after request (still Revision 1!).
  await page
    .getByRole("button", { name: "Move scene 1 later", exact: true })
    .click();
  const movedCard = page.locator('[data-scene-id="shared-s1"]');
  await movedCard
    .getByLabel("Scene purpose")
    .fill("Edited locally after request");
  const movedPanel = page.locator('[data-scene-ai-panel="shared-s1"]');
  await expect(
    movedPanel.getByRole("button", { name: "Review latest scene rewrite" }),
  ).toBeVisible({ timeout: 8000 });
  await movedPanel
    .getByRole("button", { name: "Review latest scene rewrite" })
    .click();
  // Local edit warning shown!
  await expect(movedPanel).toContainText("edited this scene after requesting");
  // Cue checkbox disabled because 3s < 4.5s cue!
  const cueKeepCheck = movedPanel.getByLabel(/shorter than existing captions/);
  await expect(cueKeepCheck).toBeDisabled();
  await expect(cueKeepCheck).not.toBeChecked();

  let contentWrites = 0;
  const countWrite = (req: import("@playwright/test").Request) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) &&
      req.url().includes(`/api/workspaces/${org.id}/content/${item1.id}`)
    ) {
      contentWrites += 1;
    }
  };
  page.on("request", countWrite);
  await movedPanel.getByRole("button", { name: "Accept suggestion" }).click();
  await expect(movedCard.getByLabel("Scene purpose")).toHaveValue(
    "Shortened punchy hook",
  );
  // Focus returns to Rewrite button after accepting.
  await expect(
    movedPanel.getByRole("button", { name: /Rewrite this scene/ }),
  ).toBeFocused();
  // Scene ID & unrelated scene untouched!
  await expect(
    page.locator('[data-scene-id="other-s2"]').getByLabel("Scene purpose"),
  ).toHaveValue("Second scene untouched");
  // Undo restores exact prior edited purpose & cue with zero server writes!
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(movedCard.getByLabel("Scene purpose")).toHaveValue(
    "Edited locally after request",
  );
  await movedCard.getByText("Timed captions (1)", { exact: true }).click();
  await expect(
    movedCard.getByRole("textbox", { name: "Caption text", exact: true }),
  ).toHaveValue("Long cue to test shrink");
  page.off("request", countWrite);
  expect(contentWrites).toBe(0);
  await page.unroute(
    `**/api/workspaces/${org.id}/content/${item1.id}`,
    holdAutosave,
  );

  // 8. Saving Rev 2 invalidates Rev 1 job binding!
  const rev2Panel = page.locator('[data-scene-ai-panel="shared-s1"]');
  await rev2Panel
    .getByLabel("Rewrite direction for Scene 2")
    .fill("Queue on Rev 1 before save");
  await rev2Panel.getByRole("button", { name: /Rewrite this scene/ }).click();
  await expect(rev2Panel).toContainText("queued");
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/content/${item1.id}`),
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  await expect(page.locator(".editor-top")).toContainText("Revision 2");
  await expect(
    rev2Panel.getByRole("button", { name: "Cancel queued rewrite" }),
  ).toBeHidden();

  // 8b. AWAITING_REVIEW job on Rev 2 cannot show Review/Accept until APPROVED.
  await rev2Panel
    .getByLabel("Rewrite direction for Scene 2")
    .fill("Queue awaiting review job test");
  await rev2Panel.getByRole("button", { name: /Rewrite this scene/ }).click();
  await expect(rev2Panel).toContainText("queued");
  const awaitingJobId = serverJobs[0].id;
  serverJobs = serverJobs.map((j) =>
    j.id === awaitingJobId
      ? {
          ...j,
          status: "SUCCEEDED",
          agentRun: {
            id: randomUUID(),
            graphVersion: "1",
            state: "AWAITING_REVIEW",
            _count: { steps: 1 },
          },
          output: {
            purpose: "Unapproved suggestion",
            duration: 5,
            voiceover: "Unapproved",
            visual: "V",
            onScreenText: "O",
            caption: "C",
            transition: "Cut",
            music: "",
            sfx: "",
            cta: "",
          },
        }
      : j,
  );
  await page.waitForResponse((r) =>
    r.url().includes(`/api/workspaces/${org.id}/ai/jobs`),
  );
  await expect(
    rev2Panel.getByRole("button", { name: "Review latest scene rewrite" }),
  ).toBeHidden();

  // 9. Access loss (403 on /ai/jobs) clears protected state cleanly while a job is actively polling.
  await rev2Panel
    .getByLabel("Rewrite direction for Scene 2")
    .fill("Queue active job before 403 loss");
  await rev2Panel.getByRole("button", { name: /Rewrite this scene/ }).click();
  await expect(rev2Panel).toContainText("queued");
  nextJobsStatus = 403;
  await page.waitForResponse(
    (r) =>
      r.url().includes(`/api/workspaces/${org.id}/ai/jobs`) &&
      r.status() === 403,
    { timeout: 8000 },
  );
  await expect(page.locator(".alert.error")).toContainText(
    "Workspace AI access is unavailable.",
  );

  // 10. Fresh browser context reload verifies saved audioVolume/audioMuted/audioStartOffset round-trip!
  await ctx.close();
  const ctx2 = await browser.newContext({
    viewport: { width: 320, height: 740 },
  });
  const fresh = await ctx2.newPage();
  expect(
    (
      await fresh.request.post("/api/auth/login", {
        headers,
        data: { email, password },
      })
    ).status(),
  ).toBe(201);
  await fresh.goto("/");
  await fresh.getByRole("button", { name: "Open navigation" }).click();
  await fresh
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await fresh.getByText("AI Item One", { exact: true }).click();
  const freshCard = fresh.locator('[data-scene-id="shared-s1"]');
  await expect(freshCard.getByLabel(/Narration volume/)).toHaveValue("0.65");
  await expect(
    freshCard.getByLabel("Audio start offset (seconds)"),
  ).toHaveValue("0.25");
  // Zero horizontal overflow at 320px!
  expect(
    await fresh.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await ctx2.close();
  void queuedJobId;
});

test("C: discarded unsaved draft A rewrite never attaches to unsaved draft B sharing the same scene ID, and AI history stays readable", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await ctx.newPage();
  const { org, root } = await bootstrapWorkspace(page, "unsaved-draft");

  await page.route(`**/api/workspaces/${org.id}/ai/status`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        configured: true,
        workerActive: true,
        providers: [],
        usage: [],
        credits: { mode: "off", prices: {} },
      }),
    }),
  );

  let releaseCreate!: () => void;
  const createHold = new Promise<void>((r) => {
    releaseCreate = r;
  });
  let postHits = 0;
  let draftAJob: any = null;
  const contentJobId = randomUUID();
  const sharedDraftScene = {
    id: "draft-shared-s1",
    purpose: "Shared unsaved scene",
    duration: 4,
    voiceover: "Hello",
    visual: "Hero",
    onScreenText: "Hi",
    caption: "Cap",
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
  };
  await page.route(`**/api/workspaces/${org.id}/ai/jobs`, async (route) => {
    if (route.request().method() === "POST") {
      postHits += 1;
      const body = route.request().postDataJSON();
      await createHold;
      draftAJob = {
        id: randomUUID(),
        task: "scene",
        status: "QUEUED",
        createdAt: new Date().toISOString(),
        input: { prompt: body.prompt, scene: body.scene },
        output: null,
      };
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(draftAJob),
      });
      return;
    }
    const contentJob = {
      id: contentJobId,
      task: "content",
      status: "SUCCEEDED",
      createdAt: new Date().toISOString(),
      input: { prompt: "Seed unsaved draft" },
      output: {
        title: "Unsaved Draft Template",
        platform: "YouTube",
        format: "Video",
        hook: "Hook",
        body: "Body",
        cta: "CTA",
        scenes: [sharedDraftScene],
      },
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(draftAJob ? [draftAJob, contentJob] : [contentJob]),
    });
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Create with AI", exact: true })
    .click();
  await page.getByRole("button", { name: "Review as a draft" }).click();
  const panel = page.locator('[data-scene-ai-panel="draft-shared-s1"]');
  await panel
    .getByLabel("Rewrite direction for Scene 1")
    .fill("Delayed rewrite for unsaved draft A");
  await panel.getByRole("button", { name: /Rewrite this scene/ }).click();
  await expect.poll(() => postHits).toBe(1);

  // Release delayed POST right after discarding Draft A and opening fresh unsaved Draft B!
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Back to content" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Create with AI", exact: true })
    .click();
  await page.getByRole("button", { name: "Review as a draft" }).click();
  releaseCreate();

  // Draft B shares scene ID "draft-shared-s1" and contentId=null, yet must NOT inherit Draft A's job!
  await expect(
    panel.getByRole("button", { name: "Cancel queued rewrite" }),
  ).toBeHidden();
  await expect(panel).not.toContainText("queued");

  // Also check Create with AI history remains readable under existing permissions (content job stays visible).
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Back to content" }).click();
  await expect(
    page.getByText("Unsaved Draft Template", { exact: true }),
  ).toBeVisible();
  await ctx.close();
  void root;
});
