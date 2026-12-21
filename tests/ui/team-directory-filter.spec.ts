import { expect, test, type Page } from "@playwright/test";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function signIn(page: Page, cookieHeader: string) {
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookieHeader.split("=")[1],
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

test("TEAM-DIR: local filter combines query/role, preserves duplicate-name IDs, keeps zero persistence, resets on workspace/role denial, and reflows at 320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Directory Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Directory Beta", timezone: "UTC" },
  });
  orgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  userIds.push(owner.id);
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const priyaEditorId = "11111111-1111-4111-8111-111111111102";
  const priyaCreatorId = "11111111-1111-4111-8111-111111111103";
  const zoeId = "11111111-1111-4111-8111-111111111104";
  const betaMemberId = "22222222-2222-4222-8222-222222222201";

  let alphaMembers = [
    {
      userId: owner.id,
      role: "OWNER",
      user: { name: "Alpha Owner", email: "owner@alpha.example.test" },
    },
    {
      userId: priyaEditorId,
      role: "EDITOR",
      user: { name: "Priya Sharma", email: "priya.editor@alpha.example.test" },
    },
    {
      userId: priyaCreatorId,
      role: "CREATOR",
      user: { name: "Priya Sharma", email: "priya.creator@alpha.example.test" },
    },
    {
      userId: zoeId,
      role: "ANALYST",
      user: { name: "Zo\u00e9 Mart\u00edn", email: "zoe@alpha.example.test" },
    },
  ];
  const alphaInvitations = [
    {
      id: "33333333-3333-4333-8333-333333333301",
      email: "priya.pending@alpha.example.test",
      role: "CREATOR",
    },
    {
      id: "33333333-3333-4333-8333-333333333302",
      email: "guest.client@alpha.example.test",
      role: "CLIENT",
    },
  ];

  let alphaGetCount = 0;
  let alphaGetMode: "ok" | "empty" | "403" = "ok";
  let deletedIds: string[] = [];

  await page.route(`**/workspaces/${orgA.id}/team`, async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    alphaGetCount += 1;
    if (alphaGetMode === "403") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Your role does not allow this action." },
        }),
      });
      return;
    }
    if (alphaGetMode === "empty") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ members: [], invitations: [] }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        members: alphaMembers,
        invitations: alphaInvitations,
      }),
    });
  });

  await page.route(`**/workspaces/${orgA.id}/team/*`, async (route) => {
    if (route.request().method() === "DELETE") {
      const targetId = route.request().url().split("/").pop() ?? "";
      deletedIds.push(targetId);
      alphaMembers = alphaMembers.filter((m) => m.userId !== targetId);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
      return;
    }
    await route.continue();
  });

  await page.route(`**/workspaces/${orgB.id}/team`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        members: [
          {
            userId: betaMemberId,
            role: "OWNER",
            user: { name: "Beta Owner", email: "owner@beta.example.test" },
          },
        ],
        invitations: [],
      }),
    });
  });

  await signIn(page, owner.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  const teamPanel = page.getByRole("region", { name: "Team management" });
  const search = teamPanel.getByLabel("Find members or invitations");
  const roleSelect = teamPanel.getByLabel("Filter by role");
  const clearBtn = teamPanel.getByRole("button", {
    name: "Clear filters",
    exact: true,
  });

  await expect(
    teamPanel.getByText(
      "Showing 4 of 4 loaded members · 2 of 2 loaded invitations.",
    ),
  ).toBeVisible();
  await expect(clearBtn).toBeDisabled();
  const getsAfterInitialLoad = alphaGetCount;

  // Owner self-protection: OWNER row never renders Remove
  await expect(
    teamPanel
      .locator(`[data-member-id="${owner.id}"]`)
      .getByRole("button", { name: "Remove" }),
  ).toHaveCount(0);

  // Unicode case-insensitive search (purely local, 0 extra API calls)
  await search.fill("  ZO\u0065\u0301  ");
  await expect(
    teamPanel.getByText(
      "Showing 1 of 4 loaded members · 0 of 2 loaded invitations.",
    ),
  ).toBeVisible();
  await expect(teamPanel.locator(`[data-member-id="${zoeId}"]`)).toBeVisible();
  await expect(
    teamPanel.getByText("No pending invitations match the current filters."),
  ).toBeVisible();
  expect(alphaGetCount).toBe(getsAfterInitialLoad);

  // Zero persistence in URL, localStorage, or sessionStorage
  const persisted = await page.evaluate(() => ({
    href: window.location.href,
    local: JSON.stringify(window.localStorage),
    session: JSON.stringify(window.sessionStorage),
  }));
  expect(persisted.href).not.toContain("zo");
  expect(persisted.local.toLowerCase()).not.toContain("priya");
  expect(persisted.local.toLowerCase()).not.toContain("zoe");
  expect(persisted.session.toLowerCase()).not.toContain("zoe");

  // Combined search + exact role filter across duplicate names
  await search.fill("priya");
  await roleSelect.selectOption("CREATOR");
  await expect(
    teamPanel.getByText(
      "Showing 1 of 4 loaded members · 1 of 2 loaded invitations.",
    ),
  ).toBeVisible();
  await expect(
    teamPanel.locator(`[data-member-id="${priyaCreatorId}"]`),
  ).toBeVisible();
  await expect(
    teamPanel.locator(`[data-member-id="${priyaEditorId}"]`),
  ).toHaveCount(0);
  await expect(
    teamPanel.locator(
      '[data-invitation-id="33333333-3333-4333-8333-333333333301"]',
    ),
  ).toBeVisible();

  // Filtered action targets exact stable userId (never wrong duplicate-named sibling)
  page.once("dialog", (d) => d.accept());
  await teamPanel
    .locator(`[data-member-id="${priyaCreatorId}"]`)
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Member removed.");
  expect(deletedIds).toEqual([priyaCreatorId]);
  await expect(
    teamPanel.locator(`[data-member-id="${priyaCreatorId}"]`),
  ).toHaveCount(0);

  // Clear filters resets both controls and restores keyboard focus to search
  await clearBtn.click();
  await expect(search).toHaveValue("");
  await expect(roleSelect).toHaveValue("ALL");
  await expect(search).toBeFocused();
  // Confirm duplicate sibling (Editor) stayed untouched
  await expect(
    teamPanel.locator(`[data-member-id="${priyaEditorId}"]`),
  ).toBeVisible();
  await expect(
    teamPanel.getByText(
      "Showing 3 of 3 loaded members · 2 of 2 loaded invitations.",
    ),
  ).toBeVisible();

  // No-match state vs genuinely empty workspace state
  await search.fill("nobody-matches-xyz");
  await expect(
    teamPanel.getByText("No members match the current filters."),
  ).toBeVisible();
  await expect(
    teamPanel.getByText("No pending invitations match the current filters."),
  ).toBeVisible();

  // Workspace switch resets search and role filter completely
  const wsSelect = page.getByRole("combobox", {
    name: "Active workspace",
    exact: true,
  });
  await wsSelect.selectOption(orgB.id);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(teamPanel.getByText("Beta Owner")).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(roleSelect).toHaveValue("ALL");
  await expect(teamPanel.getByText("Priya Sharma")).toHaveCount(0);

  // Return to Alpha with empty response -> explicit empty copy
  alphaGetMode = "empty";
  await wsSelect.selectOption(orgA.id);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    teamPanel.getByText("No members loaded in this workspace."),
  ).toBeVisible();

  // 320px narrow mobile layout check with zero horizontal overflow
  alphaGetMode = "ok";
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(
    teamPanel.locator(`[data-member-id="${priyaEditorId}"]`),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Role downgrade (403) clears directory controls, filters, members, and invitations
  await search.fill("alpha");
  await roleSelect.selectOption("EDITOR");
  const inviteAddress = teamPanel.getByLabel("Email address");
  const inviteAccess = teamPanel.getByLabel("Workspace role");
  await inviteAddress.fill("private-draft@example.test");
  await inviteAccess.selectOption("ADMIN");
  alphaGetMode = "403";
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Your role does not allow this action.",
  );
  await expect(teamPanel.getByLabel("Find members or invitations")).toHaveCount(
    0,
  );
  await expect(teamPanel.getByText("Alpha Owner")).toHaveCount(0);
  await expect(
    teamPanel.getByText("priya.pending@alpha.example.test"),
  ).toHaveCount(0);

  await expect(inviteAddress).toHaveCount(0);
  alphaGetMode = "ok";
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(inviteAddress).toHaveValue("");
  await expect(inviteAccess).toHaveValue("CREATOR");
  await expect(search).toHaveValue("");
  await expect(roleSelect).toHaveValue("ALL");

  // ADMIN view can filter loaded authorized rows locally but never sees Remove buttons
  const adminUser = await actor(orgA.id, "ADMIN");
  userIds.push(adminUser.id);
  alphaGetMode = "ok";
  await page.context().clearCookies();
  await signIn(page, adminUser.headers.cookie);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    teamPanel.locator(`[data-member-id="${priyaEditorId}"]`),
  ).toBeVisible();
  await expect(teamPanel.getByRole("button", { name: "Remove" })).toHaveCount(
    0,
  );
  await search.fill("priya.editor");
  await expect(
    teamPanel.getByText(
      "Showing 1 of 3 loaded members · 0 of 2 loaded invitations.",
    ),
  ).toBeVisible();
});
