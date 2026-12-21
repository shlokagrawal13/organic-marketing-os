import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function signInSession(page: Page, cookieHeader: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookieHeader.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

async function openWorkspaceSearch(page: Page) {
  const desktopNav = page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace search", exact: true });
  await desktopNav.click();
  await expect(
    page.getByRole("heading", { name: "Workspace search", exact: true }),
  ).toBeVisible();
}

async function measureContrastFailures(page: Page, selectors: string[]) {
  return page.evaluate((targetSelectors) => {
    function parseRgba(value: string): [number, number, number, number] | null {
      const match = value
        .trim()
        .match(
          /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
        );
      if (!match) return null;
      return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 1 : Number(match[4]),
      ];
    }
    function composite(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ): [number, number, number, number] {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    }
    function luminance([r, g, b]: [number, number, number, number]) {
      const ch = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    }
    function effectiveBackground(
      el: Element,
    ): [number, number, number, number] {
      const layers: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) layers.unshift(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of layers) {
        out = composite(layer, out);
      }
      return out;
    }

    const failures: Array<{ selector: string; ratio: number; text: string }> =
      [];
    for (const sel of targetSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        const l1 = luminance(fg[3] < 1 ? composite(fg, bg) : fg);
        const l2 = luminance(bg);
        const ratio = Number(
          ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
        );
        const fontSize = Number.parseFloat(style.fontSize);
        const weight = Number.parseInt(style.fontWeight, 10) || 400;
        const large = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
        const threshold = large ? 3 : 4.5;
        if (ratio < threshold) {
          failures.push({
            selector: sel,
            ratio,
            text: (el.textContent || "").trim().slice(0, 60),
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("same-name campaign search analytics shows exact recorded counts without live-reach fabrication, preserves primary open, skips unrelated searches, and meets accessibility/320px/contrast checks", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Campaign Search Analytics Org" },
  });
  const foreignOrg = await db.organization.create({
    data: { name: "Foreign Campaign Search Org" },
  });
  orgs.push(org.id, foreignOrg.id);

  const owner = await actor(org.id, "OWNER");
  const foreignOwner = await actor(foreignOrg.id, "OWNER");
  users.push(owner.id, foreignOwner.id);

  // Two campaigns with the EXACT SAME NAME + distinct goals & metrics
  const campAlpha = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Same Name Spring Launch",
      goal: "Goal Alpha Primary",
      audience: "SaaS Operators",
      createdAt: new Date("2026-12-01T10:00:00.000Z"),
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Same Name Spring Launch",
      goal: "Goal Beta Empty",
      audience: "Founders",
      createdAt: new Date("2026-12-02T10:00:00.000Z"),
    },
  });
  const unrelatedContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "UnrelatedDraftNeedle Piece",
      body: "Draft body copy",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: owner.id,
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "Second Piece Alpha",
      body: "Review body",
      platform: "LinkedIn",
      format: "Text",
      status: "DRAFT",
      createdBy: owner.id,
    },
  });

  // Foreign content & cross-org attempt linked to owned intent must be ignored cleanly
  const ownedConn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-search-camp",
      accountLabel: "Search Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "tok-search-secret",
    },
  });
  const validIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: unrelatedContent.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { title: "Valid Intent Snapshot" },
      requestKey: randomUUID(),
      requestHash: "hs1",
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: validIntent.id,
      connectionId: ownedConn.id,
      contentId: unrelatedContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "ahs1",
      status: "CONFIRMED",
    },
  });
  const foreignConn = await db.socialConnection.create({
    data: {
      organizationId: foreignOrg.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-foreign-camp",
      accountLabel: "Foreign Channel",
      scopes: ["upload"],
      accessTokenCiphertext: "tok-foreign-secret",
    },
  });
  const foreignContentOnAlpha = await db.contentItem.create({
    data: {
      organizationId: foreignOrg.id,
      campaignId: campAlpha.id,
      title: "Foreign Leak Item",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      createdBy: foreignOwner.id,
    },
  });
  await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: foreignContentOnAlpha.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { title: "Cross-org content intent" },
      requestKey: randomUUID(),
      requestHash: "hs2",
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  const badAttemptIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: unrelatedContent.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      snapshot: { title: "Mismatched Attempt" },
      requestKey: randomUUID(),
      requestHash: "hs3",
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: foreignOrg.id,
      intentId: badAttemptIntent.id,
      connectionId: foreignConn.id,
      contentId: unrelatedContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "ahs3",
      status: "CONFIRMED",
    },
  });

  const analyticsRequests: string[] = [];
  const capabilityRequests: string[] = [];
  const mutatingRequests: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (url.includes("/analytics/")) {
      analyticsRequests.push(`${req.method()} ${url}`);
    }
    if (url.includes("/search/capabilities")) {
      capabilityRequests.push(`${req.method()} ${url}`);
    }
    if (
      req.method() !== "GET" &&
      (url.includes("/search") || url.includes("/analytics"))
    ) {
      mutatingRequests.push(`${req.method()} ${url}`);
    }
  });

  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openWorkspaceSearch(page);

  // Unrelated content search must trigger ZERO /analytics and ZERO /search/capabilities requests
  await page.getByLabel("Search this workspace").fill("UnrelatedDraftNeedle");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 results shown" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View analytics" }),
  ).toHaveCount(0);
  expect(analyticsRequests).toEqual([]);
  expect(capabilityRequests).toEqual([]);

  // Same-name campaign search -> View analytics NOT loaded until explicit click
  await page
    .getByLabel("Search this workspace")
    .fill("Same Name Spring Launch");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 results shown" }),
  ).toBeVisible();
  expect(analyticsRequests).toEqual([]);
  expect(capabilityRequests.length).toBe(1);

  const rowAlpha = page
    .locator(".workspace-search-results li")
    .filter({ hasText: "Goal Alpha Primary" });
  const rowBeta = page
    .locator(".workspace-search-results li")
    .filter({ hasText: "Goal Beta Empty" });

  const viewAlphaBtn = rowAlpha.getByRole("button", {
    name: "View analytics",
    exact: true,
  });
  const viewBetaBtn = rowBeta.getByRole("button", {
    name: "View analytics",
    exact: true,
  });
  await expect(viewAlphaBtn).toBeVisible();
  await expect(viewBetaBtn).toBeVisible();

  // Open rowAlpha analytics via keyboard Enter -> moves focus cleanly to heading
  await viewAlphaBtn.focus();
  await viewAlphaBtn.press("Enter");

  const detailRegion = page.getByRole("region", {
    name: "Campaign analytics details",
  });
  const detailHeading = detailRegion.getByRole("heading", {
    name: "Campaign analytics",
    exact: true,
  });
  await expect(detailHeading).toBeVisible();
  await expect(detailHeading).toBeFocused();
  await expect(detailRegion).toContainText(campAlpha.id);
  await expect(detailRegion).toContainText("Goal Alpha Primary");
  await expect(detailRegion).toContainText(/Content items\s*2/);
  await expect(detailRegion).toContainText("1 draft · 0 review · 1 approved");
  await expect(detailRegion).toContainText(/Approval rate\s*50%/);
  await expect(detailRegion).toContainText(/Publication preparations\s*2/);
  await expect(detailRegion).toContainText(/Confirmed publications\s*1/);
  await expect(detailRegion).toContainText(
    "Live social reach, clicks, impressions, and revenue remain unavailable",
  );
  await expect(detailRegion).not.toContainText("Foreign Leak Item");

  // Exactly 1 campaign analytics lookup with exact campaignId & take=1 (no scanning!)
  expect(analyticsRequests.length).toBe(1);
  expect(analyticsRequests[0]).toContain(
    `/analytics/campaigns?campaignId=${campAlpha.id}&take=1`,
  );

  // Light/Dark WCAG contrast + 200% zoom + 320px narrow reflow + forced-colors
  const contrastSelectors = [
    ".workspace-search-panel h1",
    ".workspace-search-panel h2",
    ".workspace-search-panel p",
    ".workspace-search-panel dt",
    ".workspace-search-panel dd",
    ".workspace-search-panel dd span",
    ".workspace-search-panel .button",
    ".workspace-search-panel .text-button",
  ];
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);

  await page
    .getByRole("button", { name: "Switch to dark mode", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
  await page
    .getByRole("button", { name: "Switch to light mode", exact: true })
    .click();

  await page.setViewportSize({ width: 640, height: 400 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    )
    .toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 320, height: 760 });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    )
    .toBeLessThanOrEqual(1);

  await page.emulateMedia({ forcedColors: "active" });
  await expect(detailHeading).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Escape closes detail cleanly and restores focus to rowAlpha's exact View analytics button
  await detailHeading.press("Escape");
  await expect(detailRegion).toHaveCount(0);
  await expect(viewAlphaBtn).toBeFocused();

  // Open empty twin campaign via View analytics -> shows honest 0 / Unavailable states & Back restores exact button focus
  await viewBetaBtn.click();
  await expect(detailRegion).toContainText(campBeta.id);
  await expect(detailRegion).toContainText("Goal Beta Empty");
  await expect(detailRegion).toContainText("0 recorded content items");
  await expect(detailRegion).toContainText("Unavailable");
  await expect(detailRegion).toContainText(
    "No active non-archived content items recorded",
  );
  await detailRegion
    .getByRole("button", { name: "Back to search results", exact: true })
    .click();
  await expect(detailRegion).toHaveCount(0);
  await expect(viewBetaBtn).toBeFocused();

  // Existing primary action opens campaign editor cleanly
  await rowAlpha
    .getByRole("button", { name: "Same Name Spring Launch", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Same Name Spring Launch", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Show all campaigns" }),
  ).toBeVisible();
  expect(mutatingRequests).toEqual([]);
});

test("older campaign on page 2 loads analytics cleanly, while CLIENT role hides View analytics and live downgrade clears data", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Search Role & Paging Org" },
  });
  orgs.push(org.id);

  const owner = await actor(org.id, "OWNER");
  const clientUser = await actor(org.id, "CLIENT");
  users.push(owner.id, clientUser.id);

  const olderCamp = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "PageHorizon Vintage Campaign",
      goal: "Vintage Page Two Goal",
      audience: "Analysts",
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
    },
  });
  await db.contentItem.createMany({
    data: Array.from({ length: 21 }, (_, idx) => ({
      organizationId: org.id,
      createdBy: owner.id,
      title: `PageHorizon Article ${idx}`,
      body: "Workspace search item",
      platform: "LinkedIn",
      format: "Text",
      createdAt: new Date(Date.UTC(2026, 1, 1 + idx)),
    })),
  });

  // 1. CLIENT caller never sees View analytics and fires ZERO 403 analytics requests
  const clientAnalyticsCalls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/analytics/")) {
      clientAnalyticsCalls.push(req.url());
    }
  });

  await signInSession(page, clientUser.headers.cookie);
  await page.goto("/");
  await openWorkspaceSearch(page);
  await page.getByLabel("Search this workspace").fill("PageHorizon");
  await page.getByLabel("Search type").selectOption("campaign");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "1 results shown" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "PageHorizon Vintage Campaign",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View analytics" }),
  ).toHaveCount(0);
  expect(clientAnalyticsCalls).toEqual([]);

  // 2. OWNER loads page 1 (20 articles -> zero capability calls / buttons), then page 2 -> finds older campaign -> direct analytics lookup
  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openWorkspaceSearch(page);

  let capCallsBeforeMore = 0;
  const pageCapListener = (req: import("@playwright/test").Request) => {
    if (req.url().includes("/search/capabilities")) capCallsBeforeMore += 1;
  };
  page.on("request", pageCapListener);

  const searchInput = page.getByLabel("Search this workspace");
  await searchInput.fill("PageHorizon");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "20 results shown" }),
  ).toBeVisible();
  expect(capCallsBeforeMore).toBe(0);
  await expect(
    page.getByRole("button", { name: "View analytics" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Load more results" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "22 results shown" }),
  ).toBeVisible();
  page.off("request", pageCapListener);
  expect(capCallsBeforeMore).toBe(1);

  const olderViewBtn = page.getByRole("button", {
    name: "View analytics",
    exact: true,
  });
  await expect(olderViewBtn).toHaveCount(1);
  await olderViewBtn.click();

  const detail = page.getByRole("region", {
    name: "Campaign analytics details",
  });
  await expect(detail).toContainText(olderCamp.id);
  await expect(detail).toContainText("Vintage Page Two Goal");
  await detail
    .getByRole("button", { name: "Back to search results", exact: true })
    .click();

  // 3. Live role downgrade OWNER -> CLIENT rejects analytics read with 403, clears action button & analytics, and focuses search input
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "CLIENT" },
  });
  await olderViewBtn.click();
  await expect(
    page.locator(".workspace-search-panel [role=alert]"),
  ).toContainText("role does not allow viewing campaign analytics");
  await expect(detail).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "View analytics" }),
  ).toHaveCount(0);
  await expect(searchInput).toBeFocused();
});

test("ignores out-of-order delayed replies on target switch, close, workspace/query change, handles retry, rejects malformed JSON, and clears on membership revocation", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Race Analytics Org A" },
  });
  const orgB = await db.organization.create({
    data: { name: "Race Analytics Org B" },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  users.push(owner.id);
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "ANALYST" },
  });

  const campOne = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: "RaceHorizon Camp One",
      goal: "Race Goal One",
      audience: "Audience One",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  });
  const campTwo = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: "RaceHorizon Camp Two",
      goal: "Race Goal Two",
      audience: "Audience Two",
      createdAt: new Date("2026-12-02T00:00:00.000Z"),
    },
  });

  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await page.getByLabel("Active workspace").selectOption(orgA.id);
  await openWorkspaceSearch(page);

  const searchInput = page.getByLabel("Search this workspace");
  await searchInput.fill("RaceHorizon");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "2 results shown" }),
  ).toBeVisible();

  const btnOne = page
    .locator(".workspace-search-results li")
    .filter({ hasText: "RaceHorizon Camp One" })
    .getByRole("button", { name: "View analytics", exact: true });
  const btnTwo = page
    .locator(".workspace-search-results li")
    .filter({ hasText: "RaceHorizon Camp Two" })
    .getByRole("button", { name: "View analytics", exact: true });

  // 1. Out-of-order reply across rapid Camp One -> Back -> Camp Two
  let releaseOne!: () => void;
  let startedOne!: () => void;
  let finishedOne!: () => void;
  const heldOne = new Promise<void>((r) => {
    releaseOne = r;
  });
  const reqOneStarted = new Promise<void>((r) => {
    startedOne = r;
  });
  const reqOneDone = new Promise<void>((r) => {
    finishedOne = r;
  });
  const routePattern = `**/api/workspaces/${orgA.id}/analytics/campaigns?*`;
  await page.route(routePattern, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("campaignId") === campOne.id) {
      const response = await route.fetch();
      startedOne();
      await heldOne;
      await route.fulfill({ response });
      finishedOne();
      return;
    }
    await route.continue();
  });

  const detail = page.getByRole("region", {
    name: "Campaign analytics details",
  });
  try {
    await btnOne.click();
    await reqOneStarted;
    await page
      .getByRole("button", { name: "Back to search results", exact: true })
      .click();
    await btnTwo.click();
    await expect(detail).toContainText("Race Goal Two");
    releaseOne();
    await reqOneDone;
    await expect(detail).toContainText("Race Goal Two");
    await expect(detail).not.toContainText("Race Goal One");
  } finally {
    releaseOne();
    await page.unroute(routePattern);
  }

  // Query input change clears analytics/results immediately
  await detail
    .getByRole("button", { name: "Back to search results", exact: true })
    .click();
  await searchInput.fill("OtherQuery");
  await expect(
    page.getByRole("button", { name: "View analytics" }),
  ).toHaveCount(0);
  await searchInput.fill("RaceHorizon");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(btnOne).toBeVisible();

  // 2. Retry after 503 + Malformed responses rejected + Empty missing/foreign response handled honestly
  let callIndex = 0;
  await page.route(routePattern, async (route) => {
    callIndex += 1;
    if (callIndex === 1) {
      return route.fulfill({ status: 503, json: {} });
    }
    const baseValid = {
      readOnly: true,
      externalAnalyticsAvailable: false,
      window: { startDate: null, endDate: null },
      totalCount: 1,
      take: 1,
      nextCursor: null,
      items: [
        {
          id: campOne.id,
          name: campOne.name,
          goal: "Should Never Display Secret",
          audience: campOne.audience,
          startsAt: null,
          endsAt: null,
          createdAt: campOne.createdAt.toISOString(),
          contentTotal: 0,
          statusCounts: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
          approvalRatePercent: null,
          publicationIntentCount: 0,
          confirmedPublicationCount: 0,
        },
      ],
    };
    if (callIndex === 2) {
      return route.fulfill({
        json: {
          ...baseValid,
          items: [{ ...baseValid.items[0], id: randomUUID() }],
        },
      });
    }
    if (callIndex === 3) {
      return route.fulfill({
        json: {
          ...baseValid,
          items: [{ ...baseValid.items[0], hook: "Leaked!" }],
        },
      });
    }
    if (callIndex === 4) {
      return route.fulfill({
        json: {
          readOnly: true,
          externalAnalyticsAvailable: false,
          window: { startDate: null, endDate: null },
          totalCount: 0,
          take: 1,
          nextCursor: null,
          items: [],
        },
      });
    }
    return route.continue();
  });

  await btnOne.click();
  await expect(detail).toContainText("Could not load campaign analytics");
  const retryBtn = detail.getByRole("button", { name: "Retry analytics" });

  await retryBtn.click();
  await expect(detail).toContainText("Could not verify analytics");
  await expect(detail).not.toContainText("Should Never Display Secret");

  await retryBtn.click();
  await expect(detail).toContainText("Could not verify analytics");
  await expect(detail).not.toContainText("Should Never Display Secret");

  await retryBtn.click();
  await expect(detail).toContainText("No recorded analytics found");

  await retryBtn.click();
  await expect(detail).toContainText("Race Goal One");
  await page.unroute(routePattern);

  // Refresh removes stale private counts immediately and cannot overlap a retry.
  let releaseRefresh!: () => void;
  const pendingRefresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  await page.route(
    routePattern,
    async (route) => {
      await pendingRefresh;
      await route.fulfill({
        status: 503,
        json: { error: { message: "Private refresh error" } },
      });
    },
    { times: 1 },
  );
  const refresh = detail.getByRole("button", {
    name: "Refresh analytics",
    exact: true,
  });
  const started = page.waitForRequest(routePattern);
  await refresh.press("Enter");
  await started;
  try {
    await expect(detail).toHaveAttribute("aria-busy", "true");
    await expect(detail).not.toContainText("Race Goal One");
    await expect(refresh).toHaveCount(0);
    await expect(retryBtn).toHaveCount(0);
    await expect(
      detail.getByRole("heading", { name: "Campaign analytics", exact: true }),
    ).toBeFocused();
  } finally {
    releaseRefresh();
  }
  await expect(detail.getByRole("alert")).toHaveText(
    "Could not load campaign analytics. Try again.",
  );
  await expect(detail).not.toContainText("Private refresh error");
  await retryBtn.click();
  await expect(detail).toContainText("Race Goal One");

  // 3. Delayed detail across workspace switch does not leak back
  let releaseDelayed!: () => void;
  let delayedStarted!: () => void;
  const heldSwitch = new Promise<void>((r) => {
    releaseDelayed = r;
  });
  const waitSwitchReq = new Promise<void>((r) => {
    delayedStarted = r;
  });
  await detail
    .getByRole("button", { name: "Back to search results", exact: true })
    .click();
  await page.route(routePattern, async (route) => {
    const response = await route.fetch();
    delayedStarted();
    await heldSwitch;
    await route.fulfill({ response });
  });
  try {
    await btnOne.click();
    await waitSwitchReq;
    await page.getByLabel("Active workspace").selectOption(orgB.id);
    await openWorkspaceSearch(page);
    releaseDelayed();
    await expect(detail).toHaveCount(0);
    await expect(page.getByText("Race Goal One")).toHaveCount(0);
  } finally {
    releaseDelayed();
    await page.unroute(routePattern);
  }

  // 4. Membership revocation clears analytics & cached search results
  await page.getByLabel("Active workspace").selectOption(orgA.id);
  await openWorkspaceSearch(page);
  await searchInput.fill("RaceHorizon");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await expect(btnOne).toBeVisible();
  await db.membership.deleteMany({
    where: { userId: owner.id, organizationId: orgA.id },
  });
  await btnOne.click();
  await expect(
    page.locator(".workspace-search-panel [role=alert]"),
  ).toContainText("no longer available");
  await expect(detail).toHaveCount(0);
  await expect(page.locator(".workspace-search-results li")).toHaveCount(0);
  await expect(searchInput).toBeFocused();
});
