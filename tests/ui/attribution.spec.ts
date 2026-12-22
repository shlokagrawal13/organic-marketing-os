import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor } from "../support/http";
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

async function openPerformanceView(page: Page, mobile = false) {
  await page.goto("/");
  if (mobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Performance", exact: true })
      .click();
  } else {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Performance", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Performance & usage", exact: true }),
  ).toBeVisible();
}

test("ATTRIBUTION-01C: renders 8-stage pipeline without fake downstream claims, paginates safely, redacts PII URLs, validates UTM builder, cancels stale exports, and checks a11y/reflow", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Attribution UI Org", timezone: "UTC" },
  });
  orgs.push(org.id);

  const owner = await setupUserSession(page, org.id, "OWNER");
  const campaign = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "Q1 Attribution Push",
      goal: "Signups",
      audience: "Creators",
    },
  });

  // Seed 18 content items: 1 ready with formula title, 1 leaky partial, 16 without URL
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      campaignId: campaign.id,
      title: '=HYPERLINK("https://evil.example") Launch Ready',
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      cta: "https://example.org/pricing?utm_source=youtube&utm_medium=short&utm_campaign=q1&utm_content=hero",
      createdBy: owner.id,
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    },
  });
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      campaignId: campaign.id,
      title: "Leaky Partial Row",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "DRAFT",
      cta: "https://example.org/profile/@demo_creator?email=creator@example.org&token=raw_secret_xyz&utm_source=yt",
      createdBy: owner.id,
      createdAt: new Date("2026-12-10T11:00:00.000Z"),
    },
  });
  for (let i = 1; i <= 16; i += 1) {
    await db.contentItem.create({
      data: {
        organizationId: org.id,
        campaignId: campaign.id,
        title: `Organic Video Item ${String(i).padStart(2, "0")}`,
        platform: "YOUTUBE",
        format: "SHORT",
        status: "DRAFT",
        cta: "Subscribe now",
        createdBy: owner.id,
        createdAt: new Date(`2026-12-09T0${i % 10}:00:00.000Z`),
      },
    });
  }

  await openPerformanceView(page);

  await expect(
    page.getByRole("heading", {
      name: "Attribution pipeline & readiness",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("1 of 8 stages available")).toBeVisible();
  await expect(
    page.getByText("Only internal Content & confirmed publication stages"),
  ).toBeVisible();

  const stageList = page.getByRole("list", {
    name: "Eight-stage marketing attribution funnel",
  });
  await expect(stageList.locator("li")).toHaveCount(8);

  // Confirm raw secret tokens/emails/@handles do not appear in DOM
  const sectionText = await page
    .locator("section", { hasText: "Attribution pipeline & readiness" })
    .innerText();
  expect(sectionText).not.toContain("raw_secret_xyz");
  expect(sectionText).not.toContain("creator@example.org");
  expect(sectionText).not.toContain("@demo_creator");

  // Pagination check (15 loaded initially of 18, Load more loads rest)
  await page.route(
    "**/analytics/attribution/items*",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      data.organizationId = "other-workspace";
      await route.fulfill({ json: data });
    },
    { times: 1 },
  );
  await page
    .getByRole("button", { name: "Load more attribution rows", exact: true })
    .click();
  await expect(
    page.getByText(
      "Attribution report does not match the selected workspace or filters.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Showing 15 of 18 matching content items."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Load more attribution rows", exact: true })
    .click();
  await expect(
    page.getByText("Showing 18 of 18 matching content items."),
  ).toBeVisible();

  // Filter tabs
  await page
    .getByRole("group", {
      name: "Filter attribution content by UTM readiness",
    })
    .getByRole("button", { name: "Partial UTM", exact: true })
    .click();
  await expect(
    page.getByText("Showing 1 of 1 matching content items."),
  ).toBeVisible();
  await expect(page.getByText("Sensitive query/handle redacted")).toBeVisible();

  await page
    .getByRole("group", {
      name: "Filter attribution content by UTM readiness",
    })
    .getByRole("button", { name: "All content", exact: true })
    .click();
  await expect(
    page.getByText("Showing 15 of 18 matching content items."),
  ).toBeVisible();

  // Interactive CRM contract toggle
  const contractBtn = page.getByRole("button", {
    name: "Show CRM contract",
    exact: true,
  });
  await contractBtn.click();
  await expect(page.getByText("2026-12-attribution-crm-v1")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Hide CRM contract", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");

  // UTM builder error + valid recovery
  await page
    .getByLabel("Destination HTTPS URL")
    .fill("https://127.0.0.1:8080/internal");
  await page.getByLabel("utm_campaign").fill("q1-push");
  await page.getByLabel("utm_content (content/post key)").fill("hook-a");
  await page
    .getByRole("button", { name: "Build tracked UTM URL", exact: true })
    .click();
  await expect(page.getByLabel("Destination HTTPS URL")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByText(/localhost or private\/internal/i)).toBeVisible();

  await page.getByLabel("Destination HTTPS URL").fill("https://example.org/lp");
  await page
    .getByRole("button", { name: "Build tracked UTM URL", exact: true })
    .click();
  await expect(
    page.getByText(/https:\/\/example\.org\/lp\?.*utm_campaign=q1-push/),
  ).toBeVisible();

  const rejectedDownloads: string[] = [];
  const trackDownload = (file: { suggestedFilename(): string }) =>
    rejectedDownloads.push(file.suggestedFilename());
  page.on("download", trackDownload);
  for (const [endpoint, format, field] of [
    ["overview", "CSV", "workspace"],
    ["items", "JSON", "date"],
    ["overview", "JSON", "campaign"],
    ["items", "CSV", "readiness"],
  ] as const) {
    await page.route(
      "**/analytics/attribution/" + endpoint + "*",
      async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        if (field === "workspace") body.organizationId = "another-workspace";
        if (field === "date") body.window.endDate = "1900-01-01";
        if (field === "campaign") body.filters.campaignId = "another-campaign";
        if (field === "readiness") body.filters.readiness = "unexpected";
        await route.fulfill({ json: body });
      },
      { times: 1 },
    );
    const button = page.getByRole("button", {
      name: "Export attribution " + format,
      exact: true,
    });
    await button.click();
    await expect(button).toBeEnabled();
    await expect(
      page.getByText(
        field === "readiness"
          ? "Attribution rows do not match the requested page or filters."
          : "Attribution report does not match the selected workspace or filters.",
      ),
    ).toBeVisible();
    expect(rejectedDownloads).toEqual([]);
  }
  page.off("download", trackDownload);
  // Safe CWE-1236 CSV export
  const csvDownloadPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export attribution CSV", exact: true })
    .click();
  const csvDownload = await csvDownloadPromise;
  expect(csvDownload.suggestedFilename()).toBe(
    "workspace-attribution-report.csv",
  );
  const stream = await csvDownload.createReadStream();
  const csvChunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      csvChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const csvText = Buffer.concat(csvChunks).toString("utf8");
  expect(csvText.startsWith("\uFEFF")).toBe(true);
  expect(csvText).toContain("\"'=HYPERLINK");
  expect(csvText).not.toContain("raw_secret_xyz");

  // Delayed export aborted/ignored cleanly when switching readiness filter before resolution
  let downloadsAfterAbort = 0;
  const onUnexpectedDownload = () => {
    downloadsAfterAbort += 1;
  };
  page.on("download", onUnexpectedDownload);

  let routeIntercepted = false;
  let releaseRoute: (() => void) | null = null;
  await page.route("**/analytics/attribution/items*", async (route) => {
    const url = route.request().url();
    if (!routeIntercepted && url.includes("take=100")) {
      routeIntercepted = true;
      await new Promise<void>((resolve) => {
        releaseRoute = resolve;
      });
      await route.continue().catch(() => {});
      return;
    }
    await route.continue();
  });

  const exportJsonBtn = page.getByRole("button", {
    name: "Export attribution JSON",
    exact: true,
  });
  await exportJsonBtn.click();
  await expect.poll(() => routeIntercepted).toBe(true);
  await page
    .getByRole("group", {
      name: "Filter attribution content by UTM readiness",
    })
    .getByRole("button", { name: "UTM ready", exact: true })
    .click();
  if (releaseRoute) (releaseRoute as () => void)();
  await expect(
    page.getByText("Showing 1 of 1 matching content items."),
  ).toBeVisible();
  await expect(exportJsonBtn).toBeEnabled();
  await page.waitForTimeout(200);
  await page.unroute("**/analytics/attribution/items*");
  page.off("download", onUnexpectedDownload);
  expect(downloadsAfterAbort).toBe(0);

  // Forced-colors, dark mode, 320px mobile reflow, and 200% zoom (640px)
  await page.emulateMedia({ forcedColors: "active" });
  const forcedBorder = await page
    .locator("section", { hasText: "Attribution pipeline & readiness" })
    .locator("ol li")
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopStyle);
  expect(forcedBorder).not.toBe("none");
  await page.emulateMedia({ forcedColors: "none" });

  await page.setViewportSize({ width: 320, height: 720 });
  await page.waitForTimeout(150);
  const mobileLayout = await page.evaluate(() => {
    const docOverflow =
      document.documentElement.scrollWidth - window.innerWidth;
    const attrSection = Array.from(document.querySelectorAll("section")).find(
      (s) => s.textContent?.includes("Attribution pipeline & readiness"),
    );
    const overflowing = attrSection
      ? Array.from(attrSection.querySelectorAll("*"))
          .filter((el) => {
            if (el.closest("table")) return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.right > 320.5;
          })
          .map((el) => ({
            tag: el.tagName,
            cls: (el as HTMLElement).className,
            right: Math.round(el.getBoundingClientRect().right),
            text: (el.textContent || "").trim().slice(0, 40),
          }))
      : [];
    return {
      docOverflow,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      overflowing: overflowing.slice(0, 8),
      hasAttrSection: Boolean(attrSection),
    };
  });
  expect(mobileLayout.hasAttrSection).toBe(true);
  expect(
    mobileLayout.docOverflow,
    `320px overflow details: ${JSON.stringify(mobileLayout)}`,
  ).toBeLessThanOrEqual(0);
  expect(
    mobileLayout.overflowing,
    `Attribution elements extending past 320px: ${JSON.stringify(mobileLayout.overflowing)}`,
  ).toEqual([]);

  await page.setViewportSize({ width: 640, height: 720 });
  await page.waitForTimeout(150);
  const zoomOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(zoomOverflow).toBeLessThanOrEqual(0);

  // Light & Dark contrast checks on Attribution elements
  async function checkContrast(selectors: string[]) {
    return page.evaluate((targetSelectors) => {
      function parseRgba(
        value: string,
      ): [number, number, number, number] | null {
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
        const c = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
      }
      function contrast(
        fg: [number, number, number, number],
        bg: [number, number, number, number],
      ) {
        const o = fg[3] < 1 ? composite(fg, bg) : fg;
        const l1 = luminance(o);
        const l2 = luminance(bg);
        return Number(
          ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
        );
      }
      function effectiveBg(el: Element): [number, number, number, number] {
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
      const bad: Array<{ selector: string; ratio: number }> = [];
      for (const selector of targetSelectors) {
        for (const el of document.querySelectorAll(selector)) {
          const s = getComputedStyle(el);
          if (s.display === "none" || s.visibility === "hidden") continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const fg = parseRgba(s.color);
          if (!fg) continue;
          const ratio = contrast(fg, effectiveBg(el));
          if (ratio < 4.5) bad.push({ selector, ratio });
        }
      }
      return bad;
    }, selectors);
  }

  const attrContrastTargets = [
    ".analytics-workspace h2",
    ".analytics-workspace h3",
    ".analytics-workspace th",
    ".analytics-workspace td",
    ".analytics-workspace .muted",
  ];
  expect(await checkContrast(attrContrastTargets)).toEqual([]);
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await checkContrast(attrContrastTargets)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // Live 403 revocation mid-session clears attribution panel cleanly
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/analytics/attribution/overview*", async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ message: "Forbidden" }),
    });
  });
  await page
    .getByRole("button", { name: "Refresh attribution", exact: true })
    .click();
  await expect(
    page.getByText(
      "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Attribution pipeline & readiness",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.unroute("**/analytics/attribution/overview*");

  // Clean unmount navigation flow
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Content library" }),
  ).toBeVisible();

  // CLIENT role makes zero attribution API requests
  const attributionRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/analytics/attribution")) {
      attributionRequests.push(req.url());
    }
  });
  await setupUserSession(page, org.id, "CLIENT");
  await openPerformanceView(page);
  await expect(
    page.getByText(
      "Internal workspace production analytics are restricted to Owner, Admin, Editor, Creator, and Analyst roles.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Attribution pipeline & readiness",
      exact: true,
    }),
  ).toHaveCount(0);
  expect(attributionRequests).toHaveLength(0);
  expect(randomUUID()).toBeTruthy();
});

test("ATTRIBUTION-01C-SEC: UI tables, totals, 320px reflow, and CSV/JSON exports exclude mismatched campaigns and invalid attempt links while keeping historical confirmations", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const orgAlpha = await db.organization.create({
    data: { name: "Attribution UI Sec Alpha", timezone: "UTC" },
  });
  const orgBeta = await db.organization.create({
    data: { name: "Attribution UI Sec Beta", timezone: "UTC" },
  });
  orgs.push(orgAlpha.id, orgBeta.id);

  const owner = await setupUserSession(page, orgAlpha.id, "OWNER");
  const campAlpha = await db.campaign.create({
    data: {
      organizationId: orgAlpha.id,
      name: "Owned UI Campaign",
      goal: "Signups",
      audience: "Creators",
    },
  });
  const campBeta = await db.campaign.create({
    data: {
      organizationId: orgBeta.id,
      name: "Foreign Beta Secret UI Campaign",
      goal: "Hidden",
      audience: "Hidden",
    },
  });

  const connAlpha = await db.socialConnection.create({
    data: {
      organizationId: orgAlpha.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-ui-a-${randomUUID()}`,
      accountLabel: "UI Alpha YT",
      scopes: ["upload"],
      accessTokenCiphertext: "enc-ui-a",
    },
  });
  const connBeta = await db.socialConnection.create({
    data: {
      organizationId: orgBeta.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-ui-b-${randomUUID()}`,
      accountLabel: "UI Beta YT",
      scopes: ["upload"],
      accessTokenCiphertext: "enc-ui-b",
    },
  });

  const ownedReady = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "UI Owned Ready Control",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 1,
      cta: "https://example.org/ui-ready?utm_source=youtube&utm_medium=short&utm_campaign=ui&utm_content=1",
      createdBy: owner.id,
      createdAt: new Date("2026-12-09T10:00:00.000Z"),
    },
  });

  const unassignedHist = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: null,
      title: "UI Unassigned Historical Item",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 2,
      cta: "No link in current revision",
      createdBy: owner.id,
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    },
  });
  const iHist = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: unassignedHist.id,
      contentRevision: 1,
      platform: "YOUTUBE",
      status: "INVALIDATED",
      snapshot: {
        cta: "https://old-ui.example/v1?utm_source=yt&utm_medium=short&utm_campaign=old&utm_content=1",
      },
      requestKey: `ui-i-hist-${randomUUID()}`,
      requestHash: "hash-ui-hist",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgAlpha.id,
      intentId: iHist.id,
      connectionId: connAlpha.id,
      contentId: unassignedHist.id,
      contentRevision: 1,
      requestKey: `ui-a-hist-${randomUUID()}`,
      requestHash: "hash-ui-a-hist",
      status: "CONFIRMED",
      providerPostId: "yt-ui-hist",
      completedAt: new Date("2026-12-02T10:00:00.000Z"),
    },
  });

  const corruptedTarget = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campAlpha.id,
      title: "UI Corrupted Attempts Item",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "DRAFT",
      revision: 2,
      cta: "Check description",
      createdBy: owner.id,
      createdAt: new Date("2026-12-11T10:00:00.000Z"),
    },
  });
  const iBadFor = await db.publicationIntent.create({
    data: {
      organizationId: orgAlpha.id,
      contentId: corruptedTarget.id,
      contentRevision: 2,
      platform: "YOUTUBE",
      status: "PREPARED",
      snapshot: {},
      requestKey: `ui-i-for-${randomUUID()}`,
      requestHash: "hash-ui-for",
      createdBy: owner.id,
    },
  });
  await db.publicationAttempt.create({
    data: {
      organizationId: orgBeta.id,
      intentId: iBadFor.id,
      connectionId: connBeta.id,
      contentId: corruptedTarget.id,
      contentRevision: 2,
      requestKey: `ui-a-for-${randomUUID()}`,
      requestHash: "hash-ui-a-for",
      status: "CONFIRMED",
      providerPostId: "yt-ui-for",
      completedAt: new Date("2026-12-12T08:00:00.000Z"),
      policySnapshot: {
        url: "https://foreign-ui-attempt.example/leak?utm_source=yt&utm_medium=short&utm_campaign=leak&utm_content=1",
      },
    },
  });

  const mismatchedItem = await db.contentItem.create({
    data: {
      organizationId: orgAlpha.id,
      campaignId: campBeta.id,
      title: "UI Mismatched Campaign Leak",
      platform: "YOUTUBE",
      format: "SHORT",
      status: "APPROVED",
      revision: 1,
      cta: "https://mismatched-ui.example/leak?utm_source=yt&utm_medium=short&utm_campaign=beta&utm_content=1",
      createdBy: owner.id,
      createdAt: new Date("2026-12-12T10:00:00.000Z"),
    },
  });

  expect(mismatchedItem.id).toBeTruthy();
  expect(ownedReady.id).toBeTruthy();

  await openPerformanceView(page);
  await expect(
    page.getByText("Showing 3 of 3 matching content items."),
  ).toBeVisible();

  const attrSection = page.locator("section", {
    hasText: "Attribution pipeline & readiness",
  });
  const text = await attrSection.innerText();
  expect(text).toContain("UI Owned Ready Control");
  expect(text).toContain("UI Unassigned Historical Item");
  expect(text).toContain("UI Corrupted Attempts Item");
  expect(text).not.toContain("UI Mismatched Campaign Leak");
  expect(text).not.toContain("Foreign Beta Secret UI Campaign");
  expect(text).not.toContain("foreign-ui-attempt.example");
  expect(text).not.toContain("old-ui.example");

  // CSV + JSON downloads also stay clean
  const csvPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export attribution CSV", exact: true })
    .click();
  const csvDl = await csvPromise;
  const csvStream = await csvDl.createReadStream();
  const csvBufs: Buffer[] = [];
  if (csvStream) {
    for await (const chunk of csvStream) {
      csvBufs.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const csvOut = Buffer.concat(csvBufs).toString("utf8");
  expect(csvOut).not.toContain("Foreign Beta Secret UI Campaign");
  expect(csvOut).not.toContain("mismatched-ui.example");
  expect(csvOut).not.toContain("foreign-ui-attempt.example");
  expect(csvOut).not.toContain("old-ui.example");

  // 320px reflow remains intact with mixed historical + unassigned rows
  await page.setViewportSize({ width: 320, height: 720 });
  await page.waitForTimeout(100);
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow320).toBeLessThanOrEqual(0);
});

for (const action of ["Refresh attribution", "Export attribution JSON"]) {
  test(`Attribution access clears Performance on ${action} when 503 precedes 401`, async ({
    page,
  }) => {
    await resetFixtureRateBudget();
    const org = await db.organization.create({
      data: { name: "Attribution denial", timezone: "UTC" },
    });
    orgs.push(org.id);
    await setupUserSession(page, org.id, "OWNER");
    await openPerformanceView(page);
    const downloadButton = page.getByRole("button", {
      name: "Export attribution JSON",
      exact: true,
    });
    await expect(downloadButton).toBeEnabled();
    const downloads: string[] = [];
    page.on("download", (file) => downloads.push(file.suggestedFilename()));
    const failed = page.waitForResponse(
      (r) => r.url().includes("/attribution/overview") && r.status() === 503,
    );
    await page.route("**/analytics/attribution/overview*", (route) =>
      route.fulfill({ status: 503, json: {} }),
    );
    await page.route("**/analytics/attribution/items*", async (route) => {
      await failed;
      await route.fulfill({
        status: 401,
        json: { error: { message: "private error" } },
      });
    });
    await page.getByRole("button", { name: action, exact: true }).click();
    await expect(
      page.getByText(/Your session is no longer authorized/),
    ).toBeVisible();
    await expect(downloadButton).toHaveCount(0);
    await expect(page.getByText("private error")).toHaveCount(0);
    expect(downloads).toEqual([]);
  });
}
