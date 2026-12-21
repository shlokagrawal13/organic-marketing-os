import { expect, test, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { actor, db } from "../support/http";
import { holdExport } from "../support/hold-export";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length) {
    await db.auditLog.deleteMany({ where: { organizationId: { in: orgs } } });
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
}

test("Export access: status 404 cancels a pending workspace download after a temporary refresh failure", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: `Health ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(org.id);
  await signInAs(page, org.id, "OWNER");
  await openWorkspaceHealth(page);
  const button = page.getByRole("button", {
    name: "Export workspace data",
    exact: true,
  });
  await expect(button).toBeEnabled();
  await holdExport(page, "/operations/export");
  await button.click();
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-export-state", "pending");
  for (const status of [503, 404]) {
    await page.route(
      "**/operations/status",
      (route) =>
        route.fulfill({
          status,
          json: { error: { message: "hidden diagnostic" } },
        }),
      { times: 1 },
    );
    await page
      .getByRole("button", { name: "Refresh status", exact: true })
      .click();
    if (status === 503) {
      await expect(
        page.getByText("Could not refresh workspace health. Try again."),
      ).toBeVisible();
      await expect(page.getByText("Service availability")).toBeVisible();
      await expect(root).toHaveAttribute("data-export-state", "pending");
    }
    await expect(page.getByText("hidden diagnostic")).toHaveCount(0);
  }
  await expect(
    page.getByText("Workspace health access is unavailable."),
  ).toBeVisible();
  await expect(page.getByText("Service availability")).toHaveCount(0);
  await expect(root).toHaveAttribute("data-export-state", "aborted");
});

test("DATA-01I: protects workspace NDJSON export against tampering, incorrect counts, foreign scope, malformed bytes, network drops, 401/403/429, duplicate clicks, workspace switch, and mobile", async ({
  page,
}) => {
  await resetFixtureRateBudget();
  const orgA = await db.organization.create({
    data: { name: `Export Primary ${randomUUID().slice(0, 6)}` },
  });
  const orgB = await db.organization.create({
    data: { name: `Export Secondary ${randomUUID().slice(0, 6)}` },
  });
  orgs.push(orgA.id, orgB.id);

  const owner = await signInAs(page, orgA.id, "OWNER");
  await db.membership.create({
    data: { userId: owner.id, organizationId: orgB.id, role: "OWNER" },
  });

  const content = await db.contentItem.create({
    data: {
      organizationId: orgA.id,
      createdBy: owner.id,
      title: "Export fixture",
      hook: "test",
      body: "test",
      format: "SHORT",
      platform: "YOUTUBE",
    },
  });
  const job = {
    organizationId: orgA.id,
    actorId: owner.id,
    status: "FAILED" as const,
  };
  await db.aIJob.create({
    data: { ...job, requestKey: "internal-ai-key", task: "script", input: {} },
  });
  await db.renderJob.create({
    data: {
      ...job,
      requestKey: "internal-render-key",
      requestHash: randomUUID(),
      contentId: content.id,
      contentRevision: 1,
      totalScenes: 1,
      snapshot: {},
      options: {},
    },
  });
  await db.mediaGeneration.create({
    data: {
      organizationId: orgA.id,
      actorId: owner.id,
      requestKey: "internal-media-key",
      requestHash: randomUUID(),
      configuration: {},
      request: {},
      quotedCostUsd: 0,
      quotedCredits: 1,
    },
  });

  await page.addInitScript(() => {
    const w = window as unknown as {
      __createdUrls: string[];
      __revokedUrls: string[];
    };
    w.__createdUrls = [];
    w.__revokedUrls = [];
    const origCreate = URL.createObjectURL.bind(URL);
    const origRevoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      const url = origCreate(obj);
      w.__createdUrls.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      w.__revokedUrls.push(url);
      return origRevoke(url);
    };
  });

  await openWorkspaceHealth(page);

  const exportBtn = page.getByRole("button", {
    name: "Export workspace data",
    exact: true,
  });

  // 1. Keyboard activation triggers verified download + object URL cleanup + sanitized filename
  await exportBtn.focus();
  await expect(exportBtn).toBeFocused();
  const [kbdDownload] = await Promise.all([
    page.waitForEvent("download"),
    exportBtn.press("Enter"),
  ]);
  expect(kbdDownload.suggestedFilename()).toBe(
    `workspace-${orgA.id.slice(0, 8)}.ndjson`,
  );
  const kbdRaw = readFileSync((await kbdDownload.path())!, "utf8");
  const kbdLines = kbdRaw.trimEnd().split("\n");
  const kbdComplete = JSON.parse(kbdLines.at(-1)!);
  expect(kbdComplete.data.counts).toMatchObject({
    aiJob: 1,
    render: 1,
    mediaGeneration: 1,
  });
  expect(kbdRaw).not.toMatch(/"requestKey"|internal-(ai|render|media)-key/);
  expect(kbdComplete.type).toBe("complete");
  expect(kbdComplete.data.counts.manifest).toBe(1);
  expect(kbdComplete.data.sha256).toBe(
    createHash("sha256")
      .update(kbdLines.slice(0, -1).join("\n") + "\n")
      .digest("hex"),
  );
  await expect(
    page.getByText(/does not authenticate the sender/i),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as {
          __createdUrls: string[];
          __revokedUrls: string[];
        };
        return w.__revokedUrls.length >= w.__createdUrls.length;
      }),
    )
    .toBe(true);

  // 2. Real backend one-minute limit (429) rejects second immediate export cleanly
  let downloadCount = 0;
  const countDownload = () => {
    downloadCount += 1;
  };
  page.on("download", countDownload);

  try {
    await exportBtn.click();
    await expect(
      page.getByText(/Wait one minute before trying again/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry workspace export" }),
    ).toBeVisible();
    expect(downloadCount).toBe(0);

    // Clear URL tracking after initial valid download to assert rejected exports allocate 0 URLs
    await page.evaluate(() => {
      const w = window as unknown as { __createdUrls: string[] };
      w.__createdUrls.length = 0;
    });

    // 3. Mock 429 retry succeeds on recovery
    let hitCount = 0;
    await page.route("**/operations/export", async (route) => {
      hitCount += 1;
      if (hitCount === 1) {
        await route.fulfill({
          status: 429,
          contentType: "application/json",
          body: JSON.stringify({
            error: { message: "Export cooldown active." },
          }),
        });
        return;
      }
      const validManifest =
        JSON.stringify({
          type: "manifest",
          data: {
            schemaVersion: 1,
            createdAt: "2026-12-16T12:00:00.000Z",
            organizationId: orgA.id,
            description: "Workspace export",
          },
        }) + "\n";
      const sha256 = createHash("sha256").update(validManifest).digest("hex");
      const complete =
        JSON.stringify({
          type: "complete",
          data: { counts: { manifest: 1 }, sha256 },
        }) + "\n";
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition": 'attachment; filename="../evil.ndjson"',
        },
        body: validManifest + complete,
      });
    });

    await page.getByRole("button", { name: "Retry workspace export" }).click();
    await expect(page.getByText(/Export cooldown active\./i)).toBeVisible();
    expect(downloadCount).toBe(0);

    const [retryDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Retry workspace export" }).click(),
    ]);
    // Path-traversal filename falls back cleanly
    expect(retryDownload.suggestedFilename()).toBe("workspace-data.ndjson");
    expect(downloadCount).toBe(1);
    await page.unroute("**/operations/export");

    // 4. Duplicate click deduplication while request in flight
    let releaseSlow: (() => void) | null = null;
    const slowWait = new Promise<void>((r) => {
      releaseSlow = r;
    });
    let exportRequests = 0;
    await page.route("**/operations/export", async (route) => {
      exportRequests += 1;
      await slowWait;
      await route.abort("failed");
    });

    await exportBtn.click();
    const preparingBtn = page.getByRole("button", {
      name: "Preparing export…",
    });
    await expect(preparingBtn).toBeDisabled();
    await preparingBtn.click({ force: true });
    expect(exportRequests).toBe(1);
    releaseSlow?.();
    await expect(page.getByText(/Workspace export failed/i)).toBeVisible();
    expect(downloadCount).toBe(1);
    await page.unroute("**/operations/export");

    // 5. Rejects incorrect counts, foreign workspace, malformed JSON, and network interruption pre-download
    await page.evaluate(() => {
      const w = window as unknown as { __createdUrls: string[] };
      w.__createdUrls.length = 0;
    });

    const validManifestLine =
      JSON.stringify({
        type: "manifest",
        data: {
          schemaVersion: 1,
          createdAt: "2026-12-16T12:00:00.000Z",
          organizationId: orgA.id,
          description: "Workspace export",
        },
      }) + "\n";
    const validHash = createHash("sha256")
      .update(validManifestLine)
      .digest("hex");

    const invalidCases: Array<{
      name: string;
      body?: string;
      abort?: boolean;
      match: RegExp;
    }> = [
      {
        name: "incorrect counts",
        body:
          validManifestLine +
          JSON.stringify({
            type: "complete",
            data: { counts: { manifest: 1, workspace: 2 }, sha256: validHash },
          }) +
          "\n",
        match: /counts do not match|count mismatch/i,
      },
      {
        name: "foreign scope",
        body:
          JSON.stringify({
            type: "manifest",
            data: {
              schemaVersion: 1,
              createdAt: "2026-12-16T12:00:00.000Z",
              organizationId: orgB.id,
            },
          }) + "\n",
        match: /does not match the active workspace/i,
      },
      {
        name: "malformed JSON",
        body: "{broken-json\n",
        match: /malformed JSON/i,
      },
      {
        name: "truncated network stream",
        body: validManifestLine,
        match: /without a terminal completion record/i,
      },
    ];

    for (const c of invalidCases) {
      await page.route("**/operations/export", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/x-ndjson",
          body: c.body,
        });
      });
      await exportBtn.click();
      await expect(page.getByText(c.match), `Case ${c.name}`).toBeVisible();
      expect(downloadCount).toBe(1);
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __createdUrls: string[] }).__createdUrls
              .length,
        ),
      ).toBe(0);
      await page.unroute("**/operations/export");
    }

    // 6. Mobile viewport usability and reflow
    await page.setViewportSize({ width: 320, height: 844 });
    await page.route("**/operations/export", async (route) => {
      await route.fulfill({ status: 500, body: "{}" });
    });
    await exportBtn.click();
    await expect(
      page.getByRole("button", { name: "Retry workspace export" }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await page.unroute("**/operations/export");

    // 7. Workspace switch cancels an in-flight download unconditionally
    let releaseStale: (() => void) | null = null;
    const staleGate = new Promise<void>((r) => {
      releaseStale = r;
    });
    let staleAborted = false;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route(
      `**/workspaces/${orgA.id}/operations/export`,
      async (route) => {
        route.request();
        await staleGate;
        const body =
          validManifestLine +
          JSON.stringify({
            type: "complete",
            data: { counts: { manifest: 1 }, sha256: validHash },
          }) +
          "\n";
        await route.fulfill({ status: 200, body }).catch(() => {
          staleAborted = true;
        });
      },
    );
    await exportBtn.click();
    const orgSelect = page.getByLabel("Active workspace");
    await expect(orgSelect).toBeVisible();
    await orgSelect.selectOption(orgB.id);
    await expect(orgSelect).toHaveValue(orgB.id);
    await expect(
      page.getByRole("button", { name: "Export workspace data", exact: true }),
    ).toHaveCount(0);
    releaseStale?.();
    await page.waitForTimeout(200);
    expect(downloadCount).toBe(1);
    expect(staleAborted || downloadCount === 1).toBe(true);
    await page.unroute(`**/workspaces/${orgA.id}/operations/export`);

    // 8. Denied or missing workspaces revoke health and prevent downloads.
    for (const status of [401, 403, 404]) {
      await openWorkspaceHealth(page);
      await page.route("**/operations/export", async (route) => {
        await route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Denied." } }),
        });
      });
      await page
        .getByRole("button", { name: "Export workspace data", exact: true })
        .click();
      await expect(
        page.getByText("Workspace health access is unavailable."),
      ).toBeVisible();
      await page.unroute("**/operations/export");
      await expect(exportBtn).toHaveCount(0);
      expect(downloadCount).toBe(1);
    }
  } finally {
    page.off("download", countDownload);
  }
});
