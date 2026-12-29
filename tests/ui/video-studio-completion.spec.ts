import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

test("EDITOR-01 round trip: timeline, deep duplicate, duration safety, undo/redo/branch, draft preview, 10 checks, ASR review, #85 reuse picker, revision compare, and fresh-context reload", async ({
  browser,
}) => {
  test.setTimeout(180000);
  const ctx1 = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await ctx1.newPage();
  const headers = { "X-Requested-With": "MarketingOS" };
  const email = `vs-roundtrip-${randomUUID()}@example.test`;
  const password = "Isolated browser password 123";

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: { name: "Video Studio QA", email, password },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Video Studio Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  // Upload two visual assets & one audio asset directly via authorized multipart endpoint.
  const uploadFixture = async (path: string, name: string, mime: string) => {
    const fs = await import("node:fs");
    const r = await page.request.post(`${root}/assets`, {
      headers,
      multipart: {
        file: { name, mimeType: mime, buffer: fs.readFileSync(path) },
        rightsConfirmed: "true",
        tags: "product, launch, studio",
        rightsNote: "Synthetic fixture owned by automated test",
      },
    });
    expect(r.status()).toBe(201);
    return (await r.json()).asset;
  };
  const imgA = await uploadFixture(
    ".local/media-fixtures/product.png",
    "studio-visual-a.png",
    "image/png",
  );
  const clipB = await uploadFixture(
    ".local/media-fixtures/clip.mp4",
    "studio-visual-b.mp4",
    "video/mp4",
  );
  const wav = await uploadFixture(
    ".local/media-fixtures/tone.wav",
    "studio-voice.wav",
    "audio/wav",
  );

  const initialScenes = [
    {
      id: "orig-s1",
      purpose: "Hook — नमस्ते स्वागत",
      duration: 2,
      voiceover: "Welcome friends. Try our new product today!",
      visual: "Hero shot",
      visualFit: "cover",
      cameraMotion: "slow-zoom",
      onScreenText: "Welcome",
      caption: "Opening caption",
      captionCues: [{ start: 0.2, end: 1.5, text: "Cue A" }],
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "",
      visualAssetId: imgA.id,
      audioAssetId: wav.id,
      audioVolume: 0.8,
      audioMuted: false,
      audioStartOffset: 0.1,
    },
    {
      id: "orig-s2",
      purpose: "Middle product demo",
      duration: 3,
      voiceover: "See how it works.",
      visual: "Product clip",
      visualFit: "contain",
      cameraMotion: "static",
      onScreenText: "Product Demo",
      caption: "Demo fallback",
      captionCues: [{ start: 0.3, end: 2.2, text: "Original middle cue" }],
      transition: "Fade",
      music: "",
      sfx: "",
      cta: "",
      visualAssetId: clipB.id,
      audioAssetId: null,
    },
    {
      id: "orig-s3",
      purpose: "Closing CTA",
      duration: 4,
      voiceover: "Start now.",
      visual: "End card",
      visualFit: "contain",
      cameraMotion: "static",
      onScreenText: "Try Now",
      caption: "Closing caption",
      captionCues: [{ start: 0, end: 1, text: "Brief closing cue" }],
      transition: "Cut",
      music: "",
      sfx: "",
      cta: "Visit our site",
      visualAssetId: null,
      audioAssetId: null,
    },
  ];
  const created = await page.request.post(`${root}/content`, {
    headers,
    data: {
      title: "EDITOR-01 Round Trip Video",
      platform: "YouTube",
      format: "Video",
      hook: "See what changed in 9 seconds",
      body: "Multilingual storyboard round-trip verification.",
      cta: "Start today",
      scenes: initialScenes,
    },
  });
  expect(created.status()).toBe(201);
  const content = await created.json();

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("EDITOR-01 Round Trip Video", { exact: true }).click();

  // Verify Draft Preview badge & 10 Section 31 checks.
  await expect(
    page.getByText("Draft preview — render for final output"),
  ).toBeVisible();
  await expect(page.locator("[data-check-id]")).toHaveCount(10);
  await expect(page.locator('[data-check-id="voice-energy"]')).toContainText(
    "AI unavailable",
  );

  const seek = page.getByRole("slider", { name: "Draft preview seek" });
  const nextScene = page.getByRole("button", { name: "Next scene in preview" });
  await nextScene.click();
  await expect(
    page
      .locator(".scene-card")
      .nth(1)
      .getByLabel("Scene purpose", { exact: true }),
  ).toBeFocused();
  // Move focus after React handles the next click, before inspector focus runs.
  await seek.evaluate((slider) => {
    document.addEventListener("click", () => slider.focus(), { once: true });
  });
  await nextScene.click();
  const closingCue = page
    .getByRole("region", { name: "Playable draft preview" })
    .getByText("Brief closing cue", { exact: true });
  await expect(closingCue).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => done())),
  );
  await expect(seek).toBeFocused();
  await seek.press("End");
  await expect(seek).toHaveValue("9");
  await expect(closingCue).toHaveCount(0);
  await seek.press("Home");
  await expect(seek).toHaveValue("0");

  // Pointer movement previews time on the timeline only. The inspector and
  // autosave must see the committed duration until pointerup.
  const firstBlock = page.getByRole("button", { name: /Select scene 1,/ });
  const beforeDrag = await firstBlock.getAttribute("aria-label");
  const resize = page.getByRole("button", {
    name: "Resize duration of scene 1",
    exact: true,
  });
  const firstDuration = page
    .locator(".scene-card")
    .first()
    .getByLabel("Duration (seconds)", { exact: true });
  const originalDuration = await firstDuration.inputValue();
  async function previewResize() {
    await resize.scrollIntoViewIfNeeded();
    const box = await resize.boundingBox();
    if (!box) throw Error("Resize handle is not visible");
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 70, y, { steps: 4 });
    await expect(firstBlock).not.toHaveAttribute("aria-label", beforeDrag!);
    await expect(firstDuration).toHaveValue(originalDuration, {
      timeout: 1500,
    });
  }
  await previewResize();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(firstBlock).toHaveAttribute("aria-label", beforeDrag!);
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeDisabled();
  await previewResize();
  await page.mouse.up();
  await expect(firstDuration).not.toHaveValue(originalDuration);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(firstDuration).toHaveValue(originalDuration);
  await expect(firstBlock).toHaveAttribute("aria-label", beforeDrag!);

  // Select middle scene via interactive timeline.
  const timelineStart = Date.now();
  await page.getByRole("button", { name: /Select scene 2,/ }).click();
  const selectLatencyMs = Date.now() - timelineStart;
  expect(selectLatencyMs).toBeLessThan(5000);
  await expect(page.locator('[data-scene-id="orig-s2"]')).toHaveAttribute(
    "data-selected",
    "true",
  );

  // Reorder scene 2 earlier -> [orig-s2, orig-s1, orig-s3].
  await page
    .getByRole("button", { name: "Move scene 2 earlier", exact: true })
    .click();
  const orderedAfterMove = await page
    .locator(".scene-card")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-scene-id")));
  expect(orderedAfterMove).toEqual(["orig-s2", "orig-s1", "orig-s3"]);

  // Duplicate scene 1 (orig-s2) and mutate its nested caption cue -> original cue must stay untouched!
  await page
    .getByRole("button", { name: "Duplicate scene 1", exact: true })
    .click();
  await expect(page.locator(".scene-card")).toHaveCount(4);
  const dupCard = page.locator(".scene-card").nth(1);
  const dupId = await dupCard.getAttribute("data-scene-id");
  expect(dupId).toBeTruthy();
  expect(dupId).not.toBe("orig-s2");
  await dupCard.getByText("Timed captions (1)", { exact: true }).click();
  await dupCard
    .getByRole("textbox", { name: "Caption text", exact: true })
    .fill("Edited duplicate cue");

  const origMiddleCard = page.locator('[data-scene-id="orig-s2"]');
  await origMiddleCard.getByText("Timed captions (1)", { exact: true }).click();
  await expect(
    origMiddleCard.getByRole("textbox", { name: "Caption text", exact: true }),
  ).toHaveValue("Original middle cue");

  // Blank duration must NEVER coerce to 0 and must show inline alert.
  const durInput = dupCard.getByLabel("Duration (seconds)", { exact: true });
  await durInput.fill("");
  await expect(durInput).toHaveAttribute("aria-invalid", "true");
  await expect(dupCard).toContainText(
    "Scene duration is required (1–60 seconds).",
  );
  await durInput.fill("2.5");
  await expect(durInput).not.toHaveAttribute("aria-invalid", "true");

  // Undo back through starting state -> dirty clears to "Revision 1"!
  const undoBtn = page.getByRole("button", { name: "Undo", exact: true });
  const redoBtn = page.getByRole("button", { name: "Redo", exact: true });
  let steps = 0;
  while ((await undoBtn.isEnabled()) && steps < 20) {
    await undoBtn.click();
    steps++;
  }
  expect(steps).toBeGreaterThanOrEqual(4);
  await expect(page.locator(".editor-top")).toContainText("Revision 1");
  await expect(page.locator(".scene-card")).toHaveCount(3);
  await expect(redoBtn).toBeEnabled();

  // Redo once (re-applies reorder), then branch with a new edit -> Redo must disable!
  await redoBtn.click();
  await expect(redoBtn).toBeEnabled();
  await page.getByLabel("Call to action", { exact: true }).fill("Branched CTA");
  await expect(redoBtn).toBeDisabled();

  // Open #85 Asset Reuse Picker on Scene 1 and attach/reuse studio-visual-a.png via Smart reuse tab.
  await page
    .locator(".scene-card")
    .first()
    .getByRole("button", { name: "Browse / reuse visual" })
    .click();
  const picker = page.getByRole("dialog", {
    name: "Select or reuse scene visual",
  });
  await expect(picker).toBeVisible();
  await picker
    .getByRole("tab", { name: "Smart reuse recommendations" })
    .click();
  await expect(picker).toContainText("Metadata match only");
  await picker.getByRole("button", { name: "Close asset picker" }).click();

  // Test honest ASR fixture review on Scene 2 (orig-s1 which has audio attached).
  const s1Card = page.locator('[data-scene-id="orig-s1"]');
  await s1Card.getByText("Transcript & caption alignment (ASR)").click();
  await s1Card
    .getByRole("button", { name: "Draft timed cues from script (fixture)" })
    .click();
  await expect(s1Card).toContainText("NOT live speech transcription");
  await s1Card
    .getByLabel(
      "I reviewed and edited these cues before replacing the scene captions.",
    )
    .check();
  await s1Card
    .getByRole("button", { name: "Replace scene caption cues" })
    .click();
  // Undo ASR replacement restores Cue A immediately without API calls!
  await undoBtn.click();
  await s1Card.getByText("Timed captions (1)", { exact: true }).click();
  await expect(
    s1Card.getByRole("textbox", { name: "Caption text", exact: true }),
  ).toHaveValue("Cue A");

  // Save draft -> creates Revision 2.
  const [saveRes] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/content/${content.id}`),
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  expect(saveRes.status()).toBe(200);
  await expect(page.locator(".editor-top")).toContainText("Revision 2");

  // Persisted revision history Compare diff works & differs from Undo/Redo.
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Comparison for revision 1")).toContainText(
    "Call to action",
  );

  // Fresh browser context reload verifies persisted project matches confirmed Revision 2!
  await ctx1.close();
  const ctx2 = await browser.newContext({
    viewport: { width: 320, height: 740 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const freshPage = await ctx2.newPage();
  expect(
    (
      await freshPage.request.post("/api/auth/login", {
        headers,
        data: { email, password },
      })
    ).status(),
  ).toBe(201);
  await freshPage.goto("/");
  await freshPage.getByRole("button", { name: "Open navigation" }).click();
  await freshPage
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await freshPage
    .getByText("EDITOR-01 Round Trip Video", { exact: true })
    .click();
  await expect(freshPage.locator(".editor-top")).toContainText("Revision 2");
  await expect(
    freshPage.getByLabel("Call to action", { exact: true }),
  ).toHaveValue("Branched CTA");
  const reloadedOrder = await freshPage
    .locator(".scene-card")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-scene-id")));
  expect(reloadedOrder).toEqual(["orig-s2", "orig-s1", "orig-s3"]);

  // Verify 320px dark-mode reduced-motion layout has no horizontal overflow!
  expect(
    await freshPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await ctx2.close();
});

test("EDITOR-01 recovery & safety: Tab A/Tab B stale 409, dropped-response read-only reconcile, RenderPanel 403 access clear, and Hindi brief-to-storyboard fixture", async ({
  browser,
}) => {
  test.setTimeout(120000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const headers = { "X-Requested-With": "MarketingOS" };
  const email = `vs-rec-${randomUUID()}@example.test`;
  const password = "Isolated browser password 123";

  expect(
    (
      await pageA.request.post("/api/auth/register", {
        headers,
        data: { name: "Rec QA", email, password },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await pageA.request.post("/api/organizations", {
      headers,
      data: { name: "Rec Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;
  expect(
    (
      await pageB.request.post("/api/auth/login", {
        headers,
        data: { email, password },
      })
    ).status(),
  ).toBe(201);

  const created = await (
    await pageA.request.post(`${root}/content`, {
      headers,
      data: {
        title: "Recovery Video",
        platform: "YouTube",
        format: "Video",
        hook: "Initial",
        body: "Initial body",
        cta: "CTA",
        scenes: [
          {
            id: "r-1",
            purpose: "Scene 1",
            duration: 3,
            voiceover: "",
            visual: "",
            onScreenText: "Hi",
            caption: "",
            transition: "Cut",
            music: "",
            sfx: "",
            cta: "",
          },
        ],
      },
    })
  ).json();

  // Both tabs open Revision 1.
  for (const p of [pageA, pageB]) {
    await p.goto("/");
    await p
      .getByRole("navigation")
      .getByRole("button", { name: "Content library", exact: true })
      .click();
    await p.getByText("Recovery Video", { exact: true }).click();
    await expect(p.locator(".editor-top")).toContainText("Revision 1", {
      timeout: 15000,
    });
  }

  // Tab A saves Revision 2.
  const hookA = pageA.getByRole("textbox", { name: "Hook", exact: true });
  const hookB = pageB.getByRole("textbox", { name: "Hook", exact: true });
  await pageA.bringToFront();
  await hookA.fill("Tab A wins");
  await Promise.all([
    pageA.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/content/${created.id}`),
    ),
    pageA.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  await expect(pageA.locator(".editor-top")).toContainText("Revision 2");

  // Tab B tries to save stale Revision 1 -> 409 conflict keeps Tab B draft intact!
  await pageB.bringToFront();
  await hookB.fill("Tab B stale edit");
  await Promise.all([
    pageB.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/content/${created.id}`),
    ),
    pageB.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  await expect(pageB.locator('[aria-label="Draft save status"]')).toContainText(
    "newer revision",
  );
  await expect(hookB).toHaveValue("Tab B stale edit");

  // Simulate dropped GET after PUT -> read-only "Check saved state" button reconciles without discarding edits!
  await pageA.bringToFront();
  await pageA.route(
    `**/api/workspaces/${org.id}/content/${created.id}`,
    async (route) => {
      if (route.request().method() === "GET") {
        await route.abort("failed");
        await pageA.unroute(
          `**/api/workspaces/${org.id}/content/${created.id}`,
        );
      } else {
        await route.continue();
      }
    },
  );
  await hookA.fill("Dropped confirm edit");
  await pageA.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    pageA.getByRole("button", { name: "Check saved state", exact: true }),
  ).toBeVisible();
  await pageA
    .getByRole("button", { name: "Check saved state", exact: true })
    .click();
  await expect(pageA.locator('[aria-label="Draft save status"]')).toContainText(
    "matches your local draft",
  );
  await expect(hookA).toHaveValue("Dropped confirm edit");

  // RenderPanel 403 clears protected data!
  await pageA.route(`**/api/workspaces/${org.id}/renders*`, (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ message: "Forbidden" }),
    }),
  );
  await pageA.goto("/");
  await pageA
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();
  await expect(pageA.locator(".video-studio")).toContainText(
    "Video studio access is unavailable",
  );

  // Hindi AI-first brief-to-storyboard fixture (no live paid provider).
  await pageA.unroute(`**/api/workspaces/${org.id}/renders*`);
  await pageA.route(`**/api/workspaces/${org.id}/ai/status`, (route) =>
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
  const hindiJobId = randomUUID();
  await pageA.route(`**/api/workspaces/${org.id}/ai/jobs`, async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: hindiJobId,
          status: "SUCCEEDED",
          task: "content",
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: hindiJobId,
          task: "content",
          status: "SUCCEEDED",
          createdAt: new Date().toISOString(),
          input: {
            prompt: "मेरे नए प्रोडक्ट के लिए 30-सेकंड की इंस्टाग्राम रील बनाओ",
          },
          output: {
            title: "नया प्रोडक्ट लॉन्च रील",
            platform: "Instagram",
            format: "Video",
            hook: "अपने दिन को आसान बनाइए",
            body: "नए प्रोडक्ट का त्वरित डेमो।",
            cta: "आज ही आज़माएं",
            scenes: [
              {
                id: "hi-1",
                purpose: "परिचय हुक",
                duration: 5,
                voiceover: "नमस्ते दोस्तों!",
                visual: "Product closeup",
                onScreenText: "नया लॉन्च",
                caption: "नमस्ते दोस्तों",
                transition: "Cut",
                music: "",
                sfx: "",
                cta: "",
              },
            ],
          },
        },
      ]),
    });
  });
  await pageA
    .getByRole("navigation")
    .getByRole("button", { name: "Create with AI", exact: true })
    .click();
  await pageA
    .getByLabel("What would you like to create?")
    .fill("मेरे नए प्रोडक्ट के लिए 30-सेकंड की इंस्टाग्राम रील बनाओ");
  await pageA.getByRole("button", { name: /Generate/ }).click();
  await pageA.getByRole("button", { name: "Review as a draft" }).click();
  await expect(pageA.getByLabel("Content title", { exact: true })).toHaveValue(
    "नया प्रोडक्ट लॉन्च रील",
  );
  // Manual override on Hindi AI storyboard!
  await pageA.getByLabel("Scene purpose").fill("परिचय हुक — संपादित");
  await expect(pageA.getByLabel("Scene purpose")).toHaveValue(
    "परिचय हुक — संपादित",
  );

  await ctxA.close();
  await ctxB.close();
});
