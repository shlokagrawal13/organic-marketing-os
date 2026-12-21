import type { Page, Locator } from "@playwright/test";

export async function refreshWithDelayedDenial(
  page: Page,
  button: Locator,
  list: string,
  companion: string,
) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === list,
    async (route) => {
      await gate;
      await route.fulfill({
        status: 403,
        json: { error: { message: "Forbidden" } },
      });
    },
  );
  await page.route(
    (url) => url.pathname === companion,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "Temporary failure" } },
      }),
  );
  const failure = page.waitForResponse(
    (r) => r.url().endsWith(companion) && r.status() === 503,
  );
  const denied = page.waitForResponse(
    (r) => new URL(r.url()).pathname === list && r.status() === 403,
  );
  try {
    await button.click();
    await (await failure).finished();
  } finally {
    release();
  }
  await denied;
}
