import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

test("Batch B: caption editor prevents blank-to-0 coercion, links cue-numbered field errors, supports Unicode-safe split and adjacent merge with cancel/confirm, enforces max cues/text, preserves unrelated scenes on save/reopen, and reflows at 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Caption Tools QA",
          email: `captools-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Caption Tools Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const longMultilingual =
    "SUPERLONGCAPTION_" + "अ".repeat(30) + "_Cafe\u0301_" + "X".repeat(50);
  const untouchedScene = {
    id: "scene-two",
    duration: 4,
    purpose: "Untouched closing scene",
    voiceover: "Keep me intact",
    visual: "",
    onScreenText: "",
    caption: "Fallback stays unchanged",
    captionCues: [],
    transition: "Cut",
    music: "",
    sfx: "",
    cta: "",
    visualAssetId: null,
    audioAssetId: null,
  };

  const createRes = await page.request.post(`${root}/content`, {
    headers,
    data: {
      title: "Caption Editor Tools Fixture",
      platform: "YouTube",
      format: "Video",
      hook: "Caption timing",
      body: "Verify blank safety, field feedback, split, and merge.",
      cta: "",
      scenes: [
        {
          id: "scene-one",
          duration: 5,
          purpose: "Editable scene",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "Legacy fallback",
          captionCues: [
            {
              start: 0.25,
              end: 2.25,
              text: "Hi 👨‍👩‍👧‍👦 Cafe\u0301 end",
            },
          ],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
        untouchedScene,
      ],
    },
  });
  expect(createRes.status()).toBe(201);
  const content = await createRes.json();

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Caption Editor Tools Fixture", { exact: true }).click();

  const sceneOne = page.locator('[data-scene-id="scene-one"]');
  await sceneOne.getByText("Timed captions (1)", { exact: true }).click();

  // Fallback scene caption stays disabled while cues exist
  await expect(sceneOne.getByLabel("Caption", { exact: true })).toBeDisabled();

  const cue1 = sceneOne.getByRole("group", {
    name: "Caption cue 1",
    exact: true,
  });
  const start1 = cue1.getByLabel("Start (seconds)", { exact: true });
  const end1 = cue1.getByLabel("End (seconds)", { exact: true });
  const text1 = cue1.getByRole("textbox", {
    name: "Caption text",
    exact: true,
  });

  // Last cue has no Merge button
  await expect(
    cue1.getByRole("button", { name: "Merge cue 1 with next" }),
  ).toHaveCount(0);

  // 1) Clearing Start NEVER coerces "" to 0, flags ONLY Start as invalid, and refuses Save (no silent save of 0 or 0.25)
  let putRequests = 0;
  page.on("request", (req) => {
    if (
      req.method() === "PUT" &&
      req.url().includes(`/content/${content.id}`)
    ) {
      putRequests += 1;
    }
  });

  await start1.fill("");
  await expect(start1).toHaveValue("");
  await expect(start1).toHaveAttribute("aria-invalid", "true");
  await expect(end1).not.toHaveAttribute("aria-invalid", "true");
  await expect(text1).not.toHaveAttribute("aria-invalid", "true");
  await expect(cue1).toContainText("Cue 1 start time is required");
  await expect(sceneOne.locator(".caption-editor [role=alert]")).toHaveCount(1);

  // Attempt explicit save -> server rejects null with 400 and never overwrites saved 0.25
  const [failedSave] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === "PUT" &&
        res.url().includes(`/content/${content.id}`),
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  expect(failedSave.status()).toBe(400);
  const afterBadSave = await (
    await page.request.get(`${root}/content/${content.id}`)
  ).json();
  expect(afterBadSave.item.scenes[0].captionCues[0].start).toBe(0.25);

  // Restore valid start; try >3 decimal places precision error
  await start1.fill("0.1234");
  await expect(cue1).toContainText("at most 3 decimal places");
  await expect(start1).toHaveAttribute("aria-invalid", "true");
  await start1.fill("0.25");
  await expect(sceneOne.locator(".caption-editor [role=alert]")).toHaveCount(0);

  // Apply a local pacing suggestion by keyboard without saving or editing text.
  const writesBeforeExtension = putRequests;
  const originalText = await text1.inputValue();
  const extend = cue1.getByRole("button", { name: /Extend cue 1 to 1.75s/ });
  await text1.fill("x".repeat(110));
  await expect(cue1.getByRole("button", { name: /Extend cue/ })).toHaveCount(0);
  await end1.fill("0.5");
  await text1.fill("x".repeat(30));
  await expect(extend).toBeVisible();
  await extend.press("Enter");
  await expect(end1).toHaveValue("1.75");
  await expect(start1).toHaveValue("0.25");
  await expect(text1).toHaveValue("x".repeat(30));
  await expect(text1).toBeFocused();
  await expect(extend).toHaveCount(0);
  await expect(cue1).not.toContainText("Fast reading pace");
  expect(putRequests).toBe(writesBeforeExtension);
  await text1.fill(originalText);
  await end1.fill("2.25");

  // 2) Split cue: Cancel preserves original & restores focus; Confirm splits Unicode safely once
  const splitBtn = cue1.getByRole("button", {
    name: "Split cue 1",
    exact: true,
  });
  // Observe the committed preview before a later animation frame can steal
  // focus from a user moving straight to another field.
  await sceneOne.evaluate((scene) => {
    const observer = new MutationObserver(() => {
      const input = scene.querySelector(
        '[aria-label="Split preview for caption cue 1"] input',
      );
      if (!input) return;
      observer.disconnect();
      scene.setAttribute(
        "data-split-focus-at-commit",
        String(input === document.activeElement),
      );
    });
    observer.observe(scene, { childList: true, subtree: true });
  });
  await splitBtn.click();
  const splitPanel = cue1.getByRole("group", {
    name: "Split preview for caption cue 1",
  });
  await expect(splitPanel).toBeVisible();
  await expect(sceneOne).toHaveAttribute("data-split-focus-at-commit", "true");
  await expect(splitPanel).toContainText("Proposed split");
  await splitPanel
    .getByRole("button", { name: "Cancel split", exact: true })
    .click();
  await expect(splitPanel).toHaveCount(0);
  await expect(splitBtn).toBeFocused();
  await expect(
    sceneOne.getByRole("group", { name: /Caption cue/ }),
  ).toHaveCount(1);

  // Reopen Split, test invalid out-of-range split time, then valid fractional split
  await splitBtn.click();
  const splitTime = splitPanel.getByLabel("Split time (seconds)", {
    exact: true,
  });
  await expect(splitTime).toBeFocused();
  await splitTime.fill("2.25");
  await expect(
    splitPanel.getByRole("button", { name: "Confirm split", exact: true }),
  ).toBeDisabled();
  await expect(splitPanel).toContainText("strictly between 0.25s and 2.25s");

  await splitTime.fill("1.125");
  await expect(
    splitPanel.getByRole("button", { name: "Confirm split", exact: true }),
  ).toBeEnabled();
  await splitPanel
    .getByRole("button", { name: "Confirm split", exact: true })
    .click();

  await expect(
    sceneOne.getByText("Timed captions (2)", { exact: true }),
  ).toBeVisible();
  const cue1After = sceneOne.getByRole("group", {
    name: "Caption cue 1",
    exact: true,
  });
  const cue2After = sceneOne.getByRole("group", {
    name: "Caption cue 2",
    exact: true,
  });
  await expect(
    cue1After.getByLabel("End (seconds)", { exact: true }),
  ).toHaveValue("1.125");
  await expect(
    cue2After.getByLabel("Start (seconds)", { exact: true }),
  ).toHaveValue("1.125");
  await expect(
    cue2After.getByLabel("End (seconds)", { exact: true }),
  ).toHaveValue("2.25");
  const part1 = await cue1After
    .getByRole("textbox", { name: "Caption text", exact: true })
    .inputValue();
  const part2 = await cue2After
    .getByRole("textbox", { name: "Caption text", exact: true })
    .inputValue();
  expect(part1 + part2).toBe("Hi 👨‍👩‍👧‍👦 Cafe\u0301 end");

  // 3) Pending split auto-closes if scene duration changes externally
  await cue1After
    .getByRole("button", { name: "Split cue 1", exact: true })
    .click();
  await expect(
    cue1After.getByRole("group", { name: "Split preview for caption cue 1" }),
  ).toBeVisible();
  const durationInput = sceneOne.getByLabel("Duration (seconds)", {
    exact: true,
  });
  await expect(durationInput).toHaveValue("5");
  await durationInput.fill("4");
  await expect(durationInput).toHaveValue("4");
  await expect(durationInput).toBeFocused();
  await expect(
    cue1After.getByRole("group", { name: "Split preview for caption cue 1" }),
  ).toHaveCount(0);
  await expect(sceneOne.locator(".caption-editor")).toContainText(
    "Pending split or merge was closed",
  );
  await sceneOne.getByLabel("Duration (seconds)", { exact: true }).fill("5");

  // 4) Merge with next refuses gap and overlap cleanly, then succeeds after closing gap
  await cue2After.getByLabel("Start (seconds)", { exact: true }).fill("1.25");
  const mergeBtn = cue1After.getByRole("button", {
    name: "Merge cue 1 with next",
    exact: true,
  });
  await mergeBtn.click();
  const mergePanel = cue1After.getByRole("group", {
    name: "Merge preview for caption cues 1 and 2",
  });
  await expect(mergePanel).toContainText("there is a gap from 1.125s to 1.25s");
  await expect(
    mergePanel.getByRole("button", { name: "Confirm merge", exact: true }),
  ).toBeDisabled();
  await mergePanel
    .getByRole("button", { name: "Cancel merge", exact: true })
    .click();
  await expect(mergeBtn).toBeFocused();

  // Overlap shows cue-numbered feedback on cue 2 start only
  await cue2After.getByLabel("Start (seconds)", { exact: true }).fill("1");
  await expect(cue2After).toContainText(
    "Cue 2 start time (1s) overlaps cue 1 ending at 1.125s",
  );
  await expect(
    cue2After.getByLabel("Start (seconds)", { exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(
    cue1After.getByLabel("End (seconds)", { exact: true }),
  ).not.toHaveAttribute("aria-invalid", "true");

  // Close gap and confirm exact merge with No separator preserves verbatim text
  await cue2After.getByLabel("Start (seconds)", { exact: true }).fill("1.125");
  await mergeBtn.click();
  await mergePanel
    .getByRole("combobox", { name: "Join separator", exact: true })
    .selectOption("");
  await expect(
    mergePanel.getByRole("button", { name: "Confirm merge", exact: true }),
  ).toBeEnabled();
  await mergePanel
    .getByRole("button", { name: "Confirm merge", exact: true })
    .click();
  await expect(
    sceneOne.getByText("Timed captions (1)", { exact: true }),
  ).toBeVisible();
  await expect(
    cue1After.getByRole("textbox", { name: "Caption text", exact: true }),
  ).toHaveValue("Hi 👨‍👩‍👧‍👦 Cafe\u0301 end");

  // 5) Save and reopen preserves merged cue AND leaves unrelated scene 2 untouched
  const [savedRes] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.request().method() === "PUT" &&
        res.url().includes(`/content/${content.id}`) &&
        res.status() === 200,
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  expect(savedRes.ok()).toBe(true);
  expect(putRequests).toBeGreaterThanOrEqual(2);
  await expect(page.getByText("All changes saved.")).toBeVisible();

  await page
    .getByRole("button", { name: "Back to content", exact: true })
    .click();
  await page.getByText("Caption Editor Tools Fixture", { exact: true }).click();
  const reopened = await (
    await page.request.get(`${root}/content/${content.id}`)
  ).json();
  expect(reopened.item.scenes[0].captionCues).toEqual([
    { start: 0.25, end: 2.25, text: "Hi 👨‍👩‍👧‍👦 Cafe\u0301 end" },
  ]);
  expect(reopened.item.scenes[1]).toMatchObject(untouchedScene);

  // 6) Long unbroken multilingual text reflow at 320px + forced-colors/reduced-motion
  const reopenedScene = page.locator('[data-scene-id="scene-one"]');
  await reopenedScene.getByText("Timed captions (1)", { exact: true }).click();
  await reopenedScene
    .getByRole("textbox", { name: "Caption text", exact: true })
    .fill(longMultilingual);
  await reopenedScene
    .getByRole("button", { name: "Split cue 1", exact: true })
    .click();
  await page.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Batch B: enforces max 60 cues split refusal and 300-character merge overflow refusal without truncation", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Caption Limits QA",
          email: `caplim-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Caption Limits Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const sixty = Array.from({ length: 60 }, (_, i) => ({
    start: i,
    end: i + 1,
    text: `Cue ${i + 1}`,
  }));
  const res = await page.request.post(`${root}/content`, {
    headers,
    data: {
      title: "Caption Max Limits",
      platform: "YouTube",
      format: "Video",
      hook: "Limits",
      body: "Verify 60-cue split refusal and 300-char merge refusal.",
      cta: "",
      scenes: [
        {
          id: "limit-scene",
          duration: 60,
          purpose: "60 cues",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: sixty,
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
        {
          id: "text-limit-scene",
          duration: 4,
          purpose: "300 char merge",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [
            { start: 0, end: 2, text: "A".repeat(200) },
            { start: 2, end: 4, text: "B".repeat(100) },
          ],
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
  expect(res.status()).toBe(201);

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Caption Max Limits", { exact: true }).click();

  const limitScene = page.locator('[data-scene-id="limit-scene"]');
  await limitScene.getByText("Timed captions (60)", { exact: true }).click();
  await expect(
    limitScene.getByRole("button", { name: "Add caption cue", exact: true }),
  ).toBeDisabled();
  const cue1 = limitScene.getByRole("group", {
    name: "Caption cue 1",
    exact: true,
  });
  await cue1.getByRole("button", { name: "Split cue 1", exact: true }).click();
  const splitPanel = cue1.getByRole("group", {
    name: "Split preview for caption cue 1",
  });
  await expect(splitPanel).toContainText("maximum of 60 caption cues reached");
  await expect(
    splitPanel.getByRole("button", { name: "Confirm split", exact: true }),
  ).toBeDisabled();

  // 200 + 1 (space) + 100 = 301 -> refused without truncation
  const textScene = page.locator('[data-scene-id="text-limit-scene"]');
  await textScene.getByText("Timed captions (2)", { exact: true }).click();
  const textCue1 = textScene.getByRole("group", {
    name: "Caption cue 1",
    exact: true,
  });
  await textCue1
    .getByRole("button", { name: "Merge cue 1 with next", exact: true })
    .click();
  const mergePanel = textCue1.getByRole("group", {
    name: "Merge preview for caption cues 1 and 2",
  });
  await expect(mergePanel).toContainText("301 characters");
  await expect(mergePanel).toContainText("No text was truncated");
  await expect(
    mergePanel.getByRole("button", { name: "Confirm merge", exact: true }),
  ).toBeDisabled();
});
