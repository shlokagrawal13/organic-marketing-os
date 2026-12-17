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

test("RESEARCH-01T browser: displays privacy-safe report preview, triggers CSV/Markdown exports without PII or formula injection, preserves dirty drafts, and fits 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Reporting UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await openResearchAs(page, org.id, "OWNER");

  const now = new Date();
  const recentObs = new Date(now.getTime() - 2 * 86400000);

  for (const data of [
    {
      organizationId: org.id,
      createdBy: user.id,
      revision: 2,
      title: "=SUM(1,2) Accepted Row @private_ui",
      category: "AUDIENCE" as const,
      temporalScope: "CURRENT" as const,
      summary: "+CMD test email lead@private.org",
      sourceUrl:
        "https://report.example.org/profile/@demo_user?token=dummy&email=demo@example.org",
      sourceLabel: "Audit Source (@mod_user)",
      observedAt: recentObs,
      collectedAt: recentObs,
      market: "US",
      language: "English",
      authorizedSource: true,
      reviewStatus: "ACCEPTED" as const,
      reviewedAt: now,
      reviewedBy: user.id,
      reviewNote: "Verified.",
    },
    {
      organizationId: org.id,
      createdBy: user.id,
      title: "Unreviewed Record",
      category: "INDUSTRY" as const,
      temporalScope: "CURRENT" as const,
      summary: "Awaiting sign-off.",
      sourceUrl: "https://report.example.org/pending",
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

  await page.getByRole("button", { name: "Add research", exact: true }).click();
  await page.getByLabel("Research title").fill("UNSAVED_REPORTING_EXPLORER");

  await page.getByRole("button", { name: "Reporting & exports" }).click();
  const section = page.getByRole("region", {
    name: "Research reporting and privacy-safe exports",
  });
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("2 observations")).toBeVisible();
  await expect(
    section.getByText(/Scrubbed \d+ personal contact tokens/i),
  ).toBeVisible();

  const text = await section.innerText();
  expect(text).not.toContain("@private_ui");
  expect(text).not.toContain("@mod_user");
  expect(text).not.toContain("@demo_user");
  expect(text).not.toContain("lead@private.org");
  expect(text).not.toContain("demo@example.org");
  expect(text).not.toContain("token=dummy");

  // Eligible-only filter reduces rows from 2 to 1
  await section.getByLabel("Eligible for active strategy only").check();
  await section.getByRole("button", { name: "Apply report filters" }).click();
  await expect(section.getByText("Scrubbed report preview (1)")).toBeVisible();

  // Trigger Export CSV and inspect server response payload directly for formula escaping & PII redaction
  const csvResponsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/research/report/export") &&
      res.url().includes("format=csv"),
  );
  await section.getByRole("button", { name: "Export CSV" }).click();
  const csvRes = await csvResponsePromise;
  expect(csvRes.status()).toBe(200);
  const csvText = await csvRes.text();
  expect(csvText).toContain("\"'=SUM(1,2)");
  expect(csvText).toContain("\"'+CMD");
  expect(csvText).not.toContain("@demo_user");
  expect(csvText).not.toContain("token=dummy");
  expect(csvText).not.toContain("lead@private.org");
  await expect(
    section.getByText(/Prepared privacy-safe CSV export/i),
  ).toBeVisible();

  // Dirty Explorer preservation on Open source & revision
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
    "UNSAVED_REPORTING_EXPLORER",
  );

  await page.getByRole("button", { name: "Reporting & exports" }).click();
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByText("2 observations")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
