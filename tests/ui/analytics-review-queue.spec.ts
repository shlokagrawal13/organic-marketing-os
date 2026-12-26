import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";
import {
  ANALYTICS_REVIEW_QUEUE_DEFINITION,
  type ReviewQueueResponse,
} from "../../packages/core/analytics-review-queue";

function makeQueuePage(opts: {
  orgId: string;
  asOfUtc: string;
  startDate: string | null;
  endDate: string | null;
  bucket: "ALL" | "OVERDUE_PLAN" | "DUE_TODAY" | "LATER_PLAN" | "UNSCHEDULED";
  items: ReviewQueueResponse["items"];
  counts: ReviewQueueResponse["counts"];
  nextCursor: string | null;
  take?: number;
}): ReviewQueueResponse {
  const asOfDate = new Date(opts.asOfUtc);
  const utcDay = asOfDate.toISOString().slice(0, 10);
  const dayStart = new Date(`${utcDay}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const windowSource =
    opts.startDate && opts.endDate
      ? "EXPLICIT_BOUNDED"
      : opts.startDate
        ? "START_ONLY"
        : opts.endDate
          ? "END_ONLY"
          : "ALL_TIME";
  const selectedBucketTotal =
    opts.bucket === "ALL"
      ? opts.counts.all
      : opts.bucket === "OVERDUE_PLAN"
        ? opts.counts.overduePlan
        : opts.bucket === "DUE_TODAY"
          ? opts.counts.dueToday
          : opts.bucket === "LATER_PLAN"
            ? opts.counts.laterPlan
            : opts.counts.unscheduled;
  return {
    organizationId: opts.orgId,
    readOnly: true,
    externalAnalyticsAvailable: false,
    definition: ANALYTICS_REVIEW_QUEUE_DEFINITION,
    asOfUtc: opts.asOfUtc,
    asOfUtcDay: utcDay,
    dayStartUtc: dayStart.toISOString(),
    dayEndExclusiveUtc: dayEnd.toISOString(),
    filters: {
      startDate: opts.startDate,
      endDate: opts.endDate,
      windowSource,
      campaignId: null,
      campaignName: null,
      bucket: opts.bucket,
    },
    counts: opts.counts,
    dataQuality: {
      foreignOrMissingCampaignExcluded: 0,
      maxTake: 100,
    },
    reconciliation: {
      bucketSumsMatchAll: true,
      selectedTotalMatchesBucket: true,
    },
    selectedBucketTotal,
    take: opts.take ?? 25,
    nextCursor: opts.nextCursor,
    items: opts.items,
  };
}

test("Review Queue: collapsible with zero requests until opened, real E2E bucket counts, dirty-date notice, 503 retry outside alert, and 320px/200%-zoom/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Review Queue QA",
          email: `rq-ui-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Review Queue Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const longTitle = "RQ_हिंदी_日本語_" + "X".repeat(40) + "_END";
  const created = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: longTitle,
        platform: "YouTube",
        format: "Text",
        hook: "PRIVATE_HOOK_RQ_UI opening hook for review checks.",
        body: "PRIVATE_BODY_RQ_UI detailed script body explaining the topic clearly for internal workspace review and quality checks.",
        cta: "PRIVATE_CTA_RQ_UI subscribe for more.",
        scenes: [],
      },
    })
  ).json();
  expect(created.id).toBeTruthy();

  // Move item into REVIEW status via real API
  const revRes = await page.request.post(
    `${root}/content/${created.id}/review`,
    { headers, data: { revision: created.revision ?? 1 } },
  );
  expect(revRes.status()).toBe(201);

  let queueCalls = 0;
  await page.route("**/analytics/review-queue*", async (route) => {
    queueCalls += 1;
    await route.continue();
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const toggleBtn = page.getByRole("button", {
    name: /Review queue & planning risk/i,
  });
  await expect(toggleBtn).toBeVisible();
  await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
  // Zero network requests while collapsed!
  await page.waitForTimeout(200);
  expect(queueCalls).toBe(0);

  await toggleBtn.click();
  await expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
  const panel = page.getByRole("region", {
    name: /Review queue & planning risk/i,
  });
  await expect(panel).toContainText(longTitle);
  await expect(panel).toContainText("No planned date");
  await expect(panel).toContainText("ContentItem.createdAt");
  await expect(panel).not.toContainText("PRIVATE_HOOK_RQ_UI");
  await expect(panel).not.toContainText("PRIVATE_BODY_RQ_UI");
  await expect(panel).not.toContainText("PRIVATE_CTA_RQ_UI");
  expect(queueCalls).toBe(1);

  // Bucket filtering: selecting Past planned date shows empty bucket distinct from empty queue
  await panel.getByRole("button", { name: /Past planned date/i }).click();
  await expect(panel).toContainText(
    "No review items match the selected planning bucket.",
  );
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(panel).toContainText(longTitle);

  // Dirty date draft notice does not relabel applied data
  await page.getByLabel("Start date", { exact: true }).fill("2026-12-01");
  await expect(panel).toContainText("unapplied");
  await page.getByLabel("Start date", { exact: true }).fill("");
  await expect(panel).not.toContainText("unapplied");

  // Temporary 503 offers retry outside role="alert"
  await page.unroute("**/analytics/review-queue*");
  let failOnce = true;
  await page.route("**/analytics/review-queue*", async (route) => {
    if (failOnce) {
      failOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "PRIVATE_503" } }),
      });
      return;
    }
    await route.continue();
  });
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel).not.toContainText("PRIVATE_503");
  await expect(
    panel.getByRole("alert").getByRole("button", { name: /Retry/i }),
  ).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry review queue" }).click();
  await expect(panel).toContainText(longTitle);

  // Dark theme toggle, forced-colors, reduced motion, 320px narrow reflow, and 200% zoom (640px CSS width)
  const themeBtn = page.getByRole("button", { name: /dark mode|light mode/i });
  if ((await themeBtn.count()) > 0) {
    await themeBtn.first().click();
    await expect(panel).toBeVisible();
    await themeBtn.first().click();
  }
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 640, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("Review Queue: pagination keeps prior rows on load-more 503, distinguishes stale 400 cursor & UTC rollover from 403 revocation, cancels late responses on collapse, and rejects malformed rows", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "RQ Edge QA",
          email: `rq-edge-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "RQ Edge Org", timezone: "UTC" },
    })
  ).json();

  const ids = Array.from({ length: 27 }, () => randomUUID()).sort();
  const baseAsOf = "2026-12-26T10:00:00.000Z";
  const page1Items = ids.slice(0, 25).map((id, i) => ({
    id,
    title: `Queue Row ${i + 1}`,
    revision: 1,
    platform: "YouTube",
    plannedAt: "2026-12-25T10:00:00.000Z",
    createdAt: "2026-12-20T10:00:00.000Z",
    bucket: "OVERDUE_PLAN" as const,
  }));
  const page2Items = ids.slice(25, 27).map((id, i) => ({
    id,
    title: `Queue Row ${i + 26}`,
    revision: 1,
    platform: "LinkedIn",
    plannedAt: "2026-12-25T10:00:00.000Z",
    createdAt: "2026-12-20T10:00:00.000Z",
    bucket: "OVERDUE_PLAN" as const,
  }));
  const counts = {
    all: 27,
    overduePlan: 27,
    dueToday: 0,
    laterPlan: 0,
    unscheduled: 0,
  };

  let mode:
    | "normal"
    | "more503"
    | "more400"
    | "rollover"
    | "malformed"
    | "holdCollapse"
    | "deny403" = "normal";
  let releaseHold!: () => void;
  let held = false;

  await page.route("**/analytics/review-queue*", async (route) => {
    const url = new URL(route.request().url());
    const startDate = url.searchParams.get("startDate");
    const endDate = url.searchParams.get("endDate");
    const cursor = url.searchParams.get("cursor");

    if (mode === "deny403") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      });
      return;
    }
    if (mode === "malformed") {
      const bad = makeQueuePage({
        orgId: org.id,
        asOfUtc: baseAsOf,
        startDate,
        endDate,
        bucket: "ALL",
        items: page1Items,
        counts: { ...counts, all: 99 },
        nextCursor: null,
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(bad),
      });
      return;
    }
    if (mode === "holdCollapse") {
      held = true;
      await new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
      const late = makeQueuePage({
        orgId: org.id,
        asOfUtc: baseAsOf,
        startDate,
        endDate,
        bucket: "ALL",
        items: [{ ...page1Items[0], title: "STALE_COLLAPSED_SENTINEL" }],
        counts: {
          all: 1,
          overduePlan: 1,
          dueToday: 0,
          laterPlan: 0,
          unscheduled: 0,
        },
        nextCursor: null,
      });
      await route
        .fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(late),
        })
        .catch(() => {});
      return;
    }
    if (cursor) {
      if (mode === "more503") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Temporary outage" } }),
        });
        return;
      }
      if (mode === "more400") {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Cursor expired" } }),
        });
        return;
      }
      if (mode === "rollover") {
        const nextDayItems = page2Items.map((row) => ({
          ...row,
          bucket: "OVERDUE_PLAN" as const,
        }));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            makeQueuePage({
              orgId: org.id,
              asOfUtc: "2026-12-27T00:05:00.000Z",
              startDate,
              endDate,
              bucket: "ALL",
              items: nextDayItems,
              counts,
              nextCursor: null,
            }),
          ),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeQueuePage({
            orgId: org.id,
            asOfUtc: baseAsOf,
            startDate,
            endDate,
            bucket: "ALL",
            items: page2Items,
            counts,
            nextCursor: null,
          }),
        ),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        makeQueuePage({
          orgId: org.id,
          asOfUtc: baseAsOf,
          startDate,
          endDate,
          bucket: "ALL",
          items: page1Items,
          counts,
          nextCursor: "cursor-page-2",
        }),
      ),
    });
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const toggleBtn = page.getByRole("button", {
    name: /Review queue & planning risk/i,
  });
  await toggleBtn.click();
  const panel = page.getByRole("region", {
    name: /Review queue & planning risk/i,
  });
  await expect(panel.locator("table tbody tr")).toHaveCount(25);
  await expect(panel).toContainText("Showing 25 loaded of 27 matching items");

  // 1. Temporary 503 on Load more keeps all 25 prior valid rows!
  mode = "more503";
  await panel.getByRole("button", { name: "Load more", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "Previously loaded rows were kept",
  );
  await expect(panel.locator("table tbody tr")).toHaveCount(25);
  await expect(
    panel.getByRole("alert").getByRole("button", { name: /Retry/i }),
  ).toHaveCount(0);

  // 2. Retry load more succeeds and appends remaining 2 rows (27 total)
  mode = "normal";
  await panel
    .getByRole("button", { name: "Retry load more", exact: true })
    .click();
  await expect(panel.locator("table tbody tr")).toHaveCount(27);

  // 3. Stale cursor (400) offers Restart from first page without revoking access
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel.locator("table tbody tr")).toHaveCount(25);
  mode = "more400";
  await panel.getByRole("button", { name: "Load more", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "Restart from the first",
  );
  await expect(
    panel.getByRole("button", { name: "Restart from first page" }),
  ).toBeVisible();
  await expect(panel.locator("table tbody tr")).toHaveCount(25);

  // 4. UTC day rollover during Load more refuses mixing days!
  mode = "normal";
  await panel.getByRole("button", { name: "Restart from first page" }).click();
  await expect(panel.locator("table tbody tr")).toHaveCount(25);
  mode = "rollover";
  await panel.getByRole("button", { name: "Load more", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("UTC day changed");
  await expect(panel.locator("table tbody tr")).toHaveCount(25);

  // 5. Malformed response rejected cleanly
  mode = "malformed";
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "could not be validated",
  );
  await expect(panel.locator("table tbody tr")).toHaveCount(0);

  // 6. Collapse cancels in-flight late response
  await toggleBtn.click();
  mode = "holdCollapse";
  await toggleBtn.click();
  await expect.poll(() => held).toBe(true);
  await toggleBtn.click(); // collapse before response returns
  releaseHold();
  await page.waitForTimeout(200);
  mode = "normal";
  await toggleBtn.click();
  await expect(panel).not.toContainText("STALE_COLLAPSED_SENTINEL");
  await expect(panel.locator("table tbody tr")).toHaveCount(25);

  // 7. 403 revokes protected data cleanly without retry loop
  mode = "deny403";
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByText(/restricted to Owner, Admin, Editor, Creator, and Analyst/i),
  ).toBeVisible();
  await expect(panel).toHaveCount(0);
});
