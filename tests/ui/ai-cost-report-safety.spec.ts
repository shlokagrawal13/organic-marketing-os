import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import {
  AI_COST_CSV_HEADERS,
  aiCostBaselineExportQuerySchema,
  aiCostBaselineQuerySchema,
  buildAiCostBaselineReport,
  serializeAiCostBaselineCsv,
} from "../../packages/core/ai-cost-baseline";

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
  if (orgs.length > 0) {
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: orgs } } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.aIUsage.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.aIJob.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.renderJob.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function installBlobSpy(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __blobCount: number;
      __dlCount: number;
      __origCreateObjectURL?: typeof URL.createObjectURL;
      __origClick?: typeof HTMLAnchorElement.prototype.click;
    };
    w.__blobCount = 0;
    w.__dlCount = 0;
    if (!w.__origCreateObjectURL) {
      w.__origCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = ((obj: Blob | MediaSource) => {
        w.__blobCount += 1;
        return w.__origCreateObjectURL!(obj);
      }) as typeof URL.createObjectURL;
    }
    if (!w.__origClick) {
      w.__origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function (...args) {
        if (this.hasAttribute("download")) {
          w.__dlCount += 1;
          return;
        }
        return w.__origClick!.apply(this, args);
      };
    }
  });
}

async function getSpyCounts(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __blobCount: number; __dlCount: number };
    return { blobs: w.__blobCount, downloads: w.__dlCount };
  });
}

async function resetSpyCounts(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __blobCount: number; __dlCount: number };
    w.__blobCount = 0;
    w.__dlCount = 0;
  });
}

async function openCreditsAs(
  page: Page,
  orgId: string,
  role: Parameters<typeof actor>[1] = "OWNER",
  extraOrgId?: string,
) {
  await resetFixtureRateBudget();
  const user = await actor(orgId, role);
  users.push(user.id);
  if (extraOrgId) {
    await db.membership.create({
      data: { userId: user.id, organizationId: extraOrgId, role: "OWNER" },
    });
  }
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
  if (extraOrgId) {
    await page.getByLabel("Active workspace").selectOption(orgId);
  }
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "AI cost baseline & unit economics",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  return { user, panel };
}

function makeSyntheticReport(
  orgId: string,
  orgName: string,
  opts: {
    startDate?: string;
    endDate?: string;
    take?: number;
    skip?: number;
    itemCount?: number;
    unpriced?: boolean;
    longNames?: boolean;
  } = {},
) {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const count = opts.itemCount ?? 1;
  const longToken = "VeryLongUnbrokenSegment".repeat(4);
  const renders = Array.from({ length: count }, (_, i) => ({
    id: `r-${i}`,
    contentId: `c-${i}`,
    contentTitle: opts.longNames
      ? `LongTitle_${longToken}_${i}`
      : `Synthetic Video ${i}, "Q", Line1\nLine2 हिंदी 🚀`,
    platform: "YouTube",
    format: "Video",
    status: "SUCCEEDED",
    durationSec: 25,
    totalScenes: 1,
    inputAssetIds: [`a-${i}`],
    hasExtraMargins: false,
    createdAt: now,
    completedAt: now,
  }));
  const mediaGenerations = Array.from({ length: count }, (_, i) => ({
    id: `m-${i}`,
    state: "SUCCEEDED",
    kind: "image" as const,
    provider: opts.longNames ? `provider_${longToken}` : "openai",
    model: opts.longNames ? `model_${longToken}` : "gpt-image-1",
    targetContentId: `c-${i}`,
    assetId: `a-${i}`,
    quotedCostUsd: 0.1,
    quotedCredits: 1,
    actualCostUsd: opts.unpriced ? null : 0.1,
    createdAt: now,
  }));
  return buildAiCostBaselineReport({
    organizationId: orgId,
    organizationName: orgName,
    aiUsages: [
      {
        id: "u-1",
        jobId: "j-1",
        task: "strategy",
        jobStatus: "SUCCEEDED",
        provider: opts.longNames ? `provider_${longToken}` : "openai",
        model: opts.longNames ? `gpt_${longToken}` : "gpt-4.1",
        qualityTier: "standard",
        inputTokens: 100,
        outputTokens: 50,
        estimatedCostUsd: opts.unpriced ? null : 0.01,
        latencyMs: 120,
        success: true,
        fallback: false,
        unknownOutcome: false,
        createdAt: now,
      },
    ],
    mediaGenerations,
    renders,
    creditReservations: [],
    query:
      (opts.take ?? 10) > 50
        ? aiCostBaselineExportQuerySchema.parse({
            format: "json",
            startDate: opts.startDate,
            endDate: opts.endDate,
            skip: opts.skip ?? 0,
            take: opts.take ?? 100,
          })
        : aiCostBaselineQuerySchema.parse({
            startDate: opts.startDate,
            endDate: opts.endDate,
            skip: opts.skip ?? 0,
            take: opts.take ?? 10,
          }),
    inrPerUsdRaw: "85",
    now,
  });
}

test("Batch A & D: handles 401/403/404 access loss with heading focus, redacts raw server errors, keeps Retry outside role=alert, covers restored access, and fits 320px with long values", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const org = await db.organization.create({
    data: { name: `CostSafety ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);

  let mode:
    | "normal"
    | "unpriced"
    | "long"
    | "err-503"
    | "deny-401"
    | "deny-403"
    | "deny-404" = "normal";

  await page.route(
    `**/workspaces/${org.id}/ai-cost-baseline/overview*`,
    (route) => {
      if (mode === "deny-401") {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Please sign in." } }),
        });
      }
      if (mode === "deny-403") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Forbidden." } }),
        });
      }
      if (mode === "deny-404") {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Workspace not found." },
          }),
        });
      }
      if (mode === "err-503") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              message: "Bearer sk-raw-secret-1234567 PrismaClient failed",
            },
          }),
        });
      }
      const report = makeSyntheticReport(org.id, org.name, {
        unpriced: mode === "unpriced",
        longNames: mode === "long",
        itemCount: mode === "long" ? 1 : 2,
      });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(report),
      });
    },
  );

  const { panel } = await openCreditsAs(page, org.id, "ADMIN");
  const heading = panel.getByRole("heading", {
    name: "AI cost baseline & unit economics",
    exact: true,
  });
  await expect(panel.getByText("$0.0100", { exact: true })).toBeVisible();
  await expect(panel).toHaveAttribute("aria-busy", "false");

  // 1. Transient 503 redacts raw secret error and keeps Retry OUTSIDE role="alert" (keyboard Enter recovery).
  mode = "err-503";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  const errAlert = panel.getByRole("alert");
  await expect(errAlert).toContainText(/Could not load AI cost baseline/i);
  await expect(errAlert).not.toContainText("sk-raw-secret");
  await expect(errAlert).not.toContainText("PrismaClient");
  expect(await errAlert.getByRole("button").count()).toBe(0);
  await expect(panel.getByText("$0.0100")).toHaveCount(0);

  mode = "unpriced";
  const retryBtn = panel.getByRole("button", { name: "Retry" });
  await retryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Unknown (unpriced)").first()).toBeVisible();
  await expect(
    panel.locator("article", { hasText: "Text AI estimated spend" }),
  ).toContainText("Unknown (unpriced)");
  await expect(
    panel.locator("article", { hasText: "Media billed actual spend" }),
  ).toContainText("Unknown (unpriced)");
  await expect(panel.locator("strong", { hasText: "$0.0000" })).toHaveCount(0);

  // 2. Access loss 401, 403, and workspace 404 clear protected values, disable exports, and focus heading.
  for (const [m, expected] of [
    ["deny-401", /Session expired/i],
    ["deny-403", /OWNER, ADMIN, and ANALYST/],
    ["deny-404", /no longer available/i],
  ] as const) {
    mode = m;
    await panel.getByRole("button", { name: "Refresh baseline" }).click();
    await expect(panel.getByRole("alert")).toContainText(expected);
    await expect(heading).toBeFocused();
    await expect(panel.getByText("Unknown (unpriced)")).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "Export baseline CSV" }),
    ).toBeDisabled();
    await expect(
      panel.getByRole("button", { name: "Export baseline JSON" }),
    ).toBeDisabled();
  }

  // 3. Restored access with ultra-long unbroken values fits cleanly at 320px in light & dark mode.
  mode = "long";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(panel.getByText(/LongTitle_/)).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 320, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `Overflow at 320px in ${scheme}`).toBeLessThanOrEqual(1);
  }
});

test("Batch A, B & C: validates overview/JSON/CSV strictly, blocks Blobs on failures, prevents duplicate downloads synchronously, and aborts stale/denied delayed exports", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const orgA = await db.organization.create({
    data: { name: `CostExportA ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `CostExportB ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  let overviewMode: "valid-12" | "wrong-org" | "coerced-zero" | "private-key" =
    "valid-12";
  await page.route(
    `**/workspaces/${orgA.id}/ai-cost-baseline/overview*`,
    (route) => {
      if (overviewMode === "wrong-org") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            makeSyntheticReport(orgB.id, orgB.name, { itemCount: 1 }),
          ),
        });
      }
      if (overviewMode === "coerced-zero") {
        const rep = makeSyntheticReport(orgA.id, orgA.name, { unpriced: true });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...rep,
            summary: {
              ...rep.summary,
              textAi: { ...rep.summary.textAi, estimatedCostUsd: 0 },
            },
          }),
        });
      }
      if (overviewMode === "private-key") {
        const rep = makeSyntheticReport(orgA.id, orgA.name, { itemCount: 1 });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...rep, prompt: "leaked-prompt" }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeSyntheticReport(orgA.id, orgA.name, {
            itemCount: 12,
            take: 10,
            skip: 0,
          }),
        ),
      });
    },
  );

  const { panel } = await openCreditsAs(page, orgA.id, "OWNER", orgB.id);
  await installBlobSpy(page);
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();

  // B: Invalid overview payloads are rejected (wrong org, coerced zero for UNKNOWN, private field).
  for (const badOverview of [
    "wrong-org",
    "coerced-zero",
    "private-key",
  ] as const) {
    overviewMode = badOverview;
    await panel.getByRole("button", { name: "Refresh baseline" }).click();
    await expect(panel.getByRole("alert")).toContainText(/Invalid AI cost/i);
    await expect(panel.getByText("Showing 1–10 of 12")).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: "Export baseline CSV" }),
    ).toBeDisabled();
  }

  overviewMode = "valid-12";
  await panel.getByRole("button", { name: "Refresh baseline" }).click();
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();

  // B & C: Invalid JSON & CSV exports create ZERO Blobs.
  let exportCalls = 0;
  let exportMode:
    | "csv-html"
    | "csv-mime-prefix"
    | "csv-private-col"
    | "csv-bad-quote"
    | "csv-uneven"
    | "csv-valid"
    | "json-wrong-mime"
    | "json-private"
    | "json-valid-12"
    | "deny-404" = "csv-html";

  await page.route(
    `**/workspaces/${orgA.id}/ai-cost-baseline/export*`,
    (route) => {
      exportCalls += 1;
      if (exportMode === "deny-404") {
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Workspace not found." } }),
        });
      }
      if (exportMode === "csv-html") {
        return route.fulfill({
          status: 200,
          contentType: "text/csv; charset=utf-8",
          body: "<!doctype html><html>login</html>",
        });
      }
      if (exportMode === "csv-mime-prefix") {
        const csv = serializeAiCostBaselineCsv(
          makeSyntheticReport(orgA.id, orgA.name, { take: 100, itemCount: 12 }),
        );
        return route.fulfill({
          status: 200,
          contentType: "text/csv+html; charset=utf-8",
          body: csv,
        });
      }
      if (exportMode === "csv-private-col") {
        return route.fulfill({
          status: 200,
          contentType: "text/csv; charset=utf-8",
          body: `${AI_COST_CSV_HEADERS.join(",")},prompt\r\nmetadata,${orgA.id},"Org",1 USD = 85 INR,1,0,s,0,0,0,n,secret\r\n`,
        });
      }
      if (exportMode === "csv-bad-quote") {
        return route.fulfill({
          status: 200,
          contentType: "text/csv; charset=utf-8",
          body: `${AI_COST_CSV_HEADERS.join(",")}\r\nmetadata,${orgA.id},"unclosed\r\n`,
        });
      }
      if (exportMode === "csv-uneven") {
        return route.fulfill({
          status: 200,
          contentType: "text/csv; charset=utf-8",
          body: `${AI_COST_CSV_HEADERS.join(",")}\r\nmetadata,${orgA.id},"Org",1 USD = 85 INR,1,0,s,0,0,0,n,extra\r\n`,
        });
      }
      if (exportMode === "csv-valid") {
        const csv = serializeAiCostBaselineCsv(
          makeSyntheticReport(orgA.id, orgA.name, { take: 100, itemCount: 12 }),
        );
        return route.fulfill({
          status: 200,
          contentType: "text/csv; charset=utf-8",
          body: csv,
        });
      }
      if (exportMode === "json-wrong-mime") {
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: JSON.stringify(
            makeSyntheticReport(orgA.id, orgA.name, {
              take: 100,
              itemCount: 12,
            }),
          ),
        });
      }
      if (exportMode === "json-private") {
        return route.fulfill({
          status: 200,
          contentType: "application/json; charset=utf-8",
          body: JSON.stringify({
            ...makeSyntheticReport(orgA.id, orgA.name, {
              take: 100,
              itemCount: 12,
            }),
            accessToken: "tok",
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify(
          makeSyntheticReport(orgA.id, orgA.name, { take: 100, itemCount: 12 }),
        ),
      });
    },
  );

  for (const badCsv of [
    "csv-html",
    "csv-mime-prefix",
    "csv-private-col",
    "csv-bad-quote",
    "csv-uneven",
  ] as const) {
    exportMode = badCsv;
    await panel.getByRole("button", { name: "Export baseline CSV" }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    expect(await getSpyCounts(page), `No Blob for ${badCsv}`).toEqual({
      blobs: 0,
      downloads: 0,
    });
  }

  for (const badJson of ["json-wrong-mime", "json-private"] as const) {
    exportMode = badJson;
    await panel.getByRole("button", { name: "Export baseline JSON" }).click();
    await expect(panel.getByRole("alert")).toBeVisible();
    expect(await getSpyCounts(page), `No Blob for ${badJson}`).toEqual({
      blobs: 0,
      downloads: 0,
    });
  }

  // Valid CSV with quoted commas/newlines/Unicode & valid JSON with 12 items (exceeding overview page of 10!)
  exportMode = "csv-valid";
  await panel.getByRole("button", { name: "Export baseline CSV" }).click();
  await expect(
    panel.getByRole("status").filter({ hasText: /Downloaded CSV/i }),
  ).toBeVisible();
  expect(await getSpyCounts(page)).toEqual({ blobs: 1, downloads: 1 });

  await resetSpyCounts(page);
  exportMode = "json-valid-12";
  await panel.getByRole("button", { name: "Export baseline JSON" }).click();
  await expect(
    panel.getByRole("status").filter({ hasText: /Downloaded JSON.*12 of 12/i }),
  ).toBeVisible();
  expect(await getSpyCounts(page)).toEqual({ blobs: 1, downloads: 1 });

  // C: Synchronous duplicate-click lock & delayed export aborted by refresh/switch (ZERO Blobs).
  await resetSpyCounts(page);
  const dupGate = makeGate();
  exportCalls = 0;
  await page.unroute(`**/workspaces/${orgA.id}/ai-cost-baseline/export*`);
  await page.route(
    `**/workspaces/${orgA.id}/ai-cost-baseline/export*`,
    async (route) => {
      exportCalls += 1;
      dupGate.arrived();
      await dupGate.held;
      try {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Stale forbidden." } }),
        });
      } finally {
        dupGate.finish();
      }
    },
  );
  // Dispatch two clicks synchronously in the same tick; only 1 network request must fire.
  await panel
    .getByRole("button", { name: "Export baseline CSV" })
    .evaluate((btn) => {
      (btn as HTMLButtonElement).click();
      (btn as HTMLButtonElement).click();
    });
  await dupGate.started;
  expect(exportCalls).toBe(1);
  // Change tier filter before delayed 403 arrives -> stale 403 must NOT deny the new scope!
  await panel
    .getByLabel("Production tier filter", { exact: true })
    .selectOption("SIMPLE_20_30S");
  dupGate.release();
  await dupGate.completed;
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  expect(await getSpyCounts(page)).toEqual({ blobs: 0, downloads: 0 });

  // A: Confirmed 404 on export clears protected report, focuses heading, creates zero Blobs.
  await page.unroute(`**/workspaces/${orgA.id}/ai-cost-baseline/export*`);
  await page.route(
    `**/workspaces/${orgA.id}/ai-cost-baseline/export*`,
    (route) =>
      route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Workspace not found." } }),
      }),
  );
  await panel.getByRole("button", { name: "Export baseline JSON" }).click();
  await expect(panel.getByRole("alert")).toContainText(/no longer available/i);
  await expect(
    panel.getByRole("heading", {
      name: "AI cost baseline & unit economics",
      exact: true,
    }),
  ).toBeFocused();
  await expect(panel.getByText("Showing 1–10 of 12")).toHaveCount(0);
  expect(await getSpyCounts(page)).toEqual({ blobs: 0, downloads: 0 });
});

test("Batch D: shell hides Credits & usage for non-admin roles while API allows ANALYST and denies EDITOR/CREATOR/CLIENT", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const org = await db.organization.create({
    data: { name: `CostRoles ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const roles = ["ANALYST", "EDITOR", "CREATOR", "CLIENT"] as const;
  for (const role of roles) {
    await resetFixtureRateBudget();
    const user = await actor(org.id, role);
    users.push(user.id);
    const overviewRes = await user.call(
      `/workspaces/${org.id}/ai-cost-baseline/overview`,
    );
    const exportRes = await user.call(
      `/workspaces/${org.id}/ai-cost-baseline/export?format=json`,
    );
    if (role === "ANALYST") {
      expect(overviewRes.status).toBe(200);
      expect(exportRes.status).toBe(200);
    } else {
      expect(overviewRes.status).toBe(403);
      expect(exportRes.status).toBe(403);
    }
    await page.context().clearCookies();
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
    await expect(
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Command center" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("navigation")
        .getByRole("button", { name: "Credits & usage", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Text AI estimated spend")).toHaveCount(0);
  }
});
