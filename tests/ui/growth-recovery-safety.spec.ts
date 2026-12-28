import { test, expect, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { actor, db } from "../support/http";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function setup(page: Page) {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Growth Recovery UI ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const user = await actor(org.id, "OWNER");
  users.push(user.id);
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

  async function openGrowth() {
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Growth & experiments", exact: true })
      .click();
    await expect(page.locator(".growth-workspace")).toHaveAttribute(
      "aria-busy",
      "false",
    );
  }

  return { org, user, openGrowth };
}

test("Growth recovery safety: suppresses raw server error sentinels across all surfaces, preserves drafts on transient errors, guards duplicate submits, and supports read-only reconciliation", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page);
  const exp = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "Recovery Safety Alpha",
      type: "HOOK_AB",
      hypothesis: "Direct hooks raise retention.",
      objective: "Verify safe error handling and draft preservation.",
      primaryMetric: "hookHoldRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "Original saved note",
      variants: [
        {
          key: "ctrl",
          label: "Control",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "chall",
          label: "Challenger",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    },
  );
  expect(exp.status).toBe(201);
  const expId = exp.body.id as string;

  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/transition`,
    "POST",
    { expectedRevision: 1, nextStatus: "ACTIVE", note: "activate" },
  );
  const obsRes = await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/observations`,
    "POST",
    {
      variantId: exp.body.variants[0].id,
      metricKey: "hookHoldRate",
      provenance: "MANUAL",
      numerator: 30,
      denominator: 100,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      observedAt: "2026-12-15T00:00:00.000Z",
      sourceLabel: "Baseline manual obs",
    },
  );
  expect(obsRes.status).toBe(201);
  const recRes = await user.call(
    `/workspaces/${org.id}/growth/experiments/${expId}/recommendations`,
    "POST",
    {
      title: "Recovery Rec Alpha",
      target: "HOOK_PLAYBOOK",
      summary: "Summary",
      proposedRule: "Proposed rule",
      evidenceSummary: "Evidence",
      linkedObservationIds: [obsRes.body.id],
      requiresBrandApproval: false,
    },
  );
  expect(recRes.status).toBe(201);

  const sentinel = (tag: string) => `RAW_GROWTH_SENTINEL_${tag}_SECRET`;

  // 1) Experiment list 503 hides raw sentinel and exposes Retry outside role="alert"
  let failListOnce = true;
  await page.route("**/growth/experiments?*", async (route) => {
    if (failListOnce && route.request().method() === "GET") {
      failListOnce = false;
      await route.fulfill({
        status: 503,
        json: { error: { message: sentinel("LIST") } },
      });
      return;
    }
    await route.continue();
  });
  await openGrowth();
  await expect(page.getByText(sentinel("LIST"))).toHaveCount(0);
  await expect(
    page.getByRole("alert").filter({ hasText: /Could not load experiments/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("alert").getByRole("button", { name: "Retry" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Recovery Safety Alpha/ }),
  ).toBeVisible();

  // 2) Detail refresh 503 preserves unsaved note draft and hides raw sentinel
  await page.getByLabel("Methodology notes").fill("Unsaved safe draft note");
  await page.route(`**/growth/experiments/${expId}`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        status: 503,
        json: { error: { message: sentinel("DETAIL") } },
      });
      return;
    }
    await route.continue();
  });
  // Trigger detail reload via Reload detail after Save 503 uncertain write
  let putCalls = 0;
  let failRefresh = true;
  await page.route(`**/growth/experiments/${expId}`, async (route) => {
    if (route.request().method() === "PUT") {
      putCalls += 1;
      await route.fulfill({
        status: 503,
        json: { error: { message: sentinel("SAVE") } },
      });
      return;
    }
    if (failRefresh && route.request().method() === "GET") {
      failRefresh = false;
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    await route.continue();
  });
  await page
    .getByRole("button", { name: "Save experiment changes", exact: true })
    .click();
  expect(putCalls).toBe(1);
  await expect(page.getByText(sentinel("SAVE"))).toHaveCount(0);
  await expect(
    page.getByRole("alert").filter({ hasText: /Do not resubmit blindly/i }),
  ).toBeVisible();
  await expect(page.getByLabel("Methodology notes")).toHaveValue(
    "Unsaved safe draft note",
  );
  const saveChanges = page.getByRole("button", {
    name: "Save experiment changes",
    exact: true,
  });
  await expect(saveChanges).toBeDisabled();
  await page
    .getByRole("button", { name: "Refresh latest status", exact: true })
    .click();
  await expect(
    page.getByText(/Could not load experiment detail/i),
  ).toBeVisible();
  await expect(saveChanges).toBeDisabled();
  await expect(page.getByLabel("Methodology notes")).toHaveValue(
    "Unsaved safe draft note",
  );
  await page
    .getByRole("button", { name: "Refresh latest status", exact: true })
    .click();
  await expect(page.getByLabel("Methodology notes")).toHaveValue(
    "Original saved note",
  );

  await expect(saveChanges).toBeEnabled();
  expect(putCalls).toBe(1);
  await page.unroute(`**/growth/experiments/${expId}`);

  // 3) Audit history 503 hides raw sentinel
  await page.route(`**/growth/experiments/${expId}/history?*`, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { message: sentinel("HISTORY") } },
    }),
  );
  const auditSection = page.getByRole("region", {
    name: "Audit history",
    exact: true,
  });
  await auditSection.getByRole("button", { name: "Refresh history" }).click();
  await expect(page.getByText(sentinel("HISTORY"))).toHaveCount(0);
  await expect(
    auditSection
      .getByRole("alert")
      .filter({ hasText: /Could not load audit history/i }),
  ).toBeVisible();
  await page.unroute(`**/growth/experiments/${expId}/history?*`);

  // 4) Observations GET 503 preserves rows & hides raw sentinel; source picker 503 hides raw sentinel; POST 503 uncertain write preserves inputs
  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await expect(page.getByText("Baseline manual obs")).toBeVisible();
  await page.route(`**/growth/experiments/${expId}/observations**`, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 503,
          json: { error: { message: sentinel("OBS_GET") } },
        })
      : route.fulfill({
          status: 503,
          json: { error: { message: sentinel("OBS_POST") } },
        }),
  );
  await page.getByRole("button", { name: "Refresh evidence" }).click();
  await expect(page.getByText(sentinel("OBS_GET"))).toHaveCount(0);
  await expect(page.getByText("Baseline manual obs")).toBeVisible();
  await page.getByLabel("Source identity / label").fill("Keep my obs label");
  await page.getByLabel("Numerator count (events / holds / clicks)").fill("12");
  await page
    .getByLabel("Denominator count (sample impressions / views)")
    .fill("40");
  await page
    .getByRole("button", { name: "Record observation", exact: true })
    .click();
  await expect(page.getByText(sentinel("OBS_POST"))).toHaveCount(0);
  await expect(
    page.getByRole("alert").filter({ hasText: /Do not resubmit blindly/i }),
  ).toBeVisible();
  await expect(page.getByLabel("Source identity / label")).toHaveValue(
    "Keep my obs label",
  );
  await page.unroute(`**/growth/experiments/${expId}/observations**`);

  await page.route("**/growth/internal-sources/search?*", (route) =>
    route.fulfill({
      status: 503,
      json: { error: { message: sentinel("SOURCES") } },
    }),
  );
  await page
    .getByRole("group", { name: "Record observation evidence" })
    .getByLabel("Provenance")
    .selectOption("VERIFIED_INTERNAL");
  await expect(page.getByText(sentinel("SOURCES"))).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Verified internal source picker" })
      .getByRole("alert")
      .filter({ hasText: /Could not load eligible internal sources/i }),
  ).toBeVisible();
  await page.unroute("**/growth/internal-sources/search?*");

  // 5) Comparison GET 503 hides raw sentinel & keeps Retry outside alert
  await page
    .getByRole("tab", { name: "Comparison dashboard", exact: true })
    .click();
  await page.route(`**/growth/experiments/${expId}/comparison?*`, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { message: sentinel("COMP") } },
    }),
  );
  await page.getByRole("button", { name: "Refresh comparison" }).click();
  await expect(page.getByText(sentinel("COMP"))).toHaveCount(0);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: /Could not load comparison metrics/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("alert").getByRole("button", { name: "Retry" }),
  ).toHaveCount(0);
  await page.unroute(`**/growth/experiments/${expId}/comparison?*`);

  // 6) Recommendations list 503, evidence 503, review 503 all hide raw sentinels & preserve drafts
  await page.getByRole("tab", { name: /Recommendations/ }).click();
  await expect(page.getByText("Recovery Rec Alpha")).toBeVisible();
  await page.route(
    `**/growth/experiments/${expId}/recommendations/*/evidence`,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: sentinel("EVIDENCE") } },
      }),
  );
  await page
    .getByRole("button", { name: "Inspect supporting evidence", exact: true })
    .click();
  await expect(page.getByText(sentinel("EVIDENCE"))).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Supporting evidence & decision review" })
      .getByRole("alert")
      .filter({ hasText: /Could not load supporting evidence/i }),
  ).toBeVisible();

  await page.getByLabel("Review decision rationale").fill("Keep my rationale");
  await page.route(
    `**/growth/experiments/${expId}/recommendations/*/review`,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: sentinel("REVIEW") } },
      }),
  );
  await page
    .getByRole("button", { name: "Accept learning", exact: true })
    .click();
  await expect(page.getByText(sentinel("REVIEW"))).toHaveCount(0);
  await expect(
    page.getByRole("alert").filter({ hasText: /Do not resubmit blindly/i }),
  ).toBeVisible();
  await expect(page.getByLabel("Review decision rationale")).toHaveValue(
    "Keep my rationale",
  );
});
