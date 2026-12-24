import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/ui",
  workers: 1,
  use: {
    baseURL:
      process.env.MOS_ISOLATED_TEST_HARNESS === "true" &&
      /^http:\/\/localhost:\d+$/.test(process.env.WEB_ORIGIN ?? "")
        ? process.env.WEB_ORIGIN
        : "http://localhost:3000",
    headless: true,
    screenshot: "only-on-failure",
    launchOptions: process.env.CHROMIUM_EXECUTABLE_PATH
      ? {
          executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
          args: [
            "--host-resolver-rules=MAP localhost 127.0.0.1",
            "--no-sandbox",
            "--disable-dev-shm-usage",
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--disable-gpu",
          ],
        }
      : {},
  },
  reporter: "list",
});
