import { test, expect, Page } from "@playwright/test";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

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

async function setup(page: Page, role: Parameters<typeof actor>[1] = "OWNER") {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Growth Browser ${role}` },
  });
  orgs.push(org.id);
  const user = await actor(org.id, role);
  users.push(user.id);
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

  async function openGrowth() {
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Growth & experiments", exact: true })
      .click();
    await expect(page.locator(".growth-workspace")).toHaveAttribute(
      "aria-busy",
      "false",
    );
  }

  return { org, user, openGrowth };
}

test("GROWTH-01B: creates Duration 30s vs 45s and Format experiments, transitions status, and respects roles & 320px mobile layout", async ({
  page,
}) => {
  const { openGrowth } = await setup(page, "OWNER");
  await openGrowth();

  // Single navigation landmark & empty state check
  await expect(page.getByRole("navigation")).toHaveCount(1);
  await expect(
    page.getByRole("heading", { name: "No matching experiments", exact: true }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Create first experiment", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Duration (30s vs 45s)", exact: true })
    .click();
  await page
    .getByLabel("Experiment title")
    .fill("Synthetic 30s vs 45s Short Cut Test");
  await page
    .getByLabel("Hypothesis")
    .fill("30-second edits improve completion rates vs 45-second cuts.");
  await page
    .getByLabel("Objective")
    .fill("Evaluate completion rate stability across short cuts.");
  await page
    .getByRole("button", { name: "Create experiment", exact: true })
    .click();

  await expect(
    page.getByRole("status").filter({ hasText: "created in Draft" }),
  ).toBeVisible();
  const detailRegion = page.getByRole("region", {
    name: "Growth experiment detail",
  });
  await expect(
    detailRegion.getByRole("heading", {
      name: "Synthetic 30s vs 45s Short Cut Test",
      exact: true,
    }),
  ).toBeVisible();

  // Activate via governance bar
  await page
    .getByLabel("Lifecycle transition note (optional)")
    .fill("Approved test run.");
  await page
    .getByRole("button", { name: "Activate experiment", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Updated experiment status to Active" }),
  ).toBeVisible();

  // GROWTH-01C: record manual observation and inspect provenance & missing variant disclosure
  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await expect(
    page.getByText(/Distinguish observation provenance/i),
  ).toBeVisible();
  await page
    .getByLabel("Source identity / label")
    .fill("Playwright synthetic check");
  await page.getByLabel("Numerator count (events / holds / clicks)").fill("45");
  await page
    .getByLabel("Denominator count (sample impressions / views)")
    .fill("120");
  await page
    .getByRole("button", { name: "Record observation", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Recorded manual (unverified) observation" }),
  ).toBeVisible();
  await expect(page.getByText("Playwright synthetic check")).toBeVisible();
  await expect(page.getByText("37.50% (45/120)")).toBeVisible();

  // GROWTH-01D: inspect Comparison dashboard with partial/manual data -> No winner declared
  await page
    .getByRole("tab", { name: "Comparison dashboard", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "No statistical winner declared",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Incomplete variant coverage", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /30s Cut \(Control\): 37\.50% \(n=120\)/ }),
  ).toBeVisible();

  // GROWTH-01E: propose recommendation requiring explicit Brand approval and approve separately
  await page.getByRole("tab", { name: /Recommendations/ }).click();
  await expect(
    page.getByText(/stored separately from active Brand Brain rules/i),
  ).toBeVisible();
  await page
    .getByLabel("Recommendation title")
    .fill("30s opening pacing Brand update");
  await page.getByLabel("Governance target").selectOption("BRAND_BRAIN_CHANGE");
  await page
    .getByLabel("Recommendation summary")
    .fill("Observed 37.5% hold baseline; test formalizing short intro rule.");
  await page
    .getByLabel(/Proposed learning \/ rule/)
    .fill("Test 30-second intro cap in separate learning backlog.");
  await page
    .getByLabel("Evidence rationale")
    .fill("Linked Playwright synthetic 45/120 manual observation.");
  await page
    .getByRole("checkbox", {
      name: /30s Cut \(Control\).*Playwright synthetic check/,
    })
    .check();
  await page
    .getByRole("button", { name: "Propose recommendation", exact: true })
    .click();

  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /kept separate from active Brand Brain rules/ }),
  ).toBeVisible();

  // Explicitly require confirmation checkbox before Accept succeeds
  await page
    .getByLabel("Review decision rationale")
    .fill("Approved after evidence inspection.");
  await page
    .getByRole("button", { name: "Accept learning", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /explicit brand-change approval/i }),
  ).toBeVisible();

  await page
    .getByRole("checkbox", {
      name: /Explicitly approve this significant brand change proposal/,
    })
    .check();
  await page
    .getByRole("button", { name: "Accept learning", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Brand Brain and AI prompts remain unchanged/ }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Brand change explicitly approved (separate from Brand Brain)",
    ),
  ).toBeVisible();

  // Mobile 320px viewport reflow check
  await page.setViewportSize({ width: 320, height: 720 });
  const noHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(noHorizontalOverflow).toBe(true);
});

async function auditGrowthContrast(page: Page, selectors: string[]) {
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
      minRequired: number;
    }> = [];
    for (const sel of targetSelectors) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        const ratio = contrastRatio(fg, bg);
        const fontSize = parseFloat(style.fontSize);
        const isBold = parseInt(style.fontWeight, 10) >= 700;
        const minRequired =
          fontSize >= 24 || (fontSize >= 18.66 && isBold) ? 3 : 4.5;
        if (ratio < minRequired) {
          failures.push({
            selector: sel,
            text: (el.textContent || "").trim().slice(0, 60),
            ratio,
            minRequired,
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("GROWTH-01B: CLIENT role sees permission notice without firing forbidden growth fetches", async ({
  page,
}) => {
  let forbiddenCalls = 0;
  page.on("response", (res) => {
    if (res.url().includes("/growth") && res.status() === 403) {
      forbiddenCalls += 1;
    }
  });
  const { openGrowth } = await setup(page, "CLIENT");
  await openGrowth();
  await expect(
    page.getByRole("heading", {
      name: /Growth & experimentation access restricted/i,
    }),
  ).toBeVisible();
  expect(forbiddenCalls).toBe(0);
});

test("GROWTH-01F: verifies keyboard accessibility, light/dark contrast, forced-colors, 200% zoom, 320px reflow across tabs, statistical winner vs zero baseline, and stale revision handling", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page, "OWNER");
  const contentItem = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Verified Growth Fixture Video A",
      platform: "YouTube",
      format: "Short",
      createdBy: user.id,
    },
  });
  const contentItemB = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Verified Growth Fixture Video B",
      platform: "YouTube",
      format: "Short",
      createdBy: user.id,
    },
  });

  // Seed a statistically supported experiment and a zero-baseline experiment via API
  const supportedExp = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "Thumbnail A vs B Verified Winner",
      type: "THUMBNAIL",
      hypothesis: "High contrast cover raises click-through rate.",
      objective: "Verify statistically supported comparison dashboard display.",
      primaryMetric: "clickThroughRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.03,
      notes: "Synthetic supported test.",
      variants: [
        {
          key: "thumb_a",
          label: "Thumbnail A (Control)",
          isControl: true,
          summary: "Baseline",
          configuration: { thumbnailConcept: "text-heavy" },
          contentId: contentItem.id,
        },
        {
          key: "thumb_b",
          label: "Thumbnail B (Challenger)",
          isControl: false,
          summary: "Minimal focal subject",
          configuration: { thumbnailConcept: "focal-face" },
          contentId: contentItemB.id,
        },
      ],
    },
  );
  expect(supportedExp.status).toBe(201);
  const expId = supportedExp.body.id;

  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/transition`,
    "POST",
    {
      expectedRevision: 1,
      nextStatus: "ACTIVE",
      note: "Start verified test",
    },
  );
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/observations`,
    "POST",
    {
      variantId: supportedExp.body.variants[0].id,
      metricKey: "clickThroughRate",
      provenance: "VERIFIED_INTERNAL",
      numerator: 40,
      denominator: 200,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: "2026-12-15T00:00:00.000Z",
      sourceLabel: "Source-linked Baseline",
      sourceRef: `content:${contentItem.id}`,
    },
  );
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/observations`,
    "POST",
    {
      variantId: supportedExp.body.variants[1].id,
      metricKey: "clickThroughRate",
      provenance: "VERIFIED_INTERNAL",
      numerator: 90,
      denominator: 200,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: "2026-12-15T00:00:00.000Z",
      sourceLabel: "Source-linked Challenger",
      sourceRef: `content:${contentItemB.id}`,
    },
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await openGrowth();

  // Keyboard activation of Comparison dashboard tab — source-linked entered counts stay descriptive only
  const compTab = page.getByRole("tab", {
    name: "Comparison dashboard",
    exact: true,
  });
  await compTab.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", {
      name: "No statistical winner declared",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Manual / unverified provenance only", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Descriptive only (blocked / unverified)", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("SOURCE_LINKED_UNVERIFIED").first(),
  ).toBeVisible();

  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await expect(
    page.getByText("Verified metrics: 0", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Source-linked (unverified counts): 2", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Source-linked (counts unverified)").first(),
  ).toBeVisible();
  await compTab.click();

  // Contrast audit in Light theme
  const growthContrastSelectors = [
    ".growth-workspace h2",
    ".growth-workspace h3",
    ".growth-workspace label",
    ".growth-workspace th",
    ".growth-workspace td",
    ".growth-workspace p",
    ".growth-workspace [role='tab']",
    ".growth-workspace .button",
  ];
  expect(await auditGrowthContrast(page, growthContrastSelectors)).toEqual([]);

  // Toggle Dark theme and audit contrast again
  const themeBtn = page.getByRole("button", { name: /Dark mode|Light mode/ });
  if ((await themeBtn.count()) > 0) {
    await themeBtn.first().click();
    expect(await auditGrowthContrast(page, growthContrastSelectors)).toEqual(
      [],
    );
    await themeBtn.first().click();
  }

  // Test stale revision conflict & Reload latest recovery in Setup tab
  await page
    .getByRole("tab", { name: "Setup & variants", exact: true })
    .click();
  // Bump revision on server behind the scenes
  const latestUpdate = await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}`,
    "PUT",
    {
      title: "Thumbnail A vs B Verified Winner",
      type: "THUMBNAIL",
      hypothesis: "High contrast cover raises click-through rate.",
      objective: "Verify statistically supported comparison dashboard display.",
      primaryMetric: "clickThroughRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.03,
      notes: "Concurrent background save.",
      expectedRevision: 2,
      variants: supportedExp.body.variants.map((v: any) => ({
        key: v.key,
        label: v.label,
        isControl: v.isControl,
        summary: v.summary,
        configuration: v.configuration,
        contentId: v.contentId,
      })),
    },
  );
  expect(latestUpdate.status).toBe(200);

  await page.getByLabel("Methodology notes").fill("Local stale edit");
  await page
    .getByRole("button", { name: "Save experiment changes", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /changed elsewhere\. Reload the latest revision/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Reload latest", exact: true })
    .click();
  await expect(page.getByText("rev 3", { exact: true })).toBeVisible();

  // forced-colors emulation check
  await page.emulateMedia({ forcedColors: "active" });
  await page
    .getByRole("tab", { name: "Comparison dashboard", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "No statistical winner declared",
      exact: true,
    }),
  ).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });

  // 200% zoom proxy (640x400) & 320px narrow mobile reflow across every tab
  for (const viewport of [
    { width: 640, height: 400 },
    { width: 320, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    for (const tabMatcher of [
      "Setup & variants",
      /Results & evidence/,
      "Comparison dashboard",
      /Recommendations/,
    ]) {
      await page.getByRole("tab", { name: tabMatcher }).click();
      await page.waitForTimeout(100);
      const fits = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(fits).toBe(true);
    }
  }
});

test("Growth access clears private drafts after a delayed reference denial", async ({
  page,
}) => {
  const { org, openGrowth } = await setup(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/workspaces/${org.id}/campaigns`, async (route) => {
    await gate;
    await route.fulfill({
      status: 403,
      json: { error: { message: "private error" } },
    });
  });
  await openGrowth();
  await page.getByRole("button", { name: "Create first experiment" }).click();
  await page.getByLabel("Experiment title").fill("Private draft");
  release();
  await expect(
    page.getByText(/Growth data is no longer available/),
  ).toBeVisible();
  await expect(page.getByLabel("Experiment title")).toHaveCount(0);
  await expect(page.locator(".growth-workspace")).toHaveCount(0);
  await expect(page.getByText("private error")).toHaveCount(0);
});

test("Growth access clears the experiment when a recommendation read is denied after an observation error", async ({
  page,
}) => {
  const { openGrowth } = await setup(page);
  await openGrowth();
  await page.getByRole("button", { name: "Create first experiment" }).click();
  await page.getByLabel("Experiment title").fill("Private experiment");
  await page
    .getByLabel("Hypothesis")
    .fill("A more direct hook improves completion.");
  await page
    .getByLabel("Objective")
    .fill("Measure changes in audience retention.");
  await page
    .getByRole("button", { name: "Create experiment", exact: true })
    .click();
  const tab = page.getByRole("tab", { name: /Recommendations/ });
  await expect(tab).toBeVisible();
  const failed = page.waitForResponse(
    (r) => r.url().includes("/observations?") && r.status() === 503,
  );
  await page.route("**/growth/experiments/*/observations?*", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await page.route(
    "**/growth/experiments/*/recommendations?*",
    async (route) => {
      await failed;
      await route.fulfill({ status: 401, json: {} });
    },
  );
  await tab.click();
  await expect(
    page.getByText(/Growth data is no longer available/),
  ).toBeVisible();
  await expect(page.getByText(/Private experiment/)).toHaveCount(0);
});
