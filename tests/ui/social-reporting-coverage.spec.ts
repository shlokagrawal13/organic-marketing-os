import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { db, actor } from "../support/http";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";
import { YOUTUBE_UPLOAD_SCOPE } from "../../apps/web/app/social-channel-helpers";

const orgs: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  try {
    if (orgs.length > 0) {
      await db.organization.deleteMany({ where: { id: { in: orgs } } });
    }
    if (users.length > 0) {
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
  } finally {
    await db.$disconnect();
  }
});

async function setupSession(
  page: Page,
  orgId: string,
  role: "OWNER" | "CLIENT",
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

test("SOCIAL-REPORTING-01 UI: Analytics & Attribution clarify 0 and 51+ linked non-revoked accounts, round-trip CSV/JSON exports, block contradictory responses, and fit 320px", async ({
  page,
}) => {
  test.setTimeout(120000);
  await resetFixtureRateBudget();

  const org = await db.organization.create({
    data: { name: "Reporting Coverage UI Org", timezone: "UTC" },
  });
  orgs.push(org.id);
  await setupSession(page, org.id, "OWNER");

  // 1. Zero-link workspace
  await page.goto("/");
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(
    page.getByText(
      /0 linked channels \(non-revoked, all-time, readiness unverified\)/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Linked social channels \(non-revoked, all-time workspace count\): 0/,
    ),
  ).toBeVisible();

  // 2. Seed 52 linked (20 expired, 32 future) + 5 revoked
  const nowMs = Date.now();
  const h = 60 * 60 * 1000;
  await db.socialConnection.createMany({
    data: [
      ...Array.from({ length: 32 }, (_, i) => ({
        organizationId: org.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `ui-rep-ok-${i}-${randomUUID()}`,
        accountLabel: "UI_REP_PRIVATE_LABEL",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-ui-rep",
        tokenExpiresAt: new Date(nowMs + 72 * h),
        refreshTokenExpiresAt: new Date(nowMs + 30 * 24 * h),
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        organizationId: org.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `ui-rep-exp-${i}-${randomUUID()}`,
        accountLabel: "UI_REP_PRIVATE_LABEL",
        scopes: [],
        accessTokenCiphertext: "enc-ui-rep-exp",
        tokenExpiresAt: new Date(nowMs - h),
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        organizationId: org.id,
        provider: "YOUTUBE" as const,
        externalAccountId: `ui-rep-rev-${i}-${randomUUID()}`,
        accountLabel: "UI_REP_PRIVATE_LABEL",
        scopes: [YOUTUBE_UPLOAD_SCOPE],
        accessTokenCiphertext: "enc-ui-rep-rev",
        revokedAt: new Date(nowMs - h),
      })),
    ],
  });

  await page.reload();
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(
    page.getByText(
      /52 linked channels \(non-revoked, all-time, readiness unverified\)/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      /Linked social channels \(non-revoked, all-time workspace count\): 52/,
    ),
  ).toBeVisible();
  await expect(page.getByText("UI_REP_PRIVATE_LABEL")).toHaveCount(0);

  // Verify Analytics CSV export round-trip includes honest linked disclosure
  const analyticsCsvPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV", exact: true }).click();
  const analyticsDownload = await analyticsCsvPromise;
  const aStream = await analyticsDownload.createReadStream();
  const aChunks: Buffer[] = [];
  if (aStream) {
    for await (const c of aStream) {
      aChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  }
  const aCsv = Buffer.concat(aChunks).toString("utf8");
  expect(aCsv).toContain("active_connections=52");
  expect(aCsv).toContain(
    "connections_scope=linked_non_revoked_all_time_readiness_unverified",
  );
  expect(aCsv).toContain("external_metrics=unavailable");

  // Verify Attribution CSV & JSON export round-trips
  const attrCsvPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export attribution CSV", exact: true })
    .click();
  const attrCsvDownload = await attrCsvPromise;
  const acStream = await attrCsvDownload.createReadStream();
  const acChunks: Buffer[] = [];
  if (acStream) {
    for await (const c of acStream) {
      acChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  }
  const attrCsv = Buffer.concat(acChunks).toString("utf8");
  expect(attrCsv).toContain("linked_non_revoked_channels=52");
  expect(attrCsv).toContain("external_analytics=false");

  const attrJsonPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export attribution JSON", exact: true })
    .click();
  const attrJsonDownload = await attrJsonPromise;
  const ajStream = await attrJsonDownload.createReadStream();
  const ajChunks: Buffer[] = [];
  if (ajStream) {
    for await (const c of ajStream) {
      ajChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
  }
  const attrJson = JSON.parse(Buffer.concat(ajChunks).toString("utf8"));
  expect(attrJson.availability.activeSocialConnections).toBe(52);
  expect(attrJson.availability.externalAnalyticsConnected).toBe(false);
  expect(attrJson.availability.externalCrmConnected).toBe(false);

  // 320px narrow screen check (no horizontal overflow)
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(
    page.getByText(
      /52 linked channels \(non-revoked, all-time, readiness unverified\)/,
    ),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Contradictory overview payload must be rejected before rendering or export
  await page.route(
    `**/workspaces/${org.id}/analytics/overview*`,
    async (route) => {
      const resp = await route.fetch();
      const body = await resp.json();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...body, externalAnalyticsAvailable: true }),
      });
    },
  );
  await page.route(
    `**/workspaces/${org.id}/analytics/attribution/overview*`,
    async (route) => {
      const resp = await route.fetch();
      const body = await resp.json();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...body,
          availability: {
            ...body.availability,
            externalAnalyticsConnected: true,
          },
        }),
      });
    },
  );
  await page.reload();
  await page.getByRole("button", { name: "Performance", exact: true }).click();
  await expect(
    page.getByText(/contradicted read-only or external availability contract/i),
  ).toBeVisible();
  await expect(
    page.getByText(/invalid or contradicted external connector state/i),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export CSV", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Export attribution CSV", exact: true }),
  ).toBeDisabled();
});
