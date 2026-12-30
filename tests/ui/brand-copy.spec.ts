import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("brand copy hints identify a timed cue and leave human review available", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const headers = { "X-Requested-With": "MarketingOS" };
  expect(
    (
      await page.request.post("/api/auth/register", {
        headers,
        data: {
          name: "Brand Copy QA",
          email: `brand-copy-${randomUUID()}@example.test`,
          password: "Isolated browser password 123",
        },
      })
    ).status(),
  ).toBe(201);
  const organization = await (
    await page.request.post("/api/organizations", {
      headers,
      data: { name: "Brand Copy QA", timezone: "Asia/Kolkata" },
    })
  ).json();
  const root = `/api/workspaces/${organization.id}`;

  const brand = await page.request.put(root + "/brand", {
    headers,
    data: {
      revision: 0,
      profile: { name: "Example brand" },
      creativeDna: { avoid: "PrivateBrandSentinel, flash sale" },
    },
  });
  expect(brand.status()).toBe(200);
  const title = "Plan a campaign";
  const item = await page.request.post(root + "/content", {
    headers,
    data: {
      title,
      platform: "YouTube",
      format: "Video",
      hook: "Review the offer",
      body: "Plan with your team.",
      cta: "Join us",
      scenes: [
        {
          id: "opening",
          purpose: "Intro",
          duration: 2,
          voiceover: "Our workflow",
          visual: "Text card",
          onScreenText: "Overview",
          caption: "",
          transition: "Cut",
          music: "",
          sfx: "",
          cta: "",
          captionCues: [{ start: 0, end: 1, text: "FLASH SALE" }],
        },
      ],
    },
  });
  expect(item.status()).toBe(201);
  await page.goto("/");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Content library" })
    .click();
  await page.getByRole("button", { name: "Open " + title }).click();
  const warning = page
    .locator(".quality-row.warning")
    .getByText(
      "Review scene 1, timed caption 1. It matches your brand’s “Words and claims to avoid” list.",
      { exact: true },
    );
  await expect(warning).toBeVisible();
  await expect(
    page.locator(".quality-row").filter({ hasText: "PrivateBrandSentinel" }),
  ).toHaveCount(0);
  const request = page.getByRole("button", {
    name: "Request review",
    exact: true,
  });
  await expect(request).toBeEnabled();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(warning).toBeVisible();
  expect(
    await warning.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy();
  await request.click();
  await expect(
    page.getByRole("button", { name: "Approve this revision" }),
  ).toBeVisible();
  await expect(warning).toBeVisible();
});
