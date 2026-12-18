import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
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

async function openAndSearchPublications(page: Page, term: string) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace search", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Workspace search", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Search this workspace").fill(term);
  await page.getByLabel("Search type").selectOption("publication");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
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
      for (const layer of layers) out = composite(layer, out);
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
        if (ratio < (large ? 3 : 4.5)) {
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

test("authorized viewer inspects historical YouTube schedule and unknown attempt without writes or secret leaks, with Escape/focus/contrast/320px coverage", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Pub Status Browser Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Current Moved Draft v2",
      body: "Updated script body",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      revision: 2,
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "YouTube",
      status: "INVALIDATED",
      requestKey: randomUUID(),
      requestHash: "ui-secret-intent-hash",
      snapshot: { title: "Historical Solstice YouTube" },
    },
  });
  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-ui-secret-channel",
      accountLabel: "UI Secret Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "ui-secret-token",
    },
  });
  const attempt = await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: conn.id,
      contentId: content.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "ui-secret-attempt-hash",
      status: "UNKNOWN",
      providerPostId: "yt-ui-secret-post-id",
      outcomeCode: "UI_SECRET_OUTCOME",
      uploadSessionCiphertext: "ui-secret-session-cipher",
      startedAt: new Date("2026-12-11T08:00:00.000Z"),
    },
  });
  const schedule = await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-11T07:55:00.000Z"),
      status: "NEEDS_REVIEW",
      claimedAt: new Date("2026-12-11T07:56:00.000Z"),
      outcomeCode: "UI_SECRET_SCHEDULE_OUTCOME",
      attemptId: attempt.id,
    },
  });

  let statusCalls = 0;
  const mutatingCalls: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (url.includes("/youtube-status")) statusCalls += 1;
    if (
      req.method() !== "GET" &&
      (url.includes("/publication-intents") ||
        url.includes("/social-connections"))
    ) {
      mutatingCalls.push(`${req.method()} ${url}`);
    }
  });

  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openAndSearchPublications(page, "Solstice");
  const resultBtn = page.getByRole("button", {
    name: "Historical Solstice YouTube",
    exact: true,
  });
  await resultBtn.focus();
  await page.keyboard.press("Enter");

  const detail = page.getByRole("region", {
    name: "Publication preparation details",
  });
  await expect(detail).toContainText(
    "not evidence of a successful external post",
  );
  await expect(
    detail.getByRole("button", { name: "Open current content", exact: true }),
  ).toBeVisible();
  expect(statusCalls).toBe(0);

  const toggleBtn = detail.getByRole("button", {
    name: "View publishing status",
    exact: true,
  });
  await toggleBtn.click();
  expect(statusCalls).toBe(1);

  const statusHeading = page.getByRole("heading", {
    name: "YouTube publishing status",
    exact: true,
  });
  await expect(statusHeading).toBeVisible();
  await expect(statusHeading).toBeFocused();

  const statusSection = page.getByRole("region", {
    name: "YouTube publishing status",
  });
  await expect(statusSection).toContainText("moved past saved revision 1");
  await expect(statusSection).toContainText(
    "Live YouTube status is not checked here",
  );

  const scheduleCard = statusSection.getByRole("article", {
    name: "Scheduled upload status",
  });
  await expect(scheduleCard).toContainText("NEEDS_REVIEW");
  await expect(scheduleCard).toContainText("Needs review (uncertain)");
  await expect(scheduleCard).toContainText(schedule.id);

  const attemptCard = statusSection.getByRole("article", {
    name: "Upload attempt status",
  });
  await expect(attemptCard).toContainText("UNKNOWN");
  await expect(attemptCard).toContainText(
    "Do not start another upload attempt without separate review.",
  );
  await expect(attemptCard).toContainText(attempt.id);

  const visibleText = await statusSection.innerText();
  for (const secret of [
    "yt-ui-secret-post-id",
    "UI_SECRET_OUTCOME",
    "UI_SECRET_SCHEDULE_OUTCOME",
    "ui-secret-session-cipher",
    "ui-secret-intent-hash",
    "ui-secret-attempt-hash",
    "ui-secret-token",
    "ext-ui-secret-channel",
    "UI Secret Channel",
  ]) {
    expect(visibleText.includes(secret)).toBe(false);
  }

  // Contrast check in light and dark themes
  const contrastSelectors = [
    '[aria-label="YouTube publishing status"] h3',
    '[aria-label="YouTube publishing status"] h4',
    '[aria-label="YouTube publishing status"] p',
    '[aria-label="YouTube publishing status"] span',
    '[aria-label="YouTube publishing status"] dt',
    '[aria-label="YouTube publishing status"] dd',
  ];
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
  await page.emulateMedia({ colorScheme: "light" });

  // 200% zoom (640px) and 320px narrow reflow + forced-colors
  await page.setViewportSize({ width: 640, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(statusSection).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // Escape closes status first and restores focus to View publishing status button
  await page.keyboard.press("Escape");
  await expect(statusSection).toBeHidden();
  await expect(
    detail.getByRole("button", { name: "View publishing status", exact: true }),
  ).toBeFocused();

  // Reopen and close via Hide publishing status button -> focus returns to View publishing status
  await detail
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(statusSection).toBeVisible();
  await statusSection
    .getByRole("button", { name: "Hide publishing status", exact: true })
    .click();
  await expect(statusSection).toBeHidden();
  await expect(
    detail.getByRole("button", { name: "View publishing status", exact: true }),
  ).toBeFocused();

  // Second Escape (status closed) goes back to search results & focuses originating preparation button
  await page.keyboard.press("Escape");
  await expect(resultBtn).toBeFocused();

  // Opening current content remains intact
  await resultBtn.click();
  await detail
    .getByRole("button", { name: "Open current content", exact: true })
    .click();
  await expect(page.getByLabel("Content title", { exact: true })).toHaveValue(
    "Current Moved Draft v2",
    { timeout: 20000 },
  );

  expect(mutatingCalls).toEqual([]);
});

test("gates View publishing status by server role and platform eligibility, distinguishing NONE, UNAVAILABLE, and CONFIRMED", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Pub Status Roles Org" },
  });
  const foreignOrg = await db.organization.create({
    data: { name: "Pub Status Foreign Org" },
  });
  orgs.push(org.id, foreignOrg.id);

  const owner = await actor(org.id, "OWNER");
  const analyst = await actor(org.id, "ANALYST");
  const creator = await actor(org.id, "CREATOR");
  users.push(owner.id, analyst.id, creator.id);

  const ytContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Role Gate YouTube Video",
      body: "Video copy",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
    },
  });
  const liContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Role Gate LinkedIn Post",
      body: "Post copy",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      revision: 1,
    },
  });
  const ytNoneIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: ytContent.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "none-hash",
      snapshot: { title: "QuartzNone YouTube" },
    },
  });
  const ytMismatchIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: ytContent.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "mismatch-hash",
      snapshot: { title: "QuartzMixed YouTube" },
    },
  });
  await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: liContent.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "LinkedIn",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "li-hash",
      snapshot: { title: "QuartzLinkedIn Prep" },
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-roles-conn",
      accountLabel: "Roles Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "roles-cipher",
    },
  });
  const foreignConn = await db.socialConnection.create({
    data: {
      organizationId: foreignOrg.id,
      provider: "YOUTUBE",
      externalAccountId: "ext-roles-foreign",
      accountLabel: "Foreign Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "foreign-roles-cipher",
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: ytMismatchIntent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: new Date("2026-12-12T08:00:00.000Z"),
      status: "CONFIRMED",
      completedAt: new Date("2026-12-12T08:05:00.000Z"),
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: ytMismatchIntent.id,
      connectionId: foreignConn.id,
      contentId: ytContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "bad-conn-attempt",
      status: "REJECTED",
    },
  });

  let statusRequests = 0;
  page.on("request", (req) => {
    if (req.url().includes("/youtube-status")) statusRequests += 1;
  });

  // ANALYST and CREATOR must NOT see View publishing status or emit 403 calls
  for (const denied of [analyst, creator]) {
    await signInSession(page, denied.headers.cookie);
    await page.goto("/");
    await openAndSearchPublications(page, "QuartzNone");
    await page
      .getByRole("button", { name: "QuartzNone YouTube", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: ytNoneIntent.id ? "QuartzNone YouTube" : "",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View publishing status", exact: true }),
    ).toHaveCount(0);
  }
  expect(statusRequests).toBe(0);

  // OWNER on LinkedIn prep must NOT see View publishing status or emit calls
  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openAndSearchPublications(page, "QuartzLinkedIn");
  await page
    .getByRole("button", { name: "QuartzLinkedIn Prep", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "QuartzLinkedIn Prep", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "View publishing status", exact: true }),
  ).toHaveCount(0);
  expect(statusRequests).toBe(0);

  // OWNER sees NONE for both when unrecorded
  await page.getByRole("button", { name: "Back to search results" }).click();
  await page.getByLabel("Search this workspace").fill("QuartzNone");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await page
    .getByRole("button", { name: "QuartzNone YouTube", exact: true })
    .click();
  await page
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Scheduled upload status" }),
  ).toContainText("No scheduled upload recorded");
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("No upload attempt recorded");

  // OWNER sees CONFIRMED schedule and UNAVAILABLE withheld foreign-connection attempt
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByLabel("Search this workspace").fill("QuartzMixed");
  await page
    .getByRole("button", { name: "Search workspace", exact: true })
    .click();
  await page
    .getByRole("button", { name: "QuartzMixed YouTube", exact: true })
    .click();
  await page
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Scheduled upload status" }),
  ).toContainText("Confirmed (internal record)");
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("UNAVAILABLE");
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).not.toContainText("REJECTED");
});

test("ignores stale delayed replies across rapid switches, handles retry and malformed responses, and clears on 403/404 revocation", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Pub Status Race Org" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      createdBy: owner.id,
      title: "Race Content Video",
      body: "Race copy",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
    },
  });
  const intentA = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "race-a",
      snapshot: { title: "RaceTarget Alpha" },
    },
  });
  const intentB = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      createdBy: owner.id,
      platform: "YouTube",
      status: "PREPARED",
      requestKey: randomUUID(),
      requestHash: "race-b",
      snapshot: { title: "RaceTarget Beta" },
    },
  });

  await signInSession(page, owner.headers.cookie);
  await page.goto("/");
  await openAndSearchPublications(page, "RaceTarget");

  // Delay A's status response until AFTER B is opened
  let releaseA!: () => void;
  const aHeld = new Promise<void>((res) => {
    releaseA = res;
  });
  await page.route(
    `**/publication-intents/${intentA.id}/youtube-status`,
    async (route) => {
      await aHeld;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          intentId: intentA.id,
          organizationId: org.id,
          contentId: content.id,
          contentRevision: 1,
          platform: "YouTube",
          intentStatus: "PREPARED",
          historicalContentChanged: false,
          schedule: { state: "NONE", record: null },
          attempt: {
            state: "RECORDED",
            record: {
              id: randomUUID(),
              status: "REJECTED",
              createdAt: "2026-12-10T10:00:00.000Z",
              startedAt: null,
              completedAt: "2026-12-10T10:01:00.000Z",
            },
          },
        }),
      });
    },
  );

  await page
    .getByRole("button", { name: "RaceTarget Alpha", exact: true })
    .click();
  await page
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Loading YouTube publishing status…" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back to search results" }).click();
  await page
    .getByRole("button", { name: "RaceTarget Beta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("No upload attempt recorded");

  releaseA();
  await page.waitForTimeout(300);
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("No upload attempt recorded");
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).not.toContainText("REJECTED");
  await page.unroute(`**/publication-intents/${intentA.id}/youtube-status`);

  // Transient 503 followed by safe read retry
  let failOnce = true;
  await page.route(
    `**/publication-intents/${intentB.id}/youtube-status`,
    async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: "{}",
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          intentId: intentB.id,
          organizationId: org.id,
          contentId: content.id,
          contentRevision: 1,
          platform: "YouTube",
          intentStatus: "PREPARED",
          historicalContentChanged: false,
          schedule: { state: "NONE", record: null },
          attempt: { state: "NONE", record: null },
          providerPostId: "must-reject-malformed",
        }),
      });
    },
  );

  await page
    .getByRole("button", { name: "Refresh publishing status", exact: true })
    .click();
  const alert = page.locator('.workspace-search-panel [role="alert"]');
  await expect(alert).toContainText(
    "Could not load YouTube publishing status. Try again.",
  );
  await page
    .getByRole("button", { name: "Retry publishing status", exact: true })
    .click();
  await expect(alert).toContainText(
    "Could not verify YouTube publishing status for this preparation.",
  );
  await expect(
    page.getByRole("region", { name: "YouTube publishing status" }),
  ).not.toContainText("must-reject-malformed");
  await page.unroute(`**/publication-intents/${intentB.id}/youtube-status`);

  // Valid retry works cleanly
  await page
    .getByRole("button", { name: "Retry publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("No upload attempt recorded");

  // Live role downgrade -> 403 clears details & hides toggle button
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "ANALYST" },
  });
  await page
    .getByRole("button", { name: "Refresh publishing status", exact: true })
    .click();
  await expect(alert).toContainText(
    "Your workspace role does not allow viewing YouTube publishing status.",
  );
  await expect(
    page.getByRole("region", { name: "YouTube publishing status" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "View publishing status", exact: true }),
  ).toHaveCount(0);

  // Restore role, reopen status, revoke membership -> 404 clears results and focuses search input
  await db.membership.update({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
    data: { role: "OWNER" },
  });
  await page.getByRole("button", { name: "Back to search results" }).click();
  await page
    .getByRole("button", { name: "RaceTarget Beta", exact: true })
    .click();
  await page
    .getByRole("button", { name: "View publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("article", { name: "Upload attempt status" }),
  ).toContainText("No upload attempt recorded");

  await db.membership.delete({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: org.id },
    },
  });
  await page
    .getByRole("button", { name: "Refresh publishing status", exact: true })
    .click();
  await expect(alert).toContainText("This preparation is no longer available");
  await expect(page.getByLabel("Search this workspace")).toBeFocused();
});
