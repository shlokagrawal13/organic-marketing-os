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

test("RESEARCH-01R browser: assembles verified cited brief, isolates v2 drafts per (workspace, user), preserves dirty Explorer edits, and fits 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Brief UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);

  await resetFixtureRateBudget();
  const [ownerA, editorB] = await Promise.all([
    actor(org.id, "OWNER"),
    actor(org.id, "EDITOR"),
  ]);
  users.push(ownerA.id, editorB.id);

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: ownerA.id,
      revision: 3,
      title: "Cited Brief Evidence by @mod_ui",
      category: "INDUSTRY",
      temporalScope: "CURRENT",
      summary: "Structured citations lift reader confidence.",
      insight: {
        kind: "INDUSTRY",
        topic: "Attribution clarity",
        observedPattern: "Readers inspect primary links before forwarding",
        businessRelevance: "Higher trust",
        proposedOpportunity: "Pin revision-verified sources in every brief.",
        counterSignals: ["Short social clips need compact labels"],
        assumptions: "Qualitative interview summary.",
      },
      sourceUrl:
        "https://brief.example.org/profile/@demo_user?token=dummy&email=demo@example.org",
      sourceLabel: "Editorial Guide (@host_mod)",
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

  await db.researchRecord.create({
    data: {
      organizationId: org.id,
      createdBy: ownerA.id,
      title: "Unreviewed Excluded Record",
      category: "AUDIENCE",
      temporalScope: "CURRENT",
      summary: "Awaiting sign-off.",
      sourceUrl: "https://brief.example.org/pending",
      sourceLabel: "Pending Source",
      observedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "UNREVIEWED",
    },
  });

  await loginAs(page, ownerA);

  // Create unsaved Explorer edit before opening Brief tab
  await page.getByRole("button", { name: "Add research", exact: true }).click();
  await page.getByLabel("Research title").fill("KEEP_EXPLORER_BEFORE_BRIEF");

  await page.getByRole("button", { name: "Content brief prep" }).click();
  const region = page.getByRole("region", {
    name: "Research-to-content brief preparation",
  });
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(
    region.getByText("Eligible research citations (1)"),
  ).toBeVisible();
  await expect(
    region.getByText("Ineligible records excluded from brief selection (1)"),
  ).toBeVisible();

  // Privacy scrubbing check on candidates
  const candText = await region.innerText();
  expect(candText).not.toContain("@mod_ui");
  expect(candText).not.toContain("@host_mod");
  expect(candText).not.toContain("@demo_user");
  expect(candText).not.toContain("demo@example.org");
  expect(candText).not.toContain("token=dummy");

  // Preserve Explorer dirty edit when previewing candidate source
  await region.getByRole("button", { name: "Open source & revision" }).click();
  await expect(
    page.getByRole("region", { name: "Read-only source preview" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Evidence explorer", exact: true })
    .click();
  await expect(page.getByLabel("Research title")).toHaveValue(
    "KEEP_EXPLORER_BEFORE_BRIEF",
  );

  // Discard Explorer edit and assemble a verified brief as Owner A
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Cancel editing", exact: true })
    .click();
  await page.getByRole("button", { name: "Content brief prep" }).click();
  await expect(region).toHaveAttribute("aria-busy", "false");

  await region.getByRole("checkbox").first().check();
  await region.getByLabel("Brief topic").fill("Owner A Confidential Brief");
  await region.getByLabel("Target format").selectOption("NEWSLETTER");
  await region.getByRole("button", { name: "Assemble verified brief" }).click();

  const output = region.getByRole("region", { name: "Assembled brief output" });
  await expect(output).toBeVisible();
  await expect(output).toContainText("Short social clips need compact labels");
  await expect(output).toContainText("## Verified Citations");

  const copy = output.getByRole("button", { name: "Copy brief Markdown" });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
  });
  await copy.click();
  await expect(output.getByRole("status")).toHaveText(
    "Clipboard access unavailable; copy the Markdown block directly below.",
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(text: string) {
          if (
            text !==
            document.querySelector('[aria-label="Assembled brief output"] pre')
              ?.textContent
          ) {
            throw new Error("Unexpected clipboard text");
          }
        },
      },
    });
  });
  await copy.click();
  await expect(output.getByRole("status")).toHaveText(
    "Copied citation-backed brief Markdown to clipboard.",
  );
  await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));

  // Verify v2 localStorage isolation across real UI Sign out -> Sign in as Editor B
  const keys = await page.evaluate(() => Object.keys(window.localStorage));
  expect(
    keys.some((k) =>
      k.startsWith(`mos.research.contentBriefDraft.v2.${org.id}.${ownerA.id}`),
    ),
  ).toBe(true);

  const editorRecord = await db.user.findUniqueOrThrow({
    where: { id: editorB.id },
  });
  const ownerRecord = await db.user.findUniqueOrThrow({
    where: { id: ownerA.id },
  });

  async function signInAs(emailAddress: string) {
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

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator("main.auth-page")).toBeVisible();
  await signInAs(editorRecord.email);

  await page.getByRole("button", { name: "Content brief prep" }).click();
  await expect(region).toHaveAttribute("aria-busy", "false");
  // Same-org Editor B must NOT see Owner A's brief draft or selection
  await expect(region.getByLabel("Brief topic")).toHaveValue("");
  await expect(region.getByRole("checkbox").first()).not.toBeChecked();

  // Sign back in as Owner A and confirm Owner A's brief draft is intact
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator("main.auth-page")).toBeVisible();
  await signInAs(ownerRecord.email);

  await page.getByRole("button", { name: "Content brief prep" }).click();
  await expect(region).toHaveAttribute("aria-busy", "false");
  await expect(region.getByLabel("Brief topic")).toHaveValue(
    "Owner A Confidential Brief",
  );
  await expect(region.getByRole("checkbox").first()).toBeChecked();

  // 320px + dark + forced-colors check
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
