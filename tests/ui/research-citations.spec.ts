import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  captureResearchSnapshot,
  resolveResearchContext,
  type ResearchCandidate,
} from "../../packages/core/research-context";
import { reviewAgentOutput } from "../../packages/core/agents";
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

test("RESEARCH-01Q browser: shows domain concentration warnings, scrubs citation URLs/PII, drills into strategy lineage drift, preserves dirty drafts, and fits 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Citations UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  const citedRec = await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: user.id,
      revision: 1,
      title: "Cited Provenance Demand by @private_ui",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Enterprise leads require traceable source citations.",
      sourceUrl:
        "https://alpha.example.org/profile/@demo_user?token=dummy&email=demo@example.org",
      sourceLabel: "Alpha Report (@host_mod)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
  });

  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Uncited Eligible Alpha Study",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Short-form explainers perform strongly.",
      sourceUrl: "https://alpha.example.org/study-2",
      sourceLabel: "Alpha Study 2",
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
      title: "Alpha Unreviewed Record",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Pending verification.",
      sourceUrl: "https://alpha.example.org/pending",
      sourceLabel: "Alpha Pending",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Beta Unlinked Study",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Distinct domain reference.",
      sourceUrl: "https://beta.example.org/search-post",
      sourceLabel: "Beta Post",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  const snapshot = captureResearchSnapshot(
    org.id,
    [citedRec as unknown as ResearchCandidate],
    now,
  );
  const frozenResearch = resolveResearchContext(
    snapshot,
    org.id,
    [citedRec as unknown as ResearchCandidate],
    now,
  );
  expect(frozenResearch.status).toBe("AVAILABLE");

  const strategyOutput = {
    title: "Citations UI Strategy",
    goal: "Guide launch teams with verifiable provenance",
    audience: "Enterprise Leads",
    positioning: "Traceability first",
    pillars: [{ name: "Proof", purpose: "Establish audit confidence" }],
    ideas: [
      {
        title: "Revision Citations",
        hook: "Track source drift automatically.",
        platform: "YouTube",
        format: "Video",
        purpose: "Show source revision citations",
        cta: "Inspect audit view.",
      },
    ],
    assumptions: ["Manual notes only."],
    cadence: "Weekly",
    experiments: ["Test proof placement"],
    recommendations: [
      {
        id: "rec-ui-1",
        basis: "RESEARCH" as const,
        recommendation:
          "Include source revision citations in product comparison assets.",
        assumption: "",
        sourceRefs: [
          {
            sourceId: citedRec.id,
            revision: 1,
            quote: "Enterprise leads require traceable source citations.",
          },
        ],
      },
    ],
  };
  const finalReview = reviewAgentOutput(
    "strategy",
    strategyOutput,
    frozenResearch,
    org.id,
  );
  expect(finalReview.passed).toBe(true);

  await db.aIJob.create({
    data: {
      id: randomUUID(),
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      runToken: "SECRET_UI_RUN_TOKEN",
      input: { prompt: "Citations UI test" },
      brandContext: {
        revision: 1,
        profile: { secret: "UI_PRIVATE_PROFILE" },
        researchSnapshot: snapshot,
      } as unknown as object,
      output: strategyOutput as unknown as object,
      completedAt: now,
      agentRun: {
        create: {
          organizationId: org.id,
          task: "strategy",
          state: "APPROVED",
          graphVersion: "0.8.0",
          frozenContext: {
            brand: { revision: 1, research: frozenResearch },
          } as unknown as object,
          finalReview: {
            ...finalReview,
            sourceApprovalRevalidatedAt: now.toISOString(),
          } as unknown as object,
          reviewedBy: user.id,
          reviewedAt: now,
        },
      },
    },
  });

  // Bump revision to trigger live drift in lineage explorer
  await db.researchRecord.update({
    where: { id: citedRec.id },
    data: { revision: 2, summary: "Updated summary v2." },
  });

  await page.getByRole("button", { name: "Add research", exact: true }).click();
  await page.getByLabel("Research title").fill("UNSAVED_CITATION_DRAFT");

  await page.getByRole("button", { name: "Citations & traceability" }).click();
  const section = page.getByRole("region", {
    name: "Research citations and source traceability",
  });
  await expect(
    section.getByRole("heading", { name: "Citations & source traceability" }),
  ).toBeVisible();
  await expect(section.getByText("Over-reliance (>40%)")).toBeVisible();
  await expect(section.getByText("1 drifted strategy runs")).toBeVisible();

  // Verify sensitive data never appears in DOM or links
  const text = await section.innerText();
  expect(text).not.toContain("@private_ui");
  expect(text).not.toContain("@host_mod");
  expect(text).not.toContain("@demo_user");
  expect(text).not.toContain("demo@example.org");
  expect(text).not.toContain("token=dummy");

  // Open Strategy Lineage Drift Explorer for the strategy job
  await section
    .getByRole("button", { name: "Inspect lineage & drift" })
    .click();
  await expect(
    section.getByRole("heading", { name: /Captured evidence snapshots/i }),
  ).toBeVisible();
  await expect(
    section.getByRole("heading", { name: /Recommendation citations/i }),
  ).toBeVisible();
  await expect(section.getByText(/captured r1/i).first()).toBeVisible();

  // Even inside lineage detail, sensitive URL query/handle must be scrubbed
  const detailText = await section.innerText();
  expect(detailText).not.toContain("@demo_user");
  expect(detailText).not.toContain("token=dummy");
  expect(detailText).not.toContain("demo@example.org");

  // Open source & revision preserves dirty Explorer draft
  await section
    .getByRole("button", { name: "Open source & revision" })
    .first()
    .click();
  await expect(
    page.getByRole("region", { name: "Read-only source preview" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(page.getByLabel("Research title")).toHaveValue(
    "UNSAVED_CITATION_DRAFT",
  );

  // Domain filter + 320px/dark/forced-colors check
  await page.getByRole("button", { name: "Citations & traceability" }).click();
  await section.getByLabel("Source domain").fill("beta.example.org");
  await section.getByRole("button", { name: "Apply citation filters" }).click();
  await expect(section.getByText("Citation ledger (1)")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
