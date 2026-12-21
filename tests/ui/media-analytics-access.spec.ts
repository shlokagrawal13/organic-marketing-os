import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import "../support/isolated";
import { refreshWithDelayedDenial } from "../support/mixed-denial";
import { resetFixtureRateBudget } from "../support/fixture-rate-budget";

async function workspace(page: Page) {
  await resetFixtureRateBudget();
  const headers = { "X-Requested-With": "MarketingOS" };
  const signup = await page.request.post("/api/auth/register", {
    headers,
    data: {
      name: "Access QA",
      email: randomUUID() + "@example.test",
      password: "Isolated test password 123",
    },
  });
  expect(signup.status()).toBe(201);
  const created = await page.request.post("/api/organizations", {
    headers,
    data: { name: "Access QA", timezone: "UTC" },
  });
  expect(created.status()).toBe(201);
  return "/api/workspaces/" + (await created.json()).id;
}

async function openMedia(page: Page, attach: boolean) {
  const root = await workspace(page);
  const path = root + "/media-generations";
  const id = randomUUID();
  await page.route("**" + path + "/status", (r) =>
    r.fulfill({
      json: {
        workerOnline: true,
        storageConfigured: true,
        billingMode: "credits",
        models: [
          {
            kind: "image",
            model: "synthetic-image-1",
            estimatedCostUsd: 0.04,
            credits: 4,
            options: {
              sizes: ["1024x1024"],
              qualities: ["medium"],
              backgrounds: ["opaque"],
            },
          },
        ],
      },
    }),
  );
  await page.route("**" + path + "?take=50", (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id,
            state: attach ? "SUCCEEDED" : "QUEUED",
            actualCostUsd: attach ? 0.04 : null,
            request: {
              kind: "image",
              model: "synthetic-image-1",
              prompt: "Private job title",
              target: attach
                ? {
                    revision: 1,
                    contentId: randomUUID(),
                    sceneId: randomUUID(),
                  }
                : undefined,
            },
            createdAt: "2026-12-20T00:00:00Z",
            quotedCredits: 4,
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Asset library", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Generate with AI", exact: true })
    .click();
  await expect(
    page.getByText("Private job title", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Describe your media")
    .fill("Private draft for an owned image");
  await page
    .getByLabel("Generation rights note")
    .fill("Private draft evidence");
  await page
    .getByRole("checkbox", { name: /I have the rights and consent/ })
    .check();
  await page.getByRole("checkbox", { name: /I accept this estimate/ }).check();
  return { path, id };
}
for (const action of ["refresh", "create", "cancel", "attach"] as const) {
  test(
    "media access loss clears jobs and private drafts on " + action,
    async ({ page }) => {
      const { path, id } = await openMedia(page, action === "attach");
      const refresh = page.getByRole("button", { name: "Refresh generations" });
      if (action === "refresh") {
        await refreshWithDelayedDenial(page, refresh, path, path + "/status");
      } else {
        const url = action === "create" ? path : path + "/" + id + "/" + action;
        await page.route("**" + url, (r) =>
          r.fulfill({
            status: action === "create" ? 401 : 404,
            json: { error: { message: "Private backend detail" } },
          }),
        );
        await page
          .getByRole("button", {
            name:
              action === "create"
                ? "Start generation"
                : action === "attach"
                  ? "Attach to saved scene"
                  : "Cancel generation",
            exact: true,
          })
          .click();
      }
      await expect(
        page.getByText(/Media generation access is unavailable/),
      ).toBeVisible();
      await expect(page.getByLabel("Describe your media")).toHaveCount(0);
      await expect(
        page.getByText("Private job title", { exact: true }),
      ).toHaveCount(0);
      await expect(page.getByText("Private backend detail")).toHaveCount(0);
      if (action !== "refresh") {
        await refresh.click();
        await expect(page.getByLabel("Describe your media")).toHaveValue("");
        await expect(page.getByLabel("Generation rights note")).toHaveValue("");
        await expect(
          page.getByRole("checkbox", { name: /I have the rights and consent/ }),
        ).not.toBeChecked();
        await expect(
          page.getByRole("checkbox", { name: /I accept this estimate/ }),
        ).not.toBeChecked();
      }
    },
  );
}
for (const usageOnly of [false, true]) {
  test(
    "analytics mixed refresh respects " +
      (usageOnly ? "usage-only denial" : "workspace denial"),
    async ({ page }) => {
      const path = (await workspace(page)) + "/analytics";
      await page.goto("/");
      await page
        .getByRole("navigation")
        .getByRole("button", { name: "Performance", exact: true })
        .click();
      const usage = page.getByText(
        "No AI provider calls were logged in this date range.",
      );
      await expect(usage).toBeVisible();
      const refresh = page.getByRole("button", {
        name: "Refresh",
        exact: true,
      });
      if (usageOnly) {
        await page.route(
          (url) => url.pathname === path + "/ai-usage",
          (r) => r.fulfill({ status: 403, json: {} }),
        );
        await refresh.click();
        await expect(usage).toHaveCount(0);
        await expect(
          page.getByRole("heading", { name: "No content activity yet" }),
        ).toBeVisible();
        await expect(refresh).toBeEnabled();
      } else {
        await refreshWithDelayedDenial(
          page,
          refresh,
          path + "/campaigns",
          path + "/overview",
        );
        await expect(
          page.getByText(
            /Internal workspace production analytics are restricted/,
          ),
        ).toBeVisible();
        await expect(usage).toHaveCount(0);
        await expect(
          page.getByRole("heading", { name: "No content activity yet" }),
        ).toHaveCount(0);
      }
    },
  );
}
