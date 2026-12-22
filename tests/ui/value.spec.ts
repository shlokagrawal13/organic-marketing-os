import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { resolveWorkspaceTodayBounds } from "../../packages/core/onboarding";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await db.organization.deleteMany({ where: { id: { in: orgs } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

async function signInAs(
  page: Page,
  orgId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT",
) {
  const user = await actor(orgId, role);
  users.push(user.id);
  const rawCookie = user.headers.cookie.split("=")[1];
  const originUrl = page.url().startsWith("http")
    ? new URL(page.url()).origin
    : process.env.WEB_ORIGIN || "http://localhost:3000";
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: rawCookie,
      url: originUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return user;
}

test("VALUE-01 UI: 8-stage onboarding, command center alerts, time saved pagination/CSV, race protection, CLIENT restriction, and 320px/contrast/forced-colors QA", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Value Studio UI", timezone: "Asia/Kolkata" },
  });
  orgs.push(org.id);

  await page.goto("/");
  const owner = await signInAs(page, org.id, "OWNER");
  const now = new Date();

  await db.brandBrain.create({
    data: {
      organizationId: org.id,
      profile: {
        name: "Value Studio",
        industry: "Software",
        products: "AI marketing platform",
        audience: "Creators",
        problems: "Manual production bottlenecks",
        usp: "One workflow",
        goals: "Sustainable channel growth",
        platforms: ["YouTube"],
      },
      creativeDna: {
        voice: "Clear and helpful",
        visualStyle: "Crisp daylight photography",
      },
    },
  });

  await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-${randomUUID()}`,
      accountLabel: "Value Channel",
      scopes: ["https://www.googleapis.com/auth/youtube.upload"],
      accessTokenCiphertext: "enc-access-not-exposed",
    },
  });

  const camp = await db.campaign.create({
    data: {
      organizationId: org.id,
      name: "+Growth Launch",
      goal: "Launch onboarding suite",
      audience: "SaaS founders",
    },
  });

  // 11 content items with succeeded renders for pagination + formula escaping check
  let firstContentId = "";
  for (let i = 0; i < 11; i += 1) {
    const c = await db.contentItem.create({
      data: {
        organizationId: org.id,
        campaignId: camp.id,
        title:
          i === 0
            ? "=SUM(A1:A2) Featured Video"
            : `Automation Episode ${i + 1}`,
        platform: "YouTube",
        format: "video",
        status: i === 0 ? "APPROVED" : "DRAFT",
        createdBy: owner.id,
        plannedAt: i === 0 ? now : null,
      },
    });
    if (i === 0) firstContentId = c.id;

    await db.renderJob.create({
      data: {
        organizationId: org.id,
        contentId: c.id,
        contentRevision: 1,
        actorId: owner.id,
        requestKey: randomUUID(),
        requestHash: `ui-rh-${i}`,
        snapshot: {},
        options: {},
        status: "SUCCEEDED",
        totalScenes: 3,
        reusedScenes: 1,
        startedAt: new Date(now.getTime() - 90_000),
        completedAt: now,
        approvedAt: i === 0 ? now : null,
        approvedBy: i === 0 ? owner.id : null,
      },
    });
  }

  // Prepared intent (NOT confirmed publication) so milestone 8 stays IN_PROGRESS
  await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: firstContentId,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "intent-hash-1",
      status: "PREPARED",
      createdBy: owner.id,
    },
  });

  await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "strategy",
      input: { prompt: "Strategy seed" },
      status: "SUCCEEDED",
      startedAt: new Date(now.getTime() - 60_000),
      completedAt: now,
    },
  });

  await db.aIJob.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      requestKey: randomUUID(),
      task: "scene",
      input: { prompt: "Failed job bait" },
      status: "FAILED",
      createdAt: now,
    },
  });

  // Seed 7 qualifying non-canceled schedules today + 1 canceled schedule to verify 7 > 6 preview & cancellation filter
  const conn = await db.socialConnection.findFirst({
    where: { organizationId: org.id },
  });
  if (conn) {
    const todayBounds = resolveWorkspaceTodayBounds("Asia/Kolkata", now);
    const localMidday = new Date(
      todayBounds.todayStartUtc.getTime() + 6 * 3600_000,
    );
    for (let j = 0; j < 7; j += 1) {
      const pi = await db.publicationIntent.create({
        data: {
          organizationId: org.id,
          contentId: firstContentId,
          contentRevision: 1,
          platform: "YouTube",
          snapshot: {},
          requestKey: randomUUID(),
          requestHash: `ui-sched-${j}`,
          status: "PREPARED",
          createdBy: owner.id,
        },
      });
      await db.publicationSchedule.create({
        data: {
          organizationId: org.id,
          intentId: pi.id,
          connectionId: conn.id,
          actorId: owner.id,
          requestKey: randomUUID(),
          dueAt: new Date(localMidday.getTime() + j * 60_000),
          status: "SCHEDULED",
        },
      });
    }
    const canceledPi = await db.publicationIntent.create({
      data: {
        organizationId: org.id,
        contentId: firstContentId,
        contentRevision: 1,
        platform: "YouTube",
        snapshot: {},
        requestKey: randomUUID(),
        requestHash: "ui-sched-canceled",
        status: "PREPARED",
        createdBy: owner.id,
      },
    });
    await db.publicationSchedule.create({
      data: {
        organizationId: org.id,
        intentId: canceledPi.id,
        connectionId: conn.id,
        actorId: owner.id,
        requestKey: randomUUID(),
        dueAt: localMidday,
        status: "CANCELED",
      },
    });
  }

  // 1. Command Center Dashboard verification
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toBeVisible();
  await expect(page.getByText("7 of 8 stages (88%)")).toBeVisible();
  await expect(page.getByText("In progress").first()).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Today's plan" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /7 scheduled publish item\(s\) due today \(showing next 6\)/,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Content ready" }),
  ).toBeVisible();
  await expect(page.getByText(/1 failed job in the last 7 days/)).toBeVisible();
  await expect(page.getByText(/Channel reach.*unavailable/i)).toBeVisible();

  // Navigate to full Time Saved engine via Command Center CTA
  await page.getByRole("button", { name: "Open Time Saved engine" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Time saved" }),
  ).toBeVisible();
  await expect(
    page.getByText("Estimated manual minutes use versioned product benchmark"),
  ).toBeVisible();

  // Tab navigation via keyboard + Content pagination
  const autoTab = page.getByRole("tab", { name: "By automation" });
  await autoTab.focus();
  await page.keyboard.press("ArrowRight");
  const contentTab = page.getByRole("tab", { name: /By content \(11\)/ });
  await expect(contentTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("Showing 10 of 11")).toBeVisible();

  await page.getByRole("button", { name: "Next content page" }).click();
  await expect(page.getByText("Showing 1 of 11")).toBeVisible();
  await page.getByRole("button", { name: "Previous content page" }).click();
  await expect(page.getByText("Showing 10 of 11")).toBeVisible();

  // Export CSV and verify sanitized formula output
  const dlPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const downloaded = await dlPromise;
  const stream = await downloaded.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const csvText = Buffer.concat(chunks).toString("utf8");
  expect(csvText.startsWith("\uFEFF")).toBe(true);
  expect(csvText).toContain("'=SUM(A1:A2) Featured Video");
  expect(csvText).toContain("'+Growth Launch");

  // Delayed request race protection on window switch: verify 7d does not overwrite 90d
  await page.getByRole("tab", { name: "By automation" }).click();
  let releaseDelayed: (() => void) | null = null;
  await page.route(
    `**/api/workspaces/${org.id}/time-saved?*`,
    async (route) => {
      const url = route.request().url();
      if (url.includes("days=7")) {
        await new Promise<void>((resolve) => {
          releaseDelayed = resolve;
        });
      }
      await route.continue().catch(() => {});
    },
  );

  const rangeSelect = page.getByLabel("Date range");
  const abortedOrLate = page
    .waitForEvent("requestfailed", (req) =>
      req.url().includes(`/api/workspaces/${org.id}/time-saved?days=7`),
    )
    .catch(() => null);
  const latestResponse = page.waitForResponse(
    (res) =>
      res.url().includes(`/api/workspaces/${org.id}/time-saved?days=90`) &&
      res.status() === 200,
  );
  await rangeSelect.selectOption("7");
  await rangeSelect.selectOption("90");
  await latestResponse;
  await expect(page.getByText("90d UTC")).toBeVisible();
  if (releaseDelayed) (releaseDelayed as () => void)();
  await abortedOrLate;
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await expect(page.getByText("90d UTC")).toBeVisible();

  //Contrast & 320px mobile reflow & dark mode & forced-colors checks
  const contrastCheck = async () =>
    page.evaluate(() => {
      const parse = (v: string) => {
        const m = v.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
        return m ? [+m[1], +m[2], +m[3], m[0].includes("rgba") ? 1 : 1] : null;
      };
      const lum = ([r, g, b]: number[]) => {
        const f = (x: number) => {
          x /= 255;
          return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const cr = (a: number[], b: number[]) => {
        const l1 = lum(a);
        const l2 = lum(b);
        return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(
          2,
        );
      };
      const getBg = (el: Element | null): number[] => {
        let cur: Element | null = el;
        while (cur) {
          const bg = getComputedStyle(cur).backgroundColor;
          if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
            const p = parse(bg);
            if (p) return p.slice(0, 3);
          }
          cur = cur.parentElement;
        }
        return [255, 255, 255];
      };
      const issues: string[] = [];
      const main = document.querySelector("#main") ?? document.body;
      for (const el of Array.from(
        main.querySelectorAll("h1, h2, strong, [role='tab'], .muted, button"),
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parse(getComputedStyle(el).color);
        if (!fg) continue;
        const bg = getBg(el);
        const ratio = cr(fg.slice(0, 3), bg);
        if (ratio < 4.5) {
          issues.push(`${el.textContent?.trim()?.slice(0, 30)}: ${ratio}`);
        }
      }
      return issues;
    });

  expect(await contrastCheck()).toEqual([]);

  await page.setViewportSize({ width: 320, height: 700 });
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(mobileOverflow).toBe(false);

  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await contrastCheck()).toEqual([]);

  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.getByRole("tab", { name: /By content/ })).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // CLIENT role must NOT see Time saved nav button or sensitive failed job alert
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, org.id, "CLIENT");
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Workspace onboarding journey" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("button", { name: "Time saved" }),
  ).toHaveCount(0);
  await expect(page.getByText(/1 failed job in the last 7 days/)).toHaveCount(
    0,
  );
  await expect(
    page.getByText(/available to workspace staff roles only/i),
  ).toBeVisible();
});

async function openReport(page: Page, name: "Activity" | "Time saved") {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: "Report access", timezone: "UTC" },
  });
  orgs.push(org.id);
  await signInAs(page, org.id, "OWNER");
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
  return org.id;
}

for (const [format, status] of [
  ["CSV", 401],
  ["JSON", 403],
] as const) {
  test(`Report access: ${format} denial clears Time saved and retry only reads the report`, async ({
    page,
  }) => {
    const id = await openReport(page, "Time saved");
    const button = page.getByRole("button", {
      name: "Export " + format,
      exact: true,
    });
    await expect(button).toBeEnabled();
    const search = page.getByLabel("Filter content or campaign");
    await search.fill("private draft");
    let calls = 0;
    const files: string[] = [];
    page.on("download", (d) => files.push(d.suggestedFilename()));
    await page.route(
      `**/workspaces/${id}/time-saved/export?*`,
      async (route) => {
        calls++;
        await route.fulfill({
          status,
          json: { error: { message: "private provider error" } },
        });
      },
    );
    await button.click();
    await expect(
      page.getByRole("button", { name: "Retry report" }),
    ).toBeVisible();
    await expect(search).toHaveCount(0);
    await expect(button).toHaveCount(0);
    await expect(page.getByText("private provider error")).toHaveCount(0);
    await page.getByRole("button", { name: "Retry report" }).click();
    await expect(button).toBeEnabled();
    await expect(search).toHaveValue("");
    expect(calls).toBe(1);
    expect(files).toEqual([]);
    await button.click();
    await expect(
      page.getByRole("button", { name: "Retry report" }),
    ).toBeVisible();
    expect(calls).toBe(2);
  });
}

test("Report access: abandoned Time saved CSV cannot download after export scope change", async ({
  page,
}) => {
  const id = await openReport(page, "Time saved");
  const button = page.getByRole("button", { name: "Export CSV" });
  await expect(button).toBeEnabled();
  const files: string[] = [];
  page.on("download", (d) => files.push(d.suggestedFilename()));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const routePattern = `**/workspaces/${id}/time-saved/export?*`;
  const seen = page.waitForRequest(routePattern);
  await page.route(routePattern, async (route) => {
    if (new URL(route.request().url()).searchParams.get("scope") === "all") {
      await gate;
      await route.fulfill({ status: 200, body: "private report" });
    } else
      await route.fulfill({
        status: 503,
        json: { error: { message: "private error" } },
      });
  });
  await button.click();
  await seen;
  await page.getByLabel("Export scope").selectOption("campaign");
  await expect(button).toBeEnabled();
  release();
  await button.click();
  await expect(
    page.getByText("Could not export time saved report. Please retry."),
  ).toBeVisible();
  await expect(button).toBeEnabled();
  expect(files).toEqual([]);
});

test("Report access: Activity exports only fresh rows and a workspace 404 removes cached history", async ({
  page,
}) => {
  const id = await openReport(page, "Activity");
  const button = page.getByRole("button", { name: "Export", exact: true });
  await expect(button).toBeEnabled();
  const fresh = [
    {
      id: randomUUID(),
      organizationId: id,
      action: "fixture.fresh",
      createdAt: new Date().toISOString(),
    },
  ];
  let calls = 0;
  await page.route(`**/workspaces/${id}/activity`, async (route) => {
    calls++;
    if (calls === 1 || calls === 4) await route.fulfill({ json: fresh });
    else
      await route.fulfill({
        status: calls === 2 ? 503 : 404,
        json: { error: { message: "private error" } },
      });
  });
  const files: string[] = [];
  page.on("download", (d) => files.push(d.suggestedFilename()));
  const downloaded = page.waitForEvent("download");
  await button.click();
  const file = await downloaded;
  const { readFile } = await import("node:fs/promises");
  expect(JSON.parse(await readFile(await file.path(), "utf8"))).toEqual(fresh);
  await button.click();
  await expect(
    page.getByText("Could not refresh activity. Please try again."),
  ).toBeVisible();
  await expect(page.getByText("Fixture fresh")).toBeVisible();
  await button.click();
  await expect(page.getByText(/Activity is no longer available/)).toBeVisible();
  await expect(page.getByText("Fixture fresh")).toHaveCount(0);
  await expect(button).toBeDisabled();
  await page.getByRole("button", { name: "Retry activity" }).click();
  await expect(page.getByText("Fixture fresh")).toBeVisible();
  expect(calls).toBe(4);
  expect(files).toEqual(["workspace-activity.json"]);
});

test("Time saved export rejects unexpected media types and other workspaces before download", async ({
  page,
}) => {
  const id = await openReport(page, "Time saved");
  const files: string[] = [];
  page.on("download", (d) => files.push(d.suggestedFilename()));
  const pattern = `**/workspaces/${id}/time-saved/export?*`;
  for (const format of ["CSV", "JSON"]) {
    const button = page.getByRole("button", { name: "Export " + format });
    await expect(button).toBeEnabled();
    for (const wrongType of [true, false]) {
      await page.route(
        pattern,
        async (route) => {
          const response = await route.fetch();
          const body = await response.text();
          expect(body).toContain(id);
          const mime = format === "CSV" ? "text/csv" : "application/json";
          await route.fulfill({
            status: 200,
            contentType: wrongType ? mime + "-extra" : mime,
            body: wrongType ? body : body.replaceAll(id, "wrong-workspace"),
          });
        },
        { times: 1 },
      );
      await button.click();
      await expect(button).toBeEnabled();
      await expect(
        page.getByText("Could not export time saved report. Please retry."),
      ).toBeVisible();
      expect(files).toHaveLength(format === "CSV" ? 0 : 1);
    }
    const download = page.waitForEvent("download");
    await button.click();
    expect((await download).suggestedFilename()).toMatch(
      new RegExp("\\." + format.toLowerCase() + "$"),
    );
  }
});

test("Workspace activity blocks mixed tenants and exports only public summary fields", async ({
  page,
}) => {
  const id = await openReport(page, "Activity");
  const button = page.getByRole("button", { name: "Export", exact: true });
  await expect(button).toBeEnabled();
  const row = {
    organizationId: id,
    id: randomUUID(),
    action: "fixture.safe",
    createdAt: new Date().toISOString(),
    detail: { revision: 3 },
  };
  const files: string[] = [];
  page.on("download", (file) => files.push(file.suggestedFilename()));
  let reads = 0;
  await page.route("**/workspaces/" + id + "/activity", (route) =>
    route.fulfill({
      json:
        ++reads === 1
          ? [
              row,
              {
                ...row,
                id: randomUUID(),
                organizationId: randomUUID(),
                action: "fixture.foreign",
              },
            ]
          : [
              {
                ...row,
                actorId: "internal",
                detail: { revision: 3, prompt: "private" },
              },
            ],
    }),
  );
  await button.click();
  await expect(
    page.getByText("Could not refresh activity. Please try again."),
  ).toBeVisible();
  await expect(page.getByText("Fixture foreign")).toHaveCount(0);
  expect(files).toEqual([]);
  await page.getByRole("button", { name: "Retry activity" }).click();
  await expect(page.getByText("Fixture safe")).toBeVisible();
  expect(files).toEqual([]);
  const downloaded = page.waitForEvent("download");
  await button.click();
  const { readFile } = await import("node:fs/promises");
  expect(
    JSON.parse(await readFile(await (await downloaded).path(), "utf8")),
  ).toEqual([row]);
  expect(reads).toBe(3);
});
