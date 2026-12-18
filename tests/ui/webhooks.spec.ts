import { test, expect, type Page } from "@playwright/test";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { actor, db } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  if (orgs.length > 0) {
    await db.billingEvent.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.renderJob.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.contentItem.deleteMany({
      where: { organizationId: { in: orgs } },
    });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
  }
  if (users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: users } } });
  }
  await db.$disconnect();
});

async function seedWebhookSession(page: Page, orgName: string) {
  await resetFixtureRateBudget();
  const org = await db.organization.create({
    data: { name: orgName, timezone: "Asia/Kolkata" },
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

  return { org, user };
}

async function checkSectionContrast(page: Page, headingText: string) {
  return page.evaluate((targetHeading) => {
    function parseRgba(value: string): [number, number, number, number] | null {
      const m = value
        .trim()
        .match(
          /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/,
        );
      if (!m) return null;
      return [
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        m[4] === undefined ? 1 : Number(m[4]),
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
    function ratio(
      fg: [number, number, number, number],
      bg: [number, number, number, number],
    ) {
      const top = fg[3] < 1 ? composite(fg, bg) : fg;
      const l1 = luminance(top);
      const l2 = luminance(bg);
      return Number(
        ((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2),
      );
    }
    function bgColor(el: Element): [number, number, number, number] {
      const chain: [number, number, number, number][] = [];
      let cur: Element | null = el;
      while (cur) {
        const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
        if (parsed && parsed[3] > 0) chain.push(parsed);
        cur = cur.parentElement;
      }
      let out: [number, number, number, number] = [255, 255, 255, 1];
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        out = composite(chain[i], out);
      }
      return out;
    }

    const heading = Array.from(document.querySelectorAll("h2")).find(
      (h) => h.textContent?.trim() === targetHeading,
    );
    const root = heading?.closest("section") ?? null;
    if (!root) return { checked: 0, failures: ["Missing section root"] };
    const candidates = Array.from(
      root.querySelectorAll("h2, h3, strong, button, th, td"),
    );
    const failures: string[] = [];
    let checked = 0;

    for (const el of candidates) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const fg = parseRgba(style.color);
      if (!fg) continue;
      const bg = bgColor(el);
      const r = ratio(fg, bg);
      checked += 1;
      if (r < 4.5) {
        failures.push(
          `${el.tagName}("${(el.textContent || "").trim().slice(0, 30)}"): ${r}`,
        );
      }
    }
    return { checked, failures };
  }, headingText);
}

test("WEBHOOKS-01A-C: Workspace health displays webhook domain matrix, SSRF/HMAC validator, pagination, CSV BOM export, and a11y", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org, user } = await seedWebhookSession(page, "Webhooks UI Studio");

  const payload = '{"event":"invoice.paid"}';
  await db.billingEvent.create({
    data: {
      provider: "stripe",
      externalId: `evt_ui_${randomUUID()}`,
      type: "=CMD('calc') invoice.paid Café 🚀",
      organizationId: org.id,
      providerCreatedAt: new Date("2026-12-18T00:00:00.000Z"),
      payload: { secretCustomerPii: "ui-wh-secret-email" },
      payloadHash: createHash("sha256").update(payload).digest("hex"),
      status: "PROCESSED",
      applied: true,
    },
  });

  const content = await db.contentItem.create({
    data: {
      organizationId: org.id,
      title: "Webhook Event Video",
      platform: "YouTube",
      format: "Video",
      status: "APPROVED",
      revision: 1,
      scenes: [],
      createdBy: user.id,
    },
  });

  // Seed 11 render events so total = 12 (>10) for pagination coverage
  for (let i = 0; i < 11; i += 1) {
    await db.renderJob.create({
      data: {
        organizationId: org.id,
        contentId: content.id,
        contentRevision: 1,
        actorId: user.id,
        requestKey: `rk-ui-${i}-${randomUUID()}`,
        requestHash: `rh-ui-${i}`,
        snapshot: { secret: "ui-snap" },
        options: { preset: "9:16" },
        status: i === 0 ? "FAILED" : "SUCCEEDED",
        totalScenes: 1,
        completedAt: new Date(Date.now() - i * 60000),
        createdAt: new Date(Date.now() - i * 60000),
      },
    });
  }

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Webhook architecture & signed event inbox",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(panel.locator(".alert.error")).toHaveCount(0);

  // Verify all 5 domains + outbound boundary + secret non-disclosure
  await expect(
    panel.getByText("Payment events", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("Social platform events", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("AI provider callbacks", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("Rendering completion", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("Publishing events", { exact: true }),
  ).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(
    "ui-wh-secret-email",
  );

  // SSRF validator blocks private metadata URL & does not echo signingSecret
  const testSecret = "playwright-secret-key-98765";
  await panel
    .getByLabel("HTTPS destination URL (SSRF check)")
    .fill("https://169.254.169.254/latest/meta-data");
  await panel
    .getByLabel("Signing secret (min 16 chars, never stored or echoed)")
    .fill(testSecret);
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(panel.getByText(/Validator output:/)).toBeVisible();
  await expect(panel.getByText(/BLOCKED/)).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain(testSecret);

  // Pagination & CSV BOM download
  await expect(panel.getByText("Showing 1–10 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Next webhook events" }).click();
  await expect(panel.getByText("Showing 11–12 of 12")).toBeVisible();
  await panel.getByRole("button", { name: "Previous webhook events" }).click();

  const [downloadEvent] = await Promise.all([
    page.waitForEvent("download"),
    panel.getByRole("button", { name: "Export webhooks CSV" }).click(),
  ]);
  const csvPath = await downloadEvent.path();
  expect(csvPath).toBeTruthy();
  const csvBytes = await readFile(csvPath!);
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csvText = csvBytes.subarray(3).toString("utf8");
  expect(csvText).toContain("'=CMD('calc') invoice.paid Café 🚀");

  // Accessibility: Light/Dark contrast >= 4.5:1, forced-colors, and 320px overflow
  await panel.scrollIntoViewIfNeeded();
  const lightContrast = await checkSectionContrast(
    page,
    "Webhook architecture & signed event inbox",
  );
  expect(lightContrast.checked).toBeGreaterThan(5);
  expect(lightContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "dark" });
  const darkContrast = await checkSectionContrast(
    page,
    "Webhook architecture & signed event inbox",
  );
  expect(darkContrast.failures).toEqual([]);

  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await expect(panel).toBeVisible();

  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 320, height: 800 });
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
});

test("WEBHOOKS-01 regression: aborts delayed exports cleanly on domain filter switch and unmount", async ({
  page,
}) => {
  test.setTimeout(90000);
  await seedWebhookSession(page, "Webhook Export Abort Studio");
  const downloads: string[] = [];
  page.on("download", (dl) => downloads.push(dl.suggestedFilename()));

  await page.route("**/webhooks/export*", async (route) => {
    await new Promise((r) => setTimeout(r, 900));
    try {
      await route.continue();
    } catch {
      // Expected abort
    }
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Webhook architecture & signed event inbox",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();

  await panel.getByRole("button", { name: "Export webhooks CSV" }).click();
  await panel
    .getByLabel("Webhook domain filter", { exact: true })
    .selectOption("PAYMENT");
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);

  await expect(
    panel.getByRole("button", { name: "Export webhooks CSV" }),
  ).toBeEnabled();
  await panel.getByRole("button", { name: "Export webhooks CSV" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library", exact: true })
    .click();
  await page.waitForTimeout(1100);
  expect(downloads).toEqual([]);
});

test("WEBHOOKS-01 validator simulator: missing, invalid, expired, and valid synthetic signatures, edit/error invalidation, and late response suppression", async ({
  page,
}) => {
  test.setTimeout(90000);
  const { org } = await seedWebhookSession(
    page,
    "Webhook Simulator Guard Studio",
  );
  const payload = '{"event":"invoice.paid","amount":4200}';
  const key = `evt_sim_${randomUUID()}`;
  const secret = "synth-sim-webhook-secret-1234";

  await db.billingEvent.create({
    data: {
      provider: "stripe",
      externalId: key,
      type: "invoice.paid",
      organizationId: org.id,
      providerCreatedAt: new Date("2026-12-18T00:00:00.000Z"),
      payload: {},
      payloadHash: createHash("sha256").update(payload).digest("hex"),
      status: "PROCESSED",
      applied: true,
    },
  });

  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Workspace health", exact: true })
    .click();

  const panel = page.locator("section", {
    has: page.getByRole("heading", {
      name: "Webhook architecture & signed event inbox",
      exact: true,
    }),
  });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByText(/Simulation only: performs zero outbound network delivery/),
  ).toBeVisible();

  await panel.getByLabel("Idempotency key / external event ID").fill(key);
  await panel
    .getByLabel("Signing secret (min 16 chars, never stored or echoed)")
    .fill(secret);
  await panel.getByLabel("Raw JSON payload").fill(payload);

  // 1. Missing signature & blank timestamp -> missing-signature guard + unchecked original delivery age
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(
    panel.getByText(
      /Not supplied \(missing-signature guard active — unverified\)/,
    ),
  ).toBeVisible();
  await expect(
    panel.getByText(/original delivery age unchecked/i),
  ).toBeVisible();
  await expect(panel.getByText(/IDEMPOTENT_REPLAY/)).toBeVisible();

  // 2. Editing a field immediately invalidates/clears the stale result
  await panel.getByLabel("Verification domain").selectOption("RENDERING");
  await expect(panel.getByText(/Validator output:/)).toHaveCount(0);
  await expect(
    panel.getByText(/uses internal request\/state keys rather than raw-body/),
  ).toBeVisible();

  // Switch back to PAYMENT + test error clears stale result
  await panel.getByLabel("Verification domain").selectOption("PAYMENT");
  await panel.getByLabel("Billing provider (stripe or test)").fill("stripe");
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(panel.getByText(/IDEMPOTENT_REPLAY/)).toBeVisible();

  await panel.getByLabel(/Synthetic delivery timestamp/).fill("not-an-integer");
  await expect(panel.getByText(/Validator output:/)).toHaveCount(0);
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(panel.locator(".alert.error")).toBeVisible();
  await expect(panel.getByText(/Validator output:/)).toHaveCount(0);

  // 3. Invalid synthetic signature (valid synthetic timestamp + wrong 64-hex signature)
  const freshTs = Math.floor(Date.now() / 1000);
  await panel.getByLabel(/Synthetic delivery timestamp/).fill(String(freshTs));
  await panel.getByLabel(/Synthetic signature hex/).fill("0".repeat(64));
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(
    panel.getByText(/INVALID HMAC-SHA256 \(rejected\)/),
  ).toBeVisible();

  // 4. Expired synthetic signature (valid HMAC for old timestamp)
  const expiredTs = freshTs - 900;
  const expiredSig = createHmac("sha256", secret)
    .update(`${expiredTs}.${payload}`)
    .digest("hex");
  await panel
    .getByLabel(/Synthetic delivery timestamp/)
    .fill(String(expiredTs));
  await panel.getByLabel(/Synthetic signature hex/).fill(expiredSig);
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(
    panel.getByText(/VALID HMAC-SHA256 \(expired delivery timestamp\)/),
  ).toBeVisible();
  await expect(panel.getByText(/Expired \(>300s replay window/)).toBeVisible();

  // 5. Valid synthetic signature (within 300s window)
  const validSig = createHmac("sha256", secret)
    .update(`${freshTs}.${payload}`)
    .digest("hex");
  await panel.getByLabel(/Synthetic delivery timestamp/).fill(String(freshTs));
  await panel.getByLabel(/Synthetic signature hex/).fill(validSig);
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect(panel.getByText(/Signature: VALID HMAC-SHA256 ·/)).toBeVisible();
  await expect(panel.getByText(/Within 300s replay window/)).toBeVisible();
  await expect(panel.getByText(/IDEMPOTENT_REPLAY/)).toBeVisible();

  // 6. Delayed response suppressed when edited mid-flight
  let sawDelayed = false;
  await page.route("**/webhooks/verify", async (route) => {
    if (!sawDelayed) {
      sawDelayed = true;
      await new Promise((r) => setTimeout(r, 700));
    }
    await route.continue().catch(() => {});
  });
  await panel
    .getByRole("button", { name: "Verify signature & destination" })
    .click();
  await expect.poll(() => sawDelayed).toBe(true);
  await panel
    .getByLabel("HTTPS destination URL (SSRF check)")
    .fill("https://hooks.example.org/edited-midflight");
  await page.waitForTimeout(850);
  await expect(panel.getByText(/Validator output:/)).toHaveCount(0);
  await page.unroute("**/webhooks/verify");
});
