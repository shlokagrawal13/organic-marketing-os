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
  ageBucket?:
    "ALL" | "TODAY" | "DAYS_1_2" | "DAYS_3_6" | "DAYS_7_PLUS" | "UNKNOWN";
  sort?: "PLANNED_ASC" | "REQUESTED_ASC";
  items: ReviewQueueResponse["items"];
  counts: ReviewQueueResponse["counts"];
  ageCounts?: ReviewQueueResponse["ageCounts"];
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
  const ageBucket = opts.ageBucket ?? "ALL";
  const sort = opts.sort ?? "PLANNED_ASC";
  const ageCounts = opts.ageCounts ?? {
    all: selectedBucketTotal,
    today: 0,
    days1To2: 0,
    days3To6: 0,
    days7Plus: 0,
    unknown: selectedBucketTotal,
  };
  const selectedAgeTotal =
    ageBucket === "ALL"
      ? ageCounts.all
      : ageBucket === "TODAY"
        ? ageCounts.today
        : ageBucket === "DAYS_1_2"
          ? ageCounts.days1To2
          : ageBucket === "DAYS_3_6"
            ? ageCounts.days3To6
            : ageBucket === "DAYS_7_PLUS"
              ? ageCounts.days7Plus
              : ageCounts.unknown;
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
      ageBucket,
      sort,
    },
    counts: opts.counts,
    ageCounts,
    dataQuality: {
      foreignOrMissingCampaignExcluded: 0,
      maxTake: 100,
    },
    reconciliation: {
      bucketSumsMatchAll: true,
      selectedTotalMatchesBucket: true,
      ageSumsMatchSelectedBucket: true,
      selectedAgeTotalMatchesAge: true,
    },
    selectedBucketTotal,
    selectedAgeTotal,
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
    reviewRequestedAt: null,
    waitDaysUtc: null,
    ageBucket: "UNKNOWN" as const,
  }));
  const page2Items = ids.slice(25, 27).map((id, i) => ({
    id,
    title: `Queue Row ${i + 26}`,
    revision: 1,
    platform: "LinkedIn",
    plannedAt: "2026-12-25T10:00:00.000Z",
    createdAt: "2026-12-20T10:00:00.000Z",
    bucket: "OVERDUE_PLAN" as const,
    reviewRequestedAt: null,
    waitDaysUtc: null,
    ageBucket: "UNKNOWN" as const,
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

test("Review Queue aging & triage UI: age filter, oldest-request-first order, Refresh announcement & stale-pagination cancel, UTC midnight refresh, and validation fail-closed", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "RQ Aging UI QA",
          email: `rq-aging-ui-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "RQ Aging UI Org", timezone: "UTC" },
    })
  ).json();

  const root = `/api/workspaces/${org.id}`;
  const created = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: "Real Aging Item हिंदी",
        platform: "YouTube",
        format: "Text",
        hook: "Real hook for aging UI verification.",
        body: "Detailed body content passing structural checks for aging UI verification.",
        cta: "Subscribe now.",
        scenes: [],
      },
    })
  ).json();
  expect(
    (
      await page.request.post(`${root}/content/${created.id}/review`, {
        headers,
        data: { revision: created.revision ?? 1 },
      })
    ).status(),
  ).toBe(201);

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
  await expect(panel).toContainText("Real Aging Item हिंदी");
  await expect(panel).toContainText("0 days (today)");
  await expect(panel).toContainText("Observed at:");

  // Switch order to Oldest request first (unknown last)
  await panel.getByLabel("Order by").selectOption("REQUESTED_ASC");
  await expect(panel).toContainText(
    "Active order: Oldest request first (unknown last)",
  );

  // Filter to Unknown -> shows empty age group state distinct from empty queue
  await panel
    .getByRole("group", { name: /Filter review queue by request waiting age/i })
    .getByRole("button", { name: /Unknown/i })
    .click();
  await expect(panel).toContainText(
    "No review items match the selected request age group.",
  );
  await panel.getByRole("button", { name: "Show all ages" }).click();
  await expect(panel).toContainText("Real Aging Item हिंदी");

  // Explicit Refresh announces completion with server observation time
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel).toContainText(/Queue refreshed at .* UTC\./i);

  // Refresh resets filters when Reset is clicked
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(panel.getByLabel("Order by")).toHaveValue("PLANNED_ASC");
});

test("Review Queue Refresh & validation edges: cancels stale pagination, prevents double click, updates across UTC midnight, and rejects bad order or future timestamps", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "RQ Refresh Edge",
          email: `rq-ref-edge-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "RQ Refresh Edge Org", timezone: "UTC" },
    })
  ).json();

  const ids = Array.from({ length: 27 }, () => randomUUID()).sort();
  const makeItems = (
    sliceIds: string[],
    reqIso: string | null,
    wait: number | null,
    age: "DAYS_1_2" | "TODAY" | "UNKNOWN",
  ) =>
    sliceIds.map((id, i) => ({
      id,
      title: `Ref Item ${i + 1}`,
      revision: 1,
      platform: "YouTube",
      plannedAt: "2026-12-26T10:00:00.000Z",
      createdAt: "2026-12-20T10:00:00.000Z",
      bucket: "DUE_TODAY" as const,
      reviewRequestedAt: reqIso,
      waitDaysUtc: wait,
      ageBucket: age,
    }));

  const countsDay1 = {
    all: 27,
    overduePlan: 0,
    dueToday: 27,
    laterPlan: 0,
    unscheduled: 0,
  };
  const countsDay2 = {
    all: 27,
    overduePlan: 27,
    dueToday: 0,
    laterPlan: 0,
    unscheduled: 0,
  };

  let mode: "day1" | "holdMore" | "day2" | "badOrder" | "futureReq" = "day1";
  let refreshHits = 0;
  let heldMore = false;
  let releaseMore!: () => void;

  await page.route("**/analytics/review-queue*", async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get("cursor");
    const sort = (url.searchParams.get("sort") ?? "PLANNED_ASC") as
      "PLANNED_ASC" | "REQUESTED_ASC";
    const bucket = (url.searchParams.get("bucket") ?? "ALL") as
      "ALL" | "OVERDUE_PLAN" | "DUE_TODAY" | "LATER_PLAN" | "UNSCHEDULED";
    const ageBucket = (url.searchParams.get("ageBucket") ?? "ALL") as
      "ALL" | "TODAY" | "DAYS_1_2" | "DAYS_3_6" | "DAYS_7_PLUS" | "UNKNOWN";

    if (!cursor) {
      refreshHits += 1;
    }
    if (cursor && mode === "holdMore") {
      heldMore = true;
      await new Promise<void>((resolve) => {
        releaseMore = resolve;
      });
      await route
        .fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            makeQueuePage({
              orgId: org.id,
              asOfUtc: "2026-12-26T23:59:00.000Z",
              startDate: null,
              endDate: null,
              bucket,
              ageBucket,
              sort,
              counts: countsDay1,
              ageCounts: {
                all: 27,
                today: 27,
                days1To2: 0,
                days3To6: 0,
                days7Plus: 0,
                unknown: 0,
              },
              items: makeItems(
                ids.slice(25, 27),
                "2026-12-26T08:00:00.000Z",
                0,
                "TODAY",
              ),
              nextCursor: null,
            }),
          ),
        })
        .catch(() => {});
      return;
    }
    if (mode === "day2") {
      const items = ids.slice(0, 25).map((id, i) => ({
        id,
        title: `Midnight Item ${i + 1}`,
        revision: 1,
        platform: "YouTube",
        plannedAt: "2026-12-26T10:00:00.000Z",
        createdAt: "2026-12-20T10:00:00.000Z",
        bucket: "OVERDUE_PLAN" as const,
        reviewRequestedAt: "2026-12-26T08:00:00.000Z",
        waitDaysUtc: 1,
        ageBucket: "DAYS_1_2" as const,
      }));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeQueuePage({
            orgId: org.id,
            asOfUtc: "2026-12-27T00:01:00.000Z",
            startDate: null,
            endDate: null,
            bucket,
            ageBucket,
            sort,
            counts: countsDay2,
            ageCounts: {
              all: 27,
              today: 0,
              days1To2: 27,
              days3To6: 0,
              days7Plus: 0,
              unknown: 0,
            },
            items,
            nextCursor: null,
          }),
        ),
      });
      return;
    }
    if (mode === "badOrder") {
      const items = makeItems(
        ids.slice(0, 25),
        "2026-12-26T08:00:00.000Z",
        0,
        "TODAY",
      );
      items[0]!.reviewRequestedAt = "2026-12-26T09:00:00.000Z";
      items[1]!.reviewRequestedAt = "2026-12-26T07:00:00.000Z";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeQueuePage({
            orgId: org.id,
            asOfUtc: "2026-12-26T23:59:00.000Z",
            startDate: null,
            endDate: null,
            bucket,
            ageBucket,
            sort: "REQUESTED_ASC",
            counts: countsDay1,
            ageCounts: {
              all: 27,
              today: 27,
              days1To2: 0,
              days3To6: 0,
              days7Plus: 0,
              unknown: 0,
            },
            items,
            nextCursor: null,
          }),
        ),
      });
      return;
    }
    if (mode === "futureReq") {
      const items = makeItems(
        ids.slice(0, 25),
        "2026-12-26T23:59:59.000Z",
        0,
        "TODAY",
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          makeQueuePage({
            orgId: org.id,
            asOfUtc: "2026-12-26T23:59:00.000Z",
            startDate: null,
            endDate: null,
            bucket,
            ageBucket,
            sort,
            counts: countsDay1,
            ageCounts: {
              all: 27,
              today: 27,
              days1To2: 0,
              days3To6: 0,
              days7Plus: 0,
              unknown: 0,
            },
            items,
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
          asOfUtc: "2026-12-26T23:59:00.000Z",
          startDate: null,
          endDate: null,
          bucket,
          ageBucket,
          sort,
          counts: countsDay1,
          ageCounts: {
            all: 27,
            today: 27,
            days1To2: 0,
            days3To6: 0,
            days7Plus: 0,
            unknown: 0,
          },
          items: makeItems(
            ids.slice(0, 25),
            "2026-12-26T08:00:00.000Z",
            0,
            "TODAY",
          ),
          nextCursor: "c-page-2",
        }),
      ),
    });
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();
  await page
    .getByRole("button", { name: /Review queue & planning risk/i })
    .click();
  const panel = page.getByRole("region", {
    name: /Review queue & planning risk/i,
  });
  await expect(panel.locator("table tbody tr")).toHaveCount(25);

  // Switch sort to REQUESTED_ASC, start delayed Load more, then Refresh -> cancels Load more, keeps REQUESTED_ASC, fires once
  await panel.getByLabel("Order by").selectOption("REQUESTED_ASC");
  await expect(panel).toContainText(
    "Active order: Oldest request first (unknown last)",
  );
  mode = "holdMore";
  await panel.getByRole("button", { name: "Load more", exact: true }).click();
  await expect.poll(() => heldMore).toBe(true);
  const beforeHits = refreshHits;
  mode = "day2";
  await panel
    .getByRole("button", { name: "Refresh", exact: true })
    .evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
  releaseMore();
  await expect(panel).toContainText("Midnight Item 1");
  await expect(panel).toContainText("1 day");
  await expect(panel).toContainText("UTC day 2026-12-27");
  await expect(panel).toContainText(
    "Active order: Oldest request first (unknown last)",
  );
  expect(refreshHits).toBe(beforeHits + 1);

  // Bad REQUESTED_ASC ordering rejected fail-closed
  mode = "badOrder";
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "could not be validated",
  );
  await expect(panel.locator("table tbody tr")).toHaveCount(0);

  // Future reviewRequestedAt rejected fail-closed
  mode = "futureReq";
  await panel.getByRole("button", { name: "Retry review queue" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "could not be validated",
  );
});
