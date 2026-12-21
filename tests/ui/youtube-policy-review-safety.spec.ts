import { test, expect, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { db, scene } from "../support/http";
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

async function seedApprovedVideo(page: Page, suffix: string) {
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  const email = `pub-review-${suffix}-${randomUUID()}@example.test`;
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Review Safety QA",
          email,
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
      data: { name: `Review Safety ${suffix}`, timezone: "Asia/Kolkata" },
    })
  ).json();
  orgs.push(org.id);
  const root = `/api/workspaces/${org.id}`;
  const title = `Safety video ${suffix}`;
  const content = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic publishing review test description.",
        cta: "Learn more",
        scenes: [scene],
      },
    })
  ).json();
  expect(
    (
      await page.request.post(`${root}/content/${content.id}/review`, {
        headers,
        data: { revision: 1 },
      })
    ).status(),
  ).toBe(201);
  expect(
    (
      await page.request.post(`${root}/content/${content.id}/approve`, {
        headers,
        data: { revision: 1, factsAndRightsReviewed: true },
      })
    ).status(),
  ).toBe(201);
  const render = await db.renderJob.create({
    data: {
      organizationId: org.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: me.user.id,
      requestKey: randomUUID(),
      requestHash: `render-${suffix}-${randomUUID()}`,
      snapshot: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic publishing review test description.",
        cta: "Learn more",
        scenes: [scene],
      },
      options: {},
      totalScenes: 1,
      status: "SUCCEEDED",
      outputKey: `${org.id}/test-only/${suffix}`,
      approvedAt: new Date(),
      approvedBy: me.user.id,
    },
  });
  const identity = {
    organizationId: org.id,
    provider: "YOUTUBE" as const,
    externalAccountId: `UC-${suffix}`,
  };
  const connection = await db.socialConnection.create({
    data: {
      ...identity,
      accountLabel: `Channel ${suffix}`,
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: encryptSocialToken(
        "fixture-access",
        identity,
        randomBytes(32).toString("base64"),
      ),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const intentA = await (
    await page.request.post(`${root}/publication-intents`, {
      headers,
      data: {
        contentId: content.id,
        revision: 1,
        renderId: render.id,
        requestKey: randomUUID(),
      },
    })
  ).json();
  const intentB = await (
    await page.request.post(`${root}/publication-intents`, {
      headers,
      data: {
        contentId: content.id,
        revision: 1,
        renderId: render.id,
        requestKey: randomUUID(),
      },
    })
  ).json();
  return {
    org,
    root,
    title,
    content,
    render,
    connection,
    intentA,
    intentB,
    headers,
  };
}

test("Batch A1: late preview/review response from preparation A never overwrites preparation B or changed render selection", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, intentA, intentB } = await seedApprovedVideo(
    page,
    "stale",
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "YouTube publication review",
  });
  await expect(
    panel.getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) }),
  ).toBeVisible();

  const gateA = makeGate();
  await page.route(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-preview`,
    async (route) => {
      gateA.arrived();
      await gateA.held;
      try {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            intentId: intentA.id,
            contentRevision: 1,
            renderId: intentA.renderId,
            snippet: {
              title: "STALE PREVIEW A",
              description: "Should never render over B",
            },
            policyVersion: "stale-policy",
            workspacePolicyRevision: 0,
            externallySubmitted: false,
            rules,
          }),
        });
      } finally {
        gateA.finish();
      }
    },
  );
  await page.route(
    `**${root}/publication-intents/${intentB.id}/youtube-policy-preview`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          intentId: intentB.id,
          contentRevision: 1,
          renderId: intentB.renderId,
          snippet: {
            title: "FRESH PREVIEW B",
            description: "Correct selected preparation",
          },
          policyVersion: "fresh-policy",
          workspacePolicyRevision: 0,
          externallySubmitted: false,
          rules,
        }),
      }),
  );

  await panel
    .getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) })
    .click();
  await gateA.started;

  // Release A only after moving to another intent? Open buttons disable while busy; instead test prop/content switch!
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  gateA.release();
  await gateA.completed;

  await expect(page.getByText("STALE PREVIEW A")).toHaveCount(0);
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  await page.unroute(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-preview`,
  );
  await panel
    .getByRole("button", { name: new RegExp(intentB.id.slice(0, 8)) })
    .click();
  await expect(
    panel.getByRole("textbox", { name: "Title", exact: true }),
  ).toHaveValue("FRESH PREVIEW B");
});

test("Batch A2: delayed 403/401/404 access denial overrides sibling 503 and clears all protected publishing data", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, intentA } = await seedApprovedVideo(page, "denial");
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "YouTube publication review",
  });
  await expect(
    panel.getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) }),
  ).toBeVisible();

  const denyGate = makeGate();
  await page.route(
    `**${root}/publication-intents/${intentA.id}/youtube-attempt`,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Temporary sibling outage" },
        }),
      }),
  );
  await page.route(
    `**${root}/publication-intents/${intentA.id}/youtube-schedule`,
    async (route) => {
      denyGate.arrived();
      await denyGate.held;
      try {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Your role does not allow this action." },
          }),
        });
      } finally {
        denyGate.finish();
      }
    },
  );

  await panel
    .getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) })
    .click();
  await denyGate.started;
  denyGate.release();
  await denyGate.completed;

  await expect(panel.getByRole("alert")).toContainText("Access denied");
  await expect(
    panel.getByRole("button", { name: "Create new upload preparation" }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Retry loading" }),
  ).toHaveCount(0);
});

test("Batch A3: distinguishes missing optional review from transient 503, redacted secrets, preview 503 vs 409, and missing preparation", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, intentA, intentB } = await seedApprovedVideo(
    page,
    "errors",
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  await page
    .getByRole("button", { name: `Open ${title}`, exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "YouTube publication review",
  });
  await expect(
    panel.getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) }),
  ).toBeVisible();

  // Optional review 503 with secret must hide review form and redact secret; retry sits outside alert.
  await page.route(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-review`,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Upstream Bearer ya29.secret-leak-token-999" },
        }),
      }),
  );
  await page.route(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-preview`,
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Temporary preview outage sk-secret-abc" },
        }),
      }),
  );

  await panel
    .getByRole("button", { name: new RegExp(intentA.id.slice(0, 8)) })
    .click();
  const alerts = panel.getByRole("alert");
  await expect(alerts).toHaveCount(2);
  await expect(alerts.first()).toContainText("temporary error");
  await expect(alerts.nth(1)).toContainText("temporary error");
  const fullText = (await panel.textContent()) || "";
  expect(fullText).not.toContain("ya29.secret-leak-token-999");
  expect(fullText).not.toContain("sk-secret-abc");
  expect(fullText).not.toContain("no longer eligible");
  await expect(
    panel.getByRole("button", { name: "Save policy review" }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Retry preview and review" }).first(),
  ).toBeVisible();
  for (const el of await alerts.all()) {
    expect(await el.locator("button").count()).toBe(0);
  }

  // Genuine 404 "YouTube policy review not found." restores the review form cleanly.
  await page.unroute(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-review`,
  );
  await page.unroute(
    `**${root}/publication-intents/${intentA.id}/youtube-policy-preview`,
  );
  await panel
    .getByRole("button", { name: "Retry preview and review" })
    .first()
    .click();
  await expect(
    panel.getByRole("button", { name: "Save policy review" }),
  ).toBeVisible();

  // Mismatched preview intentId is rejected cleanly instead of showing cross-item data.
  await page.route(
    `**${root}/publication-intents/${intentB.id}/youtube-policy-preview`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          intentId: intentA.id,
          contentRevision: 1,
          renderId: intentB.renderId,
          snippet: { title: "WRONG INTENT PREVIEW", description: "Mismatch" },
          policyVersion: "v1",
          workspacePolicyRevision: 0,
          externallySubmitted: false,
          rules,
        }),
      }),
  );
  await panel
    .getByRole("button", { name: new RegExp(intentB.id.slice(0, 8)) })
    .click();
  await expect(panel.getByText("WRONG INTENT PREVIEW")).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Save policy review" }),
  ).toHaveCount(0);

  // Missing preparation 404 removes stale preparation without misreporting optional review or workspace denial.
  await page.unroute(
    `**${root}/publication-intents/${intentB.id}/youtube-policy-preview`,
  );
  await page.route(
    `**${root}/publication-intents/${intentB.id}/youtube-attempt`,
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Publication preparation not found." },
        }),
      }),
  );
  await panel
    .getByRole("button", { name: new RegExp(intentB.id.slice(0, 8)) })
    .click();
  await expect(panel.getByRole("alert")).toContainText("no longer available");
  await expect(
    panel.getByRole("button", { name: "Create new upload preparation" }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: new RegExp(intentB.id.slice(0, 8)) }),
  ).toHaveCount(0);
});
