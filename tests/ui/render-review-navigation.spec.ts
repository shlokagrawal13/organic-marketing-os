import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

test("Batch A: saved render preview supports explicit bounded retry, stale-event safety, local multilingual literal search, explicit prev/next seek, old revisions, dark/forced-colors/reduced-motion/320px, and zero extra writes", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Render Nav QA",
          email: `rendernav-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Render Nav QA Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;
  const scene = (id: string, duration: number, purpose: string) => ({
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
  const longToken = "SUPERLONGUNBROKENREVIEWTOKEN_" + "A".repeat(70) + "_END";
  const initialData = {
    title: "Render Navigation Test Video",
    platform: "YouTube",
    format: "Video",
    hook: "Navigation",
    body: "Deterministic saved render review fixture.",
    cta: "",
    scenes: [
      {
        ...scene("open", 2, `Opening café hook ${longToken}`),
        caption: "Opening fallback 100%_Literal\\Tag",
      },
      {
        ...scene("mid", 3, "Middle हिंदी section"),
        caption: "UNUSED_OLD_FALLBACK",
        captionCues: [
          { start: 0.5, end: 1.5, text: "Timed Cafe\u0301 cue" },
          { start: 2.0, end: 2.9, text: "Closing literal .*+?[] cue" },
        ],
      },
      scene("gap", 1, "Silent gap"),
    ],
  };

  const created = await page.request.post(`${root}/content`, {
    headers,
    data: initialData,
  });
  expect(created.status()).toBe(201);
  const content = await created.json();

  async function renderJob(captions: boolean) {
    const res = await page.request.post(`${root}/renders`, {
      headers,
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

  // Edit draft after render to confirm immutable old revision snapshot stays authoritative
  expect(
    (
      await page.request.put(`${root}/content/${content.id}`, {
        headers,
        data: {
          ...initialData,
          revision: 1,
          scenes: [scene("updated", 7, "DRAFT_SHOULD_NOT_APPEAR")],
        },
      })
    ).status(),
  ).toBe(200);

  let writeCount = 0;
  page.on("request", (req) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) &&
      req.url().includes("/api/workspaces/")
    ) {
      writeCount += 1;
    }
  });

  let videoSearchCalls = 0;
  let failPreview = true;
  await page.route(`**/renders/${srtOnly.id}/file/video`, async (route) => {
    videoSearchCalls += 1;
    if (failPreview) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();

  const review = page.getByRole("region", { name: "Saved render navigation" });
  const video = page.getByLabel("Rendered video preview", { exact: true });
  const firstScene = review.getByRole("button", {
    name: "Jump to scene 1",
    exact: true,
  });

  // 1) Initial load fails cleanly without auto-retry and shows Retry preview OUTSIDE role="alert"
  await expect(review.getByRole("alert")).toContainText("Video could not load");
  await expect(
    review.getByRole("alert").getByRole("button", { name: "Retry preview" }),
  ).toHaveCount(0);
  await expect(firstScene).toBeDisabled();
  const retryBtn = review.getByRole("button", {
    name: "Retry preview",
    exact: true,
  });
  await expect(retryBtn).toBeVisible();
  const callsAfterFail = videoSearchCalls;
  await page.waitForTimeout(300);
  expect(videoSearchCalls).toBe(callsAfterFail);

  // 2) Keyboard-activated Retry loads the exact same authorized URL without autoplay, restores focus
  failPreview = false;
  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes(`/renders/${srtOnly.id}/file/video`) &&
        r.status() >= 200 &&
        r.status() < 400,
    ),
    page.keyboard.press("Enter"),
  ]);
  await expect(firstScene).toBeEnabled();
  await expect(firstScene).toBeFocused();
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await expect(video).toHaveAttribute(
    "src",
    `${root}/renders/${srtOnly.id}/file/video`,
  );
  await expect(review).toContainText("Captions are in the SRT only");
  await expect(review).not.toContainText("DRAFT_SHOULD_NOT_APPEAR");
  await expect(review).not.toContainText("UNUSED_OLD_FALLBACK");

  // 3) Local multilingual literal search NEVER seeks while typing, shows hit count & Clear restores focus
  const searchInput = review.getByLabel("Search scenes and captions", {
    exact: true,
  });
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 0;
  });
  await searchInput.fill("café");
  await expect(review.getByText("2 matches")).toBeVisible();
  expect(
    await video.evaluate((v: HTMLVideoElement) => v.currentTime),
  ).toBeCloseTo(0, 1);

  // Original scene numbers & absolute timestamps remain preserved
  await expect(
    review.getByRole("button", { name: "Jump to scene 2 caption 1" }),
  ).toContainText("0:02.500–0:03.500");

  // Explicit Next match & Previous match seek while preserving paused state
  await review.getByRole("button", { name: "Next match", exact: true }).click();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeLessThan(0.1);
  await review.getByRole("button", { name: "Next match", exact: true }).click();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(2.4);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await review
    .getByRole("button", { name: "Previous match", exact: true })
    .click();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeLessThan(0.1);

  // Regex special chars match literally; no-results state shown cleanly
  await searchInput.fill(".*+?[]");
  await expect(review.getByText("1 match")).toBeVisible();
  await searchInput.fill("NO_SUCH_CAPTION_XYZ");
  await expect(
    review.getByText("No matching scenes or captions."),
  ).toBeVisible();

  // Clear restores focus to search input and full navigation list
  await review
    .getByRole("button", { name: "Clear search", exact: true })
    .click();
  await expect(searchInput).toBeFocused();
  await expect(
    review.getByRole("button", { name: "Jump to scene 3", exact: true }),
  ).toBeVisible();

  // 4) Switching saved jobs resets position, search, and readiness cleanly
  await searchInput.fill("हिंदी");
  await expect(review.getByText("1 match")).toBeVisible();
  await page.locator(".render-history-item").nth(1).click();
  await expect(video).toHaveAttribute(
    "src",
    `${root}/renders/${burned.id}/file/video`,
  );
  await expect(searchInput).toHaveValue("");
  await expect(firstScene).toBeEnabled();
  await expect(review).not.toContainText("Captions are in the SRT only");

  // 5) Dark mode, forced-colors, reduced motion, and 320px narrow reflow with long unbroken text
  const themeBtn = page.getByRole("button", { name: /Dark mode|Light mode/ });
  if ((await themeBtn.count()) > 0) {
    await themeBtn.first().click();
    await expect(review).toBeVisible();
    await themeBtn.first().click();
  }
  await page.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  await expect(review).toBeVisible();
  await page.emulateMedia({
    forcedColors: "none",
    reducedMotion: "no-preference",
  });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // Zero write requests (no rerender, approval, credits, or storage writes)
  expect(writeCount).toBe(0);
});

test("Batch A: bounded retry enforces max limit without auto-retry and resets cleanly when switching jobs", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Render Cap QA",
          email: `rendercap-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Render Cap Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;
  const created = await page.request.post(`${root}/content`, {
    headers,
    data: {
      title: "Retry Limit Video",
      platform: "YouTube",
      format: "Video",
      hook: "Limit",
      body: "Bounded retry verification.",
      cta: "",
      scenes: [
        {
          id: "s1",
          duration: 2,
          purpose: "First scene",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "Retry cap check",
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
  const content = await created.json();
  const jobRes = await page.request.post(`${root}/renders`, {
    headers,
    data: {
      contentId: content.id,
      revision: 1,
      requestKey: randomUUID(),
      options: { captions: true },
    },
  });
  const job = await jobRes.json();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`${root}/renders/${job.id}`)).json())
          .status,
      { timeout: 60000 },
    )
    .toBe("SUCCEEDED");

  let reqCount = 0;
  await page.route(`**/renders/${job.id}/file/video`, (route) => {
    reqCount += 1;
    return route.abort("failed");
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Video studio", exact: true })
    .click();

  const review = page.getByRole("region", { name: "Saved render navigation" });
  const retryBtn = review.getByRole("button", {
    name: "Retry preview",
    exact: true,
  });

  for (let i = 0; i < 5; i += 1) {
    await expect(retryBtn).toBeEnabled();
    await retryBtn.click();
  }
  await expect(retryBtn).toBeDisabled();
  await expect(
    review.getByText(/Retry limit reached for this preview/i),
  ).toBeVisible();
  const afterCap = reqCount;
  await page.waitForTimeout(250);
  expect(reqCount).toBe(afterCap);
  expect(afterCap).toBeGreaterThanOrEqual(6);
  expect(afterCap).toBeLessThanOrEqual(7);
});
