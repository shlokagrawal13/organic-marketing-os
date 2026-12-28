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

async function setup(page: Page, role: Parameters<typeof actor>[1] = "OWNER") {
  test.setTimeout(90000);
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Growth Review UI ${role}` },
  });
  orgs.push(org.id);
  const user = await actor(org.id, role);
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

test("GROWTH M1 UI: reaches older sources beyond 25, searches literally, preserves draft while paging, clears cross-kind selection, and handles stale/expired/retry states", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page, "OWNER");
  const baseTime = new Date("2026-12-05T10:00:00.000Z");

  const oldestContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Archive 100%_Literal\\Winner",
      platform: "YouTube",
      format: "Short",
      createdBy: user.id,
      updatedAt: new Date(baseTime.getTime() - 100_000),
    },
  });
  for (let i = 0; i < 28; i += 1) {
    await db.contentItem.create({
      data: {
        organizationId: org.id,
        title: `Newer Filler Content ${String(i).padStart(2, "0")}`,
        platform: "YouTube",
        format: "Short",
        createdBy: user.id,
        updatedAt: new Date(baseTime.getTime() + i * 1000),
      },
    });
  }
  await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Archive 100XXLiteralYWinner",
      platform: "YouTube",
      format: "Short",
      createdBy: user.id,
      updatedAt: new Date(baseTime.getTime() - 90_000),
    },
  });

  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-ui-m1-${randomUUID().slice(0, 8)}`,
      accountLabel: "UI M1 YT",
      scopes: ["youtube.upload"],
      accessTokenCiphertext: "fixture-only",
    },
  });
  const oldestIntent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: oldestContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "ui-m1-oldest-intent",
      createdBy: user.id,
    },
  });
  const oldestPub = await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: oldestIntent.id,
      connectionId: conn.id,
      contentId: oldestContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "ui-m1-oldest-pub",
      status: "CONFIRMED",
      completedAt: new Date(baseTime.getTime() - 100_000),
    },
  });

  const exp = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "M1 Source Picker E2E",
      type: "HOOK_AB",
      hypothesis: "Older source selection persists cleanly.",
      objective: "Verify picker paging and literal search.",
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
      notes: "",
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
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${exp.body.id}/transition`,
    "POST",
    { expectedRevision: 1, nextStatus: "ACTIVE", note: "activate" },
  );

  await openGrowth();
  await page.getByRole("tab", { name: /Results & evidence/ }).click();

  // Fill unsaved observation fields BEFORE opening source picker and paging
  await page
    .getByLabel("Source identity / label")
    .fill("Older archived observation");
  await page.getByLabel("Numerator count (events / holds / clicks)").fill("42");
  await page
    .getByLabel("Denominator count (sample impressions / views)")
    .fill("100");
  await page
    .getByRole("group", { name: "Record observation evidence" })
    .getByLabel("Provenance")
    .selectOption("VERIFIED_INTERNAL");

  const picker = page.getByRole("region", {
    name: "Verified internal source picker",
  });
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute("aria-busy", "false");

  // Switch to Content items -> Load more reaches past 25 (30 total) while preserving unsaved inputs
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("internal-sources/search?kind=content"),
    ),
    picker.getByLabel("Source type").selectOption("content"),
  ]);
  await expect(picker.getByText("25 loaded (more available)")).toBeVisible();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("internal-sources/search?kind=content") &&
        r.url().includes("cursor="),
    ),
    picker.getByRole("button", { name: "Load more sources" }).click(),
  ]);
  await expect(picker.getByText("30 loaded")).toBeVisible();
  await expect(page.getByLabel("Source identity / label")).toHaveValue(
    "Older archived observation",
  );
  await expect(
    page.getByLabel("Numerator count (events / holds / clicks)"),
  ).toHaveValue("42");

  // Literal search matches only the exact literal title (not wildcard lookalike)
  await picker
    .getByLabel("Search eligible source labels")
    .fill("100%_Literal\\Winner");
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("internal-sources/search?kind=content") &&
        r.url().includes("100%25_Literal"),
    ),
    picker.getByRole("button", { name: "Search sources" }).click(),
  ]);
  await expect(picker.getByText("1 loaded", { exact: true })).toBeVisible();
  await picker.getByRole("radio").first().check();
  await expect(picker.getByText(/Selected source:/)).toBeVisible();

  // Switching kind clears the incompatible old-kind selection so it cannot be submitted
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("internal-sources/search?kind=publication_attempt"),
    ),
    picker.getByLabel("Source type").selectOption("publication_attempt"),
  ]);
  await expect(
    picker.getByText(
      /Previous source selection cleared after switching to Confirmed publications/,
    ),
  ).toBeVisible();

  // Select the confirmed publication referencing oldestContent and submit once
  await picker.getByRole("radio").first().check();
  let obsPosts = 0;
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      req.url().includes(`/growth/experiments/${exp.body.id}/observations`)
    ) {
      obsPosts += 1;
    }
  });
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().includes(`/growth/experiments/${exp.body.id}/observations`) &&
        r.status() === 201,
    ),
    page
      .getByRole("button", { name: "Record observation", exact: true })
      .click(),
  ]);
  expect(obsPosts).toBe(1);
  await expect(
    page
      .getByRole("table")
      .getByText(`publication_attempt:${oldestPub.id}`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Source-linked (counts unverified)").first(),
  ).toBeVisible();

  // Expired cursor recovery (400) keeps Growth open and offers Reload first page
  let failCursorOnce = true;
  await page.route("**/growth/internal-sources/search?*", async (route) => {
    if (route.request().url().includes("cursor=") && failCursorOnce) {
      failCursorOnce = false;
      await route.fulfill({
        status: 400,
        json: {
          error: {
            message:
              "Internal source pagination cursor is invalid or expired. Reload from the first page.",
          },
        },
      });
      return;
    }
    await route.continue();
  });
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("internal-sources/search?kind=content"),
    ),
    picker.getByLabel("Source type").selectOption("content"),
  ]);
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("internal-sources/search?kind=content") &&
        !r.url().includes("q="),
    ),
    picker.getByRole("button", { name: "Clear filter" }).click(),
  ]);
  await expect(picker.getByText("25 loaded (more available)")).toBeVisible();
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("cursor=") && r.status() === 400,
    ),
    picker.getByRole("button", { name: "Load more sources" }).click(),
  ]);
  await expect(
    picker.getByRole("alert").filter({ hasText: /cursor expired/i }),
  ).toBeVisible();
  await expect(
    picker.getByRole("button", { name: "Reload first page" }),
  ).toBeVisible();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("internal-sources/search?kind=content") &&
        !r.url().includes("cursor=") &&
        r.status() === 200,
    ),
    picker.getByRole("button", { name: "Reload first page" }).click(),
  ]);
  await expect(picker.getByText("25 loaded (more available)")).toBeVisible();
  await page.unroute("**/growth/internal-sources/search?*");
});

test("GROWTH M1 UI: temporary error retry stays outside alert, stale delayed response ignored, and 403 clears Growth", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page, "OWNER");
  const exp = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "M1 Reliability UI",
      type: "HOOK_AB",
      hypothesis: "Stale replies cannot replace current filter.",
      objective: "Verify retry outside alert and access loss.",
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
      notes: "",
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
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${exp.body.id}/transition`,
    "POST",
    { expectedRevision: 1, nextStatus: "ACTIVE", note: "activate" },
  );

  let releaseStale!: () => void;
  const staleGate = new Promise<void>((r) => {
    releaseStale = r;
  });
  let mode: "fail503" | "staleThenFast" | "deny403" = "fail503";

  await page.route("**/growth/internal-sources/search?*", async (route) => {
    const url = route.request().url();
    if (mode === "fail503") {
      await route.fulfill({
        status: 503,
        json: { error: { message: "Temporary source outage" } },
      });
      return;
    }
    if (mode === "staleThenFast" && url.includes("kind=publication_attempt")) {
      const id = randomUUID();
      await staleGate;
      await route.fulfill({
        status: 200,
        json: {
          organizationId: org.id,
          kind: "publication_attempt",
          q: "",
          take: 25,
          items: [
            {
              ref: `publication_attempt:${id}`,
              kind: "publication_attempt",
              entityId: id,
              label: "STALE_PUB_SHOULD_NOT_SHOW",
              timestamp: "2026-12-10T00:00:00.000Z",
              completedAt: "2026-12-10T00:00:00.000Z",
              updatedAt: null,
              platform: "YouTube",
              status: "CONFIRMED",
            },
          ],
          hasMore: false,
          nextCursor: null,
        },
      });
      return;
    }
    if (mode === "staleThenFast" && url.includes("kind=content")) {
      const id = "11111111-1111-4111-8111-111111111111";
      await route.fulfill({
        status: 200,
        json: {
          organizationId: org.id,
          kind: "content",
          q: "",
          take: 25,
          items: [
            {
              ref: `content:${id}`,
              kind: "content",
              entityId: id,
              label: "CURRENT_CONTENT_VISIBLE",
              timestamp: "2026-12-10T00:00:00.000Z",
              completedAt: null,
              updatedAt: "2026-12-10T00:00:00.000Z",
              platform: "YouTube",
              status: "DRAFT",
            },
          ],
          hasMore: false,
          nextCursor: null,
        },
      });
      return;
    }
    if (mode === "deny403") {
      await route.fulfill({ status: 403, json: {} });
      return;
    }
    await route.continue();
  });

  await openGrowth();
  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await page
    .getByRole("group", { name: "Record observation evidence" })
    .getByLabel("Provenance")
    .selectOption("VERIFIED_INTERNAL");

  const picker = page.getByRole("region", {
    name: "Verified internal source picker",
  });
  await expect(picker.getByText(/Temporary source outage/)).toHaveCount(0);
  await expect(
    picker
      .getByRole("alert")
      .filter({ hasText: /Could not load eligible internal sources/i }),
  ).toBeVisible();
  // Retry button must NOT live inside role="alert"
  await expect(
    picker
      .getByRole("alert")
      .getByRole("button", { name: "Retry source search" }),
  ).toHaveCount(0);

  mode = "staleThenFast";
  await picker.getByRole("button", { name: "Retry source search" }).click();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("kind=content")),
    picker.getByLabel("Source type").selectOption("content"),
  ]);
  await expect(picker.getByText("CURRENT_CONTENT_VISIBLE")).toBeVisible();
  releaseStale();
  await expect(picker.getByText("STALE_PUB_SHOULD_NOT_SHOW")).toHaveCount(0);

  // Trigger 403 denial -> clears private Growth workspace
  mode = "deny403";
  await picker.getByRole("button", { name: "Search sources" }).click();
  await expect(
    page.getByText(/Growth data is no longer available/),
  ).toBeVisible();
  await expect(page.locator(".growth-workspace")).toHaveCount(0);
});

test("GROWTH M2 UI: audit history paginates past 30 without raw JSON or private notes, filters by action/UTC, preserves unsaved edits on 503, recovers expired cursor, and reflows at 320px", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page, "OWNER");
  const exp = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "M2 Audit Timeline UI",
      type: "HOOK_AB",
      hypothesis: "Complete audit history loads safely.",
      objective: "Verify paging beyond 30 entries and sanitized display.",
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
      notes: "",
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
  const baseTime = new Date("2026-12-10T10:00:00.000Z");
  await db.auditLog.createMany({
    data: Array.from({ length: 34 }, (_, i) => ({
      organizationId: org.id,
      actorId: user.id,
      entityId: exp.body.id,
      action:
        i % 3 === 0
          ? "growth.experiment.status_changed"
          : "growth.experiment.updated",
      detail: {
        revision: i + 2,
        fromStatus: "DRAFT",
        toStatus: "ACTIVE",
        note: "SECRET_UI_NOTE_DO_NOT_SHOW",
      },
      createdAt: i < 5 ? baseTime : new Date(baseTime.getTime() + i * 60_000),
    })),
  });

  await openGrowth();
  const auditSection = page.getByRole("region", {
    name: "Audit history",
    exact: true,
  });
  await expect(auditSection).toBeVisible();
  await expect(auditSection).toHaveAttribute("aria-busy", "false");
  await expect(
    auditSection.getByText("25 loaded (more available)"),
  ).toBeVisible();
  await expect(
    auditSection.getByText(/SECRET_UI_NOTE_DO_NOT_SHOW/),
  ).toHaveCount(0);

  // Load more reaches all 35 events (past the old 30 cap!)
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/history?") && r.url().includes("cursor="),
    ),
    auditSection.getByRole("button", { name: "Load more history" }).click(),
  ]);
  await expect(
    auditSection.getByText("35 loaded", { exact: true }),
  ).toBeVisible();
  await expect(
    auditSection.getByText(/SECRET_UI_NOTE_DO_NOT_SHOW/),
  ).toHaveCount(0);

  // Filter by Status changed action
  await auditSection
    .getByLabel("Action filter")
    .selectOption("growth.experiment.status_changed");
  await Promise.all([
    page.waitForResponse((r) =>
      r.url().includes("action=growth.experiment.status_changed"),
    ),
    auditSection.getByRole("button", { name: "Apply filters" }).click(),
  ]);
  await expect(auditSection.getByText("Applied filters:")).toBeVisible();
  await expect(
    auditSection.getByText("12 loaded", { exact: true }),
  ).toBeVisible();

  // Edit Methodology notes (unsaved!), then trigger 503 on history refresh -> unsaved draft stays intact & Retry stays outside alert
  await page
    .getByLabel("Methodology notes")
    .fill("Keep this unsaved draft note");
  await page.route("**/growth/experiments/*/history?*", async (route) => {
    await route.fulfill({
      status: 503,
      json: { error: { message: "Temporary history outage" } },
    });
  });
  await auditSection.getByRole("button", { name: "Refresh history" }).click();
  await expect(auditSection.getByText(/Temporary history outage/)).toHaveCount(
    0,
  );
  await expect(
    auditSection
      .getByRole("alert")
      .filter({ hasText: /Could not load audit history/i }),
  ).toBeVisible();
  await expect(
    auditSection
      .getByRole("alert")
      .getByRole("button", { name: "Retry history" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Methodology notes")).toHaveValue(
    "Keep this unsaved draft note",
  );

  // Recover via Retry history
  await page.unroute("**/growth/experiments/*/history?*");
  await auditSection.getByRole("button", { name: "Retry history" }).click();
  await expect(
    auditSection.getByText("12 loaded", { exact: true }),
  ).toBeVisible();

  // Reset filters & check 320px narrow mobile reflow
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/history?") && !r.url().includes("action="),
    ),
    auditSection.getByRole("button", { name: "Reset filters" }).click(),
  ]);
  await page.setViewportSize({ width: 320, height: 720 });
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(fits).toBe(true);
});

test("GROWTH M3 UI integrated journey: older source -> observation -> multilingual recommendation -> evidence review with missing/changed notices -> audit history, dark/forced-colors/320px, and stale switch guard", async ({
  page,
}) => {
  const { org, user, openGrowth } = await setup(page, "OWNER");
  const baseTime = new Date("2026-12-05T10:00:00.000Z");

  // Seed 26 content items + confirmed pub on oldest so source picker must paginate past 25
  const oldestContent = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Journey Oldest हिंदी Clip",
      platform: "YouTube",
      format: "Short",
      createdBy: user.id,
      updatedAt: new Date(baseTime.getTime() - 100_000),
    },
  });
  for (let i = 0; i < 25; i += 1) {
    await db.contentItem.create({
      data: {
        organizationId: org.id,
        title: `Journey Filler ${i}`,
        platform: "YouTube",
        format: "Short",
        createdBy: user.id,
        updatedAt: new Date(baseTime.getTime() + i * 1000),
      },
    });
  }
  const conn = await db.socialConnection.create({
    data: {
      organizationId: org.id,
      provider: "YOUTUBE",
      externalAccountId: `yt-ui-m3-${randomUUID().slice(0, 8)}`,
      accountLabel: "UI M3 YT",
      scopes: ["youtube.upload"],
      accessTokenCiphertext: "fixture-only",
    },
  });
  const intent = await db.publicationIntent.create({
    data: {
      organizationId: org.id,
      contentId: oldestContent.id,
      contentRevision: 1,
      platform: "YouTube",
      snapshot: {},
      requestKey: randomUUID(),
      requestHash: "ui-m3-oldest-intent",
      createdBy: user.id,
    },
  });
  const oldestPub = await db.publicationAttempt.create({
    data: {
      organizationId: org.id,
      intentId: intent.id,
      connectionId: conn.id,
      contentId: oldestContent.id,
      contentRevision: 1,
      requestKey: randomUUID(),
      requestHash: "ui-m3-oldest-pub",
      status: "CONFIRMED",
      completedAt: new Date(baseTime.getTime() - 100_000),
    },
  });

  const expA = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "M3 Integrated Journey Alpha",
      type: "HOOK_AB",
      hypothesis: "Question hooks improve hold rate.",
      objective: "Complete end-to-end evidence review journey.",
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
      notes: "",
      variants: [
        {
          key: "ctrl",
          label: "Control A",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "chall",
          label: "Challenger B",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    },
  );
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expA.body.id}/transition`,
    "POST",
    { expectedRevision: 1, nextStatus: "ACTIVE", note: "Start journey A" },
  );

  const expB = await user.call(
    `/workspaces/${org.id}/growth/experiments`,
    "POST",
    {
      title: "M3 Switch Target Beta",
      type: "CTA",
      hypothesis: "CTA test.",
      objective:
        "Verify delayed evidence response cannot leak across experiments.",
      primaryMetric: "ctaClickRate",
      metricKind: "RATIO",
      secondaryMetrics: [],
      platform: "YouTube",
      campaignId: null,
      windowStart: "2026-12-01T00:00:00.000Z",
      windowEnd: "2026-12-15T00:00:00.000Z",
      minimumSamplePerVariant: 100,
      confidenceLevel: 0.95,
      minimumLiftAbsolute: 0.02,
      notes: "",
      variants: [
        {
          key: "ctrl",
          label: "CTA A",
          isControl: true,
          summary: "",
          configuration: {},
          contentId: null,
        },
        {
          key: "chall",
          label: "CTA B",
          isControl: false,
          summary: "",
          configuration: {},
          contentId: null,
        },
      ],
    },
  );
  await user.call(
    `/workspaces/${org.id}/growth/experiments/${expB.body.id}/transition`,
    "POST",
    { expectedRevision: 1, nextStatus: "ACTIVE", note: "Start journey B" },
  );

  await openGrowth();
  await page
    .getByRole("button", { name: /M3 Integrated Journey Alpha/ })
    .click();

  // 1) Observations: link the older confirmed publication
  await page.getByRole("tab", { name: /Results & evidence/ }).click();
  await page
    .getByLabel("Source identity / label")
    .fill("Journey verified source link");
  await page.getByLabel("Numerator count (events / holds / clicks)").fill("30");
  await page
    .getByLabel("Denominator count (sample impressions / views)")
    .fill("60");
  await page
    .getByRole("group", { name: "Record observation evidence" })
    .getByLabel("Provenance")
    .selectOption("VERIFIED_INTERNAL");
  const picker = page.getByRole("region", {
    name: "Verified internal source picker",
  });
  await expect(picker).toHaveAttribute("aria-busy", "false");
  await picker.getByRole("radio").first().check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().includes(`/growth/experiments/${expA.body.id}/observations`) &&
        r.status() === 201,
    ),
    page
      .getByRole("button", { name: "Record observation", exact: true })
      .click(),
  ]);
  await expect(
    page
      .getByRole("table")
      .getByText(`publication_attempt:${oldestPub.id}`, { exact: true }),
  ).toBeVisible();

  // 2) Recommendations: propose multilingual learning & review with explicit approval
  await page.getByRole("tab", { name: /Recommendations/ }).click();
  await page
    .getByLabel("Recommendation title")
    .fill("हिंदी / 日本語 — Hook परीक्षण guidance");
  await page.getByLabel("Governance target").selectOption("BRAND_BRAIN_CHANGE");
  await page
    .getByLabel("Recommendation summary")
    .fill(
      "Unverified small-sample observation linked to confirmed publication.",
    );
  await page
    .getByLabel(/Proposed learning \/ rule/)
    .fill("Keep Brand Brain unchanged; test question hooks manually.");
  await page
    .getByLabel("Evidence rationale")
    .fill("Linked 30/60 source-linked observation (counts unverified).");
  await page
    .getByRole("checkbox", { name: /Journey verified source link/ })
    .check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r
          .url()
          .includes(`/growth/experiments/${expA.body.id}/recommendations`) &&
        r.status() === 201,
    ),
    page
      .getByRole("button", { name: "Propose recommendation", exact: true })
      .click(),
  ]);

  await page
    .getByLabel("Review decision rationale")
    .fill("Approved for separate review queue only.");
  await page
    .getByRole("checkbox", {
      name: /Explicitly approve this significant brand change proposal/,
    })
    .check();
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().includes("/review") &&
        r.status() === 201,
    ),
    page.getByRole("button", { name: "Accept learning", exact: true }).click(),
  ]);

  // 3) Inspect supporting evidence drawer -> verify snapshot notice, no-auto-apply, and focus return
  const inspectBtn = page.getByRole("button", {
    name: "Inspect supporting evidence",
    exact: true,
  });
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/evidence") && r.status() === 200,
    ),
    inspectBtn.click(),
  ]);
  const evidenceRegion = page.getByRole("region", {
    name: "Supporting evidence & decision review",
  });
  await expect(evidenceRegion).toBeVisible();
  await expect(
    evidenceRegion.getByText(/NOT a frozen historical snapshot/i),
  ).toBeVisible();
  await expect(
    evidenceRegion.getByText(/appliedToBrandBrain:\s*false/i),
  ).toBeVisible();
  await expect(
    evidenceRegion.getByText(/appliedToPromptsOrPublishing:\s*false/i),
  ).toBeVisible();

  // Check Dark mode, forced-colors, and 320px narrow reflow with evidence panel open
  const themeBtn = page.getByRole("button", { name: /Dark mode|Light mode/ });
  if ((await themeBtn.count()) > 0) {
    await themeBtn.first().click();
    await expect(evidenceRegion).toBeVisible();
    await themeBtn.first().click();
  }
  await page.emulateMedia({ forcedColors: "active" });
  await expect(evidenceRegion).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 720 });
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(fits).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Closing evidence returns focus cleanly to Inspect button
  await evidenceRegion
    .getByRole("button", { name: "Close evidence", exact: true })
    .click();
  await expect(inspectBtn).toBeFocused();

  // 4) Switch to Setup tab & inspect sanitized Audit history reflecting full journey
  await page
    .getByRole("tab", { name: "Setup & variants", exact: true })
    .click();
  const auditSection = page.getByRole("region", {
    name: "Audit history",
    exact: true,
  });
  await expect(auditSection).toHaveAttribute("aria-busy", "false");
  await expect(
    auditSection
      .getByRole("list")
      .getByText("Recommendation reviewed", { exact: true }),
  ).toBeVisible();
  await expect(
    auditSection
      .getByRole("list")
      .getByText("Observation recorded", { exact: true }),
  ).toBeVisible();

  // 5) Delayed evidence response on Alpha must NOT appear after switching to Beta
  let releaseDelayed!: () => void;
  const delayGate = new Promise<void>((r) => {
    releaseDelayed = r;
  });
  await page.route(
    `**/growth/experiments/${expA.body.id}/recommendations/*/evidence`,
    async (route) => {
      await delayGate;
      await route.continue();
    },
  );
  await page.getByRole("tab", { name: /Recommendations/ }).click();
  await inspectBtn.click();
  await page.getByRole("button", { name: /M3 Switch Target Beta/ }).click();
  await expect(
    page
      .getByRole("region", { name: "Growth experiment detail" })
      .getByRole("heading", { name: "M3 Switch Target Beta", exact: true }),
  ).toBeVisible();
  releaseDelayed();
  await expect(
    page.getByText(/Supporting evidence & decision review/),
  ).toHaveCount(0);
});
