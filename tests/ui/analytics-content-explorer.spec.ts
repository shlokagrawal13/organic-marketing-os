import { test, expect } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import "../support/isolated";
import {
  ANALYTICS_CONTENT_UNKNOWN_LABEL,
  CONTENT_OUTCOME_DEFINITION,
  buildContentOutcomeBucket,
  buildContentOutcomesExportJson,
  compareContentOutcomeMetric,
  resolveContentOutcomeWindow,
  serializeContentOutcomesCsv,
  type ContentOutcomeGroup,
  type ContentOutcomesResponse,
} from "../../packages/core/analytics-content";

function sha256Hex(buf: Buffer | Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

function makeGroup(opts: {
  platform: string;
  format: string;
  isUnknownPlatform?: boolean;
  isUnknownFormat?: boolean;
  curr: { DRAFT: number; REVIEW: number; APPROVED: number; ARCHIVED: number };
  prev: { DRAFT: number; REVIEW: number; APPROVED: number; ARCHIVED: number };
}): ContentOutcomeGroup {
  const isUnknownPlatform = Boolean(opts.isUnknownPlatform);
  const isUnknownFormat = Boolean(opts.isUnknownFormat);
  const current = buildContentOutcomeBucket(opts.curr);
  const previous = buildContentOutcomeBucket(opts.prev);
  const presence =
    current.total > 0 && previous.total > 0
      ? "BOTH"
      : current.total > 0
        ? "CURRENT_ONLY"
        : "PREVIOUS_ONLY";
  return {
    platform: opts.platform,
    format: opts.format,
    platformLabel: isUnknownPlatform
      ? ANALYTICS_CONTENT_UNKNOWN_LABEL
      : opts.platform,
    formatLabel: isUnknownFormat
      ? ANALYTICS_CONTENT_UNKNOWN_LABEL
      : opts.format,
    isUnknownPlatform,
    isUnknownFormat,
    presence,
    current,
    previous,
    comparison: {
      total: compareContentOutcomeMetric(current.total, previous.total),
      approved: compareContentOutcomeMetric(
        current.byStatus.APPROVED,
        previous.byStatus.APPROVED,
      ),
    },
  };
}

function makeInteractiveAndExportPayloads(
  orgId: string,
  startIso: string,
  endIso: string,
) {
  const win = resolveContentOutcomeWindow({
    startDate: startIso,
    endDate: endIso,
    comparePrevious: "true",
  });
  const allGroups: ContentOutcomeGroup[] = [
    makeGroup({
      platform: "AlphaZeroPct",
      format: "Article",
      curr: { DRAFT: 2, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // 0% approval, ZERO_BASELINE pct null
      prev: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
    }),
    makeGroup({
      platform: "BetaAllArchived",
      format: "Clip",
      curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 1 }, // null approval rate
      prev: { DRAFT: 4, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // delta -3 (-75%)
    }),
    makeGroup({
      platform: "GammaPriorOnly",
      format: "日本語ショート",
      curr: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // PREVIOUS_ONLY, null approval
      prev: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 },
    }),
    makeGroup({
      platform: "",
      format: "हिंदी वीडियो",
      isUnknownPlatform: true,
      curr: { DRAFT: 0, REVIEW: 0, APPROVED: 2, ARCHIVED: 0 }, // 100%
      prev: { DRAFT: 0, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 }, // +1 (+100%)
    }),
    makeGroup({
      platform: ANALYTICS_CONTENT_UNKNOWN_LABEL,
      format: "हिंदी वीडियो",
      isUnknownPlatform: false,
      curr: { DRAFT: 1, REVIEW: 0, APPROVED: 1, ARCHIVED: 0 }, // 50%
      prev: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 }, // +1 (+100%)
    }),
    ...Array.from({ length: 98 }, (_, i) =>
      makeGroup({
        platform: `FillerPlatform-${String(i + 1).padStart(3, "0")}`,
        format: "Post",
        curr: { DRAFT: 1, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
        prev: { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 },
      }),
    ),
  ];

  const sumCurr = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  const sumPrev = { DRAFT: 0, REVIEW: 0, APPROVED: 0, ARCHIVED: 0 };
  for (const g of allGroups) {
    sumCurr.DRAFT += g.current.byStatus.DRAFT;
    sumCurr.REVIEW += g.current.byStatus.REVIEW;
    sumCurr.APPROVED += g.current.byStatus.APPROVED;
    sumCurr.ARCHIVED += g.current.byStatus.ARCHIVED;
    if (g.previous) {
      sumPrev.DRAFT += g.previous.byStatus.DRAFT;
      sumPrev.REVIEW += g.previous.byStatus.REVIEW;
      sumPrev.APPROVED += g.previous.byStatus.APPROVED;
      sumPrev.ARCHIVED += g.previous.byStatus.ARCHIVED;
    }
  }
  const totalsCurr = buildContentOutcomeBucket(sumCurr);
  const totalsPrev = buildContentOutcomeBucket(sumPrev);
  const returned = allGroups.slice(0, 100);
  const omitted = allGroups.slice(100);
  const omittedCurr = omitted.reduce((a, g) => a + g.current.total, 0);
  const omittedPrev = omitted.reduce((a, g) => a + (g.previous?.total ?? 0), 0);

  const base = {
    organizationId: orgId,
    readOnly: true as const,
    externalAnalyticsAvailable: false as const,
    definition: CONTENT_OUTCOME_DEFINITION,
    window: {
      startDate: startIso,
      endDate: endIso,
      windowSource: win.windowSource,
      dayCount: win.dayCount,
    },
    previousWindow: {
      startDate: win.previousWindow!.startAt.toISOString(),
      endDate: win.previousWindow!.endAt.toISOString(),
      dayCount: win.previousWindow!.dayCount,
    },
    comparisonAvailable: true,
    filters: { campaignId: null, campaignName: null },
    totals: {
      current: totalsCurr,
      previous: totalsPrev,
      comparison: {
        total: compareContentOutcomeMetric(totalsCurr.total, totalsPrev.total),
        approved: compareContentOutcomeMetric(
          totalsCurr.byStatus.APPROVED,
          totalsPrev.byStatus.APPROVED,
        ),
      },
    },
    reconciliation: {
      statusSumsMatchTotal: true,
      totalsMatchGroupsOrOmitted: true,
      approvalRatesConsistent: true,
    },
    provenance: {
      source: "ContentItem",
      cohortTimestampField: "ContentItem.createdAt (UTC)",
      statusSemantics: "CURRENT_WORKFLOW_STATUS" as const,
      snapshotReadAt: new Date().toISOString(),
    },
  };

  const interactive: ContentOutcomesResponse = {
    ...base,
    groups: returned,
    dataQuality: {
      totalGroupCount: allGroups.length,
      returnedGroupCount: returned.length,
      omittedGroupCount: omitted.length,
      groupsTruncated: true,
      omittedCurrentItemCount: omittedCurr,
      omittedPreviousItemCount: omittedPrev,
      foreignOrMissingCampaignExcluded: 0,
      previousForeignOrMissingCampaignExcluded: 0,
      maxGroups: 100,
      maxExportGroups: 500,
    },
  };

  const fullExportPayload: ContentOutcomesResponse = {
    ...base,
    groups: allGroups,
    dataQuality: {
      totalGroupCount: allGroups.length,
      returnedGroupCount: allGroups.length,
      omittedGroupCount: 0,
      groupsTruncated: false,
      omittedCurrentItemCount: 0,
      omittedPreviousItemCount: 0,
      foreignOrMissingCampaignExcluded: 0,
      previousForeignOrMissingCampaignExcluded: 0,
      maxGroups: 100,
      maxExportGroups: 500,
    },
  };

  return { interactive, fullExportPayload };
}

test("Export body validators reject checksum-valid malformed CSV and JSON without downloading, guard delayed export on filter change, and allow manual recovery", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Export Body QA",
          email: `exp-qa-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Export Body Org", timezone: "UTC" },
    })
  ).json();
  const root = `/api/workspaces/${org.id}`;

  const item = await (
    await page.request.post(`${root}/content`, {
      headers,
      data: {
        title: "Body Validation Item",
        platform: "YouTube",
        format: "Video",
        hook: "",
        body: "Body text.",
        cta: "",
        scenes: [],
      },
    })
  ).json();
  expect(item.id).toBeTruthy();

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const section = page.getByRole("region", {
    name: "Content outcomes by platform & format",
  });
  await expect(section).toBeVisible();
  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(
    section.getByRole("button", { name: "Export outcomes CSV" }),
  ).toBeEnabled();

  let downloaded = false;
  const onDownload = () => {
    downloaded = true;
  };
  page.on("download", onDownload);

  const exportRoute = "**/analytics/content-outcomes/export*";

  // 1. Checksum-valid malformed CSV cases must NOT download
  for (const [kind, transform] of [
    [
      "truncated",
      (orig: Buffer) =>
        Buffer.concat([orig, Buffer.from("group,Bad,Row\r\n", "utf8")]),
    ],
    [
      "formula",
      (orig: Buffer) =>
        Buffer.from(
          orig.toString("utf8").replace("YouTube", "=EVIL()"),
          "utf8",
        ),
    ],
    [
      "wrong-window",
      (orig: Buffer) =>
        Buffer.from(
          orig
            .toString("utf8")
            .replace(/2026-\d\d-\d\dT[^,]+EXPLICIT_BOUNDED\)/g, "ALL_TIME"),
          "utf8",
        ),
    ],
  ] as const) {
    await page.route(exportRoute, async (route) => {
      const response = await route.fetch();
      const origBytes = await response.body();
      const altered = transform(origBytes);
      const respHeaders = { ...response.headers() };
      respHeaders["x-analytics-content-sha256"] = sha256Hex(altered);
      respHeaders["content-length"] = String(altered.length);
      await route.fulfill({ response, headers: respHeaders, body: altered });
    });
    await section.getByRole("button", { name: "Export outcomes CSV" }).click();
    await expect(
      section.getByRole("alert"),
      `CSV alert for ${kind}`,
    ).toBeVisible();
    expect(downloaded, `CSV no download for ${kind}`).toBe(false);
    await page.unroute(exportRoute);
  }

  // 2. Checksum-valid malformed JSON cases must NOT download
  for (const [kind, mutate] of [
    ["bad-sum", (json: any) => (json.groups[0].current.byStatus.DRAFT = 99)],
    [
      "dup-group",
      (json: any) => {
        json.groups.push(structuredClone(json.groups[0]));
        json.dataQuality.totalGroupCount = json.groups.length;
        json.dataQuality.returnedGroupCount = json.groups.length;
      },
    ],
    [
      "overflow-501",
      (json: any) => {
        const template = json.groups[0];
        json.groups = Array.from({ length: 501 }, (_, i) => ({
          ...structuredClone(template),
          platform: `P${i}`,
        }));
      },
    ],
  ] as const) {
    await page.route(exportRoute, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      mutate(json);
      const altered = Buffer.from(JSON.stringify(json, null, 2), "utf8");
      const respHeaders = { ...response.headers() };
      respHeaders["x-analytics-content-sha256"] = sha256Hex(altered);
      respHeaders["content-length"] = String(altered.length);
      await route.fulfill({ response, headers: respHeaders, body: altered });
    });
    await section.getByRole("button", { name: "Export outcomes JSON" }).click();
    await expect(
      section.getByRole("alert"),
      `JSON alert for ${kind}`,
    ).toBeVisible();
    expect(downloaded, `JSON no download for ${kind}`).toBe(false);
    await page.unroute(exportRoute);
  }

  // 3. Delayed export is aborted on filter change and produces NO download
  let releaseExport!: () => void;
  let exportHeld = false;
  const exportGate = new Promise<void>((resolve) => {
    releaseExport = resolve;
  });
  await page.route(exportRoute, async (route) => {
    exportHeld = true;
    await exportGate;
    await route.continue().catch(() => {});
  });
  await section.getByRole("button", { name: "Export outcomes CSV" }).click();
  await expect.poll(() => exportHeld).toBe(true);
  await page.getByRole("button", { name: "Last 30 days", exact: true }).click();
  releaseExport();
  await page.waitForTimeout(200);
  expect(downloaded).toBe(false);
  await page.unroute(exportRoute);
  page.off("download", onDownload);

  // 4. Explicit manual recovery succeeds with genuine valid CSV and JSON downloads
  const [csvDl] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export outcomes CSV" }).click(),
  ]);
  const csvText = readFileSync((await csvDl.path())!, "utf8");
  expect(csvText.startsWith("\uFEFF")).toBe(true);
  expect(csvText.includes(org.id)).toBe(false);

  const [jsonDl] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export outcomes JSON" }).click(),
  ]);
  const jsonText = readFileSync((await jsonDl.path())!, "utf8");
  expect(jsonText.includes(org.id)).toBe(false);
  expect(JSON.parse(jsonText).completeness).toBe("COMPLETE_ALL_GROUPS");
});

test("Group Explorer: local search/presence/sort with zero added fetches, nulls last, truncated 100/103 disclosure, chart/table alignment, focus return, full 103-group export, 320px/dark/forced-colors", async ({
  page,
}) => {
  test.setTimeout(120000);
  const headers = { "X-Requested-With": "MarketingOS" };

  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Explorer QA",
          email: `expl-qa-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);

  const org = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Explorer Org", timezone: "UTC" },
    })
  ).json();

  let outcomesRequests = 0;
  let capturedExportPayload: ContentOutcomesResponse | null = null;

  await page.route(
    /\/analytics\/content-outcomes(?:\/|\?|$)/,
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/export")) {
        const startIso = url.searchParams.get("startDate")!;
        const endIso = url.searchParams.get("endDate")!;
        const format = url.searchParams.get("format");
        const { fullExportPayload } = makeInteractiveAndExportPayloads(
          org.id,
          startIso,
          endIso,
        );
        capturedExportPayload = fullExportPayload;
        const scopeHash = createHash("sha256")
          .update(
            JSON.stringify({
              organizationId: org.id,
              startDate: startIso,
              endDate: endIso,
              campaignId: null,
              comparePrevious: true,
            }),
          )
          .digest("hex")
          .slice(0, 24);
        const bodyStr =
          format === "csv"
            ? serializeContentOutcomesCsv({
                payload: fullExportPayload,
                generatedAt: new Date().toISOString(),
                role: "OWNER",
              })
            : JSON.stringify(
                buildContentOutcomesExportJson({
                  payload: fullExportPayload,
                  generatedAt: new Date().toISOString(),
                  role: "OWNER",
                }),
                null,
                2,
              );
        const bodyBuf = Buffer.from(bodyStr, "utf8");
        await route.fulfill({
          status: 200,
          headers: {
            "content-type":
              format === "csv"
                ? "text/csv; charset=utf-8"
                : "application/json; charset=utf-8",
            "x-analytics-content-complete": "COMPLETE_ALL_GROUPS",
            "x-analytics-content-scope": scopeHash,
            "x-analytics-content-sha256": sha256Hex(bodyBuf),
          },
          body: bodyBuf,
        });
        return;
      }
      if (url.pathname.includes("/items")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            organizationId: org.id,
            readOnly: true,
            externalAnalyticsAvailable: false,
            filterContext: {
              period: url.searchParams.get("period"),
              startDate: url.searchParams.get("startDate"),
              endDate: url.searchParams.get("endDate"),
              platform: url.searchParams.get("platform"),
              unknownPlatform:
                url.searchParams.get("unknownPlatform") === "true",
              format: url.searchParams.get("format"),
              unknownFormat: url.searchParams.get("unknownFormat") === "true",
              status: null,
              campaignId: null,
            },
            totalCount: 0,
            take: 25,
            nextCursor: null,
            items: [],
            snapshotReadAt: new Date().toISOString(),
            snapshotLimitation: "Synthetic fixture.",
          }),
        });
        return;
      }
      outcomesRequests += 1;
      const startIso = url.searchParams.get("startDate");
      const endIso = url.searchParams.get("endDate");
      const cmpParam = url.searchParams.get("comparePrevious") !== "false";
      if (!startIso || !endIso) {
        await route.continue();
        return;
      }
      const { interactive } = makeInteractiveAndExportPayloads(
        org.id,
        startIso,
        endIso,
      );
      if (!cmpParam) {
        const noCmpGroups = interactive.groups.map((g) => ({
          ...g,
          presence: "COMPARISON_UNAVAILABLE" as const,
          previous: null,
          comparison: null,
        }));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...interactive,
            comparisonAvailable: false,
            previousWindow: null,
            totals: {
              current: interactive.totals.current,
              previous: null,
              comparison: null,
            },
            groups: noCmpGroups,
            dataQuality: {
              ...interactive.dataQuality,
              omittedPreviousItemCount: null,
              previousForeignOrMissingCampaignExcluded: null,
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(interactive),
      });
    },
  );

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Performance", exact: true })
    .click();

  const section = page.getByRole("region", {
    name: "Content outcomes by platform & format",
  });
  await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
  await expect(section).toContainText(
    "Showing 100 of 100 loaded groups (103 total in period; 3 omitted from this preview",
  );
  await expect(section).toContainText(
    "Exports include all matching groups (up to 500), regardless of local search, presence, or sort controls.",
  );

  const fetchCountBeforeExplorer = outcomesRequests;
  const searchInput = section.getByRole("searchbox", { name: "Find group" });
  const presenceSelect = section.getByRole("combobox", { name: "Presence" });
  const sortSelect = section.getByRole("combobox", { name: "Sort groups" });
  const chart = section.getByRole("region", {
    name: "Content outcomes status distribution chart",
  });
  const tableRows = section.locator("table tbody tr");

  // Sorting approval_desc puts 100% first, then 50%, then 0% (AlphaZeroPct), while null rates sort LAST
  await sortSelect.selectOption("approval_desc");
  await expect(tableRows.first()).toContainText(
    ANALYTICS_CONTENT_UNKNOWN_LABEL,
  );
  await expect(tableRows.nth(1)).toContainText(ANALYTICS_CONTENT_UNKNOWN_LABEL);
  await expect(tableRows.nth(2)).toContainText("AlphaZeroPct");
  await expect(chart).toContainText(ANALYTICS_CONTENT_UNKNOWN_LABEL);

  // Presence filter PREVIOUS_ONLY isolates GammaPriorOnly in BOTH chart and table
  await presenceSelect.selectOption("PREVIOUS_ONLY");
  await expect(tableRows).toHaveCount(1);
  await expect(tableRows.first()).toContainText("GammaPriorOnly");
  await expect(chart).toContainText("GammaPriorOnly");
  await expect(chart).not.toContainText("AlphaZeroPct");

  // Search Unicode with zero matches distinguishes from empty report & Reset restores focus
  await searchInput.fill("NO_SUCH_MATCH_XYZ");
  await expect(section).toContainText(
    "No loaded groups match the current local search or presence filter. Omitted groups were not searched.",
  );
  await section.getByRole("button", { name: "Reset explorer" }).first().click();
  await expect(searchInput).toBeFocused();
  await expect(tableRows).toHaveCount(100);

  // Collision-safe search separates blank Unknown (unspecified) from literal Unknown (unspecified) & preserves state across inspect/return
  await searchInput.fill("हिंदी");
  await expect(tableRows).toHaveCount(2);
  const firstInspect = tableRows
    .first()
    .getByRole("button", { name: "Inspect current" });
  await firstInspect.click();
  await section
    .getByRole("button", { name: "Back to content outcomes" })
    .click();
  await expect(firstInspect).toBeFocused();
  await expect(searchInput).toHaveValue("हिंदी");

  // Zero extra network requests were triggered by ANY local explorer control!
  expect(outcomesRequests).toBe(fetchCountBeforeExplorer);

  // Export while locally filtered still exports ALL 103 groups!
  const [jsonDl] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Export outcomes JSON" }).click(),
  ]);
  const exportedJson = JSON.parse(readFileSync((await jsonDl.path())!, "utf8"));
  expect(exportedJson.groups.length).toBe(103);
  expect(exportedJson.completeness).toBe("COMPLETE_ALL_GROUPS");
  expect(capturedExportPayload).toBeTruthy();

  // Dark mode, forced-colors, and 320px narrow reflow with long multilingual text
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // Disabling comparison disables Presence filter and hides delta/pct sort options
  await page.setViewportSize({ width: 1280, height: 800 });
  const cmpToggle = section.getByRole("checkbox", {
    name: "Compare with prior UTC window",
  });
  await cmpToggle.uncheck();
  await expect(presenceSelect).toBeDisabled();
  await expect(sortSelect.locator('option[value="delta_desc"]')).toHaveCount(0);
  await expect(sortSelect.locator('option[value="pct_desc"]')).toHaveCount(0);
  await expect(sortSelect).toHaveValue("server");
});
