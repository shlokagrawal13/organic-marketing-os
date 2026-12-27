import { expect, test, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { claimPolicyForContent } from "../../apps/api/src/claim-reviews";
import { actor, db, draft } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function setupUserSession(
  page: Page,
  orgId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT",
) {
  const user = await actor(orgId, role);
  users.push(user.id);
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: user.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return user;
}

async function openCalendarView(page: Page, mobile = false) {
  await page.goto("/");
  if (mobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Calendar", exact: true })
      .click();
  } else {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Calendar", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Your content calendar", exact: true }),
  ).toBeVisible();
}

async function auditContrastInPage(page: Page, selectors: string[]) {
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
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    function contrastRatio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const opaqueFg = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(opaqueFg);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function effectiveBackground(
      el: Element,
    ): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) chain.unshift(bg);
        cur = cur.parentElement;
      }
      let result: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of chain) {
        result = layer[3] >= 1 ? layer : composite(layer, result);
      }
      return result;
    }

    const failures: Array<{
      selector: string;
      text: string;
      ratio: number;
      fg: string;
      bg: string;
    }> = [];

    for (const selector of targetSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        const ratio = contrastRatio(fg, bg);
        if (ratio < 4.5) {
          failures.push({
            selector,
            text: (el.textContent || "").trim().slice(0, 60),
            ratio,
            fg: style.color,
            bg: `rgb(${bg[0]}, ${bg[1]}, ${bg[2]})`,
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("CONTENT-01B: calendar filters, readiness blockers, month navigation, open item, tenant isolation, contrast, reflow, and forced-colors", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const secretBodyMarker = `calendar-secret-body-${randomUUID()}`;
  const tenantSecretTitle = `Beta Secret Calendar Item ${randomUUID().slice(0, 6)}`;

  const orgA = await db.organization.create({
    data: { name: "Calendar UI Alpha Org", timezone: "UTC" },
  });
  orgs.push(orgA.id);

  const orgB = await db.organization.create({
    data: { name: "Calendar UI Beta Org", timezone: "UTC" },
  });
  orgs.push(orgB.id);

  const ownerA = await setupUserSession(page, orgA.id, "OWNER");
  const ownerB = await actor(orgB.id, "OWNER");
  users.push(ownerB.id);

  const campAlpha = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: "Calendar Campaign Alpha",
      goal: "Launch Q4",
      audience: "Operators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: "Calendar Campaign Beta",
      goal: "Video reach",
      audience: "Creators",
    },
  });
  await db.campaign.create({
    data: {
      organizationId: orgB.id,
      name: "Foreign Tenant Campaign",
      goal: "Private",
      audience: "Private",
    },
  });

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const dayFive = new Date(y, m, 5, 10, 0, 0, 0);
  const dayTwelve = new Date(y, m, 12, 14, 0, 0, 0);
  const nextMonthDay = new Date(y, m + 1, 18, 11, 0, 0, 0);

  // 1. Draft planned in current month with unreviewed numeric claim
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgA.id,
      campaignId: campAlpha.id,
      title: "Claim Draft Calendar Item",
      platform: "LinkedIn",
      format: "Text",
      hook: secretBodyMarker,
      body: "Customers cut onboarding by 50% in week one.",
      status: "DRAFT",
      revision: 1,
      plannedAt: dayFive,
      createdBy: ownerA.id,
    },
  });

  // 2. Approved item with plannedAt: null, matched via active PublicationSchedule.dueAt in current month
  const scheduledSeed = {
    title: "Publish Ready Scheduled Video",
    platform: "YouTube" as const,
    format: "Video" as const,
    hook: secretBodyMarker,
    body: "Step-by-step product walkthrough without unverified numbers.",
    cta: "Read the docs",
    scenes: [
      {
        id: "scene-1",
        purpose: "Hook",
        duration: 5,
        voiceover: "Clear educational script.",
        visual: "Diagram",
        visualFit: "contain",
        cameraMotion: "static",
        onScreenText: "Key points",
        caption: "Key points",
        captionCues: [],
        transition: "cut",
        music: "subtle",
        sfx: "none",
        cta: "Read the docs.",
        visualAssetId: null,
        audioAssetId: null,
      },
    ],
  };
  const scheduledContent = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      campaignId: campBeta.id,
      ...scheduledSeed,
      status: "APPROVED",
      revision: 1,
      plannedAt: null,
      approvedAt: new Date(y, m, 2, 9, 0, 0, 0),
      approvedBy: ownerA.id,
      createdBy: ownerA.id,
    },
  });
  const policy = claimPolicyForContent(scheduledSeed);
  if (policy.claims.length > 0) {
    await db.contentClaimReview.create({
      data: {
        organizationId: orgA.id,
        contentId: scheduledContent.id,
        contentRevision: 1,
        policyVersion: policy.policyVersion,
        claimSetFingerprint: policy.claimSetFingerprint,
        resolutions: policy.claims.map((claim) => ({
          claimId: claim.id,
          disposition: "EVIDENCE",
          sourceUrl: "https://example.org/study-2026",
          sourceLabel: "Product Benchmark",
          checkedAt: now.toISOString(),
          acknowledged: true,
        })),
        reviewedBy: ownerA.id,
        reviewedAt: now,
      },
    });
  }
  await db.renderJob.create({
    data: {
      organizationId: orgA.id,
      contentId: scheduledContent.id,
      contentRevision: 1,
      actorId: ownerA.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      snapshot: { prompt: "calendar readiness video" },
      options: { preset: "landscape" },
      status: "SUCCEEDED",
      totalScenes: 1,
      reusedScenes: 0,
      runToken: randomUUID(),
      outputKey: `org/${orgA.id}/renders/cal-ready.mp4`,
      outputBytes: 512000,
      duration: 5,
      approvedAt: now,
    },
  });
  const conn = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_cal_${randomUUID().slice(0, 8)}`,
      accountLabel: "Alpha YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:access",
      refreshTokenCiphertext: "cipher:refresh",
      tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: orgA.id,
      contentId: scheduledContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: { body: secretBodyMarker },
      requestKey: `req-${randomUUID()}`,
      requestHash: `hash-${randomUUID()}`,
      status: "PREPARED",
      createdBy: ownerA.id,
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: orgA.id,
      intentId: intent.id,
      connectionId: conn.id,
      actorId: ownerA.id,
      requestKey: `sched-${randomUUID()}`,
      dueAt: dayTwelve,
      status: "SCHEDULED",
    },
  });

  // 3. Item planned for NEXT month
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgA.id,
      campaignId: campAlpha.id,
      title: "Next Month Horizon Post",
      platform: "LinkedIn",
      format: "Carousel",
      status: "REVIEW",
      plannedAt: nextMonthDay,
      createdBy: ownerA.id,
    },
  });

  // 4. Other tenant item (must never appear in orgA calendar or filter options)
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgB.id,
      title: tenantSecretTitle,
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      plannedAt: dayFive,
      createdBy: ownerB.id,
    },
  });

  const calendarApiBodies: string[] = [];
  page.on("response", async (res) => {
    if (res.url().includes("/content/calendar") && res.status() === 200) {
      try {
        calendarApiBodies.push(await res.text());
      } catch {}
    }
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  const summary = page.getByLabel("Calendar window summary");
  await expect(summary).toContainText("In window");
  await expect(summary).toContainText("2");
  await expect(summary).toContainText("Scheduled in window");
  await expect(summary).toContainText("1");

  const readinessTable = page.getByRole("table", {
    name: "Calendar items readiness",
  });
  await expect(readinessTable).toContainText("Claim Draft Calendar Item");
  await expect(readinessTable).toContainText("Publish Ready Scheduled Video");
  await expect(readinessTable).not.toContainText(tenantSecretTitle);
  await expect(readinessTable).toContainText(
    "Claim review required before approval",
  );
  await expect(readinessTable).toContainText(
    "Ready with an active schedule target.",
  );

  // Month grid buttons preserve existing accessibility contract + display scheduled/planned
  const firstDayButton = page.locator(".calendar-day button").first();
  await expect(firstDayButton).toBeVisible();
  await expect(firstDayButton).toHaveAttribute("aria-label", /\b\d{4}\b/);
  await expect(page.locator(".calendar-grid")).toContainText(
    "Publish Ready Scheduled Video",
  );
  await expect(page.locator(".calendar-grid")).toContainText(
    "Claim Draft Calendar Item",
  );

  // Verify no foreign campaign or secret copy leaks into API responses or DOM
  await expect(page.getByLabel("Campaign")).not.toContainText(
    "Foreign Tenant Campaign",
  );
  expect(await page.locator("body").innerText()).not.toContain(
    secretBodyMarker,
  );
  for (const rawBody of calendarApiBodies) {
    expect(rawBody).not.toContain(secretBodyMarker);
    expect(rawBody).not.toContain(tenantSecretTitle);
  }

  // Filters: Status -> APPROVED
  await page.getByLabel("Status").selectOption("APPROVED");
  await expect(readinessTable).toContainText("Publish Ready Scheduled Video");
  await expect(readinessTable).not.toContainText("Claim Draft Calendar Item");

  // Combined filters: Status APPROVED + Platform LinkedIn -> empty state
  await page.getByLabel("Platform").selectOption("LinkedIn");
  await expect(
    page.getByRole("heading", { name: "No items in this window" }),
  ).toBeVisible();

  // Reset filters -> both items return
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(readinessTable).toContainText("Claim Draft Calendar Item");
  await expect(readinessTable).toContainText("Publish Ready Scheduled Video");

  // Filter by Campaign -> Calendar Campaign Alpha
  await page.getByLabel("Campaign").selectOption(campAlpha.id);
  await expect(readinessTable).toContainText("Claim Draft Calendar Item");
  await expect(readinessTable).not.toContainText(
    "Publish Ready Scheduled Video",
  );
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(readinessTable).toContainText("Publish Ready Scheduled Video");

  // Month navigation -> Next month loads next month item and removes current month items
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(readinessTable).toContainText("Next Month Horizon Post");
  await expect(readinessTable).not.toContainText("Claim Draft Calendar Item");

  await page.getByRole("button", { name: "Today" }).click();
  await expect(readinessTable).toContainText("Claim Draft Calendar Item");

  // Open an item cleanly from Calendar readiness list and navigate back preserving month
  await page
    .getByRole("button", { name: "Open Publish Ready Scheduled Video" })
    .click();
  await expect(page.getByLabel("Content title")).toHaveValue(
    "Publish Ready Scheduled Video",
  );
  await page.getByRole("button", { name: "Back to content" }).click();
  await expect(
    page.getByRole("heading", { name: "Your content calendar", exact: true }),
  ).toBeVisible();
  await expect(readinessTable).toContainText("Publish Ready Scheduled Video");

  // Light and Dark theme WCAG contrast checks (>= 4.5:1)
  const contrastTargets = [
    ".calendar-workspace h2",
    ".calendar-workspace .pill",
    ".calendar-day.today > span",
    ".calendar-day > button small",
    ".calendar-day > button b",
    ".calendar-day > button .calendar-entry-meta",
    ".analytics-summary-strip dt",
    ".analytics-summary-strip dd",
    ".calendar-readiness-panel th",
    ".calendar-readiness-panel td",
    ".calendar-title-link",
    ".calendar-blockers-list li",
    ".calendar-workspace .button",
  ];
  expect(await auditContrastInPage(page, contrastTargets)).toEqual([]);

  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await auditContrastInPage(page, contrastTargets)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // 320px narrow mobile reflow
  await page.setViewportSize({ width: 320, height: 568 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 320),
  ).toBe(true);
  const filterOverflow = await page.evaluate(() => {
    const panel = document.querySelector(".calendar-panel");
    const selects = Array.from(
      document.querySelectorAll(".calendar-filters-grid select"),
    );
    if (!panel || selects.length === 0) return true;
    const panelRect = panel.getBoundingClientRect();
    return selects.some(
      (select) => select.getBoundingClientRect().right > panelRect.right + 1,
    );
  });
  expect(filterOverflow).toBe(false);

  // 200% zoom (640x400) + forced-colors
  await page.setViewportSize({ width: 640, height: 400 });
  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= 640),
  ).toBe(true);
  expect(
    await page
      .locator(".calendar-day.today > span")
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");
  await page.emulateMedia({ forcedColors: "none" });
});

test("CONTENT-01B pagination, aborted cursor recovery, delayed/failed filter clearing, and read-only CLIENT role", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Calendar Pagination QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();

  for (let i = 1; i <= 27; i += 1) {
    const dayOfMonth = ((i - 1) % 27) + 1;
    await db.contentItem.create({
      data: {
        ...draft,
        organizationId: org.id,
        title: `Paginated Calendar Item ${String(i).padStart(2, "0")}`,
        platform: i % 2 === 0 ? "LinkedIn" : "Instagram",
        format: "Text",
        status: i <= 20 ? "APPROVED" : "DRAFT",
        plannedAt: new Date(y, m, dayOfMonth, 12, i, 0, 0),
        createdBy: owner.id,
        updatedAt: new Date(Date.now() - i * 10_000),
      },
    });
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();
  const loadMoreBtn = page.getByRole("button", { name: "Load more items" });
  await expect(loadMoreBtn).toBeEnabled();

  // Hold page-2 cursor fetch, then interrupt it via filter change whose response fails late
  let releaseCursorRoute!: () => void;
  let stallCursor = true;
  let releaseFilteredRoute!: () => void;
  let failFiltered = true;

  await page.route("**/api/workspaces/*/content/calendar*", async (route) => {
    const url = route.request().url();
    if (stallCursor && url.includes("cursor=")) {
      stallCursor = false;
      await new Promise<void>((resolve) => {
        releaseCursorRoute = resolve;
      });
      try {
        await route.abort();
      } catch {}
      return;
    }
    if (failFiltered && url.includes("status=APPROVED")) {
      failFiltered = false;
      await new Promise<void>((resolve) => {
        releaseFilteredRoute = resolve;
      });
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Simulated filtered calendar failure." },
        }),
      });
      return;
    }
    await route.continue();
  });

  await loadMoreBtn.click();
  await expect(
    page.getByRole("button", { name: "Loading more…" }),
  ).toBeDisabled();

  // The UI can clear before Playwright has intercepted the corresponding request.
  await expect.poll(() => typeof releaseCursorRoute).toBe("function");

  // Interrupt in-flight pagination with filter change -> stale grid/table clears immediately
  await page.getByLabel("Status").selectOption("APPROVED");
  releaseCursorRoute();
  await expect(
    page.getByRole("table", { name: "Calendar items readiness" }),
  ).toHaveCount(0);

  // Release delayed filter error -> error banner renders, stale data stays cleared
  await expect.poll(() => typeof releaseFilteredRoute).toBe("function");
  releaseFilteredRoute();
  await expect(
    page.getByText("Simulated filtered calendar failure."),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Calendar items readiness" }),
  ).toHaveCount(0);

  // Reset filters -> aborted pagination button must be re-enabled and usable
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page
    .getByRole("alert")
    .getByRole("button", { name: "Reset filters" })
    .click();
  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more items", exact: true }),
  ).toBeEnabled();

  // Now fail Load more and verify existing 25 rows stay visible + Retry load more works
  let failLoadMoreOnce = true;
  await page.route("**/api/workspaces/*/content/calendar*", async (route) => {
    if (failLoadMoreOnce && route.request().url().includes("cursor=")) {
      failLoadMoreOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Simulated load-more failure." },
        }),
      });
      return;
    }
    await route.continue();
  });

  await page
    .getByRole("button", { name: "Load more items", exact: true })
    .click();
  await expect(page.getByText("Simulated load-more failure.")).toBeVisible();
  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Retry load more" }).click();
  await expect(
    page.getByText("Showing 27 of 27 items matching this month grid window."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Load more items|Loading more/ }),
  ).toHaveCount(0);

  // CLIENT role retains read-only calendar access cleanly without forbidden errors
  const forbiddenResponses: number[] = [];
  page.on("response", (res) => {
    if (res.url().includes("/content/calendar") && res.status() === 403) {
      forbiddenResponses.push(res.status());
    }
  });
  await setupUserSession(page, org.id, "CLIENT");
  await openCalendarView(page);
  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();
  expect(forbiddenResponses).toEqual([]);
});

test("CONTENT-01C: weekly and daily views preserve date selection, UTC boundaries, filtering, and pagination", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Calendar Views QA Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const targetDayKey = "2024-02-29";
  const nextDayKey = "2024-03-01";

  // Seed leap day UTC items near midnight + next-day March 1 item (cross-month week)
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      title: "Leap Early UTC LinkedIn",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      plannedAt: new Date("2024-02-29T00:15:00.000Z"),
      createdBy: owner.id,
    },
  });
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      title: "Leap Late UTC YouTube",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      plannedAt: new Date("2024-02-29T23:45:00.000Z"),
      createdBy: owner.id,
    },
  });
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      title: "March 1 Cross-Month Item",
      platform: "X",
      format: "Text",
      status: "REVIEW",
      plannedAt: new Date("2024-03-01T10:00:00.000Z"),
      createdBy: owner.id,
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  // Jump via Selected date control to leap day 2024-02-29 -> Month view syncs to Feb 2024
  const dateInput = page.getByLabel("Selected date");
  await dateInput.fill(targetDayKey);
  await expect(page.locator(".calendar-grid")).toContainText(
    "Leap Early UTC LinkedIn",
  );

  // Filter before switching views -> filter state must be preserved in Week and Day views
  await page.getByLabel("Platform").selectOption("YouTube");
  await expect(page.locator(".calendar-grid")).toContainText(
    "Leap Late UTC YouTube",
  );
  await expect(page.locator(".calendar-grid")).not.toContainText(
    "Leap Early UTC LinkedIn",
  );

  // Switch to Week view -> spans Feb 25 - Mar 2, 2024 UTC with YouTube filter still active
  await page.getByRole("button", { name: "Week", exact: true }).click();
  const weekRegion = page.getByRole("region", {
    name: "Weekly calendar view",
  });
  await expect(weekRegion).toBeVisible();
  await expect(weekRegion).toContainText("2024-02-29 UTC");
  await expect(weekRegion).toContainText("2024-03-01 UTC");
  await expect(weekRegion).toContainText("Leap Late UTC YouTube");
  await expect(weekRegion).not.toContainText("Leap Early UTC LinkedIn");

  await page
    .getByRole("button", { name: "Open Leap Late UTC YouTube", exact: true })
    .click();
  await page.getByRole("button", { name: "Back to content" }).click();
  await expect(dateInput).toHaveValue("2024-02-29");
  await expect(
    page.getByRole("combobox", { name: "Platform", exact: true }),
  ).toHaveValue("YouTube");
  await expect(weekRegion).toContainText("Leap Late UTC YouTube");
  await expect(weekRegion).not.toContainText("Leap Early UTC LinkedIn");

  // Reset filter -> all three leap-week cross-month items appear across Feb 29 and Mar 1 UTC
  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(
    weekRegion.locator('[data-utc-date="2024-02-29"]'),
  ).toContainText("Leap Early UTC LinkedIn");
  await expect(
    weekRegion.locator('[data-utc-date="2024-02-29"]'),
  ).toContainText("Leap Late UTC YouTube");
  await expect(
    weekRegion.locator('[data-utc-date="2024-03-01"]'),
  ).toContainText("March 1 Cross-Month Item");

  // Select Mar 1 in Week view then open Day view -> preserves selected date & UTC boundary
  await weekRegion
    .getByRole("button", { name: /Open day view for 2024-03-01/i })
    .click();
  const dayRegion = page.getByRole("region", { name: "Daily calendar view" });
  await expect(dayRegion).toBeVisible();
  await expect(dateInput).toHaveValue(nextDayKey);
  await expect(dayRegion).toContainText("March 1 Cross-Month Item");
  await expect(dayRegion).not.toContainText("Leap Late UTC YouTube");

  // Previous day button steps back cleanly from March 1 to Feb 29 (UTC)
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(dateInput).toHaveValue(targetDayKey);
  await expect(dayRegion).toContainText("Leap Early UTC LinkedIn");
  await expect(dayRegion).toContainText("Leap Late UTC YouTube");
  await expect(dayRegion).not.toContainText("March 1 Cross-Month Item");

  // Switch back to Month -> selectedDate and February 2024 month preserved
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(dateInput).toHaveValue(targetDayKey);
  await expect(page.locator(".calendar-grid")).toBeVisible();
});

test("CONTENT-01D: pre-pagination format, approval, and readiness filters compute filtered totals across pages", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Calendar Filter Totals Org", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await setupUserSession(page, org.id, "OWNER");
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();

  // Seed 26 blocked Text drafts (more than 1 page of 25) + 2 awaiting-approval Carousel items
  for (let i = 1; i <= 26; i += 1) {
    await db.contentItem.create({
      data: {
        ...draft,
        organizationId: org.id,
        title: `Blocked Claim Text ${String(i).padStart(2, "0")}`,
        platform: "LinkedIn",
        format: "Text",
        body: `Saves ${10 + i}% effort right away.`,
        status: "DRAFT",
        plannedAt: new Date(y, m, ((i - 1) % 25) + 1, 10, i, 0, 0),
        createdBy: owner.id,
        updatedAt: new Date(Date.now() - i * 5000),
      },
    });
  }
  for (let i = 1; i <= 2; i += 1) {
    await db.contentItem.create({
      data: {
        ...draft,
        organizationId: org.id,
        title: `Ready For Approval Carousel ${i}`,
        platform: "Instagram",
        format: "Carousel",
        body: "Step-by-step editorial checklist with clean copy.",
        status: "REVIEW",
        plannedAt: new Date(y, m, 10 + i, 12, 0, 0, 0),
        createdBy: owner.id,
        updatedAt: new Date(Date.now() - (50 + i) * 5000),
      },
    });
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  await expect(
    page.getByText("Showing 25 of 28 items matching this month grid window."),
  ).toBeVisible();

  // Filter by Format=Carousel & Approval state=AWAITING_APPROVAL
  await page.getByLabel("Format").selectOption("Carousel");
  await page.getByLabel("Approval state").selectOption("AWAITING_APPROVAL");
  await expect(
    page.getByText("Showing 2 of 2 items matching this month grid window."),
  ).toBeVisible();
  const readinessTable = page.getByRole("table", {
    name: "Calendar items readiness",
  });
  await expect(readinessTable).toContainText("Ready For Approval Carousel 1");
  await expect(readinessTable).toContainText("Ready For Approval Carousel 2");
  await expect(readinessTable).not.toContainText("Blocked Claim Text 01");

  // Reset then filter by Readiness state=BLOCKED -> pre-pagination server total is 28, paginated 25 -> 28
  await page.getByRole("button", { name: "Reset filters" }).click();
  await page.getByLabel("Readiness state").selectOption("BLOCKED");
  await expect(
    page.getByText("Showing 25 of 28 items matching this month grid window."),
  ).toBeVisible();
  await page.getByLabel("Approval state").selectOption("APPROVAL_BLOCKED");
  await expect(
    page.getByText("Showing 25 of 26 items matching this month grid window."),
  ).toBeVisible();
  // A concurrent edit moves the unseen row ahead of the cursor without changing the total.
  const moved = await db.contentItem.updateMany({
    where: { organizationId: org.id, title: "Blocked Claim Text 26" },
    data: { revision: { increment: 1 }, updatedAt: new Date() },
  });
  expect(moved.count).toBe(1);
  await page.getByRole("button", { name: "Load more items" }).click();
  await expect(
    page.getByText("Calendar changed. Refresh to load the latest items."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more items" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh calendar results" }).click();
  await expect(page.getByLabel("Approval state")).toHaveValue(
    "APPROVAL_BLOCKED",
  );
  await expect(
    page.getByText("Showing 25 of 26 items matching this month grid window."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load more items" }).click();
  await expect(
    page.getByText("Showing 26 of 26 items matching this month grid window."),
  ).toBeVisible();
});

test("CONTENT-01E: read-only platform and campaign views distinguish historical schedules and absent publication data", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Calendar Platform Campaign Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const campLaunch = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Campaign Launch Series",
      goal: "Product launch",
      audience: "Operators",
    },
  });

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const dayTen = new Date(y, m, 10, 14, 0, 0, 0);
  const pastDue = new Date(y, m, 2, 9, 0, 0, 0);

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_view_${randomUUID().slice(0, 8)}`,
      accountLabel: "View YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:view:a",
      refreshTokenCiphertext: "cipher:view:r",
      tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
    },
  });

  // 1. Item on Rev 2 with historical Rev 1 CONFIRMED schedule + attempt (must NOT show Rev 2 as published/scheduled)
  const histItem = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campLaunch.id,
      title: "Historical Rev 1 Superseded Item",
      platform: "YouTube",
      format: "Text",
      status: "APPROVED",
      revision: 2,
      plannedAt: dayTen,
      approvedAt: now,
      approvedBy: owner.id,
      createdBy: owner.id,
    },
  });
  const histIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: histItem.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: { body: "SECRET_HIST" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "INVALIDATED",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: histIntent.id,
      connectionId: conn.id,
      contentId: histItem.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "CONFIRMED",
      providerPostId: "yt-hist-secret-id",
      completedAt: now,
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: histIntent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: pastDue,
      status: "CONFIRMED",
      completedAt: now,
    },
  });

  // 2. Unassigned item with past-due SCHEDULED schedule & NO attempt record -> never inferred as published or failed
  const scheduledItem = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: null,
      title: "Past Due Scheduled No Attempt Item",
      platform: "LinkedIn",
      format: "Text",
      status: "APPROVED",
      revision: 1,
      plannedAt: null,
      approvedAt: now,
      approvedBy: owner.id,
      createdBy: owner.id,
    },
  });
  const curIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: scheduledItem.id,
      contentRevision: 1,
      platform: "LinkedIn",
      snapshot: { body: "SECRET_CURRENT" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: curIntent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: dayTen,
      status: "SCHEDULED",
    },
  });

  // Ensure no mutations occur while browsing read-only calendar views
  const mutationCalls: string[] = [];
  page.on("request", (req) => {
    if (
      req.method() !== "GET" &&
      (req.url().includes("publish") ||
        req.url().includes("schedule") ||
        req.url().includes("/content/"))
    ) {
      mutationCalls.push(`${req.method()} ${req.url()}`);
    }
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  // Switch to Platform view
  await page
    .getByRole("button", { name: "Platform view", exact: true })
    .click();
  const platformRegion = page.getByRole("region", {
    name: "Read-only platform calendar view",
  });
  await expect(platformRegion).toBeVisible();
  await expect(platformRegion).toContainText("YouTube");
  await expect(platformRegion).toContainText("LinkedIn");
  await expect(platformRegion).toContainText(
    "No Rev 2 schedule or attempt record (historical revisions only — not inferred)",
  );
  await expect(platformRegion).toContainText(
    "Historical schedules (prior revisions — superseded by Rev 2",
  );
  await expect(platformRegion).toContainText(
    "Scheduled on Rev 1 — outcome not recorded (not inferred)",
  );
  await expect(platformRegion).toContainText("No active publication schedule");
  await expect(platformRegion).not.toContainText("yt-hist-secret-id");

  // Switch to Campaign view
  await page
    .getByRole("button", { name: "Campaign view", exact: true })
    .click();
  const campaignRegion = page.getByRole("region", {
    name: "Read-only campaign calendar view",
  });
  await expect(campaignRegion).toBeVisible();
  await expect(campaignRegion).toContainText("Campaign Launch Series");
  await expect(campaignRegion).toContainText("Unassigned (no campaign)");
  await expect(campaignRegion).toContainText(
    "Historical schedules (prior revisions — superseded by Rev 2",
  );

  expect(mutationCalls).toEqual([]);
});

test("CONTENT-01F: cross-month/non-leap dates, duplicate schedules, stale view responses, access loss, workspace switch, keyboard, contrast, 320px/zoom reflow, and forced-colors", async ({
  page,
}) => {
  test.setTimeout(150000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Calendar Multi Workspace Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Calendar Multi Workspace Beta", timezone: "UTC" },
  });
  orgs.push(orgA.id, orgB.id);

  // Single user with membership in both Org A and Org B to verify workspace switching
  const multiUser = await setupUserSession(page, orgA.id, "OWNER");
  await db.membership.create({
    data: { userId: multiUser.id, organizationId: orgB.id, role: "OWNER" },
  });

  const campA = await db.campaign.create({
    data: {
      organizationId: orgA.id,
      name: "Alpha Multi Campaign",
      goal: "Test workspace isolation",
      audience: "Operators",
    },
  });
  const campB = await db.campaign.create({
    data: {
      organizationId: orgB.id,
      name: "Beta Multi Campaign",
      goal: "Beta target",
      audience: "Creators",
    },
  });

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const conn = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_f_a_${randomUUID().slice(0, 8)}`,
      accountLabel: "Alpha Multi YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:fa:1",
      refreshTokenCiphertext: "cipher:fa:2",
      tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
    },
  });
  const conn2 = await db.socialConnection.create({
    data: {
      organizationId: orgA.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_f_a2_${randomUUID().slice(0, 8)}`,
      accountLabel: "Alpha Multi YT 2",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:fa2:1",
      refreshTokenCiphertext: "cipher:fa2:2",
      tokenExpiresAt: new Date("2027-02-01T00:00:00.000Z"),
    },
  });

  // Seed duplicate current-revision active schedules on 1 item + 25 extra items for loadMore access-loss test
  const dupItem = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgA.id,
      campaignId: campA.id,
      title: "Alpha Duplicate Scheduled Item",
      platform: "YouTube",
      format: "Text",
      status: "APPROVED",
      plannedAt: null,
      approvedAt: now,
      approvedBy: multiUser.id,
      createdBy: multiUser.id,
      updatedAt: new Date(Date.now() + 10_000),
    },
  });
  for (const [connectionId, hour] of [
    [conn.id, 10],
    [conn2.id, 16],
  ] as const) {
    const intent = await db.publicationIntent.create({
      data: {
        organizationId: orgA.id,
        contentId: dupItem.id,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: { body: "SECRET_DUP" },
        requestKey: randomUUID(),
        requestHash: randomUUID(),
        status: "PREPARED",
        createdBy: multiUser.id,
      },
    });
    await db.publicationSchedule.create({
      data: {
        organizationId: orgA.id,
        intentId: intent.id,
        connectionId,
        actorId: multiUser.id,
        requestKey: randomUUID(),
        dueAt: new Date(Date.UTC(y, m, 15, hour, 0, 0)),
        status: "SCHEDULED",
      },
    });
  }

  for (let i = 1; i <= 26; i += 1) {
    await db.contentItem.create({
      data: {
        ...draft,
        organizationId: orgA.id,
        campaignId: campA.id,
        title: `Alpha Extra Item ${String(i).padStart(2, "0")}`,
        platform: "LinkedIn",
        format: "Text",
        status: "DRAFT",
        plannedAt: new Date(Date.UTC(y, m, ((i - 1) % 25) + 1, 11, i, 0)),
        createdBy: multiUser.id,
        updatedAt: new Date(Date.now() - i * 10_000),
      },
    });
  }

  // Non-leap cross-month boundary fixture (2026-02-28 -> 2026-03-01)
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgA.id,
      campaignId: campA.id,
      title: "Non-Leap March 1 Transition Post",
      platform: "X",
      format: "Text",
      status: "REVIEW",
      plannedAt: new Date("2026-03-01T08:30:00.000Z"),
      createdBy: multiUser.id,
    },
  });

  // Org B exclusive item
  await db.contentItem.create({
    data: {
      ...draft,
      organizationId: orgB.id,
      campaignId: campB.id,
      title: "Beta Only Workspace Post",
      platform: "Instagram",
      format: "Text",
      status: "APPROVED",
      plannedAt: new Date(Date.UTC(y, m, 15, 12, 0, 0)),
      createdBy: multiUser.id,
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  // 1. Duplicate schedules deduplicated in totals + visible in Platform view & Day view
  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();

  // Keyboard navigation across view tabs -> select Platform view via keyboard focus + Enter
  const platformTab = page.getByRole("button", {
    name: "Platform view",
    exact: true,
  });
  await platformTab.focus();
  await expect(platformTab).toBeFocused();
  await page.keyboard.press("Enter");
  const platformRegion = page.getByRole("region", {
    name: "Read-only platform calendar view",
  });
  await expect(platformRegion).toContainText(
    "Current revision has 2 schedules in window",
  );
  await expect(platformRegion).not.toContainText("Beta Only Workspace Post");

  // 2. Stale delayed response across view switch (Week slow response arrives after switching to Day)
  let releaseDelayedWeek: (() => void) | null = null;
  let holdWeek = true;
  await page.route("**/api/workspaces/*/content/calendar*", async (route) => {
    const url = route.request().url();
    if (holdWeek && url.includes("2026-02-22")) {
      holdWeek = false;
      await new Promise<void>((resolve) => {
        releaseDelayedWeek = resolve;
      });
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            readOnly: true,
            window: {
              startDate: "2026-02-22T00:00:00.000Z",
              endDate: "2026-02-28T23:59:59.999Z",
            },
            summary: {
              totalInWindow: 1,
              scheduledInWindowCount: 0,
              byStatus: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
            },
            take: 25,
            nextCursor: null,
            items: [
              {
                id: randomUUID(),
                title: "STALE_WEEK_RESPONSE_SHOULD_DISCARD",
                platform: "LinkedIn",
                format: "Text",
                status: "DRAFT",
                revision: 1,
                campaignId: null,
                campaignName: null,
                plannedAt: "2026-02-28T10:00:00.000Z",
                scheduledFor: null,
                scheduleStatus: null,
                currentAttemptStatus: null,
                currentSchedules: [],
                hasHistoricalSchedules: false,
                historicalSchedules: [],
                approvedAt: null,
                structuralChecksPassed: true,
                detectedClaimCount: 0,
                hasApprovedRenderForRevision: false,
                hasPreparedIntent: false,
                claimReviewStatus: "NO_CLAIMS",
                approvalReady: false,
                publishReady: false,
                blockingReasons: ["CONTENT_NOT_APPROVED"],
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
              },
            ],
          }),
        });
      } catch {}
      return;
    }
    await route.continue();
  });

  await page.getByLabel("Selected date").fill("2026-02-28");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  // Immediately switch to Day view and advance past non-leap Feb 28 -> Mar 1
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.getByLabel("Selected date")).toHaveValue("2026-03-01");

  // Release delayed stale Week payload now that Day view on 2026-03-01 is active
  releaseDelayedWeek?.();
  await expect(
    page.getByRole("region", { name: "Daily calendar view" }),
  ).toContainText("Non-Leap March 1 Transition Post");
  await expect(page.locator("body")).not.toContainText(
    "STALE_WEEK_RESPONSE_SHOULD_DISCARD",
  );
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // 3. Contrast (light + dark), 320px reflow, 200% zoom, and forced-colors across Week / Day / Platform / Campaign views
  const newViewSelectors = [
    ".calendar-workspace h2",
    ".calendar-workspace .pill",
    '[role="group"][aria-label="Calendar views"] button',
    ".calendar-workspace [data-day-item-id] h3",
    ".calendar-workspace [data-day-item-id] p",
    ".calendar-workspace [data-platform-item-id] h3",
    ".calendar-workspace [data-campaign-item-id] h3",
  ];
  await page
    .getByRole("button", { name: "Platform view", exact: true })
    .click();
  await expect(platformRegion).toBeVisible();
  expect(await auditContrastInPage(page, newViewSelectors)).toEqual([]);

  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await auditContrastInPage(page, newViewSelectors)).toEqual([]);

  await page
    .getByRole("button", { name: "Campaign view", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Read-only campaign calendar view" }),
  ).toBeVisible();
  expect(await auditContrastInPage(page, newViewSelectors)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // Check 320px and 200% (640x400) reflow across Campaign, Platform, Week, and Day views
  for (const [width, height] of [
    [320, 568],
    [640, 400],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const viewLabel of ["Campaign view", "Platform view", "Week", "Day"]) {
      await page.getByRole("button", { name: viewLabel, exact: true }).click();
      expect(
        await page.evaluate(
          (maxWidth) => document.documentElement.scrollWidth <= maxWidth,
          width,
        ),
        `Expected zero horizontal overflow in ${viewLabel} at ${width}px`,
      ).toBe(true);
    }
  }

  // Forced-colors active preserves view tab highlight border on active view button
  await page.emulateMedia({ forcedColors: "active" });
  const dayTab = page.getByRole("button", { name: "Day", exact: true });
  expect(
    await dayTab.evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");
  await page.emulateMedia({ forcedColors: "none" });

  // Restore desktop viewport for workspace switch + access-loss checks
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await page.getByRole("button", { name: "Today" }).click();
  await expect(
    page.getByText("Showing 25 of 27 items matching this month grid window."),
  ).toBeVisible();

  // 4. Mid-session access loss (401 on Load more) clears previously loaded tenant rows fail-closed
  await page.route("**/api/workspaces/*/content/calendar*", async (route) => {
    if (route.request().url().includes("cursor=")) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Session expired or access revoked." },
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Load more items" }).click();
  await expect(
    page.getByText("Session expired or access revoked."),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Calendar items readiness" }),
  ).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // 5. Workspace switch (Org A -> Org B) clears Org A items/filters and renders only Org B items
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Calendar items readiness" }),
  ).toContainText("Beta Only Workspace Post");
  await expect(page.locator("body")).not.toContainText(
    "Alpha Duplicate Scheduled Item",
  );
  await expect(page.getByLabel("Campaign")).not.toContainText(
    "Alpha Multi Campaign",
  );
});

test("CONTENT-01G: plan a draft and review the saved revision without publishing", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Calendar action QA", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await setupUserSession(page, org.id, "OWNER");
  const now = new Date();
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 12);
  const item = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      createdBy: owner.id,
      plannedAt: new Date(day),
    },
  });
  const record = () =>
    db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
  await openCalendarView(page);
  const plan = page.getByRole("button", { name: "Plan date " + item.title });
  const review = page.getByRole("button", {
    name: "Review revision " + item.title,
  });
  await expect(plan).toBeVisible();
  await db.contentItem.update({
    where: { id: item.id },
    data: { revision: { increment: 1 } },
  });
  await plan.click();
  await expect(
    page.getByRole("alert").filter({ hasText: "This calendar entry changed" }),
  ).toBeVisible();
  await expect(page.getByLabel("Planned date and time")).toHaveCount(0);
  await openCalendarView(page);
  await plan.click();
  const field = page.getByLabel("Planned date and time");
  await expect(field).toBeFocused();
  expect((await record()).plannedAt?.getTime()).toBe(day);
  const localValue = new Date(day).toISOString().slice(0, 8) + "16T14:30";
  await field.fill(localValue);
  const iso = await field.evaluate((el: HTMLInputElement) =>
    new Date(el.value).toISOString(),
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect
    .poll(async () => (await record()).plannedAt?.toISOString())
    .toBe(iso);
  await page
    .getByRole("button", { name: "Request review", exact: true })
    .click();
  await expect(
    page.getByText("Content sent for review.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to content" }).click();
  await expect(plan).toHaveCount(0);
  await review.click();
  const ack = page.getByRole("checkbox", { name: /I reviewed the facts/ });
  await expect(ack).toBeFocused();
  await expect(ack).not.toBeChecked();
  const approve = page.getByRole("button", { name: "Approve this revision" });
  await expect(approve).toBeDisabled();
  expect((await record()).status).toBe("REVIEW");
  await ack.check();
  await approve.click();
  await expect.poll(async () => (await record()).status).toBe("APPROVED");
  expect(
    await db.publicationIntent.count({ where: { organizationId: org.id } }),
  ).toBe(0);
});

test("CONTENT-01G: role-specific calendar actions and rejected mismatched reads", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Calendar roles QA", timezone: "UTC" },
  });
  orgs.push(org.id);
  const creator = await setupUserSession(page, org.id, "CREATOR");
  const plannedAt = new Date();
  const data = {
    ...draft,
    organizationId: org.id,
    createdBy: creator.id,
    plannedAt,
  };
  const item = await db.contentItem.create({ data });
  await db.contentItem.create({
    data: { ...data, title: "Review item", status: "REVIEW" },
  });
  await openCalendarView(page);
  const plan = page.getByRole("button", { name: /Plan date/ });
  await expect(plan).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Review revision/ }),
  ).toHaveCount(0);
  const path = "**/content/" + item.id;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    path,
    async (route) => {
      await gate;
      await route.continue().catch(() => {});
    },
    { times: 1 },
  );
  const started = page.waitForRequest(path);
  const cancelled = page.waitForEvent("requestfailed", (req) =>
    req.url().endsWith("/content/" + item.id),
  );
  try {
    await plan.click();
    await started;
    await page.getByRole("button", { name: "Next month" }).click();
  } finally {
    release();
  }
  await cancelled;
  await expect(page.getByLabel("Planned date and time")).toHaveCount(0);
  await page.getByRole("button", { name: "Today" }).click();
  await expect(plan).toBeVisible();
  await page.route(
    "**/content/" + item.id,
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.item.organizationId = randomUUID();
      await route.fulfill({ response, json: body });
    },
    { times: 1 },
  );
  await plan.click();
  await expect(
    page.getByText(
      "This calendar entry changed. Refresh the calendar before continuing.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Planned date and time")).toHaveCount(0);
  await setupUserSession(page, org.id, "CLIENT");
  await openCalendarView(page);
  await expect(
    page.getByRole("button", { name: "Open Review item", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Plan date|Review revision/ }),
  ).toHaveCount(0);
});

test("CONTENT-01H: Content type view, role-gated planning, guarded approval workflow, conflict reload, contrast, and 320px/zoom reflow", async ({
  page,
}) => {
  test.setTimeout(150000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Calendar Plan E2E Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const campAlpha = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Plan Alpha Campaign",
      goal: "Launch workflow",
      audience: "Operators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Plan Beta Campaign",
      goal: "Evergreen cadence",
      audience: "Engineers",
    },
  });

  // Start as CREATOR to verify role-gated planning & Send to review without approval rights
  const creator = await setupUserSession(page, org.id, "CREATOR");
  const owner = await actor(org.id, "OWNER");
  const clientUser = await actor(org.id, "CLIENT");
  users.push(owner.id, clientUser.id);

  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const ymPrefix = `${y}-${String(m + 1).padStart(2, "0")}`;

  const draftVideo = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "Plan Draft Video Item",
      platform: "YouTube",
      format: "Video",
      status: "DRAFT",
      revision: 1,
      plannedAt: new Date(Date.UTC(y, m, 10, 10, 0, 37, 456)),
      scenes: [
        {
          id: "scene-1",
          purpose: "Hook",
          duration: 5,
          voiceover: "Concise walkthrough without unverified promises.",
          visual: "Screen recording",
          visualFit: "contain",
          cameraMotion: "static",
          onScreenText: "Overview",
          caption: "Overview",
          captionCues: [],
          transition: "cut",
          music: "subtle",
          sfx: "none",
          cta: "Read docs",
          visualAssetId: null,
          audioAssetId: null,
        },
      ],
      createdBy: creator.id,
    },
  });

  const reviewClaimBlocked = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "Plan Review Claim Blocked",
      platform: "LinkedIn",
      format: "Carousel",
      status: "REVIEW",
      revision: 1,
      body: "Customers saved 85% onboarding time across 40 teams.",
      plannedAt: new Date(Date.UTC(y, m, 11, 12, 0, 0)),
      createdBy: owner.id,
    },
  });

  const reviewReadyApprove = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "Plan Review Ready Approve",
      platform: "Instagram",
      format: "Image",
      status: "REVIEW",
      revision: 1,
      plannedAt: new Date(Date.UTC(y, m, 12, 14, 0, 0)),
      createdBy: owner.id,
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_01h_${randomUUID().slice(0, 8)}`,
      accountLabel: "Plan 01H YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:01h:a",
      refreshTokenCiphertext: "cipher:01h:r",
      tokenExpiresAt: new Date("2027-03-01T00:00:00.000Z"),
    },
  });
  const activeScheduledDue = new Date(Date.UTC(y, m, 15, 16, 0, 0));
  const scheduledItem = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      campaignId: campAlpha.id,
      title: "Plan Active Schedule Guard",
      platform: "X",
      format: "Text",
      status: "APPROVED",
      revision: 1,
      plannedAt: null,
      approvedAt: now,
      approvedBy: owner.id,
      createdBy: owner.id,
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: scheduledItem.id,
      contentRevision: 1,
      platform: "X",
      snapshot: { body: "SECRET_01H" },
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      status: "PREPARED",
      createdBy: owner.id,
    },
  });
  const schedule = await db.publicationSchedule.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: conn.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      dueAt: activeScheduledDue,
      status: "SCHEDULED",
    },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await openCalendarView(page);

  // 1. Switch to Content type view -> verify grouping by Text, Image, Carousel, Video
  await page
    .getByRole("button", { name: "Content type view", exact: true })
    .click();
  const formatRegion = page.getByRole("region", {
    name: "Content type calendar view",
  });
  await expect(formatRegion).toBeVisible();
  await expect(
    formatRegion.locator('[data-format-group="Text"]'),
  ).toContainText("Plan Active Schedule Guard");
  await expect(
    formatRegion.locator('[data-format-group="Image"]'),
  ).toContainText("Plan Review Ready Approve");
  await expect(
    formatRegion.locator('[data-format-group="Carousel"]'),
  ).toContainText("Plan Review Claim Blocked");
  await expect(
    formatRegion.locator('[data-format-group="Video"]'),
  ).toContainText("Plan Draft Video Item");

  // 2. CREATOR opens Plan & review from table/card -> reschedules plannedAt + changes campaign -> Send to review
  const readinessTable = page.getByRole("table", {
    name: "Calendar items readiness",
  });
  await readinessTable
    .getByRole("button", { name: "Plan or review Plan Draft Video Item" })
    .click();

  const drawer = page.getByRole("region", {
    name: "Planning and workflow controls for Plan Draft Video Item",
  });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Save plan", exact: true }).click();
  await expect(
    page.getByText('No planning changes needed for "Plan Draft Video Item".'),
  ).toBeVisible();
  await expect(drawer).toContainText("Rev 1");
  const untouched = await db.contentItem.findUniqueOrThrow({
    where: { id: draftVideo.id },
  });
  expect(untouched.revision).toBe(1);
  expect(untouched.plannedAt).toEqual(draftVideo.plannedAt);
  await drawer
    .getByLabel("Planned date & time (UTC)")
    .fill(`${ymPrefix}-14T15:30`);
  await drawer.getByLabel("Campaign assignment").selectOption(campBeta.id);
  await drawer.getByRole("button", { name: "Save plan", exact: true }).click();
  await expect(
    page.getByText('Saved Rev 2 plan for "Plan Draft Video Item".'),
  ).toBeVisible();
  await expect(drawer).toContainText("Rev 2 · Draft");
  await expect(
    readinessTable.locator(`tr[data-calendar-item-id="${draftVideo.id}"]`),
  ).toContainText("Plan Beta Campaign");

  await drawer
    .getByRole("button", { name: "Send to review", exact: true })
    .click();
  await expect(
    page.getByText('Moved "Plan Draft Video Item" (Rev 2) to review.'),
  ).toBeVisible();
  await expect(
    drawer.getByText(
      "Only an Owner, Admin, or Editor can approve or return a revision currently in review.",
    ),
  ).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Approve revision" }),
  ).toHaveCount(0);

  // 3. Switch to OWNER -> verify guarded Return to draft, Approve checkbox gating, active-schedule guard, and 409 conflict reload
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
  await openCalendarView(page);

  // Claim-blocked item: Approve disabled, Return to draft works with feedback
  await readinessTable
    .getByRole("button", {
      name: "Plan or review Plan Review Claim Blocked",
    })
    .click();
  const claimDrawer = page.getByRole("region", {
    name: "Planning and workflow controls for Plan Review Claim Blocked",
  });
  await expect(
    claimDrawer.getByRole("button", { name: "Approve revision" }),
  ).toBeDisabled();
  await claimDrawer
    .getByLabel("Return-to-draft feedback")
    .fill("Clarify metric sample size.");
  await claimDrawer
    .getByRole("button", { name: "Return to draft", exact: true })
    .click();
  await expect(
    readinessTable.locator(
      `tr[data-calendar-item-id="${reviewClaimBlocked.id}"]`,
    ),
  ).toContainText("Draft");

  // Ready-for-approval item: Approve disabled until facts & rights checkbox ticked
  await readinessTable
    .getByRole("button", {
      name: "Plan or review Plan Review Ready Approve",
    })
    .click();
  const approveDrawer = page.getByRole("region", {
    name: "Planning and workflow controls for Plan Review Ready Approve",
  });
  const approveBtn = approveDrawer.getByRole("button", {
    name: "Approve revision",
  });
  await expect(approveBtn).toBeDisabled();
  await approveDrawer
    .getByLabel(/Facts, rights, brand fit, and claims reviewed/)
    .check();
  await expect(approveBtn).toBeEnabled();
  await approveBtn.click();
  await expect(
    readinessTable.locator(
      `tr[data-calendar-item-id="${reviewReadyApprove.id}"]`,
    ),
  ).toContainText("Approved");

  // Active scheduled item: calendar replan controls disabled and schedule untouched in DB
  await readinessTable
    .getByRole("button", {
      name: "Plan or review Plan Active Schedule Guard",
    })
    .click();
  const schedDrawer = page.getByRole("region", {
    name: "Planning and workflow controls for Plan Active Schedule Guard",
  });
  await expect(schedDrawer).toContainText("Active Rev 1 publication schedule");
  await expect(
    schedDrawer.getByRole("button", { name: "Save plan", exact: true }),
  ).toBeDisabled();
  const persistedSched = await db.publicationSchedule.findUniqueOrThrow({
    where: { id: schedule.id },
  });
  expect(persistedSched.dueAt.toISOString()).toBe(
    activeScheduledDue.toISOString(),
  );
  expect(persistedSched.status).toBe("SCHEDULED");

  // Simulate stale revision 409 conflict & recover via Reload calendar
  await readinessTable
    .getByRole("button", { name: "Plan or review Plan Draft Video Item" })
    .click();
  await expect(drawer).toBeVisible();
  await db.contentItem.update({
    where: { id: draftVideo.id },
    data: { revision: 3 },
  });
  await drawer
    .getByLabel("Planned date & time (UTC)")
    .fill(`${ymPrefix}-16T11:00`);
  await drawer.getByRole("button", { name: "Save plan", exact: true }).click();
  await expect(
    drawer.getByText(
      "Content changed. Reload the calendar before saving planning updates.",
    ),
  ).toBeVisible();
  const reload = drawer.getByRole("button", { name: "Reload calendar" });
  await decideDiscard(page, () => reload.click());
  await expect(drawer.getByLabel("Planned date & time (UTC)")).toHaveValue(
    ymPrefix + "-16T11:00",
  );
  await decideDiscard(page, () => reload.click(), true);
  await expect(drawer).toContainText("Rev 3");

  // 4. Contrast (light + dark), 320px + 640x400 zoom reflow, and forced-colors across Content type view & open Planning drawer
  await page
    .getByRole("button", { name: "Content type view", exact: true })
    .click();
  const planContrastSelectors = [
    ".calendar-workspace h3",
    ".calendar-workspace h4",
    ".calendar-workspace .button",
    ".calendar-workspace [data-format-item-id] h3",
    ".calendar-workspace label",
    ".calendar-workspace input",
    ".calendar-workspace select",
  ];
  expect(await auditContrastInPage(page, planContrastSelectors)).toEqual([]);
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await auditContrastInPage(page, planContrastSelectors)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  for (const [width, height] of [
    [320, 568],
    [640, 400],
  ] as const) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(
        (maxWidth) => document.documentElement.scrollWidth <= maxWidth,
        width,
      ),
      `Expected zero horizontal overflow in Content type view + open Plan drawer at ${width}px`,
    ).toBe(true);
  }

  await page.emulateMedia({ forcedColors: "active" });
  expect(
    await page
      .getByRole("button", { name: "Content type view", exact: true })
      .evaluate((el) => getComputedStyle(el).borderTopWidth),
  ).toBe("2px");
  await page.emulateMedia({ forcedColors: "none" });

  // 5. Switch to CLIENT -> strictly read-only, zero planning action buttons
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: clientUser.headers.cookie.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await openCalendarView(page);
  await expect(
    page.getByRole("button", { name: /Plan or review/ }),
  ).toHaveCount(0);
  await expect(page.getByText("Read-only readiness")).toBeVisible();
});

async function decideDiscard(
  page: Page,
  action: () => Promise<unknown>,
  accept = false,
  expected = "Discard unsaved calendar changes?",
) {
  let message = "";
  page.once("dialog", async (dialog) => {
    message = dialog.message();
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await action();
  expect(message).toBe(expected);
}
test("CONTENT-01J: calendar protects unsaved planning and feedback on navigation and workflow changes", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Calendar pending changes", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await setupUserSession(page, org.id, "OWNER");
  const now = new Date();
  const plannedAt = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), 15, 11),
  );
  const data = {
    ...draft,
    organizationId: org.id,
    createdBy: owner.id,
    plannedAt,
  };
  const item = await db.contentItem.create({ data });
  await db.contentItem.create({
    data: { ...data, title: "Feedback example", status: "REVIEW" },
  });
  await openCalendarView(page);
  const first = page.getByRole("button", {
    name: "Plan or review " + item.title,
  });
  const second = page.getByRole("button", {
    name: "Plan or review Feedback example",
  });
  await first.click();
  const drawer = page.getByRole("region", {
    name: /Planning and workflow controls for/,
  });
  const date = drawer.getByLabel("Planned date & time (UTC)");
  const original = await date.inputValue();
  await drawer.getByRole("button", { name: "Clear date" }).click();
  await expect(
    drawer.getByRole("button", { name: "Send to review" }),
  ).toBeDisabled();
  await first.click();
  await expect(date).toHaveValue("");
  await decideDiscard(page, () => second.click());
  await decideDiscard(page, () =>
    drawer.getByRole("button", { name: "Open in editor" }).click(),
  );
  await decideDiscard(page, () =>
    page.getByRole("button", { name: "Next month" }).click(),
  );
  await decideDiscard(page, () =>
    page.getByRole("button", { name: "Week", exact: true }).click(),
  );
  const platform = page.getByRole("combobox", {
    name: "Platform",
    exact: true,
  });
  await decideDiscard(page, () => platform.selectOption("YouTube"));
  await expect(platform).toHaveValue("");
  await decideDiscard(
    page,
    () =>
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Content library", exact: true })
        .click(),
    false,
    "Discard unsaved content changes?",
  );
  await expect(date).toHaveValue("");
  await drawer.getByRole("button", { name: "Discard changes" }).click();
  await expect(date).toHaveValue(original);
  await expect(
    drawer.getByRole("button", { name: "Send to review" }),
  ).toBeEnabled();
  await second.click();
  const ack = drawer.getByLabel(
    /Facts, rights, brand fit, and claims reviewed/,
  );
  await ack.check();
  const feedback = drawer.getByLabel("Return-to-draft feedback");
  await feedback.fill("Please verify the source");
  await expect(ack).not.toBeChecked();
  await expect(
    drawer.getByRole("button", { name: "Approve revision" }),
  ).toBeDisabled();
  await expect(
    drawer.getByRole("button", { name: "Save plan" }),
  ).toBeDisabled();
  await expect(
    drawer.getByRole("button", { name: "Return to draft", exact: true }),
  ).toBeEnabled();
  const close = drawer.getByRole("button", { name: "Close panel" });
  await decideDiscard(page, () => close.click());
  await expect(feedback).toHaveValue("Please verify the source");
  await decideDiscard(page, () => close.click(), true);
  await expect(drawer).toHaveCount(0);
  await second.click();
  await expect(feedback).toHaveValue("");
  await expect(ack).not.toBeChecked();
  expect(
    (await db.contentItem.findUniqueOrThrow({ where: { id: item.id } }))
      .plannedAt,
  ).toEqual(plannedAt);
  expect(
    await db.auditLog.count({
      where: { organizationId: org.id, action: "content.plan_updated" },
    }),
  ).toBe(0);
});

// Keep the outage active until the UI acknowledges it. A one-shot route
// can be consumed before the explicit verification read.
async function blockVerificationReads(page: Page, path: string) {
  const match = "**" + path;
  let reads = 0;
  const handler = (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    reads++;
    return route.abort("failed");
  };
  await page.route(match, handler);
  return async () => {
    await page.unroute(match, handler);
    expect(reads).toBeGreaterThan(0);
  };
}

async function startUncertainPlan(page: Page, workflow?: "DRAFT" | "REVIEW") {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Plan verification QA", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await setupUserSession(page, org.id, "OWNER");
  const now = new Date();
  const plannedAt = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), 15, 11),
  );
  const item = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      createdBy: owner.id,
      plannedAt,
      ...(workflow
        ? { status: workflow, platform: "Instagram", format: "Image" }
        : {}),
    },
  });
  await openCalendarView(page);
  await page
    .getByRole("button", { name: "Plan or review " + item.title })
    .click();
  const drawer = page.getByRole("region", {
    name: /Planning and workflow controls for/,
  });
  const value = plannedAt.toISOString().slice(0, 10) + "T14:20";
  const date = drawer.getByLabel("Planned date & time (UTC)");
  if (!workflow) await date.fill(value);
  const path = "/api/workspaces/" + org.id + "/content/" + item.id;
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "PATCH" && req.url().endsWith(path + "/plan"))
      writes.push(req.postData() ?? "");
  });
  return {
    item,
    drawer,
    date,
    value,
    path,
    writes,
    save: drawer.getByRole("button", { name: "Save plan", exact: true }),
    check: drawer.getByRole("button", { name: "Check saved plan" }),
    retry: drawer.getByRole("button", { name: "Retry save" }),
  };
}

test("CONTENT-01K: recover a committed plan after losing the response without repeating the write", async ({
  page,
}) => {
  const { item, path, drawer, save, check, writes, value, date } =
    await startUncertainPlan(page);
  await page.route(
    "**" + path + "/plan",
    async (route) => {
      const result = await route.fetch();
      expect(result.ok()).toBe(true);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await save.click();
  await expect(check).toBeVisible();
  await expect(date).toBeDisabled();
  await expect(
    drawer.getByRole("button", { name: "Send to review" }),
  ).toBeDisabled();
  await check.click();
  await expect(
    page.getByText("The saved plan matches your changes."),
  ).toBeVisible();
  await expect(drawer).toContainText("Rev 2");
  await expect(date).toHaveValue(value);
  expect(writes).toHaveLength(1);
  expect(
    await db.auditLog.count({
      where: { entityId: item.id, action: "content.plan_updated" },
    }),
  ).toBe(1);
});

test("CONTENT-01K: failed reads keep the plan locked and retry requires the unchanged original", async ({
  page,
}) => {
  const { path, drawer, save, check, retry, date, value, writes } =
    await startUncertainPlan(page);
  await page.route(
    "**" + path + "/plan",
    (route) => route.fulfill({ status: 503, json: {} }),
    { times: 1 },
  );
  await save.click();
  await expect(check).toBeVisible();
  const restoreReads = await blockVerificationReads(page, path);
  await check.click();
  await expect(drawer).toContainText("Unable to check the saved plan");
  await expect(retry).toHaveCount(0);
  await expect(date).toHaveValue(value);
  await restoreReads();
  await check.click();
  await expect(retry).toBeEnabled();
  expect(writes).toHaveLength(1);
  await retry.click();
  await expect(drawer).toContainText("Rev 2");
  expect(writes).toHaveLength(2);
  expect(writes[0]).toBe(writes[1]);
});

test("CONTENT-01K: incomplete success, conflicting edits and lost access never authorize a replay", async ({
  page,
}) => {
  const { path, item, drawer, save, check, retry, writes, date } =
    await startUncertainPlan(page);
  await page.route("**" + path + "/plan", (route) =>
    route.fulfill({ status: 200, json: {} }),
  );
  await save.click();
  await expect(check).toBeVisible();
  await db.contentItem.update({
    where: { id: item.id },
    data: { revision: { increment: 1 } },
  });
  await check.click();
  await expect(drawer).toContainText("different revision or plan");
  await expect(retry).toHaveCount(0);
  await expect(save).toBeDisabled();
  await decideDiscard(
    page,
    () => drawer.getByRole("button", { name: "Reload calendar" }).click(),
    true,
  );
  await expect(drawer).toContainText("Rev 2");
  await date.fill(item.plannedAt!.toISOString().slice(0, 10) + "T16:00");
  await save.click();
  await expect(check).toBeVisible();
  await page.route(
    "**" + path,
    (route) => route.fulfill({ status: 403, json: {} }),
    { times: 1 },
  );
  await check.click();
  await expect(
    page.getByText("Calendar access is no longer available."),
  ).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByText(item.title, { exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(2);
});

for (const [action, label, status, audit] of [
  ["review", "Send to review", "REVIEW", "content.review_requested"],
  ["approve", "Approve revision", "APPROVED", "content.approved"],
  ["reject", "Return to draft", "DRAFT", "content.rejected"],
] as const) {
  test(
    "CONTENT-01L: recover " +
      action +
      " after losing the response without replay",
    async ({ page }) => {
      const { path, item, drawer } = await startUncertainPlan(
        page,
        action === "review" ? "DRAFT" : "REVIEW",
      );
      const button = drawer.getByRole("button", { name: label, exact: true });
      if (action === "approve")
        await drawer
          .getByLabel(/Facts, rights, brand fit, and claims reviewed/)
          .check();
      if (action === "reject")
        await drawer
          .getByLabel("Return-to-draft feedback")
          .fill("Please verify the sources.");
      let posts = 0;
      await page.route("**" + path + "/" + action, async (route) => {
        posts++;
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        await route.abort("failed");
      });
      await button.click();
      const check = drawer.getByRole("button", {
        name: "Check workflow status",
      });
      await expect(check).toBeEnabled();
      await expect(button).toBeDisabled();
      if (action === "reject")
        await expect(drawer.getByLabel("Return-to-draft feedback")).toHaveValue(
          "Please verify the sources.",
        );
      await check.click();
      await expect(
        page.getByText("Current status confirmed: " + status + ".", {
          exact: false,
        }),
      ).toBeVisible();
      await expect(check).toHaveCount(0);
      expect(posts).toBe(1);
      expect(
        await db.auditLog.count({
          where: { entityId: item.id, action: audit },
        }),
      ).toBe(1);
    },
  );
}
test("CONTENT-01L: ambiguous approval never enables a retry on unchanged status", async ({
  page,
}) => {
  const { path, drawer } = await startUncertainPlan(page, "REVIEW");
  const approve = drawer.getByRole("button", { name: "Approve revision" });
  await drawer
    .getByLabel(/Facts, rights, brand fit, and claims reviewed/)
    .check();
  let posts = 0;
  await page.route("**" + path + "/approve", (route) => {
    posts++;
    return route.fulfill({ status: 200, json: {} });
  });
  await approve.click();
  const check = drawer.getByRole("button", { name: "Check workflow status" });
  const restoreReads = await blockVerificationReads(page, path);
  await check.click();
  await expect(drawer).toContainText("Unable to check the workflow status");
  await restoreReads();
  await check.click();
  await expect(drawer).toContainText("differs from the expected result");
  await expect(approve).toBeDisabled();
  await expect(drawer.getByRole("button", { name: /retry/i })).toHaveCount(0);
  expect(posts).toBe(1);
});

async function setupCampaignCalendar(page: Page, index: number) {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Campaign options QA", timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await setupUserSession(page, org.id, "OWNER");
  const ids = Array.from({ length: 102 }, () => randomUUID());
  await db.campaign.createMany({
    data: ids.map((id, i) => ({
      organizationId: org.id,
      id,
      name: "Calendar archive " + i,
      goal: "Fixture",
      audience: "QA",
      createdAt: new Date(Date.UTC(2020, 0, 1, 0, i)),
    })),
  });
  const now = new Date();
  const plannedAt = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), 15, 11),
  );
  const item = await db.contentItem.create({
    data: {
      ...draft,
      organizationId: org.id,
      createdBy: owner.id,
      plannedAt,
      campaignId: ids[index],
    },
  });
  await openCalendarView(page);
  const filter = page.getByRole("combobox", { name: "Campaign", exact: true });
  await expect(filter.locator("option")).toHaveCount(26);
  const open = page.getByRole("button", {
    name: "Plan or review " + item.title,
  });
  return { ids, item, plannedAt, filter, open };
}

test("Calendar campaign options: preserve the linked plan, retry safely and filter beyond 100", async ({
  page,
}) => {
  const { ids, item, plannedAt, filter, open } = await setupCampaignCalendar(
    page,
    0,
  );
  await open.click();
  const drawer = page.getByRole("region", {
    name: /Planning and workflow controls for/,
  });
  const assignment = drawer.getByLabel("Campaign assignment");
  await expect(assignment.locator("option:checked")).toHaveText(
    "Calendar archive 0",
  );
  const more = drawer.getByRole("button", { name: "Load more campaigns" });
  const route = "**/campaigns/directory/page?after=*";
  await page.route(
    route,
    (r) => r.fulfill({ status: 503, json: { message: "Unavailable" } }),
    { times: 1 },
  );
  await more.click();
  await expect(assignment).toHaveValue(ids[0]!);
  await drawer.getByRole("button", { name: "Retry more campaigns" }).click();
  await expect(assignment).toBeFocused();
  await expect(filter.locator("option")).toHaveCount(51);
  await page.route(
    route,
    (r) => r.fulfill({ status: 403, json: { message: "Denied" } }),
    { times: 1 },
  );
  await more.click();
  await expect(filter).toBeDisabled();
  await expect(filter.locator("option")).toHaveCount(1);
  await expect(assignment).not.toContainText("Calendar archive");
  const save = drawer.getByRole("button", { name: "Save plan", exact: true });
  await expect(save).toBeDisabled();
  await drawer.getByRole("button", { name: "Retry campaign options" }).click();
  await expect(assignment).toBeEnabled();
  await expect(assignment).toHaveValue(ids[0]!);
  for (let i = 0; i < 4; i++) await more.click();
  await expect(assignment.locator("option")).toHaveCount(103);
  await expect(filter.locator("option")).toHaveCount(103);
  await assignment.selectOption(ids[1]!);
  await save.click();
  await expect(
    page.getByText('Saved Rev 2 plan for "' + item.title + '".'),
  ).toBeVisible();
  const saved = await db.contentItem.findUniqueOrThrow({
    where: { id: item.id },
  });
  expect(saved.campaignId).toBe(ids[1]);
  expect(saved.plannedAt).toEqual(plannedAt);
  expect(saved.revision).toBe(2);
  const read = page.waitForRequest(
    (req) =>
      req.url().includes("/content/calendar?") &&
      new URL(req.url()).searchParams.get("campaignId") === ids[1],
  );
  await filter.selectOption(ids[1]!);
  await read;
  await expect(open).toBeVisible();
  await expect(filter).toHaveValue(ids[1]!);
});

test("Calendar campaign retry: revalidate both older selections before saving", async ({
  page,
}) => {
  const { ids, item, plannedAt, filter, open } = await setupCampaignCalendar(
    page,
    60,
  );
  await page.getByRole("button", { name: "Load more campaigns" }).click();
  const filtered = page.waitForResponse(
    (r) =>
      r.url().includes("/content/calendar?") &&
      new URL(r.url()).searchParams.get("campaignId") === ids[60],
  );
  await filter.selectOption(ids[60]!);
  await filtered;
  await open.click();
  const drawer = page.getByRole("region", {
    name: /Planning and workflow controls for/,
  });
  const assignment = drawer.getByLabel("Campaign assignment");
  await assignment.selectOption(ids[55]!);
  const date = drawer.getByLabel("Planned date & time (UTC)");
  const edited = plannedAt.toISOString().slice(0, 10) + "T14:20";
  await date.fill(edited);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().endsWith("/plan"))
      writes.push(r.postData() ?? "");
  });
  await page.route(
    "**/campaigns/directory/page?after=*",
    (r) => r.fulfill({ status: 400, json: { message: "Page unavailable" } }),
    { times: 1 },
  );
  await drawer.getByRole("button", { name: "Load more campaigns" }).click();
  const retry = drawer.getByRole("button", { name: "Retry campaign options" });
  const save = drawer.getByRole("button", { name: "Save plan", exact: true });
  await expect(retry).toBeVisible();
  await expect(save).toBeDisabled();
  await page.route(
    "**/campaigns/" + ids[55],
    (r) =>
      r.fulfill({
        json: {
          id: ids[55],
          organizationId: randomUUID(),
          name: "Wrong workspace",
          _count: { content: 0 },
        },
      }),
    { times: 1 },
  );
  const mismatch = page.waitForResponse((r) =>
    r.url().endsWith("/campaigns/" + ids[55]),
  );
  await retry.click();
  await mismatch;
  await expect(retry).toBeVisible();
  await expect(assignment).not.toContainText("Wrong workspace");
  await expect(save).toBeDisabled();
  await retry.click();
  await expect(assignment).toBeEnabled();
  await expect(assignment).toHaveValue(ids[55]!);
  await expect(filter).toHaveValue(ids[60]!);
  await expect(date).toHaveValue(edited);
  await expect(filter.locator("option")).toHaveCount(28);
  await drawer.getByRole("button", { name: "Load more campaigns" }).click();
  await expect(assignment.locator("option")).toHaveCount(51);
  expect(writes).toHaveLength(0);
  await save.click();
  await expect
    .poll(
      async () =>
        (await db.contentItem.findUniqueOrThrow({ where: { id: item.id } }))
          .campaignId,
    )
    .toBe(ids[55]);
  const saved = await db.contentItem.findUniqueOrThrow({
    where: { id: item.id },
  });
  expect(saved.plannedAt).toEqual(new Date(edited + ":00Z"));
  expect(saved.revision).toBe(2);
  expect(writes).toHaveLength(1);
});
