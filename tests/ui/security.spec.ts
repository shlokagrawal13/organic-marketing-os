import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db } from "../support/http";
import { holdExport } from "../support/hold-export";
import { digest, hashPassword, token } from "../../packages/core/security";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgIds: string[] = [];
const userIds: string[] = [];

test.afterAll(async () => {
  if (orgIds.length > 0) {
    await db.organization.deleteMany({ where: { id: { in: orgIds } } });
  }
  if (userIds.length > 0) {
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await db.$disconnect();
});

async function setupSignedInSettings(
  page: Page,
  options: {
    role?: "OWNER" | "ADMIN" | "EDITOR" | "CREATOR" | "ANALYST" | "CLIENT";
    extraSessions?: number;
    password?: string;
  } = {},
) {
  await resetFixtureRateBudget();
  const marker = randomUUID().slice(0, 8);
  const initialPassword =
    options.password ?? `Initial-UI-Secret-${marker}-1234`;
  const passwordHash = await hashPassword(initialPassword);
  const org = await db.organization.create({
    data: { name: `Security UI ${marker}`, timezone: "Asia/Kolkata" },
  });
  orgIds.push(org.id);

  const user = await db.user.create({
    data: {
      name: `Security Tester ${marker}`,
      email: `sec-ui-${marker}@example.test`,
      passwordHash,
      verifiedAt: new Date(),
    },
  });
  userIds.push(user.id);

  await db.membership.create({
    data: {
      organizationId: org.id,
      userId: user.id,
      role: options.role ?? "OWNER",
    },
  });

  const currentRawToken = token();
  const currentSession = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: digest(currentRawToken),
      expiresAt: new Date(Date.now() + 7 * 86400000),
    },
  });

  const peerSessions = [];
  const count = options.extraSessions ?? 0;
  for (let idx = 0; idx < count; idx++) {
    const peer = await db.session.create({
      data: {
        userId: user.id,
        tokenHash: digest(token()),
        createdAt: new Date(Date.now() - (idx + 1) * 60000),
        expiresAt: new Date(Date.now() + 6 * 86400000),
      },
    });
    peerSessions.push(peer);
  }

  await page.context().addCookies([
    {
      name: "mos_session",
      value: currentRawToken,
      domain: "localhost",
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  await page.goto("/");
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();

  const region = page.getByRole("region", {
    name: "Account security",
    exact: true,
  });
  await expect(region).toBeVisible();

  return {
    org,
    user,
    initialPassword,
    currentSession,
    peerSessions,
    region,
  };
}

async function auditContrastInRegion(page: Page, selectors: string[]) {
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
      el: Element,
    ): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) chain.unshift(bg);
        cur = cur.parentElement;
      }
      let result: [number, number, number, number] = [255, 255, 255, 1];
      for (const layer of chain) {
        result = layer[3] >= 1 ? layer : composite(layer, result);
      }
      return result;
    }

    const failures: Array<{
      selector: string;
      text: string;
      ratio: number;
      minRequired: number;
    }> = [];

    for (const sel of targetSelectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        if (
          rect.width === 0 ||
          rect.height === 0 ||
          style.visibility === "hidden" ||
          style.display === "none"
        ) {
          continue;
        }
        const fg = parseRgba(style.color);
        if (!fg || fg[3] === 0) continue;
        const bg = effectiveBackground(node);
        const fontSize = parseFloat(style.fontSize);
        const fontWeight = Number(style.fontWeight) || 400;
        const isLarge =
          fontSize >= 24 || (fontWeight >= 700 && fontSize >= 18.66);
        const minRequired = isLarge ? 3.0 : 4.5;
        const ratio = contrastRatio(fg, bg);
        if (ratio < minRequired) {
          failures.push({
            selector: sel,
            text: (node.textContent || "").trim().slice(0, 40),
            ratio,
            minRequired,
          });
        }
      }
    }
    return failures;
  }, selectors);
}

test("SECURITY-01B: active session listing, single keyboard revocation with focus retention, pagination, and bulk peer revocation", async ({
  page,
}) => {
  test.setTimeout(90000);
  // Seed current + 11 peers = 12 total sessions (exercises Load more pagination at take=10)
  const { user, currentSession, peerSessions, region } =
    await setupSignedInSettings(page, { extraSessions: 11 });

  await expect(region.getByText("12 active sessions")).toBeVisible();
  await expect(region.getByText("Current session")).toBeVisible();
  await expect(region.getByText("This browser")).toBeVisible();
  await expect(region.getByRole("listitem")).toHaveCount(10);

  // Current session row must never present an invalid single-session Revoke button
  const currentItem = region.getByRole("listitem").filter({
    hasText: `ID …${currentSession.id.slice(-6)}`,
  });
  await expect(
    currentItem.getByRole("button", { name: /Revoke/i }),
  ).toHaveCount(0);

  // Load second page via pagination button
  await region.getByRole("button", { name: "Load more sessions" }).click();
  await expect(region.getByRole("listitem")).toHaveCount(12);
  await expect(
    region.getByRole("button", { name: "Load more sessions" }),
  ).toHaveCount(0);

  // Revoke one specific peer session using keyboard Enter and verify focus stays in panel (not dropped to body)
  const targetPeer = peerSessions[0]!;
  const revokeTarget = region.getByRole("button", {
    name: `Revoke session ending ${targetPeer.id.slice(-6)}`,
  });
  await revokeTarget.focus();
  await page.keyboard.press("Enter");

  await expect(
    region.getByText(`Signed out session ending ${targetPeer.id.slice(-6)}.`),
  ).toBeVisible();
  await expect(region.getByText("11 active sessions")).toBeVisible();
  expect(
    await db.session.findUnique({ where: { id: targetPeer.id } }),
  ).toBeNull();

  const focusTagAfterRevoke = await page.evaluate(
    () => document.activeElement?.tagName,
  );
  expect(focusTagAfterRevoke).not.toBe("BODY");
  const refresh = region.getByRole("button", { name: "Refresh sessions" });
  await expect(refresh).toBeFocused();

  // Revoke all other peer sessions cleanly while keeping current session signed in
  await region
    .getByRole("button", { name: "Revoke all other sessions" })
    .click();
  await expect(
    region.getByText("Signed out 10 other active sessions."),
  ).toBeVisible();
  await expect(region.getByText("1 active session")).toBeVisible();
  await expect(
    region.getByRole("button", { name: "Revoke all other sessions" }),
  ).toBeDisabled();

  await expect(refresh).toBeFocused();
  const remaining = await db.session.findMany({ where: { userId: user.id } });
  expect(remaining.length).toBe(1);
  expect(remaining[0]!.id).toBe(currentSession.id);
});

test("SECURITY-01B: password validation with aria-invalid, server 401 handling, cookie rotation, and peer session purge", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { user, initialPassword, currentSession, region } =
    await setupSignedInSettings(page, { extraSessions: 2 });

  const currentInput = region.getByLabel("Current password", { exact: true });
  const newInput = region.getByLabel("New password", { exact: true });
  const confirmInput = region.getByLabel("Confirm new password", {
    exact: true,
  });
  const submitBtn = region.getByRole("button", { name: "Update password" });

  // 1. Short new password triggers aria-invalid only on newPassword
  await currentInput.fill(initialPassword);
  await newInput.fill("too-short");
  await confirmInput.fill("too-short");
  await submitBtn.click();
  await expect(region.getByRole("alert")).toContainText(
    "Use at least 12 characters",
  );
  await expect(newInput).toHaveAttribute("aria-invalid", "true");
  await expect(currentInput).not.toHaveAttribute("aria-invalid", "true");
  await expect(confirmInput).not.toHaveAttribute("aria-invalid", "true");

  // 2. Confirmation mismatch marks confirmPassword aria-invalid
  const nextPassword = `Rotated-UI-Secret-${randomUUID().slice(0, 8)}-5678`;
  await newInput.fill(nextPassword);
  await confirmInput.fill("Mismatch-Password-1234");
  await submitBtn.click();
  await expect(region.getByRole("alert")).toContainText(
    "New password confirmation does not match.",
  );
  await expect(confirmInput).toHaveAttribute("aria-invalid", "true");

  // 3. Wrong current password -> server 401 marks currentPassword aria-invalid
  await currentInput.fill("Wrong-Current-Password-123");
  await newInput.fill(nextPassword);
  await confirmInput.fill(nextPassword);
  await submitBtn.click();
  await expect(region.getByRole("alert")).toContainText(
    "Current password is incorrect.",
  );
  await expect(currentInput).toHaveAttribute("aria-invalid", "true");

  // 4. Valid rotation succeeds, clears inputs, rotates session cookie, and purges peers
  await currentInput.fill(initialPassword);
  await newInput.fill(nextPassword);
  await confirmInput.fill(nextPassword);
  await submitBtn.click();

  await expect(
    region.getByRole("status").filter({ hasText: "Password updated" }),
  ).toContainText(
    "Password updated and current session rotated. Signed out 2 other active sessions.",
  );
  await expect(currentInput).toHaveValue("");
  await expect(newInput).toHaveValue("");
  await expect(confirmInput).toHaveValue("");
  await expect(region.getByText("1 active session")).toBeVisible();

  // Verify old session row is deleted and a rotated session row is now active
  const sessionsInDb = await db.session.findMany({
    where: { userId: user.id },
  });
  expect(sessionsInDb.length).toBe(1);
  expect(sessionsInDb[0]!.id).not.toBe(currentSession.id);

  // Subsequent reload remains authenticated under rotated cookie
  await page.reload();
  await page
    .locator("#workspace-sidebar")
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(
    page
      .getByRole("region", { name: "Account security", exact: true })
      .getByText("1 active session"),
  ).toBeVisible();
});

test("SECURITY-01B: accessible to non-admin roles and passes contrast, 320px reflow, 200% zoom, and forced-colors checks", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { region } = await setupSignedInSettings(page, {
    role: "ANALYST",
    extraSessions: 1,
  });

  // Light-mode contrast inside Account security panel
  const selectors = [
    ".security-panel h3",
    ".security-panel h4",
    ".security-panel .pill",
    ".security-panel .button",
    ".security-panel .button.primary",
    ".security-panel .button.danger",
    ".security-panel label",
    ".security-panel small",
  ];
  expect(await auditContrastInRegion(page, selectors)).toEqual([]);

  // Dark-mode contrast inside Account security panel
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await auditContrastInRegion(page, selectors)).toEqual([]);
  await page.getByRole("button", { name: "Switch to light mode" }).click();

  // 200% zoom on 1280x800 without horizontal overflow
  await page.addStyleTag({ content: ":root { font-size: 32px !important; }" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.addStyleTag({ content: ":root { font-size: 16px !important; }" });

  // 320px mobile reflow without horizontal overflow
  await page.setViewportSize({ width: 320, height: 640 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  // Forced colors keeps explicit focus ring & pill borders
  await page.emulateMedia({ forcedColors: "active" });
  const pillBorder = await region
    .locator(".pill")
    .first()
    .evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(pillBorder).toBe("1px");
});

test("Export access: leaving Settings cancels the personal download and clears the password", async ({
  page,
}) => {
  const { initialPassword } = await setupSignedInSettings(page);
  await holdExport(page, "/auth/personal-export");
  const password = page.getByLabel("Confirm password to export");
  await password.fill(initialPassword);
  await page.getByRole("button", { name: "Download account data" }).click();
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-export-state", "pending");
  await expect(password).toHaveValue("");
  const nav = page.locator("#workspace-sidebar");
  await nav
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await expect(root).toHaveAttribute("data-export-state", "aborted");
  await nav.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(password).toBeEnabled();
  await expect(password).toHaveValue("");
});

test("personal export verifies account and checksum before saving and handles throttling", async ({
  page,
}) => {
  const { user, org, initialPassword } = await setupSignedInSettings(page, {
    role: "CLIENT",
  });
  const input = page.getByLabel("Confirm password to export");
  const download = page.getByRole("button", { name: "Download account data" });
  await input.fill(initialPassword);
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    download.press("Enter"),
  ]);
  expect(saved.suggestedFilename()).toBe("personal-account.ndjson");
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile((await saved.path())!, "utf8");
  expect(raw).toContain(user.email);
  expect(raw).toContain(org.id);
  expect(raw).not.toContain(initialPassword);
  await expect(input).toHaveValue("");
  await input.fill(initialPassword);
  await download.click();
  await expect(
    page.getByText("Wait one minute before retrying."),
  ).toBeVisible();
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.setViewportSize({ width: 320, height: 700 });
  for (const body of [
    raw.replaceAll(user.id, randomUUID()),
    raw.replace(user.email, "changed@example.test"),
  ]) {
    await page.route(
      "**/auth/personal-export",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/x-ndjson",
          body,
        }),
      { times: 1 },
    );
    await input.fill(initialPassword);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/auth/personal-export")),
      download.click(),
    ]);
    await expect(
      page.getByText(
        "Download failed or could not be verified. Retry in one minute.",
      ),
    ).toBeVisible();
    await expect(download).toBeEnabled();
  }
  expect(downloads).toBe(0);
  expect(
    await input.evaluate((el) => el.getBoundingClientRect().right),
  ).toBeLessThanOrEqual(320);
});
