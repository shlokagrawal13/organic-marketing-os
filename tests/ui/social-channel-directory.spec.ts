import { expect, test, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db, scene } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";

const orgs: string[] = [];
const users: string[] = [];
const SCOPE = "https://www.googleapis.com/auth/youtube.upload";

test.afterAll(async () => {
  await db.publicationPolicyReview.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.publicationIntent.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
  await db.socialConnection.deleteMany({
    where: { organizationId: { in: orgs } },
  });
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function signIn(page: Page, cookie: string) {
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

function makeGate() {
  let arrived!: () => void;
  let release!: () => void;
  const started = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  return { arrived, release, started, held };
}

test("Social Connections and YouTube Policy Review reach channel #51 beyond tied 50-row cutoff, handle retry/repeated/filter-reset/unavailable states, and fit 320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  const suffix = randomUUID().slice(0, 6);
  const key = randomBytes(32).toString("base64");

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Dir QA Owner",
          email: `dir-qa-${suffix}-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const me = await (await page.request.get("/api/auth/me")).json();
  users.push(me.user.id);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: `Dir Pages ${suffix}`, timezone: "UTC" },
    })
  ).json();
  orgs.push(org.id);

  // Seed 51 rows with identical createdAt; oldest (smallest UUID id) gets the long multilingual label
  const tiedAt = new Date("2026-12-20T12:00:00.000Z");
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);
  const createdIds: Array<{ id: string; ext: string }> = [];
  for (let i = 0; i < 51; i += 1) {
    const ext = `UC_DIRUI_${String(i).padStart(3, "0")}_${suffix}`;
    const identity = {
      organizationId: org.id,
      provider: "YOUTUBE" as const,
      externalAccountId: ext,
    };
    const row = await db.socialConnection.create({
      data: {
        ...identity,
        accountLabel: `Paged Channel ${String(i).padStart(2, "0")}`,
        scopes: i % 10 === 0 && i > 0 ? [] : [SCOPE],
        accessTokenCiphertext: encryptSocialToken(`tok-${i}`, identity, key),
        refreshTokenCiphertext: encryptSocialToken(`ref-${i}`, identity, key),
        tokenExpiresAt: i % 10 === 5 ? past : future,
        refreshTokenExpiresAt: i % 10 === 3 ? null : future,
        revokedAt: i % 10 === 9 ? past : null,
        createdAt: tiedAt,
      },
      select: { id: true },
    });
    createdIds.push({ id: row.id, ext });
  }
  createdIds.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const oldest = createdIds[50];
  const oldestLabel =
    "日本語チャンネル قناة تجريبية OldestChannel51AlphaBetaGamma";
  await db.socialConnection.update({
    where: { id: oldest.id },
    data: {
      accountLabel: oldestLabel,
      scopes: [SCOPE],
      tokenExpiresAt: future,
      refreshTokenExpiresAt: future,
      revokedAt: null,
    },
  });

  // 1) Social Connections journey (partial notice, transient retry, repeated page guard, filter reset, reach #51, 320px)
  const listRe = new RegExp(
    `/workspaces/${org.id}/social-connections(?:\\?|$)`,
  );
  let injectPage2Mode: "none" | "fail503" | "repeat" = "none";
  let page1Hits = 0;
  let page2Hits = 0;
  let page1Gate: ReturnType<typeof makeGate> | null = null;
  await page.route(listRe, async (route) => {
    const url = new URL(route.request().url());
    const hasCursor = url.searchParams.has("cursor");
    if (!hasCursor) {
      page1Hits += 1;
      if (page1Gate) {
        const g = page1Gate;
        page1Gate = null;
        g.arrived();
        await g.held;
      }
      return route.continue();
    }
    page2Hits += 1;
    if (injectPage2Mode === "fail503") {
      injectPage2Mode = "none";
      return route.fulfill({
        status: 503,
        json: { error: { message: "Temp fail Bearer ya29.leak" } },
      });
    }
    if (injectPage2Mode === "repeat") {
      injectPage2Mode = "none";
      const page1Url = new URL(route.request().url());
      page1Url.searchParams.delete("cursor");
      const resp = await route.fetch({ url: page1Url.toString() });
      const body = await resp.json();
      return route.fulfill({ json: body });
    }
    return route.continue();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const panel = page.getByRole("region", { name: "YouTube connections" });
  const summary = panel.getByRole("region", { name: "Channel health summary" });
  await expect(summary).toContainText("Loaded: 50");
  await expect(summary).toContainText("Directory total: 51");
  await expect(panel).toContainText("Showing 50 of 51 channels");
  await expect(panel.locator(".social-account")).toHaveCount(50);
  await expect(panel).not.toContainText(oldestLabel);

  // Transient 503 on load more preserves loaded 50 rows and redacts secret
  injectPage2Mode = "fail503";
  await panel
    .getByRole("button", { name: "Load more channels (50 of 51)" })
    .click();
  await expect(panel.getByRole("alert")).toBeVisible();
  expect((await panel.textContent()) || "").not.toContain("ya29.leak");
  await expect(panel.locator(".social-account")).toHaveCount(50);

  // Retry succeeds and reaches oldest multilingual channel #51
  await panel
    .getByRole("button", { name: "Retry loading more channels" })
    .click();
  await expect(panel.locator(".social-account")).toHaveCount(51);
  await expect(summary).toContainText("Total: 51");
  await expect(panel).not.toContainText("Showing 50 of 51 channels");
  await expect(panel).toContainText(oldestLabel);

  // 320px dark mode overflow check with long multilingual channel #51 visible
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Refresh resets to page 1; repeated page 2 payload is rejected safely without looping
  await panel.getByRole("button", { name: "Refresh channels" }).click();
  await expect(panel.locator(".social-account")).toHaveCount(50);
  injectPage2Mode = "repeat";
  await panel
    .getByRole("button", { name: "Load more channels (50 of 51)" })
    .click();
  await expect(panel.getByRole("alert")).toContainText(
    /invalid or repeated entries/i,
  );
  await expect(
    panel.getByRole("button", { name: /Load more channels/ }),
  ).toHaveCount(0);

  // Filter change while partial directory resets stale cursor cleanly (gated reload)
  await panel.getByRole("button", { name: "Refresh channels" }).click();
  await expect(summary).toContainText("Loaded: 50");
  const hitsBeforeFilter = page1Hits;
  const filterGate = makeGate();
  page1Gate = filterGate;
  await panel
    .getByLabel("Health status filter", { exact: true })
    .selectOption("NEEDS_ATTENTION");
  await filterGate.started;
  filterGate.release();
  await expect(panel).toHaveAttribute("aria-busy", "false");
  expect(page1Hits).toBe(hitsBeforeFilter + 1);
  expect(page2Hits).toBe(3);

  await page.unroute(listRe);

  // 2) YouTube Policy Review journey: exact lookup for saved review on #51 + Load more to select #51
  const rootApi = `/api/workspaces/${org.id}`;
  const title = `Dir Review Video ${suffix}`;
  const content = await (
    await page.request.post(`${rootApi}/content`, {
      headers,
      data: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic directory pagination test video.",
        cta: "Learn more",
        scenes: [scene],
      },
    })
  ).json();
  expect(
    (
      await page.request.post(`${rootApi}/content/${content.id}/review`, {
        headers,
        data: { revision: 1 },
      })
    ).status(),
  ).toBe(201);
  expect(
    (
      await page.request.post(`${rootApi}/content/${content.id}/approve`, {
        headers,
        data: { revision: 1, factsAndRightsReviewed: true },
      })
    ).status(),
  ).toBe(201);
  const render = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: me.user.id,
      requestKey: randomUUID(),
      requestHash: "synthetic-dir-ui",
      snapshot: {
        title,
        platform: "YouTube",
        format: "Video",
        scenes: [scene],
      },
      options: {},
      totalScenes: 1,
      status: "SUCCEEDED",
      outputKey: `${org.id}/test-only/dir-ui`,
      outputBytes: 1234,
      approvedAt: new Date(),
      approvedBy: me.user.id,
    },
  });
  const prepSaved = await (
    await page.request.post(`${rootApi}/publication-intents`, {
      headers,
      data: {
        contentId: content.id,
        revision: 1,
        renderId: render.id,
        requestKey: randomUUID(),
      },
    })
  ).json();
  const prepFresh = await (
    await page.request.post(`${rootApi}/publication-intents`, {
      headers,
      data: {
        contentId: content.id,
        revision: 1,
        renderId: render.id,
        requestKey: randomUUID(),
      },
    })
  ).json();
  const previewSaved = await (
    await page.request.get(
      `${rootApi}/publication-intents/${prepSaved.id}/youtube-policy-preview`,
    )
  ).json();
  expect(
    (
      await page.request.post(
        `${rootApi}/publication-intents/${prepSaved.id}/youtube-policy-review`,
        {
          headers,
          data: {
            connectionId: oldest.id,
            privacyStatus: "private",
            workspacePolicyRevision: previewSaved.workspacePolicyRevision,
            selfDeclaredMadeForKids: false,
            containsSyntheticMedia: false,
            metadataReviewed: true,
            audienceReviewed: true,
            syntheticMediaReviewed: true,
            rightsAndPlatformRulesReviewed: true,
          },
        },
      )
    ).status(),
  ).toBe(201);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();

  const reviewRegion = page.getByRole("region", {
    name: "YouTube publication review",
  });
  await expect(reviewRegion).toBeVisible();

  // Fresh preparation first: page 1 has only 50 channels, so #51 is absent until Load more channels
  await reviewRegion
    .getByRole("button", { name: new RegExp(prepFresh.id.slice(0, 8)) })
    .click();
  const channelSelect = reviewRegion.getByLabel("Channel", { exact: true });
  await expect(channelSelect).toBeVisible();
  await expect(reviewRegion).toContainText("Loaded 50 of 51 channels");
  await expect(
    channelSelect.locator(`option[value="${oldest.id}"]`),
  ).toHaveCount(0);
  await reviewRegion
    .getByRole("button", { name: "Load more channels", exact: true })
    .click();
  await expect(
    channelSelect.locator(`option[value="${oldest.id}"]`),
  ).toHaveCount(1);
  await channelSelect.selectOption(oldest.id);
  await expect(channelSelect).toHaveValue(oldest.id);

  // Fresh reload -> saved preparation references channel #51 beyond page 1 -> resolved via includeIds lookup!
  await page.goto("/");
  await page
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  await expect(reviewRegion).toBeVisible();
  await reviewRegion
    .getByRole("button", { name: new RegExp(prepSaved.id.slice(0, 8)) })
    .click();
  await expect(reviewRegion).toContainText("Review saved");
  await expect(reviewRegion).toContainText(oldestLabel);

  // Unavailable saved channel ID reports unavailable clearly without substituting another channel
  const ghostOwner = await actor(org.id, "OWNER");
  users.push(ghostOwner.id);
  await signIn(page, ghostOwner.headers.cookie);
  await page.route(listRe, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("includeIds")) {
      const ids = url.searchParams.get("includeIds")!.split(",");
      return route.fulfill({
        json: {
          organizationId: org.id,
          items: [],
          includedItems: [],
          missingIncludedIds: ids,
          totalCount: 51,
          nonRevokedCount: 46,
          locallyEligibleCount: 36,
          take: 1,
          nextCursor: null,
          hasMore: false,
          truncated: false,
          evaluatedAt: new Date().toISOString(),
        },
      });
    }
    return route.continue();
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  await reviewRegion
    .getByRole("button", { name: new RegExp(prepSaved.id.slice(0, 8)) })
    .click();
  await expect(reviewRegion).toContainText(
    "unavailable channel (removed or not in this workspace)",
  );
});
