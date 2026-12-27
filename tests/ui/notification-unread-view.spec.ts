import { refreshWithDelayedDenial } from "../support/mixed-denial";
import { test, expect, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.notification.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedSession(page: Page, orgName: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "UTC" },
  });
  orgs.push(org.id);
  const user = await actor(org.id, "OWNER");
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
  return { org, user };
}

test("UNREAD-VIEW: toggle off by default, paginates 41 unread items beyond read page 1, reconciles ack without skipping, retries load-more failure, handles races, empty state, access loss, keyboard, and 320px", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedSession(page, "Unread Browser QA");
  const baseMs = Date.parse("2026-12-10T12:00:00.000Z");

  // Keep the real stream and allow a deterministic refresh after acknowledgement.
  await page.addInitScript(() => {
    const NativeSource = window.EventSource;
    window.EventSource = class extends NativeSource {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        if (String(url).endsWith("/notifications/stream")) {
          window.addEventListener("test-notification-refresh", () => {
            if (this.readyState !== NativeSource.CLOSED)
              this.dispatchEvent(
                new MessageEvent("notification", { data: "{}" }),
              );
          });
        }
      }
    };
  });

  // 25 newer READ items push unread records beyond unfiltered page 1
  await db.notification.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      id: randomUUID(),
      organizationId: org.id,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: `Read Item ${String(i).padStart(2, "0")}`,
      body: "Already read notification.",
      eventKey: `ui-read-${i}-${randomUUID()}`,
      readAt: new Date(baseMs - i * 1000),
      readBy: user.id,
      createdAt: new Date(baseMs - i * 1000),
    })),
  });

  // 41 UNREAD items with tied timestamps across index 18..23 (page 1/2 boundary)
  const unreadSeed = Array.from({ length: 41 }, (_, i) => {
    const id = randomUUID();
    const category = i % 3 === 0 ? "PUBLISH" : "RENDER";
    const createdAt =
      i >= 18 && i <= 23
        ? new Date(baseMs - 100_000)
        : new Date(baseMs - 50_000 - i * 1000);
    return {
      id,
      organizationId: org.id,
      type: `${category}_EVENT`,
      category,
      title: `Unread Item ${String(i).padStart(2, "0")}`,
      body: `Unread body ${i}`,
      eventKey: `ui-unread-${i}-${id}`,
      readAt: null as Date | null,
      createdAt,
    };
  });
  await db.notification.createMany({ data: unreadSeed });

  await page.goto("/");
  const trigger = page.locator(".notification-trigger");
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (41 unread)",
  );
  await trigger.click();

  const dialog = page.getByRole("dialog");
  const toggle = dialog.getByLabel("Unread only");
  await expect(toggle).not.toBeChecked();
  // First unfiltered page has 20 read items, yet bell stays summary-based (41 unread)
  await expect(dialog.locator(".notification-row")).toHaveCount(20);
  await expect(dialog.getByText("Read Item 00", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Unread Item 00", { exact: true })).toHaveCount(
    0,
  );

  // Delayed unfiltered refresh racing Unread only toggle must never overwrite unread list
  let releaseUnfiltered: (() => void) | null = null;
  let heldUnfiltered = false;
  const unfilteredGate = (route: Route) => {
    const url = new URL(route.request().url());
    if (
      url.searchParams.get("unreadOnly") !== "true" &&
      url.searchParams.get("skip") === "0" &&
      !heldUnfiltered
    ) {
      heldUnfiltered = true;
      new Promise<void>((resolve) => {
        releaseUnfiltered = resolve;
      }).then(() => route.continue().catch(() => {}));
      return;
    }
    return route.continue();
  };
  await page.route(
    `**/api/workspaces/${org.id}/notifications?*`,
    unfilteredGate,
  );
  await dialog.getByRole("button", { name: "Refresh notifications" }).click();
  await expect.poll(() => releaseUnfiltered !== null).toBe(true);
  await toggle.check();
  await expect(
    dialog.getByText(
      "Showing 20 of 41 unread notifications (non-muted categories).",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText("Unread Item 00", { exact: true }),
  ).toBeVisible();
  releaseUnfiltered!();
  await expect(dialog.getByText("Read Item 00", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByText("Unread Item 00", { exact: true }),
  ).toBeVisible();
  await page.unroute(
    `**/api/workspaces/${org.id}/notifications?*`,
    unfilteredGate,
  );

  // Transient Load more failure retains 20 verified rows and offers Retry load more
  let failMoreOnce = true;
  const moreGate = async (route: Route) => {
    const url = new URL(route.request().url());
    if (
      url.searchParams.get("unreadOnly") === "true" &&
      url.searchParams.get("skip") === "20" &&
      failMoreOnce
    ) {
      failMoreOnce = false;
      await route.fulfill({
        status: 503,
        json: { error: { message: "upstream secret token leaked" } },
      });
      return;
    }
    await route.continue();
  };
  await page.route(`**/api/workspaces/${org.id}/notifications?*`, moreGate);
  await dialog.getByRole("button", { name: "Load more" }).click();
  await expect(dialog.getByRole("alert")).not.toContainText(
    "upstream secret token leaked",
  );
  await expect(dialog.locator(".notification-row")).toHaveCount(20);
  await dialog.getByRole("button", { name: "Retry load more" }).click();
  await expect(dialog.locator(".notification-row")).toHaveCount(40);
  await page.unroute(`**/api/workspaces/${org.id}/notifications?*`, moreGate);

  // Load 3rd page -> 41 of 41, Load more disappears
  await dialog.getByRole("button", { name: "Load more" }).click();
  await expect(dialog.locator(".notification-row")).toHaveCount(41);
  await expect(dialog.getByRole("button", { name: "Load more" })).toHaveCount(
    0,
  );

  // Verify zero duplicate IDs across all 41 rows
  const renderedIds = await dialog
    .locator("[data-notification-id]")
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-notification-id")),
    );
  expect(new Set(renderedIds).size).toBe(41);

  // Failed acknowledgement keeps the unread row intact and shows sanitized error
  const firstReadBtn = dialog
    .locator(".notification-row")
    .first()
    .getByRole("button", { name: "Mark notification as read" });
  const failAckOnce = async (route: Route) => {
    await route.fulfill({
      status: 500,
      json: { error: { message: "raw stack trace secret" } },
    });
  };
  await page.route(
    `**/api/workspaces/${org.id}/notifications/*/read`,
    failAckOnce,
    { times: 1 },
  );
  await firstReadBtn.click();
  await expect(dialog.getByRole("alert")).not.toContainText("raw stack trace");
  await expect(dialog.locator(".notification-row")).toHaveCount(41);

  // Succeeding acknowledgement in unread mode reconciles from skip=0 (no skipped unseen row!)
  // and moves focus cleanly to the next notification item.
  const secondItemTitle = await dialog
    .locator(".notification-row")
    .nth(1)
    .locator("strong")
    .textContent();
  await firstReadBtn.click();
  await expect(
    dialog.getByText(
      "Showing 40 of 40 unread notifications (non-muted categories).",
    ),
  ).toBeVisible();
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (40 unread)",
  );
  await expect(
    dialog.locator(".notification-row").first().locator("strong"),
  ).toHaveText(secondItemTitle ?? "");
  await expect(dialog.locator(".notification-content").first()).toBeFocused();

  const refreshed = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === "/api/workspaces/" + org.id + "/notifications" &&
      url.searchParams.get("unreadOnly") === "true" &&
      url.searchParams.get("skip") === "0"
    );
  });
  await page.evaluate(() =>
    window.dispatchEvent(new Event("test-notification-refresh")),
  );
  const refreshUrl = new URL((await refreshed).url());
  expect(Number(refreshUrl.searchParams.get("take"))).toBeGreaterThanOrEqual(
    40,
  );
  await expect(dialog.locator(".notification-row")).toHaveCount(40);

  // Delayed previous category response racing a filter switch cannot overwrite empty CONTENT unread state
  let releaseStale: (() => void) | null = null;
  let held = false;
  const raceGate = (route: Route) => {
    const url = new URL(route.request().url());
    if (
      url.searchParams.get("category") === "PUBLISH" &&
      url.searchParams.get("unreadOnly") === "true" &&
      !held
    ) {
      held = true;
      new Promise<void>((resolve) => {
        releaseStale = resolve;
      }).then(() => route.continue().catch(() => {}));
      return;
    }
    return route.continue();
  };
  await page.route(`**/api/workspaces/${org.id}/notifications?*`, raceGate);
  const categorySelect = dialog.getByLabel("Show");
  await categorySelect.selectOption("PUBLISH");
  await expect.poll(() => releaseStale !== null).toBe(true);
  await categorySelect.selectOption("CONTENT");
  await expect(
    dialog.getByText("No unread notifications in this view."),
  ).toBeVisible();
  await expect(
    dialog.getByText("Mark all applies to CONTENT only."),
  ).toBeVisible();
  releaseStale!();
  await page.waitForTimeout(200);
  await expect(
    dialog.getByText("No unread notifications in this view."),
  ).toBeVisible();
  await page.unroute(`**/api/workspaces/${org.id}/notifications?*`, raceGate);

  // Escape closes dialog and restores focus to bell
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  // 320px mobile check (reopen dialog and check no horizontal overflow)
  await page.setViewportSize({ width: 320, height: 700 });
  await trigger.click();
  await expect(dialog).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Access denial (403) clears protected rows and hides unread controls
  await page.route(`**/api/workspaces/${org.id}/notifications?*`, (route) =>
    route.fulfill({ status: 403, json: { error: { message: "Forbidden" } } }),
  );
  await dialog.getByRole("button", { name: "Refresh notifications" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Notifications are not available in this workspace.",
  );
  await expect(dialog.locator(".notification-row")).toHaveCount(0);
  await expect(dialog.getByLabel("Unread only")).toHaveCount(0);
});
test("a notification summary outage cannot mask a later feed denial", async ({
  page,
}) => {
  const { org } = await seedSession(page, "Mixed notification reads");
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: "Protected notification",
      body: "Private fixture",
      eventKey: randomUUID(),
    },
  });
  await page.goto("/");
  const bell = page.locator(".notification-trigger");
  await expect(bell).toHaveAttribute("aria-label", /1 unread/);
  await bell.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".notification-row")).toHaveCount(1);
  const path = "/api/workspaces/" + org.id + "/notifications";
  await refreshWithDelayedDenial(
    page,
    dialog.getByRole("button", { name: "Refresh notifications" }),
    path,
    path + "/summary",
  );
  await expect(dialog.getByRole("alert")).toContainText(
    "Notifications are not available",
  );
  await expect(dialog.locator(".notification-row")).toHaveCount(0);
  await expect(dialog.getByLabel("Unread only")).toHaveCount(0);
});
