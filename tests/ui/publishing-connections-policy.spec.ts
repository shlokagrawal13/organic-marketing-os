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
  const listRouteRe = new RegExp(`${root}/social-connections(?:\\?|$)`);
  await page.route(listRouteRe, (route) =>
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
  await page.unroute(listRouteRe);
  await social.getByRole("button", { name: "Retry loading channels" }).click();
  await expect(social.getByText(conn.accountLabel)).toBeVisible();
  expect(revokeCalls).toBe(1);

  // Workspace 404 on Refresh channels clears rows, hides actions, and focuses heading.
  await page.route(listRouteRe, (route) =>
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
            rules: {
              ...rules,
              titleMaxCharacters: 88,
              allowedPrivacyStatuses: ["private", "public", "unlisted"],
            },
            policyVersion: "workspace-v1-test",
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

test("PR #70 follow-up: policy save validates revision and normalized rules, preserves draft on ambiguous 2xx/failed read, and reconciles via keyboard-accessible Check saved rules", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org } = await setupOwner(page, "save-confirm");
  const url = `**/workspaces/${org.id}/youtube-policy`;
  const ackText =
    "I reviewed these rules and understand existing upload reviews and scheduled posts may need review again.";
  let putCalls = 0;
  let putMode:
    | "stale-rev"
    | "skipped-rev"
    | "mismatch-rules"
    | "lost-503"
    | "valid-normalized" = "stale-rev";
  let getMode: "real" | "fail" | "committed-1" = "real";

  await page.route(url, async (route) => {
    if (route.request().method() === "GET") {
      if (getMode === "fail") {
        return route.fulfill({
          status: 503,
          json: { error: { message: "Temporary read outage" } },
        });
      }
      if (getMode === "committed-1") {
        return route.fulfill({
          status: 200,
          json: {
            revision: 1,
            rules: {
              ...rules,
              titleMaxCharacters: 75,
              descriptionMaxUtf8Bytes: 5000,
              allowedPrivacyStatuses: ["private", "public"],
              requireSyntheticMediaDeclaration: true,
            },
            policyVersion: "workspace-v1-check",
            updatedAt: new Date().toISOString(),
            needsReview: false,
            deploymentRules: rules,
          },
        });
      }
      return route.continue();
    }
    putCalls += 1;
    if (putMode === "lost-503") {
      getMode = "fail";
      return route.fulfill({
        status: 503,
        json: { error: { message: "Gateway timeout" } },
      });
    }
    if (putMode === "stale-rev") {
      return route.fulfill({
        status: 200,
        json: {
          revision: 0,
          rules: {
            ...rules,
            titleMaxCharacters: 75,
            allowedPrivacyStatuses: ["private", "public"],
            requireSyntheticMediaDeclaration: true,
          },
          policyVersion: "workspace-v0-stale",
          updatedAt: new Date().toISOString(),
          needsReview: false,
          deploymentRules: rules,
        },
      });
    }
    if (putMode === "skipped-rev") {
      return route.fulfill({
        status: 200,
        json: {
          revision: 2,
          rules: {
            ...rules,
            titleMaxCharacters: 75,
            allowedPrivacyStatuses: ["private", "public"],
            requireSyntheticMediaDeclaration: true,
          },
          policyVersion: "workspace-v2-skip",
          updatedAt: new Date().toISOString(),
          needsReview: false,
          deploymentRules: rules,
        },
      });
    }
    if (putMode === "mismatch-rules") {
      return route.fulfill({
        status: 200,
        json: {
          revision: 1,
          rules: {
            ...rules,
            titleMaxCharacters: 74,
            allowedPrivacyStatuses: ["private", "public"],
            requireSyntheticMediaDeclaration: true,
          },
          policyVersion: "workspace-v1-mismatch",
          updatedAt: new Date().toISOString(),
          needsReview: false,
          deploymentRules: rules,
        },
      });
    }
    // valid-normalized: real server persists rev 1 with sorted visibility
    return route.continue();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const panel = page.getByRole("region", { name: "Workspace YouTube policy" });
  const title = panel.getByRole("spinbutton", { name: /Title length limit/ });
  const save = panel.getByRole("button", { name: "Save upload rules" });
  const ack = panel.getByRole("checkbox", { name: ackText });

  await expect(title).toHaveValue("100");
  await title.fill("75");
  await panel
    .getByRole("checkbox", { name: "Unlisted", exact: true })
    .uncheck();
  await panel
    .getByRole("checkbox", {
      name: "Only allow uploads declared as realistic synthetic or altered media",
    })
    .check();

  // 1. Stale revision 200 rejected; draft kept; no false success.
  await ack.check();
  await save.click();
  await expect(panel.getByRole("alert")).toContainText(
    /confirmation did not match/i,
  );
  await expect(panel.getByText(/Policy saved at revision/i)).toHaveCount(0);
  await expect(title).toHaveValue("75");
  await expect(ack).not.toBeChecked();
  expect(putCalls).toBe(1);

  // 2. Skipped revision 200 rejected; draft kept.
  putMode = "skipped-rev";
  await ack.check();
  await save.click();
  await expect(panel.getByRole("alert")).toContainText(
    /confirmation did not match/i,
  );
  await expect(title).toHaveValue("75");
  expect(putCalls).toBe(2);

  // 3. Mismatched rules 200 rejected; draft kept.
  putMode = "mismatch-rules";
  await ack.check();
  await save.click();
  await expect(panel.getByRole("alert")).toContainText(
    /confirmation did not match/i,
  );
  await expect(title).toHaveValue("75");
  expect(putCalls).toBe(3);

  // 4. Ambiguous 503 + failed GET locks Save until keyboard-accessible Check saved rules succeeds.
  putMode = "lost-503";
  await ack.check();
  await save.click();
  await expect(panel.getByRole("alert")).toContainText(
    /outcome is unconfirmed/i,
  );
  await expect(title).toHaveValue("75");
  await expect(save).toBeDisabled();
  await expect(ack).toBeDisabled();
  const checkBtn = panel.getByRole("button", { name: "Check saved rules" });
  await expect(checkBtn).toBeVisible();
  expect(await panel.getByRole("alert").getByRole("button").count()).toBe(0);
  expect(putCalls).toBe(4);

  // Reconciling GET confirms nothing committed -> unlocks retry with draft preserved and NO extra PUT.
  getMode = "real";
  await checkBtn.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("alert")).toContainText(/did not commit/i);
  await expect(title).toHaveValue("75");
  await expect(ack).toBeEnabled();
  expect(putCalls).toBe(4);

  // 5. Real normalized PUT saves revision 1 cleanly.
  putMode = "valid-normalized";
  await ack.check();
  await save.click();
  await expect(panel.getByRole("status")).toContainText(
    "Policy saved at revision 1",
  );
  expect(putCalls).toBe(5);
  await expect(save).toBeDisabled();

  // Verify Check saved rules also adopts committed state if a PUT response was lost after commit.
  await title.fill("80");
  await page.unroute(url);
  await page.route(url, async (route) => {
    if (route.request().method() === "GET") {
      if (getMode === "fail") {
        return route.fulfill({
          status: 503,
          json: { error: { message: "Read outage" } },
        });
      }
      return route.fulfill({
        status: 200,
        json: {
          revision: 2,
          rules: {
            ...rules,
            titleMaxCharacters: 80,
            allowedPrivacyStatuses: ["private", "public"],
            requireSyntheticMediaDeclaration: true,
          },
          policyVersion: "workspace-v2-committed",
          updatedAt: new Date().toISOString(),
          needsReview: false,
          deploymentRules: rules,
        },
      });
    }
    putCalls += 1;
    getMode = "fail";
    return route.fulfill({
      status: 503,
      json: { error: { message: "Dropped after commit" } },
    });
  });
  await ack.check();
  await save.click();
  await expect(panel.getByRole("alert")).toContainText(
    /outcome is unconfirmed/i,
  );
  getMode = "real";
  await panel.getByRole("button", { name: "Check saved rules" }).click();
  await expect(panel.getByRole("status")).toContainText(
    "Policy saved at revision 2",
  );
  expect(putCalls).toBe(6);
});

test("PR #70 follow-up: in-flight PUT locks workspace switcher and late Check saved rules response after workspace switch cannot overwrite the active workspace", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org } = await setupOwner(page, "switch-race");
  const headers = { "X-Requested-With": "MarketingOS" };
  const second = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "ConnPolicy second", timezone: "Asia/Kolkata" },
    })
  ).json();
  orgs.push(second.id);

  const putGate = makeGate();
  const lateGetGate = makeGate();
  let getAttempt = 0;
  let holdLateGet = false;
  let putShouldFail = false;
  await page.route(`**/workspaces/${org.id}/youtube-policy`, async (route) => {
    if (route.request().method() === "PUT") {
      if (putShouldFail) {
        holdLateGet = true;
        return route.fulfill({
          status: 503,
          json: { error: { message: "Dropped PUT" } },
        });
      }
      putGate.arrived();
      await putGate.held;
      try {
        await route.fulfill({
          status: 200,
          json: {
            revision: 1,
            rules: {
              ...rules,
              titleMaxCharacters: 62,
              allowedPrivacyStatuses: ["private", "public", "unlisted"],
            },
            policyVersion: "workspace-v1-late",
            updatedAt: new Date().toISOString(),
            needsReview: false,
            deploymentRules: rules,
          },
        });
      } finally {
        putGate.finish();
      }
      return;
    }
    if (holdLateGet) {
      getAttempt += 1;
      if (getAttempt === 1) {
        return route.fulfill({
          status: 503,
          json: { error: { message: "Initial read outage" } },
        });
      }
      lateGetGate.arrived();
      await lateGetGate.held;
      try {
        await route.fulfill({
          status: 200,
          json: {
            revision: 2,
            rules: {
              ...rules,
              titleMaxCharacters: 64,
              allowedPrivacyStatuses: ["private", "public", "unlisted"],
            },
            policyVersion: "workspace-v2-late",
            updatedAt: new Date().toISOString(),
            needsReview: false,
            deploymentRules: rules,
          },
        });
      } finally {
        lateGetGate.finish();
      }
      return;
    }
    return route.continue();
  });

  await page.goto("/");
  await page.getByLabel("Active workspace").selectOption(org.id);
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const panel = page.getByRole("region", { name: "Workspace YouTube policy" });
  const title = panel.getByRole("spinbutton", { name: /Title length limit/ });
  const ack = panel.getByRole("checkbox", {
    name: "I reviewed these rules and understand existing upload reviews and scheduled posts may need review again.",
  });
  await title.fill("62");
  await ack.check();
  await panel.getByRole("button", { name: "Save upload rules" }).click();
  await putGate.started;

  // In-flight PUT locks workspace switcher; release completes cleanly.
  await expect(page.getByLabel("Active workspace")).toBeDisabled();
  putGate.release();
  await putGate.completed;
  await expect(panel.getByRole("status")).toContainText(
    "Policy saved at revision 1",
  );
  await expect(page.getByLabel("Active workspace")).toBeEnabled();

  // Enter uncertain state via 503 PUT + failed initial GET, start Check saved rules, switch workspace before it settles.
  putShouldFail = true;
  await title.fill("64");
  await ack.check();
  await panel.getByRole("button", { name: "Save upload rules" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    /outcome is unconfirmed/i,
  );
  await panel.getByRole("button", { name: "Check saved rules" }).click();
  await lateGetGate.started;
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Active workspace").selectOption(second.id);
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await expect(title).toHaveValue("100");
  lateGetGate.release();
  await lateGetGate.completed;
  await expect(title).toHaveValue("100");
  await expect(panel.getByText(/Policy saved at revision 2/i)).toHaveCount(0);
});
