import { expect, test, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.asset.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.invitation.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.membership.deleteMany({ where: { organizationId: { in: orgs } } });
    await db.creditAccount.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length) {
    await db.session.deleteMany({ where: { userId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function signInAs(
  page: Page,
  orgId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "CLIENT",
) {
  const user = await actor(orgId, role);
  users.push(user.id);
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
  return user;
}

async function openOperationsView(page: Page, mobile = false) {
  await page.goto("/");
  if (mobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page
      .locator("#workspace-sidebar")
      .getByRole("button", { name: "Workspace health", exact: true })
      .click();
  } else {
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Workspace health", exact: true })
      .click();
  }
  await expect(
    page.getByRole("heading", { name: "Workspace health", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Legal hold & data freeze",
      exact: true,
    }),
  ).toBeVisible();
}

async function auditContrastInPage(page: Page, selectors: string[]) {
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
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    }
    function contrastRatio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const opaqueFg = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(opaqueFg);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function effectiveBackground(
      element: Element,
    ): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let current: Element | null = element;
      while (current) {
        const bg = parseRgba(getComputedStyle(current).backgroundColor);
        if (bg && bg[3] > 0) chain.push(bg);
        current = current.parentElement;
      }
      let resolved: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of chain.reverse()) {
        resolved = composite(layer, resolved);
      }
      return resolved;
    }

    const findings: Array<{ selector: string; text: string; ratio: number }> =
      [];
    for (const selector of targetSelectors) {
      for (const node of document.querySelectorAll(selector)) {
        const el = node as HTMLElement;
        if (!el.offsetParent && getComputedStyle(el).position !== "fixed") {
          continue;
        }
        const style = getComputedStyle(el);
        const fg = parseRgba(style.color);
        if (!fg) continue;
        const bg = effectiveBackground(el);
        findings.push({
          selector,
          text: (el.textContent || "").trim().slice(0, 48),
          ratio: contrastRatio(fg, bg),
        });
      }
    }
    return findings;
  }, selectors);
}

test("DATA-01G: legal hold freeze, retention dry-run & prune, asset reconcile, paginated/filtered audit trail, and NDJSON export", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Governance Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const owner = await signInAs(page, org.id, "OWNER");

  await db.invitation.create({
    data: {
      organizationId: org.id,
      email: "expired-invite@example.test",
      role: "CREATOR",
      tokenHash: `expired-${randomUUID()}`,
      expiresAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    },
  });

  const orphanAsset = await db.asset.create({
    data: {
      organizationId: org.id,
      name: "orphan-governance.png",
      archivedAt: new Date(),
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: 2048,
      sha256: `sha256-${randomUUID()}`,
      objectKey: `assets/${org.id}/orphan-governance.png`,
      createdBy: owner.id,
    },
  });

  await db.auditLog.createMany({
    data: Array.from({ length: 30 }, (_, idx) => ({
      organizationId: org.id,
      actorId: owner.id,
      action: idx % 2 === 0 ? "team.invited" : "content.approved",
      entityId: `seed-${idx}`,
      detail: { sequence: idx + 1 },
      createdAt: new Date(Date.now() - (idx + 2) * 60_000),
    })),
  });

  await openOperationsView(page);

  await expect(page.getByText("No active hold", { exact: true })).toBeVisible();

  // Hold validation check
  const holdReasonInput = page.getByLabel("Hold reason");
  await holdReasonInput.fill("ab");
  await page.getByRole("button", { name: "Enable legal hold" }).click();
  await expect(
    page.getByText("Hold reason must be between 3 and 500 characters."),
  ).toBeVisible();
  await expect(holdReasonInput).toHaveAttribute("aria-invalid", "true");

  // Enable hold
  await holdReasonInput.fill("Regulatory preservation audit");
  await page.getByLabel("Case reference (optional)").fill("HOLD-2026-99");
  await page.getByRole("button", { name: "Enable legal hold" }).click();

  await expect(
    page.getByText("Legal hold active", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("HOLD-2026-99", { exact: true })).toBeVisible();

  const retentionPreviewBtn = page.getByRole("button", {
    name: "Preview pruning candidates",
  });
  const assetPreviewBtn = page.getByRole("button", {
    name: "Preview orphaned assets",
  });
  await expect(retentionPreviewBtn).toBeDisabled();
  await expect(assetPreviewBtn).toBeDisabled();

  // Release hold validation + release
  const releaseReasonInput = page.getByLabel("Release reason");
  await releaseReasonInput.fill("no");
  await page.getByRole("button", { name: "Release legal hold" }).click();
  await expect(
    page.getByText("Release reason must be between 3 and 500 characters."),
  ).toBeVisible();
  await expect(releaseReasonInput).toHaveAttribute("aria-invalid", "true");

  await releaseReasonInput.fill("Written clearance obtained");
  await page.getByRole("button", { name: "Release legal hold" }).click();
  await expect(page.getByText("No active hold", { exact: true })).toBeVisible();
  await expect(retentionPreviewBtn).toBeEnabled();

  // External legal hold causes HTTP 423 -> UI banner + resync hold panel
  const externalHold = await owner.call(
    `/workspaces/${org.id}/operations/legal-hold`,
    "POST",
    { reason: "External litigation freeze", caseReference: "EXT-423" },
  );
  expect(externalHold.status).toBe(201);
  await retentionPreviewBtn.click();
  await expect(page.getByText(/Retention pruning is locked/i)).toBeVisible();
  await expect(
    page.getByText("Legal hold active", { exact: true }),
  ).toBeVisible();
  await expect(retentionPreviewBtn).toBeDisabled();

  await page.getByLabel("Release reason").fill("External freeze lifted");
  await page.getByRole("button", { name: "Release legal hold" }).click();
  await expect(page.getByText("No active hold", { exact: true })).toBeVisible();

  // Retention dry-run and confirm prune
  await retentionPreviewBtn.click();
  await expect(page.getByText(/Dry-run summary/i)).toBeVisible();
  await expect(page.getByText("Expired invitations: 1")).toBeVisible();
  expect(await db.invitation.count({ where: { organizationId: org.id } })).toBe(
    1,
  );

  await page.getByRole("button", { name: "Prune expired records" }).click();
  const later = await db.invitation.create({
    data: {
      organizationId: org.id,
      email: "later@example.test",
      role: "EDITOR",
      expiresAt: new Date(Date.now() - 3600000),
      tokenHash: randomUUID(),
    },
  });
  await page.getByRole("button", { name: "Confirm permanent prune" }).click();
  await expect(page.getByText(/Retention selection changed/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Confirm permanent prune" }),
  ).toHaveCount(0);
  expect(await db.invitation.count({ where: { organizationId: org.id } })).toBe(
    2,
  );
  await db.invitation.delete({ where: { id: later.id } });
  await retentionPreviewBtn.click();
  await expect(page.getByText("Expired invitations: 1")).toBeVisible();
  await page.getByRole("button", { name: "Prune expired records" }).click();
  await page.getByRole("button", { name: "Confirm permanent prune" }).click();
  await expect(page.getByText(/Pruned \d+ expired record/)).toBeVisible();
  expect(await db.invitation.count({ where: { organizationId: org.id } })).toBe(
    0,
  );

  // Asset reconciliation dry-run and confirm delete
  await assetPreviewBtn.click();
  await expect(
    page.getByText(/orphan-governance\.png · 2\.0 KiB/),
  ).toBeVisible();
  const { id, createdAt, ...upload } = orphanAsset;
  const active = await db.asset.create({
    data: {
      ...upload,
      name: "Fresh upload",
      objectKey: randomUUID(),
      sha256: randomUUID(),
      archivedAt: null,
    },
  });
  await page.getByRole("button", { name: "Delete orphaned assets" }).click();
  await page.getByRole("button", { name: "Confirm asset deletion" }).click();
  await expect(
    page.getByText(/Deleted 1 orphaned archived asset/),
  ).toBeVisible();
  expect(
    await db.asset.findUnique({ where: { id: orphanAsset.id } }),
  ).toBeNull();

  expect(
    await db.asset.findUnique({ where: { id: active.id } }),
  ).not.toBeNull();
  // Audit pagination + aborted load-more recovery
  await expect(page.getByText(/Showing 25 of \d+ audit events/)).toBeVisible();
  const loadMoreBtn = page.getByRole("button", {
    name: "Load more audit events",
  });
  await expect(loadMoreBtn).toBeVisible();

  let abortNextCursor = true;
  const cursorRoute = "**/operations/audit?*cursor=*";
  await page.route(cursorRoute, async (route) => {
    if (abortNextCursor) {
      abortNextCursor = false;
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await loadMoreBtn.click();
  await expect(
    page.getByRole("button", { name: "Retry load more" }),
  ).toBeVisible();
  await expect(loadMoreBtn).toBeEnabled();

  await page.unroute(cursorRoute);
  await loadMoreBtn.click();
  await expect(page.getByText(/Showing \d+ of \d+ audit events/)).toBeVisible();

  // Invalid date validation disables NDJSON export
  const startDateInput = page.getByLabel("Start date (UTC)");
  const endDateInput = page.getByLabel("End date (UTC)");
  await startDateInput.fill("2026-12-31");
  await endDateInput.fill("2026-01-01");
  await page.getByRole("button", { name: "Apply audit filters" }).click();
  await expect(
    page.getByText("Start date must be on or before end date."),
  ).toBeVisible();
  await expect(startDateInput).toHaveAttribute("aria-invalid", "true");
  const exportAuditBtn = page.getByRole("button", {
    name: "Export audit NDJSON",
  });
  await expect(exportAuditBtn).toBeDisabled();

  // Stale response guard during rapid filter transitions
  await startDateInput.fill("");
  await endDateInput.fill("");
  await page.getByLabel("Action filter").fill("content.approved");

  let releaseDelayed: (() => void) | null = null;
  const delayedFirstPromise = new Promise<void>((resolve) => {
    releaseDelayed = resolve;
  });
  let interceptedContentFilter = false;
  await page.route("**/operations/audit?**", async (route) => {
    const url = route.request().url();
    if (url.includes("content.approved") && !interceptedContentFilter) {
      interceptedContentFilter = true;
      await delayedFirstPromise;
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "Apply audit filters" }).click();
  await page.getByLabel("Action filter").fill("team.invited");
  await page.getByRole("button", { name: "Apply audit filters" }).click();

  await expect(page.getByText(/Showing 15 of 15 audit events/)).toBeVisible();
  releaseDelayed?.();
  await page.waitForTimeout(150);
  await page.unroute("**/operations/audit?**");
  await expect(page.getByText(/Showing 15 of 15 audit events/)).toBeVisible();
  const auditTable = page.getByRole("table", {
    name: "Workspace audit log events",
  });
  await expect(auditTable.getByText("content.approved")).toHaveCount(0);

  await page.getByLabel("Action filter").fill("unapplied");
  await expect(exportAuditBtn).toBeDisabled();
  await page.getByLabel("Action filter").fill("team.invited");

  // Verifiable NDJSON compliance download matching SHA-256
  await expect(exportAuditBtn).toBeEnabled();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    exportAuditBtn.click(),
  ]);
  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();
  const rawNdjson = readFileSync(downloadedPath!, "utf8");
  const lines = rawNdjson.trimEnd().split("\n");
  expect(lines.length).toBeGreaterThanOrEqual(3);
  const completeLine = JSON.parse(lines[lines.length - 1]!);
  expect(completeLine.type).toBe("complete");
  const expectedDigest = createHash("sha256")
    .update(lines.slice(0, -1).join("\n") + "\n")
    .digest("hex");
  expect(completeLine.data.sha256).toBe(expectedDigest);
  await db.membership.updateMany({
    where: { userId: owner.id, organizationId: org.id },
    data: { role: "EDITOR" },
  });
  await retentionPreviewBtn.click();
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toBeVisible();
  await expect(auditTable).toHaveCount(0);
  await expect(assetPreviewBtn).toHaveCount(0);
});

test("DATA-01G: light/dark contrast, 320px reflow, 200% zoom, forced-colors, and non-admin role gating", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Governance A11y Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const owner = await signInAs(page, org.id, "OWNER");
  await owner.call(`/workspaces/${org.id}/operations/legal-hold`, "POST", {
    reason: "Accessibility verification freeze",
    caseReference: "A11Y-HOLD",
  });

  await openOperationsView(page);
  const selectors = [
    ".ops-services .pill",
    "[class*='activeHoldPill']",
    "h1",
    "h2",
    "label",
    "button.button",
    "button.button.primary",
    ".inline-notice",
    "th",
    "td",
  ];

  // Light theme contrast
  const lightFindings = await auditContrastInPage(page, selectors);
  expect(lightFindings.length).toBeGreaterThan(0);
  for (const item of lightFindings) {
    expect(
      item.ratio,
      `Light ${item.selector} (${item.text})`,
    ).toBeGreaterThanOrEqual(4.5);
  }

  // Dark theme contrast
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const darkFindings = await auditContrastInPage(page, selectors);
  for (const item of darkFindings) {
    expect(
      item.ratio,
      `Dark ${item.selector} (${item.text})`,
    ).toBeGreaterThanOrEqual(4.5);
  }
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // 320px narrow mobile reflow
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByText("A11Y-HOLD", { exact: true })).toBeVisible();
  const narrowOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(narrowOverflow).toBeLessThanOrEqual(1);
  const scroller = page.getByRole("region", { name: "Scroll audit events" });
  await scroller.focus();
  await scroller.press("ArrowRight");
  await expect
    .poll(() => scroller.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  await expect(scroller).toBeFocused();

  // 200% zoom viewport (640x400)
  await page.setViewportSize({ width: 640, height: 400 });
  const zoomedOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(zoomedOverflow).toBeLessThanOrEqual(1);

  // Forced colors mode check
  await page.emulateMedia({ forcedColors: "active" });
  await expect(
    page.getByRole("button", { name: "Release legal hold" }),
  ).toBeVisible();
  await page.emulateMedia({ forcedColors: "none" });

  // Non-privileged role cannot view Workspace health or call governance endpoints
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, org.id, "EDITOR");
  await page.goto("/");
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Workspace health", exact: true }),
  ).toHaveCount(0);
  const deniedAudit = await page.request.get(
    `/api/workspaces/${org.id}/operations/audit`,
    { headers: { "X-Requested-With": "MarketingOS" } },
  );
  expect(deniedAudit.status()).toBe(403);
});

test("DATA-01H: verified audit NDJSON handles Unicode and empty exports, rejects tampered/truncated/duplicate/wrong-workspace files before saving, cancels on scope edits, handles permission loss, and retries", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Audit Verify Org ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  const owner = await signInAs(page, org.id, "OWNER");

  await db.auditLog.create({
    data: {
      organizationId: org.id,
      actorId: owner.id,
      action: "team.unicode",
      entityId: "u-unicode",
      detail: { greeting: "नमस्ते 🌍 日本語 — café" },
    },
  });

  await openOperationsView(page);

  const actionInput = page.getByLabel("Action filter");
  const applyBtn = page.getByRole("button", { name: "Apply audit filters" });
  const exportBtn = page.getByRole("button", { name: "Export audit NDJSON" });

  // 1. Valid Unicode export passes integrity verification and explains non-authentication
  await actionInput.fill("team.unicode");
  await applyBtn.click();
  await expect(page.getByText("Showing 1 of 1 audit event")).toBeVisible();

  const [unicodeDownload] = await Promise.all([
    page.waitForEvent("download"),
    exportBtn.click(),
  ]);
  const unicodeBytes = readFileSync((await unicodeDownload.path())!, "utf8");
  expect(unicodeBytes).toContain("नमस्ते 🌍 日本語 — café");
  await expect(
    page.getByText(/does not authenticate the sender/i),
  ).toBeVisible();

  // 2. Valid empty result export (0 rows)
  await actionInput.fill("no.such.action");
  await applyBtn.click();
  await expect(page.getByText("Showing 0 of 0 audit events")).toBeVisible();
  const [emptyDownload] = await Promise.all([
    page.waitForEvent("download"),
    exportBtn.click(),
  ]);
  const emptyLines = readFileSync((await emptyDownload.path())!, "utf8")
    .trimEnd()
    .split("\n");
  expect(emptyLines).toHaveLength(2);
  expect(JSON.parse(emptyLines[1]!).data.count).toBe(0);

  // Restore populated filter for tamper checks
  await actionInput.fill("team.unicode");
  await applyBtn.click();
  await expect(page.getByText("Showing 1 of 1 audit event")).toBeVisible();

  let downloadCount = 0;
  const onDownload = () => {
    downloadCount += 1;
  };
  page.on("download", onDownload);

  try {
    // 3. Tampered digest -> no download URL/file created, table preserved, Retry works
    await page.route("**/operations/audit-export**", async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const mutated = body.replace(
        /"sha256":"([a-f0-9]{64})"/i,
        '"sha256":"0000000000000000000000000000000000000000000000000000000000000000"',
      );
      await route.fulfill({ response, body: mutated });
    });

    await exportBtn.click();
    await expect(page.getByText(/SHA-256 mismatch/i)).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Workspace audit log events" }),
    ).toBeVisible();
    expect(downloadCount).toBe(0);

    // Retry cleanly succeeds once unrouted
    await page.unroute("**/operations/audit-export**");
    await page.getByRole("button", { name: "Retry audit export" }).click();
    await expect.poll(() => downloadCount).toBe(1);
    await expect(page.getByText(/1 event/i)).toBeVisible();

    // 4. Truncated, duplicate completion, and wrong workspace are all rejected pre-download
    const tamperPayloads: Array<{
      label: string;
      transform: (b: string) => string;
    }> = [
      {
        label: "truncated",
        transform: (b) => b.split("\n").slice(0, 2).join("\n") + "\n",
      },
      {
        label: "duplicate completion",
        transform: (b) => {
          const lines = b.trimEnd().split("\n");
          return `${lines[0]}\n${lines[1]}\n${lines[2]}\n${lines[2]}\n`;
        },
      },
      {
        label: "wrong workspace",
        transform: (b) =>
          b.replaceAll(org.id, "99999999-9999-4999-8999-999999999999"),
      },
    ];

    for (const scenario of tamperPayloads) {
      await page.route("**/operations/audit-export**", async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        await route.fulfill({
          response,
          body: scenario.transform(body),
        });
      });
      await exportBtn.click();
      await expect(
        page.getByText(/Audit export rejected before saving:/i),
        `Expected rejection banner for ${scenario.label}`,
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Retry audit export" }),
      ).toBeVisible();
      expect(downloadCount).toBe(1);
      await page.unroute("**/operations/audit-export**");
    }

    // 5. Editing filters mid-validation cancels pending download before saving
    let releaseDelayedExport: (() => void) | null = null;
    const exportDelay = new Promise<void>((resolve) => {
      releaseDelayedExport = resolve;
    });
    await page.route("**/operations/audit-export**", async (route) => {
      await exportDelay;
      await route.continue();
    });

    await exportBtn.click();
    await actionInput.fill("changed.while.verifying");
    releaseDelayedExport?.();
    await page.waitForTimeout(200);
    await page.unroute("**/operations/audit-export**");
    expect(downloadCount).toBe(1);

    // 6. Permission loss during export closes workspace health cleanly
    await actionInput.fill("team.unicode");
    await applyBtn.click();
    await expect(page.getByText("Showing 1 of 1 audit event")).toBeVisible();
    await expect(exportBtn).toBeEnabled();
    await db.membership.updateMany({
      where: { userId: owner.id, organizationId: org.id },
      data: { role: "EDITOR" },
    });
    await exportBtn.click();
    await expect(
      page.getByText("Workspace health access is unavailable."),
    ).toBeVisible();
    expect(downloadCount).toBe(1);
  } finally {
    page.off("download", onDownload);
  }
});
