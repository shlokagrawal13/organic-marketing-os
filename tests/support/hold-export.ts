import type { Page } from "@playwright/test";

// Keep the response pending until the application cancels its own request.
export async function holdExport(page: Page, suffix: string) {
  await page.evaluate((path) => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (!String(input).endsWith(path)) return original(input, init);
      const signal = init?.signal;
      if (!signal) throw new Error("Missing export cancellation signal");
      document.documentElement.dataset.exportState = "pending";
      return new Promise<Response>((_, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            document.documentElement.dataset.exportState = "aborted";
            reject(signal.reason);
          },
          { once: true },
        );
      });
    };
  }, suffix);
}
