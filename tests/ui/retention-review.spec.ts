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

async function signInAs(page: Page, orgId: string, role: "OWNER" | "ADMIN") {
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

async function openWorkspaceHealth(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Workspace health", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Retention review & history",
      exact: true,
    }),
  ).toBeVisible();
}

test("Retention review UI: batch vs total counts, optional interval, filtered history, verified download, tamper rejection, draft preservation, and 320px/dark/forced-colors", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: `Retention UI ${randomUUID().slice(0, 6)} नमस्ते` },
  });
  const orgB = await db.organization.create({
    data: { name: `Retention Secondary ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await signInAs(page, orgA.id, "OWNER");
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  // 102 expired invitations to display batch 100 vs total 102
  await db.invitation.createMany({
    data: Array.from({ length: 102 }, (_, idx) => ({
      organizationId: orgA.id,
      email: `ui-exp-${idx}-${randomUUID().slice(0, 6)}@example.test`,
      role: "CREATOR",
      tokenHash: `ui-tok-${randomUUID()}`,
      expiresAt: new Date(Date.now() - (idx + 1) * 60_000),
    })),
  });

  // Seed 24 retention events (> default page 20) + 1 legacy reconcile
  await db.auditLog.createMany({
    data: Array.from({ length: 24 }, (_, idx) => ({
      organizationId: orgA.id,
      actorId: idx === 0 ? randomUUID() : owner.id,
      action:
        idx === 0
          ? "data.assets.reconciled"
          : idx % 2 === 0
            ? "retention.pruned"
            : "data.assets.reconciled",
      entityId: orgA.id,
      createdAt: new Date(Date.now() - (idx + 1) * 60_000),
      detail:
        idx === 0
          ? { prunedCount: 2, estimatedBytes: 2048 } // legacy unscoped + deleted actor
          : idx % 2 === 0
            ? {
                expiredInvitations: 1,
                invalidatedIntents: 0,
                canceledSchedules: 0,
                staleRenders: 0,
                total: 1,
                prunedBy: owner.id,
              }
            : {
                scope: "archived-unreferenced",
                prunedCount: 1,
                estimatedBytes: 1024,
                previewHash: "b".repeat(64),
              },
    })),
  });

  await openWorkspaceHealth(page);
  const section = page.getByRole("region", {
    name: "Retention review & history",
  });

  // Shows batch limit 100 vs total 102 and honest no-automation disclosure
  await expect(section.getByText(/100 batch \/ 102 total/i)).toBeVisible();
  await expect(
    section.getByText(
      /Automated scheduling inactive\. No legal retention period/i,
    ),
  ).toBeVisible();
  await expect(
    section.getByText(/Does not delete stored files/i),
  ).toBeVisible();
  await expect(section.getByText(/Legacy unscoped/i).first()).toBeVisible();
  await expect(section.getByText(/Deleted actor/i).first()).toBeVisible();

  // Optional review interval input triggers read-only status refresh
  const intervalInput = section.getByLabel("Review interval (days, optional)");
  await intervalInput.fill("30");
  await section.getByRole("button", { name: "Apply review interval" }).click();
  await expect(
    section.getByText(/Operator-supplied interval only/i),
  ).toBeVisible();

  // Preserves existing manual cleanup confirmation while refreshing review panel
  await page
    .getByRole("button", { name: "Preview pruning candidates" })
    .click();
  await expect(
    page.getByRole("button", { name: "Prune expired records" }),
  ).toBeVisible();
  await section.getByRole("button", { name: "Refresh review" }).click();
  await expect(
    page.getByRole("button", { name: "Prune expired records" }),
  ).toBeVisible();

  // Pagination: 20 of 24 -> Load more -> 24 of 24
  await expect(section.getByText(/Showing 20 of 24/i)).toBeVisible();
  await section
    .getByRole("button", { name: "Load more retention events" })
    .click();
  await expect(section.getByText(/Showing 24 of 24/i)).toBeVisible();

  // Valid verified NDJSON report download
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    section.getByRole("button", { name: "Download retention report" }).click(),
  ]);
  const rawReport = readFileSync((await download.path())!, "utf8");
  const lines = rawReport.trimEnd().split("\n");
  const complete = JSON.parse(lines.at(-1)!);
  expect(complete.type).toBe("complete");
  expect(complete.data.sha256).toBe(
    createHash("sha256")
      .update(lines.slice(0, -1).join("\n") + "\n")
      .digest("hex"),
  );
  expect(rawReport).not.toContain(owner.id);
  expect(rawReport).not.toContain("b".repeat(64));

  // Tampered report & forbidden key report rejected pre-download
  let downloadCount = 0;
  const onDownload = () => {
    downloadCount += 1;
  };
  page.on("download", onDownload);
  try {
    await page.route(
      "**/operations/retention-review/report**",
      async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        await route.fulfill({
          response,
          body: body.replace(
            /"sha256":"([a-f0-9]{64})"/i,
            '"sha256":"0000000000000000000000000000000000000000000000000000000000000000"',
          ),
        });
      },
    );
    await section
      .getByRole("button", { name: "Download retention report" })
      .click();
    await expect(section.getByText(/SHA-256 mismatch/i)).toBeVisible();
    expect(downloadCount).toBe(0);
    await page.unroute("**/operations/retention-review/report**");

    await page.route(
      "**/operations/retention-review/report**",
      async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        const mutated = body.replace(
          '"readOnly":true',
          '"readOnly":true,"previewHash":"leak"',
        );
        await route.fulfill({ response, body: mutated });
      },
    );
    await section
      .getByRole("button", { name: "Download retention report" })
      .click();
    await expect(section.getByText(/unexpected private field/i)).toBeVisible();
    expect(downloadCount).toBe(0);
    await page.unroute("**/operations/retention-review/report**");

    // Wrong workspace response on filter is rejected cleanly
    await page.route(
      "**/operations/retention-review/history**",
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({
          response,
          json: { ...json, organizationId: orgB.id },
        });
      },
    );
    await section.getByRole("button", { name: "Apply review filters" }).click();
    await expect(
      section.getByText(/Unexpected workspace response/i),
    ).toBeVisible();
    await page.unroute("**/operations/retention-review/history**");
    await section.getByRole("button", { name: "Retry history" }).click();
    await expect(section.getByText(/Showing 20 of 24/i)).toBeVisible();

    // Duplicate click on Download report fires only 1 request while in flight
    let reportHits = 0;
    let releaseReport: (() => void) | null = null;
    const gate = new Promise<void>((r) => {
      releaseReport = r;
    });
    await page.route(
      "**/operations/retention-review/report**",
      async (route) => {
        reportHits += 1;
        await gate;
        await route.abort("failed");
      },
    );
    const dlBtn = section.getByRole("button", {
      name: "Download retention report",
    });
    await dlBtn.click();
    const busyBtn = section.getByRole("button", { name: /Preparing report/i });
    await expect(busyBtn).toBeDisabled();
    await busyBtn.click({ force: true });
    expect(reportHits).toBe(1);
    releaseReport?.();
    await expect(section.getByText(/Unable to download/i)).toBeVisible();
    await page.unroute("**/operations/retention-review/report**");

    // Offline / temporary failure + keyboard retry
    await page.route("**/operations/retention-review/status**", (route) =>
      route.abort("failed"),
    );
    await section.getByRole("button", { name: "Refresh review" }).click();
    const retryStatus = section.getByRole("button", { name: "Retry status" });
    await expect(retryStatus).toBeVisible();
    await page.unroute("**/operations/retention-review/status**");
    await retryStatus.focus();
    await retryStatus.press("Enter");
    await expect(section.getByText(/100 batch \/ 102 total/i)).toBeVisible();

    // 320px narrow mobile + dark mode + forced colors
    await page.setViewportSize({ width: 320, height: 844 });
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.emulateMedia({ forcedColors: "active" });
    await expect(dlBtn).toBeVisible();
    await page.emulateMedia({ forcedColors: "none" });
    await page.getByRole("button", { name: "Switch to light mode" }).click();

    // Workspace switch cancels pending report download
    let releaseStale: (() => void) | null = null;
    const staleGate = new Promise<void>((r) => {
      releaseStale = r;
    });
    await page.route(
      `**/workspaces/${orgA.id}/operations/retention-review/report**`,
      async (route) => {
        await staleGate;
        await route.continue().catch(() => {});
      },
    );
    await dlBtn.click();
    await page.getByLabel("Active workspace").selectOption(orgB.id);
    await expect(page.getByLabel("Active workspace")).toHaveValue(orgB.id);
    releaseStale?.();
    await page.waitForTimeout(150);
    expect(downloadCount).toBe(0);
    await page.unroute(
      `**/workspaces/${orgA.id}/operations/retention-review/report**`,
    );

    // 403/404 access loss clears retention review completely
    await openWorkspaceHealth(page);
    await page.route("**/operations/retention-review/status**", (route) =>
      route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Forbidden" } }),
      }),
    );
    await page
      .getByRole("region", { name: "Retention review & history" })
      .getByRole("button", { name: "Refresh review" })
      .click();
    await expect(
      page.getByText("Workspace health access is unavailable."),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Retention review & history" }),
    ).toHaveCount(0);
    await page.unroute("**/operations/retention-review/status**");
  } finally {
    page.off("download", onDownload);
  }
});
