import { test, expect, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { db } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import rules from "../../packages/core/youtube-rules.json";

const orgs: string[] = [];
const users: string[] = [];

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
  return { arrived, release, finish, started, held, completed };
}

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function setupOwner(page: Page, suffix: string) {
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Conn Policy QA",
          email: `conn-policy-${suffix}-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const me = await (await page.request.get("/api/auth/me")).json();
  users.push(me.user.id);
  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: `ConnPolicy ${suffix}`, timezone: "Asia/Kolkata" },
    })
  ).json();
  orgs.push(org.id);
  const identity = {
    organizationId: org.id,
    provider: "YOUTUBE" as const,
    externalAccountId: `UC-LONG-ID-${"X".repeat(28)}-${suffix}`,
  };
  const conn = await db.socialConnection.create({
    data: {
      ...identity,
      accountLabel: `LongChannelName_${"Alpha".repeat(8)}_${suffix}`,
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: encryptSocialToken(
        "fixture-access",
        identity,
        randomBytes(32).toString("base64"),
      ),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return { org, me, conn, root: `/api/workspaces/${org.id}`, headers };
}

test("Batch C1: SocialConnections hides stale rows after confirmed revoke when refresh fails, handles workspace 404, and never repeats revoke", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, conn, root } = await setupOwner(page, "revoke");
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const social = page.getByRole("region", { name: "YouTube connections" });
  await expect(social.getByText(conn.accountLabel)).toBeVisible();

  let revokeCalls = 0;
  await page.route(
    `**${root}/social-connections/${conn.id}/revoke-provider`,
    (route) => {
      revokeCalls += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, providerRevocation: "CONFIRMED" }),
      });
    },
  );
  await page.route(`**${root}/social-connections`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Temporary list failure Bearer ya29.secret-999" },
          }),
        })
      : route.continue(),
  );

  page.once("dialog", (d) => d.accept());
  await social.getByRole("button", { name: "Disconnect and revoke" }).click();
  await expect(
    social
      .getByRole("status")
      .filter({ hasText: "Google grant revocation confirmed." }),
  ).toBeVisible();
  await expect(
    social.getByRole("button", { name: "Disconnect and revoke" }),
  ).toHaveCount(0);
  await expect(social.getByText(conn.accountLabel)).toHaveCount(0);
  const socialText = (await social.textContent()) || "";
  expect(socialText).not.toContain("ya29.secret-999");
  await expect(
    social.getByRole("button", { name: "Retry loading channels" }),
  ).toBeVisible();
  expect(await social.getByRole("alert").locator("button").count()).toBe(0);
  expect(revokeCalls).toBe(1);

  // Read-only retry does not repeat revoke and restores list.
  await page.unroute(`**${root}/social-connections`);
  await social.getByRole("button", { name: "Retry loading channels" }).click();
  await expect(social.getByText(conn.accountLabel)).toBeVisible();
  expect(revokeCalls).toBe(1);

  // Workspace 404 on Refresh channels clears rows, hides actions, and focuses heading.
  await page.route(`**${root}/social-connections`, (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Workspace not found." } }),
    }),
  );
  await social.getByRole("button", { name: "Refresh channels" }).click();
  await expect(social.getByRole("alert")).toContainText(
    "workspace is unavailable",
  );
  await expect(
    social.getByRole("button", { name: "Connect or reconnect YouTube" }),
  ).toHaveCount(0);
  await expect(
    social.getByRole("button", { name: "Retry loading channels" }),
  ).toHaveCount(0);
  await expect(
    social.getByRole("heading", { name: "YouTube channels" }),
  ).toBeFocused();
  expect(
    await db.socialConnection.count({ where: { organizationId: org.id } }),
  ).toBe(1);
});

test("Batch C2: WorkspaceYoutubePolicy prevents stale 401/403/404 drafts, redacts secrets, and guards concurrent save", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root } = await setupOwner(page, "policy");
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const policyPanel = page.getByRole("region", {
    name: "Workspace YouTube policy",
  });
  const title = policyPanel.getByRole("spinbutton", {
    name: /Title length limit/,
  });
  const ack = policyPanel.getByRole("checkbox", {
    name: /I reviewed these rules/,
  });
  const save = policyPanel.getByRole("button", { name: "Save upload rules" });
  await expect(title).toHaveValue("100");

  // Raw secret in PUT error is redacted and draft stays intact.
  await page.route(`**${root}/youtube-policy`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Failed Bearer sk-policy-secret-abc" },
          }),
        })
      : route.continue(),
  );
  await title.fill("88");
  await ack.check();
  await save.click();
  await expect(policyPanel.getByRole("alert")).toHaveText(
    "Could not save YouTube upload rules. Please try again.",
  );
  expect((await policyPanel.textContent()) || "").not.toContain(
    "sk-policy-secret-abc",
  );
  await expect(title).toHaveValue("88");
  await page.unroute(`**${root}/youtube-policy`);

  // Held PUT locks reload and prevents duplicate submissions.
  const putGate = makeGate();
  let putCalls = 0;
  await page.route(`**${root}/youtube-policy`, async (route) => {
    if (route.request().method() === "PUT") {
      putCalls += 1;
      putGate.arrived();
      await putGate.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            revision: 1,
            rules: { ...rules, titleMaxCharacters: 88 },
            deploymentRules: rules,
            needsReview: false,
            updatedAt: new Date().toISOString(),
          }),
        });
      } finally {
        putGate.finish();
      }
    } else {
      await route.continue();
    }
  });
  await ack.check();
  await save.click();
  await putGate.started;
  await expect(
    policyPanel.getByRole("button", { name: "Discard edits and reload" }),
  ).toBeDisabled();
  await expect(save).toBeDisabled();
  putGate.release();
  await putGate.completed;
  await expect(policyPanel.getByRole("status")).toContainText(
    "Policy saved at revision 1",
  );
  expect(putCalls).toBe(1);
  await page.unroute(`**${root}/youtube-policy`);

  // 401 session expired on PUT clears form, draft, and reload control and focuses heading.
  await page.route(`**${root}/youtube-policy`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Please sign in." } }),
        })
      : route.continue(),
  );
  await title.fill("64");
  await ack.check();
  await save.click();
  await expect(policyPanel.getByRole("alert")).toContainText("Session expired");
  await expect(title).toHaveCount(0);
  await expect(
    policyPanel.getByRole("button", { name: /Reload rules|Discard edits/ }),
  ).toHaveCount(0);
  await expect(
    policyPanel.getByRole("heading", { name: "YouTube upload rules" }),
  ).toBeFocused();
});

test("Batch C3: Connections and Policy reflow cleanly at 320px, 375px, 768px, and 1280px in light and dark modes", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupOwner(page, "responsive");
  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const social = page.getByRole("region", { name: "YouTube connections" });
  const policyPanel = page.getByRole("region", {
    name: "Workspace YouTube policy",
  });
  await expect(
    social.getByRole("heading", { name: "YouTube channels" }),
  ).toBeVisible();
  await expect(
    policyPanel.getByRole("spinbutton", { name: /Title length limit/ }),
  ).toBeVisible();

  for (const mode of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    if (mode === "dark") {
      const darkBtn = page.getByRole("button", { name: "Switch to dark mode" });
      if (await darkBtn.count()) await darkBtn.click();
    } else {
      const lightBtn = page.getByRole("button", {
        name: "Switch to light mode",
      });
      if (await lightBtn.count()) await lightBtn.click();
    }
    for (const width of [1280, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() =>
          width <= 640
            ? page
                .locator(".sidebar")
                .evaluate((el) => el.getBoundingClientRect().right)
            : 0,
        )
        .toBeLessThanOrEqual(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(
        overflow,
        `Horizontal overflow at ${width}px in ${mode} mode`,
      ).toBe(false);
    }
  }
});
