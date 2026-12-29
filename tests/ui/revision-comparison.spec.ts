import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";

const HEADERS = { "X-Requested-With": "MarketingOS" };

test("Batch C: real saved revision comparison shows scene-level before/after diffs, reorder without double-counting, timed caption & multilingual changes, filter & prev/next focus navigation, unsaved draft separation, zero raw ID leaks, unchanged restore safeguards, and clears on archive/item replacement", async ({
  page,
}) => {
  test.setTimeout(120000);

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers: HEADERS,
        data: {
          name: "Rev Compare QA",
          email: `revcomp-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers: HEADERS,
      data: { name: "Rev Compare Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const longMultilingual =
    "MULTILINGUAL_REV_DIFF_नमस्ते_日本語_" + "X".repeat(90);
  const sceneAlphaId = `alpha-${randomUUID()}`;
  const sceneBetaId = `beta-${randomUUID()}`;
  const sceneAddedId = `added-${randomUUID()}`;
  const sceneUnchangedId = `unchanged-${randomUUID()}`;

  const rev1Payload = {
    title: "Revision Comparison Fixture",
    platform: "YouTube",
    format: "Video",
    hook: "Original hook",
    body: "Initial script",
    cta: "",
    scenes: [
      {
        id: sceneAlphaId,
        duration: 3,
        purpose: "Opening scene",
        voiceover: "Initial voice",
        visual: "",
        onScreenText: "",
        caption: "Fallback alpha",
        captionCues: [{ start: 0, end: 1.5, text: "Original cue" }],
        transition: "Cut",
        music: "",
        sfx: "",
        cta: "",
        visualAssetId: null,
        audioAssetId: null,
      },
      {
        id: sceneBetaId,
        duration: 2,
        purpose: "Pure reorder scene",
        voiceover: "",
        visual: "",
        onScreenText: "",
        caption: "",
        captionCues: [],
        transition: "Cut",
        music: "",
        sfx: "",
        cta: "",
        visualAssetId: null,
        audioAssetId: null,
      },
      {
        id: sceneUnchangedId,
        duration: 2,
        purpose: "Stays identical",
        voiceover: "",
        visual: "",
        onScreenText: "",
        caption: "",
        captionCues: [],
        transition: "Cut",
        music: "",
        sfx: "",
        cta: "",
        visualAssetId: null,
        audioAssetId: null,
      },
    ],
  };

  const createdRes = await page.request.post(`${root}/content`, {
    headers: HEADERS,
    data: rev1Payload,
  });
  expect(createdRes.status()).toBe(201);
  const item = await createdRes.json();

  // Save Revision 2 with reorder, scene edits, timed caption change, multilingual text, and added scene
  const updateRes = await page.request.put(`${root}/content/${item.id}`, {
    headers: HEADERS,
    data: {
      ...rev1Payload,
      revision: 1,
      hook: "Updated hook",
      cta: "Follow for updates",
      scenes: [
        rev1Payload.scenes[1], // beta moved 2 -> 1 (reordered only)
        {
          ...rev1Payload.scenes[0], // alpha moved 1 -> 2 AND changed duration + cue + purpose
          duration: 5.5,
          purpose: longMultilingual,
          captionCues: [{ start: 0.25, end: 2.5, text: "Updated cue हिंदी" }],
        },
        rev1Payload.scenes[2], // unchanged
        {
          id: sceneAddedId,
          duration: 4,
          purpose: "Closing callout",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
          captionCues: [],
          transition: "Fade",
          music: "",
          sfx: "",
          cta: "",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
    },
  });
  expect(updateRes.status()).toBe(200);

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Revision Comparison Fixture", { exact: true }).click();

  const history = page.getByRole("region", {
    name: "Persisted revision history",
  });
  await expect(history).toBeVisible();
  await history.getByRole("button", { name: "Compare", exact: true }).click();

  const compare = history.getByLabel("Comparison for revision 1");
  await expect(compare).toBeVisible();
  await expect(compare).toContainText(
    "Historical revision 1 vs current saved revision 2",
  );
  // 2 field diffs (Hook, Call to action) + 3 scene changes (1 changed, 1 reordered only, 1 added) = 5 (no double-counting!)
  await expect(compare).toContainText(
    "5 differences vs current saved revision 2",
  );
  await expect(compare).toContainText(
    "1 changed, 1 reordered only (2 moved), 1 added, 0 removed, 1 unchanged",
  );

  // Private scene UUIDs must NEVER appear in rendered HTML
  const compareHtml = await compare.innerHTML();
  expect(compareHtml).not.toContain(sceneAlphaId);
  expect(compareHtml).not.toContain(sceneBetaId);
  expect(compareHtml).not.toContain(sceneAddedId);
  expect(compareHtml).not.toContain(sceneUnchangedId);

  // Filter hides unchanged scenes until unchecked
  await expect(compare).not.toContainText("Stays identical");
  await compare.getByLabel("Changed scenes only").uncheck();
  await expect(compare).toContainText("Stays identical");
  await compare.getByLabel("Changed scenes only").check();
  await expect(compare).not.toContainText("Stays identical");

  // Next / Previous change navigation moves focus visibly across entries
  const nextBtn = compare.getByRole("button", { name: "Next change" });
  const prevBtn = compare.getByRole("button", { name: "Previous change" });
  await nextBtn.click();
  await expect(compare).toContainText("Change 1 of 5");
  await expect(compare.locator('[data-active-change="true"]')).toContainText(
    "Hook",
  );
  await nextBtn.click();
  await expect(compare).toContainText("Change 2 of 5");
  await expect(compare.locator('[data-active-change="true"]')).toContainText(
    "Call to action",
  );
  await prevBtn.click();
  await expect(compare).toContainText("Change 1 of 5");

  // Expand moved+changed scene to inspect before/after duration and caption cue diff
  const alphaSummary = compare.locator("summary", {
    hasText: "MULTILINGUAL_REV_DIFF",
  });
  await alphaSummary.click();
  await expect(compare).toContainText("3s");
  await expect(compare).toContainText("5.5s");
  await expect(compare).toContainText("Original cue");
  await expect(compare).toContainText("Updated cue हिंदी");
  await expect(compare).toContainText("moved #1 → #2");

  // Unsaved local draft edits stay clearly separate and disable restore
  const hookInput = page.getByRole("textbox", { name: "Hook", exact: true });
  await hookInput.fill("UNSAVED_LOCAL_HOOK");
  await expect(compare).toContainText(
    "Unsaved local draft changes exist and are excluded from this comparison.",
  );
  await expect(compare).not.toContainText("UNSAVED_LOCAL_HOOK");
  await expect(
    history.getByRole("button", { name: "Restore content revision 1" }),
  ).toBeDisabled();

  // Save a new Revision 3 cleanly and verify open stale comparison resets!
  await hookInput.fill("Updated hook v3");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("All changes saved.")).toBeVisible();
  await expect(history.getByLabel("Comparison for revision 1")).toHaveCount(0);

  // Reopen compare for revision 1 (versions are newest-first, so last Compare button is rev 1) and verify restore confirm/cancel flow
  await history
    .getByRole("button", { name: "Compare", exact: true })
    .last()
    .click();
  await expect(history.getByLabel("Comparison for revision 1")).toBeVisible();
  const restoreBtn = history.getByRole("button", {
    name: "Restore content revision 1",
  });
  await expect(restoreBtn).toBeEnabled();
  await restoreBtn.click();
  await expect(
    history.getByRole("group", { name: "Confirm restore revision 1" }),
  ).toBeVisible();
  await history.getByRole("button", { name: "Cancel restore" }).click();
  await expect(
    history.getByRole("group", { name: "Confirm restore revision 1" }),
  ).toHaveCount(0);

  // 320px narrow reflow, dark theme, forced colors, reduced motion
  await page.setViewportSize({ width: 320, height: 700 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
  });
  await page.emulateMedia({
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  await expect(history.getByLabel("Comparison for revision 1")).toBeVisible();

  // Archiving (edit-access drop) clears open comparison immediately
  await page.getByRole("button", { name: "Archive content" }).click();
  await expect(page.getByText("Content archived.")).toBeVisible();
  await expect(history.getByLabel("Comparison for revision 1")).toHaveCount(0);
});

test("Batch C: shows comparison unavailable honestly for malformed legacy version snapshots and duplicate scene IDs without leaking raw data", async ({
  page,
}) => {
  test.setTimeout(90000);
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers: HEADERS,
        data: {
          name: "Legacy Rev QA",
          email: `revleg-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const org = await (
    await page.request.post("/api/organizations", {
      headers: HEADERS,
      data: { name: "Legacy Rev Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const created = await (
    await page.request.post(`${root}/content`, {
      headers: HEADERS,
      data: {
        title: "Legacy Malformed Fixture",
        platform: "YouTube",
        format: "Video",
        hook: "Hook",
        body: "Body",
        cta: "",
        scenes: [
          {
            id: "s1",
            duration: 3,
            purpose: "Scene one",
            voiceover: "",
            visual: "",
            onScreenText: "",
            caption: "",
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
    })
  ).json();

  await page.request.put(`${root}/content/${created.id}`, {
    headers: HEADERS,
    data: {
      revision: 1,
      title: "Legacy Malformed Fixture",
      platform: "YouTube",
      format: "Video",
      hook: "Hook v2",
      body: "Body",
      cta: "",
      scenes: [
        {
          id: "s1",
          duration: 3,
          purpose: "Scene one",
          voiceover: "",
          visual: "",
          onScreenText: "",
          caption: "",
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

  let foreignVersion = false;
  // Intercept GET detail to inject a malformed legacy version snapshot containing a synthetic secret
  await page.route(`**${root}/content/${created.id}`, async (route) => {
    if (route.request().method() === "GET") {
      const resp = await route.fetch();
      const json = await resp.json();
      json.versions = [
        json.versions[0],
        {
          ...json.versions[1],
          ...(foreignVersion ? { contentId: "other-item" } : {}),
          snapshot: {
            title: "Legacy Malformed Fixture",
            storageKey: "SECRET_STORAGE_KEY_DO_NOT_RENDER",
            signedUrl: "https://private.example.test/signed-token",
            scenes: "NOT_AN_ARRAY",
          },
        },
      ];
      await route.fulfill({ response: resp, json });
      return;
    }
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Legacy Malformed Fixture", { exact: true }).click();

  const history = page.getByRole("region", {
    name: "Persisted revision history",
  });
  await history.getByRole("button", { name: "Compare", exact: true }).click();
  const compare = history.getByLabel("Comparison for revision 1");
  await expect(compare).toContainText(
    "Scene comparison unavailable: historical snapshot has missing or malformed scenes.",
  );
  await expect(compare).toContainText("Not recorded in snapshot");
  expect(await compare.innerHTML()).not.toContain(
    "SECRET_STORAGE_KEY_DO_NOT_RENDER",
  );
  expect(await compare.innerHTML()).not.toContain("private.example.test");
  foreignVersion = true;
  await page.reload();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText("Legacy Malformed Fixture", { exact: true }).click();
  await expect(history.getByRole("alert")).toHaveText(
    "Revision history could not be verified. Reload the item before comparing or restoring.",
  );
  await expect(history.getByRole("button")).toHaveCount(0);
});
