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
    organizationId: org.id,
    id: randomUUID(),
    state: "RESERVED",
    credits: 4,
    createdAt: new Date().toISOString(),
    reference: "Current hold",
  };
  const older = {
    ...latest,
    createdAt: "2020-01-01T00:00:00.000Z",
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
      if (calls === 2)
        return route.fulfill({
          json: {
            organizationId: org.id,
            reservationBefore: latest.id,
            reservationState: null,
            reservations: [
              {
                ...older,
                organizationId: randomUUID(),
                reference: "FOREIGN_HOLD",
              },
            ],
            nextReservationBefore: null,
          },
        });
    } else {
      expect(params.get("state")).toBe("REVIEW");
      expect(params.has("before")).toBe(false);
    }
    await route.fulfill({
      json: {
        organizationId: org.id,
        reservationBefore: params.get("before"),
        reservationState: params.get("state"),
        reservations: [older],
        nextReservationBefore: null,
      },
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
  await more.click();
  await expect(page.getByText(/Could not load reservations/)).toBeVisible();
  await expect(page.getByText("FOREIGN_HOLD", { exact: false })).toHaveCount(0);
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
    const organizationId = (await created.json()).id;
    const root = `**/workspaces/${organizationId}`;
    const invoice = kind === "invoices";
    const firstId = randomUUID(),
      olderId = randomUUID();
    const date = "2025-03-01T00:00:00.000Z";
    const row = (id: string, label: string) =>
      invoice
        ? {
            id,
            status: label,
            organizationId,
            createdAt: date,
            provider: "stripe",
            externalInvoiceId: null,
            amountDue: null,
            amountPaid: null,
            currency: null,
            hostedInvoiceUrl:
              "https://invoice.stripe.com.example.test/untrusted",
            invoicePdfUrl: "https://invoice.stripe.com/i/test/pdf",
            periodEnd: date,
            periodStart: date,
            creditsGranted: 1,
          }
        : {
            id,
            organizationId,
            sequence: id === firstId ? 51 : 1,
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
              organizationId,
              ...(invoice
                ? { cursor: null, nextCursor: firstId }
                : { before: null }),
              items: [row(firstId, "Recent record")],
              nextBefore: invoice ? date : 51,
            },
          });
        urls.push(url.search);
        if (invoice && urls.length === 2)
          return route.fulfill({
            json: {
              organizationId,
              cursor: firstId,
              items: [
                {
                  ...row(olderId, "FOREIGN_INVOICE"),
                  organizationId: randomUUID(),
                },
              ],
              nextCursor: null,
              nextBefore: null,
            },
          });
        if (!invoice && urls.length === 2)
          return route.fulfill({
            json: {
              organizationId,
              before: 51,
              items: [
                {
                  ...row(olderId, "FOREIGN_ENTRY"),
                  organizationId: randomUUID(),
                },
              ],
              nextBefore: null,
            },
          });
        if (urls.length === 3)
          return route.fulfill({
            json: {
              organizationId,
              ...(invoice
                ? { cursor: firstId, nextCursor: olderId }
                : { before: 51 }),
              items: [row(olderId, "Older record")],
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
    if (!invoice) {
      await more.click();
      await expect(
        page.getByText(/Could not load older entries/),
      ).toBeVisible();
      await expect(page.getByText(/FOREIGN_ENTRY/)).toHaveCount(0);
    }
    if (invoice) {
      await more.click();
      await expect(
        page.getByText(/Could not load older invoices/),
      ).toBeVisible();
      await expect(page.getByText("FOREIGN_INVOICE")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Open invoice" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: "Open PDF" }),
      ).toHaveAttribute("href", "https://invoice.stripe.com/i/test/pdf");
    }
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
      first,
      invoice ? "?cursor=" + olderId : "?before=1",
    ]);
  });
}

async function openCreditActions(page: import("@playwright/test").Page) {
  const headers = { "X-Requested-With": "MarketingOS" };
  const signup = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Billing",
      email: `actions-${randomUUID()}@example.test`,
      password: "A test password 123456",
    },
  });
  expect(signup.status()).toBe(201);
  const created = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Credit actions", timezone: "UTC" },
  });
  expect(created.status()).toBe(201);
  const org = (await created.json()).id;
  const root = `**/workspaces/${org}`;
  const reservation = randomUUID();
  await page.route("**/api/platform/access", (route) =>
    route.fulfill({ json: { allowed: true } }),
  );
  await page.route(root + "/billing", (route) =>
    route.fulfill({
      json: { portalConfigured: true, checkoutAvailable: true },
    }),
  );
  await page.route(root + "/credits", (route) =>
    route.fulfill({
      json: {
        organizationId: org,
        reservationBefore: null,
        reservationState: null,
        nextReservationBefore: null,
        available: 87,
        reserved: 5,
        reservations: [
          {
            organizationId: org,
            id: reservation,
            reference: "Private review row",
            state: "REVIEW",
            credits: 5,
            createdAt: "2026-01-01T00:00:00Z",
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  await expect(page.locator(".credits-total")).toHaveText(["87", "5"]);
  return { root, org, reservation };
}

for (const action of ["checkout", "portal", "adjust", "resolve"] as const) {
  test(`credits clear private records and drafts on denied ${action}`, async ({
    page,
  }) => {
    const { root, org, reservation } = await openCreditActions(page);
    const [path, label, status] = (
      {
        checkout: [root + "/billing/checkout", /Choose Starter/, 401],
        portal: [root + "/billing/portal", /Manage billing/, 403],
        adjust: [`**/platform/credits/${org}/adjust`, /Record adjustment/, 403],
        resolve: [
          `**/platform/credits/reservations/${reservation}/resolve`,
          /Resolve reservation/,
          404,
        ],
      } as const
    )[action];
    const keys: string[] = [];
    let release!: () => void;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    await page.route(path, async (route) => {
      expect(route.request().method()).toBe("POST");
      keys.push(route.request().postDataJSON().requestKey);
      if (keys.length === 1) await pending;
      return route.fulfill({
        status: keys.length === 1 ? 503 : status,
        json: {
          error: {
            message:
              keys.length === 1 ? "Temporary failure" : "Private denial detail",
          },
        },
      });
    });
    const amount = page.getByLabel("Credits to add or remove");
    const reason = page.getByLabel("Adjustment reason");
    const review = page.getByLabel("Provider review evidence");
    await amount.fill("3");
    await reason.fill("Private adjustment draft");
    await page.getByLabel("Credits to consume").fill("2");
    await review.fill("Private review evidence");
    const submit = page.getByRole("button", { name: label });
    const consume = page.getByLabel("Credits to consume");
    const inputs = [amount, reason, consume, review];
    await submit.click();
    try {
      await expect.poll(() => keys.length).toBe(1);
      await expect(submit).toBeDisabled();
      for (const input of inputs) await expect(input).toBeDisabled();
    } finally {
      release();
    }
    await expect(page.getByText(/Temporary failure/)).toBeVisible();
    for (const input of inputs) await expect(input).toBeEnabled();
    await expect(amount).toHaveValue("3");
    await expect(consume).toHaveValue("2");
    await expect(review).toHaveValue("Private review evidence");
    await expect(reason).toHaveValue("Private adjustment draft");
    await submit.click();
    await expect(page.getByText(/Credits are unavailable/)).toBeVisible();
    await expect(page.locator(".credits-total")).toHaveCount(0);
    await expect(
      page.getByText(/Private review row|Private denial detail/),
    ).toHaveCount(0);
    await expect(submit).toHaveCount(0);
    expect(keys).toHaveLength(2);
    if (action !== "resolve") {
      expect(keys[0]).toBeTruthy();
      expect(keys[1]).toBe(keys[0]);
    }
    await page.getByRole("button", { name: "Refresh credits" }).click();
    await expect(amount).toHaveValue("");
    await expect(reason).toHaveValue("");
    await expect(review).toHaveValue("");
  });
}

test("leaving credits prevents late portal navigation", async ({ page }) => {
  const { root } = await openCreditActions(page);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(root + "/billing/portal", async (route) => {
    await barrier;
    await route.fulfill({ json: { url: "#stale-portal" } });
  });
  const pending = page.waitForRequest((request) =>
    request.url().endsWith("/billing/portal"),
  );
  await page.getByRole("button", { name: "Manage billing" }).click();
  await pending;
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Command center", exact: true })
    .click();
  await expect(page.locator(".credits-total")).toHaveCount(0);
  const response = page.waitForResponse((res) =>
    res.url().endsWith("/billing/portal"),
  );
  release();
  await (await response).finished();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Credits & usage", exact: true })
    .click();
  await expect(page.locator(".credits-total")).toHaveText(["87", "5"]);
  await expect(page).not.toHaveURL(/stale-portal/);
});

test("credit adjustment retries keep the original payload until a verified history refresh and explicit restart", async ({
  page,
}) => {
  const { org } = await openCreditActions(page);
  const requests: { amount: number; reason: string; requestKey: string }[] = [];
  await page.route(`**/platform/credits/${org}/adjust`, (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({
      status: requests.length === 3 ? 201 : 503,
      json:
        requests.length === 3 ? {} : { error: { message: "Write uncertain" } },
    });
  });
  const amount = page.getByLabel("Credits to add or remove");
  const reason = page.getByLabel("Adjustment reason");
  const submit = page.getByRole("button", { name: "Record adjustment" });
  const restart = page.getByRole("button", { name: /I checked history/ });
  const refresh = page.getByRole("button", { name: "Refresh credits" });
  await amount.fill("5");
  await reason.fill("Original adjustment");
  await submit.click();
  await expect(page.getByText(/Write uncertain/)).toBeVisible();
  await amount.fill("6");
  await expect(submit).toBeDisabled();
  await amount.fill("5");
  await reason.fill("Different adjustment");
  await expect(submit).toBeDisabled();
  await expect(restart).toHaveCount(0);
  await page.getByRole("button", { name: "Restore submitted values" }).click();
  await expect(reason).toHaveValue("Original adjustment");
  await submit.click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(submit).toBeEnabled();
  expect(requests[1]).toEqual(requests[0]);
  await page.route(
    `**/workspaces/${org}/credits/entries`,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "History offline" } },
      }),
    { times: 1 },
  );
  await refresh.click();
  await expect(page.getByText("History offline")).toBeVisible();
  await expect(restart).toHaveCount(0);
  await refresh.click();
  await restart.click();
  await expect(amount).toHaveValue("");
  await expect(reason).toHaveValue("");
  expect(requests).toHaveLength(2);
  await amount.fill("6");
  await reason.fill("Reviewed correction");
  await submit.click();
  await expect(amount).toHaveValue("");
  await expect(refresh).toBeEnabled();
  expect(requests).toHaveLength(3);
  expect(requests[2].requestKey).not.toBe(requests[0].requestKey);
  expect(requests[2].amount).toBe(6);
});

test("platform access downgrade clears adjustment and reservation drafts even when workspace access remains", async ({
  page,
}) => {
  await openCreditActions(page);
  const amount = page.getByLabel("Credits to add or remove");
  const evidence = page.getByLabel("Provider review evidence");
  await amount.fill("5");
  await evidence.fill("Private evidence");
  await page.route(
    "**/api/platform/access",
    (route) => route.fulfill({ json: { allowed: false } }),
    { times: 1 },
  );
  const refresh = page.getByRole("button", { name: "Refresh credits" });
  await refresh.click();
  await expect(amount).toHaveCount(0);
  await expect(evidence).toHaveCount(0);
  await expect(page.locator(".credits-total")).toHaveText(["87", "5"]);
  await refresh.click();
  await expect(amount).toHaveValue("");
  await expect(evidence).toHaveValue("");
});

test("uncertain reservation review cannot change until refresh succeeds", async ({
  page,
}) => {
  const { org, reservation } = await openCreditActions(page);
  const submitted: unknown[] = [];
  await page.route(
    `**/platform/credits/reservations/${reservation}/resolve`,
    (route) => {
      submitted.push(route.request().postDataJSON());
      return route.fulfill({
        status: 503,
        json: { error: { message: "Uncertain response" } },
      });
    },
  );
  const amount = page.getByLabel("Credits to consume");
  const evidence = page.getByLabel("Provider review evidence");
  const submit = page.getByRole("button", { name: "Resolve reservation" });
  const refresh = page.getByRole("button", { name: "Refresh credits" });
  await amount.fill("0");
  await evidence.fill("Reviewed release");
  await submit.click();
  await expect(page.getByText(/Uncertain response/)).toBeVisible();
  await amount.fill("2");
  await expect(submit).toBeDisabled();
  await amount.fill("0");
  await evidence.fill("Different review");
  await expect(submit).toBeDisabled();
  await evidence.fill("Reviewed release");
  await submit.click();
  await expect.poll(() => submitted.length).toBe(2);
  expect(submitted[1]).toEqual(submitted[0]);
  await amount.fill("1");
  await page.route(
    `**/workspaces/${org}/credits/entries`,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "History offline" } },
      }),
    { times: 1 },
  );
  await refresh.click();
  await expect(page.getByText("History offline")).toBeVisible();
  await expect(submit).toBeDisabled();
  await refresh.click();
  await expect(submit).toBeEnabled();
  await expect(amount).toHaveValue("1");
  expect(submitted).toHaveLength(2);
});

for (const action of ["Reservation", "Adjustment"] as const) {
  test(`recorded ${action} hides stale balances and actions when history refresh fails`, async ({
    page,
  }) => {
    const { root, org, reservation } = await openCreditActions(page);
    const isReview = action === "Reservation";
    const path = isReview
      ? `**/platform/credits/reservations/${reservation}/resolve`
      : `**/platform/credits/${org}/adjust`;
    let writes = 0;
    await page.route(path, (route) => {
      writes++;
      return route.fulfill({ status: 201, json: { id: reservation } });
    });
    await page.route(
      root + "/credits/entries",
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: { message: "Private upstream error" } },
        }),
      { times: 1 },
    );
    await page
      .getByLabel(isReview ? "Credits to consume" : "Credits to add or remove")
      .fill("3");
    await page
      .getByLabel(isReview ? "Provider review evidence" : "Adjustment reason")
      .fill("Checked against provider");
    const submit = page.getByRole("button", {
      name: isReview ? "Resolve reservation" : "Record adjustment",
    });
    await submit.click();
    await expect(
      page.getByText(action + " recorded.", { exact: false }),
    ).toBeVisible();
    await expect(page.locator(".credits-total")).toHaveCount(0);
    await expect(
      page.getByText(/Private upstream error|Private review row/),
    ).toHaveCount(0);
    await expect(submit).toHaveCount(0);
    await page.route(root + "/credits", (route) =>
      route.fulfill({
        json: {
          organizationId: org,
          reservationBefore: null,
          reservationState: null,
          nextReservationBefore: null,
          available: isReview ? 89 : 90,
          reserved: isReview ? 0 : 5,
          reservations: [],
        },
      }),
    );
    await page.getByRole("button", { name: "Refresh credits" }).click();
    await expect(page.locator(".credits-total")).toHaveText(
      isReview ? ["89", "0"] : ["90", "5"],
    );
    expect(writes).toBe(1);
  });
}

test("a temporary billing error cannot hide a later credit history denial", async ({
  page,
}) => {
  const { root } = await openCreditActions(page);
  const amount = page.getByLabel("Credits to add or remove");
  await amount.fill("5");
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route(
    root + "/credits/entries",
    async (route) => {
      await gate;
      await route.fulfill({ status: 403, json: { message: "Access denied" } });
    },
    { times: 1 },
  );
  await page.route(
    root + "/billing",
    (route) =>
      route.fulfill({ status: 503, json: { message: "Temporary error" } }),
    { times: 1 },
  );
  const first = page.waitForResponse(
    (r) => r.url().endsWith("/billing") && r.status() === 503,
  );
  const refresh = page.getByRole("button", { name: "Refresh credits" });
  try {
    await refresh.click();
    await (await first).finished();
  } finally {
    release();
  }
  await expect(page.getByText(/Credits are unavailable/)).toBeVisible();
  await expect(page.locator(".credits-total")).toHaveCount(0);
  await expect(amount).toHaveCount(0);
  await refresh.click();
  await expect(amount).toHaveValue("");
});
