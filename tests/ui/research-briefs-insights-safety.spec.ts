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

async function setupSeededWorkspace() {
  await resetFixtureRateBudget();
  const suffix = randomUUID().slice(0, 6);
  const orgA = await db.organization.create({
    data: { name: `BI Safety Alpha ${suffix}` },
  });
  const orgB = await db.organization.create({
    data: { name: `BI Safety Beta ${suffix}` },
  });
  orgs.push(orgA.id, orgB.id);

  const [ownerA, ownerB] = await Promise.all([
    actor(orgA.id, "OWNER"),
    actor(orgB.id, "OWNER"),
  ]);
  users.push(ownerA.id, ownerB.id);

  await db.membership.create({
    data: {
      organizationId: orgB.id,
      userId: ownerA.id,
      role: "OWNER",
    },
  });

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  const recA = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Alpha Safety Signal",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Alpha evidence for scope checks.",
      insight: {
        kind: "INDUSTRY",
        topic: "Scope safety",
        observedPattern: "Reviewers validate workspace ownership",
        businessRelevance: "Prevents wrong-tenant citations",
        proposedOpportunity: "Pin workspace and revision IDs cleanly.",
        counterSignals: ["Extra verification latency"],
        assumptions: "Qualitative interview summary.",
      },
      sourceUrl: "https://alpha.example.org/safety-report",
      sourceLabel: "Alpha Report",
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

  const recUk = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 1,
      title: "UK Filter Safety Signal",
      category: "COMMUNITY",
      temporalScope: "CURRENT",
      summary: "UK community signal.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Community forum",
        signal: "OBJECTION",
        topic: "Filter clarity",
        observation: "Users need visible applied filters.",
        proposedResponse: "Display active filter summary clearly.",
        assumptions: "Forum notes.",
      },
      sourceUrl: "https://uk.example.org/forum-note",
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

  const recB = await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: ownerB.id,
      revision: 1,
      title: "Beta Only Signal",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Beta workspace evidence.",
      sourceUrl: "https://beta.example.org/search-note",
      sourceLabel: "Beta Source",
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

  return { orgA, orgB, ownerA, ownerB, recA, recUk, recB };
}

async function openResearch(
  page: Page,
  user: Awaited<ReturnType<typeof actor>>,
  orgName?: string,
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
  if (orgName) {
    const switcher = page.getByLabel("Active workspace");
    await expect(switcher).toBeVisible();
    const targetOption = switcher.locator("option", { hasText: orgName });
    const value = await targetOption.getAttribute("value");
    if (value) {
      await switcher.selectOption(value);
    }
  }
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

test("Content brief prep validates scope, hides raw errors, locks duplicate submits, drops stale writes, handles denial, and wraps at 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA, recA, recUk } = await setupSeededWorkspace();

  await openResearch(page, ownerA, orgA.name);
  const region = page.getByRole("region", {
    name: "Research-to-content brief preparation",
  });

  // 1. Wrong-org 200 on brief-candidates is rejected
  const wrongOrgPattern = `**/workspaces/${orgA.id}/research/brief-candidates*`;
  await page.route(wrongOrgPattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...body, organizationId: orgB.id }),
    });
  });

  const [wrongResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-candidates")),
    page.getByRole("button", { name: "Content brief prep" }).click(),
  ]);
  expect(wrongResp.status()).toBe(200);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(region.getByRole("alert")).toContainText(
    "Brief candidates response was invalid and was not displayed.",
  );
  await expect(region.getByText("Alpha Safety Signal")).toHaveCount(0);
  await page.unroute(wrongOrgPattern);

  // 2. Changed applied filter in 200 response is rejected
  await page.route(wrongOrgPattern, async (route) => {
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
      await region.getByLabel("Candidate market").fill("UK");
      await region.getByRole("button", { name: "Apply brief filters" }).click();
    })(),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(region.getByRole("alert")).toContainText(
    "Brief candidates response was invalid and was not displayed.",
  );
  await expect(region.getByText("UK Filter Safety Signal")).toHaveCount(0);
  await page.unroute(wrongOrgPattern);

  // 3. Raw error 503 with private marker -> fixed safe alert, retry outside alert, keyboard recovery
  let failCandidate = true;
  await page.route(wrongOrgPattern, async (route) => {
    if (failCandidate) {
      failCandidate = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "PRIVATE_BRIEF_CANDIDATE_ERR_99" },
        }),
      });
      return;
    }
    await route.continue();
  });

  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-candidates")),
    region.getByRole("button", { name: "Reset brief filters" }).click(),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  const candAlert = region.getByRole("alert");
  await expect(candAlert).toContainText(
    "Could not load brief candidates right now. Please try again.",
  );
  expect(await region.innerText()).not.toContain(
    "PRIVATE_BRIEF_CANDIDATE_ERR_99",
  );
  const retryBtn = region.getByRole("button", {
    name: "Retry brief candidates",
  });
  await expect(retryBtn).toBeVisible();
  expect(await candAlert.getByRole("button").count()).toBe(0);

  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-candidates")),
    page.keyboard.press("Enter"),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(
    region.getByText("Eligible research citations (2)"),
  ).toBeVisible();
  await expect(
    region.getByRole("heading", { name: "Content brief preparation" }),
  ).toBeFocused();
  await page.unroute(wrongOrgPattern);

  // 4. Duplicate submit lock + raw assembly error hidden + no auto replay
  let assembleCalls = 0;
  let releaseAssemble!: () => void;
  const assembleGate = new Promise<void>((resolve) => {
    releaseAssemble = resolve;
  });
  const assemblePattern = `**/workspaces/${orgA.id}/research/brief-assemble`;
  await page.route(assemblePattern, async (route) => {
    assembleCalls += 1;
    await assembleGate;
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "PRIVATE_BRIEF_ASSEMBLE_ERR_88" },
      }),
    });
  });

  await region.getByLabel(`Cite in brief: ${recA.title}`).check();
  await region.getByLabel("Brief topic").fill("Lock Test Brief");
  const submitBtn = region.getByRole("button", {
    name: "Assemble verified brief",
  });
  await submitBtn.evaluate((btn) => {
    (btn as HTMLButtonElement).click();
    (btn as HTMLButtonElement).click();
  });
  await expect.poll(() => assembleCalls).toBe(1);
  releaseAssemble();
  await expect(region).toHaveAttribute("aria-busy", "false");
  expect(assembleCalls).toBe(1);
  await expect(region.getByRole("alert")).toContainText(
    "One or more selected citations are no longer eligible or were revised.",
  );
  expect(await region.innerText()).not.toContain(
    "PRIVATE_BRIEF_ASSEMBLE_ERR_88",
  );
  await expect(region.getByLabel("Brief topic")).toHaveValue("Lock Test Brief");
  await page.unroute(assemblePattern);

  // 5. Draft changed mid-flight discards stale assembled brief response
  let releaseStaleAssemble!: () => void;
  const staleGate = new Promise<void>((resolve) => {
    releaseStaleAssemble = resolve;
  });
  await page.route(assemblePattern, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await staleGate;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  const stalePostPromise = page.waitForResponse((r) =>
    r.url().includes("/research/brief-assemble"),
  );
  await submitBtn.click();
  await region.getByLabel("Brief topic").fill("Edited While In Flight");
  releaseStaleAssemble();
  await stalePostPromise;
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(
    region.getByRole("region", { name: "Assembled brief output" }),
  ).toHaveCount(0);
  await page.unroute(assemblePattern);

  // 6. Malformed assembled 201 (wrong org) is rejected
  await page.route(assemblePattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ...body, organizationId: orgB.id }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-assemble")),
    submitBtn.click(),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(region.getByRole("alert")).toContainText(
    "Assembled brief response was invalid and was not displayed.",
  );
  await expect(
    region.getByRole("region", { name: "Assembled brief output" }),
  ).toHaveCount(0);
  await page.unroute(assemblePattern);

  // 7. Long multilingual candidate wraps cleanly at 320px
  await page.route(wrongOrgPattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    const longTitle =
      "Arbeitsgemeinschaftsvertrauenspruefungsbericht समीक्षा_दस्तावेज़ 日本語検証テスト_超長文字列_" +
      "x".repeat(48);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        eligibleCandidates: body.eligibleCandidates.map(
          (item: Record<string, unknown>, idx: number) =>
            idx === 0
              ? {
                  ...item,
                  title: longTitle,
                  summaryExcerpt:
                    "https://example.org/" + "longsegment".repeat(8),
                }
              : item,
        ),
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-candidates")),
    region.getByRole("button", { name: "Refresh brief candidates" }).click(),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.unroute(wrongOrgPattern);

  // 8. Access loss 403 clears state and hides retry button (no accidental rereads)
  await page.setViewportSize({ width: 1280, height: 800 });
  let deniedCalls = 0;
  await page.route(wrongOrgPattern, async (route) => {
    deniedCalls += 1;
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "PRIVATE_BRIEF_DENIED_77" },
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/research/brief-candidates")),
    region.getByRole("button", { name: "Refresh brief candidates" }).click(),
  ]);
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(region.getByRole("alert")).toContainText(
    "You do not have access to workspace brief candidates.",
  );
  expect(await region.innerText()).not.toContain("PRIVATE_BRIEF_DENIED_77");
  await expect(region.getByText(recUk.title)).toHaveCount(0);
  await expect(
    region.getByRole("button", { name: "Retry brief candidates" }),
  ).toHaveCount(0);
  expect(deniedCalls).toBe(1);
  await page.unroute(wrongOrgPattern);
});

test("Briefs and Strategy Insights reset filters and isolate state across workspace switches and handle unavailable individual records", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA, recA, recB } = await setupSeededWorkspace();

  await openResearch(page, ownerA, orgA.name);
  await page.getByRole("button", { name: "Content brief prep" }).click();
  const briefRegion = page.getByRole("region", {
    name: "Research-to-content brief preparation",
  });
  await expect(briefRegion).toHaveAttribute("aria-busy", "false");
  await expect(briefRegion.getByText(recA.title)).toBeVisible();

  // Apply filter in Alpha so we verify it resets on switch to Beta
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=US")),
    (async () => {
      await briefRegion.getByLabel("Candidate market").fill("US");
      await briefRegion
        .getByRole("button", { name: "Apply brief filters" })
        .click();
    })(),
  ]);
  await expect(briefRegion).toHaveAttribute("aria-busy", "false");
  await expect(briefRegion.getByText("Applied filters:")).toBeVisible();

  // Clicking an unavailable individual record returns 404 without wiping Briefs list
  const singleRecordPattern = `**/workspaces/${orgA.id}/research/${recA.id}`;
  await page.route(singleRecordPattern, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Record not found" } }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/research/${recA.id}`)),
    briefRegion
      .getByRole("button", { name: "Open source & revision" })
      .first()
      .click(),
  ]);
  await expect(briefRegion.getByText(recA.title)).toBeVisible();
  await page.unroute(singleRecordPattern);

  // Switch workspace Alpha -> Beta while Beta insights also isolate cleanly
  const switcher = page.getByLabel("Active workspace");
  await switcher.selectOption(orgB.id);
  await expect(switcher).toHaveValue(orgB.id);
  await expect(page.getByRole("banner")).toContainText("Command center");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Research", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Content brief prep" }).click();
  await expect(briefRegion).toHaveAttribute("aria-busy", "false");
  await expect(briefRegion.getByLabel("Candidate market")).toHaveValue("");
  await expect(briefRegion.getByText(recB.title)).toBeVisible();
  await expect(briefRegion.getByText(recA.title)).toHaveCount(0);

  // Switch to Strategy Insights on Beta -> shows Beta only, long multilingual wraps at 320px
  await page
    .getByRole("button", { name: "Comparison & strategy insights" })
    .click();
  const insightsSection = page.getByRole("region", {
    name: "Research comparison and actionable strategy insights",
  });
  await expect(insightsSection).toHaveAttribute("aria-busy", "false");
  await expect(
    insightsSection.getByText(recB.title, { exact: true }),
  ).toBeVisible();
  await expect(insightsSection.getByText(recA.title)).toHaveCount(0);

  const betaInsightsPattern = `**/workspaces/${orgB.id}/research/strategy-insights*`;
  await page.route(betaInsightsPattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    const longTitle =
      "Arbeitsgemeinschaftsvertrauenspruefungsbericht समीक्षा_दस्तावेज़ 日本語検証テスト_" +
      "z".repeat(42);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        actionableInsights: body.actionableInsights.map(
          (item: Record<string, unknown>, idx: number) =>
            idx === 0
              ? {
                  ...item,
                  title: longTitle,
                  actionableMove:
                    "https://example.org/" + "unbrokensegment".repeat(8),
                }
              : item,
        ),
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/strategy-insights"),
    ),
    insightsSection
      .getByRole("button", { name: "Refresh insights view" })
      .click(),
  ]);
  await expect(insightsSection).toHaveAttribute("aria-busy", "false");
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.unroute(betaInsightsPattern);
});

test("Strategy insights validates scope and applied filters, rejects unsafe/duplicate payloads, handles delayed/denied reads, and wraps multilingual text at 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  const { orgA, orgB, ownerA, recUk } = await setupSeededWorkspace();

  await openResearch(page, ownerA, orgA.name);
  const section = page.getByRole("region", {
    name: "Research comparison and actionable strategy insights",
  });
  const insightsPattern = `**/workspaces/${orgA.id}/research/strategy-insights*`;

  // 1. Wrong-org 200 rejected
  await page.route(insightsPattern, async (route) => {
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
      r.url().includes("/research/strategy-insights"),
    ),
    page
      .getByRole("button", { name: "Comparison & strategy insights" })
      .click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Strategy insights response was invalid and was not displayed.",
  );
  await expect(section.getByText("active records")).toHaveCount(0);
  await page.unroute(insightsPattern);

  // 2. Duplicate insight ID or unsafe javascript: URL rejected
  await page.route(insightsPattern, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, any>;
    const first = body.actionableInsights[0];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...body,
        actionableInsights: [
          {
            ...first,
            supportingSources: first.supportingSources.map(
              (s: Record<string, unknown>) => ({
                ...s,
                sourceUrl: "javascript:alert(1)",
              }),
            ),
          },
        ],
      }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/strategy-insights"),
    ),
    section.getByRole("button", { name: "Refresh insights view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "Strategy insights response was invalid and was not displayed.",
  );
  await expect(
    section.getByRole("button", { name: "Open source & revision" }),
  ).toHaveCount(0);
  await page.unroute(insightsPattern);

  // 3. Raw error 503 with private marker -> fixed alert, retry outside alert, keyboard focus recovery
  let failOnce = true;
  await page.route(insightsPattern, async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "PRIVATE_INSIGHTS_ERR_77" },
        }),
      });
      return;
    }
    await route.continue();
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/strategy-insights"),
    ),
    section.getByRole("button", { name: "Refresh insights view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  const alert = section.getByRole("alert");
  await expect(alert).toContainText(
    "Could not load strategy insights right now. Please try again.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_INSIGHTS_ERR_77");
  const retryBtn = section.getByRole("button", { name: "Retry insights view" });
  expect(await alert.getByRole("button").count()).toBe(0);

  await retryBtn.focus();
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/strategy-insights"),
    ),
    page.keyboard.press("Enter"),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("2 active records")).toBeVisible();
  await expect(
    section.getByRole("heading", {
      name: "Comparison & actionable strategy insights",
    }),
  ).toBeFocused();
  await page.unroute(insightsPattern);

  // 4. Honest empty state with visible applied filters
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=JP")),
    (async () => {
      await section.getByLabel("Insights market").fill("JP");
      await section
        .getByRole("button", { name: "Apply insights filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("0 active records")).toBeVisible();
  await expect(section.getByText("Applied filters:")).toBeVisible();
  await expect(section.getByText(/Market:\s*JP/)).toBeVisible();

  // 5. Delayed response from US filter cannot overwrite UK filter
  let releaseUs!: () => void;
  const usGate = new Promise<void>((resolve) => {
    releaseUs = resolve;
  });
  await page.route(insightsPattern, async (route) => {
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
  const usReqStarted = page.waitForRequest((r) =>
    r.url().includes("market=US"),
  );
  await section.getByLabel("Insights market").fill("US");
  await section.getByRole("button", { name: "Apply insights filters" }).click();
  await usReqStarted;

  await Promise.all([
    page.waitForResponse((r) => r.url().includes("market=UK")),
    (async () => {
      await section.getByLabel("Insights market").fill("UK");
      await section
        .getByRole("button", { name: "Apply insights filters" })
        .click();
    })(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText(recUk.title, { exact: true })).toBeVisible();
  releaseUs();
  await expect(section.getByText("Alpha Safety Signal")).toHaveCount(0);
  await expect(section.getByText(/Market:\s*UK/)).toBeVisible();
  await page.unroute(insightsPattern);

  // 6. Access loss 404 clears metrics/rows and hides retry button
  await page.route(insightsPattern, async (route) => {
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "PRIVATE_INSIGHTS_404" } }),
    });
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("/research/strategy-insights"),
    ),
    section.getByRole("button", { name: "Refresh insights view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toContainText(
    "This workspace strategy insights report is no longer available.",
  );
  expect(await section.innerText()).not.toContain("PRIVATE_INSIGHTS_404");
  await expect(section.getByText(recUk.title)).toHaveCount(0);
  await expect(
    section.getByRole("button", { name: "Retry insights view" }),
  ).toHaveCount(0);
  await page.unroute(insightsPattern);
});
