import { expect, test, type Page } from "@playwright/test";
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

function makeGate() {
  let arrived!: () => void;
  let release!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((r) => {
    arrived = r;
  });
  const held = new Promise<void>((r) => {
    release = r;
  });
  const completed = new Promise<void>((r) => {
    finish = r;
  });
  return { arrived, release, finish, started, held, completed };
}

test.afterAll(async () => {
  if (orgs.length) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedTwoWorkspaceFixture(page: Page) {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: `ReportSafety A ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `ReportSafety B ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  users.push(owner.id);
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);
  const longMultilingualTitle =
    "日本語 & हिन्दी Evidence बहुत_लंबा_शब्द_01234567890123456789012345678901234567890123456789";

  const recA = await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: owner.id,
      revision: 1,
      title: longMultilingualTitle,
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Synthetic manual observation for safety testing.",
      sourceUrl:
        "https://alpha.example.org/research/0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz",
      sourceLabel: "Alpha Long Reference",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "India",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: owner.id,
      reviewNote: "Verified.",
    },
  });

  const recB = await db.researchRecord.create({
    data: {
      organizationId: orgB.id,
      createdBy: owner.id,
      revision: 1,
      title: "Org B Clean Record",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Clean org B observation.",
      sourceUrl: "https://beta.example.org/clean",
      sourceLabel: "Beta Clean",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: now,
      reviewedBy: owner.id,
      reviewNote: "Verified.",
    },
  });

  const snapshot = captureResearchSnapshot(
    orgA.id,
    [recA as unknown as ResearchCandidate],
    now,
  );
  const frozenResearch = resolveResearchContext(
    snapshot,
    orgA.id,
    [recA as unknown as ResearchCandidate],
    now,
  );
  const strategyOutput = {
    title: "Safety Strategy",
    goal: "Check lineage safety",
    audience: "Buyers",
    positioning: "Verified citations",
    pillars: [{ name: "Proof", purpose: "Trust" }],
    ideas: [
      {
        title: "Idea",
        hook: "Hook",
        platform: "YouTube",
        format: "Video",
        purpose: "Explain",
        cta: "Read",
      },
    ],
    assumptions: ["Synthetic only"],
    cadence: "Weekly",
    experiments: ["A/B"],
    recommendations: [
      {
        id: "rec-safety-1",
        basis: "RESEARCH" as const,
        recommendation: "Reference captured observations.",
        assumption: "",
        sourceRefs: [
          {
            sourceId: recA.id,
            revision: 1,
            quote: "Synthetic manual observation for safety testing.",
          },
        ],
      },
    ],
  };
  const finalReview = reviewAgentOutput(
    "strategy",
    strategyOutput,
    frozenResearch,
    orgA.id,
  );
  const jobId = randomUUID();
  await db.aIJob.create({
    data: {
      id: jobId,
      organizationId: orgA.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      status: "SUCCEEDED",
      input: { prompt: "Safety lineage job" },
      brandContext: {
        revision: 1,
        researchSnapshot: snapshot,
      } as unknown as object,
      output: strategyOutput as unknown as object,
      completedAt: now,
      agentRun: {
        create: {
          organizationId: orgA.id,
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
          reviewedBy: owner.id,
          reviewedAt: now,
        },
      },
    },
  });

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
  await page.goto("/");
  await page.getByLabel("Active workspace").selectOption(orgA.id);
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

  return { orgA, orgB, recA, recB, jobId, longMultilingualTitle };
}

test("Citations safety: rejects wrong workspace, mismatched applied filter, malformed lists, private errors, mismatched/stale lineage job, handles 401/403/404, retry focus, and 320px", async ({
  page,
}) => {
  const { orgA, orgB, jobId, longMultilingualTitle } =
    await seedTwoWorkspaceFixture(page);

  // Capture a genuine valid citations payload first from the live API
  await page.getByRole("button", { name: "Citations & traceability" }).click();
  const section = page.getByRole("region", {
    name: "Research citations and source traceability",
  });
  await expect(section).toHaveAttribute("aria-busy", "false");
  const validPayload = await page.evaluate(async (orgId) => {
    const res = await fetch(`/api/workspaces/${orgId}/research/citations`, {
      credentials: "include",
    });
    return res.json();
  }, orgA.id);

  // 1. Valid 200 with wrong organizationId must be rejected with zero leaked content
  await page.route(
    `**/workspaces/${orgA.id}/research/citations*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgB.id,
          citations: [
            {
              ...validPayload.citations[0],
              title: "FOREIGN_CITATIONS_ORG_LEAK",
            },
          ],
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/citations`),
    ),
    section.getByRole("button", { name: "Refresh citations view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("FOREIGN_CITATIONS_ORG_LEAK")).toHaveCount(0);
  await expect(section.getByRole("alert")).toBeVisible();

  // 2. Changed applied filter in 200 response must be rejected
  await section.getByLabel("Source domain").fill("alpha.example.org");
  await page.route(
    `**/workspaces/${orgA.id}/research/citations*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgA.id,
          filters: { ...validPayload.filters, domain: "wrong.example.org" },
          citations: [
            {
              ...validPayload.citations[0],
              title: "MISMATCHED_FILTER_CITATION_LEAK",
            },
          ],
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/citations`),
    ),
    section.getByRole("button", { name: "Apply citation filters" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(
    section.getByText("MISMATCHED_FILTER_CITATION_LEAK"),
  ).toHaveCount(0);
  await expect(section.getByRole("alert")).toBeVisible();

  // 3. Malformed lists rejected cleanly without partial display
  await page.route(
    `**/workspaces/${orgA.id}/research/citations*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgA.id,
          filters: { ...validPayload.filters, domain: "alpha.example.org" },
          citations: "not-an-array",
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/citations`),
    ),
    section.getByRole("button", { name: "Refresh citations view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toBeVisible();

  // 4. Error with private marker, HTML markup, and stack trace must NOT render raw text; retry sits outside alert
  await page.route(
    `**/workspaces/${orgA.id}/research/citations*`,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            message:
              "<b>PRIVATE_CITATIONS_TOKEN_sk-999</b>\n at ResearchController.citations",
          },
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url().includes(`/workspaces/${orgA.id}/research/citations`) &&
        res.status() === 503,
    ),
    section.getByRole("button", { name: "Refresh citations view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toBeVisible();
  const errText = await section.innerText();
  expect(errText).not.toContain("PRIVATE_CITATIONS_TOKEN_sk-999");
  expect(errText).not.toContain("ResearchController.citations");
  expect(errText).not.toContain("<b>");
  await expect(
    section
      .getByRole("alert")
      .getByRole("button", { name: "Retry citations view" }),
  ).toHaveCount(0);

  // 5. Keyboard Enter retry loads valid report read-only and focuses heading
  const postCalls: string[] = [];
  const postListener = (req: import("@playwright/test").Request) => {
    if (req.method() !== "GET" && req.url().includes("/api/workspaces/")) {
      postCalls.push(`${req.method()} ${req.url()}`);
    }
  };
  page.on("request", postListener);
  const retryBtn = section.getByRole("button", {
    name: "Retry citations view",
  });
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByText(longMultilingualTitle)).toBeVisible();
  await expect(
    section.getByRole("heading", { name: "Citations & source traceability" }),
  ).toBeFocused();
  expect(postCalls).toEqual([]);
  page.off("request", postListener);

  // 6. Selected lineage job replaced by another jobId in 200 response must be rejected
  await page.route(
    `**/workspaces/${orgA.id}/research/strategy-lineage/${jobId}`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: orgA.id,
          notice: "Test notice",
          jobId: randomUUID(),
          jobStatus: "SUCCEEDED",
          agentRunId: null,
          agentRunState: "APPROVED",
          graphVersion: "0.8.0",
          reviewedAt: null,
          sourceApprovalRevalidatedAt: null,
          capturedAt: new Date().toISOString(),
          checkedAt: new Date().toISOString(),
          selection: null,
          staleSummary: validPayload.lineageJobs[0].staleSummary,
          capturedSources: [
            {
              sourceId: randomUUID(),
              capturedRevision: 1,
              title: "WRONG_LINEAGE_JOB_LEAK",
              category: "AUDIENCE",
              temporalScope: "CURRENT",
              sourceLabel: "Leak",
              sourceUrl: "https://leak.example.org/wrong-job",
              excludedAtExecution: false,
              executionExclusionReason: null,
              liveStatus: "CURRENT",
              isLiveCurrent: true,
              liveRevision: 1,
              liveReason: "Wrong job.",
            },
          ],
          recommendations: [],
          createdAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res
        .url()
        .includes(`/workspaces/${orgA.id}/research/strategy-lineage/${jobId}`),
    ),
    section.getByRole("button", { name: "Inspect lineage & drift" }).click(),
  ]);
  await expect(section.getByText("WRONG_LINEAGE_JOB_LEAK")).toHaveCount(0);
  await expect(section.getByRole("alert")).toBeVisible();

  // 7. Missing lineage 404 shows lineage error while preserving main citations report
  await page.route(
    `**/workspaces/${orgA.id}/research/strategy-lineage/${jobId}`,
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_404_LINEAGE" } }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(
            `/workspaces/${orgA.id}/research/strategy-lineage/${jobId}`,
          ) && res.status() === 404,
    ),
    section.getByRole("button", { name: "Retry lineage details" }).click(),
  ]);
  await expect(section.getByText(longMultilingualTitle)).toBeVisible();
  await expect(section.getByRole("alert")).not.toContainText(
    "PRIVATE_404_LINEAGE",
  );
  await expect(section.getByRole("alert")).toContainText(
    /no longer available/i,
  );

  // 8. Delayed lineage response from filter A cannot return under filter B even when job reappears
  const staleGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/research/strategy-lineage/${jobId}`,
    async (route) => {
      staleGate.arrived();
      await staleGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            readOnly: true,
            notice: "Old filter detail",
            jobId,
            jobStatus: "SUCCEEDED",
            agentRunId: null,
            agentRunState: "APPROVED",
            graphVersion: "0.8.0",
            reviewedAt: null,
            sourceApprovalRevalidatedAt: null,
            capturedAt: new Date().toISOString(),
            checkedAt: new Date().toISOString(),
            selection: null,
            staleSummary: validPayload.lineageJobs[0].staleSummary,
            capturedSources: [
              {
                sourceId: randomUUID(),
                capturedRevision: 1,
                title: "STALE_FILTER_LINEAGE_DETAIL",
                category: "AUDIENCE",
                temporalScope: "CURRENT",
                sourceLabel: "Old",
                sourceUrl: "https://old.example.org/detail",
                excludedAtExecution: false,
                executionExclusionReason: null,
                liveStatus: "CURRENT",
                isLiveCurrent: true,
                liveRevision: 1,
                liveReason: "Old filter.",
              },
            ],
            recommendations: [],
            createdAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
          }),
        });
      } catch {
        // Expected abort
      } finally {
        staleGate.finish();
      }
    },
    { times: 1 },
  );
  await section.getByRole("button", { name: "Hide lineage details" }).click();
  await section
    .getByRole("button", { name: "Inspect lineage & drift" })
    .click();
  await staleGate.started;
  await section.getByRole("button", { name: "Reset citation filters" }).click();
  staleGate.release();
  await staleGate.completed;
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText(longMultilingualTitle)).toBeVisible();
  await expect(section.getByText("STALE_FILTER_LINEAGE_DETAIL")).toHaveCount(0);

  // 9. Active 403/404/401 on report clears cached data and hides retry
  for (const status of [403, 404, 401] as const) {
    await page.route(
      `**/workspaces/${orgA.id}/research/citations*`,
      (route) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: `PRIVATE_${status}` } }),
        }),
      { times: 1 },
    );
    const denialResponse = page.waitForResponse(
      (res) =>
        res.url().includes(`/workspaces/${orgA.id}/research/citations`) &&
        res.status() === status,
    );
    await section
      .getByRole("button", { name: "Refresh citations view" })
      .click();
    await denialResponse;
    await expect(section.getByText(longMultilingualTitle)).toHaveCount(0);
    await expect(section.getByRole("alert")).not.toContainText(
      `PRIVATE_${status}`,
    );
    await expect(
      section.getByRole("button", { name: "Retry citations view" }),
    ).toHaveCount(0);
    if (status !== 401) {
      await section
        .getByRole("button", { name: "Refresh citations view" })
        .click();
      await expect(section.getByText(longMultilingualTitle)).toBeVisible();
    }
  }

  // 10. Delayed report aborted on workspace switch & 320px reflow check
  await section.getByRole("button", { name: "Refresh citations view" }).click();
  await expect(section.getByText(longMultilingualTitle)).toBeVisible();
  const switchGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/research/citations*`,
    async (route) => {
      switchGate.arrived();
      await switchGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...validPayload,
            organizationId: orgA.id,
            citations: [
              {
                ...validPayload.citations[0],
                title: "STALE_WORKSPACE_CITATION",
              },
            ],
          }),
        });
      } catch {
        // Expected abort
      } finally {
        switchGate.finish();
      }
    },
    { times: 1 },
  );
  await section.getByRole("button", { name: "Refresh citations view" }).click();
  await switchGate.started;
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  switchGate.release();
  await switchGate.completed;
  await expect(page.getByText("STALE_WORKSPACE_CITATION")).toHaveCount(0);

  await page.getByLabel("Active workspace").selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Citations & traceability" }).click();
  await expect(section.getByText(longMultilingualTitle)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Quality safety: rejects wrong workspace, mismatched applied filter, malformed lists, private errors, handles 401/403/404, retry focus, delayed switch, and 320px", async ({
  page,
}) => {
  const { orgA, orgB, longMultilingualTitle } =
    await seedTwoWorkspaceFixture(page);

  await page.getByRole("button", { name: "Quality & confidence" }).click();
  const section = page.getByRole("region", {
    name: "Research quality and confidence assessment",
  });
  await expect(section).toHaveAttribute("aria-busy", "false");
  const validPayload = await page.evaluate(async (orgId) => {
    const res = await fetch(
      `/api/workspaces/${orgId}/research/quality-assessment`,
      { credentials: "include" },
    );
    return res.json();
  }, orgA.id);

  // 1. Wrong organizationId rejected
  await page.route(
    `**/workspaces/${orgA.id}/research/quality-assessment*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgB.id,
          items: [
            { ...validPayload.items[0], title: "FOREIGN_QUALITY_ORG_LEAK" },
          ],
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/quality-assessment`),
    ),
    section.getByRole("button", { name: "Refresh quality view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("FOREIGN_QUALITY_ORG_LEAK")).toHaveCount(0);
  await expect(section.getByRole("alert")).toBeVisible();

  // 2. Changed applied filter rejected
  await section.getByLabel("Confidence tier").selectOption("MEDIUM");
  await page.route(
    `**/workspaces/${orgA.id}/research/quality-assessment*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgA.id,
          filters: { ...validPayload.filters, confidenceTier: "HIGH" },
          items: [{ ...validPayload.items[0], title: "MISMATCHED_TIER_LEAK" }],
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/quality-assessment`),
    ),
    section.getByRole("button", { name: "Apply quality filters" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("MISMATCHED_TIER_LEAK")).toHaveCount(0);
  await expect(section.getByRole("alert")).toBeVisible();

  // 3. Malformed lists rejected
  await page.route(
    `**/workspaces/${orgA.id}/research/quality-assessment*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...validPayload,
          organizationId: orgA.id,
          filters: { ...validPayload.filters, confidenceTier: "MEDIUM" },
          items: "bad-list",
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse((res) =>
      res.url().includes(`/workspaces/${orgA.id}/research/quality-assessment`),
    ),
    section.getByRole("button", { name: "Refresh quality view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toBeVisible();

  // 4. Error with private marker, HTML markup, and stack trace must NOT appear; retry outside alert
  await page.route(
    `**/workspaces/${orgA.id}/research/quality-assessment*`,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            message:
              "<b>PRIVATE_QUALITY_TOKEN_sk-888</b>\n at ResearchController.quality",
          },
        }),
      }),
    { times: 1 },
  );
  await Promise.all([
    page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(`/workspaces/${orgA.id}/research/quality-assessment`) &&
        res.status() === 503,
    ),
    section.getByRole("button", { name: "Refresh quality view" }).click(),
  ]);
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toBeVisible();
  const errText = await section.innerText();
  expect(errText).not.toContain("PRIVATE_QUALITY_TOKEN_sk-888");
  expect(errText).not.toContain("ResearchController.quality");
  expect(errText).not.toContain("<b>");
  await expect(
    section
      .getByRole("alert")
      .getByRole("button", { name: "Retry quality view" }),
  ).toHaveCount(0);

  // 5. Keyboard Enter retry loads valid report read-only and focuses heading
  const retryBtn = section.getByRole("button", { name: "Retry quality view" });
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByText(longMultilingualTitle).first()).toBeVisible();
  await expect(
    section.getByRole("heading", { name: "Quality & confidence assessment" }),
  ).toBeFocused();

  // 6. Active 403/404/401 clears cached data and hides retry
  for (const status of [403, 404, 401] as const) {
    await page.route(
      `**/workspaces/${orgA.id}/research/quality-assessment*`,
      (route) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: `PRIVATE_${status}` } }),
        }),
      { times: 1 },
    );
    const denialResponse = page.waitForResponse(
      (res) =>
        res
          .url()
          .includes(`/workspaces/${orgA.id}/research/quality-assessment`) &&
        res.status() === status,
    );
    await section.getByRole("button", { name: "Refresh quality view" }).click();
    await denialResponse;
    await expect(section.getByText(longMultilingualTitle)).toHaveCount(0);
    await expect(section.getByRole("alert")).not.toContainText(
      `PRIVATE_${status}`,
    );
    await expect(
      section.getByRole("button", { name: "Retry quality view" }),
    ).toHaveCount(0);
    if (status !== 401) {
      await section
        .getByRole("button", { name: "Refresh quality view" })
        .click();
      await expect(
        section.getByText(longMultilingualTitle).first(),
      ).toBeVisible();
    }
  }

  // 7. Delayed response aborted on workspace switch + 320px reflow
  await section.getByRole("button", { name: "Refresh quality view" }).click();
  await expect(section.getByText(longMultilingualTitle).first()).toBeVisible();
  const switchGate = makeGate();
  await page.route(
    `**/workspaces/${orgA.id}/research/quality-assessment*`,
    async (route) => {
      switchGate.arrived();
      await switchGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...validPayload,
            organizationId: orgA.id,
            filters: { ...validPayload.filters, confidenceTier: "MEDIUM" },
            items: [
              { ...validPayload.items[0], title: "STALE_WORKSPACE_QUALITY" },
            ],
          }),
        });
      } catch {
        // Expected abort
      } finally {
        switchGate.finish();
      }
    },
    { times: 1 },
  );
  await section.getByRole("button", { name: "Refresh quality view" }).click();
  await switchGate.started;
  await page.getByLabel("Active workspace").selectOption(orgB.id);
  switchGate.release();
  await switchGate.completed;
  await expect(page.getByText("STALE_WORKSPACE_QUALITY")).toHaveCount(0);

  await page.getByLabel("Active workspace").selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Research", exact: true })
    .click();
  await page.getByRole("button", { name: "Quality & confidence" }).click();
  await expect(section.getByText(longMultilingualTitle).first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
