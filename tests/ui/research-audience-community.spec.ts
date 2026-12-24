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

async function openResearchAs(
  page: Page,
  orgId: string,
  role: Parameters<typeof actor>[1] = "OWNER",
) {
  await resetFixtureRateBudget();
  const user = await actor(orgId, role);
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
  await page.goto("/");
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
  return user;
}

test("RESEARCH-01O browser: groups questions/objections/needs, links FAQ ideas, keeps observation/source distinct from unmeasured people, hides personal details, preserves dirty drafts, handles stale cancel/retry/320px/dark mode", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Audience QA UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const recentObs = new Date(Date.now() - 2 * 86400000);
  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 4,
      title: "Community Workflow Question",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Thread question from @member_jane (jane.private@example.com).",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Community Q&A",
        signal: "QUESTION",
        topic: "Scheduling guardrails",
        observation:
          "How do editors audit source dates? Reach out to @member_jane",
        proposedResponse: "Walk through manual date validation steps.",
        assumptions: "Recurring question summary.",
      },
      sourceUrl: "https://example.org/qa-source",
      sourceLabel: "Community Forum",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified summary.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Community Latency Objection",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Objection around two-step sign-off.",
      insight: {
        kind: "COMMUNITY",
        channelContext: "User forum",
        signal: "OBJECTION",
        topic: "Sign-off speed",
        observation: "Concern over delayed publication approvals.",
        proposedResponse: "Explain scheduled readiness indicators.",
        assumptions: "Thread digest note.",
      },
      sourceUrl: "https://example.org/obj-source",
      sourceLabel: "Forum Digest",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified objection.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Unreviewed Audience Record",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Pending signoff.",
      sourceUrl: "https://example.org/unrev-aud",
      sourceLabel: "Pending Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  // Dirty draft preservation across Q&A view drill-down
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const titleInput = page.getByLabel("Research title");
  await titleInput.fill("KEEP UNSAVED AUDIENCE DRAFT TITLE");

  const qaTab = page.getByRole("button", {
    name: "Audience & community Q&A",
    exact: true,
  });
  await qaTab.focus();
  await page.keyboard.press("Enter");

  const qaRegion = page.getByRole("region", {
    name: "Audience and community Q&A",
  });
  await expect(qaRegion).toBeVisible();
  await expect(qaRegion).toHaveAttribute("aria-busy", "false");

  await expect(qaRegion).toContainText("Unique people count is NOT measured");
  await expect(qaRegion).toContainText("Not measured");
  await expect(qaRegion).toContainText("Community Workflow Question");
  await expect(qaRegion).toContainText("Community Latency Objection");
  await expect(qaRegion).toContainText("Unreviewed Audience Record");
  // Personal handles/emails are redacted before rendering in Q&A summaries
  await expect(qaRegion).not.toContainText("@member_jane");
  await expect(qaRegion).not.toContainText("jane.private@example.com");

  await qaRegion
    .getByRole("region", { name: "Recurring questions" })
    .getByRole("button", { name: /Open source & revision/ })
    .first()
    .click();
  const previewCard = page.getByRole("region", {
    name: "Read-only source preview",
  });
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("REVISION 4");
  await previewCard.getByRole("button", { name: "Close preview" }).click();

  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(titleInput).toHaveValue("KEEP UNSAVED AUDIENCE DRAFT TITLE");

  // Clean drill-down + stale cancel + retry + 320px/dark mode + permission loss
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();
  await qaTab.click();
  await expect(qaRegion).toHaveAttribute("aria-busy", "false");

  let releaseDelayed: (() => void) | null = null;
  let hits = 0;
  await page.route("**/research/audience-community-qa**", async (route) => {
    hits += 1;
    if (hits === 1) {
      await new Promise<void>((resolve) => {
        releaseDelayed = resolve;
      });
    }
    await route.continue().catch(() => {});
  });
  await qaRegion.getByLabel("Q&A market").fill("Japan");
  await qaRegion.getByRole("button", { name: "Apply Q&A filters" }).click();
  await qaRegion.getByRole("button", { name: "Reset Q&A filters" }).click();
  releaseDelayed?.();
  await page.unroute("**/research/audience-community-qa**");
  await expect(qaRegion).toContainText("Community Workflow Question");

  let failOnce = true;
  await page.route("**/research/audience-community-qa**", async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated Q&A failure" }),
      });
      return;
    }
    await route.continue().catch(() => {});
  });
  await qaRegion.getByRole("button", { name: "Refresh Q&A view" }).click();
  await expect(qaRegion.getByRole("alert")).toContainText(
    "Could not load audience & community Q&A right now. Please try again.",
  );
  expect(await qaRegion.innerText()).not.toContain("Simulated Q&A failure");
  expect(await qaRegion.getByRole("alert").getByRole("button").count()).toBe(0);
  await qaRegion.getByRole("button", { name: "Retry Q&A view" }).click();
  await expect(qaRegion).toContainText("Community Workflow Question");
  await page.unroute("**/research/audience-community-qa**");

  // Clean drill-down opens record in Evidence explorer detail
  await qaRegion
    .getByRole("region", { name: "Recurring questions" })
    .getByRole("button", { name: /Open source & revision/ })
    .first()
    .click();
  await expect(
    page
      .locator(".research-detail")
      .getByRole("heading", { name: "Community Workflow Question" }),
  ).toBeVisible();
  await expect(page.locator(".research-detail")).toContainText("Revision 4");

  await qaTab.click();
  await expect(qaRegion).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(
    qaRegion.getByRole("combobox", { name: "Q&A category" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await db.membership.deleteMany({
    where: { userId: user.id, organizationId: org.id },
  });
  await qaRegion.getByRole("button", { name: "Refresh Q&A view" }).click();
  await expect(qaRegion.getByRole("alert")).toContainText(
    "This workspace audience & community Q&A view is no longer available.",
  );
  await expect(
    qaRegion.getByRole("button", { name: "Retry Q&A view" }),
  ).toHaveCount(0);
});

test("RESEARCH-01O regression: URL path handles, sensitive params, encoded PII, and credentials never reach Q&A UI while safe references and source counts persist", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Audience QA URL Scrub UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");
  const recentObs = new Date(Date.now() - 2 * 86400000);

  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Comparable URL Email Reference",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary:
        "Reference post https://example.org/profile/%40demo_user?token=dummy",
      insight: {
        kind: "COMMUNITY",
        channelContext: "Community Q&A",
        signal: "QUESTION",
        topic: "Privacy URL projection",
        observation: "How should sensitive URL parameters be hidden?",
        proposedResponse: "Strip sensitive params before displaying links.",
        assumptions: "UI privacy verification record.",
      },
      sourceUrl:
        "https://example.org/post?email=demo@example.org&topic=privacy",
      sourceLabel: "Forum post",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Unstructured Path Handle Entry",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "Profile source link check.",
      insight: null,
      sourceUrl: "https://example.org/profile/@demo_user",
      sourceLabel: "Community profile",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Isolated Token URL Entry",
      category: "COMMUNITY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Token param must never appear.",
      insight: null,
      sourceUrl:
        "https://user:pass@example.org/post?token=dummy&email=demo%40example.org",
      sourceLabel: null,
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  await page
    .getByRole("button", { name: "Audience & community Q&A", exact: true })
    .click();
  const qaRegion = page.getByRole("region", {
    name: "Audience and community Q&A",
  });
  await expect(qaRegion).toBeVisible();
  await expect(qaRegion).toHaveAttribute("aria-busy", "false");

  const domText = await qaRegion.innerText();
  const anchorHrefs = await qaRegion
    .locator("a[href]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("href") || ""));

  for (const sensitive of [
    "demo@example.org",
    "demo%40example.org",
    "@demo_user",
    "token=dummy",
    "user:pass",
  ]) {
    expect(domText.includes(sensitive)).toBe(false);
    expect(anchorHrefs.some((href) => href.includes(sensitive))).toBe(false);
  }

  // Projected safe references must still render as clickable HTTPS links + preserve distinct source count
  expect(anchorHrefs).toContain("https://example.org/post?topic=privacy");
  expect(anchorHrefs).toContain("https://example.org/profile/redacted-handle");
  expect(anchorHrefs).toContain("https://example.org/post");
  await expect(qaRegion).toContainText("Distinct manual sources: 2");
  await expect(qaRegion).toContainText("Scrubbed");
});
