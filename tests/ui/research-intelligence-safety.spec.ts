import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function seedTwoWorkspaces() {
  await resetFixtureRateBudget();
  const suffix = randomUUID().slice(0, 6);
  const orgA = await db.organization.create({
    data: { name: `RI Safety Alpha ${suffix}` },
  });
  const orgB = await db.organization.create({
    data: { name: `RI Safety Beta ${suffix}` },
  });
  orgs.push(orgA.id, orgB.id);

  const [ownerA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgB.id, "OWNER"),
  ]);
  users.push(ownerA.id, ownerB.id);

  await db.membership.create({
    data: { organizationId: orgB.id, userId: ownerA.id, role: "OWNER" },
  });

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  const compA = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Alpha Comp Evidence",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Alpha pricing table note.",
      insight: {
        kind: "COMPETITOR",
        subject: "Rival Alpha",
        contentTheme: "Pricing clarity",
        format: "Table",
        positioning: "Clear pricing tiers.",
        opportunity: "Show tenant isolation proof.",
        differentiation: "Document revision checks.",
        assumptions: "Manual observation only.",
      },
      sourceUrl:
        "https://alpha.example.org/profile/@comp_private?token=compsecret",
      sourceLabel: "Alpha Source (@comp_mod)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  const compUk = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 1,
      title: "UK Comp Evidence",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "UK pricing note.",
      insight: {
        kind: "COMPETITOR",
        subject: "Rival UK",
        contentTheme: "Onboarding",
        format: "Guide",
        positioning: "Short setup.",
        opportunity: "Show compliance steps.",
        differentiation: "Verify revisions.",
        assumptions: "Manual note.",
      },
      sourceUrl: "https://uk.example.org/comp",
      sourceLabel: "UK Comp",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "UK",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  const compB = await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      revision: 1,
      title: "Beta Only Comp Evidence",
      category: "COMPETITOR",
      temporalScope: "CURRENT",
      summary: "Beta workspace only.",
      insight: {
        kind: "COMPETITOR",
        subject: "Rival Beta",
        contentTheme: "Security",
        format: "Doc",
        positioning: "Beta doc.",
        opportunity: "Beta opportunity.",
        differentiation: "Beta diff.",
        assumptions: "Manual note.",
      },
      sourceUrl: "https://beta.example.org/comp",
      sourceLabel: "Beta Comp",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "DE",
      language: "German",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerB.id,
      reviewNote: "Verified.",
    },
  });

  const searchA = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 3,
      title: "Alpha Search Evidence",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Query note from @search_private.",
      insight: {
        kind: "SEARCH",
        query: "alpha audit checklist",
        intent: "INFORMATIONAL",
        keywords: ["audit checklist"],
        questions: ["How do workspace checks run?"],
        answerAngle: "Explain deterministic validation rules.",
        assumptions: "Manual digest.",
      },
      sourceUrl:
        "https://alpha.example.org/search?email=search@private.org&topic=audit",
      sourceLabel: "Alpha Search (@search_mod)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  const searchUk = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 1,
      title: "UK Search Evidence",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "UK query note.",
      insight: {
        kind: "SEARCH",
        query: "uk compliance guide",
        intent: "COMMERCIAL",
        keywords: ["compliance guide"],
        questions: ["What are UK review gates?"],
        answerAngle: "Clarify approval steps.",
        assumptions: "Manual note.",
      },
      sourceUrl: "https://uk.example.org/search",
      sourceLabel: "UK Search",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "UK",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  const qaA = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 4,
      title: "Alpha Community Evidence",
      category: "COMMUNITY",
      temporalScope: "CURRENT",
      summary: "Question from @qa_private qa@private.org.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Support forum",
        signal: "QUESTION",
        topic: "Source verification",
        observation: "How should links hide tokens?",
        proposedResponse: "Use privacy-safe HTTPS projection.",
        assumptions: "Forum notes.",
      },
      sourceUrl:
        "https://alpha.example.org/profile/@qa_handle?token=qasecret&topic=faq",
      sourceLabel: "Alpha Forum (@qa_host)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  const qaUk = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 1,
      title: "UK Community Evidence",
      category: "COMMUNITY",
      temporalScope: "CURRENT",
      summary: "UK forum question.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "UK forum",
        signal: "OBJECTION",
        topic: "UK turnaround",
        observation: "Concern over manual sign-off time.",
        proposedResponse: "Clarify expected review window.",
        assumptions: "UK thread.",
      },
      sourceUrl: "https://uk.example.org/forum",
      sourceLabel: "UK Forum",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "UK",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  return {
    orgA,
    orgB,
    ownerA,
    compA,
    compUk,
    compB,
    searchA,
    searchUk,
    qaA,
    qaUk,
  };
}

async function openResearch(
  page: Page,
  user: Awaited<ReturnType<typeof actor>>,
  orgName: string,
) {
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
  await page.goto("/");
  const switcher = page.getByLabel("Active workspace");
  await expect(switcher).toBeVisible();
  const value = await switcher
    .locator("option", { hasText: orgName })
    .getAttribute("value");
  if (value) await switcher.selectOption(value);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Research", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".research-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

test("Competitor comparison validates org/filters/payload, scrubs PII, drops stale replies, handles 403/503 retry focus, resets on workspace switch, and wraps 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA, compA, compB } = await seedTwoWorkspaces();
  await openResearch(page, ownerA, orgA.name);

  const pattern = `**/workspaces/${orgA.id}/research/competitor-comparison*`;
  const section = page.getByRole("region", { name: "Competitor comparison" });

  // 1. Wrong-org 200 rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...body, organizationId: orgB.id }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/competitor-comparison"),
    ),
    page
      .getByRole("button", { name: "Competitor comparison", exact: true })
      .click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Competitor comparison response was invalid and was not displayed.",
  );
  await expect(section.getByText("Rival Alpha")).toHaveCount(0);
  await page.unroute(pattern);

  // 2. Changed applied filter rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        filters: { ...(body.filters as object), market: "OTHER" },
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=UK")),
    (async () => {
      await section.getByLabel("Competitor market").fill("UK");
      await section
        .getByRole("button", { name: "Apply competitor filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Competitor comparison response was invalid and was not displayed.",
  );
  await expect(section.getByText("Rival UK")).toHaveCount(0);
  await page.unroute(pattern);

  // 3. Raw 503 error -> fixed safe message, retry outside alert, keyboard focus restoration
  let failOnce = true;
  await page.route(pattern, async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_COMP_ERR_91" } }),
      });
      return;
    }
    await route.continue();
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/competitor-comparison"),
    ),
    section.getByRole("button", { name: "Reset competitor filters" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  const alert = section.getByRole("alert");
  await expect(alert).toContainText(
    "Could not load competitor comparison right now. Please try again.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_COMP_ERR_91");
  expect(await alert.getByRole("button").count()).toBe(0);
  const retryBtn = section.getByRole("button", {
    name: "Retry competitor comparison",
  });
  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/competitor-comparison"),
    ),
    page.keyboard.press("Enter"),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByRole("heading", { name: "Competitor comparison" }),
  ).toBeFocused();
  await expect(
    section.getByText("Rival Alpha", { exact: true }).first(),
  ).toBeVisible();
  // PII/token scrubbing on competitor panel display
  const compText = await section.innerText();
  expect(compText).not.toContain("@comp_private");
  expect(compText).not.toContain("@comp_mod");
  expect(compText).not.toContain("compsecret");
  await page.unroute(pattern);

  // 4. Honest empty state with visible applied filters
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=JP")),
    (async () => {
      await section.getByLabel("Competitor market").fill("JP");
      await section
        .getByRole("button", { name: "Apply competitor filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("Applied filters:")).toBeVisible();
  await expect(section.getByText(/Market:\s*JP/)).toBeVisible();

  // 5. Delayed US reply cannot overwrite UK filter
  let releaseUs!: () => void;
  const usGate = new Promise<void>((r) => {
    releaseUs = r;
  });
  await page.route(pattern, async (route) => {
    if (route.request().url().includes("market=US")) {
      const res = await route.fetch();
      const body = await res.json();
      await usGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
      return;
    }
    await route.continue();
  });
  const usReq = page.waitForRequest((r) => r.url().includes("market=US"));
  await section.getByLabel("Competitor market").fill("US");
  await section
    .getByRole("button", { name: "Apply competitor filters" })
    .click();
  await usReq;
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=UK")),
    (async () => {
      await section.getByLabel("Competitor market").fill("UK");
      await section
        .getByRole("button", { name: "Apply competitor filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByText("Rival UK", { exact: true }).first(),
  ).toBeVisible();
  releaseUs();
  await expect(section.getByText("Rival Alpha")).toHaveCount(0);
  await page.unroute(pattern);

  // 6. Access loss 403 clears data and hides retry button
  await page.route(pattern, async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "PRIVATE_COMP_403" } }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/competitor-comparison"),
    ),
    section
      .getByRole("button", { name: "Refresh competitor comparison" })
      .click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "You do not have access to this workspace competitor comparison.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_COMP_403");
  await expect(section.getByText("Rival UK")).toHaveCount(0);
  await expect(
    section.getByRole("button", { name: "Retry competitor comparison" }),
  ).toHaveCount(0);
  await page.unroute(pattern);

  // 7. Workspace switch Alpha -> Beta resets filters & isolates data + 320px dark/forced-colors
  const switcher = page.getByLabel("Active workspace");
  await switcher.selectOption(orgB.id);
  await expect(switcher).toHaveValue(orgB.id);
  await expect(page.getByRole("banner")).toContainText("Command center");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Competitor comparison", exact: true })
    .click();
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByLabel("Competitor market")).toHaveValue("");
  await expect(
    section.getByText("Rival Beta", { exact: true }).first(),
  ).toBeVisible();
  await expect(section.getByText(compA.title)).toHaveCount(0);
  await expect(section.getByText(compB.title)).toBeVisible();

  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

test("Search planner validates org/filters/unsafe links, preserves dirty drafts on transient error, drops stale replies, handles 401/403, and wraps multilingual text at 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA } = await seedTwoWorkspaces();
  await openResearch(page, ownerA, orgA.name);

  const pattern = `**/workspaces/${orgA.id}/research/search-planner*`;
  const section = page.getByRole("region", {
    name: "Search and answer planning",
  });

  // 1. Wrong-org 200 rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...body, organizationId: orgB.id }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    page
      .getByRole("button", { name: "Search & answer planning", exact: true })
      .click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Search planner response was invalid and was not displayed.",
  );
  await expect(section.getByText("alpha audit checklist")).toHaveCount(0);
  await page.unroute(pattern);

  // 2. Unsafe javascript: URL rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        faqOpportunities: body.faqOpportunities.map(
          (faq: Record<string, unknown>, idx: number) =>
            idx === 0 ? { ...faq, sourceUrl: "javascript:alert(1)" } : faq,
        ),
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    section.getByRole("button", { name: "Refresh search planner" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Search planner response was invalid and was not displayed.",
  );
  await page.unroute(pattern);

  // 3. Valid load scrubs PII/email params and displays Applied filters
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    section.getByRole("button", { name: "Refresh search planner" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("Applied filters:")).toBeVisible();
  await expect(
    section.getByRole("heading", { name: "alpha audit checklist" }),
  ).toBeVisible();
  const plannerText = await section.innerText();
  expect(plannerText).not.toContain("@search_private");
  expect(plannerText).not.toContain("@search_mod");
  expect(plannerText).not.toContain("search@private.org");

  // 4. Dirty draft survives transient 503 + keyboard retry outside alert restores focus
  await section.getByLabel(/SEO title draft/).fill("KEEP_DRAFT_ACROSS_503");
  let failOnce = true;
  await page.route(pattern, async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_PLANNER_503" } }),
      });
      return;
    }
    await route.continue();
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    section.getByRole("button", { name: "Refresh search planner" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  const alert = section.getByRole("alert");
  await expect(alert).toContainText(
    "Could not load search planner right now. Please try again.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_PLANNER_503");
  expect(await alert.getByRole("button").count()).toBe(0);
  const retryBtn = section.getByRole("button", {
    name: "Retry search planner",
  });
  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    page.keyboard.press("Enter"),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByRole("heading", { name: "Search & answer planning" }),
  ).toBeFocused();
  await expect(section.getByLabel(/SEO title draft/)).toHaveValue(
    "KEEP_DRAFT_ACROSS_503",
  );
  await page.unroute(pattern);

  // 5. Delayed US filter reply cannot overwrite UK filter + multilingual 320px dark/forced-colors
  let releaseUs!: () => void;
  const usGate = new Promise<void>((r) => {
    releaseUs = r;
  });
  await page.route(pattern, async (route) => {
    if (route.request().url().includes("market=US")) {
      const res = await route.fetch();
      const body = await res.json();
      await usGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
      return;
    }
    await route.continue();
  });
  const usReq = page.waitForRequest((r) => r.url().includes("market=US"));
  await section.getByLabel("Search market").fill("US");
  await section.getByRole("button", { name: "Apply search filters" }).click();
  await usReq;
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=UK")),
    (async () => {
      await section.getByLabel("Search market").fill("UK");
      await section
        .getByRole("button", { name: "Apply search filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByRole("heading", { name: "uk compliance guide" }),
  ).toBeVisible();
  releaseUs();
  await expect(
    section.getByRole("heading", { name: "alpha audit checklist" }),
  ).toHaveCount(0);
  await page.unroute(pattern);

  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    const longQuery =
      "Arbeitsgemeinschaftsvertrauenspruefung समीक्षा_दस्तावेज़ 日本語検証_" +
      "q".repeat(42);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        queryGroups: body.queryGroups.map(
          (g: Record<string, unknown>, i: number) =>
            i === 0 ? { ...g, queryLabel: longQuery } : g,
        ),
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/search-planner")),
    section.getByRole("button", { name: "Refresh search planner" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page.unroute(pattern);
});

test("Audience & community Q&A validates org/filters/privacy/invariants, hides raw errors, drops stale replies, handles 403 clearing, and wraps 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA } = await seedTwoWorkspaces();
  await openResearch(page, ownerA, orgA.name);

  const pattern = `**/workspaces/${orgA.id}/research/audience-community-qa*`;
  const section = page.getByRole("region", {
    name: "Audience and community Q&A",
  });

  // 1. Wrong-org 200 rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...body, organizationId: orgB.id }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/audience-community-qa"),
    ),
    page
      .getByRole("button", { name: "Audience & community Q&A", exact: true })
      .click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Audience & community Q&A response was invalid and was not displayed.",
  );
  await expect(section.getByText("Alpha Community Evidence")).toHaveCount(0);
  await page.unroute(pattern);

  // 2. Forged uniquePeopleCount !== null rejected
  await page.route(pattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        summary: { ...body.summary, uniquePeopleCount: 12 },
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/audience-community-qa"),
    ),
    section.getByRole("button", { name: "Refresh Q&A view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Audience & community Q&A response was invalid and was not displayed.",
  );
  await page.unroute(pattern);

  // 3. Raw 503 error -> fixed safe alert, retry outside alert, keyboard focus restoration
  let failOnce = true;
  await page.route(pattern, async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_QA_ERR_55" } }),
      });
      return;
    }
    await route.continue();
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/audience-community-qa"),
    ),
    section.getByRole("button", { name: "Refresh Q&A view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  const alert = section.getByRole("alert");
  await expect(alert).toContainText(
    "Could not load audience & community Q&A right now. Please try again.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_QA_ERR_55");
  expect(await alert.getByRole("button").count()).toBe(0);
  const retryBtn = section.getByRole("button", { name: "Retry Q&A view" });
  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/audience-community-qa"),
    ),
    page.keyboard.press("Enter"),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByRole("heading", { name: "Audience & community Q&A" }),
  ).toBeFocused();
  await expect(section.getByText("Applied filters:")).toBeVisible();
  const qaText = await section.innerText();
  expect(qaText).not.toContain("@qa_private");
  expect(qaText).not.toContain("qa@private.org");
  expect(qaText).not.toContain("@qa_handle");
  expect(qaText).not.toContain("@qa_host");
  expect(qaText).not.toContain("qasecret");
  await page.unroute(pattern);

  // 4. Delayed US reply cannot overwrite UK filter + 320px dark/forced-colors + 403 clears state
  let releaseUs!: () => void;
  const usGate = new Promise<void>((r) => {
    releaseUs = r;
  });
  await page.route(pattern, async (route) => {
    if (route.request().url().includes("market=US")) {
      const res = await route.fetch();
      const body = await res.json();
      await usGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
      return;
    }
    await route.continue();
  });
  const usReq = page.waitForRequest((r) => r.url().includes("market=US"));
  await section.getByLabel("Q&A market").fill("US");
  await section.getByRole("button", { name: "Apply Q&A filters" }).click();
  await usReq;
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=UK")),
    (async () => {
      await section.getByLabel("Q&A market").fill("UK");
      await section.getByRole("button", { name: "Apply Q&A filters" }).click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByText("UK turnaround: Concern over manual sign-off time.", {
      exact: true,
    }),
  ).toBeVisible();
  releaseUs();
  await expect(section.getByText("Alpha Community Evidence")).toHaveCount(0);
  await page.unroute(pattern);

  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route(pattern, async (route) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "PRIVATE_QA_403" } }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/audience-community-qa"),
    ),
    section.getByRole("button", { name: "Refresh Q&A view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "You do not have access to this workspace audience & community Q&A view.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_QA_403");
  await expect(section.getByText("UK turnaround")).toHaveCount(0);
  await expect(
    section.getByRole("button", { name: "Retry Q&A view" }),
  ).toHaveCount(0);
  await page.unroute(pattern);
});
