import { expect, test, type Route } from "@playwright/test";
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

test("TEAM-A11Y: keyboard focus restoration, list/alert semantics, duplicate-page dedupe, 320px/200% zoom/forced-colors/long-name wrapping, and permission-denied copy", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Team A11y QA Workspace", timezone: "UTC" },
  });
  orgIds.push(org.id);
  const owner = await actor(org.id, "OWNER");
  userIds.push(owner.id);

  const longName = `Alexandria-${"Supercalifragilisticexpialidocious".repeat(3)}`;
  const longEmail = `verylongunbrokenaddress-${"abcdefghij".repeat(6)}@team-a11y.example.test`;
  const baseMs = Date.parse("2026-12-01T10:00:00.000Z");

  const extraUsers = Array.from({ length: 51 }, (_, idx) => {
    const id = randomUUID();
    return {
      id,
      name:
        idx === 0 ? longName : `A11y Member ${String(idx).padStart(2, "0")}`,
      email:
        idx === 0
          ? longEmail
          : `a11y-${String(idx).padStart(2, "0")}-${id.slice(0, 6)}@team-a11y.example.test`,
      passwordHash: "synthetic-hash",
    };
  });
  userIds.push(...extraUsers.map((u) => u.id));
  await db.user.createMany({ data: extraUsers });
  await db.membership.createMany({
    data: extraUsers.map((u, idx) => ({
      organizationId: org.id,
      userId: u.id,
      role: "EDITOR",
      createdAt: new Date(baseMs + (idx + 1) * 1000),
    })),
  });

  const expiresAt = new Date(Date.now() + 7 * 86400000);
  await db.invitation.createMany({
    data: Array.from({ length: 51 }, (_, idx) => ({
      id: randomUUID(),
      organizationId: org.id,
      email:
        idx === 0
          ? `longinvite-${"klmnopqrst".repeat(6)}@team-a11y.example.test`
          : `ainv-${String(idx).padStart(2, "0")}-${randomUUID().slice(0, 6)}@team-a11y.example.test`,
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

  // Semantics: both member and invitation lists expose list/listitem roles
  await expect(
    teamPanel.getByRole("list", { name: "Workspace members" }),
  ).toBeVisible();
  await expect(
    teamPanel.getByRole("list", { name: "Pending workspace invitations" }),
  ).toBeVisible();

  // Keyboard Load more members with overlapping duplicate record from page 1 -> deduped cleanly,
  // final page unmounts button, and focus lands on the newly added member row (never BODY).
  let memberMoreInjected = false;
  const dedupeRoute = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("section") === "members" && !memberMoreInjected) {
      memberMoreInjected = true;
      const upstream = await route.fetch();
      const json = await upstream.json();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...json,
          members: [
            {
              userId: extraUsers[0]!.id,
              role: "EDITOR",
              user: {
                id: extraUsers[0]!.id,
                name: extraUsers[0]!.name,
                email: extraUsers[0]!.email,
              },
            },
            ...json.members,
          ],
        }),
      });
      return;
    }
    await route.continue();
  };
  await page.route(`**/api/workspaces/${org.id}/team*`, dedupeRoute);

  const loadMoreMembersBtn = teamPanel.getByRole("button", {
    name: "Load more members",
    exact: true,
  });
  await loadMoreMembersBtn.focus();
  await page.keyboard.press("Enter");
  await expect(
    teamPanel.getByText("Showing 52 of 52 members · 50 of 51 invitations."),
  ).toBeVisible();
  const memberIds = await teamPanel
    .locator("[data-member-id]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-member-id")));
  expect(memberIds.length).toBe(52);
  expect(new Set(memberIds).size).toBe(52);
  const focusAfterMembers = await page.evaluate(
    () => document.activeElement?.tagName,
  );
  expect(focusAfterMembers).not.toBe("BODY");
  await page.unroute(`**/api/workspaces/${org.id}/team*`, dedupeRoute);

  // Keyboard Load more invitations (final page unmounts button -> focus stays in panel, not BODY)
  const loadMoreInvBtn = teamPanel.getByRole("button", {
    name: "Load more invitations",
    exact: true,
  });
  await loadMoreInvBtn.focus();
  await page.keyboard.press("Enter");
  await expect(
    teamPanel.getByText("Showing 52 of 52 members · 51 of 51 invitations."),
  ).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    "BODY",
  );

  // Keyboard Remove keeps focus inside the team panel (moves to next Remove button)
  const firstRemove = teamPanel
    .locator(`[data-member-id="${extraUsers[0]!.id}"]`)
    .getByRole("button", { name: "Remove", exact: true });
  page.once("dialog", (d) => d.accept());
  await firstRemove.focus();
  await page.keyboard.press("Enter");
  await expect(
    teamPanel.locator("p.inline-notice[role='status']"),
  ).toContainText("Member removed.");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    "BODY",
  );

  // 320px narrow mobile layout with long unbroken name & email wraps with zero horizontal overflow
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow320 = await page.evaluate(() => {
    const vw = window.innerWidth;
    const panel = document.querySelector(".team-panel");
    const offenders = Array.from(document.querySelectorAll(".team-panel *"))
      .filter((el) => el.getBoundingClientRect().right > vw + 1)
      .slice(0, 5)
      .map((el) => ({
        tag: el.tagName,
        cls: (el as HTMLElement).className,
        right: Math.round(el.getBoundingClientRect().right),
        text: (el.textContent ?? "").slice(0, 40),
      }));
    return {
      docScroll: document.documentElement.scrollWidth,
      innerWidth: vw,
      panelScroll: panel?.scrollWidth ?? 0,
      panelClient: panel?.clientWidth ?? 0,
      offenders,
    };
  });
  expect(
    overflow320.docScroll <= overflow320.innerWidth + 1,
    JSON.stringify(overflow320),
  ).toBe(true);
  expect(
    overflow320.panelScroll <= overflow320.panelClient + 1,
    JSON.stringify(overflow320),
  ).toBe(true);

  // 200% zoom on 1280x800 without horizontal overflow
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addStyleTag({ content: ":root { font-size: 32px !important; }" });
  const overflowZoom = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflowZoom.docScroll <= overflowZoom.innerWidth + 1,
    JSON.stringify(overflowZoom),
  ).toBe(true);
  await page.addStyleTag({ content: ":root { font-size: 16px !important; }" });

  // Forced colors retains visible borders on controls and rows
  await page.emulateMedia({ forcedColors: "active" });
  const borderWidth = await teamPanel
    .locator('[role="search"]')
    .evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(borderWidth).toBe("1px");

  // Explicit permission-denied state & role="alert" strictly scoped to error text
  await page.route(`**/api/workspaces/${org.id}/team*`, (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Your role does not allow this action." },
      }),
    }),
  );
  await teamPanel
    .getByRole("button", { name: "Refresh team list", exact: true })
    .click();
  await expect(teamPanel.getByRole("alert")).toHaveText(
    "Your role does not allow this action.",
  );
  await expect(
    teamPanel.getByText(
      "Team directory access is unavailable for your current role or session.",
    ),
  ).toBeVisible();
});
