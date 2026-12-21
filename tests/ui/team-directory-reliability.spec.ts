import { expect, test, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { digest, token } from "../../packages/core/security";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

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
  return { started, held, completed, arrived, release, finish };
}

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

test("TEAM-RELIABILITY: stale pagination abort, preserved rows on transient errors, safe retry for both sections, 404 stale cursor, duplicate-click guard, permission loss clearing, and post-mutation refresh", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "Reliability Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "Reliability Beta", timezone: "UTC" },
  });
  orgIds.push(orgA.id, orgB.id);

  const owner = await actor(orgA.id, "OWNER");
  userIds.push(owner.id);
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const baseMs = Date.parse("2026-12-01T10:00:00.000Z");
  const extraUsers = Array.from({ length: 52 }, (_, idx) => {
    const id = randomUUID();
    return {
      id,
      name: `RelMember ${String(idx).padStart(2, "0")}`,
      email: `rel-${String(idx).padStart(2, "0")}-${id.slice(0, 6)}@rel.example.test`,
      passwordHash: "synthetic-hash",
    };
  });
  userIds.push(...extraUsers.map((u) => u.id));
  await db.user.createMany({ data: extraUsers });
  await db.membership.createMany({
    data: extraUsers.map((u, idx) => ({
      organizationId: orgA.id,
      userId: u.id,
      role: idx === 51 ? "ANALYST" : "EDITOR",
      createdAt: new Date(baseMs + (idx + 1) * 1000),
    })),
  });

  const expiresAt = new Date(Date.now() + 7 * 86400000);
  await db.invitation.createMany({
    data: Array.from({ length: 52 }, (_, idx) => ({
      id: randomUUID(),
      organizationId: orgA.id,
      email: `rel-inv-${String(idx).padStart(2, "0")}-${randomUUID().slice(0, 6)}@rel.example.test`,
      role: "CREATOR",
      tokenHash: digest(token()),
      expiresAt,
      createdAt: new Date(baseMs - idx * 1000),
    })),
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

  await expect(
    teamPanel.getByText("Showing 50 of 53 members · 50 of 52 invitations."),
  ).toBeVisible();

  // 1. Transient failure on Load more members preserves 50 rows, sanitizes error,
  //    and Retry load more members replays exact cursor once without duplicates.
  let failMemberMoreOnce = true;
  let memberCursorCalls = 0;
  const memberMoreRoute = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("section") === "members") {
      memberCursorCalls += 1;
      if (failMemberMoreOnce) {
        failMemberMoreOnce = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Replica shard pg-team-99 token=rawsecret" },
          }),
        });
        return;
      }
    }
    await route.continue();
  };
  await page.route(`**/api/workspaces/${orgA.id}/team*`, memberMoreRoute);

  await teamPanel
    .getByRole("button", { name: "Load more members", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).not.toContainText("pg-team-99");
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(50);
  await teamPanel
    .getByRole("button", { name: "Retry load more members", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 53 of 53 members · 50 of 52 invitations."),
  ).toBeVisible();
  expect(memberCursorCalls).toBe(2);
  await page.unroute(`**/api/workspaces/${orgA.id}/team*`, memberMoreRoute);

  // 2. Stale cursor (404) on Load more invitations does NOT wipe workspace access or rows
  const staleInvRoute = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("section") === "invitations") {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Team cursor not found." } }),
      });
      return;
    }
    await route.continue();
  };
  await page.route(`**/api/workspaces/${orgA.id}/team*`, staleInvRoute);
  await teamPanel
    .getByRole("button", { name: "Load more invitations", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).toContainText(
    "cursor is no longer valid",
  );
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(53);
  await expect(
    teamPanel.getByRole("button", {
      name: "Load more invitations",
      exact: true,
    }),
  ).toHaveCount(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/team*`, staleInvRoute);

  // 3. Transient failure on manual Refresh preserves existing verified results
  const failRefreshOnce = async (route: Route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Internal pool failure secret-key-1" },
      }),
    });
  };
  await page.route(`**/api/workspaces/${orgA.id}/team`, failRefreshOnce, {
    times: 1,
  });
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).not.toContainText("secret-key-1");
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(53);

  // 4. Refresh back to page 1, then gate a delayed Load more members response
  //    while switching to a role filter -> delayed page 2 must NOT merge into ANALYST view.
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 50 of 53 members · 50 of 52 invitations."),
  ).toBeVisible();

  const staleMoreGate = makeGate();
  let heldMore = false;
  const raceRoute = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("section") === "members" && !heldMore) {
      heldMore = true;
      staleMoreGate.arrived();
      await staleMoreGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            members: [
              {
                userId: "99999999-9999-4999-8999-999999999999",
                role: "EDITOR",
                user: {
                  name: "StaleDelayedGhost",
                  email: "ghost@stale.example.test",
                },
              },
            ],
            invitations: [],
            memberPage: {
              take: 50,
              totalCount: 99,
              nextCursor: null,
              hasMore: false,
            },
            invitationPage: null,
          }),
        });
      } finally {
        staleMoreGate.finish();
      }
      return;
    }
    await route.continue();
  };
  await page.route(`**/api/workspaces/${orgA.id}/team*`, raceRoute);
  await teamPanel
    .getByRole("button", { name: "Load more members", exact: true })
    .click();
  await staleMoreGate.started;
  await teamPanel.getByLabel("Filter by role").selectOption("ANALYST");
  await expect(
    teamPanel.getByText(
      "Showing 1 of 1 member · 0 of 0 invitations (server-filtered).",
    ),
  ).toBeVisible();
  staleMoreGate.release();
  await staleMoreGate.completed;
  await expect(teamPanel.getByText("StaleDelayedGhost")).toHaveCount(0);
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(1);
  await page.unroute(`**/api/workspaces/${orgA.id}/team*`, raceRoute);

  // 5. Removing the filtered member updates count, preserves notice, and keeps refresh read-only
  let deleteCalls = 0;
  let failPostDeleteOnce = true;
  await page.route(`**/api/workspaces/${orgA.id}/team/*`, async (route) => {
    if (route.request().method() === "DELETE") {
      deleteCalls += 1;
    }
    await route.continue();
  });
  await page.route(`**/api/workspaces/${orgA.id}/team*`, async (route) => {
    if (
      route.request().method() === "GET" &&
      failPostDeleteOnce &&
      deleteCalls > 0
    ) {
      failPostDeleteOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Temporary reload outage" } }),
      });
      return;
    }
    await route.continue();
  });
  page.once("dialog", (d) => d.accept());
  await teamPanel.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Member removed.");
  await expect(teamPanel.getByRole("alert")).toContainText(
    "could not be refreshed",
  );
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(0);
  await teamPanel
    .getByRole("button", { name: "Retry refresh", exact: true })
    .click();
  await expect(
    teamPanel.getByText("No members match the current filters."),
  ).toBeVisible();
  expect(deleteCalls).toBe(1);

  // 6. 403 on load more clears members, invitations, pagination, filters, and invite draft
  await teamPanel
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(
    teamPanel.getByText("Showing 50 of 52 members · 50 of 52 invitations."),
  ).toBeVisible();
  await teamPanel
    .getByLabel("Email address")
    .fill("draft-before-403@example.test");
  await teamPanel.getByLabel("Workspace role").selectOption("ADMIN");
  await page.route(`**/api/workspaces/${orgA.id}/team*`, (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("section") === "members") {
      return route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Your role does not allow this action." },
        }),
      });
    }
    return route.continue();
  });
  await teamPanel
    .getByRole("button", { name: "Load more members", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Your role does not allow this action.",
  );
  await expect(teamPanel.locator("[data-member-id]")).toHaveCount(0);
  await expect(teamPanel.locator("[data-invitation-id]")).toHaveCount(0);
  await expect(teamPanel.getByLabel("Email address")).toHaveCount(0);
  await expect(
    teamPanel.getByRole("button", { name: "Load more members", exact: true }),
  ).toHaveCount(0);

  // A missing workspace membership also returns 404, but is not a stale cursor.
  await teamPanel.getByRole("button", { name: "Refresh team list" }).click();
  const more = teamPanel.getByRole("button", { name: "Load more invitations" });
  await expect(more).toBeEnabled();
  await teamPanel.getByLabel("Email address").fill("private@example.test");
  await db.membership.delete({
    where: {
      userId_organizationId: { userId: owner.id, organizationId: orgA.id },
    },
  });
  await more.click();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Workspace access is no longer available.",
  );
  await expect(
    teamPanel.locator("[data-member-id], [data-invitation-id]"),
  ).toHaveCount(0);
  await expect(teamPanel.getByLabel("Email address")).toHaveCount(0);
  await expect(more).toHaveCount(0);
});
