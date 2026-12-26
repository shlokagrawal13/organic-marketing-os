import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.renderInput.deleteMany({
      where: { render: { organizationId: { in: orgIds } } },
    });
    await db.mediaGeneration.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgIds } },
    });
    await db.asset.deleteMany({ where: { organizationId: { in: orgIds } } });
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function seedAndOpen(page: Page, orgName: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "UTC" },
  });
  const orgB = await db.organization.create({
    data: { name: `${orgName} Secondary`, timezone: "UTC" },
  });
  orgIds.push(org.id, orgB.id);
  const user = await actor(org.id, "OWNER");
  userIds.push(user.id);
  await db.membership.create({
    data: { organizationId: orgB.id, userId: user.id, role: "OWNER" },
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

  return { org, orgB, user };
}

async function navigateToAssetsPanel(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: /Asset intelligence & reuse/,
    }),
  });
  await expect(panel).toBeVisible();
  return panel;
}

test("ASSET-REUSE-HISTORY UI: real authorized >2,000-asset continuation finds older ideal match without mocking", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, user } = await seedAndOpen(page, "Asset Reuse E2E 2005");

  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "monsoon_legacy_serum_hero.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 16000,
      sha256: `e2e-reuse-ideal-${randomUUID()}`,
      objectKey: `secret/e2e-reuse-ideal-${randomUUID()}`,
      width: 1080,
      height: 1920,
      tags: ["monsoon", "serum", "legacy", "hero"],
      rightsNote: "INTERNAL_RIGHTS_MARKER_8842",
      createdBy: user.id,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  });
  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "monsoon_legacy_serum_archived.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 12000,
      sha256: `e2e-reuse-arch-${randomUUID()}`,
      objectKey: `secret/e2e-reuse-arch-${randomUUID()}`,
      width: 1080,
      height: 1920,
      tags: ["monsoon", "serum", "legacy", "hero"],
      rightsNote: "ARCHIVED_MARKER_1119",
      createdBy: user.id,
      createdAt: new Date("2026-01-01T00:02:00.000Z"),
      archivedAt: new Date("2026-01-02T00:00:00.000Z"),
    },
  });

  const baseMs = new Date("2026-06-01T00:00:00.000Z").getTime();
  await db.asset.createMany({
    data: Array.from({ length: 2004 }, (_, i) => ({
      organizationId: org.id,
      name: `filler_asset_${i}.png`,
      kind: "IMAGE" as const,
      mimeType: "image/png",
      bytes: 1000,
      sha256: `e2e-reuse-fill-${i}-${randomUUID()}`,
      objectKey: `secret/e2e-reuse-fill-${i}-${randomUUID()}`,
      tags: ["generic"],
      createdBy: user.id,
      createdAt: new Date(baseMs + i * 1000),
    })),
  });

  const panel = await navigateToAssetsPanel(page);
  await expect(panel.getByText(/Partial catalog scan notice:/i)).toBeVisible();

  await panel
    .getByLabel("Topic, tag, or scene description")
    .fill("monsoon legacy serum");
  await panel.getByLabel("Kind", { exact: true }).selectOption("IMAGE");
  await panel.getByLabel("Target aspect", { exact: true }).selectOption("9:16");
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();

  await expect(panel.getByText("Partial scan", { exact: true })).toBeVisible();
  await expect(
    panel.getByText(/Searched 2,000 of 2,006 workspace assets/),
  ).toBeVisible();
  await expect(
    panel.getByText(/absence of older matching assets cannot be confirmed/i),
  ).toBeVisible();

  // Explicit user continuation searches the remaining 6 older assets.
  await panel.getByRole("button", { name: "Search older assets" }).click();

  await expect(
    panel.getByText("Older history exhausted", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText(
      /Searched 2,006 of 2,006 workspace assets · 2,005 active inspected · 1 archived skipped/,
    ),
  ).toBeVisible();
  await expect(panel.getByText(/Reuse recommended:/i)).toBeVisible();
  await expect(
    panel.getByText("monsoon_legacy_serum_hero.png").first(),
  ).toBeVisible();
  await expect(
    panel.getByText(/Rights note on file \(not verified clearance\)/i),
  ).toBeVisible();
  await expect(
    panel.getByText("monsoon_legacy_serum_archived.png"),
  ).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "Search older assets" }),
  ).toHaveCount(0);

  const text = await page.locator("body").innerText();
  expect(text).not.toContain("INTERNAL_RIGHTS_MARKER_8842");
  expect(text).not.toContain("ARCHIVED_MARKER_1119");
});

test("ASSET-REUSE-HISTORY UI: zero-match continuation, 503 retry preserving best matches, duplicate click lock, expired cursor, abort on edit/collapse/workspace switch, 403 clearing, 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, orgB, user } = await seedAndOpen(page, "Asset Reuse Resilience");

  const longMultilingualName = `नमस्ते-Café-${"long-asset-segment".repeat(3)}.png`;
  const recRoutePattern = new RegExp(
    `/api/workspaces/${org.id}/asset-intelligence/recommendations(?:\\?|$)`,
  );

  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "placeholder_seed.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 1024,
      sha256: `e2e-res-seed-${randomUUID()}`,
      objectKey: `secret/e2e-res-seed-${randomUUID()}`,
      tags: ["bottle"],
      createdBy: user.id,
    },
  });

  const panel = await navigateToAssetsPanel(page);

  let mode: "sequence" | "hold" | "expired" | "denied" = "sequence";
  let pageCall = 0;
  let heldContinuationCalls = 0;
  let releaseHold: (() => void) | null = null;

  await page.route(recRoutePattern, async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get("cursor");

    if (mode === "denied") {
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      });
      return;
    }

    if (mode === "expired" && cursor) {
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            message:
              "Search cursor has expired. Start a fresh asset reuse search.",
          },
        }),
      });
      return;
    }

    if (mode === "hold" && cursor) {
      heldContinuationCalls += 1;
      await new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
      await route
        .fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            readOnly: true,
            organizationId: org.id,
            analysisBasis: "METADATA_HEURISTIC",
            query: url.searchParams.get("q") ?? "",
            shouldReuseExisting: true,
            guidance: "Stale delayed match should never render.",
            coverage: {
              complete: true,
              exhausted: true,
              evaluatedAssets: 10,
              totalTenantAssets: 10,
              pageEvaluatedAssets: 5,
              activeInspectedAssets: 10,
              archivedSkippedAssets: 0,
              filterEligibleAssets: 10,
              matchedAssets: 1,
              inventoryChanged: false,
              snapshotMode: "BOUNDED_NON_SNAPSHOT",
              disclosure: null,
            },
            nextCursor: null,
            recommendations: [
              {
                assetId: "stale-should-never-appear",
                name: "STALE_LATE_ASSET.png",
                kind: "IMAGE",
                primaryCategory: "PRODUCT",
                aspectProfile: "PORTRAIT_9_16",
                compatiblePresets: ["9:16"],
                provenance: "UPLOADED",
                tags: ["bottle"],
                score: 99,
                matchReasons: ["Stale"],
                renderUsageCount: 0,
                rightsNotePresent: false,
              },
            ],
          }),
        })
        .catch(() => {});
      return;
    }

    pageCall += 1;
    // Page 1: initial match (score 45)
    if (!cursor) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: org.id,
          analysisBasis: "METADATA_HEURISTIC",
          query: url.searchParams.get("q") ?? "",
          shouldReuseExisting: true,
          guidance: "Initial partial match found.",
          coverage: {
            complete: false,
            exhausted: false,
            evaluatedAssets: 2,
            totalTenantAssets: 8,
            pageEvaluatedAssets: 2,
            activeInspectedAssets: 2,
            archivedSkippedAssets: 0,
            filterEligibleAssets: 2,
            matchedAssets: 1,
            inventoryChanged: false,
            snapshotMode: "BOUNDED_NON_SNAPSHOT",
            disclosure:
              "Partial reuse search evaluated newest 2 of 8 workspace assets.",
          },
          nextCursor: "cursor-page-2",
          recommendations: [
            {
              assetId: "00000000-0000-4000-8000-000000000010",
              name: "page1_match.png",
              kind: "IMAGE",
              primaryCategory: "PRODUCT",
              aspectProfile: "PORTRAIT_9_16",
              compatiblePresets: ["9:16"],
              provenance: "UPLOADED",
              tags: ["bottle"],
              score: 45,
              matchReasons: ["Tag match: bottle"],
              renderUsageCount: 0,
              rightsNotePresent: false,
            },
          ],
        }),
      });
      return;
    }

    // Page 2: zero-match continuation page
    if (cursor === "cursor-page-2") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          readOnly: true,
          organizationId: org.id,
          analysisBasis: "METADATA_HEURISTIC",
          query: url.searchParams.get("q") ?? "",
          shouldReuseExisting: false,
          guidance:
            "Partial reuse scan checked only 4 of 8 workspace assets; absence of older matching assets cannot be confirmed.",
          coverage: {
            complete: false,
            exhausted: false,
            evaluatedAssets: 4,
            totalTenantAssets: 8,
            pageEvaluatedAssets: 2,
            activeInspectedAssets: 3,
            archivedSkippedAssets: 1,
            filterEligibleAssets: 3,
            matchedAssets: 1,
            inventoryChanged: false,
            snapshotMode: "BOUNDED_NON_SNAPSHOT",
            disclosure:
              "Partial reuse search evaluated newest 4 of 8 workspace assets.",
          },
          nextCursor: "cursor-page-3",
          recommendations: [],
        }),
      });
      return;
    }

    // Page 3 first attempt: temporary 503 with private marker
    if (cursor === "cursor-page-3" && pageCall === 3) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { message: "PRIVATE_REUSE_MARKER_9911" },
        }),
      });
      return;
    }

    // Page 3 retry: stronger older match with multilingual long name
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        readOnly: true,
        organizationId: org.id,
        analysisBasis: "METADATA_HEURISTIC",
        query: url.searchParams.get("q") ?? "",
        shouldReuseExisting: true,
        guidance: "Stronger older match found.",
        coverage: {
          complete: true,
          exhausted: true,
          evaluatedAssets: 8,
          totalTenantAssets: 8,
          pageEvaluatedAssets: 4,
          activeInspectedAssets: 7,
          archivedSkippedAssets: 1,
          filterEligibleAssets: 7,
          matchedAssets: 2,
          inventoryChanged: false,
          snapshotMode: "BOUNDED_NON_SNAPSHOT",
          disclosure: null,
        },
        nextCursor: null,
        recommendations: [
          {
            assetId: "00000000-0000-4000-8000-000000000001",
            name: longMultilingualName,
            kind: "IMAGE",
            primaryCategory: "PRODUCT",
            aspectProfile: "PORTRAIT_9_16",
            compatiblePresets: ["9:16"],
            provenance: "AI_GENERATED",
            tags: ["bottle", "hero"],
            score: 88,
            matchReasons: ["Tag match: bottle", "Filename match: hero"],
            renderUsageCount: 2,
            rightsNotePresent: true,
          },
        ],
      }),
    });
  });

  // 1. Page 1 -> zero-match Page 2 preserves match -> Page 3 503 keeps match & Retry outside alert -> Retry succeeds & sorts score 88 above 45
  await panel.getByLabel("Topic, tag, or scene description").fill("bottle");
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();
  await expect(panel.getByText("page1_match.png")).toBeVisible();

  await panel.getByRole("button", { name: "Search older assets" }).click();
  await expect(
    panel.getByText(/Searched 4 of 8 workspace assets/),
  ).toBeVisible();
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  await expect(panel.getByText(/no new matches found/i)).toBeAttached();

  await panel.getByRole("button", { name: "Search older assets" }).click();
  const alert = panel.getByRole("alert");
  await expect(alert).toHaveText("Could not search older assets.");
  expect(await page.locator("body").innerText()).not.toContain(
    "PRIVATE_REUSE_MARKER_9911",
  );
  // Prior best match remains intact during continuation error
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  // Retry button sits outside role="alert"
  await expect(alert.getByRole("button")).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry older assets" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText(longMultilingualName)).toBeVisible();
  await expect(panel.getByText("Score 88")).toBeVisible();
  await expect(
    panel.getByText("Older history exhausted", { exact: true }),
  ).toBeVisible();

  // Check 320px narrow mobile + dark + forced colors with long multilingual name
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(panel.getByText(longMultilingualName)).toBeVisible();
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(
    panel.getByRole("button", { name: "Start fresh search" }),
  ).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 1280, height: 800 });

  // 2. Expired cursor (400) preserves loaded results and exposes Start fresh search
  mode = "sequence";
  pageCall = 0;
  await panel.getByRole("button", { name: "Start fresh search" }).click();
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  mode = "expired";
  await panel.getByRole("button", { name: "Search older assets" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Search cursor has expired. Start a fresh asset reuse search.",
  );
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Search older assets" }),
  ).toHaveCount(0);

  // 3. Duplicate click lock + delayed stale response aborted on edit and collapse
  mode = "sequence";
  pageCall = 0;
  await panel.getByRole("button", { name: "Start fresh search" }).click();
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  mode = "hold";
  heldContinuationCalls = 0;
  await panel
    .getByRole("button", { name: "Search older assets" })
    .evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
  await expect.poll(() => heldContinuationCalls).toBe(1);

  // Collapse aborts obsolete continuation
  await panel.getByRole("button", { name: "Hide reuse finder" }).click();
  if (releaseHold) (releaseHold as () => void)();
  await panel.getByRole("button", { name: "Show reuse finder" }).click();
  await expect(panel.getByText("STALE_LATE_ASSET.png")).toHaveCount(0);

  // First-frame clear on edit
  await panel
    .getByLabel("Topic, tag, or scene description")
    .fill("bottle edited");
  await expect(panel.getByText("page1_match.png")).toHaveCount(0);

  // 4. Refresh inventory invalidates previous reuse search
  mode = "sequence";
  pageCall = 0;
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  await panel.getByRole("button", { name: "Refresh intelligence" }).click();
  await expect(
    panel.getByText(/Workspace inventory refreshed\. Start a fresh search/i),
  ).toBeVisible();
  await expect(panel.getByText("page1_match.png")).toHaveCount(0);

  // 5. Continuation 403 clears entire intelligence panel immediately
  mode = "sequence";
  pageCall = 0;
  await panel
    .getByRole("button", { name: "Recommend existing assets" })
    .click();
  await expect(panel.getByText("page1_match.png")).toBeVisible();
  mode = "denied";
  await panel.getByRole("button", { name: "Search older assets" }).click();
  await expect(
    panel.getByText(/restricted to workspace staff roles/i),
  ).toBeVisible();
  await expect(panel.getByText("page1_match.png")).toHaveCount(0);

  // Switch to secondary workspace recovers cleanly
  await page
    .getByRole("combobox", { name: "Active workspace", exact: true })
    .selectOption(orgB.id);
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await expect(
    panel.getByRole("heading", { name: "Asset intelligence & reuse finder" }),
  ).toBeVisible();
});

test("ASSET-REUSE-HISTORY UI: rejects malformed initial and continuation 200 responses, invalid nested values, and inconsistent coverage with safe recovery and access-loss clearing", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { org, user } = await seedAndOpen(page, "Asset Reuse Malformed 200");

  await db.asset.create({
    data: {
      organizationId: org.id,
      name: "valid_seed.png",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 1024,
      sha256: `e2e-mal-seed-${randomUUID()}`,
      objectKey: `secret/e2e-mal-seed-${randomUUID()}`,
      tags: ["bottle"],
      createdBy: user.id,
    },
  });

  const panel = await navigateToAssetsPanel(page);
  const recRoutePattern = new RegExp(
    `/api/workspaces/${org.id}/asset-intelligence/recommendations(?:\\?|$)`,
  );

  const validCoveragePartial = {
    complete: false,
    exhausted: false,
    evaluatedAssets: 2,
    totalTenantAssets: 4,
    pageEvaluatedAssets: 2,
    activeInspectedAssets: 2,
    archivedSkippedAssets: 0,
    filterEligibleAssets: 2,
    matchedAssets: 1,
    inventoryChanged: false,
    snapshotMode: "BOUNDED_NON_SNAPSHOT",
    disclosure:
      "Partial reuse search evaluated newest 2 of 4 workspace assets.",
  };
  const validCoverageDone = {
    complete: true,
    exhausted: true,
    evaluatedAssets: 4,
    totalTenantAssets: 4,
    pageEvaluatedAssets: 2,
    activeInspectedAssets: 4,
    archivedSkippedAssets: 0,
    filterEligibleAssets: 4,
    matchedAssets: 2,
    inventoryChanged: false,
    snapshotMode: "BOUNDED_NON_SNAPSHOT",
    disclosure: null,
  };
  const validPage1Item = {
    assetId: "00000000-0000-4000-8000-0000000000a1",
    name: "valid_page1_bottle.png",
    kind: "IMAGE",
    primaryCategory: "PRODUCT",
    aspectProfile: "PORTRAIT_9_16",
    compatiblePresets: ["9:16"],
    provenance: "UPLOADED",
    tags: ["bottle"],
    score: 50,
    matchReasons: ["Tag match: bottle"],
    renderUsageCount: 1,
    rightsNotePresent: false,
  };
  const validPage2Item = {
    assetId: "00000000-0000-4000-8000-0000000000a2",
    name: "valid_page2_recovered.png",
    kind: "IMAGE",
    primaryCategory: "PRODUCT",
    aspectProfile: "PORTRAIT_9_16",
    compatiblePresets: ["9:16"],
    provenance: "AI_GENERATED",
    tags: ["bottle", "hero"],
    score: 85,
    matchReasons: ["Tag match: bottle"],
    renderUsageCount: 2,
    rightsNotePresent: true,
  };

  let nextPayload: { status: number; body: Record<string, unknown> } = {
    status: 200,
    body: {},
  };
  await page.route(recRoutePattern, async (route) => {
    await route.fulfill({
      status: nextPayload.status,
      contentType: "application/json",
      body: JSON.stringify(nextPayload.body),
    });
  });

  await panel.getByLabel("Topic, tag, or scene description").fill("bottle");

  // 1. Initial malformed 200 responses: stub, duplicate valid IDs, invalid nested value, inconsistent coverage.
  const initialBadPayloads: Record<string, unknown>[] = [
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: false,
      guidance: "Stub item should fail.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [{ matchReasons: [] }],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Duplicate valid IDs should fail.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [
        validPage1Item,
        { ...validPage1Item, name: "dup_copy.png" },
      ],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Invalid nested preset should fail.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [
        { ...validPage1Item, compatiblePresets: ["4:3"], score: 120 },
      ],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: false,
      guidance: "Contradictory complete + nextCursor should fail.",
      coverage: validCoverageDone,
      nextCursor: "should-not-exist",
      recommendations: [validPage1Item],
    },
  ];

  for (const body of initialBadPayloads) {
    nextPayload = { status: 200, body };
    await panel
      .getByRole("button", { name: "Recommend existing assets" })
      .click();
    const alert = panel.getByRole("alert");
    await expect(alert).toHaveText("Invalid asset recommendation response.");
    await expect(alert.getByRole("button")).toHaveCount(0);
    await expect(panel.getByText("Older history exhausted")).toHaveCount(0);
    await expect(panel.getByText("dup_copy.png")).toHaveCount(0);
    await expect(panel.getByText("valid_page1_bottle.png")).toHaveCount(0);
  }

  // Successful initial recovery via Retry search.
  nextPayload = {
    status: 200,
    body: {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Initial valid page loaded.",
      coverage: validCoveragePartial,
      nextCursor: "cursor-mal-2",
      recommendations: [validPage1Item],
    },
  };
  await panel.getByRole("button", { name: "Retry search" }).click();
  await expect(panel.getByText("valid_page1_bottle.png")).toBeVisible();
  await expect(panel.getByText("Partial scan", { exact: true })).toBeVisible();

  // 2. Continuation malformed 200 responses preserve valid prior page 1 result with no false complete state.
  const continuationBadPayloads: Record<string, unknown>[] = [
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: false,
      guidance: "Stub continuation.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [{ matchReasons: [] }],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: false,
      guidance: "Inconsistent partial coverage.",
      coverage: {
        ...validCoveragePartial,
        activeInspectedAssets: 1,
        archivedSkippedAssets: 0,
      },
      nextCursor: "cursor-mal-3",
      recommendations: [validPage2Item],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Private field leak.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [
        { ...validPage2Item, rightsNote: "SECRET_RAW_RIGHTS_4490" },
      ],
    },
    {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Contradictory exhausted=false without cursor.",
      coverage: validCoveragePartial,
      nextCursor: null,
      recommendations: [validPage2Item],
    },
  ];

  for (const body of continuationBadPayloads) {
    nextPayload = { status: 200, body };
    await panel.getByRole("button", { name: "Search older assets" }).click();
    const alert = panel.getByRole("alert");
    await expect(alert).toHaveText("Invalid asset recommendation response.");
    await expect(alert.getByRole("button")).toHaveCount(0);
    await expect(panel.getByText("valid_page1_bottle.png")).toBeVisible();
    await expect(panel.getByText("valid_page2_recovered.png")).toHaveCount(0);
    await expect(panel.getByText("Older history exhausted")).toHaveCount(0);
    expect(await page.locator("body").innerText()).not.toContain(
      "SECRET_RAW_RIGHTS_4490",
    );
  }

  // Keyboard recovery on Retry older assets succeeds and merges valid page 2.
  nextPayload = {
    status: 200,
    body: {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Recovered page 2 match.",
      coverage: validCoverageDone,
      nextCursor: null,
      recommendations: [validPage2Item],
    },
  };
  await panel.getByRole("button", { name: "Retry older assets" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("valid_page2_recovered.png")).toBeVisible();
  await expect(panel.getByText("valid_page1_bottle.png")).toBeVisible();
  await expect(
    panel.getByText("Older history exhausted", { exact: true }),
  ).toBeVisible();

  // 3. Access loss (401) clears all loaded results immediately.
  nextPayload = {
    status: 200,
    body: {
      readOnly: true,
      organizationId: org.id,
      analysisBasis: "METADATA_HEURISTIC",
      query: "bottle",
      shouldReuseExisting: true,
      guidance: "Restart before 401.",
      coverage: validCoveragePartial,
      nextCursor: "cursor-401",
      recommendations: [validPage1Item],
    },
  };
  await panel.getByRole("button", { name: "Start fresh search" }).click();
  await expect(panel.getByText("valid_page1_bottle.png")).toBeVisible();
  nextPayload = {
    status: 401,
    body: { error: { message: "Please sign in." } },
  };
  await panel.getByRole("button", { name: "Search older assets" }).click();
  await expect(
    panel.getByText("Session expired. Please sign in again."),
  ).toBeVisible();
  await expect(panel.getByText("valid_page1_bottle.png")).toHaveCount(0);
});
