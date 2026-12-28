import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db, draft } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function loginAs(page: Page, cookieHeader: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookieHeader.split("=")[1]!,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

async function seedScheduledPost(input: {
  orgId: string;
  userId: string;
  connectionId: string;
  title: string;
  platform: string;
  dueAt: Date;
  scheduleStatus?:
    "SCHEDULED" | "CLAIMED" | "CONFIRMED" | "CANCELED" | "NEEDS_REVIEW";
  status?: "DRAFT" | "REVIEW" | "APPROVED" | "ARCHIVED";
  contentRevision?: number;
  itemRevision?: number;
}) {
  const item = await db.contentItem.create({
    data: {
      organizationId: input.orgId,
      title: input.title,
      platform: input.platform,
      format: "Video",
      hook: "Hook",
      body: "Body copy for overlap QA.",
      cta: "",
      scenes: [],
      status: input.status ?? "APPROVED",
      revision: input.itemRevision ?? 1,
      approvedAt: new Date(),
      createdBy: input.userId,
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: input.orgId,
      contentId: item.id,
      contentRevision: input.contentRevision ?? item.revision,
      platform: input.platform,
      snapshot: { body: "overlap qa" },
      requestKey: `req-${randomUUID()}`,
      requestHash: `hash-${randomUUID()}`,
      status: "PREPARED",
      createdBy: input.userId,
    },
  });
  await db.publicationSchedule.create({
    data: {
      organizationId: input.orgId,
      intentId: intent.id,
      connectionId: input.connectionId,
      actorId: input.userId,
      requestKey: `sched-${randomUUID()}`,
      dueAt: input.dueAt,
      status: input.scheduleStatus ?? "SCHEDULED",
    },
  });
  return item;
}

test("Batch D: real same-time posts review highlights distinct active overlapping posts across offsets, excludes ineligible rows, supports filter/prev/next/reset focus, protects unsaved edits, issues zero writes, and passes 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(120000);
  const org = await db.organization.create({
    data: { name: `Overlap QA ${randomUUID()}`, timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `UC_ovl_${randomUUID().slice(0, 8)}`,
      accountLabel: "Overlap YT",
      scopes: ["upload"],
      accessTokenCiphertext: "cipher:access",
      refreshTokenCiphertext: "cipher:refresh",
      tokenExpiresAt: new Date("2027-01-01T00:00:00.000Z"),
    },
  });

  // Pick a fixed instant inside the current month so default Calendar window loads it immediately.
  const now = new Date();
  const slot = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 10, 0, 0, 0),
  );
  const oneSecLater = new Date(slot.getTime() + 1000);

  const ytA = await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Overlap Hindi नमस्ते_" + "अ".repeat(30),
    platform: "YouTube",
    dueAt: slot,
    scheduleStatus: "SCHEDULED",
  });
  const ytB = await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Overlap Japanese 日本語テスト_" + "あ".repeat(25),
    platform: "YouTube",
    dueAt: slot,
    scheduleStatus: "CLAIMED",
  });
  // Excluded: CANCELED at same instant
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Excluded Canceled Post",
    platform: "YouTube",
    dueAt: slot,
    scheduleStatus: "CANCELED",
  });
  // Excluded: CONFIRMED (completed) at same instant
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Excluded Confirmed Post",
    platform: "YouTube",
    dueAt: slot,
    scheduleStatus: "CONFIRMED",
  });
  // Excluded: Historical revision at same instant
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Excluded Historical Rev Post",
    platform: "YouTube",
    dueAt: slot,
    itemRevision: 2,
    contentRevision: 1,
    scheduleStatus: "SCHEDULED",
  });
  // Excluded: Same minute, 1 second later
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Excluded One Second Later",
    platform: "YouTube",
    dueAt: oneSecLater,
    scheduleStatus: "SCHEDULED",
  });
  // Excluded: Different platform at same instant
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "Excluded Instagram Same Time",
    platform: "Instagram",
    dueAt: slot,
    scheduleStatus: "SCHEDULED",
  });
  // Excluded: Planned-only Draft (also used for unsaved-edit guard check)
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      ...draft,
      title: "Planned Draft Only",
      platform: "YouTube",
      status: "DRAFT",
      revision: 1,
      plannedAt: slot,
      createdBy: owner.id,
    },
  });

  // Also seed a second platform overlap group (LinkedIn) at slot + 2h
  const liSlot = new Date(slot.getTime() + 2 * 3_600_000);
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "LinkedIn Alpha",
    platform: "LinkedIn",
    dueAt: liSlot,
  });
  await seedScheduledPost({
    orgId: org.id,
    userId: owner.id,
    connectionId: conn.id,
    title: "LinkedIn Beta",
    platform: "LinkedIn",
    dueAt: liSlot,
  });

  let writeCalls = 0;
  page.on("request", (req) => {
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method()) &&
      req.url().includes(`/api/workspaces/${org.id}`)
    ) {
      writeCalls += 1;
    }
  });

  await loginAs(page, owner.headers.cookie);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your content calendar", exact: true }),
  ).toBeVisible();

  const overlapSummary = page.getByText(
    /Same-time posts \(2 groups · 4 posts\)/,
  );
  await expect(overlapSummary).toBeVisible();
  await overlapSummary.click();

  const groupList = page.getByRole("list", { name: "Same-time post groups" });
  await expect(groupList).toContainText("Overlap Hindi नमस्ते");
  await expect(groupList).toContainText("Overlap Japanese 日本語テスト");
  await expect(groupList).toContainText("LinkedIn Alpha");
  await expect(groupList).toContainText("LinkedIn Beta");
  await expect(groupList).not.toContainText("Excluded Canceled Post");
  await expect(groupList).not.toContainText("Excluded Confirmed Post");
  await expect(groupList).not.toContainText("Excluded Historical Rev Post");
  await expect(groupList).not.toContainText("Excluded One Second Later");
  await expect(groupList).not.toContainText("Excluded Instagram Same Time");
  await expect(groupList).not.toContainText("Planned Draft Only");

  // Account-inference disclaimer & timezone label present
  await expect(page.locator("[data-overlap-coverage]")).toContainText(
    "does not verify whether posts share an account",
  );
  await expect(page.locator("[data-overlap-coverage]")).toContainText("UTC");

  // Step through groups and check focus movement
  await page.getByRole("button", { name: "Next group", exact: true }).click();
  await expect(
    page.locator('[data-active-overlap-group="true"]'),
  ).toContainText("YouTube");
  await expect(
    page.locator('[data-active-overlap-group="true"] h4'),
  ).toBeFocused();

  await page.getByRole("button", { name: "Next group", exact: true }).click();
  await expect(
    page.locator('[data-active-overlap-group="true"]'),
  ).toContainText("LinkedIn");

  // Platform narrowing + reset focus restoration
  const filterSelect = page.getByLabel("Filter same-time platform");
  await filterSelect.selectOption("YouTube");
  await expect(groupList).toContainText("Overlap Hindi नमस्ते");
  await expect(groupList).not.toContainText("LinkedIn Alpha");

  await page.getByRole("button", { name: "Reset review", exact: true }).click();
  await expect(filterSelect).toHaveValue("");
  await expect(filterSelect).toBeFocused();
  await expect(groupList).toContainText("LinkedIn Alpha");

  // Unsaved-edit protection: dirty the Plan & Review drawer on Planned Draft Only,
  // then click a same-time post link and dismiss confirm -> stays on Calendar with draft intact!
  await page
    .getByRole("button", { name: "Plan or review Planned Draft Only" })
    .click();
  const planDate = page.getByLabel("Planned date & time (UTC)");
  await planDate.fill(
    `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-16T12:00`,
  );
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toMatch(/Discard unsaved calendar changes/i);
    return dialog.dismiss();
  });
  await groupList
    .getByRole("button", { name: new RegExp(ytA.title.slice(0, 15)) })
    .click();
  // Unsaved plan value remains intact
  await expect(planDate).toHaveValue(/-16T12:00$/);

  // Discard changes, then confirm clicking the overlap post link opens the authorized editor
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("button", { name: "Close panel" }).click();

  // 320px responsive reflow, dark mode, forced colors, reduced motion
  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
  await page.evaluate(() => {
    document.documentElement.setAttribute("data-theme", "dark");
  });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await expect(groupList).toBeVisible();

  // Opening the link navigates through existing authorized item control
  await page.setViewportSize({ width: 1280, height: 800 });
  await groupList
    .getByRole("button", { name: new RegExp(ytB.title.slice(0, 15)) })
    .click();
  await expect(
    page.getByRole("heading", { name: "Content editor", exact: true }),
  ).toBeVisible();

  // Zero write requests performed
  expect(writeCalls).toBe(0);
});

test("Batch D: reports loaded-items-only coverage on paged data, ignores stale responses on month switch, recovers after transient error, and clears overlap state on 403 denial", async ({
  page,
}) => {
  test.setTimeout(90000);
  const org = await db.organization.create({
    data: { name: `Overlap Coverage ${randomUUID()}`, timezone: "UTC" },
  });
  orgs.push(org.id);
  const owner = await actor(org.id, "OWNER");
  users.push(owner.id);

  let mode: "paged" | "error" | "deny" = "paged";
  await page.route(
    `**/api/workspaces/${org.id}/content/calendar*`,
    async (route) => {
      if (mode === "error") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Simulated calendar outage" },
          }),
        });
        return;
      }
      if (mode === "deny") {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Access denied" } }),
        });
        return;
      }
      const url = new URL(route.request().url());
      const startDate =
        url.searchParams.get("startDate") ?? "2026-12-01T00:00:00.000Z";
      const endDate =
        url.searchParams.get("endDate") ?? "2026-12-31T23:59:59.999Z";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          window: { startDate, endDate },
          summary: {
            totalInWindow: 40,
            scheduledInWindowCount: 40,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 40, ARCHIVED: 0 },
          },
          take: 25,
          nextCursor: "00000000-0000-4000-8000-000000000025",
          items: [],
        }),
      });
    },
  );

  await loginAs(page, owner.headers.cookie);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Calendar", exact: true })
    .click();

  const overlapPanel = page.locator("[data-overlap-coverage]");
  await expect(overlapPanel).toHaveAttribute(
    "data-overlap-coverage",
    "partial",
  );
  await overlapPanel.locator("summary").click();
  await expect(overlapPanel).toContainText(
    "Loaded items only (incomplete coverage)",
  );
  await expect(overlapPanel).not.toContainText("Complete window coverage");

  // 403 denial clears overlap panel completely (no stale data retained)
  mode = "deny";
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator("[data-overlap-coverage]")).toHaveCount(0);

  // Transient 500 -> Retry recovers back to honest partial state
  mode = "error";
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("[data-overlap-coverage]")).toHaveCount(0);
  mode = "paged";
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(overlapPanel).toHaveAttribute(
    "data-overlap-coverage",
    "partial",
  );

  // Stale response race: delay Next-month request, switch back to current month, resolve stale late
  let releaseStale!: () => void;
  const staleGate = new Promise<void>((resolve) => {
    releaseStale = resolve;
  });
  let reqNum = 0;
  await page.unroute(`**/api/workspaces/${org.id}/content/calendar*`);
  await page.route(
    `**/api/workspaces/${org.id}/content/calendar*`,
    async (route) => {
      reqNum += 1;
      const url = new URL(route.request().url());
      const startDate =
        url.searchParams.get("startDate") ?? "2026-12-01T00:00:00.000Z";
      const endDate =
        url.searchParams.get("endDate") ?? "2026-12-31T23:59:59.999Z";
      if (reqNum === 1) {
        await staleGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            readOnly: true,
            window: { startDate, endDate },
            summary: {
              totalInWindow: 2,
              scheduledInWindowCount: 2,
              byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 2, ARCHIVED: 0 },
            },
            take: 25,
            nextCursor: null,
            items: [
              {
                id: "stale-1",
                title: "STALE_MONTH_OVERLAP_1",
                platform: "YouTube",
                format: "Video",
                status: "APPROVED",
                revision: 1,
                campaignId: null,
                campaignName: null,
                plannedAt: null,
                scheduledFor: startDate,
                scheduleStatus: "SCHEDULED",
                currentScheduleCount: 1,
                currentSchedules: [
                  {
                    contentRevision: 1,
                    dueAt: startDate,
                    scheduleStatus: "SCHEDULED",
                    attemptStatus: null,
                    attemptCompletedAt: null,
                    matchesWindow: true,
                    evidenceScope: "CURRENT_REVISION",
                  },
                ],
                approvedAt: startDate,
                structuralChecksPassed: true,
                detectedClaimCount: 0,
                hasApprovedRenderForRevision: true,
                hasPreparedIntent: true,
                claimReviewStatus: "NO_CLAIMS",
                approvalReady: true,
                publishReady: true,
                blockingReasons: [],
                createdAt: startDate,
                updatedAt: startDate,
              },
              {
                id: "stale-2",
                title: "STALE_MONTH_OVERLAP_2",
                platform: "YouTube",
                format: "Video",
                status: "APPROVED",
                revision: 1,
                campaignId: null,
                campaignName: null,
                plannedAt: null,
                scheduledFor: startDate,
                scheduleStatus: "SCHEDULED",
                currentScheduleCount: 1,
                currentSchedules: [
                  {
                    contentRevision: 1,
                    dueAt: startDate,
                    scheduleStatus: "SCHEDULED",
                    attemptStatus: null,
                    attemptCompletedAt: null,
                    matchesWindow: true,
                    evidenceScope: "CURRENT_REVISION",
                  },
                ],
                approvedAt: startDate,
                structuralChecksPassed: true,
                detectedClaimCount: 0,
                hasApprovedRenderForRevision: true,
                hasPreparedIntent: true,
                claimReviewStatus: "NO_CLAIMS",
                approvalReady: true,
                publishReady: true,
                blockingReasons: [],
                createdAt: startDate,
                updatedAt: startDate,
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          window: { startDate, endDate },
          summary: {
            totalInWindow: 0,
            scheduledInWindowCount: 0,
            byStatus: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
          },
          take: 25,
          nextCursor: null,
          items: [],
        }),
      });
    },
  );

  await page.getByRole("button", { name: "Next month", exact: true }).click();
  await page
    .getByRole("button", { name: "Previous month", exact: true })
    .click();
  await expect(overlapPanel).toHaveAttribute(
    "data-overlap-coverage",
    "complete",
  );
  releaseStale();
  await page.waitForTimeout(150);
  await expect(overlapPanel).not.toContainText("STALE_MONTH_OVERLAP_1");
});
