import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";
import { digest, token } from "../../packages/core/security";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function loginAs(page: Page, user: Awaited<ReturnType<typeof actor>>) {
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

test("RESEARCH-01N browser: query/intent/FAQ planning from stored fields, workspace-isolated SEO draft preserving edits across tabs, dirty explorer preview, stale cancel, retry, and 320px/dark mode", async ({
  page,
}) => {
  test.setTimeout(90000);
  const orgA = await db.organization.create({
    data: { name: `Search Planner UI A ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `Search Planner UI B ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  await resetFixtureRateBudget();
  const userA = await actor(orgA.id, "OWNER");
  const userB = await actor(orgB.id, "OWNER");
  users.push(userA.id, userB.id);

  const recentObs = new Date(Date.now() - 2 * 86400000);
  for (const data of [
    {
      organizationId: orgA.id,
      createdBy: userA.id,
      revision: 5,
      title: "Approval Readiness Search Source",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Verified onboarding question notes.",
      insight: {
        kind: "SEARCH",
        query: "content approval readiness checklist",
        intent: "INFORMATIONAL",
        keywords: ["approval checklist", "content review"],
        questions: [
          "What evidence checks run before approval?",
          "Why are unreviewed records excluded?",
        ],
        answerAngle: "Explain reviewer gate and 30-day evidence freshness.",
        assumptions: "Recorded from workspace FAQ review.",
      },
      sourceUrl: "https://example.org/approval-faq",
      sourceLabel: "Approval FAQ",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: recentObs,
      reviewedBy: userA.id,
      reviewNote: "Verified FAQ.",
    },
    {
      organizationId: orgA.id,
      createdBy: userA.id,
      title: "Unreviewed Search Observation",
      category: "SEARCH" as const,
      temporalScope: "CURRENT" as const,
      summary: "Pending reviewer sign-off.",
      sourceUrl: "https://example.org/unrev-faq",
      sourceLabel: "Pending FAQ",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED" as const,
    },
  ]) {
    await db.researchRecord.create({ data });
  }

  await loginAs(page, userA);

  // 1. Start dirty Explorer draft to ensure cross-tab drill-down preserves BOTH Explorer edits and Search Planner edits
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  const titleInput = page.getByLabel("Research title");
  await titleInput.fill("KEEP UNSAVED EXPLORER EDIT FROM SEARCH");

  const plannerTab = page.getByRole("button", {
    name: "Search & answer planning",
    exact: true,
  });
  await plannerTab.focus();
  await page.keyboard.press("Enter");

  const plannerRegion = page.getByRole("region", {
    name: "Search and answer planning",
  });
  await expect(plannerRegion).toBeVisible();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");

  await expect(plannerRegion).toContainText(
    "No live keyword search volume, ranking telemetry, AI copy generation, or auto-publishing occurs.",
  );
  await expect(plannerRegion).toContainText(
    "content approval readiness checklist",
  );
  await expect(plannerRegion).toContainText(
    "What evidence checks run before approval?",
  );
  await expect(plannerRegion).toContainText("Unreviewed Search Observation");

  // Load labeled suggestion seed into planning draft and edit title manually
  await plannerRegion
    .getByRole("button", { name: "Load suggested seed (labeled draft)" })
    .click();
  const seoTitleInput = plannerRegion.getByLabel(/SEO title draft/);
  await seoTitleInput.fill("Approval Readiness Guide for Org A");

  // Verify switching to Explorer and back preserves BOTH unsaved drafts!
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(titleInput).toHaveValue(
    "KEEP UNSAVED EXPLORER EDIT FROM SEARCH",
  );
  await plannerTab.click();
  await expect(seoTitleInput).toHaveValue("Approval Readiness Guide for Org A");
  await expect(plannerRegion).toContainText("Unsaved planning draft edits");

  // Open source while Explorer is dirty -> Read-only preview at revision 5 preserves both drafts
  await plannerRegion
    .getByRole("button", { name: /Open source & revision/ })
    .first()
    .click();
  const previewCard = page.getByRole("region", {
    name: "Read-only source preview",
  });
  await expect(previewCard).toBeVisible();
  await expect(previewCard).toContainText("REVISION 5");
  await previewCard.getByRole("button", { name: "Close preview" }).click();

  // Save Org A draft locally & confirm workspace isolation against Org B
  await plannerRegion
    .getByRole("button", { name: "Save workspace draft" })
    .click();
  await expect(plannerRegion).toContainText(
    "Saved workspace-isolated search plan draft locally",
  );

  // Clean up dirty explorer before navigating to Org B
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();

  // Switch to Org B -> Org B MUST start with empty isolated planner draft (zero Org A leakage!)
  await loginAs(page, userB);
  await plannerTab.click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");
  await expect(plannerRegion.getByLabel(/SEO title draft/)).toHaveValue("");

  // Switch back to Org A -> Org A draft restored!
  await loginAs(page, userA);
  await plannerTab.click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");
  await expect(plannerRegion.getByLabel(/SEO title draft/)).toHaveValue(
    "Approval Readiness Guide for Org A",
  );

  // Stale response protection
  let releaseDelayed: (() => void) | null = null;
  let hits = 0;
  await page.route("**/research/search-planner**", async (route) => {
    hits += 1;
    if (hits === 1) {
      await new Promise<void>((resolve) => {
        releaseDelayed = resolve;
      });
    }
    await route.continue().catch(() => {});
  });
  await plannerRegion.getByLabel("Search market").fill("France");
  await plannerRegion
    .getByRole("button", { name: "Apply search filters" })
    .click();
  await plannerRegion
    .getByRole("button", { name: "Reset search filters" })
    .click();
  releaseDelayed?.();
  await page.unroute("**/research/search-planner**");
  await expect(plannerRegion).toContainText(
    "content approval readiness checklist",
  );

  // Error recovery
  let failOnce = true;
  await page.route("**/research/search-planner**", async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Simulated planner error" }),
      });
      return;
    }
    await route.continue().catch(() => {});
  });
  await plannerRegion
    .getByRole("button", { name: "Refresh search planner" })
    .click();
  await expect(plannerRegion.getByRole("alert")).toContainText(
    "Could not load search planner right now. Please try again.",
  );
  expect(await plannerRegion.innerText()).not.toContain(
    "Simulated planner error",
  );
  expect(
    await plannerRegion.getByRole("alert").getByRole("button").count(),
  ).toBe(0);
  await plannerRegion
    .getByRole("button", { name: "Retry search planner" })
    .click();
  await expect(plannerRegion).toContainText(
    "content approval readiness checklist",
  );
  await page.unroute("**/research/search-planner**");

  // Dark mode + 320px reflow + permission loss
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(
    plannerRegion.getByRole("combobox", { name: "Search intent" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await db.membership.deleteMany({
    where: { userId: userA.id, organizationId: orgA.id },
  });
  await plannerRegion
    .getByRole("button", { name: "Refresh search planner" })
    .click();
  await expect(plannerRegion.getByRole("alert")).toContainText(
    "This workspace search planner is no longer available.",
  );
  await expect(
    plannerRegion.getByRole("button", { name: "Retry search planner" }),
  ).toHaveCount(0);
});

test("RESEARCH-01N regression: same-workspace different-user isolation, signout/login, in-tab account switch, legacy v1 non-assignment, and revoked draft purge", async ({
  page,
}) => {
  test.setTimeout(90000);
  const orgA = await db.organization.create({
    data: { name: `Planner MultiUser Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id);

  await resetFixtureRateBudget();
  const ownerA = await actor(orgA.id, "OWNER");
  const editorB = await actor(orgA.id, "EDITOR");
  users.push(ownerA.id, editorB.id);

  const recentObs = new Date(Date.now() - 2 * 86400000);
  await db.researchRecord.create({
    data: {
      organizationId: orgA.id,
      createdBy: ownerA.id,
      revision: 2,
      title: "Shared OrgA Search Evidence",
      category: "SEARCH",
      temporalScope: "CURRENT",
      summary: "Shared query evidence inside Org A.",
      insight: {
        kind: "SEARCH",
        query: "workspace evidence audit guide",
        intent: "INFORMATIONAL",
        keywords: ["audit guide"],
        questions: ["Who verifies local drafts?"],
        answerAngle: "Bind local drafts strictly to workspace + session user.",
        assumptions: "Recorded during security verification.",
      },
      sourceUrl: "https://example.org/shared-search",
      sourceLabel: "Shared Search Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED",
      reviewedAt: recentObs,
      reviewedBy: ownerA.id,
      reviewNote: "Verified.",
    },
  });

  // Pre-seed legacy unscoped v1 draft: must NEVER be assigned to Owner A or Editor B
  await loginAs(page, ownerA);
  await page.evaluate((orgId) => {
    window.localStorage.setItem(
      `mos.research.searchPlannerDraft.v1.${orgId}`,
      JSON.stringify({
        saved: {
          targetQuery: "legacy leaked query",
          seoTitle: "LEGACY V1 SHOULD NOT APPEAR",
          metaDescription: "",
          answerOutline: "",
          selectedFaqIds: [],
          manualBoundaryConfirmed: true,
          seedProvenanceNote: "",
        },
        savedAt: "2026-12-01T00:00:00.000Z",
      }),
    );
  }, orgA.id);

  const plannerTab = page.getByRole("button", {
    name: "Search & answer planning",
    exact: true,
  });
  const plannerRegion = page.getByRole("region", {
    name: "Search and answer planning",
  });
  await plannerTab.click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");

  // 1. Legacy v1 draft was NOT auto-assigned to Owner A
  const seoTitleInput = plannerRegion.getByLabel(/SEO title draft/);
  await expect(seoTitleInput).toHaveValue("");

  // Owner A saves their confidential Org A draft locally
  await seoTitleInput.fill("Owner A Private Plan");
  await plannerRegion
    .getByRole("button", { name: "Save workspace draft" })
    .click();
  await expect(plannerRegion).toContainText(
    "Saved workspace-isolated search plan draft locally",
  );

  // Storage key must be v2 workspace+user-scoped
  const storageKeys = await page.evaluate(() =>
    Object.keys(window.localStorage),
  );
  expect(
    storageKeys.some((k) =>
      k.startsWith(
        `mos.research.searchPlannerDraft.v2.${orgA.id}.${ownerA.id}`,
      ),
    ),
  ).toBe(true);

  // 2. Explicit UI Sign out -> real UI login as Editor B in SAME orgA
  const [ownerRecord, editorRecord] = await Promise.all([
    db.user.findUniqueOrThrow({ where: { id: ownerA.id } }),
    db.user.findUniqueOrThrow({ where: { id: editorB.id } }),
  ]);

  async function uiSignInAfterSignOut(emailAddress: string) {
    const toggleToSignIn = page.locator(
      "main.auth-page .auth-form-panel > .auth-switch button",
    );
    if (await toggleToSignIn.isVisible().catch(() => false)) {
      const labelText = (await toggleToSignIn.textContent()) || "";
      if (labelText.includes("Sign in")) {
        await toggleToSignIn.click();
      }
    } else if (
      await page
        .getByRole("heading", { name: "Make room for better marketing." })
        .isVisible()
        .catch(() => false)
    ) {
      await page.getByRole("button", { name: "Sign in" }).first().click();
    }
    await expect(
      page.getByRole("heading", { name: "Welcome back." }),
    ).toBeVisible();
    await page.getByLabel("Email address").fill(emailAddress);
    await page.getByLabel("Password").fill("Verification-only password 123");
    await page.locator("form").getByRole("button", { name: "Sign in" }).click();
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

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator("main.auth-page")).toBeVisible();
  await uiSignInAfterSignOut(editorRecord.email);

  await plannerTab.click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");
  // Same-workspace different user NEVER sees Owner A's or legacy v1's draft
  await expect(plannerRegion.getByLabel(/SEO title draft/)).toHaveValue("");

  // Editor B saves their own isolated draft in SAME orgA
  await plannerRegion
    .getByLabel(/SEO title draft/)
    .fill("Editor B Separate Plan");
  await plannerRegion
    .getByRole("button", { name: "Save workspace draft" })
    .click();
  await expect(plannerRegion).toContainText(
    "Saved workspace-isolated search plan draft locally",
  );

  // 3. Logout & real UI re-login as Owner A -> restores Owner A's draft (never Editor B's)
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator("main.auth-page")).toBeVisible();
  await uiSignInAfterSignOut(ownerRecord.email);

  await plannerTab.click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");
  await expect(plannerRegion.getByLabel(/SEO title draft/)).toHaveValue(
    "Owner A Private Plan",
  );

  // 4. In-tab unsaved edits + session switch without page reload -> immediate purge of Owner A's draft
  await plannerRegion
    .getByLabel(/SEO title draft/)
    .fill("OWNER A UNSAVED SECRET");
  const freshEditorToken = token();
  await db.session.create({
    data: {
      userId: editorB.id,
      tokenHash: digest(freshEditorToken),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: freshEditorToken,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await plannerRegion
    .getByRole("button", { name: "Refresh search planner" })
    .click();
  await expect(plannerRegion).toHaveAttribute("aria-busy", "false");
  await expect(plannerRegion.getByLabel(/SEO title draft/)).toHaveValue(
    "Editor B Separate Plan",
  );
  await expect(page.locator(".research-workspace")).not.toContainText(
    "OWNER A UNSAVED SECRET",
  );

  // 5. Membership revocation blocks stale restoration and purges revoked user's local draft
  await db.membership.deleteMany({
    where: { userId: editorB.id, organizationId: orgA.id },
  });
  await plannerRegion
    .getByRole("button", { name: "Refresh search planner" })
    .click();
  await expect(plannerRegion.getByRole("alert")).toContainText(
    "This workspace search planner is no longer available.",
  );
  await expect(
    plannerRegion.getByRole("button", { name: "Retry search planner" }),
  ).toHaveCount(0);
  const remainingEditorDraft = await page.evaluate(
    ({ orgId, userId }) =>
      window.localStorage.getItem(
        `mos.research.searchPlannerDraft.v2.${orgId}.${userId}`,
      ),
    { orgId: orgA.id, userId: editorB.id },
  );
  expect(remainingEditorDraft).toBeNull();
});
