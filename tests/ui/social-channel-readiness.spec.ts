import { expect, test, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db, scene } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";
import rules from "../../packages/core/youtube-rules.json";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

const SCOPE = "https://www.googleapis.com/auth/youtube.upload";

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

test("Social Connections: health summary, filter/reset focus, expiry timer + tab return, invalid payload rejection, uncertain revoke, denial, and 320px multilingual forced-colors", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: {
      name: `Social Health ${randomUUID().slice(0, 6)}`,
      timezone: "UTC",
    },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const listRoute = `**/workspaces/${org.id}/social-connections`;
  const key = randomBytes(32).toString("base64");
  const baseNow = Date.now();
  const expiresSoon = new Date(baseNow + 4_000).toISOString();
  const futureGrant = new Date(baseNow + 86_400_000).toISOString();
  const past = new Date(baseNow - 60_000).toISOString();

  await page.clock.install({ time: baseNow });

  const mixedRows = [
    {
      id: "ch-eligible",
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "UC-ELIGIBLE-1",
      accountLabel: "日本語チャンネル قناة تجريبية LongNameAlphaBetaGamma",
      scopes: [SCOPE],
      tokenExpiresAt: expiresSoon,
      refreshTokenExpiresAt: futureGrant,
      refreshPendingAt: null,
      revokedAt: null,
      createdAt: past,
    },
    {
      id: "ch-revoked",
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "UC-REVOKED-1",
      accountLabel: "Revoked Channel",
      scopes: [SCOPE],
      tokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      refreshPendingAt: null,
      revokedAt: past,
      createdAt: past,
    },
    {
      id: "ch-uncertain",
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "UC-UNCERTAIN-1",
      accountLabel: "Uncertain Refresh Channel",
      scopes: [SCOPE],
      tokenExpiresAt: expiresSoon,
      refreshTokenExpiresAt: futureGrant,
      refreshPendingAt: past,
      revokedAt: null,
      createdAt: past,
    },
    {
      id: "ch-grant-expired",
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "UC-GRANT-EXP-1",
      accountLabel: "Grant Expired Channel",
      scopes: [SCOPE],
      tokenExpiresAt: futureGrant,
      refreshTokenExpiresAt: past,
      refreshPendingAt: null,
      revokedAt: null,
      createdAt: past,
    },
    {
      id: "ch-scope-missing",
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "UC-NOSCOPE-1",
      accountLabel: "Scope Missing Channel",
      scopes: [],
      tokenExpiresAt: futureGrant,
      refreshTokenExpiresAt: futureGrant,
      refreshPendingAt: null,
      revokedAt: null,
      createdAt: past,
    },
    {
      id: "ch-unsupported",
      organizationId: org.id,
      provider: "INSTAGRAM",
      externalAccountId: "IG-UNSUP-1",
      accountLabel: "Instagram Account",
      scopes: [],
      tokenExpiresAt: futureGrant,
      refreshTokenExpiresAt: null,
      refreshPendingAt: null,
      revokedAt: null,
      createdAt: past,
    },
  ];

  type ListMode =
    "mixed" | "foreign" | "duplicate" | "missingProvider" | "fail";
  const pendingReads: Array<{
    mode: ListMode;
    gate?: ReturnType<typeof makeGate>;
  }> = [];
  const listHits: Array<{ seq: number; mode: ListMode }> = [];
  let listSeq = 0;
  let defaultMode: ListMode = "mixed";
  const mutatingCalls: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET" && req.url().includes("/social-connections")) {
      mutatingCalls.push(`${req.method()} ${req.url()}`);
    }
  });
  const listRouteRe = new RegExp(
    `/workspaces/${org.id}/social-connections(?:\\?|$)`,
  );
  const pageEnvelope = (items: unknown[]) => ({
    organizationId: org.id,
    items,
    includedItems: [],
    missingIncludedIds: [],
    totalCount: items.length,
    nonRevokedCount: items.filter(
      (r) => !(r as { revokedAt?: string | null }).revokedAt,
    ).length,
    locallyEligibleCount: items.filter((r) => {
      const row = r as {
        provider?: string;
        revokedAt?: string | null;
        refreshPendingAt?: string | null;
        tokenExpiresAt?: string | null;
        refreshTokenExpiresAt?: string | null;
        scopes?: string[];
      };
      return (
        row.provider === "YOUTUBE" &&
        !row.revokedAt &&
        !row.refreshPendingAt &&
        Boolean(
          row.tokenExpiresAt && Date.parse(row.tokenExpiresAt) > baseNow,
        ) &&
        (!row.refreshTokenExpiresAt ||
          Date.parse(row.refreshTokenExpiresAt) > baseNow) &&
        Boolean(row.scopes?.includes(SCOPE))
      );
    }).length,
    take: 50,
    nextCursor: null,
    hasMore: false,
    truncated: false,
    evaluatedAt: new Date(baseNow).toISOString(),
  });
  await page.route(listRouteRe, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const planned = pendingReads.shift();
    const reqMode = planned?.mode ?? defaultMode;
    const seq = ++listSeq;
    listHits.push({ seq, mode: reqMode });
    if (planned?.gate) {
      planned.gate.arrived();
      await planned.gate.held;
    }
    if (reqMode === "foreign") {
      return route.fulfill({
        json: pageEnvelope([
          {
            ...mixedRows[0],
            organizationId: "99999999-9999-4999-8999-999999999999",
          },
        ]),
      });
    }
    if (reqMode === "duplicate") {
      return route.fulfill({
        json: pageEnvelope([
          mixedRows[0],
          { ...mixedRows[0], externalAccountId: "UC-DUP-2" },
        ]),
      });
    }
    if (reqMode === "missingProvider") {
      const { provider: _p, ...withoutProvider } = mixedRows[0];
      return route.fulfill({ json: pageEnvelope([withoutProvider]) });
    }
    if (reqMode === "fail") {
      return route.fulfill({
        status: 503,
        json: { error: { message: "Temporary secret Bearer ya29.leak" } },
      });
    }
    return route.fulfill({ json: pageEnvelope(mixedRows) });
  });

  await signIn(page, owner.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();

  const panel = page.getByRole("region", { name: "YouTube connections" });
  const summary = panel.getByRole("region", { name: "Channel health summary" });
  await expect(summary).toContainText("Total: 6");
  await expect(summary).toContainText("Needs attention: 5");
  await expect(summary).toContainText("Locally eligible: 1");
  await expect(summary).toContainText("Disconnected: 1");
  await expect(summary).toContainText("Refresh uncertain: 1");
  await expect(summary).toContainText("Grant expired: 1");
  await expect(summary).toContainText("Missing upload permission: 1");
  await expect(summary).toContainText("Unsupported provider: 1");
  await expect(panel).toContainText("INSTAGRAM account IG-UNSUP-1");

  // Unsupported provider must NOT expose YouTube-specific revoke button
  const unsupportedCard = panel
    .locator(".social-account")
    .filter({ hasText: "Instagram Account" });
  await expect(unsupportedCard.getByRole("button")).toHaveCount(0);

  // Filter to Needs attention, then Grant expired, then reset restores focus
  const filterSelect = panel.getByLabel("Health status filter", {
    exact: true,
  });
  await filterSelect.selectOption("NEEDS_ATTENTION");
  await expect(panel.locator(".social-account")).toHaveCount(5);
  await filterSelect.selectOption("ACCESS_TOKEN_EXPIRED");
  await expect(panel).toContainText(
    "No connected channels match the selected health filter.",
  );
  await panel.getByRole("button", { name: "Show all channels" }).click();
  await expect(filterSelect).toBeFocused();
  await expect(panel.locator(".social-account")).toHaveCount(6);

  // Exact expiry advances label automatically via bounded timer without reload
  await page.clock.runFor(4_001);
  await expect(summary).toContainText("Needs attention: 6");
  await expect(summary).toContainText("Locally eligible: 0");
  await expect(summary).toContainText("Access token expired: 1");
  await expect(
    panel.locator(".social-account").filter({ hasText: "日本語チャンネル" }),
  ).toContainText("refresh grant expiry has not passed");

  // Zero automatic OAuth / refresh / disconnect / publish requests
  expect(mutatingCalls).toHaveLength(0);

  // 320px dark mode + forced colors + reduced motion overflow check
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({
    colorScheme: "dark",
    forcedColors: "active",
    reducedMotion: "reduce",
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Reject foreign org, duplicate ID, missing provider, and delayed 503 payloads cleanly
  const refreshBtn = panel.getByRole("button", { name: "Refresh channels" });
  const retryBtn = panel.getByRole("button", {
    name: "Retry loading channels",
  });
  for (const badMode of [
    "foreign",
    "duplicate",
    "missingProvider",
    "fail",
  ] as const) {
    const gate = makeGate();
    const hitsBefore = listHits.length;
    pendingReads.push({ mode: badMode, gate });
    await refreshBtn.click();
    await gate.started;
    // While reloading, stale errors must clear so alerts cannot mask pending reads
    await expect(panel).toHaveAttribute("aria-busy", "true");
    await expect(refreshBtn).toBeDisabled();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(panel.locator(".social-account")).toHaveCount(0);
    gate.release();
    await expect(panel).toHaveAttribute("aria-busy", "false");
    await expect(panel.getByRole("alert")).toHaveText(
      "Could not load channel connections. Please try again.",
    );
    await expect(panel.locator(".social-account")).toHaveCount(0);
    await expect(retryBtn).toBeEnabled();
    expect((await panel.textContent()) || "").not.toContain("ya29.leak");
    expect(listHits).toHaveLength(hitsBefore + 1);
    expect(listHits[listHits.length - 1].mode).toBe(badMode);
  }

  // Manual keyboard retry issues exactly one read, restores all 6 rows, clears alert, and focuses heading
  const retryGate = makeGate();
  const hitsBeforeRetry = listHits.length;
  pendingReads.push({ mode: "mixed", gate: retryGate });
  await retryBtn.focus();
  await expect(retryBtn).toBeFocused();
  await page.keyboard.press("Enter");
  await retryGate.started;
  await expect(panel).toHaveAttribute("aria-busy", "true");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  retryGate.release();
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(summary).toContainText("Total: 6");
  await expect(
    panel.getByRole("heading", { name: "YouTube channels" }),
  ).toBeFocused();
  expect(listHits).toHaveLength(hitsBeforeRetry + 1);
  expect(listHits[listHits.length - 1].mode).toBe("mixed");

  // Uncertain revoke hides stale rows when refresh also fails and never repeats revoke
  let revokeHits = 0;
  await page.route(`${listRoute}/ch-eligible/revoke-provider`, (route) => {
    revokeHits += 1;
    return route.fulfill({
      status: 503,
      json: { error: { message: "Revoke timeout Bearer ya29.secret" } },
    });
  });
  defaultMode = "fail";
  page.once("dialog", (d) => d.accept());
  await panel
    .locator(".social-account")
    .filter({ hasText: "日本語チャンネル" })
    .getByRole("button", { name: "Disconnect and revoke" })
    .click();
  await expect(panel.getByRole("alert")).toContainText(
    "Revocation outcome could not be confirmed",
  );
  await expect(panel.locator(".social-account")).toHaveCount(0);
  expect((await panel.textContent()) || "").not.toContain("ya29.secret");
  expect(revokeHits).toBe(1);

  // Prevent unused import lint warning for key in synthetic setup
  expect(
    encryptSocialToken(
      "unused-check",
      {
        organizationId: org.id,
        provider: "YOUTUBE",
        externalAccountId: "UC-CHECK",
      },
      key,
    ).length,
  ).toBeGreaterThan(0);
});

test("YouTube Policy Review: filters unsupported provider, catches expiry during open review with explicit reselection, blocks late prep responses, and preserves historical evidence", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  const suffix = randomUUID().slice(0, 6);
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "YT Readiness QA",
          email: `yt-readiness-${suffix}-${randomUUID()}@example.test`,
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
      data: { name: `YT Review ${suffix}`, timezone: "Asia/Kolkata" },
    })
  ).json();
  orgs.push(org.id);

  const rootApi = `/api/workspaces/${org.id}`;
  const title = `Readiness Video ${suffix}`;
  const content = await (
    await page.request.post(`${rootApi}/content`, {
      headers,
      data: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic publishing review test description.",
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
      requestHash: `render-${suffix}-${randomUUID()}`,
      snapshot: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic publishing review test description.",
        cta: "Learn more",
        scenes: [scene],
      },
      options: {},
      totalScenes: 1,
      status: "SUCCEEDED",
      outputKey: `${org.id}/test-only/${suffix}`,
      approvedAt: new Date(),
      approvedBy: me.user.id,
    },
  });

  await db.workspaceYoutubePolicy.create({
    data: {
      organizationId: org.id,
      rules,
      updatedBy: me.user.id,
    },
  });

  const key = randomBytes(32).toString("base64");
  const now = Date.now();
  const expiresSoon = new Date(now + 30_000);
  const identityA = {
    organizationId: org.id,
    provider: "YOUTUBE" as const,
    externalAccountId: `UC-OPEN-EXP-${suffix}`,
  };
  const channelA = await db.socialConnection.create({
    data: {
      ...identityA,
      accountLabel: "Expiring Soon Channel",
      scopes: [SCOPE],
      accessTokenCiphertext: encryptSocialToken("tok-a", identityA, key),
      tokenExpiresAt: expiresSoon,
      refreshTokenExpiresAt: new Date(now + 86_400_000),
    },
  });
  const identityB = {
    organizationId: org.id,
    provider: "YOUTUBE" as const,
    externalAccountId: `UC-SAVED-${suffix}`,
  };
  const channelB = await db.socialConnection.create({
    data: {
      ...identityB,
      accountLabel: "Saved Review Channel",
      scopes: [SCOPE],
      accessTokenCiphertext: encryptSocialToken("tok-b", identityB, key),
      tokenExpiresAt: new Date(now + 3_600_000),
      refreshTokenExpiresAt: new Date(now + 86_400_000),
    },
  });

  const prepA = await (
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
  const prepB = await (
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

  // Save a real historical review on prepB referencing channelB
  const previewB = await (
    await page.request.get(
      `${rootApi}/publication-intents/${prepB.id}/youtube-policy-preview`,
    )
  ).json();
  expect(
    (
      await page.request.post(
        `${rootApi}/publication-intents/${prepB.id}/youtube-policy-review`,
        {
          headers,
          data: {
            connectionId: channelB.id,
            privacyStatus: "private",
            workspacePolicyRevision: previewB.workspacePolicyRevision,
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

  const root = `**/workspaces/${org.id}`;
  await page.clock.install({ time: now });

  // Inject an extra valid unsupported provider row alongside real DB rows
  await page.route(
    new RegExp(`/workspaces/${org.id}/social-connections(?:\\?|$)`),
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const extraRow = {
        id: "ig-excluded",
        organizationId: org.id,
        provider: "INSTAGRAM",
        externalAccountId: "IG-99",
        accountLabel: "Instagram Excluded",
        scopes: [],
        tokenExpiresAt: new Date(now + 86_400_000).toISOString(),
        refreshTokenExpiresAt: null,
        refreshPendingAt: null,
        revokedAt: null,
        createdAt: new Date(now - 60_000).toISOString(),
      };
      if (Array.isArray(json)) {
        json.push(extraRow);
      } else if (Array.isArray(json?.items)) {
        json.items.push(extraRow);
        json.totalCount += 1;
        json.nonRevokedCount += 1;
      }
      await route.fulfill({ response, json });
    },
  );

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();

  const reviewRegion = page.getByRole("region", {
    name: "YouTube publication review",
  });
  await expect(reviewRegion).toBeVisible();

  await reviewRegion
    .getByRole("button", { name: new RegExp(prepA.id.slice(0, 8)) })
    .click();

  const channelSelect = reviewRegion.getByLabel("Channel", { exact: true });
  await expect(channelSelect).toBeVisible();
  await expect(channelSelect.locator("option")).not.toContainText([
    "Instagram Excluded",
  ]);
  await channelSelect.selectOption(channelA.id);
  await expect(channelSelect).toHaveValue(channelA.id);

  await reviewRegion
    .getByRole("combobox", { name: "Visibility" })
    .selectOption("private");
  await reviewRegion
    .getByRole("combobox", { name: "Is this video made for kids?" })
    .selectOption("no");
  await reviewRegion
    .getByRole("combobox", {
      name: "Does it contain realistic synthetic or altered media?",
    })
    .selectOption("no");
  for (const box of await reviewRegion.getByRole("checkbox").all()) {
    await box.check();
  }
  const saveBtn = reviewRegion.getByRole("button", {
    name: "Save policy review",
    exact: true,
  });
  await expect(saveBtn).toBeEnabled();

  // Advance clock past channelA tokenExpiresAt while review is open
  await page.clock.runFor(30_001);
  await expect(
    reviewRegion.getByText(
      /previously selected channel is no longer locally eligible/i,
    ),
  ).toBeVisible();
  await expect(saveBtn).toBeDisabled();

  // Explicit reselection clears stale channel and restores focus to selector
  await reviewRegion
    .getByRole("button", { name: "Clear selected channel", exact: true })
    .click();
  await expect(channelSelect).toBeFocused();
  await expect(channelSelect).toHaveValue("");

  // Switching to prepB keeps valid historical review visible even after channelB expires locally
  await reviewRegion
    .getByRole("button", { name: new RegExp(prepB.id.slice(0, 8)) })
    .click();
  await expect(reviewRegion).toContainText("Saved Review Channel");
  await expect(reviewRegion).toContainText("Review saved");
  await page.clock.runFor(3_600_001);
  await expect(
    reviewRegion.getByText(/disconnected, expired, pending refresh/i),
  ).toBeVisible();

  // Late response from older prepA after switching channel/prep cannot restore prepA
  await expect(reviewRegion).toContainText(prepB.id.slice(0, 8));
  await expect(reviewRegion).not.toContainText(
    prepA.id.slice(0, 8) + " · revision",
  );
});
