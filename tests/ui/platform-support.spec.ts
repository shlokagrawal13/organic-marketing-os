import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { digest } from "../../packages/core/security";
import { token } from "../../packages/core/security";
import { reserveCredits } from "../../packages/core/credits";

const platformId = process.env.MOS_TEST_PLATFORM_USER_ID!;
const navName = "Platform operations";

async function signIn(page: Page, cookie: string) {
  await page.context().clearCookies();
  await page.context().addCookies([
    {
      name: "mos_session",
      value: cookie,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto("/");
}

async function measureContrastFailures(page: Page, selectors: string[]) {
  return page.evaluate((targetSelectors) => {
    function parseRgba(value: string): [number, number, number, number] | null {
      const match = value
        .trim()
        .match(
          /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
        );
      if (!match) return null;
      return [
        Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        match[4] === undefined ? 1 : Number(match[4]),
      ];
    }
    function composite(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ): [number, number, number, number] {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    }
    function luminance([r, g, b]: [number, number, number, number]) {
      const ch = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    }
    function effectiveBackground(
      el: Element,
    ): [number, number, number, number] {
      const layers: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) layers.unshift(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of layers) {
        out = composite(layer, out);
      }
      return out;
    }

    const failures: Array<{ selector: string; ratio: number; text: string }> =
      [];
    for (const sel of targetSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        const l1 = luminance(fg[3] < 1 ? composite(fg, bg) : fg);
        const l2 = luminance(bg);
        const ratio = Number(
          ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
        );
        const fontSize = Number.parseFloat(style.fontSize);
        const fontWeight = Number.parseInt(style.fontWeight, 10) || 400;
        const minRatio =
          fontSize >= 24 || (fontWeight >= 700 && fontSize >= 18.66)
            ? 3.0
            : 4.5;
        if (ratio < minRatio) {
          failures.push({
            selector: sel,
            ratio,
            text: (el.textContent || "").trim().slice(0, 40),
          });
        }
      }
    }
    return failures;
  }, selectors);
}

const suite = test.extend<{
  fixture: {
    org: string;
    other: string;
    session: string;
    users: string[];
  };
}>({
  fixture: async ({}, use) => {
    expect(platformId).toMatch(/^[0-9a-f-]{36}$/);
    await resetFixtureRateBudget();
    const session = token();
    const org = randomUUID();
    const other = randomUUID();
    const users: string[] = [];
    await db.user.create({
      data: {
        id: platformId,
        name: "Support Reviewer",
        email: `${randomUUID()}@example.test`,
        passwordHash: "no-login",
        verifiedAt: new Date(),
        sessions: {
          create: {
            tokenHash: digest(session),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        },
      },
    });
    try {
      await db.organization.createMany({
        data: [
          { id: org, name: "Trace Studio Alpha" },
          { id: other, name: "Trace Studio Beta" },
        ],
      });
      await use({ org, other, session, users });
    } finally {
      await db.aIJob.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.renderJob.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.mediaGeneration.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.creditReservation.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.creditAccount.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.asset.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.contentItem.deleteMany({
        where: { organizationId: { in: [org, other] } },
      });
      await db.organization.deleteMany({ where: { id: { in: [org, other] } } });
      await db.user.deleteMany({
        where: { id: { in: [platformId, ...users] } },
      });
      await db.$disconnect();
    }
  },
});

suite(
  "SUPPORT-01C: ordinary users stay out while verified platform operators trace jobs from Jobs & Audit with keyboard focus return, pagination, retry, A->B->A cancellation, revocation clearing, contrast, zoom, and 320px reflow",
  async ({ page, fixture }) => {
    test.setTimeout(120_000);
    const { org, other, session, users } = fixture;
    const secret = "ui-secret-" + randomUUID();

    // 1. Ordinary workspace OWNER is barred from Platform Operations & trace API
    const workspaceOwner = await actor(org, "OWNER");
    users.push(workspaceOwner.id);
    await db.user.update({
      where: { id: workspaceOwner.id },
      data: { verifiedAt: new Date() },
    });

    const content = await db.contentItem.create({
      data: {
        organizationId: org,
        title: `Secret Title ${secret}`,
        platform: "YouTube",
        format: "Video",
        hook: secret,
        body: secret,
        status: "APPROVED",
        revision: 2,
        createdBy: platformId,
      },
    });
    await db.contentVersion.create({
      data: {
        contentId: content.id,
        revision: 2,
        snapshot: { secret },
        actorId: platformId,
      },
    });
    const asset = await db.asset.create({
      data: {
        organizationId: org,
        name: `Secret Asset ${secret}`,
        kind: "VIDEO",
        mimeType: "video/mp4",
        bytes: 2048,
        sha256: randomUUID().replaceAll("-", ""),
        objectKey: `${org}/assets/${secret}.mp4`,
        createdBy: platformId,
      },
    });
    const renderJob = await db.renderJob.create({
      data: {
        organizationId: org,
        contentId: content.id,
        contentRevision: 2,
        actorId: platformId,
        requestKey: randomUUID(),
        requestHash: "ui-render-hash",
        snapshot: { secret },
        options: { secret },
        status: "FAILED",
        progress: 40,
        stage: "Render failed",
        totalScenes: 2,
        reusedScenes: 0,
        error: secret,
        outputKey: `${org}/renders/${secret}.mp4`,
        inputs: { create: [{ assetId: asset.id }] },
        createdAt: new Date("2026-12-15T10:00:00.000Z"),
      },
    });

    // Separate workspace for immutable CreditEntry ledger entries (kept until fixture DB teardown)
    const ledgerOrg = await db.organization.create({
      data: { name: "Trace Ledger Studio" },
    });
    await db.creditAccount.create({
      data: { organizationId: ledgerOrg.id, available: 30, reserved: 0 },
    });
    const aiJobAId = randomUUID();
    const resA = await db.creditReservation.create({
      data: {
        organizationId: org,
        reference: `ai:${aiJobAId}`,
        credits: 5,
        state: "REVIEW",
      },
    });
    const ledgerAiJobId = randomUUID();
    const ledgerRes = await db.$transaction((tx) =>
      reserveCredits(tx, ledgerOrg.id, `ai:${ledgerAiJobId}`, 4, platformId),
    );
    await db.aIJob.create({
      data: {
        id: ledgerAiJobId,
        organizationId: ledgerOrg.id,
        actorId: platformId,
        requestKey: randomUUID(),
        task: "content",
        input: { prompt: secret },
        creditReservationId: ledgerRes.id,
        status: "FAILED",
        attempts: 1,
        error: secret,
      },
    });
    await db.aIUsage.create({
      data: {
        organizationId: ledgerOrg.id,
        jobId: ledgerAiJobId,
        provider: "primary",
        model: "fixture-model",
        latencyMs: 120,
        success: false,
        estimatedCostUsd: 0.002,
      },
    });
    await db.aIAgentRun.create({
      data: {
        organizationId: ledgerOrg.id,
        jobId: ledgerAiJobId,
        graphVersion: "v1",
        task: "content",
        frozenContext: {},
        state: "FAILED",
      },
    });
    await db.auditLog.create({
      data: {
        organizationId: ledgerOrg.id,
        actorId: platformId,
        action: "ai.queued",
        entityId: ledgerAiJobId,
      },
    });
    const aiJobA = await db.aIJob.create({
      data: {
        id: aiJobAId,
        organizationId: org,
        actorId: platformId,
        requestKey: randomUUID(),
        task: "strategy",
        input: { prompt: secret },
        creditReservationId: resA.id,
        status: "FAILED",
        attempts: 2,
        error: secret,
        runToken: secret,
        createdAt: new Date("2026-12-15T12:00:00.000Z"),
      },
    });
    const aiJobB = await db.aIJob.create({
      data: {
        organizationId: org,
        actorId: platformId,
        requestKey: randomUUID(),
        task: "content",
        input: { prompt: secret },
        status: "FAILED",
        attempts: 1,
        error: secret,
        runToken: secret,
        createdAt: new Date("2026-12-15T11:00:00.000Z"),
      },
    });
    await db.aIUsage.create({
      data: {
        organizationId: org,
        jobId: aiJobA.id,
        provider: "primary",
        model: "fixture-model",
        latencyMs: 250,
        success: false,
        failureCode: "HTTP_502",
        unknownOutcome: true,
        providerRequestId: secret,
        routingMetadata: { endpoint: secret },
      },
    });
    const mediaJob = await db.mediaGeneration.create({
      data: {
        organizationId: org,
        actorId: platformId,
        requestKey: randomUUID(),
        requestHash: "ui-media-hash",
        request: { kind: "image", prompt: secret, sourceAssetIds: [] },
        configuration: { apiKey: secret },
        state: "UNKNOWN",
        outputKey: `${org}/generated/${secret}.png`,
        quotedCostUsd: 0.1,
        quotedCredits: 2,
        actualCostUsd: null,
        error: secret,
        createdAt: new Date("2026-12-15T09:00:00.000Z"),
      },
    });

    // 22 chronological AI audit entries on aiJobA so UI pagination spans 2 pages (20 + 2)
    await db.auditLog.createMany({
      data: Array.from({ length: 22 }, (_, i) => ({
        organizationId: org,
        actorId: platformId,
        action: i === 0 ? "ai.queued" : `ai.step_${i}`,
        entityId: aiJobA.id,
        detail: { secret },
        createdAt: new Date(Date.UTC(2026, 11, 15, 12, 0, i)),
      })),
    });
    await db.auditLog.createMany({
      data: [
        {
          organizationId: org,
          actorId: platformId,
          action: "render.queued",
          entityId: renderJob.id,
          detail: { secret },
          createdAt: new Date(Date.UTC(2026, 11, 15, 13, 0, 0)),
        },
        {
          organizationId: org,
          actorId: platformId,
          action: "brand.saved",
          entityId: org,
          detail: { secret },
          createdAt: new Date(Date.UTC(2026, 11, 15, 14, 0, 0)),
        },
      ],
    });

    // Workspace OWNER cannot access UI or trace endpoint
    await signIn(page, workspaceOwner.headers.cookie.split("=")[1]);
    await expect(
      page.getByRole("button", { name: navName, exact: true }),
    ).toHaveCount(0);
    const ownerTraceRes = await page.request.get(
      `/api/platform/operations/trace?kind=ai&organizationId=${org}&jobId=${aiJobA.id}`,
    );
    expect(ownerTraceRes.status()).toBe(403);

    // Track all clipboard write attempts & platform writes across browser session (never automatic)
    await page.addInitScript(() => {
      const state = {
        mode: "allow" as "allow" | "deny" | "delayed",
        calls: [] as string[],
        pendingResolve: null as (() => void) | null,
      };
      (window as any).__supportClipboard = state;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText(text: string) {
            state.calls.push(String(text));
            if (state.mode === "deny") {
              return Promise.reject(
                new DOMException(
                  "Clipboard permission denied",
                  "NotAllowedError",
                ),
              );
            }
            if (state.mode === "delayed") {
              return new Promise<void>((resolve) => {
                state.pendingResolve = resolve;
              });
            }
            return Promise.resolve();
          },
        },
      });
    });

    const nonGetPlatformRequests: string[] = [];
    page.on("request", (req) => {
      if (
        req.url().includes("/api/platform/") &&
        req.method().toUpperCase() !== "GET"
      ) {
        nonGetPlatformRequests.push(`${req.method()} ${req.url()}`);
      }
    });

    // Give verified platform admin a regular workspace ANALYST membership so full Workspace shell + theme toggle renders
    await db.membership.create({
      data: { organizationId: org, userId: platformId, role: "ANALYST" },
    });

    // 2. Verified platform admin opens Platform Operations -> Jobs -> keyboard trace open + pagination + Escape focus return
    await signIn(page, session);
    await page.getByRole("button", { name: navName, exact: true }).click();
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: "Platform operations" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Jobs", exact: true }).click();
    await page.getByLabel("Organization ID").fill(org);

    const rowA = main.getByRole("article").filter({ hasText: aiJobA.id });
    const rowB = main.getByRole("article").filter({ hasText: aiJobB.id });
    await expect(rowA).toBeVisible();
    await expect(rowB).toBeVisible();

    const inspectBtnA = rowA.getByRole("button", {
      name: "Inspect trace",
      exact: true,
    });
    await inspectBtnA.focus();
    await inspectBtnA.press("Enter");

    const traceHeading = main.getByRole("heading", {
      name: "Job trace · Text AI",
    });
    await expect(traceHeading).toBeVisible();
    await expect(traceHeading).toBeFocused();
    await expect(main.getByText("Missing linked evidence")).toBeVisible();
    await expect(main.getByText(/HTTP_502/)).toBeVisible();
    await expect(
      main.getByText("Error recorded (raw message withheld)"),
    ).toBeVisible();
    await expect(main).not.toContainText(secret);

    // Audit pagination inside trace (20 on page 1 -> 2 on page 2 -> back to page 1)
    await expect(main.getByText("Correlated audit events (22)")).toBeVisible();
    await page.getByRole("button", { name: "Next audit page" }).click();
    await expect(main.getByText(/Page 2 .*Chronological/)).toBeVisible();
    await expect(main.getByText("ai.step_21")).toBeVisible();
    await page.getByRole("button", { name: "Previous audit page" }).click();
    await expect(main.getByText("ai.queued")).toBeVisible();

    // WCAG contrast (Light & Dark), 200% zoom (640px), 320px narrow mobile, and forced-colors
    const contrastSelectors = [
      "main section h2",
      "main section h3",
      "main section dt",
      "main section dd",
      "main section small",
      "main section .button",
      "main section ul li span",
    ];
    expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);

    await page
      .getByRole("button", { name: "Switch to dark mode", exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await measureContrastFailures(page, contrastSelectors)).toEqual([]);
    await page
      .getByRole("button", { name: "Switch to light mode", exact: true })
      .click();

    await page.setViewportSize({ width: 640, height: 400 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 320, height: 760 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(1);

    await page.emulateMedia({ forcedColors: "active" });
    await expect(traceHeading).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Close trace", exact: true }),
    ).toBeVisible();
    await page.emulateMedia({ forcedColors: "none" });
    await page.setViewportSize({ width: 1280, height: 800 });

    // Escape closes trace and restores keyboard focus to the exact originating row button
    await traceHeading.press("Escape");
    await expect(traceHeading).toHaveCount(0);
    await expect(inspectBtnA).toBeFocused();

    // 3. Delayed A -> B -> A selection cancellation race test
    let releaseB!: () => void;
    const waitB = new Promise<void>((r) => {
      releaseB = r;
    });
    let bIntercepted = false;
    let callsA = 0;

    await page.route("**/api/platform/operations/trace?*", async (route) => {
      const url = new URL(route.request().url());
      const reqJobId = url.searchParams.get("jobId");
      if (reqJobId === aiJobB.id && !bIntercepted) {
        bIntercepted = true;
        await waitB;
        await route.continue().catch(() => {});
        return;
      }
      if (reqJobId === aiJobA.id) {
        callsA += 1;
        if (callsA === 1) {
          // Hold initial A request briefly so B can supersede it cleanly
          await new Promise((r) => setTimeout(r, 150));
          await route.continue().catch(() => {});
          return;
        }
      }
      await route.continue();
    });

    await rowA
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await rowB
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await rowA
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();

    // Wait for latest A to settle, then release delayed B response
    await expect(main.getByText("Correlated audit events (22)")).toBeVisible();
    releaseB();
    await page.waitForTimeout(150);
    await page.unroute("**/api/platform/operations/trace?*");

    // Verify Trace still displays A and never flashed or overwrote with B
    const traceRegion = main.getByRole("region", {
      name: "Job trace · Text AI",
    });
    await expect(traceRegion).toContainText(aiJobA.id);
    await expect(traceRegion).not.toContainText(aiJobB.id);
    await page
      .getByRole("button", { name: "Close trace", exact: true })
      .click();

    // Verify immutable CreditEntry ledger correlation in dedicated ledger workspace
    await page.getByLabel("Organization ID").fill(ledgerOrg.id);
    const ledgerRow = main
      .getByRole("article")
      .filter({ hasText: ledgerAiJobId });
    await ledgerRow
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await expect(main.getByText("Partial history")).toBeVisible();
    await expect(main.getByText(/Reservation Reserved/)).toBeVisible();
    await expect(main.getByText(/Avail -4 · Reserved \+4/)).toBeVisible();
    await page
      .getByRole("button", { name: "Close trace", exact: true })
      .click();
    await page.getByLabel("Organization ID").fill(org);

    // 4. Media unknown cost & retained output trace (never fabricated $0, no outputKey)
    await page.getByLabel("Job queue").selectOption("media");
    const mediaRow = main.getByRole("article").filter({ hasText: mediaJob.id });
    await mediaRow
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await expect(
      main.getByRole("heading", { name: "Job trace · Media generation" }),
    ).toBeVisible();
    await expect(main.getByText(/Actual: Unknown/)).toBeVisible();
    await expect(main.getByText("Present (object key withheld)")).toBeVisible();
    await expect(main).not.toContainText(secret);
    await page
      .getByRole("button", { name: "Close trace", exact: true })
      .click();

    // 5. Lookup by ID unknown (404) & network error Retry recovery (500 -> 200)
    await page
      .getByRole("button", { name: "Investigate job by ID", exact: true })
      .click();
    const lookupForm = main.getByRole("form", { name: "Job trace lookup" });
    await lookupForm.getByLabel("Job kind").selectOption("ai");
    await lookupForm.getByLabel("Organization UUID").fill(org);
    await lookupForm.getByLabel("Job UUID").fill("bad-id");
    const loadBtn = lookupForm.getByRole("button", {
      name: "Load trace",
      exact: true,
    });
    await loadBtn.click();
    await expect(lookupForm.getByRole("alert")).toContainText("valid job UUID");

    await lookupForm.getByLabel("Job UUID").fill(randomUUID());
    await loadBtn.click();
    await expect(main.getByText("Job target not found")).toBeVisible();
    await page
      .getByRole("button", { name: "Return to list", exact: true })
      .click();
    await expect(loadBtn).toBeFocused();

    // Error -> Retry flow
    let failOnce = true;
    await page.route("**/api/platform/operations/trace?*", async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({ status: 500, body: "{}" });
        return;
      }
      await route.continue();
    });
    await lookupForm.getByLabel("Job UUID").fill(aiJobA.id);
    await loadBtn.click();
    await expect(
      main
        .getByRole("alert")
        .filter({ hasText: "Could not load the job trace" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.unroute("**/api/platform/operations/trace?*");
    await expect(
      main.getByRole("heading", { name: "Job trace · Text AI" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Close trace", exact: true })
      .click();

    // 6. Audit log navigation (traceable render event vs non-traceable brand event) & focus return
    await page.getByRole("button", { name: "Audit log", exact: true }).click();
    await page.getByLabel("Organization ID").fill(org);
    const brandAuditRow = main
      .getByRole("article")
      .filter({ hasText: "brand.saved" });
    await expect(brandAuditRow).toBeVisible();
    await expect(
      brandAuditRow.getByRole("button", { name: "Inspect trace" }),
    ).toHaveCount(0);

    const renderAuditRow = main
      .getByRole("article")
      .filter({ hasText: "render.queued" });
    const renderAuditBtn = renderAuditRow.getByRole("button", {
      name: "Inspect trace",
      exact: true,
    });
    await renderAuditBtn.click();
    await expect(
      main.getByRole("heading", { name: "Job trace · Video render" }),
    ).toBeVisible();
    await expect(main.getByText(/matches render job/)).toBeVisible();
    await page
      .getByRole("button", { name: "Close trace", exact: true })
      .click();
    await expect(renderAuditBtn).toBeFocused();

    // 7. SUPPORT-01D: explicit allowlisted support reference copy, zero auto-writes, no stale references, and denied clipboard handling
    await page.getByRole("button", { name: "Jobs", exact: true }).click();
    await page.getByLabel("Organization ID").fill(org);
    const clipRowA = main.getByRole("article").filter({ hasText: aiJobA.id });
    const clipRowB = main.getByRole("article").filter({ hasText: aiJobB.id });

    // No automatic clipboard write happened on browsing/opening traces so far
    expect(
      await page.evaluate(
        () => (window as any).__supportClipboard.calls.length,
      ),
    ).toBe(0);

    await clipRowA
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await expect(
      main.getByRole("heading", { name: "Job trace · Text AI" }),
    ).toBeVisible();
    await expect(main.getByText("Correlated audit events (22)")).toBeVisible();
    expect(
      await page.evaluate(
        () => (window as any).__supportClipboard.calls.length,
      ),
    ).toBe(0);

    await page
      .getByRole("button", { name: "Copy support reference", exact: true })
      .click();
    await expect(
      main.getByText("Copied allowlisted support reference."),
    ).toBeVisible();
    const copiedRef = await page.evaluate(
      () => (window as any).__supportClipboard.calls[0],
    );
    expect(copiedRef).toContain("MOS-SUPPORT-REF v1");
    expect(copiedRef).toContain(`org=${org}`);
    expect(copiedRef).toContain(`job=${aiJobA.id}`);
    expect(copiedRef).toContain("kind=ai");
    expect(copiedRef).toContain("error_recorded=yes");
    expect(copiedRef).not.toContain(secret);
    expect(copiedRef).not.toContain("Trace Studio Alpha");
    expect(copiedRef).not.toContain(platformId);

    // Switching A -> B clears previous reference & confirmation immediately (no stale reference), including delayed async write
    await page.evaluate(() => {
      (window as any).__supportClipboard.mode = "delayed";
    });
    await page
      .getByRole("button", { name: "Copy support reference", exact: true })
      .click();
    await clipRowB
      .getByRole("button", { name: "Inspect trace", exact: true })
      .click();
    await page.evaluate(() => {
      (window as any).__supportClipboard.pendingResolve?.();
    });
    await expect(
      main.getByText("Copied allowlisted support reference."),
    ).toHaveCount(0);
    await expect(main.getByText(new RegExp(`job=${aiJobA.id}`))).toHaveCount(0);

    // Denied clipboard permission shows accessible alert + allowlisted fallback cleanly for B (zero uncaught failure, fits 320px)
    await expect(
      main.getByText("No provider usage attempts recorded for this job."),
    ).toBeVisible();
    await page.evaluate(() => {
      (window as any).__supportClipboard.mode = "deny";
    });
    await page
      .getByRole("button", { name: "Copy support reference", exact: true })
      .click();
    await expect(
      main
        .getByRole("alert")
        .filter({ hasText: "Clipboard permission was denied" }),
    ).toBeVisible();
    await expect(main.getByText(new RegExp(`job=${aiJobB.id}`))).toBeVisible();
    await expect(
      main.getByText("Copied allowlisted support reference."),
    ).toHaveCount(0);
    expect(nonGetPlatformRequests).toEqual([]);

    // 8. Immediate clearing on role/verification revocation (403)
    await db.user.update({
      where: { id: platformId },
      data: { verifiedAt: null },
    });
    await page
      .getByRole("button", { name: "Retry trace", exact: true })
      .click();
    await expect(
      main.getByRole("heading", { name: "Platform operations" }),
    ).toHaveCount(0);
    await expect(main.getByRole("heading", { name: /Job trace/ })).toHaveCount(
      0,
    );
  },
);
