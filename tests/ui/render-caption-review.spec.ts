import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

const HEADERS = { "X-Requested-With": "MarketingOS" };

test("Batch B: saved render caption navigation distinguishes SRT-only vs burned-in, handles repeated multilingual cues & scene-only matches, provides opt-in follow-playback with strict half-open boundaries & zero focus stealing/per-frame scroll, and renders read-only readability hints", async ({
  page,
}) => {
  test.setTimeout(120000);

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers: HEADERS,
        data: {
          name: "Caption Review QA",
          email: `capreview-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers: HEADERS,
      data: { name: "Caption Review Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const baseScene = (id: string, duration: number, purpose: string) => ({
    id,
    duration,
    purpose,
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
  });

  const longHintText = "LONGCUE_" + "A".repeat(86);
  const contentRes = await page.request.post(`${root}/content`, {
    headers: HEADERS,
    data: {
      title: "Caption Review Render Fixture",
      platform: "YouTube",
      format: "Video",
      hook: "Caption review",
      body: "Verify saved render caption navigation, follow playback, and readability hints.",
      cta: "",
      scenes: [
        {
          ...baseScene("s1", 2, "Opening scene ONLY_PURPOSE_HIT"),
          caption: "Repeat café cue",
        },
        {
          ...baseScene("s2", 3, "Middle हिंदी scene"),
          caption: "UNUSED_FALLBACK",
          captionCues: [
            { start: 0.5, end: 1.5, text: "Repeat Cafe\u0301 cue" },
            { start: 1.5, end: 2.0, text: "Super fast cue text!" },
            { start: 2.0, end: 2.9, text: longHintText },
          ],
        },
        baseScene("s3", 1, "Silent trailing gap"),
      ],
    },
  });
  expect(contentRes.status()).toBe(201);
  const content = await contentRes.json();

  async function renderJob(captions: boolean) {
    const res = await page.request.post(`${root}/renders`, {
      headers: HEADERS,
      data: {
        contentId: content.id,
        revision: 1,
        requestKey: randomUUID(),
        options: { captions },
      },
    });
    expect(res.status()).toBe(201);
    const job = await res.json();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`${root}/renders/${job.id}`)).json())
            .status,
        { timeout: 60000 },
      )
      .toBe("SUCCEEDED");
    return job;
  }

  const burned = await renderJob(true);
  const srtOnly = await renderJob(false);

  // Track zero extra write requests once Video Studio opens
  let writeCount = 0;
  page.on("request", (req) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) &&
      req.url().includes("/api/workspaces/")
    ) {
      writeCount += 1;
    }
  });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();

  const review = page.getByRole("region", { name: "Saved render navigation" });
  const video = page.getByLabel("Rendered video preview", { exact: true });
  await expect(
    review.getByRole("button", { name: "Jump to scene 1", exact: true }),
  ).toBeEnabled();
  await expect(video).toHaveAttribute(
    "src",
    `${root}/renders/${srtOnly.id}/file/video`,
  );

  // 1) Repeated identical NFC/NFD Unicode caption cues navigated distinctly across scenes with SRT-only badge
  const searchInput = review.getByLabel("Search scenes and captions", {
    exact: true,
  });
  const captionGroup = review.getByRole("group", {
    name: "Matching caption navigation",
  });
  await searchInput.fill("Repeat café cue");
  await expect(captionGroup).toContainText("SRT-only");
  await expect(captionGroup).toContainText("2 caption matches");

  await captionGroup
    .getByRole("button", { name: "Next caption match" })
    .click();
  await expect(captionGroup).toContainText(
    "Caption match 1 of 2: Scene 1 caption 1 (0:00–0:02)",
  );
  await expect(
    review.getByRole("button", { name: "Jump to scene 1 caption 1" }),
  ).toHaveAttribute("data-active-match", "true");

  await captionGroup
    .getByRole("button", { name: "Next caption match" })
    .click();
  await expect(captionGroup).toContainText(
    "Caption match 2 of 2: Scene 2 caption 1 (0:02.500–0:03.500)",
  );
  await expect(
    review.getByRole("button", { name: "Jump to scene 2 caption 1" }),
  ).toHaveAttribute("data-active-match", "true");
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(2.4);

  // Previous wraps back cleanly
  await captionGroup
    .getByRole("button", { name: "Previous caption match" })
    .click();
  await expect(captionGroup).toContainText("Caption match 1 of 2");
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  // 2) Scene-only multilingual purpose match preserved with 0 caption matches
  await searchInput.fill("हिंदी");
  await expect(captionGroup).toContainText(
    "0 caption matches (scene-only match preserved).",
  );
  await expect(
    captionGroup.getByRole("button", { name: "Next caption match" }),
  ).toBeDisabled();
  await expect(
    review.getByRole("button", { name: "Next match", exact: true }),
  ).toBeEnabled();
  await review
    .getByRole("button", { name: "Clear search", exact: true })
    .click();

  // 3) Opt-in Follow playback: default unchecked, exact boundaries/gaps, no focus steal, no per-frame scroll
  const followBox = review.getByLabel("Follow playback", { exact: true });
  await expect(followBox).not.toBeChecked();

  await page.evaluate(() => {
    const calls: Array<{ behavior?: string; block?: string }> = [];
    (window as unknown as Record<string, unknown>).__scrollCalls = calls;
    const orig = Element.prototype.scrollIntoView;
    (window as unknown as Record<string, unknown>).__origScrollIntoView = orig;
    Element.prototype.scrollIntoView = function (
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      if (arg && typeof arg === "object") {
        calls.push({ behavior: arg.behavior, block: arg.block });
      } else {
        calls.push({});
      }
    };
  });

  await followBox.check();
  await expect(followBox).toBeFocused();
  // Still paused — never forces playback
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  const scrollsAfterCheck = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, Array<{ behavior?: string }>>)
          .__scrollCalls || []
      ).length,
  );

  // Gap just before 2.500s
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2.49;
    v.dispatchEvent(new Event("timeupdate"));
  });
  await expect(review).toContainText(
    "No active caption at this playback time (gap).",
  );
  const scrollsInGap = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, Array<{ behavior?: string }>>)
          .__scrollCalls || []
      ).length,
  );
  expect(scrollsInGap).toBe(scrollsAfterCheck);

  // Enter scene 2 cue 1 at 2.500s, then emit 3 repeated timeupdate events in same cue
  await searchInput.focus();
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2.5;
    v.dispatchEvent(new Event("timeupdate"));
  });
  await expect(
    review.getByRole("button", { name: "Jump to scene 2 caption 1" }),
  ).toHaveAttribute("data-playback-active", "true");
  await expect(review).toContainText("Active caption: Scene 2 caption 1");

  const scrollsAfterEnter = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, Array<{ behavior?: string }>>)
          .__scrollCalls || []
      ).length,
  );
  expect(scrollsAfterEnter).toBe(scrollsAfterCheck + 1);
  // Reduced motion must pass behavior: "auto"
  const lastBehavior = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, Array<{ behavior?: string }>>)
          .__scrollCalls || []
      ).at(-1)?.behavior,
  );
  expect(lastBehavior).toBe("auto");

  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 2.7;
    v.dispatchEvent(new Event("timeupdate"));
    v.currentTime = 2.9;
    v.dispatchEvent(new Event("timeupdate"));
    v.currentTime = 3.2;
    v.dispatchEvent(new Event("timeupdate"));
  });
  // Must NOT scroll again inside the same cue
  const scrollsSameCue = await page.evaluate(
    () =>
      (
        (window as unknown as Record<string, Array<unknown>>).__scrollCalls ||
        []
      ).length,
  );
  expect(scrollsSameCue).toBe(scrollsAfterEnter);
  // Focus must remain on search input — never stolen by timeupdate!
  await expect(searchInput).toBeFocused();

  // Exact half-open end at 3.500s transitions to cue 2 (fast cue, 3.5–4.0)
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 3.5;
    v.dispatchEvent(new Event("timeupdate"));
  });
  await expect(
    review.getByRole("button", { name: "Jump to scene 2 caption 2" }),
  ).toHaveAttribute("data-playback-active", "true");

  // Exact end of last cue (4.9s) enters gap again
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 4.9;
    v.dispatchEvent(new Event("timeupdate"));
  });
  await expect(review).toContainText(
    "No active caption at this playback time (gap).",
  );

  // Restore scrollIntoView
  await page.evaluate(() => {
    const orig = (
      window as unknown as Record<
        string,
        typeof Element.prototype.scrollIntoView
      >
    ).__origScrollIntoView;
    if (orig) Element.prototype.scrollIntoView = orig;
  });

  // 4) Read-only caption review summary with heuristic hints & jump links
  const summaryToggle = review.getByText(/Caption review summary \(/);
  await expect(summaryToggle).toContainText("SRT-only");
  await summaryToggle.click();
  await expect(review).toContainText("Read-only heuristic hints only");
  await expect(review).toContainText("Fast reading pace");
  await expect(review).toContainText("Long cue");
  await review
    .getByRole("button", { name: "Jump to scene 2 caption 3 hint" })
    .click();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeCloseTo(4.0, 1);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);

  // 5) Playing state stays playing when jumping via hint link
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await review
    .getByRole("button", { name: "Jump to scene 2 caption 2 hint" })
    .click();
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
  await video.evaluate((v: HTMLVideoElement) => v.pause());

  // 6) Switching renders resets followPlayback, search, and source badge cleanly
  await searchInput.fill("Repeat");
  await page.locator(".render-history-item").nth(1).click();
  await expect(video).toHaveAttribute(
    "src",
    `${root}/renders/${burned.id}/file/video`,
  );
  await expect(followBox).not.toBeChecked();
  await expect(searchInput).toHaveValue("");
  await expect(review).toContainText("Burned-in captions");

  // 7) 320px narrow layout, dark theme, forced colors
  await page.setViewportSize({ width: 320, height: 700 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
  });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await expect(followBox).toBeVisible();

  // Zero write requests performed
  expect(writeCount).toBe(0);
});
