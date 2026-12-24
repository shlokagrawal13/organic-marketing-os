import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  captureResearchSnapshot,
  resolveResearchContext,
  type ResearchCandidate,
} from "../../packages/core/research-context";
import { reviewStrategyReferences } from "../../packages/core/strategy-references";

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

async function seedStrategyReviewSession(page: Page) {
  test.setTimeout(120000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Strategy Review Safety Org", timezone: "UTC" },
  });
  const otherOrg = await db.organization.create({
    data: { name: "Foreign Strategy Org", timezone: "UTC" },
  });
  orgs.push(org.id, otherOrg.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);
  await db.membership.create({
    data: { organizationId: otherOrg.id, userId: owner.id, role: "OWNER" },
  });

  const now = new Date();
  const sourceId = randomUUID();
  const foreignSourceId = randomUUID();
  const summary =
    "Synthetic manual observation: audience asked for clear walkthroughs with real examples.";

  const candidate: ResearchCandidate = {
    id: sourceId,
    organizationId: org.id,
    revision: 2,
    title: "日本語 & हिन्दी Strategy Source",
    category: "AUDIENCE",
    temporalScope: "CURRENT",
    summary,
    sourceUrl:
      "https://public.org/research/very/long/path/segment/0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz",
    sourceLabel: "Synthetic public publication",
    observedAt: new Date(now.getTime() - 120_000),
    collectedAt: new Date(now.getTime() - 90_000),
    reviewedAt: new Date(now.getTime() - 60_000),
    market: "India",
    language: "English",
    provenance: "MANUAL",
    reviewStatus: "ACCEPTED",
    authorizedSource: true,
    insight: {
      kind: "AUDIENCE",
      segment: "Beginners",
      observedNeed: "Clear step-by-step walkthroughs",
      interests: [],
      questions: ["How do I start?"],
      painPoints: [],
      proposedResponse: "Publish a concise checklist",
      assumptions: "Single synthetic observation only.",
    },
  };
  const foreignCandidate: ResearchCandidate = {
    ...candidate,
    id: foreignSourceId,
    organizationId: otherOrg.id,
    title: "FOREIGN_ORG_LEAK_SOURCE",
  };

  const validSnapshot = captureResearchSnapshot(org.id, [candidate], now);
  const validResearch = resolveResearchContext(
    validSnapshot,
    org.id,
    [candidate],
    now,
  );
  const foreignSnapshot = captureResearchSnapshot(
    otherOrg.id,
    [foreignCandidate],
    now,
  );
  const foreignResearch = resolveResearchContext(
    foreignSnapshot,
    otherOrg.id,
    [foreignCandidate],
    now,
  );

  const output = {
    title: "Synthetic Strategy Safety Fixture",
    goal: "Explain product workflow clearly",
    audience: "Beginners",
    positioning: "Clear practical guidance",
    pillars: [{ name: "Education", purpose: "Teach simply" }],
    ideas: [
      {
        title: "Checklist post",
        hook: "Start in 5 minutes",
        platform: "YouTube",
        format: "Video",
        purpose: "Guide",
        cta: "Watch next",
      },
    ],
    cadence: "Weekly",
    experiments: [],
    assumptions: ["Synthetic fixture only"],
    recommendations: [
      {
        id: "rec-good",
        recommendation: "Publish a concise checklist walkthrough",
        basis: "RESEARCH" as const,
        sourceRefs: [
          {
            sourceId,
            revision: 2,
            quote: "audience asked for clear walkthroughs",
          },
        ],
        assumption: "May not generalize beyond this observation.",
      },
    ],
  };

  const citationReview = reviewStrategyReferences(
    output,
    validResearch,
    org.id,
    now,
  );
  const finalReview = {
    passed: true,
    findings: [],
    citationReview,
  };

  const job = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "Create a synthetic strategy for safety verification" },
      output,
      status: "SUCCEEDED",
      createdAt: now,
    },
  });
  const run = await db.aIAgentRun.create({
    data: {
      organizationId: org.id,
      jobId: job.id,
      graphVersion: "2026-09-29.1",
      task: "strategy",
      state: "AWAITING_REVIEW",
      frozenContext: {
        task: "strategy",
        input: {
          prompt: "Create a synthetic strategy for safety verification",
        },
        brand: {
          name: "Private Brand Sentinel",
          research: validResearch,
        },
        requestCreatedAt: now.toISOString(),
      },
      finalReview,
    },
  });

  // Also seed a legacy job with no frozen research snapshot for empty/legacy check
  const legacyJob = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "Legacy strategy without captured research" },
      output: {
        ...output,
        title: "Legacy Strategy Fixture",
        recommendations: undefined,
      },
      status: "SUCCEEDED",
      createdAt: new Date(now.getTime() - 60_000),
    },
  });
  await db.aIAgentRun.create({
    data: {
      organizationId: org.id,
      jobId: legacyJob.id,
      graphVersion: "2026-09-29.1",
      task: "strategy",
      state: "AWAITING_REVIEW",
      frozenContext: {
        task: "strategy",
        input: { prompt: "Legacy strategy without captured research" },
        brand: { name: "Legacy Brand" },
        requestCreatedAt: new Date(now.getTime() - 60_000).toISOString(),
      },
      finalReview: { passed: true, findings: [] },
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

  return {
    org,
    otherOrg,
    owner,
    job,
    run,
    legacyJob,
    candidate,
    validResearch,
    foreignResearch,
  };
}

async function openCreateWithAi(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Create with AI", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Synthetic Strategy Safety Fixture",
      exact: true,
    }),
  ).toBeVisible();
}

test("Batch A, B, C & E: rejects wrong-org and wrong-job 200 traces, redacts raw error markers, handles 401/403/404/503/malformed/delayed/rapid clicks, preserves legacy, and fits 320px", async ({
  page,
}) => {
  const ctx = await seedStrategyReviewSession(page);
  const { org, otherOrg, job, run, validResearch, foreignResearch } = ctx;

  let mode:
    | "wrongOrg"
    | "wrongJob"
    | "privateError"
    | "malformed"
    | "deny403"
    | "deny401"
    | "missing404"
    | "valid"
    | "delayed" = "wrongOrg";
  let releaseDelayed: (() => void) | null = null;
  let traceCalls = 0;

  await page.route(
    `**/api/workspaces/${org.id}/ai/jobs/${job.id}/research`,
    async (route) => {
      traceCalls += 1;
      if (mode === "wrongOrg") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: run.id,
            organizationId: otherOrg.id,
            jobId: job.id,
            frozenContext: { brand: { research: foreignResearch } },
            steps: [
              { id: "secret-step", usage: { providerRequestId: "req_SECRET" } },
            ],
          }),
        });
        return;
      }
      if (mode === "wrongJob") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: run.id,
            organizationId: org.id,
            jobId: randomUUID(),
            frozenContext: {
              brand: {
                research: {
                  ...validResearch,
                  evidence: validResearch.evidence.map((e) => ({
                    ...e,
                    title: "WRONG_JOB_TRACE_LEAK",
                  })),
                },
              },
            },
          }),
        });
        return;
      }
      if (mode === "privateError") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "<b>PRIVATE_TRACE_ERR_TOKEN_sk-secret999</b>\n    at AIController.trace (ai.ts:150:1)",
            },
          }),
        });
        return;
      }
      if (mode === "malformed") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: run.id,
            organizationId: org.id,
            jobId: job.id,
            frozenContext: {
              brand: {
                research: {
                  ...validResearch,
                  evidence: [
                    {
                      ...validResearch.evidence[0],
                      sourceUrl: "javascript:alert(1)",
                    },
                  ],
                },
              },
            },
          }),
        });
        return;
      }
      if (mode === "deny403") {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden detail" } }),
        });
        return;
      }
      if (mode === "deny401") {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Unauthorized detail" } }),
        });
        return;
      }
      if (mode === "missing404") {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Not found detail" } }),
        });
        return;
      }
      if (mode === "delayed") {
        await new Promise<void>((resolve) => {
          releaseDelayed = resolve;
        });
        try {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              id: run.id,
              organizationId: org.id,
              jobId: job.id,
              frozenContext: {
                brand: {
                  research: {
                    ...validResearch,
                    evidence: validResearch.evidence.map((e) => ({
                      ...e,
                      title: "STALE_DELAYED_TRACE",
                    })),
                  },
                },
              },
            }),
          });
        } catch {
          // Expected abort on switch/replacement
        }
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: run.id,
          organizationId: org.id,
          jobId: job.id,
          frozenContext: { brand: { research: validResearch } },
        }),
      });
    },
  );

  await openCreateWithAi(page);
  const firstCard = page
    .getByRole("region", { name: "Strategy research context" })
    .first();
  const loadBtn = firstCard.getByRole("button", {
    name: "View research sources",
    exact: true,
  });

  // 1. Wrong organizationId in 200 trace MUST be rejected with zero leaked content
  await loadBtn.click();
  await expect(firstCard.getByText("FOREIGN_ORG_LEAK_SOURCE")).toHaveCount(0);
  await expect(firstCard.getByRole("alert")).toBeVisible();

  // 2. Wrong jobId in 200 trace MUST be rejected with zero leaked content
  mode = "wrongJob";
  await loadBtn.click();
  await expect(firstCard.getByText("WRONG_JOB_TRACE_LEAK")).toHaveCount(0);
  await expect(firstCard.getByRole("alert")).toBeVisible();

  // 3. Raw error containing synthetic private marker, markup, and stack trace MUST NOT appear
  mode = "privateError";
  await loadBtn.click();
  await expect(firstCard.getByRole("alert")).toBeVisible();
  const cardText = await firstCard.innerText();
  expect(cardText).not.toContain("PRIVATE_TRACE_ERR_TOKEN_sk-secret999");
  expect(cardText).not.toContain("AIController.trace");
  expect(cardText).not.toContain("<b>");

  // 4. Malformed 200 (unsafe javascript: sourceUrl) MUST be rejected without rendering a link
  mode = "malformed";
  await loadBtn.click();
  await expect(firstCard.getByRole("link")).toHaveCount(0);
  await expect(firstCard.getByRole("alert")).toBeVisible();

  // 5. Explicit Retry / View research sources succeeds read-only, moves focus to result heading, and displays multilingual title & safe link
  const postRequests: string[] = [];
  const postListener = (req: import("@playwright/test").Request) => {
    if (req.method() !== "GET" && req.url().includes("/api/workspaces/")) {
      postRequests.push(`${req.method()} ${req.url()}`);
    }
  };
  page.on("request", postListener);
  mode = "valid";
  const retryBtn = firstCard.getByRole("button", {
    name: "Try again",
    exact: true,
  });
  await expect(
    firstCard
      .getByRole("alert")
      .getByRole("button", { name: "Try again", exact: true }),
  ).toHaveCount(0);
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(
    firstCard.getByText("日本語 & हिन्दी Strategy Source", { exact: true }),
  ).toBeVisible();
  await expect(
    firstCard.getByRole("heading", {
      name: "1 reviewed source selected",
      exact: true,
    }),
  ).toBeFocused();
  await expect(
    firstCard.getByRole("link", { name: "Synthetic public publication" }),
  ).toHaveAttribute("href", ctx.candidate.sourceUrl);
  expect(postRequests).toEqual([]);
  page.off("request", postListener);

  // 5b. Rapid duplicate clicks send only one read while in flight
  mode = "delayed";
  const callsBeforeRapid = traceCalls;
  await loadBtn.evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await page.waitForTimeout(100);
  expect(traceCalls - callsBeforeRapid).toBe(1);
  if (releaseDelayed) (releaseDelayed as () => void)();
  releaseDelayed = null;
  await expect(firstCard.getByText("STALE_DELAYED_TRACE")).toBeVisible();

  // 6. Active 403/404/401 clear previously rendered sources
  for (const [m, expected] of [
    ["deny403", "do not have access"],
    ["missing404", "no longer available"],
    ["deny401", "Session expired"],
  ] as const) {
    mode = "valid";
    await loadBtn.click();
    await expect(
      firstCard.getByText("日本語 & हिन्दी Strategy Source", { exact: true }),
    ).toBeVisible();
    mode = m;
    await loadBtn.click();
    await expect(
      firstCard.getByText("日本語 & हिन्दी Strategy Source", { exact: true }),
    ).toHaveCount(0);
    await expect(firstCard.getByRole("alert")).toContainText(
      new RegExp(expected, "i"),
    );
    await expect(
      firstCard.getByRole("button", { name: "Try again", exact: true }),
    ).toHaveCount(0);
  }

  // 7. Delayed request aborted on rapid switch / workspace change
  mode = "delayed";
  releaseDelayed = null;
  await loadBtn.click();
  await page.getByLabel("Active workspace").selectOption(otherOrg.id);
  if (releaseDelayed) (releaseDelayed as () => void)();
  await page.waitForTimeout(200);
  await expect(page.getByText("STALE_DELAYED_TRACE")).toHaveCount(0);

  // 8. Legacy job without captured research preserves honest legacy message & 320px reflow
  await page.getByLabel("Active workspace").selectOption(org.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Create with AI", exact: true })
    .click();
  const cards = page.getByRole("region", { name: "Strategy research context" });
  const legacyCard = cards.nth(1);
  await legacyCard
    .getByRole("button", { name: "View research sources", exact: true })
    .click();
  await expect(
    legacyCard.getByText(/This older job has no captured research/i),
  ).toBeVisible();

  mode = "valid";
  await cards
    .first()
    .getByRole("button", { name: "View research sources", exact: true })
    .click();
  await expect(
    cards.first().getByText("日本語 & हिन्दी Strategy Source", { exact: true }),
  ).toBeVisible();

  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  expect(traceCalls).toBeGreaterThanOrEqual(8);
});

test("Batch D: recommendation citation review never displays mismatched, duplicate, or unsafe references as verified", async ({
  page,
}) => {
  const ctx = await seedStrategyReviewSession(page);
  const { org, job } = ctx;

  // Replace the job output & finalReview with adversarial duplicate/unsafe/mismatched citation rows
  await db.aIJob.update({
    where: { id: job.id },
    data: {
      output: {
        title: "Synthetic Strategy Safety Fixture",
        goal: "Check citation review",
        audience: "Beginners",
        positioning: "Safe",
        pillars: [{ name: "P1", purpose: "Teach" }],
        ideas: [
          {
            title: "Idea 1",
            hook: "Hook 1",
            platform: "YouTube",
            format: "Video",
            purpose: "Guide",
            cta: "Read",
          },
        ],
        cadence: "Weekly",
        experiments: [],
        assumptions: ["Test only"],
        recommendations: [
          {
            id: "dup-rec",
            recommendation: "Duplicate review row must never show matched",
            basis: "RESEARCH",
            sourceRefs: [
              {
                sourceId: ctx.candidate.id,
                revision: 2,
                quote: "audience asked for clear walkthroughs",
              },
            ],
            assumption: "",
          },
          {
            id: "unsafe-url-rec",
            recommendation: "Unsafe URL reference must not render a link",
            basis: "RESEARCH",
            sourceRefs: [
              {
                sourceId: ctx.candidate.id,
                revision: 2,
                quote: "audience asked for clear walkthroughs",
              },
            ],
            assumption: "",
          },
          {
            id: "mismatch-rec",
            recommendation:
              "Mismatched index/id must stay unchecked or blocked",
            basis: "RESEARCH",
            sourceRefs: [
              {
                sourceId: ctx.candidate.id,
                revision: 2,
                quote: "audience asked for clear walkthroughs",
              },
            ],
            assumption: "",
          },
        ],
      },
    },
  });
  await db.aIAgentRun.update({
    where: { jobId: job.id },
    data: {
      finalReview: {
        passed: true,
        findings: [],
        citationReview: {
          version: "strategy-references-2026-10-18",
          status: "PASSED",
          passed: true,
          checkedAt: new Date().toISOString(),
          policy: "Check excerpts.",
          issues: [],
          recommendations: [
            {
              index: 0,
              id: "dup-rec",
              status: "MATCHED_REFERENCES",
              issues: [],
              references: [
                {
                  sourceId: ctx.candidate.id,
                  revision: 2,
                  quote: "audience asked for clear walkthroughs",
                  sourceUrl: ctx.candidate.sourceUrl,
                  sourceLabel: "Fake first duplicate",
                },
              ],
            },
            {
              index: 0,
              id: "dup-rec",
              status: "BLOCKED",
              issues: ["REVISION_MISMATCH"],
              references: [],
            },
            {
              index: 1,
              id: "unsafe-url-rec",
              status: "MATCHED_REFERENCES",
              issues: [],
              references: [
                {
                  sourceId: ctx.candidate.id,
                  revision: 2,
                  quote: "audience asked for clear walkthroughs",
                  sourceUrl: "javascript:alert(1)",
                  sourceLabel: "Evil link",
                },
              ],
            },
            {
              index: 9,
              id: "mismatch-rec",
              status: "MATCHED_REFERENCES",
              issues: [],
              references: [],
            },
          ],
        },
      },
    },
  });

  await openCreateWithAi(page);
  const reviewRegion = page
    .getByRole("region", { name: "Recommendation source review" })
    .first();
  await expect(reviewRegion).toBeVisible();
  await expect(
    reviewRegion.getByText("Source excerpt matched — review its relevance"),
  ).toHaveCount(0);
  await expect(reviewRegion.getByRole("link")).toHaveCount(0);
  await expect(reviewRegion.getByRole("alert")).toBeVisible();
});
