import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.renderJob.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function openHealth(page: Page): Promise<Locator> {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Webhook architecture & signed event inbox",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  return panel;
}

test("Webhook scope: malformed matrix rows and foreign JSON are rejected before rendering or download", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Webhook validation", timezone: "UTC" },
  });
  orgIds.push(org.id);
  const user = await actor(org.id, "OWNER");
  userIds.push(user.id);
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
  const endpoint = `**/api/workspaces/${org.id}/webhooks`;
  await page.route(
    endpoint + "/overview*",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), domainMatrix: [null] },
      });
    },
    { times: 1 },
  );
  const panel = await openHealth(page);
  await expect(panel.getByRole("alert")).toHaveText(
    "Invalid webhook overview response.",
  );
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  const save = panel.getByRole("button", { name: "Export webhooks JSON" });
  await expect(save).toBeEnabled();
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.route(
    endpoint + "/export*",
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), organizationId: "unrelated" },
      });
    },
    { times: 1 },
  );
  await save.click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Webhook audit JSON export failed.",
  );
  expect(downloads).toEqual([]);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    save.click(),
  ]);
  expect(file.suggestedFilename()).toBe("webhook-events-all.json");
});

test("WEBHOOKS-ACCESS: 401/403/404 clear private inputs and outputs; duplicate verify/export guards; marker redaction; 503 retry; late Org A denial; keyboard/320px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await resetFixtureRateBudget();

  const orgA = await db.organization.create({
    data: { name: "WH Access Alpha", timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: "WH Access Beta", timezone: "UTC" },
  });
  orgIds.push(orgA.id, orgB.id);

  const user = await actor(orgA.id, "OWNER");
  userIds.push(user.id);
  await db.membership.create({
    data: { organizationId: orgB.id, userId: user.id, role: "OWNER" },
  });

  const content = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      title: "WH Access Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [],
      createdBy: user.id,
    },
  });
  await db.renderJob.createMany({
    data: Array.from({ length: 11 }, (_, i) => ({
      organizationId: orgA.id,
      contentId: content.id,
      contentRevision: 1,
      actorId: user.id,
      requestKey: `wh-rk-${i}-${randomUUID()}`,
      requestHash: `wh-rh-${i}`,
      snapshot: {},
      options: { preset: "9:16" },
      status: "SUCCEEDED",
      totalScenes: 1,
      completedAt: new Date(Date.now() - i * 60000),
      createdAt: new Date(Date.now() - i * 60000),
    })),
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

  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));
  const consoleLogs: string[] = [];
  page.on("console", (msg) => consoleLogs.push(msg.text()));

  const panel = await openHealth(page);
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();

  // Keyboard pagination retains focus off BODY
  const nextBtn = panel.getByRole("button", { name: "Next webhook events" });
  await nextBtn.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Showing 11–11 of 11")).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
    "BODY",
  );

  // Stranded skip>0 recovery
  let strandOnce = false;
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/overview*`,
    async (route) => {
      const url = new URL(route.request().url());
      if (!strandOnce && url.searchParams.get("skip") === "10") {
        strandOnce = true;
        const upstream = await route.fetch();
        const json = await upstream.json();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...json,
            events: [],
            pagination: { ...json.pagination, totalCount: 10, hasMore: false },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await panel.getByRole("button", { name: "Refresh webhooks" }).click();
  await expect(
    panel.getByText("No recorded webhook events remain on this page."),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Previous webhook events" }).click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/overview*`);

  // Non-CSV 200 proxy response fails closed without downloading
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<html><body>Proxy login</body></html>",
      });
    },
  );
  await panel.getByRole("button", { name: "Export webhooks CSV" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Webhook audit CSV export failed.",
  );
  expect(downloads).toEqual([]);
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/export*`);

  // Synthetic secret marker never appears in DOM, console, URL, or storage
  const marker = "WH_PRIVATE_ERR_MARKER_7c4e";
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: `${marker} sk-test-secret` },
        }),
      });
    },
  );
  await panel.getByRole("button", { name: "Export webhooks JSON" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Could not export webhook event ledger.",
  );
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    marker,
  );
  expect(consoleLogs.join("\n")).not.toContain(marker);
  expect(page.url()).not.toContain(marker);
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    ),
  ).not.toContain(marker);
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/export*`);

  // Duplicate verify click sends only 1 request; secret never echoed
  const secretMarker = "WH_SYNTH_SIGNING_SECRET_99999";
  let verifyHits = 0;
  let releaseVerify: (() => void) | null = null;
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/verify`,
    async (route) => {
      verifyHits += 1;
      await new Promise<void>((resolve) => {
        releaseVerify = resolve;
      });
      await route.continue().catch(() => {});
    },
  );
  await panel
    .getByLabel("Signing secret (min 16 chars, never stored or echoed)")
    .fill(secretMarker);
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
  await expect.poll(() => verifyHits).toBe(1);
  if (releaseVerify) (releaseVerify as () => void)();
  await expect(panel.getByText(/Validator output:/)).toBeVisible();
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    secretMarker,
  );
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/verify`);

  // Held Org A export returning late 403 after workspace switch does NOT deny Org B
  let hitStaleExport = false;
  let releaseStaleExport: (() => void) | null = null;
  const staleExportRoute = async (route: Route) => {
    hitStaleExport = true;
    await new Promise<void>((resolve) => {
      releaseStaleExport = resolve;
    });
    await route
      .fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      })
      .catch(() => {});
  };
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    staleExportRoute,
  );
  await panel.getByRole("button", { name: "Export webhooks CSV" }).click();
  await expect.poll(() => hitStaleExport).toBe(true);

  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();
  await expect(
    panel.getByText(
      "No recorded events in the selected webhook domain filter yet.",
    ),
  ).toBeVisible();
  expect(
    await panel
      .getByLabel("Signing secret (min 16 chars, never stored or echoed)")
      .inputValue(),
  ).toBe("");
  if (releaseStaleExport) (releaseStaleExport as () => void)();
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toHaveCount(0);
  await expect(
    panel.getByText(
      "No recorded events in the selected webhook domain filter yet.",
    ),
  ).toBeVisible();
  expect(downloads).toEqual([]);
  await page.unroute(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    staleExportRoute,
  );

  // Switch back to Org A -> 320px narrow layout reflow
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgA.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.docScroll).toBeLessThanOrEqual(overflow.innerWidth + 1);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Temporary 503 on overview keeps Retry outside role="alert", replays only overview (never verify)
  let ovStage = 0;
  let verifyReplayed = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/verify`,
    async (route) => {
      verifyReplayed += 1;
      await route.continue();
    },
  );
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/overview*`,
    async (route) => {
      ovStage += 1;
      if (ovStage === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "The service is temporarily unavailable. Please try again shortly.",
            },
          }),
        });
        return;
      }
      await route.continue();
    },
  );
  await panel.getByRole("button", { name: "Refresh webhooks" }).click();
  const ovAlert = panel.getByRole("alert");
  await expect(ovAlert).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  await expect(ovAlert.getByRole("button")).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(panel.getByText("Showing 1–10 of 11")).toBeVisible();
  expect(verifyReplayed).toBe(0);
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/overview*`);
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/verify`);

  // 401 on CSV export after earlier success clears private view via onDenied and triggers zero downloads
  const [okDl] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export webhooks CSV" }).click(),
  ]);
  expect(okDl.suggestedFilename()).toContain(".csv");
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    async (route) => {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Please sign in." } }),
      });
    },
  );
  await panel.getByRole("button", { name: "Export webhooks CSV" }).click();
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toBeVisible();
  expect(await page.evaluate(() => document.body.innerText)).not.toContain(
    secretMarker,
  );
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/export*`);

  // 404 workspace missing on JSON export after a fresh open clears everything
  const panel2 = await openHealth(page);
  await expect(panel2.getByText("Showing 1–10 of 11")).toBeVisible();
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/export*`,
    async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      });
    },
  );
  await panel2.getByRole("button", { name: "Export webhooks JSON" }).click();
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toBeVisible();
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/export*`);

  // Delayed 403 after temporary 503 on overview clears panel safely
  const panel3 = await openHealth(page);
  await expect(panel3.getByText("Showing 1–10 of 11")).toBeVisible();
  let stage3 = 0;
  await page.route(
    `**/api/workspaces/${orgA.id}/webhooks/overview*`,
    async (route) => {
      stage3 += 1;
      if (stage3 === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message:
                "The service is temporarily unavailable. Please try again shortly.",
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "Your role does not allow this action." },
        }),
      });
    },
  );
  await panel3.getByRole("button", { name: "Refresh webhooks" }).click();
  await expect(panel3.getByRole("alert")).toHaveText(
    "The service is temporarily unavailable. Please try again shortly.",
  );
  await panel3.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toBeVisible();
  await page.unroute(`**/api/workspaces/${orgA.id}/webhooks/overview*`);
});
