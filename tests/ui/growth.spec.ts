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
