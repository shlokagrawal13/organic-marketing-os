import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import "../support/isolated";

const HEADERS = { "X-Requested-With": "MarketingOS" };

async function createEditorWorkspace(page: import("@playwright/test").Page) {
  const email = `subimport-${randomUUID()}@example.test`;
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers: HEADERS,
        data: {
          name: "Subtitle Import QA",
          email,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers: HEADERS,
      data: { name: "Subtitle Import Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const createRes = await page.request.post(`${root}/content`, {
    headers: HEADERS,
    data: {
      title: "Scene Subtitle Import Fixture",
      platform: "YouTube",
      format: "Video",
      hook: "Scene subtitle test",
      body: "Verify local SRT/WebVTT import, preview, confirm, undo, save, and export.",
      cta: "",
      scenes: [
        {
          id: "scene-one",
          duration: 6,
          purpose: "Opening scene",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "Legacy fallback one",
          captionCues: [
            {
              start: 0.25,
              end: 2.25,
              text: "Original cue one",
            },
          ],
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
        {
          id: "scene-two",
          duration: 4,
          purpose: "Closing scene",
          voiceover: "Keep me untouched",
          visual: "",
          onScreenText: "",
          caption: "Legacy fallback two",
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
  expect(createRes.status()).toBe(201);
  const content = await createRes.json();
  return { org, root, content };
}

test("Batch A: local SRT/WebVTT import with BOM/CRLF/multilingual/ms precision, error checks, oversized guard, cancel preserves draft & split preview, stale blocking, single undo/redo, save/reopen, conflict recovery, and round-trip scene export", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { root, content } = await createEditorWorkspace(page);

  // Track outbound requests to confirm raw subtitle text never hits the network.
  const leakedRequests: string[] = [];
  page.on("request", (req) => {
    const body = req.postData() ?? "";
    if (body.includes("NEVER_UPLOAD_SUBTITLE_MARKER")) {
      leakedRequests.push(req.url());
    }
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByText("Scene Subtitle Import Fixture", { exact: true })
    .click();

  const sceneOne = page.locator('[data-scene-id="scene-one"]');
  await sceneOne.getByText("Timed captions (1)", { exact: true }).click();
  const subtitleSummary = sceneOne.getByText(
    "Import or export scene subtitles (SRT / WebVTT)",
    { exact: true },
  );
  await subtitleSummary.click();

  // Verify scene-relative & local-only disclosure
  await expect(sceneOne).toContainText("Scene-relative timing only");
  await expect(sceneOne).toContainText(
    "Files and pasted text stay local in this browser tab",
  );
  await expect(sceneOne).toContainText(
    "separate from whole-video rendered SRT",
  );

  const fileInput = sceneOne.getByLabel("Choose local .srt or .vtt file");
  const pasteBox = sceneOne.getByLabel(
    "Or paste scene-relative SRT / WebVTT text",
  );
  const previewBtn = sceneOne.getByRole("button", { name: "Preview import" });

  // 1) Reject oversized file BEFORE reading
  await fileInput.setInputFiles({
    name: "huge.srt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(64 * 1024 + 5, "a"),
  });
  await expect(sceneOne.getByRole("alert")).toContainText("It was not read.");
  await sceneOne.getByRole("button", { name: "Dismiss errors" }).click();
  await expect(previewBtn).toBeFocused();

  // 2) Reject unsupported markup, cue settings, and overlap without changing draft
  await pasteBox.fill(
    "WEBVTT\n\nNOTE secret NEVER_UPLOAD_SUBTITLE_MARKER\n\n00:00.000 --> 00:02.000 align:start\n<i>Hi</i>\n\n00:01.000 --> 00:03.000\nOverlap",
  );
  await previewBtn.click();
  const errAlert = sceneOne.getByRole("alert");
  await expect(errAlert).toContainText("NOTE");
  await expect(errAlert).toContainText("settings");
  await expect(errAlert).toContainText("markup");
  await expect(errAlert).toContainText("overlapping");
  await expect(
    sceneOne.getByText("Timed captions (1)", { exact: true }),
  ).toBeVisible();
  await sceneOne.getByRole("button", { name: "Dismiss errors" }).click();

  // 3) Cancel preserves unfinished/invalid field draft AND open split preview
  await sceneOne.getByRole("button", { name: "Split cue 1" }).click();
  await expect(
    sceneOne.getByRole("group", {
      name: "Split preview for caption cue 1",
    }),
  ).toBeVisible();

  await pasteBox.fill("1\r\n00:00:00,100 --> 00:00:01,250\r\nPreview only\r\n");
  await previewBtn.click();
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toContainText("will replace 1 existing cue with 1 cue");
  await sceneOne.getByRole("button", { name: "Cancel import" }).click();
  await expect(previewBtn).toBeFocused();
  // Split preview remained open and original cue untouched
  await expect(
    sceneOne.getByRole("group", {
      name: "Split preview for caption cue 1",
    }),
  ).toBeVisible();
  await expect(sceneOne.getByLabel("Caption text")).toHaveValue(
    "Original cue one",
  );
  await sceneOne.getByRole("button", { name: "Cancel split" }).click();

  // Preserve invalid empty Start field draft across Preview & Cancel
  const startInput = sceneOne.getByLabel("Start (seconds)");
  await startInput.fill("");
  await previewBtn.click();
  await sceneOne.getByRole("button", { name: "Cancel import" }).click();
  await expect(startInput).toHaveValue("");
  await startInput.fill("0.25");

  // 4) Stale confirmation blocked on cue edit (including A -> B -> A) and duration change
  await pasteBox.fill("1\n00:00:00,100 --> 00:00:01,500\nFresh cue\n");
  await previewBtn.click();
  const confirmBtn = sceneOne.getByRole("button", { name: "Confirm import" });
  await expect(confirmBtn).toBeEnabled();

  const cueTextArea = sceneOne.getByLabel("Caption text");
  await cueTextArea.fill("Changed cue");
  await expect(confirmBtn).toBeDisabled();
  await expect(sceneOne).toContainText("This preview is out of date");
  await cueTextArea.fill("Original cue one");
  // Even after reverting A -> B -> A, confirmation must remain disabled!
  await expect(confirmBtn).toBeDisabled();
  await sceneOne.getByRole("button", { name: "Cancel import" }).click();

  // Duration change also invalidates preview
  await previewBtn.click();
  await expect(confirmBtn).toBeEnabled();
  const durationInput = sceneOne.getByLabel("Duration (seconds)");
  await durationInput.fill("5");
  await expect(confirmBtn).toBeDisabled();
  await durationInput.fill("6");
  await expect(confirmBtn).toBeDisabled();
  await sceneOne.getByRole("button", { name: "Cancel import" }).click();

  // Stale async file read discarded if scene cues change while reading
  await page.evaluate(() => {
    const orig = File.prototype.arrayBuffer;
    (window as unknown as Record<string, unknown>).__origArrayBuffer = orig;
    File.prototype.arrayBuffer = function () {
      return new Promise((resolve) => {
        (window as unknown as Record<string, unknown>).__resolveStaleRead =
          () =>
            resolve(
              new TextEncoder().encode(
                "1\n00:00:00,000 --> 00:00:01,000\nSTALE_LATE_READ_CUE\n",
              ).buffer,
            );
      });
    };
  });
  await fileInput.setInputFiles({
    name: "delayed.srt",
    mimeType: "application/x-subrip",
    buffer: Buffer.from("1\n00:00:00,000 --> 00:00:01,000\nDelay\n", "utf8"),
  });
  await expect(sceneOne).toContainText("Reading local subtitle file");
  await cueTextArea.fill("Edited mid-read");
  await page.evaluate(() => {
    const fn = (window as unknown as Record<string, (() => void) | undefined>)
      .__resolveStaleRead;
    fn?.();
    const orig = (
      window as unknown as Record<string, typeof File.prototype.arrayBuffer>
    ).__origArrayBuffer;
    if (orig) File.prototype.arrayBuffer = orig;
  });
  await expect(sceneOne).toContainText("File read discarded");
  await expect(pasteBox).not.toHaveValue(/STALE_LATE_READ_CUE/);
  await cueTextArea.fill("Original cue one");

  // Scene switch isolation: Scene 2 does not inherit Scene 1 raw text or preview
  await previewBtn.click();
  await expect(confirmBtn).toBeEnabled();
  await page
    .getByRole("button", { name: /Scene 2/i })
    .first()
    .click();
  const sceneTwo = page.locator('[data-scene-id="scene-two"]');
  await sceneTwo.getByText("Timed captions (0)", { exact: true }).click();
  await sceneTwo
    .getByText("Import or export scene subtitles (SRT / WebVTT)", {
      exact: true,
    })
    .click();
  await expect(
    sceneTwo.getByLabel("Or paste scene-relative SRT / WebVTT text"),
  ).toHaveValue("");
  await page
    .getByRole("button", { name: /Scene 1/i })
    .first()
    .click();
  await expect(sceneOne).toContainText("Import or export scene subtitles");

  // 5) Collapsing details cancels preview
  await previewBtn.click();
  await expect(confirmBtn).toBeEnabled();
  await subtitleSummary.click(); // close
  await subtitleSummary.click(); // reopen
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toHaveCount(0);

  // 6) Local UTF-8 SRT file import (BOM + CRLF + multiline Hindi/Japanese/emoji + ms precision)
  const srtPayload =
    "\uFEFF1\r\n00:00:00,125 --> 00:00:01,750\r\nनमस्ते दुनिया\r\nदूसरी पंक्ति\r\n\r\n2\r\n00:00:01,750 --> 00:00:04,505\r\n日本語テスト 🎬\r\n";
  await fileInput.setInputFiles({
    name: "scene1.srt",
    mimeType: "application/x-subrip",
    buffer: Buffer.from(srtPayload, "utf8"),
  });
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toContainText("will replace 1 existing cue with 2 cues");
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toContainText("नमस्ते दुनिया");
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toContainText("日本語テスト 🎬");

  await confirmBtn.click();
  await expect(
    sceneOne.getByText("Timed captions (2)", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await expect(sceneOne.getByLabel("Caption text").nth(0)).toHaveValue(
    "नमस्ते दुनिया\nदूसरी पंक्ति",
  );
  await expect(sceneOne.getByLabel("Caption text").nth(1)).toHaveValue(
    "日本語テスト 🎬",
  );

  // 7) Single Undo/Redo transaction restores original cue and reapplies both imported cues
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    sceneOne.getByText("Timed captions (1)", { exact: true }),
  ).toBeVisible();
  await expect(sceneOne.getByLabel("Caption text").nth(0)).toHaveValue(
    "Original cue one",
  );
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(
    sceneOne.getByText("Timed captions (2)", { exact: true }),
  ).toBeVisible();

  // 8) Local export (.srt and .vtt), verify real downloaded bytes & safe filename & exact reimport
  const srtDownloadPromise = page.waitForEvent("download");
  await sceneOne.getByRole("button", { name: "Export scene SRT" }).click();
  const srtDownload = await srtDownloadPromise;
  expect(srtDownload.suggestedFilename()).toBe("scene-01-captions.srt");
  const srtPath = await srtDownload.path();
  expect(srtPath).toBeTruthy();
  const srtBytes = await readFile(srtPath!, "utf8");
  expect(srtBytes).toContain("00:00:00,125 --> 00:00:01,750");
  expect(srtBytes).toContain("नमस्ते दुनिया\nदूसरी पंक्ति");
  expect(srtBytes).toContain("日本語テスト 🎬");
  expect(srtBytes).not.toContain(content.id);

  const vttDownloadPromise = page.waitForEvent("download");
  await sceneOne.getByRole("button", { name: "Export scene VTT" }).click();
  const vttDownload = await vttDownloadPromise;
  expect(vttDownload.suggestedFilename()).toBe("scene-01-captions.vtt");
  const vttPath = await vttDownload.path();
  const vttBytes = await readFile(vttPath!, "utf8");
  expect(vttBytes.startsWith("WEBVTT\n\n")).toBe(true);
  expect(vttBytes).toContain("00:00:01.750 --> 00:00:04.505");

  // Reimport downloaded VTT via file picker -> preview succeeds with identical cues
  await fileInput.setInputFiles({
    name: vttDownload.suggestedFilename(),
    mimeType: "text/vtt",
    buffer: Buffer.from(vttBytes, "utf8"),
  });
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toContainText("will replace 2 existing cues with 2 cues");
  await sceneOne.getByRole("button", { name: "Cancel import" }).click();

  // Block export on non-round-trippable text
  await sceneOne.getByLabel("Caption text").nth(0).fill("Bad --> arrow");
  await sceneOne.getByRole("button", { name: "Export scene SRT" }).click();
  await expect(sceneOne.getByRole("alert")).toContainText("-->");
  await sceneOne
    .getByLabel("Caption text")
    .nth(0)
    .fill("नमस्ते दुनिया\nदूसरी पंक्ति");

  // Block export on invalid empty Start field
  await sceneOne.getByLabel("Start (seconds)").nth(0).fill("");
  await sceneOne.getByRole("button", { name: "Export scene VTT" }).click();
  await expect(
    sceneOne.getByRole("alert").filter({ hasText: "validation errors" }),
  ).toBeVisible();
  await sceneOne.getByLabel("Start (seconds)").nth(0).fill("0.125");
  // Stale export error clears immediately once cues are edited back to valid.
  await expect(
    sceneOne.getByRole("alert").filter({ hasText: "validation errors" }),
  ).toHaveCount(0);

  // 9) Conflict recovery (409 on first PUT save, then succeed on retry)
  let failedOnce = false;
  await page.route(`**${root}/content/${content.id}`, async (route) => {
    if (
      (route.request().method() === "PUT" ||
        route.request().method() === "PATCH") &&
      !failedOnce
    ) {
      failedOnce = true;
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Revision conflict simulated" },
        }),
      });
      return;
    }
    await route.continue();
  });

  // Ensure a dirty edit exists before testing Save draft conflict recovery
  await sceneOne.getByLabel("Scene purpose").fill("Opening scene saved");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: /A newer revision/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save draft", exact: true }),
  ).toBeDisabled();
  // Local edits remain intact during conflict state
  await expect(sceneOne.getByLabel("Caption text").nth(0)).toHaveValue(
    "नमस्ते दुनिया\nदूसरी पंक्ति",
  );
  // Recover via Reload latest saved revision (accept confirm dialog)
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Reload latest saved revision" })
    .click();
  await expect(
    page.getByRole("button", { name: "Reload latest saved revision" }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Autosave is on for this saved draft."),
  ).toBeVisible();
  // Re-import the local SRT file after recovery, confirm, update purpose, and save cleanly
  const captionDetails = sceneOne.locator("details.caption-editor");
  if (!(await captionDetails.evaluate((el: HTMLDetailsElement) => el.open))) {
    await sceneOne.getByText("Timed captions (1)", { exact: true }).click();
  }
  const subtitleDetails = captionDetails.locator("details").first();
  if (!(await subtitleDetails.evaluate((el: HTMLDetailsElement) => el.open))) {
    await sceneOne
      .getByText("Import or export scene subtitles (SRT / WebVTT)", {
        exact: true,
      })
      .click();
  }
  await fileInput.setInputFiles({
    name: "scene1.srt",
    mimeType: "application/x-subrip",
    buffer: Buffer.from(srtPayload, "utf8"),
  });
  await sceneOne.getByRole("button", { name: "Confirm import" }).click();
  await expect(
    sceneOne.getByText("Timed captions (2)", { exact: true }),
  ).toBeVisible();
  await sceneOne.getByLabel("Scene purpose").fill("Opening scene saved");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("All changes saved.")).toBeVisible();

  // Reopen & verify persistence (and untouched scene 2!)
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByText("Scene Subtitle Import Fixture", { exact: true })
    .click();
  await sceneOne.getByText("Timed captions (2)", { exact: true }).click();
  await expect(sceneOne.getByLabel("Scene purpose")).toHaveValue(
    "Opening scene saved",
  );
  await expect(sceneOne.getByLabel("Caption text").nth(0)).toHaveValue(
    "नमस्ते दुनिया\nदूसरी पंक्ति",
  );
  await expect(sceneOne.getByLabel("Caption text").nth(1)).toHaveValue(
    "日本語テスト 🎬",
  );
  await expect(
    page.locator('[data-scene-id="scene-two"]').getByLabel("Voiceover"),
  ).toHaveValue("Keep me untouched");

  // 10) Responsive 320px, dark mode, forced colors, reduced motion
  await page.setViewportSize({ width: 320, height: 700 });
  await sceneOne
    .getByText("Import or export scene subtitles (SRT / WebVTT)", {
      exact: true,
    })
    .click();
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow320).toBe(false);

  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
  });
  await page.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  await expect(
    sceneOne.getByRole("button", { name: "Preview import" }),
  ).toBeVisible();

  // Confirm raw subtitle text never hit any network endpoint
  expect(leakedRequests).toEqual([]);
});

test("Batch A: blocks subtitle import and export when content is archived (read-only permission guard)", async ({
  page,
}) => {
  test.setTimeout(90000);
  await createEditorWorkspace(page);

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByText("Scene Subtitle Import Fixture", { exact: true })
    .click();

  const sceneOne = page.locator('[data-scene-id="scene-one"]');
  await sceneOne.getByText("Timed captions (1)", { exact: true }).click();
  await sceneOne
    .getByText("Import or export scene subtitles (SRT / WebVTT)", {
      exact: true,
    })
    .click();

  // Stage a preview before archiving
  await sceneOne
    .getByLabel("Or paste scene-relative SRT / WebVTT text")
    .fill("1\n00:00:00,000 --> 00:00:01,000\nShould clear on archive\n");
  await sceneOne.getByRole("button", { name: "Preview import" }).click();
  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Archive content" }).click();
  await expect(page.getByText("Content archived.")).toBeVisible();

  await expect(
    sceneOne.getByRole("group", {
      name: "Subtitle import preview for scene 1",
    }),
  ).toHaveCount(0);
  await expect(
    sceneOne.getByRole("button", { name: "Preview import" }),
  ).toBeDisabled();
  await expect(
    sceneOne.getByLabel("Choose local .srt or .vtt file"),
  ).toBeDisabled();
  await expect(
    sceneOne.getByRole("button", { name: "Export scene SRT" }),
  ).toBeDisabled();
  await expect(
    sceneOne.getByRole("button", { name: "Export scene VTT" }),
  ).toBeDisabled();
});
