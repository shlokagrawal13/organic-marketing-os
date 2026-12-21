import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { digest, token } from "../../packages/core/security";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.invitation.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

test("TEAM-SCALE UI: bounded 50-item pages, independent Load more, server search across page boundary, role filter, and Clear filters", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Scale Browser Org", timezone: "UTC" },
  });
  const foreignOrg = await db.organization.create({
    data: { name: "Foreign Hidden Org", timezone: "UTC" },
  });
  orgIds.push(org.id, foreignOrg.id);

  const owner = await actor(org.id, "OWNER");
  userIds.push(owner.id);

  const baseMs = Date.parse("2026-12-01T10:00:00.000Z");
  const extraUsers = Array.from({ length: 54 }, (_, idx) => {
    const id = randomUUID();
    return {
      id,
      name:
        idx === 53
          ? "BeyondPage Needle"
          : `Paged Member ${String(idx).padStart(2, "0")}`,
      email:
        idx === 53
          ? `beyond-needle-${id.slice(0, 6)}@scale-ui.example.test`
          : `pm-${String(idx).padStart(2, "0")}-${id.slice(0, 6)}@scale-ui.example.test`,
      passwordHash: "synthetic-hash-never-exposed",
    };
  });
  userIds.push(...extraUsers.map((u) => u.id));
  await db.user.createMany({ data: extraUsers });
  await db.membership.createMany({
    data: extraUsers.map((u, idx) => ({
      organizationId: org.id,
      userId: u.id,
      role: idx === 53 ? "ANALYST" : idx % 2 === 0 ? "EDITOR" : "CREATOR",
      createdAt: new Date(baseMs + (idx + 1) * 1000),
    })),
  });

  const expiresAt = new Date(Date.now() + 7 * 86400000);
  await db.invitation.createMany({
    data: Array.from({ length: 53 }, (_, idx) => ({
      id: randomUUID(),
      organizationId: org.id,
      email:
        idx === 52
          ? `beyond-invite-${randomUUID().slice(0, 6)}@scale-ui.example.test`
          : `inv-${String(idx).padStart(2, "0")}-${randomUUID().slice(0, 6)}@scale-ui.example.test`,
      role: idx === 52 ? "ANALYST" : "CREATOR",
      tokenHash: digest(token()),
      expiresAt,
      createdAt: new Date(baseMs - idx * 1000),
    })),
  });

  // Foreign member with matching search marker must never appear
  const foreignUserId = randomUUID();
  userIds.push(foreignUserId);
  await db.user.create({
    data: {
      id: foreignUserId,
      name: "BeyondPage ForeignSecret",
      email: `foreign-needle-${foreignUserId.slice(0, 6)}@hidden.example.test`,
      passwordHash: "synthetic-foreign-hash",
    },
  });
  await db.membership.create({
    data: {
      organizationId: foreignOrg.id,
      userId: foreignUserId,
      role: "ANALYST",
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
  await page.getByRole("button", { name: "Settings", exact: true }).click();

  const teamPanel = page.getByRole("region", { name: "Team management" });
  // Total = 1 owner + 54 extra = 55 members, 53 invitations
  await expect(
    teamPanel.getByText("Showing 50 of 55 members · 50 of 53 invitations."),
  ).toBeVisible();
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(50);
  await expect(teamPanel.locator("[data-invitation-id]")).toHaveCount(50);
  await expect(teamPanel.getByText("BeyondPage Needle")).toHaveCount(0);

  // Independent Load more members does not load extra invitations
  await teamPanel
    .getByRole("button", { name: "Load more members", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 55 of 55 members · 50 of 53 invitations."),
  ).toBeVisible();
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(55);
  await expect(teamPanel.locator("[data-invitation-id]")).toHaveCount(50);
  await expect(teamPanel.getByText("BeyondPage Needle")).toBeVisible();
  await expect(
    teamPanel.getByRole("button", { name: "Load more members", exact: true }),
  ).toHaveCount(0);

  // Independent Load more invitations reaches all 53 invitations
  await teamPanel
    .getByRole("button", { name: "Load more invitations", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 55 of 55 members · 53 of 53 invitations."),
  ).toBeVisible();
  await expect(teamPanel.locator("[data-invitation-id]")).toHaveCount(53);

  // Refresh back to page 1, then run server-side search to find row beyond page 1
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 50 of 55 members · 50 of 53 invitations."),
  ).toBeVisible();

  const search = teamPanel.getByLabel("Find members or invitations");
  await search.fill("beyond-");
  await teamPanel
    .getByRole("button", { name: "Search directory", exact: true })
    .click();
  await expect(
    teamPanel.getByText(
      "Showing 1 of 1 member · 1 of 1 invitation (server-filtered).",
    ),
  ).toBeVisible();
  await expect(teamPanel.getByText("BeyondPage Needle")).toBeVisible();
  await expect(teamPanel.getByText("BeyondPage ForeignSecret")).toHaveCount(0);

  // Clear filters restores unfiltered page 1 cleanly
  await teamPanel
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 50 of 55 members · 50 of 53 invitations."),
  ).toBeVisible();

  // Exact server-side role filter across all authorized records
  await teamPanel.getByLabel("Filter by role").selectOption("ANALYST");
  await expect(
    teamPanel.getByText(
      "Showing 1 of 1 member · 1 of 1 invitation (server-filtered).",
    ),
  ).toBeVisible();
  await expect(teamPanel.getByText("BeyondPage Needle")).toBeVisible();
});
