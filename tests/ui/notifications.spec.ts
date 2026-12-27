import { test, expect } from "@playwright/test";
import { recoverMediaGenerations } from "../../packages/core/media-generation-runtime";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const organizations: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: organizations } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

test("notification center loads tenant updates and toggles unread state", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notifications browser workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  for (let index = 1; index <= 21; index += 1) {
    await db.notification.create({
      data: {
        organizationId: org.id,
        type: "PUBLISH_SUCCEEDED",
        category: "PUBLISH",
        title: `Publication ${index}`,
        body: "A publication notification for pagination coverage.",
        eventKey: `publish:${randomUUID()}:confirmed`,
        readAt: new Date(),
        createdAt: new Date(Date.now() - (21 - index) * 1000),
      },
    });
  }
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: "Render complete",
      body: "The campaign video is ready for review.",
      eventKey: `render:${randomUUID()}:SUCCEEDED`,
    },
  });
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
  const trigger = page.getByRole("button", { name: /Notifications/ });
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (1 unread)",
  );
  await trigger.click();
  await expect(
    page.getByRole("heading", { name: "Notifications", exact: true }),
  ).toBeVisible();
  const closeButton = page.getByRole("button", {
    name: "Close notifications",
  });
  await expect(closeButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Notifications", exact: true }),
  ).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(page.locator(".notification-stream-status")).toHaveText(
    "Live updates",
  );
  await expect(
    page.getByText("The campaign video is ready for review."),
  ).toBeVisible();

  const dialog = page.getByRole("dialog");
  const focusable = dialog.locator(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
  );
  const firstFocusable = focusable.first();
  const lastFocusable = focusable.last();
  await lastFocusable.focus();
  await page.keyboard.press("Tab");
  await expect(firstFocusable).toBeFocused();
  await firstFocusable.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(lastFocusable).toBeFocused();

  const categoryFilter = page.getByLabel("Show", { exact: true });
  await categoryFilter.selectOption("RENDER");
  await expect(
    page.getByText("The campaign video is ready for review."),
  ).toBeVisible();
  await categoryFilter.selectOption("PUBLISH");
  await expect(page.getByText("Publication 21", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load more", exact: true }).click();
  await expect(page.getByText("Publication 1", { exact: true })).toBeVisible();
  await categoryFilter.selectOption("ALL");

  const renderNotification = page
    .getByRole("article")
    .filter({ hasText: "Render complete" });
  await renderNotification
    .getByRole("button", { name: "Mark notification as read" })
    .click();
  await expect(trigger).toHaveAttribute("aria-label", "Notifications");
  await renderNotification
    .getByRole("button", { name: "Mark notification as unread" })
    .click();
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (1 unread)",
  );

  await page.getByRole("button", { name: "Notification preferences" }).click();
  await expect(
    page.getByRole("heading", { name: "Notification preferences" }),
  ).toBeVisible();
  const renderUpdates = page.getByRole("checkbox", {
    name: "Render updates",
  });
  await expect(renderUpdates).not.toBeChecked();
  await renderUpdates.check();
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect(page.locator(".notification-success")).toHaveText(
    "Notification preferences saved.",
  );
  await page.getByRole("button", { name: "Back to notifications" }).click();
  await expect(
    page.getByText("The campaign video is ready for review."),
  ).not.toBeVisible();
  await expect(trigger).toHaveAttribute("aria-label", "Notifications");

  await page.getByRole("button", { name: "Notification preferences" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Render updates" }),
  ).toBeChecked();
  await page.getByRole("checkbox", { name: "Render updates" }).uncheck();
  await page.getByRole("button", { name: "Close notifications" }).click();
  await trigger.click();
  await page.getByRole("button", { name: "Notification preferences" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Render updates" }),
  ).toBeChecked();
});

test("notification center scopes read-all to the selected category", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notification category acknowledgement workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "RENDER_SUCCEEDED",
      category: "RENDER",
      title: "Render remains unread",
      body: "The render stays unread when publishing updates are acknowledged.",
      eventKey: `render:${randomUUID()}:SUCCEEDED`,
    },
  });
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "PUBLISH_SUCCEEDED",
      category: "PUBLISH",
      title: "Publishing update",
      body: "The publishing update is acknowledged by the filtered action.",
      eventKey: `publish:${randomUUID()}:confirmed`,
    },
  });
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
  const trigger = page.getByRole("button", { name: /Notifications/ });
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (2 unread)",
  );
  await trigger.click();
  const categoryFilter = page.getByLabel("Show", { exact: true });
  await expect(categoryFilter.locator('option[value="RENDER"]')).toHaveText(
    "Render updates (1 unread)",
  );
  await expect(categoryFilter.locator('option[value="PUBLISH"]')).toHaveText(
    "Publishing updates (1 unread)",
  );
  await categoryFilter.selectOption("PUBLISH");
  await expect(
    page.getByRole("button", {
      name: "Mark all Publishing updates as read",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "Mark all Publishing updates as read",
      exact: true,
    })
    .click();
  const publishingNotification = page
    .getByRole("article")
    .filter({ hasText: "Publishing update" });
  await expect(
    publishingNotification.getByRole("button", {
      name: "Mark notification as unread",
    }),
  ).toBeVisible();
  await expect(trigger).toHaveAttribute(
    "aria-label",
    "Notifications (1 unread)",
  );
  await expect(
    page.getByRole("button", {
      name: "Mark all Publishing updates as read",
      exact: true,
    }),
  ).not.toBeVisible();
  await expect(categoryFilter.locator('option[value="PUBLISH"]')).toHaveText(
    "Publishing updates",
  );
  await expect(categoryFilter.locator('option[value="RENDER"]')).toHaveText(
    "Render updates (1 unread)",
  );

  await categoryFilter.selectOption("ALL");
  await expect(
    page.getByRole("button", { name: "Mark all as read", exact: true }),
  ).toBeVisible();
  const renderNotification = page
    .getByRole("article")
    .filter({ hasText: "Render remains unread" });
  await expect(
    renderNotification.getByRole("button", {
      name: "Mark notification as read",
    }),
  ).toBeVisible();
  await expect(
    publishingNotification.getByRole("button", {
      name: "Mark notification as unread",
    }),
  ).toBeVisible();
});

test("notification center reconnects the optional live stream after a transient failure", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notification stream reconnect workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  let attempts = 0;
  await page.route(
    /\/api\/workspaces\/[^/]+\/notifications\/stream/,
    async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    },
  );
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  await expect.poll(() => attempts, { timeout: 15000 }).toBeGreaterThan(1);
  await expect(page.locator(".notification-stream-status")).toHaveText(
    "Live updates",
    { timeout: 15000 },
  );
});

test("notification center honors a server-declared stream retry hint", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notification server retry workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  let attempts = 0;
  const firstAttemptAt = { value: 0 };
  const secondAttemptAt = { value: 0 };
  await page.route(
    /\/api\/workspaces\/[^/]+\/notifications\/stream/,
    async (route) => {
      attempts += 1;
      if (attempts === 1) {
        firstAttemptAt.value = Date.now();
        await route.fulfill({
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          },
          body: 'event: notification-error\ndata: {"retryAfterMs":1000}\n\n',
        });
        return;
      }
      secondAttemptAt.value = Date.now();
      await route.continue();
    },
  );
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  await expect(page.locator(".notification-stream-status")).toHaveText(
    "Reconnecting...",
  );
  await expect.poll(() => attempts, { timeout: 15000 }).toBeGreaterThan(1);
  expect(secondAttemptAt.value - firstAttemptAt.value).toBeGreaterThanOrEqual(
    900,
  );
  await expect(page.locator(".notification-stream-status")).toHaveText(
    "Live updates",
    { timeout: 15000 },
  );
});

test("notification deep links open the current workspace view", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notification deep link workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  await db.notification.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      category: "ANALYTICS",
      type: "GROWTH_RECOMMENDATION_ACCEPTED",
      title: "Growth recommendation accepted",
      body: "Open Growth to review the experiment.",
      eventKey: randomUUID(),
      link: "/workspaces/" + org.id + "/growth",
    },
  });
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "CONTENT_READY",
      category: "CONTENT",
      title: "Open the media library",
      body: "This notification should navigate inside the active workspace.",
      link: `/workspaces/${org.id}/media`,
      eventKey: `content:${randomUUID()}:READY`,
    },
  });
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: /Open the media library/ }).click();
  await expect(
    page.getByRole("heading", { name: "Asset library" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByLabel("Show", { exact: true }).selectOption("ANALYTICS");
  await expect(
    page.getByRole("button", { name: /Open the media library/ }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: /Growth recommendation accepted/ })
    .press("Enter");
  await expect(page.locator(".growth-workspace")).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

test("AI failure notification opens its exact job outside recent history", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "AI failure notification workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  const job = await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      task: "scene",
      input: { prompt: "Recover this exact older scene-generation request" },
      status: "FAILED",
      error:
        "Generation or usage recording failed. Review provider usage before retrying.",
      runToken: "private-run-token",
      brandContext: { privateMarker: "must not appear in the API response" },
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
    },
  });
  await db.aIJob.createMany({
    data: Array.from({ length: 50 }, (_, index) => ({
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      task: "content",
      input: { prompt: `Recent synthetic request ${index}` },
      status: "SUCCEEDED",
      createdAt: new Date(Date.now() + index + 1),
    })),
  });
  await db.notification.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      type: "AI_TEXT_GENERATION_FAILED",
      category: "AI",
      title: "Scene generation failed",
      body: "Generation was interrupted. Review provider usage before retrying.",
      link: `/workspaces/${org.id}/ai/jobs/${job.id}`,
      entityType: "AI_JOB",
      entityId: job.id,
      eventKey: `text-ai:${job.id}:failed`,
    },
  });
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  await page.getByRole("button", { name: /Scene generation failed/ }).click();
  await expect(
    page.getByRole("heading", { name: "Create with AI" }),
  ).toBeVisible();
  const target = page.locator(`#ai-job-${job.id}`);
  await expect(target).toBeVisible();
  await expect(target).toContainText(
    "Recover this exact older scene-generation request",
  );
  await expect(target).toContainText("Generation or usage recording failed");
  await expect(target).not.toContainText("private-run-token");
  await expect(target).not.toContainText("must not appear in the API response");
});

test("notification deep links stay open when acknowledgement fails", async ({
  page,
}) => {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Notification acknowledgement retry workspace" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  await db.notification.create({
    data: {
      organizationId: org.id,
      type: "CONTENT_READY",
      category: "CONTENT",
      title: "Retry the media library",
      body: "The notification remains available when acknowledgement fails.",
      link: `/workspaces/${org.id}/media`,
      eventKey: `content:${randomUUID()}:RETRY`,
    },
  });
  let failures = 0;
  await page.route(
    new RegExp(`/api/workspaces/${org.id}/notifications/[^/]+/read$`),
    async (route) => {
      if (failures++ === 0) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Temporary read failure" },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  const notification = page.getByRole("button", {
    name: /Retry the media library/,
  });
  await notification.click();
  await expect(page.locator(".notification-error")).toHaveText(
    "Temporary read failure",
  );
  await expect(
    page.getByRole("heading", { name: "Notifications" }),
  ).toBeVisible();
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("button", { name: "Mark notification as read" }),
  ).toBeVisible();

  await notification.click();
  await expect(
    page.getByRole("heading", { name: "Asset library" }),
  ).toBeVisible();
});

test("uncertain media notification opens the library without replaying generation", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Media review browser" },
  });
  organizations.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
  const job = await db.mediaGeneration.create({
    data: {
      organizationId: org.id,
      actorId: user.id,
      requestKey: randomUUID(),
      requestHash: randomUUID(),
      state: "SUBMITTING",
      heartbeatAt: new Date(0),
      runToken: randomUUID(),
      configuration: {},
      quotedCostUsd: 0.1,
      quotedCredits: 2,
      request: {
        kind: "image",
        model: "fixture-image",
        prompt: "Private artwork fixture",
        rightsConfirmed: true,
        rightsNote: "Synthetic",
        maxCostUsd: 0.1,
        sourceAssetIds: [],
      },
    },
  });
  await recoverMediaGenerations(db);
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
  await page.getByRole("button", { name: /Notifications/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toContainText("Private artwork fixture");
  await dialog
    .getByRole("button", { name: /Media generation needs review/ })
    .press("Enter");
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  const card = page.getByRole("article", {
    name: "Generation: Private artwork fixture",
  });
  await expect(card).toContainText("Outcome unknown");
  await expect(card).toContainText("Charges may apply.");
  await expect(card).not.toContainText("Generation failed");
  await expect(card.getByRole("button")).toHaveCount(0);

  expect(
    await db.mediaGeneration.count({ where: { organizationId: org.id } }),
  ).toBe(1);
  expect(
    (await db.mediaGeneration.findUniqueOrThrow({ where: { id: job.id } }))
      .state,
  ).toBe("UNKNOWN");
});
