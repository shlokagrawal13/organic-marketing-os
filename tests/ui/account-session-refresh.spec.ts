import { expect, test, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { digest, hashPassword, token } from "../../packages/core/security";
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
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function setupSignedInSettings(
  page: Page,
  options: {
    extraSessions?: number;
  } = {},
) {
  await resetFixtureRateBudget();
  const marker = randomUUID().slice(0, 8);
  const initialPassword = `Initial-Refresh-${marker}-1234`;
  const passwordHash = await hashPassword(initialPassword);
  const org = await db.organization.create({
    data: { name: `Session Refresh QA ${marker}`, timezone: "UTC" },
  });
  orgIds.push(org.id);

  const user = await db.user.create({
    data: {
      name: `Session QA ${marker}`,
      email: `sess-refresh-${marker}@example.test`,
      passwordHash,
      verifiedAt: new Date(),
    },
  });
  userIds.push(user.id);

  await db.membership.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      role: "OWNER",
    },
  });

  const currentRawToken = token();
  const currentSession = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: digest(currentRawToken),
      expiresAt: new Date(Date.now() + 7 * 86400000),
    },
  });

  const peerSessions = [];
  const count = options.extraSessions ?? 0;
  for (let idx = 0; idx < count; idx++) {
    const peer = await db.session.create({
      data: {
        userId: user.id,
        tokenHash: digest(token()),
        createdAt: new Date(Date.now() - (idx + 1) * 60000),
        expiresAt: new Date(Date.now() + 6 * 86400000),
      },
    });
    peerSessions.push(peer);
  }

  await page.context().addCookies([
    {
      name: "mos_session",
      value: currentRawToken,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  await page.goto("/");
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  const region = page.getByRole("region", {
    name: "Account security",
    exact: true,
  });
  await expect(region).toBeVisible();

  return {
    org,
    user,
    initialPassword,
    currentSession,
    peerSessions,
    region,
  };
}

test("SESSION-REFRESH: failed reload after single revoke keeps confirmation, hides stale rows, sanitizes error, focuses Retry refresh, and never repeats DELETE", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { peerSessions, region } = await setupSignedInSettings(page, {
    extraSessions: 2,
  });
  await expect(region.getByText("3 active sessions")).toBeVisible();

  const target = peerSessions[0]!;
  const suffix = target.id.slice(-6);
  let deleteCalls = 0;
  let getAfterDeleteCalls = 0;
  let failReloadOnce = false;

  await page.route(`**/api/auth/sessions/${target.id}`, async (route) => {
    if (route.request().method() === "DELETE") {
      deleteCalls += 1;
      failReloadOnce = true;
    }
    await route.continue();
  });

  await page.route("**/api/auth/sessions?*", async (route) => {
    if (failReloadOnce) {
      getAfterDeleteCalls += 1;
      failReloadOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Replica auth-pg-09 token=rawsecret timed out" },
        }),
      });
      return;
    }
    if (deleteCalls > 0) {
      getAfterDeleteCalls += 1;
    }
    await route.continue();
  });

  const revokeBtn = region.getByRole("button", {
    name: `Revoke session ending ${suffix}`,
  });
  await revokeBtn.focus();
  await page.keyboard.press("Enter");

  // Confirmed mutation message survives read failure
  await expect(
    region
      .getByRole("status")
      .filter({ hasText: `Signed out session ending ${suffix}.` }),
  ).toBeVisible();
  // Read-only failure alert is sanitized (no raw replica/token leaked)
  const alert = region.getByRole("alert");
  await expect(alert).toContainText("could not be refreshed");
  await expect(alert).not.toContainText("auth-pg-09");
  await expect(alert).not.toContainText("rawsecret");

  // Stale actionable rows and stale count must be hidden until read succeeds
  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(region.getByText("3 active sessions")).toHaveCount(0);
  await expect(
    region.getByRole("button", { name: `Revoke session ending ${suffix}` }),
  ).toHaveCount(0);
  await expect(
    region.getByRole("button", { name: "Revoke all other sessions" }),
  ).toBeDisabled();

  const retryBtn = region.getByRole("button", {
    name: "Retry refresh",
    exact: true,
  });
  await expect(retryBtn).toBeVisible();
  await expect(retryBtn).toBeFocused();

  // A second failed read must retain the confirmation and the read-only retry.
  failReloadOnce = true;
  await retryBtn.click();
  await expect.poll(() => getAfterDeleteCalls).toBe(2);
  await expect(retryBtn).toBeEnabled();
  await expect(region.getByText("Refresh required")).toBeVisible();
  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(
    region.getByText("Signed out session ending " + suffix + "."),
  ).toBeVisible();
  expect(deleteCalls).toBe(1);
  const getsBeforeRetry = getAfterDeleteCalls;
  await retryBtn.click();
  await expect(region.getByText("2 active sessions")).toBeVisible();
  await expect(region.getByRole("listitem")).toHaveCount(2);
  expect(deleteCalls).toBe(1);
  expect(getAfterDeleteCalls).toBe(getsBeforeRetry + 1);
});

test("SESSION-REFRESH: failed reload after revoke-others hides stale peer actions and Retry refresh issues GET only", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { region } = await setupSignedInSettings(page, { extraSessions: 2 });
  await expect(region.getByText("3 active sessions")).toBeVisible();

  let revokeOthersCalls = 0;
  let postMutationGets = 0;
  let failReloadOnce = false;

  await page.route("**/api/auth/sessions/revoke-others", async (route) => {
    revokeOthersCalls += 1;
    failReloadOnce = true;
    await route.continue();
  });

  await page.route("**/api/auth/sessions?*", async (route) => {
    if (failReloadOnce) {
      postMutationGets += 1;
      failReloadOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Auth cache shard-12 unavailable" },
        }),
      });
      return;
    }
    if (revokeOthersCalls > 0) postMutationGets += 1;
    await route.continue();
  });

  await region
    .getByRole("button", { name: "Revoke all other sessions" })
    .click();

  await expect(
    region
      .getByRole("status")
      .filter({ hasText: "Signed out 2 other active sessions." }),
  ).toBeVisible();
  await expect(region.getByRole("alert")).toContainText(
    "could not be refreshed",
  );
  await expect(region.getByRole("alert")).not.toContainText("shard-12");
  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(region.getByText("3 active sessions")).toHaveCount(0);
  await expect(
    region.getByRole("button", { name: "Revoke all other sessions" }),
  ).toBeDisabled();

  const getsBeforeRetry = postMutationGets;
  await region
    .getByRole("button", { name: "Retry refresh", exact: true })
    .click();
  await expect(region.getByText("1 active session")).toBeVisible();
  await expect(region.getByRole("listitem")).toHaveCount(1);
  expect(revokeOthersCalls).toBe(1);
  expect(postMutationGets).toBe(getsBeforeRetry + 1);
});

test("SESSION-REFRESH: failed reload after password rotation preserves confirmation, clears inputs, hides pre-rotation rows, and retries GET only", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { initialPassword, region } = await setupSignedInSettings(page, {
    extraSessions: 2,
  });
  await expect(region.getByText("3 active sessions")).toBeVisible();

  let rotateCalls = 0;
  let postRotateGets = 0;
  let failReloadOnce = false;

  await page.route("**/api/auth/change-password", async (route) => {
    rotateCalls += 1;
    failReloadOnce = true;
    await route.continue();
  });

  await page.route("**/api/auth/sessions?*", async (route) => {
    if (failReloadOnce) {
      postRotateGets += 1;
      failReloadOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Internal postgres error code 57P01" },
        }),
      });
      return;
    }
    if (rotateCalls > 0) postRotateGets += 1;
    await route.continue();
  });

  const nextPassword = `Rotated-QA-Secret-${randomUUID().slice(0, 8)}-9876`;
  const currentInput = region.getByLabel("Current password", { exact: true });
  const newInput = region.getByLabel("New password", { exact: true });
  const confirmInput = region.getByLabel("Confirm new password", {
    exact: true,
  });
  await currentInput.fill(initialPassword);
  await newInput.fill(nextPassword);
  await confirmInput.fill(nextPassword);
  await region.getByRole("button", { name: "Update password" }).click();

  await expect(
    region.getByRole("status").filter({ hasText: "Password updated" }),
  ).toContainText("Signed out 2 other active sessions.");
  await expect(currentInput).toHaveValue("");
  await expect(newInput).toHaveValue("");
  await expect(confirmInput).toHaveValue("");
  await expect(region.getByRole("alert")).toContainText(
    "could not be refreshed",
  );
  await expect(region.getByRole("alert")).not.toContainText("57P01");
  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(region.getByText("3 active sessions")).toHaveCount(0);

  const getsBeforeRetry = postRotateGets;
  await region
    .getByRole("button", { name: "Retry refresh", exact: true })
    .click();
  await expect(region.getByText("1 active session")).toBeVisible();
  await expect(region.getByRole("listitem")).toHaveCount(1);
  expect(rotateCalls).toBe(1);
  expect(postRotateGets).toBe(getsBeforeRetry + 1);
});

test("SESSION-REFRESH: load-more transient failure preserves loaded page, retries same cursor without duplicates, and handles delayed stale GET race", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { region } = await setupSignedInSettings(page, { extraSessions: 11 });
  await expect(region.getByRole("listitem")).toHaveCount(10);

  let failMoreOnce = true;
  let cursorAttempts = 0;
  const moreGate = async (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("cursor")) {
      cursorAttempts += 1;
      if (failMoreOnce) {
        failMoreOnce = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Upstream Bearer sk-secret-123456 failed" },
          }),
        });
        return;
      }
    }
    await route.continue();
  };
  await page.route("**/api/auth/sessions?*", moreGate);

  await region.getByRole("button", { name: "Load more sessions" }).click();
  await expect(region.getByRole("alert")).not.toContainText("sk-secret-123456");
  // Existing 10 rows stay visible and Retry load more replays cursor
  await expect(region.getByRole("listitem")).toHaveCount(10);
  const retryMore = region.getByRole("button", {
    name: "Retry load more",
    exact: true,
  });
  await expect(retryMore).toBeVisible();
  await retryMore.click();
  await expect(region.getByRole("listitem")).toHaveCount(12);
  expect(cursorAttempts).toBe(2);
  const badges = await region
    .getByRole("listitem")
    .locator(".pill")
    .evaluateAll((els) =>
      els
        .map((e) => e.textContent?.trim() ?? "")
        .filter((t) => t.startsWith("ID …")),
    );
  expect(new Set(badges).size).toBe(12);
  await page.unroute("**/api/auth/sessions?*", moreGate);

  // Delayed initial refresh must not overwrite a newer refresh result
  const staleGate = makeGate();
  let staleHeld = false;
  const raceHandler = async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.get("cursor") && !staleHeld) {
      staleHeld = true;
      staleGate.arrived();
      await staleGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            totalCount: 99,
            take: 10,
            nextCursor: null,
            items: [
              {
                id: "99999999-9999-4999-8999-999999999999",
                createdAt: "2026-12-01T00:00:00.000Z",
                expiresAt: "2026-12-08T00:00:00.000Z",
                current: false,
              },
            ],
          }),
        });
      } finally {
        staleGate.finish();
      }
      return;
    }
    await route.continue();
  };
  await page.route("**/api/auth/sessions?*", raceHandler);

  await region.getByRole("button", { name: "Refresh sessions" }).click();
  await staleGate.started;
  // Navigate away and back to trigger a fresher load while stale response is held
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(region.getByText("12 active sessions")).toBeVisible();
  staleGate.release();
  await staleGate.completed;
  await expect(region.getByText("12 active sessions")).toBeVisible();
  await expect(region.getByText("99 active sessions")).toHaveCount(0);
  await expect(region.getByText("ID …999999")).toHaveCount(0);
});

test("SESSION-REFRESH: 403 and 401 access loss immediately clear session rows, counts, and typed password fields", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { region } = await setupSignedInSettings(page, { extraSessions: 2 });
  await expect(region.getByText("3 active sessions")).toBeVisible();

  const currentInput = region.getByLabel("Current password", { exact: true });
  const newInput = region.getByLabel("New password", { exact: true });
  const confirmInput = region.getByLabel("Confirm new password", {
    exact: true,
  });
  await currentInput.fill("Draft-Current-123456");
  await newInput.fill("Draft-New-Pass-123456");
  await confirmInput.fill("Draft-New-Pass-123456");

  await page.route("**/api/auth/sessions?*", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: { message: "Your role does not allow this action." },
      }),
    }),
  );
  await region.getByRole("button", { name: "Refresh sessions" }).click();

  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(region.getByText("3 active sessions")).toHaveCount(0);
  await expect(currentInput).toHaveValue("");
  await expect(newInput).toHaveValue("");
  await expect(confirmInput).toHaveValue("");
  await expect(
    region.getByRole("button", { name: "Revoke all other sessions" }),
  ).toBeDisabled();
  await expect(region.getByRole("alert").first()).toContainText(
    "Your role does not allow this action.",
  );
  await expect(
    page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).resolves.toBe(true);
});

test("SESSION-REFRESH: 401 on refresh clears private session rows and passwords before session reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { region } = await setupSignedInSettings(page, { extraSessions: 1 });
  await expect(region.getByText("2 active sessions")).toBeVisible();

  const currentInput = region.getByLabel("Current password", { exact: true });
  await currentInput.fill("Draft-Current-Before-401");

  // Keep /auth/me returning 401 so Settings stays or signs out cleanly
  let saw401 = false;
  await page.route("**/api/auth/sessions?*", async (route) => {
    saw401 = true;
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Please sign in." } }),
    });
  });

  await region.getByRole("button", { name: "Refresh sessions" }).click();
  await expect.poll(() => saw401).toBe(true);
  await expect(region.getByRole("listitem")).toHaveCount(0);
  await expect(region.getByText("2 active sessions")).toHaveCount(0);
  await expect(currentInput).toHaveValue("");
});
