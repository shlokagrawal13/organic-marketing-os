import { test, expect, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { db, scene } from "../support/http";
import { encryptSocialToken } from "../../packages/core/social-tokens";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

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

async function seedReviewedIntent(page: Page, suffix: string) {
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Dispatch Safety QA",
          email: `dispatch-${suffix}-${randomUUID()}@example.test`,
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
      data: { name: `DispatchSafety ${suffix}`, timezone: "Asia/Kolkata" },
    })
  ).json();
  orgs.push(org.id);
  const root = `/api/workspaces/${org.id}`;
  const title = `Dispatch video ${suffix}`;
  const content = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic dispatch safety test description.",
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
      requestHash: `render-d-${suffix}-${randomUUID()}`,
      snapshot: {
        title,
        platform: "YouTube",
        format: "Video",
        hook: "Clear factual intro",
        body: "Synthetic dispatch safety test description.",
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
    externalAccountId: `UC-D-${suffix}`,
  };
  const connection = await db.socialConnection.create({
    data: {
      ...identity,
      accountLabel: `Channel D ${suffix}`,
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: encryptSocialToken(
        "fixture-access",
        identity,
        randomBytes(32).toString("base64"),
      ),
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const intent = await (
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
  expect(
    (
      await page.request.post(
        `${root}/publication-intents/${intent.id}/youtube-policy-review`,
        {
          headers,
          data: {
            connectionId: connection.id,
            privacyStatus: "private",
            workspacePolicyRevision: 0,
            selfDeclaredMadeForKids: false,
            containsSyntheticMedia: false,
            metadataReviewed: true,
            audienceReviewed: true,
            syntheticMediaReviewed: true,
            rightsAndPlatformRulesReviewed: true,
          },
        },
      )
    ).status(),
  ).toBe(201);
  return { org, root, title, content, render, connection, intent };
}

test("Batch B1: uncertain publish locks out duplicate submission until manual refresh, never replays POST, and invalidates expired guidance", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, root, title, intent } = await seedReviewedIntent(
    page,
    "publish",
  );
  let dispatchCalls = 0;
  let attemptStatusMode: "empty" | "fail" | "unknown" = "empty";

  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-attempt`,
    (route) => {
      if (attemptStatusMode === "fail") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Ledger unavailable" } }),
        });
      }
      if (attemptStatusMode === "unknown") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            attempt: {
              id: "11111111-1111-4111-8111-111111111111",
              intentId: intent.id,
              status: "UNKNOWN",
              outcomeCode: "UPLOAD_OUTCOME_UNCERTAIN",
              providerPostId: null,
              canCheckStatus: true,
              createdAt: new Date().toISOString(),
              completedAt: null,
            },
            canPublish: false,
            canReconcile: true,
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          attempt: null,
          canPublish: true,
          canReconcile: false,
        }),
      });
    },
  );
  let guidanceCalls = 0;
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-manual-posting-guidance?*`,
    (route) => {
      guidanceCalls += 1;
      const checkedAt =
        guidanceCalls === 1
          ? new Date(Date.now() - 119_200).toISOString()
          : new Date().toISOString();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          fingerprint: "c".repeat(64),
          checkedAt,
          warnings: [],
          guidance: { dailyCount: 2, gapMinutes: 120, window: "24h-centered" },
          disclaimer: "Workspace guidance only.",
        }),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-dispatch`,
    async (route) => {
      dispatchCalls += 1;
      attemptStatusMode = "fail";
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Gateway timeout" } }),
      });
    },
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
  await panel
    .getByRole("button", { name: new RegExp(intent.id.slice(0, 8)) })
    .click();
  await panel
    .getByRole("button", { name: "Review immediate posting guidance" })
    .click();
  await panel
    .getByRole("textbox", { name: "Type PUBLISH TO YOUTUBE to confirm" })
    .fill("PUBLISH TO YOUTUBE");
  await panel
    .getByRole("checkbox", { name: /I approve sending this exact video/ })
    .check();
  await panel
    .getByRole("checkbox", {
      name: /I reviewed the current immediate posting guidance/,
    })
    .check();
  // Wait for the real 2-minute TTL timer to expire the first snapshot and clear confirmation.
  await expect(
    panel.getByRole("status").filter({ hasText: /expired after two minutes/i }),
  ).toBeVisible();
  await expect(
    panel.getByRole("textbox", { name: "Type PUBLISH TO YOUTUBE to confirm" }),
  ).toHaveValue("");
  await expect(
    panel.getByRole("checkbox", {
      name: /I reviewed the current immediate posting guidance/,
    }),
  ).toBeDisabled();

  // Re-review fresh guidance, then trigger uncertain 503 publish + failed auto-refresh.
  await panel
    .getByRole("button", { name: "Review immediate posting guidance" })
    .click();
  await panel
    .getByRole("textbox", { name: "Type PUBLISH TO YOUTUBE to confirm" })
    .fill("PUBLISH TO YOUTUBE");
  await panel
    .getByRole("checkbox", { name: /I approve sending this exact video/ })
    .check();
  await panel
    .getByRole("checkbox", {
      name: /I reviewed the current immediate posting guidance/,
    })
    .check();
  await panel
    .getByRole("button", { name: "Publish reviewed video to YouTube" })
    .click();

  await expect(panel.getByRole("alert")).toContainText(
    /Upload outcome is unconfirmed/i,
  );
  await expect(
    panel
      .getByRole("status")
      .filter({ hasText: /Upload outcome is unconfirmed/i }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Refresh local status" }),
  ).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Publish reviewed video to YouTube" }),
  ).toHaveCount(0);
  expect(dispatchCalls).toBe(1);

  // Manual read-only refresh recovers state without replaying POST.
  attemptStatusMode = "unknown";
  await panel.getByRole("button", { name: "Refresh local status" }).click();
  await expect(panel.getByText("Status: UNKNOWN")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Check saved YouTube session status" }),
  ).toBeVisible();
  expect(dispatchCalls).toBe(1);
  expect(
    await db.publicationAttempt.count({ where: { organizationId: org.id } }),
  ).toBe(0);
});

test("Batch B2: changing scheduleTime clears confirmation phrase, uncertain schedule locks resubmit, and cancel/reconcile handle temporary failures", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, intent } = await seedReviewedIntent(page, "schedule");
  let scheduleCalls = 0;
  let cancelCalls = 0;
  let scheduleState: {
    id: string;
    intentId: string;
    status: string;
    dueAt: string;
    outcomeCode: string | null;
    attemptId: string | null;
    completedAt: string | null;
  } | null = null;
  const dueIso = new Date(Date.now() + 10 * 60_000).toISOString();

  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-schedule`,
    async (route) => {
      if (route.request().method() === "POST") {
        scheduleCalls += 1;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Temporary scheduler outage" },
          }),
        });
        return;
      }
      if (scheduleState === null && scheduleCalls === 1) {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Temporary read outage" } }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ schedule: scheduleState, canSchedule: true }),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-posting-guidance?*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          fingerprint: "d".repeat(64),
          warnings: [
            { code: "CLOSE_SPACING", message: "Close schedule warning" },
          ],
          guidance: { dailyCount: 2, gapMinutes: 120, window: "24h-centered" },
          disclaimer: "Workspace guidance only.",
        }),
      }),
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
  await panel
    .getByRole("button", { name: new RegExp(intent.id.slice(0, 8)) })
    .click();

  const timeInput = panel.getByLabel(/Local date and time/);
  const phraseInput = panel.getByRole("textbox", {
    name: "Type SCHEDULE YOUTUBE UPLOAD to confirm",
  });
  const guidanceAck = panel.getByRole("checkbox", {
    name: /I reviewed the current posting guidance/,
  });
  const schedBtn = panel.getByRole("button", {
    name: "Schedule reviewed YouTube upload",
  });

  await timeInput.fill(dueIso.slice(0, 16));
  await panel.getByRole("button", { name: "Review posting guidance" }).click();
  await expect(panel.getByText("Close schedule warning")).toBeVisible();
  await phraseInput.fill("SCHEDULE YOUTUBE UPLOAD");
  await guidanceAck.check();
  await expect(schedBtn).toBeEnabled();

  // Changing schedule time must invalidate guidance, ack, AND confirmation phrase.
  await timeInput.fill(
    new Date(Date.now() + 20 * 60_000).toISOString().slice(0, 16),
  );
  await expect(phraseInput).toHaveValue("");
  await expect(guidanceAck).toBeDisabled();
  await expect(schedBtn).toBeDisabled();

  // Uncertain schedule POST + failed refresh locks submit until manual refresh.
  await panel.getByRole("button", { name: "Review posting guidance" }).click();
  await phraseInput.fill("SCHEDULE YOUTUBE UPLOAD");
  await guidanceAck.check();
  await schedBtn.click();
  await expect(panel.getByRole("alert")).toContainText(
    /Schedule outcome is unconfirmed/i,
  );
  await expect(
    panel
      .getByRole("status")
      .filter({ hasText: /Schedule outcome is unconfirmed/i }),
  ).toBeVisible();
  await expect(schedBtn).toBeDisabled();
  expect(scheduleCalls).toBe(1);

  // Manual read-only refresh finds the saved SCHEDULED row without replaying POST.
  scheduleState = {
    id: "22222222-2222-4222-8222-222222222222",
    intentId: intent.id,
    status: "SCHEDULED",
    dueAt: dueIso,
    outcomeCode: null,
    attemptId: null,
    completedAt: null,
  };
  await panel
    .getByRole("button", { name: "Refresh schedule and attempt" })
    .click();
  await expect(panel.getByText(/Scheduled upload:\s*SCHEDULED/)).toBeVisible();
  expect(scheduleCalls).toBe(1);

  // Cancel schedule locks while pending (duplicate click prevented) and recovers on 409 refresh.
  const cancelGate = makeGate();
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-schedule/cancel`,
    async (route) => {
      cancelCalls += 1;
      cancelGate.arrived();
      await cancelGate.held;
      scheduleState = {
        ...scheduleState!,
        status: "CANCELED",
        outcomeCode: "USER_CANCELED",
      };
      try {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "The schedule was already claimed or closed." },
          }),
        });
      } finally {
        cancelGate.finish();
      }
    },
  );
  await panel.getByRole("button", { name: "Cancel future upload" }).click();
  await cancelGate.started;
  await expect(
    panel.getByRole("button", { name: "Cancel future upload" }),
  ).toBeDisabled();
  cancelGate.release();
  await cancelGate.completed;
  await expect(panel.getByText(/Scheduled upload:\s*CANCELED/)).toBeVisible();
  expect(cancelCalls).toBe(1);
});

test("PR #69 follow-up: action-specific confirmations reject mismatched 2xx schedule create/cancel responses, lock repeat actions until read-only recovery, and never claim refreshed before reads succeed", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, connection, intent } = await seedReviewedIntent(
    page,
    "sched-confirm",
  );
  const schedId = "55555555-5555-4555-8555-555555555555";
  const wrongSchedId = "66666666-6666-4666-8666-666666666666";
  const createdIso = new Date().toISOString();
  const baseFuture = new Date(Date.now() + 30 * 60_000);
  baseFuture.setSeconds(0, 0);
  const dueLocalValue = new Date(
    baseFuture.getTime() - baseFuture.getTimezoneOffset() * 60_000,
  )
    .toISOString()
    .slice(0, 16);
  const dueUtcIso = baseFuture.toISOString();
  const duePlus530Iso = new Date(baseFuture.getTime() + 330 * 60_000)
    .toISOString()
    .replace("Z", "+05:30");

  let createCalls = 0;
  let cancelCalls = 0;
  let readMode: "empty" | "fail" | "scheduled" | "canceled" = "empty";
  let createMode: "mismatch-due" | "valid-offset" = "mismatch-due";
  let cancelMode: "wrong-id" | "missing-404" | "valid" = "wrong-id";

  const makeSchedule = (
    status: "SCHEDULED" | "CANCELED",
    overrides: Record<string, unknown> = {},
  ) => ({
    id: schedId,
    intentId: intent.id,
    connectionId: connection.id,
    dueAt: dueUtcIso,
    status,
    outcomeCode: status === "CANCELED" ? "USER_CANCELED" : null,
    attemptId: null,
    createdAt: createdIso,
    completedAt: status === "CANCELED" ? new Date().toISOString() : null,
    ...overrides,
  });

  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-schedule`,
    async (route) => {
      if (route.request().method() === "POST") {
        createCalls += 1;
        if (createMode === "mismatch-due") {
          readMode = "fail";
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify(
              makeSchedule("SCHEDULED", {
                dueAt: new Date(baseFuture.getTime() + 60_000).toISOString(),
              }),
            ),
          });
        }
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify(
            makeSchedule("SCHEDULED", { dueAt: duePlus530Iso }),
          ),
        });
      }
      if (readMode === "fail") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Read unavailable" } }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          schedule:
            readMode === "scheduled"
              ? makeSchedule("SCHEDULED")
              : readMode === "canceled"
                ? makeSchedule("CANCELED")
                : null,
          canSchedule: true,
        }),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-schedule/cancel`,
    async (route) => {
      cancelCalls += 1;
      readMode = "fail";
      if (cancelMode === "wrong-id") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(makeSchedule("CANCELED", { id: wrongSchedId })),
        });
      }
      if (cancelMode === "missing-404") {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Schedule not found." } }),
        });
      }
      readMode = "canceled";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(makeSchedule("CANCELED")),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-posting-guidance?*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          fingerprint: "e".repeat(64),
          warnings: [],
          guidance: { dailyCount: 2, gapMinutes: 120, window: "24h-centered" },
          disclaimer: "Workspace guidance only.",
        }),
      }),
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
  await panel
    .getByRole("button", { name: new RegExp(intent.id.slice(0, 8)) })
    .click();

  const timeInput = panel.getByLabel(/Local date and time/);
  const phraseInput = panel.getByRole("textbox", {
    name: "Type SCHEDULE YOUTUBE UPLOAD to confirm",
  });
  const guidanceAck = panel.getByRole("checkbox", {
    name: /I reviewed the current posting guidance/,
  });
  const schedBtn = panel.getByRole("button", {
    name: "Schedule reviewed YouTube upload",
  });

  // 1. Mismatched dueAt in 201 + failed read locks submit without false success.
  await timeInput.fill(dueLocalValue);
  await panel.getByRole("button", { name: "Review posting guidance" }).click();
  await phraseInput.fill("SCHEDULE YOUTUBE UPLOAD");
  await guidanceAck.check();
  await schedBtn.click();
  await expect(panel.getByRole("alert")).toContainText(
    /Schedule outcome is unconfirmed/i,
  );
  await expect(panel.getByText(/Schedule saved for this/)).toHaveCount(0);
  await expect(schedBtn).toBeDisabled();
  expect(createCalls).toBe(1);

  // Manual read-only recovery confirms nothing was saved; retry succeeds with offset ISO instant.
  readMode = "empty";
  await panel
    .getByRole("button", { name: "Refresh schedule and attempt" })
    .click();
  createMode = "valid-offset";
  await panel.getByRole("button", { name: "Review posting guidance" }).click();
  await phraseInput.fill("SCHEDULE YOUTUBE UPLOAD");
  await guidanceAck.check();
  await schedBtn.click();
  await expect(
    panel.getByText(/Schedule saved for this reviewed video/i),
  ).toBeVisible();
  await expect(panel.getByText(/Scheduled upload:\s*SCHEDULED/)).toBeVisible();
  expect(createCalls).toBe(2);

  // 2. Cancel returning wrong schedule id + failed read locks Cancel button and shows uncertainty.
  await panel.getByRole("button", { name: "Cancel future upload" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    /Cancellation outcome is unconfirmed/i,
  );
  await expect(panel.getByText(/Future upload canceled/i)).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Cancel future upload" }),
  ).toBeDisabled();
  expect(cancelCalls).toBe(1);

  // Manual refresh restores SCHEDULED; 404 + failed read MUST NOT claim "Status has been refreshed."
  readMode = "scheduled";
  await panel
    .getByRole("button", { name: "Refresh schedule and attempt" })
    .first()
    .click();
  await expect(
    panel.getByRole("button", { name: "Cancel future upload" }),
  ).toBeEnabled();
  cancelMode = "missing-404";
  await panel.getByRole("button", { name: "Cancel future upload" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    /could not be refreshed/i,
  );
  await expect(panel.getByRole("alert")).not.toContainText(
    /Status has been refreshed/i,
  );
  await expect(
    panel.getByRole("button", { name: "Cancel future upload" }),
  ).toBeDisabled();
  expect(cancelCalls).toBe(2);

  // Recovery + valid cancel confirmation succeeds.
  readMode = "scheduled";
  await panel
    .getByRole("button", { name: "Refresh schedule and attempt" })
    .first()
    .click();
  cancelMode = "valid";
  await panel.getByRole("button", { name: "Cancel future upload" }).click();
  await expect(
    panel.getByText(/Future upload canceled\. No upload was started/i),
  ).toBeVisible();
  await expect(panel.getByText(/Scheduled upload:\s*CANCELED/)).toBeVisible();
  expect(cancelCalls).toBe(3);
});

test("PR #69 follow-up: publish/reconcile confirmations reject contradictory 2xx payloads, handle 404 with failed read honestly, and clear protected state on 403", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { root, title, intent } = await seedReviewedIntent(page, "pub-confirm");
  const attemptId = "77777777-7777-4777-8777-777777777777";
  const otherAttemptId = "88888888-8888-4888-8888-888888888888";
  const createdIso = new Date().toISOString();
  let dispatchCalls = 0;
  let checkCalls = 0;
  let readMode: "empty" | "fail" | "unknown" | "deny" = "empty";
  let checkMode: "wrong-id" | "missing-404" | "deny" = "wrong-id";

  const unknownAttempt = {
    id: attemptId,
    intentId: intent.id,
    status: "UNKNOWN",
    outcomeCode: "UPLOAD_OUTCOME_UNCERTAIN",
    providerPostId: null,
    canCheckStatus: true,
    createdAt: createdIso,
    completedAt: null,
  };

  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-attempt`,
    (route) => {
      if (readMode === "deny") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
      }
      if (readMode === "fail") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Read unavailable" } }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          attempt: readMode === "unknown" ? unknownAttempt : null,
          canPublish: readMode === "empty",
          canReconcile: readMode === "unknown",
        }),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-manual-posting-guidance?*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          fingerprint: "f".repeat(64),
          checkedAt: new Date().toISOString(),
          warnings: [],
          guidance: { dailyCount: 2, gapMinutes: 120, window: "24h-centered" },
          disclaimer: "Workspace guidance only.",
        }),
      }),
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-dispatch`,
    (route) => {
      dispatchCalls += 1;
      readMode = "fail";
      // Contradictory 201 CONFIRMED without providerPostId.
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          ...unknownAttempt,
          status: "CONFIRMED",
          providerPostId: null,
          canCheckStatus: false,
          completedAt: new Date().toISOString(),
        }),
      });
    },
  );
  await page.route(
    `**${root}/publication-intents/${intent.id}/youtube-attempt/${attemptId}/check-status`,
    (route) => {
      checkCalls += 1;
      if (checkMode === "deny") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden" } }),
        });
      }
      readMode = "fail";
      if (checkMode === "missing-404") {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Publication attempt not found." },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          attempt: {
            ...unknownAttempt,
            id: otherAttemptId,
            status: "CONFIRMED",
            providerPostId: "yt-wrong",
            canCheckStatus: false,
            completedAt: new Date().toISOString(),
          },
        }),
      });
    },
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
  await panel
    .getByRole("button", { name: new RegExp(intent.id.slice(0, 8)) })
    .click();

  await panel
    .getByRole("button", { name: "Review immediate posting guidance" })
    .click();
  await panel
    .getByRole("textbox", { name: "Type PUBLISH TO YOUTUBE to confirm" })
    .fill("PUBLISH TO YOUTUBE");
  await panel
    .getByRole("checkbox", { name: /I approve sending this exact video/ })
    .check();
  await panel
    .getByRole("checkbox", {
      name: /I reviewed the current immediate posting guidance/,
    })
    .check();
  await panel
    .getByRole("button", { name: "Publish reviewed video to YouTube" })
    .click();

  await expect(panel.getByRole("alert")).toContainText(
    /Upload outcome is unconfirmed/i,
  );
  await expect(panel.getByText(/YouTube confirmed this upload/i)).toHaveCount(
    0,
  );
  expect(dispatchCalls).toBe(1);

  // Manual refresh finds UNKNOWN attempt -> reconcile mismatch locks check button.
  readMode = "unknown";
  await panel.getByRole("button", { name: "Refresh local status" }).click();
  await expect(panel.getByText("Status: UNKNOWN")).toBeVisible();
  await panel
    .getByRole("button", { name: "Check saved YouTube session status" })
    .click();
  await expect(panel.getByRole("alert")).toContainText(
    /status check outcome is unconfirmed/i,
  );
  await expect(
    panel.getByRole("button", { name: "Check saved YouTube session status" }),
  ).toBeDisabled();
  expect(checkCalls).toBe(1);

  // Recovery + 404 attempt missing with failed read must NOT claim refreshed.
  readMode = "unknown";
  await panel
    .getByRole("button", { name: "Refresh local status" })
    .first()
    .click();
  checkMode = "missing-404";
  await panel
    .getByRole("button", { name: "Check saved YouTube session status" })
    .click();
  await expect(panel.getByRole("alert")).toContainText(
    /could not be refreshed/i,
  );
  await expect(panel.getByRole("alert")).not.toContainText(
    /Status has been refreshed/i,
  );
  expect(checkCalls).toBe(2);

  // Recovery + 403 denial during reconcile clears protected attempt/review state.
  readMode = "unknown";
  await panel
    .getByRole("button", { name: "Refresh local status" })
    .first()
    .click();
  checkMode = "deny";
  await panel
    .getByRole("button", { name: "Check saved YouTube session status" })
    .click();
  await expect(panel.getByRole("alert")).toContainText(/Access denied/i);
  await expect(panel.getByText("Status: UNKNOWN")).toHaveCount(0);
  expect(checkCalls).toBe(3);
  expect(dispatchCalls).toBe(1);
});
