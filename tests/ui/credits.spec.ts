import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { grantCredits, reserveCredits } from "../../packages/core/credits";
import "../support/isolated";

test("credit history shows real ledger entries and stays usable on mobile", async ({
  page,
}) => {
  const headers = { "X-Requested-With": "MarketingOS" };
  const signup = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Credit UI QA",
      email: `credits-${randomUUID()}@example.test`,
      password: "A test password 123456",
    },
  });
  expect(signup.status()).toBe(201);
  const user = (await signup.json()).user;
  const created = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Credit UI workspace", timezone: "Asia/Kolkata" },
  });
  expect(created.status()).toBe(201);
  const org = await created.json();
  const db = new PrismaClient();
  try {
    await db.$transaction(async (tx) => {
      await grantCredits(
        tx,
        org.id,
        12,
        randomUUID(),
        "Synthetic browser verification grant",
        user.id,
      );
      await reserveCredits(tx, org.id, `ui:${randomUUID()}`, 3, user.id);
    });
  } finally {
    await db.$disconnect();
  }
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Credits & usage", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".credits-total")).toHaveText(["9", "3"]);
  await expect(
    page.getByText("Synthetic browser verification grant", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Platform credit adjustment" }),
  ).toHaveCount(0);
  await expect(page.getByText(/Self-hosted mode:/)).toBeVisible();
  await page.getByRole("button", { name: "Refresh credits" }).click();
  await expect(
    page
      .getByRole("table", { name: "Credit history", exact: true })
      .locator("tbody tr"),
  ).toHaveCount(2);
  await page.screenshot({
    path: "test-results/credits-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page
        .locator(".sidebar")
        .evaluate((el) => el.getBoundingClientRect().right),
    )
    .toBeLessThanOrEqual(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/credits-mobile.png",
    fullPage: true,
  });
});

test("reservation paging keeps results on temporary failure and clears them on denial", async ({
  page,
}) => {
  const headers = { "X-Requested-With": "MarketingOS" };
  const signup = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Paging",
      email: `paging-${randomUUID()}@example.test`,
      password: "A test password 123456",
    },
  });
  expect(signup.status()).toBe(201);
  const created = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Credit reservation pages", timezone: "UTC" },
  });
  expect(created.status()).toBe(201);
  const org = await created.json();
  const path = `**/workspaces/${org.id}/credits`;
  const latest = {
    id: randomUUID(),
    state: "RESERVED",
    credits: 4,
    createdAt: new Date().toISOString(),
    reference: "Current hold",
  };
  const older = {
    ...latest,
    id: randomUUID(),
    state: "REVIEW",
    reference: "Earlier hold",
  };
  await page.route(path, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        reservations: [latest],
        nextReservationBefore: latest.id,
      },
    });
  });
  let calls = 0;
  await page.route(path + "/reservations**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("state") === "RESERVED")
      return route.fulfill({ status: 403, json: {} });
    if (!params.has("state")) {
      expect(params.get("before")).toBe(latest.id);
      if (++calls === 1) return route.fulfill({ status: 503, json: {} });
    } else {
      expect(params.get("state")).toBe("REVIEW");
      expect(params.has("before")).toBe(false);
    }
    await route.fulfill({
      json: { reservations: [older], nextReservationBefore: null },
    });
  });
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  const more = page.getByRole("button", { name: "Load older reservations" });
  await more.click();
  await expect(page.getByText(/Could not load reservations/)).toBeVisible();
  await expect(page.getByText(/Current hold/)).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Earlier hold/)).toBeVisible();
  await expect(page.getByText(/Current hold/)).toBeVisible();
  await expect(more).toHaveCount(0);
  const filter = page.getByRole("combobox", { name: "Reservation status" });
  await filter.selectOption("REVIEW");
  await expect(page.getByText(/Current hold/)).toHaveCount(0);
  await expect(page.getByText(/Earlier hold/)).toBeVisible();
  await filter.selectOption("RESERVED");
  await expect(page.getByText(/Credits are unavailable/)).toBeVisible();
  await expect(page.getByText(/Earlier hold/)).toHaveCount(0);
  await expect(page.locator(".credits-total")).toHaveCount(0);
});

for (const kind of ["invoices", "entries"] as const) {
  test(`older ${kind} retry the same page and clear billing on access loss`, async ({
    page,
  }) => {
    const headers = { "X-Requested-With": "MarketingOS" };
    const signup = await page.request.post("/api/auth/register", {
      headers,
      data: {
        name: "History",
        email: `history-${randomUUID()}@example.test`,
        password: "A test password 123456",
      },
    });
    expect(signup.status()).toBe(201);
    const created = await page.request.post("/api/organizations", {
      headers,
      data: { name: "Billing history", timezone: "UTC" },
    });
    expect(created.status()).toBe(201);
    const root = `**/workspaces/${(await created.json()).id}`;
    const invoice = kind === "invoices";
    const firstId = randomUUID(),
      olderId = randomUUID();
    const date = "2025-03-01T00:00:00.000Z";
    const row = (id: string, label: string) =>
      invoice
        ? {
            id,
            status: label,
            periodEnd: date,
            periodStart: date,
            creditsGranted: 1,
          }
        : {
            id,
            kind: "GRANT",
            reason: label,
            availableDelta: 1,
            reservedDelta: 0,
            createdAt: date,
          };
    const urls: string[] = [];
    await page.route(
      root + (invoice ? "/billing/invoices*" : "/credits/entries*"),
      async (route) => {
        const url = new URL(route.request().url());
        if (!url.search)
          return route.fulfill({
            json: {
              items: [row(firstId, "Recent record")],
              nextCursor: invoice ? firstId : null,
              nextBefore: invoice ? date : 51,
            },
          });
        urls.push(url.search);
        if (urls.length === 2)
          return route.fulfill({
            json: {
              items: [row(olderId, "Older record")],
              nextCursor: invoice ? olderId : null,
              nextBefore: invoice ? date : 1,
            },
          });
        return route.fulfill({
          status: urls.length === 1 ? 503 : invoice ? 403 : 401,
          json: { error: { message: "sensitive upstream failure" } },
        });
      },
    );
    await page.goto("/");
    await page
      .getByRole("navigation")
      .getByRole("button", { name: "Credits & usage", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    const more = page.getByRole("button", { name: "Load older " + kind });
    await more.click();
    await expect(
      page.getByText("Could not load older " + kind, { exact: false }),
    ).toBeVisible();
    await expect(page.getByText("Recent record")).toBeVisible();
    await expect(page.getByText("sensitive upstream failure")).toHaveCount(0);
    await more.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Older record")).toBeVisible();
    await expect(page.getByText("Recent record")).toHaveCount(1);
    await more.click();
    await expect(page.getByText(/Credits are unavailable/)).toBeVisible();
    await expect(
      page.getByText(/Recent record|Older record|sensitive upstream failure/),
    ).toHaveCount(0);
    await expect(page.locator(".credits-total")).toHaveCount(0);
    const first = invoice ? "?cursor=" + firstId : "?before=51";
    expect(urls).toEqual([
      first,
      first,
      invoice ? "?cursor=" + olderId : "?before=1",
    ]);
  });
}
