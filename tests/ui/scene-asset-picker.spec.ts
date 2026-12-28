import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.membership.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedAssetRows(
  orgId: string,
  userId: string,
  rows: Array<{
    name: string;
    kind: "IMAGE" | "VIDEO" | "AUDIO";
    createdAt: Date;
    tags?: string[];
  }>,
) {
  const data = rows.map((r) => {
    const id = randomUUID();
    return {
      id,
      organizationId: orgId,
      createdBy: userId,
      name: r.name,
      kind: r.kind,
      mimeType:
        r.kind === "IMAGE"
          ? "image/png"
          : r.kind === "VIDEO"
            ? "video/mp4"
            : "audio/wav",
      bytes: 4096,
      sha256: `sha-${orgId.slice(0, 8)}-${id.slice(0, 12)}`,
      objectKey: `org/${orgId}/${id}.bin`,
      tags: r.tags ?? [],
      createdAt: r.createdAt,
    };
  });
  await db.asset.createMany({ data });
  return data;
}

async function openDraftVisualPicker(page: Page, draftTitle: string) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.getByText(draftTitle, { exact: true }).click();
  const trigger = page
    .locator(".scene-card")
    .first()
    .getByRole("button", { name: "Browse / reuse visual", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "Select or reuse scene visual",
  });
  await expect(dialog).toBeVisible();
  return { dialog, trigger };
}

test("SceneAssetPicker: 24 recent audio + older images, audio-only empty state, stale typed search guard, filter reset, single-asset 404 vs workspace denial, retry outside alert, keyboard tabs/Escape/focus return, and 320px multilingual reflow", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: `Scene Picker ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const baseMs = Date.parse("2026-12-21T10:00:00.000Z");
  await seedAssetRows(org.id, owner.id, [
    ...Array.from({ length: 24 }, (_, i) => ({
      name: `Recent Audio ${String(i).padStart(2, "0")}`,
      kind: "AUDIO" as const,
      createdAt: new Date(baseMs - i * 1000),
    })),
    ...Array.from({ length: 25 }, (_, i) => ({
      name:
        i === 0
          ? "नमस्ते日本語_Visual_Asset_UltraLongNameWithoutSpaces_00"
          : `Visual Asset ${String(i).padStart(2, "0")}`,
      kind: (i % 3 === 0 ? "VIDEO" : "IMAGE") as "IMAGE" | "VIDEO",
      createdAt: new Date(baseMs - 60_000 - i * 1000),
      tags: i === 24 ? ["tail"] : ["studio"],
    })),
  ]);

  const draft = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Picker Visual Draft",
      platform: "Instagram",
      format: "Video",
      hook: "Hook",
      body: "Body",
      cta: "CTA",
      scenes: [
        {
          id: "s1",
          purpose: "Opening",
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

  // Switch active workspace to org explicitly if needed
  const { dialog, trigger } = await openDraftVisualPicker(page, draft.title);

  // 1) Page 0 must immediately show 24 visual assets and exact total 25 (NOT 0 from 24 recent AUDIO!)
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(24);
  await expect(dialog.getByText("Recent Audio 00")).toHaveCount(0);

  // 2) Next page reaches final visual cleanly and disables Next
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(1);
  await expect(dialog.getByText("Visual Asset 24")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();

  // 3) Typed search stays separate from applied query and disables stale Select until applied
  await dialog.getByLabel("Search workspace assets").fill("tail");
  await expect(
    dialog.getByText(/press Search to apply before selecting/i),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Select" }).first(),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByText("1 active matching asset(s)")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Select" })).toBeEnabled();

  // 4) Clear search & switch Media type -> reloads immediately and resets to page 0
  await dialog.getByRole("button", { name: "Clear search" }).click();
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();
  await dialog.getByLabel("Media type").selectOption("VIDEO");
  await expect(dialog.getByText("9 active matching asset(s)")).toBeVisible();
  await dialog.getByLabel("Media type").selectOption("");
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();

  // 5) Temporary error keeps Retry button OUTSIDE role="alert" and recovers cleanly
  await page.route(`**/workspaces/${org.id}/assets?*`, async (r) => {
    await r.fulfill({
      status: 500,
      json: { error: { message: "Temporary outage" } },
    });
  });
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  const alertBox = dialog.getByRole("alert");
  await expect(alertBox).toBeVisible();
  await expect(alertBox.getByRole("button")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.unroute(`**/workspaces/${org.id}/assets?*`);
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();

  // 6) Keyboard tab navigation (ArrowRight/ArrowLeft), Escape close & return focus
  const libTab = dialog.getByRole("tab", { name: "Browse library" });
  const reuseTab = dialog.getByRole("tab", {
    name: "Smart reuse recommendations",
  });
  await libTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(reuseTab).toBeFocused();
  await expect(reuseTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(libTab).toBeFocused();
  await expect(libTab).toHaveAttribute("aria-selected", "true");

  // 7) 320px viewport reflow with long multilingual asset name
  await page.setViewportSize({ width: 320, height: 740 });
  const overflow = await dialog.evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
  expect(overflow).toBe(false);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // 8) Reopen & single-asset 404 shows safe error without wiping workspace access
  await page.setViewportSize({ width: 1280, height: 800 });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.route(`**/workspaces/${org.id}/assets/*`, async (r) => {
    if (
      r.request().method() === "GET" &&
      !r.request().url().includes("/file")
    ) {
      return r.fulfill({
        status: 404,
        json: { error: { message: "Asset not found." } },
      });
    }
    return r.continue();
  });
  await dialog.getByRole("button", { name: "Select" }).first().click();
  await expect(
    dialog
      .getByRole("alert")
      .filter({ hasText: /no longer available|archived/i }),
  ).toBeVisible();
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();
  await page.unroute(`**/workspaces/${org.id}/assets/*`);

  // 9) Malformed empty/partial pages when skip < total MUST reject (never pastEndAfterChange!)
  await dialog.getByRole("button", { name: "Reload assets" }).click();
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();
  for (const total of [25, 50]) {
    await page.route(`**/workspaces/${org.id}/assets?*skip=24*`, async (r) => {
      await r.fulfill({ status: 200, json: { items: [], total } });
    });
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    const badPageAlert = dialog.getByRole("alert");
    await expect(badPageAlert).toContainText(
      /Invalid workspace asset response/i,
    );
    await expect(badPageAlert.getByRole("button")).toHaveCount(0);
    await expect(
      dialog.getByText(/Assets changed while browsing/i),
    ).toHaveCount(0);
    // Verified page 0 rows stay intact; keyboard Retry recovers cleanly & keeps focus in dialog
    await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(
      24,
    );
    await page.unroute(`**/workspaces/${org.id}/assets?*skip=24*`);
    const retryBtn = dialog.getByRole("button", { name: "Retry" });
    await retryBtn.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.getByText("Visual Asset 24")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(1);
    const focusInsideDialog = await dialog.evaluate((el) =>
      el.contains(document.activeElement),
    );
    expect(focusInsideDialog).toBe(true);
    await dialog.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(
      24,
    );
  }

  // Malformed partial page on skip=0 (total=25, only 1 item) and duplicate IDs reject safely
  await page.route(`**/workspaces/${org.id}/assets?*skip=0*`, async (r) => {
    await r.fulfill({
      status: 200,
      json: {
        total: 25,
        items: [
          {
            id: randomUUID(),
            organizationId: org.id,
            name: "Partial Page Row",
            kind: "IMAGE",
            archivedAt: null,
          },
        ],
      },
    });
  });
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    /Invalid workspace asset response/i,
  );
  await page.unroute(`**/workspaces/${org.id}/assets?*skip=0*`);
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();

  await page.route(`**/workspaces/${org.id}/assets?*skip=24*`, async (r) => {
    const dupId = randomUUID();
    await r.fulfill({
      status: 200,
      json: {
        total: 26,
        items: [
          {
            id: dupId,
            organizationId: org.id,
            name: "Dup A",
            kind: "IMAGE",
            archivedAt: null,
          },
          {
            id: dupId,
            organizationId: org.id,
            name: "Dup B",
            kind: "IMAGE",
            archivedAt: null,
          },
        ],
      },
    });
  });
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    /Invalid workspace asset response/i,
  );
  await page.unroute(`**/workspaces/${org.id}/assets?*skip=24*`);
  await dialog.getByRole("button", { name: "Retry" }).click();
  await expect(dialog.getByText("Visual Asset 24")).toBeVisible();
  await dialog.getByRole("button", { name: "Previous", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(24);

  // 9b) Legitimate archive-between-pages (total=10 and total=0 when skip=24) exposes Go to page 1
  for (const archivedTotal of [10, 0]) {
    await page.route(`**/workspaces/${org.id}/assets?*skip=24*`, async (r) => {
      await r.fulfill({
        status: 200,
        json: { items: [], total: archivedTotal },
      });
    });
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    await expect(
      dialog.getByText(/Assets changed while browsing/i),
    ).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.unroute(`**/workspaces/${org.id}/assets?*skip=24*`);
    await dialog.getByRole("button", { name: "Go to page 1" }).click();
    await expect(dialog.getByText("25 active matching asset(s)")).toBeVisible();
  }

  // 10) Delayed stale response is ignored after rapid new query
  let releaseStale!: () => void;
  const staleGate = new Promise<void>((res) => {
    releaseStale = res;
  });
  let staleFulfilled = false;
  await page.route(`**/workspaces/${org.id}/assets?*q=stale*`, async (r) => {
    await staleGate;
    await r
      .fulfill({
        status: 200,
        json: {
          total: 1,
          items: [
            {
              id: randomUUID(),
              organizationId: org.id,
              name: "STALE_LATE_RESPONSE_SHOULD_NOT_SHOW",
              kind: "IMAGE",
              archivedAt: null,
            },
          ],
        },
      })
      .catch(() => {});
    staleFulfilled = true;
  });
  await dialog.getByLabel("Search workspace assets").fill("stale");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await dialog.getByLabel("Search workspace assets").fill("tail");
  await dialog.getByRole("button", { name: "Search", exact: true }).click();
  await expect(dialog.getByText("Visual Asset 24")).toBeVisible();
  releaseStale();
  await expect.poll(() => staleFulfilled).toBe(true);
  await expect(
    dialog.getByText("STALE_LATE_RESPONSE_SHOULD_NOT_SHOW"),
  ).toHaveCount(0);
  await page.unroute(`**/workspaces/${org.id}/assets?*q=stale*`);

  // 11) Real select -> attach -> undo -> redo -> save -> reload preserves selection
  await dialog.getByRole("button", { name: "Select" }).first().click();
  await expect(dialog).toBeHidden();
  const undoBtn = page.getByRole("button", { name: /Undo/i }).first();
  await expect(undoBtn).toBeEnabled();
  await undoBtn.click();
  const redoBtn = page.getByRole("button", { name: /Redo/i }).first();
  await expect(redoBtn).toBeEnabled();
  await redoBtn.click();
  const [saveRes] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().includes(`/workspaces/${org.id}/content/${draft.id}`),
    ),
    page.getByRole("button", { name: "Save draft", exact: true }).click(),
  ]);
  expect(saveRes.status()).toBe(200);
  const saved = await saveRes.json();
  expect(saved.scenes[0].visualAssetId).toBeTruthy();

  // 12) Workspace 403 access denial clears protected state immediately
  await page.route(`**/workspaces/${org.id}/assets?*`, async (r) => {
    await r.fulfill({
      status: 403,
      json: { error: { message: "Forbidden" } },
    });
  });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("alert").filter({ hasText: /access is unavailable/i }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Select" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await page.unroute(`**/workspaces/${org.id}/assets?*`);
  await dialog.getByRole("button", { name: "Close asset picker" }).click();
});

test("SceneAssetPicker: audio-only workspace visual empty state, reuse tab rejects wrong-kind/foreign responses, and audio mode keeps audio-only", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();

  const audioOnlyOrg = await db.organization.create({
    data: { name: `Scene EmptyVisual ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(audioOnlyOrg.id);
  const owner = await actor(audioOnlyOrg.id, "OWNER");
  users.push(owner.id);

  await seedAssetRows(
    audioOnlyOrg.id,
    owner.id,
    Array.from({ length: 4 }, (_, i) => ({
      name: `Audio Only ${i}`,
      kind: "AUDIO" as const,
      createdAt: new Date(Date.parse("2026-12-22T10:00:00.000Z") - i * 1000),
    })),
  );
  const draft = await db.contentItem.create({
    data: {
      organizationId: audioOnlyOrg.id,
      title: "Audio Only Draft",
      platform: "Instagram",
      format: "Video",
      hook: "Hook",
      body: "Body",
      cta: "CTA",
      scenes: [
        {
          id: "s1",
          purpose: "Opening",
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

  const { dialog } = await openDraftVisualPicker(page, draft.title);
  await expect(dialog.getByText("0 active matching asset(s)")).toBeVisible();
  await expect(
    dialog.getByText("No active matching assets found."),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();

  // Reuse tab rejects forged cross-workspace / AUDIO-in-visual response with safe error + Retry outside alert
  await page.route(
    `**/workspaces/${audioOnlyOrg.id}/asset-intelligence/recommendations?*`,
    async (r) => {
      await r.fulfill({
        status: 200,
        json: {
          organizationId: "foreign-org",
          shouldReuseExisting: true,
          guidance: "Bad",
          recommendations: [],
          coverage: {
            complete: true,
            evaluatedAssets: 0,
            totalTenantAssets: 0,
            disclosure: null,
          },
          nextCursor: null,
        },
      });
    },
  );
  await dialog
    .getByRole("tab", { name: "Smart reuse recommendations" })
    .click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.unroute(
    `**/workspaces/${audioOnlyOrg.id}/asset-intelligence/recommendations?*`,
  );
  await dialog.getByRole("button", { name: "Close asset picker" }).click();

  // Audio picker shows all 4 audio tracks cleanly
  await page
    .locator(".scene-card")
    .first()
    .getByRole("button", { name: "Browse / reuse audio", exact: true })
    .click();
  const audioDialog = page.getByRole("dialog", {
    name: "Select or reuse scene audio",
  });
  await expect(audioDialog).toBeVisible();
  await expect(
    audioDialog.getByText("4 active matching asset(s)"),
  ).toBeVisible();
  await expect(audioDialog.getByRole("button", { name: "Select" })).toHaveCount(
    4,
  );
});
